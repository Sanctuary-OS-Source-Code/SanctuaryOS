import React, { useState, Suspense } from 'react';
import { useLexicon } from '../LexiconContext';
import { openSanctuaryCodex } from '../side-panels/SanctuaryCodexSidePanel';
import { useStore } from '../store';
import { ViewHeader, HoverTabDrawer, VerticalTabButton, SidebarFooterButton } from '../shared';
import { KeeperCommandScreen } from "../hub-components/command-screens/KeeperCommandScreen";
import { FileVerificationSidePanel } from '../side-panels/ArchitectSidePanels';
import { openSanctuaryScreenshotTour } from '../side-panels/ScreenshotTourSidePanel';

const IdentityMatrix = React.lazy(() =>
  import('../hub-components/IdentityMatrix').then((m) => ({ default: m.IdentityMatrix }))
);
const WayfinderChameleons = React.lazy(() =>
  import('../hub-components/WayfinderChameleons').then((m) => ({ default: m.WayfinderChameleons }))
);
const KeepersActiveGames = React.lazy(() => import('../hub-components/KeepersActiveGames'));
const KeepersSpokeSupportView = React.lazy(() => import('../hub-components/keepers-support/KeepersSpokeSupportView'));
const KeepersPlatformSupportView = React.lazy(() => import('../hub-components/keepers-support/KeepersPlatformSupportView'));
const KeepersComplianceContactView = React.lazy(() => import('../hub-components/keepers-support/KeepersComplianceContactView'));
const KeepersEmailRelayView = React.lazy(() => import('../hub-components/keepers-support/KeepersEmailRelayView'));
const KeepersDispatchEditor = React.lazy(() =>
  import('../hub-components/KeepersDispatchEditor').then((m) => ({ default: m.KeepersDispatchEditor }))
);
const KeepersWebDirectivesEditor = React.lazy(() => import('../hub-components/KeepersWebDirectivesEditor'));
const KeepersHeuristicsOversight = React.lazy(() => import('../hub-components/KeepersHeuristicsOversight'));

export default function KeepersCore() {
  const { t } = useLexicon();
  const activeTab = useStore(state => state.keepersActiveTab);
  const setActiveTab = useStore(state => state.setKeepersActiveTab);
  const [isVerifyPanelOpen, setIsVerifyPanelOpen] = useState(false);

  const isWebLandingTab =
    activeTab === "web_directives" ||
    activeTab === "web_news" ||
    activeTab === "web_legal";

  const breadcrumbMap: Record<string, string> = {
    keepers_comms: t("wf_tab_dispatch", "Dispatch"),
    web_directives: t("keepers_tab_web_landing", "Web Landing"),
    web_news: t("keepers_tab_web_landing", "Web Landing"),
    web_legal: t("keepers_tab_web_landing", "Web Landing"),
    active_games: t("keepers_tab_partner_spokes", "Partner Spokes"),
    partner_apps: t("keepers_tab_partner_apps", "Partner Applications"),
    ide: t("tab_schemas", "Master Schemas"),
    schemas: t("tab_schemas", "Master Schemas"),
    audit_logs: t("audit_logs", "Audit Logs"),
    identities: t("citizen_oversight", "{Citizen} Management"),
    heuristics: t("core_heuristics_tab", "Core Heuristics"),
    spoke_support: t("keepers_tab_spoke_support", "Spoke Support"),
    platform_support: t("keepers_tab_platform_support", "Platform Support"),
    direct_contact: t("keepers_tab_platform_support", "Platform Support"),
    legal_compliance: t("keepers_tab_legal_compliance", "Legal & Compliance"),
    compliance_contact: t("keepers_tab_legal_compliance", "Legal & Compliance"),
    keepers_email: t("keepers_tab_email_relay", "Email Relay"),
    support: t("keepers_tab_platform_support", "Platform Support"),
    support_dmca: t("keepers_tab_legal_compliance", "Legal & Compliance"),
    support_settings: t("keepers_tab_platform_support", "Platform Support"),
    chameleons: t("keepers_tab_core_aesthetics", "Core Aesthetics"),
  };

  const breadcrumbText =
    activeTab === "command_center"
      ? undefined
      : breadcrumbMap[activeTab] ||
        activeTab
          .split('_')
          .map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
          .join(' ');

  return (
    <div className="flex flex-col gap-0 animate-in fade-in slide-in-from-bottom-4 duration-700 w-full pb-48 relative">
      <ViewHeader 
        title={t("keepers_core", "KEEPERS CORE")} 
        subtitle={t("keepers_core_subtitle", "CORE OS OVERSIGHT & INFRASTRUCTURE")} 
        icon={t("icon_admin_panel_settings", "admin_panel_settings")} 
        iconColorClass="text-[var(--accent)]"
        breadcrumb={breadcrumbText}
        onTitleClick={() => setActiveTab("command_center")}
        hubActions={[
          {
            id: "hub_guides_legal",
            icon: t("icon_menu_book", "menu_book"),
            label: t("codex_panel_title", "Guides & Legal"),
            onClick: () => openSanctuaryCodex()
          },
          {
            id: "hub_screenshot_tour",
            icon: t("icon_photo_camera", "photo_camera"),
            label: t("screenshot_tour_title", "Screenshot Tour"),
            onClick: () => openSanctuaryScreenshotTour()
          },
          {
            id: "hub_verify_hash",
            icon: t("icon_verified_user", "verified_user"),
            label: t("wf_hub_verify", "Check Hash"),
            onClick: () => setIsVerifyPanelOpen(true)
          }
        ]}
      />

      <div className="md:hidden">
        <HoverTabDrawer
          title={t("keepers_navigation", "Keepers Navigation")}
          activeTab={isWebLandingTab ? "web_directives" : activeTab}
          setTab={setActiveTab}
          hideMobilePills={true}
          footer={
            <SidebarFooterButton
              icon={t("icon_verified_user", "verified_user")}
              label={t("wf_hub_verify", "Check Hash")}
              variant="glass"
              className="w-full"
              onClick={() => setIsVerifyPanelOpen(true)}
            />
          }
        >
          <VerticalTabButton id="command_center" icon={t("icon_desktop_windows", "desktop_windows")} label={t("wf_tab_command", "Command Center")} activeTab={activeTab} setTab={setActiveTab} />
          <VerticalTabButton id="keepers_comms" icon={t("icon_satellite_alt", "satellite_alt")} label={t("wf_tab_dispatch", "Dispatch")} activeTab={activeTab} setTab={setActiveTab} />
          <VerticalTabButton id="web_directives" icon={t("icon_public", "public")} label={t("keepers_tab_web_landing", "Web Landing")} activeTab={isWebLandingTab ? "web_directives" : activeTab} setTab={setActiveTab} />
          <VerticalTabButton id="active_games" icon={t("icon_dns", "dns")} label={t("keepers_tab_partner_spokes", "Partner Spokes")} activeTab={["active_games", "partner_apps", "ide", "schemas", "audit_logs"].includes(activeTab) ? "active_games" : activeTab} setTab={setActiveTab} />
          <VerticalTabButton id="identities" icon={t("icon_group", "group")} label={t("citizen_oversight", "{Citizen} Management")} activeTab={activeTab} setTab={setActiveTab} />
          <VerticalTabButton id="heuristics" icon={t("icon_shield_lock", "shield_lock")} label={t("core_heuristics_tab", "Core Heuristics")} activeTab={activeTab} setTab={setActiveTab} />
          <VerticalTabButton id="spoke_support" icon={t("icon_hub", "hub")} label={t("keepers_tab_spoke_support", "Spoke Support")} activeTab={activeTab} setTab={setActiveTab} />
          <VerticalTabButton id="platform_support" icon={t("icon_bug_report", "bug_report")} label={t("keepers_tab_platform_support", "Platform Support")} activeTab={["support", "support_settings", "direct_contact"].includes(activeTab) ? "platform_support" : activeTab} setTab={setActiveTab} />
          <VerticalTabButton id="legal_compliance" icon={t("icon_gavel", "gavel")} label={t("keepers_tab_legal_compliance", "Legal & Compliance")} activeTab={["legal_compliance", "compliance_contact", "support_dmca"].includes(activeTab) ? "legal_compliance" : activeTab} setTab={setActiveTab} />
          <VerticalTabButton id="keepers_email" icon={t("icon_mail", "mail")} label={t("keepers_tab_email_relay", "Email Relay")} activeTab={activeTab} setTab={setActiveTab} />
          <VerticalTabButton id="chameleons" icon={t("icon_palette", "palette")} label={t("keepers_tab_core_aesthetics", "Core Aesthetics")} activeTab={activeTab} setTab={setActiveTab} />
        </HoverTabDrawer>
      </div>

      <div className="w-full flex-1 flex flex-col min-h-0">
        {activeTab === "command_center" && (
          <KeeperCommandScreen
            setTab={setActiveTab}
            onOpenVerifyHash={() => setIsVerifyPanelOpen(true)}
          />
        )}
        <Suspense fallback={null}>
          {activeTab === "keepers_comms" && <KeepersDispatchEditor authorId="system" authorProfileId="system" />}
          {isWebLandingTab && (
            <KeepersWebDirectivesEditor
              initialTab={
                activeTab === "web_news"
                  ? "news"
                  : activeTab === "web_legal"
                  ? "legal"
                  : undefined
              }
            />
          )}
          {["active_games", "partner_apps", "ide", "schemas", "audit_logs"].includes(activeTab) && (
            <KeepersActiveGames
              initialTab={
                activeTab === "ide" || activeTab === "schemas"
                  ? "schemas"
                  : activeTab === "audit_logs"
                    ? "audit_logs"
                    : activeTab === "partner_apps"
                      ? "applications"
                      : "overview"
              }
            />
          )}
          {(activeTab === "identities" || activeTab === "keeper_apps") && (
            <IdentityMatrix
              isWayfinder={false}
              isKeepers={true}
              initialFilterRole={
                activeTab === "keeper_apps" ? "keeper_apps" : "overview"
              }
            />
          )}
          {activeTab === "heuristics" && <KeepersHeuristicsOversight />}
          {activeTab === "spoke_support" && <KeepersSpokeSupportView />}
          {(activeTab === "platform_support" || activeTab === "support" || activeTab === "support_settings" || activeTab === "direct_contact") && (
            <KeepersPlatformSupportView
              initialTab={activeTab === "support_settings" ? "settings" : undefined}
            />
          )}
          {(activeTab === "legal_compliance" || activeTab === "compliance_contact" || activeTab === "support_dmca") && (
            <KeepersComplianceContactView />
          )}
          {activeTab === "keepers_email" && <KeepersEmailRelayView />}
          {activeTab === "chameleons" && <WayfinderChameleons isKeepers={true} />}
        </Suspense>
      </div>

      <FileVerificationSidePanel
        isOpen={isVerifyPanelOpen}
        onClose={() => setIsVerifyPanelOpen(false)}
        isOversight={true}
      />
    </div>
  );
}
