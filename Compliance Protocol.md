# Sanctuary OS — Global Compliance Protocol

## 1. PREAMBLE & RIGHT OF MODIFICATION

This Sanctuary Global Compliance Protocol ("Protocol") outlines the mandatory moderation, safety, DMCA routing, and content sanitization standards required by all officially recognized Sanctuary Partners and connected Spoke Databases across the Sanctuary OS multi-game federation.

**Living Document Clause:** Sanctuary Foundry ("Keepers Core") reserves the right to modify, expand, or redefine Compliance Tiers, automated heuristic enforcement mechanisms, and malware definitions at any time to respond to evolving security threats or legal regulations. Updates become effective upon publication or reasonable notice, except emergency malware and security updates (including Core OS Heuristic Signatures), which take effect immediately across all connected workspaces.

---

## 2. PLATFORM CLASSIFICATION, MINOR SAFETY & NON-OVERRIDABLE VERIFIED MASON HARDGATES

Sanctuary OS is designed and operated specifically to fall outside social media, commercial storefront, and file-hosting classifications through strict architectural hardgates that apply identically across Keepers Core and every connected Community Spoke:

### 2.1. Statutory Classification: Technical Software, Developer Tools & Creator Release Channel

- **Local-First Technical Software & Developer Tooling:** Sanctuary OS functions as an offline-capable **Symlink Airgap manager, load-order compiler, Bytecode Hound malware/heuristic scanner, conflict radar, and schema-driven Workbench/Studio IDE** for local software configuration files.
- **Not a Storefront or File Host:** Sanctuary OS hosts **zero third-party mod binaries or copyrighted game executables**, processes **zero first-party payments**, and takes a **0% cut** of external non-custodial creator donations.
- **Not an Open Social Media Network:** Sanctuary OS contains **no general Citizen public profile pages, no peer-to-peer direct messaging (DMs), no open Citizen social posting feeds, and no algorithmic engagement ranking**.

### 2.2. Comm-Link Verified Mason Hardgate (No User Profiles or Open Social Posting)

- **Verified Creator Changelog & Release Dispatch Channel:** **Comm-Link** (`mason_posts`) operates exclusively as a finite, chronological, one-way **Creator-to-Subscriber release dispatch, changelog, and patch-advisory bulletin** tied to verified developers (`Verified Masons`), with public comment threads and algorithmic/popularity feeds permanently omitted by design.
- **Non-Overridable Verified Mason Hardgate:** Top-level Comm-Link dispatch publishing is gated strictly to **Verified Masons** (`masons.is_verified = true`, authenticated with mandatory FIDO2 Passkey step-up) and authorized Spoke Staff at both the Core Gateway (`game-gateway`) and Spoke database RLS layer (`owns_verified_mason`). **Partner Spokes (**`Wayfinders`**) cannot override, relax, or disable this Verified Mason hardgate.**

### 2.3. Nexus Asset Upload Hardgate (Minus Blueprints)

- **Verified Mason Hardgate on Nexus Assets & Direct Automated Downloads:** All cloud **Nexus Asset uploads** (`nexus_assets` — **Chameleon Themes**, **Sparse Delta Lexicons**, **Workbench Configuration Templates**, and **Community Creation Kits** — alongside **Collections** and cloud Mod Registry records) are strictly locked to **Verified Masons** (`is_verified_mason_or_staff()` + Core `game-gateway` enforcement) and authorized Spoke Staff. **Partner Spokes (**`Wayfinders`**) cannot override, bypass, or disable the Verified Mason hardgate.** Furthermore, **Automated Direct CDN Binary Downloads** (`canUseAutomatedDirectDownload`) are strictly gated to **Verified Masons** (`masons.is_verified = true` with linked `profile_id`, SHA-256 verification, and `mirrors[]` multi-host failover) or locally enrolled **Ed25519-signed Static Edge Manifests**; any unverified or unlinked community `{Nexus}` entry without a Verified Mason MUST route Citizens strictly to the creator's public landing page because unlinked creators cannot grant automated direct-download consent. (Unverified Citizens retain strictly local JSON import/export in their offline Open Workshop.)
- **Narrow Cloud Blueprint Exception:** Citizen-shareable **Cloud Blueprints (**`SNCXXX`**)** are strictly non-media JSON loadouts consisting exclusively of cryptographic SHA-256 DNA hashes, slot identifiers, and game-version compatibility strings (`zero uploaded binary files, zero executable code, and zero user-uploaded images or media`) and remain automatically scrubbed of any confirmed **Tier 1–8** hash by `trg_purge_flagged_hash_from_blueprints`.

### 2.4. Minor Safety, Age Eligibility & Structural Tier-0 Airgap

- **Age Thresholds:** General Citizen accounts require users to be **13 years or older** (or the higher minimum digital-consent age required by local law); all Verified Creator (`Verified Mason`) and moderation/operator clearances (`Architect` through `Keeper`) require **18+ adult majority** (verified via our Zero-ID attestation + FIDO2 Passkey protocol in [Verified Mason & Spoke Governance SOP](./Docs/verified_mason_and_spoke_governance_sop.md)).
- **Zero-Surveillance Structural Safety:** Without collecting government photo IDs or biometric age scans, Sanctuary OS protects minor users through **(a)** the complete absence of public Citizen profiles, stranger DMs, and open Citizen social feeds, **(b)** non-overridable Verified Mason hardgates on Comm-Link dispatches and cloud Nexus Asset uploads (minus non-media hash Blueprints), and **(c)** mandatory **Compliance Tier 0 (Public Safe)** scrubbing across every public network surface.

---

## 3. COMPLIANCE TIERS 0–8: PUBLIC TIER 0, FCL CONTENT ISOLATION (TIERS 1–4), STATUTORY DMCA & TAKE IT DOWN HOLDS (TIERS 5–6), REPORT ACT LOCKDOWN (TIER 7) & MALWARE (TIER 8)

Sanctuary OS operates on the foundational principle of **"User Sovereignty vs. Network Integrity."** While Citizens maintain total authority over their local airgapped Vaults and Personal Rig transfers for lawful content, the Global Nexus, Cloud Blueprints, and public-facing endpoints must remain legally compliant and safe for general discovery.

Partners must ensure their internal moderation teams (`Architect`, `Oversight`, and `Wayfinder` clearances) actively categorize all database artifacts according to the monotonic **9-Level Compliance Matrix (**`compliance_tier` `0` **through** `8`**)**:

### Complete 9-Tier Matrix Summary

- **Tier 0 — Clean / Public Safe (**`compliance_tier = 0`**):** Public safe, general-audience verified artifacts.
- **Tier 1 — Explicit (**`compliance_tier = 1`**):** Adult / NSFW content (FCL).
- **Tier 2 — Illicit (**`compliance_tier = 2`**):** Illicit substances or restricted illegal-activity depictions (FCL).
- **Tier 3 — Extreme Violence (**`compliance_tier = 3`**):** Graphic violence or gore (FCL).
- **Tier 4 — Taboo / All Other Prohibited Content (**`compliance_tier = 4`**):** Taboo or severe non-malware restricted content (FCL).
- **Tier 5 — DMCA Copyright Hold (**`compliance_tier = 5`**):** Immediate soft-hide for sworn **DMCA (**`17 U.S.C. § 512`**)** copyright notices and verified creator ownership holds (48h Spoke SLA; claimant legal identity sealed at rest via fail-closed **`enc:asym2:`** — FIPS 203 ML-KEM-1024 + ECDH P-384 hybrid — and forwarded upon validation; 12 US federal business day `§ 512(g)(2)–(3)` counter-notice eligible).
- **Tier 6 — Federal TAKE IT DOWN Act Hold (**`compliance_tier = 6`**):** Immediate soft-hide + Spoke-wide duplicate SHA-256 hash scrub for **Federal TAKE IT DOWN Act (**`47 U.S.C. § 223a`**,** `Pub. L. 119-12`**)** 48-hour NCII / AI deepfake removals (Hour-36 auto-hash-purge watchdog; victim identity sealed and crypto-shredded 30 days post-resolution; non-counter-noticeable).
- **Tier 7 — Federal REPORT Act & Child-Safety Cloud Lockdown (**`compliance_tier = 7`**):** CSAM, child sexual exploitation, child trafficking, minor enticement (`18 U.S.C. §§ 2258A–2258C`, `Pub. L. 118-59`), and FOSTA-SESTA (`18 U.S.C. § 2421A`) violations on cloud surfaces — immediate cloud index suppression, **strict zero tip-off** (`CORE_ONLY_AUDIT_TABLES`), Keepers Core **1-Year Encrypted Forensic Preservation Vault** (`public.report_act_preservations`), and **NCMEC CyberTipline** reporting (never inspects or quarantines local Citizen drives).
- **Tier 8 — Confirmed Malware (**`compliance_tier = 8`**):** Malicious code, infostealers, RCE payloads, or unauthorized executables — the **sole** compliance tier exposed by `public.get_quarantine_lockdown_hashes()` for local Full-OS Quarantine Lockdown & Citizen-Signed Secure Shred.

### 3.1. Compliance Tier 0 (Clean / Public Safe)

- **Definition:** Safe, verified general-audience artifacts (`Stable` / `Unstable`) eligible for full public indexing across The Nexus, Comm-Link, Cloud Blueprints (`SNCXXX`), public Mason Profiles, and Community Mod Support tickets. Consistent with Section 2, cloud publishing of Nexus Assets (`workbench_template`, `creation_kit`, `lexicon`, `chameleon`), Collections, Comm-Link dispatches, and Automated Direct CDN Download consent are strictly hard-locked to **Verified Masons** and Spoke Staff (non-overridable by Partner Spokes), while local JSON export/import and non-media JSON Cloud Blueprint sharing remain open to all Citizens.
- **Strict Tier 0 & Unknown Isolation:** Only **Compliance Tier 0** artifacts appear across The Nexus, Comm-Link, Community Support, and the Tier 3 **Architect Console**. **Unknown / Unverified** hashes appear exclusively in **Scout** and **Mason** triage queues with passing 4-stage Homestead Lab verification (`_lab_cert_proof` signed by an ephemeral per-process in-memory Ed25519 key with redacted `save_checkpoint_verified` tokens). Items confirmed under **Compliance Tiers 1–7** (or placed under sworn statutory / staff pending hold with `has_pending_flag = true`) are hidden publicly (`NOT IN (1, 2, 3, 4, 5, 6, 7)`), client compliance hash-tier lookup caches live strictly in volatile RAM (never written to plaintext local storage), and `public.get_quarantine_lockdown_hashes()` exposes **strictly Compliance Tier `8` (Confirmed Malware) ONLY** so local Citizen files are never inspected, reported, or quarantined for Tiers `1–7`. Architect diagnostic submissions (`enforceArchitectSubmissionCompliance`) accept only known Tier 0 catalog hashes.
- **Anti-Griefing FCL Flag Queue (`flag_mod_for_compliance`):** Unsworn Citizen flags are clamped strictly to **FCL Compliance Tiers 1–4**. To prevent malicious "trap-door" delisting of legitimate creators, an unprivileged Citizen flag against an **already-published verified Tier-0 mod** queues a pending Zero-Tattle FCL review in `public.content_flags` (`Oversight Command -> Compliance -> FCL`) **without** flipping `mods.compliance_tier`, `mods.status`, or `mods.has_pending_flag`—keeping the verified Tier-0 mod live in The Nexus and Architect Console unless `Oversight` or `Wayfinder` confirms the classification (or a sworn statutory Tier 5/6 filing or staff hold is issued).

### 3.2. Compliance Tiers 1–4 (FCL Content Isolation: Explicit, Illicit, Extreme Violence & Taboo)

- **Definition:** Any artifact, mod, or asset containing explicit adult/NSFW themes (**Tier 1**), illicit substances/themes (**Tier 2**), graphic violence or gore (**Tier 3**), or taboo / all other prohibited non-malware content (**Tier 4**).
- **Local Sovereignty, Personal Rig Sync & Static Edge Polling:** Permitted for local use by Citizens within their isolated Vaults, Zero-PII AES-256-GCM Personal Rig transfers, and decentralized Static Edge Manifests (`.sanctuary.manifest.json` / `.sanctuary.catalog.json` / `.sanctuary.override.json`). Sanctuary OS never inspects, flags, or deletes local Citizen files for Tiers `1–4`.
- **Public Scrub & Confirmed Blueprint Auto-Purge:** Once classified in **Tiers 1–4**, records are scrubbed from The Nexus, Comm-Link, Architect Console, and Community Search Results, remaining visible solely inside **Oversight** and **Wayfinder** compliance queues (with Linked Mason Compliance Alerts and in-app Appeals). Once confirmed by `Oversight` or `Wayfinder`, the PostgreSQL trigger `trg_purge_flagged_hash_from_blueprints` automatically strips the confirmed hash from shared public Cloud Blueprints.
- **Non-Destructive Active Blueprint Support Lock & Zero-PII Keeper Tickets:** Equipping any confirmed Tier `1–6` or Unknown artifact inside the active Blueprint engages a non-destructive **Active Blueprint Support Lock** on Community Mod Support (unlockable via 1-click active-Blueprint unequip without touching Vault files on disk). **Keeper OS Bug Reports** remain unrestricted at all times and collect zero mod hashes or mod telemetry.

### 3.3. Compliance Tiers 5 & 6 (DMCA `17 U.S.C. § 512` vs. Federal TAKE IT DOWN Act `47 U.S.C. § 223a`)

- **Definition:** Sworn `17 U.S.C. § 512(c)(3)` **DMCA Takedown Notices** and verified creator ownership holds map to **Compliance Tier 5 (**`compliance_tier = 5`**)**, while sworn **Federal TAKE IT DOWN Act (**`47 U.S.C. § 223a`**,** `Pub. L. 119-12`**)** 48-hour non-consensual intimate imagery (NCII) / AI deepfake removal requests map to **Compliance Tier 6 (**`compliance_tier = 6`**)**.
- **Immediate Auto Soft-Hide, Duplicate-Hash Scrub & Hour-36 Safeguard:**
  1. **Immediate Auto Soft-Hide Across Suite/Twin Modules:** Sworn `dmca_takedown` filings immediately set `compliance_tier = 5`, while `take_it_down_ncii` filings immediately set `compliance_tier = 6` **and sweep all identical SHA-256 binary hashes across the Partner Spoke's** `mod_versions` **->** `mods`, stripping matched hashes from public Cloud Blueprints pending human staff verification.
  2. **Keepers Core Statutory Log (**`public.dmca_compliance_notices`**):** All formal statutory notices record an immutable compliance entry sealing claimant/victim PII via fail-closed offline-key **FIPS 203 ML-KEM-1024 + ECDH P-384 + HKDF-SHA-384 + AES-256-GCM hybrid encryption (`enc:asym2:`)** (with legacy `enc:asym1:` / `enc:dmca1:` envelopes retained strictly decrypt-only for historical pre-Dev.22 rows), omitted from bulk queue reads and unsealed solely via an audited single-record `UNSEAL_LEGAL_CONTACT` event.
  3. **Automatic Spoke Relay (**`SPOKE_PENDING_SLA` **— 48-Hour SLA) & Hour-36 Auto-Hash-Purge Watchdog (**`public.spoke_compliance_infractions`**):** Notices targeting a Partner Spoke route directly into **Oversight Command -> Compliance** (`Take It Down` and `DMCA` tabs) under a mandatory **48-hour SLA**. At **Hour 36**, Keepers Core's 15-minute autonomous watchdog (and the Spoke-local SQL watchdog `execute_spoke_statutory_and_retention_watchdog()` on standalone/severed Spokes) automatically executes a Spoke-wide duplicate-hash **Tier 6** purge + urgent Wayfinder alert if untouched.
  4. **DMCA 12-Business-Day Counter-Notice Clock vs. TAKE IT DOWN Victim Privacy Shield:** Validated DMCA takedowns (`VALIDATE_TAKEDOWN`) maintain **Tier 5**, forward claimant legal service details to the linked Mason, track the **12 US federal business day** (`addUsBusinessDays()`, excluding weekends and federal holidays) `§ 512(g)(2)–(3)` counter-notice & `RECORD_COURT_ACTION_FILED` window, and increment Keepers Core's **3-strike § 512(i)** `cloud_publishing_revoked` copyright ledger. Validated **TAKE IT DOWN Act** removals (`VALIDATED_PERMANENT_SUPPRESSION`) enforce permanent **Tier 6** duplicate-hash suppression, never increment copyright strikes, seal victim identity permanently (crypto-shredding victim PII **30 days** post-resolution), and are non-counter-noticeable (offering a 5-business-day technical hash-mismatch review).
  5. **Local File Sovereignty:** Local files inside Citizen Vaults are **never** remotely inspected, quarantined, or deleted by a Tier 5 or Tier 6 hold.

### 3.4. Compliance Tier 7 (Federal REPORT Act `18 U.S.C. § 2258A` & Child-Safety Cloud Lockdown)

- **Definition:** Zero-tolerance federal contraband and child-exploitation violations under the **REPORT Act (**`Pub. L. 118-59`**,** `18 U.S.C. §§ 2258A–2258C`**)** and **FOSTA-SESTA (**`18 U.S.C. § 2421A`**)** discovered on public/cloud surfaces.
- **Immediate Cloud Suppression, Zero Tip-Off & 1-Year Forensic Preservation Vault (**`public.report_act_preservations`**):**
  1. **Immediate Tier 7 Cloud Lockdown & Blueprint Purge:** Filing via Direct Contact (`report_act_csam`) or staff escalation (`ESCALATE_REPORT_ACT_TIER7`) immediately sets `compliance_tier = 7`, `status = 'blacklisted'`, strips matched SHA-256 hashes from public Cloud Blueprints, nulls `image_url` previews across all staff DTOs, and isolates audit entries strictly to `CORE_ONLY_AUDIT_TABLES` (never written to volunteer-readable Spoke `audit_logs` and **never** included in `public.get_quarantine_lockdown_hashes()`).
  2. **Strict Zero Tip-Off:** All uploader/Mason notifications, email dispatches, and detailed rejection reasons are suppressed (`tip_off_suppressed = true`, generic `'Terms of Service Violation'`) to prevent evidence spoliation or suspect flight.
  3. **1-Year Encrypted Preservation & NCMEC CyberTipline Export:** Keepers Core seals cloud-submitted metadata and commingled account context required by `18 U.S.C. § 2258A(h)` via fail-closed **`enc:asym2:`** (FIPS 203 ML-KEM-1024 + ECDH P-384 hybrid; legacy `enc:asym1:` / `enc:rep1:` decrypt-only) inside `public.report_act_preservations` with `trg_enforce_report_act_retention` enforcing a mandatory **1-year (`+365 days`)** preservation lock and 1-click **NCMEC CyberTipline ESP JSON Packet Export**.

---

## 4. MALWARE ENFORCEMENT, DUAL-TIER HEURISTICS & ZERO-TOLERANCE (TIER 8)

Sanctuary OS employs **Bytecode Hound v4**, a **Universal Multi-Format Rust Heuristic Scanner** alongside cryptographic SHA-256 DNA signature verification to protect Citizens across every supported game engine and file container (`.zip`, `.7z`, `.rar`, `.jar`, `.pak`, `.rpf`, `.dll`, `.asi`, `.exe`, `.app`, `.py`, `.pyc`, `.pyo`, `.NET` `#US` user-string heaps, recursive Base64/Zlib/Gzip streams, and polyglot archive trailers).

### 4.1. Dual-Tier Heuristic Governance

- **Core Heuristics (**`keeper_heuristic_signatures` **on Hub DB):** Maintained exclusively by Keepers Core. Enforces baseline cross-game protection against OS-level execution and exfiltration vectors (`os.system`, `subprocess.Popen`, `ctypes.windll`, `discord.com/api/webhooks`, `.NET`/PowerShell/AMSI/JVM/Lua/SVG XSS/XXE payloads, Unicode RTLO/Bidi filename spoofing, full-file overlapped chunk scanning, and PE/Mach-O/ELF/LNK masquerade payloads). Core Heuristics are compiled using thread-safe `OnceLock` regex sets in Rust, are read-only at the Spoke level, and cannot be muted or disabled by Partner Spoke rule overrides.
- **Spoke Heuristics (**`heuristic_signatures` **on Spoke DB):** Maintained by the Partner's `Oversight` and `Wayfinder` teams to target game-specific exploits or script payloads unique to their engine architecture. Both Core and Spoke signatures are merged into `.malware_signatures.json` prior to every Radar Sweep and file ingestion.

### 4.2. Compliance Tier 8 (Confirmed Malware & Full-OS Quarantine Lockdown)

- **Definition:** Any artifact containing malicious code, unauthorized executable scripts, credential stealers, webhook exfiltrators, remote-code-execution (RCE) payloads, or destructive routines (`compliance_tier = 8`).
- **Full-OS Quarantine SidePanel Lockdown (**`MalwareAlertModal` — Strictly Tier 8 Malware ONLY**):** If Sanctuary OS detects a confirmed **Tier 8 Malware** DNA hash (`public.get_quarantine_lockdown_hashes()`) or critical `Bytecode Hound v4` heuristic hit during ingestion or a Radar Sweep, the OS immediately halts game execution, isolates the asset into the airgapped `.sanctuary_quarantine/` sector, locks the OS shell, and opens the **Quarantine Lockdown SidePanel**. Back-to-back detections queue asynchronously without UI freezes.
- **Transparent Attribution & Citizen-Signed Secure Shred:** The Quarantine Lockdown SidePanel displays the exact **Triggered By** vector (`Known Malware Hash` vs. `Heuristic Hit` pattern) and **Detection Source** (`Spoke Registry • <Spoke Name>` or `Sanctuary Foundry`). Neutralization requires the **Citizen's Signature** to execute an irreversible zero-fill byte-level **Secure Shred** (zero-fill overwrite, flush, and unlink) in Rust. Upon shredding, optional opt-in Zero-PII Threat Manifests (File Name, SHA-256 DNA Hash, and Threat Signature — completely unlinked from user identity) may be routed to `public.malware_reports` for global cluster neutralization.

### 4.3. Partner Obligation for Tier 7 REPORT Act & Tier 8 Malware

Partners must never host, endorse, or intentionally allow **Tier 7 Federal REPORT Act Contraband** or **Tier 8 Malware** DNA to propagate within their Spoke Database. Upon discovering suspected CSAM / child exploitation, Partner `Oversight` or `Wayfinder` staff must immediately escalate via `ESCALATE_REPORT_ACT_TIER7` (zero tip-off) to seal a 1-year Keepers Core preservation capsule. Upon discovering malware, `Oversight` or `Wayfinder` staff must immediately confirm its DNA hash as `compliance_tier = 8` and `status = 'blacklisted'` to trigger network-wide neutralization and automatic pruning from all public Cloud Blueprints.

---

## 5. CROSS-PLATFORM SECURITY PARITY (WINDOWS, MACOS & LINUX / STEAMOS)

Sanctuary OS enforces identical airgap, signed-update, path-traversal, and heuristic security guarantees across **Windows (**`SanctuaryOS.exe` **/ NSIS /** `.msi`**)**, **macOS (**`.dmg` **/** `.app` **Universal Binary)**, and **Linux / SteamOS (**`.AppImage` **/** `.deb` **& Steam Deck Proton)**:

- **Signed Desktop Updates & Root-Containment Path Guards:** Desktop updates verify cryptographic signatures via `tauri-plugin-updater`, archive extraction uses bounded `.take()` streaming into isolated temporary staging, and all filesystem commands enforce canonical root-containment guards (`utils.rs`) blocking `..` traversal, symlink escapes, protected save/airgap deletion (`is_protected_save_or_airgap_path`), and writes to OS system folders.
- **macOS Touch ID, Gatekeeper & Full Disk Access (TCC):** Supports native Apple Touch ID passkeys, verifies read/write access to `~/Documents` and `~/Library/Application Support` (`check_macos_permissions`), and strips `com.apple.quarantine` extended attributes only on validated Vault projections.
- **Linux & SteamOS / Proton Security Parity:** Enforces the exact same Bytecode Hound Core + Spoke Rust Heuristic scans, SHA-256 DNA verification, and Symlink Airgap isolation across native Linux paths, external SD card mounts (`/run/media/mmcblk0p1` & `/run/media/deck`), and Valve Proton prefixes (`compatdata/<AppID>/pfx/drive_c/`).

---

## 6. THE NUCLEAR OVERRIDE & PRIVACY-FIRST BAN LEDGER

Partners acknowledge the existence of the **Nuclear Override** built into System Preferences (revealed by clicking the System Preferences subtitle 5 times, allowing advanced developers to toggle bypass of local **Tier 8 Malware** lockouts strictly within an offline local environment—bidirectional since `v0.6.0-Dev.15` so users can also re-engage protection offline).

- **Privacy-First Decoupled Ban Ledger (**`hardware_bans`**):** Sanctuary OS does **not** persistently track or store Hardware IDs (HWIDs) on standard Citizen profiles. A domain-salted one-way SHA-256 hardware signature hash (`"sanctuary-os-zero-pii-hwid-v1:"`) is computed in Rust and recorded into the Core OS `hardware_bans` ledger **only** at the exact moment a user triggers the Nuclear Override or is banned for **Tier 7 Federal REPORT Act** or **Tier 8 Malware** violations, with strict guards preventing fallback placeholder strings from ever being written or matched. Direct `SELECT` on `public.hardware_bans` is **revoked** on both Core Hub and Partner Spokes so ban tables cannot be enumerated; checks execute exclusively via the constant-time boolean `check_hardware_ban` RPC.
- **Cross-Network Unlinkable Enforcement:** Once an account or hardware hash is recorded in the Core OS ban ledger, the `game-gateway` Edge Function propagates the ban status across connected Spoke databases using per-Spoke domain-salted HWID digests (`sanctuary-spoke-hwid-v2:<spokeId>:<hwidHash>`)—preventing cross-database HWID table joins while permanently revoking cloud network privileges and leaving the user's offline local machine untouched. Cross-domain governance audit writes (`writeDualAuditLog`) nullify `actor_id` on mirror rows so Hub and Spoke `audit_logs` cannot be timestamp-joined.
- **Partner Network Impact:** Partners cannot override global Core OS security bans or grant cloud exemptions to accounts/hardware hashes flagged for **Tier 7 REPORT Act** or **Tier 8 Malware** violations; appeals are governed by the [Moderation Appeals & Remediation SOP](./Docs/moderation_appeals_and_remediation_sop.md).

---

## 7. NON-CUSTODIAL FINANCIAL COMPLIANCE & 0% PLATFORM CUT

- **100% Non-Custodial & Wayfinder-Isolated Routing:** All Creator (`Mason`) Supporter links and Partner Community donation checkouts (`Wayfinder Operations -> Spoke Control -> Non-Custodial Community Donations`) route 100% directly to the Mason's or Partner Community's own payment processor (`Stripe`, `Ko-fi`, `Patreon`, `PayPal`, `Fourthwall`, `OpenCollective`), enforced by Postgres triggers so Keepers cannot alter Partner Spoke donation fields.
- **Zero Custodial Liability:** Sanctuary Foundry takes a **0% cut**, never touches or custodies community funds, and assumes zero liability for payment disputes, refunds, chargebacks, or tax reporting on Partner or Mason transactions.

---

## 8. ENFORCEMENT, INTERVENTION & BILATERAL SEVERANCE

- **Proactive Moderation, DMCA SLA & Crowd-Sourced Firewall:** Each Partner Spoke is responsible for staffing `Architect` and `Oversight` moderators to triage the **Verified Mason Queue**, the **Scout Queue** (enforcing the schema-defined `min_scout_submissions` threshold), **Pending FCL Compliance Tiers 1–4**, and **Spoke-Forwarded DMCA / TAKE IT DOWN Notices** within the **48-hour SLA**.
- **Foundry Intervention & Compliance Infractions Ledger:** If a Partner consistently fails to classify **Tiers 1–8** artifacts or ignores forwarded statutory DMCA / TAKE IT DOWN / REPORT Act compliance obligations tracked in Keepers Core's `dmca_compliance_notices`, `report_act_preservations`, and `spoke_compliance_infractions` ledgers (`Warning` / `Strike` / `Critical`, including Hour-36 `take_it_down_36h_auto_purge` duplicate-hash sweeps), Keepers Core pushes urgent Wayfinder remediation alerts and reserves the right to execute fallback statutory triage, adjust Partner Hub `launch_stage` visibility (with a mandatory logged audit reason), enforce global heuristic blocks, or intervene at the gateway level.
- **High-Friction Bilateral Severance ("Cut the Cord"):**
  - **Foundry Termination:** Repeated or intentional failure to enforce this Protocol constitutes a material breach of the [Partners Agreement](./Partners%20Agreement.md) and results in bilateral severance via `sever_spoke_cord`.
  - **Partner Self-Service Severance:** Conversely, any Partner's `Wayfinder` may unilaterally execute **Spoke Sever (Cut the Cord)** from **Wayfinder Operations -&gt; Spoke Control** at any time (`"CUT THE CORD"` phrase verification + armed confirmation). Executing severance writes an immutable audit entry to both databases, deactivates the workspace on the Sanctuary Hub, revokes all active Spoke Gateway Tokens on the Spoke (`revoke_spoke_gateway_tokens`), and permanently purges the Partner's sealed Vault credential from `sanctuary_internal.spoke_credentials` + Supabase Vault while leaving 100% of the Partner's Spoke Database intact under their sole ownership (with cryptographic `SRK1` profile relinking available for returning Citizens).