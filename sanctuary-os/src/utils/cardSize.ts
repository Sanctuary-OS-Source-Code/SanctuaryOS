export type SanctuaryCardSize = "auto" | "small" | "medium" | "large";

export const CARD_SIZE_STORAGE_KEY = "sanctuary_card_size";

export function normalizeCardSize(raw?: string | null): SanctuaryCardSize {
  const clean = String(raw || "")
    .trim()
    .toLowerCase();
  if (clean === "small" || clean === "medium" || clean === "large" || clean === "auto") {
    return clean;
  }
  return "auto";
}

export function getStoredCardSize(): SanctuaryCardSize {
  try {
    if (typeof localStorage !== "undefined") {
      return normalizeCardSize(localStorage.getItem(CARD_SIZE_STORAGE_KEY));
    }
  } catch {
    // Ignore storage access errors in restricted sandboxes
  }
  return "auto";
}

export function isHandheldOrDeckViewport(
  width?: number,
  height?: number,
  userAgent?: string
): boolean {
  const w =
    typeof width === "number"
      ? width
      : typeof window !== "undefined"
        ? window.innerWidth
        : 1920;
  const h =
    typeof height === "number"
      ? height
      : typeof window !== "undefined"
        ? window.innerHeight
        : 1080;
  const ua =
    typeof userAgent === "string"
      ? userAgent
      : typeof navigator !== "undefined"
        ? navigator.userAgent || ""
        : "";

  if (/Steam Deck|SteamOS|Valve Steam Gamepad/i.test(ua)) {
    return true;
  }
  return w >= 900 && w <= 1366 && h <= 860;
}

export function syncDeckViewportAttribute(): void {
  if (typeof document === "undefined" || typeof window === "undefined") return;
  const root = document.documentElement;
  if (!root) return;
  if (isHandheldOrDeckViewport()) {
    root.dataset.saDeck = "true";
  } else {
    delete root.dataset.saDeck;
  }
}

export function applyCardSizeToDocument(size: SanctuaryCardSize): SanctuaryCardSize {
  const valid = normalizeCardSize(size);
  if (typeof document !== "undefined" && document.documentElement) {
    document.documentElement.dataset.saCardSize = valid;
    syncDeckViewportAttribute();
  }
  return valid;
}

let cardSizeListenerInstalled = false;

export function installGlobalCardSizeSync(): void {
  if (typeof window === "undefined") return;
  applyCardSizeToDocument(getStoredCardSize());
  if (cardSizeListenerInstalled) return;
  cardSizeListenerInstalled = true;
  window.addEventListener("resize", syncDeckViewportAttribute, { passive: true });
}
