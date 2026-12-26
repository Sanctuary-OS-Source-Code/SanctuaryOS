import { DispatchPollData } from "../universal/DispatchPollAndMeta";
import { getReleaseBaseUrl } from "../../supabase";

export const LEGACY_BLOG_BROADCAST_TITLE = "[KEEPERS_RELEASE_NOTES_BLOG]";
export const PUBLIC_POST_BROADCAST_TITLE = "[KEEPERS_RELEASE_POST_PUBLIC]";
export const DEV_POST_BROADCAST_TITLE = "[KEEPERS_RELEASE_POST_DEV]";
export const PUBLIC_CHANGELOG_BROADCAST_CATEGORY = "ReleaseChangelog_Public";
export const DEV_CHANGELOG_BROADCAST_CATEGORY = "ReleaseChangelog_Dev";
export const PUBLIC_ARCHIVE_BROADCAST_CATEGORY = "ReleaseArchive_Public";
export const DEV_ARCHIVE_BROADCAST_CATEGORY = "ReleaseArchive_Dev";

const _releaseBase = getReleaseBaseUrl();
export const GITHUB_RELEASES_WEB_URL = _releaseBase;
export const GITHUB_WEB_DEV_RELEASE_URL = _releaseBase ? `${_releaseBase}/tag/dev-latest` : "";

export interface KeepersReleasePostRecord {
  id: string | null;
  title: string;
  summary: string;
  version: string;
  releaseDate: string;
  platform: string;
  imageUrl: string;
  codeSnippet: string;
  pollData: DispatchPollData | null;
  body: string;
  archivedChangelog?: string;
  publishedAt?: string;
}

export interface KeepersReleaseArchiveEntry {
  key: string;
  dbRowId: string | null;
  channel: "stable" | "dev";
  version: string;
  releaseDate: string;
  title: string;
  summary: string;
  platform: string;
  imageUrl: string;
  codeSnippet: string;
  postBody: string;
  changelogMarkdown: string;
  publishedAt: string;
}

export function stripEmojiPrefix(text: string): string {
  return text.replace(/^[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\s]+/u, "").trim();
}

export const POST_BUILDER_COMMENT_PREFIX = "<!-- SANCTUARY_POST_BUILDER_JSON:";
const POST_BUILDER_COMMENT_REGEX =
  /\n*<!--\s*SANCTUARY_POST_BUILDER_JSON:\s*([\s\S]*?)\s*-->\s*$/i;

export function stripPostBuilderComment(markdown: string): string {
  return (markdown || "").replace(POST_BUILDER_COMMENT_REGEX, "").trim();
}

export function computePostBuilderBodySig(cleanBody: string): number {
  const normalized = (cleanBody || "").replace(/\r\n/g, "\n").trim();
  let hash = normalized.length;
  for (let i = 0; i < normalized.length; i += 3) {
    hash = (hash * 31 + normalized.charCodeAt(i)) >>> 0;
  }
  return hash;
}

export function cleanPostBodyForViewer(markdown: string): string {
  const withoutBuilder = stripPostBuilderComment(markdown || "");
  const withoutMeta = withoutBuilder.replace(
    /<!--\s*(?:SANCTUARY_)?RELEASE_META:\s*\{[\s\S]*?\}\s*-->/gi,
    ""
  );
  const withoutComments = withoutMeta
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/^\s*"?\s*\}\s*-->\s*$/gm, "");
  const lines = withoutComments.split(/\r?\n/);
  const cleaned: string[] = [];
  let skippedTopHeading = false;
  let inTableOfContents = false;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (
      !skippedTopHeading &&
      i < 6 &&
      ((/^\\?#\s+[^#]/.test(trimmed) && trimmed.length <= 110) ||
        /^\\?##\s+\*".*"\*\s*$/.test(trimmed))
    ) {
      skippedTopHeading = true;
      continue;
    }
    if (
      i < 6 &&
      (/^\\?##\s+\*".*"\*\s*$/.test(trimmed) ||
        (skippedTopHeading && /^\\?###\s+/.test(trimmed)))
    ) {
      continue;
    }
    if (
      i < 14 &&
      /^(?:>\s*)*\*\*(?:Release Date|Date|Version|Document Version|Last Updated|Effective Date|Classification|Scope):/i.test(
        trimmed
      )
    ) {
      const strippedMeta = trimmed
        .replace(
          /(?:>\s*)?\*\*(?:Release Date|Date|Version|Document Version|Last Updated|Effective Date|Classification|Scope):\*\*\s*[^>\n]+/gi,
          ""
        )
        .replace(/^[>\s•|—–-]+/, "")
        .trim();
      if (strippedMeta && /^(?:This|Sanctuary|By\s)/i.test(strippedMeta)) {
        cleaned.push(strippedMeta);
      }
      continue;
    }
    if (i < 16 && /^\\?#{1,3}\s+table\s+of\s+contents\b/i.test(trimmed)) {
      inTableOfContents = true;
      continue;
    }
    if (inTableOfContents) {
      if (!trimmed || trimmed === "---" || /^\d+\.\s+/.test(trimmed) || /^[*-]\s+/.test(trimmed)) {
        if (trimmed === "---") {
          inTableOfContents = false;
        }
        continue;
      }
      inTableOfContents = false;
    }
    // If a long intro paragraph at the top was accidentally formatted as a # heading in TipTap, strip the leading # prefix
    if (i < 6 && /^[\s\u200B\uFEFF#*\\]*#+\s+/.test(trimmed) && trimmed.length > 110) {
      cleaned.push(trimmed.replace(/^[\s\u200B\uFEFF#\\]+/, ""));
      continue;
    }
    // Strip standalone or inline asset:// link lines (rendered separately in Attached Nexus Assets section)
    const withoutAssets = lines[i].replace(
      /(?:\\?\[ICON:[a-zA-Z0-9_-]+\\?\]\s*)?\\?\[((?:\\?\[ICON:[a-zA-Z0-9_-]+\\?\]|[^\]])+?)\\?\]\(asset:\/\/[^)]+\)/gi,
      ""
    );
    if (lines[i].includes("asset://") && !withoutAssets.trim()) {
      continue;
    }
    cleaned.push(withoutAssets);
  }

  return cleaned.join("\n").replace(/^\s*---\s*\n/, "").trim();
}

function isLikelyEditorialProse(text: string): boolean {
  const trimmed = (text || "").trim();
  if (!trimmed) return false;
  if (trimmed.length >= 90) return true;
  // Two or more sentence boundaries indicates prose rather than a terse bullet tag
  const sentences = trimmed.split(/(?<=[.!?])\s+/).filter(Boolean);
  return sentences.length >= 2 && trimmed.length >= 55;
}

/**
 * Formats markdown for `View • Broadcast` / `View • Post` (`MarkdownRenderer`) so posts authored
 * in `View • Visual` (which serializes sections and 2-column cards as `- **Title:** Body...` and
 * nested `  - **Sub-Card:** Body...`) render as clean editorial headings & paragraphs instead of
 * giant nested `<ul><li>` bullet walls—while keeping genuine short bullet checklists intact.
 */
export function formatStructuredPostForBroadcastProse(markdown: string): string {
  const cleaned = cleanPostBodyForViewer(markdown);
  if (!cleaned) return "";

  const lines = cleaned.split(/\r?\n/);
  const output: string[] = [];
  let inFence = false;
  let idx = 0;

  while (idx < lines.length) {
    const line = lines[idx];
    const trimmed = line.trim();

    if (/^```/.test(trimmed)) {
      inFence = !inFence;
      output.push(line);
      idx++;
      continue;
    }

    if (inFence) {
      output.push(line);
      idx++;
      continue;
    }

    const isTopUnorderedBullet = /^\s{0,1}[*-]\s+/.test(line);
    if (!isTopUnorderedBullet) {
      output.push(line);
      idx++;
      continue;
    }

    // Collect a contiguous top-level unordered bullet group (including any indented sub-bullets / continuations)
    const groupLines: string[] = [line];
    idx++;
    while (idx < lines.length) {
      const nextLine = lines[idx];
      const nextTrimmed = nextLine.trim();
      if (/^```/.test(nextTrimmed)) break;

      if (!nextTrimmed) {
        let lookahead = "";
        for (let j = idx + 1; j < lines.length; j++) {
          if (lines[j].trim()) {
            lookahead = lines[j];
            break;
          }
        }
        if (/^\s{2,}(?:[*-]|\d+\.)\s+/.test(lookahead)) {
          idx++;
          continue;
        }
        break;
      }

      if (/^\s{0,1}(?:[*-]|\d+\.)\s+/.test(nextLine) || /^\\?#{1,4}\s+/.test(nextTrimmed) || nextTrimmed === "---") {
        break;
      }

      groupLines.push(nextLine);
      idx++;
    }

    const mainExtracted = extractBulletTitleAndRest(groupLines[0]);
    const hasSubBullets = groupLines.slice(1).some((l) => /^\s{2,}(?:[*-]|\d+\.)\s+/.test(l));

    if (!mainExtracted) {
      // Check if it's a long untitled prose bullet from Visual Builder (`- Long multi-sentence paragraph...`)
      const strippedSingle = groupLines
        .map((l) => l.replace(/^\s{0,1}[*-]\s+/, "").trim())
        .join(" ")
        .trim();
      if (!hasSubBullets && strippedSingle.length >= 160) {
        output.push("", strippedSingle, "");
      } else {
        output.push(...groupLines);
      }
      continue;
    }

    // Split groupLines into main continuation + indented sub-bullet groups
    const mainCont: string[] = [];
    const subGroups: string[][] = [];
    let curSub: string[] | null = null;
    for (let k = 1; k < groupLines.length; k++) {
      const gl = groupLines[k];
      if (/^\s{2,}(?:[*-]|\d+\.)\s+/.test(gl)) {
        if (curSub) subGroups.push(curSub);
        curSub = [gl];
      } else if (curSub) {
        curSub.push(gl);
      } else {
        mainCont.push(gl.trim());
      }
    }
    if (curSub) subGroups.push(curSub);

    const mainBody = [mainExtracted.rest, ...mainCont].filter(Boolean).join(" ").trim();
    const parsedSubEntries = subGroups.map((sg) => {
      const ext = extractBulletTitleAndRest(sg[0]);
      const orderedMatch = sg[0].match(/^\s*(\d+\.)\s+/);
      const rawSubRest = ext
        ? [ext.rest, ...sg.slice(1).map((s) => s.replace(/^\s*(?:[*-]|\d+\.)\s+/, "").trim())]
            .filter(Boolean)
            .join(" ")
            .trim()
        : sg
            .map((s) => s.replace(/^\s*(?:[*-]|\d+\.)\s+/, "").trim())
            .filter(Boolean)
            .join(" ")
            .trim();
      return {
        rawLines: sg,
        orderedPrefix: !ext && orderedMatch ? orderedMatch[1] : "",
        title: ext?.title || "",
        body: rawSubRest,
      };
    });

    const subsHaveStructuredCards =
      parsedSubEntries.length > 0 &&
      parsedSubEntries.some(
        (s) =>
          (Boolean(s.title) && s.body.length >= 25) ||
          isLikelyEditorialProse(s.body)
      );

    if (hasSubBullets && (subsHaveStructuredCards || isLikelyEditorialProse(mainBody))) {
      // Render parent card as an editorial section heading + lead paragraph
      if (mainExtracted.title) {
        output.push("", `## ${mainExtracted.title}`, "");
      }
      if (mainBody) {
        output.push(mainBody, "");
      }

      const subsAreLongArticleBlocks =
        parsedSubEntries.length > 0 &&
        parsedSubEntries.every(
          (s) =>
            (Boolean(s.title) && s.title.length <= 68 && s.body.length >= 120) ||
            s.body.length >= 165
        );

      if (subsAreLongArticleBlocks) {
        // Multi-sentence deep-dive sub-cards (e.g. "For players just looking to play the game")
        for (const sub of parsedSubEntries) {
          if (sub.title && sub.body) {
            output.push(`### ${sub.title}`, "", sub.body, "");
          } else if (sub.title) {
            output.push(`### ${sub.title}`, "");
          } else if (sub.body) {
            output.push(sub.body, "");
          }
        }
      } else {
        // Callout / Q&A / Sanity-Check sub-items: render as crisp bold lead-in paragraphs (zero bullet dots, zero giant h3 headers!)
        let prevWasOrdered = false;
        for (const sub of parsedSubEntries) {
          if (sub.title && sub.body) {
            if (prevWasOrdered) output.push("");
            prevWasOrdered = false;
            const hasTerminalPunct = /[.!?:]$/.test(sub.title.trim());
            const formattedLead = hasTerminalPunct
              ? `**${sub.title.trim()}**`
              : `**${sub.title.trim()} —**`;
            output.push(`${formattedLead} ${sub.body.trim()}`, "");
          } else if (sub.title) {
            if (prevWasOrdered) output.push("");
            prevWasOrdered = false;
            output.push(`**${sub.title.trim()}**`, "");
          } else if (sub.body && sub.orderedPrefix) {
            output.push(`${sub.orderedPrefix} ${sub.body.trim()}`);
            prevWasOrdered = true;
          } else if (sub.body) {
            if (prevWasOrdered) output.push("");
            prevWasOrdered = false;
            output.push(sub.body.trim(), "");
          }
        }
        if (prevWasOrdered) output.push("");
      }
      continue;
    }

    if (!hasSubBullets && isLikelyEditorialProse(mainBody)) {
      if (mainExtracted.title.length <= 65 && mainBody.length >= 150) {
        output.push("", `### ${mainExtracted.title}`, "", mainBody, "");
      } else {
        const hasTerminalPunct = /[.!?:]$/.test(mainExtracted.title.trim());
        const formattedLead = hasTerminalPunct
          ? `**${mainExtracted.title.trim()}**`
          : `**${mainExtracted.title.trim()} —**`;
        output.push("", `${formattedLead} ${mainBody}`, "");
      }
      continue;
    }

    output.push(...groupLines);
  }

  return output
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export type VisualBlockSpan = "auto" | "full" | "half";
export type VisualBlockVariant = "default" | "info" | "tip" | "warning" | "danger";

export interface ParsedReleaseSubItem {
  title: string;
  icon?: string;
  body: string;
  span?: VisualBlockSpan;
  variant?: VisualBlockVariant;
  steps?: string[];
  codeBlock?: string;
  subItems?: ParsedReleaseSubItem[];
}

export interface ParsedReleaseCard {
  title: string;
  icon?: string;
  paragraphs: string[];
  span?: VisualBlockSpan;
  variant?: VisualBlockVariant;
  steps?: string[];
  subItems?: ParsedReleaseSubItem[];
  imageUrl?: string;
  codeBlock?: string;
}

export interface ParsedReleaseSection {
  title: string;
  icon?: string;
  description?: string;
  cards: ParsedReleaseCard[];
  images?: string[];
}

export interface ParsedVisualPostDoc {
  introTitle: string;
  introIcon?: string;
  intro: string;
  introImages?: string[];
  sections: ParsedReleaseSection[];
}

/**
 * Shared 1:1 row-major column span resolver for both StructuredPostSectionsBuilder and StructuredReleaseNotesView.
 * Explicit `span: "full"` or `span: "half"` ALWAYS wins over automatic heuristics.
 */
export function resolveOrderedCardSpans(cards: ParsedReleaseCard[]): boolean[] {
  const naturalFullFlags = cards.map((card, idx) => {
    if (card.span === "full") return true;
    if (card.span === "half") return false;
    const hasSubs = Boolean(card.subItems && card.subItems.length > 0);
    const hasCode = Boolean(card.codeBlock && card.codeBlock.trim());
    const hasSteps = Boolean(card.steps && card.steps.length > 0);
    const isFlatTableRowCard =
      hasSubs &&
      (card.paragraphs?.length || 0) === 0 &&
      !hasCode &&
      !hasSteps &&
      card.subItems!.length <= 4 &&
      card.subItems!.every(
        (sub) =>
          Boolean(sub.title?.trim()) &&
          !sub.subItems?.length &&
          !sub.codeBlock &&
          (!sub.steps || sub.steps.length === 0)
      );
    const isUntitledMultiPara =
      !card.title?.trim() && (card.paragraphs?.length || 0) > 1;
    const isStandaloneUntitledCard =
      !card.title?.trim() &&
      !card.icon &&
      !hasSubs &&
      idx > 0 &&
      cards
        .slice(0, idx)
        .some(
          (prev) =>
            Boolean(prev.title?.trim()) || Boolean(prev.subItems?.length)
        );
    return (
      (hasSubs && !isFlatTableRowCard) ||
      hasCode ||
      isUntitledMultiPara ||
      isStandaloneUntitledCard
    );
  });

  const resolved: boolean[] = [];
  let colCursor = 0;
  for (let idx = 0; idx < cards.length; idx++) {
    const explicit = cards[idx]?.span;
    if (explicit === "full") {
      resolved.push(true);
      colCursor = 0;
      continue;
    }
    if (explicit === "half") {
      resolved.push(false);
      colCursor = (colCursor + 1) % 2;
      continue;
    }
    if (naturalFullFlags[idx]) {
      resolved.push(true);
      colCursor = 0;
    } else {
      const nextIsFull =
        idx + 1 < cards.length ? naturalFullFlags[idx + 1] : true;
      const nextExplicitHalf =
        idx + 1 < cards.length && cards[idx + 1]?.span === "half";
      if (colCursor === 0 && nextIsFull && !nextExplicitHalf) {
        resolved.push(true);
        colCursor = 0;
      } else {
        resolved.push(false);
        colCursor = (colCursor + 1) % 2;
      }
    }
  }
  return resolved;
}

function isNaturalFullWidthSubItem(
  sub: ParsedReleaseSubItem,
  allSiblings: ParsedReleaseSubItem[]
): boolean {
  if (sub.subItems && sub.subItems.length > 0) return true;
  if (sub.codeBlock && sub.codeBlock.trim()) return true;
  if (sub.steps && sub.steps.some((s) => s.trim())) return true;
  if (sub.variant && sub.variant !== "default") return true;

  const cleanTitle = (sub.title || "").trim();
  // Untitled bullet/step lines inside a mixed group of titled explanations should stack cleanly full-width instead of pairing next to a 7-line titled block
  if (!cleanTitle) {
    const hasTitledSiblings = allSiblings.some((sib) =>
      Boolean(sib.title?.trim())
    );
    if (hasTitledSiblings) return true;
  }

  if (
    /^(?:hard rule|rule of thumb|warning|important|caution|critical|bottom line|key takeaway|takeaway|what actually happened)\b/i.test(
      cleanTitle
    )
  ) {
    return true;
  }

  return false;
}

export function resolveOrderedSubItemSpans(
  subItems: ParsedReleaseSubItem[]
): boolean[] {
  if (!subItems || subItems.length === 0) return [];
  if (subItems.length === 1) {
    return [subItems[0]?.span !== "half"];
  }
  const naturalFullFlags = subItems.map((sub) => {
    if (sub.span === "full") return true;
    if (sub.span === "half") return false;
    return isNaturalFullWidthSubItem(sub, subItems);
  });

  const resolved: boolean[] = [];
  let colCursor = 0;
  for (let idx = 0; idx < subItems.length; idx++) {
    const explicit = subItems[idx]?.span;
    if (explicit === "full") {
      resolved.push(true);
      colCursor = 0;
      continue;
    }
    if (explicit === "half") {
      resolved.push(false);
      colCursor = (colCursor + 1) % 2;
      continue;
    }
    if (naturalFullFlags[idx]) {
      resolved.push(true);
      colCursor = 0;
    } else {
      const nextIsFull =
        idx + 1 < subItems.length ? naturalFullFlags[idx + 1] : true;
      const nextExplicitHalf =
        idx + 1 < subItems.length && subItems[idx + 1]?.span === "half";
      if (colCursor === 0 && nextIsFull && !nextExplicitHalf) {
        resolved.push(true);
        colCursor = 0;
      } else {
        resolved.push(false);
        colCursor = (colCursor + 1) % 2;
      }
    }
  }
  return resolved;
}

export function extractHeadingIconAndTitle(raw: string): {
  icon?: string;
  title: string;
} {
  let extractedIcon: string | undefined;
  const withoutIcon = (raw || "").replace(
    /\\?\[ICON:([a-zA-Z0-9_-]+)\\?\]/gi,
    (_, iconName) => {
      if (!extractedIcon) extractedIcon = String(iconName).toLowerCase();
      return "";
    }
  );
  return {
    icon: extractedIcon,
    title: cleanHeadingTitle(withoutIcon),
  };
}

export function decodeMarkdownHtmlEntities(raw: string): string {
  return (raw || "")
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

export function normalizeLatexArrows(text: string): string {
  return decodeMarkdownHtmlEntities(text || "")
    .replace(/\$*\\+rightleftarrows\$*/gi, "⇄")
    .replace(/\$*\\+leftrightarrow\$*/gi, "↔")
    .replace(/\$*\\+rightarrow\$*/gi, "→")
    .replace(/\$*\\+leftarrow\$*/gi, "←");
}

export function cleanHeadingTitle(raw: string): string {
  return stripEmojiPrefix(
    normalizeLatexArrows(raw || "")
      .replace(/\\?\[ICON:[a-zA-Z0-9_-]+\\?\]/gi, "")
      .replace(/^[\s\u200B\uFEFF#*\\-]+/, "")
      .replace(/\\+$/, "")
      .replace(/\*\*/g, "")
      .replace(/\*/g, "")
      .replace(/`/g, "")
      .replace(/^\d+\.\s+/, "")
      .replace(/[:—–-]+\s*$/, "")
      .trim()
  );
}

export function cleanCardTitle(raw: string): string {
  const cleaned = normalizeLatexArrows(raw || "")
    .replace(
      /\((?:[^()]*?(?:src\/|src-tauri\/|\.github\/|supabase\/|[A-Za-z0-9_/-]+\.(?:rs|tsx?|sql|css|yml)\b|keeper_heuristic|compliance_tier|tier2_hashes|schema_os)[^()]*)\)/gi,
      ""
    )
    .replace(/\\?\[ICON:([a-zA-Z0-9_-]+)\\?\]/gi, "[ICON:$1]")
    .replace(/\*\*/g, "")
    .replace(/\*/g, "")
    .replace(/`/g, "")
    .replace(/^\d+\.\s+/, "")
    .replace(/[:—–-]+\s*$/, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  return stripEmojiPrefix(cleaned);
}

export function extractCardIconAndTitle(rawTitle: string): {
  icon?: string;
  title: string;
} {
  let extractedIcon: string | undefined;
  const withoutIcon = (rawTitle || "")
    .replace(/\\?\[ICON:([a-zA-Z0-9_-]+)\\?\]/gi, (_, iconName) => {
      if (!extractedIcon) extractedIcon = String(iconName).toLowerCase();
      return "";
    })
    .replace(/\s{2,}/g, " ")
    .trim();
  return {
    icon: extractedIcon,
    title: withoutIcon,
  };
}

export function extractImagesFromLine(raw: string): {
  images: string[];
  textWithoutImages: string;
} {
  const images: string[] = [];
  const textWithoutImages = (raw || "").replace(
    /!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/gi,
    (_, url) => {
      images.push(String(url).trim());
      return "";
    }
  );
  return { images, textWithoutImages };
}

export function cleanCardParagraph(raw: string): string {
  return normalizeLatexArrows(raw || "")
    .replace(/^\s*(?:[*-]|\d+\.)\s+/, "")
    .replace(/^[\s\u200B\uFEFF#\\]+/, "")
    .replace(/\\+$/, "")
    .replace(/^\*\*([^*]+)\*\*$/, "$1")
    .replace(
      /(?:\\?\[ICON:[a-zA-Z0-9_-]+\\?\]\s*)?\\?\[((?:\\?\[ICON:[a-zA-Z0-9_-]+\\?\]|[^\]])+?)\\?\]\(asset:\/\/[^)]+\)/gi,
      ""
    )
    .replace(/!\[[^\]]*\]\([^)]+\)/g, "")
    .replace(/\\?\[ICON:([a-zA-Z0-9_-]+)\\?\]/gi, "[ICON:$1]")
    .replace(
      /\((?:[^()]*?(?:src\/|src-tauri\/|\.github\/|supabase\/|[A-Za-z0-9_/-]+\.(?:rs|tsx?|sql|css|yml)\b|keeper_heuristic|compliance_tier|tier2_hashes|schema_os)[^()]*)\)/gi,
      ""
    )
    .replace(/(?!\[ICON:)\[([^\]]+)\]\((?!asset:\/\/)[^)]+\)/gi, "$1")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/^[\s\u200B\uFEFF#\\]+/, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function extractBulletTitleAndRest(rawLine: string): { title: string; rest: string } | null {
  const stripped = rawLine.replace(/^\s*(?:[*-]|\d+\.)\s+/, "").trim();
  if (!stripped.startsWith("**") && !stripped.startsWith("`")) {
    return null;
  }

  // Match up to the first `:**` or `**:` delimiter (handles split TipTap bold spans, "vs.", brackets `[REDACTED]`, `#`, parentheses, etc.)
  const colonMatch = stripped.match(/^(.{2,160}?)(?::\*\*|\*\*:)\s*(.*)$/);
  if (colonMatch) {
    const rawCandidate = colonMatch[1];
    const title = cleanCardTitle(rawCandidate);
    if (title) {
      return {
        title,
        rest: colonMatch[2].trim(),
      };
    }
  }

  const dashMatch = stripped.match(
    /^((?:\*\*[^*]+\*\*|`[^`]+`|\([^)]*\)|\[[^\]]*\]|\s)+?)\s+[—–-]\s+(.*)$/
  );
  if (dashMatch) {
    const title = cleanCardTitle(dashMatch[1]);
    if (title) {
      return {
        title,
        rest: dashMatch[2].trim(),
      };
    }
  }

  const simpleMatch = stripped.match(/^\*\*([^*]+?)\*\*\s*(?::|—|–|-)\s*(.*)$/);
  if (simpleMatch) {
    const title = cleanCardTitle(simpleMatch[1]);
    if (title) {
      return {
        title,
        rest: simpleMatch[2].trim(),
      };
    }
  }

  // Standalone bold heading bullet or glued bold prefix (`- **Discord**Change password...`)
  const gluedBoldPrefixMatch = stripped.match(
    /^\*\*([^*]{2,60}?)\*\*\s*:?\s+([A-Z][\s\S]+)$/
  ) || stripped.match(/^\*\*([^*]{2,40}?)\*\*([A-Z][\s\S]+)$/);
  if (gluedBoldPrefixMatch) {
    const candidate = cleanCardTitle(gluedBoldPrefixMatch[1]);
    if (candidate && !/[.!?]$/.test(candidate)) {
      return {
        title: candidate,
        rest: gluedBoldPrefixMatch[2].trim(),
      };
    }
  }

  // Standalone bold heading bullet (e.g. `- **Physical Copies / True Ownership**` followed by sub-bullets)
  const standaloneBoldMatch = stripped.match(/^\*\*([^*]{2,120}?)\*\*:?\s*$/);
  if (standaloneBoldMatch) {
    const title = cleanCardTitle(standaloneBoldMatch[1]);
    if (title) {
      return {
        title,
        rest: "",
      };
    }
  }

  return null;
}

function isExplicitStepListLine(rawLine: string): boolean {
  return /^\s*(?:\d+\.|[*-]\s+\[[ xX]\])\s+/.test(rawLine || "");
}

function cleanStepLineText(rawLine: string): string {
  const stripped = (rawLine || "")
    .replace(/^\s*(?:\d+\.|[*-]\s+\[[ xX]\]|[*-])\s+/, "")
    .trim();
  return cleanCardParagraph(stripped);
}

function isLeafStepGroup(group: string[]): boolean {
  if (!group || group.length === 0) return false;
  if (!isExplicitStepListLine(group[0])) return false;
  if (extractBulletTitleAndRest(group[0])) return false;
  const baseMatch = group[0].match(/^(\s*)(?:\d+\.|[*-]\s+\[[ xX]\])\s+/);
  const baseIndent = baseMatch ? baseMatch[1].length : 0;
  for (let i = 1; i < group.length; i++) {
    const childMatch = group[i].match(/^(\s+)(?:[*-]|\d+\.)\s+/);
    if (childMatch && childMatch[1].length > baseIndent) {
      return false;
    }
  }
  return true;
}

function isShortUntitledLeafSubItem(sub: ParsedReleaseSubItem): boolean {
  return (
    !sub.title?.trim() &&
    !sub.icon &&
    (!sub.variant || sub.variant === "default") &&
    !sub.codeBlock?.trim() &&
    (!sub.steps || sub.steps.length === 0) &&
    (!sub.subItems || sub.subItems.length === 0) &&
    Boolean(sub.body?.trim()) &&
    sub.body.trim().length <= 180
  );
}

function parseSubBulletGroupRecursive(
  group: string[],
  depth = 1
): ParsedReleaseSubItem | null {
  if (!group || group.length === 0) return null;
  const firstLine = group[0];
  const baseIndentMatch = firstLine.match(/^(\s*)(?:[*-]|\d+\.)\s+/);
  const baseIndent = baseIndentMatch ? baseIndentMatch[1].length : 2;

  let minChildIndent = Infinity;
  for (let i = 1; i < group.length; i++) {
    const m = group[i].match(/^(\s+)(?:[*-]|\d+\.)\s+/);
    if (m && m[1].length > baseIndent && m[1].length < minChildIndent) {
      minChildIndent = m[1].length;
    }
  }

  const continuation: string[] = [];
  const childGroups: string[][] = [];
  let curChild: string[] | null = null;

  for (let i = 1; i < group.length; i++) {
    const line = group[i];
    const trimmed = line.trim();
    if (!trimmed) continue;
    const childMatch = line.match(/^(\s+)(?:[*-]|\d+\.)\s+/);
    if (childMatch && childMatch[1].length > baseIndent) {
      if (depth < 2 && childMatch[1].length <= minChildIndent + 1) {
        if (curChild) childGroups.push(curChild);
        curChild = [line];
      } else if (curChild) {
        curChild.push(line);
      } else {
        continuation.push(trimmed.replace(/^(?:[*-]|\d+\.)\s+/, ""));
      }
    } else if (curChild) {
      curChild.push(line);
    } else {
      continuation.push(trimmed);
    }
  }
  if (curChild) childGroups.push(curChild);

  const firstExtracted = extractBulletTitleAndRest(firstLine);
  const joinedOwn = [firstLine.trim(), ...continuation].join(" ");
  const joinedExtracted =
    firstExtracted || childGroups.length > 0
      ? null
      : extractBulletTitleAndRest(joinedOwn);
  const rawTitle = firstExtracted?.title || joinedExtracted?.title || "";
  const parsedSubHeader = extractCardIconAndTitle(rawTitle);

  const rawBodyText = firstExtracted
    ? [firstExtracted.rest, ...continuation].filter(Boolean).join(" ").trim()
    : joinedExtracted
      ? joinedExtracted.rest
      : [firstLine.replace(/^\s*(?:[*-]|\d+\.)\s+/, "").trim(), ...continuation]
          .filter(Boolean)
          .join(" ")
          .trim();

  const cleanedSubBody = cleanCardParagraph(rawBodyText);
  const resolvedBody =
    parsedSubHeader.title &&
    cleanedSubBody.trim().toLowerCase() === parsedSubHeader.title.trim().toLowerCase()
      ? ""
      : cleanedSubBody;

  const extractedSteps: string[] = [];
  const remainingChildGroups: string[][] = [];
  for (const cg of childGroups) {
    if (depth < 2 && isLeafStepGroup(cg)) {
      const joinedStep = [
        cleanStepLineText(cg[0]),
        ...cg.slice(1).map((l) => cleanCardParagraph(l.trim())),
      ]
        .filter(Boolean)
        .join(" ")
        .trim();
      if (joinedStep) extractedSteps.push(joinedStep);
    } else {
      remainingChildGroups.push(cg);
    }
  }

  const nestedChildren =
    depth < 2 && remainingChildGroups.length > 0
      ? remainingChildGroups
          .map((cg) => parseSubBulletGroupRecursive(cg, depth + 1))
          .filter((item): item is ParsedReleaseSubItem => Boolean(item))
      : [];

  if (
    !parsedSubHeader.title &&
    !resolvedBody &&
    nestedChildren.length === 0 &&
    extractedSteps.length === 0
  ) {
    return null;
  }

  const normTitle = parsedSubHeader.title
    .replace(/[.:;!?—–-]+$/g, "")
    .trim()
    .toLowerCase();
  const normBody = resolvedBody
    .replace(/[.:;!?—–-]+$/g, "")
    .trim()
    .toLowerCase();

  if (
    nestedChildren.length === 0 &&
    extractedSteps.length === 0 &&
    (!resolvedBody || normTitle === normBody)
  ) {
    return {
      title: "",
      icon: parsedSubHeader.icon,
      body: (resolvedBody || parsedSubHeader.title).trim(),
    };
  }

  if (
    nestedChildren.length === 0 &&
    extractedSteps.length === 0 &&
    parsedSubHeader.title.trim().length > 95
  ) {
    return {
      title: "",
      icon: parsedSubHeader.icon,
      body: `${parsedSubHeader.title.replace(/[.:]+$/, "").trim()}. ${resolvedBody.trim()}`,
    };
  }

  const cleanSubTitle = parsedSubHeader.title.replace(/\.+$/, "").trim();
  const inferredVariant: VisualBlockVariant | undefined =
    /^(?:hard rule|critical|danger|never do this)\b/i.test(cleanSubTitle)
      ? "danger"
      : /^(?:warning|caution|watch out|important)\b/i.test(cleanSubTitle)
        ? "warning"
        : /^(?:tip|pro tip|rule of thumb)\b/i.test(cleanSubTitle)
          ? "tip"
          : undefined;

  return {
    title: cleanSubTitle,
    icon: parsedSubHeader.icon,
    body: resolvedBody.trim(),
    ...(inferredVariant ? { variant: inferredVariant } : {}),
    ...(extractedSteps.length > 0 ? { steps: extractedSteps } : {}),
    ...(nestedChildren.length > 0 ? { subItems: nestedChildren } : {}),
  };
}

function normalizeVisualPostDocFlow(
  doc: ParsedVisualPostDoc,
  options?: { healLegacyUntitledSubSteps?: boolean }
): ParsedVisualPostDoc {
  if (!doc || !Array.isArray(doc.sections) || doc.sections.length === 0) {
    return doc;
  }

  // Repair glued bold-prefix subItems (e.g. `body: "DiscordChange password..."` or `**Discord**Change password...`) and escaped HTML entities
  const repairSubItems = (items?: ParsedReleaseSubItem[]): ParsedReleaseSubItem[] | undefined => {
    if (!items || items.length === 0) return items;
    return items.map((sub) => {
      let nextTitle = decodeMarkdownHtmlEntities(sub.title || "");
      let nextBody = decodeMarkdownHtmlEntities(sub.body || "").replace(/:\.\s*$/, ".");
      if (!nextTitle && nextBody) {
        const glued = nextBody.match(
          /^(\*\*([^*]{2,35})\*\*|(?:Discord|Steam|GitHub|Browser|Windows|PowerShell|Telegram|Reddit))([A-Z][a-z]+\s[\s\S]+)$/
        );
        if (glued) {
          nextTitle = cleanCardTitle(glued[2] || glued[1]);
          nextBody = glued[3].trim();
        }
      }
      return {
        ...sub,
        title: nextTitle,
        body: nextBody,
        ...(sub.steps ? { steps: sub.steps.map(decodeMarkdownHtmlEntities) } : {}),
        ...(sub.subItems ? { subItems: repairSubItems(sub.subItems) } : {}),
      };
    });
  };

  let nextIntro = decodeMarkdownHtmlEntities(doc.intro || "");
  let nextSections: ParsedReleaseSection[] = doc.sections.map((sec) => ({
    ...sec,
    title: decodeMarkdownHtmlEntities(sec.title || ""),
    description: sec.description ? decodeMarkdownHtmlEntities(sec.description) : sec.description,
    cards: (sec.cards || []).map((card) => {
      const repairedSubs = card.subItems ? repairSubItems(card.subItems) : undefined;
      let nextSteps = card.steps ? card.steps.map(decodeMarkdownHtmlEntities) : undefined;
      let finalSubs = repairedSubs;

      if (
        options?.healLegacyUntitledSubSteps &&
        (!nextSteps || nextSteps.length === 0) &&
        finalSubs &&
        finalSubs.length >= 2
      ) {
        let leadUntitledCount = 0;
        while (
          leadUntitledCount < finalSubs.length &&
          isShortUntitledLeafSubItem(finalSubs[leadUntitledCount])
        ) {
          leadUntitledCount++;
        }
        const hasParentContext =
          Boolean((card.title || "").trim()) ||
          Boolean((card.paragraphs || []).some((p) => p.trim())) ||
          leadUntitledCount < finalSubs.length;
        if (leadUntitledCount >= 2 && hasParentContext) {
          nextSteps = finalSubs
            .slice(0, leadUntitledCount)
            .map((s) => s.body.trim())
            .filter(Boolean);
          const restSubs = finalSubs.slice(leadUntitledCount);
          finalSubs = restSubs.length > 0 ? restSubs : undefined;
        }
      }

      return {
        ...card,
        title: decodeMarkdownHtmlEntities(card.title || ""),
        paragraphs: (card.paragraphs || []).map(decodeMarkdownHtmlEntities),
        ...(nextSteps && nextSteps.length > 0 ? { steps: nextSteps } : { steps: undefined }),
        ...(finalSubs && finalSubs.length > 0 ? { subItems: finalSubs } : { subItems: undefined }),
      };
    }),
  }));

  // If a single monolithic section wrapped multiple `Part N:` / `Phase N:` cards (from legacy heading consolidation),
  // automatically promote those `Part N:` cards into top-level OS Sections (`UniversalGroup`) and deduplicate any leaked lead lines!
  if (nextSections.length === 1) {
    const onlySec = nextSections[0];
    const partCardCount = onlySec.cards.filter(
      (c) =>
        /^(?:part|section|chapter)\s+\d+\b/i.test((c.title || "").trim()) &&
        Boolean(c.subItems && c.subItems.length > 0)
    ).length;

    if (partCardCount >= 2) {
      const partLeadFingerprints = new Set<string>();
      for (const c of onlySec.cards) {
        if (/^(?:part|section|chapter)\s+\d+\b/i.test((c.title || "").trim())) {
          for (const p of c.paragraphs || []) {
            const norm = p.trim().toLowerCase();
            if (norm.length >= 25) partLeadFingerprints.add(norm);
          }
          for (const sub of c.subItems || []) {
            const subNorm = (sub.body || "").trim().toLowerCase();
            if (subNorm.length >= 25) partLeadFingerprints.add(subNorm);
          }
        }
      }

      const filterDuplicatedLeadLines = (prose?: string): string => {
        if (!prose) return "";
        return prose
          .split(/\n{2,}/)
          .map((p) => p.trim())
          .filter((p) => p && !partLeadFingerprints.has(p.toLowerCase()))
          .join("\n\n");
      };

      const cleanedSecDesc = filterDuplicatedLeadLines(onlySec.description);
      nextIntro = filterDuplicatedLeadLines(nextIntro);

      const promotedSections: ParsedReleaseSection[] = [];
      let pendingNonPartCards: ParsedReleaseCard[] = [];

      const flushPendingIntoOverview = () => {
        if (pendingNonPartCards.length === 0 && !cleanedSecDesc) return;
        promotedSections.push({
          title: onlySec.title,
          icon: onlySec.icon,
          description: cleanedSecDesc || undefined,
          cards: pendingNonPartCards,
          images: onlySec.images,
        });
        pendingNonPartCards = [];
      };

      for (const card of onlySec.cards) {
        const isPartCard =
          /^(?:part|section|chapter)\s+\d+\b/i.test((card.title || "").trim()) &&
          Boolean(card.subItems && card.subItems.length > 0);
        if (!isPartCard) {
          pendingNonPartCards.push(card);
          continue;
        }
        if (promotedSections.length === 0 && (pendingNonPartCards.length > 0 || cleanedSecDesc)) {
          flushPendingIntoOverview();
        }
        const promotedCards: ParsedReleaseCard[] = (card.subItems || []).map((sub) => ({
          title: sub.title,
          icon: sub.icon,
          paragraphs: sub.body ? sub.body.split(/\n{2,}/).filter(Boolean) : [],
          span: sub.span,
          variant: sub.variant,
          steps: sub.steps,
          codeBlock: sub.codeBlock,
          subItems: sub.subItems,
        }));
        promotedSections.push({
          title: card.title,
          icon: card.icon,
          description: (card.paragraphs || []).filter(Boolean).join("\n\n") || undefined,
          cards: promotedCards,
        });
      }

      if (pendingNonPartCards.length > 0) {
        for (const trailingCard of pendingNonPartCards) {
          if (
            trailingCard.title?.trim() &&
            Boolean(trailingCard.subItems && trailingCard.subItems.length > 0)
          ) {
            const promotedTrailingCards: ParsedReleaseCard[] = (
              trailingCard.subItems || []
            ).map((sub) => ({
              title: sub.title,
              icon: sub.icon,
              paragraphs: sub.body
                ? sub.body.split(/\n{2,}/).filter(Boolean)
                : [],
              span: sub.span,
              variant: sub.variant,
              steps: sub.steps,
              codeBlock: sub.codeBlock,
              subItems: sub.subItems,
            }));
            promotedSections.push({
              title: trailingCard.title,
              icon: trailingCard.icon,
              description:
                (trailingCard.paragraphs || []).filter(Boolean).join("\n\n") ||
                undefined,
              cards: promotedTrailingCards,
            });
          } else if (promotedSections.length > 0) {
            promotedSections[promotedSections.length - 1].cards.push(
              trailingCard
            );
          } else {
            promotedSections.push({
              title: onlySec.title,
              icon: onlySec.icon,
              description: cleanedSecDesc || undefined,
              cards: [trailingCard],
            });
          }
        }
        pendingNonPartCards = [];
      }

      if (promotedSections.length >= 2) {
        nextSections = promotedSections;
      }
    }
  }

  // Across multi-section documents, strip any leaked later-section lead paragraphs from Section 0's summary / top intro
  // (e.g. when an earlier consolidation pass copied a later section's lead sentence like "Before running any community binary..." into Section 0)
  if (nextSections.length >= 2) {
    const laterSectionLeads = new Set<string>();
    const normalizeLeadKey = (s: string) =>
      s
        .trim()
        .toLowerCase()
        .replace(/[.!?:;—–-]+$/g, "")
        .trim();

    for (let sIdx = 1; sIdx < nextSections.length; sIdx++) {
      const sec = nextSections[sIdx];
      for (const p of (sec.description || "").split(/\n{2,}/)) {
        const key = normalizeLeadKey(p);
        if (key.length >= 24) laterSectionLeads.add(key);
      }
      for (const card of sec.cards || []) {
        for (const p of card.paragraphs || []) {
          const key = normalizeLeadKey(p);
          if (key.length >= 24) laterSectionLeads.add(key);
        }
      }
    }

    if (laterSectionLeads.size > 0) {
      const stripLeaked = (prose?: string): string => {
        if (!prose) return "";
        return prose
          .split(/\n{2,}/)
          .map((p) => p.trim())
          .filter((p) => p && !laterSectionLeads.has(normalizeLeadKey(p)))
          .join("\n\n");
      };

      nextIntro = stripLeaked(nextIntro);
      if (nextSections[0]?.description) {
        const cleanedFirstDesc = stripLeaked(nextSections[0].description);
        nextSections[0] = {
          ...nextSections[0],
          description: cleanedFirstDesc || undefined,
        };
      }
    }
  }

  return {
    ...doc,
    introTitle: decodeMarkdownHtmlEntities(doc.introTitle || ""),
    intro: nextIntro,
    sections: nextSections,
  };
}

export function extractEmbeddedPostBuilderDoc(
  markdown: string
): ParsedVisualPostDoc | null {
  if (!markdown) return null;
  const match = markdown.match(POST_BUILDER_COMMENT_REGEX);
  if (!match?.[1]) return null;
  try {
    const parsed = JSON.parse(match[1]);
    if (!parsed || typeof parsed !== "object" || !parsed.doc) return null;
    const cleanBody = stripPostBuilderComment(markdown);
    const actualSig = computePostBuilderBodySig(cleanBody);
    if (typeof parsed._bodySig === "number" && parsed._bodySig !== actualSig) {
      return null;
    }
    const embeddedVersion = typeof parsed.v === "number" ? parsed.v : 1;
    const doc = parsed.doc as ParsedVisualPostDoc;
    if (!Array.isArray(doc.sections)) return null;
    return normalizeVisualPostDocFlow(
      {
        introTitle: typeof doc.introTitle === "string" ? doc.introTitle : "",
        introIcon: typeof doc.introIcon === "string" ? doc.introIcon : undefined,
        intro: typeof doc.intro === "string" ? doc.intro : "",
        introImages: Array.isArray(doc.introImages) ? doc.introImages : undefined,
        sections: doc.sections,
      },
      { healLegacyUntitledSubSteps: embeddedVersion < 3 }
    );
  } catch {
    return null;
  }
}
export function parseBulletGroupIntoCards(bulletLines: string[]): ParsedReleaseCard[] {
  if (bulletLines.length === 0) return [];

  const mainLine = bulletLines[0];
  const mainExtracted = extractBulletTitleAndRest(mainLine);

  // Find minimum indentation of sub-bullets so 4-space sub-sub-bullets stay grouped inside their 2-space parent
  let minSubIndent = Infinity;
  for (let i = 1; i < bulletLines.length; i++) {
    const m = bulletLines[i].match(/^(\s+)(?:[*-]|\d+\.)\s+/);
    if (m && m[1].length < minSubIndent) {
      minSubIndent = m[1].length;
    }
  }

  const mainContinuation: string[] = [];
  const subBulletGroups: string[][] = [];
  let currentSub: string[] | null = null;

  for (let i = 1; i < bulletLines.length; i++) {
    const line = bulletLines[i];
    const trimmed = line.trim();
    if (!trimmed) continue;

    const subMatch = line.match(/^(\s+)(?:[*-]|\d+\.)\s+/);
    if (subMatch) {
      const indentLen = subMatch[1].length;
      if (indentLen <= minSubIndent + 1) {
        if (currentSub) subBulletGroups.push(currentSub);
        currentSub = [line];
      } else if (currentSub) {
        currentSub.push(line);
      } else {
        currentSub = [line];
      }
    } else if (currentSub) {
      currentSub.push(line);
    } else {
      mainContinuation.push(trimmed);
    }
  }
  if (currentSub) {
    subBulletGroups.push(currentSub);
  }

  const rawMainBody = [
    mainExtracted ? mainExtracted.rest : mainLine.replace(/^\s*(?:[*-]|\d+\.)\s+/, "").trim(),
    ...mainContinuation,
  ]
    .filter(Boolean)
    .join(" ")
    .trim();

  const rawCleanedMainBody = cleanCardParagraph(rawMainBody);
  const parsedMainHeader = extractCardIconAndTitle(mainExtracted ? mainExtracted.title : "");
  const cleanedMainBody =
    parsedMainHeader.title &&
    rawCleanedMainBody.trim().toLowerCase() === parsedMainHeader.title.trim().toLowerCase()
      ? ""
      : rawCleanedMainBody;

  if (subBulletGroups.length > 0) {
    const extractedSteps: string[] = [];
    const nonStepGroups: string[][] = [];
    for (const group of subBulletGroups) {
      if (isLeafStepGroup(group)) {
        const joinedStep = [
          cleanStepLineText(group[0]),
          ...group.slice(1).map((l) => cleanCardParagraph(l.trim())),
        ]
          .filter(Boolean)
          .join(" ")
          .trim();
        if (joinedStep) extractedSteps.push(joinedStep);
      } else {
        nonStepGroups.push(group);
      }
    }

    let recursiveSubItems = nonStepGroups
      .map((group) => parseSubBulletGroupRecursive(group, 1))
      .filter((item): item is ParsedReleaseSubItem => Boolean(item));

    if (
      extractedSteps.length === 0 &&
      recursiveSubItems.length >= 2 &&
      (Boolean(parsedMainHeader.title) || Boolean(cleanedMainBody))
    ) {
      let leadUntitledCount = 0;
      while (
        leadUntitledCount < recursiveSubItems.length &&
        isShortUntitledLeafSubItem(recursiveSubItems[leadUntitledCount])
      ) {
        leadUntitledCount++;
      }
      if (leadUntitledCount >= 2) {
        extractedSteps.push(
          ...recursiveSubItems
            .slice(0, leadUntitledCount)
            .map((s) => s.body.trim())
            .filter(Boolean)
        );
        recursiveSubItems = recursiveSubItems.slice(leadUntitledCount);
      }
    }

    const allSubsHaveTitles =
      extractedSteps.length === 0 &&
      recursiveSubItems.length > 0 &&
      recursiveSubItems.every((s) => Boolean(s.title));

    // If the parent bullet is an untitled umbrella header with no body of its own and titled sub-bullets,
    // promote each sub-bullet group into its own card (recursively handling any 4-space sub-sub-bullets).
    if (!parsedMainHeader.title && !cleanedMainBody && allSubsHaveTitles) {
      return subBulletGroups.flatMap(parseBulletGroupIntoCards);
    }

    return [
      {
        title: parsedMainHeader.title,
        icon: parsedMainHeader.icon,
        paragraphs: cleanedMainBody ? [cleanedMainBody.replace(/:\s*$/, ".")] : [],
        ...(extractedSteps.length > 0 ? { steps: extractedSteps } : {}),
        ...(recursiveSubItems.length > 0 ? { subItems: recursiveSubItems } : {}),
      },
    ];
  }

  if (!mainExtracted && isExplicitStepListLine(mainLine)) {
    const stepText = [
      cleanStepLineText(mainLine),
      ...mainContinuation.map((l) => cleanCardParagraph(l)),
    ]
      .filter(Boolean)
      .join(" ")
      .trim();
    if (!stepText) return [];
    return [
      {
        title: "",
        paragraphs: [],
        steps: [stepText],
      },
    ];
  }

  if (!mainExtracted && !cleanedMainBody) return [];

  return [
    {
      title: parsedMainHeader.title,
      icon: parsedMainHeader.icon,
      paragraphs: cleanedMainBody ? [cleanedMainBody] : [],
    },
  ];
}

function isMarkdownTableRow(line: string): boolean {
  const t = (line || "").trim();
  return t.startsWith("|") && t.endsWith("|") && t.length >= 3 && t.split("|").length >= 3;
}

function isMarkdownTableDividerRow(line: string): boolean {
  const t = (line || "").trim();
  if (!isMarkdownTableRow(t)) return false;
  const cells = splitMarkdownTableCells(t);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function splitMarkdownTableCells(line: string): string[] {
  const trimmed = (line || "").trim().replace(/^\|/, "").replace(/\|$/, "");
  const cells: string[] = [];
  let cur = "";
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === "\\" && trimmed[i + 1] === "|") {
      cur += "|";
      i++;
      continue;
    }
    if (ch === "|") {
      cells.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

function stripOuterBoldMarkdown(val: string): string {
  return (val || "")
    .trim()
    .replace(/^\*\*([\s\S]+?)\*\*$/, "$1")
    .replace(/^__([\s\S]+?)__$/, "$1")
    .trim();
}

export function parseMarkdownTableIntoCards(tableLines: string[]): ParsedReleaseCard[] {
  const validRows = tableLines.map((l) => l.trim()).filter(isMarkdownTableRow);
  if (validRows.length < 2) return [];

  const hasDivider = isMarkdownTableDividerRow(validRows[1]);
  const headers = splitMarkdownTableCells(validRows[0]).map(stripOuterBoldMarkdown);
  const dataRows = validRows.slice(hasDivider ? 2 : 1).filter((r) => !isMarkdownTableDividerRow(r));
  if (dataRows.length === 0) return [];

  const cards: ParsedReleaseCard[] = [];
  for (const row of dataRows) {
    const cells = splitMarkdownTableCells(row);
    if (cells.every((c) => !c)) continue;

    const rawFirst = stripOuterBoldMarkdown(cells[0] || "");
    const titleHeader = headers[0] || "";
    const cardTitle = rawFirst || titleHeader;

    if (headers.length <= 2 && cells.length <= 2) {
      const bodyCell = (cells[1] || "").trim();
      cards.push({
        title: cardTitle,
        paragraphs: bodyCell ? [cleanCardParagraph(bodyCell)] : [],
      });
      continue;
    }

    const subItems: ParsedReleaseSubItem[] = [];
    const colCount = Math.max(headers.length, cells.length);
    for (let c = 1; c < colCount; c++) {
      const cellBody = (cells[c] || "").trim();
      if (!cellBody) continue;
      const colHeader = headers[c] || `Column ${c + 1}`;
      const lowerHdr = colHeader.toLowerCase();
      const subVariant: VisualBlockVariant | undefined =
        /sanctuary|recommended|solution|advantage|sovereign|verified/i.test(lowerHdr)
          ? "tip"
          : /danger|critical|prohibited|violation/i.test(lowerHdr)
            ? "danger"
            : /warning|legacy|risk|limitation/i.test(lowerHdr)
              ? undefined
              : undefined;
      subItems.push({
        title: colHeader,
        body: cleanCardParagraph(cellBody),
        variant: subVariant,
      });
    }

    cards.push({
      title: cardTitle,
      paragraphs: [],
      subItems: subItems.length > 0 ? subItems : undefined,
    });
  }

  return cards;
}

function parseBlockquoteIntoCard(quoteLines: string[]): ParsedReleaseCard | null {
  const stripped = quoteLines
    .map((l) => l.replace(/^\s*>\s?/, "").trim())
    .filter(Boolean);
  if (stripped.length === 0) return null;

  let variant: VisualBlockVariant = "info";
  let explicitTitle = "";

  const alertMatch = stripped[0].match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i);
  if (alertMatch) {
    const kind = alertMatch[1].toUpperCase();
    variant =
      kind === "CAUTION"
        ? "danger"
        : kind === "WARNING"
          ? "warning"
          : kind === "TIP"
            ? "tip"
            : "info";
    explicitTitle = alertMatch[2].trim();
    stripped.shift();
  }

  const joined = stripped.join(" ").trim();
  const leadBoldMatch = !explicitTitle
    ? joined.match(/^\*\*([^*\n]{2,72}?)\*\*:?\s+([\s\S]+)$/)
    : null;
  if (leadBoldMatch) {
    explicitTitle = leadBoldMatch[1].replace(/:$/, "").trim();
    const restBody = cleanCardParagraph(leadBoldMatch[2]);
    if (/^(?:warning|caution|important)\b/i.test(explicitTitle)) variant = "warning";
    else if (/^(?:critical|danger|hard rule)\b/i.test(explicitTitle)) variant = "danger";
    else if (/^(?:tip|pro tip)\b/i.test(explicitTitle)) variant = "tip";
    return {
      title: explicitTitle,
      variant,
      paragraphs: restBody ? [restBody] : [],
    };
  }

  const cleanedBody = cleanCardParagraph(joined);
  if (!cleanedBody && !explicitTitle) return null;
  return {
    title: explicitTitle,
    variant,
    paragraphs: cleanedBody ? [cleanedBody] : [],
  };
}

export function parseMarkdownIntoReleaseSections(markdown: string): ParsedVisualPostDoc {
  const embeddedDoc = extractEmbeddedPostBuilderDoc(markdown);
  if (embeddedDoc) {
    return embeddedDoc;
  }

  const cleaned = cleanPostBodyForViewer(markdown || "");
  const rawLines = cleaned.split(/\r?\n/);

  interface HeadingBlock {
    level: number;
    title: string;
    icon?: string;
    lines: string[];
  }

  let introTitle = "";
  let introIcon: string | undefined;
  const introLines: string[] = [];
  const blocks: HeadingBlock[] = [];
  let currentBlock: HeadingBlock | null = null;
  let inTopFence = false;

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    const trimmed = line.trim();

    if (/^```/.test(trimmed)) {
      inTopFence = !inTopFence;
      if (currentBlock) {
        currentBlock.lines.push(line);
      } else {
        introLines.push(line);
      }
      continue;
    }

    if (!inTopFence) {
      if (trimmed === "---") continue;
      if (i < 6 && /^\*\*(Date|Version|Release Date):/i.test(trimmed)) continue;

      const headingMatch = trimmed.match(/^\\?(#{1,4})\s+(.*)$/);
      if (headingMatch) {
        const level = headingMatch[1].length;
        const rawHeadingText = headingMatch[2].trim();

        // If a long multi-sentence paragraph at the top was accidentally formatted as a heading in TipTap, treat it as intro prose
        if (
          !currentBlock &&
          blocks.length === 0 &&
          i < 5 &&
          rawHeadingText.length > 105
        ) {
          introLines.push(rawHeadingText);
          continue;
        }

        const { icon: headingIcon, title: headingTitle } =
          extractHeadingIconAndTitle(rawHeadingText);

        // Skip only the raw seed file top-level release header ("# Sanctuary OS — Version 0.5.7 Update")
        if (
          !currentBlock &&
          blocks.length === 0 &&
          i < 5 &&
          /^sanctuary\s+os\s+[—–-]\s+version\b/i.test(headingTitle)
        ) {
          continue;
        }

        if (currentBlock) {
          blocks.push(currentBlock);
        }
        currentBlock = {
          level,
          title: headingTitle,
          icon: headingIcon,
          lines: [],
        };
        continue;
      }

      // Also recognize standalone bold subheadings (e.g. `**The Current Trend: Pass-Through Modding and "Vibe-Coding"**`)
      // when they do not end in sentence punctuation (`.` / `!`) and are immediately followed by bullet items.
      const standaloneBoldHeadingMatch = trimmed.match(
        /^\*\*([^*\n]{3,90}?)\*\*:?\s*$/
      );
      if (standaloneBoldHeadingMatch) {
        const candidateHeading = standaloneBoldHeadingMatch[1].trim();
        if (!/[.!]\s*$/.test(candidateHeading)) {
          let nextNonEmptyLine = "";
          for (let j = i + 1; j < rawLines.length; j++) {
            const nj = rawLines[j].trim();
            if (nj) {
              nextNonEmptyLine = nj;
              break;
            }
          }
          if (/^(?:[*-]|\d+\.)\s+/.test(nextNonEmptyLine)) {
            const { icon: headingIcon, title: headingTitle } =
              extractHeadingIconAndTitle(candidateHeading);
            if (headingTitle) {
              if (currentBlock) {
                blocks.push(currentBlock);
              }
              currentBlock = {
                level: 3,
                title: headingTitle,
                icon: headingIcon,
                lines: [],
              };
              continue;
            }
          }
        }
      }
    }

    if (currentBlock) {
      currentBlock.lines.push(line);
    } else {
      introLines.push(line);
    }
  }

  if (currentBlock) {
    blocks.push(currentBlock);
  }

  // If introLines itself contains bullet items, tables, or callout blockquotes before any heading,
  // split introLines at the first structured element into prose intro + a leading section block.
  const firstIntroStructuredIdx = introLines.findIndex(
    (l) =>
      /^\s{0,1}(?:[*-]|\d+\.)\s+/.test(l) ||
      isMarkdownTableRow(l) ||
      /^\s*>\s+\S/.test(l)
  );
  if (firstIntroStructuredIdx !== -1) {
    const structuredPortion = introLines.splice(firstIntroStructuredIdx);
    blocks.unshift({
      level: 2,
      title: introTitle || "",
      icon: introIcon,
      lines: structuredPortion,
    });
    if (introTitle) introTitle = "";
    if (introIcon) introIcon = undefined;
  }

  // Fold a leading top-level overview heading block (e.g. `# Overview` above `## Part 1`, `## Part 2` sections)
  // into the intro while preserving its heading title & icon. Do NOT fold peer sections at the same heading level.
  if (
    blocks.length > 1 &&
    blocks[0].level < blocks[1].level &&
    !blocks[0].lines.some(
      (l) =>
        /^\s*(?:[*-]|\d+\.)\s+/.test(l) ||
        isMarkdownTableRow(l) ||
        /^\s*>\s+\S/.test(l)
    )
  ) {
    const firstBlock = blocks.shift()!;
    if (!introTitle && firstBlock.title) {
      introTitle = firstBlock.title;
      introIcon = firstBlock.icon;
    }
    introLines.push(...firstBlock.lines);
  }

  // Group clean leaf editorial subheadings (`### Card Title` + prose paragraphs) under their parent `## Section`
  // ONLY when the subheading is a true leaf (not followed by deeper `####` child headings and not containing bullets, tables, blockquotes, or code fences).
  const headingLevelsWithStructuredItems = new Set(
    blocks
      .filter((b) =>
        b.lines.some(
          (l) =>
            /^\s*(?:[*-]|\d+\.)\s+/.test(l) ||
            isMarkdownTableRow(l) ||
            /^\s*>\s+\S/.test(l)
        )
      )
      .map((b) => b.level)
  );
  const consolidatedBlocks: HeadingBlock[] = [];
  for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
    const blk = blocks[bIdx];
    const nextBlk = blocks[bIdx + 1];
    const prevSection = consolidatedBlocks[consolidatedBlocks.length - 1];
    const blkHasBullets = blk.lines.some((l) => /^\s*(?:[*-]|\d+\.)\s+/.test(l));
    const blkHasFence = blk.lines.some((l) => /^```/.test(l.trim()));
    const blkHasTable = blk.lines.some((l) => isMarkdownTableRow(l));
    const blkHasQuote = blk.lines.some((l) => /^\s*>\s+\S/.test(l));
    const blkHasProse = blk.lines.some((l) => {
      const t = l.trim();
      return Boolean(t) && t !== "---";
    });
    const hasDeeperChildHeading = Boolean(nextBlk && nextBlk.level > blk.level);

    if (
      prevSection &&
      blk.level > prevSection.level &&
      !hasDeeperChildHeading &&
      !headingLevelsWithStructuredItems.has(blk.level) &&
      blk.title &&
      blkHasProse &&
      !blkHasBullets &&
      !blkHasFence &&
      !blkHasTable &&
      !blkHasQuote
    ) {
      const proseParagraph = blk.lines
        .map((l) => l.trim())
        .filter((l) => Boolean(l) && l !== "---")
        .join(" ");
      const iconPrefix = blk.icon ? `[ICON:${blk.icon}] ` : "";
      prevSection.lines.push(`- **${iconPrefix}${blk.title}:** ${proseParagraph}`);
      continue;
    }

    consolidatedBlocks.push(blk);
  }

  const sections: ParsedReleaseSection[] = [];

  for (const block of consolidatedBlocks) {
    const preBulletProseLines: string[] = [];
    const orderedEntries: Array<
      | { kind: "bullet"; lines: string[] }
      | { kind: "table"; lines: string[] }
      | { kind: "quote"; lines: string[] }
      | { kind: "prose"; line: string }
      | { kind: "code"; code: string }
    > = [];
    const sectionImages: string[] = [];
    let currentBullet: string[] | null = null;
    let seenAnyCardItem = false;

    for (let idx = 0; idx < block.lines.length; idx++) {
      const rawLine = block.lines[idx];
      const trimmed = rawLine.trim();

      // Handle fenced code blocks ``` ... ```
      if (/^```/.test(trimmed)) {
        if (currentBullet) {
          orderedEntries.push({ kind: "bullet", lines: currentBullet });
          currentBullet = null;
        }
        seenAnyCardItem = true;
        const codeLines: string[] = [];
        const firstFenceRest = trimmed.replace(/^```[a-zA-Z0-9_-]*\s*/, "");
        if (firstFenceRest && !firstFenceRest.endsWith("```")) {
          codeLines.push(firstFenceRest);
        }
        idx++;
        while (idx < block.lines.length) {
          const cLine = block.lines[idx];
          if (/^```/.test(cLine.trim())) {
            break;
          }
          codeLines.push(cLine);
          idx++;
        }
        const joinedCode = codeLines.join("\n").trim();
        if (joinedCode) {
          orderedEntries.push({ kind: "code", code: joinedCode });
        }
        continue;
      }

      // Handle Markdown pipe tables `| Col 1 | Col 2 |` -> structured Visual Cards
      if (
        isMarkdownTableRow(trimmed) &&
        idx + 1 < block.lines.length &&
        isMarkdownTableRow(block.lines[idx + 1].trim())
      ) {
        if (currentBullet) {
          orderedEntries.push({ kind: "bullet", lines: currentBullet });
          currentBullet = null;
        }
        seenAnyCardItem = true;
        const tblLines: string[] = [trimmed];
        idx++;
        while (idx < block.lines.length && isMarkdownTableRow(block.lines[idx].trim())) {
          tblLines.push(block.lines[idx].trim());
          idx++;
        }
        idx--;
        orderedEntries.push({ kind: "table", lines: tblLines });
        continue;
      }

      // Handle Markdown callout blockquotes `> ...` -> structured Callout Cards
      if (/^\s*>\s?/.test(rawLine) && trimmed.replace(/^>\s*/, "").length > 0) {
        if (currentBullet) {
          orderedEntries.push({ kind: "bullet", lines: currentBullet });
          currentBullet = null;
        }
        seenAnyCardItem = true;
        const qLines: string[] = [rawLine];
        idx++;
        while (idx < block.lines.length && /^\s*>\s?/.test(block.lines[idx])) {
          qLines.push(block.lines[idx]);
          idx++;
        }
        idx--;
        orderedEntries.push({ kind: "quote", lines: qLines });
        continue;
      }

      if (!trimmed || trimmed === "---") {
        if (currentBullet) {
          // Look ahead to next non-empty line: only keep currentBullet open across a blank line if the next line is an indented sub-bullet
          let nextNonEmpty = "";
          for (let j = idx + 1; j < block.lines.length; j++) {
            if (block.lines[j].trim()) {
              nextNonEmpty = block.lines[j];
              break;
            }
          }
          const nextIsSubBullet = /^\s{2,}(?:[*-]|\d+\.)\s+/.test(nextNonEmpty);
          if (!nextIsSubBullet) {
            orderedEntries.push({ kind: "bullet", lines: currentBullet });
            currentBullet = null;
          }
        }
        continue;
      }

      const { images: lineImages, textWithoutImages } = extractImagesFromLine(rawLine);
      if (lineImages.length > 0) {
        sectionImages.push(...lineImages);
      }

      const cleanTrimmed = textWithoutImages.trim();
      if (!cleanTrimmed) {
        if (currentBullet) {
          orderedEntries.push({ kind: "bullet", lines: currentBullet });
          currentBullet = null;
        }
        continue;
      }

      const isTopBullet = /^\s{0,1}(?:[*-]|\d+\.)\s+/.test(textWithoutImages);
      const isSubBullet = /^\s{2,}(?:[*-]|\d+\.)\s+/.test(textWithoutImages);

      if (isTopBullet) {
        if (currentBullet) {
          orderedEntries.push({ kind: "bullet", lines: currentBullet });
        }
        currentBullet = [textWithoutImages];
        seenAnyCardItem = true;
      } else if (isSubBullet && currentBullet) {
        currentBullet.push(textWithoutImages);
      } else if (currentBullet) {
        currentBullet.push(textWithoutImages);
      } else if (seenAnyCardItem) {
        orderedEntries.push({ kind: "prose", line: cleanTrimmed });
      } else {
        preBulletProseLines.push(cleanTrimmed);
      }
    }

    if (currentBullet) {
      orderedEntries.push({ kind: "bullet", lines: currentBullet });
    }

    const parsedCards: ParsedReleaseCard[] = [];
    const isStandaloneStepCard = (c?: ParsedReleaseCard): boolean =>
      Boolean(
        c &&
          !c.title?.trim() &&
          !c.icon &&
          (!c.paragraphs || c.paragraphs.length === 0) &&
          c.steps &&
          c.steps.length > 0 &&
          (!c.subItems || c.subItems.length === 0) &&
          !c.codeBlock
      );

    for (const entry of orderedEntries) {
      if (entry.kind === "bullet") {
        const nextBulletCards = parseBulletGroupIntoCards(entry.lines);
        for (const bc of nextBulletCards) {
          const prevCard = parsedCards[parsedCards.length - 1];
          if (isStandaloneStepCard(prevCard) && isStandaloneStepCard(bc)) {
            prevCard.steps = [...(prevCard.steps || []), ...(bc.steps || [])];
          } else {
            parsedCards.push(bc);
          }
        }
      } else if (entry.kind === "table") {
        const tableCards = parseMarkdownTableIntoCards(entry.lines);
        parsedCards.push(...tableCards);
      } else if (entry.kind === "quote") {
        const quoteCard = parseBlockquoteIntoCard(entry.lines);
        if (quoteCard) parsedCards.push(quoteCard);
      } else if (entry.kind === "code") {
        parsedCards.push({
          title: "",
          paragraphs: [],
          codeBlock: entry.code,
        });
      } else if (entry.kind === "prose") {
        const cleanedLine = cleanCardParagraph(entry.line);
        if (cleanedLine) {
          const prevCard = parsedCards[parsedCards.length - 1];
          if (
            prevCard &&
            !prevCard.title &&
            !prevCard.codeBlock &&
            (!prevCard.subItems || prevCard.subItems.length === 0)
          ) {
            prevCard.paragraphs.push(cleanedLine);
          } else {
            parsedCards.push({
              title: "",
              paragraphs: [cleanedLine],
            });
          }
        }
      }
    }

    const sectionDescription = preBulletProseLines
      .map(cleanCardParagraph)
      .filter(Boolean)
      .join("\n\n")
      .trim();

    if (
      parsedCards.length > 0 ||
      sectionDescription ||
      sectionImages.length > 0 ||
      block.title
    ) {
      sections.push({
        title: block.title,
        icon: block.icon,
        description: sectionDescription || undefined,
        cards: parsedCards,
        images: sectionImages.length > 0 ? sectionImages : undefined,
      });
    }
  }

  const introImages: string[] = [];
  const nonEmptyIntroLines = introLines
    .map((l) => {
      const { images, textWithoutImages } = extractImagesFromLine(l);
      if (images.length > 0) introImages.push(...images);
      return textWithoutImages.replace(/\\+$/, "").trim();
    })
    .filter(Boolean);

  const cleanedIntro = nonEmptyIntroLines
    .map(cleanCardParagraph)
    .filter(Boolean)
    .join("\n\n")
    .replace(/^[\s\u200B\uFEFF#\\]+/, "")
    .trim();

  return normalizeVisualPostDocFlow({
    introTitle,
    introIcon,
    intro: cleanedIntro,
    introImages: introImages.length > 0 ? introImages : undefined,
    sections,
  });
}

