# Sanctuary OS (`sanctuary-os`)

> **Don't Be Evil. Advise, Never Dictate. Chronological By Design.**

[![License: GNU GPLv3](https://img.shields.io/badge/License-GPLv3-blue.svg)](./LICENSE)

Sanctuary OS is a **100% game-agnostic, local-first, non-destructive modding operating system** licensed under **GNU GPLv3** and built with **Tauri v2 (Rust)**, **React 19 + TypeScript**, **SQLite / CoW snapshots**, and an optional federated **Supabase Keepers Core / Partner Spoke** backend.

Instead of hardcoding single-game assumptions, proprietary accounts, or paid cloud lock-ins, every engine's file extensions, OS paths, load-order strategies, container authoring codecs, crash log matchers, save airgap targets, creation rules, and mod categories are driven declaratively by a **Master Schema** (`GameSchema` with **27 built-in engine presets** + relational `public.taxonomy` / `public.dlc_registry` / `public.known_exception_rules`).

---

## Core Architecture & Capabilities

- **Zero-Scan Cartographer, Non-Destructive VFS, 5-Tab `{Vault}` & Universal `DLC Manager` (`src-tauri/src/`):** Discovers Windows/macOS/Linux/Steam Deck Proton storefronts natively, resolves DRM-resilient local game versions and silent hotfix fingerprints (`rip1:<16-hex>`) 100% offline across PE headers, `Info.plist`, Xbox `MicrosoftGame.config` / `AppxManifest.xml`, GOG, Epic, and Steam `.acf` manifests, runs **Cloud-Sync Folder Sentinel** checks (OneDrive/iCloud/Dropbox), offers a **1-Click Legacy Dirty Folder Untangler** that safely evacuates pre-existing loose mods out of contaminated game roots while preserving SHA-256 Clean Vanilla Baselines, stages mods inside your isolated **5-Tab `{Vault}`** (`Overview` | `{Vault}` | `In {Blueprint}` | `Not Equipped` | `Archives` evaluated across active + backed-up Engine versions, with two-axis `[ {Nexus} | Edge | Local ]` + operational status badges, strict Tier-0 `{Nexus}` sync privacy, bidirectional Twin Atomic Logic & Folder Yeet Cascades, and local Break-Up / Restore Grouping), manages universal schema-driven DLC packs via **`DLC Manager`** (`GameSchema.launch_args_dlc_mask_template`, two-panel card UI, and `Required DLC` `{Vault}` filtering), and deploys transactional symlinks/junctions (`mklink /J`) backed by `.sanctuary_deploy_journal.jsonl` / `.sanctuary_routed_links.jsonl` WAL crash recovery, **Declarative Deploy-Time Structured Merges** (`deployment.structured_merges` + `.sanctuary.merge.json` XML/JSON/INI/line compilation), **TOFU SHA-256 External Tool Pinning**, and **Engine Preflight & Anti-Cheat Shield** (`required_frameworks[]`, `anticheat_guard` dirty-root interlock, and **1-Click Disarm to Pure Vanilla**).
- **100% Deterministic Conflict Radar, Recursive Container Inspection & Topological Load Order Engine:** Eliminates heuristic binary/XML/JSON guesswork by locking Conflict Radar strictly to **Authoritative Rules** (`Exclusive Slots`, `.sanctuary.manifest.json`, and verified Spoke `logical_conflicts`), **Exact Physical/VFS File Path Overwrites**, **Bounded Recursive Container Inspection** (including nested `RPF7` + `RSC7` sub-texture collision extraction and schema-driven `assembly.xml` / `.oiv` unrolling), and **True SHA-256 & Multi-Version Duplicates** with instant frame-0 stale-while-revalidate hydration and neutral Card-Select + Confirm resolution—paired with an `O((V + E) log V)` Master/Dependency DAG compiler across `folder_priority`, `manifest_list`, `numeric_prefix`, and `timestamp`, `Lock Manual Order`, LOOT YAML/JSON import, and per-file VFS masking (`.sanctuary_hidden.json`).
- **Sovereign Creator Toolchain (Phases 1–4), `{Mason} Workshop` Hubs & Two-Tier Community Creation Kits:** FIDO2-attested Ed25519 Mod Lineage & Rig Keys (`mason_signing_keys`, `.sanctuary.provenance.json`, `.sanctuary.catalog.json`, and multi-host binary uploaders across Cloudflare R2/AWS S3/Backblaze B2, GitHub/Codeberg/Gitea Releases, GitLab Package Registry, WebDAV, and Local Cloud-Synced folders); `{Mason} Workshop` featuring a **3-Tab `{Mods}` Hub** (`Overview` | `{Mods}` | `Registry` with Pending-Only `Sandbox`, `{Nexus}`, and `Static Edge` lanes + Metadata-Only Static Edge sync) and a dedicated **3-Tab `Reports` Hub** (`Overview` | `Bug Reports` | `Issues` with 1-click Groundhog `{Blueprint}` repro cloning); and `{Mod} Creation Studio` featuring **Two-Tier Community Creation Kits** (`creation_kit` vs. Workbench `Config Templates`), a Human-Readable Virtual Nested Archive Explorer & 2-Hop Vanilla Asset Cloner (`NameMap` + live `DDS`/`KTX2` previews), Structured Binary/XML/JSON/CSV Table & Tuning Spreadsheet IDE, Pure-Rust `DDS` (`BC1–BC5`/`RGBA8`) / `KTX2` / Mipmap / PBR Packer & `WAV`/`OGG` Audio Loop Studio, WebGL2 3D `.glb` (Blender glTF 2.0) ⇄ Binary Mesh & Auto-LOD Viewport, and a Visual Modular Installer Composer.
- **The Quartermaster, Rosetta Protocol, Verified-`{Mason}` Direct CDN, Two-Stage Download Intercept Queue & Zero-Copy Exodus:** Interactive UTF-8/UTF-16 FOMOD (`ModuleConfig.xml`) and BAIN installer wizards, Modrinth `.mrpack` / CurseForge `manifest.json` / Nexus `collection.json` / `.wabbajack` conversion, **Verified-`{Mason}`-Only Automated Direct CDN Downloads** (`canUseAutomatedDirectDownload` + SHA-256 + `mirrors[]` failover, routing unverified/unlinked `{Nexus}` entries strictly to creator landing pages), the **Two-Stage Download Intercept Queue** (`Auto-Download Review` -> `Batched Guided Browser Stepper` inside the custom-`{Chameleon}`-neutral `SidePanelBrowser` with `Find Downloads` spotlighting -> `Final Keep/Disregard Summary`), and `0 Extra Bytes` hardlink migration from Mod Organizer 2, Vortex, BG3MM, and r2modman/Gale.
- **Homestead Lab, Strict CoW Time Capsule, Save Doctor & Creator Airlock:** Sandboxed test launches with save airgapping (opt-in OFF cloud certificates signed by an ephemeral per-process in-memory Ed25519 key with redacted `save_checkpoint_verified` tokens and strict All-Loaded-Files Tier 0 submission gating), schema-driven per-Blueprint co-save slot isolation (`BlueprintSaveLockSidePanel`), strict Copy-on-Write (`CoW`) physical inode separation + ~9-second Zero-Copy OS Hardlink Pointer Indexing (`LaneBoundaryRules` disentangling intertwined `Engine_Core`, `{Mods}`, and `World_State` saves with build-aware DEFCON skip and instant version pointer swaps), external tool **Creator Airlock**, and multi-root Crash Autopsy.
- **Bytecode Hound v4, Mandatory Zero-PII Unlinkability & Monotonic 9-Tier Compliance Matrix (`0–8`):** Pure-Rust `.zip`/`.7z`/`.rar` extraction, full-file overlapped chunk scanning, `.NET` `#US` UTF-16LE & recursive `Base64 -> Zlib/Gzip` deobfuscation, Unicode RTLO/Bidi anti-spoofing, `17 U.S.C. § 1201` DRM binary protection, mandatory `zk-*@blind.sanctuaryos.net` blinded login aliases (`profiles.email` permanently omitted), **Pairwise Per-Spoke Blinded `UUIDv8` identities** (`HKDF-SHA256` + `HMAC-SHA256` via `SPOKE_VAULT_MASTER_KEY`) & pseudonymous `Citizen_<8hex>` handles (zero raw Hub UUIDs or Hub usernames transmitted to Spokes), column-level grant lockdown on Spoke `profiles` / `mason_post_likes` / `dispatch_poll_votes` + `hardware_bans` `SELECT` revocation (`check_hardware_ban` RPC with per-Spoke `sanctuary-spoke-hwid-v2:<spokeId>:<hwidHash>` salting), client-wrapped `zkkr1$` keyrings, de-linked Web Push, burn-on-redeem quantized `$5` blind donation vouchers (`bdv1_*`), `SNCTK-*` anonymous support claim codes, phishing-proof **ECDH P-384 Cross-Device Sign-In**, Zero-Tattle Scout Queue blind HMAC deduplication, volatile-RAM-only compliance hash-tier caching, and the monotonic **9-Tier Compliance Matrix (`0–8`)**: **`0` Clean**, **`1–4` FCL Content (`Explicit`, `Illicit`, `Extreme Violence`, `Taboo`)**, **`5` DMCA (`17 U.S.C. § 512`)**, **`6` Federal TAKE IT DOWN Act (`47 U.S.C. § 223a` 48h NCII/Deepfake + Hour-36 Watchdog)**, **`7` Federal REPORT Act (`18 U.S.C. § 2258A` 1-Yr Encrypted NCMEC Vault)**, and **`8` Confirmed Malware** (with local file Quarantine Lockdown strictly reserved for **Tier `8` Malware ONLY**).
- **Sovereign Federation, Offline Local Sandboxes, Non-Addictive Chronological `Comm-Link` & 100% Offline Support:** Bundle-free fonts, **`11,200+`** dynamic `{Glossary}` lexicon keys (`en-default` + Sparse Delta Overrides), Global `Card Size` (`Auto` / `Small` / `Medium` / `Large`), non-addictive deterministic chronological `Comm-Link Feed` + `{Mason} Channels` (zero algorithmic engagement ranking), **100% Offline Local Sandbox Workspaces** (`sandbox_<slug>` with 1-Click Auto-Mock Game Rig provisioning, custom Master Schema JSON prototyping, and a disposable Windows Sandbox `.wsb` smoke-test harness in `scripts/sandbox/`), 5-Stage Bilateral Partner Spoke Onboarding (`v18` live 64-table / 223-policy RLS validator + External `{Citizen}` User-Mode Preview), simultaneous **External & Standalone Communities**, or a **Zero-Conflict Standalone Fork** (`sanctuary.fork.json` + `npm run fork:configure`).

---

## Quick Start (Development & Testing)

### Prerequisites
- **Node.js 22 LTS** & **npm**
- **Rust stable toolchain** (`rustup` / `cargo`)
- Platform prerequisites for **Tauri v2** (MSVC + WebView2 on Windows; Xcode CLT on macOS; `libwebkit2gtk-4.1-dev`, `libappindicator3-dev`, `librsvg2-dev`, `patchelf` on Ubuntu/Linux)

### Commands (Run from `sanctuary-os/`)

```bash
cd sanctuary-os
npm install

# Run frontend + Tauri desktop app in dev mode
npm run tauri dev

# Run Rust engine & security unit tests (Ironclad Gauntlet — Cargo)
cd src-tauri && cargo test

# Run Frontend Vitest regression suite (Ironclad Gauntlet — Vitest)
cd .. && npm test

# Sync source-first i18n keys into src/lexicons/en-default.json
npm run lexicon:sync

# Typecheck frontend, Node config/build scripts & Supabase Edge Functions
npx tsc --noEmit
npx tsc -p tsconfig.node.json --noEmit
npx tsc -p supabase/functions/tsconfig.json --noEmit
SANCTUARY_SKIP_SPOKE_PULL=1 npm run build
```

---

## Self-Hosting: Partner Spoke vs. Standalone Fork

1. **Partner Spoke & External Community Mounting (`SANCTUARY-UPLINK://`):**
   - Run the **64-table** [`schema.sql`](./schema.sql) (`61` `public` + `3` `sanctuary_internal` tables, Spoke Schema `v18` across migrations `0001`–`0016` with built-in `inspect_spoke_database_health()` / `repair_spoke_database_health()` and `validate_spoke_application_readiness()`) in a dedicated Supabase project.
   - Citizens can mount Official Partner Spokes or connect independent **External & Standalone Communities** side-by-side via **Landing Hub -> Active Workspaces -> Connect External Spoke** (pasting a `SANCTUARY-UPLINK://` bundle with automatic Standalone Airgap isolation and optional HKDF-SHA-384 Sovereign Login)—no rebuild required.
2. **Zero-Conflict Standalone Fork (`sanctuary.fork.json`):**
   - Copy `sanctuary-os/sanctuary.fork.example.json` to `sanctuary.fork.json` (git-ignored) and run `npm run fork:configure` (`scripts/configure-fork.mjs`), or override `SANCTUARY_CONFIG` / `VITE_*` variables cleanly in [`sanctuary-os/src/supabase.ts`](./sanctuary-os/src/supabase.ts).
   - Deploy [`schema.sql`](./schema.sql) (`v18`, `64` tables) or—for multi-tenant Keepers Core hubs—the **32-table** [`schema_os.sql`](./schema_os.sql) (`v13` across migrations `0001`–`0009`, `29` `public` + `3` `sanctuary_internal` tables) + [`sanctuary-os/supabase/functions/game-gateway`](./sanctuary-os/supabase/functions/game-gateway).
   - See [Sanctuary OS Forking & Architecture Guide.md](./Sanctuary%20OS%20Forking%20%26%20Architecture%20Guide.md) for the complete walkthrough.

---

## Documentation, Legal & Governance Index

### Core Architecture & Guides
- **[Citizen Guide.md](./Citizen%20Guide.md):** End-to-end walkthrough of Vault, Blueprints, Homestead Lab, Workbench, Deterministic Conflict Radar, CoW Time Capsule, Creator Studio, and Role Tiers.
- **[Sanctuary OS Forking & Architecture Guide.md](./Sanctuary%20OS%20Forking%20%26%20Architecture%20Guide.md):** Deploying Partner Spokes (`SANCTUARY-UPLINK://`), 5-Stage Bilateral Onboarding, Zero-Conflict Forks (`sanctuary.fork.json`), and Standalone builds.
- **[Master Architecture & Feature Document.md](./Master%20Architecture%20%26%20Feature%20Document.md):** Technical architecture of VFS deployment, Hub/Spoke sync, Bytecode Hound v4, Sovereign Creator Toolchain, and Schema Engine v2.
- **[Master Protocol List.md](./Master%20Protocol%20List.md):** Security, Zero-PII privacy, Compliance Tiers `0–8`, and operational governance protocols.
- **[Phase Roadmap.md](./Phase%20Roadmap.md):** Engineering milestones across **Phases 1–16** (`v0.6.0` -> `v0.7.0` -> `v1.0 GA`).
- **[Release Notes (Community Blog).md](./Release%20Notes%20%28Community%20Blog%29.md)**, **[Release Notes (Dev).md](./Release%20Notes%20%28Dev%29.md)** & **[changelog.md](./changelog.md):** Community release summaries, developer build notes, and chronological engineering logs.

### Legal & Security Covenants
- **[LICENSE](./LICENSE) & [EULA.md](./EULA.md):** **GNU GPLv3** open-source software license and technical middleware notice.
- **[Terms of Service.md](./Terms%20of%20Service.md):** Network rules, non-overridable Verified Mason hardgates, Compliance Tiers `0–8`, and Florida/U.S. Governing Law.
- **[Privacy Policy.md](./Privacy%20Policy.md):** Mandatory Zero-PII blinded aliases, client-wrapped keyrings, GDPR/UK GDPR/CCPA Data Subject Rights & 1-click federated erasure, retention schedules, and privacy contact.
- **[Compliance Protocol.md](./Compliance%20Protocol.md) & [Partners Agreement.md](./Partners%20Agreement.md):** Spoke sovereignty covenant, `0%` cut isolation, Spoke-forwarded DMCA/TAKE IT DOWN compliance, Tier 8-only local quarantine boundary, and `"CUT THE CORD"` severance.
- **[SECURITY.md](./SECURITY.md):** Coordinated vulnerability disclosure, Bytecode Hound v4 boundaries, safe harbor, key-compromise runbooks, and 72-hour GDPR Art. 33 breach response.
- **[CONTRIBUTING.md](./CONTRIBUTING.md) & [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md):** PR/code-quality standards, game-agnostic schema rules, `{Glossary}` i18n rules, and community conduct expectations.

### Governance SOPs & Ecosystem Briefs (`/Docs/`)
- [DMCA & Ownership Dispute SOP](./Docs/dmca_and_ownership_dispute_sop.md)
- [Moderation Appeals & False-Positive Remediation SOP](./Docs/moderation_appeals_and_remediation_sop.md)
- [Verified Mason & Spoke Governance SOP](./Docs/verified_mason_and_spoke_governance_sop.md)
- [Spoke Schema Migration & Trademark Policy](./Docs/spoke_schema_migration_and_trademark_policy.md)
- [Public Comparison: Why Switch to Sanctuary OS](./Docs/public_comparison_page_why_switch_to_sanctuary_os.md)
- [Modding Ecosystem Competitor Comparison Matrix](./Docs/modding_ecosystem_competitor_comparison.md)
- [Zero-Reinstall Player & Creator Migration Guide](./Docs/zero_reinstall_player_creator_migration_guide.md)
- [Technical Deep Dive: Formats, Malware & Cloud Traps](./Docs/technical_deep_dive_formats_malware_cloud_traps.md)
- [Open-Web, Zero-ID & Preservation Stance](./Docs/open_web_and_preservation_stance.md)
- [Zero-Custody Tradeoffs & Known Boundaries](./Docs/zero_custody_tradeoffs_and_known_boundaries.md)
- [Executive Partner Spoke Pitch Matrix](./Docs/executive_partner_spoke_pitch_matrix.md)

---

## License

Sanctuary OS is free and open-source software licensed under the **GNU General Public License v3.0** ([`LICENSE`](./LICENSE)).
