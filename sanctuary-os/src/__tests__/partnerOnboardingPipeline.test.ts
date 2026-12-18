import { describe, expect, it, beforeEach, vi } from "vitest";

vi.hoisted(() => {
  const store = new Map<string, string>();
  const mockLocalStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
  };
  Object.defineProperty(globalThis, "localStorage", {
    value: mockLocalStorage,
    configurable: true,
  });
});

import { computePartnerOnboardingModel } from "../utils/partnerOnboardingChecklist";
import {
  buildPublicSpokeUplinkBundle,
  findExternalWorkspace,
  parseExternalUplinkBundle,
  upsertExternalWorkspaceFromBundle,
} from "../utils/externalWorkspaces";
import { resolveRateLimitTier } from "../../supabase/functions/game-gateway/rateLimitAndAuth.ts";

describe("partnerOnboardingPipeline", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("computes draft Stage 1 progress before Partner Spoke Application submission", () => {
    const draftEmpty = computePartnerOnboardingModel({
      draftState: {
        hasValidatedDb: false,
        hasAcceptedCovenants: false,
        hasCompletedDossier: false,
      },
    });
    expect(draftEmpty.onboardingStatus).toBe("draft");
    expect(draftEmpty.currentStageNumber).toBe(1);
    expect(draftEmpty.waitingOn).toBe("applicant");
    expect(draftEmpty.completedCount).toBe(0);
    expect(draftEmpty.totalCount).toBe(12);

    const draftValidated = computePartnerOnboardingModel({
      draftState: {
        hasValidatedDb: true,
        hasAcceptedCovenants: true,
        hasCompletedDossier: true,
      },
    });
    expect(draftValidated.currentStageNumber).toBe(1);
    expect(draftValidated.completedCount).toBe(2);
  });

  it("transitions across all 5 bilateral onboarding stages from pending review to live", () => {
    // Stage 2: Submitted & awaiting Keeper external Citizen test + slot approval
    const s2Ticket = {
      id: "11111111-1111-4111-8111-111111111111",
      status: "NEW",
      created_at: "2026-12-18T00:00:00Z",
      metadata: {
        partner_application: {
          onboarding_status: "pending_review",
          partners_covenant_accepted: true,
          validation_report: { is_ready: true },
          onboarding_checklist: {
            db_and_rls_validated: true,
            covenants_accepted: true,
            dossier_submitted: true,
          },
        },
      },
    };
    const m2 = computePartnerOnboardingModel({ ticket: s2Ticket });
    expect(m2.currentStageNumber).toBe(2);
    expect(m2.onboardingStatus).toBe("pending_review");
    expect(m2.waitingOn).toBe("keepers");
    expect(m2.completedCount).toBe(3);

    // Stage 3: Keeper tested externally & approved onboarding slot -> waiting on Founder Direct Connect
    const s3Ticket = {
      ...s2Ticket,
      status: "APPROVED",
      metadata: {
        partner_application: {
          ...s2Ticket.metadata.partner_application,
          onboarding_status: "approved_awaiting_connect",
          approved_game_id: "22222222-2222-4222-8222-222222222222",
          external_user_test_verified: true,
          onboarding_checklist: {
            ...s2Ticket.metadata.partner_application.onboarding_checklist,
            keeper_external_user_tested: true,
            keeper_approved_slot: true,
          },
        },
      },
    };
    const m3 = computePartnerOnboardingModel({ ticket: s3Ticket });
    expect(m3.currentStageNumber).toBe(3);
    expect(m3.onboardingStatus).toBe("approved_awaiting_connect");
    expect(m3.waitingOn).toBe("applicant");
    expect(m3.completedCount).toBe(5);

    // Stage 4: Direct Connect sealed -> Pre-Launch Workspace Setup
    const s4Ticket = {
      ...s3Ticket,
      status: "RESOLVED",
      metadata: {
        partner_application: {
          ...s3Ticket.metadata.partner_application,
          onboarding_status: "connected",
          connected_at: "2026-12-18T01:00:00Z",
          onboarding_checklist: {
            ...s3Ticket.metadata.partner_application.onboarding_checklist,
            founder_direct_connected: true,
          },
        },
      },
    };
    const m4 = computePartnerOnboardingModel({ ticket: s4Ticket });
    expect(m4.currentStageNumber).toBe(4);
    expect(m4.onboardingStatus).toBe("connected");
    expect(m4.waitingOn).toBe("applicant");
    expect(m4.completedCount).toBe(7);

    // Stage 5: Founder marks Pre-Launch Setup complete -> awaiting Keeper Go-Live promotion
    const s5ReadyTicket = {
      ...s4Ticket,
      status: "PENDING",
      metadata: {
        partner_application: {
          ...s4Ticket.metadata.partner_application,
          onboarding_status: "ready_for_live_review",
          onboarding_checklist: {
            ...s4Ticket.metadata.partner_application.onboarding_checklist,
            master_schema_configured: true,
            categories_and_branding_configured: true,
            moderation_team_ready: true,
            ready_for_live_review: true,
          },
        },
      },
    };
    const m5Ready = computePartnerOnboardingModel({ ticket: s5ReadyTicket });
    expect(m5Ready.currentStageNumber).toBe(5);
    expect(m5Ready.onboardingStatus).toBe("ready_for_live_review");
    expect(m5Ready.waitingOn).toBe("keepers");
    expect(m5Ready.completedCount).toBe(11);

    // Stage 5 Complete: Live Public Spoke
    const m5Live = computePartnerOnboardingModel({
      ticket: s5ReadyTicket,
      linkedGame: { id: "22222222-2222-4222-8222-222222222222", launch_stage: "live" },
    });
    expect(m5Live.onboardingStatus).toBe("live");
    expect(m5Live.waitingOn).toBe("complete");
    expect(m5Live.completedCount).toBe(12);
  });

  it("builds public user-only uplink bundles with zero secrets and enforces enforce_user_only external preview flags", () => {
    const bundle = buildPublicSpokeUplinkBundle({
      name: "Community Engine Alpha",
      schemaId: "engine_alpha",
      supabaseUrl: "https://exampleproject.supabase.co/",
      supabaseAnonKey: "sb_publishable_test_public_key_1234567890",
    });
    expect(bundle.startsWith("SANCTUARY-UPLINK://")).toBe(true);

    const parsed = parseExternalUplinkBundle(bundle);
    expect(parsed).toMatchObject({
      name: "Community Engine Alpha",
      schema_id: "ENGINE_ALPHA",
      supabase_url: "https://exampleproject.supabase.co",
      supabase_anon_key: "sb_publishable_test_public_key_1234567890",
    });
    expect((parsed as any)?.spoke_gateway_token).toBeUndefined();

    const previewWs = upsertExternalWorkspaceFromBundle(bundle, {
      confirmProvenance: true,
      enforceUserOnly: true,
      onboardingPreviewTicketId: "tk-123",
      onboardingPreviewGameTitle: "Community Engine Alpha",
      previousWorkspaceId: "default_workspace",
    });
    expect(previewWs?.enforce_user_only).toBe(true);
    expect(previewWs?.onboarding_preview_ticket_id).toBe("tk-123");
    expect(findExternalWorkspace(previewWs?.id)?.enforce_user_only).toBe(true);
  });

  it("assigns ceremony rate-limiting to pre-auth Spoke validation and application endpoints", () => {
    expect(resolveRateLimitTier("validate_applying_spoke_database").bucketName).toBe(
      "ceremony"
    );
    expect(resolveRateLimitTier("submit_validated_partner_application").bucketName).toBe(
      "ceremony"
    );
  });

  it("synthesizes live Spoke Control checklist stages for pre-existing Spokes without a ticket", () => {
    const liveSpokeModel = computePartnerOnboardingModel({
      ticket: null,
      linkedGame: {
        id: "33333333-3333-4333-8333-333333333333",
        name: "Existing Live Spoke",
        schema_id: "EXISTING",
        supabase_url: "https://existing.supabase.co",
        launch_stage: "live",
        is_keepers_only: false,
        spoke_schema_version: 15,
      },
    });
    expect(liveSpokeModel.onboardingStatus).toBe("live");
    expect(liveSpokeModel.completedCount).toBe(12);
    expect(liveSpokeModel.waitingOn).toBe("complete");

    const preLaunchSpokeModel = computePartnerOnboardingModel({
      ticket: null,
      linkedGame: {
        id: "44444444-4444-4444-8444-444444444444",
        name: "Pre-Launch Spoke",
        schema_id: "PRELAUNCH",
        supabase_url: "https://prelaunch.supabase.co",
        launch_stage: "staff_testing",
        has_credential: true,
        is_keepers_only: false,
        spoke_schema_version: 15,
      },
    });
    expect(preLaunchSpokeModel.onboardingStatus).toBe("connected");
    expect(preLaunchSpokeModel.currentStageNumber).toBe(4);
  });
});
