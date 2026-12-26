import React, { useEffect, useState } from "react";
import { useLexicon } from "../LexiconContext";
import {
  SidePanel,
  SidePanelHeroCard,
  DashboardStatTile,
  SidePanelFilterBar,
  UniversalGroup,
  ActionButton,
  PanelHeaderGroup,
  PanelHeaderButton,
  VAULT_CHIP_CLASS,
} from "../shared";

export type StudioGuideMode = "schema" | "lexicon";

interface SchemaLexiconGuideSidePanelProps {
  isOpen: boolean;
  onClose: () => void;
  initialMode?: StudioGuideMode;
  embedded?: boolean;
  hideModeSwitcher?: boolean;
}

type SchemaGuideTab = "identity_paths" | "routing_ext" | "load_lab" | "rules_capsule" | "creation_rules";
type LexiconGuideTab = "tokens" | "fields" | "tools" | "cheatsheet";

interface FieldDocItem {
  label: string;
  jsonKey: string;
  desc: string;
  example?: string;
}

function FieldReferenceGrid({ items }: { items: FieldDocItem[] }) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 w-full">
      {items.map((item, idx) => (
        <div
          key={`${item.jsonKey}-${idx}`}
          className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col justify-between gap-2 min-w-0"
        >
          <div className="flex flex-col gap-1.5 min-w-0">
            <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-1.5 sm:gap-2 min-w-0">
              <span className="order-2 sm:order-1 text-xs font-black text-[var(--text)] tracking-wide leading-snug">
                {item.label}
              </span>
              <span className={`order-1 sm:order-2 self-start ${VAULT_CHIP_CLASS} font-mono !text-[10px] max-w-full truncate`}>
                {item.jsonKey}
              </span>
            </div>
            <p className="text-[11px] font-medium text-[var(--subtext)] leading-relaxed">
              {item.desc}
            </p>
          </div>
          {item.example && (
            <div className="glass-panel rounded-xl px-3 py-1.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-[10px] font-mono font-bold text-[var(--accent)] truncate">
              {item.example}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

const GLOSSARY_TOKEN_REFERENCE: Array<{
  token: string;
  keyId: string;
  casingHint: string;
  standard: string;
  sanctuary: string;
  communityExample: string;
}> = [
  { token: "{Mod} / {Mods}", keyId: "term_mod / term_mods", casingHint: "{mod}, {MOD}", standard: "Mod / Mods", sanctuary: "Artifact / Artifacts", communityExample: "Plugin / Plugins" },
  { token: "{Vault}", keyId: "term_vault", casingHint: "{vault}, {VAULT}", standard: "Library", sanctuary: "Vault", communityExample: "Mod Library" },
  { token: "{Blueprint} / {Blueprints}", keyId: "term_blueprint / term_blueprints", casingHint: "{blueprint}", standard: "Play Set / Play Sets", sanctuary: "Blueprint / Blueprints", communityExample: "Modpack / Modpacks" },
  { token: "{Mason} / {Masons}", keyId: "term_mason / term_masons", casingHint: "{mason}", standard: "Creator / Creators", sanctuary: "Mason / Masons", communityExample: "Author / Authors" },
  { token: "{Citizen} / {Citizens}", keyId: "term_citizen / term_citizens", casingHint: "{citizen}", standard: "User / Users", sanctuary: "Citizen / Citizens", communityExample: "Player / Players" },
  { token: "{Backups}", keyId: "term_backups", casingHint: "{backups}", standard: "Backups", sanctuary: "Time Capsule", communityExample: "Save Snapshots" },
  { token: "{Lab}", keyId: "term_lab", casingHint: "{lab}", standard: "Testing Lab", sanctuary: "Homestead", communityExample: "Sandbox" },
  { token: "{Settings}", keyId: "term_settings", casingHint: "{settings}", standard: "Settings", sanctuary: "System Preferences", communityExample: "Options" },
  { token: "{Nexus}", keyId: "term_nexus", casingHint: "{nexus}", standard: "Marketplace", sanctuary: "Nexus", communityExample: "Workshop" },
  { token: "{Chameleon} / {Chameleons}", keyId: "term_chameleon / term_chameleons", casingHint: "{chameleon}", standard: "Theme / Themes", sanctuary: "Chameleon / Chameleons", communityExample: "Skin / Skins" },
  { token: "{Lexicon} / {Lexicons}", keyId: "term_lexicon / term_lexicons", casingHint: "{lexicon}", standard: "Language / Languages", sanctuary: "Lexicon / Lexicons", communityExample: "Word Pack / Packs" },
  { token: "{Dispatch} / {Dispatches}", keyId: "term_dispatch / term_dispatches", casingHint: "{dispatch}", standard: "Post / Posts", sanctuary: "Transmission / Transmissions", communityExample: "Announcement / Posts" },
  { token: "{Delete}", keyId: "term_delete", casingHint: "{delete}", standard: "Delete", sanctuary: "Purge", communityExample: "Delete" },
  { token: "{Remove}", keyId: "term_remove", casingHint: "{remove}", standard: "Remove", sanctuary: "Yeet", communityExample: "Unload" },
];

export const SchemaLexiconGuideSidePanel: React.FC<SchemaLexiconGuideSidePanelProps> = ({
  isOpen,
  onClose,
  initialMode = "schema",
  embedded = false,
  hideModeSwitcher = false,
}) => {
  const { t } = useLexicon();
  const [mode, setMode] = useState<StudioGuideMode>(initialMode);
  const [schemaTab, setSchemaTab] = useState<SchemaGuideTab>("identity_paths");
  const [lexiconTab, setLexiconTab] = useState<LexiconGuideTab>("tokens");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
    }
  }, [isOpen, initialMode]);

  const handleCopy = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const isSchema = mode === "schema";

  // ===========================================================================
  // MASTER SCHEMA FIELD DICTIONARIES (MATCHING ALL 4 STUDIO TABS)
  // ===========================================================================
  const schemaIdentityFields: FieldDocItem[] = [
    {
      label: t("schema_studio_id", "Schema ID"),
      jsonKey: "id",
      desc: t(
        "schema_doc_id_desc",
        "Unique identifier for this schema profile used internally by Sanctuary OS."
      ),
      example: '"id": "custom_rpg"',
    },
    {
      label: t("schema_studio_game_id", "Game Identifier / Engine ID"),
      jsonKey: "game_id",
      desc: t(
        "schema_doc_game_id_desc",
        "Database and Spoke identifier linking this schema to community registries and cloud profiles."
      ),
      example: '"game_id": "example-studio-rpg"',
    },
    {
      label: t("schema_studio_display_name", "Display Title"),
      jsonKey: "display_name / name",
      desc: t(
        "schema_doc_display_name_desc",
        "Human-readable game title shown in workspace headers, cards, and launch banners."
      ),
      example: '"display_name": "Example Studio Game"',
    },
    {
      label: t("schema_studio_default_lexicon", "Default {Lexicon} Pack"),
      jsonKey: "default_lexicon",
      desc: t(
        "schema_doc_default_lex_desc",
        "Vocabulary pack loaded automatically when this game workspace activates."
      ),
      example: '"default_lexicon": "en-default"',
    },
    {
      label: t("schema_studio_version", "Schema Version"),
      jsonKey: "schema_version",
      desc: t(
        "schema_doc_version_desc",
        "Integer revision number. Incrementing this prompts connected Spoke clients to sync the updated schema."
      ),
      example: '"schema_version": 10',
    },
    {
      label: t("schema_studio_min_scout", "Min Scout Submissions"),
      jsonKey: "min_scout_submissions",
      desc: t(
        "schema_doc_min_scout_desc",
        "Number of crowd-sourced {Citizen} Scout reports required before an unverified {Mod} is promoted."
      ),
      example: '"min_scout_submissions": 5',
    },
  ];

  const schemaPathsFields: FieldDocItem[] = [
    {
      label: t("schema_studio_exe_list", "Game Executable Binaries"),
      jsonKey: "executable_names",
      desc: t(
        "schema_doc_exe_list_desc",
        "All valid Windows (.exe) and macOS (.app) binary names Sanctuary OS scans for and launches."
      ),
      example: '["GameLauncher.exe", "ExampleGame_x64.exe", "ExampleGame.app"]',
    },
    {
      label: t("schema_studio_exe_subdir", "Executable Subfolder"),
      jsonKey: "paths.executable_subdir",
      desc: t(
        "schema_doc_exe_subdir_desc",
        "Subfolder inside the game installation root where the binary lives. Leave blank if the binary sits in the root folder."
      ),
      example: '"executable_subdir": "bin/x64" | "Engine/Binaries"',
    },
    {
      label: t("schema_studio_manifest_file", "Engine Manifest File"),
      jsonKey: "paths.manifest_file",
      desc: t(
        "schema_doc_manifest_file_desc",
        "Optional resource or load-order manifest file generated inside the {Mods} or user data directory."
      ),
      example: '"manifest_file": "load_manifest.cfg" | "loadorder.txt"',
    },
    {
      label: t("schema_studio_win_mod_dir", "Default Windows {Mods} Directory"),
      jsonKey: "paths.default_mod_dir_windows",
      desc: t(
        "schema_doc_win_mod_dir_desc",
        "Default path where {Mods} are deployed on Windows (relative to Documents, user profile, or game root)."
      ),
      example: '"Documents/ExampleStudio/MyGame/mods"',
    },
    {
      label: t("schema_studio_mac_mod_dir", "Default MacOS {Mods} Directory"),
      jsonKey: "paths.default_mod_dir_mac",
      desc: t(
        "schema_doc_mac_mod_dir_desc",
        "Default path where {Mods} are deployed on macOS."
      ),
      example: '"~/Documents/ExampleStudio/MyGame/mods"',
    },
    {
      label: t("schema_studio_linux_mod_dir", "Default Linux / Proton {Mods} Directory"),
      jsonKey: "paths.default_mod_dir_linux",
      desc: t(
        "schema_doc_win_mod_dir_desc",
        "Default path where {Mods} are deployed on Windows (relative to Documents, user profile, or game root)."
      ),
      example: '"%USERPROFILE%/Documents/ExampleStudio/MyGame/mods"',
    },
    {
      label: t("schema_studio_win_user_dir", "Windows Telemetry & Saves Root"),
      jsonKey: "paths.user_data_dir_windows",
      desc: t(
        "schema_doc_win_user_dir_desc",
        "Windows directory containing saves, crash logs, and user settings. Supports %USERPROFILE%, %LOCALAPPDATA%, and %APPDATA%."
      ),
      example: '"%USERPROFILE%/Documents/ExampleStudio/MyGame"',
    },
    {
      label: t("schema_studio_mac_user_dir", "MacOS Telemetry & Saves Root"),
      jsonKey: "paths.user_data_dir_mac",
      desc: t(
        "schema_doc_mac_user_dir_desc",
        "macOS directory containing saves, crash logs, and user settings. Supports ~/Documents and ~/Library/Application Support."
      ),
      example: '"~/Documents/ExampleStudio/MyGame"',
    },
    {
      label: t("schema_studio_user_data_linux", "Linux / Proton User Data / Saves Root"),
      jsonKey: "paths.user_data_dir_linux",
      desc: t(
        "schema_doc_win_user_dir_desc",
        "Windows directory containing saves, crash logs, and user settings. Supports %USERPROFILE%, %LOCALAPPDATA%, and %APPDATA%."
      ),
      example: '"%USERPROFILE%/Documents/ExampleStudio/MyGame"',
    },
    {
      label: t("schema_studio_win_scan_paths", "Windows & MacOS Auto-Recon Paths"),
      jsonKey: "paths.auto_scan_paths_windows / _mac / _linux",
      desc: t(
        "schema_doc_scan_paths_desc",
        "Default desktop launcher, storefront, and macOS /Applications paths checked automatically during workspace setup."
      ),
      example: '"/Applications/ExampleGame.app", "~/.steam/steam/steamapps/common/..."',
    },
  ];

  const schemaSafeguardsVersionFields: FieldDocItem[] = [
    {
      label: t("schema_studio_shared_vanilla", "Shared Vanilla Directory"),
      jsonKey: "constraints.shared_vanilla_dir",
      desc: t(
        "schema_guide_safe_shared_desc",
        "Enable when {Mods} deploy directly into a folder that already contains vanilla game files (such as the install root or bin/x64). Sanctuary OS tracks deployed links in .sanctuary_deployed_links.json and never deletes vanilla files."
      ),
      example: "true (shared root / Data folders) • false (dedicated mods folder)",
    },
    {
      label: t("schema_studio_preserve_structure", "Preserve Archive Subfolders"),
      jsonKey: "constraints.preserve_archive_structure",
      desc: t(
        "schema_guide_safe_preserve_desc",
        "Keep internal folder hierarchies intact when importing multi-folder archives (required for engines expecting structured meshes/, textures/, plugins/, or scripts/ trees)."
      ),
      example: "true (structured asset trees) • false (flat module folders)",
    },
    {
      label: t("schema_studio_wrap_subfolder", "Wrap Loose Files in Subfolders"),
      jsonKey: "constraints.wrap_in_subfolder",
      desc: t(
        "schema_guide_safe_wrap_desc",
        "Automatically wraps loose module/script files inside a clean named subfolder inside your {Vault} and {Mods} directory."
      ),
      example: '"wrap_in_subfolder": true',
    },
    {
      label: t("schema_studio_script_depth", "Script & Module Max Depth"),
      jsonKey: "constraints.script_max_depth / module_max_depth",
      desc: t(
        "schema_doc_depth_desc",
        "Maximum subfolder recursion depth the engine can read for executable script plugins (e.g. 1 folder deep) vs. regular binary modules (5 folders deep)."
      ),
      example: '"script_max_depth": 1, "module_max_depth": 5',
    },
    {
      label: t("schema_studio_ver_file", "Version File, Key Prefix & JSON Key"),
      jsonKey: "version_extraction.*",
      desc: t(
        "schema_doc_ver_file_v2_desc",
        "Extracts the installed game patch string via PE Header, INI Key Prefix, or JSON Property Key (version_extraction.json_key) from a relative file path."
      ),
      example: '"method": "json_key", "json_key": "build.version"',
    },
    {
      label: t("schema_studio_sec_external_tools", "External Launchers & Script Extenders"),
      jsonKey: "external_tools[]",
      desc: t(
        "schema_doc_ext_tools_desc",
        "Optional script extenders or companion launchers (id, label, role, executable, args, auto_launch) used automatically during Quick Launch and {Lab} runs."
      ),
      example: '"role": "script_extender", "executable": "extender_loader.exe"',
    },
    {
      label: t("schema_studio_sec_required_frameworks", "Required Engine Frameworks & Hook Loaders"),
      jsonKey: "required_frameworks[]",
      desc: t(
        "schema_doc_req_frameworks_desc",
        "Declarative preflight checks verifying required hook loaders or loose-VFS frameworks (detect_any_paths) whenever matching {Mod} extensions (required_when_extensions) are present."
      ),
      example: '"required_when_extensions": [".asi"], "detect_any_paths": ["loader.dll"]',
    },
    {
      label: t("schema_studio_sec_anticheat_guard", "Anti-Cheat Dirty-Root Interlock"),
      jsonKey: "anticheat_guard",
      desc: t(
        "schema_doc_anticheat_guard_desc",
        "Detects anti-cheat directories/binaries and blocks online launches while native root hooks are active—or auto-injects offline launch flags / offers 1-click Pure Vanilla Disarm."
      ),
      example: '"provider": "BattlEye", "offline_launch_args": ["-nobattleye"]',
    },
    {
      label: t("schema_studio_dlc_subdirs", "DLC Subdirectories, Prefixes & Launch Mask"),
      jsonKey: "dlc_subdirs / dlc_folder_prefixes / launch_args_dlc_mask_template",
      desc: t(
        "schema_doc_dlc_desc",
        "Subfolders and folder regex used to detect installed DLC packs on Windows/macOS, plus the command-line template for disabling packs during {Lab} testing."
      ),
      example: '"DLC_" • "-disablepacks:{packs}"',
    },
  ];

  const schemaExtensionsFields: FieldDocItem[] = [
    {
      label: t("schema_studio_ext_supported", "Supported Engine Extensions"),
      jsonKey: "extensions.supported",
      desc: t(
        "schema_doc_ext_supported_desc",
        "All deployable {Mod} extensions that Sanctuary OS links into the live game folders during ignition."
      ),
      example: '[".mod", ".bin", ".dll", ".cfg", ".ini"]',
    },
    {
      label: t("schema_studio_ext_vault", "{Vault} Visible Extensions"),
      jsonKey: "extensions.vault_visible",
      desc: t(
        "schema_doc_ext_vault_desc",
        "All file extensions shown inside the {Vault} browser, including supported {Mod} files plus .zip, .rar, and .7z archives."
      ),
      example: '[".mod", ".dll", ".zip", ".rar", ".7z"]',
    },
    {
      label: t("schema_studio_ext_primary", "Primary Binary Module Extensions"),
      jsonKey: "extensions.primary_module",
      desc: t(
        "schema_doc_ext_primary_desc",
        "Binary module formats indexed by the Conflict Radar for resource and tuning collisions."
      ),
      example: '[".mod", ".bin", ".dat", ".bundle"]',
    },
    {
      label: t("schema_studio_ext_script", "Script / Executable {Mod} Extensions"),
      jsonKey: "extensions.script_Archive",
      desc: t(
        "schema_doc_ext_script_desc",
        "Executable or script formats governed by Script Max Depth and deep heuristic malware scanning."
      ),
      example: '[".dll", ".asi", ".so", ".lua", ".pyc"]',
    },
    {
      label: t("schema_studio_ext_config", "Editable Directive Extensions"),
      jsonKey: "extensions.config_extensions",
      desc: t(
        "schema_guide_ext_config_desc",
        "Extensions listed here (.cfg, .ini, .json, .toml, .yaml) are monitored by the Dynamic Config Watcher. When a {Mod} generates or updates a settings file in the live game folder, Sanctuary OS syncs it back into the {Mod}'s {Vault} folder and deduplicates root stray copies."
      ),
      example: '[".cfg", ".ini", ".json", ".toml", ".yaml"]',
    },
    {
      label: t("schema_studio_ext_ignore", "Bypass Unidentified Extensions"),
      jsonKey: "extensions.ignore_unidentified",
      desc: t(
        "schema_doc_ext_ignore_desc",
        "Harmless companion or documentation files ignored by the Unidentified File scanner."
      ),
      example: '[".txt", ".md", ".log", ".xml", ".dat"]',
    },
    {
      label: t("schema_studio_cache_files", "Volatile Engine Cache Targets"),
      jsonKey: "extensions.cache_files",
      desc: t(
        "schema_doc_cache_files_desc",
        "Engine cache files automatically purged when switching {Blueprints} or {Mods} so stale data never persists."
      ),
      example: '["shader_cache.bin", "asset_index.dat"]',
    },
    {
      label: t("schema_studio_archive_exts", "Archive Containers & Relative Root Anchors"),
      jsonKey: "extensions.archive_containers / relative_root_anchors",
      desc: t(
        "schema_doc_archive_anchors_desc",
        "Supported archive formats (.zip, .7z, .rar) and folder anchors stripped on intake so nested archive trees align cleanly with the target root."
      ),
      example: '[".zip", ".7z"] • ["Data", "plugins"]',
    },
    {
      label: t("schema_studio_editable_cfg_formats", "Workbench Formats & Auxiliary Assets"),
      jsonKey: "editable_config_formats / preserve_auxiliary_assets",
      desc: t(
        "schema_doc_workbench_aux_desc",
        "Text formats editable directly in Workbench and the safeguard keeping companion meshes, textures, and sidecar assets bundled with primary {Mod} files."
      ),
      example: '[".cfg", ".ini", ".json", ".toml"] • true',
    },
    {
      label: t("schema_studio_twin_exts", "Paired Twin Extensions"),
      jsonKey: "extensions.twin_extensions",
      desc: t(
        "schema_doc_twin_exts_desc",
        "Extension pairs that belong to a single logical {Mod} unit (e.g. a binary module paired with its companion script or archive) so they deploy and toggle together."
      ),
      example: '[[".bin", ".dll"]]',
    },
    {
      label: t("schema_studio_binary_parsers", "Magic Bytes, Parsers & Badge Labels"),
      jsonKey: "extensions.magic_bytes / parsers / labels",
      desc: t(
        "schema_doc_magic_parsers_desc",
        "Hex header signatures (magic_bytes), parser bindings, and UI badge labels mapped per file extension."
      ),
      example: '".bin": "504B0304" • ".bin": "MODULE"',
    },
  ];

  const schemaInstallRouteFields: FieldDocItem[] = [
    {
      label: t("schema_studio_route_id", "Route ID & Route Label"),
      jsonKey: "install_routes[].id / label",
      desc: t(
        "schema_doc_route_id_desc",
        "Unique identifier and display label for a custom deployment rule that routes specific file types outside the main {Mods} folder."
      ),
      example: '"id": "native_plugins", "label": "Engine Plugins (.dll)"',
    },
    {
      label: t("schema_studio_route_target", "Target Root & Relative Destination Path"),
      jsonKey: "target_root / relative_path",
      desc: t(
        "schema_doc_route_target_desc",
        "Selects the base root (game_dir / live_path, user_data_dir, or mod_dir) and the exact subfolder where matching files deploy."
      ),
      example: '"target_root": "game_dir", "relative_path": "bin/x64/plugins"',
    },
    {
      label: t("schema_studio_route_exts", "Matched Extensions & Max Depth"),
      jsonKey: "extensions / max_depth",
      desc: t(
        "schema_doc_route_exts_desc",
        "File extensions routed by this rule (.dll, .asi, .lua) and the maximum subfolder recursion allowed at the destination (0 = flat)."
      ),
      example: '"extensions": [".dll", ".asi"], "max_depth": 0',
    },
    {
      label: t("schema_studio_route_flatten", "Flatten Subfolders & Shared With Vanilla"),
      jsonKey: "flatten / shared_with_vanilla",
      desc: t(
        "schema_doc_route_flags_desc",
        "Flatten strips nested archive folders on deploy; Shared With Vanilla tracks links in .sanctuary_deployed_links.json so vanilla files in that destination folder are never deleted."
      ),
      example: '"flatten": true, "shared_with_vanilla": true',
    },
  ];

  const schemaLoadOrderFields: FieldDocItem[] = [
    {
      label: t("schema_studio_lo_strategy", "Load Order Strategy"),
      jsonKey: "load_order.strategy",
      desc: t(
        "schema_guide_lo_desc",
        "Choose Folder Priority (alphabetical tier folders like ZZ_Overrides), Numeric Prefix ({index:03}_ prepended to links), Manifest List (generates load_manifest.cfg or loadorder.txt), or Modified Timestamp Order."
      ),
      example: '"folder_priority" | "manifest_list" | "numeric_prefix" | "timestamp"',
    },
    {
      label: t("schema_studio_lo_prefix_fmt", "Prefix Format, Separator & Wrapper Templates"),
      jsonKey: "prefix_format / prefix_separator / line_template / document_header / document_footer",
      desc: t(
        "schema_doc_lo_templates_v2_desc",
        "Formatting patterns for Numeric Prefix ({index:03}_), Prefix Separator (_), Manifest Line Template (*{file}), and optional XML/JSON Document Header & Footer wrappers."
      ),
      example: '"{index:03}_" • "*{file}"',
    },
    {
      label: t("schema_studio_manifest_content", "Manifest Header Template"),
      jsonKey: "manifest_content",
      desc: t(
        "schema_doc_manifest_header_desc",
        "Complete manifest header or priority configuration written when compiling Folder Priority override tiers."
      ),
      example: '"Priority 500\\nModuleFile *.mod\\nModuleFile *\\*.mod..."',
    },
    {
      label: t("schema_studio_sec_tiers", "Priority Tiers (ID, Label, Folder Prefix, Weight)"),
      jsonKey: "load_order.priority_tiers[]",
      desc: t(
        "schema_doc_tiers_desc",
        "Defines the load order tiers available to {Citizens}. Higher Priority Weight tiers win resource conflicts over lower tiers."
      ),
      example: 'tier_1 ("Sanctuary", Priority 1000)',
    },
    {
      label: t("schema_studio_structured_merges", "Declarative Deploy-Time Structured Merges"),
      jsonKey: "deployment.structured_merges[]",
      desc: t(
        "schema_doc_structured_merges_desc",
        "Compiles multi-{Mod} XML collections, keyed XML tables (item_key_tag), JSON deep-merges, INI sections, and `.sanctuary.merge.json` sidecars non-destructively into {Vault}/.sanctuary_merged/<profile>/."
      ),
      example: '"format": "xml_append_unique", "collection_tag": "Paths"',
    },
    {
      label: t("schema_studio_sec_conflict_analyzers", "Deterministic Conflict Radar & Archive Codecs"),
      jsonKey: "conflict_analyzers[] / exclusive_slots",
      desc: t(
        "schema_doc_conflict_deterministic_desc",
        "Conflict Radar runs 100% deterministically with zero binary/XML guesswork (Authoritative Exclusive Slots, .sanctuary.manifest.json rules, exact physical/VFS file path overwrites, and SHA-256 / multi-version duplicates), while conflict_analyzers power Virtual Archive Explorer & Vanilla Cloner codecs."
      ),
      example: '"type": "binary_chunk_index" (Studio Cloner) • Exclusive Slots (Radar)',
    },
    {
      label: t("schema_studio_sec_lab_verification", "{Lab} Governance, Focus, Save & Hotkey Rules"),
      jsonKey: "lab_verification.*",
      desc: t(
        "schema_doc_lab_gov_desc",
        "Controls {Mason} publish and Scout gates, active window focus, save-verify-and-rewind checkpoints, required active seconds, idle grace seconds, and pause/resume VK key codes."
      ),
      example: '"required_active_seconds": 120, "require_save_checkpoint": true',
    },
    {
      label: t("schema_studio_world_load_sig", "World-Load Hardware Telemetry Signature"),
      jsonKey: "lab_verification.world_load_signature.*",
      desc: t(
        "schema_doc_lab_ram_desc",
        "Seconds the game must run steadily before {Lab} marks boot stable, plus Min Disk Read (MB), Min RAM Step (%), Warm-Cache RAM Step (%), and scratch subdirectories."
      ),
      example: '"stabilize_boot_seconds": 14, "min_disk_read_mb": 75',
    },
  ];

  const schemaLogsBackupsFields: FieldDocItem[] = [
    {
      label: t("schema_studio_sec_log_matchers", "Exception Log Matchers (Rule Type)"),
      jsonKey: "exception_logs[]",
      desc: t(
        "schema_guide_logs_matcher_desc",
        "Use Prefix + Extension (e.g. Starts With: crash_report, Ends With: .log) to catch timestamped crash logs, or switch the Rule Type dropdown to Exact Filename (e.g. engine_error.log) for fixed log files."
      ),
      example: 'Starts With: "crash_report" + Ends With: ".log" | Exact: "engine_error.log"',
    },
    {
      label: t("schema_studio_tc_world_targets", "World State {Backups} Targets (Strict CoW)"),
      jsonKey: "time_capsule.world_state_targets",
      desc: t(
        "schema_doc_tc_world_v2_desc",
        "User data folders and save targets (including wildcard * SteamID paths) sealed via strict Copy-on-Write (CoW) physical inode separation and additive restoration."
      ),
      example: '["saves", "profiles/*", "settings.ini"]',
    },
    {
      label: t("schema_studio_tc_engine_targets", "Engine Core {Backups} Targets (Zero-Copy Pointers)"),
      jsonKey: "time_capsule.engine_state_targets",
      desc: t(
        "schema_doc_tc_engine_v2_desc",
        "Core game binary and DLC folders indexed via delta math and zero-copy OS hardlink pointers—disentangled from {mods}/saves via LaneBoundaryRules for ~9s patch indexing and instant version pointer swaps."
      ),
      example: '["bin", "Data"]',
    },
    {
      label: t("schema_studio_sec_airgap", "{Lab} Save Airgap Targets"),
      jsonKey: "save_airgap_targets",
      desc: t(
        "schema_guide_backups_airgap_desc",
        "Folders listed in Save Airgap Targets are automatically snapshotted before a {Lab} sandbox test begins and restored the moment verification finishes, guaranteeing zero save corruption during {Mod} testing."
      ),
      example: '["saves", "profiles"]',
    },
  ];

  const schemaCreationRulesFields: FieldDocItem[] = [
    {
      label: t("schema_creation_rails_depth_title", "Global Folder & Nesting Ceilings"),
      jsonKey: "constraints.max_folder_depth / max_depth_by_extension",
      desc: t(
        "schema_doc_creation_depth_desc",
        "Hard Spoke-wide folder nesting ceilings enforced automatically during {Vault} intake, Pre-Flight Doctor checks, and Community Creation Kit compilation (e.g. limiting script extensions to 1 subfolder deep)."
      ),
      example: '"max_folder_depth": 5, "max_depth_by_extension": { ".ts4script": 1 }',
    },
    {
      label: t("schema_creation_rails_codecs_title", "Container & Binary Authoring Codecs"),
      jsonKey: "authoring_codecs[]",
      desc: t(
        "schema_doc_creation_codecs_desc",
        "Declarative bidirectional container packers (binary_chunk_index & zip_container) powering Virtual Archive Explorer, 2-hop Vanilla Asset Cloning, and 1-click Sandbox compilation."
      ),
      example: '"format": "binary_chunk_index", "compression": "zlib"',
    },
    {
      label: t("schema_creation_rails_media_title", "GPU Texture, PBR & Audio Loop Profiles"),
      jsonKey: "texture_audio_profiles / mesh_rig_adapters",
      desc: t(
        "schema_doc_creation_media_desc",
        "Configures pure-Rust DDS (BC1–BC5/RGBA8) & KTX2 mipmap/normal-map expectations, WAV/OGG seamless loop tags, and Khronos glTF 2.0 (.glb) ⇄ engine binary 3D mesh/LOD adapters."
      ),
      example: '"gpu_format": "BC3_DXT5", "require_mipmaps": true',
    },
    {
      label: t("schema_creation_rails_tables_title", "Structured Table & Binary Struct Schemas"),
      jsonKey: "table_struct_schemas[]",
      desc: t(
        "schema_doc_creation_tables_desc",
        "Fixed-stride binary struct, XML tuning, JSON, INI, and CSV/TSV descriptors enabling lossless visual spreadsheet editing and non-destructive Sparse Row Deltas in {Mason} Studio."
      ),
      example: '"format": "fixed_binary_struct", "row_stride": 64',
    },
  ];

  // ===========================================================================
  // LEXICON STUDIO FIELD DICTIONARIES (MATCHING ALL 4 LEXICON STUDIO TABS)
  // ===========================================================================
  const lexiconCoreTabFields: FieldDocItem[] = [
    {
      label: t("lex_studio_quick_fill_vocab", "Quick-Fill From Preset..."),
      jsonKey: "Vocabulary Preset Selector",
      desc: t(
        "lex_doc_preset_dropdown_desc",
        "1-click dropdown in Core Vocabulary that populates all 21 Core {Glossary} Terms from Standard English, Sanctuary Sci-Fi, or any installed community {Lexicon}."
      ),
      example: "Standard (Mod) • Sanctuary (Artifact) • Community (Plugin)",
    },
    {
      label: t("lex_studio_group_assets", "Core Assets & Locations (6 Fields)"),
      jsonKey: "term_mod / term_vault / term_blueprint / term_nexus",
      desc: t(
        "lex_doc_group_assets_desc",
        "Controls the global nouns for singular/plural {Mod}/{Mods}, {Vault} (Library), singular/plural {Blueprint}/{Blueprints} (Play Sets), and {Nexus} (Catalog)."
      ),
      example: '"{Mod}" → "Artifact", "{Vault}" → "Vault"',
    },
    {
      label: t("lex_studio_group_roles", "Community Roles & Broadcasts (6 Fields)"),
      jsonKey: "term_citizen / term_mason / term_dispatch",
      desc: t(
        "lex_doc_group_roles_desc",
        "Controls the singular/plural nouns for {Citizen}/{Citizens} (Players), {Mason}/{Masons} (Creators), and {Dispatch}/{Dispatches} (News Broadcasts)."
      ),
      example: '"{Citizen}" → "Player", "{Mason}" → "Modder"',
    },
    {
      label: t("lex_studio_group_system", "System Modules, Themes & Actions (9 Fields)"),
      jsonKey: "term_lab • term_backups • +5",
      desc: t(
        "lex_doc_group_system_desc",
        "Controls the nouns for {Lab} (Sandbox), {Backups} (Time Capsule), {Settings}, {Chameleon}/{Chameleons} (Themes), {Lexicon}/{Lexicons}, {Delete} (Purge), and {Remove} (Yeet)."
      ),
      example: '"{Backups}" → "Time Capsule", "{Remove}" → "Yeet"',
    },
    {
      label: t("lexicon_guide_t2_title", "Automatic Casing & Indefinite Article Grammar"),
      jsonKey: "{Mod} / {mod} / {MOD}",
      desc: t(
        "lexicon_guide_t2_desc",
        "The {Lexicon} Engine automatically respects token casing: {Mod} renders Title Case (\"Artifact\"), {mod} renders lowercase (\"artifact\"), and {MOD} renders UPPERCASE (\"ARTIFACT\"). It even fixes English articles automatically (\"a {mod}\" → \"an Artifact\")."
      ),
      example: '"Select a {mod}" → "Select an Artifact"',
    },
    {
      label: t("lex_doc_core_reset_title", "Token Chip & Per-Term Reset Button"),
      jsonKey: "{Token} + restart_alt",
      desc: t(
        "lex_doc_core_reset_desc",
        "Each Core Term card shows its exact token syntax ({Mod}) in the top-right corner and displays a Reset icon button whenever the term differs from the baseline pack."
      ),
      example: "{Mod} • Click Reset to restore baseline noun",
    },
  ];

  const lexiconModuleFieldAnatomy: FieldDocItem[] = [
    {
      label: t("lex_doc_source_ref_title", "Always-Visible Default English Reference"),
      jsonKey: "Default + key_id",
      desc: t(
        "lex_doc_source_ref_desc",
        "Every UI String card keeps the Standard English baseline text visible above your input at all times so you never lose sight of the source phrase after typing a translation or custom override."
      ),
      example: 'Default: "Export {Blueprint}" → Override: "Export Modpack"',
    },
    {
      label: t("lex_doc_field_placeholder_title", "Sparse Delta Inheritance"),
      jsonKey: "en-default.json Baseline",
      desc: t(
        "lexicon_guide_parity_fallback_desc",
        "Every {Lexicon} pack inherits automatically from en-default.json. Leaving any string blank keeps your pack lightweight while still interpolating your 21 Core Vocabulary terms automatically."
      ),
      example: "Blank input = Inherits en-default.json + Core Terms",
    },
    {
      label: t("lexicon_guide_t3_title", "Live Token Preview"),
      jsonKey: "Preview: ...",
      desc: t(
        "lexicon_guide_t3_desc",
        "Whenever a string contains a token such as {Vault} or {Blueprint}, the card displays a live preview underneath the input showing how the final sentence reads with your current Core Vocabulary."
      ),
      example: '"No {blueprints} available" → "No modpacks available"',
    },
    {
      label: t("lex_doc_copy_reset_title", "Edit Copy & 1-Click Reset"),
      jsonKey: "Edit Copy / Reset",
      desc: t(
        "lex_doc_copy_reset_desc",
        "Click Edit Copy on any default card to copy the English phrase into the input for quick tweaking, or click Reset on any customized card to remove the override and inherit the default again."
      ),
      example: "1-click Edit Copy or Reset to default",
    },
    {
      label: t("lex_doc_search_filter_title", "Unified Global Search & Category Pills"),
      jsonKey: "All • Customized • Untranslated",
      desc: t(
        "lex_doc_search_filter_v2_desc",
        "Search all 10,000+ interface strings at once across every section, filter by section pills (Navigation, {Vault}, {Blueprints}, {Lab}, etc.), or switch between All, Customized, and Untranslated."
      ),
      example: "Instant global search without collapsed accordions",
    },
    {
      label: t("lexicon_guide_parity_brand_title", "Protected Brand Identity Keys"),
      jsonKey: "Keepers Core → Title Area",
      desc: t(
        "lexicon_guide_parity_brand_desc",
        "To prevent language packs from accidentally overwriting OS branding, the 3 core brand identity keys (Two-Tone OS Title, Rotating Subtitles, and OS Logo) are managed exclusively in Keepers Core → Core Aesthetics → Title Area."
      ),
      example: "brand_title_primary • brand_subtitles_list • icon_logo",
    },
  ];

  const lexiconToolsTabFields: FieldDocItem[] = [
    {
      label: t("lex_studio_auto_translate_clean_title", "1-Click Language Auto-Translate"),
      jsonKey: "Starter / Remaining / All",
      desc: t(
        "lex_doc_auto_translate_desc",
        "Select any of 28+ languages and translate Starter strings (~350 core navigation & common buttons), Remaining untranslated strings, or the Full Pack automatically while preserving {Mod}, {Vault}, and variable tokens."
      ),
      example: "Spanish (Español) • Starter or Remaining Scope",
    },
    {
      label: t("lex_studio_batch_btn", "Batch Find & Replace with Live Preview"),
      jsonKey: "Find / Replace / Preview",
      desc: t(
        "lex_doc_batch_desc",
        "Find and replace words across your Customized strings (or across all OS strings) with Whole Word and Match Case switches—plus a live before-and-after diff preview before applying."
      ),
      example: 'Preview: "Save Play Set" → "Save Modpack"',
    },
    {
      label: t("lex_studio_meta_btn", "Pack Metadata & Sparse Storage Cleanup"),
      jsonKey: "_meta_name / _meta_lang / _meta_author / _meta_version",
      desc: t(
        "lex_doc_meta_desc",
        "Configure your pack's display name, searchable language, author, and version—plus 1-click cleanup if any redundant or empty keys are detected."
      ),
      example: '"_meta_name": "Spanish (Community)", "_meta_lang": "Spanish"',
    },
    {
      label: t("lex_studio_icon_overrides_title", "Icon Overrides & Custom Schema Keys"),
      jsonKey: "icon_<glyph> → replacement",
      desc: t(
        "lex_doc_icon_builder_desc",
        "View active icon overrides at a glance, swap any Material Symbol visually using the Guided Icon Override Builder, or add custom category lexicon keys."
      ),
      example: '"icon_delete": "delete_forever"',
    },
  ];

  const bodyContent = (
    <div className="flex flex-col gap-5 pb-10">
      {/* Hero Card */}
      <SidePanelHeroCard
          icon={t(isSchema ? "icon_hub" : "icon_auto_awesome", isSchema ? "hub" : "auto_awesome")}
          overline={
            isSchema
              ? t("schema_guide_title", "Master Schema Studio Guide")
              : t("lexicon_guide_title", "{Lexicon} & Terminology Studio Guide")
          }
          title={
            isSchema
              ? t("schema_guide_hero_title", "100% Game-Agnostic Engine Architecture")
              : t("lexicon_guide_hero_title", "Total OS Vocabulary & Thematic Transformation")
          }
          description={
            isSchema
              ? t(
                  "schema_guide_hero_v2_desc",
                  "Complete field-by-field reference for every setting across all 5 Master Schema Studio tabs — covering Windows, macOS & Linux/SteamOS paths, Vanilla Isolation safeguards, Install Routes, Deterministic Conflict Radar, CoW {Backups}, and global Spoke Creation Rules."
                )
              : t(
                  "lexicon_guide_hero_desc",
                  "Complete field-by-field reference for the {Lexicon} Visual Studio — covering the 21 Core {Glossary} Terms, OS Module field cards, automatic en-default.json fallback, Batch Find & Replace, and the Guided OS Icon Override Builder."
                )
          }
          badge={
            isSchema
              ? t("schema_guide_tab_paths_val", "Win & Mac")
              : t("lexicon_guide_tab_tokens_val", "21 Tokens")
          }
          badgeIcon={t(isSchema ? "icon_devices" : "icon_auto_awesome", isSchema ? "devices" : "auto_awesome")}
          variant={isSchema ? "accent" : "success"}
        />

      {embedded && !hideModeSwitcher && (
        <SidePanelFilterBar className="grid-cols-2 gap-3">
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            icon={t("icon_data_object", "data_object")}
            label={t("tab_schemas", "Master Schemas")}
            value={t("schema_guide_btn", "Schema Guide")}
            isActive={isSchema}
            onClick={() => setMode("schema")}
          />
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            icon={t("icon_translate", "translate")}
            label={t("term_lexicons", "{Lexicons}")}
            value={t("lexicon_guide_btn", "{Lexicon} Guide")}
            isActive={!isSchema}
            onClick={() => setMode("lexicon")}
          />
        </SidePanelFilterBar>
      )}

        {/* 5-Tile Navigation Carousel (Matches all 5 tabs of Master Schema Visual Studio) */}
        {isSchema ? (
          <SidePanelFilterBar>
            <DashboardStatTile
              variant="filter"
              icon={t("icon_badge", "badge")}
              label={t("schema_studio_tab_identity", "Identity & Paths")}
              value={`${schemaIdentityFields.length + schemaPathsFields.length + schemaSafeguardsVersionFields.length} ${t("fields", "Fields")}`}
              isActive={schemaTab === "identity_paths"}
              onClick={() => setSchemaTab("identity_paths")}
            />
            <DashboardStatTile
              variant="filter"
              icon={t("icon_alt_route", "alt_route")}
              label={t("schema_studio_tab_routes", "Extensions & Routes")}
              value={`${schemaExtensionsFields.length + schemaInstallRouteFields.length} ${t("fields", "Fields")}`}
              isActive={schemaTab === "routing_ext"}
              onClick={() => setSchemaTab("routing_ext")}
            />
            <DashboardStatTile
              variant="filter"
              icon={t("icon_low_priority", "low_priority")}
              label={t("schema_studio_tab_load_lab", "Load Order, Radar & {Lab}")}
              value={`${schemaLoadOrderFields.length} ${t("fields", "Fields")}`}
              isActive={schemaTab === "load_lab"}
              onClick={() => setSchemaTab("load_lab")}
            />
            <DashboardStatTile
              variant="filter"
              icon={t("icon_history", "history")}
              label={t("schema_studio_tab_logs_backups", "Logs & {Backups}")}
              value={`${schemaLogsBackupsFields.length} ${t("fields", "Fields")}`}
              isActive={schemaTab === "rules_capsule"}
              onClick={() => setSchemaTab("rules_capsule")}
            />
            <DashboardStatTile
              variant="filter"
              icon={t("icon_architecture", "architecture")}
              label={t("schema_studio_tab_creation_rules", "Creation Rules")}
              value={`${schemaCreationRulesFields.length} ${t("fields", "Fields")}`}
              isActive={schemaTab === "creation_rules"}
              onClick={() => setSchemaTab("creation_rules")}
            />
          </SidePanelFilterBar>
        ) : (
          <SidePanelFilterBar className="grid-cols-2 sm:grid-cols-4 gap-3">
            <DashboardStatTile
              variant="filter"
              className="!w-full"
              icon={t("icon_auto_awesome", "auto_awesome")}
              label={t("lex_studio_tab_vocab", "Core Vocabulary")}
              value={t("lexicon_guide_tab_tokens_val", "21 Tokens")}
              isActive={lexiconTab === "tokens"}
              onClick={() => setLexiconTab("tokens")}
            />
            <DashboardStatTile
              variant="filter"
              className="!w-full"
              icon={t("icon_edit_note", "edit_note")}
              label={t("lex_studio_tab_strings", "UI Strings")}
              value={`06 ${t("fields", "Fields")}`}
              isActive={lexiconTab === "fields"}
              onClick={() => setLexiconTab("fields")}
            />
            <DashboardStatTile
              variant="filter"
              className="!w-full"
              icon={t("icon_translate", "translate")}
              label={t("lex_studio_tab_translate", "Translate & Replace")}
              value={`04 ${t("fields", "Fields")}`}
              isActive={lexiconTab === "tools"}
              onClick={() => setLexiconTab("tools")}
            />
            <DashboardStatTile
              variant="filter"
              className="!w-full"
              icon={t("icon_data_array", "data_array")}
              label={t("lexicon_guide_tab_cheatsheet", "Token Cheat Sheet")}
              value={t("lexicon_guide_tab_cheatsheet_val", "Reference")}
              isActive={lexiconTab === "cheatsheet"}
              onClick={() => setLexiconTab("cheatsheet")}
            />
          </SidePanelFilterBar>
        )}

        {/* ================================================================= */}
        {/* MASTER SCHEMA FIELD-BY-FIELD REFERENCE TABS                       */}
        {/* ================================================================= */}
        {isSchema && schemaTab === "identity_paths" && (
          <div className="flex flex-col gap-5 animate-in fade-in duration-200">
            <UniversalGroup
              title={t("schema_studio_sec_identity", "Identity & Core")}
              icon={t("icon_badge", "badge")}
            >
              <FieldReferenceGrid items={schemaIdentityFields} />
            </UniversalGroup>

            <UniversalGroup
              title={t("schema_studio_sec_paths", "Executables & Paths")}
              icon={t("icon_folder_open", "folder_open")}
            >
              <FieldReferenceGrid items={schemaPathsFields} />
            </UniversalGroup>

            <UniversalGroup
              title={t("schema_studio_sec_constraints", "Engine Safeguards, Version & DLC Telemetry")}
              icon={t("icon_shield", "shield")}
            >
              <FieldReferenceGrid items={schemaSafeguardsVersionFields} />
            </UniversalGroup>
          </div>
        )}

        {isSchema && schemaTab === "routing_ext" && (
          <div className="flex flex-col gap-5 animate-in fade-in duration-200">
            <UniversalGroup
              title={t("schema_studio_sec_extensions", "Extension Classification & Dynamic Config Watcher")}
              icon={t("icon_extension", "extension")}
            >
              <FieldReferenceGrid items={schemaExtensionsFields} />
            </UniversalGroup>

            <UniversalGroup
              title={t("schema_studio_sec_routes", "Custom Install Routes (install_routes)")}
              icon={t("icon_alt_route", "alt_route")}
            >
              <FieldReferenceGrid items={schemaInstallRouteFields} />
            </UniversalGroup>
          </div>
        )}

        {isSchema && schemaTab === "load_lab" && (
          <div className="flex flex-col gap-5 animate-in fade-in duration-200">
            <UniversalGroup
              title={t("schema_studio_tab_load_order", "Load Order Strategy, Priority Tiers & {Lab} Verification")}
              icon={t("icon_low_priority", "low_priority")}
            >
              <FieldReferenceGrid items={schemaLoadOrderFields} />
            </UniversalGroup>
          </div>
        )}

        {isSchema && schemaTab === "rules_capsule" && (
          <div className="flex flex-col gap-5 animate-in fade-in duration-200">
            <UniversalGroup
              title={t("schema_studio_tab_logs_backups", "Exception Log Matchers, Diagnostic Rules & {Backups} Airgap")}
              icon={t("icon_bug_report", "bug_report")}
            >
              <FieldReferenceGrid items={schemaLogsBackupsFields} />
            </UniversalGroup>
          </div>
        )}

        {isSchema && schemaTab === "creation_rules" && (
          <div className="flex flex-col gap-5 animate-in fade-in duration-200">
            <UniversalGroup
              title={t("schema_studio_tab_creation_rules", "Creation Rules")}
              icon={t("icon_architecture", "architecture")}
            >
              <FieldReferenceGrid items={schemaCreationRulesFields} />
            </UniversalGroup>
          </div>
        )}

        {/* ================================================================= */}
        {/* LEXICON STUDIO FIELD-BY-FIELD REFERENCE TABS                      */}
        {/* ================================================================= */}
        {!isSchema && lexiconTab === "tokens" && (
          <div className="flex flex-col gap-5 animate-in fade-in duration-200">
            <UniversalGroup
              title={t("lexicon_guide_tab1_card_title", "Tab 1 — Core Vocabulary (21 Master Nouns)")}
              icon={t("icon_auto_awesome", "auto_awesome")}
            >
              <FieldReferenceGrid items={lexiconCoreTabFields} />
            </UniversalGroup>
          </div>
        )}

        {!isSchema && lexiconTab === "fields" && (
          <div className="flex flex-col gap-5 animate-in fade-in duration-200">
            <UniversalGroup
              title={t("lexicon_guide_tab2_v2_title", "Tab 2 — Unified UI Strings Browser")}
              icon={t("icon_edit_note", "edit_note")}
            >
              <FieldReferenceGrid items={lexiconModuleFieldAnatomy} />
            </UniversalGroup>
          </div>
        )}

        {!isSchema && lexiconTab === "tools" && (
          <div className="flex flex-col gap-5 animate-in fade-in duration-200">
            <UniversalGroup
              title={t("lexicon_guide_tab3_v2_title", "Tab 3 & Tab 4 — Auto-Translate, Batch Replace & Pack Info")}
              icon={t("icon_translate", "translate")}
            >
              <FieldReferenceGrid items={lexiconToolsTabFields} />
            </UniversalGroup>
          </div>
        )}

        {!isSchema && lexiconTab === "cheatsheet" && (
          <div className="flex flex-col gap-5 animate-in fade-in duration-200">
            <UniversalGroup
              title={t("lexicon_guide_cheat_group", "21 Dynamic {Glossary} Tokens Cheat Sheet")}
              icon={t("icon_data_array", "data_array")}
              headerAction={
                <ActionButton
                  variant="glass"
                  icon={t(
                    copiedKey === "tokens" ? "icon_check" : "icon_content_copy",
                    copiedKey === "tokens" ? "check" : "content_copy"
                  )}
                  onClick={() =>
                    handleCopy(
                      GLOSSARY_TOKEN_REFERENCE.map((r) => `${r.token} (${r.keyId})`).join("\n"),
                      "tokens"
                    )
                  }
                  className="!h-8 !px-3 !text-[10px] !rounded-xl"
                >
                  {copiedKey === "tokens"
                    ? t("copied_clipboard", "Copied to Clipboard")
                    : t("lexicon_guide_copy_tokens", "Copy {Glossary} Tokens")}
                </ActionButton>
              }
            >
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 w-full">
                {GLOSSARY_TOKEN_REFERENCE.map((row, idx) => (
                  <div
                    key={idx}
                    className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2 min-w-0"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-mono font-black text-[var(--accent)]">
                        {row.token}
                      </span>
                      <span className={`${VAULT_CHIP_CLASS} font-mono !text-[10px]`}>
                        {row.keyId}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 pt-1">
                      <div className="glass-panel rounded-xl px-2.5 py-1.5 border border-[color-mix(in_srgb,var(--text)_8%,transparent)] flex flex-col">
                        <span className="text-[9px] font-black uppercase tracking-wider text-[var(--subtext)]">
                          {t("lex_studio_preset_std", "Standard")}
                        </span>
                        <span className="text-[11px] font-bold text-[var(--text)] truncate">
                          {row.standard}
                        </span>
                      </div>
                      <div className="glass-panel rounded-xl px-2.5 py-1.5 border border-[color-mix(in_srgb,var(--text)_8%,transparent)] flex flex-col">
                        <span className="text-[9px] font-black uppercase tracking-wider text-[var(--accent)]">
                          {t("lex_studio_preset_sanctuary", "Sanctuary")}
                        </span>
                        <span className="text-[11px] font-bold text-[var(--text)] truncate">
                          {row.sanctuary}
                        </span>
                      </div>
                      <div className="glass-panel rounded-xl px-2.5 py-1.5 border border-[color-mix(in_srgb,var(--text)_8%,transparent)] flex flex-col">
                        <span className="text-[9px] font-black uppercase tracking-wider text-[var(--subtext)]">
                          {t("example", "Example")}
                        </span>
                        <span className="text-[11px] font-bold text-[var(--text)] truncate">
                          {row.communityExample}
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </UniversalGroup>
          </div>
        )}
      </div>
  );

  if (embedded) {
    return bodyContent;
  }

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={
        isSchema
          ? t("schema_guide_title", "Master Schema Studio Guide")
          : t("lexicon_guide_title", "{Lexicon} & Terminology Studio Guide")
      }
      subtitle={
        isSchema
          ? t("schema_guide_subtitle", "Multi-Game Engine Blueprint & Field-by-Field Reference")
          : t("lexicon_guide_subtitle", "Dynamic {Glossary} Tokens, Field Reference & Pack Authoring")
      }
      icon={t(isSchema ? "icon_schema" : "icon_translate", isSchema ? "schema" : "translate")}
      widthClass="w-[92vw] max-w-[1040px]"
      backdropZ="z-[70000]"
      panelZ="z-[70001]"
      headerActions={
        <PanelHeaderGroup>
          <PanelHeaderButton
            icon={t("icon_data_object", "data_object")}
            onClick={() => setMode("schema")}
            isActive={isSchema}
            tooltip={t("schema_guide_btn", "Schema Guide")}
          />
          <PanelHeaderButton
            icon={t("icon_translate", "translate")}
            onClick={() => setMode("lexicon")}
            isActive={!isSchema}
            tooltip={t("lexicon_guide_btn", "{Lexicon} Guide")}
          />
        </PanelHeaderGroup>
      }
    >
      {bodyContent}
    </SidePanel>
  );
};
