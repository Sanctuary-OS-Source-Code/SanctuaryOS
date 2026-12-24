# Sanctuary OS Security Policy

## 1. Supported Versions

Security fixes, cryptographic updates, and **Bytecode Hound** engine hardening are shipped exclusively for active release lines:

| Version / Branch | Support Status | Notes |
| --- | --- | --- |
| `0.6.0-Dev.22+` (`main`) | Active Security Support | Receives immediate patches across Tauri/Rust, React, SQL schemas (`schema.sql v18` / `schema_os.sql v13`), and `game-gateway`. |
| `0.7.0` Beta (Planned) | Upcoming Security Support | Will inherit full security telemetry controls and signed multi-OS builds. |
| `1.0.0` GA (Planned) | Long-Term Security Support | Full reproducible Authenticode, notarized macOS, and GPG-signed Linux releases. |
| `< 0.6.0` Legacy Builds | End of Life (Unsupported) | Upgrade to `0.6.0-Dev.22+` immediately. |

## 2. Reporting a Vulnerability Privately

**Do NOT open public GitHub issues, Discord threads, or Comm-Link posts for undisclosed security vulnerabilities.**

Please report suspected vulnerabilities privately through:
- **GitHub Private Vulnerability Reporting** on the repository (`Security -> Advisories -> Report a vulnerability`), or
- **Direct Security Contact:** `security@sanctuaryos.net` (include `[SECURITY]` in the subject line and encrypt sensitive payloads with PGP when available).

Include in your report:
1. Affected surface (`src-tauri` Rust backend, `game-gateway` Edge Function, `schema.sql` / `schema_os.sql` RLS/RPCs, or frontend Web/Desktop shell).
2. Clear reproduction steps, minimal proof-of-concept input, and expected vs. observed impact.
3. Version / commit hash and operating system (`Windows`, `macOS`, `Linux / SteamOS`, or `Web/PWA`).

### Response & Disclosure SLAs
- **Initial Acknowledgment:** Within **48 hours**.
- **Triage & Severity Assessment:** Within **7 calendar days**.
- **Coordinated Remediation Window:** Targeted **14–45 days** (up to **90 days** for complex architectural changes) before public advisory disclosure, unless active exploitation requires expedited release.

## 3. Security Scope & Architecture Model

Primary in-scope security boundaries include:
- **Zero-Knowledge Auth, FIDO2 Passkeys & CNSA 1.0 Cross-Device Handshake:** `600,000`-iteration client `PBKDF2-HMAC-SHA256` email/password blinding, WebAuthn FIDO2 passkey verification (`ES256`, `ES384`, `ES512`, `RS256`, `RS384`, `RS512` across COSE and JWKS in `webauthnCbor.ts` / `rateLimitAndAuth.ts`), server-enforced Passkey session clearance (`assertServerPasskeyClearance` + single-use `last_passkey_sig_hash`), and phishing-proof **ECDH P-384 + HKDF-SHA-384 + AES-256-GCM Cross-Device Sign-In** (`QR + 6-Digit Rig Code` hardened with Same-Network Subnet Proximity HMAC binding and 1-strike 2-digit server reverse number matching).
- **Split-Custody Spoke Credentials & External Airgap Isolation:** `HKDF-SHA256` + `AES-256-GCM` bound-AAD encryption guarding `spk_gw_*` Spoke Gateway Tokens inside `sanctuary_internal.spoke_credentials`, plus **Standalone Airgap Mode** (`sanctuary_external_spokes_v1` with `HKDF-SHA-384` origin-isolated sovereign login and persistent `EXTERNAL • UNVERIFIED SERVER` UI shields) isolating third-party external communities from Keepers Core tables and credentials.
- **Rust Filesystem, 255-Byte `NAME_MAX` Bounds, Save-Locking & Transport Hardening:** Case-preserving path traversal guards (`is_safe_user_file_path`, `resolve_case_insensitive_path`), strict `255`-byte UTF-8 filename component bounds (`MAX_SAFE_FILENAME_BYTES`) across archive extraction, atomic writes, and `.manifest.json` quarantine naming, externalized per-Blueprint save-slot isolation (`blueprint_saves.rs` outside live user-data folders), bounded streaming decompression caps (`32 GiB` single entry / `64 GiB` total / `250,000` entries), SSRF URL filtering, TLS 1.2+ minimum transport enforcement across all `reqwest` clients, `SHA-256` path/content hashing (zero `md5`), and native BSDiff/xdelta binary patch bounds.
- **Bytecode Hound v4 (`Tier 8 Confirmed Malware ONLY` Local Quarantine):** Full-file overlapped chunk & stream/bytecode inspection (`.NET` `#US` UTF-16LE heaps, 2-stage `Base64 -> Zlib/Gzip`, `.pyc`, Unicode RTLO/Bidi anti-spoofing, and `17 U.S.C. § 1201` DRM binary protection), **Zero-Choice Lockdown** isolation strictly reserved for **Compliance Tier `8` (Confirmed Malware) ONLY** (`Tiers 1–7` never inspect, quarantine, or delete local Citizen files), Citizen-signed zero-fill **Secure Shred**, and fail-closed offline-key **FIPS 203 ML-KEM-1024 + ECDH P-384 + HKDF-SHA-384 + AES-256-GCM hybrid (`enc:asym2:`)** cryptographic contact/evidence sealing for 1-year `report_act_preservations` and `dmca_compliance_notices` (with legacy `enc:asym1:` / `enc:dmca1:` / `enc:rep1:` retained strictly decrypt-only).
- **Database Row-Level Security (RLS), Pairwise Blinded UUIDv8 Unlinkability & Zero-PII Grant Hardening:** Non-permissive Postgres RLS across `schema.sql` (`v18`, `64` tables / `223` policies across migrations `0001`–`0018` audited live by `validate_spoke_application_readiness()`) and `schema_os.sql` (`v13`, `32` tables across migrations `0001`–`0013`), mandatory `zk-*@blind.sanctuaryos.net` blinded login aliases (`profiles.email` permanently omitted), **Pairwise Per-Spoke Blinded `UUIDv8` identities** (`HKDF-SHA256` + `HMAC-SHA256` via `SPOKE_VAULT_MASTER_KEY`) and per-Spoke `Citizen_<8hex>` pseudonymous handles (zero raw Hub UUIDs or Hub usernames sent to Spokes), column-level grant lockdown on Spoke `public.profiles` (`SELECT (id, username, role, role_scopes)` only; disciplinary columns restricted to `service_role` / `gateway_select_spoke_profiles`), `hardware_bans` direct `SELECT` revoked on Hub & Spokes (`check_hardware_ban` boolean RPC + per-Spoke `sanctuary-spoke-hwid-v2:<spokeId>:<hwidHash>` salting), social-graph protection (`mason_followers` own/gateway RLS + `get_mason_follower_count`, and `user_id` / `created_at` column-revoked from public `SELECT` on `mason_post_likes` and `dispatch_poll_votes`), burn-on-redeem quantized `$5` blind donation vouchers (`bdv1_*` with atomic `DELETE ... RETURNING` & UTC-day bucketing), ephemeral in-memory Ed25519 `{Lab}` attestation keys (`save_checkpoint_verified`), volatile-RAM-only compliance hash-tier caching, cross-domain `writeDualAuditLog` mirror `actor_id` nullification, autonomous 15-minute `auth.sessions` IP/UA & 90-day retention watchdogs (`internal_execute_zero_pii_retention_sweep` / `execute_spoke_statutory_and_retention_watchdog`), client-wrapped `zkkr1$` keyrings, Zero-Tattle Scout Queue blind HMAC deduplication (`scoutPrivacy.ts`), FIDO2-attested Ed25519 `mason_signing_keys`, mandatory staff demotion safeguards, and sliding-window rate limiting.

### Out of Scope
- Moderation disputes or **FCL Tier `1–4`** content classifications within independent Partner Spokes (handled by the Spoke's Oversight/Wayfinder team; see [Moderation Appeals SOP](./Docs/moderation_appeals_and_remediation_sop.md)).
- Deliberate local self-bypass via the offline 5-click **Nuclear Override** toggle.
- Automated volumetric DDoS testing against live Supabase, Vercel, or third-party static mod CDNs.
- Bugs inside third-party game executables or third-party external mods themselves.

## 4. Safe Harbor for Good-Faith Researchers

Sanctuary Foundry authorizes good-faith security research strictly against your own self-hosted Supabase instances or local test workspaces without accessing, modifying, or exfiltrating another Citizen's or Partner Spoke's private data. We will not initiate legal action or pursue **Nuclear Override** sanctions against researchers who follow coordinated private disclosure in good faith under this policy.
