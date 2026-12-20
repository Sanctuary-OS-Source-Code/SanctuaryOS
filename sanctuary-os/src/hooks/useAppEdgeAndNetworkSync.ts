import { useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useStore } from "../store";
import { useModalStore } from "../store/modalStore";
import { supabase, getCompiledForkOverlay, setRuntimeUplinkBundle } from "../supabase";
import { upsertExternalWorkspaceFromBundle } from "../utils/externalWorkspaces";
import { listen } from "@tauri-apps/api/event";
import {
  ModData,
  isVersionMatch,
  toHighlanderSlotSlug,
  formatHighlanderSlotLabel,
} from "../shared";
import { isDesktop } from "../utils/envUtils";
import { invalidateCloudSyncCache } from "../utils/cloudSyncGuard";
import { notifyOS } from "../utils/notificationHelper";
import { parseDeepLinkItem } from "../utils/deepLinkParser";
import { canUseAutomatedDirectDownload } from "../utils/verifiedDirectDownloadGate";
import { isStrictTier0VerifiedNexusMod } from "../utils/modSyncAndStatus";
import { precomputeBlueprintConflicts } from "./playset/conflictPrecomputer";

function buildHydratedEdgeLogicEntry(
  existing: any,
  manifest: any,
  meta: {
    manifestUrl?: string;
    artifactId?: string;
    masonId?: string;
    fallbackSha?: string;
    creatorPubkey?: string;
    currentHashes?: string[];
    previousHashes?: string[];
    isMultiModule?: boolean;
  }
): Record<string, any> {
  const prev = existing && typeof existing === "object" ? existing : {};
  const atomic = manifest?.atomic_logic && typeof manifest.atomic_logic === "object"
    ? manifest.atomic_logic
    : {};
  const artifact = manifest?.artifact && typeof manifest.artifact === "object"
    ? manifest.artifact
    : {};
  const payload = manifest?.payload && typeof manifest.payload === "object"
    ? manifest.payload
    : {};

  const compatArr =
    Array.isArray(artifact.compatible_versions) && artifact.compatible_versions.length > 0
      ? artifact.compatible_versions.map((v: any) => String(v || "").trim()).filter(Boolean)
      : artifact.game_version
        ? [String(artifact.game_version).trim()].filter(Boolean)
        : Array.isArray(prev.compatible_versions)
          ? prev.compatible_versions
          : [];

  const resolvedStatus =
    artifact.status ?? (manifest as any)?.status ?? atomic.status ?? prev.status;
  const normStatus = String(resolvedStatus || "").toLowerCase().trim();
  const resolvedStatusReason =
    artifact.status_reason !== undefined
      ? artifact.status_reason
      : (manifest as any)?.status_reason !== undefined
        ? (manifest as any).status_reason
        : normStatus === "stable"
          ? ""
          : prev.status_reason;

  const next: Record<string, any> = {
    ...prev,
    ...atomic,
    manifest_url: meta.manifestUrl || prev.manifest_url,
    artifact_id: artifact.id || meta.artifactId || prev.artifact_id,
    name: artifact.name || meta.artifactId || prev.name,
    ...(meta.isMultiModule && artifact.name ? { parentName: artifact.name } : {}),
    author: artifact.author || meta.masonId || prev.author,
    version: artifact.version || prev.version,
    game_version: artifact.game_version ?? prev.game_version,
    compatible_versions: compatArr,
    status: resolvedStatus,
    status_reason: resolvedStatusReason,
    description:
      artifact.description !== undefined ? artifact.description : prev.description,
    category: artifact.category !== undefined ? artifact.category : prev.category,
    sub_type: artifact.sub_type !== undefined ? artifact.sub_type : prev.sub_type,
    image_url: artifact.image_url !== undefined ? artifact.image_url : prev.image_url,
    is_paid: artifact.is_paid !== undefined ? artifact.is_paid : prev.is_paid,
    is_early_access:
      artifact.is_early_access !== undefined
        ? artifact.is_early_access
        : prev.is_early_access,
    direct_download_consent:
      artifact.direct_download_consent !== undefined
        ? artifact.direct_download_consent
        : prev.direct_download_consent,
    metadata_revision: artifact.metadata_revision ?? prev.metadata_revision,
    metadata_updated_at: artifact.metadata_updated_at ?? prev.metadata_updated_at,
    creator_pubkey:
      manifest?.signature?.public_key_b64 ||
      meta.creatorPubkey ||
      prev.creator_pubkey,
    download_url: payload.download_url || prev.download_url,
    mirrors: Array.isArray(payload.mirrors)
      ? payload.mirrors.map((m: any) => String(m || "").trim()).filter(Boolean)
      : Array.isArray(prev.mirrors)
        ? prev.mirrors
        : [],
    sha256: payload.sha256 || meta.fallbackSha || prev.sha256,
    archive_sha256: payload.archive_sha256 || prev.archive_sha256,
    current_hashes: Array.isArray(meta.currentHashes)
      ? meta.currentHashes
      : Array.isArray(prev.current_hashes)
        ? prev.current_hashes
        : [],
    previous_hashes: Array.isArray(meta.previousHashes)
      ? meta.previousHashes
      : Array.isArray(prev.previous_hashes)
        ? prev.previous_hashes
        : [],
    modules: Array.isArray(manifest?.modules) ? manifest.modules : prev.modules || [],
    changelog: Array.isArray(manifest?.changelog) ? manifest.changelog : prev.changelog || [],
  };

  if (
    manifest?.atomic_logic &&
    !atomic.highlander_group &&
    !atomic.exclusive_slot
  ) {
    delete next.highlander_group;
    delete next.exclusive_slot;
  }

  return next;
}

export function useAppEdgeAndNetworkSync({
  insertingHashes,
  t,
  setModList,
  vaultPath,
  setLabQueue,
  setNetworkUpdates,
  setDnaMatchQueue,
  setEdgeOverrideQueue,
  runRadarSweepRef,
  setMalwareAlertRef,
  handleDroppedFilesRef,
}: any) {
  const ignoredHashesRef = useRef<Set<string>>(new Set());
  const networkCheckIdRef = useRef<number>(0);
  const pendingDeepLinkDialogsRef = useRef<any[]>([]);
  useEffect(() => {
    let unlistenEdge: (() => void) | null = null;
    let unlistenMalware: (() => void) | null = null;
    let unlistenCloudSessionClean: (() => void) | null = null;
    let unlistenWizard: (() => void) | null = null;
    let unlistenDeepLink: (() => void) | null = null;
    let deepLinkPumpTimer: number | null = null;
    let cancelled = false;

    const handleTriggerRadarSweep = () => {
      if (!cancelled) {
        runRadarSweepRef.current?.();
      }
    };
    window.addEventListener("sanctuary-trigger-radar-sweep", handleTriggerRadarSweep);

    const scheduleNextDeepLinkDialog = () => {
      if (cancelled || deepLinkPumpTimer !== null) return;
      deepLinkPumpTimer = window.setTimeout(() => {
        deepLinkPumpTimer = null;
        if (cancelled) return;
        const modalStore = useModalStore.getState();
        if (modalStore.confirmDialog) {
          if (pendingDeepLinkDialogsRef.current.length > 0) {
            scheduleNextDeepLinkDialog();
          }
          return;
        }
        const nextDialog = pendingDeepLinkDialogsRef.current.shift();
        if (nextDialog) {
          modalStore.setConfirmDialog(nextDialog);
        }
      }, 25);
    };

    const enqueueDeepLinkConfirmDialog = (rawDialog: any) => {
      if (cancelled || !rawDialog) return;
      const origAction = rawDialog.action;
      const origCancel = rawDialog.cancelAction;
      const wrappedDialog = {
        ...rawDialog,
        action: async () => {
          try {
            if (typeof origAction === "function") {
              await origAction();
            }
          } finally {
            scheduleNextDeepLinkDialog();
          }
        },
        cancelAction: () => {
          useModalStore.getState().setConfirmDialog(null);
          if (typeof origCancel === "function") {
            origCancel();
          }
          scheduleNextDeepLinkDialog();
        },
      };
      const modalStore = useModalStore.getState();
      if (modalStore.confirmDialog || pendingDeepLinkDialogsRef.current.length > 0) {
        pendingDeepLinkDialogsRef.current.push(wrappedDialog);
      } else {
        modalStore.setConfirmDialog(wrappedDialog);
      }
    };

    const processIncomingDeepLinks = async (rawItems: unknown) => {
      if (cancelled || !Array.isArray(rawItems) || rawItems.length === 0) return;
      const items = rawItems
        .map((item) => String(item || "").trim())
        .filter(Boolean);
      if (items.length === 0) return;

      const enqueueDirectUrlInstall = (
        targetUrl: string,
        labelName: string,
        suggestedName: string | null,
        targetFolder: string | null,
        expectedSha256: string | null,
        host: string
      ) => {
        if (!/^https:\/\//i.test(targetUrl)) return;
        enqueueDeepLinkConfirmDialog({
          title: t("deep_link_install_title", "Install External {Mod}?"),
          badgeLabel: t("deep_link_install_badge", "Deep-Link Request"),
          icon: t("icon_download", "download"),
          message: t(
            "deep_link_install_message",
            'Download, verify, and install "{name}" from {host} into your {Vault}?'
          )
            .replace("{name}", labelName)
            .replace("{host}", host),
          confirmText: t("btn_install", "Install"),
          confirmIcon: t("icon_download", "download"),
          cancelText: t("cancel", "Cancel"),
          action: async () => {
            try {
              const rawRes = await invoke<string>("download_and_ingest_direct_artifact", {
                url: targetUrl,
                expectedSha256,
                targetFolder,
                forceReplace: false,
                suggestedFileName: suggestedName,
              });
              let parsedRes: any = null;
              try {
                parsedRes = JSON.parse(rawRes);
              } catch {}
              if (parsedRes?.__fomod_wizard && parsedRes?.plan) {
                useModalStore.getState().enqueueInstallerWizard(parsedRes.plan);
              } else {
                const doneMsg = t(
                  "edge_direct_download_complete_msg",
                  "{name} was downloaded, scanned, and installed into your {Vault}."
                ).replace("{name}", labelName);
                notifyOS(t("btn_install", "Install"), doneMsg, "SYSTEM");
                useStore.getState().pushStatus(doneMsg, "success");
                runRadarSweepRef.current?.();
              }
            } catch (err) {
              const errMsg = String(err || "");
              if (errMsg.includes("SHA256_MISMATCH")) {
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
              } else if (
                !errMsg.includes("MALWARE") &&
                !errMsg.includes("DNA_MATCH") &&
                !errMsg.includes("SETTINGS_CONFLICT")
              ) {
                useStore
                  .getState()
                  .pushStatus(
                    t("deep_link_download_failed", "Deep-link download failed: {error}").replace(
                      "{error}",
                      errMsg
                    ),
                    "error"
                  );
              }
            }
          },
        });
      };

      const localPaths: string[] = [];
      const modFallback = t("term_mod", "Mod");
      for (const rawItem of items) {
        const parsedAction = parseDeepLinkItem(rawItem, modFallback);
        if (!parsedAction) continue;

        if (parsedAction.kind === "uplink_prompt") {
          enqueueDeepLinkConfirmDialog({
            title: t("uplink_connect_title", "Connect Spoke Hub Uplink?"),
            badgeLabel: t("uplink_badge", "SANCTUARY-UPLINK"),
            icon: t("icon_hub", "hub"),
            message: t(
              "uplink_connect_confirm_msg",
              "Switch Sanctuary OS runtime cloud connectivity to {host}?"
            ).replace("{host}", parsedAction.supabaseHost),
            confirmText: t("btn_connect", "Connect"),
            confirmIcon: t("icon_hub", "hub"),
            cancelText: t("cancel", "Cancel"),
            action: async () => {
              if (getCompiledForkOverlay()?.uplinkBundle) {
                if (setRuntimeUplinkBundle(parsedAction.rawUri)) {
                  window.location.reload();
                }
              } else {
                const created = upsertExternalWorkspaceFromBundle(parsedAction.rawUri, {
                  confirmProvenance: true,
                });
                if (created) {
                  localStorage.setItem("sanctuary_last_active_workspace", created.id);
                  localStorage.setItem("sanctuary_active_workspace", created.id);
                  useStore.getState().setActiveWorkspaceId(created.id);
                  window.location.reload();
                }
              }
            },
          });
        } else if (parsedAction.kind === "uplink_immediate") {
          if (getCompiledForkOverlay()?.uplinkBundle) {
            if (setRuntimeUplinkBundle(parsedAction.uplinkBundle)) {
              window.location.reload();
            }
          } else {
            const created = upsertExternalWorkspaceFromBundle(parsedAction.uplinkBundle, {
              confirmProvenance: true,
            });
            if (created) {
              localStorage.setItem("sanctuary_last_active_workspace", created.id);
              localStorage.setItem("sanctuary_active_workspace", created.id);
              useStore.getState().setActiveWorkspaceId(created.id);
              window.location.reload();
            }
          }
        } else if (parsedAction.kind === "direct_https_install") {
          enqueueDirectUrlInstall(
            parsedAction.targetUrl,
            parsedAction.labelName,
            parsedAction.suggestedName,
            parsedAction.targetFolder,
            parsedAction.expectedSha256,
            parsedAction.host
          );
        } else if (parsedAction.kind === "guided_browser") {
          enqueueDeepLinkConfirmDialog({
            title: t("deep_link_external_browser_title", "Open External {Mod} Page?"),
            badgeLabel: parsedAction.scheme.toUpperCase(),
            icon: t("icon_open_in_browser", "open_in_browser"),
            message: t(
              "deep_link_external_browser_msg_named",
              'Open "{name}" in Sanctuary Guided Browser? External manager links without a direct HTTPS archive URL require manual download from your browser session.'
            ).replace("{name}", parsedAction.displayName),
            confirmText: t("open_browser", "Open Browser"),
            confirmIcon: t("icon_public", "public"),
            cancelText: t("cancel", "Cancel"),
            action: async () => {
              useModalStore.getState().startGuidedBrowserQueue([
                {
                  id: parsedAction.id,
                  name: parsedAction.displayName,
                  url: parsedAction.browseUrl,
                },
              ]);
            },
          });
        } else if (parsedAction.kind === "local_path") {
          localPaths.push(parsedAction.path);
        }
      }

      if (localPaths.length > 0 && handleDroppedFilesRef?.current) {
        await handleDroppedFilesRef.current(localPaths);
      }
    };
    if (isDesktop()) {
      listen("edge_override_detected", async (event: any) => {
        if (cancelled) return;
          try {
            const payload = event.payload || {};
            const data = payload.override_json ? JSON.parse(payload.override_json) : {};
            let embeddedManifest: any = null;
            if (payload.manifest_json) {
              try {
                embeddedManifest = JSON.parse(payload.manifest_json);
              } catch {}
            } else if (data.last_fetched_metadata) {
              try {
                embeddedManifest = JSON.parse(data.last_fetched_metadata);
              } catch {}
            } else if (data.artifact || data.atomic_logic) {
              embeddedManifest = data;
            }

            const extractedHashes: string[] = Array.isArray(payload.extracted_hashes)
              ? payload.extracted_hashes.filter(Boolean)
              : [];
            const targetHash =
              data.target_hash ||
              embeddedManifest?.payload?.sha256 ||
              extractedHashes[0] ||
              "";
            const archiveHashes: string[] = Array.isArray(data.archive_hashes)
              ? data.archive_hashes.filter(Boolean)
              : [];
            const moduleHashes: string[] = Array.isArray(embeddedManifest?.modules)
              ? embeddedManifest.modules.map((m: any) => m?.sha256).filter(Boolean)
              : [];
            const currentHashes: string[] = Array.isArray(embeddedManifest?.current_hashes)
              ? embeddedManifest.current_hashes.filter(Boolean)
              : [];
            const previousHashes: string[] = Array.isArray(embeddedManifest?.previous_hashes)
              ? embeddedManifest.previous_hashes.filter(Boolean)
              : [];
            const flavorHashes: string[] = Array.isArray(embeddedManifest?.atomic_logic?.flavors)
              ? embeddedManifest.atomic_logic.flavors.filter(Boolean)
              : [];

            const allCandidateHashes = Array.from(
              new Set(
                [
                  targetHash,
                  ...extractedHashes,
                  ...archiveHashes,
                  ...moduleHashes,
                  ...currentHashes,
                  ...previousHashes,
                  ...flavorHashes,
                ].filter(Boolean),
              ),
            );
            const lowerCandidateSet = new Set(allCandidateHashes.map((h) => String(h).toLowerCase()));

            const currentMods = useStore.getState().modList || [];
            const artifactId =
              data.artifact_id ||
              embeddedManifest?.artifact?.id ||
              embeddedManifest?.artifact?.name ||
              targetHash ||
              "edge_artifact";
            const normSlug = (s: string) =>
              String(s || "")
                .split(/[\\/]/)
                .pop()
                ?.replace(/\.[^/.]+$/, "")
                .replace(/[^a-z0-9]/gi, "")
                .toLowerCase() || "";
            const targetSlug = normSlug(embeddedManifest?.artifact?.name || artifactId);

            const matchedMods = currentMods.filter((m: any) => {
              const mh = String(m.hash || "").toLowerCase();
              if (mh && lowerCandidateSet.has(mh)) return true;
              if (Array.isArray(m.flavors)) {
                if (m.flavors.some((f: any) => f.hash && lowerCandidateSet.has(String(f.hash).toLowerCase()))) {
                  return true;
                }
              }
              if (allCandidateHashes.length === 0 && targetSlug && !m.isVirtual) {
                return normSlug(m.name) === targetSlug || normSlug(m.displayName) === targetSlug;
              }
              return false;
            });

            matchedMods.forEach((mm: any) => {
              if (mm.hash) allCandidateHashes.push(mm.hash);
              if (Array.isArray(mm.flavors)) {
                mm.flavors.forEach((f: any) => {
                  if (f.hash) allCandidateHashes.push(f.hash);
                });
              }
            });

            const uniqueFamilyHashes = Array.from(new Set(allCandidateHashes.filter(Boolean)));
            const resolvedHash = matchedMods[0]?.hash || targetHash || uniqueFamilyHashes[0] || "";

            // Only require manual intervention if Rust flagged a conflicting URL on an existing artifact
            if (payload.auto_accepted === false) {
              setEdgeOverrideQueue((prev: any[]) => [...prev, payload]);
              setDnaMatchQueue((prev: any[]) => {
                const isDuplicate = prev.some(
                  (m) => m.reason === "EDGE_OVERRIDE" && m.override_json === payload.override_json,
                );
                if (isDuplicate) return prev;
                return [
                  ...prev,
                  {
                    ...payload,
                    reason: "EDGE_OVERRIDE",
                    hash: resolvedHash,
                    matched_mod_name:
                      matchedMods[0]?.displayName ||
                      matchedMods[0]?.name ||
                      embeddedManifest?.artifact?.name ||
                      artifactId,
                  },
                ];
              });
              return;
            }

            // One-time drag & drop auto-registration: apply metadata, lineage, and edge logic immediately
            const edgeUrl = (data.manifest_url || embeddedManifest?.manifest_url || "").trim();
            const masonId = data.mason_id || embeddedManifest?.artifact?.author || "Unknown";
            const gameId =
              data.game_id ||
              embeddedManifest?.artifact?.game_id ||
              useStore.getState().activeGameSchema?.id ||
              useStore.getState().activeWorkspaceId ||
              "default_workspace";
            const activeVaultPath = useStore.getState().vaultPath || vaultPath;

            let fetchedManifest: any = embeddedManifest;
            if (activeVaultPath && (edgeUrl || artifactId)) {
              try {
                await invoke("register_edge_override", {
                  vaultPath: activeVaultPath,
                  overrideData: {
                    artifact_id: artifactId,
                    mason_id: masonId,
                    game_id: gameId,
                    manifest_url: edgeUrl,
                    target_hash: resolvedHash,
                    archive_hashes: uniqueFamilyHashes.filter((h) => h !== resolvedHash),
                    last_fetched_hash: resolvedHash || undefined,
                    last_fetched_metadata: embeddedManifest ? JSON.stringify(embeddedManifest) : undefined,
                  },
                });
                if (
                  edgeUrl &&
                  /^https?:\/\//i.test(edgeUrl) &&
                  !edgeUrl.includes("your-domain.com") &&
                  !edgeUrl.includes("example.com") &&
                  navigator.onLine
                ) {
                  const synced = await invoke<any>("fetch_and_sync_edge_manifest", {
                    vaultPath: activeVaultPath,
                    artifactId,
                  });
                  if (synced && synced.artifact) fetchedManifest = synced;
                }
              } catch {}
            }

            if (fetchedManifest) {
              if (fetchedManifest.payload?.sha256) uniqueFamilyHashes.push(fetchedManifest.payload.sha256);
              if (Array.isArray(fetchedManifest.modules)) {
                fetchedManifest.modules.forEach((m: any) => {
                  if (m?.sha256) uniqueFamilyHashes.push(m.sha256);
                });
              }
              if (Array.isArray(fetchedManifest.current_hashes)) {
                fetchedManifest.current_hashes.forEach((h: string) => {
                  if (h) uniqueFamilyHashes.push(h);
                });
              }
              if (Array.isArray(fetchedManifest.previous_hashes)) {
                fetchedManifest.previous_hashes.forEach((h: string) => {
                  if (h) uniqueFamilyHashes.push(h);
                });
              }
            }

            const finalHashes = Array.from(new Set(uniqueFamilyHashes.filter(Boolean)));
            const edgeLogicMap = JSON.parse(localStorage.getItem("sanctuary_edge_logic") || "{}");

            const activeCurrentHashes = Array.from(
              new Set(
                [
                  ...extractedHashes,
                  ...(Array.isArray(fetchedManifest?.current_hashes) ? fetchedManifest.current_hashes : []),
                  ...(Array.isArray(fetchedManifest?.modules)
                    ? fetchedManifest.modules.map((m: any) => m?.sha256).filter(Boolean)
                    : []),
                  fetchedManifest?.payload?.sha256 || targetHash,
                ].filter(Boolean),
              ),
            );
            const isMultiModule = activeCurrentHashes.length > 1;
            const prevHashes = Array.isArray(fetchedManifest?.previous_hashes)
              ? fetchedManifest.previous_hashes
              : [];

            for (const h of finalHashes) {
              edgeLogicMap[h] = buildHydratedEdgeLogicEntry(edgeLogicMap[h], fetchedManifest, {
                manifestUrl: edgeUrl || edgeLogicMap[h]?.manifest_url,
                artifactId: fetchedManifest?.artifact?.id || artifactId || data.artifact_id,
                masonId,
                fallbackSha: resolvedHash,
                creatorPubkey: data?.creator_pubkey || fetchedManifest?.signature?.public_key_b64,
                currentHashes: activeCurrentHashes,
                previousHashes: prevHashes,
                isMultiModule,
              });
            }

            localStorage.setItem("sanctuary_edge_logic", JSON.stringify(edgeLogicMap));
            runRadarSweepRef.current?.(true);
          } catch (e) {
            console.error("Failed to process edge_override_detected payload", e);
          }
      }).then((unlisten) => {
        if (cancelled) unlisten();
        else unlistenEdge = unlisten;
      });

      listen("malware_detected", async (event: any) => {
        if (cancelled) return;
        const debounceKey = `${event.payload.hash}`;
        if (!event.payload.hash || insertingHashes.current.has(debounceKey)) return;
        insertingHashes.current.add(debounceKey);
        setTimeout(() => insertingHashes.current.delete(debounceKey), 250);

        setMalwareAlertRef.current?.((prev: any[]) => {
          if (!prev) return [event.payload];
          const existingIdx = prev.findIndex((m) => {
            const mName = (m.name || m.path || "").split(/[/\\]/).pop()?.toLowerCase();
            const pName = (event.payload.name || event.payload.path || "").split(/[/\\]/).pop()?.toLowerCase();
            return event.payload.hash
              ? m.hash === event.payload.hash && (!mName || !pName || mName === pName)
              : m.path === event.payload.path;
          });
          if (existingIdx !== -1) {
            const existing = prev[existingIdx];
            if (event.payload.volatile_original_path && !existing.volatile_original_path) {
              const next = [...prev];
              next[existingIdx] = {
                ...existing,
                volatile_original_path: event.payload.volatile_original_path,
              };
              return next;
            }
            return prev;
          }
          return [...prev, event.payload];
        });

        if (localStorage.getItem("sanctuary_share_malware_reports") === "true") {
          try {
            const { submitThreatManifestToSpoke } = await import("../supabase");
            const { error } = await submitThreatManifestToSpoke(event.payload, {
              isAuto: true,
              defaultSignature: "Malware DNA Match",
            });
            if (error) console.error("Malware Report Insert Error (listen):", error);
          } catch (e) {
            console.error("Malware Report Insert Exception (listen):", e);
          }
        }
      }).then((unlisten) => {
        if (cancelled) unlisten();
        else unlistenMalware = unlisten;
      });

      listen("sanctuary-cloud-session-mods-cleaned", () => {
        if (cancelled) return;
        invalidateCloudSyncCache();
        useStore.getState().pushStatus(
          t(
            "cloud_guard_session_cleaned_toast",
            "Game closed — {Mods} symlinks cleaned so cloud sync stays clear."
          ),
          "success"
        );
      }).then((unlisten) => {
        if (cancelled) unlisten();
        else unlistenCloudSessionClean = unlisten;
      });

      listen("installer_wizard_requested", (event: any) => {
        if (cancelled || !event?.payload) return;
        useModalStore.getState().enqueueInstallerWizard(event.payload);
      }).then((unlisten) => {
        if (cancelled) unlisten();
        else unlistenWizard = unlisten;
      });

      listen("sanctuary-deep-link", (event: any) => {
        if (cancelled) return;
        void processIncomingDeepLinks(event?.payload);
      }).then((unlisten) => {
        if (cancelled) {
          unlisten();
          return;
        }
        unlistenDeepLink = unlisten;
        invoke<string[]>("consume_startup_deep_links")
          .then((startupItems) => {
            if (!cancelled && Array.isArray(startupItems) && startupItems.length > 0) {
              void processIncomingDeepLinks(startupItems);
            }
          })
          .catch(() => {});
      });
    }

    return () => {
      cancelled = true;
      if (deepLinkPumpTimer !== null) {
        window.clearTimeout(deepLinkPumpTimer);
      }
      pendingDeepLinkDialogsRef.current = [];
      window.removeEventListener("sanctuary-trigger-radar-sweep", handleTriggerRadarSweep);
      if (unlistenEdge) unlistenEdge();
      if (unlistenMalware) unlistenMalware();
      if (unlistenCloudSessionClean) unlistenCloudSessionClean();
      if (unlistenWizard) unlistenWizard();
      if (unlistenDeepLink) unlistenDeepLink();
    };
  }, []);

  async function fetchCloudLabQueue() {
    try {
      if (!navigator.onLine || localStorage.getItem("sanctuary_local_only") === "true") return;
      const { data, error } = await supabase
        .from("mod_versions")
        .select(`dna_hash, mods!inner ( name, status )`)
        .eq("mods.status", "under_review");
      if (error) throw error;
      if (data) {
        const cloudQueue = data.map((dbMod: any) => ({
          name: dbMod.mods.name,
          hash: dbMod.dna_hash,
          status: t("status_dd_review", "Under Review"),
          color: "var(--warning)",
          displayName: dbMod.mods.name,
          isSynced: true,
        }));
        setLabQueue(cloudQueue);
      }
    } catch (err) {
      console.error("Failed to fetch cloud lab queue", err);
    }
  }

  async function checkNetworkUpdates(currentModList: ModData[], isManualSweep: boolean = false) {
    const currentCheckId = ++networkCheckIdRef.current;
    try {
      const syncedMods = currentModList.filter(
        (m) => !m.isVirtual,
      );
      if (syncedMods.length === 0) return;
      const broken: any[] = [];
      const obsolete: any[] = [];
      const updated: any[] = [];
      let cloudData: any[] = [];
      let hasError = false;
      const BATCH_SIZE = 120;
      const cloudEligibleMods = syncedMods.filter(
        (m: any) =>
          m.isSynced &&
          m.dbId &&
          Number(m.compliance_tier || 0) === 0 &&
          String(m.status || "").toLowerCase() !== "unverified",
      );
      const allDbIds = [...new Set(cloudEligibleMods.map((m) => m.dbId).filter(Boolean))];
      const idBatches: any[][] = [];
      for (let i = 0; i < allDbIds.length; i += BATCH_SIZE) {
        idBatches.push(allDbIds.slice(i, i + BATCH_SIZE));
      }

      if (idBatches.length > 0) {
        let nextBatchIdx = 0;
        const maxWorkers = Math.min(3, idBatches.length);
        const workers = Array.from({ length: maxWorkers }, async () => {
          while (nextBatchIdx < idBatches.length) {
            const batchIds = idBatches[nextBatchIdx++];
            let { data, error } = await supabase
              .from("mods")
              .select(
                "id, name, status, status_reason, description, category_override, compliance_tier, folder_structure, mason_id, url, lineage_root_pubkey, is_paid, is_early_access, compatible_versions, masons(id, name, is_verified, profile_id), mod_versions(version_label, dna_hash, game_version, download_url)"
              )
              .in("id", batchIds)
              .eq("compliance_tier", 0)
              .order("created_at", { referencedTable: "mod_versions", ascending: false })
              .limit(1, { referencedTable: "mod_versions" });
            if (error) {
              const fb = await supabase
                .from("mods")
                .select(
                  "id, name, status, compliance_tier, folder_structure, mason_id, url, is_paid, is_early_access, compatible_versions, masons(id, name, is_verified, profile_id), mod_versions(version_label, dna_hash, game_version, download_url)"
                )
                .in("id", batchIds)
                .eq("compliance_tier", 0)
                .order("created_at", { referencedTable: "mod_versions", ascending: false })
                .limit(1, { referencedTable: "mod_versions" });
              data = fb.data as any;
              error = fb.error;
            }
            if (error) {
              console.error(error);
              hasError = true;
            }
            if (data) cloudData.push(...data.filter((row: any) => isStrictTier0VerifiedNexusMod(row)));
          }
        });
        await Promise.all(workers);
      }

      // --- DECENTRALIZED STATIC EDGE MANIFEST POLLING (V2 BATCHED) ---
      type EdgeBindingEntry = {
        bindingKey: string;
        manifestUrl: string;
        artifactId: string;
        hashes: Set<string>;
        masonId?: string;
        localHash?: string;
        localVersion?: string;
      };
      const edgeBindings = new Map<string, EdgeBindingEntry>();
      const hashToBindingKey = new Map<string, string>();
      let localOvrMap: Record<string, any> = {};
      let edgeLogicMap: Record<string, any> = {};
      try {
        localOvrMap = JSON.parse(localStorage.getItem("sanctuary_local_overrides") || "{}");
      } catch (e) {}
      try {
        edgeLogicMap = JSON.parse(localStorage.getItem("sanctuary_edge_logic") || "{}");
      } catch (e) {}

      const addEdgeBinding = (
        url: string | undefined,
        hash?: string,
        artifactId?: string,
        masonId?: string,
        localVersion?: string,
      ) => {
        if (!url) return;
        const cleanUrl = url.trim();
        if (
          !/^https:\/\//i.test(cleanUrl) ||
          cleanUrl.includes("your-domain.com") ||
          cleanUrl.includes("example.com")
        ) {
          return;
        }
        const cleanHash = hash ? String(hash).trim() : "";
        const hashLookupKey = cleanHash ? `${cleanUrl}::${cleanHash.toLowerCase()}` : "";
        const existingKeyForHash = hashLookupKey ? hashToBindingKey.get(hashLookupKey) : undefined;

        const normArtifactId = String(artifactId || cleanHash || cleanUrl).trim();
        const compositeKey = existingKeyForHash || `${cleanUrl}::${normArtifactId.toLowerCase()}`;

        if (!edgeBindings.has(compositeKey)) {
          edgeBindings.set(compositeKey, {
            bindingKey: compositeKey,
            manifestUrl: cleanUrl,
            artifactId: normArtifactId,
            hashes: new Set<string>(),
            masonId,
            localHash: cleanHash || undefined,
            localVersion: localVersion || undefined,
          });
        }
        const entry = edgeBindings.get(compositeKey)!;
        if (artifactId && (!entry.artifactId || entry.artifactId === entry.localHash)) {
          entry.artifactId = String(artifactId).trim();
        }
        if (masonId && !entry.masonId) entry.masonId = masonId;
        if (cleanHash) {
          entry.hashes.add(cleanHash);
          if (!entry.localHash) entry.localHash = cleanHash;
          hashToBindingKey.set(hashLookupKey, compositeKey);
        }
        if (localVersion && !entry.localVersion) {
          entry.localVersion = localVersion;
        }
      };

      const storeSnapshot = useStore.getState();
      const currentVaultPath = storeSnapshot.vaultPath || vaultPath;
      const activeGameId = String(
        storeSnapshot.activeWorkspaceId || storeSnapshot.activeGameSchema?.id || "",
      ).trim();
      let edgeLogicDirty = false;
      const sqlitePubkeyByArtifact = new Map<string, string>();

      if (isDesktop() && currentVaultPath) {
        try {
          const sqliteRows = await invoke<any[]>("get_all_edge_manifests", {
            vaultPath: currentVaultPath,
            gameId: activeGameId || null,
          });
          for (const row of sqliteRows || []) {
            if (row?.artifact_id && row?.creator_pubkey) {
              sqlitePubkeyByArtifact.set(
                String(row.artifact_id).toLowerCase(),
                String(row.creator_pubkey).trim()
              );
            }
            addEdgeBinding(row.manifest_url, row.target_hash, row.artifact_id, row.mason_id);
            const rowHashes = [
              row.target_hash,
              ...(Array.isArray(row.archive_hashes) ? row.archive_hashes : []),
            ].filter(Boolean);
            rowHashes.forEach((ah: string) =>
              addEdgeBinding(row.manifest_url, ah, row.artifact_id, row.mason_id),
            );
            if (row.last_fetched_metadata) {
              try {
                const cachedManifest = JSON.parse(row.last_fetched_metadata);
                if (cachedManifest && cachedManifest.artifact) {
                  const cachedCurrent = Array.isArray(cachedManifest.current_hashes)
                    ? cachedManifest.current_hashes
                    : [];
                  const cachedPrev = Array.isArray(cachedManifest.previous_hashes)
                    ? cachedManifest.previous_hashes
                    : [];
                  for (const rh of rowHashes) {
                    if (!edgeLogicMap[rh]) {
                      edgeLogicMap[rh] = buildHydratedEdgeLogicEntry(undefined, cachedManifest, {
                        manifestUrl: row.manifest_url,
                        artifactId: cachedManifest.artifact?.id || row.artifact_id,
                        masonId: row.mason_id,
                        fallbackSha: row.target_hash,
                        creatorPubkey: row.creator_pubkey,
                        currentHashes: cachedCurrent,
                        previousHashes: cachedPrev,
                        isMultiModule: cachedCurrent.length > 1,
                      });
                      edgeLogicDirty = true;
                    } else if (row.creator_pubkey && !edgeLogicMap[rh].creator_pubkey) {
                      edgeLogicMap[rh].creator_pubkey = row.creator_pubkey;
                      edgeLogicDirty = true;
                    }
                  }
                }
              } catch {}
            }
          }
        } catch (e) {}
      }

      Object.entries(localOvrMap).forEach(([h, ovr]: [string, any]) => {
        if (ovr?.manifest_url) {
          addEdgeBinding(ovr.manifest_url, h, ovr.artifact_id || ovr.displayName, ovr.author, ovr.version);
        } else if (typeof ovr?.url === "string" && /\.json(\?.*)?$/i.test(ovr.url.trim())) {
          addEdgeBinding(ovr.url.trim(), h, ovr.artifact_id || ovr.displayName, ovr.author, ovr.version);
        }
      });
      Object.entries(edgeLogicMap).forEach(([h, logic]: [string, any]) => {
        if (logic?.manifest_url) {
          addEdgeBinding(logic.manifest_url, h, logic.artifact_id || logic.name, logic.author, logic.version);
        }
      });
      syncedMods.forEach((m: any) => {
        if (m.manifest_url && m.hash) {
          addEdgeBinding(m.manifest_url, m.hash, m.artifact_id || m.displayName || m.name, m.author, m.version);
        } else if (
          m.hash &&
          typeof m.url === "string" &&
          /\.json(\?.*)?$/i.test(m.url.trim()) &&
          (Number(m.compliance_tier || 0) >= 1 || !m.dbId || String(m.status || "").toLowerCase() === "unverified")
        ) {
          addEdgeBinding(m.url.trim(), m.hash, m.artifact_id || m.displayName || m.name, m.author, m.version);
        }
      });

      if (hasError && cloudData.length === 0 && edgeBindings.size === 0) {
        console.warn("Network check encountered errors and returned no data. Aborting to prevent wiping cached updates.");
        return;
      }

      if (edgeBindings.size > 0 && navigator.onLine && isDesktop() && currentVaultPath) {
        const bindingList = Array.from(edgeBindings.values());
        const urlBindingCounts = new Map<string, number>();
        for (const b of bindingList) {
          urlBindingCounts.set(b.manifestUrl, (urlBindingCounts.get(b.manifestUrl) || 0) + 1);
        }

        const targets = bindingList.map((b) => ({
          artifact_id: b.artifactId,
          manifest_url: b.manifestUrl,
          local_hash: b.localHash || Array.from(b.hashes)[0] || null,
          local_version: b.localVersion || null,
        }));

        try {
          const pollResults = await invoke<any[]>("poll_edge_manifests_batch", {
            vaultPath: currentVaultPath,
            gameId: activeGameId,
            targets,
            force: Boolean(isManualSweep),
          });

          const resultsByKey = new Map<string, any>();
          for (const item of pollResults || []) {
            if (item?.manifest_url && item?.artifact_id) {
              resultsByKey.set(
                `${String(item.manifest_url).trim()}::${String(item.artifact_id).trim().toLowerCase()}`,
                item,
              );
            }
          }

          for (let idx = 0; idx < bindingList.length; idx++) {
            const binding = bindingList[idx];
            const manifestUrl = binding.manifestUrl;
            const itemResult =
              resultsByKey.get(`${manifestUrl}::${binding.artifactId.toLowerCase()}`) ||
              pollResults?.[idx];
            const manifest = itemResult?.manifest;
            if (!manifest || !manifest.artifact) continue;

            const currentReleaseHashes = new Set<string>(
              [
                manifest.payload?.sha256,
                ...(Array.isArray(manifest.current_hashes) ? manifest.current_hashes : []),
                ...(Array.isArray(manifest.modules)
                  ? manifest.modules.map((m: any) => m?.sha256)
                  : []),
              ]
                .filter(Boolean)
                .map((h: any) => String(h).toLowerCase().trim()),
            );

            const previousLineageHashes = new Set<string>(
              (Array.isArray(manifest.previous_hashes) ? manifest.previous_hashes : [])
                .filter(Boolean)
                .map((h: any) => String(h).toLowerCase().trim()),
            );

            const allFamilyHashes = new Set<string>(
              [
                ...Array.from(binding.hashes),
                manifest.payload?.sha256,
                ...(Array.isArray(manifest.current_hashes) ? manifest.current_hashes : []),
                ...(Array.isArray(manifest.modules)
                  ? manifest.modules.map((m: any) => m?.sha256)
                  : []),
                ...(Array.isArray(manifest.previous_hashes) ? manifest.previous_hashes : []),
                ...(Array.isArray(manifest.atomic_logic?.flavors) ? manifest.atomic_logic.flavors : []),
              ].filter(Boolean),
            );

            const lowerFamilyHashes = new Set<string>(
              Array.from(allFamilyHashes).map((h) => h.toLowerCase()),
            );
            const isSharedUrl = (urlBindingCounts.get(manifestUrl) || 0) > 1;
            const matchedLocalMods = syncedMods.filter((m: any) => {
              const mHashLower = m.hash ? String(m.hash).toLowerCase() : "";
              if (mHashLower && lowerFamilyHashes.has(mHashLower)) return true;
              if (!isSharedUrl) {
                return (
                  m.manifest_url === manifestUrl ||
                  (m.hash && edgeLogicMap[m.hash]?.manifest_url === manifestUrl) ||
                  (m.hash && localOvrMap[m.hash]?.manifest_url === manifestUrl)
                );
              }
              const needle = String(manifest.artifact?.id || binding.artifactId || "").toLowerCase();
              const mNameLower = String(m.displayName || m.name || "").toLowerCase();
              return Boolean(needle && mNameLower && mNameLower === needle);
            });

            matchedLocalMods.forEach((m: any) => {
              if (m.hash) allFamilyHashes.add(m.hash);
            });

            const isMultiModule = currentReleaseHashes.size > 1 || matchedLocalMods.length > 1;
            const resolvedCreatorPubkey =
              manifest?.signature?.public_key_b64 ||
              sqlitePubkeyByArtifact.get(
                String(manifest.artifact?.id || binding.artifactId || "").toLowerCase()
              ) ||
              sqlitePubkeyByArtifact.get(binding.artifactId.toLowerCase()) ||
              undefined;

            for (const famHash of allFamilyHashes) {
              if (manifest.atomic_logic || manifest.artifact) {
                const prevSerialized = JSON.stringify(edgeLogicMap[famHash] || null);
                const nextEntry = buildHydratedEdgeLogicEntry(edgeLogicMap[famHash], manifest, {
                  manifestUrl,
                  artifactId: manifest.artifact?.id || binding.artifactId,
                  masonId: binding.masonId,
                  creatorPubkey: resolvedCreatorPubkey,
                  currentHashes: Array.from(currentReleaseHashes),
                  previousHashes: Array.from(previousLineageHashes),
                  isMultiModule,
                });
                if (JSON.stringify(nextEntry) !== prevSerialized) {
                  edgeLogicMap[famHash] = nextEntry;
                  edgeLogicDirty = true;
                }
              }
            }

            if (matchedLocalMods.length > 0) {
              const latestSha = String(manifest.payload?.sha256 || "").toLowerCase().trim();
              const expectedDownloadSha =
                String(
                  manifest.payload?.archive_sha256 || manifest.payload?.sha256 || ""
                ).trim() || undefined;
              const edgeMirrors = Array.isArray(manifest.payload?.mirrors)
                ? manifest.payload.mirrors.map((m: any) => String(m || "").trim()).filter(Boolean)
                : [];
              const cleanEdgeVer = String(manifest.artifact?.version || "").toLowerCase().replace(/^v/, "").trim();
              const edgeStatusRaw = String(
                manifest.artifact?.status ||
                  manifest.status ||
                  manifest.atomic_logic?.status ||
                  "",
              )
                .toLowerCase()
                .trim();

              for (const localMod of matchedLocalMods) {
                const localHash = String(localMod.hash || "").toLowerCase().trim();
                const cleanLocalVer = String(localMod.version || "").toLowerCase().replace(/^v/, "").trim();

                if (edgeStatusRaw === "broken" || edgeStatusRaw === "corrupted") {
                  if (!broken.some((b) => (b.hash && b.hash === localMod.hash) || b.name === localMod.name)) {
                    broken.push(localMod);
                  }
                } else if (edgeStatusRaw === "obsolete") {
                  if (!obsolete.some((o) => (o.hash && o.hash === localMod.hash) || o.name === localMod.name)) {
                    obsolete.push(localMod);
                  }
                }

                const isInCurrentRelease = Boolean(localHash && currentReleaseHashes.has(localHash));
                const isDeprecatedLineageHash = Boolean(localHash && previousLineageHashes.has(localHash));
                const hashDiffers = isDeprecatedLineageHash || Boolean(latestSha && localHash && !isInCurrentRelease && latestSha !== localHash);
                const versionDiffers = Boolean(
                  cleanEdgeVer &&
                  cleanLocalVer &&
                  cleanLocalVer !== "local" &&
                  cleanLocalVer !== ".local" &&
                  cleanEdgeVer !== cleanLocalVer &&
                  !isInCurrentRelease,
                );

                if (hashDiffers || versionDiffers) {
                  if (!updated.some((u) => u.hash === localMod.hash && u.name === localMod.name)) {
                    const edgeCandidate = {
                      ...localMod,
                      newVersion: manifest.artifact?.version || "Update",
                      newGameVersion: manifest.artifact?.game_version,
                      compatible_versions:
                        Array.isArray(manifest.artifact?.compatible_versions) &&
                        manifest.artifact.compatible_versions.length > 0
                          ? manifest.artifact.compatible_versions
                          : manifest.artifact?.game_version
                            ? [manifest.artifact.game_version]
                            : localMod.compatible_versions,
                      download_url: manifest.payload?.download_url || manifestUrl,
                      url: localMod.url || manifestUrl,
                      manifest_url: manifestUrl,
                      expected_sha256: expectedDownloadSha,
                      expectedSha256: expectedDownloadSha,
                      mirrors: edgeMirrors,
                      creator_pubkey: resolvedCreatorPubkey,
                      creatorPubkey: resolvedCreatorPubkey,
                      is_paid: manifest.artifact?.is_paid ?? (localMod as any).is_paid,
                      is_early_access:
                        manifest.artifact?.is_early_access ?? (localMod as any).is_early_access,
                      direct_download_consent: manifest.artifact?.direct_download_consent,
                      edge_changelog: manifest.changelog || [],
                      is_edge_update: true,
                    };
                    updated.push({
                      ...edgeCandidate,
                      isVerifiedDirectAllowed: canUseAutomatedDirectDownload(edgeCandidate, {
                        activeGameSchema: storeSnapshot.activeGameSchema,
                        isUpdate: true,
                      }),
                    });
                  }
                }
              }
            }
          }
        } catch (edgeErr) {
          console.warn("Edge manifest batch poll failed", edgeErr);
        }
      }

      if (edgeLogicDirty) {
        localStorage.setItem("sanctuary_edge_logic", JSON.stringify(edgeLogicMap));
      }
      // ---------------------------------------------------

      const cloudModById = new Map<string, any>();
      cloudData.forEach((cloudMod) => {
        if (cloudMod?.id) cloudModById.set(String(cloudMod.id), cloudMod);
        const localMods = syncedMods.filter((m) => String(m.dbId) === String(cloudMod.id) || m.name === cloudMod.name);
        if (localMods.length === 0) return;

        if (cloudMod.status === "broken" || cloudMod.status === "corrupted") broken.push(...localMods);
        else if (cloudMod.status === "obsolete") obsolete.push(...localMods);
        else {
          const latestData =
            cloudMod.mod_versions && cloudMod.mod_versions.length > 0
              ? cloudMod.mod_versions[0]
              : null;

          if (!latestData) return;

          const anyHashMatch = localMods.some(m => m.hash && latestData.dna_hash && m.hash.toLowerCase() === latestData.dna_hash.toLowerCase());
          const hashMismatch = latestData.dna_hash ? !anyHashMatch : false;

          const isRealVer = (v: any) =>
            Boolean(
              v &&
                !/^(v?\.?local|vv\.?local|local node|unknown|v\.?unknown)$/i.test(
                  String(v).trim()
                )
            );
          const primaryMod =
            localMods.find((m) => isRealVer(m.version)) || localMods[0];

          const cleanLocalVer = String(primaryMod.version || "")
            .toLowerCase()
            .replace(/^v\.?/, "")
            .trim();
          const cleanCloudVer = String(latestData.version_label || "")
            .toLowerCase()
            .replace(/^v\.?/, "")
            .trim();

          const hasBothVersions =
            isRealVer(primaryMod.version) && isRealVer(latestData.version_label);
          const isExactVersionMatch =
            hasBothVersions && cleanLocalVer === cleanCloudVer;
          const versionMismatch =
            hasBothVersions && cleanLocalVer !== cleanCloudVer;

          const needsUpdate = !isExactVersionMatch && (hashMismatch || versionMismatch);

          if (needsUpdate) {
            const masonObj = Array.isArray(cloudMod.masons)
              ? cloudMod.masons[0]
              : cloudMod.masons;
            localMods.forEach((m: any) => {
              const edgeForMod = m.hash ? edgeLogicMap[m.hash] : undefined;
              const expectedSha = latestData.dna_hash
                ? String(latestData.dna_hash).trim()
                : undefined;
              const mirrors = Array.isArray(edgeForMod?.mirrors) ? edgeForMod.mirrors : [];
              const creatorPubkey =
                cloudMod.lineage_root_pubkey || edgeForMod?.creator_pubkey || undefined;
              const cloudCandidate = {
                ...m,
                mason_id: cloudMod.mason_id ?? m.mason_id ?? null,
                masons: masonObj || m.masons || null,
                is_paid: Boolean(cloudMod.is_paid ?? m.is_paid),
                is_early_access: Boolean(cloudMod.is_early_access ?? m.is_early_access),
                url: cloudMod.url || m.url,
                newVersion: latestData.version_label,
                newGameVersion: latestData.game_version,
                download_url: latestData.download_url || cloudMod.url || m.url,
                expected_sha256: expectedSha,
                expectedSha256: expectedSha,
                mirrors,
                creator_pubkey: creatorPubkey,
                creatorPubkey,
              };
              updated.push({
                ...cloudCandidate,
                isVerifiedDirectAllowed: canUseAutomatedDirectDownload(cloudCandidate, {
                  activeGameSchema: storeSnapshot.activeGameSchema,
                  isUpdate: true,
                }),
              });
            });
          }
        }
      });

      if (networkCheckIdRef.current !== currentCheckId) {
        console.warn("checkNetworkUpdates superseded by a newer sweep. Aborting stale state update.");
        return;
      }

      setNetworkUpdates({ broken, obsolete, updated });
      if (!hasError) {
        try {
          const activeWsKey = String(useStore.getState().activeWorkspaceId || "default").trim();
          localStorage.setItem(`sanctuary_last_net_updates_sync_${activeWsKey}`, String(Date.now()));
        } catch {}
      }

      let bgLocalOvrMap: Record<string, any> = {};
      try {
        bgLocalOvrMap = JSON.parse(localStorage.getItem("sanctuary_local_overrides") || "{}") || {};
      } catch {}

      const liveStore = useStore.getState();
      const selectedVersion = liveStore.selectedVersion;
      const currentOwnedDLC: string[] = Array.isArray(liveStore.ownedDLC) ? liveStore.ownedDLC : [];
      const currentMaskedDLC: string[] = Array.isArray(liveStore.maskedDLC) ? liveStore.maskedDLC : [];
      const stableLabel = t("status_stable", "STABLE");

      const brokenHashSet = new Set<string>();
      const brokenNameSet = new Set<string>();
      for (const b of broken) {
        if (b?.hash) brokenHashSet.add(b.hash);
        if (b?.name) brokenNameSet.add(b.name);
      }
      const obsoleteHashSet = new Set<string>();
      const obsoleteNameSet = new Set<string>();
      for (const o of obsolete) {
        if (o?.hash) obsoleteHashSet.add(o.hash);
        if (o?.name) obsoleteNameSet.add(o.name);
      }
      const updatedByHash = new Map<string, any>();
      const updatedByName = new Map<string, any>();
      for (const u of updated) {
        if (u?.hash) updatedByHash.set(u.hash, u);
        if (u?.name) updatedByName.set(u.name, u);
      }

      const arrDiffers = (a: any, b: any) => JSON.stringify(a ?? []) !== JSON.stringify(b ?? []);

      setModList((prevList: any[]) => {
        let changed = false;
        const applyUpdateToMod = (m: any): any => {
          let needsUpdate = false;
          let newMod = { ...m };

          const rawLocalOvr = m.hash
            ? bgLocalOvrMap[m.hash] || bgLocalOvrMap[String(m.hash).toLowerCase()]
            : undefined;
          const isUserDossier = rawLocalOvr?.is_user_dossier === true;
          const userOvr = isUserDossier ? rawLocalOvr : undefined;
          const hasLocalStatusOvr = Boolean(
            userOvr?.status && String(userOvr.status).trim() !== ""
          );
          const edgeEntry = m.hash
            ? edgeLogicMap[m.hash] || edgeLogicMap[String(m.hash).toLowerCase()]
            : undefined;
          const cloudEntry = m.dbId ? cloudModById.get(String(m.dbId)) : undefined;
          const edgeStatus = String(edgeEntry?.status || "").toLowerCase().trim();
          const cloudStatus = String(cloudEntry?.status || "").toLowerCase().trim();

          if (!m.isVirtual && !hasLocalStatusOvr) {
            const isFlaggedBroken =
              (m.hash && brokenHashSet.has(m.hash)) || (m.name && brokenNameSet.has(m.name));
            const isFlaggedObsolete =
              (m.hash && obsoleteHashSet.has(m.hash)) || (m.name && obsoleteNameSet.has(m.name));
            if (isFlaggedBroken) {
              if (newMod.status !== "broken") {
                newMod.status = "broken";
                newMod.color = "var(--danger)";
                needsUpdate = true;
              }
            } else if (isFlaggedObsolete) {
              if (newMod.status !== "obsolete") {
                newMod.status = "obsolete";
                newMod.color = "var(--danger)";
                needsUpdate = true;
              }
            } else if (edgeStatus === "unstable" || cloudStatus === "unstable") {
              if (newMod.status !== "unstable") {
                newMod.status = "unstable";
                newMod.color = "var(--warning)";
                needsUpdate = true;
              }
            } else if (
              edgeStatus === "stable" ||
              edgeStatus === "verified" ||
              cloudStatus === "stable" ||
              cloudStatus === "verified" ||
              ((edgeEntry || cloudEntry) &&
                ["broken", "corrupted", "unstable", "obsolete"].includes(
                  String(newMod.status || "").toLowerCase().trim()
                ))
            ) {
              if (newMod.status !== stableLabel) {
                newMod.status = stableLabel;
                newMod.color = "var(--success)";
                needsUpdate = true;
              }
            }
          }

          if (!m.isVirtual && edgeEntry) {
            const nextCompat =
              Array.isArray(edgeEntry.compatible_versions) &&
              edgeEntry.compatible_versions.length > 0
                ? edgeEntry.compatible_versions
                : edgeEntry.game_version
                  ? [edgeEntry.game_version]
                  : [];
            if (
              userOvr?.compatible_versions === undefined &&
              arrDiffers(newMod.compatible_versions, nextCompat)
            ) {
              newMod.compatible_versions = nextCompat;
              needsUpdate = true;
            }

            const nextDlc = Array.isArray(edgeEntry.required_dlc)
              ? edgeEntry.required_dlc
                  .map((c: any) => String(c || "").trim().toUpperCase())
                  .filter((c: string) => Boolean(c) && c !== "BASE")
              : [];
            if (
              userOvr?.requiredDLC === undefined &&
              arrDiffers(newMod.requiredDLC, nextDlc)
            ) {
              newMod.requiredDLC = nextDlc;
              needsUpdate = true;
            }

            if (
              userOvr?.dependencies === undefined &&
              userOvr?.requirements === undefined &&
              Array.isArray(edgeEntry.dependencies)
            ) {
              const normalizedDeps = edgeEntry.dependencies.map((d: any) =>
                typeof d === "string"
                  ? { id: d, hash: d, name: d }
                  : {
                      id: d.id || d.hash || d.name,
                      hash: d.hash || d.id || d.name,
                      name: d.name || d.id || d.hash,
                      min_version: d.min_version,
                    }
              );
              const targetDeps = normalizedDeps.length > 0 ? normalizedDeps : undefined;
              if (arrDiffers(newMod.dependencies, targetDeps)) {
                newMod.dependencies = targetDeps;
                newMod.requirements = targetDeps;
                needsUpdate = true;
              }
            }

            if (userOvr?.conflicts === undefined && Array.isArray(edgeEntry.conflicts)) {
              if (arrDiffers(newMod.conflicts, edgeEntry.conflicts)) {
                newMod.conflicts = edgeEntry.conflicts;
                needsUpdate = true;
              }
            }

            const hasUserSlot = Boolean(
              userOvr?.highlander_group ||
                userOvr?.exclusive_slot ||
                userOvr?.highlanderSlotKey
            );
            if (!hasUserSlot) {
              const rawEdgeSlot = edgeEntry.highlander_group ?? edgeEntry.exclusive_slot;
              let nextSlotKey: string | null = null;
              let nextSlotName: string | null = null;
              if (typeof rawEdgeSlot === "string" && rawEdgeSlot.trim()) {
                nextSlotKey = toHighlanderSlotSlug(rawEdgeSlot) || null;
                nextSlotName = nextSlotKey ? formatHighlanderSlotLabel(rawEdgeSlot) : null;
              } else if (rawEdgeSlot && typeof rawEdgeSlot === "object") {
                const s = toHighlanderSlotSlug(
                  rawEdgeSlot.slug || rawEdgeSlot.id || rawEdgeSlot.name || ""
                );
                nextSlotKey = s || null;
                nextSlotName = s
                  ? formatHighlanderSlotLabel(rawEdgeSlot.name || rawEdgeSlot.slug || s)
                  : null;
              }
              if (!newMod.highlanderGroupId) {
                if (
                  (newMod.highlanderSlotKey ?? null) !== nextSlotKey ||
                  (newMod.highlanderSlotName ?? null) !== nextSlotName
                ) {
                  newMod.highlanderSlotKey = nextSlotKey;
                  newMod.highlanderSlotName = nextSlotName;
                  needsUpdate = true;
                }
              }
            }

            if (
              userOvr?.description === undefined &&
              edgeEntry.description !== undefined &&
              newMod.description !== edgeEntry.description
            ) {
              newMod.description = edgeEntry.description;
              needsUpdate = true;
            }

            if (
              userOvr?.category_override === undefined &&
              edgeEntry.category &&
              newMod.category_override !== edgeEntry.category
            ) {
              newMod.category_override = edgeEntry.category;
              needsUpdate = true;
            }

            if (userOvr?.status_reason === undefined) {
              const rawReason =
                edgeStatus === "stable"
                  ? ""
                  : String(edgeEntry.status_reason ?? cloudEntry?.status_reason ?? "").trim();
              const cleanReason =
                !rawReason || /^\[ARCHITECT\b/i.test(rawReason) ? undefined : rawReason;
              if (newMod.status_reason !== cleanReason) {
                newMod.status_reason = cleanReason;
                needsUpdate = true;
              }
            }

            if (Array.isArray(edgeEntry.mirrors) && arrDiffers(newMod.mirrors, edgeEntry.mirrors)) {
              newMod.mirrors = edgeEntry.mirrors;
              needsUpdate = true;
            }
          }

          if (!m.isVirtual) {
            const activeDlcArr: string[] = Array.isArray(newMod.requiredDLC)
              ? newMod.requiredDLC
              : [];
            const isDlcMissing = activeDlcArr.some((dlc: string) => {
              const baseCode = String(dlc || "").split(" ")[0].toUpperCase().trim();
              if (!baseCode || baseCode === "BASE") return false;
              return (
                !currentOwnedDLC.includes(baseCode) || currentMaskedDLC.includes(baseCode)
              );
            });
            const compatArr: string[] = Array.isArray(newMod.compatible_versions)
              ? newMod.compatible_versions
              : [];
            const isVersionMismatch = Boolean(
              selectedVersion &&
                compatArr.length > 0 &&
                !isVersionMatch(compatArr, selectedVersion)
            );
            const nextIsGhosted = isDlcMissing || isVersionMismatch;
            const nextGhostReason = isDlcMissing
              ? "MISSING_DLC"
              : isVersionMismatch
                ? "VERSION_MISMATCH"
                : null;
            if (
              Boolean(newMod.isGhosted) !== nextIsGhosted ||
              (newMod.ghostReason ?? null) !== nextGhostReason
            ) {
              newMod.isGhosted = nextIsGhosted;
              newMod.ghostReason = nextGhostReason;
              needsUpdate = true;
            }
          }

          const update = (m.hash && updatedByHash.get(m.hash)) || (m.name && updatedByName.get(m.name));
          if (update) {
            if (
              !newMod.hasUpdate ||
              newMod.newVersion !== update.newVersion ||
              newMod.download_url !== update.download_url
            ) {
              newMod.hasUpdate = true;
              newMod.newVersion = update.newVersion;
              newMod.newGameVersion = update.newGameVersion;
              newMod.download_url = update.download_url;
              newMod.expected_sha256 = update.expected_sha256;
              newMod.mirrors = update.mirrors;
              newMod.isVerifiedDirectAllowed = update.isVerifiedDirectAllowed;
              needsUpdate = true;
            }
          } else if (newMod.hasUpdate) {
            delete newMod.hasUpdate;
            delete newMod.newVersion;
            delete newMod.newGameVersion;
            delete newMod.download_url;
            delete newMod.expected_sha256;
            delete newMod.isVerifiedDirectAllowed;
            needsUpdate = true;
          }

          if (Array.isArray(newMod.flavors)) {
            let flavorChanged = false;
            const nextFlavors = newMod.flavors.map((fl: any) => {
              const updatedFl = applyUpdateToMod(fl);
              if (updatedFl !== fl) flavorChanged = true;
              return updatedFl;
            });
            if (flavorChanged) {
              newMod.flavors = nextFlavors;
              const parentGhosted = nextFlavors.some((fl: any) => Boolean(fl?.isGhosted));
              newMod.isGhosted = parentGhosted;
              needsUpdate = true;
            }
          }

          if (needsUpdate) {
            changed = true;
            return newMod;
          }
          return m;
        };
        const newList = prevList.map(applyUpdateToMod);
        return changed ? newList : prevList;
      });

      if (edgeLogicDirty) {
        try {
          const st = useStore.getState();
          const activeSet = (st.playSets || []).find((ps: any) => ps?.isActive);
          if (activeSet?.name) {
            void precomputeBlueprintConflicts(activeSet.name, activeSet.mods, currentVaultPath);
          }
          runRadarSweepRef.current?.(false);
        } catch {}
      }
    } catch (err) {
      console.error("Update check failed", err);
    }
  }

  return {
    ignoredHashesRef,
    fetchCloudLabQueue,
    checkNetworkUpdates,
  };
}
