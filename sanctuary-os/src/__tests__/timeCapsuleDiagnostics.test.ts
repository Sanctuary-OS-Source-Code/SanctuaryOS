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
  });
});
