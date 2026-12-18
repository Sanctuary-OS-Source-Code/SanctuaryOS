import { useEffect, useState } from "react";
import { supabaseAuth } from "../../supabase";
import {
  SidePanel,
  ActionButton,
  PanelHeaderGroup,
  PanelHeaderButton,
  DashboardStatTile,
  SidePanelFilterBar,
  VAULT_CHIP_CLASS,
} from "../../shared";
import {
  UniversalGroup,
  UniversalInput,
  SidePanelHeroCard,
  StatBox,
} from "../../components/universal/UniversalLayout";
import { SidePanelTitleInput, SidePanelPillToggle } from "../../components/layouts/ElevatedHubLayout";
import TicketDossierSidePanel from "../../side-panels/TicketDossierSidePanel";
import { KeeperSpokeInfractionsSidePanel } from "../../side-panels/KeeperSpokeInfractionsSidePanel";
import { SpokeDatabaseHealthCard } from "../../components/SpokeDatabaseHealthCard";
import { PartnerOnboardingChecklistCard } from "../../components/PartnerOnboardingChecklist";
import { resolveEffectiveLaunchStage } from "../../utils/roleScopes";
import {
  fetchSpokeComplianceInfractions,
  type SpokeComplianceInfraction,
  type SpokeInfractionSeverity,
} from "../../utils/spokeInfractionsClient";
import { mountApplyingSpokeExternalUserPreview } from "../../utils/externalUserPreview";

export function ActiveGamesSidePanels({
  MINT_SPOKE_TOKEN_SQL,
  t,
  pushStatus,
  games,
  partnerApps = [],
  selectedPartnerApp,
  setSelectedPartnerApp,
  sidePanelMode,
  setSidePanelMode,
  severTargetGame,
  setSeverTargetGame,
  setSeverReason,
  severReason,
  setSeverConfirmText,
  severConfirmText,
  setConfirmSever,
  confirmSever,
  isSevering,
  severArmTimerRef,
  formData,
  setFormData,
  bundleInput,
  verifyingHandshake,
  rotatingToken,
  handshakeStatus,
  isCreatePanelOpen,
  setIsCreatePanelOpen,
  createFileName,
  setCreateFileName,
  createFileExt,
  setCreateFileExt,
  handleCreateSubmit,
  fetchGames,
  handleParseBundle,
  handleCopyUplinkBundle,
  handleVerifyHandshake,
  handleSaveGame,
  handleRotateGatewayToken,
  isSeverPhraseValid,
  handleExecuteSeverCord,
  partnerGovGame,
  setPartnerGovGame,
  updatingPartnerStage,
  handleUpdatePartnerSpokeStage,
  openSeverSpokePanel,
  handleDeleteGame,
  overdueDmcaBySpoke = {},
}: any) {
  const partnerGovStage = partnerGovGame ? resolveEffectiveLaunchStage(partnerGovGame) : "live";
  const [pendingPartnerStage, setPendingPartnerStage] = useState<
    "live" | "staff_testing" | "hidden"
  >("live");
  const [partnerStageReason, setPartnerStageReason] = useState("");
  const [spokeInfractions, setSpokeInfractions] = useState<SpokeComplianceInfraction[]>([]);
  const [infractionsDrawerMode, setInfractionsDrawerMode] = useState<
    "active" | "record" | null
  >(null);
  const [infractionPrefill, setInfractionPrefill] = useState<{
    severity?: SpokeInfractionSeverity;
    title?: string;
    reason?: string;
  } | null>(null);
  const [partnerGovTab, setPartnerGovTab] = useState<
    "governance" | "checklist" | "health"
  >("governance");
  const [editNodeTab, setEditNodeTab] = useState<"config" | "checklist">("config");

  const loadPartnerInfractions = async (spokeId: string) => {
    if (!spokeId) return;
    try {
      const res = await fetchSpokeComplianceInfractions({
        isKeepersHub: true,
        spokeId,
      });
      setSpokeInfractions(res.infractions);
    } catch {
      setSpokeInfractions([]);
    }
  };

  useEffect(() => {
    if (!partnerGovGame) {
      setPartnerStageReason("");
      setSpokeInfractions([]);
      setInfractionsDrawerMode(null);
      setInfractionPrefill(null);
      setPartnerGovTab("governance");
      return;
    }
    const baseStage = resolveEffectiveLaunchStage(partnerGovGame);
    const preset = partnerGovGame._preselectedStage;
    setPendingPartnerStage(
      preset === "live" || preset === "staff_testing" || preset === "hidden"
        ? preset
        : baseStage === "staff_testing" || baseStage === "hidden"
          ? baseStage
          : "live"
    );
    setPartnerStageReason("");
    setInfractionsDrawerMode(null);
    setInfractionPrefill(null);
    setPartnerGovTab(
      partnerGovGame._initialGovTab === "checklist" ||
        partnerGovGame._initialGovTab === "health"
        ? partnerGovGame._initialGovTab
        : "governance"
    );
    if (partnerGovGame.id) {
      loadPartnerInfractions(String(partnerGovGame.id));
    }
  }, [partnerGovGame?.id, partnerGovGame?._preselectedStage, partnerGovGame?._initialGovTab]);

  useEffect(() => {
    setEditNodeTab("config");
  }, [sidePanelMode, formData?.id]);

  const resolveLinkedApplicationForGame = (targetGame: any) => {
    if (!targetGame) return null;
    const cleanId = String(targetGame.id || "");
    const cleanSchema = String(targetGame.schema_id || "").trim().toUpperCase();
    const cleanUrl = String(targetGame.supabase_url || "")
      .trim()
      .replace(/\/+$/, "")
      .toLowerCase();
    return (
      (partnerApps || []).find((a: any) => {
        const pApp = a?.metadata?.partner_application || {};
        if (cleanId && String(pApp.approved_game_id || "") === cleanId) return true;
        if (
          cleanSchema &&
          String(pApp.approved_schema_id || pApp.proposed_schema_id || "")
            .trim()
            .toUpperCase() === cleanSchema
        ) {
          return true;
        }
        if (
          cleanUrl &&
          cleanUrl.startsWith("https://") &&
          !pApp.is_sandbox_test &&
          String(pApp.supabase_url || "")
            .trim()
            .replace(/\/+$/, "")
            .toLowerCase() === cleanUrl
        ) {
          return true;
        }
        return false;
      }) || null
    );
  };

  return (
    <>
      <SidePanel
        isOpen={sidePanelMode !== null}
        onClose={() => setSidePanelMode(null)}
        title={
          sidePanelMode === "edit"
            ? t("edit_db_node", "Edit Database Node")
            : t("ui_register_game_db", "Register Game Database")
        }
        subtitle={
          sidePanelMode === "edit"
            ? t("update_config", "Update Configuration")
            : t("ui_add_network_node", "Add Network Node")
        }
        icon={t("icon_dns", "dns")}
        iconColorClass="text-[var(--accent)]"
        widthClass="w-[90vw] md:w-[680px]"
        headerActions={
          <PanelHeaderGroup>
            <PanelHeaderButton
              icon={t("icon_content_copy", "content_copy")}
              tooltip={t("spoke_copy_uplink_bundle", "Copy Uplink Bundle")}
              onClick={handleCopyUplinkBundle}
            />
            <PanelHeaderButton
              icon={t("icon_network_check", "network_check")}
              tooltip={t("spoke_btn_verify_handshake", "Test Handshake & Verify Schema")}
              onClick={handleVerifyHandshake}
            />
            <PanelHeaderButton
              icon={t("icon_save", "save")}
              variant="accent"
              tooltip={t("btn_save", "Save")}
              onClick={handleSaveGame}
            />
          </PanelHeaderGroup>
        }
      >
        <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
          <SidePanelHeroCard
            icon={t("icon_dns", "dns")}
            overline={t("ui_active_games", "Game Databases")}
            title={
              formData.name ||
              (sidePanelMode === "edit"
                ? t("edit_db_node", "Edit Database Node")
                : t("ui_register_game_db", "Register Game Database"))
            }
            description={t(
              "ui_active_games_subtitle",
              "Manage Sanctuary game databases and FDW connections."
            )}
            badge={
              formData.is_active !== false
                ? t("filter_active", "Active")
                : t("filter_inactive", "Inactive")
            }
            badgeIcon={
              formData.is_active !== false
                ? t("icon_toggle_on", "toggle_on")
                : t("icon_toggle_off", "toggle_off")
            }
            variant={formData.is_active !== false ? "success" : "warning"}
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <StatBox
                label={t("ui_schema_id", "Schema ID")}
                value={formData.schema_id || t("oversight_na", "N/A")}
                icon={t("icon_fingerprint", "fingerprint")}
                iconColorClass="text-[var(--accent)]"
              />
              <StatBox
                label={t("tab_network", "Network")}
                value={
                  formData.is_keepers_only
                    ? t("lex_studio_keepers_only_short", "Keepers Only")
                    : t("release_notes_meta_channel_public", "Public")
                }
                icon={
                  formData.is_keepers_only
                    ? t("icon_visibility_off", "visibility_off")
                    : t("icon_visibility", "visibility")
                }
                iconColorClass={
                  formData.is_keepers_only ? "text-[var(--warning)]" : "text-[var(--success)]"
                }
              />
            </div>
          </SidePanelHeroCard>

          {sidePanelMode === "edit" && formData.id && (
            <SidePanelFilterBar className="grid-cols-2 gap-3">
              <DashboardStatTile
                variant="filter"
                className="!w-full"
                icon={t("icon_tune", "tune")}
                label={t("spoke_ctrl_tab_config_over", "Node & Handshake")}
                number={t("configure", "Configure")}
                isActive={editNodeTab === "config"}
                onClick={() => setEditNodeTab("config")}
              />
              <DashboardStatTile
                variant="filter"
                className="!w-full"
                icon={t("icon_checklist", "checklist")}
                label={t("spoke_app_tab_checklist_over", "5-Stage Roadmap")}
                number={t("spoke_app_tab_checklist", "Onboarding Checklist")}
                isActive={editNodeTab === "checklist"}
                onClick={() => setEditNodeTab("checklist")}
              />
            </SidePanelFilterBar>
          )}

          {sidePanelMode === "edit" && editNodeTab === "checklist" ? (
            (() => {
              const editingGameRec =
                games.find((g: any) => g.id === formData.id) || formData;
              const linkedApp = resolveLinkedApplicationForGame(editingGameRec);
              const pApp = linkedApp?.metadata?.partner_application || {};
              return (
                <div className="flex flex-col gap-3.5">
                  <PartnerOnboardingChecklistCard
                    ticket={linkedApp}
                    linkedGame={editingGameRec}
                    viewerRole="keeper"
                    onTicketUpdated={() => {
                      fetchGames?.();
                    }}
                    onConnectExternalUserPreview={
                      pApp.supabase_url && pApp.supabase_anon_key
                        ? () => {
                            void mountApplyingSpokeExternalUserPreview({
                              ticketId: String(linkedApp.id),
                              gameTitle:
                                pApp.approved_game_name ||
                                pApp.game_title ||
                                editingGameRec.name ||
                                "Test Spoke",
                              schemaId:
                                pApp.approved_schema_id ||
                                pApp.proposed_schema_id ||
                                editingGameRec.schema_id ||
                                "TEST",
                              supabaseUrl: String(pApp.supabase_url),
                              supabaseAnonKey: String(pApp.supabase_anon_key),
                              uplinkBundle: pApp.uplink_bundle || undefined,
                            });
                          }
                        : undefined
                    }
                  />
                  {linkedApp && (
                    <ActionButton
                      variant="glass"
                      icon={t("icon_open_in_new", "open_in_new")}
                      label={t(
                        "spoke_open_linked_app_dossier_btn",
                        "Open Linked Partner Application Dossier"
                      )}
                      onClick={() => {
                        setSidePanelMode(null);
                        setSelectedPartnerApp(linkedApp);
                      }}
                      className="w-full justify-center"
                    />
                  )}
                </div>
              );
            })()
          ) : (
            <>

          <SidePanelTitleInput
            value={formData.name}
            onChange={(val) => setFormData({ ...formData, name: val })}
            label={t("ui_game_name", "Game Workspace Name")}
            placeholder={t("ph_game_name", "e.g. My Community Game")}
            subtitle={
              formData.schema_id
                ? `${t("ui_schema_id", "SCHEMA")}: ${formData.schema_id}`
                : undefined
            }
          />

          <UniversalGroup
            title={t("spoke_quick_bundle_label", "Quick-Paste Uplink Bundle / Credentials")}
            icon={t("icon_bolt", "bolt")}
          >
            <UniversalInput
              type="text"
              value={bundleInput}
              onChange={handleParseBundle}
              placeholder={t(
                "spoke_quick_bundle_ph",
                "Paste a SANCTUARY-UPLINK:// token, JSON bundle, or raw Supabase URL & keys..."
              )}
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full">
              <SidePanelPillToggle
                checked={formData.is_active !== false}
                onChange={(checked) => setFormData({ ...formData, is_active: checked })}
                label={t("filter_active", "Active Schema Engine")}
                icon={t("icon_dns", "dns")}
                variant="success"
              />
              <SidePanelPillToggle
                checked={Boolean(formData.is_keepers_only)}
                onChange={(checked) => setFormData({ ...formData, is_keepers_only: checked })}
                label={t("lex_studio_keepers_only_short", "Keepers Only")}
                icon={t("icon_visibility_off", "visibility_off")}
                variant="warning"
              />
            </div>
            <p className="text-[11px] font-medium text-[var(--subtext)] leading-relaxed px-1 m-0">
              {t(
                "spoke_keepers_only_desc",
                "Hide this Spoke from all {Citizens}, {Masons}, and Wayfinders. Only Keepers Core accounts can see or connect to this workspace."
              )}
            </p>
          </UniversalGroup>

          <UniversalGroup
            title={t("ui_supabase_url", "Spoke Database & Handshake Credentials")}
            icon={t("icon_dns", "dns")}
          >
            <div className="p-3.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col gap-2.5">
              <div className="flex items-center gap-2 text-[var(--accent)]">
                <span className="material-symbols-outlined !text-[16px]">
                  {t("icon_terminal", "terminal")}
                </span>
                <span className="text-xs font-black uppercase tracking-wider">
                  {t("spoke_workflow_guide_title", "How to Link or Mint a Spoke Gateway Token")}
                </span>
              </div>
              <div className="flex flex-col gap-1.5 text-[11px] font-medium text-[var(--subtext)] leading-relaxed">
                <p className="m-0">
                  {t(
                    "spoke_workflow_step_1",
                    "1. Run schema.sql in the Spoke's Supabase SQL Editor to initialize all 52 tables and gateway auth."
                  )}
                </p>
                <p className="m-0">
                  {t(
                    "spoke_workflow_step_2",
                    "2. Run SELECT public.mint_spoke_gateway_token(); in the Spoke's SQL Editor and copy the one-time spk_gw_... token:"
                  )}
                </p>
                <div className="flex items-center justify-between gap-2 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] px-3 py-1.5 my-0.5">
                  <code className="text-[11px] font-mono font-bold text-[var(--accent)] break-all select-all">
                    {MINT_SPOKE_TOKEN_SQL}
                  </code>
                  <ActionButton
                    variant="glass"
                    icon={t("icon_content_copy", "content_copy")}
                    label={t("spoke_btn_copy_mint_sql", "Copy SQL")}
                    className="!px-2.5 !py-1 shrink-0"
                    onClick={() => {
                      navigator.clipboard.writeText(MINT_SPOKE_TOKEN_SQL);
                      pushStatus(
                        t("spoke_mint_sql_copied", "Mint Gateway Token SQL copied to clipboard!"),
                        "success"
                      );
                    }}
                  />
                </div>
                <p className="m-0">
                  {t(
                    "spoke_workflow_step_3_keeper",
                    "3. Paste the Spoke URL, Anon Key (or secret-free SANCTUARY-UPLINK:// bundle), and spk_gw_... token below, then test handshake. Leave the token blank when editing to keep the sealed credential, or click Rotate Gateway Token anytime."
                  )}
                </p>
              </div>
            </div>
            <UniversalInput
              label={t("ui_schema_id", "Schema ID")}
              type="text"
              value={formData.schema_id}
              onChange={(val) => setFormData({ ...formData, schema_id: val })}
              placeholder={t("ph_schema_id", "e.g. custom_engine")}
            />
            <UniversalInput
              label={t("ui_supabase_url", "Supabase Project URL")}
              type="text"
              value={formData.supabase_url}
              onChange={(val) => setFormData({ ...formData, supabase_url: val })}
              placeholder={t("ui_supabase_url", "https://xyz.supabase.co")}
            />
            <UniversalInput
              label={t("ui_supabase_key", "Supabase Anon Key")}
              type="text"
              value={formData.supabase_anon_key}
              onChange={(val) => setFormData({ ...formData, supabase_anon_key: val })}
              placeholder={t("ui_supabase_key", "ey...")}
            />
            <UniversalInput
              label={t("spoke_gateway_token_label", "Spoke Gateway Token")}
              type="password"
              value={formData.spoke_gateway_token || ""}
              onChange={(val) => setFormData({ ...formData, spoke_gateway_token: val })}
              placeholder={t(
                "spoke_gateway_token_ph",
                "spk_gw_... (scoped HMAC token, or leave blank to keep sealed credential)"
              )}
            />
            {sidePanelMode === "edit" && formData.id && (() => {
              const editingGameRec = games.find((g: any) => g.id === formData.id);
              const hasCred = Boolean(editingGameRec?.has_credential);
              const isLegacy = hasCred && editingGameRec?.credential_kind !== "spoke_gateway";
              return (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className={VAULT_CHIP_CLASS}>
                    <span
                      className={`material-symbols-outlined !text-[12px] ${
                        !hasCred
                          ? "text-[var(--danger)]"
                          : isLegacy
                            ? "text-[var(--warning)]"
                            : "text-[var(--success)]"
                      }`}
                    >
                      {hasCred
                        ? t("icon_encrypted", "encrypted")
                        : t("icon_warning", "warning")}
                    </span>
                    <span
                      className={
                        !hasCred
                          ? "text-[var(--danger)]"
                          : isLegacy
                            ? "text-[var(--warning)]"
                            : "text-[var(--success)]"
                      }
                    >
                      {hasCred
                        ? isLegacy
                          ? t("spoke_cred_legacy_sealed", "Legacy Key Sealed")
                          : t("spoke_cred_vault_sealed", "Envelope + Vault Sealed")
                        : t("spoke_cred_missing", "No Uplink Token Sealed")}
                      {editingGameRec?.key_fingerprint ? (
                        <span className="no-text-case font-mono opacity-80 ml-1">
                          ({editingGameRec.key_fingerprint})
                        </span>
                      ) : null}
                    </span>
                  </span>
                  {hasCred && (
                    <ActionButton
                      variant="glass"
                      icon={
                        rotatingToken
                          ? t("icon_sync", "sync")
                          : t("icon_autorenew", "autorenew")
                      }
                      label={
                        rotatingToken
                          ? t("spoke_rotating_token", "Rotating Token...")
                          : t("spoke_btn_rotate_token", "Rotate Gateway Token")
                      }
                      disabled={rotatingToken}
                      onClick={() => handleRotateGatewayToken(formData.id)}
                    />
                  )}
                </div>
              );
            })()}
            {handshakeStatus && (
              <div className="glass-surface rounded-xl p-3.5 border border-[color-mix(in_srgb,var(--text)_14%,transparent)] flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className={`material-symbols-outlined !text-[18px] shrink-0 ${
                      handshakeStatus.ok ? "text-[var(--success)]" : "text-[var(--danger)]"
                    }`}
                  >
                    {handshakeStatus.ok
                      ? t("icon_verified", "verified")
                      : t("icon_error", "error")}
                  </span>
                  <div className="flex flex-col min-w-0">
                    <span
                      className={`text-xs font-black tracking-wide ${
                        handshakeStatus.ok ? "text-[var(--success)]" : "text-[var(--danger)]"
                      }`}
                    >
                      {handshakeStatus.message}
                    </span>
                    {handshakeStatus.wayfinder && (
                      <span className="text-[10px] font-bold text-[var(--subtext)]">
                        {t("spoke_wayfinder_provisioned", "Wayfinder role provisioned for: ")}
                        {handshakeStatus.wayfinder}
                      </span>
                    )}
                  </div>
                </div>
                {handshakeStatus.latency !== undefined && (
                  <span className="text-[10px] font-mono font-black text-[var(--subtext)] shrink-0">
                    {handshakeStatus.latency} {t("icon_ms", "ms")}
                  </span>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 w-full">
              <ActionButton
                variant="glass"
                icon={t("icon_content_copy", "content_copy")}
                label={t("spoke_copy_uplink_bundle", "Copy Uplink Bundle")}
                onClick={() => handleCopyUplinkBundle()}
                className="w-full justify-center"
              />
              <ActionButton
                variant="glass"
                icon={
                  verifyingHandshake
                    ? t("icon_sync", "sync")
                    : t("icon_network_check", "network_check")
                }
                label={
                  verifyingHandshake
                    ? t("spoke_verifying_handshake", "Testing Spoke Handshake...")
                    : t("spoke_btn_verify_handshake", "Test Handshake & Verify Schema")
                }
                disabled={verifyingHandshake}
                onClick={handleVerifyHandshake}
                className="w-full justify-center"
              />
            </div>
          </UniversalGroup>

          <UniversalGroup
            title={t("spoke_founder_label", "Founding Community Manager (Username or UUID)")}
            icon={t("icon_manage_accounts", "manage_accounts")}
          >
            <UniversalInput
              label={t("spoke_founder_label", "Founding Community Manager (Username or UUID)")}
              type="text"
              value={formData.founder_identifier}
              onChange={(val) => setFormData({ ...formData, founder_identifier: val })}
              placeholder={t(
                "spoke_founder_ph",
                "Optional: Hub username or UUID to auto-promote to Wayfinder"
              )}
            />
          </UniversalGroup>

          {(sidePanelMode === "edit" || formData.supabase_url) && (
            <SpokeDatabaseHealthCard
              gameId={sidePanelMode === "edit" ? formData.id : undefined}
              supabaseUrl={formData.supabase_url}
              supabaseAnonKey={formData.supabase_anon_key}
              spokeGatewayToken={formData.spoke_gateway_token}
              autoRunOnMount={sidePanelMode === "edit"}
              viewerMode={formData.is_keepers_only ? "wayfinder" : "keeper"}
              onHealthResult={() => {
                if (sidePanelMode === "edit") fetchGames?.();
              }}
            />
          )}

          {sidePanelMode === "edit" && formData.id && (
            <UniversalGroup
              title={t("danger_zone", "Danger Zone")}
              icon={t("icon_warning", "warning")}
              headerColorClass="text-[var(--danger)]"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full">
                <ActionButton
                  variant="glass"
                  icon={t("icon_link_off", "link_off")}
                  onClick={() => {
                    const targetRec = games.find((g: any) => g.id === formData.id) || formData;
                    openSeverSpokePanel?.(targetRec);
                  }}
                  className="w-full justify-center !py-2.5 !text-[var(--danger)]"
                >
                  {t("wf_card_spoke_sever_title", "Spoke Sever (Cut the Cord)")}
                </ActionButton>
                {handleDeleteGame && (
                  <ActionButton
                    variant="danger"
                    icon={t("icon_delete", "delete")}
                    onClick={() => {
                      const targetId = formData.id;
                      const targetName = formData.name;
                      setSidePanelMode(null);
                      handleDeleteGame(targetId, targetName);
                    }}
                    className="w-full justify-center !py-2.5"
                  >
                    {t("btn_delete", "{Delete}")}
                  </ActionButton>
                )}
              </div>
            </UniversalGroup>
          )}
            </>
          )}
        </div>
      </SidePanel>

      {/* High-Friction Spoke Sever (Cut the Cord) SidePanel — Stacks Above Governance Panel */}
      <SidePanel
        isOpen={Boolean(severTargetGame)}
        onClose={() => {
          if (severArmTimerRef.current) clearTimeout(severArmTimerRef.current);
          setConfirmSever(false);
          setSeverConfirmText("");
          setSeverReason("");
          setSeverTargetGame(null);
        }}
        title={t("wf_card_spoke_sever_title", "Spoke Sever (Cut the Cord)")}
        subtitle={t("wf_badge_sovereign", "Bilateral Sovereignty")}
        icon={t("icon_link_off", "link_off")}
        iconColorClass="text-[var(--danger)]"
        widthClass="w-[90vw] md:w-[680px]"
        backdropZ="z-[100020]"
        panelZ="z-[100021]"
      >
        <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
          <SidePanelHeroCard
            icon={t("icon_link_off", "link_off")}
            overline={severTargetGame?.name || severTargetGame?.schema_id || "SPOKE"}
            title={t("wf_cut_cord_title", "Cut the Cord (Sever Sanctuary Uplink)")}
            description={t(
              "wf_cut_cord_desc",
              "Unilaterally sever this community's Spoke database from the Sanctuary OS Hub. This immediately deactivates the workspace on the global network, revokes all active Spoke Gateway Tokens, and purges its sealed Vault credential from Keepers Core while leaving 100% of the Spoke database intact."
            )}
            badge={severTargetGame?.schema_id || "SPOKE"}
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
                onClick={handleExecuteSeverCord}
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

      <TicketDossierSidePanel
        isOpen={!!selectedPartnerApp}
        onClose={() => setSelectedPartnerApp(null)}
        ticket={selectedPartnerApp}
        tableName="keeper_tickets"
        isReadOnly={false}
        canReply={true}
        availableActions={["RESOLVED", "REJECTED", "ESCALATED", "PENDING"]}
        onTakeAction={async (actionType, reason) => {
          if (!selectedPartnerApp) return;
          const nextMeta = {
            ...(selectedPartnerApp.metadata || {}),
            resolution_reason: reason,
          };
          const { error } = await supabaseAuth
            .from("keeper_tickets")
            .update({ status: actionType, metadata: nextMeta })
            .eq("id", selectedPartnerApp.id);
          if (!error) {
            pushStatus(t("alert_saved", "Saved"), "success");
            setSelectedPartnerApp(null);
            fetchGames();
          }
        }}
        onReplyAdded={() => {
          fetchGames();
        }}
      />

      {/* Unified Keepers Partner Spoke Control Drawer (Governance | Onboarding Checklist | Health & Infractions) */}
      <SidePanel
        isOpen={Boolean(partnerGovGame)}
        onClose={() => setPartnerGovGame(null)}
        title={t("keeper_partner_spoke_gov_title", "Partner Spoke Control")}
        subtitle={partnerGovGame?.name || partnerGovGame?.schema_id || "SPOKE"}
        icon={t("icon_dns", "dns")}
        iconColorClass="text-[var(--accent)]"
        widthClass="w-[92vw] md:w-[720px] lg:w-[760px]"
      >
        {partnerGovGame && (
          <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
            <SidePanelHeroCard
              icon={t("icon_dns", "dns")}
              overline={partnerGovGame.schema_id || t("partner_spoke", "Partner Spoke")}
              title={partnerGovGame.name || partnerGovGame.schema_id}
              description={partnerGovGame.supabase_url || "--"}
              badge={
                partnerGovStage === "staff_testing"
                  ? t("launch_stage_staff_testing_short", "Pre-Launch Testing")
                  : partnerGovStage === "hidden"
                    ? t("launch_stage_hidden_short", "Hidden / Unlisted")
                    : t("launch_stage_live_short", "Live Public Spoke")
              }
              badgeIcon={
                partnerGovStage === "staff_testing"
                  ? t("icon_science", "science")
                  : partnerGovStage === "hidden"
                    ? t("icon_visibility_off", "visibility_off")
                    : t("icon_public", "public")
              }
            />

            <SidePanelFilterBar className="grid-cols-3 gap-2.5">
              <DashboardStatTile
                variant="filter"
                className="!w-full"
                icon={t("icon_rocket_launch", "rocket_launch")}
                label={t("spoke_ctrl_tab_gov_over", "Stage & Sever")}
                number={t("keeper_partner_gov_short", "Governance")}
                isActive={partnerGovTab === "governance"}
                onClick={() => setPartnerGovTab("governance")}
              />
              <DashboardStatTile
                variant="filter"
                className="!w-full"
                icon={t("icon_checklist", "checklist")}
                label={t("spoke_app_tab_checklist_over", "5-Stage Roadmap")}
                number={t("spoke_ctrl_tab_checklist_short", "Checklist")}
                isActive={partnerGovTab === "checklist"}
                onClick={() => setPartnerGovTab("checklist")}
              />
              <DashboardStatTile
                variant="filter"
                className="!w-full"
                icon={t("icon_health_and_safety", "health_and_safety")}
                label={t("spoke_ctrl_tab_health_over", "Read-Only Audit")}
                number={t("spoke_ctrl_tab_health_short", "Health & Strikes")}
                isActive={partnerGovTab === "health"}
                onClick={() => setPartnerGovTab("health")}
              />
            </SidePanelFilterBar>

            {partnerGovTab === "checklist" && (() => {
              const linkedApp = resolveLinkedApplicationForGame(partnerGovGame);
              const pApp = linkedApp?.metadata?.partner_application || {};
              return (
                <div className="flex flex-col gap-3.5">
                  <PartnerOnboardingChecklistCard
                    ticket={linkedApp}
                    linkedGame={partnerGovGame}
                    viewerRole="keeper"
                    onTicketUpdated={() => {
                      fetchGames?.();
                    }}
                    onConnectExternalUserPreview={
                      (pApp.supabase_url && pApp.supabase_anon_key) ||
                      (partnerGovGame.supabase_url && partnerGovGame.supabase_anon_key)
                        ? () => {
                            void mountApplyingSpokeExternalUserPreview({
                              ticketId: linkedApp ? String(linkedApp.id) : undefined,
                              gameTitle:
                                pApp.approved_game_name ||
                                pApp.game_title ||
                                partnerGovGame.name ||
                                "Partner Spoke",
                              schemaId:
                                pApp.approved_schema_id ||
                                partnerGovGame.schema_id ||
                                "SPOKE",
                              supabaseUrl: String(
                                pApp.supabase_url || partnerGovGame.supabase_url
                              ),
                              supabaseAnonKey: String(
                                pApp.supabase_anon_key || partnerGovGame.supabase_anon_key
                              ),
                              uplinkBundle: pApp.uplink_bundle || undefined,
                            });
                          }
                        : undefined
                    }
                  />
                  {linkedApp && (
                    <ActionButton
                      variant="glass"
                      icon={t("icon_open_in_new", "open_in_new")}
                      label={t(
                        "spoke_open_linked_app_dossier_btn",
                        "Open Linked Partner Application Dossier"
                      )}
                      onClick={() => {
                        setPartnerGovGame(null);
                        setSelectedPartnerApp(linkedApp);
                      }}
                      className="w-full justify-center"
                    />
                  )}
                </div>
              );
            })()}

            {partnerGovTab === "health" && (
              <>
                <SpokeDatabaseHealthCard
                  gameId={String(partnerGovGame.id)}
                  supabaseUrl={partnerGovGame.supabase_url}
                  supabaseAnonKey={partnerGovGame.supabase_anon_key}
                  autoRunOnMount={Boolean(partnerGovGame.supabase_url)}
                  viewerMode="keeper"
                  onIssueGovernanceAction={(prefill) => {
                    setInfractionPrefill(prefill);
                    setInfractionsDrawerMode("record");
                  }}
                  onHealthResult={() => {
                    fetchGames?.();
                  }}
                />

                <UniversalGroup
                  title={t(
                    "spoke_compliance_infractions_group",
                    "Compliance Infractions & Violations"
                  )}
                  icon={t("icon_gavel", "gavel")}
                  headerColorClass={
                    spokeInfractions.some((inf) => inf.status !== "resolved")
                      ? "text-[var(--danger)]"
                      : undefined
                  }
                  headerAction={
                    <PanelHeaderGroup>
                      <PanelHeaderButton
                        icon={t("icon_add", "add")}
                        tooltip={t("spoke_infraction_new_btn", "Record Infraction")}
                        onClick={() => {
                          setInfractionPrefill(null);
                          setInfractionsDrawerMode("record");
                        }}
                      />
                      <PanelHeaderButton
                        icon={t("icon_open_in_new", "open_in_new")}
                        variant="accent"
                        tooltip={t(
                          "spoke_infractions_open_tab_btn",
                          "Open Infractions Ledger"
                        )}
                        onClick={() => setInfractionsDrawerMode("active")}
                      />
                    </PanelHeaderGroup>
                  }
                >
                  <div className="grid grid-cols-3 gap-2.5 w-full">
                    <StatBox
                      label={t("spoke_open_infractions_chip", "Open Infractions")}
                      value={String(
                        spokeInfractions.filter((inf) => inf.status !== "resolved").length
                      )}
                      icon={t("icon_error", "error")}
                      iconColorClass={
                        spokeInfractions.some((inf) => inf.status !== "resolved")
                          ? "text-[var(--danger)]"
                          : "text-[var(--success)]"
                      }
                      onClick={() => setInfractionsDrawerMode("active")}
                    />
                    <StatBox
                      label={t("spoke_total_strikes_stat", "Recorded Strikes")}
                      value={String(
                        spokeInfractions.filter(
                          (inf) => inf.severity === "strike" || inf.severity === "critical"
                        ).length
                      )}
                      icon={t("icon_gpp_bad", "gpp_bad")}
                      iconColorClass="text-[var(--warning)]"
                      onClick={() => setInfractionsDrawerMode("active")}
                    />
                    <StatBox
                      label={t("dmca_sla_overdue_short", "Overdue Notices")}
                      value={String(Number(overdueDmcaBySpoke[String(partnerGovGame.id)] || 0))}
                      icon={t("icon_schedule", "schedule")}
                      iconColorClass={
                        Number(overdueDmcaBySpoke[String(partnerGovGame.id)] || 0) > 0
                          ? "text-[var(--danger)]"
                          : "text-[var(--accent)]"
                      }
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full">
                    <ActionButton
                      variant="glass"
                      icon={t("icon_add_alert", "add_alert")}
                      label={t("spoke_infraction_new_btn", "Record Warning / Infraction")}
                      className="w-full justify-center"
                      onClick={() => {
                        setInfractionPrefill(null);
                        setInfractionsDrawerMode("record");
                      }}
                    />
                    <ActionButton
                      variant="accent"
                      icon={t("icon_open_in_new", "open_in_new")}
                      label={t(
                        "spoke_infractions_open_tab_btn",
                        "Open Infractions Ledger"
                      )}
                      className="w-full justify-center"
                      onClick={() => setInfractionsDrawerMode("active")}
                    />
                  </div>
                </UniversalGroup>
              </>
            )}

            {partnerGovTab === "governance" && (
              <>

            <UniversalGroup
              title={t("spoke_launch_stage_group", "Community Launch Stage & Visibility")}
              icon={t("icon_rocket_launch", "rocket_launch")}
            >
              <div className="flex flex-col gap-2.5 w-full">
                <p className="text-xs font-medium text-[var(--subtext)] leading-relaxed m-0">
                  {t(
                    "keeper_partner_stage_desc",
                    "Partner Spokes retain sovereign local administration. Keepers Core only adjusts Hub directory visibility or executes compliance severance."
                  )}
                </p>
                <div role="radiogroup" className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {([
                    {
                      id: "live",
                      label: t("launch_stage_live_short", "Live Public Spoke"),
                      icon: t("icon_public", "public"),
                      tone: "var(--success)",
                      textClass: "text-[var(--success)]",
                      activeClasses:
                        "border-[color-mix(in_srgb,var(--success)_60%,transparent)] bg-[color-mix(in_srgb,var(--success)_14%,transparent)] shadow-[0_0_18px_-6px_color-mix(in_srgb,var(--success)_40%,transparent)] text-[var(--text)]",
                    },
                    {
                      id: "staff_testing",
                      label: t("launch_stage_staff_testing_short", "Pre-Launch Testing"),
                      icon: t("icon_science", "science"),
                      tone: "var(--warning)",
                      textClass: "text-[var(--warning)]",
                      activeClasses:
                        "border-[color-mix(in_srgb,var(--warning)_60%,transparent)] bg-[color-mix(in_srgb,var(--warning)_14%,transparent)] shadow-[0_0_18px_-6px_color-mix(in_srgb,var(--warning)_40%,transparent)] text-[var(--text)]",
                    },
                    {
                      id: "hidden",
                      label: t("launch_stage_hidden_short", "Hidden / Unlisted"),
                      icon: t("icon_visibility_off", "visibility_off"),
                      tone: "var(--danger)",
                      textClass: "text-[var(--danger)]",
                      activeClasses:
                        "border-[color-mix(in_srgb,var(--danger)_60%,transparent)] bg-[color-mix(in_srgb,var(--danger)_14%,transparent)] shadow-[0_0_18px_-6px_color-mix(in_srgb,var(--danger)_40%,transparent)] text-[var(--text)]",
                    },
                  ] as const).map((opt) => {
                    const isSelected = pendingPartnerStage === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        disabled={updatingPartnerStage}
                        onClick={() => setPendingPartnerStage(opt.id)}
                        className={`rounded-xl p-3.5 border flex flex-col justify-between gap-2.5 text-left transition-all cursor-pointer disabled:opacity-50 min-h-[78px] ${
                          isSelected
                            ? opt.activeClasses
                            : "glass-surface border-[color-mix(in_srgb,var(--text)_10%,transparent)] opacity-65 hover:opacity-95 hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] text-[var(--subtext)]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 w-full">
                          <span
                            className={`material-symbols-outlined !text-[18px] shrink-0 ${
                              isSelected ? opt.textClass : "text-[var(--subtext)]"
                            }`}
                          >
                            {opt.icon}
                          </span>
                          <span
                            className={`material-symbols-outlined !text-[17px] shrink-0 ${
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
                        </div>
                        <span className="text-xs font-black tracking-wide leading-snug break-words">
                          {opt.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <div className="flex flex-col gap-1.5 pt-1">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-80 ml-1">
                    {t("spoke_launch_stage_reason_label", "Stage Change Reason (Required)")}
                  </label>
                  <input
                    type="text"
                    value={partnerStageReason}
                    onChange={(e) => setPartnerStageReason(e.target.value)}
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
                    updatingPartnerStage ||
                    pendingPartnerStage === partnerGovStage ||
                    partnerStageReason.trim().length < 3
                  }
                  onClick={() =>
                    handleUpdatePartnerSpokeStage?.(
                      partnerGovGame,
                      pendingPartnerStage,
                      partnerStageReason.trim()
                    )
                  }
                  className="w-full justify-center !py-2.5"
                >
                  {updatingPartnerStage
                    ? t("loading", "Updating...")
                    : t("spoke_launch_stage_apply_btn", "Apply Launch Stage")}
                </ActionButton>
              </div>
            </UniversalGroup>

            <UniversalGroup
              title={t("danger_zone", "Danger Zone")}
              icon={t("icon_warning", "warning")}
              headerColorClass="text-[var(--danger)]"
            >
              <ActionButton
                variant="glass"
                icon={t("icon_link_off", "link_off")}
                onClick={() => openSeverSpokePanel?.(partnerGovGame)}
                className="w-full justify-center !py-3 !text-[var(--danger)]"
              >
                {t("keeper_open_sever_btn", "Open Spoke Sever (Cut the Cord)")}
              </ActionButton>
            </UniversalGroup>
              </>
            )}
          </div>
        )}
      </SidePanel>

      {partnerGovGame && (
        <KeeperSpokeInfractionsSidePanel
          isOpen={Boolean(infractionsDrawerMode)}
          onClose={() => {
            setInfractionsDrawerMode(null);
            setInfractionPrefill(null);
          }}
          lockedSpoke={{
            id: String(partnerGovGame.id),
            name: String(partnerGovGame.name || partnerGovGame.schema_id || "Spoke"),
          }}
          overdueNoticeCount={Number(
            overdueDmcaBySpoke[String(partnerGovGame.id)] || 0
          )}
          initialView={infractionsDrawerMode || "active"}
          initialSeverity={infractionPrefill?.severity || "warning"}
          prefillRecord={infractionPrefill}
          onChanged={async () => {
            await loadPartnerInfractions(String(partnerGovGame.id));
            await fetchGames?.();
          }}
        />
      )}
    </>
  );
}
