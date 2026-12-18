import { useCallback, useEffect, useMemo, useState } from "react";
import { ActionButton, EmptyState, VAULT_CHIP_CLASS } from "../../shared";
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
import {
  openSanctuaryContextMenu,
  type SanctuaryContextMenuItem,
} from "../../shared-components/ContextMenu";
import TicketDossierSidePanel from "../../side-panels/TicketDossierSidePanel";
import {
  MasonCatalogListSidePanel,
  MasonSsdVaultAndPurgeSidePanel,
  MasonTelemetryInspectorSidePanel,
  renderUnifiedMasonItemCard,
  type UnifiedMasonTelemetryItem,
} from "../../side-panels/MasonTelemetrySidePanels";
import { supabase } from "../../supabase";
import { useLexicon } from "../../LexiconContext";
import { useStore } from "../../store";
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

type MasonReportsTab =
  | "LANDING"
  | "by_mod"
  | "lab"
  | "tickets"
  | "rig_vault";

interface MasonModGroupSummary {
  modId: string;
  modName: string;
  latestVersion: string;
  items: UnifiedMasonTelemetryItem[];
  openCount: number;
  resolvedCount: number;
  labCount: number;
  ticketCount: number;
  totalOccurrences: number;
  latestTimestamp: string;
}

function formatMbShort(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isItemResolved(status: string): boolean {
  const st = String(status || "").toLowerCase();
  return (
    st === "resolved" || st === "closed" || st === "rejected" || st === "fixed"
  );
}

export default function MasonBugReports({
  masonId,
  onEditMetadata,
}: {
  masonId?: string;
  onEditMetadata?: (hash: string) => void;
}) {
  const { t } = useLexicon();
  const activeWorkspaceId =
    useStore((state: any) => state.activeWorkspaceId) || "global";

  const [activeTab, setActiveTab] = useState<MasonReportsTab>("LANDING");
  const [searchQuery, setSearchQuery] = useState("");
  const [isLoading, setIsLoading] = useState(true);

  const [masonMods, setMasonMods] = useState<any[]>([]);
  const [labItems, setLabItems] = useState<UnifiedMasonTelemetryItem[]>([]);
  const [ticketItems, setTicketItems] = useState<UnifiedMasonTelemetryItem[]>(
    []
  );
  const [rawTicketsById, setRawTicketsById] = useState<Record<string, any>>({});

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

  // Side panels
  const [catalogDrawer, setCatalogDrawer] = useState<{
    open: boolean;
    title: string;
    subtitle?: string;
    items: UnifiedMasonTelemetryItem[];
    initialFilter?: "all" | "lab" | "tickets" | "resolved";
  }>({ open: false, title: "", items: [] });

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

  const fetchAllMasonTelemetry = useCallback(async () => {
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
      } = await supabase.auth.getUser();

      // 1. Fetch ONLY Tier 0 catalog mods owned by this Mason
      let modQuery = supabase
        .from("mods")
        .select(
          "id, name, latest_version, compliance_tier, status, description, mason_id"
        );
      if (masonId && user?.id && masonId !== user.id) {
        modQuery = modQuery.or(
          `mason_id.eq.${masonId},mason_id.eq.${user.id}`
        );
      } else if (masonId) {
        modQuery = modQuery.eq("mason_id", masonId);
      } else if (user?.id) {
        modQuery = modQuery.eq("mason_id", user.id);
      }

      const { data: rawMods } = await modQuery;
      const tier0Mods = (rawMods || []).filter(
        (m: any) =>
          Number(m?.compliance_tier ?? -1) === 0 &&
          String(m?.description || "").trim() !==
            "Homestead Lab Diagnostic Artifact" &&
          !["unverified", "rejected"].includes(
            String(m?.status || "").toLowerCase()
          )
      );
      setMasonMods(tier0Mods);

      const modMap = new Map<string, any>();
      for (const m of tier0Mods) {
        modMap.set(String(m.id), m);
      }
      const tier0ModIds = Array.from(modMap.keys());

      // 2. Fetch Homestead Lab Telemetry for those Tier 0 mods & deduplicate by signature
      let nextLabItems: UnifiedMasonTelemetryItem[] = [];
      if (tier0ModIds.length > 0) {
        let { data: labRows, error: labErr } = await supabase
          .from("homestead_lab_logs")
          .select("*, mod_versions(version_label, game_version, dna_hash)")
          .in("mod_id", tier0ModIds)
          .order("created_at", { ascending: false })
          .limit(300);

        if (labErr && !labRows) {
          const fb = await supabase
            .from("homestead_lab_logs")
            .select("*")
            .in("mod_id", tier0ModIds)
            .order("created_at", { ascending: false })
            .limit(300);
          labRows = fb.data as any;
        }

        const dedupedLabMap = new Map<string, UnifiedMasonTelemetryItem>();
        for (const row of labRows || []) {
          // Skip clean automated 4-stage pass receipts; surface actionable crash/diagnostic reports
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

      // 3. Fetch Zero-PII Support Bug Tickets for those Tier 0 mods
      const { data: ticketRows } = await supabase
        .from("sanctuary_tickets")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(300);

      const nextTicketsMap: Record<string, any> = {};
      const nextTicketItems: UnifiedMasonTelemetryItem[] = [];

      if (ticketRows) {
        const candidateModIds = Array.from(
          new Set(
            ticketRows
              .map((tk: any) => tk.metadata?.target_mod_id)
              .filter((id: any) =>
                /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
                  String(id || "")
                )
              )
          )
        );

        const blockedModIds = new Set<string>();
        const ticketModNames: Record<string, string> = {};
        if (candidateModIds.length > 0) {
          const { data: mInfo } = await supabase
            .from("mods")
            .select("id, name, compliance_tier")
            .in("id", candidateModIds);
          for (const mi of mInfo || []) {
            ticketModNames[mi.id] = mi.name;
            if (Number((mi as any).compliance_tier ?? -1) !== 0) {
              blockedModIds.add(String(mi.id));
            }
          }
        }

        for (const tk of ticketRows) {
          const typeStr = String(
            tk.ticket_type || tk.category || ""
          ).toLowerCase();
          if (
            (!typeStr.includes("bug") && !typeStr.includes("artifact")) ||
            typeStr.includes("os")
          ) {
            continue;
          }

          const targetUser = tk.metadata?.target_user_id;
          const targetMason = tk.metadata?.target_mason;
          const ticketMasonId = tk.metadata?.mason_id;
          const targetMod = tk.metadata?.target_mod_id
            ? String(tk.metadata.target_mod_id)
            : "";

          if (targetMod && blockedModIds.has(targetMod)) continue;

          const belongsToMason =
            (user?.id &&
              (targetUser === user.id ||
                targetMason === user.id ||
                ticketMasonId === user.id)) ||
            (masonId &&
              (targetUser === masonId ||
                targetMason === masonId ||
                ticketMasonId === masonId)) ||
            (targetMod && modMap.has(targetMod));

          if (!belongsToMason) continue;

          const resolvedModName = targetMod
            ? modMap.get(targetMod)?.name ||
              ticketModNames[targetMod] ||
              tk.metadata?.target_mod_name ||
              t("term_mod", "{Mod}")
            : tk.metadata?.target_mod_name || t("term_mod", "{Mod}");

          const cleanTicket = {
            ...tk,
            author_id: undefined,
            target_mod_name: resolvedModName,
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
            modId: targetMod || "general_support",
            modName: getCleanModBaseName(resolvedModName),
            modVersion: reproEnv?.target_mod?.version_label || "",
            gameVersion: reproEnv?.game_version || "",
            signatureHash:
              tk.metadata?.signature_hash || `#${String(tk.id).slice(0, 8)}`,
            headline: String(tk.title || t("support_ticket", "Support Ticket")),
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

      setRawTicketsById(nextTicketsMap);
      setTicketItems(nextTicketItems);
    } finally {
      setIsLoading(false);
    }
  }, [masonId, refreshRigVault, t]);

  useEffect(() => {
    void fetchAllMasonTelemetry();
  }, [fetchAllMasonTelemetry]);

  const toRigCapsule = (
    item: UnifiedMasonTelemetryItem
  ): MasonRigTelemetryCapsule => ({
    capsule_id: `${item.kind === "support_ticket" ? "ticket" : "lab"}_${item.id}`,
    source_kind: item.kind === "support_ticket" ? "support_ticket" : "lab_report",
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
        `${t("mason_toast_slimmed_spoke", "Slimmed heavy raw logs on Spoke while preserving troubleshooting notes")} (${slimmed})`,
        "success"
      );
    await fetchAllMasonTelemetry();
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
    // Ensure capsule exists on rig first when pinning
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
    // Always sync a copy to local rig first so slimming Spoke never loses local history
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
    await fetchAllMasonTelemetry();
  };

  const handleTakeTicketAction = async (
    actionType: "RESOLVED" | "REJECTED" | "ESCALATED" | "PENDING",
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
      await fetchAllMasonTelemetry();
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

  // Search filtering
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

  const filteredLabItems = useMemo(
    () => labItems.filter(matchesQuery),
    [labItems, matchesQuery]
  );
  const filteredTicketItems = useMemo(
    () => ticketItems.filter(matchesQuery),
    [ticketItems, matchesQuery]
  );

  const rigUnifiedItems = useMemo<UnifiedMasonTelemetryItem[]>(() => {
    return rigCapsules
      .map((c) => ({
        uid: `rig:${c.capsule_id}`,
        kind: "rig_capsule" as const,
        id: c.source_id,
        modId: c.mod_id,
        modName: c.mod_name,
        modVersion: c.mod_version,
        gameVersion: c.game_version,
        signatureHash: c.signature_hash,
        headline: c.exception_headline,
        description: c.mason_resolution_note || "",
        status: c.status,
        occurrenceCount: c.occurrence_count,
        masonResolutionNote: c.mason_resolution_note,
        fixedInVersion: c.fixed_in_version,
        reproEnvelope: c.repro_envelope,
        rawLogText: c.raw_log_text,
        rawLogSlimmed: c.raw_log_slimmed,
        isPinnedOnRig: c.is_pinned,
        isUrgent: false,
        createdAt: c.created_at,
        updatedAt: c.updated_at,
        rawRow: c,
      }))
      .sort((a, b) => Number(b.isPinnedOnRig) - Number(a.isPinnedOnRig))
      .filter(matchesQuery);
  }, [rigCapsules, matchesQuery]);

  // Grouped By-{Mod} Catalog (zero card mess!)
  const modGroups = useMemo<MasonModGroupSummary[]>(() => {
    const map = new Map<string, MasonModGroupSummary>();
    for (const m of masonMods) {
      map.set(String(m.id), {
        modId: String(m.id),
        modName: getCleanModBaseName(m.name),
        latestVersion: String(m.latest_version || "1.0"),
        items: [],
        openCount: 0,
        resolvedCount: 0,
        labCount: 0,
        ticketCount: 0,
        totalOccurrences: 0,
        latestTimestamp: "",
      });
    }

    for (const it of [...filteredLabItems, ...filteredTicketItems]) {
      let grp = map.get(it.modId);
      if (!grp) {
        grp = {
          modId: it.modId,
          modName: it.modName,
          latestVersion: it.modVersion || "1.0",
          items: [],
          openCount: 0,
          resolvedCount: 0,
          labCount: 0,
          ticketCount: 0,
          totalOccurrences: 0,
          latestTimestamp: "",
        };
        map.set(it.modId, grp);
      }
      grp.items.push(it);
      if (isItemResolved(it.status)) grp.resolvedCount += 1;
      else grp.openCount += 1;
      if (it.kind === "support_ticket") grp.ticketCount += 1;
      else grp.labCount += 1;
      grp.totalOccurrences += it.occurrenceCount;
      if (!grp.latestTimestamp || it.updatedAt > grp.latestTimestamp) {
        grp.latestTimestamp = it.updatedAt;
      }
    }

    return Array.from(map.values())
      .filter((g) => g.items.length > 0 || !searchQuery.trim())
      .sort((a, b) => {
        if (b.openCount !== a.openCount) return b.openCount - a.openCount;
        return b.totalOccurrences - a.totalOccurrences;
      });
  }, [masonMods, filteredLabItems, filteredTicketItems, searchQuery]);

  const activeLabSignatures = useMemo(
    () => filteredLabItems.filter((it) => !isItemResolved(it.status)),
    [filteredLabItems]
  );
  const resolvedLabSignatures = useMemo(
    () => filteredLabItems.filter((it) => isItemResolved(it.status)),
    [filteredLabItems]
  );

  const openTickets = useMemo(
    () => filteredTicketItems.filter((it) => !isItemResolved(it.status)),
    [filteredTicketItems]
  );
  const closedTickets = useMemo(
    () => filteredTicketItems.filter((it) => isItemResolved(it.status)),
    [filteredTicketItems]
  );

  const actionableTotal = activeLabSignatures.length + openTickets.length;
  const hasDangerAttention =
    activeLabSignatures.length > 0 || openTickets.some((tk) => tk.isUrgent);

  const renderModGroupCard = (grp: MasonModGroupSummary) => {
    const hasOpen = grp.openCount > 0;
    return (
      <UniversalCard
        key={`mod_grp_${grp.modId}`}
        layout="vertical"
        icon={t("icon_deployed_code", "deployed_code")}
        title={grp.modName}
        subtitle={`v${grp.latestVersion} • ${grp.items.length} ${t("reports", "Reports")}`}
        onClick={() =>
          setCatalogDrawer({
            open: true,
            title: grp.modName,
            subtitle: `${grp.openCount} ${t("ticket_status_open", "Open")} • ${grp.resolvedCount} ${t("ticket_status_resolved", "Resolved")}`,
            items: grp.items,
            initialFilter: "all",
          })
        }
        onContextMenu={(e) => {
          const menu: SanctuaryContextMenuItem[] = [
            {
              label: `${t("view_all", "View All")} (${grp.items.length})`,
              icon: t("icon_open_in_new", "open_in_new"),
              onClick: () =>
                setCatalogDrawer({
                  open: true,
                  title: grp.modName,
                  items: grp.items,
                  initialFilter: "all",
                }),
            },
          ];
          if (onEditMetadata && grp.modId !== "general_support") {
            menu.push({
              label: t("ui_edit_metadata", "Edit Metadata"),
              icon: t("icon_edit", "edit"),
              onClick: () => onEditMetadata(grp.modId),
            });
          }
          openSanctuaryContextMenu(e, menu);
        }}
        imageOverlay={
          <div className="absolute top-3 left-3 flex flex-wrap items-center gap-1.5 z-20 pointer-events-none">
            <span className={VAULT_CHIP_CLASS}>
              <span
                className={`material-symbols-outlined !text-[12px] ${
                  hasOpen ? "text-[var(--danger)]" : "text-[var(--success)]"
                }`}
              >
                {hasOpen
                  ? t("icon_warning", "warning")
                  : t("icon_check_circle", "check_circle")}
              </span>
              <span>
                {hasOpen
                  ? `${grp.openCount} ${t("ticket_status_open", "Open")}`
                  : t("status_stable", "Stable")}
              </span>
            </span>
          </div>
        }
        badges={
          <>
            <span className={VAULT_CHIP_CLASS}>
              <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                {t("icon_science", "science")}
              </span>
              <span>{`${grp.labCount} ${t("term_lab", "{Lab}")} (${grp.totalOccurrences}x)`}</span>
            </span>
            <span className={VAULT_CHIP_CLASS}>
              <span className="material-symbols-outlined !text-[12px] text-[var(--subtext)]">
                {t("icon_support_agent", "support_agent")}
              </span>
              <span>{`${grp.ticketCount} ${t("support_tickets", "Support Tickets")}`}</span>
            </span>
          </>
        }
        footer={
          <div className="flex items-center justify-between w-full">
            <span className="text-[10px] font-bold text-[var(--subtext)] opacity-80 truncate">
              {grp.latestTimestamp
                ? new Date(grp.latestTimestamp).toLocaleDateString()
                : t("no_recent_telemetry", "No Recent Telemetry")}
            </span>
            <span className="text-[10px] font-black uppercase tracking-wider text-[var(--subtext)] group-hover:text-[var(--accent)] transition-colors flex items-center gap-1 shrink-0">
              {`${t("view_all", "View All")} (${grp.items.length})`}
              <span className="material-symbols-outlined !text-[14px]">
                {t("icon_arrow_forward", "arrow_forward")}
              </span>
            </span>
          </div>
        }
      />
    );
  };

  const renderOverview = () => {
    const topAttention = [...activeLabSignatures, ...openTickets]
      .sort(
        (a, b) =>
          Number(b.isUrgent) - Number(a.isUrgent) ||
          b.occurrenceCount - a.occurrenceCount
      )
      .slice(0, 3);

    const quickActions: HubOverviewQuickAction[] = [
      {
        id: "qa-sync-rig",
        icon: t("icon_download", "download"),
        title: t("mason_btn_sync_to_rig", "Sync Reports to Rig"),
        subtitle: `${rigStats.capsule_count} ${t("mason_stat_vaulted_capsules", "Vaulted")} • ${formatMbShort(rigStats.total_bytes)} / ${rigStats.rules.max_storage_mb} MB`,
        onClick: () => {
          void handleSyncAllToRig();
        },
        iconColorClass: "text-[var(--accent)]",
      },
      {
        id: "qa-ssd-rules",
        icon: t("icon_hard_drive", "hard_drive"),
        title: t("mason_qa_ssd_purge_title", "SSD Vault & Purge Rules"),
        subtitle: `${rigStats.pinned_count} ${t("pinned", "Pinned")} • ${rigStats.rules.auto_purge_resolved_days}d ${t("ticket_status_resolved", "Resolved")} TTL`,
        onClick: () => setIsSsdVaultModalOpen(true),
        iconColorClass: "text-[var(--success)]",
      },
      {
        id: "qa-slim-spoke",
        icon: t("icon_cleaning_services", "cleaning_services"),
        title: t("mason_btn_slim_spoke_db", "Slim Resolved Spoke Logs"),
        subtitle: t(
          "mason_qa_slim_spoke_sub",
          "Free Spoke DB space without losing signatures or fix notes"
        ),
        onClick: () => {
          void handleSlimSpokeBloat();
        },
        iconColorClass: "text-[var(--warning)]",
      },
      {
        id: "qa-refresh",
        icon: t("icon_refresh", "refresh"),
        title: t("btn_refresh", "Refresh"),
        subtitle: t(
          "mason_qa_refresh_bugs_sub",
          "Sync latest {Citizen} bug telemetry"
        ),
        onClick: () => {
          void fetchAllMasonTelemetry();
        },
        iconColorClass: "text-[var(--accent)]",
      },
    ];

    return (
      <HubOverviewLanding
        needsAttention={topAttention.map((it) =>
          renderUnifiedMasonItemCard({
            item: it,
            t,
            onSelect: handleOpenUnifiedItem,
          })
        )}
        needsAttentionSubtitle={t(
          "mason_telemetry_attention_sub",
          "Highest-frequency {Lab} crash signatures and priority {Mod} bug tickets ready to inspect or replicate"
        )}
        needsAttentionSeverity={hasDangerAttention ? "danger" : "warning"}
        quickActions={quickActions}
      >
        <HubOverviewSection
          title={t("mason_tab_by_mod", "By {Mod}")}
          subtitle={t(
            "mason_by_mod_overview_sub",
            "Organized per-{Mod} diagnostic folders — click any {Mod} to view all reports & tickets without card clutter"
          )}
          icon={t("icon_deployed_code", "deployed_code")}
          iconColorClass="text-[var(--accent)]"
          onJump={() => setActiveTab("by_mod")}
          isEmpty={modGroups.length === 0}
          emptyIcon={t("icon_celebration", "celebration")}
          emptyTitle={t("no_tickets", "No Support Tickets")}
        >
          {modGroups.slice(0, 3).map(renderModGroupCard)}
        </HubOverviewSection>
      </HubOverviewLanding>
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

  return (
    <ElevatedHubLayout
      headerTitle={t("mason_hub_title", "{Mason} Workshop")}
      headerBreadcrumb={t("stat_bugs", "Reports")}
      headerIcon={t("icon_bug_report", "bug_report")}
      search={searchQuery}
      onSearchChange={setSearchQuery}
      searchPlaceholder={t("nav_search", "Search...") as string}
      hideSearch={activeTab === "LANDING"}
      actions={[
        {
          id: "ssd_vault_rules",
          icon: t("icon_hard_drive", "hard_drive"),
          label: `${t("mason_rig_vault_status_label", "Local Rig Vault")} (${formatMbShort(rigStats.total_bytes)})`,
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
            void fetchAllMasonTelemetry();
          },
        },
      ]}
      activeTab={activeTab}
      onTabChange={setActiveTab as any}
      tabs={[
        {
          id: "LANDING",
          label: t("overview", "Overview"),
          ...formatOverviewTabMeta({
            issueCount: actionableTotal,
            fallbackNumber: labItems.length + ticketItems.length,
            hasDanger: hasDangerAttention,
            t,
          }),
        },
        {
          id: "by_mod",
          label: t("mason_tab_by_mod", "By {Mod}"),
          icon: t("icon_deployed_code", "deployed_code"),
          number: String(modGroups.length),
          colorClass: "text-[var(--accent)]",
        },
        {
          id: "lab",
          label: t("tab_lab_reports", "Lab Reports"),
          icon: t("icon_science", "science"),
          number: String(labItems.length),
          colorClass:
            activeLabSignatures.length > 0
              ? "text-[var(--danger)]"
              : "text-[var(--success)]",
        },
        {
          id: "tickets",
          label: t("support_tickets", "Support Tickets"),
          icon: t("icon_support_agent", "support_agent"),
          number: String(ticketItems.length),
          colorClass:
            openTickets.length > 0
              ? "text-[var(--warning)]"
              : "text-[var(--success)]",
        },
        {
          id: "rig_vault",
          label: t("mason_rig_vault_status_label", "Local Rig Vault"),
          icon: t("icon_hard_drive", "hard_drive"),
          number: String(rigCapsules.length),
          colorClass: "text-[var(--accent)]",
        },
      ]}
    >
      <div className="w-full flex flex-col gap-8 pb-16">
        {isLoading ? (
          <EmptyState
            icon={t("icon_sync", "sync")}
            title={t("ui_btn_processing", "Processing...")}
          />
        ) : activeTab === "LANDING" ? (
          renderOverview()
        ) : activeTab === "by_mod" ? (
          <div className="sa-card-grid animate-in fade-in slide-in-from-bottom-4 duration-500">
            <LiquidGlassAlertCard
              icon={t("icon_inventory_2", "inventory_2")}
              accentVar="var(--accent)"
              iconColorClass="text-[var(--accent)]"
              badgeIcon={t("icon_deployed_code", "deployed_code")}
              badgeLabel={`${modGroups.length} ${t("term_mods", "{Mods}")}`}
              overline={t("mason_hub_title", "{Mason} Workshop")}
              title={t(
                "mason_by_mod_lead_title",
                "Catalog Grouped by {Mod}"
              )}
              description={t(
                "mason_by_mod_lead_desc",
                "Identical crashes collapse into single occurrence counters per {Mod}. Select any {Mod} to inspect reports, tickets, and 1-click {Lab} replication."
              )}
              actionIcon={t("icon_open_in_new", "open_in_new")}
              actionLabel={`${t("view_all", "View All")} (${filteredLabItems.length + filteredTicketItems.length})`}
              onClick={() =>
                setCatalogDrawer({
                  open: true,
                  title: t("stat_bugs", "Reports"),
                  items: [...filteredLabItems, ...filteredTicketItems],
                  initialFilter: "all",
                })
              }
              onAction={() =>
                setCatalogDrawer({
                  open: true,
                  title: t("stat_bugs", "Reports"),
                  items: [...filteredLabItems, ...filteredTicketItems],
                  initialFilter: "all",
                })
              }
            />
            {modGroups.map(renderModGroupCard)}
          </div>
        ) : activeTab === "lab" ? (
          <div className="flex flex-col gap-10 w-full animate-in fade-in slide-in-from-bottom-4 duration-500">
            {/* LANE 1: ACTIVE CRASH SIGNATURES (1 LEAD + TOP 7) */}
            <div className="flex flex-col gap-4 w-full">
              <CommandScreenSectionHeading
                title={t(
                  "mason_lab_active_lane_title",
                  "Active Diagnostic Signatures"
                )}
                subtitle={t(
                  "mason_lab_active_lane_sub",
                  "Deduplicated Tier 0 {Lab} crash & conflict reports ready for 1-click sandbox replication"
                )}
                icon={t("icon_warning", "warning")}
                iconColorClass={
                  activeLabSignatures.length > 0
                    ? "text-[var(--danger)]"
                    : "text-[var(--success)]"
                }
                onJump={() =>
                  setCatalogDrawer({
                    open: true,
                    title: t(
                      "mason_lab_active_lane_title",
                      "Active Diagnostic Signatures"
                    ),
                    items: activeLabSignatures,
                    initialFilter: "lab",
                  })
                }
              />
              <div className="sa-card-grid">
                <LiquidGlassAlertCard
                  icon={t("icon_science", "science")}
                  accentVar={
                    activeLabSignatures.length > 0
                      ? "var(--danger)"
                      : "var(--success)"
                  }
                  iconColorClass={
                    activeLabSignatures.length > 0
                      ? "text-[var(--danger)]"
                      : "text-[var(--success)]"
                  }
                  badgeIcon={t("icon_terminal", "terminal")}
                  badgeLabel={`${activeLabSignatures.length} ${t("active", "Active")}`}
                  overline={t("tab_lab_reports", "Lab Reports")}
                  title={t(
                    "mason_lab_active_lane_title",
                    "Active Diagnostic Signatures"
                  )}
                  description={t(
                    "mason_lab_active_lead_desc",
                    "Open any signature to load its exact Tier 0 loadout and scrubbed settings into your {Lab} Test Bench."
                  )}
                  actionIcon={t("icon_open_in_new", "open_in_new")}
                  actionLabel={`${t("view_all", "View All")} (${activeLabSignatures.length})`}
                  onClick={() =>
                    setCatalogDrawer({
                      open: true,
                      title: t(
                        "mason_lab_active_lane_title",
                        "Active Diagnostic Signatures"
                      ),
                      items: activeLabSignatures,
                      initialFilter: "lab",
                    })
                  }
                  onAction={() =>
                    setCatalogDrawer({
                      open: true,
                      title: t(
                        "mason_lab_active_lane_title",
                        "Active Diagnostic Signatures"
                      ),
                      items: activeLabSignatures,
                      initialFilter: "lab",
                    })
                  }
                />
                {activeLabSignatures.slice(0, 7).map((it) =>
                  renderUnifiedMasonItemCard({
                    item: it,
                    t,
                    onSelect: handleOpenUnifiedItem,
                  })
                )}
              </div>
            </div>

            {/* LANE 2: RESOLVED & DOCUMENTED SIGNATURES (1 LEAD + TOP 7) */}
            <div className="flex flex-col gap-4 w-full">
              <CommandScreenSectionHeading
                title={t(
                  "mason_lab_resolved_lane_title",
                  "Resolved & Documented Fixes"
                )}
                subtitle={t(
                  "mason_lab_resolved_lane_sub",
                  "Preserved root-cause notes and fixed version records (kept intact even after raw logs are slimmed)"
                )}
                icon={t("icon_check_circle", "check_circle")}
                iconColorClass="text-[var(--success)]"
                onJump={() =>
                  setCatalogDrawer({
                    open: true,
                    title: t(
                      "mason_lab_resolved_lane_title",
                      "Resolved & Documented Fixes"
                    ),
                    items: resolvedLabSignatures,
                    initialFilter: "resolved",
                  })
                }
              />
              <div className="sa-card-grid">
                <LiquidGlassAlertCard
                  icon={t("icon_check_circle", "check_circle")}
                  accentVar="var(--success)"
                  iconColorClass="text-[var(--success)]"
                  badgeIcon={t("icon_menu_book", "menu_book")}
                  badgeLabel={`${resolvedLabSignatures.length} ${t("ticket_status_resolved", "Resolved")}`}
                  overline={t("tab_lab_reports", "Lab Reports")}
                  title={t(
                    "mason_lab_resolved_lane_title",
                    "Resolved & Documented Fixes"
                  )}
                  description={t(
                    "mason_lab_resolved_lead_desc",
                    "Search your past root-cause notes and workaround solutions across previous {mod} and game versions."
                  )}
                  actionIcon={t("icon_open_in_new", "open_in_new")}
                  actionLabel={`${t("view_all", "View All")} (${resolvedLabSignatures.length})`}
                  onClick={() =>
                    setCatalogDrawer({
                      open: true,
                      title: t(
                        "mason_lab_resolved_lane_title",
                        "Resolved & Documented Fixes"
                      ),
                      items: resolvedLabSignatures,
                      initialFilter: "resolved",
                    })
                  }
                  onAction={() =>
                    setCatalogDrawer({
                      open: true,
                      title: t(
                        "mason_lab_resolved_lane_title",
                        "Resolved & Documented Fixes"
                      ),
                      items: resolvedLabSignatures,
                      initialFilter: "resolved",
                    })
                  }
                />
                {resolvedLabSignatures.slice(0, 7).map((it) =>
                  renderUnifiedMasonItemCard({
                    item: it,
                    t,
                    onSelect: handleOpenUnifiedItem,
                  })
                )}
              </div>
            </div>
          </div>
        ) : activeTab === "tickets" ? (
          <div className="flex flex-col gap-10 w-full animate-in fade-in slide-in-from-bottom-4 duration-500">
            {/* LANE 1: OPEN & INVESTIGATING TICKETS (1 LEAD + TOP 7) */}
            <div className="flex flex-col gap-4 w-full">
              <CommandScreenSectionHeading
                title={t("mason_qa_open_bugs_title", "Open Reports")}
                subtitle={t(
                  "mason_bugs_sub",
                  "Click any report to inspect diagnostics and reply in-drawer"
                )}
                icon={t("icon_support_agent", "support_agent")}
                iconColorClass={
                  openTickets.length > 0
                    ? "text-[var(--warning)]"
                    : "text-[var(--success)]"
                }
                onJump={() =>
                  setCatalogDrawer({
                    open: true,
                    title: t("mason_qa_open_bugs_title", "Open Reports"),
                    items: openTickets,
                    initialFilter: "tickets",
                  })
                }
              />
              <div className="sa-card-grid">
                <LiquidGlassAlertCard
                  icon={t("icon_support_agent", "support_agent")}
                  accentVar={
                    openTickets.length > 0 ? "var(--warning)" : "var(--success)"
                  }
                  iconColorClass={
                    openTickets.length > 0
                      ? "text-[var(--warning)]"
                      : "text-[var(--success)]"
                  }
                  badgeIcon={t("icon_bug_report", "bug_report")}
                  badgeLabel={`${openTickets.length} ${t("ticket_status_open", "Open")}`}
                  overline={t("support_tickets", "Support Tickets")}
                  title={t("mason_qa_open_bugs_title", "Open Reports")}
                  description={t(
                    "mason_tickets_open_lead_desc",
                    "{Citizen} bug reports targeting your Tier 0 {mods}. Open any ticket to reply directly or stage its attached environment in {Lab}."
                  )}
                  actionIcon={t("icon_open_in_new", "open_in_new")}
                  actionLabel={`${t("view_all", "View All")} (${openTickets.length})`}
                  onClick={() =>
                    setCatalogDrawer({
                      open: true,
                      title: t("mason_qa_open_bugs_title", "Open Reports"),
                      items: openTickets,
                      initialFilter: "tickets",
                    })
                  }
                  onAction={() =>
                    setCatalogDrawer({
                      open: true,
                      title: t("mason_qa_open_bugs_title", "Open Reports"),
                      items: openTickets,
                      initialFilter: "tickets",
                    })
                  }
                />
                {openTickets.slice(0, 7).map((it) =>
                  renderUnifiedMasonItemCard({
                    item: it,
                    t,
                    onSelect: handleOpenUnifiedItem,
                  })
                )}
              </div>
            </div>

            {/* LANE 2: CLOSED & RESOLVED TICKETS (1 LEAD + TOP 7) */}
            <div className="flex flex-col gap-4 w-full">
              <CommandScreenSectionHeading
                title={t("filter_closed", "Closed")}
                subtitle={t(
                  "mason_bugs_closed_sub",
                  "Resolved and dismissed {Mod} bug reports"
                )}
                icon={t("icon_done_all", "done_all")}
                iconColorClass="text-[var(--success)]"
                onJump={() =>
                  setCatalogDrawer({
                    open: true,
                    title: t("filter_closed", "Closed"),
                    items: closedTickets,
                    initialFilter: "tickets",
                  })
                }
              />
              <div className="sa-card-grid">
                <LiquidGlassAlertCard
                  icon={t("icon_done_all", "done_all")}
                  accentVar="var(--success)"
                  iconColorClass="text-[var(--success)]"
                  badgeIcon={t("icon_check_circle", "check_circle")}
                  badgeLabel={`${closedTickets.length} ${t("filter_closed", "Closed")}`}
                  overline={t("support_tickets", "Support Tickets")}
                  title={t("filter_closed", "Closed")}
                  description={t(
                    "mason_bugs_closed_sub",
                    "Resolved and dismissed {Mod} bug reports"
                  )}
                  actionIcon={t("icon_open_in_new", "open_in_new")}
                  actionLabel={`${t("view_all", "View All")} (${closedTickets.length})`}
                  onClick={() =>
                    setCatalogDrawer({
                      open: true,
                      title: t("filter_closed", "Closed"),
                      items: closedTickets,
                      initialFilter: "tickets",
                    })
                  }
                  onAction={() =>
                    setCatalogDrawer({
                      open: true,
                      title: t("filter_closed", "Closed"),
                      items: closedTickets,
                      initialFilter: "tickets",
                    })
                  }
                />
                {closedTickets.slice(0, 7).map((it) =>
                  renderUnifiedMasonItemCard({
                    item: it,
                    t,
                    onSelect: handleOpenUnifiedItem,
                  })
                )}
              </div>
            </div>
          </div>
        ) : (
          /* LOCAL RIG TELEMETRY VAULT TAB */
          <div className="sa-card-grid animate-in fade-in slide-in-from-bottom-4 duration-500">
            <LiquidGlassAlertCard
              icon={t("icon_hard_drive", "hard_drive")}
              accentVar="var(--accent)"
              iconColorClass="text-[var(--accent)]"
              badgeIcon={t("icon_keep", "keep")}
              badgeLabel={`${rigStats.pinned_count} ${t("pinned", "Pinned")}`}
              overline={t("mason_rig_vault_status_label", "Local Rig Vault")}
              title={`${formatMbShort(rigStats.total_bytes)} / ${rigStats.rules.max_storage_mb >= 1024 ? `${(rigStats.rules.max_storage_mb / 1024).toFixed(0)} GB` : `${rigStats.rules.max_storage_mb} MB`}`}
              description={t(
                "mason_rig_vault_lead_desc",
                "Keep Zero-PII reports and troubleshooting notes on your own rig with automatic SSD caps and raw-log slimming."
              )}
              actionIcon={t("icon_tune", "tune")}
              actionLabel={t(
                "mason_qa_ssd_purge_title",
                "SSD Vault & Purge Rules"
              )}
              onClick={() => setIsSsdVaultModalOpen(true)}
              onAction={() => setIsSsdVaultModalOpen(true)}
            />

            {rigCapsules.length === 0 ? (
              <LiquidGlassAlertCard
                icon={t("icon_download", "download")}
                accentVar="var(--accent)"
                iconColorClass="text-[var(--accent)]"
                badgeIcon={t("icon_cloud_download", "cloud_download")}
                badgeLabel={t("sync", "Sync")}
                overline={t("mason_hub_title", "{Mason} Workshop")}
                title={t(
                  "mason_rig_vault_empty_title",
                  "No Reports Synced to Local Rig Yet"
                )}
                description={t(
                  "mason_rig_vault_empty_sub",
                  "Sync Spoke telemetry to archive full diagnostics locally under your SSD purge rules."
                )}
                actionIcon={t("icon_download", "download")}
                actionLabel={t("mason_btn_sync_to_rig", "Sync Reports to Rig")}
                onClick={() => {
                  void handleSyncAllToRig();
                }}
                onAction={() => {
                  void handleSyncAllToRig();
                }}
              />
            ) : rigUnifiedItems.length === 0 ? (
              <EmptyState
                icon={t("icon_search_off", "search_off")}
                title={t("no_matches", "No matches found")}
                className="col-span-full py-12"
              />
            ) : (
              rigUnifiedItems.map((it) =>
                renderUnifiedMasonItemCard({
                  item: it,
                  t,
                  onSelect: handleOpenUnifiedItem,
                })
              )
            )}
          </div>
        )}

        {/* GROUPED / VIEW ALL CATALOG SIDE PANEL (z-[39000]) */}
        <MasonCatalogListSidePanel
          isOpen={catalogDrawer.open}
          onClose={() => setCatalogDrawer((prev) => ({ ...prev, open: false }))}
          title={catalogDrawer.title}
          subtitle={catalogDrawer.subtitle}
          items={catalogDrawer.items}
          initialFilter={catalogDrawer.initialFilter}
          onSelectItem={handleOpenUnifiedItem}
        />

        {/* INDIVIDUAL LAB TELEMETRY & REPLICATION INSPECTOR (z-[40500]) */}
        <MasonTelemetryInspectorSidePanel
          item={activeLabItem}
          rigCapsule={activeRigMatch}
          onClose={() => setActiveLabItem(null)}
          onSaveTroubleshooting={handleSaveTroubleshooting}
          onTogglePinRig={handleTogglePinRig}
        />

        {/* INDIVIDUAL SUPPORT TICKET DOSSIER (z-[40000] + 1-Click Repro Bridge) */}
        {selectedTicket && (
          <TicketDossierSidePanel
            isOpen={Boolean(selectedTicket)}
            onClose={() => setSelectedTicket(null)}
            ticket={selectedTicket}
            isReadOnly={false}
            canReply={true}
            availableActions={["RESOLVED", "REJECTED", "ESCALATED", "PENDING"]}
            onTakeAction={handleTakeTicketAction}
            onEditMetadata={onEditMetadata}
            onReplyAdded={(newMetadata) => {
              setSelectedTicket({ ...selectedTicket, metadata: newMetadata });
            }}
          />
        )}

        {/* Quick Floating Replicate Action when viewing a Ticket that has a Tier 0 Repro Envelope */}
        {selectedTicket?.metadata?.repro_envelope && (
          <div className="fixed bottom-6 right-6 z-[40200]">
            <ActionButton
              variant="accent"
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
