import type { SpokeApplicationValidationReport } from "./spokeHealthClient";

export type OnboardingOwnerSide = "applicant" | "keepers" | "both";
export type OnboardingStageStatus = "done" | "in_progress" | "action_required" | "pending";

export interface PartnerOnboardingChecklistItem {
  id: string;
  labelKey: string;
  labelFallback: string;
  descKey: string;
  descFallback: string;
  owner: OnboardingOwnerSide;
  done: boolean;
  completedAt?: string | null;
  interactiveToggleKey?:
    | "master_schema_configured"
    | "categories_and_branding_configured"
    | "moderation_team_ready";
}

export interface PartnerOnboardingStage {
  stageNumber: 1 | 2 | 3 | 4 | 5;
  id: string;
  titleKey: string;
  titleFallback: string;
  subtitleKey: string;
  subtitleFallback: string;
  icon: string;
  owner: OnboardingOwnerSide;
  status: OnboardingStageStatus;
  items: PartnerOnboardingChecklistItem[];
}

export interface PartnerOnboardingComputedModel {
  currentStageNumber: 1 | 2 | 3 | 4 | 5;
  onboardingStatus:
    | "draft"
    | "pending_review"
    | "changes_requested"
    | "approved_awaiting_connect"
    | "connected"
    | "ready_for_live_review"
    | "live"
    | "rejected";
  waitingOn: "applicant" | "keepers" | "complete" | "closed";
  completedCount: number;
  totalCount: number;
  stages: PartnerOnboardingStage[];
  validationReport: SpokeApplicationValidationReport | null;
  externalUserTestVerified: boolean;
  externalUserTestAt: string | null;
  externalUserTestBy: string | null;
  externalUserTestNote: string | null;
}

export function computePartnerOnboardingModel(params: {
  ticket?: any | null;
  linkedGame?: any | null;
  draftState?: {
    hasValidatedDb: boolean;
    hasAcceptedCovenants: boolean;
    hasCompletedDossier: boolean;
    validationReport?: SpokeApplicationValidationReport | null;
  };
}): PartnerOnboardingComputedModel {
  const { ticket, linkedGame, draftState } = params;
  const pApp = ticket?.metadata?.partner_application || {};
  const checklist = pApp.onboarding_checklist || {};
  const ticketStatusUpper = String(ticket?.status || "").toUpperCase();
  const rawOnboardingStatus = String(pApp.onboarding_status || "").toLowerCase();

  const isDraft = !ticket && !linkedGame;
  const isRejected = Boolean(ticket) && ticketStatusUpper === "REJECTED";

  const gameLaunchStage = String(
    linkedGame?.launch_stage || pApp.current_launch_stage || ""
  ).toLowerCase();
  const hasValidHttpsUrl = /^https:\/\//i.test(String(linkedGame?.supabase_url || ""));
  const isLaunchedLive =
    rawOnboardingStatus === "live" ||
    Boolean(checklist.launched_live) ||
    (gameLaunchStage === "live" && linkedGame?.is_keepers_only !== true);

  const isConnected =
    isLaunchedLive ||
    rawOnboardingStatus === "connected" ||
    rawOnboardingStatus === "ready_for_live_review" ||
    Boolean(checklist.founder_direct_connected) ||
    Boolean(pApp.connected_at) ||
    Boolean(
      hasValidHttpsUrl &&
        (linkedGame?.has_credential ||
          (!ticket && linkedGame?.has_credential !== false))
    );

  const isApprovedSlot =
    isConnected ||
    rawOnboardingStatus === "approved_awaiting_connect" ||
    ticketStatusUpper === "APPROVED" ||
    Boolean(pApp.approved_game_id) ||
    Boolean(checklist.keeper_approved_slot) ||
    Boolean(linkedGame?.id);

  const validationReport: SpokeApplicationValidationReport | null =
    (isDraft ? draftState?.validationReport : pApp.validation_report) || null;

  const dbValidated = isDraft
    ? Boolean(draftState?.hasValidatedDb)
    : Boolean(
        validationReport?.is_ready ||
          checklist.db_and_rls_validated ||
          isConnected ||
          (hasValidHttpsUrl && Number(linkedGame?.spoke_schema_version || 0) >= 12)
      );

  const covenantsAccepted = isDraft
    ? Boolean(draftState?.hasAcceptedCovenants)
    : Boolean(
        pApp.partners_covenant_accepted !== false || checklist.covenants_accepted
      );

  const dossierSubmitted = !isDraft;

  const externalUserTestVerified = Boolean(
    pApp.external_user_test_verified ||
      checklist.keeper_external_user_tested ||
      isApprovedSlot
  );

  const masterSchemaConfigured = Boolean(
    isLaunchedLive ||
      checklist.master_schema_configured ||
      pApp.live_schema_detected
  );
  const categoriesConfigured = Boolean(
    isLaunchedLive || checklist.categories_and_branding_configured
  );
  const moderationTeamReady = Boolean(
    isLaunchedLive || checklist.moderation_team_ready
  );
  const readyForLiveReview = Boolean(
    isLaunchedLive ||
      rawOnboardingStatus === "ready_for_live_review" ||
      checklist.ready_for_live_review
  );

  let onboardingStatus: PartnerOnboardingComputedModel["onboardingStatus"] = "draft";
  if (isRejected) {
    onboardingStatus = "rejected";
  } else if (isLaunchedLive) {
    onboardingStatus = "live";
  } else if (readyForLiveReview && isConnected) {
    onboardingStatus = "ready_for_live_review";
  } else if (isConnected) {
    onboardingStatus = "connected";
  } else if (isApprovedSlot) {
    onboardingStatus = "approved_awaiting_connect";
  } else if (!isDraft) {
    onboardingStatus = "pending_review";
  }

  // Stage 1: Database & RLS Provisioning (Applicant)
  const stage1Done = dbValidated && covenantsAccepted && dossierSubmitted;
  const stage1Items: PartnerOnboardingChecklistItem[] = [
    {
      id: "s1_db_rls",
      labelKey: "spoke_onboard_s1_i1_lbl",
      labelFallback: "Provision Spoke Supabase & Pass Live Table/RLS Validation",
      descKey: "spoke_onboard_s1_i1_desc",
      descFallback:
        "Execute schema.sql in Supabase SQL Editor and pass Sanctuary OS's 64-table, 220+ RLS policy, Data API grant, and user-mode isolation checks using public coordinates only.",
      owner: "applicant",
      done: dbValidated,
      completedAt:
        checklist.db_and_rls_validated_at || pApp.db_validated_at || null,
    },
    {
      id: "s1_covenants",
      labelKey: "spoke_onboard_s1_i2_lbl",
      labelFallback: "Accept Partners Agreement & Compliance Protocol",
      descKey: "spoke_onboard_s1_i2_desc",
      descFallback:
        "Commit to 100% bilateral data sovereignty (Cut the Cord), 0% non-custodial donations, Zero-PII privacy, and statutory compliance.",
      owner: "applicant",
      done: covenantsAccepted,
      completedAt:
        checklist.covenants_accepted_at || pApp.covenants_accepted_at || null,
    },
    {
      id: "s1_submit",
      labelKey: "spoke_onboard_s1_i3_lbl",
      labelFallback: "Submit Validated Technical & Governance Dossier",
      descKey: "spoke_onboard_s1_i3_desc",
      descFallback:
        "Transmit target game metadata, supported {Mod} formats, governance plan, and public user-only coordinates to Keepers Core.",
      owner: "applicant",
      done: dossierSubmitted,
      completedAt: checklist.dossier_submitted_at || ticket?.created_at || null,
    },
  ];

  // Stage 2: External Citizen Test & Architectural Review (Keepers Core)
  const stage2Done = stage1Done && externalUserTestVerified && isApprovedSlot;
  const stage2Items: PartnerOnboardingChecklistItem[] = [
    {
      id: "s2_ext_test",
      labelKey: "spoke_onboard_s2_i1_lbl",
      labelFallback: "External {Citizen}-Mode Connection & RLS Verification",
      descKey: "spoke_onboard_s2_i1_desc",
      descFallback:
        "Keepers connect externally to the applying Spoke strictly as a regular {Citizen} (zero special permissions) to verify live reads, RLS boundaries, and external reachability.",
      owner: "keepers",
      done: externalUserTestVerified,
      completedAt:
        pApp.external_user_test_at ||
        checklist.keeper_external_user_tested_at ||
        null,
    },
    {
      id: "s2_approve_slot",
      labelKey: "spoke_onboard_s2_i2_lbl",
      labelFallback: "Approve Dossier & Provision Pre-Launch Onboarding Slot",
      descKey: "spoke_onboard_s2_i2_desc",
      descFallback:
        "Keepers Core verifies game workspace scope, reserves the canonical Schema ID, and unlocks Split-Custody Direct Connect for the Founding Wayfinder.",
      owner: "keepers",
      done: isApprovedSlot,
      completedAt:
        pApp.approved_at || checklist.keeper_approved_slot_at || null,
    },
  ];

  // Stage 3: Split-Custody Direct Connect & Vault Seal (Applicant / Wayfinder)
  const stage3Done = stage2Done && isConnected;
  const stage3Items: PartnerOnboardingChecklistItem[] = [
    {
      id: "s3_mint_seal",
      labelKey: "spoke_onboard_s3_i1_lbl",
      labelFallback: "Mint & Seal One-Time spk_gw_... Token via Direct Connect",
      descKey: "spoke_onboard_s3_i1_desc",
      descFallback:
        "Run SELECT public.mint_spoke_gateway_token(); in Supabase SQL Editor and seal it in Partner Direct Connect (never sent via plaintext email or chat).",
      owner: "applicant",
      done: isConnected,
      completedAt:
        pApp.connected_at || checklist.founder_direct_connected_at || null,
    },
    {
      id: "s3_wayfinder_mount",
      labelKey: "spoke_onboard_s3_i2_lbl",
      labelFallback: "Auto-Provision Founding Wayfinder & Mount Pre-Launch Workspace",
      descKey: "spoke_onboard_s3_i2_desc",
      descFallback:
        "Sanctuary OS seeds network status, promotes the Founding Wayfinder on the Spoke, and mounts the workspace in Pre-Launch Testing.",
      owner: "both",
      done: isConnected,
      completedAt: pApp.connected_at || null,
    },
  ];

  // Stage 4: Pre-Launch Workspace Configuration (Founding Wayfinder)
  const stage4Done =
    stage3Done &&
    masterSchemaConfigured &&
    categoriesConfigured &&
    moderationTeamReady &&
    readyForLiveReview;
  const stage4Items: PartnerOnboardingChecklistItem[] = [
    {
      id: "s4_schema",
      labelKey: "spoke_onboard_s4_i1_lbl",
      labelFallback: "Publish Game Master Schema (Extensions, Routes & Load Order)",
      descKey: "spoke_onboard_s4_i1_desc",
      descFallback:
        "Configure supported {Mod} extensions, multi-root install routes, conflict radar rules, and cache/log targets in Master Schema Studio.",
      owner: "applicant",
      done: masterSchemaConfigured,
      completedAt: checklist.master_schema_configured_at || null,
      interactiveToggleKey: "master_schema_configured",
    },
    {
      id: "s4_branding",
      labelKey: "spoke_onboard_s4_i2_lbl",
      labelFallback: "Seed Categories, {Chameleon} Theme & {Lexicon} Branding",
      descKey: "spoke_onboard_s4_i2_desc",
      descFallback:
        "Populate game categories/tags and tailor default Spoke aesthetics and domain terminology in Wayfinder Operations.",
      owner: "applicant",
      done: categoriesConfigured,
      completedAt: checklist.categories_and_branding_configured_at || null,
      interactiveToggleKey: "categories_and_branding_configured",
    },
    {
      id: "s4_moderation",
      labelKey: "spoke_onboard_s4_i3_lbl",
      labelFallback: "Appoint Moderation Team & Request Go-Live Review",
      descKey: "spoke_onboard_s4_i3_desc",
      descFallback:
        "Verify Architects/Oversight staff clearances and signal Keepers Core that Pre-Launch Testing is ready for public launch.",
      owner: "applicant",
      done: moderationTeamReady && readyForLiveReview,
      completedAt:
        checklist.ready_for_live_review_at ||
        pApp.ready_for_live_requested_at ||
        null,
      interactiveToggleKey: "moderation_team_ready",
    },
  ];

  // Stage 5: Final Readiness Audit & Public Hub Go-Live (Keepers Core & Spoke)
  const stage5Done = stage4Done && isLaunchedLive;
  const stage5Items: PartnerOnboardingChecklistItem[] = [
    {
      id: "s5_final_audit",
      labelKey: "spoke_onboard_s5_i1_lbl",
      labelFallback: "Final Keepers Core Health & Schema Readiness Check",
      descKey: "spoke_onboard_s5_i1_desc",
      descFallback:
        "Keepers verify live Spoke database health, sealed gateway handshake, and published Master Schema integrity.",
      owner: "keepers",
      done: isLaunchedLive || (readyForLiveReview && dbValidated),
      completedAt: pApp.launched_live_at || null,
    },
    {
      id: "s5_go_live",
      labelKey: "spoke_onboard_s5_i2_lbl",
      labelFallback: "Promote Spoke to Live Public Hub Directory",
      descKey: "spoke_onboard_s5_i2_desc",
      descFallback:
        "Workspace transitions from Pre-Launch Testing to Live Public Spoke across Desktop, Web, and Mobile PWA for all {Citizens}.",
      owner: "both",
      done: isLaunchedLive,
      completedAt:
        pApp.launched_live_at || checklist.launched_live_at || null,
    },
  ];

  let currentStageNumber: 1 | 2 | 3 | 4 | 5 = 1;
  if (!stage1Done) currentStageNumber = 1;
  else if (!stage2Done) currentStageNumber = 2;
  else if (!stage3Done) currentStageNumber = 3;
  else if (!stage4Done) currentStageNumber = 4;
  else currentStageNumber = 5;

  const resolveStageStatus = (
    num: 1 | 2 | 3 | 4 | 5,
    done: boolean
  ): OnboardingStageStatus => {
    if (done) return "done";
    if (isRejected) return "pending";
    if (currentStageNumber === num) return "in_progress";
    return "pending";
  };

  const stages: PartnerOnboardingStage[] = [
    {
      stageNumber: 1,
      id: "stage_1_provision",
      titleKey: "spoke_onboard_stage1_title",
      titleFallback: "Stage 1 • Spoke Database & RLS Validation",
      subtitleKey: "spoke_onboard_stage1_sub",
      subtitleFallback: "Applicant Provisions Supabase & Passes OS Readiness Audit",
      icon: "database",
      owner: "applicant",
      status: resolveStageStatus(1, stage1Done),
      items: stage1Items,
    },
    {
      stageNumber: 2,
      id: "stage_2_review",
      titleKey: "spoke_onboard_stage2_title",
      titleFallback: "Stage 2 • External {Citizen} Test & Dossier Review",
      subtitleKey: "spoke_onboard_stage2_sub",
      subtitleFallback: "Keepers Test Spoke Externally as Regular User & Approve Slot",
      icon: "person_check",
      owner: "keepers",
      status: resolveStageStatus(2, stage2Done),
      items: stage2Items,
    },
    {
      stageNumber: 3,
      id: "stage_3_connect",
      titleKey: "spoke_onboard_stage3_title",
      titleFallback: "Stage 3 • Split-Custody Direct Connect",
      subtitleKey: "spoke_onboard_stage3_sub",
      subtitleFallback: "Founder Seals One-Time spk_gw_... Token & Enters Pre-Launch",
      icon: "sync_lock",
      owner: "applicant",
      status: resolveStageStatus(3, stage3Done),
      items: stage3Items,
    },
    {
      stageNumber: 4,
      id: "stage_4_configure",
      titleKey: "spoke_onboard_stage4_title",
      titleFallback: "Stage 4 • Pre-Launch Workspace Setup",
      subtitleKey: "spoke_onboard_stage4_sub",
      subtitleFallback: "Master Schema, Taxonomy, Branding & Moderation Readiness",
      icon: "tune",
      owner: "applicant",
      status: resolveStageStatus(4, stage4Done),
      items: stage4Items,
    },
    {
      stageNumber: 5,
      id: "stage_5_live",
      titleKey: "spoke_onboard_stage5_title",
      titleFallback: "Stage 5 • Public Hub Launch",
      subtitleKey: "spoke_onboard_stage5_sub",
      subtitleFallback: "Final Keepers Check & Live Global Directory Activation",
      icon: "rocket_launch",
      owner: "both",
      status: resolveStageStatus(5, stage5Done),
      items: stage5Items,
    },
  ];

  const allItems = stages.flatMap((s) => s.items);
  const completedCount = allItems.filter((i) => i.done).length;
  const totalCount = allItems.length;

  let waitingOn: PartnerOnboardingComputedModel["waitingOn"] = "applicant";
  if (isRejected) {
    waitingOn = "closed";
  } else if (stage5Done) {
    waitingOn = "complete";
  } else if (currentStageNumber === 2 || currentStageNumber === 5) {
    waitingOn = "keepers";
  } else {
    waitingOn = "applicant";
  }

  return {
    currentStageNumber,
    onboardingStatus,
    waitingOn,
    completedCount,
    totalCount,
    stages,
    validationReport,
    externalUserTestVerified,
    externalUserTestAt:
      pApp.external_user_test_at ||
      checklist.keeper_external_user_tested_at ||
      null,
    externalUserTestBy: pApp.external_user_test_by_username || null,
    externalUserTestNote: pApp.external_user_test_note || null,
  };
}
