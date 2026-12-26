import { describe, expect, it } from "vitest";
import releaseSignaturesRaw from "../../../migrations/spoke/release-signatures.json?raw";
import spokeSchemaSqlRaw from "../../../schema.sql?raw";
import spokeMig18Raw from "../../../migrations/spoke/0018_red_team_hardening.sql?raw";

const hexToBytes = (hex: string) => new Uint8Array((hex.match(/.{2}/g) || []).map((h) => parseInt(h, 16)));
const b64ToBytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const toHex = (buf: ArrayBuffer) => Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");

async function signingMessage(version: number, sql: string) {
  const normalized = String(sql || "").replace(/\r\n/g, "\n");
  const sha = toHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(normalized)));
  return { sha, message: new TextEncoder().encode(`sanctuary-spoke-release:v1|${version}|${sha}`) };
}

describe("One-click signed Spoke schema releases", () => {
  const sigs = JSON.parse(String(releaseSignaturesRaw));

  it("every published release (v17+) carries a valid Keepers Ed25519 signature over its exact LF-normalized SQL", async () => {
    const { SPOKE_SCHEMA_RELEASES } = await import("../utils/spokeSchemaReleases");
    expect(SPOKE_SCHEMA_RELEASES.map((r) => r.version)).toEqual([17, 18, 19]);
    const pub = await crypto.subtle.importKey("raw", hexToBytes(sigs.public_key_hex), { name: "Ed25519" }, false, ["verify"]);
    for (const rel of SPOKE_SCHEMA_RELEASES) {
      const entry = sigs.releases[String(rel.version)];
      expect(entry, `v${rel.version} must be signed (run npm run spoke:sign-releases)`).toBeTruthy();
      const { sha, message } = await signingMessage(rel.version, rel.sql);
      expect(entry.sha256).toBe(sha);
      const sig = b64ToBytes(entry.signature_b64);
      expect(await crypto.subtle.verify({ name: "Ed25519" }, pub, sig, message)).toBe(true);
      // A single injected byte must invalidate the signature
      const tampered = await signingMessage(rel.version, rel.sql + "\n-- injected");
      expect(await crypto.subtle.verify({ name: "Ed25519" }, pub, sig, tampered.message)).toBe(false);
    }
  });

  it("the in-database verifier pins the same public key the releases are signed with", () => {
    for (const sql of [String(spokeSchemaSqlRaw), String(spokeMig18Raw)]) {
      expect(sql).toContain("FUNCTION public.apply_signed_spoke_schema_release(");
      expect(sql).toContain(`decode('${sigs.public_key_hex}', 'hex')`);
      expect(sql).toContain("OUT_OF_ORDER_RELEASE");
      expect(sql).toContain("INVALID_RELEASE_SIGNATURE");
    }
  });
});
