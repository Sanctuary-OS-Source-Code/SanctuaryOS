/// <reference path="../deno.d.ts" />
import { UUID_REGEX, b64UrlToBytes } from './cryptoEnvelope.ts'
import { sanitizeZeroPiiCreatorText } from './masonVerificationActions.ts'
import { writeDualAuditLog } from './gatewayAuditLogger.ts'

const BASE64URL_PUBKEY_REGEX = /^[A-Za-z0-9_-]{42,48}$/
const BASE64URL_SIG_REGEX = /^[A-Za-z0-9_-]{84,92}$/

export async function computeEd25519FingerprintHex(pubKeyBytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', pubKeyBytes as BufferSource)
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 24)
}

export async function verifyEd25519KeyAttestationSignature(params: {
  publicKeyB64: string
  signatureB64: string
  masonId: string
  userId: string
  acceptedUserIds?: string[]
}): Promise<{ ok: boolean; keyFingerprint: string }> {
  const cleanPub = String(params.publicKeyB64 || '').trim()
  const cleanSig = String(params.signatureB64 || '').trim()
  if (!BASE64URL_PUBKEY_REGEX.test(cleanPub)) {
    throw new Error('Invalid Ed25519 public key encoding.')
  }
  if (!BASE64URL_SIG_REGEX.test(cleanSig)) {
    throw new Error('Invalid Ed25519 proof-of-possession signature encoding.')
  }

  const pubBytes = b64UrlToBytes(cleanPub)
  if (pubBytes.length !== 32) {
    throw new Error('Invalid Ed25519 public key length (expected 32 bytes).')
  }
  const sigBytes = b64UrlToBytes(cleanSig)
  if (sigBytes.length !== 64) {
    throw new Error('Invalid Ed25519 signature length (expected 64 bytes).')
  }

  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    pubBytes as BufferSource,
    { name: 'Ed25519' },
    false,
    ['verify']
  )

  const candidateUserIds = Array.from(
    new Set(
      [params.userId, ...(Array.isArray(params.acceptedUserIds) ? params.acceptedUserIds : [])]
        .map((id) => String(id || '').trim().toLowerCase())
        .filter(Boolean)
    )
  )

  let verified = false
  for (const candidateUid of candidateUserIds) {
    const message = `SANCTUARY-KEY-ATTEST-V1:${params.masonId.trim().toLowerCase()}:${candidateUid}:${cleanPub}`
    const msgBytes = new TextEncoder().encode(message)
    const ok = await crypto.subtle.verify(
      'Ed25519',
      cryptoKey,
      sigBytes as BufferSource,
      msgBytes as BufferSource
    )
    if (ok) {
      verified = true
      break
    }
  }
  if (!verified) {
    throw new Error('Ed25519 proof-of-possession signature verification failed.')
  }

  const keyFingerprint = await computeEd25519FingerprintHex(pubBytes)
  return { ok: true, keyFingerprint }
}

async function resolveCallerVerifiedMasonRecord(params: {
  gameDb: any
  v_user_id: string
  requestedMasonId?: string | null
}): Promise<{ id: string; name: string; profile_id: string }> {
  const { gameDb, v_user_id, requestedMasonId } = params
  let query = gameDb
    .from('masons')
    .select('id, name, profile_id, is_verified')
    .eq('profile_id', v_user_id)
    .eq('is_verified', true)

  if (requestedMasonId && UUID_REGEX.test(requestedMasonId.trim())) {
    query = query.eq('id', requestedMasonId.trim())
  }

  const { data, error } = await query.limit(1).maybeSingle()
  if (error || !data) {
    throw new Error(
      'Forbidden: A FIDO2-verified Creator profile is required to manage cryptographic lineage signing keys.'
    )
  }
  return {
    id: String(data.id),
    name: String(data.name || 'Creator'),
    profile_id: String(data.profile_id),
  }
}

export async function handleListMasonSigningKeys(ctx: {
  payload: any
  gameDb: any
  v_user_id: string
}) {
  const { payload, gameDb, v_user_id } = ctx
  const requestedMasonId = String(payload?.mason_id || '').trim()

  let targetMasonId = ''
  if (requestedMasonId && UUID_REGEX.test(requestedMasonId)) {
    targetMasonId = requestedMasonId
  } else {
    const { data: ownMason } = await gameDb
      .from('masons')
      .select('id')
      .eq('profile_id', v_user_id)
      .limit(1)
      .maybeSingle()
    if (ownMason?.id) {
      targetMasonId = String(ownMason.id)
    }
  }

  if (!targetMasonId) {
    return { keys: [], mason_id: null }
  }

  const { data: rows, error } = await gameDb
    .from('mason_signing_keys')
    .select(
      'id, mason_id, public_key_b64, key_fingerprint, key_slot_label, rotated_from_pubkey, fido2_attested_at, revoked_at, revocation_reason, created_at'
    )
    .eq('mason_id', targetMasonId)
    .order('created_at', { ascending: false })

  if (error) {
    if (String(error.message || '').includes('mason_signing_keys')) {
      return { keys: [], mason_id: targetMasonId, schema_upgrade_needed: true }
    }
    throw new Error(`Failed loading Creator signing keys: ${error.message}`)
  }

  return {
    mason_id: targetMasonId,
    keys: rows || [],
  }
}

export async function handleEnrollMasonSigningKey(ctx: {
  payload: any
  game: any
  gameDb: any
  v_user_id: string
  v_hub_user_id?: string
  isCallerBanned: boolean
  hubCloudPublishingRevoked: boolean
  supabaseAdmin: any
}) {
  const {
    payload,
    game,
    gameDb,
    v_user_id,
    v_hub_user_id,
    isCallerBanned,
    hubCloudPublishingRevoked,
    supabaseAdmin,
  } = ctx

  if (isCallerBanned) {
    throw new Error('Forbidden: Banned accounts cannot enroll signing keys.')
  }
  if (hubCloudPublishingRevoked) {
    throw new Error('Forbidden: Cloud publishing privileges are revoked.')
  }

  const mason = await resolveCallerVerifiedMasonRecord({
    gameDb,
    v_user_id,
    requestedMasonId: payload?.mason_id,
  })

  const publicKeyB64 = String(payload?.public_key_b64 || '').trim()
  const attestationSigB64 = String(payload?.attestation_sig_b64 || '').trim()
  // Red-Team MED-01 signature agility: algorithm is an explicit, versioned field. Only Ed25519 verifiers ship today,
  // so any other tag (e.g. a future 'ml-dsa-87') fails closed instead of being stored unverified. Rows inherit the
  // `mason_signing_keys.key_algorithm` DB default ('ed25519') so unmigrated (< v18) Spokes keep working.
  const requestedKeyAlgorithm = String(payload?.key_algorithm || 'ed25519').trim().toLowerCase()
  if (requestedKeyAlgorithm !== 'ed25519') {
    throw new Error(`Unsupported signing key algorithm: ${requestedKeyAlgorithm}`)
  }
  const slotLabel =
    sanitizeZeroPiiCreatorText(payload?.key_slot_label || 'Primary Studio Rig', 64) ||
    'Primary Studio Rig'

  const { keyFingerprint } = await verifyEd25519KeyAttestationSignature({
    publicKeyB64,
    signatureB64: attestationSigB64,
    masonId: mason.id,
    userId: v_user_id,
    acceptedUserIds: v_hub_user_id ? [v_hub_user_id] : [],
  })

  const { data: existing } = await gameDb
    .from('mason_signing_keys')
    .select('id, revoked_at, key_fingerprint, key_slot_label, fido2_attested_at')
    .eq('mason_id', mason.id)
    .eq('public_key_b64', publicKeyB64)
    .maybeSingle()

  if (existing) {
    if (existing.revoked_at) {
      throw new Error(
        'This Ed25519 signing key was previously revoked and cannot be re-enrolled. Rotate to a fresh rig key.'
      )
    }
    return {
      ok: true,
      already_enrolled: true,
      key: {
        id: existing.id,
        mason_id: mason.id,
        public_key_b64: publicKeyB64,
        key_fingerprint: existing.key_fingerprint || keyFingerprint,
        key_slot_label: existing.key_slot_label || slotLabel,
        fido2_attested_at: existing.fido2_attested_at,
      },
    }
  }

  const nowIso = new Date().toISOString()
  const { data: inserted, error: insErr } = await gameDb
    .from('mason_signing_keys')
    .insert({
      mason_id: mason.id,
      profile_id: v_user_id,
      public_key_b64: publicKeyB64,
      key_fingerprint: keyFingerprint,
      key_slot_label: slotLabel,
      fido2_attested_at: nowIso,
    })
    .select(
      'id, mason_id, public_key_b64, key_fingerprint, key_slot_label, fido2_attested_at, created_at'
    )
    .single()

  if (insErr) {
    throw new Error(`Failed enrolling Ed25519 signing key: ${insErr.message}`)
  }

  // Automatically pin Genesis lineage_root_pubkey on owned mods that do not yet have one
  await gameDb
    .from('mods')
    .update({ lineage_root_pubkey: publicKeyB64 })
    .eq('mason_id', mason.id)
    .is('lineage_root_pubkey', null)

  await writeDualAuditLog({
    gameDb,
    supabaseAdmin: undefined,
    gameId: game?.id || null,
    gameName: game?.name || null,
    spokeActorId: v_user_id,
    action: 'Enrolled FIDO2-Attested Ed25519 Signing Key',
    spokeTable: 'mason_signing_keys',
    targetId: String(inserted.id),
    targetName: `${mason.name} (${keyFingerprint.slice(0, 12)})`,
    reason: `Slot: ${slotLabel}`,
  })

  return {
    ok: true,
    already_enrolled: false,
    key: inserted,
  }
}

export async function handleRotateOrRevokeMasonSigningKey(ctx: {
  payload: any
  game: any
  gameDb: any
  v_user_id: string
  v_hub_user_id?: string
  isCallerBanned: boolean
  supabaseAdmin: any
}) {
  const { payload, game, gameDb, v_user_id, v_hub_user_id, isCallerBanned, supabaseAdmin } = ctx
  if (isCallerBanned) {
    throw new Error('Forbidden: Banned accounts cannot rotate signing keys.')
  }

  const mason = await resolveCallerVerifiedMasonRecord({
    gameDb,
    v_user_id,
    requestedMasonId: payload?.mason_id,
  })

  const revokePubkeyB64 = String(payload?.revoke_public_key_b64 || '').trim()
  const revocationReason =
    sanitizeZeroPiiCreatorText(payload?.revocation_reason || 'Creator-initiated key rotation', 160) ||
    'Creator-initiated key rotation'
  const newPubkeyB64 = String(payload?.new_public_key_b64 || '').trim()
  const newAttestationSigB64 = String(payload?.new_attestation_sig_b64 || '').trim()
  const rotationCoSigB64 = String(payload?.rotation_cert_sig_b64 || '').trim() || null
  const newSlotLabel =
    sanitizeZeroPiiCreatorText(payload?.new_key_slot_label || 'Rotated Studio Rig', 64) ||
    'Rotated Studio Rig'

  if (!revokePubkeyB64) {
    throw new Error('Target Ed25519 public key to revoke is required.')
  }

  const nowIso = new Date().toISOString()
  let enrolledNewKey: any = null

  // Insert the replacement key BEFORE updating mods.lineage_root_pubkey so the DB trigger verifies active ownership
  if (newPubkeyB64) {
    if (newPubkeyB64 === revokePubkeyB64) {
      throw new Error('Replacement Ed25519 signing key must differ from the revoked key.')
    }
    const { keyFingerprint } = await verifyEd25519KeyAttestationSignature({
      publicKeyB64: newPubkeyB64,
      signatureB64: newAttestationSigB64,
      masonId: mason.id,
      userId: v_user_id,
      acceptedUserIds: v_hub_user_id ? [v_hub_user_id] : [],
    })

    const { data: insNew, error: insErr } = await gameDb
      .from('mason_signing_keys')
      .insert({
        mason_id: mason.id,
        profile_id: v_user_id,
        public_key_b64: newPubkeyB64,
        key_fingerprint: keyFingerprint,
        key_slot_label: newSlotLabel,
        rotated_from_pubkey: revokePubkeyB64,
        rotation_cert_sig_b64: rotationCoSigB64,
        fido2_attested_at: nowIso,
      })
      .select(
        'id, mason_id, public_key_b64, key_fingerprint, key_slot_label, rotated_from_pubkey, fido2_attested_at, created_at'
      )
      .single()

    if (insErr) {
      throw new Error(`Failed enrolling replacement Ed25519 key: ${insErr.message}`)
    }
    enrolledNewKey = insNew

    await gameDb
      .from('mods')
      .update({ lineage_root_pubkey: newPubkeyB64 })
      .eq('mason_id', mason.id)
      .eq('lineage_root_pubkey', revokePubkeyB64)
  }

  const { error: revErr } = await gameDb
    .from('mason_signing_keys')
    .update({
      revoked_at: nowIso,
      revocation_reason: revocationReason,
    })
    .eq('mason_id', mason.id)
    .eq('public_key_b64', revokePubkeyB64)
    .is('revoked_at', null)

  if (revErr) {
    throw new Error(`Failed revoking Ed25519 signing key: ${revErr.message}`)
  }

  await writeDualAuditLog({
    gameDb,
    supabaseAdmin: undefined,
    gameId: game?.id || null,
    gameName: game?.name || null,
    spokeActorId: v_user_id,
    action: newPubkeyB64
      ? 'Rotated FIDO2-Attested Ed25519 Signing Key'
      : 'Revoked Ed25519 Signing Key',
    spokeTable: 'mason_signing_keys',
    targetId: mason.id,
    targetName: mason.name,
    reason: revocationReason,
  })

  return {
    ok: true,
    revoked_public_key_b64: revokePubkeyB64,
    new_key: enrolledNewKey,
  }
}
