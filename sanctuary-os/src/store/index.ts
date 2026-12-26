import { create } from 'zustand';
import { isDesktop } from "../utils/envUtils";
import { supabase, hasActiveGameDatabase } from '../supabase';
import { invoke } from '@tauri-apps/api/core';
import { getSubdomain } from '../utils/routingUtils';
import { resolvePresetForGameId } from '../utils/gameArchitecturePresets';
import {
  BUNDLED_DEFAULT_SCHEMA,
  DEFAULT_SCHEMA_CACHE_KEY,
  getBundledSchema,
  getCachedOrBundledDefaultSchema,
} from '../utils/bundledSchemas';
import { postDevCoreAssetSync } from '../utils/devAssetSync';
import { isGameVisibleToClient, resolveEffectiveLaunchStage } from '../utils/roleScopes';
import {
  listExternalWorkspaces,
  listLocalSandboxWorkspaces,
} from '../utils/externalWorkspaces';
import {
  ModCategoryDescriptor,
  loadCachedModCategories,
  normalizeLegacyCategoryList,
  loadModCategories,
  registerCategoryStoreAccessor,
} from '../utils/categoryRegistry';
import {
  DEFAULT_SCHEMA_CHANNEL_META,
  getWorkspaceSchemaChannel,
  setWorkspaceSchemaChannel,
  pickEffectiveCloudSchemaRow,
  type SchemaChannel,
  type SchemaChannelMeta,
} from '../utils/schemaChannel';
export {
  SCHEMA_CHANNEL_EVENT,
  getWorkspaceSchemaChannel,
  setWorkspaceSchemaChannel,
  type SchemaChannel,
  type SchemaChannelMeta,
} from '../utils/schemaChannel';
import { scrubLogUserData } from '../utils/logScrubber';
import {
  healAndMatchLocalWorkspaces,
  findMatchingWorkspaceEntry,
  isPlaceholderWorkspaceKey,
} from '../utils/workspaceConfigMatch';
import enDefaultLexicon from '../lexicons/en-default.json';
import enSanctuaryLexicon from '../lexicons/en-sanctuary.json';
import { interpolateGlossaryTokens } from '../utils/glossaryInterpolator';
import {
  SanctuaryDateFormat,
  DATE_FORMAT_STORAGE_KEY,
  getStoredDateFormat,
  installGlobalDateFormatPatch,
} from '../utils/dateUtils';
import {
  SanctuaryCardSize,
  CARD_SIZE_STORAGE_KEY,
  getStoredCardSize,
  normalizeCardSize,
  applyCardSizeToDocument,
  installGlobalCardSizeSync,
} from '../utils/cardSize';

installGlobalDateFormatPatch();
installGlobalCardSizeSync();

function translateStoreStatus(key: string, fallback: string): string {
  try {
    const activeLexId =
      (typeof localStorage !== 'undefined' &&
        (localStorage.getItem('sanctuary_active_lexicon') ||
          localStorage.getItem('sanctuary_lexicon'))) ||
      'en-default';
    const dict: Record<string, any> =
      activeLexId === 'en-sanctuary'
        ? { ...(enDefaultLexicon as Record<string, any>), ...(enSanctuaryLexicon as Record<string, any>) }
        : (enDefaultLexicon as Record<string, any>);
    const val = dict?.[key];
    const raw = typeof val === 'string' && val.trim().length > 0 ? val : fallback;
    return interpolateGlossaryTokens(raw, dict, activeLexId);
  } catch {}
  return fallback;
}

export interface AnarchyRules {
  highlander: boolean;
  family: boolean;
  dependencies: boolean;
  intercept: boolean;
}

function normalizeAnarchyRules(raw: any): AnarchyRules {
  return {
    highlander: raw?.highlander ?? true,
    family: raw?.family ?? true,
    dependencies: raw?.dependencies ?? true,
    intercept: raw?.intercept ?? true,
  };
}

function loadPersistedAnarchyRules(): AnarchyRules {
  try {
    if (typeof localStorage === 'undefined') return normalizeAnarchyRules({});
    const saved = localStorage.getItem('sanctuary_anarchy');
    return normalizeAnarchyRules(saved ? JSON.parse(saved) : {});
  } catch {
    return normalizeAnarchyRules({});
  }
}

function loadPersistedTier2Hashes(): string[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const saved = localStorage.getItem('sanctuary_restricted_tier2_hashes');
    const parsed = saved ? JSON.parse(saved) : [];
    return Array.isArray(parsed)
      ? parsed.map((h) => String(h || '').trim()).filter(Boolean)
      : [];
  } catch {
    return [];
  }
}

function coerceStatusText(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'string') return raw;
  if (typeof (raw as any)?.message === 'string') return (raw as any).message;
  try {
    return String(raw);
  } catch {
    return '';
  }
}

export const getSafeSchema = (raw: any, fallbackId: string) => {
  const safe = { ...(raw || {}) };
  if (!safe.id) safe.id = fallbackId || 'default_schema';
  if (!safe.game_id) safe.game_id = safe.id;
  const preset = resolvePresetForGameId(safe.game_id || safe.id || fallbackId);

  if (!safe.display_name) {
    safe.display_name =
      safe.name || preset.display_name || String(safe.id).replace(/_/g, ' ').toUpperCase();
  }
  if (!safe.name) safe.name = safe.display_name;
  if (!safe.schema_version) safe.schema_version = preset.schema_version || 1;
  if (!Array.isArray(safe.executable_names)) {
    safe.executable_names = [...(preset.executable_names || [])];
  }
  delete safe.dlc_catalog;
  if (safe.exception_rules === undefined && preset.exception_rules !== undefined) {
    safe.exception_rules = [...preset.exception_rules];
  }
  if (safe.external_tools === undefined && preset.external_tools !== undefined) {
    safe.external_tools = preset.external_tools;
  }
  if (safe.wine_dll_overrides === undefined && preset.wine_dll_overrides !== undefined) {
    safe.wine_dll_overrides = preset.wine_dll_overrides;
  }
  if (safe.mod_unit_mode === undefined && preset.mod_unit_mode !== undefined) {
    safe.mod_unit_mode = preset.mod_unit_mode;
  }
  if (safe.mod_unit_markers === undefined && preset.mod_unit_markers !== undefined) {
    safe.mod_unit_markers = [...preset.mod_unit_markers];
  }
  if (safe.mod_metadata_extractor === undefined && preset.mod_metadata_extractor !== undefined) {
    safe.mod_metadata_extractor = preset.mod_metadata_extractor;
  }
  if (safe.artifact_groups === undefined && preset.artifact_groups !== undefined) {
    safe.artifact_groups = [...preset.artifact_groups];
  }
  if (safe.preview_extractors === undefined && preset.preview_extractors !== undefined) {
    safe.preview_extractors = [...preset.preview_extractors];
  }
  if (safe.creator_recipes === undefined && preset.creator_recipes !== undefined) {
    safe.creator_recipes = [...preset.creator_recipes];
  }
  if (safe.authoring_codecs === undefined && preset.authoring_codecs !== undefined) {
    safe.authoring_codecs = [...preset.authoring_codecs];
  }
  if (safe.table_struct_schemas === undefined && preset.table_struct_schemas !== undefined) {
    safe.table_struct_schemas = [...preset.table_struct_schemas];
  }
  if (safe.texture_audio_profiles === undefined && preset.texture_audio_profiles !== undefined) {
    safe.texture_audio_profiles = [...preset.texture_audio_profiles];
  }
  if (safe.mesh_rig_adapters === undefined && preset.mesh_rig_adapters !== undefined) {
    safe.mesh_rig_adapters = [...preset.mesh_rig_adapters];
  }
  if (safe.exception_correlation === undefined && preset.exception_correlation !== undefined) {
    safe.exception_correlation = { ...preset.exception_correlation };
  }
  if (safe.log_subdirs === undefined && preset.log_subdirs !== undefined) {
    safe.log_subdirs = [...preset.log_subdirs];
  }
  if (safe.anticheat_guard === undefined && preset.anticheat_guard !== undefined) {
    safe.anticheat_guard = preset.anticheat_guard ? { ...preset.anticheat_guard } : null;
  }
  if (safe.required_frameworks === undefined && preset.required_frameworks !== undefined) {
    safe.required_frameworks = Array.isArray(preset.required_frameworks)
      ? preset.required_frameworks.map((fw: any) => ({ ...fw }))
      : [];
  }
  if (!safe.paths) {
    safe.paths = { ...preset.paths };
  } else {
    safe.paths = {
      ...preset.paths,
      ...safe.paths,
      manifest_file:
        safe.paths.manifest_file !== undefined
          ? safe.paths.manifest_file
          : preset.paths.manifest_file,
    };
  }
  const fallbackArchiveContainers = Array.isArray(safe.extensions?.archive_containers)
    ? safe.extensions.archive_containers
    : Array.isArray(safe.archive_containers)
      ? safe.archive_containers
      : Array.isArray(preset.extensions?.archive_containers)
        ? preset.extensions.archive_containers
        : Array.isArray(preset.archive_containers)
          ? preset.archive_containers
          : [];
  if (!safe.extensions) {
    safe.extensions = {
      ...preset.extensions,
      archive_containers: [...fallbackArchiveContainers],
      labels: { ...(preset.extensions?.labels || {}) },
    };
  } else if (!safe.extensions.supported || safe.extensions.supported.length === 0) {
    safe.extensions = {
      ...preset.extensions,
      ...safe.extensions,
      archive_containers: [...fallbackArchiveContainers],
      supported: [...(preset.extensions?.supported || [])],
      labels: { ...(preset.extensions?.labels || {}), ...(safe.extensions.labels || {}) },
      parsers: safe.extensions.parsers ?? preset.extensions?.parsers,
    };
  } else if (!Array.isArray(safe.extensions.archive_containers)) {
    safe.extensions = {
      ...safe.extensions,
      archive_containers: [...fallbackArchiveContainers],
    };
  }
  if (!safe.constraints) {
    safe.constraints = { ...(preset.constraints || {}) };
  } else {
    safe.constraints = { ...(preset.constraints || {}), ...safe.constraints };
  }
  if (
    preset.constraints?.requires_storefront_launcher === true &&
    safe.constraints?.requires_storefront_launcher !== false &&
    Array.isArray(preset.executable_names) &&
    preset.executable_names.length > 0 &&
    Array.isArray(safe.executable_names)
  ) {
    const preferredLauncherExe = String(preset.executable_names[0] || '').trim();
    const existingIdx = safe.executable_names.findIndex(
      (e: any) => String(e || '').trim().toLowerCase() === preferredLauncherExe.toLowerCase()
    );
    if (preferredLauncherExe && existingIdx > 0) {
      safe.executable_names = [
        safe.executable_names[existingIdx],
        ...safe.executable_names.filter((_: any, idx: number) => idx !== existingIdx),
      ];
    }
  }
  if (!Array.isArray(safe.install_routes)) {
    safe.install_routes = [...(preset.install_routes || [])];
  } else if (Array.isArray(preset.install_routes) && preset.install_routes.length > 0) {
    safe.install_routes = safe.install_routes.map((sr: any) => {
      const pr = preset.install_routes.find(
        (p: any) => p?.id && sr?.id && String(p.id) === String(sr.id)
      );
      if (!pr) return sr;
      const mergedRoute = { ...sr };
      if (
        pr.flatten_parent_prefix_separator &&
        !mergedRoute.flatten_parent_prefix_separator
      ) {
        mergedRoute.flatten_parent_prefix_separator = pr.flatten_parent_prefix_separator;
      }
      if (
        Array.isArray(pr.flatten_parent_prefixes) &&
        !Array.isArray(mergedRoute.flatten_parent_prefixes)
      ) {
        mergedRoute.flatten_parent_prefixes = [...pr.flatten_parent_prefixes];
      }
      // Upgrade legacy `folder_match: "stream"` when preset widened route to unscoped `""`
      if (
        String(pr.folder_match || "").trim() === "" &&
        String(mergedRoute.folder_match || "").trim().toLowerCase() === "stream"
      ) {
        mergedRoute.folder_match = "";
      }
      if (Array.isArray(pr.extensions)) {
        const unionExts = [...(Array.isArray(mergedRoute.extensions) ? mergedRoute.extensions : [])];
        for (const ext of pr.extensions) {
          if (!unionExts.some((e: any) => String(e).toLowerCase() === String(ext).toLowerCase())) {
            unionExts.push(ext);
          }
        }
        mergedRoute.extensions = unionExts;
      }
      return mergedRoute;
    });
  }
  if (Array.isArray(preset.dlc_subdirs) && Array.isArray(safe.dlc_subdirs)) {
    const presetHasModsDlc = preset.dlc_subdirs.some((d: any) =>
      String(d || "").trim().toLowerCase().startsWith("mods/")
    );
    if (!presetHasModsDlc) {
      safe.dlc_subdirs = safe.dlc_subdirs.filter(
        (d: any) => !String(d || "").trim().toLowerCase().startsWith("mods/")
      );
    }
  }
  if (Array.isArray(preset.log_subdirs) && preset.log_subdirs.length > 0) {
    const curLogSubs = Array.isArray(safe.log_subdirs) ? [...safe.log_subdirs] : [];
    for (const sub of preset.log_subdirs) {
      if (!curLogSubs.some((s: any) => String(s).toLowerCase() === String(sub).toLowerCase())) {
        curLogSubs.push(sub);
      }
    }
    safe.log_subdirs = curLogSubs;
  }
  if (Array.isArray(preset.exception_logs) && preset.exception_logs.length > 0) {
    const curExLogs = Array.isArray(safe.exception_logs) ? [...safe.exception_logs] : [];
    for (const matcher of preset.exception_logs) {
      const key = JSON.stringify(matcher);
      if (!curExLogs.some((m: any) => JSON.stringify(m) === key)) {
        curExLogs.push({ ...matcher });
      }
    }
    safe.exception_logs = curExLogs;
  }
  if (Array.isArray(preset.exception_rules) && preset.exception_rules.length > 0) {
    const curRules = Array.isArray(safe.exception_rules) ? [...safe.exception_rules] : [];
    for (const rule of preset.exception_rules) {
      if (!curRules.some((r: any) => r?.id && String(r.id) === String(rule.id))) {
        curRules.push({ ...rule });
      }
    }
    safe.exception_rules = curRules;
  }
  if (Array.isArray(preset.conflict_analyzers)) {
    if (!Array.isArray(safe.conflict_analyzers) || safe.conflict_analyzers.length === 0) {
      safe.conflict_analyzers = preset.conflict_analyzers.map((a: any) => ({ ...a }));
    } else {
      safe.conflict_analyzers = safe.conflict_analyzers.map((sa: any) => {
        const matchPreset = preset.conflict_analyzers.find(
          (pa: any) =>
            (pa.id && sa.id && String(pa.id) === String(sa.id)) ||
            (pa.type && (sa.type || sa.analyzer_type) && String(pa.type) === String(sa.type || sa.analyzer_type))
        );
        if (
          matchPreset &&
          Array.isArray(matchPreset.ignored_key_prefixes) &&
          !Array.isArray(sa.ignored_key_prefixes)
        ) {
          return {
            ...sa,
            ignored_key_prefixes: [...matchPreset.ignored_key_prefixes],
          };
        }
        return sa;
      });
    }
  }
  if (!safe.lab_verification) {
    safe.lab_verification = {
      ...preset.lab_verification,
      world_load_signature: { ...(preset.lab_verification?.world_load_signature || {}) },
    };
  } else {
    safe.lab_verification = {
      ...preset.lab_verification,
      ...safe.lab_verification,
      world_load_signature: {
        ...(preset.lab_verification?.world_load_signature || {}),
        ...(safe.lab_verification?.world_load_signature || {}),
      },
    };
  }
  if (!safe.time_capsule) {
    safe.time_capsule = {
      world_state_targets: [...(preset.time_capsule?.world_state_targets || [])],
      engine_state_targets: [...(preset.time_capsule?.engine_state_targets || [])],
      save_airgap_targets: [...(preset.time_capsule?.save_airgap_targets || [])],
    };
  } else {
    if (!safe.time_capsule.save_airgap_targets) {
      safe.time_capsule.save_airgap_targets = [...(preset.time_capsule?.save_airgap_targets || [])];
    }
    const curEngineTargets = Array.isArray(safe.time_capsule.engine_state_targets)
      ? safe.time_capsule.engine_state_targets
      : [];
    const hasLegacyOversizedRootTargets =
      curEngineTargets.some((t: any) => String(t?.path || '').trim().toLowerCase() === 'mods') &&
      curEngineTargets.some((t: any) => String(t?.path || '').trim().toLowerCase() === 'update') &&
      Array.isArray(preset.time_capsule?.engine_state_targets) &&
      !preset.time_capsule.engine_state_targets.some(
        (t: any) => String(t?.path || '').trim().toLowerCase() === 'mods'
      );
    if (hasLegacyOversizedRootTargets) {
      safe.time_capsule.engine_state_targets = [
        ...preset.time_capsule.engine_state_targets,
      ];
    }
  }
  if (!safe.version_extraction && preset.version_extraction) {
    safe.version_extraction = { ...preset.version_extraction };
  } else if (safe.version_extraction && Array.isArray(preset.version_extraction?.fallback_paths)) {
    const launcherBoot =
      safe.constraints?.requires_storefront_launcher && Array.isArray(preset.executable_names)
        ? String(preset.executable_names[0] || '').trim().toLowerCase()
        : '';
    const mergedFallbacks = [
      ...(Array.isArray(safe.version_extraction.fallback_paths)
        ? safe.version_extraction.fallback_paths
        : []),
      ...preset.version_extraction.fallback_paths,
    ].filter((p: any, idx: number, arr: any[]) => {
      const clean = String(p || '').trim();
      if (!clean) return false;
      if (launcherBoot && clean.toLowerCase() === launcherBoot) return false;
      return arr.findIndex((x: any) => String(x || '').trim().toLowerCase() === clean.toLowerCase()) === idx;
    });
    if (mergedFallbacks.length > 0) {
      safe.version_extraction = {
        ...safe.version_extraction,
        fallback_paths: mergedFallbacks,
      };
    }
  }
  if (!safe.load_order) {
    safe.load_order = {
      ...preset.load_order,
      manifest_file:
        safe.paths?.manifest_file !== undefined
          ? safe.paths.manifest_file
          : preset.load_order?.manifest_file ?? "",
      priority_tiers: [...(preset.load_order?.priority_tiers || [])],
      manifest_targets: preset.load_order?.manifest_targets
        ? [...preset.load_order.manifest_targets]
        : undefined,
      external_rules_sources: preset.load_order?.external_rules_sources
        ? [...preset.load_order.external_rules_sources]
        : undefined,
    };
  } else {
    safe.load_order = {
      ...(preset.load_order || {}),
      ...safe.load_order,
      manifest_file:
        safe.load_order.manifest_file !== undefined
          ? safe.load_order.manifest_file
          : safe.paths?.manifest_file !== undefined
            ? safe.paths.manifest_file
            : preset.load_order?.manifest_file ?? "",
      priority_tiers: Array.isArray(safe.load_order.priority_tiers)
        ? safe.load_order.priority_tiers
        : [...(preset.load_order?.priority_tiers || [])],
      manifest_targets: Array.isArray(safe.load_order.manifest_targets)
        ? safe.load_order.manifest_targets
        : preset.load_order?.manifest_targets
          ? [...preset.load_order.manifest_targets]
          : undefined,
      external_rules_sources: Array.isArray(safe.load_order.external_rules_sources)
        ? safe.load_order.external_rules_sources
        : preset.load_order?.external_rules_sources
          ? [...preset.load_order.external_rules_sources]
          : undefined,
    };
  }
  if (!safe.deployment && preset.deployment) {
    safe.deployment = {
      ...preset.deployment,
      runtime_output_capture: preset.deployment.runtime_output_capture
        ? { ...preset.deployment.runtime_output_capture }
        : undefined,
      ini_mutations: Array.isArray(preset.deployment.ini_mutations)
        ? [...preset.deployment.ini_mutations]
        : undefined,
      post_deploy_hooks: Array.isArray(preset.deployment.post_deploy_hooks)
        ? [...preset.deployment.post_deploy_hooks]
        : undefined,
      profile_isolated_dirs: Array.isArray(preset.deployment.profile_isolated_dirs)
        ? [...preset.deployment.profile_isolated_dirs]
        : undefined,
      structured_merges: Array.isArray(preset.deployment.structured_merges)
        ? [...preset.deployment.structured_merges]
        : undefined,
    };
  } else if (safe.deployment && preset.deployment) {
    safe.deployment = {
      ...preset.deployment,
      ...safe.deployment,
      runtime_output_capture: safe.deployment.runtime_output_capture
        ? {
            ...(preset.deployment.runtime_output_capture || {}),
            ...safe.deployment.runtime_output_capture,
          }
        : preset.deployment.runtime_output_capture
          ? { ...preset.deployment.runtime_output_capture }
          : undefined,
      ini_mutations: Array.isArray(safe.deployment.ini_mutations)
        ? safe.deployment.ini_mutations
        : Array.isArray(preset.deployment.ini_mutations)
          ? [...preset.deployment.ini_mutations]
          : undefined,
      post_deploy_hooks: Array.isArray(safe.deployment.post_deploy_hooks)
        ? safe.deployment.post_deploy_hooks
        : Array.isArray(preset.deployment.post_deploy_hooks)
          ? [...preset.deployment.post_deploy_hooks]
          : undefined,
      profile_isolated_dirs: Array.isArray(safe.deployment.profile_isolated_dirs)
        ? safe.deployment.profile_isolated_dirs
        : Array.isArray(preset.deployment.profile_isolated_dirs)
          ? [...preset.deployment.profile_isolated_dirs]
          : undefined,
      structured_merges: Array.isArray(safe.deployment.structured_merges)
        ? safe.deployment.structured_merges
        : Array.isArray(preset.deployment.structured_merges)
          ? [...preset.deployment.structured_merges]
          : undefined,
    };
  }
  delete safe.mod_categories;
  delete safe.taxonomy;

  // Coerce numeric fields so Rust's GameSchema (u32 / u64 / i32) never rejects stringified numbers (e.g. "5")
  const toOptU32 = (v: any, fallback?: number): number | undefined => {
    if (v === null || v === undefined || v === "") return fallback;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : fallback;
  };
  safe.schema_version = toOptU32(safe.schema_version, 1) ?? 1;
  if (safe.min_scout_submissions !== undefined) {
    safe.min_scout_submissions = toOptU32(safe.min_scout_submissions, 5);
  }
  if (safe.constraints) {
    const rawExtDepths =
      safe.constraints.max_depth_by_extension &&
      typeof safe.constraints.max_depth_by_extension === "object"
        ? safe.constraints.max_depth_by_extension
        : undefined;
    const normalizedExtDepths = rawExtDepths
      ? Object.fromEntries(
          Object.entries(rawExtDepths)
            .map(([k, v]) => [String(k).trim(), toOptU32(v)])
            .filter(([k, v]) => Boolean(k) && v !== undefined)
        )
      : undefined;
    safe.constraints = {
      ...safe.constraints,
      max_folder_depth: toOptU32(
        safe.constraints.max_folder_depth,
        preset.constraints?.max_folder_depth ?? 5
      ),
      max_nested_archive_depth: toOptU32(
        safe.constraints.max_nested_archive_depth,
        preset.constraints?.max_nested_archive_depth
      ),
      max_depth_by_extension: normalizedExtDepths,
    };
  }
  if (safe.lab_verification) {
    const wls = safe.lab_verification.world_load_signature;
    safe.lab_verification = {
      ...safe.lab_verification,
      required_active_seconds: toOptU32(safe.lab_verification.required_active_seconds),
      max_idle_seconds: toOptU32(safe.lab_verification.max_idle_seconds),
      pause_key_vk_codes: Array.isArray(safe.lab_verification.pause_key_vk_codes)
        ? safe.lab_verification.pause_key_vk_codes
            .map((k: any) => toOptU32(k))
            .filter((k: any): k is number => k !== undefined)
        : undefined,
      resume_key_vk_codes: Array.isArray(safe.lab_verification.resume_key_vk_codes)
        ? safe.lab_verification.resume_key_vk_codes
            .map((k: any) => toOptU32(k))
            .filter((k: any): k is number => k !== undefined)
        : undefined,
      world_load_signature: wls
        ? {
            ...wls,
            stabilize_boot_seconds: toOptU32(wls.stabilize_boot_seconds),
            min_disk_read_mb: toOptU32(wls.min_disk_read_mb),
            min_ram_step_percent: toOptU32(wls.min_ram_step_percent),
            warm_cache_ram_step_percent: toOptU32(wls.warm_cache_ram_step_percent),
          }
        : undefined,
    };
  }
  if (safe.load_order && Array.isArray(safe.load_order.priority_tiers)) {
    safe.load_order = {
      ...safe.load_order,
      priority_tiers: safe.load_order.priority_tiers.map((tier: any) => ({
        ...tier,
        priority: Number.isFinite(Number(tier?.priority))
          ? Math.round(Number(tier.priority))
          : 500,
      })),
    };
  }

  return safe;
};

const loadActiveGameSchema = () => {
  let activeSchemaId = 'default';
  try {
    try {
      const globalConfigRaw = localStorage.getItem('sanctuary_config');
      if (globalConfigRaw) {
        const cfg = JSON.parse(globalConfigRaw);
        if (cfg.active_workspace_id && Array.isArray(cfg.workspaces)) {
          const activeKey = String(cfg.active_workspace_id).trim().toLowerCase();
          const ws = cfg.workspaces.find(
            (w: any) =>
              String(w?.id || '').trim().toLowerCase() === activeKey ||
              String(w?.schema_id || '').trim().toLowerCase() === activeKey
          );
          if (ws && ws.schema_id && !isPlaceholderWorkspaceKey(ws.schema_id)) {
            activeSchemaId = ws.schema_id;
          }
        }
      }
      if (activeSchemaId === 'default') {
        const lastWs =
          localStorage.getItem('sanctuary_last_active_workspace') ||
          localStorage.getItem('sanctuary_active_workspace');
        if (lastWs && lastWs !== 'default_workspace') {
          activeSchemaId = lastWs;
        }
      }
    } catch (e) {}

    const preferredChannel = getWorkspaceSchemaChannel(
      activeSchemaId,
      localStorage.getItem('sanctuary_last_active_workspace')
    );
    if (preferredChannel === 'beta') {
      const betaCached =
        localStorage.getItem(`sanctuary_master_schema_beta_${activeSchemaId}`) ||
        localStorage.getItem(`sanctuary_master_schema_beta_${String(activeSchemaId).toLowerCase()}`);
      if (betaCached) {
        return getSafeSchema(JSON.parse(betaCached), activeSchemaId);
      }
    }

    const cached =
      localStorage.getItem(`sanctuary_master_schema_${activeSchemaId}`) ||
      localStorage.getItem(`sanctuary_master_schema_${String(activeSchemaId).toLowerCase()}`);
    if (cached) {
      return getSafeSchema(JSON.parse(cached), activeSchemaId);
    }

    const bundled = getBundledSchema(activeSchemaId);
    if (bundled) {
      return getSafeSchema(bundled, activeSchemaId);
    }
  } catch (e) {}

  return getSafeSchema(getCachedOrBundledDefaultSchema(), activeSchemaId);
};

const loadIdeOpenFiles = (wsId: string) => {
  try {
    const cached = localStorage.getItem(`sanctuary_${wsId}_ide_open_files`);
    if (cached) return JSON.parse(cached);
  } catch (e) {}
  return [];
};

const loadIdeActiveFileIndex = (wsId: string) => {
  try {
    const cached = localStorage.getItem(`sanctuary_${wsId}_ide_active_file_index`);
    if (cached) return parseInt(cached);
  } catch (e) {}
  return -1;
};

const loadCwUnsavedEdits = (wsId: string) => {
  try {
    const cached = localStorage.getItem(`sanctuary_${wsId}_cw_unsaved_edits`);
    if (cached) return JSON.parse(cached);
  } catch (e) {}
  return {};
};

const loadCwSelectedFile = (wsId: string) => {
  try {
    const cached = localStorage.getItem(`sanctuary_${wsId}_cw_selected_file`);
    if (cached) return JSON.parse(cached);
  } catch (e) {}
  return null;
};

const loadCwActiveTab = (wsId: string) => {
  try {
    const cached = localStorage.getItem(`sanctuary_${wsId}_cw_active_tab`);
    if (cached) return cached as "visual" | "raw";
  } catch (e) {}
  return "visual" as "visual" | "raw";
};

const loadNetworkUpdates = (wsId: string) => {
  try {
    const cached = wsId ? localStorage.getItem(`sanctuary_${wsId}_network_updates`) : null;
    if (cached) return JSON.parse(cached);
  } catch (e) {}
  return { broken: [], obsolete: [], updated: [] };
};

const loadPlaySets = (wsId: string) => {
  try {
    const cached = localStorage.getItem(`sanctuary_${wsId}_playsets`);
    if (cached) {
      const parsed = JSON.parse(cached);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (e) {}
  return [];
};

const loadActiveConflictCount = (wsId: string) => {
  try {
    const cached = localStorage.getItem(`sanctuary_${wsId}_conflict_count`);
    if (cached) return JSON.parse(cached);
  } catch (e) {}
  return { total: 0, tier4: 0, tier3: 0 };
};

const loadActiveBrokenCounts = (wsId: string) => {
  try {
    const cached = localStorage.getItem(`sanctuary_${wsId}_broken_counts`);
    if (cached) return JSON.parse(cached);
  } catch (e) {}
  return { broken: 0, unstable: 0 };
};

const loadQuarantineList = (wsId: string) => {
  try {
    const cached = localStorage.getItem(`sanctuary_${wsId}_quarantine_list`);
    if (cached) {
      const parsed = JSON.parse(cached);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (e) {}
  return [];
};

const loadOwnedDLC = (wsId: string) => {
  try {
    const cached = localStorage.getItem(`sanctuary_${wsId}_owned_dlc`);
    if (cached) {
      const parsed = JSON.parse(cached);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (e) {}
  return [];
};

const loadMaskedDLC = (wsId: string) => {
  try {
    const cached = localStorage.getItem(`sanctuary_${wsId}_masked_dlc`);
    if (cached) {
      const parsed = JSON.parse(cached);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (e) {}
  return [];
};

const workspaceHasDatabaseConfig = (wsId: string): boolean => {
  if (!wsId) return false;
  try {
    const rawGames = localStorage.getItem('sanctuary_cached_game_dbs_v1');
    if (rawGames) {
      const parsed = JSON.parse(rawGames);
      if (Array.isArray(parsed)) {
        const norm = wsId.trim().toLowerCase();
        const match = parsed.find(
          (g: any) =>
            String(g?.id || '').trim().toLowerCase() === norm ||
            String(g?.schema_id || '').trim().toLowerCase() === norm ||
            String(g?.game_id || '').trim().toLowerCase() === norm
        );
        if (match) {
          const url = typeof match.supabase_url === 'string' ? match.supabase_url.trim() : '';
          const key = typeof match.supabase_anon_key === 'string' ? match.supabase_anon_key.trim() : '';
          return /^https?:\/\/[^/\s]+\.[^/\s]+/i.test(url) && key.length > 0;
        }
      }
    }
  } catch {}
  return false;
};

const loadSelectedVersion = (wsId: string) => {
  try {
    if (!wsId || (isPlaceholderWorkspaceKey(wsId) && !workspaceHasDatabaseConfig(wsId))) {
      if (wsId) localStorage.removeItem(`sanctuary_${wsId}_selected_version`);
      return '';
    }
    return localStorage.getItem(`sanctuary_${wsId}_selected_version`) || '';
  } catch (e) {}
  return '';
};

const trimNetworkUpdateItem = (m: any) => ({
  hash: m?.hash,
  name: m?.name,
  dbId: m?.dbId,
  displayName: m?.displayName,
  author: m?.author,
  version: m?.version,
  newVersion: m?.newVersion,
  newGameVersion: m?.newGameVersion,
  download_url: m?.download_url,
  url: m?.url,
  status: m?.status,
  is_edge_update: m?.is_edge_update,
  edge_changelog: m?.edge_changelog,
  image_url: m?.image_url,
});

const loadWayfinderDrafts = (wsId: string) => {
  try {
    const cached = localStorage.getItem(`sanctuary_${wsId}_wayfinder_drafts`);
    if (cached) return JSON.parse(cached);
  } catch (e) {}
  return {};
};

const loadMasonCommentDrafts = (wsId: string) => {
  try {
    const cached = localStorage.getItem(`sanctuary_${wsId}_mason_comment_drafts`);
    if (cached) return JSON.parse(cached);
  } catch (e) {}
  return {};
};

const loadMasonHubDrafts = (wsId: string) => {
  try {
    const cached = localStorage.getItem(`sanctuary_${wsId}_mason_hub_drafts`);
    if (cached) return JSON.parse(cached);
  } catch (e) {}
  return {};
};


const loadActiveSet = (wsId: string) => {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(`sanctuary_${wsId}_active_set`);
    }
  } catch {}
  return null;
};

const compactPlaySetsForLocalStorage = (sets: any[], stripLargeInlineMedia = false) => {
  if (!Array.isArray(sets)) return [];
  return sets.map((s: any) => {
    if (!s || typeof s !== 'object') return s;
    const next: Record<string, any> = { ...s };
    if (stripLargeInlineMedia) {
      for (const mediaKey of ['cover_url', 'banner_url', 'image_url', 'thumbnail']) {
        const val = next[mediaKey];
        if (typeof val === 'string' && val.startsWith('data:') && val.length > 32768) {
          delete next[mediaKey];
        }
      }
    }
    if (Array.isArray(next.mods)) {
      next.mods = next.mods.map((m: any) => {
        if (typeof m === 'string') return m;
        if (!m || typeof m !== 'object') return m;
        const compactMod: Record<string, any> = {};
        for (const k of ['name', 'path', 'enabled', 'folder', 'hash', 'id', 'dbId', 'displayName', 'version']) {
          if (m[k] !== undefined) compactMod[k] = m[k];
        }
        return Object.keys(compactMod).length > 0 ? compactMod : m;
      });
    }
    return next;
  });
};

const purgeBloatedLocalStorage = (aggressive = false) => {
  try {
    const builtinLexicons = new Set(['en-default', 'en-sanctuary', 'en-sims', 'Simlish']);
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (!k) continue;
      if (k === 'network_updates_debug') {
        localStorage.removeItem(k);
        continue;
      }
      if (k.endsWith('_lexicon_registry')) {
        try {
          const raw = localStorage.getItem(k);
          if (raw) {
            const parsed = JSON.parse(raw);
            for (const bId of builtinLexicons) delete parsed[bId];
            localStorage.removeItem(k);
            if (Object.keys(parsed).length > 0) {
              localStorage.setItem(k, JSON.stringify(parsed));
            }
          }
        } catch {
          localStorage.removeItem(k);
        }
        continue;
      }
      // On Desktop, full PlaySets live in Tauri AppData FS (`sanctuary_<ws>_playsets.json`),
      // so oversized localStorage duplicates starve critical keys like `sanctuary_cached_game_dbs_v1`.
      if (isDesktop() && /^sanctuary_.*_playsets$/.test(k)) {
        const raw = localStorage.getItem(k);
        if (raw && (aggressive || raw.length > 250_000)) {
          localStorage.removeItem(k);
          continue;
        }
      }
      // Never purge sanctuary_radar_cache_* or *_network_updates — those hold the user's persisted
      // frame-0 Conflict Radar and Updates/Broken alert memory! Evict replaceable cloud theme/lexicon caches instead.
      if (
        aggressive &&
        (k === 'sanctuary_cached_core_themes_v1' ||
          k === 'sanctuary_cached_spoke_themes_v1' ||
          k === 'sanctuary_cached_core_lexicons_v1' ||
          k === 'sanctuary_os_status_log_v1')
      ) {
        localStorage.removeItem(k);
      }
    }
  } catch {}
};

purgeBloatedLocalStorage(false);

const MAX_WAYFINDER_DRAFTS_IN_STORAGE = 3;
const MAX_WAYFINDER_SINGLE_DRAFT_CHARS = 300_000;
const MAX_WAYFINDER_DRAFTS_TOTAL_CHARS = 450_000;

const compactWayfinderDraftsForStorage = (
  drafts: Record<string, any>,
  maxDrafts = MAX_WAYFINDER_DRAFTS_IN_STORAGE
): Record<string, any> => {
  if (!drafts || typeof drafts !== 'object') return {};
  const entries = Object.entries(drafts)
    .filter(([, val]) => val && typeof val === 'object' && val.isDirty !== false)
    .map(([key, val]) => {
      // Strip duplicated parsed AST/builderSchema so storage only keeps canonical markdown/fields
      const { builderSchema: _omittedSchema, ...slim } = val as Record<string, any>;
      const ts =
        typeof slim.savedAt === 'string'
          ? Date.parse(slim.savedAt) || 0
          : typeof slim._savedAt === 'number'
            ? slim._savedAt
            : 0;
      return { key, slim, ts };
    })
    .sort((a, b) => b.ts - a.ts);

  const compacted: Record<string, any> = {};
  let totalChars = 2;
  let kept = 0;

  for (const item of entries) {
    if (kept >= maxDrafts) break;
    try {
      const serialized = JSON.stringify(item.slim);
      if (serialized.length > MAX_WAYFINDER_SINGLE_DRAFT_CHARS) continue;
      if (totalChars + serialized.length + item.key.length + 8 > MAX_WAYFINDER_DRAFTS_TOTAL_CHARS) {
        if (kept > 0) break;
        continue;
      }
      compacted[item.key] = item.slim;
      totalChars += serialized.length + item.key.length + 8;
      kept += 1;
    } catch {}
  }
  return compacted;
};

const safeLocalStorageSetItem = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    if (/^sanctuary_.*_wayfinder_drafts$/.test(key)) {
      try {
        const parsed = JSON.parse(value);
        const minimal = compactWayfinderDraftsForStorage(parsed, 1);
        localStorage.removeItem(key);
        localStorage.setItem(key, JSON.stringify(minimal));
        return;
      } catch {
        try {
          localStorage.removeItem(key);
        } catch {}
        return;
      }
    }
    purgeBloatedLocalStorage(true);
    try {
      localStorage.removeItem(key);
      localStorage.setItem(key, value);
    } catch (retryErr) {
      if (!isDesktop() && /^sanctuary_.*_playsets$/.test(key)) {
        try {
          const parsed = JSON.parse(value);
          localStorage.setItem(key, JSON.stringify(compactPlaySetsForLocalStorage(parsed, true)));
          return;
        } catch {}
      }
      console.warn(`Could not persist ${key} to localStorage (quota exceeded):`, retryErr);
    }
  }
};

const pendingStorageWrites = new Map<string, { timer: any; payload: any }>();

const debouncedLocalStorageSetJson = (key: string, payload: any, delayMs = 320) => {
  const prev = pendingStorageWrites.get(key);
  if (prev?.timer) clearTimeout(prev.timer);
  const timer = setTimeout(() => {
    pendingStorageWrites.delete(key);
    try {
      safeLocalStorageSetItem(key, JSON.stringify(payload));
    } catch {}
  }, delayMs);
  pendingStorageWrites.set(key, { timer, payload });
};

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => {
    for (const [key, entry] of pendingStorageWrites.entries()) {
      if (entry.timer) clearTimeout(entry.timer);
      try {
        safeLocalStorageSetItem(key, JSON.stringify(entry.payload));
      } catch {}
    }
    pendingStorageWrites.clear();
  });
}

const CACHED_GAME_DBS_KEY = 'sanctuary_cached_game_dbs_v1';
const STATUS_LOG_STORAGE_KEY = 'sanctuary_os_status_log_v1';

export interface StatusLogEntry {
  id: string;
  message: string;
  type: 'success' | 'error' | 'info' | 'warning' | 'loading';
  category?: 'vault' | 'blueprint' | 'nexus' | 'radar' | 'workbench' | 'lab' | 'security' | 'system';
  timestamp: number;
  repeatCount?: number;
  workspaceId?: string;
}

const inferStatusLogType = (
  message: string,
  explicitType?: 'success' | 'error' | 'info' | 'warning' | 'loading'
): StatusLogEntry['type'] => {
  if (explicitType && explicitType !== 'info') return explicitType;
  const lower = message.toLowerCase();
  if (
    lower.includes('error') ||
    lower.includes('fail') ||
    lower.includes('blocked') ||
    lower.includes('revoked') ||
    lower.includes('corrupt') ||
    lower.includes('denied') ||
    lower.includes('exception detected') ||
    lower.includes('fatal') ||
    message.includes('❌') ||
    lower.startsWith('error ') ||
    lower.startsWith('bug_report ')
  ) {
    return 'error';
  }
  if (
    lower.includes('warning') ||
    lower.includes('conflict') ||
    lower.includes('quarantine') ||
    lower.includes('lockdown') ||
    lower.includes('defcon') ||
    lower.includes('missing') ||
    lower.includes('unverified') ||
    lower.includes('casualt') ||
    message.includes('⚠️') ||
    lower.startsWith('warning ') ||
    lower.startsWith('priority_high ')
  ) {
    return 'warning';
  }
  if (
    lower.includes('success') ||
    lower.includes('done') ||
    lower.includes('complete') ||
    lower.includes('saved') ||
    lower.includes('applied') ||
    lower.includes('restored') ||
    lower.includes('installed') ||
    lower.includes('mounted') ||
    lower.includes('deployed') ||
    lower.includes('synced') ||
    lower.includes('cleared') ||
    lower.includes('verified') ||
    lower.includes('imported') ||
    lower.includes('exported') ||
    lower.includes('copied') ||
    message.includes('✅') ||
    lower.includes('icon_check_circle') ||
    lower.startsWith('check_circle ') ||
    lower.startsWith('done ') ||
    lower.startsWith('verified ')
  ) {
    return 'success';
  }
  return explicitType || 'info';
};

const inferStatusLogCategory = (
  message: string
): NonNullable<StatusLogEntry['category']> => {
  const lower = message.toLowerCase();
  if (
    lower.includes('preview') ||
    lower.includes('chameleon') ||
    lower.includes('theme') ||
    lower.includes('lexicon') ||
    lower.includes('nexus') ||
    lower.includes('market') ||
    lower.includes('collection')
  ) {
    return 'nexus';
  }
  if (
    lower.includes('blueprint') ||
    lower.includes('playset') ||
    lower.includes('play set') ||
    lower.includes('deploy') ||
    lower.includes('active set')
  ) {
    return 'blueprint';
  }
  if (
    lower.includes('homestead') ||
    lower.includes('testing lab') ||
    lower.includes('proving run') ||
    lower.includes('simulation') ||
    lower.includes('timed test') ||
    lower.includes('verification passed') ||
    lower.includes('save checkpoint') ||
    lower.includes('rehydrating live save') ||
    lower.includes('save archives restored') ||
    lower.includes('igniting engines') ||
    lower.includes('purging logs') ||
    lower.includes('staging simulation') ||
    lower.includes('exception detected')
  ) {
    return 'lab';
  }
  if (
    lower.includes('radar') ||
    lower.includes('conflict') ||
    lower.includes('scan') ||
    lower.includes('diagnostic')
  ) {
    return 'radar';
  }
  if (
    lower.includes('quarantine') ||
    lower.includes('shelter') ||
    lower.includes('backup') ||
    lower.includes('time capsule') ||
    lower.includes('defcon') ||
    lower.includes('lockdown') ||
    lower.includes('security')
  ) {
    return 'security';
  }
  if (
    lower.includes('cached changes') ||
    lower.includes('unsaved') ||
    lower.includes('workbench') ||
    lower.includes('.cfg') ||
    lower.includes('.ini') ||
    lower.includes('.json') ||
    lower.includes('.wayfinder') ||
    lower.includes('.masonhub') ||
    lower.includes('draft')
  ) {
    return 'workbench';
  }
  if (
    lower.includes('vault') ||
    lower.includes('artifact') ||
    lower.includes('mod ') ||
    lower.includes('mods') ||
    lower.includes('module') ||
    lower.includes('archive') ||
    lower.includes('install') ||
    lower.includes('library')
  ) {
    return 'vault';
  }
  return 'system';
};

const loadPersistedStatusLog = (): StatusLogEntry[] => {
  try {
    const raw = localStorage.getItem(STATUS_LOG_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item: any) => item && typeof item.message === 'string' && item.message.trim() !== '')
      .slice(0, 80)
      .map((item: any) => ({
        id: String(item.id || Math.random().toString(36).slice(2, 11)),
        message: String(item.message),
        type: inferStatusLogType(String(item.message), item.type),
        category: item.category || inferStatusLogCategory(String(item.message)),
        timestamp: Number(item.timestamp) || Date.now(),
        repeatCount: Number(item.repeatCount) > 1 ? Number(item.repeatCount) : 1,
        workspaceId: item.workspaceId ? String(item.workspaceId) : undefined,
      }));
  } catch {
    return [];
  }
};

const normalizeStatusLogDedupeKey = (message: string): string => {
  const lower = message.trim().toLowerCase();
  if (lower.startsWith('offline cache loaded')) {
    return lower.replace(/\d+/g, '#');
  }
  return lower.replace(/\b\d+\s+(artifacts?|modules?|mods?|items?)\s+in\s+your\s+vault\b/g, '# $1 in your vault');
};

const buildUpdatedStatusLog = (
  existingLog: StatusLogEntry[],
  cleanMessage: string,
  resolvedType: StatusLogEntry['type'],
  workspaceId?: string | null
): StatusLogEntry[] => {
  const now = Date.now();
  const normalized = cleanMessage.trim().toLowerCase();
  const dedupeKey = normalizeStatusLogDedupeKey(cleanMessage);
  if (
    normalized === '' ||
    normalized === 'standing by' ||
    normalized === 'standing by...' ||
    normalized === 'standby'
  ) {
    return existingLog;
  }

  if (
    existingLog.length > 0 &&
    normalizeStatusLogDedupeKey(existingLog[0].message) === dedupeKey &&
    now - existingLog[0].timestamp < 450
  ) {
    return existingLog;
  }

  const category = inferStatusLogCategory(cleanMessage);
  const searchPool = dedupeKey.startsWith('offline cache loaded')
    ? existingLog
    : existingLog.slice(0, 15);
  const recentMatchIndex = searchPool.findIndex(
    (entry) => normalizeStatusLogDedupeKey(entry.message) === dedupeKey
  );

  let nextLog: StatusLogEntry[];
  if (recentMatchIndex !== -1) {
    const matched = existingLog[recentMatchIndex];
    const updatedEntry: StatusLogEntry = {
      ...matched,
      message: cleanMessage,
      type: resolvedType,
      category,
      timestamp: now,
      repeatCount: (matched.repeatCount || 1) + 1,
      workspaceId: workspaceId || matched.workspaceId,
    };
    nextLog = [
      updatedEntry,
      ...existingLog.filter((_, idx) => idx !== recentMatchIndex),
    ].slice(0, 80);
  } else {
    const newEntry: StatusLogEntry = {
      id: Math.random().toString(36).slice(2, 11),
      message: cleanMessage,
      type: resolvedType,
      category,
      timestamp: now,
      repeatCount: 1,
      workspaceId: workspaceId || undefined,
    };
    nextLog = [newEntry, ...existingLog].slice(0, 80);
  }

  debouncedLocalStorageSetJson(STATUS_LOG_STORAGE_KEY, nextLog, 250);
  return nextLog;
};

const loadCachedGameDatabases = (isKeeperOverride?: boolean): any[] => {
  try {
    const raw = localStorage.getItem(CACHED_GAME_DBS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((g: any) => isGameVisibleToClient(g, Boolean(isKeeperOverride)));
  } catch {
    return [];
  }
};

const mergeGamesWithLocalWorkspaces = (games: any[], localWorkspaces: any[] = []): any[] => {
  const { healedWorkspaces } = healAndMatchLocalWorkspaces(games, localWorkspaces);
  const hubMerged = games.map((g: any) => {
    const existing = findMatchingWorkspaceEntry(g, healedWorkspaces);
    const derivedId = existing ? existing.id : (g.schema_id || g.id);
    const finalId = isPlaceholderWorkspaceKey(derivedId) ? (g.schema_id || g.id) : derivedId;
    return {
      id: finalId,
      game_id: g.game_id || g.id,
      name:
        existing &&
        existing.name &&
        existing.name !== 'Default Game' &&
        !isPlaceholderWorkspaceKey(existing.name)
          ? existing.name
          : g.name,
      schema_id: g.schema_id,
      supabase_url: g.supabase_url,
      supabase_anon_key: g.supabase_anon_key,
      is_keepers_only: Boolean(g.is_keepers_only),
      launch_stage: resolveEffectiveLaunchStage(g),
      live_path: existing?.live_path ?? g.live_path,
      mods_path: existing?.mods_path ?? g.mods_path,
      vault_path: existing?.vault_path ?? g.vault_path,
      master_vault_path: existing?.master_vault_path ?? g.master_vault_path,
      docs_path: existing?.docs_path ?? existing?.user_data_path ?? g.docs_path ?? g.user_data_path,
      user_data_path: existing?.user_data_path ?? existing?.docs_path ?? g.user_data_path ?? g.docs_path,
    };
  });

  const externalMerged = listExternalWorkspaces().map((ext) => {
    const existingExt = (localWorkspaces || []).find(
      (lw: any) => String(lw?.id || '').trim().toLowerCase() === ext.id.toLowerCase()
    );
    return {
      id: ext.id,
      game_id: ext.id,
      name: existingExt?.name && !isPlaceholderWorkspaceKey(existingExt.name) ? existingExt.name : ext.name,
      schema_id: ext.schema_id,
      icon: ext.icon,
      supabase_url: ext.supabase_url,
      supabase_anon_key: ext.supabase_anon_key,
      uplink_bundle: ext.uplink_bundle,
      is_external_spoke: true,
      provenance: 'external_standalone',
      founder_identifier: ext.founder_identifier,
      enforce_user_only: Boolean(ext.enforce_user_only),
      onboarding_preview_ticket_id: ext.onboarding_preview_ticket_id,
      onboarding_preview_game_title: ext.onboarding_preview_game_title,
      previous_workspace_id: ext.previous_workspace_id,
      is_keepers_only: false,
      launch_stage: 'live',
      live_path: existingExt?.live_path,
      mods_path: existingExt?.mods_path,
      vault_path: existingExt?.vault_path,
      master_vault_path: existingExt?.master_vault_path,
      docs_path: existingExt?.docs_path ?? existingExt?.user_data_path,
      user_data_path: existingExt?.user_data_path ?? existingExt?.docs_path,
    };
  });

  const sandboxMerged = listLocalSandboxWorkspaces().map((sb) => {
    const existingSb = (localWorkspaces || []).find(
      (lw: any) => String(lw?.id || '').trim().toLowerCase() === sb.id.toLowerCase()
    );
    return {
      id: sb.id,
      game_id: sb.schema_id,
      name:
        existingSb?.name && !isPlaceholderWorkspaceKey(existingSb.name)
          ? existingSb.name
          : sb.name,
      schema_id: sb.schema_id,
      preset_id: sb.preset_id,
      icon: sb.icon,
      supabase_url: '',
      supabase_anon_key: '',
      is_local_sandbox: true,
      has_custom_schema: Boolean(sb.has_custom_schema),
      is_keepers_only: false,
      launch_stage: 'live',
      live_path: existingSb?.live_path,
      mods_path: existingSb?.mods_path,
      vault_path: existingSb?.vault_path,
      master_vault_path: existingSb?.master_vault_path,
      docs_path: existingSb?.docs_path ?? existingSb?.user_data_path,
      user_data_path: existingSb?.user_data_path ?? existingSb?.docs_path,
    };
  });

  return [...hubMerged, ...externalMerged, ...sandboxMerged];
};

interface GlobalState {
  view: string;
  setView: (view: string) => void;
  status: string;
  setStatus: (status: string) => void;
  isAlertsOpen: boolean;
  setIsAlertsOpen: (isOpen: boolean) => void;
  statusLog: StatusLogEntry[];
  pushStatus: (message: string, type?: 'success' | 'error' | 'info' | 'warning' | 'loading') => void;
  removeStatusLogEntry: (id: string) => void;
  pruneRoutineStatusLog: () => void;
  clearStatusLog: () => void;
  userRole: string;
  setUserRole: (role: string) => void;
  userRoleScopes: string[] | null;
  setUserRoleScopes: (scopes: string[] | null) => void;
  osRole: string;
  setOsRole: (role: string) => void;
  session: any | null;
  setSession: (session: any | null) => void;
  isConfigured: boolean;
  setIsConfigured: (isConfigured: boolean) => void;
  pendingWorkspaceSetupId: string | null;
  setPendingWorkspaceSetupId: (id: string | null) => void;
  livePath: string;
  setLivePath: (livePath: string) => void;
  modsPath: string;
  setModsPath: (modsPath: string) => void;
  vaultPath: string;
  setVaultPath: (vaultPath: string) => void;
  docsPath: string;
  setDocsPath: (docsPath: string) => void;
  isGlobalConfigLoaded: boolean;
  setIsGlobalConfigLoaded: (loaded: boolean) => void;
  workspaces: any[];
  setWorkspaces: (workspaces: any[]) => void;
  activeWorkspaceId: string | null;
  exceptionRules?: any[];
  setActiveWorkspaceId: (id: string | null) => void;
  modList: any[];
  setModList: (modList: any[] | ((prev: any[]) => any[])) => void;
  playSets: any[];
  setPlaySets: (playSets: any[] | ((prev: any[]) => any[])) => void;
  playsetsLoaded: boolean;
  setPlaysetsLoaded: (loaded: boolean) => void;
  activeSetName: string | null;
  setActiveSetName: (activeSetName: string | null) => void;
  ignoredGlobal: string[];
  setIgnoredGlobal: (ignored: string[] | ((prev: string[]) => string[])) => void;
  activePlaySetIndex: number;
  setActivePlaySetIndex: (index: number) => void;
  quarantineList: string[];
  setQuarantineList: (list: string[]) => void;
  shelterContents: string[];
  setShelterContents: (list: string[]) => void;
  shelterActive: boolean;
  setShelterActive: (active: boolean) => void;
  backupList: any[];
  setBackupList: (list: any[]) => void;
  anarchyRules: AnarchyRules;
  setAnarchyRules: (rules: AnarchyRules | ((prev: AnarchyRules) => AnarchyRules)) => void;
  tier2Hashes: string[];
  setTier2Hashes: (hashes: string[]) => void;
  ownedDLC: string[];
  setOwnedDLC: (dlcs: string[]) => void;
  maskedDLC: string[];
  setMaskedDLC: (dlcs: string[]) => void;
  selectedVersion: string;
  selectedVersionSource: "disk" | "cached" | "cloud" | "manual" | "none";
  setSelectedVersion: (version: string) => void;
  detectGameVersion: () => Promise<void>;
  networkUpdates: { broken: any[], obsolete: any[], updated: any[] };
  setNetworkUpdates: (updates: any) => void;
  activeConflictCount: { total: number, tier4: number, tier3: number };
  setActiveConflictCount: (counts: { total: number, tier4: number, tier3: number }) => void;
  activeBrokenCounts: { broken: number, unstable: number };
  setActiveBrokenCounts: (counts: { broken: number, unstable: number }) => void;
  scanProgress: { current: number, total: number, message: string };
  setScanProgress: (progress: any) => void;
  defconLevel: number;
  setDefconLevel: (level: number) => void;
  isPatchDetected: boolean;
  setIsPatchDetected: (detected: boolean) => void;
  backupProgress: any;
  setBackupProgress: (progress: any) => void;
  hideIneligible: boolean;
  setHideIneligible: (hide: boolean) => void;
  marketTab: string;
  setMarketTab: (tab: string) => void;
  nexusUpdatesCount: number;
  setNexusUpdatesCount: (count: number) => void;
  nexusAvailableUpdates: any[];
  setNexusAvailableUpdates: (updates: any[]) => void;
  nexusUpdateTabs: string[];
  setNexusUpdateTabs: (tabs: string[]) => void;
  showImages: boolean;
  setShowImages: (show: boolean) => void;
  showCommLinkImages: boolean;
  setShowCommLinkImages: (show: boolean) => void;
  patchFireDrillEnabled: boolean;
  setPatchFireDrillEnabled: (enabled: boolean) => void;
  dateFormat: SanctuaryDateFormat;
  setDateFormat: (fmt: SanctuaryDateFormat) => void;
  cardSize: SanctuaryCardSize;
  setCardSize: (size: SanctuaryCardSize) => void;
  localOnly: boolean;
  setLocalOnly: (val: boolean) => void;
  marketSearchQuery: string;
  setMarketSearchQuery: (query: string) => void;
  ideOpenFiles: {name: string, path: string, content: string, originalContent: string}[];
  setIdeOpenFiles: (files: {name: string, path: string, content: string, originalContent: string}[] | ((prev: any[]) => any[])) => void;
  ideActiveFileIndex: number;
  setIdeActiveFileIndex: (index: number) => void;
  cloudIdeOpenFiles: {name: string, path: string, content: string, originalContent: string}[];
  setCloudIdeOpenFiles: (files: {name: string, path: string, content: string, originalContent: string}[] | ((prev: any[]) => any[])) => void;
  cloudIdeActiveFileIndex: number;
  setCloudIdeActiveFileIndex: (index: number) => void;
  cwUnsavedEdits: Record<string, string>;
  setCwUnsavedEdits: (edits: Record<string, string> | ((prev: Record<string, string>) => Record<string, string>)) => void;
  cwSelectedFile: {name: string, path: string, isTemplate?: boolean} | null;
  setCwSelectedFile: (file: {name: string, path: string, isTemplate?: boolean} | null) => void;
  cwActiveTab: "visual" | "raw" | "dual";
  setCwActiveTab: (tab: "visual" | "raw" | "dual") => void;
  masonActiveTab: string;
  setMasonActiveTab: (tab: string) => void;
  communityDefaultsRefreshTrigger: number;
  incrementCommunityDefaultsRefreshTrigger: () => void;
  wayfinderDrafts: Record<string, any>;
  setWayfinderDrafts: (drafts: Record<string, any> | ((prev: Record<string, any>) => Record<string, any>)) => void;
  masonCommentDrafts: Record<string, any>;
  setMasonCommentDrafts: (drafts: Record<string, any> | ((prev: Record<string, any>) => Record<string, any>)) => void;
  masonHubDrafts: Record<string, any>;
  setMasonHubDrafts: (drafts: Record<string, any> | ((prev: Record<string, any>) => Record<string, any>)) => void;
  cwMainTab: "COMMAND" | "CONFIGS" | "TEMPLATES";
  setCwMainTab: (tab: "COMMAND" | "CONFIGS" | "TEMPLATES") => void;
  architectActiveTab: string;
  setArchitectActiveTab: (tab: string) => void;
  oversightActiveTab: string;
  setOversightActiveTab: (tab: string) => void;
  wayfinderActiveTab: string;
  setWayfinderActiveTab: (tab: string) => void;
  keepersActiveTab: string;
  setKeepersActiveTab: (tab: string) => void;
  activeGameSchema: any;
  setActiveGameSchema: (schema: any) => void;
  schemaChannelMeta: SchemaChannelMeta;
  setSchemaChannelMeta: (meta: SchemaChannelMeta) => void;
  modCategories: ModCategoryDescriptor[];
  setModCategories: (categories: ModCategoryDescriptor[]) => void;
  hydrateWorkspaceState: (wsId: string) => void;
  isMobileMenuOpen: boolean;
  setIsMobileMenuOpen: (isOpen: boolean) => void;
  isGameDatabasesSynced: boolean;
}

const initialBootWorkspaceId = (() => {
  try {
    return (
      localStorage.getItem("sanctuary_last_active_workspace") ||
      localStorage.getItem("sanctuary_active_workspace") ||
      ""
    );
  } catch {
    return "";
  }
})();

export const useStore = create<GlobalState>((set) => ({
  activeGameSchema: loadActiveGameSchema(),
  setActiveGameSchema: (activeGameSchema) =>
    set({
      activeGameSchema: activeGameSchema
        ? getSafeSchema(
            activeGameSchema,
            activeGameSchema.id || activeGameSchema.game_id || "default_schema"
          )
        : activeGameSchema,
    }),
  schemaChannelMeta: {
    ...DEFAULT_SCHEMA_CHANNEL_META,
    preferredChannel: getWorkspaceSchemaChannel(initialBootWorkspaceId),
  },
  setSchemaChannelMeta: (schemaChannelMeta) => set({ schemaChannelMeta }),
  modCategories: (() => {
    const bootSchema = loadActiveGameSchema();
    return loadCachedModCategories(bootSchema?.game_id || bootSchema?.id || "default");
  })(),
  setModCategories: (modCategories) => set({ modCategories }),
  isMobileMenuOpen: false,
  setIsMobileMenuOpen: (isMobileMenuOpen) => set({ isMobileMenuOpen }),
  isGameDatabasesSynced: false,
  hydrateWorkspaceState: (wsId) => {
    const cachedSets = loadPlaySets(wsId);
    const savedActiveSetName = loadActiveSet(wsId);
    const curSchema = useStore.getState().activeGameSchema;
    const cachedTax = loadCachedModCategories(curSchema?.game_id || curSchema?.id || wsId);
    let resolvedSetIdx = 0;
    let resolvedSetName = savedActiveSetName;
    if (savedActiveSetName && cachedSets.length > 0) {
      const idx = cachedSets.findIndex((s: any) => s.name === savedActiveSetName);
      if (idx !== -1) resolvedSetIdx = idx;
    } else if (cachedSets.length > 0) {
      resolvedSetName = cachedSets[0].name;
      resolvedSetIdx = 0;
    }
    set({
      ideOpenFiles: loadIdeOpenFiles(wsId),
      ideActiveFileIndex: loadIdeActiveFileIndex(wsId),
      cwUnsavedEdits: loadCwUnsavedEdits(wsId),
      cwSelectedFile: loadCwSelectedFile(wsId),
      cwActiveTab: loadCwActiveTab(wsId),
      networkUpdates: loadNetworkUpdates(wsId),
      wayfinderDrafts: loadWayfinderDrafts(wsId),
      masonCommentDrafts: loadMasonCommentDrafts(wsId),
      masonHubDrafts: loadMasonHubDrafts(wsId),
      playSets: cachedSets,
      modCategories: cachedTax,
      playsetsLoaded: cachedSets.length > 0,
      activeSetName: resolvedSetName,
      activePlaySetIndex: resolvedSetIdx,
      modList: [],
      quarantineList: loadQuarantineList(wsId),
      shelterContents: [],
      backupList: [],
      ownedDLC: loadOwnedDLC(wsId),
      maskedDLC: loadMaskedDLC(wsId),
      selectedVersion: loadSelectedVersion(wsId),
      selectedVersionSource: loadSelectedVersion(wsId) ? "cached" : "none",
      activeConflictCount: loadActiveConflictCount(wsId),
      activeBrokenCounts: loadActiveBrokenCounts(wsId),
      scanProgress: { current: 0, total: 0, message: '' },
      defconLevel: 5,
      isPatchDetected: false,
      backupProgress: null,
      nexusUpdatesCount: 0,
      nexusAvailableUpdates: [],
      nexusUpdateTabs: [],
      marketSearchQuery: '',
      status: translateStoreStatus('status_standing_by', 'Standing By'),
      cloudIdeOpenFiles: [],
      cloudIdeActiveFileIndex: -1,
      schemaChannelMeta: {
        ...DEFAULT_SCHEMA_CHANNEL_META,
        preferredChannel: getWorkspaceSchemaChannel(wsId),
      },
    });
  },
  view: isDesktop() ? 'dashboard' : 'dashboard',
  setView: (view) => set({ view }),
  isAlertsOpen: false,
  setIsAlertsOpen: (isOpen) => set({ isAlertsOpen: isOpen }),
  status: translateStoreStatus('status_standing_by', 'Standing By'),
  setStatus: (rawStatus) => set((state) => {
    if (typeof window !== 'undefined' && (window as any)._statusTimeout) {
      clearTimeout((window as any)._statusTimeout);
    }

    const cleanRaw = coerceStatusText(rawStatus);
    if (!cleanRaw || cleanRaw.trim() === '') {
      return { status: cleanRaw || translateStoreStatus('status_standing_by', 'Standing By') };
    }
    const status = scrubLogUserData(cleanRaw);
    const type = inferStatusLogType(status, 'info');

    const durationMs = type === 'error' ? 4500 : 2500;
    if (typeof window !== 'undefined') {
      (window as any)._statusTimeout = setTimeout(() => {
        useStore.setState({ status: translateStoreStatus('status_standing_by', 'Standing By') });
      }, durationMs);
    }

    const nextLog = buildUpdatedStatusLog(
      state.statusLog,
      status,
      type,
      state.activeWorkspaceId
    );

    return { status, statusLog: nextLog };
  }),
  architectActiveTab: "command_center",
  setArchitectActiveTab: (tab) => set({ architectActiveTab: tab }),
  oversightActiveTab: "command_center",
  setOversightActiveTab: (tab) => set({ oversightActiveTab: tab }),
  wayfinderActiveTab: "command_center",
  setWayfinderActiveTab: (tab) => set({ wayfinderActiveTab: tab }),
  keepersActiveTab: "command_center",
  setKeepersActiveTab: (tab) => set({ keepersActiveTab: tab }),
  cwMainTab: "COMMAND",
  setCwMainTab: (tab) => set({ cwMainTab: tab }),
  statusLog: loadPersistedStatusLog(),
  pushStatus: (rawMessage, type = 'info') => set((state) => {
    if (typeof window !== 'undefined' && (window as any)._statusTimeout) {
      clearTimeout((window as any)._statusTimeout);
    }

    const cleanRaw = coerceStatusText(rawMessage);
    if (!cleanRaw || cleanRaw.trim() === '') {
      return { status: cleanRaw || translateStoreStatus('status_standing_by', 'Standing By') };
    }
    const message = scrubLogUserData(cleanRaw);
    const finalType = inferStatusLogType(message, type);

    const durationMs = finalType === 'error' ? 4500 : 2500;
    if (typeof window !== 'undefined') {
      (window as any)._statusTimeout = setTimeout(() => {
        useStore.setState({ status: translateStoreStatus('status_standing_by', 'Standing By') });
      }, durationMs);
    }

    const nextLog = buildUpdatedStatusLog(
      state.statusLog,
      message,
      finalType,
      state.activeWorkspaceId
    );

    return { status: message, statusLog: nextLog };
  }),
  removeStatusLogEntry: (id) => set((state) => {
    const nextLog = state.statusLog.filter((entry) => entry.id !== id);
    debouncedLocalStorageSetJson(STATUS_LOG_STORAGE_KEY, nextLog, 150);
    return { statusLog: nextLog };
  }),
  pruneRoutineStatusLog: () => set((state) => {
    const nextLog = state.statusLog.filter(
      (entry) =>
        entry.type === 'error' ||
        entry.type === 'warning' ||
        entry.category === 'security'
    );
    debouncedLocalStorageSetJson(STATUS_LOG_STORAGE_KEY, nextLog, 150);
    return { statusLog: nextLog };
  }),
  clearStatusLog: () => {
    try {
      localStorage.removeItem(STATUS_LOG_STORAGE_KEY);
    } catch {}
    set({ statusLog: [] });
  },
  userRole: 'citizen',
  setUserRole: (userRole) => {
    const prev = useStore.getState().userRole;
    set({ userRole });
    if (prev !== userRole && hasActiveGameDatabase()) {
      const st = useStore.getState();
      const activeWs = (st.workspaces || []).find(
        (w: any) => String(w?.id || '').toLowerCase() === String(st.activeWorkspaceId || '').toLowerCase()
      );
      const targetSchema = activeWs?.schema_id || st.activeGameSchema?.id || st.activeWorkspaceId;
      if (targetSchema) {
        setTimeout(() => {
          syncMasterSchemas(targetSchema).catch(() => {});
        }, 0);
      }
    }
  },
  userRoleScopes: null,
  setUserRoleScopes: (userRoleScopes) => set({ userRoleScopes }),
  osRole: 'citizen',
  setOsRole: (osRole) => {
    const prevRole = useStore.getState().osRole;
    set({ osRole });
    if (prevRole !== osRole && (prevRole === 'keeper' || osRole === 'keeper')) {
      setTimeout(() => {
        syncGameDatabases().catch(() => {});
      }, 0);
    }
  },
  session: null,
  setSession: (session) => set({ session }),
  isConfigured: false,
  setIsConfigured: (isConfigured) => set({ isConfigured }),
  pendingWorkspaceSetupId: (() => {
    if (!isDesktop()) return null;
    try {
      const raw = localStorage.getItem('sanctuary_pending_workspace_setup');
      return raw && !isPlaceholderWorkspaceKey(raw) ? raw : null;
    } catch {
      return null;
    }
  })(),
  setPendingWorkspaceSetupId: (id) => {
    const clean = id && !isPlaceholderWorkspaceKey(id) ? id.trim() : null;
    try {
      if (clean) {
        localStorage.setItem('sanctuary_pending_workspace_setup', clean);
      } else {
        localStorage.removeItem('sanctuary_pending_workspace_setup');
      }
    } catch {}
    set({ pendingWorkspaceSetupId: clean });
  },
  livePath: '',
  setLivePath: (livePath) => set({ livePath }),
  modsPath: "",
  setModsPath: (modsPath) => set({ modsPath }),
  vaultPath: "",
  setVaultPath: (vaultPath) => set({ vaultPath }),
  docsPath: "",
  setDocsPath: (docsPath) => set({ docsPath }),
  isGlobalConfigLoaded: false,
  setIsGlobalConfigLoaded: (loaded) => set({ isGlobalConfigLoaded: loaded }),
  workspaces: loadCachedGameDatabases(),
  setWorkspaces: (ws) => set({ workspaces: ws }),
  activeWorkspaceId: null,
  setActiveWorkspaceId: (activeWorkspaceId) => set({ activeWorkspaceId }),
  modList: [],
  setModList: (modList) => set((state) => ({ modList: typeof modList === 'function' ? modList(state.modList) : modList })),
  playSets: loadPlaySets(initialBootWorkspaceId),
  setPlaySets: (playSets) => set((state) => {
    const nextSets = typeof playSets === 'function' ? playSets(state.playSets) : playSets;
    const wsId = state.activeWorkspaceId || initialBootWorkspaceId;
    if (wsId && Array.isArray(nextSets) && !isDesktop()) {
      debouncedLocalStorageSetJson(
        `sanctuary_${wsId}_playsets`,
        compactPlaySetsForLocalStorage(nextSets, false),
        250
      );
    }
    return { playSets: nextSets };
  }),
  playsetsLoaded: !isDesktop() && loadPlaySets(initialBootWorkspaceId).length > 0,
  setPlaysetsLoaded: (loaded) => set({ playsetsLoaded: loaded }),
  activeSetName: loadActiveSet(initialBootWorkspaceId),
  setActiveSetName: (activeSetName) => set((state) => {
    const wsId = state.activeWorkspaceId || initialBootWorkspaceId;
    if (wsId && activeSetName) {
      safeLocalStorageSetItem(`sanctuary_${wsId}_active_set`, activeSetName);
    }
    return { activeSetName };
  }),
  ignoredGlobal: (() => {
    try {
      const stored = localStorage.getItem('sanctuary_ignored_conflicts');
      const parsed = stored ? JSON.parse(stored) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch(e) { return []; }
  })(),
  setIgnoredGlobal: (ignored) => set((state) => ({ ignoredGlobal: typeof ignored === 'function' ? ignored(state.ignoredGlobal) : ignored })),
  activePlaySetIndex: 0,
  setActivePlaySetIndex: (activePlaySetIndex) => set({ activePlaySetIndex }),
  quarantineList: loadQuarantineList(initialBootWorkspaceId),
  setQuarantineList: (quarantineList) => set((state) => {
    const wsId = state.activeWorkspaceId || initialBootWorkspaceId;
    if (wsId && Array.isArray(quarantineList)) {
      safeLocalStorageSetItem(`sanctuary_${wsId}_quarantine_list`, JSON.stringify(quarantineList));
    }
    return { quarantineList };
  }),
  shelterContents: [],
  setShelterContents: (shelterContents) => set({ shelterContents }),
  shelterActive: false,
  setShelterActive: (shelterActive) => set({ shelterActive }),
  backupList: [],
  setBackupList: (backupList) => set({ backupList }),
  anarchyRules: loadPersistedAnarchyRules(),
  setAnarchyRules: (rulesInput) => set((state) => {
    const rawNext =
      typeof rulesInput === 'function' ? rulesInput(state.anarchyRules) : rulesInput;
    const normalized = normalizeAnarchyRules({ ...state.anarchyRules, ...(rawNext || {}) });
    safeLocalStorageSetItem('sanctuary_anarchy', JSON.stringify(normalized));
    return { anarchyRules: normalized };
  }),
  tier2Hashes: loadPersistedTier2Hashes(),
  setTier2Hashes: (hashes) => {
    const clean = Array.isArray(hashes)
      ? Array.from(new Set(hashes.map((h) => String(h || '').trim()).filter(Boolean)))
      : [];
    safeLocalStorageSetItem('sanctuary_restricted_tier2_hashes', JSON.stringify(clean));
    set({ tier2Hashes: clean });
  },
  ownedDLC: loadOwnedDLC(initialBootWorkspaceId),
  setOwnedDLC: (ownedDLC) => set((state) => {
    const wsId = state.activeWorkspaceId || initialBootWorkspaceId;
    if (wsId && Array.isArray(ownedDLC)) {
      safeLocalStorageSetItem(`sanctuary_${wsId}_owned_dlc`, JSON.stringify(ownedDLC));
    }
    return { ownedDLC };
  }),
  maskedDLC: loadMaskedDLC(initialBootWorkspaceId),
  setMaskedDLC: (maskedDLC) => set((state) => {
    const wsId = state.activeWorkspaceId || initialBootWorkspaceId;
    if (wsId && Array.isArray(maskedDLC)) {
      safeLocalStorageSetItem(`sanctuary_${wsId}_masked_dlc`, JSON.stringify(maskedDLC));
    }
    return { maskedDLC };
  }),
  selectedVersion: loadSelectedVersion(initialBootWorkspaceId),
  selectedVersionSource: loadSelectedVersion(initialBootWorkspaceId) ? "cached" : "none",
  setSelectedVersion: (selectedVersion) => set((state) => {
    const wsId = state.activeWorkspaceId || initialBootWorkspaceId;
    if (wsId) {
      if (selectedVersion && (workspaceHasDatabaseConfig(wsId) || !isPlaceholderWorkspaceKey(wsId))) {
        safeLocalStorageSetItem(`sanctuary_${wsId}_selected_version`, selectedVersion);
      } else if (!selectedVersion) {
        try {
          localStorage.removeItem(`sanctuary_${wsId}_selected_version`);
        } catch {}
      }
    }
    return {
      selectedVersion,
      selectedVersionSource: selectedVersion ? "manual" : "none",
    };
  }),
  detectGameVersion: async () => {
    const cleanDetectedVer = (raw: string) =>
      String(raw || "")
        .trim()
        .replace(/^v(?=\d)/i, "")
        .replace(/[^0-9A-Za-z.+-]/g, "");

    const currentWsId = useStore.getState().activeWorkspaceId || initialBootWorkspaceId;
    const isUnconfiguredCore =
      !hasActiveGameDatabase() &&
      !workspaceHasDatabaseConfig(currentWsId) &&
      (!currentWsId || isPlaceholderWorkspaceKey(currentWsId));
    if (isUnconfiguredCore) {
      try {
        if (currentWsId) localStorage.removeItem(`sanctuary_${currentWsId}_selected_version`);
      } catch {}
      set({ selectedVersion: "", selectedVersionSource: "none" });
      return;
    }

    const resolveFallbackVersion = async (): Promise<{
      version: string;
      source: "cached" | "cloud" | "none";
    }> => {
      // Tier 4 Fallback: Existing cached workspace or DEFCON known version
      const stateVer = cleanDetectedVer(useStore.getState().selectedVersion || "");
      const cachedVer = cleanDetectedVer(
        (currentWsId &&
          (localStorage.getItem(`sanctuary_${currentWsId}_selected_version`) ||
            localStorage.getItem(`sanctuary_defcon_known_version_${currentWsId}`))) ||
          ""
      );
      const localFallback = stateVer || cachedVer;
      if (localFallback) {
        return { version: localFallback, source: "cached" };
      }

      // Tier 5 Fallback: Spoke cloud game_versions (ordered by latest release_date)
      const canQueryCloud =
        typeof navigator !== "undefined" &&
        navigator.onLine &&
        localStorage.getItem("sanctuary_local_only") !== "true" &&
        hasActiveGameDatabase();
      if (canQueryCloud) {
        try {
          const { data } = await supabase
            .from("game_versions")
            .select("version, release_date")
            .order("release_date", { ascending: false })
            .limit(10);
          if (Array.isArray(data) && data.length > 0) {
            const topDate = String(data[0]?.release_date || "");
            const sameTopDate = data
              .filter((r: any) => String(r?.release_date || "") === topDate)
              .map((r: any) => cleanDetectedVer(r?.version || ""))
              .filter(Boolean)
              .sort((a, b) => b.localeCompare(a, undefined, { numeric: true, sensitivity: "base" }));
            const picked = sameTopDate[0] || cleanDetectedVer(data[0]?.version || "");
            if (picked) {
              return { version: picked, source: "cloud" };
            }
          }
        } catch {}
      }

      return { version: "", source: "none" };
    };

    const applyFallbackIfNeeded = async () => {
      const fb = await resolveFallbackVersion();
      if (fb.version) {
        set((state) => {
          const wsId = state.activeWorkspaceId || initialBootWorkspaceId;
          if (wsId && fb.source === "cloud") {
            safeLocalStorageSetItem(`sanctuary_${wsId}_selected_version`, fb.version);
          }
          const standByLabel = translateStoreStatus('status_standing_by', 'Standing By');
          return {
            selectedVersion: fb.version,
            selectedVersionSource: fb.source,
            status: `${standByLabel} | v${fb.version}`,
          };
        });
      } else {
        set({
          selectedVersion: "",
          selectedVersionSource: "none",
          status: translateStoreStatus('status_standing_by', 'Standing By'),
        });
      }
    };

    if (!isDesktop()) {
      await applyFallbackIfNeeded();
      return;
    }

    try {
      const config: any = await invoke("get_saved_coordinates");
      if (!config?.live_path) {
        await applyFallbackIfNeeded();
        return;
      }

      const docsPathVal = String(config?.docs_path || config?.user_data_path || "");
      if (docsPathVal) {
        set({ docsPath: docsPathVal });
      }

      const rawRipped = await invoke<string>("rip_game_version", {
        livePath: config.live_path,
        docsPath: docsPathVal || null,
        gameSchema: useStore.getState().activeGameSchema,
      });
      const cleanVersion = cleanDetectedVer(rawRipped);
      if (cleanVersion) {
        set((state) => {
          const wsId = state.activeWorkspaceId || initialBootWorkspaceId;
          if (wsId) {
            safeLocalStorageSetItem(`sanctuary_${wsId}_selected_version`, cleanVersion);
          }
          const standByLabel = translateStoreStatus('status_standing_by', 'Standing By');
          return {
            selectedVersion: cleanVersion,
            selectedVersionSource: "disk",
            status: `${standByLabel} | v${cleanVersion}`,
          };
        });
        return;
      }

      await applyFallbackIfNeeded();
    } catch (err) {
      console.warn("Version detection failed, trying cached/cloud fallback:", err);
      await applyFallbackIfNeeded();
    }
  },
  networkUpdates: loadNetworkUpdates(initialBootWorkspaceId),
  setNetworkUpdates: (networkUpdates) => set((state) => {
    const wsId = state.activeWorkspaceId || initialBootWorkspaceId;
    try {
      if (networkUpdates) {
        const trimmed = {
          broken: Array.isArray(networkUpdates.broken) ? networkUpdates.broken.map(trimNetworkUpdateItem) : [],
          obsolete: Array.isArray(networkUpdates.obsolete) ? networkUpdates.obsolete.map(trimNetworkUpdateItem) : [],
          updated: Array.isArray(networkUpdates.updated) ? networkUpdates.updated.map(trimNetworkUpdateItem) : [],
        };
        const serialized = JSON.stringify(trimmed);
        safeLocalStorageSetItem('sanctuary_network_updates', serialized);
        if (wsId) safeLocalStorageSetItem(`sanctuary_${wsId}_network_updates`, serialized);
      } else {
        localStorage.removeItem('sanctuary_network_updates');
        if (wsId) localStorage.removeItem(`sanctuary_${wsId}_network_updates`);
      }
    } catch (e) {}
    return { networkUpdates };
  }),
  activeConflictCount: loadActiveConflictCount(initialBootWorkspaceId),
  setActiveConflictCount: (activeConflictCount) => set((state) => {
    if (
      state.activeConflictCount &&
      activeConflictCount &&
      state.activeConflictCount.total === activeConflictCount.total &&
      state.activeConflictCount.tier3 === activeConflictCount.tier3 &&
      state.activeConflictCount.tier4 === activeConflictCount.tier4
    ) {
      return state;
    }
    const wsId = state.activeWorkspaceId || initialBootWorkspaceId;
    if (wsId && activeConflictCount) {
      safeLocalStorageSetItem(`sanctuary_${wsId}_conflict_count`, JSON.stringify(activeConflictCount));
    }
    return { activeConflictCount };
  }),
  activeBrokenCounts: loadActiveBrokenCounts(initialBootWorkspaceId),
  setActiveBrokenCounts: (activeBrokenCounts) => set((state) => {
    if (
      state.activeBrokenCounts &&
      activeBrokenCounts &&
      state.activeBrokenCounts.broken === activeBrokenCounts.broken &&
      state.activeBrokenCounts.unstable === activeBrokenCounts.unstable
    ) {
      return state;
    }
    const wsId = state.activeWorkspaceId || initialBootWorkspaceId;
    if (wsId && activeBrokenCounts) {
      safeLocalStorageSetItem(`sanctuary_${wsId}_broken_counts`, JSON.stringify(activeBrokenCounts));
    }
    return { activeBrokenCounts };
  }),
  scanProgress: { current: 0, total: 0, message: '' },
  setScanProgress: (scanProgress) => set({ scanProgress }),
  defconLevel: 5,
  setDefconLevel: (defconLevel) => set({ defconLevel }),
  isPatchDetected: false,
  setIsPatchDetected: (isPatchDetected) => set({ isPatchDetected }),
  backupProgress: null,
  setBackupProgress: (backupProgress) => set((state: any) => {
    if (backupProgress === null || backupProgress === undefined) {
        return {
          backupProgress: {
            current: 0,
            total: 100,
            action: translateStoreStatus('status_backup_null_error', 'Backup status unavailable'),
          },
        };
    }
    
    let payload = backupProgress;
    if (payload.payload) {
        payload = payload.payload;
    }
    
    if (state.backupProgress && payload && state.backupProgress.action === payload.action) {
      if (payload.current < state.backupProgress.current) return state;
    }
    return { backupProgress: payload };
  }),
  hideIneligible: false,
  setHideIneligible: (hideIneligible) => set({ hideIneligible }),
  marketTab: 'HOME',
  setMarketTab: (marketTab) => set({ marketTab }),
  nexusUpdatesCount: 0,
  setNexusUpdatesCount: (nexusUpdatesCount) => set({ nexusUpdatesCount }),
  nexusAvailableUpdates: [],
  setNexusAvailableUpdates: (nexusAvailableUpdates) => set({ nexusAvailableUpdates }),
  nexusUpdateTabs: [],
  setNexusUpdateTabs: (nexusUpdateTabs) => set({ nexusUpdateTabs }),
  showImages: typeof localStorage !== "undefined" ? localStorage.getItem("sanctuary_show_images") !== "false" : true,
  setShowImages: (showImages) => { safeLocalStorageSetItem("sanctuary_show_images", showImages.toString()); set({ showImages }); },
  showCommLinkImages: typeof localStorage !== "undefined" ? localStorage.getItem("sanctuary_show_commlink_images") !== "false" : true,
  setShowCommLinkImages: (showCommLinkImages) => { safeLocalStorageSetItem("sanctuary_show_commlink_images", showCommLinkImages.toString()); set({ showCommLinkImages }); },
  patchFireDrillEnabled: typeof localStorage !== "undefined" ? localStorage.getItem("sanctuary_patch_fire_drill_enabled") !== "false" : true,
  setPatchFireDrillEnabled: (patchFireDrillEnabled) => { safeLocalStorageSetItem("sanctuary_patch_fire_drill_enabled", patchFireDrillEnabled.toString()); set({ patchFireDrillEnabled }); },
  dateFormat: getStoredDateFormat(),
  setDateFormat: (dateFormat) => {
    const valid: SanctuaryDateFormat =
      dateFormat === "DD/MM/YYYY" || dateFormat === "YYYY-MM-DD" ? dateFormat : "MM/DD/YYYY";
    safeLocalStorageSetItem(DATE_FORMAT_STORAGE_KEY, valid);
    set({ dateFormat: valid });
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("sanctuary_date_format_changed", { detail: { dateFormat: valid } }));
    }
  },
  cardSize: getStoredCardSize(),
  setCardSize: (cardSize) => {
    const valid = normalizeCardSize(cardSize);
    safeLocalStorageSetItem(CARD_SIZE_STORAGE_KEY, valid);
    applyCardSizeToDocument(valid);
    set({ cardSize: valid });
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("sanctuary_card_size_changed", { detail: { cardSize: valid } }));
    }
  },
  localOnly: typeof localStorage !== "undefined" ? localStorage.getItem("sanctuary_local_only") === "true" : false,
  setLocalOnly: (localOnly) => {
    safeLocalStorageSetItem("sanctuary_local_only", localOnly.toString());
    set({ localOnly });
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("sanctuary_local_only_changed", { detail: { localOnly } }));
      window.dispatchEvent(new Event(localOnly ? "offline" : "online"));
    }
  },
  marketSearchQuery: '',
  setMarketSearchQuery: (marketSearchQuery) => set({ marketSearchQuery }),
  ideOpenFiles: [],
  setIdeOpenFiles: (files) => set((state) => {
      const newFiles = typeof files === 'function' ? files(state.ideOpenFiles) : files;
      const wsId = state.activeWorkspaceId || 'default';
      debouncedLocalStorageSetJson(`sanctuary_${wsId}_ide_open_files`, newFiles, 400);
      return { ideOpenFiles: newFiles };
  }),
  ideActiveFileIndex: -1,
  setIdeActiveFileIndex: (ideActiveFileIndex) => set((state) => {
    const wsId = state.activeWorkspaceId || 'default';
    safeLocalStorageSetItem(`sanctuary_${wsId}_ide_active_file_index`, ideActiveFileIndex.toString());
    return { ideActiveFileIndex };
  }),
  cloudIdeOpenFiles: [],
  setCloudIdeOpenFiles: (files) => set((state) => {
      const newFiles = typeof files === 'function' ? files(state.cloudIdeOpenFiles) : files;
      return { cloudIdeOpenFiles: newFiles };
  }),
  cloudIdeActiveFileIndex: -1,
  setCloudIdeActiveFileIndex: (cloudIdeActiveFileIndex) => set({ cloudIdeActiveFileIndex }),
  cwUnsavedEdits: {},
  setCwUnsavedEdits: (edits) => set((state) => {
      const newEdits = typeof edits === 'function' ? edits(state.cwUnsavedEdits) : edits;
      const wsId = state.activeWorkspaceId || 'default';
      debouncedLocalStorageSetJson(`sanctuary_${wsId}_cw_unsaved_edits`, newEdits, 400);
      return { cwUnsavedEdits: newEdits };
  }),
  cwSelectedFile: null,
  setCwSelectedFile: (file) => set((state) => {
      const wsId = state.activeWorkspaceId || 'default';
      safeLocalStorageSetItem(`sanctuary_${wsId}_cw_selected_file`, JSON.stringify(file));
      return { cwSelectedFile: file };
  }),
  cwActiveTab: "visual",
  setCwActiveTab: (tab) => set((state) => {
      const wsId = state.activeWorkspaceId || 'default';
      safeLocalStorageSetItem(`sanctuary_${wsId}_cw_active_tab`, tab);
      return { cwActiveTab: tab };
  }),
  masonActiveTab: "command_center",
  setMasonActiveTab: (tab) => set({ masonActiveTab: tab }),
  communityDefaultsRefreshTrigger: 0,
  incrementCommunityDefaultsRefreshTrigger: () => set((state) => ({ communityDefaultsRefreshTrigger: state.communityDefaultsRefreshTrigger + 1 })),
  wayfinderDrafts: {},
  setWayfinderDrafts: (drafts) => set((state) => {
      const newDrafts = typeof drafts === 'function' ? drafts(state.wayfinderDrafts) : drafts;
      const wsId = state.activeWorkspaceId || 'default';
      debouncedLocalStorageSetJson(
        `sanctuary_${wsId}_wayfinder_drafts`,
        compactWayfinderDraftsForStorage(newDrafts),
        1200
      );
      return { wayfinderDrafts: newDrafts };
  }),
  masonCommentDrafts: {},
  setMasonCommentDrafts: (drafts) => set((state) => {
      const newDrafts = typeof drafts === 'function' ? drafts(state.masonCommentDrafts) : drafts;
      const wsId = state.activeWorkspaceId || 'default';
      debouncedLocalStorageSetJson(`sanctuary_${wsId}_mason_comment_drafts`, newDrafts, 400);
      return { masonCommentDrafts: newDrafts };
  }),
  masonHubDrafts: {},
  setMasonHubDrafts: (drafts) => set((state) => {
      const newDrafts = typeof drafts === 'function' ? drafts(state.masonHubDrafts) : drafts;
      const wsId = state.activeWorkspaceId || 'default';
      debouncedLocalStorageSetJson(`sanctuary_${wsId}_mason_hub_drafts`, newDrafts, 400);
      return { masonHubDrafts: newDrafts };
  })
}));

export const syncMasterSchemas = async (initialSchemaId: string = 'default') => {
  try {
    let schemaId = initialSchemaId;

    // Resolve subdomain to schema if on web
    const subdomain = getSubdomain();
    if (subdomain && !isDesktop()) {
      schemaId = subdomain; // Trust the URL path for schema routing
    }

    const normSchemaId = String(schemaId || 'default').trim().toLowerCase();
    const isDefaultTarget =
      !normSchemaId ||
      normSchemaId === 'default' ||
      normSchemaId === 'default_schema' ||
      normSchemaId === 'default_workspace';

    const resolveOfflineOrFallbackSchema = (targetId: string) => {
      const cached =
        localStorage.getItem(`sanctuary_master_schema_${targetId}`) ||
        localStorage.getItem(`sanctuary_master_schema_${targetId.toLowerCase()}`);
      if (cached) {
        try {
          return getSafeSchema(JSON.parse(cached), targetId);
        } catch {}
      }
      const bundled = getBundledSchema(targetId);
      if (bundled) {
        const safeBundled = getSafeSchema(bundled, targetId);
        safeLocalStorageSetItem(
          `sanctuary_master_schema_${targetId}`,
          JSON.stringify(safeBundled)
        );
        return safeBundled;
      }
      if (isDefaultTarget) {
        return getSafeSchema(getCachedOrBundledDefaultSchema(), 'default');
      }
      return getSafeSchema(
        {
          id: targetId,
          game_id: targetId,
          name: targetId.replace(/_/g, ' ').toUpperCase(),
          display_name: targetId.replace(/_/g, ' ').toUpperCase(),
          schema_version: 1,
        },
        targetId
      );
    };

    const wsIdNow = useStore.getState().activeWorkspaceId;
    const applyResolvedSchema = (resolved: any, fallbackId: string) => {
      const safe = getSafeSchema(resolved, fallbackId);
      useStore.getState().setActiveGameSchema(safe);
      if (isDesktop()) {
        invoke('update_active_game_schema', { schema: safe }).catch(() => {});
      }
    };

    if (!navigator.onLine || localStorage.getItem('sanctuary_local_only') === 'true') {
      useStore.getState().setSchemaChannelMeta(DEFAULT_SCHEMA_CHANNEL_META);
      applyResolvedSchema(resolveOfflineOrFallbackSchema(schemaId), schemaId);
      loadModCategories(undefined, schemaId).catch(() => {});
      return;
    }

    // 1. Always keep Core Hub Default Master Schema cached & cross-synced in DEV builds
    try {
      const { supabaseAuth } = await import('../supabase');
      const { data: coreDefRow, error: coreDefErr } = await supabaseAuth
        .from('sanctuary_schemas')
        .select('id, name, version, schema_data')
        .eq('id', 'default')
        .maybeSingle();

      if (!coreDefErr && coreDefRow && (coreDefRow as any).schema_data) {
        let resolvedDefault = (coreDefRow as any).schema_data;
        if (import.meta.env.DEV) {
          const isKeeper = useStore.getState().osRole === 'keeper';
          let missingInCloud = false;
          const bundledPaths = (BUNDLED_DEFAULT_SCHEMA as any)?.paths || {};
          const resolvedPaths = (resolvedDefault as any)?.paths || {};
          const bundledConstraints = (BUNDLED_DEFAULT_SCHEMA as any)?.constraints || {};
          const resolvedConstraints = (resolvedDefault as any)?.constraints || {};
          const bundledLoadOrder = (BUNDLED_DEFAULT_SCHEMA as any)?.load_order || {};
          const resolvedLoadOrder = (resolvedDefault as any)?.load_order || {};
          const bundledDeployment = (BUNDLED_DEFAULT_SCHEMA as any)?.deployment || {};
          const resolvedDeployment = (resolvedDefault as any)?.deployment || {};
          const bundledExcCorr = (BUNDLED_DEFAULT_SCHEMA as any)?.exception_correlation || {};
          const resolvedExcCorr = (resolvedDefault as any)?.exception_correlation || {};
          const mergedDefault: Record<string, any> = {
            ...BUNDLED_DEFAULT_SCHEMA,
            ...resolvedDefault,
            paths: {
              ...bundledPaths,
              ...resolvedPaths,
            },
            constraints: {
              ...bundledConstraints,
              ...resolvedConstraints,
            },
            load_order: {
              ...bundledLoadOrder,
              ...resolvedLoadOrder,
            },
            deployment: {
              ...bundledDeployment,
              ...resolvedDeployment,
              runtime_output_capture: {
                ...(bundledDeployment?.runtime_output_capture || {}),
                ...(resolvedDeployment?.runtime_output_capture || {}),
              },
            },
            exception_correlation: {
              ...bundledExcCorr,
              ...resolvedExcCorr,
            },
          };
          delete mergedDefault.dlc_catalog;
          delete mergedDefault.exception_rules;
          for (const k of Object.keys(BUNDLED_DEFAULT_SCHEMA)) {
            if (!(k in resolvedDefault)) {
              missingInCloud = true;
              break;
            }
          }
          if (!missingInCloud) {
            for (const [bObj, rObj] of [
              [bundledPaths, resolvedPaths],
              [bundledConstraints, resolvedConstraints],
              [bundledLoadOrder, resolvedLoadOrder],
              [bundledDeployment, resolvedDeployment],
              [bundledExcCorr, resolvedExcCorr],
            ]) {
              for (const key of Object.keys(bObj)) {
                if (!(key in rObj)) {
                  missingInCloud = true;
                  break;
                }
              }
              if (missingInCloud) break;
            }
          }
          if (missingInCloud && isKeeper) {
            await supabaseAuth.from('sanctuary_schemas').upsert({
              id: 'default',
              name: (coreDefRow as any).name || mergedDefault.display_name || 'Default Master Schema',
              version: (coreDefRow as any).version || mergedDefault.schema_version || 1,
              schema_data: mergedDefault,
              updated_at: new Date().toISOString(),
            } as any);
          }
          resolvedDefault = mergedDefault;
          await postDevCoreAssetSync({
            kind: 'default_schema',
            content: resolvedDefault,
          });
        }
        safeLocalStorageSetItem(DEFAULT_SCHEMA_CACHE_KEY, JSON.stringify(resolvedDefault));
        if (isDefaultTarget) {
          applyResolvedSchema(resolvedDefault, 'default');
          return;
        }
      } else if (import.meta.env.DEV && useStore.getState().osRole === 'keeper') {
        await supabaseAuth.from('sanctuary_schemas').upsert({
          id: 'default',
          name: BUNDLED_DEFAULT_SCHEMA.display_name || 'Default Master Schema',
          version: BUNDLED_DEFAULT_SCHEMA.schema_version || 1,
          schema_data: BUNDLED_DEFAULT_SCHEMA,
          updated_at: new Date().toISOString(),
        } as any);
        safeLocalStorageSetItem(DEFAULT_SCHEMA_CACHE_KEY, JSON.stringify(BUNDLED_DEFAULT_SCHEMA));
        if (isDefaultTarget) {
          useStore.getState().setSchemaChannelMeta(DEFAULT_SCHEMA_CHANNEL_META);
          applyResolvedSchema(BUNDLED_DEFAULT_SCHEMA, 'default');
          return;
        }
      } else if (isDefaultTarget) {
        useStore.getState().setSchemaChannelMeta(DEFAULT_SCHEMA_CHANNEL_META);
        applyResolvedSchema(resolveOfflineOrFallbackSchema('default'), 'default');
        return;
      }
    } catch (coreErr) {
      if (isDefaultTarget) {
        useStore.getState().setSchemaChannelMeta(DEFAULT_SCHEMA_CHANNEL_META);
        applyResolvedSchema(resolveOfflineOrFallbackSchema('default'), 'default');
        return;
      }
    }

    // 2. Spoke Master Schema: pull cloud rows, select Live (Stable) vs Test (Beta) channel by role, and sync bundled DEV live snapshot
    if (!hasActiveGameDatabase()) {
      useStore.getState().setSchemaChannelMeta(DEFAULT_SCHEMA_CHANNEL_META);
      applyResolvedSchema(resolveOfflineOrFallbackSchema(schemaId), schemaId);
      return;
    }

    let schemaRows: any[] | null = null;
    let queryErr: any = null;
    const fullRes = await supabase
      .from('sanctuary_schemas')
      .select('id, name, version, schema_slot, test_min_role, schema_data');
    if (
      fullRes.error &&
      /schema_slot|test_min_role/i.test(String(fullRes.error.message || ''))
    ) {
      const legacyRes = await supabase
        .from('sanctuary_schemas')
        .select('id, name, version, schema_data');
      schemaRows = legacyRes.data as any[] | null;
      queryErr = legacyRes.error;
    } else {
      schemaRows = fullRes.data as any[] | null;
      queryErr = fullRes.error;
    }

    const stNow = useStore.getState();
    const preferredChannel = getWorkspaceSchemaChannel(wsIdNow, schemaId, normSchemaId);
    const { activeRow, liveRow, testRow, meta } = pickEffectiveCloudSchemaRow(
      schemaRows || [],
      {
        normSchemaId,
        preferredChannel,
        userRole: stNow.userRole,
        osRole: stNow.osRole,
      }
    );
    stNow.setSchemaChannelMeta(meta);

    if (!queryErr && activeRow && activeRow.schema_data) {
      const safeLive = liveRow?.schema_data
        ? getSafeSchema(liveRow.schema_data, schemaId)
        : getSafeSchema(activeRow.schema_data, schemaId);
      safeLocalStorageSetItem(`sanctuary_master_schema_${schemaId}`, JSON.stringify(safeLive));
      safeLocalStorageSetItem(`sanctuary_master_schema_${normSchemaId}`, JSON.stringify(safeLive));

      if (testRow?.schema_data && meta.canRunTestSchema) {
        const safeTestCache = getSafeSchema(testRow.schema_data, schemaId);
        safeLocalStorageSetItem(
          `sanctuary_master_schema_beta_${schemaId}`,
          JSON.stringify(safeTestCache)
        );
        safeLocalStorageSetItem(
          `sanctuary_master_schema_beta_${normSchemaId}`,
          JSON.stringify(safeTestCache)
        );
      } else {
        try {
          localStorage.removeItem(`sanctuary_master_schema_beta_${schemaId}`);
          localStorage.removeItem(`sanctuary_master_schema_beta_${normSchemaId}`);
        } catch {}
      }

      const rawLegacyCats = Array.isArray(activeRow.schema_data.mod_categories)
        ? activeRow.schema_data.mod_categories
        : Array.isArray(activeRow.schema_data.taxonomy?.categories)
          ? activeRow.schema_data.taxonomy.categories
          : [];
      const safeActive = getSafeSchema(activeRow.schema_data, schemaId);
      applyResolvedSchema(safeActive, schemaId);

      const cats = await loadModCategories(supabase, schemaId).catch(() => []);
      if ((!cats || cats.length === 0) && rawLegacyCats.length > 0) {
        useStore.getState().setModCategories(normalizeLegacyCategoryList(rawLegacyCats));
      }
      if (import.meta.env.DEV && liveRow?.schema_data) {
        await postDevCoreAssetSync({
          kind: 'spoke_schema_snapshot',
          id: normSchemaId,
          content: safeLive,
        });
      }
    } else {
      applyResolvedSchema(resolveOfflineOrFallbackSchema(schemaId), schemaId);
      loadModCategories(supabase, schemaId).catch(() => {});
    }
  } catch (err) {
    console.error('Failed to sync master schemas', err);
  }
};

export const switchWorkspaceSchemaChannel = async (
  channel: SchemaChannel,
  opts?: { workspaceId?: string | null; schemaId?: string | null }
): Promise<SchemaChannelMeta> => {
  const st = useStore.getState();
  const wsId = opts?.workspaceId ?? st.activeWorkspaceId;
  const activeWs = (st.workspaces || []).find(
    (w: any) => String(w?.id || '').toLowerCase() === String(wsId || '').toLowerCase()
  );
  const targetSchema =
    opts?.schemaId || activeWs?.schema_id || st.activeGameSchema?.id || wsId || 'default';
  setWorkspaceSchemaChannel(wsId, channel, targetSchema);
  await syncMasterSchemas(targetSchema);
  return useStore.getState().schemaChannelMeta;
};

registerCategoryStoreAccessor({
  getCategories: () => useStore.getState().modCategories,
  setCategories: (cats) => useStore.getState().setModCategories(cats),
  getActiveSchema: () => useStore.getState().activeGameSchema,
});

export const syncGameDatabases = async (preloadedLocalWorkspaces?: any[]) => {
  const isKeeperAtStart = useStore.getState().osRole === 'keeper';
  const cachedGames = loadCachedGameDatabases(isKeeperAtStart);
  if (cachedGames.length > 0) {
    const existingLocalFallback =
      Array.isArray(preloadedLocalWorkspaces) && preloadedLocalWorkspaces.length > 0
        ? preloadedLocalWorkspaces
        : useStore.getState().workspaces || [];
    const hydratedCached = mergeGamesWithLocalWorkspaces(cachedGames, existingLocalFallback);
    useStore.setState({ workspaces: hydratedCached, isGameDatabasesSynced: true });
  }

  if (!navigator.onLine || localStorage.getItem('sanctuary_local_only') === 'true') {
    useStore.setState({ isGameDatabasesSynced: true });
    return;
  }

  const performNetworkSync = async () => {
    try {
      const {
        supabaseAuth,
        isHubNetworkOrGatewayOutageError,
        setHubAuthDegraded,
      } = await import('../supabase');
      const { data: games, error } = await supabaseAuth
        .from('sanctuary_games')
        .select('id, name, schema_id, supabase_url, supabase_anon_key, icon, is_active, is_keepers_only, launch_stage')
        .neq('is_active', false);

      if (error) {
        if (isHubNetworkOrGatewayOutageError(error)) {
          setHubAuthDegraded(true);
          if (cachedGames.length === 0 && (!preloadedLocalWorkspaces || preloadedLocalWorkspaces.length === 0)) {
            const degradedMsg = translateStoreStatus(
              'status_hub_degraded_local_continuity',
              'Global Auth Hub unreachable — running in local & Direct-Spoke continuity mode.'
            );
            useStore.getState().pushStatus(degradedMsg, 'info');
          }
        } else {
          const hubErrPrefix = translateStoreStatus('status_hub_db_error', 'Hub Database Error');
          useStore.getState().pushStatus(`${hubErrPrefix}: ${error.message}`, 'error');
        }
      }

      if (Array.isArray(games)) {
        setHubAuthDegraded(false);
        const isKeeperNow = useStore.getState().osRole === 'keeper';
        const activeGames = games.filter((g: any) => isGameVisibleToClient(g, isKeeperNow));
        safeLocalStorageSetItem(CACHED_GAME_DBS_KEY, JSON.stringify(activeGames));
        let desktopGlobalConfig: any = null;
        let localWorkspaces: any[] = Array.isArray(preloadedLocalWorkspaces) ? preloadedLocalWorkspaces : [];
        if (isDesktop()) {
          try {
            const { invoke } = await import('@tauri-apps/api/core');
            desktopGlobalConfig = await invoke('get_global_config');
            if (desktopGlobalConfig && Array.isArray(desktopGlobalConfig.workspaces) && desktopGlobalConfig.workspaces.length > 0) {
              localWorkspaces = desktopGlobalConfig.workspaces;
            }
          } catch (e) {}
        }
        if (localWorkspaces.length === 0) {
          localWorkspaces = useStore.getState().workspaces || [];
        }

        const { healedWorkspaces, changed } = healAndMatchLocalWorkspaces(
          activeGames,
          localWorkspaces,
          useStore.getState().activeGameSchema
        );
        if (isDesktop() && desktopGlobalConfig && changed) {
          try {
            const { invoke } = await import('@tauri-apps/api/core');
            const nextGlobalConfig = {
              ...desktopGlobalConfig,
              workspaces: healedWorkspaces,
            };
            if (
              isPlaceholderWorkspaceKey(nextGlobalConfig.active_workspace_id) &&
              healedWorkspaces[0]?.id &&
              !isPlaceholderWorkspaceKey(healedWorkspaces[0].id)
            ) {
              nextGlobalConfig.active_workspace_id = healedWorkspaces[0].id;
            }
            await invoke('save_coordinates', { config: nextGlobalConfig });
          } catch (e) {}
        }

        const liveWorkspaces = mergeGamesWithLocalWorkspaces(activeGames, healedWorkspaces);
        useStore.setState({ workspaces: liveWorkspaces, isGameDatabasesSynced: true });
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('sanctuary-games-updated'));
        }
      } else {
        useStore.setState({ isGameDatabasesSynced: true });
      }
    } catch (err) {
      console.error('Failed to sync core game databases', err);
      useStore.setState({ isGameDatabasesSynced: true });
    }
  };

  if (cachedGames.length > 0) {
    // Already hydrated from local cache in 0ms; refresh in the background unless Web subdomain is missing from cache
    const webSub = !isDesktop() ? String(getSubdomain() || '').trim().toLowerCase() : '';
    const hasWebSubMatch =
      !webSub ||
      cachedGames.some(
        (g: any) =>
          String(g?.schema_id || '').trim().toLowerCase() === webSub ||
          String(g?.id || '').trim().toLowerCase() === webSub ||
          String(g?.game_id || '').trim().toLowerCase() === webSub
      );
    if (hasWebSubMatch) {
      performNetworkSync();
      return;
    }
  }

  // First-time cold boot without cache (or missing web subdomain): bound network wait to 2500ms so a slow connection never hangs boot
  await Promise.race([
    performNetworkSync(),
    new Promise<void>((resolve) => setTimeout(() => {
      useStore.setState({ isGameDatabasesSynced: true });
      resolve();
    }, 2500)),
  ]);
};
