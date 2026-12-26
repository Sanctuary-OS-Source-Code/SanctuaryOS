import {
  ActionButton,
  CustomDropdown,
  HoverTooltip,
} from "../../shared";
import { UniversalGroup } from "../../components/universal/UniversalLayout";
import { GlassNumberInput, StringListBuilder, TwinExtensionGroupsBuilder, KeyValueMapBuilder, SchemaToggleRow } from "./SchemaStudioPrimitives";

export function SchemaIdentityAndRoutingTabs({
  t,
  activeTab,
  parsedSchema,
  commitSchema,
  updateField,
  updateNestedField,
  pathsObj,
  extObj,
  constraintsObj,
  versionExtObj,
  externalToolsArr,
  routesArr,
}: any) {
  return (
    <>
      {activeTab === "identity_paths" && (
        <div className="flex flex-col gap-5 pb-12 animate-in fade-in duration-200">
          <UniversalGroup
            title={t("schema_studio_sec_identity", "Identity & Core")}
            icon={t("icon_badge", "badge")}
          >
            <div className="grid grid-cols-1 @[560px]:grid-cols-2 @[920px]:grid-cols-3 gap-3.5 w-full">
              <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2 min-w-0">
                <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                  {t("schema_studio_id", "Schema ID")}
                </label>
                <input
                  type="text"
                  value={parsedSchema.id ?? ""}
                  onChange={(e) => updateField("id", e.target.value)}
                  placeholder={t("ph_schema_id", "e.g. custom_engine")}
                  className="h-10 min-w-0 glass-panel rounded-xl px-3.5 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus:outline-none focus:border-[var(--accent)]"
                />
              </div>

              <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2 min-w-0">
                <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                  {t("schema_studio_game_id", "Game ID")}
                </label>
                <input
                  type="text"
                  value={parsedSchema.game_id ?? ""}
                  onChange={(e) => updateField("game_id", e.target.value)}
                  placeholder={t("ph_schema_id", "e.g. custom_engine")}
                  className="h-10 min-w-0 glass-panel rounded-xl px-3.5 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus:outline-none focus:border-[var(--accent)]"
                />
              </div>

              <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2 min-w-0">
                <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                  {t("schema_studio_display_name", "Display Title")}
                </label>
                <input
                  type="text"
                  value={parsedSchema.display_name ?? parsedSchema.name ?? ""}
                  onChange={(e) => {
                    const next: Record<string, any> = {
                      ...parsedSchema,
                      display_name: e.target.value,
                    };
                    delete next.name;
                    commitSchema(next);
                  }}
                  placeholder={t("ph_game_name", "e.g. My Community Game")}
                  className="h-10 min-w-0 glass-panel rounded-xl px-3.5 text-xs font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus:outline-none focus:border-[var(--accent)]"
                />
              </div>

              <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2 min-w-0">
                <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                  {t("schema_studio_default_lexicon", "Default {Lexicon} Pack")}
                </label>
                <input
                  type="text"
                  value={parsedSchema.default_lexicon ?? "en-default"}
                  onChange={(e) => updateField("default_lexicon", e.target.value)}
                  placeholder="en-default"
                  className="h-10 min-w-0 glass-panel rounded-xl px-3.5 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus:outline-none focus:border-[var(--accent)]"
                />
              </div>

              <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2 min-w-0">
                <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                  {t("schema_studio_version", "Schema Version")}
                </label>
                <GlassNumberInput
                  value={parsedSchema.schema_version ?? 2}
                  min={1}
                  onChange={(val) => updateField("schema_version", val)}
                />
              </div>

              <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2 min-w-0">
                <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                  {t("schema_studio_steam_app_id", "Steam AppID (Proton / SteamOS)")}
                </label>
                <input
                  type="text"
                  value={parsedSchema.steam_app_id ?? ""}
                  onChange={(e) => updateField("steam_app_id", e.target.value || null)}
                  placeholder={t("schema_studio_ph_steam_app_id", "e.g. 100000")}
                  className="h-10 min-w-0 glass-panel rounded-xl px-3.5 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus:outline-none focus:border-[var(--accent)]"
                />
              </div>

              <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2 min-w-0">
                <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                  {t("schema_studio_min_scout", "Min Scout Submissions")}
                </label>
                <GlassNumberInput
                  value={parsedSchema.min_scout_submissions ?? 3}
                  min={1}
                  onChange={(val) => updateField("min_scout_submissions", val)}
                />
              </div>

              <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2 min-w-0 @[560px]:col-span-2">
                <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                  {t("schema_studio_install_folders", "Storefront Install Folder Names")}
                </label>
                <StringListBuilder
                  items={
                    Array.isArray(parsedSchema.install_folder_names)
                      ? parsedSchema.install_folder_names
                      : []
                  }
                  onChange={(next) => updateField("install_folder_names", next)}
                  placeholder={t("schema_studio_ph_install_folders", "e.g. Game Title Directory")}
                  addButtonLabel={t("add", "Add")}
                />
              </div>

              <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2 min-w-0">
                <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                  {t("schema_studio_gog_app_ids", "GOG Galaxy App IDs")}
                </label>
                <StringListBuilder
                  items={
                    Array.isArray(parsedSchema.gog_app_ids)
                      ? parsedSchema.gog_app_ids
                      : []
                  }
                  onChange={(next) => updateField("gog_app_ids", next)}
                  placeholder={t("schema_studio_ph_gog_app_ids", "e.g. 1456460669")}
                  addButtonLabel={t("add", "Add")}
                />
              </div>

              <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2 min-w-0">
                <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                  {t("schema_studio_epic_app_names", "Epic / Heroic App Names")}
                </label>
                <StringListBuilder
                  items={
                    Array.isArray(parsedSchema.epic_app_names)
                      ? parsedSchema.epic_app_names
                      : []
                  }
                  onChange={(next) => updateField("epic_app_names", next)}
                  placeholder={t("schema_studio_ph_epic_app_names", "e.g. AppName or CatalogItemId")}
                  addButtonLabel={t("add", "Add")}
                />
              </div>

              <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2 min-w-0">
                <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                  {t("schema_studio_ea_content_ids", "EA App Content IDs")}
                </label>
                <StringListBuilder
                  items={
                    Array.isArray(parsedSchema.ea_content_ids)
                      ? parsedSchema.ea_content_ids
                      : []
                  }
                  onChange={(next) => updateField("ea_content_ids", next)}
                  placeholder={t("schema_studio_ph_ea_content_ids", "e.g. OFB-EAST:109552299")}
                  addButtonLabel={t("add", "Add")}
                />
              </div>

              <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2 min-w-0">
                <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                  {t("schema_studio_xbox_store_ids", "Xbox / MS Store IDs")}
                </label>
                <StringListBuilder
                  items={
                    Array.isArray(parsedSchema.xbox_store_ids)
                      ? parsedSchema.xbox_store_ids
                      : []
                  }
                  onChange={(next) => updateField("xbox_store_ids", next)}
                  placeholder={t("schema_studio_ph_xbox_store_ids", "e.g. 9N...StoreId")}
                  addButtonLabel={t("add", "Add")}
                />
              </div>
            </div>
          </UniversalGroup>

          <UniversalGroup
            title={t("schema_studio_sec_paths", "Executables & Paths")}
            icon={t("icon_folder_open", "folder_open")}
          >
            <div className="flex flex-col gap-4 w-full">
              <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-3 min-w-0">
                <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                  {t("schema_studio_exe_list", "Game Executables")}
                </label>
                <StringListBuilder
                  items={
                    Array.isArray(parsedSchema.executable_names)
                      ? parsedSchema.executable_names
                      : []
                  }
                  onChange={(next) => updateField("executable_names", next)}
                  placeholder={t(
                    "schema_studio_ph_exe_names",
                    "e.g. GameLauncher.exe / ExampleGame.app"
                  )}
                  addButtonLabel={t("add", "Add")}
                />
              </div>

              <div className="grid grid-cols-1 @[780px]:grid-cols-2 gap-3.5">
                <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2 min-w-0">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("schema_studio_exe_subdir", "Executable Subfolder")}
                  </label>
                  <input
                    type="text"
                    value={pathsObj.executable_subdir ?? ""}
                    onChange={(e) =>
                      updateNestedField("paths", "executable_subdir", e.target.value)
                    }
                    placeholder={t("schema_studio_ph_exe_subdir", "e.g. bin/x64 (Blank = Root)")}
                    className="h-10 min-w-0 glass-panel rounded-xl px-3.5 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>

                <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2 min-w-0">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("schema_studio_manifest_file", "Engine Manifest File")}
                  </label>
                  <input
                    type="text"
                    value={pathsObj.manifest_file ?? ""}
                    onChange={(e) => updateNestedField("paths", "manifest_file", e.target.value)}
                    placeholder={t(
                      "schema_studio_ph_manifest_file",
                      "load_manifest.cfg / loadorder.txt / (Blank = None)"
                    )}
                    className="h-10 min-w-0 glass-panel rounded-xl px-3.5 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>

                <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2 min-w-0">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("schema_studio_win_mod_dir", "Default Windows {Mods} Directory")}
                  </label>
                  <input
                    type="text"
                    value={pathsObj.default_mod_dir_windows ?? ""}
                    onChange={(e) =>
                      updateNestedField("paths", "default_mod_dir_windows", e.target.value)
                    }
                    placeholder="%USERPROFILE%/Documents/..."
                    className="h-10 min-w-0 glass-panel rounded-xl px-3.5 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>

                <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2 min-w-0">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("schema_studio_mac_mod_dir", "Default macOS {Mods} Directory")}
                  </label>
                  <input
                    type="text"
                    value={pathsObj.default_mod_dir_mac ?? ""}
                    onChange={(e) =>
                      updateNestedField("paths", "default_mod_dir_mac", e.target.value)
                    }
                    placeholder="~/Documents/..."
                    className="h-10 min-w-0 glass-panel rounded-xl px-3.5 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>

                <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2 min-w-0">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("schema_studio_linux_mod_dir", "Default Linux / Proton {Mods} Directory")}
                  </label>
                  <input
                    type="text"
                    value={pathsObj.default_mod_dir_linux ?? ""}
                    onChange={(e) =>
                      updateNestedField("paths", "default_mod_dir_linux", e.target.value)
                    }
                    placeholder="%USERPROFILE%/Documents/... or ~/.steam/steam/..."
                    className="h-10 min-w-0 glass-panel rounded-xl px-3.5 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>

                <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2 min-w-0">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("schema_studio_user_data_win", "Windows Saves & Data Folder")}
                  </label>
                  <input
                    type="text"
                    value={pathsObj.user_data_dir_windows ?? ""}
                    onChange={(e) =>
                      updateNestedField("paths", "user_data_dir_windows", e.target.value)
                    }
                    placeholder="%USERPROFILE%/Documents/My Games/..."
                    className="h-10 min-w-0 glass-panel rounded-xl px-3.5 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>

                <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2 min-w-0">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("schema_studio_user_data_mac", "macOS Saves & Data Folder")}
                  </label>
                  <input
                    type="text"
                    value={pathsObj.user_data_dir_mac ?? ""}
                    onChange={(e) =>
                      updateNestedField("paths", "user_data_dir_mac", e.target.value)
                    }
                    placeholder="~/Documents/..."
                    className="h-10 min-w-0 glass-panel rounded-xl px-3.5 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>

                <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2 min-w-0">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("schema_studio_user_data_linux", "Linux / Proton User Data / Saves Root")}
                  </label>
                  <input
                    type="text"
                    value={pathsObj.user_data_dir_linux ?? ""}
                    onChange={(e) =>
                      updateNestedField("paths", "user_data_dir_linux", e.target.value)
                    }
                    placeholder="%USERPROFILE%/Documents/... (Auto-maps to Proton pfx)"
                    className="h-10 min-w-0 glass-panel rounded-xl px-3.5 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 @[920px]:grid-cols-3 gap-3.5">
                <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-3 min-w-0">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("schema_studio_auto_scan_win", "Windows Auto-Discovery Paths")}
                  </label>
                  <StringListBuilder
                    layout="paths"
                    items={
                      Array.isArray(pathsObj.auto_scan_paths_windows)
                        ? pathsObj.auto_scan_paths_windows
                        : []
                    }
                    onChange={(next) =>
                      updateNestedField("paths", "auto_scan_paths_windows", next)
                    }
                    placeholder="C:/Program Files (x86)/Steam/steamapps/common/..."
                    addButtonLabel={t("add", "Add")}
                  />
                </div>

                <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-3 min-w-0">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("schema_studio_auto_scan_mac", "macOS Auto-Discovery Paths")}
                  </label>
                  <StringListBuilder
                    layout="paths"
                    items={
                      Array.isArray(pathsObj.auto_scan_paths_mac)
                        ? pathsObj.auto_scan_paths_mac
                        : []
                    }
                    onChange={(next) => updateNestedField("paths", "auto_scan_paths_mac", next)}
                    placeholder="/Applications/..."
                    addButtonLabel={t("add", "Add")}
                  />
                </div>

                <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-3 min-w-0">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("schema_studio_auto_scan_linux", "Linux / SteamOS Auto-Discovery Paths")}
                  </label>
                  <StringListBuilder
                    layout="paths"
                    items={
                      Array.isArray(pathsObj.auto_scan_paths_linux)
                        ? pathsObj.auto_scan_paths_linux
                        : []
                    }
                    onChange={(next) => updateNestedField("paths", "auto_scan_paths_linux", next)}
                    placeholder="~/.steam/steam/steamapps/common/..."
                    addButtonLabel={t("add", "Add")}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5">
                <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-3 min-w-0">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("schema_studio_wine_dll_overrides", "Proton / Wine DLL Overrides")}
                  </label>
                  <KeyValueMapBuilder
                    record={(() => {
                      const raw = parsedSchema.wine_dll_overrides;
                      if (Array.isArray(raw)) {
                        const out: Record<string, string> = {};
                        for (const item of raw) {
                          const s = String(item || "").trim();
                          if (!s) continue;
                          const eq = s.indexOf("=");
                          if (eq > 0) {
                            out[s.slice(0, eq).trim()] = s.slice(eq + 1).trim() || "n,b";
                          } else {
                            out[s] = "n,b";
                          }
                        }
                        return out;
                      }
                      return raw && typeof raw === "object" ? raw : {};
                    })()}
                    onChange={(next) => updateField("wine_dll_overrides", next)}
                    keyPlaceholder={t("schema_studio_ph_dll_name", "e.g. proxy_loader")}
                    valPlaceholder={t("schema_studio_ph_dll_mode", "n,b")}
                  />
                </div>

                <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-3 min-w-0">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("schema_studio_log_subdirs", "Engine Log & Crash Subdirectories")}
                  </label>
                  <StringListBuilder
                    layout="paths"
                    items={Array.isArray(parsedSchema.log_subdirs) ? parsedSchema.log_subdirs : []}
                    onChange={(next) => updateField("log_subdirs", next)}
                    placeholder={t("schema_studio_ph_log_subdirs", "e.g. logs / crashes / scripts/logs")}
                    addButtonLabel={t("add", "Add")}
                  />
                </div>
              </div>

              <SchemaToggleRow
                label={t("schema_studio_discover_workshop", "Discover Subscribed Steam Workshop {Mods} Read-Only")}
                description={t(
                  "schema_studio_discover_workshop_desc",
                  "Merges Steam Workshop content into Load Order manifests and Conflict Radar without copying files into the {Vault}."
                )}
                checked={Boolean(pathsObj.discover_steam_workshop)}
                onChange={(val) => updateNestedField("paths", "discover_steam_workshop", val)}
              />
            </div>
          </UniversalGroup>

          <UniversalGroup
            title={`${t(
              "schema_studio_sec_external_tools",
              "External Launchers & Script Extenders"
            )} (${externalToolsArr.length})`}
            icon={t("icon_rocket_launch", "rocket_launch")}
            headerAction={
              <ActionButton
                variant="accent"
                icon={t("icon_add", "add")}
                onClick={() => {
                  const nextTool = {
                    id: `extender_${externalToolsArr.length + 1}`,
                    label: t("schema_studio_default_tool_label", "Script Extender Loader"),
                    role: "script_extender",
                    executable: "",
                    args: [],
                    auto_launch: true,
                  };
                  updateField("external_tools", [...externalToolsArr, nextTool]);
                }}
                className="!px-3.5 !py-1.5 !text-[10px] !rounded-xl"
              >
                {t("schema_studio_add_external_tool", "Add External Tool")}
              </ActionButton>
            }
          >
            <div className="flex flex-col gap-3.5 w-full">
              <p className="text-xs font-medium text-[var(--subtext)] opacity-85 leading-relaxed">
                {t(
                  "schema_studio_external_tools_desc",
                  "Register optional script extenders or companion utilities (relative to the game root). When Auto-Launch is enabled and the executable is detected on disk, Sanctuary OS boots the game through it automatically."
                )}
              </p>

              {externalToolsArr.length > 0 && (
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 w-full">
                  {externalToolsArr.map((tool: any, idx: any) => (
                    <div
                      key={`${tool.id || idx}-${idx}`}
                      className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-3 min-w-0"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-black text-[var(--accent)] font-mono truncate">
                          {`#${idx + 1} • ${tool.id || "tool"}`}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            updateField(
                              "external_tools",
                              externalToolsArr.filter((_: any, i: any) => i !== idx)
                            )
                          }
                          className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--subtext)] hover:text-[var(--danger)] transition-colors cursor-pointer shrink-0"
                        >
                          <span className="material-symbols-outlined !text-[16px]">
                            {t("icon_delete", "delete")}
                          </span>
                          <HoverTooltip title={t("delete", "Delete")} />
                        </button>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div className="flex flex-col gap-1 min-w-0">
                          <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                            {t("schema_studio_tool_id", "Tool ID")}
                          </label>
                          <input
                            type="text"
                            value={tool.id ?? ""}
                            onChange={(e) => {
                              const next = [...externalToolsArr];
                              next[idx] = { ...tool, id: e.target.value };
                              updateField("external_tools", next);
                            }}
                            placeholder="script_extender"
                            className="h-9 min-w-0 glass-panel rounded-xl px-3 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                          />
                        </div>

                        <div className="flex flex-col gap-1 min-w-0">
                          <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                            {t("schema_studio_cat_label", "Display Label")}
                          </label>
                          <input
                            type="text"
                            value={tool.label ?? tool.name ?? ""}
                            onChange={(e) => {
                              const next = [...externalToolsArr];
                              next[idx] = { ...tool, label: e.target.value };
                              updateField("external_tools", next);
                            }}
                            placeholder="Script Extender Loader"
                            className="h-9 min-w-0 glass-panel rounded-xl px-3 text-xs font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                          />
                        </div>

                        <div className="flex flex-col gap-1 min-w-0">
                          <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                            {t("role", "Role")}
                          </label>
                          <CustomDropdown
                            disableTint={true}
                            value={tool.role || tool.type || "script_extender"}
                            onChange={(v: string[]) => {
                              const next = [...externalToolsArr];
                              next[idx] = { ...tool, role: v[0] || "script_extender" };
                              updateField("external_tools", next);
                            }}
                            options={[
                              {
                                id: "script_extender",
                                label: t(
                                  "schema_studio_tool_role_extender",
                                  "Script Extender / Hook Launcher"
                                ),
                              },
                              {
                                id: "utility",
                                label: t(
                                  "schema_studio_tool_role_utility",
                                  "Companion Modding Utility"
                                ),
                              },
                            ]}
                          />
                        </div>

                        <div className="flex flex-col gap-1 min-w-0">
                          <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                            {t("schema_studio_tool_exe", "Executable Relative Path")}
                          </label>
                          <input
                            type="text"
                            value={tool.executable ?? tool.exe ?? tool.path ?? ""}
                            onChange={(e) => {
                              const next = [...externalToolsArr];
                              next[idx] = { ...tool, executable: e.target.value };
                              updateField("external_tools", next);
                            }}
                            placeholder="e.g. extender_loader.exe"
                            className="h-10 min-w-0 glass-panel rounded-xl px-3 text-xs font-mono font-bold text-[var(--accent)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                          />
                        </div>
                      </div>

                      <div className="flex flex-col gap-1.5 min-w-0">
                        <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                          {t("schema_studio_tool_args", "Launch Arguments (Optional)")}
                        </label>
                        <StringListBuilder
                          items={
                            Array.isArray(tool.args)
                              ? tool.args
                              : typeof tool.args === "string" && tool.args.trim()
                                ? tool.args.trim().split(/\s+/)
                                : []
                          }
                          onChange={(nextArgs) => {
                            const next = [...externalToolsArr];
                            next[idx] = { ...tool, args: nextArgs };
                            updateField("external_tools", next);
                          }}
                          placeholder="e.g. --skip-intro"
                          addButtonLabel={t("add", "Add")}
                        />
                      </div>

                      <SchemaToggleRow
                        label={t(
                          "schema_studio_tool_auto_launch",
                          "Use as Primary Game Launcher When Present"
                        )}
                        checked={Boolean(
                          tool.auto_launch ?? tool.use_as_launcher ?? tool.is_script_extender
                        )}
                        onChange={(val) => {
                          const next = [...externalToolsArr];
                          next[idx] = { ...tool, auto_launch: val };
                          updateField("external_tools", next);
                        }}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          </UniversalGroup>

          {(() => {
            const reqFrameworksArr: any[] = Array.isArray(parsedSchema.required_frameworks)
              ? parsedSchema.required_frameworks
              : [];
            const acGuard =
              parsedSchema.anticheat_guard &&
              typeof parsedSchema.anticheat_guard === "object"
                ? parsedSchema.anticheat_guard
                : null;
            const updateAcGuard = (patch: Record<string, any>) => {
              const base = acGuard || {
                provider: "AntiCheat",
                detect_paths: [],
                offline_safe_executables: [],
                offline_launch_args: [],
                block_when_root_dirty: true,
              };
              updateField("anticheat_guard", { ...base, ...patch });
            };

            return (
              <>
                <UniversalGroup
                  title={`${t(
                    "schema_studio_sec_required_frameworks",
                    "Required Engine Frameworks & Hook Loaders"
                  )} (${reqFrameworksArr.length})`}
                  icon={t("icon_extension", "extension")}
                  headerAction={
                    <ActionButton
                      variant="accent"
                      icon={t("icon_add", "add")}
                      onClick={() => {
                        const nextFw = {
                          id: `framework_${reqFrameworksArr.length + 1}`,
                          label: t("schema_studio_default_fw_label", "Core Script / VFS Loader"),
                          required_when_extensions: [],
                          detect_any_paths: [],
                          download_url: "",
                          version_sensitive: true,
                        };
                        updateField("required_frameworks", [...reqFrameworksArr, nextFw]);
                      }}
                      className="!px-3.5 !py-1.5 !text-[10px] !rounded-xl"
                    >
                      {t("schema_studio_add_framework", "Add Framework")}
                    </ActionButton>
                  }
                >
                  <div className="flex flex-col gap-3.5 w-full">
                    <p className="text-xs font-medium text-[var(--subtext)] opacity-85 leading-relaxed">
                      {t(
                        "schema_studio_required_frameworks_desc",
                        "Declarative preflight checks for external hook loaders, ASI/DLL proxies, or loose-VFS frameworks required when specific {Mod} extensions are present."
                      )}
                    </p>
                    {reqFrameworksArr.length > 0 && (
                      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 w-full">
                        {reqFrameworksArr.map((fw: any, fIdx: number) => {
                          const updateFw = (patch: Record<string, any>) => {
                            const next = [...reqFrameworksArr];
                            next[fIdx] = { ...fw, ...patch };
                            updateField("required_frameworks", next);
                          };
                          return (
                            <div
                              key={`${fw.id || fIdx}-${fIdx}`}
                              className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-3 min-w-0"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-black text-[var(--accent)] font-mono truncate">
                                  {`#${fIdx + 1} • ${fw.id || "framework"}`}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateField(
                                      "required_frameworks",
                                      reqFrameworksArr.filter((_: any, i: number) => i !== fIdx)
                                    )
                                  }
                                  className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--subtext)] hover:text-[var(--danger)] transition-colors cursor-pointer shrink-0"
                                >
                                  <span className="material-symbols-outlined !text-[16px]">
                                    {t("icon_delete", "delete")}
                                  </span>
                                  <HoverTooltip title={t("delete", "Delete")} />
                                </button>
                              </div>

                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                <div className="flex flex-col gap-1 min-w-0">
                                  <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                                    {t("schema_studio_fw_id", "Framework ID")}
                                  </label>
                                  <input
                                    type="text"
                                    value={fw.id ?? ""}
                                    onChange={(e) => updateFw({ id: e.target.value })}
                                    placeholder="core_loader"
                                    className="h-9 min-w-0 glass-panel rounded-xl px-3 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                                  />
                                </div>
                                <div className="flex flex-col gap-1 min-w-0">
                                  <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                                    {t("schema_studio_cat_label", "Display Label")}
                                  </label>
                                  <input
                                    type="text"
                                    value={fw.label ?? ""}
                                    onChange={(e) => updateFw({ label: e.target.value })}
                                    placeholder="Script & VFS Hook Loader"
                                    className="h-9 min-w-0 glass-panel rounded-xl px-3 text-xs font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                                  />
                                </div>
                              </div>

                              <div className="flex flex-col gap-1.5 min-w-0">
                                <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                                  {t("schema_studio_fw_req_exts", "Required When {Mod} Extensions Present")}
                                </label>
                                <StringListBuilder
                                  items={
                                    Array.isArray(fw.required_when_extensions)
                                      ? fw.required_when_extensions
                                      : []
                                  }
                                  onChange={(nextExts) =>
                                    updateFw({ required_when_extensions: nextExts })
                                  }
                                  placeholder=".dll / .asi / .bin"
                                  addButtonLabel={t("add", "Add")}
                                />
                              </div>

                              <div className="flex flex-col gap-1.5 min-w-0">
                                <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                                  {t("schema_studio_fw_detect_paths", "Detection Relative Paths (Any Match)")}
                                </label>
                                <StringListBuilder
                                  layout="paths"
                                  items={
                                    Array.isArray(fw.detect_any_paths) ? fw.detect_any_paths : []
                                  }
                                  onChange={(nextPaths) => updateFw({ detect_any_paths: nextPaths })}
                                  placeholder="loader.dll / bin/x64/plugins"
                                  addButtonLabel={t("add", "Add")}
                                />
                              </div>

                              <div className="flex flex-col gap-1 min-w-0">
                                <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                                  {t("schema_studio_fw_url", "Reference / Download URL (Optional)")}
                                </label>
                                <input
                                  type="text"
                                  value={fw.download_url ?? ""}
                                  onChange={(e) =>
                                    updateFw({
                                      download_url: e.target.value ? e.target.value : undefined,
                                    })
                                  }
                                  placeholder="https://..."
                                  className="h-9 min-w-0 glass-panel rounded-xl px-3 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                                />
                              </div>

                              <SchemaToggleRow
                                label={t(
                                  "schema_studio_fw_ver_sensitive",
                                  "Patch-Version Sensitive Binary Hook"
                                )}
                                checked={Boolean(fw.version_sensitive)}
                                onChange={(val) => updateFw({ version_sensitive: val })}
                              />
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </UniversalGroup>

                <UniversalGroup
                  title={t(
                    "schema_studio_sec_anticheat_guard",
                    "Anti-Cheat Dirty-Root Interlock & Offline Guard"
                  )}
                  icon={t("icon_gpp_maybe", "gpp_maybe")}
                >
                  <div className="flex flex-col gap-3.5 w-full">
                    <SchemaToggleRow
                      label={t(
                        "schema_studio_ac_enable",
                        "Enable Anti-Cheat Dirty-Root Launch Protection"
                      )}
                      description={t(
                        "schema_studio_ac_enable_desc",
                        "Prevents online anti-cheat game launches when native code hooks (.dll / .asi / .so / .dylib) exist in the game root unless offline launch args or an offline launcher are configured—or offers 1-click Pure Vanilla Disarm."
                      )}
                      checked={Boolean(acGuard)}
                      onChange={(enabled) => {
                        if (!enabled) {
                          updateField("anticheat_guard", null);
                        } else {
                          updateAcGuard({ block_when_root_dirty: true });
                        }
                      }}
                    />

                    {acGuard && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 pt-1">
                        <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-1.5 min-w-0">
                          <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                            {t("schema_studio_ac_provider", "Anti-Cheat Provider Label")}
                          </label>
                          <input
                            type="text"
                            value={acGuard.provider ?? ""}
                            onChange={(e) => updateAcGuard({ provider: e.target.value })}
                            placeholder="BattlEye / EasyAntiCheat"
                            className="h-10 min-w-0 glass-panel rounded-xl px-3.5 text-xs font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                          />
                        </div>

                        <SchemaToggleRow
                          label={t(
                            "schema_studio_ac_block_dirty",
                            "Hard-Block Online Launch When Root Is Dirty"
                          )}
                          checked={acGuard.block_when_root_dirty !== false}
                          onChange={(val) => updateAcGuard({ block_when_root_dirty: val })}
                        />

                        <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2.5 min-w-0">
                          <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                            {t("schema_studio_ac_detect_paths", "Anti-Cheat Detection Marker Paths")}
                          </label>
                          <StringListBuilder
                            layout="paths"
                            items={
                              Array.isArray(acGuard.detect_paths) ? acGuard.detect_paths : []
                            }
                            onChange={(nextPaths) => updateAcGuard({ detect_paths: nextPaths })}
                            placeholder="BattlEye / EasyAntiCheat"
                            addButtonLabel={t("add", "Add")}
                          />
                        </div>

                        <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2.5 min-w-0">
                          <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                            {t("schema_studio_ac_offline_args", "Auto-Injected Offline Launch Arguments")}
                          </label>
                          <StringListBuilder
                            items={
                              Array.isArray(acGuard.offline_launch_args)
                                ? acGuard.offline_launch_args
                                : []
                            }
                            onChange={(nextArgs) =>
                              updateAcGuard({ offline_launch_args: nextArgs })
                            }
                            placeholder="-nobattleye / -eac-nop-loaded"
                            addButtonLabel={t("add", "Add")}
                          />
                        </div>

                        <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2.5 min-w-0 md:col-span-2">
                          <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                            {t(
                              "schema_studio_ac_offline_exes",
                              "Offline-Safe Replacement Executables (Bypass Block)"
                            )}
                          </label>
                          <StringListBuilder
                            items={
                              Array.isArray(acGuard.offline_safe_executables)
                                ? acGuard.offline_safe_executables
                                : []
                            }
                            onChange={(nextExes) =>
                              updateAcGuard({ offline_safe_executables: nextExes })
                            }
                            placeholder="offline_mod_launcher.exe"
                            addButtonLabel={t("add", "Add")}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </UniversalGroup>
              </>
            );
          })()}

          <UniversalGroup
            title={t("schema_studio_sec_constraints", "Engine Safeguards & Vanilla Safety")}
            icon={t("icon_shield", "shield")}
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 w-full">
              <SchemaToggleRow
                label={t(
                  "schema_studio_shared_vanilla",
                  "{Mods} Folder Shared With Vanilla Files"
                )}
                description={t(
                  "schema_studio_shared_vanilla_clean_desc",
                  "Protects untouched vanilla game files when deploying directly into shared engine or root directories."
                )}
                checked={Boolean(constraintsObj.mods_dir_is_shared_with_vanilla)}
                onChange={(val) =>
                  updateNestedField("constraints", "mods_dir_is_shared_with_vanilla", val)
                }
              />

              <SchemaToggleRow
                label={t("schema_studio_preserve_folders", "Preserve Archive Subfolders")}
                description={t(
                  "schema_studio_preserve_folders_clean_desc",
                  "Keeps internal archive paths (such as meshes/, textures/, plugins/, or scripts/) intact on import."
                )}
                checked={Boolean(constraintsObj.preserve_archive_folder_structure)}
                onChange={(val) =>
                  updateNestedField("constraints", "preserve_archive_folder_structure", val)
                }
              />

              <SchemaToggleRow
                label={t("schema_studio_wrap_loose", "Auto-Folder Loose {Mod} Files")}
                description={t(
                  "schema_studio_wrap_loose_desc",
                  "Organizes loose files in the {Vault} root into named folders."
                )}
                checked={Boolean(constraintsObj.wrap_loose_files_in_folders)}
                onChange={(val) =>
                  updateNestedField("constraints", "wrap_loose_files_in_folders", val)
                }
              />

              <SchemaToggleRow
                label={t("schema_studio_script_unzip", "Check Nested Script Archives")}
                description={t(
                  "schema_studio_script_unzip_desc",
                  "Flags nested script archives that must be extracted to load in-engine."
                )}
                checked={Boolean(constraintsObj.requires_script_unzipping)}
                onChange={(val) =>
                  updateNestedField("constraints", "requires_script_unzipping", val)
                }
              />

              <SchemaToggleRow
                label={t(
                  "schema_studio_storefront_launcher",
                  "Requires Storefront / Publisher Launcher Handoff"
                )}
                description={t(
                  "schema_studio_storefront_launcher_desc",
                  "Routes ignition through Steam (-applaunch), Epic Games Store, or the primary launcher bootstrapper executable instead of spawning a raw inner binary directly."
                )}
                checked={Boolean(constraintsObj.requires_storefront_launcher)}
                onChange={(val) =>
                  updateNestedField("constraints", "requires_storefront_launcher", val)
                }
              />

              <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col sm:flex-row sm:items-center justify-between gap-3 md:col-span-2">
                <div className="flex flex-col gap-0.5 min-w-0">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("schema_studio_max_depth", "Max Subfolder Depth")}
                  </label>
                  <span className="text-[10px] font-medium text-[var(--subtext)] opacity-75">
                    {t(
                      "schema_studio_max_depth_hint",
                      "Set 0 for unlimited subfolder recursion, or specify a maximum folder depth limit."
                    )}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <GlassNumberInput
                    value={constraintsObj.max_folder_depth ?? 0}
                    min={0}
                    max={32}
                    onChange={(val) =>
                      updateNestedField(
                        "constraints",
                        "max_folder_depth",
                        val <= 0 ? null : val
                      )
                    }
                    className="w-[160px]"
                  />
                  {constraintsObj.max_folder_depth == null && (
                    <span className="px-2.5 py-1 rounded-lg bg-transparent border border-[color-mix(in_srgb,var(--accent)_40%,transparent)] text-[10px] font-black uppercase tracking-wider text-[var(--accent)]">
                      {t("schema_studio_unlimited", "Unlimited")}
                    </span>
                  )}
                </div>
              </div>

              <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col sm:flex-row sm:items-center justify-between gap-3 md:col-span-2">
                <div className="flex flex-col gap-0.5 min-w-0">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("schema_studio_max_nested_arch", "Nested Archive Unpack Depth")}
                  </label>
                  <span className="text-[10px] font-medium text-[var(--subtext)] opacity-75">
                    {t(
                      "schema_studio_max_nested_arch_hint",
                      "Recursively unpacks nested container archives up to this depth during intake while keeping native script archives intact."
                    )}
                  </span>
                </div>
                <GlassNumberInput
                  value={constraintsObj.max_nested_archive_depth ?? 0}
                  min={0}
                  max={5}
                  onChange={(val) =>
                    updateNestedField("constraints", "max_nested_archive_depth", val <= 0 ? 0 : val)
                  }
                  className="w-[160px] shrink-0"
                />
              </div>

              <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-3 min-w-0 md:col-span-2">
                <div className="flex flex-col gap-0.5">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("schema_studio_max_depth_by_ext", "Max Subfolder Depth by File Extension")}
                  </label>
                  <span className="text-[10px] font-medium text-[var(--subtext)] opacity-75">
                    {t(
                      "schema_studio_max_depth_by_ext_desc",
                      "Enforces per-extension subfolder depth caps across intake staging and live deployment."
                    )}
                  </span>
                </div>
                <KeyValueMapBuilder
                  record={(() => {
                    const rawMap =
                      constraintsObj.max_depth_by_extension &&
                      typeof constraintsObj.max_depth_by_extension === "object"
                        ? constraintsObj.max_depth_by_extension
                        : {};
                    const strMap: Record<string, string> = {};
                    for (const [k, v] of Object.entries(rawMap)) {
                      strMap[k] = String(v ?? 0);
                    }
                    return strMap;
                  })()}
                  onChange={(nextMap) => {
                    const numericMap: Record<string, number> = {};
                    for (const [k, v] of Object.entries(nextMap)) {
                      const cleanKey = k.trim();
                      const n = Number(v);
                      if (cleanKey && Number.isFinite(n) && n >= 0) {
                        numericMap[cleanKey] = Math.round(n);
                      }
                    }
                    updateNestedField("constraints", "max_depth_by_extension", numericMap);
                  }}
                  keyPlaceholder={t("schema_studio_ph_depth_ext", "e.g. .script")}
                  valPlaceholder={t("schema_studio_ph_depth_val", "1")}
                />
              </div>

              <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2 min-w-0">
                <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                  {t("schema_studio_mod_unit_mode", "{Mod} Packaging Unit Mode")}
                </label>
                <CustomDropdown
                  disableTint={true}
                  value={parsedSchema.mod_unit_mode ?? "file"}
                  onChange={(v: string[]) =>
                    updateField("mod_unit_mode", v[0] || "file")
                  }
                  options={[
                    {
                      id: "file",
                      label: t("schema_studio_unit_mode_file", "Individual {Mod} Files"),
                    },
                    {
                      id: "folder",
                      label: t("schema_studio_unit_mode_folder", "Cohesive Folder Units"),
                    },
                    {
                      id: "auto",
                      label: t("schema_studio_unit_mode_auto", "Auto-Detect Marker Folders"),
                    },
                  ]}
                />
              </div>

              <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2 min-w-0">
                <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                  {t("schema_studio_mod_unit_markers", "Folder Unit Marker Files")}
                </label>
                <StringListBuilder
                  layout="paths"
                  items={
                    Array.isArray(parsedSchema.mod_unit_markers)
                      ? parsedSchema.mod_unit_markers
                      : []
                  }
                  onChange={(next) => updateField("mod_unit_markers", next)}
                  placeholder={t("schema_studio_ph_unit_markers", "e.g. manifest.json / mod.manifest")}
                  addButtonLabel={t("add", "Add")}
                />
              </div>

              {(() => {
                const metaExt =
                  parsedSchema.mod_metadata_extractor &&
                  typeof parsedSchema.mod_metadata_extractor === "object"
                    ? parsedSchema.mod_metadata_extractor
                    : {};
                const updateMetaExt = (patch: Record<string, any>) =>
                  updateField("mod_metadata_extractor", { ...metaExt, ...patch });
                return (
                  <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-3.5 min-w-0 md:col-span-2">
                    <div className="flex flex-col gap-0.5">
                      <span className="text-[10px] font-black uppercase tracking-widest text-[var(--accent)]">
                        {t("schema_studio_meta_extractor", "{Mod} Metadata & Master Header Extractor")}
                      </span>
                      <span className="text-[11px] font-medium text-[var(--subtext)] opacity-80">
                        {t(
                          "schema_studio_meta_extractor_desc",
                          "Declarative manifest files, JSON/XML/INI keys, and binary master header mode used by the DAG load-order solver."
                        )}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div className="flex flex-col gap-1.5 min-w-0">
                        <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                          {t("schema_studio_meta_manifest_files", "Manifest Filenames")}
                        </label>
                        <StringListBuilder
                          layout="paths"
                          items={Array.isArray(metaExt.manifest_files) ? metaExt.manifest_files : []}
                          onChange={(next) => updateMetaExt({ manifest_files: next })}
                          placeholder={t("schema_studio_ph_meta_manifests", "e.g. manifest.json / info.json / mod.xml")}
                          addButtonLabel={t("add", "Add")}
                        />
                      </div>

                      <div className="flex flex-col gap-1.5 min-w-0">
                        <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                          {t("schema_studio_meta_binary_hdr", "Binary Master Header Mode")}
                        </label>
                        <CustomDropdown
                          disableTint={true}
                          value={metaExt.binary_master_header ?? "none"}
                          onChange={(v: string[]) => {
                            const picked = v[0] || "none";
                            updateMetaExt({
                              binary_master_header: picked === "none" ? undefined : picked,
                            });
                          }}
                          options={[
                            { id: "none", label: t("none", "None") },
                            { id: "tes4", label: t("schema_studio_hdr_chunk24", "24-Byte Binary Record Header") },
                            { id: "tes4_20", label: t("schema_studio_hdr_chunk20", "20-Byte Legacy Record Header") },
                            { id: "tes3", label: t("schema_studio_hdr_chunk16", "16-Byte Record Header") },
                          ]}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      {[
                        ["id_key", t("schema_studio_meta_id_key", "ID Key"), t("schema_studio_ph_meta_id", "id")],
                        ["name_key", t("schema_studio_meta_name_key", "Name Key"), t("schema_studio_ph_meta_name", "name")],
                        ["version_key", t("schema_studio_meta_ver_key", "Version Key"), t("schema_studio_ph_meta_ver", "version")],
                        ["uuid_key", t("schema_studio_meta_uuid_key", "UUID Key"), t("schema_studio_ph_meta_uuid", "uuid")],
                        ["author_key", t("schema_studio_meta_author_key", "Author Key"), t("schema_studio_ph_meta_author", "author")],
                        ["dependencies_key", t("schema_studio_meta_deps_key", "Dependencies Key"), t("schema_studio_ph_meta_deps", "dependencies")],
                        ["load_before_key", t("schema_studio_meta_before_key", "Load Before Key"), t("schema_studio_ph_meta_before", "loadBefore")],
                        ["load_after_key", t("schema_studio_meta_after_key", "Load After Key"), t("schema_studio_ph_meta_after", "loadAfter")],
                      ].map(([fieldKey, labelText, phText]) => (
                        <div key={fieldKey} className="flex flex-col gap-1 min-w-0">
                          <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] truncate">
                            {labelText}
                          </label>
                          <input
                            type="text"
                            value={metaExt[fieldKey] ?? ""}
                            onChange={(e) =>
                              updateMetaExt({
                                [fieldKey]: e.target.value ? e.target.value : undefined,
                              })
                            }
                            placeholder={phText}
                            className="h-9 min-w-0 glass-panel rounded-xl px-3 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}
            </div>
          </UniversalGroup>

          {(() => {
            const artifactGroups: any[] = Array.isArray(parsedSchema.artifact_groups)
              ? parsedSchema.artifact_groups
              : [];
            const previewExtractors: any[] = Array.isArray(parsedSchema.preview_extractors)
              ? parsedSchema.preview_extractors
              : [];
            return (
              <UniversalGroup
                title={t("schema_studio_sec_groups_previews", "Artifact Bundles & Embedded Thumbnails")}
                icon={t("icon_collections", "collections")}
              >
                <div className="flex flex-col gap-4 w-full">
                  <div className="flex flex-col gap-3">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex flex-col gap-0.5">
                        <span className="text-xs font-black uppercase tracking-wider text-[var(--text)]">
                          {t("schema_studio_artifact_groups", "Multi-File Artifact Grouping Rules")}
                        </span>
                        <span className="text-[11px] font-medium text-[var(--subtext)] opacity-80">
                          {t(
                            "schema_studio_artifact_groups_desc",
                            "Groups multi-file sidecar bundles sharing a hex resource ID or filename stem into a single cohesive {Vault} unit."
                          )}
                        </span>
                      </div>
                      <ActionButton
                        variant="glass"
                        icon={t("icon_add", "add")}
                        onClick={() =>
                          updateField("artifact_groups", [
                            ...artifactGroups,
                            {
                              id: `bundle_${artifactGroups.length + 1}`,
                              label: t("schema_studio_default_group_label", "Bundle Group"),
                              extensions: [],
                              key_strategy: "shared_hex_stem",
                            },
                          ])
                        }
                        className="!px-3.5 !py-1.5 !text-[10px] !rounded-xl"
                      >
                        {t("schema_studio_add_group_rule", "Add Group Rule")}
                      </ActionButton>
                    </div>
                    {artifactGroups.length > 0 && (
                      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5">
                        {artifactGroups.map((grp: any, gIdx: number) => {
                          const updateGrp = (patch: Record<string, any>) => {
                            const next = [...artifactGroups];
                            next[gIdx] = { ...grp, ...patch };
                            updateField("artifact_groups", next);
                          };
                          return (
                            <div
                              key={`grp_${gIdx}`}
                              className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2.5 min-w-0"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-black font-mono text-[var(--accent)] truncate">
                                  {`#${gIdx + 1} • ${grp.id || "bundle"}`}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateField(
                                      "artifact_groups",
                                      artifactGroups.filter((_: any, i: number) => i !== gIdx)
                                    )
                                  }
                                  className="w-8 h-8 shrink-0 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:border-[var(--danger)] flex items-center justify-center text-[var(--subtext)] hover:text-[var(--danger)] cursor-pointer transition-all"
                                >
                                  <span className="material-symbols-outlined !text-[15px]">
                                    {t("icon_delete", "delete")}
                                  </span>
                                  <HoverTooltip title={t("delete", "Delete")} />
                                </button>
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <input
                                  type="text"
                                  value={grp.id ?? ""}
                                  onChange={(e) => updateGrp({ id: e.target.value })}
                                  placeholder="bundle_rule"
                                  className="h-9 min-w-0 glass-panel rounded-xl px-3 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                                />
                                <CustomDropdown
                                  disableTint={true}
                                  value={grp.key_strategy ?? "shared_hex_stem"}
                                  onChange={(v: string[]) =>
                                    updateGrp({ key_strategy: v[0] || "shared_hex_stem" })
                                  }
                                  options={[
                                    {
                                      id: "shared_hex_stem",
                                      label: t("schema_studio_grp_hex_stem", "Shared Hex ID Stem"),
                                    },
                                    {
                                      id: "shared_stem",
                                      label: t("schema_studio_grp_stem", "Shared Filename Stem"),
                                    },
                                  ]}
                                />
                              </div>
                              <StringListBuilder
                                items={Array.isArray(grp.extensions) ? grp.extensions : []}
                                onChange={(nextExts) => updateGrp({ extensions: nextExts })}
                                placeholder={t("schema_studio_ph_group_exts", "e.g. .item / .bpi")}
                                addButtonLabel={t("add", "Add")}
                              />
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-col gap-3 pt-2 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)]">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex flex-col gap-0.5">
                        <span className="text-xs font-black uppercase tracking-wider text-[var(--text)]">
                          {t("schema_studio_preview_extractors", "Embedded Binary Preview Extractors")}
                        </span>
                        <span className="text-[11px] font-medium text-[var(--subtext)] opacity-80">
                          {t(
                            "schema_studio_preview_extractors_desc",
                            "Extracts embedded PNG or JPEG thumbnails from binary containers and caches them for local {Vault} tiles."
                          )}
                        </span>
                      </div>
                      <ActionButton
                        variant="glass"
                        icon={t("icon_add", "add")}
                        onClick={() =>
                          updateField("preview_extractors", [
                            ...previewExtractors,
                            {
                              id: `preview_${previewExtractors.length + 1}`,
                              extensions: [],
                              container_magic: "",
                              scan_embedded_png_jpeg: true,
                              max_scan_bytes: 8388608,
                            },
                          ])
                        }
                        className="!px-3.5 !py-1.5 !text-[10px] !rounded-xl"
                      >
                        {t("schema_studio_add_preview_extractor", "Add Preview Extractor")}
                      </ActionButton>
                    </div>
                    {previewExtractors.length > 0 && (
                      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5">
                        {previewExtractors.map((extRule: any, pIdx: number) => {
                          const updatePrev = (patch: Record<string, any>) => {
                            const next = [...previewExtractors];
                            next[pIdx] = { ...extRule, ...patch };
                            updateField("preview_extractors", next);
                          };
                          return (
                            <div
                              key={`prev_${pIdx}`}
                              className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2.5 min-w-0"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-black font-mono text-[var(--accent)] truncate">
                                  {`#${pIdx + 1} • ${extRule.id || "preview"}`}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateField(
                                      "preview_extractors",
                                      previewExtractors.filter((_: any, i: number) => i !== pIdx)
                                    )
                                  }
                                  className="w-8 h-8 shrink-0 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:border-[var(--danger)] flex items-center justify-center text-[var(--subtext)] hover:text-[var(--danger)] cursor-pointer transition-all"
                                >
                                  <span className="material-symbols-outlined !text-[15px]">
                                    {t("icon_delete", "delete")}
                                  </span>
                                  <HoverTooltip title={t("delete", "Delete")} />
                                </button>
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <input
                                  type="text"
                                  value={extRule.id ?? ""}
                                  onChange={(e) => updatePrev({ id: e.target.value })}
                                  placeholder="thumb_extractor"
                                  className="h-9 min-w-0 glass-panel rounded-xl px-3 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                                />
                                <input
                                  type="text"
                                  value={extRule.container_magic ?? ""}
                                  onChange={(e) => updatePrev({ container_magic: e.target.value })}
                                  placeholder={t("schema_studio_ph_magic_ascii", "Magic header (e.g. BINM or hex:...)")}
                                  className="h-9 min-w-0 glass-panel rounded-xl px-3 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                                />
                              </div>
                              <StringListBuilder
                                items={Array.isArray(extRule.extensions) ? extRule.extensions : []}
                                onChange={(nextExts) => updatePrev({ extensions: nextExts })}
                                placeholder={t("schema_studio_ph_preview_exts", "e.g. .binmod")}
                                addButtonLabel={t("add", "Add")}
                              />
                              <SchemaToggleRow
                                label={t("schema_studio_scan_png_jpeg", "Scan Raw & Zlib Streams for Embedded PNG/JPEG")}
                                checked={extRule.scan_embedded_png_jpeg !== false}
                                onChange={(val) => updatePrev({ scan_embedded_png_jpeg: val })}
                              />
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              </UniversalGroup>
            );
          })()}

          <UniversalGroup
            title={t("schema_studio_sec_version_dlc", "Version & DLC Detection")}
            icon={t("icon_verified", "verified")}
          >
            <div className="flex flex-col gap-4 w-full">
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
                <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2 min-w-0">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("schema_studio_ver_method", "Version Source")}
                  </label>
                  <CustomDropdown
                    disableTint={true}
                    value={versionExtObj.method ?? "none"}
                    onChange={(v: string[]) => {
                      const picked = v[0] || "none";
                      updateNestedField(
                        "version_extraction",
                        "method",
                        picked === "none" ? null : picked
                      );
                    }}
                    options={[
                      {
                        id: "none",
                        label: t("none", "None"),
                      },
                      {
                        id: "pe_header",
                        label: t(
                          "schema_studio_ver_method_pe",
                          "Executable Header + Text Fallback"
                        ),
                      },
                      {
                        id: "ini_key",
                        label: t("schema_studio_ver_method_ini", "INI / Config Key"),
                      },
                      {
                        id: "json_key",
                        label: t("schema_studio_ver_method_json", "JSON Property Key"),
                      },
                      {
                        id: "plain_text",
                        label: t("schema_studio_ver_method_text", "Plain Text / Version File"),
                      },
                      {
                        id: "xml_tag",
                        label: t("schema_studio_ver_method_xml", "XML / Plist Tag"),
                      },
                      {
                        id: "regex",
                        label: t("schema_studio_ver_method_regex", "Regex Capture Pattern"),
                      },
                    ]}
                  />
                </div>

                <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2 min-w-0">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("schema_studio_ver_rel_path", "Version File Path")}
                  </label>
                  <input
                    type="text"
                    value={versionExtObj.relative_path ?? ""}
                    onChange={(e) =>
                      updateNestedField("version_extraction", "relative_path", e.target.value)
                    }
                    placeholder={t("schema_studio_ph_ver_rel_path", "e.g. bin/x64/EngineVersion.ini")}
                    className="h-10 min-w-0 glass-panel rounded-xl px-3.5 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                  />
                </div>

                <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2 min-w-0">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("schema_studio_ver_line_prefix", "Version Key Prefix")}
                  </label>
                  <input
                    type="text"
                    value={versionExtObj.line_prefix ?? ""}
                    onChange={(e) =>
                      updateNestedField("version_extraction", "line_prefix", e.target.value)
                    }
                    placeholder={t("schema_studio_ph_ver_line_prefix", "e.g. gameversion")}
                    className="h-10 min-w-0 glass-panel rounded-xl px-3.5 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                  />
                </div>

                <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2 min-w-0">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("schema_studio_ver_json_key", "Version JSON Key Path")}
                  </label>
                  <input
                    type="text"
                    value={versionExtObj.json_key ?? ""}
                    onChange={(e) =>
                      updateNestedField(
                        "version_extraction",
                        "json_key",
                        e.target.value ? e.target.value : null
                      )
                    }
                    placeholder={t("schema_studio_ph_ver_json_key", "e.g. build.version")}
                    className="h-10 min-w-0 glass-panel rounded-xl px-3.5 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                  />
                </div>

                {versionExtObj.method === "xml_tag" && (
                  <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2 min-w-0">
                    <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                      {t("schema_studio_ver_xml_tag", "XML / Plist Tag Name")}
                    </label>
                    <input
                      type="text"
                      value={versionExtObj.xml_tag ?? ""}
                      onChange={(e) =>
                        updateNestedField(
                          "version_extraction",
                          "xml_tag",
                          e.target.value ? e.target.value : null
                        )
                      }
                      placeholder={t("schema_studio_ph_ver_xml_tag", "e.g. AppVersion")}
                      className="h-10 min-w-0 glass-panel rounded-xl px-3.5 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                    />
                  </div>
                )}

                {versionExtObj.method === "regex" && (
                  <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2 min-w-0">
                    <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                      {t("schema_studio_ver_regex", "Version Regex Pattern")}
                    </label>
                    <input
                      type="text"
                      value={versionExtObj.regex_pattern ?? ""}
                      onChange={(e) =>
                        updateNestedField(
                          "version_extraction",
                          "regex_pattern",
                          e.target.value ? e.target.value : null
                        )
                      }
                      placeholder={t("schema_studio_ph_ver_regex", "e.g. build\\s+([0-9.]+)")}
                      className="h-10 min-w-0 glass-panel rounded-xl px-3.5 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                    />
                  </div>
                )}

                <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2 min-w-0 lg:col-span-2">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("schema_studio_dlc_mask_tpl", "DLC Mask Launch Argument")}
                  </label>
                  <input
                    type="text"
                    value={parsedSchema.launch_args_dlc_mask_template ?? ""}
                    onChange={(e) =>
                      updateField(
                        "launch_args_dlc_mask_template",
                        e.target.value ? e.target.value : null
                      )
                    }
                    placeholder={t("schema_studio_ph_dlc_mask", "e.g. -disablepacks:{packs}")}
                    className="h-10 min-w-0 glass-panel rounded-xl px-3.5 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                  />
                </div>
              </div>

              <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-3 min-w-0">
                <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                  {t("schema_studio_ver_fallback_paths", "Fallback Version File Paths")}
                </label>
                <StringListBuilder
                  items={
                    Array.isArray(versionExtObj.fallback_paths)
                      ? versionExtObj.fallback_paths
                      : []
                  }
                  onChange={(next) =>
                    updateNestedField("version_extraction", "fallback_paths", next)
                  }
                  placeholder={t(
                    "schema_studio_ph_ver_fallback",
                    "e.g. version.json or Build/Build.version"
                  )}
                  addButtonLabel={t("schema_studio_add_fallback_path", "Add Fallback Path")}
                  layout="paths"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-3 min-w-0">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("schema_studio_dlc_prefixes", "DLC Folder Prefixes")}
                  </label>
                  <StringListBuilder
                    items={
                      Array.isArray(parsedSchema.dlc_folder_prefixes)
                        ? parsedSchema.dlc_folder_prefixes
                        : []
                    }
                    onChange={(next) => updateField("dlc_folder_prefixes", next)}
                    placeholder={t("schema_studio_ph_dlc_prefixes", "DLC_ / Expansion_")}
                    addButtonLabel={t("add", "Add")}
                  />
                </div>

                <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-3 min-w-0">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("schema_studio_dlc_subdirs", "DLC Search Folders")}
                  </label>
                  <StringListBuilder
                    layout="paths"
                    items={
                      Array.isArray(parsedSchema.dlc_subdirs) ? parsedSchema.dlc_subdirs : []
                    }
                    onChange={(next) => updateField("dlc_subdirs", next)}
                    placeholder={t("schema_studio_ph_dlc_subdirs", "Data / addons / dlc")}
                    addButtonLabel={t("add", "Add")}
                  />
                </div>

                <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-3 min-w-0">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("schema_studio_dlc_exts", "DLC File Extensions")}
                  </label>
                  <StringListBuilder
                    items={
                      Array.isArray(parsedSchema.dlc_file_extensions)
                        ? parsedSchema.dlc_file_extensions
                        : []
                    }
                    onChange={(next) => updateField("dlc_file_extensions", next)}
                    placeholder={t("schema_studio_ph_dlc_exts", ".dlc / .dat")}
                    addButtonLabel={t("add", "Add")}
                  />
                </div>
              </div>
            </div>
          </UniversalGroup>
        </div>
      )}

      {/* =====================================================================
          TAB 2: EXTENSIONS, PARSERS, INSTALL ROUTES & TAXONOMY
         ===================================================================== */}
      {activeTab === "routing_ext" && (
        <div className="flex flex-col gap-5 pb-12 animate-in fade-in duration-200">
          <UniversalGroup
            title={t("schema_studio_sec_extensions", "Extensions & Parsers")}
            icon={t("icon_extension", "extension")}
          >
            <div className="flex flex-col gap-4 w-full">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-3 min-w-0">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("schema_studio_supported_ext", "Supported {Mod} Extensions")}
                  </label>
                  <StringListBuilder
                    items={Array.isArray(extObj.supported) ? extObj.supported : []}
                    onChange={(next) => updateNestedField("extensions", "supported", next)}
                    placeholder={t(
                      "schema_studio_ph_supported_ext",
                      ".bin / .dat / .dll / .lua / .ini"
                    )}
                    addButtonLabel={t("add", "Add")}
                  />
                </div>

                <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-3 min-w-0">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("schema_studio_vault_visible_ext", "{Vault} Visible Extensions")}
                  </label>
                  <StringListBuilder
                    items={Array.isArray(extObj.vault_visible) ? extObj.vault_visible : []}
                    onChange={(next) => updateNestedField("extensions", "vault_visible", next)}
                    placeholder={t("schema_studio_ph_vault_ext", ".bin / .dll / .ini / .json")}
                    addButtonLabel={t("add", "Add")}
                  />
                </div>

                <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-3 min-w-0">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("schema_studio_ext_script", "Script / Executable {Mod} Extensions")}
                  </label>
                  <StringListBuilder
                    items={
                      Array.isArray(extObj.script_extensions) ? extObj.script_extensions : []
                    }
                    onChange={(next) =>
                      updateNestedField("extensions", "script_extensions", next)
                    }
                    placeholder={t("schema_studio_ph_script_exts", ".dll / .so / .lua / .py")}
                    addButtonLabel={t("add", "Add")}
                  />
                </div>

                <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-3 min-w-0">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("schema_studio_archive_exts", "Archive Container Formats")}
                  </label>
                  <StringListBuilder
                    items={
                      Array.isArray(extObj.archive_containers) ? extObj.archive_containers : []
                    }
                    onChange={(next) =>
                      updateNestedField("extensions", "archive_containers", next)
                    }
                    placeholder=".zip / .7z / .rar"
                    addButtonLabel={t("add", "Add")}
                  />
                </div>

                <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-3 min-w-0">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("schema_studio_config_ext", "Editable Config Extensions")}
                  </label>
                  <StringListBuilder
                    items={
                      Array.isArray(extObj.config_extensions) ? extObj.config_extensions : []
                    }
                    onChange={(next) =>
                      updateNestedField("extensions", "config_extensions", next)
                    }
                    placeholder=".ini / .cfg / .json / .toml / .yaml"
                    addButtonLabel={t("add", "Add")}
                  />
                </div>

                <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-3 min-w-0">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t(
                      "schema_studio_editable_cfg_formats",
                      "Workbench Editable Text Formats"
                    )}
                  </label>
                  <StringListBuilder
                    items={
                      Array.isArray(extObj.editable_config_formats)
                        ? extObj.editable_config_formats
                        : []
                    }
                    onChange={(next) =>
                      updateNestedField("extensions", "editable_config_formats", next)
                    }
                    placeholder=".cfg / .ini / .json / .toml / .yaml / .xml"
                    addButtonLabel={t("add", "Add")}
                  />
                </div>

                <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-3 min-w-0">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("schema_studio_ignore_unid_ext", "Ignored Extensions")}
                  </label>
                  <StringListBuilder
                    items={
                      Array.isArray(extObj.ignore_unidentified)
                        ? extObj.ignore_unidentified
                        : []
                    }
                    onChange={(next) =>
                      updateNestedField("extensions", "ignore_unidentified", next)
                    }
                    placeholder=".txt / .md / .jpg / .png"
                    addButtonLabel={t("add", "Add")}
                  />
                </div>

                <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-3 min-w-0">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("schema_studio_root_anchors", "Archive Relative Root Anchors")}
                  </label>
                  <StringListBuilder
                    layout="paths"
                    items={
                      Array.isArray(extObj.relative_root_anchors)
                        ? extObj.relative_root_anchors
                        : []
                    }
                    onChange={(next) =>
                      updateNestedField("extensions", "relative_root_anchors", next)
                    }
                    placeholder={t("schema_studio_ph_root_anchors", "Data / plugins / scripts")}
                    addButtonLabel={t("add", "Add")}
                  />
                </div>
              </div>

              <SchemaToggleRow
                label={t(
                  "schema_studio_preserve_aux_assets",
                  "Preserve Auxiliary Companion Assets"
                )}
                description={t(
                  "schema_studio_preserve_aux_assets_desc",
                  "Keeps sidecar meshes, textures, sounds, and data files bundled alongside primary {Mod} files during intake and deployment."
                )}
                checked={extObj.preserve_auxiliary_assets !== false}
                onChange={(val) =>
                  updateNestedField("extensions", "preserve_auxiliary_assets", val)
                }
              />

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-3 min-w-0">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("schema_studio_cache_files", "Purgeable Cache Files")}
                  </label>
                  <StringListBuilder
                    layout="paths"
                    items={Array.isArray(extObj.cache_files) ? extObj.cache_files : []}
                    onChange={(next) => updateNestedField("extensions", "cache_files", next)}
                    placeholder={t("schema_studio_ph_cache_files", "shader_cache.bin")}
                    addButtonLabel={t("add", "Add")}
                  />
                </div>

                <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-3 min-w-0">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("schema_studio_twin_exts", "Paired Twin File Extensions")}
                  </label>
                  <TwinExtensionGroupsBuilder
                    groups={
                      Array.isArray(extObj.twin_extensions) ? extObj.twin_extensions : []
                    }
                    onChange={(next) =>
                      updateNestedField("extensions", "twin_extensions", next)
                    }
                  />
                </div>
              </div>

              <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-3 min-w-0">
                <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                  {t("schema_studio_ext_labels", "Extension Badge Labels")}
                </label>
                <KeyValueMapBuilder
                  record={extObj.labels || {}}
                  onChange={(next) => updateNestedField("extensions", "labels", next)}
                  keyPlaceholder={t("schema_studio_ph_ext_key", ".bin / .dll")}
                  valPlaceholder={t("schema_studio_ph_ext_val", "MODULE / PLUGIN")}
                />
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5">
                <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-3 min-w-0">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("schema_studio_magic_bytes", "Extension Magic Byte Signatures (Hex)")}
                  </label>
                  <KeyValueMapBuilder
                    record={extObj.magic_bytes || {}}
                    onChange={(next) => updateNestedField("extensions", "magic_bytes", next)}
                    keyPlaceholder={t("schema_studio_ph_ext_key", ".bin / .dll")}
                    valPlaceholder="504B0304"
                  />
                </div>

                <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-3 min-w-0">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("schema_studio_ext_parsers", "Extension Parser Bindings")}
                  </label>
                  <KeyValueMapBuilder
                    record={extObj.parsers || {}}
                    onChange={(next) => updateNestedField("extensions", "parsers", next)}
                    keyPlaceholder={t("schema_studio_ph_ext_key", ".bin / .dll")}
                    valPlaceholder="binary_chunk_index"
                  />
                </div>
              </div>
            </div>
          </UniversalGroup>

          <UniversalGroup
            title={`${t("schema_studio_sec_routes", "Install Routes")} (${routesArr.length})`}
            icon={t("icon_alt_route", "alt_route")}
            headerAction={
              <ActionButton
                variant="accent"
                icon={t("icon_add", "add")}
                onClick={() => {
                  const defaultExt = (extObj.supported && extObj.supported[0]) || ".bin";
                  const nextRoute = {
                    id: `route_${routesArr.length + 1}`,
                    label: t("schema_studio_default_route_label", "Custom Install Route"),
                    extensions: [defaultExt],
                    folder_match: "",
                    target_root: "live_path",
                    target_subdir: "",
                    preserve_vanilla: true,
                  };
                  updateField("install_routes", [...routesArr, nextRoute]);
                }}
                className="!px-3.5 !py-1.5 !text-[10px] !rounded-xl"
              >
                {t("schema_studio_add_route", "Add Install Route")}
              </ActionButton>
            }
          >
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 w-full">
              {routesArr.map((route: any, idx: any) => (
                <div
                  key={`${route.id || idx}-${idx}`}
                  className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-3.5 min-w-0"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-black text-[var(--accent)] font-mono truncate">
                      {`#${idx + 1} • ${route.id || "route"}`}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        updateField(
                          "install_routes",
                          routesArr.filter((_: any, i: any) => i !== idx)
                        )
                      }
                      className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--subtext)] hover:text-[var(--danger)] transition-colors cursor-pointer shrink-0"
                    >
                      <span className="material-symbols-outlined !text-[16px]">
                        {t("icon_delete", "delete")}
                      </span>
                      <HoverTooltip title={t("delete", "Delete")} />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="flex flex-col gap-1 min-w-0">
                      <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                        {t("schema_studio_route_id", "Route ID")}
                      </label>
                      <input
                        type="text"
                        value={route.id ?? ""}
                        onChange={(e) => {
                          const next = [...routesArr];
                          next[idx] = { ...route, id: e.target.value };
                          updateField("install_routes", next);
                        }}
                        className="h-10 min-w-0 glass-panel rounded-xl px-3.5 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                      />
                    </div>
                    <div className="flex flex-col gap-1 min-w-0">
                      <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                        {t("schema_studio_route_label", "Route Label")}
                      </label>
                      <input
                        type="text"
                        value={route.label ?? ""}
                        onChange={(e) => {
                          const next = [...routesArr];
                          next[idx] = { ...route, label: e.target.value };
                          updateField("install_routes", next);
                        }}
                        className="h-10 min-w-0 glass-panel rounded-xl px-3.5 text-xs font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="flex flex-col gap-1 min-w-0">
                      <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                        {t("schema_studio_route_target_root", "Target Root")}
                      </label>
                      <CustomDropdown
                        disableTint={true}
                        value={route.target_root ?? "live_path"}
                        onChange={(v: string[]) => {
                          const next = [...routesArr];
                          next[idx] = { ...route, target_root: v[0] || "live_path" };
                          updateField("install_routes", next);
                        }}
                        options={[
                          {
                            id: "live_path",
                            label: t("schema_studio_route_root_live", "Game Install Root"),
                          },
                          {
                            id: "mods_path",
                            label: t("schema_studio_route_root_mods", "Active {Mods} Folder"),
                          },
                          {
                            id: "docs_path",
                            label: t("schema_studio_route_root_docs", "User Saves & Data Root"),
                          },
                          {
                            id: "local_appdata",
                            label: t(
                              "schema_studio_route_root_local_appdata",
                              "Local AppData / Proton Prefix Root"
                            ),
                          },
                        ]}
                      />
                    </div>

                    <div className="flex flex-col gap-1 min-w-0">
                      <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                        {t("schema_studio_route_target_subdir", "Target Subfolder")}
                      </label>
                      <input
                        type="text"
                        value={route.target_subdir ?? ""}
                        onChange={(e) => {
                          const next = [...routesArr];
                          next[idx] = { ...route, target_subdir: e.target.value };
                          updateField("install_routes", next);
                        }}
                        placeholder="e.g. scripts or bin/x64/plugins (Blank = Root)"
                        className="h-10 min-w-0 glass-panel rounded-xl px-3.5 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                      />
                    </div>
                  </div>

                  <div className="flex flex-col gap-1 min-w-0">
                    <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                      {t("schema_studio_route_folder_match", "Source Folder Match")}
                    </label>
                    <input
                      type="text"
                      value={route.folder_match ?? ""}
                      onChange={(e) => {
                        const next = [...routesArr];
                        next[idx] = { ...route, folder_match: e.target.value };
                        updateField("install_routes", next);
                      }}
                      placeholder={t("schema_studio_ph_folder_match", "e.g. scripts / plugins / movies")}
                      className="h-10 min-w-0 glass-panel rounded-xl px-3.5 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                    />
                  </div>

                  <div className="flex flex-col gap-1.5 min-w-0">
                    <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                      {t("schema_studio_route_file_names", "Exact Filename Matches")}
                    </label>
                    <StringListBuilder
                      items={Array.isArray(route.file_names) ? route.file_names : []}
                      onChange={(nextNames) => {
                        const next = [...routesArr];
                        next[idx] = { ...route, file_names: nextNames };
                        updateField("install_routes", next);
                      }}
                      placeholder={t("schema_studio_ph_route_files", "e.g. proxy_loader.dll / loader.ini")}
                      addButtonLabel={t("add", "Add")}
                    />
                  </div>

                  <div className="flex flex-col gap-1.5 min-w-0">
                    <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                      {t("schema_studio_route_extensions", "Routed Extensions")}
                    </label>
                    <StringListBuilder
                      items={Array.isArray(route.extensions) ? route.extensions : []}
                      onChange={(nextExts) => {
                        const next = [...routesArr];
                        next[idx] = { ...route, extensions: nextExts };
                        updateField("install_routes", next);
                      }}
                      placeholder={t("schema_studio_ph_route_ext_clean", ".dll / .so / .bin / .lua")}
                      addButtonLabel={t("add", "Add")}
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-2">
                    <SchemaToggleRow
                      label={t(
                        "schema_studio_route_preserve_vanilla",
                        "Backup & Preserve Vanilla Files"
                      )}
                      checked={route.preserve_vanilla !== false}
                      onChange={(val) => {
                        const next = [...routesArr];
                        next[idx] = { ...route, preserve_vanilla: val };
                        updateField("install_routes", next);
                      }}
                    />
                    <SchemaToggleRow
                      label={t(
                        "schema_studio_route_apply_prefix",
                        "Apply Load Order Filename Prefix"
                      )}
                      checked={Boolean(route.apply_load_order_prefix)}
                      onChange={(val) => {
                        const next = [...routesArr];
                        next[idx] = { ...route, apply_load_order_prefix: val };
                        updateField("install_routes", next);
                      }}
                    />
                    <SchemaToggleRow
                      label={t(
                        "schema_studio_route_apply_wine",
                        "Auto-Register Proton / Wine DLL Override"
                      )}
                      checked={Boolean(route.apply_wine_dll_override)}
                      onChange={(val) => {
                        const next = [...routesArr];
                        next[idx] = { ...route, apply_wine_dll_override: val };
                        updateField("install_routes", next);
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </UniversalGroup>
        </div>
      )}
    </>
  );
}
