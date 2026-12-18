import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLexicon } from "../../LexiconContext";
import { HexToRGB, PRESET_COLORS, RGBToHex } from "../../chameleon-components/ChameleonShared";
import { Slider } from "./Slider";

function normalizeHex6(raw: string, fallback = "#5CE1E6"): string {
  const trimmed = (raw || "").trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return trimmed.toUpperCase();
  }
  if (/^[0-9a-fA-F]{6}$/.test(trimmed)) {
    return `#${trimmed.toUpperCase()}`;
  }
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const r = trimmed[1];
    const g = trimmed[2];
    const b = trimmed[3];
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  return fallback.toUpperCase();
}

function rgbToHsv(r255: number, g255: number, b255: number): { h: number; s: number; v: number } {
  const r = r255 / 255;
  const g = g255 / 255;
  const b = b255 / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;

  let h = 0;
  if (d !== 0) {
    if (max === r) {
      h = ((g - b) / d) % 6;
    } else if (max === g) {
      h = (b - r) / d + 2;
    } else {
      h = (r - g) / d + 4;
    }
    h = Math.round(h * 60);
    if (h < 0) h += 360;
  }

  const s = max === 0 ? 0 : d / max;
  const v = max;
  return { h, s, v };
}

function hsvToHex(hDeg: number, sNorm: number, vNorm: number): string {
  const h = ((hDeg % 360) + 360) % 360;
  const s = Math.max(0, Math.min(1, sNorm));
  const v = Math.max(0, Math.min(1, vNorm));

  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;

  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (h < 60) {
    r1 = c;
    g1 = x;
  } else if (h < 120) {
    r1 = x;
    g1 = c;
  } else if (h < 180) {
    g1 = c;
    b1 = x;
  } else if (h < 240) {
    g1 = x;
    b1 = c;
  } else if (h < 300) {
    r1 = x;
    b1 = c;
  } else {
    r1 = c;
    b1 = x;
  }

  return RGBToHex(
    Math.round((r1 + m) * 255),
    Math.round((g1 + m) * 255),
    Math.round((b1 + m) * 255)
  ).toUpperCase();
}

export function SanctuaryColorPicker({
  value,
  onChange,
  disabled = false,
  className = "",
}: {
  value: string;
  onChange: (nextHex: string) => void;
  disabled?: boolean;
  className?: string;
}) {
  const { t } = useLexicon();
  const safeHex = useMemo(() => normalizeHex6(value), [value]);
  const rgb = useMemo(() => HexToRGB(safeHex), [safeHex]);
  const derivedHsv = useMemo(() => rgbToHsv(rgb.r, rgb.g, rgb.b), [rgb.r, rgb.g, rgb.b]);

  const [isOpen, setIsOpen] = useState(false);
  const [hueMemo, setHueMemo] = useState<number>(derivedHsv.h);
  const [hexDraft, setHexDraft] = useState<string>(safeHex);
  const [coords, setCoords] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const [favColors, setFavColors] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem("sanctuary_fav_colors");
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const svFieldRef = useRef<HTMLDivElement | null>(null);
  const isDraggingSvRef = useRef<boolean>(false);

  useEffect(() => {
    setHexDraft(safeHex);
    if (derivedHsv.s > 0.02) {
      setHueMemo(derivedHsv.h);
    }
  }, [safeHex, derivedHsv.h, derivedHsv.s]);

  const effectiveHue = derivedHsv.s > 0.02 ? derivedHsv.h : hueMemo;

  const updatePopoverPosition = useCallback(() => {
    const btn = triggerRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const popW = 296;
    const popH = 388;
    const margin = 12;

    let left = rect.left;
    if (left + popW > window.innerWidth - margin) {
      left = Math.max(margin, window.innerWidth - popW - margin);
    }
    let top = rect.bottom + 8;
    if (top + popH > window.innerHeight - margin) {
      top = Math.max(margin, rect.top - popH - 8);
    }
    setCoords({ top, left });
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    updatePopoverPosition();
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsOpen(false);
    };
    const handleResizeOrScroll = () => updatePopoverPosition();
    window.addEventListener("keydown", handleKey);
    window.addEventListener("resize", handleResizeOrScroll);
    window.addEventListener("scroll", handleResizeOrScroll, true);
    return () => {
      window.removeEventListener("keydown", handleKey);
      window.removeEventListener("resize", handleResizeOrScroll);
      window.removeEventListener("scroll", handleResizeOrScroll, true);
    };
  }, [isOpen, updatePopoverPosition]);

  const applySvFromPointer = useCallback(
    (clientX: number, clientY: number) => {
      const box = svFieldRef.current;
      if (!box) return;
      const rect = box.getBoundingClientRect();
      const s = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
      const v = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / Math.max(1, rect.height)));
      onChange(hsvToHex(effectiveHue, s, v));
    },
    [effectiveHue, onChange]
  );

  useEffect(() => {
    if (!isOpen) return;
    const onMove = (e: PointerEvent) => {
      if (!isDraggingSvRef.current) return;
      applySvFromPointer(e.clientX, e.clientY);
    };
    const onUp = () => {
      isDraggingSvRef.current = false;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [isOpen, applySvFromPointer]);

  const toggleFavColor = (hex: string) => {
    const upper = normalizeHex6(hex);
    setFavColors((prev) => {
      const exists = prev.some((c) => c.toUpperCase() === upper);
      const next = exists
        ? prev.filter((c) => c.toUpperCase() !== upper)
        : [upper, ...prev].slice(0, 16);
      try {
        localStorage.setItem("sanctuary_fav_colors", JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const pureHueHex = useMemo(() => hsvToHex(effectiveHue, 1, 1), [effectiveHue]);
  const isFav = favColors.some((c) => c.toUpperCase() === safeHex);

  return (
    <div className={`flex items-center gap-2 ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        onClick={() => {
          if (!disabled) setIsOpen((v) => !v);
        }}
        className="relative w-10 h-10 rounded-xl sa-glass-swatch shrink-0 cursor-pointer border border-[color-mix(in_srgb,var(--text)_18%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_34%,transparent)] transition-all overflow-hidden disabled:opacity-50"
      >
        <div className="w-full h-full" style={{ backgroundColor: safeHex }} />
        <span className="material-symbols-outlined !text-[12px] text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)] absolute bottom-1 right-1 opacity-80 pointer-events-none">
          {t("icon_colorize", "colorize")}
        </span>
      </button>

      <input
        type="text"
        disabled={disabled}
        value={hexDraft}
        onChange={(e) => {
          const val = e.target.value;
          setHexDraft(val);
          if (/^#?[0-9a-fA-F]{6}$/.test(val.trim())) {
            onChange(normalizeHex6(val));
          }
        }}
        onBlur={() => setHexDraft(safeHex)}
        className="h-10 flex-1 min-w-0 glass-surface rounded-xl px-3 text-xs font-mono font-bold uppercase tracking-wider text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)] disabled:opacity-50"
      />

      {isOpen &&
        createPortal(
          <>
            <div
              className="fixed inset-0 z-[94999] pointer-events-auto"
              onClick={() => setIsOpen(false)}
            />
            <div
              ref={popoverRef}
              style={{ top: coords.top, left: coords.left }}
              onClick={(e) => e.stopPropagation()}
              className="fixed z-[95000] w-[296px] p-3.5 rounded-2xl glass-panel sa-dropdown-popover border border-[color-mix(in_srgb,var(--text)_16%,transparent)] shadow-2xl flex flex-col gap-3 pointer-events-auto animate-in fade-in zoom-in-95 duration-150"
            >
              {/* 2D Saturation / Brightness Spectrum Field */}
              <div
                ref={svFieldRef}
                onPointerDown={(e) => {
                  isDraggingSvRef.current = true;
                  applySvFromPointer(e.clientX, e.clientY);
                }}
                style={{ backgroundColor: pureHueHex }}
                className="relative w-full h-36 rounded-xl overflow-hidden cursor-crosshair select-none border border-[color-mix(in_srgb,var(--text)_16%,transparent)]"
              >
                <div
                  className="absolute inset-0"
                  style={{
                    background: "linear-gradient(to right, #FFFFFF 0%, rgba(255,255,255,0) 100%)",
                  }}
                />
                <div
                  className="absolute inset-0"
                  style={{
                    background: "linear-gradient(to bottom, rgba(0,0,0,0) 0%, #000000 100%)",
                  }}
                />
                <div
                  style={{
                    left: `${derivedHsv.s * 100}%`,
                    top: `${(1 - derivedHsv.v) * 100}%`,
                    backgroundColor: safeHex,
                  }}
                  className="absolute w-4 h-4 -ml-2 -mt-2 rounded-full border-2 border-white shadow-[0_0_6px_rgba(0,0,0,0.85)] pointer-events-none"
                />
              </div>

              {/* Hue + Hex Header Row */}
              <div className="flex items-center gap-2.5">
                <div
                  className="w-8 h-8 rounded-lg shrink-0 border border-white/25 shadow-inner"
                  style={{ backgroundColor: safeHex }}
                />
                <div className="flex-1 flex flex-col gap-1">
                  <span className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("color_picker_hue", "Hue Spectrum")}
                  </span>
                  <Slider
                    min={0}
                    max={360}
                    step={1}
                    value={effectiveHue}
                    onChange={(e) => {
                      const nextHue = Number(e.target.value) || 0;
                      setHueMemo(nextHue);
                      onChange(
                        hsvToHex(
                          nextHue,
                          Math.max(0.08, derivedHsv.s),
                          Math.max(0.08, derivedHsv.v)
                        )
                      );
                    }}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => toggleFavColor(safeHex)}
                  className="w-8 h-8 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] flex items-center justify-center cursor-pointer shrink-0"
                >
                  <span
                    className={`material-symbols-outlined !text-[16px] ${
                      isFav ? "text-[var(--warning)]" : "text-[var(--subtext)]"
                    }`}
                  >
                    {isFav ? t("icon_star", "star") : t("icon_star_border", "star_border")}
                  </span>
                </button>
              </div>

              {/* Precision R / G / B Sliders */}
              <div className="flex flex-col gap-1.5 pt-2 border-t border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-black w-4 text-center text-[var(--danger)]">
                    {t("color_r", "R")}
                  </span>
                  <Slider
                    min={0}
                    max={255}
                    value={rgb.r}
                    onChange={(e) =>
                      onChange(RGBToHex(Number(e.target.value) || 0, rgb.g, rgb.b).toUpperCase())
                    }
                    className="flex-1"
                  />
                  <code className="text-[10px] font-mono font-bold text-[var(--text)] w-7 text-right">
                    {rgb.r}
                  </code>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-black w-4 text-center text-[var(--success)]">
                    {t("color_g", "G")}
                  </span>
                  <Slider
                    min={0}
                    max={255}
                    value={rgb.g}
                    onChange={(e) =>
                      onChange(RGBToHex(rgb.r, Number(e.target.value) || 0, rgb.b).toUpperCase())
                    }
                    className="flex-1"
                  />
                  <code className="text-[10px] font-mono font-bold text-[var(--text)] w-7 text-right">
                    {rgb.g}
                  </code>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-black w-4 text-center text-[var(--accent)]">
                    {t("color_b", "B")}
                  </span>
                  <Slider
                    min={0}
                    max={255}
                    value={rgb.b}
                    onChange={(e) =>
                      onChange(RGBToHex(rgb.r, rgb.g, Number(e.target.value) || 0).toUpperCase())
                    }
                    className="flex-1"
                  />
                  <code className="text-[10px] font-mono font-bold text-[var(--text)] w-7 text-right">
                    {rgb.b}
                  </code>
                </div>
              </div>

              {/* Curated & Saved Swatches */}
              <div className="grid grid-cols-8 gap-1.5 pt-2 border-t border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
                {(favColors.length > 0
                  ? [...favColors.slice(0, 8), ...PRESET_COLORS.slice(0, 8)]
                  : PRESET_COLORS.slice(0, 16)
                ).map((sw, i) => {
                  const active = sw.toUpperCase() === safeHex;
                  return (
                    <button
                      key={`${sw}_${i}`}
                      type="button"
                      onClick={() => onChange(normalizeHex6(sw))}
                      style={{ backgroundColor: sw }}
                      className={`w-full aspect-square rounded-md sa-glass-swatch cursor-pointer transition-transform hover:scale-110 ${
                        active ? "ring-2 ring-white scale-105" : ""
                      }`}
                    />
                  );
                })}
              </div>
            </div>
          </>,
          document.getElementById("sa-portals") || document.body
        )}
    </div>
  );
}
