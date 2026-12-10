export async function hashString(input: string): Promise<string> {
    const encoder = new TextEncoder();
    const data = encoder.encode(input);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    const hashHex = hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
    return hashHex;
}

/**
 * Synchronous non-reversible 64-bit FNV-1a hex digest for obfuscating local filesystem paths
 * and draft/manifest identifiers inside `localStorage` keys without storing raw PII/usernames.
 */
export function fnv1aHashHex(input: string): string {
    let h1 = 0x811c9dc5;
    let h2 = 0x01000193;
    const str = String(input || '');
    for (let i = 0; i < str.length; i++) {
        const ch = str.charCodeAt(i);
        h1 ^= ch;
        h1 = Math.imul(h1, 0x01000193);
        h2 ^= ch ^ (i & 0xff);
        h2 = Math.imul(h2, 0x01000193);
    }
    return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function isValidUUID(val: unknown): boolean {
    if (typeof val !== 'string') return false;
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val.trim());
}

const SHARE_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * Generates an unbiased CSPRNG Blueprint/Staging share code using rejection sampling.
 */
export function generateCsprngShareCode(length = 6): string {
    const cleanLen = Math.max(1, Math.min(64, Math.floor(length)));
    const radix = SHARE_CODE_ALPHABET.length;
    const maxUnbiased = 256 - (256 % radix);
    let out = '';
    const buf = new Uint8Array(Math.max(16, cleanLen * 2));
    while (out.length < cleanLen) {
        globalThis.crypto.getRandomValues(buf);
        for (let i = 0; i < buf.length && out.length < cleanLen; i++) {
            if (buf[i] < maxUnbiased) {
                out += SHARE_CODE_ALPHABET[buf[i] % radix];
            }
        }
    }
    return out;
}
