import React, { useState, useRef, useEffect, useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import { useLexicon } from "../../../LexiconContext";
import { HoverTooltip } from "../../../shared-components/alerts";
import { ActionButton } from "../../../shared-components/buttons";
import IconPicker from "../../../shared-components/IconPicker";
import {
  parseMarkdownIntoReleaseSections,
  ParsedReleaseSection,
  ParsedReleaseCard,
  ParsedReleaseSubItem,
  ParsedVisualPostDoc,
  VisualBlockSpan,
  VisualBlockVariant,
  resolveOrderedCardSpans,
  resolveOrderedSubItemSpans,
} from "../../release-notes/releaseMarkdownParser";
import {
  AutoResizeTextarea,
  serializeReleaseSectionsToMarkdown,
} from "./postEditorPrimitives";
import {
  VisualRichTextField,
  ActiveVisualRichFieldController,
} from "./VisualRichTextField";

type DragPayload =
  | { kind: "section"; sIdx: number }
  | { kind: "card"; sIdx: number; cIdx: number }
  | { kind: "sub"; sIdx: number; cIdx: number; subIdx: number };

const VARIANT_OPTIONS: Array<{
  id: VisualBlockVariant;
  labelKey: string;
  labelFallback: string;
  dotColor: string;
}> = [
  {
    id: "default",
    labelKey: "visual_tone_default",
    labelFallback: "Standard",
    dotColor: "var(--subtext)",
  },
  {
    id: "info",
    labelKey: "visual_tone_info",
    labelFallback: "Info",
    dotColor: "var(--accent)",
  },
  {
    id: "tip",
    labelKey: "visual_tone_tip",
    labelFallback: "Tip",
    dotColor: "var(--success)",
  },
  {
    id: "warning",
    labelKey: "visual_tone_warning",
    labelFallback: "Warning",
    dotColor: "var(--warning)",
  },
  {
    id: "danger",
    labelKey: "visual_tone_danger",
    labelFallback: "Hard Rule",
    dotColor: "var(--danger)",
  },
];

function stripHeadingMarkdown(raw: string): string {
  return (raw || "").replace(/\*\*([^*]+)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1");
}

function VisualActionMenuPortal({
  widthClass = "w-64",
  onClose,
  children,
}: {
  widthClass?: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const anchorRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{
    top?: number;
    bottom?: number;
    left: number;
  } | null>(null);

  useLayoutEffect(() => {
    const updatePosition = () => {
      const anchor = anchorRef.current?.parentElement;
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      const menuWidth = menuRef.current?.offsetWidth || 256;
      const menuHeight = menuRef.current?.offsetHeight || 340;
      const viewportW = window.innerWidth;
      const viewportH = window.innerHeight;

      let left = rect.right - menuWidth;
      if (left < 12) left = 12;
      if (left + menuWidth > viewportW - 12) {
        left = Math.max(12, viewportW - menuWidth - 12);
      }

      const spaceBelow = viewportH - rect.bottom - 12;
      const spaceAbove = rect.top - 12;
      if (spaceBelow < menuHeight && spaceAbove > spaceBelow) {
        setCoords({
          bottom: Math.max(12, viewportH - rect.top + 6),
          left,
        });
      } else {
        setCoords({
          top: Math.min(viewportH - 60, rect.bottom + 6),
          left,
        });
      }
    };

    updatePosition();
    const rafId = requestAnimationFrame(updatePosition);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, []);

  const portalRoot =
    typeof document !== "undefined"
      ? document.getElementById("sa-portals") || document.body
      : null;

  return (
    <>
      <div ref={anchorRef} className="w-0 h-0 pointer-events-none" />
      {coords &&
        portalRoot &&
        createPortal(
          <>
            <div
              data-visual-action-menu="backdrop"
              className="!fixed inset-0 pointer-events-auto bg-transparent"
              style={{ zIndex: 100000010 }}
              onMouseDown={(e) => {
                e.stopPropagation();
                onClose();
              }}
            />
            <div
              ref={menuRef}
              data-visual-action-menu="popover"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              style={{
                zIndex: 100000011,
                top: coords.top !== undefined ? `${coords.top}px` : "auto",
                bottom:
                  coords.bottom !== undefined ? `${coords.bottom}px` : "auto",
                left: `${coords.left}px`,
                maxHeight: "min(440px, calc(100vh - 24px))",
              }}
              className={`!fixed ${widthClass} max-w-[calc(100vw-24px)] overflow-y-auto custom-scrollbar glass-panel portal-glass-fix sa-dropdown-popover p-2.5 !rounded-2xl flex flex-col gap-1.5 shadow-2xl pointer-events-auto text-[var(--text)]`}
            >
              {children}
            </div>
          </>,
          portalRoot
        )}
    </>
  );
}

export function StructuredPostSectionsBuilder({
  content,
  onContentChange,
  placeholder,
}: {
  content: string;
  onContentChange: (nextMarkdown: string) => void;
  placeholder?: string;
}) {
  const { t } = useLexicon();
  const builderRootRef = useRef<HTMLDivElement>(null);
  const lastSerializedRef = useRef<string>(content);
  const activeRichCtrlRef = useRef<ActiveVisualRichFieldController | null>(
    null
  );
  const focusedTitleInputRef = useRef<HTMLInputElement | null>(null);

  const [visualDoc, setVisualDoc] = useState<ParsedVisualPostDoc>(() =>
    parseMarkdownIntoReleaseSections(content)
  );
  const [activeMarks, setActiveMarks] = useState({
    bold: false,
    italic: false,
    code: false,
    link: false,
  });
  const [showLinkPrompt, setShowLinkPrompt] = useState(false);
  const [linkUrlInput, setLinkUrlInput] = useState("");
  const [activeTarget, setActiveTarget] = useState<string | null>(null);
  const [focusedCoords, setFocusedCoords] = useState<{
    sIdx: number;
    cIdx?: number;
  } | null>(null);
  const [iconPickerFor, setIconPickerFor] = useState<string | null>(null);
  const [showInlineEmotePicker, setShowInlineEmotePicker] = useState(false);
  const [openActionMenuKey, setOpenActionMenuKey] = useState<string | null>(
    null
  );
  const [confirmDeleteIntro, setConfirmDeleteIntro] = useState(false);
  const [confirmDeleteSecIdx, setConfirmDeleteSecIdx] = useState<number | null>(
    null
  );
  const [confirmDeleteCardKey, setConfirmDeleteCardKey] = useState<
    string | null
  >(null);
  const [visibleEmptyHeaders, setVisibleEmptyHeaders] = useState<
    Record<number, boolean>
  >({});
  const [visibleLeadBoxes, setVisibleLeadBoxes] = useState<
    Record<string, boolean>
  >({});
  const [visibleCodeEditors, setVisibleCodeEditors] = useState<
    Record<string, boolean>
  >({});
  const [collapsedKeys, setCollapsedKeys] = useState<Record<string, boolean>>(
    {}
  );
  const [dragItem, setDragItem] = useState<DragPayload | null>(null);
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);

  useEffect(() => {
    if (!openActionMenuKey) return;
    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && !target.closest("[data-visual-action-menu]")) {
        setOpenActionMenuKey(null);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
    };
  }, [openActionMenuKey]);

  useEffect(() => {
    if (content !== lastSerializedRef.current) {
      lastSerializedRef.current = content;
      setVisualDoc(parseMarkdownIntoReleaseSections(content));
      setVisibleEmptyHeaders({});
      setConfirmDeleteIntro(false);
      setConfirmDeleteSecIdx(null);
      setConfirmDeleteCardKey(null);
    }
  }, [content]);

  const commitVisualDoc = (nextDoc: ParsedVisualPostDoc) => {
    setVisualDoc(nextDoc);
    const nextMd = serializeReleaseSectionsToMarkdown(nextDoc, content);
    lastSerializedRef.current = nextMd;
    onContentChange(nextMd);
  };

  const handleRichControllerUpdate = (
    ctrl: ActiveVisualRichFieldController | null
  ) => {
    activeRichCtrlRef.current = ctrl;
    focusedTitleInputRef.current = null;
    if (ctrl) {
      setActiveMarks(ctrl.getActiveMarks());
    } else {
      setActiveMarks({ bold: false, italic: false, code: false, link: false });
    }
  };

  const inferVariantFromTitle = (
    explicit: VisualBlockVariant | undefined,
    title?: string
  ): VisualBlockVariant | undefined => {
    if (explicit) return explicit;
    const clean = (title || "").trim();
    if (/^(?:hard rule|critical|danger)\b/i.test(clean)) return "danger";
    if (/^(?:warning|caution|important)\b/i.test(clean)) return "warning";
    if (/^(?:tip|pro tip|rule of thumb)\b/i.test(clean)) return "tip";
    return undefined;
  };

  const resolveVariantFrameClass = (variant?: VisualBlockVariant) => {
    if (variant === "danger") {
      return "!border-[color-mix(in_srgb,var(--danger)_36%,transparent)] !bg-[color-mix(in_srgb,var(--danger)_6%,transparent)]";
    }
    if (variant === "warning") {
      return "!border-[color-mix(in_srgb,var(--warning)_36%,transparent)] !bg-[color-mix(in_srgb,var(--warning)_6%,transparent)]";
    }
    if (variant === "tip") {
      return "!border-[color-mix(in_srgb,var(--success)_36%,transparent)] !bg-[color-mix(in_srgb,var(--success)_6%,transparent)]";
    }
    if (variant === "info") {
      return "!border-[color-mix(in_srgb,var(--accent)_36%,transparent)] !bg-[color-mix(in_srgb,var(--accent)_6%,transparent)]";
    }
    return "";
  };

  const resolveVariantDefaultGlyph = (variant?: VisualBlockVariant) => {
    if (variant === "danger") return t("icon_gpp_maybe", "gpp_maybe");
    if (variant === "warning") return t("icon_warning", "warning");
    if (variant === "tip")
      return t("icon_tips_and_updates", "tips_and_updates");
    if (variant === "info") return t("icon_info", "info");
    return "";
  };

  const resolveSectionIcon = (title: string, explicitIcon?: string) => {
    if (explicitIcon) {
      return t(`icon_${explicitIcon}`, explicitIcon);
    }
    const inlineMatch = (title || "").match(/\\?\[ICON:([a-zA-Z0-9_-]+)\\?\]/i);
    if (inlineMatch) {
      const iconKey = inlineMatch[1].toLowerCase();
      return t(`icon_${iconKey}`, iconKey);
    }
    const lower = (title || "").toLowerCase();
    if (
      lower.includes("tl;dr") ||
      lower.includes("summary") ||
      lower.includes("short")
    ) {
      return t("icon_bolt", "bolt");
    }
    if (
      lower.includes("player") ||
      lower.includes("citizen") ||
      lower.includes("queue")
    ) {
      return t("icon_sports_esports", "sports_esports");
    }
    if (
      lower.includes("homestead") ||
      lower.includes("lab") ||
      lower.includes("proving")
    ) {
      return t("icon_science", "science");
    }
    if (
      lower.includes("creator") ||
      lower.includes("mason") ||
      lower.includes("workshop")
    ) {
      return t("icon_construction", "construction");
    }
    if (
      lower.includes("community") ||
      lower.includes("wayfinder") ||
      lower.includes("server")
    ) {
      return t("icon_hub", "hub");
    }
    if (
      lower.includes("security") ||
      lower.includes("heuristic") ||
      lower.includes("malware") ||
      lower.includes("privacy")
    ) {
      return t("icon_shield", "shield");
    }
    if (
      lower.includes("architecture") ||
      lower.includes("sandbox") ||
      lower.includes("blueprint")
    ) {
      return t("icon_architecture", "architecture");
    }
    if (lower.includes("bug") || lower.includes("fix")) {
      return t("icon_bug_report", "bug_report");
    }
    if (
      lower.includes("visual") ||
      lower.includes("overhaul") ||
      lower.includes("polish")
    ) {
      return t("icon_auto_awesome", "auto_awesome");
    }
    return t("icon_new_releases", "new_releases");
  };

  const scrollAndFocusTarget = (targetKey: string, preferTitleInput = false) => {
    setActiveTarget(targetKey);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const container = document.querySelector<HTMLElement>(
          `[data-visual-target="${targetKey}"]`
        );
        if (!container) return;
        container.scrollIntoView({ behavior: "smooth", block: "nearest" });
        const focusEl = preferTitleInput
          ? container.querySelector<HTMLElement>(
              "input[type='text'], [contenteditable='true']"
            )
          : container.querySelector<HTMLElement>(
              "[contenteditable='true'], input[type='text']"
            );
        focusEl?.focus({ preventScroll: true });
      });
    });
  };

  // Intro actions
  const handleAddIntro = () => {
    const next = {
      ...visualDoc,
      intro: visualDoc.intro || "",
    };
    setVisualDoc(next);
    scrollAndFocusTarget("intro", false);
  };

  const handleDeleteIntro = () => {
    const hasContent =
      Boolean(visualDoc.intro.trim()) || Boolean(visualDoc.introTitle.trim());
    if (hasContent && !confirmDeleteIntro) {
      setConfirmDeleteIntro(true);
      setTimeout(() => setConfirmDeleteIntro(false), 3000);
      return;
    }
    setConfirmDeleteIntro(false);
    commitVisualDoc({
      ...visualDoc,
      introTitle: "",
      intro: "",
    });
    if (activeTarget === "intro") setActiveTarget(null);
  };

  // Section mutations
  const handleUpdateSection = (
    sIdx: number,
    patch: Partial<ParsedReleaseSection>
  ) => {
    const nextSections = visualDoc.sections.map((sec, idx) =>
      idx === sIdx ? { ...sec, ...patch } : sec
    );
    commitVisualDoc({ ...visualDoc, sections: nextSections });
  };

  const handleInsertSectionAt = (insertIdx: number) => {
    const clamped = Math.max(0, Math.min(insertIdx, visualDoc.sections.length));
    const newSection: ParsedReleaseSection = {
      title: "",
      icon: "new_releases",
      description: undefined,
      cards: [{ title: "", paragraphs: [""] }],
    };
    const nextSections = [...visualDoc.sections];
    nextSections.splice(clamped, 0, newSection);
    setVisibleEmptyHeaders((prev) => {
      const shifted: Record<number, boolean> = {};
      Object.keys(prev).forEach((k) => {
        const num = Number(k);
        shifted[num >= clamped ? num + 1 : num] = prev[num];
      });
      shifted[clamped] = true;
      return shifted;
    });
    commitVisualDoc({ ...visualDoc, sections: nextSections });
    scrollAndFocusTarget(`sec-${clamped}-header`, true);
  };

  const handleAddSection = (position: "top" | "bottom" = "bottom") => {
    if (
      position === "top" &&
      visualDoc.sections.length > 0 &&
      !visualDoc.sections[0].title.trim() &&
      !visibleEmptyHeaders[0]
    ) {
      setVisibleEmptyHeaders((prev) => ({ ...prev, 0: true }));
      scrollAndFocusTarget("sec-0-header", true);
      return;
    }
    if (position === "top" && focusedCoords) {
      handleInsertSectionAt(focusedCoords.sIdx + 1);
      return;
    }
    handleInsertSectionAt(position === "top" ? 0 : visualDoc.sections.length);
  };

  const handleDeleteSection = (sIdx: number) => {
    const sec = visualDoc.sections[sIdx];
    if (!sec) return;

    if (sec.title.trim() && confirmDeleteSecIdx !== sIdx) {
      setConfirmDeleteSecIdx(sIdx);
      setTimeout(() => {
        setConfirmDeleteSecIdx((prev) => (prev === sIdx ? null : prev));
      }, 3000);
      return;
    }
    setConfirmDeleteSecIdx(null);

    const hasCardsOrProse =
      sec.cards.length > 0 || Boolean(sec.description?.trim());

    if (hasCardsOrProse) {
      if (sIdx === 0) {
        setVisibleEmptyHeaders((prev) => {
          const next = { ...prev };
          delete next[0];
          return next;
        });
        if (sec.title.trim()) {
          handleUpdateSection(0, { title: "" });
        }
        return;
      }

      const prevSec = visualDoc.sections[sIdx - 1];
      const mergedDescription =
        [prevSec.description, sec.description]
          .map((d) => (d || "").trim())
          .filter(Boolean)
          .join("\n\n") || undefined;
      const mergedImages = [...(prevSec.images || []), ...(sec.images || [])];
      const mergedPrev: ParsedReleaseSection = {
        ...prevSec,
        description: mergedDescription,
        cards: [...prevSec.cards, ...sec.cards],
        images: mergedImages.length > 0 ? mergedImages : undefined,
      };
      const nextSections = visualDoc.sections
        .map((item, idx) => (idx === sIdx - 1 ? mergedPrev : item))
        .filter((_, idx) => idx !== sIdx);
      commitVisualDoc({ ...visualDoc, sections: nextSections });
      setActiveTarget(null);
      return;
    }

    const nextSections = visualDoc.sections.filter((_, idx) => idx !== sIdx);
    commitVisualDoc({ ...visualDoc, sections: nextSections });
    setActiveTarget(null);
  };

  const handleMoveSection = (sIdx: number, targetIdx: number) => {
    if (
      targetIdx < 0 ||
      targetIdx >= visualDoc.sections.length ||
      targetIdx === sIdx
    ) {
      return;
    }
    const nextSections = [...visualDoc.sections];
    const [moved] = nextSections.splice(sIdx, 1);
    nextSections.splice(targetIdx, 0, moved);
    commitVisualDoc({ ...visualDoc, sections: nextSections });
    scrollAndFocusTarget(`sec-${targetIdx}-header`, true);
  };

  // Card mutations
  const handleInsertCardAt = (
    sIdx: number,
    insertIdx: number,
    seed?: ParsedReleaseCard
  ) => {
    const sec = visualDoc.sections[sIdx];
    if (!sec) return;
    const clamped = Math.max(0, Math.min(insertIdx, sec.cards.length));
    const cardToInsert: ParsedReleaseCard = seed || {
      title: "",
      paragraphs: [""],
    };
    const nextCards = [...sec.cards];
    nextCards.splice(clamped, 0, cardToInsert);
    handleUpdateSection(sIdx, { cards: nextCards });
    scrollAndFocusTarget(`sec-${sIdx}-card-${clamped}`, true);
  };

  const handleQuickAddCard = (position: "top" | "bottom" = "bottom") => {
    if (visualDoc.sections.length === 0) {
      handleInsertSectionAt(0);
      return;
    }
    if (position === "top") {
      if (focusedCoords) {
        const sec = visualDoc.sections[focusedCoords.sIdx];
        const atIdx =
          focusedCoords.cIdx !== undefined
            ? focusedCoords.cIdx + 1
            : sec?.cards.length || 0;
        handleInsertCardAt(focusedCoords.sIdx, atIdx);
        return;
      }
      handleInsertCardAt(0, 0);
      return;
    }
    const lastSecIdx = visualDoc.sections.length - 1;
    handleInsertCardAt(
      lastSecIdx,
      visualDoc.sections[lastSecIdx].cards.length
    );
  };

  const handleUpdateCard = (
    sIdx: number,
    cIdx: number,
    patch: Partial<ParsedReleaseCard>
  ) => {
    const sec = visualDoc.sections[sIdx];
    if (!sec) return;
    const nextCards = sec.cards.map((c, idx) =>
      idx === cIdx ? { ...c, ...patch } : c
    );
    handleUpdateSection(sIdx, { cards: nextCards });
  };

  const handleDeleteCard = (sIdx: number, cIdx: number) => {
    const sec = visualDoc.sections[sIdx];
    if (!sec) return;
    const card = sec.cards[cIdx];
    const cardHasContent =
      Boolean(card?.title?.trim()) ||
      Boolean((card?.paragraphs || []).join("").trim()) ||
      Boolean(card?.steps && card.steps.some((st) => st.trim())) ||
      Boolean(card?.subItems && card.subItems.length > 0) ||
      Boolean(card?.codeBlock?.trim());
    const key = `${sIdx}-${cIdx}`;
    if (cardHasContent && confirmDeleteCardKey !== key) {
      setConfirmDeleteCardKey(key);
      setTimeout(() => {
        setConfirmDeleteCardKey((prev) => (prev === key ? null : prev));
      }, 3000);
      return;
    }
    setConfirmDeleteCardKey(null);
    const nextCards = sec.cards.filter((_, idx) => idx !== cIdx);
    handleUpdateSection(sIdx, { cards: nextCards });
    setActiveTarget(null);
  };

  const handleDuplicateCard = (sIdx: number, cIdx: number) => {
    const sec = visualDoc.sections[sIdx];
    if (!sec || !sec.cards[cIdx]) return;
    const cloned: ParsedReleaseCard = JSON.parse(
      JSON.stringify(sec.cards[cIdx])
    );
    handleInsertCardAt(sIdx, cIdx + 1, cloned);
  };

  const handleMoveCard = (
    fromSecIdx: number,
    fromCardIdx: number,
    toSecIdx: number,
    toCardIdx: number
  ) => {
    const fromSec = visualDoc.sections[fromSecIdx];
    const toSec = visualDoc.sections[toSecIdx];
    if (!fromSec || !toSec) return;
    if (fromSecIdx === toSecIdx) {
      if (
        toCardIdx < 0 ||
        toCardIdx >= fromSec.cards.length ||
        toCardIdx === fromCardIdx
      ) {
        return;
      }
      const nextCards = [...fromSec.cards];
      const [moved] = nextCards.splice(fromCardIdx, 1);
      nextCards.splice(toCardIdx, 0, moved);
      handleUpdateSection(fromSecIdx, { cards: nextCards });
      scrollAndFocusTarget(`sec-${fromSecIdx}-card-${toCardIdx}`, false);
      return;
    }
    const movedCard = fromSec.cards[fromCardIdx];
    if (!movedCard) return;
    const nextSections = visualDoc.sections.map((sec, idx) => {
      if (idx === fromSecIdx) {
        return {
          ...sec,
          cards: sec.cards.filter((_, cI) => cI !== fromCardIdx),
        };
      }
      if (idx === toSecIdx) {
        const nextCards = [...sec.cards];
        const clamped = Math.max(0, Math.min(toCardIdx, nextCards.length));
        nextCards.splice(clamped, 0, movedCard);
        return { ...sec, cards: nextCards };
      }
      return sec;
    });
    commitVisualDoc({ ...visualDoc, sections: nextSections });
  };

  const handlePromoteCardToSection = (sIdx: number, cIdx: number) => {
    const sec = visualDoc.sections[sIdx];
    if (!sec || !sec.cards[cIdx]) return;
    const card = sec.cards[cIdx];

    const beforeCards = sec.cards.slice(0, cIdx);
    const afterCards = sec.cards.slice(cIdx + 1);

    const promotedCardsFromSubs: ParsedReleaseCard[] = (
      card.subItems || []
    ).map((sub) => ({
      title: sub.title || "",
      icon: sub.icon,
      paragraphs: sub.body ? sub.body.split(/\n{2,}/) : [""],
      span: sub.span,
      variant: sub.variant,
      steps: sub.steps,
      codeBlock: sub.codeBlock,
      subItems: sub.subItems,
    }));

    const cardBodyText = (card.paragraphs || [])
      .map((p) => p.trim())
      .filter(Boolean)
      .join("\n\n");

    const promotedSection: ParsedReleaseSection = {
      title: card.title || t("visual_editor_new_section", "New Section"),
      icon: card.icon || "new_releases",
      description: cardBodyText || undefined,
      cards: [...promotedCardsFromSubs, ...afterCards],
    };

    const nextSections: ParsedReleaseSection[] = [];
    visualDoc.sections.forEach((existingSec, idx) => {
      if (idx !== sIdx) {
        nextSections.push(existingSec);
        return;
      }
      if (
        beforeCards.length > 0 ||
        Boolean(existingSec.title.trim()) ||
        Boolean(existingSec.description?.trim())
      ) {
        nextSections.push({ ...existingSec, cards: beforeCards });
      }
      nextSections.push(promotedSection);
    });

    commitVisualDoc({ ...visualDoc, sections: nextSections });
    setOpenActionMenuKey(null);
  };

  const handleDemoteCardIntoPrevious = (sIdx: number, cIdx: number) => {
    const sec = visualDoc.sections[sIdx];
    if (!sec || cIdx <= 0) return;
    const prevCard = sec.cards[cIdx - 1];
    const curCard = sec.cards[cIdx];
    if (!prevCard || !curCard) return;

    const convertedSub: ParsedReleaseSubItem = {
      title: curCard.title || "",
      icon: curCard.icon,
      body: (curCard.paragraphs || []).join("\n\n").trim(),
      span: curCard.span,
      variant: curCard.variant,
      steps: curCard.steps,
      codeBlock: curCard.codeBlock,
      subItems: (curCard.subItems || []).map((s) => ({
        ...s,
        subItems: undefined,
      })),
    };

    const updatedPrev: ParsedReleaseCard = {
      ...prevCard,
      subItems: [...(prevCard.subItems || []), convertedSub],
    };

    const nextCards = sec.cards
      .map((item, idx) => (idx === cIdx - 1 ? updatedPrev : item))
      .filter((_, idx) => idx !== cIdx);

    handleUpdateSection(sIdx, { cards: nextCards });
    setOpenActionMenuKey(null);
  };

  // Sub-Block (Level 3) & Nested Card (Level 4) mutations
  const handleAddSubItem = (sIdx: number, cIdx: number) => {
    const sec = visualDoc.sections[sIdx];
    const card = sec?.cards[cIdx];
    if (!card) return;
    const rawBody = (card.paragraphs || []).join("\n\n").trim();
    const cleanedParagraphs =
      card.title && rawBody.toLowerCase() === card.title.trim().toLowerCase()
        ? []
        : card.paragraphs;
    const newSubIdx = (card.subItems || []).length;
    const nextSubs: ParsedReleaseSubItem[] = [
      ...(card.subItems || []),
      { title: "", body: "" },
    ];
    handleUpdateCard(sIdx, cIdx, {
      paragraphs: cleanedParagraphs,
      subItems: nextSubs,
    });
    scrollAndFocusTarget(`sec-${sIdx}-card-${cIdx}-sub-${newSubIdx}`, true);
  };

  const handleUpdateSubItem = (
    sIdx: number,
    cIdx: number,
    subIdx: number,
    patch: Partial<ParsedReleaseSubItem>
  ) => {
    const card = visualDoc.sections[sIdx]?.cards[cIdx];
    if (!card || !card.subItems) return;
    const nextSubs = card.subItems.map((sub, idx) =>
      idx === subIdx ? { ...sub, ...patch } : sub
    );
    handleUpdateCard(sIdx, cIdx, { subItems: nextSubs });
  };

  const handleMoveSubItem = (
    sIdx: number,
    cIdx: number,
    subIdx: number,
    targetIdx: number
  ) => {
    const card = visualDoc.sections[sIdx]?.cards[cIdx];
    if (!card || !card.subItems) return;
    if (
      targetIdx < 0 ||
      targetIdx >= card.subItems.length ||
      targetIdx === subIdx
    ) {
      return;
    }
    const nextSubs = [...card.subItems];
    const [moved] = nextSubs.splice(subIdx, 1);
    nextSubs.splice(targetIdx, 0, moved);
    handleUpdateCard(sIdx, cIdx, { subItems: nextSubs });
  };

  const handlePromoteSubToCard = (
    sIdx: number,
    cIdx: number,
    subIdx: number
  ) => {
    const sec = visualDoc.sections[sIdx];
    const card = sec?.cards[cIdx];
    const sub = card?.subItems?.[subIdx];
    if (!sec || !card || !sub) return;

    const promotedCard: ParsedReleaseCard = {
      title: sub.title || "",
      icon: sub.icon,
      paragraphs: sub.body ? sub.body.split(/\n{2,}/) : [""],
      span: sub.span,
      variant: sub.variant,
      steps: sub.steps,
      codeBlock: sub.codeBlock,
      subItems: sub.subItems,
    };

    const remainingSubs = (card.subItems || []).filter(
      (_, idx) => idx !== subIdx
    );
    const updatedParent: ParsedReleaseCard = {
      ...card,
      subItems: remainingSubs.length > 0 ? remainingSubs : undefined,
    };

    const nextCards = [...sec.cards];
    nextCards[cIdx] = updatedParent;
    nextCards.splice(cIdx + 1, 0, promotedCard);
    handleUpdateSection(sIdx, { cards: nextCards });
    setOpenActionMenuKey(null);
    scrollAndFocusTarget(`sec-${sIdx}-card-${cIdx + 1}`, true);
  };

  const handleDemoteSubIntoPrevious = (
    sIdx: number,
    cIdx: number,
    subIdx: number
  ) => {
    const card = visualDoc.sections[sIdx]?.cards[cIdx];
    if (!card || !card.subItems || subIdx <= 0) return;
    const prevSub = card.subItems[subIdx - 1];
    const curSub = card.subItems[subIdx];
    if (!prevSub || !curSub) return;

    const flattenedChildren: ParsedReleaseSubItem[] = [
      {
        title: curSub.title,
        icon: curSub.icon,
        body: curSub.body,
        span: curSub.span,
        variant: curSub.variant,
        steps: curSub.steps,
        codeBlock: curSub.codeBlock,
      },
      ...(curSub.subItems || []),
    ];

    const updatedPrev: ParsedReleaseSubItem = {
      ...prevSub,
      subItems: [...(prevSub.subItems || []), ...flattenedChildren],
    };

    const nextSubs = card.subItems
      .map((item, idx) => (idx === subIdx - 1 ? updatedPrev : item))
      .filter((_, idx) => idx !== subIdx);
    handleUpdateCard(sIdx, cIdx, { subItems: nextSubs });
    setOpenActionMenuKey(null);
  };

  const handleAddNestedChild = (
    sIdx: number,
    cIdx: number,
    subIdx: number
  ) => {
    const sub = visualDoc.sections[sIdx]?.cards[cIdx]?.subItems?.[subIdx];
    if (!sub) return;
    const nextChildren = [...(sub.subItems || []), { title: "", body: "" }];
    handleUpdateSubItem(sIdx, cIdx, subIdx, { subItems: nextChildren });
    scrollAndFocusTarget(
      `sec-${sIdx}-card-${cIdx}-sub-${subIdx}-nested-${nextChildren.length - 1}`,
      true
    );
  };

  const handleUpdateNestedChild = (
    sIdx: number,
    cIdx: number,
    subIdx: number,
    nestedIdx: number,
    patch: Partial<ParsedReleaseSubItem>
  ) => {
    const sub = visualDoc.sections[sIdx]?.cards[cIdx]?.subItems?.[subIdx];
    if (!sub || !sub.subItems) return;
    const nextChildren = sub.subItems.map((ch, idx) =>
      idx === nestedIdx ? { ...ch, ...patch } : ch
    );
    handleUpdateSubItem(sIdx, cIdx, subIdx, { subItems: nextChildren });
  };

  const handleMoveNestedChild = (
    sIdx: number,
    cIdx: number,
    subIdx: number,
    nestedIdx: number,
    dir: -1 | 1
  ) => {
    const sub = visualDoc.sections[sIdx]?.cards[cIdx]?.subItems?.[subIdx];
    if (!sub || !sub.subItems) return;
    const target = nestedIdx + dir;
    if (target < 0 || target >= sub.subItems.length) return;
    const nextChildren = [...sub.subItems];
    const [moved] = nextChildren.splice(nestedIdx, 1);
    nextChildren.splice(target, 0, moved);
    handleUpdateSubItem(sIdx, cIdx, subIdx, { subItems: nextChildren });
  };

  const handlePromoteNestedToSub = (
    sIdx: number,
    cIdx: number,
    subIdx: number,
    nestedIdx: number
  ) => {
    const card = visualDoc.sections[sIdx]?.cards[cIdx];
    const sub = card?.subItems?.[subIdx];
    const nested = sub?.subItems?.[nestedIdx];
    if (!card || !card.subItems || !sub || !nested) return;

    const remainingChildren = (sub.subItems || []).filter(
      (_, idx) => idx !== nestedIdx
    );
    const updatedSub: ParsedReleaseSubItem = {
      ...sub,
      subItems: remainingChildren.length > 0 ? remainingChildren : undefined,
    };

    const nextSubs = [...card.subItems];
    nextSubs[subIdx] = updatedSub;
    nextSubs.splice(subIdx + 1, 0, { ...nested, subItems: undefined });
    handleUpdateCard(sIdx, cIdx, { subItems: nextSubs });
    setOpenActionMenuKey(null);
  };

  const toggleSpanChoice = (
    currentSpan: VisualBlockSpan | undefined,
    currentlyResolvedFull: boolean
  ): VisualBlockSpan => {
    if (currentSpan === "full") return "half";
    if (currentSpan === "half") return "full";
    return currentlyResolvedFull ? "half" : "full";
  };

  const toggleCollapseKey = (key: string) => {
    setCollapsedKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const allCardKeys: string[] = [];
  visualDoc.sections.forEach((sec, sIdx) => {
    sec.cards.forEach((_, cIdx) => {
      allCardKeys.push(`sec-${sIdx}-card-${cIdx}`);
    });
  });
  const areAllCardsCollapsed =
    allCardKeys.length > 0 &&
    allCardKeys.every((k) => Boolean(collapsedKeys[k]));

  const handleToggleCollapseAll = () => {
    if (areAllCardsCollapsed) {
      setCollapsedKeys({});
    } else {
      const next: Record<string, boolean> = {};
      allCardKeys.forEach((k) => {
        next[k] = true;
      });
      setCollapsedKeys(next);
    }
  };

  const hasIntro =
    Boolean(visualDoc.introTitle.trim()) ||
    Boolean(visualDoc.intro.trim()) ||
    Boolean(visualDoc.introImages && visualDoc.introImages.length > 0) ||
    activeTarget === "intro";

  const handleRemoveIntroImage = (imgIdx: number) => {
    const nextImgs = (visualDoc.introImages || []).filter(
      (_, idx) => idx !== imgIdx
    );
    commitVisualDoc({
      ...visualDoc,
      introImages: nextImgs.length > 0 ? nextImgs : undefined,
    });
  };

  const handleRemoveSectionImage = (sIdx: number, imgIdx: number) => {
    const sec = visualDoc.sections[sIdx];
    if (!sec) return;
    const nextImgs = (sec.images || []).filter((_, idx) => idx !== imgIdx);
    handleUpdateSection(sIdx, {
      images: nextImgs.length > 0 ? nextImgs : undefined,
    });
  };

  const renderStepsEditor = (
    steps: string[] | undefined,
    onUpdateSteps: (nextSteps: string[] | undefined) => void,
    scopeId: string
  ) => {
    if (!steps) return null;
    return (
      <div className="rounded-2xl p-3 glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] flex items-center gap-1.5">
            <span className="material-symbols-outlined !text-[13px] text-[var(--accent)]">
              {t("icon_format_list_numbered", "format_list_numbered")}
            </span>
            {t("visual_editor_steps_label", "Steps / Checklist")}
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onUpdateSteps([...steps, ""])}
              className="h-6 px-2 rounded-lg glass-panel text-[9.5px] font-black uppercase tracking-wider text-[var(--accent)] flex items-center gap-1 cursor-pointer"
            >
              <span className="material-symbols-outlined !text-[12px]">
                {t("icon_add", "add")}
              </span>
              <span>{t("visual_editor_add_step", "Step")}</span>
            </button>
            <button
              type="button"
              onClick={() => onUpdateSteps(undefined)}
              className="w-6 h-6 rounded-lg glass-panel text-[var(--subtext)] hover:text-[var(--danger)] flex items-center justify-center cursor-pointer"
            >
              <span className="material-symbols-outlined !text-[13px]">
                {t("icon_close", "close")}
              </span>
              <HoverTooltip title={t("remove", "Remove")} variant="danger" />
            </button>
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          {steps.map((stepVal, stIdx) => (
            <div
              key={`${scopeId}-step-${stIdx}`}
              className="flex items-center gap-2"
            >
              <span className="text-[10px] font-mono font-black text-[var(--accent)] w-4 text-right shrink-0">
                {stIdx + 1}.
              </span>
              <div className="flex-1 min-w-0 px-2.5 py-1.5 rounded-xl glass-panel border border-[color-mix(in_srgb,var(--text)_10%,transparent)] focus-within:border-[var(--accent)]">
                <VisualRichTextField
                  singleLine
                  dataAttr={`${scopeId}-${stIdx}`}
                  value={stepVal}
                  onActiveControllerChange={handleRichControllerUpdate}
                  onChange={(nextVal) => {
                    const next = [...steps];
                    next[stIdx] = nextVal;
                    onUpdateSteps(next);
                  }}
                  onEnterKey={() => {
                    const next = [...steps];
                    next.splice(stIdx + 1, 0, "");
                    onUpdateSteps(next);
                    requestAnimationFrame(() => {
                      const nextEl = document.querySelector<HTMLElement>(
                        `[data-step-input="${scopeId}-${stIdx + 1}"]`
                      );
                      nextEl?.focus();
                    });
                  }}
                  onBackspaceEmpty={
                    steps.length > 1
                      ? () => {
                          const next = steps.filter((_, idx) => idx !== stIdx);
                          onUpdateSteps(next);
                          requestAnimationFrame(() => {
                            const prevEl = document.querySelector<HTMLElement>(
                              `[data-step-input="${scopeId}-${Math.max(
                                0,
                                stIdx - 1
                              )}"]`
                            );
                            prevEl?.focus();
                          });
                        }
                      : undefined
                  }
                  placeholder={t(
                    "visual_editor_step_ph",
                    "Write step or bullet item (Enter for next)..."
                  )}
                  className="text-xs text-[var(--text)] leading-snug"
                />
              </div>
              {steps.length > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSteps(steps.filter((_, idx) => idx !== stIdx))
                  }
                  className="w-6 h-6 rounded-lg glass-panel text-[var(--subtext)] hover:text-[var(--danger)] flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <span className="material-symbols-outlined !text-[12px]">
                    {t("icon_close", "close")}
                  </span>
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    );
  };

  const renderCodeEditor = (
    codeBlock: string | undefined,
    isVisible: boolean,
    onUpdateCode: (nextCode: string | undefined) => void,
    onHideCode: () => void
  ) => {
    if (!isVisible && !codeBlock?.trim()) return null;
    return (
      <div className="rounded-2xl p-3 glass-surface border border-[color-mix(in_srgb,var(--accent)_25%,transparent)] flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <span className="text-[10px] font-black uppercase tracking-widest text-[var(--accent)] flex items-center gap-1.5">
            <span className="material-symbols-outlined !text-[13px]">
              {t("icon_terminal", "terminal")}
            </span>
            {t("code_block", "Code Block")}
          </span>
          <button
            type="button"
            onClick={() => {
              onUpdateCode(undefined);
              onHideCode();
            }}
            className="w-6 h-6 rounded-lg glass-panel text-[var(--subtext)] hover:text-[var(--danger)] flex items-center justify-center cursor-pointer"
          >
            <span className="material-symbols-outlined !text-[13px]">
              {t("icon_close", "close")}
            </span>
            <HoverTooltip title={t("remove", "Remove")} variant="danger" />
          </button>
        </div>
        <AutoResizeTextarea
          minRows={2}
          value={codeBlock || ""}
          onChange={(e) => onUpdateCode(e.target.value)}
          placeholder={t(
            "visual_editor_code_ph",
            "Paste command, config, or script snippet..."
          )}
          className="w-full bg-transparent font-mono text-xs text-[var(--accent)] leading-relaxed outline-none"
        />
      </div>
    );
  };

  const renderToneRow = (
    currentVariant: VisualBlockVariant | undefined,
    onSelectVariant: (v: VisualBlockVariant) => void
  ) => {
    const active = currentVariant || "default";
    return (
      <div className="flex items-center gap-1 flex-wrap">
        {VARIANT_OPTIONS.map((opt) => {
          const isSelected = active === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => onSelectVariant(opt.id)}
              className={`h-7 px-2 rounded-lg border text-[9.5px] font-black uppercase tracking-wider flex items-center gap-1 cursor-pointer transition-all ${
                isSelected
                  ? "glass-surface border-[var(--accent)] text-[var(--text)]"
                  : "bg-transparent border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--subtext)] hover:text-[var(--text)]"
              }`}
            >
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: opt.dotColor }}
              />
              <span>{t(opt.labelKey, opt.labelFallback)}</span>
            </button>
          );
        })}
      </div>
    );
  };

  const FormatIconBtn = ({
    icon,
    title,
    onAction,
    active,
  }: {
    icon: string;
    title: string;
    onAction: () => void;
    active?: boolean;
  }) => (
    <div className="relative group flex items-center justify-center shrink-0">
      <button
        type="button"
        onMouseDown={(e) => {
          e.preventDefault();
          onAction();
        }}
        className={`w-7 h-7 sm:w-8 sm:h-8 rounded-xl flex items-center justify-center transition-all cursor-pointer ${
          active
            ? "glass-surface text-[var(--accent)] border border-[color-mix(in_srgb,var(--accent)_45%,transparent)] bg-[color-mix(in_srgb,var(--accent)_12%,transparent)]"
            : "text-[var(--subtext)] hover:text-[var(--text)] hover:bg-[rgba(var(--text-rgb),0.07)] border border-transparent"
        }`}
      >
        <span className="material-symbols-outlined !text-[15px] sm:!text-[16px] leading-none pointer-events-none">
          {icon}
        </span>
      </button>
      <HoverTooltip title={title} variant="accent" />
    </div>
  );

  return (
    <div
      ref={builderRootRef}
      onFocusCapture={(e) => {
        const el = e.target as HTMLElement | null;
        if (el && el.tagName === "INPUT") {
          focusedTitleInputRef.current = el as HTMLInputElement;
          activeRichCtrlRef.current = null;
          setActiveMarks({
            bold: false,
            italic: false,
            code: false,
            link: false,
          });
        }
      }}
      className="flex flex-col gap-5 w-full relative"
    >
      {/* STICKY SMOKED-GLASS TOP WYSIWYG & BUILDER BAR (EDIT MODE ONLY) */}
      <div
        className="!sticky top-2 !z-40 w-full flex flex-col items-center gap-2 !overflow-visible"
        style={{ position: "sticky", top: "0.5rem", zIndex: 40 }}
      >
        <div className="sa-sticky-editor-pill p-2 sm:px-3 sm:py-2 rounded-2xl flex flex-wrap items-center justify-between gap-2 w-full !overflow-visible">
          <div className="flex items-center gap-0.5 sm:gap-1">
            <FormatIconBtn
              icon={t("icon_format_bold", "format_bold")}
              title={`${t("bold", "Bold")} (Ctrl+B)`}
              active={activeMarks.bold}
              onAction={() => {
                activeRichCtrlRef.current?.toggleBold();
                if (activeRichCtrlRef.current) {
                  setActiveMarks(
                    activeRichCtrlRef.current.getActiveMarks()
                  );
                }
              }}
            />
            <FormatIconBtn
              icon={t("icon_format_italic", "format_italic")}
              title={`${t("italic", "Italic")} (Ctrl+I)`}
              active={activeMarks.italic}
              onAction={() => {
                activeRichCtrlRef.current?.toggleItalic();
                if (activeRichCtrlRef.current) {
                  setActiveMarks(
                    activeRichCtrlRef.current.getActiveMarks()
                  );
                }
              }}
            />
            <FormatIconBtn
              icon={t("icon_code", "code")}
              title={`${t("inline_code", "Inline Code")} (Ctrl+E)`}
              active={activeMarks.code}
              onAction={() => {
                activeRichCtrlRef.current?.toggleCode();
                if (activeRichCtrlRef.current) {
                  setActiveMarks(
                    activeRichCtrlRef.current.getActiveMarks()
                  );
                }
              }}
            />
            <FormatIconBtn
              icon={t("icon_link", "link")}
              title={t("insert_link", "Insert Link")}
              active={showLinkPrompt || activeMarks.link}
              onAction={() => setShowLinkPrompt((prev) => !prev)}
            />
            <div className="relative flex items-center justify-center shrink-0">
              <FormatIconBtn
                icon={t("icon_sentiment_satisfied", "sentiment_satisfied")}
                title={t("insert_emote", "Insert Emote")}
                active={showInlineEmotePicker}
                onAction={() => setShowInlineEmotePicker((prev) => !prev)}
              />
              {showInlineEmotePicker && (
                <IconPicker
                  onClose={() => setShowInlineEmotePicker(false)}
                  onSelect={(iconKey: string) => {
                    if (activeRichCtrlRef.current) {
                      activeRichCtrlRef.current.insertIcon(iconKey);
                    } else if (focusedTitleInputRef.current) {
                      const inp = focusedTitleInputRef.current;
                      const s = inp.selectionStart ?? inp.value.length;
                      const e = inp.selectionEnd ?? inp.value.length;
                      const next =
                        inp.value.slice(0, s) +
                        `[ICON:${iconKey}] ` +
                        inp.value.slice(e);
                      const setter = Object.getOwnPropertyDescriptor(
                        window.HTMLInputElement.prototype,
                        "value"
                      )?.set;
                      setter?.call(inp, next);
                      inp.dispatchEvent(
                        new Event("input", { bubbles: true })
                      );
                    }
                    setShowInlineEmotePicker(false);
                  }}
                />
              )}
            </div>

            {allCardKeys.length > 1 && (
              <>
                <div className="hidden sm:block w-px h-4 bg-[color-mix(in_srgb,var(--text)_14%,transparent)] mx-1 shrink-0" />
                <FormatIconBtn
                  icon={
                    areAllCardsCollapsed
                      ? t("icon_unfold_more", "unfold_more")
                      : t("icon_unfold_less", "unfold_less")
                  }
                  title={
                    areAllCardsCollapsed
                      ? t("expand_all", "Expand All")
                      : t("collapse_all", "Collapse All")
                  }
                  active={areAllCardsCollapsed}
                  onAction={handleToggleCollapseAll}
                />
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 ml-auto">
            <button
              type="button"
              onClick={handleAddIntro}
              className="h-7 sm:h-8 px-2.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] text-[10px] font-black uppercase tracking-wider text-[var(--text)] flex items-center gap-1 transition-all cursor-pointer"
            >
              <span className="material-symbols-outlined !text-[14px] text-[var(--accent)]">
                {t("icon_short_text", "short_text")}
              </span>
              <span className="hidden sm:inline">
                {hasIntro
                  ? t("visual_editor_edit_intro", "Edit Intro")
                  : t("visual_editor_add_intro", "Add Intro")}
              </span>
            </button>
            <button
              type="button"
              onClick={() => handleQuickAddCard("top")}
              className="h-7 sm:h-8 px-2.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] text-[10px] font-black uppercase tracking-wider text-[var(--text)] flex items-center gap-1 transition-all cursor-pointer"
            >
              <span className="material-symbols-outlined !text-[14px] text-[var(--accent)]">
                {t("icon_add_box", "add_box")}
              </span>
              <span>{t("visual_editor_add_card", "Add Card")}</span>
            </button>
            <button
              type="button"
              onClick={() => handleAddSection("top")}
              className="h-7 sm:h-8 px-2.5 sm:px-3 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] text-[10px] font-black uppercase tracking-wider text-[var(--text)] flex items-center gap-1 transition-all cursor-pointer"
            >
              <span className="material-symbols-outlined !text-[14px] text-[var(--accent)]">
                {t("icon_post_add", "post_add")}
              </span>
              <span>{t("visual_editor_new_section", "New Section")}</span>
            </button>
          </div>
        </div>

        {/* Inline Smoked-Glass Link URL Popover (Zero Raw Markdown!) */}
        {showLinkPrompt && (
          <div className="sa-sticky-editor-pill w-full max-w-[520px] p-2.5 rounded-2xl flex items-center gap-2">
            <span className="material-symbols-outlined text-[var(--accent)] !text-sm ml-1">
              {t("icon_link", "link")}
            </span>
            <input
              type="url"
              value={linkUrlInput}
              onChange={(e) => setLinkUrlInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && linkUrlInput.trim()) {
                  e.preventDefault();
                  activeRichCtrlRef.current?.applyLink(linkUrlInput.trim());
                  setLinkUrlInput("");
                  setShowLinkPrompt(false);
                } else if (e.key === "Escape") {
                  setShowLinkPrompt(false);
                }
              }}
              placeholder={t("paste_link_url_https", "https://...")}
              className="flex-1 bg-transparent text-xs text-[var(--text)] outline-none font-mono"
              autoFocus
            />
            <ActionButton
              variant="accent"
              onClick={() => {
                if (linkUrlInput.trim()) {
                  activeRichCtrlRef.current?.applyLink(linkUrlInput.trim());
                  setLinkUrlInput("");
                  setShowLinkPrompt(false);
                }
              }}
              className="!px-3 !py-1.5 !text-[10px] !rounded-xl shrink-0"
            >
              {t("ql_add", "Add")}
            </ActionButton>
            <ActionButton
              variant="glass"
              icon={t("icon_close", "close")}
              onClick={() => setShowLinkPrompt(false)}
              className="!px-2.5 !py-1.5 !text-[10px] !rounded-xl shrink-0"
            />
          </div>
        )}
      </div>

      {/* Top Intro Block */}
      {hasIntro && (
            <div
              className="flex flex-col gap-2.5 w-full"
              data-visual-target="intro"
            >
              <div className="glass-panel rounded-3xl p-3.5 sm:p-5 flex flex-col gap-3 relative group transition-colors focus-within:!border-[color-mix(in_srgb,var(--accent)_45%,transparent)]">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-1 min-w-0">
                    <div className="relative shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setIconPickerFor(
                            iconPickerFor === "intro" ? null : "intro"
                          )
                        }
                        className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0 text-[var(--accent)] cursor-pointer transition-all"
                      >
                        <span className="material-symbols-outlined !text-[17px]">
                          {resolveSectionIcon(
                            visualDoc.introTitle || "Welcome",
                            visualDoc.introIcon || "verified"
                          )}
                        </span>
                        <HoverTooltip
                          title={t("visual_editor_pick_icon", "Pick Icon")}
                        />
                      </button>
                      {iconPickerFor === "intro" && (
                        <IconPicker
                          onSelect={(icon) => {
                            commitVisualDoc({
                              ...visualDoc,
                              introIcon: icon,
                            });
                            setIconPickerFor(null);
                          }}
                          onClose={() => setIconPickerFor(null)}
                        />
                      )}
                    </div>
                    <input
                      type="text"
                      value={stripHeadingMarkdown(visualDoc.introTitle)}
                      onChange={(e) =>
                        commitVisualDoc({
                          ...visualDoc,
                          introTitle: e.target.value,
                        })
                      }
                      placeholder={t(
                        "visual_editor_overview_heading_ph",
                        "Overview Heading (Optional)..."
                      )}
                      className="flex-1 min-w-0 h-9 px-3 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_20%,transparent)] focus:border-[var(--accent)] text-xs sm:text-base font-black text-[var(--text)] outline-none transition-colors"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleDeleteIntro}
                    className={`h-8 rounded-xl glass-surface border flex items-center justify-center gap-1.5 cursor-pointer transition-all shrink-0 ${
                      confirmDeleteIntro
                        ? "px-3 sa-glass-pill-danger !text-[var(--text)]"
                        : "w-8 sa-glass-pill-hover border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--subtext)] hover:text-[var(--danger)]"
                    }`}
                  >
                    <span
                      className={`material-symbols-outlined !text-[15px] ${
                        confirmDeleteIntro ? "text-[var(--danger)]" : ""
                      }`}
                    >
                      {confirmDeleteIntro
                        ? t("icon_delete_forever", "delete_forever")
                        : t("icon_delete", "delete")}
                    </span>
                    {confirmDeleteIntro && (
                      <span className="text-[10px] font-black uppercase tracking-wider text-[var(--text)] whitespace-nowrap">
                        {t("btn_confirm_delete", "Confirm {Delete}")}
                      </span>
                    )}
                  </button>
                </div>
                <div className="rounded-2xl p-3.5 glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] focus-within:!border-[color-mix(in_srgb,var(--accent)_45%,transparent)] transition-colors">
                  <VisualRichTextField
                    minRows={3}
                    value={visualDoc.intro}
                    onActiveControllerChange={handleRichControllerUpdate}
                    onChange={(nextMd) =>
                      commitVisualDoc({
                        ...visualDoc,
                        intro: nextMd,
                      })
                    }
                    placeholder={
                      placeholder ||
                      t(
                        "post_description_ph",
                        "Lead summary or introduction..."
                      )
                    }
                    className="text-xs sm:text-[13px] text-[color-mix(in_srgb,var(--text)_88%,transparent)] leading-relaxed"
                  />
                </div>
              </div>
              {visualDoc.introImages && visualDoc.introImages.length > 0 && (
                <div className="flex flex-col gap-2.5 w-full">
                  {visualDoc.introImages.map((src, imgIdx) => (
                    <div
                      key={`intro-img-${imgIdx}-${src}`}
                      className="glass-panel rounded-2xl overflow-hidden border border-[color-mix(in_srgb,var(--text)_12%,transparent)] relative group/img"
                    >
                      <img
                        src={src}
                        alt=""
                        className="w-full max-h-72 object-cover"
                      />
                      <button
                        type="button"
                        onClick={() => handleRemoveIntroImage(imgIdx)}
                        className="absolute top-3 right-3 w-8 h-8 rounded-xl glass-panel border border-[color-mix(in_srgb,var(--text)_16%,transparent)] text-[var(--text)] hover:text-[var(--danger)] flex items-center justify-center cursor-pointer transition-all shadow-lg"
                      >
                        <span className="material-symbols-outlined !text-[16px]">
                          {t("icon_delete", "delete")}
                        </span>
                        <HoverTooltip
                          title={t("remove", "Remove")}
                          variant="danger"
                        />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Sections & WYSIWYG Cards */}
          {visualDoc.sections.map((section, sIdx) => {
            const leadKey = `sec-${sIdx}-lead`;
            const isLeadEditing = activeTarget === leadKey;
            const hasLead =
              Boolean(section.description !== undefined) ||
              isLeadEditing ||
              section.cards.length === 0;
            const secIconPickerKey = `sec-${sIdx}-icon`;
            const secCollapseKey = `sec-${sIdx}-collapsed`;
            const isSecCollapsed = Boolean(collapsedKeys[secCollapseKey]);

            const spanFullFlags = resolveOrderedCardSpans(section.cards);

            const showSectionHeader =
              Boolean(section.title.trim()) ||
              sIdx > 0 ||
              (section.cards.length === 0 && !section.description?.trim()) ||
              Boolean(visibleEmptyHeaders[sIdx]);

            return (
              <div
                key={`visual-sec-${sIdx}`}
                onFocusCapture={() => setFocusedCoords({ sIdx })}
                onDragOver={(e) => {
                  if (dragItem?.kind === "section" && dragItem.sIdx !== sIdx) {
                    e.preventDefault();
                    setDragOverKey(`sec-${sIdx}`);
                  }
                }}
                onDrop={(e) => {
                  if (dragItem?.kind === "section") {
                    e.preventDefault();
                    handleMoveSection(dragItem.sIdx, sIdx);
                    setDragItem(null);
                    setDragOverKey(null);
                  }
                }}
                className={`glass-panel ![background-image:none] rounded-2xl border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col w-full transition-all ${
                  dragOverKey === `sec-${sIdx}`
                    ? "ring-2 ring-[var(--accent)]"
                    : ""
                }`}
              >
                {/* Section Header Bar (Attached directly to Section Summary & Cards — 1:1 with UniversalGroup!) */}
                {showSectionHeader && (
                  <div
                    data-visual-target={`sec-${sIdx}-header`}
                    className={`px-3 sm:px-4 py-2.5 flex items-center justify-between gap-2 ${
                      !isSecCollapsed
                        ? "border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)]"
                        : ""
                    }`}
                  >
                    <div className="flex items-center gap-2 flex-1 min-w-0">
                      <div
                        draggable={visualDoc.sections.length > 1}
                        onDragStart={() =>
                          setDragItem({ kind: "section", sIdx })
                        }
                        onDragEnd={() => {
                          setDragItem(null);
                          setDragOverKey(null);
                        }}
                        className="w-5 h-8 rounded-lg flex items-center justify-center text-[var(--subtext)] hover:text-[var(--text)] cursor-grab active:cursor-grabbing shrink-0"
                      >
                        <span className="material-symbols-outlined !text-[16px]">
                          {t("icon_drag_indicator", "drag_indicator")}
                        </span>
                      </div>

                      <div className="relative shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            setIconPickerFor(
                              iconPickerFor === secIconPickerKey
                                ? null
                                : secIconPickerKey
                            )
                          }
                          className="w-8 h-8 rounded-lg glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0 text-[var(--accent)] cursor-pointer transition-all"
                        >
                          <span className="material-symbols-outlined !text-[16px]">
                            {resolveSectionIcon(section.title, section.icon)}
                          </span>
                          <HoverTooltip
                            title={t("visual_editor_pick_icon", "Pick Icon")}
                          />
                        </button>
                        {iconPickerFor === secIconPickerKey && (
                          <IconPicker
                            onSelect={(icon) => {
                              handleUpdateSection(sIdx, { icon });
                              setIconPickerFor(null);
                            }}
                            onClose={() => setIconPickerFor(null)}
                          />
                        )}
                      </div>

                      <input
                        type="text"
                        value={stripHeadingMarkdown(section.title)}
                        onChange={(e) =>
                          handleUpdateSection(sIdx, { title: e.target.value })
                        }
                        placeholder={t(
                          "visual_editor_section_title_ph",
                          "Section Title..."
                        )}
                        className="flex-1 min-w-0 h-8 sm:h-9 px-3 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_20%,transparent)] focus:border-[var(--accent)] text-xs sm:text-sm font-black tracking-tight text-[var(--text)] outline-none transition-colors"
                      />
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => toggleCollapseKey(secCollapseKey)}
                        className="w-8 h-8 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--subtext)] hover:text-[var(--text)] flex items-center justify-center cursor-pointer"
                      >
                        <span className="material-symbols-outlined !text-[16px]">
                          {isSecCollapsed
                            ? t("icon_expand_more", "expand_more")
                            : t("icon_expand_less", "expand_less")}
                        </span>
                      </button>

                      <button
                        type="button"
                        disabled={sIdx === 0}
                        onClick={() => handleMoveSection(sIdx, sIdx - 1)}
                        className="hidden sm:flex w-8 h-8 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--subtext)] hover:text-[var(--text)] disabled:opacity-30 items-center justify-center cursor-pointer"
                      >
                        <span className="material-symbols-outlined !text-[15px]">
                          {t("icon_arrow_upward", "arrow_upward")}
                        </span>
                      </button>

                      <button
                        type="button"
                        disabled={sIdx === visualDoc.sections.length - 1}
                        onClick={() => handleMoveSection(sIdx, sIdx + 1)}
                        className="hidden sm:flex w-8 h-8 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--subtext)] hover:text-[var(--text)] disabled:opacity-30 items-center justify-center cursor-pointer"
                      >
                        <span className="material-symbols-outlined !text-[15px]">
                          {t("icon_arrow_downward", "arrow_downward")}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleDeleteSection(sIdx)}
                        className={`h-8 rounded-xl glass-surface border flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                          confirmDeleteSecIdx === sIdx
                            ? "px-3 sa-glass-pill-danger !text-[var(--text)]"
                            : "w-8 sa-glass-pill-hover border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--subtext)] hover:text-[var(--danger)]"
                        }`}
                      >
                        <span
                          className={`material-symbols-outlined !text-[15px] ${
                            confirmDeleteSecIdx === sIdx
                              ? "text-[var(--danger)]"
                              : ""
                          }`}
                        >
                          {confirmDeleteSecIdx === sIdx
                            ? t("icon_delete_forever", "delete_forever")
                            : t("icon_delete", "delete")}
                        </span>
                        {confirmDeleteSecIdx === sIdx && (
                          <span className="text-[10px] font-black uppercase tracking-wider text-[var(--text)] whitespace-nowrap">
                            {t("btn_confirm_delete", "Confirm {Delete}")}
                          </span>
                        )}
                      </button>
                    </div>
                  </div>
                )}

                {!isSecCollapsed && (
                  <div className="p-3.5 sm:p-4 flex flex-col gap-3.5 w-full">
                    {/* Attached Section Lead / Intro Text (Inside the Section Container, right under the Section Title!) */}
                    {hasLead && (
                      <div
                        data-visual-target={leadKey}
                        className={`rounded-2xl p-3.5 glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] focus-within:!border-[color-mix(in_srgb,var(--accent)_45%,transparent)] flex flex-col gap-2 relative transition-colors`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                            {section.cards.length > 0
                              ? t(
                                  "visual_section_intro_label",
                                  "Section Intro (Optional)"
                                )
                              : t(
                                  "visual_section_body_label",
                                  "Section Body"
                                )}
                          </span>
                          {section.cards.length > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                handleUpdateSection(sIdx, {
                                  description: undefined,
                                });
                                setActiveTarget(null);
                              }}
                              className="w-6 h-6 rounded-lg glass-panel text-[var(--subtext)] hover:text-[var(--danger)] flex items-center justify-center cursor-pointer"
                            >
                              <span className="material-symbols-outlined !text-[13px]">
                                {t("icon_close", "close")}
                              </span>
                              <HoverTooltip
                                title={t("remove", "Remove")}
                                variant="danger"
                              />
                            </button>
                          )}
                        </div>
                        <VisualRichTextField
                          minRows={2}
                          value={section.description || ""}
                          onActiveControllerChange={handleRichControllerUpdate}
                          onChange={(nextMd) =>
                            handleUpdateSection(sIdx, {
                              description: nextMd,
                            })
                          }
                          placeholder={t(
                            "visual_editor_section_body_ph",
                            "Write section overview or paragraph content..."
                          )}
                          className="text-xs sm:text-[13px] text-[color-mix(in_srgb,var(--text)_88%,transparent)] leading-relaxed"
                        />
                      </div>
                    )}

                    {/* 2-Column Bento Cards Grid */}
                    {section.cards.length > 0 && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 items-start">
                        {section.cards.map((card, cIdx) => {
                          const cardKey = `sec-${sIdx}-card-${cIdx}`;
                          const cardIconKey = `${cardKey}-icon`;
                          const hasSubItems = Boolean(
                            card.subItems && card.subItems.length > 0
                          );
                          const spanFull = spanFullFlags[cIdx] ?? false;
                          const isCardCollapsed = Boolean(
                            collapsedKeys[cardKey]
                          );
                          const rawBodyValue = (card.paragraphs || []).join(
                            "\n\n"
                          );
                          const bodyValue =
                            card.title &&
                            rawBodyValue.trim().toLowerCase() ===
                              card.title.trim().toLowerCase()
                              ? ""
                              : rawBodyValue;
                          const showCardBody =
                            !hasSubItems ||
                            Boolean(bodyValue.trim()) ||
                            Boolean(visibleLeadBoxes[cardKey]);
                          const effectiveCardVariant = inferVariantFromTitle(
                            card.variant,
                            card.title
                          );
                          const cardDefaultGlyph = resolveVariantDefaultGlyph(
                            effectiveCardVariant
                          );
                          const subSpans =
                            card.subItems && card.subItems.length > 0
                              ? resolveOrderedSubItemSpans(card.subItems)
                              : [];

                          return (
                            <div
                              key={cardKey}
                              data-visual-target={cardKey}
                              onFocusCapture={(e) => {
                                e.stopPropagation();
                                setFocusedCoords({ sIdx, cIdx });
                              }}
                              onDragOver={(e) => {
                                if (
                                  dragItem?.kind === "card" &&
                                  (dragItem.sIdx !== sIdx ||
                                    dragItem.cIdx !== cIdx)
                                ) {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  setDragOverKey(cardKey);
                                }
                              }}
                              onDrop={(e) => {
                                if (dragItem?.kind === "card") {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  handleMoveCard(
                                    dragItem.sIdx,
                                    dragItem.cIdx,
                                    sIdx,
                                    cIdx
                                  );
                                  setDragItem(null);
                                  setDragOverKey(null);
                                }
                              }}
                              className={`glass-surface rounded-2xl p-3.5 sm:p-4 flex flex-col gap-3 relative group transition-all border border-[color-mix(in_srgb,var(--text)_10%,transparent)] focus-within:!border-[color-mix(in_srgb,var(--accent)_45%,transparent)] ${resolveVariantFrameClass(
                                effectiveCardVariant
                              )} ${spanFull ? "md:col-span-2" : ""} ${
                                dragOverKey === cardKey
                                  ? "ring-2 ring-[var(--accent)]"
                                  : ""
                              }`}
                            >
                              {/* Card Header Row */}
                              <div className="flex items-center justify-between gap-1.5">
                                <div className="flex items-center gap-1.5 flex-1 min-w-0">
                                  <div
                                    draggable
                                    onDragStart={(e) => {
                                      e.stopPropagation();
                                      setDragItem({ kind: "card", sIdx, cIdx });
                                    }}
                                    onDragEnd={() => {
                                      setDragItem(null);
                                      setDragOverKey(null);
                                    }}
                                    className="w-5 h-8 rounded-lg flex items-center justify-center text-[var(--subtext)] hover:text-[var(--text)] cursor-grab active:cursor-grabbing shrink-0"
                                  >
                                    <span className="material-symbols-outlined !text-[15px]">
                                      {t(
                                        "icon_drag_indicator",
                                        "drag_indicator"
                                      )}
                                    </span>
                                  </div>

                                  <div className="relative shrink-0">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setIconPickerFor(
                                          iconPickerFor === cardIconKey
                                            ? null
                                            : cardIconKey
                                        )
                                      }
                                      className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0 text-[var(--accent)] cursor-pointer transition-all"
                                    >
                                      <span className="material-symbols-outlined !text-[17px]">
                                        {card.icon
                                          ? t(`icon_${card.icon}`, card.icon)
                                          : cardDefaultGlyph ||
                                            t(
                                              "icon_add_reaction",
                                              "add_reaction"
                                            )}
                                      </span>
                                      <HoverTooltip
                                        title={t(
                                          "visual_editor_pick_icon",
                                          "Pick Icon"
                                        )}
                                      />
                                    </button>
                                    {iconPickerFor === cardIconKey && (
                                      <IconPicker
                                        onSelect={(icon) => {
                                          handleUpdateCard(sIdx, cIdx, {
                                            icon,
                                          });
                                          setIconPickerFor(null);
                                        }}
                                        onClose={() => setIconPickerFor(null)}
                                      />
                                    )}
                                  </div>

                                  <input
                                    type="text"
                                    value={stripHeadingMarkdown(card.title)}
                                    onChange={(e) =>
                                      handleUpdateCard(sIdx, cIdx, {
                                        title: e.target.value,
                                      })
                                    }
                                    placeholder={t(
                                      "visual_editor_card_title_ph",
                                      "Card Heading (Optional)..."
                                    )}
                                    className="flex-1 min-w-0 h-9 px-3 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_20%,transparent)] focus:border-[var(--accent)] text-xs sm:text-sm font-bold text-[var(--text)] outline-none transition-colors"
                                  />
                                </div>

                                <div
                                  className="relative flex items-center gap-1 shrink-0"
                                  data-visual-action-menu
                                >
                                  {/* 1-Col / 2-Col Width Toggle */}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleUpdateCard(sIdx, cIdx, {
                                        span: toggleSpanChoice(
                                          card.span,
                                          spanFull
                                        ),
                                      })
                                    }
                                    className={`hidden md:flex w-7 h-7 rounded-lg glass-surface border items-center justify-center cursor-pointer transition-all ${
                                      card.span && card.span !== "auto"
                                        ? "border-[color-mix(in_srgb,var(--accent)_45%,transparent)] text-[var(--accent)]"
                                        : "border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--subtext)] hover:text-[var(--text)]"
                                    }`}
                                  >
                                    <span className="material-symbols-outlined !text-[14px]">
                                      {spanFull
                                        ? t("icon_view_agenda", "view_agenda")
                                        : t("icon_grid_view", "grid_view")}
                                    </span>
                                    <HoverTooltip
                                      title={
                                        spanFull
                                          ? t(
                                              "visual_span_full_tip",
                                              "Full Width (Click for 2-Column)"
                                            )
                                          : t(
                                              "visual_span_half_tip",
                                              "2-Column Half Width (Click for Full Width)"
                                            )
                                      }
                                    />
                                  </button>

                                  {/* Collapse Card */}
                                  <button
                                    type="button"
                                    onClick={() => toggleCollapseKey(cardKey)}
                                    className="w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--subtext)] hover:text-[var(--text)] flex items-center justify-center cursor-pointer"
                                  >
                                    <span className="material-symbols-outlined !text-[15px]">
                                      {isCardCollapsed
                                        ? t("icon_expand_more", "expand_more")
                                        : t("icon_expand_less", "expand_less")}
                                    </span>
                                  </button>

                                  {/* Card Options Menu (`⋯`) */}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setOpenActionMenuKey(
                                        openActionMenuKey === cardKey
                                          ? null
                                          : cardKey
                                      )
                                    }
                                    className={`w-7 h-7 rounded-lg glass-surface border flex items-center justify-center cursor-pointer transition-all ${
                                      openActionMenuKey === cardKey
                                        ? "border-[var(--accent)] text-[var(--accent)]"
                                        : "border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--subtext)] hover:text-[var(--text)]"
                                    }`}
                                  >
                                    <span className="material-symbols-outlined !text-[15px]">
                                      {t("icon_more_horiz", "more_horiz")}
                                    </span>
                                    <HoverTooltip
                                      title={t("options", "Options")}
                                    />
                                  </button>

                                  {openActionMenuKey === cardKey && (
                                    <VisualActionMenuPortal
                                      widthClass="w-64"
                                      onClose={() => setOpenActionMenuKey(null)}
                                    >
                                      <div className="flex flex-col gap-1.5 pb-2 border-b border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
                                        <span className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] px-1">
                                          {t(
                                            "visual_block_style_label",
                                            "Card Tone / Callout"
                                          )}
                                        </span>
                                        {renderToneRow(
                                          effectiveCardVariant,
                                          (v) =>
                                            handleUpdateCard(sIdx, cIdx, {
                                              variant:
                                                v === "default" ? undefined : v,
                                            })
                                        )}
                                      </div>

                                      <button
                                        type="button"
                                        onClick={() => {
                                          handleUpdateCard(sIdx, cIdx, {
                                            span: toggleSpanChoice(
                                              card.span,
                                              spanFull
                                            ),
                                          });
                                          setOpenActionMenuKey(null);
                                        }}
                                        className="w-full h-8 px-2.5 rounded-xl hover:bg-[rgba(var(--text-rgb),0.07)] text-xs font-bold text-[var(--text)] flex items-center gap-2 cursor-pointer text-left"
                                      >
                                        <span className="material-symbols-outlined !text-[15px] text-[var(--accent)]">
                                          {spanFull
                                            ? t("icon_grid_view", "grid_view")
                                            : t(
                                                "icon_view_agenda",
                                                "view_agenda"
                                              )}
                                        </span>
                                        <span>
                                          {spanFull
                                            ? t(
                                                "visual_switch_to_half",
                                                "Switch to 2-Column Width"
                                              )
                                            : t(
                                                "visual_switch_to_full",
                                                "Switch to Full Width"
                                              )}
                                        </span>
                                      </button>

                                      {!showCardBody && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setVisibleLeadBoxes((prev) => ({
                                              ...prev,
                                              [cardKey]: true,
                                            }));
                                            setOpenActionMenuKey(null);
                                          }}
                                          className="w-full h-8 px-2.5 rounded-xl hover:bg-[rgba(var(--text-rgb),0.07)] text-xs font-bold text-[var(--text)] flex items-center gap-2 cursor-pointer text-left"
                                        >
                                          <span className="material-symbols-outlined !text-[15px] text-[var(--accent)]">
                                            {t("icon_notes", "notes")}
                                          </span>
                                          <span>
                                            {t(
                                              "visual_add_lead_text",
                                              "Add Lead Paragraph"
                                            )}
                                          </span>
                                        </button>
                                      )}

                                      {!card.steps && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            handleUpdateCard(sIdx, cIdx, {
                                              steps: [""],
                                            });
                                            setOpenActionMenuKey(null);
                                          }}
                                          className="w-full h-8 px-2.5 rounded-xl hover:bg-[rgba(var(--text-rgb),0.07)] text-xs font-bold text-[var(--text)] flex items-center gap-2 cursor-pointer text-left"
                                        >
                                          <span className="material-symbols-outlined !text-[15px] text-[var(--accent)]">
                                            {t(
                                              "icon_format_list_numbered",
                                              "format_list_numbered"
                                            )}
                                          </span>
                                          <span>
                                            {t(
                                              "visual_editor_steps_label",
                                              "Steps / Checklist"
                                            )}
                                          </span>
                                        </button>
                                      )}

                                      {Boolean(
                                        card.subItems &&
                                          card.subItems.some(
                                            (s) =>
                                              !s.title?.trim() &&
                                              Boolean(s.body?.trim()) &&
                                              (!s.subItems ||
                                                s.subItems.length === 0)
                                          )
                                      ) && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            const existingSteps = (
                                              card.steps || []
                                            ).filter((st) => st.trim());
                                            const promotedSteps: string[] = [];
                                            const remainingSubs: ParsedReleaseSubItem[] =
                                              [];
                                            for (const s of card.subItems || []) {
                                              if (
                                                !s.title?.trim() &&
                                                Boolean(s.body?.trim()) &&
                                                (!s.subItems ||
                                                  s.subItems.length === 0) &&
                                                !s.codeBlock?.trim()
                                              ) {
                                                promotedSteps.push(
                                                  s.body.trim()
                                                );
                                              } else {
                                                remainingSubs.push(s);
                                              }
                                            }
                                            handleUpdateCard(sIdx, cIdx, {
                                              steps: [
                                                ...existingSteps,
                                                ...promotedSteps,
                                              ],
                                              subItems:
                                                remainingSubs.length > 0
                                                  ? remainingSubs
                                                  : undefined,
                                            });
                                            setOpenActionMenuKey(null);
                                          }}
                                          className="w-full h-8 px-2.5 rounded-xl hover:bg-[rgba(var(--text-rgb),0.07)] text-xs font-bold text-[var(--text)] flex items-center gap-2 cursor-pointer text-left"
                                        >
                                          <span className="material-symbols-outlined !text-[15px] text-[var(--accent)]">
                                            {t(
                                              "icon_checklist",
                                              "checklist"
                                            )}
                                          </span>
                                          <span>
                                            {t(
                                              "visual_merge_untitled_to_steps",
                                              "Fold Untitled Items into Checklist"
                                            )}
                                          </span>
                                        </button>
                                      )}

                                      {!visibleCodeEditors[cardKey] &&
                                        !card.codeBlock?.trim() && (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setVisibleCodeEditors((prev) => ({
                                                ...prev,
                                                [cardKey]: true,
                                              }));
                                              setOpenActionMenuKey(null);
                                            }}
                                            className="w-full h-8 px-2.5 rounded-xl hover:bg-[rgba(var(--text-rgb),0.07)] text-xs font-bold text-[var(--text)] flex items-center gap-2 cursor-pointer text-left"
                                          >
                                            <span className="material-symbols-outlined !text-[15px] text-[var(--accent)]">
                                              {t("icon_terminal", "terminal")}
                                            </span>
                                            <span>
                                              {t("code_block", "Code Block")}
                                            </span>
                                          </button>
                                        )}

                                      <button
                                        type="button"
                                        onClick={() =>
                                          handlePromoteCardToSection(sIdx, cIdx)
                                        }
                                        className="w-full h-8 px-2.5 rounded-xl hover:bg-[rgba(var(--text-rgb),0.07)] text-xs font-bold text-[var(--text)] flex items-center gap-2 cursor-pointer text-left"
                                      >
                                        <span className="material-symbols-outlined !text-[15px] text-[var(--accent)]">
                                          {t(
                                            "icon_format_indent_decrease",
                                            "format_indent_decrease"
                                          )}
                                        </span>
                                        <span>
                                          {t(
                                            "visual_promote_to_section",
                                            "Promote to Section Heading"
                                          )}
                                        </span>
                                      </button>

                                      {cIdx > 0 && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleDemoteCardIntoPrevious(
                                              sIdx,
                                              cIdx
                                            )
                                          }
                                          className="w-full h-8 px-2.5 rounded-xl hover:bg-[rgba(var(--text-rgb),0.07)] text-xs font-bold text-[var(--text)] flex items-center gap-2 cursor-pointer text-left"
                                        >
                                          <span className="material-symbols-outlined !text-[15px] text-[var(--accent)]">
                                            {t(
                                              "icon_format_indent_increase",
                                              "format_indent_increase"
                                            )}
                                          </span>
                                          <span>
                                            {t(
                                              "visual_demote_into_card",
                                              "Nest Inside Card Above"
                                            )}
                                          </span>
                                        </button>
                                      )}

                                      <button
                                        type="button"
                                        onClick={() => {
                                          handleInsertCardAt(sIdx, cIdx + 1);
                                          setOpenActionMenuKey(null);
                                        }}
                                        className="w-full h-8 px-2.5 rounded-xl hover:bg-[rgba(var(--text-rgb),0.07)] text-xs font-bold text-[var(--text)] flex items-center gap-2 cursor-pointer text-left"
                                      >
                                        <span className="material-symbols-outlined !text-[15px] text-[var(--accent)]">
                                          {t("icon_add_box", "add_box")}
                                        </span>
                                        <span>
                                          {t(
                                            "visual_insert_card_below",
                                            "Insert Card Below"
                                          )}
                                        </span>
                                      </button>

                                      <button
                                        type="button"
                                        onClick={() => {
                                          handleDuplicateCard(sIdx, cIdx);
                                          setOpenActionMenuKey(null);
                                        }}
                                        className="w-full h-8 px-2.5 rounded-xl hover:bg-[rgba(var(--text-rgb),0.07)] text-xs font-bold text-[var(--text)] flex items-center gap-2 cursor-pointer text-left"
                                      >
                                        <span className="material-symbols-outlined !text-[15px] text-[var(--accent)]">
                                          {t(
                                            "icon_content_copy",
                                            "content_copy"
                                          )}
                                        </span>
                                        <span>
                                          {t("duplicate", "Duplicate")}
                                        </span>
                                      </button>

                                      <div className="flex items-center gap-1.5 pt-1 border-t border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
                                        <button
                                          type="button"
                                          disabled={cIdx === 0}
                                          onClick={() => {
                                            handleMoveCard(
                                              sIdx,
                                              cIdx,
                                              sIdx,
                                              cIdx - 1
                                            );
                                            setOpenActionMenuKey(null);
                                          }}
                                          className="flex-1 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[10px] font-black uppercase tracking-wider text-[var(--text)] disabled:opacity-30 flex items-center justify-center gap-1 cursor-pointer"
                                        >
                                          <span className="material-symbols-outlined !text-[13px]">
                                            {t(
                                              "icon_arrow_upward",
                                              "arrow_upward"
                                            )}
                                          </span>
                                          <span>{t("move_up", "Move Up")}</span>
                                        </button>
                                        <button
                                          type="button"
                                          disabled={
                                            cIdx === section.cards.length - 1
                                          }
                                          onClick={() => {
                                            handleMoveCard(
                                              sIdx,
                                              cIdx,
                                              sIdx,
                                              cIdx + 1
                                            );
                                            setOpenActionMenuKey(null);
                                          }}
                                          className="flex-1 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[10px] font-black uppercase tracking-wider text-[var(--text)] disabled:opacity-30 flex items-center justify-center gap-1 cursor-pointer"
                                        >
                                          <span className="material-symbols-outlined !text-[13px]">
                                            {t(
                                              "icon_arrow_downward",
                                              "arrow_downward"
                                            )}
                                          </span>
                                          <span>
                                            {t("move_down", "Move Down")}
                                          </span>
                                        </button>
                                      </div>

                                      {card.icon && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            handleUpdateCard(sIdx, cIdx, {
                                              icon: undefined,
                                            });
                                            setOpenActionMenuKey(null);
                                          }}
                                          className="w-full h-7 px-2.5 rounded-lg hover:bg-[rgba(var(--text-rgb),0.07)] text-[11px] font-bold text-[var(--subtext)] hover:text-[var(--danger)] flex items-center gap-2 cursor-pointer text-left"
                                        >
                                          <span className="material-symbols-outlined !text-[14px]">
                                            {t("icon_close", "close")}
                                          </span>
                                          <span>
                                            {t(
                                              "visual_editor_clear_icon",
                                              "Clear Icon"
                                            )}
                                          </span>
                                        </button>
                                      )}
                                    </VisualActionMenuPortal>
                                  )}

                                  {/* Delete Card */}
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteCard(sIdx, cIdx)}
                                    className={`h-7 rounded-lg glass-surface border flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                                      confirmDeleteCardKey === `${sIdx}-${cIdx}`
                                        ? "px-2.5 sa-glass-pill-danger !text-[var(--text)]"
                                        : "w-7 sa-glass-pill-hover border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--subtext)] hover:text-[var(--danger)]"
                                    }`}
                                  >
                                    <span
                                      className={`material-symbols-outlined !text-[14px] ${
                                        confirmDeleteCardKey ===
                                        `${sIdx}-${cIdx}`
                                          ? "text-[var(--danger)]"
                                          : ""
                                      }`}
                                    >
                                      {confirmDeleteCardKey ===
                                      `${sIdx}-${cIdx}`
                                        ? t(
                                            "icon_delete_forever",
                                            "delete_forever"
                                          )
                                        : t("icon_delete", "delete")}
                                    </span>
                                    {confirmDeleteCardKey ===
                                      `${sIdx}-${cIdx}` && (
                                      <span className="text-[10px] font-black uppercase tracking-wider text-[var(--text)] whitespace-nowrap">
                                        {t(
                                          "btn_confirm_delete",
                                          "Confirm {Delete}"
                                        )}
                                      </span>
                                    )}
                                  </button>
                                </div>
                              </div>

                              {!isCardCollapsed && (
                                <>
                                  {/* Card Main Body (True Inline WYSIWYG!) */}
                                  {showCardBody && (
                                    <div className="rounded-2xl p-3.5 glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] focus-within:!border-[color-mix(in_srgb,var(--accent)_45%,transparent)] transition-colors">
                                      <VisualRichTextField
                                        minRows={hasSubItems ? 2 : 3}
                                        value={bodyValue}
                                        onActiveControllerChange={
                                          handleRichControllerUpdate
                                        }
                                        onChange={(rawVal) => {
                                          const nextParas = rawVal
                                            ? rawVal.split(/\n{2,}/)
                                            : [];
                                          handleUpdateCard(sIdx, cIdx, {
                                            paragraphs: nextParas,
                                          });
                                        }}
                                        placeholder={t(
                                          "visual_editor_card_body_ph",
                                          "Write card content..."
                                        )}
                                        className="text-xs sm:text-[13px] text-[color-mix(in_srgb,var(--text)_88%,transparent)] leading-relaxed"
                                      />
                                    </div>
                                  )}

                                  {renderStepsEditor(
                                    card.steps,
                                    (nextSteps) =>
                                      handleUpdateCard(sIdx, cIdx, {
                                        steps: nextSteps,
                                      }),
                                    cardKey
                                  )}

                                  {renderCodeEditor(
                                    card.codeBlock,
                                    Boolean(visibleCodeEditors[cardKey]),
                                    (nextCode) =>
                                      handleUpdateCard(sIdx, cIdx, {
                                        codeBlock: nextCode,
                                      }),
                                    () =>
                                      setVisibleCodeEditors((prev) => ({
                                        ...prev,
                                        [cardKey]: false,
                                      }))
                                  )}

                                  {/* LEVEL-3 SUB-BLOCKS & SUB-GROUPS */}
                                  {card.subItems && card.subItems.length > 0 && (
                                    <div
                                      className={`grid gap-3 items-start ${
                                        spanFull && card.subItems.length > 1
                                          ? "grid-cols-1 md:grid-cols-2"
                                          : "grid-cols-1"
                                      }`}
                                    >
                                      {card.subItems.map((sub, subIdx) => {
                                        const subTargetKey = `${cardKey}-sub-${subIdx}`;
                                        const subIconKey = `${subTargetKey}-icon`;
                                        const subMenuKey = `${subTargetKey}-menu`;
                                        const subSpanFull = spanFull
                                          ? (subSpans[subIdx] ?? false)
                                          : false;
                                        const hasNestedChildren = Boolean(
                                          sub.subItems &&
                                            sub.subItems.length > 0
                                        );
                                        const showSubBody =
                                          !hasNestedChildren ||
                                          Boolean(sub.body?.trim()) ||
                                          Boolean(
                                            visibleLeadBoxes[subTargetKey]
                                          );
                                        const effectiveSubVariant =
                                          inferVariantFromTitle(
                                            sub.variant,
                                            sub.title
                                          );
                                        const subDefaultGlyph =
                                          resolveVariantDefaultGlyph(
                                            effectiveSubVariant
                                          );
                                        const nestedChildSpans =
                                          hasNestedChildren
                                            ? resolveOrderedSubItemSpans(
                                                sub.subItems!
                                              )
                                            : [];

                                        return (
                                          <div
                                            key={subTargetKey}
                                            data-visual-target={subTargetKey}
                                            onDragOver={(e) => {
                                              if (
                                                dragItem?.kind === "sub" &&
                                                dragItem.sIdx === sIdx &&
                                                dragItem.cIdx === cIdx &&
                                                dragItem.subIdx !== subIdx
                                              ) {
                                                e.preventDefault();
                                                e.stopPropagation();
                                                setDragOverKey(subTargetKey);
                                              }
                                            }}
                                            onDrop={(e) => {
                                              if (
                                                dragItem?.kind === "sub" &&
                                                dragItem.sIdx === sIdx &&
                                                dragItem.cIdx === cIdx
                                              ) {
                                                e.preventDefault();
                                                e.stopPropagation();
                                                handleMoveSubItem(
                                                  sIdx,
                                                  cIdx,
                                                  dragItem.subIdx,
                                                  subIdx
                                                );
                                                setDragItem(null);
                                                setDragOverKey(null);
                                              }
                                            }}
                                            className={`flex flex-col gap-2.5 relative transition-all min-w-0 ${
                                              hasNestedChildren
                                                ? `${
                                                    subIdx > 0
                                                      ? "pt-3.5 mt-1 border-t border-[color-mix(in_srgb,var(--text)_10%,transparent)]"
                                                      : "pt-1"
                                                  }`
                                                : `rounded-2xl p-3.5 glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus-within:!border-[color-mix(in_srgb,var(--accent)_50%,transparent)] ${resolveVariantFrameClass(
                                                    effectiveSubVariant
                                                  )}`
                                            } ${
                                              subSpanFull ? "md:col-span-2" : ""
                                            } ${
                                              dragOverKey === subTargetKey
                                                ? "ring-2 ring-[var(--accent)] rounded-2xl"
                                                : ""
                                            }`}
                                          >
                                            {/* SINGLE CLEAN SUB-BLOCK HEADER ROW (Icon + Spacious Heading + Compact Actions) */}
                                            <div className="flex items-center justify-between gap-1.5">
                                              <div className="flex items-center gap-1.5 flex-1 min-w-0">
                                                <div
                                                  draggable={
                                                    (card.subItems?.length ||
                                                      0) > 1
                                                  }
                                                  onDragStart={(e) => {
                                                    e.stopPropagation();
                                                    setDragItem({
                                                      kind: "sub",
                                                      sIdx,
                                                      cIdx,
                                                      subIdx,
                                                    });
                                                  }}
                                                  onDragEnd={() => {
                                                    setDragItem(null);
                                                    setDragOverKey(null);
                                                  }}
                                                  className="w-4 h-7 rounded flex items-center justify-center text-[var(--subtext)] hover:text-[var(--text)] cursor-grab active:cursor-grabbing shrink-0"
                                                >
                                                  <span className="material-symbols-outlined !text-[14px]">
                                                    {t(
                                                      "icon_drag_indicator",
                                                      "drag_indicator"
                                                    )}
                                                  </span>
                                                </div>

                                                <div className="relative shrink-0">
                                                  <button
                                                    type="button"
                                                    onClick={() =>
                                                      setIconPickerFor(
                                                        iconPickerFor ===
                                                          subIconKey
                                                          ? null
                                                          : subIconKey
                                                      )
                                                    }
                                                    className="w-7 h-7 rounded-lg glass-panel border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-center text-[var(--accent)] cursor-pointer"
                                                  >
                                                    <span className="material-symbols-outlined !text-[14px]">
                                                      {sub.icon
                                                        ? t(
                                                            `icon_${sub.icon}`,
                                                            sub.icon
                                                          )
                                                        : subDefaultGlyph ||
                                                          t(
                                                            "icon_add_reaction",
                                                            "add_reaction"
                                                          )}
                                                    </span>
                                                  </button>
                                                  {iconPickerFor ===
                                                    subIconKey && (
                                                    <IconPicker
                                                      onSelect={(icon) => {
                                                        handleUpdateSubItem(
                                                          sIdx,
                                                          cIdx,
                                                          subIdx,
                                                          { icon }
                                                        );
                                                        setIconPickerFor(null);
                                                      }}
                                                      onClose={() =>
                                                        setIconPickerFor(null)
                                                      }
                                                    />
                                                  )}
                                                </div>

                                                <input
                                                  type="text"
                                                  value={stripHeadingMarkdown(
                                                    sub.title
                                                  )}
                                                  onChange={(e) =>
                                                    handleUpdateSubItem(
                                                      sIdx,
                                                      cIdx,
                                                      subIdx,
                                                      { title: e.target.value }
                                                    )
                                                  }
                                                  placeholder={t(
                                                    "visual_editor_sub_title_ph",
                                                    "Sub-heading (optional)..."
                                                  )}
                                                  className={`flex-1 min-w-0 h-8 px-2.5 rounded-xl glass-panel border border-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_20%,transparent)] focus:border-[var(--accent)] text-xs font-bold text-[var(--text)] outline-none transition-colors ${
                                                    hasNestedChildren
                                                      ? "sm:text-[13.5px] font-black"
                                                      : ""
                                                  }`}
                                                />
                                              </div>

                                              {/* Compact Sub-Block Controls: Width Toggle + `⋯` Menu + `×` */}
                                              <div
                                                className="relative flex items-center gap-1 shrink-0"
                                                data-visual-action-menu
                                              >
                                                {spanFull &&
                                                  (card.subItems?.length || 0) >
                                                    1 &&
                                                  !hasNestedChildren && (
                                                    <button
                                                      type="button"
                                                      onClick={() =>
                                                        handleUpdateSubItem(
                                                          sIdx,
                                                          cIdx,
                                                          subIdx,
                                                          {
                                                            span: toggleSpanChoice(
                                                              sub.span,
                                                              subSpanFull
                                                            ),
                                                          }
                                                        )
                                                      }
                                                      className={`hidden md:flex w-6 h-6 rounded-lg glass-panel items-center justify-center cursor-pointer ${
                                                        sub.span &&
                                                        sub.span !== "auto"
                                                          ? "text-[var(--accent)]"
                                                          : "text-[var(--subtext)] hover:text-[var(--text)]"
                                                      }`}
                                                    >
                                                      <span className="material-symbols-outlined !text-[13px]">
                                                        {subSpanFull
                                                          ? t(
                                                              "icon_view_agenda",
                                                              "view_agenda"
                                                            )
                                                          : t(
                                                              "icon_grid_view",
                                                              "grid_view"
                                                            )}
                                                      </span>
                                                    </button>
                                                  )}

                                                <button
                                                  type="button"
                                                  onClick={() =>
                                                    setOpenActionMenuKey(
                                                      openActionMenuKey ===
                                                        subMenuKey
                                                        ? null
                                                        : subMenuKey
                                                    )
                                                  }
                                                  className={`w-6 h-6 rounded-lg glass-panel flex items-center justify-center cursor-pointer ${
                                                    openActionMenuKey ===
                                                    subMenuKey
                                                      ? "text-[var(--accent)]"
                                                      : "text-[var(--subtext)] hover:text-[var(--text)]"
                                                  }`}
                                                >
                                                  <span className="material-symbols-outlined !text-[14px]">
                                                    {t(
                                                      "icon_more_horiz",
                                                      "more_horiz"
                                                    )}
                                                  </span>
                                                </button>

                                                {openActionMenuKey ===
                                                  subMenuKey && (
                                                  <VisualActionMenuPortal
                                                    widthClass="w-60"
                                                    onClose={() =>
                                                      setOpenActionMenuKey(null)
                                                    }
                                                  >
                                                    <div className="flex flex-col gap-1.5 pb-2 border-b border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
                                                      <span className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] px-1">
                                                        {t(
                                                          "visual_block_style_label",
                                                          "Card Tone / Callout"
                                                        )}
                                                      </span>
                                                      {renderToneRow(
                                                        effectiveSubVariant,
                                                        (v) => {
                                                          handleUpdateSubItem(
                                                            sIdx,
                                                            cIdx,
                                                            subIdx,
                                                            {
                                                              variant:
                                                                v === "default"
                                                                  ? undefined
                                                                  : v,
                                                            }
                                                          );
                                                          setOpenActionMenuKey(
                                                            null
                                                          );
                                                        }
                                                      )}
                                                    </div>

                                                    <button
                                                      type="button"
                                                      onClick={() => {
                                                        handleAddNestedChild(
                                                          sIdx,
                                                          cIdx,
                                                          subIdx
                                                        );
                                                        setOpenActionMenuKey(
                                                          null
                                                        );
                                                      }}
                                                      className="w-full h-8 px-2.5 rounded-xl hover:bg-[rgba(var(--text-rgb),0.07)] text-xs font-bold text-[var(--text)] flex items-center gap-2 cursor-pointer text-left"
                                                    >
                                                      <span className="material-symbols-outlined !text-[15px] text-[var(--accent)]">
                                                        {t(
                                                          "icon_subdirectory_arrow_right",
                                                          "subdirectory_arrow_right"
                                                        )}
                                                      </span>
                                                      <span>
                                                        {t(
                                                          "visual_add_nested_item",
                                                          "Add Nested Card"
                                                        )}
                                                      </span>
                                                    </button>

                                                    {!showSubBody && (
                                                      <button
                                                        type="button"
                                                        onClick={() => {
                                                          setVisibleLeadBoxes(
                                                            (prev) => ({
                                                              ...prev,
                                                              [subTargetKey]: true,
                                                            })
                                                          );
                                                          setOpenActionMenuKey(
                                                            null
                                                          );
                                                        }}
                                                        className="w-full h-8 px-2.5 rounded-xl hover:bg-[rgba(var(--text-rgb),0.07)] text-xs font-bold text-[var(--text)] flex items-center gap-2 cursor-pointer text-left"
                                                      >
                                                        <span className="material-symbols-outlined !text-[15px] text-[var(--accent)]">
                                                          {t(
                                                            "icon_notes",
                                                            "notes"
                                                          )}
                                                        </span>
                                                        <span>
                                                          {t(
                                                            "visual_add_lead_text",
                                                            "Add Lead Paragraph"
                                                          )}
                                                        </span>
                                                      </button>
                                                    )}

                                                    {!sub.steps && (
                                                      <button
                                                        type="button"
                                                        onClick={() => {
                                                          handleUpdateSubItem(
                                                            sIdx,
                                                            cIdx,
                                                            subIdx,
                                                            { steps: [""] }
                                                          );
                                                          setOpenActionMenuKey(
                                                            null
                                                          );
                                                        }}
                                                        className="w-full h-8 px-2.5 rounded-xl hover:bg-[rgba(var(--text-rgb),0.07)] text-xs font-bold text-[var(--text)] flex items-center gap-2 cursor-pointer text-left"
                                                      >
                                                        <span className="material-symbols-outlined !text-[15px] text-[var(--accent)]">
                                                          {t(
                                                            "icon_format_list_numbered",
                                                            "format_list_numbered"
                                                          )}
                                                        </span>
                                                        <span>
                                                          {t(
                                                            "visual_editor_steps_label",
                                                            "Steps / Checklist"
                                                          )}
                                                        </span>
                                                      </button>
                                                    )}

                                                    {!visibleCodeEditors[
                                                      subTargetKey
                                                    ] &&
                                                      !sub.codeBlock?.trim() && (
                                                        <button
                                                          type="button"
                                                          onClick={() => {
                                                            setVisibleCodeEditors(
                                                              (prev) => ({
                                                                ...prev,
                                                                [subTargetKey]: true,
                                                              })
                                                            );
                                                            setOpenActionMenuKey(
                                                              null
                                                            );
                                                          }}
                                                          className="w-full h-8 px-2.5 rounded-xl hover:bg-[rgba(var(--text-rgb),0.07)] text-xs font-bold text-[var(--text)] flex items-center gap-2 cursor-pointer text-left"
                                                        >
                                                          <span className="material-symbols-outlined !text-[15px] text-[var(--accent)]">
                                                            {t(
                                                              "icon_terminal",
                                                              "terminal"
                                                            )}
                                                          </span>
                                                          <span>
                                                            {t(
                                                              "code_block",
                                                              "Code Block"
                                                            )}
                                                          </span>
                                                        </button>
                                                      )}

                                                    <button
                                                      type="button"
                                                      onClick={() =>
                                                        handlePromoteSubToCard(
                                                          sIdx,
                                                          cIdx,
                                                          subIdx
                                                        )
                                                      }
                                                      className="w-full h-8 px-2.5 rounded-xl hover:bg-[rgba(var(--text-rgb),0.07)] text-xs font-bold text-[var(--text)] flex items-center gap-2 cursor-pointer text-left"
                                                    >
                                                      <span className="material-symbols-outlined !text-[15px] text-[var(--accent)]">
                                                        {t(
                                                          "icon_format_indent_decrease",
                                                          "format_indent_decrease"
                                                        )}
                                                      </span>
                                                      <span>
                                                        {t(
                                                          "visual_promote_to_card",
                                                          "Promote to Standalone Card"
                                                        )}
                                                      </span>
                                                    </button>

                                                    {subIdx > 0 && (
                                                      <button
                                                        type="button"
                                                        onClick={() =>
                                                          handleDemoteSubIntoPrevious(
                                                            sIdx,
                                                            cIdx,
                                                            subIdx
                                                          )
                                                        }
                                                        className="w-full h-8 px-2.5 rounded-xl hover:bg-[rgba(var(--text-rgb),0.07)] text-xs font-bold text-[var(--text)] flex items-center gap-2 cursor-pointer text-left"
                                                      >
                                                        <span className="material-symbols-outlined !text-[15px] text-[var(--accent)]">
                                                          {t(
                                                            "icon_format_indent_increase",
                                                            "format_indent_increase"
                                                          )}
                                                        </span>
                                                        <span>
                                                          {t(
                                                            "visual_demote_into_sub",
                                                            "Nest Inside Sub-Block Above"
                                                          )}
                                                        </span>
                                                      </button>
                                                    )}

                                                    <div className="flex items-center gap-1.5 pt-1 border-t border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
                                                      <button
                                                        type="button"
                                                        disabled={subIdx === 0}
                                                        onClick={() => {
                                                          handleMoveSubItem(
                                                            sIdx,
                                                            cIdx,
                                                            subIdx,
                                                            subIdx - 1
                                                          );
                                                          setOpenActionMenuKey(
                                                            null
                                                          );
                                                        }}
                                                        className="flex-1 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[10px] font-black uppercase tracking-wider text-[var(--text)] disabled:opacity-30 flex items-center justify-center gap-1 cursor-pointer"
                                                      >
                                                        <span className="material-symbols-outlined !text-[13px]">
                                                          {t(
                                                            "icon_arrow_upward",
                                                            "arrow_upward"
                                                          )}
                                                        </span>
                                                        <span>
                                                          {t(
                                                            "move_up",
                                                            "Move Up"
                                                          )}
                                                        </span>
                                                      </button>
                                                      <button
                                                        type="button"
                                                        disabled={
                                                          subIdx ===
                                                          (card.subItems
                                                            ?.length || 1) -
                                                            1
                                                        }
                                                        onClick={() => {
                                                          handleMoveSubItem(
                                                            sIdx,
                                                            cIdx,
                                                            subIdx,
                                                            subIdx + 1
                                                          );
                                                          setOpenActionMenuKey(
                                                            null
                                                          );
                                                        }}
                                                        className="flex-1 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[10px] font-black uppercase tracking-wider text-[var(--text)] disabled:opacity-30 flex items-center justify-center gap-1 cursor-pointer"
                                                      >
                                                        <span className="material-symbols-outlined !text-[13px]">
                                                          {t(
                                                            "icon_arrow_downward",
                                                            "arrow_downward"
                                                          )}
                                                        </span>
                                                        <span>
                                                          {t(
                                                            "move_down",
                                                            "Move Down"
                                                          )}
                                                        </span>
                                                      </button>
                                                    </div>
                                                  </VisualActionMenuPortal>
                                                )}

                                                <button
                                                  type="button"
                                                  onClick={() => {
                                                    const nextSubs = (
                                                      card.subItems || []
                                                    ).filter(
                                                      (_, idx) => idx !== subIdx
                                                    );
                                                    handleUpdateCard(
                                                      sIdx,
                                                      cIdx,
                                                      {
                                                        subItems:
                                                          nextSubs.length > 0
                                                            ? nextSubs
                                                            : undefined,
                                                      }
                                                    );
                                                  }}
                                                  className="w-6 h-6 rounded-lg glass-panel text-[var(--subtext)] hover:text-[var(--danger)] flex items-center justify-center cursor-pointer"
                                                >
                                                  <span className="material-symbols-outlined !text-[13px]">
                                                    {t("icon_close", "close")}
                                                  </span>
                                                </button>
                                              </div>
                                            </div>

                                            {/* Sub-Block Body (Automatically hidden when empty on a grouping header!) */}
                                            {showSubBody && (
                                              <div
                                                className={
                                                  hasNestedChildren
                                                    ? "rounded-xl px-3 py-2 glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)]"
                                                    : ""
                                                }
                                              >
                                                <VisualRichTextField
                                                  minRows={2}
                                                  value={sub.body}
                                                  onActiveControllerChange={
                                                    handleRichControllerUpdate
                                                  }
                                                  onChange={(nextMd) =>
                                                    handleUpdateSubItem(
                                                      sIdx,
                                                      cIdx,
                                                      subIdx,
                                                      { body: nextMd }
                                                    )
                                                  }
                                                  placeholder={t(
                                                    "visual_editor_sub_body_ph",
                                                    "Write block content..."
                                                  )}
                                                  className="text-xs sm:text-[13px] text-[color-mix(in_srgb,var(--text)_88%,transparent)] leading-relaxed"
                                                />
                                              </div>
                                            )}

                                            {renderStepsEditor(
                                              sub.steps,
                                              (nextSteps) =>
                                                handleUpdateSubItem(
                                                  sIdx,
                                                  cIdx,
                                                  subIdx,
                                                  { steps: nextSteps }
                                                ),
                                              subTargetKey
                                            )}

                                            {renderCodeEditor(
                                              sub.codeBlock,
                                              Boolean(
                                                visibleCodeEditors[subTargetKey]
                                              ),
                                              (nextCode) =>
                                                handleUpdateSubItem(
                                                  sIdx,
                                                  cIdx,
                                                  subIdx,
                                                  { codeBlock: nextCode }
                                                ),
                                              () =>
                                                setVisibleCodeEditors(
                                                  (prev) => ({
                                                    ...prev,
                                                    [subTargetKey]: false,
                                                  })
                                                )
                                            )}

                                            {/* LEVEL-4 NESTED BENTO MINI-CARDS (1:1 Match With Published Reader!) */}
                                            {hasNestedChildren && (
                                              <>
                                                <div
                                                  className={`grid grid-cols-1 ${
                                                    subSpanFull &&
                                                    sub.subItems!.length > 1
                                                      ? "md:grid-cols-2"
                                                      : ""
                                                  } gap-2.5 items-start`}
                                                >
                                                  {sub.subItems!.map(
                                                    (nested, nestedIdx) => {
                                                      const nestedKey = `${subTargetKey}-nested-${nestedIdx}`;
                                                      const nestedMenuKey = `${nestedKey}-menu`;
                                                      const nestedSpanFull =
                                                        subSpanFull
                                                          ? (nestedChildSpans[
                                                              nestedIdx
                                                            ] ?? false)
                                                          : false;
                                                      const effectiveNestedVariant =
                                                        inferVariantFromTitle(
                                                          nested.variant,
                                                          nested.title
                                                        );

                                                      return (
                                                        <div
                                                          key={nestedKey}
                                                          data-visual-target={
                                                            nestedKey
                                                          }
                                                          className={`rounded-2xl p-3.5 glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus-within:!border-[color-mix(in_srgb,var(--accent)_50%,transparent)] flex flex-col gap-2 relative min-w-0 ${resolveVariantFrameClass(
                                                            effectiveNestedVariant
                                                          )} ${
                                                            nestedSpanFull
                                                              ? "md:col-span-2"
                                                              : ""
                                                          }`}
                                                        >
                                                          {/* Uncluttered Single Header Row (Spacious Title + `⋯` + `×`) */}
                                                          <div className="flex items-center justify-between gap-1.5">
                                                            <input
                                                              type="text"
                                                              value={stripHeadingMarkdown(
                                                                nested.title
                                                              )}
                                                              onChange={(e) =>
                                                                handleUpdateNestedChild(
                                                                  sIdx,
                                                                  cIdx,
                                                                  subIdx,
                                                                  nestedIdx,
                                                                  {
                                                                    title:
                                                                      e.target
                                                                        .value,
                                                                  }
                                                                )
                                                              }
                                                              placeholder={t(
                                                                "visual_nested_title_ph",
                                                                "Card Heading (Optional)..."
                                                              )}
                                                              className="flex-1 min-w-0 h-8 px-2.5 rounded-xl glass-panel border border-[color-mix(in_srgb,var(--text)_10%,transparent)] focus:border-[var(--accent)] text-xs font-bold text-[var(--text)] outline-none"
                                                            />

                                                            <div
                                                              className="relative flex items-center gap-1 shrink-0"
                                                              data-visual-action-menu
                                                            >
                                                              <button
                                                                type="button"
                                                                onClick={() =>
                                                                  setOpenActionMenuKey(
                                                                    openActionMenuKey ===
                                                                      nestedMenuKey
                                                                      ? null
                                                                      : nestedMenuKey
                                                                  )
                                                                }
                                                                className={`w-6 h-6 rounded-lg glass-panel flex items-center justify-center cursor-pointer ${
                                                                  openActionMenuKey ===
                                                                  nestedMenuKey
                                                                    ? "text-[var(--accent)]"
                                                                    : "text-[var(--subtext)] hover:text-[var(--text)]"
                                                                }`}
                                                              >
                                                                <span className="material-symbols-outlined !text-[14px]">
                                                                  {t(
                                                                    "icon_more_horiz",
                                                                    "more_horiz"
                                                                  )}
                                                                </span>
                                                              </button>

                                                              {openActionMenuKey ===
                                                                nestedMenuKey && (
                                                                <VisualActionMenuPortal
                                                                  widthClass="w-56"
                                                                  onClose={() =>
                                                                    setOpenActionMenuKey(
                                                                      null
                                                                    )
                                                                  }
                                                                >
                                                                  <div className="flex flex-col gap-1.5 pb-2 border-b border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
                                                                    <span className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] px-1">
                                                                      {t(
                                                                        "visual_block_style_label",
                                                                        "Card Tone / Callout"
                                                                      )}
                                                                    </span>
                                                                    {renderToneRow(
                                                                      effectiveNestedVariant,
                                                                      (v) => {
                                                                        handleUpdateNestedChild(
                                                                          sIdx,
                                                                          cIdx,
                                                                          subIdx,
                                                                          nestedIdx,
                                                                          {
                                                                            variant:
                                                                              v ===
                                                                              "default"
                                                                                ? undefined
                                                                                : v,
                                                                          }
                                                                        );
                                                                        setOpenActionMenuKey(
                                                                          null
                                                                        );
                                                                      }
                                                                    )}
                                                                  </div>

                                                                  {subSpanFull &&
                                                                    sub.subItems!
                                                                      .length >
                                                                      1 && (
                                                                      <button
                                                                        type="button"
                                                                        onClick={() => {
                                                                          handleUpdateNestedChild(
                                                                            sIdx,
                                                                            cIdx,
                                                                            subIdx,
                                                                            nestedIdx,
                                                                            {
                                                                              span: toggleSpanChoice(
                                                                                nested.span,
                                                                                nestedSpanFull
                                                                              ),
                                                                            }
                                                                          );
                                                                          setOpenActionMenuKey(
                                                                            null
                                                                          );
                                                                        }}
                                                                        className="w-full h-8 px-2.5 rounded-xl hover:bg-[rgba(var(--text-rgb),0.07)] text-xs font-bold text-[var(--text)] flex items-center gap-2 cursor-pointer text-left"
                                                                      >
                                                                        <span className="material-symbols-outlined !text-[15px] text-[var(--accent)]">
                                                                          {nestedSpanFull
                                                                            ? t(
                                                                                "icon_grid_view",
                                                                                "grid_view"
                                                                              )
                                                                            : t(
                                                                                "icon_view_agenda",
                                                                                "view_agenda"
                                                                              )}
                                                                        </span>
                                                                        <span>
                                                                          {nestedSpanFull
                                                                            ? t(
                                                                                "visual_switch_to_half",
                                                                                "Switch to 2-Column Width"
                                                                              )
                                                                            : t(
                                                                                "visual_switch_to_full",
                                                                                "Switch to Full Width"
                                                                              )}
                                                                        </span>
                                                                      </button>
                                                                    )}

                                                                  <button
                                                                    type="button"
                                                                    onClick={() =>
                                                                      handlePromoteNestedToSub(
                                                                        sIdx,
                                                                        cIdx,
                                                                        subIdx,
                                                                        nestedIdx
                                                                      )
                                                                    }
                                                                    className="w-full h-8 px-2.5 rounded-xl hover:bg-[rgba(var(--text-rgb),0.07)] text-xs font-bold text-[var(--text)] flex items-center gap-2 cursor-pointer text-left"
                                                                  >
                                                                    <span className="material-symbols-outlined !text-[15px] text-[var(--accent)]">
                                                                      {t(
                                                                        "icon_format_indent_decrease",
                                                                        "format_indent_decrease"
                                                                      )}
                                                                    </span>
                                                                    <span>
                                                                      {t(
                                                                        "visual_promote_to_sub",
                                                                        "Promote to Sub-Block"
                                                                      )}
                                                                    </span>
                                                                  </button>

                                                                  <div className="flex items-center gap-1.5 pt-1 border-t border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
                                                                    <button
                                                                      type="button"
                                                                      disabled={
                                                                        nestedIdx ===
                                                                        0
                                                                      }
                                                                      onClick={() => {
                                                                        handleMoveNestedChild(
                                                                          sIdx,
                                                                          cIdx,
                                                                          subIdx,
                                                                          nestedIdx,
                                                                          -1
                                                                        );
                                                                        setOpenActionMenuKey(
                                                                          null
                                                                        );
                                                                      }}
                                                                      className="flex-1 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[10px] font-black uppercase tracking-wider text-[var(--text)] disabled:opacity-30 flex items-center justify-center gap-1 cursor-pointer"
                                                                    >
                                                                      <span className="material-symbols-outlined !text-[13px]">
                                                                        {t(
                                                                          "icon_arrow_upward",
                                                                          "arrow_upward"
                                                                        )}
                                                                      </span>
                                                                      <span>
                                                                        {t(
                                                                          "move_up",
                                                                          "Move Up"
                                                                        )}
                                                                      </span>
                                                                    </button>
                                                                    <button
                                                                      type="button"
                                                                      disabled={
                                                                        nestedIdx ===
                                                                        (sub
                                                                          .subItems
                                                                          ?.length ||
                                                                          1) -
                                                                          1
                                                                      }
                                                                      onClick={() => {
                                                                        handleMoveNestedChild(
                                                                          sIdx,
                                                                          cIdx,
                                                                          subIdx,
                                                                          nestedIdx,
                                                                          1
                                                                        );
                                                                        setOpenActionMenuKey(
                                                                          null
                                                                        );
                                                                      }}
                                                                      className="flex-1 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[10px] font-black uppercase tracking-wider text-[var(--text)] disabled:opacity-30 flex items-center justify-center gap-1 cursor-pointer"
                                                                    >
                                                                      <span className="material-symbols-outlined !text-[13px]">
                                                                        {t(
                                                                          "icon_arrow_downward",
                                                                          "arrow_downward"
                                                                        )}
                                                                      </span>
                                                                      <span>
                                                                        {t(
                                                                          "move_down",
                                                                          "Move Down"
                                                                        )}
                                                                      </span>
                                                                    </button>
                                                                  </div>
                                                                </VisualActionMenuPortal>
                                                              )}

                                                              <button
                                                                type="button"
                                                                onClick={() => {
                                                                  const nextNested =
                                                                    (
                                                                      sub.subItems ||
                                                                      []
                                                                    ).filter(
                                                                      (_, idx) =>
                                                                        idx !==
                                                                        nestedIdx
                                                                    );
                                                                  handleUpdateSubItem(
                                                                    sIdx,
                                                                    cIdx,
                                                                    subIdx,
                                                                    {
                                                                      subItems:
                                                                        nextNested.length >
                                                                        0
                                                                          ? nextNested
                                                                          : undefined,
                                                                    }
                                                                  );
                                                                }}
                                                                className="w-6 h-6 rounded-lg glass-panel text-[var(--subtext)] hover:text-[var(--danger)] flex items-center justify-center cursor-pointer"
                                                              >
                                                                <span className="material-symbols-outlined !text-[13px]">
                                                                  {t(
                                                                    "icon_close",
                                                                    "close"
                                                                  )}
                                                                </span>
                                                              </button>
                                                            </div>
                                                          </div>

                                                          {/* True Inline WYSIWYG Body */}
                                                          <VisualRichTextField
                                                            minRows={2}
                                                            value={nested.body}
                                                            onActiveControllerChange={
                                                              handleRichControllerUpdate
                                                            }
                                                            onChange={(
                                                              nextMd
                                                            ) =>
                                                              handleUpdateNestedChild(
                                                                sIdx,
                                                                cIdx,
                                                                subIdx,
                                                                nestedIdx,
                                                                { body: nextMd }
                                                              )
                                                            }
                                                            placeholder={t(
                                                              "visual_nested_body_ph",
                                                              "Write card content..."
                                                            )}
                                                            className="text-xs text-[color-mix(in_srgb,var(--text)_88%,transparent)] leading-relaxed"
                                                          />
                                                        </div>
                                                      );
                                                    }
                                                  )}
                                                </div>

                                                {/* Single clean `+ Add Nested Card` button for active Sub-Groups */}
                                                <div>
                                                  <button
                                                    type="button"
                                                    onClick={() =>
                                                      handleAddNestedChild(
                                                        sIdx,
                                                        cIdx,
                                                        subIdx
                                                      )
                                                    }
                                                    className="h-7 px-2.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:border-[color-mix(in_srgb,var(--accent)_40%,transparent)] text-[10px] font-black uppercase tracking-wider text-[var(--subtext)] hover:text-[var(--text)] inline-flex items-center gap-1 cursor-pointer transition-all"
                                                  >
                                                    <span className="material-symbols-outlined !text-[13px] text-[var(--accent)]">
                                                      {t("icon_add", "add")}
                                                    </span>
                                                    <span>
                                                      {t(
                                                        "visual_add_nested_item",
                                                        "Add Nested Card"
                                                      )}
                                                    </span>
                                                  </button>
                                                </div>
                                              </>
                                            )}
                                          </div>
                                        );
                                      })}
                                    </div>
                                  )}

                                  {/* Single Clean `+ Add Sub-Block` Action (Steps/Code/Lead live cleanly inside `⋯`!) */}
                                  <div className="pt-0.5">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleAddSubItem(sIdx, cIdx)
                                      }
                                      className="h-7 px-3 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] text-[var(--subtext)] hover:text-[var(--text)] text-[10px] font-black uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer transition-all"
                                    >
                                      <span className="material-symbols-outlined !text-[14px] text-[var(--accent)]">
                                        {t("icon_add", "add")}
                                      </span>
                                      <span>
                                        {t(
                                          "visual_editor_add_block",
                                          "Add Sub-Block"
                                        )}
                                      </span>
                                    </button>
                                  </div>
                                </>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Per-Section Inline Images */}
                    {section.images && section.images.length > 0 && (
                      <div className="flex flex-col gap-2.5 w-full">
                        {section.images.map((src, imgIdx) => (
                          <div
                            key={`sec-${sIdx}-img-${imgIdx}-${src}`}
                            className="glass-panel rounded-2xl overflow-hidden border border-[color-mix(in_srgb,var(--text)_12%,transparent)] relative group/img"
                          >
                            <img
                              src={src}
                              alt=""
                              className="w-full max-h-72 object-cover"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                handleRemoveSectionImage(sIdx, imgIdx)
                              }
                              className="absolute top-3 right-3 w-8 h-8 rounded-xl glass-panel border border-[color-mix(in_srgb,var(--text)_16%,transparent)] text-[var(--text)] hover:text-[var(--danger)] flex items-center justify-center cursor-pointer transition-all shadow-lg"
                            >
                              <span className="material-symbols-outlined !text-[16px]">
                                {t("icon_delete", "delete")}
                              </span>
                              <HoverTooltip
                                title={t("remove", "Remove")}
                                variant="danger"
                              />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Per-Section Quick Add Controls */}
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          handleInsertCardAt(sIdx, section.cards.length)
                        }
                        className="h-8 px-3.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] text-[var(--text)] text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer"
                      >
                        <span className="material-symbols-outlined !text-[15px] text-[var(--accent)]">
                          {t("icon_add_box", "add_box")}
                        </span>
                        <span>{t("visual_editor_add_card", "Add Card")}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleInsertSectionAt(sIdx + 1)}
                        className="h-8 px-3.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] text-[var(--text)] text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer"
                      >
                        <span className="material-symbols-outlined !text-[15px] text-[var(--accent)]">
                          {t("icon_post_add", "post_add")}
                        </span>
                        <span>
                          {t("visual_insert_section_below", "Section Below")}
                        </span>
                      </button>

                      {!hasLead && (
                        <button
                          type="button"
                          onClick={() => {
                            handleUpdateSection(sIdx, { description: "" });
                            scrollAndFocusTarget(leadKey, false);
                          }}
                          className="h-8 px-3.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] text-[var(--text)] text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer"
                        >
                          <span className="material-symbols-outlined !text-[15px] text-[var(--accent)]">
                            {t("icon_notes", "notes")}
                          </span>
                          <span>
                            {t(
                              "visual_section_intro_btn",
                              "Add Section Intro"
                            )}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
    </div>
  );
}
