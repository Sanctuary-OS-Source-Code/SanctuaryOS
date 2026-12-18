import { useEffect, useState } from "react";
import {
  SidePanel,
  SidePanelFilterBar,
  SidePanelHeroCard,
  UniversalGroup,
  StatBox,
  ActionButton,
  PanelHeaderGroup,
  PanelHeaderButton,
  DashboardStatTile,
  CustomDropdown,
  EmptyState,
  VAULT_CHIP_CLASS,
} from "../../shared";
import {
  type SpokeComplianceInfraction,
} from "../../utils/spokeInfractionsClient";
import {
  SpokeInfractionCard,
  SpokeInfractionDossierSidePanel,
} from "../../side-panels/SpokeInfractionDossierSidePanel";
import {
  normalizeSchemaSlot,
  normalizeTestMinRole,
  type SchemaTestMinRole,
} from "../../utils/schemaChannel";
import { SidePanelTitleInput } from "../../components/layouts/ElevatedHubLayout";
import MasonEditorPanel from "../MasonEditorPanel";
import { CANONICAL_DIRECTIVES } from "../../utils/directivesSync";
import { InteractiveForkingGuideView } from "../../components/InteractiveForkingGuideView";
import MarkdownRenderer from "../../shared-components/MarkdownRenderer";
import { StructuredReleaseNotesView, LegalDocVersionInfoBlock } from "../../components/release-notes/ReleaseMarkdownViewer";
import { cleanPostBodyForViewer } from "../../components/release-notes/releaseMarkdownParser";
import TicketDossierSidePanel from "../../side-panels/TicketDossierSidePanel";
import WayfinderSupportSidePanel from "../../side-panels/WayfinderSupportSidePanel";
import { WayfinderDonationSetupSidePanel } from "../../side-panels/WayfinderSidePanels";
import { openSanctuaryCodex } from "../../side-panels/SanctuaryCodexSidePanel";
import { SpokeDatabaseHealthCard } from "../../components/SpokeDatabaseHealthCard";
import { PartnerOnboardingChecklistCard } from "../../components/PartnerOnboardingChecklist";

export function WayfinderSchemasSidePanels({
  t,
  td,
  pushStatus,
  canManageSpokeDonations,
  activeWorkspaceId,
  activeWs,
  activeSpokePanel,
  setActiveSpokePanel,
  isSeverPanelOpen = false,
  setIsSeverPanelOpen,
  uplinkUrl,
  setUplinkUrl,
  uplinkAnonKey,
  setUplinkAnonKey,
  uplinkServiceKey,
  setUplinkServiceKey,
  updatingKeys,
  credentialStatus,
  rotatingToken,
  severReason,
  setSeverReason,
  setSeverConfirmText,
  severConfirmText,
  setConfirmSever,
  confirmSever,
  isSevering,
  isSeverPhraseValid,
  forkTab,
  setForkTab,
  forkModeIdx,
  setForkModeIdx,
  sqlSchemaTab,
  setSqlSchemaTab,
  setForkViewMode,
  forkViewMode,
  setIsCovenantPanelOpen,
  isCovenantPanelOpen,
  setCovenantDocTab,
  covenantDocTab,
  setCovenantViewMode,
  covenantViewMode,
  stableVersion,
  selectedTicket,
  setSelectedTicket,
  isCreateSupportOpen,
  setIsCreateSupportOpen,
  syncedPartnersMd,
  syncedComplianceMd,
  syncedPartnersTitle,
  syncedComplianceTitle,
  syncedPartnersUpdatedAt,
  syncedComplianceUpdatedAt,
  syncedForkingSchema,
  cleanForkingReferenceMd,
  mason,
  showTimeline,
  setShowTimeline,
  problemsList,
  setProblemsList,
  activeVersionTimestamp,
  setActiveVersionTimestamp,
  editorRef,
  setEditorRef,
  isCreatePanelOpen,
  setIsCreatePanelOpen,
  createFileName,
  setCreateFileName,
  createFileExt,
  setCreateFileExt,
  showReference,
  setShowReference,
  referenceData,
  referenceLabel,
  splitRatio,
  isFullscreen,
  setIsFullscreen,
  openFiles,
  setOpenFiles,
  activeFileIndex,
  setActiveFileIndex,
  validateContent,
  closeFile,
  handleEditorChange,
  handleCreateSubmit,
  isResizing,
  isLight,
  handleEditorWillMount,
  loadDonationConfig,
  handleCopyUplinkBundle,
  handleCopySpokeSql,
  handleUpdateKeys,
  handleRotateGatewayToken,
  launchStage,
  pendingLaunchStage,
  setPendingLaunchStage,
  stageReason,
  setStageReason,
  updatingLaunchStage,
  handleUpdateLaunchStage,
  handleCutTheCord,
  handleConnectAsExternal,
  externalConnectedId,
  isSchemaChannelsPanelOpen,
  setIsSchemaChannelsPanelOpen,
  savingSchemaChannels,
  schemaChannelMeta,
  switchWorkspaceSchemaChannel,
  handleSaveSchemaChannelAssignments,
  handleCloneLiveAsTestSchema,
  handleImport,
  schemaFiles,
  saveFile,
  activeFile,
  isDirty,
  validationStats,
  addMissingStrings,
  purgeDeprecatedStrings,
  jumpToNextEmpty,
  spokeInfractions = [],
  loadingInfractions = false,
  acknowledgingInfractionId = null,
  onRefreshInfractions,
  onAcknowledgeInfraction,
  spokeOnboardingTicket = null,
  spokeOnboardingGame = null,
  onSpokeOnboardingUpdated,
}: any) {
  const [spokeSetupSubTab, setSpokeSetupSubTab] = useState<"setup" | "checklist">("setup");

  useEffect(() => {
    if (activeSpokePanel === "checklist") {
      setSpokeSetupSubTab("checklist");
    } else if (activeSpokePanel === "setup") {
      setSpokeSetupSubTab("setup");
    }
  }, [activeSpokePanel]);
  const [infractionFilter, setInfractionFilter] = useState<"all" | "active" | "resolved">("all");
  const [selectedInfraction, setSelectedInfraction] =
    useState<SpokeComplianceInfraction | null>(null);
  const [isStackedForkingOpen, setIsStackedForkingOpen] = useState(false);
  const [selectedLiveId, setSelectedLiveId] = useState("");
  const [selectedTestId, setSelectedTestId] = useState("");
  const [selectedTestMinRole, setSelectedTestMinRole] =
    useState<SchemaTestMinRole>("architect");

  useEffect(() => {
    if (!isSchemaChannelsPanelOpen) return;
    const filesArr = Array.isArray(schemaFiles) ? schemaFiles : [];
    const liveFile =
      filesArr.find((f: any) => normalizeSchemaSlot(f.schema_slot) === "live") ||
      filesArr[0];
    const testFile = filesArr.find(
      (f: any) => normalizeSchemaSlot(f.schema_slot) === "test"
    );
    const liveIdVal = liveFile
      ? String(liveFile.name || "").replace(/\.json$/i, "").trim().toLowerCase()
      : "";
    const testIdVal = testFile
      ? String(testFile.name || "").replace(/\.json$/i, "").trim().toLowerCase()
      : "";
    setSelectedLiveId(liveIdVal);
    setSelectedTestId(testIdVal);
    setSelectedTestMinRole(
      normalizeTestMinRole(
        testFile?.test_min_role || schemaChannelMeta?.testMinRole || "architect"
      )
    );
  }, [isSchemaChannelsPanelOpen, schemaFiles, schemaChannelMeta?.testMinRole]);

  const channelFileOptions = (Array.isArray(schemaFiles) ? schemaFiles : []).map(
    (sf: any) => {
      const id = String(sf.name || "").replace(/\.json$/i, "").trim().toLowerCase();
      return {
        id,
        label: `${sf.displayTitle || id} (v${sf.version || 1} • ${sf.name})`,
      };
    }
  );
  const testDropdownOptions = [
    {
      id: "",
      label: t("schema_no_test_assigned", "None — Disable Beta Channel"),
    },
    ...channelFileOptions.filter((opt) => opt.id !== selectedLiveId),
  ];

  const testRoleChoices: Array<{
    id: SchemaTestMinRole;
    label: string;
    desc: string;
    icon: string;
  }> = [
    {
      id: "wayfinder",
      label: t("schema_role_wayfinder_short", "Wayfinders Only"),
      desc: t("schema_role_wayfinder_desc", "Only Spoke Wayfinders & Keepers."),
      icon: t("icon_admin_panel_settings", "admin_panel_settings"),
    },
    {
      id: "oversight",
      label: t("schema_role_oversight_short", "Oversight+"),
      desc: t("schema_role_oversight_desc", "Oversight Command and Wayfinders."),
      icon: t("icon_gavel", "gavel"),
    },
    {
      id: "architect",
      label: t("schema_role_architect_short", "Architect+"),
      desc: t("schema_role_architect_desc", "Architects, Oversight, and Wayfinders."),
      icon: t("icon_architecture", "architecture"),
    },
    {
      id: "mason",
      label: t("schema_role_mason_short", "{Mason}+"),
      desc: t("schema_role_mason_desc", "Verified {Masons} and all Spoke staff."),
      icon: t("icon_construction", "construction"),
    },
    {
      id: "citizen",
      label: t("schema_role_citizen_all", "All {Citizens} (Public Beta)"),
      desc: t("schema_role_citizen_desc", "Anyone may opt into Beta in {Settings}."),
      icon: t("icon_groups", "groups"),
    },
  ];
  return (
    <>
      <SidePanel
        isOpen={activeSpokePanel === "setup" || activeSpokePanel === "checklist"}
        onClose={() => setActiveSpokePanel(null)}
        title={t("wf_card_spoke_setup_title", "Spoke Setup & Maintenance")}
        subtitle={activeWs?.name || activeWs?.schema_id || "SPOKE"}
        icon={t("icon_router", "router")}
        iconColorClass="text-[var(--accent)]"
        widthClass="w-[90vw] md:w-[680px]"
        headerActions={
          <PanelHeaderGroup>
            <PanelHeaderButton
              icon={t("icon_menu_book", "menu_book")}
              tooltip={t("codex_panel_title", "Guides & Legal")}
              onClick={() => openSanctuaryCodex({ domain: "guides", doc: "forking" })}
            />
            <PanelHeaderButton
              icon={t("icon_content_copy", "content_copy")}
              tooltip={t("spoke_copy_uplink_bundle", "Copy Uplink Bundle")}
              onClick={handleCopyUplinkBundle}
            />
            <PanelHeaderButton
              icon={t("icon_sync_lock", "sync_lock")}
              variant="accent"
              disabled={updatingKeys || !uplinkServiceKey.trim()}
              tooltip={t("wf_uplink_btn_update_keys", "Update Active Uplink Keys")}
              onClick={handleUpdateKeys}
            />
          </PanelHeaderGroup>
        }
      >
        <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
          <SidePanelHeroCard
            icon={t("icon_router", "router")}
            overline={t("wf_uplink_node_telemetry", "Spoke Node Telemetry")}
            title={t("wf_card_spoke_setup_title", "Spoke Setup & Maintenance")}
            description={t(
              "wf_card_spoke_setup_desc",
              "Inspect Spoke node telemetry, rotate Spoke Gateway Tokens and Anon keys, verify Hub handshake status, and copy a secret-free SANCTUARY-UPLINK:// bundle."
            )}
            badge={activeWs?.schema_id || activeWorkspaceId || "SPOKE"}
            badgeIcon={t("icon_check_circle", "check_circle")}
            variant="accent"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <StatBox
                label={t("wf_uplink_schema_label", "Active Schema ID")}
                value={activeWs?.schema_id || activeWorkspaceId || "--"}
                icon={t("icon_fingerprint", "fingerprint")}
                iconColorClass="text-[var(--accent)]"
              />
              <StatBox
                label={t("wf_db_sync", "Database Uplink")}
                value={t("auto_synchronized", "SYNCHRONIZED")}
                icon={t("icon_cloud_done", "cloud_done")}
                iconColorClass="text-[var(--success)]"
              />
            </div>
          </SidePanelHeroCard>

          <SidePanelFilterBar className="grid-cols-2 gap-3">
            <DashboardStatTile
              variant="filter"
              className="!w-full"
              icon={t("icon_router", "router")}
              label={t("spoke_ctrl_tab_config_over", "Node & Handshake")}
              number={t("wf_card_spoke_setup_short", "Setup & Health")}
              isActive={spokeSetupSubTab === "setup"}
              onClick={() => setSpokeSetupSubTab("setup")}
            />
            <DashboardStatTile
              variant="filter"
              className="!w-full"
              icon={t("icon_checklist", "checklist")}
              label={t("spoke_app_tab_checklist_over", "5-Stage Roadmap")}
              number={t("spoke_app_tab_checklist", "Onboarding Checklist")}
              isActive={spokeSetupSubTab === "checklist"}
              onClick={() => setSpokeSetupSubTab("checklist")}
            />
          </SidePanelFilterBar>

          {spokeSetupSubTab === "checklist" ? (
            <PartnerOnboardingChecklistCard
              ticket={spokeOnboardingTicket}
              linkedGame={spokeOnboardingGame || activeWs}
              viewerRole="wayfinder"
              onTicketUpdated={(updated) => {
                onSpokeOnboardingUpdated?.(updated);
              }}
            />
          ) : (
            <>

          <SpokeDatabaseHealthCard
            gameId={String(activeWs?.game_id || activeWs?.id || activeWorkspaceId || "")}
            supabaseUrl={uplinkUrl || activeWs?.supabase_url || ""}
            supabaseAnonKey={uplinkAnonKey || activeWs?.supabase_anon_key || ""}
            spokeGatewayToken={uplinkServiceKey}
            autoRunOnMount={true}
          />

          <UniversalGroup
            title={t("wf_spoke_url_creds_group", "Spoke URL & Credentials")}
            icon={t("icon_dns", "dns")}
          >
            <div className="flex flex-col gap-3 w-full">
              <div className="flex flex-col gap-1.5">
                <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-75 ml-1">
                  {t("ui_supabase_url", "Supabase Project URL")}
                </label>
                <input
                  type="text"
                  value={uplinkUrl}
                  onChange={(e) => setUplinkUrl(e.target.value)}
                  placeholder={t("ui_supabase_url", "Supabase Project URL")}
                  className="w-full glass-surface rounded-xl px-4 py-2.5 text-xs no-text-case font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_10%,transparent)] focus:outline-none focus:border-[var(--accent)]"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-75 ml-1">
                  {t("ui_supabase_key", "Supabase Anon Key")}
                </label>
                <input
                  type="text"
                  value={uplinkAnonKey}
                  onChange={(e) => setUplinkAnonKey(e.target.value)}
                  placeholder={t("ui_supabase_key", "Supabase Anon Key")}
                  className="w-full glass-surface rounded-xl px-4 py-2.5 text-xs no-text-case font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_10%,transparent)] focus:outline-none focus:border-[var(--accent)]"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-75 ml-1">
                  {t("spoke_gateway_token_label", "Spoke Gateway Token")}
                </label>
                <input
                  type="password"
                  value={uplinkServiceKey}
                  onChange={(e) => setUplinkServiceKey(e.target.value)}
                  placeholder={t(
                    "spoke_gateway_token_ph",
                    "spk_gw_... (scoped HMAC token, or leave blank to keep sealed credential)"
                  )}
                  className="w-full glass-surface rounded-xl px-4 py-2.5 text-xs no-text-case font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_10%,transparent)] focus:outline-none focus:border-[var(--accent)]"
                />
              </div>
              <ActionButton
                variant="glass"
                icon={t("icon_sync_lock", "sync_lock")}
                onClick={handleUpdateKeys}
                disabled={updatingKeys || !uplinkServiceKey.trim()}
                className="w-full justify-center !py-2.5"
              >
                {t("wf_uplink_btn_update_keys", "Update Active Uplink Keys")}
              </ActionButton>
            </div>
          </UniversalGroup>

          <UniversalGroup
            title={t("wf_uplink_key_rotation_title", "Handshake & Key Rotation")}
            icon={t("icon_vpn_key", "vpn_key")}
          >
            <div className="flex flex-col gap-3 w-full">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className={VAULT_CHIP_CLASS}>
                  <span
                    className={`material-symbols-outlined !text-[12px] ${
                      !credentialStatus?.has_credential
                        ? "text-[var(--danger)]"
                        : credentialStatus?.credential_kind !== "spoke_gateway"
                          ? "text-[var(--warning)]"
                          : "text-[var(--success)]"
                    }`}
                  >
                    {credentialStatus?.has_credential
                      ? t("icon_encrypted", "encrypted")
                      : t("icon_warning", "warning")}
                  </span>
                  <span
                    className={
                      !credentialStatus?.has_credential
                        ? "text-[var(--danger)]"
                        : credentialStatus?.credential_kind !== "spoke_gateway"
                          ? "text-[var(--warning)]"
                          : "text-[var(--success)]"
                    }
                  >
                    {credentialStatus?.has_credential
                      ? credentialStatus.credential_kind === "spoke_gateway"
                        ? t("spoke_cred_vault_sealed", "Envelope + Vault Sealed")
                        : t("spoke_cred_legacy_sealed", "Legacy Key Sealed")
                      : t("spoke_cred_missing", "No Uplink Token Sealed")}
                    {credentialStatus?.key_fingerprint ? (
                      <span className="no-text-case font-mono opacity-80 ml-1">
                        ({credentialStatus.key_fingerprint})
                      </span>
                    ) : null}
                  </span>
                </span>
                {credentialStatus?.has_credential && (
                  <ActionButton
                    variant="glass"
                    icon={
                      rotatingToken
                        ? t("icon_sync", "sync")
                        : t("icon_autorenew", "autorenew")
                    }
                    onClick={handleRotateGatewayToken}
                    disabled={rotatingToken}
                    className="!px-3 !py-1.5"
                  >
                    {rotatingToken
                      ? t("spoke_rotating_token", "Rotating Token...")
                      : t("spoke_btn_rotate_token", "Rotate Gateway Token")}
                  </ActionButton>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] px-3 py-2">
                <code className="text-[11px] no-text-case font-mono font-bold text-[var(--accent)] break-all select-all">
                  {"SELECT public.mint_spoke_gateway_token();"}
                </code>
                <ActionButton
                  variant="glass"
                  icon={t("icon_content_copy", "content_copy")}
                  onClick={() => {
                    navigator.clipboard.writeText("SELECT public.mint_spoke_gateway_token();");
                    pushStatus(
                      t("spoke_mint_sql_copied", "Mint Gateway Token SQL copied to clipboard!"),
                      "success"
                    );
                  }}
                  className="!px-2.5 !py-1 shrink-0"
                >
                  {t("spoke_btn_copy_mint_sql", "Copy SQL")}
                </ActionButton>
              </div>
            </div>
          </UniversalGroup>

          <UniversalGroup
            title={t("spoke_launch_stage_group", "Public / Live Stage")}
            icon={t("icon_rocket_launch", "rocket_launch")}
            headerActions={
              <span className={VAULT_CHIP_CLASS}>
                <span
                  className={`material-symbols-outlined !text-[12px] ${
                    launchStage === "staff_testing"
                      ? "text-[var(--warning)]"
                      : "text-[var(--success)]"
                  }`}
                >
                  {launchStage === "staff_testing"
                    ? t("icon_science", "science")
                    : t("icon_public", "public")}
                </span>
                <span
                  className={
                    launchStage === "staff_testing"
                      ? "text-[var(--warning)]"
                      : "text-[var(--success)]"
                  }
                >
                  {launchStage === "staff_testing"
                    ? t("launch_stage_staff_testing_short", "Pre-Launch Testing")
                    : t("launch_stage_live_short", "Live Public Spoke")}
                </span>
              </span>
            }
          >
            <div className="flex flex-col gap-3 w-full">
              <p className="text-xs font-medium text-[var(--subtext)] leading-relaxed m-0">
                {t(
                  "spoke_launch_stage_desc",
                  "Toggle whether this community Spoke is limited to Architect+ staff pre-launch testing or published live in the Sanctuary Hub directory for all {Citizens}."
                )}
              </p>
              <div role="radiogroup" className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {([
                  {
                    id: "staff_testing",
                    label: t("launch_stage_staff_testing_short", "Pre-Launch Testing"),
                    icon: t("icon_science", "science"),
                    textClass: "text-[var(--warning)]",
                  },
                  {
                    id: "live",
                    label: t("launch_stage_live_short", "Live Public Spoke"),
                    icon: t("icon_public", "public"),
                    textClass: "text-[var(--success)]",
                  },
                ] as const).map((opt) => {
                  const isSelected = pendingLaunchStage === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      disabled={updatingLaunchStage}
                      onClick={() => setPendingLaunchStage?.(opt.id)}
                      className={`rounded-xl px-4 py-3 glass-surface border flex items-center justify-between gap-2.5 text-left transition-all cursor-pointer disabled:opacity-50 ${
                        isSelected
                          ? "border-[color-mix(in_srgb,var(--text)_24%,transparent)] bg-[color-mix(in_srgb,var(--text)_7%,transparent)] text-[var(--text)]"
                          : "border-[color-mix(in_srgb,var(--text)_10%,transparent)] opacity-65 hover:opacity-95 hover:border-[color-mix(in_srgb,var(--text)_20%,transparent)] text-[var(--subtext)]"
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`material-symbols-outlined !text-[18px] shrink-0 ${
                            isSelected ? opt.textClass : "text-[var(--subtext)]"
                          }`}
                        >
                          {opt.icon}
                        </span>
                        <span className="text-xs font-black tracking-wide truncate">
                          {opt.label}
                        </span>
                      </span>
                      <span
                        className={`material-symbols-outlined !text-[18px] shrink-0 ${
                          isSelected ? opt.textClass : "text-[var(--subtext)] opacity-60"
                        }`}
                        style={
                          isSelected ? { fontVariationSettings: '"FILL" 1' } : undefined
                        }
                      >
                        {isSelected
                          ? t("icon_check_circle", "check_circle")
                          : t("icon_radio_button_unchecked", "radio_button_unchecked")}
                      </span>
                    </button>
                  );
                })}
              </div>
              <div className="flex flex-col gap-1.5">
                <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-80 ml-1">
                  {t("spoke_launch_stage_reason_label", "Stage Change Reason (Required)")}
                </label>
                <input
                  type="text"
                  value={stageReason || ""}
                  onChange={(e) => setStageReason?.(e.target.value)}
                  placeholder={t(
                    "spoke_launch_stage_reason_ph",
                    "Explain why visibility is changing (logged to Audit Trail)..."
                  )}
                  className="w-full glass-surface rounded-xl px-4 py-2.5 text-xs font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus:outline-none focus:border-[var(--accent)]"
                />
              </div>
              <ActionButton
                variant="accent"
                icon={t("icon_rocket_launch", "rocket_launch")}
                disabled={
                  updatingLaunchStage ||
                  !pendingLaunchStage ||
                  pendingLaunchStage === launchStage ||
                  String(stageReason || "").trim().length < 3
                }
                onClick={() => handleUpdateLaunchStage?.(pendingLaunchStage, stageReason)}
                className="w-full justify-center !py-2.5"
              >
                {updatingLaunchStage
                  ? t("loading", "Updating...")
                  : t("spoke_launch_stage_apply_btn", "Apply Launch Stage")}
              </ActionButton>
            </div>
          </UniversalGroup>

          <UniversalGroup
            title={t("spoke_danger_zone_title", "Danger Zone — Bilateral Sovereignty")}
            icon={t("icon_link_off", "link_off")}
            headerColorClass="text-[var(--danger)]"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 w-full">
              <div className="flex flex-col gap-1 min-w-0">
                <span className="text-xs font-black text-[var(--text)]">
                  {t("wf_card_spoke_sever_title", "Spoke Sever (Cut the Cord)")}
                </span>
                <p className="text-xs font-medium text-[var(--subtext)] leading-relaxed m-0">
                  {t(
                    "spoke_danger_zone_sever_sub",
                    "Unilaterally sever this community's Spoke database from the Sanctuary Hub while retaining 100% of your PostgreSQL tables."
                  )}
                </p>
              </div>
              <ActionButton
                variant="danger"
                icon={t("icon_link_off", "link_off")}
                onClick={() => {
                  if (setIsSeverPanelOpen) setIsSeverPanelOpen(true);
                  else setActiveSpokePanel("sever");
                }}
                className="shrink-0 justify-center !px-4 !py-2.5"
              >
                {t("btn_inspect", "Inspect")}
              </ActionButton>
            </div>
          </UniversalGroup>
            </>
          )}
        </div>
      </SidePanel>

      {/* Stacked SidePanel: Partners Agreement & Compliance Protocol Viewer */}
      <SidePanel
        isOpen={isCovenantPanelOpen}
        onClose={() => setIsCovenantPanelOpen(false)}
        backdropZ="z-[100050]"
        panelZ="z-[100051]"
        title={
          covenantDocTab === "partners_agreement"
            ? syncedPartnersTitle
              ? td(syncedPartnersTitle)
              : t("partner_agreement_title", "Partners Agreement")
            : syncedComplianceTitle
              ? td(syncedComplianceTitle)
              : t("compliance_protocol_title", "Compliance Protocol")
        }
        subtitle={t(
          "partner_covenants_subtitle",
          "Spoke Governance, Anti-Malware & Bilateral Sovereignty Covenants"
        )}
        icon={
          covenantDocTab === "partners_agreement"
            ? t("icon_handshake", "handshake")
            : t("icon_shield", "shield")
        }
        iconColorClass="text-[var(--accent)]"
        widthClass="w-[92vw] md:w-[780px]"
        headerActions={
          <PanelHeaderGroup>
            <PanelHeaderButton
              icon={t("icon_dashboard", "dashboard")}
              tooltip={t("tab_visual", "Visual")}
              onClick={() => setCovenantViewMode("ui")}
              variant={covenantViewMode === "ui" ? "accent" : "default"}
            />
            <PanelHeaderButton
              icon={t("icon_menu_book", "menu_book")}
              tooltip={t("btn_post", "Post")}
              onClick={() => setCovenantViewMode("normal")}
              variant={covenantViewMode === "normal" ? "accent" : "default"}
            />
            <PanelHeaderButton
              icon={t("icon_content_copy", "content_copy")}
              tooltip={t("btn_copy", "Copy")}
              onClick={() => {
                navigator.clipboard.writeText(
                  covenantDocTab === "partners_agreement"
                    ? syncedPartnersMd
                    : syncedComplianceMd
                );
                pushStatus(t("copied_to_clipboard", "Copied to clipboard"), "success");
              }}
            />
          </PanelHeaderGroup>
        }
      >
        <div className="flex flex-col gap-5 mt-2 relative z-10 w-full pb-8">
          <SidePanelFilterBar className="sm:grid-cols-2 gap-3">
            <DashboardStatTile
              variant="filter"
              icon={t("icon_handshake", "handshake")}
              label={`V${stableVersion} • ${t("partner_agreement_badge", "Spoke Charter")}`}
              number={t("partner_agreement_title", "Partners Agreement")}
              active={covenantDocTab === "partners_agreement"}
              onClick={() => setCovenantDocTab("partners_agreement")}
            />
            <DashboardStatTile
              variant="filter"
              icon={t("icon_shield", "shield")}
              label={`V${stableVersion} • ${t("compliance_protocol_badge", "Safety & Privacy")}`}
              number={t("compliance_protocol_title", "Compliance Protocol")}
              active={covenantDocTab === "compliance_protocol"}
              onClick={() => setCovenantDocTab("compliance_protocol")}
            />
          </SidePanelFilterBar>

          <SidePanelHeroCard
            icon={
              covenantDocTab === "partners_agreement"
                ? t("icon_handshake", "handshake")
                : t("icon_shield", "shield")
            }
            overline={
              covenantDocTab === "partners_agreement"
                ? `V${stableVersion} • ${t("partner_agreement_badge", "Spoke Charter")}`
                : `V${stableVersion} • ${t("compliance_protocol_badge", "Safety & Privacy")}`
            }
            title={
              covenantDocTab === "partners_agreement"
                ? syncedPartnersTitle
                  ? td(syncedPartnersTitle)
                  : t("partner_agreement_title", "Partners Agreement")
                : syncedComplianceTitle
                  ? td(syncedComplianceTitle)
                  : t("compliance_protocol_title", "Compliance Protocol")
            }
            description={
              covenantDocTab === "partners_agreement"
                ? t(
                    "partner_agreement_desc",
                    "Bilateral Sovereignty (Cut the Cord), 0% non-custodial donations, Spoke maintenance duties, and brand boundaries."
                  )
                : t(
                    "compliance_protocol_desc",
                    "Zero-malware enforcement, SHA-256 {mod} verification, DMCA takedown compliance, and GDPR/CCPA privacy standards."
                  )
            }
            badge={
              covenantDocTab === "partners_agreement"
                ? `V${stableVersion} • ${t("partner_agreement_badge", "Spoke Charter")}`
                : `V${stableVersion} • ${t("compliance_protocol_badge", "Safety & Privacy")}`
            }
            variant="accent"
          >
            <LegalDocVersionInfoBlock
              content={
                covenantDocTab === "partners_agreement"
                  ? syncedPartnersMd
                  : syncedComplianceMd
              }
              updatedAt={
                covenantDocTab === "partners_agreement"
                  ? syncedPartnersUpdatedAt
                  : syncedComplianceUpdatedAt
              }
            />
          </SidePanelHeroCard>

          {covenantViewMode === "ui" ? (
            <StructuredReleaseNotesView
              content={
                covenantDocTab === "partners_agreement"
                  ? syncedPartnersMd
                  : syncedComplianceMd
              }
              hideIntro={true}
            />
          ) : (
            <UniversalGroup
              title={
                covenantDocTab === "partners_agreement"
                  ? syncedPartnersTitle
                    ? td(syncedPartnersTitle)
                    : t("partner_agreement_title", "Partners Agreement")
                  : syncedComplianceTitle
                    ? td(syncedComplianceTitle)
                    : t("compliance_protocol_title", "Compliance Protocol")
              }
              icon={t("icon_gavel", "gavel")}
            >
              <div className="text-sm text-[var(--subtext)] leading-relaxed font-medium">
                <MarkdownRenderer
                  content={cleanPostBodyForViewer(
                    covenantDocTab === "partners_agreement"
                      ? syncedPartnersMd
                      : syncedComplianceMd
                  )}
                />
              </div>
            </UniversalGroup>
          )}
        </div>
      </SidePanel>

      {/* Stacked SidePanel: Spoke Sever (Cut the Cord) — Opens on top of Spoke Setup & Maintenance */}
      <SidePanel
        isOpen={Boolean(isSeverPanelOpen || activeSpokePanel === "sever")}
        onClose={() => {
          setConfirmSever(false);
          setSeverConfirmText("");
          if (setIsSeverPanelOpen) setIsSeverPanelOpen(false);
          if (activeSpokePanel === "sever") setActiveSpokePanel(null);
        }}
        backdropZ="z-[100060]"
        panelZ="z-[100061]"
        title={t("wf_card_spoke_sever_title", "Spoke Sever (Cut the Cord)")}
        subtitle={t("wf_badge_sovereign", "Bilateral Sovereignty")}
        icon={t("icon_link_off", "link_off")}
        iconColorClass="text-[var(--danger)]"
        widthClass="w-[90vw] md:w-[640px]"
        headerActions={
          <PanelHeaderGroup>
            <PanelHeaderButton
              icon={t("icon_handshake", "handshake")}
              tooltip={t("partner_agreement_title", "Partners Agreement")}
              onClick={() => {
                setCovenantDocTab("partners_agreement");
                setIsCovenantPanelOpen(true);
              }}
            />
            <PanelHeaderButton
              icon={t("icon_content_copy", "content_copy")}
              tooltip={t("spoke_copy_uplink_bundle", "Copy Uplink Bundle")}
              onClick={handleCopyUplinkBundle}
            />
          </PanelHeaderGroup>
        }
      >
        <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
          <SidePanelHeroCard
            icon={t("icon_link_off", "link_off")}
            overline={activeWs?.name || activeWs?.schema_id || "SPOKE"}
            title={t("wf_cut_cord_title", "Cut the Cord (Sever Sanctuary Uplink)")}
            description={t(
              "wf_cut_cord_desc",
              "Unilaterally sever this community's Spoke database from the Sanctuary OS Hub. This immediately deactivates the workspace on the global network, revokes all active Spoke Gateway Tokens, and purges its sealed Vault credential from Keepers Core while leaving 100% of the Spoke database intact."
            )}
            badge={activeWs?.schema_id || activeWorkspaceId || "SPOKE"}
            variant="danger"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <StatBox
                label={t("wf_sever_key_custody_lbl", "Gateway Token Custody")}
                value={t("wf_sever_key_custody_val", "Revoked & Purged on Sever")}
                icon={t("icon_security", "security")}
                iconColorClass="text-[var(--danger)]"
              />
              <StatBox
                label={t("wf_sever_data_ownership_lbl", "Spoke Database")}
                value={t("wf_badge_100_data", "100% Data Retained")}
                icon={t("icon_database", "database")}
                iconColorClass="text-[var(--success)]"
              />
            </div>
          </SidePanelHeroCard>

          <UniversalGroup
            title={t("wf_sever_backup_title", "Uplink Bundle")}
            icon={t("icon_content_copy", "content_copy")}
          >
            <div className="flex flex-col gap-3 w-full">
              <p className="text-xs font-medium text-[var(--subtext)] leading-relaxed m-0">
                {t(
                  "wf_sever_backup_desc",
                  "Copy your secret-free SANCTUARY-UPLINK:// bundle (Project URL + Anon Key) before severing if you plan to paste your connection metadata into a standalone fork or reconnect later."
                )}
              </p>
              <ActionButton
                variant="glass"
                icon={t("icon_content_copy", "content_copy")}
                onClick={handleCopyUplinkBundle}
                className="w-full justify-center !py-2.5"
              >
                {t("spoke_copy_uplink_bundle", "Copy Uplink Bundle")}
              </ActionButton>
            </div>
          </UniversalGroup>

          <UniversalGroup
            title={t("ext_connect_group_title", "Connect as External")}
            icon={t("icon_add_link", "add_link")}
            headerActions={
              externalConnectedId ? (
                <span className={VAULT_CHIP_CLASS}>
                  <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
                    {t("icon_check_circle", "check_circle")}
                  </span>
                  <span className="text-[var(--success)]">
                    {t("connected", "Connected")}
                  </span>
                </span>
              ) : undefined
            }
          >
            <div className="flex flex-col gap-3 w-full">
              <p className="text-xs font-medium text-[var(--subtext)] leading-relaxed m-0">
                {t(
                  "ext_connect_from_sever_desc",
                  "Register this Spoke directly inside your local External & Standalone Communities list so you can test or switch into airgapped standalone mode seamlessly."
                )}
              </p>
              <ActionButton
                variant={externalConnectedId ? "glass" : "accent"}
                icon={t("icon_add_link", "add_link")}
                onClick={handleConnectAsExternal}
                className="w-full justify-center !py-2.5"
              >
                {externalConnectedId
                  ? t("ext_reconnect_btn", "Update External Spoke Entry")
                  : t("ext_connect_as_btn", "Connect as External Spoke")}
              </ActionButton>
            </div>
          </UniversalGroup>

          <UniversalGroup
            title={t("wf_cut_cord_title", "Cut the Cord (Sever Sanctuary Uplink)")}
            icon={t("icon_link_off", "link_off")}
            headerColorClass="text-[var(--danger)]"
          >
            <div className="flex flex-col gap-4 w-full">
              <div className="p-3.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] flex flex-col gap-2">
                <div className="flex items-center gap-2 text-[var(--danger)]">
                  <span className="material-symbols-outlined !text-[16px]">
                    {t("icon_warning", "warning")}
                  </span>
                  <span className="text-xs font-black uppercase tracking-wider">
                    {t(
                      "wf_sever_warning_title",
                      "Permanent Network Severance & Auth Architecture Warning"
                    )}
                  </span>
                </div>
                <p className="text-xs font-medium text-[var(--subtext)] leading-relaxed m-0">
                  {t(
                    "wf_sever_warning_desc",
                    "Cutting the cord immediately deactivates the Spoke on the Sanctuary OS Hub, revokes all active Spoke Gateway Tokens, and permanently purges its sealed Vault credential from Keepers Core. 100% of the Spoke database tables remain intact in the community's own Supabase project."
                  )}
                </p>
              </div>

              <div className="p-3.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] flex flex-col gap-2">
                <div className="flex items-center gap-2 text-[var(--accent)]">
                  <span className="material-symbols-outlined !text-[16px]">
                    {t("icon_passkey", "passkey")}
                  </span>
                  <span className="text-xs font-black uppercase tracking-wider">
                    {t(
                      "wf_sever_identity_arch_title",
                      "How Accounts Work After Severing (Hub Auth vs. Spoke Profiles)"
                    )}
                  </span>
                </div>
                <p className="text-xs font-medium text-[var(--subtext)] leading-relaxed m-0">
                  {t(
                    "wf_sever_identity_arch_desc",
                    "In federated mode, login credentials (auth.users) live in the Core Hub database while your Spoke stores public.profiles and zero-PII SHA-256 relink commitments. If you transition your severed Spoke into a Standalone Fork pointed solely at your Spoke Supabase URL, {Citizens} and {Masons} register a local login on your Spoke Auth and supply their Spoke Relink Token (SRK1.<uuid>.<secret>) at sign-up or in {Settings} -> System ID to cryptographically reclaim their Spoke profile, {Mason} studio, and {Blueprints} without username hijacking. The first local signup automatically promotes to Founding Wayfinder."
                  )}
                </p>
              </div>

              <input
                type="text"
                value={severReason}
                onChange={(e) => setSeverReason(e.target.value)}
                placeholder={t(
                  "wf_cut_cord_reason_ph",
                  "Optional reason for severing the uplink (logged to Audit Trail)..."
                )}
                className="w-full glass-surface rounded-xl px-4 py-3 text-xs font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus:outline-none focus:border-[var(--danger)]"
              />

              <div className="flex flex-col gap-1.5">
                <label className="text-[10px] font-black uppercase tracking-widest text-[var(--danger)] ml-1">
                  {t(
                    "wf_sever_type_confirm_label",
                    'Type "CUT THE CORD" to unlock severance'
                  )}
                </label>
                <input
                  type="text"
                  value={severConfirmText}
                  onChange={(e) => {
                    setSeverConfirmText(e.target.value);
                    setConfirmSever(false);
                  }}
                  placeholder={t("wf_sever_type_confirm_ph", "CUT THE CORD")}
                  className="w-full glass-surface rounded-xl px-4 py-3 text-xs font-mono font-black uppercase tracking-wider text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus:outline-none focus:border-[var(--danger)]"
                />
              </div>

              <ActionButton
                variant="danger"
                icon={t("icon_link_off", "link_off")}
                onClick={handleCutTheCord}
                disabled={isSevering || !isSeverPhraseValid}
                className={`w-full justify-center !py-3.5 ${confirmSever ? "animate-pulse" : ""}`}
              >
                {!isSeverPhraseValid
                  ? t(
                      "wf_sever_btn_locked",
                      'Type "CUT THE CORD" Above to Unlock'
                    )
                  : confirmSever
                    ? t(
                        "wf_cut_cord_confirm_btn",
                        "Confirm: Click Again to Permanently Sever Uplink"
                      )
                    : t("wf_cut_cord_btn", "Cut the Cord (Double-Click to Sever)")}
              </ActionButton>
            </div>
          </UniversalGroup>
        </div>
      </SidePanel>

      {/* SidePanel 3: Forking Help, SQL Schemas & Covenants Reference */}
      <SidePanel
        isOpen={Boolean(isStackedForkingOpen || activeSpokePanel === "forking")}
        onClose={() => {
          setIsStackedForkingOpen(false);
          if (activeSpokePanel === "forking") setActiveSpokePanel(null);
        }}
        backdropZ="z-[100040]"
        panelZ="z-[100041]"
        title={t("wf_tab_forking_help", "Forking Help & Walkthrough")}
        subtitle={td(syncedForkingSchema.title)}
        icon={t("icon_menu_book", "menu_book")}
        iconColorClass="text-[var(--accent)]"
        widthClass="w-[90vw] md:w-[820px]"
        headerActions={
          <PanelHeaderGroup>
            <PanelHeaderButton
              icon={t("icon_handshake", "handshake")}
              tooltip={t("spoke_covenants_quick_title", "Partners Agreement & Protocol")}
              onClick={() => {
                setCovenantDocTab("partners_agreement");
                setIsCovenantPanelOpen(true);
              }}
            />
            <PanelHeaderButton
              icon={t("icon_dashboard", "dashboard")}
              tooltip={t("tab_visual", "Visual")}
              onClick={() => setForkViewMode("ui")}
              variant={forkViewMode === "ui" ? "accent" : "default"}
            />
            <PanelHeaderButton
              icon={t("icon_menu_book", "menu_book")}
              tooltip={t("btn_post", "Post")}
              onClick={() => setForkViewMode("normal")}
              variant={forkViewMode === "normal" ? "accent" : "default"}
            />
          </PanelHeaderGroup>
        }
      >
        <div className="flex flex-col gap-5 mt-2 relative z-10 w-full pb-8">
          <SidePanelHeroCard
            icon={t("icon_menu_book", "menu_book")}
            overline={t("wf_tab_forking_help", "Forking Help & Walkthrough")}
            title={td(syncedForkingSchema.title)}
            description={td(syncedForkingSchema.summary)}
            badge={CANONICAL_DIRECTIVES.forking_guide.category}
            variant="accent"
          >
            <div className="flex flex-wrap items-center justify-end gap-2 ml-auto pt-3 border-t border-[color-mix(in_srgb,var(--text)_10%,transparent)] w-full">
              <ActionButton
                variant="glass"
                icon={t("icon_database", "database")}
                onClick={handleCopySpokeSql}
              >
                {t("wf_btn_copy_spoke_sql", "Copy schema.sql")}
              </ActionButton>
              <ActionButton
                variant="glass"
                icon={t("icon_content_copy", "content_copy")}
                onClick={handleCopyUplinkBundle}
              >
                {t("spoke_copy_uplink_bundle", "Copy Uplink Bundle")}
              </ActionButton>
            </div>
          </SidePanelHeroCard>

          {forkViewMode === "ui" ? (
            <InteractiveForkingGuideView
              schema={syncedForkingSchema}
              forkTab={forkTab}
              setForkTab={setForkTab}
              forkModeIdx={forkModeIdx}
              setForkModeIdx={setForkModeIdx}
              sqlSchemaTab={sqlSchemaTab}
              setSqlSchemaTab={setSqlSchemaTab}
              onInspectCovenants={() => {
                setCovenantDocTab("partners_agreement");
                setIsCovenantPanelOpen(true);
              }}
            />
          ) : (
            <UniversalGroup
              title={td(syncedForkingSchema.title)}
              icon={t("icon_menu_book", "menu_book")}
            >
              <StructuredReleaseNotesView content={cleanForkingReferenceMd} />
            </UniversalGroup>
          )}
        </div>
      </SidePanel>

      {/* SidePanel 4: Partner Community Donations (Reworked with Cost & Spending Report + Processor & Checkout Sub-Tabs) */}
      {canManageSpokeDonations && (
        <WayfinderDonationSetupSidePanel
          isOpen={activeSpokePanel === "donations"}
          onClose={() => {
            setActiveSpokePanel(null);
            loadDonationConfig();
          }}
        />
      )}

      {/* Keepers Support SidePanels (Always mounted so Overview ticket clicks also open Dossier) */}
      <TicketDossierSidePanel
        isOpen={!!selectedTicket}
        onClose={() => setSelectedTicket(null)}
        ticket={selectedTicket}
        isReadOnly={false}
        canReply={true}
        availableActions={[]}
        onReplyAdded={(newMetadata) => {
          setSelectedTicket({ ...selectedTicket, metadata: newMetadata });
        }}
      />
      <WayfinderSupportSidePanel
        isOpen={isCreateSupportOpen}
        onClose={() => setIsCreateSupportOpen(false)}
      />

      {/* Master Schema Editor Panel */}
      <MasonEditorPanel
        t={t}
        isCloudMode={true}
        isKeepers={false}
        isFullscreen={isFullscreen}
        setIsFullscreen={setIsFullscreen}
        showReference={showReference}
        setShowReference={setShowReference}
        showTimeline={showTimeline}
        setShowTimeline={setShowTimeline}
        activeFile={activeFile}
        activeFileIndex={activeFileIndex}
        setActiveFileIndex={setActiveFileIndex}
        problemsList={problemsList}
        setProblemsList={setProblemsList}
        validationStats={validationStats}
        isDirty={isDirty}
        saveFile={saveFile}
        openFiles={openFiles}
        closeFile={closeFile}
        discardChanges={mason.discardChanges}
        splitRatio={splitRatio}
        isLight={isLight}
        addMissingStrings={addMissingStrings}
        purgeDeprecatedStrings={purgeDeprecatedStrings}
        jumpToNextEmpty={jumpToNextEmpty}
        handleEditorWillMount={handleEditorWillMount}
        handleEditorChange={handleEditorChange}
        setEditorRef={setEditorRef}
        validateContent={validateContent}
        referenceLabel={referenceLabel}
        referenceData={referenceData}
        isResizing={isResizing}
        editorRef={editorRef}
        activeVersionTimestamp={activeVersionTimestamp}
        setActiveVersionTimestamp={setActiveVersionTimestamp}
        setOpenFiles={setOpenFiles}
        pushStatus={pushStatus}
      />

      {/* Create Cloud Schema SidePanel */}
      <SidePanel
        isOpen={isCreatePanelOpen}
        onClose={() => setIsCreatePanelOpen(false)}
        title={t("auto_create_file", "Create File")}
        subtitle={t("auto_create_file_sub", "Create a new file")}
        icon={t("icon_add", "add")}
        iconColorClass="text-[var(--accent)]"
        widthClass="w-[90vw] md:w-[680px]"
        headerActions={
          <PanelHeaderGroup>
            <PanelHeaderButton
              icon={t("icon_add", "add")}
              variant="accent"
              onClick={handleCreateSubmit}
              disabled={!createFileName.trim() || !createFileExt.trim()}
              tooltip={t("auto_create", "Create")}
            />
          </PanelHeaderGroup>
        }
      >
        <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
          <SidePanelHeroCard
            icon={t("icon_data_object", "data_object")}
            overline={t("creating_master_schema", "CREATING MASTER SCHEMA")}
            title={t("auto_create_file", "Create File")}
            description={t(
              "auto_create_file_sub",
              "Initialize a new configuration, template, or lexicon pack inside Architect Studio."
            )}
            badge={createFileExt || ".json"}
            variant="accent"
          />

          <SidePanelTitleInput
            label={t("author_filename", "File Name")}
            value={createFileName}
            onChange={setCreateFileName}
            placeholder={t("author_filename", "File Name")}
          />

          <UniversalGroup
            title={t("auto_create_file", "File Parameters")}
            icon={t("icon_code", "code")}
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="flex flex-col gap-1.5 sm:col-span-2">
                <label className="text-[10px] font-black text-[var(--subtext)] uppercase tracking-widest ml-1">
                  {t("author_filename", "File Name")}
                </label>
                <input
                  type="text"
                  value={createFileName}
                  onChange={(e) => setCreateFileName(e.target.value)}
                  placeholder={t("ph_schema_id", "e.g. custom_engine")}
                  className="glass-surface rounded-xl px-4 py-3 text-[var(--text)] text-sm font-bold focus:outline-none focus:theme-border-accent w-full font-mono"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleCreateSubmit();
                  }}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label className="text-[10px] font-black text-[var(--subtext)] uppercase tracking-widest ml-1">
                  {t("auto_extension", "Extension")}
                </label>
                <input
                  type="text"
                  value={createFileExt}
                  onChange={(e) => setCreateFileExt(e.target.value)}
                  placeholder=".json"
                  className="glass-surface rounded-xl px-4 py-3 text-[var(--text)] text-sm font-bold focus:outline-none focus:theme-border-accent w-full font-mono"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleCreateSubmit();
                  }}
                />
              </div>
            </div>
          </UniversalGroup>
        </div>
      </SidePanel>

      {/* Schema Channels & Test Access SidePanel */}
      <SidePanel
        isOpen={Boolean(isSchemaChannelsPanelOpen)}
        onClose={() => setIsSchemaChannelsPanelOpen?.(false)}
        title={t("schema_channels_panel_title", "Schema Channels & Test Access")}
        subtitle={activeWs?.name || activeWs?.schema_id || "SCHEMA"}
        icon={t("icon_science", "science")}
        iconColorClass="text-[var(--warning)]"
        widthClass="w-[90vw] md:w-[680px]"
      >
        <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
          <SidePanelHeroCard
            icon={t("icon_science", "science")}
            overline={t("tab_schemas", "Master Schemas")}
            title={t("schema_channels_hero_title", "Manage Live (Stable) & Test (Beta) Schemas")}
            description={t(
              "schema_channels_hero_desc",
              "Flag which database schema runs Live (Stable) for {Citizens} and which runs as Test (Beta) for authorized testers before promoting live."
            )}
            badge={
              schemaChannelMeta?.effectiveChannel === "beta"
                ? t("schema_channel_beta_badge", "Beta Active")
                : t("schema_channel_stable_badge", "Stable Active")
            }
            variant={schemaChannelMeta?.effectiveChannel === "beta" ? "warning" : "success"}
          />

          <UniversalGroup
            title={t("schema_your_channel_group", "Your Workspace Schema Channel")}
            icon={t("icon_tune", "tune")}
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full" role="radiogroup">
              {[
                {
                  id: "stable" as const,
                  title: t("schema_channel_stable_opt", "Stable — Live Schema"),
                  sub: t("schema_channel_stable_sub", "Production directives used by {Citizens}."),
                  icon: t("icon_verified", "verified"),
                  activeColor: "var(--success)",
                  disabled: false,
                },
                {
                  id: "beta" as const,
                  title: t("schema_channel_beta_opt", "Beta — Test Schema"),
                  sub: schemaChannelMeta?.hasTestSchema
                    ? `${schemaChannelMeta.testSchemaName || schemaChannelMeta.testSchemaId} (v${
                        schemaChannelMeta.testSchemaVersion || 1
                      })`
                    : t("schema_no_beta_published", "No Beta schema flagged yet."),
                  icon: t("icon_science", "science"),
                  activeColor: "var(--warning)",
                  disabled: !schemaChannelMeta?.hasTestSchema,
                },
              ].map((opt) => {
                const isSelected =
                  (schemaChannelMeta?.effectiveChannel || "stable") === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    disabled={opt.disabled}
                    onClick={() => switchWorkspaceSchemaChannel?.(opt.id)}
                    style={{
                      borderColor: isSelected
                        ? `color-mix(in srgb, ${opt.activeColor} 78%, transparent)`
                        : "color-mix(in srgb, var(--text) 12%, transparent)",
                      backgroundColor: isSelected
                        ? `color-mix(in srgb, ${opt.activeColor} 16%, transparent)`
                        : "transparent",
                    }}
                    className={`group flex items-start justify-between gap-2.5 px-3.5 py-3 rounded-xl border text-left transition-all ${
                      opt.disabled
                        ? "opacity-45 cursor-not-allowed"
                        : "cursor-pointer hover:border-[color-mix(in_srgb,var(--text)_28%,transparent)]"
                    }`}
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span
                        className="material-symbols-outlined !text-[18px] mt-0.5 shrink-0"
                        style={{ color: isSelected ? opt.activeColor : "var(--subtext)" }}
                      >
                        {opt.icon}
                      </span>
                      <div className="flex flex-col min-w-0">
                        <span className="text-xs font-black text-[var(--text)] leading-tight">
                          {opt.title}
                        </span>
                        <span className="text-[11px] font-medium text-[var(--subtext)] leading-snug mt-0.5">
                          {opt.sub}
                        </span>
                      </div>
                    </div>
                    <span
                      className="material-symbols-outlined !text-[18px] mt-0.5 shrink-0"
                      style={{ color: isSelected ? opt.activeColor : "var(--subtext)" }}
                    >
                      {isSelected
                        ? t("icon_check_circle", "check_circle")
                        : t("icon_radio_button_unchecked", "radio_button_unchecked")}
                    </span>
                  </button>
                );
              })}
            </div>
          </UniversalGroup>

          <UniversalGroup
            title={t("schema_slots_group_title", "Database Schema Channel Assignment")}
            icon={t("icon_data_object", "data_object")}
            headerActions={
              <ActionButton
                variant="glass"
                icon={t("icon_content_copy", "content_copy")}
                disabled={savingSchemaChannels || !Array.isArray(schemaFiles) || schemaFiles.length === 0}
                onClick={() => handleCloneLiveAsTestSchema?.()}
                className="!px-3 !py-1.5"
              >
                {t("schema_clone_live_test_btn", "Clone Live as Test")}
              </ActionButton>
            }
          >
            <div className="flex flex-col gap-3.5 w-full">
              <div className="flex flex-col gap-1.5">
                <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                  {t("schema_live_slot_label", "Live (Stable) Master Schema")}
                </label>
                <CustomDropdown
                  value={selectedLiveId}
                  onChange={(vals: any) => {
                    const nextLive = String(Array.isArray(vals) ? vals[0] : vals || "");
                    setSelectedLiveId(nextLive);
                    if (nextLive && nextLive === selectedTestId) {
                      setSelectedTestId("");
                    }
                  }}
                  options={channelFileOptions}
                  placeholder={t("schema_live_required", "Select a Live (Stable) Master Schema")}
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                  {t("schema_test_slot_label", "Test (Beta) Master Schema")}
                </label>
                <CustomDropdown
                  value={selectedTestId}
                  onChange={(vals: any) =>
                    setSelectedTestId(String(Array.isArray(vals) ? vals[0] : vals || ""))
                  }
                  options={testDropdownOptions}
                  placeholder={t("schema_no_test_assigned", "None — Disable Beta Channel")}
                />
              </div>
            </div>
          </UniversalGroup>

          <UniversalGroup
            title={t("schema_test_access_group", "Who Can Run Test (Beta) Schema")}
            icon={t("icon_shield_person", "shield_person")}
          >
            <div className="flex flex-col gap-4 w-full">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full" role="radiogroup">
                {testRoleChoices.map((roleOpt) => {
                  const isSelected = selectedTestMinRole === roleOpt.id;
                  return (
                    <button
                      key={roleOpt.id}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      onClick={() => setSelectedTestMinRole(roleOpt.id)}
                      style={{
                        borderColor: isSelected
                          ? "color-mix(in srgb, var(--warning) 78%, transparent)"
                          : "color-mix(in srgb, var(--text) 12%, transparent)",
                        backgroundColor: isSelected
                          ? "color-mix(in srgb, var(--warning) 16%, transparent)"
                          : "transparent",
                      }}
                      className="flex items-start justify-between gap-2.5 px-3.5 py-3 rounded-xl border text-left transition-all cursor-pointer hover:border-[color-mix(in_srgb,var(--text)_28%,transparent)]"
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <span
                          className="material-symbols-outlined !text-[18px] mt-0.5 shrink-0"
                          style={{ color: isSelected ? "var(--warning)" : "var(--subtext)" }}
                        >
                          {roleOpt.icon}
                        </span>
                        <div className="flex flex-col min-w-0">
                          <span className="text-xs font-black text-[var(--text)] leading-tight">
                            {roleOpt.label}
                          </span>
                          <span className="text-[11px] font-medium text-[var(--subtext)] leading-snug mt-0.5">
                            {roleOpt.desc}
                          </span>
                        </div>
                      </div>
                      <span
                        className="material-symbols-outlined !text-[18px] mt-0.5 shrink-0"
                        style={{ color: isSelected ? "var(--warning)" : "var(--subtext)" }}
                      >
                        {isSelected
                          ? t("icon_check_circle", "check_circle")
                          : t("icon_radio_button_unchecked", "radio_button_unchecked")}
                      </span>
                    </button>
                  );
                })}
              </div>

              <ActionButton
                variant="accent"
                icon={t("icon_save", "save")}
                disabled={savingSchemaChannels || !selectedLiveId}
                onClick={() =>
                  handleSaveSchemaChannelAssignments?.({
                    liveId: selectedLiveId,
                    testId: selectedTestId || null,
                    testMinRole: selectedTestMinRole,
                  })
                }
                className="w-full justify-center !py-3"
              >
                {savingSchemaChannels
                  ? t("saving", "Saving...")
                  : t("schema_save_channels_btn", "Save Schema Channels")}
              </ActionButton>
            </div>
          </UniversalGroup>
        </div>
      </SidePanel>

      {/* SidePanel: Partner Spoke Compliance & Infractions Ledger */}
      <SidePanel
        isOpen={activeSpokePanel === "infractions"}
        onClose={() => setActiveSpokePanel(null)}
        title={t("wf_card_spoke_infractions_title", "Compliance & Infractions")}
        subtitle={activeWs?.name || activeWs?.schema_id || "SPOKE"}
        icon={t("icon_gavel", "gavel")}
        iconColorClass={
          spokeInfractions.some(
            (i: SpokeComplianceInfraction) =>
              i.status !== "resolved" &&
              (i.severity === "strike" || i.severity === "critical")
          )
            ? "text-[var(--danger)]"
            : spokeInfractions.some(
                  (i: SpokeComplianceInfraction) => i.status !== "resolved"
                )
              ? "text-[var(--warning)]"
              : "text-[var(--success)]"
        }
        widthClass="w-[94vw] md:w-[820px]"
        headerActions={
          <PanelHeaderGroup>
            <PanelHeaderButton
              icon={t("icon_handshake", "handshake")}
              tooltip={t("codex_panel_title", "Guides & Legal")}
              onClick={() =>
                openSanctuaryCodex({
                  domain: "legal",
                  doc: "ComplianceProtocol",
                })
              }
            />
            <PanelHeaderButton
              icon={t("icon_refresh", "refresh")}
              tooltip={t("refresh", "Refresh")}
              disabled={loadingInfractions}
              className={loadingInfractions ? "animate-spin" : ""}
              onClick={() => onRefreshInfractions?.()}
            />
          </PanelHeaderGroup>
        }
      >
        {(() => {
          const allItems = (Array.isArray(spokeInfractions)
            ? spokeInfractions
            : []) as SpokeComplianceInfraction[];
          const openCount = allItems.filter((i) => i.status === "open").length;
          const activeCount = allItems.filter((i) => i.status !== "resolved").length;
          const resolvedCount = allItems.filter((i) => i.status === "resolved").length;
          const activeStrikeCount = allItems.filter(
            (i) =>
              i.status !== "resolved" &&
              (i.severity === "strike" || i.severity === "critical")
          ).length;
          const activeWarningCount = allItems.filter(
            (i) => i.status !== "resolved" && i.severity === "warning"
          ).length;

          const filteredItems = allItems.filter((i) => {
            if (infractionFilter === "active") return i.status !== "resolved";
            if (infractionFilter === "resolved") return i.status === "resolved";
            return true;
          });

          const heroVariant =
            activeStrikeCount > 0
              ? "danger"
              : activeCount > 0
                ? "warning"
                : "success";

          return (
            <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
              <SidePanelFilterBar className="grid-cols-3 gap-3">
                <DashboardStatTile
                  variant="filter"
                  className="!w-full"
                  icon={t("icon_fact_check", "fact_check")}
                  label={t("all", "All")}
                  number={String(allItems.length)}
                  colorClass="text-[var(--accent)]"
                  isActive={infractionFilter === "all"}
                  onClick={() => setInfractionFilter("all")}
                />
                <DashboardStatTile
                  variant="filter"
                  className="!w-full"
                  icon={t("icon_warning", "warning")}
                  label={t("spoke_status_unresolved", "Unresolved")}
                  number={String(activeCount)}
                  colorClass={
                    activeCount > 0 ? "text-[var(--warning)]" : "text-[var(--success)]"
                  }
                  isActive={infractionFilter === "active"}
                  onClick={() => setInfractionFilter("active")}
                />
                <DashboardStatTile
                  variant="filter"
                  className="!w-full"
                  icon={t("icon_check_circle", "check_circle")}
                  label={t("status_resolved", "Resolved")}
                  number={String(resolvedCount)}
                  colorClass="text-[var(--success)]"
                  isActive={infractionFilter === "resolved"}
                  onClick={() => setInfractionFilter("resolved")}
                />
              </SidePanelFilterBar>

              <SidePanelHeroCard
                icon={
                  activeStrikeCount > 0
                    ? t("icon_gpp_bad", "gpp_bad")
                    : activeCount > 0
                      ? t("icon_warning", "warning")
                      : t("icon_verified_user", "verified_user")
                }
                overline={t("spoke_48h_sla_ledger_short", "48h SLA Ledger")}
                title={
                  activeCount > 0
                    ? t(
                        "spoke_infractions_attention_heading",
                        "Compliance Notices Requiring Wayfinder Attention"
                      )
                    : t("spoke_standing_good", "Good Standing")
                }
                description={t(
                  "wf_card_spoke_infractions_desc",
                  "Review statutory 48h DMCA SLA warnings, Covenant strikes, and Keepers Core compliance notices, and submit official Wayfinder acknowledgments."
                )}
                badge={
                  openCount > 0
                    ? t("spoke_infractions_open_chip", "{0} Open").replace(
                        "{0}",
                        String(openCount)
                      )
                    : activeCount > 0
                      ? t("spoke_infractions_unresolved_chip", "{0} Unresolved").replace(
                          "{0}",
                          String(activeCount)
                        )
                      : t("spoke_zero_active_violations", "0 Active Violations")
                }
                badgeIcon={
                  activeCount > 0
                    ? t("icon_warning", "warning")
                    : t("icon_check_circle", "check_circle")
                }
                variant={heroVariant}
              >
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                  <StatBox
                    label={t("infraction_sev_warning", "Warnings")}
                    value={String(activeWarningCount)}
                    icon={t("icon_warning", "warning")}
                    iconColorClass={
                      activeWarningCount > 0
                        ? "text-[var(--warning)]"
                        : "text-[var(--subtext)]"
                    }
                  />
                  <StatBox
                    label={t("spoke_strikes_short", "Strikes")}
                    value={String(activeStrikeCount)}
                    icon={t("icon_gavel", "gavel")}
                    iconColorClass={
                      activeStrikeCount > 0
                        ? "text-[var(--danger)]"
                        : "text-[var(--subtext)]"
                    }
                  />
                  <StatBox
                    label={t("status_resolved", "Resolved")}
                    value={String(resolvedCount)}
                    icon={t("icon_check_circle", "check_circle")}
                    iconColorClass="text-[var(--success)]"
                  />
                </div>
              </SidePanelHeroCard>

              <UniversalGroup
                title={t("spoke_infractions_history_group", "Recorded Infractions & Warnings")}
                icon={t("icon_gavel", "gavel")}
                count={filteredItems.length}
              >
                {loadingInfractions ? (
                  <div className="py-8 text-center text-xs font-bold text-[var(--subtext)]">
                    {t("loading", "Loading...")}
                  </div>
                ) : filteredItems.length === 0 ? (
                  <EmptyState
                    icon={t("icon_verified_user", "verified_user")}
                    title={t("spoke_standing_good", "Good Standing")}
                    subtitle={t(
                      "spoke_zero_infractions_desc",
                      "Zero compliance infractions or SLA violations recorded for this Partner Spoke."
                    )}
                    className="py-8"
                  />
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 w-full">
                    {filteredItems.map((inf) => (
                      <SpokeInfractionCard
                        key={inf.id}
                        infraction={inf}
                        compact={true}
                        onSelect={setSelectedInfraction}
                      />
                    ))}
                  </div>
                )}
              </UniversalGroup>
            </div>
          );
        })()}
      </SidePanel>

      <SpokeInfractionDossierSidePanel
        infraction={
          selectedInfraction
            ? (spokeInfractions as SpokeComplianceInfraction[]).find(
                (i) => i.id === selectedInfraction.id
              ) || selectedInfraction
            : null
        }
        isOpen={Boolean(selectedInfraction)}
        onClose={() => setSelectedInfraction(null)}
        onAcknowledge={
          onAcknowledgeInfraction
            ? async (inf, note) => {
                await onAcknowledgeInfraction(inf, note);
              }
            : undefined
        }
        acknowledgingId={acknowledgingInfractionId}
        onDmcaTriageCompleted={() => onRefreshInfractions?.()}
      />
    </>
  );
}
