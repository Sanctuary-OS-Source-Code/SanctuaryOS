import React from 'react';
import { useLexicon } from '../LexiconContext';
import MarkdownRenderer from '../shared-components/MarkdownRenderer';
import {
  CANONICAL_LEGAL_DOCS,
  fetchSyncedLegalAndCovenants,
} from '../utils/directivesSync';
import {
  SidePanel,
  ActionButton,
  PanelHeaderGroup,
  PanelHeaderButton,
  SidePanelHeroCard,
  CustomDropdown,
  DashboardStatTile,
  SidePanelFilterBar,
  UniversalGroup,
} from '../shared';
import {
  UniversalInput,
  UniversalTextArea,
  StatBox,
} from '../components/universal/UniversalLayout';
import { SidePanelPillToggle } from '../components/layouts/ElevatedHubLayout';
import {
  StructuredReleaseNotesView,
  LegalDocVersionInfoBlock,
} from '../components/release-notes/ReleaseMarkdownViewer';
import { cleanPostBodyForViewer } from '../components/release-notes/releaseMarkdownParser';
import {
  getFullSpokeBootstrapSql,
  type SpokeApplicationValidationReport,
} from '../utils/spokeHealthClient';
import {
  PartnerOnboardingChecklistCard,
  SpokeApplicationValidationCard,
} from '../components/PartnerOnboardingChecklist';
import { useStore } from '../store';

interface LandingApplicationDrawersProps {
  // Partner Spoke Application Drawer
  isPartnerDrawerOpen: boolean;
  setIsPartnerDrawerOpen: (open: boolean) => void;
  resetPartnerFlow: () => void;
  isSubmittingPartner: boolean;
  handleSubmitPartnerApplication: () => void;
  partnerGate1: boolean;
  setPartnerGate1: (v: boolean) => void;
  partnerGate2: boolean;
  setPartnerGate2: (v: boolean) => void;
  partnerGate3: boolean;
  setPartnerGate3: (v: boolean) => void;
  partnerGate4: boolean;
  setPartnerGate4: (v: boolean) => void;
  reviewedPartnersDoc: boolean;
  setReviewedPartnersDoc: (v: boolean) => void;
  reviewedComplianceDoc: boolean;
  setReviewedComplianceDoc: (v: boolean) => void;
  partnerGameTitle: string;
  setPartnerGameTitle: (v: string) => void;
  partnerExtensions: string;
  setPartnerExtensions: (v: string) => void;
  partnerLeadContact: string;
  setPartnerLeadContact: (v: string) => void;
  partnerCommunityUrl: string;
  setPartnerCommunityUrl: (v: string) => void;
  partnerTeamSize: string;
  setPartnerTeamSize: (v: string) => void;
  partnerInfraReadiness: string;
  setPartnerInfraReadiness: (v: string) => void;
  partnerSupabaseUrl?: string;
  setPartnerSupabaseUrl?: (v: string) => void;
  partnerSupabaseAnonKey?: string;
  setPartnerSupabaseAnonKey?: (v: string) => void;
  partnerValidationReport?: SpokeApplicationValidationReport | null;
  isValidatingPartnerDb?: boolean;
  partnerValidationError?: string | null;
  onValidatePartnerDatabase?: () => void;
  canSimulateTestApplication?: boolean;
  isSandboxSimulationMode?: boolean;
  onLoadSandboxTestApplication?: () => void;
  partnerVision: string;
  setPartnerVision: (v: string) => void;
  activePartnerStep: number;
  setActivePartnerStep: (v: number) => void;
  maxPartnerStep: number;
  setMaxPartnerStep: (fn: (prev: number) => number) => void;

  // Stacked Partner Spoke Covenants Drawer
  activePartnerCovenant: 'PartnersAgreement' | 'ComplianceProtocol' | null;
  setActivePartnerCovenant: (
    v: 'PartnersAgreement' | 'ComplianceProtocol' | null
  ) => void;
  covenantViewMode: 'ui' | 'normal';
  setCovenantViewMode: (v: 'ui' | 'normal') => void;
  syncedCovenantDocs: Partial<
    Awaited<ReturnType<typeof fetchSyncedLegalAndCovenants>>
  >;
  stableVersion: string;

  // Apply to Sanctuary Foundry Drawer
  isKeeperAppDrawerOpen: boolean;
  setIsKeeperAppDrawerOpen: (open: boolean) => void;
  resetKeeperFlow: () => void;
  isSubmittingKeeper: boolean;
  handleSubmitKeeperApplication: () => void;
  keeperGate1: boolean;
  setKeeperGate1: (v: boolean) => void;
  keeperGate2: boolean;
  setKeeperGate2: (v: boolean) => void;
  keeperGate3: boolean;
  setKeeperGate3: (v: boolean) => void;
  keeperFocus: string;
  setKeeperFocus: (v: string) => void;
  keeperHandle: string;
  setKeeperHandle: (v: string) => void;
  keeperContact: string;
  setKeeperContact: (v: string) => void;
  keeperPortfolio: string;
  setKeeperPortfolio: (v: string) => void;
  keeperAvailability: string;
  setKeeperAvailability: (v: string) => void;
  keeperExperienceLevel: string;
  setKeeperExperienceLevel: (v: string) => void;
  keeperTimezone: string;
  setKeeperTimezone: (v: string) => void;
  keeperSkills: string[];
  setKeeperSkills: (v: string[]) => void;
  keeperExperience: string;
  setKeeperExperience: (v: string) => void;
  keeperMotivation: string;
  setKeeperMotivation: (v: string) => void;
  activeKeeperStep: number;
  setActiveKeeperStep: (v: number) => void;
  maxKeeperStep: number;
  setMaxKeeperStep: (fn: (prev: number) => number) => void;
  sessionEmail?: string;
}

export function LandingApplicationDrawers({
  isPartnerDrawerOpen,
  setIsPartnerDrawerOpen,
  resetPartnerFlow,
  isSubmittingPartner,
  handleSubmitPartnerApplication,
  partnerGate1: _partnerGate1,
  setPartnerGate1: _setPartnerGate1,
  partnerGate2: _partnerGate2,
  setPartnerGate2: _setPartnerGate2,
  partnerGate3: _partnerGate3,
  setPartnerGate3: _setPartnerGate3,
  partnerGate4,
  setPartnerGate4,
  reviewedPartnersDoc,
  setReviewedPartnersDoc,
  reviewedComplianceDoc,
  setReviewedComplianceDoc,
  partnerGameTitle,
  setPartnerGameTitle,
  partnerExtensions,
  setPartnerExtensions,
  partnerLeadContact,
  setPartnerLeadContact,
  partnerCommunityUrl,
  setPartnerCommunityUrl,
  partnerTeamSize,
  setPartnerTeamSize,
  partnerInfraReadiness: _partnerInfraReadiness,
  setPartnerInfraReadiness: _setPartnerInfraReadiness,
  partnerSupabaseUrl = '',
  setPartnerSupabaseUrl,
  partnerSupabaseAnonKey = '',
  setPartnerSupabaseAnonKey,
  partnerValidationReport = null,
  isValidatingPartnerDb = false,
  partnerValidationError = null,
  onValidatePartnerDatabase,
  canSimulateTestApplication = false,
  isSandboxSimulationMode = false,
  onLoadSandboxTestApplication,
  partnerVision,
  setPartnerVision,
  activePartnerStep: _activePartnerStep,
  setActivePartnerStep: _setActivePartnerStep,
  maxPartnerStep: _maxPartnerStep,
  setMaxPartnerStep: _setMaxPartnerStep,
  activePartnerCovenant,
  setActivePartnerCovenant,
  covenantViewMode,
  setCovenantViewMode,
  syncedCovenantDocs,
  stableVersion,
  isKeeperAppDrawerOpen,
  setIsKeeperAppDrawerOpen,
  resetKeeperFlow,
  isSubmittingKeeper,
  handleSubmitKeeperApplication,
  keeperGate1,
  setKeeperGate1,
  keeperGate2,
  setKeeperGate2,
  keeperGate3,
  setKeeperGate3,
  keeperFocus,
  setKeeperFocus,
  keeperHandle,
  setKeeperHandle,
  keeperContact,
  setKeeperContact,
  keeperPortfolio,
  setKeeperPortfolio,
  keeperAvailability,
  setKeeperAvailability,
  keeperExperienceLevel,
  setKeeperExperienceLevel,
  keeperTimezone,
  setKeeperTimezone,
  keeperSkills,
  setKeeperSkills,
  keeperExperience,
  setKeeperExperience,
  keeperMotivation,
  setKeeperMotivation,
  activeKeeperStep: _activeKeeperStep,
  setActiveKeeperStep: _setActiveKeeperStep,
  maxKeeperStep: _maxKeeperStep,
  setMaxKeeperStep: _setMaxKeeperStep,
  sessionEmail: _sessionEmail,
}: LandingApplicationDrawersProps) {
  const { t } = useLexicon();

  const [quickPasteCoords, setQuickPasteCoords] = React.useState('');
  const [partnerDrawerTab, setPartnerDrawerTab] = React.useState<
    'application' | 'checklist'
  >('application');

  React.useEffect(() => {
    if (isPartnerDrawerOpen) {
      setPartnerDrawerTab('application');
    }
  }, [isPartnerDrawerOpen]);

  const handleQuickPasteApplicantCoords = (raw: string) => {
    setQuickPasteCoords(raw);
    const trimmed = raw.trim();
    if (!trimmed) return;

    try {
      let jsonStr = trimmed;
      if (/^sanctuary-uplink:\/\//i.test(trimmed)) {
        jsonStr = atob(trimmed.replace(/^sanctuary-uplink:\/\//i, '').trim());
      }
      if (jsonStr.startsWith('{')) {
        const parsed = JSON.parse(jsonStr);
        if (parsed.supabase_url) {
          setPartnerSupabaseUrl?.(String(parsed.supabase_url).trim());
        }
        if (parsed.supabase_anon_key) {
          setPartnerSupabaseAnonKey?.(String(parsed.supabase_anon_key).trim());
        }
        if (parsed.name && !partnerGameTitle.trim()) {
          setPartnerGameTitle(String(parsed.name).trim());
        }
        setQuickPasteCoords('');
        useStore
          .getState()
          .pushStatus(
            t(
              'spoke_bundle_parsed_toast',
              'Uplink bundle parsed and fields populated.'
            ),
            'success'
          );
        return;
      }
    } catch {}

    const urlMatch = trimmed.match(/https:\/\/[a-z0-9-]+\.supabase\.co/i);
    const keys =
      trimmed.match(
        /(?:eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|sb_publishable_[A-Za-z0-9_-]+)/g
      ) || [];
    if (urlMatch || keys.length > 0) {
      if (urlMatch) setPartnerSupabaseUrl?.(urlMatch[0]);
      if (keys[0]) setPartnerSupabaseAnonKey?.(keys[0]);
      setQuickPasteCoords('');
      useStore
        .getState()
        .pushStatus(
          t(
            'spoke_bundle_parsed_toast',
            'Uplink bundle parsed and fields populated.'
          ),
          'success'
        );
    }
  };

  const isSpokeDbValidated = Boolean(partnerValidationReport?.is_ready);
  const isDossierFieldsComplete = Boolean(
    partnerGameTitle.trim() &&
      partnerExtensions.trim() &&
      partnerLeadContact.trim() &&
      partnerVision.trim().length >= 50
  );

  const partnerMissingReasons: string[] = React.useMemo(() => {
    const missing: string[] = [];
    if (!partnerSupabaseUrl.trim() || !partnerSupabaseAnonKey.trim()) {
      missing.push(
        t(
          'spoke_val_missing_coords',
          'Spoke Supabase URL & Publishable/Anon Key'
        )
      );
    } else if (!isSpokeDbValidated) {
      missing.push(
        t(
          'spoke_val_missing_run',
          'Live Spoke Database & RLS Validation'
        )
      );
    }
    if (!partnerGameTitle.trim()) {
      missing.push(
        t('landing_partner_game_title', 'Target Game Title & Engine')
      );
    }
    if (!partnerExtensions.trim()) {
      missing.push(
        t(
          'landing_partner_extensions',
          'Primary {Mod} File Formats / Extensions'
        )
      );
    }
    if (!partnerLeadContact.trim()) {
      missing.push(
        t(
          'landing_partner_lead_contact',
          'Lead Wayfinder Handle & Direct Contact (Discord / Email)'
        )
      );
    }
    const visLen = partnerVision.trim().length;
    if (visLen < 50) {
      missing.push(
        `${t(
          'landing_partner_vision',
          'Workspace Scope, Install Routing & Governance Plan'
        )} (${visLen}/50)`
      );
    }
    if (!partnerGate4) {
      missing.push(
        t(
          'partner_covenants_title',
          'Partners Agreement & Compliance Protocol'
        )
      );
    }
    return missing;
  }, [
    partnerSupabaseUrl,
    partnerSupabaseAnonKey,
    isSpokeDbValidated,
    partnerGate4,
    partnerGameTitle,
    partnerExtensions,
    partnerLeadContact,
    partnerVision,
    t,
  ]);

  const partnerSubmitTooltipTitle =
    partnerMissingReasons.length > 0
      ? t('form_incomplete_tooltip_title', 'Complete Required Fields to Submit')
      : t('landing_partner_submit_btn', 'Submit Partner Spoke Dossier');
  const partnerSubmitTooltipSub =
    partnerMissingReasons.length > 0
      ? `${t('form_missing_prefix', 'Missing:')} ${partnerMissingReasons.slice(0, 4).join(' • ')}${
          partnerMissingReasons.length > 4
            ? ` (+${partnerMissingReasons.length - 4})`
            : ''
        }`
      : undefined;

  const keeperMissingReasons: string[] = React.useMemo(() => {
    const missing: string[] = [];
    if (!keeperHandle.trim()) {
      missing.push(t('landing_keeper_handle_label', 'Your Name or Handle'));
    }
    if (!keeperContact.trim()) {
      missing.push(
        t('landing_keeper_contact_label', 'Direct Email or Discord')
      );
    }
    const expLen = keeperExperience.trim().length;
    if (expLen < 40) {
      missing.push(
        `${t(
          'landing_keeper_missing_exp_short',
          'Experience & Shipped Projects (40+ chars)'
        )} (${expLen}/40)`
      );
    }
    if (!keeperGate1 || !keeperGate2 || !keeperGate3) {
      missing.push(
        t('landing_keeper_missing_gates', '3 Foundry Standards Commitments')
      );
    }
    return missing;
  }, [
    keeperHandle,
    keeperContact,
    keeperExperience,
    keeperGate1,
    keeperGate2,
    keeperGate3,
    t,
  ]);

  const keeperSubmitTooltipTitle =
    keeperMissingReasons.length > 0
      ? t('form_incomplete_tooltip_title', 'Complete Required Fields to Submit')
      : t('landing_keeper_submit_btn', 'Submit Application to Sanctuary Foundry');
  const keeperSubmitTooltipSub =
    keeperMissingReasons.length > 0
      ? `${t('form_missing_prefix', 'Missing:')} ${keeperMissingReasons.join(' • ')}`
      : undefined;

  const keeperRoleOptions = React.useMemo(
    () => [
      {
        id: 'Systems & Backend Engineer (Rust / Tauri)',
        icon: t('icon_terminal', 'terminal'),
        dept: t('landing_keeper_role_systems_dept', 'Core Engineering'),
        title: t(
          'landing_keeper_role_systems_title',
          'Systems & Backend Engineer (Rust / Tauri)'
        ),
        desc: t(
          'landing_keeper_role_systems_desc',
          'Native desktop runtime, SQLite state engine, symlink/hardlink deployment, archive extraction, and Windows/macOS parity.'
        ),
      },
      {
        id: 'Frontend & Graphics Engineer (TypeScript / React / WebGL2)',
        icon: t('icon_code', 'code'),
        dept: t('landing_keeper_role_frontend_dept', 'UI & Graphics'),
        title: t(
          'landing_keeper_role_frontend_title',
          'Frontend & Graphics Engineer (TypeScript / React / WebGL2)'
        ),
        desc: t(
          'landing_keeper_role_frontend_desc',
          '3D WebGL2 Liquid Glass surfaces, Chameleon theme engine, Mobile PWA, and high-concurrency UI architecture.'
        ),
      },
      {
        id: 'Malware & Reverse-Engineering Analyst (Heuristics)',
        icon: t('icon_shield_lock', 'shield_lock'),
        dept: t('landing_keeper_role_security_dept', 'Threat Intelligence'),
        title: t(
          'landing_keeper_role_security_title',
          'Malware & Reverse-Engineering Analyst (Heuristics)'
        ),
        desc: t(
          'landing_keeper_role_security_desc',
          'Bytecode/binary inspection, Base64/hex deobfuscation, Zlib/Zstd stream analysis, and global heuristic threat signatures.'
        ),
      },
      {
        id: 'Multi-Game Schema & Tooling Architect',
        icon: t('icon_architecture', 'architecture'),
        dept: t('landing_keeper_role_schema_dept', 'Game Integration'),
        title: t(
          'landing_keeper_role_schema_title',
          'Multi-Game Schema & Tooling Architect'
        ),
        desc: t(
          'landing_keeper_role_schema_desc',
          'Mapping game folder structures, load-order engines, config formats, and authoring Master Schemas & Workbench templates.'
        ),
      },
      {
        id: 'Platform Support & Technical Triage Specialist',
        icon: t('icon_support_agent', 'support_agent'),
        dept: t('landing_keeper_role_support_dept', 'Support & Triage'),
        title: t(
          'landing_keeper_role_support_title',
          'Platform Support & Technical Triage Specialist'
        ),
        desc: t(
          'landing_keeper_role_support_desc',
          'Investigating Sanctuary OS bug reports, analyzing diagnostic logs, assisting {Citizens}, and handling direct human inquiries.'
        ),
      },
      {
        id: 'Partner Spoke Relations & Documentation Lead',
        icon: t('icon_handshake', 'handshake'),
        dept: t('landing_keeper_role_spokes_dept', 'Operations & Docs'),
        title: t(
          'landing_keeper_role_spokes_title',
          'Partner Spoke Relations & Documentation Lead'
        ),
        desc: t(
          'landing_keeper_role_spokes_desc',
          'Onboarding Partner Game Communities, verifying Spoke readiness, and authoring plain-English {Citizen} Guides & Directives.'
        ),
      },
    ],
    [t]
  );
  const selectedKeeperRole =
    keeperRoleOptions.find((r) => r.id === keeperFocus) || keeperRoleOptions[0];

  return (
    <>
      {/* =====================================================================
          DRAWER 3: PARTNER GAME SPOKE APPLICATION (UNIFIED SIDEPANEL)
         ===================================================================== */}
      <SidePanel
        isOpen={isPartnerDrawerOpen}
        onClose={() => setIsPartnerDrawerOpen(false)}
        title={t(
          'landing_partner_drawer_title',
          'Partner Game Spoke Application'
        )}
        subtitle={t(
          'landing_partner_drawer_sub',
          'New Game Workspace Qualification & Onboarding Pipeline'
        )}
        icon={t('icon_handshake', 'handshake')}
        widthClass="w-[92vw] md:w-[740px]"
        headerActions={
          <PanelHeaderGroup>
            <PanelHeaderButton
              icon={t('icon_restart_alt', 'restart_alt')}
              tooltip={t('reset', 'Reset')}
              onClick={resetPartnerFlow}
            />
            <PanelHeaderButton
              icon={
                isSubmittingPartner
                  ? t('icon_sync', 'sync')
                  : t('icon_rocket_launch', 'rocket_launch')
              }
              variant="accent"
              disabled={isSubmittingPartner || partnerMissingReasons.length > 0}
              tooltip={partnerSubmitTooltipTitle}
              tooltipSubtitle={partnerSubmitTooltipSub}
              onClick={handleSubmitPartnerApplication}
            />
          </PanelHeaderGroup>
        }
      >
        <div className="flex flex-col gap-4 pb-8">
          <SidePanelHeroCard
            icon={t('icon_handshake', 'handshake')}
            overline={t(
              'landing_partner_badge_v2',
              'OS Database & RLS Validated • External {Citizen} Test Enabled'
            )}
            title={t(
              'landing_partner_card_title',
              'Apply to Launch a Partner Game Spoke'
            )}
            description={t(
              'landing_partner_card_desc_v2',
              'Provision your community Supabase project with schema.sql and validate its 64 tables and Row-Level Security policies live. Your public coordinates allow Keepers Core to test your Spoke externally strictly as a regular {Citizen} (zero special permissions) prior to onboarding.'
            )}
            variant={isSpokeDbValidated ? 'success' : 'accent'}
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full">
              <StatBox
                label={t('spoke_val_hero_stat_lbl', 'Database & RLS Audit')}
                value={
                  isSpokeDbValidated
                    ? `${t('spoke_val_chip_passed', 'DB & RLS Verified')} (v${
                        partnerValidationReport?.schema_version || 15
                      })`
                    : t('spoke_val_stat_required', 'Validation Required')
                }
                icon={
                  isSpokeDbValidated
                    ? t('icon_verified', 'verified')
                    : t('icon_database', 'database')
                }
                iconColorClass={
                  isSpokeDbValidated
                    ? 'text-[var(--success)]'
                    : 'text-[var(--warning)]'
                }
              />
              <StatBox
                label={t('partner_agreement_title', 'Partners Agreement')}
                value={
                  partnerGate4
                    ? t('partner_covenants_agreed_badge', 'Agreed & Verified')
                    : t('partner_covenants_review_badge', 'Review Required')
                }
                icon={
                  partnerGate4
                    ? t('icon_verified', 'verified')
                    : t('icon_gavel', 'gavel')
                }
                iconColorClass={
                  partnerGate4 ? 'text-[var(--success)]' : 'text-[var(--warning)]'
                }
              />
            </div>
          </SidePanelHeroCard>

          <SidePanelFilterBar className="grid-cols-2 gap-3">
            <DashboardStatTile
              variant="filter"
              className="!w-full"
              icon={t('icon_edit_document', 'edit_document')}
              label={t('spoke_app_tab_application_over', 'Step 1–3 Dossier')}
              number={t('spoke_app_tab_application', 'Application')}
              isActive={partnerDrawerTab === 'application'}
              onClick={() => setPartnerDrawerTab('application')}
            />
            <DashboardStatTile
              variant="filter"
              className="!w-full"
              icon={t('icon_checklist', 'checklist')}
              label={t('spoke_app_tab_checklist_over', '5-Stage Roadmap')}
              number={t('spoke_app_tab_checklist', 'Onboarding Checklist')}
              isActive={partnerDrawerTab === 'checklist'}
              onClick={() => setPartnerDrawerTab('checklist')}
            />
          </SidePanelFilterBar>

          {partnerDrawerTab === 'application' ? (
            <>
              {/* STEP 1: LIVE SPOKE DATABASE, TABLES & RLS VALIDATOR (REPLACES SELF-ATTESTATION CHECKBOXES) */}
              <UniversalGroup
                title={t(
                  'spoke_app_step1_db_val_title',
                  'Step 1 • Provision & Validate Spoke Database (Tables & RLS)'
                )}
                icon={t('icon_database', 'database')}
                headerAction={
                  canSimulateTestApplication && onLoadSandboxTestApplication ? (
                    <ActionButton
                      variant={isSandboxSimulationMode ? 'accent' : 'glass'}
                      icon={t('icon_science', 'science')}
                      label={
                        isSandboxSimulationMode
                          ? t(
                              'spoke_sandbox_sim_active_btn',
                              'Test Spoke Loaded'
                            )
                          : t(
                              'spoke_sandbox_sim_load_btn',
                              'Load Test Spoke (Sandbox)'
                            )
                      }
                      onClick={onLoadSandboxTestApplication}
                      className="!px-2.5 !py-1 !text-[10px]"
                    />
                  ) : undefined
                }
              >
                <p className="text-xs text-[var(--subtext)] leading-relaxed m-0 no-text-case">
                  {t(
                    'spoke_app_step1_db_val_desc',
                    'Create your community Supabase project, copy and run Full schema.sql Bootstrap in your SQL Editor, then paste your public Project URL and Publishable/Anon Key below. Never paste secret service_role keys or spk_gw_... tokens here—Keepers connect strictly as an external {Citizen} user prior to onboarding.'
                  )}
                </p>

                {isSandboxSimulationMode && (
                  <div className="p-3 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--accent)_30%,transparent)] flex items-center gap-2.5 text-xs text-[var(--accent)] font-bold">
                    <span className="material-symbols-outlined !text-[16px] shrink-0">
                      {t('icon_science', 'science')}
                    </span>
                    <span className="leading-relaxed">
                      {t(
                        'spoke_sandbox_sim_banner',
                        'Keeper Sandbox Simulation Mode Active — Runs the real live v15 table & RLS validator against existing test coordinates (bypassing duplicate-URL locks and submission cooldowns) so you can preview the full application & checklist UX.'
                      )}
                    </span>
                  </div>
                )}

            <UniversalInput
              label={t(
                'spoke_quick_bundle_label',
                'Quick-Paste Uplink Bundle / Credentials'
              )}
              value={quickPasteCoords}
              onChange={handleQuickPasteApplicantCoords}
              placeholder={t(
                'spoke_app_quick_paste_public_ph',
                'Optional: paste a SANCTUARY-UPLINK:// public bundle or raw Supabase URL & Publishable/Anon Key...'
              )}
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <UniversalInput
                label={`${t('ui_supabase_url', 'Supabase Project URL')} *`}
                value={partnerSupabaseUrl}
                onChange={(v) => setPartnerSupabaseUrl?.(v)}
                placeholder={t('ui_supabase_url', 'https://xyz.supabase.co')}
              />
              <UniversalInput
                label={`${t(
                  'ui_supabase_key',
                  'Supabase Publishable / Anon Key'
                )} *`}
                value={partnerSupabaseAnonKey}
                onChange={(v) => setPartnerSupabaseAnonKey?.(v)}
                placeholder={t(
                  'ui_supabase_key',
                  'sb_publishable_... or eyJ...'
                )}
              />
            </div>

            <SpokeApplicationValidationCard
              validation={partnerValidationReport || null}
              isValidating={isValidatingPartnerDb}
              validationError={partnerValidationError}
              supabaseUrl={partnerSupabaseUrl}
              canValidate={Boolean(
                partnerSupabaseUrl.trim() && partnerSupabaseAnonKey.trim()
              )}
              onValidate={() => onValidatePartnerDatabase?.()}
              onCopyBootstrapSql={() => {
                navigator.clipboard.writeText(getFullSpokeBootstrapSql());
                useStore
                  .getState()
                  .pushStatus(
                    t(
                      'spoke_bootstrap_sql_copied_toast',
                      'Full Spoke schema.sql bootstrap script copied to clipboard.'
                    ),
                    'success'
                  );
              }}
            />
          </UniversalGroup>

          {/* STEP 2: GAME WORKSPACE & GOVERNANCE DOSSIER */}
          <UniversalGroup
            title={t(
              'spoke_app_step2_dossier_title',
              'Step 2 • Game Workspace & Governance Dossier'
            )}
            icon={t('icon_sports_esports', 'sports_esports')}
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <UniversalInput
                label={`${t('landing_partner_game_title', 'Target Game Title & Engine')} *`}
                value={partnerGameTitle}
                onChange={setPartnerGameTitle}
                placeholder={t(
                  'landing_partner_game_title_ph',
                  'e.g. Fallout 4 (Creation Engine) / Terraria (tModLoader)'
                )}
              />
              <UniversalInput
                label={`${t('landing_partner_extensions', 'Primary {Mod} File Formats / Extensions')} *`}
                value={partnerExtensions}
                onChange={setPartnerExtensions}
                placeholder={t(
                  'landing_partner_extensions_ph',
                  'e.g. .bin, .dat, .dll, .ini, .zip'
                )}
              />
              <UniversalInput
                label={`${t('landing_partner_lead_contact', 'Lead Wayfinder Handle & Direct Contact (Discord / Email)')} *`}
                value={partnerLeadContact}
                onChange={setPartnerLeadContact}
                placeholder={t(
                  'landing_partner_lead_contact_ph',
                  'e.g. @wayfinder (Discord) & lead@community.org'
                )}
              />
              <UniversalInput
                label={t(
                  'landing_partner_community_url',
                  'Existing Community, Forum, or GitHub URL'
                )}
                value={partnerCommunityUrl}
                onChange={setPartnerCommunityUrl}
                placeholder={t(
                  'landing_partner_community_url_ph',
                  'https://discord.gg/... or https://github.com/...'
                )}
              />
            </div>

            <div className="flex flex-col justify-end gap-1.5">
              <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-75 px-1 leading-tight">
                {t(
                  'landing_partner_team_size',
                  'Active Moderation / Architect Team Size'
                )}
              </label>
              <CustomDropdown
                disableTint={true}
                value={partnerTeamSize}
                onChange={(v: string[]) =>
                  setPartnerTeamSize(v[0] || '2-3 Moderators / Architects')
                }
                options={[
                  {
                    id: 'Solo Founder (Recruiting Team)',
                    label: t(
                      'landing_partner_team_solo',
                      'Solo Founder (Recruiting Team)'
                    ),
                  },
                  {
                    id: '2-3 Moderators / Architects',
                    label: t(
                      'landing_partner_team_small',
                      '2–3 Moderators / Architects'
                    ),
                  },
                  {
                    id: '4-10 Established Staff',
                    label: t(
                      'landing_partner_team_medium',
                      '4–10 Established Staff'
                    ),
                  },
                  {
                    id: '10+ Large Community Staff',
                    label: t(
                      'landing_partner_team_large',
                      '10+ Large Community Staff'
                    ),
                  },
                ]}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2 px-1">
                <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-75 leading-tight">
                  {`${t('landing_partner_vision', 'Workspace Scope, Install Routing & Governance Plan')} *`}
                </label>
                <span
                  className={`text-[10px] font-mono font-bold shrink-0 ${
                    partnerVision.trim().length >= 50
                      ? 'text-[var(--success)]'
                      : 'text-[var(--warning)]'
                  }`}
                >
                  {`${partnerVision.trim().length} / 50+ ${t('landing_partner_min_chars_hint', 'Minimum 50 characters required')}`}
                </span>
              </div>
              <UniversalTextArea
                value={partnerVision}
                onChange={setPartnerVision}
                placeholder={t(
                  'landing_partner_vision_ph',
                  'Describe how mods are installed for this game, your existing community or tooling experience, and how your team plans to curate and verify {Mods}...'
                )}
                className="min-h-[150px] sm:min-h-[170px]"
              />
            </div>
          </UniversalGroup>

          {/* STEP 3: PARTNERS AGREEMENT & COMPLIANCE PROTOCOL */}
          <UniversalGroup
            title={t(
              'spoke_app_step3_covenants_title',
              'Step 3 • Partners Agreement & Compliance Protocol'
            )}
            icon={t('icon_gavel', 'gavel')}
          >
            <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col gap-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined !text-[18px] text-[var(--accent)]">
                    {t('icon_gavel', 'gavel')}
                  </span>
                  <span className="text-xs font-black uppercase tracking-wider text-[var(--text)]">
                    {t(
                      'partner_covenants_title',
                      'Partners Agreement & Compliance Protocol'
                    )}
                  </span>
                </div>
                <span
                  className={`text-[10px] font-black uppercase tracking-widest px-2.5 py-0.5 rounded-lg glass-surface border bg-transparent flex items-center gap-1 ${
                    partnerGate4
                      ? 'border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--success)]'
                      : 'border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--warning)]'
                  }`}
                >
                  <span className="material-symbols-outlined !text-[12px]">
                    {partnerGate4
                      ? t('icon_verified', 'verified')
                      : t('icon_menu_book', 'menu_book')}
                  </span>
                  <span>
                    {partnerGate4
                      ? t('partner_covenants_agreed_badge', 'Agreed & Verified')
                      : t('partner_covenants_review_badge', 'Review Required')}
                  </span>
                </span>
              </div>

              <p className="text-[11px] text-[var(--subtext)] opacity-85 leading-relaxed m-0 no-text-case">
                {t(
                  'partner_covenants_desc',
                  'Inspect the binding Sanctuary OS Partners Agreement and Compliance Protocol governing Spoke sovereignty, 0% non-custodial donations, heuristic malware enforcement, and cryptographic {mod} integrity.'
                )}
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setReviewedPartnersDoc(true);
                    setActivePartnerCovenant('PartnersAgreement');
                  }}
                  className={`p-3.5 rounded-2xl glass-panel border text-left flex flex-col gap-2 cursor-pointer transition-all group ${
                    reviewedPartnersDoc || partnerGate4
                      ? 'border-[color-mix(in_srgb,var(--text)_18%,transparent)] hover:border-[var(--success)]'
                      : 'border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[var(--accent)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 w-full">
                    <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-[var(--accent)] flex items-center gap-1.5">
                      <span className="material-symbols-outlined !text-[15px]">
                        {t('icon_handshake', 'handshake')}
                      </span>
                      <span>
                        {t('partner_agreement_badge', 'Spoke Charter')}
                      </span>
                    </span>
                    <span
                      className={`text-[9px] font-black uppercase tracking-widest px-2 py-0.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-transparent flex items-center gap-1 ${
                        reviewedPartnersDoc || partnerGate4
                          ? 'text-[var(--success)]'
                          : 'text-[var(--accent)]'
                      }`}
                    >
                      <span className="material-symbols-outlined !text-[11px]">
                        {reviewedPartnersDoc || partnerGate4
                          ? t('icon_check_circle', 'check_circle')
                          : t('icon_open_in_new', 'open_in_new')}
                      </span>
                      <span>
                        {reviewedPartnersDoc || partnerGate4
                          ? t('verified', 'Verified')
                          : t('btn_view', 'View')}
                      </span>
                    </span>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <span className="text-xs font-black text-[var(--text)] group-hover:text-[var(--accent)] transition-colors">
                      {t('partner_agreement_title', 'Partners Agreement')}
                    </span>
                    <span className="text-[10px] font-mono text-[var(--subtext)] opacity-80 leading-relaxed">
                      {t(
                        'partner_agreement_desc',
                        'Bilateral Sovereignty (Cut the Cord), 0% non-custodial donations, Spoke maintenance duties, and brand boundaries.'
                      )}
                    </span>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setReviewedComplianceDoc(true);
                    setActivePartnerCovenant('ComplianceProtocol');
                  }}
                  className={`p-3.5 rounded-2xl glass-panel border text-left flex flex-col gap-2 cursor-pointer transition-all group ${
                    reviewedComplianceDoc || partnerGate4
                      ? 'border-[color-mix(in_srgb,var(--text)_18%,transparent)] hover:border-[var(--success)]'
                      : 'border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[var(--accent)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 w-full">
                    <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-[var(--accent)] flex items-center gap-1.5">
                      <span className="material-symbols-outlined !text-[15px]">
                        {t('icon_verified_user', 'verified_user')}
                      </span>
                      <span>
                        {t('compliance_protocol_badge', 'Safety & Privacy')}
                      </span>
                    </span>
                    <span
                      className={`text-[9px] font-black uppercase tracking-widest px-2 py-0.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-transparent flex items-center gap-1 ${
                        reviewedComplianceDoc || partnerGate4
                          ? 'text-[var(--success)]'
                          : 'text-[var(--accent)]'
                      }`}
                    >
                      <span className="material-symbols-outlined !text-[11px]">
                        {reviewedComplianceDoc || partnerGate4
                          ? t('icon_check_circle', 'check_circle')
                          : t('icon_open_in_new', 'open_in_new')}
                      </span>
                      <span>
                        {reviewedComplianceDoc || partnerGate4
                          ? t('verified', 'Verified')
                          : t('btn_view', 'View')}
                      </span>
                    </span>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <span className="text-xs font-black text-[var(--text)] group-hover:text-[var(--accent)] transition-colors">
                      {t('compliance_protocol_title', 'Compliance Protocol')}
                    </span>
                    <span className="text-[10px] font-mono text-[var(--subtext)] opacity-80 leading-relaxed">
                      {t(
                        'compliance_protocol_desc',
                        'Zero-malware enforcement, SHA-256 {mod} verification, DMCA takedown compliance, and GDPR/CCPA privacy standards.'
                      )}
                    </span>
                  </div>
                </button>
              </div>

              <SidePanelPillToggle
                label={t(
                  'partner_covenants_agree_label',
                  'I have read and agree to the Partners Agreement & Compliance Protocol'
                )}
                description={t(
                  'partner_covenants_agree_desc',
                  'Required before continuing: Review and accept both the Sanctuary OS Partners Agreement and Compliance Protocol to unlock and submit the Spoke application dossier.'
                )}
                icon={t('icon_verified', 'verified')}
                checked={partnerGate4}
                onChange={(nextVal: boolean) => {
                  setPartnerGate4(nextVal);
                  if (nextVal) {
                    setReviewedPartnersDoc(true);
                    setReviewedComplianceDoc(true);
                  }
                }}
              />
            </div>
          </UniversalGroup>

              <ActionButton
                variant="primary"
                className="w-full"
                icon={
                  isSubmittingPartner
                    ? t('icon_sync', 'sync')
                    : t('icon_rocket_launch', 'rocket_launch')
                }
                label={
                  isSubmittingPartner
                    ? t('btn_submitting', 'Submitting...')
                    : t(
                        'landing_partner_submit_btn',
                        'Submit Partner Spoke Dossier'
                      )
                }
                onClick={handleSubmitPartnerApplication}
                disabled={isSubmittingPartner || partnerMissingReasons.length > 0}
                tooltip={partnerSubmitTooltipTitle}
                tooltipSubtitle={partnerSubmitTooltipSub}
              />
            </>
          ) : (
            <div className="flex flex-col gap-4">
              <PartnerOnboardingChecklistCard
                viewerRole="applicant"
                draftState={{
                  hasValidatedDb: isSpokeDbValidated,
                  hasAcceptedCovenants: partnerGate4,
                  hasCompletedDossier: isDossierFieldsComplete,
                  validationReport: partnerValidationReport,
                }}
              />
              <ActionButton
                variant="glass"
                className="w-full justify-center"
                icon={t('icon_arrow_back', 'arrow_back')}
                label={t(
                  'spoke_app_back_to_application_btn',
                  'Return to Application Form'
                )}
                onClick={() => setPartnerDrawerTab('application')}
              />
            </div>
          )}
        </div>
      </SidePanel>

      {/* =====================================================================
          DRAWER 3B: STACKED PARTNER SPOKE COVENANTS PANEL (2 TABS)
         ===================================================================== */}
      <SidePanel
        isOpen={!!activePartnerCovenant}
        onClose={() => setActivePartnerCovenant(null)}
        icon={
          activePartnerCovenant === 'ComplianceProtocol'
            ? t('icon_verified_user', 'verified_user')
            : t('icon_handshake', 'handshake')
        }
        iconColorClass="text-[var(--accent)]"
        title={
          activePartnerCovenant === 'ComplianceProtocol'
            ? syncedCovenantDocs.ComplianceProtocol?.title ||
            CANONICAL_LEGAL_DOCS.ComplianceProtocol.title
            : syncedCovenantDocs.PartnersAgreement?.title ||
            CANONICAL_LEGAL_DOCS.PartnersAgreement.title
        }
        subtitle={t(
          'partner_covenants_subtitle',
          'Spoke Governance, Anti-Malware & Bilateral Sovereignty Covenants'
        )}
        widthClass="w-[90vw] md:w-[760px]"
        headerActions={
          <PanelHeaderGroup>
            <PanelHeaderButton
              icon={t('icon_check_circle', 'check_circle')}
              tooltip={t(
                'partner_covenants_agree_btn',
                'Agree to Both Covenants & Continue'
              )}
              variant="accent"
              onClick={() => {
                setReviewedPartnersDoc(true);
                setReviewedComplianceDoc(true);
                setPartnerGate4(true);
                setActivePartnerCovenant(null);
              }}
            />
            <PanelHeaderButton
              icon={t('icon_dashboard', 'dashboard')}
              tooltip={t('tab_visual', 'Visual')}
              onClick={() => setCovenantViewMode('ui')}
              variant={covenantViewMode === 'ui' ? 'accent' : 'default'}
            />
            <PanelHeaderButton
              icon={t('icon_menu_book', 'menu_book')}
              tooltip={t('btn_post', 'Post')}
              onClick={() => setCovenantViewMode('normal')}
              variant={covenantViewMode === 'normal' ? 'accent' : 'default'}
            />
          </PanelHeaderGroup>
        }
      >
        <div className="flex flex-col gap-5 mt-2 relative z-10 w-full pb-8">
          <SidePanelFilterBar className="sm:grid-cols-2 gap-3">
            <DashboardStatTile
              variant="filter"
              className="!w-full"
              icon={t('icon_handshake', 'handshake')}
              label={`V${stableVersion} • ${t(
                'partner_agreement_badge',
                'Spoke Charter'
              )}`}
              number={t('partner_agreement_title', 'Partners Agreement')}
              isActive={activePartnerCovenant === 'PartnersAgreement'}
              onClick={() => {
                setReviewedPartnersDoc(true);
                setActivePartnerCovenant('PartnersAgreement');
              }}
            />
            <DashboardStatTile
              variant="filter"
              className="!w-full"
              icon={t('icon_verified_user', 'verified_user')}
              label={`V${stableVersion} • ${t(
                'compliance_protocol_badge',
                'Safety & Privacy'
              )}`}
              number={t('compliance_protocol_title', 'Compliance Protocol')}
              isActive={activePartnerCovenant === 'ComplianceProtocol'}
              onClick={() => {
                setReviewedComplianceDoc(true);
                setActivePartnerCovenant('ComplianceProtocol');
              }}
            />
          </SidePanelFilterBar>

          <SidePanelHeroCard
            icon={
              activePartnerCovenant === 'ComplianceProtocol'
                ? t('icon_verified_user', 'verified_user')
                : t('icon_handshake', 'handshake')
            }
            overline={t(
              'partner_covenants_subtitle',
              'Spoke Governance, Anti-Malware & Bilateral Sovereignty Covenants'
            )}
            title={
              activePartnerCovenant === 'ComplianceProtocol'
                ? syncedCovenantDocs.ComplianceProtocol?.title ||
                CANONICAL_LEGAL_DOCS.ComplianceProtocol.title
                : syncedCovenantDocs.PartnersAgreement?.title ||
                CANONICAL_LEGAL_DOCS.PartnersAgreement.title
            }
            description={
              activePartnerCovenant === 'ComplianceProtocol'
                ? t(
                  'compliance_protocol_desc',
                  'Zero-malware enforcement, SHA-256 {mod} verification, DMCA takedown compliance, and GDPR/CCPA privacy standards.'
                )
                : t(
                  'partner_agreement_desc',
                  'Bilateral Sovereignty (Cut the Cord), 0% non-custodial donations, Spoke maintenance duties, and brand boundaries.'
                )
            }
            badge={
              activePartnerCovenant === 'ComplianceProtocol'
                ? `V${stableVersion} • ${t(
                  'compliance_protocol_badge',
                  'Safety & Privacy'
                )}`
                : `V${stableVersion} • ${t(
                  'partner_agreement_badge',
                  'Spoke Charter'
                )}`
            }
            badgeIcon={t('icon_verified', 'verified')}
            variant="accent"
          >
            <LegalDocVersionInfoBlock
              content={
                activePartnerCovenant === 'ComplianceProtocol'
                  ? syncedCovenantDocs.ComplianceProtocol?.content ||
                    CANONICAL_LEGAL_DOCS.ComplianceProtocol.bundledContent
                  : syncedCovenantDocs.PartnersAgreement?.content ||
                    CANONICAL_LEGAL_DOCS.PartnersAgreement.bundledContent
              }
              updatedAt={
                activePartnerCovenant === 'ComplianceProtocol'
                  ? syncedCovenantDocs.ComplianceProtocol?.updated_at
                  : syncedCovenantDocs.PartnersAgreement?.updated_at
              }
            />
          </SidePanelHeroCard>

          <UniversalGroup
            title={
              activePartnerCovenant === 'ComplianceProtocol'
                ? syncedCovenantDocs.ComplianceProtocol?.title ||
                CANONICAL_LEGAL_DOCS.ComplianceProtocol.title
                : syncedCovenantDocs.PartnersAgreement?.title ||
                CANONICAL_LEGAL_DOCS.PartnersAgreement.title
            }
            icon={t('icon_description', 'description')}
          >
            {(() => {
              const activeBody =
                activePartnerCovenant === 'ComplianceProtocol'
                  ? syncedCovenantDocs.ComplianceProtocol?.content ||
                  CANONICAL_LEGAL_DOCS.ComplianceProtocol.bundledContent
                  : syncedCovenantDocs.PartnersAgreement?.content ||
                  CANONICAL_LEGAL_DOCS.PartnersAgreement.bundledContent;
              return covenantViewMode === 'ui' ? (
                <StructuredReleaseNotesView
                  content={activeBody}
                  hideIntro={true}
                  tabbedSections={true}
                />
              ) : (
                <div className="glass-panel rounded-3xl p-5 sm:p-6 prose prose-invert max-w-none text-[var(--text)]">
                  <MarkdownRenderer
                    content={cleanPostBodyForViewer(activeBody)}
                  />
                </div>
              );
            })()}
          </UniversalGroup>
        </div>
      </SidePanel>

      {/* =====================================================================
          DRAWER 3D: APPLY TO SANCTUARY FOUNDRY SIDEPANEL (UNIFIED SIDEPANEL)
         ===================================================================== */}
      <SidePanel
        isOpen={isKeeperAppDrawerOpen}
        onClose={() => setIsKeeperAppDrawerOpen(false)}
        title={t('landing_keeper_drawer_title', 'Apply to Sanctuary Foundry')}
        subtitle={t(
          'landing_keeper_drawer_sub',
          'Sanctuary Foundry Organization • Open Keeper Roles & Technical Application'
        )}
        icon={t('icon_admin_panel_settings', 'admin_panel_settings')}
        widthClass="w-[92vw] md:w-[740px]"
        headerActions={
          <PanelHeaderGroup>
            <PanelHeaderButton
              icon={t('icon_restart_alt', 'restart_alt')}
              tooltip={t('reset', 'Reset')}
              onClick={resetKeeperFlow}
            />
            <PanelHeaderButton
              icon={
                isSubmittingKeeper
                  ? t('icon_sync', 'sync')
                  : t('icon_rocket_launch', 'rocket_launch')
              }
              variant="accent"
              disabled={isSubmittingKeeper || keeperMissingReasons.length > 0}
              tooltip={keeperSubmitTooltipTitle}
              tooltipSubtitle={keeperSubmitTooltipSub}
              onClick={handleSubmitKeeperApplication}
            />
          </PanelHeaderGroup>
        }
      >
        <div className="flex flex-col gap-4 pb-8">
          <SidePanelHeroCard
            icon={t('icon_admin_panel_settings', 'admin_panel_settings')}
            overline={t(
              'landing_keeper_apply_overline',
              'Sanctuary Foundry • Open Positions'
            )}
            title={t(
              'landing_keeper_apply_title',
              'Apply to Sanctuary Foundry'
            )}
            description={t(
              'landing_keeper_apply_desc',
              'Apply to join Sanctuary Foundry as a Keeper—building Sanctuary OS, authoring multi-game Master Schemas, analyzing malware heuristics, or handling direct human support in Keepers Core.'
            )}
            variant="accent"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full">
              <StatBox
                label={t('landing_keeper_focus_label', 'Open Position / Role')}
                value={keeperFocus}
                icon={t('icon_work', 'work')}
                iconColorClass="text-[var(--accent)]"
              />
              <StatBox
                label={t(
                  'landing_keeper_availability_label',
                  'Weekly Availability'
                )}
                value={keeperAvailability}
                icon={t('icon_schedule', 'schedule')}
                iconColorClass="text-[var(--success)]"
              />
            </div>
          </SidePanelHeroCard>

          <UniversalGroup
            title={t('landing_keeper_group_role', 'Role & Availability')}
            icon={t('icon_work', 'work')}
          >
            <div className="flex flex-col gap-1.5">
              <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-75 px-1 leading-tight">
                {t('landing_keeper_focus_label', 'Open Position / Role')}
              </label>
              <CustomDropdown
                disableTint={true}
                value={keeperFocus}
                onChange={(v: string[]) =>
                  setKeeperFocus(v[0] || keeperRoleOptions[0].id)
                }
                options={keeperRoleOptions.map((r) => ({
                  id: r.id,
                  label: r.title,
                }))}
              />
            </div>

            {selectedKeeperRole && (
              <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-start gap-3">
                <div className="w-9 h-9 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] flex items-center justify-center shrink-0 text-[var(--accent)]">
                  <span className="material-symbols-outlined !text-[18px]">
                    {selectedKeeperRole.icon}
                  </span>
                </div>
                <div className="flex flex-col gap-1 min-w-0 flex-1 no-text-case">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-black text-[var(--text)] truncate">
                      {selectedKeeperRole.title}
                    </span>
                    <span className="px-2 py-0.5 rounded-lg bg-transparent glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--accent)] text-[9px] font-black uppercase tracking-wider shrink-0">
                      {selectedKeeperRole.dept}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--subtext)] leading-relaxed m-0">
                    {selectedKeeperRole.desc}
                  </p>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="flex flex-col justify-end gap-1.5">
                <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-75 px-1 leading-tight">
                  {t(
                    'landing_keeper_availability_label',
                    'Weekly Availability'
                  )}
                </label>
                <CustomDropdown
                  disableTint={true}
                  value={keeperAvailability}
                  onChange={(v: string[]) =>
                    setKeeperAvailability(v[0] || 'Part-Time (5–15 hrs/wk)')
                  }
                  options={[
                    {
                      id: 'Core Team (15+ hrs/wk)',
                      label: t(
                        'landing_keeper_avail_core',
                        'Core Team (15+ hrs/wk)'
                      ),
                    },
                    {
                      id: 'Part-Time (5–15 hrs/wk)',
                      label: t(
                        'landing_keeper_avail_part',
                        'Part-Time (5–15 hrs/wk)'
                      ),
                    },
                    {
                      id: 'Advisory / Triage (2–5 hrs/wk)',
                      label: t(
                        'landing_keeper_avail_advisory',
                        'Advisory / Triage (2–5 hrs/wk)'
                      ),
                    },
                  ]}
                />
              </div>

              <div className="flex flex-col justify-end gap-1.5">
                <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-75 px-1 leading-tight">
                  {t(
                    'landing_keeper_exp_level_label',
                    'Experience Level & Background'
                  )}
                </label>
                <CustomDropdown
                  disableTint={true}
                  value={keeperExperienceLevel}
                  onChange={(v: string[]) =>
                    setKeeperExperienceLevel(v[0] || 'Mid-Level (2–5 Years)')
                  }
                  options={[
                    {
                      id: 'Senior / Lead (5+ Years)',
                      label: t(
                        'landing_keeper_level_senior',
                        'Senior / Lead (5+ Years)'
                      ),
                    },
                    {
                      id: 'Mid-Level (2–5 Years)',
                      label: t(
                        'landing_keeper_level_mid',
                        'Mid-Level (2–5 Years)'
                      ),
                    },
                    {
                      id: 'Indie Tool / Mod Creator',
                      label: t(
                        'landing_keeper_level_indie',
                        'Indie Tool / {Mod} Creator'
                      ),
                    },
                    {
                      id: 'Support, QA & Operations',
                      label: t(
                        'landing_keeper_level_ops',
                        'Support, QA & Operations'
                      ),
                    },
                  ]}
                />
              </div>
            </div>
          </UniversalGroup>

          <UniversalGroup
            title={t(
              'landing_keeper_group_profile',
              'Applicant Profile & Technical Stack'
            )}
            icon={t('icon_badge', 'badge')}
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <UniversalInput
                label={`${t('landing_keeper_handle_label', 'Your Name or Handle')} *`}
                value={keeperHandle}
                onChange={setKeeperHandle}
                placeholder="@handle"
              />
              <UniversalInput
                label={`${t('landing_keeper_contact_label', 'Direct Email or Discord')} *`}
                value={keeperContact}
                onChange={setKeeperContact}
                placeholder="you@example.com"
              />
              <UniversalInput
                label={t(
                  'landing_keeper_portfolio_label',
                  'GitHub, Portfolio, or Profile URL'
                )}
                value={keeperPortfolio}
                onChange={setKeeperPortfolio}
                placeholder="https://github.com/..."
              />
              <div className="flex flex-col justify-end gap-1.5">
                <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-75 px-1 leading-tight">
                  {t(
                    'landing_keeper_tz_label',
                    'Primary Timezone / Region'
                  )}
                </label>
                <CustomDropdown
                  disableTint={true}
                  value={keeperTimezone}
                  onChange={(v: string[]) =>
                    setKeeperTimezone(v[0] || 'Americas (UTC-8 to UTC-3)')
                  }
                  options={[
                    {
                      id: 'Americas (UTC-8 to UTC-3)',
                      label: t(
                        'landing_keeper_tz_americas',
                        'Americas (UTC-8 to UTC-3)'
                      ),
                    },
                    {
                      id: 'Europe / UK / Africa (UTC+0 to UTC+3)',
                      label: t(
                        'landing_keeper_tz_emea',
                        'Europe / UK / Africa (UTC+0 to UTC+3)'
                      ),
                    },
                    {
                      id: 'Asia-Pacific / Oceania (UTC+5 to UTC+12)',
                      label: t(
                        'landing_keeper_tz_apac',
                        'Asia-Pacific / Oceania (UTC+5 to UTC+12)'
                      ),
                    },
                    {
                      id: 'Flexible / Global Async',
                      label: t(
                        'landing_keeper_tz_flex',
                        'Flexible / Global Async'
                      ),
                    },
                  ]}
                />
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-75 px-1 leading-tight">
                {t(
                  'landing_keeper_skills_label',
                  'Technical Stack & Core Domains (Select All That Apply)'
                )}
              </label>
              <div className="flex flex-wrap gap-2">
                {[
                  {
                    id: 'Rust',
                    icon: t('icon_terminal', 'terminal'),
                    label: t('landing_keeper_skill_rust', 'Rust'),
                  },
                  {
                    id: 'TypeScript / React',
                    icon: t('icon_code', 'code'),
                    label: t(
                      'landing_keeper_skill_ts',
                      'TypeScript / React'
                    ),
                  },
                  {
                    id: 'Tauri / Desktop',
                    icon: t('icon_desktop_windows', 'desktop_windows'),
                    label: t(
                      'landing_keeper_skill_tauri',
                      'Tauri / Desktop'
                    ),
                  },
                  {
                    id: 'SQL / Supabase',
                    icon: t('icon_database', 'database'),
                    label: t(
                      'landing_keeper_skill_sql',
                      'SQL / Supabase'
                    ),
                  },
                  {
                    id: 'WebGL2 / Shaders',
                    icon: t('icon_blur_on', 'blur_on'),
                    label: t(
                      'landing_keeper_skill_webgl',
                      'WebGL2 / Shaders'
                    ),
                  },
                  {
                    id: 'Reverse Engineering',
                    icon: t('icon_shield_lock', 'shield_lock'),
                    label: t(
                      'landing_keeper_skill_rev',
                      'Reverse Engineering'
                    ),
                  },
                  {
                    id: 'Python / Bytecode',
                    icon: t('icon_memory', 'memory'),
                    label: t(
                      'landing_keeper_skill_python',
                      'Python / Bytecode'
                    ),
                  },
                  {
                    id: 'Game Schema Design',
                    icon: t('icon_architecture', 'architecture'),
                    label: t(
                      'landing_keeper_skill_schema',
                      'Game Schema Design'
                    ),
                  },
                  {
                    id: 'QA & Log Triage',
                    icon: t('icon_bug_report', 'bug_report'),
                    label: t(
                      'landing_keeper_skill_qa',
                      'QA & Log Triage'
                    ),
                  },
                  {
                    id: 'Technical Writing',
                    icon: t('icon_menu_book', 'menu_book'),
                    label: t(
                      'landing_keeper_skill_docs',
                      'Technical Writing'
                    ),
                  },
                ].map((skill) => {
                  const selected = keeperSkills.includes(skill.id);
                  return (
                    <button
                      key={skill.id}
                      type="button"
                      onClick={() => {
                        if (selected) {
                          setKeeperSkills(
                            keeperSkills.filter((s) => s !== skill.id)
                          );
                        } else {
                          setKeeperSkills([...keeperSkills, skill.id]);
                        }
                      }}
                      className={`inline-flex items-center gap-2 px-3 py-2 rounded-xl border text-[11px] font-bold transition-all cursor-pointer ${
                        selected
                          ? 'bg-[color-mix(in_srgb,var(--text)_14%,transparent)] border-[color-mix(in_srgb,var(--text)_26%,transparent)] text-[var(--text)] shadow-sm'
                          : 'glass-surface border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-[var(--subtext)] opacity-60 hover:opacity-100 hover:text-[var(--text)]'
                      }`}
                    >
                      <span
                        className={`material-symbols-outlined !text-[15px] ${
                          selected
                            ? 'text-[var(--accent)]'
                            : 'text-[var(--subtext)] opacity-70'
                        }`}
                      >
                        {selected
                          ? t('icon_check_circle', 'check_circle')
                          : skill.icon}
                      </span>
                      <span>{skill.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2 px-1">
                <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-75 leading-tight">
                  {`${t(
                    'landing_keeper_exp_label',
                    'Shipped Projects, Technical Background & Relevant Experience (Min 40 chars)'
                  )} *`}
                </label>
                <span
                  className={`text-[10px] font-mono font-bold shrink-0 ${
                    keeperExperience.trim().length >= 40
                      ? 'text-[var(--success)]'
                      : 'text-[var(--warning)]'
                  }`}
                >
                  {`${keeperExperience.trim().length} / 40+`}
                </span>
              </div>
              <UniversalTextArea
                value={keeperExperience}
                onChange={setKeeperExperience}
                placeholder={t(
                  'landing_keeper_exp_ph',
                  'Share shipped projects, GitHub repos, reverse-engineering or modding tool work, support/triage experience, or systems you have built...'
                )}
                className="min-h-[160px] sm:min-h-[180px]"
              />
            </div>

            <UniversalTextArea
              label={t(
                'landing_keeper_motivation_label',
                'Role Approach / Why Sanctuary Foundry (Optional)'
              )}
              value={keeperMotivation}
              onChange={setKeeperMotivation}
              placeholder={t(
                'landing_keeper_motivation_ph',
                'What would you focus on first in this role at Sanctuary Foundry, or what part of Sanctuary OS excites you most?'
              )}
            />
          </UniversalGroup>

          <UniversalGroup
            title={t(
              'landing_keeper_group_standards',
              'Foundry Standards & Commitments'
            )}
            icon={t('icon_verified_user', 'verified_user')}
          >
            <div className="flex flex-col gap-2.5">
              <SidePanelPillToggle
                label={t(
                  'landing_keeper_gate_1_title',
                  'Sanctuary Foundry Organization & Keeper Role'
                )}
                description={t(
                  'landing_keeper_gate_1_desc',
                  'I understand I am applying to Sanctuary Foundry to serve as a Keeper—working on Sanctuary OS engineering, malware heuristics, schemas, or platform support in Keepers Core.'
                )}
                icon={t(
                  'icon_admin_panel_settings',
                  'admin_panel_settings'
                )}
                checked={keeperGate1}
                onChange={setKeeperGate1}
              />
              <SidePanelPillToggle
                label={t(
                  'landing_keeper_gate_2_title',
                  'Zero-Trust FIDO2 Passkey & Anti-Malware Integrity'
                )}
                description={t(
                  'landing_keeper_gate_2_desc',
                  'I commit to hardware-backed FIDO2 Passkey authentication, impartial heuristic malware analysis, and append-only audit log transparency across Keepers Core.'
                )}
                icon={t('icon_shield_lock', 'shield_lock')}
                checked={keeperGate2}
                onChange={setKeeperGate2}
              />
              <SidePanelPillToggle
                label={t(
                  'landing_keeper_gate_3_title',
                  'Human-First Support & Zero-PII Privacy Standard'
                )}
                description={t(
                  'landing_keeper_gate_3_desc',
                  'I will handle {Citizen} support tickets, bug diagnostics, and Partner Spoke applications with genuine human care and zero tolerance for data harvesting.'
                )}
                icon={t('icon_verified_user', 'verified_user')}
                checked={keeperGate3}
                onChange={setKeeperGate3}
              />
            </div>
          </UniversalGroup>

          <ActionButton
            variant="primary"
            className="w-full"
            icon={
              isSubmittingKeeper
                ? t('icon_sync', 'sync')
                : t('icon_rocket_launch', 'rocket_launch')
            }
            label={
              isSubmittingKeeper
                ? t('btn_submitting', 'Submitting...')
                : t(
                    'landing_keeper_submit_btn',
                    'Submit Application to Sanctuary Foundry'
                  )
            }
            onClick={handleSubmitKeeperApplication}
            disabled={isSubmittingKeeper || keeperMissingReasons.length > 0}
            tooltip={keeperSubmitTooltipTitle}
            tooltipSubtitle={keeperSubmitTooltipSub}
          />
        </div>
      </SidePanel>
    </>
  );
}

