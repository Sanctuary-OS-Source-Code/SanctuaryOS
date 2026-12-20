import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ActionButton,
  ActionPill,
  DashboardStatTile,
  EmptyState,
  HoverTooltip,
  PanelHeaderButton,
  PanelHeaderGroup,
  SidePanel,
  SidePanelFilterBar,
  SidePanelHeroCard,
  VAULT_CHIP_CLASS,
} from "../../shared";
import {
  ElevatedHubLayout,
  HubOverviewLanding,
  HubOverviewSection,
  formatOverviewTabMeta,
  type HubOverviewQuickAction,
} from "../../components/layouts/ElevatedHubLayout";
import { CommandScreenSectionHeading } from "../SharedCommandScreenLayout";
import { LiquidGlassAlertCard } from "../../components/patch-readiness/LiquidGlassReadinessWidgets";
import { UniversalCard } from "../../components/universal/UniversalCard";
import { DynamicArtifactPreviewBanner } from "../../chameleon-components/ThemeCard";
import {
  openSanctuaryContextMenu,
  type SanctuaryContextMenuItem,
} from "../../shared-components/ContextMenu";
import TicketDossierSidePanel from "../../side-panels/TicketDossierSidePanel";
import {
  MasonSsdVaultAndPurgeSidePanel,
  MasonTelemetryInspectorSidePanel,
  type UnifiedMasonTelemetryItem,
} from "../../side-panels/MasonTelemetrySidePanels";
import {
  MasonComplianceAppealSidePanel,
  MasonComplianceFlagCard,
  fetchMasonComplianceFlags,
  isMasonComplianceFlagActive,
  type MasonComplianceFlagRecord,
} from "../../side-panels/MasonComplianceAppealSidePanel";
import {
  MasonDmcaClaimCard,
  MasonDmcaDisputeSidePanel,
  fetchMasonDmcaNotices,
  isMasonDmcaNoticeActive,
  type MasonDmcaNoticeRecord,
} from "../../side-panels/MasonDmcaDisputeSidePanel";
import { supabase } from "../../supabase";
import { useLexicon } from "../../LexiconContext";
import { useStore } from "../../store";
import { useModalStore } from "../../store/modalStore";
import { isDesktop } from "../../utils/envUtils";
import {
  DEFAULT_MASON_TELEMETRY_PURGE_RULES,
  dispatchStageMasonReproInLab,
  loadMasonRigTelemetryVault,
  parseTelemetryRowMetadata,
  runSpokeTelemetrySlimmingRpc,
  saveMasonReportTroubleshooting,
  syncCapsulesToMasonRigVault,
  toggleMasonRigCapsulePin,
  updateMasonRigPurgeRules,
  type MasonRigTelemetryCapsule,
  type MasonTelemetryPurgeRules,
  type MasonTelemetryVaultStats,
} from "../../utils/masonTelemetryClient";
import { getCleanModBaseName } from "../../utils/logScrubber";
import {
  buildOwnedModCleanNameLookup,
  classifyMasonComplianceFlagBucket,
  classifyMasonDmcaBucket,
  classifyMasonReportBucket,
  extractReporterBlueprintFromReport,
  matchMasonBugTicket,
  normalizeMasonModCompareKey,
  prepareGroundhogReproBlueprintImport,
  sortReportsNewestToOldest,
  type ExtractedReporterBlueprint,
  type MasonReportBucket,
} from "../../utils/masonReportsHelpers";

type MasonReportsTopTab = "overview" | "bug_reports" | "issues";

interface MasonModReportGroup {
  modId: string;
  modName: string;
  latestVersion: string;
  category?: string;
  isUnlinkedMod: boolean;
  items: UnifiedMasonTelemetryItem[];
  newPendingItems: UnifiedMasonTelemetryItem[];
  resolvedItems: UnifiedMasonTelemetryItem[];
  closedItems: UnifiedMasonTelemetryItem[];
  blueprintCount: number;
  urgentCount: number;
  latestTimestamp: string;
  latestNewPendingTimestamp: string;
  latestResolvedTimestamp: string;
  latestClosedTimestamp: string;
}

type UnifiedComplianceIssueEntry =
  | {
      kind: "dmca";
      uid: string;
      bucket: MasonReportBucket;
      timestamp: string;
      title: string;
      searchBlob: string;
      notice: MasonDmcaNoticeRecord;
    }
  | {
      kind: "compliance_flag";
      uid: string;
      bucket: MasonReportBucket;
      timestamp: string;
      title: string;
      searchBlob: string;
      flag: MasonComplianceFlagRecord;
    };

function formatMbShort(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function MasonBugReports({
  masonId,
  masonProfileId,
  masonName,
  onEditMetadata,
}: {
  masonId?: string;
  masonProfileId?: string;
  masonName?: string;
  onEditMetadata?: (hash: string) => void;
}) {
  const { t } = useLexicon();
  const activeWorkspaceId =
    useStore((state: any) => state.activeWorkspaceId) || "global";

  const [activeTab, setActiveTab] = useState<MasonReportsTopTab>("overview");
  const [searchQuery, setSearchQuery] = useState("");
  const [isLoading, setIsLoading] = useState(true);

  const [masonMods, setMasonMods] = useState<any[]>([]);
  const [labItems, setLabItems] = useState<UnifiedMasonTelemetryItem[]>([]);
  const [ticketItems, setTicketItems] = useState<UnifiedMasonTelemetryItem[]>(
    []
  );
  const [rawTicketsById, setRawTicketsById] = useState<Record<string, any>>({});
  const [unlinkedModIds, setUnlinkedModIds] = useState<Set<string>>(new Set());

  const [complianceFlags, setComplianceFlags] = useState<
    MasonComplianceFlagRecord[]
  >([]);
  const [dmcaNotices, setDmcaNotices] = useState<MasonDmcaNoticeRecord[]>([]);
  const [selectedComplianceFlag, setSelectedComplianceFlag] =
    useState<MasonComplianceFlagRecord | null>(null);
  const [selectedDmcaNotice, setSelectedDmcaNotice] =
    useState<MasonDmcaNoticeRecord | null>(null);

  const [rigCapsules, setRigCapsules] = useState<MasonRigTelemetryCapsule[]>(
    []
  );
  const [rigStats, setRigStats] = useState<MasonTelemetryVaultStats>({
    total_bytes: 0,
    max_bytes: DEFAULT_MASON_TELEMETRY_PURGE_RULES.max_storage_mb * 1024 * 1024,
    capsule_count: 0,
    pinned_count: 0,
    slimmed_knowledge_count: 0,
    purged_last_run: 0,
    freed_bytes_last_run: 0,
    rules: { ...DEFAULT_MASON_TELEMETRY_PURGE_RULES },
  });

  // Full {Mod} Ticket Drawer (sorted Newest -> Oldest)
  const [modTicketDrawer, setModTicketDrawer] = useState<{
    open: boolean;
    modId: string | null;
    titleOverride?: string;
    subtitleOverride?: string;
    bucketFilter: "all" | MasonReportBucket;
  }>({
    open: false,
    modId: null,
    bucketFilter: "all",
  });
  const [drawerSearch, setDrawerSearch] = useState("");
  const [cloneCurrentSaveIntoGroundhog, setCloneCurrentSaveIntoGroundhog] =
    useState(false);

  // Issues (DMCA / Flagged {Mods}) View All Drawer
  const [issuesDrawer, setIssuesDrawer] = useState<{
    open: boolean;
    bucket: "all" | MasonReportBucket;
    title: string;
  }>({
    open: false,
    bucket: "all",
    title: "",
  });
  const [issuesDrawerSearch, setIssuesDrawerSearch] = useState("");

  const [activeLabItem, setActiveLabItem] =
    useState<UnifiedMasonTelemetryItem | null>(null);
  const [selectedTicket, setSelectedTicket] = useState<any | null>(null);
  const [isSsdVaultModalOpen, setIsSsdVaultModalOpen] = useState(false);

  const refreshRigVault = useCallback(async () => {
    const vaultRes = await loadMasonRigTelemetryVault(activeWorkspaceId);
    setRigCapsules(vaultRes.capsules);
    setRigStats(vaultRes.stats);
    return vaultRes;
  }, [activeWorkspaceId]);

  const fetchAllMasonReportsAndIssues = useCallback(async () => {
    setIsLoading(true);
    try {
      const rigData = await refreshRigVault();
      const rigBySource = new Map<string, MasonRigTelemetryCapsule>();
      for (const cap of rigData.capsules) {
        rigBySource.set(`${cap.source_kind}:${cap.source_id}`, cap);
        if (cap.signature_hash) {
          rigBySource.set(`sig:${cap.mod_id}:${cap.signature_hash}`, cap);
        }
      }

      const {
        data: { user },
      } = await supabase.auth
        .getUser()
        .catch(() => ({ data: { user: null as any } }));

      const candidateOwnerIds = Array.from(
        new Set(
          [masonId, masonProfileId, user?.id]
            .map((id) => String(id || "").trim())
            .filter(Boolean)
        )
      );

      // 1. Fetch ALL catalog mods owned by this Mason across ALL compliance tiers
      // (so tickets targeting flagged or pending mods never disappear!), plus Compliance & DMCA
      let modPromise: Promise<{ data: any[] | null }>;
      if (candidateOwnerIds.length > 0) {
        const orExpr = candidateOwnerIds
          .map((id) => `mason_id.eq.${id}`)
          .join(",");
        modPromise = Promise.resolve(
          supabase
            .from("mods")
            .select(
              "id, name, latest_version, compliance_tier, status, status_reason, has_pending_flag, category, description, mason_id, author_name"
            )
            .or(orExpr)
        ) as any;
      } else {
        modPromise = Promise.resolve({ data: [] });
      }

      const [
        { data: rawMods },
        { data: ticketRows },
        fetchedFlags,
        fetchedDmca,
      ] = await Promise.all([
        modPromise,
        supabase
          .from("sanctuary_tickets")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(400),
        fetchMasonComplianceFlags().catch(
          () => [] as MasonComplianceFlagRecord[]
        ),
        fetchMasonDmcaNotices().catch(() => [] as MasonDmcaNoticeRecord[]),
      ]);

      const validMasonMods = (rawMods || []).filter(
        (m: any) =>
          String(m?.description || "").trim() !==
          "Homestead Lab Diagnostic Artifact"
      );
      setMasonMods(validMasonMods);

      // Merge any soft-flagged / tier>=1 mods owned by this Mason that weren't already in fetchedFlags
      const existingFlagModIds = new Set(
        (fetchedFlags || []).map((f) => String(f.mod_id))
      );
      const synthesizedFlags: MasonComplianceFlagRecord[] = [...(fetchedFlags || [])];
      for (const m of validMasonMods) {
        const tier = Number(m?.compliance_tier ?? 0);
        const isPendingFlag = Boolean(m?.has_pending_flag);
        if ((tier >= 1 || isPendingFlag) && !existingFlagModIds.has(String(m.id))) {
          synthesizedFlags.push({
            mod_id: String(m.id),
            mod_name: String(m.name || t("term_mod", "{Mod}")),
            master_author: m.author_name || masonName || null,
            mason_id: m.mason_id || masonId || null,
            image_url: null,
            spoke_id: activeWorkspaceId,
            spoke_name: activeWorkspaceId,
            compliance_tier: tier,
            status: String(m.status || "pending"),
            is_pending_review: isPendingFlag || tier >= 1,
            status_reason: String(
              m.status_reason ||
                t(
                  "mason_flagged_compliance_default_reason",
                  "Flagged for Oversight compliance review"
                )
            ),
            updated_at: new Date().toISOString(),
            appeal: null,
          });
        }
      }
      setComplianceFlags(synthesizedFlags);
      setDmcaNotices(fetchedDmca || []);

      const modMap = new Map<string, any>();
      const ownedModIds = new Set<string>();
      for (const m of validMasonMods) {
        const idStr = String(m.id);
        modMap.set(idStr, m);
        ownedModIds.add(idStr);
      }
      const ownedModCleanNames = buildOwnedModCleanNameLookup(
        validMasonMods.map((m: any) => ({
          id: String(m.id),
          name: String(m.name || ""),
        }))
      );

      // Also index local Vault / Sandbox mods authored by this Mason so unlinked local builds match cleanly
      const localVaultMods = useStore.getState().modList || [];
      const masonNameLower = String(masonName || "").trim().toLowerCase();
      if (masonNameLower) {
        for (const lm of localVaultMods) {
          if (!lm || lm.isVirtual) continue;
          const lmAuthor = String(lm.author || lm.master_author || "")
            .trim()
            .toLowerCase();
          const lmMasonId = String(lm.mason_id || "").trim();
          if (
            (lmAuthor && lmAuthor === masonNameLower) ||
            (lmMasonId && candidateOwnerIds.includes(lmMasonId))
          ) {
            const cleanKey = normalizeMasonModCompareKey(
              String(lm.displayName || lm.name || "")
            );
            if (cleanKey && !ownedModCleanNames.has(cleanKey)) {
              const fallbackId = String(
                lm.dbId || lm.id || `local:${cleanKey}`
              );
              ownedModCleanNames.set(cleanKey, {
                id: fallbackId,
                name: String(lm.displayName || lm.name || ""),
              });
            }
          }
        }
      }

      // 2. Fetch Homestead Lab Telemetry for all owned mod IDs
      const allOwnedCloudIds = Array.from(modMap.keys());
      let nextLabItems: UnifiedMasonTelemetryItem[] = [];
      if (allOwnedCloudIds.length > 0) {
        let { data: labRows, error: labErr } = await supabase
          .from("homestead_lab_logs")
          .select("*, mod_versions(version_label, game_version, dna_hash)")
          .in("mod_id", allOwnedCloudIds)
          .order("created_at", { ascending: false })
          .limit(300);

        if (labErr && !labRows) {
          const fb = await supabase
            .from("homestead_lab_logs")
            .select("*")
            .in("mod_id", allOwnedCloudIds)
            .order("created_at", { ascending: false })
            .limit(300);
          labRows = fb.data as any;
        }

        const dedupedLabMap = new Map<string, UnifiedMasonTelemetryItem>();
        for (const row of labRows || []) {
          if (
            String(row.log_snippet || "").trim() === "Clean" &&
            String(row.tester_note || "").includes("PASS_VERIFIED")
          ) {
            continue;
          }
          const modObj = modMap.get(String(row.mod_id));
          if (!modObj) continue;

          const mv = Array.isArray(row.mod_versions)
            ? row.mod_versions[0]
            : row.mod_versions;
          const meta = parseTelemetryRowMetadata(row);
          const groupKey = `${row.mod_id}:${meta.signatureHash}`;
          const rigMatch =
            rigBySource.get(`lab_report:${row.id}`) ||
            rigBySource.get(`sig:${row.mod_id}:${meta.signatureHash}`);

          const existing = dedupedLabMap.get(groupKey);
          if (existing) {
            existing.occurrenceCount += meta.occurrenceCount;
            if (!existing.rawLogText && row.log_text) {
              existing.rawLogText = String(row.log_text);
            }
            continue;
          }

          const modVer =
            mv?.version_label ||
            meta.reproEnvelope?.target_mod?.version_label ||
            modObj.latest_version ||
            "1.0";
          const gameVer =
            mv?.game_version || meta.reproEnvelope?.game_version || "";

          dedupedLabMap.set(groupKey, {
            uid: `lab:${row.id}`,
            kind: "lab_report",
            id: String(row.id),
            modId: String(row.mod_id),
            modName: getCleanModBaseName(modObj.name),
            modVersion: String(modVer),
            gameVersion: String(gameVer),
            signatureHash: meta.signatureHash,
            headline: meta.exceptionHeadline,
            description: String(row.log_snippet || "").slice(0, 240),
            status: String(row.status || "pending"),
            occurrenceCount: meta.occurrenceCount,
            masonResolutionNote:
              meta.masonResolutionNote ||
              rigMatch?.mason_resolution_note ||
              "",
            fixedInVersion:
              meta.fixedInVersion || rigMatch?.fixed_in_version || "",
            reproEnvelope:
              meta.reproEnvelope || rigMatch?.repro_envelope || null,
            rawLogText:
              row.log_text ||
              rigMatch?.raw_log_text ||
              row.log_snippet ||
              null,
            rawLogSlimmed: meta.rawLogPruned,
            isPinnedOnRig: Boolean(rigMatch?.is_pinned),
            isUrgent: meta.occurrenceCount >= 5,
            createdAt: row.created_at || new Date().toISOString(),
            updatedAt:
              row.last_seen_at || row.created_at || new Date().toISOString(),
            rawRow: row,
          });
        }
        nextLabItems = Array.from(dedupedLabMap.values());
      }
      setLabItems(nextLabItems);

      // 3. Resolve Support / Bug Tickets (including unlinked / recreated / flagged mods!)
      const nextTicketsMap: Record<string, any> = {};
      const nextTicketItems: UnifiedMasonTelemetryItem[] = [];
      const nextUnlinkedIds = new Set<string>();

      if (ticketRows && ticketRows.length > 0) {
        const unknownUuidCandidates = Array.from(
          new Set(
            ticketRows
              .map((tk: any) =>
                String(
                  tk.target_mod_id ||
                    tk.metadata?.target_mod_id ||
                    tk.metadata?.mod_id ||
                    ""
                ).trim()
              )
              .filter(
                (id: string) =>
                  id &&
                  !ownedModIds.has(id) &&
                  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
                    id
                  )
              )
          )
        );

        const knownForeignModIds = new Set<string>();
        const externalModNames = new Map<string, string>();
        if (unknownUuidCandidates.length > 0) {
          const { data: extMods } = await supabase
            .from("mods")
            .select("id, name, mason_id")
            .in("id", unknownUuidCandidates);
          for (const em of extMods || []) {
            const emId = String(em.id);
            externalModNames.set(emId, String(em.name || ""));
            const emMason = String(em.mason_id || "").trim();
            if (emMason && candidateOwnerIds.includes(emMason)) {
              ownedModIds.add(emId);
              modMap.set(emId, em);
            } else if (emMason) {
              knownForeignModIds.add(emId);
            }
          }
        }

        const unlinkedFallbackLabel = t(
          "mason_unlinked_mod_group_title",
          "Unlinked {Mod}"
        );
        const matchCtx = {
          masonIds: candidateOwnerIds,
          masonNames: [masonName || ""].filter(Boolean),
          ownedModIds,
          ownedModCleanNames,
          knownForeignModIds,
          authorSelfIds: [masonProfileId || "", user?.id || ""].filter(Boolean),
        };

        for (const tk of ticketRows) {
          const match = matchMasonBugTicket(
            tk,
            matchCtx,
            unlinkedFallbackLabel
          );
          if (!match.matched) continue;

          if (match.isUnlinkedMod) {
            nextUnlinkedIds.add(match.resolvedModId);
          }

          const ownedObj = modMap.get(match.resolvedModId);
          const displayModName =
            ownedObj?.name ||
            externalModNames.get(match.resolvedModId) ||
            match.resolvedModName ||
            unlinkedFallbackLabel;

          const cleanTicket = {
            ...tk,
            author_id: undefined,
            target_mod_name: displayModName,
          };
          nextTicketsMap[String(tk.id)] = cleanTicket;

          const rigMatch = rigBySource.get(`support_ticket:${tk.id}`);
          const reproEnv =
            tk.metadata?.repro_envelope &&
            typeof tk.metadata.repro_envelope === "object"
              ? tk.metadata.repro_envelope
              : null;

          nextTicketItems.push({
            uid: `ticket:${tk.id}`,
            kind: "support_ticket",
            id: String(tk.id),
            modId: match.resolvedModId,
            modName: getCleanModBaseName(displayModName),
            modVersion:
              reproEnv?.target_mod?.version_label ||
              ownedObj?.latest_version ||
              "",
            gameVersion:
              reproEnv?.game_version ||
              tk.metadata?.attached_blueprint?.game_version ||
              "",
            signatureHash:
              tk.metadata?.signature_hash || `#${String(tk.id).slice(0, 8)}`,
            headline: String(
              tk.title || t("support_ticket", "Support Ticket")
            ),
            description: String(tk.description || ""),
            status: String(tk.status || "open"),
            occurrenceCount: 1,
            masonResolutionNote: rigMatch?.mason_resolution_note || "",
            fixedInVersion: rigMatch?.fixed_in_version || "",
            reproEnvelope: reproEnv,
            rawLogText: tk.metadata?.logs ? String(tk.metadata.logs) : null,
            rawLogSlimmed: false,
            isPinnedOnRig: Boolean(rigMatch?.is_pinned),
            isUrgent: Boolean(
              tk.metadata?.expedited_support ||
                tk.metadata?.urgent ||
                String(tk.status || "").toLowerCase() === "escalated"
            ),
            createdAt: tk.created_at || new Date().toISOString(),
            updatedAt:
              tk.updated_at || tk.created_at || new Date().toISOString(),
            rawRow: cleanTicket,
          });
        }
      }

      setUnlinkedModIds(nextUnlinkedIds);
      setRawTicketsById(nextTicketsMap);
      setTicketItems(nextTicketItems);
    } finally {
      setIsLoading(false);
    }
  }, [
    activeWorkspaceId,
    masonId,
    masonName,
    masonProfileId,
    refreshRigVault,
    t,
  ]);

  useEffect(() => {
    void fetchAllMasonReportsAndIssues();
  }, [fetchAllMasonReportsAndIssues]);

  useEffect(() => {
    const onRefresh = () => {
      void fetchAllMasonReportsAndIssues();
    };
    window.addEventListener("sanctuary-tickets-updated", onRefresh);
    window.addEventListener("sanctuary-compliance-updated", onRefresh);
    window.addEventListener("sanctuary-content-flagged", onRefresh);
    return () => {
      window.removeEventListener("sanctuary-tickets-updated", onRefresh);
      window.removeEventListener("sanctuary-compliance-updated", onRefresh);
      window.removeEventListener("sanctuary-content-flagged", onRefresh);
    };
  }, [fetchAllMasonReportsAndIssues]);

  const toRigCapsule = (
    item: UnifiedMasonTelemetryItem
  ): MasonRigTelemetryCapsule => ({
    capsule_id: `${item.kind === "support_ticket" ? "ticket" : "lab"}_${item.id}`,
    source_kind:
      item.kind === "support_ticket" ? "support_ticket" : "lab_report",
    source_id: item.id,
    signature_hash: item.signatureHash,
    mod_id: item.modId,
    mod_name: item.modName,
    mod_version: item.modVersion,
    game_version: item.gameVersion,
    exception_headline: item.headline,
    status: item.status,
    occurrence_count: item.occurrenceCount,
    mason_resolution_note: item.masonResolutionNote,
    fixed_in_version: item.fixedInVersion,
    repro_envelope: item.reproEnvelope,
    raw_log_text: item.rawLogText,
    raw_log_slimmed: item.rawLogSlimmed,
    is_pinned: item.isPinnedOnRig,
    byte_size: 0,
    created_at: item.createdAt,
    updated_at: item.updatedAt,
  });

  const handleSyncAllToRig = async () => {
    const allCapsules = [...labItems, ...ticketItems].map(toRigCapsule);
    const res = await syncCapsulesToMasonRigVault({
      workspaceId: activeWorkspaceId,
      capsules: allCapsules,
    });
    setRigCapsules(res.capsules);
    setRigStats(res.stats);

    if (res.stats.rules.slim_spoke_raw_after_rig_sync && masonMods.length > 0) {
      await runSpokeTelemetrySlimmingRpc(masonMods.map((m) => String(m.id)));
    }

    useStore
      .getState()
      .pushStatus(
        t(
          "mason_toast_synced_to_rig",
          "Synced Zero-PII telemetry capsules to your local rig vault."
        ),
        "success"
      );
  };

  const handleSlimSpokeBloat = async () => {
    if (masonMods.length === 0) return;
    const slimmed = await runSpokeTelemetrySlimmingRpc(
      masonMods.map((m) => String(m.id))
    );
    useStore
      .getState()
      .pushStatus(
        `${t(
          "mason_toast_slimmed_spoke",
          "Slimmed heavy raw logs on Spoke while preserving troubleshooting notes"
        )} (${slimmed})`,
        "success"
      );
    await fetchAllMasonReportsAndIssues();
  };

  const handleSaveRulesAndPurge = async (
    nextRules: MasonTelemetryPurgeRules,
    runPurgeNow: boolean
  ) => {
    const res = await updateMasonRigPurgeRules({
      workspaceId: activeWorkspaceId,
      rules: nextRules,
      runPurgeNow,
    });
    setRigCapsules(res.capsules);
    setRigStats(res.stats);
    useStore
      .getState()
      .pushStatus(
        runPurgeNow
          ? t(
              "mason_toast_ssd_purge_done",
              "Applied SSD purge rules — pinned capsules and troubleshooting notes preserved."
            )
          : t("alert_saved", "Saved successfully"),
        "success"
      );
  };

  const handleTogglePinRig = async (
    item: UnifiedMasonTelemetryItem,
    nextPinned: boolean
  ) => {
    const cap = toRigCapsule({ ...item, isPinnedOnRig: nextPinned });
    await syncCapsulesToMasonRigVault({
      workspaceId: activeWorkspaceId,
      capsules: [cap],
    });
    const res = await toggleMasonRigCapsulePin({
      workspaceId: activeWorkspaceId,
      capsuleId: cap.capsule_id,
      pinned: nextPinned,
    });
    setRigCapsules(res.capsules);
    setRigStats(res.stats);
    setLabItems((prev) =>
      prev.map((x) =>
        x.uid === item.uid ? { ...x, isPinnedOnRig: nextPinned } : x
      )
    );
    setTicketItems((prev) =>
      prev.map((x) =>
        x.uid === item.uid ? { ...x, isPinnedOnRig: nextPinned } : x
      )
    );
    if (activeLabItem?.uid === item.uid) {
      setActiveLabItem({ ...activeLabItem, isPinnedOnRig: nextPinned });
    }
  };

  const handleSaveTroubleshooting = async ({
    item,
    status,
    resolutionNote,
    fixedInVersion,
    slimRawLogOnSpoke,
  }: {
    item: UnifiedMasonTelemetryItem;
    status: "pending" | "investigating" | "resolved";
    resolutionNote: string;
    fixedInVersion: string;
    slimRawLogOnSpoke: boolean;
  }) => {
    const updatedItem: UnifiedMasonTelemetryItem = {
      ...item,
      status,
      masonResolutionNote: resolutionNote,
      fixedInVersion,
      rawLogSlimmed: Boolean(slimRawLogOnSpoke || item.rawLogSlimmed),
    };
    const rigRes = await syncCapsulesToMasonRigVault({
      workspaceId: activeWorkspaceId,
      capsules: [toRigCapsule(updatedItem)],
    });
    setRigCapsules(rigRes.capsules);
    setRigStats(rigRes.stats);

    if (item.kind === "lab_report" && item.rawRow?.id) {
      await saveMasonReportTroubleshooting({
        reportRow: item.rawRow,
        status,
        resolutionNote,
        fixedInVersion,
        slimRawLogOnSpoke,
      });
    }

    useStore
      .getState()
      .pushStatus(t("alert_saved", "Saved successfully"), "success");
    setActiveLabItem(updatedItem);
    await fetchAllMasonReportsAndIssues();
  };

  const handleTakeTicketAction = async (
    actionType:
      | "RESOLVED"
      | "CLOSED"
      | "REJECTED"
      | "ESCALATED"
      | "PENDING"
      | string,
    reason: string
  ) => {
    if (!selectedTicket) return;
    const newStatus = actionType.toLowerCase();
    const newMetadata = {
      ...(selectedTicket.metadata || {}),
      action_log: [
        ...(selectedTicket.metadata?.action_log || []),
        {
          action: actionType,
          reason,
          timestamp: new Date().toISOString(),
          architect: "Mason",
        },
      ],
    };

    const { error } = await supabase
      .from("sanctuary_tickets")
      .update({
        status: newStatus,
        metadata: newMetadata,
      })
      .eq("id", selectedTicket.id);

    if (!error) {
      setSelectedTicket(null);
      await fetchAllMasonReportsAndIssues();
    }
  };

  const handleOpenUnifiedItem = (item: UnifiedMasonTelemetryItem) => {
    if (item.kind === "support_ticket") {
      const tk = rawTicketsById[item.id] || item.rawRow;
      if (tk) setSelectedTicket(tk);
      return;
    }
    setActiveLabItem(item);
  };

  // Groundhog {Blueprint} + Groundhog Save Slot Repro Cloning (uses Missing {Mods} pipeline!)
  const handleLoadReporterGroundhogBlueprint = useCallback(
    async (
      item: UnifiedMasonTelemetryItem,
      extracted: ExtractedReporterBlueprint
    ) => {
      const state = useStore.getState();
      const modalState = useModalStore.getState();
      const prepared = prepareGroundhogReproBlueprintImport({
        extracted,
        reportId: item.signatureHash || item.id,
        modName: item.modName,
        localMods: state.modList || [],
        existingPlaySets: state.playSets || [],
        activeGameSchema: state.activeGameSchema,
        cloneCurrentSave: cloneCurrentSaveIntoGroundhog,
        blueprintPrefix: t("mason_groundhog_repro_prefix", "Groundhog Repro"),
      });

      if (prepared.missingMods.length > 0) {
        modalState.setPendingImportSet(prepared.readySet);
        modalState.setMissingImportMods(prepared.missingMods);
        state.pushStatus(
          t(
            "mason_toast_groundhog_missing_mods",
            "Groundhog save isolation armed — {0} missing {mods} queued for {Blueprint} hydration."
          ).replace("{0}", String(prepared.missingMods.length)),
          "warning"
        );
        return;
      }

      const updatedSets = [...(state.playSets || []), prepared.readySet];
      state.setPlaySets(updatedSets);

      if (isDesktop()) {
        try {
          await invoke("activate_blueprint_save_lock", {
            blueprintName: prepared.readySet.name,
            cloneCurrentIfEmpty: Boolean(
              prepared.readySet.cloneSavesOnFirstLock
            ),
            gameSchema: state.activeGameSchema,
          });
        } catch {
          // Best-effort Groundhog save slot pre-initialization; also enforced on equipPlaySet
        }
      }

      state.pushStatus(
        t(
          "mason_toast_groundhog_blueprint_cloned",
          "Cloned reporter {Blueprint} ({0}) with isolated Groundhog Save Slot."
        ).replace("{0}", prepared.readySet.name),
        "success"
      );
      setModTicketDrawer((prev) => ({ ...prev, open: false }));
      setSelectedTicket(null);
      state.setView("playsets");
    },
    [cloneCurrentSaveIntoGroundhog, t]
  );

  const matchesQuery = useCallback(
    (it: UnifiedMasonTelemetryItem) => {
      const q = searchQuery.trim().toLowerCase();
      if (!q) return true;
      return (
        it.headline.toLowerCase().includes(q) ||
        it.modName.toLowerCase().includes(q) ||
        it.modVersion.toLowerCase().includes(q) ||
        it.gameVersion.toLowerCase().includes(q) ||
        it.signatureHash.toLowerCase().includes(q) ||
        it.masonResolutionNote.toLowerCase().includes(q) ||
        it.description.toLowerCase().includes(q)
      );
    },
    [searchQuery]
  );

  const allReportItems = useMemo(
    () =>
      sortReportsNewestToOldest(
        [...ticketItems, ...labItems].filter(matchesQuery)
      ),
    [ticketItems, labItems, matchesQuery]
  );

  const extractedBlueprintByUid = useMemo(() => {
    const map = new Map<string, ExtractedReporterBlueprint>();
    for (const it of [...ticketItems, ...labItems]) {
      const rawTk =
        it.kind === "support_ticket" ? rawTicketsById[it.id] || it.rawRow : null;
      const extracted = extractReporterBlueprintFromReport(it, rawTk);
      if (extracted) {
        map.set(it.uid, extracted);
      }
    }
    return map;
  }, [ticketItems, labItems, rawTicketsById]);

  // Group Bug Reports by {Mod} (sorted Newest -> Oldest inside each group!)
  const modGroups = useMemo<MasonModReportGroup[]>(() => {
    const modMetaById = new Map<string, any>();
    for (const m of masonMods) {
      modMetaById.set(String(m.id), m);
    }

    const groupsMap = new Map<string, MasonModReportGroup>();

    for (const it of allReportItems) {
      let grp = groupsMap.get(it.modId);
      if (!grp) {
        const meta = modMetaById.get(it.modId);
        grp = {
          modId: it.modId,
          modName: meta ? getCleanModBaseName(meta.name) : it.modName,
          latestVersion: String(meta?.latest_version || it.modVersion || "1.0"),
          category: meta?.category || undefined,
          isUnlinkedMod: unlinkedModIds.has(it.modId) || !meta,
          items: [],
          newPendingItems: [],
          resolvedItems: [],
          closedItems: [],
          blueprintCount: 0,
          urgentCount: 0,
          latestTimestamp: "",
          latestNewPendingTimestamp: "",
          latestResolvedTimestamp: "",
          latestClosedTimestamp: "",
        };
        groupsMap.set(it.modId, grp);
      }

      grp.items.push(it);
      const ts = it.createdAt || it.updatedAt || "";
      if (!grp.latestTimestamp || ts > grp.latestTimestamp) {
        grp.latestTimestamp = ts;
      }
      if (extractedBlueprintByUid.has(it.uid)) {
        grp.blueprintCount += 1;
      }
      if (it.isUrgent) {
        grp.urgentCount += 1;
      }

      const bucket = classifyMasonReportBucket(it.status);
      if (bucket === "new_pending") {
        grp.newPendingItems.push(it);
        if (!grp.latestNewPendingTimestamp || ts > grp.latestNewPendingTimestamp) {
          grp.latestNewPendingTimestamp = ts;
        }
      } else if (bucket === "resolved") {
        grp.resolvedItems.push(it);
        if (!grp.latestResolvedTimestamp || ts > grp.latestResolvedTimestamp) {
          grp.latestResolvedTimestamp = ts;
        }
      } else {
        grp.closedItems.push(it);
        if (!grp.latestClosedTimestamp || ts > grp.latestClosedTimestamp) {
          grp.latestClosedTimestamp = ts;
        }
      }
    }

    for (const grp of groupsMap.values()) {
      grp.items = sortReportsNewestToOldest(grp.items);
      grp.newPendingItems = sortReportsNewestToOldest(grp.newPendingItems);
      grp.resolvedItems = sortReportsNewestToOldest(grp.resolvedItems);
      grp.closedItems = sortReportsNewestToOldest(grp.closedItems);
    }

    return Array.from(groupsMap.values()).sort((a, b) => {
      const ta = Date.parse(a.latestTimestamp) || 0;
      const tb = Date.parse(b.latestTimestamp) || 0;
      return tb - ta;
    });
  }, [allReportItems, masonMods, unlinkedModIds, extractedBlueprintByUid]);

  const newPendingModGroups = useMemo(
    () =>
      modGroups
        .filter((g) => g.newPendingItems.length > 0)
        .sort(
          (a, b) =>
            (Date.parse(b.latestNewPendingTimestamp) || 0) -
            (Date.parse(a.latestNewPendingTimestamp) || 0)
        ),
    [modGroups]
  );

  const resolvedModGroups = useMemo(
    () =>
      modGroups
        .filter((g) => g.resolvedItems.length > 0)
        .sort(
          (a, b) =>
            (Date.parse(b.latestResolvedTimestamp) || 0) -
            (Date.parse(a.latestResolvedTimestamp) || 0)
        ),
    [modGroups]
  );

  const closedModGroups = useMemo(
    () =>
      modGroups
        .filter((g) => g.closedItems.length > 0)
        .sort(
          (a, b) =>
            (Date.parse(b.latestClosedTimestamp) || 0) -
            (Date.parse(a.latestClosedTimestamp) || 0)
        ),
    [modGroups]
  );

  const totalNewPendingBugReports = useMemo(
    () =>
      allReportItems.filter(
        (it) => classifyMasonReportBucket(it.status) === "new_pending"
      ).length,
    [allReportItems]
  );
  const totalResolvedBugReports = useMemo(
    () =>
      allReportItems.filter(
        (it) => classifyMasonReportBucket(it.status) === "resolved"
      ).length,
    [allReportItems]
  );
  const totalClosedBugReports = useMemo(
    () =>
      allReportItems.filter(
        (it) => classifyMasonReportBucket(it.status) === "closed"
      ).length,
    [allReportItems]
  );

  // Unified Issues (DMCA Notices & Flagged {Mods}) partitioned into New / Pending, Resolved, Closed
  const unifiedIssues = useMemo<UnifiedComplianceIssueEntry[]>(() => {
    const q = searchQuery.trim().toLowerCase();
    const list: UnifiedComplianceIssueEntry[] = [];

    for (const notice of dmcaNotices) {
      const isActive = isMasonDmcaNoticeActive(notice);
      const bucket = classifyMasonDmcaBucket(notice.relay_status, isActive);
      const primaryTitle =
        notice.resolved_targets?.[0]?.title ||
        notice.work_description ||
        `DMCA #${String(notice.id).slice(0, 8)}`;
      const blob = `${notice.id} ${primaryTitle} ${notice.work_description || ""} ${notice.claimant_organization || ""}`.toLowerCase();
      if (q && !blob.includes(q)) continue;
      list.push({
        kind: "dmca",
        uid: `dmca:${notice.id}`,
        bucket,
        timestamp: notice.updated_at || notice.created_at || "",
        title: primaryTitle,
        searchBlob: blob,
        notice,
      });
    }

    for (const flag of complianceFlags) {
      const isActive = isMasonComplianceFlagActive(flag);
      const bucket = classifyMasonComplianceFlagBucket(flag, isActive);
      const blob = `${flag.mod_id} ${flag.mod_name} ${flag.status_reason || ""} ${flag.spoke_name || ""}`.toLowerCase();
      if (q && !blob.includes(q)) continue;
      list.push({
        kind: "compliance_flag",
        uid: `flag:${flag.mod_id}`,
        bucket,
        timestamp: flag.updated_at || "",
        title: flag.mod_name,
        searchBlob: blob,
        flag,
      });
    }

    return list.sort(
      (a, b) => (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0)
    );
  }, [dmcaNotices, complianceFlags, searchQuery]);

  const newPendingIssues = useMemo(
    () => unifiedIssues.filter((i) => i.bucket === "new_pending"),
    [unifiedIssues]
  );
  const resolvedIssues = useMemo(
    () => unifiedIssues.filter((i) => i.bucket === "resolved"),
    [unifiedIssues]
  );
  const closedIssues = useMemo(
    () => unifiedIssues.filter((i) => i.bucket === "closed"),
    [unifiedIssues]
  );

  const openActionableCount =
    totalNewPendingBugReports + newPendingIssues.length;
  const hasDangerAttention =
    newPendingIssues.length > 0 ||
    allReportItems.some(
      (it) =>
        classifyMasonReportBucket(it.status) === "new_pending" &&
        (it.isUrgent || it.kind === "lab_report")
    );

  const openModTicketDrawer = (
    modId: string | null,
    bucketFilter: "all" | MasonReportBucket = "all",
    titleOverride?: string,
    subtitleOverride?: string
  ) => {
    setDrawerSearch("");
    setModTicketDrawer({
      open: true,
      modId,
      titleOverride,
      subtitleOverride,
      bucketFilter,
    });
  };

  const renderDualAnchorFooter = (
    btn1: { icon: string; label: string; onClick: () => void },
    btn2: { icon: string; label: string; onClick: () => void }
  ) => (
    <div
      className="grid grid-cols-2 gap-2 w-full"
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        onClick={btn1.onClick}
        className="h-8 px-2.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_26%,transparent)] bg-[color-mix(in_srgb,var(--text)_4%,transparent)] hover:bg-[color-mix(in_srgb,var(--text)_8%,transparent)] text-[10px] font-black uppercase tracking-wider text-[var(--text)] flex items-center justify-center gap-1.5 min-w-0 cursor-pointer transition-all"
      >
        <span className="material-symbols-outlined !text-[14px] text-[var(--accent)] shrink-0">
          {btn1.icon}
        </span>
        <span className="truncate">{btn1.label}</span>
      </button>
      <button
        type="button"
        onClick={btn2.onClick}
        className="h-8 px-2.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_28%,transparent)] bg-[color-mix(in_srgb,var(--text)_3%,transparent)] hover:bg-[color-mix(in_srgb,var(--text)_8%,transparent)] text-[10px] font-black uppercase tracking-wider text-[var(--subtext)] hover:text-[var(--text)] flex items-center justify-center gap-1.5 min-w-0 cursor-pointer transition-all"
      >
        <span className="material-symbols-outlined !text-[14px] shrink-0">
          {btn2.icon}
        </span>
        <span className="truncate">{btn2.label}</span>
      </button>
    </div>
  );

  const renderIssueCard = (entry: UnifiedComplianceIssueEntry) => {
    if (entry.kind === "dmca") {
      return (
        <MasonDmcaClaimCard
          key={entry.uid}
          notice={entry.notice}
          onSelect={setSelectedDmcaNotice}
        />
      );
    }
    return (
      <MasonComplianceFlagCard
        key={entry.uid}
        item={entry.flag}
        onSelect={setSelectedComplianceFlag}
      />
    );
  };

  const renderModReportGroupCard = (
    grp: MasonModReportGroup,
    laneBucket: "all" | MasonReportBucket = "all"
  ) => {
    const laneCount =
      laneBucket === "new_pending"
        ? grp.newPendingItems.length
        : laneBucket === "resolved"
          ? grp.resolvedItems.length
          : laneBucket === "closed"
            ? grp.closedItems.length
            : grp.items.length;

    const latestPreviewItem =
      (laneBucket === "new_pending"
        ? grp.newPendingItems[0]
        : laneBucket === "resolved"
          ? grp.resolvedItems[0]
          : laneBucket === "closed"
            ? grp.closedItems[0]
            : grp.items[0]) || grp.items[0];

    const statusBadgeTone =
      laneBucket === "resolved"
        ? {
            color: "text-[var(--success)]",
            icon: t("icon_check_circle", "check_circle"),
            label: `${grp.resolvedItems.length} ${t(
              "mason_lane_resolved",
              "Resolved"
            )}`,
          }
        : laneBucket === "closed"
          ? {
              color: "text-[var(--subtext)]",
              icon: t("icon_done_all", "done_all"),
              label: `${grp.closedItems.length} ${t(
                "mason_lane_closed",
                "Closed"
              )}`,
            }
          : grp.newPendingItems.length > 0
            ? {
                color:
                  grp.urgentCount > 0
                    ? "text-[var(--danger)]"
                    : "text-[var(--warning)]",
                icon: t("icon_bug_report", "bug_report"),
                label: `${grp.newPendingItems.length} ${t(
                  "mason_lane_new_pending",
                  "New / Pending"
                )}`,
              }
            : {
                color: "text-[var(--success)]",
                icon: t("icon_check_circle", "check_circle"),
                label: `${grp.items.length} ${t("stat_bugs", "Reports")}`,
              };

    const reportsWord =
      grp.items.length === 1
        ? t("report_singular", "Report")
        : t("stat_bugs", "Reports");

    return (
      <UniversalCard
        key={`mod_bug_grp_${laneBucket}_${grp.modId}`}
        layout="vertical-compact"
        className="h-full"
        isGhosted={laneBucket === "closed"}
        onClick={() => openModTicketDrawer(grp.modId, laneBucket)}
        onContextMenu={(e) => {
          const menu: SanctuaryContextMenuItem[] = [
            {
              label: `${t("mason_open_ticket_drawer", "Open Ticket Drawer")} (${grp.items.length})`,
              icon: t("icon_confirmation_number", "confirmation_number"),
              onClick: () => openModTicketDrawer(grp.modId, "all"),
            },
          ];
          if (onEditMetadata && !grp.isUnlinkedMod) {
            menu.push({
              label: t("ui_edit_metadata", "Edit Metadata"),
              icon: t("icon_edit", "edit"),
              onClick: () => onEditMetadata(grp.modId),
            });
          }
          openSanctuaryContextMenu(e, menu);
        }}
        customIcon={
          <DynamicArtifactPreviewBanner
            data={{
              displayName: grp.modName,
              name: grp.modName,
              category:
                grp.category ||
                (grp.isUnlinkedMod
                  ? t("mason_unlinked_mod_group_title", "Unlinked {Mod}")
                  : t("stat_bugs", "Reports")),
              version: grp.latestVersion,
              subfolder: latestPreviewItem?.headline || grp.modName,
              author: masonName || t("term_mason", "{Mason}"),
            }}
            icon={
              grp.isUnlinkedMod
                ? t("icon_link_off", "link_off")
                : t("icon_bug_report", "bug_report")
            }
            compact={true}
            heightClass="h-full"
          />
        }
        imageOverlay={
          <div className="flex items-center gap-1.5 flex-nowrap max-w-full overflow-hidden">
            <span className={VAULT_CHIP_CLASS}>
              <span
                className={`material-symbols-outlined !text-[12px] shrink-0 ${statusBadgeTone.color}`}
              >
                {statusBadgeTone.icon}
              </span>
              <span className="truncate">{statusBadgeTone.label}</span>
            </span>
          </div>
        }
        title={grp.modName}
        subtitle={[
          `${grp.items.length} ${reportsWord}`,
          ...(grp.blueprintCount > 0
            ? [
                `${grp.blueprintCount} ${
                  grp.blueprintCount === 1
                    ? t("term_blueprint", "{Blueprint}")
                    : t("term_blueprints", "{Blueprints}")
                }`,
              ]
            : []),
          ...(latestPreviewItem?.headline ? [latestPreviewItem.headline] : []),
        ].join(" • ")}
        footer={
          <div className="flex items-center justify-between gap-2 w-full">
            <span className="text-[10px] font-bold text-[var(--subtext)] opacity-80 truncate">
              {grp.latestTimestamp
                ? new Date(grp.latestTimestamp).toLocaleDateString()
                : t("no_recent_telemetry", "No Recent Telemetry")}
            </span>
            <span className="text-[10px] font-black uppercase tracking-wider text-[var(--subtext)] group-hover/card:text-[var(--accent)] transition-colors flex items-center gap-1 shrink-0 ml-auto">
              <span>{`${t("mason_open_tickets_short", "Tickets")} (${laneCount})`}</span>
              <span className="material-symbols-outlined !text-[14px]">
                {t("icon_arrow_forward", "arrow_forward")}
              </span>
            </span>
          </div>
        }
      />
    );
  };

  // Active drawer group & Newest -> Oldest filtered list
  const activeDrawerGroup = useMemo(() => {
    if (!modTicketDrawer.modId) return null;
    return modGroups.find((g) => g.modId === modTicketDrawer.modId) || null;
  }, [modGroups, modTicketDrawer.modId]);

  const drawerSourceItems = useMemo(() => {
    const raw = activeDrawerGroup ? activeDrawerGroup.items : allReportItems;
    return sortReportsNewestToOldest(raw);
  }, [activeDrawerGroup, allReportItems]);

  const drawerBucketCounts = useMemo(() => {
    let newPending = 0;
    let resolved = 0;
    let closed = 0;
    for (const it of drawerSourceItems) {
      const b = classifyMasonReportBucket(it.status);
      if (b === "new_pending") newPending += 1;
      else if (b === "resolved") resolved += 1;
      else closed += 1;
    }
    return {
      all: drawerSourceItems.length,
      new_pending: newPending,
      resolved,
      closed,
    };
  }, [drawerSourceItems]);

  const filteredDrawerTickets = useMemo(() => {
    const q = drawerSearch.trim().toLowerCase();
    return drawerSourceItems.filter((it) => {
      if (modTicketDrawer.bucketFilter !== "all") {
        if (
          classifyMasonReportBucket(it.status) !== modTicketDrawer.bucketFilter
        ) {
          return false;
        }
      }
      if (!q) return true;
      return (
        it.headline.toLowerCase().includes(q) ||
        it.description.toLowerCase().includes(q) ||
        it.modName.toLowerCase().includes(q) ||
        it.signatureHash.toLowerCase().includes(q) ||
        it.gameVersion.toLowerCase().includes(q)
      );
    });
  }, [drawerSourceItems, modTicketDrawer.bucketFilter, drawerSearch]);

  const renderDrawerTicketCard = (item: UnifiedMasonTelemetryItem) => {
    const bucket = classifyMasonReportBucket(item.status);
    const extractedBp = extractedBlueprintByUid.get(item.uid) || null;

    const statusMeta =
      bucket === "resolved"
        ? {
            color: "text-[var(--success)]",
            icon: t("icon_check_circle", "check_circle"),
            label: t("mason_lane_resolved", "Resolved"),
          }
        : bucket === "closed"
          ? {
              color: "text-[var(--subtext)]",
              icon: t("icon_done_all", "done_all"),
              label: t("mason_lane_closed", "Closed"),
            }
          : {
              color: item.isUrgent
                ? "text-[var(--danger)]"
                : "text-[var(--warning)]",
              icon:
                item.kind === "support_ticket"
                  ? t("icon_confirmation_number", "confirmation_number")
                  : t("icon_science", "science"),
              label: t("mason_lane_new_pending", "New / Pending"),
            };

    return (
      <UniversalCard
        key={`drawer_item_${item.uid}`}
        layout="vertical-compact"
        className="h-full"
        isGhosted={bucket === "closed"}
        icon={
          item.kind === "support_ticket"
            ? t("icon_bug_report", "bug_report")
            : t("icon_terminal", "terminal")
        }
        title={item.headline}
        subtitle={[
          item.signatureHash,
          new Date(item.createdAt || item.updatedAt).toLocaleString(),
          ...(extractedBp
            ? [`${extractedBp.entries.length} ${t("term_mods", "{Mods}")}`]
            : []),
        ]
          .filter(Boolean)
          .join(" • ")}
        onClick={() => handleOpenUnifiedItem(item)}
        imageOverlay={
          <div className="flex items-center gap-1.5 flex-nowrap max-w-full overflow-hidden">
            <span className={VAULT_CHIP_CLASS}>
              <span
                className={`material-symbols-outlined !text-[12px] shrink-0 ${statusMeta.color}`}
              >
                {statusMeta.icon}
              </span>
              <span className="truncate">{statusMeta.label}</span>
            </span>
          </div>
        }
        footer={
          <div
            className="flex flex-wrap items-center justify-between gap-1.5 w-full"
            onClick={(e) => e.stopPropagation()}
          >
            {extractedBp ? (
              <div className="flex items-center gap-1.5 min-w-0">
                <button
                  type="button"
                  onClick={() =>
                    void handleLoadReporterGroundhogBlueprint(item, extractedBp)
                  }
                  className="h-7 px-2.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_26%,transparent)] bg-[color-mix(in_srgb,var(--text)_4%,transparent)] hover:bg-[color-mix(in_srgb,var(--text)_8%,transparent)] text-[10px] font-black uppercase tracking-wider text-[var(--text)] inline-flex items-center gap-1.5 cursor-pointer transition-all"
                >
                  <span className="material-symbols-outlined !text-[13px] text-[var(--subtext)]">
                    {t("icon_layers", "layers")}
                  </span>
                  <span>
                    {t(
                      "mason_btn_load_groundhog_blueprint",
                      "Load Groundhog {Blueprint}"
                    )}
                  </span>
                </button>

                {item.reproEnvelope && (
                  <button
                    type="button"
                    onClick={() => {
                      setModTicketDrawer((prev) => ({ ...prev, open: false }));
                      dispatchStageMasonReproInLab({
                        modId: item.modId,
                        modName: item.modName,
                        dnaHash: item.reproEnvelope?.target_mod?.dna_hash,
                        reproEnvelope: item.reproEnvelope,
                      });
                    }}
                    className="w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_26%,transparent)] text-[var(--subtext)] hover:text-[var(--text)] flex items-center justify-center cursor-pointer transition-all relative"
                  >
                    <span className="material-symbols-outlined !text-[14px]">
                      {t("icon_science", "science")}
                    </span>
                    <HoverTooltip
                      title={t(
                        "mason_btn_replicate_in_lab",
                        "Replicate in {Lab} Sandbox"
                      )}
                    />
                  </button>
                )}
              </div>
            ) : (
              <span className="text-[10px] font-bold text-[var(--subtext)] opacity-75 truncate">
                {item.gameVersion ||
                  t("mason_no_blueprint_attached", "No {Blueprint} Attached")}
              </span>
            )}

            <button
              type="button"
              onClick={() => handleOpenUnifiedItem(item)}
              className="ml-auto text-[10px] font-black uppercase tracking-wider text-[var(--subtext)] hover:text-[var(--accent)] inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              <span>{t("open", "Open")}</span>
              <span className="material-symbols-outlined !text-[14px]">
                {t("icon_arrow_forward", "arrow_forward")}
              </span>
            </button>
          </div>
        }
      >
        {(item.masonResolutionNote || item.description) && (
          <p className="text-xs text-[var(--subtext)] opacity-85 line-clamp-2 leading-relaxed m-0">
            {item.masonResolutionNote || item.description}
          </p>
        )}
      </UniversalCard>
    );
  };

  // =========================================================================
  // TAB 1: OVERVIEW (Row 1: Recent Bug Reports | Row 2: Recent Issues)
  // =========================================================================
  const renderOverviewTab = () => {
    const quickActions: HubOverviewQuickAction[] = [
      {
        id: "qa-bug-reports",
        icon: t("icon_bug_report", "bug_report"),
        title: t("mason_tab_bug_reports", "Bug Reports"),
        subtitle: `${totalNewPendingBugReports} ${t(
          "mason_lane_new_pending",
          "New / Pending"
        )} • ${modGroups.length} ${t("term_mods", "{Mods}")}`,
        onClick: () => setActiveTab("bug_reports"),
        isAlert: totalNewPendingBugReports > 0,
        iconColorClass:
          totalNewPendingBugReports > 0
            ? "text-[var(--warning)]"
            : "text-[var(--success)]",
      },
      {
        id: "qa-issues",
        icon: t("icon_gavel", "gavel"),
        title: t("mason_tab_issues", "Issues"),
        subtitle: `${newPendingIssues.length} ${t(
          "mason_lane_new_pending",
          "New / Pending"
        )} • ${t("mason_issues_dmca_flagged_short", "DMCA & Flagged {Mods}")}`,
        onClick: () => setActiveTab("issues"),
        isAlert: newPendingIssues.length > 0,
        iconColorClass:
          newPendingIssues.length > 0
            ? "text-[var(--danger)]"
            : "text-[var(--success)]",
      },
      {
        id: "qa-sync-rig",
        icon: t("icon_download", "download"),
        title: t("mason_btn_sync_to_rig", "Sync Reports to Rig"),
        subtitle: `${rigStats.capsule_count} ${t(
          "mason_stat_vaulted_capsules",
          "Vaulted"
        )} • ${formatMbShort(rigStats.total_bytes)} / ${
          rigStats.rules.max_storage_mb
        } MB`,
        onClick: () => {
          void handleSyncAllToRig();
        },
        iconColorClass: "text-[var(--accent)]",
      },
      {
        id: "qa-ssd-rules",
        icon: t("icon_hard_drive", "hard_drive"),
        title: t("mason_qa_ssd_purge_title", "SSD Vault & Purge Rules"),
        subtitle: `${rigStats.pinned_count} ${t("pinned", "Pinned")} • ${
          rigStats.rules.auto_purge_resolved_days
        }d ${t("ticket_status_resolved", "Resolved")} TTL`,
        onClick: () => setIsSsdVaultModalOpen(true),
        iconColorClass: "text-[var(--success)]",
      },
    ];

    return (
      <HubOverviewLanding
        needsAttention={[]}
        quickActions={quickActions}
      >
        {/* ROW 1: RECENT BUG REPORTS (Grouped by {Mod}) */}
        <HubOverviewSection
          title={t("mason_recent_bug_reports_title", "Recent Bug Reports")}
          subtitle={t(
            "mason_recent_bug_reports_sub",
            "Tickets grouped by {Mod} — open any {Mod} card for the full newest-to-oldest ticket drawer and 1-click Groundhog {Blueprint} cloning"
          )}
          icon={t("icon_bug_report", "bug_report")}
          iconColorClass={
            totalNewPendingBugReports > 0
              ? "text-[var(--warning)]"
              : "text-[var(--success)]"
          }
          onJump={() => setActiveTab("bug_reports")}
          jumpTooltip={t("mason_tab_bug_reports", "Bug Reports")}
        >
          <LiquidGlassAlertCard
            isAlertCard={true}
            tintedBorder={true}
            icon={t("icon_bug_report", "bug_report")}
            accentVar={
              totalNewPendingBugReports > 0
                ? "var(--warning)"
                : "var(--success)"
            }
            iconColorClass={
              totalNewPendingBugReports > 0
                ? "text-[var(--warning)]"
                : "text-[var(--success)]"
            }
            badgeIcon={t("icon_deployed_code", "deployed_code")}
            badgeLabel={`${totalNewPendingBugReports} ${t(
              "mason_lane_new_pending",
              "New / Pending"
            )}`}
            overline={t("mason_tab_bug_reports", "Bug Reports")}
            title={t(
              "mason_anchor_bug_reports_by_mod_title",
              "Support & Repro by {Mod}"
            )}
            description={t(
              "mason_anchor_bug_reports_by_mod_desc",
              "Inspect {Citizen} bug tickets grouped per {Mod}, clone attached {Blueprints} with Missing {Mod} hydration, and isolate saves in Groundhog slots."
            )}
            onClick={() => setActiveTab("bug_reports")}
            footer={renderDualAnchorFooter(
              {
                icon: t("icon_confirmation_number", "confirmation_number"),
                label: `${t("all", "All")} (${allReportItems.length})`,
                onClick: () =>
                  openModTicketDrawer(
                    null,
                    "all",
                    t("mason_tab_bug_reports", "Bug Reports"),
                    `${allReportItems.length} ${t("stat_bugs", "Reports")}`
                  ),
              },
              {
                icon: t("icon_open_in_new", "open_in_new"),
                label: `${t("view_all", "View All")} (${modGroups.length})`,
                onClick: () => setActiveTab("bug_reports"),
              }
            )}
          />
          {modGroups
            .slice(0, 2)
            .map((grp) => renderModReportGroupCard(grp, "all"))}
        </HubOverviewSection>

        {/* ROW 2: RECENT ISSUES (DMCA / Flagged {Mods}) */}
        <HubOverviewSection
          title={t("mason_recent_issues_title", "Recent Issues")}
          subtitle={t(
            "mason_recent_issues_sub",
            "DMCA notices, FCL compliance flags, counter-notices, and oversight review status"
          )}
          icon={t("icon_gavel", "gavel")}
          iconColorClass={
            newPendingIssues.length > 0
              ? "text-[var(--danger)]"
              : "text-[var(--success)]"
          }
          onJump={() => setActiveTab("issues")}
          jumpTooltip={t("mason_tab_issues", "Issues")}
        >
          <LiquidGlassAlertCard
            isAlertCard={true}
            tintedBorder={true}
            icon={t("icon_gavel", "gavel")}
            accentVar={
              newPendingIssues.length > 0 ? "var(--danger)" : "var(--success)"
            }
            iconColorClass={
              newPendingIssues.length > 0
                ? "text-[var(--danger)]"
                : "text-[var(--success)]"
            }
            badgeIcon={t("icon_shield", "shield")}
            badgeLabel={`${newPendingIssues.length} ${t(
              "mason_lane_new_pending",
              "New / Pending"
            )}`}
            overline={t("mason_tab_issues", "Issues")}
            title={t(
              "mason_anchor_compliance_issues_title",
              "DMCA & Flagged {Mods}"
            )}
            description={t(
              "mason_anchor_compliance_issues_desc",
              "Review statutory DMCA notices, file FCL classification appeals, and track cleared or closed compliance records."
            )}
            onClick={() => setActiveTab("issues")}
            footer={renderDualAnchorFooter(
              {
                icon: t("icon_shield", "shield"),
                label: `${t("mason_lane_new_pending", "New / Pending")} (${newPendingIssues.length})`,
                onClick: () => {
                  setIssuesDrawerSearch("");
                  setIssuesDrawer({
                    open: true,
                    bucket: "new_pending",
                    title: `${t("mason_tab_issues", "Issues")} — ${t(
                      "mason_lane_new_pending",
                      "New / Pending"
                    )}`,
                  });
                },
              },
              {
                icon: t("icon_open_in_new", "open_in_new"),
                label: `${t("view_all", "View All")} (${unifiedIssues.length})`,
                onClick: () => setActiveTab("issues"),
              }
            )}
          />
          {unifiedIssues.slice(0, 2).map(renderIssueCard)}
        </HubOverviewSection>
      </HubOverviewLanding>
    );
  };

  // =========================================================================
  // TAB 2: BUG REPORTS (New / Pending | Resolved | Closed — Grouped by {Mod})
  // =========================================================================
  const renderBugReportsTab = () => (
    <div className="flex flex-col gap-10 w-full animate-in fade-in slide-in-from-bottom-4 duration-500">
      {/* ROW 1: NEW / PENDING */}
      <div className="flex flex-col gap-4 w-full">
        <CommandScreenSectionHeading
          title={t("mason_lane_new_pending", "New / Pending")}
          subtitle={t(
            "mason_bug_lane_new_pending_sub",
            "Active bug tickets and crash reports grouped by {Mod} — click any {Mod} to open its newest-to-oldest ticket drawer"
          )}
          icon={t("icon_bug_report", "bug_report")}
          iconColorClass={
            newPendingModGroups.length > 0
              ? "text-[var(--warning)]"
              : "text-[var(--success)]"
          }
          onJump={() =>
            openModTicketDrawer(
              null,
              "new_pending",
              `${t("mason_tab_bug_reports", "Bug Reports")} — ${t(
                "mason_lane_new_pending",
                "New / Pending"
              )}`,
              `${totalNewPendingBugReports} ${t("stat_bugs", "Reports")}`
            )
          }
        />
        <div className="sa-card-grid">
          <LiquidGlassAlertCard
            isAlertCard={true}
            tintedBorder={true}
            icon={t("icon_bug_report", "bug_report")}
            accentVar={
              totalNewPendingBugReports > 0
                ? "var(--warning)"
                : "var(--success)"
            }
            iconColorClass={
              totalNewPendingBugReports > 0
                ? "text-[var(--warning)]"
                : "text-[var(--success)]"
            }
            badgeIcon={t("icon_deployed_code", "deployed_code")}
            badgeLabel={`${totalNewPendingBugReports} ${t(
              "mason_lane_new_pending",
              "New / Pending"
            )}`}
            overline={t("mason_tab_bug_reports", "Bug Reports")}
            title={t(
              "mason_bug_anchor_new_pending_title",
              "Active {Mod} Triage & Groundhog Repro"
            )}
            description={t(
              "mason_bug_anchor_new_pending_desc",
              "Click any {Mod} card to view its tickets newest-to-oldest, reply directly, or load the reporter's {Blueprint} into an isolated Groundhog Save Slot."
            )}
            onClick={() =>
              openModTicketDrawer(
                null,
                "new_pending",
                `${t("mason_tab_bug_reports", "Bug Reports")} — ${t(
                  "mason_lane_new_pending",
                  "New / Pending"
                )}`,
                `${totalNewPendingBugReports} ${t("stat_bugs", "Reports")}`
              )
            }
            footer={renderDualAnchorFooter(
              {
                icon: t("icon_download", "download"),
                label: t("mason_btn_sync_rig_short", "Sync to Rig"),
                onClick: () => {
                  void handleSyncAllToRig();
                },
              },
              {
                icon: t("icon_open_in_new", "open_in_new"),
                label: `${t("view_all", "View All")} (${totalNewPendingBugReports})`,
                onClick: () =>
                  openModTicketDrawer(
                    null,
                    "new_pending",
                    `${t("mason_tab_bug_reports", "Bug Reports")} — ${t(
                      "mason_lane_new_pending",
                      "New / Pending"
                    )}`,
                    `${totalNewPendingBugReports} ${t("stat_bugs", "Reports")}`
                  ),
              }
            )}
          />
          {newPendingModGroups
            .slice(0, 7)
            .map((grp) => renderModReportGroupCard(grp, "new_pending"))}
        </div>
      </div>

      {/* ROW 2: RESOLVED */}
      <div className="flex flex-col gap-4 w-full">
        <CommandScreenSectionHeading
          title={t("mason_lane_resolved", "Resolved")}
          subtitle={t(
            "mason_bug_lane_resolved_sub",
            "Patched and verified {Mod} fixes preserved with root-cause troubleshooting notes"
          )}
          icon={t("icon_check_circle", "check_circle")}
          iconColorClass="text-[var(--success)]"
          onJump={() =>
            openModTicketDrawer(
              null,
              "resolved",
              `${t("mason_tab_bug_reports", "Bug Reports")} — ${t(
                "mason_lane_resolved",
                "Resolved"
              )}`,
              `${totalResolvedBugReports} ${t("mason_lane_resolved", "Resolved")}`
            )
          }
        />
        <div className="sa-card-grid">
          <LiquidGlassAlertCard
            isAlertCard={true}
            tintedBorder={true}
            icon={t("icon_check_circle", "check_circle")}
            accentVar="var(--success)"
            iconColorClass="text-[var(--success)]"
            badgeIcon={t("icon_menu_book", "menu_book")}
            badgeLabel={`${totalResolvedBugReports} ${t(
              "mason_lane_resolved",
              "Resolved"
            )}`}
            overline={t("mason_tab_bug_reports", "Bug Reports")}
            title={t(
              "mason_lab_resolved_lane_title",
              "Resolved & Documented Fixes"
            )}
            description={t(
              "mason_lab_resolved_lead_desc",
              "Search your past root-cause notes and workaround solutions across previous {mod} and game versions."
            )}
            onClick={() =>
              openModTicketDrawer(
                null,
                "resolved",
                `${t("mason_tab_bug_reports", "Bug Reports")} — ${t(
                  "mason_lane_resolved",
                  "Resolved"
                )}`,
                `${totalResolvedBugReports} ${t("mason_lane_resolved", "Resolved")}`
              )
            }
            footer={renderDualAnchorFooter(
              {
                icon: t("icon_cleaning_services", "cleaning_services"),
                label: t("mason_btn_slim_logs_short", "Slim Spoke Logs"),
                onClick: () => {
                  void handleSlimSpokeBloat();
                },
              },
              {
                icon: t("icon_open_in_new", "open_in_new"),
                label: `${t("view_all", "View All")} (${totalResolvedBugReports})`,
                onClick: () =>
                  openModTicketDrawer(
                    null,
                    "resolved",
                    `${t("mason_tab_bug_reports", "Bug Reports")} — ${t(
                      "mason_lane_resolved",
                      "Resolved"
                    )}`,
                    `${totalResolvedBugReports} ${t("mason_lane_resolved", "Resolved")}`
                  ),
              }
            )}
          />
          {resolvedModGroups
            .slice(0, 7)
            .map((grp) => renderModReportGroupCard(grp, "resolved"))}
        </div>
      </div>

      {/* ROW 3: CLOSED */}
      <div className="flex flex-col gap-4 w-full">
        <CommandScreenSectionHeading
          title={t("mason_lane_closed", "Closed")}
          subtitle={t(
            "mason_bug_lane_closed_sub",
            "Closed, duplicate, or dismissed bug tickets and local SSD rig retention rules"
          )}
          icon={t("icon_done_all", "done_all")}
          iconColorClass="text-[var(--accent)]"
          onJump={() =>
            openModTicketDrawer(
              null,
              "closed",
              `${t("mason_tab_bug_reports", "Bug Reports")} — ${t(
                "mason_lane_closed",
                "Closed"
              )}`,
              `${totalClosedBugReports} ${t("mason_lane_closed", "Closed")}`
            )
          }
        />
        <div className="sa-card-grid">
          <LiquidGlassAlertCard
            isAlertCard={true}
            tintedBorder={true}
            icon={t("icon_hard_drive", "hard_drive")}
            accentVar="var(--accent)"
            iconColorClass="text-[var(--accent)]"
            badgeIcon={t("icon_keep", "keep")}
            badgeLabel={`${totalClosedBugReports} ${t("mason_lane_closed", "Closed")}`}
            overline={t("mason_tab_bug_reports", "Bug Reports")}
            title={t(
              "mason_bug_anchor_closed_title",
              "Closed Tickets & Rig SSD Rules"
            )}
            description={t(
              "mason_rig_vault_lead_desc",
              "Keep Zero-PII reports and troubleshooting notes on your own rig with automatic SSD caps and raw-log slimming."
            )}
            onClick={() =>
              openModTicketDrawer(
                null,
                "closed",
                `${t("mason_tab_bug_reports", "Bug Reports")} — ${t(
                  "mason_lane_closed",
                  "Closed"
                )}`,
                `${totalClosedBugReports} ${t("mason_lane_closed", "Closed")}`
              )
            }
            footer={renderDualAnchorFooter(
              {
                icon: t("icon_tune", "tune"),
                label: t("mason_btn_ssd_rules_short", "SSD Rules"),
                onClick: () => setIsSsdVaultModalOpen(true),
              },
              {
                icon: t("icon_open_in_new", "open_in_new"),
                label: `${t("view_all", "View All")} (${totalClosedBugReports})`,
                onClick: () =>
                  openModTicketDrawer(
                    null,
                    "closed",
                    `${t("mason_tab_bug_reports", "Bug Reports")} — ${t(
                      "mason_lane_closed",
                      "Closed"
                    )}`,
                    `${totalClosedBugReports} ${t("mason_lane_closed", "Closed")}`
                  ),
              }
            )}
          />
          {closedModGroups
            .slice(0, 7)
            .map((grp) => renderModReportGroupCard(grp, "closed"))}
        </div>
      </div>
    </div>
  );

  // =========================================================================
  // TAB 3: ISSUES — DMCA / Flagged {Mods} (New / Pending | Resolved | Closed)
  // =========================================================================
  const renderIssuesTab = () => {
    const openIssuesDrawer = (
      bucket: "all" | MasonReportBucket,
      title: string
    ) => {
      setIssuesDrawerSearch("");
      setIssuesDrawer({ open: true, bucket, title });
    };

    return (
      <div className="flex flex-col gap-10 w-full animate-in fade-in slide-in-from-bottom-4 duration-500">
        {/* ROW 1: NEW / PENDING */}
        <div className="flex flex-col gap-4 w-full">
          <CommandScreenSectionHeading
            title={t("mason_lane_new_pending", "New / Pending")}
            subtitle={t(
              "mason_issues_lane_new_pending_sub",
              "Active DMCA takedown notices and FCL flagged {mods} awaiting appeal, counter-notice, or Oversight review"
            )}
            icon={t("icon_gavel", "gavel")}
            iconColorClass={
              newPendingIssues.length > 0
                ? "text-[var(--danger)]"
                : "text-[var(--success)]"
            }
            onJump={() =>
              openIssuesDrawer(
                "new_pending",
                `${t("mason_tab_issues", "Issues")} — ${t(
                  "mason_lane_new_pending",
                  "New / Pending"
                )}`
              )
            }
          />
          <div className="sa-card-grid">
            <LiquidGlassAlertCard
              isAlertCard={true}
              tintedBorder={true}
              icon={t("icon_gavel", "gavel")}
              accentVar={
                newPendingIssues.length > 0 ? "var(--danger)" : "var(--success)"
              }
              iconColorClass={
                newPendingIssues.length > 0
                  ? "text-[var(--danger)]"
                  : "text-[var(--success)]"
              }
              badgeIcon={t("icon_shield", "shield")}
              badgeLabel={`${newPendingIssues.length} ${t(
                "mason_lane_new_pending",
                "New / Pending"
              )}`}
              overline={t("mason_tab_issues", "Issues")}
              title={t(
                "mason_issues_new_anchor_title",
                "Active DMCA & Flagged {Mods}"
              )}
              description={t(
                "mason_issues_new_anchor_desc",
                "Open any flagged {Mod} or statutory DMCA notice to inspect classification evidence, submit an FCL appeal, or file a counter-notice."
              )}
              onClick={() =>
                openIssuesDrawer(
                  "new_pending",
                  `${t("mason_tab_issues", "Issues")} — ${t(
                    "mason_lane_new_pending",
                    "New / Pending"
                  )}`
                )
              }
              actionIcon={t("icon_open_in_new", "open_in_new")}
              actionLabel={`${t("view_all", "View All")} (${newPendingIssues.length})`}
            />
            {newPendingIssues.slice(0, 7).map(renderIssueCard)}
          </div>
        </div>

        {/* ROW 2: RESOLVED */}
        <div className="flex flex-col gap-4 w-full">
          <CommandScreenSectionHeading
            title={t("mason_lane_resolved", "Resolved")}
            subtitle={t(
              "mason_issues_lane_resolved_sub",
              "Cleared FCL compliance appeals, adjusted classifications, and restored DMCA notices"
            )}
            icon={t("icon_verified", "verified")}
            iconColorClass="text-[var(--success)]"
            onJump={() =>
              openIssuesDrawer(
                "resolved",
                `${t("mason_tab_issues", "Issues")} — ${t(
                  "mason_lane_resolved",
                  "Resolved"
                )}`
              )
            }
          />
          <div className="sa-card-grid">
            <LiquidGlassAlertCard
              isAlertCard={true}
              tintedBorder={true}
              icon={t("icon_verified", "verified")}
              accentVar="var(--success)"
              iconColorClass="text-[var(--success)]"
              badgeIcon={t("icon_check_circle", "check_circle")}
              badgeLabel={`${resolvedIssues.length} ${t(
                "mason_lane_resolved",
                "Resolved"
              )}`}
              overline={t("mason_tab_issues", "Issues")}
              title={t(
                "mason_issues_resolved_anchor_title",
                "Cleared & Restored {Mods}"
              )}
              description={t(
                "mason_issues_resolved_anchor_desc",
                "Historical appeals and statutory counter-notices where your {Mod} was cleared back to Tier 0 or reclassified."
              )}
              onClick={() =>
                openIssuesDrawer(
                  "resolved",
                  `${t("mason_tab_issues", "Issues")} — ${t(
                    "mason_lane_resolved",
                    "Resolved"
                  )}`
                )
              }
              actionIcon={t("icon_open_in_new", "open_in_new")}
              actionLabel={`${t("view_all", "View All")} (${resolvedIssues.length})`}
            />
            {resolvedIssues.slice(0, 7).map(renderIssueCard)}
          </div>
        </div>

        {/* ROW 3: CLOSED */}
        <div className="flex flex-col gap-4 w-full">
          <CommandScreenSectionHeading
            title={t("mason_lane_closed", "Closed")}
            subtitle={t(
              "mason_issues_lane_closed_sub",
              "Finalized compliance decisions and closed statutory DMCA records"
            )}
            icon={t("icon_done_all", "done_all")}
            iconColorClass="text-[var(--accent)]"
            onJump={() =>
              openIssuesDrawer(
                "closed",
                `${t("mason_tab_issues", "Issues")} — ${t(
                  "mason_lane_closed",
                  "Closed"
                )}`
              )
            }
          />
          <div className="sa-card-grid">
            <LiquidGlassAlertCard
              isAlertCard={true}
              tintedBorder={true}
              icon={t("icon_done_all", "done_all")}
              accentVar="var(--accent)"
              iconColorClass="text-[var(--accent)]"
              badgeIcon={t("icon_inventory_2", "inventory_2")}
              badgeLabel={`${closedIssues.length} ${t("mason_lane_closed", "Closed")}`}
              overline={t("mason_tab_issues", "Issues")}
              title={t(
                "mason_issues_closed_anchor_title",
                "Closed Compliance Archive"
              )}
              description={t(
                "mason_issues_closed_anchor_desc",
                "Completed takedown records, upheld classification rulings, and archived compliance notices."
              )}
              onClick={() =>
                openIssuesDrawer(
                  "closed",
                  `${t("mason_tab_issues", "Issues")} — ${t(
                    "mason_lane_closed",
                    "Closed"
                  )}`
                )
              }
              actionIcon={t("icon_open_in_new", "open_in_new")}
              actionLabel={`${t("view_all", "View All")} (${closedIssues.length})`}
            />
            {closedIssues.slice(0, 7).map(renderIssueCard)}
          </div>
        </div>
      </div>
    );
  };

  const activeRigMatch = useMemo(() => {
    if (!activeLabItem) return null;
    return (
      rigCapsules.find(
        (c) =>
          (c.source_id === activeLabItem.id &&
            c.source_kind ===
              (activeLabItem.kind === "support_ticket"
                ? "support_ticket"
                : "lab_report")) ||
          (c.mod_id === activeLabItem.modId &&
            c.signature_hash === activeLabItem.signatureHash)
      ) || null
    );
  }, [activeLabItem, rigCapsules]);

  const selectedTicketExtractedBp = useMemo(() => {
    if (!selectedTicket) return null;
    const matchItem = ticketItems.find(
      (it) => it.id === String(selectedTicket.id)
    );
    if (matchItem) {
      return (
        extractedBlueprintByUid.get(matchItem.uid) ||
        extractReporterBlueprintFromReport(matchItem, selectedTicket)
      );
    }
    return extractReporterBlueprintFromReport(
      {
        id: String(selectedTicket.id || ""),
        modName: String(
          selectedTicket.target_mod_name ||
            selectedTicket.metadata?.target_mod_name ||
            t("term_mod", "{Mod}")
        ),
        gameVersion: String(
          selectedTicket.metadata?.repro_envelope?.game_version || ""
        ),
        reproEnvelope: selectedTicket.metadata?.repro_envelope || null,
        rawLogText: selectedTicket.metadata?.logs || null,
        rawRow: selectedTicket,
      },
      selectedTicket
    );
  }, [selectedTicket, ticketItems, extractedBlueprintByUid, t]);

  const filteredIssuesDrawerItems = useMemo(() => {
    const q = issuesDrawerSearch.trim().toLowerCase();
    return unifiedIssues.filter((entry) => {
      if (issuesDrawer.bucket !== "all" && entry.bucket !== issuesDrawer.bucket) {
        return false;
      }
      if (!q) return true;
      return entry.searchBlob.includes(q);
    });
  }, [unifiedIssues, issuesDrawer.bucket, issuesDrawerSearch]);

  return (
    <ElevatedHubLayout
      headerTitle={t("mason_hub_title", "{Mason} Workshop")}
      headerBreadcrumb={t("stat_bugs", "Reports")}
      headerIcon={t("icon_bug_report", "bug_report")}
      search={searchQuery}
      onSearchChange={setSearchQuery}
      searchPlaceholder={t("nav_search", "Search...") as string}
      hideSearch={activeTab === "overview"}
      actions={[
        {
          id: "ssd_vault_rules",
          icon: t("icon_hard_drive", "hard_drive"),
          label: `${t("mason_rig_vault_status_label", "Local Rig Vault")} (${formatMbShort(
            rigStats.total_bytes
          )})`,
          onClick: () => setIsSsdVaultModalOpen(true),
        },
        {
          id: "sync_to_rig",
          icon: t("icon_download", "download"),
          label: t("mason_btn_sync_to_rig", "Sync Reports to Rig"),
          onClick: () => {
            void handleSyncAllToRig();
          },
        },
        {
          id: "refresh",
          icon: t("icon_refresh", "refresh"),
          label: t("btn_refresh", "Refresh"),
          onClick: () => {
            void fetchAllMasonReportsAndIssues();
          },
        },
      ]}
      activeTab={activeTab}
      onTabChange={(id) => setActiveTab(id as MasonReportsTopTab)}
      tabs={[
        {
          id: "overview",
          label: t("overview", "Overview"),
          ...formatOverviewTabMeta({
            issueCount: openActionableCount,
            fallbackNumber: allReportItems.length + unifiedIssues.length,
            hasDanger: hasDangerAttention,
            t,
          }),
        },
        {
          id: "bug_reports",
          label: t("mason_tab_bug_reports", "Bug Reports"),
          icon: t("icon_bug_report", "bug_report"),
          number: String(allReportItems.length),
          colorClass:
            totalNewPendingBugReports > 0
              ? "text-[var(--warning)]"
              : "text-[var(--success)]",
        },
        {
          id: "issues",
          label: t("mason_tab_issues", "Issues"),
          icon: t("icon_gavel", "gavel"),
          number: String(unifiedIssues.length),
          colorClass:
            newPendingIssues.length > 0
              ? "text-[var(--danger)]"
              : "text-[var(--success)]",
        },
      ]}
    >
      <div className="w-full flex flex-col gap-8 pb-16">
        {isLoading ? (
          <EmptyState
            icon={t("icon_sync", "sync")}
            title={t("ui_btn_processing", "Processing...")}
          />
        ) : activeTab === "overview" ? (
          renderOverviewTab()
        ) : activeTab === "bug_reports" ? (
          renderBugReportsTab()
        ) : (
          renderIssuesTab()
        )}

        {/* ===================================================================
            FULL {MOD} TICKET DRAWER (Sorted Newest -> Oldest + Groundhog Repro)
        =================================================================== */}
        <SidePanel
          isOpen={modTicketDrawer.open}
          onClose={() =>
            setModTicketDrawer((prev) => ({ ...prev, open: false }))
          }
          title={
            activeDrawerGroup
              ? activeDrawerGroup.modName
              : modTicketDrawer.titleOverride ||
                t("mason_tab_bug_reports", "Bug Reports")
          }
          subtitle={
            activeDrawerGroup
              ? `${activeDrawerGroup.items.length} ${t("stat_bugs", "Reports")} • ${t(
                  "mason_sorted_newest_oldest",
                  "Sorted Newest to Oldest"
                )}`
              : modTicketDrawer.subtitleOverride ||
                t("mason_sorted_newest_oldest", "Sorted Newest to Oldest")
          }
          icon={t("icon_bug_report", "bug_report")}
          widthClass="w-[95vw] md:w-[960px] lg:w-[1080px]"
          isResizable={true}
          defaultWidth={1040}
          backdropZ="z-[39000]"
          panelZ="z-[39001]"
          headerActions={
            activeDrawerGroup &&
            onEditMetadata &&
            !activeDrawerGroup.isUnlinkedMod ? (
              <PanelHeaderGroup>
                <PanelHeaderButton
                  icon={t("icon_edit", "edit")}
                  label={t("ui_edit_metadata", "Edit Metadata")}
                  tooltip={t("ui_edit_metadata", "Edit Metadata")}
                  onClick={() => onEditMetadata(activeDrawerGroup.modId)}
                />
              </PanelHeaderGroup>
            ) : undefined
          }
        >
          <div className="flex flex-col gap-4 pb-10">
            <SidePanelHeroCard
              icon={
                activeDrawerGroup?.isUnlinkedMod
                  ? t("icon_link_off", "link_off")
                  : t("icon_science", "science")
              }
              overline={t(
                "mason_groundhog_repro_overline",
                "Groundhog {Blueprint} & Save Isolation"
              )}
              title={
                activeDrawerGroup
                  ? activeDrawerGroup.modName
                  : t("mason_tab_bug_reports", "Bug Reports")
              }
              description={
                activeDrawerGroup?.isUnlinkedMod
                  ? t(
                      "mason_unlinked_drawer_desc",
                      "These tickets reference a {Mod} whose cloud UUID was unlinked or recreated. All tickets and attached {Blueprints} remain preserved below."
                    )
                  : t(
                      "mason_groundhog_drawer_hero_desc",
                      "Clone any reporter's attached {Blueprint} directly into an isolated Groundhog Save Slot. Missing {mods} automatically trigger Sanctuary's Missing {Mods} hydration drawer."
                    )
              }
              variant={
                activeDrawerGroup?.isUnlinkedMod ? "warning" : "accent"
              }
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-[11px] font-medium text-[var(--subtext)]">
                  {t(
                    "mason_groundhog_save_mode_label",
                    "Groundhog Save Slot Mode when cloning a ticket's {Blueprint}:"
                  )}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setCloneCurrentSaveIntoGroundhog(false)}
                    className={`h-7 px-2.5 rounded-lg glass-surface border text-[10px] font-black uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer transition-all ${
                      !cloneCurrentSaveIntoGroundhog
                        ? "border-[color-mix(in_srgb,var(--text)_24%,transparent)] bg-[color-mix(in_srgb,var(--text)_9%,transparent)] text-[var(--text)]"
                        : "border-[color-mix(in_srgb,var(--text)_10%,transparent)] bg-transparent text-[var(--subtext)] hover:text-[var(--text)]"
                    }`}
                  >
                    <span
                      className={`material-symbols-outlined !text-[13px] ${
                        !cloneCurrentSaveIntoGroundhog
                          ? "text-[var(--success)]"
                          : "text-[var(--subtext)]"
                      }`}
                    >
                      {t("icon_shield", "shield")}
                    </span>
                    <span>
                      {t("mason_groundhog_clean_btn", "Clean Groundhog Save")}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCloneCurrentSaveIntoGroundhog(true)}
                    className={`h-7 px-2.5 rounded-lg glass-surface border text-[10px] font-black uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer transition-all ${
                      cloneCurrentSaveIntoGroundhog
                        ? "border-[color-mix(in_srgb,var(--text)_24%,transparent)] bg-[color-mix(in_srgb,var(--text)_9%,transparent)] text-[var(--text)]"
                        : "border-[color-mix(in_srgb,var(--text)_10%,transparent)] bg-transparent text-[var(--subtext)] hover:text-[var(--text)]"
                    }`}
                  >
                    <span
                      className={`material-symbols-outlined !text-[13px] ${
                        cloneCurrentSaveIntoGroundhog
                          ? "text-[var(--success)]"
                          : "text-[var(--subtext)]"
                      }`}
                    >
                      {t("icon_content_copy", "content_copy")}
                    </span>
                    <span>
                      {t("mason_groundhog_clone_btn", "Clone Current Save")}
                    </span>
                  </button>
                </div>
              </div>
            </SidePanelHeroCard>

            <SidePanelFilterBar className="grid-cols-2 sm:grid-cols-4 gap-2.5">
              <DashboardStatTile
                variant="filter"
                className="!w-full"
                icon={t("icon_apps", "apps")}
                label={t("all", "All")}
                number={drawerBucketCounts.all}
                isActive={modTicketDrawer.bucketFilter === "all"}
                onClick={() =>
                  setModTicketDrawer((prev) => ({
                    ...prev,
                    bucketFilter: "all",
                  }))
                }
              />
              <DashboardStatTile
                variant="filter"
                className="!w-full"
                icon={t("icon_bug_report", "bug_report")}
                label={t("mason_lane_new_pending", "New / Pending")}
                number={drawerBucketCounts.new_pending}
                colorClass={
                  drawerBucketCounts.new_pending > 0
                    ? "text-[var(--warning)]"
                    : undefined
                }
                isActive={modTicketDrawer.bucketFilter === "new_pending"}
                onClick={() =>
                  setModTicketDrawer((prev) => ({
                    ...prev,
                    bucketFilter: "new_pending",
                  }))
                }
              />
              <DashboardStatTile
                variant="filter"
                className="!w-full"
                icon={t("icon_check_circle", "check_circle")}
                label={t("mason_lane_resolved", "Resolved")}
                number={drawerBucketCounts.resolved}
                colorClass="text-[var(--success)]"
                isActive={modTicketDrawer.bucketFilter === "resolved"}
                onClick={() =>
                  setModTicketDrawer((prev) => ({
                    ...prev,
                    bucketFilter: "resolved",
                  }))
                }
              />
              <DashboardStatTile
                variant="filter"
                className="!w-full"
                icon={t("icon_done_all", "done_all")}
                label={t("mason_lane_closed", "Closed")}
                number={drawerBucketCounts.closed}
                isActive={modTicketDrawer.bucketFilter === "closed"}
                onClick={() =>
                  setModTicketDrawer((prev) => ({
                    ...prev,
                    bucketFilter: "closed",
                  }))
                }
              />
            </SidePanelFilterBar>

            <ActionPill
              searchQuery={drawerSearch}
              setSearchQuery={setDrawerSearch}
              searchPlaceholder={t(
                "mason_search_tickets_ph",
                "Search tickets by title, signature, or patch..."
              )}
              actions={
                drawerSearch
                  ? [
                      {
                        id: "clear_ticket_drawer_search",
                        icon: t("icon_close", "close"),
                        label: t("clear", "Clear"),
                        onClick: () => setDrawerSearch(""),
                      },
                    ]
                  : undefined
              }
            />

            {filteredDrawerTickets.length === 0 ? (
              <EmptyState
                icon={t("icon_confirmation_number", "confirmation_number")}
                title={t("no_tickets", "No Support Tickets")}
                subtitle={t(
                  "mason_ticket_drawer_empty_sub",
                  "No bug reports matched the selected status filter."
                )}
                className="py-10"
              />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {filteredDrawerTickets.map(renderDrawerTicketCard)}
              </div>
            )}
          </div>
        </SidePanel>

        {/* ===================================================================
            ISSUES (DMCA / FLAGGED {MODS}) VIEW ALL SIDE PANEL
        =================================================================== */}
        <SidePanel
          isOpen={issuesDrawer.open}
          onClose={() => setIssuesDrawer((prev) => ({ ...prev, open: false }))}
          title={issuesDrawer.title || t("mason_tab_issues", "Issues")}
          subtitle={`${filteredIssuesDrawerItems.length} ${t(
            "mason_tab_issues",
            "Issues"
          )}`}
          icon={t("icon_gavel", "gavel")}
          widthClass="w-[95vw] md:w-[920px]"
          backdropZ="z-[39000]"
          panelZ="z-[39001]"
        >
          <div className="flex flex-col gap-4 pb-10">
            <SidePanelFilterBar className="grid-cols-2 sm:grid-cols-4 gap-2.5">
              <DashboardStatTile
                variant="filter"
                className="!w-full"
                icon={t("icon_apps", "apps")}
                label={t("all", "All")}
                number={unifiedIssues.length}
                isActive={issuesDrawer.bucket === "all"}
                onClick={() =>
                  setIssuesDrawer((prev) => ({ ...prev, bucket: "all" }))
                }
              />
              <DashboardStatTile
                variant="filter"
                className="!w-full"
                icon={t("icon_gavel", "gavel")}
                label={t("mason_lane_new_pending", "New / Pending")}
                number={newPendingIssues.length}
                colorClass={
                  newPendingIssues.length > 0
                    ? "text-[var(--danger)]"
                    : undefined
                }
                isActive={issuesDrawer.bucket === "new_pending"}
                onClick={() =>
                  setIssuesDrawer((prev) => ({
                    ...prev,
                    bucket: "new_pending",
                  }))
                }
              />
              <DashboardStatTile
                variant="filter"
                className="!w-full"
                icon={t("icon_verified", "verified")}
                label={t("mason_lane_resolved", "Resolved")}
                number={resolvedIssues.length}
                colorClass="text-[var(--success)]"
                isActive={issuesDrawer.bucket === "resolved"}
                onClick={() =>
                  setIssuesDrawer((prev) => ({ ...prev, bucket: "resolved" }))
                }
              />
              <DashboardStatTile
                variant="filter"
                className="!w-full"
                icon={t("icon_done_all", "done_all")}
                label={t("mason_lane_closed", "Closed")}
                number={closedIssues.length}
                isActive={issuesDrawer.bucket === "closed"}
                onClick={() =>
                  setIssuesDrawer((prev) => ({ ...prev, bucket: "closed" }))
                }
              />
            </SidePanelFilterBar>

            <ActionPill
              searchQuery={issuesDrawerSearch}
              setSearchQuery={setIssuesDrawerSearch}
              searchPlaceholder={t("nav_search", "Search...")}
            />

            {filteredIssuesDrawerItems.length === 0 ? (
              <EmptyState
                icon={t("icon_verified_user", "verified_user")}
                title={t("no_matches", "No matches found")}
                className="py-10"
              />
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {filteredIssuesDrawerItems.map(renderIssueCard)}
              </div>
            )}
          </div>
        </SidePanel>

        {/* COMPLIANCE APPEAL & DMCA COUNTER-NOTICE SIDE PANELS */}
        <MasonComplianceAppealSidePanel
          item={selectedComplianceFlag}
          isOpen={Boolean(selectedComplianceFlag)}
          onClose={() => setSelectedComplianceFlag(null)}
          onAppealSubmitted={() => void fetchAllMasonReportsAndIssues()}
        />

        <MasonDmcaDisputeSidePanel
          notice={selectedDmcaNotice}
          isOpen={Boolean(selectedDmcaNotice)}
          onClose={() => setSelectedDmcaNotice(null)}
          onCounterSubmitted={() => void fetchAllMasonReportsAndIssues()}
        />

        {/* INDIVIDUAL LAB TELEMETRY & REPLICATION INSPECTOR (z-[40500]) */}
        <MasonTelemetryInspectorSidePanel
          item={activeLabItem}
          rigCapsule={activeRigMatch}
          onClose={() => setActiveLabItem(null)}
          onSaveTroubleshooting={handleSaveTroubleshooting}
          onTogglePinRig={handleTogglePinRig}
        />

        {/* INDIVIDUAL SUPPORT TICKET DOSSIER (z-[40000] + Groundhog Blueprint & Lab Repro) */}
        {selectedTicket && (
          <TicketDossierSidePanel
            isOpen={Boolean(selectedTicket)}
            onClose={() => setSelectedTicket(null)}
            ticket={selectedTicket}
            isReadOnly={false}
            canReply={true}
            availableActions={[
              "RESOLVED",
              "CLOSED",
              "REJECTED",
              "ESCALATED",
              "PENDING",
            ]}
            onTakeAction={handleTakeTicketAction}
            onEditMetadata={onEditMetadata}
            onReplyAdded={(newMetadata) => {
              setSelectedTicket({ ...selectedTicket, metadata: newMetadata });
            }}
          />
        )}

        {selectedTicket &&
          (selectedTicketExtractedBp ||
            selectedTicket?.metadata?.repro_envelope) && (
            <div className="fixed bottom-6 right-6 z-[40200] flex items-center gap-2">
              {selectedTicketExtractedBp && (
                <ActionButton
                  variant="glass"
                  icon={t("icon_layers", "layers")}
                  label={t(
                    "mason_btn_load_groundhog_blueprint",
                    "Load Groundhog {Blueprint}"
                  )}
                  onClick={() => {
                    const matchItem =
                      ticketItems.find(
                        (it) => it.id === String(selectedTicket.id)
                      ) ||
                      ({
                        uid: `ticket:${selectedTicket.id}`,
                        kind: "support_ticket",
                        id: String(selectedTicket.id),
                        modId: String(
                          selectedTicket.metadata?.target_mod_id || ""
                        ),
                        modName: String(
                          selectedTicket.target_mod_name ||
                            selectedTicket.metadata?.target_mod_name ||
                            t("term_mod", "{Mod}")
                        ),
                        modVersion: "",
                        gameVersion: "",
                        signatureHash: `#${String(selectedTicket.id).slice(0, 6)}`,
                        headline: String(selectedTicket.title || ""),
                        description: String(selectedTicket.description || ""),
                        status: String(selectedTicket.status || "open"),
                        occurrenceCount: 1,
                        masonResolutionNote: "",
                        fixedInVersion: "",
                        reproEnvelope:
                          selectedTicket.metadata?.repro_envelope || null,
                        rawLogText: selectedTicket.metadata?.logs || null,
                        rawLogSlimmed: false,
                        isPinnedOnRig: false,
                        isUrgent: false,
                        createdAt:
                          selectedTicket.created_at || new Date().toISOString(),
                        updatedAt:
                          selectedTicket.updated_at || new Date().toISOString(),
                        rawRow: selectedTicket,
                      } as UnifiedMasonTelemetryItem);
                    void handleLoadReporterGroundhogBlueprint(
                      matchItem,
                      selectedTicketExtractedBp
                    );
                  }}
                />
              )}
              {selectedTicket?.metadata?.repro_envelope && (
                <ActionButton
                  variant="glass"
                  icon={t("icon_science", "science")}
                  label={t(
                    "mason_btn_replicate_in_lab",
                    "Replicate in {Lab} Sandbox"
                  )}
                  onClick={() => {
                    const tk = selectedTicket;
                    setSelectedTicket(null);
                    dispatchStageMasonReproInLab({
                      modId: tk.metadata?.target_mod_id,
                      modName: tk.target_mod_name,
                      dnaHash: tk.metadata?.repro_envelope?.target_mod?.dna_hash,
                      reproEnvelope: tk.metadata?.repro_envelope,
                    });
                  }}
                />
              )}
            </div>
          )}

        {/* SSD VAULT & AUTO-PURGE RULES DRAWER (z-[41000]) */}
        <MasonSsdVaultAndPurgeSidePanel
          isOpen={isSsdVaultModalOpen}
          onClose={() => setIsSsdVaultModalOpen(false)}
          stats={rigStats}
          onSaveRulesAndPurge={handleSaveRulesAndPurge}
          onSyncAllToRig={handleSyncAllToRig}
          onSlimSpokeBloat={handleSlimSpokeBloat}
        />
      </div>
    </ElevatedHubLayout>
  );
}
