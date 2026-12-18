import { listen } from "@tauri-apps/api/event";
import { isDesktop } from "./envUtils";

export type SanctuaryPowerMode = "active" | "background" | "minimized";

export interface SanctuaryPowerState {
  mode: SanctuaryPowerMode;
  minimized: boolean;
  focused: boolean;
  documentHidden: boolean;
}

export function computeEffectivePowerSleepMode(input: {
  minimized: boolean;
  documentHidden: boolean;
  focused: boolean;
  unfocusedsettled: boolean;
}): SanctuaryPowerMode {
  if (input.minimized || input.documentHidden) {
    return "minimized";
  }
  if (!input.focused && input.unfocusedsettled) {
    return "background";
  }
  return "active";
}

const BACKGROUND_SETTLE_DELAY_MS = 1200;

let currentState: SanctuaryPowerState = {
  mode: "active",
  minimized: false,
  focused: true,
  documentHidden: false,
};

let nativeMinimized = false;
let nativeFocused = true;
let unfocusedsettled = false;
let settleTimer = 0;
let initialized = false;

const subscribers = new Set<(state: SanctuaryPowerState) => void>();

function syncHtmlPowerAttributes(state: SanctuaryPowerState): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (!root) return;

  if (state.mode === "minimized") {
    root.setAttribute("data-sa-minimized", "true");
    root.setAttribute("data-sa-background", "true");
  } else if (state.mode === "background") {
    root.removeAttribute("data-sa-minimized");
    root.setAttribute("data-sa-background", "true");
  } else {
    root.removeAttribute("data-sa-minimized");
    root.removeAttribute("data-sa-background");
  }
}

function evaluateAndPublish(): void {
  const docHidden =
    typeof document !== "undefined" && document.visibilityState === "hidden";
  const docFocused =
    typeof document !== "undefined" && typeof document.hasFocus === "function"
      ? document.hasFocus()
      : true;
  const effectiveFocused = isDesktop()
    ? nativeFocused && docFocused
    : docFocused;
  const effectiveMinimized = nativeMinimized || docHidden;

  const nextMode = computeEffectivePowerSleepMode({
    minimized: effectiveMinimized,
    documentHidden: docHidden,
    focused: effectiveFocused,
    unfocusedsettled,
  });

  if (
    currentState.mode === nextMode &&
    currentState.minimized === effectiveMinimized &&
    currentState.focused === effectiveFocused &&
    currentState.documentHidden === docHidden
  ) {
    return;
  }

  currentState = {
    mode: nextMode,
    minimized: effectiveMinimized,
    focused: effectiveFocused,
    documentHidden: docHidden,
  };

  syncHtmlPowerAttributes(currentState);
  subscribers.forEach((fn) => {
    try {
      fn(currentState);
    } catch {}
  });
}

function scheduleBackgroundSettleCheck(): void {
  if (typeof window === "undefined") return;
  if (settleTimer) {
    window.clearTimeout(settleTimer);
    settleTimer = 0;
  }
  const docFocused =
    typeof document !== "undefined" && typeof document.hasFocus === "function"
      ? document.hasFocus()
      : true;
  const effectiveFocused = isDesktop()
    ? nativeFocused && docFocused
    : docFocused;

  if (effectiveFocused && !nativeMinimized) {
    unfocusedsettled = false;
    evaluateAndPublish();
    return;
  }

  evaluateAndPublish();
  settleTimer = window.setTimeout(() => {
    settleTimer = 0;
    unfocusedsettled = true;
    evaluateAndPublish();
  }, BACKGROUND_SETTLE_DELAY_MS);
}

export function getSanctuaryPowerState(): SanctuaryPowerState {
  return currentState;
}

export function isSanctuarySleeping(): boolean {
  return currentState.mode !== "active";
}

export function subscribeSanctuaryPowerState(
  listener: (state: SanctuaryPowerState) => void
): () => void {
  subscribers.add(listener);
  return () => {
    subscribers.delete(listener);
  };
}

export function initSanctuaryPowerSleepEngine(): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return () => {};
  }
  if (initialized) {
    return () => {};
  }
  initialized = true;

  const wakeImmediately = () => {
    nativeFocused = true;
    if (document.visibilityState !== "hidden") {
      nativeMinimized = false;
    }
    unfocusedsettled = false;
    if (settleTimer) {
      window.clearTimeout(settleTimer);
      settleTimer = 0;
    }
    evaluateAndPublish();
  };

  const onBlurOrVisibility = () => {
    scheduleBackgroundSettleCheck();
  };

  window.addEventListener("focus", wakeImmediately, { passive: true });
  window.addEventListener("blur", onBlurOrVisibility, { passive: true });
  window.addEventListener("pointerdown", wakeImmediately, { passive: true });
  window.addEventListener("keydown", wakeImmediately, { passive: true });
  document.addEventListener("visibilitychange", onBlurOrVisibility, {
    passive: true,
  });

  let unlistenTauri: (() => void) | null = null;
  if (isDesktop()) {
    listen<{ minimized?: boolean; focused?: boolean }>(
      "sanctuary-window-power-state",
      (ev) => {
        const payload = ev?.payload;
        if (!payload) return;
        if (typeof payload.minimized === "boolean") {
          nativeMinimized = payload.minimized;
        }
        if (typeof payload.focused === "boolean") {
          nativeFocused = payload.focused;
        }
        if (!nativeMinimized && nativeFocused) {
          unfocusedsettled = false;
          if (settleTimer) {
            window.clearTimeout(settleTimer);
            settleTimer = 0;
          }
          evaluateAndPublish();
        } else {
          scheduleBackgroundSettleCheck();
        }
      }
    )
      .then((fn) => {
        unlistenTauri = fn;
      })
      .catch(() => {});
  }

  scheduleBackgroundSettleCheck();

  return () => {
    initialized = false;
    if (settleTimer) {
      window.clearTimeout(settleTimer);
      settleTimer = 0;
    }
    window.removeEventListener("focus", wakeImmediately);
    window.removeEventListener("blur", onBlurOrVisibility);
    window.removeEventListener("pointerdown", wakeImmediately);
    window.removeEventListener("keydown", wakeImmediately);
    document.removeEventListener("visibilitychange", onBlurOrVisibility);
    if (unlistenTauri) unlistenTauri();
  };
}
