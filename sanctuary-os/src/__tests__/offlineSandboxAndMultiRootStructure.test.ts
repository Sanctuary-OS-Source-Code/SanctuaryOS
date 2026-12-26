import { beforeEach, describe, expect, it } from "vitest";
import {
  isLocalSandboxWorkspace,
  listLocalSandboxWorkspaces,
  removeLocalSandboxWorkspace,
  upsertLocalSandboxWorkspace,
} from "../utils/externalWorkspaces";
import {
  doWorkspaceRecordsMatch,
  findMatchingWorkspaceEntry,
  isLocalSandboxWorkspaceRecord,
  resolveWorkspaceVaultSubdirKey,
} from "../utils/workspaceConfigMatch";
import { GAME_ARCHITECTURE_PRESETS } from "../utils/gameArchitecturePresets";
import { getSafeSchema } from "../store";

describe("Offline Local Sandbox Workspaces, Schema Studio Round-Trip & WSB Harness", () => {
  beforeEach(() => {
    const mem = new Map<string, string>();
    (globalThis as any).localStorage = {
      getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
      setItem: (k: string, v: string) => {
        mem.set(k, String(v));
      },
      removeItem: (k: string) => {
        mem.delete(k);
      },
      clear: () => {
        mem.clear();
      },
    };
  });

  it("creates, persists, isolates, and removes offline local sandbox workspaces without touching live spokes", () => {
    const presets = Object.values(GAME_ARCHITECTURE_PRESETS);
    const multiRootPreset = presets.find(
      (p) =>
        Array.isArray(p.install_routes) &&
        p.install_routes.length >= 2 &&
        Array.isArray(p.deployment?.structured_merges) &&
        p.deployment.structured_merges.length > 0
    );
    expect(multiRootPreset).toBeDefined();

    const created = upsertLocalSandboxWorkspace({
      presetId: multiRootPreset!.id,
      displayName: "Local Multi-Root Rig",
      basePresetSchema: multiRootPreset!,
    });

    expect(created.id).toBe(`sandbox_${multiRootPreset!.id}`);
    expect(created.is_local_sandbox).toBe(true);
    expect(created.supabase_url).toBe("");
    expect(created.supabase_anon_key).toBe("");
    expect(isLocalSandboxWorkspace(created)).toBe(true);
    expect(isLocalSandboxWorkspaceRecord(created)).toBe(true);
    expect(listLocalSandboxWorkspaces()).toHaveLength(1);

    // Must never collide with a live Partner Spoke sharing the same schema_id
    const livePartnerEntry = {
      id: multiRootPreset!.id,
      schema_id: created.schema_id,
      live_path: "C:/Games/LiveRig",
      mods_path: "C:/Games/LiveRig/Addons",
      vault_path: "C:/Vault/LiveRig",
    };
    const sandboxConfigEntry = {
      id: created.id,
      schema_id: created.schema_id,
      is_local_sandbox: true,
      live_path: "C:/Sandbox/TestRig",
      mods_path: "C:/Sandbox/TestRig/Addons",
      vault_path: "C:/Sandbox/Vault",
    };

    const matchedSandbox = findMatchingWorkspaceEntry(created, [
      livePartnerEntry,
      sandboxConfigEntry,
    ]);
    expect(matchedSandbox?.id).toBe(created.id);
    expect(matchedSandbox?.live_path).toBe("C:/Sandbox/TestRig");

    const matchedLive = findMatchingWorkspaceEntry(
      { id: multiRootPreset!.id, schema_id: created.schema_id },
      [livePartnerEntry]
    );
    expect(matchedLive?.id).toBe(multiRootPreset!.id);
    expect(findMatchingWorkspaceEntry(created, [livePartnerEntry])).toBeUndefined();
    expect(doWorkspaceRecordsMatch(created, livePartnerEntry)).toBe(false);
    expect(doWorkspaceRecordsMatch(created, sandboxConfigEntry)).toBe(true);
    expect(resolveWorkspaceVaultSubdirKey(created)).toBe(created.id);
    expect(resolveWorkspaceVaultSubdirKey(livePartnerEntry)).toBe(created.schema_id);

    expect(removeLocalSandboxWorkspace(created.id)).toBe(true);
    expect(listLocalSandboxWorkspaces()).toHaveLength(0);
  });

  it("supports custom Master Schema JSON import for offline sandboxes", () => {
    const customJson = JSON.stringify({
      id: "synthetic_engine_rig",
      game_id: "synthetic_engine_rig",
      display_name: "Synthetic Engine Sandbox",
      extensions: {
        supported: [".modunit", ".modcfg"],
        packages: [".modunit"],
        configs: [".modcfg"],
      },
      required_frameworks: [
        {
          id: "core_hook_loader",
          name: "Core Hook Loader",
          check_paths: ["CoreHook.dll"],
          root_source: "live_path",
          severity: "critical",
        },
      ],
      anticheat_guard: {
        provider_name: "SyntheticShield",
        dirty_root_extensions: [".dll"],
        offline_launch_args: ["-offline"],
        block_online_with_dirty_root: true,
      },
      deployment: {
        strategy: "symlink",
        structured_merges: [
          {
            id: "pack_registry_merge",
            format: "xml_collection",
            target_root: "mods_path",
            target_rel_path: "registry/packlist.xml",
            collection_xpath: "Packs/Item",
          },
        ],
      },
    });

    const record = upsertLocalSandboxWorkspace({
      presetId: "universal",
      customSchemaJson: customJson,
    });

    expect(record.id).toBe("sandbox_custom_synthetic_engine_rig");
    expect(record.has_custom_schema).toBe(true);
    const cachedRaw = localStorage.getItem(`sanctuary_master_schema_${record.id}`);
    expect(cachedRaw).toBeTruthy();

    const hydrated = getSafeSchema(JSON.parse(cachedRaw!), record.id);
    expect(hydrated.required_frameworks).toHaveLength(1);
    expect(hydrated.required_frameworks[0].id).toBe("core_hook_loader");
    expect(hydrated.anticheat_guard?.provider_name).toBe("SyntheticShield");
    expect(hydrated.deployment?.structured_merges).toHaveLength(1);
    expect(hydrated.deployment?.structured_merges[0].id).toBe("pack_registry_merge");
  });

  it("preserves anticheat_guard, required_frameworks, structured_merges, and container_format across all 27 presets via getSafeSchema", () => {
    let sawAnticheat = 0;
    let sawFrameworks = 0;
    let sawStructuredMerges = 0;
    let sawContainerFormat = 0;

    for (const preset of Object.values(GAME_ARCHITECTURE_PRESETS)) {
      const safe = getSafeSchema(preset, preset.id);
      if (safe.anticheat_guard) sawAnticheat++;
      if (Array.isArray(safe.required_frameworks) && safe.required_frameworks.length > 0) {
        sawFrameworks++;
      }
      if (
        Array.isArray(safe.deployment?.structured_merges) &&
        safe.deployment.structured_merges.length > 0
      ) {
        sawStructuredMerges++;
      }
      if (
        Array.isArray(safe.conflict_analyzers) &&
        safe.conflict_analyzers.some((a: any) => Boolean(a?.container_format))
      ) {
        sawContainerFormat++;
      }
    }

    expect(sawAnticheat).toBeGreaterThan(0);
    expect(sawFrameworks).toBeGreaterThan(0);
    expect(sawStructuredMerges).toBeGreaterThan(0);
    expect(sawContainerFormat).toBeGreaterThan(0);
  });

  it("enforces strict ReadOnly host folder mappings in the Windows Sandbox (.wsb) generator", async () => {
    const fsMod = "node:fs";
    const pathMod = "node:path";
    const fs: any = await import(/* @vite-ignore */ fsMod);
    const path: any = await import(/* @vite-ignore */ pathMod);
    const cwd = (globalThis as any).process.cwd();
    const root = fs.existsSync(path.resolve(cwd, "src-tauri/Cargo.toml"))
      ? cwd
      : path.resolve(cwd, "sanctuary-os");
    const launcherPath = path.resolve(
      root,
      "scripts/sandbox/launch-windows-sandbox.ps1"
    );
    const guestRunnerPath = path.resolve(
      root,
      "scripts/sandbox/in-guest-smoke-runner.ps1"
    );
    expect(fs.existsSync(launcherPath)).toBe(true);
    expect(fs.existsSync(guestRunnerPath)).toBe(true);

    const launcherSource = fs.readFileSync(launcherPath, "utf8");
    expect(launcherSource).toContain("<ReadOnly>true</ReadOnly>");
    expect(launcherSource).not.toMatch(/<ReadOnly>\s*false\s*<\/ReadOnly>/i);
  });
});
