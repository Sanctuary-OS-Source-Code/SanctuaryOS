import { useState } from 'react';
import { useLexicon } from '../LexiconContext';
import {
  SidePanel,
  PanelHeaderGroup,
  PanelHeaderButton,
  SidePanelHeroCard,
  UniversalGroup,
  VAULT_CHIP_CLASS,
} from '../shared';
import { UniversalCard } from '../components/universal/UniversalCard';
import { LegalDocVersionInfoBlock } from '../components/release-notes/ReleaseMarkdownViewer';

export type PartnerGuideStageId = 'what' | 'setup' | 'connect' | 'maintain';

interface LandingPartnerGuideDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  activeStage: PartnerGuideStageId | null;
  setActiveStage: (stage: PartnerGuideStageId | null) => void;
  stableVersion: string;
  onInspectCovenants: () => void;
  onStartPartnerApplication: () => void;
}

export function LandingPartnerGuideDrawer({
  isOpen,
  onClose,
  activeStage: _activeStage,
  setActiveStage,
  stableVersion,
  onInspectCovenants,
  onStartPartnerApplication,
}: LandingPartnerGuideDrawerProps) {
  const { t } = useLexicon();
  const [selectedStageId, setSelectedStageId] = useState<PartnerGuideStageId | null>(null);

  const stages: Array<{
    id: PartnerGuideStageId;
    overline: string;
    title: string;
    subtitle: string;
    badge: string;
    icon: string;
    badgeIcon: string;
    items: Array<{
      icon: string;
      title: string;
      desc: string;
    }>;
  }> = [
      {
        id: 'what',
        overline: t('landing_partners_stage_1', 'STAGE 01 • ARCHITECTURE'),
        title: t('landing_partners_tab_what', 'What is a Partner'),
        subtitle: t(
          'landing_partners_tab_what_sub',
          '100% Sovereignty & 0% Tax'
        ),
        badge: t('landing_partners_tab_what_sub', '100% Sovereignty & 0% Tax'),
        icon: t('icon_handshake', 'handshake'),
        badgeIcon: t('icon_verified', 'verified'),
        items: [
          {
            icon: t('icon_dns', 'dns'),
            title: t(
              'landing_partners_what_h1',
              '1. Sovereign Game Workspace — Never a Central Silo'
            ),
            desc: t(
              'landing_partners_what_p1',
              "A Sanctuary OS Partner Spoke is an independent, community-governed game workspace (e.g. Skyrim, GTA V, Stardew Valley, Baldur's Gate 3). Unlike legacy modding portals, your community owns its own Supabase PostgreSQL database, Master Schema, {Mod} registry, and Chameleon themes. Either side can sever the uplink ('Cut the Cord') at any time with zero data loss."
            ),
          },
          {
            icon: t('icon_volunteer_activism', 'volunteer_activism'),
            title: t(
              'landing_partners_what_h2',
              '2. Zero Platform Tax (0% Cut) & Mutual Supporter Perks'
            ),
            desc: t(
              'landing_partners_what_p2',
              'Sanctuary Foundry takes 0% of {Mason} or Partner Community revenue. Partner Spokes link their own non-custodial Stripe, Ko-fi, or Patreon checkout directly in Wayfinder Operations, and every $5 a {Citizen} contributes to a verified Partner Spoke automatically grants them +30 days of Global Dev Build access across Sanctuary OS.'
            ),
          },
          {
            icon: t('icon_admin_panel_settings', 'admin_panel_settings'),
            title: t(
              'landing_partners_what_h3',
              '3. Community-Owned Governance & Roles'
            ),
            desc: t(
              'landing_partners_what_p3',
              "Your Wayfinders and Architects control your workspace's Master Schema, {Mod} verification standards, Chameleon themes, and moderation clearances independently inside your own database."
            ),
          },
          {
            icon: t('icon_devices', 'devices'),
            title: t(
              'landing_partners_what_h4',
              '4. Native Desktop, Web & Mobile PWA Reach'
            ),
            desc: t(
              'landing_partners_what_p4',
              'Connecting a Partner Spoke mounts your game workspace across the Sanctuary OS Desktop Client (Windows, macOS & Linux / SteamOS), Web Portal, and Mobile PWA with conflict detection, {Backups}, and {Blueprints}.'
            ),
          },
        ],
      },
      {
        id: 'setup',
        overline: t('landing_partners_stage_2', 'STAGE 02 • PROVISIONING'),
        title: t('landing_partners_tab_setup', 'How to Set Up'),
        subtitle: t('landing_partners_tab_setup_sub', 'Supabase & schema.sql'),
        badge: t('landing_partners_tab_setup_sub', 'Supabase & schema.sql'),
        icon: t('icon_dns', 'dns'),
        badgeIcon: t('icon_terminal', 'terminal'),
        items: [
          {
            icon: t('icon_storage', 'storage'),
            title: t(
              'landing_partners_setup_h1',
              '1. Provision Supabase, Run schema.sql & Pass OS Validation'
            ),
            desc: t(
              'landing_partners_setup_p1_v2',
              "Create a dedicated Supabase project owned by your community team and run Sanctuary OS's idempotent schema.sql bootstrap in the SQL Editor. Paste your public Project URL and Publishable/Anon Key (zero secret keys!) into the Partner Application so the OS validates all 64 tables and 220+ Row-Level Security policies live."
            ),
          },
          {
            icon: t('icon_schema', 'schema'),
            title: t(
              'landing_partners_setup_h2',
              "2. Configure Your Game's Master Schema"
            ),
            desc: t(
              'landing_partners_setup_p2',
              "Define your game's supported {Mod} file extensions (.dll, .lua, .ini, .json, .zip), installation target folders, load-order rules, and conflict radar heuristics inside your Master Schema JSON."
            ),
          },
          {
            icon: t('icon_category', 'category'),
            title: t(
              'landing_partners_setup_h3',
              '3. Seed Categories, Tags & {Vault} Rules'
            ),
            desc: t(
              'landing_partners_setup_p3',
              "Populate your game's categories, subcategories, load-order priority tiers, and {Lab} isolation rules using the built-in Master Schema Studio in Architect Console."
            ),
          },
          {
            icon: t('icon_palette', 'palette'),
            title: t(
              'landing_partners_setup_h4',
              '4. Customize Spoke Aesthetics & {Lexicon}'
            ),
            desc: t(
              'landing_partners_setup_p4',
              "Tailor your workspace's default Chameleon theme, terminology ({Mods}, {Masons}, {Citizens}), and community branding from Wayfinder Operations -> Spoke Aesthetics."
            ),
          },
        ],
      },
      {
        id: 'connect',
        overline: t('landing_partners_stage_3', 'STAGE 03 • UPLINK HANDSHAKE'),
        title: t('landing_partners_tab_connect', 'How to Connect'),
        subtitle: t(
          'landing_partners_tab_connect_sub',
          'SANCTUARY-UPLINK:// Handshake'
        ),
        badge: t(
          'landing_partners_tab_connect_sub',
          'SANCTUARY-UPLINK:// Handshake'
        ),
        icon: t('icon_hub', 'hub'),
        badgeIcon: t('icon_link', 'link'),
        items: [
          {
            icon: t('icon_person_check', 'person_check'),
            title: t(
              'landing_partners_connect_h1_v2',
              '1. Pre-Onboarding External {Citizen} Test (Zero Special Permissions)'
            ),
            desc: t(
              'landing_partners_connect_p1_v2',
              'When you apply, your validated public coordinates allow Keepers Core to connect externally to your Spoke strictly as a regular {Citizen} (zero Keeper, Wayfinder, or gateway permissions) to verify external reads and RLS boundaries before approval.'
            ),
          },
          {
            icon: t('icon_key', 'key'),
            title: t(
              'landing_partners_connect_h2_v2',
              '2. Split-Custody Direct Connect & Pre-Launch Testing'
            ),
            desc: t(
              'landing_partners_connect_p2_v2',
              'Once Keepers approve your dossier, run SELECT public.mint_spoke_gateway_token(); and seal your one-time spk_gw_... token in Partner Direct Connect. Your workspace mounts in Pre-Launch Testing while you configure your Master Schema, categories, and branding.'
            ),
          },
          {
            icon: t('icon_checklist', 'checklist'),
            title: t(
              'landing_partners_connect_h3_v2',
              '3. Shared 5-Stage Bilateral Onboarding Checklist'
            ),
            desc: t(
              'landing_partners_connect_p3_v2',
              'Both your Founding Wayfinder team and Keepers Core share a live 5-stage onboarding checklist (Database Validation -> External {Citizen} Test -> Direct Connect -> Pre-Launch Setup -> Public Hub Launch) so everyone stays informed at every step.'
            ),
          },
          {
            icon: t('icon_shield_lock', 'shield_lock'),
            title: t(
              'landing_partners_connect_h4',
              '4. Bilateral Threat & Malware Sync'
            ),
            desc: t(
              'landing_partners_connect_p4',
              'Once linked, your Spoke automatically receives global heuristic malware definitions while keeping all community {Mod} records, {Citizens}, and dispatches hosted strictly on your own Supabase instance.'
            ),
          },
        ],
      },
      {
        id: 'maintain',
        overline: t('landing_partners_stage_4', 'STAGE 04 • OPERATIONS'),
        title: t('landing_partners_tab_maintain', 'How to Maintain'),
        subtitle: t(
          'landing_partners_tab_maintain_sub',
          'Wayfinder Operations & Perks'
        ),
        badge: t(
          'landing_partners_tab_maintain_sub',
          'Wayfinder Operations & Perks'
        ),
        icon: t('icon_security', 'security'),
        badgeIcon: t('icon_shield', 'shield'),
        items: [
          {
            icon: t('icon_tune', 'tune'),
            title: t(
              'landing_partners_maintain_h1',
              '1. Wayfinder Operations, Key Rotation & Oversight'
            ),
            desc: t(
              'landing_partners_maintain_p1',
              'Manage your workspace day-to-day from Wayfinder Operations: appoint Architects and Oversight moderators, verify {Masons}, triage community reports, review heuristic malware flags, and rotate your Spoke Gateway Token or Anon key anytime in 1 click with zero downtime.'
            ),
          },
          {
            icon: t('icon_history_edu', 'history_edu'),
            title: t(
              'landing_partners_maintain_h2',
              '2. Append-Only Audit Integrity & Cut-the-Cord Freedom'
            ),
            desc: t(
              'landing_partners_maintain_p2',
              "Every administrative action is recorded in your Spoke's immutable audit_logs table. If your community ever wishes to operate standalone, click 'Cut the Cord' in Spoke Control to sever the Hub uplink immediately while keeping 100% of your database."
            ),
          },
          {
            icon: t('icon_payments', 'payments'),
            title: t(
              'landing_partners_maintain_h3',
              '3. Non-Custodial Community Donations'
            ),
            desc: t(
              'landing_partners_maintain_p3',
              "Link your community's Stripe, Ko-fi, or Patreon checkout URL in Wayfinder Operations. 100% of funds go directly to your processor (0% platform cut) while automatically crediting {Citizens} +30 days of Dev Builds per $5."
            ),
          },
          {
            icon: t('icon_bolt', 'bolt'),
            title: t(
              'landing_partners_maintain_h4',
              '4. Schema Evolution & Zero-Downtime Updates'
            ),
            desc: t(
              'landing_partners_maintain_p4',
              "Push game patch updates, new {Mod} file format rules, and compatibility alerts directly to your {Citizens}' Desktop and Web clients in real time without waiting on central platform releases."
            ),
          },
        ],
      },
    ];

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={t(
        'landing_partners_about_drawer_title',
        'Sanctuary OS — Partner Spoke Architecture & Guide'
      )}
      subtitle={t(
        'landing_partners_about_drawer_sub',
        '100% Data Sovereignty • Turnkey Setup • Bilateral Uplink • Governance'
      )}
      icon={t('icon_menu_book', 'menu_book')}
      iconColorClass="text-[var(--accent)]"
      widthClass="w-[90vw] md:w-[760px]"
      headerActions={
        <PanelHeaderGroup>
          <PanelHeaderButton
            icon={t('icon_gavel', 'gavel')}
            tooltip={t('partner_covenants_open_btn', 'Inspect Covenants')}
            onClick={onInspectCovenants}
          />
          <PanelHeaderButton
            icon={t('icon_rocket_launch', 'rocket_launch')}
            variant="accent"
            tooltip={t(
              'landing_partner_btn_open',
              'Start Partner Spoke Application'
            )}
            onClick={onStartPartnerApplication}
          />
        </PanelHeaderGroup>
      }
    >
      <div className="flex flex-col gap-5 pb-8">
        <SidePanelHeroCard
          icon={t('icon_handshake', 'handshake')}
          overline={t(
            'landing_partners_about_sub',
            'Architecture • Supabase Bootstrap • Uplink Handshake • Governance'
          )}
          title={t(
            'landing_partners_about_title',
            'About Partner Spokes & Setup Guide'
          )}
          description={t(
            'landing_partners_about_desc',
            'Learn what a Sanctuary OS Partner Spoke is, how 100% data sovereignty and 0% non-custodial donations work, and how to provision, connect, and maintain a community game workspace.'
          )}
          badge={`V${stableVersion}`}
          badgeIcon={t('icon_verified', 'verified')}
          variant="accent"
        >
          <LegalDocVersionInfoBlock />
        </SidePanelHeroCard>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
          {stages.map((stage, idx) => (
            <UniversalCard
              key={stage.id}
              layout="vertical-compact"
              icon={stage.icon}
              title={stage.title}
              subtitle={stage.badge}
              onClick={() => {
                setActiveStage(stage.id);
                setSelectedStageId(stage.id);
              }}
              className="w-full h-full"
              imageOverlay={
                <div className="absolute top-3 left-3 flex flex-wrap gap-1.5 z-30 pointer-events-none">
                  <span className={VAULT_CHIP_CLASS}>
                    <span className="material-symbols-outlined !text-[12px] shrink-0 text-[var(--accent)]">
                      {stage.badgeIcon}
                    </span>
                    <span className="truncate">{`${String(idx + 1).padStart(2, '0')} / 04`}</span>
                  </span>
                </div>
              }
              footer={
                <div className="flex items-center justify-between w-full gap-2">
                  <span className="text-[10px] font-black capitalize tracking-widest opacity-65 text-[var(--subtext)] truncate">
                    {`${stage.items.length} ${t('items', 'Items')}`}
                  </span>
                  <span className="text-[10px] font-black capitalize tracking-widest text-[var(--text)] opacity-80 group-hover/card:opacity-100 group-hover/card:text-[var(--accent)] transition-colors flex items-center gap-1 shrink-0">
                    <span>{t('btn_inspect', 'Inspect')}</span>
                    <span className="material-symbols-outlined !text-sm">
                      {t('icon_arrow_forward', 'arrow_forward')}
                    </span>
                  </span>
                </div>
              }
            >
              <p className="text-[11px] font-medium text-[var(--subtext)] opacity-85 leading-relaxed line-clamp-3 m-0">
                {stage.subtitle || stage.items[0]?.desc || ''}
              </p>
            </UniversalCard>
          ))}
        </div>
      </div>

      {/* Layer 2: Stacked Stage Detail SidePanel */}
      {(() => {
        const detailStage = stages.find((s) => s.id === selectedStageId) || null;
        return (
          <SidePanel
            isOpen={isOpen && detailStage !== null}
            onClose={() => setSelectedStageId(null)}
            title={detailStage?.title || ''}
            subtitle={detailStage?.badge || ''}
            icon={detailStage?.icon || t('icon_menu_book', 'menu_book')}
            iconColorClass="text-[var(--accent)]"
            widthClass="w-[90vw] md:w-[760px]"
            backdropZ="z-[50010]"
            panelZ="z-[50011]"
            headerActions={
              <PanelHeaderGroup>
                <PanelHeaderButton
                  icon={t('icon_gavel', 'gavel')}
                  tooltip={t('partner_covenants_open_btn', 'Inspect Covenants')}
                  onClick={onInspectCovenants}
                />
                <PanelHeaderButton
                  icon={t('icon_rocket_launch', 'rocket_launch')}
                  variant="accent"
                  tooltip={t(
                    'landing_partner_btn_open',
                    'Start Partner Spoke Application'
                  )}
                  onClick={onStartPartnerApplication}
                />
              </PanelHeaderGroup>
            }
          >
            {detailStage && (
              <div className="flex flex-col gap-5 pb-8">
                <UniversalGroup
                  title={detailStage.title}
                  icon={detailStage.icon}
                  headerAction={
                    <span className={`${VAULT_CHIP_CLASS} mr-2`}>
                      <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                        {detailStage.badgeIcon}
                      </span>
                      <span>{detailStage.badge}</span>
                    </span>
                  }
                >
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 items-stretch">
                    {detailStage.items.map((item, idx) => (
                      <div
                        key={idx}
                        className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2.5 h-full"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-7 h-7 rounded-lg glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0 text-[var(--accent)]">
                            <span className="material-symbols-outlined !text-[15px]">
                              {item.icon}
                            </span>
                          </div>
                          <h4 className="text-xs sm:text-sm font-black text-[var(--text)] leading-snug m-0">
                            {item.title}
                          </h4>
                        </div>
                        <p className="text-xs text-[color-mix(in_srgb,var(--text)_82%,transparent)] leading-relaxed m-0">
                          {item.desc}
                        </p>
                      </div>
                    ))}
                  </div>
                </UniversalGroup>
              </div>
            )}
          </SidePanel>
        );
      })()}
    </SidePanel>
  );
}

