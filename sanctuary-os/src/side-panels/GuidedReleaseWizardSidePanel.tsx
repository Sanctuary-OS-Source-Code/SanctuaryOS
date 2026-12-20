import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { supabase } from "../supabase";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import { isDesktop } from "../utils/envUtils";
import { isUuid, flattenStructureNodesToPaths } from "../components/artifact-studio/artifactStudioUtils";
import {
  ActionButton,
  CustomDropdown,
  DashboardStatTile,
  PanelHeaderButton,
  PanelHeaderGroup,
  SidePanel,
  SidePanelFilterBar,
  SidePanelHeroCard,
  UniversalGroup,
  VAULT_CHIP_CLASS,
  resolveModHighlanderSlot,
} from "../shared";
import {
  SidePanelPillToggle,
  StatBox,
} from "../components/universal/UniversalLayout";
import { checkDnaHashVerification } from "../components/LabVerificationGate";
import {
  enrollFidoAttestedRigSigningKey,
  fetchLocalMasonSigningKeyInfo,
  fetchSpokeMasonSigningKeys,
  rotateFidoAttestedRigSigningKey,
  syncSignedReleaseLineageToSpoke,
  type GuidedReleaseResult,
  type MasonLocalSigningKeyInfo,
  type SandboxReleasePreflightReport,
  type SpokeMasonSigningKeyRecord,
} from "../utils/masonLineageSigningClient";

type WizardStageId = "preflight" | "lab" | "lineage" | "hosts" | "publish";

interface HostConfigState {
  provider: string;
  target_mode: string;
  token: string;
  repo_or_project: string;
  branch: string;
  remote_path: string;
  custom_endpoint: string;
  local_folder_path: string;
  s3_bucket: string;
  s3_region: string;
  s3_access_key_id: string;
  public_base_url: string;
  upload_binary_release: boolean;
}

const DEFAULT_HOST_CONFIG: HostConfigState = {
  provider: "github_repo",
  target_mode: "catalog",
  token: "",
  repo_or_project: "",
  branch: "main",
  remote_path: "",
  custom_endpoint: "",
  local_folder_path: "",
  s3_bucket: "",
  s3_region: "auto",
  s3_access_key_id: "",
  public_base_url: "",
  upload_binary_release: true,
};

function parseCsvList(raw: any): string[] {
  if (Array.isArray(raw)) return raw.map((v) => String(v || "").trim()).filter(Boolean);
  if (typeof raw !== "string") return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function GuidedReleaseWizardSidePanel({
  isOpen,
  onClose,
  mod,
  onUpdateMod,
  masonId,
  masonName,
  isVerifiedMason = false,
  vaultPath,
  initialMetadataOnlyMode = false,
  onReleaseCompleted,
}: {
  isOpen: boolean;
  onClose: () => void;
  mod: any;
  onUpdateMod: (updated: any) => void;
  masonId?: string;
  masonName?: string;
  isVerifiedMason?: boolean;
  vaultPath?: string;
  initialMetadataOnlyMode?: boolean;
  onReleaseCompleted?: (res: GuidedReleaseResult) => void;
}) {
  const { t } = useLexicon();
  const [stage, setStage] = useState<WizardStageId>("preflight");

  // Stage 1: Pre-Flight Doctor
  const [preflight, setPreflight] = useState<SandboxReleasePreflightReport | null>(null);
  const [isCheckingPreflight, setIsCheckingPreflight] = useState(false);
  const [isAutoFixing, setIsAutoFixing] = useState(false);

  // Stage 2: Homestead Lab & Release Metadata
  const [isLabVerified, setIsLabVerified] = useState(false);
  const [versionInput, setVersionInput] = useState("1.0.0");
  const [channelInput, setChannelInput] = useState<"stable" | "beta" | "alpha">("stable");
  const [gameVersionInput, setGameVersionInput] = useState("");
  const [changelogText, setChangelogText] = useState("");

  // Stage 3: FIDO2-Attested Ed25519 Lineage Key
  const [localKey, setLocalKey] = useState<MasonLocalSigningKeyInfo | null>(null);
  const [spokeKeys, setSpokeKeys] = useState<SpokeMasonSigningKeyRecord[]>([]);
  const [keySlotLabel, setKeySlotLabel] = useState("Primary Studio Rig");
  const [isEnrollingKey, setIsEnrollingKey] = useState(false);
  const [showRotateForm, setShowRotateForm] = useState(false);
  const [rotationReason, setRotationReason] = useState("");
  const [isRotatingKey, setIsRotatingKey] = useState(false);

  // Stage 4: Multi-Host Binary & .sanctuary.catalog.json Destinations + Direct CDN Mirrors
  const [metadataOnlyMode, setMetadataOnlyMode] = useState(initialMetadataOnlyMode);
  const [directDownloadConsent, setDirectDownloadConsent] = useState(true);
  const [directDownloadUrlInput, setDirectDownloadUrlInput] = useState("");
  const [extraMirrorsText, setExtraMirrorsText] = useState("");
  const [primaryHost, setPrimaryHost] = useState<HostConfigState>(DEFAULT_HOST_CONFIG);
  const [enableMirrorHost, setEnableMirrorHost] = useState(false);
  const [mirrorHost, setMirrorHost] = useState<HostConfigState>({
    ...DEFAULT_HOST_CONFIG,
    provider: "s3_r2",
  });

  // Stage 5: Atomic Release & Receipt
  const [syncToSpokeRegistry, setSyncToSpokeRegistry] = useState(true);
  const [isPublishing, setIsPublishing] = useState(false);
  const [releaseReceipt, setReleaseReceipt] = useState<GuidedReleaseResult | null>(null);

  const modScopeKey = useMemo(() => {
    const k = mod?.hash || mod?.id;
    return k ? `mod:${k}` : "global";
  }, [mod?.hash, mod?.id]);

  const runPreflightInspection = useCallback(async () => {
    if (!isDesktop() || !vaultPath || !mod) return;
    setIsCheckingPreflight(true);
    try {
      const report = await invoke<SandboxReleasePreflightReport>(
        "inspect_sandbox_release_preflight",
        {
          vaultPath,
          sandboxModName: mod.physical_path || mod.name,
        }
      );
      setPreflight(report);
    } catch (err: any) {
      useStore.getState().pushStatus(String(err?.message || err), "error");
    } finally {
      setIsCheckingPreflight(false);
    }
  }, [vaultPath, mod]);

  const refreshSigningKeys = useCallback(async () => {
    const [loc, remote] = await Promise.all([
      fetchLocalMasonSigningKeyInfo(),
      isVerifiedMason ? fetchSpokeMasonSigningKeys(masonId) : Promise.resolve([]),
    ]);
    setLocalKey(loc);
    setSpokeKeys(remote);
  }, [isVerifiedMason, masonId]);

  useEffect(() => {
    if (!isOpen || !mod) return;
    setReleaseReceipt(null);
    setMetadataOnlyMode(Boolean(initialMetadataOnlyMode));
    setStage(initialMetadataOnlyMode ? "hosts" : "preflight");
    setVersionInput(String(mod.latest_version || "1.0.0").trim() || "1.0.0");
    setGameVersionInput(
      Array.isArray(mod.compatible_versions) && mod.compatible_versions.length > 0
        ? mod.compatible_versions.join(", ")
        : ""
    );

    let savedSandboxMod: any = {};
    try {
      const savedAll = JSON.parse(localStorage.getItem("sanctuary_sandbox_configs") || "{}");
      const k = mod.hash || mod.id;
      if (k && savedAll[k]) savedSandboxMod = savedAll[k];
    } catch {}
    setDirectDownloadConsent(
      (mod.direct_download_consent ?? savedSandboxMod.direct_download_consent) !== false
    );
    setDirectDownloadUrlInput(
      String(mod.download_url || savedSandboxMod.download_url || "").trim()
    );
    const savedMirrors = Array.isArray(mod.mirrors)
      ? mod.mirrors
      : Array.isArray(savedSandboxMod.mirrors)
        ? savedSandboxMod.mirrors
        : [];
    setExtraMirrorsText(savedMirrors.join("\n"));
    const ch = String(savedSandboxMod.edge_channel || mod.edge_channel || "stable").toLowerCase();
    setChannelInput(ch === "alpha" || ch === "beta" ? ch : "stable");
    setChangelogText(
      typeof mod.changelog_cache === "string" && mod.changelog_cache.trim()
        ? mod.changelog_cache
        : t("edge_initial_release", "Initial Release")
    );

    // Load saved push config + hardware-sealed tokens
    try {
      const globalPush = JSON.parse(
        localStorage.getItem("sanctuary_edge_autopush_global") || "{}"
      );
      const merged = { ...DEFAULT_HOST_CONFIG, ...globalPush, ...(mod.edge_push_config || {}) };
      if (!merged.provider || merged.provider === "none") {
        merged.provider = "github_repo";
      }
      if (merged.upload_binary_release === undefined) {
        merged.upload_binary_release = true;
      }
      setPrimaryHost(merged);
      if (isDesktop()) {
        invoke<string>("get_edge_push_token", { scopeKey: modScopeKey })
          .then((tok) => {
            if (tok) {
              setPrimaryHost((prev) => ({ ...prev, token: tok }));
            } else {
              return invoke<string>("get_edge_push_token", { scopeKey: "global" }).then((gtok) => {
                if (gtok) setPrimaryHost((prev) => ({ ...prev, token: gtok }));
              });
            }
          })
          .catch(() => {});
        invoke<string>("get_edge_push_token", { scopeKey: `${modScopeKey}:mirror` })
          .then((mtok) => {
            if (mtok) setMirrorHost((prev) => ({ ...prev, token: mtok }));
          })
          .catch(() => {});
      }
    } catch {}

    if (mod.hash) {
      checkDnaHashVerification(mod.hash)
        .then((res) => setIsLabVerified(Boolean(res?.verified)))
        .catch(() => setIsLabVerified(false));
    } else {
      setIsLabVerified(false);
    }

    void runPreflightInspection();
    void refreshSigningKeys();
  }, [isOpen, mod?.id, mod?.hash, initialMetadataOnlyMode]);

  const activeSpokeAttestedKey = useMemo(() => {
    if (!localKey?.public_key_b64) return null;
    return (
      spokeKeys.find(
        (k) => k.public_key_b64 === localKey.public_key_b64 && !k.revoked_at
      ) || null
    );
  }, [localKey, spokeKeys]);

  const autoFixableCount = useMemo(() => {
    return (preflight?.issues || []).filter((i) => i.auto_fixable).length;
  }, [preflight]);

  const handleAutoFix = async () => {
    if (!isDesktop() || !vaultPath || !mod) return;
    setIsAutoFixing(true);
    try {
      const fixed = await invoke<SandboxReleasePreflightReport>(
        "autofix_sandbox_release_preflight",
        {
          vaultPath,
          sandboxModName: mod.physical_path || mod.name,
        }
      );
      setPreflight(fixed);
      useStore
        .getState()
        .pushStatus(
          t("guided_rel_autofix_done", "Cleaned project junk and aligned folder depths!"),
          "success"
        );
    } catch (err: any) {
      useStore.getState().pushStatus(String(err?.message || err), "error");
    } finally {
      setIsAutoFixing(false);
    }
  };

  const handleAttestKeyWithPasskey = async () => {
    if (!masonId) return;
    setIsEnrollingKey(true);
    try {
      await enrollFidoAttestedRigSigningKey({
        masonId,
        keySlotLabel: keySlotLabel.trim() || "Primary Studio Rig",
      });
      await refreshSigningKeys();
      useStore
        .getState()
        .pushStatus(
          t(
            "guided_rel_key_attested_toast",
            "Rig Ed25519 signing key attested with your FIDO2 Passkey!"
          ),
          "success"
        );
    } catch (err: any) {
      useStore.getState().pushStatus(String(err?.message || err), "error");
    } finally {
      setIsEnrollingKey(false);
    }
  };

  const handleRotateKey = async () => {
    if (!masonId) return;
    setIsRotatingKey(true);
    try {
      await rotateFidoAttestedRigSigningKey({
        masonId,
        revocationReason: rotationReason.trim() || "Creator-initiated rig key rotation",
        newKeySlotLabel: keySlotLabel.trim() || "Rotated Studio Rig",
      });
      setShowRotateForm(false);
      setRotationReason("");
      await refreshSigningKeys();
      await runPreflightInspection();
      useStore
        .getState()
        .pushStatus(
          t(
            "guided_rel_key_rotated_toast",
            "Rotated Ed25519 rig signing key and updated pinned {Mod} lineages!"
          ),
          "success"
        );
    } catch (err: any) {
      useStore.getState().pushStatus(String(err?.message || err), "error");
    } finally {
      setIsRotatingKey(false);
    }
  };

  const updatePrimaryHost = (patch: Partial<HostConfigState>) => {
    setPrimaryHost((prev) => {
      const next = { ...prev, ...patch };
      const { token: rawTok, ...safeMeta } = next;
      try {
        localStorage.setItem("sanctuary_edge_autopush_global", JSON.stringify(safeMeta));
      } catch {}
      if (patch.token !== undefined && isDesktop()) {
        invoke("set_edge_push_token", { scopeKey: modScopeKey, token: rawTok }).catch(() => {});
        invoke("set_edge_push_token", { scopeKey: "global", token: rawTok }).catch(() => {});
      }
      return next;
    });
  };

  const updateMirrorHost = (patch: Partial<HostConfigState>) => {
    setMirrorHost((prev) => {
      const next = { ...prev, ...patch };
      if (patch.token !== undefined && isDesktop()) {
        invoke("set_edge_push_token", {
          scopeKey: `${modScopeKey}:mirror`,
          token: next.token,
        }).catch(() => {});
      }
      return next;
    });
  };

  const handleBrowseLocalFolder = async (isMirror: boolean) => {
    if (!isDesktop()) return;
    try {
      const picked = await open({ directory: true, multiple: false });
      if (typeof picked === "string" && picked.trim()) {
        if (isMirror) {
          updateMirrorHost({ local_folder_path: picked.trim() });
        } else {
          updatePrimaryHost({ local_folder_path: picked.trim() });
        }
      }
    } catch {}
  };

  const handleExecuteAtomicRelease = async () => {
    if (!isDesktop() || !vaultPath || !mod) return;
    setIsPublishing(true);
    try {
      const safeNameSlug = ((mod.name || "artifact").split(/[\\/]/).pop() || "artifact")
        .replace(/\.[^/.]+$/, "")
        .replace(/[^a-zA-Z0-9_-]/g, "_");
      const cleanVer = versionInput.trim() || "1.0.0";
      const customManifestUrl = String(
        mod.static_manifest_url || mod.manifest_url || ""
      ).trim();

      const prevHashes = Array.from(
        new Set(
          [
            ...parseCsvList(mod.previous_hashes_str),
            ...(Array.isArray(mod.local_versions)
              ? mod.local_versions
                  .map((v: any) => v.dna_hash)
                  .filter((h: string) => h && h !== mod.hash)
              : []),
          ].filter(Boolean)
        )
      );

      const changelogLines = changelogText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);

      const structuredConflicts =
        Array.isArray(mod.local_conflicts) && mod.local_conflicts.length > 0
          ? mod.local_conflicts
              .map((c: any) => ({
                hash: c.enemyMod?.hash || c.enemyMod?.name || "",
                id: c.enemyMod?.id || undefined,
                name: c.enemyMod?.name || undefined,
                severity: Number(c.severity_rank) || 4,
                description: c.resolution_note || undefined,
              }))
              .filter((c: any) => c.hash || c.name)
          : parseCsvList(mod.conflicts_str);

      const requiredDlcList = Array.isArray(mod.requiredDLC)
        ? mod.requiredDLC.map((d: any) => String(d).trim()).filter(Boolean)
        : parseCsvList(mod.required_dlc_str);

      const highlander = resolveModHighlanderSlot(mod);
      const compatVersionsList = parseCsvList(gameVersionInput).length > 0
        ? parseCsvList(gameVersionInput)
        : Array.isArray(mod.compatible_versions)
          ? mod.compatible_versions.map((v: any) => String(v || "").trim()).filter(Boolean)
          : [];
      const extraMirrors = extraMirrorsText
        .split(/\r?\n/)
        .map((m) => m.trim())
        .filter((m) => /^https:\/\//i.test(m));
      const explicitDirectUrl = directDownloadUrlInput.trim();
      const nowIso = new Date().toISOString();
      const normStatus = String(mod.status || "stable").trim() || "stable";
      const cleanStatusReason =
        normStatus.toLowerCase() === "stable"
          ? undefined
          : String(mod.status_reason || "").trim() || undefined;
      const injectedFolders = Array.isArray(mod.folder_structure)
        ? typeof mod.folder_structure[0] === "string"
          ? parseCsvList(mod.folder_structure)
          : flattenStructureNodesToPaths(mod.folder_structure)
        : parseCsvList(mod.injected_folders_str);
      const targetArtifactId =
        mod.linked_target_edge_id ||
        (isUuid(mod.id) ? mod.id : isUuid(mod.linked_target_mod_id) ? mod.linked_target_mod_id : null) ||
        mod.id ||
        safeNameSlug ||
        "artifact";
      const cleanArtifactName = ((mod.name || "Artifact").split(/[\\/]/).pop() || "Artifact").replace(
        /\.[^/.]+$/,
        ""
      );
      const resolvedPrimaryHash =
        mod.hash || mod.mod_versions?.[0]?.dna_hash || "";

      const manifest = {
        schema_version: "1.0",
        manifest_url: customManifestUrl || undefined,
        artifact: {
          id: targetArtifactId,
          name: cleanArtifactName,
          author: masonName || mod.master_author || masonId || "Creator",
          version: cleanVer,
          game_version: compatVersionsList[0] || "",
          compatible_versions: compatVersionsList,
          release_date: nowIso,
          game_id:
            useStore.getState().activeGameSchema?.id ||
            useStore.getState().activeWorkspaceId ||
            "universal",
          channel: channelInput,
          status: normStatus,
          status_reason: cleanStatusReason,
          description: String(mod.description || "").trim() || undefined,
          category: String(mod.category_override || "").trim() || undefined,
          sub_type: String(mod.sub_type || "").trim() || undefined,
          image_url: String(mod.image_url || "").trim() || undefined,
          is_paid: Boolean(mod.is_paid),
          is_early_access: Boolean(mod.is_early_access),
          direct_download_consent: directDownloadConsent,
          metadata_revision: Date.now(),
          metadata_updated_at: nowIso,
        },
        payload: {
          download_url: explicitDirectUrl,
          sha256: resolvedPrimaryHash,
          archive_type: "zip",
          mirrors: extraMirrors,
        },
        atomic_logic: {
          required_dlc: requiredDlcList,
          dependencies: parseCsvList(mod.dependencies_str),
          twins: parseCsvList(mod.twins_str),
          addons: parseCsvList(mod.addons_str),
          conflicts: structuredConflicts,
          flavors: parseCsvList(mod.flavors_str),
          collections: parseCsvList(mod.collections_str),
          ...(highlander
            ? {
                highlander_group: {
                  slug: highlander.key,
                  name: highlander.name,
                },
              }
            : {}),
        },
        virtual_filesystem: {
          overrides: [],
          injected_folders: injectedFolders,
        },
        changelog:
          changelogLines.length > 0
            ? changelogLines
            : [
                metadataOnlyMode
                  ? t("edge_metadata_sync_note", "Metadata & compatibility rules updated")
                  : t("edge_initial_release", "Initial Release"),
              ],
        previous_hashes: prevHashes,
      };

      const effectiveUploadBinary = !metadataOnlyMode && primaryHost.upload_binary_release;
      const pushConfig =
        primaryHost.provider && primaryHost.provider !== "manual"
          ? {
              ...primaryHost,
              upload_binary_release: effectiveUploadBinary,
              mirror_targets:
                enableMirrorHost && mirrorHost.provider && mirrorHost.provider !== "manual"
                  ? [
                      {
                        ...mirrorHost,
                        upload_binary_release:
                          !metadataOnlyMode && mirrorHost.upload_binary_release,
                        mirror_targets: [],
                      },
                    ]
                  : [],
            }
          : undefined;

      const linkedSpokeUuid = isUuid(mod.id)
        ? mod.id
        : isUuid(mod.linked_target_mod_id)
          ? mod.linked_target_mod_id
          : null;

      if (metadataOnlyMode) {
        let resolvedEdgeUrl = customManifestUrl;
        if (pushConfig) {
          const pushRes = await invoke<{
            resolved_manifest_url: string;
            provider_ref: string;
            message: string;
          }>("push_static_edge_manifest", {
            manifest,
            customUrl: customManifestUrl,
            pushConfig,
            vaultPath: vaultPath || null,
          });
          if (pushRes?.resolved_manifest_url) {
            resolvedEdgeUrl = pushRes.resolved_manifest_url;
          }
          if (
            pushConfig.provider === "github_gist" &&
            pushRes?.provider_ref &&
            !primaryHost.repo_or_project
          ) {
            updatePrimaryHost({ repo_or_project: pushRes.provider_ref });
          }
        }

        if (vaultPath && resolvedEdgeUrl) {
          await invoke("fetch_and_sync_edge_manifest", {
            vaultPath,
            artifactId: targetArtifactId,
          }).catch(() => null);
        }

        try {
          const edgeLogicMap = JSON.parse(localStorage.getItem("sanctuary_edge_logic") || "{}");
          const familyHashes = Array.from(
            new Set([resolvedPrimaryHash, ...prevHashes].filter(Boolean))
          );
          for (const h of familyHashes) {
            const nextEntry: Record<string, any> = {
              ...(edgeLogicMap[h] || {}),
              ...manifest.atomic_logic,
              manifest_url: resolvedEdgeUrl || edgeLogicMap[h]?.manifest_url,
              artifact_id: targetArtifactId,
              name: cleanArtifactName,
              author: manifest.artifact.author,
              version: cleanVer,
              game_version: compatVersionsList[0] || "",
              compatible_versions: compatVersionsList,
              status: normStatus,
              status_reason: cleanStatusReason || "",
              description: manifest.artifact.description,
              category: manifest.artifact.category,
              sub_type: manifest.artifact.sub_type,
              image_url: manifest.artifact.image_url,
              is_paid: manifest.artifact.is_paid,
              is_early_access: manifest.artifact.is_early_access,
              direct_download_consent: directDownloadConsent,
              metadata_revision: manifest.artifact.metadata_revision,
              metadata_updated_at: nowIso,
              ...(explicitDirectUrl ? { download_url: explicitDirectUrl } : {}),
              ...(extraMirrors.length > 0 ? { mirrors: extraMirrors } : {}),
              changelog: manifest.changelog,
            };
            if (!highlander) {
              delete nextEntry.highlander_group;
              delete nextEntry.exclusive_slot;
            }
            edgeLogicMap[h] = nextEntry;
          }
          localStorage.setItem("sanctuary_edge_logic", JSON.stringify(edgeLogicMap));
        } catch {}

        if (syncToSpokeRegistry && isVerifiedMason && linkedSpokeUuid) {
          await supabase
            .from("mods")
            .update({
              name: mod.name || cleanArtifactName,
              description: mod.description || "",
              image_url: mod.image_url || null,
              url: mod.url || explicitDirectUrl || null,
              category_override: mod.category_override || null,
              sub_type: mod.sub_type || null,
              status: normStatus,
              status_reason: cleanStatusReason || null,
              is_paid: Boolean(mod.is_paid),
              is_early_access: Boolean(mod.is_early_access),
              highlander_group_id: mod.highlander_group_id || null,
              latest_version: cleanVer,
              compatible_versions: compatVersionsList,
              requiredDLC: requiredDlcList,
              updated_at: nowIso,
            })
            .eq("id", linkedSpokeUuid);
        }

        const nextModState = {
          ...mod,
          latest_version: cleanVer,
          compatible_versions: compatVersionsList,
          edge_channel: channelInput,
          changelog_cache: changelogText,
          direct_download_consent: directDownloadConsent,
          mirrors: extraMirrors,
          ...(explicitDirectUrl ? { download_url: explicitDirectUrl } : {}),
          static_manifest_url: resolvedEdgeUrl || customManifestUrl,
          manifest_url: resolvedEdgeUrl || customManifestUrl,
        };
        try {
          const modKey = mod.hash || mod.id;
          if (modKey) {
            const savedAll = JSON.parse(localStorage.getItem("sanctuary_sandbox_configs") || "{}");
            savedAll[modKey] = {
              ...(savedAll[modKey] || {}),
              direct_download_consent: directDownloadConsent,
              download_url: explicitDirectUrl,
              mirrors: extraMirrors,
              static_manifest_url: resolvedEdgeUrl || customManifestUrl,
              manifest_url: resolvedEdgeUrl || customManifestUrl,
            };
            localStorage.setItem("sanctuary_sandbox_configs", JSON.stringify(savedAll));
          }
        } catch {}
        onUpdateMod(nextModState);

        const syntheticReceipt: GuidedReleaseResult = {
          release_dir: vaultPath || "",
          zip_path: t("guided_rel_metadata_only_preserved_zip", "Existing remote binary preserved"),
          zip_filename: "",
          primary_dna_hash: resolvedPrimaryHash,
          archive_sha256: "",
          resolved_manifest_url: resolvedEdgeUrl,
          resolved_download_url: explicitDirectUrl,
          mirrors: extraMirrors,
          signer_pubkey_b64: localKey?.public_key_b64 || "",
          key_fingerprint: localKey?.key_fingerprint || "",
          manifest_sig_b64: "",
          signed_payload_sha256: "",
          prev_signature_sha256: null,
        };
        setReleaseReceipt(syntheticReceipt);
        onReleaseCompleted?.(syntheticReceipt);
        window.dispatchEvent(new CustomEvent("sanctuary-trigger-radar-sweep"));
        useStore
          .getState()
          .pushStatus(
            t(
              "guided_rel_metadata_sync_success_toast",
              "Pushed signed metadata-only update while keeping existing binary payload intact!"
            ),
            "success"
          );
        return;
      }

      const res = await invoke<GuidedReleaseResult>("export_guided_creator_release", {
        vaultPath,
        sandboxModName: mod.physical_path || mod.name,
        manifest,
        customUrl: customManifestUrl,
        pushConfig,
      });

      setReleaseReceipt(res);

      const mergedMirrors = Array.from(
        new Set([...(res.mirrors || []), ...extraMirrors].filter(Boolean))
      );
      const nextModState = {
        ...mod,
        latest_version: cleanVer,
        compatible_versions: compatVersionsList,
        edge_channel: channelInput,
        changelog_cache: changelogText,
        direct_download_consent: directDownloadConsent,
        mirrors: mergedMirrors,
        static_manifest_url: res.resolved_manifest_url || customManifestUrl,
        manifest_url: res.resolved_manifest_url || customManifestUrl,
        ...(res.resolved_download_url && !res.resolved_download_url.includes("example.com")
          ? { url: mod.url || res.resolved_download_url, download_url: res.resolved_download_url }
          : {}),
      };
      onUpdateMod(nextModState);

      if (
        syncToSpokeRegistry &&
        isVerifiedMason &&
        Number(mod.compliance_tier || 0) === 0 &&
        linkedSpokeUuid
      ) {
        await syncSignedReleaseLineageToSpoke({
          modId: String(linkedSpokeUuid),
          versionLabel: cleanVer,
          gameVersion: compatVersionsList.join(", ") || undefined,
          release: res,
        });
      }

      onReleaseCompleted?.(res);
      useStore
        .getState()
        .pushStatus(
          t(
            "guided_rel_publish_success_toast",
            "Signed, packaged, and pushed cryptographic release!"
          ),
          "success"
        );
    } catch (err: any) {
      useStore.getState().pushStatus(String(err?.message || err), "error");
    } finally {
      setIsPublishing(false);
    }
  };

  const hostProviderOptions = [
    {
      id: "s3_r2",
      label: t(
        "guided_rel_prov_r2",
        "Cloudflare R2 / S3 / B2 ($0 Egress Binary .zip + .sanctuary.catalog.json)"
      ),
    },
    {
      id: "github_repo",
      label: t(
        "guided_rel_prov_gh_releases",
        "GitHub Releases + Repo (.zip Asset + .sanctuary.catalog.json)"
      ),
    },
    {
      id: "gitlab",
      label: t(
        "guided_rel_prov_codeberg_gitlab",
        "Codeberg / Gitea Releases or GitLab Package Registry"
      ),
    },
    {
      id: "custom_http",
      label: t("guided_rel_prov_webdav", "Personal Domain / Nextcloud (WebDAV / HTTPS PUT)"),
    },
    {
      id: "local_folder",
      label: t(
        "guided_rel_prov_local_sync",
        "Local Cloud-Synced Folder (GitHub Desktop / Drive)"
      ),
    },
    {
      id: "github_gist",
      label: t(
        "guided_rel_prov_gist_meta",
        "GitHub Gist (.sanctuary.catalog.json Metadata Only)"
      ),
    },
    {
      id: "neocities",
      label: t("guided_rel_prov_neocities_meta", "Neocities (.sanctuary.catalog.json Metadata Only)"),
    },
    {
      id: "manual",
      label: t("guided_rel_prov_manual", "Local Signed Release .zip Only (Manual Upload)"),
    },
  ];

  const renderHostFields = (
    cfg: HostConfigState,
    onChange: (patch: Partial<HostConfigState>) => void,
    isMirror: boolean
  ) => {
    const supportsBinary =
      cfg.provider === "s3_r2" ||
      cfg.provider === "github_repo" ||
      cfg.provider === "gitlab" ||
      cfg.provider === "custom_http" ||
      cfg.provider === "local_folder";

    return (
      <div className="flex flex-col gap-3.5">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="flex flex-col gap-1.5">
            <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
              {isMirror
                ? t("guided_rel_mirror_host_label", "Failover Mirror Provider")
                : t("guided_rel_primary_host_label", "Primary Release Host")}
            </label>
            <CustomDropdown
              disableTint={true}
              value={cfg.provider}
              onChange={(val: string[]) => {
                if (val[0]) onChange({ provider: val[0] });
              }}
              options={hostProviderOptions}
            />
          </div>

          {cfg.provider !== "manual" && (
            <div className="flex flex-col gap-1.5">
              <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                {t("edge_autopush_mode_label", "Manifest Target Mode")}
              </label>
              <CustomDropdown
                disableTint={true}
                value={cfg.target_mode}
                onChange={(val: string[]) => {
                  if (val[0]) onChange({ target_mode: val[0] });
                }}
                options={[
                  {
                    id: "catalog",
                    label: t(
                      "edge_autopush_mode_catalog",
                      "Master Creator .sanctuary.catalog.json (All {Mods} in 1 File)"
                    ),
                  },
                  {
                    id: "manifest",
                    label: t(
                      "edge_autopush_mode_single",
                      "Single-{Mod} .sanctuary.manifest.json"
                    ),
                  },
                ]}
              />
            </div>
          )}
        </div>

        {supportsBinary && (
          <SidePanelPillToggle
            label={t(
              "guided_rel_upload_binary_toggle",
              "Push Binary Release .zip & .sig Automatically"
            )}
            description={t(
              "guided_rel_upload_binary_desc",
              "Uploads your deterministic signed .zip archive directly to this host and embeds the verified download link into .sanctuary.catalog.json."
            )}
            checked={cfg.upload_binary_release}
            onChange={(next) => onChange({ upload_binary_release: next })}
          />
        )}

        {(cfg.provider === "github_repo" || cfg.provider === "gitlab") && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="flex flex-col gap-1.5">
              <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                {t("edge_autopush_repo_label", "Repository (owner/repo)")}
              </label>
              <input
                value={cfg.repo_or_project}
                onChange={(e) => onChange({ repo_or_project: e.target.value })}
                placeholder={t("edge_autopush_repo_label", "Repository (owner/repo)")}
                className="h-11 glass-surface rounded-xl px-3.5 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)]"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                {t("edge_autopush_branch_label", "Branch")}
              </label>
              <input
                value={cfg.branch}
                onChange={(e) => onChange({ branch: e.target.value })}
                placeholder={t("guided_rel_ph_branch", "main")}
                className="h-11 glass-surface rounded-xl px-3.5 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)]"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                {t("edge_autopush_path_label", "Remote File Path")}
              </label>
              <input
                value={cfg.remote_path}
                onChange={(e) => onChange({ remote_path: e.target.value })}
                placeholder={
                  cfg.target_mode === "catalog"
                    ? ".sanctuary.catalog.json"
                    : "my_mod/.sanctuary.manifest.json"
                }
                className="h-11 glass-surface rounded-xl px-3.5 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)]"
              />
            </div>
          </div>
        )}

        {cfg.provider === "gitlab" && (
          <div className="flex flex-col gap-1.5">
            <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
              {t("guided_rel_git_host_label", "Forge Host (https://codeberg.org or https://gitlab.com)")}
            </label>
            <input
              value={cfg.custom_endpoint}
              onChange={(e) => onChange({ custom_endpoint: e.target.value })}
              placeholder={t("guided_rel_ph_forge_url", "https://codeberg.org")}
              className="h-11 glass-surface rounded-xl px-3.5 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)]"
            />
          </div>
        )}

        {cfg.provider === "s3_r2" && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="flex flex-col gap-1.5">
              <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                {t("edge_autopush_s3_bucket", "Bucket Name")}
              </label>
              <input
                value={cfg.s3_bucket}
                onChange={(e) => onChange({ s3_bucket: e.target.value })}
                placeholder={t("guided_rel_ph_bucket", "my-mod-releases")}
                className="h-11 glass-surface rounded-xl px-3.5 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)]"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                {t("edge_autopush_s3_region", "Region (R2: auto)")}
              </label>
              <input
                value={cfg.s3_region}
                onChange={(e) => onChange({ s3_region: e.target.value })}
                placeholder={t("guided_rel_ph_region", "auto")}
                className="h-11 glass-surface rounded-xl px-3.5 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)]"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                {t("edge_autopush_s3_key_id", "Access Key ID")}
              </label>
              <input
                value={cfg.s3_access_key_id}
                onChange={(e) => onChange({ s3_access_key_id: e.target.value })}
                placeholder={t("guided_rel_ph_access_key", "AKIA...")}
                className="h-11 glass-surface rounded-xl px-3.5 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)]"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                {t("edge_autopush_endpoint_label", "Custom Endpoint / Host URL")}
              </label>
              <input
                value={cfg.custom_endpoint}
                onChange={(e) => onChange({ custom_endpoint: e.target.value })}
                placeholder={t("guided_rel_ph_r2_endpoint", "https://<account>.r2.cloudflarestorage.com")}
                className="h-11 glass-surface rounded-xl px-3.5 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)]"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                {t("edge_autopush_public_base_url", "Public CDN Base URL")}
              </label>
              <input
                value={cfg.public_base_url}
                onChange={(e) => onChange({ public_base_url: e.target.value })}
                placeholder={t("guided_rel_ph_cdn_base", "https://cdn.example.com")}
                className="h-11 glass-surface rounded-xl px-3.5 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)]"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                {t("edge_autopush_path_label", "Remote File Path")}
              </label>
              <input
                value={cfg.remote_path}
                onChange={(e) => onChange({ remote_path: e.target.value })}
                placeholder={
                  cfg.target_mode === "catalog"
                    ? ".sanctuary.catalog.json"
                    : "my_mod/.sanctuary.manifest.json"
                }
                className="h-11 glass-surface rounded-xl px-3.5 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)]"
              />
            </div>
          </div>
        )}

        {cfg.provider === "custom_http" && (
          <div className="flex flex-col gap-1.5">
            <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
              {t("edge_autopush_endpoint_label", "Custom Endpoint / Host URL")}
            </label>
            <input
              value={cfg.custom_endpoint}
              onChange={(e) => onChange({ custom_endpoint: e.target.value })}
              placeholder={t("guided_rel_ph_webdav_url", "https://your-domain.com/mods/.sanctuary.catalog.json")}
              className="h-11 glass-surface rounded-xl px-3.5 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)]"
            />
          </div>
        )}

        {cfg.provider === "github_gist" && (
          <div className="flex flex-col gap-1.5">
            <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
              {t("edge_autopush_gist_label", "Gist ID (Blank = Auto-Create on First Push)")}
            </label>
            <input
              value={cfg.repo_or_project}
              onChange={(e) => onChange({ repo_or_project: e.target.value })}
              placeholder={t(
                "edge_autopush_gist_label",
                "Gist ID (Blank = Auto-Create on First Push)"
              )}
              className="h-11 glass-surface rounded-xl px-3.5 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)]"
            />
          </div>
        )}

        {cfg.provider === "neocities" && (
          <div className="flex flex-col gap-1.5">
            <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
              {t("edge_autopush_site_label", "Neocities Site Name")}
            </label>
            <input
              value={cfg.repo_or_project}
              onChange={(e) => onChange({ repo_or_project: e.target.value })}
              placeholder={t("edge_autopush_site_label", "Neocities Site Name")}
              className="h-11 glass-surface rounded-xl px-3.5 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)]"
            />
          </div>
        )}

        {cfg.provider === "local_folder" && (
          <div className="flex flex-col gap-1.5">
            <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
              {t("edge_autopush_folder_label", "Local Synced Folder Path")}
            </label>
            <div className="flex items-center gap-2">
              <input
                value={cfg.local_folder_path}
                onChange={(e) => onChange({ local_folder_path: e.target.value })}
                placeholder={t("edge_autopush_folder_label", "Local Synced Folder Path")}
                className="h-11 glass-surface rounded-xl px-3.5 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex-1 min-w-0 outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)]"
              />
              <ActionButton
                variant="glass"
                icon={t("icon_folder_open", "folder_open")}
                onClick={() => void handleBrowseLocalFolder(isMirror)}
              >
                {t("edge_autopush_btn_browse", "Browse")}
              </ActionButton>
            </div>
          </div>
        )}

        {cfg.provider !== "manual" && cfg.provider !== "local_folder" && (
          <div className="flex flex-col gap-1.5">
            <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
              {cfg.provider === "s3_r2"
                ? t("guided_rel_s3_secret_label", "Secret Access Key (Hardware-Sealed Locally)")
                : t("edge_autopush_token_label", "Scoped API Token / Key (Stored Locally Only)")}
            </label>
            <input
              type="password"
              value={cfg.token}
              onChange={(e) => onChange({ token: e.target.value })}
              placeholder={t("placeholder_masked_token", "••••••••••••••••••••••••")}
              className="h-11 glass-surface rounded-xl px-3.5 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)]"
            />
            <span className="text-[10px] font-semibold text-[var(--subtext)] ml-1">
              {t(
                "edge_autopush_security_note",
                "100% Client-Side: Your token stays strictly on this PC and connects directly to your host. Sanctuary servers never see your token or manifest."
              )}
            </span>
          </div>
        )}
      </div>
    );
  };

  const stageOrder: WizardStageId[] = ["preflight", "lab", "lineage", "hosts", "publish"];
  const currentStageIdx = stageOrder.indexOf(stage);

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={t("guided_rel_wizard_title", "Guided Release & Lineage Studio")}
      subtitle={t(
        "guided_rel_wizard_sub",
        "Step-by-step pre-flight verification, Ed25519 lineage signing, and multi-host publishing"
      )}
      icon={t("icon_rocket_launch", "rocket_launch")}
      widthClass="w-[92vw] max-w-[980px]"
      backdropZ="z-[60000]"
      panelZ="z-[60001]"
      headerActions={
        <PanelHeaderGroup>
          {currentStageIdx > 0 && (
            <PanelHeaderButton
              icon={t("icon_arrow_back", "arrow_back")}
              onClick={() => setStage(stageOrder[currentStageIdx - 1])}
              tooltip={t("back", "Back")}
            />
          )}
          {currentStageIdx < stageOrder.length - 1 && (
            <PanelHeaderButton
              icon={t("icon_arrow_forward", "arrow_forward")}
              onClick={() => setStage(stageOrder[currentStageIdx + 1])}
              tooltip={t("next", "Next")}
              variant="accent"
            />
          )}
        </PanelHeaderGroup>
      }
    >
      <div className="flex flex-col gap-6 pb-8">
        <SidePanelHeroCard
          icon={t("icon_verified_user", "verified_user")}
          overline={t("guided_rel_hero_overline", "Sovereign Creator Toolchain • Zero Lock-In")}
          title={
            ((mod?.name || "").split(/[\\/]/).pop() || mod?.name || "Artifact").replace(
              /\.[^/.]+$/,
              ""
            ) + ` v${versionInput || "1.0.0"}`
          }
          description={t(
            "guided_rel_hero_desc",
            "Walk through all 5 stages below: verify your files pass schema & Bytecode Hound checks, confirm {Lab} stability, bind your cryptographic Ed25519 lineage key, pick your hosts, and ship in 1 click."
          )}
          badge={
            activeSpokeAttestedKey
              ? t("guided_rel_badge_fido2", "FIDO2 Lineage Attested")
              : t("guided_rel_badge_ed25519", "Ed25519 Sealed")
          }
          badgeIcon={t("icon_key", "key")}
          variant="accent"
        />

        {/* 5-Stage Guided Step Rail (DashboardStatTile variant="filter" — zero PillTabs) */}
        <SidePanelFilterBar className="grid-cols-2 sm:grid-cols-5 gap-2.5">
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            isActive={stage === "preflight"}
            onClick={() => setStage("preflight")}
            icon={
              preflight?.ok
                ? t("icon_check_circle", "check_circle")
                : t("icon_troubleshoot", "troubleshoot")
            }
            value="01"
            label={t("guided_rel_stage_preflight", "Pre-Flight")}
          />
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            isActive={stage === "lab"}
            onClick={() => setStage("lab")}
            icon={t("icon_science", "science")}
            value="02"
            label={t("guided_rel_stage_lab", "Version & {Lab}")}
          />
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            isActive={stage === "lineage"}
            onClick={() => setStage("lineage")}
            icon={t("icon_key", "key")}
            value="03"
            label={t("guided_rel_stage_lineage", "Lineage Key")}
          />
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            isActive={stage === "hosts"}
            onClick={() => setStage("hosts")}
            icon={t("icon_cloud_upload", "cloud_upload")}
            value="04"
            label={t("guided_rel_stage_hosts", "Hosts & Mirrors")}
          />
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            isActive={stage === "publish"}
            onClick={() => setStage("publish")}
            icon={t("icon_rocket_launch", "rocket_launch")}
            value="05"
            label={t("guided_rel_stage_publish", "Sign & Push")}
          />
        </SidePanelFilterBar>

        {/* STAGE 01: PRE-FLIGHT DOCTOR & AUTO-FIXER */}
        {stage === "preflight" && (
          <UniversalGroup
            title={t("guided_rel_s1_title", "Stage 1: Pre-Flight Schema & Security Doctor")}
            icon={t("icon_fact_check", "fact_check")}
          >
            <div className="flex flex-col gap-4">
              <p className="text-xs font-semibold text-[var(--subtext)] leading-relaxed">
                {t(
                  "guided_rel_s1_coach",
                  "Sanctuary OS automatically checks your Sandbox files against your active game schema's folder depth limits, scans for hidden OS junk files, and runs a Bytecode Hound v4 self-audit so {Citizens} never hit broken installs or false alarms."
                )}
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <StatBox
                  label={t("guided_rel_stat_modules", "Exportable Files")}
                  value={
                    isCheckingPreflight
                      ? t("loading", "Loading...")
                      : `${preflight?.total_files ?? 0} (${preflight?.module_files ?? 0})`
                  }
                  icon={t("icon_deployed_code", "deployed_code")}
                />
                <StatBox
                  label={t("guided_rel_stat_bytehound", "Bytecode Hound v4")}
                  value={
                    preflight?.bytehound_clean !== false
                      ? t("guided_rel_clean", "100% Clean")
                      : t("guided_rel_flagged", "Review Needed")
                  }
                  icon={t("icon_shield", "shield")}
                />
                <StatBox
                  label={t("guided_rel_stat_topology", "Folder & Junk Check")}
                  value={
                    (preflight?.junk_files || 0) + (preflight?.over_depth_files || 0) === 0
                      ? t("guided_rel_optimal", "Optimal")
                      : `${(preflight?.junk_files || 0) + (preflight?.over_depth_files || 0)} ${t("guided_rel_fixable", "Fixable")}`
                  }
                  icon={t("icon_account_tree", "account_tree")}
                />
              </div>

              {preflight && preflight.issues.length > 0 ? (
                <div className="flex flex-col gap-2.5">
                  {preflight.issues.map((iss, idx) => (
                    <div
                      key={`${iss.code}_${idx}`}
                      className="p-3.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-center justify-between gap-3"
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <span
                          className={`material-symbols-outlined !text-[18px] shrink-0 ${
                            iss.severity === "error"
                              ? "text-[var(--danger)]"
                              : "text-[var(--warning)]"
                          }`}
                        >
                          {iss.severity === "error"
                            ? t("icon_error", "error")
                            : t("icon_warning", "warning")}
                        </span>
                        <div className="flex flex-col gap-0.5 min-w-0">
                          <span className="text-xs font-bold text-[var(--text)] truncate font-mono">
                            {iss.rel_path || iss.code}
                          </span>
                          <span className="text-[11px] font-semibold text-[var(--subtext)]">
                            {iss.detail}
                          </span>
                        </div>
                      </div>
                      <span className={`${VAULT_CHIP_CLASS} ml-auto shrink-0`}>
                        <span
                          className={
                            iss.auto_fixable ? "text-[var(--accent)]" : "text-[var(--danger)]"
                          }
                        >
                          {iss.auto_fixable
                            ? t("guided_rel_chip_autofix", "1-Click Fix")
                            : t("guided_rel_chip_manual", "Action Required")}
                        </span>
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="p-4 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span className="material-symbols-outlined !text-[20px] text-[var(--success)]">
                      {t("icon_check_circle", "check_circle")}
                    </span>
                    <span className="text-xs font-bold text-[var(--text)]">
                      {t(
                        "guided_rel_preflight_all_clear",
                        "All files passed schema depth checks and Bytecode Hound v4 verification."
                      )}
                    </span>
                  </div>
                  <span className={`${VAULT_CHIP_CLASS} ml-auto shrink-0`}>
                    <span className="text-[var(--success)]">
                      {t("guided_rel_ready_badge", "Ready")}
                    </span>
                  </span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex items-center gap-2">
                  <ActionButton
                    variant="glass"
                    icon={t("icon_refresh", "refresh")}
                    disabled={isCheckingPreflight}
                    onClick={() => void runPreflightInspection()}
                  >
                    {t("guided_rel_btn_rescan", "Re-Scan Project")}
                  </ActionButton>
                  {autoFixableCount > 0 && (
                    <ActionButton
                      variant="primary"
                      icon={t("icon_auto_fix_high", "auto_fix_high")}
                      disabled={isAutoFixing}
                      onClick={() => void handleAutoFix()}
                    >
                      {`${t("guided_rel_btn_autofix", "Auto-Fix Project Issues")} (${autoFixableCount})`}
                    </ActionButton>
                  )}
                </div>

                <div className="ml-auto">
                  <ActionButton
                    variant="primary"
                    icon={t("icon_arrow_forward", "arrow_forward")}
                    onClick={() => setStage("lab")}
                  >
                    {t("guided_rel_continue_s2", "Continue to Version & {Lab}")}
                  </ActionButton>
                </div>
              </div>
            </div>
          </UniversalGroup>
        )}

        {/* STAGE 02: VERSION, CHANNEL, CHANGELOG & HOMESTEAD LAB PROOF */}
        {stage === "lab" && (
          <UniversalGroup
            title={t("guided_rel_s2_title", "Stage 2: Version, Release Channel & {Lab} Proof")}
            icon={t("icon_science", "science")}
          >
            <div className="flex flex-col gap-4">
              <div className="p-4 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-center justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <span
                    className={`material-symbols-outlined !text-[20px] shrink-0 ${
                      isLabVerified ? "text-[var(--success)]" : "text-[var(--warning)]"
                    }`}
                  >
                    {isLabVerified
                      ? t("icon_verified", "verified")
                      : t("icon_science", "science")}
                  </span>
                  <div className="flex flex-col gap-0.5">
                    <span className="text-xs font-black uppercase tracking-wider text-[var(--text)]">
                      {isLabVerified
                        ? t("guided_rel_lab_certified", "{Lab} Ignition Certificate Verified")
                        : t(
                            "guided_rel_lab_optional_note",
                            "{Lab} Ignition Proof Not Yet Recorded for This Build"
                          )}
                    </span>
                    <span className="text-[11px] font-semibold text-[var(--subtext)] leading-relaxed">
                      {t(
                        "guided_rel_lab_explain",
                        "Static Edge releases can be packaged anytime. Running a 4-stage {Lab} test stamps a local stability proof required if you also publish to the public {Nexus} catalog."
                      )}
                    </span>
                  </div>
                </div>
                <span className={`${VAULT_CHIP_CLASS} ml-auto shrink-0`}>
                  <span
                    className={
                      isLabVerified ? "text-[var(--success)]" : "text-[var(--warning)]"
                    }
                  >
                    {isLabVerified
                      ? t("status_verified", "Verified")
                      : t("guided_rel_untested_chip", "Local Edge Ready")}
                  </span>
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="flex flex-col gap-1.5">
                  <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                    {t("version", "Version")}
                  </label>
                  <input
                    value={versionInput}
                    onChange={(e) => setVersionInput(e.target.value)}
                    placeholder={t("guided_rel_ph_semver", "1.0.0")}
                    className="h-11 glass-surface rounded-xl px-3.5 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)]"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                    {t("release_notes_meta_channel", "Channel")}
                  </label>
                  <CustomDropdown
                    disableTint={true}
                    value={channelInput}
                    onChange={(val: string[]) => {
                      const picked = (val[0] || "stable") as "stable" | "beta" | "alpha";
                      setChannelInput(picked);
                    }}
                    options={[
                      { id: "stable", label: t("status_stable", "Stable") },
                      { id: "beta", label: t("rel_beta", "Beta") },
                      { id: "alpha", label: t("channel_alpha", "Alpha") },
                    ]}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                    {t("guided_rel_target_patch_label", "Target Game Version")}
                  </label>
                  <input
                    value={gameVersionInput}
                    onChange={(e) => setGameVersionInput(e.target.value)}
                    placeholder={t("guided_rel_ph_game_ver", ">=1.0.0")}
                    className="h-11 glass-surface rounded-xl px-3.5 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)]"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                  {t("guided_rel_changelog_label", "Release Notes (One Bullet per Line)")}
                </label>
                <textarea
                  rows={4}
                  value={changelogText}
                  onChange={(e) => setChangelogText(e.target.value)}
                  placeholder={t("edge_initial_release", "Initial Release")}
                  className="glass-surface rounded-xl p-3.5 text-xs font-medium text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)] resize-y"
                />
              </div>

              <div className="flex justify-end pt-1">
                <ActionButton
                  variant="primary"
                  icon={t("icon_arrow_forward", "arrow_forward")}
                  onClick={() => setStage("lineage")}
                >
                  {t("guided_rel_continue_s3", "Continue to Cryptographic Lineage")}
                </ActionButton>
              </div>
            </div>
          </UniversalGroup>
        )}

        {/* STAGE 03: CRYPTOGRAPHIC CREATOR-TO-MOD LINEAGE KEY */}
        {stage === "lineage" && (
          <UniversalGroup
            title={t("guided_rel_s3_title", "Stage 3: Cryptographic Creator-to-{Mod} Chain of Trust")}
            icon={t("icon_key", "key")}
          >
            <div className="flex flex-col gap-4">
              <p className="text-xs font-semibold text-[var(--subtext)] leading-relaxed">
                {t(
                  "guided_rel_s3_coach",
                  "Your private Ed25519 signing key is hardware-sealed on this machine and never transmitted. Signing links every release in an unbroken hash chain (v1.0 → v1.1 → v1.2) so nobody can hijack your {Mod} or spoof an update—even if a file host is compromised."
                )}
              </p>

              <div className="p-4 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="material-symbols-outlined !text-[20px] text-[var(--accent)]">
                      {t("icon_fingerprint", "fingerprint")}
                    </span>
                    <div className="flex flex-col">
                      <span className="text-xs font-black uppercase tracking-wider text-[var(--text)]">
                        {t("guided_rel_this_rig_key", "This Rig's Sealed Ed25519 Key")}
                      </span>
                      <span className="text-[11px] font-mono text-[var(--subtext)] break-all">
                        {localKey?.public_key_b64 || t("loading", "Loading...")}
                      </span>
                    </div>
                  </div>
                  <span className={`${VAULT_CHIP_CLASS} ml-auto shrink-0`}>
                    <span
                      className={
                        activeSpokeAttestedKey
                          ? "text-[var(--success)]"
                          : "text-[var(--accent)]"
                      }
                    >
                      {activeSpokeAttestedKey
                        ? t("guided_rel_chip_fido_bound", "FIDO2 Passkey Attested")
                        : t("guided_rel_chip_tofu_ready", "Local TOFU Pinning Ready")}
                    </span>
                  </span>
                </div>

                {isVerifiedMason && masonId && !activeSpokeAttestedKey && (
                  <div className="pt-2 border-t border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col sm:flex-row items-stretch sm:items-end gap-2.5">
                    <div className="flex flex-col gap-1 flex-1">
                      <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                        {t("guided_rel_rig_slot_label", "Zero-PII Rig Slot Label")}
                      </label>
                      <input
                        value={keySlotLabel}
                        onChange={(e) => setKeySlotLabel(e.target.value)}
                        placeholder={t("guided_rel_ph_rig_slot", "Primary Studio Rig")}
                        className="h-10 glass-surface rounded-xl px-3 text-xs font-semibold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)]"
                      />
                    </div>
                    <ActionButton
                      variant="primary"
                      icon={t("icon_passkey", "passkey")}
                      disabled={isEnrollingKey}
                      onClick={() => void handleAttestKeyWithPasskey()}
                    >
                      {isEnrollingKey
                        ? t("loading", "Loading...")
                        : t("guided_rel_btn_attest_passkey", "Attest Rig Key with Passkey")}
                    </ActionButton>
                  </div>
                )}

                {isVerifiedMason && masonId && activeSpokeAttestedKey && (
                  <div className="pt-2 border-t border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-[11px] font-semibold text-[var(--subtext)]">
                      {t("guided_rel_slot_prefix", "Enrolled Slot:")}{" "}
                      <strong className="text-[var(--text)]">
                        {activeSpokeAttestedKey.key_slot_label}
                      </strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowRotateForm((v) => !v)}
                      className="h-8 px-3 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[var(--warning)] text-[10px] font-black uppercase tracking-wider text-[var(--text)] flex items-center gap-1.5 cursor-pointer"
                    >
                      <span className="material-symbols-outlined !text-[14px] text-[var(--warning)]">
                        {t("icon_sync_lock", "sync_lock")}
                      </span>
                      <span>{t("guided_rel_btn_rotate_key", "Rotate / Emergency Revoke")}</span>
                    </button>
                  </div>
                )}

                {showRotateForm && (
                  <div className="p-3.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--warning)_30%,transparent)] flex flex-col gap-2.5">
                    <span className="text-[11px] font-semibold text-[var(--subtext)]">
                      {t(
                        "guided_rel_rotate_desc",
                        "Generates a fresh sealed Ed25519 keypair, co-signs a Lineage Rotation Certificate with your outgoing key, revokes the old key via FIDO2 Passkey, and updates your pinned {Mod} lineages."
                      )}
                    </span>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        value={rotationReason}
                        onChange={(e) => setRotationReason(e.target.value)}
                        placeholder={t(
                          "guided_rel_rotate_reason_ph",
                          "Reason (e.g., Upgraded studio PC)"
                        )}
                        className="h-10 flex-1 glass-surface rounded-xl px-3 text-xs text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[var(--warning)]"
                      />
                      <button
                        type="button"
                        onClick={() => void handleRotateKey()}
                        disabled={isRotatingKey}
                        className="h-10 px-4 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--warning)_40%,transparent)] text-[10px] font-black uppercase tracking-widest text-[var(--text)] cursor-pointer shrink-0"
                      >
                        {isRotatingKey
                          ? t("loading", "Loading...")
                          : t("guided_rel_btn_confirm_rotate", "Confirm Key Rotation")}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex justify-end pt-1">
                <ActionButton
                  variant="primary"
                  icon={t("icon_arrow_forward", "arrow_forward")}
                  onClick={() => setStage("hosts")}
                >
                  {t("guided_rel_continue_s4", "Continue to Hosts & Mirrors")}
                </ActionButton>
              </div>
            </div>
          </UniversalGroup>
        )}

        {/* STAGE 04: MULTI-HOST BINARY & .SANCTUARY.CATALOG.JSON DESTINATIONS */}
        {stage === "hosts" && (
          <div className="flex flex-col gap-5">
            <UniversalGroup
              title={t("guided_rel_s4_title", "Stage 4: Choose Binary & .sanctuary.catalog.json Hosts")}
              icon={t("icon_cloud_upload", "cloud_upload")}
            >
              <div className="flex flex-col gap-4">
                <p className="text-xs font-semibold text-[var(--subtext)] leading-relaxed">
                  {t(
                    "guided_rel_s4_coach",
                    "Package once, push anywhere: Sanctuary OS uploads your signed binary .zip AND updates your live .sanctuary.catalog.json (or .sanctuary.manifest.json) in one atomic transaction—with optional secondary mirror failover."
                  )}
                </p>

                <SidePanelPillToggle
                  label={t(
                    "guided_rel_metadata_only_toggle",
                    "Metadata-Only Sync (Keep Existing Binary)"
                  )}
                  description={t(
                    "guided_rel_metadata_only_desc",
                    "Updates game compatibility, status, dependencies, conflicts, and hash-chained Ed25519 signature across all configured Static Edge hosts and Spoke Registry without repackaging or re-uploading .zip binaries."
                  )}
                  checked={metadataOnlyMode}
                  onChange={setMetadataOnlyMode}
                />

                {renderHostFields(primaryHost, updatePrimaryHost, false)}

                <div className="pt-2 border-t border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-3">
                  <SidePanelPillToggle
                    label={t("guided_rel_enable_mirror_label", "Add Secondary Failover Mirror Host")}
                    description={t(
                      "guided_rel_enable_mirror_desc",
                      "Simultaneously pushes your signed binary .zip and catalog to a second host (recorded in payload.mirrors[] for automatic client failover)."
                    )}
                    checked={enableMirrorHost}
                    onChange={setEnableMirrorHost}
                  />
                  {enableMirrorHost && (
                    <div className="p-4 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
                      {renderHostFields(mirrorHost, updateMirrorHost, true)}
                    </div>
                  )}
                </div>

                <div className="pt-2 border-t border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="material-symbols-outlined !text-[18px] text-[var(--accent)]">
                        {t("icon_verified_user", "verified_user")}
                      </span>
                      <span className="text-xs font-black uppercase tracking-wider text-[var(--text)]">
                        {t(
                          "guided_rel_direct_cdn_section_title",
                          "Verified Automated Direct Download & Failover Mirrors"
                        )}
                      </span>
                    </div>
                    <span className={`${VAULT_CHIP_CLASS} ml-auto shrink-0`}>
                      <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
                        {t("icon_lock", "lock")}
                      </span>
                      <span>
                        {t("guided_rel_direct_cdn_chip", "SHA-256 & Creator Sealed")}
                      </span>
                    </span>
                  </div>

                  <p className="text-[11px] font-semibold text-[var(--subtext)] leading-relaxed">
                    {t(
                      "guided_rel_direct_cdn_policy_notice",
                      "Automated background direct downloads are enabled exclusively for Verified {Masons} and Ed25519-signed Static Edge manifests with SHA-256 verification. Unlinked community catalog entries always route {Citizens} to the creator's public landing page."
                    )}
                  </p>

                  <SidePanelPillToggle
                    label={t(
                      "guided_rel_direct_consent_toggle",
                      "Allow Automated Direct Binary Updates & Lockfile Hydration"
                    )}
                    description={t(
                      "guided_rel_direct_consent_desc",
                      "Turn off if you prefer {Citizens} to always visit your public landing page in the Guided Browser instead of downloading directly from your CDN."
                    )}
                    checked={directDownloadConsent}
                    onChange={setDirectDownloadConsent}
                  />

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="flex flex-col gap-1.5">
                      <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                        {t(
                          "guided_rel_direct_url_override_label",
                          "Direct CDN Binary URL (Blank = Auto-Resolved from Host)"
                        )}
                      </label>
                      <input
                        value={directDownloadUrlInput}
                        onChange={(e) => setDirectDownloadUrlInput(e.target.value)}
                        placeholder={t(
                          "guided_rel_direct_url_override_ph",
                          "https://cdn.example.org/releases/artifact_v1.0.0.zip"
                        )}
                        className="h-11 glass-surface rounded-xl px-3.5 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)]"
                      />
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                        {t(
                          "guided_rel_extra_mirrors_label",
                          "Additional Failover CDN Mirrors (One HTTPS URL per Line)"
                        )}
                      </label>
                      <textarea
                        rows={2}
                        value={extraMirrorsText}
                        onChange={(e) => setExtraMirrorsText(e.target.value)}
                        placeholder={t(
                          "guided_rel_extra_mirrors_ph",
                          "https://mirror.example.org/releases/artifact_v1.0.0.zip"
                        )}
                        className="glass-surface rounded-xl p-2.5 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)] resize-y"
                      />
                    </div>
                  </div>
                </div>

                <div className="flex justify-end pt-1">
                  <ActionButton
                    variant="primary"
                    icon={t("icon_arrow_forward", "arrow_forward")}
                    onClick={() => setStage("publish")}
                  >
                    {t("guided_rel_continue_s5", "Review & Sign Release")}
                  </ActionButton>
                </div>
              </div>
            </UniversalGroup>
          </div>
        )}

        {/* STAGE 05: ATOMIC SIGN, PACKAGE & PUSH ANYWHERE */}
        {stage === "publish" && (
          <UniversalGroup
            title={t("guided_rel_s5_title", "Stage 5: Atomic Sign, Package & Push")}
            icon={t("icon_rocket_launch", "rocket_launch")}
          >
            <div className="flex flex-col gap-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <StatBox
                  label={t("guided_rel_summary_target", "Edge Target")}
                  value={
                    primaryHost.provider === "manual"
                      ? t("guided_rel_local_zip_only", "Local Signed .zip")
                      : `${primaryHost.provider} (${
                          primaryHost.target_mode === "catalog"
                            ? ".sanctuary.catalog.json"
                            : ".sanctuary.manifest.json"
                        })`
                  }
                  icon={t("icon_hub", "hub")}
                />
                <StatBox
                  label={t("guided_rel_summary_key", "Ed25519 Signer Fingerprint")}
                  value={
                    localKey?.key_fingerprint
                      ? `${localKey.key_fingerprint.slice(0, 16)}...`
                      : t("guided_rel_auto_seal", "Auto-Seal on Sign")
                  }
                  icon={t("icon_key", "key")}
                />
              </div>

              <SidePanelPillToggle
                label={t(
                  "guided_rel_metadata_only_toggle",
                  "Metadata-Only Sync (Keep Existing Binary)"
                )}
                description={t(
                  "guided_rel_metadata_only_desc",
                  "Updates game compatibility, status, dependencies, conflicts, and hash-chained Ed25519 signature across all configured Static Edge hosts and Spoke Registry without repackaging or re-uploading .zip binaries."
                )}
                checked={metadataOnlyMode}
                onChange={setMetadataOnlyMode}
              />

              {isVerifiedMason &&
                Number(mod?.compliance_tier || 0) === 0 &&
                (isUuid(mod?.id) || isUuid(mod?.linked_target_mod_id)) && (
                <SidePanelPillToggle
                  label={t(
                    "guided_rel_sync_spoke_toggle",
                    "Pin Genesis Lineage & Version Signature on Spoke {Nexus}"
                  )}
                  description={t(
                    "guided_rel_sync_spoke_desc",
                    "Records your Ed25519 signature and hash chain on your published {Nexus} listing so any unauthorized third-party spoof is mathematically rejected."
                  )}
                  checked={syncToSpokeRegistry}
                  onChange={setSyncToSpokeRegistry}
                />
              )}

              <ActionButton
                variant="primary"
                className="w-full"
                icon={
                  isPublishing
                    ? t("icon_hourglass_top", "hourglass_top")
                    : metadataOnlyMode
                      ? t("icon_cloud_sync", "cloud_sync")
                      : t("icon_rocket_launch", "rocket_launch")
                }
                disabled={
                  isPublishing ||
                  (!metadataOnlyMode && Boolean(preflight && !preflight.bytehound_clean)) ||
                  (metadataOnlyMode && primaryHost.provider === "manual" && !(isVerifiedMason && (isUuid(mod?.id) || isUuid(mod?.linked_target_mod_id))))
                }
                onClick={() => void handleExecuteAtomicRelease()}
              >
                {isPublishing
                  ? metadataOnlyMode
                    ? t("guided_rel_btn_syncing_meta", "Signing & Syncing Metadata...")
                    : t("guided_rel_btn_publishing", "Packaging, Signing & Uploading...")
                  : metadataOnlyMode
                    ? t("guided_rel_btn_execute_meta", "Sign & Push Metadata-Only Sync Now")
                    : t("guided_rel_btn_execute", "Sign, Package & Push Release Now")}
              </ActionButton>

              {releaseReceipt && (
                <div className="p-4 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="material-symbols-outlined !text-[20px] text-[var(--success)]">
                        {t("icon_verified", "verified")}
                      </span>
                      <h4 className="text-xs font-black uppercase tracking-wider text-[var(--text)]">
                        {t("guided_rel_receipt_title", "Cryptographic Release Receipt")}
                      </h4>
                    </div>
                    <span className={`${VAULT_CHIP_CLASS} ml-auto shrink-0`}>
                      <span className="text-[var(--success)]">
                        {releaseReceipt.prev_signature_sha256
                          ? t("guided_rel_chained_badge", "Hash-Chained Release")
                          : t("guided_rel_genesis_badge", "Genesis Seal")}
                      </span>
                    </span>
                  </div>

                  <div className="flex flex-col gap-1.5 text-[11px] font-mono text-[var(--subtext)]">
                    <div>
                      <strong className="text-[var(--text)]">
                        {t("guided_rel_rcpt_zip", "Release Archive:")}
                      </strong>{" "}
                      {releaseReceipt.zip_path}
                    </div>
                    <div>
                      <strong className="text-[var(--text)]">
                        {t("guided_rel_rcpt_archive_sha", "Archive SHA-256:")}
                      </strong>{" "}
                      {releaseReceipt.archive_sha256}
                    </div>
                    <div>
                      <strong className="text-[var(--text)]">
                        {t("guided_rel_rcpt_module_dna", "Primary {Mod} DNA:")}
                      </strong>{" "}
                      {releaseReceipt.primary_dna_hash}
                    </div>
                    <div>
                      <strong className="text-[var(--text)]">
                        {t("guided_rel_rcpt_pubkey", "Ed25519 Public Key:")}
                      </strong>{" "}
                      {releaseReceipt.signer_pubkey_b64}
                    </div>
                    {releaseReceipt.resolved_download_url && (
                      <div className="break-all">
                        <strong className="text-[var(--text)]">
                          {t("guided_rel_rcpt_dl_url", "Binary Download URL:")}
                        </strong>{" "}
                        {releaseReceipt.resolved_download_url}
                      </div>
                    )}
                    {releaseReceipt.resolved_manifest_url && (
                      <div className="break-all">
                        <strong className="text-[var(--text)]">
                          {t("guided_rel_rcpt_edge_url", "Edge Uplink URL:")}
                        </strong>{" "}
                        {releaseReceipt.resolved_manifest_url}
                      </div>
                    )}
                    {releaseReceipt.mirrors.length > 0 && (
                      <div className="break-all">
                        <strong className="text-[var(--text)]">
                          {t("guided_rel_rcpt_mirrors", "Failover Mirrors:")}
                        </strong>{" "}
                        {releaseReceipt.mirrors.join(" , ")}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </UniversalGroup>
        )}
      </div>
    </SidePanel>
  );
}
