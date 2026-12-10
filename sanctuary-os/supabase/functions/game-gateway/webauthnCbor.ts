/// <reference path="../deno.d.ts" />

function bytesToB64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeCborItem(bytes: Uint8Array, offset = 0): { value: any; offset: number } {
  if (offset >= bytes.length) throw new Error('CBOR unexpected EOF');
  const initial = bytes[offset++];
  const major = initial >> 5;
  const info = initial & 0x1f;

  function readLength(): number {
    if (info < 24) return info;
    if (info === 24) return bytes[offset++];
    if (info === 25) {
      const v = (bytes[offset] << 8) | bytes[offset + 1];
      offset += 2;
      return v;
    }
    if (info === 26) {
      const v =
        ((bytes[offset] << 24) >>> 0) +
        ((bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]);
      offset += 4;
      return v;
    }
    throw new Error('Unsupported CBOR length info: ' + info);
  }

  if (major === 0) return { value: readLength(), offset };
  if (major === 1) return { value: -1 - readLength(), offset };
  if (major === 2) {
    const len = readLength();
    const slice = bytes.subarray(offset, offset + len);
    offset += len;
    return { value: slice, offset };
  }
  if (major === 3) {
    const len = readLength();
    const str = new TextDecoder().decode(bytes.subarray(offset, offset + len));
    offset += len;
    return { value: str, offset };
  }
  if (major === 4) {
    const len = readLength();
    const arr: any[] = [];
    for (let i = 0; i < len; i++) {
      const res = decodeCborItem(bytes, offset);
      arr.push(res.value);
      offset = res.offset;
    }
    return { value: arr, offset };
  }
  if (major === 5) {
    const len = readLength();
    const map = new Map<any, any>();
    for (let i = 0; i < len; i++) {
      const k = decodeCborItem(bytes, offset);
      offset = k.offset;
      const v = decodeCborItem(bytes, offset);
      offset = v.offset;
      map.set(k.value, v.value);
    }
    return { value: map, offset };
  }
  if (major === 7) {
    if (info === 20) return { value: false, offset };
    if (info === 21) return { value: true, offset };
    if (info === 22) return { value: null, offset };
  }
  throw new Error('Unsupported CBOR major type: ' + major);
}

export function derSignatureToP1363(der: Uint8Array, coordBytes = 32): Uint8Array {
  if (der.length === coordBytes * 2 && der[0] !== 0x30) return der;
  let pos = 0;
  if (der[pos++] !== 0x30) throw new Error('Invalid DER ECDSA signature');
  const seqLen = der[pos++];
  if (seqLen & 0x80) {
    const nBytes = seqLen & 0x7f;
    pos += nBytes;
  }
  if (der[pos++] !== 0x02) throw new Error('Invalid DER ECDSA r-integer tag');
  const rLen = der[pos++];
  let r = der.subarray(pos, pos + rLen);
  pos += rLen;
  if (der[pos++] !== 0x02) throw new Error('Invalid DER ECDSA s-integer tag');
  const sLen = der[pos++];
  let s = der.subarray(pos, pos + sLen);

  while (r.length > coordBytes && r[0] === 0x00) r = r.subarray(1);
  while (s.length > coordBytes && s[0] === 0x00) s = s.subarray(1);
  if (r.length > coordBytes || s.length > coordBytes) {
    throw new Error('Invalid ECDSA coordinate length');
  }

  const out = new Uint8Array(coordBytes * 2);
  out.set(r, coordBytes - r.length);
  out.set(s, coordBytes * 2 - s.length);
  return out;
}

function padEcCoordinate(coord: Uint8Array, targetLen: number): Uint8Array {
  let clean = coord;
  while (clean.length > targetLen && clean[0] === 0x00) {
    clean = clean.subarray(1);
  }
  if (clean.length === targetLen) return clean;
  if (clean.length > targetLen) {
    throw new Error(`Invalid EC coordinate byte length (${clean.length} > ${targetLen})`);
  }
  const padded = new Uint8Array(targetLen);
  padded.set(clean, targetLen - clean.length);
  return padded;
}

export async function verifyCoseSignature(
  publicKeyCborBytes: Uint8Array,
  signedData: Uint8Array,
  signatureBytes: Uint8Array
): Promise<boolean> {
  const { value: coseMap } = decodeCborItem(publicKeyCborBytes, 0);
  const kty = coseMap.get(1);
  const alg = coseMap.get(3);

  // RSA PKCS#1 v1.5 (RS256 = -257, RS384 = -258, RS512 = -259)
  if (kty === 3 || alg === -257 || alg === -258 || alg === -259) {
    const n = coseMap.get(-1) as Uint8Array;
    const e = coseMap.get(-2) as Uint8Array;
    if (!n || !e) throw new Error('Missing RSA modulus or exponent in COSE key');
    const rsaSpec =
      alg === -258
        ? { hash: 'SHA-384', jwkAlg: 'RS384' }
        : alg === -259
          ? { hash: 'SHA-512', jwkAlg: 'RS512' }
          : { hash: 'SHA-256', jwkAlg: 'RS256' };
    const key = await crypto.subtle.importKey(
      'jwk',
      { kty: 'RSA', n: bytesToB64Url(n), e: bytesToB64Url(e), alg: rsaSpec.jwkAlg, ext: true },
      { name: 'RSASSA-PKCS1-v1_5', hash: rsaSpec.hash },
      false,
      ['verify']
    );
    return await crypto.subtle.verify(
      { name: 'RSASSA-PKCS1-v1_5' },
      key,
      signatureBytes as BufferSource,
      signedData as BufferSource
    );
  }

  // EC2 ECDSA: P-256 (-7, crv 1), CNSA 1.0 P-384 (-35, crv 2), P-521 (-36, crv 3)
  if (kty === 2 || alg === -7 || alg === -35 || alg === -36) {
    const crvCode = coseMap.get(-1);
    const x = coseMap.get(-2) as Uint8Array;
    const y = coseMap.get(-3) as Uint8Array;
    if (!x || !y) throw new Error('Missing EC coordinates in COSE key');

    const ecSpec =
      alg === -35 || crvCode === 2
        ? { crv: 'P-384', hash: 'SHA-384', coordBytes: 48 }
        : alg === -36 || crvCode === 3
          ? { crv: 'P-521', hash: 'SHA-512', coordBytes: 66 }
          : { crv: 'P-256', hash: 'SHA-256', coordBytes: 32 };

    const key = await crypto.subtle.importKey(
      'jwk',
      {
        kty: 'EC',
        crv: ecSpec.crv,
        x: bytesToB64Url(padEcCoordinate(x, ecSpec.coordBytes)),
        y: bytesToB64Url(padEcCoordinate(y, ecSpec.coordBytes)),
        ext: true,
      },
      { name: 'ECDSA', namedCurve: ecSpec.crv },
      false,
      ['verify']
    );
    const p1363Sig = derSignatureToP1363(signatureBytes, ecSpec.coordBytes);
    return await crypto.subtle.verify(
      { name: 'ECDSA', hash: ecSpec.hash },
      key,
      p1363Sig as BufferSource,
      signedData as BufferSource
    );
  }

  // OKP Ed25519 (-8)
  if (kty === 1 || alg === -8) {
    const x = coseMap.get(-2) as Uint8Array;
    if (!x) throw new Error('Missing Ed25519 public key bytes in COSE key');
    const key = await crypto.subtle.importKey(
      'jwk',
      { kty: 'OKP', crv: 'Ed25519', x: bytesToB64Url(x), ext: true },
      { name: 'Ed25519' },
      false,
      ['verify']
    );
    return await crypto.subtle.verify(
      { name: 'Ed25519' },
      key,
      signatureBytes as BufferSource,
      signedData as BufferSource
    );
  }

  throw new Error(`Unsupported COSE key type (${kty}) or algorithm (${alg})`);
}

export function isAllowedWebAuthnOrigin(originStr: string, rpId: string): boolean {
  try {
    const u = new URL(originStr);
    const host = u.hostname.toLowerCase();
    const target = (rpId || 'sanctuaryos.net').toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1') {
      return u.protocol === 'http:' || u.protocol === 'https:';
    }
    return u.protocol === 'https:' && (host === target || host.endsWith('.' + target));
  } catch {
    return false;
  }
}

export async function matchesAllowedRpIdHash(
  authDataBytes: Uint8Array,
  rpId: string,
  originStr: string
): Promise<boolean> {
  const candidates = new Set<string>([rpId || 'sanctuaryos.net']);
  try {
    const u = new URL(originStr);
    const host = u.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1') {
      candidates.add(host);
      candidates.add('localhost');
      candidates.add('127.0.0.1');
    }
  } catch {}

  for (const candidate of candidates) {
    const expectedRpIdHash = new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(candidate))
    );
    let matches = true;
    for (let i = 0; i < 32; i++) {
      if (authDataBytes[i] !== expectedRpIdHash[i]) {
        matches = false;
        break;
      }
    }
    if (matches) return true;
  }
  return false;
}

export function formatUuidFromBytes(bytes: Uint8Array): string {
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}
