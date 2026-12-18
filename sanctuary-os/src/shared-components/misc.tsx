import { useLexicon } from '../LexiconContext';
import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { openUrl } from '@tauri-apps/plugin-opener';
import { useModalStore } from '../store/modalStore';
import { isDesktop } from '../utils/envUtils';
import { SidePanelContext } from "./layout";
import { HoverTooltip } from "./alerts";
export function sanitizeExternalHttpsUrl(rawUrl?: string | null): string | null {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\r\n\0]/.test(trimmed)) return null;
  // Reject explicit unsafe URI schemes before auto-prefixing https://
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^https?:\/\//i.test(trimmed)) {
    return null;
  }
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed.replace(/^\/+/, "")}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === "https:") {
      return parsed.toString();
    }
    const isLocalDev =
      Boolean((import.meta as any)?.env?.DEV) &&
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
    return isLocalDev ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export const handleOpenUrl = (url: string) => {
  const safeUrl = sanitizeExternalHttpsUrl(url);
  if (!safeUrl) return;

  if (!isDesktop()) {
    window.open(safeUrl, "_blank", "noopener,noreferrer");
    return;
  }

  const { useInternalBrowser, setSideBrowserUrl, setIsSideBrowserOpen } =
    useModalStore.getState();
  const isLockdownActive =
    typeof document !== "undefined" &&
    document.body.classList.contains("sa-malware-lockdown");
  if (useInternalBrowser && !isLockdownActive) {
    setSideBrowserUrl(safeUrl);
    setIsSideBrowserOpen(true);
  } else {
    openUrl(safeUrl).catch(() => {
      window.open(safeUrl, "_blank", "noopener,noreferrer");
    });
  }
};
export const fetchAllPaginated = async (queryFn: () => any) => {
  const allData: any[] = [];
  let from = 0;
  const step = 999;
  while (true) {
    const { data, error } = await queryFn().range(from, from + step);
    if (error) return { data: allData, error };
    if (!data || data.length === 0) break;
    allData.push(...data);
    if (data.length <= step) break;
    from += step + 1;
  }
  return { data: allData, error: null };
};
export function useIsMobile() {
  const [isMobile, setIsMobile] = React.useState(window.innerWidth < 768);
  React.useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);
  return isMobile;
}
export function FilterPopover({
  className = "",
  buttonClassName = "",
  icon = "tune",
  label,
  options,
  multiSelect,
  children,
  activeTab,
  setTab,
  defaultTab,
  variant = "default",
  iconOnly = false,
}: any) {
  const { t } = useLexicon();
  const isInsideSidePanel = React.useContext(SidePanelContext);
  const effectiveVariant =
    variant === "inline"
      ? "inline"
      : variant === "panel"
        ? "panel"
        : isInsideSidePanel
          ? "panel"
          : variant;

  const [isOpen, setIsOpen] = useState(false);
  const instanceId = React.useId();
  const btnRef = React.useRef<HTMLButtonElement>(null);
  const popoverRef = React.useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState({ top: 0, left: 0, maxH: 560 });

  useEffect(() => {
    if (!isOpen) return;
    window.dispatchEvent(
      new CustomEvent("sa-close-popovers", { detail: { id: instanceId, triggerEl: btnRef.current } }),
    );
    const onOtherOpen = (e: any) => {
      const detailId = typeof e.detail === "object" && e.detail !== null ? e.detail.id : e.detail;
      const triggerEl = typeof e.detail === "object" && e.detail !== null ? e.detail.triggerEl : null;
      if (detailId === instanceId) return;
      if (triggerEl && popoverRef.current && popoverRef.current.contains(triggerEl)) return;
      setIsOpen(false);
    };
    window.addEventListener("sa-close-popovers", onOtherOpen);
    return () => window.removeEventListener("sa-close-popovers", onOtherOpen);
  }, [isOpen, instanceId]);

  const computeInitialPopoverCoords = () => {
    if (!btnRef.current || typeof window === "undefined") {
      return { top: 0, left: 0, maxH: 560 };
    }
    const rect = btnRef.current.getBoundingClientRect();
    const estWidth = 220;
    const maxViewportHeight = Math.max(240, window.innerHeight - 28);
    let leftPos = rect.left >= window.innerWidth / 2 ? rect.right - estWidth : rect.left;
    leftPos = Math.max(12, Math.min(leftPos, window.innerWidth - estWidth - 12));
    const topPos = rect.bottom + 8;
    const availableMaxH = Math.max(
      200,
      Math.min(maxViewportHeight, window.innerHeight - topPos - 14),
    );
    return { top: topPos, left: leftPos, maxH: availableMaxH };
  };

  React.useLayoutEffect(() => {
    if (!isOpen) return;
    const updatePosition = () => {
      if (btnRef.current) {
        const rect = btnRef.current.getBoundingClientRect();
        let leftPos = rect.left;
        let topPos = rect.bottom + 8;
        const maxViewportHeight = Math.max(240, window.innerHeight - 28);

        if (popoverRef.current) {
          const popWidth = popoverRef.current.offsetWidth;
          const innerScroll = popoverRef.current.firstElementChild as HTMLElement | null;
          const naturalHeight =
            (innerScroll ? innerScroll.scrollHeight : 0) ||
            popoverRef.current.offsetHeight ||
            320;
          const popHeight = Math.min(naturalHeight + 8, maxViewportHeight);

          leftPos =
            rect.left >= window.innerWidth / 2
              ? rect.right - popWidth
              : rect.left;
          leftPos = Math.max(
            12,
            Math.min(leftPos, window.innerWidth - popWidth - 12),
          );

          if (topPos + popHeight > window.innerHeight - 14) {
            topPos = Math.max(14, window.innerHeight - popHeight - 14);
          }
        } else {
          leftPos =
            rect.left >= window.innerWidth / 2 ? rect.right - 220 : rect.left;
          leftPos = Math.max(12, Math.min(leftPos, window.innerWidth - 220 - 12));
        }

        const availableMaxH = Math.max(
          200,
          Math.min(maxViewportHeight, window.innerHeight - topPos - 14),
        );
        setCoords((prev) =>
          Math.abs(prev.top - topPos) < 1 &&
          Math.abs(prev.left - leftPos) < 1 &&
          Math.abs(prev.maxH - availableMaxH) < 1
            ? prev
            : {
                top: topPos,
                left: leftPos,
                maxH: availableMaxH,
              },
        );
      }
    };
    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [isOpen]);

  const isOptionActive = (id: string) => {
    if (multiSelect) {
      return Array.isArray(activeTab)
        ? activeTab.includes(id)
        : activeTab === id;
    }
    return activeTab === id;
  };

  const effectiveDefaultTab =
    defaultTab !== undefined
      ? defaultTab
      : options && options.length > 0
        ? options[0].id
        : undefined;

  const hasActiveFilter =
    activeTab === "active" ||
    (multiSelect
      ? Array.isArray(activeTab) && activeTab.length > 0
      : activeTab !== undefined &&
        activeTab !== null &&
        String(activeTab).toLowerCase() !== "all" &&
        String(activeTab).toLowerCase() !== "any" &&
        activeTab !== effectiveDefaultTab);

  const baseBg =
    effectiveVariant === "inline"
      ? "bg-transparent"
      : "glass-surface";
  const hoverBg =
    effectiveVariant === "inline"
      ? "hover:bg-[color-mix(in_srgb,var(--text)_8%,transparent)]"
      : "";
  const borderClass =
    effectiveVariant === "inline"
      ? "border-none text-[var(--subtext)] hover:text-[var(--text)]"
      : "border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--text)] opacity-75 hover:opacity-100 hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)]";

  const activeStateClass =
    effectiveVariant === "inline"
      ? "bg-[color-mix(in_srgb,var(--text)_8%,transparent)] !text-[var(--accent)] !opacity-100 border-none"
      : "sa-glass-active !text-[var(--text)] !opacity-100";

  const showLabelText = Boolean(label && !iconOnly);
  const isFlushCell = Boolean(
    buttonClassName &&
      (buttonClassName.includes("rounded-none") ||
        buttonClassName.includes("!rounded-none"))
  );
  const radiusClass = isFlushCell
    ? "rounded-none"
    : effectiveVariant === "inline"
      ? "rounded-xl"
      : "rounded-[var(--radius)]";

  return (
    <div className={`relative ${className}`}>
      <button
        ref={btnRef}
        type="button"
        onClick={() => {
          if (!isOpen) {
            setCoords(computeInitialPopoverCoords());
          }
          setIsOpen(!isOpen);
        }}
        className={`flex items-center justify-center gap-2 ${isFlushCell ? "h-full" : "h-12"} ${showLabelText ? "px-5" : "w-12"} ${radiusClass} transition-colors group relative cursor-pointer ${baseBg} ${hoverBg} ${
          isOpen || hasActiveFilter ? activeStateClass : borderClass
        } ${buttonClassName}`}
      >
        <span className="material-symbols-outlined !text-[20px]">{icon}</span>
        {showLabelText && (
          <span className="text-[10px] font-black uppercase tracking-widest leading-none pt-0.5">
            {label}
          </span>
        )}
        {iconOnly && label && <HoverTooltip title={label} />}
      </button>

      {isOpen &&
        (() => {
          const portalRoot = document.getElementById("sa-portals");
          if (!portalRoot) return null;

          return createPortal(
            <>
              <div
                className="!fixed inset-0 pointer-events-auto"
                style={{ zIndex: 200000 }}
                onClick={() => setIsOpen(false)}
              />
              <div
                ref={popoverRef}
                onClick={(e) => e.stopPropagation()}
                className="!fixed glass-panel portal-glass-fix sa-dropdown-popover pointer-events-auto animate-in fade-in duration-100 flex flex-col min-w-[210px] !rounded-2xl w-max max-w-[calc(100vw-32px)] overflow-hidden text-[var(--text)]"
                style={{
                  zIndex: 200001,
                  top: coords.top,
                  left: coords.left,
                  maxHeight: `${coords.maxH}px`,
                  margin: 0,
                  bottom: "auto",
                  transition: "none",
                  "--glass-x": `${Math.round(coords.left)}px`,
                  "--glass-y": `${Math.round(coords.top)}px`,
                } as React.CSSProperties}
              >
                <div
                  className="relative z-10 flex-1 overflow-y-auto custom-scrollbar flex flex-col p-1.5 gap-1 w-full"
                  style={{ maxHeight: `${coords.maxH}px` }}
                >
                  {children
                    ? children
                    : options?.map((opt: any) => {
                        const active = isOptionActive(opt.id);
                        return (
                          <button
                            key={opt.id}
                            onClick={() => {
                              if (multiSelect) {
                                const current = Array.isArray(activeTab)
                                  ? activeTab
                                  : activeTab
                                    ? [activeTab]
                                    : [];
                                const newVals = current.includes(opt.id)
                                  ? current.filter((v: any) => v !== opt.id)
                                  : [...current, opt.id];
                                setTab(newVals);
                              } else {
                                setTab(opt.id);
                                setIsOpen(false);
                              }
                            }}
                            className={`sa-dropdown-item flex items-center justify-between gap-3 w-full px-3 py-2 group relative overflow-hidden cursor-pointer ${
                              active
                                ? "is-selected font-bold"
                                : "font-semibold"
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              {multiSelect && (
                                <div
                                  style={{ borderRadius: "5px" }} className={`w-4 h-4 border flex items-center justify-center transition-colors shrink-0 ${active ? "bg-[color-mix(in_srgb,var(--text)_12%,transparent)] border-[color-mix(in_srgb,var(--text)_34%,transparent)] text-[var(--accent)]" : "bg-transparent border-[color-mix(in_srgb,var(--text)_22%,transparent)] group-hover:border-[color-mix(in_srgb,var(--text)_40%,transparent)]"}`}
                                >
                                  {active && (
                                    <span className="material-symbols-outlined !text-[12px] font-bold">
                                      {t("icon_check", "check") || "check"}
                                    </span>
                                  )}
                                </div>
                              )}
                              <span className="text-xs capitalize tracking-wide leading-tight text-left truncate">
                                {opt.label}
                              </span>
                            </div>
                            {active && !multiSelect && (
                              <span className="material-symbols-outlined !text-[16px] text-[var(--accent)] shrink-0">
                                {t("icon_check", "check") || "check"}
                              </span>
                            )}
                          </button>
                        );
                      })}
                </div>
              </div>
            </>,
            portalRoot,
          );
        })()}
    </div>
  );
}
