import { useState, useEffect } from "react";
import { useLexicon } from "../LexiconContext";
import { useStore, syncGameDatabases } from "../store";
import {
  SidePanel,
  SidePanelHeroCard,
  UniversalGroup,
  ActionButton,
  PanelHeaderGroup,
  PanelHeaderButton,
} from "../shared";
import { UniversalInput, StatBox } from "../components/universal/UniversalLayout";
import { SpokeDatabaseHealthCard } from "../components/SpokeDatabaseHealthCard";
import {
  PartnerOnboardingChecklistCard,
  SpokeApplicationValidationCard,
} from "../components/PartnerOnboardingChecklist";
import {
  completeFounderSpokeDirectConnect,
  getFullSpokeBootstrapSql,
  resolveSupabaseSqlEditorUrl,
  updateFounderPartnerOnboardingProgress,
  type SpokeApplicationValidationReport,
  type SpokeHealthSnapshot,
} from "../utils/spokeHealthClient";
import { computePartnerOnboardingModel } from "../utils/partnerOnboardingChecklist";

const MINT_SPOKE_TOKEN_SQL = "SELECT public.mint_spoke_gateway_token();";

interface PartnerDirectConnectSidePanelProps {
  isOpen: boolean;
  onClose: () => void;
  ticket: any | null;
  onConnected?: (game: any) => void;
  onTicketUpdated?: (ticket: any) => void;
  onOpenTicketDossier?: (ticket: any) => void;
}

export function PartnerDirectConnectSidePanel({
  isOpen,
  onClose,
  ticket,
  onConnected,
  onTicketUpdated,
  onOpenTicketDossier,
}: PartnerDirectConnectSidePanelProps) {
  const { t } = useLexicon();
  const pushStatus = useStore((s: any) => s.pushStatus);

  const [liveTicket, setLiveTicket] = useState<any | null>(ticket);
  useEffect(() => {
    setLiveTicket(ticket);
  }, [ticket]);

  const pApp = liveTicket?.metadata?.partner_application || {};
  const approvedGameId = String(pApp.approved_game_id || "");
  const approvedGameName = String(
    pApp.approved_game_name ||
      pApp.game_title ||
      String(liveTicket?.title || "").replace(/^\[Partner Spoke\]\s*/i, "")
  ).trim();
  const approvedSchemaId = String(
    pApp.approved_schema_id || pApp.proposed_schema_id || "SPOKE"
  );

  const onboardingModel = computePartnerOnboardingModel({ ticket: liveTicket });
  const isApprovedForDirectConnect = Boolean(approvedGameId);
  const isAlreadyConnected =
    onboardingModel.onboardingStatus === "connected" ||
    onboardingModel.onboardingStatus === "ready_for_live_review" ||
    onboardingModel.onboardingStatus === "live";

  const [supabaseUrl, setSupabaseUrl] = useState("");
  const [supabaseAnonKey, setSupabaseAnonKey] = useState("");
  const [spokeGatewayToken, setSpokeGatewayToken] = useState("");
  const [quickPasteInput, setQuickPasteInput] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [revalidating, setRevalidating] = useState(false);
  const [connectedGame, setConnectedGame] = useState<any | null>(null);
  const [healthSnapshot, setHealthSnapshot] = useState<SpokeHealthSnapshot | null>(null);
  const [validationSnapshot, setValidationSnapshot] =
    useState<SpokeApplicationValidationReport | null>(null);
  const [connectError, setConnectError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setSupabaseUrl(String(pApp.supabase_url || ""));
    setSupabaseAnonKey(String(pApp.supabase_anon_key || ""));
    setSpokeGatewayToken("");
    setQuickPasteInput("");
    setConnectError(null);
    setConnectedGame(null);
    setHealthSnapshot(null);
    setValidationSnapshot(pApp.validation_report || null);
  }, [isOpen, ticket?.id]);

  const handleQuickPaste = (raw: string) => {
    setQuickPasteInput(raw);
    const trimmed = raw.trim();
    if (!trimmed) return;

    try {
      let jsonStr = trimmed;
      if (trimmed.startsWith("SANCTUARY-UPLINK://")) {
        jsonStr = atob(trimmed.replace("SANCTUARY-UPLINK://", "").trim());
      }
      if (jsonStr.startsWith("{")) {
        const parsed = JSON.parse(jsonStr);
        if (parsed.supabase_url) setSupabaseUrl(String(parsed.supabase_url).trim());
        if (parsed.supabase_anon_key) {
          setSupabaseAnonKey(String(parsed.supabase_anon_key).trim());
        }
        if (parsed.spoke_gateway_token) {
          setSpokeGatewayToken(String(parsed.spoke_gateway_token).trim());
        }
        setQuickPasteInput("");
        pushStatus(
          t("spoke_bundle_parsed_toast", "Uplink bundle parsed and fields populated."),
          "success"
        );
        return;
      }
    } catch {}

    const urlMatch = trimmed.match(/https:\/\/[a-z0-9-]+\.supabase\.co/i);
    const gwMatch = trimmed.match(/\bspk_gw_[0-9a-f]{64}\b/i);
    const keys =
      trimmed.match(
        /(?:eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|sb_publishable_[A-Za-z0-9_-]+)/g
      ) || [];

    if (urlMatch || gwMatch || keys.length > 0) {
      if (urlMatch) setSupabaseUrl(urlMatch[0]);
      if (keys[0]) setSupabaseAnonKey(keys[0]);
      if (gwMatch) setSpokeGatewayToken(gwMatch[0].toLowerCase());
      setQuickPasteInput("");
      pushStatus(
        t("spoke_bundle_parsed_toast", "Uplink bundle parsed and fields populated."),
        "success"
      );
    }
  };

  const handleCopyBootstrapSql = () => {
    navigator.clipboard.writeText(getFullSpokeBootstrapSql());
    pushStatus(
      t(
        "spoke_bootstrap_sql_copied_toast",
        "Full Spoke schema.sql bootstrap script copied to clipboard."
      ),
      "success"
    );
  };

  const handleCopyMintTokenSql = () => {
    navigator.clipboard.writeText(MINT_SPOKE_TOKEN_SQL);
    pushStatus(
      t("spoke_mint_sql_copied", "Mint Gateway Token SQL copied to clipboard!"),
      "success"
    );
  };

  const handleRevalidateCoordinates = async () => {
    if (!liveTicket?.id || !supabaseUrl.trim() || !supabaseAnonKey.trim()) return;
    setRevalidating(true);
    setConnectError(null);
    try {
      const res = await updateFounderPartnerOnboardingProgress({
        ticketId: String(liveTicket.id),
        mode: "revalidate_coordinates",
        supabaseUrl: supabaseUrl.trim(),
        supabaseAnonKey: supabaseAnonKey.trim(),
      });
      if (res?.validation) {
        setValidationSnapshot(res.validation);
      }
      if (!res?.success || res?.validation_failed) {
        setConnectError(
          res?.error ||
            t(
              "spoke_val_failed_err",
              "Database or RLS validation failed. Review the detected findings below."
            )
        );
        return;
      }
      if (res?.ticket) {
        setLiveTicket(res.ticket);
        onTicketUpdated?.(res.ticket);
      }
      pushStatus(
        t(
          "spoke_val_updated_toast",
          "Spoke coordinates & live RLS validation updated on your onboarding dossier!"
        ),
        "success"
      );
    } catch (err: any) {
      setConnectError(
        err?.message ||
          t("spoke_val_failed_err", "Database or RLS validation failed.")
      );
    } finally {
      setRevalidating(false);
    }
  };

  const handleDirectConnect = async () => {
    if (
      !approvedGameId ||
      !supabaseUrl.trim() ||
      !supabaseAnonKey.trim() ||
      !spokeGatewayToken.trim()
    ) {
      return;
    }
    setConnecting(true);
    setConnectError(null);
    try {
      const res = await completeFounderSpokeDirectConnect({
        ticketId: liveTicket?.id ? String(liveTicket.id) : undefined,
        gameId: approvedGameId,
        gameName: approvedGameName,
        supabaseUrl: supabaseUrl.trim(),
        supabaseAnonKey: supabaseAnonKey.trim(),
        spokeGatewayToken: spokeGatewayToken.trim(),
      });
      if (res?.health) {
        setHealthSnapshot(res.health);
      }
      if (!res?.success || res?.schema_ready === false) {
        setConnectError(
          res?.error ||
            t(
              "spoke_direct_connect_missing_schema_err",
              "Your Spoke database has not been initialized with schema.sql yet. Copy and run schema.sql, then click Verify & Connect again."
            )
        );
        return;
      }
      setConnectedGame(res.game);
      setSpokeGatewayToken("");
      await syncGameDatabases();
      pushStatus(
        t(
          "spoke_direct_connect_success_toast",
          "Partner Spoke verified, sealed in Split-Custody Vault, and mounted in Pre-Launch Testing!"
        ),
        "success"
      );
      onConnected?.(res.game);
    } catch (err: any) {
      setConnectError(
        err?.message ||
          t("spoke_direct_connect_failed_err", "Direct Connect handshake failed.")
      );
    } finally {
      setConnecting(false);
    }
  };

  const handleLaunchIntoWayfinder = () => {
    const targetSchema = String(
      connectedGame?.schema_id || approvedSchemaId || ""
    ).toLowerCase();
    const st = useStore.getState();
    const matchedWs = (st.workspaces || []).find(
      (w: any) =>
        String(w?.game_id || "") === approvedGameId ||
        String(w?.schema_id || "").toLowerCase() === targetSchema ||
        String(w?.id || "").toLowerCase() === targetSchema
    );
    if (matchedWs?.id) {
      st.setActiveWorkspaceId(matchedWs.id);
    }
    st.setWayfinderActiveTab?.("command_center");
    st.setView("wayfinder");
    onClose();
  };

  const sqlEditorUrl = resolveSupabaseSqlEditorUrl(supabaseUrl);
  const isConnectedNow = Boolean(connectedGame) || isAlreadyConnected;

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={t(
        "spoke_onboarding_hub_panel_title",
        "Partner Spoke Onboarding & Direct Connect"
      )}
      subtitle={approvedGameName || approvedSchemaId}
      icon={t("icon_hub", "hub")}
      iconColorClass="text-[var(--accent)]"
      widthClass="w-[92vw] md:w-[760px]"
      backdropZ="z-[100040]"
      panelZ="z-[100041]"
      headerActions={
        <>
          {(isApprovedForDirectConnect || Boolean(liveTicket && onOpenTicketDossier)) && (
            <PanelHeaderGroup>
              {isApprovedForDirectConnect ? (
                <PanelHeaderButton
                  icon={connecting ? t("icon_sync", "sync") : t("icon_rocket_launch", "rocket_launch")}
                  variant="accent"
                  disabled={
                    connecting ||
                    !approvedGameId ||
                    !supabaseUrl.trim() ||
                    !supabaseAnonKey.trim() ||
                    !spokeGatewayToken.trim()
                  }
                  tooltip={t("spoke_direct_connect_submit_btn", "Verify Health & Connect Spoke")}
                  onClick={handleDirectConnect}
                />
              ) : (
                <PanelHeaderButton
                  icon={t("icon_forum", "forum")}
                  tooltip={t("spoke_onboard_open_dossier_btn", "Open Dossier & Replies")}
                  variant="accent"
                  onClick={() => {
                    const tk = liveTicket;
                    onClose();
                    onOpenTicketDossier?.(tk);
                  }}
                />
              )}
            </PanelHeaderGroup>
          )}
          <PanelHeaderGroup overflow>
            {isApprovedForDirectConnect && liveTicket && onOpenTicketDossier && (
              <PanelHeaderButton
                icon={t("icon_forum", "forum")}
                tooltip={t("spoke_onboard_open_dossier_btn", "Open Dossier & Replies")}
                onClick={() => {
                  const tk = liveTicket;
                  onClose();
                  onOpenTicketDossier(tk);
                }}
              />
            )}
            <PanelHeaderButton
              icon={t("icon_content_copy", "content_copy")}
              tooltip={t("spoke_btn_copy_bootstrap_sql", "Copy Full schema.sql Bootstrap")}
              onClick={handleCopyBootstrapSql}
            />
            {sqlEditorUrl && (
              <PanelHeaderButton
                icon={t("icon_open_in_new", "open_in_new")}
                tooltip={t("spoke_health_btn_open_sql_editor", "Open Supabase SQL Editor")}
                onClick={() => window.open(sqlEditorUrl, "_blank", "noopener,noreferrer")}
              />
            )}
          </PanelHeaderGroup>
        </>
      }
    >
      <div className="flex flex-col gap-4 mt-2 pb-8 relative z-10 w-full">
        <SidePanelHeroCard
          icon={
            onboardingModel.onboardingStatus === "live"
              ? t("icon_public", "public")
              : isConnectedNow
                ? t("icon_verified", "verified")
                : t("icon_handshake", "handshake")
          }
          overline={t(
            "spoke_onboarding_hub_overline",
            "Bilateral Partner Spoke Onboarding Pipeline"
          )}
          title={approvedGameName || t("keepers_tab_partner_spokes", "Partner Spokes")}
          description={t(
            "spoke_onboarding_hub_hero_desc",
            "Track every stage of your Partner Spoke onboarding alongside Keepers Core—from live database & RLS validation and external {Citizen}-mode testing to Split-Custody Direct Connect and Public Hub Go-Live."
          )}
          badge={`${t("spoke_onboard_stage_short", "Stage")} ${
            onboardingModel.currentStageNumber
          }/5 • ${onboardingModel.completedCount}/${onboardingModel.totalCount}`}
          badgeIcon={
            onboardingModel.onboardingStatus === "live"
              ? t("icon_verified", "verified")
              : t("icon_checklist", "checklist")
          }
          variant={
            onboardingModel.onboardingStatus === "live" || isConnectedNow
              ? "success"
              : "accent"
          }
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <StatBox
              label={t("ui_schema_id", "Schema ID")}
              value={approvedSchemaId}
              icon={t("icon_fingerprint", "fingerprint")}
              iconColorClass="text-[var(--accent)]"
            />
            <StatBox
              label={t("status", "Status")}
              value={
                onboardingModel.onboardingStatus === "live"
                  ? t("launch_stage_live_short", "Live Public Spoke")
                  : onboardingModel.onboardingStatus === "ready_for_live_review"
                    ? t("spoke_onboard_status_golive_review", "Awaiting Go-Live Review")
                    : isConnectedNow
                      ? t("launch_stage_staff_testing_short", "Pre-Launch Testing")
                      : isApprovedForDirectConnect
                        ? t("spoke_app_status_awaiting_connect", "Approved • Direct Connect")
                        : t("spoke_onboard_status_keeper_review", "Under Keeper Review")
              }
              icon={
                onboardingModel.onboardingStatus === "live"
                  ? t("icon_public", "public")
                  : isConnectedNow
                    ? t("icon_science", "science")
                    : t("icon_pending_actions", "pending_actions")
              }
              iconColorClass={
                onboardingModel.onboardingStatus === "live"
                  ? "text-[var(--success)]"
                  : "text-[var(--warning)]"
              }
            />
          </div>
        </SidePanelHeroCard>

        {pApp.approval_note && (
          <div className="p-3.5 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--accent)_25%,transparent)] flex items-start gap-2.5">
            <span className="material-symbols-outlined !text-[18px] text-[var(--accent)] shrink-0 mt-0.5">
              {t("icon_verified_user", "verified_user")}
            </span>
            <div className="flex flex-col gap-0.5 min-w-0">
              <span className="text-[10px] font-black uppercase tracking-widest text-[var(--accent)]">
                {t("spoke_app_keeper_note_hdr", "Keepers Core Approval Note")}
              </span>
              <span className="text-xs font-medium text-[var(--text)] leading-relaxed">
                {pApp.approval_note}
              </span>
            </div>
          </div>
        )}

        {/* Synchronized 5-Stage Bilateral Onboarding Checklist */}
        <PartnerOnboardingChecklistCard
          ticket={liveTicket}
          viewerRole="applicant"
          onTicketUpdated={(updated) => {
            setLiveTicket(updated);
            onTicketUpdated?.(updated);
            onConnected?.(connectedGame);
          }}
        />

        {/* Stage 2 Pre-Approval Coordinate Re-Validation (if Founder needs to update URL/Anon Key or re-run RLS check) */}
        {!isApprovedForDirectConnect && (
          <UniversalGroup
            title={t(
              "spoke_onboard_preapproval_coords_title",
              "Validated Public Coordinates & Live RLS Status"
            )}
            icon={t("icon_database", "database")}
          >
            <div className="flex flex-col gap-3 w-full">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <UniversalInput
                  label={t("ui_supabase_url", "Supabase Project URL")}
                  type="text"
                  value={supabaseUrl}
                  onChange={setSupabaseUrl}
                  placeholder={t("ui_supabase_url", "https://xyz.supabase.co")}
                />
                <UniversalInput
                  label={t("ui_supabase_key", "Supabase Publishable / Anon Key")}
                  type="text"
                  value={supabaseAnonKey}
                  onChange={setSupabaseAnonKey}
                  placeholder={t("ui_supabase_key", "sb_publishable_... or eyJ...")}
                />
              </div>
              <SpokeApplicationValidationCard
                validation={validationSnapshot}
                isValidating={revalidating}
                validationError={connectError}
                supabaseUrl={supabaseUrl}
                canValidate={Boolean(supabaseUrl.trim() && supabaseAnonKey.trim())}
                onValidate={handleRevalidateCoordinates}
                onCopyBootstrapSql={handleCopyBootstrapSql}
              />
            </div>
          </UniversalGroup>
        )}

        {/* Stage 3: Split-Custody Direct Connect (Unlocked Once Approved) */}
        {isApprovedForDirectConnect && (
          <UniversalGroup
            title={t(
              "spoke_direct_step2_title",
              "Stage 3 • Mint & Seal One-Time spk_gw_... Gateway Token"
            )}
            icon={t("icon_sync_lock", "sync_lock")}
          >
            <p className="text-xs font-medium text-[var(--subtext)] leading-relaxed m-0">
              {t(
                "spoke_direct_mint_step_desc",
                "Run SELECT public.mint_spoke_gateway_token(); in your Spoke's Supabase SQL Editor, then paste your one-time spk_gw_... token below to seal it in the Split-Custody Vault."
              )}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full">
              <ActionButton
                variant="glass"
                icon={t("icon_vpn_key", "vpn_key")}
                label={t("spoke_btn_copy_mint_sql", "Copy Mint Token SQL")}
                onClick={handleCopyMintTokenSql}
                className="w-full justify-center"
              />
              {sqlEditorUrl ? (
                <ActionButton
                  variant="glass"
                  icon={t("icon_open_in_new", "open_in_new")}
                  label={t("spoke_health_btn_open_sql_editor", "Open Supabase SQL Editor")}
                  onClick={() => window.open(sqlEditorUrl, "_blank", "noopener,noreferrer")}
                  className="w-full justify-center"
                />
              ) : (
                <ActionButton
                  variant="glass"
                  icon={t("icon_content_copy", "content_copy")}
                  label={t("spoke_btn_copy_bootstrap_sql", "Copy Full schema.sql Bootstrap")}
                  onClick={handleCopyBootstrapSql}
                  className="w-full justify-center"
                />
              )}
            </div>

            <div className="flex flex-col gap-3 w-full pt-1">
              <UniversalInput
                label={t("spoke_quick_bundle_label", "Quick-Paste Uplink Bundle / Credentials")}
                type="text"
                value={quickPasteInput}
                onChange={handleQuickPaste}
                placeholder={t(
                  "spoke_quick_bundle_ph",
                  "Paste a SANCTUARY-UPLINK:// token, JSON bundle, or raw Supabase URL & keys..."
                )}
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <UniversalInput
                  label={`${t("ui_supabase_url", "Supabase Project URL")} *`}
                  type="text"
                  value={supabaseUrl}
                  onChange={setSupabaseUrl}
                  placeholder={t("ui_supabase_url", "https://xyz.supabase.co")}
                />
                <UniversalInput
                  label={`${t("ui_supabase_key", "Supabase Publishable / Anon Key")} *`}
                  type="text"
                  value={supabaseAnonKey}
                  onChange={setSupabaseAnonKey}
                  placeholder={t("ui_supabase_key", "sb_publishable_... or eyJ...")}
                />
              </div>
              <UniversalInput
                label={`${t("spoke_gateway_token_label", "Spoke Gateway Token")} *`}
                type="password"
                value={spokeGatewayToken}
                onChange={setSpokeGatewayToken}
                placeholder={t(
                  "spoke_direct_token_ph",
                  "spk_gw_... (one-time scoped HMAC token from schema.sql or mint_spoke_gateway_token)"
                )}
              />

              {connectError && (
                <div className="p-3.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--danger)_30%,transparent)] flex items-start gap-2.5">
                  <span className="material-symbols-outlined !text-[18px] text-[var(--danger)] shrink-0 mt-0.5">
                    {t("icon_error", "error")}
                  </span>
                  <span className="text-xs font-bold text-[var(--danger)] leading-relaxed">
                    {connectError}
                  </span>
                </div>
              )}

              <ActionButton
                variant="accent"
                icon={connecting ? t("icon_sync", "sync") : t("icon_rocket_launch", "rocket_launch")}
                disabled={
                  connecting ||
                  !approvedGameId ||
                  !supabaseUrl.trim() ||
                  !supabaseAnonKey.trim() ||
                  !spokeGatewayToken.trim()
                }
                onClick={handleDirectConnect}
                className="w-full justify-center !py-3"
              >
                {connecting
                  ? t("spoke_direct_connecting_btn", "Verifying Schema Health & Sealing Token...")
                  : isConnectedNow
                    ? t("spoke_direct_reconnect_btn", "Rotate & Re-Verify Direct Connection")
                    : t("spoke_direct_connect_submit_btn", "Verify Health & Connect Spoke")}
              </ActionButton>
            </div>
          </UniversalGroup>
        )}

        {/* Live Health & Launch into Wayfinder Operations */}
        {(isConnectedNow || healthSnapshot) && approvedGameId && (
          <SpokeDatabaseHealthCard
            gameId={approvedGameId}
            supabaseUrl={supabaseUrl}
            supabaseAnonKey={supabaseAnonKey}
            autoRunOnMount={isConnectedNow && Boolean(supabaseUrl)}
          />
        )}

        {isConnectedNow && (
          <ActionButton
            variant="primary"
            icon={t("icon_open_in_new", "open_in_new")}
            label={t(
              "spoke_direct_enter_wayfinder_btn",
              "Enter Workspace & Open Wayfinder Operations"
            )}
            onClick={handleLaunchIntoWayfinder}
            className="w-full justify-center !py-3.5"
          />
        )}
      </div>
    </SidePanel>
  );
}
