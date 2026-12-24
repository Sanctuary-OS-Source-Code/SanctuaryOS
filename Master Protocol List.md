# Sanctuary OS — Master Protocol List & 6-Tier Clearance Matrix

---

## 1. The 6-Tier Clearance & Role Inheritance Matrix

Sanctuary OS decouples **Core OS Hub Clearances (`osRole`)** from **Game Spoke Clearances (`userRole`)** across 6 distinct operational tiers with sub-second landing-page Command Hubs:

* **Tier 1 — Citizen (`userRole = 'citizen'` • Inherits Creator Airlock):**
  * **9 Core Citizen Sectors & Symlink Airgap:** Full access to `Command Center`, `Your Vault`, `The Nexus` (Tier-0 catalog), `Blueprints` + **Patch Fire Drill**, `Comm-Link Feed`, `Conflict Radar 2.0`, **Groundhog Sandbox**, **Live-Wire Workbench**, `Time Capsule`, and 7-domain `Settings`.
  * **Inherited Creator Airlock & Edge Direct Push:** Full local access to `Dev Sandbox`, `Mason IDE`, `Unified 3-Tile Artifact Studio`, `Theme Forge`, `Lexicon Visual Studio`, `Notepad`, local JSON export/import, and **Edge Direct Push** (`.sanctuary.manifest.json`, `.sanctuary.override.json` & `catalog.json` across 6 providers).
  * **Scout Queue Discoveries:** Share Blueprints (`Public`, `Unlisted`, or `Private`) and submit passing Tier-0 discoveries (`_lab_cert_proof`) to the Zero-Tattle **Scout Queue** (`dedup_blind_tag` blind HMAC deduplication with zero `submitter_id` user UUIDs).
  * **Tier-0 Blueprint Support & Unrestricted OS Bug Reports:** Submit Community Mod Support when the **active Blueprint** contains only verified Tier-0 mods (never deleting Vault files), or file **OS Bug Reports** (`keeper_tickets`) directly to Keepers with zero mod telemetry.
* **Tier 2 — Verified Mason (`userRole = 'mason'` / `isVerifiedMason = true` • Verified Creator Tier):**
  * Protected by the **Zero-Knowledge Seal (`12-Hour Device Seal`, FIDO2 Passkeys, Touch ID & Companion Handshake)**.
  * **Verified Fast-Lane, 3-Tab Creator Hubs & Direct CDN Consent:** Direct Nexus publishing for Tier-0 **Mods**, **Creation Kits**, **Lexicons**, **Chameleons** (`<= 250 KB` WebP or external HTTPS URL), and **Config Templates**, **Verified-`{Mason}`-Only Automated Direct CDN Downloads** (`canUseAutomatedDirectDownload` + SHA-256 + `mirrors[]` failover), and `{Mason} Workshop`'s **3-Tab `{Mods}` Hub** (`Overview` | `{Mods}` | `Registry` Pending-Only lanes + Metadata-Only Static Edge sync) and **3-Tab `Reports` Hub** (`Overview` | `Bug Reports` | `Issues` with 1-click Groundhog `{Blueprint}` repro cloning).
  * **Public Mason Profile & Suite Showcases:** Manage verified creator banners, featured downloads, **The Highlander Rule** Exclusive Slots, dependency trees, and multi-range game compatibility rules.
  * **Creator Comm-Link Dispatches & 0%-Cut Supporter Bridge:** Publish release dispatches/polls, file creator bug dossiers, contest DMCA claims (`§ 512(g)(3)`) or FCL compliance flags in-app, link Patreon/Ko-fi memberships with **0% OS cut** + Zero-PII E2EE Multi-Rig perk sync, and publish FCL Tiers 1–4 or self-hosted Tier 0 creations via **Edge Pulse** static manifests.
* **Tier 3 — Architect (`userRole = 'architect'` • Tier-0 Registry & Conflict Moderator):**
  * Protected by the **Zero-Knowledge Seal (`12-Hour Device Seal`)**.
  * **Strict Tier-0 Registry & Studio Curation:** Unlocks the **Architect Console** (strictly isolated to **Public Verified** Tier 0 `Stable`, unflagged records) across 3-Tile Studio curation, suite/dependency trees, **The Highlander Rule** Exclusive Slots, and multi-range compatibility.
  * **Verified Mason & Scout Queue Triage:** Process `unverified` / `under_review` community submissions, run deep **Check Hash** verification, and route suspicious or FCL Tiers 1–4 items into **Oversight > Compliance**.
  * **Conflict Matrix & Known Exception Rules:** Author Severity 1–4 conflict directives, oversee Workbench Templates, and manage DB-driven `known_exception_rules` linked to **Crash Autopsy** failure causes.
  * **Claimable Citizen Support Desk:** Claim and resolve encrypted **Tier-0 Citizen Support** queues (`Claimed` exclusive ownership) using PII-scrubbed **Ghost Scrubber** crash logs and Active Blueprint telemetry without ban or active compliance-lock powers.
* **Tier 4 — Oversight (`userRole = 'oversight'` • Spoke Security & Systems Administrator):**
  * Protected by the **Zero-Knowledge Seal (`12-Hour Device Seal`)**.
  * **Tier 1–7 FCL & Statutory Compliance, DMCA & Pending Flag Review:** Unlocks **Oversight Command** as the exclusive reviewer of escalated **FCL Tiers 1–4** records & Linked Mason Compliance Appeals, **`Pending` community flags** (`has_pending_flag` hides flagged public items until confirmed or cleared), **Tier 5 Statutory DMCA (`17 U.S.C. § 512`)** & **Tier 6 Federal TAKE IT DOWN (`47 U.S.C. § 223a` 48h NCII/Deepfake)** soft-hidden notices forwarded to the Spoke, and zero-tip-off **Tier 7 Federal REPORT Act (`18 U.S.C. § 2258A`)** escalations.
  * **Spoke Heuristics, Zero-Choice Lockdown & DEFCON 1:** Author game-specific heuristic signatures, blacklist **Tier 8 Malware** hashes under **Zero-Choice Lockdown**, and engage **DEFCON 1 Shield** pre-patch lockdowns.
  * **Game/DLC Patches, Mass Update & Mason Linker:** Register upstream engine patch versions, `dlc_registry` catalogs & DB `public.taxonomy` categories, execute multi-range **Mass Update** sweeps, and claim-link orphaned creator entries.
  * **Spoke Identity & Audit Governance:** Manage `user_roles` up to `architect`, resolve escalated security tickets, and inspect read/export-only `Audit Log` trails without log pruning.
* **Tier 5 — Wayfinder (`userRole = 'wayfinder'` • Community Manager & Spoke Sovereign):**
  * Protected by the **Zero-Knowledge Seal (`12-Hour Device Seal`)**.
  * **Spoke Sovereignty, Sovereign Covenants & Cut the Cord:** Rotate Spoke Gateway Tokens (`spk_gw_*`) in 1 click, export secret-free `SANCTUARY-UPLINK://` bundles, review Partners Agreement & **Sovereign Covenants**, and trigger irreversible high-friction **Cut the Cord** severance without losing community data.
  * **Schema Forge & Fork Branding:** Customize declarative **Universal Master Schema** JSON, publish Spoke **Lexicons**/**Chameleons**, and configure DB-driven **Title Area** branding in Standalone forks (`sanctuary.fork.json`).
  * **Full Spoke Identity Matrix & Tier 1–8 SLA Authority:** Manage roles up to `oversight` and peer `wayfinder` (gated by mandatory demotion reason & confirmation safeguards), confirm/dismiss compliance flags, and fulfill the `48h` Partner Spoke DMCA & TAKE IT DOWN compliance SLA.
  * **0%-Cut Donations, Cost Ledgers & The Dispatch:** Publish transparent monthly Server Cost vs. Donation receipts in the non-custodial Spoke Donation Hub and issue top-banner polls/dispatches.
  * **Audit Trails & Keepers Uplink:** Review full Spoke audit trails and coordinate directly with Core Keepers via **Keepers Support**.
* **Tier 6 — Keeper (`osRole = 'keeper'` • Core OS Hub & Sanctuary Foundry Developer):**
  * Protected by the **Zero-Knowledge Seal (`12-Hour Device Seal`)**.
  * **Partner Spoke Onboarding & Dev Cloaking:** Unlocks **Keepers Core** on the Landing Page and all workspaces for turnkey `SANCTUARY-UPLINK://` onboarding, `Keepers-Only` dev-spoke cloaking, and compliance Hub severance.
  * **Core Heuristics & Threat Manifests:** Govern global antivirus signatures (`keeper_heuristic_signatures`) under **Bytecode Hound** and triage Zero-PII **Threat Manifests** submitted from quarantined drops.
  * **Mirror Uplink, Schemas & Global Aesthetics:** Maintain `default.json`, Core Title Area & subtitles, global **Chameleons** & **Lexicons**, and **Mirror Uplink** bilateral codebase-to-Keepers-Core Markdown/DB sync without app rebuilds.
  * **OS Bug Reports (`keeper_tickets`), News & Global Audit Logs:** Resolve Core OS bug reports completely decoupled from Spoke mod telemetry, publish Foundry Release Notes, and inspect immutable Global Audit Logs.

---

## 2. Foundation & Sovereignty Protocols (10 Protocols)

* **The Cartographer:** Automated cross-platform reconnaissance locating Game Bin (`executable_subdir`), Active Mods (`mods_path`), and auto-resolved Saves, Logs & Cache (`docs_path`) across Windows (with 1-click cross-drive UAC symlink unlock), macOS, and Linux / SteamOS—strictly separated from the Master Vault Location.
* **Binary Version Ripper:** In-process Rust binary inspector extracting genuine patch versions from Windows/Proton `.exe` PE headers (`pelite`), macOS `.app/Contents/Info.plist`, Steam `appmanifest_*.acf`, and declarative `json_key` manifests.
* **Deck Overdrive:** Unifies Gamescope XWayland surface binding (`GDK_BACKEND=x11`), decodes `SteamDeckStatePacket_t` `hidraw` + `evdev` inputs into a **60 FPS Chameleon Virtual Pointer**, 2D Spatial Focus, `L1`/`R1` tab cycling, Trackpad scroll, and Steam OSK auto-summon while auto-resolving Valve Proton `compatdata/<AppID>/pfx/` prefixes across internal storage and SD cards.
* **Gatekeeper Clearance:** Native Apple Touch ID WebAuthn Passkeys, macOS Full Disk Access TCC diagnostics, System Settings deep-linking, and `com.apple.quarantine` stripping on verified Vault projections.
* **Liquid Glass Optics:** 1:1 physical-pixel WebGL2 refraction (`layer2` floating menus & hovertips), `SHA-256` content-addressed `<= 250 KB` WebP Chameleon wallpapers (`{Vault}/Data/Themes/` offline cache + external HTTPS URLs), 6 live Theme Forge sliders, Per-Space Aesthetics Matrix, and responsive mobile filter drawers.
* **Universal Master Schema:** 100% game-agnostic declarative engine (`sanctuary_schemas`) with **27 Engine Presets**, multi-folder asset trees, `archive_containers`, secondary `install_routes`, universal schema-driven `DLC Manager` masking (`GameSchema.launch_args_dlc_mask_template` + two-panel card UI + `Required DLC` `{Vault}` filtering), structured `load_order` templates, and Spoke Creation Rules paired with DB-driven Spoke `public.taxonomy` categories.
* **Code-Switch:** Auto-extracts `10,400+` Standard English keys into `en-default.json`, stores non-default packs as lightweight Sparse Delta Overrides with 21 Dynamic `{Glossary}` Tokens, and translates packs across 28+ languages in 1 click.
* **Cut the Cord:** Seals Scoped Spoke Gateway Tokens (`spk_gw_*`, verified via per-token HMAC-SHA256 hashes inside `sanctuary_internal.spoke_gateway_tokens` across `schema.sql v18`) using Split-Custody Double-Envelope encryption (`HKDF-SHA256` + `AES-256-GCM` bound AAD + Supabase Vault) inside `sanctuary_internal.spoke_credentials` (`schema_os.sql v13`), isolates federated users via **Pairwise Per-Spoke Blinded UUIDs (`UUIDv8`)** (`SPOKE_VAULT_MASTER_KEY`) and per-Spoke `Citizen_<8hex>` pseudonymous handles (with column-level grant lockdown on Spoke `profiles`, `mason_post_likes`, & `dispatch_poll_votes` + `get_mason_follower_count` and cross-domain `writeDualAuditLog` mirror `actor_id` nullification), guards irreversible Hub/Spoke severance behind `"CUT THE CORD"` phrase verification (revoking tokens & purging Vault credentials atomically while Spoke-local statutory & Zero-PII watchdogs remain active), and binds returning Spin-Off Spoke Citizens via `SRK1.<spoke_profile_uuid>.<relink_secret>` commitments (plus Verified Mason Ed25519 / Static Edge Manifest self-service recovery) alongside zero-conflict Standalone Forking (`sanctuary.fork.json` + `npm run fork:configure`).
* **Mirror Uplink:** Bilateral codebase-to-Keepers-Core asset, directive, schema, and legal sync between repository Markdown/JSON files and Keepers Core—enabling zero-rebuild OS updates while guaranteeing full offline resilience.
* **Zero-Copy Exodus:** Zero-reinstall out-of-tree migration from external mod managers (MO2, Vortex, staging folders) via **ByteHound** screening, OS hardlink absorption, and automatic Blueprint reconstruction.

---

## 3. Vault Airgap & Mason Pipeline Protocols (10 Protocols)

* **Symlink Airgap:** Projects active modules from the **5-Tab `{Vault}`** (`Overview` | `{Vault}` | `In {Blueprint}` | `Not Equipped` | `Archives` evaluated across active + backed-up Engine versions, with two-axis `[ {Nexus} | Edge | Local ]` + status badges, strict Tier-0 `{Nexus}` sync privacy, and local Break-Up / Restore Grouping) via zero-copy OS symlinks and secondary `install_routes`, rescues untracked files dropped into live `Mods/` directories before deployment, and deduplicates stray root config copies back into their owning mod subfolders.
* **Patch Fire Drill:** Evaluates Saved Blueprints against any game version with 1-to-1 deduplicated `{Mod}` parity, multi-pass Atomic Logic & dependency checks, family/twin coupling, local `Auto-Swap Ready` matching, 1-click Get Dependency links, and 1-click **Clone Ready**.
* **Echo Archive:** Archives every installed module binary from Version #1 using zero-extra-byte OS hardlinks inside `Backups/Mods/`, supporting `Keep Multiple` vs. `Keep One`, automatic game-version Auto-Swap, and whole-family Suite Revision Matrix rollbacks.
* **Beam to Rig:** Concurrent GZIP + AES-256-GCM Zero-PII Personal Rig transfers (`10 MB` `citizen_staging_queue`), paired with `Public`/`Unlisted`/`Private` Blueprint Sync, settled SHA-256 self-healing, **Pocket Radar** mobile monitoring, and **Jump Gate** command navigation.
* **Edge Pulse:** Polls creator `.sanctuary.manifest.json`, `.sanctuary.override.json`, and multi-mod `catalog.json` endpoints concurrently in Rust with `ETag` / `If-Modified-Since` `304` caching, `previous_hashes` lineage rollover, 6-provider **Edge Direct Push**, and HTTPS SSRF protection.
* **Browser Autoloader:** Enforces **Verified-`{Mason}`-Only Automated Direct CDN Downloads** (`canUseAutomatedDirectDownload` + SHA-256 + `mirrors[]` failover) while routing unverified/unlinked `{Nexus}` entries strictly to creator landing pages through the **Two-Stage Download Intercept Queue** (`Auto-Download Review` -> `Batched Guided Browser Stepper` inside the embedded Side Browser -> `Final Keep/Disregard Summary`), alongside tri-OS Deep Links (`sanctuary://`, `nxm://`, `ror2mm://`, `curseforge://`) and an optional hardware-sealed local DPAPI **BYO-API-Key Broker**.
* **Live-Wire Workbench:** 2-column 60 FPS Visual Config Editor (`.sanctuary.template.json` + lossless INI/TOML/YAML/XML/JSONC round-trips) with bidirectional `[In-Game Engine Edit]` Live-Wire Diff timelines, paired with `{Mason} Workshop`'s **3-Tab `{Mods}` Hub** (`Overview` | `{Mods}` | `Registry` Pending-Only `Sandbox`, `{Nexus}`, and `Static Edge` lanes + Metadata-Only Static Edge sync) and **3-Tab `Reports` Hub** (`Overview` | `Bug Reports` | `Issues` with 1-click Groundhog `{Blueprint}` repro cloning).
* **The Quartermaster:** Guided `.fomod` (`ModuleConfig.xml` UTF-8/UTF-16LE, `<gameDependency>`/`<fommDependency>`) & BAIN subpackage wizard supporting nested roots and non-destructive reconfiguration without re-downloading.
* **The Rosetta Protocol:** Cross-platform modlist translator compiling Modrinth `.mrpack`, CurseForge `manifest.json`, Nexus `collection.json`, and `.wabbajack` archives into deterministic `.sanctuary-blueprint.lock.json` 1-click parallel hydration plans with BSDiff/xdelta binary patching.
* **Cloud-Sync Folder Sentinel:** Monitors `Vault`, Staging, and target save/mod roots for active OneDrive, Dropbox, iCloud Drive, or Google Drive reparse locks and warns before symlink/hardlink projection can corrupt data.

---

## 4. Load Order, Atomic Logic & Sandbox Protocols (9 Protocols)

* **Priority Compiler:** Compiles deployment priority across `folder_priority`, `manifest_list`, `numeric_prefix`, and `timestamp` strategies with topological sorting, strategy-aware tiers, scoped scans, and 1-click DFS cycle resolution.
* **Deterministic Conflict Radar:** Eliminates heuristic binary/XML guesswork, evaluating strictly Authoritative Rules (`Exclusive Slots`, `.sanctuary.manifest.json`, and verified Spoke `logical_conflicts`), Exact Physical/VFS File Path Overwrites, and True SHA-256 / Multi-Version Duplicates across `S5–S1` lanes with frame-0 stale-while-revalidate persistence and Card-Select + Confirm resolution (deliberately trading noisy sub-file binary-chunk guessing for zero false positives, while surfacing internal record clashes via creator manifests, Spoke rules, and Groundhog Sandbox testing).
* **The Highlander Rule:** Enforces mutually exclusive slots (`highlander_group_id` & `atomic_logic.highlander_group`) with explicit **Swap / Keep Both / Cancel** prompts—never silently evicting equipped `{Mods}`—and routes intentional co-equips to Conflict Radar at Severity 3.
* **Nuclear Family Cohesion:** Automatically couples multi-module sibling files across the same suite folder so enabling, disabling, hot-swapping, or cloning never splits critical frameworks from their runtime companions.
* **Deep Yeet:** Performs complete lifecycle teardown across active symlinks, secondary `install_routes`, isolated `Vault/Mods/` archives, override rules, and active Blueprints without stranding orphaned files.
* **Groundhog Sandbox:** Pairs `SanctuarySaveVault` externalized **Save Doctor** Golden Baselines with **Homestead Save Airgap** isolation, ephemeral per-process in-memory Ed25519 `{Lab}` attestation keys (no persistent `lab_attestation_ed25519_v2.json` machine key on disk) and redacted `save_checkpoint_verified` tokens, Stage 4 magic-byte corruption auditing, 1v1 conflict pairing, passive 4-stage launch timing, **Crash Autopsy** log matching, and automatic post-test save rewind.
* **Time Capsule:** Multi-threaded `rayon` delta-math and zero-copy OS hardlink pointer indexing across Engine Core (pink — instant version pointer swaps without redownloading patches, keeping shared files writable for launchers and automatically excluding deployed mods) and World State (purple — strictly additive save slot restoration and delta-aware cap pruning).
* **Creator Airlock:** Save-airgapped external modding tool runner inside **Homestead Lab** launching authoring suites (via host or Steam Proton) without risking live player saves (distinct from the in-app **Open Mason Workshop**).
* **Save Doctor:** Records per-save mod DNA manifests (`.sanctuary-save-manifest.json`) and performs sub-second pre-launch checks paired with SQLite `<10ms` **Crash Autopsy** exception correlation.

---

## 5. Zero-Knowledge Security, DMCA & Shield Protocols (8 Protocols)

* **Zero-Knowledge Seal:** Hardware-bound FIDO2 Passkey & TOTP Vault (`12-Hour Device Seal`, Apple Touch ID, Windows Hello, and Live Companion Passkey Handshake via W3C Web Push) paired with `600,000`-iteration PBKDF2-SHA256 password/email blinding and per-tier RBAC without storing biometric PII on remote servers.
* **Echo Suppressor:** Suppresses repetitive startup banners, already-read announcement popups, and redundant system alerts across multi-rig desktop and PWA sessions via Zero-PII AES-256-GCM state sync (`notification_state_sync`) with per-Spoke muting (`Pocket Radar` sync defaults strict opt-in OFF).
* **Ghost Scrubber:** Multi-OS Zero-PII sanitizer stripping usernames, filesystem home paths, `<memdump>` RAM blobs, hardware IDs, IP addresses, and machine tokens strictly in-memory on read (with UTC hour-bucketed `YYYY-MM-DDTHH:00Z` & coarse viewport-class ticket diagnostics), paired with 15-minute `auth.sessions` IP/UA scrubbers and 90-day closed `keeper_tickets` / `keeper_email_dispatches` retention watchdogs (`internal_execute_zero_pii_retention_sweep` & `execute_spoke_statutory_and_retention_watchdog`).
* **Bytecode Hound Dual-Tier Heuristics:** Merges Keepers Core (`keeper_heuristic_signatures`) and community Spoke (`heuristic_signatures`) regexes with Zlib/Zstd decompression and terminal extension anti-masquerading to inspect archives, scripts, `.pyc` bytecode, and native plugins.
* **Zero-Choice Lockdown (`Tier 8 Malware ONLY`):** Enforces instant OS workspace lock and isolated Move-mode Quarantine strictly whenever **Compliance Tier 8 (Confirmed Malware)** triggers **Bytecode Hound v4** or SHA-256 blacklists (`compliance_tier = 8`), requiring explicit Citizen confirmation for zero-fill Secure Shred (`Tiers 1–7` never inspect, quarantine, or delete local Citizen files).
* **Tiered Surface Isolation & Active Blueprint Support Lock (`Compliance Tiers 0–8`):** Restricts **The Nexus**, **Comm-Link**, **Architect Console**, and **Community Mod Support** to **Tier 0 Clean** (with volatile-RAM-only client compliance hash-tier caching and anti-griefing FCL Tier 1–4 Citizen flag routing via `content_flags`), while isolating **Tiers 1–4 (FCL: Explicit, Illicit, Extreme Violence, Taboo)**, **Tier 5 (DMCA Soft-Hide)**, **Tier 6 (Federal TAKE IT DOWN 48h Hold + Duplicate-Hash Scrub)**, and **Tier 7 (Federal REPORT Act Lockdown)** (`NOT IN (1, 2, 3, 4, 5, 6, 7)` / `Pending` flags via `has_pending_flag`) from public discovery (`trg_purge_flagged_hash_from_blueprints` auto-strips confirmed non-Tier-0 hashes from Cloud Blueprints). Equipping Tiers 1–6 or Unknown engages a non-destructive **Active Blueprint Support Lock** (1-click unequip without deleting Vault files; Keeper OS Bug Reports stay open).
* **DEFCON 1 Shield & Bidirectional Nuclear Override:** Evaluates active Spoke alerts, `audit_logs` DEFCON 1 notices, pending storefront updates, and 100% offline patch landings (`Auto Backup`, `Alert`, or `Lone Wolf`)—smartly skipping redundant backups if the active build was already indexed when it dropped—alongside the hidden 5-click System Preferences **Nuclear Override** (with direct `SELECT` revoked on `hardware_bans` across Hub & Spokes, checked solely via `check_hardware_ban` RPC using per-Spoke `sanctuary-spoke-hwid-v2:<spokeId>:<hwidHash>` domain salting, and burn-on-redeem quantized `$5` `bdv1_*` Blind Donation Vouchers).
* **Statutory Tier 5 DMCA, Tier 6 TAKE IT DOWN Hour-36 Auto-Purge & Tier 7 Federal REPORT Act Vault (`17 U.S.C. § 512`, `47 U.S.C. § 223a` & `18 U.S.C. § 2258A`):** Sworn DMCA (`Tier 5`) and Federal TAKE IT DOWN (`Tier 6` + Spoke-wide duplicate SHA-256 sweep & Hour-36 Keepers Core auto-purge watchdog) filings immediately auto-soft-hide target suites (`mod_relationships`) under a `48h` Spoke SLA (`public.dmca_compliance_notices` with sealed contact PII), while Tier 7 REPORT Act (`18 U.S.C. § 2258A`) escalations enforce strict zero tip-off and 1-year encrypted NCMEC preservation in Keepers Core (`public.report_act_preservations`). Zero local files are ever deleted by a Tier 5 or Tier 6 hold.

<!-- SANCTUARY_DIRECTIVE_BUILDER_JSON:
{
  "slug": "master_protocols",
  "_schemaVersion": 88,
  "title": "Master Protocol List & 6-Tier Clearance Matrix",
  "summary": "Sanctuary OS decouples Core OS Hub Clearances (`osRole`) from Game Spoke Clearances (`userRole`) across 6 distinct operational tiers with sub-second landing-page Command Hubs:",
  "tabs": [
    {
      "id": "roles",
      "icon": "admin_panel_settings",
      "label": "6 Tiers",
      "value": "Role Matrix",
      "cards": [
        {
          "id": "role_citizen",
          "icon": "person",
          "overline": "Tier 1 • Base + Open Workshop",
          "badge": "Citizen",
          "title": "Citizen",
          "footerMeta": "Tier 1 • Base + Open Workshop",
          "desc": "All 9 Citizen Modules (Vault, Nexus, Blueprints, Conflict Radar, Homestead Lab, Workbench, Time Capsule) + Inherited Open Mason Workshop (Sandbox, Mason IDE, 3-Tile Artifact Studio, Theme Forge, Static Edge Direct Push, Schema & Lexicon Codex) + Scout Queue submissions.",
          "status": "citizen",
          "subCards": [
            {
              "id": "role_cit_s1",
              "icon": "inventory_2",
              "title": "9 Core Citizen Sectors & Symlink Airgap",
              "desc": "Full offline and online access to Command Center, Your Vault, The Nexus, Blueprints, Comm-Link, Conflict Radar, Homestead Lab, Citizen's Workbench, and Time Capsule."
            },
            {
              "id": "role_cit_s2",
              "icon": "handyman",
              "title": "Inherited Open Mason Workshop & Static Edge Push",
              "desc": "Build artifacts in Dev Sandbox, package .sanctuary.manifest.json / catalog.json releases, and 1-click Auto-Push to GitHub, Gist, GitLab/Codeberg, Neocities, or WebDAV."
            },
            {
              "id": "role_cit_s3",
              "icon": "travel_explore",
              "title": "Scout Queue Discovery Submissions",
              "desc": "Scan local Tier-0 artifacts, complete local Homestead verification proof, and submit verified SHA-256 metadata to the crowd-sourced Scout Queue."
            },
            {
              "id": "role_cit_s4",
              "icon": "support_agent",
              "title": "Tier-0 Blueprint Support & OS Bug Reports",
              "desc": "Submit Community Artifact Support when your active Blueprint holds only verified Tier-0 artifacts (no Vault file deletion), or file an OS Bug Report directly to Keepers with zero artifact telemetry."
            }
          ]
        },
        {
          "id": "role_mason",
          "icon": "construction",
          "overline": "Tier 2 • Verified Creator",
          "badge": "FIDO2 Passkey",
          "title": "Verified Mason",
          "footerMeta": "Tier 2 • Verified Creator",
          "desc": "Inherits all Citizen & Open Workshop tools + FIDO2 Passkey Vault gate, Direct Nexus Artifact Publishing, Verified Mason Queue Fast-Lane (bypasses Scout threshold), Public Mason Profile Showcase, Mason Comm-Link Broadcasts, and 0%-Cut Supporter Bridge.",
          "status": "passkey",
          "subCards": [
            {
              "id": "role_mas_s1",
              "icon": "rocket_launch",
              "title": "Verified Fast-Lane & Direct Nexus Publishing",
              "desc": "Bypasses crowd Scout thresholds to submit verified artifacts directly to Architect review and manage public creator portfolios."
            },
            {
              "id": "role_mas_s2",
              "icon": "storefront",
              "title": "0%-Cut Supporter Bridge & Creator Dispatches",
              "desc": "Link Patreon, Ko-fi, or custom supporter URLs with 0% platform cut and broadcast release alerts to followers."
            },
            {
              "id": "role_mas_s3",
              "icon": "campaign",
              "title": "Creator Comm-Link Transmissions & Changelogs",
              "desc": "Broadcast Markdown release notes, polling updates, and update alerts directly to subscribed Citizens on Comm-Link."
            },
            {
              "id": "role_mas_s4",
              "icon": "volunteer_activism",
              "title": "0%-Cut Supporter Bridge & Static Manifests",
              "desc": "Connect Patreon, Ko-fi, or custom supporter links with 0% Sanctuary cut, and publish FCL Tiers 1–4 or self-hosted Tier 0 artifacts cleanly via decentralized Static Edge manifests."
            }
          ]
        },
        {
          "id": "role_architect",
          "icon": "architecture",
          "overline": "Tier 3 • Spoke Moderator",
          "badge": "FIDO2 Passkey",
          "title": "Architect",
          "footerMeta": "Tier 3 • Spoke Moderator",
          "desc": "Unlocks Architect Console: Global Registry curation (3-Tile Artifact Studio), Verified Mason & Scout Queue triage (min_scout_submissions), Global Conflict Matrix directives, Check Hash deep scan, Template Oversight, and claimable Citizen Support Desk tickets.",
          "status": "passkey",
          "subCards": [
            {
              "id": "role_arc_s1",
              "icon": "fact_check",
              "title": "Global Registry & Conflict Matrix Curation",
              "desc": "Approve Verified Mason & Scout submissions, author Severity 1–4 conflict directives, and run deep Check Hash heuristic verification."
            },
            {
              "id": "role_arc_s2",
              "icon": "dynamic_feed",
              "title": "Citizen Support Desk & Diagnostic Dossiers",
              "desc": "Review unknown/unverified community submissions in Dedicated Queues, run Check Hash verification, and escalate FCL Tier 1–4 or statutory flags cleanly to Oversight."
            },
            {
              "id": "role_arc_s3",
              "icon": "warning_amber",
              "title": "Conflict Matrix & Known Exception Rules",
              "desc": "Author Severity 1–4 conflict directives, review Workbench Templates, and publish database-driven exception diagnosis rules linked to Homestead Homestead verdicts."
            },
            {
              "id": "role_arc_s4",
              "icon": "support_agent",
              "title": "Claimable Citizen Support Desk & Escalation",
              "desc": "Claim and resolve Tier-0 Citizen support tickets with PII-scrubbed crash logs and Active Blueprint snapshots, escalating sensitive reports to Oversight."
            }
          ]
        },
        {
          "id": "role_oversight",
          "icon": "admin_panel_settings",
          "overline": "Tier 4 • Spoke Security Admin",
          "badge": "FIDO2 Passkey",
          "title": "Oversight",
          "footerMeta": "Tier 4 • Spoke Security Admin",
          "desc": "Unlocks Oversight Command: Tiers 1–4 FCL & Pending Flag Confirmation, Tier 5 DMCA & Tier 6 TAKE IT DOWN 48h Soft-Hide, Tier 7 Federal REPORT Act Escalation, Spoke Heuristic Signatures, Tier 8 Malware blacklisting, DEFCON 1 override, Game/DLC patch registration, Mass Batch Updater, Mason Linker, and Spoke Identity Matrix (up to Architect).",
          "status": "passkey",
          "subCards": [
            {
              "id": "role_ovr_s1",
              "icon": "security",
              "title": "Tier 1–7 Statutory Compliance, DMCA & Pending Flag Review",
              "desc": "Exclusive reviewer for Tiers 1–4 FCL records, Pending community flags, Tier 5 DMCA & Tier 6 48h TAKE IT DOWN notices forwarded to the Spoke, and zero-tip-off Tier 7 REPORT Act escalations."
            },
            {
              "id": "role_ovr_s2",
              "icon": "gpp_bad",
              "title": "Spoke Heuristics, Tier 8 Blacklists & DEFCON 1",
              "desc": "Author game-specific antivirus signatures, blacklist Tier 8 Malware SHA-256 hashes, and engage DEFCON 1 pre-patch shields."
            },
            {
              "id": "role_ovr_s3",
              "icon": "published_with_changes",
              "title": "Game/DLC Patches, Mass Triage & Mason Linker",
              "desc": "Register upstream engine versions and DLC catalogs, run multi-range compatibility mass updates, and claim-link creator registries."
            },
            {
              "id": "role_ovr_s4",
              "icon": "admin_panel_settings",
              "title": "Spoke Identity Governance & Audit Logs",
              "desc": "Promote/demote roles up to Architect, handle escalated security tickets, and inspect read/export-only Spoke audit trails."
            }
          ]
        },
        {
          "id": "role_wayfinder",
          "icon": "explore",
          "overline": "Tier 5 • Spoke Sovereign",
          "badge": "FIDO2 Passkey",
          "title": "Wayfinder",
          "footerMeta": "Tier 5 • Spoke Sovereign",
          "desc": "Unlocks Wayfinder Operations: Full Spoke Identity Matrix (up to Wayfinder), secret-free SANCTUARY-UPLINK:// bundle export & 1-click Gateway Token rotation, unilateral Cut the Cord severance, Master Schema & Lexicon Studios, 0%-Cut Donations, and The Dispatch.",
          "status": "passkey",
          "subCards": [
            {
              "id": "role_way_s1",
              "icon": "hub",
              "title": "Spoke Sovereignty, Covenants & Cut the Cord",
              "desc": "Rotate Spoke Gateway Tokens in 1 click, export secret-free SANCTUARY-UPLINK:// bundles, inspect Partner Covenants, or trigger irreversible high-friction severance from the Core Hub."
            },
            {
              "id": "role_way_s2",
              "icon": "schema",
              "title": "Master Schema Studio & Spoke Aesthetics",
              "desc": "Customize your game's Master Schema JSON (paths, install routes, config watcher, mod categories) and publish Spoke Lexicons & Chameleons."
            },
            {
              "id": "role_way_s3",
              "icon": "manage_accounts",
              "title": "Full Identity Matrix & Tier 1–8 Authority",
              "desc": "Appoint Oversight admins and peer Wayfinders, fulfill Tiers 1–4 FCL / Tier 5 DMCA & Tier 6 48h TAKE IT DOWN compliance governance within the Spoke SLA, and oversee Oversight compatibility operations."
            },
            {
              "id": "role_way_s4",
              "icon": "volunteer_activism",
              "title": "0%-Cut Donations, Cost Ledgers & The Dispatch",
              "desc": "Publish transparent monthly infrastructure cost ledgers, collect 100% Wayfinder-owned donations, and broadcast top-banner polls."
            },
            {
              "id": "role_way_s5",
              "icon": "support",
              "title": "Wayfinder Audit Trails & Keepers Uplink",
              "desc": "Audit every Spoke moderation action chronologically and communicate directly with Core Keepers via Wayfinder Support."
            }
          ]
        },
        {
          "id": "role_keeper",
          "icon": "memory",
          "overline": "Tier 6 • Core OS Hub",
          "badge": "FIDO2 Passkey",
          "title": "Keeper",
          "footerMeta": "Tier 6 • Core OS Hub",
          "desc": "Unlocks Keepers Core (accessible on Landing Page & all workspaces): Partner Spoke Applications & Turnkey SANCTUARY-UPLINK:// Onboarding, Core Heuristics (21+ signatures) & Threat Manifests, Master Game Schemas, Global Lexicons/Chameleons, Bilateral Codebase ↔ Cloud Directives Sync, and Global Audit Logs.",
          "status": "passkey",
          "subCards": [
            {
              "id": "role_kpr_s1",
              "icon": "dns",
              "title": "Core Heuristics (21+ Rules) & Threat Manifests",
              "desc": "Maintain global antivirus signatures (keeper_heuristic_signatures) and triage Zero-PII Threat Manifest reports submitted from quarantined files."
            },
            {
              "id": "role_kpr_s2",
              "icon": "verified_user",
              "title": "Bilateral Codebase ↔ Hub Sync & Partner Onboarding",
              "desc": "Sync Directives, Legal Covenants, Schemas, and Lexicons between the codebase offline baseline and the live Cloud Hub database without app rebuilds."
            },
            {
              "id": "role_kpr_s3",
              "icon": "sync",
              "title": "Bilateral Directives, Schemas & Lexicons",
              "desc": "Author and sync System Directives, Legal Covenants, Default Schemas, Core Aesthetics, and Global Lexicon baselines without app rebuilds."
            },
            {
              "id": "role_kpr_s4",
              "icon": "bug_report",
              "title": "OS Bug Reports (`keeper_tickets`) & Releases",
              "desc": "Triage cross-platform OS bug reports (100% free of Spoke mod data/locks), publish Foundry News, and inspect immutable Global Audit Logs."
            }
          ]
        }
      ]
    },
    {
      "id": "compliance",
      "icon": "shield",
      "label": "Tiers 0–8",
      "value": "Safety & AV",
      "cards": [
        {
          "id": "comp_t0",
          "icon": "check_circle",
          "overline": "Tier 0 • Public Safe",
          "badge": "TIER 0",
          "title": "Public Verified",
          "footerMeta": "Tier 0 • Public Safe",
          "desc": "Only Tier 0 verified content is permitted across The Nexus, Comm-Link, Architect Console, public Mason Profiles, Shared Blueprints (SNCXXX), and Community Artifact Support tickets.",
          "subCards": []
        },
        {
          "id": "comp_t12",
          "icon": "visibility_off",
          "overline": "Tiers 1–2 • Fcl Mature & Illicit",
          "badge": "TIERS 1–2",
          "title": "FCL Public Scrubbed",
          "footerMeta": "Tiers 1–2 • Fcl Classification",
          "desc": "FCL Tier 1 (Explicit / Mature) and Tier 2 (Illicit / Substance) themes are permitted in isolated local {Vaults} and Static Edge manifests (.sanctuary.manifest.json / .sanctuary.catalog.json), hidden from public Nexus/Comm-Link/Architect views, visible to Oversight & Wayfinder hubs, and appealable by Linked Masons.",
          "subCards": []
        },
        {
          "id": "comp_t34",
          "icon": "lock",
          "overline": "Tiers 3–4 • Fcl Extreme & Taboo",
          "badge": "TIERS 3–4",
          "title": "FCL Active Blueprint Support Lock",
          "footerMeta": "Tiers 3–4 • Fcl Oversight / Wayfinder",
          "desc": "FCL Tier 3 (Extreme Violence) and Tier 4 (Taboo / Prohibited non-malware content) are isolated strictly to local {Vaults}, Static Edge manifests, and Oversight/Wayfinder hubs. Equipping Tier 1–6 or Unknown artifacts locks Community Artifact Support via non-destructive 1-click active Blueprint unequip without deleting files.",
          "subCards": []
        },
        {
          "id": "comp_t5_dmca",
          "icon": "copyright",
          "overline": "Tier 5 • DMCA Safe Harbor (17 U.S.C. § 512)",
          "badge": "TIER 5",
          "title": "DMCA Copyright Soft-Hide",
          "footerMeta": "Tier 5 • 48h Sla & 10–14d Counter",
          "desc": "Applied upon valid 17 U.S.C. § 512(c)(3) copyright notices. Immediately soft-hides public Nexus visibility under a 48h Spoke SLA, forwards claimant legal service details to Linked Masons upon validation, and supports 10–14 business day § 512(g) counter-notices.",
          "subCards": []
        },
        {
          "id": "comp_t6_tid",
          "icon": "policy",
          "overline": "TIER 6 • TAKE IT DOWN ACT (47 U.S.C. § 223a)",
          "badge": "TIER 6",
          "title": "48h NCII / AI Deepfake & Hash Scrub",
          "footerMeta": "Tier 6 • 48h Sla & 36h Auto-Purge",
          "desc": "Applied upon Federal TAKE IT DOWN Act (Pub. L. 119-12) 48-hour non-consensual intimate imagery / AI deepfake filings. Immediately soft-hides and scrubs identical SHA-256 hashes across the Spoke (with Hour-36 Keepers Core auto-purge safeguard) while sealing victim identity.",
          "subCards": []
        },
        {
          "id": "comp_t7_report",
          "icon": "shield_lock",
          "overline": "Tier 7 • Report Act (18 U.S.C. § 2258a)",
          "badge": "TIER 7",
          "title": "1-Year Forensic Preservation & NCMEC",
          "footerMeta": "Tier 7 • 18 U.S.C. § 2258a / Ncmec",
          "desc": "Mandatory federal lockdown under 18 U.S.C. § 2258A (REPORT Act, Pub. L. 118-59). Immediately seals commingled forensic evidence inside an AES-256-GCM 1-year preservation capsule on Keepers Core for NCMEC CyberTipline reporting with strict zero suspect tip-off.",
          "subCards": []
        },
        {
          "id": "comp_t8",
          "icon": "gpp_bad",
          "overline": "Tier 8 • Confirmed Malware",
          "badge": "TIER 8",
          "title": "Zero-Choice Malware Lockdown",
          "footerMeta": "Tier 8 • Confirmed Malware",
          "desc": "Malicious payloads, webhook exfiltrators, credential stealers, or unauthorized executables (compliance_tier = 8) caught by SHA-256 DNA or Bytecode Hound—halting launch, isolating in Quarantine via Move-mode, locking the OS shell, and demanding a Citizen-signed Secure Shred.",
          "subCards": []
        },
        {
          "id": "comp_av",
          "icon": "security",
          "overline": "Core + Spoke Rust AV • Stream & Bytecode Inspector",
          "badge": "CORE + SPOKE",
          "title": "Bytecode Hound",
          "footerMeta": "Core + Spoke Signatures • Zlib/Zstd/Base64",
          "desc": "Combines Core Heuristics (keeper_heuristic_signatures) and Spoke Heuristics (heuristic_signatures) with in-memory Zlib/Zstd binary stream decompression and Base64/Hex deobfuscation to inspect archives, raw binaries, scripts, and compiled bytecode.",
          "subCards": []
        },
        {
          "id": "comp_nuclear",
          "icon": "policy",
          "overline": "Privacy-First • Threat Manifest",
          "badge": "NUCLEAR OVERRIDE",
          "title": "Nuclear Override",
          "footerMeta": "hardware_bans • Zero-PII Threat Manifest",
          "desc": "Sanctuary OS never tracks Hardware IDs on normal users, revokes direct SELECT on public.hardware_bans across Hub and Spokes (checking solely via boolean check_hardware_ban RPC with per-Spoke sanctuary-spoke-hwid-v2:<spokeId>:<hwidHash> salting), offers opt-in Zero-PII Threat Manifests, and lets the 5-click Nuclear Override toggle offline airgap mode bidirectionally.",
          "subCards": []
        }
      ]
    },
    {
      "id": "list",
      "icon": "policy",
      "label": "37 RULES",
      "value": "OS Protocols",
      "cards": [
        {
          "id": "proto_d1",
          "icon": "hub",
          "overline": "DOMAIN 1 • 10 PROTOCOLS",
          "badge": "DOMAIN 1",
          "title": "Foundation & Sovereignty Protocols (10 Protocols)",
          "footerMeta": "DOMAIN 1 • 10 PROTOCOLS",
          "desc": "Cross-platform binary reconnaissance, Steam Deck controller & Proton resolution, macOS security clearance, Liquid Glass Optics, Universal Master Schema, Code-Switch, Cut the Cord, and Mirror Uplink.",
          "subCards": [
            {
              "id": "proto_d1_r1",
              "icon": "explore",
              "title": "The Cartographer",
              "desc": "Automated cross-platform reconnaissance locating Game Bin (executable_subdir), Active Mods (mods_path), and auto-resolved Saves, Logs & Cache (docs_path) across Windows (with 1-click cross-drive UAC symlink unlock), macOS, and Linux / SteamOS—strictly separated from the Master Vault Location.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "proto_d1_r2",
              "icon": "memory",
              "title": "Binary Version Ripper",
              "desc": "In-process Rust binary inspector extracting genuine patch versions from Windows/Proton .exe PE headers (pelite), macOS .app/Contents/Info.plist, Steam appmanifest_*.acf, and declarative json_key manifests.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "proto_d1_r3",
              "icon": "sports_esports",
              "title": "Deck Overdrive",
              "desc": "Unifies Gamescope XWayland surface binding (GDK_BACKEND=x11), decodes SteamDeckStatePacket_t hidraw + evdev inputs into a 60 FPS Chameleon Virtual Pointer, 2D Spatial Focus, L1/R1 tab cycling, Trackpad scroll, and Steam OSK auto-summon while auto-resolving Valve Proton compatdata/<AppID>/pfx/ prefixes across internal storage and SD cards.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "proto_d1_r4",
              "icon": "laptop_mac",
              "title": "Gatekeeper Clearance",
              "desc": "Native Apple Touch ID WebAuthn Passkeys, macOS Full Disk Access TCC diagnostics, System Settings deep-linking, and com.apple.quarantine stripping on verified Vault projections.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "proto_d1_r5",
              "icon": "auto_awesome",
              "title": "Liquid Glass Optics",
              "desc": "1:1 physical-pixel WebGL2 refraction (layer2 floating menus & hovertips), SHA-256 content-addressed <= 250 KB WebP Chameleon wallpapers (Vault/Data/Themes/ offline cache + external HTTPS URLs), 6 live Theme Forge sliders, Per-Space Aesthetics Matrix, and responsive mobile filter drawers.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "proto_d1_r6",
              "icon": "schema",
              "title": "Universal Master Schema",
              "desc": "100% game-agnostic declarative engine (sanctuary_schemas) with 27 Engine Presets, multi-folder asset trees, archive_containers, secondary install_routes, universal schema-driven DLC Manager masking (GameSchema.launch_args_dlc_mask_template + two-panel card UI + Required DLC Vault filtering), structured load_order templates, and Spoke Creation Rules paired with DB-driven Spoke public.taxonomy categories.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "proto_d1_r7",
              "icon": "translate",
              "title": "Code-Switch",
              "desc": "Auto-extracts 10,400+ Standard English keys into en-default.json, stores non-default packs as lightweight Sparse Delta Overrides with 21 Dynamic Glossary Tokens, and translates packs across 28+ languages in 1 click.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "proto_d1_r8",
              "icon": "link_off",
              "title": "Cut the Cord",
              "desc": "Seals Scoped Spoke Gateway Tokens (spk_gw_*, verified via per-token HMAC-SHA256 hashes inside sanctuary_internal.spoke_gateway_tokens across schema.sql v18) using Split-Custody Double-Envelope encryption (HKDF-SHA256 + AES-256-GCM bound AAD + Supabase Vault) inside sanctuary_internal.spoke_credentials (schema_os.sql v13), isolates federated users via Pairwise Per-Spoke Blinded UUIDs (UUIDv8) (SPOKE_VAULT_MASTER_KEY) and per-Spoke Citizen_<8hex> pseudonymous handles (with column-level grant lockdown on Spoke profiles, mason_post_likes, & dispatch_poll_votes + get_mason_follower_count and cross-domain writeDualAuditLog mirror actor_id nullification), guards irreversible Hub/Spoke severance behind \"CUT THE CORD\" phrase verification (revoking tokens & purging Vault credentials atomically while Spoke-local statutory & Zero-PII watchdogs remain active), and binds returning Spin-Off Spoke Citizens via SRK1.<spoke_profile_uuid>.<relink_secret> commitments (plus Verified Mason Ed25519 / Static Edge Manifest self-service recovery) alongside zero-conflict Standalone Forking (sanctuary.fork.json + npm run fork:configure).",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "proto_d1_r9",
              "icon": "sync",
              "title": "Mirror Uplink",
              "desc": "Bilateral codebase-to-Keepers-Core asset, directive, schema, and legal sync between repository Markdown/JSON files and Keepers Core—enabling zero-rebuild OS updates while guaranteeing full offline resilience.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "proto_d1_r10",
              "icon": "move_to_inbox",
              "title": "Zero-Copy Exodus",
              "desc": "Zero-reinstall out-of-tree migration from external mod managers (MO2, Vortex, staging folders) via ByteHound screening, OS hardlink absorption, and automatic Blueprint reconstruction.",
              "pending": false,
              "roadmapStatus": "completed"
            }
          ]
        },
        {
          "id": "proto_d2",
          "icon": "inventory_2",
          "overline": "DOMAIN 2 • 10 PROTOCOLS",
          "badge": "DOMAIN 2",
          "title": "Vault Airgap & Mason Pipeline Protocols (10 Protocols)",
          "footerMeta": "DOMAIN 2 • 10 PROTOCOLS",
          "desc": "Zero-copy symlink projection, pre-launch patch simulations, zero-byte version history, cross-rig transfers, Static Edge polling, guided batch downloading, and visual config tuning.",
          "subCards": [
            {
              "id": "proto_d2_r1",
              "icon": "inventory_2",
              "title": "Symlink Airgap",
              "desc": "Projects active modules from the 5-Tab Vault (Overview | Vault | In Blueprint | Not Equipped | Archives evaluated across active + backed-up Engine versions, with two-axis [ The Nexus | Edge | Local ] + status badges, strict Tier-0 The Nexus sync privacy, and local Break-Up / Restore Grouping) via zero-copy OS symlinks and secondary install_routes, rescues untracked files dropped into live Mods/ directories before deployment, and deduplicates stray root config copies back into their owning mod subfolders.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "proto_d2_r2",
              "icon": "science",
              "title": "Patch Fire Drill",
              "desc": "Evaluates Saved Blueprints against any game version with 1-to-1 deduplicated Artifact parity, multi-pass Atomic Logic & dependency checks, family/twin coupling, local Auto-Swap Ready matching, 1-click Get Dependency links, and 1-click Clone Ready.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "proto_d2_r3",
              "icon": "history",
              "title": "Echo Archive",
              "desc": "Archives every installed module binary from Version #1 using zero-extra-byte OS hardlinks inside Backups/Mods/, supporting Keep Multiple vs. Keep One, automatic game-version Auto-Swap, and whole-family Suite Revision Matrix rollbacks.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "proto_d2_r4",
              "icon": "devices",
              "title": "Beam to Rig",
              "desc": "Concurrent GZIP + AES-256-GCM Zero-PII Personal Rig transfers (10 MB citizen_staging_queue), paired with Public/Unlisted/Private Blueprint Sync, settled SHA-256 self-healing, Pocket Radar mobile monitoring, and Jump Gate command navigation.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "proto_d2_r5",
              "icon": "cloud_done",
              "title": "Edge Pulse",
              "desc": "Polls creator .sanctuary.manifest.json, .sanctuary.override.json, and multi-mod catalog.json endpoints concurrently in Rust with ETag / If-Modified-Since 304 caching, previous_hashes lineage rollover, 6-provider Edge Direct Push, and HTTPS SSRF protection.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "proto_d2_r6",
              "icon": "cloud_download",
              "title": "Browser Autoloader",
              "desc": "Enforces Verified-Mason-Only Automated Direct CDN Downloads (canUseAutomatedDirectDownload + SHA-256 + mirrors[] failover) while routing unverified/unlinked The Nexus entries strictly to creator landing pages through the Two-Stage Download Intercept Queue (Auto-Download Review -> Batched Guided Browser Stepper inside the embedded Side Browser -> Final Keep/Disregard Summary), alongside tri-OS Deep Links (sanctuary://, nxm://, ror2mm://, curseforge://) and an optional hardware-sealed local DPAPI BYO-API-Key Broker.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "proto_d2_r7",
              "icon": "tune",
              "title": "Live-Wire Workbench",
              "desc": "2-column 60 FPS Visual Config Editor (.sanctuary.template.json + lossless INI/TOML/YAML/XML/JSONC round-trips) with bidirectional [In-Game Engine Edit] Live-Wire Diff timelines, paired with Mason Workshop's 3-Tab Artifacts Hub (Overview | Artifacts | Registry Pending-Only Sandbox, The Nexus, and Static Edge lanes + Metadata-Only Static Edge sync) and 3-Tab Reports Hub (Overview | Bug Reports | Issues with 1-click Groundhog Blueprint repro cloning).",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "proto_d2_r8",
              "icon": "rule_folder",
              "title": "The Quartermaster",
              "desc": "Guided .fomod (ModuleConfig.xml UTF-8/UTF-16LE, <gameDependency>/<fommDependency>) & BAIN subpackage wizard supporting nested roots and non-destructive reconfiguration without re-downloading.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "proto_d2_r9",
              "icon": "swap_horiz",
              "title": "The Rosetta Protocol",
              "desc": "Cross-platform modlist translator compiling Modrinth .mrpack, CurseForge manifest.json, Nexus collection.json, and .wabbajack archives into deterministic .sanctuary-blueprint.lock.json 1-click parallel hydration plans with BSDiff/xdelta binary patching.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "proto_d2_r10",
              "icon": "cloud_off",
              "title": "Cloud-Sync Folder Sentinel",
              "desc": "Monitors Vault, Staging, and target save/mod roots for active OneDrive, Dropbox, iCloud Drive, or Google Drive reparse locks and warns before symlink/hardlink projection can corrupt data.",
              "pending": false,
              "roadmapStatus": "completed"
            }
          ]
        },
        {
          "id": "proto_d3",
          "icon": "radar",
          "overline": "DOMAIN 3 • 9 PROTOCOLS",
          "badge": "DOMAIN 3",
          "title": "Load Order, Atomic Logic & Sandbox Protocols (9 Protocols)",
          "footerMeta": "DOMAIN 3 • 9 PROTOCOLS",
          "desc": "Topological priority compilation, pluggable conflict analysis, exclusive slot alerts, twin cohesion, dependency cascades, save-airgapped testing, and hardlink snapshots.",
          "subCards": [
            {
              "id": "proto_d3_r1",
              "icon": "layers",
              "title": "Priority Compiler",
              "desc": "Compiles deployment priority across folder_priority, manifest_list, numeric_prefix, and timestamp strategies with topological sorting, strategy-aware tiers, scoped scans, and 1-click DFS cycle resolution.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "proto_d3_r2",
              "icon": "radar",
              "title": "Deterministic Conflict Radar",
              "desc": "Eliminates heuristic binary/XML guesswork, evaluating strictly Authoritative Rules (Exclusive Slots, .sanctuary.manifest.json, and verified Spoke logical_conflicts), Exact Physical/VFS File Path Overwrites, and True SHA-256 / Multi-Version Duplicates across S5–S1 lanes with frame-0 stale-while-revalidate persistence and Card-Select + Confirm resolution (deliberately trading noisy sub-file binary-chunk guessing for zero false positives, while surfacing internal record clashes via creator manifests, Spoke rules, and Groundhog Sandbox testing).",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "proto_d3_r3",
              "icon": "filter_1",
              "title": "The Highlander Rule",
              "desc": "Enforces mutually exclusive slots (highlander_group_id & atomic_logic.highlander_group) with explicit Swap / Keep Both / Cancel prompts—never silently evicting equipped Artifacts—and routes intentional co-equips to Conflict Radar at Severity 3.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "proto_d3_r4",
              "icon": "join_inner",
              "title": "Nuclear Family Cohesion",
              "desc": "Automatically couples multi-module sibling files across the same suite folder so enabling, disabling, hot-swapping, or cloning never splits critical frameworks from their runtime companions.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "proto_d3_r5",
              "icon": "delete_sweep",
              "title": "Deep Yeet",
              "desc": "Performs complete lifecycle teardown across active symlinks, secondary install_routes, isolated Vault/Mods/ archives, override rules, and active Blueprints without stranding orphaned files.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "proto_d3_r6",
              "icon": "science",
              "title": "Groundhog Sandbox",
              "desc": "Pairs SanctuarySaveVault externalized Save Doctor Golden Baselines with Homestead Save Airgap isolation, ephemeral per-process in-memory Ed25519 Homestead attestation keys (no persistent lab_attestation_ed25519_v2.json machine key on disk) and redacted save_checkpoint_verified tokens, Stage 4 magic-byte corruption auditing, 1v1 conflict pairing, passive 4-stage launch timing, Crash Autopsy log matching, and automatic post-test save rewind.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "proto_d3_r7",
              "icon": "history",
              "title": "Time Capsule",
              "desc": "Multi-threaded rayon delta-math and zero-copy OS hardlink pointer indexing across Engine Core (pink — instant version pointer swaps without redownloading patches, keeping shared files writable for launchers and automatically excluding deployed mods) and World State (purple — strictly additive save slot restoration and delta-aware cap pruning).",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "proto_d3_r8",
              "icon": "vpn_key",
              "title": "Creator Airlock",
              "desc": "Save-airgapped external modding tool runner inside Homestead Lab launching authoring suites (via host or Steam Proton) without risking live player saves (distinct from the in-app Open Mason Workshop).",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "proto_d3_r9",
              "icon": "medical_services",
              "title": "Save Doctor",
              "desc": "Records per-save mod DNA manifests (.sanctuary-save-manifest.json) and performs sub-second pre-launch checks paired with SQLite <10ms Crash Autopsy exception correlation.",
              "pending": false,
              "roadmapStatus": "completed"
            }
          ]
        },
        {
          "id": "proto_d4",
          "icon": "shield",
          "overline": "DOMAIN 4 • 8 PROTOCOLS",
          "badge": "DOMAIN 4",
          "title": "Zero-Knowledge Security, DMCA & Shield Protocols (8 Protocols)",
          "footerMeta": "DOMAIN 4 • 8 PROTOCOLS",
          "desc": "Zero-knowledge cryptography, cross-device alert deduplication, PII scrubbing, Tier 8 malware lockdown, Tier 7 Federal REPORT Act 1-Year Vault, Tier 6 TAKE IT DOWN 48h hash scrub, Tier 5 DMCA Safe Harbor, Tiers 1–4 FCL gates, patch shields, and bidirectional Nuclear Override.",
          "subCards": [
            {
              "id": "proto_d4_r1",
              "icon": "passkey",
              "title": "Zero-Knowledge Seal",
              "desc": "Hardware-bound FIDO2 Passkey & TOTP Vault (12-Hour Device Seal, Apple Touch ID, Windows Hello, and Live Companion Passkey Handshake via W3C Web Push) paired with 600,000-iteration PBKDF2-SHA256 password/email blinding and per-tier RBAC without storing biometric PII on remote servers.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "proto_d4_r2",
              "icon": "notifications_off",
              "title": "Echo Suppressor",
              "desc": "Suppresses repetitive startup banners, already-read announcement popups, and redundant system alerts across multi-rig desktop and PWA sessions via Zero-PII AES-256-GCM state sync (notification_state_sync) with per-Spoke muting (Pocket Radar sync defaults strict opt-in OFF).",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "proto_d4_r3",
              "icon": "cleaning_services",
              "title": "Ghost Scrubber",
              "desc": "Multi-OS Zero-PII sanitizer stripping usernames, filesystem home paths, <memdump> RAM blobs, hardware IDs, IP addresses, and machine tokens strictly in-memory on read (with UTC hour-bucketed YYYY-MM-DDTHH:00Z & coarse viewport-class ticket diagnostics), paired with 15-minute auth.sessions IP/UA scrubbers and 90-day closed keeper_tickets / keeper_email_dispatches retention watchdogs (internal_execute_zero_pii_retention_sweep & execute_spoke_statutory_and_retention_watchdog).",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "proto_d4_r4",
              "icon": "gpp_bad",
              "title": "Bytecode Hound Dual-Tier Heuristics",
              "desc": "Merges Keepers Core (keeper_heuristic_signatures) and community Spoke (heuristic_signatures) regexes with Zlib/Zstd decompression and terminal extension anti-masquerading to inspect archives, scripts, .pyc bytecode, and native plugins.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "proto_d4_r5",
              "icon": "visibility_off",
              "title": "Zero-Choice Lockdown (Tier 8 Malware ONLY)",
              "desc": "Enforces instant OS workspace lock and isolated Move-mode Quarantine strictly whenever Compliance Tier 8 (Confirmed Malware) triggers Bytecode Hound v4 or SHA-256 blacklists (compliance_tier = 8), requiring explicit Citizen confirmation for zero-fill Secure Shred (Tiers 1–7 never inspect, quarantine, or delete local Citizen files).",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "proto_d4_r6",
              "icon": "warning",
              "title": "Tiered Surface Isolation & Active Blueprint Support Lock (Compliance Tiers 0–8)",
              "desc": "Restricts The Nexus, Comm-Link, Architect Console, and Community Mod Support to Tier 0 Clean (with volatile-RAM-only client compliance hash-tier caching and anti-griefing FCL Tier 1–4 Citizen flag routing via content_flags), while isolating Tiers 1–4 (FCL: Explicit, Illicit, Extreme Violence, Taboo), Tier 5 (DMCA Soft-Hide), Tier 6 (Federal TAKE IT DOWN 48h Hold + Duplicate-Hash Scrub), and Tier 7 (Federal REPORT Act Lockdown) (NOT IN (1, 2, 3, 4, 5, 6, 7) / Pending flags via has_pending_flag) from public discovery (trg_purge_flagged_hash_from_blueprints auto-strips confirmed non-Tier-0 hashes from Cloud Blueprints). Equipping Tiers 1–6 or Unknown engages a non-destructive Active Blueprint Support Lock (1-click unequip without deleting Vault files; Keeper OS Bug Reports stay open).",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "proto_d4_r7",
              "icon": "policy",
              "title": "DEFCON 1 Shield & Bidirectional Nuclear Override",
              "desc": "Evaluates active Spoke alerts, audit_logs DEFCON 1 notices, pending storefront updates, and 100% offline patch landings (Auto Backup, Alert, or Lone Wolf)—smartly skipping redundant backups if the active build was already indexed when it dropped—alongside the hidden 5-click System Preferences Nuclear Override (with direct SELECT revoked on hardware_bans across Hub & Spokes, checked solely via check_hardware_ban RPC using per-Spoke sanctuary-spoke-hwid-v2:<spokeId>:<hwidHash> domain salting, and burn-on-redeem quantized $5 bdv1_* Blind Donation Vouchers).",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "proto_d4_r8",
              "icon": "gavel",
              "title": "Statutory Tier 5 DMCA, Tier 6 TAKE IT DOWN Hour-36 Auto-Purge & Tier 7 Federal REPORT Act Vault (17 U.S.C. § 512, 47 U.S.C. § 223a & 18 U.S.C. § 2258A)",
              "desc": "Sworn DMCA (Tier 5) and Federal TAKE IT DOWN (Tier 6 + Spoke-wide duplicate SHA-256 sweep & Hour-36 Keepers Core auto-purge watchdog) filings immediately auto-soft-hide target suites (mod_relationships) under a 48h Spoke SLA (public.dmca_compliance_notices with sealed contact PII), while Tier 7 REPORT Act (18 U.S.C. § 2258A) escalations enforce strict zero tip-off and 1-year encrypted NCMEC preservation in Keepers Core (public.report_act_preservations). Zero local files are ever deleted by a Tier 5 or Tier 6 hold.",
              "pending": false,
              "roadmapStatus": "completed"
            }
          ]
        }
      ]
    }
  ],
  "_bodySig": 2297996114,
  "isActive": true
}
-->
