import { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { supabaseAuth, getBrandConfig } from '../supabase';
import { isGameVisibleToClient } from '../utils/roleScopes';
import { useLexicon } from '../LexiconContext';
import { useStore, syncMasterSchemas } from '../store';
import {
  scrollToLandingSection,
  getActiveLandingTab,
  normalizeLandingTab,
  LandingTabId,
} from '../utils/routingUtils';
import WebNewsFeed from './WebNewsFeed';
import WebDocumentFeed from './WebDocumentFeed';
import { fetchSyncedLegalAndCovenants } from '../utils/directivesSync';
import {
  ViewHeader,
  PanelHeaderGroup,
  PanelHeaderButton,
  DashboardStatTile,
  StatTileCarousel,
  ActionPill,
} from '../shared';
import { LiquidGlassAlertCard } from '../components/patch-readiness/LiquidGlassReadinessWidgets';
import {
  isLocalSandboxWorkspace,
  listExternalWorkspaces,
  listLocalSandboxWorkspaces,
} from '../utils/externalWorkspaces';
import {
  getPinnedWorkspaceIds,
  isWorkspacePinned,
  togglePinnedWorkspace,
  getWorkspaceRecentTimestamps,
  recordWorkspaceLoaded,
  isWorkspaceSetupConfigured,
  sortWorkspacesList,
  WORKSPACE_PREFS_EVENT,
} from '../utils/workspacePrefs';
import {
  healAndMatchLocalWorkspaces,
  findMatchingWorkspaceEntry,
  isPlaceholderWorkspaceKey,
  isWorkspaceRecordConfigured,
} from '../utils/workspaceConfigMatch';
import { invoke } from '@tauri-apps/api/core';
import { isDesktop } from '../utils/envUtils';
import packageJson from '../../package.json';
import { usePwaInstall, isMobileDevice } from '../utils/pwaManager';
import {
  getKeepersPipelineConfig,
  getSupporterState,
  loadPartnerCommunitiesList,
  stackGlobalDevBuildDonation,
  presentSupporterCelebrationModal,
  extractCheckoutReceiptNonce,
  getLocalPartnerDonationOverride,
  DEFAULT_KEEPERS_PIPELINE_CONFIG,
  KeepersPipelineConfig,
  hasDevBuildAccessClearance,
  isClientOnDevBuildStream,
  setDevBuildChannelPreference,
} from '../utils/supporterManager';
import { CommunitySupportSidePanel } from '../side-panels/CommunitySupportSidePanel';
import { scrubLogUserData } from '../utils/logScrubber';
import { ReleaseNotesShowcase } from '../components/ReleaseNotesShowcase';
import {
  CommandScreenLayout,
  CommandScreenBody,
  CommandScreenMain,
  CommandScreenSidebar,
  CommandScreenQuickLink,
  CommandScreenSectionHeading,
} from '../hub-components/SharedCommandScreenLayout';
import { LandingWorkspaceGrid } from '../landing/LandingWorkspaceGrid';
import { LandingDownloadSection } from '../landing/LandingDownloadSection';
import { LandingSupportSection } from '../landing/LandingSupportSection';
import {
  LandingPartnersSection,
  LandingLegalSection,
} from '../landing/LandingPartnersAndLegalSection';
import {
  LandingDonationsSection,
  LandingVerifyDonationDrawer,
} from '../landing/LandingDonationsSection';
import {
  LandingPartnerGuideDrawer,
  PartnerGuideStageId,
} from '../landing/LandingPartnerGuideDrawer';
import { LandingApplicationDrawers } from '../landing/LandingApplicationDrawers';
import { PartnerDirectConnectSidePanel } from '../landing/PartnerDirectConnectSidePanel';
import type { SpokeApplicationValidationReport } from '../utils/spokeHealthClient';
import { LandingSupportDrawers } from '../landing/LandingSupportDrawers';
import {
  DEFAULT_LEGAL_COMPLIANCE_DRAFT,
  LegalComplianceDraft,
} from '../landing/DmcaAndLegalFlowSteps';

import { useWebLandingSubmissionFlows } from "../components/web-landing/useWebLandingSubmissionFlows";
export default function WebLandingPage() {
  const { t } = useLexicon();
  const session = useStore((state: any) => state.session);
  const osRole = useStore((state: any) => state.osRole);
  const activeWorkspaceId = useStore((state: any) => state.activeWorkspaceId);
  const workspaces = useStore((state: any) => state.workspaces);
  const setView = useStore((state: any) => state.setView);
  const setIsConfigured = useStore((state: any) => state.setIsConfigured);
  const pushToast = useStore((state: any) => state.pushStatus);
  const [games, setGames] = useState<any[]>(() =>
    Array.isArray(workspaces)
      ? workspaces.filter(
          (w: any) =>
            Boolean(w) &&
            !w.is_external_spoke &&
            !isLocalSandboxWorkspace(w) &&
            !isPlaceholderWorkspaceKey(w.id)
        )
      : []
  );
  const [, setNewsCount] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(() =>
    !(Array.isArray(workspaces) && workspaces.length > 0)
  );
  const [activeLandingTab, setActiveLandingTab] = useState<LandingTabId>(() =>
    getActiveLandingTab()
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [workspaceStatusFilter, setWorkspaceStatusFilter] = useState<
    'ALL' | 'active' | 'inactive' | 'pinned'
  >('ALL');
  const [workspaceSortMode, setWorkspaceSortMode] = useState<
    'recent' | 'name'
  >('recent');
  const [newsCategoryFilter, setNewsCategoryFilter] = useState<string>('ALL');
  const [directiveModuleFilter, setDirectiveModuleFilter] =
    useState<string>('ALL');
  const [downloadPlatformFilter, setDownloadPlatformFilter] =
    useState<string>('ALL');
  const [supportSectionFilter, setSupportSectionFilter] =
    useState<string>('ALL');
  const [partnerSectionFilter, setPartnerSectionFilter] =
    useState<string>('ALL');
  const [legalDocFilter, setLegalDocFilter] = useState<string>('ALL');
  const [donationTargetFilter, setDonationTargetFilter] =
    useState<string>('ALL');
  const [pinnedIds, setPinnedIds] = useState<string[]>(() =>
    getPinnedWorkspaceIds()
  );
  const [recentTimestamps, setRecentTimestamps] = useState<
    Record<string, number>
  >(() => getWorkspaceRecentTimestamps());
  const [externalWorkspaces, setExternalWorkspaces] = useState<any[]>(() =>
    listExternalWorkspaces()
  );
  const [sandboxWorkspaces, setSandboxWorkspaces] = useState<any[]>(() =>
    listLocalSandboxWorkspaces()
  );
  const [keepersConfig, setKeepersConfig] = useState<KeepersPipelineConfig>(
    DEFAULT_KEEPERS_PIPELINE_CONFIG
  );
  const [isDevUnlocked, setIsDevUnlocked] = useState(false);
  const [devBuildUntil, setDevBuildUntil] = useState(0);
  const [pendingWebCheckout, setPendingWebCheckout] = useState<{
    targetId: string;
    targetName: string;
    startedAt: number;
  } | null>(null);
  const [isVerifyDrawerOpen, setIsVerifyDrawerOpen] = useState(false);
  const [verifyReceiptInput, setVerifyReceiptInput] = useState('');
  const [verifyAmountUsd, setVerifyAmountUsd] = useState<number>(5);
  const [isVerifyingDonation, setIsVerifyingDonation] = useState(false);
  const devBuildUntilRef = useRef<number>(0);
  const { isStandalone, triggerInstall } = usePwaInstall();
  const [webDevChannelEnabled, setWebDevChannelEnabled] = useState<boolean>(() =>
    isClientOnDevBuildStream()
  );

  // Official Core Platform Feedback & Bug Support Drawer State (Chat-Like Guided Flow)
  const [isFeedbackDrawerOpen, setIsFeedbackDrawerOpen] = useState(false);
  const [feedbackPlatform, setFeedbackPlatform] = useState<
    'Desktop App' | 'Website' | 'Mobile PWA'
  >(isDesktop() ? 'Desktop App' : isStandalone ? 'Mobile PWA' : 'Website');
  const [feedbackStream, setFeedbackStream] = useState<
    | 'Feature Request'
    | 'Public Build Feedback'
    | 'Beta Build Feedback'
    | 'Core Bug Report'
  >('Feature Request');
  const [feedbackSentiment, setFeedbackSentiment] = useState<
    'Positive' | 'Constructive' | 'Critical'
  >('Constructive');
  const [feedbackBugChannel, setFeedbackBugChannel] = useState<
    'Public Build' | 'Beta / Dev Build'
  >(isClientOnDevBuildStream() ? 'Beta / Dev Build' : 'Public Build');
  const [feedbackTitle, setFeedbackTitle] = useState('');
  const [feedbackBody, setFeedbackBody] = useState('');
  const [feedbackDiagnostics, setFeedbackDiagnostics] = useState('');
  const [feedbackAutoLogs, setFeedbackAutoLogs] = useState('');
  const [isEditingAutoTelemetry, setIsEditingAutoTelemetry] = useState(false);
  const [activeFbStep, setActiveFbStep] = useState(0);
  const [maxFbStep, setMaxFbStep] = useState(0);
  const [isSubmittingFeedback, setIsSubmittingFeedback] = useState(false);

  // My Platform Tickets & Feedback Drawer State
  const [isMyTicketsDrawerOpen, setIsMyTicketsDrawerOpen] = useState(false);
  const [myPlatformTickets, setMyPlatformTickets] = useState<any[]>([]);
  const [selectedMyTicket, setSelectedMyTicket] = useState<any | null>(null);

  // Direct Human Contact Drawer State (Chat-Like Guided Flow)
  const [isContactDrawerOpen, setIsContactDrawerOpen] = useState(false);
  const [contactChannel, setContactChannel] = useState<
    | 'Direct Contact - General'
    | 'Direct Contact - Legal & Compliance'
    | 'Direct Contact - Security'
  >('Direct Contact - General');
  const [contactReplyTo, setContactReplyTo] = useState('');
  const [contactSubject, setContactSubject] = useState('');
  const [contactBody, setContactBody] = useState('');
  const [activeContactStep, setActiveContactStep] = useState(0);
  const [maxContactStep, setMaxContactStep] = useState(0);
  const [isSubmittingContact, setIsSubmittingContact] = useState(false);
  const [legalDraft, setLegalDraft] = useState<LegalComplianceDraft>(
    DEFAULT_LEGAL_COMPLIANCE_DRAFT
  );

  // Partner Game Spoke Application Pipeline Drawer State (Chat-Like Guided Flow)
  const [isPartnerDrawerOpen, setIsPartnerDrawerOpen] = useState(false);
  const [partnerGate1, setPartnerGate1] = useState(false);
  const [partnerGate2, setPartnerGate2] = useState(false);
  const [partnerGate3, setPartnerGate3] = useState(false);
  const [partnerGate4, setPartnerGate4] = useState(false);
  const [partnerGameTitle, setPartnerGameTitle] = useState('');
  const [partnerExtensions, setPartnerExtensions] = useState('');
  const [partnerLeadContact, setPartnerLeadContact] = useState('');
  const [partnerCommunityUrl, setPartnerCommunityUrl] = useState('');
  const [partnerTeamSize, setPartnerTeamSize] = useState(
    '2-3 Moderators / Architects'
  );
  const [partnerInfraReadiness, setPartnerInfraReadiness] = useState(
    'Ready to Provision Dedicated Supabase Project'
  );
  const [partnerSupabaseUrl, setPartnerSupabaseUrlState] = useState('');
  const [partnerSupabaseAnonKey, setPartnerSupabaseAnonKeyState] = useState('');
  const [partnerValidationReport, setPartnerValidationReport] =
    useState<SpokeApplicationValidationReport | null>(null);
  const [isValidatingPartnerDb, setIsValidatingPartnerDb] = useState(false);
  const [partnerValidationError, setPartnerValidationError] = useState<
    string | null
  >(null);
  const [isPartnerSandboxSimulation, setIsPartnerSandboxSimulation] =
    useState(false);

  const setPartnerSupabaseUrl = useCallback((v: string) => {
    setPartnerSupabaseUrlState((prev) => {
      if (prev.trim() !== v.trim()) {
        setPartnerValidationReport(null);
        setPartnerValidationError(null);
      }
      return v;
    });
  }, []);

  const setPartnerSupabaseAnonKey = useCallback((v: string) => {
    setPartnerSupabaseAnonKeyState((prev) => {
      if (prev.trim() !== v.trim()) {
        setPartnerValidationReport(null);
        setPartnerValidationError(null);
      }
      return v;
    });
  }, []);
  const [partnerVision, setPartnerVision] = useState('');
  const [directConnectTicket, setDirectConnectTicket] = useState<any | null>(null);
  const [activePartnerStep, setActivePartnerStep] = useState(0);
  const [maxPartnerStep, setMaxPartnerStep] = useState(0);
  const [isSubmittingPartner, setIsSubmittingPartner] = useState(false);

  // About Partner Spokes & Setup Guide Drawer State (Roadmap Timeline Flow)
  const [isAboutPartnerDrawerOpen, setIsAboutPartnerDrawerOpen] =
    useState(false);
  const [aboutPartnerStage, setAboutPartnerStage] =
    useState<PartnerGuideStageId | null>('what');

  // Apply to Sanctuary Foundry Drawer State (Guided Role Application Flow)
  const [isKeeperAppDrawerOpen, setIsKeeperAppDrawerOpen] = useState(false);
  const [keeperGate1, setKeeperGate1] = useState(false);
  const [keeperGate2, setKeeperGate2] = useState(false);
  const [keeperGate3, setKeeperGate3] = useState(false);
  const [keeperFocus, setKeeperFocus] = useState<string>(
    'Systems & Backend Engineer (Rust / Tauri)'
  );
  const [keeperHandle, setKeeperHandle] = useState('');
  const [keeperContact, setKeeperContact] = useState('');
  const [keeperPortfolio, setKeeperPortfolio] = useState('');
  const [keeperAvailability, setKeeperAvailability] = useState(
    'Part-Time (5–15 hrs/wk)'
  );
  const [keeperExperienceLevel, setKeeperExperienceLevel] = useState(
    'Mid-Level (2–5 Years)'
  );
  const [keeperTimezone, setKeeperTimezone] = useState(
    'Americas (UTC-8 to UTC-3)'
  );
  const [keeperSkills, setKeeperSkills] = useState<string[]>([
    'Rust',
    'TypeScript / React',
  ]);
  const [keeperExperience, setKeeperExperience] = useState('');
  const [keeperMotivation, setKeeperMotivation] = useState('');
  const [activeKeeperStep, setActiveKeeperStep] = useState(0);
  const [maxKeeperStep, setMaxKeeperStep] = useState(0);
  const [isSubmittingKeeper, setIsSubmittingKeeper] = useState(false);

  // Stacked Partner Spoke Covenants Drawer State (2 Tabs: Partners Agreement & Compliance Protocol)
  const [activePartnerCovenant, setActivePartnerCovenant] = useState<
    'PartnersAgreement' | 'ComplianceProtocol' | null
  >(null);
  const [selectedSupportPanelId, setSelectedSupportPanelId] = useState<
    string | null
  >(null);
  const [covenantViewMode, setCovenantViewMode] = useState<'ui' | 'normal'>(
    'ui'
  );
  const [reviewedPartnersDoc, setReviewedPartnersDoc] = useState(false);
  const [reviewedComplianceDoc, setReviewedComplianceDoc] = useState(false);
  const [syncedCovenantDocs, setSyncedCovenantDocs] = useState<
    Partial<Awaited<ReturnType<typeof fetchSyncedLegalAndCovenants>>>
  >({});

  useEffect(() => {
    if (!isPartnerDrawerOpen && !activePartnerCovenant) return;
    let cancelled = false;
    fetchSyncedLegalAndCovenants()
      .then((map) => {
        if (!cancelled) {
          setSyncedCovenantDocs({
            PartnersAgreement: map.PartnersAgreement,
            ComplianceProtocol: map.ComplianceProtocol,
          });
        }
      })
      .catch(() => { });
    return () => {
      cancelled = true;
    };
  }, [isPartnerDrawerOpen, activePartnerCovenant]);

  const autoCapturePlatformDiagnostics = useCallback(async () => {
    const detectedPlatform: 'Desktop App' | 'Website' | 'Mobile PWA' =
      isDesktop() ? 'Desktop App' : isStandalone ? 'Mobile PWA' : 'Website';
    const onDevStream = isClientOnDevBuildStream(devBuildUntilRef.current);
    const detectedChannel: 'Public Build' | 'Beta / Dev Build' = onDevStream
      ? 'Beta / Dev Build'
      : 'Public Build';
    const verLabel = onDevStream
      ? keepersConfig.dev_build_version || `${packageJson.version}-dev`
      : keepersConfig.stable_version || packageJson.version;

    setFeedbackPlatform(detectedPlatform);
    setFeedbackBugChannel(detectedChannel);

    const storeState = useStore.getState();

    let sysInfoBlock = '';
    if (isDesktop()) {
      try {
        const rawSys = await invoke<string>('get_system_info');
        if (rawSys) sysInfoBlock = scrubLogUserData(rawSys.trim());
      } catch {
        // fallback below
      }
    }
    const brand = getBrandConfig();
    const appTitle = brand.appTitle || 'Sanctuary OS';
    if (!sysInfoBlock) {
      const ua =
        typeof navigator !== 'undefined'
          ? navigator.userAgent || 'Browser'
          : 'Browser';
      sysInfoBlock = [
        `OS: ${detectedPlatform}`,
        `${appTitle} Version: ${verLabel}`,
        `User Agent: ${ua}`,
      ].join('\n');
    }

    const viewport =
      typeof window !== 'undefined'
        ? `${window.innerWidth}x${window.innerHeight}`
        : 'N/A';

    const osTelemetryLines = [
      sysInfoBlock,
      `Platform Stream: ${detectedPlatform} (${detectedChannel})`,
      `Display Resolution: ${viewport}`,
      `Captured At: ${new Date().toLocaleString()}`,
      `Diagnostic Bundle Version: 1.0.0`,
    ].join('\n');

    let fullLogPayload = `--- TELEMETRY: ${appTitle} Logs (OS) ---\n${osTelemetryLines}\n`;

    const logEntries = storeState.statusLog || [];
    const formattedLogs = logEntries
      .map(
        (l: any) =>
          `[${new Date(l.timestamp).toISOString()}] [${String(l.type || 'info').toUpperCase()}] ${scrubLogUserData(l.message)}`
      )
      .join('\n');

    fullLogPayload += `\n--- TELEMETRY: System Log History ---\n${formattedLogs || 'No system logs available.'
      }\n`;

    setFeedbackDiagnostics(
      `${appTitle} v${verLabel} (${detectedChannel}) • ${detectedPlatform}`
    );
    setFeedbackAutoLogs(scrubLogUserData(fullLogPayload));
  }, [
    isStandalone,
    keepersConfig.dev_build_version,
    keepersConfig.stable_version,
  ]);

  const handleManualLogUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const safeFileName = scrubLogUserData(file.name);
    const reader = new FileReader();
    reader.onload = (ev) => {
      const content = ev.target?.result as string;
      if (content) {
        const scrubbed = scrubLogUserData(content).substring(0, 40000);
        setFeedbackAutoLogs((prev) =>
          prev
            ? `${prev}\n\n--- TELEMETRY: Manual Attachment (${safeFileName}) ---\n${scrubbed}`
            : `--- TELEMETRY: Manual Attachment (${safeFileName}) ---\n${scrubbed}`
        );
        pushToast(
          t('support_log_loaded', 'Loaded and scrubbed log file:') +
          ` ${safeFileName}`,
          'success'
        );
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const fetchMyPlatformTickets = useCallback(async () => {
    const uid = session?.user?.id;
    if (!uid || uid === 'local_citizen') {
      setMyPlatformTickets([]);
      return;
    }
    const { data } = await supabaseAuth
      .from('keeper_tickets')
      .select('*')
      .eq('author_id', uid)
      .order('created_at', { ascending: false });
    if (data) {
      setMyPlatformTickets(data);
      window.dispatchEvent(new CustomEvent('sanctuary-tickets-updated'));
    }
  }, [session?.user?.id]);

  useEffect(() => {
    fetchMyPlatformTickets();
  }, [fetchMyPlatformTickets]);

  const approvedPartnerTicket = useMemo(() => {
    const list = Array.isArray(myPlatformTickets) ? myPlatformTickets : [];
    const partnerTickets = list.filter(
      (tk: any) =>
        Boolean(tk?.metadata?.partner_application) &&
        !['REJECTED', 'CLOSED'].includes(String(tk?.status || '').toUpperCase())
    );
    if (partnerTickets.length === 0) return null;

    // Prioritize actionable Direct Connect / Pre-Launch stages, then Pending Review, then Live
    const awaiting = partnerTickets.find((tk: any) => {
      const pApp = tk?.metadata?.partner_application;
      const st = String(pApp?.onboarding_status || '').toLowerCase();
      return (
        st === 'approved_awaiting_connect' ||
        String(tk?.status || '').toUpperCase() === 'APPROVED'
      );
    });
    if (awaiting) return awaiting;

    const preLaunch = partnerTickets.find((tk: any) => {
      const st = String(
        tk?.metadata?.partner_application?.onboarding_status || ''
      ).toLowerCase();
      return st === 'connected' || st === 'ready_for_live_review';
    });
    if (preLaunch) return preLaunch;

    const pendingReview = partnerTickets.find((tk: any) => {
      const st = String(
        tk?.metadata?.partner_application?.onboarding_status || ''
      ).toLowerCase();
      return !st || st === 'pending_review';
    });
    if (pendingReview) return pendingReview;

    return partnerTickets[0];
  }, [myPlatformTickets]);

  useEffect(() => {
    const handleOpenDirectConnect = (e: any) => {
      if (e?.detail) {
        setDirectConnectTicket(e.detail);
      } else if (approvedPartnerTicket) {
        setDirectConnectTicket(approvedPartnerTicket);
      }
    };
    window.addEventListener(
      'sanctuary-open-partner-direct-connect',
      handleOpenDirectConnect
    );
    return () => {
      window.removeEventListener(
        'sanctuary-open-partner-direct-connect',
        handleOpenDirectConnect
      );
    };
  }, [approvedPartnerTicket]);

  const {
    openFeedbackChannel,
    resetFeedbackFlow,
    resetContactFlow,
    resetPartnerFlow,
    handleSubmitPlatformFeedback,
    handleSubmitDirectContact,
    handleValidatePartnerDatabase,
    handleSubmitPartnerApplication,
    resetKeeperFlow,
    handleSubmitKeeperApplication,
  } = useWebLandingSubmissionFlows({
    t,
    session,
    pushToast,
    isStandalone,
    setIsFeedbackDrawerOpen,
    setFeedbackPlatform,
    feedbackPlatform,
    setFeedbackStream,
    feedbackStream,
    setFeedbackSentiment,
    feedbackSentiment,
    setFeedbackBugChannel,
    feedbackBugChannel,
    setFeedbackTitle,
    feedbackTitle,
    setFeedbackBody,
    feedbackBody,
    setFeedbackDiagnostics,
    feedbackDiagnostics,
    setFeedbackAutoLogs,
    feedbackAutoLogs,
    setIsEditingAutoTelemetry,
    setActiveFbStep,
    setMaxFbStep,
    setIsSubmittingFeedback,
    setIsContactDrawerOpen,
    setContactChannel,
    contactChannel,
    contactReplyTo,
    setContactSubject,
    contactSubject,
    setContactBody,
    contactBody,
    setActiveContactStep,
    setMaxContactStep,
    setIsSubmittingContact,
    legalDraft,
    setLegalDraft,
    setIsPartnerDrawerOpen,
    setPartnerGate1,
    partnerGate1,
    setPartnerGate2,
    partnerGate2,
    setPartnerGate3,
    partnerGate3,
    setPartnerGate4,
    partnerGate4,
    setPartnerGameTitle,
    partnerGameTitle,
    setPartnerExtensions,
    partnerExtensions,
    setPartnerLeadContact,
    partnerLeadContact,
    setPartnerCommunityUrl,
    partnerCommunityUrl,
    partnerTeamSize,
    partnerInfraReadiness,
    partnerSupabaseUrl,
    setPartnerSupabaseUrl,
    partnerSupabaseAnonKey,
    setPartnerSupabaseAnonKey,
    partnerValidationReport,
    setPartnerValidationReport,
    setIsValidatingPartnerDb,
    setPartnerValidationError,
    isPartnerSandboxSimulation,
    setIsPartnerSandboxSimulation,
    setDirectConnectTicket,
    setPartnerVision,
    partnerVision,
    setActivePartnerStep,
    setMaxPartnerStep,
    setIsSubmittingPartner,
    setIsKeeperAppDrawerOpen,
    setKeeperGate1,
    keeperGate1,
    setKeeperGate2,
    keeperGate2,
    setKeeperGate3,
    keeperGate3,
    setKeeperFocus,
    keeperFocus,
    setKeeperHandle,
    keeperHandle,
    setKeeperContact,
    keeperContact,
    setKeeperPortfolio,
    keeperPortfolio,
    setKeeperAvailability,
    keeperAvailability,
    setKeeperExperienceLevel,
    keeperExperienceLevel,
    setKeeperTimezone,
    keeperTimezone,
    setKeeperSkills,
    keeperSkills,
    setKeeperExperience,
    keeperExperience,
    setKeeperMotivation,
    keeperMotivation,
    setActiveKeeperStep,
    setMaxKeeperStep,
    setIsSubmittingKeeper,
    setActivePartnerCovenant,
    setReviewedPartnersDoc,
    setReviewedComplianceDoc,
    autoCapturePlatformDiagnostics,
    fetchMyPlatformTickets,
  });

  const refreshSupporterStatus = useCallback(async () => {
    const uid = session?.user?.id;
    const staffClearance = hasDevBuildAccessClearance();
    if (!uid || uid === 'local_citizen') {
      devBuildUntilRef.current = 0;
      setDevBuildUntil(0);
      setIsDevUnlocked(staffClearance);
      setWebDevChannelEnabled(isClientOnDevBuildStream(0));
      return;
    }
    const supState = await getSupporterState('web', uid);
    const until = supState?.dev_build?.dev_build_until || 0;
    const nowSecs = Math.floor(Date.now() / 1000);
    const unlocked = until > nowSecs || staffClearance;
    if (
      devBuildUntilRef.current > 0 &&
      until > devBuildUntilRef.current
    ) {
      const diffDays = Math.max(
        30,
        Math.round(
          (until - Math.max(nowSecs, devBuildUntilRef.current)) / 86400
        )
      );
      const monthsAdded = Math.max(1, Math.round(diffDays / 30));
      presentSupporterCelebrationModal({
        devBuildUntil: until,
        monthsAdded,
        t,
      });
      setPendingWebCheckout(null);
      setIsVerifyDrawerOpen(false);
    }
    devBuildUntilRef.current = until;
    setDevBuildUntil(until);
    setIsDevUnlocked(unlocked);
    setWebDevChannelEnabled(
      Boolean(supState?.dev_build?.channel_enabled && unlocked)
    );
  }, [session?.user?.id, t]);

  const handleToggleWebDevStream = async (nextVal: boolean) => {
    if (nextVal && !isDevUnlocked && !hasDevBuildAccessClearance()) {
      pushToast(
        t(
          'supporter_web_stream_locked_toast',
          'Unlock Global Daily Dev Builds ($5 = +30 days) or sign in with Staff clearance to switch Website & Mobile PWA to the Beta / Dev Build Stream.'
        ),
        'warning'
      );
      scrollToLandingSection('donations');
      return;
    }
    await setDevBuildChannelPreference(nextVal, session?.user?.id);
    setWebDevChannelEnabled(nextVal);
    setFeedbackBugChannel(nextVal ? 'Beta / Dev Build' : 'Public Build');
    pushToast(
      nextVal
        ? t(
          'supporter_web_stream_switched_beta',
          'Website & Mobile PWA switched to the Beta / Dev Build Stream!'
        )
        : t(
          'supporter_web_stream_switched_public',
          'Website & Mobile PWA switched to the Public Build Stream.'
        ),
      'success'
    );
  };

  useEffect(() => {
    const fetchGames = async () => {
      try {
        const [gamesRes, pipelineCfg, partnerList, newsRes] = await Promise.all([
          Promise.resolve(
            supabaseAuth
              .from('sanctuary_games')
              .select(
                'id, name, schema_id, supabase_url, supabase_anon_key, icon, created_at, is_active, is_keepers_only, launch_stage, donation_url, payment_processor'
              )
          ).catch(() => ({ data: null })),
          getKeepersPipelineConfig().catch(() => null),
          loadPartnerCommunitiesList().catch(() => []),
          Promise.resolve(
            supabaseAuth
              .from('system_broadcasts')
              .select('id', { count: 'exact', head: true })
              .in('category', [
                'Announcement',
                'Blog',
                'Press',
                'Update',
                'Maintenance',
                'Info',
                'Event',
              ])
              .ilike('target_audience', '%Public%')
          ).catch(() => ({ count: null })),
        ]);
        const data = gamesRes?.data;
        if (typeof newsRes?.count === 'number') {
          setNewsCount(newsRes.count);
        }
        if (Array.isArray(data)) {
          const isKeeper = osRole === 'keeper';
          const merged = data
            .filter((g: any) => isGameVisibleToClient(g, isKeeper))
            .map((g: any) => {
              const override =
                getLocalPartnerDonationOverride(g.schema_id) ||
                getLocalPartnerDonationOverride(g.id);
              const matchedPartner = (partnerList || []).find(
                (p: any) =>
                  String(p.id).toLowerCase() === String(g.id).toLowerCase() ||
                  (g.schema_id &&
                    String(p.schema_id || '').toLowerCase() ===
                    String(g.schema_id).toLowerCase())
              );
              return {
                ...g,
                donation_url:
                  override?.donation_url !== undefined
                    ? override.donation_url
                    : matchedPartner?.donation_url || g.donation_url,
                payment_processor:
                  override?.payment_processor ||
                  matchedPartner?.payment_processor ||
                  g.payment_processor ||
                  'STRIPE',
                monthly_goal_cents:
                  override?.monthly_goal_cents ??
                  matchedPartner?.monthly_goal_cents,
                monthly_covered_cents:
                  override?.monthly_covered_cents ??
                  matchedPartner?.monthly_covered_cents,
                spoke_cost_breakdown:
                  override?.spoke_cost_breakdown ||
                  matchedPartner?.spoke_cost_breakdown,
              };
            });
          setGames(merged);
        }
        if (pipelineCfg) setKeepersConfig(pipelineCfg);
      } catch (err) {
        console.warn('Landing workspace directory refresh warning:', err);
      } finally {
        setLoading(false);
      }
      refreshSupporterStatus().catch(() => {});
    };
    fetchGames();
    window.addEventListener('sanctuary-games-updated', fetchGames);
    return () => window.removeEventListener('sanctuary-games-updated', fetchGames);
  }, [session?.user?.id, osRole, refreshSupporterStatus]);

  useEffect(() => {
    const handleSupporterUpdated = () => {
      refreshSupporterStatus();
    };
    const handleWindowFocus = () => {
      if (session?.user?.id) {
        refreshSupporterStatus();
      }
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && session?.user?.id) {
        refreshSupporterStatus();
      }
    };
    window.addEventListener(
      'sanctuary-supporter-updated',
      handleSupporterUpdated
    );
    window.addEventListener('focus', handleWindowFocus);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener(
        'sanctuary-supporter-updated',
        handleSupporterUpdated
      );
      window.removeEventListener('focus', handleWindowFocus);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [session?.user?.id, refreshSupporterStatus]);

  useEffect(() => {
    if (!pendingWebCheckout || !session?.user?.id) return;
    const pollInterval = setInterval(() => {
      refreshSupporterStatus();
    }, 4000);
    return () => clearInterval(pollInterval);
  }, [pendingWebCheckout, session?.user?.id, refreshSupporterStatus]);

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const sessionIdParam =
        params.get('session_id') || params.get('checkout_session_id');
      if (sessionIdParam && sessionIdParam.startsWith('cs_')) {
        setVerifyReceiptInput(sessionIdParam);
        setPendingWebCheckout({
          targetId: 'keepers_core',
          targetName: t(
            'supporter_keepers_title',
            'Sanctuary OS (Keepers Core)'
          ),
          startedAt: Date.now(),
        });
        setIsVerifyDrawerOpen(true);
      }
    } catch {
      // ignore URL parse error
    }
  }, [t]);

  const handleDonateCardClick = async (
    targetId: string,
    _targetName: string,
    _rawDonationUrl?: string
  ) => {
    setSelectedSupportPanelId(targetId || 'keepers_core');
  };

  const handleVerifyWebDonation = async () => {
    if (!session?.user?.id) {
      pushToast(
        t(
          'supporter_auth_required_for_dev_builds',
          'Please sign in to your Sanctuary OS account first so your donation automatically stacks +30 days of Global Daily Dev Builds per $5.'
        ),
        'warning'
      );
      return;
    }
    const nonce = extractCheckoutReceiptNonce(verifyReceiptInput) || 'webhook_sync';

    setIsVerifyingDonation(true);
    try {
      const res = await stackGlobalDevBuildDonation({
        amountUsd: Math.max(1, Number(verifyAmountUsd || 5)),
        txNonce: nonce,
      });
      devBuildUntilRef.current = res.devBuild.dev_build_until;
      setDevBuildUntil(res.devBuild.dev_build_until);
      setIsDevUnlocked(
        res.devBuild.dev_build_until > Math.floor(Date.now() / 1000)
      );
      setVerifyReceiptInput('');
      setPendingWebCheckout(null);
      setIsVerifyDrawerOpen(false);
      presentSupporterCelebrationModal({
        devBuildUntil: res.devBuild.dev_build_until,
        monthsAdded: Math.max(1, res.monthsAdded || 1),
        t,
      });
    } catch (err: any) {
      pushToast(
        err?.message || t('supporter_err_stack', 'Failed to stack donation.'),
        'error'
      );
    } finally {
      setIsVerifyingDonation(false);
    }
  };

  const stableVersion = (
    keepersConfig.stable_version ||
    packageJson.version.split('-')[0] ||
    packageJson.version
  )
    .replace(/^v/i, '')
    .trim();

  useEffect(() => {
    const handleInitialHash = () => {
      const hash = window.location.hash.replace('#', '').toLowerCase();
      if (
        [
          'overview',
          'workspaces',
          'news',
          'sanctuary_foundry_news',
          'release_notes',
          'directives',
          'system_directives',
          'download',
          'support',
          'feedback',
          'contact',
          'partners',
          'partner_spokes',
          'legal',
          'donations',
          'donate',
        ].includes(hash)
      ) {
        setActiveLandingTab(normalizeLandingTab(hash));
        setTimeout(() => scrollToLandingSection(hash), 80);
      }
    };
    const handleLandingTabEvent = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      const raw =
        typeof detail === 'string'
          ? detail
          : detail?.tab || detail?.sectionId;
      if (raw) {
        setActiveLandingTab(normalizeLandingTab(raw));
      }
    };
    handleInitialHash();
    window.addEventListener('hashchange', handleInitialHash);
    window.addEventListener(
      'sanctuary-landing-tab',
      handleLandingTabEvent as EventListener
    );
    const handleAgreeCovenants = () => {
      setPartnerGate4(true);
    };
    window.addEventListener('agree_partner_covenants', handleAgreeCovenants);
    return () => {
      window.removeEventListener('hashchange', handleInitialHash);
      window.removeEventListener(
        'sanctuary-landing-tab',
        handleLandingTabEvent as EventListener
      );
      window.removeEventListener(
        'agree_partner_covenants',
        handleAgreeCovenants
      );
    };
  }, []);

  useEffect(() => {
    const syncWorkspacePrefs = () => {
      setPinnedIds(getPinnedWorkspaceIds());
      setRecentTimestamps(getWorkspaceRecentTimestamps());
    };
    window.addEventListener(WORKSPACE_PREFS_EVENT, syncWorkspacePrefs);
    window.addEventListener('storage', syncWorkspacePrefs);
    return () => {
      window.removeEventListener(WORKSPACE_PREFS_EVENT, syncWorkspacePrefs);
      window.removeEventListener('storage', syncWorkspacePrefs);
    };
  }, []);

  useEffect(() => {
    const syncPrefs = () => {
      setPinnedIds(getPinnedWorkspaceIds());
      setRecentTimestamps(getWorkspaceRecentTimestamps());
      setExternalWorkspaces(listExternalWorkspaces());
      setSandboxWorkspaces(listLocalSandboxWorkspaces());
    };
    window.addEventListener(WORKSPACE_PREFS_EVENT, syncPrefs);
    window.addEventListener('sanctuary-games-updated', syncPrefs);
    window.addEventListener('storage', syncPrefs);
    return () => {
      window.removeEventListener(WORKSPACE_PREFS_EVENT, syncPrefs);
      window.removeEventListener('sanctuary-games-updated', syncPrefs);
      window.removeEventListener('storage', syncPrefs);
    };
  }, []);

  useEffect(() => {
    if (activeWorkspaceId) {
      setRecentTimestamps(recordWorkspaceLoaded(activeWorkspaceId));
    }
  }, [activeWorkspaceId]);

  useEffect(() => {
    if (games.length === 0) return;
    if (localStorage.getItem('sanctuary_pinned_workspaces') === null) {
      const initialSeeds = games
        .filter((g: any) =>
          isWorkspaceSetupConfigured(g, workspaces || [], activeWorkspaceId)
        )
        .map((g: any) => String(g.schema_id || g.id || '').toLowerCase())
        .filter(Boolean)
        .slice(0, 6);
      if (initialSeeds.length > 0) {
        setPinnedIds(getPinnedWorkspaceIds(initialSeeds));
      }
    }
  }, [games, workspaces, activeWorkspaceId]);

  const handleTogglePin = (game: any, e: React.MouseEvent) => {
    e.stopPropagation();
    const targetId = String(game.schema_id || game.id || '').toLowerCase();
    if (!targetId) return;
    const next = togglePinnedWorkspace(targetId);
    setPinnedIds(next);
  };

  const navigateToGame = async (gameId: string, item?: any) => {
    const isExtWs =
      item?.is_external_spoke === true ||
      String(gameId || '').trim().toLowerCase().startsWith('ext_');
    const isSandboxWs = isLocalSandboxWorkspace(item) || isLocalSandboxWorkspace(gameId);
    const isStandaloneWs = isExtWs || isSandboxWs;
    setRecentTimestamps(recordWorkspaceLoaded(gameId));
    if (isDesktop()) {
      const isSameWorkspace =
        String(gameId || '').toLowerCase() ===
        String(activeWorkspaceId || '').toLowerCase();
      try {
        const globalConfig: any = await invoke('get_global_config');
        const { healedWorkspaces } = healAndMatchLocalWorkspaces(
          games,
          Array.isArray(globalConfig.workspaces) ? globalConfig.workspaces : [],
          useStore.getState().activeGameSchema
        );
        globalConfig.workspaces = healedWorkspaces;

        const matchedGame = isSandboxWs
          ? item ||
          sandboxWorkspaces.find(
            (sb) => String(sb.id || '').toLowerCase() === String(gameId || '').toLowerCase()
          )
          : isExtWs
            ? item ||
            externalWorkspaces.find(
              (ex) => String(ex.id || '').toLowerCase() === String(gameId || '').toLowerCase()
            )
            : games.find(
              (g: any) =>
                String(g.schema_id || '').toLowerCase() ===
                String(gameId || '').toLowerCase() ||
                String(g.id || '').toLowerCase() ===
                String(gameId || '').toLowerCase()
            );
        const targetSchema = matchedGame?.schema_id || gameId;
        let targetWs = isStandaloneWs
          ? globalConfig.workspaces.find(
            (w: any) =>
              String(w?.id || '').trim().toLowerCase() ===
              String(gameId || '').trim().toLowerCase()
          )
          : findMatchingWorkspaceEntry(
            { id: gameId, schema_id: targetSchema },
            globalConfig.workspaces
          );
        const effectiveId = isStandaloneWs
          ? String(gameId)
          : targetWs?.id && !isPlaceholderWorkspaceKey(targetWs.id)
            ? targetWs.id
            : targetSchema || gameId;
        globalConfig.active_workspace_id = effectiveId;

        if (!targetWs) {
          const masterVault = globalConfig.vault_path || '';
          const sep = masterVault.includes('/') ? '/' : '\\';
          targetWs = {
            id: effectiveId,
            name: matchedGame?.name || effectiveId,
            schema_id: targetSchema,
            live_path: '',
            mods_path: '',
            vault_path:
              masterVault && (!isPlaceholderWorkspaceKey(targetSchema) || isStandaloneWs)
                ? `${masterVault}${sep}${effectiveId}`
                : '',
            master_vault_path: masterVault || '',
            supabase_url: isSandboxWs ? null : matchedGame?.supabase_url || null,
            supabase_anon_key: isSandboxWs ? null : matchedGame?.supabase_anon_key || null,
            ...(isExtWs ? { is_external_spoke: true } : {}),
            ...(isSandboxWs ? { is_local_sandbox: true } : {}),
          };
          globalConfig.workspaces.push(targetWs);
        }

        const sanitizedWorkspaces = globalConfig.workspaces.map((w: any) => {
          if (!w || typeof w !== 'object') return w;
          const { user_data_path: _dropAlias, ...rest } = w;
          return rest;
        });
        const { user_data_path: _dropGlobalAlias, ...cleanGlobal } = globalConfig;
        await invoke('save_coordinates', {
          config: { ...cleanGlobal, workspaces: sanitizedWorkspaces },
        });
        localStorage.setItem('sanctuary_last_active_workspace', effectiveId);

        const configured = isWorkspaceRecordConfigured(
          targetWs,
          globalConfig.vault_path
        );
        if (configured) {
          useStore.getState().setPendingWorkspaceSetupId(null);
          setIsConfigured(true);
          setView('dashboard');
          if (!isSameWorkspace) {
            setTimeout(() => window.location.reload(), 10);
          }
        } else {
          useStore.getState().setPendingWorkspaceSetupId(effectiveId);
          useStore.getState().hydrateWorkspaceState(effectiveId);
          useStore.getState().setActiveWorkspaceId(effectiveId);
          if (targetSchema && !isPlaceholderWorkspaceKey(targetSchema)) {
            syncMasterSchemas(targetSchema).catch(console.warn);
          }
          setIsConfigured(false);
          setView('dashboard');
          if (!isSameWorkspace) {
            setTimeout(() => window.location.reload(), 10);
          }
        }
      } catch (err) {
        console.error('Failed to swap workspace on desktop:', err);
        if (
          isSameWorkspace &&
          isWorkspaceSetupConfigured(
            { id: gameId, schema_id: gameId },
            workspaces || [],
            activeWorkspaceId
          )
        ) {
          setIsConfigured(true);
          setView('dashboard');
        }
      }
    } else {
      const host = window.location.host;
      const protocol = window.location.protocol;
      window.location.href = `${protocol}//${host}/${gameId}`;
    }
  };

  const normalizedSearch = searchQuery.trim().toLowerCase();

  const matchesWorkspaceSearch = (g: any) => {
    if (!normalizedSearch) return true;
    const hay = `${g.name || ''} ${g.schema_id || ''} ${g.id || ''}`.toLowerCase();
    return hay.includes(normalizedSearch);
  };

  const openWorkspacesDirectory = (
    tab: 'partner' | 'external' | 'sandbox' = 'partner'
  ) => {
    window.dispatchEvent(
      new CustomEvent('sanctuary-open-workspace-panel', { detail: { tab } })
    );
  };

  const openAddPartnerSpokePanel = () => {
    window.dispatchEvent(new CustomEvent('sanctuary-open-add-partner-panel'));
  };

  const openExternalSpokeSetup = () => {
    window.dispatchEvent(new CustomEvent('sanctuary-open-external-spoke-setup'));
  };

  const openSandboxWorkspaceSetup = () => {
    window.dispatchEvent(new CustomEvent('sanctuary-open-sandbox-workspace-setup'));
  };

  const pinnedOrActivePartnerSix = sortWorkspacesList(
    games.filter((g) => {
      if (!matchesWorkspaceSearch(g)) return false;
      const isSetup = isWorkspaceSetupConfigured(g, workspaces || [], activeWorkspaceId);
      const isPinned = isWorkspacePinned(g, pinnedIds);
      if (workspaceStatusFilter === 'active') return isSetup;
      if (workspaceStatusFilter === 'inactive') return !isSetup;
      if (workspaceStatusFilter === 'pinned') return isPinned;
      return isPinned || isSetup;
    }),
    {
      pinnedIds,
      recentTimestamps,
      workspaces: workspaces || [],
      activeWorkspaceId,
      sortBy: workspaceSortMode,
      prioritizePinned: true,
    }
  ).slice(0, 6);

  const pinnedExternalSix = sortWorkspacesList(
    externalWorkspaces.filter((ext) => {
      if (!matchesWorkspaceSearch(ext)) return false;
      if (workspaceStatusFilter === 'pinned') return isWorkspacePinned(ext, pinnedIds);
      return true;
    }),
    {
      pinnedIds,
      recentTimestamps,
      workspaces: workspaces || [],
      activeWorkspaceId,
      sortBy: workspaceSortMode,
      prioritizePinned: true,
    }
  ).slice(0, 6);

  const partnerLeadAlertCard = (
    <LiquidGlassAlertCard
      key="ws_lead_partner_directory"
      isAlertCard={true}
      accentVar="var(--warning)"
      iconColorClass="text-[var(--warning)]"
      tintedBorder={true}
      stackActions={true}
      actionVariant="warning"
      icon={t('icon_handshake', 'handshake')}
      badgeIcon={t('icon_public', 'public')}
      badgeLabel={`${games.length} • ${t('landing_partners_tab', 'Partner Spokes')}`}
      overline={t('landing_partners_tab', 'Partner Spokes')}
      title={t('ws_partner_lead_title', 'Partner Spoke Directory')}
      description={t(
        'ws_partner_lead_desc',
        'Mount an inactive partner game workspace or open the active directory to switch instances and pin up to 6 favorites.'
      )}
      actionLabel={t('ws_card_add_partner_title', 'Add Partner Spoke')}
      actionIcon={t('icon_add', 'add')}
      onAction={openAddPartnerSpokePanel}
      secondaryActionLabel={t('ws_card_show_all_title', 'Show All Workspaces')}
      secondaryActionIcon={t('icon_view_quilt', 'view_quilt')}
      onSecondaryAction={() => openWorkspacesDirectory('partner')}
    />
  );

  const externalLeadAlertCard = (
    <LiquidGlassAlertCard
      key="ws_lead_external_directory"
      isAlertCard={true}
      accentVar="var(--warning)"
      iconColorClass="text-[var(--warning)]"
      tintedBorder={true}
      stackActions={true}
      actionVariant="warning"
      icon={t('icon_hub', 'hub')}
      badgeIcon={t('icon_public_off', 'public_off')}
      badgeLabel={`${externalWorkspaces.length} • ${t('ext_badge_external', 'External')}`}
      overline={t('ext_standalone_label', 'Standalone • Airgapped')}
      title={t('ext_setup_panel_title', 'Connect External Spoke')}
      description={t(
        'ext_card_setup_desc',
        'Link an independent or severed SANCTUARY-UPLINK:// community outside Keepers Core.'
      )}
      actionLabel={t('ext_connect_btn', 'Connect External')}
      actionIcon={t('icon_add_link', 'add_link')}
      onAction={openExternalSpokeSetup}
      secondaryActionLabel={t('ext_show_all_title', 'Show All External')}
      secondaryActionIcon={t('icon_hub', 'hub')}
      onSecondaryAction={() => openWorkspacesDirectory('external')}
    />
  );

  const pinnedSandboxSix = sortWorkspacesList(
    sandboxWorkspaces.filter((sb) => {
      if (!matchesWorkspaceSearch(sb)) return false;
      if (workspaceStatusFilter === 'pinned') return isWorkspacePinned(sb, pinnedIds);
      return true;
    }),
    {
      pinnedIds,
      recentTimestamps,
      workspaces: workspaces || [],
      activeWorkspaceId,
      sortBy: workspaceSortMode,
      prioritizePinned: true,
    }
  ).slice(0, 6);

  const sandboxLeadAlertCard = (
    <LiquidGlassAlertCard
      key="ws_lead_sandbox_directory"
      isAlertCard={true}
      accentVar="var(--success)"
      iconColorClass="text-[var(--success)]"
      tintedBorder={true}
      stackActions={true}
      actionVariant="success"
      icon={t('icon_science', 'science')}
      badgeIcon={t('icon_folder_special', 'folder_special')}
      badgeLabel={`${sandboxWorkspaces.length} • ${t('sandbox_tab_short', 'Offline Sandbox')}`}
      overline={t('sandbox_lead_overline', '100% Local • Zero Cloud Spoke')}
      title={t('sandbox_lead_title', 'Offline Sandbox Workspaces')}
      description={t(
        'sandbox_lead_desc',
        'Mount any of the 27 Master Schema engine presets or load a custom JSON schema locally—no Spoke server needed.'
      )}
      actionLabel={t('sandbox_btn_create_short', 'Create Sandbox')}
      actionIcon={t('icon_add', 'add')}
      onAction={openSandboxWorkspaceSetup}
      secondaryActionLabel={t('sandbox_show_all_title', 'Show All Sandboxes')}
      secondaryActionIcon={t('icon_science', 'science')}
      onSecondaryAction={() => openWorkspacesDirectory('sandbox')}
    />
  );

  const overviewPinnedWorkspaces = sortWorkspacesList(
    [...games, ...externalWorkspaces, ...sandboxWorkspaces].filter((w) =>
      isWorkspacePinned(w, pinnedIds)
    ),
    {
      pinnedIds,
      recentTimestamps,
      workspaces: workspaces || [],
      activeWorkspaceId,
      sortBy: 'recent',
      prioritizePinned: false,
    }
  ).slice(0, 6);

  const inactiveUnconfiguredWorkspaces = sortWorkspacesList(
    games.filter(
      (g) =>
        matchesWorkspaceSearch(g) &&
        !isWorkspaceSetupConfigured(g, workspaces || [], activeWorkspaceId)
    ),
    {
      pinnedIds,
      recentTimestamps,
      workspaces: workspaces || [],
      activeWorkspaceId,
      sortBy: workspaceSortMode,
      prioritizePinned: true,
    }
  );

  const landingTabLabels: Record<LandingTabId, string> = {
    overview: t('overview', 'Overview'),
    workspaces: t('landing_workspaces', 'Active Workspaces'),
    news: t('landing_news', 'Sanctuary Foundry News'),
    directives: t('landing_system_directives', 'Public Documents'),
    download: isDesktop()
      ? t('release_notes_title', 'Release Notes')
      : t('landing_download_sidebar', 'Download Sanctuary OS'),
    support: t('landing_nav_feedback', 'Feedback & Support'),
    partners: t('landing_partners_tab', 'Partner Spokes'),
    legal: t('landing_legal_tab', 'Legal'),
    donations: t('wf_tab_donations', 'Donations'),
  };

  const renderFilterSection = (
    title: string,
    options: { id: string; label: string }[],
    value: string,
    onChange: (val: any) => void
  ) => (
    <div className="flex flex-col mb-5 w-full last:mb-0">
      <div className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-80 mb-2 px-1 flex items-center gap-2">
        {title}
        <div className="h-px bg-[color-mix(in_srgb,var(--text)_10%,transparent)] flex-1"></div>
      </div>
      <div className="grid grid-cols-2 gap-1">
        {options.map((opt) => {
          const active = value === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => onChange(opt.id)}
              className={`sa-dropdown-item flex items-center justify-between gap-2.5 px-3 py-2 text-[11px] capitalize tracking-wide text-left cursor-pointer ${active ? 'is-selected font-bold' : 'font-semibold'
                }`}
            >
              <span className="truncate flex items-center gap-2 min-w-0">
                {opt.label}
              </span>
              {active && (
                <span className="material-symbols-outlined !text-[15px] text-[var(--accent)] shrink-0">
                  {t('icon_check', 'check')}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );

  const renderActiveTabFilterPopoverContent = () => {
    if (activeLandingTab === 'workspaces') {
      return (
        <div className="flex flex-col w-[500px] p-4 max-w-[calc(100vw-40px)] text-left">
          {renderFilterSection(
            t('filter_status', 'Filter Status'),
            [
              { id: 'ALL', label: t('filter_all', 'All') },
              { id: 'active', label: t('active', 'Active') },
              {
                id: 'inactive',
                label: t('workspace_badge_not_setup', 'Not Setup'),
              },
              { id: 'pinned', label: t('pinned', 'Pinned') },
            ],
            workspaceStatusFilter,
            setWorkspaceStatusFilter
          )}
          {renderFilterSection(
            t('filters', 'Filters'),
            [
              {
                id: 'recent',
                label: t('workspace_sort_recent', 'Recently Loaded'),
              },
              { id: 'name', label: t('sort_alphabetical', 'Alphabetical') },
            ],
            workspaceSortMode,
            setWorkspaceSortMode
          )}
        </div>
      );
    }

    if (activeLandingTab === 'news') {
      const categories = [
        { id: 'ALL', label: t('filter_all', 'All') },
        { id: 'Announcement', label: t('cat_announcement', 'Announcement') },
        { id: 'Update', label: t('cat_update', 'Update') },
        { id: 'Blog', label: t('cat_blog', 'Blog') },
        { id: 'Press', label: t('cat_press', 'Press') },
        { id: 'Event', label: t('cat_event', 'Event') },
      ];
      return (
        <div className="flex flex-col w-[500px] p-4 max-w-[calc(100vw-40px)] text-left">
          {renderFilterSection(
            t('filter_category', 'Filter Category'),
            categories,
            newsCategoryFilter,
            setNewsCategoryFilter
          )}
        </div>
      );
    }

    if (activeLandingTab === 'directives') {
      const modules = [
        { id: 'ALL', label: t('filter_all', 'All') },
        { id: 'getting_started', label: t('sd_sec_getting_started', 'Getting Started & Migration') },
        { id: 'spokes', label: t('sd_sec_partner_spokes', 'Partner Spokes & Federation') },
        { id: 'architecture', label: t('sd_sec_arch_roadmap', 'Architecture & Roadmap') },
        { id: 'governance', label: t('sd_sec_governance_sops', 'Governance & Legal SOPs') },
      ];
      return (
        <div className="flex flex-col w-[500px] p-4 max-w-[calc(100vw-40px)] text-left">
          {renderFilterSection(
            t('filter_category', 'Filter Category'),
            modules,
            directiveModuleFilter,
            setDirectiveModuleFilter
          )}
        </div>
      );
    }

    if (activeLandingTab === 'download' && !isDesktop()) {
      const platforms = [
        { id: 'ALL', label: t('filter_all', 'All') },
        { id: 'windows', label: t('landing_win_exe', 'Windows (.exe)') },
        { id: 'mac', label: t('landing_mac_dmg', 'macOS (.dmg)') },
        { id: 'linux', label: t('landing_linux_appimage', 'Linux & SteamOS (.AppImage)') },
        { id: 'web', label: t('pwa_badge_standalone', 'Standalone PWA') },
      ];
      return (
        <div className="flex flex-col w-[500px] p-4 max-w-[calc(100vw-40px)] text-left">
          {renderFilterSection(
            t('filter_category', 'Filter Category'),
            platforms,
            downloadPlatformFilter,
            setDownloadPlatformFilter
          )}
        </div>
      );
    }

    if (activeLandingTab === 'support') {
      const sections = [
        { id: 'ALL', label: t('filter_all', 'All') },
        {
          id: 'feedback',
          label: t('landing_feedback_card_title', 'Platform Feedback'),
        },
        {
          id: 'contact',
          label: t('landing_contact_card_title', 'Direct Contact'),
        },
      ];
      return (
        <div className="flex flex-col w-[500px] p-4 max-w-[calc(100vw-40px)] text-left">
          {renderFilterSection(
            t('filter_category', 'Filter Category'),
            sections,
            supportSectionFilter,
            setSupportSectionFilter
          )}
        </div>
      );
    }

    if (activeLandingTab === 'partners') {
      const sections = [
        { id: 'ALL', label: t('filter_all', 'All') },
        {
          id: 'guide',
          label: t('landing_partners_about_btn', 'Partner Guide'),
        },
        {
          id: 'apply',
          label: t('keepers_tab_partner_apps', 'Partner Applications'),
        },
        {
          id: 'covenants',
          label: t('partner_covenants_open_btn', 'Inspect Covenants'),
        },
      ];
      return (
        <div className="flex flex-col w-[500px] p-4 max-w-[calc(100vw-40px)] text-left">
          {renderFilterSection(
            t('filter_category', 'Filter Category'),
            sections,
            partnerSectionFilter,
            setPartnerSectionFilter
          )}
        </div>
      );
    }

    if (activeLandingTab === 'legal') {
      const docs = [
        { id: 'ALL', label: t('filter_all', 'All') },
        { id: 'eula', label: t('landing_eula', 'System EULA') },
        { id: 'terms', label: t('landing_terms', 'Terms of Service') },
        { id: 'privacy', label: t('landing_privacy', 'Privacy Protocol') },
        {
          id: 'compliance',
          label: t('compliance_protocol_title', 'Compliance Protocol'),
        },
      ];
      return (
        <div className="flex flex-col w-[500px] p-4 max-w-[calc(100vw-40px)] text-left">
          {renderFilterSection(
            t('filter_category', 'Filter Category'),
            docs,
            legalDocFilter,
            setLegalDocFilter
          )}
        </div>
      );
    }

    const targets = [
      { id: 'ALL', label: t('filter_all', 'All') },
      {
        id: 'core',
        label: t('supporter_keepers_title', 'Sanctuary OS (Keepers Core)'),
      },
      {
        id: 'partners',
        label: t('landing_partners_tab', 'Partner Spokes'),
      },
    ];
    return (
      <div className="flex flex-col w-[500px] p-4 max-w-[calc(100vw-40px)] text-left">
        {renderFilterSection(
          t('filter_category', 'Filter Category'),
          targets,
          donationTargetFilter,
          setDonationTargetFilter
        )}
      </div>
    );
  };

  return (
    <div className="w-full flex flex-col items-center justify-start relative pt-0 px-0 pb-0">
      <CommandScreenLayout className="w-full">
        <ViewHeader
          title={t('landing_welcome', 'Welcome to Sanctuary OS')}
          subtitle={t(
            'landing_subtitle',
            'Your Unified Hub for community-driven game modifications, {blueprints}, and assets.'
          )}
          icon={t('icon_shield', 'shield')}
          breadcrumb={
            activeLandingTab !== 'overview'
              ? landingTabLabels[activeLandingTab]
              : undefined
          }
          onTitleClick={() => scrollToLandingSection('overview')}
        >
          {activeLandingTab !== 'overview' && (
            <ActionPill
              searchQuery={searchQuery}
              setSearchQuery={setSearchQuery}
              searchPlaceholder={
                activeLandingTab === 'workspaces'
                  ? t('ws_search_placeholder', 'Search workspaces...')
                  : t('search', 'Search...')
              }
              primaryPopover={{
                icon: t('icon_tune', 'tune'),
                label: t('filters', 'Filters'),
                content: renderActiveTabFilterPopoverContent(),
              }}
            />
          )}
        </ViewHeader>

        {/* Clean Icon + Label StatTileCarousel (No Numbers, Matching System Preferences) */}
        <StatTileCarousel>
          <DashboardStatTile
            variant="tab"
            icon={t('icon_dashboard', 'dashboard')}
            label={t('overview', 'Overview')}
            isActive={activeLandingTab === 'overview'}
            onClick={() => scrollToLandingSection('overview')}
          />
          <DashboardStatTile
            variant="tab"
            icon={t('icon_public', 'public')}
            label={t('landing_workspaces', 'Active Workspaces')}
            isActive={activeLandingTab === 'workspaces'}
            onClick={() => scrollToLandingSection('workspaces')}
          />
          <DashboardStatTile
            variant="tab"
            icon={t('icon_newspaper', 'newspaper')}
            label={t('landing_news_short', 'News')}
            isActive={activeLandingTab === 'news'}
            onClick={() => scrollToLandingSection('news')}
          />
          <DashboardStatTile
            variant="tab"
            icon={t('icon_folder_special', 'folder_special')}
            label={t('landing_directives_short', 'Directives')}
            isActive={activeLandingTab === 'directives'}
            onClick={() => scrollToLandingSection('directives')}
          />
          <DashboardStatTile
            variant="tab"
            icon={
              isDesktop()
                ? t('icon_new_releases', 'new_releases')
                : t('icon_system_update_alt', 'system_update_alt')
            }
            label={
              isDesktop()
                ? t('release_notes_title', 'Release Notes')
                : t('landing_download_sidebar', 'Download Sanctuary OS')
            }
            isActive={activeLandingTab === 'download'}
            onClick={() => scrollToLandingSection('download')}
          />
          <DashboardStatTile
            variant="tab"
            icon={t('icon_support_agent', 'support_agent')}
            label={t('landing_nav_feedback', 'Feedback & Support')}
            isActive={activeLandingTab === 'support'}
            onClick={() => scrollToLandingSection('support')}
          />
          <DashboardStatTile
            variant="tab"
            icon={t('icon_handshake', 'handshake')}
            label={t('landing_partners_tab', 'Partner Spokes')}
            isActive={activeLandingTab === 'partners'}
            onClick={() => scrollToLandingSection('partners')}
          />
          <DashboardStatTile
            variant="tab"
            icon={t('icon_gavel', 'gavel')}
            label={t('landing_legal_tab', 'Legal')}
            isActive={activeLandingTab === 'legal'}
            onClick={() => scrollToLandingSection('legal')}
          />
          <DashboardStatTile
            variant="tab"
            icon={t('icon_volunteer_activism', 'volunteer_activism')}
            label={t('wf_tab_donations', 'Donations')}
            isActive={activeLandingTab === 'donations'}
            onClick={() => scrollToLandingSection('donations')}
          />
        </StatTileCarousel>

        {/* TAB 1: OVERVIEW */}
        {activeLandingTab === 'overview' && (
          <CommandScreenBody>
            <CommandScreenMain>
              <section id="workspaces" className="flex flex-col gap-6">
                <CommandScreenSectionHeading
                  title={t('landing_workspaces', 'Active Workspaces')}
                  icon={t('icon_public', 'public')}
                  onBack={() => scrollToLandingSection('workspaces')}
                  rightSlot={
                    <PanelHeaderGroup>
                      <PanelHeaderButton
                        icon={t('icon_arrow_forward', 'arrow_forward')}
                        tooltip={t('landing_workspaces', 'Active Workspaces')}
                        onClick={() => scrollToLandingSection('workspaces')}
                      />
                    </PanelHeaderGroup>
                  }
                />
                <div className="w-full">
                  <LandingWorkspaceGrid
                    list={overviewPinnedWorkspaces}
                    loading={loading}
                    activeWorkspaceId={activeWorkspaceId}
                    workspaces={workspaces}
                    onNavigateToGame={navigateToGame}
                    pinnedIds={pinnedIds}
                    onTogglePin={handleTogglePin}
                    compact={false}
                    gridClassName="sa-card-grid w-full"
                    emptyIcon={t('icon_keep', 'keep')}
                    emptyTitle={t('ws_overview_no_pinned_title', 'No Pinned Workspaces')}
                    emptySubtitle={t(
                      'ws_overview_no_pinned_sub',
                      'Open Active Workspaces to pin your favorite communities to the Overview screen.'
                    )}
                  />
                </div>
              </section>

              <section id="news" className="flex flex-col gap-6">
                <CommandScreenSectionHeading
                  title={t('landing_news', 'Sanctuary Foundry News')}
                  icon={t('icon_campaign', 'campaign')}
                  onBack={() => scrollToLandingSection('news')}
                  rightSlot={
                    <PanelHeaderGroup>
                      <PanelHeaderButton
                        icon={t('icon_arrow_forward', 'arrow_forward')}
                        tooltip={t('landing_news_short', 'News')}
                        onClick={() => scrollToLandingSection('news')}
                      />
                    </PanelHeaderGroup>
                  }
                />
                <div className="w-full">
                  <WebNewsFeed
                    limit={3}
                    onCountChange={setNewsCount}
                    gridClassName="sa-card-grid w-full"
                    disableFeaturedSpan={true}
                  />
                </div>
              </section>

              <section id="release_notes" className="flex flex-col gap-6">
                <ReleaseNotesShowcase
                  compactOverview={true}
                  onJumpAll={() => scrollToLandingSection('download')}
                  versionLabel={
                    !isDesktop() && webDevChannelEnabled
                      ? keepersConfig.dev_build_version ||
                      `${stableVersion}-dev`
                      : stableVersion
                  }
                />
              </section>
            </CommandScreenMain>

            <CommandScreenSidebar
              title={t('wf_quick_links', 'Quick Links')}
              icon={t('icon_bolt', 'bolt')}
            >

              <CommandScreenQuickLink
                icon={t('icon_public', 'public')}
                title={t('landing_workspaces', 'Active Workspaces')}
                subtitle={`${games.length} ${t('workspace_card_overline', 'Game Workspace')}`}
                onClick={() => scrollToLandingSection('workspaces')}
              />
              {!isDesktop() && (
                <CommandScreenQuickLink
                  icon={t('icon_system_update_alt', 'system_update_alt')}
                  title={t('landing_download_sidebar', 'Download Sanctuary OS')}
                  subtitle={
                    isStandalone || isMobileDevice()
                      ? isStandalone
                        ? t(
                          'landing_web_stream_banner_top',
                          'Website & Mobile PWA • Build Stream'
                        )
                        : t(
                          'pwa_install_subtitle',
                          'Progressive Web App (iOS / Android / Web)'
                        )
                      : `${t('landing_win_exe', 'Windows (.exe)')} • ${t('landing_mac_dmg', 'macOS (.dmg)')} • PWA`
                  }
                  onClick={() => scrollToLandingSection('download')}
                />
              )}
              <CommandScreenQuickLink
                icon={t('icon_folder_special', 'folder_special')}
                title={t('landing_system_directives', 'Public Documents')}
                subtitle={t(
                  'lex_studio_nav_landing_title',
                  'Public Landing & System Directives'
                )}
                onClick={() => scrollToLandingSection('directives')}
              />
              <CommandScreenQuickLink
                icon={t('icon_volunteer_activism', 'volunteer_activism')}
                title={t(
                  'landing_support_section_title',
                  'Support Sanctuary OS & Partner Communities'
                )}
                subtitle={t(
                  'landing_support_card_badge',
                  '0% Platform Fee • +30 Days Dev Builds Per $5'
                )}
                onClick={() => scrollToLandingSection('donations')}
              />
              <CommandScreenQuickLink
                icon={t('icon_rate_review', 'rate_review')}
                title={t(
                  'landing_feedback_section_title',
                  'Platform Feedback & Core Support'
                )}
                subtitle={t(
                  'landing_feedback_card_sub',
                  'Desktop App • Website • Mobile PWA'
                )}
                onClick={() => scrollToLandingSection('feedback')}
              />
              <CommandScreenQuickLink
                icon={t('icon_handshake', 'handshake')}
                title={t('landing_partners_tab', 'Partner Spokes')}
                subtitle={t(
                  'landing_banner_partner_bottom',
                  'Community Workspace Operators • 0% Platform Fee'
                )}
                onClick={() => scrollToLandingSection('partners')}
              />
              <CommandScreenQuickLink
                icon={t('icon_gavel', 'gavel')}
                title={t('landing_legal_tab', 'Legal')}
                subtitle={`${t('landing_terms', 'Terms of Service')} • ${t('landing_privacy', 'Privacy Protocol')}`}
                onClick={() => scrollToLandingSection('legal')}
              />
            </CommandScreenSidebar>
          </CommandScreenBody>
        )}

        {/* TAB 2: WORKSPACES (Partner Spokes 4-per-row Grid + External Communities Grid Below) */}
        {activeLandingTab === 'workspaces' && (
          <div id="workspaces" className="w-full flex flex-col gap-10">
            <section className="flex flex-col gap-6">
              <CommandScreenSectionHeading
                title={t(
                  'landing_partners_tab',
                  'Partner Spokes'
                )}
                icon={t('icon_check_circle', 'check_circle')}
              />
              <div className="w-full">
                <LandingWorkspaceGrid
                  list={
                    workspaceStatusFilter === 'inactive'
                      ? inactiveUnconfiguredWorkspaces.slice(0, 6)
                      : pinnedOrActivePartnerSix
                  }
                  loading={loading}
                  activeWorkspaceId={activeWorkspaceId}
                  workspaces={workspaces}
                  onNavigateToGame={navigateToGame}
                  pinnedIds={pinnedIds}
                  onTogglePin={handleTogglePin}
                  compact={true}
                  leadCard={partnerLeadAlertCard}
                  gridClassName="sa-card-grid w-full"
                  emptyIcon={t('icon_sports_esports', 'sports_esports')}
                  emptyTitle={t('no_results', 'No matching items found.')}
                />
              </div>
            </section>

            <section className="flex flex-col gap-6">
              <CommandScreenSectionHeading
                title={t(
                  'workspace_section_external',
                  'External & Standalone Communities'
                )}
                icon={t('icon_hub', 'hub')}
              />
              <div className="w-full">
                <LandingWorkspaceGrid
                  list={pinnedExternalSix}
                  loading={false}
                  activeWorkspaceId={activeWorkspaceId}
                  workspaces={workspaces}
                  onNavigateToGame={navigateToGame}
                  pinnedIds={pinnedIds}
                  onTogglePin={handleTogglePin}
                  compact={true}
                  leadCard={externalLeadAlertCard}
                  gridClassName="sa-card-grid w-full"
                  emptyIcon={t('icon_hub', 'hub')}
                  emptyTitle={t('ext_none_connected', 'No external standalone communities connected.')}
                />
              </div>
            </section>

            {isDesktop() && (
              <section className="flex flex-col gap-6">
                <CommandScreenSectionHeading
                  title={t(
                    'workspace_section_sandbox',
                    'Offline Local Sandboxes'
                  )}
                  icon={t('icon_science', 'science')}
                />
                <div className="w-full">
                  <LandingWorkspaceGrid
                    list={pinnedSandboxSix}
                    loading={false}
                    activeWorkspaceId={activeWorkspaceId}
                    workspaces={workspaces}
                    onNavigateToGame={navigateToGame}
                    pinnedIds={pinnedIds}
                    onTogglePin={handleTogglePin}
                    compact={true}
                    leadCard={sandboxLeadAlertCard}
                    gridClassName="sa-card-grid w-full"
                    emptyIcon={t('icon_science', 'science')}
                    emptyTitle={t('sandbox_none_created', 'No offline local sandbox workspaces created yet.')}
                  />
                </div>
              </section>
            )}
          </div>
        )}

        {/* TAB 3: NEWS */}
        {activeLandingTab === 'news' && (
          <div className="w-full flex flex-col gap-10">
            <section id="news" className="flex flex-col gap-6 scroll-mt-24">
              <div id="sanctuary_foundry_news" className="hidden" />
              <div className="w-full">
                <WebNewsFeed
                  limit={100}
                  sectioned={true}
                  onCountChange={setNewsCount}
                  searchQuery={searchQuery}
                  categoryFilter={newsCategoryFilter}
                />
              </div>
            </section>
          </div>
        )}

        {/* TAB 4: DIRECTIVES */}
        {activeLandingTab === 'directives' && (
          <section
            id="system_directives"
            className="w-full flex flex-col gap-6 scroll-mt-24"
          >
            <CommandScreenSectionHeading
              title={t('landing_system_directives', 'Public Documents')}
              icon={t('icon_folder_special', 'folder_special')}
            />
            <div className="w-full">
              <WebDocumentFeed
                searchQuery={searchQuery}
                moduleFilter={directiveModuleFilter}
              />
            </div>
          </section>
        )}

        {/* TAB 5: DOWNLOAD LINKS (Web) / RELEASE NOTES (Desktop) */}
        {activeLandingTab === 'download' && (
          isDesktop() ? (
            <section className="w-full flex flex-col gap-6 z-10 relative pb-12">
              <ReleaseNotesShowcase versionLabel={stableVersion} />
            </section>
          ) : (
            <LandingDownloadSection
              isStandalone={isStandalone}
              triggerInstall={triggerInstall}
              webDevChannelEnabled={webDevChannelEnabled}
              onToggleWebDevStream={handleToggleWebDevStream}
              keepersConfig={keepersConfig}
              stableVersion={stableVersion}
              isDevUnlocked={isDevUnlocked}
              hasUserSession={Boolean(session?.user?.id)}
              searchQuery={searchQuery}
              platformFilter={downloadPlatformFilter}
            />
          )
        )}

        {/* TAB 6: FEEDBACK & SUPPORT */}
        {activeLandingTab === 'support' && (
          <LandingSupportSection
            hasAuthenticatedCitizen={Boolean(
              session?.user?.id && session.user.id !== 'local_citizen'
            )}
            myTicketsCount={myPlatformTickets.length}
            onOpenMyTickets={() => {
              fetchMyPlatformTickets();
              setIsMyTicketsDrawerOpen(true);
            }}
            onOpenFeedbackChannel={openFeedbackChannel}
            onOpenDirectContact={() => {
              setContactChannel('Direct Contact - General');
              setActiveContactStep(0);
              setMaxContactStep(0);
              setIsContactDrawerOpen(true);
            }}
            onOpenKeeperApplication={() => {
              resetKeeperFlow();
              setIsKeeperAppDrawerOpen(true);
            }}
            searchQuery={searchQuery}
            supportFilter={supportSectionFilter}
          />
        )}

        {/* TAB 7: PARTNER SPOKES */}
        {activeLandingTab === 'partners' && (
          <LandingPartnersSection
            stableVersion={stableVersion}
            onOpenPartnerGuide={() => {
              setAboutPartnerStage('what');
              setIsAboutPartnerDrawerOpen(true);
            }}
            onOpenPartnerApplication={() => {
              setActivePartnerStep(0);
              setMaxPartnerStep(0);
              setIsPartnerDrawerOpen(true);
            }}
            onOpenPartnerCovenants={() =>
              setActivePartnerCovenant('PartnersAgreement')
            }
            approvedPartnerTicket={approvedPartnerTicket}
            onOpenPartnerDirectConnect={(tk) => setDirectConnectTicket(tk)}
            searchQuery={searchQuery}
            partnerFilter={partnerSectionFilter}
          />
        )}

        {/* TAB 8: LEGAL */}
        {activeLandingTab === 'legal' && (
          <LandingLegalSection
            searchQuery={searchQuery}
            legalFilter={legalDocFilter}
            onOpenLegalNoticeFlow={() => {
              setContactChannel('Direct Contact - Legal & Compliance');
              setActiveContactStep(0);
              setMaxContactStep(0);
              setIsContactDrawerOpen(true);
            }}
          />
        )}

        {/* TAB 9: DONATIONS */}
        {activeLandingTab === 'donations' && (
          <LandingDonationsSection
            hasUserSession={Boolean(session?.user?.id)}
            pendingWebCheckout={pendingWebCheckout}
            keepersConfig={keepersConfig}
            games={games}
            onOpenVerifyDrawer={() => setIsVerifyDrawerOpen(true)}
            onNavigateAuth={() => setView('auth')}
            onDonateCardClick={handleDonateCardClick}
            searchQuery={searchQuery}
            donationFilter={donationTargetFilter}
          />
        )}

        {/* DRAWER 1 & 2 & 4: FEEDBACK, DIRECT CONTACT & MY PLATFORM TICKETS */}
        <LandingSupportDrawers
          isFeedbackDrawerOpen={isFeedbackDrawerOpen}
          setIsFeedbackDrawerOpen={setIsFeedbackDrawerOpen}
          resetFeedbackFlow={resetFeedbackFlow}
          isSubmittingFeedback={isSubmittingFeedback}
          handleSubmitPlatformFeedback={handleSubmitPlatformFeedback}
          feedbackPlatform={feedbackPlatform}
          setFeedbackPlatform={setFeedbackPlatform}
          feedbackStream={feedbackStream}
          setFeedbackStream={setFeedbackStream}
          feedbackSentiment={feedbackSentiment}
          setFeedbackSentiment={setFeedbackSentiment}
          feedbackBugChannel={feedbackBugChannel}
          setFeedbackBugChannel={setFeedbackBugChannel}
          feedbackTitle={feedbackTitle}
          setFeedbackTitle={setFeedbackTitle}
          feedbackBody={feedbackBody}
          setFeedbackBody={setFeedbackBody}
          feedbackDiagnostics={feedbackDiagnostics}
          setFeedbackDiagnostics={setFeedbackDiagnostics}
          feedbackAutoLogs={feedbackAutoLogs}
          setFeedbackAutoLogs={setFeedbackAutoLogs}
          isEditingAutoTelemetry={isEditingAutoTelemetry}
          setIsEditingAutoTelemetry={setIsEditingAutoTelemetry}
          activeFbStep={activeFbStep}
          setActiveFbStep={setActiveFbStep}
          maxFbStep={maxFbStep}
          setMaxFbStep={setMaxFbStep}
          autoCapturePlatformDiagnostics={autoCapturePlatformDiagnostics}
          handleManualLogUpload={handleManualLogUpload}
          isContactDrawerOpen={isContactDrawerOpen}
          setIsContactDrawerOpen={setIsContactDrawerOpen}
          resetContactFlow={resetContactFlow}
          isSubmittingContact={isSubmittingContact}
          handleSubmitDirectContact={handleSubmitDirectContact}
          contactChannel={contactChannel}
          setContactChannel={setContactChannel}
          contactReplyTo={contactReplyTo}
          setContactReplyTo={setContactReplyTo}
          contactSubject={contactSubject}
          setContactSubject={setContactSubject}
          contactBody={contactBody}
          setContactBody={setContactBody}
          activeContactStep={activeContactStep}
          setActiveContactStep={setActiveContactStep}
          maxContactStep={maxContactStep}
          setMaxContactStep={setMaxContactStep}
          sessionEmail={session?.user?.email}
          games={games}
          legalDraft={legalDraft}
          setLegalDraft={setLegalDraft}
          isMyTicketsDrawerOpen={isMyTicketsDrawerOpen}
          setIsMyTicketsDrawerOpen={setIsMyTicketsDrawerOpen}
          myPlatformTickets={myPlatformTickets}
          selectedMyTicket={selectedMyTicket}
          setSelectedMyTicket={setSelectedMyTicket}
          fetchMyPlatformTickets={fetchMyPlatformTickets}
        />

        {/* DRAWER 3, 3B & 3D: PARTNER APPLICATION, STACKED COVENANTS & KEEPER APPLICATION */}
        <LandingApplicationDrawers
          isPartnerDrawerOpen={isPartnerDrawerOpen}
          setIsPartnerDrawerOpen={setIsPartnerDrawerOpen}
          resetPartnerFlow={resetPartnerFlow}
          isSubmittingPartner={isSubmittingPartner}
          handleSubmitPartnerApplication={handleSubmitPartnerApplication}
          partnerGate1={partnerGate1}
          setPartnerGate1={setPartnerGate1}
          partnerGate2={partnerGate2}
          setPartnerGate2={setPartnerGate2}
          partnerGate3={partnerGate3}
          setPartnerGate3={setPartnerGate3}
          partnerGate4={partnerGate4}
          setPartnerGate4={setPartnerGate4}
          reviewedPartnersDoc={reviewedPartnersDoc}
          setReviewedPartnersDoc={setReviewedPartnersDoc}
          reviewedComplianceDoc={reviewedComplianceDoc}
          setReviewedComplianceDoc={setReviewedComplianceDoc}
          partnerGameTitle={partnerGameTitle}
          setPartnerGameTitle={setPartnerGameTitle}
          partnerExtensions={partnerExtensions}
          setPartnerExtensions={setPartnerExtensions}
          partnerLeadContact={partnerLeadContact}
          setPartnerLeadContact={setPartnerLeadContact}
          partnerCommunityUrl={partnerCommunityUrl}
          setPartnerCommunityUrl={setPartnerCommunityUrl}
          partnerTeamSize={partnerTeamSize}
          setPartnerTeamSize={setPartnerTeamSize}
          partnerInfraReadiness={partnerInfraReadiness}
          setPartnerInfraReadiness={setPartnerInfraReadiness}
          partnerSupabaseUrl={partnerSupabaseUrl}
          setPartnerSupabaseUrl={setPartnerSupabaseUrl}
          partnerSupabaseAnonKey={partnerSupabaseAnonKey}
          setPartnerSupabaseAnonKey={setPartnerSupabaseAnonKey}
          partnerValidationReport={partnerValidationReport}
          isValidatingPartnerDb={isValidatingPartnerDb}
          partnerValidationError={partnerValidationError}
          onValidatePartnerDatabase={handleValidatePartnerDatabase}
          canSimulateTestApplication={osRole === 'keeper'}
          isSandboxSimulationMode={isPartnerSandboxSimulation}
          onLoadSandboxTestApplication={() => {
            const sampleSpoke = (games || []).find(
              (g: any) =>
                /^https:\/\//i.test(String(g?.supabase_url || '')) &&
                Boolean(g?.supabase_anon_key)
            );
            setIsPartnerSandboxSimulation(true);
            if (sampleSpoke) {
              setPartnerSupabaseUrlState(String(sampleSpoke.supabase_url).trim());
              setPartnerSupabaseAnonKeyState(
                String(sampleSpoke.supabase_anon_key).trim()
              );
            }
            if (!partnerGameTitle.trim()) {
              setPartnerGameTitle('Test Partner Spoke (Sandbox)');
            }
            if (!partnerExtensions.trim()) {
              setPartnerExtensions('.zip, .json, .bin');
            }
            if (!partnerLeadContact.trim()) {
              setPartnerLeadContact(
                session?.user?.user_metadata?.username
                  ? `@${session.user.user_metadata.username}`
                  : '@test_wayfinder'
              );
            }
            if (partnerVision.trim().length < 50) {
              setPartnerVision(
                'Sandbox simulation of the Partner Spoke Application pipeline, live v15 64-table & 223-policy Row-Level Security validation, pre-onboarding external Citizen-only preview, and shared 5-stage bilateral onboarding checklist.'
              );
            }
            setReviewedPartnersDoc(true);
            setReviewedComplianceDoc(true);
            setPartnerGate4(true);
            setPartnerValidationReport(null);
            setPartnerValidationError(null);
            pushToast(
              t(
                'spoke_sandbox_sim_loaded_toast',
                'Test Spoke sandbox coordinates loaded! Click Validate Spoke Database & RLS to run the live probe.'
              ),
              'info'
            );
          }}
          partnerVision={partnerVision}
          setPartnerVision={setPartnerVision}
          activePartnerStep={activePartnerStep}
          setActivePartnerStep={setActivePartnerStep}
          maxPartnerStep={maxPartnerStep}
          setMaxPartnerStep={setMaxPartnerStep}
          activePartnerCovenant={activePartnerCovenant}
          setActivePartnerCovenant={setActivePartnerCovenant}
          covenantViewMode={covenantViewMode}
          setCovenantViewMode={setCovenantViewMode}
          syncedCovenantDocs={syncedCovenantDocs}
          stableVersion={stableVersion}
          isKeeperAppDrawerOpen={isKeeperAppDrawerOpen}
          setIsKeeperAppDrawerOpen={setIsKeeperAppDrawerOpen}
          resetKeeperFlow={resetKeeperFlow}
          isSubmittingKeeper={isSubmittingKeeper}
          handleSubmitKeeperApplication={handleSubmitKeeperApplication}
          keeperGate1={keeperGate1}
          setKeeperGate1={setKeeperGate1}
          keeperGate2={keeperGate2}
          setKeeperGate2={setKeeperGate2}
          keeperGate3={keeperGate3}
          setKeeperGate3={setKeeperGate3}
          keeperFocus={keeperFocus}
          setKeeperFocus={setKeeperFocus}
          keeperHandle={keeperHandle}
          setKeeperHandle={setKeeperHandle}
          keeperContact={keeperContact}
          setKeeperContact={setKeeperContact}
          keeperPortfolio={keeperPortfolio}
          setKeeperPortfolio={setKeeperPortfolio}
          keeperAvailability={keeperAvailability}
          setKeeperAvailability={setKeeperAvailability}
          keeperExperienceLevel={keeperExperienceLevel}
          setKeeperExperienceLevel={setKeeperExperienceLevel}
          keeperTimezone={keeperTimezone}
          setKeeperTimezone={setKeeperTimezone}
          keeperSkills={keeperSkills}
          setKeeperSkills={setKeeperSkills}
          keeperExperience={keeperExperience}
          setKeeperExperience={setKeeperExperience}
          keeperMotivation={keeperMotivation}
          setKeeperMotivation={setKeeperMotivation}
          activeKeeperStep={activeKeeperStep}
          setActiveKeeperStep={setActiveKeeperStep}
          maxKeeperStep={maxKeeperStep}
          setMaxKeeperStep={setMaxKeeperStep}
          sessionEmail={session?.user?.email}
        />

        {/* DRAWER 3C: ABOUT PARTNER SPOKES & SETUP GUIDE (ROADMAP TIMELINE FLOW) */}
        <LandingPartnerGuideDrawer
          isOpen={isAboutPartnerDrawerOpen}
          onClose={() => setIsAboutPartnerDrawerOpen(false)}
          activeStage={aboutPartnerStage}
          setActiveStage={setAboutPartnerStage}
          stableVersion={stableVersion}
          onInspectCovenants={() =>
            setActivePartnerCovenant('PartnersAgreement')
          }
          onStartPartnerApplication={() => {
            setIsAboutPartnerDrawerOpen(false);
            setActivePartnerStep(0);
            setMaxPartnerStep(0);
            setIsPartnerDrawerOpen(true);
          }}
        />

        {/* DRAWER 3E: PARTNER SPOKE ONBOARDING & DIRECT CONNECT HUB */}
        <PartnerDirectConnectSidePanel
          isOpen={Boolean(directConnectTicket)}
          onClose={() => setDirectConnectTicket(null)}
          ticket={directConnectTicket}
          onConnected={() => {
            fetchMyPlatformTickets();
          }}
          onTicketUpdated={(updated) => {
            setDirectConnectTicket(updated);
            fetchMyPlatformTickets();
          }}
          onOpenTicketDossier={(tk) => {
            setSelectedMyTicket(tk);
          }}
        />

        {/* DRAWER 5: VERIFY COMPLETED DONATION */}
        <LandingVerifyDonationDrawer
          isOpen={isVerifyDrawerOpen}
          onClose={() => setIsVerifyDrawerOpen(false)}
          isVerifyingDonation={isVerifyingDonation}
          onVerifyWebDonation={handleVerifyWebDonation}
          isDevUnlocked={isDevUnlocked}
          devBuildUntil={devBuildUntil}
          pendingTargetName={pendingWebCheckout?.targetName}
          verifyReceiptInput={verifyReceiptInput}
          setVerifyReceiptInput={setVerifyReceiptInput}
          verifyAmountUsd={verifyAmountUsd}
          setVerifyAmountUsd={setVerifyAmountUsd}
        />

        {/* DRAWER 6: COMMUNITY SUPPORT & PERKS SIDEPANEL (LOCKED TO SELECTED HUB OR SPOKE) */}
        <CommunitySupportSidePanel
          isOpen={Boolean(selectedSupportPanelId)}
          onClose={() => setSelectedSupportPanelId(null)}
          initialPartnerId={selectedSupportPanelId || undefined}
          singlePartnerOnly={true}
          onSuccess={() => {
            refreshSupporterStatus();
          }}
        />
      </CommandScreenLayout>

      {/* 3D Liquid Glass Footer Bar (Crisp Legibility Over Any Wallpaper) */}
      <footer className="w-full pt-8 pb-10 mt-6 relative z-10 max-md:pb-[100px] scroll-mt-24">
        <div className="w-full glass-panel rounded-2xl px-5 py-4 border border-[color-mix(in_srgb,var(--text)_14%,transparent)] flex flex-col md:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[20px] text-[var(--accent)]">
                {t('icon_shield', 'shield')}
              </span>
            </div>
            <div className="text-xs font-black uppercase tracking-widest text-[var(--text)]">
              {t(
                'landing_copyright',
                'Sanctuary OS © 2026 Sanctuary Foundry'
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-center md:justify-end gap-2.5">
            <button
              type="button"
              onClick={() =>
                window.dispatchEvent(
                  new CustomEvent('open_legal_doc', { detail: 'eula' })
                )
              }
              className="px-3.5 py-2 rounded-xl glass-surface sa-glass-pill-hover border border-[color-mix(in_srgb,var(--text)_14%,transparent)] text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] hover:text-[var(--text)] transition-all duration-300 flex items-center gap-1.5 cursor-pointer"
            >
              <span className="material-symbols-outlined !text-[14px] text-[var(--accent)]">
                {t('icon_gavel', 'gavel')}
              </span>
              <span>{t('landing_eula', 'System EULA')}</span>
            </button>
            <button
              type="button"
              onClick={() =>
                window.dispatchEvent(
                  new CustomEvent('open_legal_doc', { detail: 'terms' })
                )
              }
              className="px-3.5 py-2 rounded-xl glass-surface sa-glass-pill-hover border border-[color-mix(in_srgb,var(--text)_14%,transparent)] text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] hover:text-[var(--text)] transition-all duration-300 flex items-center gap-1.5 cursor-pointer"
            >
              <span className="material-symbols-outlined !text-[14px] text-[var(--accent)]">
                {t('icon_description', 'description')}
              </span>
              <span>{t('landing_terms', 'Terms of Service')}</span>
            </button>
            <button
              type="button"
              onClick={() =>
                window.dispatchEvent(
                  new CustomEvent('open_legal_doc', { detail: 'privacy' })
                )
              }
              className="px-3.5 py-2 rounded-xl glass-surface sa-glass-pill-hover border border-[color-mix(in_srgb,var(--text)_14%,transparent)] text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] hover:text-[var(--text)] transition-all duration-300 flex items-center gap-1.5 cursor-pointer"
            >
              <span className="material-symbols-outlined !text-[14px] text-[var(--accent)]">
                {t('icon_shield', 'shield')}
              </span>
              <span>{t('landing_privacy', 'Privacy Protocol')}</span>
            </button>
            <button
              type="button"
              onClick={() =>
                window.dispatchEvent(
                  new CustomEvent('open_legal_doc', { detail: 'compliance' })
                )
              }
              className="px-3.5 py-2 rounded-xl glass-surface sa-glass-pill-hover border border-[color-mix(in_srgb,var(--text)_14%,transparent)] text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] hover:text-[var(--text)] transition-all duration-300 flex items-center gap-1.5 cursor-pointer"
            >
              <span className="material-symbols-outlined !text-[14px] text-[var(--accent)]">
                {t('icon_verified_user', 'verified_user')}
              </span>
              <span>
                {t('compliance_protocol_title', 'Compliance Protocol')}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setContactChannel('Direct Contact - Legal & Compliance');
                setActiveContactStep(0);
                setMaxContactStep(0);
                setIsContactDrawerOpen(true);
              }}
              className="px-3.5 py-2 rounded-xl glass-surface sa-glass-pill-hover border border-[color-mix(in_srgb,var(--text)_14%,transparent)] text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] hover:text-[var(--text)] transition-all duration-300 flex items-center gap-1.5 cursor-pointer"
            >
              <span className="material-symbols-outlined !text-[14px] text-[var(--warning)]">
                {t('icon_policy', 'policy')}
              </span>
              <span>
                {t('landing_footer_dmca_report', 'DMCA & Report Abuse')}
              </span>
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
