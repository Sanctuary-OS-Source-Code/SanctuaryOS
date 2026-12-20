import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  canUseAutomatedDirectDownload,
  extractDirectDownloadMirrors,
  resolveExpectedDownloadSha256,
} from "../utils/verifiedDirectDownloadGate";
import {
  getUngroupedGroupKeys,
  ungroupLocalCollectionOrFamily,
  regroupLocalCollectionOrFamily,
  LOCAL_UNGROUP_CHANGED_EVENT,
} from "../utils/localUngroupedCollections";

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
  if (typeof (globalThis as any).window === "undefined") {
    const target = new EventTarget();
    (globalThis as any).window = target;
  }
  if (typeof (globalThis as any).CustomEvent === "undefined") {
    (globalThis as any).CustomEvent = class CustomEvent<T = any> extends Event {
      detail: T;
      constructor(type: string, params?: { detail?: T }) {
        super(type);
        this.detail = params?.detail as T;
      }
    };
  }
});

const SAMPLE_SHA256 =
  "a3f1c8e2b9d40716523489abcdef0123456789abcdef0123456789abcdef0123";

describe("Verified-Mason Direct CDN Gate, Local Ungrouping & Zero-PII Quantization", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("forces unlinked or unverified catalog entries to open the creator landing page", () => {
    // Unlinked catalog entry (mason_id: null) -> must return false even with a direct .zip URL and SHA-256
    expect(
      canUseAutomatedDirectDownload({
        mason_id: null,
        download_url: "https://cdn.creator-host.org/releases/v1.0.0/module.zip",
        expected_sha256: SAMPLE_SHA256,
      })
    ).toBe(false);

    // Linked Mason that is NOT verified -> false
    expect(
      canUseAutomatedDirectDownload({
        mason_id: "11111111-1111-4111-8111-111111111111",
        masons: {
          id: "11111111-1111-4111-8111-111111111111",
          is_verified: false,
          profile_id: "22222222-2222-4222-8222-222222222222",
        },
        download_url: "https://cdn.creator-host.org/releases/v1.0.0/module.zip",
        expected_sha256: SAMPLE_SHA256,
      })
    ).toBe(false);

    // Verified flag true, but orphaned/unclaimed profile_id: null -> false
    expect(
      canUseAutomatedDirectDownload({
        mason_id: "11111111-1111-4111-8111-111111111111",
        masons: {
          id: "11111111-1111-4111-8111-111111111111",
          is_verified: true,
          profile_id: null,
        },
        download_url: "https://cdn.creator-host.org/releases/v1.0.0/module.zip",
        expected_sha256: SAMPLE_SHA256,
      })
    ).toBe(false);
  });

  it("permits automated direct CDN downloads only for Verified Masons or Ed25519 Static Edge manifests with SHA-256 and active consent", () => {
    const verifiedMasonItem = {
      mason_id: "11111111-1111-4111-8111-111111111111",
      masons: {
        id: "11111111-1111-4111-8111-111111111111",
        is_verified: true,
        profile_id: "22222222-2222-4222-8222-222222222222",
      },
      download_url: "https://cdn.creator-host.org/releases/v2.1.0/artifact.zip",
      expected_sha256: SAMPLE_SHA256,
      mirrors: [
        "https://mirror-eu.creator-host.org/releases/v2.1.0/artifact.zip",
        "https://codeberg.org/creator/artifact/releases/download/v2.1.0/artifact.zip",
      ],
    };

    expect(canUseAutomatedDirectDownload(verifiedMasonItem)).toBe(true);
    expect(extractDirectDownloadMirrors(verifiedMasonItem)).toHaveLength(2);
    expect(resolveExpectedDownloadSha256(verifiedMasonItem)).toBe(SAMPLE_SHA256);

    // Explicit creator opt-out (direct_download_consent: false) -> false
    expect(
      canUseAutomatedDirectDownload({
        ...verifiedMasonItem,
        direct_download_consent: false,
      })
    ).toBe(false);

    // Missing expected SHA-256 -> false (fail-closed integrity)
    expect(
      canUseAutomatedDirectDownload({
        ...verifiedMasonItem,
        expected_sha256: "",
      })
    ).toBe(false);

    // Paid / Early Access gated without entitlement -> false
    expect(
      canUseAutomatedDirectDownload({
        ...verifiedMasonItem,
        is_early_access: true,
      })
    ).toBe(false);

    // Locally enrolled Ed25519-signed Static Edge manifest -> true
    expect(
      canUseAutomatedDirectDownload({
        is_edge_update: true,
        manifest_url: "https://cdn.creator-host.org/edge/artifact.sanctuary.manifest.json",
        creator_pubkey: "MCowBQYDK2VwAyEA1234567890abcdef1234567890abcdef1234567890ab",
        download_url: "https://cdn.creator-host.org/edge/artifact-v3.zip",
        newSha256: SAMPLE_SHA256,
      })
    ).toBe(true);
  });

  it("persists local workspace collection/suite ungroup and regroup state cleanly", () => {
    let eventCount = 0;
    const listener = () => {
      eventCount += 1;
    };
    window.addEventListener(LOCAL_UNGROUP_CHANGED_EVENT, listener);

    ungroupLocalCollectionOrFamily("ws_alpha", "set:col_101");
    ungroupLocalCollectionOrFamily("ws_alpha", "family:suite_core");

    const keys = getUngroupedGroupKeys("ws_alpha");
    expect(keys.has("set:col_101")).toBe(true);
    expect(keys.has("family:suite_core")).toBe(true);
    expect(getUngroupedGroupKeys("ws_beta").size).toBe(0);

    regroupLocalCollectionOrFamily("ws_alpha", "set:col_101");
    const afterRegroup = getUngroupedGroupKeys("ws_alpha");
    expect(afterRegroup.has("set:col_101")).toBe(false);
    expect(afterRegroup.has("family:suite_core")).toBe(true);
    expect(eventCount).toBe(3);

    window.removeEventListener(LOCAL_UNGROUP_CHANGED_EVENT, listener);
  });

  it("coarsens supporter timestamps to UTC day boundaries and quantizes exact pledge cents", async () => {
    const {
      coarsenUnixToUtcDayStart,
      coarsenUnixToUtcDayEnd,
      quantizeSupporterEntitlementCents,
    } = await import("../utils/supporter/typesAndHelpers");
    const sampleTs = 1797714923; // arbitrary mid-day second
    const dayStart = coarsenUnixToUtcDayStart(sampleTs);
    const dayEnd = coarsenUnixToUtcDayEnd(sampleTs);

    expect(dayStart % 86400).toBe(0);
    expect(dayEnd - dayStart).toBe(86399);
    expect(quantizeSupporterEntitlementCents(1737)).toBe(500);
    expect(quantizeSupporterEntitlementCents(0)).toBe(0);
  });

  it("enforces strict Tier-0 verified {Nexus} sync and clean {Nexus}/Edge/Local + Status badges", async () => {
    const {
      isStrictTier0VerifiedNexusMod,
      resolveModSyncSource,
      resolveModHealthStatus,
      getModBadgePresentation,
    } = await import("../utils/modSyncAndStatus");

    const t = (_k: string, fb?: string) => fb || _k;

    // Clean published Tier-0 mod -> valid Nexus sync
    expect(
      isStrictTier0VerifiedNexusMod({ id: "mod-1", compliance_tier: 0, status: "stable" })
    ).toBe(true);
    expect(
      isStrictTier0VerifiedNexusMod({ id: "mod-2", compliance_tier: 0, status: "corrupted" })
    ).toBe(true);

    // Scout queue / unverified / pending / under_review / non-Tier-0 -> NEVER a Nexus sync!
    expect(
      isStrictTier0VerifiedNexusMod({ id: "mod-3", compliance_tier: 0, status: "pending" })
    ).toBe(false);
    expect(
      isStrictTier0VerifiedNexusMod({ id: "mod-4", compliance_tier: 0, status: "unverified" })
    ).toBe(false);
    expect(
      isStrictTier0VerifiedNexusMod({ id: "mod-5", compliance_tier: 0, status: "under_review" })
    ).toBe(false);
    expect(
      isStrictTier0VerifiedNexusMod({ id: "mod-6", compliance_tier: 2, status: "stable" })
    ).toBe(false);

    // Scout-queue record locally falls back to "local" with no leaked "Unverified"/"Pending" status chip
    const scoutModPres = getModBadgePresentation(
      {
        dbId: "8f3c2d10-1234-4a5b-8c9d-0123456789ab",
        compliance_tier: 0,
        status: "pending",
      },
      t
    );
    expect(scoutModPres.syncSource).toBe("local");
    expect(scoutModPres.sourceBadge.label).toBe("Local");
    expect(scoutModPres.statusBadge).toBeNull();

    // Unlinked local folder/suite card -> [ Local ] with no fake [ Unverified ] chip
    const localSuitePres = getModBadgePresentation(
      {
        name: "FOLDER_local_abc123",
        isVirtual: true,
        isSynced: false,
        status: "",
      },
      t
    );
    expect(localSuitePres.syncSource).toBe("local");
    expect(localSuitePres.statusBadge).toBeNull();

    // Verified Tier-0 Nexus mod -> [ {Nexus} ] + [ Stable ]
    const nexusPres = getModBadgePresentation(
      {
        dbId: "11111111-2222-4333-8444-555555555555",
        compliance_tier: 0,
        status: "stable",
      },
      t
    );
    expect(nexusPres.syncSource).toBe("nexus");
    expect(nexusPres.sourceBadge.label).toBe("{Nexus}");
    expect(nexusPres.statusBadge?.label).toBe("Stable");

    // Static Edge mod with available update -> [ Edge ] + [ Update ]
    const edgePres = getModBadgePresentation(
      {
        manifest_url: "https://cdn.creator.example/.sanctuary.manifest.json",
        status: "stable",
        hasUpdate: true,
      },
      t
    );
    expect(resolveModSyncSource({ manifest_url: "https://cdn.creator.example/.sanctuary.manifest.json" })).toBe("edge");
    expect(resolveModHealthStatus({ status: "stable", hasUpdate: true })).toBe("outdated");
    expect(edgePres.sourceBadge.label).toBe("Edge");
    expect(edgePres.statusBadge?.label).toBe("Update");
  });

  it("enforces bidirectional Twin/Addon/Dependent Yeet Cascades, Folder main-card cascades, and themed ghosted corner icons", async () => {
    const {
      areCoupledTwins,
      computeYeetCascadeForTarget,
      computeAutoEquipPeersForTarget,
      resolveModCardCornerTheme,
    } = await import("../utils/atomicEquipLogic");

    const mockSchema = {
      extensions: {
        supported: [".modbin", ".modscr"],
        packages: [".modbin"],
        scripts: [".modscr"],
      },
    };
    const t = (_k: string, fb?: string) => fb || _k;

    const coreMod = {
      name: "cmd_suite_core.modbin",
      displayName: "Cmd Suite Core",
      dbId: "fam-cmd-1",
      familyId: "fam-cmd-1",
      relationshipType: "core",
      hash: "h_core",
    };
    const twinMod = {
      name: "cmd_suite_runtime.modscr",
      displayName: "Cmd Suite Runtime",
      dbId: "fam-cmd-twin",
      familyId: "fam-cmd-1",
      relationshipType: "twin",
      hash: "h_twin",
    };
    const addonMod = {
      name: "cmd_suite_career.modscr",
      displayName: "Cmd Suite Career",
      dbId: "fam-cmd-addon",
      familyId: "fam-cmd-1",
      relationshipType: "addon",
      hash: "h_addon",
    };
    const externalDependent = {
      name: "ext_woohoo_module.modscr",
      displayName: "Ext Woohoo Module",
      dbId: "ext-1",
      requirements: [{ id: "fam-cmd-1", name: "Cmd Suite Core" }],
      hash: "h_ext",
    };

    expect(areCoupledTwins(coreMod, twinMod, { activeGameSchema: mockSchema })).toBe(true);
    expect(areCoupledTwins(twinMod, coreMod, { activeGameSchema: mockSchema })).toBe(true);
    expect(areCoupledTwins(coreMod, addonMod, { activeGameSchema: mockSchema })).toBe(false);

    // 1. Removing the TWIN (not just the Core!) must cascade to its coupled Core, equipped family Add-ons, and external Dependents
    const equippedAll = [coreMod, twinMod, addonMod, externalDependent];
    const twinYeet = computeYeetCascadeForTarget({
      targetMod: twinMod,
      equippedPhysicalMods: equippedAll,
      activeGameSchema: mockSchema,
    });
    const twinYeetRawNames = twinYeet.map((it) => it.rawName);
    expect(twinYeetRawNames).toContain("cmd_suite_core.modbin");
    expect(twinYeetRawNames).toContain("cmd_suite_career.modscr");
    expect(twinYeetRawNames).toContain("ext_woohoo_module.modscr");

    // 2. Removing a Virtual Parent Folder / Suite main card must list ALL equipped children + external dependents
    const parentSuiteCard = {
      name: "FOLDER_fam-cmd-1",
      displayName: "Cmd Suite",
      isVirtual: true,
      isParent: true,
      dbId: "fam-cmd-1",
      flavors: [coreMod, twinMod, addonMod],
    };
    const folderYeet = computeYeetCascadeForTarget({
      targetMod: parentSuiteCard,
      equippedPhysicalMods: equippedAll,
      activeGameSchema: mockSchema,
    });
    const folderYeetRawNames = folderYeet.map((it) => it.rawName);
    expect(folderYeetRawNames).toContain("cmd_suite_core.modbin");
    expect(folderYeetRawNames).toContain("cmd_suite_runtime.modscr");
    expect(folderYeetRawNames).toContain("cmd_suite_career.modscr");
    expect(folderYeetRawNames).toContain("ext_woohoo_module.modscr");

    // 3. Equipping an Add-on when nothing is equipped auto-equips both the Core and its coupled Twin
    const autoPeers = computeAutoEquipPeersForTarget({
      targetMod: addonMod,
      allPhysicalMods: equippedAll,
      isModNameEquipped: () => false,
      activeGameSchema: mockSchema,
    });
    const autoPeerRawNames = autoPeers.map((it) => it.rawName);
    expect(autoPeerRawNames).toContain("cmd_suite_core.modbin");
    expect(autoPeerRawNames).toContain("cmd_suite_runtime.modscr");

    // 4. Themed Ghosted Corner Icons: Swords for S4, Tuner for S3, Crown/Badge for Highlander, Update Disabled for Patch Mismatch
    const s4Theme = resolveModCardCornerTheme({
      isInActiveSet: false,
      yeetCascadeList: [],
      autoEquipList: [],
      swapRivals: [],
      fatalConflicts: [{ name: "Rival S4" }],
      tier3Conflicts: [{ name: "Rival S3" }],
      missingDeps: [],
      missingPacks: [],
      isGameVersionMismatch: false,
      requiredVersions: [],
      brokenMods: [],
      unstableMods: [],
      activeGameSchema: mockSchema,
      t,
    });
    expect(s4Theme.isGhostedPreWarning).toBe(true);
    expect(s4Theme.icon).toBe("swords");
    expect(s4Theme.detailLines.length).toBe(2);

    const s3Theme = resolveModCardCornerTheme({
      isInActiveSet: false,
      yeetCascadeList: [],
      autoEquipList: [],
      swapRivals: [],
      fatalConflicts: [],
      tier3Conflicts: [{ name: "Tuning Rival" }],
      missingDeps: [],
      missingPacks: [],
      isGameVersionMismatch: false,
      requiredVersions: [],
      brokenMods: [],
      unstableMods: [],
      activeGameSchema: mockSchema,
      t,
    });
    expect(s3Theme.isGhostedPreWarning).toBe(true);
    expect(s3Theme.icon).toBe("tune");

    const highlanderTheme = resolveModCardCornerTheme({
      isInActiveSet: false,
      yeetCascadeList: [],
      autoEquipList: [],
      swapRivals: [{ name: "Old Menu Screen" }],
      exclusiveSlotName: "Main Menu",
      fatalConflicts: [],
      tier3Conflicts: [],
      missingDeps: [],
      missingPacks: [],
      isGameVersionMismatch: false,
      requiredVersions: [],
      brokenMods: [],
      unstableMods: [],
      activeGameSchema: mockSchema,
      t,
    });
    expect(highlanderTheme.isGhostedPreWarning).toBe(true);
    expect(highlanderTheme.icon).toBe("workspace_premium");
  });

  it("excludes Virtual Parent Folder internal contents from Will Also Equip & hovertips while keeping external dependencies and Title-Case alert labels", async () => {
    const {
      buildAtomicVaultIndex,
      computeAutoEquipPeersForTarget,
      computeYeetCascadeForTarget,
      formatReadableAlertModTitle,
      resolveModCardCornerTheme,
    } = await import("../utils/atomicEquipLogic");

    const mockSchema = {
      extensions: {
        supported: [".modbin", ".modscr"],
        packages: [".modbin"],
        scripts: [".modscr"],
      },
    };
    const t = (_k: string, fb?: string) => fb || _k;

    const childA = {
      name: "LOTHARIHOE_AUTOMATICPREFERENCES_CORE.modbin",
      displayName: "LOTHARIHOE AUTOMATICPREFERENCES",
      dbId: "suite-auto-1",
      familyId: "suite-auto-1",
      relationshipType: "core",
      hash: "h_auto_a",
      requirements: [{ id: "ext-lib-xml", name: "Shared Injector Lib" }],
    };
    const childB = {
      name: "LOTHARIHOE_AUTOMATICPREFERENCES_ADDON.modbin",
      displayName: "LOTHARIHOE AUTOMATICPREFERENCES",
      dbId: "suite-auto-2",
      familyId: "suite-auto-1",
      relationshipType: "addon",
      hash: "h_auto_b",
    };
    const externalLib = {
      name: "shared_injector_lib.modscr",
      displayName: "Shared Injector Lib",
      dbId: "ext-lib-xml",
      hash: "h_ext_lib",
    };

    const allPhysical = [childA, childB, externalLib];
    const atomicIndex = buildAtomicVaultIndex(allPhysical, [], mockSchema);

    const selfContainedSuite = {
      name: "FOLDER_suite-self",
      displayName: "Enhanced World Maps Overhaul",
      isVirtual: true,
      isParent: true,
      dbId: "suite-self",
      flavors: [
        { ...childA, dbId: "suite-self", familyId: "suite-self", requirements: [] },
        { ...childB, dbId: "suite-self-2", familyId: "suite-self" },
      ],
    };

    const selfContainedAuto = computeAutoEquipPeersForTarget({
      targetMod: selfContainedSuite,
      allPhysicalMods: selfContainedSuite.flavors,
      isModNameEquipped: () => false,
      atomicIndex: buildAtomicVaultIndex(selfContainedSuite.flavors, [], mockSchema),
      activeGameSchema: mockSchema,
    });
    expect(selfContainedAuto).toEqual([]);

    const suiteWithExternalDep = {
      name: "FOLDER_suite-auto-1",
      displayName: "Automatic Preferences",
      isVirtual: true,
      isParent: true,
      dbId: "suite-auto-1",
      flavors: [childA, childB],
    };

    const externalOnlyAuto = computeAutoEquipPeersForTarget({
      targetMod: suiteWithExternalDep,
      allPhysicalMods: allPhysical,
      isModNameEquipped: () => false,
      atomicIndex,
      activeGameSchema: mockSchema,
    });
    expect(externalOnlyAuto.map((x) => x.rawName)).toEqual(["shared_injector_lib.modscr"]);

    // Equipped parent folder hovertip must summarize module count without listing folder child filenames
    const equippedIndex = buildAtomicVaultIndex(allPhysical, [childA, childB], mockSchema);
    const yeetList = computeYeetCascadeForTarget({
      targetMod: suiteWithExternalDep,
      equippedPhysicalMods: [childA, childB],
      atomicIndex: equippedIndex,
      activeGameSchema: mockSchema,
    });
    expect(yeetList.length).toBe(2);

    const equippedParentTheme = resolveModCardCornerTheme({
      isInActiveSet: true,
      isParentFolder: true,
      yeetCascadeList: yeetList,
      autoEquipList: [],
      swapRivals: [],
      fatalConflicts: [],
      tier3Conflicts: [],
      missingDeps: [],
      missingPacks: [],
      isGameVersionMismatch: false,
      requiredVersions: [],
      brokenMods: [],
      unstableMods: [],
      activeGameSchema: mockSchema,
      t,
    });
    const hoverJoined = equippedParentTheme.detailLines.join(" ");
    expect(hoverJoined).not.toContain("Lotharihoe Automaticpreferences");
    expect(hoverJoined).toContain("2 Modules");

    expect(formatReadableAlertModTitle("SIMMATTICALLY_ENHANCEDWORLDMAPS_OVERHAUL.modbin")).toBe(
      "Simmattically Enhancedworldmaps Overhaul"
    );
  });

  it("extracts and compiles schema-driven DLC mask CLI arguments and applies persisted user DLC overrides 100% game-agnostically", async () => {
    const {
      extractMaskedDlcFromLaunchArgs,
      compileDlcMaskLaunchArgsPreview,
      applyUserDlcOverrides,
      saveUserDlcOverrides,
    } = await import("../shared");

    // Arbitrary engine template A: --skip-expansions={dlc_list}
    const tplA = "--skip-expansions={dlc_list}";
    expect(
      compileDlcMaskLaunchArgsPreview(["EXP_NORTH", "EXP_DEEP_SEA"], tplA)
    ).toBe("--skip-expansions=EXP_NORTH,EXP_DEEP_SEA");
    expect(
      extractMaskedDlcFromLaunchArgs(
        "-windowed --skip-expansions=EXP_NORTH,exp_deep_sea -novid",
        tplA
      )
    ).toEqual(["EXP_NORTH", "EXP_DEEP_SEA"]);

    // Arbitrary engine template B: +mask_addons:{packs}
    const tplB = "+mask_addons:{packs}";
    expect(
      extractMaskedDlcFromLaunchArgs("+mask_addons:DLC_ALPHA,DLC_BETA", tplB)
    ).toEqual(["DLC_ALPHA", "DLC_BETA"]);

    // Empty template -> neutral no-op
    expect(extractMaskedDlcFromLaunchArgs("--anything=A,B", null)).toEqual([]);
    expect(compileDlcMaskLaunchArgsPreview(["A"], undefined)).toBe("");

    // User ownership overrides survive re-scans
    const wsId = "unit_test_dlc_ws";
    saveUserDlcOverrides(
      {
        forceOwned: ["CUSTOM_EXP_09"],
        forceUnowned: ["FALSE_POSITIVE_01"],
        customCatalog: [{ id: "CUSTOM_EXP_09", name: "Custom Expansion Nine" }],
      },
      wsId
    );
    const mergedOwned = applyUserDlcOverrides(
      ["DETECTED_01", "FALSE_POSITIVE_01"],
      wsId
    );
    expect(mergedOwned).toContain("DETECTED_01");
    expect(mergedOwned).toContain("CUSTOM_EXP_09");
    expect(mergedOwned).not.toContain("FALSE_POSITIVE_01");
  });

  it("identifies Rust scan_sandbox dev_sandbox_* hashes and SANDBOX status artifacts for Vault Overview & Sync Source filtering", async () => {
    const { isSandboxVaultArtifact } = await import("../hooks/useModFiltering");
    expect(
      isSandboxVaultArtifact({
        name: "Arnie_FutureFruit_1.0.modbin",
        hash: "dev_sandbox_Arnie_FutureFruit_1.0.modbin",
        status: "LOCAL_ONLY",
      })
    ).toBe(true);
    expect(
      isSandboxVaultArtifact({
        name: "regular_vault_mod.modbin",
        hash: "a1b2c3d4e5f6",
        status: "stable",
      })
    ).toBe(false);
  });

  it("matches Mason bug tickets across blinded Spoke UUIDs, flagged mods, recreated UUIDs, and unlinked test tickets while sorting Newest -> Oldest", async () => {
    const {
      classifyMasonComplianceFlagBucket,
      classifyMasonDmcaBucket,
      classifyMasonReportBucket,
      matchMasonBugTicket,
      sortReportsNewestToOldest,
    } = await import("../utils/masonReportsHelpers");

    const ctx = {
      masonIds: ["mason-row-uuid-1", "spoke-blinded-profile-uuid-1"],
      masonNames: ["Jay"],
      ownedModIds: new Set(["mod-tier0-uuid", "mod-flagged-tier2-uuid"]),
      ownedModCleanNames: new Map([
        ["horizon tattoo", { id: "mod-tier0-uuid", name: "[US] Horizon Tattoo" }],
        ["bravo classic stove", { id: "mod-flagged-tier2-uuid", name: "(Bravo) Classic Stove" }],
      ]),
      knownForeignModIds: new Set(["foreign-creator-mod-uuid"]),
      authorSelfIds: ["spoke-blinded-profile-uuid-1"],
    };

    // 1. Ticket targeting a flagged Tier-2 mod owned by the Mason must NEVER be dropped
    const flaggedModMatch = matchMasonBugTicket(
      {
        id: "tk-1",
        ticket_type: "BUG_MOD",
        metadata: { target_mod_id: "mod-flagged-tier2-uuid" },
      },
      ctx
    );
    expect(flaggedModMatch.matched).toBe(true);
    expect(flaggedModMatch.resolvedModId).toBe("mod-flagged-tier2-uuid");
    expect(flaggedModMatch.isUnlinkedMod).toBe(false);

    // 2. Ticket whose target_mod_id was recreated/unlinked matches cleanly by target_mod_name
    const recreatedUuidMatch = matchMasonBugTicket(
      {
        id: "tk-2",
        ticket_type: "BUG_MOD",
        metadata: {
          target_mod_id: "old-deleted-mod-uuid",
          target_mod_name: "[US] Horizon Tattoo",
        },
      },
      ctx
    );
    expect(recreatedUuidMatch.matched).toBe(true);
    expect(recreatedUuidMatch.resolvedModId).toBe("mod-tier0-uuid");

    // 3. Self-filed test ticket whose mod was later completely unlinked groups under unlinked:<name>
    const selfUnlinkedMatch = matchMasonBugTicket(
      {
        id: "tk-3",
        ticket_type: "BUG_MOD",
        author_id: "spoke-blinded-profile-uuid-1",
        metadata: {
          target_mod_id: "orphaned-sandbox-uuid",
          target_mod_name: "Experimental prototype",
        },
      },
      ctx
    );
    expect(selfUnlinkedMatch.matched).toBe(true);
    expect(selfUnlinkedMatch.isUnlinkedMod).toBe(true);
    expect(selfUnlinkedMatch.resolvedModId).toBe("unlinked:experimental prototype");

    // 4. Ticket filed by self against another Mason's known mod must NOT leak into this Mason's inbox
    const foreignMatch = matchMasonBugTicket(
      {
        id: "tk-4",
        ticket_type: "BUG_MOD",
        author_id: "spoke-blinded-profile-uuid-1",
        metadata: { target_mod_id: "foreign-creator-mod-uuid" },
      },
      ctx
    );
    expect(foreignMatch.matched).toBe(false);

    // 5. OS bug / DMCA tickets are excluded from Bug Reports tab
    expect(
      matchMasonBugTicket(
        { id: "tk-5", ticket_type: "BUG_OS", author_id: "spoke-blinded-profile-uuid-1" },
        ctx
      ).matched
    ).toBe(false);

    // 6. Status lanes cleanly separate New/Pending, Resolved, and Closed
    expect(classifyMasonReportBucket("open")).toBe("new_pending");
    expect(classifyMasonReportBucket("pending")).toBe("new_pending");
    expect(classifyMasonReportBucket("resolved")).toBe("resolved");
    expect(classifyMasonReportBucket("closed")).toBe("closed");
    expect(classifyMasonReportBucket("rejected")).toBe("closed");
    expect(classifyMasonDmcaBucket("COUNTER_RESTORED", false)).toBe("resolved");
    expect(classifyMasonDmcaBucket("TAKEDOWN_EXECUTED", false)).toBe("closed");
    expect(
      classifyMasonComplianceFlagBucket(
        { compliance_tier: 0, is_pending_review: false, appeal: { outcome: "CLEARED" } },
        false
      )
    ).toBe("resolved");

    // 7. Drawer tickets sort strictly Newest -> Oldest
    const sorted = sortReportsNewestToOldest([
      { id: "old", createdAt: "2026-12-10T10:00:00Z" },
      { id: "newest", createdAt: "2026-12-19T22:00:00Z" },
      { id: "mid", createdAt: "2026-12-15T14:00:00Z" },
    ]);
    expect(sorted.map((x) => x.id)).toEqual(["newest", "mid", "old"]);
  });

  it("extracts reporter Blueprints from tickets and arms Groundhog Save Isolation + Missing Mods hydration", async () => {
    const {
      extractReporterBlueprintFromReport,
      prepareGroundhogReproBlueprintImport,
    } = await import("../utils/masonReportsHelpers");

    const rawTicketWithLogBp = {
      id: "99aabbcc-1122-3344-5566-77889900aabb",
      metadata: {
        logs: [
          "--- TELEMETRY: Exception ---",
          "NullReference in StoveController",
          "--- TELEMETRY: Attached Blueprint ---",
          JSON.stringify({
            sanctuary_profile: true,
            name: "Cozy Kitchen Loadout",
            game_version: "1.125.0",
            mods: ["Bravo_Classic_Stove.modbin", "Shared_Core_Framework.modscr"],
            modHashes: {
              "Bravo_Classic_Stove.modbin": "hash_stove_111",
              "Shared_Core_Framework.modscr": "hash_framework_222",
            },
          }),
        ].join("\n"),
      },
    };

    const extracted = extractReporterBlueprintFromReport(
      {
        id: rawTicketWithLogBp.id,
        modName: "Bravo Classic Stove",
        gameVersion: "1.125.0",
        reproEnvelope: null,
        rawLogText: rawTicketWithLogBp.metadata.logs,
        rawRow: rawTicketWithLogBp,
      },
      rawTicketWithLogBp
    );
    expect(extracted).not.toBeNull();
    expect(extracted?.source).toBe("telemetry_log_block");
    expect(extracted?.entries).toHaveLength(2);

    const prepared = prepareGroundhogReproBlueprintImport({
      extracted: extracted!,
      reportId: "#99aabb",
      modName: "Bravo Classic Stove",
      localMods: [
        {
          name: "Creators/Bravo_Classic_Stove.modbin",
          hash: "hash_stove_111",
        },
      ],
      existingPlaySets: [{ name: "Default" }],
      activeGameSchema: { extensions: { supported: [".modbin", ".modscr"] } },
      cloneCurrentSave: false,
    });

    expect(prepared.matchedCount).toBe(1);
    expect(prepared.totalCount).toBe(2);
    expect(prepared.readySet.lockSavesToBlueprint).toBe(true);
    expect(prepared.readySet.cloneSavesOnFirstLock).toBe(false);
    expect(prepared.readySet.mods).toEqual(["Creators/Bravo_Classic_Stove.modbin"]);
    expect(prepared.missingMods).toEqual([
      {
        name: "Shared_Core_Framework.modscr",
        hash: "hash_framework_222",
      },
    ]);
  });

  it("defers Manual/Failed Guided Browser Stepper until Auto-Download Intercept clears, then launches Guided Stepper cleanly", async () => {
    const { useModalStore } = await import("../store/modalStore");

    // Reset modal store state
    useModalStore.setState({
      dnaMatchQueue: [],
      installerWizardQueue: [],
      guidedBrowserQueue: [],
      guidedBrowserIndex: 0,
      pendingGuidedBrowserQueue: [],
      isSideBrowserOpen: false,
    });

    // 1. Simulate Auto Downloads populating the Intercept Panel (dnaMatchQueue)
    useModalStore.getState().setDnaMatchQueue([
      {
        path: "Vault/Mods/AutoMod/AutoMod.modbin.tmp_sanctuary_conflict",
        hash: "auto_hash_1",
        existing_name: "",
        reason: "DOWNLOAD_INTERCEPT",
      },
    ]);

    // 2. Enqueue Manual / Failed items while Auto-Download Intercept is active -> must NOT open SideBrowser yet!
    useModalStore.getState().enqueueOrStartGuidedBrowserQueue(
      [
        {
          id: "manual_1",
          name: "Creator Gated Mod One",
          url: "https://creator.example.com/mod-one",
        },
        {
          id: "failed_2",
          name: "Fallback CDN Mod Two",
          url: "https://creator.example.com/mod-two",
        },
      ],
      { deferForIntercept: true }
    );

    expect(useModalStore.getState().isSideBrowserOpen).toBe(false);
    expect(useModalStore.getState().guidedBrowserQueue).toHaveLength(0);
    expect(useModalStore.getState().pendingGuidedBrowserQueue).toHaveLength(2);

    // 3. User clears the Auto-Download Intercept Panel (Keep / Disregard) -> flush transitions into Guided Stepper!
    useModalStore.getState().setDnaMatchQueue([]);
    const flushed = useModalStore.getState().flushPendingGuidedBrowserQueue();
    expect(flushed).toBe(true);
    expect(useModalStore.getState().pendingGuidedBrowserQueue).toHaveLength(0);
    expect(useModalStore.getState().isSideBrowserOpen).toBe(true);
    expect(useModalStore.getState().guidedBrowserQueue).toHaveLength(2);
    expect(useModalStore.getState().guidedBrowserIndex).toBe(0);

    // 4. During Guided Stepper, incoming downloads accumulate in dnaMatchQueue while Stepper advances uninterrupted
    useModalStore.getState().setDnaMatchQueue((prev: any[]) => [
      ...prev,
      {
        path: "Vault/Mods/ManualOne/ManualOne.modbin.tmp_sanctuary_conflict",
        hash: "manual_hash_1",
        existing_name: "",
        reason: "DOWNLOAD_INTERCEPT",
      },
    ]);
    const step1 = useModalStore.getState().advanceGuidedBrowserQueue("completed");
    expect(step1.done).toBe(false);
    expect(useModalStore.getState().guidedBrowserIndex).toBe(1);

    useModalStore.getState().setDnaMatchQueue((prev: any[]) => [
      ...prev,
      {
        path: "Vault/Mods/ManualTwo/ManualTwo.modbin.tmp_sanctuary_conflict",
        hash: "manual_hash_2",
        existing_name: "",
        reason: "DOWNLOAD_INTERCEPT",
      },
    ]);
    const step2 = useModalStore.getState().advanceGuidedBrowserQueue("completed");
    expect(step2.done).toBe(true);

    // Clearing Guided Stepper leaves all 2 staged downloads summed up in dnaMatchQueue for final Keep / Disregard review
    useModalStore.getState().clearGuidedBrowserQueue();
    expect(useModalStore.getState().guidedBrowserQueue).toHaveLength(0);
    expect(useModalStore.getState().dnaMatchQueue).toHaveLength(2);

    // Cleanup
    useModalStore.setState({
      dnaMatchQueue: [],
      guidedBrowserQueue: [],
      pendingGuidedBrowserQueue: [],
      isSideBrowserOpen: false,
    });
  });
});
