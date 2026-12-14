import React, { useState, useEffect, useMemo, Suspense } from "react";
import { ViewHeader, CustomDropdown, HoverTabDrawer, VerticalTabButton, ActionButton, openModDossier, fetchAllPaginated } from "../shared";
import { supabase } from "../supabase";
import { useLexicon } from "../LexiconContext";
import { openSanctuaryCodex } from "../side-panels/SanctuaryCodexSidePanel";
import { SharedMetadataEditorSidePanel } from "../side-panels/SharedMetadataEditorSidePanel";
import { ArchitectCommandScreen } from "../hub-components/command-screens/ArchitectCommandScreen";
import { FileVerificationSidePanel } from "../side-panels/ArchitectSidePanels";
import { useStore } from "../store";
import { canAccessArchitectTab } from "../utils/roleScopes";

const MasonPostViewer = React.lazy(() => import("../side-panels/MasonPostViewer"));
const ArchitectSupportTickets = React.lazy(() => import("../hub-components/ArchitectSupportTickets"));
const ArchitectTemplateOversight = React.lazy(() => import("../hub-components/ArchitectTemplateOversight"));
const ArchitectRegistry = React.lazy(() =>
  import("../hub-components/SharedRegistry").then((m) => ({ default: m.ArchitectRegistry }))
);
const CollectionForge = React.lazy(() =>
  import("../hub-components/SharedCollections").then((m) => ({ default: m.CollectionForge }))
);
const ScoutQueue = React.lazy(() =>
  import("../hub-components/ArchitectScoutQueue").then((m) => ({ default: m.ScoutQueue }))
);
const MasonQueue = React.lazy(() =>
  import("../hub-components/ArchitectMasonQueue").then((m) => ({ default: m.MasonQueue }))
);
const HomesteadDiagnostics = React.lazy(() =>
  import("../hub-components/ArchitectHomesteadDiagnostics").then((m) => ({ default: m.HomesteadDiagnostics }))
);
const NexusReportsViewer = React.lazy(() =>
  import("../side-panels/NexusReportsViewer").then((m) => ({ default: m.NexusReportsViewer }))
);

export default function ArchitectHub({ userRole: _userRole, equipPlaySet: _equipPlaySet, modList, onOpenDossier, onOpenMasonProfile, setStatus }: any) {
  const { t } = useLexicon();
  const activeTab = useStore((state) => state.architectActiveTab);
  const setActiveTab = useStore((state) => state.setArchitectActiveTab);
  const userRole = useStore((state) => state.userRole);
  const userRoleScopes = useStore((state) => state.userRoleScopes);
  const [isVerifyPanelOpen, setIsVerifyPanelOpen] = useState(false);

  const [registrySearch, setRegistrySearch] = useState("");
  const [registryTargetMod, setRegistryTargetMod] = useState<any>(null);
  const [viewingPost, setViewingPost] = useState<any>(null);
  const [inspectMod, setInspectMod] = useState<any>(null);
  const [isMetadataEditorOpen, setIsMetadataEditorOpen] = useState(false);
  const [metadataEditorInitialId, setMetadataEditorInitialId] = useState<string | undefined>(undefined);

  // Strict Tier 0 enforcement: No Tier 1-5 mods appear anywhere in Architect Console
  const tier0ModList = useMemo(
    () => (modList || []).filter((m: any) => Number(m?.compliance_tier || 0) === 0),
    [modList]
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      import("../hub-components/SharedRegistry")
        .then((m) => m.prefetchArchitectRegistry(false))
        .catch(() => {});
    }, 1500);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (activeTab === "protocols" || activeTab === "structure" || activeTab === "matrix") {
      setActiveTab("registry");
    } else if (!canAccessArchitectTab(userRole, userRoleScopes, activeTab)) {
      setActiveTab("command_center");
    }
  }, [activeTab, setActiveTab, userRole, userRoleScopes]);

  const handleNavigate = (tab: string, search: string = "", targetMod: any = null) => {
    const resolvedTab = tab === "protocols" || tab === "structure" || tab === "matrix" ? "registry" : tab;
    setActiveTab(resolvedTab);
    if (search) setRegistrySearch(search);
    if (targetMod) setRegistryTargetMod(targetMod);
  };

  return (
    <div className="flex flex-col gap-0 animate-in fade-in slide-in-from-bottom-4 duration-700 w-full pb-48 relative">
      <ViewHeader
        title={t("hub_title", "Moderator Console") || "Architect Hub"}
        subtitle={t("hub_subtitle", "Registry review, metadata governance, and conflict triage") || "Catalog & Metadata Architecture"}
        icon={t("icon_analytics", "analytics") || "analytics"}
        iconColorClass="text-[var(--accent)]"
        breadcrumb={
          activeTab !== "command_center"
            ? activeTab
                .split("_")
                .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
                .join(" ")
            : undefined
        }
        onTitleClick={() => setActiveTab("command_center")}
        hubActions={[
          {
            id: "hub_guides_legal",
            icon: t("icon_menu_book", "menu_book") || "menu_book",
            label: t("codex_panel_title", "Guides & Legal") || "Guides & Legal",
            onClick: () => openSanctuaryCodex(),
          },
          {
            id: "hub_verify_hash",
            icon: t("icon_verified_user", "verified_user") || "verified_user",
            label: t("wf_hub_verify", "Verify Hash") || "Check Hash",
            onClick: () => setIsVerifyPanelOpen(true),
          },
        ]}
      />

      <div className="md:hidden">
        <HoverTabDrawer
          title={t("hub_title", "Moderator Console") || "Architect Navigation"}
          activeTab={activeTab}
          setTab={setActiveTab}
          hideMobilePills={true}
          footer={
            <ActionButton
              icon={t("icon_verified_user", "verified_user")}
              label={t("wf_hub_verify", "Verify Hash")}
              variant="glass"
              className="w-full"
              onClick={() => setIsVerifyPanelOpen(true)}
            />
          }
        >
          {canAccessArchitectTab(userRole, userRoleScopes, "command_center") && <VerticalTabButton
            id="command_center"
            icon={t("icon_desktop_windows", "desktop_windows")}
            label={t("wf_tab_command", "Command")?.replace(/^[^\w]*/, "").trim()}
            activeTab={activeTab}
            setTab={setActiveTab}
          />}
          {canAccessArchitectTab(userRole, userRoleScopes, "registry") && <VerticalTabButton
            id="registry"
            icon={t("icon_inventory_2", "inventory_2")}
            label={t("term_mods", "Mods")?.replace(/^[^\w]*/, "").trim()}
            activeTab={activeTab}
            setTab={setActiveTab}
          />}
          {canAccessArchitectTab(userRole, userRoleScopes, "queue") && <VerticalTabButton
            id="queue"
            icon={t("icon_search", "search")}
            label={t("tab_queue", "Scanner")?.replace(/^[^\w]*/, "").trim()}
            activeTab={activeTab}
            setTab={setActiveTab}
          />}
          {canAccessArchitectTab(userRole, userRoleScopes, "lab") && <VerticalTabButton
            id="lab"
            icon={t("icon_monitor_heart", "monitor_heart")}
            label={t("tab_diagnostics", "Diagnostics")?.replace(/^[^\w]*/, "").trim()}
            activeTab={activeTab}
            setTab={setActiveTab}
          />}
          {canAccessArchitectTab(userRole, userRoleScopes, "collections") && <VerticalTabButton
            id="collections"
            icon={t("icon_collections_bookmark", "collections_bookmark")}
            label={t("tab_cc", "Collections")?.replace(/^[^\w]*/, "").trim()}
            activeTab={activeTab}
            setTab={setActiveTab}
          />}
          {canAccessArchitectTab(userRole, userRoleScopes, "mason_queue") && <VerticalTabButton
            id="mason_queue"
            icon={t("icon_construction", "construction")}
            label={t("mason", "{Mason}")?.replace(/^[^\w]*/, "").trim()}
            activeTab={activeTab}
            setTab={setActiveTab}
          />}
          {canAccessArchitectTab(userRole, userRoleScopes, "template_oversight") && <VerticalTabButton
            id="template_oversight"
            icon={t("icon_data_object", "data_object")}
            label={t("ql_templates", "Templates")}
            activeTab={activeTab}
            setTab={setActiveTab}
          />}
          {canAccessArchitectTab(userRole, userRoleScopes, "nexus_reports") && <VerticalTabButton
            id="nexus_reports"
            icon={t("icon_flag", "flag")}
            label={t("stat_bugs", "Reports")?.replace(/^[^\w]*/, "").trim()}
            activeTab={activeTab}
            setTab={setActiveTab}
          />}
          {canAccessArchitectTab(userRole, userRoleScopes, "support_tickets") && <VerticalTabButton
            id="support_tickets"
            icon={t("icon_local_activity", "local_activity")}
            label={t("wf_tab_tickets", "Support").replace(/^[^\w]*/, "").trim()}
            activeTab={activeTab}
            setTab={setActiveTab}
          />}
        </HoverTabDrawer>
      </div>

      <FileVerificationSidePanel
        isOpen={isVerifyPanelOpen}
        onClose={() => setIsVerifyPanelOpen(false)}
        isOversight={false}
        onJumpToArtifact={(mod) => {
          if (Number(mod?.compliance_tier || 0) > 0) return;
          setInspectMod(mod);
          setActiveTab("registry");
        }}
      />

      <div className="w-full flex-1 flex flex-col min-h-0">
        {activeTab === "command_center" && (
          <ArchitectCommandScreen
            setStatus={setStatus}
            onNavigate={handleNavigate}
            setViewingPost={setViewingPost}
            onOpenVerifyHash={() => setIsVerifyPanelOpen(true)}
            onOpenMetadataEditor={(hashOrId: string) => {
              setMetadataEditorInitialId(hashOrId);
              setIsMetadataEditorOpen(true);
            }}
          />
        )}
        <Suspense fallback={null}>
          {activeTab === "registry" && (
            <ArchitectRegistry
              setStatus={setStatus}
              isActiveTab={true}
              initialSearch={registrySearch}
              onClearSearch={() => setRegistrySearch("")}
              initialActiveMod={registryTargetMod || inspectMod}
              onClearActiveMod={() => {
                setRegistryTargetMod(null);
                setInspectMod(null);
              }}
              modList={tier0ModList}
            />
          )}
          {activeTab === "collections" && <CollectionForge setStatus={setStatus} />}
          {activeTab === "queue" && <ScoutQueue modList={tier0ModList} setStatus={setStatus} />}
          {activeTab === "mason_queue" && <MasonQueue modList={tier0ModList} setStatus={setStatus} />}
          {activeTab === "template_oversight" && <ArchitectTemplateOversight />}
          {activeTab === "nexus_reports" && (
            <NexusReportsViewer
              hubRole="architect"
              onOpenDossier={
                onOpenDossier ||
                ((report: any) => {
                  const target = report?.metadata?.asset_full || report?.target_id || report;
                  if (target) {
                    openModDossier(
                      typeof target === "object" ? { ...target, isNexusView: true } : target
                    );
                  }
                })
              }
            />
          )}
          {activeTab === "support_tickets" && (
            <ArchitectSupportTickets
              userRole="architect"
              setStatus={setStatus}
              onEditMetadata={(hash) => {
                setMetadataEditorInitialId(hash);
                setIsMetadataEditorOpen(true);
              }}
            />
          )}
          {activeTab === "lab" && <HomesteadDiagnostics modList={tier0ModList} setStatus={setStatus} />}
        </Suspense>
      </div>
      <Suspense fallback={null}>
        {viewingPost && (
          <MasonPostViewer
            post={viewingPost}
            onClose={() => setViewingPost(null)}
            userId="architect"
            onOpenMasonProfile={onOpenMasonProfile}
            initialFocusCommentId={viewingPost.scrollToCommentId || viewingPost.initialFocusCommentId || null}
          />
        )}
      </Suspense>

      <SharedMetadataEditorSidePanel
        isOpen={isMetadataEditorOpen}
        onClose={() => setIsMetadataEditorOpen(false)}
        initialModId={metadataEditorInitialId}
        isOversight={false}
      />
    </div>
  );
}

export function CustomStatusDropdown({ value, onChange }: { value: string; onChange: (val: string) => void }) {
  const { t } = useLexicon();
  const options = [
    { id: "stable", label: t("status_stable", "STABLE") || "Stable" },
    { id: "unstable", label: t("label_unstable", "Unstable") || "Unstable" },
    { id: "corrupted", label: t("status_corrupted", "Corrupted") || "Corrupted" },
    { id: "under_review", label: t("status_dd_review", "Under Review") || "Under Review" },
    { id: "pending", label: t("pending", "Pending") || "Pending" },
  ];
  return (
    <CustomDropdown
      disableTint={true}
      value={value}
      options={options}
      onChange={(v: string[]) => onChange(v[0])}
      placeholder={t("auto_select_status", "Select Status")}
    />
  );
}

let cachedMasonsList: any[] | null = null;
let masonsFetchPromise: Promise<any[]> | null = null;

export function CustomMasonDropdown({
  value,
  options,
  onChange,
}: {
  value: string;
  options: any[];
  onChange: (val: string) => void;
}) {
  const { t } = useLexicon();
  const hasNamedOptions = useMemo(
    () => Array.isArray(options) && options.some((o) => Boolean(o?.name)),
    [options]
  );
  const [fallbackOptions, setFallbackOptions] = useState<any[]>(
    () => cachedMasonsList || []
  );

  useEffect(() => {
    if (hasNamedOptions) return;
    if (cachedMasonsList) {
      setFallbackOptions(cachedMasonsList);
      return;
    }
    let mounted = true;
    if (!masonsFetchPromise) {
      masonsFetchPromise = fetchAllPaginated(() =>
        supabase.from("masons").select("id, name").order("name")
      )
        .then(({ data }) => {
          const rows = Array.isArray(data) ? data : [];
          if (rows.length > 0) cachedMasonsList = rows;
          return rows;
        })
        .catch(() => [])
        .finally(() => {
          masonsFetchPromise = null;
        });
    }
    masonsFetchPromise.then((rows) => {
      if (mounted && rows.length > 0) {
        setFallbackOptions(rows);
      }
    });
    return () => {
      mounted = false;
    };
  }, [hasNamedOptions]);

  const dropdownOptions = useMemo(() => {
    const source = hasNamedOptions
      ? options
      : fallbackOptions.length > 0
        ? fallbackOptions
        : options || [];
    const seen = new Set<string>();
    const list: Array<{ id: string; label: string; searchText: string }> = [];
    for (const o of source) {
      if (!o?.id) continue;
      const key = String(o.id);
      const label = String(o.name || o.username || "").trim();
      if (!label || seen.has(key)) continue;
      seen.add(key);
      list.push({
        id: o.id,
        label,
        searchText: `${label} ${key}`,
      });
    }
    return list.sort((a, b) =>
      a.label.localeCompare(b.label, undefined, { sensitivity: "base" })
    );
  }, [hasNamedOptions, options, fallbackOptions]);

  return (
    <CustomDropdown
      disableTint={true}
      searchable={true}
      searchPlaceholder={t("search_masons", "Search {Masons}...")}
      value={value}
      options={dropdownOptions}
      onChange={(v: string[]) => onChange(v[0])}
      placeholder={t("mason", "{Mason}")}
    />
  );
}
