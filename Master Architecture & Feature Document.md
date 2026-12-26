# Sanctuary OS — Master Architecture & Feature Document

Sanctuary OS is a cross-platform (Windows, macOS & Linux / SteamOS), local-first mod operations layer, desktop middleware, and decentralized Hub-and-Spoke ecosystem built on a strict **"no asset hosting / metadata-only / offline-first / 0% platform tax"** architecture.

---

## Pillar 1: Tri-Platform Native Engine, Deck Overdrive & Liquid Glass Optics

Sanctuary OS pairs a native multi-threaded Rust systems backend with a 60+ FPS WebGL2 optical glassmorphic UI and full handheld/mobile parity:

- **Frontend Runtime (`React 19 + TypeScript + Vite + Tailwind CSS v4`):**
  - **Liquid Glass Optics (`webgl_glass_v61` / `rev_74`) & Zero-Bloat Chameleon Wallpapers:** Real-time 1:1 physical-pixel background projection (`background-attachment: fixed` parity) with crystal-clear interiors (`4px–6px` diffusion), `8px–13px` 3D Snell's Law refractive edge bevels, a dedicated `layer2` WebGL2 overlay pipeline for floating dropdowns (`.sa-dropdown-popover`) and custom Liquid Glass hovertips, concentric rounded-square geometry, translucent Chameleon `::selection` highlights, **7** `2560×1440` lossless built-in wallpapers, and content-addressed `<= 250 KB` WebP Chameleon wallpapers (`1-year` CDN cache, external HTTPS URLs, and `{Vault}/Data/Themes/` offline storage).
  - **6 Live Theme Forge Optical Sliders & Per-Space Aesthetics Matrix:** Real-time control over **Glass Opacity**, **Refractive Blur**, **Refractive Saturation**, **Rim Light Intensity**, **Specular Glare**, and **Elevation Depth**, paired with a **Per-Space `{Chameleons}` & `{Lexicons}` Assignment Matrix** (`Settings -> Appearance`) so `Keepers Core` and each mounted Spoke workspace maintain independent visual and language profiles.
  - **Jump Gate (`Ctrl+K` / `Cmd+K`), Responsive Mobile Filter Drawers & Control Capsule:** Consolidates the Active Workspace Selector, System Queues & Utilities, Notifications, **Jump Gate** command palette, and **7-Domain `{Settings}`**, alongside universal OS-wide right-click flyouts, unified **Mod Dossier** action headers, and responsive mobile filter selector pills collapsing 2+ filter tiles on `< 768px` mobile screens into a Liquid Glass Selector Pill + Portal Popover across 51+ drawers.
  - **Live System Telemetry Toast & System Log History:** Transient bottom-right Liquid Glass toast displaying live scan progress and system alerts without cluttering the bottom screen edge, opening the **System Log History** drawer on click alongside **Command Center** quick actions for Radar Sweep and `{Vault}` Lockdown.
- **Code-Switch (`Zustand` + Lexicon V2):**
  - Atomic selector subscriptions (`useShallow`), Rollup code-splitting, virtualized list/grid rendering, and AppData FS Desktop `{Blueprint}` persistence preventing `localStorage` quota exhaustion.
  - **10,000+-Key Baseline, Sparse Delta Packs & 1-Click Auto-Translate:** Static source extraction (`npm run lexicon:sync`) maintains `en-default.json` while compacting `en-sanctuary.json`, Spoke packs, and community packs into lightweight **Sparse Delta Override Packs** (persisted as sparse deltas in `localStorage` alongside a quota-resilient auth storage adapter) with O(1) memoized lookups, **21 Dynamic `{Glossary}` Tokens**, a Source-First 4-tab **Lexicon Visual Studio**, and **1-Click Neural Auto-Translate** across **28+ languages**.
- **Tri-Platform Native Desktop Engine (`Tauri v2 + Rust` — Windows, macOS & Linux / SteamOS):**
  - **The Cartographer, Binary Version Ripper & Gatekeeper Clearance:** Native builds for Windows (`SanctuaryOS.exe` with signed `tauri-plugin-updater` and 1-click cross-drive UAC symlink unlock), macOS (`.dmg` / `.app` Universal Binary with **Gatekeeper Clearance** Touch ID passkeys, Full Disk Access diagnostics, and `com.apple.quarantine` stripping), and Linux / SteamOS (`.AppImage` / `.deb` with AMD RDNA2 acceleration and **Binary Version Ripper** across PE headers, `Info.plist`, `.acf`, and `json_key`).
  - **Deck Overdrive:** Unified XWayland surface binding under Gamescope (`GDK_BACKEND=x11`), dynamic `/dev/input` + `/sys/class/hidraw` discovery with `evdev`/`joydev` deduplication and 64-byte `SteamDeckStatePacket_t` decoding, **60 FPS Chameleon Virtual Pointer**, **2D Spatial Focus**, `L1`/`R1` tab cycling, Trackpad scrolling, Steam OSK auto-summon, and Valve Proton `compatdata/<AppID>/pfx/` prefix auto-resolution across internal storage and SD cards.
  - **High-Throughput Rust I/O & Parallel CoW Pipeline:** Managed SQLite WAL connection pool (`.sanctuary_cache.db`), `rayon`-parallelized Vault DNA hashing and Copy-on-Write (`CoW`) **Time Capsule** streaming, bounded concurrent **Edge Pulse** polling, `ring::aead::AES_256_GCM` passkey storage, and **Mirror Uplink** bilateral codebase `.md` sync.

---

## Pillar 2: Hub, Spokes, Cut the Cord, Beam to Rig & Edge Pulse

Sanctuary OS eliminates centralized lock-in by separating global identity from community-owned game databases and creator-owned static manifests:

- **Core OS Hub Database (`schema_os.sql` `v13` — 32 Tables • Migrations `0001`–`0013` • Project `tpsbtaqxlczrysqqmanp`):**
  - Governed by **Keepers Core** (`29` `public` + `3` `sanctuary_internal` tables). Hosts global SSO authentication (`OWASP 600,000-iteration PBKDF2 + Bcrypt` password stretching and `600k` blinded `zk-*@blind.sanctuaryos.net` aliases with `profiles.email` permanently omitted), `user_passkeys`, client-wrapped `user_encrypted_keyrings` (`zkkr1$`), Live Companion Passkey Handshakes & phishing-proof **ECDH P-384 + HKDF-SHA-384 + AES-256-GCM Cross-Device Sign-In** (`device_login_handshakes`), non-enumerable `hardware_bans` (direct `SELECT` revoked; checked solely via boolean `check_hardware_ban` RPC; **Nuclear Override** toggles offline airgap mode bidirectionally), burn-on-redeem `donation_blind_vouchers` (`bdv1_*`), `sanctuary_games` (4-stage `launch_stage`: `keepers_only` | `staff_testing` | `live` | `hidden` + `spoke_onboarding_staff`, automatically purged by `internal_execute_zero_pii_retention_sweep()` once `live`), Split-Custody Double-Envelope `sanctuary_internal.spoke_credentials` (`HKDF-SHA256` + `AES-256-GCM` with bound AAD + Supabase Vault + Edge `SPOKE_VAULT_MASTER_KEY`), Vault-sealed `sanctuary_internal.runtime_secrets`, Core Schemas/Lexicons/Themes, `system_directives`, `keeper_system_broadcasts` (with attachable `forwardable_template` Citizen copy for Wayfinders), immutable **`dmca_compliance_notices`** (fail-closed `enc:asym2:` FIPS 203 ML-KEM-1024 + ECDH P-384 hybrid offline-key sealed PII + Hour-36 `take_it_down_36h_auto_purge` watchdog) + **`report_act_preservations`** (fail-closed `enc:asym2:` 1-year `18 U.S.C. § 2258A` NCMEC vault) + **`spoke_compliance_infractions`** SLA enforcement ledgers, `keeper_ticket_internal_notes` (with 90-day closed/resolved/rejected `keeper_tickets` contact scrubbing), self-healing two-way **Glass Emails** (`keeper-email-dispatch` with 90-day log retention), and `keeper_heuristic_signatures`.
- **Community Game Spoke Databases (`schema.sql` `v18` — 64 Tables • Migrations `0001`–`0018`) & External Airgap Mounting:**
  - 100% owned and hosted by each game community's **Wayfinder** (`61` `public` + `3` `sanctuary_internal` tables), with non-permissive RLS (`223` policies), column-level grant lockdown on `public.profiles` (`SELECT (id, username, role, role_scopes)` only for `anon`/`authenticated`; disciplinary/strike columns restricted to `service_role` / `gateway_select_spoke_profiles`), direct `SELECT` revoked on `public.hardware_bans` (`check_hardware_ban` RPC with per-Spoke `sanctuary-spoke-hwid-v2:<spokeId>:<hwidHash>` domain salting so Hub and Spoke ban tables cannot be cross-joined), social-graph enumeration protection (`mason_followers` own/gateway RLS + `get_mason_follower_count`, and `user_id` / `created_at` column-revoked from public `SELECT` on `mason_post_likes` and `dispatch_poll_votes`), `counter_shards` hot-row buffering, statement-level batched Web Push triggers (`pwa-web-push`), Spoke-owned wallpaper Storage buckets, versioned `migrations/spoke/` (`0001`–`0018`, including `inspect_spoke_database_health()` / `repair_spoke_database_health()`, `validate_spoke_application_readiness()`, `mason_signing_keys`, Homestead Telemetry deduplication, and `migrate_spoke_profile_to_blinded_uuid`), and Postgres triggers (`protect_spoke_donation_fields`) isolating community donation settings strictly to the Wayfinder. Stores **Pairwise Per-Spoke Blinded `UUIDv8`** `profiles` & pseudonymous `Citizen_<8hex>` handles (zero raw Hub UUIDs, zero Hub Citizen usernames, and zero plaintext email storage; domain-scoped `role_scopes`), `sanctuary_schemas` (`live` Stable vs. role-gated `test` Beta `schema_slot` channels), DB-driven `public.taxonomy` & `public.known_exception_rules`, Sparse Delta `sanctuary_lexicons`, `mods`, `mod_versions`, `flavor_groups` (**The Highlander Rule** Exclusive Slots), `masons`, `blueprints`, Verified-Mason-governed `nexus_assets` (`creation_kit` Creation Kits, `workbench_template` Config Templates, Chameleons, and Lexicons), Zero-Tattle `scout_suggestions` (`dedup_blind_tag` blind HMAC deduplication with zero `submitter_id` user UUIDs), anti-griefing `content_flags`, `sanctuary_tickets` + `sanctuary_ticket_internal_notes` (multi-specialist routing), `citizen_staging_queue` (`10 MB` GZIP + AES-256-GCM **Beam to Rig** sync; **Pocket Radar** sync defaults strict **opt-in OFF**), and `sanctuary_internal.spoke_relink_commitments`. Citizens can also mount independent **External & Standalone Communities** side-by-side in **Standalone Airgap Mode** (`sanctuary_external_spokes_v1`, origin-isolated `HKDF-SHA-384` Sovereign Login, and persistent `EXTERNAL • UNVERIFIED SERVER` TitleBar shields).
- **Cut the Cord, Cross-Domain Audit Unlinkability, `SRK1` Relink & Zero-Conflict Forking (`sanctuary.fork.json`):**
  - Supports modern Supabase `sb_publishable_*` and `sb_secret_*` opaque keys, **Pairwise Per-Spoke Blinded UUIDs (`UUIDv8`)** via `HKDF-SHA256` + `HMAC-SHA256` (`SPOKE_VAULT_MASTER_KEY`), cross-domain `writeDualAuditLog` mirror `actor_id` nullification (preventing Hub/Spoke `audit_logs` timestamp joins), sub-second Elevated Hub loading via `spoke_query_batch` + microtask coalescing, high-friction **`"CUT THE CORD"`** bilateral severance (with Spoke-local `execute_spoke_statutory_and_retention_watchdog()` continuing 15-minute `auth.sessions` IP/UA scrubbing, 90-day `keeper_email_dispatches` purges, & Hour-36 TAKE IT DOWN sweeps), and **Cryptographic `SRK1` Spoke Relink Commitments** (`SRK1.<spoke_profile_uuid>.<relink_secret>`, plus Verified Mason Ed25519 / Static Edge Manifest self-service recovery) so returning Citizens safely claim legacy profiles on severed Spin-Off forks without username hijacking. Configure `sanctuary-os/sanctuary.fork.json` + `npm run fork:configure` (`scripts/configure-fork.mjs`) for zero-merge-conflict Standalone or Federation builds without editing tracked source files.
- **Sovereign Covenants, Burn-on-Redeem Blind Vouchers, Edge Pulse, Verified Direct CDN & Two-Stage Download Queue:**
  - `0%` platform cut across Mason and Partner Spoke donations (quantized `+30 days` Global Dev Builds per `$5` donated via atomic `DELETE ... RETURNING` burn-on-redeem **Blind Donation Vouchers `bdv1_*`** with UTC-day-bucketed `created_at` / `expires_at` / `dev_build_until`, zero `tx_hash`, zero `user_id` webhook fallback, and zero odd-cent remainders), itemized **Monthly Cost vs. Spending Reports** with automatic carryover ledgers, concurrent Rust **Edge Pulse** polling (across `.sanctuary.manifest.json`, `.sanctuary.override.json`, and `.sanctuary.catalog.json` with `ETag` / `304` caching, Metadata-Only Static Edge live resyncs, FIDO2-attested Ed25519 Mod Lineage & multi-host **Edge Direct Push** across R2/S3/B2, GitHub/Codeberg/Gitea Releases, GitLab, Neocities, WebDAV, and Local Folders), **Verified-`{Mason}`-Only Automated Direct HTTPS / Multi-Mirror (`mirrors[]`) CDN** SHA-256 transfers (`canUseAutomatedDirectDownload`, routing unverified/unlinked `{Nexus}` entries strictly to creator landing pages via the **Two-Stage Download Intercept Queue**: `Auto-Download Review` -> `Batched Guided Browser Stepper` -> `Final Keep/Disregard Summary`), tri-OS **Deep Links** (`sanctuary://`, `sanctuary-uplink://`, and opt-in `nxm://`, `ror2mm://`, `curseforge://`), and an optional hardware-sealed local DPAPI **BYO-API-Key Broker**.

---

## Pillar 3: Universal Master Schema, Differential VFS & Groundhog Sandbox

Sanctuary OS is 100% engine- and format-agnostic across Rust, TypeScript, Edge Functions, and SQL:

- **Universal Master Schema (`27` Presets), 5-Tab `{Vault}`, Universal `DLC Manager` & Sovereign Creator Toolchain:**
  - **27 Engine Presets** and **Schema Forge** (5-Tab Visual Editor adding Spoke **Creation Rules**) supporting multi-folder asset tree preservation (`preserve_auxiliary_assets`), `archive_containers`, universal schema-driven **`DLC Manager`** (`GameSchema.launch_args_dlc_mask_template`, two-panel card UI, and `Required DLC` `{Vault}` filtering), **5-Tab `{Vault}`** (`Overview` | `{Vault}` | `In {Blueprint}` | `Not Equipped` | `Archives` evaluated across active + backed-up Engine versions, with two-axis `[ {Nexus} | Edge | Local ]` + operational status badges, strict Tier-0 `{Nexus}` sync privacy, bidirectional Twin Atomic Logic & Folder Yeet Cascades, and local Break-Up / Restore Grouping), **`{Mason} Workshop` 3-Tab `{Mods}` Hub** (`Overview` | `{Mods}` | `Registry` Pending-Only `Sandbox`, `{Nexus}`, and `Static Edge` lanes + Metadata-Only Static Edge sync) & **3-Tab `Reports` Hub** (`Overview` | `Bug Reports` | `Issues` with 1-click Groundhog `{Blueprint}` repro cloning), `runtime_output_capture` (`Overwrite`), `ini_mutations`, `profile_isolated_dirs`, `post_deploy_hooks`, structured `load_order` XML/manifest templates, secondary `install_routes`, `editable_config_formats`, **100% Offline RIP Build Fingerprinting** (`rip1:<16-hex>` across PE headers, `Info.plist`, Xbox `MicrosoftGame.config` / `AppxManifest.xml`, GOG, Epic, and Steam `.acf` manifests), **Priority Compiler** with `Lock Manual Order` & external **LOOT** YAML/CRC32 rules, differential Rayon VFS deployment (`Cloud-Sync Folder Sentinel` guards against OneDrive/Dropbox/iCloud/GDrive reparse locks), **100% Deterministic Zero-Guesswork Conflict Radar**, and the 4-phase **Sovereign Creator Toolchain** (`authoring_codecs`, `table_struct_schemas`, `texture_audio_profiles`, `mesh_rig_adapters`, and Two-Tier **Community Creation Kits**).
- **Patch Fire Drill, 3-Mode Sync & The Highlander Rule:**
  - **Patch Fire Drill:** Evaluates every `{Blueprint}` against any target game build with 1-to-1 deduplicated `{Mod}` count parity, multi-pass Atomic Logic & transitive dependency checks, **Nuclear Family Cohesion** folder coupling, `Auto-Swap Ready` local version matching, 1-click **Get Dependency** acquisition, diagnostics, and 1-click **Clone Ready**.
  - **The Highlander Rule & Swap Alerts:** Pairs `mods.highlander_group_id` and Static Edge `atomic_logic.highlander_group` rules with explicit **Swap / Keep Both / Cancel** prompts across `{Vault}` cards and **Mod Dossier** drawers—never silently evicting equipped `{Mods}`.
  - **3-Mode `{Blueprint}` Sync, Zero-Copy Exodus & Beam to Rig:** `Public`, `Unlisted`, and `Private` visibility modes, settled post-scan SHA-256 ghost healing, non-blocking **Zero-Copy Exodus** Vault migration, and concurrent Web Streams **Beam to Rig** transfers.
- **Groundhog Sandbox, Save Doctor, Time Capsule & Live-Wire Workbench:**
  - **Groundhog Sandbox, Per-Blueprint Save-Locking & Save Doctor:** Externalized `SanctuarySaveVault` + immortal `{Vault}` Save Mirror, schema-driven per-`{Blueprint}` co-save slot isolation (`BlueprintSaveLockSidePanel` outside live user-data folders with `_unlocked_baseline` restoration and 1-click Save-Locked Fire Drill Clones), read-only **Golden Baseline** test save + disposable working copy per run with Stage 4 magic-byte corruption auditing and automatic teardown rewind, **Homestead Save Airgap**, 100% passive anti-cheat-safe 4-stage verification, synthesized native PCM chimes, **Crash Autopsy** live log capture, 2-column **Active Test Bench**, and pinned **Known Errors**.
  - **Time Capsule, Echo Archive & Deep Yeet:** Multi-threaded `rayon` delta-math & zero-copy OS hardlink pointer indexing (`Engine Core` instant version pointer swaps without redownloading patches, `World State` strictly additive save restoration, and zero-byte hardlink **Echo Archive** `Backups/Mods/` with Suite Revision Matrix rollbacks), delta-aware cap pruning, build-aware **DEFCON 1 Shield** (automatically skips already-indexed builds and prompts post-update pointer indexing), and complete **Deep Yeet** teardown.
  - **Live-Wire Workbench & 7-Domain `{Settings}`:** 60 FPS 2-column Visual Config Editor (`.sanctuary.template.json` + native INI/TOML/YAML/XML/JSON), bidirectional **Live-Wire Diff** Timeline, and 7-domain `{Settings}` with Per-Spoke Notification Muting and split `ON:` / `OFF:` toggle guides.

---

## Pillar 4: Gatekeeper Clearance, Zero-Knowledge Seal & Zero-Choice Lockdown

Security and operational governance are enforced across 6 clearance tiers, sub-second Command Hubs, and hardware-backed cryptographic gates:

- **6-Tier Clearance Hierarchy & Strict Role Boundaries (`Compliance Tiers 0–8`):** Decouples Game Spoke roles from Global Hub clearances across 6 operational tiers:
  1. **Tier 1 — Citizen (`citizen`):** Full access to all 9 Citizen modules, inherited local **Open Mason Workshop** (`Sandbox`, `Mason IDE`, `3-Tile Artifact Studio`, `Theme Forge`, **Edge Direct Push**), local JSON export/import, Cloud `{Blueprint}` sharing (`Public` / `Unlisted` / `Private`), and Zero-Tattle Scout Queue submissions (plus Homestead Lab's **Creator Airlock** for external-tool save isolation).
  2. **Tier 2 — Verified Mason (`mason` / `isVerifiedMason`):** Direct `{Nexus}` publishing for `{Mods}`, `{Lexicons}`, `{Chameleons}`, and `Workbench Templates`, Verified Mason Queue fast-lane, Public Mason Profile showcase, in-app DMCA `§ 512(g)(3)` Counter-Notices & FCL Compliance Appeals, and 0%-cut Supporter Bridge (Tier 0 public; FCL Tiers 1–4 self-hosted via Edge Pulse).
  3. **Tier 3 — Architect (`architect` — Strict Tier 0 Isolation):** **Public Verified** (Tier 0) Registry curation (`Stable` telemetry, atomic logic, conflict rules, **Crash Autopsy** Known Error rules, live **Workbench Template Previews**), Scout & `{Mason}` Queue triage, and exclusive **`Claimed`** Citizen Support Desk queues—routing FCL Tiers 1–4 flags into `Oversight > Compliance` as **`Pending`**.
  4. **Tier 4 — Oversight (`oversight`):** Spoke Heuristic Signatures, **`Pending` FCL Tiers 1–4 Compliance confirmation & appeal review** (`purge_flagged_hash_from_blueprints` strips Cloud `{Blueprints}` once confirmed), **Tier 5 DMCA (`17 U.S.C. § 512`) & Tier 6 Federal TAKE IT DOWN (`47 U.S.C. § 223a` 48h NCII/Deepfake) statutory triage**, **Tier 7 Federal REPORT Act (`18 U.S.C. § 2258A`)** zero-tip-off escalations, & **Tier 8 Malware Zero-Choice Lockdown** blacklisting, **DEFCON 1 Shield** lockdowns, Game/DLC patch registration, **`Mass Update`** batch sweeps (`Oversight`-only), **Mason Linker**, read/export-only Audit Log review, and Spoke Identity Matrix governance (up to Architect).
  5. **Tier 5 — Wayfinder (`wayfinder`):** Full Spoke Sovereignty (`Spoke Control` & `Spoke Aesthetics`), **Schema Forge** & **Code-Switch**, Identity Matrix up to Wayfinder (with mandatory demotion safeguard reasons), Partner Spoke `48h` DMCA & TAKE IT DOWN compliance SLA governance, 100% isolated Non-Custodial Community Donations, and unilateral **Cut the Cord** severance.
  6. **Tier 6 — Keeper (`keeper` on Core Hub):** Global OS Hub governance, Partner Spoke onboarding & `is_keepers_only` dev-node cloaking, Core Heuristics, Keepers Core Default Schema, Global Lexicons/Chameleons, **Mirror Uplink** + `Push .md Live`, immutable `dmca_compliance_notices` + `report_act_preservations` (`1-year` encrypted vault) + `spoke_compliance_infractions` ledgers, and Global Audit Logs—strictly isolated from Partner Spoke operations beyond statutory/compliance oversight and severance.
- **Sub-Second Landing-Page Command Screens, Mini Command `Overview`s & `2x3` Hub Metrics:**
  - All 5 Elevated Hubs load in under a second via batch-coalesced queries (`spoke_query_batch`) and warm hub caching, opening to full-coverage landing-page overviews and 29 module-level Mini Command `Overview` screens (`Needs Attention` + `Command Operations`) with section-jump headers, direct in-drawer workflows, and right-rail `2x3` Hub Metrics.
- **Zero-Knowledge Seal, Ghost Scrubber & Zero-Choice Lockdown (`Tier 8 Malware ONLY`):**
  - 12-hour Device-Bound Passkey Seal (`sanctuary_passkey_seal_v2`), **Gatekeeper Clearance** Touch ID, Live Phone/PC Companion Passkey Handshake via de-linked W3C Web Push, strict opt-in OFF defaults for Lab cloud certificates (`_lab_cert_proof` signed by an ephemeral per-process in-memory Ed25519 key with redacted `save_checkpoint_verified` tokens and zero persistent `lab_attestation_ed25519_v2.json` key on disk) and Pocket Radar companion sync, volatile-RAM-only client compliance hash-tier caching, multi-OS **Ghost Scrubber** in-memory PII & `<memdump>` RAM sanitization (with UTC hour-bucketed `YYYY-MM-DDTHH:00Z` & coarse viewport-class ticket diagnostics), and **Bytecode Hound v4** triggering **Zero-Choice Lockdown** strictly on **Compliance Tier `8` (Confirmed Malware) ONLY** (`Tiers 1–7` never inspect, quarantine, or delete local Citizen files) with Citizen-signed **Secure Shred**.

<!-- SANCTUARY_DIRECTIVE_BUILDER_JSON:
{
  "slug": "master_architecture",
  "_schemaVersion": 89,
  "title": "Master Architecture & Feature Document",
  "summary": "Sanctuary OS is a cross-platform (Windows, macOS & Linux / SteamOS), local-first mod operations layer, desktop middleware, and decentralized Hub-and-Spoke ecosystem built on a strict \"no asset hosting / metadata-only / offline-first / 0% platform tax\" architecture.",
  "tabs": [
    {
      "id": "p1",
      "icon": "memory",
      "label": "PILLAR 1",
      "value": "Core & Glass",
      "cards": [
        {
          "id": "arch_p1",
          "icon": "memory",
          "overline": "Architecture Pillar 1 • Core Engine, Optics & Studios",
          "badge": "Online",
          "title": "Tri-Platform Native Engine, Deck Overdrive & Liquid Glass Optics",
          "footerMeta": "Tauri v2 • React 19 • Liquid Glass Optics • Win, Mac & Linux / SteamOS",
          "desc": "Sanctuary OS pairs a native multi-threaded Rust systems backend with a 60+ FPS WebGL2 optical glassmorphic UI and full handheld/mobile parity.",
          "subCards": [
            {
              "id": "arch_p1_c_1",
              "icon": "check_circle",
              "title": "Frontend Runtime (React 19 + TypeScript + Vite + Tailwind CSS v4)",
              "desc": "Liquid Glass Optics (webgl_glass_v61 / rev_74) & Zero-Bloat Chameleon Wallpapers: Real-time 1:1 physical-pixel background projection (background-attachment: fixed parity) with crystal-clear interiors (4px–6px diffusion), 8px–13px 3D Snell's Law refractive edge bevels, a dedicated layer2 WebGL2 overlay pipeline for floating dropdowns (.sa-dropdown-popover) and custom Liquid Glass hovertips, concentric rounded-square geometry, translucent Chameleon ::selection highlights, 7 2560×1440 lossless built-in wallpapers, and content-addressed <= 250 KB WebP Chameleon wallpapers (1-year CDN cache, external HTTPS URLs, and Vault/Data/Themes/ offline storage). 6 Live Theme Forge Optical Sliders & Per-Space Aesthetics Matrix: Real-time control over Glass Opacity, Refractive Blur, Refractive Saturation, Rim Light Intensity, Specular Glare, and Elevation Depth, paired with a Per-Space Chameleons & Lexicons Assignment Matrix (Settings -> Appearance) so Keepers Core and each mounted Spoke workspace maintain independent visual and language profiles. Jump Gate (Ctrl+K / Cmd+K), Responsive Mobile Filter Drawers & Control Capsule: Consolidates the Active Workspace Selector, System Queues & Utilities, Notifications, Jump Gate command palette, and 7-Domain System Preferences, alongside universal OS-wide right-click flyouts, unified Mod Dossier action headers, and responsive mobile filter selector pills collapsing 2+ filter tiles on < 768px mobile screens into a Liquid Glass Selector Pill + Portal Popover across 51+ drawers. Live System Telemetry Toast & System Log History: Transient bottom-right Liquid Glass toast displaying live scan progress and system alerts without cluttering the bottom screen edge, opening the System Log History drawer on click alongside Command Center quick actions for Radar Sweep and Vault Lockdown.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "arch_p1_c4",
              "icon": "translate",
              "title": "Code-Switch (Zustand + Lexicon V2)",
              "desc": "Atomic selector subscriptions (useShallow), Rollup code-splitting, virtualized list/grid rendering, and AppData FS Desktop Blueprint persistence preventing localStorage quota exhaustion. 10,000+-Key Baseline, Sparse Delta Packs & 1-Click Auto-Translate: Static source extraction (npm run lexicon:sync) maintains en-default.json while compacting en-sanctuary.json, Spoke packs, and community packs into lightweight Sparse Delta Override Packs (persisted as sparse deltas in localStorage alongside a quota-resilient auth storage adapter) with O(1) memoized lookups, 21 Dynamic Glossary Tokens, a Source-First 4-tab Lexicon Visual Studio, and 1-Click Neural Auto-Translate across 28+ languages.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "arch_p1_c_3",
              "icon": "check_circle",
              "title": "Tri-Platform Native Desktop Engine (Tauri v2 + Rust — Windows, macOS & Linux / SteamOS)",
              "desc": "The Cartographer, Binary Version Ripper & Gatekeeper Clearance: Native builds for Windows (SanctuaryOS.exe with signed tauri-plugin-updater and 1-click cross-drive UAC symlink unlock), macOS (.dmg / .app Universal Binary with Gatekeeper Clearance Touch ID passkeys, Full Disk Access diagnostics, and com.apple.quarantine stripping), and Linux / SteamOS (.AppImage / .deb with AMD RDNA2 acceleration and Binary Version Ripper across PE headers, Info.plist, .acf, and json_key). Deck Overdrive: Unified XWayland surface binding under Gamescope (GDK_BACKEND=x11), dynamic /dev/input + /sys/class/hidraw discovery with evdev/joydev deduplication and 64-byte SteamDeckStatePacket_t decoding, 60 FPS Chameleon Virtual Pointer, 2D Spatial Focus, L1/R1 tab cycling, Trackpad scrolling, Steam OSK auto-summon, and Valve Proton compatdata/<AppID>/pfx/ prefix auto-resolution across internal storage and SD cards. High-Throughput Rust I/O & Parallel CoW Pipeline: Managed SQLite WAL connection pool (.sanctuary_cache.db), rayon-parallelized Vault DNA hashing and Copy-on-Write (CoW) Time Capsule streaming, bounded concurrent Edge Pulse polling, ring::aead::AES_256_GCM passkey storage, and Mirror Uplink bilateral codebase .md sync.",
              "pending": false,
              "roadmapStatus": "completed"
            }
          ]
        }
      ]
    },
    {
      "id": "p2",
      "icon": "hub",
      "label": "PILLAR 2",
      "value": "Hub & Spokes",
      "cards": [
        {
          "id": "arch_p2",
          "icon": "hub",
          "overline": "Architecture Pillar 2 • Federation, Sync & Static Edge",
          "badge": "Online",
          "title": "Hub, Spokes, Cut the Cord, Beam to Rig & Edge Pulse",
          "footerMeta": "schema_os.sql • schema.sql • Edge Pulse • Mirror Uplink",
          "desc": "Sanctuary OS eliminates centralized lock-in by separating global identity from community-owned game databases and creator-owned static manifests.",
          "subCards": [
            {
              "id": "arch_p2_c1",
              "icon": "hub",
              "title": "Core OS Hub Database (schema_os.sql v13 — 32 Tables • Migrations 0001–0013 • Project tpsbtaqxlczrysqqmanp)",
              "desc": "Governed by Keepers Core (29 public + 3 sanctuary_internal tables). Hosts global SSO authentication (OWASP 600,000-iteration PBKDF2 + Bcrypt password stretching and 600k blinded zk-*@blind.sanctuaryos.net aliases with profiles.email permanently omitted), user_passkeys, client-wrapped user_encrypted_keyrings (zkkr1$), Live Companion Passkey Handshakes & phishing-proof ECDH P-384 + HKDF-SHA-384 + AES-256-GCM Cross-Device Sign-In (device_login_handshakes), non-enumerable hardware_bans (direct SELECT revoked; checked solely via boolean check_hardware_ban RPC; Nuclear Override toggles offline airgap mode bidirectionally), burn-on-redeem donation_blind_vouchers (bdv1_*), sanctuary_games (4-stage launch_stage: keepers_only | staff_testing | live | hidden + spoke_onboarding_staff, automatically purged by internal_execute_zero_pii_retention_sweep() once live), Split-Custody Double-Envelope sanctuary_internal.spoke_credentials (HKDF-SHA256 + AES-256-GCM with bound AAD + Supabase Vault + Edge SPOKE_VAULT_MASTER_KEY), Vault-sealed sanctuary_internal.runtime_secrets, Core Schemas/Lexicons/Themes, system_directives, keeper_system_broadcasts (with attachable forwardable_template Citizen copy for Wayfinders), immutable dmca_compliance_notices (fail-closed enc:asym2: FIPS 203 ML-KEM-1024 + ECDH P-384 hybrid offline-key sealed PII + Hour-36 take_it_down_36h_auto_purge watchdog) + report_act_preservations (fail-closed enc:asym2: 1-year 18 U.S.C. § 2258A NCMEC vault) + spoke_compliance_infractions SLA enforcement ledgers, keeper_ticket_internal_notes (with 90-day closed/resolved/rejected keeper_tickets contact scrubbing), self-healing two-way Glass Emails (keeper-email-dispatch with 90-day log retention), and keeper_heuristic_signatures.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "arch_p2_c2",
              "icon": "sync",
              "title": "Community Game Spoke Databases (schema.sql v18 — 64 Tables • Migrations 0001–0018) & External Airgap Mounting",
              "desc": "100% owned and hosted by each game community's Wayfinder (61 public + 3 sanctuary_internal tables), with non-permissive RLS (223 policies), column-level grant lockdown on public.profiles (SELECT (id, username, role, role_scopes) only for anon/authenticated; disciplinary/strike columns restricted to service_role / gateway_select_spoke_profiles), direct SELECT revoked on public.hardware_bans (check_hardware_ban RPC with per-Spoke sanctuary-spoke-hwid-v2:<spokeId>:<hwidHash> domain salting so Hub and Spoke ban tables cannot be cross-joined), social-graph enumeration protection (mason_followers own/gateway RLS + get_mason_follower_count, and user_id / created_at column-revoked from public SELECT on mason_post_likes and dispatch_poll_votes), counter_shards hot-row buffering, statement-level batched Web Push triggers (pwa-web-push), Spoke-owned wallpaper Storage buckets, versioned migrations/spoke/ (0001–0018, including inspect_spoke_database_health() / repair_spoke_database_health(), validate_spoke_application_readiness(), mason_signing_keys, Homestead Telemetry deduplication, and migrate_spoke_profile_to_blinded_uuid), and Postgres triggers (protect_spoke_donation_fields) isolating community donation settings strictly to the Wayfinder. Stores Pairwise Per-Spoke Blinded UUIDv8 profiles & pseudonymous Citizen_<8hex> handles (zero raw Hub UUIDs, zero Hub Citizen usernames, and zero plaintext email storage; domain-scoped role_scopes), sanctuary_schemas (live Stable vs. role-gated test Beta schema_slot channels), DB-driven public.taxonomy & public.known_exception_rules, Sparse Delta sanctuary_lexicons, mods, mod_versions, flavor_groups (The Highlander Rule Exclusive Slots), masons, blueprints, Verified-Mason-governed nexus_assets (creation_kit Creation Kits, workbench_template Config Templates, Chameleons, and Lexicons), Zero-Tattle scout_suggestions (dedup_blind_tag blind HMAC deduplication with zero submitter_id user UUIDs), anti-griefing content_flags, sanctuary_tickets + sanctuary_ticket_internal_notes (multi-specialist routing), citizen_staging_queue (10 MB GZIP + AES-256-GCM Beam to Rig sync; Pocket Radar sync defaults strict opt-in OFF), and sanctuary_internal.spoke_relink_commitments. Citizens can also mount independent External & Standalone Communities side-by-side in Standalone Airgap Mode (sanctuary_external_spokes_v1, origin-isolated HKDF-SHA-384 Sovereign Login, and persistent EXTERNAL • UNVERIFIED SERVER TitleBar shields).",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "arch_p2_c3",
              "icon": "cloud_done",
              "title": "Cut the Cord, Cross-Domain Audit Unlinkability, SRK1 Relink & Zero-Conflict Forking (sanctuary.fork.json)",
              "desc": "Supports modern Supabase sb_publishable_* and sb_secret_* opaque keys, Pairwise Per-Spoke Blinded UUIDs (UUIDv8) via HKDF-SHA256 + HMAC-SHA256 (SPOKE_VAULT_MASTER_KEY), cross-domain writeDualAuditLog mirror actor_id nullification (preventing Hub/Spoke audit_logs timestamp joins), sub-second Elevated Hub loading via spoke_query_batch + microtask coalescing, high-friction \"CUT THE CORD\" bilateral severance (with Spoke-local execute_spoke_statutory_and_retention_watchdog() continuing 15-minute auth.sessions IP/UA scrubbing, 90-day keeper_email_dispatches purges, & Hour-36 TAKE IT DOWN sweeps), and Cryptographic SRK1 Spoke Relink Commitments (SRK1.<spoke_profile_uuid>.<relink_secret>, plus Verified Mason Ed25519 / Static Edge Manifest self-service recovery) so returning Citizens safely claim legacy profiles on severed Spin-Off forks without username hijacking. Configure sanctuary-os/sanctuary.fork.json + npm run fork:configure (scripts/configure-fork.mjs) for zero-merge-conflict Standalone or Federation builds without editing tracked source files.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "arch_p2_c4",
              "icon": "favorite",
              "title": "Sovereign Covenants, Burn-on-Redeem Blind Vouchers, Edge Pulse, Verified Direct CDN & Two-Stage Download Queue",
              "desc": "0% platform cut across Mason and Partner Spoke donations (quantized +30 days Global Dev Builds per $5 donated via atomic DELETE ... RETURNING burn-on-redeem **Blind Donation Vouchers bdv1_* with UTC-day-bucketed created_at / expires_at / dev_build_until, zero tx_hash, zero user_id webhook fallback, and zero odd-cent remainders), itemized Monthly Cost vs. Spending Reports with automatic carryover ledgers, concurrent Rust Edge Pulse polling (across .sanctuary.manifest.json, .sanctuary.override.json, and .sanctuary.catalog.json with ETag / 304 caching, Metadata-Only Static Edge live resyncs, FIDO2-attested Ed25519 Mod Lineage & multi-host Edge Direct Push across R2/S3/B2, GitHub/Codeberg/Gitea Releases, GitLab, Neocities, WebDAV, and Local Folders), Verified-Mason-Only Automated Direct HTTPS / Multi-Mirror (mirrors[]) CDN SHA-256 transfers (canUseAutomatedDirectDownload, routing unverified/unlinked The Nexus entries strictly to creator landing pages via the Two-Stage Download Intercept Queue: Auto-Download Review -> Batched Guided Browser Stepper -> Final Keep/Disregard Summary), tri-OS Deep Links (sanctuary://, sanctuary-uplink://, and opt-in nxm://, ror2mm://, curseforge://), and an optional hardware-sealed local DPAPI BYO-API-Key Broker**.",
              "pending": false,
              "roadmapStatus": "completed"
            }
          ]
        }
      ]
    },
    {
      "id": "p3",
      "icon": "shield",
      "label": "PILLAR 3",
      "value": "Vault & Lab",
      "cards": [
        {
          "id": "arch_p3",
          "icon": "inventory_2",
          "overline": "Architecture Pillar 3 • Vault, Compiler & Workbench",
          "badge": "Online",
          "title": "Universal Master Schema, Differential VFS & Groundhog Sandbox",
          "footerMeta": "Symlink Airgap • Priority Compiler • Groundhog Sandbox",
          "desc": "Sanctuary OS is 100% engine- and format-agnostic across Rust, TypeScript, Edge Functions, and SQL.",
          "subCards": [
            {
              "id": "arch_p3_c_1",
              "icon": "check_circle",
              "title": "Universal Master Schema (27 Presets), 5-Tab Vault, Universal DLC Manager & Sovereign Creator Toolchain",
              "desc": "27 Engine Presets and Schema Forge (5-Tab Visual Editor adding Spoke Creation Rules) supporting multi-folder asset tree preservation (preserve_auxiliary_assets), archive_containers, universal schema-driven DLC Manager (GameSchema.launch_args_dlc_mask_template, two-panel card UI, and Required DLC Vault filtering), 5-Tab Vault (Overview | Vault | In Blueprint | Not Equipped | Archives evaluated across active + backed-up Engine versions, with two-axis [ The Nexus | Edge | Local ] + operational status badges, strict Tier-0 The Nexus sync privacy, bidirectional Twin Atomic Logic & Folder Yeet Cascades, and local Break-Up / Restore Grouping), Mason Workshop 3-Tab Artifacts Hub (Overview | Artifacts | Registry Pending-Only Sandbox, The Nexus, and Static Edge lanes + Metadata-Only Static Edge sync) & 3-Tab Reports Hub (Overview | Bug Reports | Issues with 1-click Groundhog Blueprint repro cloning), runtime_output_capture (Overwrite), ini_mutations, profile_isolated_dirs, post_deploy_hooks, structured load_order XML/manifest templates, secondary install_routes, editable_config_formats, 100% Offline RIP Build Fingerprinting (rip1:<16-hex> across PE headers, Info.plist, Xbox MicrosoftGame.config / AppxManifest.xml, GOG, Epic, and Steam .acf manifests), Priority Compiler with Lock Manual Order & external LOOT YAML/CRC32 rules, differential Rayon VFS deployment (Cloud-Sync Folder Sentinel guards against OneDrive/Dropbox/iCloud/GDrive reparse locks), 100% Deterministic Zero-Guesswork Conflict Radar, and the 4-phase Sovereign Creator Toolchain (authoring_codecs, table_struct_schemas, texture_audio_profiles, mesh_rig_adapters, and Two-Tier Community Creation Kits).",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "arch_p3_c_2",
              "icon": "check_circle",
              "title": "Patch Fire Drill, 3-Mode Sync & The Highlander Rule",
              "desc": "Patch Fire Drill: Evaluates every Blueprint against any target game build with 1-to-1 deduplicated Artifact count parity, multi-pass Atomic Logic & transitive dependency checks, Nuclear Family Cohesion folder coupling, Auto-Swap Ready local version matching, 1-click Get Dependency acquisition, diagnostics, and 1-click Clone Ready. The Highlander Rule & Swap Alerts: Pairs mods.highlander_group_id and Static Edge atomic_logic.highlander_group rules with explicit Swap / Keep Both / Cancel prompts across Vault cards and Mod Dossier drawers—never silently evicting equipped Artifacts. 3-Mode Blueprint Sync, Zero-Copy Exodus & Beam to Rig: Public, Unlisted, and Private visibility modes, settled post-scan SHA-256 ghost healing, non-blocking Zero-Copy Exodus Vault migration, and concurrent Web Streams Beam to Rig transfers.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "arch_p3_c4",
              "icon": "science",
              "title": "Groundhog Sandbox, Save Doctor, Time Capsule & Live-Wire Workbench",
              "desc": "Groundhog Sandbox, Per-Blueprint Save-Locking & Save Doctor: Externalized SanctuarySaveVault + immortal Vault Save Mirror, schema-driven per-Blueprint co-save slot isolation (BlueprintSaveLockSidePanel outside live user-data folders with _unlocked_baseline restoration and 1-click Save-Locked Fire Drill Clones), read-only Golden Baseline test save + disposable working copy per run with Stage 4 magic-byte corruption auditing and automatic teardown rewind, Homestead Save Airgap, 100% passive anti-cheat-safe 4-stage verification, synthesized native PCM chimes, Crash Autopsy live log capture, 2-column Active Test Bench, and pinned Known Errors. Time Capsule, Echo Archive & Deep Yeet: Multi-threaded rayon delta-math & zero-copy OS hardlink pointer indexing (Engine Core instant version pointer swaps without redownloading patches, World State strictly additive save restoration, and zero-byte hardlink Echo Archive Backups/Mods/ with Suite Revision Matrix rollbacks), delta-aware cap pruning, build-aware DEFCON 1 Shield (automatically skips already-indexed builds and prompts post-update pointer indexing), and complete Deep Yeet teardown. Live-Wire Workbench & 7-Domain System Preferences: 60 FPS 2-column Visual Config Editor (.sanctuary.template.json + native INI/TOML/YAML/XML/JSON), bidirectional Live-Wire Diff Timeline, and 7-domain System Preferences with Per-Spoke Notification Muting and split ON: / OFF: toggle guides.",
              "pending": false,
              "roadmapStatus": "completed"
            }
          ]
        }
      ]
    },
    {
      "id": "p4",
      "icon": "admin_panel_settings",
      "label": "PILLAR 4",
      "value": "6-Tier & AV",
      "cards": [
        {
          "id": "arch_p4",
          "icon": "admin_panel_settings",
          "overline": "Architecture Pillar 4 • Governance, Passkeys & Malware Lockdown",
          "badge": "Online",
          "title": "Gatekeeper Clearance, Zero-Knowledge Seal & Zero-Choice Lockdown",
          "footerMeta": "6 Role Tiers • Zero-Knowledge Seal • Bytecode Hound",
          "desc": "Security and operational governance are enforced across 6 clearance tiers, sub-second Command Hubs, and hardware-backed cryptographic gates.",
          "subCards": [
            {
              "id": "arch_p4_c1",
              "icon": "admin_panel_settings",
              "title": "6-Tier Clearance Hierarchy & Strict Role Boundaries (Compliance Tiers 0–8)",
              "desc": "Decouples Game Spoke roles from Global Hub clearances across 6 operational tiers:",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "arch_p4_c2",
              "icon": "space_dashboard",
              "title": "Sub-Second Landing-Page Command Screens, Mini Command Overviews & 2x3 Hub Metrics",
              "desc": "All 5 Elevated Hubs load in under a second via batch-coalesced queries (spoke_query_batch) and warm hub caching, opening to full-coverage landing-page overviews and 29 module-level Mini Command Overview screens (Needs Attention + Command Operations) with section-jump headers, direct in-drawer workflows, and right-rail 2x3 Hub Metrics.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "arch_p4_c3",
              "icon": "passkey",
              "title": "Zero-Knowledge Seal, Ghost Scrubber & Zero-Choice Lockdown (Tier 8 Malware ONLY)",
              "desc": "12-hour Device-Bound Passkey Seal (sanctuary_passkey_seal_v2), Gatekeeper Clearance Touch ID, Live Phone/PC Companion Passkey Handshake via de-linked W3C Web Push, strict opt-in OFF defaults for Lab cloud certificates (_lab_cert_proof signed by an ephemeral per-process in-memory Ed25519 key with redacted save_checkpoint_verified tokens and zero persistent lab_attestation_ed25519_v2.json key on disk) and Pocket Radar companion sync, volatile-RAM-only client compliance hash-tier caching, multi-OS Ghost Scrubber in-memory PII & <memdump> RAM sanitization (with UTC hour-bucketed YYYY-MM-DDTHH:00Z & coarse viewport-class ticket diagnostics), and Bytecode Hound v4 triggering Zero-Choice Lockdown strictly on Compliance Tier 8 (Confirmed Malware) ONLY (Tiers 1–7 never inspect, quarantine, or delete local Citizen files) with Citizen-signed Secure Shred.",
              "pending": false,
              "roadmapStatus": "completed"
            }
          ]
        }
      ]
    }
  ],
  "_bodySig": 1861873452,
  "isActive": true
}
-->
