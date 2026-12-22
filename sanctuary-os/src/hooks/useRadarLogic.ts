import { isDesktop } from "../utils/envUtils";
import { useShallow } from "zustand/react/shallow";
import { useStore } from "../store";
import { useLexicon } from "../LexiconContext";
import { invoke } from "@tauri-apps/api/core";
import {
  supabase,
  supabaseAuth,
  getActiveGameClient,
  submitThreatManifestToSpoke,
  deriveDomainSaltedSpokeHwid,
  insertSpokeDomainSaltedHardwareBan,
  isStandaloneOrExternalActive,
} from "../supabase";
import {
  getExtensionRegex,
  isScriptExtension,
  isConfigOrCompanionExtension,
  formatDisplayName,
  toHighlanderSlotSlug,
  getKnownDlcCatalog,
  applyUserDlcOverrides,
  recordDetectedPhysicalDlc,
  extractMaskedDlcFromLaunchArgs,
} from "../shared";
import { hashString } from "../lib/cryptoUtils";
import { useState, useEffect, useRef } from "react";
import { useModalStore } from "../store/modalStore";
import { notifyOS } from "../utils/notificationHelper";
import { precomputeBlueprintConflicts } from "./usePlaySetLogic";
import { ensureBlueprintRadarCacheFresh } from "./playset/conflictPrecomputer";
import { syncDesktopCompanionRadarSnapshot } from "../utils/stagingCrypto";
import { resolveComplianceHashTiers, getCachedComplianceHashTiers, normalizeComplianceHash } from "../utils/complianceHashTiers";

import { buildRadarPhysicalMods } from "./radar/radarSweepHelpers";
import {
  getUngroupedGroupKeys,
  LOCAL_UNGROUP_CHANGED_EVENT,
} from "../utils/localUngroupedCollections";
import {
  isStrictTier0VerifiedNexusMod,
  isValidEnrolledEdgeManifestUrl,
} from "../utils/modSyncAndStatus";
const recentlyShreddedSet = new Set<string>();

function computeWorkspaceGroupingSignature(wsId?: string | null): string {
  const cleanWs = String(wsId || "default").trim() || "default";
  const ungrouped = Array.from(getUngroupedGroupKeys(cleanWs)).sort();
  let folderEntries: string[] = [];
  if (typeof localStorage !== "undefined") {
    try {
      const rawSets = JSON.parse(
        localStorage.getItem(`sanctuary_${cleanWs}_playsets`) || "[]"
      );
      if (Array.isArray(rawSets)) {
        folderEntries = rawSets
          .filter(
            (s: any) =>
              s &&
              s.id &&
              (String(s.id).startsWith("f_") || String(s.id).startsWith("local_")) &&
              Array.isArray(s.items) &&
              !Array.isArray(s.mods)
          )
          .map((s: any) => {
            const itemsSig = [...s.items].map(String).sort().join(",");
            return `${s.id}:${String(s.name || "").trim()}:${Boolean(s.isCollection)}:[${itemsSig}]`;
          })
          .sort();
      }
    } catch {}
  }
  return JSON.stringify({ v: 2, u: ungrouped, f: folderEntries });
}

export const RADAR_CLOUD_SYNC_TTL_MS = 20 * 60 * 1000;
export const NET_UPDATES_BOOT_SYNC_TTL_MS = 10 * 60 * 1000;

export function canReuseHydratedVaultMasterCache(
  hydratedModList: any[],
  scannedLocalMods: any[],
  lastCloudSyncEpochMs: number,
  nowMs: number,
  ttlMs: number = RADAR_CLOUD_SYNC_TTL_MS
): boolean {
  if (!Array.isArray(hydratedModList) || hydratedModList.length === 0) return false;
  if (!Array.isArray(scannedLocalMods) || scannedLocalMods.length === 0) return false;
  if (!(lastCloudSyncEpochMs > 0) || nowMs - lastCloudSyncEpochMs >= ttlMs) return false;

  let hasSyncedFlag = false;
  const hydratedPhysicalHashes = new Set<string>();
  for (let i = 0; i < hydratedModList.length; i++) {
    const item = hydratedModList[i];
    if (!item) continue;
    if (item.isSynced !== undefined) hasSyncedFlag = true;
    if (!item.isVirtual && item.hash) {
      hydratedPhysicalHashes.add(String(item.hash));
    }
    if (Array.isArray(item.flavors)) {
      for (let j = 0; j < item.flavors.length; j++) {
        const fl = item.flavors[j];
        if (fl?.hash && !fl?.isVirtual) {
          hydratedPhysicalHashes.add(String(fl.hash));
        }
      }
    }
  }
  if (!hasSyncedFlag || hydratedPhysicalHashes.size === 0) return false;

  const scannedHashes = new Set<string>();
  for (let i = 0; i < scannedLocalMods.length; i++) {
    const m = scannedLocalMods[i];
    if (!m?.hash) return false;
    if (
      Number(m.compliance_tier) >= 8 ||
      String(m.status || "").toUpperCase().includes("QUARANTINED") ||
      String(m.status || "").includes("EVASION")
    ) {
      return false;
    }
    const h = String(m.hash);
    if (!hydratedPhysicalHashes.has(h)) return false;
    scannedHashes.add(h);
  }

  return scannedHashes.size === hydratedPhysicalHashes.size;
}

export function markQuarantineFileShredded(filename: string) {
  if (!filename) return;
  const base = filename.split(/[\\/]/).pop() || filename;
  recentlyShreddedSet.add(base);
  recentlyShreddedSet.add(filename);
  setTimeout(() => {
    recentlyShreddedSet.delete(base);
    recentlyShreddedSet.delete(filename);
  }, 3000);
}

export function useRadarLogic(checkNetworkUpdates: (currentModList: any[], isManualSweep?: boolean) => Promise<void>) {
  const {
    setQuarantineList,
    setShelterContents,
    ownedDLC,
    setOwnedDLC,
    maskedDLC,
    setMaskedDLC,
    setModList,
    activeGameSchema,
    session,
    selectedVersion,
    setStatus,
    setScanProgress,
  } = useStore(
    useShallow((s) => ({
      setQuarantineList: s.setQuarantineList,
      setShelterContents: s.setShelterContents,
      ownedDLC: s.ownedDLC,
      setOwnedDLC: s.setOwnedDLC,
      maskedDLC: s.maskedDLC,
      setMaskedDLC: s.setMaskedDLC,
      setModList: s.setModList,
      activeGameSchema: s.activeGameSchema,
      session: s.session,
      selectedVersion: s.selectedVersion,
      setStatus: s.setStatus,
      setScanProgress: s.setScanProgress,
    }))
  );
  const setScoutQueue = useModalStore((s) => s.setScoutQueue);
  const [malwareAlert, setMalwareAlert] = useState<any[]>([]);
  const { t } = useLexicon();
  const pendingSilentResweepRef = useRef(false);

  async function fetchVault(): Promise<any[]> {
    if (!isDesktop()) return [];
    const [rawQDetails, sList] = await Promise.all([
      invoke<any[]>("get_quarantine_details").catch(() => []),
      invoke<string[]>("get_shelter_list").catch(() => []),
    ]);
    const filteredDetails = (rawQDetails || []).filter(
      (d) =>
        d?.name &&
        !String(d.name).startsWith(".shredding_") &&
        !recentlyShreddedSet.has(d.name) &&
        !d?.manifest?.quarantined_file_shredded
    );
    const qList = filteredDetails.map((d) => d.name);
    setQuarantineList(qList);
    setShelterContents(sList || []);

    if (filteredDetails.length > 0) {
      const enrichedItems = await Promise.all(
        filteredDetails.map(async (detail) => {
          const q = detail.name;
          const parsed = detail.manifest || null;
          let volatileOrig: string | null = null;
          try {
            volatileOrig = await invoke<string | null>("get_volatile_original_path", {
              hash: parsed?.detected_hash || "",
              filename: q,
            });
          } catch { }
          if (parsed) {
            return {
              hash: parsed.detected_hash || q,
              name: q,
              displayName: parsed.artifact_name || q,
              matched_signature: parsed.signature || undefined,
              original_path: parsed.original_path || undefined,
              volatile_original_path: volatileOrig || undefined,
              original_exists: Boolean(parsed.original_exists),
              original_shredded: Boolean(parsed.original_shredded),
              quarantined_file_shredded: Boolean(parsed.quarantined_file_shredded),
              source_moved: Boolean(parsed.source_moved),
              ingest_mode: parsed.ingest_mode || undefined,
              file_size_bytes:
                typeof parsed.file_size_bytes === "number"
                  ? parsed.file_size_bytes
                  : typeof detail.size_bytes === "number"
                    ? detail.size_bytes
                    : undefined,
              file_extension: parsed.file_extension || undefined,
              matched_entry: parsed.matched_entry || undefined,
              detection_type: parsed.detection_type || undefined,
              detected_at: parsed.detected_at || undefined,
              quarantine_path: parsed.quarantine_path || undefined,
              status: "QUARANTINED",
              compliance_tier: 8,
            };
          }
          return {
            hash: q,
            name: q,
            displayName: q,
            volatile_original_path: volatileOrig || undefined,
            file_size_bytes: typeof detail.size_bytes === "number" ? detail.size_bytes : undefined,
            status: "QUARANTINED",
            compliance_tier: 8,
          };
        })
      );

      setMalwareAlert((prev: any[]) => {
        const existingList = prev || [];
        const enrichedByName = new Map<string, any>();
        const enrichedByHash = new Map<string, any>();
        for (const e of enrichedItems) {
          if (e.name && !enrichedByName.has(e.name)) enrichedByName.set(e.name, e);
          if (e.hash && !enrichedByHash.has(e.hash)) enrichedByHash.set(e.hash, e);
        }
        const scanInFlight =
          useModalStore.getState().isScanning || useModalStore.getState().isSilentScanning;
        const updatedExisting = existingList
          .filter((item) => !recentlyShreddedSet.has(item.name))
          .filter((item) => {
            const stillPresent =
              enrichedByName.has(item.name) ||
              (item.hash ? enrichedByHash.has(item.hash) : false);
            return stillPresent || scanInFlight;
          })
          .map((item) => {
            const match =
              enrichedByName.get(item.name) ||
              (item.hash ? enrichedByHash.get(item.hash) : undefined);
            return match
              ? {
                ...item,
                ...match,
                volatile_original_path:
                  match.volatile_original_path || item.volatile_original_path,
              }
              : item;
          });
        const existingNames = new Set<string>();
        const existingHashes = new Set<string>();
        for (const p of updatedExisting) {
          if (p.name) existingNames.add(p.name);
          if (p.hash) existingHashes.add(p.hash);
        }
        const newItems = enrichedItems.filter(
          (e) => !existingNames.has(e.name) && !(e.hash && existingHashes.has(e.hash))
        );

        if (newItems.length > 0) {
          if (localStorage.getItem("sanctuary_share_malware_reports") === "true") {
            newItems.forEach((m: any) => {
              submitThreatManifestToSpoke(m, {
                isAuto: true,
                defaultSignature: "Persistent Quarantine Artifact",
              }).catch((e: any) => console.error("Malware Report Insert Exception (fetchVault):", e));
            });
          }
          notifyOS(
            t("malware_boot_quarantine_title", "Quarantine Lockdown"),
            t(
              "malware_boot_quarantine_body",
              "Sanctuary OS has quarantined {count} persistent dangerous {mods} on boot."
            ).replace("{count}", String(newItems.length)),
            "MALWARE_ALERT"
          );
          return [...updatedExisting, ...newItems];
        }
        return updatedExisting;
      });
      return enrichedItems;
    } else {
      if (!useModalStore.getState().isScanning && !useModalStore.getState().isSilentScanning) {
        setMalwareAlert([]);
      }
      return [];
    }
  }

  async function runRadarSweep(isSilent: boolean = false, quickScan: boolean = isSilent) {
    if (activeGameSchema?.features?.has_cc === false) return;
    if (!isDesktop()) return;
    if (useModalStore.getState().isScanning || useModalStore.getState().isSilentScanning) {
      if (isSilent) pendingSilentResweepRef.current = true;
      return;
    }

    useModalStore.getState().setIsScanning(!isSilent);
    useModalStore.getState().setIsSilentScanning(isSilent);

    const yieldToMain = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
    const updateProgress = (pct: number, message: string) => {
      if (isSilent) return;
      setScanProgress((prev: any) => {
        const nextPct = prev && prev.current > pct && prev.current < 100 ? prev.current : pct;
        return { current: nextPct, total: 100, message };
      });
    };

    if (!isSilent) {
      setScanProgress({
        current: 1,
        total: 100,
        message: t("scan_interrogating_dna", "Interrogating Loadout Hash..."),
      });
    }
    try {
      const config: any = await invoke("get_saved_coordinates");
      const isOfflineMode = !navigator.onLine || localStorage.getItem("sanctuary_local_only") === "true";

      let currentOwnedDLC = useStore.getState().ownedDLC || ownedDLC;
      let currentMaskedDLC = useStore.getState().maskedDLC || maskedDLC;

      // Refresh security definitions from cloud (or localStorage when offline) BEFORE scanning disk.
      // STRICT LOCAL FILE SOVEREIGNTY: Only Tier 8 (Malware) is eligible for local desktop quarantine/shred.
      // Tiers 1–7 are cloud-visibility/sharing restrictions only and NEVER touch or report local files.
      try {
        const cachedVerified: string[] = JSON.parse(localStorage.getItem("sanctuary_verified_hashes") || "[]");
        if (!isOfflineMode) {
          let quarantineHashes: string[] | null = null;
          const rpcLockdown = await supabase.rpc("get_quarantine_lockdown_hashes");
          if (!rpcLockdown.error && Array.isArray(rpcLockdown.data)) {
            quarantineHashes = rpcLockdown.data.map((d: any) => d?.dna_hash).filter(Boolean);
          } else {
            const { data: malwareData } = await supabase
              .from("mod_versions")
              .select("dna_hash, mods!inner(compliance_tier)")
              .eq("mods.compliance_tier", 8);
            if (malwareData) {
              quarantineHashes = malwareData.map((d: any) => d.dna_hash).filter(Boolean);
            }
          }
          if (quarantineHashes) {
            localStorage.setItem("sanctuary_malware_hashes", JSON.stringify(quarantineHashes));
            await invoke("sync_security_definitions", { malware: quarantineHashes, tier2: cachedVerified }).catch(() => { });
          }
        } else {
          const cachedMalware: string[] = JSON.parse(localStorage.getItem("sanctuary_malware_hashes") || "[]");
          await invoke("sync_security_definitions", { malware: cachedMalware, tier2: cachedVerified }).catch(() => { });
        }
      } catch { }

      try {
        await invoke("sanitize_vault", { vaultPath: config.vault_path });
      } catch (e) {
        console.error("Failed to sanitize vault during radar sweep:", e);
      }

      const heuristicSyncPromise = (async () => {
        if (isOfflineMode) return;
        try {
          const [{ data: coreHeuristics }, { data: spokeHeuristics }] = await Promise.all([
            supabaseAuth.from("keeper_heuristic_signatures").select("*"),
            supabase.from("heuristic_signatures").select("*"),
          ]);
          const mergedMap = new Map<string, any>();
          (coreHeuristics || []).forEach((s: any) => mergedMap.set(`core_${s.id}`, { ...s, source: s.source || "keepers_core" }));
          (spokeHeuristics || []).forEach((s: any) => mergedMap.set(`spoke_${s.id}`, { ...s, source: s.source || "spoke_oversight" }));
          if (mergedMap.size > 0 && config.vault_path) {
            await invoke("save_heuristic_signatures", {
              vaultPath: config.vault_path,
              signatures: Array.from(mergedMap.values()),
            });
          }
        } catch (err) {
          console.error("Heuristic signature sync failed", err);
        }
      })();
      await Promise.race([
        heuristicSyncPromise,
        new Promise<void>((resolve) => setTimeout(resolve, 2500)),
      ]);

      // Fetch quarantine details & auto-rescue false positives BEFORE walking Mods in scan_bunker
      const persistentQuarantineItems = await fetchVault();

      const backgroundMaintenancePromise = (async () => {
        if (quickScan) return;
        try {
          const sweepWsId = String(useStore.getState().activeWorkspaceId || "default").trim();
          const currentSchema = useStore.getState().activeGameSchema || activeGameSchema;
          const knownDlcIds = getKnownDlcCatalog(sweepWsId).map((d) => d.id);
          const physicalDLC = await invoke<string[]>("scan_installed_dlc", {
            livePath: config.live_path,
            knownDlcIds,
            gameSchema: currentSchema,
          });
          recordDetectedPhysicalDlc(physicalDLC, sweepWsId);
          const effectiveOwnedDLC = applyUserDlcOverrides(physicalDLC, sweepWsId);
          setOwnedDLC(effectiveOwnedDLC);
          currentOwnedDLC = effectiveOwnedDLC;

          if (config.launch_args) {
            const masked = extractMaskedDlcFromLaunchArgs(
              config.launch_args,
              currentSchema?.launch_args_dlc_mask_template,
            );
            if (masked.length > 0) {
              setMaskedDLC(masked);
              currentMaskedDLC = masked;
            }
          }
        } catch (e) {
          console.error("DLC scan failed during sweep", e);
        }
      })();

      const [rawLocalMods, sandboxMods, archivedVersions] = await Promise.all([
        invoke<any[]>("scan_bunker", {
          vaultPath: config.vault_path,
          shelterActive: true,
        }),
        invoke<any[]>("scan_sandbox", { vaultPath: config.vault_path }).catch((e) => {
          console.error("Failed to scan sandbox:", e);
          return [];
        }),
        invoke<any[]>("get_archived_mod_versions", { vaultPath: config.vault_path }).catch(() => []),
        backgroundMaintenancePromise,
      ]);

      const allLocalMods = [...rawLocalMods, ...sandboxMods];
      updateProgress(52, t("scan_identifying", "IDENTIFYING FILES..."));
      await yieldToMain();

      const evasionDetected = allLocalMods.some(m => m.status === "☣️ EVASION DETECTED");
      if (evasionDetected) {
        try {
          const { getDesktopHardwareId } = await import("../utils/passkeyUtils");
          const rawHwid = (await getDesktopHardwareId()) || "";
          if (!rawHwid) throw new Error("Missing HWID");
          const hwid = await hashString(rawHwid);

          const targetHash = isStandaloneOrExternalActive()
            ? await deriveDomainSaltedSpokeHwid(hwid)
            : hwid;
          // Red-Team CRIT-02: atomic self-ban RPC (suspends caller + records hash) replaces direct hardware_bans INSERT
          const selfBanClient: any = isStandaloneOrExternalActive() ? supabase : supabaseAuth;
          await selfBanClient.rpc('submit_self_hardware_ban', { p_hwid_hash: targetHash, p_reason: 'Malware Evasion' });
          await insertSpokeDomainSaltedHardwareBan(hwid, 'Malware Evasion');

          const { data: sessionData } = await supabase.auth.getSession();
          if (sessionData?.session?.user) {
            await supabaseAuth.from('profiles').update({ is_banned: true, blacklist_reason: "Malware Evasion" }).eq('id', sessionData.session.user.id);

            const gameClient = getActiveGameClient();
            if (gameClient) {
              await supabase.rpc('secure_sync_hub_ban_to_spokes', { p_target_user_id: sessionData.session.user.id });
            }
          }
          localStorage.setItem("sanctuary_blacklisted", "true");
        } catch (err) {
          console.error("Evasion ban failed", err);
        }
      }

      if (!allLocalMods || allLocalMods.length === 0) {
        setModList([]);
        useModalStore.getState().setIsScanning(false);
        useModalStore.getState().setIsSilentScanning(false);
        useStore.setState({ isGlobalConfigLoaded: true });
        return;
      }
      const uniqueMap = new Map();
      allLocalMods.forEach((m) => {
        if (m.hash) uniqueMap.set(m.hash, m);
        else uniqueMap.set(m.name, m);
      });
      const localMods = Array.from(uniqueMap.values()).filter((m: any) => {
        if (
          Number(m?.compliance_tier) >= 8 ||
          String(m?.status || "").toUpperCase() === "QUARANTINED"
        ) {
          return true;
        }
        return !isConfigOrCompanionExtension(m?.name || "", activeGameSchema);
      });
      // Fast-Path on Silent Boot Sweep: if local disk hashes match the already-hydrated SQLite master_registry_cache
      // 1:1 and cloud metadata was synced within the last 20 minutes, skip the 180-query Supabase storm and keep
      // all frame-0 alerts, broken counts, and statuses completely untouched!
      const activeWsKey = String(useStore.getState().activeWorkspaceId || "default").trim();
      const radarSyncKey = `sanctuary_last_radar_cloud_sync_${activeWsKey}`;
      const radarGroupingSigKey = `sanctuary_last_radar_grouping_sig_${activeWsKey}`;
      const currentGroupingSig = computeWorkspaceGroupingSignature(activeWsKey);
      const netSyncKey = `sanctuary_last_net_updates_sync_${activeWsKey}`;
      const existingHydratedList = useStore.getState().modList;
      if (isSilent && quickScan && persistentQuarantineItems.length === 0) {
        const lastRadarCloudSync = Number(localStorage.getItem(radarSyncKey) || 0);
        const lastGroupingSig = localStorage.getItem(radarGroupingSigKey) || "";
        if (
          lastGroupingSig === currentGroupingSig &&
          canReuseHydratedVaultMasterCache(
            existingHydratedList,
            localMods,
            lastRadarCloudSync,
            Date.now()
          )
        ) {
          useStore.setState({ isGlobalConfigLoaded: true });
          const lastNetSync = Number(localStorage.getItem(netSyncKey) || 0);
          const shouldRefreshNetUpdates =
            !isOfflineMode &&
            (!(lastNetSync > 0) || Date.now() - lastNetSync >= NET_UPDATES_BOOT_SYNC_TTL_MS);
          setTimeout(() => {
            if (shouldRefreshNetUpdates) {
              checkNetworkUpdates(existingHydratedList, false).catch(() => {});
            }
            const stateSnap = useStore.getState();
            const activeBp =
              stateSnap.playSets?.[stateSnap.activePlaySetIndex] ||
              stateSnap.playSets?.find((ps: any) => ps?.name === stateSnap.activeSetName) ||
              stateSnap.playSets?.[0];
            const activeBpName = stateSnap.activeSetName || activeBp?.name;
            if (activeBpName) {
              ensureBlueprintRadarCacheFresh(activeBpName, activeBp?.mods);
            }
          }, 250);
          return;
        }
      }

      const initialList = localMods.map((m) => ({
        name: m.name,
        hash: m.hash,
        status: t("status_identifying", "Identifying..."),
        color: "var(--text-secondary)",
        displayName: m.name,
        isSynced: false,
      }));
      // During a silent background sweep when master_registry_cache already populated modList,
      // do NOT overwrite modList mid-sweep with "Identifying..." — keep cached alerts & statuses live until finalMasterList commits!
      if (!isSilent || existingHydratedList.length === 0) {
        setModList((prev) => {
          if (prev.length > 0) {
            const flatPrev = prev.flatMap((p: any) => (Array.isArray(p?.flavors) ? [...p.flavors, p] : [p]));
            const prevByHash = new Map(
              flatPrev.filter((p) => p?.hash && !p?.isVirtual).map((p) => [p.hash, p]),
            );
            const prevByName = new Map(
              flatPrev.filter((p) => p?.name && !p?.isVirtual).map((p) => [p.name, p]),
            );
            const cachedVirtuals = prev.filter((p) => p.isVirtual);
            const updatedPhysical = initialList.map((m) => {
              const existing = prevByHash.get(m.hash) || prevByName.get(m.name);
              if (existing) {
                const isSameHash = existing.hash === m.hash;
                if (isSameHash) {
                  return {
                    ...existing,
                    name: m.name,
                    hash: m.hash,
                    displayName: existing.displayName || m.displayName,
                  };
                }
                return {
                  ...existing,
                  ...m,
                  displayName: existing.displayName || m.displayName,
                  status: existing.status && existing.status !== t("status_identifying", "Identifying...") ? existing.status : m.status,
                  color: existing.color && existing.color !== "var(--text-secondary)" ? existing.color : m.color,
                };
              }
              return m;
            });
            return [...cachedVirtuals, ...updatedPhysical];
          }
          return initialList;
        });
      }
      await yieldToMain();
      const hashes = [
        ...new Set(
          [
            ...localMods.map((m) => m.hash),
            ...(archivedVersions || []).map((a: any) => a?.dna_hash),
          ].filter((h) => !!h)
        ),
      ];
      let allCloudData: any[] = [];
      let restrictedHashTierMap = getCachedComplianceHashTiers();
      const restrictedHashesSet = new Set<string>();
      restrictedHashTierMap.forEach((tier, h) => {
        if (tier >= 1 && tier <= 7) restrictedHashesSet.add(h);
      });
      let flavorData: any[] = [],
        flavorGroupNames: Record<string, string> = {},
        flavorGroupSlugs: Record<string, string> = {};
      let communityData: any[] = [],
        communityGroupNames: Record<string, string> = {};

      const runInBatches = async (items: any[], chunkSize: number, concurrency: number, processor: (chunk: any[]) => Promise<void>) => {
        const chunks: any[][] = [];
        for (let i = 0; i < items.length; i += chunkSize) chunks.push(items.slice(i, i + chunkSize));
        if (chunks.length === 0) return;
        const maxWorkers = Math.min(chunks.length, concurrency > 0 ? concurrency : 3);
        let nextIdx = 0;
        const workers = Array.from({ length: maxWorkers }, async () => {
          while (nextIdx < chunks.length) {
            const idx = nextIdx++;
            await processor(chunks[idx]);
          }
        });
        await Promise.all(workers);
      };

      if (hashes.length > 0 && !isOfflineMode) {
        const totalChunks = Math.ceil(hashes.length / 200);
        let completedChunks = 0;
        const rawCloudRows: any[] = [];
        const [resolvedTierMap] = await Promise.all([
          resolveComplianceHashTiers(supabase, hashes, { forceRefresh: true }),
          runInBatches(hashes, 200, 0, async (chunk) => {
            const [verRes, fRes, cRes] = await Promise.all([
              supabase
                .from("mod_versions")
                .select("dna_hash, version_label, game_version, download_url, mods (id, name, status, status_reason, compatible_versions, file_extension, requiredDLC, category_override, sub_type, image_url, url, master_author, allow_write, compliance_tier, highlander_group_id, mason_id, lineage_root_pubkey, created_at, updated_at, folder_structure, masons(id, name, is_verified, profile_id))")
                .in("dna_hash", chunk),
              supabase
                .from("flavor_group_members")
                .select("group_id, mod_hash")
                .in("mod_hash", chunk),
              supabase
                .from("community_group_members")
                .select("group_id, mod_hash")
                .in("mod_hash", chunk),
            ]);

            let data = verRes.data;
            if (verRes.error) {
              console.warn("Schema mismatch detected, falling back to safe query...");
              const fallback = await supabase
                .from("mod_versions")
                .select("dna_hash, version_label, game_version, download_url, mods (id, name, status, status_reason, compatible_versions, file_extension, requiredDLC, category_override, sub_type, image_url, url, master_author, allow_write, mason_id, created_at, updated_at, folder_structure, masons(name))")
                .in("dna_hash", chunk);
              data = fallback.data as any;
            }
            if (Array.isArray(data)) rawCloudRows.push(...(data as any[]));
            flavorData.push(...((fRes.data as any[]) || []));
            communityData.push(...((cRes.data as any[]) || []));
            completedChunks++;
            updateProgress(55 + Math.floor((completedChunks / totalChunks) * 20), t("scan_identifying", "IDENTIFYING FILES..."));
          }),
        ]);

        restrictedHashTierMap = resolvedTierMap;
        resolvedTierMap.forEach((tier, normH) => {
          if (tier >= 1 && tier <= 7) {
            restrictedHashesSet.add(normH);
          }
        });

        const safeCloudRows = rawCloudRows.filter((row: any) => {
          const dbM = Array.isArray(row?.mods) ? row.mods[0] : row?.mods;
          const tVal = Number(dbM?.compliance_tier ?? 0);
          const rawHash = row?.dna_hash ? String(row.dna_hash).trim() : "";
          const normHash = normalizeComplianceHash(rawHash);
          const rpcTier = normHash ? restrictedHashTierMap.get(normHash) : undefined;
          const isTValRestricted = tVal >= 1 && tVal <= 7;
          const isRpcRestricted = typeof rpcTier === "number" && rpcTier >= 1 && rpcTier <= 7;
          if (isTValRestricted || isRpcRestricted) {
            const effTier = isTValRestricted ? tVal : Number(rpcTier);
            if (rawHash) restrictedHashesSet.add(rawHash);
            if (normHash) {
              restrictedHashesSet.add(normHash);
              restrictedHashTierMap.set(normHash, effTier);
            }
            return false;
          }
          // Strict Tier-0 Nexus Gate: do NOT transmit or treat Scout-queue / pending / unverified / under_review items as Nexus syncs
          if (tVal < 8 && !isStrictTier0VerifiedNexusMod(dbM)) {
            return false;
          }
          return true;
        });
        allCloudData.push(...safeCloudRows);
      }
      updateProgress(75, t("scan_identifying", "IDENTIFYING FILES..."));
      useStore.getState().setTier2Hashes(Array.from(restrictedHashesSet));

      const getDbMod = (sig: any) =>
        Array.isArray(sig?.mods) ? sig.mods[0] : sig?.mods;
      const isCloudMetadataRestricted = (dbM: any) => {
        if (!dbM) return true;
        const tier = Number(dbM.compliance_tier ?? 0);
        if (tier >= 1 && tier <= 7) return true;
        if (tier < 8 && !isStrictTier0VerifiedNexusMod(dbM)) return true;
        return false;
      };
      try {
        const verifiedCloudHashes = allCloudData
          .filter((c) => {
            const dbMod = getDbMod(c);
            const h = c?.dna_hash ? String(c.dna_hash).trim() : "";
            return Boolean(h) && !restrictedHashesSet.has(h) && dbMod && !isCloudMetadataRestricted(dbMod) && Number(dbMod.compliance_tier ?? 0) < 7;
          })
          .map((c) => String(c.dna_hash).trim());
        if (verifiedCloudHashes.length > 0 || restrictedHashesSet.size > 0) {
          const prevVerified: string[] = JSON.parse(localStorage.getItem("sanctuary_verified_hashes") || "[]");
          const scrubbedPrev = prevVerified.filter((h: string) => !restrictedHashesSet.has(String(h || "").trim()));
          const mergedVerified = Array.from(new Set([...scrubbedPrev, ...verifiedCloudHashes]));
          localStorage.setItem("sanctuary_verified_hashes", JSON.stringify(mergedVerified));
          const cachedMalware: string[] = JSON.parse(localStorage.getItem("sanctuary_malware_hashes") || "[]");
          await invoke("sync_security_definitions", { malware: cachedMalware, tier2: mergedVerified });
        }
      } catch (e) {
        console.warn("Failed to sync verified Registry hashes:", e);
      }
      const identifiedIds = [...new Set(allCloudData
        .filter((c) => !isCloudMetadataRestricted(getDbMod(c)))
        .map((c) => getDbMod(c)?.id)
        .filter(Boolean))];
      let allRels: any[] = [],
        allDeps: any[] = [],
        parentNameMap: Record<string, any> = {};
      let setMembership: any[] = [],
        collectionsMetadata: any[] = [],
        globalConflicts: any[] = [];
      try {
        if (!isOfflineMode) {
          updateProgress(78, t("scan_fetching", "FETCHING METADATA..."));
          if (identifiedIds.length > 0) {
            const conflictById = new Map<string, any>();
            await runInBatches(identifiedIds, 200, 0, async (chunk) => {
              const [cmRes, cfARes, cfBRes] = await Promise.all([
                supabase.from("collection_members").select("set_id, mod_id").in("mod_id", chunk),
                supabase.from("logical_conflicts").select("*").in("mod_a_id", chunk),
                supabase.from("logical_conflicts").select("*").in("mod_b_id", chunk),
              ]);
              if (cmRes.data) setMembership.push(...cmRes.data);
              for (const cRow of [...(cfARes.data || []), ...(cfBRes.data || [])]) {
                const cKey = String(cRow.id ?? `${cRow.mod_a_id}_${cRow.mod_b_id}`);
                conflictById.set(cKey, cRow);
              }
            });
            globalConflicts = Array.from(conflictById.values());

            const uniqueSetIds = [
              ...new Set(setMembership.map((m: any) => m.set_id).filter(Boolean)),
            ];
            if (uniqueSetIds.length > 0) {
              const fullSetMembershipMap = new Map<string, any>();
              setMembership.forEach((m: any) =>
                fullSetMembershipMap.set(`${m.set_id}_${m.mod_id}`, m),
              );
              await runInBatches(uniqueSetIds, 200, 0, async (setChunk) => {
                const [setsRes, fullMembersRes] = await Promise.all([
                  supabase.from("collections").select("*, masons(name)").in("id", setChunk),
                  supabase.from("collection_members").select("set_id, mod_id").in("set_id", setChunk),
                ]);
                if (setsRes.data) collectionsMetadata.push(...setsRes.data);
                for (const fm of fullMembersRes.data || []) {
                  fullSetMembershipMap.set(`${fm.set_id}_${fm.mod_id}`, fm);
                }
              });
              setMembership = Array.from(fullSetMembershipMap.values());
            }
          }
          if (hashes.length > 0) {
            const uniqueGroupIds = [
              ...new Set([
                ...flavorData.map((f) => f.group_id).filter(Boolean),
                ...allCloudData.map((c) => getDbMod(c)?.highlander_group_id).filter(Boolean),
              ]),
            ];
            const uniqueCommunityGroupIds = [
              ...new Set(communityData.map((f) => f.group_id)),
            ];
            if (uniqueGroupIds.length > 0 || uniqueCommunityGroupIds.length > 0) {
              let gResults: any[] = [];
              let cgResults: any[] = [];
              let pResults: any[] = [];
              await runInBatches([...new Set([...uniqueGroupIds, ...uniqueCommunityGroupIds])], 200, 0, async (chunk) => {
                const [gRes, cgRes, pRes] = await Promise.all([
                  supabase.from("flavor_groups").select("id, name, slug").in("id", chunk),
                  supabase.from("community_groups").select("id, name").in("id", chunk),
                  supabase.from("mods").select("id, name, status, status_reason, master_author, mason_id, lineage_root_pubkey, highlander_group_id, masons(id, name, is_verified, profile_id), image_url, url, description, category_override, compatible_versions, created_at").in("id", chunk)
                ]);
                if (gRes.error) {
                  const fallbackGRes = await supabase.from("flavor_groups").select("id, name").in("id", chunk);
                  gResults.push(...((fallbackGRes.data as any[]) || []));
                } else {
                  gResults.push(...((gRes.data as any[]) || []));
                }
                cgResults.push(...((cgRes.data as any[]) || []));
                if (pRes.error) {
                  const fallbackPRes = await supabase.from("mods").select("id, name, status, status_reason, master_author, mason_id, masons(name), image_url, url, description, category_override, compatible_versions, created_at").in("id", chunk);
                  pResults.push(...((fallbackPRes.data as any[]) || []));
                } else {
                  pResults.push(...((pRes.data as any[]) || []));
                }
              });

              gResults.forEach((g: any) => {
                flavorGroupNames[String(g.id)] = g.name;
                flavorGroupSlugs[String(g.id)] = toHighlanderSlotSlug(g.slug || g.name);
              });
              cgResults.forEach((g: any) => {
                communityGroupNames[String(g.id)] = g.name;
              });
              pResults.flat().forEach((pm: any) => {
                const pmMasonObj = Array.isArray(pm.masons) ? pm.masons[0] : pm.masons;
                const pmMasonName = pmMasonObj?.name;
                parentNameMap[String(pm.id)] = {
                  name: pm.name,
                  status: pm.status || null,
                  status_reason: pm.status_reason || null,
                  author: pmMasonName || pm.master_author || null,
                  mason_id: pm.mason_id || pmMasonObj?.id || null,
                  mason_is_verified: Boolean(pmMasonObj?.is_verified),
                  mason_profile_id: pmMasonObj?.profile_id || null,
                  lineage_root_pubkey: pm.lineage_root_pubkey || null,
                  image_url: pm.image_url,
                  url: pm.url,
                  description: pm.description || null,
                  category_override: pm.category_override || null,
                  compatible_versions: pm.compatible_versions || null,
                  created_at: pm.created_at || null,
                };
              });
            }
          }
        }
      } catch (err) {
        console.error("Bridge Error:", err);
      }
      if (identifiedIds.length > 0 && !isOfflineMode) {
        updateProgress(85, t("scan_relationships", "ANALYZING RELATIONSHIPS..."));
        const totalRelChunks = Math.ceil(identifiedIds.length / 200);
        let completedRelChunks = 0;
        await runInBatches(identifiedIds, 200, 0, async (chunk) => {
          const [rC, rP, dC, dP] = await Promise.all([
            supabase.from("mod_relationships").select("*").in("child_id", chunk),
            supabase.from("mod_relationships").select("*").in("parent_id", chunk),
            supabase.from("mod_dependencies").select("*").in("child_id", chunk),
            supabase.from("mod_dependencies").select("*").in("parent_id", chunk)
          ]);

          allRels.push(...((rC.data as any[]) || []), ...((rP.data as any[]) || []));
          allDeps.push(...((dC.data as any[]) || []), ...((dP.data as any[]) || []));

          completedRelChunks++;
          updateProgress(85 + Math.floor((completedRelChunks / totalRelChunks) * 10), t("scan_relationships", "ANALYZING RELATIONSHIPS..."));
        });
        const pIds = [
          ...new Set([
            ...allRels.map((r: any) => String(r.parent_id)),
            ...allRels.map((r: any) => String(r.child_id)),
            ...allDeps.map((d) => String(d.parent_id)),
            ...allDeps.map((d) => String(d.child_id)),
          ]),
        ];
        if (pIds.length > 0) {
          const extraHighlanderIds = new Set<string>();
          await runInBatches(pIds, 200, 0, async (chunk) => {
            let { data, error } = await supabase
              .from("mods")
              .select("id, name, status, status_reason, master_author, mason_id, lineage_root_pubkey, highlander_group_id, masons(id, name, is_verified, profile_id), image_url, url, description, category_override, compatible_versions, created_at")
              .in("id", chunk);
            if (error) {
              const fb = await supabase
                .from("mods")
                .select("id, name, status, status_reason, master_author, mason_id, masons(name), image_url, url, description, category_override, compatible_versions, created_at")
                .in("id", chunk);
              data = fb.data as any;
            }

            ((data as any[]) || []).forEach((pm: any) => {
              const pmMasonObj = Array.isArray(pm.masons) ? pm.masons[0] : pm.masons;
              const pmMasonName = pmMasonObj?.name;
              if (pm.highlander_group_id && !flavorGroupNames[String(pm.highlander_group_id)]) {
                extraHighlanderIds.add(String(pm.highlander_group_id));
              }
              parentNameMap[String(pm.id)] = {
                name: pm.name,
                status: pm.status || null,
                status_reason: pm.status_reason || null,
                author: pmMasonName || pm.master_author || null,
                mason_id: pm.mason_id || pmMasonObj?.id || null,
                mason_is_verified: Boolean(pmMasonObj?.is_verified),
                mason_profile_id: pmMasonObj?.profile_id || null,
                lineage_root_pubkey: pm.lineage_root_pubkey || null,
                highlander_group_id: pm.highlander_group_id || null,
                image_url: pm.image_url,
                url: pm.url,
                description: pm.description || null,
                category_override: pm.category_override || null,
                compatible_versions: pm.compatible_versions || null,
                created_at: pm.created_at || null,
              };
            });
          });
          if (extraHighlanderIds.size > 0) {
            await runInBatches(Array.from(extraHighlanderIds), 200, 0, async (gChunk) => {
              const { data: gData } = await supabase
                .from("flavor_groups")
                .select("id, name, slug")
                .in("id", gChunk);
              ((gData as any[]) || []).forEach((g: any) => {
                flavorGroupNames[String(g.id)] = g.name;
                flavorGroupSlugs[String(g.id)] = toHighlanderSlotSlug(g.slug || g.name);
              });
            });
          }
        }
      }
      updateProgress(95, t("scan_relationships", "ANALYZING RELATIONSHIPS..."));
      await yieldToMain();
      const cloudMap = new Map();
      allCloudData.forEach(c => cloudMap.set(String(c.dna_hash), c));
      const setRelMap = new Map();
      setMembership.forEach(sm => setRelMap.set(String(sm.mod_id), sm));
      const flavorMap = new Map();
      const communityMap = new Map();
      flavorData.forEach(f => flavorMap.set(String(f.mod_hash), f));
      communityData.forEach(f => communityMap.set(String(f.mod_hash), f));

      const dbVersionMap = new Map<string, string[]>();
      allCloudData.forEach(c => {
        const dbM = getDbMod(c);
        if (isCloudMetadataRestricted(dbM)) return;
        const dbId = dbM?.id ? String(dbM.id) : null;
        const v = c.game_version || dbM?.compatible_versions;
        if (dbId && v) {
          const vArr = typeof v === 'string' ? v.split(',').map((s: string) => s.trim()) : v;
          const existing = dbVersionMap.get(dbId) || [];
          dbVersionMap.set(dbId, Array.from(new Set([...existing, ...vArr])));
        }
      });

      const parentRelMap = new Map();
      const childRelMap = new Map();
      allRels.forEach(r => {
        const cid = String(r.child_id);
        const pid = String(r.parent_id);
        if (!parentRelMap.has(cid)) parentRelMap.set(cid, []);
        parentRelMap.get(cid).push(r);
        if (!childRelMap.has(pid)) childRelMap.set(pid, []);
        childRelMap.get(pid).push(r);
      });

      const depsMap = new Map();
      allDeps.forEach(d => {
        const cid = String(d.child_id);
        if (!depsMap.has(cid)) depsMap.set(cid, []);
        depsMap.get(cid).push(d);
      });

      // Hydrate static Edge Network manifests from local SQLite + localStorage
      const edgeLogic: Record<string, any> = (() => {
        try {
          return JSON.parse(localStorage.getItem("sanctuary_edge_logic") || "{}");
        } catch (e) {
          return {};
        }
      })();
      const earlyLocalOvr: Record<string, any> = (() => {
        try {
          return JSON.parse(localStorage.getItem("sanctuary_local_overrides") || "{}");
        } catch (e) {
          return {};
        }
      })();

      try {
        if (config?.vault_path) {
          const sqliteManifests = await invoke<any[]>("get_all_edge_manifests", {
            vaultPath: config.vault_path,
          }).catch(() => []);
          let edgeChanged = false;
          let ovrChanged = false;

          const batchManifestByArtifact = new Map<string, any>();
          if (!isOfflineMode && !quickScan && Array.isArray(sqliteManifests) && sqliteManifests.length > 0) {
            const unhydratedTargets = sqliteManifests
              .filter((r: any) => !r?.last_fetched_metadata && r?.artifact_id)
              .map((r: any) => ({
                artifact_id: r.artifact_id,
                manifest_url: r.manifest_url || "",
                local_hash: r.target_hash || null,
                local_version: null,
              }));
            if (unhydratedTargets.length > 0) {
              const pollResults = await invoke<any[]>("poll_edge_manifests_batch", {
                vaultPath: config.vault_path,
                gameId: activeGameSchema?.game_id || null,
                targets: unhydratedTargets,
                force: false,
              }).catch(() => []);
              for (const item of pollResults || []) {
                if (item?.artifact_id && item?.manifest) {
                  batchManifestByArtifact.set(item.artifact_id, item.manifest);
                }
              }
            }
          }

          const localHashCounts = new Map<string, number>();
          for (const lm of localMods) {
            const h = lm?.hash ? String(lm.hash).toLowerCase() : "";
            if (h) localHashCounts.set(h, (localHashCounts.get(h) || 0) + 1);
          }

          for (const row of sqliteManifests || []) {
            let parsedMeta: any = null;
            if (row.last_fetched_metadata) {
              try {
                parsedMeta = JSON.parse(row.last_fetched_metadata);
              } catch (e) { }
            } else if (row.artifact_id && batchManifestByArtifact.has(row.artifact_id)) {
              parsedMeta = batchManifestByArtifact.get(row.artifact_id);
            }

            const familyHashes = Array.from(
              new Set(
                [
                  row.target_hash,
                  ...(Array.isArray(row.archive_hashes) ? row.archive_hashes : []),
                  parsedMeta?.payload?.sha256,
                  ...(Array.isArray(parsedMeta?.current_hashes) ? parsedMeta.current_hashes : []),
                  ...(Array.isArray(parsedMeta?.modules)
                    ? parsedMeta.modules.map((m: any) => m?.sha256)
                    : []),
                  ...(Array.isArray(parsedMeta?.previous_hashes) ? parsedMeta.previous_hashes : []),
                  ...(Array.isArray(parsedMeta?.atomic_logic?.flavors) ? parsedMeta.atomic_logic.flavors : []),
                ].filter(Boolean),
              ),
            );

            const lowerFamSet = new Set(familyHashes.map((fh: any) => String(fh).toLowerCase()));
            let matchingInstalledCount = 0;
            for (const fh of lowerFamSet) {
              matchingInstalledCount += localHashCounts.get(fh) || 0;
            }
            const isMultiModule =
              matchingInstalledCount > 1 ||
              (Array.isArray(parsedMeta?.modules) && parsedMeta.modules.length > 1) ||
              (Array.isArray(parsedMeta?.current_hashes) && parsedMeta.current_hashes.length > 1);

            const edgeFamilyKey = `edge_family_${row.artifact_id}`;
            if (row.artifact_id) {
              parentNameMap[edgeFamilyKey] = {
                name: parsedMeta?.artifact?.name || row.artifact_id,
                author: parsedMeta?.artifact?.author || row.mason_id || "Unknown",
                url: parsedMeta?.payload?.download_url || row.manifest_url || null,
              };
            }

            for (const h of familyHashes) {
              if (
                row.manifest_url &&
                earlyLocalOvr[h]?.is_user_dossier === true &&
                !earlyLocalOvr[h].manifest_url
              ) {
                earlyLocalOvr[h] = {
                  ...earlyLocalOvr[h],
                  manifest_url: row.manifest_url,
                };
                ovrChanged = true;
              }
              if (parsedMeta?.atomic_logic || row.manifest_url) {
                const canonicalName = parsedMeta?.artifact?.name || row.artifact_id || undefined;
                edgeLogic[h] = {
                  ...(edgeLogic[h] || {}),
                  ...(parsedMeta?.atomic_logic || {}),
                  manifest_url: row.manifest_url,
                  artifact_id: parsedMeta?.artifact?.id || row.artifact_id,
                  name: canonicalName,
                  ...(isMultiModule && canonicalName ? { parentName: canonicalName } : {}),
                  author: parsedMeta?.artifact?.author || row.mason_id,
                  version: parsedMeta?.artifact?.version,
                  game_version: parsedMeta?.artifact?.game_version,
                  status:
                    parsedMeta?.artifact?.status ||
                    parsedMeta?.status ||
                    parsedMeta?.atomic_logic?.status,
                  download_url: parsedMeta?.payload?.download_url,
                  sha256: parsedMeta?.payload?.sha256 || row.target_hash,
                  current_hashes: Array.isArray(parsedMeta?.current_hashes)
                    ? parsedMeta.current_hashes
                    : [],
                  previous_hashes: Array.isArray(parsedMeta?.previous_hashes)
                    ? parsedMeta.previous_hashes
                    : [],
                  modules: Array.isArray(parsedMeta?.modules) ? parsedMeta.modules : [],
                  changelog: parsedMeta?.changelog || [],
                };
                edgeChanged = true;
              }
            }
          }

          if (edgeChanged) {
            localStorage.setItem("sanctuary_edge_logic", JSON.stringify(edgeLogic));
          }
          if (ovrChanged) {
            localStorage.setItem("sanctuary_local_overrides", JSON.stringify(earlyLocalOvr));
          }
        }
      } catch (e) {
        console.warn("SQLite edge manifest hydration error:", e);
      }

      // Archive & automatically link matching mod binary versions from <Vault>/Backups/Mods for the active game version
      try {
        if (config?.vault_path) {
          const resolveCompVersions = (hashStr: string, fallbackArr?: string[]): string[] => {
            if (!hashStr) return fallbackArr || [];
            const ovr = earlyLocalOvr[hashStr];
            const edge = edgeLogic[hashStr];
            if (
              (!edge || ovr?.is_user_dossier === true) &&
              Array.isArray(ovr?.compatible_versions) &&
              ovr.compatible_versions.length > 0
            ) {
              return ovr.compatible_versions.map((v: any) => String(v).trim()).filter(Boolean);
            }
            const rawCm = cloudMap.get(String(hashStr));
            const rawDbM = getDbMod(rawCm);
            const isRestricted = isCloudMetadataRestricted(rawDbM);
            const cm = isRestricted ? null : rawCm;
            const dbM = isRestricted ? null : rawDbM;
            const raw =
              cm?.game_version ||
              dbM?.compatible_versions ||
              (edge?.game_version ? [edge.game_version] : fallbackArr || []);
            if (Array.isArray(raw)) {
              return raw.map((v: any) => String(v).trim()).filter(Boolean);
            }
            if (typeof raw === "string") {
              return raw
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean);
            }
            return [];
          };

          const resolveVersionLabel = (hashStr: string, fallbackLabel?: string): string | null => {
            if (!hashStr) return fallbackLabel || null;
            const ovr = earlyLocalOvr[hashStr];
            const rawCm = cloudMap.get(String(hashStr));
            const rawDbM = getDbMod(rawCm);
            const cm = isCloudMetadataRestricted(rawDbM) ? null : rawCm;
            const edge = edgeLogic[hashStr];
            return ovr?.version || cm?.version_label || edge?.version || fallbackLabel || null;
          };

          const versionMetadata: any[] = [];
          for (const m of localMods) {
            if (!m || m.is_sandbox || !m.hash || !m.name) continue;
            const resolvedVer = resolveVersionLabel(String(m.hash)) || "";
            versionMetadata.push({
              rel_path: String(m.name),
              dna_hash: String(m.hash),
              mod_version: resolvedVer,
              version_label: resolvedVer,
              compatible_versions: resolveCompVersions(String(m.hash)),
            });
          }
          for (const a of archivedVersions || []) {
            if (!a || !a.dna_hash || !a.rel_path) continue;
            const resolvedVer =
              resolveVersionLabel(
                String(a.dna_hash),
                a.mod_version || a.version_label
              ) || "";
            versionMetadata.push({
              rel_path: String(a.rel_path),
              dna_hash: String(a.dna_hash),
              mod_version: resolvedVer,
              version_label: resolvedVer,
              compatible_versions: resolveCompVersions(
                String(a.dna_hash),
                Array.isArray(a.compatible_versions) ? a.compatible_versions : []
              ),
            });
          }

          const targetGameVersion = String(
            selectedVersion || useStore.getState().selectedVersion || ""
          ).trim();
          const swappedMods = await invoke<any[]>("sync_mod_versions_to_game", {
            vaultPath: config.vault_path,
            targetGameVersion,
            versionMetadata,
          }).catch(() => []);

          if (Array.isArray(swappedMods) && swappedMods.length > 0) {
            for (const swapped of swappedMods) {
              const targetRel = String(swapped?.rel_path || "")
                .replace(/\\/g, "/")
                .toLowerCase();
              const nextHash = String(swapped?.dna_hash || "");
              if (!targetRel || !nextHash) continue;
              for (const lm of localMods) {
                if (
                  !lm?.is_sandbox &&
                  String(lm?.name || "")
                    .replace(/\\/g, "/")
                    .toLowerCase() === targetRel
                ) {
                  lm.hash = nextHash;
                }
              }
            }
          }

          // Ensure at most one active entry per schema-supported module filename in localMods
          const extRegex = getExtensionRegex(activeGameSchema);
          const byFileName = new Map<string, any>();
          const dedupedLocalMods: any[] = [];
          for (const lm of localMods) {
            if (!lm || lm.is_sandbox) {
              dedupedLocalMods.push(lm);
              continue;
            }
            const rawFName = String(lm.name || "")
              .split(/[\\/]/)
              .pop()
              ?.toLowerCase() || "";
            if (rawFName && extRegex.test(rawFName)) {
              const prev = byFileName.get(rawFName);
              if (!prev) {
                byFileName.set(rawFName, lm);
              } else {
                const prevInCloud = cloudMap.has(String(prev.hash));
                const curInCloud = cloudMap.has(String(lm.hash));
                if (
                  (curInCloud && !prevInCloud) ||
                  (curInCloud === prevInCloud &&
                    String(lm.name || "").length < String(prev.name || "").length)
                ) {
                  byFileName.set(rawFName, lm);
                }
              }
            } else {
              dedupedLocalMods.push(lm);
            }
          }
          dedupedLocalMods.push(...byFileName.values());
          localMods.splice(0, localMods.length, ...dedupedLocalMods);
        }
      } catch (e) {
        console.warn("Mod version pool sync error:", e);
      }

      const dirMap = new Map();
      const bossVersionMap = new Map();

      localMods.forEach(m => {
        const rawCm = cloudMap.get(String(m.hash));
        const rawDbM = getDbMod(rawCm);
        const isRestricted = isCloudMetadataRestricted(rawDbM);
        const cm = isRestricted ? null : rawCm;
        const dbM = isRestricted ? null : rawDbM;
        const f = isRestricted ? undefined : flavorMap.get(String(m.hash));
        const cg = isRestricted ? undefined : communityMap.get(String(m.hash));

        const dbId = dbM?.id ? String(dbM.id) : null;
        const myParentRels = dbId ? (parentRelMap.get(dbId) || []) : [];
        const myChildRels = dbId ? (childRelMap.get(dbId) || []) : [];

        const isFamilyRel = (rt: any) =>
          rt === "twin" ||
          rt === "addon" ||
          rt === "flavor" ||
          rt === "beta" ||
          rt === "set_item" ||
          rt === "module";
        const directParentRel = myParentRels.find((r: any) => isFamilyRel(r.relationship_type));

        let bId = dbId || (f ? String(f.group_id) : cg ? String(cg.group_id) : null);
        if (directParentRel && directParentRel.parent_id) {
          bId = String(directParentRel.parent_id);
        }

        const visitedBoss1 = new Set<string>(dbId ? [dbId] : []);
        if (bId) visitedBoss1.add(bId);
        let isTracingBoss1 = true;
        let safetyTraceCount1 = 0;

        while (isTracingBoss1 && bId && safetyTraceCount1 < 6) {
          const nextLevelRels = parentRelMap.get(bId) || [];
          const nextParentRel = nextLevelRels.find((r: any) => isFamilyRel(r.relationship_type));
          const upperBossId = nextParentRel?.parent_id ? String(nextParentRel.parent_id) : null;

          if (upperBossId && upperBossId !== bId) {
            if (visitedBoss1.has(upperBossId)) {
              bId = Array.from(visitedBoss1).sort()[0];
              isTracingBoss1 = false;
            } else {
              visitedBoss1.add(upperBossId);
              bId = upperBossId;
              safetyTraceCount1++;
            }
          } else {
            isTracingBoss1 = false;
          }
        }

        if (bId && cm && cm.version_label && !cm.version_label.includes(',')) {
          const existing = bossVersionMap.get(bId);
          if (!existing || cm.version_label.localeCompare(existing, undefined, { numeric: true, sensitivity: 'base' }) > 0) {
            bossVersionMap.set(bId, cm.version_label);
          }
        }

        const dir = m.name.substring(0, Math.max(m.name.lastIndexOf("\\"), m.name.lastIndexOf("/")));
        if (dir && dir.length > 0) {
          const existing = dirMap.get(dir);
          const isTwinGroup = myParentRels.some((r: any) => r.relationship_type === "twin") || myChildRels.some((r: any) => r.relationship_type === "twin");

          const effectiveBossId = bId || `local_dir_${dir}`;

          if (!existing || effectiveBossId === dbId || bId === dbId) {
            let shouldSet = true;
            let nextBossId: string | null = effectiveBossId;
            if (existing && existing.bossId === effectiveBossId) {
              if (!existing.isTwinGroup && isTwinGroup) {
                existing.isTwinGroup = true;
              }
              if (existing.cloudMatch?.version_label && !cm?.version_label) {
                shouldSet = false;
              }
              else if (existing.cloudMatch?.version_label && cm?.version_label && cm.version_label.localeCompare(existing.cloudMatch.version_label, undefined, { numeric: true, sensitivity: 'base' }) >= 0) {
                shouldSet = false;
              }
            } else if (existing && existing.bossId !== effectiveBossId) {
              if (existing.bossId?.startsWith('local_dir_') && !effectiveBossId.startsWith('local_dir_')) {
                nextBossId = effectiveBossId;
              } else if (!existing.bossId?.startsWith('local_dir_')) {
                nextBossId = existing.bossId;
              }
            } else if (existing && existing.isTwinGroup && !isTwinGroup) {
              shouldSet = false;
            }
            if (shouldSet) {
              dirMap.set(dir, { bossId: nextBossId, cloudMatch: cm || existing?.cloudMatch, dbMod: dbM || existing?.dbMod, isTwinGroup: existing?.isTwinGroup || isTwinGroup });
            }
          }
        }
      });

      // Push Edge Network conflicts into globalConflicts (works both online & offline)
      try {
        Object.keys(edgeLogic).forEach((hash) => {
          const item = edgeLogic[hash];
          if (item?.conflicts && Array.isArray(item.conflicts)) {
            item.conflicts.forEach((c: any) => {
              const targetRef =
                typeof c === "string"
                  ? c.trim()
                  : String(c?.hash || c?.id || c?.name || "").trim();
              if (!targetRef) return;
              const targetLabel =
                typeof c === "string"
                  ? c.trim()
                  : String(c?.name || c?.id || c?.hash || targetRef).trim();
              globalConflicts.push({
                id: `edge_${hash}_${targetRef}`,
                mod_a_id: hash,
                mod_b_id: targetRef,
                mod_a: hash,
                mod_b: targetLabel,
                severity_rank:
                  typeof c === "object" && (c?.severity || c?.tier)
                    ? Number(c.severity || c.tier)
                    : 3,
                resolution_note:
                  (typeof c === "object" && c?.description) ||
                  "Edge Network Override Conflict",
              });
            });
          }
        });
      } catch (e) { }

      const localByHash = new Map<string, any>();
      const localByNormName = new Map<string, any>();
      const extRegex = getExtensionRegex(activeGameSchema);
      const normModKey = (s: string) =>
        String(s || "")
          .split(/[\\/]/)
          .pop()
          ?.replace(extRegex, "")
          .replace(/[^a-z0-9]/gi, "")
          .toLowerCase() || "";
      localMods.forEach((m: any) => {
        if (m.hash) localByHash.set(String(m.hash), m);
        const nk = normModKey(m.name);
        if (nk) localByNormName.set(nk, m);
      });

      await yieldToMain();

      const physicalMods = buildRadarPhysicalMods({
        selectedVersion,
        t,
        currentOwnedDLC,
        currentMaskedDLC,
        localMods,
        restrictedHashTierMap,
        restrictedHashesSet,
        flavorGroupNames,
        flavorGroupSlugs,
        communityGroupNames,
        getDbMod,
        isCloudMetadataRestricted,
        parentNameMap,
        cloudMap,
        setRelMap,
        flavorMap,
        communityMap,
        dbVersionMap,
        parentRelMap,
        childRelMap,
        depsMap,
        edgeLogic,
        earlyLocalOvr,
        dirMap,
        bossVersionMap,
        localByHash,
        localByNormName,
        extRegex,
        normModKey,
      });

      await yieldToMain();

      const ignoredExtensions = Array.isArray(activeGameSchema?.extensions?.ignore_unidentified)
        ? activeGameSchema.extensions.ignore_unidentified.map((ext: string) =>
          String(ext || "").trim().toLowerCase()
        ).filter(Boolean)
        : [];
      const submittedHashesSet = new Set<string>(
        (() => {
          try {
            return JSON.parse(localStorage.getItem('sanctuary_submitted_hashes') || '[]');
          } catch {
            return [];
          }
        })()
      );
      const unidentified = physicalMods.filter(
        (m: any) => {
          const lowerName = m.name.toLowerCase();
          const isIgnored =
            ignoredExtensions.some((ext: string) => lowerName.endsWith(ext)) ||
            isConfigOrCompanionExtension(m.name, activeGameSchema);
          const hasEdgeBinding = !!(m.manifest_url || earlyLocalOvr[m.hash]?.manifest_url || edgeLogic[m.hash]);
          return !m.isSynced && !hasEdgeBinding && !restrictedHashesSet.has(String(m.hash || "").trim()) && !lowerName.includes("customchallenge") && !lowerName.includes("sandbox") && !isIgnored && !submittedHashesSet.has(m.hash);
        }
      );
      const isBanned = localStorage.getItem("sanctuary_blacklisted") === "true";
      if (!isOfflineMode && session && !isBanned) {
        setScoutQueue(unidentified);
      }
      const ungroupedKeys = getUngroupedGroupKeys(activeWsKey);
      const virtualCards: any[] = [];
      const setMembersMap = new Map<string, any[]>();
      physicalMods.forEach((m: any) => {
        m._ungroupedSetId = undefined;
        m._ungroupedSetName = undefined;
        m._ungroupedFamilyId = undefined;
        m._ungroupedFamilyName = undefined;
        if (m.setId) {
          const sid = String(m.setId);
          if (!setMembersMap.has(sid)) setMembersMap.set(sid, []);
          setMembersMap.get(sid)!.push(m);
        }
      });
      collectionsMetadata.forEach((set) => {
        const setIdStr = String(set.id);
        const setMembers = setMembersMap.get(setIdStr) || [];
        if (setMembers.length > 0) {
          if (ungroupedKeys.has(`set:${setIdStr}`)) {
            setMembers.forEach((m: any) => {
              m.setId = null;
              m._ungroupedSetId = setIdStr;
              m._ungroupedSetName = set.name || setIdStr;
            });
            return;
          }
          const brokenCount = setMembers.filter((m) => typeof m.status === 'string' && (m.status.toLowerCase().includes("broken") || m.status.toLowerCase().includes("corrupted"))).length;
          const unstableCount = setMembers.filter((m) => typeof m.status === 'string' && m.status.toLowerCase().includes("unstable")).length;
          const stableCount = setMembers.filter((m) => {
            const s = String(m.status || "").toLowerCase();
            return s === t("status_stable", "STABLE").toLowerCase() || s === "stable" || s === "verified";
          }).length;
          const hasSyncedSetMember = setMembers.some((m) => Boolean(m.isSynced));
          const setEdgeManifestUrl = setMembers.find((m) => isValidEnrolledEdgeManifestUrl(m.manifest_url))?.manifest_url;

          let folderStatus = "";
          if (brokenCount > 0) {
            folderStatus = t("status_corrupted", "Corrupted");
          } else if (unstableCount > 0) {
            folderStatus = t("label_unstable", "Unstable");
          } else if (stableCount > 0 || hasSyncedSetMember) {
            folderStatus = t("status_stable", "STABLE");
          } else {
            folderStatus = t("badge_local", "Local");
          }

          virtualCards.push({
            hash: "set_" + set.id,
            name: "SET_" + set.id,
            dbId: setIdStr,
            displayName: set.name.toUpperCase(),
            author: set.masons?.name || set.creator_name || "Unknown Architect",
            mason_id: set.mason_id || set.creator_id,
            compliance_tier: Math.max(0, ...setMembers.map((m: any) => Number(m?.compliance_tier ?? 0))),
            status: folderStatus,
            manifest_url: setEdgeManifestUrl,
            color: "var(--accent)",
            isSynced: true,
            isVirtual: true,
            isParent: true,
            isCollection: true,
            url: set.url || null,
            image_url: set.image_url,
            flavors: setMembers,
            isGhosted: setMembers.some(m => m.isGhosted)
          });
        }
      });
      // Unify standalone Script + Module atomic twin pairs (e.g. separate Cloud records with no explicit twin row yet)
      const initialFamCounts = new Map<string, number>();
      for (const m of physicalMods) {
        if (m?.familyId) {
          const fid = String(m.familyId);
          initialFamCounts.set(fid, (initialFamCounts.get(fid) || 0) + 1);
        }
      }
      const normalizeTwinStem = (raw: string) =>
        formatDisplayName(raw, undefined, activeGameSchema)
          .replace(
            /(\s+scripts|\s+script|_scripts|_script|\s+addons|\s+addon|\s+add-on|_addon|\s+modules|\s+module|_module|\s+core|_core|\s+base|_base|\s+main|_main|\s+part\s*\d+|\s+pt\s*\d+)$/i,
            ""
          )
          .replace(/[_\s-]+/g, " ")
          .trim()
          .toLowerCase();

      const standaloneTwinBuckets = new Map<string, any[]>();
      for (const m of physicalMods) {
        if (!m || m.setId) continue;
        const fid = String(m.familyId || "");
        const bfid = fid.split("@")[0];
        if (
          ungroupedKeys.has(`family:${fid}`) ||
          ungroupedKeys.has(`family:${bfid}`)
        ) {
          continue;
        }
        if (
          (initialFamCounts.get(fid) || 0) > 1 ||
          communityGroupNames[bfid]
        ) {
          continue;
        }
        const stem = normalizeTwinStem(m.displayName || m.name || "");
        if (stem.length < 3) continue;
        const list = standaloneTwinBuckets.get(stem) || [];
        list.push(m);
        standaloneTwinBuckets.set(stem, list);
      }

      standaloneTwinBuckets.forEach((bucket) => {
        if (bucket.length < 2) return;
        const hasScript = bucket.some((bm) =>
          isScriptExtension(String(bm.name || ""), activeGameSchema)
        );
        const hasNonScript = bucket.some(
          (bm) => !isScriptExtension(String(bm.name || ""), activeGameSchema)
        );
        if (!hasScript || !hasNonScript) return;
        const primary =
          bucket.find(
            (bm) => !isScriptExtension(String(bm.name || ""), activeGameSchema) && bm.dbId
          ) ||
          bucket.find((bm) => bm.dbId) ||
          bucket[0];
        const unifiedFamId = String(primary.familyId);
        const unifiedBaseFamId = String(primary.baseFamilyId || unifiedFamId.split("@")[0]);
        if (
          ungroupedKeys.has(`family:${unifiedFamId}`) ||
          ungroupedKeys.has(`family:${unifiedBaseFamId}`)
        ) {
          const parentDisplayName =
            parentNameMap[unifiedBaseFamId]?.name ||
            primary.displayName ||
            primary.name ||
            unifiedBaseFamId;
          for (const bm of bucket) {
            bm.familyId = `local_${bm.hash}`;
            bm.baseFamilyId = `local_${bm.hash}`;
            bm._ungroupedFamilyId = String(unifiedBaseFamId || unifiedFamId);
            bm._ungroupedFamilyName = parentDisplayName;
          }
          return;
        }
        for (const bm of bucket) {
          bm.familyId = unifiedFamId;
          bm.baseFamilyId = unifiedBaseFamId;
          if (!bm.relationshipType) bm.relationshipType = "twin";
        }
      });

      const familyMembersMap = new Map<string, any[]>();
      physicalMods.forEach((m: any) => {
        if (m.familyId) {
          const fid = String(m.familyId);
          if (!familyMembersMap.has(fid)) familyMembersMap.set(fid, []);
          familyMembersMap.get(fid)!.push(m);
        }
      });

      const uniqueFamilyGroups = Array.from(familyMembersMap.keys());
      uniqueFamilyGroups.forEach((fId) => {
        const familyMembers = familyMembersMap.get(String(fId)) || [];
        const baseFId = fId.split('@')[0];
        const isCommunityFolder = !!communityGroupNames[String(baseFId)] && !parentNameMap[String(baseFId)];

        if (familyMembers.length <= 1 && !isCommunityFolder) return;

        const pData = parentNameMap[String(baseFId)] || {
          name: isCommunityFolder
            ? communityGroupNames[String(baseFId)]
            : familyMembers[0].displayName,
          author: familyMembers[0].author,
        };
        const virtualOvr = earlyLocalOvr["virtual_" + fId];
        const dossierMember =
          familyMembers.find((fm: any) => fm.isLocalOverride && fm.is_user_dossier) ||
          familyMembers.find((fm: any) => fm.isLocalOverride);
        const safeName = virtualOvr?.displayName || pData.name || t("status_unknown_folder", "Unknown Folder");

        if (
          ungroupedKeys.has(`family:${String(fId)}`) ||
          ungroupedKeys.has(`family:${String(baseFId)}`)
        ) {
          const parentDisplayName = String(virtualOvr?.displayName || safeName);
          familyMembers.forEach((fm: any) => {
            fm.familyId = `local_${fm.hash}`;
            fm.baseFamilyId = `local_${fm.hash}`;
            fm._ungroupedFamilyId = String(baseFId || fId);
            fm._ungroupedFamilyName = parentDisplayName;
          });
          return;
        }
        const brokenCount = familyMembers.filter((m) => {
          const s = typeof m.status === "string" ? m.status.toLowerCase() : "";
          return s.includes("broken") || s.includes("corrupted") || s.includes("obsolete");
        }).length;
        const unstableCount = familyMembers.filter((m) => typeof m.status === 'string' && m.status.toLowerCase().includes("unstable")).length;
        const stableCount = familyMembers.filter((m) => {
          const s = String(m.status || "").toLowerCase();
          return s === t("status_stable", "STABLE").toLowerCase() || s === "stable" || s === "verified";
        }).length;
        const hasSyncedFamilyMember = familyMembers.some((m) => Boolean(m.isSynced));
        const familyEdgeManifestUrl = familyMembers.find((fm: any) => isValidEnrolledEdgeManifestUrl(fm.manifest_url))?.manifest_url;

        let folderStatus = "";
        if (brokenCount > 0) {
          folderStatus = t("status_corrupted", "Corrupted");
        } else if (unstableCount > 0) {
          folderStatus = t("label_unstable", "Unstable");
        } else if (stableCount > 0 || hasSyncedFamilyMember) {
          folderStatus = t("status_stable", "STABLE");
        } else {
          folderStatus = t("badge_local", "Local");
        }

        const baseFIdKey = String(baseFId);
        const myParentRels = parentRelMap.get(baseFIdKey) || [];
        const myChildRels = childRelMap.get(baseFIdKey) || [];
        const myDirectDeps = depsMap.get(baseFIdKey) || [];
        const folderDeps = [
          ...myDirectDeps.map((d: any) => ({
            id: String(d.parent_id),
            name: parentNameMap[String(d.parent_id)]?.name || String(d.parent_id),
            url: parentNameMap[String(d.parent_id)]?.url || null
          })),
          ...myParentRels.filter((r: any) => r.relationship_type === "addon").map((r: any) => ({
            id: String(r.parent_id),
            name: parentNameMap[String(r.parent_id)]?.name || String(r.parent_id),
            url: parentNameMap[String(r.parent_id)]?.url || null
          }))
        ];

        const folderTwins = myParentRels.some((r: any) => r.relationship_type === "twin") || myChildRels.some((r: any) => r.relationship_type === "twin")
          ? [
            ...myParentRels.filter((r: any) => r.relationship_type === "twin").map((r: any) => ({
              id: String(r.parent_id),
              name: parentNameMap[String(r.parent_id)]?.name || String(r.parent_id),
              url: parentNameMap[String(r.parent_id)]?.url || null
            })),
            ...myChildRels.filter((r: any) => r.relationship_type === "twin").map((r: any) => ({
              id: String(r.child_id),
              name: parentNameMap[String(r.child_id)]?.name || String(r.child_id),
              url: parentNameMap[String(r.child_id)]?.url || null
            })),
          ]
          : undefined;

        const validFolderAuthor = [
          virtualOvr?.author,
          dossierMember?.author,
          pData.author,
          ...familyMembers.map((fm: any) => fm.author),
        ].find(
          (a) =>
            a &&
            typeof a === "string" &&
            a.trim() !== "" &&
            a.trim().toLowerCase() !== "unknown" &&
            a.trim().toLowerCase() !== "local" &&
            a.trim().toLowerCase() !== "local node"
        );

        virtualCards.push({
          hash: "virtual_" + fId,
          name: "FOLDER_" + fId,
          dbId: String(fId),
          baseFamilyId: String(baseFId),
          displayName: (virtualOvr?.displayName || safeName).toUpperCase(),
          author: validFolderAuthor || pData.author || familyMembers[0]?.author || "Unknown",
          url: virtualOvr?.url || dossierMember?.url || pData.url || familyMembers[0]?.url || null,
          image_url: virtualOvr?.image_url ?? dossierMember?.image_url ?? pData.image_url ?? familyMembers[0]?.image_url,
          description:
            virtualOvr?.description ??
            dossierMember?.description ??
            pData.description ??
            familyMembers.find((fm: any) => fm.description)?.description,
          category_override: virtualOvr?.category_override || dossierMember?.category_override || pData.category_override || familyMembers[0]?.category_override,
          compatible_versions: virtualOvr?.compatible_versions || dossierMember?.compatible_versions || pData.compatible_versions || familyMembers[0]?.compatible_versions,
          requiredDLC: virtualOvr?.requiredDLC || dossierMember?.requiredDLC || familyMembers[0]?.requiredDLC,
          created_at:
            virtualOvr?.created_at ||
            dossierMember?.created_at ||
            pData.created_at ||
            familyMembers.find((fm: any) => fm.created_at)?.created_at ||
            null,
          updated_at:
            virtualOvr?.updated_at ||
            dossierMember?.updated_at ||
            familyMembers.find((fm: any) => fm.updated_at)?.updated_at ||
            pData.created_at ||
            familyMembers.find((fm: any) => fm.created_at)?.created_at ||
            null,
          version:
            virtualOvr?.version ||
            dossierMember?.version ||
            familyMembers.find((fm: any) => fm.version && fm.version !== "v.Local")?.version ||
            familyMembers[0]?.version ||
            "v.Local",
          mason_id: pData.mason_id || (familyMembers.length > 0 ? familyMembers[0].mason_id : null),
          mason_is_verified: Boolean(
            pData.mason_is_verified || familyMembers.some((fm: any) => fm.mason_is_verified)
          ),
          mason_profile_id:
            pData.mason_profile_id ||
            familyMembers.find((fm: any) => fm.mason_profile_id)?.mason_profile_id ||
            null,
          lineage_root_pubkey:
            pData.lineage_root_pubkey ||
            familyMembers.find((fm: any) => fm.lineage_root_pubkey)?.lineage_root_pubkey ||
            null,
          _ungroupedSetId:
            familyMembers.find((fm: any) => fm._ungroupedSetId)?._ungroupedSetId || undefined,
          _ungroupedSetName:
            familyMembers.find((fm: any) => fm._ungroupedSetName)?._ungroupedSetName || undefined,
          compliance_tier: Math.max(0, ...familyMembers.map((m: any) => Number(m?.compliance_tier ?? 0))),
          status: folderStatus,
          status_reason: (() => {
            const cand =
              virtualOvr?.status_reason ??
              dossierMember?.status_reason ??
              pData.status_reason ??
              familyMembers.find((fm: any) => fm.status_reason)?.status_reason ??
              "";
            const trimmed = String(cand || "").trim();
            if (!trimmed || /^\[ARCHITECT\b/i.test(trimmed)) return undefined;
            return trimmed;
          })(),
          manifest_url: virtualOvr?.manifest_url || dossierMember?.manifest_url || familyEdgeManifestUrl,
          color: "var(--accent)",
          isSynced: hasSyncedFamilyMember,
          isLocalOverride: !!(virtualOvr || dossierMember),
          isVirtual: true,
          isParent: true,
          isFlavorFolder: false,
          highlanderGroupId:
            familyMembers.find((fm: any) => fm.highlanderGroupId)?.highlanderGroupId || null,
          highlanderSlotKey:
            familyMembers.find((fm: any) => fm.highlanderSlotKey)?.highlanderSlotKey || null,
          highlanderSlotName:
            familyMembers.find((fm: any) => fm.highlanderSlotName)?.highlanderSlotName || null,
          twins: folderTwins,
          requirements: folderDeps.length > 0 ? folderDeps : undefined,
          flavors: [...familyMembers].sort((a, b) => {
            if (a.relationshipType === "beta" && b.relationshipType !== "beta") return 1;
            if (a.relationshipType !== "beta" && b.relationshipType === "beta") return -1;
            return 0;
          }),
        });
      });
      const localOvr = JSON.parse(
        localStorage.getItem("sanctuary_local_overrides") || "{}",
      );
      const wsStorageKey = `sanctuary_${useStore.getState().activeWorkspaceId}_playsets`;
      const rawLocalSts = JSON.parse(
        localStorage.getItem(wsStorageKey) || "[]",
      );
      const localSts = Array.isArray(rawLocalSts)
        ? rawLocalSts.filter((entry: any) => {
            if (!entry || !String(entry.id || "").startsWith("f_")) return true;
            if (Array.isArray(entry.mods)) return true;
            const hasName = Boolean(String(entry.name || "").trim());
            const hasItems = Array.isArray(entry.items) && entry.items.length > 0;
            return hasName || hasItems;
          })
        : [];
      if (Array.isArray(rawLocalSts) && localSts.length !== rawLocalSts.length) {
        try {
          localStorage.setItem(wsStorageKey, JSON.stringify(localSts));
        } catch {}
        useStore.getState().setPlaySets(localSts);
      }
      let overriddenMods = physicalMods.map((m: any) => {
        const ovr = localOvr[m.hash];
        const hasEdge = Boolean(m.hash && edgeLogic[String(m.hash)]);
        if (ovr && (!hasEdge || ovr.is_user_dossier === true)) {
          return { ...m, ...ovr, isLocalOverride: true };
        }
        return m;
      });
      const localVirtualCards: any[] = [];
      const modToPlaysetMap = new Map<string, any>();
      const validLocalFolderSets: any[] = [];
      localSts.forEach((set: any) => {
        if (!set || !set.id || !Array.isArray(set.items) || Array.isArray(set.mods)) return;
        const setIdStr = String(set.id);
        if (!setIdStr.startsWith("f_") && !setIdStr.startsWith("local_")) return;
        const cleanSetName = String(set.name || "").trim();
        const setItemHashes = new Set<string>(set.items);
        const hasMatchingMember = overriddenMods.some((m: any) => setItemHashes.has(m.hash));
        if (!cleanSetName && !hasMatchingMember) return;
        setItemHashes.forEach((h) => modToPlaysetMap.set(h, set.id));
        validLocalFolderSets.push({ set, setItemHashes });
      });
      overriddenMods = overriddenMods.map((m: any) => {
        const assignedSetId = modToPlaysetMap.get(m.hash);
        return assignedSetId
          ? {
              ...m,
              localFolderId: String(assignedSetId),
              setId: m.setId || String(assignedSetId),
            }
          : {
              ...m,
              localFolderId: undefined,
            };
      });
      validLocalFolderSets.forEach(({ set, setItemHashes }) => {
        const setMembers = overriddenMods.filter((m: any) =>
          setItemHashes.has(m.hash),
        );
        const isSet = !!set.isCollection;
        const brokenCount = setMembers.filter((m: any) => typeof m.status === 'string' && m.status.toLowerCase().includes("broken")).length;
        const unstableCount = setMembers.filter((m: any) => typeof m.status === 'string' && m.status.toLowerCase().includes("unstable")).length;
        const stableCount = setMembers.filter((m: any) => m.status === (t("status_stable", "STABLE"))).length;
        const isAllStable = setMembers.length > 0 && stableCount === setMembers.length;

        let folderStatus = "";
        if (brokenCount > 0) {
          folderStatus = t("status_corrupted", "Corrupted");
        } else if (unstableCount > 0) {
          folderStatus = t("label_unstable", "Unstable");
        } else if (isAllStable) {
          folderStatus = t("status_stable", "STABLE");
        } else {
          folderStatus = t("local_node", "Local Folder");
        }

        localVirtualCards.push({
          hash: "local_set_" + set.id,
          name: "LOCAL_SET_" + set.id,
          dbId: String(set.id),
          displayName: (set.name || "").toUpperCase(),
          author: "Local Override",
          status: folderStatus,
          color: isSet ? "var(--accent)" : "var(--success)",
          isSynced: false,
          isVirtual: true,
          isParent: true,
          isCollection: isSet,
          url: set.url || null,
          isLocalOverride: true,
          image_url: "",
          flavors: setMembers,
        });
      });
      const rawMasterList = [
        ...virtualCards.map((m: any) => localOvr[m.hash] ? { ...m, ...localOvr[m.hash], isLocalOverride: true } : m),
        ...localVirtualCards.map((m: any) => localOvr[m.hash] ? { ...m, ...localOvr[m.hash], isLocalOverride: true } : m),
        ...overriddenMods,
      ];

      await yieldToMain();

      const rawByHashOrDbId = new Map<string, any>();
      rawMasterList.forEach((rm: any) => {
        if (rm.hash) rawByHashOrDbId.set(String(rm.hash), rm);
        if (rm.dbId) rawByHashOrDbId.set(String(rm.dbId), rm);
      });

      const conflictsById = new Map<string, any[]>();
      const conflictsByName = new Map<string, any[]>();
      const pushConflict = (map: Map<string, any[]>, key: string, c: any) => {
        if (!key) return;
        let arr = map.get(key);
        if (!arr) {
          arr = [];
          map.set(key, arr);
        }
        arr.push(c);
      };
      for (const c of globalConflicts) {
        if (c.mod_a_id != null) pushConflict(conflictsById, String(c.mod_a_id), c);
        if (c.mod_b_id != null) pushConflict(conflictsById, String(c.mod_b_id), c);
        if (c.mod_a) pushConflict(conflictsByName, String(c.mod_a).toUpperCase(), c);
        if (c.mod_b) pushConflict(conflictsByName, String(c.mod_b).toUpperCase(), c);
      }

      const masterList = rawMasterList.map((m: any) => {
        if (!m.name || globalConflicts.length === 0) return m;
        const cleanName = m.name.split(/[\\/]/).pop()?.replace(extRegex, "").toUpperCase() || "";
        const cleanDisplayName = m.displayName?.toUpperCase() || "";
        const upperHash = m.hash ? String(m.hash).toUpperCase() : "";

        const matchedSet = new Set<any>();
        if (m.dbId != null) {
          const list = conflictsById.get(String(m.dbId));
          if (list) for (const c of list) matchedSet.add(c);
        }
        if (m.hash) {
          const list = conflictsById.get(String(m.hash));
          if (list) for (const c of list) matchedSet.add(c);
        }
        if (cleanName) {
          const list = conflictsByName.get(cleanName);
          if (list) for (const c of list) matchedSet.add(c);
        }
        if (cleanDisplayName && cleanDisplayName !== cleanName) {
          const list = conflictsByName.get(cleanDisplayName);
          if (list) for (const c of list) matchedSet.add(c);
        }
        if (upperHash) {
          const list = conflictsByName.get(upperHash);
          if (list) for (const c of list) matchedSet.add(c);
        }

        if (matchedSet.size === 0) return m;

        const myConflicts = Array.from(matchedSet).map((c: any) => {
          const isModA =
            (m.dbId && c.mod_a_id === m.dbId) ||
            (m.hash && c.mod_a_id === m.hash) ||
            (c.mod_a && String(c.mod_a).toUpperCase() === cleanName) ||
            (c.mod_a && String(c.mod_a).toUpperCase() === cleanDisplayName);
          const enemyId = isModA ? c.mod_b_id : c.mod_a_id;
          const enemyLegacyName = isModA ? c.mod_b : c.mod_a;
          const matchedEnemy = enemyId
            ? rawByHashOrDbId.get(String(enemyId))
            : null;
          return {
            id: c.id,
            enemy_id: enemyId,
            enemy_name: matchedEnemy?.displayName || matchedEnemy?.name || enemyLegacyName,
            severity_rank: c.severity_rank,
            resolution_note: c.resolution_note
          };
        });
        return { ...m, conflicts: myConflicts.length > 0 ? myConflicts : undefined };
      });

      const activePersistentQuarantine = persistentQuarantineItems.filter(
        (q: any) => q?.name && !recentlyShreddedSet.has(q.name)
      );
      const detectedMalware = masterList.filter(
        (m: any) =>
          (Number(m.compliance_tier) === 8 ||
            (typeof m.status === "string" &&
              m.status.includes("QUARANTINED") &&
              !(Number(m.compliance_tier ?? 0) >= 1 && Number(m.compliance_tier ?? 0) <= 7))) &&
          !m.isVirtual &&
          !m.isLocalOverride
      );
      if (detectedMalware.length > 0) {
        const hydratedDetectedMalware = await Promise.all(
          detectedMalware.map(async (m: any) => {
            if (m.volatile_original_path) return m;
            try {
              const filename = (m.path || m.name || "").split(/[/\\]/).pop() || m.name || "";
              const volatileOrig = await invoke<string | null>("get_volatile_original_path", {
                hash: m.hash || "",
                filename,
              });
              if (volatileOrig) {
                return { ...m, volatile_original_path: volatileOrig };
              }
            } catch { }
            return m;
          })
        );

        const combinedDetected = [...activePersistentQuarantine];
        for (const h of hydratedDetectedMalware) {
          const exists = combinedDetected.some(
            (p: any) =>
              (p.name && h.name && p.name === h.name) ||
              (p.hash && h.hash && p.hash === h.hash)
          );
          if (!exists) combinedDetected.push(h);
        }

        setMalwareAlert((prev: any[]) => {
          if (!prev || prev.length === 0) return combinedDetected;
          const updatedPrev = prev
            .filter((p: any) => !recentlyShreddedSet.has(p.name))
            .map((p: any) => {
              const match = combinedDetected.find(
                (m: any) =>
                  (m.hash && p.hash === m.hash) ||
                  (m.name && p.name === m.name) ||
                  (m.dbId && p.dbId === m.dbId)
              );
              return match
                ? {
                  ...p,
                  ...match,
                  volatile_original_path:
                    match.volatile_original_path || p.volatile_original_path,
                }
                : p;
            });
          const newAlerts = combinedDetected.filter(
            (m: any) =>
              !updatedPrev.some(
                (p: any) =>
                  (m.hash && p.hash === m.hash) ||
                  (m.name && p.name === m.name) ||
                  (m.dbId && p.dbId === m.dbId)
              )
          );
          return [...updatedPrev, ...newAlerts];
        });

        notifyOS("Radar Sweep Alert", `Sanctuary OS has detected ${hydratedDetectedMalware.length} dangerous artifacts during the radar sweep.`, 'MALWARE_ALERT');

        if (localStorage.getItem("sanctuary_share_malware_reports") === "true") {
          for (const m of hydratedDetectedMalware) {
            await submitThreatManifestToSpoke(m, {
              isAuto: true,
              defaultSignature: "Radar Sweep Detection",
            });
          }
        }
      } else if (activePersistentQuarantine.length > 0) {
        setMalwareAlert((prev: any[]) => {
          if (!prev || prev.length === 0) return activePersistentQuarantine;
          return activePersistentQuarantine.map((qItem: any) => {
            const existing = prev.find(
              (p: any) =>
                (qItem.hash && p.hash === qItem.hash) ||
                (qItem.name && p.name === qItem.name)
            );
            return existing?.volatile_original_path && !qItem.volatile_original_path
              ? { ...qItem, volatile_original_path: existing.volatile_original_path }
              : qItem;
          });
        });
      } else {
        setMalwareAlert([]);
      }

      const prevList = useStore.getState().modList;
      const flatPrevList = prevList.flatMap((p: any) => (Array.isArray(p?.flavors) ? [...p.flavors, p] : [p]));
      const prevByHash = new Map(flatPrevList.filter((p: any) => p?.hash).map((p: any) => [p.hash, p]));
      const prevByName = new Map(flatPrevList.filter((p: any) => p?.name).map((p: any) => [p.name, p]));
      const cachedNetUpdates = useStore.getState().networkUpdates;
      const netUpdated = Array.isArray(cachedNetUpdates?.updated) ? cachedNetUpdates.updated : [];
      const netBroken = Array.isArray(cachedNetUpdates?.broken) ? cachedNetUpdates.broken : [];
      const netObsolete = Array.isArray(cachedNetUpdates?.obsolete) ? cachedNetUpdates.obsolete : [];

      const netUpdatedByHash = new Map<string, any>();
      const netUpdatedByName = new Map<string, any>();
      for (const u of netUpdated) {
        if (u?.hash) netUpdatedByHash.set(u.hash, u);
        if (u?.name) netUpdatedByName.set(u.name, u);
      }
      const netBrokenHashes = new Set<string>();
      const netBrokenNames = new Set<string>();
      for (const b of netBroken) {
        if (b?.hash) netBrokenHashes.add(b.hash);
        if (b?.name) netBrokenNames.add(b.name);
      }
      const netObsoleteHashes = new Set<string>();
      const netObsoleteNames = new Set<string>();
      for (const o of netObsolete) {
        if (o?.hash) netObsoleteHashes.add(o.hash);
        if (o?.name) netObsoleteNames.add(o.name);
      }

      const preserveModState = (m: any): any => {
        const existing = prevByHash.get(m.hash) || prevByName.get(m.name);
        const netUpd = (m.hash && netUpdatedByHash.get(m.hash)) || (m.name && netUpdatedByName.get(m.name));
        const isNetBroken = Boolean((m.hash && netBrokenHashes.has(m.hash)) || (m.name && netBrokenNames.has(m.name)));
        const isNetObsolete = Boolean((m.hash && netObsoleteHashes.has(m.hash)) || (m.name && netObsoleteNames.has(m.name)));
        const hasLocalStatusOvr = Boolean(earlyLocalOvr?.[m.hash]?.status);

        let nextFlavors = m.flavors;
        if (Array.isArray(m.flavors)) {
          nextFlavors = m.flavors.map(preserveModState);
        }

        if (existing) {
          const isSameHash = existing.hash === m.hash;
          const cleanMVer = String(m.version || "").toLowerCase().replace(/^v/, '').trim();
          const candidateNewVer = existing.newVersion || netUpd?.newVersion;
          const cleanNewVer = String(candidateNewVer || "").toLowerCase().replace(/^v/, '').trim();
          const isStillOutdated = (isSameHash || !!netUpd) && (cleanMVer !== cleanNewVer && !!cleanNewVer);

          let resolvedStatus = m.status !== t("status_identifying", "Identifying...") ? m.status : (existing.status || m.status);
          if (!hasLocalStatusOvr) {
            if (isNetBroken) resolvedStatus = 'broken';
            else if (isNetObsolete) resolvedStatus = 'obsolete';
          }

          return {
            ...existing,
            ...m,
            conflicts: m.conflicts,
            isVirtual: m.isVirtual !== undefined ? m.isVirtual : existing.isVirtual,
            isLocalVirtual: m.isLocalVirtual !== undefined ? m.isLocalVirtual : existing.isLocalVirtual,
            flavors: nextFlavors !== undefined ? nextFlavors : existing.flavors,
            hasUpdate: isStillOutdated ? (existing.hasUpdate || !!netUpd) : undefined,
            newVersion: isStillOutdated ? candidateNewVer : undefined,
            newGameVersion: isStillOutdated ? (existing.newGameVersion || netUpd?.newGameVersion) : undefined,
            download_url: isStillOutdated ? (existing.download_url || netUpd?.download_url || m.download_url) : m.download_url,
            status: resolvedStatus,
            isSynced: m.isSynced !== undefined ? m.isSynced : existing.isSynced,
            color: m.color !== "var(--text-secondary)" ? m.color : (existing.color || m.color),
          };
        }

        if (netUpd || (!hasLocalStatusOvr && (isNetBroken || isNetObsolete)) || nextFlavors !== m.flavors) {
          return {
            ...m,
            ...(nextFlavors !== undefined ? { flavors: nextFlavors } : {}),
            ...(netUpd ? {
              hasUpdate: true,
              newVersion: netUpd.newVersion,
              newGameVersion: netUpd.newGameVersion,
              download_url: netUpd.download_url || m.download_url,
            } : {}),
            ...(!hasLocalStatusOvr && isNetBroken ? { status: 'broken' } : !hasLocalStatusOvr && isNetObsolete ? { status: 'obsolete' } : {}),
          };
        }
        return m;
      };

      const finalMasterList = masterList.map(preserveModState);

      await yieldToMain();
      setModList(finalMasterList);
      useStore.setState({ isGlobalConfigLoaded: true });
      try {
        localStorage.setItem(radarGroupingSigKey, currentGroupingSig);
        if (!isOfflineMode) {
          localStorage.setItem(radarSyncKey, String(Date.now()));
        }
      } catch {}
      if (!isSilent) {
        setScanProgress({ current: 100, total: 100, message: t("status_done", "Done.") });
        setTimeout(() => setScanProgress({ current: 0, total: 100, message: "" }), 2000);
        setStatus(t("status_radar_done", "SCANNER: Loadout Reorganized."));
      }
      // Note: App.tsx's debounced requestIdleCallback master-cache effect handles single-authority save_master_cache
      // serialization whenever modList's signature changes — avoiding a duplicate main-thread JSON.stringify here.
      setTimeout(async () => {
        await yieldToMain();
        await checkNetworkUpdates(finalMasterList, !isSilent);
        await yieldToMain();
        const stateSnap = useStore.getState();
        const activeBp =
          stateSnap.playSets?.[stateSnap.activePlaySetIndex] ||
          stateSnap.playSets?.find((ps: any) => ps?.name === stateSnap.activeSetName) ||
          stateSnap.playSets?.[0];
        const activeBpName = stateSnap.activeSetName || activeBp?.name;
        if (activeBpName) {
          if (isSilent) {
            ensureBlueprintRadarCacheFresh(activeBpName, activeBp?.mods);
          } else {
            precomputeBlueprintConflicts(activeBpName, undefined, config?.vault_path).catch(() => { });
          }
        }
        if (stateSnap.session?.user?.id) {
          syncDesktopCompanionRadarSnapshot(
            stateSnap.modList?.length > 0 ? stateSnap.modList : finalMasterList,
            stateSnap.session,
            activeBpName,
            stateSnap.selectedVersion,
            {
              playSets: stateSnap.playSets,
              blueprintsCount: stateSnap.playSets?.length,
            }
          ).catch(() => { });
        }
      }, 150);
    } catch (err) {
      console.error("RADAR CRASH:", err);
      useStore.setState({ isGlobalConfigLoaded: true });
      useModalStore.getState().setIsScanning(false);
      useModalStore.getState().setIsSilentScanning(false);
      setScanProgress({ current: 0, total: 100, message: "" });
    } finally {
      useModalStore.getState().setIsScanning(false);
      useModalStore.getState().setIsSilentScanning(false);
      if (pendingSilentResweepRef.current) {
        pendingSilentResweepRef.current = false;
        setTimeout(() => {
          runRadarSweep(true);
        }, 50);
      }
    }
  }

  const runRadarSweepRef = useRef(runRadarSweep);
  runRadarSweepRef.current = runRadarSweep;
  useEffect(() => {
    if (!isDesktop() || typeof window === "undefined") return;
    const onUngroupChanged = () => {
      runRadarSweepRef.current(true);
    };
    window.addEventListener(LOCAL_UNGROUP_CHANGED_EVENT, onUngroupChanged);
    return () => {
      window.removeEventListener(LOCAL_UNGROUP_CHANGED_EVENT, onUngroupChanged);
    };
  }, []);

  const prevSelectedVersionRef = useRef<string>("");
  useEffect(() => {
    if (!isDesktop()) return;
    const cleanVer = String(selectedVersion || "").trim();
    if (!cleanVer) return;
    if (prevSelectedVersionRef.current && prevSelectedVersionRef.current !== cleanVer) {
      (async () => {
        try {
          const cfg: any = await invoke("get_saved_coordinates");
          if (cfg?.vault_path) {
            const swapped = await invoke<any[]>("sync_mod_versions_to_game", {
              vaultPath: cfg.vault_path,
              targetGameVersion: cleanVer,
              versionMetadata: [],
            }).catch(() => []);
            if (Array.isArray(swapped) && swapped.length > 0) {
              runRadarSweep(true, true);
            }
          }
        } catch { }
      })();
    }
    prevSelectedVersionRef.current = cleanVer;
  }, [selectedVersion]);

  return { runRadarSweep, fetchVault, malwareAlert, setMalwareAlert };
}

