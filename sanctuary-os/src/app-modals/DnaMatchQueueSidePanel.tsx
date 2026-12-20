import React from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  SidePanel,
  PanelHeaderGroup,
  PanelHeaderButton,
  ActionButton,
  HoverTooltip,
  EmptyState,
  formatDisplayName,
  getModIcon,
  SidePanelHeroCard,
  DashboardStatTile,
  SidePanelFilterBar,
  VAULT_CHIP_CLASS,
  openModDossier,
} from "../shared";
import { UniversalCard } from "../components/universal/UniversalCard";
import { DynamicArtifactPreviewBanner } from "../chameleon-components/ThemeCard";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import { useModalStore } from "../store/modalStore";
import { EdgeOverrideSidePanel } from "./EdgeOverrideSidePanel";

export function DnaMatchQueueSidePanel({
  dnaMatchQueue,
  setDnaMatchQueue,
  ignoredHashesRef,
  runRadarSweep,
  setPlaySets,
  activePlaySetIndex,
  setStatus,
  modList = [],
  config = {},
}: any) {
  const { t } = useLexicon();
  const activeGameSchema = useStore((s) => s.activeGameSchema);
  const showImages = useStore((s) => s.showImages);
  const storeModList = useStore((s) => s.modList);
  const pendingGuidedCount = useModalStore(
    (s) => s.pendingGuidedBrowserQueue?.length || 0
  );
  const prevQueueLength = React.useRef(dnaMatchQueue?.length || 0);
  const isResolvingRef = React.useRef(false);
  const [isSuccess, setIsSuccess] = React.useState(false);
  const [resolveStats, setResolveStats] = React.useState({ kept: 0, skipped: 0 });
  const [selectedOverrideData, setSelectedOverrideData] = React.useState<any>(null);
  const [, setSelectedOverrideName] = React.useState<string>("");
  const [selectedOverrideHash, setSelectedOverrideHash] = React.useState<string>("");
  const [queueFilter, setQueueFilter] = React.useState<"all" | "files" | "settings" | "edge">(
    "all"
  );

  React.useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;

    if (dnaMatchQueue?.length === 0 && prevQueueLength.current > 0) {
      const mStore = useModalStore.getState();
      const hasPendingGuided =
        (mStore.pendingGuidedBrowserQueue?.length || 0) > 0;

      if (hasPendingGuided) {
        isResolvingRef.current = false;
        setIsSuccess(false);
        setResolveStats({ kept: 0, skipped: 0 });
        runRadarSweep(true);
        mStore.flushPendingGuidedBrowserQueue();
      } else if (isResolvingRef.current) {
        setIsSuccess(true);
        const finalMsg =
          resolveStats.kept > 0
            ? t("status_ingest_success", "{Mods} Imported Successfully!")
            : t("status_conflicts_resolved", "Conflicts Resolved");
        if (setStatus) setStatus(finalMsg);
        timer = setTimeout(() => {
          setIsSuccess(false);
          isResolvingRef.current = false;
          setResolveStats({ kept: 0, skipped: 0 });
          runRadarSweep(true);
        }, 1400);
      }
    }

    prevQueueLength.current = dnaMatchQueue?.length || 0;

    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [dnaMatchQueue?.length, t]);

  const edgeOverrides = React.useMemo(
    () => (dnaMatchQueue || []).filter((m: any) => m.reason === "EDGE_OVERRIDE"),
    [dnaMatchQueue]
  );
  const settingsConflicts = React.useMemo(
    () => (dnaMatchQueue || []).filter((m: any) => m.reason === "SETTINGS_CONFLICT"),
    [dnaMatchQueue]
  );
  const fileConflicts = React.useMemo(
    () =>
      (dnaMatchQueue || []).filter(
        (m: any) => m.reason !== "SETTINGS_CONFLICT" && m.reason !== "EDGE_OVERRIDE"
      ),
    [dnaMatchQueue]
  );

  const totalCount = (dnaMatchQueue || []).length;
  const activeCategoryCount = [
    fileConflicts.length > 0,
    settingsConflicts.length > 0,
    edgeOverrides.length > 0,
  ].filter(Boolean).length;
  const showAllFilterTile = activeCategoryCount > 1;

  const prevCountsRef = React.useRef({
    files: fileConflicts.length,
    settings: settingsConflicts.length,
    edge: edgeOverrides.length,
  });

  React.useEffect(() => {
    const prev = prevCountsRef.current;
    if (totalCount === 0) {
      if (queueFilter !== "all") setQueueFilter("all");
    } else if (queueFilter === "files" && prev.files > 0 && fileConflicts.length === 0) {
      setQueueFilter("all");
    } else if (
      queueFilter === "settings" &&
      prev.settings > 0 &&
      settingsConflicts.length === 0
    ) {
      setQueueFilter("all");
    } else if (queueFilter === "edge" && prev.edge > 0 && edgeOverrides.length === 0) {
      setQueueFilter("all");
    }
    prevCountsRef.current = {
      files: fileConflicts.length,
      settings: settingsConflicts.length,
      edge: edgeOverrides.length,
    };
  }, [
    totalCount,
    queueFilter,
    fileConflicts.length,
    settingsConflicts.length,
    edgeOverrides.length,
  ]);

  const singleActiveCategory: "files" | "settings" | "edge" | null =
    activeCategoryCount === 1
      ? fileConflicts.length > 0
        ? "files"
        : settingsConflicts.length > 0
          ? "settings"
          : "edge"
      : null;

  const effectiveFilter: "all" | "files" | "settings" | "edge" =
    !showAllFilterTile && singleActiveCategory && queueFilter === "all"
      ? singleActiveCategory
      : queueFilter;

  const resolvedModCatalog = React.useMemo(
    () => (modList && modList.length > 0 ? modList : storeModList || []),
    [modList, storeModList]
  );

  const findExistingVaultMod = React.useCallback(
    (match: any, rawExistingBaseName: string) => {
      if (!Array.isArray(resolvedModCatalog) || resolvedModCatalog.length === 0) return null;
      const targetHash = match?.hash;
      const existingRaw = String(match?.existing_name || "").toLowerCase();
      const existingBaseLower = String(rawExistingBaseName || "").toLowerCase();

      return (
        resolvedModCatalog.find((m: any) => {
          if (!m) return false;
          if (targetHash && m.hash && m.hash === targetHash) return true;
          const mName = String(m.name || "").toLowerCase();
          const mBase = mName.split(/[\\/]/).pop() || "";
          if (existingRaw && mName === existingRaw) return true;
          if (existingBaseLower && mBase === existingBaseLower) return true;
          return false;
        }) || null
      );
    },
    [resolvedModCatalog]
  );

  const applyAcceptedEdgeOverride = async (
    rawOverrideJson: string,
    fallbackHash: string | undefined,
    localOverrides: Record<string, any>,
    edgeLogicMap: Record<string, any>
  ) => {
    try {
      const data = JSON.parse(rawOverrideJson);
      const targetHash = data.target_hash || fallbackHash || "";
      const archiveHashes = Array.isArray(data.archive_hashes) ? data.archive_hashes : [];
      const edgeUrl = data.manifest_url || "";
      const artifactId = data.artifact_id || targetHash || "edge_artifact";
      const masonId = data.mason_id || "Unknown";
      const gameId = data.game_id || "";

      const currentModList =
        modList && modList.length > 0 ? modList : useStore.getState().modList || [];
      const familySet = new Set<string>([targetHash, ...archiveHashes].filter(Boolean));

      currentModList.forEach((m: any) => {
        const modMatches =
          (m.hash && familySet.has(m.hash)) ||
          (Array.isArray(m.flavors) &&
            m.flavors.some((f: any) => f.hash && familySet.has(f.hash)));
        if (modMatches) {
          if (m.hash) familySet.add(m.hash);
          if (Array.isArray(m.flavors)) {
            m.flavors.forEach((f: any) => {
              if (f.hash) familySet.add(f.hash);
            });
          }
        }
      });

      const vaultPath = config?.vault_path || useStore.getState().vaultPath;
      let fetchedManifest: any = null;

      if (vaultPath && edgeUrl) {
        try {
          await invoke("register_edge_override", {
            vaultPath,
            overrideData: {
              artifact_id: artifactId,
              mason_id: masonId,
              game_id: gameId,
              manifest_url: edgeUrl,
              target_hash: targetHash,
              archive_hashes: Array.from(familySet).filter((h) => h !== targetHash),
            },
          });
          fetchedManifest = await invoke("fetch_and_sync_edge_manifest", {
            vaultPath,
            artifactId,
          });
        } catch (err) {
          console.warn("Edge manifest Tauri sync fallback to fetch:", err);
        }
      }

      if (!fetchedManifest && edgeUrl && /^https?:\/\//i.test(edgeUrl)) {
        try {
          const resp = await fetch(edgeUrl);
          if (resp.ok) {
            fetchedManifest = await resp.json();
          }
        } catch (fetchErr) {
          console.warn("Direct edge manifest fetch failed:", fetchErr);
        }
      }

      if (fetchedManifest) {
        if (fetchedManifest.payload?.sha256) familySet.add(fetchedManifest.payload.sha256);
        if (Array.isArray(fetchedManifest.previous_hashes)) {
          fetchedManifest.previous_hashes.forEach((h: string) => {
            if (h) familySet.add(h);
          });
        }
        if (Array.isArray(fetchedManifest.atomic_logic?.flavors)) {
          fetchedManifest.atomic_logic.flavors.forEach((h: string) => {
            if (h) familySet.add(h);
          });
        }
      }

      const hashes = Array.from(familySet).filter(Boolean);
      if (edgeUrl && hashes.length > 0) {
        for (const h of hashes) {
          const existingOvr = localOverrides[h];
          const isUserDossier = !!existingOvr?.is_user_dossier;
          localOverrides[h] = {
            ...(existingOvr || {}),
            displayName:
              isUserDossier && existingOvr?.displayName
                ? existingOvr.displayName
                : fetchedManifest?.artifact?.name ||
                  existingOvr?.displayName ||
                  data.artifact_id ||
                  undefined,
            author:
              isUserDossier && existingOvr?.author
                ? existingOvr.author
                : fetchedManifest?.artifact?.author || masonId,
            version:
              isUserDossier && existingOvr?.version
                ? existingOvr.version
                : fetchedManifest?.artifact?.version || existingOvr?.version || undefined,
            url:
              isUserDossier && existingOvr?.url
                ? existingOvr.url
                : fetchedManifest?.payload?.download_url || existingOvr?.url || edgeUrl,
            manifest_url: edgeUrl,
            requiredDLC:
              isUserDossier && existingOvr?.requiredDLC
                ? existingOvr.requiredDLC
                : fetchedManifest?.atomic_logic?.required_dlc || existingOvr?.requiredDLC,
            compatible_versions:
              isUserDossier && existingOvr?.compatible_versions
                ? existingOvr.compatible_versions
                : fetchedManifest?.artifact?.game_version
                  ? [fetchedManifest.artifact.game_version]
                  : existingOvr?.compatible_versions,
            timestamp: Date.now(),
          };
          if (fetchedManifest?.atomic_logic) {
            edgeLogicMap[h] = {
              ...fetchedManifest.atomic_logic,
              manifest_url: edgeUrl,
              artifact_id: artifactId,
              version: fetchedManifest.artifact?.version,
              game_version: fetchedManifest.artifact?.game_version,
              download_url: fetchedManifest.payload?.download_url,
              sha256: fetchedManifest.payload?.sha256,
              changelog: fetchedManifest.changelog || [],
            };
          }
        }
      }
    } catch (e) {
      console.error("Failed to apply accepted edge override:", e);
    }
  };

  const handleBulkResolve = async (
    group: any[],
    action: "ignore" | "replace",
    skipSweep = false
  ) => {
    const queueCopy = [...group];
    if (queueCopy.length === 0) return;
    isResolvingRef.current = true;
    setResolveStats((s) => ({
      kept: action === "replace" ? s.kept + queueCopy.length : s.kept,
      skipped: action === "ignore" ? s.skipped + queueCopy.length : s.skipped,
    }));
    setDnaMatchQueue((prev: any[]) => prev.filter((m) => !queueCopy.includes(m)));

    let localOverrides: any = {};
    let edgeLogicMap: any = {};
    if (action === "replace") {
      try {
        localOverrides = JSON.parse(localStorage.getItem("sanctuary_local_overrides") || "{}");
      } catch (e) {}
      try {
        edgeLogicMap = JSON.parse(localStorage.getItem("sanctuary_edge_logic") || "{}");
      } catch (e) {}
    }

    for (const match of queueCopy) {
      try {
        if (action === "ignore") ignoredHashesRef.current.add(match.hash || match.path);
        if (match.path) {
          const moveOriginal =
            (localStorage.getItem("sanctuary_ingest_file_mode") || "copy") === "move";
          await invoke("resolve_dna_match", {
            path: match.path,
            existingName: match.existing_name || "",
            action,
            moveOriginal,
          });
        }

        if (action === "replace" && match.override_json) {
          await applyAcceptedEdgeOverride(
            match.override_json,
            match.hash,
            localOverrides,
            edgeLogicMap
          );
        }

        if (action === "replace" && match.existing_name && setPlaySets) {
          const oldName = match.existing_name.split(/[/\\]/).pop();
          const newName = match.path?.split(/[/\\]/).pop();
          if (oldName && newName && oldName !== newName) {
            setPlaySets((prev: any) =>
              prev.map((s: any, idx: number) => {
                if (idx === activePlaySetIndex) {
                  return { ...s, mods: s.mods.filter((m: string) => m !== oldName) };
                }
                return s;
              })
            );
          }
        }
      } catch (e) {}
    }

    if (action === "replace") {
      localStorage.setItem("sanctuary_local_overrides", JSON.stringify(localOverrides));
      localStorage.setItem("sanctuary_edge_logic", JSON.stringify(edgeLogicMap));
    }

    if (!skipSweep && queueCopy.length > 0) runRadarSweep(true);
  };

  const handleEdgeResolve = async (
    group: any[],
    action: "ignore" | "replace",
    skipSweep = false
  ) => {
    const queueCopy = [...group];
    if (queueCopy.length === 0) return;
    isResolvingRef.current = true;
    setResolveStats((s) => ({
      kept: action === "replace" ? s.kept + queueCopy.length : s.kept,
      skipped: action === "ignore" ? s.skipped + queueCopy.length : s.skipped,
    }));
    setDnaMatchQueue((prev: any[]) => prev.filter((m) => !queueCopy.includes(m)));

    if (action === "replace") {
      let localOverrides: any = {};
      let edgeLogicMap: any = {};
      try {
        localOverrides = JSON.parse(localStorage.getItem("sanctuary_local_overrides") || "{}");
      } catch (e) {}
      try {
        edgeLogicMap = JSON.parse(localStorage.getItem("sanctuary_edge_logic") || "{}");
      } catch (e) {}

      for (const event of queueCopy) {
        if (event.override_json) {
          await applyAcceptedEdgeOverride(
            event.override_json,
            event.hash,
            localOverrides,
            edgeLogicMap
          );
        }
      }
      localStorage.setItem("sanctuary_local_overrides", JSON.stringify(localOverrides));
      localStorage.setItem("sanctuary_edge_logic", JSON.stringify(edgeLogicMap));
    }

    if (!skipSweep && queueCopy.length > 0) runRadarSweep(false, true);
  };

  const visibleFileItems =
    effectiveFilter === "all" || effectiveFilter === "files" ? fileConflicts : [];
  const visibleSettingsItems =
    effectiveFilter === "all" || effectiveFilter === "settings" ? settingsConflicts : [];
  const visibleEdgeItems =
    effectiveFilter === "all" || effectiveFilter === "edge" ? edgeOverrides : [];

  const visibleFileAndSettingsItems = [...visibleFileItems, ...visibleSettingsItems];
  const visibleTotalCount = visibleFileAndSettingsItems.length + visibleEdgeItems.length;

  const handleQueueBulkAction = async (action: "ignore" | "replace") => {
    const hasFilesOrSettings = visibleFileAndSettingsItems.length > 0;
    const hasEdge = visibleEdgeItems.length > 0;
    if (!hasFilesOrSettings && !hasEdge) return;

    if (hasEdge) {
      await handleEdgeResolve(visibleEdgeItems, action, hasFilesOrSettings);
    }
    if (hasFilesOrSettings) {
      await handleBulkResolve(visibleFileAndSettingsItems, action, false);
    }
  };

  const hasOnlyFreshDownloadIntercepts =
    fileConflicts.length > 0 &&
    fileConflicts.every((m: any) => m?.reason === "DOWNLOAD_INTERCEPT");

  const bulkApplyLabel =
    effectiveFilter === "files"
      ? hasOnlyFreshDownloadIntercepts
        ? t("intercept_btn_keep_all", "Keep All")
        : t("intercept_btn_keep_archive_all", "Keep & Update All")
      : effectiveFilter === "settings"
        ? t("dna_btn_overwrite_all", "Overwrite All")
        : effectiveFilter === "edge"
          ? t("btn_accept_all", "Accept & Link All")
          : t("intercept_btn_keep_all", "Keep All");

  const bulkSkipLabel =
    effectiveFilter === "settings"
      ? t("dna_btn_keep_all_existing", "Keep All Existing")
      : effectiveFilter === "edge"
        ? t("btn_reject_all", "Reject All")
        : t("intercept_btn_disregard_all", "Disregard All");

  const renderEdgeCard = (match: any, index: number) => {
    let data: any = {};
    try {
      data = JSON.parse(match.override_json);
    } catch (e) {}

    const rawArtifactName =
      match.matched_mod_name ||
      data.artifact_id ||
      t("label_unknown_mod", "Unknown {Mod}");
    const displayTitle = formatDisplayName(rawArtifactName);
    const authorLabel = data.mason_id || t("unknown_mason", "Unknown {Mason}");
    const manifestUrl = String(data.manifest_url || "").trim();

    return (
      <UniversalCard
        key={`edge-${match.hash || data.target_hash || index}-${index}`}
        layout="vertical-compact"
        icon={t("icon_network_wifi", "network_wifi")}
        onClick={() => {
          setSelectedOverrideData(data);
          setSelectedOverrideName(match.matched_mod_name || "");
          setSelectedOverrideHash(match.hash || data.target_hash || "");
        }}
        imageOverlay={
          <div className="absolute top-3 left-3 flex flex-wrap items-center gap-1.5 z-30 pointer-events-none max-w-[calc(100%-1.5rem)]">
            <span className={VAULT_CHIP_CLASS}>
              <span className="material-symbols-outlined !text-[12px] shrink-0 text-[var(--accent)]">
                {t("icon_network_wifi", "network_wifi")}
              </span>
              <span>{t("title_edge_override_detected", "Edge Override")}</span>
            </span>
          </div>
        }
        title={
          <div className="relative w-full min-w-0">
            <span className="block line-clamp-2 break-words">{displayTitle}</span>
            <span
              aria-hidden="true"
              className="truncate pointer-events-none h-0 opacity-0 block w-full"
            >
              {rawArtifactName}
            </span>
            <HoverTooltip
              onlyWhenTruncated
              icon={t("icon_network_wifi", "network_wifi")}
              title={displayTitle}
              subtitle={rawArtifactName !== displayTitle ? rawArtifactName : undefined}
            />
          </div>
        }
        subtitle={`${t("by_author", "By")} ${authorLabel}`}
        footer={
          <div
            className="grid grid-cols-2 gap-2.5 w-full py-0.5"
            onClick={(e) => e.stopPropagation()}
          >
            <ActionButton
              variant="glass"
              icon={t("icon_block", "block")}
              label={t("btn_reject", "Reject")}
              onClick={(e: any) => {
                e.preventDefault();
                e.stopPropagation();
                handleEdgeResolve([match], "ignore");
              }}
              className="w-full !px-3 !py-2.5 [&_.material-symbols-outlined]:!text-[var(--subtext)] hover:[&_.material-symbols-outlined]:!text-[var(--danger)]"
            />
            <ActionButton
              variant="glass"
              icon={t("icon_published_with_changes", "published_with_changes")}
              label={t("btn_import_override", "Import Override")}
              onClick={(e: any) => {
                e.preventDefault();
                e.stopPropagation();
                handleEdgeResolve([match], "replace");
              }}
              className="w-full !px-3 !py-2.5"
            />
          </div>
        }
      >
        <div className="flex flex-col gap-2.5 w-full min-w-0">
          <div className="relative w-full glass-surface rounded-xl px-3 py-2.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-start gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] flex items-center justify-center shrink-0 mt-0.5 text-[var(--accent)]">
              <span className="material-symbols-outlined !text-[14px]">
                {t("icon_verified", "verified")}
              </span>
            </div>
            <div className="flex flex-col gap-0.5 min-w-0 flex-1">
              <span className="text-[9px] font-black uppercase tracking-wider text-[var(--subtext)] leading-none">
                {t("desc_override_authority", "Author Edge Authority")}
              </span>
              <span className="text-[11px] font-mono text-[var(--text)] opacity-90 leading-snug line-clamp-2 break-all">
                {manifestUrl || t("desc_edge_override_details", "Review incoming network override settings")}
              </span>
              {manifestUrl && (
                <span
                  aria-hidden="true"
                  className="truncate pointer-events-none h-0 opacity-0 block w-full"
                >
                  {manifestUrl}
                </span>
              )}
            </div>
            {manifestUrl && (
              <HoverTooltip
                onlyWhenTruncated
                icon={t("icon_network_wifi", "network_wifi")}
                title={displayTitle}
                subtitle={manifestUrl}
              />
            )}
          </div>
        </div>
      </UniversalCard>
    );
  };

  const renderCollisionCard = (match: any, index: number, isSettingsItem: boolean) => {
    const isDownloadInterceptOnly =
      !isSettingsItem &&
      (match?.reason === "DOWNLOAD_INTERCEPT" || !String(match?.existing_name || "").trim());
    const rawNewFileName =
      match.path
        ?.split(/[\\/]/)
        .pop()
        ?.replace(".tmp_sanctuary_conflict", "") || "";
    const rawExistingFileName =
      !isDownloadInterceptOnly && match.existing_name
        ? match.existing_name.split(/[\\/]/).pop() || match.existing_name
        : "";

    let overrideData: any = null;
    if (match.override_json) {
      try {
        overrideData = JSON.parse(match.override_json);
      } catch (e) {}
    }

    const matchedVaultMod = findExistingVaultMod(match, rawExistingFileName);

    const incomingDisplayTitle = overrideData?.artifact_id
      ? formatDisplayName(overrideData.artifact_id)
      : formatDisplayName(rawNewFileName || rawExistingFileName);

    const existingDisplayTitle = formatDisplayName(
      matchedVaultMod?.displayName || rawExistingFileName
    );

    const bannerPreviewData = {
      ...(matchedVaultMod || {}),
      name: rawNewFileName || matchedVaultMod?.name || incomingDisplayTitle,
      displayName: incomingDisplayTitle,
    };

    const existingCoverImage =
      !isSettingsItem &&
      showImages &&
      (matchedVaultMod?.image_url || matchedVaultMod?.imageUrl) &&
      String(matchedVaultMod?.image_url || matchedVaultMod?.imageUrl) !== "null" &&
      String(matchedVaultMod?.image_url || matchedVaultMod?.imageUrl).trim() !== ""
        ? matchedVaultMod?.image_url || matchedVaultMod?.imageUrl
        : undefined;

    const resolvedCardIcon = isSettingsItem
      ? t("icon_settings", "settings")
      : overrideData
        ? t("icon_network_wifi", "network_wifi")
        : getModIcon(bannerPreviewData, activeGameSchema, t);

    return (
      <UniversalCard
        key={`${isSettingsItem ? "settings" : "file"}-${match.hash || match.path || index}-${index}`}
        layout="vertical-compact"
        image={existingCoverImage}
        icon={isSettingsItem ? resolvedCardIcon : !existingCoverImage ? resolvedCardIcon : undefined}
        statusColor={isSettingsItem ? "text-[var(--warning)]" : undefined}
        customIcon={
          !isSettingsItem ? (
            <DynamicArtifactPreviewBanner
              data={bannerPreviewData}
              icon={resolvedCardIcon}
              compact
              heightClass="h-full"
            />
          ) : undefined
        }
        onClick={
          overrideData
            ? () => {
                setSelectedOverrideData(overrideData);
                setSelectedOverrideName(rawExistingFileName);
                setSelectedOverrideHash(match.hash);
              }
            : () =>
                openModDossier({
                  ...(matchedVaultMod || {}),
                  name: match.existing_name || rawNewFileName,
                  hash: match.hash || matchedVaultMod?.hash,
                  path: match.path,
                })
        }
        imageOverlay={
          <div className="absolute top-3 left-3 flex flex-wrap items-center gap-1.5 z-30 pointer-events-none max-w-[calc(100%-1.5rem)]">
            <span className={VAULT_CHIP_CLASS}>
              <span
                className={`material-symbols-outlined !text-[12px] shrink-0 ${
                  isSettingsItem ? "text-[var(--warning)]" : "text-[var(--accent)]"
                }`}
              >
                {overrideData
                  ? t("icon_network_wifi", "network_wifi")
                  : isSettingsItem
                    ? t("icon_difference", "difference")
                    : isDownloadInterceptOnly
                      ? t("icon_download_done", "download_done")
                      : t("icon_sync_alt", "sync_alt")}
              </span>
              <span>
                {overrideData
                  ? t("title_edge_override_detected", "Edge Override")
                  : isSettingsItem
                    ? t("dna_badge_settings_match", "{Settings} Match")
                    : isDownloadInterceptOnly
                      ? t("intercept_badge_downloaded_mod", "Downloaded {Mod}")
                      : t("overlay_dna_incoming", "Incoming {Mod}")}
              </span>
            </span>
          </div>
        }
        title={
          <div className="relative w-full min-w-0">
            <span className="block line-clamp-2 break-words">{incomingDisplayTitle}</span>
            <span
              aria-hidden="true"
              className="truncate pointer-events-none h-0 opacity-0 block w-full"
            >
              {rawNewFileName || incomingDisplayTitle}
            </span>
            <HoverTooltip
              onlyWhenTruncated
              icon={resolvedCardIcon}
              title={incomingDisplayTitle}
              subtitle={
                rawNewFileName && rawNewFileName !== incomingDisplayTitle
                  ? rawNewFileName
                  : undefined
              }
            />
          </div>
        }
        subtitle={
          rawNewFileName ? (
            <span className="block font-mono text-[11px] text-[var(--subtext)] opacity-80 line-clamp-1 break-all">
              {rawNewFileName}
            </span>
          ) : undefined
        }
        footer={
          <div
            className="grid grid-cols-2 gap-2.5 w-full py-0.5"
            onClick={(e) => e.stopPropagation()}
          >
            <ActionButton
              variant="glass"
              icon={t("icon_block", "block")}
              label={
                overrideData
                  ? t("btn_keep_local", "Keep Local")
                  : isSettingsItem
                    ? t("dna_btn_keep_existing", "Keep Existing")
                    : t("intercept_btn_disregard", "Disregard")
              }
              onClick={(e: any) => {
                e.preventDefault();
                e.stopPropagation();
                handleBulkResolve([match], "ignore");
              }}
              className="w-full !px-3 !py-2.5 [&_.material-symbols-outlined]:!text-[var(--subtext)] hover:[&_.material-symbols-outlined]:!text-[var(--danger)]"
            />
            <ActionButton
              variant="glass"
              icon={
                overrideData
                  ? t("icon_published_with_changes", "published_with_changes")
                  : isDownloadInterceptOnly
                    ? t("icon_check_circle", "check_circle")
                    : t("icon_sync", "sync")
              }
              label={
                overrideData
                  ? t("btn_import_override", "Import Override")
                  : isSettingsItem
                    ? t("dna_btn_overwrite", "Overwrite")
                    : isDownloadInterceptOnly
                      ? t("intercept_btn_keep", "Keep")
                      : t("intercept_btn_keep_archive", "Keep & Archive")
              }
              onClick={(e: any) => {
                e.preventDefault();
                e.stopPropagation();
                handleBulkResolve([match], "replace");
              }}
              className="w-full !px-3 !py-2.5"
            />
          </div>
        }
      >
        <div className="flex flex-col gap-2.5 w-full min-w-0">
          {isDownloadInterceptOnly && !overrideData ? (
            <div className="relative w-full glass-surface rounded-xl px-3 py-2.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-start gap-2.5 min-w-0">
              <div className="w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] flex items-center justify-center shrink-0 mt-0.5 text-[var(--success)]">
                <span className="material-symbols-outlined !text-[14px]">
                  {t("icon_verified_user", "verified_user")}
                </span>
              </div>
              <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                <span className="text-[9px] font-black uppercase tracking-wider text-[var(--subtext)] leading-none">
                  {t("intercept_staged_hold_overline", "Intercept Hold")}
                </span>
                <span className="text-xs font-medium text-[var(--subtext)] leading-snug line-clamp-2 break-words">
                  {t(
                    "intercept_staged_hold_desc",
                    "Verified download staged — choose Keep to commit into your {Vault} or Disregard to discard."
                  )}
                </span>
              </div>
            </div>
          ) : match.existing_name || !overrideData ? (
            <div className="relative w-full glass-surface rounded-xl px-3 py-2.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-start gap-2.5 min-w-0">
              <div
                className={`w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] flex items-center justify-center shrink-0 mt-0.5 ${
                  isSettingsItem ? "text-[var(--warning)]" : "text-[var(--accent)]"
                }`}
              >
                <span className="material-symbols-outlined !text-[14px]">
                  {isSettingsItem ? t("icon_settings", "settings") : t("icon_history", "history")}
                </span>
              </div>
              <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                <span className="text-[9px] font-black uppercase tracking-wider text-[var(--subtext)] leading-none">
                  {t("overlay_dna_existing", "Existing {Mod}")}
                </span>
                <span className="text-xs font-bold text-[var(--text)] leading-snug line-clamp-2 break-words">
                  {existingDisplayTitle}
                </span>
                {rawExistingFileName && rawExistingFileName !== existingDisplayTitle && (
                  <span className="text-[10px] font-mono text-[var(--subtext)] opacity-75 leading-snug line-clamp-2 break-all">
                    {rawExistingFileName}
                  </span>
                )}
                <span
                  aria-hidden="true"
                  className="truncate pointer-events-none h-0 opacity-0 block w-full"
                >
                  {rawExistingFileName || existingDisplayTitle}
                </span>
              </div>
              <HoverTooltip
                onlyWhenTruncated
                icon={
                  isSettingsItem ? t("icon_settings", "settings") : t("icon_history", "history")
                }
                title={existingDisplayTitle}
                subtitle={
                  rawExistingFileName !== existingDisplayTitle ? rawExistingFileName : undefined
                }
              />
            </div>
          ) : (
            <div className="relative w-full glass-surface rounded-xl px-3 py-2.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-center gap-2.5 min-w-0">
              <div className="w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] flex items-center justify-center shrink-0 text-[var(--accent)]">
                <span className="material-symbols-outlined !text-[14px]">
                  {t("icon_verified", "verified")}
                </span>
              </div>
              <span className="text-xs font-semibold text-[var(--subtext)] leading-snug break-words">
                {t("desc_override_authority", "Author Edge Authority")}
              </span>
            </div>
          )}

          {!isSettingsItem && !overrideData && !isDownloadInterceptOnly && (
            <div className="flex items-start gap-2 px-1">
              <span className="material-symbols-outlined !text-[14px] text-[var(--accent)] shrink-0 mt-0.5">
                {t("icon_inventory", "inventory")}
              </span>
              <p className="text-[11px] font-medium text-[var(--subtext)] leading-relaxed line-clamp-2 break-words m-0">
                {t(
                  "dna_desc_archived_to_backups",
                  "Archives existing version to {Backups} for automatic game version matching"
                )}
              </p>
            </div>
          )}
        </div>
      </UniversalCard>
    );
  };

  return (
    <SidePanel
      isOpen={totalCount > 0 || isSuccess}
      onClose={() => {
        const pendingFiles = (dnaMatchQueue || []).filter(
          (m: any) => m?.reason !== "EDGE_OVERRIDE" && m?.path
        );
        if (pendingFiles.length > 0) {
          for (const match of pendingFiles) {
            invoke("resolve_dna_match", {
              path: match.path,
              existingName: match.existing_name || "",
              action: "ignore",
              moveOriginal: false,
            }).catch(() => {});
          }
        }
        isResolvingRef.current = false;
        setDnaMatchQueue([]);
        setIsSuccess(false);
        setResolveStats({ kept: 0, skipped: 0 });
        useModalStore.getState().flushPendingGuidedBrowserQueue();
      }}
      backdropZ="z-[115000]"
      panelZ="z-[115001]"
      title={t("overlay_dna_match_title", "DNA Match & Collision Queue")}
      subtitle={t(
        "overlay_dna_match_desc",
        "Resolve duplicate artifacts, settings collisions, and Edge overrides."
      )}
      icon={t("icon_difference", "difference")}
      iconColorClass="text-[var(--accent)]"
      widthClass="w-[94vw] md:w-[980px] lg:w-[1080px]"
      headerActions={
        !isSuccess && visibleTotalCount > 0 ? (
          <PanelHeaderGroup>
            <PanelHeaderButton
              variant="accent"
              icon={t("icon_done_all", "done_all")}
              label={bulkApplyLabel}
              tooltip={bulkApplyLabel}
              onClick={() => handleQueueBulkAction("replace")}
            />
            <PanelHeaderButton
              variant="danger"
              icon={t("icon_close", "close")}
              label={bulkSkipLabel}
              tooltip={bulkSkipLabel}
              onClick={() => handleQueueBulkAction("ignore")}
            />
          </PanelHeaderGroup>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
        <SidePanelHeroCard
          icon={
            isSuccess
              ? t("icon_check_circle", "check_circle")
              : t("icon_difference", "difference")
          }
          overline={t("intake_collision_resolver", "Intake Collision Resolver")}
          title={
            isSuccess
              ? resolveStats.kept > 0
                ? t("status_ingest_success", "{Mods} Imported Successfully!")
                : t("status_conflicts_resolved", "Conflicts Resolved")
              : t("dna_queue_ready_title", "Pending {Vault} Collisions & Updates")
          }
          description={
            isSuccess
              ? t(
                  "dna_queue_resolved_desc",
                  "All staged {Vault} collisions and Edge authority overrides have been processed."
                )
              : t(
                  "dna_queue_ready_desc",
                  "Compare incoming {mods} against existing {Vault} entries to archive prior versions to {Backups} or skip duplicates."
                )
          }
          badge={
            isSuccess
              ? t("done", "Done")
              : `${totalCount} ${
                  totalCount === 1 ? t("term_mod", "{Mod}") : t("term_mods", "{Mods}")
                }`
          }
          badgeIcon={
            isSuccess
              ? t("icon_check_circle", "check_circle")
              : t("icon_difference", "difference")
          }
          variant={isSuccess ? "success" : "accent"}
        >
          {!isSuccess && pendingGuidedCount > 0 && (
            <div className="rounded-xl px-3.5 py-2.5 glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-center gap-2.5">
              <span className="material-symbols-outlined !text-[15px] text-[var(--accent)] shrink-0">
                {t("icon_playlist_play", "playlist_play")}
              </span>
              <span className="text-xs font-medium text-[var(--subtext)] leading-snug">
                {t(
                  "intercept_pending_guided_next_notice",
                  "{0} manual or gated downloads are queued next and will open automatically in the Guided Browser Stepper once you Keep or Disregard these downloads."
                ).replace("{0}", String(pendingGuidedCount))}
              </span>
            </div>
          )}
        </SidePanelHeroCard>

        {!isSuccess && totalCount > 0 && (
          <SidePanelFilterBar
            className={
              showAllFilterTile
                ? "grid-cols-2 lg:grid-cols-4 gap-3"
                : "grid-cols-1 sm:grid-cols-3 gap-3"
            }
          >
            {showAllFilterTile && (
              <DashboardStatTile
                variant="filter"
                className="!w-full"
                isActive={effectiveFilter === "all"}
                icon={t("icon_tune", "tune")}
                label={t("all", "All")}
                value={totalCount}
                onClick={() => setQueueFilter("all")}
              />
            )}
            <DashboardStatTile
              variant="filter"
              className="!w-full"
              isActive={effectiveFilter === "files"}
              icon={t("icon_inventory_2", "inventory_2")}
              label={t("dna_filter_mod_updates", "{Mod} Updates")}
              value={fileConflicts.length}
              onClick={() => setQueueFilter("files")}
            />
            <DashboardStatTile
              variant="filter"
              className="!w-full"
              isActive={effectiveFilter === "settings"}
              icon={t("icon_settings", "settings")}
              label={t("dna_filter_settings_matches", "{Settings} Matches")}
              value={settingsConflicts.length}
              onClick={() => setQueueFilter("settings")}
            />
            <DashboardStatTile
              variant="filter"
              className="!w-full"
              isActive={effectiveFilter === "edge"}
              icon={t("icon_network_wifi", "network_wifi")}
              label={t("dna_filter_edge_overrides", "Edge Network Overrides")}
              value={edgeOverrides.length}
              onClick={() => setQueueFilter("edge")}
            />
          </SidePanelFilterBar>
        )}

        {!isSuccess &&
          (visibleTotalCount === 0 ? (
            <EmptyState
              icon={t("icon_check_circle", "check_circle")}
              title={t("status_conflicts_resolved", "No Pending Matches in Category")}
              subtitle={t(
                "dna_filter_empty_sub",
                "Select another filter category above to review remaining {Vault} collisions."
              )}
            />
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 w-full">
              {visibleFileItems.map((match: any, idx: number) =>
                renderCollisionCard(match, idx, false)
              )}
              {visibleSettingsItems.map((match: any, idx: number) =>
                renderCollisionCard(match, idx, true)
              )}
              {visibleEdgeItems.map((match: any, idx: number) => renderEdgeCard(match, idx))}
            </div>
          ))}

        <EdgeOverrideSidePanel
          isOpen={!!selectedOverrideData}
          onClose={() => {
            setSelectedOverrideData(null);
            setSelectedOverrideName("");
            setSelectedOverrideHash("");
          }}
          data={selectedOverrideData}
          modHash={selectedOverrideHash}
        />
      </div>
    </SidePanel>
  );
}
