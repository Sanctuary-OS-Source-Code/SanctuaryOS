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

import { resolveSanctuaryConfig } from "../supabase";
import { useStore } from "../store";
import { resolveSchemaPriorityTiers } from "../components/staging-editor/stagingEditorHelpers";
import { isTransientChunkLoadError, loadModuleWithRetry } from "../utils/lazyWithRetry";
import {
  normalizeWebAuthnCredentialId,
  normalizeSixDigitHandshakeCode,
  deriveDeviceLoginLookupToken,
  parseQrPairParam,
} from "../utils/passkeyUtils";
import { encodeQrMatrix, renderQrSvgDataUrl } from "../utils/qrSvg";

describe("Store Sync, Uplink Cold Boot & Schema Staging Tiers", () => {
  it("parses lowercase URL-safe base64 sanctuary-uplink:// bundles cleanly during cold boot", () => {
    const payload = btoa(
      JSON.stringify({
        supabase_url: "https://community-spoke.example.supabase.co",
        supabase_anon_key: "spoke-anon-key",
        schema_id: "sample_engine",
        name: "Community Sample Engine",
        branding: {
          appTitle: "Sample Mod OS",
          webauthnRpId: "sample.example.org",
        },
      })
    )
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "");

    const resolved = resolveSanctuaryConfig(`sanctuary-uplink://${payload}`);
    expect(resolved.mode).toBe("standalone");
    expect(resolved.supabaseUrl).toBe("https://community-spoke.example.supabase.co");
    expect(resolved.supabaseAnonKey).toBe("spoke-anon-key");
    expect(resolved.standaloneWorkspace.schema_id).toBe("sample_engine");
    expect(resolved.branding.appTitle).toBe("Sample Mod OS");
    expect(resolved.branding.webauthnRpId).toBe("sample.example.org");
  });

  it("coerces Error objects and non-string values safely in pushStatus and setStatus", () => {
    expect(() => useStore.getState().pushStatus(new Error("RPC timeout") as any, "error")).not.toThrow();
    expect(useStore.getState().status).toContain("RPC timeout");

    expect(() => useStore.getState().setStatus({ code: 503 } as any)).not.toThrow();
    expect(useStore.getState().status).toBe("[object Object]");
  });

  it("persists unified anarchyRules changes into localStorage", () => {
    useStore.getState().setAnarchyRules({
      highlander: false,
      family: true,
      dependencies: true,
      intercept: false,
    });
    const stateRules = useStore.getState().anarchyRules;
    expect(stateRules).toEqual({
      highlander: false,
      family: true,
      dependencies: true,
      intercept: false,
    });
    const persisted = JSON.parse(localStorage.getItem("sanctuary_anarchy") || "{}");
    expect(persisted.highlander).toBe(false);
    expect(persisted.intercept).toBe(false);
  });

  it("derives staging priority tiers from active GameSchema with neutral fallback", () => {
    const neutral = resolveSchemaPriorityTiers(null);
    expect(neutral).toHaveLength(4);
    expect(neutral.some((t) => t.fallback.includes("CC"))).toBe(false);

    const custom = resolveSchemaPriorityTiers({
      load_order: {
        priority_tiers: [
          { id: "late", label: "Late Patches", priority: 20 },
          { id: "early", label: "Early Loaders", priority: 1 },
        ],
      },
    });
    expect(custom.map((t) => t.id)).toEqual(["early", "late"]);
    expect(custom[0].fallback).toBe("Early Loaders");
  });

  it("retries transient dynamic chunk fetch failures and avoids pre-bundling blindspots in vite.config.ts", async () => {
    expect(
      isTransientChunkLoadError(
        new TypeError(
          "Failed to fetch dynamically imported module: http://localhost:1420/src/side-panels/UpdateSidePanel.tsx"
        )
      )
    ).toBe(true);
    expect(isTransientChunkLoadError(new Error("504 (Outdated Optimize Dep)"))).toBe(true);
    expect(isTransientChunkLoadError(new SyntaxError("Unexpected token"))).toBe(false);

    let attempts = 0;
    const recovered = await loadModuleWithRetry(
      async () => {
        attempts += 1;
        if (attempts < 3) {
          throw new TypeError("Failed to fetch dynamically imported module");
        }
        return { default: "ok" };
      },
      2,
      1
    );
    expect(recovered.default).toBe("ok");
    expect(attempts).toBe(3);

    let fatalAttempts = 0;
    await expect(
      loadModuleWithRetry(
        async () => {
          fatalAttempts += 1;
          throw new Error("ReferenceError inside module");
        },
        2,
        1
      )
    ).rejects.toThrow("ReferenceError inside module");
    expect(fatalAttempts).toBe(1);

    const fsMod = "node:fs";
    const pathMod = "node:path";
    const fs: any = await import(/* @vite-ignore */ fsMod);
    const path: any = await import(/* @vite-ignore */ pathMod);
    const cwd = (globalThis as any).process.cwd();
    const osRoot = fs.existsSync(path.resolve(cwd, "vite.config.ts"))
      ? cwd
      : path.resolve(cwd, "sanctuary-os");

    const viteConfigSrc = fs.readFileSync(
      path.resolve(osRoot, "vite.config.ts"),
      "utf-8"
    );
    expect(viteConfigSrc).toContain("optimizeDeps:");
    expect(viteConfigSrc).toContain('"@tauri-apps/plugin-process"');
    expect(viteConfigSrc).toContain('"@tauri-apps/plugin-clipboard-manager"');

    const updatePanelSrc = fs.readFileSync(
      path.resolve(osRoot, "src/side-panels/UpdateSidePanel.tsx"),
      "utf-8"
    );
    expect(updatePanelSrc).not.toMatch(/import\s*\{[^}]*relaunch[^}]*\}\s*from\s*["']@tauri-apps\/plugin-process["']/);
    expect(updatePanelSrc).toContain('import("@tauri-apps/plugin-process")');
  });

  it("normalizes standard Base64 and Base64URL WebAuthn credential IDs identically", () => {
    const stdB64 = "AbCdEfGh+IjKlMn/OpQrStUvWxYz==";
    const b64Url = "AbCdEfGh-IjKlMn_OpQrStUvWxYz";
    expect(normalizeWebAuthnCredentialId(stdB64)).toBe(b64Url);
    expect(normalizeWebAuthnCredentialId(b64Url)).toBe(b64Url);
  });

  it("normalizes 6-digit rig pairing codes and derives deterministic SHA-256 lookup tokens", async () => {
    expect(normalizeSixDigitHandshakeCode("842917")).toBe("842-917");
    expect(normalizeSixDigitHandshakeCode("842 - 91799")).toBe("842-917");
    const tokenA = await deriveDeviceLoginLookupToken("842-917");
    const tokenB = await deriveDeviceLoginLookupToken("842917");
    expect(tokenA).toMatch(/^[0-9a-f]{64}$/);
    expect(tokenA).toBe(tokenB);
    expect(await deriveDeviceLoginLookupToken("12")).toBe("");
  });

  it("rejects bare 6-digit #pair phishing links and requires 128-bit QR secret + encodes QR Version 4", () => {
    // Bare clickable link without 128-bit secret is rejected
    expect(parseQrPairParam("842917")).toBeNull();
    expect(parseQrPairParam("842917.short")).toBeNull();

    const validSecret = "0123456789abcdef0123456789abcdef";
    const parsed = parseQrPairParam(`842917.${validSecret}`);
    expect(parsed).toEqual({
      formattedCode: "842-917",
      digits: "842917",
      qrSecret: validSecret,
    });

    const url = `https://sanctuaryos.net/#pair=842917.${validSecret}`;
    const matrix = encodeQrMatrix(url);
    expect(matrix).not.toBeNull();
    expect(matrix!.length).toBe(33);
    expect(matrix![0].length).toBe(33);
    expect(matrix![0][0]).toBe(true);
    expect(matrix![0][6]).toBe(true);
    expect(matrix![6][0]).toBe(true);
    expect(matrix![6][6]).toBe(true);
    expect(matrix![3][3]).toBe(true);

    const dataUrl = renderQrSvgDataUrl(url);
    expect(dataUrl).toMatch(/^data:image\/svg\+xml;utf8,/);
  });
});
