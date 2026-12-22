import { useState, useEffect, useMemo, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { isDesktop } from "../../utils/envUtils";
import { CustomClassificationDropdown } from "../SharedRegistry";
import { supabase } from "../../supabase";
import { useLexicon } from "../../LexiconContext";
import { useStore } from "../../store";
import { logArchitectAction, computeAuditDiff } from "../../lib/audit";
import {
  ActionButton,
  ActionPill,
  SidePanel,
  CustomDropdown,
  GameVersionMultiSelect,
  CustomComplianceDropdown,
  CustomDatePicker,
  EmptyState,
  PanelHeaderGroup,
  PanelHeaderButton,
  VAULT_CHIP_CLASS,
  isScriptExtension,
  isModBinaryExtension,
  resolveModHighlanderSlot,
} from "../../shared";
import {
  ElevatedHubLayout,
  HubOverviewLanding,
  HubOverviewSection,
  formatOverviewTabMeta,
  SidePanelTitleInput,
  SidePanelPillToggle,
} from "../../components/layouts/ElevatedHubLayout";
import type { HubOverviewQuickAction } from "../../components/layouts/ElevatedHubLayout";
import { CommandScreenSectionHeading } from "../SharedCommandScreenLayout";
import { UniversalCard } from "../../components/universal/UniversalCard";
import { ArtifactCard } from "../../shared-components/Cards";
import { MasonStatusDropdown } from "../../views/MasonHub";
import { LiquidGlassAlertCard } from "../../components/BlueprintPatchReadiness";
import {
  LabVerificationGate,
  checkDnaHashVerification,
  recordVerifiedCertificate,
  verifyKnownTier0CloudHashes,
} from "../../components/LabVerificationGate";
import { buildFamilyHierarchy } from "../../components/artifact-studio/artifactStudioUtils";
import {
  isStrictTier0Value,
  invalidateNexusCatalogCache,
} from "../../utils/nexusCatalogStats";
import { isValidEnrolledEdgeManifestUrl } from "../../utils/modSyncAndStatus";
import { detectEdgeManifestMetadataDrift } from "../../utils/edgeMetadataDrift";
import {
  ArtifactWorkspace,
  StudioTabId,
  formatDisplayHash,
  isUuid,
} from "../../components/ArtifactStudioTabs";
import { StaticPollingGuideSidePanel } from "../../side-panels/StaticPollingGuideSidePanel";
import { GuidedReleaseWizardSidePanel } from "../../side-panels/GuidedReleaseWizardSidePanel";
import { GuidedRecipeGallerySidePanel } from "../../side-panels/GuidedRecipeGallerySidePanel";
import { VirtualArchiveExplorerSidePanel } from "../../side-panels/VirtualArchiveExplorerSidePanel";
import { StructuredTableStudioSidePanel } from "../../side-panels/StructuredTableStudioSidePanel";
import { TextureAndAudioStudioSidePanel } from "../../side-panels/TextureAndAudioStudioSidePanel";
import { Mesh3dAndSwatchStudioSidePanel } from "../../side-panels/Mesh3dAndSwatchStudioSidePanel";
import { ModularInstallerStudioSidePanel } from "../../side-panels/ModularInstallerStudioSidePanel";
import { ModCreationStudioSidePanel } from "../../side-panels/ModCreationStudioSidePanel";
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
import TicketDossierSidePanel from "../../side-panels/TicketDossierSidePanel";
import {
  MasonCatalogListSidePanel,
  MasonSsdVaultAndPurgeSidePanel,
  MasonTelemetryInspectorSidePanel,
  renderUnifiedMasonItemCard,
  type UnifiedMasonTelemetryItem,
} from "../../side-panels/MasonTelemetrySidePanels";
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

export type MasonWorkshopModsTabId = "overview" | "artifacts" | "registry";
type LegacyMasonViewTabId =
  | MasonWorkshopModsTabId
  | "issues"
  | "sandbox"
  | "metadata"
  | "nexus"
  | "flagged";

function normalizeMasonModsHubTab(raw?: LegacyMasonViewTabId): MasonWorkshopModsTabId {
  if (!raw || raw === "overview" || raw === "issues" || raw === "flagged") return "overview";
  if (raw === "artifacts" || raw === "sandbox") return "artifacts";
  if (raw === "registry" || raw === "metadata" || raw === "nexus") return "registry";
  return "overview";
}

function formatMbShort(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function MasonSandbox({
  masonId,
  masonName,
  isVerifiedMason = true,
  initialSandboxMod,
  initialActiveModId,
  onClearActiveMod,
  initialViewTab,
  onClear,
  onEditMetadata,
  vaultPath,
}: {
  masonId: string;
  masonName?: string;
  isVerifiedMason?: boolean;
  initialSandboxMod?: any;
  initialActiveModId?: string | null;
  onClearActiveMod?: () => void;
  initialViewTab?: LegacyMasonViewTabId;
  onClear?: any;
  onOpenInProtocols?: (mod: any) => void;
  onEditMetadata?: (hash: string) => void;
  vaultPath?: string;
}) {
  const { t } = useLexicon();
  const activeGameSchema = useStore((s) => s.activeGameSchema);
  const activeWorkspaceId = useStore((s) => s.activeWorkspaceId) || "global";
  const modCategories = useStore((s) => s.modCategories);
  const requireMasonLabTest = activeGameSchema?.lab_verification?.require_for_mason_publish !== false;

  const [activeMod, setActiveMod] = useState<any>(initialSandboxMod || null);
  const [editorMode, setEditorMode] = useState<"sandbox" | "registry">("sandbox");
  const [isActiveModLabVerified, setIsActiveModLabVerified] = useState<boolean>(false);
  const [sandboxMods, setSandboxMods] = useState<any[]>([]);
  const [existingMods, setExistingMods] = useState<any[]>([]);
  const [edgeManifestRows, setEdgeManifestRows] = useState<any[]>([]);
  const [softFlaggedTier0Mods, setSoftFlaggedTier0Mods] = useState<any[]>([]);
  const [complianceFlags, setComplianceFlags] = useState<MasonComplianceFlagRecord[]>([]);
  const [dmcaNotices, setDmcaNotices] = useState<MasonDmcaNoticeRecord[]>([]);
  const [selectedComplianceFlag, setSelectedComplianceFlag] =
    useState<MasonComplianceFlagRecord | null>(null);
  const [selectedDmcaNotice, setSelectedDmcaNotice] =
    useState<MasonDmcaNoticeRecord | null>(null);
  const [existingHashes, setExistingHashes] = useState<Set<string>>(new Set());
  const [hashToModMap, setHashToModMap] = useState<Map<string, any>>(new Map());
  const [cloudRelRows, setCloudRelRows] = useState<any[]>([]);
  const [openTicketMap, setOpenTicketMap] = useState<Map<string, any[]>>(new Map());

  // Unified Lab Telemetry & Support Tickets State (Issues Tab)
  const [labItems, setLabItems] = useState<UnifiedMasonTelemetryItem[]>([]);
  const [ticketItems, setTicketItems] = useState<UnifiedMasonTelemetryItem[]>([]);
  const [rawTicketsById, setRawTicketsById] = useState<Record<string, any>>({});
  const [rigCapsules, setRigCapsules] = useState<MasonRigTelemetryCapsule[]>([]);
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
  const [activeLabItem, setActiveLabItem] = useState<UnifiedMasonTelemetryItem | null>(null);
  const [selectedTicket, setSelectedTicket] = useState<any | null>(null);
  const [isSsdVaultModalOpen, setIsSsdVaultModalOpen] = useState(false);
  const [telemetryDrawer, setTelemetryDrawer] = useState<{
    open: boolean;
    title: string;
    subtitle?: string;
    items: UnifiedMasonTelemetryItem[];
    initialFilter?: "all" | "lab" | "tickets" | "resolved";
  }>({ open: false, title: "", items: [] });

  // View All Lane Drawers for {Mods}, Registry, and Unified Issues
  const [laneDrawer, setLaneDrawer] = useState<{
    open: boolean;
    lane:
      | "artifacts_sandbox"
      | "artifacts_nexus"
      | "artifacts_edge"
      | "registry_sandbox"
      | "registry_nexus"
      | "registry_edge"
      | "issues_open"
      | "issues_resolved"
      | "issues_closed";
    title: string;
    subtitle: string;
  } | null>(null);
  const [laneDrawerSearch, setLaneDrawerSearch] = useState("");

  const [isCommitting, setIsCommitting] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  const [groupFamilies, setGroupFamilies] = useState<boolean>(true);
  const [studioTab, setStudioTab] = useState<StudioTabId>("overview");
  const [relinkTriggerCount, setRelinkTriggerCount] = useState(0);
  const [familyRefreshTick, setFamilyRefreshTick] = useState(0);
  const [searchTerm, setSearchTerm] = useState("");
  const [activeCategory, setActiveCategory] = useState("ALL");
  const [activeSubType, setActiveSubType] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [hubTab, setHubTab] = useState<MasonWorkshopModsTabId>(
    normalizeMasonModsHubTab(initialViewTab)
  );
  const [confirmPurge, setConfirmPurge] = useState(false);
  const [isEditorOpen, setIsEditorOpen] = useState(!!initialSandboxMod);
  const [isCreationStudioOpen, setIsCreationStudioOpen] = useState(false);
  const [topStackedDrawer, setTopStackedDrawer] = useState<"creation" | "metadata">("metadata");
  const [isStaticGuideOpen, setIsStaticGuideOpen] = useState(false);
  const [isGuidedWizardOpen, setIsGuidedWizardOpen] = useState(false);
  const [guidedWizardMetadataOnly, setGuidedWizardMetadataOnly] = useState(false);
  const [isRecipeGalleryOpen, setIsRecipeGalleryOpen] = useState(false);
  const [isArchiveClonerOpen, setIsArchiveClonerOpen] = useState(false);
  const [suggestedCloneProjectName, setSuggestedCloneProjectName] = useState<string | undefined>(
    undefined
  );
  const [isTableStudioOpen, setIsTableStudioOpen] = useState(false);
  const [tableStudioTargetPath, setTableStudioTargetPath] = useState<string | undefined>(undefined);
  const [isTexAudioStudioOpen, setIsTexAudioStudioOpen] = useState(false);
  const [texAudioTargetPath, setTexAudioTargetPath] = useState<string | undefined>(undefined);
  const [isMesh3dStudioOpen, setIsMesh3dStudioOpen] = useState(false);
  const [mesh3dTargetPath, setMesh3dTargetPath] = useState<string | undefined>(undefined);
  const [isModularInstallerOpen, setIsModularInstallerOpen] = useState(false);

  useEffect(() => {
    void onClearActiveMod;
    if (initialViewTab) setHubTab(normalizeMasonModsHubTab(initialViewTab));
  }, [initialViewTab, onClearActiveMod]);

  useEffect(() => {
    if (!activeMod?.hash) {
      setIsActiveModLabVerified(false);
      return;
    }
    checkDnaHashVerification(activeMod.hash).then((res) => {
      setIsActiveModLabVerified(res.verified);
    });
  }, [activeMod?.hash]);

  const fetchStaticEdgeManifests = useCallback(async () => {
    if (!vaultPath || !isDesktop()) {
      setEdgeManifestRows([]);
      return;
    }
    try {
      const gameId = String(activeGameSchema?.id || activeWorkspaceId || "").trim();
      const rows = await invoke<any[]>("get_all_edge_manifests", {
        vaultPath,
        gameId: gameId && gameId !== "global" ? gameId : null,
      });
      setEdgeManifestRows(Array.isArray(rows) ? rows : []);
    } catch {
      setEdgeManifestRows([]);
    }
  }, [vaultPath, activeGameSchema?.id, activeWorkspaceId]);

  // Post-Dev.21 Audit §2.3: periodically re-read the locally cached Static Edge poll results so out-of-band
  // manifest edits surface as Metadata Drift without requiring the creator to reopen the Workshop.
  useEffect(() => {
    if (!vaultPath || !isDesktop()) return;
    const timer = window.setInterval(() => {
      void fetchStaticEdgeManifests();
    }, 10 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [vaultPath, fetchStaticEdgeManifests]);

  const refreshRigVault = useCallback(async () => {
    const vaultRes = await loadMasonRigTelemetryVault(activeWorkspaceId);
    setRigCapsules(vaultRes.capsules);
    setRigStats(vaultRes.stats);
    return vaultRes;
  }, [activeWorkspaceId]);

  const fetchExistingMods = async () => {
    await fetchStaticEdgeManifests();
    const rigData = await refreshRigVault().catch(() => null);
    const rigBySource = new Map<string, MasonRigTelemetryCapsule>();
    for (const cap of rigData?.capsules || []) {
      rigBySource.set(`${cap.source_kind}:${cap.source_id}`, cap);
      if (cap.signature_hash) {
        rigBySource.set(`sig:${cap.mod_id}:${cap.signature_hash}`, cap);
      }
    }

    if (!isVerifiedMason) return;
    const {
      data: { user },
    } = await supabase.auth.getUser().catch(() => ({ data: { user: null } }));
    const [{ data }, fetchedComplianceFlags, fetchedDmcaNotices] = await Promise.all([
      supabase
        .from("mods")
        .select("*, mod_versions(id, dna_hash, version_label, game_version)")
        .eq("mason_id", masonId)
        .eq("compliance_tier", 0)
        .order("name"),
      fetchMasonComplianceFlags().catch(() => [] as MasonComplianceFlagRecord[]),
      fetchMasonDmcaNotices().catch(() => [] as MasonDmcaNoticeRecord[]),
    ]);
    setComplianceFlags(fetchedComplianceFlags || []);
    setDmcaNotices(fetchedDmcaNotices || []);
    if (data) {
      const blockedSandboxCloudStatuses = new Set([
        "unverified",
        "unknown",
        "local",
        "obsolete",
        "blacklisted",
        "quarantined",
        "rejected",
        "malware_pending",
      ]);
      const validCloudMods = data.filter((m: any) => {
        if (!isStrictTier0Value(m?.compliance_tier)) return false;
        if (m?.has_pending_flag === true) return false;
        const sLower = String(m?.status || "").toLowerCase().trim();
        if (!sLower || blockedSandboxCloudStatuses.has(sLower)) return false;
        return true;
      });
      setExistingMods(validCloudMods);
      setSoftFlaggedTier0Mods(
        data.filter((m: any) => isStrictTier0Value(m?.compliance_tier) && m?.has_pending_flag === true)
      );
      const hashes = new Set<string>();
      const hMap = new Map<string, any>();
      const myModIds: string[] = [];
      const modById = new Map<string, any>();
      data.forEach((m) => {
        myModIds.push(m.id);
        modById.set(String(m.id), m);
        if (m.mod_versions) {
          m.mod_versions.forEach((v: any) => {
            if (v.dna_hash) {
              hashes.add(v.dna_hash);
              hMap.set(v.dna_hash, m);
            }
          });
        }
      });
      setExistingHashes(hashes);
      setHashToModMap(hMap);

      let nextLabItems: UnifiedMasonTelemetryItem[] = [];
      if (myModIds.length > 0) {
        const [{ data: rels }, { data: allTicketRows }, labRes] = await Promise.all([
          supabase
            .from("mod_relationships")
            .select("id, parent_id, child_id, relationship_type")
            .in("parent_id", myModIds),
          supabase
            .from("sanctuary_tickets")
            .select("*")
            .order("created_at", { ascending: false })
            .limit(300),
          supabase
            .from("homestead_lab_logs")
            .select("*, mod_versions(version_label, game_version, dna_hash)")
            .in("mod_id", myModIds)
            .order("created_at", { ascending: false })
            .limit(300),
        ]);
        if (rels) setCloudRelRows(rels);

        let labRows: any[] | null = labRes.data as any;
        if (labRes.error && !labRows) {
          const fb = await supabase
            .from("homestead_lab_logs")
            .select("*")
            .in("mod_id", myModIds)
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
          const modObj = modById.get(String(row.mod_id));
          if (!modObj) continue;
          const mv = Array.isArray(row.mod_versions) ? row.mod_versions[0] : row.mod_versions;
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
          const gameVer = mv?.game_version || meta.reproEnvelope?.game_version || "";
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
              meta.masonResolutionNote || rigMatch?.mason_resolution_note || "",
            fixedInVersion: meta.fixedInVersion || rigMatch?.fixed_in_version || "",
            reproEnvelope: meta.reproEnvelope || rigMatch?.repro_envelope || null,
            rawLogText: row.log_text || rigMatch?.raw_log_text || row.log_snippet || null,
            rawLogSlimmed: meta.rawLogPruned,
            isPinnedOnRig: Boolean(rigMatch?.is_pinned),
            isUrgent: meta.occurrenceCount >= 5,
            createdAt: row.created_at || new Date().toISOString(),
            updatedAt: row.last_seen_at || row.created_at || new Date().toISOString(),
            rawRow: row,
          });
        }
        nextLabItems = Array.from(dedupedLabMap.values());
        setLabItems(nextLabItems);

        const nextTicketsMap: Record<string, any> = {};
        const nextTicketItems: UnifiedMasonTelemetryItem[] = [];
        const tMap = new Map<string, any[]>();
        const myIdSet = new Set(myModIds.map(String));
        const activeOpenTicketStatuses = new Set([
          "new",
          "open",
          "pending",
          "escalated",
          "investigating",
        ]);

        for (const tk of allTicketRows || []) {
          const targetId = String(tk.target_mod_id || tk.metadata?.target_mod_id || "");
          const stLow = String(tk.status || "").toLowerCase();
          if (targetId && myIdSet.has(targetId) && activeOpenTicketStatuses.has(stLow)) {
            const arr = tMap.get(targetId) || [];
            arr.push(tk);
            tMap.set(targetId, arr);
          }

          const typeStr = String(tk.ticket_type || tk.category || "").toLowerCase();
          if (
            (!typeStr.includes("bug") && !typeStr.includes("artifact")) ||
            typeStr.includes("os")
          ) {
            continue;
          }
          const targetUser = tk.metadata?.target_user_id;
          const targetMason = tk.metadata?.target_mason;
          const ticketMasonId = tk.metadata?.mason_id;
          const belongsToMason =
            (user?.id &&
              (targetUser === user.id ||
                targetMason === user.id ||
                ticketMasonId === user.id)) ||
            (masonId &&
              (targetUser === masonId ||
                targetMason === masonId ||
                ticketMasonId === masonId)) ||
            (targetId && myIdSet.has(targetId));
          if (!belongsToMason) continue;

          const resolvedModName = targetId
            ? modById.get(targetId)?.name ||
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
            tk.metadata?.repro_envelope && typeof tk.metadata.repro_envelope === "object"
              ? tk.metadata.repro_envelope
              : null;
          nextTicketItems.push({
            uid: `ticket:${tk.id}`,
            kind: "support_ticket",
            id: String(tk.id),
            modId: targetId || "general_support",
            modName: getCleanModBaseName(resolvedModName),
            modVersion: reproEnv?.target_mod?.version_label || "",
            gameVersion: reproEnv?.game_version || "",
            signatureHash: tk.metadata?.signature_hash || `#${String(tk.id).slice(0, 8)}`,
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
                stLow === "escalated"
            ),
            createdAt: tk.created_at || new Date().toISOString(),
            updatedAt: tk.updated_at || tk.created_at || new Date().toISOString(),
            rawRow: cleanTicket,
          });
        }
        setOpenTicketMap(tMap);
        setRawTicketsById(nextTicketsMap);
        setTicketItems(nextTicketItems);
      } else {
        setLabItems([]);
        setTicketItems([]);
        setOpenTicketMap(new Map());
      }
    }
  };

  useEffect(() => {
    fetchExistingMods();
  }, [masonId, isVerifiedMason]);

  useEffect(() => {
    const handleCatalogRefresh = () => {
      fetchExistingMods();
    };
    window.addEventListener("sanctuary-compliance-updated", handleCatalogRefresh);
    window.addEventListener("sanctuary-content-flagged", handleCatalogRefresh);
    return () => {
      window.removeEventListener("sanctuary-compliance-updated", handleCatalogRefresh);
      window.removeEventListener("sanctuary-content-flagged", handleCatalogRefresh);
    };
  }, [masonId, isVerifiedMason]);

  // Open a specific Cloud mod when navigated via initialActiveModId
  useEffect(() => {
    if (initialActiveModId && existingMods.length > 0) {
      const found = existingMods.find(
        (m) =>
          m.id === initialActiveModId ||
          (m.mod_versions && m.mod_versions.some((v: any) => v.dna_hash === initialActiveModId))
      );
      if (found) {
        openCloudMod(found);
      }
      if (onClear) onClear();
    }
  }, [initialActiveModId, existingMods]);

  const hydrateSandboxModRecord = (mod: any) => {
    const matchedCloudMod = mod.hash ? hashToModMap.get(mod.hash) : null;
    const savedAll = JSON.parse(localStorage.getItem("sanctuary_sandbox_configs") || "{}");
    const saved = (mod.hash && savedAll[mod.hash]) || {};
    setEditorMode("sandbox");
    if (matchedCloudMod) {
      setActiveMod({
        ...matchedCloudMod,
        ...saved,
        ...mod,
        id: matchedCloudMod.id,
        linked_target_mod_id: matchedCloudMod.id,
        name: saved.name || matchedCloudMod.name || mod.name,
        physical_path: mod.physical_path || mod.name,
        category_override:
          saved.category_override || mod.category_override || matchedCloudMod.category_override,
        sub_type: saved.sub_type || mod.sub_type || matchedCloudMod.sub_type,
        description: saved.description || mod.description || matchedCloudMod.description,
        image_url: saved.image_url || mod.image_url || matchedCloudMod.image_url,
        url: saved.url || mod.url || matchedCloudMod.url,
        latest_version:
          saved.latest_version || mod.latest_version || matchedCloudMod.latest_version,
        compatible_versions: saved.compatible_versions?.length
          ? saved.compatible_versions
          : mod.compatible_versions?.length
            ? mod.compatible_versions
            : matchedCloudMod.compatible_versions,
        folder_structure: saved.folder_structure?.length
          ? saved.folder_structure
          : mod.folder_structure?.length
            ? mod.folder_structure
            : matchedCloudMod.folder_structure,
        mod_versions: matchedCloudMod.mod_versions,
      });
    } else {
      const resolvedLinkedUuid =
        saved.linked_target_mod_id && isUuid(saved.linked_target_mod_id)
          ? saved.linked_target_mod_id
          : saved.id && isUuid(saved.id)
            ? saved.id
            : mod.linked_target_mod_id && isUuid(mod.linked_target_mod_id)
              ? mod.linked_target_mod_id
              : mod.id && isUuid(mod.id)
                ? mod.id
                : undefined;
      setActiveMod({
        ...mod,
        ...saved,
        id: resolvedLinkedUuid,
        linked_target_mod_id: resolvedLinkedUuid || null,
        physical_path: mod.physical_path || mod.name,
      });
    }
    setConfirmPurge(false);
  };

  const openSandboxMod = (mod: any, openInRelink = false) => {
    hydrateSandboxModRecord(mod);
    setStudioTab("overview");
    setTopStackedDrawer("metadata");
    setIsEditorOpen(true);
    if (openInRelink) {
      setRelinkTriggerCount((c) => c + 1);
    }
  };

  const openSandboxInCreationStudio = (mod: any) => {
    hydrateSandboxModRecord(mod);
    setTopStackedDrawer("creation");
    setIsCreationStudioOpen(true);
  };

  const openGuidedWizardForMod = (targetMod?: any, metadataOnly = false) => {
    const chosen =
      targetMod ||
      activeMod ||
      sandboxMods[0] ||
      existingMods[0] ||
      null;
    if (chosen) {
      if (chosen._isLocalSandbox || (!isUuid(chosen.id) && chosen.physical_path)) {
        hydrateSandboxModRecord(chosen);
      } else if (isUuid(chosen.id)) {
        setActiveMod(chosen);
      } else {
        setActiveMod(chosen);
      }
    }
    setGuidedWizardMetadataOnly(metadataOnly);
    setIsGuidedWizardOpen(true);
  };

  const openStaticEdgeMod = (edgeItem: any) => {
    if (edgeItem?._matchedCloudMod && isUuid(edgeItem._matchedCloudMod.id)) {
      openCloudMod({
        ...edgeItem._matchedCloudMod,
        static_manifest_url:
          edgeItem.static_manifest_url ||
          edgeItem.manifest_url ||
          edgeItem._matchedCloudMod.static_manifest_url,
        manifest_url:
          edgeItem.manifest_url || edgeItem._matchedCloudMod.manifest_url,
      });
      return;
    }
    if (edgeItem?._matchedSandboxMod) {
      openSandboxMod({
        ...edgeItem._matchedSandboxMod,
        static_manifest_url: edgeItem.static_manifest_url || edgeItem.manifest_url,
        manifest_url: edgeItem.manifest_url,
      });
      return;
    }
    setEditorMode("sandbox");
    const savedAll = JSON.parse(localStorage.getItem("sanctuary_sandbox_configs") || "{}");
    const saved =
      (edgeItem.hash && savedAll[edgeItem.hash]) ||
      (edgeItem.artifact_id && savedAll[edgeItem.artifact_id]) ||
      {};
    setActiveMod({
      ...edgeItem,
      ...saved,
      id: isUuid(edgeItem.id) ? edgeItem.id : undefined,
      linked_target_mod_id: isUuid(edgeItem.id) ? edgeItem.id : null,
      linked_target_edge_id: edgeItem.artifact_id || edgeItem.id,
      setup_choice_completed: true,
      static_manifest_url: edgeItem.static_manifest_url || edgeItem.manifest_url || "",
      manifest_url: edgeItem.manifest_url || edgeItem.static_manifest_url || "",
    });
    setStudioTab("rules");
    setTopStackedDrawer("metadata");
    setIsEditorOpen(true);
  };

  const openCloudMod = (mod: any) => {
    setEditorMode("registry");
    const versionHashes = new Set<string>(
      Array.isArray(mod.mod_versions)
        ? mod.mod_versions.map((v: any) => v?.dna_hash).filter(Boolean)
        : []
    );
    if (mod.hash) versionHashes.add(mod.hash);

    const savedAll = JSON.parse(
      localStorage.getItem("sanctuary_sandbox_configs") || "{}"
    );
    const matchedSandbox = sandboxMods.find((sm: any) => {
      const smSaved = (sm.hash && savedAll[sm.hash]) || {};
      return (
        (sm.hash && versionHashes.has(sm.hash)) ||
        (sm.id && mod.id && String(sm.id) === String(mod.id)) ||
        (smSaved.linked_target_mod_id &&
          mod.id &&
          String(smSaved.linked_target_mod_id) === String(mod.id)) ||
        (smSaved.id && mod.id && String(smSaved.id) === String(mod.id))
      );
    });
    const storeMods = useStore.getState().modList || [];
    const matchedVault = storeMods.find(
      (vm: any) =>
        !vm?.isVirtual &&
        ((vm?.hash && versionHashes.has(vm.hash)) ||
          (vm?.dbId && mod.id && String(vm.dbId) === String(mod.id)))
    );

    const resolvedHash =
      mod.hash ||
      matchedSandbox?.hash ||
      matchedVault?.hash ||
      mod.mod_versions?.[0]?.dna_hash ||
      "";
    const resolvedPhysicalPath =
      mod.physical_path ||
      matchedSandbox?.physical_path ||
      matchedSandbox?.name ||
      matchedVault?.physical_path ||
      matchedVault?.name ||
      mod.name;

    const savedById = (mod.id && savedAll[mod.id]) || {};
    const savedByHash = (resolvedHash && savedAll[resolvedHash]) || {};

    setActiveMod({
      ...savedByHash,
      ...savedById,
      ...mod,
      hash: resolvedHash || mod.hash,
      physical_path: resolvedPhysicalPath,
      static_manifest_url:
        mod.static_manifest_url ||
        mod.manifest_url ||
        savedById.static_manifest_url ||
        savedByHash.static_manifest_url ||
        "",
    });
    setStudioTab("overview");
    setIsEditorOpen(true);
    setConfirmPurge(false);
  };

  const parseCsvList = (val: any): string[] => {
    if (Array.isArray(val)) return val.map((v) => String(v).trim()).filter(Boolean);
    if (typeof val === "string") return val.split(",").map((v) => v.trim()).filter(Boolean);
    return [];
  };

  const fetchSandboxMods = async (): Promise<any[]> => {
    if (!vaultPath) {
      setIsLoading(false);
      return [];
    }
    try {
      setIsLoading(true);
      const mods = await invoke<any[]>("scan_sandbox", { vaultPath });
      setSandboxMods(mods);
      return mods;
    } catch (e) {
      console.error(e);
      return [];
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (initialSandboxMod) {
      openSandboxMod(initialSandboxMod);
    }
    fetchSandboxMods();
  }, [initialSandboxMod, vaultPath]);

  const handleImportToSandbox = async () => {
    if (!vaultPath) {
      useStore.getState().pushStatus(t("auto_vault_path_not_30", "{Vault} path not set"), "error");
      return;
    }

    try {
      setIsImporting(true);
      const selected = await open({
        multiple: true,
        filters: [
          {
            name: t("sandbox_import_filter_name", "{Mods} & Configs"),
            extensions: [
              ...(useStore.getState().activeGameSchema?.extensions?.supported?.map((e: string) =>
                e.replace(".", "")
              ) || []),
              "zip",
              "txt",
              "js",
              "ts",
              "xml",
              "json",
              "cfg",
              "ini",
              "html",
              "css",
            ],
          },
        ],
      });

      if (!selected || (Array.isArray(selected) && selected.length === 0)) {
        setIsImporting(false);
        return;
      }

      const files = Array.isArray(selected) ? selected : [selected];
      const importedCount = await invoke<number>("import_to_sandbox", { files, vaultPath });

      useStore
        .getState()
        .pushStatus(
          t("sandbox_imported_count_toast", "Imported {0} file(s) to Sandbox!").replace(
            "{0}",
            String(importedCount)
          ),
          "success"
        );
      await fetchSandboxMods();
    } catch (err: any) {
      console.error(err);
      useStore
        .getState()
        .pushStatus(
          `${t("alert_error", "Error: ")}${err.message || String(err)}`,
          "error"
        );
    } finally {
      setIsImporting(false);
    }
  };

  const handleExportRelease = async () => {
    if (!activeMod) {
      useStore.getState().pushStatus(t("auto_no_valid_sandbox_45", "No valid sandbox {mod}"), "error");
      return;
    }
    setIsCommitting(true);
    try {
      let previousHashes: string[] = [
        ...parseCsvList(activeMod.previous_hashes_str),
        ...(Array.isArray(activeMod.local_versions)
          ? activeMod.local_versions
            .map((v: any) => v.dna_hash)
            .filter((h: string) => h && h !== activeMod.hash)
          : []),
        ...(Array.isArray(activeMod._olderVersions)
          ? activeMod._olderVersions.map((ov: any) => ov.hash).filter(Boolean)
          : []),
      ];
      previousHashes = Array.from(new Set(previousHashes.filter(Boolean)));

      if (activeMod.id && isVerifiedMason) {
        try {
          const { data: verData } = await supabase
            .from("mod_versions")
            .select("dna_hash")
            .eq("mod_id", activeMod.id);
          if (verData) {
            const dbHashes = verData.map((v: any) => v.dna_hash).filter(Boolean);
            previousHashes = Array.from(new Set([...previousHashes, ...dbHashes]));
          }
        } catch { }
      }

      const safeNameSlug = ((activeMod.name || "mod").split(/[\\/]/).pop() || "mod")
        .replace(/\.[^/.]+$/, "")
        .replace(/[^a-zA-Z0-9_-]/g, "_");
      const versionStr = (activeMod.latest_version || "1.0.0").trim();
      const customManifestUrl = (
        activeMod.static_manifest_url ||
        activeMod.manifest_url ||
        ""
      ).trim();
      const customDownloadUrl =
        (activeMod.download_url || activeMod.url || "").trim() ||
        (customManifestUrl
          ? customManifestUrl.replace(
            /\/manifest\.json$/i,
            `/${safeNameSlug}_v${versionStr.replace(/^v/i, "")}.zip`
          )
          : `https://example.com/${safeNameSlug}_v${versionStr.replace(/^v/i, "")}.zip`);

      const changelogLines =
        typeof activeMod.changelog_cache === "string" && activeMod.changelog_cache.trim()
          ? activeMod.changelog_cache
            .split(/\r?\n/)
            .map((l: string) => l.trim())
            .filter(Boolean)
          : [t("edge_initial_release", "Initial Release")];

      const injectedFolders = parseCsvList(activeMod.injected_folders_str || activeMod.folder_structure);
      const localCollections = parseCsvList(activeMod.collections_str);
      const localFlavors = parseCsvList(activeMod.flavors_str);
      const requiredDlcList = Array.isArray(activeMod.requiredDLC)
        ? activeMod.requiredDLC.map((d: any) => String(d).trim()).filter(Boolean)
        : parseCsvList(activeMod.required_dlc_str);

      const structuredConflicts =
        Array.isArray(activeMod.local_conflicts) && activeMod.local_conflicts.length > 0
          ? activeMod.local_conflicts
            .map((c: any) => ({
              hash: c.enemyMod?.hash || c.enemyMod?.name || "",
              id: c.enemyMod?.id || undefined,
              name: c.enemyMod?.name || undefined,
              severity: Number(c.severity_rank) || 4,
              description: c.resolution_note || undefined,
            }))
            .filter((c: any) => c.hash || c.name)
          : parseCsvList(activeMod.conflicts_str);

      let savedSandboxMod: any = {};
      try {
        const savedAll = JSON.parse(localStorage.getItem("sanctuary_sandbox_configs") || "{}");
        const modKey = activeMod.hash || activeMod.id;
        if (modKey && savedAll[modKey]) savedSandboxMod = savedAll[modKey];
      } catch {}

      const manifest = {
        schema_version: "1.0",
        manifest_url: customManifestUrl || undefined,
        artifact: {
          id: activeMod.id || safeNameSlug || "unknown",
          name: ((activeMod.name || "Unknown Mod").split(/[\\/]/).pop() || "Unknown Mod").replace(
            /\.[^/.]+$/,
            ""
          ),
          author: masonName || masonId || "Unknown Author",
          version: versionStr,
          game_version: activeMod.compatible_versions?.[0] || "",
          release_date: new Date().toISOString(),
          game_id:
            useStore.getState().activeGameSchema?.id ||
            useStore.getState().activeWorkspaceId ||
            "universal",
          channel: savedSandboxMod.edge_channel || activeMod.edge_channel || "stable",
          patch_compatibility_matrix: Array.isArray(savedSandboxMod.patch_compatibility_matrix)
            ? savedSandboxMod.patch_compatibility_matrix
            : [],
        },
        payload: {
          download_url: customDownloadUrl,
          sha256:
            activeMod.hash ||
            activeMod.mod_versions?.[0]?.dna_hash ||
            "",
          archive_type: "zip",
        },
        atomic_logic: {
          required_dlc: requiredDlcList,
          dependencies: parseCsvList(activeMod.dependencies_str),
          twins: parseCsvList(activeMod.twins_str),
          addons: parseCsvList(activeMod.addons_str),
          conflicts: structuredConflicts,
          flavors: localFlavors,
          collections: localCollections,
          ...(resolveModHighlanderSlot(activeMod)
            ? {
              highlander_group: {
                slug: resolveModHighlanderSlot(activeMod)!.key,
                name: resolveModHighlanderSlot(activeMod)!.name,
              },
            }
            : {}),
        },
        virtual_filesystem: {
          overrides: [],
          injected_folders: injectedFolders,
        },
        changelog: changelogLines,
        previous_hashes: previousHashes,
      };

      let pushConfig: any = undefined;
      try {
        const globalPush = JSON.parse(
          localStorage.getItem("sanctuary_edge_autopush_global") || "{}"
        );
        const modPush = activeMod.edge_push_config || {};
        const mergedPush = { ...globalPush, ...modPush };
        if (mergedPush.provider && mergedPush.provider !== "manual") {
          const modKey = activeMod.hash || activeMod.id;
          const scopeKey = modKey ? `mod:${modKey}` : "global";
          let resolvedToken = String(mergedPush.token || "").trim();
          if (!resolvedToken && isDesktop()) {
            resolvedToken =
              (await invoke<string>("get_edge_push_token", { scopeKey }).catch(() => "")) ||
              (await invoke<string>("get_edge_push_token", { scopeKey: "global" }).catch(() => ""));
          }
          pushConfig = {
            provider: mergedPush.provider || "manual",
            target_mode: mergedPush.target_mode || "manifest",
            token: resolvedToken,
            repo_or_project: mergedPush.repo_or_project || "",
            branch: mergedPush.branch || "main",
            remote_path: mergedPush.remote_path || "",
            custom_endpoint: mergedPush.custom_endpoint || "",
            local_folder_path: mergedPush.local_folder_path || "",
            s3_bucket: mergedPush.s3_bucket || "",
            s3_region: mergedPush.s3_region || "auto",
            s3_access_key_id: mergedPush.s3_access_key_id || "",
            public_base_url: mergedPush.public_base_url || "",
          };
        }
      } catch { }

      const releaseDir = await invoke<string>("export_edge_release", {
        vaultPath,
        sandboxModName: activeMod.physical_path || activeMod.name,
        manifest,
        customUrl: customManifestUrl,
        pushConfig,
      });

      if (vaultPath) {
        try {
          const allEdgeRows = await invoke<any[]>("get_all_edge_manifests", { vaultPath }).catch(() => []);
          const exportedRow = (allEdgeRows || []).find(
            (r: any) => r.artifact_id === manifest.artifact.id,
          );
          const resolvedTargetHash = exportedRow?.target_hash || activeMod.hash || "";
          const resolvedArchiveHashes: string[] = Array.isArray(exportedRow?.archive_hashes)
            ? exportedRow.archive_hashes
            : previousHashes;
          const resolvedLiveUrl = exportedRow?.manifest_url || customManifestUrl || "";

          if (resolvedLiveUrl && resolvedLiveUrl !== customManifestUrl) {
            setActiveMod((prev: any) =>
              prev ? { ...prev, static_manifest_url: resolvedLiveUrl, manifest_url: resolvedLiveUrl } : prev
            );
            const modKey = activeMod.hash || activeMod.id;
            if (modKey) {
              const savedConfigs = JSON.parse(
                localStorage.getItem("sanctuary_sandbox_configs") || "{}"
              );
              savedConfigs[modKey] = {
                ...(savedConfigs[modKey] || {}),
                static_manifest_url: resolvedLiveUrl,
                manifest_url: resolvedLiveUrl,
              };
              localStorage.setItem("sanctuary_sandbox_configs", JSON.stringify(savedConfigs));
            }
          }

          const savedEdgeLogic = JSON.parse(localStorage.getItem("sanctuary_edge_logic") || "{}");
          const allHashes = Array.from(
            new Set([resolvedTargetHash, activeMod.hash, ...resolvedArchiveHashes, ...previousHashes].filter(Boolean)),
          );
          for (const h of allHashes) {
            savedEdgeLogic[h] = {
              ...(savedEdgeLogic[h] || {}),
              ...manifest.atomic_logic,
              manifest_url: resolvedLiveUrl,
              artifact_id: manifest.artifact.id,
              name: manifest.artifact.name,
              author: manifest.artifact.author,
              version: manifest.artifact.version,
              game_version: manifest.artifact.game_version,
              compatible_versions: Array.isArray(activeMod.compatible_versions)
                ? activeMod.compatible_versions
                : manifest.artifact.game_version
                  ? [manifest.artifact.game_version]
                  : [],
              status: activeMod.status || "stable",
              status_reason: String(activeMod.status_reason || "").trim() || "",
              description: activeMod.description || "",
              category: activeMod.category_override || "",
              download_url: customDownloadUrl,
              sha256: resolvedTargetHash,
              changelog: changelogLines,
            };
          }
          localStorage.setItem("sanctuary_edge_logic", JSON.stringify(savedEdgeLogic));
          await fetchStaticEdgeManifests();
        } catch (regErr) {
          console.warn("Failed to auto-register exported manifest locally:", regErr);
        }
      }

      useStore.getState().pushStatus(
        `${t("edge_export_release_success", "Exported .sanctuary.manifest.json, .sanctuary.override.json, and release .zip to:")} ${releaseDir}`,
        "success"
      );
    } catch (err: any) {
      console.error(err);
      useStore.getState().pushStatus(`${t("alert_error", "Error: ")}${err.message || String(err)}`, "error");
    }
    setIsCommitting(false);
  };

  // Save edits to an already-published Nexus Cloud mod
  const handleSaveCloudModChanges = async () => {
    if (!activeMod || !isUuid(activeMod.id)) return;
    setIsCommitting(true);
    try {
      const beforeMod = existingMods.find((m) => m.id === activeMod.id) || null;
      const updatedPayload = {
        name: activeMod.name,
        description: activeMod.description,
        image_url: activeMod.image_url,
        url: activeMod.url,
        allow_write: activeMod.allow_write,
        category_override: activeMod.category_override,
        sub_type: activeMod.sub_type,
        file_extension: activeMod.file_extension,
        status: activeMod.status,
        status_reason: String(activeMod.status_reason || "").trim() || null,
        created_at: activeMod.created_at,
        updated_at: new Date().toISOString(),
        compliance_tier: activeMod.compliance_tier,
        is_paid: activeMod.is_paid || false,
        is_early_access: activeMod.is_early_access || false,
        highlander_group_id: activeMod.highlander_group_id || null,
        latest_version: activeMod.latest_version,
        compatible_versions: activeMod.compatible_versions,
        folder_structure: activeMod.folder_structure || [],
      };
      const { error } = await supabase
        .from("mods")
        .update(updatedPayload)
        .eq("id", activeMod.id);
      if (error) throw error;
      await logArchitectAction(
        "Updated Mod Metadata",
        "mods",
        activeMod.name || activeMod.id,
        undefined,
        "Mason Workshop",
        false,
        computeAuditDiff(beforeMod, updatedPayload)
      );

      // If this Registry mod also has a configured Static Edge auto-push provider, sync metadata to the Static Edge host too
      try {
        const savedAll = JSON.parse(localStorage.getItem("sanctuary_sandbox_configs") || "{}");
        const savedCfg =
          (activeMod.hash && savedAll[activeMod.hash]) ||
          (activeMod.id && savedAll[activeMod.id]) ||
          {};
        const globalPush = JSON.parse(
          localStorage.getItem("sanctuary_edge_autopush_global") || "{}"
        );
        const mergedPush = { ...globalPush, ...(savedCfg.edge_push_config || activeMod.edge_push_config || {}) };
        const edgeManifestUrl = String(
          activeMod.static_manifest_url ||
            activeMod.manifest_url ||
            savedCfg.static_manifest_url ||
            ""
        ).trim();
        if (
          isDesktop() &&
          edgeManifestUrl &&
          mergedPush.provider &&
          mergedPush.provider !== "manual" &&
          mergedPush.provider !== "none"
        ) {
          const scopeKey = `mod:${activeMod.hash || activeMod.id}`;
          const tok =
            (await invoke<string>("get_edge_push_token", { scopeKey }).catch(() => "")) ||
            (await invoke<string>("get_edge_push_token", { scopeKey: "global" }).catch(() => ""));
          const compatVers = Array.isArray(activeMod.compatible_versions)
            ? activeMod.compatible_versions
            : [];
          const nowIso = new Date().toISOString();
          const normSt = String(activeMod.status || "stable").trim() || "stable";
          const cleanReason =
            normSt.toLowerCase() === "stable"
              ? undefined
              : String(activeMod.status_reason || "").trim() || undefined;
          const edgeMetaManifest = {
            schema_version: "1.0",
            manifest_url: edgeManifestUrl,
            artifact: {
              id: activeMod.id,
              name: activeMod.name,
              author: masonName || activeMod.master_author || masonId || "Creator",
              version: String(activeMod.latest_version || "1.0.0").trim(),
              game_version: compatVers[0] || "",
              compatible_versions: compatVers,
              release_date: nowIso,
              game_id: activeGameSchema?.id || activeWorkspaceId || "universal",
              channel: savedCfg.edge_channel || activeMod.edge_channel || "stable",
              status: normSt,
              status_reason: cleanReason,
              description: String(activeMod.description || "").trim() || undefined,
              category: String(activeMod.category_override || "").trim() || undefined,
              sub_type: String(activeMod.sub_type || "").trim() || undefined,
              image_url: String(activeMod.image_url || "").trim() || undefined,
              is_paid: Boolean(activeMod.is_paid),
              is_early_access: Boolean(activeMod.is_early_access),
              direct_download_consent: activeMod.direct_download_consent !== false,
              metadata_revision: Date.now(),
              metadata_updated_at: nowIso,
            },
            payload: {
              download_url: String(activeMod.download_url || "").trim(),
              sha256: activeMod.hash || activeMod.mod_versions?.[0]?.dna_hash || "",
              archive_type: "zip",
              mirrors: Array.isArray(activeMod.mirrors) ? activeMod.mirrors : [],
            },
            atomic_logic: {
              required_dlc: Array.isArray(activeMod.requiredDLC) ? activeMod.requiredDLC : [],
              dependencies: [],
              twins: [],
              addons: [],
              conflicts: [],
              flavors: [],
              collections: [],
            },
            virtual_filesystem: {
              overrides: [],
              injected_folders: [],
            },
            changelog: [t("edge_metadata_sync_note", "Metadata & compatibility rules updated")],
            previous_hashes: Array.isArray(activeMod.mod_versions)
              ? activeMod.mod_versions.map((v: any) => v?.dna_hash).filter(Boolean)
              : [],
          };
          await invoke("push_static_edge_manifest", {
            manifest: edgeMetaManifest,
            customUrl: edgeManifestUrl,
            pushConfig: {
              ...mergedPush,
              token: tok,
              upload_binary_release: false,
            },
            vaultPath: vaultPath || null,
          }).catch(() => null);
        }
      } catch {}

      await fetchExistingMods();
      invalidateNexusCatalogCache({ dispatchEvent: true });
      useStore.getState().pushStatus(t("saved_success", "{Mod} Updated Successfully."), "success");
    } catch (err: any) {
      useStore.getState().pushStatus(`${t("alert_error", "Error: ")}${err.message}`, "error");
    }
    setIsCommitting(false);
  };

  // Sync a Sandbox mod (either brand-new or linked to an existing Nexus mod) to the Nexus Cloud Registry
  const handleSyncToNetwork = async () => {
    if (!isVerifiedMason) {
      useStore.getState().pushStatus(
        t("sandbox_verified_upload_only_err", "Nexus {Mod} Queue uploads are restricted to Verified {Masons}. Use Export Release to generate your local .sanctuary.manifest.json, .sanctuary.override.json, and release archive."),
        "error"
      );
      return;
    }
    if (!activeMod || !activeMod.hash) {
      useStore.getState().pushStatus(t("auto_no_valid_sandbox_45", "No valid sandbox {mod}"), "error");
      return;
    }
    const resolvedComplianceTier = Number(activeMod.compliance_tier || 0);
    if (resolvedComplianceTier < 0 || resolvedComplianceTier > 4) {
      useStore.getState().pushStatus(
        t("alert_tier6_prohibited", "Prohibited Safety Tier {mods} cannot be uploaded."),
        "error"
      );
      return;
    }
    const cleanHash = String(activeMod.hash || "").trim();
    const knownCloudCheck = await verifyKnownTier0CloudHashes([cleanHash]);
    const isUnknownHashUpload = !knownCloudCheck.allowed;
    const verCheck = await checkDnaHashVerification(cleanHash);
    const mustPassLab =
      (resolvedComplianceTier === 0 && isUnknownHashUpload) || requireMasonLabTest;

    if (mustPassLab && (!verCheck.verified || verCheck.failed)) {
      useStore.getState().pushStatus(
        t(
          "lab_gate_locked_mason_msg",
          "Publish Locked: Unknown Tier 0 {Mason} Queue uploads require a passing timed test inside the Homestead {Lab} before uploading."
        ),
        "error"
      );
      return;
    }
    if (resolvedComplianceTier === 0 && isUnknownHashUpload && isDesktop()) {
      try {
        const coords: any = await invoke("get_saved_coordinates");
        const hasHardwareCert = await invoke<boolean>("verify_lab_certificate_exists", {
          vaultPath: vaultPath || coords?.vault_path || "",
          dnaHash: cleanHash,
        });
        if (!hasHardwareCert) {
          useStore.getState().pushStatus(
            t(
              "lab_gate_locked_mason_msg",
              "Publish Locked: Unknown Tier 0 {Mason} Queue uploads require a passing timed test inside the Homestead {Lab} before uploading."
            ),
            "error"
          );
          return;
        }
      } catch {
        useStore.getState().pushStatus(
          t(
            "lab_gate_locked_mason_msg",
            "Publish Locked: Unknown Tier 0 {Mason} Queue uploads require a passing timed test inside the Homestead {Lab} before uploading."
          ),
          "error"
        );
        return;
      }
    }
    setIsCommitting(true);
    try {
      let targetModId = isUuid(activeMod.id)
        ? activeMod.id
        : isUuid(activeMod.linked_target_mod_id)
          ? activeMod.linked_target_mod_id
          : null;

      if (targetModId) {
        const beforeMod = existingMods.find((m) => m.id === targetModId) || null;
        const updatePayload: Record<string, any> = {
          name: activeMod.name,
          description: activeMod.description || "",
          image_url: activeMod.image_url || null,
          url: activeMod.url || null,
          category_override: activeMod.category_override || activeMod.type || null,
          sub_type: activeMod.sub_type || null,
          file_extension: activeMod.file_extension || null,
          compliance_tier: resolvedComplianceTier,
          updated_at: new Date().toISOString(),
          compatible_versions: activeMod.compatible_versions || [],
          folder_structure: activeMod.folder_structure || [],
          is_paid: activeMod.is_paid || false,
          is_early_access: activeMod.is_early_access || false,
          highlander_group_id: activeMod.highlander_group_id || null,
          latest_version: activeMod.latest_version || "1.0.0",
        };
        if (resolvedComplianceTier >= 1 && resolvedComplianceTier <= 4) {
          updatePayload.status = "pending";
        }
        // Update existing mod record (when creator chose "Link to Existing Mod -> New Version")
        const { error: updateErr } = await supabase
          .from("mods")
          .update(updatePayload)
          .eq("id", targetModId);
        if (updateErr) throw updateErr;
        await logArchitectAction(
          "Updated Mod Metadata",
          "mods",
          activeMod.name || targetModId,
          undefined,
          "Mason Workshop",
          false,
          computeAuditDiff(beforeMod, updatePayload)
        );
      } else {
        const resolvedInitialStatus =
          resolvedComplianceTier >= 1 && resolvedComplianceTier <= 4
            ? "pending"
            : activeMod.status || "unverified";
        const insertPayload = {
          name: activeMod.name || "Unknown Sandbox Mod",
          mason_id: masonId,
          description: activeMod.description || "",
          image_url: activeMod.image_url || null,
          url: activeMod.url || null,
          allow_write: activeMod.allow_write || false,
          category_override: activeMod.category_override || activeMod.type || null,
          sub_type: activeMod.sub_type || null,
          file_extension: activeMod.file_extension || null,
          compliance_tier: resolvedComplianceTier,
          status: resolvedInitialStatus,
          status_reason: String(activeMod.status_reason || "").trim() || null,
          created_at: activeMod.created_at || new Date().toISOString(),
          updated_at: activeMod.updated_at || new Date().toISOString(),
          compatible_versions: activeMod.compatible_versions || [],
          folder_structure: activeMod.folder_structure || [],
          is_paid: activeMod.is_paid || false,
          is_early_access: activeMod.is_early_access || false,
          highlander_group_id: activeMod.highlander_group_id || null,
          latest_version: activeMod.latest_version || "v1.0",
        };
        // Insert brand-new mod record
        const { data: newMod, error: insertError } = await supabase
          .from("mods")
          .insert([insertPayload])
          .select()
          .single();

        if (insertError) throw insertError;
        targetModId = newMod.id;
        await logArchitectAction(
          "Published Mod to Registry",
          "mods",
          insertPayload.name,
          undefined,
          "Mason Workshop",
          false,
          computeAuditDiff(null, insertPayload)
        );
      }

      const { error: versionError } = await supabase.from("mod_versions").upsert(
        [
          {
            mod_id: targetModId,
            dna_hash: cleanHash,
            version_label: activeMod.latest_version || "v1.0",
            game_version:
              activeMod.compatible_versions && activeMod.compatible_versions.length > 0
                ? activeMod.compatible_versions.join(", ")
                : null,
            ...(verCheck?.cert ? { _lab_cert_proof: verCheck.cert } : {}),
          } as any,
        ],
        { onConflict: "dna_hash" }
      );

      if (versionError) throw versionError;

      // Sync any local family relationships (Twins, Add-ons, Flavors, Beta) if target mods have Cloud UUIDs
      if (targetModId) {
        if (activeMod.local_parent_rel) {
          const pId = activeMod.local_parent_rel.parent_id || activeMod.local_parent_rel.mod?.id;
          const resolvedParentId = isUuid(pId)
            ? pId
            : activeMod.local_parent_rel.mod?.hash
              ? hashToModMap.get(activeMod.local_parent_rel.mod.hash)?.id
              : null;
          if (resolvedParentId && isUuid(resolvedParentId)) {
            await supabase.from("mod_relationships").insert({
              parent_id: resolvedParentId,
              child_id: targetModId,
              relationship_type: activeMod.local_parent_rel.relationship_type || "addon",
            });
          }
        }
        if (Array.isArray(activeMod.local_child_rels)) {
          for (const rel of activeMod.local_child_rels) {
            const cId = rel.child_id || rel.mod?.id;
            const resolvedChildId = isUuid(cId)
              ? cId
              : rel.mod?.hash
                ? hashToModMap.get(rel.mod.hash)?.id
                : null;
            if (resolvedChildId && isUuid(resolvedChildId)) {
              await supabase.from("mod_relationships").insert({
                parent_id: targetModId,
                child_id: resolvedChildId,
                relationship_type: rel.relationship_type || "addon",
              });
            }
          }
        }
      }

      if (verCheck.cert) {
        await recordVerifiedCertificate(verCheck.cert);
      }

      if (targetModId) {
        try {
          const savedAll = JSON.parse(localStorage.getItem("sanctuary_sandbox_configs") || "{}");
          savedAll[cleanHash] = {
            ...(savedAll[cleanHash] || {}),
            id: targetModId,
            linked_target_mod_id: targetModId,
            linked_target_mod_name: activeMod.name,
            setup_choice_completed: true,
          };
          localStorage.setItem("sanctuary_sandbox_configs", JSON.stringify(savedAll));
        } catch {}
      }

      useStore.getState().pushStatus(t("auto_mod_synced_to_39", "{Mod} synced to network!"), "success");
      setIsEditorOpen(false);
      await fetchExistingMods();
      invalidateNexusCatalogCache({ dispatchEvent: true });
      if (onClear) onClear();
    } catch (err: any) {
      useStore.getState().pushStatus(`${t("alert_error", "Error: ")}${err.message}`, "error");
    }
    setIsCommitting(false);
  };

  const handlePurge = async () => {
    if (!activeMod) return;
    if (!confirmPurge) {
      setConfirmPurge(true);
      setTimeout(() => setConfirmPurge(false), 3000);
      return;
    }

    try {
      let vDir = vaultPath || "";
      let devLane =
        vDir.toLowerCase().endsWith("mods") ||
          vDir.toLowerCase().endsWith("mods/") ||
          vDir.toLowerCase().endsWith("mods\\")
          ? vDir.replace(/[\\/]Mods[\\/]?$/, "") + "/Dev/Sandbox"
          : vDir + "/Dev/Sandbox";

      const fullPath = `${devLane}/${activeMod.physical_path || activeMod.name}`;
      await invoke("delete_local_file", { path: fullPath });
      useStore.getState().pushStatus((t("purge", "Purge")) + " " + activeMod.name, "success");
      setIsEditorOpen(false);
      setConfirmPurge(false);
      fetchSandboxMods();
    } catch (e: any) {
      useStore.getState().pushStatus(`${t("alert_deletion_failed", "Deletion failed: ")}${e}`, "error");
    }
  };

  const searchFilter = (m: any) => {
    if (searchTerm && !m.name?.toLowerCase().includes(searchTerm.toLowerCase())) return false;
    const nameLower = m.name?.toLowerCase() || "";
    const schemaExts = useStore.getState().activeGameSchema?.extensions;
    const cfgExts: string[] = [
      ...(Array.isArray(schemaExts?.config) ? schemaExts.config : []),
      ...(Array.isArray(schemaExts?.editable_configs) ? schemaExts.editable_configs : []),
    ]
      .map((e: any) => String(e || "").trim().toLowerCase())
      .filter(Boolean)
      .map((e: string) => (e.startsWith(".") ? e : `.${e}`));
    const nonModConfigExts = cfgExts.length > 0 ? cfgExts : [".ini", ".cfg", ".json", ".txt", ".toml", ".yaml"];
    return !nonModConfigExts.some((ext) => nameLower.endsWith(ext));
  };

  const buildSandboxFamilies = (rawList: any[]) => {
    void familyRefreshTick;
    const getVersionStrippedBaseAndExt = (rawName: string) => {
      const fileName = (rawName || "").split(/[\\/]/).pop() || "";
      const extMatch = fileName.match(/(\.[^/.]+)$/);
      const ext = extMatch ? extMatch[1].toLowerCase() : "";
      const withoutExt = fileName.replace(/\.[^/.]+$/, "");
      const strippedVer = withoutExt.replace(/[_\-\s]+v?\d+(\.\d+)+[a-z]?$/i, "").toLowerCase();
      return `${strippedVer}::${ext}`;
    };

    const byFileIdentity = new Map<string, any[]>();
    for (const item of rawList) {
      const key = getVersionStrippedBaseAndExt(item.name);
      if (!byFileIdentity.has(key)) byFileIdentity.set(key, []);
      byFileIdentity.get(key)!.push(item);
    }

    const dedupedVersionsList: any[] = [];
    for (const [, versionsOfSameFile] of byFileIdentity.entries()) {
      if (versionsOfSameFile.length === 1) {
        dedupedVersionsList.push(versionsOfSameFile[0]);
      } else {
        const sorted = [...versionsOfSameFile].sort((a, b) =>
          String(b.name).localeCompare(String(a.name))
        );
        dedupedVersionsList.push({
          ...sorted[0],
          _olderVersions: sorted.slice(1),
        });
      }
    }

    if (!groupFamilies) {
      return {
        families: [] as Array<{ key: string; title: string; coreMod: any; modules: any[] }>,
        standalone: dedupedVersionsList,
      };
    }

    let savedLocalOverrides: Record<string, any> = {};
    try {
      savedLocalOverrides = JSON.parse(localStorage.getItem("sanctuary_sandbox_configs") || "{}");
    } catch { }

    const getFamilyStem = (rawName: string) => {
      const fileName = (rawName || "").split(/[\\/]/).pop() || "";
      return fileName
        .replace(/\.[^/.]+$/, "")
        .replace(/[_\-\s]+v?\d+(\.\d+)+[a-z]?$/i, "")
        .replace(/(_scripts|_script|_addon|_part\d+)$/i, "")
        .toLowerCase();
    };

    const parentMap = new Map<string, { parentKey: string; role: string }>();

    for (const item of dedupedVersionsList) {
      const ov = item.hash ? savedLocalOverrides[item.hash] : null;
      if (ov?.local_parent_rel?.parent_id) {
        parentMap.set(item.hash, {
          parentKey: ov.local_parent_rel.parent_id,
          role: ov.local_parent_rel.relationship_type || "addon",
        });
      }
      if (Array.isArray(ov?.local_child_rels)) {
        for (const cr of ov.local_child_rels) {
          const childKey = cr.child_id || cr.mod?.hash || cr.mod?.id;
          if (childKey) {
            parentMap.set(childKey, {
              parentKey: item.hash,
              role: cr.relationship_type || "addon",
            });
          }
        }
      }
    }

    for (const rel of cloudRelRows) {
      parentMap.set(rel.child_id, {
        parentKey: rel.parent_id,
        role: rel.relationship_type || "addon",
      });
    }

    const stemGroups = new Map<string, any[]>();
    const explicitlyChildHashes = new Set<string>();
    const explicitChildrenByParent = new Map<string, any[]>();

    for (const item of dedupedVersionsList) {
      const cloudMod = item.hash ? hashToModMap.get(item.hash) : null;
      const explicitLink =
        parentMap.get(item.hash) || (cloudMod?.id ? parentMap.get(cloudMod.id) : undefined);
      if (explicitLink) {
        const parentItem = dedupedVersionsList.find(
          (cand) =>
            cand.hash === explicitLink.parentKey ||
            (cand.hash && hashToModMap.get(cand.hash)?.id === explicitLink.parentKey)
        );
        if (parentItem && parentItem.hash !== item.hash) {
          explicitlyChildHashes.add(item.hash);
          if (!explicitChildrenByParent.has(parentItem.hash)) {
            explicitChildrenByParent.set(parentItem.hash, []);
          }
          explicitChildrenByParent.get(parentItem.hash)!.push({
            ...item,
            _familyRole: explicitLink.role,
          });
          continue;
        }
      }
    }

    for (const item of dedupedVersionsList) {
      if (explicitlyChildHashes.has(item.hash)) continue;
      const stem = getFamilyStem(item.name);
      if (!stemGroups.has(stem)) stemGroups.set(stem, []);
      stemGroups.get(stem)!.push(item);
    }

    const families: Array<{ key: string; title: string; coreMod: any; modules: any[] }> = [];
    const standalone: any[] = [];

    for (const [stem, members] of stemGroups.entries()) {
      const activeSchema = useStore.getState().activeGameSchema;
      const sortedMembers = [...members].sort((a, b) => {
        const aName = String(a.name || "");
        const bName = String(b.name || "");
        const aCore = !isScriptExtension(aName, activeSchema) && isModBinaryExtension(aName, activeSchema) ? 0 : 1;
        const bCore = !isScriptExtension(bName, activeSchema) && isModBinaryExtension(bName, activeSchema) ? 0 : 1;
        return aCore - bCore;
      });
      const coreMod = sortedMembers[0];
      const stemSiblings = sortedMembers.slice(1).map((sib) => ({
        ...sib,
        _familyRole: isScriptExtension(String(sib.name || ""), activeSchema) ? "twin" : "addon",
      }));
      const explicitKids = explicitChildrenByParent.get(coreMod.hash) || [];
      const allModules = [...stemSiblings, ...explicitKids];

      if (allModules.length > 0) {
        const cleanTitle = ((coreMod.name || "").split(/[\\/]/).pop() || stem).replace(/\.[^/.]+$/, "");
        families.push({
          key: coreMod.hash || stem,
          title: cleanTitle,
          coreMod: {
            ...coreMod,
            _familyRole: "core",
            _familyChildrenCount: allModules.length,
            _siblingFiles: allModules,
          },
          modules: allModules,
        });
      } else {
        standalone.push(coreMod);
      }
    }

    return { families, standalone };
  };

  // All local Sandbox files (grouped into single parent cards when groupFamilies is enabled)
  const sandboxGroupedAll = useMemo(
    () => buildSandboxFamilies(sandboxMods),
    [sandboxMods, groupFamilies, cloudRelRows, familyRefreshTick]
  );

  const filteredSandboxMods = useMemo(() => {
    if (!groupFamilies) {
      return sandboxMods.filter((m) => searchFilter(m));
    }
    const matchedFamilies = sandboxGroupedAll.families
      .filter((fam) => searchFilter(fam.coreMod) || fam.modules.some((modItem) => searchFilter(modItem)))
      .map((fam) => fam.coreMod);
    const matchedStandalone = sandboxGroupedAll.standalone.filter((m) => searchFilter(m));
    return [...matchedFamilies, ...matchedStandalone];
  }, [sandboxMods, sandboxGroupedAll, groupFamilies, searchTerm]);

  // All Nexus Cloud Mods (filtered & grouped into single parent cards when groupFamilies is enabled)
  const filteredNexusMods = useMemo(() => {
    const myModById = new Map<string, any>();
    for (const m of existingMods) {
      myModById.set(m.id, m);
    }
    const validIds = new Set(existingMods.map((m) => m.id));
    const { childToRootMap, childrenByRootId } = buildFamilyHierarchy(cloudRelRows, validIds);

    const matchesSearch = (mod: any) => {
      if (!searchTerm) return true;
      const q = searchTerm.toLowerCase();
      return (
        (mod.name?.toLowerCase() || "").includes(q) ||
        (mod.id || "").toLowerCase().includes(q)
      );
    };

    let savedConfigs: Record<string, any> = {};
    try {
      savedConfigs = JSON.parse(localStorage.getItem("sanctuary_sandbox_configs") || "{}");
    } catch {}

    return existingMods
      .filter((mod) => {
        const childInfo = childToRootMap.get(mod.id);
        // Collapse child family modules into their Root Core Mod card when groupFamilies is active
        if (groupFamilies && childInfo && myModById.has(childInfo.rootId)) {
          return false;
        }
        if (statusFilter !== "ALL") {
          if (statusFilter === "paid" && !mod.is_paid) return false;
          else if (statusFilter === "early_access" && !mod.is_early_access) return false;
          else if (statusFilter !== "paid" && statusFilter !== "early_access" && mod.status !== statusFilter)
            return false;
        }
        if (activeCategory !== "ALL") {
          const modCat = mod.category_override || "Script";
          if (modCat !== activeCategory) return false;
          const activeCatObj = modCategories.find(
            (c) => String(c.id).toLowerCase() === activeCategory.toLowerCase()
          );
          if (activeCatObj && (activeCatObj.subcategories?.length || 0) > 0 && activeSubType !== "ALL") {
            if ((mod.sub_type || "").toLowerCase() !== activeSubType.toLowerCase()) return false;
          }
        }
        if (searchTerm) {
          const childIds = childrenByRootId.get(mod.id);
          const kids = childIds ? Array.from(childIds).map((id) => myModById.get(id)).filter(Boolean) : [];
          return matchesSearch(mod) || (groupFamilies && kids.some((k) => matchesSearch(k)));
        }
        return true;
      })
      .map((mod) => {
        const childInfo = childToRootMap.get(mod.id);
        const childSet = childrenByRootId.get(mod.id);
        const count = childSet ? childSet.size : 0;
        const tickets = openTicketMap.get(mod.id) || [];
        const pendingSb =
          sandboxMods.find((sm: any) => {
            if (!sm?.hash || existingHashes.has(sm.hash)) return false;
            const smSaved = savedConfigs[sm.hash] || {};
            const linkedId = smSaved.linked_target_mod_id || smSaved.id || sm.linked_target_mod_id || sm.id;
            const parentLinkedId = smSaved?.local_parent_rel?.parent_id;
            return (
              (linkedId && String(linkedId) === String(mod.id)) ||
              (parentLinkedId && String(parentLinkedId) === String(mod.id))
            );
          }) || null;
        return {
          ...mod,
          _familyChildrenCount: count,
          _familyRole: childInfo ? childInfo.type : count > 0 ? "core" : undefined,
          _parentId: childInfo?.rootId,
          _openTickets: tickets,
          _pendingSandboxBuild: pendingSb,
        };
      });
  }, [existingMods, sandboxMods, existingHashes, familyRefreshTick, activeMod, cloudRelRows, openTicketMap, groupFamilies, statusFilter, activeCategory, activeSubType, modCategories, searchTerm]);

  const filteredComplianceFlags = useMemo(() => {
    const activeList = (complianceFlags || []).filter(isMasonComplianceFlagActive);
    const q = searchTerm.trim().toLowerCase();
    if (!q) return activeList;
    return activeList.filter(
      (item) =>
        (item.mod_name || "").toLowerCase().includes(q) ||
        (item.mod_id || "").toLowerCase().includes(q) ||
        (item.status_reason || "").toLowerCase().includes(q)
    );
  }, [complianceFlags, searchTerm]);

  const filteredModDmcaNotices = useMemo(() => {
    const activeList = (dmcaNotices || []).filter((n) => {
      if (!isMasonDmcaNoticeActive(n)) return false;
      if (!Array.isArray(n.resolved_targets) || n.resolved_targets.length === 0) return true;
      return n.resolved_targets.some((rt) => !rt.kind || rt.kind === "mod");
    });
    const q = searchTerm.trim().toLowerCase();
    if (!q) return activeList;
    return activeList.filter(
      (n) =>
        (n.id || "").toLowerCase().includes(q) ||
        (n.work_description || "").toLowerCase().includes(q) ||
        (n.resolved_targets || []).some(
          (rt) =>
            (rt.title || "").toLowerCase().includes(q) ||
            (rt.identifier || "").toLowerCase().includes(q)
        )
    );
  }, [dmcaNotices, searchTerm]);

  // Flagged Mods (unstable, corrupted, broken, under_review, soft-flagged Tier 0, or open citizen bug/flag reports)
  const flaggedMods = useMemo(() => {
    const coveredComplianceIds = new Set<string>(
      (complianceFlags || []).filter(isMasonComplianceFlagActive).map((f) => String(f.mod_id))
    );
    for (const notice of dmcaNotices || []) {
      if (!isMasonDmcaNoticeActive(notice)) continue;
      for (const rt of notice.resolved_targets || []) {
        if ((!rt.kind || rt.kind === "mod") && rt.identifier) {
          coveredComplianceIds.add(String(rt.identifier));
        }
      }
    }

    const baseFlagged = filteredNexusMods.filter(
      (m) =>
        !coveredComplianceIds.has(String(m.id)) &&
        (m.status === "unstable" ||
          m.status === "corrupted" ||
          m.status === "broken" ||
          m.status === "under_review" ||
          m.has_pending_flag === true ||
          (m._openTickets && m._openTickets.length > 0))
    );
    const seenIds = new Set(baseFlagged.map((m) => String(m.id)));
    const q = searchTerm.trim().toLowerCase();
    const extraSoftFlagged = (softFlaggedTier0Mods || [])
      .filter((m) => {
        if (!m?.id || seenIds.has(String(m.id)) || coveredComplianceIds.has(String(m.id))) return false;
        if (q && !(m.name || "").toLowerCase().includes(q) && !String(m.id).toLowerCase().includes(q)) {
          return false;
        }
        return true;
      })
      .map((mod) => ({
        ...mod,
        _openTickets: openTicketMap.get(mod.id) || [],
      }));

    return [...baseFlagged, ...extraSoftFlagged];
  }, [filteredNexusMods, softFlaggedTier0Mods, complianceFlags, dmcaNotices, openTicketMap, searchTerm]);

  // Static Edge Manifests (SQLite enrolled + configured Static Edge projects)
  const filteredStaticEdgeMods = useMemo(() => {
    let savedConfigs: Record<string, any> = {};
    try {
      savedConfigs = JSON.parse(localStorage.getItem("sanctuary_sandbox_configs") || "{}");
    } catch {}
    const out = new Map<string, any>();

    for (const row of edgeManifestRows || []) {
      const artId = String(row?.artifact_id || "").trim();
      if (!artId) continue;
      let parsed: any = null;
      if (row?.last_fetched_metadata) {
        try {
          parsed = JSON.parse(row.last_fetched_metadata);
        } catch {}
      }
      const matchedCloud =
        existingMods.find(
          (cm) =>
            String(cm.id) === artId ||
            (row?.target_hash &&
              Array.isArray(cm.mod_versions) &&
              cm.mod_versions.some((v: any) => v?.dna_hash === row.target_hash))
        ) || null;
      const matchedSb =
        sandboxMods.find((sm) => {
          const smSaved = (sm?.hash && savedConfigs[sm.hash]) || {};
          const linkedEdge = String(smSaved.linked_target_edge_id || "").replace(/^edge:/, "");
          return (
            (row?.target_hash && sm.hash === row.target_hash) ||
            (Array.isArray(row?.archive_hashes) && row.archive_hashes.includes(sm.hash)) ||
            (linkedEdge && linkedEdge === artId)
          );
        }) || null;
      const authorLower = String(
        parsed?.artifact?.author || row?.mason_id || ""
      ).toLowerCase();
      const myNameLower = String(masonName || "").trim().toLowerCase();
      const myIdLower = String(masonId || "").trim().toLowerCase();
      const isOwnedByCreator =
        Boolean(matchedCloud) ||
        Boolean(matchedSb) ||
        (myNameLower && authorLower === myNameLower) ||
        (myIdLower && authorLower === myIdLower) ||
        Boolean(savedConfigs[artId] || (row?.target_hash && savedConfigs[row.target_hash]));

      if (!isOwnedByCreator) continue;

      const title =
        parsed?.artifact?.name ||
        matchedCloud?.name ||
        (matchedSb?.name || "").split(/[\\/]/).pop() ||
        artId;
      out.set(artId, {
        id: matchedCloud?.id || artId,
        artifact_id: artId,
        hash: row?.target_hash || parsed?.payload?.sha256 || matchedSb?.hash || "",
        name: title,
        master_author: parsed?.artifact?.author || masonName || row?.mason_id,
        latest_version:
          parsed?.artifact?.version ||
          matchedCloud?.latest_version ||
          matchedSb?.latest_version ||
          "1.0.0",
        status: parsed?.artifact?.status || matchedCloud?.status || "stable",
        status_reason: parsed?.artifact?.status_reason || matchedCloud?.status_reason || "",
        category_override:
          parsed?.artifact?.category || matchedCloud?.category_override || "Module",
        sub_type: parsed?.artifact?.sub_type || matchedCloud?.sub_type || "",
        description: parsed?.artifact?.description || matchedCloud?.description || "",
        image_url: parsed?.artifact?.image_url || matchedCloud?.image_url || "",
        compatible_versions: Array.isArray(parsed?.artifact?.compatible_versions)
          ? parsed.artifact.compatible_versions
          : parsed?.artifact?.game_version
            ? [parsed.artifact.game_version]
            : matchedCloud?.compatible_versions || [],
        manifest_url: row?.manifest_url || "",
        static_manifest_url: row?.manifest_url || "",
        download_url: parsed?.payload?.download_url || "",
        mirrors: Array.isArray(parsed?.payload?.mirrors) ? parsed.payload.mirrors : [],
        creator_pubkey: row?.creator_pubkey || parsed?.signature?.public_key_b64 || "",
        edge_channel: row?.subscribed_channel || parsed?.artifact?.channel || "stable",
        _isStaticEdgeRecord: true,
        _matchedCloudMod: matchedCloud,
        _matchedSandboxMod: matchedSb,
        // Post-Dev.21 Audit §2.3: flag out-of-band manifest edits that diverge from the Spoke catalog row
        _metadataDrift: detectEdgeManifestMetadataDrift(parsed, matchedCloud),
      });
    }

    for (const sb of filteredSandboxMods) {
      const saved = (sb.hash && savedConfigs[sb.hash]) || {};
      const mUrl = String(
        saved.static_manifest_url || saved.manifest_url || sb.static_manifest_url || ""
      ).trim();
      const pushProv = String(saved?.edge_push_config?.provider || "").trim();
      const linkedEdgeId = String(saved.linked_target_edge_id || "").replace(/^edge:/, "").trim();
      const hasEdgeLink =
        Boolean(linkedEdgeId) ||
        isValidEnrolledEdgeManifestUrl(mUrl) ||
        Boolean(pushProv && pushProv !== "manual" && pushProv !== "none");
      if (!hasEdgeLink) continue;
      const key = String(linkedEdgeId || saved.id || sb.hash);
      if (!out.has(key)) {
        out.set(key, {
          ...sb,
          ...saved,
          id: saved.id || sb.hash,
          artifact_id: key,
          name: (saved.name || sb.name || "").split(/[\\/]/).pop() || sb.name,
          manifest_url: mUrl,
          static_manifest_url: mUrl,
          _isStaticEdgeRecord: true,
          _matchedSandboxMod: sb,
        });
      }
    }

    for (const cm of filteredNexusMods) {
      const saved = (cm.id && savedConfigs[cm.id]) || {};
      const mUrl = String(
        cm.static_manifest_url || cm.manifest_url || saved.static_manifest_url || ""
      ).trim();
      if (!mUrl) continue;
      if (!out.has(String(cm.id))) {
        out.set(String(cm.id), {
          ...cm,
          ...saved,
          artifact_id: String(cm.id),
          manifest_url: mUrl,
          static_manifest_url: mUrl,
          _isStaticEdgeRecord: true,
          _matchedCloudMod: cm,
        });
      }
    }

    const q = searchTerm.trim().toLowerCase();
    return Array.from(out.values()).filter((item) => {
      if (!q) return true;
      return (
        String(item.name || "").toLowerCase().includes(q) ||
        String(item.artifact_id || "").toLowerCase().includes(q) ||
        String(item.manifest_url || "").toLowerCase().includes(q)
      );
    });
  }, [
    edgeManifestRows,
    existingMods,
    sandboxMods,
    filteredSandboxMods,
    filteredNexusMods,
    masonName,
    masonId,
    searchTerm,
  ]);

  const toRigCapsule = useCallback(
    (item: UnifiedMasonTelemetryItem): MasonRigTelemetryCapsule => ({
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
    }),
    []
  );

  const handleSyncAllToRig = async () => {
    const allCapsules = [...labItems, ...ticketItems].map(toRigCapsule);
    const res = await syncCapsulesToMasonRigVault({
      workspaceId: activeWorkspaceId,
      capsules: allCapsules,
    });
    setRigCapsules(res.capsules);
    setRigStats(res.stats);
    if (res.stats.rules.slim_spoke_raw_after_rig_sync && existingMods.length > 0) {
      await runSpokeTelemetrySlimmingRpc(existingMods.map((m) => String(m.id)));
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
    if (existingMods.length === 0) return;
    const slimmed = await runSpokeTelemetrySlimmingRpc(
      existingMods.map((m) => String(m.id))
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
    await fetchExistingMods();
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
      prev.map((x) => (x.uid === item.uid ? { ...x, isPinnedOnRig: nextPinned } : x))
    );
    setTicketItems((prev) =>
      prev.map((x) => (x.uid === item.uid ? { ...x, isPinnedOnRig: nextPinned } : x))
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
    useStore.getState().pushStatus(t("alert_saved", "Saved successfully"), "success");
    setActiveLabItem(updatedItem);
    await fetchExistingMods();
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
      await fetchExistingMods();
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

  const activeRigMatch = useMemo(() => {
    if (!activeLabItem) return null;
    return (
      rigCapsules.find(
        (c) =>
          (c.source_id === activeLabItem.id &&
            c.source_kind ===
              (activeLabItem.kind === "support_ticket" ? "support_ticket" : "lab_report")) ||
          (c.mod_id === activeLabItem.modId &&
            c.signature_hash === activeLabItem.signatureHash)
      ) || null
    );
  }, [activeLabItem, rigCapsules]);

  const matchesTelemetryQuery = useCallback(
    (it: UnifiedMasonTelemetryItem, customQ?: string) => {
      const q = (customQ !== undefined ? customQ : searchTerm).trim().toLowerCase();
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
    [searchTerm]
  );

  const openTelemetryItems = useMemo(() => {
    const isOpenStatus = (stRaw: string) => {
      const st = String(stRaw || "").toLowerCase();
      return st !== "resolved" && st !== "fixed" && st !== "closed" && st !== "rejected";
    };
    return [...labItems, ...ticketItems]
      .filter((it) => isOpenStatus(it.status) && matchesTelemetryQuery(it))
      .sort(
        (a, b) =>
          Number(b.isUrgent) - Number(a.isUrgent) ||
          b.occurrenceCount - a.occurrenceCount
      );
  }, [labItems, ticketItems, matchesTelemetryQuery]);

  const resolvedTelemetryItems = useMemo(() => {
    const isResolvedStatus = (stRaw: string) => {
      const st = String(stRaw || "").toLowerCase();
      return st === "resolved" || st === "fixed";
    };
    return [...labItems, ...ticketItems].filter(
      (it) => isResolvedStatus(it.status) && matchesTelemetryQuery(it)
    );
  }, [labItems, ticketItems, matchesTelemetryQuery]);

  const closedTelemetryItems = useMemo(() => {
    const isClosedStatus = (stRaw: string) => {
      const st = String(stRaw || "").toLowerCase();
      return st === "closed" || st === "rejected";
    };
    return [...labItems, ...ticketItems].filter(
      (it) => isClosedStatus(it.status) && matchesTelemetryQuery(it)
    );
  }, [labItems, ticketItems, matchesTelemetryQuery]);

  const closedComplianceFlags = useMemo(() => {
    const inactive = (complianceFlags || []).filter((f) => !isMasonComplianceFlagActive(f));
    const q = searchTerm.trim().toLowerCase();
    if (!q) return inactive;
    return inactive.filter(
      (item) =>
        (item.mod_name || "").toLowerCase().includes(q) ||
        (item.mod_id || "").toLowerCase().includes(q)
    );
  }, [complianceFlags, searchTerm]);

  const closedDmcaNotices = useMemo(() => {
    const inactive = (dmcaNotices || []).filter((n) => !isMasonDmcaNoticeActive(n));
    const q = searchTerm.trim().toLowerCase();
    if (!q) return inactive;
    return inactive.filter(
      (n) =>
        (n.id || "").toLowerCase().includes(q) ||
        (n.work_description || "").toLowerCase().includes(q)
    );
  }, [dmcaNotices, searchTerm]);

  const openIssuesCount =
    filteredComplianceFlags.length +
    filteredModDmcaNotices.length +
    flaggedMods.length +
    openTelemetryItems.length;
  const resolvedIssuesCount = resolvedTelemetryItems.length;
  const closedIssuesCount =
    closedTelemetryItems.length +
    closedComplianceFlags.length +
    closedDmcaNotices.length;
  const totalUnifiedIssuesCount = openIssuesCount;

  // Pending (Unlinked) Sandbox builds: metadata has NOT been linked to {Nexus} OR Static Edge sync yet
  const pendingSandboxMods = useMemo(() => {
    let savedConfigs: Record<string, any> = {};
    try {
      savedConfigs = JSON.parse(localStorage.getItem("sanctuary_sandbox_configs") || "{}");
    } catch {}

    const edgeTrackedHashes = new Set<string>();
    for (const row of edgeManifestRows || []) {
      if (row?.target_hash) edgeTrackedHashes.add(String(row.target_hash));
      if (Array.isArray(row?.archive_hashes)) {
        for (const ah of row.archive_hashes) {
          if (ah) edgeTrackedHashes.add(String(ah));
        }
      }
    }

    const isSingleFileLinkedToSync = (item: any): boolean => {
      if (!item) return false;
      const h = String(item.hash || "").trim();
      if (h && (existingHashes.has(h) || edgeTrackedHashes.has(h))) return true;
      const saved = (h && savedConfigs[h]) || {};
      if (
        (saved.linked_target_mod_id && isUuid(saved.linked_target_mod_id)) ||
        (saved.id && isUuid(saved.id)) ||
        (item.linked_target_mod_id && isUuid(item.linked_target_mod_id)) ||
        (item.id && isUuid(item.id))
      ) {
        return true;
      }
      const parentRelId = String(saved?.local_parent_rel?.parent_id || "").trim();
      const parentRelHash = String(saved?.local_parent_rel?.mod?.hash || "").trim();
      if (
        (parentRelId && (isUuid(parentRelId) || parentRelId.startsWith("edge:"))) ||
        (parentRelHash && (existingHashes.has(parentRelHash) || edgeTrackedHashes.has(parentRelHash)))
      ) {
        return true;
      }
      if (saved.linked_target_edge_id) return true;
      const mUrl = String(
        saved.static_manifest_url || saved.manifest_url || item.static_manifest_url || ""
      ).trim();
      if (isValidEnrolledEdgeManifestUrl(mUrl)) return true;
      const pushProv = String(saved?.edge_push_config?.provider || "").trim();
      if (pushProv && pushProv !== "manual" && pushProv !== "none") return true;
      return false;
    };

    const isSandboxItemLinked = (mod: any): boolean => {
      if (isSingleFileLinkedToSync(mod)) return true;
      if (Array.isArray(mod?._siblingFiles) && mod._siblingFiles.some(isSingleFileLinkedToSync)) {
        return true;
      }
      if (Array.isArray(mod?._olderVersions) && mod._olderVersions.some(isSingleFileLinkedToSync)) {
        return true;
      }
      return false;
    };

    return filteredSandboxMods.filter((m) => !isSandboxItemLinked(m));
  }, [filteredSandboxMods, existingHashes, edgeManifestRows, familyRefreshTick, activeMod]);

  const unsyncedSandboxMods = pendingSandboxMods;

  const hasDangerModIssues = useMemo(
    () =>
      (isVerifiedMason &&
        (filteredModDmcaNotices.length > 0 ||
          openTelemetryItems.some((it) => it.kind === "lab_report" || it.isUrgent) ||
          filteredComplianceFlags.some(
            (f) =>
              Number(f.compliance_tier) === 3 ||
              Number(f.compliance_tier) === 4 ||
              Number(f.compliance_tier) >= 6
          ) ||
          flaggedMods.some(
            (m) =>
              m.status === "corrupted" ||
              m.status === "broken" ||
              (m._openTickets && m._openTickets.length > 0)
          ))) ||
      false,
    [
      isVerifiedMason,
      flaggedMods,
      filteredComplianceFlags,
      filteredModDmcaNotices,
      openTelemetryItems,
    ]
  );

  const totalArtifactsCount =
    pendingSandboxMods.length +
    (isVerifiedMason ? filteredNexusMods.length : 0) +
    filteredStaticEdgeMods.length;

  // 3 Top StatTileCarousel Tabs: Overview | {Mods} (artifacts) | Registry (registry)
  const tabs = [
    {
      id: "overview",
      label: t("overview", "Overview"),
      ...formatOverviewTabMeta({
        issueCount: pendingSandboxMods.length,
        fallbackNumber: totalArtifactsCount,
        hasDanger: false,
        t,
      }),
    },
    {
      id: "artifacts",
      label: t("term_mods", "{Mods}"),
      icon: t("icon_deployed_code", "deployed_code"),
      number: String(totalArtifactsCount),
    },
    {
      id: "registry",
      label: t("mason_tab_registry", "Registry"),
      icon: t("icon_inventory_2", "inventory_2"),
      number: String(totalArtifactsCount),
    },
  ];

  const renderSandboxCard = (
    mod: any,
    openTarget: "creation" | "metadata" = "metadata"
  ) => {
    const isSynced = existingHashes.has(mod.hash);
    const savedAll = JSON.parse(localStorage.getItem("sanctuary_sandbox_configs") || "{}");
    const savedLocal = savedAll[mod.hash] || {};
    const cleanName = (savedLocal.name || mod.name || "").split(/[\\/]/).pop() || mod.name;
    const activeSchema = useStore.getState().activeGameSchema;
    const fallbackPrimaryExt =
      activeSchema?.extensions?.packages?.[0] ||
      activeSchema?.extensions?.supported?.[0] ||
      ".bin";
    const extMatch = String(mod.name || "").match(/\.[a-z0-9]+$/i);
    const ext = mod.file_extension || (extMatch ? extMatch[0].toLowerCase() : fallbackPrimaryExt);
    const versionCount = (mod._olderVersions?.length || 0) + 1;
    const childCount =
      typeof mod._familyChildrenCount === "number"
        ? mod._familyChildrenCount
        : Array.isArray(savedLocal.local_child_rels)
          ? savedLocal.local_child_rels.length
          : 0;

    const cardMod = {
      ...mod,
      ...savedLocal,
      id: mod.hash,
      name: cleanName,
      status: isSynced ? "synced" : savedLocal.status || "local",
      _isLocalSandbox: true,
      _isSyncedSandbox: isSynced,
      _familyChildrenCount: childCount,
      file_extension: ext,
      category_override:
        savedLocal.category_override ||
        mod.category_override ||
        (isScriptExtension(ext, activeSchema) ? "Script" : "Module"),
      mod_versions: versionCount > 1 ? Array.from({ length: versionCount }) : [],
    };

    return (
      <ArtifactCard
        key={`${openTarget}_${mod.hash}`}
        mod={cardMod}
        activeModId={activeMod?.hash || activeMod?.id}
        onClick={() =>
          openTarget === "creation"
            ? openSandboxInCreationStudio(mod)
            : openSandboxMod(mod)
        }
      />
    );
  };

  const renderStaticEdgeCard = (
    edgeItem: any,
    openTarget: "release" | "metadata" = "metadata"
  ) => {
    const hasSignedKey = Boolean(edgeItem.creator_pubkey);
    const hasMirrors = Array.isArray(edgeItem.mirrors) && edgeItem.mirrors.length > 0;
    const driftFields: string[] = Array.isArray(edgeItem._metadataDrift?.fields)
      ? edgeItem._metadataDrift.fields
      : [];
    const driftNewerSide = edgeItem._metadataDrift?.newerSide || null;
    const driftTooltip =
      driftFields.length > 0
        ? `${t(
            "edge_metadata_drift_tooltip",
            "The hosted Static Edge manifest no longer matches the {Nexus} catalog record. Run a Metadata-Only Sync to reconcile:"
          )} ${driftFields.join(", ")}${
            driftNewerSide === "edge"
              ? ` • ${t("edge_metadata_drift_newer_edge", "Manifest edited more recently")}`
              : driftNewerSide === "spoke"
                ? ` • ${t("edge_metadata_drift_newer_spoke", "Catalog record edited more recently")}`
                : ""
          }`
        : "";
    return (
      <UniversalCard
        key={`edge_${openTarget}_${edgeItem.artifact_id || edgeItem.id}`}
        layout="vertical"
        icon={t("icon_hub", "hub")}
        title={edgeItem.name || edgeItem.artifact_id}
        subtitle={`v${String(edgeItem.latest_version || "1.0.0").replace(/^v/i, "")} • ${
          edgeItem.edge_channel || "stable"
        }`}
        onClick={() =>
          openTarget === "release"
            ? openGuidedWizardForMod(
                edgeItem._matchedSandboxMod || edgeItem._matchedCloudMod || edgeItem,
                false
              )
            : openStaticEdgeMod(edgeItem)
        }
        imageOverlay={
          <div className="absolute top-3 left-3 flex flex-wrap items-center gap-1.5 z-20 pointer-events-none">
            <span className={VAULT_CHIP_CLASS}>
              <span
                className={`material-symbols-outlined !text-[12px] ${
                  hasSignedKey ? "text-[var(--success)]" : "text-[var(--accent)]"
                }`}
              >
                {hasSignedKey
                  ? t("icon_verified_user", "verified_user")
                  : t("icon_cloud_sync", "cloud_sync")}
              </span>
              <span>
                {hasSignedKey
                  ? t("guided_rel_badge_ed25519", "Ed25519 Sealed")
                  : t("mason_lane_static_edge", "Static Edge")}
              </span>
            </span>
          </div>
        }
        badges={
          <>
            <span className={VAULT_CHIP_CLASS}>
              <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                {t("icon_deployed_code", "deployed_code")}
              </span>
              <span>{edgeItem.category_override || t("type_package", "Module")}</span>
            </span>
            {hasMirrors && (
              <span className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
                  {t("icon_dns", "dns")}
                </span>
                <span>{`${edgeItem.mirrors.length} ${t("mirrors_badge", "Mirrors")}`}</span>
              </span>
            )}
            {driftFields.length > 0 && (
              <span className={VAULT_CHIP_CLASS} title={driftTooltip}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--warning)]">
                  {t("icon_sync_problem", "sync_problem")}
                </span>
                <span className="text-[var(--warning)]">
                  {`${t("edge_metadata_drift_chip", "Metadata Drift")} (${driftFields.length})`}
                </span>
              </span>
            )}
          </>
        }
        footer={
          <div className="flex items-center justify-between gap-2 w-full">
            <span className="text-[10px] font-mono text-[var(--subtext)] opacity-80 truncate">
              {edgeItem.manifest_url || t("guided_rel_untested_chip", "Local Edge Ready")}
            </span>
            <span className="text-[10px] font-black uppercase tracking-wider text-[var(--subtext)] group-hover:text-[var(--accent)] transition-colors flex items-center gap-1 shrink-0 ml-auto">
              <span>
                {openTarget === "release"
                  ? t("guided_rel_short_btn", "Guided Release")
                  : t("edit", "Edit")}
              </span>
              <span className="material-symbols-outlined !text-[14px]">
                {t("icon_arrow_forward", "arrow_forward")}
              </span>
            </span>
          </div>
        }
      />
    );
  };

  const renderDualButtonFooter = (
    btn1: { icon: string; label: string; onClick: () => void; colorVar?: string },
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

  const openLaneViewAllDrawer = (
    lane: NonNullable<typeof laneDrawer>["lane"],
    title: string,
    subtitle: string
  ) => {
    setLaneDrawerSearch("");
    setLaneDrawer({ open: true, lane, title, subtitle });
  };

  const renderLanding = () => {
    const attentionComplianceCards = isVerifiedMason
      ? [
          ...filteredComplianceFlags.map((flagItem) => (
            <MasonComplianceFlagCard
              key={`attn_comp_${flagItem.mod_id}`}
              item={flagItem}
              onSelect={setSelectedComplianceFlag}
            />
          )),
          ...filteredModDmcaNotices.map((notice) => (
            <MasonDmcaClaimCard
              key={`attn_dmca_${notice.id}`}
              notice={notice}
              onSelect={setSelectedDmcaNotice}
            />
          )),
        ].slice(0, 3)
      : [];
    const remainingForTelemetry = Math.max(0, 3 - attentionComplianceCards.length);
    const attentionTelemetrySlice = isVerifiedMason
      ? openTelemetryItems.slice(0, remainingForTelemetry)
      : [];
    const remainingForCloud = Math.max(
      0,
      3 - attentionComplianceCards.length - attentionTelemetrySlice.length
    );
    const attentionCloudSlice = isVerifiedMason ? flaggedMods.slice(0, remainingForCloud) : [];
    const attentionSandboxSlice = unsyncedSandboxMods.slice(
      0,
      Math.max(
        0,
        3 -
          attentionComplianceCards.length -
          attentionTelemetrySlice.length -
          attentionCloudSlice.length
      )
    );
    const needsAttentionCards = [
      ...attentionComplianceCards,
      ...attentionTelemetrySlice.map((it) =>
        renderUnifiedMasonItemCard({
          item: it,
          t,
          onSelect: handleOpenUnifiedItem,
        })
      ),
      ...attentionCloudSlice.map((mod: any) => (
        <ArtifactCard
          key={`attn_cloud_${mod.id}`}
          mod={mod}
          activeModId={activeMod?.id}
          onClick={() => openCloudMod(mod)}
        />
      )),
      ...attentionSandboxSlice.map((mod: any) => renderSandboxCard(mod, "metadata")),
    ];

    const sandboxPreviewSlice = pendingSandboxMods.slice(0, 2);
    const nexusPreviewSlice = isVerifiedMason ? filteredNexusMods.slice(0, 2) : [];
    const issuesPreviewSlice = openTelemetryItems.slice(0, 2);

    const quickActions: HubOverviewQuickAction[] = [
      ...(totalUnifiedIssuesCount > 0
        ? [
            {
              id: "qa-open-issues",
              icon: t("icon_bug_report", "bug_report"),
              title: t("stat_bugs", "Reports"),
              subtitle: `${totalUnifiedIssuesCount} ${t("ticket_status_open", "Open")}`,
              onClick: () => useStore.getState().setMasonActiveTab("bug_reports"),
              isAlert: hasDangerModIssues,
              iconColorClass: hasDangerModIssues
                ? "text-[var(--danger)]"
                : "text-[var(--warning)]",
            },
          ]
        : []),
      {
        id: "qa-build-new-mod",
        icon: t("icon_auto_awesome", "auto_awesome"),
        title: t("mason_create_new_mod_lead_title", "Build New {Mod}"),
        subtitle: t("mason_qa_build_new_mod_sub", "Community visual kits & asset cloner"),
        onClick: () => {
          setActiveMod(null);
          setTopStackedDrawer("creation");
          setIsCreationStudioOpen(true);
        },
        iconColorClass: "text-[var(--warning)]",
      },
      {
        id: "qa-import-sandbox",
        icon: t("icon_upload", "upload"),
        title: t("mason_import_sandbox_title", "Import {Mod}"),
        subtitle: t("mason_qa_import_sandbox_sub", "Stage local files in Sandbox"),
        onClick: () => {
          if (!isImporting) handleImportToSandbox();
        },
        iconColorClass: "text-[var(--accent)]",
      },
      {
        id: "qa-guided-release",
        icon: t("icon_rocket_launch", "rocket_launch"),
        title: t("guided_rel_short_btn", "Guided Release"),
        subtitle: t("guided_rel_wizard_sub_short", "Ed25519 lineage & multi-CDN push"),
        onClick: () => openGuidedWizardForMod(undefined, false),
        iconColorClass: "text-[var(--success)]",
      },
      {
        id: "qa-open-registry",
        icon: t("icon_inventory_2", "inventory_2"),
        title: t("mason_tab_registry", "Registry"),
        subtitle: t("mason_qa_metadata_records_sub", "Dossiers, rules, {Lab} & publishing"),
        onClick: () => setHubTab("registry"),
        iconColorClass: "text-[var(--accent)]",
      },
    ];

    return (
      <HubOverviewLanding
        needsAttention={needsAttentionCards}
        needsAttentionSubtitle={t(
          "mason_sandbox_attention_sub",
          "Flagged {mods}, open reports, and unverified sandbox builds awaiting action"
        )}
        needsAttentionSeverity={hasDangerModIssues ? "danger" : "warning"}
        quickActions={quickActions}
      >
        <HubOverviewSection
          icon={t("icon_deployed_code", "deployed_code")}
          iconColorClass="text-[var(--warning)]"
          title={t("term_mods", "{Mods}")}
          subtitle={t(
            "mason_overview_artifacts_sub",
            "Create, import, and package {mods} across Sandbox, {Nexus}, and Static Edge"
          )}
          onJump={() => setHubTab("artifacts")}
          jumpTooltip={t("term_mods", "{Mods}")}
          isEmpty={!vaultPath && sandboxPreviewSlice.length === 0 && nexusPreviewSlice.length === 0}
          emptyIcon={t("icon_deployed_code", "deployed_code")}
          emptyTitle={t("registry_no_mods", "No {Mods} Found")}
        >
          <LiquidGlassAlertCard
            isAlertCard={true}
            tintedBorder={true}
            icon={t("icon_auto_awesome", "auto_awesome")}
            accentVar="var(--warning)"
            iconColorClass="text-[var(--warning)]"
            badgeIcon={t("icon_architecture", "architecture")}
            badgeLabel={`${pendingSandboxMods.length} ${t("pending", "Pending")}`}
            overline={t("term_mods", "{Mods}")}
            title={t("mason_anchor_sandbox_title", "Sandbox Studio")}
            description={t(
              "mason_create_new_mod_lead_desc",
              "Create a {mod} from scratch using Community Asset Kits, inline game guides, or the Game Asset Cloner."
            )}
            onClick={() => {
              setActiveMod(null);
              setTopStackedDrawer("creation");
              setIsCreationStudioOpen(true);
            }}
            footer={renderDualButtonFooter(
              {
                icon: t("icon_add_box", "add_box"),
                label: t("studio_chip_new_mod", "New {Mod}"),
                onClick: () => {
                  setActiveMod(null);
                  setTopStackedDrawer("creation");
                  setIsCreationStudioOpen(true);
                },
              },
              {
                icon: t("icon_upload", "upload"),
                label: t("btn_import", "Import"),
                onClick: () => {
                  if (!isImporting) handleImportToSandbox();
                },
              }
            )}
          />
          {sandboxPreviewSlice.map((mod) => renderSandboxCard(mod, "creation"))}
        </HubOverviewSection>

        <HubOverviewSection
          icon={t("icon_inventory_2", "inventory_2")}
          iconColorClass="text-[var(--accent)]"
          title={t("mason_tab_registry", "Registry")}
          subtitle={t(
            "mason_metadata_section_sub",
            "Configure {mod} dossiers, dependencies, {Lab} verification, and multi-host releases"
          )}
          onJump={() => setHubTab("registry")}
          jumpTooltip={t("mason_tab_registry", "Registry")}
          isEmpty={
            sandboxPreviewSlice.length === 0 &&
            nexusPreviewSlice.length === 0 &&
            filteredStaticEdgeMods.length === 0
          }
          emptyIcon={t("icon_inventory_2", "inventory_2")}
          emptyTitle={t("registry_no_mods", "No {Mods} Found")}
        >
          <LiquidGlassAlertCard
            isAlertCard={true}
            tintedBorder={true}
            icon={t("icon_cloud_sync", "cloud_sync")}
            accentVar="var(--success)"
            iconColorClass="text-[var(--success)]"
            badgeIcon={t("icon_hub", "hub")}
            badgeLabel={`${filteredStaticEdgeMods.length} ${t("mason_lane_static_edge", "Static Edge")}`}
            overline={t("mason_tab_registry", "Registry")}
            title={t("mason_anchor_meta_edge_title", "Metadata-Only Edge Push")}
            description={t(
              "mason_anchor_meta_edge_desc",
              "Push game patch compatibility, status fixes, and dependency rules to Static Edge hosts & {Nexus} without re-uploading binaries."
            )}
            onClick={() => openGuidedWizardForMod(undefined, true)}
            footer={renderDualButtonFooter(
              {
                icon: t("icon_cloud_sync", "cloud_sync"),
                label: t("mason_btn_meta_push_short", "Edge Sync"),
                onClick: () => openGuidedWizardForMod(undefined, true),
              },
              {
                icon: t("icon_open_in_new", "open_in_new"),
                label: t("view_all", "View All"),
                onClick: () => setHubTab("registry"),
              }
            )}
          />
          {(nexusPreviewSlice.length > 0 ? nexusPreviewSlice : sandboxPreviewSlice).map(
            (mod: any) =>
              isUuid(mod.id) ? (
                <ArtifactCard
                  key={`ov_reg_${mod.id}`}
                  mod={mod}
                  activeModId={activeMod?.id}
                  onClick={() => openCloudMod(mod)}
                />
              ) : (
                renderSandboxCard(mod, "metadata")
              )
          )}
        </HubOverviewSection>

        <HubOverviewSection
          icon={t("icon_bug_report", "bug_report")}
          iconColorClass={
            openIssuesCount > 0 ? "text-[var(--warning)]" : "text-[var(--success)]"
          }
          title={t("mason_tab_issues", "Issues")}
          subtitle={t(
            "mason_overview_issues_sub",
            "Unified {Lab} crash signatures, {Citizen} bug tickets, compliance notices, and local rig SSD vault"
          )}
          onJump={() => useStore.getState().setMasonActiveTab("bug_reports")}
          jumpTooltip={t("stat_bugs", "Reports")}
          isEmpty={openIssuesCount === 0 && resolvedIssuesCount === 0}
          emptyIcon={t("icon_check_circle", "check_circle")}
          emptyTitle={t("no_tickets", "No Support Tickets")}
        >
          <LiquidGlassAlertCard
            isAlertCard={true}
            tintedBorder={true}
            icon={t("icon_hard_drive", "hard_drive")}
            accentVar={openIssuesCount > 0 ? "var(--warning)" : "var(--success)"}
            iconColorClass={
              openIssuesCount > 0 ? "text-[var(--warning)]" : "text-[var(--success)]"
            }
            badgeIcon={t("icon_bug_report", "bug_report")}
            badgeLabel={`${openIssuesCount} ${t("ticket_status_open", "Open")}`}
            overline={t("stat_bugs", "Reports")}
            title={t("mason_anchor_issues_open_title", "Telemetry & Triage")}
            description={t(
              "mason_rig_vault_lead_desc",
              "Keep Zero-PII reports and troubleshooting notes on your own rig with automatic SSD caps and raw-log slimming."
            )}
            onClick={() => useStore.getState().setMasonActiveTab("bug_reports")}
            footer={renderDualButtonFooter(
              {
                icon: t("icon_download", "download"),
                label: t("mason_btn_sync_rig_short", "Sync to Rig"),
                onClick: () => {
                  void handleSyncAllToRig();
                },
              },
              {
                icon: t("icon_tune", "tune"),
                label: t("mason_btn_ssd_rules_short", "SSD Rules"),
                onClick: () => setIsSsdVaultModalOpen(true),
              }
            )}
          />
          {issuesPreviewSlice.map((it) =>
            renderUnifiedMasonItemCard({
              item: it,
              t,
              onSelect: handleOpenUnifiedItem,
            })
          )}
        </HubOverviewSection>
      </HubOverviewLanding>
    );
  };

  const renderArtifactsTab = () => (
    <div className="flex flex-col gap-10 pb-16 animate-in fade-in slide-in-from-bottom-4 duration-500">
      {/* LANE 1: SANDBOX (PENDING SYNC) */}
      <div className="flex flex-col gap-4 w-full">
        <CommandScreenSectionHeading
          title={t("mason_lane_sandbox_pending", "Sandbox (Pending Sync)")}
          subtitle={t(
            "mason_sandbox_pending_creation_sub",
            "Pending {mods} not yet linked to {Nexus} or Static Edge sync — build new {mods} or click a draft to open its Studio"
          )}
          icon={t("icon_architecture", "architecture")}
          iconColorClass="text-[var(--warning)]"
          onJump={() =>
            openLaneViewAllDrawer(
              "artifacts_sandbox",
              t("mason_lane_sandbox_pending", "Sandbox (Pending Sync)"),
              `${pendingSandboxMods.length} ${t("term_mods", "{Mods}")}`
            )
          }
        />
        <div className="sa-card-grid">
          <LiquidGlassAlertCard
            isAlertCard={true}
            tintedBorder={true}
            icon={t("icon_auto_awesome", "auto_awesome")}
            accentVar="var(--warning)"
            iconColorClass="text-[var(--warning)]"
            badgeIcon={t("icon_architecture", "architecture")}
            badgeLabel={`${pendingSandboxMods.length} ${t("pending", "Pending")}`}
            overline={t("term_mods", "{Mods}")}
            title={t("mason_create_new_mod_lead_title", "Build New {Mod}")}
            description={t(
              "mason_create_new_mod_lead_desc",
              "Create a {mod} from scratch using Community Asset Kits, inline game guides, or the Game Asset Cloner."
            )}
            onClick={() => {
              setActiveMod(null);
              setTopStackedDrawer("creation");
              setIsCreationStudioOpen(true);
            }}
            footer={renderDualButtonFooter(
              {
                icon: t("icon_add_box", "add_box"),
                label: t("studio_chip_new_mod", "New {Mod}"),
                onClick: () => {
                  setActiveMod(null);
                  setTopStackedDrawer("creation");
                  setIsCreationStudioOpen(true);
                },
              },
              {
                icon: isImporting ? t("icon_sync", "sync") : t("icon_upload", "upload"),
                label: isImporting
                  ? t("btn_importing", "Importing...")
                  : t("btn_import", "Import"),
                onClick: () => {
                  if (!isImporting) handleImportToSandbox();
                },
              }
            )}
          />
          {pendingSandboxMods.slice(0, 7).map((mod) => renderSandboxCard(mod, "creation"))}
        </div>
      </div>

      {/* LANE 2: {NEXUS} */}
      <div className="flex flex-col gap-4 w-full">
        <CommandScreenSectionHeading
          title={t("tab_nexus", "{Nexus}")}
          subtitle={t(
            "mason_artifacts_nexus_lane_sub",
            "Published Spoke {Nexus} {mods} with verified creator lineage and automated direct CDN delivery"
          )}
          icon={t("icon_cloud_done", "cloud_done")}
          iconColorClass="text-[var(--accent)]"
          onJump={() =>
            openLaneViewAllDrawer(
              "artifacts_nexus",
              t("tab_nexus", "{Nexus}"),
              `${filteredNexusMods.length} ${t("term_mods", "{Mods}")}`
            )
          }
        />
        <div className="sa-card-grid">
          <LiquidGlassAlertCard
            isAlertCard={true}
            tintedBorder={true}
            icon={t("icon_cloud_done", "cloud_done")}
            accentVar="var(--accent)"
            iconColorClass="text-[var(--accent)]"
            badgeIcon={t("icon_verified", "verified")}
            badgeLabel={`${filteredNexusMods.length} ${t("tab_nexus", "{Nexus}")}`}
            overline={t("term_mods", "{Mods}")}
            title={t("mason_anchor_nexus_releases_title", "{Nexus} Releases")}
            description={t(
              "mason_anchor_nexus_releases_desc",
              "Ship verified releases with FIDO2-attested Ed25519 lineage and SHA-256 direct CDN downloads."
            )}
            onClick={() => openGuidedWizardForMod(filteredNexusMods[0], false)}
            footer={renderDualButtonFooter(
              {
                icon: t("icon_rocket_launch", "rocket_launch"),
                label: t("guided_rel_short_btn", "Guided Release"),
                onClick: () => openGuidedWizardForMod(filteredNexusMods[0], false),
              },
              {
                icon: t("icon_open_in_new", "open_in_new"),
                label: `${t("view_all", "View All")} (${filteredNexusMods.length})`,
                onClick: () =>
                  openLaneViewAllDrawer(
                    "artifacts_nexus",
                    t("tab_nexus", "{Nexus}"),
                    `${filteredNexusMods.length} ${t("term_mods", "{Mods}")}`
                  ),
              }
            )}
          />
          {filteredNexusMods.slice(0, 7).map((mod: any) => (
            <ArtifactCard
              key={`art_nx_${mod.id}`}
              mod={mod}
              activeModId={activeMod?.id}
              onClick={() =>
                mod._pendingSandboxBuild
                  ? openSandboxMod(mod._pendingSandboxBuild)
                  : openCloudMod(mod)
              }
            />
          ))}
        </div>
      </div>

      {/* LANE 3: STATIC EDGE */}
      <div className="flex flex-col gap-4 w-full">
        <CommandScreenSectionHeading
          title={t("mason_lane_static_edge", "Static Edge")}
          subtitle={t(
            "mason_artifacts_edge_lane_sub",
            "Sovereign .sanctuary.catalog.json & .sanctuary.manifest.json feeds hosted on R2, GitHub, Codeberg, GitLab, or your domain"
          )}
          icon={t("icon_hub", "hub")}
          iconColorClass="text-[var(--success)]"
          onJump={() =>
            openLaneViewAllDrawer(
              "artifacts_edge",
              t("mason_lane_static_edge", "Static Edge"),
              `${filteredStaticEdgeMods.length} ${t("term_mods", "{Mods}")}`
            )
          }
        />
        <div className="sa-card-grid">
          <LiquidGlassAlertCard
            isAlertCard={true}
            tintedBorder={true}
            icon={t("icon_rocket_launch", "rocket_launch")}
            accentVar="var(--success)"
            iconColorClass="text-[var(--success)]"
            badgeIcon={t("icon_hub", "hub")}
            badgeLabel={`${filteredStaticEdgeMods.length} ${t("mason_lane_static_edge", "Static Edge")}`}
            overline={t("term_mods", "{Mods}")}
            title={t("mason_anchor_edge_push_title", "Static Edge Distribution")}
            description={t(
              "mason_anchor_edge_push_desc",
              "Package once and push signed .zip archives + failover CDN mirrors to any sovereign static host with $0 lock-in."
            )}
            onClick={() => openGuidedWizardForMod(filteredStaticEdgeMods[0], false)}
            footer={renderDualButtonFooter(
              {
                icon: t("icon_cloud_upload", "cloud_upload"),
                label: t("guided_rel_multihost_short_btn", "Multi-Host Push"),
                onClick: () => openGuidedWizardForMod(filteredStaticEdgeMods[0], false),
              },
              {
                icon: t("icon_menu_book", "menu_book"),
                label: t("studio_static_guide_short_btn", "Polling Guide"),
                onClick: () => setIsStaticGuideOpen(true),
              }
            )}
          />
          {filteredStaticEdgeMods.slice(0, 7).map((item) =>
            renderStaticEdgeCard(item, "release")
          )}
        </div>
      </div>
    </div>
  );

  const renderRegistryTab = () => (
    <div className="flex flex-col gap-10 pb-16 animate-in fade-in slide-in-from-bottom-4 duration-500">
      {/* LANE 1: SANDBOX METADATA (PENDING SYNC) */}
      <div className="flex flex-col gap-4 w-full">
        <CommandScreenSectionHeading
          title={t("mason_reg_lane_sandbox_pending_title", "Pending Metadata & Lineage")}
          subtitle={t(
            "mason_reg_lane_sandbox_pending_sub",
            "Pending Sandbox {mods} not yet linked to {Nexus} or Static Edge — link to an existing {mod} or configure {Lab} readiness"
          )}
          icon={t("icon_link", "link")}
          iconColorClass="text-[var(--warning)]"
          onJump={() =>
            openLaneViewAllDrawer(
              "registry_sandbox",
              t("mason_reg_lane_sandbox_pending_title", "Pending Metadata & Lineage"),
              `${pendingSandboxMods.length} ${t("term_mods", "{Mods}")}`
            )
          }
        />
        <div className="sa-card-grid">
          <LiquidGlassAlertCard
            isAlertCard={true}
            tintedBorder={true}
            icon={t("icon_link", "link")}
            accentVar="var(--warning)"
            iconColorClass="text-[var(--warning)]"
            badgeIcon={t("icon_inventory_2", "inventory_2")}
            badgeLabel={`${pendingSandboxMods.length} ${t("pending", "Pending")}`}
            overline={t("mason_tab_registry", "Registry")}
            title={t("studio_entry_link_title", "Link to Existing {Mod}")}
            description={t(
              "mason_reg_anchor_sandbox_desc",
              "Started as a New {Mod} by mistake? Re-link any Sandbox draft to an existing {Nexus} or Static Edge {mod} in 1 click."
            )}
            onClick={() => {
              if (pendingSandboxMods[0] || filteredSandboxMods[0]) {
                openSandboxMod(pendingSandboxMods[0] || filteredSandboxMods[0], true);
              } else {
                handleImportToSandbox();
              }
            }}
            footer={renderDualButtonFooter(
              {
                icon: t("icon_link", "link"),
                label: t("mason_btn_link_mod_short", "Link {Mod}"),
                onClick: () => {
                  if (pendingSandboxMods[0] || filteredSandboxMods[0]) {
                    openSandboxMod(pendingSandboxMods[0] || filteredSandboxMods[0], true);
                  } else {
                    handleImportToSandbox();
                  }
                },
              },
              {
                icon: t("icon_open_in_new", "open_in_new"),
                label: `${t("view_all", "View All")} (${pendingSandboxMods.length})`,
                onClick: () =>
                  openLaneViewAllDrawer(
                    "registry_sandbox",
                    t("mason_reg_lane_sandbox_pending_title", "Pending Metadata & Lineage"),
                    `${pendingSandboxMods.length} ${t("term_mods", "{Mods}")}`
                  ),
              }
            )}
          />
          {pendingSandboxMods.slice(0, 7).map((mod) => renderSandboxCard(mod, "metadata"))}
        </div>
      </div>

      {/* LANE 2: {NEXUS} METADATA */}
      <div className="flex flex-col gap-4 w-full">
        <CommandScreenSectionHeading
          title={t("mason_reg_lane_nexus_title", "{Nexus} Metadata")}
          subtitle={t(
            "mason_recent_mods_sub",
            "Click any {mod} to edit cloud metadata directly"
          )}
          icon={t("icon_inventory_2", "inventory_2")}
          iconColorClass="text-[var(--accent)]"
          onJump={() =>
            openLaneViewAllDrawer(
              "registry_nexus",
              t("mason_reg_lane_nexus_title", "{Nexus} Metadata"),
              `${filteredNexusMods.length} ${t("term_mods", "{Mods}")}`
            )
          }
        />
        <div className="sa-card-grid">
          <LiquidGlassAlertCard
            isAlertCard={true}
            tintedBorder={true}
            icon={t("icon_sync", "sync")}
            accentVar="var(--accent)"
            iconColorClass="text-[var(--accent)]"
            badgeIcon={t("icon_cloud_done", "cloud_done")}
            badgeLabel={`${filteredNexusMods.length} ${t("tab_nexus", "{Nexus}")}`}
            overline={t("mason_tab_registry", "Registry")}
            title={t("mason_reg_anchor_nexus_title", "Sync {Nexus} Dossiers")}
            description={t(
              "mason_reg_anchor_nexus_desc",
              "Update supported game patches, DLC requirements, dependencies, conflicts, and status notices across Spoke Registry."
            )}
            onClick={() => {
              if (filteredNexusMods[0]) openCloudMod(filteredNexusMods[0]);
            }}
            footer={renderDualButtonFooter(
              {
                icon: t("icon_edit_note", "edit_note"),
                label: t("mason_btn_sync_meta_short", "Sync Metadata"),
                onClick: () => {
                  if (filteredNexusMods[0]) openCloudMod(filteredNexusMods[0]);
                },
              },
              {
                icon: t("icon_open_in_new", "open_in_new"),
                label: `${t("view_all", "View All")} (${filteredNexusMods.length})`,
                onClick: () =>
                  openLaneViewAllDrawer(
                    "registry_nexus",
                    t("mason_reg_lane_nexus_title", "{Nexus} Metadata"),
                    `${filteredNexusMods.length} ${t("term_mods", "{Mods}")}`
                  ),
              }
            )}
          />
          {filteredNexusMods.slice(0, 7).map((mod: any) => (
            <ArtifactCard
              key={`reg_nx_${mod.id}`}
              mod={mod}
              activeModId={activeMod?.id}
              onClick={() =>
                mod._pendingSandboxBuild
                  ? openSandboxMod(mod._pendingSandboxBuild)
                  : openCloudMod(mod)
              }
            />
          ))}
        </div>
      </div>

      {/* LANE 3: STATIC EDGE METADATA */}
      <div className="flex flex-col gap-4 w-full">
        <CommandScreenSectionHeading
          title={t("mason_reg_lane_edge_title", "Static Edge Metadata")}
          subtitle={t(
            "mason_reg_lane_edge_sub",
            "Push metadata-only updates to your Static Edge manifests & catalogs while keeping existing binary payloads untouched"
          )}
          icon={t("icon_cloud_sync", "cloud_sync")}
          iconColorClass="text-[var(--success)]"
          onJump={() =>
            openLaneViewAllDrawer(
              "registry_edge",
              t("mason_reg_lane_edge_title", "Static Edge Metadata"),
              `${filteredStaticEdgeMods.length} ${t("term_mods", "{Mods}")}`
            )
          }
        />
        <div className="sa-card-grid">
          <LiquidGlassAlertCard
            isAlertCard={true}
            tintedBorder={true}
            icon={t("icon_cloud_sync", "cloud_sync")}
            accentVar="var(--success)"
            iconColorClass="text-[var(--success)]"
            badgeIcon={t("icon_verified_user", "verified_user")}
            badgeLabel={`${filteredStaticEdgeMods.length} ${t("mason_lane_static_edge", "Static Edge")}`}
            overline={t("mason_tab_registry", "Registry")}
            title={t("mason_anchor_meta_edge_title", "Metadata-Only Edge Push")}
            description={t(
              "mason_anchor_meta_edge_desc",
              "Push game patch compatibility, status fixes, and dependency rules to Static Edge hosts & {Nexus} without re-uploading binaries."
            )}
            onClick={() =>
              openGuidedWizardForMod(
                filteredStaticEdgeMods[0] || filteredSandboxMods[0] || filteredNexusMods[0],
                true
              )
            }
            footer={renderDualButtonFooter(
              {
                icon: t("icon_cloud_sync", "cloud_sync"),
                label: t("mason_btn_meta_push_short", "Edge Sync"),
                onClick: () =>
                  openGuidedWizardForMod(
                    filteredStaticEdgeMods[0] || filteredSandboxMods[0] || filteredNexusMods[0],
                    true
                  ),
              },
              {
                icon: t("icon_open_in_new", "open_in_new"),
                label: `${t("view_all", "View All")} (${filteredStaticEdgeMods.length})`,
                onClick: () =>
                  openLaneViewAllDrawer(
                    "registry_edge",
                    t("mason_reg_lane_edge_title", "Static Edge Metadata"),
                    `${filteredStaticEdgeMods.length} ${t("term_mods", "{Mods}")}`
                  ),
              }
            )}
          />
          {filteredStaticEdgeMods.slice(0, 7).map((item) =>
            renderStaticEdgeCard(item, "metadata")
          )}
        </div>
      </div>
    </div>
  );

  const renderOpenIssueNodes = (qOverride?: string) => {
    const q = (qOverride !== undefined ? qOverride : "").trim().toLowerCase();
    const dmcaSlice = q
      ? filteredModDmcaNotices.filter(
          (n) =>
            (n.id || "").toLowerCase().includes(q) ||
            (n.work_description || "").toLowerCase().includes(q)
        )
      : filteredModDmcaNotices;
    const compSlice = q
      ? filteredComplianceFlags.filter(
          (f) =>
            (f.mod_name || "").toLowerCase().includes(q) ||
            (f.status_reason || "").toLowerCase().includes(q)
        )
      : filteredComplianceFlags;
    const flaggedSlice = q
      ? flaggedMods.filter((m) => String(m.name || "").toLowerCase().includes(q))
      : flaggedMods;
    const telemSlice = q
      ? openTelemetryItems.filter((it) => matchesTelemetryQuery(it, q))
      : openTelemetryItems;

    return [
      ...dmcaSlice.map((notice) => (
        <MasonDmcaClaimCard
          key={`iss_dmca_${notice.id}`}
          notice={notice}
          onSelect={setSelectedDmcaNotice}
        />
      )),
      ...compSlice.map((flagItem) => (
        <MasonComplianceFlagCard
          key={`iss_comp_${flagItem.mod_id}`}
          item={flagItem}
          onSelect={setSelectedComplianceFlag}
        />
      )),
      ...flaggedSlice.map((mod: any) => (
        <ArtifactCard
          key={`iss_flag_${mod.id}`}
          mod={mod}
          activeModId={activeMod?.id}
          onClick={() => openCloudMod(mod)}
        />
      )),
      ...telemSlice.map((it) =>
        renderUnifiedMasonItemCard({
          item: it,
          t,
          onSelect: handleOpenUnifiedItem,
        })
      ),
    ];
  };

  const renderResolvedIssueNodes = (qOverride?: string) => {
    const q = (qOverride !== undefined ? qOverride : "").trim().toLowerCase();
    const list = q
      ? resolvedTelemetryItems.filter((it) => matchesTelemetryQuery(it, q))
      : resolvedTelemetryItems;
    return list.map((it) =>
      renderUnifiedMasonItemCard({
        item: it,
        t,
        onSelect: handleOpenUnifiedItem,
      })
    );
  };

  const renderClosedIssueNodes = (qOverride?: string) => {
    const q = (qOverride !== undefined ? qOverride : "").trim().toLowerCase();
    const dmcaClosed = q
      ? closedDmcaNotices.filter((n) => (n.work_description || "").toLowerCase().includes(q))
      : closedDmcaNotices;
    const compClosed = q
      ? closedComplianceFlags.filter((f) => (f.mod_name || "").toLowerCase().includes(q))
      : closedComplianceFlags;
    const telemClosed = q
      ? closedTelemetryItems.filter((it) => matchesTelemetryQuery(it, q))
      : closedTelemetryItems;
    return [
      ...dmcaClosed.map((notice) => (
        <MasonDmcaClaimCard
          key={`closed_dmca_${notice.id}`}
          notice={notice}
          onSelect={setSelectedDmcaNotice}
        />
      )),
      ...compClosed.map((flagItem) => (
        <MasonComplianceFlagCard
          key={`closed_comp_${flagItem.mod_id}`}
          item={flagItem}
          onSelect={setSelectedComplianceFlag}
        />
      )),
      ...telemClosed.map((it) =>
        renderUnifiedMasonItemCard({
          item: it,
          t,
          onSelect: handleOpenUnifiedItem,
        })
      ),
    ];
  };

  const renderIssuesTab = () => {
    const openNodes = renderOpenIssueNodes();
    const resolvedNodes = renderResolvedIssueNodes();
    const closedNodes = renderClosedIssueNodes();

    return (
      <div className="flex flex-col gap-10 pb-16 animate-in fade-in slide-in-from-bottom-4 duration-500">
        {/* LANE 1: OPEN */}
        <div className="flex flex-col gap-4 w-full">
          <CommandScreenSectionHeading
            title={t("ticket_status_open", "Open")}
            subtitle={t(
              "mason_issues_open_lane_sub",
              "Active {Lab} crash signatures, {Citizen} bug tickets, compliance notices, DMCA claims, and flagged {mods}"
            )}
            icon={t("icon_warning", "warning")}
            iconColorClass={
              openNodes.length > 0 ? "text-[var(--danger)]" : "text-[var(--success)]"
            }
            onJump={() =>
              openLaneViewAllDrawer(
                "issues_open",
                t("ticket_status_open", "Open"),
                `${openNodes.length} ${t("mason_tab_issues", "Issues")}`
              )
            }
          />
          <div className="sa-card-grid">
            <LiquidGlassAlertCard
              isAlertCard={true}
              tintedBorder={true}
              icon={t("icon_bug_report", "bug_report")}
              accentVar={openNodes.length > 0 ? "var(--danger)" : "var(--success)"}
              iconColorClass={
                openNodes.length > 0 ? "text-[var(--danger)]" : "text-[var(--success)]"
              }
              badgeIcon={t("icon_terminal", "terminal")}
              badgeLabel={`${openNodes.length} ${t("ticket_status_open", "Open")}`}
              overline={t("mason_tab_issues", "Issues")}
              title={t("mason_issues_open_anchor_title", "Active Triage & {Lab} Repro")}
              description={t(
                "mason_lab_active_lead_desc",
                "Open any signature to load its exact Tier 0 loadout and scrubbed settings into your {Lab} Test Bench."
              )}
              onClick={() =>
                openLaneViewAllDrawer(
                  "issues_open",
                  t("ticket_status_open", "Open"),
                  `${openNodes.length} ${t("mason_tab_issues", "Issues")}`
                )
              }
              footer={renderDualButtonFooter(
                {
                  icon: t("icon_download", "download"),
                  label: t("mason_btn_sync_rig_short", "Sync to Rig"),
                  onClick: () => {
                    void handleSyncAllToRig();
                  },
                },
                {
                  icon: t("icon_open_in_new", "open_in_new"),
                  label: `${t("view_all", "View All")} (${openNodes.length})`,
                  onClick: () =>
                    openLaneViewAllDrawer(
                      "issues_open",
                      t("ticket_status_open", "Open"),
                      `${openNodes.length} ${t("mason_tab_issues", "Issues")}`
                    ),
                }
              )}
            />
            {openNodes.slice(0, 7)}
          </div>
        </div>

        {/* LANE 2: RESOLVED */}
        <div className="flex flex-col gap-4 w-full">
          <CommandScreenSectionHeading
            title={t("ticket_status_resolved", "Resolved")}
            subtitle={t(
              "mason_lab_resolved_lane_sub",
              "Preserved root-cause notes and fixed version records (kept intact even after raw logs are slimmed)"
            )}
            icon={t("icon_check_circle", "check_circle")}
            iconColorClass="text-[var(--success)]"
            onJump={() =>
              openLaneViewAllDrawer(
                "issues_resolved",
                t("ticket_status_resolved", "Resolved"),
                `${resolvedNodes.length} ${t("ticket_status_resolved", "Resolved")}`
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
              badgeIcon={t("icon_cleaning_services", "cleaning_services")}
              badgeLabel={`${resolvedNodes.length} ${t("ticket_status_resolved", "Resolved")}`}
              overline={t("mason_tab_issues", "Issues")}
              title={t("mason_lab_resolved_lane_title", "Resolved & Documented Fixes")}
              description={t(
                "mason_lab_resolved_lead_desc",
                "Search your past root-cause notes and workaround solutions across previous {mod} and game versions."
              )}
              onClick={() =>
                openLaneViewAllDrawer(
                  "issues_resolved",
                  t("ticket_status_resolved", "Resolved"),
                  `${resolvedNodes.length} ${t("ticket_status_resolved", "Resolved")}`
                )
              }
              footer={renderDualButtonFooter(
                {
                  icon: t("icon_cleaning_services", "cleaning_services"),
                  label: t("mason_btn_slim_logs_short", "Slim Spoke Logs"),
                  onClick: () => {
                    void handleSlimSpokeBloat();
                  },
                },
                {
                  icon: t("icon_open_in_new", "open_in_new"),
                  label: `${t("view_all", "View All")} (${resolvedNodes.length})`,
                  onClick: () =>
                    openLaneViewAllDrawer(
                      "issues_resolved",
                      t("ticket_status_resolved", "Resolved"),
                      `${resolvedNodes.length} ${t("ticket_status_resolved", "Resolved")}`
                    ),
                }
              )}
            />
            {resolvedNodes.slice(0, 7)}
          </div>
        </div>

        {/* LANE 3: CLOSED */}
        <div className="flex flex-col gap-4 w-full">
          <CommandScreenSectionHeading
            title={t("filter_closed", "Closed")}
            subtitle={t(
              "mason_issues_closed_lane_sub",
              "Dismissed reports, cleared compliance records, and local SSD rig telemetry retention"
            )}
            icon={t("icon_done_all", "done_all")}
            iconColorClass="text-[var(--accent)]"
            onJump={() =>
              openLaneViewAllDrawer(
                "issues_closed",
                t("filter_closed", "Closed"),
                `${closedIssuesCount} ${t("filter_closed", "Closed")}`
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
              badgeLabel={`${formatMbShort(rigStats.total_bytes)} / ${rigStats.rules.max_storage_mb} MB`}
              overline={t("mason_rig_vault_status_label", "Local Rig Vault")}
              title={t("mason_qa_ssd_purge_title", "SSD Vault & Purge Rules")}
              description={t(
                "mason_rig_vault_lead_desc",
                "Keep Zero-PII reports and troubleshooting notes on your own rig with automatic SSD caps and raw-log slimming."
              )}
              onClick={() => setIsSsdVaultModalOpen(true)}
              footer={renderDualButtonFooter(
                {
                  icon: t("icon_tune", "tune"),
                  label: t("mason_btn_ssd_rules_short", "SSD Purge Rules"),
                  onClick: () => setIsSsdVaultModalOpen(true),
                },
                {
                  icon: t("icon_open_in_new", "open_in_new"),
                  label: `${t("view_all", "View All")} (${closedNodes.length})`,
                  onClick: () =>
                    openLaneViewAllDrawer(
                      "issues_closed",
                      t("filter_closed", "Closed"),
                      `${closedNodes.length} ${t("filter_closed", "Closed")}`
                    ),
                }
              )}
            />
            {closedNodes.slice(0, 7)}
          </div>
        </div>
      </div>
    );
  };

  const renderLaneViewAllDrawerCards = () => {
    if (!laneDrawer) return [];
    const q = laneDrawerSearch.trim().toLowerCase();
    const filterByName = (list: any[]) =>
      !q
        ? list
        : list.filter(
            (m) =>
              String(m?.name || "").toLowerCase().includes(q) ||
              String(m?.id || m?.artifact_id || "").toLowerCase().includes(q)
          );

    switch (laneDrawer.lane) {
      case "artifacts_sandbox":
        return filterByName(pendingSandboxMods).map((m) => renderSandboxCard(m, "creation"));
      case "registry_sandbox":
        return filterByName(pendingSandboxMods).map((m) => renderSandboxCard(m, "metadata"));
      case "artifacts_nexus":
      case "registry_nexus":
        return filterByName(filteredNexusMods).map((m: any) => (
          <ArtifactCard
            key={`drawer_nx_${m.id}`}
            mod={m}
            activeModId={activeMod?.id}
            onClick={() =>
              m._pendingSandboxBuild
                ? openSandboxMod(m._pendingSandboxBuild)
                : openCloudMod(m)
            }
          />
        ));
      case "artifacts_edge":
        return filterByName(filteredStaticEdgeMods).map((it) =>
          renderStaticEdgeCard(it, "release")
        );
      case "registry_edge":
        return filterByName(filteredStaticEdgeMods).map((it) =>
          renderStaticEdgeCard(it, "metadata")
        );
      case "issues_open":
        return renderOpenIssueNodes(q);
      case "issues_resolved":
        return renderResolvedIssueNodes(q);
      case "issues_closed":
        return renderClosedIssueNodes(q);
    }
  };

  const isSandboxPublishLocked =
    ((Number(activeMod?.compliance_tier || 0) === 0 &&
      Boolean(activeMod?.hash && !existingHashes.has(activeMod.hash))) ||
      requireMasonLabTest) &&
    !isActiveModLabVerified;

  return (
    <ElevatedHubLayout
      headerTitle={t("term_mods", "Mods & Artifacts")}
      headerIcon={t("icon_deployed_code", "deployed_code")}
      search={searchTerm}
      onSearchChange={setSearchTerm}
      searchPlaceholder={t("search_ph", "Search {mods}...") as string}
      tabs={tabs}
      activeTab={hubTab}
      onTabChange={(id) => setHubTab(normalizeMasonModsHubTab(id as LegacyMasonViewTabId))}
      hideSearch={hubTab === "overview"}
      actions={[
        {
          id: "build_new_mod",
          icon: t("icon_auto_awesome", "auto_awesome"),
          label: t("mason_create_new_mod_lead_title", "Build New {Mod}") as string,
          onClick: () => {
            setActiveMod(null);
            setTopStackedDrawer("creation");
            setIsCreationStudioOpen(true);
          },
        },
        {
          id: "import_sandbox_mod",
          icon: t("icon_upload", "upload"),
          label: t("mason_import_sandbox_title", "Import {Mod}") as string,
          onClick: () => {
            if (!isImporting) handleImportToSandbox();
          },
        },
        {
          id: "static_polling_guide",
          icon: t("icon_menu_book", "menu_book"),
          label: t("studio_static_guide_btn", "Static Polling Guide") as string,
          onClick: () => setIsStaticGuideOpen(true),
        },
        {
          id: "toggle_group_families",
          icon: groupFamilies
            ? t("icon_account_tree", "account_tree")
            : t("icon_view_module", "view_module"),
          label: groupFamilies
            ? t("studio_group_families", "Group {Mod} Families")
            : t("studio_flat_list", "Flat List"),
          onClick: () => setGroupFamilies(!groupFamilies),
        },
      ]}
      primaryPopover={
        hubTab === "artifacts" || hubTab === "registry"
          ? {
              icon: t("icon_tune", "tune"),
              label: t("filters", "Filters"),
              content: (
                <div className="flex flex-col w-[300px] p-4 max-w-[calc(100vw-40px)] gap-4">
                  <div className="flex flex-col gap-2">
                    <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                      {t("category", "Category")}
                    </span>
                    <CustomDropdown
                      flat={true}
                      variant="pill"
                      disableTint={true}
                      value={activeCategory}
                      onChange={(val: string[]) => {
                        setActiveCategory(val[0]);
                        setActiveSubType("ALL");
                      }}
                      options={[
                        { id: "ALL", label: t("filter_all", "All") },
                        ...modCategories.map((c: any) => ({
                          id: c.id,
                          label: t(c.lexicon_key || "", c.label || c.id),
                        })),
                      ]}
                    />
                  </div>
                  <div className="flex flex-col gap-2">
                    <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                      {t("status", "Status")}
                    </span>
                    <CustomDropdown
                      flat={true}
                      variant="pill"
                      disableTint={true}
                      value={statusFilter}
                      onChange={(val: string[]) => setStatusFilter(val[0])}
                      options={[
                        { id: "ALL", label: t("filter_all", "All") },
                        { id: "stable", label: t("status_stable", "Stable") },
                        { id: "under_review", label: t("status_dd_review", "Under Review") },
                        { id: "pending", label: t("pending", "Pending") },
                        { id: "unstable", label: t("label_unstable", "Unstable") },
                        { id: "corrupted", label: t("status_corrupted", "Corrupted") },
                      ]}
                    />
                  </div>
                </div>
              ),
            }
          : undefined
      }
    >
      {isLoading && (hubTab === "artifacts" || hubTab === "registry") ? (
        <EmptyState icon={t("icon_sync", "sync")} title={t("scanning", "Scanning...")} />
      ) : hubTab === "overview" ? (
        renderLanding()
      ) : hubTab === "artifacts" ? (
        renderArtifactsTab()
      ) : hubTab === "registry" ? (
        renderRegistryTab()
      ) : (
        renderIssuesTab()
      )}

      {isEditorOpen && activeMod && (
        <SidePanel
          isOpen={isEditorOpen}
          onClose={() => setIsEditorOpen(false)}
          title={
            editorMode === "registry"
              ? t("ui_edit_metadata", "Edit Metadata")
              : t("mason_metadata_record_title", "Metadata Record")
          }
          subtitle={
            editorMode === "registry"
              ? `UUID: ${activeMod?.id}`
              : `${t("hash_prefix", "HASH:")} ${formatDisplayHash(activeMod?.hash)}`
          }
          icon={t("icon_inventory_2", "inventory_2")}
          widthClass="w-[92vw] md:w-[min(1120px,calc(100vw-var(--sidebarWidth,260px)-2.5rem))]"
          backdropZ={topStackedDrawer === "metadata" ? "z-[55000]" : "z-[50000]"}
          panelZ={topStackedDrawer === "metadata" ? "z-[55001]" : "z-[50001]"}
          noScroll
          noPadding
          headerActions={
            <>
              <PanelHeaderGroup>
                <PanelHeaderButton
                  icon={t("icon_rocket_launch", "rocket_launch")}
                  onClick={() => openGuidedWizardForMod(activeMod, false)}
                  disabled={isCommitting}
                  tooltip={t("guided_rel_open_btn", "Guided Release & Multi-Host Push")}
                />
                {editorMode === "sandbox" && isVerifiedMason && (
                  <PanelHeaderButton
                    icon={
                      isSandboxPublishLocked
                        ? t("icon_lock", "lock")
                        : t("icon_sync", "sync")
                    }
                    onClick={handleSyncToNetwork}
                    disabled={isCommitting || isSandboxPublishLocked}
                    tooltip={
                      isSandboxPublishLocked
                        ? t("lab_tooltip_publish_locked", "Publish Locked (Lab Test Required)")
                        : isCommitting
                          ? t("btn_syncing", "Syncing...")
                          : t("sandbox_btn_sync", "Sync to Network")
                    }
                    variant="accent"
                  />
                )}
                {editorMode === "registry" && (
                  <PanelHeaderButton
                    icon={t("icon_save", "save")}
                    tooltip={t("save_meta", "Save Changes")}
                    onClick={handleSaveCloudModChanges}
                    disabled={isCommitting}
                    variant="accent"
                  />
                )}
              </PanelHeaderGroup>

              <PanelHeaderGroup overflow>
                {editorMode === "sandbox" && (
                  <PanelHeaderButton
                    icon={t("icon_link", "link")}
                    onClick={() => setRelinkTriggerCount((c) => c + 1)}
                    tooltip={t("studio_btn_relink_existing", "Link / Switch Existing {Mod}")}
                  />
                )}
                {editorMode === "sandbox" && (
                  <PanelHeaderButton
                    icon={t("icon_architecture", "architecture")}
                    onClick={() => {
                      setTopStackedDrawer("creation");
                      setIsCreationStudioOpen(true);
                    }}
                    tooltip={t(
                      "metadata_open_creation_studio_overlay",
                      "Open {Mod} Creation Studio On Top"
                    )}
                  />
                )}
                <PanelHeaderButton
                  icon={t("icon_cloud_sync", "cloud_sync")}
                  onClick={() => openGuidedWizardForMod(activeMod, true)}
                  disabled={isCommitting}
                  tooltip={t("mason_anchor_meta_edge_title", "Metadata-Only Edge Push")}
                />
                <PanelHeaderButton
                  icon={t("icon_move_to_inbox", "move_to_inbox")}
                  onClick={handleExportRelease}
                  disabled={isCommitting}
                  tooltip={t("btn_export_release", "Export Release")}
                />
                <PanelHeaderButton
                  icon={t("icon_menu_book", "menu_book")}
                  onClick={() => setIsStaticGuideOpen(true)}
                  tooltip={t("studio_static_guide_btn", "Static Polling Guide")}
                />
                {editorMode === "sandbox" && (
                  <PanelHeaderButton
                    icon={t("icon_delete", "delete")}
                    onClick={handlePurge}
                    disabled={isCommitting}
                    tooltip={confirmPurge ? t("ui_confirm_delete", "Confirm") : t("purge", "Purge")}
                    variant="danger"
                  />
                )}
              </PanelHeaderGroup>
            </>
          }
        >
          <ArtifactWorkspace
            mode={editorMode}
            activeTab={studioTab}
            onTabChange={setStudioTab}
            mod={activeMod}
            onUpdateMod={setActiveMod}
            masonId={masonId}
            masonName={masonName}
            isVerifiedMason={isVerifiedMason}
            vaultPath={vaultPath}
            allMyMods={existingMods}
            sandboxMods={sandboxMods}
            onSwitchMod={(target) =>
              target.isLocalSandbox ? openSandboxMod(target) : openCloudMod(target)
            }
            onRefreshParentList={() => {
              setFamilyRefreshTick((n) => n + 1);
              fetchExistingMods();
            }}
            onExportRelease={handleExportRelease}
            onOpenGuidedRelease={() => openGuidedWizardForMod(activeMod, false)}
            onSyncToNetwork={editorMode === "sandbox" ? handleSyncToNetwork : undefined}
            onSaveCloudChanges={editorMode === "registry" ? handleSaveCloudModChanges : undefined}
            relinkTriggerCount={relinkTriggerCount}
            isCommitting={isCommitting}
            isAlreadySynced={Boolean(activeMod.hash && existingHashes.has(activeMod.hash))}
          >
            <div className="flex flex-col gap-6 pb-4">
              <SidePanelTitleInput
                value={(activeMod.name || "").split(/[\\/]/).pop() || activeMod.name || ""}
                onChange={(val) =>
                  setActiveMod({
                    ...activeMod,
                    physical_path: activeMod.physical_path || activeMod.name,
                    name: val,
                  })
                }
                placeholder={t("label_modname", "{Mod} Name")}
              />

              {editorMode === "sandbox" && (
                <LabVerificationGate
                  dnaHash={activeMod.hash}
                  modName={
                    (activeMod.name || "Sandbox Artifact").split(/[\\/]/).pop() ||
                    "Sandbox Artifact"
                  }
                  physicalPath={activeMod.physical_path || activeMod.name}
                  isSandboxMod={true}
                  roleContext="mason"
                  isGateRequired={
                    (Number(activeMod?.compliance_tier || 0) === 0 &&
                      Boolean(activeMod?.hash && !existingHashes.has(activeMod.hash))) ||
                    requireMasonLabTest
                  }
                  onStatusChange={(st) => setIsActiveModLabVerified(st.verified)}
                />
              )}

              <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                <div className="flex flex-col gap-2">
                  <label className="text-[9px] font-black text-[var(--subtext)] opacity-60 capitalize tracking-widest ml-2">
                    {t("category", "Category")}
                  </label>
                  <CustomClassificationDropdown
                    value={activeMod.category_override || "Script"}
                    onChange={(val: string) => setActiveMod({ ...activeMod, category_override: val })}
                  />
                </div>

                <div className="flex flex-col gap-2">
                  <label className="text-[9px] font-black text-[var(--subtext)] opacity-60 capitalize tracking-widest ml-2">
                    {t("label_subclass", "Subcategory")}
                  </label>
                  <input
                    value={activeMod.sub_type || ""}
                    onChange={(e) => setActiveMod({ ...activeMod, sub_type: e.target.value })}
                    placeholder={t("placeholder_subclass", "Subcategory")}
                    className="h-11 glass-surface rounded-xl px-4 text-[var(--text)] text-xs font-bold focus:outline-none focus:theme-border-accent"
                  />
                </div>

                <div className="flex flex-col gap-2">
                  <label className="text-[9px] font-black text-[var(--subtext)] opacity-60 capitalize tracking-widest ml-2">
                    {t("label_mason_version", "{Mason} Version")}
                  </label>
                  <input
                    value={activeMod.latest_version || ""}
                    onChange={(e) => setActiveMod({ ...activeMod, latest_version: e.target.value })}
                    placeholder={t("ph_mod_version", "1.0.0")}
                    className="h-11 glass-surface rounded-xl px-4 text-[var(--text)] text-xs font-bold focus:outline-none focus:theme-border-accent"
                  />
                </div>

                <div className="flex flex-col gap-2 md:col-span-3">
                  <label className="text-[9px] font-black text-[var(--subtext)] opacity-60 capitalize tracking-widest ml-2">
                    {t("upload_desc", "Description")}
                  </label>
                  <textarea
                    value={activeMod.description || ""}
                    onChange={(e) => setActiveMod({ ...activeMod, description: e.target.value })}
                    className="glass-surface rounded-xl px-4 py-3 text-[var(--text)] text-sm font-bold min-h-[96px] custom-scrollbar resize-none focus:outline-none focus:theme-border-accent"
                  />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 col-span-full">
                  <div className="flex flex-col gap-2">
                    <label className="text-[9px] font-black text-[var(--subtext)] opacity-60 capitalize tracking-widest ml-2">
                      {t("cc_cover_url", "Cover URL")}
                    </label>
                    <input
                      value={activeMod.image_url || ""}
                      onChange={(e) => setActiveMod({ ...activeMod, image_url: e.target.value })}
                      className="h-11 glass-surface rounded-xl px-4 text-[var(--text)] text-xs font-bold focus:outline-none focus:theme-border-accent"
                    />
                  </div>

                  <div className="flex flex-col gap-2">
                    <label className="text-[9px] font-black text-[var(--subtext)] opacity-60 capitalize tracking-widest ml-2">
                      {t("ui_url", "URL")}
                    </label>
                    <input
                      value={activeMod.url || ""}
                      onChange={(e) => setActiveMod({ ...activeMod, url: e.target.value })}
                      className="h-11 glass-surface rounded-xl px-4 text-[var(--text)] text-xs font-bold focus:outline-none focus:theme-border-accent"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 col-span-full">
                  <div className="flex flex-col gap-2">
                    <label className="text-[9px] font-black text-[var(--subtext)] opacity-60 capitalize tracking-widest ml-2">
                      {t("label_condition", "Status")}
                    </label>
                    <MasonStatusDropdown
                      value={activeMod.status || "unverified"}
                      onChange={(newStatus: string) => setActiveMod({ ...activeMod, status: newStatus })}
                    />
                  </div>

                  <div className="flex flex-col gap-2">
                    <label className="text-[9px] font-black text-[var(--subtext)] opacity-60 capitalize tracking-widest ml-2">
                      {t("registry_col_safety", "Safety Tier")}
                    </label>
                    <CustomComplianceDropdown
                      value={activeMod.compliance_tier || 0}
                      onChange={(newTier: number) =>
                        setActiveMod({ ...activeMod, compliance_tier: newTier })
                      }
                      maxTier={4}
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-2 col-span-full">
                  <label
                    className={`text-[9px] font-black uppercase tracking-widest ml-2 flex items-center gap-1.5 ${activeMod.status === "corrupted" || activeMod.status === "broken"
                      ? "text-[var(--danger)]"
                      : activeMod.status === "unstable"
                        ? "text-[var(--warning)]"
                        : "text-[var(--subtext)] opacity-60"
                      }`}
                  >
                    <span className="material-symbols-outlined !text-[13px]">
                      {t("icon_report_problem", "report_problem")}
                    </span>
                    {t(
                      "label_status_issue_details",
                      "Issue & Cause Details (Corrupted / Unstable)"
                    )}
                  </label>
                  <textarea
                    value={
                      /^\[ARCHITECT\b/i.test(String(activeMod.status_reason || "").trim())
                        ? ""
                        : activeMod.status_reason || ""
                    }
                    onChange={(e) =>
                      setActiveMod({ ...activeMod, status_reason: e.target.value })
                    }
                    placeholder={t(
                      "ph_status_issue_details",
                      "Explain what the issue is and what is causing it (shown on {Citizen} Alerts & {Mod} Dossier)..."
                    )}
                    className="glass-surface rounded-xl px-4 py-3 text-[var(--text)] text-xs font-semibold min-h-[76px] custom-scrollbar resize-y border border-[color-mix(in_srgb,var(--text)_10%,transparent)] focus:outline-none focus:theme-border-accent"
                  />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 col-span-full">
                  <div className="flex flex-col gap-2">
                    <label className="text-[9px] font-black text-[var(--subtext)] opacity-60 capitalize tracking-widest ml-2">
                      {t("uploaded_date", "Uploaded Date")}
                    </label>
                    <CustomDatePicker
                      value={activeMod.created_at || null}
                      onChange={(date) => setActiveMod({ ...activeMod, created_at: date })}
                    />
                  </div>

                  <div className="flex flex-col gap-2">
                    <label className="text-[9px] font-black text-[var(--subtext)] opacity-60 capitalize tracking-widest ml-2">
                      {t("updated_date", "Updated Date")}
                    </label>
                    <CustomDatePicker
                      value={activeMod.updated_at || null}
                      onChange={(date) => setActiveMod({ ...activeMod, updated_at: date })}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 col-span-full">
                  <SidePanelPillToggle
                    checked={activeMod.is_paid || false}
                    onChange={(checked) => setActiveMod({ ...activeMod, is_paid: checked })}
                    label={t("label_is_paid", "Paid {Mod}")}
                    icon={t("icon_monetization_on", "monetization_on")}
                    variant="warning"
                  />
                  <SidePanelPillToggle
                    checked={activeMod.is_early_access || false}
                    onChange={(checked) => setActiveMod({ ...activeMod, is_early_access: checked })}
                    label={t("badge_early_access", "Early Access")}
                    icon={t("icon_science", "science")}
                    variant="accent"
                  />
                </div>

                <div className="flex flex-col gap-2 col-span-full">
                  <label className="text-[9px] font-black text-[var(--subtext)] opacity-60 capitalize tracking-widest ml-2">
                    {t("game_versions", "Game Versions")}
                  </label>
                  <GameVersionMultiSelect
                    selectedVersions={activeMod.compatible_versions || []}
                    onChange={(v) => setActiveMod({ ...activeMod, compatible_versions: v })}
                  />
                </div>
              </div>
            </div>
          </ArtifactWorkspace>
        </SidePanel>
      )}

      <ModCreationStudioSidePanel
        isOpen={isCreationStudioOpen}
        onClose={() => setIsCreationStudioOpen(false)}
        vaultPath={vaultPath}
        activeMod={activeMod}
        masonName={masonName}
        isVerifiedMason={isVerifiedMason}
        backdropZ={topStackedDrawer === "creation" ? "z-[56000]" : "z-[51000]"}
        panelZ={topStackedDrawer === "creation" ? "z-[56001]" : "z-[51001]"}
        onModBuilt={async (projectFolder) => {
          const latest = await fetchSandboxMods();
          const match = latest.find(
            (m) =>
              m.name === projectFolder ||
              String(m.name || "").startsWith(`${projectFolder}/`)
          );
          if (match) {
            hydrateSandboxModRecord(match);
          }
        }}
        onOpenMetadataOverlay={() => {
          setStudioTab("overview");
          setTopStackedDrawer("metadata");
          setIsEditorOpen(true);
        }}
        onOpenArchiveCloner={(suggestedName) => {
          setSuggestedCloneProjectName(suggestedName);
          setIsArchiveClonerOpen(true);
        }}
        onOpenTableStudio={(fp) => {
          setTableStudioTargetPath(fp);
          setIsTableStudioOpen(true);
        }}
        onOpenTextureAudioStudio={(fp) => {
          setTexAudioTargetPath(fp);
          setIsTexAudioStudioOpen(true);
        }}
        onOpenMesh3dStudio={(fp) => {
          setMesh3dTargetPath(fp);
          setIsMesh3dStudioOpen(true);
        }}
        onOpenModularInstaller={() => setIsModularInstallerOpen(true)}
        onOpenHasherGallery={() => setIsRecipeGalleryOpen(true)}
      />

      <StaticPollingGuideSidePanel
        isOpen={isStaticGuideOpen}
        onClose={() => setIsStaticGuideOpen(false)}
        mod={activeMod}
        masonName={masonName}
      />

      <GuidedReleaseWizardSidePanel
        isOpen={isGuidedWizardOpen}
        onClose={() => {
          setIsGuidedWizardOpen(false);
          setGuidedWizardMetadataOnly(false);
        }}
        mod={activeMod}
        onUpdateMod={setActiveMod}
        masonId={masonId}
        masonName={masonName}
        isVerifiedMason={isVerifiedMason}
        vaultPath={vaultPath}
        initialMetadataOnlyMode={guidedWizardMetadataOnly}
        onReleaseCompleted={() => fetchExistingMods()}
      />

      <GuidedRecipeGallerySidePanel
        isOpen={isRecipeGalleryOpen}
        onClose={() => setIsRecipeGalleryOpen(false)}
        vaultPath={vaultPath}
        masonName={masonName}
        onProjectCreated={async (created) => {
          const latest = await fetchSandboxMods();
          setHubTab("artifacts");
          const match = latest.find(
            (m) =>
              m.name === created.project_folder ||
              String(m.name || "").startsWith(`${created.project_folder}/`)
          );
          if (match) {
            openSandboxInCreationStudio(match);
          }
        }}
        onOpenArchiveCloner={(suggestedName) => {
          setSuggestedCloneProjectName(suggestedName);
          setIsArchiveClonerOpen(true);
        }}
      />

      <VirtualArchiveExplorerSidePanel
        isOpen={isArchiveClonerOpen}
        onClose={() => setIsArchiveClonerOpen(false)}
        vaultPath={vaultPath}
        initialProjectName={suggestedCloneProjectName}
        onCloneCompleted={async (res) => {
          const latest = await fetchSandboxMods();
          setHubTab("artifacts");
          const match = latest.find(
            (m) =>
              m.name === res.project_folder ||
              String(m.name || "").startsWith(`${res.project_folder}/`)
          );
          if (match) {
            openSandboxInCreationStudio(match);
          }
        }}
      />

      <StructuredTableStudioSidePanel
        isOpen={isTableStudioOpen}
        onClose={() => setIsTableStudioOpen(false)}
        vaultPath={vaultPath}
        initialFilePath={tableStudioTargetPath}
        onSaved={() => void fetchSandboxMods()}
      />

      <TextureAndAudioStudioSidePanel
        isOpen={isTexAudioStudioOpen}
        onClose={() => setIsTexAudioStudioOpen(false)}
        vaultPath={vaultPath}
        initialFilePath={texAudioTargetPath}
        onOutputWritten={() => void fetchSandboxMods()}
      />

      <Mesh3dAndSwatchStudioSidePanel
        isOpen={isMesh3dStudioOpen}
        onClose={() => setIsMesh3dStudioOpen(false)}
        vaultPath={vaultPath}
        sandboxModName={activeMod?.physical_path || activeMod?.name}
        initialMeshFilePath={mesh3dTargetPath}
        onOutputSaved={() => void fetchSandboxMods()}
      />

      <ModularInstallerStudioSidePanel
        isOpen={isModularInstallerOpen}
        onClose={() => setIsModularInstallerOpen(false)}
        vaultPath={vaultPath}
        sandboxModName={activeMod?.physical_path || activeMod?.name}
        masonName={masonName}
        onCompiled={() => void fetchSandboxMods()}
      />

      <MasonComplianceAppealSidePanel
        item={selectedComplianceFlag}
        isOpen={Boolean(selectedComplianceFlag)}
        onClose={() => setSelectedComplianceFlag(null)}
        onAppealSubmitted={() => fetchExistingMods()}
      />

      <MasonDmcaDisputeSidePanel
        notice={selectedDmcaNotice}
        isOpen={Boolean(selectedDmcaNotice)}
        onClose={() => setSelectedDmcaNotice(null)}
        onCounterSubmitted={() => fetchExistingMods()}
      />

      {/* SEARCHABLE VIEW ALL LANE DRAWER */}
      <SidePanel
        isOpen={Boolean(laneDrawer?.open)}
        onClose={() => setLaneDrawer(null)}
        title={laneDrawer?.title || t("view_all", "View All")}
        subtitle={laneDrawer?.subtitle}
        icon={t("icon_inventory_2", "inventory_2")}
        widthClass="w-[92vw] md:w-[880px]"
        backdropZ="z-[48000]"
        panelZ="z-[48001]"
      >
        <div className="flex flex-col gap-5 pb-8">
          <ActionPill
            searchQuery={laneDrawerSearch}
            setSearchQuery={setLaneDrawerSearch}
            searchPlaceholder={t("nav_search", "Search...")}
          />
          {(() => {
            const cards = renderLaneViewAllDrawerCards();
            return cards.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">{cards}</div>
            ) : (
              <EmptyState
                icon={t("icon_search_off", "search_off")}
                title={t("no_matches", "No matches found")}
                className="py-12"
              />
            );
          })()}
        </div>
      </SidePanel>

      {/* TELEMETRY CATALOG & LAB REPLICATION DRAWERS */}
      <MasonCatalogListSidePanel
        isOpen={telemetryDrawer.open}
        onClose={() => setTelemetryDrawer((prev) => ({ ...prev, open: false }))}
        title={telemetryDrawer.title}
        subtitle={telemetryDrawer.subtitle}
        items={telemetryDrawer.items}
        initialFilter={telemetryDrawer.initialFilter}
        onSelectItem={handleOpenUnifiedItem}
      />

      <MasonTelemetryInspectorSidePanel
        item={activeLabItem}
        rigCapsule={activeRigMatch}
        onClose={() => setActiveLabItem(null)}
        onSaveTroubleshooting={handleSaveTroubleshooting}
        onTogglePinRig={handleTogglePinRig}
      />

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

      {selectedTicket?.metadata?.repro_envelope && (
        <div className="fixed bottom-6 right-6 z-[40200]">
          <ActionButton
            variant="accent"
            icon={t("icon_science", "science")}
            label={t("mason_btn_replicate_in_lab", "Replicate in {Lab} Sandbox")}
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

      <MasonSsdVaultAndPurgeSidePanel
        isOpen={isSsdVaultModalOpen}
        onClose={() => setIsSsdVaultModalOpen(false)}
        stats={rigStats}
        onSaveRulesAndPurge={handleSaveRulesAndPurge}
        onSyncAllToRig={handleSyncAllToRig}
        onSlimSpokeBloat={handleSlimSpokeBloat}
      />
    </ElevatedHubLayout>
  );
}
