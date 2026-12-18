import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  const makeStorage = () => {
    const map = new Map<string, string>();
    return {
      getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
      setItem: (k: string, v: string) => {
        map.set(k, String(v));
      },
      removeItem: (k: string) => {
        map.delete(k);
      },
      clear: () => map.clear(),
    };
  };
  const g = globalThis as any;
  if (!g.localStorage) g.localStorage = makeStorage();
  if (!g.sessionStorage) g.sessionStorage = makeStorage();
});

import {
  analyzeTimeCapsuleBackups,
  evaluateDefconBackupPlan,
  normalizeCapsuleVersionKey,
} from "../side-panels/TimeCapsuleOverviewDrawers";

describe("Time Capsule Overview Diagnostics & Duplicate Snapshot Analyzer", () => {
  it("normalizes build version strings cleanly across prefixes", () => {
    expect(normalizeCapsuleVersionKey("V.1.129.39.1030")).toBe("1.129.39.1030");
    expect(normalizeCapsuleVersionKey("v1.129.39.1030")).toBe("1.129.39.1030");
    expect(normalizeCapsuleVersionKey(" 1.129.39.1030 ")).toBe("1.129.39.1030");
  });

  it("detects unsealed live build gaps, stale cadence, CoW space saved, and prunable duplicates while protecting latest and baseline anchors", () => {
    const nowMs = Date.parse("2026-12-16T00:00:00Z");
    const daySec = 86400;
    const nowSec = Math.floor(nowMs / 1000);

    const worldBackups = [
      {
        name: "World_State--1.128.90.1030--w_latest",
        size_mb: 30.4,
        logical_size_mb: 38.68,
        ts: nowSec - 54 * daySec,
        ver: "v.1.128.90.1030",
      },
      {
        name: "World_State--1.126.73.1030--w_mid_dup",
        size_mb: 0.0023,
        logical_size_mb: 497.47,
        ts: nowSec - 99 * daySec,
        ver: "v.1.126.73.1030",
      },
      {
        name: "World_State--1.126.73.1030--w_mid_newer",
        size_mb: 0.0023,
        logical_size_mb: 497.47,
        ts: nowSec - 101 * daySec,
        ver: "v.1.126.73.1030",
      },
      {
        name: "World_State--1.125.0.1000--w_baseline",
        size_mb: 490,
        logical_size_mb: 490,
        ts: nowSec - 140 * daySec,
        ver: "v.1.125.0.1000",
      },
    ];

    const engineBackups = [
      {
        name: "Engine_Core--1.129.39.1030--e_latest",
        size_mb: 18080,
        logical_size_mb: 79830,
        ts: nowSec - 36 * daySec,
        ver: "v.1.129.39.1030",
      },
      {
        name: "Engine_Core--1.126.73.1030--e_zero_delta",
        size_mb: 0,
        logical_size_mb: 78050,
        ts: nowSec - 131 * daySec,
        ver: "v.1.126.73.1030",
      },
      {
        name: "Engine_Core--1.126.73.1030--e_baseline",
        size_mb: 78050,
        logical_size_mb: 78050,
        ts: nowSec - 135 * daySec,
        ver: "v.1.126.73.1030",
      },
    ];

    const sigMap = new Map<string, any>();
    [...worldBackups, ...engineBackups].forEach((b) => {
      sigMap.set(b.name, {
        alias: b.name.startsWith("Engine") ? "Engine Core" : "World State",
        version: b.ver,
        timestamp: String(b.ts),
        isEngine: b.name.startsWith("Engine"),
      });
    });

    const summary = analyzeTimeCapsuleBackups({
      worldBackups,
      engineBackups,
      oldestWorldName: "World_State--1.125.0.1000--w_baseline",
      oldestEngineName: "Engine_Core--1.126.73.1030--e_baseline",
      selectedVersion: "1.129.39.1030",
      getBackupSignature: (name) => sigMap.get(name),
      getBackupTimestamp: (b) => Number(sigMap.get(b.name)?.timestamp || 0),
      formatDate: (tsSec) => new Date(tsSec * 1000).toISOString().slice(0, 10),
      nowMs,
    });

    // Live version parity: Engine Core has 1.129.39.1030 sealed, World State does NOT!
    expect(summary.liveEngineSealed).toBe(true);
    expect(summary.liveWorldSealed).toBe(false);
    expect(summary.isWorldStale).toBe(true);
    expect(summary.latestWorldAgeDays).toBe(54);

    // CoW savings > 130 GB
    expect(summary.cowSavedMb).toBeGreaterThan(130000);

    // Duplicates:
    // - Engine_Core--1.126.73.1030--e_zero_delta is a zero-delta clone
    // - World_State--1.126.73.1030--w_mid_newer is a same-version duplicate of w_mid_dup
    // - Neither #0 latest nor either baseline anchor is ever marked as a duplicate!
    expect(summary.zeroDeltaDuplicates.map((d) => d.name)).toEqual([
      "Engine_Core--1.126.73.1030--e_zero_delta",
    ]);
    expect(summary.sameVersionDuplicates.map((d) => d.name)).toEqual([
      "World_State--1.126.73.1030--w_mid_newer",
    ]);
    const dupNames = summary.duplicates.map((d) => d.name);
    expect(dupNames).not.toContain("World_State--1.128.90.1030--w_latest");
    expect(dupNames).not.toContain("Engine_Core--1.129.39.1030--e_latest");
    expect(dupNames).not.toContain("World_State--1.125.0.1000--w_baseline");
    expect(dupNames).not.toContain("Engine_Core--1.126.73.1030--e_baseline");
    expect(summary.previousEngineVersion).toBe("v.1.126.73.1030");
  });

  it("evaluates DEFCON backup needs smartly: skips already-indexed builds, runs World-only on save drift, and catches new patch landings", () => {
    const backups = [
      { name: "World_State--1.109.0--1700001000", size_mb: 12 },
      { name: "Engine_Core--1.109.0--1700000500", size_mb: 0 },
    ];

    // 1. Current patch 1.109.0 was ALREADY backed up when it dropped, and saves have 0 drift -> skip completely!
    const alreadyDone = evaluateDefconBackupPlan({
      backupList: backups,
      currentDiskVer: "1.109.0",
      source: "active_defcon",
      backupTarget: 0,
      hasWorldPath: true,
      hasEnginePath: true,
      worldHasLiveDrift: false,
    });
    expect(alreadyDone.engineAlreadySealedForBuild).toBe(true);
    expect(alreadyDone.worldAlreadyCurrentForBuild).toBe(true);
    expect(alreadyDone.alreadyFullyProtected).toBe(true);
    expect(alreadyDone.needEngineBackup).toBe(false);
    expect(alreadyDone.needWorldBackup).toBe(false);

    // 2. Engine 1.109.0 is already indexed, but player saved new gameplay progress -> seal World only, skip Engine!
    const worldOnly = evaluateDefconBackupPlan({
      backupList: backups,
      currentDiskVer: "1.109.0",
      source: "pending_update",
      backupTarget: 0,
      hasWorldPath: true,
      hasEnginePath: true,
      worldHasLiveDrift: true,
    });
    expect(worldOnly.engineAlreadySealedForBuild).toBe(true);
    expect(worldOnly.needEngineBackup).toBe(false);
    expect(worldOnly.needWorldBackup).toBe(true);
    expect(worldOnly.alreadyFullyProtected).toBe(false);

    // 3. Launcher installs new update 1.110.0 -> prompt/index new patch 1.110.0 so user never has to redownload!
    const newPatchLanded = evaluateDefconBackupPlan({
      backupList: backups,
      currentDiskVer: "1.110.0",
      source: "local_patch",
      backupTarget: 0,
      hasWorldPath: true,
      hasEnginePath: true,
      worldHasLiveDrift: null,
    });
    expect(newPatchLanded.engineAlreadySealedForBuild).toBe(false);
    expect(newPatchLanded.needEngineBackup).toBe(true);
    expect(newPatchLanded.needWorldBackup).toBe(true);
    expect(newPatchLanded.hasPreviousEngineBuild).toBe(true);
    expect(newPatchLanded.previousEngineVersionLabel).toBe("v.1.109.0");

    // 4. Silent hotfix (unchanged version string, changed binary RIP fingerprint) forces fresh Engine pointer index
    const silentHotfix = evaluateDefconBackupPlan({
      backupList: backups,
      currentDiskVer: "1.109.0",
      source: "silent_hotfix",
      backupTarget: 2,
      hasWorldPath: true,
      hasEnginePath: true,
      worldHasLiveDrift: false,
    });
    expect(silentHotfix.engineAlreadySealedForBuild).toBe(false);
    expect(silentHotfix.needEngineBackup).toBe(true);
  });
});
