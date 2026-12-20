import React, { useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import { useModalStore } from "../store/modalStore";
import { isDesktop } from "../utils/envUtils";
import { notifyOS } from "../utils/notificationHelper";
import {
  canUseAutomatedDirectDownload,
  extractDirectDownloadMirrors,
  resolveExpectedDownloadSha256,
} from "../utils/verifiedDirectDownloadGate";
import {
  SidePanel,
  PanelHeaderGroup,
  PanelHeaderButton,
  ActionButton,
  cleanSearchName,
  getModFallbackUrl,
  getModIcon,
  formatDisplayName,
  HoverTooltip,
  EmptyState,
  ActionPill,
  getHighestVersion,
  SidePanelHeroCard,
  StatBox,
  UniversalGroup,
  VAULT_CHIP_CLASS,
  isScriptExtension,
  openModDossier,
} from "../shared";
import {
  normalizeModGroupTitle,
  extractValidCreator,
  isKnownCreatorName,
  getCachedVaultGroupLookups,
  formatAddonModuleName,
  formatCleanModTitle,
} from "./CommandIncompatiblePanel";

export function groupUpdateMods(rawList: any[]): any[] {
  if (!Array.isArray(rawList) || rawList.length === 0) return [];

  const flatList: any[] = [];
  for (const entry of rawList) {
    if (!entry) continue;
    if (Array.isArray(entry._groupedMods) && entry._groupedMods.length > 0) {
      flatList.push(...entry._groupedMods);
    } else {
      flatList.push(entry);
    }
  }
  if (flatList.length === 0) return [];

  const allVaultMods: any[] = useStore.getState().modList || [];
  const {
    vaultByHash,
    vaultUpdateLookup,
    virtualByFamilyId,
    collectionBySetId,
    parentByDbId,
    vaultFamilyCounts,
    vaultSetCounts,
  } = getCachedVaultGroupLookups(allVaultMods);

  const listFamilyCounts = new Map<string, number>();
  const listSetCounts = new Map<string, number>();

  const enrichedItems = flatList.map((rawItem) => {
    const matchedVault =
      (rawItem?.hash ? vaultByHash.get(String(rawItem.hash).toLowerCase()) : undefined) ||
      vaultUpdateLookup.get(String(rawItem?.name || "").toLowerCase()) ||
      vaultUpdateLookup.get(String(rawItem?.displayName || "").toLowerCase());

    const famIdRaw = String(
      matchedVault?.baseFamilyId ||
        matchedVault?.familyId ||
        rawItem?.baseFamilyId ||
        rawItem?.familyId ||
        ""
    ).split("@")[0];
    if (
      famIdRaw &&
      famIdRaw !== "null" &&
      famIdRaw !== "undefined" &&
      !famIdRaw.startsWith("local_")
    ) {
      listFamilyCounts.set(famIdRaw, (listFamilyCounts.get(famIdRaw) || 0) + 1);
    }

    const setIdRaw = String(rawItem?.setId || matchedVault?.setId || "").trim();
    if (setIdRaw && setIdRaw !== "null" && setIdRaw !== "undefined") {
      listSetCounts.set(setIdRaw, (listSetCounts.get(setIdRaw) || 0) + 1);
    }

    return { rawItem, matchedVault, famIdRaw, setIdRaw };
  });

  const grouped = new Map<string, any>();

  for (const { rawItem, matchedVault, famIdRaw, setIdRaw } of enrichedItems) {
    const hasRealFamily = Boolean(
      famIdRaw &&
        famIdRaw !== "null" &&
        famIdRaw !== "undefined" &&
        !famIdRaw.startsWith("local_") &&
        (virtualByFamilyId.has(famIdRaw) ||
          (vaultFamilyCounts.get(famIdRaw) || 0) > 1 ||
          (listFamilyCounts.get(famIdRaw) || 0) > 1)
    );
    const familyParent = hasRealFamily
      ? virtualByFamilyId.get(famIdRaw) || parentByDbId.get(famIdRaw)
      : null;

    const hasCollectionFolder = Boolean(
      setIdRaw &&
        setIdRaw !== "null" &&
        setIdRaw !== "undefined" &&
        (collectionBySetId.has(setIdRaw) ||
          (vaultSetCounts.get(setIdRaw) || 0) > 1 ||
          (listSetCounts.get(setIdRaw) || 0) > 1)
    );
    const collectionFolder = hasCollectionFolder ? collectionBySetId.get(setIdRaw) : null;

    const resolvedAuthor = extractValidCreator(
      rawItem,
      matchedVault,
      familyParent,
      collectionFolder
    );

    const item = {
      ...(familyParent && !familyParent.isVirtual ? familyParent : {}),
      ...(matchedVault || {}),
      ...rawItem,
      setId: setIdRaw || matchedVault?.setId || rawItem?.setId,
      familyId: matchedVault?.familyId || rawItem?.familyId,
      baseFamilyId: matchedVault?.baseFamilyId || rawItem?.baseFamilyId,
      download_url:
        rawItem.download_url ||
        matchedVault?.download_url ||
        familyParent?.download_url ||
        collectionFolder?.url,
      url:
        rawItem.url ||
        matchedVault?.url ||
        familyParent?.url ||
        collectionFolder?.url,
      image_url:
        rawItem.image_url ||
        rawItem.imageUrl ||
        matchedVault?.image_url ||
        familyParent?.image_url ||
        collectionFolder?.image_url,
      author: resolvedAuthor || rawItem?.author,
    };

    const rawTitle = formatDisplayName(item?.displayName || item?.name || "").trim();
    const twinNormalized = normalizeModGroupTitle(rawTitle) || rawTitle;

    let groupKey: string;
    let displayTitle = twinNormalized;
    let isCollectionGroup = false;

    if (hasRealFamily) {
      groupKey = `__family_${famIdRaw}__`;
      const canonicalParentTitle = familyParent
        ? formatDisplayName(familyParent.displayName || familyParent.name || "").trim()
        : "";
      displayTitle =
        normalizeModGroupTitle(canonicalParentTitle) ||
        canonicalParentTitle ||
        twinNormalized;
    } else if (hasCollectionFolder) {
      groupKey = `__set_${setIdRaw}__`;
      isCollectionGroup = true;
      const colTitle = collectionFolder
        ? formatDisplayName(collectionFolder.displayName || collectionFolder.name || "").trim()
        : "";
      displayTitle = colTitle || twinNormalized;
    } else if (item.communityGroupId) {
      groupKey = `__comm_${item.communityGroupId}__`;
      displayTitle = formatDisplayName(item.communityGroupName || twinNormalized).trim();
    } else {
      groupKey = twinNormalized.toLowerCase();
      displayTitle = twinNormalized;
    }

    if (!grouped.has(groupKey)) {
      grouped.set(groupKey, {
        ...item,
        _isCollectionGroup: isCollectionGroup,
        _groupedTitle: displayTitle,
        _moduleCount: 1,
        _groupedMods: [item],
      });
    } else {
      const existing = grouped.get(groupKey);
      existing._moduleCount = (existing._moduleCount || 1) + 1;
      existing._groupedMods.push(item);
      if (isCollectionGroup) existing._isCollectionGroup = true;
      if (hasRealFamily && String(item.dbId) === famIdRaw) {
        existing._groupedTitle = twinNormalized;
      }
      if (!existing.download_url && item.download_url) existing.download_url = item.download_url;
      if (!existing.url && item.url) existing.url = item.url;
      if (!existing.expected_sha256 && item.expected_sha256) existing.expected_sha256 = item.expected_sha256;
      if (!existing.expectedSha256 && item.expectedSha256) existing.expectedSha256 = item.expectedSha256;
      if (!existing.creator_pubkey && item.creator_pubkey) existing.creator_pubkey = item.creator_pubkey;
      if (!existing.creatorPubkey && item.creatorPubkey) existing.creatorPubkey = item.creatorPubkey;
      if (!existing.mason_id && item.mason_id) existing.mason_id = item.mason_id;
      if (!existing.masons && item.masons) existing.masons = item.masons;
      if (Array.isArray(item.mirrors) && item.mirrors.length > 0 && (!Array.isArray(existing.mirrors) || existing.mirrors.length === 0)) {
        existing.mirrors = item.mirrors;
      }
      if (item.isVerifiedDirectAllowed === true && existing.isVerifiedDirectAllowed !== false) {
        existing.isVerifiedDirectAllowed = true;
      } else if (item.isVerifiedDirectAllowed === false) {
        existing.isVerifiedDirectAllowed = false;
      }
      if (!isKnownCreatorName(existing.author) && isKnownCreatorName(item.author)) {
        existing.author = item.author;
      }
      if (!existing.newVersion && item.newVersion) existing.newVersion = item.newVersion;
      if (
        (!existing.version ||
          String(existing.version).toLowerCase() === "v.local" ||
          String(existing.version).toLowerCase() === "vlocal") &&
        item.version &&
        String(item.version).toLowerCase() !== "v.local" &&
        String(item.version).toLowerCase() !== "vlocal"
      ) {
        existing.version = item.version;
      }
    }
  }

  // Second pass: merge prefix-based Addons/Modules and equal-normalized-title twins into their parent mod card
  const entries = Array.from(grouped.values());
  const mergedOut = new Set<number>();

  for (let i = 0; i < entries.length; i++) {
    if (mergedOut.has(i)) continue;
    const parent = entries[i];
    const pTitle = String(parent._groupedTitle || "").trim();
    if (pTitle.length < 5) continue;
    const pLower = pTitle.toLowerCase();
    const pNorm = normalizeModGroupTitle(pTitle).toLowerCase();

    for (let j = 0; j < entries.length; j++) {
      if (i === j || mergedOut.has(j)) continue;
      const candidate = entries[j];
      const cTitle = String(candidate._groupedTitle || "").trim();
      const cLower = cTitle.toLowerCase();
      const cNorm = normalizeModGroupTitle(cTitle).toLowerCase();

      const isEqualTwin = Boolean(pNorm.length >= 4 && pNorm === cNorm);
      const isPrefixAddon =
        isEqualTwin ||
        (cLower.length > pLower.length &&
          cLower.startsWith(pLower) &&
          /^(\s*[-:–_(\[]|\s+(addon|add-on|module|pack|part|script|scripts)\b)/i.test(
            cTitle.slice(pTitle.length)
          ));

      if (isPrefixAddon) {
        mergedOut.add(j);
        parent._moduleCount = (parent._moduleCount || 1) + (candidate._moduleCount || 1);
        parent._groupedMods.push(...(candidate._groupedMods || [candidate]));
        if (!parent.newVersion && candidate.newVersion) parent.newVersion = candidate.newVersion;
        if (!isKnownCreatorName(parent.author) && isKnownCreatorName(candidate.author)) {
          parent.author = candidate.author;
        }
      }
    }
  }

  return entries.filter((_, idx) => !mergedOut.has(idx));
}

function extractUpdateModuleContext(primary: any, groupedMods: any[]) {
  const seen = new Set<string>();
  const installedFiles: string[] = [];
  for (const gm of groupedMods) {
    const rawPath = String(gm?._originalSetName || gm?.name || "").replace(/\\/g, "/").trim();
    if (!rawPath) continue;
    const leaf = rawPath.split("/").filter(Boolean).pop() || rawPath;
    const key = leaf.toLowerCase();
    if (leaf && !seen.has(key)) {
      seen.add(key);
      installedFiles.push(leaf);
    }
  }
  const firstSeg = String(primary?.name || groupedMods[0]?.name || "")
    .replace(/\\/g, "/")
    .split("/")[0]
    ?.trim();
  const targetFolder = firstSeg && !firstSeg.includes(".") ? firstSeg : null;
  return { installedFiles, targetFolder };
}

export function UpdateModCard({ update, handleOpenUrl, t, activeGameSchema }: any) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [isDirectDownloading, setIsDirectDownloading] = useState(false);
  const showImages = useStore((state: any) => state.showImages);
  const image =
    showImages &&
    (update.image_url || update.imageUrl) &&
    String(update.image_url || update.imageUrl) !== "null" &&
    String(update.image_url || update.imageUrl).trim() !== ""
      ? update.image_url || update.imageUrl
      : undefined;

  const groupedMods: any[] =
    Array.isArray(update._groupedMods) && update._groupedMods.length > 0
      ? update._groupedMods
      : [update];

  const rawTitle = update._groupedTitle || formatDisplayName(update.displayName || update.name);
  const title = formatCleanModTitle(rawTitle) || rawTitle;
  const resolvedFallbackUrl = getModFallbackUrl(
    title || update.name || "",
    update.hash,
    activeGameSchema,
    { url: update.url || update.download_url }
  );
  const rawExplicitUrl = String(update.download_url || update.url || "").trim();
  const resolvedExpectedSha = resolveExpectedDownloadSha256(update, {
    activeGameSchema,
    isUpdate: true,
  });
  const resolvedMirrors = extractDirectDownloadMirrors(update);
  const isVerifiedDirectAllowed =
    typeof update.isVerifiedDirectAllowed === "boolean"
      ? update.isVerifiedDirectAllowed
      : canUseAutomatedDirectDownload(update, {
          activeGameSchema,
          isUpdate: true,
        });
  const hasDirectHttpsUrl =
    isDesktop() && Boolean(rawExplicitUrl) && isVerifiedDirectAllowed;
  const directTargetUrl = update.url || resolvedFallbackUrl || update.download_url;
  const modIcon = getModIcon(update, activeGameSchema, t);

  const hasRealVersion = Boolean(
    update.version &&
      String(update.version).trim() !== "" &&
      String(update.version).toLowerCase() !== "v.local" &&
      String(update.version).toLowerCase() !== "vlocal" &&
      String(update.version).toLowerCase() !== "local" &&
      String(update.version).toLowerCase() !== "unknown"
  );
  const cleanInstalledVer = hasRealVersion
    ? String(update.version).replace(/^v\.?/i, "").trim()
    : null;
  const cleanNewVer = update.newVersion
    ? String(update.newVersion).replace(/^v\.?/i, "").trim()
    : null;

  const validCreator = extractValidCreator(update, ...groupedMods);
  const hasScriptFile = groupedMods.some((gm) =>
    isScriptExtension(String(gm?.name || gm?._originalSetName || ""), activeGameSchema)
  );
  const fallbackTypeLabel = hasScriptFile
    ? t("type_script", "Script")
    : t("type_package", "Module");

  const openUpdateTarget = async (e?: React.MouseEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (hasDirectHttpsUrl) {
      if (isDirectDownloading) return;
      setIsDirectDownloading(true);
      try {
        const rawRes = await invoke<string>("download_and_ingest_direct_artifact", {
          url: rawExplicitUrl,
          expectedSha256: resolvedExpectedSha || null,
          targetFolder: null,
          forceReplace: true,
          suggestedFileName: null,
          mirrors: resolvedMirrors.length > 0 ? resolvedMirrors : null,
        });
        let parsed: any = null;
        try {
          parsed = JSON.parse(rawRes);
        } catch {}
        if (parsed?.__fomod_wizard && parsed?.plan) {
          useModalStore.getState().enqueueInstallerWizard(parsed.plan);
        } else {
          const doneMsg = t(
            "edge_direct_download_complete_msg",
            "{name} was downloaded, scanned, and installed into your {Vault}."
          ).replace("{name}", title);
          notifyOS(t("update_complete_title", "{Mod} Updated"), doneMsg, "SYSTEM");
          useStore.getState().pushStatus(doneMsg, "success");
          window.dispatchEvent(new CustomEvent("sanctuary-trigger-radar-sweep"));
        }
        return;
      } catch (err) {
        const msg = String(err || "");
        if (msg.includes("SHA256_MISMATCH")) {
          const mismatchMsg = t(
            "edge_dl_sha256_mismatch_msg",
            "Downloaded {mod} archive failed SHA-256 verification and was discarded."
          );
          notifyOS(
            t("edge_dl_sha256_mismatch_title", "Integrity Verification Failed"),
            mismatchMsg,
            "MALWARE_ALERT"
          );
          useStore.getState().pushStatus(mismatchMsg, "error");
          return;
        }
        if (
          msg.includes("MALWARE") ||
          msg.includes("DNA_MATCH") ||
          msg.includes("SETTINGS_CONFLICT")
        ) {
          return;
        }
        // HTML login/CAPTCHA gates or HTTP/network errors seamlessly fall back to browser view
        handleOpenUrl(rawExplicitUrl);
        return;
      } finally {
        setIsDirectDownloading(false);
      }
    }

    const targetUrl =
      directTargetUrl ||
      `https://www.google.com/search?q=${encodeURIComponent(
        useStore.getState().activeGameSchema?.display_name || "Mod"
      )}+${encodeURIComponent(
        cleanSearchName(title || update.name || "", useStore.getState().activeGameSchema)
      )}`;
    const mStore = useModalStore.getState();
    const isLockdownActive =
      typeof document !== "undefined" &&
      document.body.classList.contains("sa-malware-lockdown");
    if (isDesktop() && mStore.useInternalBrowser && !isLockdownActive && targetUrl) {
      const { installedFiles, targetFolder } = extractUpdateModuleContext(update, groupedMods);
      mStore.startGuidedBrowserQueue([
        {
          id: String(update.hash || update.dbId || title || update.name),
          name: title,
          author: validCreator ? formatCleanModTitle(validCreator) : undefined,
          url: targetUrl,
          hash: update.hash || undefined,
          installedVersion: cleanInstalledVer || undefined,
          version: cleanNewVer || cleanInstalledVer || undefined,
          icon: modIcon,
          moduleCount: groupedMods.length > 1 ? groupedMods.length : undefined,
          installedFiles,
          targetFolder,
          isUpdate: true,
          status: "pending",
        },
      ]);
      mStore.setIsSideBrowserOpen(true);
      return;
    }
    handleOpenUrl(targetUrl);
  };

  const highestGameVer =
    Array.isArray(update.compatible_versions) && update.compatible_versions.length > 0
      ? getHighestVersion(update.compatible_versions)
      : update.newGameVersion || null;

  return (
    <div
      onClick={() =>
        openModDossier(
          groupedMods.length > 1
            ? {
                ...update,
                displayName: title || update._groupedTitle || update.displayName || update.name,
                isVirtual: true,
                flavors: groupedMods,
              }
            : update
        )
      }
      className={`glass-panel rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_22%,transparent)] flex flex-col justify-between gap-3 transition-all duration-200 cursor-pointer relative ${
        isExpanded && groupedMods.length > 1 ? "sm:col-span-2" : ""
      }`}
    >
      {/* Top Tier: Full-Width Icon Well + Title/Creator Identity */}
      <div className="flex items-center gap-3 min-w-0 w-full">
        {image ? (
          <div className="w-10 h-10 rounded-xl overflow-hidden shrink-0 border border-[color-mix(in_srgb,var(--text)_12%,transparent)]">
            <img src={image} alt={title} className="w-full h-full object-cover" />
          </div>
        ) : (
          <div className="w-10 h-10 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] text-[var(--accent)] flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined !text-[20px]">{modIcon}</span>
          </div>
        )}

        <div className="flex flex-col gap-0.5 min-w-0 flex-1">
          <div className="relative group/updtitle flex items-center min-w-0 w-fit max-w-full">
            <span className="text-sm font-black text-[var(--text)] tracking-tight leading-snug truncate">
              {title}
            </span>
            <HoverTooltip
              className="z-[100]"
              title={title}
              icon={modIcon}
            />
          </div>

          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--subtext)] min-w-0">
            <span className="truncate opacity-85">
              {validCreator ? formatCleanModTitle(validCreator) : fallbackTypeLabel}
            </span>
            {groupedMods.length > 1 && (
              <>
                <span className="opacity-40 shrink-0">•</span>
                <span className="opacity-85 shrink-0">
                  {groupedMods.length} {t("badge_modules_count", "Modules")}
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Bottom Telemetry & Action Bar */}
      <div className="pt-2.5 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className={`no-text-case relative group/updchip ${VAULT_CHIP_CLASS} font-mono`}>
            <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
              {t("icon_new_releases", "new_releases")}
            </span>
            {cleanInstalledVer && cleanNewVer ? (
              <>
                <span className="text-[var(--subtext)]">v{cleanInstalledVer} &rarr; </span>
                <span>v{cleanNewVer}</span>
              </>
            ) : cleanNewVer ? (
              <span>v{cleanNewVer}</span>
            ) : cleanInstalledVer ? (
              <span>v{cleanInstalledVer}</span>
            ) : (
              <span>{t("btn_update", "Update")}</span>
            )}
            <HoverTooltip
              className="z-[100] !left-0 !translate-x-0"
              title={t("btn_update", "Update")}
              icon={t("icon_new_releases", "new_releases")}
              variant="accent"
              description={
                <div className="flex flex-col gap-0.5 text-left font-mono text-[11px]">
                  {cleanInstalledVer && (
                    <div>
                      <span className="opacity-70">{t("installed", "Installed")}:</span>{" "}
                      <span className="font-bold text-[var(--text)]">v{cleanInstalledVer}</span>
                    </div>
                  )}
                  {cleanNewVer && (
                    <div>
                      <span className="opacity-70">{t("latest", "Latest")}:</span>{" "}
                      <span className="font-bold text-[var(--accent)]">v{cleanNewVer}</span>
                    </div>
                  )}
                  {highestGameVer && highestGameVer !== "Unknown" && (
                    <div>
                      <span className="opacity-70">{t("required", "Required")}:</span>{" "}
                      <span className="font-bold text-[var(--text)]">{highestGameVer}</span>
                    </div>
                  )}
                </div>
              }
            />
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0 ml-auto">
          {groupedMods.length > 1 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsExpanded((prev) => !prev);
              }}
              className={`relative group/actionbtn w-7 h-7 rounded-lg glass-surface border flex items-center justify-center transition-all cursor-pointer shrink-0 ${
                isExpanded
                  ? "border-[color-mix(in_srgb,var(--accent)_45%,transparent)] text-[var(--accent)]"
                  : "border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--accent)_45%,transparent)] text-[var(--subtext)] hover:text-[var(--accent)]"
              }`}
            >
              <span className="material-symbols-outlined !text-[15px]">
                {t("icon_account_tree", "account_tree")}
              </span>
              <HoverTooltip
                className="z-[100] !right-0 !translate-x-0 !left-auto"
                title={`${groupedMods.length} ${t("badge_modules_count", "Modules")}`}
                icon={t("icon_account_tree", "account_tree")}
              />
            </button>
          )}

          <button
            type="button"
            disabled={isDirectDownloading}
            onClick={openUpdateTarget}
            className="relative group/actionbtn w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--accent)_45%,transparent)] text-[var(--subtext)] hover:text-[var(--accent)] flex items-center justify-center transition-all shrink-0 cursor-pointer disabled:opacity-60 disabled:cursor-wait"
          >
            <span
              className={`material-symbols-outlined !text-[15px] ${
                isDirectDownloading ? "animate-spin" : ""
              }`}
            >
              {isDirectDownloading
                ? t("icon_progress_activity", "progress_activity")
                : hasDirectHttpsUrl
                  ? t("icon_download", "download")
                  : t("icon_open_in_new", "open_in_new")}
            </span>
            <HoverTooltip
              className="z-[100] !right-0 !translate-x-0 !left-auto"
              title={
                hasDirectHttpsUrl
                  ? t("btn_update", "Update")
                  : t("edge_open_download_page", "Open Source")
              }
              icon={
                hasDirectHttpsUrl
                  ? t("icon_download", "download")
                  : t("icon_update", "update")
              }
              variant="accent"
            />
          </button>
        </div>
      </div>

      {/* Compact Recessed Linked Modules Drawer */}
      {isExpanded && groupedMods.length > 1 && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="pt-2.5 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] animate-in fade-in slide-in-from-top-1 duration-200 cursor-default"
        >
          <div className="max-h-[196px] overflow-y-auto custom-scrollbar pr-1">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            {groupedMods.map((gm: any, gIdx: number) => {
              const gmName =
                formatAddonModuleName(gm, activeGameSchema) ||
                formatDisplayName(gm.displayName || gm.name);
              const isScript = isScriptExtension(
                String(gm?.name || gm?._originalSetName || ""),
                activeGameSchema
              );
              return (
                <div
                  key={`${gm.name || gIdx}-${gIdx}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    openModDossier(gm);
                  }}
                  className="glass-surface rounded-lg px-3 py-2 border border-[color-mix(in_srgb,var(--text)_8%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_18%,transparent)] flex items-center justify-between gap-2 cursor-pointer transition-all"
                >
                  <div className="relative group/gmtitle flex items-center gap-2 min-w-0 flex-1">
                    <span className="material-symbols-outlined !text-[14px] text-[var(--accent)] shrink-0">
                      {isScript
                        ? t("icon_terminal", "terminal")
                        : t("icon_deployed_code", "deployed_code")}
                    </span>
                    <span className="text-xs font-bold text-[var(--text)] truncate">
                      {gmName}
                    </span>
                    <HoverTooltip
                      className="z-[100]"
                      title={gmName}
                      icon={
                        isScript
                          ? t("icon_terminal", "terminal")
                          : t("icon_deployed_code", "deployed_code")
                      }
                    />
                  </div>
                  <span className="text-[10px] font-semibold text-[var(--subtext)] opacity-70 shrink-0">
                    {isScript
                      ? t("type_script", "Script")
                      : t("type_package", "Module")}
                  </span>
                </div>
              );
            })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function UpdatesSidePanel({
  isOpen,
  onClose,
  activeUpdates,
  handleOpenUrl,
}: any) {
  const { t } = useLexicon();
  const activeGameSchema = useStore((state: any) => state.activeGameSchema);
  const [searchQuery, setSearchQuery] = useState("");
  const [isUpdatingAll, setIsUpdatingAll] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<{
    completed: number;
    total: number;
    currentName: string;
  } | null>(null);

  const groupedUpdates = useMemo(() => groupUpdateMods(activeUpdates || []), [activeUpdates]);

  const filteredUpdates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return groupedUpdates;
    return groupedUpdates.filter((u: any) => {
      const title = String(u._groupedTitle || u.displayName || u.name || "").toLowerCase();
      const author = String(u.author || "").toLowerCase();
      return title.includes(q) || author.includes(q);
    });
  }, [groupedUpdates, searchQuery]);

  const buildGuidedQueueEntry = (u: any, idx: number, overrideUrl?: string) => {
    const groupedMods: any[] =
      Array.isArray(u?._groupedMods) && u._groupedMods.length > 0 ? u._groupedMods : [u];
    const rawTitle = u?._groupedTitle || formatDisplayName(u?.displayName || u?.name || "");
    const title = formatCleanModTitle(rawTitle) || rawTitle || "Unknown Artifact";
    const validCreator = extractValidCreator(u, ...groupedMods);
    const modIcon = getModIcon(u, activeGameSchema, t);
    const hasRealVersion = Boolean(
      u?.version &&
        String(u.version).trim() !== "" &&
        !/^(v\.?local|local|unknown)$/i.test(String(u.version).trim())
    );
    const cleanInstalledVer = hasRealVersion
      ? String(u.version).replace(/^v\.?/i, "").trim()
      : undefined;
    const cleanNewVer = u?.newVersion
      ? String(u.newVersion).replace(/^v\.?/i, "").trim()
      : undefined;
    const resolvedFallbackUrl = getModFallbackUrl(
      title || u?.name || "",
      u?.hash,
      activeGameSchema,
      { url: u?.download_url || u?.url }
    );
    const targetUrl =
      overrideUrl ||
      u?.download_url ||
      u?.url ||
      resolvedFallbackUrl ||
      `https://www.google.com/search?q=${encodeURIComponent(
        activeGameSchema?.display_name || "Mod"
      )}+${encodeURIComponent(cleanSearchName(title || u?.name || "", activeGameSchema))}`;
    const { installedFiles, targetFolder } = extractUpdateModuleContext(u, groupedMods);
    return {
      id: String(u?.hash || u?.dbId || `${title}_${idx}`),
      name: title,
      author: validCreator ? formatCleanModTitle(validCreator) : undefined,
      url: targetUrl,
      hash: u?.hash || undefined,
      installedVersion: cleanInstalledVer,
      version: cleanNewVer || cleanInstalledVer || undefined,
      icon: modIcon,
      moduleCount: groupedMods.length > 1 ? groupedMods.length : undefined,
      installedFiles,
      targetFolder,
      isUpdate: true,
      status: "pending" as const,
    };
  };

  const handleSmartUpdateAll = async () => {
    if (isUpdatingAll || filteredUpdates.length === 0) return;

    if (!isDesktop()) {
      const firstEntry = buildGuidedQueueEntry(filteredUpdates[0], 0);
      if (firstEntry.url) handleOpenUrl(firstEntry.url);
      return;
    }

    const directBatchItems: any[] = [];
    const browserGuidedItems: ReturnType<typeof buildGuidedQueueEntry>[] = [];

    filteredUpdates.forEach((u: any, idx: number) => {
      const entry = buildGuidedQueueEntry(u, idx, u?.url || undefined);
      const rawExplicitUrl = String(u?.download_url || u?.url || "").trim();
      const expectedSha = resolveExpectedDownloadSha256(u, {
        activeGameSchema,
        isUpdate: true,
      });
      const mirrors = extractDirectDownloadMirrors(u);
      const canDirectFetch =
        Boolean(rawExplicitUrl) &&
        (typeof u?.isVerifiedDirectAllowed === "boolean"
          ? u.isVerifiedDirectAllowed
          : canUseAutomatedDirectDownload(u, {
              activeGameSchema,
              isUpdate: true,
            }));
      if (canDirectFetch) {
        directBatchItems.push({
          id: entry.id,
          name: entry.name,
          download_url: rawExplicitUrl,
          fallback_url: entry.url,
          expected_sha256: expectedSha || null,
          target_folder: entry.targetFolder,
          force_replace: false,
          fomod_selections: null,
          hidden_files: null,
          mirrors: mirrors.length > 0 ? mirrors : null,
          verified_direct_allowed: true,
          _guidedFallback: entry,
        });
      } else {
        browserGuidedItems.push(entry);
      }
    });

    // Fast-path: If all updates are creator web pages (0 direct binary archives), open Guided Browser Queue immediately with 0ms delay
    if (directBatchItems.length === 0) {
      if (browserGuidedItems.length > 0) {
        const mStore = useModalStore.getState();
        mStore.startGuidedBrowserQueue(browserGuidedItems);
        mStore.setIsSideBrowserOpen(true);
        onClose?.();
      }
      return;
    }

    setIsUpdatingAll(true);
    setUpdateProgress({
      completed: 0,
      total: directBatchItems.length,
      currentName: directBatchItems[0]?.name || "",
    });
    let unlisten: (() => void) | undefined;
    try {
      unlisten = await listen<{
        completed?: number;
        total?: number;
        current_name?: string;
      }>("blueprint-hydration-progress", (ev) => {
        setUpdateProgress({
          completed: Number(ev.payload?.completed || 0),
          total: Number(ev.payload?.total || directBatchItems.length),
          currentName: String(ev.payload?.current_name || ""),
        });
      });

      const report = await invoke<{
        hydrated_ids: string[];
        wizard_plans: any[];
        gated_browser_items: { id: string; name: string; url: string; reason: string }[];
        failed_items: { id: string; name: string; reason: string }[];
      }>("hydrate_blueprint_lockfile_batch", {
        items: directBatchItems.map(({ _guidedFallback, ...payload }) => payload),
        configDeltas: null,
        concurrency: 4,
      });

      const mStore = useModalStore.getState();
      if (Array.isArray(report?.wizard_plans)) {
        for (const wp of report.wizard_plans) {
          mStore.enqueueInstallerWizard(wp);
        }
      }

      if (report?.hydrated_ids?.length > 0) {
        const doneMsg = t(
          "edge_batch_update_complete_msg",
          "Updated {count} {mods} into your {Vault}."
        ).replace("{count}", String(report.hydrated_ids.length));
        notifyOS(t("update_complete_title", "{Mod} Updated"), doneMsg, "SYSTEM");
        useStore.getState().pushStatus(doneMsg, "success");
        window.dispatchEvent(new CustomEvent("sanctuary-trigger-radar-sweep"));
      }
      if (report?.failed_items?.length > 0) {
        useStore
          .getState()
          .pushStatus(
            `${t("edge_dl_sha256_mismatch_title", "Integrity Verification Failed")}: ${report.failed_items.length}`,
            "error"
          );
      }

      const fallbackById = new Map(
        directBatchItems.map((it) => [it.id, it._guidedFallback])
      );
      const gatedFromDirect = (report?.gated_browser_items || []).map((g) => {
        const fb = fallbackById.get(g.id);
        return fb
          ? { ...fb, url: g.url || fb.url }
          : {
              id: g.id,
              name: g.name,
              url: g.url,
              isUpdate: true,
              status: "pending" as const,
            };
      });

      const failedFallbackForBrowser = (report?.failed_items || [])
        .filter((f) => f && f.reason !== "MALWARE")
        .map((f) => {
          const fb = fallbackById.get(f.id);
          return fb && /^https?:\/\//i.test(String(fb.url || "")) ? fb : null;
        })
        .filter(Boolean) as any[];

      const seenGuidedIds = new Set<string>();
      const combinedGuided = [
        ...gatedFromDirect,
        ...failedFallbackForBrowser,
        ...browserGuidedItems,
      ].filter((item) => {
        if (!item || !item.url) return false;
        const key = String(item.id || item.url);
        if (seenGuidedIds.has(key)) return false;
        seenGuidedIds.add(key);
        return true;
      });

      const hasStagedAutoDownloads = (report?.hydrated_ids?.length || 0) > 0;
      if (combinedGuided.length > 0) {
        mStore.enqueueOrStartGuidedBrowserQueue(combinedGuided, {
          deferForIntercept: hasStagedAutoDownloads,
        });
        onClose?.();
      } else if (hasStagedAutoDownloads) {
        onClose?.();
      }
    } catch (err: any) {
      useStore.getState().pushStatus(String(err?.message || err), "error");
    } finally {
      unlisten?.();
      setIsUpdatingAll(false);
      setUpdateProgress(null);
    }
  };

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={t("updates_modal_title", "Updates")}
      subtitle={t("updates_summary_desc", "New versions are available for the following {mods} in your active profile.")}
      icon={t("icon_update", "update")}
      iconColorClass="text-[var(--accent)]"
      widthClass="w-[90vw] md:w-[760px]"
      headerActions={
        filteredUpdates.length > 0 && isDesktop() ? (
          <PanelHeaderGroup>
            <PanelHeaderButton
              icon={
                isUpdatingAll
                  ? t("icon_progress_activity", "progress_activity")
                  : t("icon_system_update_alt", "system_update_alt")
              }
              tooltip={t("btn_update_all", "Update All ({0})").replace(
                "{0}",
                String(filteredUpdates.length)
              )}
              variant="accent"
              onClick={() => void handleSmartUpdateAll()}
            />
          </PanelHeaderGroup>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
        <SidePanelHeroCard
          icon={t("icon_update", "update")}
          overline={t("updates_modal_title", "Updates")}
          title={
            groupedUpdates.length > 0
              ? t("updates_det", "{Mod} Updates Detected")
              : t("no_updates", "All Mods Up to Date")
          }
          description={t(
            "updates_smart_flow_desc",
            "Direct releases install automatically; creator-hosted pages open in a guided queue that auto-imports each download."
          )}
          badge={`${groupedUpdates.length} ${t("term_mods", "Items")}`}
          badgeIcon={t("icon_update", "update")}
          variant={groupedUpdates.length > 0 ? "accent" : "success"}
        >
          <div className="flex flex-col gap-3 pt-1">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <StatBox
                label={t("updates_avail", "Updates Available")}
                value={groupedUpdates.length}
                icon={t("icon_update", "update")}
                iconColorClass="text-[var(--accent)]"
              />
              <StatBox
                label={t("card_files_linked", "Linked Files")}
                value={(activeUpdates || []).length}
                icon={t("icon_inventory_2", "inventory_2")}
                iconColorClass="text-[var(--accent)]"
              />
            </div>
            {updateProgress && (
              <div className="glass-surface rounded-xl p-3 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-5 h-5 flex items-center justify-center shrink-0 text-[var(--accent)]">
                      <span className="material-symbols-outlined !text-[16px] animate-spin">
                        {t("icon_progress_activity", "progress_activity")}
                      </span>
                    </span>
                    <span className="text-xs font-bold text-[var(--text)] truncate">
                      {updateProgress.currentName || t("loading", "Loading...")}
                    </span>
                  </div>
                  <span className={`${VAULT_CHIP_CLASS} font-mono shrink-0`}>
                    <span>
                      {updateProgress.completed} / {updateProgress.total}
                    </span>
                  </span>
                </div>
                <div className="w-full h-2 rounded-full p-[1.5px] bg-[color-mix(in_srgb,var(--text)_8%,transparent)] border border-[color-mix(in_srgb,var(--text)_10%,transparent)] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[color-mix(in_srgb,var(--accent)_65%,transparent)] to-[var(--accent)] transition-all duration-300"
                    style={{
                      width: `${Math.max(
                        6,
                        Math.round(
                          (updateProgress.completed / Math.max(1, updateProgress.total)) * 100
                        )
                      )}%`,
                    }}
                  />
                </div>
              </div>
            )}
            {filteredUpdates.length > 0 && isDesktop() && (
              <div className="flex items-center justify-end ml-auto w-full pt-1">
                <ActionButton
                  variant="accent"
                  disabled={isUpdatingAll}
                  icon={
                    isUpdatingAll
                      ? t("icon_progress_activity", "progress_activity")
                      : t("icon_system_update_alt", "system_update_alt")
                  }
                  label={t("btn_update_all", "Update All ({0})").replace(
                    "{0}",
                    String(filteredUpdates.length)
                  )}
                  onClick={() => void handleSmartUpdateAll()}
                />
              </div>
            )}
          </div>
        </SidePanelHeroCard>

        {groupedUpdates.length > 0 && (
          <ActionPill
            searchQuery={searchQuery}
            setSearchQuery={setSearchQuery}
            searchPlaceholder={t("nav_search", "Search...")}
          />
        )}

        {filteredUpdates.length > 0 ? (
          <UniversalGroup
            title={`${t("updates_avail", "Updates Available")} (${filteredUpdates.length})`}
            icon={t("icon_update", "update")}
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full">
              {filteredUpdates.map((update: any) => (
                <UpdateModCard
                  key={update._groupedTitle || update.hash || update.name}
                  update={update}
                  handleOpenUrl={handleOpenUrl}
                  t={t}
                  activeGameSchema={activeGameSchema}
                />
              ))}
            </div>
          </UniversalGroup>
        ) : (
          <EmptyState
            icon={t("icon_check_circle", "check_circle")}
            title={t("no_updates", "All Mods Up to Date")}
          />
        )}
      </div>
    </SidePanel>
  );
}
