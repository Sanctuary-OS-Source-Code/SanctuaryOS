#!/usr/bin/env node
/**
 * Offline Spoke Schema Release Signer.
 *
 * Signs every published Spoke migration (v17+) with the Keepers offline Ed25519 release key so Partner Spokes can
 * apply updates with ONE click: the Spoke's own `apply_signed_spoke_schema_release()` RPC verifies the signature
 * in-database (pgsodium) before executing anything, so neither a hijacked Wayfinder session nor a compromised
 * gateway can push arbitrary SQL. Only text that Keepers signed offline will ever run.
 *
 *   node scripts/sign-spoke-releases.mjs           # (re)sign all releases -> migrations/spoke/release-signatures.json
 *   node scripts/sign-spoke-releases.mjs --check   # verify committed signatures still match the files (CI)
 *
 * Private key: env SANCTUARY_SPOKE_RELEASE_SIGNING_KEY (PKCS#8 PEM) or sanctuary-os/.secrets/spoke-release-signing-key.pem
 * (gitignored). NEVER commit the private key. Back it up offline (password manager / encrypted USB).
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, "..");
const MIGRATIONS_DIR = path.resolve(APP_ROOT, "..", "migrations", "spoke");
const OUT_FILE = path.join(MIGRATIONS_DIR, "release-signatures.json");
const KEY_FILE = path.join(APP_ROOT, ".secrets", "spoke-release-signing-key.pem");
const MIN_SIGNED_VERSION = 17;

// Pinned public key (raw 32-byte Ed25519, hex). Must match the constant in schema.sql / migrations/spoke/0018.
export const SPOKE_RELEASE_PUBLIC_KEY_HEX = "a4369aa6a3191fc7c7b27726b981f9bf1faf05087c2b03e82bd3e1f0afb6babc";
export const RELEASE_KEY_ID = "srk-ed25519-2026a";

export function normalizeReleaseSql(sql) {
  return String(sql || "").replace(/\r\n/g, "\n");
}

export function releaseSigningMessage(version, sql) {
  const sha = crypto.createHash("sha256").update(normalizeReleaseSql(sql), "utf8").digest("hex");
  return { sha, message: Buffer.from(`sanctuary-spoke-release:v1|${version}|${sha}`, "utf8") };
}

function publicKeyObject() {
  const spkiPrefix = Buffer.from("302a300506032b6570032100", "hex");
  return crypto.createPublicKey({
    key: Buffer.concat([spkiPrefix, Buffer.from(SPOKE_RELEASE_PUBLIC_KEY_HEX, "hex")]),
    format: "der",
    type: "spki",
  });
}

function listReleaseFiles() {
  return fs
    .readdirSync(MIGRATIONS_DIR)
    .map((f) => ({ f, m: f.match(/^(\d{4})_.+\.sql$/) }))
    .filter((x) => x.m && Number(x.m[1]) >= MIN_SIGNED_VERSION)
    .map((x) => ({ file: x.f, version: Number(x.m[1]) }))
    .sort((a, b) => a.version - b.version);
}

function loadPrivateKey() {
  const pem = process.env.SANCTUARY_SPOKE_RELEASE_SIGNING_KEY || (fs.existsSync(KEY_FILE) ? fs.readFileSync(KEY_FILE, "utf8") : "");
  if (!pem.trim()) {
    throw new Error(`Missing release signing key (env SANCTUARY_SPOKE_RELEASE_SIGNING_KEY or ${KEY_FILE}).`);
  }
  return crypto.createPrivateKey(pem);
}

function main() {
  const check = process.argv.includes("--check");
  const releases = listReleaseFiles();
  const pub = publicKeyObject();

  if (check) {
    const committed = fs.existsSync(OUT_FILE) ? JSON.parse(fs.readFileSync(OUT_FILE, "utf8")) : { releases: {} };
    const problems = [];
    for (const r of releases) {
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, r.file), "utf8");
      const { sha, message } = releaseSigningMessage(r.version, sql);
      const entry = committed.releases?.[String(r.version)];
      if (!entry) problems.push(`v${r.version}: unsigned`);
      else if (entry.sha256 !== sha) problems.push(`v${r.version}: file changed since signing`);
      else if (!crypto.verify(null, message, pub, Buffer.from(entry.signature_b64, "base64"))) {
        problems.push(`v${r.version}: signature invalid`);
      }
    }
    if (problems.length) {
      console.error(`[sign-spoke-releases] --check FAILED:\n  ${problems.join("\n  ")}\nRe-run: node scripts/sign-spoke-releases.mjs`);
      process.exit(1);
    }
    console.log(`[sign-spoke-releases] --check passed (${releases.length} signed release(s)).`);
    return;
  }

  const priv = loadPrivateKey();
  const out = { key_id: RELEASE_KEY_ID, public_key_hex: SPOKE_RELEASE_PUBLIC_KEY_HEX, releases: {} };
  for (const r of releases) {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, r.file), "utf8");
    const { sha, message } = releaseSigningMessage(r.version, sql);
    const sig = crypto.sign(null, message, priv);
    if (!crypto.verify(null, message, pub, sig)) {
      throw new Error("Signing key does not match the pinned SPOKE_RELEASE_PUBLIC_KEY_HEX.");
    }
    out.releases[String(r.version)] = { file: r.file, sha256: sha, signature_b64: sig.toString("base64") };
  }
  fs.writeFileSync(OUT_FILE, JSON.stringify(out, null, 2) + "\n");
  console.log(`[sign-spoke-releases] Signed ${releases.length} release(s) -> ${path.relative(APP_ROOT, OUT_FILE)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
