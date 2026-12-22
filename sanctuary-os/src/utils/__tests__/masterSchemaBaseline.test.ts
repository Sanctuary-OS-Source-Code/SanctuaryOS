import { describe, expect, it } from "vitest";
import {
  KEEPERS_BASELINE_HASH_META_KEY,
  KEEPERS_BASELINE_VERSION_META_KEY,
  buildBaselineAppliedSchema,
  canonicalStringify,
  collectBaselineMissingPaths,
  computeMasterSchemaBaselineDrift,
  groupBaselineMissingPaths,
  hashKeepersBaseline,
  mergeKeepersBaselineShape,
} from "../masterSchemaBaseline";

const baseline = {
  id: "default",
  game_id: "default",
  display_name: "Default",
  schema_version: 8,
  name: "Keepers Default",
  mod_categories: { alpha: {} },
  taxonomy: { tags: [] },
  lab_verification: { enabled: false },
  external_tools: [],
  extensions: { labels: {}, allowed: [] },
  paths: { mods_root: "", logs_root: "" },
  deployment: { strategy: "", runtime_output_capture: { include_subdirs: [] } },
  authoring_codecs: { formats: [] },
  creator_recipes: [],
  mesh_rig_adapters: { adapters: [] },
  table_struct_schemas: {},
  texture_audio_profiles: { texture: {}, audio: {} },
  dlc_catalog: {},
  archive_containers: [],
};

const spokeLive = {
  id: "game_x",
  game_id: "game_x",
  display_name: "Game X",
  schema_version: 20,
  external_tools: [{ id: "tool" }],
  lab_verification: { enabled: true },
  extensions: { labels: { a: "A" }, allowed: ["x1"] },
  paths: { mods_root: "C:/Custom/Root" },
  deployment: { strategy: "symlink" },
};

describe("masterSchemaBaseline detection", () => {
  it("lists the exact missing key paths, including baseline sections the Spoke lacks", () => {
    const paths = collectBaselineMissingPaths(baseline, spokeLive);
    expect(paths).toEqual(
      [
        "authoring_codecs",
        "creator_recipes",
        "deployment.runtime_output_capture",
        "mesh_rig_adapters",
        "paths.logs_root",
        "table_struct_schemas",
        "texture_audio_profiles",
      ].sort()
    );
  });

  it("skips ignored and stripped root keys", () => {
    const paths = collectBaselineMissingPaths(baseline, spokeLive);
    for (const k of ["name", "mod_categories", "taxonomy", "dlc_catalog", "archive_containers", "schema_version"]) {
      expect(paths.some((p) => p === k || p.startsWith(`${k}.`))).toBe(false);
    }
  });

  it("groups missing paths by top-level section", () => {
    const groups = groupBaselineMissingPaths(collectBaselineMissingPaths(baseline, spokeLive));
    const deployment = groups.find((g) => g.section === "deployment");
    expect(deployment?.paths).toEqual(["deployment.runtime_output_capture"]);
    expect(groups.map((g) => g.section)).toContain("authoring_codecs");
  });

  it("flags an update when the baseline stamp is missing or behind, even with zero key drift", () => {
    const complete = mergeKeepersBaselineShape(baseline, spokeLive);
    const noStamp = computeMasterSchemaBaselineDrift(baseline, 8, complete);
    expect(noStamp.missingPaths).toEqual([]);
    expect(noStamp.stampBehind).toBe(true);
    expect(noStamp.updateAvailable).toBe(true);

    const behind = computeMasterSchemaBaselineDrift(baseline, 8, {
      ...complete,
      [KEEPERS_BASELINE_VERSION_META_KEY]: 7,
    });
    expect(behind.updateAvailable).toBe(true);

    const current = computeMasterSchemaBaselineDrift(baseline, 8, {
      ...complete,
      [KEEPERS_BASELINE_VERSION_META_KEY]: 8,
    });
    expect(current.updateAvailable).toBe(false);
    expect(current.appliedBaselineVersion).toBe(8);
  });

  it("reports no update when the baseline is unavailable", () => {
    expect(computeMasterSchemaBaselineDrift(null, 8, spokeLive).updateAvailable).toBe(false);
  });
});

describe("masterSchemaBaseline additive merge", () => {
  it("adds missing keys and never changes existing Spoke values", async () => {
    const before = JSON.parse(JSON.stringify(spokeLive));
    const hash = await hashKeepersBaseline(baseline);
    const merged = buildBaselineAppliedSchema(baseline, spokeLive, {
      baselineVersion: 8,
      baselineHash: hash,
      appliedAt: "2026-12-21T00:00:00.000Z",
    });

    // inputs untouched
    expect(spokeLive).toEqual(before);

    // existing values preserved
    expect(merged.id).toBe("game_x");
    expect(merged.game_id).toBe("game_x");
    expect(merged.display_name).toBe("Game X");
    expect(merged.paths.mods_root).toBe("C:/Custom/Root");
    expect(merged.deployment.strategy).toBe("symlink");
    expect(merged.extensions.labels).toEqual({ a: "A" });
    expect(merged.extensions.allowed).toEqual(["x1"]);
    expect(merged.external_tools).toEqual([{ id: "tool" }]);
    expect(merged.lab_verification).toEqual({ enabled: true });

    // missing structure added from the baseline
    expect(merged.paths.logs_root).toBe("");
    expect(merged.deployment.runtime_output_capture).toEqual({ include_subdirs: [] });
    expect(merged.authoring_codecs).toEqual({ formats: [] });
    expect(merged.texture_audio_profiles).toEqual({ texture: {}, audio: {} });

    // stripped Spoke-table keys
    for (const k of ["name", "mod_categories", "taxonomy", "dlc_catalog", "archive_containers"]) {
      expect(k in merged).toBe(false);
    }

    // version bump + stamps
    expect(merged.schema_version).toBe(21);
    expect(merged[KEEPERS_BASELINE_VERSION_META_KEY]).toBe(8);
    expect(merged[KEEPERS_BASELINE_HASH_META_KEY]).toBe(hash);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);

    // after apply: no drift, stamp current
    const after = computeMasterSchemaBaselineDrift(baseline, 8, merged);
    expect(after.missingPaths).toEqual([]);
    expect(after.updateAvailable).toBe(false);
  });

  it("hashes the baseline canonically regardless of key order", async () => {
    const a = { b: 1, a: { d: [1, 2], c: "x" } };
    const b = { a: { c: "x", d: [1, 2] }, b: 1 };
    expect(canonicalStringify(a)).toBe(canonicalStringify(b));
    expect(await hashKeepersBaseline(a)).toBe(await hashKeepersBaseline(b));
  });
});
