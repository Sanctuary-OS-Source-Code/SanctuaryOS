# Zero-Custody Trade-Offs & Known Boundaries

**Effective Date:** December 25, 2026 | **Document ID:** `SOP-SEC-08 (V1.1)` | **Source:** Post-Dev.21 & Dev.23 Hardening Audits

---

## Purpose

Sanctuary OS refuses to hold master keys, user email, or central admin backdoors. That refusal is the product — but it has a cost. This page lists every boundary the Post-Dev.21 audit classified as **intentional**, explains *why* it exists, and records what we did to make it visible instead of surprising. Anything the audit classified as a **fixable seam** was patched in the Post-Dev.21 hardening pass and is listed at the bottom for traceability.

> **Rule of thumb:** if closing a boundary would require Keepers Core to hold a secret, a backdoor, or user PII, it stays open and gets documented instead.

---

## 1. Cryptographic Recovery Cliffs

### 1.1 Three-Factor Total Account Lockout
- **What happens:** If a Citizen loses their password, **every** enrolled FIDO2 passkey, **and** their 256-bit Sovereign Recovery Key (`SOVK-…`), the account is permanently unrecoverable.
- **Why:** `profiles.email` is permanently omitted and `auth.webauthn_credentials` stores only public keys and signature counters. There is no email bailout and no admin reset path — adding either would create the exact backdoor the platform exists to avoid.
- **Mitigation shipped:** The post-signup **Emergency Recovery Kit** card now always shows a *No backdoor, by design* disclosure (`auth_zero_custody_lockout_warn`) telling Citizens to keep at least two of the three factors safe.

### 1.2 Dormant Citizen After "Cut the Cord" & Key Rotation Continuity
- **What happens:** Pairwise `UUIDv8` migration and `SRK1` relink commitments (`sanctuary_internal.spoke_relink_commitments`) are created lazily, only when a Citizen signs in and syncs with a Spoke. If a Partner Spoke executes **Cut the Cord** before a dormant Citizen ever synced, the severed Spoke holds no commitment for them and the client refuses to fall back to the raw Hub UUID.
- **Why:** Falling back to the raw Hub UUID would re-open cross-Spoke correlation for every Citizen to rescue a few dormant ones.
- **Mitigation & Rotation Continuity shipped:**
  - Onboarding advises Citizens to sign in to each Spoke they care about at least once (`auth_dormant_spoke_relink_warn`), and `secure_sync_spoke_profile` now registers the `SRK1` commitment hash on the very first visit without waiting for a second workspace switch.
  - **Client Secret Rotation Ring (`zkkr1$` v2) & Encrypted `.sanctuary.vault.json` Capsules:** Rotating or replacing a Citizen's `staging_vault_secret_v2` preserves up to 8 outgoing 256-bit secrets in a local + client-wrapped cloud keyring history ring. Live Spokes automatically re-sync their commitment fingerprint on visit, while already-severed Spokes automatically match their recorded 16-hex commitment fingerprint. Offline exports now seal all Spoke `SRK1` tokens (including `fallbackTokens`) and post-signup Emergency Recovery Kits inside AES-256-GCM (`600,000`-iteration PBKDF2-HMAC-SHA-256) `.sanctuary.vault.json` capsules—never plaintext `.txt` files—with 45-second clipboard auto-scrubbing so infostealers (such as BLINDINGCAN / ChromElevator) cannot scrape `~/Downloads/*.txt` or residual clipboard buffers.
  - **Hub Master-Key Isolation (`SPOKE_IDENTITY_ROOT_KEY`):** Pairwise Spoke UUIDs can be pinned to `SPOKE_IDENTITY_ROOT_KEY` independently of `SPOKE_VAULT_MASTER_KEY` envelope rotations, and `ensurePairwiseSpokeProfileMigrated` also checks `SPOKE_IDENTITY_PREVIOUS_KEYS` / `SPOKE_VAULT_PREVIOUS_KEYS` to seamlessly migrate active profiles if the identity key itself is ever rotated.

---

## 2. Deterministic Automation Limits (Fail-Closed by Design)

| Boundary | Behavior | Why we keep it |
| --- | --- | --- |
| `Local`-only mod radar blind spots | Two local binaries that clash on internal records without overlapping on paths or SHA-256 pass Conflict Radar silently. | Zero-false-positive determinism. Unindexed clashes route to **Groundhog Sandbox** and **Crash Autopsy** instead of heuristic guessing. |
| No binary diffing in Live-Wire Diff | Only text configuration writes are tracked. | Compiled binary internals are format-specific; guessing would violate the schema-driven, engine-agnostic contract. |
| Missing mirrors / hashes | Direct CDN transfers halt instead of bypassing integrity checks. | Cryptographic integrity beats availability. |
| Positional FOMOD drift | Major installer menu refactors break Quartermaster positional replay. | Replaying stale choices into a restructured installer is worse than asking again. |
| HTML auth gates in SideBrowser | Logins, paywalls, and CAPTCHAs on creator pages stall the queue. | Sanctuary never bypasses creator authentication or anti-bot challenges. |
| Pre-equipped rivals + broken-up suites | Can flip deterministic winners into manual pre-flight alerts. | Human review beats a silent wrong winner. |
| Publisher-locked online-only games & DRM | Sanctuary OS cannot revive games whose core logic or auth is locked behind dead proprietary publisher servers (`17 U.S.C. § 1201`). | We keep our own OS always alive offline, preserve local states/rollbacks (Time Capsule), and keep communities alive via External Spokes & Static Edge — only legislative mandates (like Stop Killing Games) or official offline/server-binary releases can unlock the game binary itself. |
| Open social feeds & Citizen DMs | Permanently omitted; Comm-Link is strictly a one-way Verified Mason release channel. | Modern age-verification laws force a binary between government IDs or omitting open public posting. We choose Zero-ID and stay the operational & creation layer while Discord/forums remain the public square. |

---

## 3. Operational Friction (Human-in-the-Loop)

- **DEFCON 1 dismissal gap — mitigated:** DEFCON still never re-prompts after a dismissal or in Lone Wolf mode (alert fatigue matters), but it now records a silent per-workspace gap marker. The **Time Capsule** view shows a standing **No Pre-Patch Snapshot** quick link with a one-click Engine Core index until a snapshot for that build exists.
- **Split Scout votes:** With zero binary hosting, a Tier 3 Architect must download the archive from its public creator source and run **Verify Hash** to break ties. Intentional — Keepers Core never hosts binaries.
- **Mass Update locked to Tier 4 Oversight:** Contains blast radius but can bottleneck patch day on Spokes with small Oversight teams. Wayfinders should staff Oversight before major game patches.
- **Bytecode Hound v4:** False-positive rates on novel binaries remain under production monitoring.

---

## 4. Live Gateway Trust & Legal Exposure Windows

### 4.1 Live `game-gateway` Compromise
Split-Custody Double-Envelope encryption protects static dumps and offline secrets, but `game-gateway` is a **live trust boundary**. An attacker with live execution *and* `SPOKE_VAULT_MASTER_KEY` can correlate Hub tokens to pairwise Spoke UUIDs for as long as the tap persists. Rotating `spk_gw_*` tokens (60-second grace) and rolling the master key limit future blast radius; nothing can retroactively erase live correlation.

### 4.2 Non-Zero Subpoena Windows
| Surface | Window |
| --- | --- |
| `auth.sessions` IP / user agent | Up to 15 minutes before the scrubber runs |
| Active / closed `keeper_tickets` & email dispatches | Until the 90-day retention sweep |
| `dmca_compliance_notices` / TAKE IT DOWN records | Offline-unsealable for the statutory retention period |
| `hardware_bans` hashes | Permanent |
| `report_act_preservations` capsules | 365 days (`18 U.S.C. § 2258A(h)`) |
| Stripe / Ko-fi billing records tied to `bdv1_*` | Retained by the external processor, outside Sanctuary's database |

### 4.3 Statutory Non-Anonymity & Non-Appealability
- A DMCA `§ 512(g)(3)` counter-notice forwards the filer's full legal identity to the claimant — required by statute.
- Tier 6 TAKE IT DOWN removals have no counter-notice path (only a narrow 5-business-day hash-collision / misidentified-URL technical check).
- Tier 7 REPORT Act escalations enforce zero tip-off and zero appeal drawers.

### 4.4 Single Offline Ed25519 Spoke Release Signing Key
- **What happens:** One-click Spoke database updates (`apply_signed_spoke_schema_release()`) verify releases against a **single** offline Ed25519 public key pinned inside the Spoke database (`pgsodium.crypto_sign_verify_detached`, plus defense-in-depth WebCrypto verification in `game-gateway`). There is currently no 2-of-3 multi-maintainer quorum and no post-quantum ML-DSA-87 verification inside Postgres yet.
- **Why:** `pgsodium` on managed Postgres currently supports Ed25519 (`crypto_sign_verify_detached`) rather than FIPS 204 ML-DSA-87, and early-stage Keepers Core operations are maintained by a single founder signing offline.
- **Mitigation & Upgrade Path:** The private key lives exclusively offline (gitignored `.secrets/`, never on Keepers Core servers, CI, or Supabase secrets), `apply_signed_spoke_schema_release()` enforces advisory-lock serialization, 1.5 MiB payload caps, strict 64-byte signature checks, and sequential version ordering (`v_current + 1`). When multi-maintainer quorum or Postgres PQC support is ready, a future signed migration upgrades the pinned verifier cleanly.

---

## 5. Federation Trade-Offs

- **Wayfinder drift refusal:** Keepers Core cannot silently patch an uncooperative Spoke's database (`repair_spoke_database_health()` is Wayfinder-governed). It can only escalate openly: `Warning → Strike → Cut the Cord`.
- **Abandoned Spoke Protocol:** Requires 60 consecutive days of zero Wayfinder/Oversight governance activity **plus** an active legal, child-safety, malware, or continuity trigger.
- **Single Hub gravity — degraded local & Direct-Spoke continuity:** Keepers Core Auth and `game-gateway` run on one central Hub project, so new global SSO logins, cross-Spoke federated mutations, and FIDO2 Elevated Hub step-ups pause if Keepers Core goes dark (fail-closed on privileged writes so security is never weakened). However, the client bounds Hub boot checks to `3.5s` and fails gracefully into **Local & Direct-Spoke Continuity Mode**: Local `{Vault}`, `{Blueprints}`, Symlink Deployer, Conflict Radar, Workbench, Time Capsule, Static Edge `.sanctuary.manifest.json` polling, offline `SRK1` Relink Token derivation, cached Partner Spoke Tier-0 `{Nexus}` / Comm-Link direct reads, and Standalone / External Spokes all continue operating without interruption.

---

## 6. Fixed in the Post-Dev.21 Hardening Pass (Traceability)

| Audit Finding | Resolution |
| --- | --- |
| §2.1 Hub watchdog in-memory 15-minute throttle | Atomic DB-persisted sweep slot (`claim_hub_watchdog_sweep_slot`) + `pg_cron` dispatcher (Hub Migration `0010`). |
| §2.1 40 / 25-row batch caps | Hub drains TAKE IT DOWN notices in 40-row pages (up to 1,000 per sweep, oldest-first, purged rows excluded at query level); Spoke loops raised to 500 rows oldest-first (Spoke Migration `0017`). |
| §2.2 Unmigrated Spoke drops `dedup_blind_tag` | Scout writes now fail closed with `SCOUT_DEDUP_UNMIGRATED`; Readiness Validator flags *Unmigrated Spoke — Scout Deduplication Disabled*. |
| §2.3 Changelog 4-tab vs. live 3-tab Mods Hub | Verified: `changelog.md` already documents the live 3-tab Mods Hub (`Overview / Mods / Registry`) + 3-tab Reports Hub (`Overview / Bug Reports / Issues`) split; no drift remains. |
| §2.3 Out-of-band manifest drift | Workshop Static Edge cards show a **Metadata Drift** chip by reconciling the last polled manifest against the Nexus row (re-checked every 10 minutes). |
| §3.1 VFS mask bypasses Yeet Cascade | Per-file winner masking now runs the Yeet Cascade engine first and shows a *Hiding a Coupled File* warning when Twins / dependents are affected. |
| §3.4 DEFCON dismissal gap | Persistent **No Pre-Patch Snapshot** indicator in Time Capsule. |
