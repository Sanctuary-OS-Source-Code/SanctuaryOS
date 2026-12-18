import React, { useEffect, useState, Suspense } from "react";
import { useLexicon } from "../LexiconContext";
import { createPortal } from "react-dom";
import { useStore } from "../store";
import { useTooltipStore } from "../store/tooltipStore";
import { spellChecker } from "../utils/SpellChecker";

const LazyIconPicker = React.lazy(() => import("./IconPicker"));

export interface SanctuaryContextMenuItem {
  id?: string;
  label: string;
  icon: string;
  iconColorClass?: string;
  variant?: "default" | "danger" | "success" | "warning" | "accent";
  danger?: boolean;
  badge?: string;
  disabled?: boolean;
  dividerBefore?: boolean;
  divider?: boolean;
  onClick?: () => void;
  submenu?: SanctuaryContextMenuItem[];
}

export interface SanctuaryContextMenuConfig {
  title: string;
  subtitle?: string;
  statusLabel?: string;
  statusColorClass?: string;
  icon?: string;
  iconColorClass?: string;
  items: SanctuaryContextMenuItem[];
}

let globalOpenCardMenu: ((x: number, y: number, config: SanctuaryContextMenuConfig) => void) | null = null;
let globalCloseCardMenu: (() => void) | null = null;

export function openSanctuaryContextMenu(
  e: {
    preventDefault?: () => void;
    stopPropagation?: () => void;
    clientX: number;
    clientY: number;
    currentTarget?: EventTarget | null;
    target?: EventTarget | null;
  },
  configOrItems: SanctuaryContextMenuConfig | SanctuaryContextMenuItem[]
) {
  if (e.preventDefault) e.preventDefault();
  if (e.stopPropagation) e.stopPropagation();
  try {
    useTooltipStore.getState().clearTooltip();
  } catch {}
  let config: SanctuaryContextMenuConfig;
  if (Array.isArray(configOrItems)) {
    let inferredTitle = "";
    let inferredSubtitle = "";
    let inferredIcon = "";
    const el = (e.currentTarget || e.target) as HTMLElement | null;
    const cardEl = el?.closest?.(".glass-panel") || el;
    if (cardEl && typeof cardEl.querySelector === "function") {
      const h3 = cardEl.querySelector("h3, h4");
      if (h3?.textContent) inferredTitle = h3.textContent.trim();
      const sub = h3?.parentElement?.querySelector("p");
      if (sub?.textContent) inferredSubtitle = sub.textContent.trim();
      const iconSpan = cardEl.querySelector(".material-symbols-outlined");
      if (iconSpan?.textContent) inferredIcon = iconSpan.textContent.trim();
    }
    config = {
      title: inferredTitle || configOrItems[0]?.label || "",
      subtitle: inferredSubtitle || undefined,
      icon: inferredIcon || configOrItems[0]?.icon,
      items: configOrItems,
    };
  } else {
    config = configOrItems;
  }
  if (globalOpenCardMenu && config.items && config.items.length > 0) {
    globalOpenCardMenu(e.clientX, e.clientY, config);
  }
}

export function closeSanctuaryContextMenu() {
  if (globalCloseCardMenu) {
    globalCloseCardMenu();
  }
}

type MisspelledTargetInfo =
  | {
      kind: "input";
      word: string;
      suggestions: string[];
      start: number;
      end: number;
    }
  | {
      kind: "range";
      word: string;
      suggestions: string[];
      range: Range;
    }
  | {
      kind: "monaco";
      word: string;
      suggestions: string[];
      monacoRange: {
        startLineNumber: number;
        endLineNumber: number;
        startColumn: number;
        endColumn: number;
      };
    };

const NON_SPELLCHECK_INPUT_TYPES = new Set([
  "password",
  "checkbox",
  "radio",
  "range",
  "color",
  "file",
  "date",
  "datetime-local",
  "month",
  "week",
  "time",
  "number",
  "hidden",
  "button",
  "submit",
  "reset",
  "image",
]);

function extractWordBoundsAtOffset(
  text: string,
  rawOffset: number
): { word: string; start: number; end: number } | null {
  if (!text) return null;
  const isWordChar = (ch: string | undefined) => Boolean(ch && /[a-zA-Z'’‘]/.test(ch));
  let idx = Math.max(0, Math.min(rawOffset, text.length));
  if (!isWordChar(text[idx]) && idx > 0 && isWordChar(text[idx - 1])) {
    idx = idx - 1;
  }
  if (!isWordChar(text[idx])) return null;

  let start = idx;
  let end = idx;
  while (start > 0 && isWordChar(text[start - 1])) start--;
  while (end < text.length && isWordChar(text[end])) end++;
  while (start < end && /['’‘]/.test(text[start])) start++;
  while (end > start && /['’‘]/.test(text[end - 1])) end--;

  if (end - start < 2) return null;
  return { word: text.slice(start, end), start, end };
}

function getCaretRangeAtClientPoint(clientX: number, clientY: number): Range | null {
  const docAny = document as any;
  if (typeof docAny.caretRangeFromPoint === "function") {
    try {
      return docAny.caretRangeFromPoint(clientX, clientY) as Range | null;
    } catch {
      return null;
    }
  }
  if (typeof docAny.caretPositionFromPoint === "function") {
    try {
      const pos = docAny.caretPositionFromPoint(clientX, clientY);
      if (pos?.offsetNode) {
        const r = document.createRange();
        r.setStart(pos.offsetNode, pos.offset || 0);
        r.collapse(true);
        return r;
      }
    } catch {
      return null;
    }
  }
  return null;
}

function resolveInputWordAtPoint(
  el: HTMLInputElement | HTMLTextAreaElement,
  clientX: number,
  clientY: number
): { word: string; start: number; end: number } | null {
  const val = el.value || "";
  if (!val.trim()) return null;

  if (el.tagName === "INPUT") {
    const inputType = String((el as HTMLInputElement).type || "text").toLowerCase();
    if (NON_SPELLCHECK_INPUT_TYPES.has(inputType)) return null;
  }

  // 1. If the user explicitly highlighted a single word in the control, prefer that selection
  const selStart = typeof el.selectionStart === "number" ? el.selectionStart : null;
  const selEnd = typeof el.selectionEnd === "number" ? el.selectionEnd : null;
  if (selStart !== null && selEnd !== null && selEnd > selStart && selEnd - selStart <= 48) {
    const rawSlice = val.slice(selStart, selEnd);
    const trimmed = rawSlice.trim();
    if (/^[a-zA-Z'’‘]{2,}$/.test(trimmed)) {
      const lead = rawSlice.indexOf(trimmed);
      const exactStart = selStart + lead;
      const exactEnd = exactStart + trimmed.length;
      const cleaned = extractWordBoundsAtOffset(val, exactStart);
      if (cleaned && cleaned.start >= exactStart && cleaned.end <= exactEnd) {
        return cleaned;
      }
    }
  }

  // 2. Hit-test exact character index at (clientX, clientY) using a temporary typography-matched mirror node
  const rect = el.getBoundingClientRect();
  if (
    rect.width > 0 &&
    rect.height > 0 &&
    clientX >= rect.left - 4 &&
    clientX <= rect.right + 4 &&
    clientY >= rect.top - 4 &&
    clientY <= rect.bottom + 4
  ) {
    const cs = window.getComputedStyle(el);
    const mirror = document.createElement("div");
    const inner = document.createElement("div");
    const textNode = document.createTextNode(val);

    mirror.style.position = "fixed";
    mirror.style.left = `${rect.left}px`;
    mirror.style.top = `${rect.top}px`;
    mirror.style.width = `${rect.width}px`;
    mirror.style.height = `${rect.height}px`;
    mirror.style.boxSizing = cs.boxSizing || "border-box";
    mirror.style.paddingTop = cs.paddingTop;
    mirror.style.paddingRight = cs.paddingRight;
    mirror.style.paddingBottom = cs.paddingBottom;
    mirror.style.paddingLeft = cs.paddingLeft;
    mirror.style.borderTopWidth = cs.borderTopWidth;
    mirror.style.borderRightWidth = cs.borderRightWidth;
    mirror.style.borderBottomWidth = cs.borderBottomWidth;
    mirror.style.borderLeftWidth = cs.borderLeftWidth;
    mirror.style.borderStyle = "solid";
    mirror.style.borderColor = "transparent";
    mirror.style.overflow = "hidden";
    mirror.style.opacity = "0";
    mirror.style.zIndex = "2147483646";
    mirror.style.pointerEvents = "auto";
    mirror.style.userSelect = "text";

    inner.style.fontFamily = cs.fontFamily;
    inner.style.fontSize = cs.fontSize;
    inner.style.fontWeight = cs.fontWeight;
    inner.style.fontStyle = cs.fontStyle;
    inner.style.letterSpacing = cs.letterSpacing;
    inner.style.wordSpacing = cs.wordSpacing;
    inner.style.textTransform = cs.textTransform;
    inner.style.textIndent = cs.textIndent;
    inner.style.textAlign = cs.textAlign;
    inner.style.direction = cs.direction;
    inner.style.tabSize = (cs as any).tabSize || "4";

    if (el.tagName === "INPUT") {
      inner.style.whiteSpace = "pre";
      const padT = parseFloat(cs.paddingTop) || 0;
      const padB = parseFloat(cs.paddingBottom) || 0;
      const bdrT = parseFloat(cs.borderTopWidth) || 0;
      const bdrB = parseFloat(cs.borderBottomWidth) || 0;
      const innerH = Math.max(12, rect.height - padT - padB - bdrT - bdrB);
      inner.style.lineHeight = `${innerH}px`;
    } else {
      inner.style.whiteSpace = cs.whiteSpace || "pre-wrap";
      inner.style.wordBreak = cs.wordBreak || "normal";
      inner.style.overflowWrap = cs.overflowWrap || "break-word";
      inner.style.lineHeight = cs.lineHeight;
    }

    const scrollLeft = el.scrollLeft || 0;
    const scrollTop = el.scrollTop || 0;
    if (scrollLeft || scrollTop) {
      inner.style.transform = `translate(${-scrollLeft}px, ${-scrollTop}px)`;
    }

    inner.appendChild(textNode);
    mirror.appendChild(inner);
    document.body.appendChild(mirror);
    try {
      const hitRange = getCaretRangeAtClientPoint(clientX, clientY);
      if (hitRange && hitRange.startContainer === textNode) {
        const found = extractWordBoundsAtOffset(val, hitRange.startOffset);
        if (found) return found;
      }
    } finally {
      mirror.remove();
    }
  }

  // 3. Fallback to caret offset inside the input/textarea
  if (selStart !== null) {
    return extractWordBoundsAtOffset(val, selStart);
  }
  return null;
}

function resolveContentEditableWordAtPoint(
  clientX: number,
  clientY: number,
  fallbackSelection: Selection | null
): { word: string; range: Range } | null {
  const candidates: Range[] = [];
  const pointRange = getCaretRangeAtClientPoint(clientX, clientY);
  if (pointRange) candidates.push(pointRange);
  if (fallbackSelection && fallbackSelection.rangeCount > 0) {
    candidates.push(fallbackSelection.getRangeAt(0));
  }

  for (const r of candidates) {
    let textNode: Node | null = null;
    let offset = 0;
    if (r.startContainer.nodeType === Node.TEXT_NODE) {
      textNode = r.startContainer;
      offset = r.startOffset;
    } else if (r.startContainer.nodeType === Node.ELEMENT_NODE) {
      const children = r.startContainer.childNodes;
      const candidateChild =
        children[r.startOffset] || (r.startOffset > 0 ? children[r.startOffset - 1] : null);
      if (candidateChild?.nodeType === Node.TEXT_NODE) {
        textNode = candidateChild;
        offset = candidateChild === children[r.startOffset] ? 0 : (candidateChild.textContent || "").length;
      }
    }
    if (!textNode) continue;
    const text = textNode.textContent || "";
    const bounds = extractWordBoundsAtOffset(text, offset);
    if (!bounds) continue;
    const wordRange = document.createRange();
    wordRange.setStart(textNode, bounds.start);
    wordRange.setEnd(textNode, bounds.end);
    return { word: bounds.word, range: wordRange };
  }
  return null;
}

export function ContextMenu() {
  const { t } = useLexicon();
  const pushStatus = useStore((state) => state.pushStatus);
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [isVisible, setIsVisible] = useState(false);
  const [cardMenu, setCardMenu] = useState<{ x: number; y: number; config: SanctuaryContextMenuConfig } | null>(null);
  const [activeSubmenuIdx, setActiveSubmenuIdx] = useState<number | null>(null);
  const [submenuAnchorTop, setSubmenuAnchorTop] = useState<number>(0);
  const [targetElement, setTargetElement] = useState<HTMLElement | null>(null);
  const [isReadOnly, setIsReadOnly] = useState(false);
  const [isMonacoTarget, setIsMonacoTarget] = useState(false);
  const [showIconPicker, setShowIconPicker] = useState(false);
  const [supportsIcons, setSupportsIcons] = useState(false);
  const [savedRange, setSavedRange] = useState<Range | null>(null);
  const [misspelledInfo, setMisspelledInfo] = useState<MisspelledTargetInfo | null>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const cardMenuRef = React.useRef<HTMLDivElement>(null);
  const spellReqIdRef = React.useRef(0);

  useEffect(() => {
    globalOpenCardMenu = (x, y, config) => {
      setIsVisible(false);
      setShowIconPicker(false);
      setActiveSubmenuIdx(null);
      setCardMenu({ x, y, config });
    };
    globalCloseCardMenu = () => {
      setCardMenu(null);
      setActiveSubmenuIdx(null);
    };
    return () => {
      globalOpenCardMenu = null;
      globalCloseCardMenu = null;
    };
  }, []);

  useEffect(() => {
    const handleContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest('.native-context-menu')) return;
      if (cardMenuRef.current && cardMenuRef.current.contains(target)) {
        e.preventDefault();
        return;
      }
      setCardMenu(null);
      setActiveSubmenuIdx(null);
      
      const editableControl = (target.closest?.(
        'input, textarea, [contenteditable="true"], [contenteditable=""]'
      ) as HTMLElement | null) || (target.isContentEditable ? target : null);
      const effectiveTarget = editableControl || target;
      const isNativeTextControl =
        effectiveTarget.tagName === "INPUT" || effectiveTarget.tagName === "TEXTAREA";
      const isControlReadOnlyOrDisabled =
        isNativeTextControl &&
        Boolean(
          (effectiveTarget as HTMLInputElement | HTMLTextAreaElement).readOnly ||
            (effectiveTarget as HTMLInputElement | HTMLTextAreaElement).disabled
        );
      const isInput =
        (isNativeTextControl && !isControlReadOnlyOrDisabled) ||
        effectiveTarget.isContentEditable;

      const selection = window.getSelection();
      const hasNativeInputSelection =
        isNativeTextControl &&
        typeof (effectiveTarget as HTMLInputElement | HTMLTextAreaElement).selectionStart === "number" &&
        typeof (effectiveTarget as HTMLInputElement | HTMLTextAreaElement).selectionEnd === "number" &&
        ((effectiveTarget as HTMLInputElement | HTMLTextAreaElement).selectionEnd || 0) >
          ((effectiveTarget as HTMLInputElement | HTMLTextAreaElement).selectionStart || 0);
      const hasSelection =
        hasNativeInputSelection || (selection ? selection.toString().length > 0 : false);

      if (isInput || isNativeTextControl || hasSelection) {
        e.preventDefault();
        setTargetElement(effectiveTarget);
        setIsReadOnly(!isInput);
        setIsMonacoTarget(false);

        let x = e.clientX;
        let y = e.clientY;
        const menuWidth = 236;
        const menuHeight = isInput ? 196 : 76;

        if (x + menuWidth > window.innerWidth) x = Math.max(12, x - menuWidth);
        if (y + menuHeight > window.innerHeight) y = Math.max(12, y - menuHeight);

        setPosition({ x, y });
        setIsVisible(true);
        setShowIconPicker(false);
        setMisspelledInfo(null);

        const reqId = ++spellReqIdRef.current;
        if (isInput) {
          const detectedInputHit = isNativeTextControl
            ? resolveInputWordAtPoint(
                effectiveTarget as HTMLInputElement | HTMLTextAreaElement,
                e.clientX,
                e.clientY
              )
            : null;
          const detectedEditableHit =
            !isNativeTextControl && effectiveTarget.isContentEditable
              ? resolveContentEditableWordAtPoint(e.clientX, e.clientY, selection)
              : null;

          const evaluateSpellHit = () => {
            if (spellReqIdRef.current !== reqId) return;
            if (detectedInputHit) {
              if (!spellChecker.isCorrect(detectedInputHit.word)) {
                const suggestions = spellChecker.suggest(detectedInputHit.word).slice(0, 5);
                setMisspelledInfo({
                  kind: "input",
                  word: detectedInputHit.word,
                  suggestions,
                  start: detectedInputHit.start,
                  end: detectedInputHit.end,
                });
                return;
              }
            } else if (detectedEditableHit) {
              if (!spellChecker.isCorrect(detectedEditableHit.word)) {
                const suggestions = spellChecker.suggest(detectedEditableHit.word).slice(0, 5);
                setMisspelledInfo({
                  kind: "range",
                  word: detectedEditableHit.word,
                  suggestions,
                  range: detectedEditableHit.range,
                });
                return;
              }
            }
            setMisspelledInfo(null);
          };

          if (spellChecker.initialized) {
            evaluateSpellHit();
          } else {
            spellChecker.initialize().then(evaluateSpellHit).catch(() => {});
          }
        }

        if (selection && selection.rangeCount > 0) {
          setSavedRange(selection.getRangeAt(0));
        } else {
          setSavedRange(null);
        }

        if (effectiveTarget.tagName === "TEXTAREA" || effectiveTarget.isContentEditable) {
          setSupportsIcons(true);
        } else {
          setSupportsIcons(false);
        }
      } else {
        const isMonaco = target.closest('.monaco-wrapper') !== null || target.closest('.monaco-editor') !== null || e.composedPath().some((el: any) => el.classList && (el.classList.contains('monaco-editor') || el.classList.contains('monaco-wrapper')));
        
        e.preventDefault();
        
        if (!isMonaco) {
           setIsVisible(false);
           setTargetElement(null);
           setIsMonacoTarget(false);
        }
      }
    };

    const handleMouseDown = (e: MouseEvent) => {
      const targetEl = e.target as Element | null;
      if (targetEl?.closest?.("[data-sa-icon-picker]")) {
        return;
      }
      if (isVisible && menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setIsVisible(false);
      }
      if (cardMenu && cardMenuRef.current && !cardMenuRef.current.contains(e.target as Node)) {
        setCardMenu(null);
        setActiveSubmenuIdx(null);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (isVisible) setIsVisible(false);
        if (cardMenu) {
          setCardMenu(null);
          setActiveSubmenuIdx(null);
        }
      }
    };

    const handleScroll = (e: Event) => {
      if (cardMenu && cardMenuRef.current && !cardMenuRef.current.contains(e.target as Node)) {
        setCardMenu(null);
        setActiveSubmenuIdx(null);
      }
    };

    const handleCustomMonacoContextMenu = (e: any) => {
      const target = e.detail.target as HTMLElement;
      const readOnlyMonaco = e.detail.isReadOnly === true;

      setTargetElement(target);
      setIsReadOnly(readOnlyMonaco);
      setIsMonacoTarget(true);

      const rawX = e.detail.x || 0;
      const rawY = e.detail.y || 0;
      let x = rawX;
      let y = rawY;
      const menuWidth = 236;
      const menuHeight = 180;

      if (x + menuWidth > window.innerWidth) x = Math.max(12, x - menuWidth);
      if (y + menuHeight > window.innerHeight) y = Math.max(12, y - menuHeight);

      setPosition({ x, y });
      setIsVisible(true);
      setShowIconPicker(false);
      setSupportsIcons(true);
      setMisspelledInfo(null);

      const reqId = ++spellReqIdRef.current;
      if (!readOnlyMonaco && (window as any).monaco) {
        const evaluateMonacoSpell = () => {
          if (spellReqIdRef.current !== reqId) return;
          try {
            const monaco = (window as any).monaco;
            const activeEditor =
              monaco.editor.getEditors().find((ed: any) => ed.hasTextFocus() || ed.hasWidgetFocus()) ||
              monaco.editor.getEditors()[0];
            const model = activeEditor?.getModel?.();
            if (!activeEditor || !model) return;
            const targetAtPoint = activeEditor.getTargetAtClientPoint?.(rawX, rawY);
            const pos = targetAtPoint?.position || activeEditor.getPosition?.();
            if (!pos) return;
            const wordAtPos = model.getWordAtPosition?.(pos);
            if (!wordAtPos?.word || wordAtPos.word.length < 2) return;
            if (!spellChecker.isCorrect(wordAtPos.word)) {
              const suggestions = spellChecker.suggest(wordAtPos.word).slice(0, 5);
              setMisspelledInfo({
                kind: "monaco",
                word: wordAtPos.word,
                suggestions,
                monacoRange: {
                  startLineNumber: pos.lineNumber,
                  endLineNumber: pos.lineNumber,
                  startColumn: wordAtPos.startColumn,
                  endColumn: wordAtPos.endColumn,
                },
              });
            }
          } catch {
            // Ignore Monaco word lookup errors
          }
        };
        if (spellChecker.initialized) {
          evaluateMonacoSpell();
        } else {
          spellChecker.initialize().then(evaluateMonacoSpell).catch(() => {});
        }
      }
    };

    const handleWebviewContextMenu = (e: any) => {
      setTargetElement(null);
      setIsReadOnly(false);
      setIsMonacoTarget(false);
      
      let x = e.detail.x || 0;
      let y = e.detail.y || 0;
      const menuWidth = 200;
      const menuHeight = 160;

      if (x + menuWidth > window.innerWidth) x -= menuWidth;
      if (y + menuHeight > window.innerHeight) y -= menuHeight;

      setPosition({ x, y });
      setIsVisible(true);
      setShowIconPicker(false);
      setSupportsIcons(false);
      (window as any)._activeWebviewLabel = e.detail.label;
    };

    const handleWebviewContextClose = () => {
      setIsVisible(false);
      (window as any)._activeWebviewLabel = null;
    };

    window.addEventListener("contextmenu", handleContextMenu, { capture: true });
    window.addEventListener("sanctuary-monaco-contextmenu", handleCustomMonacoContextMenu);
    window.addEventListener("sanctuary-webview-contextmenu", handleWebviewContextMenu);
    window.addEventListener("sanctuary-webview-contextmenu-close", handleWebviewContextClose);
    window.addEventListener("mousedown", handleMouseDown, { capture: true });
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("scroll", handleScroll, { capture: true });

    return () => {
      window.removeEventListener("contextmenu", handleContextMenu, { capture: true });
      window.removeEventListener("sanctuary-monaco-contextmenu", handleCustomMonacoContextMenu);
      window.removeEventListener("sanctuary-webview-contextmenu", handleWebviewContextMenu);
      window.removeEventListener("sanctuary-webview-contextmenu-close", handleWebviewContextClose);
      window.removeEventListener("mousedown", handleMouseDown, { capture: true });
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("scroll", handleScroll, { capture: true });
    };
  }, [isVisible, cardMenu]);

  React.useLayoutEffect(() => {
    if (!isVisible || !menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    let nextX = position.x;
    let nextY = position.y;
    if (rect.right > window.innerWidth - 10) {
      nextX = Math.max(10, window.innerWidth - rect.width - 10);
    }
    if (rect.bottom > window.innerHeight - 10) {
      nextY = Math.max(10, window.innerHeight - rect.height - 10);
    }
    if (nextX !== position.x || nextY !== position.y) {
      setPosition({ x: nextX, y: nextY });
    }
  }, [isVisible, misspelledInfo, showIconPicker, position.x, position.y]);

  const handleAction = (action: string) => {
    setIsVisible(false);
    setShowIconPicker(false);

    if (action === "spell_add_dict") {
      if (misspelledInfo?.word) {
        spellChecker.addWord(misspelledInfo.word);
        setMisspelledInfo(null);
      }
      return;
    }

    if (action.startsWith("spell_correct:")) {
      const suggestion = action.slice("spell_correct:".length);
      if (misspelledInfo) {
        if (misspelledInfo.kind === "input" && targetElement) {
          const el = targetElement as HTMLInputElement | HTMLTextAreaElement;
          el.focus();
          const currentVal = el.value || "";
          const safeStart = Math.max(0, Math.min(misspelledInfo.start, currentVal.length));
          const safeEnd = Math.max(safeStart, Math.min(misspelledInfo.end, currentVal.length));
          const newVal = currentVal.slice(0, safeStart) + suggestion + currentVal.slice(safeEnd);

          const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
            window.HTMLInputElement.prototype,
            "value"
          )?.set;
          const nativeTextAreaValueSetter = Object.getOwnPropertyDescriptor(
            window.HTMLTextAreaElement.prototype,
            "value"
          )?.set;

          if (el.tagName === "INPUT" && nativeInputValueSetter) {
            nativeInputValueSetter.call(el, newVal);
          } else if (el.tagName === "TEXTAREA" && nativeTextAreaValueSetter) {
            nativeTextAreaValueSetter.call(el, newVal);
          } else {
            el.value = newVal;
          }

          const nextCaret = safeStart + suggestion.length;
          try {
            el.setSelectionRange(nextCaret, nextCaret);
          } catch {}
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
        } else if (misspelledInfo.kind === "monaco" && (window as any).monaco) {
          const monaco = (window as any).monaco;
          const activeEditor =
            monaco.editor.getEditors().find((ed: any) => ed.hasTextFocus() || ed.hasWidgetFocus()) ||
            monaco.editor.getEditors()[0];
          if (activeEditor) {
            activeEditor.focus();
            activeEditor.executeEdits("spell-correct", [
              {
                range: misspelledInfo.monacoRange,
                text: suggestion,
                forceMoveMarkers: true,
              },
            ]);
          }
        } else if (misspelledInfo.kind === "range" && targetElement) {
          targetElement.focus();
          const sel = window.getSelection();
          if (sel) {
            sel.removeAllRanges();
            sel.addRange(misspelledInfo.range);
            const ok = document.execCommand("insertText", false, suggestion);
            if (!ok) {
              misspelledInfo.range.deleteContents();
              misspelledInfo.range.insertNode(document.createTextNode(suggestion));
              targetElement.dispatchEvent(new Event("input", { bubbles: true }));
            }
          }
        }
      }
      return;
    }
    
    if ((window as any)._activeWebviewLabel && !targetElement && !isMonacoTarget) {
       let script = "";
       if (action === "copy") script = "document.execCommand('copy');";
       if (action === "cut") script = "document.execCommand('cut');";
       if (action === "paste") {
          import("@tauri-apps/plugin-clipboard-manager").then(({ readText }) => {
             readText().then((clipText) => {
                if (clipText) {
                   const escaped = clipText.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '');
                   import("@tauri-apps/api/core").then(({ invoke }) => {
                      invoke('webview_eval', { label: (window as any)._activeWebviewLabel, script: `document.execCommand('insertText', false, '${escaped}')` }).catch(console.error);
                   });
                }
             });
          });
       }
        if (action.startsWith("insert_icon:")) {
           const iconName = action.split(":")[1];
           const escaped = `[ICON:${iconName}]`.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '');
           import("@tauri-apps/api/core").then(({ invoke }) => {
              invoke('webview_eval', { label: (window as any)._activeWebviewLabel, script: `document.execCommand('insertText', false, '${escaped}')` }).catch(console.error);
           });
        }
       if (action === "selectAll") script = "document.execCommand('selectAll');";
       
       if (script) {
          import("@tauri-apps/api/core").then(({ invoke }) => {
             invoke('webview_eval', { label: (window as any)._activeWebviewLabel, script }).catch(console.error);
          });
       }
       (window as any)._activeWebviewLabel = null;
       return;
    }
    
    if (isMonacoTarget && (window as any).monaco) {
       const monaco = (window as any).monaco;
       const activeEditor = monaco.editor.getEditors().find((e: any) => e.hasTextFocus() || e.hasWidgetFocus()) || monaco.editor.getEditors()[0];
       
       if (activeEditor) {
          activeEditor.focus();
          if (action === "copy") activeEditor.trigger('keyboard', 'editor.action.clipboardCopyAction', null);
          if (action === "cut") activeEditor.trigger('keyboard', 'editor.action.clipboardCutAction', null);
          if (action === "paste") {
             import("@tauri-apps/plugin-clipboard-manager").then(({ readText }) => {
                readText().then((clipText) => {
                   if (clipText) {
                      activeEditor.executeEdits("context-menu", [{
                         range: activeEditor.getSelection(),
                         text: clipText,
                         forceMoveMarkers: true
                      }]);
                   }
                }).catch(() => {
                   pushStatus(t("clipboard_read_error", "Failed to read clipboard"), "error");
                });
             });
          }
           if (action.startsWith("insert_icon:")) {
              const iconName = action.split(":")[1];
              const clipText = `[ICON:${iconName}]`;
              activeEditor.executeEdits("context-menu", [{
                 range: activeEditor.getSelection(),
                 text: clipText,
                 forceMoveMarkers: true
              }]);
           }
          if (action === "selectAll") {
             const model = activeEditor.getModel();
             if (model) {
                activeEditor.setSelection(model.getFullModelRange());
             }
          }
       }
       return;
    }
    
    if (targetElement) {
      let finalTarget = targetElement;
      
      const monacoContainer = targetElement.closest('.monaco-editor');
      if (monacoContainer) {
         const inputArea = monacoContainer.querySelector('.inputarea') as HTMLElement;
         if (inputArea) {
            finalTarget = inputArea;
         }
      }

      finalTarget.focus();
      
      try {
        if (action === "copy" || action === "cut") {
          document.execCommand(action);
        }
        if (action === "paste") {
          import("@tauri-apps/plugin-clipboard-manager").then(({ readText }) => {
            readText().then((clipText) => {
              if (clipText && finalTarget) {
                
                if (finalTarget.tagName === "INPUT" || finalTarget.tagName === "TEXTAREA") {
                   const el = finalTarget as HTMLInputElement | HTMLTextAreaElement;
                   
                   if (monacoContainer) {
                      document.execCommand("insertText", false, clipText);
                      return;
                   }

                   const start = el.selectionStart || 0;
                   const end = el.selectionEnd || 0;
                   const currentVal = el.value || "";
                   const newVal = currentVal.substring(0, start) + clipText + currentVal.substring(end);
                   
                   const nativeInputValueSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
                   const nativeTextAreaValueSetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set;
                   
                   if (el.tagName === "INPUT" && nativeInputValueSetter) {
                     nativeInputValueSetter.call(el, newVal);
                   } else if (el.tagName === "TEXTAREA" && nativeTextAreaValueSetter) {
                     nativeTextAreaValueSetter.call(el, newVal);
                   } else {
                     el.value = newVal;
                   }
                   
                   el.selectionStart = el.selectionEnd = start + clipText.length;
                   el.dispatchEvent(new Event("input", { bubbles: true }));
                   el.dispatchEvent(new Event("change", { bubbles: true }));
                } else if (finalTarget.isContentEditable) {
                   document.execCommand("insertText", false, clipText);
                }
              } else {
                console.error("Clipboard is empty or could not be read.");
              }
            }).catch(err => {
               console.error("Clipboard plugin read error: " + err);
            });
          }).catch((err) => {
             console.error("Clipboard plugin load error: " + err);
          });
        }
         if (action.startsWith("insert_icon:")) {
             const iconName = action.split(":")[1];
             const clipText = `[ICON:${iconName}]`;
             if (finalTarget) {
               if (finalTarget.tagName === "INPUT" || finalTarget.tagName === "TEXTAREA") {
                  const el = finalTarget as HTMLInputElement | HTMLTextAreaElement;
                  if (monacoContainer) {
                     document.execCommand("insertText", false, clipText);
                  } else {
                     const start = el.selectionStart || 0;
                     const end = el.selectionEnd || 0;
                     const currentVal = el.value || "";
                     const newVal = currentVal.substring(0, start) + clipText + currentVal.substring(end);
                     
                     const nativeInputValueSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
                     const nativeTextAreaValueSetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set;
                     
                     if (el.tagName === "INPUT" && nativeInputValueSetter) {
                       nativeInputValueSetter.call(el, newVal);
                     } else if (el.tagName === "TEXTAREA" && nativeTextAreaValueSetter) {
                       nativeTextAreaValueSetter.call(el, newVal);
                     } else {
                       el.value = newVal;
                     }
                     
                     el.selectionStart = el.selectionEnd = start + clipText.length;
                     el.dispatchEvent(new Event("input", { bubbles: true }));
                     el.dispatchEvent(new Event("change", { bubbles: true }));
                  }
               } else if (finalTarget.isContentEditable) {
                  finalTarget.focus();
                  if (savedRange) {
                     const sel = window.getSelection();
                     if (sel) {
                        sel.removeAllRanges();
                        sel.addRange(savedRange);
                     }
                  }
                  document.execCommand("insertText", false, clipText);
               }
             }
         }
        if (action === "selectAll") {
          if (finalTarget.tagName === "INPUT" || finalTarget.tagName === "TEXTAREA") {
             (finalTarget as HTMLInputElement | HTMLTextAreaElement).select();
          } else {
             document.execCommand("selectAll");
          }
        }
      } catch (err) {
        console.error("Context menu action failed:", err);
      }
    }
    setIsVisible(false);
  };

  const menuBtnClass =
    "sa-dropdown-item w-full rounded-xl text-left px-2.5 py-2 hover:bg-[color-mix(in_srgb,var(--text)_8%,transparent)] text-xs font-bold text-[var(--text)] flex items-center justify-between gap-2.5 transition-all cursor-pointer group/ctxitem";
  const dangerMenuBtnClass =
    "w-full rounded-xl text-left px-2.5 py-2 hover:bg-[color-mix(in_srgb,var(--danger)_15%,transparent)] text-xs font-bold text-[var(--danger)] flex items-center justify-between gap-2.5 transition-all cursor-pointer group/ctxitem";
  const iconWellClass =
    "w-7 h-7 rounded-lg glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0 transition-colors";

  if (cardMenu) {
    const estHeight = Math.min(480, 96 + cardMenu.config.items.length * 42);
    const clampedX = Math.max(12, Math.min(cardMenu.x, window.innerWidth - 308));
    const clampedY = Math.max(12, Math.min(cardMenu.y, window.innerHeight - estHeight));
    const openSubmenuLeft = cardMenu.x > window.innerWidth - 560;

    return createPortal(
      <div
        ref={cardMenuRef}
        data-sa-context-menu="card"
        style={{
          position: "fixed",
          left: clampedX,
          top: clampedY,
          zIndex: 120000,
          pointerEvents: "auto",
        }}
        className="relative flex flex-col w-[292px] pointer-events-auto animate-in fade-in duration-100"
        onMouseLeave={() => setActiveSubmenuIdx(null)}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        <div
          className="w-full h-full glass-panel portal-glass-fix sa-dropdown-popover rounded-2xl p-2 flex flex-col gap-1"
        >
          {/* Liquid Glass Context Header Card */}
          <div className="flex items-center gap-3 p-2.5 mb-1 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
            <div
              className={`w-9 h-9 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0 ${
                cardMenu.config.iconColorClass || "text-[var(--accent)]"
              }`}
            >
              <span className="material-symbols-outlined !text-[18px]">
                {cardMenu.config.icon || t("icon_deployed_code", "deployed_code")}
              </span>
            </div>
            <div className="flex flex-col min-w-0 flex-1 gap-0.5">
              <span className="text-xs font-black text-[var(--text)] tracking-tight truncate">
                {cardMenu.config.title}
              </span>
              {(cardMenu.config.subtitle || cardMenu.config.statusLabel) && (
                <div className="flex items-center gap-1.5 text-[10px] font-semibold text-[var(--subtext)] min-w-0">
                  {cardMenu.config.subtitle && (
                    <span className="truncate">{cardMenu.config.subtitle}</span>
                  )}
                  {cardMenu.config.subtitle && cardMenu.config.statusLabel && (
                    <span className="opacity-40 shrink-0">•</span>
                  )}
                  {cardMenu.config.statusLabel && (
                    <span className={`shrink-0 ${cardMenu.config.statusColorClass || "opacity-80"}`}>
                      {cardMenu.config.statusLabel}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          {cardMenu.config.items.map((item, idx) => {
            const isDanger = item.variant === "danger" || Boolean(item.danger);
            const resolvedIconColor =
              item.iconColorClass ||
              (isDanger
                ? "text-[var(--danger)]"
                : item.variant === "success"
                  ? "text-[var(--success)]"
                  : item.variant === "warning"
                    ? "text-[var(--warning)]"
                    : "text-[var(--accent)]");
            const hasSubmenu = Array.isArray(item.submenu) && item.submenu.length > 0;
            const showDivider = Boolean(item.dividerBefore || item.divider);

            return (
              <React.Fragment key={item.id || `${item.label}_${idx}`}>
                {showDivider && (
                  <div
                    className={`w-full h-px bg-gradient-to-r from-transparent ${
                      isDanger
                        ? "via-[color-mix(in_srgb,var(--danger)_25%,transparent)]"
                        : "via-[color-mix(in_srgb,var(--text)_10%,transparent)]"
                    } to-transparent my-0.5`}
                  />
                )}
                {hasSubmenu ? (
                  <div
                    className="relative"
                    onMouseEnter={(e) => {
                      setSubmenuAnchorTop(e.currentTarget.offsetTop);
                      setActiveSubmenuIdx(idx);
                    }}
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        const rowEl = e.currentTarget.parentElement;
                        if (rowEl) setSubmenuAnchorTop(rowEl.offsetTop);
                        setActiveSubmenuIdx((prev) => (prev === idx ? null : idx));
                      }}
                      className={menuBtnClass}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className={`${iconWellClass} ${resolvedIconColor}`}>
                          <span className="material-symbols-outlined !text-[15px]">
                            {item.icon}
                          </span>
                        </div>
                        <span className="truncate">{item.label}</span>
                      </div>
                      <span className="material-symbols-outlined !text-[16px] text-[var(--subtext)] opacity-60 shrink-0">
                        {t("icon_chevron_right", "chevron_right")}
                      </span>
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={item.disabled}
                    onMouseEnter={() => setActiveSubmenuIdx(null)}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (item.disabled) return;
                      setCardMenu(null);
                      setActiveSubmenuIdx(null);
                      item.onClick?.();
                    }}
                    className={`${isDanger ? dangerMenuBtnClass : menuBtnClass} ${
                      item.disabled ? "opacity-45 cursor-not-allowed" : ""
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className={`${iconWellClass} ${resolvedIconColor}`}>
                        <span className="material-symbols-outlined !text-[15px]">
                          {item.icon}
                        </span>
                      </div>
                      <span className="truncate">{item.label}</span>
                    </div>
                    {item.badge && (
                      <span className="text-[10px] font-mono text-[var(--subtext)] opacity-75 shrink-0">
                        {item.badge}
                      </span>
                    )}
                  </button>
                )}
              </React.Fragment>
            );
          })}
        </div>
        {activeSubmenuIdx !== null &&
          Array.isArray(cardMenu.config.items[activeSubmenuIdx]?.submenu) &&
          cardMenu.config.items[activeSubmenuIdx]!.submenu!.length > 0 && (
            <div
              style={{ top: submenuAnchorTop }}
              className={`absolute w-64 pt-0 z-50 pointer-events-auto ${
                openSubmenuLeft ? "right-full pr-1.5" : "left-full pl-1.5"
              }`}
            >
              <div className="w-full glass-panel portal-glass-fix sa-dropdown-popover rounded-2xl overflow-hidden flex flex-col max-h-64 animate-in fade-in zoom-in-95 duration-150">
                <div className="p-2 flex flex-col gap-1 overflow-y-auto custom-scrollbar max-h-full">
                  {cardMenu.config.items[activeSubmenuIdx]!.submenu!.map((sub, sIdx) => {
                    const subDanger = sub.variant === "danger";
                    const subIconColor =
                      sub.iconColorClass ||
                      (sub.variant === "danger"
                        ? "text-[var(--danger)]"
                        : sub.variant === "success"
                          ? "text-[var(--success)]"
                          : sub.variant === "warning"
                            ? "text-[var(--warning)]"
                            : "text-[var(--accent)]");
                    return (
                      <React.Fragment key={sub.id || `${sub.label}_${sIdx}`}>
                        {sub.dividerBefore && (
                          <div className="w-full h-px bg-gradient-to-r from-transparent via-[color-mix(in_srgb,var(--text)_10%,transparent)] to-transparent my-0.5" />
                        )}
                        <button
                          type="button"
                          disabled={sub.disabled}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (sub.disabled) return;
                            setCardMenu(null);
                            setActiveSubmenuIdx(null);
                            sub.onClick?.();
                          }}
                          className={`${subDanger ? dangerMenuBtnClass : menuBtnClass} ${
                            sub.disabled ? "opacity-45 cursor-not-allowed" : ""
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className={`${iconWellClass} ${subIconColor}`}>
                              <span className="material-symbols-outlined !text-[15px]">
                                {sub.icon}
                              </span>
                            </div>
                            <span className="truncate">{sub.label}</span>
                          </div>
                          {sub.badge && (
                            <span className="text-[10px] font-mono text-[var(--subtext)] opacity-75 shrink-0">
                              {sub.badge}
                            </span>
                          )}
                        </button>
                      </React.Fragment>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
      </div>,
      document.getElementById("sa-portals") || document.body
    );
  }

  if (!isVisible) return null;

  return createPortal(
    <div
      ref={menuRef}
      data-sa-context-menu="input"
      style={{
        position: "fixed",
        top: position.y,
        left: position.x,
        zIndex: 9999999,
        pointerEvents: "auto",
      }}
      className="flex pointer-events-auto"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <div
        className="w-56 h-max glass-panel portal-glass-fix sa-dropdown-popover pointer-events-auto rounded-2xl p-2 flex flex-col gap-1 animate-in fade-in duration-100"
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        {misspelledInfo && (
          <>
            <div className="px-2.5 py-1.5 text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-70 flex items-center justify-between gap-2">
              <span className="truncate">{t("spell_suggest", "Spelling Suggestions")}</span>
              <span className="font-mono normal-case text-[var(--warning)] truncate max-w-[96px]">
                {misspelledInfo.word}
              </span>
            </div>
            {misspelledInfo.suggestions.length > 0 ? (
              misspelledInfo.suggestions.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    handleAction(`spell_correct:${suggestion}`);
                  }}
                  className={menuBtnClass}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className={`${iconWellClass} text-[var(--accent)]`}>
                      <span className="material-symbols-outlined !text-[15px]">
                        {t("icon_spellcheck", "spellcheck")}
                      </span>
                    </div>
                    <span className="truncate">{suggestion}</span>
                  </div>
                </button>
              ))
            ) : (
              <div className="px-2.5 py-1.5 text-[11px] font-semibold text-[var(--subtext)] opacity-75">
                {t("spell_no_suggestions", "No suggestions found")}
              </div>
            )}
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                handleAction("spell_add_dict");
              }}
              className={menuBtnClass}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className={`${iconWellClass} text-[var(--success)]`}>
                  <span className="material-symbols-outlined !text-[15px]">
                    {t("icon_library_add", "library_add")}
                  </span>
                </div>
                <span className="truncate">{t("spell_add_to_dictionary", "Add to Dictionary")}</span>
              </div>
            </button>
            <div className="w-full h-px bg-gradient-to-r from-transparent via-[color-mix(in_srgb,var(--text)_10%,transparent)] to-transparent my-0.5" />
          </>
        )}
        {!isReadOnly && (
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              handleAction("cut");
            }}
            className={menuBtnClass}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className={`${iconWellClass} text-[var(--accent)]`}>
                <span className="material-symbols-outlined !text-[15px]">
                  {t("icon_content_cut", "content_cut")}
                </span>
              </div>
              <span className="truncate">{t("ctx_cut", "Cut")}</span>
            </div>
          </button>
        )}
        <button
          type="button"
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
            handleAction("copy");
          }}
          className={menuBtnClass}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className={`${iconWellClass} text-[var(--accent)]`}>
              <span className="material-symbols-outlined !text-[15px]">
                {t("icon_content_copy", "content_copy")}
              </span>
            </div>
            <span className="truncate">{t("btn_copy", "Copy")}</span>
          </div>
        </button>
        {!isReadOnly && (
          <>
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                handleAction("paste");
              }}
              className={menuBtnClass}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className={`${iconWellClass} text-[var(--accent)]`}>
                  <span className="material-symbols-outlined !text-[15px]">
                    {t("icon_content_paste", "content_paste")}
                  </span>
                </div>
                <span className="truncate">{t("ctx_paste", "Paste")}</span>
              </div>
            </button>
            {supportsIcons && (
              <>
                <div className="w-full h-px bg-gradient-to-r from-transparent via-[color-mix(in_srgb,var(--text)_10%,transparent)] to-transparent my-0.5" />
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setShowIconPicker(!showIconPicker);
                  }}
                  className={`${menuBtnClass} ${
                    showIconPicker ? "bg-[color-mix(in_srgb,var(--text)_8%,transparent)]" : ""
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className={`${iconWellClass} text-[var(--accent)]`}>
                      <span className="material-symbols-outlined !text-[15px]">
                        {t("icon_add_reaction", "add_reaction")}
                      </span>
                    </div>
                    <span className="truncate">{t("editor_tt_icon", "Insert Icon")}</span>
                  </div>
                  <span className="material-symbols-outlined !text-[16px] text-[var(--subtext)] opacity-60 shrink-0">
                    {showIconPicker
                      ? t("icon_expand_less", "expand_less")
                      : t("icon_chevron_right", "chevron_right")}
                  </span>
                </button>
              </>
            )}
            <div className="w-full h-px bg-gradient-to-r from-transparent via-[color-mix(in_srgb,var(--text)_10%,transparent)] to-transparent my-0.5" />
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                handleAction("selectAll");
              }}
              className={menuBtnClass}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className={`${iconWellClass} text-[var(--accent)]`}>
                  <span className="material-symbols-outlined !text-[15px]">
                    {t("icon_select_all", "select_all")}
                  </span>
                </div>
                <span className="truncate">{t("btn_select_all", "Select All")}</span>
              </div>
            </button>
          </>
        )}
      </div>

      {showIconPicker && (
        <div
          className={`absolute top-0 ${
            position.x > window.innerWidth / 2
              ? "right-full mr-2 [&>div]:right-0"
              : "left-full ml-2 [&>div]:left-0"
          }`}
        >
          <Suspense fallback={null}>
            <LazyIconPicker
              anchorElement={menuRef.current}
              preferSidePlacement={true}
              onSelect={(icon) => handleAction(`insert_icon:${icon}`)}
              onClose={() => setShowIconPicker(false)}
            />
          </Suspense>
        </div>
      )}
    </div>,
    document.getElementById("sa-portals") || document.body
  );
}
