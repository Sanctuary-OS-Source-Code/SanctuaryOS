import { useState, useEffect, useRef } from "react";
import { supabase, supabaseAuth } from "../supabase";
import { useStore, syncGameDatabases, getSafeSchema } from "../store";
import { useModalStore } from "../store/modalStore";
import {
  EmptyState,
  CustomDropdown,
  VAULT_CHIP_CLASS,
} from "../shared";
import { useLexicon } from "../LexiconContext";
import { logArchitectAction } from "../lib/audit";
import { UniversalCard } from "../components/universal/UniversalCard";
import { LiquidGlassAlertCard } from "../components/BlueprintPatchReadiness";
import { openSanctuaryContextMenu } from "../shared-components/ContextMenu";
import {
  ElevatedHubLayout,
  HubOverviewLanding,
  HubOverviewSection,
  formatOverviewTabMeta,
} from "../components/layouts/ElevatedHubLayout";
import MasonFileBrowser from "./MasonFileBrowser";
import MasonEditorPanel from "./MasonEditorPanel";
import { useMasonFiles, clearIdeCachedDraft } from "../hooks/useMasonFiles";
import {
  deepCountKeys,
  deepCompare,
  deepAddMissing,
  deepPurgeDeprecated,
} from "../lib/MasonValidation";
import { useTheme } from "../ThemeContext";
import { defineSanctuaryMonacoThemes, useSanctuaryMonacoTheme } from "../utils/monacoTheme";
import { AuditLogViewer } from "../side-panels/SAAuditLogViewer";
import { DEFAULT_SCHEMA_CACHE_KEY } from "../utils/bundledSchemas";
import { postDevCoreAssetSync } from "../utils/devAssetSync";
import { maskEmailsInText } from "../utils/sanctuaryEmailTemplates";
import { resolveEffectiveLaunchStage } from "../utils/roleScopes";

import { ActiveGamesSidePanels } from "./active-games/ActiveGamesSidePanels";
import { SpokeDatabaseReleasesSection } from "./active-games/SpokeDatabaseReleasesSection";
import { CommandScreenSectionHeading } from "./SharedCommandScreenLayout";
import { SPOKE_SCHEMA_RELEASES } from "../utils/spokeSchemaReleases";
import { fetchSpokeComplianceInfractions } from "../utils/spokeInfractionsClient";
import { formatCompactSpokeHost } from "../utils/spokeHealthClient";
import { computePartnerOnboardingModel } from "../utils/partnerOnboardingChecklist";
import {
  mountApplyingSpokeExternalUserPreview,
  RETURN_TO_KEEPER_PARTNER_APP_KEY,
} from "../utils/externalUserPreview";
const MINT_SPOKE_TOKEN_SQL = "SELECT public.mint_spoke_gateway_token();";

export default function KeepersActiveGames({
  initialTab = "overview",
}: {
  initialTab?: "overview" | "workspaces" | "applications" | "schemas" | "audit_logs";
} = {}) {
  const { t } = useLexicon();
  const pushStatus = useStore((state: any) => state.pushStatus);
  const [games, setGames] = useState<any[]>([]);
  const [overdueDmcaBySpoke, setOverdueDmcaBySpoke] = useState<Record<string, number>>({});
  const [openInfractionsBySpoke, setOpenInfractionsBySpoke] = useState<Record<string, number>>({});
  const [strikesBySpoke, setStrikesBySpoke] = useState<Record<string, number>>({});
  const [partnerApps, setPartnerApps] = useState<any[]>([]);
  const [selectedPartnerApp, setSelectedPartnerApp] = useState<any | null>(null);
  const [credsMetaLoaded, setCredsMetaLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [auditLogsCount, setAuditLogsCount] = useState<number>(0);
  const [dbReleasesCount, setDbReleasesCount] = useState<number>(SPOKE_SCHEMA_RELEASES.length);

  const [activeTab, setActiveTab] = useState<
    "overview" | "workspaces" | "applications" | "schemas" | "audit_logs"
  >(initialTab);
  const [workspaceStatusFilter, setWorkspaceStatusFilter] = useState<
    "all" | "active" | "inactive" | "keepers_only"
  >("all");
  const [auditFilterAction, setAuditFilterAction] = useState("ALL");
  const [auditScopeFilter, setAuditScopeFilter] = useState("ALL");
  const [auditTimeRange, setAuditTimeRange] = useState("ALL");
  const openAuditRetentionRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (initialTab) setActiveTab(initialTab);
  }, [initialTab]);

  const [sidePanelMode, setSidePanelMode] = useState<"add" | "edit" | null>(null);
  const [severTargetGame, setSeverTargetGame] = useState<any | null>(null);
  const [severReason, setSeverReason] = useState("");
  const [severConfirmText, setSeverConfirmText] = useState("");
  const [confirmSever, setConfirmSever] = useState(false);
  const [isSevering, setIsSevering] = useState(false);
  const [partnerGovGame, setPartnerGovGame] = useState<any | null>(null);
  const [updatingPartnerStage, setUpdatingPartnerStage] = useState(false);
  const severArmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [formData, setFormData] = useState({
    id: "",
    name: "",
    schema_id: "",
    supabase_url: "",
    supabase_anon_key: "",
    spoke_gateway_token: "",
    icon: "",
    is_active: true,
    is_keepers_only: false,
    founder_identifier: "",
  });
  const [bundleInput, setBundleInput] = useState("");
  const [verifyingHandshake, setVerifyingHandshake] = useState(false);
  const [rotatingToken, setRotatingToken] = useState(false);
  const [handshakeStatus, setHandshakeStatus] = useState<{
    ok: boolean;
    message: string;
    latency?: number;
    wayfinder?: string | null;
  } | null>(null);

  // Master Schemas Cloud Hook (Keepers Mode)
  const mason = useMasonFiles({
    isCloudMode: true,
    cloudTarget: "sanctuary_schemas",
    isKeepers: true,
  });

  const {
    files: rawSchemaFiles,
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
  } = mason;

  const schemaFiles = (rawSchemaFiles || []).filter(
    (f: any) =>
      String(f?.name || f?.path || "")
        .replace(/\.json$/i, "")
        .toLowerCase() === "default"
  );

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
    fetchGames();
    supabaseAuth
      .from("audit_logs")
      .select("id", { count: "exact", head: true })
      .then(({ count }) => {
        if (count !== null) setAuditLogsCount(count);
      });
    return () => {
      if (severArmTimerRef.current) clearTimeout(severArmTimerRef.current);
    };
  }, []);

  const fetchGames = async () => {
    setLoading(true);
    const [{ data, error }, { data: appsData }, credsMetaRes, dmcaMetaRes, infractionsRes] =
      await Promise.all([
        supabaseAuth
          .from("sanctuary_games")
          .select(
            "id, name, schema_id, supabase_url, supabase_anon_key, icon, created_at, is_active, is_keepers_only, launch_stage, spoke_schema_version"
          )
          .order("created_at", { ascending: false }),
        supabaseAuth
          .from("keeper_tickets")
          .select("*")
          .eq("ticket_type", "Partner Spoke Application")
          .order("created_at", { ascending: false }),
        supabaseAuth.functions
          .invoke("game-gateway", { body: { action: "keeper_list_spoke_credentials_meta" } })
          .catch(() => ({ data: null, error: null })),
        supabaseAuth.functions
          .invoke("game-gateway", { body: { action: "list_spoke_dmca_notices", payload: {} } })
          .catch(() => ({ data: null, error: null })),
        fetchSpokeComplianceInfractions({ isKeepersHub: true }).catch(() => null),
      ]);
    const credMap: Record<string, any> = credsMetaRes?.data?.credentials || {};
    setCredsMetaLoaded(Boolean(credsMetaRes?.data?.credentials));
    if (dmcaMetaRes?.data?.overdue_spoke_counts) {
      setOverdueDmcaBySpoke(dmcaMetaRes.data.overdue_spoke_counts);
    }
    if (infractionsRes) {
      setOpenInfractionsBySpoke(infractionsRes.openCountsBySpoke || {});
      setStrikesBySpoke(infractionsRes.strikeCountsBySpoke || {});
    }
    if (!error && data) {
      setGames(
        data.map((g: any) => ({
          ...g,
          ...(credMap[g.id] || {}),
        }))
      );
    }
    if (appsData) {
      setPartnerApps(appsData);
      try {
        const returnTicketId = sessionStorage.getItem(RETURN_TO_KEEPER_PARTNER_APP_KEY);
        if (returnTicketId) {
          sessionStorage.removeItem(RETURN_TO_KEEPER_PARTNER_APP_KEY);
          setActiveTab("applications");
          if (returnTicketId !== "OPEN_TAB") {
            const matchedApp = appsData.find(
              (a: any) => String(a?.id || "") === returnTicketId
            );
            if (matchedApp) {
              setSelectedPartnerApp(matchedApp);
            }
          }
        }
      } catch { }
    }
    try {
      const openSpokeId = sessionStorage.getItem("sanctuary_open_keeper_spoke_id");
      if (openSpokeId && data) {
        sessionStorage.removeItem("sanctuary_open_keeper_spoke_id");
        const target = data.find((g: any) => String(g.id) === openSpokeId);
        if (target) {
          setActiveTab("workspaces");
          const isKeepersOnlyNode =
            target.is_keepers_only === true ||
            resolveEffectiveLaunchStage(target) === "keepers_only";
          if (isKeepersOnlyNode) {
            setHandshakeStatus(null);
            setFormData({
              id: target.id,
              name: target.name || "",
              schema_id: target.schema_id || "",
              supabase_url: target.supabase_url || "",
              supabase_anon_key: target.supabase_anon_key || "",
              spoke_gateway_token: "",
              icon: target.icon || "",
              is_active: target.is_active !== false,
              is_keepers_only: true,
              founder_identifier: "",
            });
            setSidePanelMode("edit");
          } else {
            setPartnerGovGame({
              ...target,
              ...(credMap[target.id] || {}),
            });
          }
        }
      }
    } catch { }
    setLoading(false);
  };

  const handleParseBundle = (raw: string) => {
    setBundleInput(raw);
    const trimmed = raw.trim();
    if (!trimmed) return;

    try {
      let jsonStr = trimmed;
      if (trimmed.startsWith("SANCTUARY-UPLINK://")) {
        jsonStr = atob(trimmed.replace("SANCTUARY-UPLINK://", "").trim());
      }
      if (jsonStr.startsWith("{")) {
        const parsed = JSON.parse(jsonStr);
        setFormData((prev) => ({
          ...prev,
          name: parsed.name || prev.name,
          schema_id: (parsed.schema_id || prev.schema_id || "").toUpperCase(),
          supabase_url: parsed.supabase_url || prev.supabase_url,
          supabase_anon_key: parsed.supabase_anon_key || prev.supabase_anon_key,
          spoke_gateway_token:
            parsed.spoke_gateway_token ||
            parsed.supabase_service_key ||
            prev.spoke_gateway_token,
          founder_identifier: parsed.founder_identifier || prev.founder_identifier,
        }));
        setBundleInput("");
        setHandshakeStatus(null);
        useStore
          .getState()
          .pushStatus(
            t("spoke_bundle_parsed_toast", "Uplink bundle parsed and fields populated."),
            "success"
          );
        return;
      }
    } catch { }

    // Fallback: extract URL, Anon/Publishable keys, and Spoke Gateway Tokens from raw text
    const urlMatch = trimmed.match(/https:\/\/[a-z0-9-]+\.supabase\.co/i);
    const gwMatch = trimmed.match(/\bspk_gw_[0-9a-f]{64}\b/i);
    const keys =
      trimmed.match(
        /(?:eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|sb_(?:publishable|secret)_[A-Za-z0-9_-]+)/g
      ) || [];
    if (urlMatch || gwMatch || keys.length > 0) {
      setFormData((prev) => ({
        ...prev,
        supabase_url: urlMatch ? urlMatch[0] : prev.supabase_url,
        supabase_anon_key: keys[0] || prev.supabase_anon_key,
        spoke_gateway_token:
          (gwMatch ? gwMatch[0].toLowerCase() : keys[1]) || prev.spoke_gateway_token,
      }));
      setBundleInput("");
      setHandshakeStatus(null);
      useStore
        .getState()
        .pushStatus(
          t("spoke_bundle_parsed_toast", "Uplink bundle parsed and fields populated."),
          "success"
        );
    }
  };

  const handleCopyUplinkBundle = (source?: any) => {
    const target = source && typeof source === "object" && "schema_id" in source ? source : formData;
    const payload = {
      name: target.name,
      schema_id: target.schema_id,
      supabase_url: target.supabase_url,
      supabase_anon_key: target.supabase_anon_key,
      founder_identifier: target.founder_identifier || undefined,
    };
    const token = "SANCTUARY-UPLINK://" + btoa(JSON.stringify(payload));
    navigator.clipboard.writeText(token);
    useStore
      .getState()
      .pushStatus(
        t("spoke_uplink_bundle_copied", "Spoke Uplink Bundle copied to clipboard!"),
        "success"
      );
  };

  const handleVerifyHandshake = async () => {
    if (!formData.supabase_url || (!formData.supabase_anon_key && !formData.spoke_gateway_token && !formData.id)) {
      pushStatus(t("fill_required_fields", "Please fill all required fields"), "warning");
      return null;
    }
    setVerifyingHandshake(true);
    setHandshakeStatus(null);
    try {
      const handshakePayload = {
        game_id: formData.id || undefined,
        supabase_url: formData.supabase_url.trim(),
        supabase_anon_key: formData.supabase_anon_key.trim(),
        spoke_gateway_token: formData.spoke_gateway_token?.trim() || "",
        founder_identifier: formData.founder_identifier?.trim() || "",
      };
      const res: any = await supabaseAuth.functions.invoke("game-gateway", {
        body: {
          action: "keeper_verify_spoke_handshake",
          payload: handshakePayload,
          ...handshakePayload,
        },
      });
      const data = res?.data;
      if (res?.error || data?.error) {
        const errMsg = res?.error?.message || data?.error;
        setHandshakeStatus({ ok: false, message: errMsg });
        pushStatus(errMsg, "error");
        return { ok: false };
      }
      if (data?.missing_tables && data.missing_tables.length > 0) {
        const missingMsg = `${t(
          "spoke_handshake_missing_tables",
          "Missing tables (run schema.sql on Spoke): "
        )}${data.missing_tables.join(", ")}`;
        setHandshakeStatus({
          ok: false,
          message: missingMsg,
          latency: data.latency_ms,
        });
        pushStatus(missingMsg, "warning");
        return { ok: false };
      }
      const okMsg = t("spoke_handshake_ok", "Spoke Schema Verified & Ready");
      setHandshakeStatus({
        ok: true,
        message: okMsg,
        latency: data?.latency_ms,
        wayfinder: data?.wayfinder_provisioned,
      });
      pushStatus(
        data?.latency_ms ? `${okMsg} (${data.latency_ms} ms)` : okMsg,
        "success"
      );
      return { ok: true, data };
    } catch (err: any) {
      const msg = err?.message || t("alert_error", "Error");
      setHandshakeStatus({ ok: false, message: msg });
      pushStatus(msg, "error");
      return { ok: false };
    } finally {
      setVerifyingHandshake(false);
    }
  };

  const handleSaveGame = async () => {
    if (
      !formData.name ||
      !formData.schema_id ||
      !formData.supabase_url ||
      !formData.supabase_anon_key
    ) {
      alert(t("fill_required_fields", "Please fill all required fields"));
      return;
    }

    if (formData.spoke_gateway_token) {
      await handleVerifyHandshake();
    }

    const prevGame = sidePanelMode === "edit" ? games.find((g) => g.id === formData.id) : undefined;
    const upsertPayload = {
      id: sidePanelMode === "edit" ? formData.id : undefined,
      name: formData.name.trim(),
      schema_id: formData.schema_id.trim().toUpperCase(),
      supabase_url: formData.supabase_url.trim(),
      supabase_anon_key: formData.supabase_anon_key.trim(),
      spoke_gateway_token: formData.spoke_gateway_token?.trim() || undefined,
      icon: formData.icon,
      is_active: formData.is_active,
      is_keepers_only: Boolean(formData.is_keepers_only),
    };

    const result: any = await supabaseAuth.functions.invoke("game-gateway", {
      body: {
        action: "keeper_upsert_game",
        payload: upsertPayload,
      },
    });

    const invokeError = result?.error || (result?.data?.error ? { message: result.data.error } : null);

    if (!invokeError) {
      if (sidePanelMode === "add") {
        logArchitectAction(
          `Registered Game Database: ${formData.name}`,
          "sanctuary_games",
          formData.name,
          undefined,
          "Keeper Hub",
          true,
          {
            name: { to: formData.name.trim() },
            schema_id: { to: formData.schema_id.trim().toUpperCase() },
            supabase_url: { to: formData.supabase_url.trim() },
            is_active: { to: formData.is_active },
            is_keepers_only: { to: Boolean(formData.is_keepers_only) },
          }
        );
      } else if (sidePanelMode === "edit") {
        logArchitectAction(
          `Updated Game Database: ${formData.name}`,
          "sanctuary_games",
          formData.name,
          undefined,
          "Keeper Hub",
          true,
          {
            name: { from: prevGame?.name, to: formData.name.trim() },
            schema_id: { from: prevGame?.schema_id, to: formData.schema_id.trim().toUpperCase() },
            supabase_url: { from: prevGame?.supabase_url, to: formData.supabase_url.trim() },
            is_active: { from: prevGame?.is_active, to: formData.is_active },
            is_keepers_only: {
              from: Boolean(prevGame?.is_keepers_only),
              to: Boolean(formData.is_keepers_only),
            },
          }
        );
      }
      setSidePanelMode(null);
      setHandshakeStatus(null);
      setFormData({
        id: "",
        name: "",
        schema_id: "",
        supabase_url: "",
        supabase_anon_key: "",
        spoke_gateway_token: "",
        icon: "",
        is_active: true,
        is_keepers_only: false,
        founder_identifier: "",
      });
      await fetchGames();
      await syncGameDatabases();
    } else {
      alert(`${t("identities_failed_prefix", "Error saving game:")} ${invokeError.message}`);
    }
  };

  const handleRotateGatewayToken = async (gameId: string) => {
    if (!gameId) return;
    setRotatingToken(true);
    try {
      const res: any = await supabaseAuth.functions.invoke("game-gateway", {
        body: {
          action: "rotate_spoke_gateway_token",
          game_id: gameId,
        },
      });
      const errMsg = res?.error?.message || res?.data?.error;
      if (errMsg) {
        throw new Error(errMsg);
      }
      const fp = res?.data?.key_fingerprint || "spk_gw_...";
      pushStatus(
        `${t("spoke_token_rotated_toast", "Spoke Gateway Token rotated and sealed:")} ${fp}`,
        "success"
      );
      await fetchGames();
    } catch (err: any) {
      pushStatus(
        err?.message || t("spoke_token_rotate_failed", "Failed to rotate Spoke Gateway Token"),
        "error"
      );
    } finally {
      setRotatingToken(false);
    }
  };

  const handleDeleteGame = (id: string, name: string) => {
    useModalStore.getState().setConfirmDialog({
      title: t("deprecate_game_title", "Deprecate Game Database?"),
      badgeLabel: t("keepers_hub", "Keepers Hub"),
      icon: t("icon_delete_forever", "delete_forever"),
      variant: "danger",
      message: t("ui_confirm_deprecate_game", "Deprecate and remove this Game Database?"),
      confirmText: t("delete", "{Delete}"),
      confirmIcon: t("icon_delete", "delete"),
      cancelText: t("cancel", "Cancel"),
      action: async () => {
        const { error } = await supabaseAuth.from("sanctuary_games").delete().eq("id", id);
        if (!error) {
          logArchitectAction(
            `Deprecated Game Database`,
            "sanctuary_games",
            name,
            undefined,
            "Keeper Hub",
            true,
            { id: { from: id, to: null }, name: { from: name, to: null } }
          );
        }
        await fetchGames();
        await syncGameDatabases();
      },
    });
  };

  const handleUpdatePartnerSpokeStage = async (
    game: any,
    nextStage: "live" | "staff_testing" | "hidden",
    reason?: string
  ) => {
    if (!game?.id) return;
    const cleanReason = String(reason || "").trim();
    if (cleanReason.length < 3) {
      pushStatus(
        t("spoke_launch_stage_reason_req", "A reason is required to change Community Launch Stage."),
        "warning"
      );
      return;
    }
    setUpdatingPartnerStage(true);
    try {
      const res: any = await (supabase as any).rpc("secure_keeper_update_partner_spoke_stage", {
        p_payload: {
          game_id: game.id,
          launch_stage: nextStage,
          reason: cleanReason,
        },
      });
      const errMsg = res?.error?.message || res?.data?.error;
      if (errMsg) throw new Error(errMsg);
      logArchitectAction(
        `Updated Partner Spoke Launch Stage (${nextStage})`,
        "sanctuary_games",
        game.name,
        cleanReason,
        "Keeper Hub",
        true,
        {
          launch_stage: {
            from: resolveEffectiveLaunchStage(game),
            to: nextStage,
          },
        }
      );
      setPartnerGovGame((prev: any) =>
        prev?.id === game.id
          ? { ...prev, launch_stage: nextStage, is_active: nextStage !== "hidden", is_keepers_only: false }
          : prev
      );
      useStore
        .getState()
        .pushStatus(
          nextStage === "hidden"
            ? t("keeper_spoke_hidden_toast", "Partner Spoke hidden from Hub directory.")
            : nextStage === "staff_testing"
              ? t("spoke_launch_stage_testing_toast", "Community Spoke set to Pre-Launch Staff Testing (Architect+ only).")
              : t("spoke_launch_stage_live_toast", "Community Spoke is now LIVE for all Citizens."),
          "info"
        );
      await fetchGames();
      await syncGameDatabases();
    } catch (err: any) {
      pushStatus(
        err?.message || t("spoke_launch_stage_failed", "Failed to update launch stage"),
        "error"
      );
    } finally {
      setUpdatingPartnerStage(false);
    }
  };

  const openSeverSpokePanel = (game: any, prefilledReason?: string) => {
    if (severArmTimerRef.current) clearTimeout(severArmTimerRef.current);
    setConfirmSever(false);
    setSeverConfirmText("");
    setSeverReason(prefilledReason || "");
    setSeverTargetGame(game);
  };

  const isSeverPhraseValid = severConfirmText.trim().toUpperCase() === "CUT THE CORD";

  const handleExecuteSeverCord = async () => {
    if (!severTargetGame || !isSeverPhraseValid) return;
    if (!confirmSever) {
      setConfirmSever(true);
      if (severArmTimerRef.current) clearTimeout(severArmTimerRef.current);
      severArmTimerRef.current = setTimeout(() => setConfirmSever(false), 6000);
      return;
    }

    setIsSevering(true);
    try {
      const targetId = severTargetGame.id || severTargetGame.schema_id;
      const reasonText =
        severReason.trim() || "Keeper Executed Severance Protocol (Cut the Cord)";
      const res: any = await supabase.rpc("secure_sever_spoke_cord", {
        p_game_id: targetId,
        p_payload: { reason: reasonText },
      });
      if (res?.error || res?.data?.error) {
        throw new Error(res?.error?.message || res?.data?.error);
      }

      logArchitectAction(
        `Severed Spoke Uplink (Cut the Cord)`,
        "sanctuary_games",
        severTargetGame.name || severTargetGame.schema_id,
        reasonText,
        "Keeper Hub",
        true,
        {
          is_active: { from: Boolean(severTargetGame.is_active !== false), to: false },
          uplink_status: { from: "Connected", to: "Severed" },
        }
      );

      useStore.getState().pushStatus(t("ui_fdw_severed", "Spoke uplink severed."), "info");
      setConfirmSever(false);
      setSeverConfirmText("");
      setSeverReason("");
      setSeverTargetGame(null);
      setPartnerGovGame(null);
      await fetchGames();
      await syncGameDatabases();
    } catch (err: any) {
      useStore
        .getState()
        .pushStatus(
          `${t("identities_failed_prefix", "Error:")} ${err?.message || "Failed to sever uplink"}`,
          "error"
        );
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
      const fileId = file.name.replace(/\.json$/i, "");
      if (fileId.toLowerCase() === "default") {
        parsed.id = "default";
        parsed.game_id = "default";
        parsed.display_name = parsed.display_name || "Default Master Schema";
      }
      delete parsed.name;
      delete parsed.archive_containers;
      if (!parsed.schema_version || typeof parsed.schema_version !== "number")
        parsed.schema_version = 0;
      parsed.schema_version++;

      const updatedContent = JSON.stringify(parsed, null, 2);

      const payload = {
        id: fileId,
        name:
          parsed.display_name ||
          parsed.manifest_name ||
          (fileId.toLowerCase() === "default" ? "Default Master Schema" : fileId),
        schema_data: parsed,
        version: parsed.schema_version || 1,
        updated_at: new Date().toISOString(),
      };

      const { error } = await supabaseAuth.from("sanctuary_schemas").upsert(payload as any);
      if (error) throw error;

      clearIdeCachedDraft(file.path);

      if (fileId.toLowerCase() === "default") {
        try {
          localStorage.setItem(DEFAULT_SCHEMA_CACHE_KEY, JSON.stringify(parsed));
        } catch { }
        if (import.meta.env.DEV) {
          await postDevCoreAssetSync({
            kind: "default_schema",
            content: parsed,
          });
        }
      }

      if (fileId === useStore.getState().activeGameSchema?.id) {
        useStore
          .getState()
          .setActiveGameSchema(getSafeSchema(parsed, parsed.id || "default"));
      }

      const newFiles = [...openFiles];
      newFiles[activeFileIndex].content = updatedContent;
      newFiles[activeFileIndex].originalContent = updatedContent;
      setOpenFiles(newFiles);
      setActiveVersionTimestamp(null);
      mason.fetchFiles();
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
  const isEditingDefaultBaseline = activeFile?.name.toLowerCase() === "default.json";
  if (
    activeFile &&
    !isEditingDefaultBaseline &&
    referenceData &&
    Object.keys(referenceData).length > 0
  ) {
    try {
      const parsed = JSON.parse(activeFile.content);
      const total = deepCountKeys(referenceData);
      const stats = deepCompare(referenceData, parsed, false);
      validationStats = { total, ...stats };
    } catch { }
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

  const pendingPartnerApps = partnerApps.filter(
    (app) =>
      !["APPROVED", "RESOLVED", "REJECTED", "CLOSED"].includes(
        String(app.status || "NEW").toUpperCase()
      )
  );

  const attentionSpokes = games.filter((g) => {
    const gid = String(g.id);
    const hasOverdueDmca = Number(overdueDmcaBySpoke[gid] || 0) > 0;
    const hasOpenInfraction = Number(openInfractionsBySpoke[gid] || 0) > 0;
    const missingCreds =
      !g.supabase_url ||
      !g.supabase_anon_key ||
      (credsMetaLoaded && g.is_active !== false && !g.has_credential);
    return hasOverdueDmca || hasOpenInfraction || missingCreds;
  });

  const dirtyOrInvalidSchemas = (schemaFiles || []).filter((f: any) => {
    if (f.hasUnsavedDraft) return true;
    const openMatch = openFiles.find((of: any) => of.path === f.path);
    if (openMatch) {
      if (openMatch.content !== openMatch.originalContent) return true;
      try {
        JSON.parse(openMatch.content);
      } catch {
        return true;
      }
    }
    return false;
  });

  const hasSpokeDanger = games.some((g) => {
    const gid = String(g.id);
    return (
      Number(overdueDmcaBySpoke[gid] || 0) > 0 ||
      Number(openInfractionsBySpoke[gid] || 0) > 0 ||
      Number(strikesBySpoke[gid] || 0) > 0
    );
  });

  const overviewIssueCount =
    pendingPartnerApps.length + attentionSpokes.length + dirtyOrInvalidSchemas.length;

  const overviewMeta = formatOverviewTabMeta({
    issueCount: overviewIssueCount,
    fallbackNumber: games.length + (schemaFiles?.length || 0),
    hasDanger: hasSpokeDanger,
    t,
  });

  const tabs = [
    {
      id: "overview",
      label: t("overview", "Overview"),
      ...overviewMeta,
    },
    {
      id: "workspaces",
      label: t("keepers_tab_partner_spokes", "Partner Spokes"),
      icon: t("icon_dns", "dns"),
      number: games.length.toString(),
    },
    {
      id: "applications",
      label: t("keepers_tab_partner_apps", "Partner Applications"),
      icon: t("icon_handshake", "handshake"),
      number: partnerApps.length.toString(),
    },
    {
      id: "schemas",
      label: t("keepers_tab_spoke_logic", "Spoke Logic"),
      icon: t("icon_schema", "schema"),
      number: String((schemaFiles?.length || 0) + dbReleasesCount),
    },
    {
      id: "audit_logs",
      label: t("audit_logs", "Audit Logs"),
      icon: t("icon_history", "history"),
      number: String(auditLogsCount),
    },
  ];

  const filteredGames = games.filter((g) => {
    if (workspaceStatusFilter === "active" && g.is_active === false) return false;
    if (workspaceStatusFilter === "inactive" && g.is_active !== false) return false;
    if (workspaceStatusFilter === "keepers_only" && g.is_keepers_only !== true) return false;
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      if (!(g.name?.toLowerCase().includes(q) || g.schema_id?.toLowerCase().includes(q)))
        return false;
    }
    return true;
  });

  const renderGameCard = (game: any) => {
    const isActive = game.is_active !== false;
    const isKeepersOnly = game.is_keepers_only === true;
    const effectiveStage = resolveEffectiveLaunchStage(game);
    const isPartnerSpoke = !isKeepersOnly && effectiveStage !== "keepers_only";
    const overdueCount = Number(overdueDmcaBySpoke[String(game.id)] || 0);
    const openInfCount = Number(openInfractionsBySpoke[String(game.id)] || 0);
    const priorStrikeCount = Number(strikesBySpoke[String(game.id)] || 0);
    const totalAlerts = overdueCount + openInfCount;
    const awaitingConnect =
      isPartnerSpoke && (!game.supabase_url || (credsMetaLoaded && !game.has_credential));
    const compactHost = formatCompactSpokeHost(game.supabase_url);

    const statusMeta = awaitingConnect
      ? {
        icon: t("icon_link", "link"),
        color: "text-[var(--accent)]",
        label: t("spoke_status_awaiting_connect", "Awaiting Connect"),
      }
      : !isActive || effectiveStage === "hidden"
        ? {
          icon: t("icon_pause_circle", "pause_circle"),
          color: "text-[var(--warning)]",
          label: isPartnerSpoke
            ? t("launch_stage_hidden_short", "Hidden / Unlisted")
            : t("filter_inactive", "Inactive"),
        }
        : isKeepersOnly || effectiveStage === "keepers_only"
          ? {
            icon: t("icon_visibility_off", "visibility_off"),
            color: "text-[var(--warning)]",
            label: t("lex_studio_keepers_only_short", "Keepers Only"),
          }
          : effectiveStage === "staff_testing"
            ? {
              icon: t("icon_science", "science"),
              color: "text-[var(--warning)]",
              label: t("launch_stage_staff_testing_short", "Pre-Launch Testing"),
            }
            : {
              icon: t("icon_check_circle", "check_circle"),
              color: "text-[var(--success)]",
              label: t("filter_active", "Active"),
            };

    const openEditGame = () => {
      setHandshakeStatus(null);
      setFormData({
        id: game.id,
        name: game.name || "",
        schema_id: game.schema_id || "",
        supabase_url: game.supabase_url || "",
        supabase_anon_key: game.supabase_anon_key || "",
        spoke_gateway_token: "",
        icon: game.icon || "",
        is_active: game.is_active !== false,
        is_keepers_only: Boolean(game.is_keepers_only),
        founder_identifier: "",
      });
      setSidePanelMode("edit");
    };

    const openManagePanel = () => {
      if (isPartnerSpoke) {
        setPartnerGovGame(game);
      } else {
        openEditGame();
      }
    };

    return (
      <UniversalCard
        key={game.id}
        onClick={openManagePanel}
        onContextMenu={(e) => {
          openSanctuaryContextMenu(e, [
            {
              label: isPartnerSpoke
                ? t("keeper_partner_spoke_gov_title", "Partner Spoke Governance")
                : t("edit_db_node", "Edit Database Node"),
              icon: t("icon_dns", "dns"),
              onClick: openManagePanel,
            },
            {
              divider: true,
              label: t("copy_title", "Copy Title"),
              icon: t("icon_content_copy", "content_copy"),
              onClick: () => navigator.clipboard?.writeText(game.name || ""),
            },
          ]);
        }}
        layout="vertical"
        isGhosted={!isActive && !awaitingConnect}
        image={game.icon || undefined}
        icon={game.icon ? undefined : t("icon_dns", "dns")}
        title={game.name}
        subtitle={
          compactHost ? (
            <span className="no-text-case font-mono text-[11px] opacity-80">{compactHost}</span>
          ) : (
            <span className="text-[11px] opacity-80">
              {t("spoke_subtitle_pending_uplink", "Pending Founder Direct Connect")}
            </span>
          )
        }
        imageOverlay={
          <div className="absolute top-2.5 left-3 flex flex-nowrap items-center gap-1.5 max-w-[calc(100%-1.5rem)] z-30 pointer-events-none">
            <div className={VAULT_CHIP_CLASS}>
              <span className={`material-symbols-outlined !text-[12px] ${statusMeta.color}`}>
                {statusMeta.icon}
              </span>
              <span>{statusMeta.label}</span>
            </div>
          </div>
        }
        badges={
          <>
            {game.schema_id && (
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                  {t("icon_fingerprint", "fingerprint")}
                </span>
                <span>
                  {game.spoke_schema_version
                    ? `${game.schema_id} • v${game.spoke_schema_version}`
                    : game.schema_id}
                </span>
              </div>
            )}
            {totalAlerts > 0 ? (
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--danger)]">
                  {overdueCount > 0 ? t("icon_gavel", "gavel") : t("icon_gpp_bad", "gpp_bad")}
                </span>
                <span className="text-[var(--danger)]">
                  {overdueCount > 0 && openInfCount === 0
                    ? `${overdueCount} ${t("dmca_sla_overdue_short", "Overdue Notices")}`
                    : `${totalAlerts} ${t("spoke_open_infractions_chip", "Open Infractions")}`}
                </span>
              </div>
            ) : priorStrikeCount > 0 ? (
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--warning)]">
                  {t("icon_history", "history")}
                </span>
                <span className="text-[var(--warning)]">
                  {`${priorStrikeCount} ${t("spoke_recorded_strikes_chip", "Prior Strikes")}`}
                </span>
              </div>
            ) : null}
          </>
        }
        footer={
          <div className="flex justify-between items-center w-full">
            <span className="text-[10px] font-bold text-[var(--subtext)] opacity-80 flex items-center gap-1.5 truncate pr-2">
              <span
                className={`material-symbols-outlined !text-[13px] ${game.has_credential
                    ? "text-[var(--success)]"
                    : awaitingConnect
                      ? "text-[var(--accent)]"
                      : "opacity-70"
                  }`}
              >
                {game.has_credential
                  ? t("icon_encrypted", "encrypted")
                  : awaitingConnect
                    ? t("icon_schedule", "schedule")
                    : t("icon_dns", "dns")}
              </span>
              <span>
                {game.has_credential
                  ? t("spoke_cred_sealed_short", "Gateway Sealed")
                  : awaitingConnect
                    ? t("spoke_status_awaiting_connect", "Awaiting Connect")
                    : isKeepersOnly
                      ? t("lex_studio_keepers_only_short", "Keepers Only")
                      : t("spoke_cred_unlinked_short", "Unlinked")}
              </span>
            </span>
            <span className="text-[10px] font-black text-[var(--text)] group-hover:text-[var(--accent)] uppercase tracking-widest transition-all flex items-center gap-1 opacity-0 group-hover:opacity-100 translate-x-2 group-hover:translate-x-0 shrink-0">
              {isPartnerSpoke
                ? t("keeper_partner_gov_short", "Governance")
                : t("edit", "Edit")}{" "}
              <span className="text-base leading-none">&rarr;</span>
            </span>
          </div>
        }
      />
    );
  };

  const renderPartnerAppCard = (app: any) => {
    const meta = app.metadata?.partner_application || {};
    const statusUpper = String(app.status || "NEW").toUpperCase();
    const linkedGame = meta.approved_game_id
      ? games.find((g) => String(g.id) === String(meta.approved_game_id))
      : null;
    const model = computePartnerOnboardingModel({ ticket: app, linkedGame });
    const isLive = model.onboardingStatus === "live";
    const isGoLiveReady = model.onboardingStatus === "ready_for_live_review";
    const isConnected = model.onboardingStatus === "connected" || isGoLiveReady || isLive;
    const isApprovedWaiting = model.onboardingStatus === "approved_awaiting_connect";
    const isRejected = statusUpper === "REJECTED";
    const dbVerified = Boolean(
      meta.validation_report?.is_ready ||
      meta.onboarding_checklist?.db_and_rls_validated
    );
    const hasPublicCoords = Boolean(meta.supabase_url && meta.supabase_anon_key);

    const badgeMeta = isLive
      ? {
        icon: t("icon_public", "public"),
        color: "text-[var(--success)]",
        label: t("launch_stage_live_short", "Live Public Spoke"),
      }
      : isGoLiveReady
        ? {
          icon: t("icon_rocket_launch", "rocket_launch"),
          color: "text-[var(--warning)]",
          label: t("spoke_onboard_chip_golive_ready", "Ready for Go-Live"),
        }
        : isConnected
          ? {
            icon: t("icon_verified", "verified"),
            color: "text-[var(--success)]",
            label: t("spoke_app_status_connected", "Connected"),
          }
          : isApprovedWaiting
            ? {
              icon: t("icon_link", "link"),
              color: "text-[var(--warning)]",
              label: t("spoke_app_status_awaiting_connect", "Approved • Direct Connect"),
            }
            : isRejected
              ? {
                icon: t("icon_cancel", "cancel"),
                color: "text-[var(--danger)]",
                label: statusUpper,
              }
              : {
                icon: t("icon_schedule", "schedule"),
                color: "text-[var(--accent)]",
                label: `${t("spoke_onboard_stage_short", "Stage")} ${model.currentStageNumber}/5`,
              };

    return (
      <UniversalCard
        key={`partner-app-${app.id}`}
        layout="vertical"
        onClick={() => setSelectedPartnerApp(app)}
        onContextMenu={(e) => {
          openSanctuaryContextMenu(e, [
            {
              label: t("dossier_subtitle", "Ticket Dossier"),
              icon: t("icon_handshake", "handshake"),
              onClick: () => setSelectedPartnerApp(app),
            },
            ...(hasPublicCoords
              ? [
                {
                  label: t(
                    "spoke_preview_connect_user_btn",
                    "Connect as {Citizen}"
                  ),
                  icon: t("icon_person_check", "person_check"),
                  onClick: () => {
                    void mountApplyingSpokeExternalUserPreview({
                      ticketId: String(app.id),
                      gameTitle:
                        meta.approved_game_name ||
                        meta.game_title ||
                        String(app.title || "").replace(/^\[Partner Spoke\]\s*/i, ""),
                      schemaId:
                        meta.approved_schema_id || meta.proposed_schema_id || "SPOKE",
                      supabaseUrl: String(meta.supabase_url),
                      supabaseAnonKey: String(meta.supabase_anon_key),
                      uplinkBundle: meta.uplink_bundle || undefined,
                    });
                  },
                },
              ]
              : []),
            {
              divider: true,
              label: t("copy_title", "Copy Title"),
              icon: t("icon_content_copy", "content_copy"),
              onClick: () =>
                navigator.clipboard?.writeText(meta.game_title || app.title || ""),
            },
          ]);
        }}
        icon={t("icon_handshake", "handshake")}
        title={
          meta.game_title ||
          app.title ||
          t("keepers_partner_app_fallback", "Partner Spoke Application")
        }
        subtitle={
          meta.supabase_url ? (
            <span className="no-text-case font-mono text-[11px] opacity-80">
              {formatCompactSpokeHost(meta.supabase_url)}
            </span>
          ) : meta.lead_contact ? (
            maskEmailsInText(meta.lead_contact)
          ) : (
            new Date(app.created_at).toLocaleDateString()
          )
        }
        imageOverlay={
          <div className="absolute top-2.5 left-3 flex flex-nowrap items-center gap-1.5 max-w-[calc(100%-1.5rem)] z-30 pointer-events-none">
            <div className={VAULT_CHIP_CLASS}>
              <span className={`material-symbols-outlined !text-[12px] ${badgeMeta.color}`}>
                {badgeMeta.icon}
              </span>
              <span className={badgeMeta.color}>{badgeMeta.label}</span>
            </div>
          </div>
        }
        badges={
          <>
            {dbVerified && (
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
                  {t("icon_shield_lock", "shield_lock")}
                </span>
                <span className="text-[var(--success)]">
                  {t("spoke_val_chip_passed", "DB & RLS Verified")}
                </span>
              </div>
            )}
            {model.externalUserTestVerified && (
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                  {t("icon_person_check", "person_check")}
                </span>
                <span>{t("spoke_preview_chip_verified", "{Citizen} Test Verified")}</span>
              </div>
            )}
            {(meta.approved_schema_id || meta.proposed_schema_id) && (
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                  {t("icon_fingerprint", "fingerprint")}
                </span>
                <span>{meta.approved_schema_id || meta.proposed_schema_id}</span>
              </div>
            )}
          </>
        }
        footer={
          <div className="flex justify-between items-center w-full">
            <span className="text-[10px] font-mono font-bold text-[var(--subtext)] opacity-75 truncate">
              {new Date(app.created_at).toLocaleDateString()}
            </span>
            <span className="text-[10px] font-black text-[var(--text)] group-hover:text-[var(--accent)] uppercase tracking-widest transition-all flex items-center gap-1 opacity-0 group-hover:opacity-100 translate-x-2 group-hover:translate-x-0 shrink-0">
              {t("review", "Review")} &rarr;
            </span>
          </div>
        }
      >
        <p className="text-[11px] text-[var(--subtext)] opacity-85 line-clamp-2 leading-relaxed mt-1">
          {meta.vision_summary || app.description}
        </p>
      </UniversalCard>
    );
  };

  const renderSchemaFileCard = (file: any, keyPrefix = "") => {
    const updatedDateStr = file.updated_at
      ? new Date(file.updated_at).toLocaleDateString()
      : undefined;
    const openMatch = openFiles.find((of: any) => of.path === file.path);
    const hasUnsaved =
      Boolean(file.hasUnsavedDraft) ||
      Boolean(openMatch && openMatch.content !== openMatch.originalContent);
    return (
      <UniversalCard
        key={`${keyPrefix}${file.path}`}
        layout="vertical"
        onClick={() => openFile(file)}
        onContextMenu={(e) => {
          openSanctuaryContextMenu(e, [
            {
              label: t("open_editor", "Open in Editor"),
              icon: t("icon_code", "code"),
              onClick: () => openFile(file),
            },
            {
              divider: true,
              label: t("copy_title", "Copy Title"),
              icon: t("icon_content_copy", "content_copy"),
              onClick: () =>
                navigator.clipboard?.writeText(file.displayTitle || file.name || ""),
            },
          ]);
        }}
        icon={t("icon_data_object", "data_object")}
        title={file.displayTitle || file.name.replace(/\.json$/i, "")}
        subtitle={
          updatedDateStr
            ? `${t("wf_recent_last_updated", "Last Updated")}: ${updatedDateStr}`
            : `${t("author", "Author")}: ${file.author || t("core_os_badge", "Core OS")
            }`
        }
        imageOverlay={
          <div className="absolute top-3 left-3 flex flex-wrap gap-1.5 max-w-[75%] z-30 pointer-events-none">
            <div className={VAULT_CHIP_CLASS}>
              <span
                className={`material-symbols-outlined !text-[12px] ${hasUnsaved ? "text-[var(--warning)]" : "text-[var(--accent)]"
                  }`}
              >
                {hasUnsaved
                  ? t("icon_warning", "warning")
                  : t("icon_cloud_done", "cloud_done")}
              </span>
              <span>
                {hasUnsaved
                  ? t("unsaved_changes", "Unsaved")
                  : t("synced", "Synced")}
              </span>
            </div>
          </div>
        }
        badges={
          <div className="flex flex-wrap items-center gap-1.5">
            <div className={VAULT_CHIP_CLASS}>
              <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                {t("icon_data_object", "data_object")}
              </span>
              <span>{t("tab_schemas", "Master Schemas")}</span>
            </div>
            {file.version !== undefined && (
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                  {t("icon_history", "history")}
                </span>
                <span>v{file.version}</span>
              </div>
            )}
            {updatedDateStr && (
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--subtext)]">
                  {t("icon_schedule", "schedule")}
                </span>
                <span>{updatedDateStr}</span>
              </div>
            )}
          </div>
        }
        footer={
          <div className="flex items-center justify-between w-full">
            <span className="text-[10px] font-mono font-bold text-[var(--subtext)] opacity-60 truncate">
              {file.name}
            </span>
            <span className="text-[10px] font-black text-[var(--text)] group-hover:text-[var(--accent)] uppercase tracking-widest transition-all flex items-center gap-1 opacity-0 group-hover:opacity-100 translate-x-2 group-hover:translate-x-0 shrink-0">
              {t("edit", "Edit")} <span className="text-base leading-none">&rarr;</span>
            </span>
          </div>
        }
      />
    );
  };

  const auditFilterOptions = [
    { id: "ALL", label: t("all_logs", "All Logs") },
    { id: "MALWARE", label: t("filter_malware_edits", "Malware Edits") },
    { id: "sanctuary_games", label: t("ui_active_games", "Game Databases") },
    { id: "keeper_system_broadcasts", label: t("wf_tab_dispatch", "Dispatch") },
    { id: "keeper_tickets", label: t("support_tickets", "Support Tickets") },
    { id: "profiles", label: t("citizen_oversight", "{Citizen} Management") },
  ];

  const openRegisterGamePanel = () => {
    setHandshakeStatus(null);
    setFormData({
      id: "",
      name: "",
      schema_id: "",
      supabase_url: "",
      supabase_anon_key: "",
      spoke_gateway_token: "",
      icon: "",
      is_active: true,
      is_keepers_only: false,
      founder_identifier: "",
    });
    setSidePanelMode("add");
  };

  const renderRegisterGameLeadCard = () => (
    <LiquidGlassAlertCard
      isAlertCard={true}
      tintedBorder={true}
      icon={t("icon_add_circle", "add_circle")}
      accentVar="var(--warning)"
      iconColorClass="text-[var(--warning)]"
      badgeIcon={t("icon_dns", "dns")}
      badgeLabel={t("ui_add_network_node", "Add Network Node")}
      overline={t("keepers_tab_partner_spokes", "Partner Spokes")}
      title={t("ui_register_game_db", "Register New Game DB")}
      description={t(
        "ui_active_games_subtitle",
        "Manage Sanctuary game databases and FDW connections."
      )}
      actionLabel={t("ui_register_game_db", "Register New Game DB")}
      actionIcon={t("icon_add", "add")}
      actionVariant="glass"
      onAction={openRegisterGamePanel}
      onClick={openRegisterGamePanel}
    />
  );

  const getHeaderActions = () => {
    if (activeTab === "schemas") {
      return undefined;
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
    return undefined;
  };

  const getPrimaryPopover = () => {
    if (activeTab === "workspaces") {
      return {
        icon: t("icon_tune", "tune"),
        label: t("filters", "Filters"),
        content: (
          <div className="flex flex-col w-[260px] p-4 max-w-[calc(100vw-40px)] gap-3">
            <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
              {t("status", "Status")}
            </span>
            <CustomDropdown
              flat={true}
              disableTint={true}
              variant="pill"
              value={workspaceStatusFilter}
              onChange={(v: string[]) => setWorkspaceStatusFilter((v[0] as any) || "all")}
              options={[
                { id: "all", label: t("filter_all", "All") },
                { id: "active", label: t("filter_active", "Active") },
                { id: "inactive", label: t("filter_inactive", "Inactive") },
                { id: "keepers_only", label: t("lex_studio_keepers_only_short", "Keepers Only") },
              ]}
            />
          </div>
        ),
      };
    }
    if (activeTab === "audit_logs") {
      return {
        icon: t("icon_tune", "tune"),
        label: t("filters", "Filters"),
        content: (
          <div className="flex flex-col w-[280px] p-4 max-w-[calc(100vw-40px)] gap-3">
            <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
              {t("audit_scope_label", "Log Scope")}
            </span>
            <CustomDropdown
              flat={true}
              disableTint={true}
              variant="pill"
              value={auditScopeFilter}
              onChange={(v: string[]) => setAuditScopeFilter(v[0] || "ALL")}
              options={[
                { id: "ALL", label: t("all", "All") },
                { id: "CORE_OS", label: t("audit_scope_core", "Core OS") },
                { id: "SPOKES_ONLY", label: t("audit_scope_spokes", "Partner Spokes") },
                ...games
                  .filter((g) => g?.name && g.is_keepers_only !== true)
                  .map((g) => ({
                    id: String(g.name),
                    label: String(g.name),
                  })),
              ]}
            />
            <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] mt-1">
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
                { id: "24h", label: t("audit_time_24h", "Last 24 Hours") },
                { id: "7d", label: t("audit_time_7d", "Last 7 Days") },
                { id: "30d", label: t("audit_time_30d", "Last 30 Days") },
                { id: "90d", label: t("audit_time_90d", "Last 90 Days") },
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
      headerTitle={t("keepers_tab_partner_spokes", "Partner Spokes")}
      headerSubtitle={t(
        "ui_active_games_subtitle",
        "Manage Sanctuary game databases and FDW connections."
      )}
      headerIcon={t("icon_dns", "dns")}
      headerIconColorClass="text-[var(--accent)]"
      search={searchQuery}
      onSearchChange={setSearchQuery}
      hideSearch={activeTab === "overview"}
      searchPlaceholder={
        activeTab === "audit_logs"
          ? (t("search_logs", "Search logs...") as string)
          : activeTab === "schemas"
            ? (t("search_files", "Search files...") as string)
            : (t("search_ph", "Search {mods}...") as string)
      }
      tabs={tabs}
      activeTab={activeTab}
      hideActiveTabHeading={activeTab === "schemas"}
      onTabChange={(v) => setActiveTab(v as any)}
      actions={getHeaderActions()}
      primaryPopover={getPrimaryPopover()}
    >

      {activeTab === "overview" ? (
        <HubOverviewLanding
          needsAttention={[
            ...attentionSpokes.map(renderGameCard),
            ...pendingPartnerApps.map(renderPartnerAppCard),
            ...dirtyOrInvalidSchemas.map((file: any) =>
              renderSchemaFileCard(file, "attn-")
            ),
          ].slice(0, 3)}
          needsAttentionSeverity={hasSpokeDanger ? "danger" : "warning"}
          needsAttentionSubtitle={t(
            "keepers_spokes_attention_sub",
            "Pending Partner Spoke applications, compliance infractions, and unsaved master schema drafts."
          )}
          quickActions={[
            {
              id: "qa_provision_spoke",
              icon: t("icon_add_circle", "add_circle"),
              iconColorClass: "text-[var(--warning)]",
              title: t(
                "keepers_qa_provision_spoke",
                "Provision New Partner Spoke"
              ),
              subtitle: t(
                "keepers_qa_provision_spoke_sub",
                "Register a new Partner Spoke database and verify gateway handshake"
              ),
              onClick: openRegisterGamePanel,
            },
            {
              id: "qa_partner_apps",
              icon: t("icon_handshake", "handshake"),
              iconColorClass: "text-[var(--success)]",
              isAlert: pendingPartnerApps.length > 0,
              title: t("keepers_tab_partner_apps", "Partner Applications"),
              subtitle: `${pendingPartnerApps.length} ${t("pending", "Pending")} • ${partnerApps.length
                } ${t("all", "All")}`,
              onClick: () => setActiveTab("applications"),
            },
            {
              id: "qa_master_schemas",
              icon: t("icon_schema", "schema"),
              iconColorClass: "text-[var(--accent)]",
              title: t("keepers_tab_spoke_logic", "Spoke Logic"),
              subtitle: `${dbReleasesCount} ${t("spoke_logic_db_releases_short", "DB Releases")} • ${schemaFiles.length} ${t("master_schema_default_template", "Master Schema Default")}${dirtyOrInvalidSchemas.length > 0
                  ? ` • ${dirtyOrInvalidSchemas.length} ${t(
                    "unsaved_changes",
                    "Unsaved"
                  )}`
                  : ""
                }`,
              onClick: () => setActiveTab("schemas"),
            },
            {
              id: "qa_audit_logs",
              icon: t("icon_history", "history"),
              iconColorClass: "text-[var(--subtext)]",
              title: t(
                "keepers_qa_hub_spoke_audit",
                "Hub & Spoke Audit Logs"
              ),
              subtitle: `${auditLogsCount} ${t("audit_logs", "Audit Logs")}`,
              onClick: () => setActiveTab("audit_logs"),
            },
          ]}
        >
          <HubOverviewSection
            icon={t("icon_dns", "dns")}
            iconColorClass="text-[var(--accent)]"
            title={t("keepers_tab_partner_spokes", "Partner Spokes")}
            subtitle={t(
              "ui_active_games_subtitle",
              "Manage Sanctuary game databases and FDW connections."
            )}
            onJump={() => setActiveTab("workspaces")}
            jumpTooltip={t("keepers_tab_partner_spokes", "Partner Spokes")}
            isEmpty={false}
          >
            {renderRegisterGameLeadCard()}
            {games.slice(0, 2).map(renderGameCard)}
          </HubOverviewSection>

          <HubOverviewSection
            icon={t("icon_handshake", "handshake")}
            iconColorClass="text-[var(--success)]"
            title={t("keepers_tab_partner_apps", "Partner Applications")}
            subtitle={t(
              "keepers_partner_apps_overview_sub",
              "Community founder dossiers applying to launch sovereign Partner Spokes."
            )}
            onJump={() => setActiveTab("applications")}
            jumpTooltip={t("keepers_tab_partner_apps", "Partner Applications")}
            isEmpty={partnerApps.length === 0 && !loading}
            emptyIcon={t("icon_handshake", "handshake")}
            emptyTitle={t(
              "keepers_no_partner_apps",
              "No Partner Spoke Applications Yet"
            )}
          >
            {partnerApps.slice(0, 3).map(renderPartnerAppCard)}
          </HubOverviewSection>

          <HubOverviewSection
            icon={t("icon_data_object", "data_object")}
            iconColorClass="text-[var(--accent)]"
            title={t("keepers_sec_default_schemas", "Default Master Schemas")}
            subtitle={t(
              "keepers_default_schemas_sub",
              "Universal baseline engine schema definitions synced across Keepers Core."
            )}
            onJump={() => setActiveTab("schemas")}
            jumpTooltip={t("tab_schemas", "Master Schemas")}
            isEmpty={(schemaFiles || []).length === 0 && !loading}
            emptyIcon={t("icon_data_object", "data_object")}
            emptyTitle={t("no_files", "No Schema Files Found")}
          >
            {[...(schemaFiles || [])]
              .sort((a: any, b: any) => {
                const tA = a.updated_at ? new Date(a.updated_at).getTime() : 0;
                const tB = b.updated_at ? new Date(b.updated_at).getTime() : 0;
                return tB - tA;
              })
              .slice(0, 3)
              .map((file: any) => renderSchemaFileCard(file))}
          </HubOverviewSection>
        </HubOverviewLanding>
      ) : activeTab === "workspaces" ? (
        <div className="flex flex-col gap-4 pb-16">
          {loading ? (
            <EmptyState
              icon={t("icon_sync", "sync")}
              title={t("ui_fetching_nodes", "Fetching Nodes...")}
            />
          ) : (
            (() => {
              const showRegisterLead =
                !searchQuery.trim() && workspaceStatusFilter === "all";
              if (!showRegisterLead && filteredGames.length === 0 && sidePanelMode === null) {
                return (
                  <EmptyState
                    icon={t("icon_dns", "dns")}
                    title={t("ui_no_games_registered", "No Active Schema Engines")}
                    className="col-span-full py-16"
                  />
                );
              }
              return (
                <div className="sa-card-grid">
                  {showRegisterLead && renderRegisterGameLeadCard()}
                  {filteredGames.map(renderGameCard)}
                </div>
              );
            })()
          )}
        </div>
      ) : activeTab === "applications" ? (
        <div className="flex flex-col gap-4 pb-16">
          {loading ? (
            <div className="p-12 font-black animate-pulse capitalize tracking-widest text-[var(--accent)]">
              {t("ui_fetching_nodes", "Fetching Nodes...")}
            </div>
          ) : partnerApps.length === 0 ? (
            <EmptyState
              icon={t("icon_handshake", "handshake")}
              title={t("keepers_no_partner_apps", "No Partner Spoke Applications Yet")}
              className="py-16"
            />
          ) : (
            <div className="sa-card-grid">
              {partnerApps
                .filter((app) => {
                  if (!searchQuery.trim()) return true;
                  const q = searchQuery.toLowerCase();
                  return (
                    app.title?.toLowerCase().includes(q) ||
                    app.description?.toLowerCase().includes(q) ||
                    app.metadata?.partner_application?.game_title?.toLowerCase().includes(q) ||
                    app.metadata?.partner_application?.lead_contact?.toLowerCase().includes(q)
                  );
                })
                .map(renderPartnerAppCard)}
            </div>
          )}
        </div>
      ) : activeTab === "schemas" ? (
        <div className="flex flex-col gap-8 pb-16">
          <SpokeDatabaseReleasesSection
            searchQuery={searchQuery}
            onCountChange={setDbReleasesCount}
          />
          <div className="flex flex-col gap-4">
            <CommandScreenSectionHeading
              icon={t("icon_data_object", "data_object")}
              iconColorClass="text-[var(--accent)]"
              title={t("spoke_logic_master_schema_truth_title", "Master Schema Truth")}
              subtitle={t(
                "keepers_default_schemas_sub",
                "Universal baseline engine schema definitions synced across Keepers Core."
              )}
            />
            <MasonFileBrowser
              t={t}
              isCloudMode={true}
              internalCloudTarget="sanctuary_schemas"
              files={schemaFiles}
              searchQuery={searchQuery}
              fileTypeFilter="all"
              fetchError={mason.fetchError}
              openFile={openFile}
              renamingFile={renamingFile}
              setRenamingFile={setRenamingFile}
              renameInput={renameInput}
              setRenameInput={setRenameInput}
              renameExt={renameExt}
              setRenameExt={setRenameExt}
              handleRenameSubmit={handleRenameSubmit}
              deleteConfirmPath={deleteConfirmPath}
              setDeleteConfirmPath={setDeleteConfirmPath}
              handleDeleteFile={handleDeleteFile}
              openFiles={openFiles}
            />
          </div>
        </div>
      ) : (
        <AuditLogViewer
          isKeepers={true}
          embedded={true}
          externalSearch={searchQuery}
          externalFilterAction={auditFilterAction}
          externalScopeFilter={auditScopeFilter}
          externalTimeRange={auditTimeRange}
          openRetentionRef={openAuditRetentionRef}
          onCountChange={setAuditLogsCount}
        />
      )}

      {/* Master Schema Editor Panel */}
      <MasonEditorPanel
        t={t}
        isCloudMode={true}
        isKeepers={true}
        isFullscreen={isFullscreen}
        setIsFullscreen={setIsFullscreen}
        showReference={showReference}
        setShowReference={setShowReference}
        showTimeline={showTimeline}
        setShowTimeline={setShowTimeline}
        activeFile={activeFile}
        activeFileIndex={activeFileIndex}
        setActiveFileIndex={setActiveFileIndex}
        problemsList={problemsList}
        setProblemsList={setProblemsList}
        validationStats={validationStats}
        isDirty={isDirty}
        saveFile={saveFile}
        openFiles={openFiles}
        closeFile={closeFile}
        discardChanges={mason.discardChanges}
        splitRatio={splitRatio}
        isLight={isLight}
        addMissingStrings={addMissingStrings}
        purgeDeprecatedStrings={purgeDeprecatedStrings}
        jumpToNextEmpty={jumpToNextEmpty}
        handleEditorWillMount={handleEditorWillMount}
        handleEditorChange={handleEditorChange}
        setEditorRef={setEditorRef}
        validateContent={validateContent}
        referenceLabel={referenceLabel}
        referenceData={referenceData}
        isResizing={isResizing}
        editorRef={editorRef}
        activeVersionTimestamp={activeVersionTimestamp}
        setActiveVersionTimestamp={setActiveVersionTimestamp}
        setOpenFiles={setOpenFiles}
        pushStatus={pushStatus}
      />

      {/* Create Cloud Schema SidePanel */}
      <ActiveGamesSidePanels
        MINT_SPOKE_TOKEN_SQL={MINT_SPOKE_TOKEN_SQL}
        t={t}
        pushStatus={pushStatus}
        games={games}
        partnerApps={partnerApps}
        selectedPartnerApp={selectedPartnerApp}
        setSelectedPartnerApp={setSelectedPartnerApp}
        sidePanelMode={sidePanelMode}
        setSidePanelMode={setSidePanelMode}
        severTargetGame={severTargetGame}
        setSeverTargetGame={setSeverTargetGame}
        setSeverReason={setSeverReason}
        severReason={severReason}
        setSeverConfirmText={setSeverConfirmText}
        severConfirmText={severConfirmText}
        setConfirmSever={setConfirmSever}
        confirmSever={confirmSever}
        isSevering={isSevering}
        severArmTimerRef={severArmTimerRef}
        formData={formData}
        setFormData={setFormData}
        bundleInput={bundleInput}
        verifyingHandshake={verifyingHandshake}
        rotatingToken={rotatingToken}
        handshakeStatus={handshakeStatus}
        isCreatePanelOpen={isCreatePanelOpen}
        setIsCreatePanelOpen={setIsCreatePanelOpen}
        createFileName={createFileName}
        setCreateFileName={setCreateFileName}
        createFileExt={createFileExt}
        setCreateFileExt={setCreateFileExt}
        handleCreateSubmit={handleCreateSubmit}
        fetchGames={fetchGames}
        handleParseBundle={handleParseBundle}
        handleCopyUplinkBundle={handleCopyUplinkBundle}
        handleVerifyHandshake={handleVerifyHandshake}
        handleSaveGame={handleSaveGame}
        handleRotateGatewayToken={handleRotateGatewayToken}
        isSeverPhraseValid={isSeverPhraseValid}
        handleExecuteSeverCord={handleExecuteSeverCord}
        partnerGovGame={partnerGovGame}
        setPartnerGovGame={setPartnerGovGame}
        updatingPartnerStage={updatingPartnerStage}
        handleUpdatePartnerSpokeStage={handleUpdatePartnerSpokeStage}
        openSeverSpokePanel={openSeverSpokePanel}
        handleDeleteGame={handleDeleteGame}
        overdueDmcaBySpoke={overdueDmcaBySpoke}
      />
    </ElevatedHubLayout>
  );
}
