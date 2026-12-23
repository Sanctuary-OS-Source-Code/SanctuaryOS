import { useState, useEffect, useMemo, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getAllWebviews } from "@tauri-apps/api/webview";
import { isDesktop } from "../utils/envUtils";
import { useLexicon } from "../LexiconContext";
import { useTheme } from "../ThemeContext";
import { useStore } from "../store";
import { useModalStore } from "../store/modalStore";
import {
  SidePanel,
  PanelHeaderGroup,
  PanelHeaderButton,
  ActionButton,
  SidePanelHeroCard,
  UniversalGroup,
  DashboardStatTile,
  SidePanelFilterBar,
  VAULT_CHIP_CLASS,
} from "../shared";
import { notifyOS } from "../utils/notificationHelper";
import {
  SANCTUARY_OPEN_CODEX_EVENT,
  SANCTUARY_CLOSE_CODEX_EVENT,
} from "./SanctuaryCodexSidePanel";

export type HubKey =
  | "masonActiveTab"
  | "architectActiveTab"
  | "oversightActiveTab"
  | "wayfinderActiveTab"
  | "keepersActiveTab";

export type TourPanelId =
  | "workspaces"
  | "system_queues"
  | "notifications"
  | "command_palette"
  | "mod_dossier"
  | "blueprint_swap"
  | "blueprint_architect"
  | "sanctuary_alerts"
  | "conflicts_detected"
  | "incompatible_mods"
  | "mod_updates"
  | "radar_sweep"
  | "vault_dropzone"
  | "dlc_manager"
  | "cloud_sync_guard"
  | "side_browser"
  | "signature_queue"
  | "scout_queue"
  | "nexus_updates"
  | "time_capsule_inspector"
  | "mason_notepad"
  | "mason_settings"
  | "release_notes"
  | "codex"
  | "passkey_handshake"
  | "support_hub"
  | "citizen_tickets"
  | "system_status"
  | "system_logs";

type TourConfigCategory = "playbook" | "themes";
type PlaybookChapterScope = "citizen" | "hub";
type TourStepKind = "screen" | "subsection" | "panel";

export interface TourTargetStep {
  id: string;
  chapterId: string;
  kind: TourStepKind;
  view: string;
  subTabKey?: HubKey;
  subTabValue?: string;
  panelId?: TourPanelId;
  fileSlug: string;
  labelKey: string;
  labelFallback: string;
  iconKey: string;
  iconFallback: string;
  skipInPageTabs?: boolean;
}

export interface PlaybookChapter {
  id: string;
  chapterNumber: string;
  scope: PlaybookChapterScope;
  labelKey: string;
  labelFallback: string;
  iconKey: string;
  iconFallback: string;
  steps: TourTargetStep[];
}

const SETTLE_DELAY_OPTIONS: { ms: number; label: string }[] = [
  { ms: 500, label: "500ms" },
  { ms: 1000, label: "1.0s" },
  { ms: 1500, label: "1.5s" },
  { ms: 2500, label: "2.5s" },
  { ms: 4000, label: "4.0s" },
];

export function obfuscateUserPath(rawPath?: string | null): string {
  if (!rawPath) return "";
  return String(rawPath)
    .replace(/([A-Za-z]:[\\/][Uu]sers[\\/])([^\\/]+)/g, "$1***")
    .replace(/(\/[Uu]sers\/)([^/]+)/g, "$1***")
    .replace(/(\/home\/)([^/]+)/g, "$1***");
}

function sanitizeFileSlugSegment(raw: string, fallback = "Tab"): string {
  const cleaned = String(raw || "")
    .replace(/[^\w\s-]/g, " ")
    .trim()
    .replace(/[\s-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 32);
  return cleaned || fallback;
}

function getVisiblePageTabTiles(): HTMLElement[] {
  const nodes = Array.from(
    document.querySelectorAll<HTMLElement>(
      '.sa-stat-tile-carousel:not(.sa-sidepanel-tile-carousel) [data-sa-stat-tile="tab"][data-sa-clickable="true"]'
    )
  );
  return nodes.filter((el) => {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  });
}

const PLAYBOOK_CHAPTERS: PlaybookChapter[] = [
  {
    id: "ch_01_command",
    chapterNumber: "01",
    scope: "citizen",
    labelKey: "center_title",
    labelFallback: "Command Center",
    iconKey: "icon_desktop_windows",
    iconFallback: "desktop_windows",
    steps: [
      {
        id: "dashboard",
        chapterId: "ch_01_command",
        kind: "screen",
        view: "dashboard",
        fileSlug: "01_01_Command_Center",
        labelKey: "center_title",
        labelFallback: "Command Center",
        iconKey: "icon_desktop_windows",
        iconFallback: "desktop_windows",
      },
      {
        id: "panel_workspaces",
        chapterId: "ch_01_command",
        kind: "panel",
        view: "dashboard",
        panelId: "workspaces",
        fileSlug: "01_02_Command_Workspaces_Panel",
        labelKey: "workspace_switcher_title",
        labelFallback: "Active Workspaces",
        iconKey: "icon_public",
        iconFallback: "public",
      },
      {
        id: "panel_system_queues",
        chapterId: "ch_01_command",
        kind: "panel",
        view: "dashboard",
        panelId: "system_queues",
        fileSlug: "01_03_Command_System_Queues_Panel",
        labelKey: "system_queues_title",
        labelFallback: "System Queues & Updates",
        iconKey: "icon_checklist",
        iconFallback: "checklist",
      },
      {
        id: "panel_notifications",
        chapterId: "ch_01_command",
        kind: "panel",
        view: "dashboard",
        panelId: "notifications",
        fileSlug: "01_04_Command_Notifications_Panel",
        labelKey: "tab_notifs",
        labelFallback: "Notifications",
        iconKey: "icon_notifications",
        iconFallback: "notifications",
      },
      {
        id: "panel_command_palette",
        chapterId: "ch_01_command",
        kind: "panel",
        view: "dashboard",
        panelId: "command_palette",
        fileSlug: "01_05_Command_Palette_Panel",
        labelKey: "cmd_palette_title",
        labelFallback: "Command Palette",
        iconKey: "icon_search",
        iconFallback: "search",
      },
      {
        id: "panel_sanctuary_alerts",
        chapterId: "ch_01_command",
        kind: "panel",
        view: "dashboard",
        panelId: "sanctuary_alerts",
        fileSlug: "01_06_Command_Sanctuary_Alerts_Panel",
        labelKey: "alert_intervention_title",
        labelFallback: "Sanctuary Alerts",
        iconKey: "icon_warning",
        iconFallback: "warning",
      },
      {
        id: "panel_conflicts_detected",
        chapterId: "ch_01_command",
        kind: "panel",
        view: "dashboard",
        panelId: "conflicts_detected",
        fileSlug: "01_07_Command_Conflicts_Detected_Panel",
        labelKey: "conflicts_detected_title",
        labelFallback: "Conflicts Detected",
        iconKey: "icon_track_changes",
        iconFallback: "track_changes",
      },
      {
        id: "panel_incompatible_mods",
        chapterId: "ch_01_command",
        kind: "panel",
        view: "dashboard",
        panelId: "incompatible_mods",
        fileSlug: "01_08_Command_Incompatible_Mods_Panel",
        labelKey: "incompatible_mods_title",
        labelFallback: "Incompatible {Mods}",
        iconKey: "icon_report_problem",
        iconFallback: "report_problem",
      },
      {
        id: "panel_mod_updates",
        chapterId: "ch_01_command",
        kind: "panel",
        view: "dashboard",
        panelId: "mod_updates",
        fileSlug: "01_09_Command_Mod_Updates_Panel",
        labelKey: "updates_detected_title",
        labelFallback: "{Mod} Updates Detected",
        iconKey: "icon_system_update_alt",
        iconFallback: "system_update_alt",
      },
      {
        id: "panel_radar_sweep",
        chapterId: "ch_01_command",
        kind: "panel",
        view: "dashboard",
        panelId: "radar_sweep",
        fileSlug: "01_10_Command_Radar_Sweep_Panel",
        labelKey: "radar_sweep_title",
        labelFallback: "Conflict Radar Sweep",
        iconKey: "icon_radar",
        iconFallback: "radar",
      },
      {
        id: "panel_blueprint_swap",
        chapterId: "ch_01_command",
        kind: "panel",
        view: "dashboard",
        panelId: "blueprint_swap",
        fileSlug: "01_11_Command_Quick_Swap_Blueprints_Panel",
        labelKey: "swap_blueprint",
        labelFallback: "Quick Swap {Blueprints}",
        iconKey: "icon_swap_horiz",
        iconFallback: "swap_horiz",
      },
      {
        id: "panel_codex",
        chapterId: "ch_01_command",
        kind: "panel",
        view: "dashboard",
        panelId: "codex",
        fileSlug: "01_12_Command_Guides_And_Legal_Panel",
        labelKey: "codex_panel_title",
        labelFallback: "Guides & Legal",
        iconKey: "icon_menu_book",
        iconFallback: "menu_book",
      },
      {
        id: "panel_passkey_handshake",
        chapterId: "ch_01_command",
        kind: "panel",
        view: "dashboard",
        panelId: "passkey_handshake",
        fileSlug: "01_13_Command_Passkey_Handshake_Panel",
        labelKey: "passkey_handshake_sidebar_label",
        labelFallback: "Passkey Handshake",
        iconKey: "icon_phonelink_lock",
        iconFallback: "phonelink_lock",
      },
      {
        id: "panel_support_hub",
        chapterId: "ch_01_command",
        kind: "panel",
        view: "dashboard",
        panelId: "support_hub",
        fileSlug: "01_14_Command_Support_Hub_Panel",
        labelKey: "support_hub_title",
        labelFallback: "Support Hub",
        iconKey: "icon_support_agent",
        iconFallback: "support_agent",
      },
      {
        id: "panel_citizen_tickets",
        chapterId: "ch_01_command",
        kind: "panel",
        view: "dashboard",
        panelId: "citizen_tickets",
        fileSlug: "01_15_Command_Citizen_Tickets_Panel",
        labelKey: "my_support_tickets",
        labelFallback: "My Support Tickets",
        iconKey: "icon_confirmation_number",
        iconFallback: "confirmation_number",
      },
      {
        id: "panel_system_status",
        chapterId: "ch_01_command",
        kind: "panel",
        view: "dashboard",
        panelId: "system_status",
        fileSlug: "01_16_Command_System_Status_Panel",
        labelKey: "system_status_title",
        labelFallback: "System Status",
        iconKey: "icon_dns",
        iconFallback: "dns",
      },
      {
        id: "panel_system_logs",
        chapterId: "ch_01_command",
        kind: "panel",
        view: "dashboard",
        panelId: "system_logs",
        fileSlug: "01_17_Command_System_Logs_Panel",
        labelKey: "system_log_history",
        labelFallback: "System Log History",
        iconKey: "icon_terminal",
        iconFallback: "terminal",
      },
    ],
  },
  {
    id: "ch_02_vault",
    chapterNumber: "02",
    scope: "citizen",
    labelKey: "vault_title",
    labelFallback: "Your {Vault}",
    iconKey: "icon_account_balance",
    iconFallback: "account_balance",
    steps: [
      {
        id: "vault",
        chapterId: "ch_02_vault",
        kind: "screen",
        view: "vault",
        fileSlug: "02_01_Vault",
        labelKey: "vault_title",
        labelFallback: "Your {Vault}",
        iconKey: "icon_account_balance",
        iconFallback: "account_balance",
      },
      {
        id: "panel_mod_dossier",
        chapterId: "ch_02_vault",
        kind: "panel",
        view: "vault",
        panelId: "mod_dossier",
        fileSlug: "02_02_Vault_Mod_Dossier_Panel",
        labelKey: "cmd_palette_inspect_dossier",
        labelFallback: "{Mod} Dossier",
        iconKey: "icon_deployed_code",
        iconFallback: "deployed_code",
      },
      {
        id: "panel_vault_dropzone",
        chapterId: "ch_02_vault",
        kind: "panel",
        view: "vault",
        panelId: "vault_dropzone",
        fileSlug: "02_03_Vault_Dropzone_Panel",
        labelKey: "cmd_palette_open_dropzone_title",
        labelFallback: "{Vault} Dropzone",
        iconKey: "icon_move_to_inbox",
        iconFallback: "move_to_inbox",
      },
      {
        id: "panel_dlc_manager",
        chapterId: "ch_02_vault",
        kind: "panel",
        view: "vault",
        panelId: "dlc_manager",
        fileSlug: "02_04_Vault_DLC_Manager_Panel",
        labelKey: "dlc_manager_title",
        labelFallback: "DLC Manager",
        iconKey: "icon_extension",
        iconFallback: "extension",
      },
      {
        id: "panel_cloud_sync_guard",
        chapterId: "ch_02_vault",
        kind: "panel",
        view: "vault",
        panelId: "cloud_sync_guard",
        fileSlug: "02_05_Vault_Cloud_Sync_Guard_Panel",
        labelKey: "cloud_sync_guard_title",
        labelFallback: "Cloud Sync Guard",
        iconKey: "icon_cloud_off",
        iconFallback: "cloud_off",
      },
    ],
  },
  {
    id: "ch_03_nexus",
    chapterNumber: "03",
    scope: "citizen",
    labelKey: "market_title",
    labelFallback: "The {Nexus}",
    iconKey: "icon_hub",
    iconFallback: "hub",
    steps: [
      {
        id: "nexus",
        chapterId: "ch_03_nexus",
        kind: "screen",
        view: "nexus",
        fileSlug: "03_01_The_Nexus",
        labelKey: "market_title",
        labelFallback: "The {Nexus}",
        iconKey: "icon_hub",
        iconFallback: "hub",
      },
      {
        id: "panel_nexus_updates",
        chapterId: "ch_03_nexus",
        kind: "panel",
        view: "nexus",
        panelId: "nexus_updates",
        fileSlug: "03_02_Nexus_Updates_Panel",
        labelKey: "nexus_updates_title",
        labelFallback: "{Nexus} Updates",
        iconKey: "icon_cloud_download",
        iconFallback: "cloud_download",
      },
      {
        id: "panel_side_browser",
        chapterId: "ch_03_nexus",
        kind: "panel",
        view: "nexus",
        panelId: "side_browser",
        fileSlug: "03_03_Nexus_Side_Browser_Panel",
        labelKey: "browser_title",
        labelFallback: "Built-In Browser",
        iconKey: "icon_captive_portal",
        iconFallback: "captive_portal",
      },
    ],
  },
  {
    id: "ch_04_blueprints",
    chapterNumber: "04",
    scope: "citizen",
    labelKey: "playsets_title",
    labelFallback: "{Blueprints}",
    iconKey: "icon_map",
    iconFallback: "map",
    steps: [
      {
        id: "playsets",
        chapterId: "ch_04_blueprints",
        kind: "screen",
        view: "playsets",
        fileSlug: "04_01_Blueprints",
        labelKey: "playsets_title",
        labelFallback: "{Blueprints}",
        iconKey: "icon_map",
        iconFallback: "map",
      },
      {
        id: "panel_blueprint_architect",
        chapterId: "ch_04_blueprints",
        kind: "panel",
        view: "BlueprintArchitect",
        panelId: "blueprint_architect",
        fileSlug: "04_02_Blueprints_Architect",
        labelKey: "architect_sync_title",
        labelFallback: "{Blueprint} Architect",
        iconKey: "icon_architecture",
        iconFallback: "architecture",
      },
      {
        id: "panel_signature_queue",
        chapterId: "ch_04_blueprints",
        kind: "panel",
        view: "playsets",
        panelId: "signature_queue",
        fileSlug: "04_03_Blueprints_Signature_Queue_Panel",
        labelKey: "sig_queue_title",
        labelFallback: "{Blueprint} Signature Queue",
        iconKey: "icon_fingerprint",
        iconFallback: "fingerprint",
      },
    ],
  },
  {
    id: "ch_05_feed",
    chapterNumber: "05",
    scope: "citizen",
    labelKey: "feed_title",
    labelFallback: "Community Feed",
    iconKey: "icon_satellite_alt",
    iconFallback: "satellite_alt",
    steps: [
      {
        id: "GlobalFeed",
        chapterId: "ch_05_feed",
        kind: "screen",
        view: "GlobalFeed",
        fileSlug: "05_01_Comm_Link_Feed",
        labelKey: "feed_title",
        labelFallback: "Community Feed",
        iconKey: "icon_satellite_alt",
        iconFallback: "satellite_alt",
      },
    ],
  },
  {
    id: "ch_06_radar",
    chapterNumber: "06",
    scope: "citizen",
    labelKey: "radar_title",
    labelFallback: "Conflict Scanner",
    iconKey: "icon_track_changes",
    iconFallback: "track_changes",
    steps: [
      {
        id: "ArtifactScout",
        chapterId: "ch_06_radar",
        kind: "screen",
        view: "ArtifactScout",
        fileSlug: "06_01_Conflict_Radar",
        labelKey: "radar_title",
        labelFallback: "Conflict Scanner",
        iconKey: "icon_track_changes",
        iconFallback: "track_changes",
      },
    ],
  },
  {
    id: "ch_07_lab",
    chapterNumber: "07",
    scope: "citizen",
    labelKey: "term_lab",
    labelFallback: "Testing Lab",
    iconKey: "icon_science",
    iconFallback: "science",
    steps: [
      {
        id: "lab",
        chapterId: "ch_07_lab",
        kind: "screen",
        view: "lab",
        fileSlug: "07_01_Homestead_Lab",
        labelKey: "term_lab",
        labelFallback: "Testing Lab",
        iconKey: "icon_science",
        iconFallback: "science",
      },
    ],
  },
  {
    id: "ch_08_workbench",
    chapterNumber: "08",
    scope: "citizen",
    labelKey: "title_sidebar",
    labelFallback: "Workbench",
    iconKey: "icon_design_services",
    iconFallback: "design_services",
    steps: [
      {
        id: "CitizensWorkbench",
        chapterId: "ch_08_workbench",
        kind: "screen",
        view: "CitizensWorkbench",
        fileSlug: "08_01_Workbench",
        labelKey: "title_sidebar",
        labelFallback: "Workbench",
        iconKey: "icon_design_services",
        iconFallback: "design_services",
      },
    ],
  },
  {
    id: "ch_09_time_capsule",
    chapterNumber: "09",
    scope: "citizen",
    labelKey: "term_backups",
    labelFallback: "{Backups}",
    iconKey: "icon_history",
    iconFallback: "history",
    steps: [
      {
        id: "backups",
        chapterId: "ch_09_time_capsule",
        kind: "screen",
        view: "backups",
        fileSlug: "09_01_Time_Capsule",
        labelKey: "term_backups",
        labelFallback: "{Backups}",
        iconKey: "icon_history",
        iconFallback: "history",
      },
      {
        id: "panel_time_capsule",
        chapterId: "ch_09_time_capsule",
        kind: "panel",
        view: "backups",
        panelId: "time_capsule_inspector",
        fileSlug: "09_02_Time_Capsule_Snapshot_Inspector_Panel",
        labelKey: "world_state",
        labelFallback: "{Backups} Snapshot Inspector",
        iconKey: "icon_history",
        iconFallback: "history",
      },
    ],
  },
  {
    id: "ch_10_mason",
    chapterNumber: "10",
    scope: "hub",
    labelKey: "sidebar_mason_hub",
    labelFallback: "{Mason} Workshop",
    iconKey: "icon_construction",
    iconFallback: "construction",
    steps: [
      {
        id: "MasonHub_command_center",
        chapterId: "ch_10_mason",
        kind: "screen",
        view: "MasonHub",
        subTabKey: "masonActiveTab",
        subTabValue: "command_center",
        fileSlug: "10_01_Mason_Command",
        labelKey: "wf_tab_command",
        labelFallback: "Command",
        iconKey: "icon_desktop_windows",
        iconFallback: "desktop_windows",
      },
      {
        id: "MasonHub_sandbox",
        chapterId: "ch_10_mason",
        kind: "subsection",
        view: "MasonHub",
        subTabKey: "masonActiveTab",
        subTabValue: "sandbox",
        fileSlug: "10_02_Mason_Mods",
        labelKey: "term_mods",
        labelFallback: "{Mods}",
        iconKey: "icon_deployed_code",
        iconFallback: "deployed_code",
      },
      {
        id: "MasonHub_nexus",
        chapterId: "ch_10_mason",
        kind: "subsection",
        view: "MasonHub",
        subTabKey: "masonActiveTab",
        subTabValue: "nexus",
        fileSlug: "10_03_Mason_Nexus",
        labelKey: "term_nexus",
        labelFallback: "{Nexus}",
        iconKey: "icon_hub",
        iconFallback: "hub",
      },
      {
        id: "MasonHub_chameleons",
        chapterId: "ch_10_mason",
        kind: "subsection",
        view: "MasonHub",
        subTabKey: "masonActiveTab",
        subTabValue: "chameleons",
        fileSlug: "10_04_Mason_Aesthetics",
        labelKey: "tab_aesthetics",
        labelFallback: "Aesthetics",
        iconKey: "icon_palette",
        iconFallback: "palette",
      },
      {
        id: "MasonHub_collections",
        chapterId: "ch_10_mason",
        kind: "subsection",
        view: "MasonHub",
        subTabKey: "masonActiveTab",
        subTabValue: "collections",
        fileSlug: "10_05_Mason_Collections",
        labelKey: "tab_cc",
        labelFallback: "Collections",
        iconKey: "icon_collections_bookmark",
        iconFallback: "collections_bookmark",
      },
      {
        id: "MasonHub_posts",
        chapterId: "ch_10_mason",
        kind: "subsection",
        view: "MasonHub",
        subTabKey: "masonActiveTab",
        subTabValue: "posts",
        fileSlug: "10_06_Mason_Dispatches",
        labelKey: "tab_posts",
        labelFallback: "{Dispatches}",
        iconKey: "icon_edit_document",
        iconFallback: "edit_document",
      },
      {
        id: "MasonHub_bug_reports",
        chapterId: "ch_10_mason",
        kind: "subsection",
        view: "MasonHub",
        subTabKey: "masonActiveTab",
        subTabValue: "bug_reports",
        fileSlug: "10_07_Mason_Reports",
        labelKey: "stat_bugs",
        labelFallback: "Reports",
        iconKey: "icon_bug_report",
        iconFallback: "bug_report",
      },
      {
        id: "panel_mason_notepad",
        chapterId: "ch_10_mason",
        kind: "panel",
        view: "MasonHub",
        subTabKey: "masonActiveTab",
        subTabValue: "command_center",
        panelId: "mason_notepad",
        fileSlug: "10_08_Mason_Notepad_Panel",
        labelKey: "ui_btn_notepad",
        labelFallback: "Notepad",
        iconKey: "icon_description",
        iconFallback: "description",
      },
      {
        id: "panel_mason_settings",
        chapterId: "ch_10_mason",
        kind: "panel",
        view: "MasonHub",
        subTabKey: "masonActiveTab",
        subTabValue: "command_center",
        panelId: "mason_settings",
        fileSlug: "10_09_Mason_Settings_Panel",
        labelKey: "masonhub_settings_title",
        labelFallback: "{Mason} Settings",
        iconKey: "icon_settings",
        iconFallback: "settings",
      },
    ],
  },
  {
    id: "ch_11_architect",
    chapterNumber: "11",
    scope: "hub",
    labelKey: "sidebar_architect_hub",
    labelFallback: "Architect Console",
    iconKey: "icon_analytics",
    iconFallback: "analytics",
    steps: [
      {
        id: "ArchitectHub_command_center",
        chapterId: "ch_11_architect",
        kind: "screen",
        view: "ArchitectHub",
        subTabKey: "architectActiveTab",
        subTabValue: "command_center",
        fileSlug: "11_01_Architect_Command",
        labelKey: "wf_tab_command",
        labelFallback: "Command",
        iconKey: "icon_desktop_windows",
        iconFallback: "desktop_windows",
      },
      {
        id: "ArchitectHub_queue",
        chapterId: "ch_11_architect",
        kind: "subsection",
        view: "ArchitectHub",
        subTabKey: "architectActiveTab",
        subTabValue: "queue",
        fileSlug: "11_02_Architect_Scanner",
        labelKey: "tab_queue",
        labelFallback: "Scanner",
        iconKey: "icon_radar",
        iconFallback: "radar",
      },
      {
        id: "ArchitectHub_mason_queue",
        chapterId: "ch_11_architect",
        kind: "subsection",
        view: "ArchitectHub",
        subTabKey: "architectActiveTab",
        subTabValue: "mason_queue",
        fileSlug: "11_03_Architect_Mason_Queue",
        labelKey: "mason",
        labelFallback: "{Mason}",
        iconKey: "icon_construction",
        iconFallback: "construction",
      },
      {
        id: "ArchitectHub_registry",
        chapterId: "ch_11_architect",
        kind: "subsection",
        view: "ArchitectHub",
        subTabKey: "architectActiveTab",
        subTabValue: "registry",
        fileSlug: "11_04_Architect_Registry",
        labelKey: "term_mods",
        labelFallback: "{Mods}",
        iconKey: "icon_inventory_2",
        iconFallback: "inventory_2",
      },
      {
        id: "ArchitectHub_collections",
        chapterId: "ch_11_architect",
        kind: "subsection",
        view: "ArchitectHub",
        subTabKey: "architectActiveTab",
        subTabValue: "collections",
        fileSlug: "11_05_Architect_Collections",
        labelKey: "tab_cc",
        labelFallback: "Collections",
        iconKey: "icon_collections_bookmark",
        iconFallback: "collections_bookmark",
      },
      {
        id: "ArchitectHub_lab",
        chapterId: "ch_11_architect",
        kind: "subsection",
        view: "ArchitectHub",
        subTabKey: "architectActiveTab",
        subTabValue: "lab",
        fileSlug: "11_06_Architect_Diagnostics",
        labelKey: "tab_diagnostics",
        labelFallback: "Diagnostics",
        iconKey: "icon_monitor_heart",
        iconFallback: "monitor_heart",
      },
      {
        id: "ArchitectHub_template_oversight",
        chapterId: "ch_11_architect",
        kind: "subsection",
        view: "ArchitectHub",
        subTabKey: "architectActiveTab",
        subTabValue: "template_oversight",
        fileSlug: "11_07_Architect_Templates",
        labelKey: "ql_templates",
        labelFallback: "Templates",
        iconKey: "icon_data_object",
        iconFallback: "data_object",
      },
      {
        id: "ArchitectHub_nexus_reports",
        chapterId: "ch_11_architect",
        kind: "subsection",
        view: "ArchitectHub",
        subTabKey: "architectActiveTab",
        subTabValue: "nexus_reports",
        fileSlug: "11_08_Architect_Reports",
        labelKey: "stat_bugs",
        labelFallback: "Reports",
        iconKey: "icon_flag",
        iconFallback: "flag",
      },
      {
        id: "ArchitectHub_support_tickets",
        chapterId: "ch_11_architect",
        kind: "subsection",
        view: "ArchitectHub",
        subTabKey: "architectActiveTab",
        subTabValue: "support_tickets",
        fileSlug: "11_09_Architect_Support",
        labelKey: "wf_tab_tickets",
        labelFallback: "Support",
        iconKey: "icon_local_activity",
        iconFallback: "local_activity",
      },
      {
        id: "panel_scout_queue",
        chapterId: "ch_11_architect",
        kind: "panel",
        view: "ArchitectHub",
        subTabKey: "architectActiveTab",
        subTabValue: "queue",
        panelId: "scout_queue",
        fileSlug: "11_10_Architect_Scout_Queue_Panel",
        labelKey: "scout_queue_title",
        labelFallback: "Scout Queue",
        iconKey: "icon_travel_explore",
        iconFallback: "travel_explore",
      },
    ],
  },
  {
    id: "ch_12_oversight",
    chapterNumber: "12",
    scope: "hub",
    labelKey: "stat_oversight",
    labelFallback: "Oversight Command",
    iconKey: "icon_security",
    iconFallback: "security",
    steps: [
      {
        id: "Oversight_command_center",
        chapterId: "ch_12_oversight",
        kind: "screen",
        view: "Oversight",
        subTabKey: "oversightActiveTab",
        subTabValue: "command_center",
        fileSlug: "12_01_Oversight_Command",
        labelKey: "wf_tab_command",
        labelFallback: "Command",
        iconKey: "icon_desktop_windows",
        iconFallback: "desktop_windows",
      },
      {
        id: "Oversight_comms",
        chapterId: "ch_12_oversight",
        kind: "subsection",
        view: "Oversight",
        subTabKey: "oversightActiveTab",
        subTabValue: "oversight_comms",
        fileSlug: "12_02_Oversight_Dispatch",
        labelKey: "wf_tab_dispatch",
        labelFallback: "{Dispatch}",
        iconKey: "icon_satellite_alt",
        iconFallback: "satellite_alt",
      },
      {
        id: "Oversight_identities",
        chapterId: "ch_12_oversight",
        kind: "subsection",
        view: "Oversight",
        subTabKey: "oversightActiveTab",
        subTabValue: "identities",
        fileSlug: "12_03_Oversight_Identities",
        labelKey: "tab_identities",
        labelFallback: "Identity",
        iconKey: "icon_group",
        iconFallback: "group",
      },
      {
        id: "Oversight_compliance",
        chapterId: "ch_12_oversight",
        kind: "subsection",
        view: "Oversight",
        subTabKey: "oversightActiveTab",
        subTabValue: "compliance",
        fileSlug: "12_04_Oversight_Compliance",
        labelKey: "tab_compliance",
        labelFallback: "Compliance",
        iconKey: "icon_policy",
        iconFallback: "policy",
      },
      {
        id: "Oversight_malware",
        chapterId: "ch_12_oversight",
        kind: "subsection",
        view: "Oversight",
        subTabKey: "oversightActiveTab",
        subTabValue: "malware_oversight",
        fileSlug: "12_05_Oversight_Malware",
        labelKey: "rating_malware",
        labelFallback: "Malware",
        iconKey: "icon_coronavirus",
        iconFallback: "coronavirus",
      },
      {
        id: "Oversight_reports",
        chapterId: "ch_12_oversight",
        kind: "subsection",
        view: "Oversight",
        subTabKey: "oversightActiveTab",
        subTabValue: "reports",
        fileSlug: "12_06_Oversight_Reports",
        labelKey: "stat_bugs",
        labelFallback: "Reports",
        iconKey: "icon_flag",
        iconFallback: "flag",
      },
      {
        id: "Oversight_tickets",
        chapterId: "ch_12_oversight",
        kind: "subsection",
        view: "Oversight",
        subTabKey: "oversightActiveTab",
        subTabValue: "sanctuary_tickets",
        fileSlug: "12_07_Oversight_Support",
        labelKey: "wf_tab_tickets",
        labelFallback: "Support",
        iconKey: "icon_local_activity",
        iconFallback: "local_activity",
      },
      {
        id: "Oversight_mass_update",
        chapterId: "ch_12_oversight",
        kind: "subsection",
        view: "Oversight",
        subTabKey: "oversightActiveTab",
        subTabValue: "mass_update",
        fileSlug: "12_08_Oversight_Mass_Update",
        labelKey: "tab_mass_update",
        labelFallback: "Mass Update",
        iconKey: "icon_dynamic_feed",
        iconFallback: "dynamic_feed",
      },
      {
        id: "Oversight_game_versions",
        chapterId: "ch_12_oversight",
        kind: "subsection",
        view: "Oversight",
        subTabKey: "oversightActiveTab",
        subTabValue: "game_versions",
        fileSlug: "12_09_Oversight_Management",
        labelKey: "tab_game_versions",
        labelFallback: "Management",
        iconKey: "icon_settings",
        iconFallback: "settings",
      },
      {
        id: "Oversight_audit_logs",
        chapterId: "ch_12_oversight",
        kind: "subsection",
        view: "Oversight",
        subTabKey: "oversightActiveTab",
        subTabValue: "audit_logs",
        fileSlug: "12_10_Oversight_Audit_Logs",
        labelKey: "tab_audit",
        labelFallback: "Audit Logs",
        iconKey: "icon_history",
        iconFallback: "history",
      },
    ],
  },
  {
    id: "ch_13_wayfinder",
    chapterNumber: "13",
    scope: "hub",
    labelKey: "sidebar_wayfinder_tools",
    labelFallback: "Wayfinder Operations",
    iconKey: "icon_terminal",
    iconFallback: "terminal",
    steps: [
      {
        id: "Wayfinder_command_center",
        chapterId: "ch_13_wayfinder",
        kind: "screen",
        view: "WayfinderHub",
        subTabKey: "wayfinderActiveTab",
        subTabValue: "command_center",
        fileSlug: "13_01_Wayfinder_Command",
        labelKey: "wf_tab_command",
        labelFallback: "Command",
        iconKey: "icon_desktop_windows",
        iconFallback: "desktop_windows",
      },
      {
        id: "Wayfinder_comms",
        chapterId: "ch_13_wayfinder",
        kind: "subsection",
        view: "WayfinderHub",
        subTabKey: "wayfinderActiveTab",
        subTabValue: "wf_comms_title",
        fileSlug: "13_02_Wayfinder_Dispatch",
        labelKey: "wf_tab_dispatch",
        labelFallback: "{Dispatch}",
        iconKey: "icon_satellite_alt",
        iconFallback: "satellite_alt",
      },
      {
        id: "Wayfinder_tickets",
        chapterId: "ch_13_wayfinder",
        kind: "subsection",
        view: "WayfinderHub",
        subTabKey: "wayfinderActiveTab",
        subTabValue: "sanctuary_tickets",
        fileSlug: "13_03_Wayfinder_Support",
        labelKey: "wf_tab_tickets",
        labelFallback: "Support",
        iconKey: "icon_local_activity",
        iconFallback: "local_activity",
      },
      {
        id: "Wayfinder_identities",
        chapterId: "ch_13_wayfinder",
        kind: "subsection",
        view: "WayfinderHub",
        subTabKey: "wayfinderActiveTab",
        subTabValue: "identities",
        fileSlug: "13_04_Wayfinder_Identities",
        labelKey: "tab_identities",
        labelFallback: "Identity",
        iconKey: "icon_group",
        iconFallback: "group",
      },
      {
        id: "Wayfinder_compliance",
        chapterId: "ch_13_wayfinder",
        kind: "subsection",
        view: "WayfinderHub",
        subTabKey: "wayfinderActiveTab",
        subTabValue: "compliance",
        fileSlug: "13_05_Wayfinder_Compliance",
        labelKey: "tab_compliance",
        labelFallback: "Compliance",
        iconKey: "icon_policy",
        iconFallback: "policy",
      },
      {
        id: "Wayfinder_malware",
        chapterId: "ch_13_wayfinder",
        kind: "subsection",
        view: "WayfinderHub",
        subTabKey: "wayfinderActiveTab",
        subTabValue: "malware_oversight",
        fileSlug: "13_06_Wayfinder_Malware",
        labelKey: "rating_malware",
        labelFallback: "Malware",
        iconKey: "icon_coronavirus",
        iconFallback: "coronavirus",
      },
      {
        id: "Wayfinder_reports",
        chapterId: "ch_13_wayfinder",
        kind: "subsection",
        view: "WayfinderHub",
        subTabKey: "wayfinderActiveTab",
        subTabValue: "reports",
        fileSlug: "13_07_Wayfinder_Reports",
        labelKey: "stat_bugs",
        labelFallback: "Reports",
        iconKey: "icon_flag",
        iconFallback: "flag",
      },
      {
        id: "Wayfinder_ide",
        chapterId: "ch_13_wayfinder",
        kind: "subsection",
        view: "WayfinderHub",
        subTabKey: "wayfinderActiveTab",
        subTabValue: "ide",
        fileSlug: "13_08_Wayfinder_Spoke_Control",
        labelKey: "wf_tab_spoke_control",
        labelFallback: "Spoke Control",
        iconKey: "icon_data_object",
        iconFallback: "data_object",
      },
      {
        id: "Wayfinder_chameleons",
        chapterId: "ch_13_wayfinder",
        kind: "subsection",
        view: "WayfinderHub",
        subTabKey: "wayfinderActiveTab",
        subTabValue: "chameleons",
        fileSlug: "13_09_Wayfinder_Spoke_Aesthetics",
        labelKey: "wf_tab_spoke_aesthetics",
        labelFallback: "Spoke Aesthetics",
        iconKey: "icon_palette",
        iconFallback: "palette",
      },
    ],
  },
  {
    id: "ch_14_keepers",
    chapterNumber: "14",
    scope: "hub",
    labelKey: "sidebar_keepers_core",
    labelFallback: "Keepers Core",
    iconKey: "icon_admin_panel_settings",
    iconFallback: "admin_panel_settings",
    steps: [
      {
        id: "Keepers_command_center",
        chapterId: "ch_14_keepers",
        kind: "screen",
        view: "KeepersCore",
        subTabKey: "keepersActiveTab",
        subTabValue: "command_center",
        fileSlug: "14_01_Keepers_Command",
        labelKey: "wf_tab_command",
        labelFallback: "Command",
        iconKey: "icon_desktop_windows",
        iconFallback: "desktop_windows",
      },
      {
        id: "Keepers_comms",
        chapterId: "ch_14_keepers",
        kind: "subsection",
        view: "KeepersCore",
        subTabKey: "keepersActiveTab",
        subTabValue: "keepers_comms",
        fileSlug: "14_02_Keepers_Dispatch",
        labelKey: "wf_tab_dispatch",
        labelFallback: "{Dispatch}",
        iconKey: "icon_satellite_alt",
        iconFallback: "satellite_alt",
      },
      {
        id: "Keepers_web_directives",
        chapterId: "ch_14_keepers",
        kind: "subsection",
        view: "KeepersCore",
        subTabKey: "keepersActiveTab",
        subTabValue: "web_directives",
        fileSlug: "14_03_Keepers_Web_Landing",
        labelKey: "keepers_tab_web_directives",
        labelFallback: "Web Landing",
        iconKey: "icon_language",
        iconFallback: "language",
      },
      {
        id: "Keepers_spokes",
        chapterId: "ch_14_keepers",
        kind: "subsection",
        view: "KeepersCore",
        subTabKey: "keepersActiveTab",
        subTabValue: "active_games",
        fileSlug: "14_04_Keepers_Partner_Spokes",
        labelKey: "keepers_tab_partner_spokes",
        labelFallback: "Partner Spokes",
        iconKey: "icon_dns",
        iconFallback: "dns",
      },
      {
        id: "Keepers_identities",
        chapterId: "ch_14_keepers",
        kind: "subsection",
        view: "KeepersCore",
        subTabKey: "keepersActiveTab",
        subTabValue: "identities",
        fileSlug: "14_05_Keepers_Citizen_Oversight",
        labelKey: "keepers_tab_citizen_oversight",
        labelFallback: "{Citizen} Oversight",
        iconKey: "icon_group",
        iconFallback: "group",
      },
      {
        id: "Keepers_heuristics",
        chapterId: "ch_14_keepers",
        kind: "subsection",
        view: "KeepersCore",
        subTabKey: "keepersActiveTab",
        subTabValue: "heuristics",
        fileSlug: "14_06_Keepers_Core_Heuristics",
        labelKey: "keepers_tab_core_heuristics",
        labelFallback: "Core Heuristics",
        iconKey: "icon_shield_lock",
        iconFallback: "shield_lock",
      },
      {
        id: "Keepers_spoke_support",
        chapterId: "ch_14_keepers",
        kind: "subsection",
        view: "KeepersCore",
        subTabKey: "keepersActiveTab",
        subTabValue: "spoke_support",
        fileSlug: "14_07_Keepers_Spoke_Support",
        labelKey: "keepers_tab_spoke_support",
        labelFallback: "Spoke Support",
        iconKey: "icon_hub",
        iconFallback: "hub",
      },
      {
        id: "Keepers_platform_support",
        chapterId: "ch_14_keepers",
        kind: "subsection",
        view: "KeepersCore",
        subTabKey: "keepersActiveTab",
        subTabValue: "platform_support",
        fileSlug: "14_08_Keepers_Platform_Support",
        labelKey: "keepers_tab_platform_support",
        labelFallback: "Platform Support",
        iconKey: "icon_bug_report",
        iconFallback: "bug_report",
      },
      {
        id: "Keepers_legal_compliance",
        chapterId: "ch_14_keepers",
        kind: "subsection",
        view: "KeepersCore",
        subTabKey: "keepersActiveTab",
        subTabValue: "legal_compliance",
        fileSlug: "14_09_Keepers_Legal_Compliance",
        labelKey: "keepers_tab_legal_compliance",
        labelFallback: "Legal & Compliance",
        iconKey: "icon_gavel",
        iconFallback: "gavel",
      },
      {
        id: "Keepers_email_relay",
        chapterId: "ch_14_keepers",
        kind: "subsection",
        view: "KeepersCore",
        subTabKey: "keepersActiveTab",
        subTabValue: "keepers_email",
        fileSlug: "14_10_Keepers_Email_Relay",
        labelKey: "keepers_tab_email_relay",
        labelFallback: "Email Relay",
        iconKey: "icon_mail",
        iconFallback: "mail",
      },
      {
        id: "Keepers_chameleons",
        chapterId: "ch_14_keepers",
        kind: "subsection",
        view: "KeepersCore",
        subTabKey: "keepersActiveTab",
        subTabValue: "chameleons",
        fileSlug: "14_11_Keepers_Core_Aesthetics",
        labelKey: "keepers_tab_core_aesthetics",
        labelFallback: "Core Aesthetics",
        iconKey: "icon_palette",
        iconFallback: "palette",
      },
      {
        id: "panel_release_notes",
        chapterId: "ch_14_keepers",
        kind: "panel",
        view: "KeepersCore",
        subTabKey: "keepersActiveTab",
        subTabValue: "command_center",
        panelId: "release_notes",
        fileSlug: "14_12_Keepers_Release_Notes_Panel",
        labelKey: "release_notes_title",
        labelFallback: "Release Notes & Changelog",
        iconKey: "icon_new_releases",
        iconFallback: "new_releases",
      },
    ],
  },
  {
    id: "ch_15_settings",
    chapterNumber: "15",
    scope: "citizen",
    labelKey: "term_settings",
    labelFallback: "{Settings}",
    iconKey: "icon_settings",
    iconFallback: "settings",
    steps: [
      {
        id: "settings",
        chapterId: "ch_15_settings",
        kind: "screen",
        view: "settings",
        fileSlug: "15_01_System_Preferences",
        labelKey: "term_settings",
        labelFallback: "{Settings}",
        iconKey: "icon_settings",
        iconFallback: "settings",
      },
    ],
  },
  {
    id: "ch_16_landing",
    chapterNumber: "16",
    scope: "citizen",
    labelKey: "screenshot_tour_chapter_landing",
    labelFallback: "Public Landing Hub",
    iconKey: "icon_public",
    iconFallback: "public",
    steps: [
      {
        id: "landing",
        chapterId: "ch_16_landing",
        kind: "screen",
        view: "landing",
        fileSlug: "16_01_Public_Landing",
        labelKey: "screenshot_tour_chapter_landing",
        labelFallback: "Public Landing Hub",
        iconKey: "icon_public",
        iconFallback: "public",
      },
    ],
  },
];

const ALL_PLAYBOOK_STEPS: TourTargetStep[] = PLAYBOOK_CHAPTERS.flatMap(
  (ch) => ch.steps
);

const ALL_PANEL_IDS: TourPanelId[] = Array.from(
  new Set(
    ALL_PLAYBOOK_STEPS.map((s) => s.panelId).filter(
      (id): id is TourPanelId => Boolean(id)
    )
  )
);

export function openSanctuaryScreenshotTour() {
  window.dispatchEvent(new CustomEvent("sanctuary-open-screenshot-tour"));
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const waitForNextPaint = () =>
  new Promise<void>((resolve) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => resolve());
    });
  });

export function ScreenshotTourSidePanel({
  isOpen,
  onClose,
}: {
  isOpen: boolean;
  onClose: () => void;
}) {
  const { t } = useLexicon();
  const {
    activeThemeId,
    setActiveThemeId,
    CORE_THEMES,
    customThemes,
    devThemes,
    gameThemes,
  } = useTheme();
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);

  const allThemes = useMemo(() => {
    const merged: Record<string, any> = {
      ...(CORE_THEMES || {}),
      ...(gameThemes || {}),
      ...(customThemes || {}),
      ...(devThemes || {}),
    };
    return Object.entries(merged).map(([id, data]) => ({
      id,
      name: data?.name || id,
      bg: data?.bg || "#000000",
      accent: data?.accent || "#38bdf8",
    }));
  }, [CORE_THEMES, gameThemes, customThemes, devThemes]);

  const [activeCategory, setActiveCategory] =
    useState<TourConfigCategory>("playbook");
  const [activeChapterFilter, setActiveChapterFilter] = useState<string>("ALL");
  const [selectedThemeIds, setSelectedThemeIds] = useState<string[]>(() => [
    activeThemeId || "architect",
  ]);
  const [selectedStepIds, setSelectedStepIds] = useState<string[]>(() =>
    ALL_PLAYBOOK_STEPS.map((s) => s.id)
  );
  const [captureInPageTabs, setCaptureInPageTabs] = useState<boolean>(true);
  const [settleDelayMs, setSettleDelayMs] = useState<number>(1000);
  const [outputDir, setOutputDir] = useState<string>("");
  const [isCapturing, setIsCapturing] = useState(false);
  const [lastSavedCount, setLastSavedCount] = useState<number>(0);
  const abortRef = useRef(false);

  useEffect(() => {
    if (isOpen) {
      invoke<string>("get_screenshots_root_dir")
        .then((dir) => setOutputDir(dir))
        .catch(() => {});
    }
  }, [isOpen]);

  // Global Esc listener to abort an in-progress tour
  useEffect(() => {
    if (!isCapturing) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        abortRef.current = true;
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isCapturing]);

  // Ordered strictly in Playbook Chapter sequence
  const activeSteps = useMemo(() => {
    const selectedSet = new Set(selectedStepIds);
    return ALL_PLAYBOOK_STEPS.filter((step) => selectedSet.has(step.id));
  }, [selectedStepIds]);

  const totalPlannedSteps = selectedThemeIds.length * activeSteps.length;
  const scrubbedOutputDir = useMemo(
    () => obfuscateUserPath(outputDir),
    [outputDir]
  );

  const toggleTheme = (id: string) => {
    setSelectedThemeIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleStep = (id: string) => {
    setSelectedStepIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleChapter = (chapterId: string) => {
    const chapter = PLAYBOOK_CHAPTERS.find((c) => c.id === chapterId);
    if (!chapter) return;
    const chapterStepIds = chapter.steps.map((s) => s.id);
    setSelectedStepIds((prev) => {
      const allSelected = chapterStepIds.every((id) => prev.includes(id));
      if (allSelected) {
        return prev.filter((id) => !chapterStepIds.includes(id));
      }
      return Array.from(new Set([...prev, ...chapterStepIds]));
    });
  };

  const applyPreset = (
    preset: "full" | "citizen" | "hubs" | "screens_only" | "clear"
  ) => {
    if (preset === "full") {
      setSelectedStepIds(ALL_PLAYBOOK_STEPS.map((s) => s.id));
      setCaptureInPageTabs(true);
    } else if (preset === "citizen") {
      setSelectedStepIds(
        PLAYBOOK_CHAPTERS.filter((c) => c.scope === "citizen").flatMap((c) =>
          c.steps.map((s) => s.id)
        )
      );
      setCaptureInPageTabs(true);
    } else if (preset === "hubs") {
      setSelectedStepIds(
        PLAYBOOK_CHAPTERS.filter((c) => c.scope === "hub").flatMap((c) =>
          c.steps.map((s) => s.id)
        )
      );
      setCaptureInPageTabs(true);
    } else if (preset === "screens_only") {
      setSelectedStepIds(
        ALL_PLAYBOOK_STEPS.filter((s) => s.kind !== "panel").map((s) => s.id)
      );
    } else {
      setSelectedStepIds([]);
    }
  };

  const handleOpenFolder = async () => {
    try {
      const dir = await invoke<string>("open_screenshots_dir");
      if (dir) setOutputDir(dir);
    } catch (err) {
      console.error("Failed to open screenshots folder:", err);
    }
  };

  const handleSnapCurrentScreen = async () => {
    if (isCapturing) return;
    setIsCapturing(true);
    try {
      await waitForNextPaint();
      await sleep(320);
      window.dispatchEvent(new Event("resize"));
      await waitForNextPaint();
      await sleep(160);

      const themeObj = allThemes.find((th) => th.id === activeThemeId);
      const themeFolder = themeObj?.name || activeThemeId || "Sanctuary";
      const timestamp = new Date()
        .toISOString()
        .replace(/[:.]/g, "-")
        .slice(0, 19);
      const fileSlug = `${view || "Screen"}_${timestamp}`;
      const savedPath = await invoke<string>("capture_window_screenshot", {
        themeFolder,
        fileName: fileSlug,
      });
      setLastSavedCount((c) => c + 1);
      notifyOS(
        t("screenshot_tour_title", "Screenshot Tour"),
        `${t("screenshot_tour_snapped_toast", "Saved Screenshot")}: ${obfuscateUserPath(savedPath)}`,
        "SYSTEM"
      ).catch(() => {});
    } catch (err) {
      console.error("Failed to snap screen:", err);
    } finally {
      setIsCapturing(false);
    }
  };

  const handleDelayedSnapCurrentScreen = async () => {
    if (isCapturing) return;
    setIsCapturing(true);
    useStore
      .getState()
      .pushStatus(
        t(
          "screenshot_tour_delayed_snap_toast",
          "Capturing screen in 3 seconds — open any panel or menu now..."
        ),
        "info"
      );
    try {
      await waitForNextPaint();
      await sleep(3000);
      window.dispatchEvent(new Event("resize"));
      await waitForNextPaint();
      await sleep(180);

      const themeObj = allThemes.find((th) => th.id === activeThemeId);
      const themeFolder = themeObj?.name || activeThemeId || "Sanctuary";
      const timestamp = new Date()
        .toISOString()
        .replace(/[:.]/g, "-")
        .slice(0, 19);
      const fileSlug = `${useStore.getState().view || "Screen"}_Panel_${timestamp}`;
      const savedPath = await invoke<string>("capture_window_screenshot", {
        themeFolder,
        fileName: fileSlug,
      });
      setLastSavedCount((c) => c + 1);
      notifyOS(
        t("screenshot_tour_title", "Screenshot Tour"),
        `${t("screenshot_tour_snapped_toast", "Saved Screenshot")}: ${obfuscateUserPath(savedPath)}`,
        "SYSTEM"
      ).catch(() => {});
    } catch (err) {
      console.error("Failed delayed snap:", err);
    } finally {
      setIsCapturing(false);
    }
  };

  const setPanelState = (panelId: TourPanelId, open: boolean) => {
    const modal = useModalStore.getState();
    const store = useStore.getState();

    switch (panelId) {
      case "workspaces":
        window.dispatchEvent(
          new CustomEvent("sanctuary-tour-workspace-panel", {
            detail: { open },
          })
        );
        break;
      case "system_queues":
        modal.setIsQueuesPanelOpen(open);
        break;
      case "notifications":
        window.dispatchEvent(
          new CustomEvent("sanctuary-tour-panel-control", {
            detail: { panel: "notifications", open },
          })
        );
        break;
      case "command_palette":
        if (open) {
          window.dispatchEvent(new CustomEvent("sanctuary-open-command-palette"));
        } else {
          window.dispatchEvent(new CustomEvent("sanctuary-close-command-palette"));
        }
        break;
      case "mod_dossier":
        window.dispatchEvent(
          new CustomEvent("sanctuary-tour-panel-control", {
            detail: { panel: "mod_dossier", open },
          })
        );
        break;
      case "blueprint_swap":
        modal.setIsBlueprintSwapOpen(open);
        break;
      case "blueprint_architect":
        if (!open) {
          setView("playsets");
        }
        break;
      case "sanctuary_alerts":
        store.setIsAlertsOpen(open);
        break;
      case "conflicts_detected":
        modal.setShowConflictsPanel(open);
        break;
      case "incompatible_mods":
        modal.setShowIncompatiblePanel(open);
        break;
      case "mod_updates":
        modal.setShowUpdatesModal(open);
        break;
      case "radar_sweep":
        modal.setIsConflictRadarOpen(open);
        break;
      case "vault_dropzone":
        modal.setIsDropzoneOpen(open);
        break;
      case "dlc_manager":
        modal.setIsDlcManagerOpen(open);
        break;
      case "cloud_sync_guard":
        if (open) {
          modal.openCloudSyncGuard();
        } else {
          modal.closeCloudSyncGuard();
        }
        break;
      case "side_browser":
        modal.setIsSideBrowserOpen(open);
        break;
      case "signature_queue":
        modal.setIsSignatureQueueOpen(open);
        break;
      case "scout_queue":
        modal.setIsScoutPanelOpen(open);
        break;
      case "nexus_updates":
        modal.setIsNexusUpdatesPanelOpen(open);
        break;
      case "time_capsule_inspector":
        window.dispatchEvent(
          new CustomEvent("sanctuary-tour-time-capsule-panel", {
            detail: { open },
          })
        );
        break;
      case "mason_notepad":
      case "mason_settings":
        window.dispatchEvent(
          new CustomEvent("sanctuary-tour-mason-panel", {
            detail: { panel: panelId, open },
          })
        );
        break;
      case "release_notes":
        window.dispatchEvent(
          new CustomEvent("sanctuary-tour-release-notes-panel", {
            detail: { open, channel: "stable", view: "post" },
          })
        );
        break;
      case "codex":
        window.dispatchEvent(
          new CustomEvent(
            open ? SANCTUARY_OPEN_CODEX_EVENT : SANCTUARY_CLOSE_CODEX_EVENT
          )
        );
        break;
      case "passkey_handshake":
        modal.setIsPasskeyHandshakePanelOpen(open);
        break;
      case "support_hub":
        modal.setIsSupportPanelOpen(open);
        break;
      case "citizen_tickets":
        window.dispatchEvent(
          new CustomEvent("sanctuary-tour-panel-control", {
            detail: { panel: "citizen_tickets", open },
          })
        );
        break;
      case "system_status":
        modal.setIsSystemStatusOpen(open);
        break;
      case "system_logs":
        modal.setIsLogExpanded(open);
        break;
    }
  };

  const parkSideBrowserChildWebviews = async () => {
    if (!isDesktop()) return;
    try {
      const wvs = await getAllWebviews();
      await Promise.all(
        wvs
          .filter((w) => w.label.startsWith("side-browser-tab-"))
          .map((w) => w.hide().catch(() => {}))
      );
    } catch {
      // Ignore outside Tauri multi-webview runtime
    }
  };

  const closeAllTourPanels = () => {
    for (const panelId of ALL_PANEL_IDS) {
      setPanelState(panelId, false);
    }
  };

  const applyStepNavigation = (step: TourTargetStep) => {
    const storeState = useStore.getState();
    if (step.subTabKey && step.subTabValue) {
      if (step.subTabKey === "masonActiveTab" && storeState.setMasonActiveTab) {
        storeState.setMasonActiveTab(step.subTabValue);
      } else if (
        step.subTabKey === "architectActiveTab" &&
        storeState.setArchitectActiveTab
      ) {
        storeState.setArchitectActiveTab(step.subTabValue);
      } else if (
        step.subTabKey === "oversightActiveTab" &&
        storeState.setOversightActiveTab
      ) {
        storeState.setOversightActiveTab(step.subTabValue);
      } else if (
        step.subTabKey === "wayfinderActiveTab" &&
        storeState.setWayfinderActiveTab
      ) {
        storeState.setWayfinderActiveTab(step.subTabValue);
      } else if (
        step.subTabKey === "keepersActiveTab" &&
        storeState.setKeepersActiveTab
      ) {
        storeState.setKeepersActiveTab(step.subTabValue);
      }
    }
    setView(step.view);
  };

  const handleRunTour = async () => {
    if (isCapturing || selectedThemeIds.length === 0 || activeSteps.length === 0)
      return;

    const originalThemeId = activeThemeId;
    const originalView = view;
    const storeSnap = useStore.getState();
    const origMasonTab = storeSnap.masonActiveTab;
    const origArchitectTab = storeSnap.architectActiveTab;
    const origOversightTab = storeSnap.oversightActiveTab;
    const origWayfinderTab = storeSnap.wayfinderActiveTab;
    const origKeepersTab = storeSnap.keepersActiveTab;

    abortRef.current = false;
    setIsCapturing(true);
    let capturedCount = 0;

    const captureFrame = async (themeFolder: string, fileName: string) => {
      try {
        await invoke<string>("capture_window_screenshot", {
          themeFolder,
          fileName,
        });
        capturedCount++;
      } catch (err) {
        console.error(`Failed screenshot for ${themeFolder}/${fileName}:`, err);
      }
    };

    try {
      // Wait for SidePanel to unmount completely before starting captures
      await waitForNextPaint();
      await sleep(380);

      for (const themeId of selectedThemeIds) {
        if (abortRef.current) break;
        const themeObj = allThemes.find((th) => th.id === themeId);
        const themeFolder = themeObj?.name || themeId;

        setActiveThemeId(themeId);
        await waitForNextPaint();
        await sleep(Math.max(550, settleDelayMs));

        for (const step of activeSteps) {
          if (abortRef.current) break;
          closeAllTourPanels();
          applyStepNavigation(step);

          const mainScroll = document.getElementById("sanctuary-main-scroll");
          if (mainScroll) mainScroll.scrollTop = 0;

          if (step.panelId) {
            await waitForNextPaint();
            await sleep(320);
            setPanelState(step.panelId, true);
          }

          const effectiveSettleMs =
            step.panelId || step.kind === "subsection"
              ? Math.max(settleDelayMs, 1100)
              : settleDelayMs;

          await waitForNextPaint();
          await sleep(effectiveSettleMs);
          window.dispatchEvent(new Event("resize"));
          await waitForNextPaint();
          await sleep(220);

          const discoveredTabs =
            captureInPageTabs && !step.panelId && !step.skipInPageTabs
              ? getVisiblePageTabTiles()
              : [];

          if (discoveredTabs.length >= 2) {
            const tabCount = discoveredTabs.length;
            for (let i = 0; i < tabCount; i++) {
              if (abortRef.current) break;
              const liveTabs = getVisiblePageTabTiles();
              const tile = liveTabs[i];
              if (!tile) continue;

              const rawLabel =
                tile.getAttribute("data-sa-tile-label") ||
                tile.textContent ||
                `Tab_${i + 1}`;
              const tabSlug = sanitizeFileSlugSegment(
                rawLabel,
                `Tab_${i + 1}`
              );

              if (tile.getAttribute("data-sa-active") !== "true") {
                tile.click();
                const scroller = document.getElementById("sanctuary-main-scroll");
                if (scroller) scroller.scrollTop = 0;
                await waitForNextPaint();
                await sleep(Math.max(settleDelayMs, 850));
                window.dispatchEvent(new Event("resize"));
                await waitForNextPaint();
                await sleep(180);
              }

              const tabFileSlug = `${step.fileSlug}_T${String(i + 1).padStart(
                2,
                "0"
              )}_${tabSlug}`;
              await captureFrame(themeFolder, tabFileSlug);
            }
          } else {
            await captureFrame(themeFolder, step.fileSlug);
          }

          if (step.panelId) {
            setPanelState(step.panelId, false);
            if (step.panelId === "side_browser") {
              await parkSideBrowserChildWebviews();
            }
            await waitForNextPaint();
            await sleep(step.panelId === "side_browser" ? 260 : 160);
          }
        }
      }
    } finally {
      closeAllTourPanels();
      setActiveThemeId(originalThemeId);
      const restoreStore = useStore.getState();
      if (restoreStore.setMasonActiveTab && origMasonTab)
        restoreStore.setMasonActiveTab(origMasonTab);
      if (restoreStore.setArchitectActiveTab && origArchitectTab)
        restoreStore.setArchitectActiveTab(origArchitectTab);
      if (restoreStore.setOversightActiveTab && origOversightTab)
        restoreStore.setOversightActiveTab(origOversightTab);
      if (restoreStore.setWayfinderActiveTab && origWayfinderTab)
        restoreStore.setWayfinderActiveTab(origWayfinderTab);
      if (restoreStore.setKeepersActiveTab && origKeepersTab)
        restoreStore.setKeepersActiveTab(origKeepersTab);
      setView(originalView);

      await waitForNextPaint();
      await sleep(250);
      setLastSavedCount(capturedCount);
      setIsCapturing(false);

      if (capturedCount > 0) {
        notifyOS(
          t("screenshot_tour_title", "Screenshot Tour"),
          `${t("screenshot_tour_complete_toast", "Screenshot Tour Completed")} (${capturedCount})`,
          "SYSTEM"
        ).catch(() => {});
      }
    }
  };

  // Hide panel completely while capturing so it never appears in screenshots
  if (isCapturing) {
    return null;
  }

  const visibleChapters =
    activeChapterFilter === "ALL"
      ? PLAYBOOK_CHAPTERS
      : activeChapterFilter === "CITIZEN"
        ? PLAYBOOK_CHAPTERS.filter((c) => c.scope === "citizen")
        : activeChapterFilter === "HUBS"
          ? PLAYBOOK_CHAPTERS.filter((c) => c.scope === "hub")
          : PLAYBOOK_CHAPTERS.filter((c) => c.id === activeChapterFilter);

  const getKindBadge = (kind: TourStepKind) => {
    if (kind === "panel") {
      return {
        label: t("screenshot_tour_badge_panel", "Panel"),
        colorClass: "text-[var(--subtext)] opacity-85",
      };
    }
    if (kind === "subsection") {
      return {
        label: t("screenshot_tour_badge_section", "Section"),
        colorClass: "text-[var(--subtext)] opacity-75",
      };
    }
    return {
      label: t("screenshot_tour_badge_view", "View"),
      colorClass: "text-[var(--text)] opacity-85",
    };
  };

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={t("screenshot_tour_title", "Screenshot Tour")}
      subtitle={t(
        "screenshot_tour_playbook_subtitle",
        "Chapter-Ordered Full-OS Playbook & Multi-Theme Capture"
      )}
      icon={t("icon_photo_camera", "photo_camera")}
      iconColorClass="text-[var(--text)]"
      widthClass="w-[92vw] md:w-[820px]"
      headerActions={
        <>
          <PanelHeaderGroup>
            <PanelHeaderButton
              icon={t("icon_add_a_photo", "add_a_photo")}
              tooltip={t("screenshot_tour_snap_current", "Snap Current Screen")}
              onClick={handleSnapCurrentScreen}
            />
            <PanelHeaderButton
              icon={t("icon_play_arrow", "play_arrow")}
              disabled={totalPlannedSteps === 0}
              tooltip={t("screenshot_tour_run", "Run Screenshot Tour")}
              onClick={handleRunTour}
            />
          </PanelHeaderGroup>
          <PanelHeaderGroup overflow>
            <PanelHeaderButton
              icon={t("icon_timer", "timer")}
              tooltip={t("screenshot_tour_delayed_snap", "Delayed Snap (3s)")}
              onClick={handleDelayedSnapCurrentScreen}
            />
            <PanelHeaderButton
              icon={t("icon_folder_open", "folder_open")}
              tooltip={t("screenshot_tour_open_folder", "Open Folder")}
              onClick={handleOpenFolder}
            />
          </PanelHeaderGroup>
        </>
      }
    >
      <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
        <SidePanelHeroCard
          icon={t("icon_photo_camera", "photo_camera")}
          overline={t(
            "screenshot_tour_playbook_subtitle",
            "Chapter-Ordered Full-OS Playbook & Multi-Theme Capture"
          )}
          title={t("screenshot_tour_title", "Screenshot Tour")}
          description={t(
            "screenshot_tour_playbook_desc",
            "Step sequentially chapter-by-chapter through Sanctuary OS—keeping every hub, its in-page tabs, and its panels grouped together in clean numbered PNG sequences. Press Esc anytime to abort."
          )}
          badge={`${totalPlannedSteps}${captureInPageTabs ? "+" : ""}${lastSavedCount > 0 ? ` • ${lastSavedCount}` : ""}`}
        >
          <div className="flex flex-wrap items-center justify-end gap-2 ml-auto w-full pt-1">
            <ActionButton
              variant="glass"
              icon={t("icon_add_a_photo", "add_a_photo")}
              label={t("screenshot_tour_snap_current", "Snap Current Screen")}
              onClick={handleSnapCurrentScreen}
            />
            <ActionButton
              variant="glass"
              icon={t("icon_timer", "timer")}
              label={t("screenshot_tour_delayed_snap", "Delayed Snap (3s)")}
              onClick={handleDelayedSnapCurrentScreen}
            />
            <ActionButton
              variant="glass"
              icon={t("icon_play_arrow", "play_arrow")}
              label={`${t("screenshot_tour_run", "Run Screenshot Tour")} (${totalPlannedSteps}${captureInPageTabs ? "+" : ""})`}
              disabled={totalPlannedSteps === 0}
              onClick={handleRunTour}
            />
          </div>
        </SidePanelHeroCard>

        {/* OUTPUT DIRECTORY, IN-PAGE TAB AUTO-STEPPER & SETTLE DELAY */}
        <UniversalGroup
          icon={t("icon_tune", "tune")}
          title={t("settings", "Settings")}
          innerClassName="flex flex-col gap-3"
        >
          {scrubbedOutputDir && (
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)]">
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <span className="material-symbols-outlined !text-[18px] text-[var(--accent)] mt-0.5 shrink-0">
                  {t("icon_folder", "folder")}
                </span>
                <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                  <span className="text-[10px] font-black uppercase tracking-wider text-[var(--subtext)] opacity-80 leading-snug">
                    {t("screenshot_tour_output_dir", "Output Directory")}
                  </span>
                  <span className="text-xs font-mono font-bold text-[var(--text)] break-all leading-snug">
                    {scrubbedOutputDir}
                  </span>
                </div>
              </div>
              <ActionButton
                variant="glass"
                icon={t("icon_folder_open", "folder_open")}
                label={t("screenshot_tour_open_folder", "Open Folder")}
                onClick={handleOpenFolder}
                className="shrink-0"
              />
            </div>
          )}

          {/* Auto-Capture In-Page Tabs Toggle */}
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)]">
            <div className="flex items-start gap-2.5 min-w-0 flex-1">
              <span className="material-symbols-outlined !text-[18px] text-[var(--subtext)] mt-0.5 shrink-0">
                {t("icon_tab", "tab")}
              </span>
              <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                <span className="text-xs font-black text-[var(--text)] leading-snug break-words">
                  {t(
                    "screenshot_tour_auto_tabs_title",
                    "Auto-Capture In-Page Tabs"
                  )}
                </span>
                <span className="text-[11px] text-[var(--subtext)] leading-snug break-words">
                  {t(
                    "screenshot_tour_auto_tabs_desc",
                    "Automatically steps through every screen's tab carousel (Settings tabs, Vault tabs, Hub inner tabs, Landing sections) in left-to-right order."
                  )}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setCaptureInPageTabs((prev) => !prev)}
              className={`px-3 py-1.5 rounded-xl border text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer shrink-0 ${
                captureInPageTabs
                  ? "sa-glass-active border-[color-mix(in_srgb,var(--text)_20%,transparent)] text-[var(--text)]"
                  : "glass-surface border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-[var(--subtext)] opacity-75 hover:opacity-100 hover:text-[var(--text)]"
              }`}
            >
              <span className="material-symbols-outlined !text-[15px]">
                {captureInPageTabs
                  ? t("icon_check_circle", "check_circle")
                  : t(
                      "icon_radio_button_unchecked",
                      "radio_button_unchecked"
                    )}
              </span>
              <span>
                {captureInPageTabs
                  ? t("enabled", "Enabled")
                  : t("disabled", "Disabled")}
              </span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined !text-[16px] text-[var(--subtext)]">
                {t("icon_schedule", "schedule")}
              </span>
              <span className="text-[10px] font-black uppercase tracking-wider text-[var(--subtext)]">
                {t("screenshot_tour_settle_delay", "Render Settle Delay")}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {SETTLE_DELAY_OPTIONS.map((opt) => (
                <button
                  key={opt.ms}
                  type="button"
                  onClick={() => setSettleDelayMs(opt.ms)}
                  className={`px-2.5 py-1 rounded-lg border text-[10px] font-black transition-all cursor-pointer ${
                    settleDelayMs === opt.ms
                      ? "sa-glass-active border-[color-mix(in_srgb,var(--text)_22%,transparent)] text-[var(--text)]"
                      : "glass-surface border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-[var(--subtext)] opacity-75 hover:opacity-100 hover:text-[var(--text)] hover:border-[color-mix(in_srgb,var(--text)_18%,transparent)]"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </UniversalGroup>

        {/* 2-TILE MODE SWITCHER: PLAYBOOK CHAPTERS | THEMES */}
        <SidePanelFilterBar className="sm:grid-cols-2 gap-3">
          <DashboardStatTile
            variant="filter"
            icon={t("icon_menu_book", "menu_book")}
            label={t("screenshot_tour_playbook_chapters", "Playbook Chapters")}
            value={`${selectedStepIds.length} / ${ALL_PLAYBOOK_STEPS.length}`}
            active={activeCategory === "playbook"}
            onClick={() => setActiveCategory("playbook")}
          />
          <DashboardStatTile
            variant="filter"
            icon={t("icon_palette", "palette")}
            label={t("screenshot_tour_themes", "Themes to Capture")}
            value={`${selectedThemeIds.length} / ${allThemes.length}`}
            active={activeCategory === "themes"}
            onClick={() => setActiveCategory("themes")}
          />
        </SidePanelFilterBar>

        {/* 1. UNIFIED CHAPTER-ORDERED PLAYBOOK */}
        {activeCategory === "playbook" && (
          <UniversalGroup
            title={t(
              "screenshot_tour_playbook_chapters",
              "Playbook Chapters"
            )}
            icon={t("icon_menu_book", "menu_book")}
            count={`${selectedStepIds.length} / ${ALL_PLAYBOOK_STEPS.length}`}
            actions={
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => applyPreset("full")}
                  className="px-2.5 py-1 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[10px] font-black uppercase tracking-wider text-[var(--subtext)] hover:text-[var(--text)] hover:border-[color-mix(in_srgb,var(--text)_22%,transparent)] transition-all cursor-pointer"
                >
                  {t("screenshot_tour_preset_full", "Full Playbook")}
                </button>
                <button
                  type="button"
                  onClick={() => applyPreset("citizen")}
                  className="px-2.5 py-1 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[10px] font-black uppercase tracking-wider text-[var(--subtext)] hover:text-[var(--text)] hover:border-[color-mix(in_srgb,var(--text)_22%,transparent)] transition-all cursor-pointer"
                >
                  {t("screenshot_tour_preset_citizen", "{Citizen} Core")}
                </button>
                <button
                  type="button"
                  onClick={() => applyPreset("hubs")}
                  className="px-2.5 py-1 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[10px] font-black uppercase tracking-wider text-[var(--subtext)] hover:text-[var(--text)] hover:border-[color-mix(in_srgb,var(--text)_22%,transparent)] transition-all cursor-pointer"
                >
                  {t("screenshot_tour_preset_hubs", "Elevated Hubs")}
                </button>
                <button
                  type="button"
                  onClick={() => applyPreset("screens_only")}
                  className="px-2.5 py-1 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[10px] font-black uppercase tracking-wider text-[var(--subtext)] hover:text-[var(--text)] hover:border-[color-mix(in_srgb,var(--text)_22%,transparent)] transition-all cursor-pointer"
                >
                  {t("screenshot_tour_preset_screens", "No Panels")}
                </button>
                <button
                  type="button"
                  onClick={() => applyPreset("clear")}
                  className="px-2.5 py-1 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[10px] font-black uppercase tracking-wider text-[var(--subtext)] hover:text-[var(--text)] hover:border-[color-mix(in_srgb,var(--text)_22%,transparent)] transition-all cursor-pointer"
                >
                  {t("clear", "Clear")}
                </button>
              </div>
            }
          >
            <div className="flex flex-col gap-3.5">
              {/* Chapter Quick Filter Row */}
              <div className="flex flex-wrap items-center gap-1.5 pb-1">
                {[
                  { id: "ALL", label: t("all", "All") },
                  {
                    id: "CITIZEN",
                    label: t("screenshot_tour_preset_citizen", "{Citizen} Core"),
                  },
                  {
                    id: "HUBS",
                    label: t("screenshot_tour_preset_hubs", "Elevated Hubs"),
                  },
                ].map((flt) => (
                  <button
                    key={flt.id}
                    type="button"
                    onClick={() => setActiveChapterFilter(flt.id)}
                    className={`px-2.5 py-1 rounded-lg border text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer ${
                      activeChapterFilter === flt.id
                        ? "sa-glass-active border-[color-mix(in_srgb,var(--text)_22%,transparent)] text-[var(--text)]"
                        : "glass-surface border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-[var(--subtext)] opacity-75 hover:opacity-100 hover:text-[var(--text)]"
                    }`}
                  >
                    {flt.label}
                  </button>
                ))}
              </div>

              {visibleChapters.map((chapter) => {
                const selectedInChapter = chapter.steps.filter((s) =>
                  selectedStepIds.includes(s.id)
                ).length;
                const allInChapterSelected =
                  chapter.steps.length > 0 &&
                  selectedInChapter === chapter.steps.length;

                return (
                  <div
                    key={chapter.id}
                    className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="px-1.5 py-0.5 rounded-md glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[10px] font-mono font-black text-[var(--subtext)] shrink-0">
                          {chapter.chapterNumber}
                        </span>
                        <span className="material-symbols-outlined !text-[16px] text-[var(--subtext)] shrink-0">
                          {t(chapter.iconKey, chapter.iconFallback)}
                        </span>
                        <span className="text-xs font-black tracking-wide text-[var(--text)] truncate">
                          {t(chapter.labelKey, chapter.labelFallback)}
                        </span>
                        <span className="px-2 py-0.5 rounded-md border border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-[9px] font-black text-[var(--subtext)] opacity-75 shrink-0">
                          {`${selectedInChapter} / ${chapter.steps.length}`}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => toggleChapter(chapter.id)}
                        className={`px-2.5 py-1 rounded-lg glass-surface border text-[9px] font-black uppercase tracking-wider transition-all cursor-pointer shrink-0 ${
                          allInChapterSelected
                            ? "border-[color-mix(in_srgb,var(--text)_16%,transparent)] text-[var(--subtext)] hover:text-[var(--text)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)]"
                            : "border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-[var(--subtext)] opacity-75 hover:opacity-100 hover:text-[var(--text)] hover:border-[color-mix(in_srgb,var(--text)_20%,transparent)]"
                        }`}
                      >
                        {allInChapterSelected
                          ? t("clear", "Clear")
                          : t("all", "All")}
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {chapter.steps.map((step) => {
                        const isSelected = selectedStepIds.includes(step.id);
                        const badge = getKindBadge(step.kind);
                        return (
                          <button
                            key={step.id}
                            type="button"
                            onClick={() => toggleStep(step.id)}
                            className={`rounded-xl px-3 py-2.5 border text-left flex items-center gap-2 transition-all cursor-pointer ${
                              isSelected
                                ? "sa-glass-active border-[color-mix(in_srgb,var(--text)_16%,transparent)] text-[var(--text)]"
                                : "glass-surface border-[color-mix(in_srgb,var(--text)_8%,transparent)] text-[var(--subtext)] opacity-55 hover:opacity-90 hover:border-[color-mix(in_srgb,var(--text)_14%,transparent)]"
                            }`}
                          >
                            <span
                              className={`material-symbols-outlined !text-[16px] shrink-0 ${
                                isSelected
                                  ? "text-[var(--text)] opacity-85"
                                  : "text-[var(--subtext)] opacity-70"
                              }`}
                            >
                              {t(step.iconKey, step.iconFallback)}
                            </span>
                            <span className="text-xs font-bold tracking-tight truncate flex-1">
                              {t(step.labelKey, step.labelFallback)}
                            </span>
                            <span
                              className={`${VAULT_CHIP_CLASS} px-1.5 py-0.5 text-[9px] font-bold tracking-wide ml-auto shrink-0 ${badge.colorClass}`}
                            >
                              {badge.label}
                            </span>
                            <span
                              className={`material-symbols-outlined !text-[15px] shrink-0 ${
                                isSelected
                                  ? "text-[var(--text)] opacity-80"
                                  : "opacity-25"
                              }`}
                            >
                              {isSelected
                                ? t("icon_check_circle", "check_circle")
                                : t(
                                    "icon_radio_button_unchecked",
                                    "radio_button_unchecked"
                                  )}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </UniversalGroup>
        )}

        {/* 2. THEMES SELECTION */}
        {activeCategory === "themes" && (
          <UniversalGroup
            title={t("screenshot_tour_themes", "Themes to Capture")}
            icon={t("icon_palette", "palette")}
            count={`${selectedThemeIds.length} / ${allThemes.length}`}
            actions={
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedThemeIds([activeThemeId])}
                  className="px-2.5 py-1 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[10px] font-black uppercase tracking-wider text-[var(--subtext)] hover:text-[var(--text)] hover:border-[color-mix(in_srgb,var(--text)_22%,transparent)] transition-all cursor-pointer"
                >
                  {t("screenshot_tour_current_only", "Current Only")}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedThemeIds(allThemes.map((th) => th.id))
                  }
                  className="px-2.5 py-1 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[10px] font-black uppercase tracking-wider text-[var(--subtext)] hover:text-[var(--text)] hover:border-[color-mix(in_srgb,var(--text)_22%,transparent)] transition-all cursor-pointer"
                >
                  {t("all", "All")}
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedThemeIds([])}
                  className="px-2.5 py-1 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[10px] font-black uppercase tracking-wider text-[var(--subtext)] hover:text-[var(--text)] hover:border-[color-mix(in_srgb,var(--text)_22%,transparent)] transition-all cursor-pointer"
                >
                  {t("clear", "Clear")}
                </button>
              </div>
            }
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
              {allThemes.map((th) => {
                const isSelected = selectedThemeIds.includes(th.id);
                return (
                  <button
                    key={th.id}
                    type="button"
                    onClick={() => toggleTheme(th.id)}
                    className={`rounded-xl px-3 py-2.5 border text-left flex items-center gap-2.5 transition-all cursor-pointer ${
                      isSelected
                        ? "sa-glass-active border-[color-mix(in_srgb,var(--text)_16%,transparent)] text-[var(--text)]"
                        : "glass-surface border-[color-mix(in_srgb,var(--text)_8%,transparent)] text-[var(--subtext)] opacity-55 hover:opacity-90 hover:border-[color-mix(in_srgb,var(--text)_14%,transparent)]"
                    }`}
                  >
                    <span
                      className="w-4 h-4 rounded-md border border-white/20 shrink-0"
                      style={{
                        background: `linear-gradient(135deg, ${th.bg} 45%, ${th.accent} 100%)`,
                      }}
                    />
                    <span className="text-xs font-bold tracking-tight truncate flex-1">
                      {th.name}
                    </span>
                    <span
                      className={`material-symbols-outlined !text-[15px] shrink-0 ${
                        isSelected ? "text-[var(--text)] opacity-80" : "opacity-25"
                      }`}
                    >
                      {isSelected
                        ? t("icon_check_circle", "check_circle")
                        : t(
                            "icon_radio_button_unchecked",
                            "radio_button_unchecked"
                          )}
                    </span>
                  </button>
                );
              })}
            </div>
          </UniversalGroup>
        )}
      </div>
    </SidePanel>
  );
}
