import React, { useState, useEffect, useMemo } from "react";
import { useLexicon } from "../../LexiconContext";
import { StatBox, UniversalGroup } from "../universal/UniversalLayout";
import { HoverTooltip } from "../../shared-components/alerts";
import { DashboardStatTile, SidePanelFilterBar, handleOpenUrl } from "../../shared";
import {
  getKeepersPipelineConfig,
  DEFAULT_KEEPERS_PIPELINE_CONFIG,
  KeepersPipelineConfig,
  isTargetVersionNewer,
} from "../../utils/supporterManager";
import packageJson from "../../../package.json";
import bundledCommunityBlog from "../../../../Release Notes (Community Blog).md?raw";
import bundledNerdChangelog from "../../../../changelog.md?raw";
import {
  cleanCardParagraph,
  decodeMarkdownHtmlEntities,
  parseMarkdownIntoReleaseSections,
  ParsedReleaseSubItem,
  VisualBlockVariant,
  resolveOrderedCardSpans,
  resolveOrderedSubItemSpans,
  stripPostBuilderComment,
} from "./releaseMarkdownParser";
import { parseSeedCommunityBlog, parseLatestChangelogBlock } from "./releasePostSerializers";

export function renderCleanInlineText(text: string): React.ReactNode {
  const sanitized = decodeMarkdownHtmlEntities(text || "")
    .replace(/^[\s\u200B\uFEFF#\\]+/, "")
    .replace(/\\\*/g, "*")
    .replace(/\\_/g, "_")
    .replace(/\\`/g, "`");
  const parts = sanitized.split(
    /(\\?\[ICON:[a-zA-Z0-9_-]+\\?\]|\[[^\]\n]+\]\(https?:\/\/[^)\s]+\)|\*\*[\s\S]+?\*\*|__[\s\S]+?__|`[^`]+`|\*[^*\n]+\*)/gi
  );
  return parts.map((part, idx) => {
    const iconMatch = part.match(/^\\?\[ICON:([a-zA-Z0-9_-]+)\\?\]$/i);
    if (iconMatch) {
      const iconName = iconMatch[1].toLowerCase();
      return (
        <span
          key={idx}
          className="material-symbols-outlined !text-[15px] align-middle mx-0.5 text-[var(--accent)] inline-block leading-none"
        >
          {iconName}
        </span>
      );
    }
    const linkMatch = part.match(/^\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)$/i);
    if (linkMatch) {
      const label = linkMatch[1];
      const href = linkMatch[2];
      return (
        <a
          key={idx}
          href={href}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            handleOpenUrl(href);
          }}
          className="text-[var(--accent)] font-bold underline decoration-[color-mix(in_srgb,var(--accent)_45%,transparent)] hover:decoration-[var(--accent)] cursor-pointer"
        >
          {renderCleanInlineText(label)}
        </a>
      );
    }
    if (
      ((part.startsWith("**") && part.endsWith("**")) ||
        (part.startsWith("__") && part.endsWith("__"))) &&
      part.length > 4
    ) {
      return (
        <strong key={idx} className="font-black text-[var(--text)]">
          {renderCleanInlineText(
            part.slice(2, -2).replace(/^[\s\u200B\uFEFF#\\]+/, "")
          )}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={idx}
          className="[box-decoration-break:clone] [-webkit-box-decoration-break:clone] px-1.5 py-0.5 rounded-md bg-[color-mix(in_srgb,var(--text)_8%,transparent)] border border-[color-mix(in_srgb,var(--text)_14%,transparent)] font-mono text-[11px] font-bold text-[var(--accent)] mx-[1px]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return (
        <em key={idx} className="italic text-[var(--text)]">
          {renderCleanInlineText(
            part.slice(1, -1).replace(/^[\s\u200B\uFEFF#\\]+/, "")
          )}
        </em>
      );
    }
    return <React.Fragment key={idx}>{part.replace(/\*\*/g, "")}</React.Fragment>;
  });
}

export function useStableReleaseMeta(): {
  stableVersion: string;
  stableDateDisplay: string;
} {
  const seedPublicBlog = useMemo(
    () => parseSeedCommunityBlog(bundledCommunityBlog),
    []
  );
  const seedChangelog = useMemo(
    () => parseLatestChangelogBlock(bundledNerdChangelog),
    []
  );
  const [pipelineConfig, setPipelineConfig] = useState<KeepersPipelineConfig>(
    DEFAULT_KEEPERS_PIPELINE_CONFIG
  );

  useEffect(() => {
    let active = true;
    getKeepersPipelineConfig()
      .then((cfg) => {
        if (active && cfg) setPipelineConfig(cfg);
      })
      .catch(() => {});
    const onPipelineUpdated = (e: any) => {
      if (active && e?.detail) {
        setPipelineConfig(e.detail);
      } else if (active) {
        getKeepersPipelineConfig(false)
          .then((cfg) => {
            if (active && cfg) setPipelineConfig(cfg);
          })
          .catch(() => {});
      }
    };
    window.addEventListener("sanctuary-pipeline-config-updated", onPipelineUpdated);
    return () => {
      active = false;
      window.removeEventListener("sanctuary-pipeline-config-updated", onPipelineUpdated);
    };
  }, []);

  const basePkgVer = (packageJson.version.split("-")[0] || packageJson.version || "0.6.0")
    .replace(/^v/i, "")
    .trim();
  const ghStableVer = (pipelineConfig.stable_version || "")
    .replace(/^v/i, "")
    .trim();
  const autoNewestVer =
    ghStableVer && isTargetVersionNewer(basePkgVer, ghStableVer, false)
      ? ghStableVer
      : basePkgVer;

  const stableVersion = (
    (pipelineConfig.display_version_override || "").trim() ||
    autoNewestVer ||
    seedPublicBlog.version ||
    "0.6.0"
  )
    .replace(/^v/i, "")
    .trim();

  const rawDate = (() => {
    const manualDate = (pipelineConfig.display_date_override || "").trim();
    if (manualDate) return manualDate;
    const candidates = [
      seedChangelog.date,
      pipelineConfig.stable_published_at,
      seedPublicBlog.releaseDate,
    ].filter(Boolean) as string[];
    let bestStr = candidates[0] || "12/17/2026";
    let bestTs = 0;
    for (const c of candidates) {
      const ts = new Date(c).getTime();
      if (!Number.isNaN(ts) && ts > bestTs) {
        bestTs = ts;
        bestStr = c;
      }
    }
    return bestTs > 0 ? new Date(bestTs).toLocaleDateString() : bestStr;
  })();

  const stableDateDisplay = (() => {
    const trimmed = (rawDate || "").trim();
    if (!trimmed) return "";
    if (/^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(trimmed)) return trimmed;
    const parsed = new Date(trimmed);
    if (!isNaN(parsed.getTime())) {
      return parsed.toLocaleDateString();
    }
    return trimmed;
  })();

  return { stableVersion, stableDateDisplay };
}

export function LegalDocVersionInfoBlock({
  content,
  updatedAt,
}: {
  content?: string;
  updatedAt?: string;
} = {}) {
  const { t } = useLexicon();
  const { stableVersion, stableDateDisplay } = useStableReleaseMeta();

  const resolvedDate = React.useMemo(() => {
    if (content) {
      const dateMatch = content.match(
        /\*\*(?:Effective Date|Last Updated|Last Synchronized):\*\*\s*([^\n\r]+)/i,
      );
      if (dateMatch?.[1]?.trim()) {
        return dateMatch[1].trim();
      }
    }
    if (updatedAt) {
      const parsed = new Date(updatedAt);
      if (!Number.isNaN(parsed.getTime())) {
        return parsed.toLocaleDateString();
      }
    }
    return stableDateDisplay;
  }, [content, updatedAt, stableDateDisplay]);

  const resolvedVersion = React.useMemo(() => {
    if (content) {
      const verMatch = content.match(
        /\*\*(?:Document Version|Version):\*\*\s*([^\n\r]+)/i,
      );
      if (verMatch?.[1]?.trim()) {
        return verMatch[1].trim();
      }
    }
    return `v${stableVersion}`;
  }, [content, stableVersion]);

  return (
    <div className="grid grid-cols-2 gap-3 w-full">
      <StatBox
        className="w-full"
        icon={t("icon_calendar_today", "calendar_today")}
        iconColorClass="text-[var(--accent)]"
        label={t("updated_date", "Last Updated")}
        value={resolvedDate}
        tooltipSubtitle={resolvedDate}
      />
      <StatBox
        className="w-full"
        icon={t("icon_tag", "tag")}
        iconColorClass="text-[var(--accent)]"
        label={t("release_notes_meta_version", "Version Number")}
        value={resolvedVersion}
        tooltipSubtitle={resolvedVersion}
      />
    </div>
  );
}

export function StructuredReleaseNotesView({
  content,
  forceTranslate,
  hideIntro = false,
  hideImages = false,
  tabbedSections = false,
}: {
  content: string;
  forceTranslate?: boolean;
  hideIntro?: boolean;
  hideImages?: boolean;
  tabbedSections?: boolean;
}) {
  const { t, td } = useLexicon();
  const [expandedImage, setExpandedImage] = useState<string | null>(null);
  const [activeSectionIdx, setActiveSectionIdx] = useState<number>(0);
  const parsed = useMemo(
    () => parseMarkdownIntoReleaseSections(content || ""),
    [content]
  );

  useEffect(() => {
    setActiveSectionIdx(0);
  }, [content]);
  const tr = (text?: string) => {
    if (!text) return "";
    return td ? td(text, { forceTranslate }) : text;
  };

  const resolveVariantStyle = (variant?: VisualBlockVariant) => {
    if (variant === "danger") {
      return {
        borderClass:
          "border border-[color-mix(in_srgb,var(--danger)_34%,transparent)] bg-[color-mix(in_srgb,var(--danger)_6%,transparent)]",
        railClass: "border-l-2 border-[color-mix(in_srgb,var(--danger)_55%,transparent)]",
        colorVar: "var(--danger)",
        colorClass: "text-[var(--danger)]",
        defaultIcon: t("icon_gpp_maybe", "gpp_maybe"),
      };
    }
    if (variant === "warning") {
      return {
        borderClass:
          "border border-[color-mix(in_srgb,var(--warning)_34%,transparent)] bg-[color-mix(in_srgb,var(--warning)_6%,transparent)]",
        railClass: "border-l-2 border-[color-mix(in_srgb,var(--warning)_55%,transparent)]",
        colorVar: "var(--warning)",
        colorClass: "text-[var(--warning)]",
        defaultIcon: t("icon_warning", "warning"),
      };
    }
    if (variant === "tip") {
      return {
        borderClass:
          "border border-[color-mix(in_srgb,var(--success)_34%,transparent)] bg-[color-mix(in_srgb,var(--success)_6%,transparent)]",
        railClass: "border-l-2 border-[color-mix(in_srgb,var(--success)_55%,transparent)]",
        colorVar: "var(--success)",
        colorClass: "text-[var(--success)]",
        defaultIcon: t("icon_tips_and_updates", "tips_and_updates"),
      };
    }
    if (variant === "info") {
      return {
        borderClass:
          "border border-[color-mix(in_srgb,var(--accent)_34%,transparent)] bg-[color-mix(in_srgb,var(--accent)_6%,transparent)]",
        railClass: "border-l-2 border-[color-mix(in_srgb,var(--accent)_55%,transparent)]",
        colorVar: "var(--accent)",
        colorClass: "text-[var(--accent)]",
        defaultIcon: t("icon_info", "info"),
      };
    }
    return {
      borderClass: "",
      railClass: "border-l-2 border-[color-mix(in_srgb,var(--accent)_38%,transparent)]",
      colorVar: "var(--accent)",
      colorClass: "text-[var(--accent)]",
      defaultIcon: "",
    };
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
    if (lower.includes("tl;dr") || lower.includes("summary") || lower.includes("short")) {
      return t("icon_bolt", "bolt");
    }
    if (
      lower.includes("player") ||
      lower.includes("citizen") ||
      lower.includes("phone") ||
      lower.includes("queue")
    ) {
      return t("icon_sports_esports", "sports_esports");
    }
    if (lower.includes("homestead") || lower.includes("lab") || lower.includes("proving")) {
      return t("icon_science", "science");
    }
    if (
      lower.includes("creator") ||
      lower.includes("mason") ||
      lower.includes("workshop") ||
      lower.includes("scout")
    ) {
      return t("icon_construction", "construction");
    }
    if (lower.includes("community") || lower.includes("wayfinder") || lower.includes("server")) {
      return t("icon_hub", "hub");
    }
    if (
      lower.includes("security") ||
      lower.includes("heuristic") ||
      lower.includes("malware") ||
      lower.includes("privacy") ||
      lower.includes("honeypot")
    ) {
      return t("icon_shield", "shield");
    }
    if (lower.includes("architecture") || lower.includes("sandbox") || lower.includes("blueprint")) {
      return t("icon_architecture", "architecture");
    }
    if (lower.includes("bug") || lower.includes("fix")) {
      return t("icon_bug_report", "bug_report");
    }
    if (lower.includes("visual") || lower.includes("overhaul") || lower.includes("polish")) {
      return t("icon_auto_awesome", "auto_awesome");
    }
    return t("icon_new_releases", "new_releases");
  };

  const renderCodeBlockBox = (code?: string) => {
    if (!code || !code.trim()) return null;
    return (
      <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] relative group/code z-10 overflow-x-auto custom-scrollbar">
        <button
          type="button"
          onClick={() => navigator.clipboard.writeText(code)}
          className="absolute top-2.5 right-2.5 w-7 h-7 rounded-lg glass-panel text-[var(--subtext)] hover:text-[var(--text)] opacity-0 group-hover/code:opacity-100 transition-opacity flex items-center justify-center cursor-pointer"
        >
          <span className="material-symbols-outlined !text-[14px]">
            {t("icon_content_copy", "content_copy")}
          </span>
          <HoverTooltip title={t("btn_copy", "Copy")} />
        </button>
        <pre className="font-mono text-xs text-[var(--accent)] whitespace-pre-wrap break-words m-0 pr-8">
          <code>{code}</code>
        </pre>
      </div>
    );
  };

  const renderStepsList = (steps?: string[], accentColorClass = "text-[var(--accent)]") => {
    const cleanSteps = (steps || []).map((s) => s.trim()).filter(Boolean);
    if (cleanSteps.length === 0) return null;
    return (
      <div className="flex flex-col gap-1.5 relative z-10 pt-0.5">
        {cleanSteps.map((stepText, stIdx) => (
          <div
            key={stIdx}
            className="flex items-start gap-2.5 px-3 py-2 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_8%,transparent)]"
          >
            <span
              className={`text-[10px] font-mono font-black uppercase tracking-wider mt-0.5 shrink-0 ${accentColorClass}`}
            >
              {stIdx + 1}.
            </span>
            <span className="text-xs text-[color-mix(in_srgb,var(--text)_88%,transparent)] leading-relaxed min-w-0">
              {renderCleanInlineText(tr(stepText))}
            </span>
          </div>
        ))}
      </div>
    );
  };

  const renderSubItemNode = (
    sub: ParsedReleaseSubItem,
    subIdx: number,
    spanFull: boolean,
    depth: number
  ): React.ReactNode => {
    const inferredVariant: VisualBlockVariant | undefined =
      sub.variant ||
      (/^(?:hard rule|critical|danger)\b/i.test((sub.title || "").trim())
        ? "danger"
        : /^(?:warning|caution|important)\b/i.test((sub.title || "").trim())
          ? "warning"
          : /^(?:tip|pro tip|rule of thumb)\b/i.test((sub.title || "").trim())
            ? "tip"
            : undefined);
    const vStyle = resolveVariantStyle(inferredVariant);
    const resolvedSubIcon = sub.icon
      ? t(`icon_${sub.icon}`, sub.icon)
      : vStyle.defaultIcon;
    const subParas = (sub.body || "")
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);
    const hasNestedChildren = Boolean(sub.subItems && sub.subItems.length > 0);
    const childSpans = hasNestedChildren
      ? resolveOrderedSubItemSpans(sub.subItems!)
      : [];

    // CASE 1: Grouping Sub-Section (Depth 1 with Depth-2 leaf children) -> Render with Sanctuary OS glass icon box header
    // (ZERO vertical accent bars!) followed by sculpted Bento Mini-Cards so there are NEVER 3 nested boxes inside each other!
    if (depth === 1 && hasNestedChildren) {
      const groupGlyph = resolvedSubIcon || t("icon_layers", "layers");
      return (
        <div
          key={`${sub.title || "subgroup"}-${subIdx}`}
          className={`flex flex-col gap-3 min-w-0 ${
            subIdx > 0
              ? "pt-4 mt-1 border-t border-[color-mix(in_srgb,var(--text)_10%,transparent)]"
              : "pt-1"
          } ${spanFull ? "md:col-span-2" : ""}`}
        >
          {(sub.title || resolvedSubIcon) && (
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className={`w-7 h-7 rounded-lg glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0 ${vStyle.colorClass}`}
              >
                <span className="material-symbols-outlined !text-[15px]">
                  {groupGlyph}
                </span>
              </div>
              {sub.title && (
                <h4 className="text-xs sm:text-[13.5px] font-black tracking-tight text-[var(--text)] leading-snug m-0">
                  {renderCleanInlineText(tr(sub.title))}
                </h4>
              )}
            </div>
          )}
          {subParas.length > 0 && (
            <div className="flex flex-col gap-1.5 px-0.5 text-xs text-[color-mix(in_srgb,var(--text)_78%,transparent)] leading-relaxed">
              {subParas.map((p, pIdx) => (
                <p key={pIdx} className="m-0">
                  {renderCleanInlineText(tr(p))}
                </p>
              ))}
            </div>
          )}
          {renderStepsList(sub.steps, vStyle.colorClass)}
          {renderCodeBlockBox(sub.codeBlock)}
          <div
            className={`grid grid-cols-1 ${
              spanFull && sub.subItems!.length > 1 ? "md:grid-cols-2" : ""
            } gap-3 items-stretch`}
          >
            {sub.subItems!.map((child, chIdx) =>
              renderSubItemNode(
                child,
                chIdx,
                spanFull ? (childSpans[chIdx] ?? false) : false,
                depth + 1
              )
            )}
          </div>
        </div>
      );
    }

    // CASE 2: Untitled compact bullet / instruction step (e.g. "Press Win + R to open Run")
    if (!sub.title?.trim() && !sub.codeBlock && (!sub.steps || sub.steps.length === 0)) {
      return (
        <div
          key={`step-leaf-${subIdx}`}
          className={`rounded-2xl px-3.5 py-2.5 glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-start gap-2.5 min-w-0 ${
            vStyle.borderClass
          } ${spanFull ? "md:col-span-2" : ""}`}
        >
          <span
            className={`material-symbols-outlined !text-[15px] mt-0.5 shrink-0 ${vStyle.colorClass}`}
          >
            {resolvedSubIcon || t("icon_check_circle", "check_circle")}
          </span>
          <div className="flex flex-col gap-1 text-xs text-[color-mix(in_srgb,var(--text)_88%,transparent)] leading-relaxed min-w-0">
            {subParas.map((p, pIdx) => (
              <p key={pIdx} className="m-0">
                {renderCleanInlineText(tr(p))}
              </p>
            ))}
          </div>
        </div>
      );
    }

    // CASE 3: Leaf Bento Mini-Card (Depth 1 leaf OR Depth 2 leaf inside a Sub-Group!)
    return (
      <div
        key={`${sub.title || "sub"}-${subIdx}`}
        className={`glass-surface rounded-2xl p-3.5 sm:p-4 flex flex-col gap-2 min-w-0 h-full border border-[color-mix(in_srgb,var(--text)_10%,transparent)] ${
          vStyle.borderClass
        } ${spanFull ? "md:col-span-2" : ""}`}
      >
        {(sub.title || resolvedSubIcon) && (
          <div className="flex items-center gap-2 min-w-0">
            {resolvedSubIcon && (
              <span
                className={`material-symbols-outlined !text-[15px] shrink-0 ${vStyle.colorClass}`}
              >
                {resolvedSubIcon}
              </span>
            )}
            {sub.title && (
              <span
                className={`text-xs sm:text-[13px] font-bold leading-snug ${
                  inferredVariant && inferredVariant !== "default"
                    ? vStyle.colorClass
                    : "text-[var(--text)]"
                }`}
              >
                {renderCleanInlineText(tr(sub.title))}
              </span>
            )}
          </div>
        )}
        {subParas.length > 0 && (
          <div className="flex flex-col gap-1.5 text-xs text-[color-mix(in_srgb,var(--text)_82%,transparent)] leading-relaxed">
            {subParas.map((p, pIdx) => (
              <p key={pIdx} className="m-0">
                {renderCleanInlineText(tr(p))}
              </p>
            ))}
          </div>
        )}
        {renderStepsList(sub.steps, vStyle.colorClass)}
        {renderCodeBlockBox(sub.codeBlock)}
      </div>
    );
  };

  const renderSectionImages = (images?: string[]) => {
    if (hideImages || !images || images.length === 0) return null;
    return (
      <div className="flex flex-col gap-3 w-full">
        {images.map((src, imgIdx) => {
          const isExpanded = expandedImage === src;
          return (
            <div
              key={`${src}-${imgIdx}`}
              onClick={() => setExpandedImage(isExpanded ? null : src)}
              className="group block overflow-hidden rounded-2xl border border-[color-mix(in_srgb,var(--text)_10%,transparent)] shadow-lg glass-surface relative cursor-pointer transition-all duration-500"
            >
              <img
                src={src}
                alt=""
                className={`w-full object-cover transition-all duration-500 ${
                  isExpanded
                    ? "max-h-none"
                    : "max-h-96 group-hover:scale-[1.02]"
                }`}
              />
              <span className="absolute top-3 right-3 bg-black/50 hover:bg-black/80 rounded-full w-9 h-9 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-all duration-300 pointer-events-none backdrop-blur-md border border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
                <span className="material-symbols-outlined !text-[18px] text-white">
                  {isExpanded
                    ? t("icon_close_fullscreen", "close_fullscreen")
                    : t("icon_fullscreen", "fullscreen")}
                </span>
              </span>
            </div>
          );
        })}
      </div>
    );
  };

  const fallbackPlainBody = cleanCardParagraph(stripPostBuilderComment(content || ""));

  if (parsed.sections.length === 0) {
    return (
      <div className="flex flex-col gap-3.5 min-w-0">
        {parsed.introTitle && (
          <div className="flex items-center gap-3 px-1 pt-1">
            <span className="material-symbols-outlined !text-[22px] sm:!text-[24px] text-[var(--accent)] shrink-0">
              {resolveSectionIcon(parsed.introTitle, parsed.introIcon)}
            </span>
            <h2 className="text-lg sm:text-xl font-black tracking-tight text-[var(--text)] leading-snug">
              {renderCleanInlineText(tr(parsed.introTitle))}
            </h2>
          </div>
        )}
        {(parsed.intro || fallbackPlainBody) && (
          <div className="glass-panel rounded-3xl p-5 sm:p-6 flex flex-col gap-3 text-xs sm:text-[13px] text-[color-mix(in_srgb,var(--text)_82%,transparent)] leading-relaxed break-words">
            {(parsed.intro || fallbackPlainBody)
              .split(/\n{2,}/)
              .filter(Boolean)
              .map((para, pIdx) => (
                <p key={pIdx}>{renderCleanInlineText(tr(para))}</p>
              ))}
          </div>
        )}
        {renderSectionImages(parsed.introImages)}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5 min-w-0">
      {!hideIntro &&
        (parsed.introTitle ||
          parsed.intro ||
          (parsed.introImages && parsed.introImages.length > 0)) && (
          <UniversalGroup
            title={
              parsed.introTitle
                ? renderCleanInlineText(tr(parsed.introTitle))
                : undefined
            }
            icon={
              parsed.introTitle
                ? resolveSectionIcon(parsed.introTitle, parsed.introIcon)
                : undefined
            }
          >
            {parsed.intro && (
              <div className="flex flex-col gap-2.5">
                {parsed.intro
                  .split(/\n{2,}/)
                  .filter(Boolean)
                  .map((para, pIdx) => (
                    <p
                      key={pIdx}
                      className="text-xs sm:text-[13px] text-[color-mix(in_srgb,var(--text)_84%,transparent)] leading-relaxed m-0"
                    >
                      {renderCleanInlineText(tr(para))}
                    </p>
                  ))}
              </div>
            )}
            {renderSectionImages(parsed.introImages)}
          </UniversalGroup>
        )}

      {tabbedSections && parsed.sections.length >= 2 && (() => {
        const tabGridCls =
          parsed.sections.length === 2
            ? "grid-cols-2 gap-2.5"
            : parsed.sections.length === 3
              ? "grid-cols-1 sm:grid-cols-3 gap-2.5"
              : "grid-cols-2 sm:grid-cols-4 gap-2.5";
        return (
          <SidePanelFilterBar className={tabGridCls}>
            {parsed.sections.map((sec, idx) => {
              const rawSecTitle = stripPostBuilderComment(sec.title || "")
                .replace(/\\?\[ICON:[a-zA-Z0-9_-]+\\?\]/gi, "")
                .replace(/\*\*/g, "")
                .trim();
              const shortTitle =
                rawSecTitle ||
                `${t("section", "Section")} ${String(idx + 1).padStart(2, "0")}`;
              const cardCount = sec.cards.length;
              const valueMeta =
                cardCount > 0
                  ? `${cardCount} ${
                      cardCount === 1 ? t("item", "Item") : t("items", "Items")
                    }`
                  : `${String(idx + 1).padStart(2, "0")}/${String(
                      parsed.sections.length
                    ).padStart(2, "0")}`;
              return (
                <DashboardStatTile
                  key={`doc-sec-tab-${idx}`}
                  variant="filter"
                  active={activeSectionIdx === idx}
                  onClick={() => setActiveSectionIdx(idx)}
                  icon={resolveSectionIcon(sec.title, sec.icon)}
                  label={tr(shortTitle)}
                  value={valueMeta}
                  colorClass="text-[var(--accent)]"
                  bgClass="bg-[var(--accent)]/10 border-[var(--accent)]/20"
                />
              );
            })}
          </SidePanelFilterBar>
        );
      })()}

      {(tabbedSections && parsed.sections.length >= 2
        ? [parsed.sections[Math.min(activeSectionIdx, parsed.sections.length - 1)]]
        : parsed.sections
      ).map((section, sIdx) => {
        const orderedCards = section.cards;
        const spanFullFlags = resolveOrderedCardSpans(orderedCards);

        const sectionBody = (
          <>
            {section.description && (
              <div
                className={`flex flex-col gap-2 ${
                  orderedCards.length > 0
                    ? "pb-3 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)]"
                    : ""
                }`}
              >
                {section.description
                  .split(/\n{2,}/)
                  .filter(Boolean)
                  .map((para, pIdx) => (
                    <p
                      key={pIdx}
                      className="text-xs sm:text-[13px] text-[color-mix(in_srgb,var(--text)_82%,transparent)] leading-relaxed m-0"
                    >
                      {renderCleanInlineText(tr(para))}
                    </p>
                  ))}
              </div>
            )}

            {orderedCards.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 items-stretch">
                {orderedCards.map((card, cIdx) => {
                  const spanFull = spanFullFlags[cIdx] ?? false;
                  const inferredCardVariant =
                    card.variant ||
                    (/^(?:hard rule|critical|danger)\b/i.test(
                      (card.title || "").trim()
                    )
                      ? "danger"
                      : /^(?:warning|caution|important)\b/i.test(
                            (card.title || "").trim()
                          )
                        ? "warning"
                        : /^(?:tip|pro tip|rule of thumb)\b/i.test(
                              (card.title || "").trim()
                            )
                          ? "tip"
                          : undefined);
                  const vStyle = resolveVariantStyle(inferredCardVariant);
                  const resolvedCardIcon = card.icon
                    ? t(`icon_${card.icon}`, card.icon)
                    : vStyle.defaultIcon;
                  const hasSubItems = Boolean(
                    card.subItems && card.subItems.length > 0
                  );
                  const subSpans = hasSubItems
                    ? resolveOrderedSubItemSpans(card.subItems!)
                    : [];

                  return (
                    <div
                      key={`${card.title || "card"}-${cIdx}`}
                      className={`glass-surface rounded-2xl p-4 flex flex-col gap-3 min-w-0 h-full border border-[color-mix(in_srgb,var(--text)_10%,transparent)] ${
                        vStyle.borderClass
                      } ${spanFull ? "md:col-span-2" : ""}`}
                    >
                      {(card.title || resolvedCardIcon) && (
                        <div className="flex items-center gap-2.5 min-w-0">
                          {(resolvedCardIcon || hasSubItems) && (
                            <div
                              className={`w-7 h-7 rounded-lg glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0 ${vStyle.colorClass}`}
                            >
                              <span className="material-symbols-outlined !text-[15px]">
                                {resolvedCardIcon ||
                                  resolveSectionIcon(card.title)}
                              </span>
                            </div>
                          )}
                          {card.title && (
                            <h3 className="text-xs sm:text-sm font-black tracking-tight text-[var(--text)] leading-snug m-0">
                              {renderCleanInlineText(tr(card.title))}
                            </h3>
                          )}
                        </div>
                      )}
                      {card.paragraphs.length > 0 && (
                        <div className="flex flex-col gap-2 text-xs text-[color-mix(in_srgb,var(--text)_82%,transparent)] leading-relaxed">
                          {card.paragraphs.map((p, pIdx) => (
                            <p key={pIdx} className="m-0">
                              {renderCleanInlineText(tr(p))}
                            </p>
                          ))}
                        </div>
                      )}
                      {renderStepsList(card.steps, vStyle.colorClass)}
                      {renderCodeBlockBox(card.codeBlock)}
                      {hasSubItems && (
                        <div
                          className={`grid grid-cols-1 ${
                            spanFull && card.subItems!.length > 1
                              ? "md:grid-cols-2"
                              : ""
                          } gap-3 pt-0.5 items-stretch`}
                        >
                          {card.subItems!.map((sub, subIdx) =>
                            renderSubItemNode(
                              sub,
                              subIdx,
                              spanFull ? (subSpans[subIdx] ?? false) : false,
                              1
                            )
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {renderSectionImages(section.images)}
          </>
        );

        if (!section.title) {
          return (
            <div key={`untitled-sec-${sIdx}`} className="flex flex-col gap-3.5">
              {sectionBody}
            </div>
          );
        }

        return (
          <UniversalGroup
            key={`${section.title}-${sIdx}`}
            title={renderCleanInlineText(tr(section.title))}
            icon={resolveSectionIcon(section.title, section.icon)}
          >
            {sectionBody}
          </UniversalGroup>
        );
      })}
    </div>
  );
}

