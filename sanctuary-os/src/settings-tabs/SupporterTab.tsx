import { useState, useEffect } from "react";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import { supabase } from "../supabase";
import {
  SidePanel,
  ActionButton,
  CustomDropdown,
  PanelHeaderGroup,
  PanelHeaderButton,
  SidePanelHeroCard,
  SidePanelTitleInput,
  UniversalGroup,
} from "../shared";
import {
  TabContainer,
  SettingsGrid,
  SettingsBannerOverlay,
  SettingsTelemetryBanner,
  SettingsPickerCard,
} from "./shared";
import { UniversalCard } from "../components/universal/UniversalCard";
import {
  getSupporterState,
  stackGlobalDevBuildDonation,
  setDevBuildChannelPreference,
  syncLocalMasonSupporterBridge,
  removeLocalMasonSupporterBridge,
  clearExpiredLocalMasonSupporters,
  getKeepersPipelineConfig,
  loadPartnerCommunitiesList,
  syncUpdateChannelNotification,
  presentSupporterCelebrationModal,
  extractCheckoutReceiptNonce,
  DEFAULT_KEEPERS_PIPELINE_CONFIG,
  KeepersPipelineConfig,
  LocalSupporterStatePayload,
  LocalMasonSupporter,
  hasDevBuildAccessClearance,
  getMonthlyServerGoalStatus,
  getSpokeServerGoalStatus,
  isFoundryPatron,
} from "../utils/supporterManager";
import { CommunitySupportSidePanel } from "../side-panels/CommunitySupportSidePanel";
import { isDesktop } from "../utils/envUtils";
import { useModalStore } from "../store/modalStore";
import packageJson from "../../package.json";

export default function SupporterTab() {
  const { t } = useLexicon();
  const session = useStore((state) => state.session);
  const vaultPath = useStore((state) => state.vaultPath);
  const workspaces = useStore((state) => state.workspaces);
  const setIsUpdatePanelOpen = useModalStore((s) => s.setIsUpdatePanelOpen);

  const [supporterState, setSupporterState] =
    useState<LocalSupporterStatePayload>({
      follows: [],
      supporters: [],
      dev_build: {
        user_id: session?.user?.id || "local_citizen",
        dev_build_until: 0,
        donation_credit_cents: 0,
        total_months_unlocked: 0,
        channel_enabled: false,
        updated_at: 0,
      },
    });
  const [keepersConfig, setKeepersConfig] = useState<KeepersPipelineConfig>(
    DEFAULT_KEEPERS_PIPELINE_CONFIG,
  );
  const [partners, setPartners] = useState<any[]>([]);
  const [knownMasons, setKnownMasons] = useState<any[]>([]);
  const [checkingDevStream, setCheckingDevStream] = useState(false);

  // Link Mason Supporter Bridge SidePanel state
  const [isBridgeOpen, setIsBridgeOpen] = useState(false);
  const [hasBridgeMounted, setHasBridgeMounted] = useState(false);
  const [bridgeMasonId, setBridgeMasonId] = useState<string>("");
  const [bridgeMasonName, setBridgeMasonName] = useState<string>("");
  const [bridgeProvider, setBridgeProvider] = useState<string>("patreon");
  const [bridgeToken, setBridgeToken] = useState<string>("");
  const [bridgeCampaignId, setBridgeCampaignId] = useState<string>("");
  const [bridgeTierName, setBridgeTierName] = useState<string>("");
  const [isLinkingBridge, setIsLinkingBridge] = useState(false);

  // Web Checkout Receipt Verification SidePanel state (!isDesktop())
  const [isWebVerifyOpen, setIsWebVerifyOpen] = useState(false);
  const [hasWebVerifyMounted, setHasWebVerifyMounted] = useState(false);
  const [webReceiptInput, setWebReceiptInput] = useState("");
  const [webAmountUsd, setWebAmountUsd] = useState<number>(5);
  const [isVerifyingWebReceipt, setIsVerifyingWebReceipt] = useState(false);
  const [selectedSupportPanelId, setSelectedSupportPanelId] = useState<
    string | null
  >(null);
  const [hasSupportPanelMounted, setHasSupportPanelMounted] = useState(false);

  const refreshData = async () => {
    try {
      const [state, pipelineCfg, partnerList] = await Promise.all([
        getSupporterState(vaultPath, session?.user?.id),
        getKeepersPipelineConfig(),
        loadPartnerCommunitiesList(workspaces),
      ]);
      setSupporterState(state);
      setKeepersConfig(pipelineCfg);
      setPartners(partnerList);

      try {
        const { data: masonsData } = await supabase
          .from("masons")
          .select(
            "id, name, patreon_url, donation_url, payment_processor, patreon_campaign_id",
          )
          .order("name", { ascending: true })
          .limit(100);
        if (Array.isArray(masonsData)) {
          setKnownMasons(masonsData);
        }
      } catch {
        // ignore if offline
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    refreshData();
    const onSupporterUpdated = () => {
      refreshData();
    };
    window.addEventListener("sanctuary-supporter-updated", onSupporterUpdated);
    return () => {
      window.removeEventListener(
        "sanctuary-supporter-updated",
        onSupporterUpdated,
      );
    };
  }, [vaultPath, session?.user?.id]);

  // Only display Partner Communities that have configured a donation_url
  const configuredPartners = partners.filter((p) =>
    Boolean(p.donation_url && String(p.donation_url).trim().length > 0),
  );

  const nowSecs = Math.floor(Date.now() / 1000);
  const devBuildUntil = supporterState.dev_build.dev_build_until || 0;
  const isDevBuildUnlocked =
    devBuildUntil > nowSecs || hasDevBuildAccessClearance(devBuildUntil);
  const remainingSeconds = Math.max(0, devBuildUntil - nowSecs);
  const remainingDays = Math.ceil(remainingSeconds / 86400);
  const creditCents = supporterState.dev_build.donation_credit_cents || 0;
  const creditDollars = (creditCents / 100).toFixed(2);
  const rolloverPercent = Math.min(
    100,
    Math.round(((creditCents % 500) / 500) * 100),
  );
  const serverGoal = getMonthlyServerGoalStatus(keepersConfig);
  const isPatron = isFoundryPatron(supporterState);
  const expiryDateFormatted =
    devBuildUntil > nowSecs
      ? new Date(devBuildUntil * 1000).toLocaleDateString(undefined, {
          month: "short",
          day: "numeric",
          year: "numeric",
        })
      : t("active", "Active");

  // Split Mason Supporter Passes into Active vs. Expired
  const activeMasonSubs = supporterState.supporters.filter(
    (s) => !s.expires_at || s.expires_at > nowSecs,
  );
  const expiredMasonSubs = supporterState.supporters.filter(
    (s) => Boolean(s.expires_at && s.expires_at <= nowSecs),
  );

  const handleToggleDevChannel = async (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (!isDevBuildUnlocked) {
      useStore
        .getState()
        .pushStatus(
          t(
            "supporter_web_stream_locked_toast",
            "Unlock Global Dev Builds ($5 = +30 days) or sign in with Staff clearance to switch to the Beta / Dev Build Stream.",
          ),
          "warning",
        );
      return;
    }
    const nextEnabled = !supporterState.dev_build.channel_enabled;
    const updated = await setDevBuildChannelPreference(
      nextEnabled,
      session?.user?.id,
    );
    setSupporterState((prev) => ({
      ...prev,
      dev_build: updated,
    }));
    if (isDesktop()) {
      await syncUpdateChannelNotification({
        currentVersion: packageJson.version,
        switchedToChannel: updated.channel_enabled ? "dev" : "stable",
        forceGitHubRefresh: true,
      });
    }
    useStore
      .getState()
      .pushStatus(
        !isDesktop()
          ? updated.channel_enabled
            ? t(
                "supporter_web_stream_switched_beta",
                "Website & Mobile PWA switched to the Beta / Dev Build Stream!",
              )
            : t(
                "supporter_web_stream_switched_public",
                "Website & Mobile PWA switched to the Public Build Stream.",
              )
          : updated.channel_enabled
            ? t(
                "supporter_channel_switched_to_dev_toast",
                "Switched to Dev Build channel — latest Dev Build is ready to install.",
              )
            : t(
                "supporter_channel_switched_to_stable_toast",
                "Switched to Stable channel — latest Stable version is ready to install.",
              ),
        "success",
      );
  };

  const handleSyncAndCheckStream = async (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (checkingDevStream) return;
    setCheckingDevStream(true);
    try {
      await refreshData();
      if (!isDesktop()) {
        useStore
          .getState()
          .pushStatus(
            supporterState.dev_build.channel_enabled
              ? t(
                  "supporter_web_stream_switched_beta",
                  "Website & Mobile PWA switched to the Beta / Dev Build Stream!",
                )
              : t(
                  "supporter_dev_stream_up_to_date",
                  "You are running the latest build on your active channel.",
                ),
            "info",
          );
        return;
      }
      const res = await syncUpdateChannelNotification({
        currentVersion: packageJson.version,
        forceGitHubRefresh: true,
      });
      if (res && res.updateAvailable) {
        setIsUpdatePanelOpen(true);
      } else {
        useStore
          .getState()
          .pushStatus(
            t(
              "supporter_dev_stream_up_to_date",
              "You are running the latest build on your active channel.",
            ),
            "info",
          );
      }
    } finally {
      setCheckingDevStream(false);
    }
  };

  const handleVerifyWebReceipt = async () => {
    if (isVerifyingWebReceipt) return;
    if (!session?.user?.id) {
      useStore
        .getState()
        .pushStatus(
          t(
            "supporter_auth_required_for_dev_builds",
            "Please sign in to your Sanctuary OS account first so your donation automatically stacks +30 days of Global Dev Builds per $5.",
          ),
          "warning",
        );
      return;
    }
    const nonce = extractCheckoutReceiptNonce(webReceiptInput) || "webhook_sync";
    setIsVerifyingWebReceipt(true);
    try {
      const res = await stackGlobalDevBuildDonation({
        amountUsd: Math.max(1, Number(webAmountUsd || 5)),
        txNonce: nonce,
      });
      setSupporterState((prev) => ({
        ...prev,
        dev_build: res.devBuild,
      }));
      setWebReceiptInput("");
      setIsWebVerifyOpen(false);
      presentSupporterCelebrationModal({
        devBuildUntil: res.devBuild.dev_build_until,
        monthsAdded: Math.max(1, res.monthsAdded || 1),
        t,
      });
      useStore
        .getState()
        .pushStatus(
          t(
            "supporter_status_stacked",
            "Global Dev Build access updated! +30 days per $5 stacked to your account.",
          ),
          "success",
        );
    } catch (err: any) {
      useStore
        .getState()
        .pushStatus(err?.message || String(err), "error");
    } finally {
      setIsVerifyingWebReceipt(false);
    }
  };

  const handleOpenLinkDrawerForMason = (pass?: LocalMasonSupporter) => {
    if (pass) {
      setBridgeMasonId(pass.mason_id || "");
      setBridgeMasonName(pass.mason_name || pass.mason_id || "");
      setBridgeProvider((pass.provider || "patreon").toLowerCase());
      setBridgeCampaignId(pass.patreon_campaign_id || "");
      setBridgeTierName(pass.tier_name || "");
      setBridgeToken("");
    } else {
      setBridgeMasonId("");
      setBridgeMasonName("");
      setBridgeProvider("patreon");
      setBridgeCampaignId("");
      setBridgeTierName("");
      setBridgeToken("");
    }
    setIsBridgeOpen(true);
  };

  const handleLinkMasonBridge = async () => {
    if (isLinkingBridge) return;
    setIsLinkingBridge(true);
    try {
      const matchedMason = knownMasons.find(
        (m) => m.id === bridgeMasonId || m.name === bridgeMasonName,
      );
      const record = await syncLocalMasonSupporterBridge({
        masonId: matchedMason?.id || bridgeMasonId || bridgeMasonName,
        masonName: matchedMason?.name || bridgeMasonName || bridgeMasonId,
        provider: bridgeProvider,
        tokenOrKey: bridgeToken,
        patreonCampaignId:
          bridgeCampaignId || matchedMason?.patreon_campaign_id || "",
        tierName: bridgeTierName,
      });
      setSupporterState((prev) => ({
        ...prev,
        supporters: [
          record,
          ...prev.supporters.filter((s) => s.mason_id !== record.mason_id),
        ],
      }));
      useStore
        .getState()
        .pushStatus(
          t(
            "supporter_status_bridge_linked",
            "{Mason} Supporter Pass verified and saved to your local SQLite {Vault}!",
          ),
          "success",
        );
      setBridgeToken("");
      setBridgeTierName("");
      setIsBridgeOpen(false);
    } catch (err: any) {
      useStore
        .getState()
        .pushStatus(err?.message || String(err), "error");
    } finally {
      setIsLinkingBridge(false);
    }
  };

  const handleRemoveMasonBridge = async (
    masonId: string,
    e?: React.MouseEvent,
  ) => {
    if (e) e.stopPropagation();
    await removeLocalMasonSupporterBridge(masonId);
    setSupporterState((prev) => ({
      ...prev,
      supporters: prev.supporters.filter((s) => s.mason_id !== masonId),
    }));
    useStore
      .getState()
      .pushStatus(
        t(
          "supporter_status_bridge_removed",
          "Local {Mason} Supporter Pass removed from {Vault}.",
        ),
        "info",
      );
  };

  const handleClearAllExpiredMasonSubs = async (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (expiredMasonSubs.length === 0) return;
    const expiredIds = expiredMasonSubs.map((s) => s.mason_id);
    const remaining = await clearExpiredLocalMasonSupporters(expiredIds);
    setSupporterState((prev) => ({
      ...prev,
      supporters: remaining,
    }));
    useStore
      .getState()
      .pushStatus(
        t(
          "supporter_toast_expired_cleared",
          "Cleared expired {Mason} supporter passes from your local {Vault}.",
        ),
        "info",
      );
  };

  const providerCards = [
    {
      id: "patreon",
      label: t("supporter_provider_patreon", "Patreon (Direct Local API Bridge)"),
      icon: t("icon_volunteer_activism", "volunteer_activism"),
    },
    {
      id: "kofi",
      label: t("supporter_provider_kofi", "Ko-fi Supporter Pass"),
      icon: t("icon_local_cafe", "local_cafe"),
    },
    {
      id: "stripe",
      label: t("supporter_provider_stripe", "Stripe Receipt / Subscription"),
      icon: t("icon_receipt_long", "receipt_long"),
    },
    {
      id: "fourthwall",
      label: t("supporter_provider_fourthwall", "Fourthwall Supporter"),
      icon: t("icon_storefront", "storefront"),
    },
    {
      id: "custom",
      label: t("supporter_provider_custom", "Direct Creator Key"),
      icon: t("icon_key", "key"),
    },
  ];

  return (
    <>
      <div className="flex flex-col gap-12 w-full pb-32">
        {/* SECTION 1: GLOBAL DEV BUILDS */}
        <TabContainer
          title={t("supporter_dev_builds_title", "Global Dev Builds")}
          icon={t("icon_bolt", "bolt")}
          actions={
            <PanelHeaderGroup>
              <PanelHeaderButton
                icon={
                  checkingDevStream
                    ? t("icon_sync", "sync")
                    : t("icon_refresh", "refresh")
                }
                tooltip={t(
                  "supporter_sync_and_check_btn",
                  "Sync Status & Check Updates",
                )}
                disabled={checkingDevStream}
                onClick={(e: any) => void handleSyncAndCheckStream(e)}
              />
            </PanelHeaderGroup>
          }
        >
          <SettingsGrid>
            {/* CARD 1: SUPPORTER PERKS (DEV BUILD STREAM TOGGLE & COUNTDOWN TIMER) */}
            <UniversalCard
              title={t(
                "supporter_counter_card_title",
                "Supporter Perks",
              )}
              subtitle={
                isDevBuildUnlocked
                  ? `${
                      supporterState.dev_build.channel_enabled
                        ? t("supporter_dev_toggle_on_lbl", "Dev Build Stream: ON")
                        : t("supporter_dev_toggle_off_lbl", "Dev Build Stream: OFF")
                    } • ${t("supporter_expires_prefix", "Expires")} ${expiryDateFormatted}`
                  : `${t("supporter_dev_toggle_off_lbl", "Dev Build Stream: OFF")} • ${t(
                      "supporter_no_active_time",
                      "No Active Time",
                    )}`
              }
              icon={
                isDevBuildUnlocked
                  ? t("icon_verified", "verified")
                  : t("icon_schedule", "schedule")
              }
              statusColor={isDevBuildUnlocked ? "emerald" : undefined}
              bannerTopLabel={
                isDevBuildUnlocked
                  ? `${remainingDays} ${t("supporter_days_remaining_suffix", "Days Remaining")}`
                  : t("supporter_no_active_time", "No Active Time")
              }
              bannerTopRightLabel={
                isDevBuildUnlocked
                  ? supporterState.dev_build.channel_enabled
                    ? t("active", "Active")
                    : t("disabled", "Disabled")
                  : t("status_locked", "Locked")
              }
              bannerBottomLabel={
                isDevBuildUnlocked
                  ? `${t("supporter_expires_prefix", "Expires")} ${expiryDateFormatted} • ${
                      supporterState.dev_build.channel_enabled
                        ? t("supporter_active_channel_label", "Active Stream")
                        : t("supporter_dev_builds_locked", "Standard Stable Channel")
                    }`
                  : `$${creditDollars} / $5.00 • ${t(
                      "supporter_stable_fallback_label",
                      "$5 = +30 Days Access",
                    )}`
              }
              onClick={handleToggleDevChannel}
              imageOverlay={
                <SettingsBannerOverlay
                  tone={isPatron ? "success" : "accent"}
                  statusIcon={t("icon_workspace_premium", "workspace_premium")}
                  statusLabel={
                    isPatron
                      ? t("supporter_patron_badge_label", "Foundry Supporter")
                      : t("supporter_patron_locked_chip", "Unlocks Supporter Badge")
                  }
                  toggleChecked={
                    isDevBuildUnlocked && supporterState.dev_build.channel_enabled
                  }
                  toggleDisabled={!isDevBuildUnlocked}
                />
              }
            >
              <div className="grid grid-cols-3 gap-2 w-full mt-1">
                <div className="px-2 py-2 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col items-center justify-center text-center">
                  <span
                    className={`text-sm font-black tabular-nums leading-tight ${
                      isDevBuildUnlocked
                        ? "text-[var(--success)]"
                        : "text-[var(--text)]"
                    }`}
                  >
                    {remainingDays}
                  </span>
                  <span className="text-[9px] font-bold uppercase tracking-wider text-[var(--subtext)] opacity-80">
                    {t("supporter_counter_days_lbl", "Days Left")}
                  </span>
                </div>

                <div className="px-2 py-2 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col items-center justify-center text-center">
                  <span className="text-sm font-black tabular-nums leading-tight text-[var(--accent)]">
                    {supporterState.dev_build.total_months_unlocked || 0}
                  </span>
                  <span className="text-[9px] font-bold uppercase tracking-wider text-[var(--subtext)] opacity-80">
                    {t("supporter_counter_months_lbl", "Months")}
                  </span>
                </div>

                <div className="px-2 py-2 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col items-center justify-center text-center relative overflow-hidden">
                  <span className="text-sm font-black tabular-nums leading-tight text-[var(--text)]">
                    ${creditDollars}
                  </span>
                  <span className="text-[9px] font-bold uppercase tracking-wider text-[var(--subtext)] opacity-80">
                    {t("supporter_counter_rollover_lbl", "Rollover")}
                  </span>
                  <div className="absolute bottom-0 inset-x-0 h-1 bg-[color-mix(in_srgb,var(--text)_10%,transparent)] overflow-hidden">
                    <div
                      className="h-full transition-all duration-300"
                      style={{
                        width: `${rolloverPercent}%`,
                        background:
                          "linear-gradient(180deg, rgba(255,255,255,0.45) 0%, color-mix(in srgb, var(--accent) 80%, transparent) 100%)",
                        boxShadow:
                          "0 0 8px color-mix(in srgb, var(--accent) 55%, transparent)",
                      }}
                    />
                  </div>
                </div>
              </div>
            </UniversalCard>

            {/* CARD 2: SYNC STATUS & CHECK UPDATES */}
            <UniversalCard
              title={t(
                "supporter_sync_and_check_btn",
                "Sync Status & Check Updates",
              )}
              subtitle={t(
                "supporter_dev_perk_alert_desc",
                "Every $5 donated to Sanctuary Foundry or any Partner Community stacks +30 days of Global Dev Build access across Desktop, Web, and Mobile PWA. Partial credit rolls over and never expires.",
              )}
              onClick={(e: any) => void handleSyncAndCheckStream(e)}
              customIcon={
                <SettingsTelemetryBanner
                  icon={
                    checkingDevStream
                      ? t("icon_sync", "sync")
                      : t("icon_system_update_alt", "system_update_alt")
                  }
                  tone="accent"
                  tileValue={`v${packageJson.version}`}
                  rows={[
                    {
                      label: t("version", "Current Build"),
                      value: `v${packageJson.version}`,
                      mono: true,
                      tone: "accent",
                    },
                    {
                      label: t("supporter_counter_card_title", "Supporter Perks"),
                      value: t("supporter_rate_badge", "$5 = +30 Days"),
                    },
                  ]}
                />
              }
              imageOverlay={
                <SettingsBannerOverlay
                  tone="accent"
                  statusIcon={t("icon_bolt", "bolt")}
                  statusLabel={t("supporter_rate_badge", "$5 = +30 Days")}
                  actionIcon={
                    checkingDevStream
                      ? t("icon_sync", "sync")
                      : t("icon_refresh", "refresh")
                  }
                  actionTooltip={t(
                    "supporter_sync_and_check_btn",
                    "Sync Status & Check Updates",
                  )}
                  onActionClick={(e: any) => void handleSyncAndCheckStream(e)}
                />
              }
            />
          </SettingsGrid>
        </TabContainer>

        {/* SECTION 2: PARTNER COMMUNITIES (FOUNDRY + PARTNERS) */}
        <TabContainer
          title={t("supporter_partners_title", "Partner Communities")}
          icon={t("icon_public", "public")}
          actions={
            !isDesktop() ? (
              <PanelHeaderGroup>
                <PanelHeaderButton
                  icon={t("icon_verified", "verified")}
                  tooltip={t(
                    "supporter_web_verify_btn",
                    "Verify Completed Donation (+30 Days / $5)",
                  )}
                  onClick={() => {
                    setHasWebVerifyMounted(true);
                    setIsWebVerifyOpen(true);
                  }}
                />
              </PanelHeaderGroup>
            ) : undefined
          }
        >
          <SettingsGrid>
            {/* SANCTUARY FOUNDRY */}
            <UniversalCard
              title={t("supporter_keepers_title", "Sanctuary Foundry")}
              subtitle={t(
                "supporter_keepers_card_subtitle",
                "Core OS & Global Dev Builds",
              )}
              description={t(
                "supporter_keepers_desc",
                "Directly support Sanctuary Foundry building Sanctuary OS. Every $5 donation adds +30 days of Global Dev Build access to your account.",
              )}
              icon={t("icon_rocket_launch", "rocket_launch")}
              bannerTopLabel={t(
                "landing_banner_support_os_bottom",
                "100% Core OS Development",
              )}
              bannerTopRightLabel={
                serverGoal.enabled
                  ? `${serverGoal.coveredFormatted} / ${serverGoal.goalFormatted}`
                  : undefined
              }
              bannerBottomLabel={t(
                "supporter_server_goal_title",
                "Monthly Hub & Code-Signing Goal",
              )}
              onClick={() => {
                setHasSupportPanelMounted(true);
                setSelectedSupportPanelId("keepers_core");
              }}
              imageOverlay={
                <SettingsBannerOverlay
                  tone="accent"
                  statusIcon={t("icon_payments", "payments")}
                  statusLabel={keepersConfig.keepers_payment_processor || "Stripe"}
                  actionIcon={t("icon_open_in_new", "open_in_new")}
                  actionTooltip={t("supporter_keepers_btn", "Support Sanctuary Foundry")}
                  onActionClick={() => {
                    setHasSupportPanelMounted(true);
                    setSelectedSupportPanelId("keepers_core");
                  }}
                />
              }
            >
              {serverGoal.enabled && (
                <div className="px-3 py-2.5 mt-1 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-2 text-[10px] font-black uppercase tracking-wider">
                    <span className="text-[var(--text)] tabular-nums">
                      {`${serverGoal.coveredFormatted} / ${serverGoal.goalFormatted} ${t("supporter_server_goal_covered_lbl", "Covered This Month")}`}
                    </span>
                    <span className="text-[var(--accent)] tabular-nums">
                      {`${serverGoal.percent}%`}
                    </span>
                  </div>
                  <div className="w-full h-3 rounded-full glass-surface border border-[color-mix(in_srgb,var(--text)_16%,transparent)] p-0.5 shadow-[inset_0_2px_6px_rgba(0,0,0,0.45)] overflow-hidden relative">
                    <div
                      className="h-full rounded-full transition-all duration-500 relative overflow-hidden"
                      style={{
                        width: `${Math.max(4, serverGoal.percent)}%`,
                        background:
                          "linear-gradient(180deg, rgba(255,255,255,0.45) 0%, color-mix(in srgb, var(--accent) 78%, transparent) 45%, color-mix(in srgb, var(--accent) 95%, black) 100%)",
                        boxShadow:
                          "0 0 12px color-mix(in srgb, var(--accent) 55%, transparent), inset 0 1px 0 rgba(255,255,255,0.65)",
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[9px] font-mono font-bold text-[var(--subtext)] opacity-80">
                      {`$5 = +${serverGoal.fiveDollarStepPercent}% & +30d`}
                    </span>
                    <span className="text-[9px] font-black uppercase tracking-wider text-[var(--accent)] flex items-center gap-1">
                      <span className="material-symbols-outlined !text-[12px]">
                        {t("icon_receipt_long", "receipt_long")}
                      </span>
                      {t("report_tab_cost_breakdown", "Cost & Spending Report")}
                    </span>
                  </div>
                </div>
              )}
            </UniversalCard>

            {/* CONFIGURED PARTNER COMMUNITIES */}
            {configuredPartners.map((partner) => {
              const spokeGoal = getSpokeServerGoalStatus(partner);
              return (
                <UniversalCard
                  key={partner.id}
                  title={partner.name}
                  subtitle={t(
                    "supporter_claim_partner_label",
                    "Partner Community",
                  )}
                  description={t(
                    "supporter_partners_subtitle",
                    "Donate to any Partner Community below to support their work and stack Global Dev Build time.",
                  )}
                  icon={
                    partner.icon || t("icon_sports_esports", "sports_esports")
                  }
                  bannerTopLabel={t(
                    "landing_banner_support_partner_top",
                    "100% Direct To Community",
                  )}
                  bannerTopRightLabel={
                    spokeGoal.enabled
                      ? `${spokeGoal.coveredFormatted} / ${spokeGoal.goalFormatted}`
                      : undefined
                  }
                  bannerBottomLabel={
                    spokeGoal.enabled
                      ? t(
                          "supporter_spoke_server_goal_title",
                          "Monthly Community Server Goal",
                        )
                      : t(
                          "landing_banner_support_partner_bottom",
                          "Server & {Mason} Support",
                        )
                  }
                  onClick={() => {
                    setHasSupportPanelMounted(true);
                    setSelectedSupportPanelId(String(partner.id));
                  }}
                  imageOverlay={
                    <SettingsBannerOverlay
                      tone="accent"
                      statusIcon={t("icon_payments", "payments")}
                      statusLabel={partner.payment_processor}
                      actionIcon={t("icon_open_in_new", "open_in_new")}
                      actionTooltip={t("supporter_btn_donate_partner", "Donate to Partner")}
                      onActionClick={() => {
                        setHasSupportPanelMounted(true);
                        setSelectedSupportPanelId(String(partner.id));
                      }}
                    />
                  }
                >
                  {spokeGoal.enabled && (
                    <div className="px-3 py-2.5 mt-1 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col gap-1.5">
                      <div className="flex items-center justify-between gap-2 text-[10px] font-black uppercase tracking-wider">
                        <span className="text-[var(--text)] tabular-nums">
                          {`${spokeGoal.coveredFormatted} / ${spokeGoal.goalFormatted} ${t("supporter_server_goal_covered_lbl", "Covered This Month")}`}
                        </span>
                        <span className="text-[var(--accent)] tabular-nums">
                          {`${spokeGoal.percent}%`}
                        </span>
                      </div>
                      <div className="w-full h-3 rounded-full glass-surface border border-[color-mix(in_srgb,var(--text)_16%,transparent)] p-0.5 shadow-[inset_0_2px_6px_rgba(0,0,0,0.45)] overflow-hidden relative">
                        <div
                          className="h-full rounded-full transition-all duration-500 relative overflow-hidden"
                          style={{
                            width: `${Math.max(4, spokeGoal.percent)}%`,
                            background:
                              "linear-gradient(180deg, rgba(255,255,255,0.45) 0%, color-mix(in srgb, var(--accent) 78%, transparent) 45%, color-mix(in srgb, var(--accent) 95%, black) 100%)",
                            boxShadow:
                              "0 0 12px color-mix(in srgb, var(--accent) 55%, transparent), inset 0 1px 0 rgba(255,255,255,0.65)",
                          }}
                        />
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[9px] font-mono font-bold text-[var(--subtext)] opacity-80">
                          {`$5 = +${spokeGoal.fiveDollarStepPercent}% & +30d`}
                        </span>
                        <span className="text-[9px] font-black uppercase tracking-wider text-[var(--accent)] flex items-center gap-1">
                          <span className="material-symbols-outlined !text-[12px]">
                            {t("icon_receipt_long", "receipt_long")}
                          </span>
                          {t(
                            "report_tab_cost_breakdown",
                            "Cost & Spending Report",
                          )}
                        </span>
                      </div>
                    </div>
                  )}
                </UniversalCard>
              );
            })}
          </SettingsGrid>
        </TabContainer>

        {/* SECTION 3: MASON SUPPORTER PASSES */}
        <TabContainer
          title={t(
            "supporter_masons_vault_title",
            "{Mason} Supporter Passes (Local {Vault})",
          )}
          icon={t("icon_encrypted", "encrypted")}
          actions={
            <PanelHeaderGroup>
              <PanelHeaderButton
                icon={t("icon_add_link", "add_link")}
                tooltip={t(
                  "supporter_btn_add_mason_bridge",
                  "Link {Mason} Supporter Pass",
                )}
                onClick={() => {
                  setHasBridgeMounted(true);
                  handleOpenLinkDrawerForMason();
                }}
              />
            </PanelHeaderGroup>
          }
        >
          <SettingsGrid>
            <UniversalCard
              title={t(
                "supporter_btn_add_mason_bridge",
                "Link {Mason} Supporter Pass",
              )}
              subtitle={t(
                "supporter_mason_alert_desc",
                "Patreon, Ko-fi, Stripe, and Fourthwall passes are verified directly on your PC and saved strictly in your local {Vault}. Unlocks Early Access {Mods} and Priority Support for 30 days.",
              )}
              onClick={() => {
                setHasBridgeMounted(true);
                handleOpenLinkDrawerForMason();
              }}
              customIcon={
                <SettingsTelemetryBanner
                  icon={t("icon_add_link", "add_link")}
                  tone="accent"
                  tileValue={`${activeMasonSubs.length}`}
                  rows={[
                    {
                      label: t("storage", "Storage"),
                      value: t("supporter_local_vault_chip", "Local PC {Vault}"),
                      tone: "success",
                    },
                    {
                      label: t("active", "Active"),
                      value: `${activeMasonSubs.length}`,
                      mono: true,
                    },
                  ]}
                />
              }
              imageOverlay={
                <SettingsBannerOverlay
                  tone="accent"
                  statusIcon={t("icon_encrypted", "encrypted")}
                  statusLabel={`${activeMasonSubs.length} ${t("active", "Active")}`}
                  actionIcon={t("icon_add", "add")}
                  actionTooltip={t(
                    "supporter_btn_add_mason_bridge",
                    "Link {Mason} Supporter Pass",
                  )}
                  onActionClick={() => {
                    setHasBridgeMounted(true);
                    handleOpenLinkDrawerForMason();
                  }}
                />
              }
            />

            {activeMasonSubs.map((pass) => {
              const daysLeft = pass.expires_at
                ? Math.max(1, Math.ceil((pass.expires_at - nowSecs) / 86400))
                : 30;
              return (
                <UniversalCard
                  key={pass.mason_id}
                  title={pass.mason_name || pass.mason_id}
                  subtitle={`${t("supporter_perk_early_access", "Early Access")} • ${t(
                    "supporter_perk_priority_support",
                    "Priority Support",
                  )}`}
                  isActive={true}
                  statusColor="emerald"
                  onClick={() => {
                    setHasBridgeMounted(true);
                    handleOpenLinkDrawerForMason(pass);
                  }}
                  customIcon={
                    <SettingsTelemetryBanner
                      icon={t("icon_workspace_premium", "workspace_premium")}
                      tone="success"
                      tileValue={`${daysLeft}d`}
                      rows={[
                        {
                          label: t("provider", "Provider"),
                          value: pass.provider.toUpperCase(),
                          tone: "success",
                        },
                        {
                          label: t("tier", "Tier"),
                          value: pass.tier_name || t("active", "Active"),
                        },
                      ]}
                    />
                  }
                  imageOverlay={
                    <SettingsBannerOverlay
                      tone="success"
                      statusIcon={t("icon_verified", "verified")}
                      statusLabel={`${daysLeft}d`}
                      actionIcon={t("icon_delete", "delete")}
                      actionTooltip={t("remove", "Remove")}
                      secondaryAction={true}
                      onActionClick={(e) => void handleRemoveMasonBridge(pass.mason_id, e)}
                    />
                  }
                />
              );
            })}
          </SettingsGrid>
        </TabContainer>

        {/* SECTION 4: EXPIRED MASON PASSES (ONLY RENDERED WHEN EXPIRED PASSES EXIST) */}
        {expiredMasonSubs.length > 0 && (
          <TabContainer
            title={t(
              "supporter_masons_expired_list_title",
              "Expired {Mason} Passes",
            )}
            icon={t("icon_history", "history")}
            actions={
              <PanelHeaderGroup>
                <PanelHeaderButton
                  icon={t("icon_delete_sweep", "delete_sweep")}
                  tooltip={t("supporter_btn_clear_expired", "Clear Expired")}
                  onClick={handleClearAllExpiredMasonSubs}
                />
              </PanelHeaderGroup>
            }
          >
            <SettingsGrid>
              {expiredMasonSubs.map((pass) => {
                const expDate = pass.expires_at
                  ? new Date(pass.expires_at * 1000).toLocaleDateString(
                      undefined,
                      {
                        month: "short",
                        day: "numeric",
                      },
                    )
                  : "";
                return (
                  <UniversalCard
                    key={pass.mason_id}
                    title={pass.mason_name || pass.mason_id}
                    subtitle={t("supporter_btn_renew_pass", "Renew")}
                    statusColor="warning"
                    onClick={() => {
                      setHasBridgeMounted(true);
                      handleOpenLinkDrawerForMason(pass);
                    }}
                    customIcon={
                      <SettingsTelemetryBanner
                        icon={t("icon_history", "history")}
                        tone="warning"
                        rows={[
                          {
                            label: t("provider", "Provider"),
                            value: pass.provider.toUpperCase(),
                            tone: "warning",
                          },
                          {
                            label: t("supporter_badge_expired_pass", "Expired"),
                            value: expDate || pass.tier_name || "—",
                          },
                        ]}
                      />
                    }
                    imageOverlay={
                      <SettingsBannerOverlay
                        tone="warning"
                        statusIcon={t("icon_history", "history")}
                        statusLabel={t("supporter_badge_expired_pass", "Expired")}
                        actionIcon={t("icon_close", "close")}
                        actionTooltip={t("clear", "Clear")}
                        secondaryAction={true}
                        onActionClick={(e) => void handleRemoveMasonBridge(pass.mason_id, e)}
                      />
                    }
                  />
                );
              })}
            </SettingsGrid>
          </TabContainer>
        )}
      </div>

      {/* SIDEPANEL: LINK PRIVATE CREATOR SUPPORTER PASS */}
      {(hasBridgeMounted || isBridgeOpen) && (
        <SidePanel
          isOpen={isBridgeOpen}
          onClose={() => setIsBridgeOpen(false)}
          title={t(
            "supporter_bridge_modal_title",
            "Link {Mason} Supporter Bridge",
          )}
          subtitle={t(
            "supporter_link_pass_card_desc",
            "Verify a Patreon or Ko-fi pass locally on your PC (zero cloud tracking) to unlock Priority Support and Early Access.",
          )}
          icon={t("icon_encrypted", "encrypted")}
          iconColorClass="theme-text-accent"
          widthClass="w-[90vw] md:w-[680px]"
        >
          <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
            <UniversalGroup
              title={t("supporter_bridge_creator_label", "{Mason} Name or ID")}
              icon={t("icon_person", "person")}
            >
              <SidePanelTitleInput
                value={bridgeMasonName}
                onChange={(val) => setBridgeMasonName(val)}
                label={t("supporter_bridge_creator_label", "{Mason} Name or ID")}
                icon={t("icon_person", "person")}
                placeholder={t(
                  "supporter_bridge_creator_label",
                  "{Mason} Name or ID",
                )}
              />

              {knownMasons.length > 0 && (
                <div className="flex flex-col gap-2">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] px-1">
                    {t("search_masons", "Search {Masons}...")}
                  </label>
                  <CustomDropdown
                    disableTint={true}
                    value={bridgeMasonId}
                    onChange={(val: any) => {
                      const id = Array.isArray(val) ? val[0] : val;
                      setBridgeMasonId(id);
                      const found = knownMasons.find((m) => m.id === id);
                      if (found) {
                        setBridgeMasonName(found.name);
                        if (found.payment_processor) {
                          setBridgeProvider(
                            found.payment_processor.toLowerCase(),
                          );
                        }
                        if (found.patreon_campaign_id) {
                          setBridgeCampaignId(found.patreon_campaign_id);
                        }
                      }
                    }}
                    options={knownMasons.map((m) => ({
                      id: m.id,
                      label: m.name,
                    }))}
                  />
                </div>
              )}
            </UniversalGroup>

            <UniversalGroup
              title={t(
                "supporter_bridge_provider_label",
                "Payment Processor / Platform",
              )}
              icon={t("icon_payments", "payments")}
              count={providerCards.length}
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
                {providerCards.map((prov) => {
                  const isSelected = bridgeProvider === prov.id;
                  return (
                    <SettingsPickerCard
                      key={prov.id}
                      title={prov.label}
                      icon={prov.icon}
                      isSelected={isSelected}
                      chipLabel={prov.id.toUpperCase()}
                      rows={[
                        {
                          label: t("provider", "Provider"),
                          value: prov.id.toUpperCase(),
                          tone: isSelected ? "accent" : "neutral",
                        },
                        {
                          label: t("storage", "Storage"),
                          value: t("supporter_local_vault_chip", "Local PC {Vault}"),
                        },
                      ]}
                      onClick={() => setBridgeProvider(prov.id)}
                    />
                  );
                })}
              </div>
            </UniversalGroup>

            <UniversalGroup
              title={t(
                "supporter_bridge_token_label",
                "Patreon Access Token or Creator Supporter Key",
              )}
              icon={t("icon_encrypted", "encrypted")}
            >
              <div className="flex flex-col gap-3">
                <input
                  type="password"
                  value={bridgeToken}
                  onChange={(e) => setBridgeToken(e.target.value)}
                  placeholder={t(
                    "supporter_bridge_token_ph",
                    "Paste token or supporter pass key (stored in local SQLite only)...",
                  )}
                  className="w-full glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] rounded-xl px-3.5 py-2.5 text-xs font-mono no-text-case text-[var(--text)] focus:outline-none focus:border-[var(--accent)] transition-all shadow-inner"
                />

                <input
                  type="text"
                  value={bridgeTierName}
                  onChange={(e) => setBridgeTierName(e.target.value)}
                  placeholder={t(
                    "supporter_bridge_tier_label",
                    "Supporter Tier Label (Optional)",
                  )}
                  className="w-full glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] rounded-xl px-3.5 py-2.5 text-xs font-bold text-[var(--text)] focus:outline-none focus:border-[var(--accent)] transition-all shadow-inner"
                />

                <div className="flex items-center justify-end pt-1">
                  <ActionButton
                    variant="primary"
                    icon={
                      isLinkingBridge
                        ? t("icon_sync", "sync")
                        : t("icon_check", "check")
                    }
                    label={t(
                      "supporter_bridge_btn_verify",
                      "Verify & Save to Local {Vault}",
                    )}
                    disabled={
                      isLinkingBridge ||
                      (!bridgeMasonName.trim() && !bridgeMasonId.trim()) ||
                      !bridgeToken.trim()
                    }
                    onClick={handleLinkMasonBridge}
                    className="w-full sm:w-auto"
                  />
                </div>
              </div>
            </UniversalGroup>
          </div>
        </SidePanel>
      )}

      {(hasWebVerifyMounted || isWebVerifyOpen) && (
        <SidePanel
          isOpen={isWebVerifyOpen}
          onClose={() => setIsWebVerifyOpen(false)}
          title={t(
            "supporter_web_verify_btn",
            "Verify Completed Donation (+30 Days / $5)",
          )}
          subtitle={t(
            "landing_support_card_badge",
            "0% Platform Fee • +30 Days Dev Builds Per $5",
          )}
          icon={t("icon_verified", "verified")}
          headerActions={
            <PanelHeaderGroup>
              <PanelHeaderButton
                icon={
                  isVerifyingWebReceipt
                    ? t("icon_sync", "sync")
                    : t("icon_check", "check")
                }
                tooltip={t(
                  "supporter_web_claim_btn",
                  "Verify & Unlock Dev Builds",
                )}
                variant="success"
                disabled={isVerifyingWebReceipt}
                onClick={handleVerifyWebReceipt}
              />
            </PanelHeaderGroup>
          }
        >
          <div className="flex flex-col gap-5">
            <SidePanelHeroCard
              icon={t("icon_volunteer_activism", "volunteer_activism")}
              overline={
                isDevBuildUnlocked
                  ? `${remainingDays} ${t("supporter_days_remaining_suffix", "Days Remaining")}`
                  : t("supporter_rate_badge", "$5 = +30 Days")
              }
              title={t("supporter_keepers_title", "Sanctuary Foundry")}
              description={t(
                "supporter_web_pending_desc",
                "Every $5 contribution adds +30 days of Global Dev Build access. Once completed, your account syncs automatically via webhook or you can verify your Stripe checkout receipt below.",
              )}
              variant={isDevBuildUnlocked ? "success" : "accent"}
            >
              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
                <ActionButton
                  variant="primary"
                  icon={
                    isVerifyingWebReceipt
                      ? t("icon_sync", "sync")
                      : t("icon_check", "check")
                  }
                  label={t("save", "Save")}
                  disabled={isVerifyingWebReceipt}
                  onClick={handleVerifyWebReceipt}
                />
              </div>
            </SidePanelHeroCard>

            <SidePanelTitleInput
              label={t(
                "supporter_web_receipt_label",
                "Stripe Checkout URL or Receipt ID",
              )}
              icon={t("icon_receipt_long", "receipt_long")}
              value={webReceiptInput}
              onChange={setWebReceiptInput}
              placeholder={t(
                "supporter_web_receipt_ph",
                "Paste checkout URL (checkout.stripe.com/c/pay/cs_...) or receipt ID...",
              )}
            />

            <UniversalGroup
              title={t("supporter_web_amount_label", "Contribution Amount (USD)")}
              icon={t("icon_payments", "payments")}
            >
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {[5, 10, 15, 25].map((amt) => {
                  const selected = webAmountUsd === amt;
                  const days = Math.floor(amt / 5) * 30;
                  return (
                    <UniversalCard
                      key={amt}
                      headerStyle="inline"
                      isActive={selected}
                      onClick={() => setWebAmountUsd(amt)}
                      title={
                        <span className={selected ? "text-[var(--accent)]" : ""}>
                          {`$${amt}`}
                        </span>
                      }
                      subtitle={`+${days} ${t("supporter_celebration_days_unit", "Days")}`}
                    />
                  );
                })}
              </div>
            </UniversalGroup>
          </div>
        </SidePanel>
      )}

      {/* COMMUNITY SUPPORT & PERKS SIDEPANEL (LOCKED TO SELECTED HUB OR SPOKE) */}
      {(hasSupportPanelMounted || Boolean(selectedSupportPanelId)) && (
        <CommunitySupportSidePanel
          isOpen={Boolean(selectedSupportPanelId)}
          onClose={() => setSelectedSupportPanelId(null)}
          initialPartnerId={selectedSupportPanelId || undefined}
          singlePartnerOnly={true}
          onSuccess={(latest) => {
            setSupporterState(latest);
          }}
        />
      )}
    </>
  );
}
