import React, { useEffect, useMemo, useRef, useState } from "react";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import {
  EmptyState,
  PanelHeaderButton,
  PanelHeaderGroup,
  SidePanel,
  SidePanelHeroCard,
  UniversalGroup,
  VAULT_CHIP_CLASS,
} from "../shared";
import { UniversalCard } from "../components/universal/UniversalCard";
import MarkdownRenderer from "../shared-components/MarkdownRenderer";
import {
  CANONICAL_DIRECTIVES,
  CANONICAL_LEGAL_DOCS,
  SPOKE_SCHEMA_SQL,
  fetchSyncedLegalAndCovenants,
  syncDirectivesBidirectional,
  type DirectiveSlug,
  type LegalDocCategory,
  type SystemDirectiveRecord,
} from "../utils/directivesSync";
import {
  extractDirectiveBuilderSchema,
  getDefaultDirectiveBuilderSchema,
  stripDirectiveBuilderComment,
} from "../utils/directivesBuilderSchema";
import {
  LegalDocVersionInfoBlock,
  StructuredReleaseNotesView,
  useStableReleaseMeta,
} from "../components/release-notes/ReleaseMarkdownViewer";
import { cleanPostBodyForViewer } from "../components/release-notes/releaseMarkdownParser";
import { useWebDirectiveCatalogs } from "../components/web-docs/webDirectiveCatalogData";
import { WebGuideView } from "../components/web-docs/WebGuideAndRoadmapViews";
import {
  WebForkingView,
  WebProtocolsView,
} from "../components/web-docs/WebArchitectureAndProtocolsViews";
import { type ForkTabId } from "../components/InteractiveForkingGuideView";
import {
  SchemaLexiconGuideSidePanel,
  type StudioGuideMode,
} from "./SchemaLexiconGuideSidePanel";
import { StaticPollingGuideSidePanel } from "./StaticPollingGuideSidePanel";
import { WorkbenchTemplateGuide } from "../workbench/WorkbenchTemplateGuide";

export type SanctuaryCodexDomain = "guides" | "protocols" | "legal";

export type SanctuaryCodexGuideDoc =
  | "citizen_guide"
  | "workbench"
  | "schema_lexicon"
  | "schema_guide"
  | "lexicon_guide"
  | "static_polling"
  | "forking"
  | "protocols";

export type SanctuaryCodexDocId =
  | "citizen_guide"
  | "forking"
  | "schema_guide"
  | "lexicon_guide"
  | "static_polling"
  | "workbench"
  | "protocols"
  | LegalDocCategory;

export interface OpenSanctuaryCodexOptions {
  domain?: SanctuaryCodexDomain;
  doc?: SanctuaryCodexGuideDoc | LegalDocCategory | string;
  studioMode?: StudioGuideMode;
  forkTab?: ForkTabId;
  direct?: boolean;
}

export const SANCTUARY_OPEN_CODEX_EVENT = "sanctuary-open-codex";

export function openSanctuaryCodex(options: OpenSanctuaryCodexOptions = {}) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<OpenSanctuaryCodexOptions>(SANCTUARY_OPEN_CODEX_EVENT, {
      detail: options,
    })
  );
}

const LEGAL_DOC_MAP: Record<string, LegalDocCategory> = {
  eula: "EULA",
  terms: "Terms",
  privacy: "Privacy",
  compliance: "ComplianceProtocol",
  complianceprotocol: "ComplianceProtocol",
  compliance_protocol: "ComplianceProtocol",
  partners: "PartnersAgreement",
  partnersagreement: "PartnersAgreement",
  partners_agreement: "PartnersAgreement",
};

function resolveCodexDocId(
  options: OpenSanctuaryCodexOptions
): SanctuaryCodexDocId | null {
  const rawDoc = String(options.doc || "").trim();
  const lowerDoc = rawDoc.toLowerCase();

  if (!rawDoc) {
    if (options.domain === "protocols") return "protocols";
    return null;
  }

  if (LEGAL_DOC_MAP[lowerDoc]) {
    return LEGAL_DOC_MAP[lowerDoc];
  }

  if (
    rawDoc === "EULA" ||
    rawDoc === "Terms" ||
    rawDoc === "Privacy" ||
    rawDoc === "ComplianceProtocol" ||
    rawDoc === "PartnersAgreement"
  ) {
    return rawDoc;
  }

  if (lowerDoc === "protocols") return "protocols";
  if (lowerDoc === "citizen_guide") return "citizen_guide";
  if (lowerDoc === "forking") return "forking";
  if (lowerDoc === "static_polling") return "static_polling";
  if (lowerDoc === "workbench") return "workbench";
  if (lowerDoc === "lexicon" || lowerDoc === "lexicon_guide") {
    return "lexicon_guide";
  }
  if (lowerDoc === "schema" || lowerDoc === "schema_guide") {
    return "schema_guide";
  }
  if (lowerDoc === "schema_lexicon") {
    return options.studioMode === "lexicon" ? "lexicon_guide" : "schema_guide";
  }

  return null;
}

function isLegalDocId(docId: SanctuaryCodexDocId | null): docId is LegalDocCategory {
  return (
    docId === "EULA" ||
    docId === "Terms" ||
    docId === "Privacy" ||
    docId === "ComplianceProtocol" ||
    docId === "PartnersAgreement"
  );
}

interface CodexDirectoryEntry {
  id: SanctuaryCodexDocId;
  group: "guides" | "legal";
  icon: string;
  title: string;
  subtitle: string;
  description: string;
  chipLabel: string;
  bannerLabel: string;
  statusColor?: "accent" | "success" | "warning";
}

export function SanctuaryCodexSidePanel() {
  const { t, td } = useLexicon();
  const pushStatus = useStore((s) => s.pushStatus);
  const { stableVersion } = useStableReleaseMeta();

  const [isDirectoryOpen, setIsDirectoryOpen] = useState(false);
  const [selectedDoc, setSelectedDoc] = useState<SanctuaryCodexDocId | null>(
    null
  );
  const [viewMode, setViewMode] = useState<"ui" | "normal">("ui");
  const [loading, setLoading] = useState(false);

  // Synced Directive & Legal Records
  const [directivesMap, setDirectivesMap] = useState<
    Partial<Record<DirectiveSlug, SystemDirectiveRecord>>
  >({});
  const [legalMap, setLegalMap] = useState<
    Partial<
      Record<
        LegalDocCategory,
        { title: string; content: string; updated_at?: string }
      >
    >
  >({});

  // Interactive Sub-View States inside dedicated readers
  const [guideMode, setGuideMode] = useState<
    "walkthrough" | "modules" | "roles"
  >("walkthrough");
  const [walkIdx, setWalkIdx] = useState(0);
  const [guideStepIdx, setGuideStepIdx] = useState(0);
  const [roleTierIdx, setRoleTierIdx] = useState(0);

  const [forkTab, setForkTab] = useState<ForkTabId>("spoke");
  const [forkModeIdx, setForkModeIdx] = useState(0);
  const [sqlSchemaTab, setSqlSchemaTab] = useState<"spoke" | "hub">("spoke");

  const [protoTab, setProtoTab] = useState<"roles" | "compliance" | "list">(
    "roles"
  );
  const [protoRoleIdx, setProtoRoleIdx] = useState(0);
  const [protoCompIdx, setProtoCompIdx] = useState(0);
  const [protoDomainIdx, setProtoDomainIdx] = useState(0);

  const guideDrawerRef = useRef<HTMLDivElement | null>(null);
  const protoDrawerRef = useRef<HTMLDivElement | null>(null);

  const scrollDrawerIntoCenter = (
    ref: React.RefObject<HTMLDivElement | null>
  ) => {
    setTimeout(() => {
      ref.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 60);
  };

  const { citizenSteps, walkthroughStages, elevatedRoles } =
    useWebDirectiveCatalogs(t);

  useEffect(() => {
    const handleOpenCodex = (e: Event) => {
      const detail =
        ((e as CustomEvent<OpenSanctuaryCodexOptions>)?.detail as
          | OpenSanctuaryCodexOptions
          | undefined) || {};
      setViewMode("ui");

      if (detail.forkTab) {
        setForkTab(detail.forkTab);
      }

      const resolvedDoc = resolveCodexDocId(detail);
      if (resolvedDoc) {
        // Contextual `?` buttons or direct legal links open ONLY that 1 focused document panel
        if (detail.direct !== false) {
          setSelectedDoc(resolvedDoc);
          return;
        }
        setIsDirectoryOpen(true);
        setSelectedDoc(resolvedDoc);
        return;
      }

      // Opening `Guides & Legal` from any Hub / Settings header opens the clean 2-column card directory
      setSelectedDoc(null);
      setIsDirectoryOpen(true);
    };

    const handleOpenLegalEvent = (e: Event) => {
      const detail = String((e as CustomEvent)?.detail || "")
        .trim()
        .toLowerCase();
      const mapped = LEGAL_DOC_MAP[detail];
      if (mapped) {
        setViewMode("ui");
        setSelectedDoc(mapped);
      }
    };

    window.addEventListener(SANCTUARY_OPEN_CODEX_EVENT, handleOpenCodex);
    window.addEventListener("open_legal_doc", handleOpenLegalEvent);
    return () => {
      window.removeEventListener(SANCTUARY_OPEN_CODEX_EVENT, handleOpenCodex);
      window.removeEventListener("open_legal_doc", handleOpenLegalEvent);
    };
  }, []);

  const isAnyCodexOpen = isDirectoryOpen || selectedDoc !== null;

  useEffect(() => {
    if (!isAnyCodexOpen) return;
    let cancelled = false;

    const loadDocs = async () => {
      setLoading(true);
      try {
        const [syncedLegal, syncedDirectives] = await Promise.all([
          fetchSyncedLegalAndCovenants(),
          syncDirectivesBidirectional({ canWriteHub: false }),
        ]);
        if (cancelled) return;
        setLegalMap(syncedLegal || {});
        const nextDir: Partial<Record<DirectiveSlug, SystemDirectiveRecord>> =
          {};
        for (const rec of syncedDirectives || []) {
          nextDir[rec.slug] = rec;
        }
        setDirectivesMap(nextDir);
      } catch (err) {
        console.error("Failed to sync Sanctuary Codex docs:", err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    loadDocs();
    window.addEventListener("sanctuary_directives_updated", loadDocs);
    return () => {
      cancelled = true;
      window.removeEventListener("sanctuary_directives_updated", loadDocs);
    };
  }, [isAnyCodexOpen]);

  const rawCitizenGuideMd =
    directivesMap.citizen_guide?.published_content ||
    directivesMap.citizen_guide?.content ||
    CANONICAL_DIRECTIVES.citizen_guide.bundledContent;
  const rawForkingMd =
    directivesMap.forking_guide?.published_content ||
    directivesMap.forking_guide?.content ||
    CANONICAL_DIRECTIVES.forking_guide.bundledContent;
  const rawProtocolsMd =
    directivesMap.master_protocols?.published_content ||
    directivesMap.master_protocols?.content ||
    CANONICAL_DIRECTIVES.master_protocols.bundledContent;

  const customGuideSchema = useMemo(
    () =>
      extractDirectiveBuilderSchema(rawCitizenGuideMd, "citizen_guide", t) ||
      getDefaultDirectiveBuilderSchema("citizen_guide", t),
    [rawCitizenGuideMd, t]
  );
  const customForkSchema = useMemo(
    () =>
      extractDirectiveBuilderSchema(rawForkingMd, "forking_guide", t) ||
      getDefaultDirectiveBuilderSchema("forking_guide", t),
    [rawForkingMd, t]
  );
  const customProtoSchema = useMemo(
    () =>
      extractDirectiveBuilderSchema(rawProtocolsMd, "master_protocols", t) ||
      getDefaultDirectiveBuilderSchema("master_protocols", t),
    [rawProtocolsMd, t]
  );

  const directoryEntries: CodexDirectoryEntry[] = useMemo(
    () => [
      {
        id: "citizen_guide",
        group: "guides",
        icon: t("icon_explore", "explore"),
        title: t("codex_doc_citizen_guide", "{Citizen} Guide"),
        subtitle: t(
          "codex_card_citizen_sub",
          "OS Walkthrough • Core Modules • Clearance Tiers"
        ),
        description: t(
          "codex_card_citizen_desc",
          "Step-by-step interactive walkthrough of {Vault} management, Conflict Radar, {Lab} testing, {Blueprints}, and role clearances."
        ),
        chipLabel: t("codex_chip_walkthrough", "Walkthrough"),
        bannerLabel: t("codex_domain_guides", "Guides"),
        statusColor: "accent",
      },
      {
        id: "forking",
        group: "guides",
        icon: t("icon_call_split", "call_split"),
        title: t("codex_doc_forking_sql", "Forking & Spoke SQL"),
        subtitle: t(
          "codex_card_forking_sub",
          "Spoke Provisioning • schema.sql • Standalone Airgap"
        ),
        description: t(
          "codex_card_forking_desc",
          "Provision a community-owned Partner Spoke database, copy turnkey schema.sql migrations, or run a standalone fork."
        ),
        chipLabel: t("codex_chip_sql", "SQL & Setup"),
        bannerLabel: t("wf_tab_spoke_node", "Spoke Node"),
        statusColor: "accent",
      },
      {
        id: "schema_guide",
        group: "guides",
        icon: t("icon_data_object", "data_object"),
        title: t("schema_guide_title", "Master Schema Studio Guide"),
        subtitle: t(
          "codex_card_schema_sub",
          "Paths • Extensions • Install Routes • Load Order"
        ),
        description: t(
          "codex_card_schema_desc",
          "Field-by-field reference for configuring game executables, install routes, binary parsers, load-order compilers, and {Lab} airgaps."
        ),
        chipLabel: t("tab_schemas", "Master Schemas"),
        bannerLabel: t("schema_guide_btn", "Schema Guide"),
        statusColor: "accent",
      },
      {
        id: "lexicon_guide",
        group: "guides",
        icon: t("icon_translate", "translate"),
        title: t(
          "lexicon_guide_title",
          "{Lexicon} & Terminology Studio Guide"
        ),
        subtitle: t(
          "codex_card_lexicon_sub",
          "21 Core Glossary Tokens • Sparse Overrides • Icon Swaps"
        ),
        description: t(
          "codex_card_lexicon_desc",
          "Complete reference for Dynamic Glossary Tokens, sparse override dictionaries, batch find-and-replace, and themed Material icon overrides."
        ),
        chipLabel: t("lexicon_guide_tab_tokens_val", "21 Tokens"),
        bannerLabel: t("lexicon_guide_btn", "{Lexicon} Guide"),
        statusColor: "success",
      },
      {
        id: "static_polling",
        group: "guides",
        icon: t("icon_rocket_launch", "rocket_launch"),
        title: t("codex_doc_static_hosting", "{Mason} Static Hosting"),
        subtitle: t(
          "codex_card_static_sub",
          "GitHub & Cloudflare Edge Manifests • Zero-Lock-In"
        ),
        description: t(
          "codex_card_static_desc",
          "Host your own {Mod} release manifests on GitHub Pages, Cloudflare, or any static HTTPS endpoint with automatic SHA-256 polling."
        ),
        chipLabel: t("term_mason", "{Mason}"),
        bannerLabel: t("codex_doc_static_hosting", "{Mason} Static Hosting"),
        statusColor: "accent",
      },
      {
        id: "workbench",
        group: "guides",
        icon: t("icon_tune", "tune"),
        title: t("codex_doc_workbench_templates", "Workbench Templates"),
        subtitle: t(
          "codex_card_workbench_sub",
          "Declarative Config UI • Sliders, Toggles & Presets"
        ),
        description: t(
          "codex_card_workbench_desc",
          "Build visual configuration templates so {Citizens} can tune INI, JSON, TOML, YAML, or CFG settings safely inside Workbench."
        ),
        chipLabel: t("codex_chip_reference", "Reference"),
        bannerLabel: t("codex_doc_workbench_templates", "Workbench Templates"),
        statusColor: "accent",
      },
      {
        id: "protocols",
        group: "guides",
        icon: t("icon_policy", "policy"),
        title: t("codex_domain_protocols", "Protocols"),
        subtitle: t(
          "codex_domain_protocols_over",
          "Clearances & Safety Tiers"
        ),
        description: t(
          "codex_card_protocols_desc",
          "Inspect the 6-tier FIDO2 clearance hierarchy, cryptographic DNA verification tiers, malware quarantine rules, and governance boundaries."
        ),
        chipLabel: t("codex_domain_protocols", "Protocols"),
        bannerLabel: t("codex_domain_protocols_over", "Clearances & Safety Tiers"),
        statusColor: "warning",
      },
      {
        id: "EULA",
        group: "legal",
        icon: t("icon_gavel", "gavel"),
        title: t("landing_eula", "System EULA"),
        subtitle: `GNU GPLv3 • v${stableVersion}`,
        description: t(
          "codex_card_eula_desc",
          "End-User License Agreement, open-source GNU GPLv3 freedoms, local {Vault} file ownership guarantees, and warranty disclaimers."
        ),
        chipLabel: `v${stableVersion}`,
        bannerLabel: t("codex_domain_legal", "Legal & Covenants"),
        statusColor: "accent",
      },
      {
        id: "Terms",
        group: "legal",
        icon: t("icon_description", "description"),
        title: t("landing_terms", "Terms of Service"),
        subtitle: `${t("codex_domain_legal_over", "Terms & Charters")} • v${stableVersion}`,
        description: t(
          "codex_card_terms_desc",
          "Platform usage terms across Keepers Core SSO and federated Partner Spokes, creator rights, and non-custodial donation rules."
        ),
        chipLabel: `v${stableVersion}`,
        bannerLabel: t("codex_domain_legal", "Legal & Covenants"),
        statusColor: "accent",
      },
      {
        id: "Privacy",
        group: "legal",
        icon: t("icon_shield", "shield"),
        title: t("landing_privacy", "Privacy Protocol"),
        subtitle: t(
          "codex_card_privacy_sub",
          "Zero-Knowledge SSO • Local-First Telemetry"
        ),
        description: t(
          "codex_card_privacy_desc",
          "Details what minimal account metadata lives on Keepers Core, sealed statutory compliance encryption, and zero-tracking local operation."
        ),
        chipLabel: `v${stableVersion}`,
        bannerLabel: t("codex_domain_legal", "Legal & Covenants"),
        statusColor: "success",
      },
      {
        id: "ComplianceProtocol",
        group: "legal",
        icon: t("icon_verified_user", "verified_user"),
        title: t("compliance_protocol_title", "Compliance Protocol"),
        subtitle: t(
          "codex_card_compliance_sub",
          "17 U.S.C. § 512 Safe Harbor • 48h Triage SLA"
        ),
        description: t(
          "codex_card_compliance_desc",
          "Statutory DMCA takedown intake, {Mason} notification and § 512(g)(3) counter-notice restoration clock, and repeat-infringer policy."
        ),
        chipLabel: t("dmca_sla_48h_badge", "48h SLA"),
        bannerLabel: t("codex_domain_legal", "Legal & Covenants"),
        statusColor: "warning",
      },
      {
        id: "PartnersAgreement",
        group: "legal",
        icon: t("icon_handshake", "handshake"),
        title: t("partner_agreement_title", "Partners Agreement"),
        subtitle: t(
          "codex_card_partners_sub",
          "Bilateral Spoke Sovereignty • Cut the Cord Covenant"
        ),
        description: t(
          "codex_card_partners_desc",
          "Defines Partner Spoke database ownership, scoped gateway keys, 48h compliance duties, and unilateral Cut the Cord exit rights."
        ),
        chipLabel: t("codex_chip_covenant", "Covenant"),
        bannerLabel: t("codex_domain_legal", "Legal & Covenants"),
        statusColor: "accent",
      },
    ],
    [stableVersion, t]
  );

  const guideCards = useMemo(
    () => directoryEntries.filter((entry) => entry.group === "guides"),
    [directoryEntries]
  );
  const legalCards = useMemo(
    () => directoryEntries.filter((entry) => entry.group === "legal"),
    [directoryEntries]
  );

  const activeEntry = useMemo(
    () =>
      selectedDoc
        ? directoryEntries.find((entry) => entry.id === selectedDoc) || null
        : null,
    [directoryEntries, selectedDoc]
  );

  const activeLegalRecord = useMemo(() => {
    if (!isLegalDocId(selectedDoc)) return null;
    const synced = legalMap[selectedDoc];
    const fallback = CANONICAL_LEGAL_DOCS[selectedDoc];
    return {
      title: synced?.title || fallback.title,
      content: synced?.content || fallback.bundledContent,
      updated_at: synced?.updated_at,
    };
  }, [legalMap, selectedDoc]);

  const supportsRawDocToggle =
    isLegalDocId(selectedDoc) ||
    selectedDoc === "protocols" ||
    selectedDoc === "citizen_guide" ||
    selectedDoc === "forking";

  const handleCopySpokeSql = () => {
    navigator.clipboard.writeText(SPOKE_SCHEMA_SQL);
    pushStatus(
      t(
        "wf_toast_copied_spoke_sql",
        "Turnkey Spoke schema.sql copied to clipboard."
      ),
      "success"
    );
  };

  const renderDirectoryCard = (entry: CodexDirectoryEntry) => {
    const chipColorClass =
      entry.statusColor === "warning"
        ? "text-[var(--warning)]"
        : entry.statusColor === "success"
          ? "text-[var(--success)]"
          : "text-[var(--accent)]";

    return (
      <UniversalCard
        key={entry.id}
        layout="vertical-compact"
        icon={entry.icon}
        title={entry.title}
        subtitle={entry.subtitle}
        bannerTopLabel={entry.bannerLabel}
        statusColor={entry.statusColor || "accent"}
        onClick={() => {
          setViewMode("ui");
          setSelectedDoc(entry.id);
        }}
        imageOverlay={
          <span className={VAULT_CHIP_CLASS}>
            <span
              className={`material-symbols-outlined !text-[12px] ${chipColorClass}`}
            >
              {entry.icon}
            </span>
            <span className={chipColorClass}>{entry.chipLabel}</span>
          </span>
        }
        description={
          <p className="text-[11px] text-[var(--subtext)] opacity-85 line-clamp-2 leading-relaxed m-0">
            {entry.description}
          </p>
        }
        footer={
          <div className="flex items-center justify-between gap-2 w-full">
            <span className="text-[10px] font-bold text-[var(--subtext)] opacity-70 truncate">
              {entry.group === "legal"
                ? t("codex_domain_legal", "Legal & Covenants")
                : t("codex_domain_guides_over", "Walkthroughs & Reference")}
            </span>
            <span className="text-[10px] font-black text-[var(--text)] group-hover/card:text-[var(--accent)] uppercase tracking-widest transition-colors flex items-center gap-1 shrink-0">
              <span>{t("open", "Open")}</span>
              <span className="material-symbols-outlined !text-sm">
                {t("icon_arrow_forward", "arrow_forward")}
              </span>
            </span>
          </div>
        }
      />
    );
  };

  return (
    <>
      {/* PANEL 1: CLEAN 2-COLUMN CARD DIRECTORY (ZERO TABS, ZERO PILLS) */}
      <SidePanel
        isOpen={isDirectoryOpen}
        onClose={() => {
          setIsDirectoryOpen(false);
          setSelectedDoc(null);
        }}
        title={t("codex_panel_title", "Guides & Legal")}
        subtitle={t(
          "codex_panel_subtitle",
          "Interactive walkthroughs, technical references, protocols, and covenants"
        )}
        icon={t("icon_menu_book", "menu_book")}
        iconColorClass="text-[var(--accent)]"
        widthClass="w-[95vw] md:w-[860px] lg:w-[960px]"
        backdropZ="z-[72000]"
        panelZ="z-[72001]"
      >
        <div className="flex flex-col gap-6 pb-10 w-full">
          <UniversalGroup
            title={t("codex_domain_guides_over", "Walkthroughs & Reference")}
            icon={t("icon_menu_book", "menu_book")}
            count={guideCards.length}
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 w-full">
              {guideCards.map(renderDirectoryCard)}
            </div>
          </UniversalGroup>

          <UniversalGroup
            title={t("codex_domain_legal", "Legal & Covenants")}
            icon={t("icon_gavel", "gavel")}
            count={legalCards.length}
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 w-full">
              {legalCards.map(renderDirectoryCard)}
            </div>
          </UniversalGroup>
        </div>
      </SidePanel>

      {/* PANEL 2: DEDICATED SINGLE-DOCUMENT READER STACKED ON TOP */}
      <SidePanel
        isOpen={selectedDoc !== null}
        onClose={() => setSelectedDoc(null)}
        title={
          activeLegalRecord?.title ||
          activeEntry?.title ||
          t("codex_panel_title", "Guides & Legal")
        }
        subtitle={
          activeEntry?.subtitle ||
          t(
            "codex_panel_subtitle",
            "Interactive walkthroughs, technical references, protocols, and covenants"
          )
        }
        icon={activeEntry?.icon || t("icon_menu_book", "menu_book")}
        iconColorClass="text-[var(--accent)]"
        widthClass="w-[95vw] md:w-[880px] lg:w-[980px]"
        backdropZ="z-[73000]"
        panelZ="z-[73001]"
        headerActions={
          !isDirectoryOpen || supportsRawDocToggle ? (
            <PanelHeaderGroup>
              {!isDirectoryOpen && (
                <PanelHeaderButton
                  icon={t("icon_grid_view", "grid_view")}
                  tooltip={t("codex_panel_title", "Guides & Legal")}
                  onClick={() => {
                    setIsDirectoryOpen(true);
                    setSelectedDoc(null);
                  }}
                />
              )}
              {selectedDoc === "forking" && (
                <PanelHeaderButton
                  icon={t("icon_database", "database")}
                  tooltip={t("wf_btn_copy_spoke_sql", "Copy schema.sql")}
                  onClick={handleCopySpokeSql}
                />
              )}
              {supportsRawDocToggle && (
                <>
                  <PanelHeaderButton
                    icon={t("icon_dashboard", "dashboard")}
                    tooltip={t("tab_visual", "Visual")}
                    onClick={() => setViewMode("ui")}
                    variant={viewMode === "ui" ? "accent" : "default"}
                  />
                  <PanelHeaderButton
                    icon={t("icon_article", "article")}
                    tooltip={t("codex_mode_document", "Document")}
                    onClick={() => setViewMode("normal")}
                    variant={viewMode === "normal" ? "accent" : "default"}
                  />
                </>
              )}
            </PanelHeaderGroup>
          ) : undefined
        }
      >
        <div className="flex flex-col gap-5 pb-10 w-full">
          {selectedDoc === "citizen_guide" &&
            (viewMode === "ui" ? (
              <WebGuideView
                td={td}
                t={t}
                guideMode={guideMode}
                setGuideMode={setGuideMode}
                walkIdx={walkIdx}
                setWalkIdx={setWalkIdx}
                guideStepIdx={guideStepIdx}
                setGuideStepIdx={setGuideStepIdx}
                roleTierIdx={roleTierIdx}
                setRoleTierIdx={setRoleTierIdx}
                guideDrawerRef={guideDrawerRef}
                scrollDrawerIntoCenter={scrollDrawerIntoCenter}
                citizenSteps={citizenSteps}
                walkthroughStages={walkthroughStages}
                elevatedRoles={elevatedRoles}
                customGuideSchema={customGuideSchema}
              />
            ) : (
              <div className="glass-panel rounded-2xl p-5 sm:p-6 prose prose-invert max-w-none text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
                <MarkdownRenderer
                  content={stripDirectiveBuilderComment(rawCitizenGuideMd)}
                />
              </div>
            ))}

          {selectedDoc === "forking" &&
            (viewMode === "ui" ? (
              <WebForkingView
                forkTab={forkTab}
                setForkTab={setForkTab}
                forkModeIdx={forkModeIdx}
                setForkModeIdx={setForkModeIdx}
                sqlSchemaTab={sqlSchemaTab}
                setSqlSchemaTab={setSqlSchemaTab}
                customForkSchema={customForkSchema}
              />
            ) : (
              <div className="glass-panel rounded-2xl p-5 sm:p-6 prose prose-invert max-w-none text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
                <MarkdownRenderer
                  content={stripDirectiveBuilderComment(rawForkingMd)}
                />
              </div>
            ))}

          {(selectedDoc === "schema_guide" ||
            selectedDoc === "lexicon_guide") && (
              <SchemaLexiconGuideSidePanel
                isOpen={true}
                onClose={() => setSelectedDoc(null)}
                initialMode={
                  selectedDoc === "lexicon_guide" ? "lexicon" : "schema"
                }
                embedded={true}
                hideModeSwitcher={true}
              />
            )}

          {selectedDoc === "static_polling" && (
            <StaticPollingGuideSidePanel
              isOpen={true}
              onClose={() => setSelectedDoc(null)}
              embedded={true}
            />
          )}

          {selectedDoc === "workbench" && (
            <WorkbenchTemplateGuide
              isOpen={true}
              onClose={() => setSelectedDoc(null)}
              embedded={true}
            />
          )}

          {selectedDoc === "protocols" &&
            (viewMode === "ui" ? (
              <WebProtocolsView
                t={t}
                td={td}
                protoTab={protoTab}
                setProtoTab={setProtoTab}
                protoRoleIdx={protoRoleIdx}
                setProtoRoleIdx={setProtoRoleIdx}
                protoCompIdx={protoCompIdx}
                setProtoCompIdx={setProtoCompIdx}
                protoDomainIdx={protoDomainIdx}
                setProtoDomainIdx={setProtoDomainIdx}
                protoDrawerRef={protoDrawerRef}
                scrollDrawerIntoCenter={scrollDrawerIntoCenter}
                elevatedRoles={elevatedRoles}
                customProtoSchema={customProtoSchema}
              />
            ) : (
              <div className="glass-panel rounded-2xl p-5 sm:p-6 prose prose-invert max-w-none text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
                <MarkdownRenderer
                  content={stripDirectiveBuilderComment(rawProtocolsMd)}
                />
              </div>
            ))}

          {isLegalDocId(selectedDoc) && activeLegalRecord && (
            <>
              <SidePanelHeroCard
                icon={activeEntry?.icon || t("icon_gavel", "gavel")}
                overline={`v${stableVersion} • ${t("legal_subtitle", "Sanctuary Foundry OS")}`}
                title={activeLegalRecord.title}
                description={t(
                  "subtitle_sanctuary_alerts",
                  "Official legal terms, privacy policy, and end-user license agreement."
                )}
                variant="accent"
              >
                <LegalDocVersionInfoBlock
                  content={activeLegalRecord.content}
                  updatedAt={activeLegalRecord.updated_at}
                />
              </SidePanelHeroCard>

              {loading && !activeLegalRecord.content ? (
                <EmptyState
                  icon={t("icon_sync", "sync")}
                  title={t("loading", "Loading...")}
                />
              ) : viewMode === "ui" ? (
                <StructuredReleaseNotesView
                  content={activeLegalRecord.content || ""}
                  hideIntro={true}
                />
              ) : (
                <div className="glass-panel rounded-2xl p-5 sm:p-6 prose prose-invert max-w-none text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
                  <MarkdownRenderer
                    content={cleanPostBodyForViewer(
                      activeLegalRecord.content || ""
                    )}
                  />
                </div>
              )}
            </>
          )}
        </div>
      </SidePanel>
    </>
  );
}
