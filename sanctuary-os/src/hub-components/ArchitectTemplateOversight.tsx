import { useState, useEffect, useMemo } from "react";
import { supabaseServices } from "../lib/supabase-services";
import { useLexicon } from "../LexiconContext";
import { SidePanel, CustomDropdown, EmptyState, PanelHeaderGroup, PanelHeaderButton, StatBox, VAULT_CHIP_CLASS } from "../shared";
import {
    ElevatedHubLayout,
    HubOverviewLanding,
    HubOverviewSection,
    SidePanelHeroCard,
    SidePanelTitleInput,
    UniversalGroup,
    formatOverviewTabMeta,
    type HubOverviewQuickAction,
} from "../components/layouts/ElevatedHubLayout";
import { UniversalCard } from "../components/universal/UniversalCard";
import { LiquidGlassAlertCard } from "../components/BlueprintPatchReadiness";
import { openSanctuaryContextMenu, SanctuaryContextMenuItem } from "../shared-components/ContextMenu";
import { DynamicTemplatePreviewBanner, DynamicCreationKitPreviewBanner } from "../chameleon-components/ThemeCard";
import TemplatePreviewer from "../shared-components/TemplatePreviewer";
import { supabase } from "../supabase";
import { useStore } from "../store";

export default function ArchitectTemplateOversight() {
    const { t } = useLexicon();
    const incrementCommunityDefaultsRefreshTrigger = useStore(state => state.incrementCommunityDefaultsRefreshTrigger);
    const [trackedFiles, setTrackedFiles] = useState<any[]>([]);
    const [templates, setTemplates] = useState<any[]>([]);
    const [creationKits, setCreationKits] = useState<any[]>([]);
    const [isLoading, setIsLoading] = useState(true);

    const [selectedFileGroup, setSelectedFileGroup] = useState<string | null>(null);
    const [selectedTemplateForPreview, setSelectedTemplateForPreview] = useState<any | null>(null);
    const [selectedKitCategory, setSelectedKitCategory] = useState<string | null>(null);
    const [selectedKitForPreview, setSelectedKitForPreview] = useState<any | null>(null);

    const [isAddPanelOpen, setIsAddPanelOpen] = useState(false);
    const [newFileName, setNewFileName] = useState("");

    const [isSettingDefault, setIsSettingDefault] = useState<string | null>(null);
    const [refreshTrigger, setRefreshTrigger] = useState(0);

    const [fileSearch, setFileSearch] = useState("");
    const [fileSort, setFileSort] = useState<string>("date");

    const [tmplSearch, setTmplSearch] = useState("");
    const [tmplSort, setTmplSort] = useState<string>("date");

    const [activeFilterTab, setActiveFilterTab] = useState<"overview" | "active" | "creation_kits" | "flagged">("overview");
    const [flaggedTemplateIds, setFlaggedTemplateIds] = useState<string[]>([]);

    useEffect(() => {
        const fetchData = async () => {
            setIsLoading(true);
            const [trackedRes, tmplRes, kitsRes, ticketsRes] = await Promise.all([
                supabaseServices.getTrackedTemplateFiles(),
                supabaseServices.getWorkbenchTemplates(),
                supabaseServices.getCreationKits(),
                supabase.from('sanctuary_tickets').select('metadata').eq('ticket_type', 'TEMPLATE_FLAG').not('status', 'in', '("closed","resolved")')
            ]);

            if (!trackedRes.error && trackedRes.data) {
                setTrackedFiles(trackedRes.data);
            }
            if (!tmplRes.error && tmplRes.data) {
                setTemplates(tmplRes.data.map((tmpl: any) => {
                    let parsedJson: any = {};
                    try { parsedJson = typeof tmpl.json_data === "string" ? JSON.parse(tmpl.json_data) : (tmpl.json_data || {}); } catch (e) { }
                    return {
                        ...tmpl,
                        parsedData: parsedJson,
                        targetFile: parsedJson.target_file || tmpl.name
                    };
                }));
            }
            if (!kitsRes.error && kitsRes.data) {
                setCreationKits(kitsRes.data.map((kitRow: any) => {
                    let parsedJson: any = {};
                    try { parsedJson = typeof kitRow.json_data === "string" ? JSON.parse(kitRow.json_data) : (kitRow.json_data || {}); } catch (e) { }
                    return {
                        ...kitRow,
                        parsedData: parsedJson,
                        kitCategory: String(parsedJson?.category || "General").trim() || "General",
                    };
                }));
            }
            if (ticketsRes && ticketsRes.data) {
                const ids = ticketsRes.data.map((t: any) => t.metadata?.target_mod_id).filter(Boolean);
                setFlaggedTemplateIds(ids);
            }
            setIsLoading(false);
        };
        fetchData();
    }, [refreshTrigger]);

    const handleAddSubmit = async () => {
        if (newFileName && newFileName.trim()) {
            const { data: { session } } = await supabase.auth.getSession();
            await supabaseServices.addTrackedTemplateFile(newFileName.trim(), session?.user?.id || "");
            setNewFileName("");
            setIsAddPanelOpen(false);
            setRefreshTrigger(prev => prev + 1);
        }
    };

    const handleSetDefault = async (tmpl: any) => {
        setIsSettingDefault(tmpl.id);
        const res = await supabaseServices.setCommunityDefaultTemplate(tmpl.id, tmpl.targetFile);
        if (res.error) {
            console.error("Failed to set default:", res.error);
            useStore.getState().pushStatus(`${t("identities_failed_prefix", "Failed to set default:")} ${res.error.message}`, "error");
        } else {
            incrementCommunityDefaultsRefreshTrigger();
        }
        setIsSettingDefault(null);
        setSelectedTemplateForPreview(null);
        setRefreshTrigger(prev => prev + 1);
    };

    const handleSetDefaultKit = async (kitItem: any) => {
        setIsSettingDefault(kitItem.id);
        const res = await supabaseServices.setCommunityDefaultCreationKit(kitItem.id, kitItem.kitCategory);
        if (res.error) {
            useStore.getState().pushStatus(`${t("identities_failed_prefix", "Failed to set default:")} ${res.error.message}`, "error");
        } else {
            incrementCommunityDefaultsRefreshTrigger();
            useStore.getState().pushStatus(t("set_spoke_default_kit_toast", "Selected as Active Spoke Default Creation Kit!"), "success");
        }
        setIsSettingDefault(null);
        setSelectedKitForPreview(null);
        setRefreshTrigger(prev => prev + 1);
    };

    const kitCategoryGroups = useMemo(() => {
        const byCat = new Map<string, any[]>();
        for (const k of creationKits) {
            if (k.is_public === false) continue;
            const cat = k.kitCategory || "General";
            if (!byCat.has(cat)) byCat.set(cat, []);
            byCat.get(cat)!.push(k);
        }
        let groups = Array.from(byCat.entries()).map(([category, items]) => ({
            category,
            items,
            defaultKit: items.find((i) => i.is_community_default) || null,
            latestAt: items[0]?.created_at || "",
        }));
        if (fileSearch) {
            const q = fileSearch.toLowerCase();
            groups = groups.filter(
                (g) =>
                    g.category.toLowerCase().includes(q) ||
                    g.items.some((i) => String(i.name || "").toLowerCase().includes(q))
            );
        }
        return groups.sort((a, b) => a.category.localeCompare(b.category));
    }, [creationKits, fileSearch]);

    const processedFiles = useMemo(() => {
        let filtered = trackedFiles;
        if (activeFilterTab === "flagged") {
            filtered = filtered.filter(f => {
                const fileTemplates = templates.filter(t => t.targetFile === f.file_name);
                return fileTemplates.some(t => flaggedTemplateIds.includes(t.id));
            });
        }
        if (fileSearch) {
            filtered = filtered.filter(f => f.file_name.toLowerCase().includes(fileSearch.toLowerCase()));
        }
        return filtered.sort((a, b) => {
            if (fileSort === "name") return a.file_name.localeCompare(b.file_name);
            return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
        });
    }, [trackedFiles, fileSearch, fileSort, activeFilterTab, templates, flaggedTemplateIds]);

    const processedTemplates = useMemo(() => {
        if (!selectedFileGroup) return [];
        let filtered = templates.filter(t => t.targetFile === selectedFileGroup && t.is_public !== false);
        if (activeFilterTab === "flagged") {
            filtered = filtered.filter(t => flaggedTemplateIds.includes(t.id));
        }
        if (tmplSearch) {
            filtered = filtered.filter(t =>
                (t.name || "").toLowerCase().includes(tmplSearch.toLowerCase()) ||
                (t.author || "").toLowerCase().includes(tmplSearch.toLowerCase())
            );
        }
        return filtered.sort((a, b) => {
            if (tmplSort === "name") return (a.name || "").localeCompare(b.name || "");
            if (tmplSort === "downloads") return (b.downloads || 0) - (a.downloads || 0);
            return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
        });
    }, [templates, selectedFileGroup, tmplSearch, tmplSort, activeFilterTab, flaggedTemplateIds]);

    const flaggedFiles = trackedFiles.filter(f => {
        const fileTemplates = templates.filter(t => t.targetFile === f.file_name);
        return fileTemplates.some(t => flaggedTemplateIds.includes(t.id));
    });

    const unverifiedDefaultFiles = trackedFiles.filter(f => {
        const fileTemplates = templates.filter(
            tmpl => tmpl.targetFile === f.file_name && tmpl.is_public !== false
        );
        return !fileTemplates.some(tmpl => tmpl.is_community_default);
    });

    const attentionFiles = useMemo(() => {
        const map = new Map<string, any>();
        [...flaggedFiles, ...unverifiedDefaultFiles].forEach(f => {
            if (f?.id && !map.has(String(f.id))) map.set(String(f.id), f);
        });
        return Array.from(map.values());
    }, [flaggedFiles, unverifiedDefaultFiles]);

    const tabs = [
        {
            id: "overview",
            label: t("overview", "Overview"),
            ...formatOverviewTabMeta({
                issueCount: attentionFiles.length,
                fallbackNumber: trackedFiles.length,
                hasDanger: flaggedFiles.length > 0,
                t,
            }),
        },
        {
            id: "active",
            label: t("tab_config_templates", "Config Templates"),
            icon: t("icon_tune", "tune"),
            number: trackedFiles.length.toString(),
        },
        {
            id: "creation_kits",
            label: t("tab_creation_kits", "Creation Kits"),
            icon: t("icon_architecture", "architecture"),
            number: kitCategoryGroups.length.toString(),
        },
        {
            id: "flagged",
            label: t("flagged", "Flagged"),
            icon: t("icon_flag", "flag"),
            number: flaggedFiles.length.toString(),
        }
    ];

    const renderTrackedFileCard = (tf: any) => {
        const groupTemplates = templates.filter(t => t.targetFile === tf.file_name);
        const defaultTmpl = groupTemplates.find(t => t.is_community_default);
        const hasFlagged = groupTemplates.some(t => flaggedTemplateIds.includes(t.id));

        const statusLabel = hasFlagged
            ? t("flagged", "Flagged")
            : defaultTmpl
                ? t("active_default", "Default")
                : t("status_active", "Active");
        const statusIcon = hasFlagged
            ? t("icon_flag", "flag")
            : defaultTmpl
                ? t("icon_verified", "verified")
                : t("icon_description", "description");
        const statusIconColor = hasFlagged
            ? "text-[var(--warning)]"
            : defaultTmpl
                ? "text-[var(--success)]"
                : "text-[var(--accent)]";

        return (
            <UniversalCard
                key={tf.id}
                onClick={() => { setSelectedFileGroup(tf.file_name); setSelectedTemplateForPreview(null); }}
                onContextMenu={(e) => {
                    const menuItems: SanctuaryContextMenuItem[] = [
                        {
                            label: t("btn_view", "View"),
                            icon: t("icon_description", "description"),
                            onClick: () => { setSelectedFileGroup(tf.file_name); setSelectedTemplateForPreview(null); },
                        },
                        {
                            label: t("copy", "Copy"),
                            icon: t("icon_content_copy", "content_copy"),
                            dividerBefore: true,
                            onClick: () => navigator.clipboard?.writeText(String(tf.file_name || "")),
                        },
                    ];
                    openSanctuaryContextMenu(e, menuItems);
                }}
                layout="vertical"
                icon={t("icon_description", "description")}
                customIcon={
                    <DynamicTemplatePreviewBanner
                        data={defaultTmpl || groupTemplates[0] || { name: tf.file_name, target_file: tf.file_name }}
                        heightClass="h-full"
                    />
                }
                title={tf.file_name}
                subtitle={
                    defaultTmpl
                        ? `${t("active_default", "Default")}: ${defaultTmpl.name}`
                        : `${groupTemplates.length} ${groupTemplates.length === 1 ? t("workbench_template", "Template") : t("ql_templates", "Templates")} ${t("available", "Available")}`
                }
                statusColor={defaultTmpl ? "border-[var(--success)]" : undefined}
                imageOverlay={
                    <div className="absolute top-3 left-3 flex flex-wrap gap-1.5 max-w-[75%] z-30 pointer-events-none">
                        <div className={VAULT_CHIP_CLASS}>
                            <span className={`material-symbols-outlined !text-[12px] ${statusIconColor}`}>
                                {statusIcon}
                            </span>
                            <span>{statusLabel}</span>
                        </div>
                    </div>
                }
                badges={
                    <div className={VAULT_CHIP_CLASS}>
                        <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                            {t("icon_data_object", "data_object")}
                        </span>
                        <span>
                            {groupTemplates.length} {groupTemplates.length === 1 ? t("workbench_template", "Template") : t("ql_templates", "Templates")}
                        </span>
                    </div>
                }
                footer={
                    <div className="flex justify-between items-center w-full">
                        <span className="text-[10px] font-black text-[var(--subtext)] opacity-75 uppercase tracking-widest flex items-center gap-1.5 truncate pr-2">
                            {tf.created_at ? new Date(tf.created_at).toLocaleDateString() : t("status_active", "Active")}
                        </span>
                        <span className="text-[10px] font-black text-[var(--text)] group-hover:text-[var(--accent)] uppercase tracking-widest transition-all flex items-center gap-1 opacity-0 group-hover:opacity-100 translate-x-2 group-hover:translate-x-0 shrink-0">
                            {t("btn_view", "View")} <span className="text-base leading-none">&rarr;</span>
                        </span>
                    </div>
                }
            />
        );
    };

    const renderKitCategoryCard = (grp: { category: string; items: any[]; defaultKit: any | null; latestAt: string }) => {
        const statusLabel = grp.defaultKit
            ? t("active_default", "Default")
            : t("status_active", "Active");
        const statusIcon = grp.defaultKit
            ? t("icon_verified", "verified")
            : t("icon_architecture", "architecture");
        const statusIconColor = grp.defaultKit
            ? "text-[var(--success)]"
            : "text-[var(--accent)]";

        return (
            <UniversalCard
                key={`kit_cat_${grp.category}`}
                onClick={() => { setSelectedKitCategory(grp.category); setSelectedKitForPreview(null); }}
                layout="vertical"
                icon={t("icon_architecture", "architecture")}
                customIcon={
                    <DynamicCreationKitPreviewBanner
                        data={grp.defaultKit || grp.items[0] || { name: grp.category }}
                        heightClass="h-full"
                    />
                }
                title={grp.category}
                subtitle={
                    grp.defaultKit
                        ? `${t("active_default", "Default")}: ${grp.defaultKit.name}`
                        : `${grp.items.length} ${t("tab_creation_kits", "Creation Kits")} ${t("available", "Available")}`
                }
                imageOverlay={
                    <div className="absolute top-3 left-3 flex flex-wrap gap-1.5 max-w-[75%] z-30 pointer-events-none">
                        <div className={VAULT_CHIP_CLASS}>
                            <span className={`material-symbols-outlined !text-[12px] ${statusIconColor}`}>
                                {statusIcon}
                            </span>
                            <span>{statusLabel}</span>
                        </div>
                    </div>
                }
                badges={
                    <div className={VAULT_CHIP_CLASS}>
                        <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                            {t("icon_architecture", "architecture")}
                        </span>
                        <span>
                            {grp.items.length} {t("tab_creation_kits", "Creation Kits")}
                        </span>
                    </div>
                }
                footer={
                    <div className="flex justify-between items-center w-full">
                        <span className="text-[10px] font-black text-[var(--subtext)] opacity-75 uppercase tracking-widest flex items-center gap-1.5 truncate pr-2">
                            {grp.latestAt ? new Date(grp.latestAt).toLocaleDateString() : t("status_active", "Active")}
                        </span>
                        <span className="text-[10px] font-black text-[var(--text)] group-hover:text-[var(--accent)] uppercase tracking-widest transition-all flex items-center gap-1 opacity-0 group-hover:opacity-100 translate-x-2 group-hover:translate-x-0 shrink-0">
                            {t("btn_view", "View")} <span className="text-base leading-none">&rarr;</span>
                        </span>
                    </div>
                }
            />
        );
    };

    const renderTrackFileLeadCard = () => (
        <LiquidGlassAlertCard
            isAlertCard={true}
            tintedBorder={true}
            icon={t("icon_add_circle", "add_circle")}
            accentVar="var(--warning)"
            iconColorClass="text-[var(--warning)]"
            badgeIcon={t("icon_description", "description")}
            badgeLabel={t("ql_templates", "Templates")}
            overline={t("architect_templates", "Template Oversight")}
            title={t("template_track_file_title", "Track Config File")}
            description={t(
                "template_track_file_desc",
                "Register a configuration filename for community Workbench templates."
            )}
            actionLabel={t("auto_create", "Add")}
            actionIcon={t("icon_add", "add")}
            actionVariant="glass"
            onAction={() => setIsAddPanelOpen(true)}
            onClick={() => setIsAddPanelOpen(true)}
        />
    );

    const renderLanding = () => {
        const quickActions: HubOverviewQuickAction[] = [
            {
                id: "track_file",
                icon: t("icon_add_circle", "add_circle"),
                title: t("template_track_file_title", "Track Config File"),
                subtitle: t("templates_qa_track_sub", "Register a new configuration filename"),
                iconColorClass: "text-[var(--accent)]",
                onClick: () => setIsAddPanelOpen(true),
            },
            {
                id: "jump_flagged",
                icon: t("icon_flag", "flag"),
                title: t("flagged", "Flagged"),
                subtitle: `${flaggedFiles.length} ${t("templates_qa_flagged_sub", "Files with flagged templates")}`,
                isAlert: flaggedFiles.length > 0,
                iconColorClass: "text-[var(--warning)]",
                onClick: () => setActiveFilterTab("flagged"),
            },
            {
                id: "inspect_unassigned",
                icon: t("icon_verified", "verified"),
                title: t("templates_qa_defaults_title", "Pending Defaults"),
                subtitle: `${unverifiedDefaultFiles.length} ${t("templates_qa_defaults_sub", "Tracked files without a community default")}`,
                isAlert: unverifiedDefaultFiles.length > 0,
                iconColorClass: "text-[var(--warning)]",
                onClick: () => {
                    if (unverifiedDefaultFiles[0]) {
                        setSelectedFileGroup(unverifiedDefaultFiles[0].file_name);
                        setSelectedTemplateForPreview(null);
                    } else {
                        setActiveFilterTab("active");
                    }
                },
            },
            {
                id: "jump_active",
                icon: t("icon_description", "description"),
                title: t("status_active", "Active"),
                subtitle: `${trackedFiles.length} ${t("templates_qa_active_sub", "Tracked Workbench config files")}`,
                iconColorClass: "text-[var(--success)]",
                onClick: () => setActiveFilterTab("active"),
            },
        ];

        return (
            <HubOverviewLanding
                needsAttention={attentionFiles.slice(0, 3).map(renderTrackedFileCard)}
                needsAttentionSubtitle={t(
                    "templates_overview_attention_sub",
                    "Flagged templates or tracked configuration files awaiting a verified community default"
                )}
                needsAttentionSeverity={flaggedFiles.length > 0 ? "danger" : "warning"}
                quickActions={quickActions}
            >
                <HubOverviewSection
                    icon={t("icon_description", "description")}
                    iconColorClass="text-[var(--accent)]"
                    title={t("recent_active_files", "Recent Active")}
                    subtitle={t(
                        "templates_overview_active_sub",
                        "Tracked configuration files and verified community Workbench defaults"
                    )}
                    onJump={() => setActiveFilterTab("active")}
                    jumpTooltip={t("status_active", "Active")}
                    isEmpty={false}
                >
                    {renderTrackFileLeadCard()}
                    {trackedFiles.slice(0, 2).map(renderTrackedFileCard)}
                </HubOverviewSection>

                <HubOverviewSection
                    icon={t("icon_architecture", "architecture")}
                    iconColorClass="text-[var(--accent)]"
                    title={t("tab_creation_kits", "Creation Kits")}
                    subtitle={t(
                        "templates_overview_kits_sub",
                        "Select which community Creation Kits serve as the active Spoke Defaults by category"
                    )}
                    onJump={() => setActiveFilterTab("creation_kits")}
                    jumpTooltip={t("tab_creation_kits", "Creation Kits")}
                    isEmpty={kitCategoryGroups.length === 0}
                    emptyIcon={t("icon_architecture", "architecture")}
                    emptyTitle={t("empty_title_creation_kits", "No Creation Kits Found")}
                >
                    {kitCategoryGroups.slice(0, 3).map(renderKitCategoryCard)}
                </HubOverviewSection>

                <HubOverviewSection
                    icon={t("icon_flag", "flag")}
                    iconColorClass="text-[var(--warning)]"
                    title={t("recent_flagged_files", "Recent Flagged")}
                    subtitle={t(
                        "templates_overview_flagged_sub",
                        "Configuration files containing community-flagged Workbench templates"
                    )}
                    onJump={() => setActiveFilterTab("flagged")}
                    jumpTooltip={t("flagged", "Flagged")}
                    isEmpty={flaggedFiles.length === 0}
                    emptyIcon={t("icon_flag", "flag")}
                    emptyTitle={t("no_issues", "No Flagged Files")}
                >
                    {flaggedFiles.slice(0, 3).map(renderTrackedFileCard)}
                </HubOverviewSection>
            </HubOverviewLanding>
        );
    };

    return (
        <>
            <ElevatedHubLayout
                headerTitle={t("architect_templates", "Template Oversight")}
                headerSubtitle={t("architect_templates_desc", "Manage and review configuration templates.")}
                headerIcon={t("icon_description", "description")}
                headerIconColorClass="theme-text-accent"
                search={fileSearch}
                onSearchChange={setFileSearch}
                searchPlaceholder={(t("template_search_files", "Search tracked files...")) as string}
                tabs={tabs}
                activeTab={activeFilterTab}
                onTabChange={(tabId: string) => setActiveFilterTab(tabId as any)}
                hideSearch={activeFilterTab === 'overview'}
                primaryPopover={activeFilterTab !== 'overview' ? {
                    icon: t("icon_tune", "tune"),
                    label: t("filters", "Filters"),
                    content: (
                        <div className="flex flex-col w-[300px] p-4 text-left">
                            <div className="flex flex-col mb-5 w-full">
                                <div className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-80 mb-2.5 px-1 flex items-center gap-2">
                                    {t("sort_by", "SORT BY")}
                                </div>
                                <CustomDropdown
                                    flat={true}
                                    variant="pill"
                                    disableTint={true}
                                    value={fileSort}
                                    options={[{ id: "date", label: t("template_sort_date", "Date") }, { id: "name", label: t("sort_name", "Name") }]}
                                    onChange={(val: string[]) => setFileSort(val[0])}
                                />
                            </div>
                        </div>
                    )
                } : undefined}
            >
                {isLoading && trackedFiles.length === 0 ? (
                    <EmptyState
                        icon={t("icon_sync", "sync")}
                        title={t("intercepting", "Intercepting {Dispatches}...")}
                    />
                ) : activeFilterTab === 'overview' ? renderLanding() : activeFilterTab === 'creation_kits' ? (
                    <div className="flex flex-col gap-4 pb-16 animate-in fade-in slide-in-from-bottom-4 duration-500">
                        {kitCategoryGroups.length === 0 ? (
                            <EmptyState icon={t("icon_architecture", "architecture")} title={t("empty_title_creation_kits", "No Creation Kits Found")} className="col-span-full py-16" />
                        ) : (
                            <div className="sa-card-grid">
                                {kitCategoryGroups.map(renderKitCategoryCard)}
                            </div>
                        )}
                    </div>
                ) : (
                    <div className="flex flex-col gap-4 pb-16 animate-in fade-in slide-in-from-bottom-4 duration-500">
                        {isLoading ? (
                            <EmptyState
                                icon={t("icon_sync", "sync")}
                                title={t("intercepting", "Intercepting {Dispatches}...")}
                            />
                        ) : (activeFilterTab !== 'active' || Boolean(fileSearch.trim())) && processedFiles.length === 0 ? (
                            <EmptyState icon={t("icon_architecture", "architecture")} title={t("no_tracked_files", "No tracked files")} className="col-span-full py-16" />
                        ) : (
                            <div className="sa-card-grid">
                                {activeFilterTab === 'active' && !fileSearch.trim() && renderTrackFileLeadCard()}
                                {processedFiles.map(renderTrackedFileCard)}
                            </div>
                        )}
                    </div>
                )}
            </ElevatedHubLayout>

            <SidePanel
                isOpen={isAddPanelOpen}
                onClose={() => setIsAddPanelOpen(false)}
                title={t("add_target_file", "Add Target File")}
                subtitle={t("desc_file_name", "Track a new configuration file")}
                icon={t("icon_add", "add")}
                iconColorClass="text-[var(--accent)]"
                headerActions={
                    <PanelHeaderGroup>
                        <PanelHeaderButton
                            icon={t("icon_check", "check")}
                            variant="success"
                            tooltip={t("save_meta", "Save File")}
                            disabled={!newFileName.trim()}
                            onClick={handleAddSubmit}
                        />
                    </PanelHeaderGroup>
                }
            >
                <div className="flex flex-col h-full gap-6">
                    <SidePanelHeroCard
                        title={newFileName.trim() || t("add_target_file", "Add Target File")}
                        subtitle={t("desc_file_name", "Specify the exact configuration filename to track.")}
                        label={t("architect_templates", "Template Oversight")}
                        icon={t("icon_description", "description")}
                        variant="accent"
                    />
                    <SidePanelTitleInput
                        value={newFileName}
                        onChange={setNewFileName}
                        onKeyDown={(e) => e.key === 'Enter' && handleAddSubmit()}
                        placeholder={t("ph_file_name", "e.g. mod_settings.ini")}
                        subtitle={t("author_filename", "Target File Name")}
                        autoFocus
                    />
                </div>
            </SidePanel>

            <SidePanel
                isOpen={!!selectedFileGroup}
                onClose={() => setSelectedFileGroup(null)}
                title={t("ui_template_config", "Template Configuration")}
                subtitle={t("manage_community_defaults", "Manage community defaults")}
                icon={t("icon_description", "description")}
                iconColorClass="text-[var(--accent)]"
                isResizable={false}
                widthClass="w-full md:w-[900px]"
            >
                <div className="flex flex-col gap-5 pb-8">
                    <SidePanelHeroCard
                        title={selectedFileGroup || t("ui_template_config", "Template Configuration")}
                        subtitle={t("manage_community_defaults", "Manage community defaults")}
                        label={t("architect_templates", "Template Oversight")}
                        icon={t("icon_description", "description")}
                        variant="accent"
                    >
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full">
                            <StatBox
                                label={t("available", "Available Templates")}
                                value={processedTemplates.length}
                                icon={t("icon_data_object", "data_object")}
                                iconColorClass="text-[var(--accent)]"
                            />
                            <StatBox
                                label={t("active_default", "Active Sanctuary Default")}
                                value={processedTemplates.find(t => t.is_community_default)?.name || "--"}
                                icon={t("icon_verified", "verified")}
                                iconColorClass="text-[var(--success)]"
                            />
                        </div>
                    </SidePanelHeroCard>

                    {processedTemplates.find(t => t.is_community_default) && (
                        <UniversalGroup
                            title={t("active_default", "Active Sanctuary Default")}
                            icon={t("icon_verified", "verified")}
                        >
                            {(() => {
                                const defaultTmpl = processedTemplates.find(t => t.is_community_default)!;
                                return (
                                    <UniversalCard
                                        onClick={() => setSelectedTemplateForPreview(defaultTmpl)}
                                        onContextMenu={(e) => {
                                            openSanctuaryContextMenu(e, [
                                                {
                                                    label: t("preview_title", "Preview"),
                                                    icon: t("icon_visibility", "visibility"),
                                                    onClick: () => setSelectedTemplateForPreview(defaultTmpl),
                                                },
                                                {
                                                    label: t("copy", "Copy"),
                                                    icon: t("icon_content_copy", "content_copy"),
                                                    dividerBefore: true,
                                                    onClick: () => navigator.clipboard?.writeText(String(defaultTmpl.name || defaultTmpl.targetFile || "")),
                                                },
                                            ]);
                                        }}
                                        layout="vertical"
                                        icon={t("icon_data_object", "data_object")}
                                        customIcon={<DynamicTemplatePreviewBanner data={defaultTmpl} heightClass="h-full" />}
                                        title={defaultTmpl.name || defaultTmpl.targetFile}
                                        subtitle={defaultTmpl.description || t("no_desc", "No description provided.")}
                                        statusColor="border-[var(--success)]"
                                        imageOverlay={
                                            <div className="absolute top-3 left-3 flex flex-wrap gap-1.5 max-w-[75%] z-30 pointer-events-none">
                                                <div className={VAULT_CHIP_CLASS}>
                                                    <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
                                                        {t("icon_verified", "verified")}
                                                    </span>
                                                    <span>{t("active_default", "Default")}</span>
                                                </div>
                                            </div>
                                        }
                                        badges={
                                            <div className={VAULT_CHIP_CLASS}>
                                                <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                                                    {t("icon_person", "person")}
                                                </span>
                                                <span>{defaultTmpl.author || t("unknown", "Unknown")}</span>
                                            </div>
                                        }
                                        footer={
                                            <div className="flex justify-between items-center w-full">
                                                <span className="text-[10px] font-black text-[var(--subtext)] opacity-75 uppercase tracking-widest flex items-center gap-1.5 truncate pr-2">
                                                    <span className="material-symbols-outlined !text-[12px] opacity-70">{t("icon_calendar_today", "calendar_today")}</span>
                                                    {new Date(defaultTmpl.created_at).toLocaleDateString()}
                                                </span>
                                                <span className="text-[10px] font-black text-[var(--text)] group-hover:text-[var(--accent)] uppercase tracking-widest transition-all flex items-center gap-1 opacity-0 group-hover:opacity-100 translate-x-2 group-hover:translate-x-0 shrink-0">
                                                    {t("preview_title", "Preview")} <span className="text-base leading-none">&rarr;</span>
                                                </span>
                                            </div>
                                        }
                                    />
                                );
                            })()}
                        </UniversalGroup>
                    )}

                    <UniversalGroup
                        title={t("available", "Available Templates")}
                        icon={t("icon_folder_open", "folder_open")}
                    >
                        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                            <div className="flex-1 relative min-w-0">
                                <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-[var(--subtext)] !text-[16px]">{t("icon_search", "search")}</span>
                                <input
                                    type="text"
                                    placeholder={t("search_tmpl", "Search templates...")}
                                    value={tmplSearch}
                                    onChange={(e) => setTmplSearch(e.target.value)}
                                    className="w-full h-11 pl-10 pr-4 rounded-2xl glass-panel border border-[color-mix(in_srgb,var(--text)_10%,transparent)] focus:border-[color-mix(in_srgb,var(--accent)_50%,transparent)] transition-colors bg-[color-mix(in_srgb,var(--text)_5%,transparent)] text-[12px] font-bold text-[var(--text)] placeholder:text-[var(--subtext)] outline-none"
                                />
                            </div>
                            <div className="shrink-0 w-full sm:w-48">
                                <CustomDropdown
                                    disableTint={true}
                                    value={tmplSort}
                                    options={[
                                        { id: "date", label: t("sort_newest", "Newest") },
                                        { id: "name", label: t("sort_name", "Name") },
                                        { id: "downloads", label: t("sort_downloads", "Downloads") }
                                    ]}
                                    onChange={(val: string[]) => setTmplSort(val[0])}
                                />
                            </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pb-2">
                            {processedTemplates.filter(t => !t.is_community_default).length === 0 ? (
                                <EmptyState icon={t("icon_folder_open", "folder_open")} title={t("no_additional", "No additional templates")} className="col-span-full py-8" />
                            ) : processedTemplates.filter(t => !t.is_community_default).map((tmpl) => {
                                const isFlagged = flaggedTemplateIds.includes(tmpl.id);
                                return (
                                    <UniversalCard
                                        key={tmpl.id}
                                        onClick={() => setSelectedTemplateForPreview(tmpl)}
                                        onContextMenu={(e) => {
                                            openSanctuaryContextMenu(e, [
                                                {
                                                    label: t("preview_title", "Preview"),
                                                    icon: t("icon_visibility", "visibility"),
                                                    onClick: () => setSelectedTemplateForPreview(tmpl),
                                                },
                                                {
                                                    label: t("copy", "Copy"),
                                                    icon: t("icon_content_copy", "content_copy"),
                                                    dividerBefore: true,
                                                    onClick: () => navigator.clipboard?.writeText(String(tmpl.name || tmpl.targetFile || "")),
                                                },
                                            ]);
                                        }}
                                        layout="vertical"
                                        icon={t("icon_data_object", "data_object")}
                                        customIcon={<DynamicTemplatePreviewBanner data={tmpl} heightClass="h-full" />}
                                        title={tmpl.name || tmpl.targetFile}
                                        subtitle={tmpl.description || t("no_desc", "No description provided.")}
                                        imageOverlay={
                                            <div className="absolute top-3 left-3 flex flex-wrap gap-1.5 max-w-[75%] z-30 pointer-events-none">
                                                <div className={VAULT_CHIP_CLASS}>
                                                    <span className={`material-symbols-outlined !text-[12px] ${isFlagged ? "text-[var(--warning)]" : "text-[var(--accent)]"}`}>
                                                        {isFlagged ? t("icon_flag", "flag") : t("icon_data_object", "data_object")}
                                                    </span>
                                                    <span>{isFlagged ? t("flagged", "Flagged") : t("status_active", "Active")}</span>
                                                </div>
                                            </div>
                                        }
                                        badges={
                                            <div className={VAULT_CHIP_CLASS}>
                                                <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                                                    {t("icon_person", "person")}
                                                </span>
                                                <span>{tmpl.author || t("unknown", "Unknown")}</span>
                                            </div>
                                        }
                                        footer={
                                            <div className="flex justify-between items-center w-full">
                                                <span className="text-[10px] font-black text-[var(--subtext)] opacity-75 uppercase tracking-widest flex items-center gap-1.5 truncate pr-2">
                                                    <span className="material-symbols-outlined !text-[12px] opacity-70">{t("icon_calendar_today", "calendar_today")}</span>
                                                    {new Date(tmpl.created_at).toLocaleDateString()}
                                                </span>
                                                <span className="text-[10px] font-black text-[var(--text)] group-hover:text-[var(--accent)] uppercase tracking-widest transition-all flex items-center gap-1 opacity-0 group-hover:opacity-100 translate-x-2 group-hover:translate-x-0 shrink-0">
                                                    {t("preview_title", "Preview")} <span className="text-base leading-none">&rarr;</span>
                                                </span>
                                            </div>
                                        }
                                    />
                                );
                            })}
                        </div>
                    </UniversalGroup>
                </div>
            </SidePanel>

            <SidePanel
                isOpen={!!selectedTemplateForPreview}
                onClose={() => setSelectedTemplateForPreview(null)}
                title={selectedTemplateForPreview?.name || selectedTemplateForPreview?.targetFile || t("preview_title", "Preview")}
                subtitle={t("preview_subtitle", "Template Preview")}
                icon={t("icon_visibility", "visibility")}
                iconColorClass="text-[var(--accent)]"
                isResizable={false}
                widthClass="w-full md:w-[850px]"
                backdropZ="z-[45000]"
                panelZ="z-[45001]"
                noBackdropDim={true}
                headerActions={
                    selectedTemplateForPreview ? (
                        <PanelHeaderGroup>
                            {selectedTemplateForPreview.is_community_default ? (
                                <PanelHeaderButton icon={t("icon_verified", "verified")} variant="success" tooltip={t("active_default", "Active Default")} disabled={true} />
                            ) : (
                                <PanelHeaderButton icon={t("icon_check", "check")} variant="success" tooltip={isSettingDefault === selectedTemplateForPreview.id ? t("setting", "Setting...") : t("set_default", "Set Default")} disabled={isSettingDefault === selectedTemplateForPreview.id} onClick={() => handleSetDefault(selectedTemplateForPreview)} />
                            )}
                        </PanelHeaderGroup>
                    ) : null
                }
            >
                {selectedTemplateForPreview && (
                    <div className="flex flex-col w-full gap-5 pb-8">
                        <SidePanelHeroCard
                            title={selectedTemplateForPreview.name || selectedTemplateForPreview.targetFile || t("preview_title", "Preview")}
                            subtitle={selectedTemplateForPreview.description || t("preview_subtitle", "Template Preview")}
                            label={selectedTemplateForPreview.targetFile || t("ui_template_config", "Template Configuration")}
                            icon={t("icon_visibility", "visibility")}
                            variant={selectedTemplateForPreview.is_community_default ? "success" : "accent"}
                            badges={selectedTemplateForPreview.is_community_default ? [
                                {
                                    icon: t("icon_verified", "verified"),
                                    label: t("active_default", "Active Sanctuary Default"),
                                    colorClass: "text-[var(--success)] border-[color-mix(in_srgb,var(--success)_35%,transparent)]"
                                }
                            ] : undefined}
                        />

                        <UniversalGroup
                            title={t("preview_subtitle", "Template Preview")}
                            icon={t("icon_visibility", "visibility")}
                        >
                            <TemplatePreviewer templateData={selectedTemplateForPreview.parsedData} compact={false} />
                        </UniversalGroup>
                    </div>
                )}
            </SidePanel>

            <SidePanel
                isOpen={!!selectedKitCategory}
                onClose={() => setSelectedKitCategory(null)}
                title={selectedKitCategory || t("tab_creation_kits", "Creation Kits")}
                subtitle={t("manage_community_defaults", "Manage community defaults")}
                icon={t("icon_architecture", "architecture")}
                iconColorClass="text-[var(--accent)]"
                isResizable={false}
                widthClass="w-full md:w-[900px]"
            >
                {(() => {
                    const catKits = creationKits.filter(
                        (k) => k.kitCategory === selectedKitCategory && k.is_public !== false
                    );
                    const defaultKit = catKits.find((k) => k.is_community_default) || null;
                    return (
                        <div className="flex flex-col gap-5 pb-8">
                            <SidePanelHeroCard
                                title={selectedKitCategory || t("tab_creation_kits", "Creation Kits")}
                                subtitle={t("manage_community_defaults", "Manage community defaults")}
                                label={t("tab_creation_kits", "Creation Kits")}
                                icon={t("icon_architecture", "architecture")}
                                variant="accent"
                            >
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full">
                                    <StatBox
                                        label={t("available", "Available")}
                                        value={catKits.length}
                                        icon={t("icon_architecture", "architecture")}
                                        iconColorClass="text-[var(--accent)]"
                                    />
                                    <StatBox
                                        label={t("active_default", "Default")}
                                        value={defaultKit?.name || "--"}
                                        icon={t("icon_verified", "verified")}
                                        iconColorClass="text-[var(--success)]"
                                    />
                                </div>
                            </SidePanelHeroCard>

                            <UniversalGroup
                                title={t("tab_creation_kits", "Creation Kits")}
                                icon={t("icon_architecture", "architecture")}
                            >
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pb-2">
                                    {catKits.map((kitRow) => (
                                        <UniversalCard
                                            key={kitRow.id}
                                            onClick={() => setSelectedKitForPreview(kitRow)}
                                            layout="vertical"
                                            icon={t("icon_architecture", "architecture")}
                                            customIcon={<DynamicCreationKitPreviewBanner data={kitRow} heightClass="h-full" />}
                                            title={kitRow.name}
                                            subtitle={kitRow.description || t("no_desc", "No description provided.")}
                                            imageOverlay={
                                                <div className="absolute top-3 left-3 flex flex-wrap gap-1.5 max-w-[75%] z-30 pointer-events-none">
                                                    <div className={VAULT_CHIP_CLASS}>
                                                        <span className={`material-symbols-outlined !text-[12px] ${kitRow.is_community_default ? "text-[var(--success)]" : "text-[var(--accent)]"}`}>
                                                            {kitRow.is_community_default ? t("icon_verified", "verified") : t("icon_architecture", "architecture")}
                                                        </span>
                                                        <span>
                                                            {kitRow.is_community_default ? t("active_default", "Default") : t("status_active", "Active")}
                                                        </span>
                                                    </div>
                                                </div>
                                            }
                                            badges={
                                                <div className={VAULT_CHIP_CLASS}>
                                                    <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                                                        {t("icon_person", "person")}
                                                    </span>
                                                    <span>{kitRow.author || t("unknown", "Unknown")}</span>
                                                </div>
                                            }
                                            footer={
                                                <div className="flex justify-between items-center w-full">
                                                    <span className="text-[10px] font-black text-[var(--subtext)] opacity-75 uppercase tracking-widest flex items-center gap-1.5 truncate pr-2">
                                                        <span className="material-symbols-outlined !text-[12px] opacity-70">{t("icon_calendar_today", "calendar_today")}</span>
                                                        {kitRow.created_at ? new Date(kitRow.created_at).toLocaleDateString() : ""}
                                                    </span>
                                                    <span className="text-[10px] font-black text-[var(--text)] group-hover:text-[var(--accent)] uppercase tracking-widest transition-all flex items-center gap-1 opacity-0 group-hover:opacity-100 translate-x-2 group-hover:translate-x-0 shrink-0">
                                                        {t("preview_title", "Preview")} <span className="text-base leading-none">&rarr;</span>
                                                    </span>
                                                </div>
                                            }
                                        />
                                    ))}
                                </div>
                            </UniversalGroup>
                        </div>
                    );
                })()}
            </SidePanel>

            <SidePanel
                isOpen={!!selectedKitForPreview}
                onClose={() => setSelectedKitForPreview(null)}
                title={selectedKitForPreview?.name || t("preview_title", "Preview")}
                subtitle={t("creation_kit_inspector", "Creation Kit Inspector")}
                icon={t("icon_architecture", "architecture")}
                iconColorClass="text-[var(--accent)]"
                isResizable={false}
                widthClass="w-full md:w-[850px]"
                backdropZ="z-[45000]"
                panelZ="z-[45001]"
                noBackdropDim={true}
                headerActions={
                    selectedKitForPreview ? (
                        <PanelHeaderGroup>
                            {selectedKitForPreview.is_community_default ? (
                                <PanelHeaderButton
                                    icon={t("icon_verified", "verified")}
                                    variant="success"
                                    tooltip={t("active_default", "Default")}
                                    disabled={true}
                                />
                            ) : (
                                <PanelHeaderButton
                                    icon={t("icon_check", "check")}
                                    variant="success"
                                    tooltip={isSettingDefault === selectedKitForPreview.id ? t("setting", "Setting...") : t("set_default", "Set Default")}
                                    disabled={isSettingDefault === selectedKitForPreview.id}
                                    onClick={() => handleSetDefaultKit(selectedKitForPreview)}
                                />
                            )}
                        </PanelHeaderGroup>
                    ) : null
                }
            >
                {selectedKitForPreview && (
                    <div className="flex flex-col w-full gap-5 pb-8">
                        <SidePanelHeroCard
                            title={selectedKitForPreview.name}
                            subtitle={selectedKitForPreview.description || ""}
                            label={selectedKitForPreview.kitCategory}
                            icon={t("icon_architecture", "architecture")}
                            variant={selectedKitForPreview.is_community_default ? "success" : "accent"}
                        />
                        <UniversalGroup
                            title={`${t("kit_fields_count_lbl", "Form Fields")} (${(selectedKitForPreview.parsedData?.fields || []).length})`}
                            icon={t("icon_dynamic_form", "dynamic_form")}
                        >
                            <div className="flex flex-col gap-2">
                                {(selectedKitForPreview.parsedData?.fields || []).map((f: any, idx: number) => (
                                    <div
                                        key={`${f.id}_${idx}`}
                                        className="px-3.5 py-2.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-center justify-between gap-2"
                                    >
                                        <span className="text-xs font-bold text-[var(--text)]">{f.label || f.id}</span>
                                        <span className={`${VAULT_CHIP_CLASS} ml-auto px-2 py-0.5 text-[9px] font-mono font-bold text-[var(--accent)]`}>
                                            {f.field_type}
                                        </span>
                                    </div>
                                ))}
                            </div>
                        </UniversalGroup>
                    </div>
                )}
            </SidePanel>
        </>
    );
}
