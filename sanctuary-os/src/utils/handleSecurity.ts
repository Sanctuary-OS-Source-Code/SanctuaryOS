/**
 * Unicode Handle & Alias Integrity Guard
 * Mitigates NFKC collision / lookalike-Unicode account takeover (CVE-2026-155101 class)
 * and Trojan-Source bidirectional / zero-width handle spoofing while preserving
 * non-Latin single-script global usernames (pure Cyrillic, Greek, CJK, etc.).
 */

const INVISIBLE_OR_BIDI_CONTROL_REGEX =
  /[\u0000-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0]/;

const LATIN_LETTER_REGEX = /[A-Za-z\u00C0-\u024F]/;
const CYRILLIC_LETTER_REGEX = /[\u0400-\u052F\u2DE0-\u2DFF\uA640-\uA69F]/;
const GREEK_LETTER_REGEX = /[\u0370-\u03FF\u1F00-\u1FFF]/;

export type SanctuaryHandleValidationFailure =
  | "length"
  | "invisible_or_bidi"
  | "mixed_script_homograph";

export interface SanctuaryHandleValidationResult {
  valid: boolean;
  normalized: string;
  reason?: SanctuaryHandleValidationFailure;
}

export function validateAndNormalizeSanctuaryHandle(
  rawHandle: string,
  minLength = 2,
  maxLength = 32
): SanctuaryHandleValidationResult {
  const raw = String(rawHandle ?? "");
  // Check raw input first because NFKC can strip or fold certain format/default-ignorable points
  if (INVISIBLE_OR_BIDI_CONTROL_REGEX.test(raw)) {
    return {
      valid: false,
      normalized: raw.trim(),
      reason: "invisible_or_bidi",
    };
  }

  const normalized = raw.normalize("NFKC").trim();
  if (INVISIBLE_OR_BIDI_CONTROL_REGEX.test(normalized)) {
    return {
      valid: false,
      normalized,
      reason: "invisible_or_bidi",
    };
  }

  if (normalized.length < minLength || normalized.length > maxLength) {
    return {
      valid: false,
      normalized,
      reason: "length",
    };
  }

  const hasLatin = LATIN_LETTER_REGEX.test(normalized);
  const hasCyrillic = CYRILLIC_LETTER_REGEX.test(normalized);
  const hasGreek = GREEK_LETTER_REGEX.test(normalized);
  if (
    (hasLatin && hasCyrillic) ||
    (hasLatin && hasGreek) ||
    (hasCyrillic && hasGreek)
  ) {
    return {
      valid: false,
      normalized,
      reason: "mixed_script_homograph",
    };
  }

  return {
    valid: true,
    normalized,
  };
}
