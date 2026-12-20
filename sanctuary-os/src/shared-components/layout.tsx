import { useLexicon, normalizeAllCapsForThemeCase } from '../LexiconContext';
import { useTheme } from '../ThemeContext';
import { isLinuxDesktop } from '../utils/envUtils';
import { getStaticNoiseDataUrl } from '../utils/noiseTexture';
import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { PanelHeaderButton } from "./buttons";
import { ActionPill, HoverTooltip } from "./alerts";
export const HeaderActionPortalContext = React.createContext(false);

type HubActionsStoreState = {
  hubActions: any[];
  portalCount: number;
};

const hubActionsStore: {
  state: HubActionsStoreState;
  listeners: Set<() => void>;
} = {
  state: { hubActions: [], portalCount: 0 },
  listeners: new Set(),
};

function notifyHubActionsListeners() {
  hubActionsStore.listeners.forEach((l) => l());
}

export function setGlobalHubActions(actions: any[]) {
  hubActionsStore.state = { ...hubActionsStore.state, hubActions: actions };
  notifyHubActionsListeners();
}

export function adjustHeaderPortalCount(delta: number) {
  hubActionsStore.state = {
    ...hubActionsStore.state,
    portalCount: Math.max(0, hubActionsStore.state.portalCount + delta),
  };
  notifyHubActionsListeners();
}

export function useHubActionsState() {
  const [state, setState] = React.useState(hubActionsStore.state);
  React.useEffect(() => {
    const listener = () => setState(hubActionsStore.state);
    hubActionsStore.listeners.add(listener);
    listener();
    return () => {
      hubActionsStore.listeners.delete(listener);
    };
  }, []);
  return state;
}

export const DeferredRender = ({ children }: { children: React.ReactNode }) => {
  return <>{children}</>;
};
export function PixelSnapper() {
  return null;
}
export const AccordionDrawer = ({
  children,
  isOpen,
}: {
  children: React.ReactNode;
  isOpen: boolean;
}) => {
  const [render, setRender] = React.useState(isOpen);
  const [visible, setVisible] = React.useState(isOpen);

  React.useEffect(() => {
    if (isOpen) {
      setRender(true);
      const timer = setTimeout(() => setVisible(true), 16);
      return () => clearTimeout(timer);
    } else {
      setVisible(false);
      const timer = setTimeout(() => setRender(false), 320);
      return () => clearTimeout(timer);
    }
  }, [isOpen]);

  if (!render) return null;

  return (
    <div
      className={`col-span-full relative z-30 grid transition-[grid-template-rows,opacity] duration-300 ease-out ${visible ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0 pointer-events-none"}`}
    >
      <div className="overflow-hidden min-h-0">
        <div className="pt-2 pb-8 px-1">{children}</div>
      </div>
    </div>
  );
};
export const SidePanelContext = React.createContext(false);

interface ExtractedPanelHeaderAction {
  key: string;
  icon?: React.ReactNode;
  label: React.ReactNode;
  onClick?: (e: any) => void;
  disabled?: boolean;
  variant?: string;
  isActive?: boolean;
  className?: string;
  overflow?: boolean;
}

function extractPanelHeaderActionItems(
  node: React.ReactNode,
  parentOverflow = false,
): ExtractedPanelHeaderAction[] {
  if (
    !node ||
    typeof node === "boolean" ||
    typeof node === "string" ||
    typeof node === "number"
  ) {
    return [];
  }
  if (Array.isArray(node)) {
    return node.flatMap((child) =>
      extractPanelHeaderActionItems(child, parentOverflow),
    );
  }
  if (React.isValidElement(node)) {
    const props = (node.props || {}) as any;
    const isOverflow = Boolean(parentOverflow || props.overflow);
    const isPanelBtn =
      node.type === PanelHeaderButton ||
      (typeof node.type === "function" &&
        (node.type as any).name === "PanelHeaderButton") ||
      (props.icon !== undefined &&
        (props.tooltip !== undefined || props.label !== undefined) &&
        props.children === undefined);

    if (isPanelBtn) {
      const resolvedVariant = props.isDestructive
        ? "danger"
        : props.isAccent
          ? "accent"
          : props.variant || "default";
      const label = props.label || props.tooltip || "";
      return [
        {
          key: String(node.key ?? label ?? Math.random()),
          icon: props.icon,
          label,
          onClick: props.onClick,
          disabled: Boolean(props.disabled),
          variant: resolvedVariant,
          isActive: Boolean(props.isActive || props.active),
          className: props.className || "",
          overflow: isOverflow,
        },
      ];
    }

    if (props.children) {
      return extractPanelHeaderActionItems(props.children, isOverflow);
    }
  }
  return [];
}

function SidePanelHeaderActionBar({
  headerActions,
  showCloseButton,
  onClose,
  className = "",
}: {
  headerActions?: React.ReactNode;
  showCloseButton: boolean;
  onClose: () => void;
  className?: string;
}) {
  const { t } = useLexicon();
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isMobileMenuViewport, setIsMobileMenuViewport] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth < 768 : false,
  );
  const instanceId = React.useId();
  const mobileTriggerRef = useRef<HTMLDivElement>(null);
  const desktopTriggerRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState({ top: 0, left: 0 });

  const actionItems = React.useMemo(
    () => extractPanelHeaderActionItems(headerActions),
    [headerActions],
  );
  const desktopOverflowItems = React.useMemo(
    () => actionItems.filter((item) => item.overflow),
    [actionItems],
  );
  const hasDesktopOverflow = desktopOverflowItems.length > 0;
  const visibleMenuItems = isMobileMenuViewport
    ? actionItems
    : desktopOverflowItems;

  const totalButtons = actionItems.length + (showCloseButton ? 1 : 0);
  const collapseOnMobile =
    hasDesktopOverflow || (actionItems.length >= 2 && totalButtons > 2);

  const getActiveTriggerEl = () => {
    const isMobile =
      typeof window !== "undefined" ? window.innerWidth < 768 : false;
    return (
      (isMobile ? mobileTriggerRef.current : desktopTriggerRef.current) ||
      mobileTriggerRef.current ||
      desktopTriggerRef.current
    );
  };

  useEffect(() => {
    if (!isMenuOpen) return;
    window.dispatchEvent(
      new CustomEvent("sa-close-popovers", {
        detail: { id: instanceId, triggerEl: getActiveTriggerEl() },
      }),
    );
    const onOtherOpen = (e: any) => {
      const detailId =
        typeof e.detail === "object" && e.detail !== null
          ? e.detail.id
          : e.detail;
      const triggerEl =
        typeof e.detail === "object" && e.detail !== null
          ? e.detail.triggerEl
          : null;
      if (detailId === instanceId) return;
      if (
        triggerEl &&
        popoverRef.current &&
        popoverRef.current.contains(triggerEl)
      ) {
        return;
      }
      setIsMenuOpen(false);
    };
    window.addEventListener("sa-close-popovers", onOtherOpen);
    return () => window.removeEventListener("sa-close-popovers", onOtherOpen);
  }, [isMenuOpen, instanceId]);

  React.useLayoutEffect(() => {
    if (!isMenuOpen) return;
    const updatePosition = () => {
      const isMobile = window.innerWidth < 768;
      setIsMobileMenuViewport(isMobile);
      if (!isMobile && !hasDesktopOverflow) {
        setIsMenuOpen(false);
        return;
      }
      const activeTrigger = isMobile
        ? mobileTriggerRef.current
        : desktopTriggerRef.current;
      if (activeTrigger) {
        const rect = activeTrigger.getBoundingClientRect();
        let leftPos = rect.right - 220;
        if (popoverRef.current) {
          const popWidth = popoverRef.current.offsetWidth;
          leftPos =
            rect.left >= window.innerWidth / 2
              ? rect.right - popWidth
              : rect.left;
          leftPos = Math.max(
            8,
            Math.min(leftPos, window.innerWidth - popWidth - 8),
          );
        } else {
          leftPos = Math.max(
            8,
            Math.min(leftPos, window.innerWidth - 220 - 8),
          );
          requestAnimationFrame(updatePosition);
        }
        setCoords((prev) =>
          Math.abs(prev.top - (rect.bottom + 8)) < 1 &&
          Math.abs(prev.left - leftPos) < 1
            ? prev
            : {
                top: rect.bottom + 8,
                left: leftPos,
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
  }, [isMenuOpen, hasDesktopOverflow]);

  const portalRoot =
    typeof document !== "undefined"
      ? document.getElementById("sa-portals") || document.body
      : null;

  const renderMenuTriggerButton = (refObj: React.RefObject<HTMLDivElement | null>) => (
    <div ref={refObj} className="flex items-center h-full shrink-0">
      <PanelHeaderGroup>
        <PanelHeaderButton
          icon={t("icon_more_vert", "more_vert")}
          tooltip={t("sidebar_actions", "Actions")}
          isActive={isMenuOpen}
          onClick={() => {
            const isMobile = window.innerWidth < 768;
            setIsMobileMenuViewport(isMobile);
            if (!isMenuOpen) {
              const activeTrigger = isMobile
                ? mobileTriggerRef.current
                : desktopTriggerRef.current;
              if (activeTrigger) {
                const rect = activeTrigger.getBoundingClientRect();
                const leftPos = Math.max(
                  8,
                  Math.min(rect.right - 220, window.innerWidth - 220 - 8),
                );
                setCoords({ top: rect.bottom + 8, left: leftPos });
              }
            }
            setIsMenuOpen((prev) => !prev);
          }}
        />
      </PanelHeaderGroup>
    </div>
  );

  return (
    <div
      className={`flex items-center z-50 glass-surface rounded-2xl h-11 shrink-0 overflow-hidden ${className}`}
    >
      {headerActions &&
        (collapseOnMobile ? (
          <>
            <div className="flex md:hidden items-center h-full">
              {renderMenuTriggerButton(mobileTriggerRef)}
            </div>
            <div className="hidden md:flex items-center h-full divide-x divide-[color-mix(in_srgb,var(--text)_8%,transparent)]">
              {headerActions}
              {hasDesktopOverflow && renderMenuTriggerButton(desktopTriggerRef)}
            </div>
          </>
        ) : (
          <div className="flex items-center h-full divide-x divide-[color-mix(in_srgb,var(--text)_8%,transparent)]">
            {headerActions}
          </div>
        ))}

      {showCloseButton && (
        <div data-sa-panel-close="true" className="contents">
          <PanelHeaderGroup
            className={
              headerActions
                ? "border-l border-[color-mix(in_srgb,var(--text)_8%,transparent)]"
                : ""
            }
          >
            <PanelHeaderButton
              icon={t("icon_close", "close")}
              tooltip={t("btn_close", "Close") || "Close"}
              variant="danger"
              onClick={onClose}
            />
          </PanelHeaderGroup>
        </div>
      )}

      {isMenuOpen &&
        portalRoot &&
        createPortal(
          <>
            <div
              className="!fixed inset-0 pointer-events-auto"
              style={{ zIndex: 200000 }}
              onClick={() => setIsMenuOpen(false)}
            />
            <div
              ref={popoverRef}
              onClick={(e) => e.stopPropagation()}
              className="!fixed glass-panel portal-glass-fix sa-dropdown-popover pointer-events-auto animate-in fade-in duration-100 flex flex-col min-w-[210px] w-max max-w-[calc(100vw-24px)] max-h-[80vh] !rounded-2xl overflow-hidden text-[var(--text)] shadow-2xl"
              style={
                {
                  zIndex: 200001,
                  top: coords.top,
                  left: coords.left,
                  margin: 0,
                  bottom: "auto",
                  transition: "none",
                  "--glass-x": `${Math.round(coords.left)}px`,
                  "--glass-y": `${Math.round(coords.top)}px`,
                } as React.CSSProperties
              }
            >
              <div className="relative z-10 flex-1 overflow-y-auto custom-scrollbar flex flex-col p-1.5 gap-1 w-full max-h-[80vh]">
                {visibleMenuItems.map((action, idx) => {
                  const isDanger =
                    action.variant === "danger" || action.variant === "error";
                  const isWarning = action.variant === "warning";
                  const isSuccess = action.variant === "success";
                  const isAccent =
                    action.variant === "accent" || action.isActive;

                  const iconColor = isDanger
                    ? "text-[var(--danger)]"
                    : isWarning
                      ? "text-[var(--warning)]"
                      : isSuccess
                        ? "text-[var(--success)]"
                        : isAccent
                          ? "text-[var(--accent)]"
                          : "text-[var(--subtext)] group-hover/item:text-[var(--text)]";

                  return (
                    <button
                      key={`${action.key}-${idx}`}
                      type="button"
                      disabled={action.disabled}
                      onClick={(e) => {
                        if (action.disabled) return;
                        setIsMenuOpen(false);
                        action.onClick?.(e);
                      }}
                      className={`sa-dropdown-item flex items-center justify-between gap-3 w-full px-3 py-2.5 rounded-xl text-left group/item relative overflow-hidden transition-all ${
                        action.disabled
                          ? "opacity-40 cursor-not-allowed"
                          : "cursor-pointer"
                      } ${
                        action.isActive
                          ? "is-selected sa-glass-active font-bold"
                          : "font-semibold"
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {action.icon && (
                          <span
                            className={`material-symbols-outlined !text-[18px] shrink-0 transition-colors ${iconColor}`}
                          >
                            {action.icon}
                          </span>
                        )}
                        <span
                          className={`text-xs capitalize tracking-wide leading-snug text-left truncate ${
                            isDanger
                              ? "text-[var(--danger)]"
                              : "text-[var(--text)]"
                          }`}
                        >
                          {action.label}
                        </span>
                      </div>
                      {action.isActive && (
                        <span className="material-symbols-outlined !text-[16px] text-[var(--accent)] shrink-0">
                          {t("icon_check", "check")}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </>,
          portalRoot,
        )}
    </div>
  );
}
export function SidePanel({
  isOpen,
  onClose,
  title,
  subtitle,
  icon,
  iconColorClass,
  children,
  actions,
  headerActions,
  footer,
  widthClass = "w-full md:w-[600px]",
  backdropZ = "z-[40000]",
  panelZ = "z-[40001]",
  noScroll = false,
  noPadding = false,
  hideHeader = false,
  badgeText,
  ambientGlows,
  isResizable = false,
  defaultWidth = 800,
  noBackdropDim = false,
  noPanelBlur = false,
  footerClass,
  panelClass,
  panelStyle,
  position,
  keepMounted = false,
  forceShowCloseBtn = false,
  coverImage,
  hideCloseButton = false,
  passthroughBackdrop = false,
}: {
  isOpen: boolean;
  onClose: () => void;
  title?: React.ReactNode | string;
  subtitle?: React.ReactNode;
  icon?: string;
  iconColorClass?: string;
  children: React.ReactNode;
  actions?: React.ReactNode;
  headerActions?: React.ReactNode;
  footer?: React.ReactNode;
  widthClass?: string;
  backdropZ?: string;
  panelZ?: string;
  noScroll?: boolean;
  noPadding?: boolean;
  hideHeader?: boolean;
  badgeText?: string;
  ambientGlows?: React.ReactNode;
  isResizable?: boolean;
  defaultWidth?: number;
  noBackdropDim?: boolean;
  noPanelBlur?: boolean;
  footerClass?: string;
  panelClass?: string;
  panelStyle?: React.CSSProperties;
  position?: "left" | "right";
  keepMounted?: boolean;
  coverImage?: string;
  forceShowCloseBtn?: boolean;
  hideCloseButton?: boolean;
  passthroughBackdrop?: boolean;
}) {
  const theme = useTheme();
  const depth = React.useContext(PanelDepthContext);
  const parentPanelZ = React.useContext(PanelParentZContext);
  const [shouldRender, setShouldRender] = useState(isOpen);
  const [isAnimatingOut, setIsAnimatingOut] = useState(false);
  const resolvedDefaultWidth = isLinuxDesktop()
    ? Math.min(defaultWidth || 800, 560)
    : defaultWidth || 800;
  const [panelWidth, setPanelWidth] = useState<number>(resolvedDefaultWidth);
  useEffect(() => {
    if (defaultWidth) {
      setPanelWidth(isLinuxDesktop() ? Math.min(defaultWidth, 560) : defaultWidth);
    }
  }, [defaultWidth]);
  const [isResizing, setIsResizing] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const dragWidthRef = useRef<number>(resolvedDefaultWidth);

  useEffect(() => {
    if (!isResizing) return;
    const handleMouseMove = (e: MouseEvent) => {
      const newWidth = Math.max(
        400,
        Math.min(window.innerWidth - e.clientX, window.innerWidth - 100),
      );
      dragWidthRef.current = newWidth;
      if (panelRef.current) {
        panelRef.current.style.width = `${newWidth}px`;
      }
    };
    const handleMouseUp = () => {
      setIsResizing(false);
      setPanelWidth(dragWidthRef.current);
    };

    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);
    return () => {
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
    };
  }, [isResizing, defaultWidth]);

  const [isAnimatingIn, setIsAnimatingIn] = useState(isOpen);
  const wasEverOpenRef = useRef(isOpen);

  useEffect(() => {
    if (isOpen) {
      wasEverOpenRef.current = true;
      window.dispatchEvent(
        new CustomEvent("sa-close-popovers", { detail: "side-panel" }),
      );
      setShouldRender(true);
      setIsAnimatingOut(false);
      setIsAnimatingIn(true);
      const timer = setTimeout(() => setIsAnimatingIn(false), 270);
      return () => clearTimeout(timer);
    } else if (shouldRender && !keepMounted) {
      setIsAnimatingOut(true);
      const timer = setTimeout(() => {
        setShouldRender(false);
        setIsAnimatingOut(false);
      }, 250);
      return () => clearTimeout(timer);
    }
  }, [isOpen, shouldRender, keepMounted]);

  const isPanelClosed = !isOpen || isAnimatingOut;
  const effectiveShouldRender = isOpen || shouldRender || keepMounted;
  const effectiveAnimatingIn = isAnimatingIn || (isOpen && !shouldRender);

  React.useLayoutEffect(() => {
    if (!effectiveShouldRender && !wasEverOpenRef.current) return;
    window.dispatchEvent(new Event("sa-side-panel-state"));
    return () => {
      if (wasEverOpenRef.current) {
        window.dispatchEvent(new Event("sa-side-panel-state"));
      }
    };
  }, [isPanelClosed, effectiveShouldRender, passthroughBackdrop]);

  if (!effectiveShouldRender) return null;

  const calculatedBackdropZ = 50000 + depth * 100;
  const calculatedPanelZ = 50000 + depth * 100 + 1;
  const parsedBackdropZ = parseInt(backdropZ.replace(/\D/g, "")) || 40000;
  const parsedPanelZ = parseInt(panelZ.replace(/\D/g, "")) || 40001;
  const finalBackdropZ =
    depth > 0
      ? Math.max(calculatedBackdropZ, parsedBackdropZ, parentPanelZ + 10)
      : parsedBackdropZ;
  const finalPanelZ =
    depth > 0
      ? Math.max(calculatedPanelZ, parsedPanelZ, finalBackdropZ + 1)
      : parsedPanelZ;

  const panelContent = (
    <PanelDepthContext.Provider value={depth + 1}>
      <PanelParentZContext.Provider value={finalPanelZ}>
        <SidePanelContext.Provider value={true}>
        <div
          className={`sa-side-panel-wrapper ${!isPanelClosed ? "sa-panel-open" : ""}`}
          data-depth={depth}
          data-passthrough={passthroughBackdrop ? "true" : undefined}
          style={
            keepMounted && isPanelClosed
              ? {
                  display: "none",
                  opacity: 0,
                  pointerEvents: "none",
                  visibility: "hidden",
                }
              : {
                  opacity: 1,
                  pointerEvents: isPanelClosed || passthroughBackdrop ? "none" : "auto",
                  transition: "opacity 0.2s ease-in-out",
                }
          }
        >
          {isResizing && (
            <div className="fixed inset-0 z-[100010] cursor-col-resize" />
          )}
          <div
            className={`sa-side-panel-backdrop fixed inset-0 z-0 ${depth > 0 || noBackdropDim ? "bg-transparent" : ""} ${isPanelClosed || passthroughBackdrop ? "pointer-events-none" : ""} ${isAnimatingOut ? "animate-out fade-out opacity-0 duration-200" : "animate-in fade-in duration-200"}`}
            style={{
              zIndex: finalBackdropZ,
              pointerEvents: isPanelClosed || passthroughBackdrop ? "none" : "auto",
              ...(depth === 0 && !noBackdropDim
                ? {
                    backgroundColor: "var(--glass-backdrop-dim, rgba(0, 0, 0, 0.14))",
                  }
                : {}),
            }}
            onClick={isPanelClosed || passthroughBackdrop ? undefined : onClose}
          />
          <div
            ref={panelRef}
            className={`sa-side-panel-window ${position === "left" ? "sa-panel-left" : "sa-panel-right"} fixed top-0 bottom-0 h-full ${position === "left" ? "left-0 md:left-[calc(var(--sidebarWidth,260px)+1.5rem)] border-t border-b border-r border-l-0 rounded-r-3xl !rounded-l-none" : "right-0 border-t border-b border-l border-r-0 rounded-l-3xl !rounded-r-none"} overflow-hidden ${isResizable ? "" : widthClass} max-md:!w-full max-md:!max-w-[100vw] max-md:!rounded-none max-md:!border-x-0 flex flex-col ${depth > 0 ? "" : panelZ} ${isResizing ? "!transition-none !duration-0 select-none" : ""} ${panelClass || ""} ${keepMounted ? "" : isAnimatingOut ? (position === "left" ? "sa-panel-slide-out-left" : "sa-panel-slide-out-right") : effectiveAnimatingIn ? (position === "left" ? "sa-panel-slide-left" : "sa-panel-slide-right") : ""}`}
            style={{
              zIndex: finalPanelZ,
              pointerEvents: isPanelClosed || isResizing ? "none" : "auto",
              visibility: keepMounted && isPanelClosed ? "hidden" : "visible",
              borderTopColor: "var(--glass-border-top)",
              borderLeftColor: "var(--glass-border-left)",
              borderRightColor: "var(--glass-border-right)",
              borderBottomColor: "var(--glass-border-bottom)",
              backgroundColor: "var(--glass-drawer-bg, rgba(15, 23, 42, 0.18))",
              boxShadow: "var(--glass-drawer-shadow)",
              ...(isResizable
                ? {
                    width: `${isResizing ? dragWidthRef.current : panelWidth}px`,
                    maxWidth:
                      position === "left"
                        ? "calc(100vw - var(--sidebarWidth, 260px) - 2.25rem)"
                        : "calc(100vw - var(--sidebarWidth, 260px) - 2rem)",
                  }
                : {}),
              ...panelStyle,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Liquid Glass Specular Edge Catchlights */}
            <div className="pointer-events-none absolute inset-x-8 top-0 h-[1.5px] bg-gradient-to-r from-transparent via-white/35 to-transparent z-40" />
            <div className="pointer-events-none absolute inset-y-8 left-0 w-[1px] bg-gradient-to-b from-white/25 via-white/10 to-transparent z-40" />
            {theme.ambientNoise && !isLinuxDesktop() && (
              <div
                className="absolute inset-0 z-[-1] opacity-[0.4] pointer-events-none"
                style={{
                  backgroundImage: getStaticNoiseDataUrl()
                    ? `url("${getStaticNoiseDataUrl()}")`
                    : undefined,
                  backgroundRepeat: "repeat",
                  backgroundSize: "96px 96px",
                }}
              />
            )}
            {isResizable && (
              <div
                className="absolute top-0 left-0 w-2.5 h-full cursor-col-resize hover:bg-[color-mix(in_srgb,var(--accent)_30%,transparent)] z-[100] transition-colors flex flex-col items-center justify-center opacity-0 hover:opacity-100"
                onMouseDown={() => setIsResizing(true)}
              >
                <div className="w-1 h-12 rounded-full bg-[var(--accent)]" />
              </div>
            )}

            {ambientGlows && (
              <div
                className="absolute inset-0 overflow-hidden pointer-events-none z-[-1] rounded-[inherit]"
              >
                {ambientGlows}
              </div>
            )}

            {hideHeader && (forceShowCloseBtn || headerActions) && (
              <SidePanelHeaderActionBar
                headerActions={headerActions}
                showCloseButton={forceShowCloseBtn}
                onClose={onClose}
                className="absolute top-6 right-6 z-[10000]"
              />
            )}

            {!hideHeader && (
              <div
                className={`px-3.5 pt-3 pb-2.5 max-md:pt-[calc(env(safe-area-inset-top,0px)+0.75rem)] max-md:border-b max-md:border-[color-mix(in_srgb,var(--text)_10%,transparent)] max-md:bg-[color-mix(in_srgb,var(--glass-drawer-bg,rgba(15,23,42,0.45))_65%,transparent)] sm:px-6 sm:pt-4 sm:pb-3 md:px-7 md:pt-5 md:pb-3.5 shrink-0 relative z-30 ${coverImage ? "pt-36 sm:pt-48" : ""} flex flex-row items-center justify-between gap-2.5 sm:gap-3 md:gap-5 w-full`}
              >
                {coverImage && (
                  <div className="absolute inset-0 overflow-hidden pointer-events-none z-[-1] rounded-tl-[inherit] rounded-tr-[inherit]">
                    <div
                      className="absolute inset-0 bg-cover bg-center bg-no-repeat transition-transform duration-1000 scale-100 opacity-60"
                      style={{ backgroundImage: `url('${coverImage}')` }}
                    />
                    <div className="absolute inset-0 bg-gradient-to-b from-transparent via-[color-mix(in_srgb,var(--bg)_60%,transparent)] to-[color-mix(in_srgb,var(--bg)_65%,transparent)] pointer-events-none" />
                  </div>
                )}

                <div className="glass-surface rounded-2xl px-3 py-2 sm:px-4 sm:py-2.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-center gap-3 md:gap-3.5 relative z-10 flex-1 min-w-0">
                  {icon && (
                    <div
                      className="w-9 h-9 sm:w-10 sm:h-10 md:w-11 md:h-11 rounded-xl border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0 relative group/iconbox"
                    >
                      <span
                        className={`material-symbols-outlined !text-[18px] sm:!text-[20px] md:!text-[22px] opacity-90 group-hover/iconbox:opacity-100 group-hover/iconbox:scale-110 transition-all duration-300 ${(iconColorClass || "theme-text-accent").split(" ").filter((c: string) => !c.startsWith("border-") && !c.startsWith("bg-")).join(" ")}`}
                      >
                        {icon}
                      </span>
                    </div>
                  )}
                  <div className="flex flex-col min-w-0 flex-1 justify-center">
                    <h2 className="leading-snug md:leading-tight text-[15px] sm:text-lg md:text-xl font-black text-[var(--text)] capitalize tracking-tight line-clamp-2 md:truncate break-words w-full m-0">
                      {title}
                    </h2>
                    {subtitle && (
                      <span className="text-[9.5px] md:text-[10px] font-bold text-[var(--subtext)] opacity-80 mt-0.5 capitalize tracking-normal sm:tracking-wider md:tracking-[0.18em] leading-snug line-clamp-2 break-words">
                        {subtitle}
                      </span>
                    )}
                  </div>
                </div>

                {(headerActions || !hideCloseButton) && (
                  <SidePanelHeaderActionBar
                    headerActions={headerActions}
                    showCloseButton={!hideCloseButton}
                    onClose={onClose}
                    className="self-center"
                  />
                )}
              </div>
            )}

            {noScroll ? (
              <div
                className={`flex-1 min-h-0 flex flex-col relative z-10 overflow-hidden ${noPadding ? "" : "p-4 max-md:pb-[calc(env(safe-area-inset-bottom,0px)+1.5rem)] sm:p-6 md:p-7"} ${isResizing ? "pointer-events-none select-none" : ""}`}
              >
                {children}
              </div>
            ) : (
              <div
                className={`sa-side-panel-scroll flex-1 min-h-0 relative z-10 overflow-x-hidden overflow-y-auto custom-scrollbar ${isResizing ? "pointer-events-none select-none overflow-hidden" : ""}`}
              >
                <div
                  className={`min-h-full flex flex-col ${noPadding ? "" : "px-4 pt-3 pb-7 max-md:pb-[calc(env(safe-area-inset-bottom,0px)+1.75rem)] sm:px-6 sm:pt-4 sm:pb-8 md:px-7 md:pt-5 md:pb-9"}`}
                >
                  {children}
                </div>
              </div>
            )}

            {(footer || actions) && (
              <div
                className={`px-4 sm:px-6 pb-4 max-md:pb-[calc(env(safe-area-inset-bottom,0px)+1.25rem)] pt-3.5 sm:pt-5 md:px-7 md:pb-7 flex flex-wrap justify-center items-center gap-2.5 sm:gap-4 shrink-0 relative z-30 border-t border-[color-mix(in_srgb,var(--text)_8%,rgba(255,255,255,0.14))] ${footerClass || ""}`}
              >
                {footer}
                {actions}
              </div>
            )}
          </div>
        </div>
        </SidePanelContext.Provider>
      </PanelParentZContext.Provider>
    </PanelDepthContext.Provider>
  );

  const portalRoot = document.getElementById("sa-portals") || document.body;
  return createPortal(panelContent, portalRoot);
}
export const PanelDepthContext = React.createContext(0);
export const PanelParentZContext = React.createContext(0);
export function PanelHeaderGroup({
  children,
  className = "",
  overflow = false,
}: any) {
  if (overflow) return null;
  return (
    <div className={`sa-panel-header-group flex items-stretch self-stretch h-full divide-x divide-[color-mix(in_srgb,var(--text)_8%,transparent)] shrink-0 ${className}`}>
      {children}
    </div>
  );
}
export function ViewHeader({
  title,
  subtitle,
  icon,
  iconColorClass = "text-[var(--accent)]",
  children,
  onSubtitleClick,
  onTitleClick,
  breadcrumb,
  shape = "circle",
  hubActions,
}: any) {
  const { portalCount } = useHubActionsState();

  React.useLayoutEffect(() => {
    if (hubActions && hubActions.length > 0) {
      setGlobalHubActions(hubActions);
      return () => setGlobalHubActions([]);
    }
  }, [hubActions]);

  const shapeClass =
    shape === "square" ? "rounded-lg" : "rounded-xl";
  return (
    <header className="flex flex-col md:flex-row w-full justify-between items-stretch md:items-center mb-6 md:mb-8 shrink-0 gap-3 md:gap-5">
      <div className="glass-panel rounded-2xl p-2.5 pr-4 md:p-3 md:pr-5 flex items-center gap-3 md:gap-3.5 min-w-0 w-fit max-w-full overflow-hidden relative group/header">
        {icon && (typeof icon !== "string" || icon.trim().length > 0) && (
          <div
            className={`w-9 h-9 md:w-11 md:h-11 ${shapeClass} flex items-center justify-center shrink-0 glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] relative group [&_.material-symbols-outlined]:!text-[18px] md:[&_.material-symbols-outlined]:!text-[22px]`}
          >
            {typeof icon === "string" ? (
              <span
                className={`material-symbols-outlined !text-[18px] md:!text-[22px] relative z-10 ${(iconColorClass || "text-[var(--accent)]").split(" ").filter((c: string) => !c.startsWith("border-") && !c.startsWith("bg-")).join(" ")}`}
              >
                {icon}
              </span>
            ) : (
              icon
            )}
          </div>
        )}
        <div className="flex flex-col gap-1 items-start justify-center text-left min-w-0 max-w-full">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 w-full min-w-0 max-w-full">
            <h1
              className={`text-base md:text-xl font-black tracking-tight leading-tight m-0 text-left text-[var(--text)] min-w-0 max-w-full whitespace-normal break-words transition-colors ${onTitleClick ? "hover:theme-text-accent cursor-pointer" : ""}`}
              onClick={onTitleClick}
            >
              {title}
            </h1>
            {breadcrumb && (
              <div className="flex items-center min-w-0 max-w-full">
                <span className="inline-flex items-center justify-center px-2.5 py-0.5 min-h-[22px] max-w-full rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[10px] md:text-[11px] font-black uppercase tracking-wider text-[var(--text)]">
                  <span className="truncate leading-snug">{breadcrumb}</span>
                </span>
              </div>
            )}
          </div>
          {subtitle && (
            <h2
              className={`text-[10px] md:text-[11px] font-medium tracking-wide text-[var(--subtext)] m-0 text-left opacity-80 leading-snug break-words w-full max-w-2xl ${breadcrumb ? "mt-1" : ""} ${onSubtitleClick ? "hover:theme-text-accent cursor-pointer transition-colors" : ""}`}
              onClick={onSubtitleClick}
            >
              {subtitle}
            </h2>
          )}
        </div>
      </div>
      <div
        id="hub-header-actions"
        className="flex items-center justify-end gap-3 w-full md:flex-1 max-w-5xl md:ml-auto empty:hidden"
      >
        {children}
        {portalCount === 0 && hubActions && hubActions.length > 0 && (
          <ActionPill
            searchQuery=""
            setSearchQuery={() => {}}
            hideSearch={true}
            actions={hubActions}
          />
        )}
      </div>
    </header>
  );
}
export function HeaderActionPortal({
  children,
}: {
  children: React.ReactNode;
}) {
  const [portalRoot, setPortalRoot] = React.useState<
    HTMLElement | null | undefined
  >(undefined);

  React.useLayoutEffect(() => {
    adjustHeaderPortalCount(1);
    return () => adjustHeaderPortalCount(-1);
  }, []);

  React.useEffect(() => {
    let animationFrameId: number;
    let attempts = 0;
    const findRoot = () => {
      const root = document.getElementById("hub-header-actions");
      if (root) {
        setPortalRoot(root);
      } else {
        attempts++;
        if (attempts > 10) {
          setPortalRoot(null); // Fallback to inline
        } else {
          animationFrameId = requestAnimationFrame(findRoot);
        }
      }
    };
    findRoot();
    return () => cancelAnimationFrame(animationFrameId);
  }, []);

  const wrappedChildren = (
    <HeaderActionPortalContext.Provider value={true}>
      {children}
    </HeaderActionPortalContext.Provider>
  );

  if (portalRoot === undefined) return null; // Still searching
  if (portalRoot === null) return wrappedChildren; // Fallback to inline

  return createPortal(wrappedChildren, portalRoot);
}
export function EmptyState({
  icon,
  title,
  subtitle,
  action,
  minHeightClass = "min-h-[220px]",
  className = "",
}: {
  icon: string;
  title?: string;
  subtitle?: string;
  action?: React.ReactNode;
  minHeightClass?: string;
  className?: string;
}) {
  const { t } = useLexicon();
  const rawIcon = (icon || "inbox").trim();
  const baseIconKey = rawIcon.replace(/^icon_/, "").toLowerCase();
  const resolvedIcon = rawIcon.startsWith("icon_")
    ? t(rawIcon, rawIcon.replace(/^icon_/, ""))
    : t(`icon_${rawIcon}`, rawIcon);

  const lowerTitle = String(title || "").toLowerCase();
  const lowerSub = String(subtitle || "").toLowerCase();
  const combinedText = `${baseIconKey} ${lowerTitle} ${lowerSub}`;

  const isLoadingState =
    baseIconKey.includes("sync") ||
    baseIconKey.includes("autorenew") ||
    baseIconKey.includes("refresh") ||
    baseIconKey.includes("hourglass") ||
    /\b(loading|syncing|synchronizing|fetching|verifying|accessing|scanning|processing|connecting|intercepting|calculating|searching)\b/.test(
      lowerTitle,
    );

  const shouldSpinIcon =
    baseIconKey.includes("sync") ||
    baseIconKey.includes("autorenew") ||
    baseIconKey.includes("refresh") ||
    baseIconKey.includes("progress_activity");

  const isAuthState =
    baseIconKey === "lock" ||
    baseIconKey === "key" ||
    baseIconKey === "vpn_key" ||
    baseIconKey.includes("shield_lock") ||
    /\b(login|sign in|clearance required|authentication)\b/.test(lowerTitle);

  const isAllClearState =
    !isLoadingState &&
    !isAuthState &&
    (baseIconKey === "check_circle" ||
      baseIconKey === "verified" ||
      baseIconKey === "verified_user" ||
      baseIconKey === "task_alt" ||
      baseIconKey === "gpp_good" ||
      baseIconKey === "health_and_safety" ||
      /\b(all clear|all caught up|no conflicts|no alerts|no differences|no issues|healthy|queues clear|zero issues)\b/.test(
        lowerTitle,
      ));

  const isSearchFilterState =
    !isLoadingState &&
    !isAuthState &&
    !isAllClearState &&
    (baseIconKey.includes("search") ||
      baseIconKey.includes("filter") ||
      /\b(search|filter|matching|criteria)\b/.test(combinedText));

  const isRepliesState =
    !isLoadingState &&
    !isAuthState &&
    !isAllClearState &&
    (baseIconKey === "forum" ||
      baseIconKey === "chat" ||
      baseIconKey === "chat_bubble" ||
      baseIconKey === "comment" ||
      baseIconKey === "quickreply" ||
      /\b(replies|reply|comments|discussion)\b/.test(lowerTitle));

  const isTransmissionsState =
    !isLoadingState &&
    !isAuthState &&
    !isAllClearState &&
    !isRepliesState &&
    (baseIconKey === "cell_tower" ||
      baseIconKey === "dynamic_feed" ||
      baseIconKey === "satellite_alt" ||
      baseIconKey === "campaign" ||
      baseIconKey === "podcasts" ||
      baseIconKey === "rss_feed" ||
      /\b(transmission|transmissions|comm-link|dispatch|dispatches|broadcast|posts|feed)\b/.test(
        lowerTitle,
      ));

  const isHistoryState =
    !isLoadingState &&
    !isAuthState &&
    !isAllClearState &&
    (baseIconKey.includes("history") ||
      baseIconKey === "restore" ||
      baseIconKey === "schedule" ||
      /\b(snapshot|snapshots|history|timeline|backup|backups|time capsule)\b/.test(
        lowerTitle,
      ));

  const semanticColorVar = isAllClearState
    ? "var(--success)"
    : isAuthState
      ? "var(--warning)"
      : "var(--accent)";

  const satelliteIcons = isLoadingState
    ? {
        leftSatIcon: t("icon_cloud_sync", "cloud_sync"),
        rightSatIcon: t("icon_database", "database"),
      }
    : isAuthState
      ? {
          leftSatIcon: t("icon_key", "key"),
          rightSatIcon: t("icon_badge", "badge"),
        }
      : isAllClearState
        ? {
            leftSatIcon: t("icon_shield", "shield"),
            rightSatIcon: t("icon_verified_user", "verified_user"),
          }
        : isSearchFilterState
          ? {
              leftSatIcon: t("icon_tune", "tune"),
              rightSatIcon: t("icon_filter_alt", "filter_alt"),
            }
          : isRepliesState
            ? {
                leftSatIcon: t("icon_chat_bubble", "chat_bubble"),
                rightSatIcon: t("icon_notifications", "notifications"),
              }
            : isTransmissionsState
              ? {
                  leftSatIcon: t("icon_satellite_alt", "satellite_alt"),
                  rightSatIcon: t("icon_cell_tower", "cell_tower"),
                }
              : isHistoryState
                ? {
                    leftSatIcon: t("icon_restore", "restore"),
                    rightSatIcon: t("icon_inventory_2", "inventory_2"),
                  }
                : {
                    leftSatIcon: t("icon_layers", "layers"),
                    rightSatIcon: t(
                      "icon_auto_awesome_motion",
                      "auto_awesome_motion",
                    ),
                  };

  const resolvedSubtitle =
    typeof subtitle === "string" && subtitle.trim().length > 0
      ? subtitle
      : undefined;

  const isCompact =
    /min-h-\[(?:80|90|100|110|120|130|140|150|160|170|180)px\]|\bpy-[23456]\b/.test(
      `${minHeightClass} ${className}`,
    );
  const isSpacious = /\bpy-(?:16|20|24)\b/.test(className);

  const sanitizedClassName = className
    .split(/\s+/)
    .filter((tok) => !/^!?p[xytrbl]?-\d+$/.test(tok))
    .join(" ");

  return (
    <div
      className={`glass-panel sa-empty-state-card rounded-3xl text-center flex flex-col items-center justify-center ${minHeightClass} col-span-full w-full relative overflow-hidden ${sanitizedClassName}`}
    >
      {/* Centerpiece Showcase Deck */}
      <div
        className={`flex-1 flex flex-col items-center justify-center w-full ${
          isCompact
            ? "px-4 py-6 gap-3.5"
            : isSpacious
              ? "px-6 py-12 sm:px-10 sm:py-14 gap-5"
              : "px-6 py-8 sm:px-10 sm:py-10 gap-4"
        } relative z-10`}
      >
        {/* Flanked 3-Card Liquid Glass Emblem */}
        <div className="flex items-center justify-center gap-2 sm:gap-3 relative">
          {/* Left Ghosted Satellite Mini-Console */}
          <div
            aria-hidden="true"
            className={`${
              isCompact ? "hidden md:flex w-24 h-14 p-2" : "hidden sm:flex w-32 h-[66px] p-2.5"
            } rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] opacity-60 -rotate-3 translate-x-2 translate-y-1 flex-col justify-between pointer-events-none select-none shrink-0`}
          >
            <div className="flex items-center gap-1.5">
              <div className="w-6 h-6 rounded-lg glass-panel border border-[var(--glass-card-icon-border,rgba(255,255,255,0.20))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.06))] flex items-center justify-center shrink-0">
                <span
                  className="material-symbols-outlined !text-[13px] opacity-85"
                  style={{ color: semanticColorVar }}
                >
                  {satelliteIcons.leftSatIcon}
                </span>
              </div>
              <div className="flex-1 h-5 rounded-md glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] px-1.5 flex items-center">
                <div className="h-1.5 w-full rounded-full bg-[color-mix(in_srgb,var(--text)_18%,transparent)]" />
              </div>
            </div>
            <div className="h-4 w-full rounded-md glass-surface border border-[color-mix(in_srgb,var(--text)_8%,transparent)] px-1.5 flex items-center gap-1.5">
              <div
                className="w-2 h-1.5 rounded-full shrink-0 opacity-70"
                style={{ backgroundColor: semanticColorVar }}
              />
              <div className="h-1.5 w-2/3 rounded-full bg-[color-mix(in_srgb,var(--text)_14%,transparent)]" />
            </div>
          </div>

          {/* Center Hero Medallion Pedestal */}
          <div className="p-2 rounded-3xl glass-surface border border-[color-mix(in_srgb,var(--text)_14%,rgba(255,255,255,0.18))] shadow-2xl relative z-20 flex items-center justify-center shrink-0">
            <div
              className={`${
                isCompact ? "w-12 h-12" : "w-14 h-14 sm:w-16 sm:h-16"
              } rounded-2xl glass-panel border border-[var(--glass-card-icon-border,rgba(255,255,255,0.26))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.10))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0 relative`}
              style={{ color: semanticColorVar }}
            >
              <span
                className={`material-symbols-outlined ${
                  isCompact ? "!text-[24px]" : "!text-[28px] sm:!text-[32px]"
                } ${shouldSpinIcon ? "animate-spin" : ""}`}
              >
                {resolvedIcon}
              </span>
            </div>
          </div>

          {/* Right Ghosted Satellite Mini-Console */}
          <div
            aria-hidden="true"
            className={`${
              isCompact ? "hidden md:flex w-24 h-14 p-2" : "hidden sm:flex w-32 h-[66px] p-2.5"
            } rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] opacity-60 rotate-3 -translate-x-2 translate-y-1 flex-col justify-between pointer-events-none select-none shrink-0`}
          >
            <div className="flex items-center gap-1.5">
              <div className="w-6 h-6 rounded-lg glass-panel border border-[var(--glass-card-icon-border,rgba(255,255,255,0.20))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.06))] flex items-center justify-center shrink-0">
                <span
                  className="material-symbols-outlined !text-[13px] opacity-85"
                  style={{ color: semanticColorVar }}
                >
                  {satelliteIcons.rightSatIcon}
                </span>
              </div>
              <div className="flex-1 h-5 rounded-md glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] px-1.5 flex items-center">
                <div className="h-1.5 w-4/5 rounded-full bg-[color-mix(in_srgb,var(--text)_18%,transparent)]" />
              </div>
            </div>
            <div className="h-4 w-full rounded-md glass-surface border border-[color-mix(in_srgb,var(--text)_8%,transparent)] px-1.5 flex items-center gap-1.5">
              <div
                className="w-2 h-1.5 rounded-full shrink-0 opacity-70"
                style={{ backgroundColor: semanticColorVar }}
              />
              <div className="h-1.5 w-3/4 rounded-full bg-[color-mix(in_srgb,var(--text)_14%,transparent)]" />
            </div>
          </div>
        </div>

        {/* Title & Subtitle */}
        {(title || resolvedSubtitle) && (
          <div className="flex flex-col gap-1.5 items-center text-center max-w-lg relative z-10">
            {title && (
              <span
                className={`${
                  isCompact ? "text-sm sm:text-base" : "text-base sm:text-lg"
                } font-black tracking-tight text-[var(--text)] leading-snug whitespace-pre-line`}
              >
                {normalizeAllCapsForThemeCase(title)}
              </span>
            )}
            {resolvedSubtitle && (
              <span className="text-xs sm:text-[13px] font-medium text-[var(--subtext)] opacity-85 leading-relaxed whitespace-pre-line max-w-md">
                {normalizeAllCapsForThemeCase(resolvedSubtitle)}
              </span>
            )}
          </div>
        )}

        {/* Interactive Action Slot (e.g. Clear Filters) */}
        {action && (
          <div className="mt-1 flex flex-wrap items-center justify-center gap-3 relative z-10">
            {action}
          </div>
        )}
      </div>
    </div>
  );
}
export function DashboardStatTile({
  icon,
  number,
  value,
  label,
  colorClass,
  style,
  onClick,
  disabled,
  onMouseEnter,
  onMouseLeave,
  disableBgStrip,
  className = "",
  isActive = false,
  active = false,
  variant = "default",
  tooltipTitle,
  tooltipSubtitle,
  tooltipVariant,
  tooltipIcon,
  tooltipVAlign = "bottom",
}: any) {
  const { td } = useLexicon();
  const resolvedActive = Boolean(isActive || active);
  const resolvedLabel =
    typeof label === "string" && label.includes("{") ? td(label) : label;
  const rawDisplayValue = number !== undefined ? number : value;
  const displayValue =
    typeof rawDisplayValue === "string" && rawDisplayValue.includes("{")
      ? td(rawDisplayValue)
      : rawDisplayValue;
  const isStatusRed =
    colorClass?.includes("red") || colorClass?.includes("danger");
  const isStatusYellow =
    colorClass?.includes("amber") || colorClass?.includes("warning");
  const isStatusGreen =
    colorClass?.includes("emerald") ||
    colorClass?.includes("teal") ||
    colorClass?.includes("success");
  const isStatusBlue =
    colorClass?.includes("blue") ||
    colorClass?.includes("cyan") ||
    colorClass?.includes("info") ||
    colorClass?.includes("accent");

  let textColor = "text-[var(--text)]";
  if (isStatusRed) {
    textColor = "text-[var(--danger)]";
  } else if (isStatusYellow) {
    textColor = "text-[var(--warning)]";
  } else if (isStatusGreen) {
    textColor = "text-[var(--success)]";
  } else if (isStatusBlue) {
    textColor = "text-[var(--accent)]";
  } else if (colorClass) {
    const matchedText = colorClass
      .split(" ")
      .find((c: string) => c.startsWith("text-") || c.startsWith("!text-"));
    if (matchedText) {
      textColor = matchedText.replace(/^!/, "");
    }
  }

  const hasPulse =
    typeof colorClass === "string" &&
    colorClass.split(" ").includes("animate-pulse");

  const cleanColorClass =
    typeof colorClass === "string"
      ? colorClass
          .split(" ")
          .filter(
            (c: string) =>
              c !== "animate-pulse" &&
              !c.startsWith("bg-") &&
              !c.startsWith("!bg-") &&
              !c.startsWith("hover:bg-") &&
              !c.startsWith("border-") &&
              !c.startsWith("!border-") &&
              !c.startsWith("shadow-") &&
              !c.startsWith("!shadow-"),
          )
          .join(" ")
      : "";

  const strVal = String(displayValue);
  const hasValue = displayValue !== undefined && displayValue !== "";
  const isSpecial = variant === "tab" || variant === "filter";
  const isModal = variant === "modal";
  const isMetric = variant === "metric";
  const isFilter = variant === "filter" || isModal;

  let sizeClass = "text-lg sm:text-2xl md:text-3xl lg:text-4xl xl:text-5xl";
  const activeStyles = resolvedActive
    ? "sa-glass-pill-active z-10 !opacity-100"
    : isSpecial || isModal
      ? "opacity-65 hover:opacity-100 hover:!border-[rgba(var(--text-rgb,255,255,255),0.28)]"
      : "hover:!border-[rgba(var(--text-rgb,255,255,255),0.28)]";

  const isTextSpecial =
    isSpecial && hasValue && isNaN(Number(strVal.replace(/[,.\s%+]/g, "")));

  if (isMetric) {
    sizeClass =
      strVal.length > 10
        ? "text-xs sm:text-base"
        : strVal.length > 6
          ? "text-sm sm:text-lg"
          : "text-base sm:text-2xl";
  } else if (isModal || isTextSpecial) {
    sizeClass =
      isFilter && strVal.length > 18
        ? "text-[11px] sm:text-xs"
        : strVal.length > 13
          ? "text-[11px] sm:text-xs md:text-sm"
          : "text-xs sm:text-sm md:text-base";
  } else if (strVal.length > 15) sizeClass = "text-xs sm:text-base xl:text-lg";
  else if (strVal.length > 10) sizeClass = "text-sm sm:text-lg xl:text-xl";
  else if (strVal.length > 5) sizeClass = "text-sm sm:text-xl lg:text-2xl xl:text-3xl";
  else if (strVal.length > 3) sizeClass = "text-base sm:text-xl md:text-2xl lg:text-3xl xl:text-4xl";

  const paddingClass = isMetric
    ? "py-2.5 px-3 sm:py-3 sm:px-3.5"
    : variant === "tab" || variant === "filter" || isModal
      ? "py-2.5 px-3 sm:py-3 sm:px-3.5 md:py-3.5 md:px-4"
      : "py-2.5 px-3 sm:py-3 sm:px-4 md:py-4 md:px-5 lg:p-5";
  const iconSizeClass = isMetric
    ? "w-8 h-8 sm:w-9 sm:h-9"
    : isFilter || isTextSpecial || (isSpecial && !hasValue)
      ? "w-7 h-7 sm:w-8 sm:h-8 md:w-10 md:h-10"
      : "w-8 h-8 sm:w-9 sm:h-9 md:w-12 md:h-12";
  const iconTextClass = isMetric
    ? "!text-[17px] sm:!text-[19px]"
    : isFilter || isTextSpecial || (isSpecial && !hasValue)
      ? "!text-[16px] sm:!text-[18px] md:!text-[20px]"
      : "!text-[18px] sm:!text-[20px] md:!text-[26px]";

  const sizeConstraintClass =
    variant === "tab"
      ? "w-[calc(50vw-1.5rem)] md:w-[260px] min-h-[64px] md:min-h-[88px] shrink-0"
      : isMetric
        ? "w-full min-w-0 min-h-[68px] sm:min-h-[74px]"
        : variant === "filter"
          ? "w-full min-w-0 min-h-[58px] sm:min-h-[64px] md:min-h-[80px]"
          : isModal
            ? "flex-1 min-w-0 min-h-[56px] sm:min-h-[60px] md:min-h-[76px]"
            : "flex-1 min-w-0 min-h-[64px] md:min-h-[88px]";

  const mergedStyle = {
    "--glass-outer-shadow": "0 0 #0000",
    "--glass-nested-shadow": "0 0 #0000",
    ...(isModal ? { "--glassBeforeDisplay": "none" } : {}),
    ...style,
  } as React.CSSProperties;

  return (
    <div
      data-sa-stat-tile={variant || "stat"}
      data-sa-active={resolvedActive ? "true" : undefined}
      data-sa-clickable={onClick && !disabled ? "true" : undefined}
      data-sa-tile-label={typeof resolvedLabel === "string" ? resolvedLabel : undefined}
      onClick={disabled ? undefined : onClick}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      style={mergedStyle}
      className={`${sizeConstraintClass} h-auto self-stretch flex flex-row items-center justify-start text-left ${paddingClass} gap-2.5 sm:gap-3 md:gap-3.5 rounded-2xl glass-panel ${isModal ? "before:!hidden" : ""} ${isSpecial && !hasPulse ? "text-[var(--text)]" : `${cleanColorClass} ${textColor}`} relative group transition duration-300 ${disabled ? "opacity-50 cursor-not-allowed" : onClick ? "cursor-pointer" : ""} ${activeStyles} ${className}`}
    >
      {(tooltipTitle || tooltipSubtitle) && (
        <HoverTooltip
          title={tooltipTitle}
          subtitle={tooltipSubtitle}
          variant={
            tooltipVariant ||
            (isStatusRed
              ? "danger"
              : isStatusYellow
                ? "warning"
                : isStatusBlue
                  ? "accent"
                  : "default")
          }
          icon={tooltipIcon || (typeof icon === "string" ? icon : undefined)}
          vAlign={tooltipVAlign}
        />
      )}
      <div className="absolute inset-0 bg-[color-mix(in_srgb,var(--text)_4%,transparent)] opacity-0 group-hover:opacity-100 transition-opacity duration-300 pointer-events-none rounded-[inherit]" />

      {icon && (
        <div
          className={`${iconSizeClass} rounded-xl border flex items-center justify-center shrink-0 relative transition-all duration-300 ${
            resolvedActive
              ? "border-[color-mix(in_srgb,var(--accent)_75%,rgba(255,255,255,0.55))] bg-[color-mix(in_srgb,var(--accent)_24%,var(--glass-card-icon-bg,rgba(255,255,255,0.12)))] text-[var(--text)] shadow-[0_0_16px_color-mix(in_srgb,var(--accent)_28%,transparent),var(--glass-card-icon-shadow)]"
              : `border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] ${hasPulse ? textColor : isSpecial ? "text-[var(--subtext)] group-hover:text-[var(--text)]" : textColor}`
          }`}
        >
          <span
            className={`material-symbols-outlined ${iconTextClass} ${hasPulse ? `${textColor} animate-pulse` : "transition-colors"}`}
          >
            {icon}
          </span>
        </div>
      )}

      <div className={`flex flex-col flex-1 min-w-0 relative z-10 py-0.5 sm:py-1 items-start justify-center`}>
        <span
          className={`${hasValue ? "text-[9px] sm:text-[10px] mb-0.5 tracking-normal sm:tracking-wider leading-tight line-clamp-2 whitespace-normal break-words" : "text-[10px] sm:text-[11px] md:text-xs tracking-normal sm:tracking-wide leading-snug line-clamp-2 whitespace-normal break-words"} uppercase font-black transition-colors duration-300 w-full ${
            resolvedActive
              ? "text-[var(--text)] opacity-100"
              : hasValue
                ? "text-[var(--subtext)] opacity-80 group-hover:opacity-100"
                : "text-[var(--subtext)] opacity-80 group-hover:text-[var(--text)] group-hover:opacity-100"
          }`}
        >
          {typeof resolvedLabel === "string"
            ? normalizeAllCapsForThemeCase(resolvedLabel)
            : resolvedLabel}
        </span>
        {hasValue && (
          <span
            className={`${sizeClass} tabular-nums capitalize font-black tracking-tighter leading-tight truncate w-full transition-opacity duration-300 ${
              hasPulse
                ? `${textColor} animate-pulse`
                : resolvedActive
                  ? "text-[var(--text)] opacity-100"
                  : isSpecial || isModal
                    ? "text-[var(--text)] opacity-75 group-hover:opacity-100"
                    : textColor !== "text-[var(--text)]"
                      ? textColor
                      : "text-[var(--text)]"
            }`}
          >
            {typeof displayValue === "string" ? normalizeAllCapsForThemeCase(displayValue) : displayValue}
          </span>
        )}
      </div>
    </div>
  );
}

interface ExtractedFilterTileItem {
  key: string;
  icon?: React.ReactNode;
  label: React.ReactNode;
  displayValue?: React.ReactNode;
  hasValue: boolean;
  isActive: boolean;
  onClick?: (e?: any) => void;
  disabled: boolean;
  colorClass: string;
}

function extractFilterTileItems(node: React.ReactNode): ExtractedFilterTileItem[] {
  if (
    !node ||
    typeof node === "boolean" ||
    typeof node === "string" ||
    typeof node === "number"
  ) {
    return [];
  }
  if (Array.isArray(node)) {
    return node.flatMap((child) => extractFilterTileItems(child));
  }
  if (React.isValidElement(node)) {
    const props = (node.props || {}) as any;
    if (node.type === React.Fragment) {
      return extractFilterTileItems(props.children);
    }
    const isTile =
      node.type === DashboardStatTile ||
      (typeof node.type === "function" &&
        (node.type as any).name === "DashboardStatTile") ||
      props.variant === "filter";
    if (isTile) {
      const displayValue =
        props.value !== undefined ? props.value : props.number;
      const hasValue = displayValue !== undefined && displayValue !== "";
      const isActive = Boolean(
        props.isActive !== undefined ? props.isActive : props.active,
      );
      return [
        {
          key: String(node.key ?? props.label ?? Math.random()),
          icon: props.icon,
          label: props.label,
          displayValue,
          hasValue,
          isActive,
          onClick: props.onClick,
          disabled: Boolean(props.disabled),
          colorClass: String(props.colorClass || ""),
        },
      ];
    }
    if (props.children) {
      return extractFilterTileItems(props.children);
    }
  }
  return [];
}

export interface SidePanelFilterBarProps {
  children: React.ReactNode;
  className?: string;
  overlineLabel?: React.ReactNode;
}

export function SidePanelFilterBar({
  children,
  className = "sm:grid-cols-3 gap-3",
  overlineLabel,
}: SidePanelFilterBarProps) {
  const { t, td } = useLexicon();
  const [isOpen, setIsOpen] = useState(false);
  const instanceId = React.useId();
  const triggerRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const desktopScrollRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const [coords, setCoords] = useState<{
    top: number;
    left: number;
    width: number;
    isDropUp: boolean;
  }>({ top: 0, left: 0, width: 280, isDropUp: false });

  const flatChildren = React.useMemo(() => {
    const unwrap = (nodes: React.ReactNode): React.ReactNode[] =>
      React.Children.toArray(nodes).flatMap((child) => {
        if (React.isValidElement(child) && child.type === React.Fragment) {
          return unwrap((child.props as any)?.children);
        }
        return [child];
      });
    return unwrap(children);
  }, [children]);

  const items = React.useMemo(
    () =>
      extractFilterTileItems(children).map((it) => ({
        ...it,
        label:
          typeof it.label === "string" && it.label.includes("{")
            ? td(it.label)
            : it.label,
        displayValue:
          typeof it.displayValue === "string" && it.displayValue.includes("{")
            ? td(it.displayValue)
            : it.displayValue,
      })),
    [children, td],
  );

  useEffect(() => {
    if (!isOpen) return;
    window.dispatchEvent(
      new CustomEvent("sa-close-popovers", {
        detail: { id: instanceId, triggerEl: triggerRef.current },
      }),
    );
    const onOtherOpen = (e: any) => {
      const detailId =
        typeof e.detail === "object" && e.detail !== null ? e.detail.id : e.detail;
      if (detailId === instanceId) return;
      setIsOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsOpen(false);
    };
    window.addEventListener("sa-close-popovers", onOtherOpen);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("sa-close-popovers", onOtherOpen);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isOpen, instanceId]);

  React.useLayoutEffect(() => {
    if (!isOpen) return;
    const updatePosition = () => {
      if (window.innerWidth >= 768) {
        setIsOpen(false);
        return;
      }
      const triggerEl = triggerRef.current;
      if (!triggerEl) return;
      const rect = triggerEl.getBoundingClientRect();
      const popWidth = Math.min(
        Math.max(rect.width, 220),
        window.innerWidth - 24,
      );
      const leftPos = Math.max(
        12,
        Math.min(rect.left, window.innerWidth - popWidth - 12),
      );
      const estHeight = Math.min(items.length * 48 + 16, window.innerHeight * 0.65);
      const shouldDropUp =
        rect.bottom + estHeight + 12 > window.innerHeight &&
        rect.top > window.innerHeight - rect.bottom;
      setCoords({
        top: shouldDropUp ? rect.top : rect.bottom + 8,
        left: leftPos,
        width: popWidth,
        isDropUp: shouldDropUp,
      });
    };
    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [isOpen, items.length]);

  if (items.length === 0) return null;

  const cleanGridClass = className
    .split(/\s+/)
    .filter((tok) => tok && tok !== "grid")
    .join(" ");

  const mobileSpacingClass = className
    .split(/\s+/)
    .filter((tok) =>
      /^(?:-?(?:m|mx|my|mt|mb|ml|mr)|p|px|py|pt|pb|pl|pr)-/.test(tok),
    )
    .join(" ");

  if (items.length === 1) {
    return <div className={`grid w-full ${cleanGridClass}`}>{children}</div>;
  }

  const activeIdx = items.findIndex((it) => it.isActive);
  const activeItem = activeIdx >= 0 ? items[activeIdx] : items[0];

  const checkDesktopScroll = React.useCallback(() => {
    const el = desktopScrollRef.current;
    if (!el) return;
    const { scrollLeft, scrollWidth, clientWidth } = el;
    setCanScrollLeft(scrollLeft > 2);
    setCanScrollRight(Math.ceil(scrollLeft + clientWidth) < scrollWidth - 4);
  }, []);

  useEffect(() => {
    const el = desktopScrollRef.current;
    if (!el) return;
    checkDesktopScroll();
    const timer = setTimeout(checkDesktopScroll, 80);
    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => checkDesktopScroll())
        : null;
    ro?.observe(el);
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth + 2) return;
      const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (delta === 0) return;
      e.preventDefault();
      e.stopPropagation();
      el.scrollLeft += delta;
      checkDesktopScroll();
    };
    el.addEventListener("scroll", checkDesktopScroll, { passive: true });
    el.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("resize", checkDesktopScroll);
    return () => {
      clearTimeout(timer);
      ro?.disconnect();
      el.removeEventListener("scroll", checkDesktopScroll);
      el.removeEventListener("wheel", onWheel);
      window.removeEventListener("resize", checkDesktopScroll);
    };
  }, [flatChildren.length, checkDesktopScroll]);

  useEffect(() => {
    const el = desktopScrollRef.current;
    if (!el || activeIdx < 0) return;
    if (el.scrollWidth <= el.clientWidth + 2) return;
    const targetChild = el.children[activeIdx] as HTMLElement | undefined;
    if (!targetChild) return;
    const targetLeft =
      targetChild.offsetLeft - el.clientWidth / 2 + targetChild.offsetWidth / 2;
    el.scrollTo({ left: Math.max(0, targetLeft), behavior: "smooth" });
    const timer = setTimeout(checkDesktopScroll, 280);
    return () => clearTimeout(timer);
  }, [activeIdx, checkDesktopScroll]);

  const labelCounts = new Map<string, number>();
  for (const it of items) {
    if (typeof it.label === "string" && it.label.trim()) {
      const k = it.label.trim();
      labelCounts.set(k, (labelCounts.get(k) || 0) + 1);
    }
  }
  const allSameStringLabel =
    labelCounts.size === 1 &&
    items.every((it) => typeof it.label === "string" && it.hasValue);

  const effectiveOverline =
    overlineLabel ||
    (allSameStringLabel && typeof items[0].label === "string"
      ? normalizeAllCapsForThemeCase(items[0].label)
      : t("filters", "Filters"));

  const getMobileItemDisplay = (it: ExtractedFilterTileItem) => {
    if (allSameStringLabel) {
      return {
        primaryLabel:
          typeof it.displayValue === "string"
            ? normalizeAllCapsForThemeCase(it.displayValue)
            : it.displayValue,
        showBadge: false,
      };
    }
    if (
      typeof it.label === "string" &&
      (labelCounts.get(it.label.trim()) || 0) > 1 &&
      it.hasValue
    ) {
      const baseLbl = normalizeAllCapsForThemeCase(it.label);
      const valLbl =
        typeof it.displayValue === "string"
          ? normalizeAllCapsForThemeCase(it.displayValue)
          : it.displayValue;
      return {
        primaryLabel: (
          <span>
            {baseLbl} &bull; {valLbl}
          </span>
        ),
        showBadge: false,
      };
    }
    if (
      it.hasValue &&
      typeof it.displayValue === "string" &&
      it.displayValue.trim().length > 4 &&
      !/^[+-]?\$?\d/.test(it.displayValue.trim())
    ) {
      const valLbl = normalizeAllCapsForThemeCase(it.displayValue.trim());
      const subLbl =
        typeof it.label === "string"
          ? normalizeAllCapsForThemeCase(it.label)
          : it.label;
      return {
        primaryLabel: (
          <span className="flex flex-col gap-0.5 min-w-0">
            <span className="font-black text-[var(--text)] leading-snug break-words">
              {valLbl}
            </span>
            <span className="text-[10px] font-semibold text-[var(--subtext)] opacity-80 leading-snug break-words">
              {subLbl}
            </span>
          </span>
        ),
        showBadge: false,
      };
    }
    return {
      primaryLabel:
        typeof it.label === "string"
          ? normalizeAllCapsForThemeCase(it.label)
          : it.label,
      showBadge: it.hasValue,
    };
  };

  const activeMobileDisplay = getMobileItemDisplay(activeItem);

  const resolveToneColor = (colorCls: string, active: boolean) => {
    if (colorCls.includes("--danger") || colorCls.includes("red")) {
      return "text-[var(--danger)]";
    }
    if (
      colorCls.includes("--warning") ||
      colorCls.includes("amber") ||
      colorCls.includes("yellow") ||
      colorCls.includes("orange")
    ) {
      return "text-[var(--warning)]";
    }
    if (
      colorCls.includes("--success") ||
      colorCls.includes("emerald") ||
      colorCls.includes("green")
    ) {
      return "text-[var(--success)]";
    }
    return active ? "text-[var(--accent)]" : "text-[var(--subtext)]";
  };

  const renderTileIcon = (iconNode: React.ReactNode, sizeCls: string) => {
    if (!iconNode) return null;
    if (typeof iconNode === "string") {
      return (
        <span className={`material-symbols-outlined ${sizeCls} shrink-0`}>
          {iconNode}
        </span>
      );
    }
    return iconNode;
  };

  const portalRoot =
    typeof document !== "undefined"
      ? document.getElementById("sa-portals") || document.body
      : null;

  const activeToneClass = resolveToneColor(activeItem.colorClass, true);

  return (
    <>
      <div
        ref={triggerRef}
        className={`flex md:hidden w-full shrink-0 relative z-20 ${mobileSpacingClass}`}
      >
        <button
          type="button"
          data-sa-filter-dropdown="true"
          onClick={() => setIsOpen((prev) => !prev)}
          style={
            {
              "--glass-outer-shadow": "0 0 #0000",
              "--glass-nested-shadow": "0 0 #0000",
            } as React.CSSProperties
          }
          className={`w-full min-h-[52px] px-3.5 py-2.5 rounded-2xl glass-panel border transition-all duration-200 flex items-center justify-between gap-3 text-left cursor-pointer ${
            isOpen
              ? "sa-glass-pill-active !border-[color-mix(in_srgb,var(--accent)_55%,rgba(255,255,255,0.28))]"
              : "border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_26%,transparent)]"
          }`}
        >
          <div className="flex items-center gap-3 min-w-0 flex-1">
            {activeItem.icon && (
              <div
                className={`w-9 h-9 rounded-xl border border-[color-mix(in_srgb,var(--accent)_65%,rgba(255,255,255,0.45))] bg-[color-mix(in_srgb,var(--accent)_18%,var(--glass-card-icon-bg,rgba(255,255,255,0.1)))] shadow-[0_0_14px_color-mix(in_srgb,var(--accent)_22%,transparent),var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0 ${activeToneClass}`}
              >
                {renderTileIcon(activeItem.icon, "!text-[18px]")}
              </div>
            )}
            <div className="flex flex-col min-w-0 flex-1 justify-center">
              <span className="text-[8.5px] font-black uppercase tracking-wider text-[var(--subtext)] opacity-75 leading-none mb-1">
                {effectiveOverline} &bull;{" "}
                {(activeIdx >= 0 ? activeIdx : 0) + 1}/{items.length}
              </span>
              <span className="text-[13px] font-black tracking-tight text-[var(--text)] leading-snug line-clamp-2 break-words">
                {activeMobileDisplay.primaryLabel}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {activeMobileDisplay.showBadge && (
              <span
                className={`px-2.5 py-1 rounded-lg bg-transparent border border-[color-mix(in_srgb,var(--text)_16%,transparent)] text-[10.5px] font-black tabular-nums tracking-tight leading-none ${
                  activeItem.colorClass &&
                  activeToneClass !== "text-[var(--accent)]"
                    ? activeToneClass
                    : "text-[var(--text)]"
                }`}
              >
                {typeof activeItem.displayValue === "string"
                  ? normalizeAllCapsForThemeCase(activeItem.displayValue)
                  : activeItem.displayValue}
              </span>
            )}
            <span
              className={`material-symbols-outlined !text-[18px] transition-transform duration-200 shrink-0 ${
                isOpen
                  ? "rotate-180 text-[var(--accent)]"
                  : "text-[var(--subtext)] opacity-80"
              }`}
            >
              {t("icon_expand_more", "expand_more")}
            </span>
          </div>
        </button>

        {isOpen &&
          portalRoot &&
          createPortal(
            <>
              <div
                className="!fixed inset-0 pointer-events-auto"
                style={{ zIndex: 200000 }}
                onClick={() => setIsOpen(false)}
              />
              <div
                ref={popoverRef}
                onClick={(e) => e.stopPropagation()}
                className="!fixed glass-panel portal-glass-fix sa-dropdown-popover pointer-events-auto animate-in fade-in zoom-in-95 duration-150 flex flex-col max-h-[65vh] !rounded-2xl overflow-hidden text-[var(--text)] shadow-2xl"
                style={
                  {
                    zIndex: 200001,
                    top: coords.isDropUp ? "auto" : coords.top,
                    bottom: coords.isDropUp
                      ? window.innerHeight - coords.top + 8
                      : "auto",
                    left: coords.left,
                    width: coords.width,
                    margin: 0,
                    transition: "none",
                    "--glass-x": `${Math.round(coords.left)}px`,
                    "--glass-y": `${Math.round(coords.top)}px`,
                  } as React.CSSProperties
                }
              >
                <div className="relative z-10 flex-1 overflow-y-auto custom-scrollbar flex flex-col p-1.5 gap-1 w-full max-h-[65vh]">
                  {items.map((item, idx) => {
                    const itemTone = resolveToneColor(
                      item.colorClass,
                      item.isActive,
                    );
                    const itemMobileDisplay = getMobileItemDisplay(item);
                    return (
                      <button
                        key={`${item.key}-${idx}`}
                        type="button"
                        disabled={item.disabled}
                        onClick={(e) => {
                          if (item.disabled) return;
                          setIsOpen(false);
                          item.onClick?.(e);
                        }}
                        className={`sa-dropdown-item flex items-center justify-between gap-3 w-full px-3 py-2.5 rounded-xl text-left group/fitem relative overflow-hidden transition-all ${
                          item.disabled
                            ? "opacity-40 cursor-not-allowed"
                            : "cursor-pointer"
                        } ${
                          item.isActive
                            ? "is-selected sa-glass-active font-bold text-[var(--text)]"
                            : "font-semibold text-[var(--subtext)] hover:text-[var(--text)]"
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          {item.icon && (
                            <div
                              className={`w-7 h-7 rounded-lg glass-surface border flex items-center justify-center shrink-0 transition-colors ${
                                item.isActive
                                  ? "sa-glass-pill-active"
                                  : "border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                              } ${itemTone}`}
                            >
                              {renderTileIcon(item.icon, "!text-[15px]")}
                            </div>
                          )}
                          <span className="text-xs leading-snug break-words min-w-0 flex-1">
                            {itemMobileDisplay.primaryLabel}
                          </span>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {itemMobileDisplay.showBadge && (
                            <span
                              className={`px-2 py-0.5 rounded-lg bg-transparent border border-[color-mix(in_srgb,var(--text)_14%,transparent)] text-[10px] font-black tabular-nums leading-none ${
                                item.isActive
                                  ? "text-[var(--text)]"
                                  : "text-[var(--subtext)] group-hover/fitem:text-[var(--text)]"
                              }`}
                            >
                              {typeof item.displayValue === "string"
                                ? normalizeAllCapsForThemeCase(item.displayValue)
                                : item.displayValue}
                            </span>
                          )}
                          {item.isActive && (
                            <span className="material-symbols-outlined !text-[15px] text-[var(--accent)] shrink-0">
                              {t("icon_check", "check")}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </>,
            portalRoot,
          )}
      </div>

      <div className={`relative group/filterbar hidden md:flex items-center w-full shrink-0 ${mobileSpacingClass}`}>
        {canScrollLeft && (
          <div className="absolute -left-2 inset-y-0 z-20 flex items-center pointer-events-none">
            <button
              type="button"
              onClick={() =>
                desktopScrollRef.current?.scrollBy({ left: -240, behavior: "smooth" })
              }
              className="pointer-events-auto w-7 h-10 p-0 flex items-center justify-center glass-panel sa-glass-pill-hover border border-[color-mix(in_srgb,var(--text)_18%,transparent)] rounded-xl shadow-xl text-[var(--text)] opacity-85 md:opacity-0 md:group-hover/filterbar:opacity-100 focus-visible:opacity-100 hover:!opacity-100 transition-all duration-200 cursor-pointer"
            >
              <span className="material-symbols-outlined !text-[17px] leading-none">
                {t("icon_chevron_left", "chevron_left")}
              </span>
            </button>
          </div>
        )}
        <div
          ref={desktopScrollRef}
          className="flex w-full overflow-x-auto items-stretch gap-3 py-0.5 hide-scrollbar"
        >
          {flatChildren.map((child, idx) => (
            <div
              key={(React.isValidElement(child) && child.key) || idx}
              className="flex-1 min-w-[205px] shrink-0 flex [&>*]:!w-full"
            >
              {child}
            </div>
          ))}
        </div>
        {canScrollRight && (
          <div className="absolute -right-2 inset-y-0 z-20 flex items-center pointer-events-none">
            <button
              type="button"
              onClick={() =>
                desktopScrollRef.current?.scrollBy({ left: 240, behavior: "smooth" })
              }
              className="pointer-events-auto w-7 h-10 p-0 flex items-center justify-center glass-panel sa-glass-pill-hover border border-[color-mix(in_srgb,var(--text)_18%,transparent)] rounded-xl shadow-xl text-[var(--text)] opacity-85 md:opacity-0 md:group-hover/filterbar:opacity-100 focus-visible:opacity-100 hover:!opacity-100 transition-all duration-200 cursor-pointer"
            >
              <span className="material-symbols-outlined !text-[17px] leading-none">
                {t("icon_chevron_right", "chevron_right")}
              </span>
            </button>
          </div>
        )}
      </div>
    </>
  );
}
export function MobileSegmentedControl({
  tabs,
  activeTab,
  setTab,
  className = "",
}: any) {
  return (
    <div
      className={`w-full overflow-x-auto custom-scrollbar md:hidden relative z-10 ${className}`}
    >
      <div className="flex items-center gap-3 px-4 py-3 w-max min-w-full">
        {tabs.map((tab: any) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => {
                tab.setTab ? tab.setTab(tab.id) : setTab(tab.id);
              }}
              className={`relative flex items-center justify-center gap-2 px-6 py-3 rounded-2xl transition-all duration-300 group glass-surface overflow-hidden
                ${
                  isActive
                    ? "sa-glass-pill-active !text-[var(--text)] scale-105 z-10 !opacity-100"
                    : "border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-[var(--subtext)] hover:text-[var(--text)] hover:border-[color-mix(in_srgb,var(--text)_20%,transparent)] scale-95 opacity-70 hover:opacity-100 hover:scale-100"
                }`}
            >
              {tab.icon && (
                <span
                  className={`material-symbols-outlined !text-[16px] transition-transform duration-300 ${isActive ? "text-[var(--accent)]" : "group-hover:scale-110"}`}
                >
                  {tab.icon}
                </span>
              )}
              <span className="font-black uppercase tracking-widest text-[10px] whitespace-nowrap">
                {tab.label}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
export function InlineFilterGroup({
  options,
  value,
  onChange,
}: {
  options: any[];
  value: string;
  onChange: (val: string) => void;
}) {
  if (!options || options.length === 0) return null;
  return (
    <div className="grid grid-cols-2 gap-1 w-full">
      {options.map((opt: any) => {
        const active = value === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            onClick={() => onChange(opt.id)}
            className={`sa-dropdown-item rounded-xl px-3.5 h-9 transition-all flex items-center justify-center text-[11px] capitalize tracking-wide whitespace-nowrap relative overflow-hidden ${
              active
                ? "is-selected sa-glass-active font-bold text-[var(--text)]"
                : "font-semibold text-[var(--subtext)] opacity-70 hover:opacity-100 hover:text-[var(--text)]"
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

