# Spoke Schema Migration Runbook & Fork / Trademark Policy

**Effective Date:** December 21, 2026 | **Document ID:** `SOP-GOV-04 (V1.4)`

---

## 1. Incremental Hub & Spoke SQL Migrations

Sanctuary OS tracks database schema compatibility automatically using `public.schema_migrations`, `public.get_spoke_schema_version()` (`v16` readiness baseline / `v18` latest across `64` Spoke tables), `schema_os.sql` (`v13` across `33` Hub tables), and incremental SQL scripts inside [`migrations/spoke/`](../migrations/spoke) (`0001`–`0018`) and [`migrations/hub/`](../migrations/hub) (`0001`–`0013`):

### 1A. Community Spoke Migrations (`schema.sql` `v1`–`v18`)

| Version | Migration Filename | Summary |
| --- | --- | --- |
| `1` | `0001_spoke_baseline` (`schema.sql`) | Baseline Spoke (`schema.sql`) & Hub (`schema_os.sql`) tracking marker. |
| `2` | `0001_spoke_batched_push_sharded_counters_and_storage.sql` | Million-citizen scale primitives (`counter_shards`, statement-level `pwa-web-push` queue batching, advisory-locked staging GC, Spoke-owned wallpaper Storage buckets). |
| `3` | `0002_compliance_tiers_0_to_6_remapping.sql` | Initial compliance tier remapping (`0` Clean, `1` Legal/DMCA Hold, `2–5` Restricted, `6` Malware) and `purge_flagged_hash_from_blueprints`. |
| `4` | `0003_spoke_role_scopes_and_ticket_specialists.sql` | Granular `profiles.role_scopes`, multi-staff `sanctuary_tickets.specialist_ids`, RLS-isolated `sanctuary_ticket_internal_notes`, and `relink_spoke_profile_uuid`. |
| `5` | `0004_spoke_schema_channels_and_test_roles.sql` | Cloud `Live (Stable)` vs. role-gated `Test (Beta)` `sanctuary_schemas.schema_slot` channels (`test_min_role`). |
| `6` | `0005_compliance_tiers_0_to_7_and_report_act.sql` | Introduces Federal REPORT Act (`18 U.S.C. § 2258A`) lockdown tier and `get_quarantine_lockdown_hashes()` hash-only quarantine feed. |
| `7` | `0006_compliance_tiers_0_to_8_take_it_down_split.sql` | Canonical **9-Tier Compliance Matrix (`0–8`)** splitting `Tier 1` DMCA (`17 U.S.C. § 512`) and `Tier 2` Federal TAKE IT DOWN Act (`47 U.S.C. § 223a` 48h NCII/Deepfake removal), shifting FCL to `Tiers 3–6`, REPORT Act to `Tier 7`, and Malware to `Tier 8` (`NOT IN (1, 2, 3, 4, 5, 6, 7)`). |
| `8` | `0007_zero_tattle_scout_queue_privacy.sql` | Permanently drops `scout_suggestions.submitter_id` in favor of Keepers-Core-keyed per-hash blind HMAC deduplication (`dedup_blind_tag`), updates `relink_spoke_profile_uuid`, and adds DB-level `scrub_anonymous_report_identity` triggers. |
| `9` | `0008_compliance_tiers_1_to_6_fcl_statutory_reorder.sql` | Reorders Compliance Tiers `1–6` so FCL occupies `Tiers 1–4` (`Explicit`, `Illicit`, `Extreme Violence`, `Taboo`), DMCA Safe Harbor (`17 U.S.C. § 512`) occupies `Tier 5`, and Federal TAKE IT DOWN Act (`47 U.S.C. § 223a`) occupies `Tier 6` (`Tiers 0, 7, 8` unchanged). |
| `10` | `0009_verified_mason_applications.sql` | Zero-PII Verified Mason application & cryptographic creator ownership pipeline (`public.mason_applications`). |
| `11` | `0010_spoke_staff_applications_and_recruiting.sql` | Zero-PII Spoke Staff (`Architect` & `Oversight`) applications (`public.spoke_staff_applications`), standing snapshots, and Wayfinder recruiting flags. |
| `12` | `0011_spoke_database_health_and_self_repair.sql` | Adds `public.inspect_spoke_database_health()` and Wayfinder-governed 1-click `public.repair_spoke_database_health()`. |
| `13` | `0012_zero_pii_and_statutory_hardening.sql` | Drops `public.profiles.email` & `last_donation_at`, de-links `pwa_push_subscriptions` & `mason_post_views`, adds Blind Donation Vouchers (`bdv1_*`), and locks `get_quarantine_lockdown_hashes()` strictly to **Tier `8` Confirmed Malware ONLY**. |
| `14` | `0013_cryptographic_mod_lineage_and_signing_keys.sql` | FIDO2-attested Ed25519 rig signing keys (`public.mason_signing_keys`) and immutable genesis mod lineage (`mods.lineage_root_pubkey`). |
| `15` | `0014_spoke_application_readiness_validator.sql` | Live 64-table / 223-policy public-key RLS application validator (`public.validate_spoke_application_readiness()`). |
| `16` | `0015_homestead_telemetry_dedup_and_retention.sql` & `0016_zero_pii_uuid_blinding_audit_and_watchdog.sql` | Homestead `{Lab}` crash `signature_hash` deduplication & non-destructive raw-log slimming (`slim_homestead_raw_telemetry_bloat`), Pairwise Per-Spoke Blinded `UUIDv8` atomic 19-table migration (`migrate_spoke_profile_to_blinded_uuid`), column-level grant lockdown (`profiles`, `mason_post_likes`, `dispatch_poll_votes`), `hardware_bans` `SELECT` revocation (`check_hardware_ban`), anti-griefing Tier-0 `flag_mod_for_compliance`, UTC-day donation nonce bucketing, and 15-minute `execute_spoke_statutory_and_retention_watchdog()`. |
| `17` | `0017_statutory_watchdog_flood_drain.sql` | **Additive hotfix (baseline readiness stays `v16`).** Post-Dev.21 Audit §2.1: raises the Spoke-local TAKE IT DOWN Hour-36 hold loops from `25` → `500` rows per pass and drains oldest-first (`ORDER BY created_at ASC`) so a coordinated flood is safeguarded in a single 15-minute sweep. |
| `18` | `0018_red_team_hardening.sql` | **Additive (baseline stays `v16`).** Red-Team CRIT-02 / MED-01 / MED-03: restricts `hardware_bans` INSERT to the Hub gateway + Spoke staff, adds the atomic `submit_self_hardware_ban()` RPC, adds post-quantum algorithm tags (`mason_signing_keys.key_algorithm`, `mods.lineage_root_algorithm`), records `auth.sessions` scrubber status (`get_spoke_zero_pii_scrubber_status()`), refreshes the health inspector/self-repair RPCs, and installs `public.apply_signed_spoke_schema_release()` (`pgsodium` Ed25519-verified one-click updates). |

> **Scout Queue gate (Post-Dev.21 Audit §2.2):** Keepers Core now **refuses** non-staff Scout Queue submissions on any Spoke missing `scout_suggestions.dedup_blind_tag` (added in `0007`) rather than silently dropping blind vote-stuffing protection. The Readiness Validator surfaces this as *Unmigrated Spoke — Scout Deduplication Disabled*; run **Database Self-Repair** or apply the pending migrations to re-enable submissions.

### 1B. Core OS Hub Migrations (`schema_os.sql` `v1`–`v13`)

| Version | Migration Name / Script | Summary |
| --- | --- | --- |
| `1` | `0001_hub_baseline` (`schema_os.sql`) | Core Hub SSO, `user_passkeys`, `sanctuary_games`, Split-Custody `sanctuary_internal.spoke_credentials`, and `keeper_heuristic_signatures`. |
| `2` | `0001_hub_schema_versioning_and_staging_scale.sql` (`0002` registry) | Hub `schema_migrations`, `spoke_onboarding_staff`, and multi-rig staging scale indices. |
| `3` | `0003_hub_schema_channels_and_test_roles.sql` | Hub `sanctuary_schemas.schema_slot` (`live` / `test` / `draft`) and `test_min_role` gates. |
| `4` | `0004_spoke_compliance_infractions.sql` | Partner Spoke SLA warning/strike ledger (`public.spoke_compliance_infractions`). |
| `5` | `0005_keeper_broadcast_forwardable_template.sql` | Attachable Citizen-ready `forwardable_template` copy on `keeper_system_broadcasts`. |
| `6` | `0006_report_act_preservations_and_statutory_tiers.sql` | 1-year encrypted `18 U.S.C. § 2258A` preservation vault (`public.report_act_preservations` + `trg_enforce_report_act_retention`). |
| `7` | `0007_take_it_down_36h_auto_purge_infraction.sql` | Hour-36 Federal TAKE IT DOWN (`47 U.S.C. § 223a`) duplicate-hash auto-purge watchdog & infraction tracking. |
| `8` | `0008_zero_pii_and_statutory_hardening` (`schema_os.sql`) | Drops `profiles.email`, adds `user_encrypted_keyrings`, de-links Web Push, scrubs `auth.sessions` IP/UA, and installs `internal_execute_zero_pii_retention_sweep()`. |
| `9` | `0009_blind_voucher_redemption_and_donation_unlinkability.sql` | Burn-on-redeem quantized `$5` Blind Donation Vouchers (`bdv1_*`, `DELETE ... RETURNING`, UTC-day bucketing, zero `tx_hash` / zero odd-cent remainders), `hardware_bans` `SELECT` revocation (`check_hardware_ban`), 90-day closed `keeper_tickets` contact scrubbing, and post-`live` `spoke_onboarding_staff` purge. |
| `10` | `0010_persistent_statutory_watchdog_cadence.sql` | Post-Dev.21 Audit §2.1: replaces the per-isolate in-memory 15-minute watchdog throttle with an atomic DB-persisted sweep slot (`public.claim_hub_watchdog_sweep_slot`), adds a `pg_cron` + `pg_net` dispatcher (`sanctuary_internal.dispatch_hub_statutory_watchdog`) authenticated by a least-privilege `HUB_WATCHDOG_CRON_SECRET`, and indexes the TAKE IT DOWN Hour-36 drain loop. **One-time setup:** set the `HUB_WATCHDOG_CRON_SECRET` Edge secret (≥ 32 chars), then `SELECT sanctuary_internal.write_runtime_secret('hub_watchdog_gateway_url', '<game-gateway URL>');` and `SELECT sanctuary_internal.write_runtime_secret('hub_watchdog_cron_secret', '<same secret>');`. |
| `11` | `0011_red_team_hardening.sql` | Red-Team CRIT-02 / HIGH-03 / MED-03 / MED-04: keeper-only `hardware_bans` INSERT + atomic `submit_self_hardware_ban()` RPC, `BEFORE INSERT OR UPDATE` `keeper_tickets` column guard, recorded `auth.sessions` scrubber status + `get_zero_pii_scrubber_status()`, and HKDF-SHA-384 `enc:v2:` Split-Custody envelopes accepted by `internal_upsert_spoke_credential()`. **Apply before deploying the matching `game-gateway`** (new credential rotations emit `enc:v2:`). |
| `12` | `0012_spoke_schema_update_lifecycle.sql` | Adds the `schema_update_overdue` infraction type, a partial unique index preventing duplicate open schema escalations, and `sanctuary_games.spoke_schema_checked_at` for the daily read-only Spoke schema probe. |
| `13` | `0013_spoke_schema_releases_registry.sql` | Creates `public.spoke_schema_releases` (public read, Keeper-only write RLS) so **Keepers Core → Partner Spokes → Spoke Logic** controls published Spoke SQL release notes, priority tiers (`normal` / `high` / `critical`), publication dates, Warning/Strike day windows, and `skip_warning_step` fast-tracking dynamically. |

### Spoke Schema Update Lifecycle (Self-Service & One-Click Signed Releases)
- A Spoke behind the newest published release is **healthy with an update available** — Wayfinder Operations displays an Update Available tile, card, and `<SpokeSchemaUpdateSidePanel>`. Keepers Core never applies SQL to a Partner Spoke without explicit Wayfinder authorization.
- **One-Click Signed Apply (`v18+`):** Once a Spoke has run its one-time `v18` SQL Editor setup, `public.apply_signed_spoke_schema_release()` lets Wayfinders apply future releases in one click (`Update Now`). The Spoke database itself verifies sequential version order and Keepers Core's offline Ed25519 signature (`migrations/spoke/release-signatures.json`, signed via `npm run spoke:sign-releases`) using `pgsodium` before executing a single statement.
- **Priority Tiers & Grace Windows (Managed in Keepers Core → Partner Spokes → Spoke Logic):**
  - **Normal (`normal`):** Blue → Amber (within 5 days of Warning / Warning active) → Red (Strike). Default: Warning after 21 days, Strike after 45 days.
  - **High Priority (`high`):** Starts Amber with tighter grace windows (default: Warning after 7–14 days, Strike after 14–30 days).
  - **Critical Security (`critical` / `skip_warning_step`):** Starts Red immediately and escalates directly to a Compliance Strike if unapplied past its tight window (e.g., 7 days).
  - The Hub watchdog probes `get_spoke_schema_version()` daily and auto-resolves open schema escalations the moment the update is detected.

> **Master-key rotation & Pairwise identities:** Pairwise `UUIDv8` Spoke identities are derived deterministically from `SPOKE_IDENTITY_ROOT_KEY` when set, otherwise `SPOKE_VAULT_MASTER_KEY`. **Before rotating `SPOKE_VAULT_MASTER_KEY`, set `SPOKE_IDENTITY_ROOT_KEY` (on `game-gateway` and `pwa-web-push`) to the CURRENT master value** so every returning Citizen keeps the same per-Spoke UUID; then move the old master into `SPOKE_VAULT_PREVIOUS_KEYS` for envelope decryption.

### Zero-Downtime Upgrade Checklist for Wayfinders & Standalone Forks
1. **Snapshot First:** Create a manual Supabase database backup / point-in-time checkpoint in your Supabase Dashboard before running migrations.
2. **Inspect Current Version:** Run `SELECT public.get_spoke_schema_version();` (or inspect `public.schema_migrations`) in your Supabase SQL Editor.
3. **Apply Pending Scripts in Order:** Execute each higher-numbered script in `migrations/spoke/` sequentially inside a transaction (every official migration script is written idempotently). Never skip numbered versions.
4. **Verify Edge / App Compatibility:** Deploy matching `game-gateway` updates (for Hub & Spoke forks) or build against your matching `main` release tag (for Standalone Forks), then run **Test Handshake & Verify Schema** inside Wayfinder / Keepers Hub.

### Master Schema (`sanctuary_schemas`) Compatibility Contract
- `sanctuary_schemas` JSON configurations resolve additively with safe null/empty fallbacks (`schema.rs`).
- Adding optional fields (e.g., `runtime_output_capture`, `ini_mutations`, `profile_isolated_dirs`, `post_deploy_hooks`) does not break older Spokes; removing or renaming active fields requires a coordinated release note and automatic fallback normalization in `getSafeSchema()`.

---

## 2. Open-Source License Freedom vs. Sanctuary OS Trademark Policy

**Sanctuary OS** source code is irrevocably free software under the **GNU General Public License v3.0 ([LICENSE](../LICENSE))**. You have complete legal freedom to clone, audit, modify, recompile, self-host, and redistribute derived software under GPLv3—using our zero-conflict [`sanctuary.fork.json`](../Sanctuary%20OS%20Forking%20&%20Architecture%20Guide.md) workflow.

However, **GNU GPLv3 grants rights to code, not trademarks, service marks, or official release identities**:

### Mandatory Rules for Third-Party & Community Forks
1. **Distinct Branding (`branding` & Icons):** Standalone or third-party Hub forks distributed to end users MUST configure their own distinct application title (`branding.appName`), support email, logo (`icon.png`), and WebAuthn Relying Party domain (`webauthnRpId`)—never using the **Sanctuary OS**, **Sanctuary Foundry**, or **Keepers Core** names/logos in a manner that suggests official Sanctuary Foundry endorsement or misleads Citizens about who operates the servers.
2. **Updater Endpoint Isolation (`updater`):** Forks MUST set `updater.releaseRepo` (`VITE_GITHUB_RELEASE_REPO`) and `updater.pubkey` (`TAURI_UPDATER_PUBKEY`) to their **own** release repository and signing key, OR leave updater endpoints unconfigured. Pointing a modified fork's silent updater at official `Sanctuary-OS-Source-Code` feeds—or spoofing official release metadata—is strictly prohibited.
3. **Permitted Attribution ("Powered by Sanctuary OS" / "Forked from Sanctuary OS"):** Truthful nominative attribution (e.g., *"Skyrim Mod Hub — Powered by Sanctuary OS (GPLv3)"*) with a link back to the upstream source repository is welcomed and encouraged!
4. **Source Availability Compliance:** Anyone distributing compiled installers (`.msi`, `.exe`, `.dmg`, `.AppImage`, `.deb`) of a modified fork MUST provide corresponding complete machine-readable source code under **GNU GPLv3 § 6**.
