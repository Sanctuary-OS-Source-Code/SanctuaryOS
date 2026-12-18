import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  const memStore = new Map<string, string>();
  const storageStub = {
    getItem: (k: string) => (memStore.has(k) ? memStore.get(k)! : null),
    setItem: (k: string, v: string) => {
      memStore.set(String(k), String(v));
    },
    removeItem: (k: string) => {
      memStore.delete(String(k));
    },
    clear: () => memStore.clear(),
  };
  if (typeof globalThis.localStorage === "undefined") {
    (globalThis as any).localStorage = storageStub;
  }
  if (typeof globalThis.sessionStorage === "undefined") {
    (globalThis as any).sessionStorage = storageStub;
  }
});

import {
  buildUnifiedRadarBuckets,
  classifyAgnosticConflictKind,
  describeAgnosticConflictMechanism,
  extractConflictFolderDisambiguator,
  formatReadableModCardName,
  isDuplicateOrVariantPair,
  isSameModCompanionTwinPair,
  RADAR_CACHE_SCHEMA_VERSION,
  resolveAgnosticArtifactTypeLabel,
  sanitizeConflictNote,
} from "../utils/conflictEngine";
import { pickSmartRedundantDuplicateLoser } from "../components/scout/ScoutMassConflictSidePanel";
import {
  computeBlueprintModsFingerprint,
  readPersistedBlueprintRadarSnapshot,
} from "../hooks/playset/conflictPrecomputer";
import {
  groupBrokenMods,
  resolveBlueprintConflicts,
} from "../side-panels/incompatible-panel/issueEvaluator";

const mockUniversalSchema = {
  id: "universal_engine",
  extensions: {
    data: [".modpkg", ".dat"],
    scripts: [".modscript", ".dll"],
    labels: {
      ".modpkg": "MODULE",
      ".modscript": "SCRIPT",
    },
  },
  load_order: {
    strategy: "folder_priority",
    priority_tiers: [{ folder: "Sanctuary_Override_1" }],
  },
};

const tPassthrough = (_key: string, fallback?: string) => fallback || _key;

describe("conflictEngine (100% game-agnostic unified Conflict Radar)", () => {
  it("never pits companion twin Module + Script files of the same mod suite against each other", () => {
    expect(
      isSameModCompanionTwinPair(
        "UICheatsExtension.modpkg",
        "UICheatsExtension_Scripts.modscript",
        null,
        null,
        mockUniversalSchema
      )
    ).toBe(true);

    const buckets = buildUnifiedRadarBuckets({
      rawConflicts: [
        {
          mod_pair: "UICheatsExtension.modpkg ⚡ UICheatsExtension_Scripts.modscript",
          mod_a: "UICheatsExtension.modpkg",
          mod_b: "UICheatsExtension_Scripts.modscript",
          severity_rank: 4,
          shared_assets: 5,
        },
      ],
      installedMods: [
        "UICheatsExtension.modpkg",
        "UICheatsExtension_Scripts.modscript",
      ],
      activeGameSchema: mockUniversalSchema,
    });

    expect(buckets.fatal).toHaveLength(0);
    expect(buckets.tuning).toHaveLength(0);
    expect(buckets.clone).toHaveLength(0);
  });

  it("coalesces reverse pairs (A vs B / B vs A) and Module+Script twin multiplications into ONE canonical suite clash", () => {
    const buckets = buildUnifiedRadarBuckets({
      rawConflicts: [
        {
          mod_pair: "SmarterChat.modpkg ⚡ SociableSuite_V2_Scripts.modscript",
          mod_a: "SmarterChat.modpkg",
          mod_b: "SociableSuite_V2_Scripts.modscript",
          severity_rank: 3,
          shared_assets: 4,
          conflict_type: "virtual_fs_path",
          sample_resources: ["ui/chat_panel.gfx"],
        },
        {
          mod_pair: "SociableSuite_V2.modpkg ⚡ SmarterChat.modpkg",
          mod_a: "SociableSuite_V2.modpkg",
          mod_b: "SmarterChat.modpkg",
          severity_rank: 3,
          shared_assets: 7,
          conflict_type: "virtual_fs_path",
          sample_resources: ["ui/social_queue.gfx"],
        },
      ],
      installedMods: [
        "SmarterChat.modpkg",
        "SociableSuite_V2.modpkg",
        "SociableSuite_V2_Scripts.modscript",
      ],
      activeGameSchema: mockUniversalSchema,
    });

    expect(buckets.tuning).toHaveLength(1);
    expect(buckets.fatal).toHaveLength(0);
    expect(buckets.tuning[0].shared_assets).toBe(7);
    expect(buckets.tuning[0].sample_resources).toContain("ui/chat_panel.gfx");
    expect(buckets.tuning[0].sample_resources).toContain("ui/social_queue.gfx");
  });

  it("classifies HQ vs NonHQ / 2K vs 4K / Default vs NonDefault quality variants as Duplicate / Variant (non-load-order-soluble)", () => {
    expect(
      isDuplicateOrVariantPair(
        "[Creator]HairStyle No 42 V1 HQ.modpkg",
        "[Creator]HairStyle No 42 V1 NonHQ.modpkg",
        { shared_assets: 188, overlap_ratio: 0.98 },
        null,
        null,
        mockUniversalSchema
      )
    ).toBe(true);

    const classified = classifyAgnosticConflictKind(
      { severity_rank: 3, shared_assets: 188, overlap_ratio: 0.98 },
      "[Creator]HairStyle No 42 V1 HQ.modpkg",
      "[Creator]HairStyle No 42 V1 NonHQ.modpkg",
      undefined,
      undefined,
      mockUniversalSchema
    );
    expect(classified.kind).toBe("duplicate_variant");
    expect(classified.severityRank).toBe(2);
    expect(classified.isLoadOrderSoluble).toBe(false);

    // Deterministic O(N) pass catches HQ vs NonHQ and multi-version leftovers directly from `installedMods` with ZERO binary parsing!
    const buckets = buildUnifiedRadarBuckets({
      rawConflicts: [],
      installedMods: [
        "[Creator]HairStyle No 42 V1 HQ.modpkg",
        "[Creator]HairStyle No 42 V1 NonHQ.modpkg",
        "WRO 2.1.5.modpkg",
        "WRO 2.1.6.modpkg",
      ],
      activeGameSchema: mockUniversalSchema,
    });

    expect(buckets.tuning).toHaveLength(0);
    expect(buckets.clone).toHaveLength(2);
    expect(buckets.clone[0].is_load_order_soluble).toBe(false);
  });

  it("rejects loose substring false positives and junk 'test' notes in logical_conflicts", () => {
    expect(sanitizeConflictNote("test")).toBe("");
    expect(sanitizeConflictNote("  TBD ")).toBe("");

    const buckets = buildUnifiedRadarBuckets({
      rawConflicts: [],
      installedMods: [
        "CreatorA_AutoEmployee_Addon.modpkg",
        "CreatorA_AutomaticThermostat.modpkg",
      ],
      logicalHits: [
        {
          mod_a: "Auto",
          mod_b: "Auto",
          severity_rank: 4,
          resolution_note: "test",
        },
      ],
      activeGameSchema: mockUniversalSchema,
    });

    expect(buckets.fatal).toHaveLength(0);
    expect(buckets.tuning).toHaveLength(0);
  });

  it("produces 100% game-agnostic artifact role labels and explanations without legacy game format jargon", () => {
    const labelA = resolveAgnosticArtifactTypeLabel(
      "AnyCustomAsset.unknownext",
      {},
      tPassthrough
    );
    expect(labelA).toBe("Module");
    expect(labelA).not.toContain("PACKAGE");

    const mech = describeAgnosticConflictMechanism(
      {
        modA: "ModA.modpkg",
        modB: "ModB.modpkg",
        severity_rank: 3,
        shared_assets: 12,
        overlap_ratio: 0.5,
        conflict_type: "binary_chunk_table",
        sample_resources: ["00112233445566778899aabb", "ui/main_menu.gfx"],
      },
      tPassthrough
    );
    expect(mech.badgeLabel).toBe("Shared Data Records");
    expect(mech.explanation).not.toMatch(/SimData|Python|PACKAGE/i);
    // Raw opaque binary hex keys are suppressed while human-readable file paths remain visible
    expect(mech.samples).toEqual(["ui/main_menu.gfx"]);
  });

  it("deduplicates reverse & twin-multiplied pairs in Command Center Alerts (resolveBlueprintConflicts) and marks Exclusive Slots as S4 non-load-order-soluble", () => {
    const scope = "TestBlueprint";
    localStorage.setItem(
      `sanctuary_radar_cache_${scope}`,
      JSON.stringify({
        schemaVersion: RADAR_CACHE_SCHEMA_VERSION,
        fatal: [],
        tuning: [
          {
            mod_pair: "UICheatsExtension.modpkg ⚡ BetterBuildBuy.modscript",
            modA: "UICheatsExtension.modpkg",
            modB: "BetterBuildBuy.modscript",
            severity_rank: 3,
          },
          {
            mod_pair: "BetterBuildBuy.modscript ⚡ UICheatsExtension_Scripts.modscript",
            modA: "BetterBuildBuy.modscript",
            modB: "UICheatsExtension_Scripts.modscript",
            severity_rank: 3,
          },
        ],
        clone: [
          {
            mod_pair: "[Creator]Hair42_HQ.modpkg ⚡ [Creator]Hair42_NonHQ.modpkg",
            modA: "[Creator]Hair42_HQ.modpkg",
            modB: "[Creator]Hair42_NonHQ.modpkg",
            severity_rank: 2,
            conflict_kind: "duplicate_variant",
            is_load_order_soluble: false,
          },
        ],
        soft: [],
      })
    );

    const activeMods = [
      { name: "UICheatsExtension.modpkg", displayName: "UI Cheats Extension" },
      { name: "UICheatsExtension_Scripts.modscript", displayName: "UI Cheats Extension" },
      { name: "BetterBuildBuy.modscript", displayName: "Better BuildBuy" },
      { name: "[Creator]Hair42_HQ.modpkg", displayName: "Hair 42 HQ" },
      { name: "[Creator]Hair42_NonHQ.modpkg", displayName: "Hair 42 NonHQ" },
      {
        name: "DefaultMainMenu.modpkg",
        displayName: "Default Main Menu",
        highlanderSlotKey: "main_menu",
        highlanderSlotName: "Main Menu Replacements",
      },
      {
        name: "RefreshedMainMenu.modpkg",
        displayName: "Refreshed Main Menu",
        highlanderSlotKey: "main_menu",
        highlanderSlotName: "Main Menu Replacements",
      },
    ];

    const resolved = resolveBlueprintConflicts(
      scope,
      activeMods,
      [],
      tPassthrough,
      mockUniversalSchema
    );

    // 1 suite clash (UICheats vs BetterBuildBuy) + 1 variant clone (HQ vs NonHQ) + 1 exclusive slot (Main Menu) = 3 total!
    expect(resolved).toHaveLength(3);
    const slotConflict = resolved.find((r) => r.conflict.conflict_kind === "exclusive_slot");
    expect(slotConflict?.conflict.severity_rank).toBe(4);
    expect(slotConflict?.conflict.is_load_order_soluble).toBe(false);

    const variantConflict = resolved.find((r) => r.conflict.conflict_kind === "duplicate_variant");
    expect(variantConflict?.conflict.is_load_order_soluble).toBe(false);
  });

  it("treats Parent + Addon and modular suite sub-files as intentional companions while keeping unrelated creator mods distinct and skipping UUID-linked QA 'test' rows", () => {
    expect(
      isSameModCompanionTwinPair(
        "CreatorSam Roommates! Addon LotChallenge.modpkg",
        "CreatorSam Roommates.modpkg",
        null,
        null,
        mockUniversalSchema
      )
    ).toBe(true);

    expect(
      isSameModCompanionTwinPair(
        "CreatorSam LiveInBusiness! Addon LotChallenges.modpkg",
        "CreatorSam LiveInBusiness Bar.modpkg",
        null,
        null,
        mockUniversalSchema
      )
    ).toBe(true);

    expect(
      isSameModCompanionTwinPair(
        "CreatorSam AutoEmployee! Addon LotChallenges.modpkg",
        "CreatorSam AutomaticThermostat.modpkg",
        null,
        null,
        mockUniversalSchema
      )
    ).toBe(false);

    const buckets = buildUnifiedRadarBuckets({
      rawConflicts: [
        {
          mod_pair:
            "CreatorSam Roommates! Addon LotChallenge.modpkg ⚡ CreatorSam Roommates.modpkg",
          mod_a: "CreatorSam Roommates! Addon LotChallenge.modpkg",
          mod_b: "CreatorSam Roommates.modpkg",
          shared_assets: 2,
          severity_rank: 3,
        },
        {
          mod_pair:
            "CreatorSam LiveInBusiness! Addon LotChallenges.modpkg ⚡ CreatorSam LiveInBusiness Cafe.modpkg",
          mod_a: "CreatorSam LiveInBusiness! Addon LotChallenges.modpkg",
          mod_b: "CreatorSam LiveInBusiness Cafe.modpkg",
          shared_assets: 2,
          severity_rank: 1,
        },
      ],
      installedMods: [
        "CreatorSam Roommates! Addon LotChallenge.modpkg",
        "CreatorSam Roommates.modpkg",
        "CreatorSam LiveInBusiness! Addon LotChallenges.modpkg",
        "CreatorSam LiveInBusiness Cafe.modpkg",
        "CreatorSam AutoEmployee! Addon LotChallenges.modpkg",
        "CreatorSam AutomaticThermostat.modpkg",
      ],
      vaultModList: [
        {
          dbId: "uuid-auto-emp",
          name: "CreatorSam AutoEmployee! Addon LotChallenges.modpkg",
        },
        {
          dbId: "uuid-auto-therm",
          name: "CreatorSam AutomaticThermostat.modpkg",
        },
      ],
      logicalHits: [
        {
          mod_a_id: "uuid-auto-emp",
          mod_b_id: "uuid-auto-therm",
          severity_rank: 4,
          resolution_note: "test",
        },
      ],
      activeGameSchema: mockUniversalSchema,
    });

    expect(buckets.fatal).toHaveLength(0);
    expect(buckets.tuning).toHaveLength(0);
    expect(buckets.clone).toHaveLength(0);
    expect(buckets.soft).toHaveLength(0);
  });

  it("preserves identical-filename duplicate pairs across Windows backslash subfolders in resolveBlueprintConflicts and humanizes dot/CamelCase names", () => {
    expect(
      formatReadableModCardName(
        "CreatorDica.SP10.DeligracyDelicatoStuffPack.modpkg",
        mockUniversalSchema
      )
    ).toBe("CreatorDica SP10 Deligracy Delicato Stuff Pack");
    expect(
      formatReadableModCardName("WRO 2.1.5.modpkg", mockUniversalSchema)
    ).toBe("WRO 2.1.5");
    expect(
      extractConflictFolderDisambiguator(
        "Builds\\GreasyGoods\\CreatorDica.GreasyGoods.Window4.modpkg",
        mockUniversalSchema
      )
    ).toBe("Builds / GreasyGoods");

    const dedupChoice = pickSmartRedundantDuplicateLoser(
      "WRO 2.1.5.modpkg",
      "WRO 2.1.6.modpkg",
      mockUniversalSchema
    );
    expect(dedupChoice.winner).toBe("WRO 2.1.6.modpkg");
    expect(dedupChoice.loser).toBe("WRO 2.1.5.modpkg");

    const scope = "BackslashDupBlueprint";
    localStorage.setItem(
      `sanctuary_radar_cache_${scope}`,
      JSON.stringify({
        schemaVersion: RADAR_CACHE_SCHEMA_VERSION,
        fatal: [],
        tuning: [],
        clone: [
          {
            mod_pair:
              "SetA/CreatorDica.GreasyGoods.Window4.modpkg ⚡ SetB/CreatorDica.GreasyGoods.Window4.modpkg",
            modA: "SetA/CreatorDica.GreasyGoods.Window4.modpkg",
            modB: "SetB/CreatorDica.GreasyGoods.Window4.modpkg",
            severity_rank: 2,
            conflict_type: "exact_content_duplicate",
            conflict_kind: "duplicate_variant",
          },
        ],
        soft: [],
      })
    );

    const resolved = resolveBlueprintConflicts(
      scope,
      [
        { name: "SetA\\CreatorDica.GreasyGoods.Window4.modpkg" },
        { name: "SetB\\CreatorDica.GreasyGoods.Window4.modpkg" },
      ],
      [],
      tPassthrough,
      mockUniversalSchema
    );

    expect(resolved).toHaveLength(1);
    expect(resolved[0].conflict.conflict_kind).toBe("duplicate_variant");
  });

  it("drops _do_not_unzip_.txt script archive notices, drops ignored_key_prefixes STBL tables, suppresses self-named wrapper folders, and demotes same-creator <20% shared frameworks to S1", () => {
    const schemaWithIgnored = {
      ...mockUniversalSchema,
      conflict_analyzers: [
        {
          id: "binary_index_table",
          type: "binary_chunk_index",
          ignored_key_prefixes: ["da570522"],
        },
      ],
    };

    // Self-named wrapper folder (`Mc_clubs/mc_clubs.modscript`) returns "" disambiguator
    expect(
      extractConflictFolderDisambiguator(
        "Mc_clubs/mc_clubs.modscript",
        schemaWithIgnored
      )
    ).toBe("");

    const buckets = buildUnifiedRadarBuckets({
      rawConflicts: [
        // 1. Heuristic archive_member guess -> REJECTED under 100% deterministic policy!
        {
          mod_pair: "Mc_career/mc_career.modscript ⚡ Mc_clubs/mc_clubs.modscript",
          mod_a: "Mc_career/mc_career.modscript",
          mod_b: "Mc_clubs/mc_clubs.modscript",
          shared_assets: 1,
          overlap_ratio: 0.5,
          severity_rank: 3,
          conflict_type: "archive_member",
          sample_resources: ["_do_not_unzip_.txt"],
        },
        // 2. Heuristic binary_chunk_index guess -> REJECTED under 100% deterministic policy!
        {
          mod_pair:
            "CreatorBase Wine Maker.modpkg ⚡ CreatorSam Craft More Nectar Bottles.modpkg",
          mod_a: "CreatorBase Wine Maker.modpkg",
          mod_b: "CreatorSam Craft More Nectar Bottles.modpkg",
          shared_assets: 13,
          overlap_ratio: 0.59,
          severity_rank: 3,
          conflict_type: "binary_chunk_index",
          sample_resources: ["22fa97eb370000001122334455667788"],
        },
        // 3. Deterministic exact VFS asset path collision -> KEPT in `tuning` (S3)!
        {
          mod_pair: "PackA_Sky/textures/sky.dds ⚡ PackB_Sky/textures/sky.dds",
          mod_a: "PackA_Sky",
          mod_b: "PackB_Sky",
          shared_assets: 1,
          overlap_ratio: 1,
          severity_rank: 3,
          conflict_type: "virtual_fs_path",
          sample_resources: ["textures/sky.dds"],
        },
        // 4. Deterministic routed destination file overwrite -> KEPT in `fatal` (S4)!
        {
          mod_pair: "HookA/dxgi.dll ⚡ HookB/dxgi.dll",
          mod_a: "HookA/dxgi.dll",
          mod_b: "HookB/dxgi.dll",
          shared_assets: 1,
          overlap_ratio: 1,
          severity_rank: 4,
          conflict_type: "routed_destination_overwrite",
          sample_resources: ["bin/dxgi.dll"],
        },
      ],
      installedMods: [
        "Mc_career/mc_career.modscript",
        "Mc_clubs/mc_clubs.modscript",
        "CreatorBase Wine Maker.modpkg",
        "CreatorSam Craft More Nectar Bottles.modpkg",
        "PackA_Sky",
        "PackB_Sky",
        "HookA/dxgi.dll",
        "HookB/dxgi.dll",
      ],
      activeGameSchema: schemaWithIgnored,
    });

    expect(buckets.fatal).toHaveLength(1);
    expect(buckets.fatal[0].modA).toContain("HookA");
    expect(buckets.tuning).toHaveLength(1);
    expect(buckets.tuning[0].modA).toBe("PackA_Sky");
    expect(buckets.clone).toHaveLength(0);
    expect(buckets.soft).toHaveLength(0);
  });

  it("completely ignores heuristic script archive_member overlaps across standalone creator scripts while preserving authoritative rules", () => {
    const buckets = buildUnifiedRadarBuckets({
      rawConflicts: [
        {
          mod_pair: "CreatorMex-AllCheats.modscript ⚡ CreatorMex-BetterExceptions.modscript",
          mod_a: "CreatorMex-AllCheats.modscript",
          mod_b: "CreatorMex-BetterExceptions.modscript",
          shared_assets: 1,
          overlap_ratio: 0.3333,
          severity_rank: 3,
          conflict_type: "archive_member",
          sample_resources: ["creatormex_shared_settings.pyc"],
        },
      ],
      installedMods: [
        "CreatorMex-AllCheats.modscript",
        "CreatorMex-BetterExceptions.modscript",
        "CreatorMex-TOOL.modscript",
      ],
      logicalHits: [
        {
          mod_a: "CreatorMex-AllCheats",
          mod_b: "CreatorMex-TOOL",
          severity_rank: 3,
          resolution_note: "Load TOOL after AllCheats when using debug console hooks.",
        },
      ],
      activeGameSchema: mockUniversalSchema,
    });

    expect(buckets.fatal).toHaveLength(0);
    expect(buckets.soft).toHaveLength(0);
    expect(buckets.tuning).toHaveLength(1);
    expect(buckets.tuning[0].resolution_note).toContain("Load TOOL after AllCheats");
  });

  it("preserves single-integer V1 / V2 / V3 mesh style numbers while still pairing HQ vs NonHQ quality variants and dotted semantic versions", () => {
    const buckets = buildUnifiedRadarBuckets({
      rawConflicts: [],
      installedMods: [
        "[Creator] Hair No 25 V1 HQ.modpkg",
        "[Creator] Hair No 25 V1 NonHQ.modpkg",
        "[Creator] Hair No 25 V2 HQ.modpkg",
        "[Creator] Hair No 25 V2 NonHQ.modpkg",
        "WRO 2.1.5.modpkg",
        "WRO 2.1.6.modpkg",
      ],
      activeGameSchema: mockUniversalSchema,
    });

    // Exactly 3 pairs: (V1 HQ vs V1 NonHQ), (V2 HQ vs V2 NonHQ), and (WRO 2.1.5 vs WRO 2.1.6).
    // V1 must NEVER pair against V2!
    expect(buckets.clone).toHaveLength(3);
    for (const c of buckets.clone) {
      const aHasV1 = /\bV1\b/i.test(c.modA);
      const bHasV2 = /\bV2\b/i.test(c.modB);
      const aHasV2 = /\bV2\b/i.test(c.modA);
      const bHasV1 = /\bV1\b/i.test(c.modB);
      expect(aHasV1 && bHasV2).toBe(false);
      expect(aHasV2 && bHasV1).toBe(false);
    }
  });

  it("inherits highlanderSlotKey and conflicts from virtual multi-module parent suites onto child flavors for S4 Exclusive Slot detection", () => {
    const buckets = buildUnifiedRadarBuckets({
      rawConflicts: [],
      installedMods: [
        "CreatorMatt_DefaultMainMenu_NoAds.modpkg",
        "CreatorMatt_RefreshedMainMenu3/CreatorMatt_REFRESHEDMAINMENU3_BASE.modpkg",
      ],
      vaultModList: [
        {
          dbId: "uuid-default-menu",
          name: "CreatorMatt_DefaultMainMenu_NoAds.modpkg",
          displayName: "CreatorMatt Default Main Menu NoAds",
          highlanderSlotKey: "main_menu",
          highlanderSlotName: "Main Menu Replacements",
        },
        {
          dbId: "uuid-refreshed-suite",
          familyId: "uuid-refreshed-suite",
          isVirtual: true,
          name: "CreatorMatt_RefreshedMainMenu3",
          displayName: "CreatorMatt Refreshed Main Menu 3",
          highlanderSlotKey: "main_menu",
          highlanderSlotName: "Main Menu Replacements",
          flavors: [
            {
              name: "CreatorMatt_RefreshedMainMenu3/CreatorMatt_REFRESHEDMAINMENU3_BASE.modpkg",
              displayName: "CreatorMatt Refreshed Main Menu3 BASE",
            },
          ],
        },
      ],
      activeGameSchema: mockUniversalSchema,
    });

    expect(buckets.fatal).toHaveLength(1);
    expect(buckets.fatal[0].conflict_kind).toBe("exclusive_slot");
    expect(buckets.fatal[0].severity_rank).toBe(4);
    expect(buckets.fatal[0].is_load_order_soluble).toBe(false);
  });

  it("keeps a single broken child/addon artifact's own title in groupBrokenMods instead of renaming it to its unequipped parent", () => {
    const parentMod = {
      dbId: "uuid-tracker-parent",
      name: "CreatorMatt_ChallengeTracker_V1B.modpkg",
      displayName: "CreatorMatt ChallengeTracker V1B",
      enabled: false,
    };
    const brokenAddon = {
      dbId: "uuid-testy-addon",
      familyId: "uuid-tracker-parent",
      name: "CustomChallenge_CreatorMatt_Testy.modpkg",
      displayName: "CustomChallenge CreatorMatt Testy",
      enabled: true,
      _issues: [
        {
          type: "missing_dep",
          label: "Missing Dependency",
          reason: "Requires CreatorMatt ChallengeTracker V1B to function",
          depName: "CreatorMatt ChallengeTracker V1B",
          inVaultMod: parentMod,
        },
      ],
    };

    const grouped = groupBrokenMods([brokenAddon], [parentMod, brokenAddon]);
    expect(grouped).toHaveLength(1);
    expect(grouped[0]._groupedTitle).toContain("Testy");
    expect(grouped[0]._groupedTitle).not.toContain("ChallengeTracker");
    expect(grouped[0].displayName).toBe("CustomChallenge CreatorMatt Testy");
  });

  it("rehydrates persisted radar knowledge immediately without flushing to 0 even when stale-while-revalidate refresh is needed", () => {
    const scope = "PersistentKnowledgeBlueprint";
    const mods = ["MenuA.modpkg", "MenuB.modpkg"];
    localStorage.setItem(
      `sanctuary_radar_cache_${scope}`,
      JSON.stringify({
        schemaVersion: RADAR_CACHE_SCHEMA_VERSION - 1, // older schema version -> stale, NOT empty!
        modsFingerprint: computeBlueprintModsFingerprint(mods),
        fatal: [{ mod_pair: "MenuA.modpkg ⚡ MenuB.modpkg", modA: "MenuA.modpkg", modB: "MenuB.modpkg" }],
        tuning: [],
        clone: [],
        soft: [],
        packages: 2,
        totalClashes: 1,
      })
    );

    const staleSnap = readPersistedBlueprintRadarSnapshot(scope, [], mods);
    expect(staleSnap.hasSnapshot).toBe(true);
    expect(staleSnap.isFresh).toBe(false);
    expect(staleSnap.totalClashes).toBe(1);
    expect(staleSnap.fatal).toHaveLength(1);

    const freshScope = "FreshKnowledgeBlueprint";
    localStorage.setItem(
      `sanctuary_radar_cache_${freshScope}`,
      JSON.stringify({
        schemaVersion: RADAR_CACHE_SCHEMA_VERSION,
        modsFingerprint: computeBlueprintModsFingerprint(mods),
        fatal: [{ mod_pair: "MenuA.modpkg ⚡ MenuB.modpkg", modA: "MenuA.modpkg", modB: "MenuB.modpkg" }],
        tuning: [],
        clone: [],
        soft: [],
        packages: 2,
        totalClashes: 1,
      })
    );

    const freshSnap = readPersistedBlueprintRadarSnapshot(freshScope, [], mods);
    expect(freshSnap.hasSnapshot).toBe(true);
    expect(freshSnap.isFresh).toBe(true);
    expect(freshSnap.totalClashes).toBe(1);
  });
});
