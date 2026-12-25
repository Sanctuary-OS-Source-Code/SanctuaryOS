import { type ReactNode, useMemo, useState } from "react";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import {
  ActionButton,
  ActionPill,
  DashboardStatTile,
  EmptyState,
  PillarInfoCard,
  SidePanel,
  SidePanelFilterBar,
  SidePanelHeroCard,
  UniversalGroup,
  VAULT_CHIP_CLASS,
} from "../shared";
import { UniversalCard } from "./universal/UniversalCard";
import { renderCleanInlineText } from "./ReleaseNotesShowcase";
import { HUB_SCHEMA_SQL, SPOKE_SCHEMA_SQL } from "../utils/directivesSync";
import type {
  DirectiveBuilderCard,
  DirectiveBuilderSchema,
} from "../utils/directivesBuilderSchema";

export type ForkTabId = "spoke" | "standalone" | "deploy" | "sql";

export const STANDALONE_MANUAL_SNIPPET = `export const SANCTUARY_CONFIG = {
  uplinkBundle: "",
  mode: "standalone",
  supabaseUrl: "https://YOUR_PROJECT_ID.supabase.co",
  supabaseAnonKey: "YOUR_SUPABASE_ANON_PUBLIC_KEY",
  standaloneWorkspace: {
    id: "my_community",
    name: "My Community Workspace",
    schema_id: "universal",
    icon: "sports_esports",
  },
};`;

export const HUB_AND_SPOKE_FORK_SNIPPET = `// 1. Set your Split-Custody Vault key & deploy game-gateway to your Central Hub:
//    supabase link --project-ref YOUR_HUB_PROJECT_ID
//    supabase secrets set SPOKE_VAULT_MASTER_KEY=$(openssl rand -hex 32)
//    supabase functions deploy game-gateway
//
// 2. On each Child Spoke DB: run schema.sql, then mint a scoped handshake token:
//    SELECT public.mint_spoke_gateway_token();

// 3. Point SANCTUARY_CONFIG in sanctuary-os/src/supabase.ts to your Central Hub:
export const SANCTUARY_CONFIG = {
  uplinkBundle: "",
  mode: "hub_and_spoke",
  supabaseUrl: "https://YOUR_HUB_PROJECT_ID.supabase.co",
  supabaseAnonKey: "YOUR_HUB_SUPABASE_ANON_KEY",
};`;

const DIRECTIVE_INLINE_TOKEN_REGEX =
  /(`[^`]+`|SANCTUARY-UPLINK:\/\/|mint_spoke_gateway_token\(\)|mint_spoke_gateway_token|SPOKE_VAULT_MASTER_KEY|spk_gw_[a-z0-9_.*]*|\.[a-z0-9_-]+(?:\.[a-z0-9_-]+)*|\b(?:[a-z0-9_-]+\/)+[a-z0-9_.-]+|\b[a-z0-9_]+\.[a-z0-9]{2,6}\b|\b(?:Ctrl\+K|Cmd\+K|1 of N|CoW|SRK1|SNCXXX|Zero-PII|FIDO2|SHA-256|AES-256-GCM|GZIP|TOTP|DEFCON|game-gateway)\b)/g;

export function renderDirectiveHeading(text: string) {
  const cleaned = (text || "").replace(/\*\*([^*]+?)\*\*/g, "$1").trim();
  const parts = cleaned.split(DIRECTIVE_INLINE_TOKEN_REGEX);
  return parts.map((part, idx) => {
    if (!part) return null;
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={idx}
          className="font-sans text-[length:inherit] font-[inherit] bg-transparent p-0 border-0"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (
      /^(?:SANCTUARY-UPLINK:\/\/|mint_spoke_gateway_token\(\)|mint_spoke_gateway_token|SPOKE_VAULT_MASTER_KEY|spk_gw_[a-z0-9_.*]*|\.[a-z0-9_-]+(?:\.[a-z0-9_-]+)*|(?:[a-z0-9_-]+\/)+[a-z0-9_.-]+|[a-z0-9_]+\.[a-z0-9]{2,6}|Ctrl\+K|Cmd\+K|1 of N|CoW|SRK1|SNCXXX|Zero-PII|FIDO2|SHA-256|AES-256-GCM|GZIP|TOTP|DEFCON|game-gateway)$/.test(
        part
      )
    ) {
      return (
        <code
          key={idx}
          className="font-sans text-[length:inherit] font-[inherit] bg-transparent p-0 border-0"
        >
          {part}
        </code>
      );
    }
    return part;
  });
}

export function BalancedCardColumns<T>({
  items,
  columns = 2,
  className = "",
  getWeight,
  renderItem,
}: {
  items: T[];
  columns?: 2 | 3;
  className?: string;
  getWeight?: (item: T) => number;
  renderItem: (item: T, idx: number) => ReactNode;
}) {
  if (!items || items.length === 0) return null;
  const effectiveCols = items.length < columns ? items.length : columns;
  if (effectiveCols <= 1) {
    return (
      <div className={`flex flex-col gap-3.5 min-w-0 ${className}`}>
        {items.map((item, idx) => renderItem(item, idx))}
      </div>
    );
  }
  const colBuckets: Array<Array<{ item: T; idx: number }>> = Array.from(
    { length: effectiveCols },
    () => []
  );
  const colWeights = new Array<number>(effectiveCols).fill(0);
  items.forEach((item, idx) => {
    let bestCol = 0;
    for (let c = 1; c < effectiveCols; c++) {
      if (colWeights[c] < colWeights[bestCol]) bestCol = c;
    }
    colBuckets[bestCol].push({ item, idx });
    const raw: any = item;
    const est = getWeight
      ? getWeight(item)
      : (raw?.title?.length || raw?.name?.length || 0) +
        (raw?.desc?.length || 0) +
        80;
    colWeights[bestCol] += est;
  });

  const mdGridCols = effectiveCols === 3 ? "md:grid-cols-3" : "md:grid-cols-2";

  return (
    <>
      <div className={`flex flex-col gap-3.5 md:hidden min-w-0 ${className}`}>
        {items.map((item, idx) => renderItem(item, idx))}
      </div>
      <div
        className={`hidden md:grid ${mdGridCols} gap-3.5 items-start min-w-0 ${className}`}
      >
        {colBuckets.map((col, colIdx) => (
          <div key={colIdx} className="flex flex-col gap-3.5 min-w-0">
            {col.map(({ item, idx }) => renderItem(item, idx))}
          </div>
        ))}
      </div>
    </>
  );
}

interface InteractiveForkingGuideViewProps {
  schema: DirectiveBuilderSchema;
  forkTab: ForkTabId;
  setForkTab: (tab: ForkTabId) => void;
  forkModeIdx: number;
  setForkModeIdx: (idx: number) => void;
  sqlSchemaTab: "spoke" | "hub";
  setSqlSchemaTab: (tab: "spoke" | "hub") => void;
  onInspectCovenants?: () => void;
  filterGridClassName?: string;
}

export function InteractiveForkingGuideView({
  schema,
  forkTab,
  setForkTab,
  onInspectCovenants,
  filterGridClassName = "sm:grid-cols-2 lg:grid-cols-4 gap-3",
}: InteractiveForkingGuideViewProps) {
  const { t, td } = useLexicon();
  const pushStatus = useStore((state: any) => state.pushStatus);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedDetail, setSelectedDetail] = useState<{
    tab: ForkTabId;
    id: string;
  } | null>(null);

  const resolveIcon = (glyph?: string, fallbackGlyph = "hub") => {
    const clean = (glyph || fallbackGlyph).trim();
    return t(`icon_${clean}`, clean);
  };

  const handleCopyCode = (id: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    pushStatus?.(t("alert_copied", "Copied to Clipboard!"), "success");
    setTimeout(() => {
      setCopiedId((prev) => (prev === id ? null : prev));
    }, 2200);
  };

  const spokeTab = schema.tabs.find((tb) => tb.id === "spoke");
  const standaloneTab = schema.tabs.find((tb) => tb.id === "standalone");
  const deployTab = schema.tabs.find((tb) => tb.id === "deploy");
  const sqlTab = schema.tabs.find((tb) => tb.id === "sql");

  const filterTiles: Array<{
    id: ForkTabId;
    icon: string;
    label: string;
    value: string;
  }> = [
    {
      id: "spoke",
      icon: resolveIcon(spokeTab?.icon, "hub"),
      label: spokeTab?.label ? td(spokeTab.label) : t("dir_fk_t1_lbl", "STEP 1"),
      value: spokeTab?.value
        ? td(spokeTab.value)
        : t("dir_fk_t1_val", "Spoke Setup"),
    },
    {
      id: "standalone",
      icon: resolveIcon(standaloneTab?.icon, "call_split"),
      label: standaloneTab?.label
        ? td(standaloneTab.label)
        : t("dir_fk_t2_lbl", "STEP 2"),
      value: standaloneTab?.value
        ? td(standaloneTab.value)
        : t("dir_fk_t2_val", "Standalone & Hub"),
    },
    {
      id: "deploy",
      icon: resolveIcon(deployTab?.icon, "language"),
      label: deployTab?.label
        ? td(deployTab.label)
        : t("dir_fk_t_deploy_lbl", "STEP 3"),
      value: deployTab?.value
        ? td(deployTab.value)
        : t("dir_fk_t_deploy_val", "Deploy & Domains"),
    },
    {
      id: "sql",
      icon: resolveIcon(sqlTab?.icon, "database"),
      label: sqlTab?.label ? td(sqlTab.label) : t("dir_fk_t3_lbl", "STEP 4"),
      value: sqlTab?.value
        ? td(sqlTab.value)
        : t("dir_fk_t3_val", "SQL Schemas"),
    },
  ];

  const spokeCards = spokeTab?.cards || [];
  const modeCards = standaloneTab?.cards || [];
  const deployCards = deployTab?.cards || [];
  const sqlCards = sqlTab?.cards || [];

  const spokeSqlCard = sqlCards[0];
  const hubSqlCard = sqlCards[1];
  const extraSqlCards = sqlCards.slice(2);

  const spokeSqlLineCount = SPOKE_SCHEMA_SQL.split(/\r?\n/).length;
  const hubSqlLineCount = HUB_SCHEMA_SQL.split(/\r?\n/).length;

  const normalizedSearch = searchQuery.trim().toLowerCase();

  type NormalizedForkCard = {
    id: string;
    tab: ForkTabId;
    icon: string;
    overline: string;
    title: string;
    desc: string;
    badge: string;
    footerMeta: string;
    subCards: NonNullable<DirectiveBuilderCard["subCards"]>;
    sqlKind?: "spoke" | "hub";
    snippetKind?: "standalone" | "hub";
    hasMintSql?: boolean;
    hasCovenants?: boolean;
  };

  const activeTabCards = useMemo<NormalizedForkCard[]>(() => {
    let list: NormalizedForkCard[] = [];
    if (forkTab === "spoke") {
      list = spokeCards.map((card, idx) => ({
        id: card.id || `spoke_${idx}`,
        tab: "spoke",
        icon: resolveIcon(card.icon, idx === 0 ? "hub" : "handshake"),
        overline: td(card.overline || ""),
        title: td(card.title || ""),
        desc: td(card.desc || ""),
        badge: td(card.badge || t("verified", "Verified")),
        footerMeta: td(card.footerMeta || ""),
        subCards: card.subCards || [],
        hasMintSql: card.id === "fork_spoke_setup",
        hasCovenants: card.id === "fork_spoke_covenants",
      }));
    } else if (forkTab === "standalone") {
      list = modeCards.map((card, idx) => {
        const isStandaloneMode =
          card.id === "fork_mode_standalone" ||
          (card.id !== "fork_mode_hub" && idx === 0);
        const isHubMode =
          card.id === "fork_mode_hub" ||
          (card.id !== "fork_mode_standalone" && idx === 1);
        return {
          id: card.id || `mode_${idx}`,
          tab: "standalone",
          icon: resolveIcon(card.icon, "call_split"),
          overline: td(card.overline || ""),
          title: td(card.title || ""),
          desc: td(card.desc || ""),
          badge: td(card.badge || t("open", "Open")),
          footerMeta: td(card.footerMeta || ""),
          subCards: card.subCards || [],
          snippetKind: isStandaloneMode ? "standalone" : isHubMode ? "hub" : undefined,
        };
      });
    } else if (forkTab === "deploy") {
      list = deployCards.map((card, idx) => ({
        id: card.id || `deploy_${idx}`,
        tab: "deploy",
        icon: resolveIcon(card.icon, "language"),
        overline: td(card.overline || ""),
        title: td(card.title || ""),
        desc: td(card.desc || ""),
        badge: td(card.badge || t("deploy", "Deploy")),
        footerMeta: td(card.footerMeta || ""),
        subCards: card.subCards || [],
      }));
    } else {
      list = [
        {
          id: "sql_spoke",
          tab: "sql",
          icon: resolveIcon(spokeSqlCard?.icon, "storage"),
          overline: spokeSqlCard?.overline
            ? td(spokeSqlCard.overline)
            : t("dir_fork_sql_spoke_sub", "Spoke & Standalone DB • 61 Tables"),
          title: spokeSqlCard?.title
            ? td(spokeSqlCard.title)
            : t("dir_fork_sql_spoke_val", "schema.sql (Spoke & Standalone)"),
          desc: spokeSqlCard?.desc
            ? td(spokeSqlCard.desc)
            : t(
                "dir_fork_sql_spoke_desc",
                "Complete community registry schema (mods, blueprints, masons, conflicts, tickets, heuristics, RLS policies, and Founding Wayfinder trigger)."
              ),
          badge: `${spokeSqlLineCount} ${t("dir_fork_sql_lines", "Lines")}`,
          footerMeta: "schema.sql",
          subCards: [],
          sqlKind: "spoke",
        },
        {
          id: "sql_hub",
          tab: "sql",
          icon: resolveIcon(hubSqlCard?.icon, "dns"),
          overline: hubSqlCard?.overline
            ? td(hubSqlCard.overline)
            : t("dir_fork_sql_hub_sub", "Core Hub Federation DB • 22 Tables"),
          title: hubSqlCard?.title
            ? td(hubSqlCard.title)
            : t("dir_fork_sql_hub_val", "schema_os.sql (Core Hub)"),
          desc: hubSqlCard?.desc
            ? td(hubSqlCard.desc)
            : t(
                "dir_fork_sql_hub_desc",
                "Central multi-game federation schema (global SSO profiles, FIDO2 passkeys, sanctuary_games directory, master schemas, global lexicons/themes, and core heuristics)."
              ),
          badge: `${hubSqlLineCount} ${t("dir_fork_sql_lines", "Lines")}`,
          footerMeta: "schema_os.sql",
          subCards: [],
          sqlKind: "hub",
        },
        ...extraSqlCards.map((extra, eIdx) => ({
          id: extra.id || `sql_extra_${eIdx}`,
          tab: "sql" as const,
          icon: resolveIcon(extra.icon, "database"),
          overline: td(extra.overline || ""),
          title: td(extra.title || ""),
          desc: td(extra.desc || ""),
          badge: td(extra.badge || "SQL"),
          footerMeta: td(extra.footerMeta || ""),
          subCards: extra.subCards || [],
        })),
      ];
    }

    if (!normalizedSearch) return list;
    return list.filter((item) => {
      const hay = `${item.overline} ${item.title} ${item.desc} ${item.badge} ${item.subCards
        .map((sc) => `${sc.title || ""} ${sc.desc || ""}`)
        .join(" ")}`.toLowerCase();
      return hay.includes(normalizedSearch);
    });
  }, [
    forkTab,
    spokeCards,
    modeCards,
    deployCards,
    spokeSqlCard,
    hubSqlCard,
    extraSqlCards,
    spokeSqlLineCount,
    hubSqlLineCount,
    normalizedSearch,
    t,
    td,
  ]);

  const activeDetailCard = useMemo(() => {
    if (!selectedDetail) return null;
    return activeTabCards.find((c) => c.id === selectedDetail.id) || null;
  }, [selectedDetail, activeTabCards]);

  return (
    <div className="flex flex-col gap-5 w-full">
      <SidePanelFilterBar className={filterGridClassName}>
        {filterTiles.map((tile) => (
          <DashboardStatTile
            key={tile.id}
            variant="filter"
            className="!w-full"
            icon={tile.icon}
            label={tile.label}
            number={tile.value}
            colorClass="text-[var(--accent)]"
            isActive={forkTab === tile.id}
            onClick={() => {
              setForkTab(tile.id);
              setSelectedDetail(null);
            }}
          />
        ))}
      </SidePanelFilterBar>

      <ActionPill
        searchQuery={searchQuery}
        setSearchQuery={setSearchQuery}
        searchPlaceholder={t("sd_fork_search_placeholder", "Search forking, spoke setup, or SQL...") as string}
        className="w-full"
      />

      {/* Layer 1: At-a-Glance 2-Column Cards */}
      {activeTabCards.length === 0 ? (
        <EmptyState
          icon={t("icon_call_split", "call_split")}
          title={t("no_results", "No matching items found.")}
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
          {activeTabCards.map((card) => (
            <UniversalCard
              key={card.id}
              layout="vertical-compact"
              icon={card.icon}
              title={card.title}
              subtitle={card.overline || card.footerMeta}
              onClick={() => setSelectedDetail({ tab: card.tab, id: card.id })}
              className="w-full h-full"
              imageOverlay={
                <div className="absolute top-3 left-3 flex flex-wrap gap-2 z-30">
                  <span className={VAULT_CHIP_CLASS}>
                    <span
                      className={`material-symbols-outlined !text-[12px] ${
                        card.sqlKind === "spoke" ? "text-[var(--success)]" : "text-[var(--accent)]"
                      }`}
                    >
                      {card.icon}
                    </span>
                    <span>{card.badge}</span>
                  </span>
                </div>
              }
              footer={
                <div className="flex items-center justify-between gap-2 w-full">
                  <span className="text-[10px] font-mono font-bold text-[var(--subtext)] opacity-80">
                    {card.sqlKind
                      ? card.footerMeta
                      : card.subCards.length > 0
                        ? `${card.subCards.length} ${t("steps", "Steps")}`
                        : card.footerMeta || card.badge}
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
              <p className="text-xs text-[var(--subtext)] opacity-85 leading-relaxed line-clamp-2 m-0">
                {renderCleanInlineText(card.desc)}
              </p>
            </UniversalCard>
          ))}
        </div>
      )}

      {/* Layer 2: Under-the-Hood Forking / SQL Detail Drawer */}
      {activeDetailCard && (
        <SidePanel
          isOpen={true}
          onClose={() => setSelectedDetail(null)}
          title={activeDetailCard.title}
          subtitle={activeDetailCard.overline || activeDetailCard.badge}
          icon={activeDetailCard.icon}
          widthClass="w-[94vw] sm:w-[86vw] lg:w-[68vw] max-w-4xl"
          panelZ="z-[50021]"
          backdropZ="z-[50020]"
        >
          <div className="flex flex-col gap-5 pb-16 w-full">
            <SidePanelHeroCard
              icon={activeDetailCard.icon}
              overline={activeDetailCard.overline || activeDetailCard.badge}
              title={activeDetailCard.title}
              description={renderCleanInlineText(activeDetailCard.desc)}
              badge={activeDetailCard.badge}
              badgeIcon={activeDetailCard.icon}
              variant={activeDetailCard.sqlKind === "spoke" ? "success" : "accent"}
            >
              {activeDetailCard.hasCovenants && onInspectCovenants && (
                <div className="flex justify-end">
                  <ActionButton
                    variant="accent"
                    icon={t("icon_gavel", "gavel")}
                    onClick={onInspectCovenants}
                  >
                    {t("partner_covenants_open_btn", "Inspect Covenants")}
                  </ActionButton>
                </div>
              )}
              {activeDetailCard.sqlKind && (
                <div className="flex justify-end">
                  <ActionButton
                    variant="accent"
                    icon={
                      copiedId === activeDetailCard.id
                        ? t("icon_check_circle", "check_circle")
                        : t("icon_content_copy", "content_copy")
                    }
                    onClick={() =>
                      handleCopyCode(
                        activeDetailCard.id,
                        activeDetailCard.sqlKind === "spoke"
                          ? SPOKE_SCHEMA_SQL
                          : HUB_SCHEMA_SQL
                      )
                    }
                  >
                    {copiedId === activeDetailCard.id
                      ? t("dir_fork_sql_copied", "SQL Copied")
                      : t("dir_fork_sql_copy_btn", "Copy Full SQL")}
                  </ActionButton>
                </div>
              )}
            </SidePanelHeroCard>

            {activeDetailCard.hasMintSql && (
              <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] px-3.5 py-2.5">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <span className="material-symbols-outlined !text-[15px] text-[var(--accent)] shrink-0">
                    {t("icon_terminal", "terminal")}
                  </span>
                  <code className="text-xs font-mono font-bold text-[var(--accent)] break-all select-all">
                    {"SELECT public.mint_spoke_gateway_token();"}
                  </code>
                </div>
                <ActionButton
                  variant="glass"
                  icon={t("icon_content_copy", "content_copy")}
                  onClick={() =>
                    handleCopyCode(
                      "mint-spoke-sql",
                      "SELECT public.mint_spoke_gateway_token();"
                    )
                  }
                  className="!px-3 !py-1.5 shrink-0"
                >
                  {copiedId === "mint-spoke-sql"
                    ? t("copied", "Copied")
                    : t("spoke_btn_copy_mint_sql", "Copy SQL")}
                </ActionButton>
              </div>
            )}

            {activeDetailCard.subCards.length > 0 && (
              <UniversalGroup
                title={t("sd_guide_under_the_hood", "Under The Hood")}
                subtitle={activeDetailCard.overline || activeDetailCard.title}
                icon={t("icon_checklist", "checklist")}
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
                  {activeDetailCard.subCards.map((sc, sIdx) => (
                    <PillarInfoCard
                      key={`${activeDetailCard.id}-sc-${sc.id || sIdx}`}
                      icon={resolveIcon(sc.icon, "check_circle")}
                      iconColorClass="text-[var(--accent)]"
                      title={renderDirectiveHeading(td(sc.title || ""))}
                      description={renderCleanInlineText(td(sc.desc || ""))}
                      footerLeft={`${t("step", "Step")} ${String(sIdx + 1).padStart(2, "0")}`}
                    />
                  ))}
                </div>
              </UniversalGroup>
            )}

            {activeDetailCard.snippetKind && (
              <div className="glass-surface rounded-2xl p-4 flex flex-col gap-3 border border-[color-mix(in_srgb,var(--text)_12%,transparent)]">
                <div className="flex flex-wrap items-center justify-between gap-2.5 pb-2.5 border-b border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
                  <span className="text-xs font-bold text-[var(--accent)] font-mono min-w-0 flex-1 break-words">
                    {activeDetailCard.snippetKind === "standalone"
                      ? `${t("sd_fork_standalone_opt_b", "Option B: Manual Standalone Config")} • sanctuary-os/src/supabase.ts`
                      : t(
                          "sd_fork_hub_snippet_label",
                          "Hub & Spoke Federation Config • sanctuary-os/src/supabase.ts"
                        )}
                  </span>
                  <ActionButton
                    variant="accent"
                    className="shrink-0"
                    icon={
                      copiedId === `snippet_${activeDetailCard.snippetKind}`
                        ? t("icon_check_circle", "check_circle")
                        : t("icon_content_copy", "content_copy")
                    }
                    onClick={() =>
                      handleCopyCode(
                        `snippet_${activeDetailCard.snippetKind}`,
                        activeDetailCard.snippetKind === "standalone"
                          ? STANDALONE_MANUAL_SNIPPET
                          : HUB_AND_SPOKE_FORK_SNIPPET
                      )
                    }
                  >
                    {copiedId === `snippet_${activeDetailCard.snippetKind}`
                      ? t("alert_copied", "Copied to Clipboard!")
                      : t("sd_btn_copy_snippet", "Copy Code Snippet")}
                  </ActionButton>
                </div>
                <pre className="text-xs font-mono text-[var(--text)] opacity-90 overflow-x-auto custom-scrollbar leading-relaxed p-2.5 rounded-xl bg-[color-mix(in_srgb,var(--bg)_45%,transparent)] m-0">
                  <code>
                    {activeDetailCard.snippetKind === "standalone"
                      ? STANDALONE_MANUAL_SNIPPET
                      : HUB_AND_SPOKE_FORK_SNIPPET}
                  </code>
                </pre>
              </div>
            )}

            {activeDetailCard.sqlKind && (
              <div className="glass-surface rounded-2xl p-4 flex flex-col gap-3 border border-[color-mix(in_srgb,var(--text)_12%,transparent)]">
                <div className="flex flex-wrap items-center justify-between gap-2.5 pb-2.5 border-b border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
                  <span
                    className={`text-xs font-bold font-mono min-w-0 flex-1 break-words ${
                      activeDetailCard.sqlKind === "spoke"
                        ? "text-[var(--success)]"
                        : "text-[var(--accent)]"
                    }`}
                  >
                    {activeDetailCard.sqlKind === "spoke"
                      ? `schema.sql • ${spokeSqlLineCount} ${t("dir_fork_sql_lines", "Lines")}`
                      : `schema_os.sql • ${hubSqlLineCount} ${t("dir_fork_sql_lines", "Lines")}`}
                  </span>
                </div>
                <pre className="text-[11px] font-mono text-[var(--text)] opacity-90 overflow-x-auto max-h-[460px] overflow-y-auto custom-scrollbar leading-relaxed p-3 rounded-xl bg-[color-mix(in_srgb,var(--bg)_45%,transparent)] m-0">
                  <code>
                    {activeDetailCard.sqlKind === "spoke"
                      ? SPOKE_SCHEMA_SQL
                      : HUB_SCHEMA_SQL}
                  </code>
                </pre>
              </div>
            )}
          </div>
        </SidePanel>
      )}
    </div>
  );
}

