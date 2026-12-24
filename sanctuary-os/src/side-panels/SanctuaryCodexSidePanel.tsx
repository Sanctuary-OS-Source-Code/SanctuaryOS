import React, { useEffect, useMemo, useRef, useState } from "react";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import {
  ActionPill,
  DashboardStatTile,
  EmptyState,
  PanelHeaderButton,
  PanelHeaderGroup,
  SidePanel,
  SidePanelFilterBar,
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
import rawDmcaSop from "../../../Docs/dmca_and_ownership_dispute_sop.md?raw";
import rawAppealsSop from "../../../Docs/moderation_appeals_and_remediation_sop.md?raw";
import rawMasonGovernanceSop from "../../../Docs/verified_mason_and_spoke_governance_sop.md?raw";
import rawSpokeMigrationSop from "../../../Docs/spoke_schema_migration_and_trademark_policy.md?raw";

export type SanctuaryCodexDomain =
  | "guides"
  | "studios"
  | "protocols"
  | "legal"
  | "sops"
  | "all";

export type SanctuaryCodexGuideDoc =
  | "citizen_guide"
  | "workbench"
  | "schema_lexicon"
  | "schema_guide"
  | "lexicon_guide"
  | "static_polling"
  | "forking"
  | "protocols";

export type SanctuaryCodexSopDoc =
  | "sop_dmca"
  | "sop_appeals"
  | "sop_mason_governance"
  | "sop_spoke_migration";

export type SanctuaryCodexDocId =
  | "citizen_guide"
  | "forking"
  | "schema_guide"
  | "lexicon_guide"
  | "static_polling"
  | "workbench"
  | "protocols"
  | LegalDocCategory
  | SanctuaryCodexSopDoc;

export interface OpenSanctuaryCodexOptions {
  domain?: SanctuaryCodexDomain;
  doc?: SanctuaryCodexGuideDoc | LegalDocCategory | SanctuaryCodexSopDoc | string;
  studioMode?: StudioGuideMode;
  forkTab?: ForkTabId;
  direct?: boolean;
}

export const SANCTUARY_OPEN_CODEX_EVENT = "sanctuary-open-codex";
export const SANCTUARY_CLOSE_CODEX_EVENT = "sanctuary-close-codex";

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

const SOP_BUNDLED_MAP: Record<
  SanctuaryCodexSopDoc,
  { fallbackTitle: string; content: string }
> = {
  sop_dmca: {
    fallbackTitle: "DMCA, TAKE IT DOWN & REPORT Act SOP",
    content: rawDmcaSop,
  },
  sop_appeals: {
    fallbackTitle: "Moderation Appeals & Remediation SOP",
    content: rawAppealsSop,
  },
  sop_mason_governance: {
    fallbackTitle: "Verified Mason & Spoke Governance SOP",
    content: rawMasonGovernanceSop,
  },
  sop_spoke_migration: {
    fallbackTitle: "Spoke Schema Migration & Trademark Policy",
    content: rawSpokeMigrationSop,
  },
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

  if (
    lowerDoc === "sop_dmca" ||
    lowerDoc === "sop_appeals" ||
    lowerDoc === "sop_mason_governance" ||
    lowerDoc === "sop_spoke_migration"
  ) {
    return lowerDoc as SanctuaryCodexSopDoc;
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

function isLegalDocId(
  docId: SanctuaryCodexDocId | null
): docId is LegalDocCategory {
  return (
    docId === "EULA" ||
    docId === "Terms" ||
    docId === "Privacy" ||
    docId === "ComplianceProtocol" ||
    docId === "PartnersAgreement"
  );
}

function isSopDocId(
  docId: SanctuaryCodexDocId | null
): docId is SanctuaryCodexSopDoc {
  return (
    docId === "sop_dmca" ||
    docId === "sop_appeals" ||
    docId === "sop_mason_governance" ||
    docId === "sop_spoke_migration"
  );
}

type CodexTabFilter = "walkthroughs" | "studios" | "legal" | "sops" | "all";

interface CodexDirectoryEntry {
  id: SanctuaryCodexDocId;
  group: Exclude<CodexTabFilter, "all">;
  icon: string;
  title: string;
  subtitle: string;
  description: string;
  chipLabel: string;
  bannerLabel: string;
  statusColor?: "accent" | "success" | "warning";
}

const COMPACT_DIRECTORY_GRID_STYLE = {
  "--sa-card-banner-h": "82px",
  "--sa-card-pad": "0.85rem",
} as React.CSSProperties;

export function SanctuaryCodexSidePanel() {
  const { t, td } = useLexicon();
  const pushStatus = useStore((s) => s.pushStatus);
  const { stableVersion } = useStableReleaseMeta();

  const [isDirectoryOpen, setIsDirectoryOpen] = useState(false);
  const [directoryTab, setDirectoryTab] =
    useState<CodexTabFilter>("walkthroughs");
  const [searchQuery, setSearchQuery] = useState("");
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
      setSearchQuery("");

      if (detail.forkTab) {
        setForkTab(detail.forkTab);
      }

      if (detail.domain === "legal") {
        setDirectoryTab("legal");
      } else if (detail.domain === "studios") {
        setDirectoryTab("studios");
      } else if (detail.domain === "sops") {
        setDirectoryTab("sops");
      } else if (detail.domain === "all") {
        setDirectoryTab("all");
      } else {
        setDirectoryTab("walkthroughs");
      }

      const resolvedDoc = resolveCodexDocId(detail);
      if (resolvedDoc) {
        if (detail.direct !== false) {
          setSelectedDoc(resolvedDoc);
          return;
        }
        setIsDirectoryOpen(true);
        setSelectedDoc(resolvedDoc);
        return;
      }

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

    const handleHashChange = () => {
      const hash = window.location.hash.replace("#", "").trim().toLowerCase();
      const mapped = LEGAL_DOC_MAP[hash];
      if (mapped) {
        setViewMode("ui");
        setSelectedDoc(mapped);
      }
    };

    const handleCloseCodex = () => {
      setIsDirectoryOpen(false);
      setSelectedDoc(null);
    };

    window.addEventListener(SANCTUARY_OPEN_CODEX_EVENT, handleOpenCodex);
    window.addEventListener(SANCTUARY_CLOSE_CODEX_EVENT, handleCloseCodex);
    window.addEventListener("open_legal_doc", handleOpenLegalEvent);
    window.addEventListener("hashchange", handleHashChange);
    handleHashChange();
    return () => {
      window.removeEventListener(SANCTUARY_OPEN_CODEX_EVENT, handleOpenCodex);
      window.removeEventListener(SANCTUARY_CLOSE_CODEX_EVENT, handleCloseCodex);
      window.removeEventListener("open_legal_doc", handleOpenLegalEvent);
      window.removeEventListener("hashchange", handleHashChange);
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
        group: "walkthroughs",
        icon: t("icon_explore", "explore"),
        title: t("codex_doc_citizen_guide", "{Citizen} Guide"),
        subtitle: t(
          "codex_card_citizen_sub",
          "OS Walkthrough • Core Modules • Clearance Tiers"
        ),
        description: t(
          "codex_card_citizen_v2_desc",
          "Interactive walkthrough of {Vault} symlinks, Deterministic Conflict Radar, CoW {Backups}, {Lab} airgaps, and {Blueprints}."
        ),
        chipLabel: t("codex_chip_walkthrough", "Walkthrough"),
        bannerLabel: t("codex_domain_guides", "Guides"),
        statusColor: "accent",
      },
      {
        id: "protocols",
        group: "walkthroughs",
        icon: t("icon_policy", "policy"),
        title: t("codex_domain_protocols", "Protocols"),
        subtitle: t(
          "codex_domain_protocols_over",
          "Clearances & Safety Tiers"
        ),
        description: t(
          "codex_card_protocols_v2_desc",
          "6-tier FIDO2 clearance matrix, Compliance Tiers 0–8, Bytecode Hound v4 Tier 8 Malware Lockdown, and Zero-PII boundaries."
        ),
        chipLabel: t("codex_domain_protocols", "Protocols"),
        bannerLabel: t("codex_domain_protocols_over", "Clearances & Safety Tiers"),
        statusColor: "warning",
      },
      {
        id: "forking",
        group: "walkthroughs",
        icon: t("icon_call_split", "call_split"),
        title: t("codex_doc_forking_sql", "Forking & Spoke SQL"),
        subtitle: t(
          "codex_card_forking_sub",
          "Spoke Provisioning • schema.sql • Standalone Airgap"
        ),
        description: t(
          "codex_card_forking_v2_desc",
          "5-stage Partner Spoke onboarding, 64-table schema.sql v16 live RLS validator, and zero-conflict sanctuary.fork.json forks."
        ),
        chipLabel: t("codex_chip_sql", "SQL & Setup"),
        bannerLabel: t("wf_tab_spoke_node", "Spoke Node"),
        statusColor: "accent",
      },
      {
        id: "schema_guide",
        group: "studios",
        icon: t("icon_data_object", "data_object"),
        title: t("schema_guide_title", "Master Schema Studio Guide"),
        subtitle: t(
          "codex_card_schema_v2_sub",
          "5-Tab Studio • Paths • Routes • Creation Rules"
        ),
        description: t(
          "codex_card_schema_v2_desc",
          "Field-by-field reference for paths, install routes, load-order compilers, {Lab} airgaps, CoW {Backups}, and Creation Rules."
        ),
        chipLabel: t("tab_schemas", "Master Schemas"),
        bannerLabel: t("schema_guide_btn", "Schema Guide"),
        statusColor: "accent",
      },
      {
        id: "lexicon_guide",
        group: "studios",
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
          "codex_card_lexicon_v2_desc",
          "Reference for the 10,000+-key baseline, 21 Dynamic Glossary Tokens, sparse override packs, auto-translate, and icon swaps."
        ),
        chipLabel: t("lexicon_guide_tab_tokens_val", "21 Tokens"),
        bannerLabel: t("lexicon_guide_btn", "{Lexicon} Guide"),
        statusColor: "success",
      },
      {
        id: "static_polling",
        group: "studios",
        icon: t("icon_rocket_launch", "rocket_launch"),
        title: t("codex_doc_static_hosting", "{Mason} Static Hosting"),
        subtitle: t(
          "codex_card_static_v2_sub",
          ".sanctuary.catalog.json • Ed25519 Lineage • Multi-Host"
        ),
        description: t(
          "codex_card_static_v2_desc",
          "Publish FIDO2-attested Ed25519 signed releases and .sanctuary.catalog.json feeds across GitHub, R2/S3, GitLab, Codeberg, or WebDAV."
        ),
        chipLabel: t("term_mason", "{Mason}"),
        bannerLabel: t("codex_doc_static_hosting", "{Mason} Static Hosting"),
        statusColor: "accent",
      },
      {
        id: "workbench",
        group: "studios",
        icon: t("icon_tune", "tune"),
        title: t("codex_doc_workbench_kits", "Config Templates & Creation Kits"),
        subtitle: t(
          "codex_card_workbench_v2_sub",
          "Workbench Sliders • Two-Tier Community Creation Kits"
        ),
        description: t(
          "codex_card_workbench_v2_desc",
          "Author visual INI/JSON/TOML/YAML Config Templates for Workbench alongside guided Community Creation Kits for {Mason} Studio."
        ),
        chipLabel: t("codex_chip_reference", "Reference"),
        bannerLabel: t("codex_doc_workbench_templates", "Workbench Templates"),
        statusColor: "accent",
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
          "codex_card_privacy_v2_desc",
          "Mandatory zk-* blinded aliases, pairwise per-Spoke blinded UUIDv8, client-wrapped keyrings, de-linked push, blind vouchers, and zero local file telemetry."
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
          "codex_card_compliance_v2_sub",
          "Tiers 0–8 • 48h Statutory SLAs • Tier 8 Only Quarantine"
        ),
        description: t(
          "codex_card_compliance_v2_desc",
          "Monotonic 9-tier matrix (T1–T4 FCL, T5 DMCA, T6 TAKE IT DOWN 48h, T7 REPORT Act 1-Yr Vault, T8 Malware Lockdown)."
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
      {
        id: "sop_dmca",
        group: "sops",
        icon: t("icon_balance", "balance"),
        title: t(
          "codex_sop_dmca_title",
          "DMCA, TAKE IT DOWN & REPORT Act SOP"
        ),
        subtitle: "SOP-GOV-01 • § 512 / § 223a / § 2258A",
        description: t(
          "codex_sop_dmca_desc",
          "Operational procedures for 48h takedowns, Hour-36 NCII watchdog, 12-business-day counter-notices, and offline-key PII sealing."
        ),
        chipLabel: "SOP-01",
        bannerLabel: t("codex_tab_sops", "Governance SOPs"),
        statusColor: "warning",
      },
      {
        id: "sop_appeals",
        group: "sops",
        icon: t("icon_rate_review", "rate_review"),
        title: t(
          "codex_sop_appeals_title",
          "Moderation Appeals & Remediation SOP"
        ),
        subtitle: "SOP-GOV-02 • Due Process & False-Positive Relief",
        description: t(
          "codex_sop_appeals_desc",
          "SLAs and escalation ladder for FCL Tier 1–4 classifications, Bytecode Hound v4 false positives, and role/account appeals."
        ),
        chipLabel: "SOP-02",
        bannerLabel: t("codex_tab_sops", "Governance SOPs"),
        statusColor: "accent",
      },
      {
        id: "sop_mason_governance",
        group: "sops",
        icon: t("icon_verified", "verified"),
        title: t(
          "codex_sop_mason_title",
          "Verified {Mason} & Spoke Governance SOP"
        ),
        subtitle: "SOP-GOV-03 • Zero-PII Verification & Succession",
        description: t(
          "codex_sop_mason_desc",
          "Zero-ID 18+ FIDO2 {Mason} & Spoke staff verification, 5-stage Partner Spoke readiness, and Wayfinder succession protocol."
        ),
        chipLabel: "SOP-03",
        bannerLabel: t("codex_tab_sops", "Governance SOPs"),
        statusColor: "success",
      },
      {
        id: "sop_spoke_migration",
        group: "sops",
        icon: t("icon_database", "database"),
        title: t(
          "codex_sop_migration_title",
          "Spoke Schema Migration & Trademark Policy"
        ),
        subtitle: t(
          "codex_sop_migration_sub",
          "SOP-GOV-04 • Migrations v1–v16 & GPLv3 Forks"
        ),
        description: t(
          "codex_sop_migration_desc",
          "Incremental Spoke SQL migration runbook (v1–v16) & Hub migrations (v1–v9), live 1-click self-repair, and open-source fork branding boundaries."
        ),
        chipLabel: "SOP-04",
        bannerLabel: t("codex_tab_sops", "Governance SOPs"),
        statusColor: "accent",
      },
    ],
    [stableVersion, t]
  );

  const tabCounts = useMemo(() => {
    return {
      walkthroughs: directoryEntries.filter((e) => e.group === "walkthroughs")
        .length,
      studios: directoryEntries.filter((e) => e.group === "studios").length,
      legal: directoryEntries.filter((e) => e.group === "legal").length,
      sops: directoryEntries.filter((e) => e.group === "sops").length,
      all: directoryEntries.length,
    };
  }, [directoryEntries]);

  const filteredDirectoryEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const base =
      q || directoryTab === "all"
        ? directoryEntries
        : directoryEntries.filter((entry) => entry.group === directoryTab);

    if (!q) return base;
    return base.filter(
      (entry) =>
        entry.title.toLowerCase().includes(q) ||
        entry.subtitle.toLowerCase().includes(q) ||
        entry.description.toLowerCase().includes(q) ||
        entry.chipLabel.toLowerCase().includes(q)
    );
  }, [directoryEntries, directoryTab, searchQuery]);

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

  const activeSopRecord = useMemo(() => {
    if (!isSopDocId(selectedDoc)) return null;
    const sop = SOP_BUNDLED_MAP[selectedDoc];
    return {
      title: activeEntry?.title || sop.fallbackTitle,
      content: sop.content,
    };
  }, [activeEntry?.title, selectedDoc]);

  const supportsRawDocToggle =
    isLegalDocId(selectedDoc) ||
    isSopDocId(selectedDoc) ||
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

  const renderGroupLabel = (group: CodexDirectoryEntry["group"]) => {
    if (group === "legal") return t("codex_domain_legal", "Legal & Covenants");
    if (group === "sops") return t("codex_tab_sops", "Governance SOPs");
    if (group === "studios")
      return t("codex_tab_studios", "Creator & Studios");
    return t("codex_tab_walkthroughs", "Walkthroughs");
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
        className="w-full h-full"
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
          <p className="text-[10.5px] text-[var(--subtext)] opacity-85 line-clamp-2 leading-snug m-0">
            {entry.description}
          </p>
        }
        footer={
          <div className="flex items-center justify-between gap-2 w-full">
            <span className="text-[9.5px] font-bold text-[var(--subtext)] opacity-70 truncate">
              {renderGroupLabel(entry.group)}
            </span>
            <span className="text-[9.5px] font-black text-[var(--text)] group-hover/card:text-[var(--accent)] uppercase tracking-widest transition-colors flex items-center gap-1 shrink-0">
              <span>{t("open", "Open")}</span>
              <span className="material-symbols-outlined !text-[13px]">
                {t("icon_arrow_forward", "arrow_forward")}
              </span>
            </span>
          </div>
        }
      />
    );
  };

  const activeGroupTitle = useMemo(() => {
    if (searchQuery.trim()) {
      return t("search", "Search");
    }
    if (directoryTab === "studios")
      return t("codex_tab_studios", "Creator & Studios");
    if (directoryTab === "legal")
      return t("codex_domain_legal", "Legal & Covenants");
    if (directoryTab === "sops")
      return t("codex_tab_sops", "Governance SOPs");
    if (directoryTab === "all") return t("all", "All");
    return t("codex_domain_guides_over", "Walkthroughs & Reference");
  }, [directoryTab, searchQuery, t]);

  const activeGroupIcon = useMemo(() => {
    if (searchQuery.trim()) return t("icon_search", "search");
    if (directoryTab === "studios")
      return t("icon_construction", "construction");
    if (directoryTab === "legal") return t("icon_gavel", "gavel");
    if (directoryTab === "sops") return t("icon_fact_check", "fact_check");
    if (directoryTab === "all") return t("icon_apps", "apps");
    return t("icon_menu_book", "menu_book");
  }, [directoryTab, searchQuery, t]);

  return (
    <>
      {/* PANEL 1: TABBED COMPACT 3-COLUMN DIRECTORY */}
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
        widthClass="w-[95vw] md:w-[920px] lg:w-[1040px]"
        backdropZ="z-[72000]"
        panelZ="z-[72001]"
      >
        <div className="flex flex-col gap-4 pb-10 w-full">
          <SidePanelHeroCard
            icon={t("icon_menu_book", "menu_book")}
            overline={t("sidebar_app_title", "Sanctuary OS")}
            title={t("codex_hero_title", "Sanctuary Codex & Legal Directory")}
            description={t(
              "codex_hero_desc",
              "Browse interactive walkthroughs, creator studio references, governance SOPs, and legally binding covenants in one unified index."
            )}
            badge={t("codex_hero_badge", "{count} Documents").replace(
              "{count}",
              String(tabCounts.all)
            )}
            badgeIcon={t("icon_library_books", "library_books")}
          />

          <SidePanelFilterBar className="grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2.5">
            <DashboardStatTile
              variant="filter"
              icon={t("icon_apps", "apps")}
              label={t("all", "All")}
              number={tabCounts.all}
              isActive={directoryTab === "all" || Boolean(searchQuery.trim())}
              onClick={() => {
                setSearchQuery("");
                setDirectoryTab("all");
              }}
            />
            <DashboardStatTile
              variant="filter"
              icon={t("icon_explore", "explore")}
              label={t("codex_tab_walkthroughs", "Walkthroughs")}
              number={tabCounts.walkthroughs}
              isActive={directoryTab === "walkthroughs" && !searchQuery.trim()}
              onClick={() => {
                setSearchQuery("");
                setDirectoryTab("walkthroughs");
              }}
            />
            <DashboardStatTile
              variant="filter"
              icon={t("icon_construction", "construction")}
              label={t("codex_tab_studios", "Creator & Studios")}
              number={tabCounts.studios}
              isActive={directoryTab === "studios" && !searchQuery.trim()}
              onClick={() => {
                setSearchQuery("");
                setDirectoryTab("studios");
              }}
            />
            <DashboardStatTile
              variant="filter"
              icon={t("icon_gavel", "gavel")}
              label={t("codex_domain_legal", "Legal & Covenants")}
              number={tabCounts.legal}
              isActive={directoryTab === "legal" && !searchQuery.trim()}
              onClick={() => {
                setSearchQuery("");
                setDirectoryTab("legal");
              }}
            />
            <DashboardStatTile
              variant="filter"
              icon={t("icon_fact_check", "fact_check")}
              label={t("codex_tab_sops", "Governance SOPs")}
              number={tabCounts.sops}
              isActive={directoryTab === "sops" && !searchQuery.trim()}
              onClick={() => {
                setSearchQuery("");
                setDirectoryTab("sops");
              }}
            />
          </SidePanelFilterBar>

          <ActionPill
            searchQuery={searchQuery}
            setSearchQuery={setSearchQuery}
            searchPlaceholder={t("search", "Search")}
          />

          <UniversalGroup
            title={activeGroupTitle}
            icon={activeGroupIcon}
            count={filteredDirectoryEntries.length}
          >
            {filteredDirectoryEntries.length === 0 ? (
              <EmptyState
                icon={t("icon_search_off", "search_off")}
                title={t("codex_no_matching_docs", "No Matching Guides Found")}
                minHeightClass="min-h-[180px]"
              />
            ) : (
              <div
                style={COMPACT_DIRECTORY_GRID_STYLE}
                className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 w-full"
              >
                {filteredDirectoryEntries.map(renderDirectoryCard)}
              </div>
            )}
          </UniversalGroup>
        </div>
      </SidePanel>

      {/* PANEL 2: DEDICATED SINGLE-DOCUMENT READER STACKED ON TOP */}
      <SidePanel
        isOpen={selectedDoc !== null}
        onClose={() => setSelectedDoc(null)}
        title={
          activeLegalRecord?.title ||
          activeSopRecord?.title ||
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
        widthClass="w-[95vw] md:w-[920px] lg:w-[1040px]"
        backdropZ="z-[73000]"
        panelZ="z-[73001]"
        headerActions={
          !isDirectoryOpen || selectedDoc === "forking" || supportsRawDocToggle ? (
            <>
              {(!isDirectoryOpen || selectedDoc === "forking") && (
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
                      variant="accent"
                      onClick={handleCopySpokeSql}
                    />
                  )}
                </PanelHeaderGroup>
              )}
              {supportsRawDocToggle && (
                <PanelHeaderGroup overflow>
                  <PanelHeaderButton
                    icon={t("icon_dashboard", "dashboard")}
                    tooltip={t("tab_visual", "Visual")}
                    onClick={() => setViewMode("ui")}
                    variant={viewMode === "ui" ? "accent" : "default"}
                    isActive={viewMode === "ui"}
                  />
                  <PanelHeaderButton
                    icon={t("icon_article", "article")}
                    tooltip={t("codex_mode_document", "Document")}
                    onClick={() => setViewMode("normal")}
                    variant={viewMode === "normal" ? "accent" : "default"}
                    isActive={viewMode === "normal"}
                  />
                </PanelHeaderGroup>
              )}
            </>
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
              <StructuredReleaseNotesView
                content={stripDirectiveBuilderComment(rawCitizenGuideMd)}
                hideIntro={true}
                tabbedSections={true}
              />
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
              <StructuredReleaseNotesView
                content={stripDirectiveBuilderComment(rawForkingMd)}
                hideIntro={true}
                tabbedSections={true}
              />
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
              <StructuredReleaseNotesView
                content={stripDirectiveBuilderComment(rawProtocolsMd)}
                hideIntro={true}
                tabbedSections={true}
              />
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
                  tabbedSections={true}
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

          {isSopDocId(selectedDoc) && activeSopRecord && (
            <>
              <SidePanelHeroCard
                icon={activeEntry?.icon || t("icon_fact_check", "fact_check")}
                overline={`${activeEntry?.chipLabel || "SOP"} • ${t("codex_tab_sops", "Governance SOPs")}`}
                title={activeSopRecord.title}
                description={activeEntry?.description || ""}
                variant="accent"
              >
                <LegalDocVersionInfoBlock content={activeSopRecord.content} />
              </SidePanelHeroCard>

              {viewMode === "ui" ? (
                <StructuredReleaseNotesView
                  content={activeSopRecord.content || ""}
                  hideIntro={true}
                  tabbedSections={true}
                />
              ) : (
                <div className="glass-panel rounded-2xl p-5 sm:p-6 prose prose-invert max-w-none text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
                  <MarkdownRenderer
                    content={cleanPostBodyForViewer(
                      activeSopRecord.content || ""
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
