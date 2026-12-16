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
  completeFounderSpokeDirectConnect,
  getFullSpokeBootstrapSql,
  resolveSupabaseSqlEditorUrl,
  type SpokeHealthSnapshot,
} from "../utils/spokeHealthClient";

const MINT_SPOKE_TOKEN_SQL = "SELECT public.mint_spoke_gateway_token();";

interface PartnerDirectConnectSidePanelProps {
  isOpen: boolean;
  onClose: () => void;
  ticket: any | null;
  onConnected?: (game: any) => void;
}

export function PartnerDirectConnectSidePanel({
  isOpen,
  onClose,
  ticket,
  onConnected,
}: PartnerDirectConnectSidePanelProps) {
  const { t } = useLexicon();
  const pushStatus = useStore((s: any) => s.pushStatus);

  const pApp = ticket?.metadata?.partner_application || {};
  const approvedGameId = String(pApp.approved_game_id || "");
  const approvedGameName = String(
    pApp.approved_game_name ||
      pApp.game_title ||
      String(ticket?.title || "").replace(/^\[Partner Spoke\]\s*/i, "")
  ).trim();
  const approvedSchemaId = String(pApp.approved_schema_id || pApp.proposed_schema_id || "SPOKE");
  const isAlreadyConnected =
    String(pApp.onboarding_status || "").toLowerCase() === "connected";

  const [supabaseUrl, setSupabaseUrl] = useState("");
  const [supabaseAnonKey, setSupabaseAnonKey] = useState("");
  const [spokeGatewayToken, setSpokeGatewayToken] = useState("");
  const [quickPasteInput, setQuickPasteInput] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [connectedGame, setConnectedGame] = useState<any | null>(null);
  const [healthSnapshot, setHealthSnapshot] = useState<SpokeHealthSnapshot | null>(null);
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
        if (parsed.supabase_anon_key) setSupabaseAnonKey(String(parsed.supabase_anon_key).trim());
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

  const handleDirectConnect = async () => {
    if (!approvedGameId || !supabaseUrl.trim() || !supabaseAnonKey.trim() || !spokeGatewayToken.trim()) {
      return;
    }
    setConnecting(true);
    setConnectError(null);
    try {
      const res = await completeFounderSpokeDirectConnect({
        ticketId: ticket?.id ? String(ticket.id) : undefined,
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
              "Your Spoke database has not been initialized with schema.sql yet. Copy and run schema.sql in Step 1, then click Verify & Connect again."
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
      title={t("spoke_direct_connect_panel_title", "Partner Spoke Direct Connect")}
      subtitle={approvedGameName || approvedSchemaId}
      icon={t("icon_hub", "hub")}
      iconColorClass="text-[var(--accent)]"
      widthClass="w-[92vw] md:w-[720px]"
      backdropZ="z-[100040]"
      panelZ="z-[100041]"
      headerActions={
        <PanelHeaderGroup>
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
        </PanelHeaderGroup>
      }
    >
      <div className="flex flex-col gap-4 mt-2 pb-8 relative z-10 w-full">
        <SidePanelHeroCard
          icon={isConnectedNow ? t("icon_verified", "verified") : t("icon_rocket_launch", "rocket_launch")}
          overline={t("spoke_direct_connect_overline", "Approved Partner Spoke Onboarding")}
          title={approvedGameName || t("keepers_tab_partner_spokes", "Partner Spokes")}
          description={t(
            "spoke_direct_connect_hero_desc",
            "Initialize your community's sovereign Supabase database with schema.sql, then connect your Project URL, Publishable/Anon Key, and one-time spk_gw_... Gateway Token directly into the Split-Custody Vault."
          )}
          badge={
            isConnectedNow
              ? t("spoke_app_status_connected", "Connected")
              : t("launch_stage_staff_testing_short", "Pre-Launch Testing")
          }
          badgeIcon={
            isConnectedNow ? t("icon_check_circle", "check_circle") : t("icon_science", "science")
          }
          variant={isConnectedNow ? "success" : "accent"}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <StatBox
              label={t("ui_schema_id", "Schema ID")}
              value={approvedSchemaId}
              icon={t("icon_fingerprint", "fingerprint")}
              iconColorClass="text-[var(--accent)]"
            />
            <StatBox
              label={t("spoke_direct_connect_stage_lbl", "Initial Visibility")}
              value={t("launch_stage_staff_testing_short", "Pre-Launch Testing")}
              icon={t("icon_science", "science")}
              iconColorClass="text-[var(--warning)]"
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

        {/* Step 1: Bootstrap SQL */}
        <UniversalGroup
          title={t("spoke_direct_step1_title", "Step 1 • Initialize Spoke Database (schema.sql)")}
          icon={t("icon_terminal", "terminal")}
        >
          <p className="text-xs font-medium text-[var(--subtext)] leading-relaxed m-0">
            {t(
              "spoke_direct_step1_desc",
              "Open your community's Supabase SQL Editor, paste and run Sanctuary's idempotent schema.sql bootstrap script. It initializes all 63 tables, RLS policies, Data API grants, and outputs your one-time spk_gw_... Gateway Token in the query result."
            )}
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full">
            <ActionButton
              variant="glass"
              icon={t("icon_content_copy", "content_copy")}
              label={t("spoke_btn_copy_bootstrap_sql", "Copy Full schema.sql Bootstrap")}
              onClick={handleCopyBootstrapSql}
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
                icon={t("icon_vpn_key", "vpn_key")}
                label={t("spoke_btn_copy_mint_sql", "Copy Mint Token SQL")}
                onClick={handleCopyMintTokenSql}
                className="w-full justify-center"
              />
            )}
          </div>
        </UniversalGroup>

        {/* Step 2: Direct Connect Coordinates */}
        <UniversalGroup
          title={t("spoke_direct_step2_title", "Step 2 • Connect Coordinates & Seal Gateway Token")}
          icon={t("icon_sync_lock", "sync_lock")}
        >
          <div className="flex flex-col gap-3 w-full">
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
