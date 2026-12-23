import { useLexicon } from '../LexiconContext';
import { PanelHeaderGroup, PanelHeaderButton, EmptyState } from '../shared';
import { UniversalCard } from '../components/universal/UniversalCard';
import { LiquidGlassAlertCard } from '../components/BlueprintPatchReadiness';
import { CommandScreenSectionHeading } from '../hub-components/SharedCommandScreenLayout';
import { computePartnerOnboardingModel } from '../utils/partnerOnboardingChecklist';

interface LandingPartnersSectionProps {
  stableVersion: string;
  onOpenPartnerGuide: () => void;
  onOpenPartnerApplication: () => void;
  onOpenPartnerCovenants: () => void;
  approvedPartnerTicket?: any | null;
  onOpenPartnerDirectConnect?: (ticket: any) => void;
  searchQuery?: string;
  partnerFilter?: string;
}

export function LandingPartnersSection({
  stableVersion,
  onOpenPartnerGuide,
  onOpenPartnerApplication,
  onOpenPartnerCovenants,
  approvedPartnerTicket,
  onOpenPartnerDirectConnect,
  searchQuery = '',
  partnerFilter = 'ALL',
}: LandingPartnersSectionProps) {
  const { t } = useLexicon();
  const q = searchQuery.trim().toLowerCase();
  const showGuide =
    (partnerFilter === 'ALL' || partnerFilter === 'guide') &&
    (!q ||
      'about partner spokes setup guide architecture supabase bootstrap uplink handshake governance'.includes(
        q
      ));
  const showApply =
    (partnerFilter === 'ALL' || partnerFilter === 'apply') &&
    (!q ||
      'apply to launch a partner game spoke community workspace operators wayfinders architects dossier'.includes(
        q
      ));
  const showCovenants =
    (partnerFilter === 'ALL' || partnerFilter === 'covenants') &&
    (!q ||
      'partners agreement compliance protocol spoke charter safety privacy bilateral sovereignty covenants'.includes(
        q
      ));

  return (
    <section
      id="partners"
      className="w-full flex flex-col gap-6 scroll-mt-24 z-10 relative"
    >
      <CommandScreenSectionHeading
        title={t('landing_partners_tab', 'Partner Spokes')}
        icon={t('icon_handshake', 'handshake')}
        rightSlot={
          <PanelHeaderGroup>
            <PanelHeaderButton
              icon={t('icon_menu_book', 'menu_book')}
              tooltip={t('landing_partners_about_btn', 'Open Partner Guide')}
              onClick={onOpenPartnerGuide}
            />
            <PanelHeaderButton
              icon={t('icon_rocket_launch', 'rocket_launch')}
              tooltip={t(
                'landing_partner_btn_open',
                'Start Partner Spoke Application'
              )}
              onClick={onOpenPartnerApplication}
            />
          </PanelHeaderGroup>
        }
      />

      {!approvedPartnerTicket && !showGuide && !showApply && !showCovenants ? (
        <EmptyState
          icon={t('icon_handshake', 'handshake')}
          title={t('no_results', 'No matching items found.')}
        />
      ) : (
        <div className="sa-card-grid gap-6 w-full">
          {approvedPartnerTicket && onOpenPartnerDirectConnect && (() => {
            const meta = approvedPartnerTicket.metadata?.partner_application || {};
            const model = computePartnerOnboardingModel({ ticket: approvedPartnerTicket });
            const isLive = model.onboardingStatus === 'live';
            const isConnected =
              model.onboardingStatus === 'connected' ||
              model.onboardingStatus === 'ready_for_live_review' ||
              isLive;
            const isAwaitingConnect = model.onboardingStatus === 'approved_awaiting_connect';
            const spokeTitle =
              meta.approved_game_name ||
              meta.game_title ||
              String(approvedPartnerTicket.title || '').replace(/^\[Partner Spoke\]\s*/i, '');
            return (
              <LiquidGlassAlertCard
                isAlertCard={true}
                tintedBorder={true}
                icon={
                  isLive
                    ? t('icon_public', 'public')
                    : isConnected
                      ? t('icon_verified', 'verified')
                      : isAwaitingConnect
                        ? t('icon_rocket_launch', 'rocket_launch')
                        : t('icon_checklist', 'checklist')
                }
                accentVar={
                  isLive || isConnected
                    ? 'var(--success)'
                    : isAwaitingConnect
                      ? 'var(--accent)'
                      : 'var(--warning)'
                }
                iconColorClass={
                  isLive || isConnected
                    ? 'text-[var(--success)]'
                    : isAwaitingConnect
                      ? 'text-[var(--accent)]'
                      : 'text-[var(--warning)]'
                }
                badgeIcon={t('icon_task_alt', 'task_alt')}
                badgeLabel={`${t('spoke_onboard_stage_short', 'Stage')} ${
                  model.currentStageNumber
                }/5 • ${model.completedCount}/${model.totalCount}`}
                overline={t(
                  'spoke_onboarding_hub_overline',
                  'Bilateral Partner Spoke Onboarding Pipeline'
                )}
                title={`${spokeTitle} (${meta.approved_schema_id || meta.proposed_schema_id || 'SPOKE'})`}
                description={
                  isLive
                    ? t(
                        'spoke_onboard_banner_live_desc',
                        'Onboarding 100% Complete — Your Partner Spoke is live on the global Sanctuary OS Hub switcher! Open your onboarding hub anytime to inspect database health or rotate credentials.'
                      )
                    : model.onboardingStatus === 'ready_for_live_review'
                      ? t(
                          'spoke_onboard_banner_golive_review_desc',
                          'Pre-Launch Setup marked complete! Keepers Core has been notified to run the final Go-Live audit and promote your Spoke to Live Public Spoke.'
                        )
                      : isConnected
                        ? t(
                            'spoke_onboard_banner_prelaunch_desc',
                            'Stage 4 (Pre-Launch Testing): Your Gateway Token is sealed. Publish your Master Schema, categories, and branding in Wayfinder Operations, then check off Stage 4 in your Onboarding Checklist to request Go-Live.'
                          )
                        : isAwaitingConnect
                          ? t(
                              'spoke_direct_connect_banner_desc',
                              'Your Partner Spoke application has been approved by Keepers Core! Complete Direct Connect to verify schema.sql health, seal your one-time spk_gw_... token, and mount your Pre-Launch workspace.'
                            )
                          : t(
                              'spoke_onboard_banner_review_desc',
                              'Stage 2 (Under Keeper Review): Your Spoke database & RLS passed OS validation. Keepers Core is testing your Spoke externally as a regular {Citizen} (zero special permissions) — open your live checklist to track progress.'
                            )
                }
                actionLabel={
                  isAwaitingConnect
                    ? t('spoke_direct_connect_open_btn', 'Direct Connect Spoke')
                    : t('spoke_onboard_open_checklist_btn', 'Open Onboarding Checklist')
                }
                actionIcon={isAwaitingConnect ? t('icon_link', 'link') : t('icon_checklist', 'checklist')}
                actionVariant="glass"
                onAction={() => onOpenPartnerDirectConnect(approvedPartnerTicket)}
                onClick={() => onOpenPartnerDirectConnect(approvedPartnerTicket)}
              />
            );
          })()}

          {/* Card 1: About Partner Spokes & Setup Guide */}
          {showGuide && (
            <UniversalCard
              layout="vertical"
              onClick={onOpenPartnerGuide}
              icon={t('icon_menu_book', 'menu_book')}
              bannerTopLabel={t(
                'landing_partners_tab_what_sub',
                '100% Sovereignty & 0% Tax'
              )}
              bannerBottomLabel={t(
                'landing_partners_about_sub',
                'Architecture • Supabase Bootstrap • Uplink Handshake • Governance'
              )}
              title={t(
                'landing_partners_about_title',
                'About Partner Spokes & Setup Guide'
              )}
              subtitle={
                <span className="text-[10px] font-mono tracking-widest">
                  {t(
                    'landing_partners_about_sub',
                    'Architecture • Supabase Bootstrap • Uplink Handshake • Governance'
                  )}
                </span>
              }
              className="h-full"
              footer={
                <div className="w-full flex items-center justify-between gap-2">
                  <span className="text-[10px] font-black capitalize tracking-widest opacity-60 text-[var(--subtext)] flex items-center gap-1.5">
                    {t('landing_partners_tab', 'Partner Spokes')}
                  </span>
                  <span className="text-[10px] font-black capitalize tracking-widest text-[var(--text)] opacity-80 group-hover/card:opacity-100 group-hover/card:text-[var(--accent)] transition-colors flex items-center gap-1 shrink-0">
                    <span>
                      {t('landing_partners_about_btn', 'Open Partner Guide')}
                    </span>
                    <span className="material-symbols-outlined !text-[14px]">
                      {t('icon_arrow_forward', 'arrow_forward')}
                    </span>
                  </span>
                </div>
              }
            >
              <p className="text-[11px] text-[var(--subtext)] leading-relaxed mt-2 opacity-80 line-clamp-3">
                {t(
                  'landing_partners_about_desc',
                  'Learn what a Sanctuary OS Partner Spoke is, how 100% data sovereignty and 0% non-custodial donations work, and how to provision, connect, and maintain a community game workspace.'
                )}
              </p>
            </UniversalCard>
          )}

          {/* Card 2: Apply to Launch a Partner Game Spoke */}
          {showApply && (
            <UniversalCard
              layout="vertical"
              onClick={onOpenPartnerApplication}
              icon={t('icon_handshake', 'handshake')}
              bannerTopLabel={t(
                'landing_partner_badge',
                'Readiness-Gated Dossier • Anti-Spam Verified'
              )}
              bannerBottomLabel={t(
                'landing_banner_partner_bottom',
                'Community Workspace Operators • 0% Platform Fee'
              )}
              title={t(
                'landing_partner_card_title',
                'Apply to Launch a Partner Game Spoke'
              )}
              subtitle={
                <span className="text-[10px] font-mono tracking-widest">
                  {t(
                    'landing_partner_card_sub',
                    'Dedicated Game Workspaces • Operated by Community Wayfinders & Architects'
                  )}
                </span>
              }
              className="h-full"
              footer={
                <div className="w-full flex items-center justify-between gap-2">
                  <span className="text-[10px] font-black capitalize tracking-widest opacity-60 text-[var(--subtext)] flex items-center gap-1.5">
                    {t('keepers_tab_partner_apps', 'Partner Applications')}
                  </span>
                  <span className="text-[10px] font-black capitalize tracking-widest text-[var(--text)] opacity-80 group-hover/card:opacity-100 group-hover/card:text-[var(--accent)] transition-colors flex items-center gap-1 shrink-0">
                    <span>
                      {t(
                        'landing_partner_btn_open',
                        'Start Partner Spoke Application'
                      )}
                    </span>
                    <span className="material-symbols-outlined !text-[14px]">
                      {t('icon_rocket_launch', 'rocket_launch')}
                    </span>
                  </span>
                </div>
              }
            >
              <p className="text-[11px] text-[var(--subtext)] leading-relaxed mt-2 opacity-80 line-clamp-3">
                {t(
                  'landing_partner_card_desc',
                  'Represent an established modding community and want to launch an official game workspace on Sanctuary OS? Complete our readiness check and submit your technical dossier to the Keepers.'
                )}
              </p>
            </UniversalCard>
          )}

          {/* Card 3: Combined Partners Agreement & Compliance Protocol (Opens 2-Tabbed Covenants Drawer) */}
          {showCovenants && (
            <UniversalCard
              layout="vertical"
              onClick={onOpenPartnerCovenants}
              icon={t('icon_gavel', 'gavel')}
              bannerTopLabel={`V${stableVersion} • ${t(
                'partner_agreement_badge',
                'Spoke Charter'
              )} & ${t('compliance_protocol_badge', 'Safety & Privacy')}`}
              bannerBottomLabel={t(
                'partner_covenants_subtitle',
                'Spoke Governance, Anti-Malware & Bilateral Sovereignty Covenants'
              )}
              title={t(
                'partner_covenants_title',
                'Partners Agreement & Compliance Protocol'
              )}
              subtitle={
                <span className="text-[10px] font-mono tracking-widest">
                  {`V${stableVersion} • ${t(
                    'partner_agreement_title',
                    'Partners Agreement'
                  )} • ${t('compliance_protocol_title', 'Compliance Protocol')}`}
                </span>
              }
              className="h-full"
              footer={
                <div className="w-full flex items-center justify-between gap-2">
                  <span className="text-[10px] font-black capitalize tracking-widest opacity-60 text-[var(--subtext)] flex items-center gap-1.5">
                    {t('keepers_title', 'Keepers Core')}
                  </span>
                  <span className="text-[10px] font-black capitalize tracking-widest text-[var(--text)] opacity-80 group-hover/card:opacity-100 group-hover/card:text-[var(--accent)] transition-colors flex items-center gap-1 shrink-0">
                    <span>
                      {t('partner_covenants_open_btn', 'Inspect Covenants')}
                    </span>
                    <span className="material-symbols-outlined !text-[14px]">
                      {t('icon_arrow_forward', 'arrow_forward')}
                    </span>
                  </span>
                </div>
              }
            >
              <p className="text-[11px] text-[var(--subtext)] leading-relaxed mt-2 opacity-80 line-clamp-3">
                {t(
                  'partner_covenants_desc',
                  'Inspect the binding Sanctuary OS Partners Agreement and Compliance Protocol governing Spoke sovereignty, 0% non-custodial donations, heuristic malware enforcement, and cryptographic {mod} integrity.'
                )}
              </p>
            </UniversalCard>
          )}
        </div>
      )}
    </section>
  );
}

export function LandingLegalSection({
  searchQuery = '',
  legalFilter = 'ALL',
  onOpenLegalNoticeFlow,
}: {
  searchQuery?: string;
  legalFilter?: string;
  onOpenLegalNoticeFlow?: () => void;
} = {}) {
  const { t } = useLexicon();
  const q = searchQuery.trim().toLowerCase();
  const showDmcaAgent =
    (legalFilter === 'ALL' || legalFilter === 'dmca' || legalFilter === 'compliance') &&
    (!q ||
      'dmca designated agent copyright takedown counter notice take it down report act trademark non affiliation'.includes(
        q
      ));
  const showEula =
    (legalFilter === 'ALL' || legalFilter === 'eula') &&
    (!q || 'system eula end-user license agreement legal'.includes(q));
  const showTerms =
    (legalFilter === 'ALL' || legalFilter === 'terms') &&
    (!q || 'terms of service sanctuary foundry os legal'.includes(q));
  const showPrivacy =
    (legalFilter === 'ALL' || legalFilter === 'privacy') &&
    (!q || 'privacy protocol policy zero pii data legal'.includes(q));
  const showCompliance =
    (legalFilter === 'ALL' || legalFilter === 'compliance') &&
    (!q ||
      'compliance protocol safety privacy tier 0 minor malware verified mason hardgate'.includes(
        q
      ));

  return (
    <section
      id="legal"
      className="w-full flex flex-col gap-6 scroll-mt-24 z-10 relative"
    >
      <CommandScreenSectionHeading
        title={t('landing_legal_tab', 'Legal')}
        icon={t('icon_gavel', 'gavel')}
        rightSlot={
          onOpenLegalNoticeFlow ? (
            <PanelHeaderGroup>
              <PanelHeaderButton
                icon={t('icon_policy', 'policy')}
                tooltip={t(
                  'landing_open_dmca_report_btn',
                  'Submit DMCA / Statutory Abuse Notice'
                )}
                onClick={onOpenLegalNoticeFlow}
              />
            </PanelHeaderGroup>
          ) : undefined
        }
      />

      {!showDmcaAgent && !showEula && !showTerms && !showPrivacy && !showCompliance ? (
        <EmptyState
          icon={t('icon_gavel', 'gavel')}
          title={t('no_results', 'No matching items found.')}
        />
      ) : (
        <div className="flex flex-col gap-8 w-full">
          {showDmcaAgent && (
            <div className="flex flex-col gap-4 w-full">
              <CommandScreenSectionHeading
                icon={t('icon_policy', 'policy')}
                iconColorClass="text-[var(--warning)]"
                title={t('legal_statutory_intake_heading', 'Statutory Intake & Abuse Reporting')}
                subtitle={t(
                  'legal_statutory_intake_sub',
                  'DMCA § 512 takedowns, 48-hour TAKE IT DOWN Act removals, and 18 U.S.C. § 2258A reports'
                )}
              />
              <div className="sa-card-grid gap-6 w-full">
                <UniversalCard
                  layout="vertical"
                  onClick={onOpenLegalNoticeFlow}
                  icon={t('icon_policy', 'policy')}
                  bannerTopLabel={t('dmca_designated_agent_badge', '17 U.S.C. § 512 • 47 U.S.C. § 223a')}
                  bannerBottomLabel={t('legal_statutory_intake_short', 'Statutory Intake')}
                  title={t(
                    'dmca_designated_agent_card_title',
                    'Copyright (DMCA), TAKE IT DOWN Act & Publisher Non-Affiliation Notice'
                  )}
                  subtitle={
                    <span className="text-[10px] font-mono tracking-widest">
                      {t('dmca_designated_agent_overline', 'Designated DMCA Agent & Abuse Intake')}
                    </span>
                  }
                  className="h-full"
                  footer={
                    <div className="w-full flex items-center justify-between gap-2">
                      <span className="text-[10px] font-black capitalize tracking-widest opacity-60 text-[var(--subtext)] truncate">
                        {t('legal_statutory_intake_short', 'Statutory Intake')}
                      </span>
                      <span className="text-[10px] font-black capitalize tracking-widest text-[var(--text)] opacity-85 group-hover/card:opacity-100 group-hover/card:text-[var(--accent)] transition-colors flex items-center gap-1 shrink-0">
                        <span>{t('legal_file_notice_short', 'File Notice')}</span>
                        <span className="material-symbols-outlined !text-[14px]">
                          {t('icon_arrow_forward', 'arrow_forward')}
                        </span>
                      </span>
                    </div>
                  }
                >
                  <p className="text-[11px] text-[var(--subtext)] leading-relaxed mt-2 opacity-80 line-clamp-3">
                    {t(
                      'dmca_designated_agent_card_desc',
                      'File sworn § 512(c)(3) takedowns, § 512(g)(3) counter-notices, 48-hour TAKE IT DOWN Act removals, or 18 U.S.C. § 2258A reports. Sanctuary OS is independent and not affiliated with any game publisher.'
                    )}
                  </p>
                </UniversalCard>
              </div>
            </div>
          )}

          {(showEula || showTerms || showPrivacy || showCompliance) && (
            <div className="flex flex-col gap-4 w-full">
              <CommandScreenSectionHeading
                icon={t('icon_description', 'description')}
                iconColorClass="text-[var(--accent)]"
                title={t('legal_documents_heading', 'Legal Documents & Protocols')}
                subtitle={t(
                  'legal_documents_sub',
                  'End-User License Agreement, Terms of Service, Privacy Protocol, and Compliance Protocol'
                )}
              />
              <div className="sa-card-grid gap-6 w-full">

          {showEula && (
            <UniversalCard
              layout="vertical"
              onClick={() =>
                window.dispatchEvent(
                  new CustomEvent('open_legal_doc', { detail: 'eula' })
                )
              }
              icon={t('icon_gavel', 'gavel')}
              bannerTopLabel={t('legal_subtitle', 'Sanctuary Foundry OS')}
              bannerBottomLabel={t('landing_eula', 'System EULA')}
              title={t('landing_eula', 'System EULA')}
              subtitle={
                <span className="text-[10px] font-mono tracking-widest">
                  {t(
                    'subtitle_sanctuary_alerts',
                    'Official legal terms, privacy policy, and end-user license agreement.'
                  )}
                </span>
              }
              className="h-full"
              footer={
                <div className="w-full flex items-center justify-between gap-2">
                  <span className="text-[10px] font-black capitalize tracking-widest opacity-60 text-[var(--subtext)] flex items-center gap-1.5">
                    {t('legal_subtitle', 'Sanctuary Foundry OS')}
                  </span>
                  <span className="text-[10px] font-black capitalize tracking-widest text-[var(--text)] opacity-80 group-hover/card:opacity-100 group-hover/card:text-[var(--accent)] transition-colors flex items-center gap-1 shrink-0">
                    <span>{t('btn_view', 'View')}</span>
                    <span className="material-symbols-outlined !text-[14px]">
                      {t('icon_arrow_forward', 'arrow_forward')}
                    </span>
                  </span>
                </div>
              }
            >
              <p className="text-[11px] text-[var(--subtext)] leading-relaxed mt-2 opacity-80 line-clamp-3">
                {t(
                  'subtitle_sanctuary_alerts',
                  'Official legal terms, privacy policy, and end-user license agreement.'
                )}
              </p>
            </UniversalCard>
          )}

          {showTerms && (
            <UniversalCard
              layout="vertical"
              onClick={() =>
                window.dispatchEvent(
                  new CustomEvent('open_legal_doc', { detail: 'terms' })
                )
              }
              icon={t('icon_description', 'description')}
              bannerTopLabel={t('legal_subtitle', 'Sanctuary Foundry OS')}
              bannerBottomLabel={t('landing_terms', 'Terms of Service')}
              title={t('landing_terms', 'Terms of Service')}
              subtitle={
                <span className="text-[10px] font-mono tracking-widest">
                  {t('legal_subtitle', 'Sanctuary Foundry OS')}
                </span>
              }
              className="h-full"
              footer={
                <div className="w-full flex items-center justify-between gap-2">
                  <span className="text-[10px] font-black capitalize tracking-widest opacity-60 text-[var(--subtext)] flex items-center gap-1.5">
                    {t('legal_subtitle', 'Sanctuary Foundry OS')}
                  </span>
                  <span className="text-[10px] font-black capitalize tracking-widest text-[var(--text)] opacity-80 group-hover/card:opacity-100 group-hover/card:text-[var(--accent)] transition-colors flex items-center gap-1 shrink-0">
                    <span>{t('btn_view', 'View')}</span>
                    <span className="material-symbols-outlined !text-[14px]">
                      {t('icon_arrow_forward', 'arrow_forward')}
                    </span>
                  </span>
                </div>
              }
            >
              <p className="text-[11px] text-[var(--subtext)] leading-relaxed mt-2 opacity-80 line-clamp-3">
                {t(
                  'subtitle_sanctuary_alerts',
                  'Official legal terms, privacy policy, and end-user license agreement.'
                )}
              </p>
            </UniversalCard>
          )}

          {showPrivacy && (
            <UniversalCard
              layout="vertical"
              onClick={() =>
                window.dispatchEvent(
                  new CustomEvent('open_legal_doc', { detail: 'privacy' })
                )
              }
              icon={t('icon_shield', 'shield')}
              bannerTopLabel={t('legal_subtitle', 'Sanctuary Foundry OS')}
              bannerBottomLabel={t('landing_privacy', 'Privacy Protocol')}
              title={t('landing_privacy', 'Privacy Protocol')}
              subtitle={
                <span className="text-[10px] font-mono tracking-widest">
                  {t('legal_subtitle', 'Sanctuary Foundry OS')}
                </span>
              }
              className="h-full"
              footer={
                <div className="w-full flex items-center justify-between gap-2">
                  <span className="text-[10px] font-black capitalize tracking-widest opacity-60 text-[var(--subtext)] flex items-center gap-1.5">
                    {t('legal_subtitle', 'Sanctuary Foundry OS')}
                  </span>
                  <span className="text-[10px] font-black capitalize tracking-widest text-[var(--text)] opacity-80 group-hover/card:opacity-100 group-hover/card:text-[var(--accent)] transition-colors flex items-center gap-1 shrink-0">
                    <span>{t('btn_view', 'View')}</span>
                    <span className="material-symbols-outlined !text-[14px]">
                      {t('icon_arrow_forward', 'arrow_forward')}
                    </span>
                  </span>
                </div>
              }
            >
              <p className="text-[11px] text-[var(--subtext)] leading-relaxed mt-2 opacity-80 line-clamp-3">
                {t(
                  'subtitle_sanctuary_alerts',
                  'Official legal terms, privacy policy, and end-user license agreement.'
                )}
              </p>
            </UniversalCard>
          )}

          {showCompliance && (
            <UniversalCard
              layout="vertical"
              onClick={() =>
                window.dispatchEvent(
                  new CustomEvent('open_legal_doc', { detail: 'compliance' })
                )
              }
              icon={t('icon_verified_user', 'verified_user')}
              bannerTopLabel={t('legal_subtitle', 'Sanctuary Foundry OS')}
              bannerBottomLabel={t(
                'compliance_protocol_title',
                'Compliance Protocol'
              )}
              title={t('compliance_protocol_title', 'Compliance Protocol')}
              subtitle={
                <span className="text-[10px] font-mono tracking-widest">
                  {t('compliance_protocol_badge', 'Safety & Privacy')}
                </span>
              }
              className="h-full"
              footer={
                <div className="w-full flex items-center justify-between gap-2">
                  <span className="text-[10px] font-black capitalize tracking-widest opacity-60 text-[var(--subtext)] flex items-center gap-1.5">
                    {t('legal_subtitle', 'Sanctuary Foundry OS')}
                  </span>
                  <span className="text-[10px] font-black capitalize tracking-widest text-[var(--text)] opacity-80 group-hover/card:opacity-100 group-hover/card:text-[var(--accent)] transition-colors flex items-center gap-1 shrink-0">
                    <span>{t('btn_view', 'View')}</span>
                    <span className="material-symbols-outlined !text-[14px]">
                      {t('icon_arrow_forward', 'arrow_forward')}
                    </span>
                  </span>
                </div>
              }
            >
              <p className="text-[11px] text-[var(--subtext)] leading-relaxed mt-2 opacity-80 line-clamp-3">
                {t(
                  'compliance_protocol_desc',
                  'Zero-malware enforcement, SHA-256 {mod} verification, DMCA takedown compliance, and GDPR/CCPA privacy standards.'
                )}
              </p>
            </UniversalCard>
          )}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

