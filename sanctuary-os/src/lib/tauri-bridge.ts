import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { isDesktop } from "../utils/envUtils";

export interface PendingStorefrontUpdate {
  storefront: string;
  app_id?: string | null;
  update_pending: boolean;
  state_flags?: number | null;
  current_build_id?: string | null;
  target_build_id?: string | null;
  bytes_to_download: number;
  bytes_downloaded: number;
  staged_files_count: number;
  at_risk_deployed_files: string[];
}

export interface LocalRipBuildReport {
  game_version: string;
  version_source: string;
  build_fingerprint: string;
  storefront?: string | null;
  depot_manifests: [string, string][];
  pending_update?: PendingStorefrontUpdate | null;
}

export interface VanillaBaselineReport {
  status: "captured" | "verified_clean" | "drift_detected" | string;
  game_version: string;
  build_fingerprint: string;
  tracked_vanilla_files: number;
  modified_vanilla_files: string[];
  missing_vanilla_files: string[];
  untracked_non_vanilla_files: string[];
}

export interface LocalModBuildStamp {
  key: string;
  game_version: string;
  build_fingerprint: string;
  source: string;
  updated_at: number;
}

export const tauriBridge = {
  getSavedCoordinates: () => invoke("get_saved_coordinates"),
  ripGameVersion: (livePath: string, gameSchema?: any, docsPath?: string) =>
    invoke<string>("rip_game_version", { livePath, gameSchema, docsPath }),
  inspectLocalGameBuildRip: (
    livePath: string,
    gameSchema?: any,
    docsPath?: string,
    vaultPath?: string
  ) =>
    invoke<LocalRipBuildReport>("inspect_local_game_build_rip", {
      livePath,
      gameSchema,
      docsPath,
      vaultPath,
    }),
  captureOrVerifyVanillaBaseline: (
    livePath: string,
    vaultPath: string,
    gameSchema?: any,
    docsPath?: string,
    forceRecapture?: boolean
  ) =>
    invoke<VanillaBaselineReport>("capture_or_verify_vanilla_baseline", {
      livePath,
      vaultPath,
      gameSchema,
      docsPath,
      forceRecapture,
    }),
  stampLocalModBuildCompat: (
    vaultPath: string,
    keys: string[],
    gameVersion: string,
    buildFingerprint?: string,
    source?: string
  ) =>
    invoke<number>("stamp_local_mod_build_compat", {
      vaultPath,
      keys,
      gameVersion,
      buildFingerprint,
      source,
    }),
  getLocalModBuildLedger: (vaultPath: string) =>
    invoke<Record<string, LocalModBuildStamp>>("get_local_mod_build_ledger", {
      vaultPath,
    }),
  moveModToPriorityFolder: (vaultPath: string, modName: string, targetFolder: string) =>
    invoke("move_mod_to_priority_folder", { vaultPath, modName, targetFolder }),
  listenToVaultChanges: (callback: (path?: string) => void) =>
    isDesktop() ? listen("vault_changed", (event: any) => callback(event.payload)) : Promise.resolve(() => {}),
  listenToScanProgress: (callback: (payload: any) => void) =>
    isDesktop() ? listen("scan-progress", (event: any) => callback(event.payload)) : Promise.resolve(() => {}),
  listenToBackupProgress: (callback: (payload: any) => void) =>
    isDesktop() ? listen("backup-progress", (event: any) => callback(event)) : Promise.resolve(() => {}),
  listenToDnaMatch: (callback: (payload: any) => void) =>
    isDesktop() ? listen("dna_match_detected", (event: any) => callback(event.payload)) : Promise.resolve(() => {}),
};
