import React, { useState, useEffect, useMemo } from "react";
import { useLexicon } from "../../LexiconContext";
import { PillarInfoCard, SidePanelAccordion, StatBox, UniversalGroup } from "../universal/UniversalLayout";
import {
  ActionPill,
  DashboardStatTile,
  EmptyState,
  SidePanel,
  SidePanelFilterBar,
  SidePanelHeroCard,
  VAULT_CHIP_CLASS,
} from "../../shared";
import { UniversalCard } from "../universal/UniversalCard";
import { CommandScreenSectionHeading } from "../../hub-components/SharedCommandScreenLayout";
import { renderDirectiveHeading } from "../InteractiveForkingGuideView";
import { HoverTooltip } from "../../shared-components/alerts";
import { handleOpenUrl } from "../../shared";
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
          className="[box-decoration-break:clone] [-webkit-box-decoration-break:clone] px-1.5 py-0.5 rounded-md bg-[color-mix(in_srgb,var(--text)_7%,transparent)] border border-[color-mix(in_srgb,var(--text)_10%,transparent)] font-mono text-[11px] font-medium text-[var(--text)] mx-[1px]"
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
      .catch(() => { });
    const onPipelineUpdated = (e: any) => {
      if (active && e?.detail) {
        setPipelineConfig(e.detail);
      } else if (active) {
        getKeepersPipelineConfig(false)
          .then((cfg) => {
            if (active && cfg) setPipelineConfig(cfg);
          })
          .catch(() => { });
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
    const formatUniformDate = (raw: string) => {
      const parsed = new Date(raw);
      if (!Number.isNaN(parsed.getTime())) {
        return parsed.toLocaleDateString(undefined, {
          year: "numeric",
          month: "short",
          day: "numeric",
        });
      }
      return raw;
    };
    if (content) {
      const dateMatch = content.match(
        /\*\*(?:Effective Date|Last Updated|Last Synchronized):\*\*\s*([^\n\r]+)/i,
      );
      if (dateMatch?.[1]?.trim()) {
        const cleaned = dateMatch[1]
          .split("|")[0]
          .replace(/[*`]/g, "")
          .trim();
        if (cleaned) return formatUniformDate(cleaned);
      }
    }
    if (updatedAt) {
      return formatUniformDate(updatedAt);
    }
    return formatUniformDate(stableDateDisplay);
  }, [content, updatedAt, stableDateDisplay]);

  const resolvedVersion = React.useMemo(() => {
    if (content) {
      const verMatch = content.match(
        /\*\*(?:Document Version|Version):\*\*\s*([^\n\r]+)/i,
      );
      if (verMatch?.[1]?.trim()) {
        const cleaned = verMatch[1]
          .split("|")[0]
          .replace(/[*`]/g, "")
          .trim();
        if (cleaned) return cleaned;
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
  drawerMode = false,
}: {
  content: string;
  forceTranslate?: boolean;
  hideIntro?: boolean;
  hideImages?: boolean;
  tabbedSections?: boolean;
  drawerMode?: boolean;
}) {
  const { t, td } = useLexicon();
  const [expandedImage, setExpandedImage] = useState<string | null>(null);
  const [drawerSearch, setDrawerSearch] = useState("");
  const [selectedDrawerSectionIdx, setSelectedDrawerSectionIdx] = useState<number | null>(null);
  const parsed = useMemo(
    () => parseMarkdownIntoReleaseSections(content || ""),
    [content]
  );

  const firstContentSectionIdx = useMemo(() => {
    const idx = parsed.sections.findIndex(
      (sec) =>
        Boolean(sec.description?.trim()) ||
        sec.cards.length > 0 ||
        Boolean(sec.images && sec.images.length > 0)
    );
    return idx >= 0 ? idx : 0;
  }, [parsed.sections]);

  const [activeSectionIdx, setActiveSectionIdx] = useState<number>(firstContentSectionIdx);

  useEffect(() => {
    setActiveSectionIdx(firstContentSectionIdx);
    setSelectedDrawerSectionIdx(null);
    setDrawerSearch("");
  }, [content, firstContentSectionIdx]);
  const tr = (text?: string) => {
    if (!text) return "";
    return td ? td(text, { forceTranslate }) : text;
  };

  const resolveVariantStyle = (variant?: VisualBlockVariant) => {
    if (variant === "danger") {
      return {
        borderClass: "",
        railClass: "border-l-2 border-[color-mix(in_srgb,var(--danger)_55%,transparent)]",
        colorVar: "var(--danger)",
        colorClass: "text-[var(--danger)]",
        defaultIcon: t("icon_gpp_maybe", "gpp_maybe"),
      };
    }
    if (variant === "warning") {
      return {
        borderClass: "",
        railClass: "border-l-2 border-[color-mix(in_srgb,var(--warning)_55%,transparent)]",
        colorVar: "var(--warning)",
        colorClass: "text-[var(--warning)]",
        defaultIcon: t("icon_warning", "warning"),
      };
    }
    if (variant === "tip") {
      return {
        borderClass: "",
        railClass: "border-l-2 border-[color-mix(in_srgb,var(--success)_55%,transparent)]",
        colorVar: "var(--success)",
        colorClass: "text-[var(--success)]",
        defaultIcon: t("icon_tips_and_updates", "tips_and_updates"),
      };
    }
    if (variant === "info") {
      return {
        borderClass: "",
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
          className={`flex flex-col gap-3 min-w-0 ${subIdx > 0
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
            className={`grid grid-cols-1 ${spanFull && sub.subItems!.length > 1 ? "md:grid-cols-2" : ""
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
          className={`rounded-2xl px-3.5 py-2.5 glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-start gap-2.5 min-w-0 ${vStyle.borderClass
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
        className={`glass-surface rounded-2xl p-3.5 sm:p-4 flex flex-col gap-2 min-w-0 h-full border border-[color-mix(in_srgb,var(--text)_10%,transparent)] ${vStyle.borderClass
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
                className={`text-xs sm:text-[13px] font-bold leading-snug ${inferredVariant && inferredVariant !== "default"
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
                className={`w-full object-cover transition-all duration-500 ${isExpanded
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

      {(() => {
        const nonEmptySections = parsed.sections
          .map((sec, idx) => ({ sec, idx }))
          .filter(
            ({ sec }) =>
              Boolean(sec.description?.trim()) ||
              sec.cards.length > 0 ||
              Boolean(sec.images && sec.images.length > 0)
          );
        const nonEmptySectionsCount = nonEmptySections.length;
        const useTopTabBar =
          tabbedSections &&
          nonEmptySectionsCount >= 2 &&
          nonEmptySectionsCount <= 6;
        const effectiveActiveIdx = useTopTabBar
          ? nonEmptySections.some((e) => e.idx === activeSectionIdx)
            ? activeSectionIdx
            : nonEmptySections[0]?.idx ?? 0
          : activeSectionIdx;
        let accordionOrder = 0;

        const renderSectionBodyContent = (
          section: (typeof parsed.sections)[number],
          options?: { skipDescription?: boolean; wrapProseInCard?: boolean }
        ) => {
          const orderedCards = section.cards;
          const spanFullFlags = resolveOrderedCardSpans(orderedCards);
          return (
            <>
              {!options?.skipDescription && section.description && (
                options?.wrapProseInCard ? (
                  <div className="glass-surface rounded-2xl p-4 sm:p-5 flex flex-col gap-3 border border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
                    {section.description
                      .split(/\n{2,}/)
                      .filter(Boolean)
                      .map((para, pIdx) => (
                        <p
                          key={pIdx}
                          className="text-xs sm:text-[13px] text-[color-mix(in_srgb,var(--text)_88%,transparent)] leading-relaxed m-0"
                        >
                          {renderCleanInlineText(tr(para))}
                        </p>
                      ))}
                  </div>
                ) : (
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
                )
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

                    const isFlatTableRowCard =
                      hasSubItems &&
                      card.paragraphs.length === 0 &&
                      !card.codeBlock &&
                      (!card.steps || card.steps.length === 0) &&
                      card.subItems!.every(
                        (sub) =>
                          Boolean(sub.title?.trim()) &&
                          !sub.subItems?.length &&
                          !sub.codeBlock &&
                          (!sub.steps || sub.steps.length === 0)
                      );

                    const cleanRowTitle = (card.title || "").replace(/`/g, "").trim();
                    const isCompactIndexedRow =
                      isFlatTableRowCard &&
                      card.subItems!.length === 2 &&
                      cleanRowTitle.length > 0 &&
                      cleanRowTitle.length <= 12;

                    if (isCompactIndexedRow) {
                      const [primaryField, detailField] = card.subItems!;
                      const versionPill = /^\d+$/.test(cleanRowTitle)
                        ? `v${cleanRowTitle}`
                        : cleanRowTitle;
                      const cleanFilenameTitle = (primaryField.body || "")
                        .replace(/`([^`]+)`/g, "$1")
                        .replace(/\*\*([^*]+?)\*\*/g, "$1")
                        .trim();
                      return (
                        <PillarInfoCard
                          key={`${card.title || "row"}-${cIdx}`}
                          icon={resolvedCardIcon || t("icon_database", "database")}
                          iconColorClass={vStyle.colorClass}
                          title={
                            <span className="no-text-case font-mono text-[12px] font-bold tracking-tight break-all">
                              {tr(cleanFilenameTitle)}
                            </span>
                          }
                          description={
                            detailField.body
                              ? renderCleanInlineText(tr(detailField.body))
                              : undefined
                          }
                          footerLeft={renderCleanInlineText(tr(primaryField.title || ""))}
                          badgeLabel={versionPill}
                          badgeIcon={t("icon_tag", "tag")}
                          badgeColorClass={vStyle.colorClass}
                          className={spanFull ? "md:col-span-2" : ""}
                        />
                      );
                    }

                    if (isFlatTableRowCard) {
                      return (
                        <PillarInfoCard
                          key={`${card.title || "tblrow"}-${cIdx}`}
                          icon={resolvedCardIcon || resolveSectionIcon(card.title)}
                          iconColorClass={vStyle.colorClass}
                          title={
                            card.title ? renderCleanInlineText(tr(card.title)) : undefined
                          }
                          className={spanFull ? "md:col-span-2" : ""}
                        >
                          <div
                            className={
                              spanFull
                                ? "grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-3 min-w-0"
                                : "flex flex-col gap-2.5 min-w-0"
                            }
                          >
                            {card.subItems!.map((sub, subIdx) => {
                              const isLongField =
                                spanFull &&
                                ((sub.body || "").length > 90 ||
                                  (subSpans[subIdx] ?? false));

                              return (
                                <div
                                  key={`${sub.title}-${subIdx}`}
                                  className={`flex flex-col gap-1 min-w-0 ${
                                    isLongField ? "sm:col-span-2" : ""
                                  }`}
                                >
                                  <span className="text-xs sm:text-[13px] font-bold leading-snug text-[var(--text)]">
                                    {renderCleanInlineText(tr(sub.title))}
                                  </span>
                                  <div className="text-xs text-[color-mix(in_srgb,var(--text)_82%,transparent)] leading-relaxed break-words">
                                    {renderCleanInlineText(tr(sub.body || ""))}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </PillarInfoCard>
                      );
                    }

                    return (
                      <div
                        key={`${card.title || "card"}-${cIdx}`}
                        className={`glass-surface rounded-2xl p-3.5 sm:p-4 flex flex-col gap-3 min-w-0 h-full border border-[color-mix(in_srgb,var(--text)_10%,transparent)] ${vStyle.borderClass} ${
                          spanFull ? "md:col-span-2" : ""
                        }`}
                      >
                        {(card.title || resolvedCardIcon) && (
                          <div className="flex items-center gap-2.5 min-w-0">
                            {(resolvedCardIcon || hasSubItems) && (
                              <div
                                className={`w-7 h-7 rounded-lg glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0 ${vStyle.colorClass}`}
                              >
                                <span className="material-symbols-outlined !text-[15px]">
                                  {resolvedCardIcon || resolveSectionIcon(card.title)}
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
        };

        if (drawerMode && nonEmptySections.length >= 2) {
          const normSearch = drawerSearch.trim().toLowerCase();

          // Group sections under parent/Part dividers so Part A & Part B never bleed together
          type DrawerGroup = {
            id: string;
            heading?: string;
            subtitle?: string;
            icon?: string;
            entries: Array<{ sec: (typeof parsed.sections)[number]; idx: number }>;
          };

          const rawGroups: DrawerGroup[] = [];
          let currentGroup: DrawerGroup = { id: "grp_0", entries: [] };

          parsed.sections.forEach((sec, idx) => {
            const isSecEmpty =
              !sec.description?.trim() &&
              sec.cards.length === 0 &&
              (!sec.images || sec.images.length === 0);
            const isPartLead =
              Boolean(sec.title?.trim()) &&
              sec.cards.length === 0 &&
              (!sec.images || sec.images.length === 0) &&
              (/^(?:Part\s+[A-Z0-9]+|Section\s+[A-Z0-9]+|Phase\s+[0-9]+)\b/i.test(
                sec.title.trim()
              ) ||
                (Boolean(sec.description?.trim()) &&
                  (sec.description || "").trim().endsWith(":") &&
                  idx + 1 < parsed.sections.length));

            if ((isSecEmpty && sec.title?.trim()) || isPartLead) {
              if (currentGroup.entries.length > 0 || currentGroup.heading) {
                rawGroups.push(currentGroup);
              }
              currentGroup = {
                id: `grp_${idx}`,
                heading: sec.title.trim(),
                subtitle: sec.description?.trim() || undefined,
                icon: resolveSectionIcon(sec.title, sec.icon),
                entries: [],
              };
              return;
            }

            if (!isSecEmpty) {
              currentGroup.entries.push({ sec, idx });
            }
          });
          if (currentGroup.entries.length > 0) {
            rawGroups.push(currentGroup);
          }

          const filteredGroups = rawGroups
            .map((grp) => ({
              ...grp,
              entries: grp.entries.filter(({ sec }) => {
                if (!normSearch) return true;
                const hay = `${grp.heading || ""} ${sec.title || ""} ${sec.description || ""} ${sec.cards
                  .map(
                    (c) =>
                      `${c.title || ""} ${c.paragraphs.join(" ")} ${(c.subItems || [])
                        .map((si) => `${si.title || ""} ${si.body || ""}`)
                        .join(" ")}`
                  )
                  .join(" ")}`.toLowerCase();
                return hay.includes(normSearch);
              }),
            }))
            .filter((grp) => grp.entries.length > 0);

          const activeDrawerGroup =
            selectedDrawerSectionIdx !== null
              ? rawGroups.find((g) =>
                  g.entries.some((e) => e.idx === selectedDrawerSectionIdx)
                ) || null
              : null;
          const activeDrawerEntry =
            selectedDrawerSectionIdx !== null
              ? nonEmptySections.find((e) => e.idx === selectedDrawerSectionIdx) || null
              : null;
          const activeDrawerPos =
            activeDrawerGroup && activeDrawerEntry
              ? activeDrawerGroup.entries.findIndex(
                  (e) => e.idx === activeDrawerEntry.idx
                ) + 1
              : activeDrawerEntry
                ? nonEmptySections.findIndex((e) => e.idx === activeDrawerEntry.idx) + 1
                : 0;
          const activeDrawerTotal =
            activeDrawerGroup?.entries.length || nonEmptySections.length;

          const activeHeroHasCards = Boolean(
            activeDrawerEntry && activeDrawerEntry.sec.cards.length > 0
          );
          const activeHeroDesc = activeDrawerEntry
            ? activeHeroHasCards && activeDrawerEntry.sec.description?.trim()
              ? activeDrawerEntry.sec.description.trim()
              : activeDrawerGroup?.heading
                ? tr(activeDrawerGroup.heading)
                : ""
            : "";

          return (
            <div className="flex flex-col gap-5 w-full">
              <ActionPill
                searchQuery={drawerSearch}
                setSearchQuery={setDrawerSearch}
                searchPlaceholder={t("sd_doc_search_placeholder", "Search sections or details...") as string}
                className="w-full"
              />

              {filteredGroups.length === 0 ? (
                <EmptyState
                  icon={t("icon_menu_book", "menu_book")}
                  title={t("no_results", "No matching items found.")}
                />
              ) : (
                <div className="flex flex-col gap-6 w-full">
                  {filteredGroups.map((grp) => (
                    <div key={grp.id} className="flex flex-col gap-3.5 w-full">
                      {grp.heading && (
                        <CommandScreenSectionHeading
                          title={renderDirectiveHeading(tr(grp.heading))}
                          subtitle={grp.subtitle ? tr(grp.subtitle) : undefined}
                          icon={grp.icon || t("icon_folder_special", "folder_special")}
                        />
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
                        {grp.entries.map(({ sec, idx }, entryPos) => {
                          const secOrder = entryPos + 1;
                          const groupLen = grp.entries.length;
                          const secTitle = sec.title?.trim()
                            ? tr(sec.title)
                            : t("overview", "Overview");
                          const secIcon = sec.title?.trim()
                            ? resolveSectionIcon(sec.title, sec.icon)
                            : t("icon_info", "info");
                          const previewRaw =
                            sec.description?.trim() ||
                            sec.cards[0]?.paragraphs[0] ||
                            sec.cards[0]?.subItems
                              ?.map((si) => si.body || si.title)
                              .filter(Boolean)
                              .slice(0, 2)
                              .join(" • ") ||
                            sec.cards
                              .slice(0, 3)
                              .map((c) => c.title)
                              .filter(Boolean)
                              .join(" • ") ||
                            "";
                          const itemCountLabel =
                            sec.cards.length > 0
                              ? `${sec.cards.length} ${
                                  sec.cards.length === 1
                                    ? t("item", "Item")
                                    : t("items", "Items")
                                }`
                              : `${t("section", "Section")} ${String(secOrder).padStart(2, "0")}`;

                          return (
                            <UniversalCard
                              key={`drawer-sec-${idx}`}
                              layout="vertical-compact"
                              icon={secIcon}
                              title={secTitle}
                              subtitle={
                                grp.heading
                                  ? tr(grp.heading)
                                  : `${t("section", "Section")} ${String(secOrder).padStart(2, "0")} ${t("of", "of")} ${groupLen}`
                              }
                              onClick={() => setSelectedDrawerSectionIdx(idx)}
                              className="w-full h-full"
                              imageOverlay={
                                <div className="absolute top-3 left-3 flex flex-wrap gap-2 z-30">
                                  <span className={VAULT_CHIP_CLASS}>
                                    <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                                      {secIcon}
                                    </span>
                                    <span>{`${String(secOrder).padStart(2, "0")}/${String(groupLen).padStart(2, "0")}`}</span>
                                  </span>
                                </div>
                              }
                              footer={
                                <div className="flex items-center justify-between gap-2 w-full">
                                  <span className="text-[10px] font-mono font-bold text-[var(--subtext)] opacity-80">
                                    {itemCountLabel}
                                  </span>
                                  <span className="text-[10px] font-black text-[var(--text)] opacity-85 group-hover/card:opacity-100 group-hover/card:text-[var(--accent)] uppercase tracking-widest transition-colors flex items-center gap-1 shrink-0 ml-auto">
                                    <span>{t("inspect", "Inspect")}</span>
                                    <span className="material-symbols-outlined !text-[13px] leading-none">
                                      {t("icon_arrow_forward", "arrow_forward")}
                                    </span>
                                  </span>
                                </div>
                              }
                            >
                              {previewRaw && (
                                <p className="text-xs text-[var(--subtext)] opacity-85 leading-relaxed line-clamp-2 m-0">
                                  {renderCleanInlineText(tr(previewRaw))}
                                </p>
                              )}
                            </UniversalCard>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {activeDrawerEntry && (
                <SidePanel
                  isOpen={true}
                  onClose={() => setSelectedDrawerSectionIdx(null)}
                  title={
                    activeDrawerEntry.sec.title?.trim()
                      ? tr(activeDrawerEntry.sec.title)
                      : t("overview", "Overview")
                  }
                  subtitle={
                    activeDrawerGroup?.heading
                      ? tr(activeDrawerGroup.heading)
                      : `${t("section", "Section")} ${String(activeDrawerPos).padStart(2, "0")} ${t("of", "of")} ${activeDrawerTotal}`
                  }
                  icon={
                    activeDrawerEntry.sec.title?.trim()
                      ? resolveSectionIcon(
                          activeDrawerEntry.sec.title,
                          activeDrawerEntry.sec.icon
                        )
                      : t("icon_info", "info")
                  }
                  widthClass="w-[94vw] sm:w-[86vw] lg:w-[68vw] max-w-4xl"
                  panelZ="z-[50021]"
                  backdropZ="z-[50020]"
                >
                  <div className="flex flex-col gap-5 pb-16 w-full">
                    <SidePanelHeroCard
                      icon={
                        activeDrawerEntry.sec.title?.trim()
                          ? resolveSectionIcon(
                              activeDrawerEntry.sec.title,
                              activeDrawerEntry.sec.icon
                            )
                          : t("icon_info", "info")
                      }
                      overline={`${t("section", "Section")} ${String(activeDrawerPos).padStart(2, "0")} ${t("of", "of")} ${activeDrawerTotal}`}
                      title={
                        activeDrawerEntry.sec.title?.trim()
                          ? tr(activeDrawerEntry.sec.title)
                          : t("overview", "Overview")
                      }
                      description={activeHeroDesc ? renderCleanInlineText(activeHeroDesc) : undefined}
                      badge={
                        activeDrawerEntry.sec.cards.length > 0
                          ? `${activeDrawerEntry.sec.cards.length} ${
                              activeDrawerEntry.sec.cards.length === 1
                                ? t("item", "Item")
                                : t("items", "Items")
                            }`
                          : t("overview", "Overview")
                      }
                      variant="accent"
                    >
                      <div className="grid grid-cols-2 gap-3 w-full">
                        <StatBox
                          className="w-full"
                          icon={t("icon_menu_book", "menu_book")}
                          iconColorClass="text-[var(--accent)]"
                          label={t("section", "Section")}
                          value={`${String(activeDrawerPos).padStart(2, "0")} / ${String(activeDrawerTotal).padStart(2, "0")}`}
                        />
                        <StatBox
                          className="w-full"
                          icon={
                            activeDrawerEntry.sec.cards.length > 0
                              ? t("icon_checklist", "checklist")
                              : t("icon_article", "article")
                          }
                          iconColorClass="text-[var(--accent)]"
                          label={t("contents", "Contents")}
                          value={
                            activeDrawerEntry.sec.cards.length > 0
                              ? `${activeDrawerEntry.sec.cards.length} ${
                                  activeDrawerEntry.sec.cards.length === 1
                                    ? t("item", "Item")
                                    : t("items", "Items")
                                }`
                              : t("policy_brief", "Policy Brief")
                          }
                        />
                      </div>
                    </SidePanelHeroCard>
                    {renderSectionBodyContent(activeDrawerEntry.sec, {
                      skipDescription:
                        activeHeroHasCards &&
                        Boolean(activeDrawerEntry.sec.description?.trim()),
                      wrapProseInCard: !activeHeroHasCards,
                    })}
                  </div>
                </SidePanel>
              )}
            </div>
          );
        }

        return (
          <>
            {useTopTabBar && (
              <SidePanelFilterBar className="gap-2.5">
                {nonEmptySections.map(({ sec, idx }, tabPos) => {
                  const tabTitle = sec.title?.trim()
                    ? tr(sec.title)
                    : t("overview", "Overview");
                  const tabIcon = sec.title?.trim()
                    ? resolveSectionIcon(sec.title, sec.icon)
                    : t("icon_info", "info");
                  const shortCount =
                    sec.cards.length > 0
                      ? `${sec.cards.length} ${sec.cards.length === 1
                        ? t("item", "Item")
                        : t("items", "Items")
                      }`
                      : `${String(tabPos + 1).padStart(2, "0")}/${String(
                        nonEmptySectionsCount
                      ).padStart(2, "0")}`;
                  return (
                    <DashboardStatTile
                      key={`mdtab_${idx}`}
                      variant="filter"
                      className="!w-full"
                      icon={tabIcon}
                      label={shortCount}
                      number={tabTitle}
                      colorClass="text-[var(--accent)]"
                      isActive={effectiveActiveIdx === idx}
                      onClick={() => setActiveSectionIdx(idx)}
                    />
                  );
                })}
              </SidePanelFilterBar>
            )}

            {parsed.sections.map((section, sIdx) => {
              const isSectionEmpty =
                !section.description?.trim() &&
                section.cards.length === 0 &&
                (!section.images || section.images.length === 0);

              if (useTopTabBar) {
                if (isSectionEmpty || sIdx !== effectiveActiveIdx) return null;
              }

              // Pure parent divider heading (e.g. `## Part A: ...` whose steps live in following `###` sections)
              // Never render as an empty clickable accordion!
              if (isSectionEmpty && section.title) {
                return (
                  <div
                    key={`divider-${section.title}-${sIdx}`}
                    className="flex items-center gap-2.5 pt-2 pb-0.5 px-1"
                  >
                    <div className="w-7 h-7 rounded-lg glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] text-[var(--accent)] flex items-center justify-center shrink-0">
                      <span className="material-symbols-outlined !text-[15px]">
                        {resolveSectionIcon(section.title, section.icon)}
                      </span>
                    </div>
                    <span className="text-[11px] font-black uppercase tracking-wider text-[var(--text)] leading-snug">
                      {renderCleanInlineText(tr(section.title))}
                    </span>
                    <div className="flex-1 h-px bg-[color-mix(in_srgb,var(--text)_10%,transparent)]" />
                  </div>
                );
              }

              accordionOrder += 1;
              const displayAccordionIdx = accordionOrder;
              const orderedCards = section.cards;
              const spanFullFlags = resolveOrderedCardSpans(orderedCards);
              const useCollapsibleOutline =
                tabbedSections && !useTopTabBar && nonEmptySectionsCount >= 2;
              const isSectionOpen = !useCollapsibleOutline || activeSectionIdx === sIdx;

              const sectionBody = (
                <>
                  {section.description && (
                    <div
                      className={`flex flex-col gap-2 ${orderedCards.length > 0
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

                        const isFlatTableRowCard =
                          hasSubItems &&
                          card.paragraphs.length === 0 &&
                          !card.codeBlock &&
                          (!card.steps || card.steps.length === 0) &&
                          card.subItems!.every(
                            (sub) =>
                              Boolean(sub.title?.trim()) &&
                              !sub.subItems?.length &&
                              !sub.codeBlock &&
                              (!sub.steps || sub.steps.length === 0)
                          );

                        // Compact single-layer card for indexed 2-field tables (e.g. Version | Migration Filename | Summary)
                        const cleanRowTitle = (card.title || "").replace(/`/g, "").trim();
                        const isCompactIndexedRow =
                          isFlatTableRowCard &&
                          card.subItems!.length === 2 &&
                          cleanRowTitle.length > 0 &&
                          cleanRowTitle.length <= 12;

                        if (isCompactIndexedRow) {
                          const [primaryField, detailField] = card.subItems!;
                          const versionPill = /^\d+$/.test(cleanRowTitle)
                            ? `v${cleanRowTitle}`
                            : cleanRowTitle;
                          return (
                            <PillarInfoCard
                              key={`${card.title || "row"}-${cIdx}`}
                              icon={resolvedCardIcon || t("icon_database", "database")}
                              iconColorClass={vStyle.colorClass}
                              title={renderCleanInlineText(tr(primaryField.body || ""))}
                              description={
                                detailField.body
                                  ? renderCleanInlineText(tr(detailField.body))
                                  : undefined
                              }
                              footerLeft={renderCleanInlineText(tr(primaryField.title || ""))}
                              badgeLabel={versionPill}
                              badgeIcon={t("icon_tag", "tag")}
                              badgeColorClass={vStyle.colorClass}
                              className={spanFull ? "md:col-span-2" : ""}
                            />
                          );
                        }

                        // Clean single-layer Pillar-style key-value card for multi-column comparison tables
                        if (isFlatTableRowCard) {
                          return (
                            <PillarInfoCard
                              key={`${card.title || "tblrow"}-${cIdx}`}
                              icon={resolvedCardIcon || resolveSectionIcon(card.title)}
                              iconColorClass={vStyle.colorClass}
                              title={
                                card.title ? renderCleanInlineText(tr(card.title)) : undefined
                              }
                              className={spanFull ? "md:col-span-2" : ""}
                            >
                              <div
                                className={
                                  spanFull
                                    ? "grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-3 min-w-0"
                                    : "flex flex-col gap-2.5 min-w-0"
                                }
                              >
                                {card.subItems!.map((sub, subIdx) => {
                                  const isLongField =
                                    spanFull &&
                                    ((sub.body || "").length > 90 ||
                                      (subSpans[subIdx] ?? false));

                                  return (
                                    <div
                                      key={`${sub.title}-${subIdx}`}
                                      className={`flex flex-col gap-1 min-w-0 ${isLongField ? "sm:col-span-2" : ""
                                        }`}
                                    >
                                      <span className="text-xs sm:text-[13px] font-bold leading-snug text-[var(--text)]">
                                        {renderCleanInlineText(tr(sub.title))}
                                      </span>
                                      <div className="text-xs text-[color-mix(in_srgb,var(--text)_82%,transparent)] leading-relaxed break-words">
                                        {renderCleanInlineText(tr(sub.body || ""))}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </PillarInfoCard>
                          );
                        }

                        return (
                          <div
                            key={`${card.title || "card"}-${cIdx}`}
                            className={`glass-surface rounded-2xl p-3.5 sm:p-4 flex flex-col gap-3 min-w-0 h-full border border-[color-mix(in_srgb,var(--text)_10%,transparent)] ${vStyle.borderClass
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
                                className={`grid grid-cols-1 ${spanFull && card.subItems!.length > 1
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

              const resolvedSectionTitle = section.title?.trim()
                ? renderCleanInlineText(tr(section.title))
                : t("overview", "Overview");
              const resolvedSectionIcon = section.title?.trim()
                ? resolveSectionIcon(section.title, section.icon)
                : t("icon_info", "info");

              if (useCollapsibleOutline) {
                const cardCount = section.cards.length;
                const countLabel =
                  cardCount > 0
                    ? `${cardCount} ${cardCount === 1 ? t("item", "Item") : t("items", "Items")
                    }`
                    : `${String(displayAccordionIdx).padStart(2, "0")}/${String(
                      nonEmptySectionsCount
                    ).padStart(2, "0")}`;

                return (
                  <SidePanelAccordion
                    key={`${section.title || "overview"}-${sIdx}`}
                    indexLabel={String(displayAccordionIdx).padStart(2, "0")}
                    title={resolvedSectionTitle}
                    icon={resolvedSectionIcon}
                    isOpen={isSectionOpen}
                    onToggle={() => setActiveSectionIdx(sIdx)}
                    statusMeta={
                      <span className="text-[10px] font-bold text-[var(--subtext)] opacity-80 tabular-nums">
                        {countLabel}
                      </span>
                    }
                  >
                    {sectionBody}
                  </SidePanelAccordion>
                );
              }

              return (
                <UniversalGroup
                  key={`${section.title || "overview"}-${sIdx}`}
                  title={resolvedSectionTitle}
                  icon={resolvedSectionIcon}
                >
                  {sectionBody}
                </UniversalGroup>
              );
            })}
          </>
        );
      })()}
    </div>
  );
}

