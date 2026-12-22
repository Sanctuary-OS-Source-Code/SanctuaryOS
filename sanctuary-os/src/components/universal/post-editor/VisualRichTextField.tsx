import React, { useRef, useEffect, useLayoutEffect, useState } from "react";
import DOMPurify from "dompurify";

export interface ActiveVisualRichFieldController {
  element: HTMLDivElement;
  toggleBold: () => void;
  toggleItalic: () => void;
  toggleCode: () => void;
  applyLink: (url: string) => void;
  insertIcon: (iconName: string) => void;
  getActiveMarks: () => {
    bold: boolean;
    italic: boolean;
    code: boolean;
    link: boolean;
  };
}

const CODE_PILL_CLASSES =
  "sa-visual-inline-code [box-decoration-break:clone] [-webkit-box-decoration-break:clone] px-1.5 py-0.5 rounded-md bg-[color-mix(in_srgb,var(--text)_8%,transparent)] border border-[color-mix(in_srgb,var(--text)_14%,transparent)] font-mono text-[11px] font-bold text-[var(--accent)] mx-[1px]";

const LINK_CLASSES =
  "sa-visual-inline-link text-[var(--accent)] font-bold underline decoration-[color-mix(in_srgb,var(--accent)_50%,transparent)]";

const ICON_CLASSES =
  "material-symbols-outlined !text-[15px] align-middle mx-0.5 text-[var(--accent)] inline-block leading-none select-all";

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&rarr;/gi, "→")
    .replace(/&larr;/gi, "←")
    .replace(/&mdash;/gi, "—")
    .replace(/&ndash;/gi, "–")
    .replace(/&nbsp;/gi, " ")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&");
}

function escapeHtml(raw: string): string {
  return decodeHtmlEntities(raw)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderInlineMarkdownSegmentToHtml(raw: string): string {
  const normalized = (raw || "")
    .replace(/\\\*/g, "*")
    .replace(/\\_/g, "_")
    .replace(/\\`/g, "`");

  const tokens = normalized.split(
    /(\\?\[ICON:[a-zA-Z0-9_-]+\\?\]|\[[^\]\n]+\]\(https?:\/\/[^)\s]+\)|`[^`\n]+`|\*\*[^*\n]+?\*\*|__[^_\n]+?__|\*[^*\n]+?\*)/gi
  );

  return tokens
    .map((part) => {
      if (!part) return "";

      const iconMatch = part.match(/^\\?\[ICON:([a-zA-Z0-9_-]+)\\?\]$/i);
      if (iconMatch) {
        const iconKey = escapeHtml(iconMatch[1].toLowerCase());
        return `<span contenteditable="false" data-sa-icon="${iconKey}" class="${ICON_CLASSES}">${iconKey}</span>`;
      }

      const linkMatch = part.match(
        /^\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)$/i
      );
      if (linkMatch) {
        const labelHtml = renderInlineMarkdownSegmentToHtml(linkMatch[1]);
        const safeHref = escapeHtml(linkMatch[2]);
        return `<a href="${safeHref}" data-sa-link="${safeHref}" class="${LINK_CLASSES}">${labelHtml}</a>`;
      }

      if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
        return `<code class="${CODE_PILL_CLASSES}">${escapeHtml(
          part.slice(1, -1)
        )}</code>`;
      }

      if (
        ((part.startsWith("**") && part.endsWith("**")) ||
          (part.startsWith("__") && part.endsWith("__"))) &&
        part.length > 4
      ) {
        return `<strong class="font-black text-[var(--text)]">${renderInlineMarkdownSegmentToHtml(
          part.slice(2, -2)
        )}</strong>`;
      }

      if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
        return `<em class="italic text-[var(--text)]">${renderInlineMarkdownSegmentToHtml(
          part.slice(1, -1)
        )}</em>`;
      }

      return escapeHtml(part);
    })
    .join("");
}

export function markdownToEditableHtml(markdown: string): string {
  if (!markdown) return "";
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const html = lines.map((line) => renderInlineMarkdownSegmentToHtml(line)).join("<br>");
  // Red-Team LOW-02: defense-in-depth allowlist sanitization before any innerHTML assignment, so a future parser
  // bypass can never smuggle event handlers or script-capable markup into the privileged main webview.
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: ["span", "a", "code", "strong", "em", "br"],
    ALLOWED_ATTR: ["href", "class", "contenteditable", "data-sa-icon", "data-sa-link"],
    ALLOWED_URI_REGEXP: /^https?:\/\//i,
  }) as unknown as string;
}

function wrapMarkdownMarkerPreservingEdgeSpaces(
  inner: string,
  marker: string
): string {
  if (!inner) return "";
  const leadMatch = inner.match(/^\s+/);
  const trailMatch = inner.match(/\s+$/);
  const trimmed = inner.trim();
  if (!trimmed) return inner;
  const lead = leadMatch ? leadMatch[0] : "";
  const trail = trailMatch ? trailMatch[0] : "";
  return `${lead}${marker}${trimmed}${marker}${trail}`;
}

function serializeChildNodesToMarkdown(parent: Node): string {
  let out = "";
  const children = Array.from(parent.childNodes);

  for (let i = 0; i < children.length; i++) {
    const node = children[i];
    if (node.nodeType === Node.TEXT_NODE) {
      out += (node.nodeValue || "").replace(/\u00A0/g, " ");
      continue;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) continue;

    const el = node as HTMLElement;
    const tag = el.tagName.toUpperCase();

    if (el.dataset?.saIcon) {
      out += `[ICON:${el.dataset.saIcon}]`;
      continue;
    }

    if (tag === "BR") {
      // Ignore trailing phantom <br> added by contentEditable at end of block container if followed by nothing in a sub-div
      out += "\n";
      continue;
    }

    if (tag === "CODE") {
      const codeTxt = (el.textContent || "").replace(/\u00A0/g, " ");
      if (codeTxt.trim()) {
        out += wrapMarkdownMarkerPreservingEdgeSpaces(codeTxt, "`");
      } else {
        out += codeTxt;
      }
      continue;
    }

    if (tag === "STRONG" || tag === "B") {
      const inner = serializeChildNodesToMarkdown(el);
      out += wrapMarkdownMarkerPreservingEdgeSpaces(inner, "**");
      continue;
    }

    if (tag === "EM" || tag === "I") {
      const inner = serializeChildNodesToMarkdown(el);
      out += wrapMarkdownMarkerPreservingEdgeSpaces(inner, "*");
      continue;
    }

    if (tag === "A") {
      const href =
        el.dataset?.saLink || el.getAttribute("href") || "https://";
      const inner = serializeChildNodesToMarkdown(el).trim();
      out += inner ? `[${inner}](${href})` : "";
      continue;
    }

    if (tag === "DIV" || tag === "P") {
      if (out.length > 0 && !out.endsWith("\n")) {
        out += "\n";
      }
      const blockInner = serializeChildNodesToMarkdown(el).replace(/\n$/, "");
      out += blockInner;
      continue;
    }

    out += serializeChildNodesToMarkdown(el);
  }

  return out;
}

export function editableDomToMarkdown(root: HTMLElement): string {
  const raw = serializeChildNodesToMarkdown(root);
  // Strip a single trailing browser-sentinel newline if the user didn't add double newlines
  return raw.replace(/\r\n/g, "\n").replace(/\n$/, "");
}

function findAncestorTag(
  node: Node | null,
  stopAt: HTMLElement,
  tags: string[]
): HTMLElement | null {
  let cur: Node | null = node;
  while (cur && cur !== stopAt) {
    if (cur.nodeType === Node.ELEMENT_NODE) {
      const el = cur as HTMLElement;
      if (tags.includes(el.tagName.toUpperCase())) {
        return el;
      }
    }
    cur = cur.parentNode;
  }
  return null;
}

export function VisualRichTextField({
  value,
  onChange,
  placeholder,
  minRows = 2,
  singleLine = false,
  className = "",
  onActiveControllerChange,
  onEnterKey,
  onBackspaceEmpty,
  dataAttr,
}: {
  value: string;
  onChange: (nextMarkdown: string) => void;
  placeholder?: string;
  minRows?: number;
  singleLine?: boolean;
  className?: string;
  onActiveControllerChange?: (
    ctrl: ActiveVisualRichFieldController | null
  ) => void;
  onEnterKey?: () => void;
  onBackspaceEmpty?: () => void;
  dataAttr?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const lastEmittedRef = useRef<string>(value);
  const savedRangeRef = useRef<Range | null>(null);
  const [isEmpty, setIsEmpty] = useState<boolean>(() => !value);

  const saveCurrentRange = () => {
    const el = ref.current;
    const sel = window.getSelection();
    if (!el || !sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (el.contains(range.commonAncestorContainer)) {
      savedRangeRef.current = range.cloneRange();
    }
  };

  const restoreSavedRange = (): Range | null => {
    const el = ref.current;
    if (!el) return null;
    el.focus({ preventScroll: true });
    const sel = window.getSelection();
    if (!sel) return null;
    if (
      savedRangeRef.current &&
      el.contains(savedRangeRef.current.commonAncestorContainer)
    ) {
      sel.removeAllRanges();
      sel.addRange(savedRangeRef.current);
      return savedRangeRef.current;
    }
    if (sel.rangeCount > 0) {
      const r = sel.getRangeAt(0);
      if (el.contains(r.commonAncestorContainer)) return r;
    }
    const endRange = document.createRange();
    endRange.selectNodeContents(el);
    endRange.collapse(false);
    sel.removeAllRanges();
    sel.addRange(endRange);
    savedRangeRef.current = endRange.cloneRange();
    return endRange;
  };

  const emitFromDom = () => {
    const el = ref.current;
    if (!el) return;
    const nextMd = editableDomToMarkdown(el);
    lastEmittedRef.current = nextMd;
    setIsEmpty(!nextMd.trim() && !el.querySelector("[data-sa-icon]"));
    onChange(nextMd);
  };

  // Sync incoming value -> DOM ONLY on initial mount or when value changes externally
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const nextHtml = markdownToEditableHtml(value || "");
    if (value !== lastEmittedRef.current || el.innerHTML === "" && Boolean(value)) {
      lastEmittedRef.current = value || "";
      el.innerHTML = nextHtml;
      setIsEmpty(!(value || "").trim());
    } else if (!value && el.innerHTML !== "") {
      lastEmittedRef.current = "";
      el.innerHTML = "";
      setIsEmpty(true);
    }
  }, [value]);

  const buildController = (): ActiveVisualRichFieldController => ({
    element: ref.current!,
    toggleBold: () => {
      restoreSavedRange();
      document.execCommand("bold");
      saveCurrentRange();
      emitFromDom();
    },
    toggleItalic: () => {
      restoreSavedRange();
      document.execCommand("italic");
      saveCurrentRange();
      emitFromDom();
    },
    toggleCode: () => {
      const el = ref.current;
      if (!el) return;
      const range = restoreSavedRange();
      if (!range) return;
      const sel = window.getSelection();
      const existingCode = findAncestorTag(
        range.commonAncestorContainer,
        el,
        ["CODE"]
      );
      if (existingCode) {
        const textNode = document.createTextNode(
          existingCode.textContent || ""
        );
        existingCode.parentNode?.replaceChild(textNode, existingCode);
        if (sel) {
          const nextRange = document.createRange();
          nextRange.selectNodeContents(textNode);
          sel.removeAllRanges();
          sel.addRange(nextRange);
          savedRangeRef.current = nextRange.cloneRange();
        }
        emitFromDom();
        return;
      }

      const selectedText = range.toString();
      const codeEl = document.createElement("code");
      codeEl.className = CODE_PILL_CLASSES;
      codeEl.textContent = selectedText || "code";
      range.deleteContents();
      range.insertNode(codeEl);

      // Add a trailing hair-space / regular space if at the very end so typing after `code` exits the pill cleanly
      if (!codeEl.nextSibling) {
        codeEl.parentNode?.appendChild(document.createTextNode(" "));
      }

      if (sel) {
        const nextRange = document.createRange();
        nextRange.selectNodeContents(codeEl);
        sel.removeAllRanges();
        sel.addRange(nextRange);
        savedRangeRef.current = nextRange.cloneRange();
      }
      emitFromDom();
    },
    applyLink: (url: string) => {
      const el = ref.current;
      const cleanUrl = (url || "").trim();
      if (!el || !cleanUrl) return;
      const range = restoreSavedRange();
      if (!range) return;
      const sel = window.getSelection();
      const existingLink = findAncestorTag(
        range.commonAncestorContainer,
        el,
        ["A"]
      );
      if (existingLink) {
        existingLink.setAttribute("href", cleanUrl);
        existingLink.dataset.saLink = cleanUrl;
        emitFromDom();
        return;
      }
      const selectedText = range.toString() || cleanUrl;
      const anchor = document.createElement("a");
      anchor.href = cleanUrl;
      anchor.dataset.saLink = cleanUrl;
      anchor.className = LINK_CLASSES;
      anchor.textContent = selectedText;
      range.deleteContents();
      range.insertNode(anchor);
      if (sel) {
        const nextRange = document.createRange();
        nextRange.setStartAfter(anchor);
        nextRange.collapse(true);
        sel.removeAllRanges();
        sel.addRange(nextRange);
        savedRangeRef.current = nextRange.cloneRange();
      }
      emitFromDom();
    },
    insertIcon: (iconName: string) => {
      const el = ref.current;
      if (!el || !iconName) return;
      const range = restoreSavedRange();
      if (!range) return;
      const sel = window.getSelection();
      const cleanIcon = iconName.toLowerCase();
      const span = document.createElement("span");
      span.contentEditable = "false";
      span.dataset.saIcon = cleanIcon;
      span.className = ICON_CLASSES;
      span.textContent = cleanIcon;
      const trailingSpace = document.createTextNode(" ");
      range.deleteContents();
      range.insertNode(trailingSpace);
      range.insertNode(span);
      if (sel) {
        const nextRange = document.createRange();
        nextRange.setStartAfter(trailingSpace);
        nextRange.collapse(true);
        sel.removeAllRanges();
        sel.addRange(nextRange);
        savedRangeRef.current = nextRange.cloneRange();
      }
      emitFromDom();
    },
    getActiveMarks: () => {
      const el = ref.current;
      const sel = window.getSelection();
      if (!el || !sel || sel.rangeCount === 0) {
        return { bold: false, italic: false, code: false, link: false };
      }
      const node = sel.anchorNode;
      if (!node || !el.contains(node)) {
        return { bold: false, italic: false, code: false, link: false };
      }
      return {
        bold: Boolean(
          document.queryCommandState?.("bold") ||
            findAncestorTag(node, el, ["STRONG", "B"])
        ),
        italic: Boolean(
          document.queryCommandState?.("italic") ||
            findAncestorTag(node, el, ["EM", "I"])
        ),
        code: Boolean(findAncestorTag(node, el, ["CODE"])),
        link: Boolean(findAncestorTag(node, el, ["A"])),
      };
    },
  });

  useEffect(() => {
    const handleSelectionChange = () => {
      const el = ref.current;
      if (!el || document.activeElement !== el) return;
      saveCurrentRange();
      onActiveControllerChange?.(buildController());
    };
    document.addEventListener("selectionchange", handleSelectionChange);
    return () =>
      document.removeEventListener("selectionchange", handleSelectionChange);
  });

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (!el) return;

    if (e.ctrlKey || e.metaKey) {
      const key = e.key.toLowerCase();
      if (key === "b") {
        e.preventDefault();
        e.stopPropagation();
        buildController().toggleBold();
        return;
      }
      if (key === "i") {
        e.preventDefault();
        e.stopPropagation();
        buildController().toggleItalic();
        return;
      }
      if (key === "e") {
        e.preventDefault();
        e.stopPropagation();
        buildController().toggleCode();
        return;
      }
    }

    // Allow ArrowRight or Escape at end of inline <code> pill to step outside the code pill cleanly
    if (e.key === "ArrowRight" || e.key === "Escape") {
      const sel = window.getSelection();
      if (sel && sel.isCollapsed && sel.anchorNode) {
        const codeAncestor = findAncestorTag(sel.anchorNode, el, ["CODE"]);
        if (codeAncestor) {
          const atEnd =
            e.key === "Escape" ||
            sel.anchorOffset >= (sel.anchorNode.textContent?.length || 0);
          if (atEnd) {
            e.preventDefault();
            if (!codeAncestor.nextSibling) {
              codeAncestor.parentNode?.appendChild(
                document.createTextNode("\u200B")
              );
            }
            const outRange = document.createRange();
            outRange.setStartAfter(codeAncestor);
            outRange.collapse(true);
            sel.removeAllRanges();
            sel.addRange(outRange);
            savedRangeRef.current = outRange.cloneRange();
            return;
          }
        }
      }
    }

    if (e.key === "Backspace" && onBackspaceEmpty) {
      const currentMd = editableDomToMarkdown(el);
      if (!currentMd) {
        e.preventDefault();
        onBackspaceEmpty();
        return;
      }
    }

    if (e.key === "Enter") {
      if (singleLine && onEnterKey) {
        e.preventDefault();
        onEnterKey();
        return;
      }
      if (singleLine) {
        e.preventDefault();
        return;
      }
      // Insert clean <br> line break instead of browser-specific <div><br></div> blocks
      e.preventDefault();
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return;
      const range = sel.getRangeAt(0);
      range.deleteContents();
      const br = document.createElement("br");
      range.insertNode(br);

      // Browser contentEditable quirk: a trailing <br> at the very end of a container needs a second sentinel <br> to move the caret visibly onto the new line
      const needsSentinel =
        !br.nextSibling ||
        (br.nextSibling.nodeType === Node.TEXT_NODE &&
          !(br.nextSibling.nodeValue || ""));
      if (needsSentinel) {
        const sentinel = document.createElement("br");
        br.parentNode?.insertBefore(sentinel, br.nextSibling);
      }

      const nextRange = document.createRange();
      nextRange.setStartAfter(br);
      nextRange.collapse(true);
      sel.removeAllRanges();
      sel.addRange(nextRange);
      savedRangeRef.current = nextRange.cloneRange();
      emitFromDom();
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    e.preventDefault();
    const plain = e.clipboardData.getData("text/plain") || "";
    if (!plain) return;
    const sanitizedText = singleLine
      ? plain.replace(/\r?\n+/g, " ")
      : plain.replace(/\r\n/g, "\n");
    const htmlFragment = markdownToEditableHtml(sanitizedText);
    document.execCommand("insertHTML", false, htmlFragment);
    saveCurrentRange();
    emitFromDom();
  };

  const handleBlur = () => {
    const el = ref.current;
    if (!el) return;
    // If the user hand-typed raw **bold** or `code` markdown markers, render them into visual spans on blur!
    const md = editableDomToMarkdown(el).replace(/\u200B/g, "");
    if (/(\*\*[^*\n]+\*\*|`[^`\n]+`|\[ICON:[a-zA-Z0-9_-]+\])/i.test(md)) {
      const rendered = markdownToEditableHtml(md);
      if (el.innerHTML !== rendered) {
        el.innerHTML = rendered;
      }
    }
    lastEmittedRef.current = md;
    setIsEmpty(!md.trim() && !el.querySelector("[data-sa-icon]"));
    if (md !== value) {
      onChange(md);
    }
  };

  const minHeightPx = singleLine ? 20 : Math.max(1, minRows) * 21;

  return (
    <div className="relative w-full min-w-0">
      {isEmpty && placeholder && (
        <span className="pointer-events-none select-none absolute left-0 top-0 text-[var(--subtext)] opacity-50 text-xs sm:text-[13px] leading-relaxed truncate max-w-full">
          {placeholder}
        </span>
      )}
      <div
        ref={ref}
        role="textbox"
        aria-multiline={!singleLine}
        contentEditable
        suppressContentEditableWarning
        data-step-input={dataAttr}
        onFocus={() => {
          saveCurrentRange();
          onActiveControllerChange?.(buildController());
        }}
        onKeyUp={saveCurrentRange}
        onMouseUp={saveCurrentRange}
        onInput={() => {
          saveCurrentRange();
          emitFromDom();
        }}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        onBlur={handleBlur}
        style={{ minHeight: `${minHeightPx}px` }}
        className={`w-full outline-none whitespace-pre-wrap break-words ${className}`}
      />
    </div>
  );
}
