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
  buildMasonTelemetrySignatureAndEnvelope,
  extractNormalizedExceptionHeadline,
  isLabSessionStrictlyAllKnownTier0,
  isModStrictlyKnownCatalogTier0,
} from "../utils/masonTelemetryClient";

const VALID_HASH_A = "a".repeat(64);
const VALID_HASH_B = "b".repeat(64);
const VALID_HASH_LOCAL = "c".repeat(64);

function makeKnownTier0Mod(overrides: Record<string, any> = {}) {
  return {
    name: "MasterSuite/CoreModule.modpkg",
    physical_path: "MasterSuite/CoreModule.modpkg",
    displayName: "Core Module",
    hash: VALID_HASH_A,
    dbId: "11111111-2222-3333-4444-555555555555",
    compliance_tier: 0,
    status: "STABLE",
    isSynced: true,
    is_unknown: false,
    description: "Verified community framework",
    ...overrides,
  };
}

describe("Strict Known Tier 0 Lab Gate & Zero-Bloat Mason Telemetry Signatures", () => {
  it("allows submission only when EVERY loaded mod and linked sandbox file is a verified Tier 0 catalog mod", () => {
    const modA = makeKnownTier0Mod();
    const modB = makeKnownTier0Mod({
      name: "AddonPack/Helper.modpkg",
      physical_path: "AddonPack/Helper.modpkg",
      hash: VALID_HASH_B,
      dbId: "22222222-3333-4444-5555-666666666666",
    });
    const localCc = makeKnownTier0Mod({
      name: "PersonalLocalItem.modpkg",
      physical_path: "PersonalLocalItem.modpkg",
      hash: VALID_HASH_LOCAL,
      dbId: null,
      isSynced: false,
      status: "Local",
    });
    const placeholderMod = makeKnownTier0Mod({
      description: "Homestead Lab Diagnostic Artifact",
    });
    const tier1Mod = makeKnownTier0Mod({
      compliance_tier: 1,
    });

    expect(isModStrictlyKnownCatalogTier0(modA)).toBe(true);
    expect(isModStrictlyKnownCatalogTier0(localCc)).toBe(false);
    expect(isModStrictlyKnownCatalogTier0(placeholderMod)).toBe(false);
    expect(isModStrictlyKnownCatalogTier0(tier1Mod)).toBe(false);

    const modList = [modA, modB, localCc];
    const mockSchema = {
      load_order: { manifest_file: "load_manifest.cfg" },
    };

    // Pure Tier 0 session passes
    expect(
      isLabSessionStrictlyAllKnownTier0({
        primaryMod: modA,
        stagedExtras: [modB],
        linkedFiles: [
          "MasterSuite/CoreModule.modpkg",
          "AddonPack/Helper.modpkg",
          "load_manifest.cfg",
        ],
        modList,
        activeGameSchema: mockSchema,
      })
    ).toBe(true);

    // Fails immediately if an unverified/local file was loaded in linkedFiles
    expect(
      isLabSessionStrictlyAllKnownTier0({
        primaryMod: modA,
        stagedExtras: [],
        linkedFiles: [
          "MasterSuite/CoreModule.modpkg",
          "PersonalLocalItem.modpkg",
        ],
        modList,
        activeGameSchema: mockSchema,
      })
    ).toBe(false);

    // Fails immediately if an unknown file not even in modList was loaded
    expect(
      isLabSessionStrictlyAllKnownTier0({
        primaryMod: modA,
        stagedExtras: [],
        linkedFiles: [
          "MasterSuite/CoreModule.modpkg",
          "RandomUnlistedTest.dll",
        ],
        modList,
        activeGameSchema: mockSchema,
      })
    ).toBe(false);

    // Fails immediately if conflictTarget is Tier 1+
    expect(
      isLabSessionStrictlyAllKnownTier0({
        primaryMod: modA,
        conflictTarget: tier1Mod,
        modList: [modA, tier1Mod],
        activeGameSchema: mockSchema,
      })
    ).toBe(false);
  });

  it("produces identical deterministic crash signatures across different rigs and memory addresses", async () => {
    const modA = makeKnownTier0Mod({ version: "2.4.0" });
    const logRig1 =
      "2026-12-17T22:10:01Z NullReferenceException at 0x00007ff81234abcd in SimTickEngine";
    const logRig2 =
      "2026-12-18T04:55:19Z NullReferenceException at 0x00007ff999887766 in SimTickEngine";

    expect(extractNormalizedExceptionHeadline(logRig1)).toBe(
      extractNormalizedExceptionHeadline(logRig2)
    );

    const env1 = await buildMasonTelemetrySignatureAndEnvelope({
      targetMod: modA,
      gameVersion: "1.129.0",
      rawLogText: logRig1,
      modList: [modA],
    });
    const env2 = await buildMasonTelemetrySignatureAndEnvelope({
      targetMod: modA,
      gameVersion: "1.129.0",
      rawLogText: logRig2,
      modList: [modA],
    });

    expect(env1.signatureHash).toBe(env2.signatureHash);
    expect(env1.reproEnvelope.target_mod.mod_id).toBe(modA.dbId);
  });
});
