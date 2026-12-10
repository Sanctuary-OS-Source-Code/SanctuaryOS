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
});
