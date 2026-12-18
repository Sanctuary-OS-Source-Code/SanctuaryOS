/// <reference path="../deno.d.ts" />

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const HEX_64_REGEX = /^[0-9a-f]{64}$/i
const HEX_32_REGEX = /^[0-9a-f]{32}$/i
const TWO_DIGIT_REGEX = /^[1-9][0-9]$/
const DEVICE_LOGIN_TTL_MS = 3 * 60 * 1000
const MAX_PASSKEY_CEREMONY_AGE_MS = 45_000

function b64UrlToBytes(input: string): Uint8Array {
  const clean = (input || '')
    .replace(/\s+/g, '')
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .replace(/=+$/, '')
  const pad = (4 - (clean.length % 4)) % 4
  const bin = atob(clean + '='.repeat(pad))
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i)
  }
  return out
}

function bytesToB64(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.byteLength; i++) {
    bin += String.fromCharCode(bytes[i])
  }
  return btoa(bin)
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().toLowerCase()
  const out = new Uint8Array(clean.length / 2)
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16)
  }
  return out
}

async function sha256HexUtf8(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input))
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret || 'sanctuary_fallback_net_key'),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message))
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

function timingSafeEqualStr(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  }
  return diff === 0
}

function normalizeClientSubnet(rawIp: string): {
  family: 'v4' | 'v6' | ''
  subnet: string
  isLoopback: boolean
} {
  let ip = String(rawIp || '').trim().toLowerCase()
  if (!ip) return { family: '', subnet: '', isLoopback: false }
  if (ip.startsWith('::ffff:')) {
    ip = ip.slice(7)
  }
  if (ip === '127.0.0.1' || ip === '::1' || ip === 'localhost') {
    return { family: 'v4', subnet: 'loopback', isLoopback: true }
  }
  // IPv4 -> /24 subnet
  const v4Match = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (v4Match) {
    return {
      family: 'v4',
      subnet: `${Number(v4Match[1])}.${Number(v4Match[2])}.${Number(v4Match[3])}.0/24`,
      isLoopback: Number(v4Match[1]) === 127,
    }
  }
  // IPv6 -> canonical /48 prefix (first 3 hextets)
  if (ip.includes(':')) {
    const zoneStripped = ip.split('%')[0]
    const parts = zoneStripped.split('::')
    if (parts.length <= 2) {
      const left = parts[0] ? parts[0].split(':').filter(Boolean) : []
      const right = parts.length === 2 && parts[1] ? parts[1].split(':').filter(Boolean) : []
      const missing = Math.max(0, 8 - (left.length + right.length))
      const full = [...left, ...Array(missing).fill('0'), ...right].map((h) =>
        h.padStart(4, '0').slice(-4)
      )
      if (full.length === 8) {
        return {
          family: 'v6',
          subnet: `${full[0]}:${full[1]}:${full[2]}::/48`,
          isLoopback: full.slice(0, 7).every((x) => x === '0000') && full[7] === '0001',
        }
      }
    }
  }
  return { family: '', subnet: '', isLoopback: false }
}

interface ProximityFingerprint {
  family: 'v4' | 'v6' | ''
  subnetHmac: string
  geoColoHmac: string
  isLoopback: boolean
}

async function computeProximityFingerprint(
  req: Request,
  hmacSecret: string,
  handshakeSalt = ''
): Promise<ProximityFingerprint> {
  const rawIp =
    req.headers.get('cf-connecting-ip') ||
    req.headers.get('x-real-ip') ||
    (req.headers.get('x-forwarded-for') || '').split(',')[0] ||
    ''
  const norm = normalizeClientSubnet(rawIp)
  const scopedKey = `${hmacSecret}:${handshakeSalt}`
  const subnetHmac = norm.subnet
    ? await hmacSha256Hex(scopedKey, `sanctuary_pair_subnet_v2:${norm.family}:${norm.subnet}`)
    : ''

  const country = String(req.headers.get('cf-ipcountry') || '')
    .trim()
    .toUpperCase()
  const rayParts = String(req.headers.get('cf-ray') || '').split('-')
  const colo = String(rayParts[1] || '')
    .trim()
    .toUpperCase()
  const geoColoHmac =
    country && country !== 'XX' && colo
      ? await hmacSha256Hex(scopedKey, `sanctuary_pair_geocolo_v2:${country}:${colo}`)
      : ''

  return {
    family: norm.family,
    subnetHmac,
    geoColoHmac,
    isLoopback: norm.isLoopback,
  }
}

function assertSameNetworkProximity(
  requesterMeta: Record<string, any>,
  approverFp: ProximityFingerprint
): void {
  if (requesterMeta?.is_loopback || approverFp.isLoopback) return

  const reqFamily = String(requesterMeta?.net_family || '')
  const reqSubnetHmac = String(requesterMeta?.subnet_hmac || '')
  const reqGeoColoHmac = String(requesterMeta?.geo_colo_hmac || '')

  if (reqFamily && approverFp.family) {
    if (reqFamily === approverFp.family) {
      if (reqSubnetHmac && timingSafeEqualStr(reqSubnetHmac, approverFp.subnetHmac)) {
        return
      }
      throw new Error(
        'Forbidden: Cross-device sign-in blocked because these devices are not on the same network. Connect both devices to the same Wi-Fi to prevent remote phishing.'
      )
    }
    // Mixed IPv4 / IPv6 dual-stack on the same Wi-Fi router: verify identical country + Cloudflare edge POP
    if (reqGeoColoHmac && approverFp.geoColoHmac && timingSafeEqualStr(reqGeoColoHmac, approverFp.geoColoHmac)) {
      return
    }
    throw new Error(
      'Forbidden: Cross-device sign-in blocked because these devices appear to be in different network regions. Connect both devices to the same Wi-Fi.'
    )
  }
}

function generateConfirmChallenge(): { confirmNumber: string; confirmChoices: string[] } {
  const rand = new Uint32Array(8)
  crypto.getRandomValues(rand)
  const chosen = new Set<string>()
  let idx = 0
  while (chosen.size < 3) {
    const val = idx < rand.length ? rand[idx++] : crypto.getRandomValues(new Uint32Array(1))[0]
    const num = String(10 + (val % 90))
    chosen.add(num)
  }
  const arr = Array.from(chosen)
  const confirmNumber = arr[0]
  // Fisher-Yates shuffle so confirmNumber is uniformly positioned among the 3 choices
  for (let i = arr.length - 1; i > 0; i--) {
    const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1)
    const tmp = arr[i]
    arr[i] = arr[j]
    arr[j] = tmp
  }
  return { confirmNumber, confirmChoices: arr }
}

function validateAssertionStructure(proof: any): boolean {
  if (
    !proof ||
    typeof proof.id !== 'string' ||
    !proof.id.trim() ||
    typeof proof.challengeId !== 'string' ||
    !UUID_REGEX.test(proof.challengeId.trim()) ||
    typeof proof.authenticatorData !== 'string' ||
    typeof proof.clientDataJSON !== 'string' ||
    typeof proof.signature !== 'string'
  ) {
    return false
  }
  try {
    const authData = b64UrlToBytes(proof.authenticatorData)
    if (authData.byteLength < 37 || (authData[32] & 0x01) === 0) {
      return false
    }
    const sigBytes = b64UrlToBytes(proof.signature)
    if (sigBytes.byteLength < 32) {
      return false
    }
    const clientData = JSON.parse(new TextDecoder().decode(b64UrlToBytes(proof.clientDataJSON)))
    return (
      Boolean(clientData) &&
      clientData.type === 'webauthn.get' &&
      typeof clientData.challenge === 'string' &&
      clientData.challenge.length >= 16
    )
  } catch {
    return false
  }
}

async function encryptSessionForRequestingRig(params: {
  requesterPublicKeyJwk: JsonWebKey
  challengeNonceHex: string
  pollSecretHashHex: string
  lookupTokenHex: string
  sessionBundle: Record<string, unknown>
}): Promise<{
  encryptedPayloadB64: string
  ivB64: string
  serverPublicKeyJwkB64: string
}> {
  const isP384 = params.requesterPublicKeyJwk?.crv === 'P-384'
  const curve = isP384 ? 'P-384' : 'P-256'
  const requesterPubKey = await crypto.subtle.importKey(
    'jwk',
    params.requesterPublicKeyJwk,
    { name: 'ECDH', namedCurve: curve },
    false,
    []
  )
  const serverKeyPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: curve },
    true,
    ['deriveBits']
  )
  const sharedBits = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: requesterPubKey },
    serverKeyPair.privateKey,
    isP384 ? 384 : 256
  )
  const ecdhBytes = new Uint8Array(sharedBits)
  let hkdfIkm: Uint8Array
  if (isP384) {
    const pollHashBytes = hexToBytes(params.pollSecretHashHex)
    const lookupBytes = hexToBytes(params.lookupTokenHex)
    hkdfIkm = new Uint8Array(ecdhBytes.byteLength + pollHashBytes.byteLength + lookupBytes.byteLength)
    hkdfIkm.set(ecdhBytes, 0)
    hkdfIkm.set(pollHashBytes, ecdhBytes.byteLength)
    hkdfIkm.set(lookupBytes, ecdhBytes.byteLength + pollHashBytes.byteLength)
  } else {
    hkdfIkm = ecdhBytes
  }
  const hkdfBase = await crypto.subtle.importKey(
    'raw',
    hkdfIkm as BufferSource,
    'HKDF',
    false,
    ['deriveKey']
  )
  const aesKey = await crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: isP384 ? 'SHA-384' : 'SHA-256',
      salt: hexToBytes(params.challengeNonceHex) as BufferSource,
      info: new TextEncoder().encode(
        isP384 ? 'sanctuary_device_login_ecdh_p384_v2' : 'sanctuary_device_login_ecdh_v1'
      ),
    },
    hkdfBase,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt']
  )
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const plaintext = new TextEncoder().encode(JSON.stringify(params.sessionBundle))
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    aesKey,
    plaintext
  )
  const exportedServerPub = await crypto.subtle.exportKey('jwk', serverKeyPair.publicKey)
  const serverPubBytes = new TextEncoder().encode(JSON.stringify(exportedServerPub))

  return {
    encryptedPayloadB64: bytesToB64(new Uint8Array(ciphertext)),
    ivB64: bytesToB64(iv),
    serverPublicKeyJwkB64: bytesToB64(serverPubBytes),
  }
}

export async function handleDeviceLoginHandshakeActions(ctx: {
  req: Request
  action: string
  payload: any
  user: any
  supabaseClient: any
  supabaseAdmin: any
  corsHeaders: Record<string, string>
}): Promise<Response | null> {
  const { req, action, payload, user, supabaseClient, supabaseAdmin, corsHeaders } = ctx
  const hmacSecret = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? Deno.env.get('SUPABASE_JWT_SECRET') ?? ''

  if (action === 'start_device_login_handshake') {
    const lookupToken = String(payload?.lookup_token || '').trim().toLowerCase()
    const challengeNonce = String(payload?.challenge_nonce || '').trim().toLowerCase()
    const pollSecretHash = String(payload?.poll_secret_hash || '').trim().toLowerCase()
    const qrSecretHash = String(payload?.qr_secret_hash || '').trim().toLowerCase()
    const handshakeId = String(payload?.handshake_id || '').trim().slice(0, 80)
    const targetScope = String(payload?.target_scope || 'Sign In').trim().slice(0, 80)
    const pubJwk = payload?.public_key_jwk

    if (
      !HEX_64_REGEX.test(lookupToken) ||
      !HEX_64_REGEX.test(challengeNonce) ||
      !HEX_64_REGEX.test(pollSecretHash) ||
      !HEX_64_REGEX.test(qrSecretHash) ||
      !handshakeId ||
      !pubJwk ||
      pubJwk.kty !== 'EC' ||
      (pubJwk.crv !== 'P-384' && pubJwk.crv !== 'P-256') ||
      typeof pubJwk.x !== 'string' ||
      typeof pubJwk.y !== 'string'
    ) {
      throw new Error('Invalid device login handshake parameters.')
    }

    const requesterFp = await computeProximityFingerprint(req, hmacSecret, lookupToken)

    await supabaseAdmin
      .from('citizen_staging_queue')
      .delete()
      .eq('user_token', lookupToken)
      .eq('payload_type', 'device_login_handshake')

    const nowMs = Date.now()
    const expiresAtMs = nowMs + DEVICE_LOGIN_TTL_MS
    const pendingEnvelope = JSON.stringify({
      status: 'pending',
      handshake_id: handshakeId,
      public_key_jwk: {
        kty: 'EC',
        crv: pubJwk.crv,
        x: pubJwk.x,
        y: pubJwk.y,
      },
      challenge_nonce: challengeNonce,
      poll_secret_hash: pollSecretHash,
      qr_secret_hash: qrSecretHash,
      net_family: requesterFp.family,
      subnet_hmac: requesterFp.subnetHmac,
      geo_colo_hmac: requesterFp.geoColoHmac,
      is_loopback: requesterFp.isLoopback,
      requesting_device: 'Companion Rig',
      target_scope: targetScope,
      created_at: nowMs,
      expires_at: expiresAtMs,
    })

    const { data, error } = await supabaseAdmin
      .from('citizen_staging_queue')
      .insert({
        user_token: lookupToken,
        payload_type: 'device_login_handshake',
        owner_tag: 'device_login_pending',
        encrypted_payload: pendingEnvelope,
        iv: 'pending',
        salt: 'pending',
        item_count: 1,
        expires_at: new Date(expiresAtMs).toISOString(),
      })
      .select('id')
      .single()

    if (error || !data?.id) {
      throw new Error(error?.message || 'Failed to create device login handshake.')
    }

    return new Response(
      JSON.stringify({
        row_id: data.id,
        expires_at: expiresAtMs,
      }),
      {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      }
    )
  }

  if (action === 'lookup_device_login_handshake') {
    if (!user?.id) {
      throw new Error('Forbidden: Sign in on this device first before approving a rig handshake.')
    }
    const lookupToken = String(payload?.lookup_token || '').trim().toLowerCase()
    const viaQr = Boolean(payload?.via_qr)
    const qrSecret = String(payload?.qr_secret || '').trim().toLowerCase()
    if (!HEX_64_REGEX.test(lookupToken)) {
      throw new Error('Invalid 6-digit handshake code.')
    }

    const { data: rows } = await supabaseAdmin
      .from('citizen_staging_queue')
      .select('id, encrypted_payload, owner_tag, expires_at')
      .eq('user_token', lookupToken)
      .eq('payload_type', 'device_login_handshake')
      .order('created_at', { ascending: false })
      .limit(3)

    const validRow = (Array.isArray(rows) ? rows : []).find(
      (r: any) =>
        r &&
        r.owner_tag === 'device_login_pending' &&
        (!r.expires_at || new Date(r.expires_at).getTime() > Date.now())
    )

    if (!validRow) {
      return new Response(JSON.stringify({ found: false }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      })
    }

    const parsed = JSON.parse(String(validRow.encrypted_payload || '{}'))

    // 1. Enforce QR cryptographic secret if triggered from a `#pair=` URL
    if (viaQr || qrSecret) {
      if (!HEX_32_REGEX.test(qrSecret) || !HEX_64_REGEX.test(String(parsed.qr_secret_hash || ''))) {
        throw new Error('Forbidden: Invalid or tampered QR pairing link.')
      }
      const providedQrHash = await sha256HexUtf8(`sanctuary_device_qr_v1:${qrSecret}`)
      if (!timingSafeEqualStr(providedQrHash, String(parsed.qr_secret_hash).toLowerCase())) {
        throw new Error('Forbidden: Invalid or tampered QR pairing link.')
      }
    }

    // 2. Enforce Same-Network Proximity to defeat remote internet QR / 6-digit phishing
    const approverFp = await computeProximityFingerprint(req, hmacSecret, lookupToken)
    assertSameNetworkProximity(parsed, approverFp)

    // 3. Issue dynamic reverse 2-digit confirmation challenge (sent ONLY to physical rig via poll_secret)
    let confirmNumber = String(parsed.confirm_number || '')
    let confirmChoices: string[] = Array.isArray(parsed.confirm_choices) ? parsed.confirm_choices : []
    if (!TWO_DIGIT_REGEX.test(confirmNumber) || confirmChoices.length !== 3) {
      const generated = generateConfirmChallenge()
      confirmNumber = generated.confirmNumber
      confirmChoices = generated.confirmChoices
      parsed.confirm_number = confirmNumber
      parsed.confirm_choices = confirmChoices
      await supabaseAdmin
        .from('citizen_staging_queue')
        .update({ encrypted_payload: JSON.stringify(parsed) })
        .eq('id', validRow.id)
        .eq('owner_tag', 'device_login_pending')
    }

    return new Response(
      JSON.stringify({
        found: true,
        row_id: validRow.id,
        handshake_id: parsed.handshake_id,
        requesting_device: parsed.requesting_device || 'Companion Rig',
        target_scope: parsed.target_scope || 'Sign In',
        confirm_choices: confirmChoices,
        created_at: parsed.created_at,
        expires_at: parsed.expires_at,
      }),
      {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      }
    )
  }

  if (action === 'approve_device_login_handshake') {
    if (!user?.id) {
      throw new Error('Forbidden: Authentication required to approve a device login handshake.')
    }
    const rowId = String(payload?.row_id || '').trim()
    const lookupToken = String(payload?.lookup_token || '').trim().toLowerCase()
    const selectedConfirmNumber = String(payload?.selected_confirm_number || '').trim()
    const approverDevice = String(payload?.approver_device || 'Companion Device').trim().slice(0, 80)
    const assertion = payload?.webauthn_assertion

    if (!UUID_REGEX.test(rowId) || !HEX_64_REGEX.test(lookupToken)) {
      throw new Error('Invalid handshake approval target.')
    }
    if (!TWO_DIGIT_REGEX.test(selectedConfirmNumber)) {
      throw new Error('Missing 2-digit security confirmation number from your requesting device.')
    }
    if (!validateAssertionStructure(assertion)) {
      throw new Error('Forbidden: Live FIDO2 Passkey verification is required to approve a device sign-in.')
    }

    const { data: row } = await supabaseAdmin
      .from('citizen_staging_queue')
      .select('id, encrypted_payload, owner_tag, expires_at')
      .eq('id', rowId)
      .eq('user_token', lookupToken)
      .eq('payload_type', 'device_login_handshake')
      .maybeSingle()

    if (
      !row ||
      row.owner_tag !== 'device_login_pending' ||
      (row.expires_at && new Date(row.expires_at).getTime() <= Date.now())
    ) {
      throw new Error('Invalid or expired 6-digit handshake code.')
    }

    const pendingMeta = JSON.parse(String(row.encrypted_payload || '{}'))
    if (
      !pendingMeta?.public_key_jwk ||
      !HEX_64_REGEX.test(String(pendingMeta?.challenge_nonce || '')) ||
      !HEX_64_REGEX.test(String(pendingMeta?.poll_secret_hash || ''))
    ) {
      throw new Error('Invalid pending handshake key material.')
    }

    // 1. Re-verify Same-Network Proximity at approval time
    const approverFp = await computeProximityFingerprint(req, hmacSecret, lookupToken)
    assertSameNetworkProximity(pendingMeta, approverFp)

    // 2. Verify Reverse 2-Digit Number Match (1-strike immediate shred on wrong guess!)
    if (
      !TWO_DIGIT_REGEX.test(String(pendingMeta.confirm_number || '')) ||
      !timingSafeEqualStr(selectedConfirmNumber, String(pendingMeta.confirm_number))
    ) {
      await supabaseAdmin.from('citizen_staging_queue').delete().eq('id', rowId)
      throw new Error(
        'Forbidden: Security check number did not match the requesting device. Handshake cancelled to prevent phishing.'
      )
    }

    // 3. Verify fresh, unconsumed cryptographic WebAuthn signature stamped by verify_webauthn_assertion
    const { data: targetUserRes, error: targetUserErr } =
      await supabaseAdmin.auth.admin.getUserById(user.id)
    const targetUser = targetUserRes?.user
    if (targetUserErr || !targetUser?.email) {
      throw new Error('Could not resolve authenticated account for session minting.')
    }

    const lastVerifiedIso = String(targetUser.app_metadata?.last_passkey_verified_at || '')
    const lastVerifiedMs = lastVerifiedIso ? Date.parse(lastVerifiedIso) : 0
    const expectedSigHash = await sha256HexUtf8(
      `${String(assertion.signature)}:${String(assertion.challengeId).trim()}`
    )
    const storedSigHash = String(targetUser.app_metadata?.last_passkey_sig_hash || '')
    const consumedSigHash = String(targetUser.app_metadata?.last_passkey_consumed_sig_hash || '')

    if (
      !Number.isFinite(lastVerifiedMs) ||
      Date.now() - lastVerifiedMs > MAX_PASSKEY_CEREMONY_AGE_MS ||
      !HEX_64_REGEX.test(storedSigHash) ||
      !timingSafeEqualStr(expectedSigHash, storedSigHash) ||
      (consumedSigHash && timingSafeEqualStr(expectedSigHash, consumedSigHash))
    ) {
      throw new Error(
        'Forbidden: Fresh hardware FIDO2 Passkey signature verification is required right now to approve this rig.'
      )
    }

    const { data: hubProfile } = await supabaseAdmin
      .from('profiles')
      .select('is_banned')
      .eq('id', user.id)
      .maybeSingle()
    if (hubProfile?.is_banned) {
      throw new Error('Forbidden: Account is restricted and cannot authorize new device sessions.')
    }

    // Immediately consume this WebAuthn signature hash single-use & refresh passkey timestamp
    await supabaseAdmin.auth.admin.updateUserById(user.id, {
      app_metadata: {
        ...(targetUser.app_metadata || {}),
        last_passkey_verified_at: new Date().toISOString(),
        last_passkey_consumed_sig_hash: expectedSigHash,
      },
    })

    const { data: linkData, error: linkErr } = await supabaseAdmin.auth.admin.generateLink({
      type: 'magiclink',
      email: targetUser.email,
    })
    const hashedToken = linkData?.properties?.hashed_token
    if (linkErr || !hashedToken) {
      throw new Error('Could not issue companion device session token.')
    }

    const { data: otpData, error: otpErr } = await supabaseClient.auth.verifyOtp({
      token_hash: hashedToken,
      type: 'magiclink',
    })
    if (otpErr || !otpData?.session?.access_token || !otpData?.session?.refresh_token) {
      throw new Error('Could not finalize companion device session.')
    }

    const sealed = await encryptSessionForRequestingRig({
      requesterPublicKeyJwk: pendingMeta.public_key_jwk,
      challengeNonceHex: String(pendingMeta.challenge_nonce),
      pollSecretHashHex: String(pendingMeta.poll_secret_hash),
      lookupTokenHex: lookupToken,
      sessionBundle: {
        access_token: otpData.session.access_token,
        refresh_token: otpData.session.refresh_token,
        user_id: user.id,
        approver_device: approverDevice,
        approved_at: Date.now(),
      },
    })

    const { error: updateErr } = await supabaseAdmin
      .from('citizen_staging_queue')
      .update({
        owner_tag: 'device_login_approved',
        encrypted_payload: sealed.encryptedPayloadB64,
        iv: `${String(pendingMeta.poll_secret_hash).toLowerCase()}:${sealed.ivB64}`,
        salt: sealed.serverPublicKeyJwkB64,
      })
      .eq('id', rowId)
      .eq('owner_tag', 'device_login_pending')

    if (updateErr) {
      throw new Error('Could not seal companion device approval.')
    }

    return new Response(JSON.stringify({ success: true }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 200,
    })
  }

  if (action === 'poll_device_login_handshake') {
    const rowId = String(payload?.row_id || '').trim()
    const lookupToken = String(payload?.lookup_token || '').trim().toLowerCase()
    const pollSecret = String(payload?.poll_secret || '').trim().toLowerCase()
    if (!UUID_REGEX.test(rowId) || !HEX_64_REGEX.test(lookupToken) || !HEX_64_REGEX.test(pollSecret)) {
      throw new Error('Invalid handshake poll parameters.')
    }
    const providedPollHash = await sha256HexUtf8(`sanctuary_device_poll_v1:${pollSecret}`)

    const { data: row } = await supabaseAdmin
      .from('citizen_staging_queue')
      .select('id, encrypted_payload, iv, salt, owner_tag, expires_at')
      .eq('id', rowId)
      .eq('user_token', lookupToken)
      .eq('payload_type', 'device_login_handshake')
      .maybeSingle()

    if (!row) {
      return new Response(JSON.stringify({ status: 'expired' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      })
    }

    if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) {
      await supabaseAdmin.from('citizen_staging_queue').delete().eq('id', rowId)
      return new Response(JSON.stringify({ status: 'expired' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      })
    }

    if (row.owner_tag !== 'device_login_approved') {
      const pendingMeta = JSON.parse(String(row.encrypted_payload || '{}'))
      const expectedPollHash = String(pendingMeta?.poll_secret_hash || '').toLowerCase()
      if (!HEX_64_REGEX.test(expectedPollHash) || !timingSafeEqualStr(providedPollHash, expectedPollHash)) {
        throw new Error('Forbidden: Unauthorized handshake poll.')
      }
      if (TWO_DIGIT_REGEX.test(String(pendingMeta?.confirm_number || ''))) {
        return new Response(
          JSON.stringify({
            status: 'awaiting_confirm',
            confirm_number: String(pendingMeta.confirm_number),
          }),
          {
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
            status: 200,
          }
        )
      }
      return new Response(JSON.stringify({ status: 'pending' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      })
    }

    // Verify poll_secret_hash before single-use delivery & deletion
    const rawIvField = String(row.iv || '')
    const sepIdx = rawIvField.indexOf(':')
    if (sepIdx !== 64) {
      throw new Error('Forbidden: Malformed sealed handshake envelope.')
    }
    const storedPollHash = rawIvField.slice(0, 64).toLowerCase()
    const cleanIvB64 = rawIvField.slice(65)
    if (!timingSafeEqualStr(providedPollHash, storedPollHash)) {
      throw new Error('Forbidden: Unauthorized handshake poll.')
    }

    // Single-use shred immediately upon authenticated delivery
    await supabaseAdmin.from('citizen_staging_queue').delete().eq('id', rowId)

    let serverPublicKeyJwk: any = null
    try {
      serverPublicKeyJwk = JSON.parse(new TextDecoder().decode(b64UrlToBytes(row.salt)))
    } catch {}

    return new Response(
      JSON.stringify({
        status: 'approved',
        encrypted_payload: row.encrypted_payload,
        iv: cleanIvB64,
        server_public_key_jwk: serverPublicKeyJwk,
      }),
      {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      }
    )
  }

  return null
}
