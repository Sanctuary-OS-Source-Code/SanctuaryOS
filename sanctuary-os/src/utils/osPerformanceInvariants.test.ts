import { beforeAll, describe, expect, it, vi } from "vitest";

beforeAll(() => {
  if (typeof globalThis.localStorage === "undefined") {
    const store = new Map<string, string>();
    (globalThis as any).localStorage = {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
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
  }
});

describe("Cross-platform Sanctuary OS performance invariants", () => {
  it("suppresses the 45ms gamepad polling interval when no controller is connected", async () => {
    const { shouldRunGamepadPollingLoop } = await import(
      "../side-panels/command-palette/useCommandPaletteGamepad"
    );
    expect(shouldRunGamepadPollingLoop(false, false, false)).toBe(false);
    expect(shouldRunGamepadPollingLoop(true, false, false)).toBe(true);
    expect(shouldRunGamepadPollingLoop(false, true, false)).toBe(true);
    expect(shouldRunGamepadPollingLoop(false, false, true)).toBe(true);
  });

  it("does not eagerly fetch or compile the Hunspell dictionary on SpellChecker construction", async () => {
    const fetchSpy = vi.fn();
    const prevFetch = globalThis.fetch;
    (globalThis as any).fetch = fetchSpy;
    try {
      const { SpellChecker } = await import("./SpellChecker");
      const instance = new SpellChecker();
      expect(instance.initialized).toBe(false);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(instance.isCorrect("sanctuary")).toBe(true);
    } finally {
      (globalThis as any).fetch = prevFetch;
    }
  });

  it("filters non-glass DOM attribute mutations in O(1) and bounds the WebGL2 overlay blit LRU cache", async () => {
    const { isRelevantGlassAttributeTarget, storeOverlayBlitBitmap } = await import(
      "../SystemBackground"
    );

    const makeMockElement = (tagName: string, classes: string[], attrs: string[] = []) =>
      ({
        tagName,
        classList: {
          contains: (cls: string) => classes.includes(cls),
        },
        hasAttribute: (attr: string) => attrs.includes(attr),
      }) as unknown as HTMLElement;

    // Plain inputs, spans, buttons, and rows are skipped immediately in O(1)
    expect(isRelevantGlassAttributeTarget(makeMockElement("INPUT", ["px-3"]), "class")).toBe(false);
    expect(isRelevantGlassAttributeTarget(makeMockElement("DIV", ["flex"]), "style")).toBe(false);

    // Shell overlays and glass panels/surfaces are recognized accurately
    expect(
      isRelevantGlassAttributeTarget(makeMockElement("DIV", ["sa-side-panel-window"]), "style")
    ).toBe(true);
    expect(
      isRelevantGlassAttributeTarget(makeMockElement("DIV", ["glass-panel"]), "class")
    ).toBe(true);
    expect(
      isRelevantGlassAttributeTarget(makeMockElement("DIV", ["glass-panel"]), "style")
    ).toBe(false);
    expect(isRelevantGlassAttributeTarget(makeMockElement("NAV", []), "style")).toBe(true);

    // LRU cache bounds, promotes accessed entries, and immediately zeroes 2D backing buffers on eviction
    const evictedCanvas = { width: 800, height: 1200 };
    const keptCanvas = { width: 600, height: 900 };
    const nextCanvas = { width: 400, height: 80 };
    const cache = new Map<string, { width: number; height: number }>();
    storeOverlayBlitBitmap(cache, "drawer-600", keptCanvas, 2);
    storeOverlayBlitBitmap(cache, "drawer-800", evictedCanvas, 2);
    storeOverlayBlitBitmap(cache, "drawer-600", keptCanvas, 2);
    storeOverlayBlitBitmap(cache, "pill-title", nextCanvas, 2);

    expect(cache.size).toBe(2);
    expect(cache.has("drawer-800")).toBe(false);
    expect(evictedCanvas.width).toBe(0);
    expect(evictedCanvas.height).toBe(0);
    expect(keptCanvas.width).toBe(600);
    expect(cache.get("drawer-600")).toBe(keptCanvas);
    expect(cache.get("pill-title")).toBe(nextCanvas);
  });

  it("reuses cached Nexus Tier-0 homeStats summaries without re-downloading full catalog tables", async () => {
    const {
      NEXUS_CACHE_SCHEMA_REV,
      NEXUS_CACHE_TTL_MS,
      resolveCachedNexusCatalogSummary,
    } = await import("./nexusCatalogStats");

    const summaryOnlyCache = {
      schemaRev: NEXUS_CACHE_SCHEMA_REV,
      lastSummaryFetch: 1000,
      homeStats: {
        artifacts: 2480,
        blueprints: 5,
        lexicons: 2,
        chameleons: 2,
        templates: 0,
        creationKits: 0,
      },
    };

    const hit = resolveCachedNexusCatalogSummary(summaryOnlyCache, 5000);
    expect(hit).toEqual({
      artifacts: 2480,
      blueprints: 5,
      lexicons: 2,
      chameleons: 2,
      templates: 0,
      creationKits: 0,
      total: 2489,
    });

    // Expired TTL or outdated schemaRev must return null cleanly
    expect(
      resolveCachedNexusCatalogSummary(summaryOnlyCache, 1000 + NEXUS_CACHE_TTL_MS + 1)
    ).toBeNull();
    expect(
      resolveCachedNexusCatalogSummary({ ...summaryOnlyCache, schemaRev: 0 }, 5000)
    ).toBeNull();
  });

  it("compares large flat and nested lexicon dictionaries in O(N) without false positives", async () => {
    const { areFlatDictionariesEqual, areNestedDictionariesEqual } = await import(
      "../LexiconContext"
    );

    const baseA: Record<string, string> = {};
    const baseB: Record<string, string> = {};
    for (let i = 0; i < 2000; i++) {
      baseA[`key_${i}`] = `Value ${i}`;
      baseB[`key_${i}`] = `Value ${i}`;
    }

    expect(areFlatDictionariesEqual(baseA, baseB)).toBe(true);
    baseB.key_1999 = "Changed";
    expect(areFlatDictionariesEqual(baseA, baseB)).toBe(false);

    expect(
      areNestedDictionariesEqual(
        { "en-default": baseA, "en-sanctuary": { a: "1" } },
        { "en-default": { ...baseA }, "en-sanctuary": { a: "1" } }
      )
    ).toBe(true);
    expect(
      areNestedDictionariesEqual(
        { "en-default": baseA, "en-sanctuary": { a: "1" } },
        { "en-default": baseA, "en-sanctuary": { a: "2" } }
      )
    ).toBe(false);
  });

  it("reuses hydrated SQLite master cache on silent boot when disk hashes match and invalidates on any file change", async () => {
    const {
      RADAR_CLOUD_SYNC_TTL_MS,
      canReuseHydratedVaultMasterCache,
    } = await import("../hooks/useRadarLogic");

    const hydratedModList = [
      {
        hash: "virtual_suite",
        isVirtual: true,
        isSynced: true,
        flavors: [
          { hash: "sha_a", name: "ModA.mod", isSynced: true },
          { hash: "sha_b", name: "ModB.mod", isSynced: true },
        ],
      },
      { hash: "sha_a", name: "ModA.mod", isSynced: true },
      { hash: "sha_b", name: "ModB.mod", isSynced: true },
      { hash: "sha_c", name: "Standalone.mod", isSynced: false },
    ];
    const scannedLocalMods = [
      { hash: "sha_a", name: "ModA.mod" },
      { hash: "sha_b", name: "ModB.mod" },
      { hash: "sha_c", name: "Standalone.mod" },
    ];

    const now = 1_000_000;
    expect(
      canReuseHydratedVaultMasterCache(hydratedModList, scannedLocalMods, now - 60_000, now)
    ).toBe(true);

    // Any added, modified, removed, quarantined, or expired entry forces a fresh cloud radar sweep
    expect(
      canReuseHydratedVaultMasterCache(
        hydratedModList,
        [...scannedLocalMods, { hash: "sha_new", name: "NewMod.mod" }],
        now - 60_000,
        now
      )
    ).toBe(false);
    expect(
      canReuseHydratedVaultMasterCache(
        hydratedModList,
        scannedLocalMods.slice(0, 2),
        now - 60_000,
        now
      )
    ).toBe(false);
    expect(
      canReuseHydratedVaultMasterCache(
        hydratedModList,
        [
          { hash: "sha_a", name: "ModA.mod", status: "QUARANTINED", compliance_tier: 8 },
          { hash: "sha_b", name: "ModB.mod" },
          { hash: "sha_c", name: "Standalone.mod" },
        ],
        now - 60_000,
        now
      )
    ).toBe(false);
    expect(
      canReuseHydratedVaultMasterCache(
        hydratedModList,
        scannedLocalMods,
        now - RADAR_CLOUD_SYNC_TTL_MS - 1,
        now
      )
    ).toBe(false);
  });

  it("persists and restores Nexus catalog summary across full desktop app restarts via localStorage", async () => {
    const {
      NEXUS_CACHE_SCHEMA_REV,
      readPersistedNexusCatalogSummary,
    } = await import("./nexusCatalogStats");

    const storageKey = `sanctuary_nexus_summary_v${NEXUS_CACHE_SCHEMA_REV}_test_spoke`;
    localStorage.setItem(
      storageKey,
      JSON.stringify({
        ts: Date.now(),
        summary: {
          artifacts: 120,
          blueprints: 4,
          lexicons: 1,
          chameleons: 2,
          templates: 1,
          creationKits: 1,
          total: 129,
        },
      })
    );

    expect(readPersistedNexusCatalogSummary("TEST_SPOKE", false)?.total).toBe(129);

    // Zero-count mock responses from unmounted Spoke clients must never poison persisted cache reads
    localStorage.setItem(
      storageKey,
      JSON.stringify({
        ts: Date.now(),
        summary: {
          artifacts: 0,
          blueprints: 0,
          lexicons: 0,
          chameleons: 0,
          templates: 0,
          creationKits: 0,
          total: 0,
        },
      })
    );
    expect(readPersistedNexusCatalogSummary("TEST_SPOKE", true)).toBeNull();
    localStorage.removeItem(storageKey);
  });

  it("queries blueprints.artifacts (never non-existent blueprints.mods) and slims persisted Nexus recent feed", async () => {
    const {
      fetchNexusTier0CatalogSummary,
      invalidateNexusCatalogCache,
      persistNexusRecentFeed,
      readPersistedNexusRecentFeed,
    } = await import("./nexusCatalogStats");

    invalidateNexusCatalogCache({ dispatchEvent: false });

    const selectedColumnsByTable: Record<string, string> = {};
    const mockSupabase = {
      from(table: string) {
        return {
          select(cols: string) {
            selectedColumnsByTable[table] = cols;
            const chain: any = {
              eq: () => chain,
              in: () => chain,
              or: () => chain,
              order: () => chain,
              range: async () => ({
                data:
                  table === "mods"
                    ? [
                        {
                          id: "mod-1",
                          name: "Sample Verified Artifact",
                          master_author: "Jay",
                          mason_id: "mason-1",
                          compliance_tier: 0,
                          has_pending_flag: false,
                          status: "verified",
                          mod_versions: [{ dna_hash: "sha256_abc" }],
                        },
                      ]
                    : table === "blueprints"
                      ? [
                          {
                            id: "bp-1",
                            artifacts: [{ name: "Sample.mod", hash: "sha256_abc" }],
                            is_public: true,
                            is_market_listed: true,
                            compliance_tier: 0,
                            has_pending_flag: false,
                          },
                        ]
                      : [],
                count: table === "mods" || table === "blueprints" ? 1 : 0,
                error: null,
              }),
            };
            return chain;
          },
        };
      },
    };

    const summary = await fetchNexusTier0CatalogSummary(mockSupabase, {
      forceRefresh: true,
      workspaceId: "UNIT_SPOKE",
    });
    expect(selectedColumnsByTable.blueprints).toContain("artifacts");
    expect(selectedColumnsByTable.blueprints).not.toContain("mods");
    expect(summary.artifacts).toBe(1);
    expect(summary.blueprints).toBe(1);
    expect(summary.total).toBe(2);

    persistNexusRecentFeed(
      [
        {
          id: "lex-1",
          name: "Large Pack",
          feed_type: "lexicon",
          is_public: true,
          has_pending_flag: false,
          json_data: { huge_key: "x".repeat(50_000) },
        },
        {
          id: "cham-1",
          name: "Aurora Theme",
          feed_type: "chameleon",
          is_public: true,
          has_pending_flag: false,
          json_data: {
            bg: "#040812",
            accent: "#38bdf8",
            previewImage: `data:image/webp;base64,${"A".repeat(20_000)}`,
          },
        },
      ],
      "UNIT_SPOKE"
    );
    const restoredFeed = readPersistedNexusRecentFeed("UNIT_SPOKE", true);
    expect(restoredFeed).toHaveLength(2);
    expect(restoredFeed[0].json_data).toBeUndefined();
    expect(restoredFeed[1].json_data.accent).toBe("#38bdf8");
    expect(restoredFeed[1].json_data.previewImage).toBeUndefined();
  });

  it("transitions cleanly between active, background, and minimized deep-sleep modes", async () => {
    const { computeEffectivePowerSleepMode } = await import("./powerSleepEngine");

    expect(
      computeEffectivePowerSleepMode({
        minimized: false,
        documentHidden: false,
        focused: true,
        unfocusedsettled: false,
      })
    ).toBe("active");
    expect(
      computeEffectivePowerSleepMode({
        minimized: false,
        documentHidden: false,
        focused: false,
        unfocusedsettled: false,
      })
    ).toBe("active");
    expect(
      computeEffectivePowerSleepMode({
        minimized: false,
        documentHidden: false,
        focused: false,
        unfocusedsettled: true,
      })
    ).toBe("background");
    expect(
      computeEffectivePowerSleepMode({
        minimized: true,
        documentHidden: false,
        focused: false,
        unfocusedsettled: false,
      })
    ).toBe("minimized");
    expect(
      computeEffectivePowerSleepMode({
        minimized: false,
        documentHidden: true,
        focused: true,
        unfocusedsettled: false,
      })
    ).toBe("minimized");
  });

  it("normalizes remote and null thumbnail sources cleanly in resolveSanctuaryImageSrc", async () => {
    const { resolveSanctuaryImageSrc } = await import("./localThumbnailSrc");

    expect(resolveSanctuaryImageSrc(null)).toBeUndefined();
    expect(resolveSanctuaryImageSrc("")).toBeUndefined();
    expect(resolveSanctuaryImageSrc("null")).toBeUndefined();
    expect(resolveSanctuaryImageSrc("https://cdn.sanctuaryos.net/cover.webp")).toBe(
      "https://cdn.sanctuaryos.net/cover.webp"
    );
    expect(resolveSanctuaryImageSrc("/themes/aurora.webp")).toBe("/themes/aurora.webp");
  });
});
