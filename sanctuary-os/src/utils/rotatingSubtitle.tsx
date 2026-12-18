import React, { useSyncExternalStore } from "react";
import { useLexicon } from "../LexiconContext";

let currentSubtitleIdx = Math.floor(Math.random() * 12) + 1;
const subtitleListeners = new Set<() => void>();
let subtitleIntervalId: number | null = null;

function ensureSubtitleTimer() {
  if (subtitleIntervalId !== null || typeof window === "undefined") return;
  subtitleIntervalId = window.setInterval(() => {
    if (
      typeof document !== "undefined" &&
      (document.visibilityState === "hidden" ||
        (typeof document.hasFocus === "function" && !document.hasFocus()))
    ) {
      return;
    }
    let next = Math.floor(Math.random() * 12) + 1;
    if (next === currentSubtitleIdx) {
      next = (next % 12) + 1;
    }
    currentSubtitleIdx = next;
    subtitleListeners.forEach((l) => l());
  }, 20000);
}

function stopSubtitleTimerIfIdle() {
  if (subtitleListeners.size === 0 && subtitleIntervalId !== null && typeof window !== "undefined") {
    window.clearInterval(subtitleIntervalId);
    subtitleIntervalId = null;
  }
}

function subscribeSubtitleIndex(listener: () => void) {
  subtitleListeners.add(listener);
  ensureSubtitleTimer();
  return () => {
    subtitleListeners.delete(listener);
    stopSubtitleTimerIfIdle();
  };
}

function getSubtitleIndexSnapshot(): number {
  return currentSubtitleIdx;
}

export function useRotatingSubtitleIndex(): number {
  return useSyncExternalStore(
    subscribeSubtitleIndex,
    getSubtitleIndexSnapshot,
    getSubtitleIndexSnapshot
  );
}

export const RotatingBrandSubtitle = React.memo(function RotatingBrandSubtitle({
  className = "",
}: {
  className?: string;
}) {
  const { t } = useLexicon();
  const idx = useRotatingSubtitleIndex();
  const text = String(
    t(`sidebar_app_subtitle_${idx}`, "No Black Boxes") ||
      t("sidebar_app_subtitle_1", "No Black Boxes")
  );
  return <span className={className}>{text}</span>;
});
