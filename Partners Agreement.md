# Sanctuary OS: Community Partners Agreement & Sovereignty Covenant

> **Classification:** Legal & Operational Governance Covenant\
> \*\***Scope:** Keepers Core (Sanctuary OS Hub) & Sovereign Community Spokes (Wayfinders)

This **Partners Agreement** establishes the operational, technical, and legal relationship between the **Sanctuary OS Core Team ("Keepers Core" / "Sanctuary Foundry")** and independent **Game Community Operators ("Wayfinders")** who connect a Spoke database to the Sanctuary OS ecosystem across Windows, macOS, Linux, SteamOS, and Web/Mobile PWA.

---

## 1. Foundational Principle: 100% Spoke Data & Donation Sovereignty

Sanctuary OS is architected on a strict **Hub-and-Spoke Sovereignty Model**:

1. **Community Ownership:** The Community (represented by its Founding Wayfinder) provisions, owns, and controls its own Supabase PostgreSQL instance ("The Spoke") initialized via `schema.sql` (including `public.taxonomy` relational categories, `dlc_registry`, `known_exception_rules`, `citizen_staging_queue` for Zero-PII AES-256-GCM Multi-Rig Blueprint Queueing / Companion Radar / Alert Sync / Mason Support Sync, and `sanctuary_internal.spoke_relink_commitments` for Spin-Off profile relinking).
2. **Zero Hostage Data:** All community mod registries (`mods`, `mod_versions`), Highlander Exclusive Slots (`flavor_groups`), dependency matrices, creator profiles (`masons`), blueprints, collections, Spoke Master Schemas (`sanctuary_schemas`), Sparse Delta Spoke Lexicons (`sanctuary_lexicons`), Chameleon themes (`sanctuary_themes`), support tickets, and dispatches reside physically inside the Community's Spoke database—never locked inside a proprietary central silo.
3. **Decoupled Governance & Full Donation Isolation:** Roles granted within a Spoke (`wayfinder`, `oversight`, `architect`, `mason`, `citizen`) apply strictly to that game workspace. Partner Community donation endpoints and monthly infrastructure ledgers are governed **100% exclusively by the Spoke's Wayfinder** (`wayfinder_update_spoke_donations` + Postgres `protect_spoke_donation_fields` triggers)—Keepers Core has zero UI or database write access to Partner Spoke donation settings and takes a **0% platform cut**.

---

## 2. Streamlined Spoke Uplink & Server-Only Secret Vault Custody

1. **Turnkey Uplink Handshake (**`SANCTUARY-UPLINK://`**):**
   - To connect a Spoke to the Sanctuary OS Hub, the Wayfinder provides a secret-free Spoke Uplink Bundle (Project URL and Anon/Publishable Key) alongside a **Scoped Spoke Gateway Token** (`spk_gw_*`, minted via `SELECT public.mint_spoke_gateway_token();` inside `sanctuary_internal.spoke_gateway_tokens` after running `schema.sql`) via **Keepers Core** or **Wayfinder Operations -&gt; Spoke Control -&gt; Spoke Setup & Maintenance**.
   - During the automated handshake (`verify_and_bootstrap_spoke`), the Hub verifies `schema.sql` table readiness, initializes the Spoke's network status, and provisions the Founding Wayfinder's role. Pre-launch and staging Spokes progress through 4-stage `launch_stage` visibility (`keepers_only` -> `staff_testing` via `spoke_onboarding_staff` for `Architect+` pre-launch validation -> `live` public directory or `hidden` unlisted) with mandatory audit reasons logged on every stage transition.
2. **Split-Custody Double-Envelope Vault Protection (**`sanctuary_internal.spoke_credentials` **+ Vault KMS):**
   - Plaintext Spoke `service_role` keys are never stored in `public.sanctuary_games` or any client-exposed table. Instead, the Spoke's `spk_gw_*` token is sealed via **HKDF-SHA256 + AES-256-GCM** with bound Associated Authenticated Data (`sanctuary-spoke-aad:v1|<game_id>|<schema_id>|<supabase_url>`), keyed by the Edge-only `SPOKE_VAULT_MASTER_KEY` secret (with multi-tenant webhook parity via `spoke_webhook_secrets`), and wrapped inside Supabase Vault (`vault.secrets`) under `service_role`-only `sanctuary_internal.spoke_credentials`—so neither a SQL database dump alone nor an Edge secret leak alone exposes any Spoke credential, and credentials are **never transmitted to client devices** or exported inside `SANCTUARY-UPLINK://` bundles.
   - All privileged Spoke queries (`spoke_query` / `spoke_query_batch`) and mutations are proxied server-side through the `game-gateway` Edge Function using `x-sanctuary-spoke-token` HMAC verification (`sanctuary_internal.is_verified_hub_gateway()`) after verifying the caller's Hub JWT and Spoke clearance.
3. **Zero-Downtime Key & Token Rotation:**
   - A Wayfinder or Keeper may click **Rotate Gateway Token** (`rotate_spoke_gateway_token` / `mint_spoke_gateway_token` with a 60-second grace window) or rotate their Spoke's `anon` / `sb_publishable_*` keys at any time directly from **Wayfinder Operations -&gt; Spoke Control -&gt; Spoke Setup & Maintenance** (`update_spoke_uplink`), immediately invalidating stale tokens and cached gateway clients without dropping live connections.

---

## 3. High-Friction Bilateral "Cut the Cord" & Cryptographic `SRK1` Relink

Both the Community (Wayfinder) and the Sanctuary OS Core Team (Keepers) hold an unconditional, unilateral right to **Cut the Cord** at any time, without penalty, fee, or lock-in:

### A. Community-Initiated Severance (Wayfinder Self-Service)

- A Spoke's Wayfinder can execute **Cut the Cord** directly inside **Wayfinder Operations -&gt; Spoke Control -&gt; Spoke Sever (Cut the Cord)** via a high-friction `<SidePanel>` safeguard (`"CUT THE CORD"` phrase verification lock + 2-step 6-second armed confirmation + pre-severance `Copy Uplink Bundle` backup).
- **Immediate Technical Effect:**
  1. An append-only audit record (`Community Executed Cut the Cord (Severed Uplink)`) is written to both the Spoke's `audit_logs` and the Hub's `audit_logs`.
  2. The Spoke's entry in `public.sanctuary_games` is immediately set to `is_active = false`.
  3. All active Spoke Gateway Tokens are **immediately revoked** on the Spoke (`revoke_spoke_gateway_tokens`) and the Hub's sealed envelope credential is **permanently purged** from `sanctuary_internal.spoke_credentials` + Supabase Vault, revoking Hub administrative access instantly.
  4. The Community retains 100% of its Supabase database, tables, and community records intact, may run as an independent Standalone Fork (`sanctuary.fork.json` or `src/supabase.ts`) or be mounted directly by Citizens via **Connect External Spoke** (`sanctuary_external_spokes_v1` in Standalone Airgap Mode with origin-isolated HKDF-SHA-384 Sovereign Login and persistent `EXTERNAL • UNVERIFIED SERVER` badges), and allows returning Citizens, Masons, and Staff to safely claim their historical profiles using **Cryptographic** `SRK1` **Spoke Relink Tokens** (`SRK1.<hub_uuid>.<relink_secret>`) without username hijacking.

### B. Keeper-Initiated Severance (Core OS Protection)

- Keepers may execute the identical phrase-locked **Cut the Cord** safeguard from **Keepers Core -&gt; Partner Spokes** if a Spoke violates mandatory safety or legal covenants (such as distributing **Tier 8 Malware**, refusing to escalate or lock down **Tier 7 Federal REPORT Act** contraband, repeatedly ignoring forwarded **Tier 1 DMCA** or **Tier 2 Federal TAKE IT DOWN Act** notices past the 48-hour SLA, attempting to bypass or disable the non-overridable Verified Mason hardgates or Tier-0 minor-safety airgap, or abusing network infrastructure).

---

## 4. Non-Negotiable Safety, Spoke-Routed DMCA & Compliance Covenants

While Communities enjoy broad autonomy over their Spoke's taxonomy, Master Schema, Chameleon themes, Lexicons, and creator ecosystems, participation in the connected Sanctuary OS Network requires adherence to five non-negotiable baseline standards:

1. **Core Antivirus & Malware Heuristics (**`keeper_heuristic_signatures`**):**
   - Keepers Core maintains a global baseline of malware, remote-code-execution (RCE), and credential-stealer signatures under **Bytecode Hound v3**. Connected clients enforce both Core Heuristics and Spoke Heuristics (`heuristic_signatures`) during local Radar Sweeps and file ingestion, triggering the Full-OS Quarantine SidePanel Lockdown on **Tier 8 Malware** (and confirmed **Tier 7 Lockdown**) detections.
2. **Compliance Protocol Enforcement (Tiers 0–8):**
   - Communities must enforce the [Compliance Protocol](./Compliance%20Protocol.md) 9-tier classification matrix:
     - **Tier 0 (**`Clean / Public Safe`**)** only on public Discovery feeds, Architect Console, and Cloud Blueprints;
     - **Tier 1 (**`DMCA Copyright Hold` **— `17 U.S.C. § 512`)** immediate auto-soft-hide (`has_pending_flag = true`), 48-hour Spoke SLA, automatic Linked Mason notification + 1-click `Send to Mason` relay, and 10–14 business day in-app `§ 512(g)(3)` counter-notice eligibility;
     - **Tier 2 (**`Federal TAKE IT DOWN Act Hold` **— `47 U.S.C. § 223a` / `Pub. L. 119-12`)** immediate 48-hour NCII / non-consensual AI deepfake soft-hide + Spoke-wide duplicate SHA-256 hash sweep, sealed victim identity (non-counter-noticeable), and Keepers Core **Hour-36 Auto-Escalation & Duplicate-Hash Auto-Purge Watchdog** (`take_it_down_36h_auto_purge`);
     - **Tiers 3–6 (**`FCL Content Isolation`**:** `Explicit`**,** `Illicit`**,** `Extreme Violence`**,** `Taboo`**)** unsworn community flags clamped strictly to FCL Tiers `3–6`, reviewed via `Oversight Command -> Compliance`, scrubbed from public feeds, and paired with automatic Linked Mason Compliance Alerts & in-app Compliance Appeals;
     - **Tier 7 (**`Federal REPORT Act Lockdown`**)** immediate zero-tip-off lockdown (`18 U.S.C. § 2258A` / FOSTA-SESTA) isolated from Spoke audit logs (`CORE_ONLY_AUDIT_TABLES`) and escalated into Keepers Core's 1-year encrypted preservation vault (`public.report_act_preservations`) for NCMEC CyberTipline reporting;
     - **Tier 8 (**`Confirmed Malware`**)** blacklisted across hashes and quarantined locally.
   - `trg_purge_flagged_hash_from_blueprints` must remain active to strip confirmed non-Tier-0 (`1..8`) hashes from shared Cloud Blueprints automatically.
3. **Spoke-Routed DMCA & TAKE IT DOWN Compliance, Sealed Legal PII, Wayfinder Alert Pipeline & Infractions Ledger:**
   - Partner Spokes accept and triage statutory `17 U.S.C. § 512` DMCA (`Tier 1`) and `47 U.S.C. § 223a` TAKE IT DOWN (`Tier 2`) notices targeting records hosted in their Spoke database (**forwarded directly from Keepers Core's** `dmca_compliance_notices` **statutory log under** `SPOKE_PENDING_SLA` **with a 48-hour triage SLA**, paused under `AWAITING_AUTHORITY` where claimant authority requires verification). Claimant personal contact PII is encrypted at rest (`enc:dmca1:`) on Keepers Core behind an explicit legal-service unseal gate and stripped from Partner Spoke responses unless required by law. Executing `VALIDATE_TAKEDOWN` on DMCA claims places targets in **Tier 1** for the 10–14 business day § 512(g)(3) counter-notice period, while `VALIDATED_PERMANENT_SUPPRESSION` on TAKE IT DOWN claims enforces permanent **Tier 2** duplicate-hash suppression.
   - When a forwarded Spoke notice exceeds its 48-hour SLA (or reaches Hour 36 untouched on a `take_it_down_ncii` notice), Keepers Core pushes an immediate **Urgent Wayfinder Alert** (`keeper_push_spoke_dmca_alert`) and records a formal compliance entry in `public.spoke_compliance_infractions` (`Warning` / `Strike` / `Critical` severity, surfaced on `WayfinderCommandScreen` and `Spoke Control -> Compliance & Infractions` as interactive `Compliance Infraction` dossiers with `wayfinder_acknowledge_spoke_infraction` remediation notes and 1-click drill-down to the linked notice) prior to fallback enforcement or **Cut the Cord** review. Global Keepers Core security advisories and directives (`keeper_system_broadcasts`) route strictly to Wayfinders—with optional clean Citizen-ready `forwardable_template` copy that Wayfinders choose whether to copy, adapt, or ignore for their Spoke's Citizens. See [DMCA & Ownership Dispute SOP](./Docs/dmca_and_ownership_dispute_sop.md).
4. **Non-Overridable Verified Mason Hardgates, Platform Classification & Minor Safety:**
   - **Comm-Link as Verified Creator Dispatch Channel Only:** Spoke Comm-Link feeds (`mason_posts`) operate strictly as a **Verified Creator Changelog & Release Dispatch Channel** with no general Citizen user profiles, no peer-to-peer direct messaging (DMs), and no open Citizen social posting. **Partner Spokes cannot override, weaken, or disable the Verified Mason hardgate** enforcing Comm-Link dispatch publishing (`owns_verified_mason` + Core `game-gateway`).
   - **Nexus Asset Uploads Locked to Verified Masons (Minus Blueprints):** All cloud **Nexus Asset uploads** (`nexus_assets` — Chameleons, Sparse Delta Lexicons, Workbench Templates — alongside Collections and Cloud Mod Registry records) remain strictly hard-locked to FIDO2-authenticated **Verified Masons** and authorized Spoke Staff (`is_verified_mason_or_staff()` + Core `game-gateway`). **Partner Spokes cannot override or bypass this Verified Mason hardgate.** Only non-media JSON **Cloud Blueprints (**`SNCXXX`**)** (containing solely cryptographic DNA hashes and compatibility version strings) remain open to Citizens.
   - **No Storefront, Binary Host, or Social Repurposing & 18+ Zero-ID Vetting:** Partners shall never repurpose Sanctuary Spoke tables, RPCs, or branding to operate an unverified user social media network, binary mod-file hosting repository, or custodial storefront, and must enforce `18+` adult majority via our Zero-ID attestation protocol ([Verified Mason & Spoke Governance SOP](./Docs/verified_mason_and_spoke_governance_sop.md)) for Verified Creator and Staff clearances alongside `13+` (or jurisdictional minimum) Citizen eligibility and strict Tier-0 minor safety.
5. **Append-Only Dual Audit Integrity, Zero-Tattle Scout Privacy & Coordinated Schema Upgrades:**
   - Spoke `audit_logs` must remain append-only for Oversight and general governance (with dual Hub + Spoke audit mirroring on statutory/compliance actions, mandatory reason & confirmation safeguards on staff role demotions, and Wayfinder retention pruning permitted exclusively on historical entries older than 30 days), while `public.scout_suggestions` enforces Zero-Tattle Citizen privacy (`submitter_id` omitted in favor of Keepers-Core-keyed per-hash blind HMAC deduplication). Partner Spokes also agree to apply incremental `migrations/spoke/` SQL upgrades (`v1 -> v8+`) within the compatibility window defined in the [Spoke Schema Migration & Trademark Policy](./Docs/spoke_schema_migration_and_trademark_policy.md), and acknowledge the **Wayfinder Succession & Abandoned Spoke Protocol** to safeguard community continuity.