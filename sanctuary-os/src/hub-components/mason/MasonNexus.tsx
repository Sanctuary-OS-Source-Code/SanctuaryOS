import { useState, useEffect } from "react";
import { supabase } from "../../supabase";
import { useLexicon } from "../../LexiconContext";
import { useStore } from "../../store";
import {
  SidePanel,
  SidePanelHeroCard,
  UniversalGroup,
  StatBox,
  CustomDropdown,
  EmptyState,
  LoadingScreen,
  PanelHeaderGroup,
  PanelHeaderButton,
  compareVersions,
  VAULT_CHIP_CLASS,
} from "../../shared";
import pkg from "../../../package.json";
import { UniversalCard } from "../../components/universal/UniversalCard";
import { LiquidGlassAlertCard } from "../../components/BlueprintPatchReadiness";
import { openSanctuaryContextMenu, SanctuaryContextMenuItem } from "../../shared-components/ContextMenu";
import {
  DynamicThemePreviewBanner,
  DynamicLexiconPreviewBanner,
  DynamicBlueprintPreviewBanner,
  DynamicTemplatePreviewBanner,
  DynamicCreationKitPreviewBanner,
} from "../../chameleon-components/ThemeCard";
import { uploadThemeAssetsToCloud } from "../../chameleon-components/ChameleonShared";
import {
  ElevatedHubLayout,
  HubOverviewLanding,
  HubOverviewSection,
  formatOverviewTabMeta,
  SidePanelTitleInput,
} from "../../components/layouts/ElevatedHubLayout";
import type { HubOverviewQuickAction } from "../../components/layouts/ElevatedHubLayout";
import {
  NexusFlagResolutionCard,
  auditBlueprintsTier0Compliance,
  BlueprintComplianceAuditResult,
  BlueprintComplianceViolation,
} from "../../side-panels/NexusSidePanels";
import { open } from "@tauri-apps/plugin-dialog";
import { readTextFile } from "@tauri-apps/plugin-fs";

export function MasonNexus({
  masonProfile,
  isVerifiedMason = false,
}: {
  masonProfile: any;
  isVerifiedMason?: boolean;
}) {
  const { t } = useLexicon();
  const session = useStore((state) => state.session);
  const selectedVersion = useStore((state) => state.selectedVersion);
  const [assets, setAssets] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [availableLanguages, setAvailableLanguages] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeTab, setActiveTab] = useState<
    "overview" | "lexicon" | "chameleon" | "workbench_template" | "creation_kit" | "blueprint"
  >("overview");
  const [blueprints, setBlueprints] = useState<any[]>([]);
  const [flags, setFlags] = useState<any[]>([]);
  const [bpFlags, setBpFlags] = useState<any[]>([]);
  const [blueprintAuditMap, setBlueprintAuditMap] = useState<
    Map<any, BlueprintComplianceAuditResult>
  >(() => new Map());
  const [latestGameVersion, setLatestGameVersion] = useState<string>("");

  const invalidateNexusCache = () => {
    if (typeof window !== "undefined" && (window as any).__sanctuaryCache?.nexus) {
      (window as any).__sanctuaryCache.nexus.lastHomeFetch = 0;
      (window as any).__sanctuaryCache.nexus.lastAssetFetch = 0;
      (window as any).__sanctuaryCache.nexus.recentFeed = [];
    }
  };

  const [uploadState, setUploadState] = useState({
    isOpen: false,
    editId: null as string | null,
    assetType: "lexicon",
    isHidden: false,
    fileContent: null as any,
    fileName: "",
    name: "",
    version: "1.0.0",
    description: "",
    releaseNotes: "",
    language: "English",
    newLanguage: "",
    lexiconType: "Theme",
    themeMode: "Dark",
  });

  useEffect(() => {
    fetchAssets();
  }, [masonProfile]);

  const fetchAssets = async () => {
    setLoading(true);
    const { escapePostgrestFilterValue } = await import("../../utils/postgrestUtils");
    const safeMasonId = escapePostgrestFilterValue(masonProfile.id);
    const safeMasonName = escapePostgrestFilterValue(masonProfile.name);
    const authorOrClauses = [`author_id.eq.${safeMasonId}`];
    if (safeMasonName) {
      authorOrClauses.push(`author.ilike."${safeMasonName}"`);
    }
    const [
      { data: assetsData },
      { data: bpData },
      { data: flagsData },
      { data: bpFlagsData },
      { data: gvData },
    ] = await Promise.all([
      supabase
        .from("nexus_assets")
        .select("*")
        .or(authorOrClauses.join(","))
        .order("created_at", { ascending: false }),
      supabase
        .from("blueprints")
        .select("*")
        .eq("mason_id", masonProfile.id)
        .order("created_at", { ascending: false }),
      supabase.from("nexus_reports").select("*").order("created_at", { ascending: false }),
      supabase.from("blueprint_reports").select("*").order("created_at", { ascending: false }),
      supabase
        .from("game_versions")
        .select("version, release_date")
        .order("release_date", { ascending: false, nullsFirst: false })
        .order("version", { ascending: false }),
    ]);

    if (assetsData) {
      setAssets(assetsData);
      const dbLangs = assetsData?.map((d) => d.language).filter(Boolean) || [];
      const commonLangs = [
        "English",
        "Spanish",
        "French",
        "German",
        "Italian",
        "Portuguese",
        "Russian",
        "Japanese",
        "Korean",
        "Chinese",
      ];
      setAvailableLanguages(Array.from(new Set([...commonLangs, ...dbLangs])) as string[]);
    }
    if (bpData) setBlueprints(bpData);
    if (flagsData) {
      const myAssetIds = assetsData?.map((a) => a.id) || [];
      setFlags(
        flagsData.filter(
          (f: any) =>
            myAssetIds.includes(f.asset_id) &&
            f.status !== "resolved" &&
            f.status !== "dismissed" &&
            f.status !== "creator_resolved"
        )
      );
    }
    const myBpIds = bpData?.map((b) => b.id) || [];
    const activeBpFlags = (bpFlagsData || []).filter(
      (f: any) =>
        myBpIds.includes(f.blueprint_id) &&
        f.status !== "resolved" &&
        f.status !== "dismissed" &&
        f.status !== "creator_resolved"
    );
    setBpFlags(activeBpFlags);

    if (bpData && bpData.length > 0) {
      const existingPendingBpIds = new Set(activeBpFlags.map((f: any) => f.blueprint_id));
      const auditMap = await auditBlueprintsTier0Compliance(supabase, bpData, {
        autoFlagInDb: true,
        existingPendingReportBpIds: existingPendingBpIds,
      });
      setBlueprintAuditMap(auditMap);

      let newlyFlagged = false;
      auditMap.forEach((res, bpId) => {
        if (!res.isCompliant && !existingPendingBpIds.has(bpId)) {
          newlyFlagged = true;
        }
      });

      if (newlyFlagged) {
        const { data: refreshedBpFlags } = await supabase
          .from("blueprint_reports")
          .select("*")
          .order("created_at", { ascending: false });
        if (refreshedBpFlags) {
          setBpFlags(
            refreshedBpFlags.filter(
              (f: any) =>
                myBpIds.includes(f.blueprint_id) &&
                f.status !== "resolved" &&
                f.status !== "dismissed" &&
                f.status !== "creator_resolved"
            )
          );
        }
      }
    }
    if (gvData && gvData.length > 0) {
      let highestVer = "";
      for (const row of gvData) {
        const v = String(row.version || "").trim();
        if (!v || v.toUpperCase() === "ALL" || v.toUpperCase() === "ANY") continue;
        if (!highestVer || compareVersions(v.replace(/^v/i, ""), highestVer.replace(/^v/i, "")) > 0) {
          highestVer = v;
        }
      }
      setLatestGameVersion(highestVer);
    }
    setLoading(false);
  };

  const handlePickUploadFile = async () => {
    try {
      const selected = await open({
        filters: [{ name: "JSON", extensions: ["json"] }],
        multiple: false,
      });
      if (!selected || typeof selected !== "string") return;
      const content = await readTextFile(selected);
      const parsed = JSON.parse(content);
      const fileName = selected.split(/[/\\]/).pop() || "asset.json";
      setUploadState((s) => ({
        ...s,
        fileContent: parsed,
        fileName,
        name:
          s.name ||
          parsed._meta_name ||
          parsed.title ||
          parsed.name ||
          fileName.replace(/(\.sanctuary\.kit)?\.json$/i, ""),
        version:
          parsed.version ||
          parsed._meta_version ||
          parsed.template_version ||
          s.version ||
          "1.0.0",
        description: s.description || parsed._meta_desc || parsed.description || "",
      }));
    } catch (err: any) {
      useStore
        .getState()
        .pushStatus(`${t("alert_error", "Error:")} ${err?.message || "Invalid JSON"}`, "error");
    }
  };

  const handleEditAsset = (asset: any, isBp: boolean = false) => {
    if (!isBp && !isVerifiedMason) {
      useStore
        .getState()
        .pushStatus(
          t(
            "nexus_upload_verified_mason_only",
            "Publishing Templates, {Lexicons}, and {Chameleons} to {Nexus} requires a Verified {Mason} studio. Local JSON export remains unrestricted."
          ),
          "warning"
        );
      return;
    }
    let parsedContent = null;
    if (!isBp && asset.json_data) {
      parsedContent =
        typeof asset.json_data === "string" ? JSON.parse(asset.json_data) : asset.json_data;
    }
    let v = asset.version || "1.0.0";
    if (!isBp && asset.asset_type === "workbench_template") {
      if (parsedContent?.template_version) v = parsedContent.template_version;
      else if (parsedContent?.version) v = parsedContent.version;
    }
    setUploadState({
      isOpen: true,
      editId: asset.id,
      assetType: isBp ? "blueprint" : asset.asset_type,
      isHidden: asset.is_public === false,
      fileContent: parsedContent,
      fileName: isBp ? asset.name : `${asset.name}.json`,
      name: asset.name,
      version: v,
      description: asset.description || "",
      releaseNotes: asset.release_notes || "",
      language:
        asset.language || (availableLanguages.length > 0 ? availableLanguages[0] : "English"),
      newLanguage: "",
      lexiconType: asset.lexicon_type || "Theme",
      themeMode: asset.theme_mode || "Dark",
    });
  };

  const submitUpload = async () => {
    try {
      if (uploadState.assetType === "blueprint") {
        const audit = uploadState.editId ? blueprintAuditMap.get(uploadState.editId) : undefined;
        const bpPayload: any = {
          name: uploadState.name,
          compliance_tier: 0,
          is_market_listed: true,
          is_public: true,
          ...(audit ? { artifacts: audit.compliantArtifacts } : {}),
        };
        if (uploadState.editId) {
          const { error } = await supabase
            .from("blueprints")
            .update(bpPayload)
            .eq("id", uploadState.editId);
          if (error) throw error;
          await supabase
            .from("blueprint_reports")
            .update({ status: "resolved" })
            .eq("blueprint_id", uploadState.editId);
          await supabase
            .from("nexus_reports")
            .update({ status: "dismissed" })
            .eq("asset_id", uploadState.editId);
          setBpFlags((prev) => prev.filter((f) => f.blueprint_id !== uploadState.editId));
          setFlags((prev) => prev.filter((f) => f.asset_id !== uploadState.editId));
          useStore
            .getState()
            .pushStatus(
              t(
                "status_blueprint_compliant_reuploaded",
                "{Blueprint} sanitized, re-uploaded, and {Nexus} flag resolved!"
              ),
              "success"
            );
        }
        setUploadState((s) => ({ ...s, isOpen: false }));
        invalidateNexusCache();
        fetchAssets();
        return;
      }

      if (!isVerifiedMason) {
        useStore
          .getState()
          .pushStatus(
            t(
              "nexus_upload_verified_mason_only",
              "Publishing Templates, {Lexicons}, and {Chameleons} to {Nexus} requires a Verified {Mason} studio. Local JSON export remains unrestricted."
            ),
            "warning"
          );
        return;
      }

      const finalLanguage =
        uploadState.language === "add_new" ? uploadState.newLanguage : uploadState.language;
      const finalContent = {
        ...uploadState.fileContent,
        os_version: pkg.version || "0.5.8",
      };
      if (uploadState.assetType === "workbench_template") {
        if (finalContent.template_version !== undefined)
          finalContent.template_version = uploadState.version;
        else finalContent.version = uploadState.version;
      } else if (uploadState.assetType === "creation_kit") {
        finalContent.title = uploadState.name || finalContent.title;
        finalContent.description = uploadState.description || finalContent.description;
        finalContent.version = uploadState.version;
      } else {
        finalContent.version = uploadState.version;
        finalContent._meta_version = uploadState.version;
      }
      let syncedContent = finalContent;
      if (uploadState.assetType === "chameleon") {
        const { themeData } = await uploadThemeAssetsToCloud(finalContent, supabase, { t });
        syncedContent = themeData;
      }

      const payload = {
        name: uploadState.name,
        version: uploadState.version,
        description: uploadState.description,
        release_notes: uploadState.releaseNotes,
        json_data: syncedContent,
        asset_type: uploadState.assetType,
        is_public: true,
        language: uploadState.assetType === "lexicon" ? finalLanguage : null,
        lexicon_type: uploadState.assetType === "lexicon" ? uploadState.lexiconType : null,
        theme_mode: uploadState.assetType === "chameleon" ? uploadState.themeMode : null,
      };

      if (uploadState.editId) {
        const { error } = await supabase
          .from("nexus_assets")
          .update(payload)
          .eq("id", uploadState.editId);
        if (error) throw error;
        await supabase
          .from("nexus_reports")
          .update({ status: "dismissed" })
          .eq("asset_id", uploadState.editId);
        setFlags((prev) => prev.filter((f) => f.asset_id !== uploadState.editId));
        useStore
          .getState()
          .pushStatus(
            t("flag_res_toast_success", "Updated and resubmitted! Active flag cleared."),
            "success"
          );
        setUploadState((s) => ({ ...s, isOpen: false }));
        invalidateNexusCache();
        fetchAssets();
      } else {
        const { error } = await supabase.from("nexus_assets").insert([
          {
            ...payload,
            author: masonProfile.name,
            author_id: session?.user?.id || masonProfile.id,
            downloads: 0,
          },
        ]);
        if (error) throw error;
        useStore
          .getState()
          .pushStatus(t("upload_success", "Published successfully."), "success");
        setUploadState((s) => ({ ...s, isOpen: false }));
        invalidateNexusCache();
        fetchAssets();
      }
    } catch (err: any) {
      console.error("SUPABASE ERROR:", err);
      useStore
        .getState()
        .pushStatus(
          `${t("alert_error", "Error:")} ${err.message} ${err.details ? `(${err.details})` : ""}`,
          "error"
        );
    }
  };

  if (loading) return <LoadingScreen title={t("market_fetching", "Fetching Nexus Assets...")} />;

  const getTabAssets = (tabId: string) => {
    if (tabId === "overview") return [...assets, ...blueprints];
    if (tabId === "blueprint") return blueprints;
    return assets.filter((a) => a.asset_type === tabId);
  };

  const getFilteredAssets = (tabAssets: any[]) => {
    return tabAssets.filter((a) => {
      const matchSearch =
        a.name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (a.description || "").toLowerCase().includes(searchQuery.toLowerCase());
      return matchSearch;
    });
  };

  const isAssetFlagged = (asset: any, isBp: boolean = false) => {
    if (!asset) return false;
    if (isBp) {
      const audit = blueprintAuditMap.get(asset.id);
      return (
        bpFlags.some((f) => f.blueprint_id === asset.id) ||
        flags.some((f) => f.asset_id === asset.id) ||
        (typeof asset.compliance_tier === "number" && asset.compliance_tier > 0) ||
        Boolean(audit && !audit.isCompliant)
      );
    }
    return flags.some((f) => f.asset_id === asset.id);
  };

  const isAssetOutdated = (asset: any, isBp: boolean = false) => {
    if (!asset) return false;
    let parsedJson: any = null;
    if (asset.json_data) {
      try {
        const raw =
          typeof asset.json_data === "string" ? JSON.parse(asset.json_data) : asset.json_data;
        parsedJson = Array.isArray(raw) ? raw[0] : raw;
      } catch {}
    }

    const effectiveLatestGameVer =
      latestGameVersion ||
      (selectedVersion && selectedVersion !== "All" && selectedVersion !== "ANY"
        ? selectedVersion
        : "");
    const targetGameVer =
      asset.game_version || parsedJson?.game_version || parsedJson?.target_game_version;
    if (
      effectiveLatestGameVer &&
      targetGameVer &&
      String(targetGameVer).toUpperCase() !== "ALL" &&
      String(targetGameVer).toUpperCase() !== "ANY"
    ) {
      const cleanLatest = String(effectiveLatestGameVer).replace(/^v/i, "").trim();
      const cleanTarget = String(targetGameVer).replace(/^v/i, "").trim();
      if (cleanLatest && cleanTarget && compareVersions(cleanLatest, cleanTarget) > 0) {
        return true;
      }
    }

    const currentOsVer = String(pkg.version || "0.5.8").replace(/^v/i, "").trim();
    const targetOsVer =
      asset.os_version ||
      parsedJson?.os_version ||
      parsedJson?._meta_os_version ||
      parsedJson?.target_os_version ||
      parsedJson?.min_os_version;
    if (targetOsVer && currentOsVer) {
      const cleanTargetOs = String(targetOsVer).replace(/^v/i, "").trim();
      if (cleanTargetOs && compareVersions(currentOsVer, cleanTargetOs) > 0) {
        return true;
      }
    }

    if (
      !isBp &&
      asset.asset_type === "workbench_template" &&
      parsedJson?.schema_version &&
      compareVersions("1.0", String(parsedJson.schema_version).replace(/^v/i, "").trim()) > 0
    ) {
      return true;
    }

    return false;
  };

  const nexusAttentionItems = [
    ...assets
      .filter((a) => isAssetFlagged(a, false) || isAssetOutdated(a, false) || a.is_public === false)
      .map((a) => ({
        item: a,
        isBp: false,
        flagged: isAssetFlagged(a, false),
        outdated: isAssetOutdated(a, false),
      })),
    ...blueprints
      .filter(
        (b) =>
          isAssetFlagged(b, true) ||
          isAssetOutdated(b, true) ||
          b.is_public === false ||
          b.is_market_listed === false
      )
      .map((b) => ({
        item: b,
        isBp: true,
        flagged: isAssetFlagged(b, true),
        outdated: isAssetOutdated(b, true),
      })),
  ].sort((a, b) => Number(b.flagged) - Number(a.flagged) || Number(b.outdated) - Number(a.outdated));

  const hasNexusDangerIssues = nexusAttentionItems.some((entry) => entry.flagged);

  const tabs = [
    {
      id: "overview",
      label: t("overview", "Overview"),
      ...formatOverviewTabMeta({
        issueCount: nexusAttentionItems.length,
        fallbackNumber: assets.length + blueprints.length,
        hasDanger: hasNexusDangerIssues,
        t,
      }),
    },
    {
      id: "lexicon",
      label: t("tab_lexicons", "{Lexicons}"),
      icon: t("icon_translate", "translate"),
      number: getFilteredAssets(getTabAssets("lexicon")).length,
    },
    {
      id: "chameleon",
      label: t("tab_chameleons", "{Chameleons}"),
      icon: t("icon_palette", "palette"),
      number: getFilteredAssets(getTabAssets("chameleon")).length,
    },
    {
      id: "workbench_template",
      label: t("tab_config_templates", "Config Templates"),
      icon: t("icon_tune", "tune"),
      number: getFilteredAssets(getTabAssets("workbench_template")).length,
    },
    {
      id: "creation_kit",
      label: t("tab_creation_kits", "Creation Kits"),
      icon: t("icon_architecture", "architecture"),
      number: getFilteredAssets(getTabAssets("creation_kit")).length,
    },
    {
      id: "blueprint",
      label: t("tab_blueprints", "{Blueprints}"),
      icon: t("icon_account_tree", "account_tree"),
      number: getFilteredAssets(getTabAssets("blueprint")).length,
    },
  ];

  const currentTabAssets = getTabAssets(activeTab);
  const filteredAssets = getFilteredAssets(currentTabAssets);

  const renderAssetCard = (asset: any, isBp: boolean = false) => {
    const isHidden = asset.is_public === false;
    const displayAssetType = isBp ? "blueprint" : asset.asset_type;
    const isFlagged = isAssetFlagged(asset, isBp);
    const isOutdated = isAssetOutdated(asset, isBp);
    const assetFlags = isBp
      ? [
          ...bpFlags.filter((f) => f.blueprint_id === asset.id),
          ...flags.filter((f) => f.asset_id === asset.id),
        ]
      : flags.filter((f) => f.asset_id === asset.id);
    const bpAudit = isBp ? blueprintAuditMap.get(asset.id) : undefined;
    const rawFlagReason =
      assetFlags[0]?.reason ||
      assetFlags[0]?.details ||
      assetFlags[0]?.description ||
      "";
    const flagReason = (() => {
      if (isBp && bpAudit && !bpAudit.isCompliant && bpAudit.violations.length > 0) {
        return t(
          "flag_res_bp_card_summary",
          "{0} non-Tier-0 or unverified {mods} flagged."
        ).replace("{0}", String(bpAudit.violations.length));
      }
      if (isBp && /^Nexus Compliance Audit:/i.test(rawFlagReason)) {
        const countMatch = rawFlagReason.match(/contains\s+(\d+)\s+/i);
        if (countMatch?.[1]) {
          return t(
            "flag_res_bp_card_summary",
            "{0} non-Tier-0 or unverified {mods} flagged."
          ).replace("{0}", countMatch[1]);
        }
        return t("flag_res_bp_compliance", "Flagged by compliance review for {Blueprint} verification.");
      }
      if (rawFlagReason) return String(rawFlagReason).replace(/\s+\?\s+/g, " — ");
      if (isBp && typeof asset.compliance_tier === "number" && asset.compliance_tier > 0) {
        return t("flag_res_bp_compliance", "Flagged by compliance review for {Blueprint} verification.");
      }
      return "";
    })();

    const statusIcon = isFlagged
      ? t("icon_flag", "flag")
      : isOutdated
        ? t("icon_update", "update")
        : isHidden
          ? t("icon_visibility_off", "visibility_off")
          : t("icon_verified", "verified");
    const statusIconColor = isFlagged
      ? "text-[var(--danger)]"
      : isOutdated || isHidden
        ? "text-[var(--warning)]"
        : "text-[var(--success)]";
    const statusLabel = isFlagged
      ? t("flagged", "Flagged")
      : isOutdated
        ? t("status_outdated", "Outdated")
        : isHidden
          ? t("reply_hidden", "Hidden")
          : t("status_active", "Published");

    const typeIcon =
      displayAssetType === "chameleon"
        ? t("icon_palette", "palette")
        : displayAssetType === "workbench_template"
          ? t("icon_tune", "tune")
          : displayAssetType === "creation_kit"
            ? t("icon_architecture", "architecture")
            : displayAssetType === "blueprint"
              ? t("icon_account_tree", "account_tree")
              : t("icon_translate", "translate");

    const typeLabel =
      displayAssetType === "chameleon"
        ? t("chameleon", "Theme")
        : displayAssetType === "workbench_template"
          ? t("tab_config_templates", "Config Templates")
          : displayAssetType === "creation_kit"
            ? t("kit_community_badge", "Creation Kit")
            : displayAssetType === "blueprint"
              ? t("blueprint", "{Blueprint}")
              : t("lex_lexicon", "Lexicon");

    const authorName =
      asset.author || masonProfile?.name || t("unknown_mason", "Unknown {Mason}");

    const previewBanner =
      displayAssetType === "chameleon" ? (
        <DynamicThemePreviewBanner
          data={{
            ...asset,
            ...(typeof asset.json_data === "object" ? asset.json_data : {}),
            name: asset.name,
            previewImage: asset.image_url || asset.json_data?.previewImage,
          }}
          heightClass="h-full"
        />
      ) : displayAssetType === "workbench_template" ? (
        <DynamicTemplatePreviewBanner data={asset} heightClass="h-full" />
      ) : displayAssetType === "creation_kit" ? (
        <DynamicCreationKitPreviewBanner data={asset} heightClass="h-full" />
      ) : displayAssetType === "blueprint" ? (
        <DynamicBlueprintPreviewBanner data={asset} heightClass="h-full" />
      ) : (
        <DynamicLexiconPreviewBanner data={asset} heightClass="h-full" />
      );

    return (
      <UniversalCard
        key={asset.id}
        onClick={() => handleEditAsset(asset, isBp)}
        onContextMenu={(e) => {
          const menuItems: SanctuaryContextMenuItem[] = [
            {
              label: isFlagged
                ? t("flag_res_card_action", "Resolve & Resubmit")
                : t("edit", "Edit"),
              icon: t("icon_edit", "edit"),
              onClick: () => handleEditAsset(asset, isBp),
            },
            {
              label: t("copy", "Copy"),
              icon: t("icon_content_copy", "content_copy"),
              dividerBefore: true,
              onClick: () => navigator.clipboard?.writeText(String(asset.name || "")),
            },
          ];
          if (asset.code) {
            menuItems.push({
              label: `${t("copy", "Copy")} ${t("share_code", "Share Code")}`,
              icon: t("icon_tag", "tag"),
              onClick: () => navigator.clipboard?.writeText(String(asset.code)),
            });
          }
          openSanctuaryContextMenu(e, menuItems);
        }}
        layout="vertical"
        title={asset.name || (t("market_untitled", "Untitled") as string)}
        subtitle={`${t("by_prefix", "By")} ${authorName}`}
        icon={typeIcon}
        customIcon={previewBanner}
        imageOverlay={
          <div className="absolute top-3 left-3 flex flex-wrap gap-1.5 max-w-[75%] z-30 pointer-events-none">
            <div className={VAULT_CHIP_CLASS}>
              <span className={`material-symbols-outlined !text-[12px] ${statusIconColor}`}>
                {statusIcon}
              </span>
              <span>{statusLabel}</span>
            </div>
          </div>
        }
        badges={
          <>
            {(isFlagged || isOutdated) && isHidden && (
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--warning)]">
                  {t("icon_visibility_off", "visibility_off")}
                </span>
                <span>{t("reply_hidden", "Hidden")}</span>
              </div>
            )}
            {isFlagged && isOutdated && (
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--warning)]">
                  {t("icon_update", "update")}
                </span>
                <span>{t("status_outdated", "Outdated")}</span>
              </div>
            )}
            <div className={VAULT_CHIP_CLASS}>
              <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                {typeIcon}
              </span>
              <span>{typeLabel}</span>
            </div>
            {asset.version && (
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--subtext)]">
                  {t("icon_history", "history")}
                </span>
                <span>{`${t("auto_v", "v")}${String(asset.version).replace(/^v/i, "")}`}</span>
              </div>
            )}
            {(asset.language || asset.theme_mode) && (
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--subtext)]">
                  {asset.theme_mode
                    ? t("icon_contrast", "contrast")
                    : t("icon_language", "language")}
                </span>
                <span>{asset.theme_mode || asset.language}</span>
              </div>
            )}
          </>
        }
        footer={
          <div className="flex items-center justify-between w-full text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
            <span className="flex items-center gap-1.5 opacity-75">
              <span className="material-symbols-outlined !text-[13px] text-[var(--subtext)]">
                {t("icon_download", "download")}
              </span>
              <span>{asset.downloads || 0}</span>
            </span>
            <span className="text-[10px] font-black text-[var(--text)] opacity-85 group-hover:opacity-100 group-hover:text-[var(--accent)] uppercase tracking-widest transition-all flex items-center gap-1 shrink-0">
              {isFlagged
                ? t("flag_res_card_action", "Resolve & Resubmit")
                : t("edit", "Edit")}{" "}
              <span className="text-base leading-none">&rarr;</span>
            </span>
          </div>
        }
      >
        <div className="flex flex-col gap-2">
          {!isFlagged && (
            <p className="text-xs text-[var(--subtext)] opacity-80 leading-relaxed line-clamp-2">
              {!isBp
                ? asset.description || t("no_desc", "No description provided.")
                : t("blueprint", "{Blueprint}")}
            </p>
          )}
          {isFlagged && (
            <div className="rounded-xl px-3 py-2 glass-surface border border-[color-mix(in_srgb,var(--danger)_26%,transparent)] flex items-center gap-2.5">
              <div className="w-6 h-6 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--danger)_30%,transparent)] flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined !text-[13px] text-[var(--danger)]">
                  {t("icon_flag", "flag")}
                </span>
              </div>
              <span className="text-[11px] font-semibold text-[var(--text)] opacity-90 leading-snug line-clamp-2">
                {flagReason ||
                  t("flag_res_card_flagged_desc", "Click to view report reason & resolve.")}
              </span>
            </div>
          )}
        </div>
      </UniversalCard>
    );
  };

  const openNewUpload = (assetType: string) => {
    setUploadState({
      isOpen: true,
      editId: null,
      assetType,
      isHidden: false,
      name: "",
      version: "1.0.0",
      description: "",
      releaseNotes: "",
      fileContent: null,
      fileName: "",
      language: availableLanguages.length > 0 ? availableLanguages[0] : "English",
      newLanguage: "",
      lexiconType: "Theme",
      themeMode: "Dark",
    });
  };

  const getUploadLeadTitle = (assetType: string) => {
    if (assetType === "lexicon") return t("upload_lexicon_title", "Upload {Lexicon}");
    if (assetType === "workbench_template") return t("upload_template_title", "Upload Config Template");
    if (assetType === "creation_kit") return t("upload_kit_title", "Upload Creation Kit");
    return t("upload_chameleon_title", "Upload {Chameleon}");
  };

  const renderUploadLeadCard = (assetType: string, isOverview = false) => {
    const title = isOverview
      ? t("nexus_upload_lead_title", "Upload to {Nexus}")
      : getUploadLeadTitle(assetType);
    return (
      <LiquidGlassAlertCard
        isAlertCard={true}
        tintedBorder={true}
        icon={t("icon_cloud_upload", "cloud_upload")}
        accentVar="var(--warning)"
        iconColorClass="text-[var(--warning)]"
        badgeIcon={t("icon_hub", "hub")}
        badgeLabel={t("tab_nexus", "{Nexus}")}
        overline={t("tab_nexus", "{Nexus}")}
        title={title}
        description={t(
          "nexus_upload_lead_desc",
          "Publish a new asset package to {Nexus} for {Citizens}."
        )}
        actionLabel={t("new", "New")}
        actionIcon={t("icon_add", "add")}
        actionVariant="glass"
        onAction={() => openNewUpload(assetType)}
        onClick={() => openNewUpload(assetType)}
      />
    );
  };

  const renderLanding = () => {
    const recentAssets = [...assets]
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .slice(0, isVerifiedMason ? 2 : 3);
    const recentBlueprints = [...blueprints]
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .slice(0, 3);

    const lexiconCount = getTabAssets("lexicon").length;
    const chameleonCount = getTabAssets("chameleon").length;
    const templateCount = getTabAssets("workbench_template").length;
    const creationKitCount = getTabAssets("creation_kit").length;

    const quickActions: HubOverviewQuickAction[] = [
      ...(isVerifiedMason
        ? [
            {
              id: "qa-upload-nexus",
              icon: t("icon_cloud_upload", "cloud_upload"),
              title: t("nexus_upload_lead_title", "Upload to {Nexus}"),
              subtitle: t(
                "mason_qa_upload_asset_sub",
                "Publish {Chameleon}, {Lexicon}, or Template"
              ),
              onClick: () => openNewUpload("chameleon"),
              iconColorClass: "text-[var(--accent)]",
            },
          ]
        : []),
      {
        id: "qa-nexus-blueprints",
        icon: t("icon_account_tree", "account_tree"),
        title: t("tab_blueprints", "{Blueprints}"),
        subtitle: `${blueprints.length} ${t("tab_blueprints", "{Blueprints}")}`,
        onClick: () => setActiveTab("blueprint"),
      },
      {
        id: "qa-nexus-lexicons",
        icon: t("icon_translate", "translate"),
        title: t("tab_lexicons", "{Lexicons}"),
        subtitle: `${lexiconCount} ${t("tab_lexicons", "{Lexicons}")}`,
        onClick: () => setActiveTab("lexicon"),
      },
      {
        id: "qa-nexus-chameleons",
        icon: t("icon_palette", "palette"),
        title: t("tab_chameleons", "{Chameleons}"),
        subtitle: `${chameleonCount} ${t("tab_chameleons", "{Chameleons}")}`,
        onClick: () => setActiveTab("chameleon"),
      },
      {
        id: "qa-nexus-templates",
        icon: t("icon_tune", "tune"),
        title: t("tab_config_templates", "Config Templates"),
        subtitle: `${templateCount} ${t("tab_config_templates", "Config Templates")}`,
        onClick: () => setActiveTab("workbench_template"),
      },
      {
        id: "qa-nexus-creation-kits",
        icon: t("icon_architecture", "architecture"),
        title: t("tab_creation_kits", "Creation Kits"),
        subtitle: `${creationKitCount} ${t("tab_creation_kits", "Creation Kits")}`,
        onClick: () => setActiveTab("creation_kit"),
      },
    ];

    return (
      <HubOverviewLanding
        needsAttention={nexusAttentionItems
          .slice(0, 3)
          .map(({ item, isBp }) => renderAssetCard(item, isBp))}
        needsAttentionSubtitle={t(
          "mason_nexus_attention_sub",
          "Flagged, outdated, or hidden {Nexus} listings awaiting review"
        )}
        needsAttentionSeverity={hasNexusDangerIssues ? "danger" : "warning"}
        quickActions={quickActions}
      >
        <HubOverviewSection
          icon={t("icon_storefront", "storefront")}
          iconColorClass="text-[var(--accent)]"
          title={t("mason_nexus_packages_title", "Published Packages")}
          subtitle={t(
            "mason_nexus_packages_sub",
            "Manage your {Chameleons}, {Lexicons}, and Workbench Templates on {Nexus}"
          )}
          onJump={() => setActiveTab("chameleon")}
          jumpTooltip={t("tab_chameleons", "{Chameleons}")}
          isEmpty={!isVerifiedMason && recentAssets.length === 0}
          emptyIcon={t("icon_storefront", "storefront")}
          emptyTitle={t("market_no_assets", "No Assets Found")}
        >
          {isVerifiedMason && renderUploadLeadCard("chameleon", true)}
          {recentAssets.map((item) => renderAssetCard(item, false))}
        </HubOverviewSection>

        <HubOverviewSection
          icon={t("icon_account_tree", "account_tree")}
          iconColorClass="text-[var(--accent)]"
          title={t("tab_blueprints", "{Blueprints}")}
          subtitle={t(
            "mason_nexus_blueprints_sub",
            "Curated {Blueprint} collections published to {Nexus}"
          )}
          onJump={() => setActiveTab("blueprint")}
          jumpTooltip={t("tab_blueprints", "{Blueprints}")}
          isEmpty={recentBlueprints.length === 0}
          emptyIcon={t("icon_account_tree", "account_tree")}
          emptyTitle={t("market_no_assets", "No Assets Found")}
        >
          {recentBlueprints.map((item) => renderAssetCard(item, true))}
        </HubOverviewSection>
      </HubOverviewLanding>
    );
  };

  const renderList = () => {
    const showUploadLead =
      isVerifiedMason && activeTab !== "blueprint" && !searchQuery.trim();
    return (
      <div className="flex flex-col gap-10 pb-16 animate-in fade-in slide-in-from-bottom-4 duration-500">
        {!showUploadLead && filteredAssets.length === 0 ? (
          <EmptyState
            icon={t("icon_storefront", "storefront")}
            title={t("market_no_assets", "No Assets Found")}
            className="col-span-full py-16"
          />
        ) : (
          <div className="sa-card-grid">
            {showUploadLead && renderUploadLeadCard(activeTab)}
            {filteredAssets.map((asset) => {
              const isBp = activeTab === "blueprint";
              return renderAssetCard(asset, isBp);
            })}
          </div>
        )}
      </div>
    );
  };

  const panelTitle = uploadState.editId
    ? uploadState.assetType === "blueprint"
      ? t("upload_blueprint_title", "Update {Blueprint}")
      : t("upload_update_existing", "Update Asset")
    : uploadState.assetType === "lexicon"
      ? t("upload_lexicon_title", "Upload {Lexicon}")
      : uploadState.assetType === "workbench_template"
        ? t("upload_template_title", "Upload Config Template")
        : uploadState.assetType === "creation_kit"
          ? t("upload_kit_title", "Upload Creation Kit")
          : t("upload_chameleon_title", "Upload {Chameleon}");

  return (
    <ElevatedHubLayout
      headerTitle={t("tab_nexus", "{Nexus}")}
      headerIcon={t("icon_hub", "hub")}
      search={searchQuery}
      onSearchChange={setSearchQuery}
      searchPlaceholder={t("market_search", "Search...") as string}
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={(id) => setActiveTab(id as any)}
      hideSearch={activeTab === "overview"}
    >
      {activeTab === "overview" ? renderLanding() : renderList()}

      <SidePanel
        isOpen={uploadState.isOpen}
        onClose={() => setUploadState((s) => ({ ...s, isOpen: false }))}
        title={panelTitle}
        subtitle={uploadState.name || t("btn_draft", "Draft")}
        icon={
          uploadState.assetType === "blueprint"
            ? t("icon_account_tree", "account_tree")
            : t("icon_cloud_upload", "cloud_upload")
        }
        iconColorClass="text-[var(--accent)]"
        widthClass="w-[90vw] md:w-[680px]"
        headerActions={
          isVerifiedMason || uploadState.assetType === "blueprint" ? (
            <PanelHeaderGroup>
              {uploadState.editId && uploadState.assetType !== "blueprint" && (
                <PanelHeaderButton
                  icon={
                    uploadState.isHidden
                      ? t("icon_visibility", "visibility")
                      : t("icon_visibility_off", "visibility_off")
                  }
                  tooltip={
                    uploadState.isHidden
                      ? t("btn_show_asset", "Publish Asset")
                      : t("btn_hide_asset", "Hide Asset")
                  }
                  onClick={async () => {
                    const newIsPublic = uploadState.isHidden;
                    const { error } = await supabase
                      .from("nexus_assets")
                      .update({ is_public: newIsPublic })
                      .eq("id", uploadState.editId);
                    if (error) {
                      useStore
                        .getState()
                        .pushStatus(
                          `${t("alert_error", "Error:")} ${error.message} ${
                            error.details ? `(${error.details})` : ""
                          }`,
                          "error"
                        );
                    } else {
                      useStore
                        .getState()
                        .pushStatus(
                          newIsPublic
                            ? t("btn_show_asset", "Publish Asset")
                            : t("btn_hide_asset", "Hide Asset"),
                          "success"
                        );
                      setUploadState((s) => ({ ...s, isHidden: !newIsPublic }));
                      invalidateNexusCache();
                      fetchAssets();
                    }
                  }}
                />
              )}
              <PanelHeaderButton
                icon={t("icon_cloud_upload", "cloud_upload")}
                tooltip={
                  uploadState.editId
                    ? uploadState.isHidden
                      ? t("upload_btn_relink", "Relink")
                      : t("upload_btn_update", "Update")
                    : t("upload_btn_publish", "Publish")
                }
                onClick={submitUpload}
                disabled={
                  !uploadState.name ||
                  (uploadState.language === "add_new" && !uploadState.newLanguage)
                }
                variant="accent"
              />
            </PanelHeaderGroup>
          ) : undefined
        }
      >
        <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
          <SidePanelHeroCard
            icon={
              uploadState.assetType === "blueprint"
                ? t("icon_account_tree", "account_tree")
                : t("icon_cloud_upload", "cloud_upload")
            }
            overline={uploadState.assetType}
            title={uploadState.name || panelTitle}
            description={t(
              "upload_hero_desc",
              "Configure asset metadata, version telemetry, and release notes for Nexus publication."
            )}
            badge={`v${uploadState.version || "1.0.0"}`}
            variant={uploadState.isHidden ? "warning" : "accent"}
          />

          {uploadState.editId && (
            <NexusFlagResolutionCard
              activeFlags={
                uploadState.assetType === "blueprint"
                  ? [
                      ...bpFlags.filter((f) => f.blueprint_id === uploadState.editId),
                      ...flags.filter((f) => f.asset_id === uploadState.editId),
                    ]
                  : flags.filter((f) => f.asset_id === uploadState.editId)
              }
              isHidden={uploadState.isHidden}
              assetType={uploadState.assetType}
              fileContent={uploadState.fileContent}
              complianceViolations={
                uploadState.assetType === "blueprint"
                  ? blueprintAuditMap.get(uploadState.editId)?.violations || []
                  : undefined
              }
              onRemoveViolationArtifact={
                uploadState.assetType === "blueprint"
                  ? (v: BlueprintComplianceViolation) => {
                      setBlueprintAuditMap((prev) => {
                        const next = new Map(prev);
                        const curr = next.get(uploadState.editId);
                        if (curr) {
                          const nextViolations = curr.violations.filter(
                            (item) => item.name !== v.name
                          );
                          next.set(uploadState.editId, {
                            ...curr,
                            violations: nextViolations,
                          });
                        }
                        return next;
                      });
                    }
                  : undefined
              }
              onResubmit={submitUpload}
              disabled={
                !uploadState.name ||
                (uploadState.language === "add_new" && !uploadState.newLanguage)
              }
            />
          )}

          <SidePanelTitleInput
            label={
              uploadState.assetType === "lexicon"
                ? t("upload_lexicon_name", "{Lexicon} Name")
                : uploadState.assetType === "workbench_template"
                  ? t("upload_config_template_name", "Config Template Name")
                  : uploadState.assetType === "creation_kit"
                    ? t("kit_author_title_lbl", "Kit Title")
                    : uploadState.assetType === "blueprint"
                      ? t("upload_blueprint_name", "{Blueprint} Name")
                      : t("upload_chameleon_name", "{Chameleon} Name")
            }
            value={uploadState.name}
            onChange={(val) => setUploadState((s) => ({ ...s, name: val }))}
            placeholder={
              uploadState.assetType === "lexicon"
                ? t("upload_lexicon_name", "{Lexicon} Name")
                : uploadState.assetType === "workbench_template"
                  ? t("upload_config_template_name", "Config Template Name")
                  : uploadState.assetType === "creation_kit"
                    ? t("kit_author_title_lbl", "Kit Title")
                    : uploadState.assetType === "blueprint"
                      ? t("upload_blueprint_name", "{Blueprint} Name")
                      : t("upload_chameleon_name", "{Chameleon} Name")
            }
          />

          {uploadState.assetType !== "blueprint" && (
            <UniversalGroup
              title={t("upload_config_group", "Asset Configuration")}
              icon={t("icon_edit_note", "edit_note")}
            >
              <div className="flex flex-col gap-4">
                {uploadState.assetType !== "workbench_template" && (
                  <div className="flex flex-col gap-1.5">
                    <label className="text-[10px] font-black text-[var(--subtext)] uppercase tracking-widest ml-1">
                      {t("upload_file", "File")}
                    </label>
                    <div className="flex gap-2">
                      <div className="flex-1 glass-surface rounded-xl px-4 py-3 text-sm font-bold text-[var(--text)] truncate opacity-80 border border-[color-mix(in_srgb,var(--text)_8%,transparent)]">
                        {uploadState.fileName || t("no_file_selected", "No file selected")}
                      </div>
                      <button
                        type="button"
                        onClick={handlePickUploadFile}
                        className="px-4 py-3 rounded-xl glass-surface hover:bg-[color-mix(in_srgb,var(--text)_10%,transparent)] text-[var(--text)] font-bold text-xs transition-all flex items-center gap-2 shrink-0 border border-[color-mix(in_srgb,var(--text)_10%,transparent)]"
                      >
                        <span className="material-symbols-outlined !text-[16px]">
                          {t("icon_upload_file", "upload_file")}
                        </span>
                        {uploadState.fileContent
                          ? t("replace_btn", "Replace")
                          : t("choose_file_btn", "Choose File")}
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex flex-col gap-1.5">
                  <label className="text-[10px] font-black text-[var(--subtext)] uppercase tracking-widest ml-1">
                    {t("label_version", "Version")}
                  </label>
                  <input
                    type="text"
                    value={uploadState.version}
                    onChange={(e) => setUploadState((s) => ({ ...s, version: e.target.value }))}
                    className="w-full glass-surface rounded-xl px-4 py-3 text-[var(--text)] text-sm font-bold focus:outline-none focus:theme-border-accent border border-[color-mix(in_srgb,var(--text)_10%,transparent)]"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[10px] font-black text-[var(--subtext)] uppercase tracking-widest ml-1">
                    {t("upload_desc", "Description")}
                  </label>
                  <textarea
                    value={uploadState.description}
                    onChange={(e) => setUploadState((s) => ({ ...s, description: e.target.value }))}
                    className="w-full glass-surface rounded-xl px-4 py-3 text-[var(--text)] text-sm font-bold focus:outline-none focus:theme-border-accent min-h-[120px] custom-scrollbar resize-none border border-[color-mix(in_srgb,var(--text)_10%,transparent)]"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[10px] font-black text-[var(--subtext)] uppercase tracking-widest ml-1 flex items-center gap-1.5">
                    <span className="material-symbols-outlined !text-[14px] text-[var(--accent)]">
                      {t("icon_campaign", "campaign")}
                    </span>
                    {t("whats_new", "What's New")}
                  </label>
                  <textarea
                    value={uploadState.releaseNotes || ""}
                    onChange={(e) =>
                      setUploadState((s) => ({ ...s, releaseNotes: e.target.value }))
                    }
                    placeholder={t("update_panel_no_notes", "Release notes...")}
                    className="w-full glass-surface rounded-xl px-4 py-3 text-[var(--text)] text-sm font-bold focus:outline-none focus:theme-border-accent min-h-[96px] custom-scrollbar resize-none border border-[color-mix(in_srgb,var(--text)_10%,transparent)]"
                  />
                </div>

                {uploadState.assetType === "lexicon" && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="flex flex-col gap-1.5 relative z-[60]">
                      <label className="text-[10px] font-black text-[var(--subtext)] uppercase tracking-widest ml-1">
                        {t("language", "Language")}
                      </label>
                      <CustomDropdown
                        disableTint={true}
                        value={uploadState.language}
                        onChange={(val: string[]) =>
                          setUploadState((s) => ({ ...s, language: val[0] }))
                        }
                        options={[
                          ...availableLanguages.map((l) => ({ id: l, label: l })),
                          { id: "add_new", label: t("upload_add_language", "Add New Language...") },
                        ]}
                      />
                    </div>
                    <div className="flex flex-col gap-1.5 relative z-[50]">
                      <label className="text-[10px] font-black text-[var(--subtext)] uppercase tracking-widest ml-1">
                        {t("filter_type", "Type")}
                      </label>
                      <CustomDropdown
                        disableTint={true}
                        value={uploadState.lexiconType}
                        onChange={(val: string[]) =>
                          setUploadState((s) => ({ ...s, lexiconType: val[0] }))
                        }
                        options={[
                          { id: "Theme", label: t("lexicon_type_thematic", "Thematic") },
                          { id: "Default", label: t("lexicon_type_standard", "Standard") },
                        ]}
                      />
                    </div>
                    {uploadState.language === "add_new" && (
                      <div className="flex flex-col gap-1.5 sm:col-span-2">
                        <label className="text-[10px] font-black text-[var(--subtext)] uppercase tracking-widest ml-1">
                          {t("upload_new_language", "New Language Name")}
                        </label>
                        <input
                          type="text"
                          value={uploadState.newLanguage}
                          onChange={(e) =>
                            setUploadState((s) => ({ ...s, newLanguage: e.target.value }))
                          }
                          className="w-full glass-surface rounded-xl px-4 py-3 text-[var(--text)] text-sm font-bold focus:outline-none focus:theme-border-accent border border-[color-mix(in_srgb,var(--text)_10%,transparent)]"
                          placeholder={t("ph_language", "Language...")}
                        />
                      </div>
                    )}
                  </div>
                )}

                {uploadState.assetType === "chameleon" && (
                  <div className="flex flex-col gap-1.5 relative z-[60]">
                    <label className="text-[10px] font-black text-[var(--subtext)] uppercase tracking-widest ml-1">
                      {t("filter_mode", "Mode")}
                    </label>
                    <CustomDropdown
                      disableTint={true}
                      value={uploadState.themeMode}
                      onChange={(val: string[]) =>
                        setUploadState((s) => ({ ...s, themeMode: val[0] }))
                      }
                      options={[
                        { id: "Dark", label: t("mode_dark", "Dark") },
                        { id: "Light", label: t("mode_light", "Light") },
                      ]}
                    />
                  </div>
                )}
              </div>
            </UniversalGroup>
          )}

          {uploadState.assetType === "workbench_template" && uploadState.fileContent && (
            <UniversalGroup
              title={t("auto_detected_architecture", "Detected Architecture")}
              icon={t("icon_info", "info")}
            >
              <div className="flex flex-col gap-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {uploadState.fileContent.template_id && (
                    <StatBox
                      label={t("auto_template_id", "Template ID")}
                      value={uploadState.fileContent.template_id}
                      icon={t("icon_tag", "tag")}
                      iconColorClass="text-[var(--accent)]"
                    />
                  )}
                  {uploadState.fileContent.schema_version && (
                    <StatBox
                      label={t("auto_schema", "Schema")}
                      value={`${t("auto_v", "v")}${uploadState.fileContent.schema_version}`}
                      icon={t("icon_schema", "schema")}
                      iconColorClass="text-[var(--accent)]"
                    />
                  )}
                  {uploadState.version && (
                    <StatBox
                      label={t("label_version", "Version")}
                      value={uploadState.version}
                      icon={t("icon_new_releases", "new_releases")}
                      iconColorClass="text-[var(--accent)]"
                    />
                  )}
                  {uploadState.fileContent.mod_author && (
                    <StatBox
                      label={t("auto_mod_author", "{Mod} Author")}
                      value={uploadState.fileContent.mod_author}
                      icon={t("icon_person", "person")}
                      iconColorClass="text-[var(--accent)]"
                    />
                  )}
                  {uploadState.fileContent.parser_type && (
                    <StatBox
                      label={t("auto_parser", "Parser")}
                      value={uploadState.fileContent.parser_type}
                      icon={t("icon_code", "code")}
                      iconColorClass="text-[var(--accent)]"
                    />
                  )}
                  {uploadState.fileContent.write_scope && (
                    <StatBox
                      label={t("workbench_write_scope", "Write Scope")}
                      value={uploadState.fileContent.write_scope}
                      icon={t("icon_edit", "edit")}
                      iconColorClass="text-[var(--accent)]"
                    />
                  )}
                </div>
                {uploadState.fileContent.supported_mod_versions &&
                  Array.isArray(uploadState.fileContent.supported_mod_versions) &&
                  uploadState.fileContent.supported_mod_versions.length > 0 && (
                    <div className="flex flex-col gap-2 pt-2 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)]">
                      <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                        {t("auto_supported_versions", "Supported Versions")}
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {uploadState.fileContent.supported_mod_versions.map((v: string) => (
                          <span
                            key={v}
                            className="px-2.5 py-1 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[9px] font-black text-[var(--text)] flex items-center gap-1.5"
                          >
                            <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                              {t("icon_sell", "sell")}
                            </span>
                            {v}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
              </div>
            </UniversalGroup>
          )}
        </div>
      </SidePanel>
    </ElevatedHubLayout>
  );
}
