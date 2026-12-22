import { useState, useEffect, useRef, useMemo } from "react";
import { supabase, supabaseAuth, getActiveGameClient, findWorkspaceByIdentifier } from "../supabase";
import { useLexicon } from "../LexiconContext";
import {
  useStore,
  getSafeSchema,
  syncGameDatabases,
  syncMasterSchemas,
  switchWorkspaceSchemaChannel,
} from "../store";
import {
  normalizeSchemaSlot,
  normalizeTestMinRole,
  type SchemaSlot,
  type SchemaTestMinRole,
} from "../utils/schemaChannel";
import {
  listExternalWorkspaces,
  upsertExternalWorkspaceFromBundle,
} from "../utils/externalWorkspaces";
import {
  ActionButton,
  CustomDropdown,
  EmptyState,
  VAULT_CHIP_CLASS,
} from "../shared";
import {
  CommandScreenBody,
  CommandScreenMain,
  CommandScreenQuickLink,
  CommandScreenSectionHeading,
  CommandScreenSidebar,
} from "./SharedCommandScreenLayout";
import {
  ElevatedHubLayout,
} from "../components/layouts/ElevatedHubLayout";
import { UniversalCard } from "../components/universal/UniversalCard";
import { LiquidGlassAlertCard } from "../components/BlueprintPatchReadiness";
import { useMasonFiles, clearIdeCachedDraft } from "../hooks/useMasonFiles";
import {
  deepCountKeys,
  deepCompare,
  deepAddMissing,
  deepPurgeDeprecated,
} from "../lib/MasonValidation";
import { useTheme } from "../ThemeContext";
import { defineSanctuaryMonacoThemes, useSanctuaryMonacoTheme } from "../utils/monacoTheme";
import {
  CANONICAL_DIRECTIVES,
  SPOKE_SCHEMA_SQL,
  COMPLIANCE_PROTOCOL_MD,
  PARTNERS_AGREEMENT_MD,
  fetchSyncedLegalAndCovenants,
  syncDirectivesBidirectional,
  type SystemDirectiveRecord,
} from "../utils/directivesSync";
import {
  extractDirectiveBuilderSchema,
  getDefaultDirectiveBuilderSchema,
  stripDirectiveBuilderComment,
} from "../utils/directivesBuilderSchema";
import { type ForkTabId } from "../components/InteractiveForkingGuideView";
import { useStableReleaseMeta } from "../components/release-notes/ReleaseMarkdownViewer";
import { AuditLogViewer } from "../side-panels/SAAuditLogViewer";
import { isCoreOnlyAuditRow, logArchitectAction } from "../lib/audit";
import WayfinderKeeperTickets from "./WayfinderKeeperTickets";
import { filterTicketsForActiveSpoke } from "../utils/spokeTicketScope";
import { postDevCoreAssetSync } from "../utils/devAssetSync";
import {
  acknowledgeWayfinderSpokeInfraction,
  fetchSpokeComplianceInfractions,
  type SpokeComplianceInfraction,
} from "../utils/spokeInfractionsClient";
import { fetchSpokeOnboardingChecklist } from "../utils/spokeHealthClient";

import { useWayfinderOverviewCards } from "./wayfinder-schemas/useWayfinderOverviewCards";
import { WayfinderSchemasSidePanels } from "./wayfinder-schemas/WayfinderSchemasSidePanels";
import { openSanctuaryCodex } from "../side-panels/SanctuaryCodexSidePanel";
import { MasterSchemaUpdateSidePanel } from "../side-panels/MasterSchemaUpdateSidePanel";
import { useMasterSchemaBaselineStatus } from "../hooks/useMasterSchemaBaselineStatus";
import {
  MASTER_SCHEMA_BASELINE_CHANGED_EVENT,
  OPEN_MASTER_SCHEMA_UPDATE_EVENT,
} from "../utils/masterSchemaBaseline";
export default function WayfinderMasterSchemas({
  initialTab = "overview",
}: {
  initialTab?: string;
}) {
  const { t, td } = useLexicon();
  const session = useStore((state: any) => state.session);
  const pushStatus = useStore((state: any) => state.pushStatus);
  const userRole = useStore((state: any) => state.userRole);
  const schemaChannelMeta = useStore((state: any) => state.schemaChannelMeta);
  const canManageSpokeDonations = userRole === "wayfinder";
  const workspaces = useStore((state: any) => state.workspaces);
  const activeWorkspaceId = useStore((state: any) => state.activeWorkspaceId);
  const activeWs = findWorkspaceByIdentifier(workspaces, activeWorkspaceId);
  const baselineGameId = String(activeWs?.game_id || activeWs?.id || activeWorkspaceId || "");
  const masterSchemaStatus = useMasterSchemaBaselineStatus(
    baselineGameId,
    activeWs?.schema_id || null,
    Boolean(baselineGameId && activeWs?.supabase_url)
  );
  const [isMasterSchemaUpdateOpen, setIsMasterSchemaUpdateOpen] = useState(false);
  useEffect(() => {
    const open = () => setIsMasterSchemaUpdateOpen(true);
    window.addEventListener(OPEN_MASTER_SCHEMA_UPDATE_EVENT, open);
    return () => window.removeEventListener(OPEN_MASTER_SCHEMA_UPDATE_EVENT, open);
  }, []);

  const resolveInitialTab = (tab: string) => {
    if (tab === "audit_logs") return "audit_logs";
    if (tab === "keepers_support") return "keepers_support";
    if (tab === "schemas") return "schemas";
    if (
      tab === "spoke_setup" ||
      tab === "spoke_sever" ||
      tab === "spoke_infractions" ||
      tab === "donations" ||
      tab === "guides_legal" ||
      tab === "forking_help"
    ) {
      return "spoke_setup";
    }
    return "overview";
  };

  const [activeTab, setActiveTab] = useState<string>(() => resolveInitialTab(initialTab));
  const [searchQuery, setSearchQuery] = useState("");

  // Active Spoke Operation SidePanel ("setup" | "checklist" | "infractions" | "forking" | "donations" | null)
  const [activeSpokePanel, setActiveSpokePanel] = useState<
    "setup" | "checklist" | "sever" | "infractions" | "forking" | "donations" | null
  >(() => {
    if (initialTab === "spoke_sever") return "setup";
    if (initialTab === "spoke_infractions") return "infractions";
    if (initialTab === "forking_help") return "forking";
    if (initialTab === "donations" && canManageSpokeDonations) return "donations";
    return null;
  });
  const [isSeverPanelOpen, setIsSeverPanelOpen] = useState<boolean>(
    () => initialTab === "spoke_sever"
  );

  useEffect(() => {
    if (!initialTab) return;
    setActiveTab(resolveInitialTab(initialTab));
    if (initialTab === "spoke_sever") {
      setActiveSpokePanel("setup");
      setIsSeverPanelOpen(true);
    } else if (initialTab === "spoke_infractions") setActiveSpokePanel("infractions");
    else if (initialTab === "forking_help")
      openSanctuaryCodex({ domain: "guides", doc: "forking" });
    else if (initialTab === "guides_legal")
      openSanctuaryCodex();
    else if (initialTab === "donations" && canManageSpokeDonations) setActiveSpokePanel("donations");
  }, [initialTab, canManageSpokeDonations]);

  // Spoke Setup & Uplink State
  const [uplinkUrl, setUplinkUrl] = useState("");
  const [uplinkAnonKey, setUplinkAnonKey] = useState("");
  const [uplinkServiceKey, setUplinkServiceKey] = useState("");
  const [updatingKeys, setUpdatingKeys] = useState(false);
  const [credentialStatus, setCredentialStatus] = useState<{
    has_credential?: boolean;
    credential_kind?: string;
    key_version?: string;
    key_fingerprint?: string;
    rotated_at?: string | null;
  } | null>(null);
  const [rotatingToken, setRotatingToken] = useState(false);
  const [launchStage, setLaunchStage] = useState<"staff_testing" | "live">(
    activeWs?.launch_stage === "staff_testing" ? "staff_testing" : "live"
  );
  const [pendingLaunchStage, setPendingLaunchStage] = useState<"staff_testing" | "live">(
    activeWs?.launch_stage === "staff_testing" ? "staff_testing" : "live"
  );
  const [stageReason, setStageReason] = useState("");
  const [updatingLaunchStage, setUpdatingLaunchStage] = useState(false);

  // Cloud Live/Test Schema Channel Panel State
  const [isSchemaChannelsPanelOpen, setIsSchemaChannelsPanelOpen] = useState(false);
  const [savingSchemaChannels, setSavingSchemaChannels] = useState(false);
  const [externalConnectedId, setExternalConnectedId] = useState<string | null>(null);

  // Spoke Sever State
  const [severReason, setSeverReason] = useState("");
  const [severConfirmText, setSeverConfirmText] = useState("");
  const [confirmSever, setConfirmSever] = useState(false);
  const [isSevering, setIsSevering] = useState(false);
  const isSeverPhraseValid =
    severConfirmText.trim().toUpperCase() === "CUT THE CORD";

  // Donations State
  const [processor, setProcessor] = useState("STRIPE");
  const [donationUrl, setDonationUrl] = useState("");

  // Interactive Forking Guide SidePanel State
  const [forkTab, setForkTab] = useState<ForkTabId>("spoke");
  const [forkModeIdx, setForkModeIdx] = useState<number>(0);
  const [sqlSchemaTab, setSqlSchemaTab] = useState<"spoke" | "hub">("spoke");
  const [forkViewMode, setForkViewMode] = useState<"ui" | "normal">("ui");

  // Partners Agreement & Compliance Protocol Viewer State
  const [isCovenantPanelOpen, setIsCovenantPanelOpen] = useState(false);
  const [covenantDocTab, setCovenantDocTab] = useState<
    "partners_agreement" | "compliance_protocol"
  >("partners_agreement");
  const [covenantViewMode, setCovenantViewMode] = useState<"ui" | "normal">("ui");
  const { stableVersion } = useStableReleaseMeta();

  // Audit Logs & Keepers Support Counts & Overview Previews
  const [auditFilterAction, setAuditFilterAction] = useState("ALL");
  const [auditTimeRange, setAuditTimeRange] = useState("ALL");
  const openAuditRetentionRef = useRef<(() => void) | null>(null);
  const [auditLogsCount, setAuditLogsCount] = useState<number>(0);
  const [, setOverviewAuditLogs] = useState<any[]>([]);

  const [selectedTicket, setSelectedTicket] = useState<any | null>(null);
  const [isCreateSupportOpen, setIsCreateSupportOpen] = useState(false);
  const [ticketStatusFilter, setTicketStatusFilter] = useState<
    "all" | "open" | "pending" | "closed"
  >("all");
  const [ticketsCount, setTicketsCount] = useState<number>(0);
  const [overviewTickets, setOverviewTickets] = useState<any[]>([]);
  const [spokeInfractions, setSpokeInfractions] = useState<SpokeComplianceInfraction[]>([]);
  const [loadingInfractions, setLoadingInfractions] = useState<boolean>(false);
  const [acknowledgingInfractionId, setAcknowledgingInfractionId] = useState<string | null>(null);
  const [spokeOnboardingTicket, setSpokeOnboardingTicket] = useState<any | null>(null);
  const [spokeOnboardingGame, setSpokeOnboardingGame] = useState<any | null>(null);

  useEffect(() => {
    const targetGameId = String(
      activeWs?.game_id || activeWs?.id || activeWs?.schema_id || activeWorkspaceId || ""
    ).trim();
    if (!targetGameId) return;
    let cancelled = false;
    fetchSpokeOnboardingChecklist(targetGameId)
      .then((res) => {
        if (cancelled) return;
        setSpokeOnboardingTicket(res.ticket);
        setSpokeOnboardingGame(res.game);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeWs?.game_id, activeWs?.id, activeWs?.schema_id, activeWorkspaceId, activeSpokePanel]);
  const [syncedPartnersMd, setSyncedPartnersMd] = useState<string>(
    PARTNERS_AGREEMENT_MD
  );
  const [syncedComplianceMd, setSyncedComplianceMd] = useState<string>(
    COMPLIANCE_PROTOCOL_MD
  );
  const [syncedPartnersTitle, setSyncedPartnersTitle] = useState<string>("");
  const [syncedComplianceTitle, setSyncedComplianceTitle] = useState<string>("");
  const [syncedPartnersUpdatedAt, setSyncedPartnersUpdatedAt] = useState<string>("");
  const [syncedComplianceUpdatedAt, setSyncedComplianceUpdatedAt] = useState<string>("");
  const [syncedForkingRecord, setSyncedForkingRecord] =
    useState<SystemDirectiveRecord | null>(null);

  useEffect(() => {
    const loadSyncedDirectivesAndCovenants = async () => {
      try {
        const [covenantsMap, directives] = await Promise.all([
          fetchSyncedLegalAndCovenants(),
          syncDirectivesBidirectional({ canWriteHub: false }),
        ]);
        if (covenantsMap.PartnersAgreement) {
          const p = covenantsMap.PartnersAgreement;
          if (p.content) setSyncedPartnersMd(p.content);
          if (p.title) setSyncedPartnersTitle(p.title);
          if (p.updated_at) setSyncedPartnersUpdatedAt(p.updated_at);
        }
        if (covenantsMap.ComplianceProtocol) {
          const c = covenantsMap.ComplianceProtocol;
          if (c.content) setSyncedComplianceMd(c.content);
          if (c.title) setSyncedComplianceTitle(c.title);
          if (c.updated_at) setSyncedComplianceUpdatedAt(c.updated_at);
        }
        const forkDoc = directives.find((d) => d.slug === "forking_guide");
        if (forkDoc) setSyncedForkingRecord(forkDoc);
      } catch (err) {
        console.error("Failed to sync covenants/directives:", err);
      }
    };
    loadSyncedDirectivesAndCovenants();
    window.addEventListener(
      "sanctuary_directives_updated",
      loadSyncedDirectivesAndCovenants
    );
    window.addEventListener("focus", loadSyncedDirectivesAndCovenants);
    return () => {
      window.removeEventListener(
        "sanctuary_directives_updated",
        loadSyncedDirectivesAndCovenants
      );
      window.removeEventListener("focus", loadSyncedDirectivesAndCovenants);
    };
  }, []);

  const rawForkingMarkdown =
    syncedForkingRecord?.published_content ||
    syncedForkingRecord?.content ||
    CANONICAL_DIRECTIVES.forking_guide.bundledContent;

  const syncedForkingSchema = useMemo(
    () =>
      extractDirectiveBuilderSchema(
        rawForkingMarkdown,
        "forking_guide",
        t
      ) || getDefaultDirectiveBuilderSchema("forking_guide", t),
    [rawForkingMarkdown, t]
  );

  const cleanForkingReferenceMd = useMemo(
    () => stripDirectiveBuilderComment(rawForkingMarkdown),
    [rawForkingMarkdown]
  );

  // Master Schemas Cloud Files Hook
  const mason = useMasonFiles({
    isCloudMode: true,
    cloudTarget: "sanctuary_schemas",
    isKeepers: false,
  });

  const {
    files: schemaFiles,
    showTimeline,
    setShowTimeline,
    problemsList,
    setProblemsList,
    activeVersionTimestamp,
    setActiveVersionTimestamp,
    editorRef,
    setEditorRef,
    renamingFile,
    setRenamingFile,
    renameInput,
    setRenameInput,
    renameExt,
    setRenameExt,
    deleteConfirmPath,
    setDeleteConfirmPath,
    isCreatePanelOpen,
    setIsCreatePanelOpen,
    createFileName,
    setCreateFileName,
    createFileExt,
    setCreateFileExt,
    showReference,
    setShowReference,
    referenceData,
    referenceLabel,
    splitRatio,
    setSplitRatio,
    isFullscreen,
    setIsFullscreen,
    openFiles,
    setOpenFiles,
    activeFileIndex,
    setActiveFileIndex,
    validateContent,
    openFile,
    closeFile,
    handleEditorChange,
    handleDeleteFile,
    handleRenameSubmit,
    handleCreateSubmit,
    handleImport,
  } = mason;

  useEffect(() => {
    if (!Array.isArray(schemaFiles) || schemaFiles.length === 0) return;
    try {
      const shouldOpen = sessionStorage.getItem("sanctuary_open_live_schema_editor");
      if (!shouldOpen) return;
      sessionStorage.removeItem("sanctuary_open_live_schema_editor");
      setActiveTab("schemas");
      const target =
        schemaFiles.find((f: any) => !String(f.name || "").toLowerCase().includes("test")) ||
        schemaFiles[0];
      if (target) openFile(target);
    } catch { }
  }, [schemaFiles]);

  const isResizing = useRef(false);

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isResizing.current) return;
      setSplitRatio((prev: number) => {
        const containerWidth = window.innerWidth - 300;
        const deltaPct = (e.movementX / containerWidth) * 100;
        return Math.max(20, Math.min(80, prev + deltaPct));
      });
    };
    const handleMouseUp = () => {
      if (isResizing.current) {
        isResizing.current = false;
        document.body.style.cursor = "default";
      }
    };
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, []);

  const bg = getComputedStyle(document.body).getPropertyValue("--bg").trim();
  const bgHex = bg.replace("#", "");
  const r = parseInt(bgHex.substring(0, 2), 16) || 0;
  const g = parseInt(bgHex.substring(2, 4), 16) || 0;
  const b = parseInt(bgHex.substring(4, 6), 16) || 0;
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  const isLight = luminance > 0.5;

  const { currentTheme } = useTheme();
  useSanctuaryMonacoTheme(currentTheme, isLight);

  const handleEditorWillMount = (monaco: any) => {
    defineSanctuaryMonacoThemes(monaco, currentTheme);
  };

  useEffect(() => {
    if (activeWs) {
      setUplinkUrl(activeWs.supabase_url || "");
      setUplinkAnonKey(activeWs.supabase_anon_key || "");
      setUplinkServiceKey("");
      const targetGameId = activeWs.game_id || activeWs.schema_id || activeWorkspaceId;
      if (targetGameId) {
        (supabase as any)
          .rpc("secure_get_spoke_credential_status", {
            p_game_id: targetGameId,
            p_payload: {},
          })
          .then((res: any) => {
            if (!res?.error && res?.data) {
              setCredentialStatus(res.data);
            }
          })
          .catch(() => {});
      }
    }
  }, [activeWs?.id]);

  // Preload Audit Logs count & Keepers Support Tickets count so top tiles are always populated
  useEffect(() => {
    const preloadTelemetry = async () => {
      try {
        if (session?.user?.id) {
          const { data: tData } = await supabaseAuth
            .from("keeper_tickets")
            .select("*")
            .eq("author_id", session.user.id)
            .order("created_at", { ascending: false });
          if (tData) {
            const spokeTickets = filterTicketsForActiveSpoke(
              tData,
              { activeWorkspaceId, activeWs },
              session.user.id
            );
            setTicketsCount(spokeTickets.length);
            setOverviewTickets(spokeTickets);
          }
        }
      } catch {}

      try {
        const targetClient = getActiveGameClient();
        if (targetClient) {
          const { data: lData, count: exactCount } = await targetClient
            .from("audit_logs")
            .select("*", { count: "exact" })
            .order("created_at", { ascending: false })
            .limit(25);
          if (lData) {
            const spokeLogs = lData.filter((r: any) => !isCoreOnlyAuditRow(r));
            setAuditLogsCount(exactCount !== null ? exactCount : spokeLogs.length);
            setOverviewAuditLogs(spokeLogs);
          }
        }
      } catch {}
    };
    preloadTelemetry();
  }, [
    session?.user?.id,
    activeWorkspaceId,
    activeWs?.id,
    activeWs?.game_id,
    activeWs?.schema_id,
    isCreateSupportOpen,
  ]);

  const loadDonationConfig = async () => {
    const { getLocalPartnerDonationOverride } = await import(
      "../utils/supporterManager"
    );
    const localOverride =
      getLocalPartnerDonationOverride(activeWs?.schema_id) ||
      getLocalPartnerDonationOverride(activeWorkspaceId);
    if (localOverride) {
      setDonationUrl(localOverride.donation_url || "");
      const proc = (localOverride.payment_processor || "STRIPE").toUpperCase();
      setProcessor(proc === "SANDBOX" ? "STRIPE" : proc);
    } else if (activeWs) {
      setDonationUrl(activeWs.donation_url || "");
      const proc = (activeWs.payment_processor || "STRIPE").toUpperCase();
      setProcessor(proc === "SANDBOX" ? "STRIPE" : proc);
    }
    if (activeWs?.schema_id) {
      const { data } = await supabaseAuth
        .from("sanctuary_games")
        .select("id, donation_url, payment_processor, launch_stage, is_active")
        .ilike("schema_id", activeWs.schema_id)
        .maybeSingle();
      if (data) {
        if (
          data.donation_url !== undefined &&
          data.donation_url !== null &&
          !String(data.donation_url).toLowerCase().startsWith("sandbox://")
        ) {
          setDonationUrl(data.donation_url);
        }
        if (data.payment_processor) {
          const proc = String(data.payment_processor).toUpperCase();
          setProcessor(proc === "SANDBOX" ? "STRIPE" : proc);
        }
        setLaunchStage(
          data.launch_stage === "staff_testing"
            ? "staff_testing"
            : activeWs?.launch_stage === "staff_testing"
              ? "staff_testing"
              : "live"
        );
      } else {
        setLaunchStage(activeWs?.launch_stage === "staff_testing" ? "staff_testing" : "live");
      }
    }
  };

  useEffect(() => {
    loadDonationConfig();
  }, [activeWorkspaceId, activeWs?.schema_id]);

  const loadSpokeInfractions = async () => {
    const spokeId = String(
      activeWs?.id || activeWs?.game_id || activeWs?.schema_id || activeWorkspaceId || ""
    ).trim();
    if (!spokeId || spokeId === "default_workspace") {
      setSpokeInfractions([]);
      return;
    }
    setLoadingInfractions(true);
    try {
      const res = await fetchSpokeComplianceInfractions({ spokeId });
      setSpokeInfractions(Array.isArray(res.infractions) ? res.infractions : []);
    } catch {
      // Non-fatal in standalone/offline mode
    } finally {
      setLoadingInfractions(false);
    }
  };

  useEffect(() => {
    void loadSpokeInfractions();
  }, [activeWorkspaceId, activeWs?.id, activeWs?.schema_id, session?.user?.id]);

  useEffect(() => {
    if (activeSpokePanel === "infractions") {
      void loadSpokeInfractions();
    }
  }, [activeSpokePanel]);

  const handleAcknowledgeSpokeInfraction = async (
    infraction: SpokeComplianceInfraction,
    note?: string
  ) => {
    setAcknowledgingInfractionId(infraction.id);
    try {
      await acknowledgeWayfinderSpokeInfraction({
        infraction_id: infraction.id,
        acknowledgment_note: (note || "").trim(),
        spoke_id: infraction.spoke_id,
      });
      pushStatus(
        t(
          "wayfinder_infraction_acknowledged_toast",
          "Compliance infraction acknowledged and logged to Keepers Core."
        ),
        "success"
      );
      await loadSpokeInfractions();
    } catch (err: any) {
      pushStatus(
        err?.message ||
          t("wayfinder_infraction_ack_failed", "Failed to acknowledge infraction."),
        "error"
      );
    } finally {
      setAcknowledgingInfractionId(null);
    }
  };

  const handleCopyUplinkBundle = () => {
    const payload = {
      name: activeWs?.name || activeWs?.schema_id || "Community Spoke",
      schema_id: (activeWs?.schema_id || activeWs?.id || "").toUpperCase(),
      supabase_url: uplinkUrl.trim(),
      supabase_anon_key: uplinkAnonKey.trim(),
      founder_identifier: session?.user?.id || undefined,
    };
    const token = "SANCTUARY-UPLINK://" + btoa(JSON.stringify(payload));
    navigator.clipboard.writeText(token);
    pushStatus(
      t("spoke_uplink_bundle_copied", "Spoke Uplink Bundle copied to clipboard!"),
      "success"
    );
  };

  const handleCopySpokeSql = () => {
    navigator.clipboard.writeText(SPOKE_SCHEMA_SQL || "");
    pushStatus(t("alert_saved", "Copied to clipboard"), "success");
  };

  const handleUpdateKeys = async () => {
    if (!uplinkUrl.trim() || !uplinkAnonKey.trim() || !uplinkServiceKey.trim()) {
      pushStatus(t("fill_required_fields", "Please fill all required fields"), "error");
      return;
    }
    setUpdatingKeys(true);
    try {
      const targetGameId = activeWs?.game_id || activeWs?.schema_id || activeWorkspaceId;
      const res: any = await (supabase as any).rpc("secure_update_spoke_uplink", {
        p_game_id: targetGameId,
        p_payload: {
          supabase_url: uplinkUrl.trim(),
          supabase_anon_key: uplinkAnonKey.trim(),
          spoke_gateway_token: uplinkServiceKey.trim(),
        },
      });
      if (res?.error || res?.data?.error) {
        throw new Error(res?.error?.message || res?.data?.error);
      }
      const { syncGameDatabases } = await import("../store");
      await syncGameDatabases();
      setUplinkServiceKey("");
      if (targetGameId) {
        try {
          const credRes: any = await (supabase as any).rpc("secure_get_spoke_credential_status", {
            p_game_id: targetGameId,
            p_payload: {},
          });
          if (!credRes?.error && credRes?.data) {
            setCredentialStatus(credRes.data);
          }
        } catch {}
      }
      pushStatus(
        t("wf_uplink_keys_updated", "Spoke uplink keys verified and updated on the Hub."),
        "success"
      );
    } catch (err: any) {
      pushStatus(err.message, "error");
    } finally {
      setUpdatingKeys(false);
    }
  };

  const handleRotateGatewayToken = async () => {
    const targetGameId = activeWs?.game_id || activeWs?.schema_id || activeWorkspaceId;
    if (!targetGameId) return;
    setRotatingToken(true);
    try {
      const res: any = await (supabase as any).rpc("secure_rotate_spoke_gateway_token", {
        p_game_id: targetGameId,
        p_payload: {},
      });
      const errMsg = res?.error?.message || res?.data?.error;
      if (errMsg) {
        throw new Error(errMsg);
      }
      setCredentialStatus({
        has_credential: true,
        credential_kind: res?.data?.credential_kind || "spoke_gateway",
        key_version: res?.data?.key_version || "v1:master",
        key_fingerprint: res?.data?.key_fingerprint || "",
        rotated_at: res?.data?.rotated_at || new Date().toISOString(),
      });
      pushStatus(
        `${t("spoke_token_rotated_toast", "Spoke Gateway Token rotated and sealed:")} ${res?.data?.key_fingerprint || "spk_gw_..."}`,
        "success"
      );
    } catch (err: any) {
      pushStatus(
        err?.message || t("spoke_token_rotate_failed", "Failed to rotate Spoke Gateway Token"),
        "error"
      );
    } finally {
      setRotatingToken(false);
    }
  };

  useEffect(() => {
    setPendingLaunchStage(launchStage);
  }, [launchStage]);

  useEffect(() => {
    const url = String(activeWs?.supabase_url || uplinkUrl || "").trim().toLowerCase();
    const matched = listExternalWorkspaces().find(
      (w) => String(w.supabase_url || "").trim().toLowerCase() === url
    );
    setExternalConnectedId(matched ? matched.id : null);
  }, [activeWs?.supabase_url, uplinkUrl, activeSpokePanel]);

  const handleConnectAsExternal = async () => {
    const url = (uplinkUrl || activeWs?.supabase_url || "").trim();
    const anon = (uplinkAnonKey || activeWs?.supabase_anon_key || "").trim();
    if (!url || !anon) {
      pushStatus(t("fill_required_fields", "Please configure Spoke URL and Anon Key first."), "error");
      return;
    }
    const payload = {
      name: `${activeWs?.name || activeWs?.schema_id || "Community"} (External)`,
      schema_id: (activeWs?.schema_id || activeWs?.id || "CUSTOM").toUpperCase(),
      supabase_url: url,
      supabase_anon_key: anon,
      founder_identifier: session?.user?.id || undefined,
    };
    const token = "SANCTUARY-UPLINK://" + btoa(JSON.stringify(payload));
    const created = upsertExternalWorkspaceFromBundle(token, { confirmProvenance: true });
    if (created) {
      await syncGameDatabases();
      setExternalConnectedId(created.id);
      pushStatus(
        t("ext_uplink_connected_toast", "External standalone community connected!"),
        "success"
      );
    }
  };

  const handleSaveSchemaChannelAssignments = async (params: {
    liveId: string;
    testId: string | null;
    testMinRole: SchemaTestMinRole;
  }) => {
    const cleanLive = String(params.liveId || "").trim().toLowerCase();
    const cleanTestRaw = String(params.testId || "").trim().toLowerCase();
    const cleanTest = cleanTestRaw && cleanTestRaw !== cleanLive ? cleanTestRaw : "";
    const cleanRole = normalizeTestMinRole(params.testMinRole);

    if (!cleanLive) {
      pushStatus(t("schema_live_required", "Select a Live (Stable) Master Schema."), "warning");
      return;
    }

    setSavingSchemaChannels(true);
    try {
      const nowIso = new Date().toISOString();
      const rowsToUpsert: any[] = [];
      for (const sf of schemaFiles || []) {
        const sfId = String(sf.name || "").replace(/\.json$/i, "").trim().toLowerCase();
        if (!sfId) continue;
        const targetSlot: SchemaSlot =
          sfId === cleanLive ? "live" : sfId === cleanTest ? "test" : "draft";
        const currentSlot = normalizeSchemaSlot(sf.schema_slot);
        const currentRole = normalizeTestMinRole(sf.test_min_role);
        const slotChanged = targetSlot !== currentSlot;
        const roleChanged = (targetSlot === "test" || sfId === cleanLive) && currentRole !== cleanRole;
        if (slotChanged || roleChanged || sfId === cleanLive || sfId === cleanTest) {
          rowsToUpsert.push({
            id: sfId,
            name:
              sf.displayTitle ||
              sf.schema_data?.display_name ||
              sf.schema_data?.manifest_name ||
              activeWs?.name ||
              sfId,
            schema_data: sf.schema_data || {},
            version: sf.version || sf.schema_data?.schema_version || 1,
            schema_slot: targetSlot,
            test_min_role: cleanRole,
            updated_at: nowIso,
          });
        }
      }

      if (rowsToUpsert.length > 0) {
        const token = useStore.getState().session?.access_token;
        if (token) {
          const { error } = await supabase.rpc("secure_upsert_cloud_file", {
            p_token: token,
            p_target: "sanctuary_schemas",
            p_payload: rowsToUpsert,
          });
          if (error) throw error;
        } else {
          const { error } = await supabase.from("sanctuary_schemas").upsert(rowsToUpsert as any);
          if (error) throw error;
        }
      }

      await logArchitectAction(
        "Updated Master Schema Release Channels",
        "sanctuary_schemas",
        `${cleanLive}${cleanTest ? ` / Beta: ${cleanTest} (${cleanRole}+)` : " (No Beta)"}`,
        "Schema Channel & Test Access Assignment",
        "Wayfinder Operations",
        false,
        {
          live_schema: cleanLive,
          test_schema: cleanTest || null,
          test_min_role: cleanRole,
        }
      );

      await mason.fetchFiles();
      await syncMasterSchemas(activeWs?.schema_id || activeWorkspaceId || cleanLive);
      setIsSchemaChannelsPanelOpen(false);
      pushStatus(
        t("schema_channels_saved_toast", "Schema channels & Beta access updated in database."),
        "success"
      );
    } catch (err: any) {
      pushStatus(err?.message || t("alert_error", "Failed to save schema channels"), "error");
    } finally {
      setSavingSchemaChannels(false);
    }
  };

  const handleCloneLiveAsTestSchema = async () => {
    if (!Array.isArray(schemaFiles) || schemaFiles.length === 0) return;
    const liveFile =
      schemaFiles.find((f: any) => normalizeSchemaSlot(f.schema_slot) === "live") || schemaFiles[0];
    const liveId = String(liveFile.name || "").replace(/\.json$/i, "").trim().toLowerCase();
    const existingIds = new Set(
      schemaFiles.map((f: any) => String(f.name || "").replace(/\.json$/i, "").trim().toLowerCase())
    );
    let cloneId = `${liveId}_beta`;
    let suffix = 2;
    while (existingIds.has(cloneId)) {
      cloneId = `${liveId}_beta_${suffix}`;
      suffix++;
    }

    const baseData = JSON.parse(JSON.stringify(liveFile.schema_data || {}));
    const liveTitle = liveFile.displayTitle || baseData.display_name || liveId;
    baseData.id = cloneId;
    baseData.display_name = `${liveTitle} (Beta)`;

    const activeTestFile = schemaFiles.find((f: any) => normalizeSchemaSlot(f.schema_slot) === "test");
    const targetMinRole = normalizeTestMinRole(
      activeTestFile?.test_min_role || schemaChannelMeta?.testMinRole || "architect"
    );

    setSavingSchemaChannels(true);
    try {
      const nowIso = new Date().toISOString();
      const rowsToUpsert: any[] = [];
      if (activeTestFile) {
        const oldTestId = String(activeTestFile.name || "").replace(/\.json$/i, "").trim().toLowerCase();
        if (oldTestId && oldTestId !== liveId) {
          rowsToUpsert.push({
            id: oldTestId,
            name: activeTestFile.displayTitle || oldTestId,
            schema_data: activeTestFile.schema_data || {},
            version: activeTestFile.version || 1,
            schema_slot: "draft",
            test_min_role: targetMinRole,
            updated_at: nowIso,
          });
        }
      }
      rowsToUpsert.push({
        id: cloneId,
        name: `${liveTitle} (Beta)`,
        schema_data: baseData,
        version: liveFile.version || baseData.schema_version || 1,
        schema_slot: "test",
        test_min_role: targetMinRole,
        updated_at: nowIso,
      });

      const token = useStore.getState().session?.access_token;
      if (token) {
        const { error } = await supabase.rpc("secure_upsert_cloud_file", {
          p_token: token,
          p_target: "sanctuary_schemas",
          p_payload: rowsToUpsert,
        });
        if (error) throw error;
      } else {
        const { error } = await supabase.from("sanctuary_schemas").upsert(rowsToUpsert as any);
        if (error) throw error;
      }

      await mason.fetchFiles();
      await syncMasterSchemas(activeWs?.schema_id || activeWorkspaceId || liveId);
      pushStatus(
        t("schema_clone_test_success", "Cloned Live schema into Test (Beta) slot."),
        "success"
      );
    } catch (err: any) {
      pushStatus(err?.message || t("alert_error", "Failed to clone Live schema"), "error");
    } finally {
      setSavingSchemaChannels(false);
    }
  };

  const handleQuickSetSchemaSlot = async (file: any, targetSlot: SchemaSlot) => {
    const fileId = String(file?.name || "").replace(/\.json$/i, "").trim().toLowerCase();
    if (!fileId) return;
    const liveFile = schemaFiles.find((f: any) => normalizeSchemaSlot(f.schema_slot) === "live");
    const testFile = schemaFiles.find((f: any) => normalizeSchemaSlot(f.schema_slot) === "test");
    const currentLiveId =
      String(liveFile?.name || "").replace(/\.json$/i, "").trim().toLowerCase() ||
      String(activeWs?.schema_id || activeWorkspaceId || "").trim().toLowerCase();
    const currentTestId = testFile
      ? String(testFile.name || "").replace(/\.json$/i, "").trim().toLowerCase()
      : "";
    const minRole = normalizeTestMinRole(
      testFile?.test_min_role || file?.test_min_role || schemaChannelMeta?.testMinRole || "architect"
    );

    if (targetSlot === "live") {
      await handleSaveSchemaChannelAssignments({
        liveId: fileId,
        testId: currentTestId && currentTestId !== fileId ? currentTestId : null,
        testMinRole: minRole,
      });
    } else if (targetSlot === "test") {
      if (fileId === currentLiveId) {
        pushStatus(
          t("schema_cannot_test_live", "Promote another schema to Live before assigning this schema as Test."),
          "warning"
        );
        return;
      }
      await handleSaveSchemaChannelAssignments({
        liveId: currentLiveId,
        testId: fileId,
        testMinRole: minRole,
      });
    } else {
      if (fileId === currentLiveId) {
        pushStatus(
          t("schema_cannot_demote_live", "Cannot move the active Live schema to Draft without selecting another Live schema."),
          "warning"
        );
        return;
      }
      await handleSaveSchemaChannelAssignments({
        liveId: currentLiveId,
        testId: fileId === currentTestId ? null : currentTestId || null,
        testMinRole: minRole,
      });
    }
  };

  const handleDeleteSchemaFile = async (filePath: string) => {
    const target = (schemaFiles || []).find((f: any) => f.path === filePath);
    if (target && normalizeSchemaSlot(target.schema_slot) === "live") {
      pushStatus(
        t(
          "schema_cannot_delete_live",
          "Cannot delete the active Live (Stable) Master Schema. Promote another schema to Live first."
        ),
        "warning"
      );
      return;
    }
    await handleDeleteFile(filePath);
    await syncMasterSchemas(activeWs?.schema_id || activeWorkspaceId || "default");
  };

  const handleUpdateLaunchStage = async (
    nextStage: "staff_testing" | "live",
    reason?: string
  ) => {
    const targetGameId = activeWs?.game_id || activeWs?.schema_id || activeWorkspaceId;
    const cleanReason = String(reason ?? stageReason).trim();
    if (!targetGameId || nextStage === launchStage) return;
    if (cleanReason.length < 3) {
      pushStatus(
        t("spoke_launch_stage_reason_req", "A reason is required to change Community Launch Stage."),
        "warning"
      );
      return;
    }
    setUpdatingLaunchStage(true);
    try {
      const res: any = await (supabase as any).rpc("secure_wayfinder_update_launch_stage", {
        p_game_id: targetGameId,
        p_payload: { launch_stage: nextStage, reason: cleanReason },
      });
      const errMsg = res?.error?.message || res?.data?.error;
      if (errMsg) throw new Error(errMsg);
      setLaunchStage(nextStage);
      setPendingLaunchStage(nextStage);
      setStageReason("");
      await syncGameDatabases();
      pushStatus(
        nextStage === "live"
          ? t("spoke_launch_stage_live_toast", "Community Spoke is now LIVE for all Citizens.")
          : t("spoke_launch_stage_testing_toast", "Community Spoke set to Pre-Launch Staff Testing (Architect+ only)."),
        "success"
      );
    } catch (err: any) {
      pushStatus(err?.message || t("spoke_launch_stage_failed", "Failed to update launch stage"), "error");
    } finally {
      setUpdatingLaunchStage(false);
    }
  };

  const handleCutTheCord = async () => {
    if (!isSeverPhraseValid) return;
    if (!confirmSever) {
      setConfirmSever(true);
      setTimeout(() => setConfirmSever(false), 4500);
      return;
    }
    setIsSevering(true);
    try {
      const res: any = await supabase.rpc("secure_sever_spoke_cord", {
        p_payload: {
          reason:
            severReason.trim() ||
            "Community Executed Cut the Cord (Bilateral Sovereignty Severance)",
        },
      });
      if (res?.error || res?.data?.error) {
        throw new Error(res?.error?.message || res?.data?.error);
      }
      const { syncGameDatabases } = await import("../store");
      await syncGameDatabases();
      pushStatus(
        t(
          "wf_cut_cord_success",
          "Uplink severed. Your Spoke database is now independent, its Spoke Gateway Tokens have been revoked, and its Hub Vault credential has been purged."
        ),
        "info"
      );
      setConfirmSever(false);
      setSeverConfirmText("");
      setIsSeverPanelOpen(false);
      setActiveSpokePanel(null);
    } catch (err: any) {
      pushStatus(err.message, "error");
    } finally {
      setIsSevering(false);
    }
  };

  // Schema Editor Save & Validation
  const saveFile = async () => {
    if (activeFileIndex < 0) return;
    const file = openFiles[activeFileIndex];
    try {
      const parsed = JSON.parse(file.content);
      delete parsed.name;
      delete parsed.archive_containers;
      delete parsed.dlc_catalog;
      if (!parsed.schema_version || typeof parsed.schema_version !== "number")
        parsed.schema_version = 0;
      parsed.schema_version++;

      const updatedContent = JSON.stringify(parsed, null, 2);
      const fileId = file.name.replace(/\.json$/i, "");

      const existingMeta = (schemaFiles || []).find(
        (sf: any) =>
          String(sf.name || "").replace(/\.json$/i, "").trim().toLowerCase() ===
          fileId.trim().toLowerCase()
      );
      const preservedSlot = normalizeSchemaSlot(
        existingMeta?.schema_slot,
        fileId.trim().toLowerCase() === String(activeWs?.schema_id || "").trim().toLowerCase()
          ? "live"
          : "draft"
      );
      const preservedMinRole = normalizeTestMinRole(existingMeta?.test_min_role);

      const payload = {
        id: fileId,
        name:
          parsed.display_name ||
          parsed.manifest_name ||
          activeWs?.name ||
          fileId,
        schema_data: parsed,
        version: parsed.schema_version || 1,
        schema_slot: preservedSlot,
        test_min_role: preservedMinRole,
        updated_at: new Date().toISOString(),
      };

      const token = useStore.getState().session?.access_token;
      if (token) {
        const { error } = await supabase.rpc("secure_upsert_cloud_file", {
          p_token: token,
          p_target: "sanctuary_schemas",
          p_payload: payload,
        });
        if (error) throw error;
      } else {
        const { error } = await supabase.from("sanctuary_schemas").upsert(payload as any);
        if (error) throw error;
      }

      try {
        if (preservedSlot === "test") {
          localStorage.setItem(`sanctuary_master_schema_beta_${fileId}`, JSON.stringify(parsed));
          localStorage.setItem(
            `sanctuary_master_schema_beta_${fileId.toLowerCase()}`,
            JSON.stringify(parsed)
          );
        } else if (preservedSlot === "live") {
          localStorage.setItem(`sanctuary_master_schema_${fileId}`, JSON.stringify(parsed));
          localStorage.setItem(
            `sanctuary_master_schema_${fileId.toLowerCase()}`,
            JSON.stringify(parsed)
          );
        }
      } catch {}

      if (import.meta.env.DEV && preservedSlot === "live" && fileId.toLowerCase() !== "default") {
        await postDevCoreAssetSync({
          kind: "spoke_schema_snapshot",
          id: fileId.toLowerCase(),
          content: parsed,
        });
      }

      if (
        String(fileId).toLowerCase() ===
        String(useStore.getState().activeGameSchema?.id || "").toLowerCase()
      ) {
        useStore
          .getState()
          .setActiveGameSchema(getSafeSchema(parsed, parsed.id || fileId));
      }

      await logArchitectAction(
        "Updated Master Schema",
        "sanctuary_schemas",
        payload.name,
        "Automated from Spoke Control",
        "Wayfinder Operations",
        false,
        {
          name: { to: payload.name },
          version: { from: Math.max(0, (payload.version || 1) - 1), to: payload.version },
        }
      );

      clearIdeCachedDraft(file.path);

      const newFiles = [...openFiles];
      newFiles[activeFileIndex].content = updatedContent;
      newFiles[activeFileIndex].originalContent = updatedContent;
      setOpenFiles(newFiles);
      setActiveVersionTimestamp(null);
      await mason.fetchFiles();
      await syncMasterSchemas(activeWs?.schema_id || activeWorkspaceId || fileId);
      pushStatus(t("alert_saved", "Saved"), "success");
    } catch {
      pushStatus(t("alert_error", "Error"), "error");
    }
  };

  const activeFile = activeFileIndex >= 0 ? openFiles[activeFileIndex] : null;
  const isDirty = activeFile ? activeFile.content !== activeFile.originalContent : false;

  let validationStats: {
    total: number;
    missing: number;
    completelyMissing: number;
    deprecated: number;
  } | null = null;
  if (activeFile && referenceData && Object.keys(referenceData).length > 0) {
    try {
      const parsed = JSON.parse(activeFile.content);
      const total = deepCountKeys(referenceData);
      const stats = deepCompare(referenceData, parsed, false);
      validationStats = { total, ...stats };
    } catch {}
  }

  const addMissingStrings = () => {
    if (!activeFile || !referenceData || Object.keys(referenceData).length === 0) return;
    try {
      const parsed = JSON.parse(activeFile.content);
      const newObj = deepAddMissing(referenceData, parsed, false);
      const newContent = JSON.stringify(newObj, null, 2);
      if (editorRef && editorRef.getModel()) {
        const model = editorRef.getModel();
        const fullRange = model.getFullModelRange();
        editorRef.executeEdits("add-missing", [
          { range: fullRange, text: newContent, forceMoveMarkers: true },
        ]);
      } else {
        handleEditorChange(newContent);
      }
    } catch {
      pushStatus(t("alert_error", "Error"), "error");
    }
  };

  const purgeDeprecatedStrings = () => {
    if (!activeFile || !referenceData || Object.keys(referenceData).length === 0) return;
    try {
      const parsed = JSON.parse(activeFile.content);
      const newObj = deepPurgeDeprecated(referenceData, parsed, false);
      const newContent = JSON.stringify(newObj, null, 2);
      if (editorRef && editorRef.getModel()) {
        const model = editorRef.getModel();
        const fullRange = model.getFullModelRange();
        editorRef.executeEdits("purge-deprecated", [
          { range: fullRange, text: newContent, forceMoveMarkers: true },
        ]);
      } else {
        handleEditorChange(newContent);
      }
    } catch {
      pushStatus(t("alert_error", "Error"), "error");
    }
  };

  const jumpToNextEmpty = () => {
    if (!editorRef) return;
    const model = editorRef.getModel();
    if (!model) return;
    const matches = model.findMatches(
      '"[^"]+"\\s*:\\s*(""|\\[\\]|\\{\\})',
      false,
      true,
      false,
      null,
      true
    );
    if (matches && matches.length > 0) {
      const position = editorRef.getPosition();
      if (!position) return;
      let nextMatch = matches.find(
        (m: any) =>
          m.range.startLineNumber > position.lineNumber ||
          (m.range.startLineNumber === position.lineNumber &&
            m.range.startColumn > position.column)
      );
      if (!nextMatch) nextMatch = matches[0];
      editorRef.revealLineInCenter(nextMatch.range.startLineNumber);
      editorRef.setPosition({
        lineNumber: nextMatch.range.endLineNumber,
        column: nextMatch.range.endColumn - 1,
      });
      editorRef.focus();
    }
  };

  // Refresh the schema file list after a Keepers baseline apply / stage / cleanup.
  const fetchSchemaFilesRef = useRef(mason.fetchFiles);
  fetchSchemaFilesRef.current = mason.fetchFiles;
  useEffect(() => {
    const onBaselineChanged = () => void fetchSchemaFilesRef.current?.();
    window.addEventListener(MASTER_SCHEMA_BASELINE_CHANGED_EVENT, onBaselineChanged);
    return () => window.removeEventListener(MASTER_SCHEMA_BASELINE_CHANGED_EVENT, onBaselineChanged);
  }, []);

  const spokeNodeTabCount = canManageSpokeDonations ? 4 : 3;
  const schemasCount = schemaFiles?.length || 0;

  // Filtered items for Spoke Node & Master Schemas tabs
  const qLower = searchQuery.toLowerCase().trim();
  const matchesQuery = (text: string) => !qLower || text.toLowerCase().includes(qLower);

  const slotSortWeight = (sf: any) => {
    const slot = normalizeSchemaSlot(sf?.schema_slot);
    if (slot === "live") return 0;
    if (slot === "test") return 1;
    return 2;
  };
  const filteredSchemaFiles = [...(schemaFiles || [])]
    .filter((f: any) =>
      matchesQuery(`${f.name} ${f.displayTitle || ""} ${f.author || ""}`)
    )
    .sort((a: any, b: any) => {
      const rankDiff = slotSortWeight(a) - slotSortWeight(b);
      if (rankDiff !== 0) return rankDiff;
      const aId = String(a.name || "").replace(/\.json$/i, "").toLowerCase();
      const bId = String(b.name || "").replace(/\.json$/i, "").toLowerCase();
      return aId.localeCompare(bId);
    });

  // Recent (Last Updated) & Anomalies (Issues) for Overview tab
  const recentlyUpdatedSchemas = [...(schemaFiles || [])].sort((a: any, b: any) => {
    const timeA = a.updated_at ? new Date(a.updated_at).getTime() : 0;
    const timeB = b.updated_at ? new Date(b.updated_at).getTime() : 0;
    if (timeA !== timeB) return timeB - timeA;
    return (Number(b.version) || 0) - (Number(a.version) || 0);
  });

  const schemaAnomalies = (schemaFiles || [])
    .map((file: any) => {
      const openEntry = openFiles.find((f: any) => f.path === file.path);
      const isDirty =
        Boolean(file.hasUnsavedDraft) ||
        Boolean(openEntry && openEntry.content !== openEntry.originalContent);
      const isFlagged = Boolean(file.isFlagged);
      let syntaxError = false;
      let missingPathsOrExt = false;
      let missingKeys = 0;
      let emptyKeys = 0;
      let deprecatedKeys = 0;

      const rawText =
        openEntry?.content ||
        file.cachedDraft ||
        (file.schema_data ? JSON.stringify(file.schema_data) : "");

      if (rawText) {
        try {
          const parsed = JSON.parse(rawText);
          if (parsed && typeof parsed === "object") {
            if (
              referenceData &&
              Object.keys(referenceData).length > 0 &&
              file.name.toLowerCase() !== "default.json"
            ) {
              const diff = deepCompare(referenceData, parsed, false);
              missingKeys = diff.completelyMissing || 0;
              emptyKeys = Math.max(0, (diff.missing || 0) - (diff.completelyMissing || 0));
              deprecatedKeys = diff.deprecated || 0;
            }
            const hasPaths = Boolean(
              parsed.paths ||
                parsed.mods_folder ||
                parsed.executable ||
                parsed.install_paths ||
                parsed.game_paths
            );
            const hasExtensions = Array.isArray(parsed.supported_extensions)
              ? parsed.supported_extensions.length > 0
              : Boolean(parsed.extensions || parsed.file_types || parsed.features);
            if (!hasPaths && !hasExtensions && Object.keys(parsed).length <= 3) {
              missingPathsOrExt = true;
            }
          } else {
            syntaxError = true;
          }
        } catch {
          syntaxError = true;
        }
      }

      const hasIssue =
        isDirty ||
        isFlagged ||
        syntaxError ||
        missingPathsOrExt ||
        missingKeys > 0 ||
        emptyKeys > 0 ||
        deprecatedKeys > 0;

      return {
        file,
        hasIssue,
        isDirty,
        isFlagged,
        syntaxError,
        missingPathsOrExt,
        missingKeys,
        emptyKeys,
        deprecatedKeys,
      };
    })
    .filter((item) => item.hasIssue);

  const openOrEscalatedTickets = overviewTickets.filter((tk) => {
    const s = (tk.status || "open").toLowerCase();
    return s === "open" || s === "new" || s === "escalated" || s === "pending";
  });

  const activeSpokeInfractions = spokeInfractions.filter((i) => i.status !== "resolved");
  const missingDonationLink = canManageSpokeDonations && !donationUrl.trim();
  const missingSpokeUplink = !activeWs?.supabase_url && !uplinkUrl.trim();
  const activeIssueCount =
    activeSpokeInfractions.length +
    (missingSpokeUplink ? 1 : 0) +
    (missingDonationLink ? 1 : 0) +
    (masterSchemaStatus.updateAvailable ? 1 : 0) +
    schemaAnomalies.length +
    openOrEscalatedTickets.length;
  const hasAnyAnomalies = activeIssueCount > 0;

  const auditFilterOptions = [
    { id: "ALL", label: t("all_logs", "All Logs") },
    { id: "CAT_UPDATE", label: t("audit_filter_updates", "Updates & Edits") },
    { id: "CAT_CREATE", label: t("audit_filter_creates", "Creations & Uploads") },
    { id: "CAT_SECURITY", label: t("audit_filter_security", "Security & DEFCON") },
    { id: "CAT_DELETE", label: t("audit_filter_deletes", "Removals & Purges") },
    { id: "system_broadcasts", label: t("term_dispatches", "{Dispatches}") },
    { id: "mods", label: t("term_mods", "{Mods}") },
    { id: "profiles", label: t("tab_identities", "Identity") },
    { id: "sanctuary_tickets", label: t("support_tickets", "Support Tickets") },
    { id: "nexus_assets", label: t("tab_nexus", "{Nexus}") },
  ];

  const {
    renderSpokeSetupCard,
    renderSpokeOnboardingCard,
    renderSpokeSeverCard,
    renderSpokeInfractionsCard,
    renderDonationsCard,
    renderSchemaFileCard,
    renderOverviewTicketCard,
  } = useWayfinderOverviewCards({
    t,
    td,
    activeWorkspaceId,
    activeWs,
    setActiveSpokePanel,
    uplinkUrl,
    processor,
    donationUrl,
    setForkTab,
    setIsCovenantPanelOpen,
    setCovenantDocTab,
    stableVersion,
    setSelectedTicket,
    syncedForkingSchema,
    renamingFile,
    setRenamingFile,
    renameInput,
    setRenameInput,
    renameExt,
    setRenameExt,
    deleteConfirmPath,
    setDeleteConfirmPath,
    openFiles,
    openFile,
    handleDeleteFile: handleDeleteSchemaFile,
    handleRenameSubmit,
    handleCopyUplinkBundle,
    handleCopySpokeSql,
    handleQuickSetSchemaSlot,
    onOpenSchemaChannelsPanel: () => setIsSchemaChannelsPanelOpen(true),
    spokeInfractions,
    spokeOnboardingTicket,
    spokeOnboardingGame,
  });

  // 5 Purpose-Built Domain Tabs — Overview acts as Mini Command Screen with front-and-center issues
  const tabs = [
    {
      id: "overview",
      label: t("overview", "Overview"),
      icon: hasAnyAnomalies
        ? t("icon_notification_important", "notification_important")
        : t("icon_dashboard", "dashboard"),
      number: hasAnyAnomalies
        ? `${activeIssueCount} ${
            activeIssueCount === 1
              ? t("issue_singular", "Issue")
              : t("issues_plural", "Issues")
          }`
        : t("status_healthy", "Healthy"),
      colorClass:
        activeSpokeInfractions.length > 0 || missingSpokeUplink
          ? "text-[var(--danger)]"
          : hasAnyAnomalies
            ? "text-[var(--warning)]"
            : "text-[var(--success)]",
    },
    {
      id: "spoke_setup",
      label: t("wf_tab_spoke_node", "Spoke Node"),
      icon: t("icon_settings_ethernet", "settings_ethernet"),
      number: String(spokeNodeTabCount),
    },
    {
      id: "schemas",
      label: t("tab_schemas", "Master Schemas"),
      icon: t("icon_data_object", "data_object"),
      number: String(schemasCount),
    },
    {
      id: "keepers_support",
      label: t("wf_tab_keepers_support", "Keepers Support"),
      icon: t("icon_admin_panel_settings", "admin_panel_settings"),
      number: String(ticketsCount),
      colorClass: openOrEscalatedTickets.length > 0 ? "text-[var(--warning)]" : undefined,
    },
    {
      id: "audit_logs",
      label: t("audit_logs", "Audit Logs"),
      icon: t("icon_history", "history"),
      number: String(auditLogsCount),
    },
  ];

  const getHeaderActions = () => {
    if (activeTab === "overview" || activeTab === "spoke_setup") {
      return [
        {
          id: "copy_bundle",
          icon: (
            <span className="material-symbols-outlined !text-[20px]">
              {t("icon_content_copy", "content_copy")}
            </span>
          ),
          label: t("spoke_copy_uplink_bundle", "Copy Uplink Bundle") as string,
          onClick: handleCopyUplinkBundle,
        },
      ];
    }
    if (activeTab === "schemas") {
      return [
        {
          id: "schema_channels",
          icon: (
            <span className="material-symbols-outlined !text-[20px]">
              {t("icon_science", "science")}
            </span>
          ),
          label: t("schema_channels_btn", "Channels & Test") as string,
          onClick: () => setIsSchemaChannelsPanelOpen(true),
        },
      ];
    }
    if (activeTab === "audit_logs") {
      return [
        {
          id: "audit_retention",
          icon: (
            <span className="material-symbols-outlined !text-[20px]">
              {t("icon_database", "database")}
            </span>
          ),
          label: t("audit_storage_btn", "Storage & Retention") as string,
          onClick: () => openAuditRetentionRef.current?.(),
        },
      ];
    }
    if (activeTab === "keepers_support") {
      return [
        {
          id: "create_support",
          icon: (
            <span className="material-symbols-outlined !text-[20px]">
              {t("icon_add_circle", "add_circle")}
            </span>
          ),
          label: t("support_title", "Create Support Escalation") as string,
          onClick: () => setIsCreateSupportOpen(true),
        },
      ];
    }
    return undefined;
  };

  const getPrimaryPopover = () => {
    if (activeTab === "audit_logs") {
      return {
        icon: t("icon_tune", "tune"),
        label: t("filters", "Filters"),
        content: (
          <div className="flex flex-col w-[280px] p-4 max-w-[calc(100vw-40px)] gap-3">
            <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
              {t("auto_filter_logs", "Action Type")}
            </span>
            <CustomDropdown
              flat={true}
              disableTint={true}
              variant="pill"
              value={auditFilterAction}
              onChange={(v: string[]) => setAuditFilterAction(v[0] || "ALL")}
              options={auditFilterOptions}
            />
            <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] mt-1">
              {t("audit_time_window", "Time Window")}
            </span>
            <CustomDropdown
              flat={true}
              disableTint={true}
              variant="pill"
              value={auditTimeRange}
              onChange={(v: string[]) => setAuditTimeRange(v[0] || "ALL")}
              options={[
                { id: "ALL", label: t("audit_time_all", "All Time") },
                { id: "24H", label: t("audit_time_24h", "Last 24 Hours") },
                { id: "7D", label: t("audit_time_7d", "Last 7 Days") },
                { id: "30D", label: t("audit_time_30d", "Last 30 Days") },
                { id: "90D", label: t("audit_time_90d", "Last 90 Days") },
              ]}
            />
          </div>
        ),
      };
    }
    if (activeTab === "keepers_support") {
      return {
        icon: t("icon_tune", "tune"),
        label: t("filters", "Filters"),
        content: (
          <div className="flex flex-col w-[260px] p-4 max-w-[calc(100vw-40px)] gap-3">
            <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
              {t("ticket_status", "Ticket Status")}
            </span>
            <CustomDropdown
              flat={true}
              disableTint={true}
              variant="pill"
              value={ticketStatusFilter}
              onChange={(v: string[]) => setTicketStatusFilter((v[0] as any) || "all")}
              options={[
                { id: "all", label: t("filter_all", "All") },
                { id: "open", label: t("ticket_status_open", "Open") },
                { id: "pending", label: t("ticket_status_pending", "Pending") },
                { id: "closed", label: t("filter_closed", "Closed") },
              ]}
            />
          </div>
        ),
      };
    }
    return undefined;
  };

  return (
    <ElevatedHubLayout
      headerTitle={t("wf_tab_spoke_control", "Spoke Control")}
      headerSubtitle={t("wf_health_subtitle", "Spoke Node Diagnostics & Sovereignty")}
      headerIcon={t("icon_data_object", "data_object")}
      headerIconColorClass="theme-text-accent"
      search={searchQuery}
      onSearchChange={setSearchQuery}
      searchPlaceholder={
        activeTab === "audit_logs"
          ? (t("search_logs", "Search logs...") as string)
          : activeTab === "keepers_support"
            ? (t("ph_search_tickets", "Search Tickets...") as string)
            : (t("search_files", "Search files...") as string)
      }
      hideSearch={activeTab === "overview" || activeTab === "spoke_setup"}
      hideActiveTabHeading={false}
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      actions={getHeaderActions()}
      primaryPopover={getPrimaryPopover()}
    >
      {/* 1. OVERVIEW TAB — Mini Command Screen (Front-and-Center Issues + Domain Rows + Right Quick Rail) */}
      {activeTab === "overview" && (
        <CommandScreenBody>
          <CommandScreenMain>
            {/* Front-and-Center Issues Section — only shown when actionable items exist */}
            {hasAnyAnomalies && (
              <section className="flex flex-col gap-4 w-full">
                <CommandScreenSectionHeading
                  icon={t("icon_notification_important", "notification_important")}
                  iconColorClass={
                    activeSpokeInfractions.length > 0 || missingSpokeUplink
                      ? "text-[var(--danger)]"
                      : "text-[var(--warning)]"
                  }
                  title={t("spoke_overview_needs_attention", "Needs Attention")}
                  subtitle={t(
                    "spoke_overview_needs_attention_sub",
                    "Active warnings, unconfigured Spoke links, schema issues, and open Keepers escalations"
                  )}
                />
                <div className="sa-card-grid w-full">
                  {activeSpokeInfractions.length > 0 && renderSpokeInfractionsCard()}

                  {missingSpokeUplink && (
                    <UniversalCard
                      key="anomaly_missing_uplink"
                      layout="vertical"
                      onClick={() => setActiveSpokePanel("setup")}
                      icon={t("icon_dns", "dns")}
                      title={t("wf_anomaly_missing_uplink", "Spoke Uplink Unconfigured")}
                      subtitle={activeWs?.name || t("wf_tab_spoke_node", "Spoke Node")}
                      statusColor="warning"
                      imageOverlay={
                        <div className={VAULT_CHIP_CLASS}>
                          <span className="material-symbols-outlined !text-[12px] text-[var(--warning)]">
                            {t("icon_warning", "warning")}
                          </span>
                          <span className="text-[var(--warning)]">
                            {t("status_not_live", "Not Live")}
                          </span>
                        </div>
                      }
                      footer={
                        <div className="flex items-center justify-between w-full">
                          <span className="text-[10px] font-mono font-bold text-[var(--subtext)] opacity-75 truncate">
                            {activeWs?.schema_id || "SPOKE"}
                          </span>
                          <span className="text-[10px] font-black text-[var(--text)] group-hover:text-[var(--warning)] uppercase tracking-widest transition-all flex items-center gap-1 shrink-0">
                            {t("configure", "Configure")}{" "}
                            <span className="text-base leading-none">&rarr;</span>
                          </span>
                        </div>
                      }
                    >
                      <p className="text-xs text-[var(--subtext)] opacity-80 line-clamp-2 leading-relaxed">
                        {t(
                          "wf_anomaly_missing_uplink_desc",
                          "No Supabase Spoke URL is linked to this workspace. Configure your Spoke credentials or paste an Uplink Bundle."
                        )}
                      </p>
                    </UniversalCard>
                  )}

                  {missingDonationLink && (
                    <UniversalCard
                      key="anomaly_missing_donation"
                      layout="vertical"
                      onClick={() => setActiveSpokePanel("donations")}
                      icon={t("icon_volunteer_activism", "volunteer_activism")}
                      title={t("wf_anomaly_missing_donation", "Missing Donation Link")}
                      subtitle={`${t("wf_donation_no_link", "No Checkout Link Set")} • ${processor}`}
                      statusColor="warning"
                      imageOverlay={
                        <div className={VAULT_CHIP_CLASS}>
                          <span className="material-symbols-outlined !text-[12px] text-[var(--warning)]">
                            {t("icon_warning", "warning")}
                          </span>
                          <span className="text-[var(--warning)]">
                            {t("status_not_live", "Not Live")}
                          </span>
                        </div>
                      }
                      footer={
                        <div className="flex items-center justify-between w-full">
                          <span className="text-[10px] font-mono font-bold text-[var(--subtext)] opacity-75 truncate">
                            {t("wf_badge_zero_cut", "0% Sanctuary Cut")}
                          </span>
                          <span className="text-[10px] font-black text-[var(--text)] group-hover:text-[var(--warning)] uppercase tracking-widest transition-all flex items-center gap-1 shrink-0">
                            {t("configure", "Configure")}{" "}
                            <span className="text-base leading-none">&rarr;</span>
                          </span>
                        </div>
                      }
                    >
                      <p className="text-xs text-[var(--subtext)] opacity-80 line-clamp-2 leading-relaxed">
                        {t(
                          "wf_anomaly_missing_donation_desc",
                          "No community donation or checkout URL is configured for this Spoke. Configure a 0% fee processor link to enable supporter contributions."
                        )}
                      </p>
                    </UniversalCard>
                  )}

                  {masterSchemaStatus.updateAvailable && (
                    <UniversalCard
                      key="anomaly_master_schema_update"
                      layout="vertical"
                      onClick={() => setIsMasterSchemaUpdateOpen(true)}
                      icon={t("icon_schema", "schema")}
                      title={t("master_schema_update_title", "Master Schema Update")}
                      subtitle={`${t("master_schema_default_template", "Master Schema Default")} v${masterSchemaStatus.baselineVersion}`}
                      statusColor="accent"
                      imageOverlay={
                        <div className={VAULT_CHIP_CLASS}>
                          <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                            {t("icon_system_update_alt", "system_update_alt")}
                          </span>
                          <span className="text-[var(--accent)]">
                            {t("spoke_schema_update_available", "Update Available")}
                          </span>
                        </div>
                      }
                      footer={
                        <div className="flex items-center justify-between w-full">
                          <span className="text-[10px] font-mono font-bold text-[var(--subtext)] opacity-75 truncate">
                            {masterSchemaStatus.missingPaths.length > 0
                              ? `${masterSchemaStatus.missingPaths.length} ${t("missing_keys_stat", "Missing Keys")}`
                              : activeWs?.schema_id || ""}
                          </span>
                          <span className="text-[10px] font-black text-[var(--text)] group-hover:text-[var(--accent)] uppercase tracking-widest transition-all flex items-center gap-1 shrink-0">
                            {t("spoke_schema_review_apply", "Review & Apply")}{" "}
                            <span className="text-base leading-none">&rarr;</span>
                          </span>
                        </div>
                      }
                    >
                      <p className="text-xs text-[var(--subtext)] opacity-80 line-clamp-2 leading-relaxed">
                        {t(
                          "master_schema_card_desc",
                          "Nothing is broken. Keepers Core added new Master Schema sections; add them with one click and your existing values stay exactly as they are."
                        )}
                      </p>
                    </UniversalCard>
                  )}

                  {schemaAnomalies.map((item) => {
                    const {
                      file,
                      isDirty,
                      syntaxError,
                      missingPathsOrExt,
                      missingKeys,
                      emptyKeys,
                      deprecatedKeys,
                    } = item;
                    const displayTitle = file.displayTitle || file.name.replace(/\.json$/i, "");
                    const isDanger = syntaxError || missingPathsOrExt;
                    const issueSummaryParts = [
                      syntaxError
                        ? t("wf_anomaly_schema_syntax_err", "Invalid JSON Syntax")
                        : null,
                      missingPathsOrExt
                        ? t(
                            "wf_anomaly_schema_missing_paths",
                            "Missing Game Paths / Extensions"
                          )
                        : null,
                      missingKeys > 0
                        ? `${t("missing_keys_stat", "Missing Keys")}: ${missingKeys}`
                        : null,
                      emptyKeys > 0
                        ? `${t("empty_values_stat", "Empty Values")}: ${emptyKeys}`
                        : null,
                      deprecatedKeys > 0
                        ? `${t("deprecated_stat", "Deprecated")}: ${deprecatedKeys}`
                        : null,
                    ].filter(Boolean);

                    return (
                      <UniversalCard
                        key={`anomaly_schema_${file.path}`}
                        layout="vertical"
                        onClick={() => openFile(file)}
                        icon={t("icon_data_object", "data_object")}
                        title={displayTitle}
                        subtitle={`${file.name} • ${t("tab_schemas", "Master Schemas")}`}
                        statusColor={isDanger ? "danger" : "warning"}
                        imageOverlay={
                          <div className={VAULT_CHIP_CLASS}>
                            <span
                              className={`material-symbols-outlined !text-[12px] ${
                                isDanger ? "text-[var(--danger)]" : "text-[var(--warning)]"
                              }`}
                            >
                              {syntaxError
                                ? t("icon_error", "error")
                                : t("icon_warning", "warning")}
                            </span>
                            <span
                              className={
                                isDanger ? "text-[var(--danger)]" : "text-[var(--warning)]"
                              }
                            >
                              {syntaxError
                                ? t("error", "Error")
                                : isDirty
                                  ? t("unsaved_changes", "Unsaved")
                                  : t("warning", "Warning")}
                            </span>
                          </div>
                        }
                        footer={
                          <div className="flex items-center justify-between w-full">
                            <span className="text-[10px] font-mono font-bold text-[var(--subtext)] opacity-75 truncate">
                              {file.name}
                            </span>
                            <span className="text-[10px] font-black text-[var(--text)] group-hover:text-[var(--warning)] uppercase tracking-widest transition-all flex items-center gap-1 shrink-0">
                              {t("edit", "Edit")}{" "}
                              <span className="text-base leading-none">&rarr;</span>
                            </span>
                          </div>
                        }
                      >
                        <p className="text-xs text-[var(--subtext)] opacity-85 line-clamp-2 leading-relaxed">
                          {issueSummaryParts.join(" • ") ||
                            t(
                              "spoke_schema_unsaved_draft_desc",
                              "Unsaved local schema edits waiting to be published."
                            )}
                        </p>
                      </UniversalCard>
                    );
                  })}

                  {openOrEscalatedTickets.slice(0, 2).map(renderOverviewTicketCard)}
                </div>
              </section>
            )}

            {/* Domain Snapshot 1: Spoke Node & Standing */}
            <section className="flex flex-col gap-4 w-full">
              <CommandScreenSectionHeading
                icon={t("icon_settings_ethernet", "settings_ethernet")}
                title={t("wf_tab_spoke_node", "Spoke Node")}
                subtitle={t(
                  "spoke_node_overview_sub",
                  "Database uplink credentials, 48h SLA standing, and non-custodial community donations"
                )}
                onJump={() => setActiveTab("spoke_setup")}
                jumpTooltip={t("wf_tab_spoke_node", "Spoke Node")}
              />
              <div className="sa-card-grid w-full">
                {renderSpokeSetupCard()}
                {renderSpokeOnboardingCard()}
                {renderSpokeInfractionsCard()}
                {canManageSpokeDonations && renderDonationsCard()}
              </div>
            </section>

            {/* Domain Snapshot 2: Master Schemas */}
            <section className="flex flex-col gap-4 w-full">
              <CommandScreenSectionHeading
                icon={t("icon_data_object", "data_object")}
                title={t("tab_schemas", "Master Schemas")}
                subtitle={t(
                  "spoke_schemas_overview_sub",
                  "Active game engine configurations and Live (Stable) / Test (Beta) release channels"
                )}
                onJump={() => setActiveTab("schemas")}
                jumpTooltip={t("tab_schemas", "Master Schemas")}
              />
              <div className="sa-card-grid w-full">
                <LiquidGlassAlertCard
                  isAlertCard={true}
                  tintedBorder={true}
                  icon={t("icon_add_circle", "add_circle")}
                  accentVar="var(--warning)"
                  iconColorClass="text-[var(--warning)]"
                  badgeIcon={t("icon_data_object", "data_object")}
                  badgeLabel={t("tab_schemas", "Master Schemas")}
                  overline={t("tab_schemas", "Master Schemas")}
                  title={t("schema_create_lead_title", "New Master Schema")}
                  description={t(
                    "schema_create_lead_desc_v2",
                    "Create a new game schema configuration or manage Live (Stable) and Test (Beta) release channels."
                  )}
                  actionLabel={t("auto_create_file", "Create")}
                  actionIcon={t("icon_add", "add")}
                  actionVariant="glass"
                  onAction={() => setIsCreatePanelOpen(true)}
                  secondaryActionLabel={t("schema_channels_btn", "Channels & Test")}
                  secondaryActionIcon={t("icon_science", "science")}
                  onSecondaryAction={() => setIsSchemaChannelsPanelOpen(true)}
                  onClick={() => setIsCreatePanelOpen(true)}
                />
                {recentlyUpdatedSchemas.slice(0, 2).map(renderSchemaFileCard)}
              </div>
            </section>
          </CommandScreenMain>

          {/* Right Rail: Strictly Operational Quick Actions (Zero Guides or Destructive Severance) */}
          <CommandScreenSidebar
            title={t("command_operations", "Command Operations")}
            icon={t("icon_bolt", "bolt")}
          >
            <CommandScreenQuickLink
              icon={t("icon_router", "router")}
              title={t("wf_card_spoke_setup_title", "Spoke Setup & Maintenance")}
              subtitle={t("wf_uplink_key_rotation_short", "Key Rotation")}
              onClick={() => setActiveSpokePanel("setup")}
            />
            <CommandScreenQuickLink
              icon={t("icon_checklist", "checklist")}
              title={t("spoke_app_tab_checklist", "Onboarding Checklist")}
              subtitle={t("spoke_app_tab_checklist_over", "5-Stage Roadmap")}
              onClick={() => setActiveSpokePanel("checklist")}
            />
            <CommandScreenQuickLink
              icon={t("icon_content_copy", "content_copy")}
              title={t("spoke_copy_uplink_bundle", "Copy Uplink Bundle")}
              subtitle={t(
                "spoke_copy_uplink_bundle_sub",
                "Copy secret-free SANCTUARY-UPLINK:// connection string"
              )}
              onClick={handleCopyUplinkBundle}
            />
            <CommandScreenQuickLink
              icon={t("icon_science", "science")}
              title={t("schema_channels_btn", "Channels & Test")}
              subtitle={
                schemaChannelMeta?.effectiveChannel === "beta"
                  ? t("beta_schema_active_banner", "Beta (Test) Master Schema Active")
                  : t("spoke_channels_sub", "Manage Live (Stable) & Test (Beta) slots")
              }
              onClick={() => setIsSchemaChannelsPanelOpen(true)}
            />
            <CommandScreenQuickLink
              icon={t("icon_admin_panel_settings", "admin_panel_settings")}
              title={t("wf_tab_keepers_support", "Keepers Support")}
              subtitle={
                openOrEscalatedTickets.length > 0
                  ? `${openOrEscalatedTickets.length} ${t("ticket_status_open", "Open")} • ${t("spoke_contact_keepers_sub", "Direct Line to Core OS")}`
                  : t("spoke_contact_keepers_sub", "Direct Line to Core OS")
              }
              onClick={() => setActiveTab("keepers_support")}
            />
            <CommandScreenQuickLink
              icon={t("icon_history", "history")}
              title={t("audit_logs", "Audit Logs")}
              subtitle={`${auditLogsCount.toLocaleString()} ${t("audit_total_records", "Total Records")}`}
              onClick={() => setActiveTab("audit_logs")}
            />
          </CommandScreenSidebar>
        </CommandScreenBody>
      )}

      {/* 2. SPOKE NODE TAB (Operational Cards separated cleanly from Destructive Bilateral Severance) */}
      {activeTab === "spoke_setup" && (
        <div className="flex flex-col gap-10 w-full pb-16 animate-in fade-in">
          <div className="sa-card-grid w-full">
            {renderSpokeSetupCard()}
            {renderSpokeOnboardingCard()}
            {renderSpokeInfractionsCard()}
            {canManageSpokeDonations && renderDonationsCard()}
          </div>

          <section className="flex flex-col gap-4 w-full pt-2 border-t border-[color-mix(in_srgb,var(--danger)_18%,transparent)]">
            <CommandScreenSectionHeading
              icon={t("icon_link_off", "link_off")}
              iconColorClass="text-[var(--danger)]"
              title={t("spoke_sever_section_title", "Node Severance & Bilateral Sovereignty")}
              subtitle={t(
                "spoke_sever_section_sub",
                "Permanent unilateral disconnection from the Sanctuary OS Hub while retaining 100% of community data"
              )}
            />
            <div className="sa-card-grid w-full">
              {renderSpokeSeverCard()}
            </div>
          </section>
        </div>
      )}

      {/* 3. MASTER SCHEMAS TAB (Dedicated Game Engine Schema Studio & Channels) */}
      {activeTab === "schemas" && (
        <div className="flex flex-col gap-6 w-full pb-16 animate-in fade-in">
          {schemaChannelMeta?.effectiveChannel === "beta" && (
            <div className="glass-panel rounded-2xl p-4 border border-[color-mix(in_srgb,var(--warning)_40%,transparent)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--warning)_35%,transparent)] flex items-center justify-center shrink-0 text-[var(--warning)]">
                  <span className="material-symbols-outlined !text-[18px]">
                    {t("icon_science", "science")}
                  </span>
                </div>
                <div className="flex flex-col min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-black text-[var(--text)] truncate">
                      {t("beta_schema_active_banner", "Beta (Test) Master Schema Active")}
                    </span>
                    <span className={VAULT_CHIP_CLASS}>
                      <span className="material-symbols-outlined !text-[12px] text-[var(--warning)]">
                        {t("icon_science", "science")}
                      </span>
                      <span className="text-[var(--warning)]">
                        {schemaChannelMeta.testSchemaName || schemaChannelMeta.testSchemaId}
                      </span>
                    </span>
                  </div>
                  <span className="text-[11px] font-medium text-[var(--subtext)]">
                    {t(
                      "beta_schema_active_sub",
                      "Your workspace is running the Test (Beta) database schema. Standard {Citizens} remain on the Live (Stable) schema."
                    )}
                  </span>
                </div>
              </div>
              <ActionButton
                variant="glass"
                icon={t("icon_verified", "verified")}
                onClick={() => switchWorkspaceSchemaChannel("stable")}
                className="shrink-0 justify-center"
              >
                {t("schema_switch_stable_btn", "Switch to Stable (Live)")}
              </ActionButton>
            </div>
          )}

          <div className="sa-card-grid w-full">
            {!searchQuery.trim() && (
              <LiquidGlassAlertCard
                isAlertCard={true}
                tintedBorder={true}
                icon={t("icon_add_circle", "add_circle")}
                accentVar="var(--warning)"
                iconColorClass="text-[var(--warning)]"
                badgeIcon={t("icon_data_object", "data_object")}
                badgeLabel={t("tab_schemas", "Master Schemas")}
                overline={t("tab_schemas", "Master Schemas")}
                title={t("schema_create_lead_title", "New Master Schema")}
                description={t(
                  "schema_create_lead_desc_v2",
                  "Create a new game schema configuration or manage Live (Stable) and Test (Beta) release channels."
                )}
                actionLabel={t("auto_create_file", "Create")}
                actionIcon={t("icon_add", "add")}
                actionVariant="glass"
                onAction={() => setIsCreatePanelOpen(true)}
                secondaryActionLabel={t("schema_channels_btn", "Channels & Test")}
                secondaryActionIcon={t("icon_science", "science")}
                onSecondaryAction={() => setIsSchemaChannelsPanelOpen(true)}
                onClick={() => setIsCreatePanelOpen(true)}
              />
            )}

            {filteredSchemaFiles.map(renderSchemaFileCard)}
          </div>

          {filteredSchemaFiles.length === 0 && searchQuery.trim() !== "" && (
            <EmptyState
              icon={t("icon_data_object", "data_object")}
              title={t("no_files_found", "No files found")}
              className="col-span-full py-12"
            />
          )}
        </div>
      )}

      {/* 3. AUDIT LOGS TAB */}
      {activeTab === "audit_logs" && (
        <AuditLogViewer
          embedded={true}
          viewerScope="wayfinder"
          externalSearch={searchQuery}
          externalFilterAction={auditFilterAction}
          externalTimeRange={auditTimeRange}
          openRetentionRef={openAuditRetentionRef}
          onCountChange={setAuditLogsCount}
          onLogsLoaded={setOverviewAuditLogs}
        />
      )}

      {/* 4. KEEPERS SUPPORT TAB */}
      {activeTab === "keepers_support" && (
        <div className="flex flex-col gap-6 w-full pb-16 animate-in fade-in">
          <WayfinderKeeperTickets
            userId={session?.user?.id || ""}
            embedded={true}
            externalSearch={searchQuery}
            externalFilter={ticketStatusFilter}
            onSelectTicket={setSelectedTicket}
            onOpenCreateTicket={() => setIsCreateSupportOpen(true)}
            onCountChange={setTicketsCount}
            onTicketsLoaded={setOverviewTickets}
          />
        </div>
      )}

      {/* ===================================================================== */}
      {/* RIGHT-HAND SIDEPANELS FOR SPOKE OPERATIONS & SUPPORT                  */}
      {/* ===================================================================== */}

      <MasterSchemaUpdateSidePanel
        isOpen={isMasterSchemaUpdateOpen}
        onClose={() => setIsMasterSchemaUpdateOpen(false)}
        gameId={baselineGameId}
        schemaIdHint={activeWs?.schema_id || null}
        spokeName={activeWs?.name || null}
        status={masterSchemaStatus}
        onOpenVisualStudio={() => {
          setIsMasterSchemaUpdateOpen(false);
          setActiveTab("schemas");
          const target =
            schemaFiles.find((f: any) => !String(f.name || "").toLowerCase().includes("test")) ||
            schemaFiles[0];
          if (target) openFile(target);
        }}
      />

      {/* SidePanel 1: Spoke Setup & Maintenance */}
      <WayfinderSchemasSidePanels
        t={t}
        td={td}
        pushStatus={pushStatus}
        canManageSpokeDonations={canManageSpokeDonations}
        activeWorkspaceId={activeWorkspaceId}
        activeWs={activeWs}
        activeSpokePanel={activeSpokePanel}
        setActiveSpokePanel={setActiveSpokePanel}
        isSeverPanelOpen={isSeverPanelOpen}
        setIsSeverPanelOpen={setIsSeverPanelOpen}
        uplinkUrl={uplinkUrl}
        setUplinkUrl={setUplinkUrl}
        uplinkAnonKey={uplinkAnonKey}
        setUplinkAnonKey={setUplinkAnonKey}
        uplinkServiceKey={uplinkServiceKey}
        setUplinkServiceKey={setUplinkServiceKey}
        updatingKeys={updatingKeys}
        credentialStatus={credentialStatus}
        rotatingToken={rotatingToken}
        severReason={severReason}
        setSeverReason={setSeverReason}
        setSeverConfirmText={setSeverConfirmText}
        severConfirmText={severConfirmText}
        setConfirmSever={setConfirmSever}
        confirmSever={confirmSever}
        isSevering={isSevering}
        isSeverPhraseValid={isSeverPhraseValid}
        forkTab={forkTab}
        setForkTab={setForkTab}
        forkModeIdx={forkModeIdx}
        setForkModeIdx={setForkModeIdx}
        sqlSchemaTab={sqlSchemaTab}
        setSqlSchemaTab={setSqlSchemaTab}
        setForkViewMode={setForkViewMode}
        forkViewMode={forkViewMode}
        setIsCovenantPanelOpen={setIsCovenantPanelOpen}
        isCovenantPanelOpen={isCovenantPanelOpen}
        setCovenantDocTab={setCovenantDocTab}
        covenantDocTab={covenantDocTab}
        setCovenantViewMode={setCovenantViewMode}
        covenantViewMode={covenantViewMode}
        stableVersion={stableVersion}
        selectedTicket={selectedTicket}
        setSelectedTicket={setSelectedTicket}
        isCreateSupportOpen={isCreateSupportOpen}
        setIsCreateSupportOpen={setIsCreateSupportOpen}
        syncedPartnersMd={syncedPartnersMd}
        syncedComplianceMd={syncedComplianceMd}
        syncedPartnersTitle={syncedPartnersTitle}
        syncedComplianceTitle={syncedComplianceTitle}
        syncedPartnersUpdatedAt={syncedPartnersUpdatedAt}
        syncedComplianceUpdatedAt={syncedComplianceUpdatedAt}
        syncedForkingSchema={syncedForkingSchema}
        cleanForkingReferenceMd={cleanForkingReferenceMd}
        mason={mason}
        showTimeline={showTimeline}
        setShowTimeline={setShowTimeline}
        problemsList={problemsList}
        setProblemsList={setProblemsList}
        activeVersionTimestamp={activeVersionTimestamp}
        setActiveVersionTimestamp={setActiveVersionTimestamp}
        editorRef={editorRef}
        setEditorRef={setEditorRef}
        isCreatePanelOpen={isCreatePanelOpen}
        setIsCreatePanelOpen={setIsCreatePanelOpen}
        createFileName={createFileName}
        setCreateFileName={setCreateFileName}
        createFileExt={createFileExt}
        setCreateFileExt={setCreateFileExt}
        showReference={showReference}
        setShowReference={setShowReference}
        referenceData={referenceData}
        referenceLabel={referenceLabel}
        splitRatio={splitRatio}
        isFullscreen={isFullscreen}
        setIsFullscreen={setIsFullscreen}
        openFiles={openFiles}
        setOpenFiles={setOpenFiles}
        activeFileIndex={activeFileIndex}
        setActiveFileIndex={setActiveFileIndex}
        validateContent={validateContent}
        closeFile={closeFile}
        handleEditorChange={handleEditorChange}
        handleCreateSubmit={handleCreateSubmit}
        isResizing={isResizing}
        isLight={isLight}
        handleEditorWillMount={handleEditorWillMount}
        loadDonationConfig={loadDonationConfig}
        handleCopyUplinkBundle={handleCopyUplinkBundle}
        handleCopySpokeSql={handleCopySpokeSql}
        handleUpdateKeys={handleUpdateKeys}
        handleRotateGatewayToken={handleRotateGatewayToken}
        launchStage={launchStage}
        pendingLaunchStage={pendingLaunchStage}
        setPendingLaunchStage={setPendingLaunchStage}
        stageReason={stageReason}
        setStageReason={setStageReason}
        updatingLaunchStage={updatingLaunchStage}
        handleUpdateLaunchStage={handleUpdateLaunchStage}
        handleCutTheCord={handleCutTheCord}
        handleConnectAsExternal={handleConnectAsExternal}
        externalConnectedId={externalConnectedId}
        isSchemaChannelsPanelOpen={isSchemaChannelsPanelOpen}
        setIsSchemaChannelsPanelOpen={setIsSchemaChannelsPanelOpen}
        savingSchemaChannels={savingSchemaChannels}
        schemaChannelMeta={schemaChannelMeta}
        switchWorkspaceSchemaChannel={switchWorkspaceSchemaChannel}
        handleSaveSchemaChannelAssignments={handleSaveSchemaChannelAssignments}
        handleCloneLiveAsTestSchema={handleCloneLiveAsTestSchema}
        handleImport={handleImport}
        schemaFiles={schemaFiles}
        saveFile={saveFile}
        activeFile={activeFile}
        isDirty={isDirty}
        validationStats={validationStats}
        addMissingStrings={addMissingStrings}
        purgeDeprecatedStrings={purgeDeprecatedStrings}
        jumpToNextEmpty={jumpToNextEmpty}
        spokeInfractions={spokeInfractions}
        loadingInfractions={loadingInfractions}
        acknowledgingInfractionId={acknowledgingInfractionId}
        onRefreshInfractions={loadSpokeInfractions}
        onAcknowledgeInfraction={handleAcknowledgeSpokeInfraction}
        spokeOnboardingTicket={spokeOnboardingTicket}
        spokeOnboardingGame={spokeOnboardingGame}
        onSpokeOnboardingUpdated={(updated: any) => {
          setSpokeOnboardingTicket(updated);
        }}
      />
    </ElevatedHubLayout>
  );
}
