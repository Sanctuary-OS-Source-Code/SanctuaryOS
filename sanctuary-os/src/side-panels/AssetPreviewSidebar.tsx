import React, { useState, useEffect } from "react";
import { useLexicon } from "../LexiconContext";
import { supabase } from "../supabase";
import { supabaseServices } from "../lib/supabase-services";
import {
  stripMarkdown,
  compareVersions,
  SidePanel,
  SidePanelHeroCard,
  UniversalGroup,
  StatBox,
  ActionButton,
  PanelHeaderGroup,
  PanelHeaderButton,
  getModFallbackUrl,
  handleOpenUrl,
  EmptyState,
} from "../shared";
import { VAULT_CHIP_CLASS } from "../shared-components/Cards";
import { useTheme, useThemePreview } from "../ThemeContext";
import { useStore } from "../store";
import { useModalStore } from "../store/modalStore";
import { isDesktop } from "../utils/envUtils";
import { invoke } from "@tauri-apps/api/core";
import {
  loadInstalledTemplatesVersionMap,
  writeLocalTemplateFile,
} from "../utils/localTemplateInspector";
import {
  saveCreationKitLocally,
  type SchemaAssetCreationKit,
} from "../utils/communityCreationKitsClient";
import {
  DynamicThemePreviewBanner,
  DynamicLexiconPreviewBanner,
  DynamicBlueprintPreviewBanner,
  DynamicTemplatePreviewBanner,
  DynamicCreationKitPreviewBanner,
} from "../chameleon-components/ThemeCard";
import TemplatePreviewer from "../shared-components/TemplatePreviewer";
import { MarketReportPanel } from "./NexusSidePanels";

export default function AssetPreviewSidebar({
  assetType,
  assetId,
  onClose,
  onFlag,
}: {
  assetType: string;
  assetId: string;
  onClose: () => void;
  onFlag?: (assetId: string, assetType: string) => void;
}) {
  const {
    t,
    importLexicon,
    registry,
    previewLexiconId,
    startLexiconPreview,
    stopLexiconPreview,
  } = useLexicon();
  const {
    importTheme,
    CORE_THEMES,
    customThemes,
    startThemePreview,
    stopThemePreview,
  } = useTheme();
  const { previewThemeId } = useThemePreview();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [installedTemplates, setInstalledTemplates] = useState<Record<string, string>>({});
  const [installedCreationKits, setInstalledCreationKits] = useState<Record<string, string>>({});
  const [localReportState, setLocalReportState] = useState<{
    isOpen: boolean;
    assetId: string | null;
    assetType: string | null;
    reason: string;
    complianceTier?: number;
  }>({
    isOpen: false,
    assetId: null,
    assetType: null,
    reason: "",
    complianceTier: 1,
  });
  const session = useStore((state) => state.session);
  const userRole = useStore((state) => state.userRole);
  const vaultPath = useStore((state) => state.vaultPath);
  const [isTogglingDefault, setIsTogglingDefault] = useState(false);

  const canSelectSpokeDefaults = [
    "architect",
    "senior_architect",
    "wayfinder",
    "admin",
  ].includes(userRole);
  const stagingDraftItems = useModalStore((state) => state.stagingDraftItems);
  const toggleModInStagingDraft = useModalStore((state) => state.toggleModInStagingDraft);
  const stageBlueprintToDraft = useModalStore((state) => state.stageBlueprintToDraft);

  useEffect(() => {
    let active = true;
    loadInstalledTemplatesVersionMap(vaultPath).then((map) => {
      if (active) setInstalledTemplates(map);
    });
    if (isDesktop()) {
      invoke<SchemaAssetCreationKit[]>("list_local_and_schema_creation_kits", {
        vaultPath: vaultPath || null,
      })
        .then((kits) => {
          if (!active || !Array.isArray(kits)) return;
          const kitMap: Record<string, string> = {};
          for (const k of kits) {
            if (k?.id) kitMap[k.id] = k.version || "1.0.0";
            if (k?.title) kitMap[k.title] = k.version || "1.0.0";
          }
          setInstalledCreationKits(kitMap);
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [vaultPath]);

  const isInstalled = (asset: any) => {
    if (!asset) return false;
    if (assetType === "chameleon") {
      return Object.values({ ...CORE_THEMES, ...customThemes }).some(
        (th: any) => th.name === asset.name
      );
    } else if (assetType === "workbench_template") {
      return !!installedTemplates[asset.name];
    } else if (assetType === "creation_kit") {
      const parsedId = typeof asset?.json_data === "object" ? asset.json_data?.id : null;
      return Boolean((parsedId && installedCreationKits[parsedId]) || installedCreationKits[asset.name]);
    } else if (assetType === "lexicon") {
      return !!registry?.[asset.name];
    }
    return false;
  };

  const getLocalVersion = (asset: any) => {
    if (!asset) return null;
    if (assetType === "chameleon") {
      const theme = Object.values({ ...CORE_THEMES, ...customThemes }).find(
        (th: any) => th.name === asset.name
      ) as any;
      return theme?.version || "1.0.0";
    } else if (assetType === "workbench_template") {
      return installedTemplates[asset.name];
    } else if (assetType === "creation_kit") {
      const parsedId = typeof asset?.json_data === "object" ? asset.json_data?.id : null;
      return (parsedId && installedCreationKits[parsedId]) || installedCreationKits[asset.name] || "1.0.0";
    } else if (assetType === "lexicon") {
      const lex = registry?.[asset.name];
      return lex?._meta_version || "1.0.0";
    }
    return null;
  };

  const getAssetDisplayVersion = (asset: any) => {
    let version = asset.version || "1.0.0";
    if (assetType === "workbench_template" && asset.json_data) {
      try {
        const parsedRaw =
          typeof asset.json_data === "string" ? JSON.parse(asset.json_data) : data.json_data;
        const parsed = Array.isArray(parsedRaw) ? parsedRaw[0] : parsedRaw;
        if (parsed && parsed.template_version) {
          version = parsed.template_version;
        }
      } catch (e) {}
    }
    return version;
  };

  const isOutdated = (asset: any) => {
    if (!isInstalled(asset)) return false;
    const localVersion = getLocalVersion(asset);
    return compareVersions(getAssetDisplayVersion(asset), localVersion) > 0;
  };

  useEffect(() => {
    async function fetchData() {
      setLoading(true);
      setError("");
      try {
        if (assetType === "mod") {
          const { data: mData, error: mErr } = await supabase
            .from("mods")
            .select("*")
            .eq("id", assetId)
            .single();
          if (mErr) throw mErr;
          const mStatus = String(mData?.status || "").toLowerCase().trim();
          if (
            Number(mData?.compliance_tier || 0) >= 1 ||
            mData?.has_pending_flag === true ||
            ["unverified", "under_review", "pending", "rejected", "unknown"].includes(mStatus)
          ) {
            throw new Error(
              t(
                "err_asset_restricted",
                "This {mod} is restricted or unverified and cannot be previewed on the public network."
              )
            );
          }
          setData(mData);
        } else if (assetType === "blueprint") {
          const { data: bData, error: bErr } = await supabase
            .from("blueprints")
            .select("*")
            .eq("id", assetId)
            .single();
          if (bErr) throw bErr;
          if (Number(bData?.compliance_tier || 0) >= 1 || bData?.has_pending_flag === true) {
            throw new Error(
              t(
                "err_asset_restricted",
                "This {mod} is restricted or unverified and cannot be previewed on the public network."
              )
            );
          }
          setData(bData);
        } else if (
          assetType === "lexicon" ||
          assetType === "chameleon" ||
          assetType === "workbench_template" ||
          assetType === "creation_kit"
        ) {
          const { data: mData, error: mErr } = await supabase
            .from("nexus_assets")
            .select("*")
            .eq("id", assetId)
            .single();
          if (mErr) throw mErr;
          if (mData?.has_pending_flag === true || mData?.is_public === false) {
            throw new Error(
              t(
                "err_asset_restricted",
                "This {mod} is restricted or unverified and cannot be previewed on the public network."
              )
            );
          }
          setData(mData);
        } else if (assetType === "collection") {
          const normalizedColId = String(assetId || "").replace(/^collection_/, "");
          const { data: cData, error: cErr } = await supabase
            .from("collections")
            .select("*")
            .eq("id", normalizedColId)
            .single();
          if (cErr) throw cErr;
          if (Number(cData?.compliance_tier || 0) >= 1 || cData?.has_pending_flag === true) {
            throw new Error(
              t(
                "err_asset_restricted",
                "This {mod} is restricted or unverified and cannot be previewed on the public network."
              )
            );
          }
          setData(cData);
        } else {
          setError(`Unsupported asset type: ${assetType}`);
        }
      } catch (err: any) {
        setError(err.message);
      }
      setLoading(false);
    }
    fetchData();
  }, [assetType, assetId]);

  const handleInternalReportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session?.user?.id) {
      useStore
        .getState()
        .pushStatus(t("auto_guest_mode_active_45", "Authentication required."));
      return;
    }
    if (!localReportState.assetId || !localReportState.reason.trim()) return;
    try {
      const normalizedId = String(localReportState.assetId || "").replace(
        /^collection_/,
        ""
      );
      if (
        localReportState.assetType === "collection" ||
        String(localReportState.assetId || "").startsWith("collection_")
      ) {
        const { error: repErr } = await supabase.from("content_flags").insert([
          {
            content_type: "collection",
            content_id: normalizedId,
            reporter_id: null,
            reason: localReportState.reason.trim(),
            status: "pending",
          },
        ]);
        if (repErr) throw repErr;
        useStore
          .getState()
          .pushStatus(t("report_submitted_success", "Report submitted successfully."), "success");
      } else if (localReportState.assetType === "mod") {
        const { error: repErr } = await supabase.rpc("flag_mod_for_compliance", {
          p_mod_id: normalizedId,
          p_tier: Math.min(4, Math.max(1, Number(localReportState.complianceTier || 1))),
          p_reason: localReportState.reason.trim(),
        });
        if (repErr) throw repErr;
        window.dispatchEvent(new CustomEvent("sanctuary-compliance-updated"));
        useStore
          .getState()
          .pushStatus(
            t("mod_flagged_compliance_pending", "{Mod} flagged for Oversight Compliance review.")
          );
      } else if (localReportState.assetType === "blueprint") {
        const { error: repErr } = await supabase.from("blueprint_reports").insert([
          {
            blueprint_id: normalizedId,
            reporter_name: "Anonymous",
            reporter_id: null,
            reason: localReportState.reason.trim(),
            status: "pending",
          },
        ]);
        if (repErr) throw repErr;
        useStore
          .getState()
          .pushStatus(t("report_submitted_success", "Report submitted successfully."), "success");
      } else {
        const { error: repErr } = await supabase.from("nexus_reports").insert([
          {
            asset_id: normalizedId,
            reporter_name: "Anonymous",
            reporter_id: null,
            reason: localReportState.reason.trim(),
            status: "pending",
          },
        ]);
        if (repErr) throw repErr;
        useStore
          .getState()
          .pushStatus(t("report_submitted_success", "Report submitted successfully."), "success");
      }
      window.dispatchEvent(
        new CustomEvent("sanctuary-content-flagged", {
          detail: {
            targetType: String(localReportState.assetType || assetType || "asset"),
            targetId: normalizedId,
          },
        })
      );
    } catch (err: any) {
      useStore
        .getState()
        .pushStatus(`${t("report_failed_prefix", "Report failed:")} ${err?.message || ""}`);
    }
    setLocalReportState({
      isOpen: false,
      assetId: null,
      assetType: null,
      reason: "",
      complianceTier: 1,
    });
  };

  const panelIcon =
    assetType === "chameleon"
      ? t("icon_palette", "palette")
      : assetType === "lexicon"
        ? t("icon_translate", "translate")
        : assetType === "blueprint"
          ? t("icon_map", "map")
          : assetType === "collection"
            ? t("icon_collections_bookmark", "collections_bookmark")
            : assetType === "workbench_template"
              ? t("icon_tune", "tune")
              : assetType === "creation_kit"
                ? t("icon_architecture", "architecture")
                : t("icon_extension", "extension");

  const panelTitle =
    assetType === "chameleon"
      ? t("chameleon_inspector", "Chameleon Inspector")
      : assetType === "lexicon"
        ? t("lexicon_inspector", "Lexicon Inspector")
        : assetType === "collection"
          ? t("collections", "Collections")
          : assetType === "workbench_template"
            ? t("config_template_inspector", "Config Template Inspector")
            : assetType === "creation_kit"
              ? t("creation_kit_inspector", "Creation Kit Inspector")
              : t("asset_inspector", "Asset Inspector");

  const panelSubtitle =
    assetType === "chameleon"
      ? t("chameleon_desc", "Community Theme")
      : assetType === "lexicon"
        ? t("lexicon_desc", "Community Language Pack")
        : assetType === "workbench_template"
          ? t("config_template_desc", "Workbench Settings UI for Installed {Mods}")
          : assetType === "creation_kit"
            ? t("creation_kit_inspector_sub", "Guided {Mod} Building Kit & Guardrails")
            : t("asset_desc", "Community Asset");

  return (
    <>
    <SidePanel
      isOpen={true}
      onClose={onClose}
      title={panelTitle}
      subtitle={panelSubtitle}
      icon={panelIcon}
      iconColorClass="text-[var(--accent)]"
      widthClass="w-[90vw] md:w-[680px]"
      backdropZ="z-[70000]"
      panelZ="z-[70001]"
      coverImage={data?.image_url || data?.thumbnail_url}
      headerActions={
        data &&
        (canSelectSpokeDefaults &&
        (assetType === "creation_kit" || assetType === "workbench_template") ? true : (
          session?.user && session?.user?.user_metadata?.username !== data.author
        )) ? (
          <PanelHeaderGroup>
            {canSelectSpokeDefaults &&
              (assetType === "creation_kit" || assetType === "workbench_template") && (
                <PanelHeaderButton
                  icon={
                    data.is_community_default
                      ? t("icon_verified", "verified")
                      : t("icon_check", "check")
                  }
                  variant={data.is_community_default ? "success" : "accent"}
                  disabled={isTogglingDefault}
                  tooltip={
                    data.is_community_default
                      ? t("unset_default_tooltip", "Clear Spoke Default")
                      : t("set_default", "Set Default")
                  }
                  onClick={async () => {
                    setIsTogglingDefault(true);
                    try {
                      if (data.is_community_default) {
                        const res = await supabaseServices.unsetCommunityDefaultAsset(data.id);
                        if (res.error) throw res.error;
                        setData((prev: any) => ({ ...prev, is_community_default: false }));
                        useStore
                          .getState()
                          .pushStatus(
                            t("cleared_spoke_default_toast", "Cleared Spoke Default status."),
                            "info"
                          );
                      } else if (assetType === "creation_kit") {
                        const parsed =
                          typeof data.json_data === "string"
                            ? JSON.parse(data.json_data)
                            : data.json_data || {};
                        const res = await supabaseServices.setCommunityDefaultCreationKit(
                          data.id,
                          parsed?.category || "General"
                        );
                        if (res.error) throw res.error;
                        setData((prev: any) => ({ ...prev, is_community_default: true }));
                        useStore
                          .getState()
                          .pushStatus(
                            t(
                              "set_spoke_default_kit_toast",
                              "Selected as Active Spoke Default Creation Kit!"
                            ),
                            "success"
                          );
                      } else {
                        const parsedRaw =
                          typeof data.json_data === "string"
                            ? JSON.parse(data.json_data)
                            : data.json_data || {};
                        const parsed = Array.isArray(parsedRaw) ? parsedRaw[0] : parsedRaw;
                        const res = await supabaseServices.setCommunityDefaultTemplate(
                          data.id,
                          parsed?.target_file || data.name
                        );
                        if (res.error) throw res.error;
                        setData((prev: any) => ({ ...prev, is_community_default: true }));
                        useStore
                          .getState()
                          .pushStatus(
                            t(
                              "set_spoke_default_tmpl_toast",
                              "Selected as Active Spoke Default Template!"
                            ),
                            "success"
                          );
                      }
                      useStore.getState().incrementCommunityDefaultsRefreshTrigger?.();
                    } catch (err: any) {
                      useStore
                        .getState()
                        .pushStatus(String(err?.message || err), "error");
                    } finally {
                      setIsTogglingDefault(false);
                    }
                  }}
                />
              )}
            {session?.user &&
              session?.user?.user_metadata?.username !== data.author && (
                <PanelHeaderButton
                  icon={t("icon_flag", "flag")}
                  tooltip={t("feed_btn_flag", "Report")}
                  onClick={() => {
                    if (onFlag) {
                      onFlag(assetId, assetType);
                    } else {
                      setLocalReportState({
                        isOpen: true,
                        assetId: String(assetId || "").replace(/^collection_/, ""),
                        assetType,
                        reason: "",
                        complianceTier: 1,
                      });
                    }
                  }}
                  variant="danger"
                />
              )}
          </PanelHeaderGroup>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8 break-words">
        {loading ? (
          <EmptyState
            icon={t("icon_sync", "sync")}
            title={t("loading", "Loading...")}
          />
        ) : error ? (
          <SidePanelHeroCard
            icon={t("icon_error", "error")}
            overline={panelTitle}
            title={t("status_error", "Error")}
            description={error}
            variant="danger"
          />
        ) : data ? (
          (() => {
            const assetStagingId = `asset_${assetType}_${data.id || assetId}`;
            const isAssetStaged = stagingDraftItems.some(
              (item: any) =>
                String(item.id || "").toLowerCase() === assetStagingId.toLowerCase() ||
                (assetType === "mod" &&
                  ((data.id && String(item.id || item.dbId || "") === String(data.id)) ||
                    (data.hash && String(item.hash || "") === String(data.hash))))
            );
            const cleanTitle = (data.displayName || (data.name || "").split("/").pop() || "")
              .replace(/_/g, " ")
              .replace(/\.[^/.]+$/, "");
            const creatorLabel =
              data.author || data.master_author || t("role_citizen", "{Citizen}");
            const installedNow = isInstalled(data);
            const outdatedNow = isOutdated(data);

            const applyAssetLocallyAndIncrement = async () => {
              if (assetType === "lexicon") {
                const parsedData =
                  typeof data.json_data === "string"
                    ? JSON.parse(data.json_data)
                    : data.json_data || {};
                importLexicon(
                  {
                    ...parsedData,
                    _meta_language: data.language || "Custom",
                    _meta_version: data.version || "1.0.0",
                  },
                  data.name
                );
              } else if (assetType === "chameleon") {
                const parsedTheme =
                  typeof data.json_data === "string"
                    ? JSON.parse(data.json_data)
                    : data.json_data || {};
                importTheme({
                  ...parsedTheme,
                  name: data.name || parsedTheme.name || "Chameleon",
                  version: data.version || parsedTheme.version || "1.0.0",
                  author: data.author || parsedTheme.author || "Citizen",
                  _meta_version: data.version || parsedTheme._meta_version || "1.0.0",
                });
              } else if (assetType === "workbench_template") {
                if (!vaultPath) throw new Error("Vault path not configured.");
                const parsed =
                  typeof data.json_data === "string"
                    ? JSON.parse(data.json_data)
                    : data.json_data;
                const displayData = Array.isArray(parsed) ? parsed[0] : parsed;
                const templateId = displayData?.template_id || "vlocal";
                await writeLocalTemplateFile(
                  vaultPath,
                  `${templateId}_template.json`,
                  parsed
                );
                setInstalledTemplates((prev) => ({
                  ...prev,
                  [data.name]: getAssetDisplayVersion(data) || "1.0.0",
                }));
              } else if (assetType === "creation_kit") {
                if (!vaultPath) throw new Error("Vault path not configured.");
                const parsed =
                  typeof data.json_data === "string"
                    ? JSON.parse(data.json_data)
                    : data.json_data || {};
                const verToSave = getAssetDisplayVersion(data) || "1.0.0";
                const normalizedKit: SchemaAssetCreationKit = {
                  ...parsed,
                  id:
                    parsed?.id ||
                    String(data.name || "community_kit")
                      .toLowerCase()
                      .replace(/[^a-z0-9_]+/g, "_"),
                  title: parsed?.title || data.name || "Creation Kit",
                  version: verToSave,
                  fields: Array.isArray(parsed?.fields) ? parsed.fields : [],
                  outputs: Array.isArray(parsed?.outputs) ? parsed.outputs : [],
                };
                await saveCreationKitLocally(vaultPath, normalizedKit);
                setInstalledCreationKits((prev) => ({
                  ...prev,
                  [normalizedKit.id]: verToSave,
                  [normalizedKit.title]: verToSave,
                }));
              }

              try {
                await supabase.rpc("increment_asset_downloads", { asset_id: assetId });
              } catch (e) {
                console.error("Could not increment downloads", e);
              }
            };

            return (
              <>
                <SidePanelHeroCard
                  icon={panelIcon}
                  overline={t("system_status", "System Status")}
                  title={cleanTitle}
                  description={`${cleanTitle} • ${creatorLabel}`}
                  badge={`v${getAssetDisplayVersion(data) || "1.0.0"}`}
                  badgeIcon={t("icon_new_releases", "new_releases")}
                  variant={installedNow ? "success" : "accent"}
                >
                  <div className="flex flex-col gap-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        {installedNow && (
                          <span className={VAULT_CHIP_CLASS}>
                            <span className="material-symbols-outlined !text-[12px] shrink-0 text-[var(--success)]">
                              {t("icon_check_circle", "check_circle")}
                            </span>
                            {t("installed", "Installed")}
                          </span>
                        )}
                        {data.is_early_access && (
                          <span className={VAULT_CHIP_CLASS}>
                            <span className="material-symbols-outlined !text-[12px] shrink-0 text-[var(--accent)]">
                              {t("icon_science", "science")}
                            </span>
                            {t("badge_early_access", "Early Access")}
                          </span>
                        )}
                        {data.is_paid && (
                          <span className={VAULT_CHIP_CLASS}>
                            <span className="material-symbols-outlined !text-[12px] shrink-0 text-[var(--warning)]">
                              {t("icon_monetization_on", "monetization_on")}
                            </span>
                            {t("badge_paid", "Paid")}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 ml-auto">
                        {(assetType === "chameleon" || assetType === "lexicon") && (() => {
                          const targetPreviewId = String(data.id || assetId);
                          const isPreviewingThis =
                            assetType === "chameleon"
                              ? String(previewThemeId || "") === targetPreviewId
                              : String(previewLexiconId || "") === targetPreviewId;
                          return (
                            <ActionButton
                              variant={isPreviewingThis ? "accent" : "glass"}
                              icon={
                                isPreviewingThis
                                  ? t("icon_visibility_off", "visibility_off")
                                  : t("icon_visibility", "visibility")
                              }
                              label={
                                isPreviewingThis
                                  ? t("btn_stop_preview", "Stop Preview")
                                  : t("preview", "Preview")
                              }
                              onClick={(e?: React.MouseEvent) => {
                                e?.stopPropagation();
                                if (isPreviewingThis) {
                                  if (assetType === "chameleon") stopThemePreview();
                                  else stopLexiconPreview();
                                  useStore
                                    .getState()
                                    .pushStatus(
                                      t(
                                        "status_preview_stopped",
                                        "Preview stopped — restored your active settings."
                                      )
                                    );
                                } else {
                                  if (assetType === "chameleon") {
                                    startThemePreview(targetPreviewId, cleanTitle, data);
                                  } else {
                                    startLexiconPreview(targetPreviewId, cleanTitle, data);
                                  }
                                  useStore
                                    .getState()
                                    .pushStatus(
                                      t(
                                        "status_previewing_asset",
                                        "Previewing {0} — click Stop Preview or Install when done."
                                      ).replace("{0}", cleanTitle)
                                    );
                                }
                              }}
                            />
                          );
                        })()}
                        {!isDesktop() ? (
                          assetType === "lexicon" || assetType === "chameleon" ? (
                            <ActionButton
                              variant={isAssetStaged ? "accent" : "glass"}
                              icon={
                                isAssetStaged
                                  ? t("icon_check_circle", "check_circle")
                                  : installedNow && outdatedNow
                                    ? t("icon_update", "update")
                                    : t("icon_download", "download")
                              }
                              label={
                                isAssetStaged
                                  ? t("staging_btn_staged", "Staged")
                                  : installedNow && outdatedNow
                                    ? t("btn_update", "Update")
                                    : t("staging_btn_apply_and_stage", "Apply & Stage to PC")
                              }
                              onClick={async (e?: React.MouseEvent) => {
                                e?.stopPropagation();
                                if (isAssetStaged) {
                                  toggleModInStagingDraft({
                                    ...data,
                                    asset_type: assetType,
                                    asset_id: data.id || assetId,
                                  });
                                  useStore
                                    .getState()
                                    .pushStatus(
                                      t(
                                        "status_staging_item_removed",
                                        "Removed from Remote Staging Queue."
                                      )
                                    );
                                  return;
                                }

                                await applyAssetLocallyAndIncrement();
                                toggleModInStagingDraft({
                                  ...data,
                                  asset_type: assetType,
                                  asset_id: data.id || assetId,
                                });
                                useStore
                                  .getState()
                                  .pushStatus(
                                    t(
                                      "status_staging_applied_and_queued",
                                      "Applied locally & added to Desktop Staging Queue."
                                    )
                                  );
                              }}
                            />
                          ) : assetType === "blueprint" ? (
                            <ActionButton
                              variant="glass"
                              icon={t("icon_phonelink", "phonelink")}
                              label={t("staging_btn_stage_mod", "Stage to PC")}
                              onClick={(e?: React.MouseEvent) => {
                                e?.stopPropagation();
                                stageBlueprintToDraft(data);
                                useStore
                                  .getState()
                                  .pushStatus(
                                    t(
                                      "status_staging_blueprint_loaded",
                                      "Blueprint loaded into Payload Editor."
                                    )
                                  );
                                onClose();
                                useStore.getState().setView("playsets");
                              }}
                            />
                          ) : assetType === "mod" ? (
                            <>
                              <ActionButton
                                variant={isAssetStaged ? "accent" : "glass"}
                                icon={
                                  isAssetStaged
                                    ? t("icon_check_circle", "check_circle")
                                    : t("icon_phonelink", "phonelink")
                                }
                                label={
                                  isAssetStaged
                                    ? t("staging_btn_staged", "Staged")
                                    : t("staging_btn_stage_mod", "Stage to PC")
                                }
                                onClick={(e?: React.MouseEvent) => {
                                  e?.stopPropagation();
                                  toggleModInStagingDraft(data);
                                  useStore
                                    .getState()
                                    .pushStatus(
                                      isAssetStaged
                                        ? t(
                                            "status_staging_item_removed",
                                            "Removed from Remote Staging Queue."
                                          )
                                        : t(
                                            "status_staging_item_added",
                                            "Added to Remote Staging Queue."
                                          )
                                    );
                                }}
                              />
                              <ActionButton
                                variant="glass"
                                icon={
                                  data.url
                                    ? t("icon_download", "download")
                                    : t("icon_search", "search")
                                }
                                label={
                                  data.url
                                    ? t("btn_download", "Download")
                                    : t("btn_search_web", "Search Web")
                                }
                                onClick={(e?: React.MouseEvent) => {
                                  e?.stopPropagation();
                                  const targetUrl = getModFallbackUrl(
                                    data.displayName || data.name || "",
                                    data.hash || "",
                                    useStore.getState().activeGameSchema,
                                    { url: data.url }
                                  );
                                  handleOpenUrl(targetUrl);
                                }}
                              />
                            </>
                          ) : (
                            <ActionButton
                              variant={isAssetStaged ? "accent" : "glass"}
                              icon={
                                isAssetStaged
                                  ? t("icon_check_circle", "check_circle")
                                  : t("icon_phonelink", "phonelink")
                              }
                              label={
                                isAssetStaged
                                  ? t("staging_btn_staged", "Staged")
                                  : t("staging_btn_stage_mod", "Stage to PC")
                              }
                              onClick={(e?: React.MouseEvent) => {
                                e?.stopPropagation();
                                toggleModInStagingDraft({
                                  ...data,
                                  asset_type: assetType,
                                  asset_id: data.id || assetId,
                                });
                                useStore
                                  .getState()
                                  .pushStatus(
                                    isAssetStaged
                                      ? t(
                                          "status_staging_item_removed",
                                          "Removed from Remote Staging Queue."
                                        )
                                      : t(
                                          "status_staging_item_added",
                                          "Added to Remote Staging Queue."
                                        )
                                  );
                              }}
                            />
                          )
                        ) : (
                          <ActionButton
                            variant={
                              assetType === "mod"
                                ? "glass"
                                : installedNow
                                  ? outdatedNow
                                    ? "primary"
                                    : "glass"
                                  : "accent"
                            }
                            icon={
                              assetType === "mod"
                                ? data.url
                                  ? t("icon_download", "download")
                                  : t("icon_search", "search")
                                : installedNow
                                  ? outdatedNow
                                    ? t("icon_update", "update")
                                    : t("icon_refresh", "refresh")
                                  : t("icon_download", "download")
                            }
                            label={
                              assetType === "mod"
                                ? data.url
                                  ? t("btn_download", "Download")
                                  : t("btn_search_web", "Search Web")
                                : installedNow
                                  ? outdatedNow
                                    ? t("btn_update", "Update")
                                    : t("btn_reinstall", "Reinstall")
                                  : t("update_panel_install", "Install")
                            }
                            onClick={async (e?: React.MouseEvent) => {
                              e?.stopPropagation();
                              if (assetType === "mod") {
                                const targetUrl = getModFallbackUrl(
                                  data.displayName || data.name || "",
                                  data.hash || "",
                                  useStore.getState().activeGameSchema,
                                  { url: data.url }
                                );
                                handleOpenUrl(targetUrl);
                                return;
                              }
                              if (assetType === "blueprint") {
                                navigator.clipboard
                                  .writeText(data.json_data?.code || "")
                                  .catch(() => {});
                                useStore
                                  .getState()
                                  .pushStatus(
                                    "Copied Uplink Code: " + (data.json_data?.code || "")
                                  );
                                return;
                              }
                              try {
                                await applyAssetLocallyAndIncrement();
                                useStore
                                  .getState()
                                  .pushStatus(`Successfully Installed: ${data.name}`);
                              } catch (err: any) {
                                useStore
                                  .getState()
                                  .pushStatus(`Failed to install: ${err.message}`);
                              }
                            }}
                          />
                        )}
                      </div>
                    </div>
                  </div>
                </SidePanelHeroCard>

                <UniversalGroup
                  title={t("tab_metadata", "Metadata & Telemetry")}
                  icon={t("icon_analytics", "analytics")}
                >
                  <div className="grid grid-cols-2 gap-3">
                    <StatBox
                      label={t("mason", "{Mason}")}
                      value={creatorLabel}
                      icon={t("icon_person", "person")}
                      iconColorClass="text-[var(--accent)]"
                    />
                    <StatBox
                      label={t("revision", "Revision")}
                      value={getAssetDisplayVersion(data) || "1.0.0"}
                      icon={t("icon_tag", "tag")}
                      iconColorClass="text-[var(--accent)]"
                    />
                    {assetType === "lexicon" && (
                      <>
                        <StatBox
                          label={t("language", "Language")}
                          value={data.language || t("english", "English")}
                          icon={t("icon_translate", "translate")}
                          iconColorClass="text-[var(--accent)]"
                        />
                        <StatBox
                          label={t("filter_type", "Type")}
                          value={
                            data.lexicon_type === "Theme"
                              ? t("lexicon_type_thematic", "Thematic")
                              : data.lexicon_type === "Default" || !data.lexicon_type
                                ? t("lexicon_type_standard", "Standard")
                                : data.lexicon_type
                          }
                          icon={t("icon_category", "category")}
                          iconColorClass="text-[var(--accent)]"
                        />
                      </>
                    )}
                    {assetType === "chameleon" && (
                      <>
                        <StatBox
                          label={t("filter_mode", "Mode")}
                          value={data.theme_mode || t("mode_dark", "Dark")}
                          icon={
                            String(data.theme_mode || "").toLowerCase() === "light"
                              ? t("icon_light_mode", "light_mode")
                              : t("icon_dark_mode", "dark_mode")
                          }
                          iconColorClass="text-[var(--accent)]"
                        />
                        <StatBox
                          label={t("badge_early_access", "Access Tier")}
                          value={
                            data.is_early_access
                              ? t("badge_early_access", "Early Access")
                              : data.is_paid
                                ? t("badge_paid", "Paid")
                                : t("badge_free", "Free")
                          }
                          icon={
                            data.is_early_access
                              ? t("icon_science", "science")
                              : data.is_paid
                                ? t("icon_monetization_on", "monetization_on")
                                : t("icon_public", "public")
                          }
                          iconColorClass={
                            data.is_paid
                              ? "text-[var(--warning)]"
                              : data.is_early_access
                                ? "text-[var(--accent)]"
                                : "text-[var(--success)]"
                          }
                        />
                      </>
                    )}
                    <StatBox
                      label={t("sort_downloads", "Downloads")}
                      value={data.downloads?.toLocaleString() || "0"}
                      icon={t("icon_download", "download")}
                      iconColorClass="text-[var(--accent)]"
                    />
                    <StatBox
                      label={t("created_date", "Published")}
                      value={
                        data.created_at
                          ? new Date(data.created_at).toLocaleDateString(undefined, {
                              month: "short",
                              day: "numeric",
                              year: "numeric",
                            })
                          : "—"
                      }
                      icon={t("icon_calendar_today", "calendar_today")}
                      iconColorClass="text-[var(--accent)]"
                    />
                  </div>
                </UniversalGroup>

            {assetType === "chameleon" && data.json_data && (
              <div className="rounded-2xl overflow-hidden border border-[color-mix(in_srgb,var(--text)_12%,transparent)] shadow-xl">
                <DynamicThemePreviewBanner
                  data={{
                    ...data,
                    ...(typeof data.json_data === "string"
                      ? JSON.parse(data.json_data)
                      : data.json_data),
                    name: data.name,
                    previewImage: data.image_url || data.json_data?.previewImage,
                  }}
                  heightClass="h-44"
                  insetTopClass="top-3"
                  expanded
                />
              </div>
            )}

            {assetType === "lexicon" && (
              <>
                <div className="rounded-2xl overflow-hidden border border-[color-mix(in_srgb,var(--text)_12%,transparent)] shadow-xl">
                  <DynamicLexiconPreviewBanner data={data} heightClass="h-40" />
                </div>
                {(() => {
                  const parsedLex =
                    typeof data.json_data === "string"
                      ? (() => {
                          try {
                            return JSON.parse(data.json_data);
                          } catch {
                            return {};
                          }
                        })()
                      : data.json_data || {};
                  const sampleTerms = [
                    { token: "{Mod} / {Mods}", val: `${parsedLex.term_mod || "Mod"} / ${parsedLex.term_mods || "Mods"}` },
                    { token: "{Vault}", val: parsedLex.term_vault || "Library" },
                    { token: "{Blueprint}", val: parsedLex.term_blueprint || "Play Set" },
                    { token: "{Mason}", val: parsedLex.term_mason || "Creator" },
                    { token: "{Citizen}", val: parsedLex.term_citizen || "Player" },
                    { token: "{Backups}", val: parsedLex.term_backups || "Backups" },
                    { token: "{Lab}", val: parsedLex.term_lab || "Sandbox" },
                    { token: "{Settings}", val: parsedLex.term_settings || "Settings" },
                  ];
                  return (
                    <UniversalGroup
                      title={t("lexicon_live_preview_title", "Live {Lexicon} Terminology & UI Sample")}
                      icon={t("icon_visibility", "visibility")}
                    >
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {sampleTerms.map((item) => (
                          <div
                            key={item.token}
                            className="px-3 py-2 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col gap-0.5 min-w-0"
                          >
                            <span className="text-[8px] font-mono font-black text-[var(--accent)] truncate">
                              {item.token}
                            </span>
                            <span className="text-[11px] font-black text-[var(--text)] truncate">
                              {String(item.val)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </UniversalGroup>
                  );
                })()}
              </>
            )}

            {assetType === "blueprint" && (
              <div className="rounded-2xl overflow-hidden border border-[color-mix(in_srgb,var(--text)_12%,transparent)] shadow-xl">
                <DynamicBlueprintPreviewBanner data={data} heightClass="h-40" />
              </div>
            )}

            {assetType === "workbench_template" && (
              <div className="rounded-2xl overflow-hidden border border-[color-mix(in_srgb,var(--text)_12%,transparent)] shadow-xl">
                <DynamicTemplatePreviewBanner data={data} heightClass="h-40" />
              </div>
            )}

            {assetType === "creation_kit" && (
              <div className="rounded-2xl overflow-hidden border border-[color-mix(in_srgb,var(--text)_12%,transparent)] shadow-xl">
                <DynamicCreationKitPreviewBanner data={data} heightClass="h-40" />
              </div>
            )}

            <UniversalGroup
              title={t("upload_desc", "Description")}
              icon={t("icon_description", "description")}
            >
              <div className="text-sm text-[var(--text)] leading-relaxed font-medium px-1 py-0.5">
                {data.description
                  ? stripMarkdown(data.description)
                  : t("no_desc_sub", "No specific local description provided for this sub-{mod}.")}
              </div>
            </UniversalGroup>

            {assetType === "workbench_template" &&
              data.json_data &&
              (() => {
                const parsedRaw =
                  typeof data.json_data === "string"
                    ? JSON.parse(data.json_data)
                    : data.json_data;
                const parsed = Array.isArray(parsedRaw) ? parsedRaw[0] : parsedRaw;
                return (
                  <UniversalGroup
                    title={t("auto_template_architecture", "Template Architecture")}
                    icon={t("icon_architecture", "architecture")}
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {parsed.template_id && (
                        <StatBox
                          label={t("auto_template_id", "Template ID")}
                          value={parsed.template_id}
                          icon={t("icon_tag", "tag")}
                          iconColorClass="text-[var(--accent)]"
                        />
                      )}
                      {parsed.target_file && (
                        <StatBox
                          label={t("upload_target_file", "Target File")}
                          value={parsed.target_file}
                          icon={t("icon_description", "description")}
                          iconColorClass="text-[var(--accent)]"
                        />
                      )}
                      {parsed.schema_version && (
                        <StatBox
                          label={t("auto_schema", "Schema")}
                          value={`${t("auto_v", "v")}${parsed.schema_version}`}
                          icon={t("icon_schema", "schema")}
                          iconColorClass="text-[var(--accent)]"
                        />
                      )}
                      {parsed.template_version && (
                        <StatBox
                          label={t("label_version", "Version")}
                          value={parsed.template_version}
                          icon={t("icon_new_releases", "new_releases")}
                          iconColorClass="text-[var(--accent)]"
                        />
                      )}
                      {parsed.mod_author && (
                        <StatBox
                          label={t("auto_mod_author", "{Mod} Author")}
                          value={parsed.mod_author}
                          icon={t("icon_person", "person")}
                          iconColorClass="text-[var(--accent)]"
                        />
                      )}
                      {parsed.parser_type && (
                        <StatBox
                          label={t("auto_parser", "Parser")}
                          value={parsed.parser_type}
                          icon={t("icon_code", "code")}
                          iconColorClass="text-[var(--accent)]"
                        />
                      )}
                      {parsed.supported_mod_versions &&
                        Array.isArray(parsed.supported_mod_versions) &&
                        parsed.supported_mod_versions.length > 0 && (
                          <StatBox
                            label={t("auto_supported_versions", "Supported Versions")}
                            value={parsed.supported_mod_versions.join(", ")}
                            icon={t("icon_verified", "verified")}
                            iconColorClass="text-[var(--success)]"
                            className="sm:col-span-2"
                          />
                        )}
                    </div>
                  </UniversalGroup>
                );
              })()}

            {assetType === "workbench_template" &&
              data.json_data &&
              (() => {
                let parsedRaw = data.json_data;
                if (typeof parsedRaw === "string") {
                  try {
                    parsedRaw = JSON.parse(parsedRaw);
                  } catch {
                    return null;
                  }
                }
                const parsed = Array.isArray(parsedRaw) ? parsedRaw[0] : parsedRaw;
                if (!Array.isArray(parsed?.settings) || parsed.settings.length === 0) {
                  return null;
                }
                return (
                  <UniversalGroup
                    title={t("preview_subtitle", "Template Preview")}
                    icon={t("icon_visibility", "visibility")}
                  >
                    <TemplatePreviewer templateData={parsed} compact={true} />
                  </UniversalGroup>
                );
              })()}

            {assetType === "creation_kit" &&
              data.json_data &&
              (() => {
                let parsedKit: any = data.json_data;
                if (typeof parsedKit === "string") {
                  try {
                    parsedKit = JSON.parse(parsedKit);
                  } catch {
                    return null;
                  }
                }
                const rails = parsedKit?.rails || {};
                const fields: any[] = Array.isArray(parsedKit?.fields) ? parsedKit.fields : [];
                const outputs: any[] = Array.isArray(parsedKit?.outputs) ? parsedKit.outputs : [];
                const notes: string[] = Array.isArray(parsedKit?.community_guide_notes)
                  ? parsedKit.community_guide_notes
                  : [];

                return (
                  <>
                    <UniversalGroup
                      title={t("kit_guardrails_subhead", "Asset Guardrails & Safety Rules")}
                      icon={t("icon_rule", "rule")}
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <StatBox
                          label={t("kit_rail_require_ns", "Require Creator Namespace Prefix")}
                          value={
                            rails.require_creator_namespace !== false
                              ? t("enabled", "Enabled")
                              : t("optional", "Optional")
                          }
                          icon={t("icon_fingerprint", "fingerprint")}
                          iconColorClass="text-[var(--success)]"
                        />
                        <StatBox
                          label={t("schema_rails_max_folder_depth", "Max Subfolder Depth")}
                          value={String(rails.max_subfolder_depth ?? 4)}
                          icon={t("icon_folder", "folder")}
                          iconColorClass="text-[var(--accent)]"
                        />
                        <StatBox
                          label={t("kit_pack_mode_short", "Engine Packing Mode")}
                          value={
                            rails.target_container_mode === "binary_chunk_index"
                              ? t("kit_rail_chip_binary", "Binary Package")
                              : rails.target_container_mode === "zip_container"
                                ? t("kit_rail_chip_zip", "ZIP Bundle")
                                : t("kit_rail_chip_loose", "Loose Files")
                          }
                          icon={t("icon_inventory_2", "inventory_2")}
                          iconColorClass="text-[var(--accent)]"
                        />
                        <StatBox
                          label={t("kit_author_target_ext_lbl", "Target Package Extension")}
                          value={String(rails.target_extension || ".json")}
                          icon={t("icon_extension", "extension")}
                          iconColorClass="text-[var(--accent)]"
                        />
                      </div>
                    </UniversalGroup>

                    {notes.length > 0 && (
                      <UniversalGroup
                        title={t(
                          "kit_community_notes_title",
                          "Community Guide — How This Asset Works In-Game"
                        )}
                        icon={t("icon_menu_book", "menu_book")}
                      >
                        <div className="flex flex-col gap-1.5">
                          {notes.map((n, i) => (
                            <div
                              key={i}
                              className="text-xs font-semibold text-[var(--subtext)] leading-relaxed flex items-start gap-2"
                            >
                              <span className="font-mono font-black text-[var(--accent)]">
                                0{i + 1}
                              </span>
                              <span>{n}</span>
                            </div>
                          ))}
                        </div>
                      </UniversalGroup>
                    )}

                    <UniversalGroup
                      title={`${t("kit_fields_count_lbl", "Form Fields")} (${fields.length}) • ${t(
                        "kit_outputs_badge",
                        "Files"
                      )} (${outputs.length})`}
                      icon={t("icon_dynamic_form", "dynamic_form")}
                    >
                      <div className="flex flex-col gap-2">
                        {fields.map((f, idx) => (
                          <div
                            key={`${f.id}_${idx}`}
                            className="px-3 py-2 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-center justify-between gap-2"
                          >
                            <div className="flex flex-col min-w-0">
                              <span className="text-xs font-bold text-[var(--text)] truncate">
                                {f.label || f.id}
                              </span>
                              {f.help_text && (
                                <span className="text-[11px] text-[var(--subtext)] truncate">
                                  {f.help_text}
                                </span>
                              )}
                            </div>
                            <span
                              className={`${VAULT_CHIP_CLASS} ml-auto px-2 py-0.5 text-[9px] font-mono font-bold text-[var(--accent)] shrink-0`}
                            >
                              {f.field_type}
                            </span>
                          </div>
                        ))}
                      </div>
                    </UniversalGroup>
                  </>
                );
              })()}

            {(data.changelog ||
              data.release_notes ||
              (data.json_data && (data.json_data.changelog || data.json_data.release_notes))) && (
              <UniversalGroup
                title={t("whats_new", "What's New")}
                icon={t("icon_new_releases", "new_releases")}
              >
                <div className="text-sm text-[var(--text)] leading-relaxed font-medium px-1 py-0.5">
                  {stripMarkdown(
                    data.changelog ||
                      data.release_notes ||
                      data.json_data?.changelog ||
                      data.json_data?.release_notes
                  )}
                </div>
              </UniversalGroup>
            )}
              </>
            );
          })()
        ) : null}
      </div>
    </SidePanel>
    {!onFlag && (
      <MarketReportPanel
        reportState={localReportState}
        setReportState={setLocalReportState}
        handleReportSubmit={handleInternalReportSubmit}
        backdropZ="z-[75000]"
        panelZ="z-[75001]"
      />
    )}
    </>
  );
}
