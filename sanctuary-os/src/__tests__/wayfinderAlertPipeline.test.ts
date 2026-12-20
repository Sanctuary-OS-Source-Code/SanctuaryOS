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

import { useStore } from "../store";
import {
  WAYFINDER_DIRECTIVE_CATEGORIES,
  copyKeeperTemplateToWayfinderPost,
  formatBroadcastAudienceSummary,
  hasForwardableCitizenTemplate,
  isAllBroadcastWayfindersSelected,
  matchesWayfinderBroadcastAudience,
  parseBroadcastAudienceTokens,
} from "../utils/wayfinderAlertPipeline";
import {
  detectIdentityDemotion,
  getIdentityRoleRank,
} from "../hub-components/IdentityMatrix";
import { humanizeComplianceBroadcastMarkdown } from "../side-panels/MasonPostViewer";
import { formatCleanInfractionCardTitle } from "../side-panels/SpokeInfractionDossierSidePanel";
import { isMasonDmcaNoticeActive } from "../side-panels/MasonDmcaDisputeSidePanel";
import { isMasonComplianceFlagActive } from "../side-panels/MasonComplianceAppealSidePanel";
import { formatOverviewTabMeta } from "../components/universal/UniversalLayout";
import {
  formatAuditTableLabel,
  isAuditRowVisibleForScope,
} from "../lib/audit";
import { resolveRateLimitTier } from "../../supabase/functions/game-gateway/rateLimitAndAuth.ts";

describe("wayfinderAlertPipeline", () => {
  beforeEach(() => {
    useStore.getState().setWayfinderDrafts(() => ({}));
  });

  it("parses comma-separated, JSON-array, and array target_audience formats", () => {
    expect(parseBroadcastAudienceTokens("Community Alpha Wayfinders, Test Wayfinders")).toEqual([
      "Community Alpha Wayfinders",
      "Test Wayfinders",
    ]);
    expect(parseBroadcastAudienceTokens('["All Communities"]')).toEqual(["All Communities"]);
    expect(parseBroadcastAudienceTokens(["Wayfinders", "All"])).toEqual(["Wayfinders", "All"]);
    expect(WAYFINDER_DIRECTIVE_CATEGORIES).toContain("Malware Alert");
    expect(WAYFINDER_DIRECTIVE_CATEGORIES).not.toContain("PipelineConfig");
  });

  it("matches global and Spoke-specific Wayfinder broadcasts while rejecting other Spokes and internal rows", () => {
    const spokeCtx = {
      spokeId: "11111111-2222-3333-4444-555555555555",
      spokeName: "Community Alpha",
      schemaId: "ALPHA",
      schemaDisplayName: "Community Alpha",
    };

    expect(
      matchesWayfinderBroadcastAudience(
        {
          category: "Malware Alert",
          target_audience: "Community Alpha Wayfinders,Test Wayfinders",
        },
        spokeCtx
      )
    ).toBe(true);

    expect(
      matchesWayfinderBroadcastAudience(
        {
          category: "Information",
          target_audience: "All Communities",
        },
        spokeCtx
      )
    ).toBe(true);

    expect(
      matchesWayfinderBroadcastAudience(
        {
          category: "Alert",
          target_audience: "Other Community Wayfinders",
        },
        spokeCtx
      )
    ).toBe(false);

    expect(
      matchesWayfinderBroadcastAudience(
        {
          category: "PipelineConfig",
          target_audience: "All",
        },
        spokeCtx
      )
    ).toBe(false);
  });

  it("copies strictly the attached forwardable_template for clean zero-edit Citizen posts", () => {
    const postWithoutTemplate = {
      id: "internal-only-1",
      title: "Internal Wayfinder Guidance",
      message: "Internal Wayfinder eyes only — do not forward.",
      category: "Alert",
      is_pinned: "true",
      forwardable_template: null,
    };
    expect(hasForwardableCitizenTemplate(postWithoutTemplate)).toBe(false);
    expect(copyKeeperTemplateToWayfinderPost(postWithoutTemplate)).toBe(false);
    expect(useStore.getState().wayfinderDrafts.new).toBeUndefined();

    let navigated = false;
    const postWithCleanTemplate = {
      id: "60505ba7-4dbb-47e1-82d4-d1ff65bb0470",
      title: "[Wayfinder Directive] Elevated Malware Risk",
      message: "Internal context for Wayfinders and Oversight teams.",
      category: "Malware Alert",
      is_pinned: "true",
      forwardable_template: {
        title: "Security Advisory: Verify External Downloads",
        description: "Official community security advisory.",
        content: "## Community Security Advisory\nOnly install verified downloads.",
        delivery_method: "Alert",
        category: "Malware Alert",
        is_urgent: true,
        action_required: "Review Required",
        image_url: "https://example.com/advisory.png",
      },
    };

    expect(hasForwardableCitizenTemplate(postWithCleanTemplate)).toBe(true);
    const copied = copyKeeperTemplateToWayfinderPost(postWithCleanTemplate, {
      onNavigateToWayfinderDispatch: () => {
        navigated = true;
      },
    });

    expect(copied).toBe(true);
    expect(navigated).toBe(true);
    const draft = useStore.getState().wayfinderDrafts.new;
    expect(draft).toBeTruthy();
    expect(draft._autoOpenEditor).toBe(true);
    expect(draft.title).toBe("Security Advisory: Verify External Downloads");
    expect(draft.description).toBe("Official community security advisory.");
    expect(draft.targetAudience).toEqual(["Citizens"]);
    expect(draft.deliveryMethod).toBe("Alert");
    expect(draft.isUrgent).toBe(true);
    expect(draft.category).toBe("Malware Alert");
    expect(draft.actionRequired).toBe("Review Required");
    expect(draft.imageUrl).toBe("https://example.com/advisory.png");
    expect(draft.content).toBe("## Community Security Advisory\nOnly install verified downloads.");
  });

  it("collapses target_audience to All when all Partner Spoke Wayfinders are selected", () => {
    const twoSpokes = ["Community Alpha", "Test"];
    expect(
      isAllBroadcastWayfindersSelected(
        "Community Alpha Wayfinders, Test Wayfinders",
        twoSpokes
      )
    ).toBe(true);
    expect(
      formatBroadcastAudienceSummary(
        "Community Alpha Wayfinders, Test Wayfinders",
        twoSpokes,
        { allLabel: "All" }
      )
    ).toEqual({
      isAll: true,
      display: "All",
      items: ["Community Alpha Wayfinders", "Test Wayfinders"],
    });

    // Also collapses for a non-Keeper client that only sees the live Spoke when >=2 Wayfinders covering it are selected
    expect(
      formatBroadcastAudienceSummary(
        "Community Alpha Wayfinders, Test Wayfinders",
        ["Community Alpha"],
        { allLabel: "All" }
      ).display
    ).toBe("All");

    // Does NOT collapse when only 1 of 2 Partner Spokes is targeted
    expect(
      formatBroadcastAudienceSummary(
        "Community Alpha Wayfinders",
        twoSpokes,
        { allLabel: "All" }
      )
    ).toEqual({
      isAll: false,
      display: "Community Alpha Wayfinders",
      items: ["Community Alpha Wayfinders"],
    });
  });

  it("cleans verbose DMCA compliance alert titles and redundant Target Identifiers / boilerplate in Global Alert markdown", () => {
    const titleParsed = formatCleanInfractionCardTitle(
      "Urgent Compliance Directive — DMCA Notice #d083fe95 (Counter Window: 263h overdue)"
    );
    expect(titleParsed.cleanTitle).toBe("DMCA Notice #d083fe95");
    expect(titleParsed.windowHint).toBe("Counter Window: 263h overdue");

    const legacyAlertMd = [
      "## Global Alert",
      "",
      "### Partner Spoke Compliance Escalation (d083fe95-1111-2222-3333-444444444444)",
      "",
      "Sanctuary Foundry Keepers Core requires immediate Wayfinder / Oversight action.",
      "",
      "- **Notice Reference:** `d083fe95-1111-2222-3333-444444444444`",
      "- **Reported Target:** Command Suite",
      "- **Current Queue Status:** `COUNTER_NOTICE_PENDING_10_14D`",
      "- **Target Identifiers:** `995e48ce-aaaa-bbbb-cccc-dddddddddddd`",
      "",
      "### Keeper Directive",
      "Test",
      "",
      "Open **Wayfinder Operations → Command → DMCA & Legal** to complete statutory triage immediately.",
    ].join("\n");

    const humanized = humanizeComplianceBroadcastMarkdown(legacyAlertMd);
    expect(humanized).toContain("## Partner Spoke Compliance Escalation (#d083fe95)");
    expect(humanized).toContain("Counter-Notice Window (10–14 Business Days)");
    expect(humanized).toContain("- **Reported Target:** Command Suite");
    expect(humanized).not.toContain("Target Identifiers");
    expect(humanized).not.toContain("Open **Wayfinder Operations");
    expect(humanized).toContain("- **Keeper Directive:** Test");

    const withAssetAndUrl =
      "Check [Lexicon: Spanish Default](asset://lexicon/2328f20e-0491-4adf-89b5-2d41b666a05a) and https://cdn.example.com/2328f20e-0491-4adf-89b5-2d41b666a05a.png for ref d083fe95-1111-2222-3333-444444444444.";
    const humanizedAsset = humanizeComplianceBroadcastMarkdown(withAssetAndUrl);
    expect(humanizedAsset).toContain("asset://lexicon/2328f20e-0491-4adf-89b5-2d41b666a05a");
    expect(humanizedAsset).toContain("https://cdn.example.com/2328f20e-0491-4adf-89b5-2d41b666a05a.png");
    expect(humanizedAsset).toContain("ref #d083fe95.");
  });

  it("detects identity role demotions and verified Mason privilege revocations", () => {
    expect(getIdentityRoleRank("wayfinder")).toBeGreaterThan(
      getIdentityRoleRank("oversight")
    );
    expect(getIdentityRoleRank("oversight")).toBeGreaterThan(
      getIdentityRoleRank("architect")
    );
    expect(getIdentityRoleRank("mason")).toBeGreaterThan(
      getIdentityRoleRank("citizen")
    );

    expect(
      detectIdentityDemotion({
        previousRole: "architect",
        nextRole: "mason",
        wasMasonVerified: true,
        nextMasonVerified: true,
      })
    ).toMatchObject({
      isDemotion: true,
      isRoleLowered: true,
      isMasonVerificationRevoked: false,
    });

    expect(
      detectIdentityDemotion({
        previousRole: "mason",
        nextRole: "mason",
        wasMasonVerified: true,
        nextMasonVerified: false,
      })
    ).toMatchObject({
      isDemotion: true,
      isMasonVerificationRevoked: true,
    });

    expect(
      detectIdentityDemotion({
        previousRole: "citizen",
        nextRole: "architect",
        wasMasonVerified: false,
        nextMasonVerified: false,
      }).isDemotion
    ).toBe(false);
  });

  it("classifies active Mason DMCA dispute statuses and read-tier rate limiting for list_mason_dmca_notices", () => {
    expect(resolveRateLimitTier("list_mason_dmca_notices").bucketName).toBe("read");
    expect(
      isMasonDmcaNoticeActive({
        id: "1",
        relay_status: "SPOKE_PENDING_SLA",
      } as any)
    ).toBe(true);
    expect(
      isMasonDmcaNoticeActive({
        id: "2",
        relay_status: "COUNTER_NOTICE_PENDING_10_14D",
      } as any)
    ).toBe(true);
    expect(
      isMasonDmcaNoticeActive({
        id: "3",
        relay_status: "RESTORED",
      } as any)
    ).toBe(false);
    expect(
      isMasonDmcaNoticeActive({
        id: "4",
        relay_status: "REJECTED_INVALID",
      } as any)
    ).toBe(false);
  });

  it("classifies 9-tier Mason compliance appeal actions and excludes Tier 7 REPORT Act records", () => {
    expect(resolveRateLimitTier("list_mason_compliance_flags").bucketName).toBe("read");
    expect(resolveRateLimitTier("list_spoke_compliance_appeals").bucketName).toBe("read");
    expect(resolveRateLimitTier("submit_mason_compliance_appeal").bucketName).toBe("mutation");
    expect(isMasonComplianceFlagActive({ compliance_tier: 0 } as any)).toBe(false);
    expect(isMasonComplianceFlagActive({ compliance_tier: 1 } as any)).toBe(true);
    expect(isMasonComplianceFlagActive({ compliance_tier: 2 } as any)).toBe(true);
    expect(isMasonComplianceFlagActive({ compliance_tier: 6 } as any)).toBe(true);
    expect(isMasonComplianceFlagActive({ compliance_tier: 7 } as any)).toBe(false);
    expect(isMasonComplianceFlagActive({ compliance_tier: 8 } as any)).toBe(true);
  });

  it("formats Elevated Hub Overview StatTile issue counts and fallback states", () => {
    const tMock = (_k: string, f?: string) => f || _k;
    expect(
      formatOverviewTabMeta({
        issueCount: 3,
        fallbackNumber: 12,
        hasDanger: true,
        t: tMock,
      })
    ).toEqual({
      icon: "notifications_active",
      number: "3 Issues",
      colorClass: "text-[var(--danger)]",
    });
    expect(
      formatOverviewTabMeta({
        issueCount: 1,
        fallbackNumber: 12,
        t: tMock,
      })
    ).toEqual({
      icon: "notifications_active",
      number: "1 Issue",
      colorClass: "text-[var(--warning)]",
    });
    expect(
      formatOverviewTabMeta({
        issueCount: 0,
        fallbackNumber: 12,
        t: tMock,
      })
    ).toEqual({
      icon: "dashboard",
      number: "12",
      colorClass: undefined,
    });
  });

  it("enforces scope visibility and labels for dual Hub/Spoke legal & compliance audit logs", () => {
    const dmcaLog = {
      action: "DMCA Triage Action: VALIDATE_TAKEDOWN",
      target_table: "dmca_compliance_notices",
      target_name: "Classic Stove",
      reason: "Notice validated under 17 U.S.C. § 512",
    };
    const appealLog = {
      action: "Submitted Compliance Appeal (Tier 2)",
      target_table: "compliance_appeals",
      target_name: "Classic Stove",
      reason: "Appeal submitted by linked creator",
    };
    const infractionLog = {
      action: "Recorded Spoke Compliance Infraction (high)",
      target_table: "spoke_compliance_infractions",
      target_name: "Missed 48h SLA",
      reason: "Remediation required",
    };
    const reportActLog = {
      action: "Tier 7 REPORT Act Lockdown & Evidence Capsule Sealed",
      target_table: "report_act_preservations",
      target_name: "Capsule #1",
      reason: "18 U.S.C. § 2258A 1-Year Statutory Preservation",
    };

    // Public Citizens never see internal legal notices, appeals, infractions, or REPORT Act rows
    expect(isAuditRowVisibleForScope(dmcaLog, "public")).toBe(false);
    expect(isAuditRowVisibleForScope(appealLog, "public")).toBe(false);
    expect(isAuditRowVisibleForScope(infractionLog, "public")).toBe(false);
    expect(isAuditRowVisibleForScope(reportActLog, "public")).toBe(false);

    // Spoke Oversight & Wayfinder see DMCA notices, Compliance Appeals, and Spoke Infractions
    expect(isAuditRowVisibleForScope(dmcaLog, "oversight")).toBe(true);
    expect(isAuditRowVisibleForScope(appealLog, "oversight")).toBe(true);
    expect(isAuditRowVisibleForScope(infractionLog, "oversight")).toBe(true);
    expect(isAuditRowVisibleForScope(dmcaLog, "wayfinder")).toBe(true);
    expect(isAuditRowVisibleForScope(appealLog, "wayfinder")).toBe(true);
    expect(isAuditRowVisibleForScope(infractionLog, "wayfinder")).toBe(true);

    // Statutory Guardrail: Tier 7 REPORT Act logs remain strictly Keepers-only (zero tip-off)
    expect(isAuditRowVisibleForScope(reportActLog, "oversight")).toBe(false);
    expect(isAuditRowVisibleForScope(reportActLog, "wayfinder")).toBe(false);
    expect(isAuditRowVisibleForScope(reportActLog, "keepers")).toBe(true);

    expect(formatAuditTableLabel("dmca_compliance_notices")).toBe("DMCA & Legal");
    expect(formatAuditTableLabel("compliance_appeals")).toBe("Compliance Appeals");
    expect(formatAuditTableLabel("spoke_compliance_infractions")).toBe("Compliance Infractions");
    expect(formatAuditTableLabel("report_act_preservations")).toBe("REPORT Act Vault");
  });
});
