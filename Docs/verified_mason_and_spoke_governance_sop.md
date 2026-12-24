# Verified Mason Onboarding (`18+` Zero-ID) & Spoke Succession SOP

**Effective Date:** December 20, 2026 | **Document ID:** `SOP-GOV-03 (V1.4)`

---

## 1. Zero-ID `18+` Verified Mason Onboarding (`Tier 2`)

Sanctuary OS grants **Open Mason Workshop** creator tools (Mod Creation Studio, Community Creation Kits, Virtual Archive Cloner, Spreadsheet/Texture/3D Studios, Theme Forge, Edge Direct Push) to every Citizen out of the box. Upgrading to **Tier `2` — Verified Mason** (`public.mason_applications`) unlocks verified public showcase pages, direct Nexus submission fast-lanes (including Creation Kits and Config Templates), **Verified-Mason-Only Automated Direct CDN Downloads** (`canUseAutomatedDirectDownload` with SHA-256 verification and `mirrors[]` multi-host failover; unverified/unlinked `{Nexus}` entries route strictly to creator landing pages), the **3-Tab `{Mods}` Hub** (`Overview` | `{Mods}` | `Registry` with Pending-Only `Sandbox`, `{Nexus}`, and `Static Edge` lanes + Metadata-Only Static Edge sync), the dedicated **3-Tab `Reports` Hub** (`Overview` | `Bug Reports` | `Issues` with 1-click Groundhog `{Blueprint}` repro cloning), FIDO2-attested Ed25519 Mod Lineage keys (`public.mason_signing_keys`), Comm-Link broadcasts, and `0%`-cut Supporter Bridges **without invasive identity harvesting**.

### Privacy-First Eligibility & Vetting Steps
1. **Zero Government ID Collection:** Sanctuary OS **never collects, stores, or transmits passports, driver's licenses, selfies, or KYC documents**.
2. **Cryptographic `18+` Attestation:** During Verified Mason application, the applicant executes an explicit signed declaration confirming they are at least **18 years of age** (or age of majority in their jurisdiction) and legally competent to publish mods and link independent third-party supporter accounts under [Terms of Service](../Terms%20of%20Service.md).
3. **Mandatory Hardware-Backed Security (`Zero-Knowledge Seal`):** Applicant binds at least one **WebAuthn FIDO2 Passkey** (Windows Hello, Apple Touch ID, or YubiKey) or **TOTP authenticator** inside the Security Vault drawer before elevated tokens activate.
4. **Cryptographic Ownership Proof (`public.mason_applications`):** Applicant completes one of three Zero-PII ownership proof channels (`snc_vfy_...` deterministic challenge via Static Edge Manifest / GitHub / Domain HTTPS probe, Public Creator Bio challenge, or SHA-256 Sandbox Artifact DNA binding for brand-new handles), reviewed in 1 click by Spoke **Oversight** / **Wayfinder** officers (`MasonApplicationReviewSidePanel`), with zero unresolved Tier `5` DMCA strikes, Tier `6` TAKE IT DOWN violations, Tier `7` REPORT Act violations, or Tier `8` Malware incidents. Spoke staff clearances (`Architect` & `Oversight`) use the parallel Zero-PII `public.spoke_staff_applications` pipeline with domain-scoped `role_scopes`.

### `0%`-Cut Creator Economics & Signing Best Practices
- **Non-Custodial Supporter Links:** Masons connect external Patreon, Ko-fi, GitHub Sponsors, or Stripe/BuyMeACoffee links with **0% Sanctuary cut** (zero payment routing through Keepers Core).
- **FIDO2-Attested Ed25519 Mod Lineage (`mason_signing_keys`):** Verified Masons enroll FIDO2-attested Ed25519 rig signing keys (`SANCTUARY-KEY-ATTEST-V1`) inside the 5-Stage Guided Release Studio, sealing immutable `mods.lineage_root_pubkey` & `.sanctuary.provenance.json` release chains across `.sanctuary.manifest.json` and `.sanctuary.catalog.json` feeds.

---

## 2. 5-Stage Bilateral Partner Spoke Readiness Checklist

Before Keepers Core promotes a new community **Partner Spoke** (`sanctuary_games`) to the live directory:
1. **Stage 1 — Live Database & RLS Validation (`schema.sql` `v18`):** Community runs `schema.sql` (`64` tables: `61` `public` + `3` `sanctuary_internal`, migrations `0001`–`0016`) and passes `public.validate_spoke_application_readiness()`—probed live by `game-gateway` strictly via the applying Spoke's public `Publishable / Anon Key` across all 64 tables, Zero-PII column-level grant boundaries (`profiles`, `mason_post_likes`, `dispatch_poll_votes`), `hardware_bans` direct `SELECT` revocation (`check_hardware_ban`), and `223` non-permissive RLS policies.
2. **Stage 2 — External `{Citizen}` Test & Dossier Review:** Keepers Core mounts the applying Spoke in user-only mode (**`Connect as {Citizen} (User Mode)`**, zero elevated permissions) to verify external browsing before approving Stage 3 Direct Connect.
3. **Stage 3 & Stage 4 — Split-Custody Direct Connect & Pre-Launch Workspace Setup:** Founding **Wayfinder (`Tier 5`)** with FIDO2 passkey bound seals their one-time `spk_gw_*` token directly into the Split-Custody Vault (`PartnerDirectConnectSidePanel`), configures the active `sanctuary_schemas` definition (`live` Stable vs. `test` Beta `schema_slot`) and `public.taxonomy` categories, staffs `Tier 3–4` moderation coverage (`48h` Tier `5` DMCA & Tier `6` TAKE IT DOWN SLA acceptance), and signs off Stage 4 Pre-Launch Readiness.
4. **Stage 5 — Public Hub Launch & Sovereign Read-Only Keeper Audits:** Founding Wayfinder signs both the [Compliance Protocol](../Compliance%20Protocol.md) and [Partners Agreement](../Partners%20Agreement.md). Upon promotion to `live` `launch_stage`, Keepers Core's `internal_execute_zero_pii_retention_sweep()` automatically purges temporary `spoke_onboarding_staff` linkage rows, Wayfinders hold 1-click `repair_spoke_database_health()` control, and Keepers Core audits remain strictly read-only (`Warning -> Strike -> Cut the Cord`).

---

## 3. Wayfinder Succession & Abandoned Spoke Protocol

Because every Partner Spoke community independently owns its Supabase database and moderation tree, Keepers Core enforces a strict, predictable **Wayfinder Succession Protocol** that prevents deadlocked communities without seizing community databases:

### A. Planned Succession (Voluntary Handoff)
1. Existing **Wayfinder** promotes one or more trusted **Oversight** officers or peer creators to `wayfinder` inside the Spoke Identity Matrix (FIDO2 Passkey confirmation required).
2. Outgoing Wayfinder optionally rotates `spk_gw_*` via **Rotate Gateway Token**, confirms billing ownership of the underlying Supabase project has transferred at the host layer, and demotes their own role cleanly (completing the mandatory **Demotion & Revocation Safeguard** reason & confirmation toggle logged in `audit_logs`).

### B. Unplanned Abandonment (`60+` Days Inactivity + Unresolved Trigger)
A Partner Spoke enters **Abandoned Spoke Review** only if **ALL** of the following occur:
- All listed `wayfinder` and `oversight` accounts show **zero governance activity for `>= 60` consecutive days**; AND
- Either (i) an unresolved **Tier `5` DMCA** or **Tier `6` TAKE IT DOWN** notice breaches the `48h` SLA, (ii) an active **Tier `7` REPORT Act** or **Tier `8` Malware** incident remains unaddressed on the Spoke catalog, or (iii) at least **two** active Spoke **Architects** or `>50` active Citizens petition Keepers Core for continuity.

### Step-by-Step Resolution (Zero Data Seizure)
1. **7-Day Direct Outreach Notice:** Keepers Core sends formal written notice via registered contacts (`sanctuary_games` metadata + `audit_logs` alert banner) granting **7 calendar days** for an existing Wayfinder to respond.
2. **Community-Validated Succession:** If unreachable after 7 days and an active Spoke co-administrator exists on the Spoke team, Keepers Core coordinates with remaining active Spoke leadership (`Oversight` / `Architect`) to validate an interim `wayfinder` promotion—or instructs the community on linking their database cleanly to a new Wayfinder-controlled Supabase fork (`SANCTUARY-UPLINK://` + `sanctuary.fork.json`).
3. **Clean Federation Freeze (`Cut the Cord` Fallback):** If the underlying Supabase database itself is unreachable, deleted, or abandoned in breach of statutory Tier `5` DMCA / Tier `6` TAKE IT DOWN SLAs after notice, Keepers Core executes `is_active = false` severance (`audit_logs` + sealed credential purge). **Keepers Core never seizes, copies, or hijacks community mod tables—100% of existing Spoke data remains the community's own property.**
