# Sanctuary OS — Official Citizen Guide & Interactive OS Walkthrough

New to Sanctuary OS? This 10-stage interactive walkthrough, 12-module operational reference, and 6-tier clearance guide explains every persistent bar, button, card, and studio in the operating system—backed by an offline codebase baseline that automatically syncs live updates from the Sanctuary OS Hub database.

---

# Part 1: Step-by-Step OS Walkthrough (10 Stages — What Everything Does)

## Stage 1: Global Shell Anatomy (Sidebar, Control Capsule, Jump Gate & Deck Overdrive)

Sanctuary OS is framed by persistent WebGL2 3D **Liquid Glass Optics** regions that adapt dynamically to whether you are on the **Foundry Landing Page** or inside an active **Game Workspace**:

- **Left Navigation Sidebar:**
  - **On the Landing Page:** Displays Web/Foundry scrolling Quick Links (**Active Workspaces**, **Sanctuary Foundry News**, **System Directives**, **Partner Spokes**, **Legal**, **Donations**, **Preferences**) and—exclusively for Keepers—the **Sanctuary Foundry -> Keepers Core** hub. Game workspace links and the **Quick Launch** button are cleanly hidden here.
  - **Inside a Mounted Game Workspace:** Displays the 9 Citizen Operational Sectors (**Command Center**, **Your Vault**, **The Nexus**, **Blueprints**, **Comm-Link Feed**, **Conflict Radar 2.0**, **Groundhog Sandbox**, **Live-Wire Workbench**, **Time Capsule**), your unlocked sub-second Command Hubs (**Mason Workshop**, **Architect Console**, **Oversight Command**, **Wayfinder Operations**, **Keepers Core**), and the bottom **Quick Launch** ignition button.
- **Top-Right Control Capsule, Jump Gate (`Ctrl+K`) & Deck Overdrive:**
  - Houses the **Active Workspace Selector**, **System Queues & Utilities** (`Blueprint Signature Queue`, `Duplicate & Update Resolver`, **Pocket Radar**, **Browser Autoloader**), **Notification Center** (with **Echo Suppressor** Zero-PII Cross-Device Alert Sync), **Jump Gate (`Ctrl+K` / `Cmd+K`)**, and **7-Domain System Preferences** inside a single unified glass capsule.
  - Press `Ctrl+K` / `Cmd+K` to open **Jump Gate** and fuzzy-search across all 18 OS views, installed Vault mods, Blueprints, Mason profiles, Workbench configs, Chameleon themes, and Lexicon packs—or use **Deck Overdrive** (`Left Stick` / `Right Trackpad` **60 FPS Chameleon Virtual Pointer**, `D-Pad` spatial focus & slider stepping, `A`/`R2` click + Steam OSK auto-summon, `L2`/`X` right-click menu, `B` layered back, `L1`/`R1` tab cycling, and `Right Stick` / `Left Trackpad` scrolling).
- **OS-Wide Right-Click Menus & Responsive Mobile Drawers:**
  - Right-click any card or row across every Citizen view and Elevated Hub for instant glassmorphic quick actions, while mobile screens automatically condense drawer filter bars into a sleek **Liquid Glass Selector Pill + Popover Menu** across 51+ panels.
- **Command Center Quick Actions & Live System Telemetry Toast:**
  - Instead of a permanent bottom status bar, Sanctuary OS surfaces a transient **Bottom-Right System Telemetry Toast** only when background scans, deployments, or system alerts are active (complete with a live scan progress bar and 1-click dismiss). Clicking the toast opens the **System Log History** drawer (`All`, `Vault`, `The Nexus`, and `Alerts` streams), while **1-Click Radar Sweep** and **Vault Lockdown** live directly in **Command Center** and System Queues.

## Stage 2: The Cartographer, Binary Version Ripper & 7-Domain Preferences

When you select a game workspace from the Landing Page or the Top Control Capsule for the first time, **The Cartographer** maps your local coordinates across **Windows**, **macOS**, and **Linux / SteamOS (Steam Deck)**:

- **Game Paths (`Settings -> Game & Backups` with Game-Only Auto Detect):**
  - **Game Executable Folder (`live_path`):** Point this to the folder containing your game binary (e.g., `.exe` on Windows/Proton or `.app` on macOS). **Binary Version Ripper** (in-process Rust `pelite`, `Info.plist`, Steam `.acf`, and `json_key`) extracts the genuine engine version directly from binary headers.
  - **Active Mods Folder (`mods_path`):** Your game's live mod folder (**Deck Overdrive** auto-resolves Proton `compatdata/<AppID>/pfx/` prefixes and SD card libraries on Linux & Steam Deck, paired with 1-click cross-drive UAC symlink unlocking on Windows and automatic rescue of untracked mods).
  - **Saves, Logs & Cache Folder (`docs_path`):** Auto-resolved from the **Universal Master Schema** so **Time Capsule**, **Crash Autopsy** log scanning, and **Purge Stale Game Caches on Launch** locate your user-data directory immediately.
- **OS-Wide Master Vault Path (`Settings -> Vault & Blueprints`):** Choose a dedicated storage root that governs the entire Sanctuary OS (**Zero-Copy Exodus** migrates archives safely in the background)—storing shared Chameleons (`Data/Themes/`) and Lexicons at the root while maintaining isolated per-game `Mods/`, `Blueprints/`, `Backups/Mods/`, `Backups/World/`, `Backups/Engine/`, `Quarantine/`, and `.sanctuary_cache.db` subfolders.
- **Per-Space Chameleons & Lexicons (`Settings -> Appearance`):** Assign independent **Liquid Glass Optics** Chameleon Themes and **Code-Switch** Lexicon Packs for **Keepers Core** and each mounted **Game Workspace** from a single matrix—and mute secondary workspaces per alert category in **Settings -> Notifications**.

## Stage 3: Symlink Airgap, The Highlander Rule & Echo Archive

Inside **Your Vault**, every mod lives safely inside your isolated Vault archive:

- **Global Drag-and-Drop Ingest, Two-Stage Download Intercept Queue & Verified Direct CDN:** Drag supported mod files, `.zip`/`.rar`/`.7z`/`.tar.zst` archives, or `.sanctuary.override.json` sidecars anywhere onto Sanctuary OS. Sanctuary hashes every file with SHA-256 (`DNA`), runs **Bytecode Hound v4**, preserves multi-folder asset trees where required by the game schema, auto-streams **Verified-`{Mason}`-Only Direct CDN** releases (`canUseAutomatedDirectDownload` + SHA-256 + `mirrors[]` failover while routing unverified/unlinked `{Nexus}` entries strictly to creator landing pages), and guides multi-download batches cleanly through the **Two-Stage Download Intercept Queue** (`Auto-Download Review` -> `Batched Guided Browser Stepper` -> `Final Keep/Disregard Summary`).
- **5 `{Vault}` Top Tabs, Unified Filters & Universal `DLC Manager`:**
  - The top stat-tile carousel switches across 5 primary views (**`Overview` | `{Vault}` | `In {Blueprint}` | `Not Equipped` | `Archives`** evaluated across active + backed-up Engine versions), paired with the unified search bar, `Required DLC` `{Vault}` filters, and the schema-driven **`DLC Manager`** (`GameSchema.launch_args_dlc_mask_template` + two-panel card UI).
- **The Highlander Rule, Bidirectional Twin Cohesion & Local Break-Up / Restore Grouping:**
  - Mods that replace the same single-slot game feature (via Registry `highlander_group_id` or Static Edge `atomic_logic.highlander_group`) never collapse unrelated creators into one folder and **never silently auto-remove your equipped mod**. Equipping a rival throws an explicit **Swap Alert** on the card or inside **Mod Dossier**—letting you choose **Swap**, **Keep Both** (sending the pair to Conflict Radar), or **Cancel**—while bidirectional **Twin Atomic Logic & Folder Yeet Cascades** keep multi-module suites coupled and **Break-Up / Restore Grouping** lets you ungroup or restore local collection/family cards non-destructively.
- **Echo Archive & Family Rollbacks (`Backups/Mods/`):**
  - Every installed mod is archived from **Version #1** using zero-extra-byte OS hardlinks via **Echo Archive**. Open **Version History** (or click **Versions** inside any **Mod Dossier**) to roll back an entire multi-file suite via the **Suite Revision Matrix**, or let **Patch Fire Drill** detect `Auto-Swap Ready` local versions automatically.
- **Two-Axis `{Mod}` Badges, Strict Tier-0 Sync Privacy & Mod Dossiers:**
  - Every `{Vault}` card displays clean two-axis badges (`[ {Nexus} | Edge | Local ]` sync source + `Stable` / `Unstable` / `Corrupted` operational status with rich hover diagnostics), enforces strict Tier-0 `{Nexus}` sync privacy (with volatile-RAM-only compliance hash-tier caching), supports 1-click Collection `Add All` / `Remove All`, **Deep Yeet** full teardown, and customizable Local Dossiers.

## Stage 4: Blueprints, Patch Fire Drill, Beam to Rig & Pocket Radar

**Blueprints** replace manual folder dragging with instant, self-healing mod loadouts that synchronize across all of your gaming rigs and mobile devices:

- **Patch Fire Drill & 1-Click Clone Ready (`Blueprints -> Patch Readiness`):**
  - Simulate any game patch across all of your Blueprints with exact 1-to-1 mod count parity. Expandable family drawers group actionable items into **Needs Update**, **Needs Dependency Update**, **Auto-Swap Ready**, **Awaiting Patch**, and **Missing Dependency** (with 1-click **Get Dependency** / **Equip from Vault** actions and a `99%` cap whenever any mod is unready).
  - Click **Clone Ready Blueprint** to generate a sanitized, ready-to-play copy that strips unpatched mods and any transitive child addons while leaving your original Blueprint untouched—or open **Manage Locked Saves** (`BlueprintSaveLockSidePanel`) inside any Blueprint to lock or clone individual co-save clusters into isolated `{Vault}/Backups/.blueprint_saves/` slots that swap automatically whenever you equip or unequip that Blueprint.
- **Autonomous Self-Healing & 3-Mode Cloud Visibility:**
  - After every settled Vault scan, Blueprints automatically heal renamed or moved files via SHA-256 DNA matching and prune deleted ghosts without manual popups. When syncing to the cloud, pick from 3 clear visibility modes: **Public Verified** / **Nexus Listing**, **Unlisted • Uplink Code (`SNCXXX`)**, or **Private • Account Only**.
- **Beam to Rig & Browser Autoloader (`1 of N`):**
  - **Beam to Rig** transfers complete, un-scrubbed Blueprints—including local/Tier 1–6 mods, priority tiers, and conflict waivers—between your Desktop PC and Steam Deck using concurrent **GZIP + Zero-PII AES-256-GCM** streaming (`Leave in Cloud` with per-rig `Complete on This Rig` vs. `Shred After Deploy`), routing any missing downloads straight into **Browser Autoloader (`1 of N`)**.
- **Pocket Radar (Mobile & Web Companion — Strict Opt-In OFF Default):**
  - Cloud Vault companion syncing is **OFF by default** for maximum local-first privacy. When explicitly opted in inside Settings, open **Pocket Radar** on your phone or browser to check your encrypted Desktop Vault, Critical Failure, System Alert, and Update counts—including **Edge Pulse** static updates—and stage Blueprint queues remotely.

## Stage 5: Conflict Radar 2.0, Priority Compiler & Groundhog Sandbox

Catch collisions before launching and verify suspect mods inside an anti-cheat-safe, save-airgapped proving ground:

- **100% Deterministic Conflict Radar & Frame-0 Hydration:**
  - Eliminates noisy binary/XML guesswork so Conflict Radar flags only **verified collisions**: Authoritative Exclusive Slots & `.sanctuary.manifest.json` rules, exact physical/VFS file path overwrites, and true SHA-256 or multi-version duplicates—rehydrating your last scan state immediately on frame 0 and resolving conflicts cleanly via Card-Select + Confirm (while uncataloged internal binary-record overlaps are tested safely in **Groundhog Sandbox** or declared via creator manifests and Spoke rules).
- **Priority Compiler (Game-Agnostic Load Order Engine):**
  - Compiles topological load orders across `folder_priority`, `manifest_list`, `numeric_prefix`, and `timestamp`, complete with directional `Must Load After / Before` rules, Loop Breaker resolution, and a searchable **Scan Scope** Blueprint selector.
- **Groundhog Sandbox, Save Doctor & Crash Autopsy:**
  - **2-Column Environment Builder & Crash Autopsy:** Stage a **Primary Mod**, **Dependencies**, and **Conflict Check** on the sticky **Active Test Bench** (staging only the target mod + its twin without collection sibling bleed), or paste crash logs into **Crash Autopsy** (`Corrupted`, `Unstable`, `Unrelated` pinned known errors).
  - **Save Doctor, Homestead Save Airgap & Ephemeral `{Lab}` Attestation (4-Stage Passive Timer):** Seals live saves in an external Vault mirror (`SanctuarySaveVault`) and mounts a **disposable copy** of your read-only **Golden Baseline Lab Test Save** on every run—waiting for loading screens to settle, suspending on `ESC` pause menus with **zero overlays or anti-cheat hooks**, playing **native fullscreen PCM audio chimes** when the timer finishes, signing opt-in verification receipts with an **ephemeral per-process in-memory Ed25519 key** (using redacted `save_checkpoint_verified` tokens so local save-slot and character names are never published in `homestead_lab_logs`), auditing Stage 4 in-game saves for magic-byte corruption, and discarding the mutated test copy on 1-click teardown.

## Stage 6: Live-Wire Workbench & Time Capsule

Configure mod settings visually, sync live in-game config changes, and seal multi-gigabyte backups in seconds:

- **Live-Wire Workbench:**
  - **2-Column Visual Config Editor & Live-Wire Diff:** Edit `.sanctuary.template.json` schemas and native `.cfg`, `.ini`, `.json`, `.toml`, `.yaml`, and `.xml` files at 60 FPS using toggles, `Min`/`Max` steppers, keybind recorders, and interactive **Workbench Template Previews**—paired with automatic root config deduplication and a **2-Column `[In-Game Engine Edit]` Live-Wire Diff Timeline**.
- **Time Capsule (Zero-Copy Pointer Indexing & Swaps):**
  - Because your game and patch files are already on your PC, indexing an **Engine Core** (pink) snapshot computes the delta math across all CPU cores and writes zero-copy OS hardlink pointers in ~9 seconds without copying gigabytes of data. When **DEFCON 1 Shield** sounds (skipping automatically if your current patch was already indexed when it dropped), index your current patch, **let your launcher install the update normally**, index the new version so you never have to redownload it, and **Swap Pointers** between game builds anytime—paired with **strictly additive** **World State** (purple) save restores and delta-aware storage limits.

## Stage 7: Open Mason Workshop, Zero-Knowledge Seal & Zero-Choice Lockdown

Every Citizen inherits local creator tooling, backed by zero-knowledge auth, hardware passkeys, and multi-format bytecode inspection:

- **Open Mason Workshop & 3-Tab Creator Hubs:** Access **Dev Sandbox**, **Mason IDE**, **Unified 3-Tile Artifact Studio**, **Theme Forge** (6 optical sliders + Content-Addressed `<= 250 KB` WebP / External HTTPS wallpapers), **Lexicon Visual Studio**, **Notepad**, and **Edge Direct Push**—while **`{Mason} Workshop`** organizes a **3-Tab `{Mods}` Hub** (`Overview` | `{Mods}` | `Registry` with Pending-Only `Sandbox`, `{Nexus}`, and `Static Edge` lanes + Metadata-Only Static Edge sync) and a dedicated **3-Tab `Reports` Hub** (`Overview` | `Bug Reports` | `Issues` with 1-click Groundhog `{Blueprint}` repro cloning), and Verified Mason clearance unlocks direct cloud publishing to **The Nexus** (distinct from **Creator Airlock**, Homestead Lab's save-airgapped external-tool launcher).
- **Zero-Knowledge Seal, CNSA 1.0 Cross-Device Sign-In & Gatekeeper Clearance:** Protects accounts with **600,000-iteration PBKDF2 + Bcrypt** stretching and **600k Blinded Email Aliases**, signing in seamlessly on Steam Deck, Desktop, or Web via **ECDH P-384 Cross-Device Sign-In (`QR + 6-Digit Rig Code` + 2-Digit Number Match)** and unlocking Elevated Hubs via Windows Hello, **Gatekeeper Clearance** (macOS Touch ID + `com.apple.quarantine` stripping), a **12-hour Device-Bound Passkey Seal**, or a **Live Phone/PC Companion Passkey Handshake** via W3C Web Push, backed by **Ghost Scrubber** in-memory PII log sanitization.
- **Bytecode Hound v4 & Zero-Choice Lockdown (`Tier 8 Malware ONLY`):** Inspects archives, `.NET` `#US` heaps, recursive Base64/Zlib/Gzip streams, scripts, `.pyc` bytecode, and native plugins against Core + Spoke heuristics, locking the OS shell under **Zero-Choice Lockdown** strictly on **Compliance Tier 8 (Confirmed Malware) ONLY** (`Tiers 1–7` never inspect, quarantine, or delete local files) until Citizen-signed **Secure Shred**.

## Stage 8: Edge Pulse & Edge Direct Push (Static Hosting)

Independent Masons and **FCL Compliance Tier 1–4** creators (or self-hosted Tier 0) can distribute live update alerts, Highlander slot rules, and multi-file suite grouping with zero server costs:

- **Edge Pulse, FIDO2 Ed25519 Lineage & Multi-Host Edge Direct Push:** Sanctuary's bounded concurrent Rust poller checks remote `.sanctuary.manifest.json` and multi-mod `.sanctuary.catalog.json` endpoints with `ETag` / `304` caching, while creators can attest Ed25519 signing keys via FIDO2 Passkey and push releases in 1 click to **Cloudflare R2 / S3 / B2**, **GitHub / Codeberg / Gitea Releases**, **GitLab**, **GitHub Gist**, **Neocities**, **Personal WebDAV / HTTP PUT**, or a **Local Synced Folder** with automatic `previous_hashes` lineage rollover.

## Stage 9: Universal Master Schema, Schema Forge & Code-Switch

Configure any game engine and translate or theme the entire operating system in minutes:

- **Universal Master Schema, Universal `DLC Manager` & Schema Forge (27 Engine Presets):** 5-tab visual studio (`Identity & Paths`, `Extensions & Routes`, `Load Order, Radar & Lab`, `Logs & Backups`, `Creation Rules`) supporting multi-folder asset trees, secondary `install_routes`, universal schema-driven `DLC Manager` masking (`GameSchema.launch_args_dlc_mask_template`), Overwrite capture & `ini_mutations`, structured XML/manifest compilers, Two-Tier **Community Creation Kits**, and an interactive **Schema Guide** (paired with DB-driven Spoke `public.taxonomy` categories and `public.known_exception_rules`).
- **Code-Switch (Sparse Delta Packs & 1-Click Auto-Translate):** Backed by an auto-extracted **`10,400+`-key `en-default.json` baseline**, custom packs store only lightweight **Sparse Delta Overrides**, update OS-wide nouns dynamically via **21 `{Glossary}` Tokens**, and include a **2-Step Creation Wizard**, Source-First UI String Browser, Guided Icon Overrides, and **1-Click Neural Auto-Translate across 28+ languages**.

## Stage 10: Command Center Support Desk, Sovereign Covenants & Cut the Cord

Track open support tickets, audit transparent monthly server ledgers, or launch a Sovereign Partner Spoke:

- **Command Center Support Desk & Scoped Tickets:** View and reply to your active **Spoke Support Tickets** right from **Command Center** (or switch cleanly between Spoke and Keepers Core tickets inside **Settings -> Support Tickets**).
- **Transparent Monthly Cost Ledgers & `$5 = +30 Days` Burn-on-Redeem Blind Vouchers:** Inspect itemized 2-column **Cost vs. Spending Reports** and live carryover ledgers in **Supporter & Perks**, stack quantized `+30 days` of Global Dev Build access per `$5` donated (`0%` Sanctuary cut) via atomic burn-on-redeem **Blind Donation Vouchers (`bdv1_*`)** with UTC-day-bucketed timestamps and zero odd-cent remainders, and sync Verified Mason supporter perks across rigs with Zero-PII E2EE.
- **Cut the Cord, Pairwise Blinded UUIDs (`UUIDv8`), `SRK1` Spoke Relink & Mirror Uplink:** Partner communities (`schema.sql v18`, `64` tables) retain 100% database and donation ownership under **Sovereign Covenants**, isolate federated user IDs via **Pairwise Per-Spoke Blinded `UUIDv8` identities** (`SPOKE_VAULT_MASTER_KEY`) and per-Spoke `Citizen_<8hex>` pseudonymous handles (with column-level Spoke profile/social-graph grant lockdowns and `check_hardware_ban` RPCs), can execute irreversible **Cut the Cord** severance behind a `"CUT THE CORD"` phrase lock (keeping Spoke-local statutory & Zero-PII watchdogs active), let returning users claim legacy Spoke profiles cleanly with **`SRK1` Spoke Relink Tokens** (or Verified Mason Ed25519 / Static Edge Manifest recovery), and stay aligned via **Mirror Uplink** offline baselines + live cloud updates.

---

# Part 2: 12 Citizen & Creator Operational Modules

1. **The Cartographer & 7-Domain Settings:** Cross-platform drive reconnaissance (Windows `.exe` + 1-click symlink unlock, macOS `.app`, and **Deck Overdrive** Proton `compatdata` + SD cards), separated OS-wide **Master Vault Path** (**Zero-Copy Exodus**) vs. **Game-Only Auto Detect**, auto-resolved **Saves, Logs & Cache**, Per-Space Chameleon/Lexicon assignments, and Per-Spoke Notification Muting.
2. **The Command Center:** Unified conflict/readiness stat tiles, border-tinted Liquid Glass **System Alert Cards** with `Ignore` / `Restore`, followed-creator **Comm-Link** tailoring, live **Spoke Support** Open Tickets, `2x3` **System Telemetry**, **Jump Gate (`Ctrl+K`)**, and **Deck Overdrive**.
3. **5-Tab `{Vault}`, Symlink Airgap, The Highlander Rule & Universal `DLC Manager`:** Zero-copy symlink projection across `Overview` | `{Vault}` | `In {Blueprint}` | `Not Equipped` | `Archives` (evaluated across active + backed-up Engine versions), two-axis `[ {Nexus} | Edge | Local ]` + status badges, strict Tier-0 sync privacy, bidirectional Twin Atomic Logic & Folder Yeet Cascades, local Break-Up / Restore Grouping, **The Highlander Rule** explicit swap alerts (`Swap` / `Keep Both`), schema-driven **`DLC Manager`** (`launch_args_dlc_mask_template`), and zero-byte hardlink **Echo Archive (`Backups/Mods/`)**.
4. **Blueprints, Patch Fire Drill & Beam to Rig:** 1-to-1 **Patch Fire Drill** with **1-Click Clone Ready Blueprint**, 3-mode Cloud Blueprint visibility (`Public` / `Unlisted` / `Private`), autonomous SHA-256 self-healing, concurrent GZIP + AES-256-GCM **Beam to Rig**, and **Pocket Radar**.
5. **The Nexus, Verified Direct CDN & Two-Stage Download Intercept Queue (`1 of N`):** Discovery for Mods, Blueprints, Sparse Delta Lexicons, Content-Addressed Chameleons, Config Templates (`workbench_template`), and Community Creation Kits (`creation_kit`), paired with **Verified-`{Mason}`-Only Automated Direct CDN Downloads** (`canUseAutomatedDirectDownload` + SHA-256 + `mirrors[]` failover) and the **Two-Stage Download Intercept Queue** (`Auto-Download Review` -> `Batched Guided Browser Stepper` -> `Final Keep/Disregard Summary`).
6. **Deterministic Conflict Radar & Priority Compiler:** Zero-guesswork collision detection (Authoritative Exclusive Slots/manifests, exact physical/VFS file overwrites, and SHA-256/multi-version duplicates with frame-0 hydration), Card-Select + Confirm resolution, directional load rules (`Lock Manual Order`), and structured manifest compilation.
7. **Groundhog Sandbox & Save Doctor:** Externalized immortal Vault save mirror, **Save Doctor** read-only Golden Baseline + disposable test copy with Stage 4 magic-byte corruption auditing, ephemeral per-process in-memory Ed25519 `{Lab}` attestation keys & redacted `save_checkpoint_verified` tokens, zero-anti-cheat passive 4-stage timer, native fullscreen PCM chimes, **Homestead Save Airgap**, and **Crash Autopsy** pinned diagnostics.
8. **Time Capsule, Live-Wire Workbench & `{Mason} Workshop` Hubs:** Zero-copy `rayon` delta-math & OS hardlink pointer indexing (`Engine Core` instant version pointer swaps + strictly additive `World State` save restores), build-aware **DEFCON 1 Shield**, 60 FPS 2-column visual config editing with **Live-Wire Diff**, and `{Mason} Workshop`'s **3-Tab `{Mods}` Hub** (`Pending-Only` lanes + Metadata-Only Static Edge sync) & **3-Tab `Reports` Hub** (1-click Groundhog repro cloning).
9. **Liquid Glass Optics, Zero-Knowledge Seal & Zero-Choice Lockdown:** 1:1 physical-pixel WebGL2 refraction, `<= 250 KB` content-addressed WebP wallpapers + external HTTPS URLs, OWASP 600k Zero-Knowledge Auth, Pairwise Per-Spoke Blinded `UUIDv8` + `Citizen_<8hex>` handles, **Gatekeeper Clearance** Touch ID & Companion Handshakes, **Ghost Scrubber**, and **Bytecode Hound v4** **Zero-Choice Lockdown**.
10. **Edge Pulse & Edge Direct Push:** Bounded concurrent Rust polling (`ETag` / `304` cached `.sanctuary.manifest.json` & `.sanctuary.catalog.json`), multi-host 1-click **Edge Direct Push**, Metadata-Only Static Edge sync, and automatic `previous_hashes` lineage rollover.
11. **Universal Master Schema & Code-Switch:** **Schema Forge** with **27** engine presets, multi-folder asset trees, secondary `install_routes`, `launch_args_dlc_mask_template` DLC masking, **`10,400+`**-key auto-extracted baseline, 21 `{Glossary}` tokens, Source-First Studio, DB-driven categories/exception rules, and **1-Click Neural Auto-Translate (28+ languages)**.
12. **Sovereign Covenants, Cut the Cord & Mirror Uplink:** Sub-second Elevated Hubs, `schema.sql v18` (`64` tables) & `schema_os.sql v13` (`32` tables), 100% Wayfinder-isolated community donations, burn-on-redeem quantized `$5` Blind Donation Vouchers (`bdv1_*`), **Cut the Cord** severance, cryptographic **`SRK1` Spoke Relink Tokens**, and **Mirror Uplink** bilateral sync.

---

# Part 3: 6-Tier Clearance Hierarchy & Command Hubs

Sanctuary OS enforces a strict separation between **Game Spoke Roles (`userRole`)** and **Core OS Hub Roles (`osRole`)** across 6 distinct clearance tiers—with all 5 Elevated Command Hubs loading in **under a second** into full landing-page overviews:

## Tier 1: Citizen (Base Clearance + Open Mason Workshop Inheritance)

- **Scope:** Local Machine + Active Game Spoke (`userRole = 'citizen'`).
- **9 Core Sectors:** Full offline and online access to **Command Center**, **Vault**, **The Nexus** (Tier-0 catalog), **Blueprints** + **Patch Fire Drill**, **Comm-Link**, **Conflict Radar 2.0**, **Groundhog Sandbox** (with save-airgapped **Creator Airlock** for external tools; Lab cloud verification certificates remain strict **opt-in OFF** by default), **Live-Wire Workbench**, and **Time Capsule**.
- **Inherited Open Mason Workshop:** Local `Dev Sandbox`, `Mason IDE`, `Unified 3-Tile Artifact Studio`, `Theme Forge`, `Lexicon Visual Studio`, `Notepad`, local JSON export/import, and **Edge Direct Push** (`.sanctuary.manifest.json`, `.sanctuary.override.json` & `catalog.json` across 6 providers).
- **Scout Queue & Support:** Share Blueprints (`Public`, `Unlisted`, `Private`), submit passing Tier-0 mod discoveries (`_lab_cert_proof`) to the Zero-Tattle **Scout Queue** (`dedup_blind_tag` blind HMAC deduplication with zero `submitter_id` user UUIDs), open **Community Mod Support** whenever your **active Blueprint** contains only verified Tier-0 mods (never deleting local Vault files), or file unrestricted **OS Bug Reports** (`keeper_tickets`) directly to Foundry Keepers with zero mod telemetry.

## Tier 2: Verified Mason (Verified Mod Creator)

- **Scope:** Active Game Spoke (`userRole = 'mason'` / `isVerifiedMason = true`). Protected by **Zero-Knowledge Seal**.
- **Verified Fast-Lane, 3-Tab Creator Hubs & Direct CDN Consent:** Bypasses crowd Scout thresholds to submit verified Tier-0 mods, Creation Kits, Lexicons, Chameleons (`<= 250 KB` WebP or external HTTPS URLs), and Config Templates directly to Architect review; unlocks **Verified-Mason-Only Automated Direct CDN Downloads** (`canUseAutomatedDirectDownload` + SHA-256 + `mirrors[]` failover); and provides the **3-Tab `{Mods}` Hub** (`Overview` | `{Mods}` | `Registry` Pending-Only `Sandbox`/`{Nexus}`/`Static Edge` lanes + Metadata-Only Static Edge sync) and dedicated **3-Tab `Reports` Hub** (`Overview` | `Bug Reports` | `Issues` with 1-click Groundhog `{Blueprint}` repro cloning).
- **Public Showcase & Creator Identity:** Manage your public Mason Profile, featured releases, **The Highlander Rule** Exclusive Slots, dependency trees, and multi-range game compatibility rules.
- **Comm-Link Broadcasts & Support:** Publish rich Markdown release announcements and polling dispatches to followers, and submit creator diagnostic dossiers.
- **0%-Cut Supporter Bridge & Edge Pulse:** Link Patreon, Ko-fi, or custom membership perks with **0% Sanctuary cut** (plus Zero-PII E2EE Multi-Rig perk sync), contest DMCA claims (`§ 512(g)(3)`) or FCL compliance flags directly in **Mason Workshop**, and ship FCL Tiers 1–4 or self-hosted Tier 0 creations cleanly via **Edge Pulse** static manifests.

## Tier 3: Architect (Tier-0 Registry & Conflict Moderator)

- **Scope:** Active Game Spoke (`userRole = 'architect'`). Protected by **Zero-Knowledge Seal**.
- **Strict Tier-0 Registry Curation:** Unlocks the **Architect Console** (strictly isolated to **Public Verified** Tier 0 `Stable`, unflagged records)—including 3-Tile Artifact Studio curation, suite/dependency trees, **The Highlander Rule** Exclusive Slots, and multi-range game version rules.
- **Verified Mason & Scout Queue Triage:** Review `unverified` / `under_review` community submissions inside the **Verified Mason Queue** and **Scout Queue**, run deep **Check Hash** verification, and approve clean Tier-0 records.
- **Conflict Matrix & Known Exception Rules:** Author global Severity 1–4 conflict directives, curate interactive **Workbench Templates**, and publish database-driven **Known Exception Rules** tied to **Crash Autopsy** failure diagnostics.
- **Claimable Support Desk & Escalation:** Claim and resolve encrypted **Tier-0 Citizen Support** tickets (`Claimed` exclusive ownership) using **Ghost Scrubber** PII-scrubbed crash logs and Active Blueprint snapshots. Architects cannot issue bans or confirm Tier 1–8 classifications; any FCL Tier 1–4 or suspicious flag routes into **Oversight Command -> Compliance** as **`Pending`** and hides flagged public items until reviewed.

## Tier 4: Oversight (Spoke Security & System Administrator)

- **Scope:** Active Game Spoke (`userRole = 'oversight'`). Protected by **Zero-Knowledge Seal**.
- **FCL Tiers 1–4, Tier 5 DMCA, Tier 6 TAKE IT DOWN & Pending Flag Confirmation:** Unlocks **Oversight Command** as the exclusive reviewer of escalated **FCL Tiers 1–4** (**Public Scrubbed** / **Active Blueprint Support Lock**) entries & Linked Mason Compliance Appeals, forwarded **Tier 5 DMCA (`17 U.S.C. § 512`)** and **Tier 6 Federal TAKE IT DOWN (`47 U.S.C. § 223a` 48h NCII/Deepfake)** notices, zero-tip-off **Tier 7 Federal REPORT Act (`18 U.S.C. § 2258A`)** escalations, sensitive reports, and **`Pending`** community flags (`has_pending_flag` auto-hides public entries until Oversight/Wayfinder confirms or dismisses).
- **Bytecode Hound (Spoke Rules) & Zero-Choice Lockdown (`Tier 8 Malware`):** Author game-specific heuristic regex signatures (`heuristic_signatures`), blacklist **Tier 8 Malware** SHA-256 hashes under **Zero-Choice Lockdown**, and manage **DEFCON 1 Shield** pre-patch lockdowns.
- **Game Patches, DLC Catalogs & Mass Triage (`Oversight`-Only):** Register official engine patch versions, database-driven DLC catalogs (`dlc_registry`), and `public.taxonomy` Categories, run **Mass Update** multi-range compatibility sweeps, and link orphaned creator releases in **Mason Linker**.
- **Spoke Identity & Audit Governance:** Grant/revoke roles up to `architect` in the Identity Matrix and inspect read/export-only `audit_logs`.

## Tier 5: Wayfinder (Community Manager & Spoke Sovereign)

- **Scope:** Full Sovereign Authority over the Active Game Spoke (`userRole = 'wayfinder'`). Protected by **Zero-Knowledge Seal**.
- **Full Identity Matrix & Compliance Control:** Appoint and manage all Spoke roles up to `oversight` and peer `wayfinder`, and retain full compliance authority over community moderation.
- **Sovereign Uplink, Sovereign Covenants & Cut the Cord:** Rotate Spoke Gateway Tokens (`spk_gw_*`) in 1 click, export/re-import secret-free `SANCTUARY-UPLINK://` bundles, inspect **Sovereign Covenants**, or execute irreversible **Cut the Cord** severance cleanly with 100% database ownership intact (`sanctuary.fork.json` / `npm run fork:configure` for Standalone).
- **Schema Forge & Spoke Branding/Lexicons:** Customize **Universal Master Schema** JSON (`sanctuary_schemas`), ship Spoke Chameleons & Lexicon delta packs, and customize DB-driven **Title Area** branding in Standalone forks.
- **0%-Cut Donations, Cost Ledgers & The Dispatch:** Publish transparent monthly Server Cost vs. Donation ledgers in the non-custodial Spoke Donation Hub and issue top-banner community polls.
- **Audit Trails & Keepers Uplink:** Inspect full Spoke moderation trails, manage DB/migration readiness (`migrations/spoke/`), oversee Partner Spoke `48h` DMCA SLA fulfillment, and coordinate directly with Core Keepers.

## Tier 6: Keeper (Core OS Hub & Sanctuary Foundry Developer)

- **Scope:** Global Sanctuary OS Hub (`osRole = 'keeper'`). Protected by **Zero-Knowledge Seal**.
- **Partner Spoke Onboarding & Dev Cloaking:** Unlocks **Keepers Core** on both the Landing Page and mounted workspaces—evaluating Partner Spoke applications, validating `schema.sql`, toggling `Keepers-Only` dev workspaces, maintaining immutable `dmca_compliance_notices` Spoke-DMCA audit logs, and managing extreme Hub severance or threat ledgers.
- **Bytecode Hound (Core Rules) & Threat Manifests:** Maintain global antivirus rules (`keeper_heuristic_signatures`) and triage **Ghost Scrubber** Threat Manifests submitted from quarantined drops.
- **Master Default Schema, Aesthetics & Lexicons:** Govern `default.json`, Core Title Area & subtitles, global Chameleon themes, and official Keepers Lexicons (`en-default` / `en-sanctuary`).
- **OS Bug Reports (`keeper_tickets`), News & Mirror Uplink:** Resolve cross-platform **OS Bug Reports** (100% exempt from Spoke mod locks and mod telemetry), publish Foundry Release Notes, and run **Mirror Uplink** bilateral `system_directives` and legal covenant sync without app rebuilds.

---

# Part 4: Edge Pulse Guide (`.sanctuary.manifest.json` / `catalog.json` & Lineage Hash Rollover)

For **FCL Compliance Tier 1–4** creators and independent **Masons** who distribute outside the public Nexus catalog, **Edge Pulse** includes a **$0-cost Concurrent Decentralized Poller & DNA Lineage Engine**. This allows any mod to behave like a fully synced mod—complete with `Stable` status, automatic update notifications, multi-file **Nuclear Family Cohesion** grouping, **The Highlander Rule** Exclusive Slots, Required DLC / Dependency / Conflict checks, and in-place file replacement—from a **one-time drag-and-drop**.

*(You can also open this interactive walkthrough at any time inside Sanctuary OS by clicking **Static Polling Guide** in the **Open Mason Workshop → Sandbox** header or inside the **Rules & Upload** tab of any Sandbox artifact.)*

## Step 1: Stage Your Mod in Open Mason Workshop

1. Drop your mod files, scripts, and optional config files into `Vault/Dev/Sandbox/` (or click **Import** inside **Open Mason Workshop → Sandbox**).
2. Click your mod card to open the **3-Tile Artifact Studio**:
   - **Tile 1 (`Details & Versions`):** Enter your mod's **Name**, **Mason Version** (e.g., `1.0.0`), **Safety Tier** (`0` through `4`), **Issue & Cause Details** (optional), **Download URL**, and compatible **Game Versions**.
   - **Tile 2 (`Files & Folders`):** Link any companion script/module (**Twin**) or optional (**Add-on / Flavor**) modules, and attach any config files you want preserved across updates.
   - **Tile 3 (`Rules & Upload`):** Configure optional **Highlander Exclusive Slot (`highlander_group`)**, **Required DLC**, **Required Mods (Dependencies)**, and **Incompatible Mods (Conflicts)**.

## Step 2: Choose Your $0 Static Host & Edge Direct Push

Paste your raw static URL into **Static Polling Manifest URL** at the bottom of **Rules & Upload**—or select an **Edge Direct Push** provider so Sanctuary OS pushes updates directly from your PC in 1 click without opening a browser:

- **Edge Direct Push (100% Client-Side, 6 Providers Supported):**
  - **GitHub Repo / Cloudflare Pages:** Enter `owner/repo` and a scoped GitHub Personal Access Token (`Contents: Read & Write` on 1 repo). Pushing to GitHub also automatically deploys connected Cloudflare Pages / Netlify / Vercel domains!
  - **GitHub Gist (Zero-Repo Setup):** Enter a GitHub token with `gist` scope and leave Gist ID blank—on your first click of **Export & Auto-Push (.zip)**, Sanctuary OS automatically creates the Gist, grabs its permanent raw URL, and stamps it into your release `.zip`.
  - **GitLab / Codeberg / Gitea:** Uses a Project Access Token to push directly to GitLab or Codeberg repositories.
  - **Neocities Site API:** Uploads manifests or `catalog.json` directly to `https://{sitename}.neocities.org/...`.
  - **Personal Domain (HTTP PUT / WebDAV):** Pushes JSON directly to any custom HTTPS endpoint with optional Bearer or Basic auth.
  - **Local Synced Folder (Zero-Token):** Writes `.sanctuary.manifest.json` or merges into `catalog.json` inside any local GitHub Desktop or cloud-synced folder.
- **Manual Upload Options:**
  - **Option A — GitHub Raw / Cloudflare Pages:** Host `.sanctuary.manifest.json` (or `manifest.json`) on any public HTTPS static host.
  - **Option B — Single Master `catalog.json` for All Your Mods:** Point all of your mods to a single `https://.../catalog.json` file containing an `"artifacts": [...]` array. **Edge Pulse** matches each installed mod by composite `(manifest_url, artifact_id)`, `current_hashes`, `modules[].sha256`, or `previous_hashes` with `ETag` / `304` caching.

## Step 3: Export Your First Release (`v1.0.0`)

Click **Export Static Manifest (.zip)** in **Rules & Upload**:

- Sanctuary OS computes the SHA-256 DNA hash of your primary artifact and every sibling module in the folder (`current_hashes` and `modules[]`).
- It writes namespaced `.sanctuary.manifest.json` and `.sanctuary.override.json` sidecars into your Sandbox folder and packages `{ModName}_v1.0.0_SanctuaryRelease.zip`.
- Upload the `.zip` to your normal download page and publish your manifest to your static URL.

## Step 4: Publishing Updates (`v1.1.0+`) & Automatic Lineage Hash Rollover

When you build a new version (`v1.1.0`):

1. Drop the updated files into the **same Sandbox folder** (replacing the `v1.0.0` files).
2. Update **Mason Version** to `v1.1.0` and click **Export Static Manifest (.zip)** (or **Export & Auto-Push**).
3. **Automatic Lineage Rollover:** Sanctuary OS inspects your previous manifest and SQLite `edge_manifests` table, rolling changed `v1.0.0` SHA-256 hashes into `previous_hashes` while promoting `v1.1.0` hashes to `current_hashes`.
4. **Instant Update Pings:** The next time any Citizen's **Edge Pulse** sweeps your static URL, it detects their `v1.0.0` hash inside `previous_hashes` and lights up an **Update Available** alert across **Command Center**, **Your Vault**, and **Patch Fire Drill**!

## Step 5: What Citizens Experience (One-Time Drag & Drop Forever)

- **Zero-Popup Auto-Registration:** Dragging your `.zip` into Sanctuary OS once registers your `manifest_url` and lineage hashes automatically.
- **Full Synced Behavior:** Their mod displays as `Stable`, multi-file suites coalesce cleanly, **The Highlander Rule** Exclusive Slot swaps prompt cleanly, and all DLC/Dependency/Conflict rules enforce automatically.
- **In-Place Lineage Upgrades:** Dropping `v1.1.0` locates the old `v1.0.0` file by its SHA-256 lineage hash and replaces it in-place even if you changed the filename.

---

# Part 5: Schema Forge & Code-Switch Guide

*(Open this interactive guide inside Sanctuary OS anytime by clicking **Schema Codex** or **Lexicon Codex** (`menu_book` icon) inside **Schema Forge**, **Code-Switch** Lexicon Studio, or IDE header.)*

## 5.1 Universal Master Schema & Schema Forge (Multi-Game Engine Blueprints)

A **Master Schema JSON** (`sanctuary_schemas`) is the engine blueprint that makes Sanctuary OS 100% game-agnostic across Windows, macOS, and Linux / SteamOS:

1. **27 Built-In Game Architecture Presets & Safe Defaults:**
   - Choose from **27 Built-In Engine Presets** (Creation Engine, Unreal, Source, Unity/BepInEx, REDEngine, RAGE, RimWorld, Factorio, Sims, Divinity/BG3, Witcher 3, Elden Ring, Minecraft, Terraria, Universal, and more), or click **Populate Safe Defaults**—validated live against the **Keepers Core Default Schema (`default.json`)**.
2. **Cross-Platform Executables, Paths & Vanilla Isolation (`Tab 1 — Identity & Paths`):**
   - Supports Windows `.exe` (including DX11/x64 variants), macOS `.app` bundles, **Deck Overdrive** Proton `compatdata/<AppID>/pfx/` auto-mapping, `shared_vanilla_dir` link tracking, `preserve_archive_structure`, and `preserve_auxiliary_assets`.
3. **Extensions, Config Formats, Install Routes & Conflict Analyzers (`Tab 2 — Extensions & Routes`):**
   - Configure `supported` deployable extensions, `archive_containers`, `editable_config_formats` / `config_extensions` (monitored by **Live-Wire Workbench**), secondary `install_routes`, `deployment` (`runtime_output_capture`, `ini_mutations`, `profile_isolated_dirs`, `post_deploy_hooks`), and declarative **`conflict_analyzers`** (`virtual_fs_path`, `archive_member`, `binary_chunk_index`, and `json_xml_key`). Mod categories (`public.taxonomy`, managed in Oversight -> Game Management) and diagnostic rules (`public.known_exception_rules`, managed in Architect Console) live cleanly in Spoke database tables rather than hardcoded inside Master Schema JSON.
4. **Priority Compiler & Structured Manifests (`Tab 3 — Load Order & Tiers`):**
   - Choose `folder_priority`, `numeric_prefix`, `manifest_list` (with declarative multi-block header/entry/footer templates and external **LOOT** YAML/CRC32 rules), or `timestamp`.
5. **Crash Autopsy Matchers, Time Capsule & Save Airgap (`Tab 4 — Logs & Backups`):**
   - Configure **Crash Autopsy** matchers, `time_capsule` folder/file targets, and `save_airgap_targets` protected by **Save Doctor**, **Creator Airlock**, and **Homestead Save Airgap**.

## 5.2 Code-Switch (Sparse Delta Packs, `{Glossary}` Tokens & 1-Click Auto-Translate)

Every string, button, tooltip, and icon in Sanctuary OS routes through **Code-Switch**:

1. **Guided 2-Step Creation & Sparse Delta Override Packs:**
   - Choose **Vocabulary / Theme** or **Language Translation** (28+ languages) in the 2-step creation drawer. Every custom pack stores only **Sparse Delta Overrides** that inherit automatically from the auto-extracted **`10,400+`-key `en-default.json` baseline**—meaning zero bloat and zero missing-string placeholders.
2. **4-Tab Source-First Visual Studio:**
   - **Tab 1 (`Core Vocabulary`):** Edit all **21 Dynamic `{Glossary}` Tokens** (`{Mod}`, `{Vault}`, `{Blueprint}`, `{Mason}`, `{Citizen}`, `{Lab}`, `{Backups}`, `{Settings}`, etc.) with live real-sentence casing and `"a"`/`"an"` grammar previews.
   - **Tab 2 (`UI Strings`):** Browse strings by section with Default English source text always visible directly above every input, plus `All / Customized / Untranslated` status pills.
   - **Tab 3 (`Translate & Replace`):** Run **1-Click Neural Auto-Translate** across **28+ languages** (`Starter`, `Remaining`, or `All` scopes with automatic `{Glossary}` token masking) or preview live before-and-after **Batch Find & Replace** diffs.
   - **Tab 4 (`Pack Info & Icons`):** Manage pack metadata, prune identical redundant keys in 1 click, and remap OS Material Symbols visually with `Default → New` glyph previews.

---

# Part 6: Supporter Pipeline, Partner Spoke Covenants & Offline/Cloud Sync Architecture

1. **Cloud-First Live Delivery + Offline Codebase & Vault Baselines:**
   - Core Schemas, Lexicons, Chameleon Themes (cached locally to `{Vault}/Data/Themes/`), Directives, and Legal Covenants sync live from **Keepers Core** without requiring desktop reinstalls, while bundled JSON/Markdown files guarantee instant 100% offline operation.
2. **Global Supporter Pipeline (`$5 = +30 Days` Dev Builds) & Transparent Ledgers:**
   - Every `$5` contribution to Sanctuary Foundry or a Partner Spoke adds `+30 days` of automated Dev Build access across Windows, macOS, and Linux / SteamOS, backed by transparent monthly **Cost vs. Spending Reports** and Carryover Ledgers.
3. **Readiness-Gated Partner Spoke Onboarding, Donation Isolation & `SRK1` Sovereignty:**
   - Partner Communities review the **Sanctuary Partners Agreement** and **Compliance Protocol**, retain **100% exclusive control over their Spoke database and non-custodial community donations (`0%` Sanctuary cut)**, can execute high-friction **Cut the Cord** severance at any time, and support cryptographic **`SRK1` Spoke Relink** profile claiming for returning Citizens.

<!-- SANCTUARY_DIRECTIVE_BUILDER_JSON:
{
  "slug": "citizen_guide",
  "_schemaVersion": 88,
  "title": "Official Citizen Guide & Interactive OS Walkthrough",
  "summary": "New to Sanctuary OS? This 10-stage interactive walkthrough, 12-module operational reference, and 6-tier clearance guide explains every persistent bar, button, card, and studio in the operating system—backed by an offline codebase baseline that automatically syncs live updates from the Sanctuary OS Hub database.",
  "tabs": [
    {
      "id": "walkthrough",
      "icon": "play_circle",
      "label": "10 STAGES",
      "value": "OS Walkthrough",
      "cards": [
        {
          "id": "walk_1",
          "icon": "space_dashboard",
          "overline": "STAGE 1 OF 10",
          "badge": "1. Shell & Bars",
          "title": "Global Shell Anatomy (Sidebar, Control Capsule, Jump Gate & Deck Overdrive)",
          "footerMeta": "Persistent Glass Frame & Context-Aware Navigation",
          "desc": "Sanctuary OS is framed by persistent WebGL2 3D Liquid Glass Optics regions that adapt dynamically to whether you are on the Foundry Landing Page or inside an active Game Workspace.",
          "subCards": [
            {
              "id": "walk_1_c1",
              "icon": "menu",
              "title": "Left Navigation Sidebar",
              "desc": "On the Landing Page: Displays Web/Foundry scrolling Quick Links (Active Workspaces, Sanctuary Foundry News, System Directives, Partner Spokes, Legal, Donations, Preferences) and—exclusively for Keepers—the Sanctuary Foundry -> Keepers Core hub. Game workspace links and the Quick Launch button are cleanly hidden here. Inside a Mounted Game Workspace: Displays the 9 Citizen Operational Sectors (Command Center, Your Vault, The Nexus, Blueprints, Comm-Link Feed, Conflict Radar 2.0, Groundhog Sandbox, Live-Wire Workbench, Time Capsule), your unlocked sub-second Command Hubs (Mason Workshop, Architect Console, Oversight Command, Wayfinder Operations, Keepers Core), and the bottom Quick Launch ignition button.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "walk_1_c_2",
              "icon": "check_circle",
              "title": "Top-Right Control Capsule, Jump Gate (Ctrl+K) & Deck Overdrive",
              "desc": "Houses the Active Workspace Selector, System Queues & Utilities (Blueprint Signature Queue, Duplicate & Update Resolver, Pocket Radar, Browser Autoloader), Notification Center (with Echo Suppressor Zero-PII Cross-Device Alert Sync), Jump Gate (Ctrl+K / Cmd+K), and 7-Domain System Preferences inside a single unified glass capsule. Press Ctrl+K / Cmd+K to open Jump Gate and fuzzy-search across all 18 OS views, installed Vault mods, Blueprints, Mason profiles, Workbench configs, Chameleon themes, and Lexicon packs—or use Deck Overdrive (Left Stick / Right Trackpad 60 FPS Chameleon Virtual Pointer, D-Pad spatial focus & slider stepping, A/R2 click + Steam OSK auto-summon, L2/X right-click menu, B layered back, L1/R1 tab cycling, and Right Stick / Left Trackpad scrolling).",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "walk_1_c_3",
              "icon": "check_circle",
              "title": "OS-Wide Right-Click Menus & Responsive Mobile Drawers",
              "desc": "Right-click any card or row across every Citizen view and Elevated Hub for instant glassmorphic quick actions, while mobile screens automatically condense drawer filter bars into a sleek Liquid Glass Selector Pill + Popover Menu across 51+ panels.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "walk_1_c_4",
              "icon": "check_circle",
              "title": "Command Center Quick Actions & Live System Telemetry Toast",
              "desc": "Instead of a permanent bottom status bar, Sanctuary OS surfaces a transient Bottom-Right System Telemetry Toast only when background scans, deployments, or system alerts are active (complete with a live scan progress bar and 1-click dismiss). Clicking the toast opens the System Log History drawer (All, Vault, The Nexus, and Alerts streams), while 1-Click Radar Sweep and Vault Lockdown live directly in Command Center and System Queues.",
              "pending": false,
              "roadmapStatus": "completed"
            }
          ]
        },
        {
          "id": "walk_2",
          "icon": "explore",
          "overline": "STAGE 2 OF 10",
          "badge": "2. Cartographer",
          "title": "The Cartographer, Binary Version Ripper & 7-Domain Preferences",
          "footerMeta": "First-Boot Coordinate Mapping & Native PE/Plist/Proton Ripper",
          "desc": "When you select a game workspace from the Landing Page or the Top Control Capsule for the first time, The Cartographer maps your local coordinates across Windows, macOS, and Linux / SteamOS (Steam Deck).",
          "subCards": [
            {
              "id": "walk_2_c1",
              "icon": "terminal",
              "title": "Game Paths (Settings -> Game & Backups with Game-Only Auto Detect)",
              "desc": "Game Executable Folder (live_path): Point this to the folder containing your game binary (e.g., .exe on Windows/Proton or .app on macOS). Binary Version Ripper (in-process Rust pelite, Info.plist, Steam .acf, and json_key) extracts the genuine engine version directly from binary headers. Active Mods Folder (mods_path): Your game's live mod folder (Deck Overdrive auto-resolves Proton compatdata/<AppID>/pfx/ prefixes and SD card libraries on Linux & Steam Deck, paired with 1-click cross-drive UAC symlink unlocking on Windows and automatic rescue of untracked mods). Saves, Logs & Cache Folder (docs_path): Auto-resolved from the Universal Master Schema so Time Capsule, Crash Autopsy log scanning, and Purge Stale Game Caches on Launch locate your user-data directory immediately.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "walk_2_c2",
              "icon": "folder_open",
              "title": "OS-Wide Master Vault Path (Settings -> Vault & Blueprints)",
              "desc": "Choose a dedicated storage root that governs the entire Sanctuary OS (Zero-Copy Exodus migrates archives safely in the background)—storing shared Chameleons (Data/Themes/) and Lexicons at the root while maintaining isolated per-game Mods/, Blueprints/, Backups/Mods/, Backups/World/, Backups/Engine/, Quarantine/, and .sanctuary_cache.db subfolders.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "walk_2_c3",
              "icon": "inventory_2",
              "title": "Per-Space Chameleons & Lexicons (Settings -> Appearance)",
              "desc": "Assign independent Liquid Glass Optics Chameleon Themes and Code-Switch Lexicon Packs for Keepers Core and each mounted Game Workspace from a single matrix—and mute secondary workspaces per alert category in Settings -> Notifications.",
              "pending": false,
              "roadmapStatus": "completed"
            }
          ]
        },
        {
          "id": "walk_3",
          "icon": "inventory_2",
          "overline": "STAGE 3 OF 10",
          "badge": "3. Vault & Cards",
          "title": "Symlink Airgap, The Highlander Rule & Echo Archive",
          "footerMeta": "Drag-and-Drop Ingestion, Suite Grouping & Dossiers",
          "desc": "Inside Your Vault, every mod lives safely inside your isolated Vault archive.",
          "subCards": [
            {
              "id": "walk_3_c_1",
              "icon": "check_circle",
              "title": "Global Drag-and-Drop Ingest, Two-Stage Download Intercept Queue & Verified Direct CDN",
              "desc": "Drag supported mod files, .zip/.rar/.7z/.tar.zst archives, or .sanctuary.override.json sidecars anywhere onto Sanctuary OS. Sanctuary hashes every file with SHA-256 (DNA), runs Bytecode Hound v4, preserves multi-folder asset trees where required by the game schema, auto-streams Verified-Mason-Only Direct CDN releases (canUseAutomatedDirectDownload + SHA-256 + mirrors[] failover while routing unverified/unlinked The Nexus entries strictly to creator landing pages), and guides multi-download batches cleanly through the Two-Stage Download Intercept Queue (Auto-Download Review -> Batched Guided Browser Stepper -> Final Keep/Disregard Summary).",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "walk_3_c_2",
              "icon": "check_circle",
              "title": "5 Vault Top Tabs, Unified Filters & Universal DLC Manager",
              "desc": "The top stat-tile carousel switches across 5 primary views (Overview | Vault | In Blueprint | Not Equipped | Archives evaluated across active + backed-up Engine versions), paired with the unified search bar, Required DLC Vault filters, and the schema-driven DLC Manager (GameSchema.launch_args_dlc_mask_template + two-panel card UI).",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "walk_3_c_3",
              "icon": "check_circle",
              "title": "The Highlander Rule, Bidirectional Twin Cohesion & Local Break-Up / Restore Grouping",
              "desc": "Mods that replace the same single-slot game feature (via Registry highlander_group_id or Static Edge atomic_logic.highlander_group) never collapse unrelated creators into one folder and never silently auto-remove your equipped mod. Equipping a rival throws an explicit Swap Alert on the card or inside Mod Dossier—letting you choose Swap, Keep Both (sending the pair to Conflict Radar), or Cancel—while bidirectional Twin Atomic Logic & Folder Yeet Cascades keep multi-module suites coupled and Break-Up / Restore Grouping lets you ungroup or restore local collection/family cards non-destructively.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "walk_3_c_4",
              "icon": "check_circle",
              "title": "Echo Archive & Family Rollbacks (Backups/Mods/)",
              "desc": "Every installed mod is archived from Version #1 using zero-extra-byte OS hardlinks via Echo Archive. Open Version History (or click Versions inside any Mod Dossier) to roll back an entire multi-file suite via the Suite Revision Matrix, or let Patch Fire Drill detect Auto-Swap Ready local versions automatically.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "walk_3_c_5",
              "icon": "check_circle",
              "title": "Two-Axis Artifact Badges, Strict Tier-0 Sync Privacy & Mod Dossiers",
              "desc": "Every Vault card displays clean two-axis badges ([ The Nexus | Edge | Local ] sync source + Stable / Unstable / Corrupted operational status with rich hover diagnostics), enforces strict Tier-0 The Nexus sync privacy (with volatile-RAM-only compliance hash-tier caching), supports 1-click Collection Add All / Remove All, Deep Yeet full teardown, and customizable Local Dossiers.",
              "pending": false,
              "roadmapStatus": "completed"
            }
          ]
        },
        {
          "id": "walk_4",
          "icon": "map",
          "overline": "STAGE 4 OF 10",
          "badge": "4. Blueprints",
          "title": "Blueprints, Patch Fire Drill, Beam to Rig & Pocket Radar",
          "footerMeta": "Zero-Copy Profile Switching & SNCXXX Cloud Uplinks",
          "desc": "Blueprints replace manual folder dragging with instant, self-healing mod loadouts that synchronize across all of your gaming rigs and mobile devices.",
          "subCards": [
            {
              "id": "walk_4_c_1",
              "icon": "check_circle",
              "title": "Patch Fire Drill & 1-Click Clone Ready (Blueprints -> Patch Readiness)",
              "desc": "Simulate any game patch across all of your Blueprints with exact 1-to-1 mod count parity. Expandable family drawers group actionable items into Needs Update, Needs Dependency Update, Auto-Swap Ready, Awaiting Patch, and Missing Dependency (with 1-click Get Dependency / Equip from Vault actions and a 99% cap whenever any mod is unready). Click Clone Ready Blueprint to generate a sanitized, ready-to-play copy that strips unpatched mods and any transitive child addons while leaving your original Blueprint untouched—or open Manage Locked Saves (BlueprintSaveLockSidePanel) inside any Blueprint to lock or clone individual co-save clusters into isolated Vault/Backups/.blueprint_saves/ slots that swap automatically whenever you equip or unequip that Blueprint.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "walk_4_c_2",
              "icon": "check_circle",
              "title": "Autonomous Self-Healing & 3-Mode Cloud Visibility",
              "desc": "After every settled Vault scan, Blueprints automatically heal renamed or moved files via SHA-256 DNA matching and prune deleted ghosts without manual popups. When syncing to the cloud, pick from 3 clear visibility modes: Public Verified / Nexus Listing, Unlisted • Uplink Code (SNCXXX), or Private • Account Only.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "walk_4_c_3",
              "icon": "check_circle",
              "title": "Beam to Rig & Browser Autoloader (1 of N)",
              "desc": "Beam to Rig transfers complete, un-scrubbed Blueprints—including local/Tier 1–6 mods, priority tiers, and conflict waivers—between your Desktop PC and Steam Deck using concurrent GZIP + Zero-PII AES-256-GCM streaming (Leave in Cloud with per-rig Complete on This Rig vs. Shred After Deploy), routing any missing downloads straight into Browser Autoloader (1 of N).",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "walk_4_c_4",
              "icon": "check_circle",
              "title": "Pocket Radar (Mobile & Web Companion — Strict Opt-In OFF Default)",
              "desc": "Cloud Vault companion syncing is OFF by default for maximum local-first privacy. When explicitly opted in inside Settings, open Pocket Radar on your phone or browser to check your encrypted Desktop Vault, Critical Failure, System Alert, and Update counts—including Edge Pulse static updates—and stage Blueprint queues remotely.",
              "pending": false,
              "roadmapStatus": "completed"
            }
          ]
        },
        {
          "id": "walk_5",
          "icon": "radar",
          "overline": "STAGE 5 OF 10",
          "badge": "5. Radar & Lab",
          "title": "Conflict Radar 2.0, Priority Compiler & Groundhog Sandbox",
          "footerMeta": "5-Tier Severity Matrix, Load Order Engine & 100% Nuke Sandbox",
          "desc": "Catch collisions before launching and verify suspect mods inside an anti-cheat-safe, save-airgapped proving ground.",
          "subCards": [
            {
              "id": "walk_5_c1",
              "icon": "emoji_events",
              "title": "100% Deterministic Conflict Radar & Frame-0 Hydration",
              "desc": "Eliminates noisy binary/XML guesswork so Conflict Radar flags only verified collisions: Authoritative Exclusive Slots & .sanctuary.manifest.json rules, exact physical/VFS file path overwrites, and true SHA-256 or multi-version duplicates—rehydrating your last scan state immediately on frame 0 and resolving conflicts cleanly via Card-Select + Confirm (while uncataloged internal binary-record overlaps are tested safely in Groundhog Sandbox or declared via creator manifests and Spoke rules).",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "walk_5_c2",
              "icon": "rule",
              "title": "Priority Compiler (Game-Agnostic Load Order Engine)",
              "desc": "Compiles topological load orders across folder_priority, manifest_list, numeric_prefix, and timestamp, complete with directional Must Load After / Before rules, Loop Breaker resolution, and a searchable Scan Scope Blueprint selector.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "walk_5_c3",
              "icon": "science",
              "title": "Groundhog Sandbox, Save Doctor & Crash Autopsy",
              "desc": "2-Column Environment Builder & Crash Autopsy: Stage a Primary Mod, Dependencies, and Conflict Check on the sticky Active Test Bench (staging only the target mod + its twin without collection sibling bleed), or paste crash logs into Crash Autopsy (Corrupted, Unstable, Unrelated pinned known errors). Save Doctor, Homestead Save Airgap & Ephemeral Homestead Attestation (4-Stage Passive Timer): Seals live saves in an external Vault mirror (SanctuarySaveVault) and mounts a disposable copy of your read-only Golden Baseline Lab Test Save on every run—waiting for loading screens to settle, suspending on ESC pause menus with zero overlays or anti-cheat hooks, playing native fullscreen PCM audio chimes when the timer finishes, signing opt-in verification receipts with an ephemeral per-process in-memory Ed25519 key (using redacted save_checkpoint_verified tokens so local save-slot and character names are never published in homestead_lab_logs), auditing Stage 4 in-game saves for magic-byte corruption, and discarding the mutated test copy on 1-click teardown.",
              "pending": false,
              "roadmapStatus": "completed"
            }
          ]
        },
        {
          "id": "walk_6",
          "icon": "construction",
          "overline": "STAGE 6 OF 10",
          "badge": "6. IDE & Backups",
          "title": "Live-Wire Workbench & Time Capsule",
          "footerMeta": "2-Column Visual Config Studio & Hardlink Backups",
          "desc": "Configure mod settings visually, sync live in-game config changes, and seal multi-gigabyte backups in seconds.",
          "subCards": [
            {
              "id": "walk_6_c_1",
              "icon": "check_circle",
              "title": "Live-Wire Workbench",
              "desc": "2-Column Visual Config Editor & Live-Wire Diff: Edit .sanctuary.template.json schemas and native .cfg, .ini, .json, .toml, .yaml, and .xml files at 60 FPS using toggles, Min/Max steppers, keybind recorders, and interactive Workbench Template Previews—paired with automatic root config deduplication and a 2-Column [In-Game Engine Edit] Live-Wire Diff Timeline.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "walk_6_c3",
              "icon": "history",
              "title": "Time Capsule (Zero-Copy Pointer Indexing & Swaps)",
              "desc": "Because your game and patch files are already on your PC, indexing an Engine Core (pink) snapshot computes the delta math across all CPU cores and writes zero-copy OS hardlink pointers in ~9 seconds without copying gigabytes of data. When DEFCON 1 Shield sounds (skipping automatically if your current patch was already indexed when it dropped), index your current patch, let your launcher install the update normally, index the new version so you never have to redownload it, and Swap Pointers between game builds anytime—paired with strictly additive World State (purple) save restores and delta-aware storage limits.",
              "pending": false,
              "roadmapStatus": "completed"
            }
          ]
        },
        {
          "id": "walk_7",
          "icon": "shield",
          "overline": "STAGE 7 OF 10",
          "badge": "7. Hubs & Security",
          "title": "Open Mason Workshop, Zero-Knowledge Seal & Zero-Choice Lockdown",
          "footerMeta": "Bytecode Hound, FIDO2 Passkeys & Zero-Choice Lockdown",
          "desc": "Every Citizen inherits local creator tooling, backed by zero-knowledge auth, hardware passkeys, and multi-format bytecode inspection.",
          "subCards": [
            {
              "id": "walk_7_c1",
              "icon": "handyman",
              "title": "Open Mason Workshop & 3-Tab Creator Hubs",
              "desc": "Access Dev Sandbox, Mason IDE, Unified 3-Tile Artifact Studio, Theme Forge (6 optical sliders + Content-Addressed <= 250 KB WebP / External HTTPS wallpapers), Lexicon Visual Studio, Notepad, and Edge Direct Push—while Mason Workshop organizes a 3-Tab Artifacts Hub (Overview | Artifacts | Registry with Pending-Only Sandbox, The Nexus, and Static Edge lanes + Metadata-Only Static Edge sync) and a dedicated 3-Tab Reports Hub (Overview | Bug Reports | Issues with 1-click Groundhog Blueprint repro cloning), and Verified Mason clearance unlocks direct cloud publishing to The Nexus (distinct from Creator Airlock, Homestead Lab's save-airgapped external-tool launcher).",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "walk_7_c2",
              "icon": "passkey",
              "title": "Zero-Knowledge Seal, CNSA 1.0 Cross-Device Sign-In & Gatekeeper Clearance",
              "desc": "Protects accounts with 600,000-iteration PBKDF2 + Bcrypt stretching and 600k Blinded Email Aliases, signing in seamlessly on Steam Deck, Desktop, or Web via ECDH P-384 Cross-Device Sign-In (QR + 6-Digit Rig Code + 2-Digit Number Match) and unlocking Elevated Hubs via Windows Hello, Gatekeeper Clearance (macOS Touch ID + com.apple.quarantine stripping), a 12-hour Device-Bound Passkey Seal, or a Live Phone/PC Companion Passkey Handshake via W3C Web Push, backed by Ghost Scrubber in-memory PII log sanitization.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "walk_7_c3",
              "icon": "gpp_bad",
              "title": "Bytecode Hound v4 & Zero-Choice Lockdown (Tier 8 Malware ONLY)",
              "desc": "Inspects archives, .NET #US heaps, recursive Base64/Zlib/Gzip streams, scripts, .pyc bytecode, and native plugins against Core + Spoke heuristics, locking the OS shell under Zero-Choice Lockdown strictly on Compliance Tier 8 (Confirmed Malware) ONLY (Tiers 1–7 never inspect, quarantine, or delete local files) until Citizen-signed Secure Shred.",
              "pending": false,
              "roadmapStatus": "completed"
            }
          ]
        },
        {
          "id": "walk_8",
          "icon": "cloud_upload",
          "overline": "STAGE 8 OF 10",
          "badge": "8. Static Edge",
          "title": "Edge Pulse & Edge Direct Push (Static Hosting)",
          "footerMeta": ".sanctuary.manifest.json • catalog.json • Lineage Hash Rollover",
          "desc": "Independent Masons and FCL Compliance Tier 1–4 creators (or self-hosted Tier 0) can distribute live update alerts, Highlander slot rules, and multi-file suite grouping with zero server costs.",
          "subCards": [
            {
              "id": "walk_8_c_1",
              "icon": "check_circle",
              "title": "Edge Pulse, FIDO2 Ed25519 Lineage & Multi-Host Edge Direct Push",
              "desc": "Sanctuary's bounded concurrent Rust poller checks remote .sanctuary.manifest.json and multi-mod .sanctuary.catalog.json endpoints with ETag / 304 caching, while creators can attest Ed25519 signing keys via FIDO2 Passkey and push releases in 1 click to Cloudflare R2 / S3 / B2, GitHub / Codeberg / Gitea Releases, GitLab, GitHub Gist, Neocities, Personal WebDAV / HTTP PUT, or a Local Synced Folder with automatic previous_hashes lineage rollover.",
              "pending": false,
              "roadmapStatus": "completed"
            }
          ]
        },
        {
          "id": "walk_9",
          "icon": "schema",
          "overline": "STAGE 9 OF 10",
          "badge": "9. Schema & Lexicon",
          "title": "Universal Master Schema, Schema Forge & Code-Switch",
          "footerMeta": "7 Engine Presets • 21 Glossary Tokens • Guided Icon Builder",
          "desc": "Configure any game engine and translate or theme the entire operating system in minutes.",
          "subCards": [
            {
              "id": "walk_9_c_1",
              "icon": "check_circle",
              "title": "Universal Master Schema, Universal DLC Manager & Schema Forge (27 Engine Presets)",
              "desc": "5-tab visual studio (Identity & Paths, Extensions & Routes, Load Order, Radar & Lab, Logs & Backups, Creation Rules) supporting multi-folder asset trees, secondary install_routes, universal schema-driven DLC Manager masking (GameSchema.launch_args_dlc_mask_template), Overwrite capture & ini_mutations, structured XML/manifest compilers, Two-Tier Community Creation Kits, and an interactive Schema Guide (paired with DB-driven Spoke public.taxonomy categories and public.known_exception_rules).",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "walk_9_c_2",
              "icon": "check_circle",
              "title": "Code-Switch (Sparse Delta Packs & 1-Click Auto-Translate)",
              "desc": "Backed by an auto-extracted 10,400+-key en-default.json baseline, custom packs store only lightweight Sparse Delta Overrides, update OS-wide nouns dynamically via 21 Glossary Tokens, and include a 2-Step Creation Wizard, Source-First UI String Browser, Guided Icon Overrides, and 1-Click Neural Auto-Translate across 28+ languages.",
              "pending": false,
              "roadmapStatus": "completed"
            }
          ]
        },
        {
          "id": "walk_10",
          "icon": "handshake",
          "overline": "STAGE 10 OF 10",
          "badge": "10. Support & Partners",
          "title": "Command Center Support Desk, Sovereign Covenants & Cut the Cord",
          "footerMeta": "$5 = +30 Days Dev Builds • 0% Partner Cut • Sovereign Covenants",
          "desc": "Track open support tickets, audit transparent monthly server ledgers, or launch a Sovereign Partner Spoke.",
          "subCards": [
            {
              "id": "walk_10_c1",
              "icon": "favorite",
              "title": "Command Center Support Desk & Scoped Tickets",
              "desc": "View and reply to your active Spoke Support Tickets right from Command Center (or switch cleanly between Spoke and Keepers Core tickets inside Settings -> Support Tickets).",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "walk_10_c2",
              "icon": "gavel",
              "title": "Transparent Monthly Cost Ledgers & $5 = +30 Days Burn-on-Redeem Blind Vouchers",
              "desc": "Inspect itemized 2-column Cost vs. Spending Reports and live carryover ledgers in Supporter & Perks, stack quantized +30 days of Global Dev Build access per $5 donated (0% Sanctuary cut) via atomic burn-on-redeem **Blind Donation Vouchers (bdv1_*)** with UTC-day-bucketed timestamps and zero odd-cent remainders, and sync Verified Mason supporter perks across rigs with Zero-PII E2EE.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "walk_10_c3",
              "icon": "cloud_sync",
              "title": "Cut the Cord, Pairwise Blinded UUIDs (UUIDv8), SRK1 Spoke Relink & Mirror Uplink",
              "desc": "Partner communities (schema.sql v18, 64 tables) retain 100% database and donation ownership under Sovereign Covenants, isolate federated user IDs via Pairwise Per-Spoke Blinded UUIDv8 identities (SPOKE_VAULT_MASTER_KEY) and per-Spoke Citizen_<8hex> pseudonymous handles (with column-level Spoke profile/social-graph grant lockdowns and check_hardware_ban RPCs), can execute irreversible Cut the Cord severance behind a \"CUT THE CORD\" phrase lock (keeping Spoke-local statutory & Zero-PII watchdogs active), let returning users claim legacy Spoke profiles cleanly with SRK1 Spoke Relink Tokens (or Verified Mason Ed25519 / Static Edge Manifest recovery), and stay aligned via Mirror Uplink offline baselines + live cloud updates.",
              "pending": false,
              "roadmapStatus": "completed"
            }
          ]
        }
      ]
    },
    {
      "id": "modules",
      "icon": "explore",
      "label": "12 MODULES",
      "value": "Citizen Tools",
      "cards": [
        {
          "id": "mod_1",
          "icon": "explore",
          "overline": "MODULE 1 OF 12",
          "badge": "1. Cartographer",
          "title": "The Cartographer & 7-Domain Settings",
          "footerMeta": "Initial Setup • 3 Coordinates",
          "desc": "Cross-platform drive reconnaissance (Windows .exe + 1-click symlink unlock, macOS .app, and **Deck Overdrive** Proton compatdata + SD cards), separated OS-wide **Master Vault Path** (**Zero-Copy Exodus**) vs. **Game-Only Auto Detect**, auto-resolved **Saves, Logs & Cache**, Per-Space Chameleon/Lexicon assignments, and Per-Spoke Notification Muting.",
          "tip": "Click the Cloud Auto-Detect icon during setup to automatically locate your Game Bin and Artifacts directories for the active workspace.",
          "subCards": [
            {
              "id": "mod_1_c1",
              "icon": "terminal",
              "title": "Game Bin Folder (Live Engine)",
              "desc": "Where your game executable lives. Sanctuary reads PE headers directly from the .exe (or macOS .app Info.plist) to guarantee 100% patch version accuracy with zero antivirus false positives."
            },
            {
              "id": "mod_1_c2",
              "icon": "folder_open",
              "title": "Active Artifacts Folder (Symlink Target)",
              "desc": "Your game's live Artifacts folder. Never drop files here manually—Sanctuary projects high-speed symlinks into this directory from your isolated Vault."
            },
            {
              "id": "mod_1_c3",
              "icon": "inventory_2",
              "title": "Isolated Vault Folder (Deep Storage)",
              "desc": "Your airgapped archive containing Artifacts/, Blueprints/, Backups/World, Backups/Engine, Backups/Mods, Quarantine/, and Data/Cache (.sanctuary_cache.db)."
            },
            {
              "id": "mod_1_c4",
              "icon": "verified_user",
              "title": "Windows, macOS & Linux / SteamOS Symlink Permissions",
              "desc": "Enable Windows Developer Mode (or macOS Full Disk Access; native POSIX symlinks on Linux & SteamOS) so the Airgap engine can project zero-byte symlinks and manage com.apple.quarantine attributes cleanly."
            }
          ]
        },
        {
          "id": "mod_2",
          "icon": "space_dashboard",
          "overline": "MODULE 2 OF 12",
          "badge": "2. Command Center",
          "title": "The Command Center",
          "footerMeta": "System Dashboard • 4 Health States",
          "desc": "Unified conflict/readiness stat tiles, border-tinted Liquid Glass **System Alert Cards** with Ignore / Restore, followed-creator **Comm-Link** tailoring, live **Spoke Support** Open Tickets, 2x3 **System Telemetry**, **Jump Gate (Ctrl+K)**, and **Deck Overdrive**.",
          "tip": "Use Command Center quick actions or the Top-Right Control Capsule to trigger a Radar Sweep, inspect System Queues, or engage instant Vault Lockdown.",
          "subCards": [
            {
              "id": "mod_2_c1",
              "icon": "check_circle",
              "title": "System Stable (Green State)",
              "desc": "All equipped artifacts match your active game version, all required DLCs and dependencies are satisfied, and zero unmitigated collisions exist."
            },
            {
              "id": "mod_2_c2",
              "icon": "system_update_alt",
              "title": "Artifact Updates Available (Blue State)",
              "desc": "Newer SHA-256 versions have been detected either via the Spoke Cloud Registry or decentralized mason .sanctuary.manifest.json / .sanctuary.catalog.json endpoints."
            },
            {
              "id": "mod_2_c3",
              "icon": "warning",
              "title": "Citizen Action Recommended (Amber State)",
              "desc": "An equipped artifact is flagged as Unstable or has an unresolved Severity 3 Tuning Overlap awaiting a Load Order winner."
            },
            {
              "id": "mod_2_c4",
              "icon": "error",
              "title": "Critical Failure Detected (Red State)",
              "desc": "An equipped artifact is Corrupted, incompatible with your Game Patch, missing a mandatory dependency/DLC, or locked in a Severity 4 Fatal Clash."
            }
          ]
        },
        {
          "id": "mod_3",
          "icon": "inventory_2",
          "overline": "MODULE 3 OF 12",
          "badge": "3. Your Vault",
          "title": "5-Tab {Vault}, Symlink Airgap, The Highlander Rule & Universal DLC Manager",
          "footerMeta": "Isolated Storage • SHA-256 Dna",
          "desc": "Zero-copy symlink projection across Overview | {Vault} | In {Blueprint} | Not Equipped | Archives (evaluated across active + backed-up Engine versions), two-axis [ {Nexus} | Edge | Local ] + status badges, strict Tier-0 sync privacy, bidirectional Twin Atomic Logic & Folder Yeet Cascades, local Break-Up / Restore Grouping, **The Highlander Rule** explicit swap alerts (Swap / Keep Both), schema-driven **DLC Manager** (launch_args_dlc_mask_template), and zero-byte hardlink **Echo Archive (Backups/Mods/)**.",
          "tip": "Your Local Artifact Dossier is decoupled from the cloud—you can freely customize artifact titles, creator URLs, cover images, and tags locally.",
          "subCards": [
            {
              "id": "mod_3_c1",
              "icon": "fingerprint",
              "title": "Global Drop-Zone & DNA Match",
              "desc": "Drag and drop supported artifact binaries, .zip, .rar, .7z, .mrpack, .wabbajack, JSON bundles, or .sanctuary.override.json files anywhere into Sanctuary OS. Duplicate SHA-256 hashes are automatically intercepted."
            },
            {
              "id": "mod_3_c2",
              "icon": "cloud_done",
              "title": "Edge Pulse (.sanctuary.override.json)",
              "desc": "When an artifact archive includes a mason's .sanctuary.override.json, Sanctuary binds its SHA-256 lineage to the mason's static .sanctuary.manifest.json or .sanctuary.catalog.json URL for serverless update alerts."
            },
            {
              "id": "mod_3_c3",
              "icon": "delete_sweep",
              "title": "Deep Yeet",
              "desc": "Removing a core master library (such as a shared framework) automatically alerts you and queues all dependent add-ons so your loadout never breaks."
            },
            {
              "id": "mod_3_c4",
              "icon": "visibility_off",
              "title": "Ghosted Diagnostic States",
              "desc": "Incompatible or broken artifacts automatically enter a translucent Ghosted state with hover tooltips detailing Missing DLC, Version Mismatches, or Collisions."
            }
          ]
        },
        {
          "id": "mod_4",
          "icon": "map",
          "overline": "MODULE 4 OF 12",
          "badge": "4. Blueprints",
          "title": "Blueprints, Patch Fire Drill & Beam to Rig",
          "footerMeta": "Instant Hot-Swap • Cloud & Offline",
          "desc": "1-to-1 **Patch Fire Drill** with **1-Click Clone Ready Blueprint**, 3-mode Cloud Blueprint visibility (Public / Unlisted / Private), autonomous SHA-256 self-healing, concurrent GZIP + AES-256-GCM **Beam to Rig**, and **Pocket Radar**.",
          "tip": "Use 'Snapshot Active Blueprint' anytime to clone your currently deployed loadout into an experimental profile before adding new artifacts.",
          "subCards": [
            {
              "id": "mod_4_c1",
              "icon": "swap_horiz",
              "title": "1-Click Blueprint Hot-Swap",
              "desc": "Switch active loadouts directly from the Vault header or Blueprints view. Sanctuary instantly re-projects the exact symlinks and load order for that profile."
            },
            {
              "id": "mod_4_c2",
              "icon": "tag",
              "title": "6-Digit Cloud Uplink (SNCXXX)",
              "desc": "Share your loadout with the community or across devices using a compact 6-character alphanumeric coordinate code."
            },
            {
              "id": "mod_4_c3",
              "icon": "data_object",
              "title": "Offline JSON Import/Export with modMeta",
              "desc": "Export portable JSON blueprints that embed your custom Local Dossier metadata (author links, custom names) and workspace ID for 100% offline preservation."
            },
            {
              "id": "mod_4_c4",
              "icon": "install_mobile",
              "title": "Remote Mobile/Web Queue Staging",
              "desc": "Browse The Nexus on your phone or tablet, stage a blueprint queue encrypted in the cloud, and approve it in one click when you sit down at your PC."
            }
          ]
        },
        {
          "id": "mod_5",
          "icon": "hub",
          "overline": "MODULE 5 OF 12",
          "badge": "5. Nexus & Browser",
          "title": "The Nexus, Verified Direct CDN & Two-Stage Download Intercept Queue (1 of N)",
          "footerMeta": "Metadata Registry • Zero-Tax Discovery",
          "desc": "Discovery for Mods, Blueprints, Sparse Delta Lexicons, Content-Addressed Chameleons, Config Templates (workbench_template), and Community Creation Kits (creation_kit), paired with **Verified-{Mason}-Only Automated Direct CDN Downloads** (canUseAutomatedDirectDownload + SHA-256 + mirrors[] failover) and the **Two-Stage Download Intercept Queue** (Auto-Download Review -> Batched Guided Browser Stepper -> Final Keep/Disregard Summary).",
          "tip": "You can toggle the Integrated Side Browser on or off anytime in System Preferences -> Network depending on whether you prefer in-app or external browsing.",
          "subCards": [
            {
              "id": "mod_5_c1",
              "icon": "tune",
              "title": "Smart Compatibility Filtering",
              "desc": "The Nexus automatically cross-references your installed Game Patch and owned DLCs, highlighting compatible releases and enforcing Tier-0 public safety."
            },
            {
              "id": "mod_5_c2",
              "icon": "download",
              "title": "Verified Direct CDN & Two-Stage Download Intercept Queue",
              "desc": "Verified-Mason releases (canUseAutomatedDirectDownload + SHA-256 + mirrors[]) auto-download cleanly while unverified/unlinked The Nexus entries route to creator landing pages via Auto-Download Review -> Batched Guided Browser Stepper -> Final Keep/Disregard Summary."
            },
            {
              "id": "mod_5_c3",
              "icon": "verified",
              "title": "Mason Profiles & Direct Attribution",
              "desc": "Follow your favorite Masons to see their posts in your Comm-Link feed. Sanctuary takes 0% platform tax and links directly to mason Patreon, Ko-fi, and websites."
            },
            {
              "id": "mod_5_c4",
              "icon": "radar",
              "title": "Crowd-Sourced Scout Queue",
              "desc": "Unidentified local artifacts can be submitted via the Scout Dossier or marked 'Flag as Local' to permanently exclude private files from cloud lookups."
            }
          ]
        },
        {
          "id": "mod_6",
          "icon": "radar",
          "overline": "MODULE 6 OF 12",
          "badge": "6. Conflict Radar 2.0",
          "title": "Deterministic Conflict Radar & Priority Compiler",
          "footerMeta": "5-Tier Severity Matrix • Strategy-Aware Load Order",
          "desc": "Zero-guesswork collision detection (Authoritative Exclusive Slots/manifests, exact physical/VFS file overwrites, and SHA-256/multi-version duplicates with frame-0 hydration), Card-Select + Confirm resolution, directional load rules (Lock Manual Order), and structured manifest compilation.",
          "tip": "Click 'Inspect & Resolve' on any conflict card to select which artifact wins in-game and assign it to an elevated Priority Tier.",
          "subCards": [
            {
              "id": "mod_6_c1",
              "icon": "emoji_events",
              "title": "1-Click 'Set Winner' & Priority Override Tiers",
              "desc": "Click 'Set Winner' on any conflict or assign artifacts across 4 game-agnostic Priority Tiers (Standard Load, Late Load Tier 1, High Priority Tier 2, Final Override Tier 3)."
            },
            {
              "id": "mod_6_c2",
              "icon": "rule",
              "title": "Directional Load Order Rules & Loop Breaker",
              "desc": "Lock Must Load After (Wins) or Must Load Before (Yields) dependencies between any two artifacts, with automatic DFS circular-loop detection and 1-click Break Loop resolution."
            },
            {
              "id": "mod_6_c3",
              "icon": "warning",
              "title": "5-Tier Severity Matrix (Severity 1–5)",
              "desc": "Classifies overlaps across Severity 5 (Circular Loop), Severity 4 (Fatal Core/Script Clash), Severity 3 (Gameplay Tuning Overlap), Severity 2 (Duplicate Clone), and Severity 1 (Visual/Texture Override)."
            },
            {
              "id": "mod_6_c4",
              "icon": "layers",
              "title": "Searchable Scan Scope & 4 Load Order Engines",
              "desc": "Switch Scan Scope across 100+ Blueprints via a searchable selector and compile load order via Priority Override Tiers (dynamic manifest), Manifest List (loadorder.txt), Numeric Prefix (001_), or Timestamp Order."
            }
          ]
        },
        {
          "id": "mod_7",
          "icon": "science",
          "overline": "MODULE 7 OF 12",
          "badge": "7. Sandbox",
          "title": "Groundhog Sandbox & Save Doctor",
          "footerMeta": "Airgapped Sandbox • Live Crash Autopsy",
          "desc": "Externalized immortal Vault save mirror, **Save Doctor** read-only Golden Baseline + disposable test copy with Stage 4 magic-byte corruption auditing, ephemeral per-process in-memory Ed25519 {Lab} attestation keys & redacted save_checkpoint_verified tokens, zero-anti-cheat passive 4-stage timer, native fullscreen PCM chimes, **Homestead Save Airgap**, and **Crash Autopsy** pinned diagnostics.",
          "tip": "Passing a timed Groundhog Sandbox playtest and saving in-game automatically verifies your Sandbox artifact for publishing!",
          "subCards": [
            {
              "id": "mod_7_c1",
              "icon": "bolt",
              "title": "100% Nuke Symlink Injection",
              "desc": "Temporarily strips your active loadout symlinks and injects only the isolated test subject plus its mandatory dependencies."
            },
            {
              "id": "mod_7_c2",
              "icon": "shield",
              "title": "Homestead Save Airgap",
              "desc": "Swaps your live user saves directories with a dedicated Lab Test Save slot during testing so your primary save slots can never be corrupted."
            },
            {
              "id": "mod_7_c3",
              "icon": "bug_report",
              "title": "Crash Autopsy Monitor",
              "desc": "Purges stale logs before launch and watches for engine exception and crash output in real time, matching against community diagnostic signatures."
            },
            {
              "id": "mod_7_c4",
              "icon": "compare_arrows",
              "title": "1v1 Conflict Stability Protocol",
              "desc": "Pit two suspected conflicting artifacts together in isolation to verify compatibility and submit telemetry directly to Architects."
            }
          ]
        },
        {
          "id": "mod_8",
          "icon": "history",
          "overline": "MODULE 8 OF 12",
          "badge": "8. Time Capsule & IDE",
          "title": "Time Capsule, Live-Wire Workbench & {Mason} Workshop Hubs",
          "footerMeta": "Zero-Copy Pointers • Live-Wire Diff",
          "desc": "Zero-copy rayon delta-math & OS hardlink pointer indexing (Engine Core instant version pointer swaps + strictly additive World State save restores), build-aware **DEFCON 1 Shield**, 60 FPS 2-column visual config editing with **Live-Wire Diff**, and {Mason} Workshop's **3-Tab {Mods} Hub** (Pending-Only lanes + Metadata-Only Static Edge sync) & **3-Tab Reports Hub** (1-click Groundhog repro cloning).",
          "tip": "When DEFCON 1 sounds, Sanctuary skips redundant backups if your current build is already indexed—let your launcher update normally, index the new patch once it lands, and Swap Pointers between builds anytime.",
          "subCards": [
            {
              "id": "mod_8_c1",
              "icon": "archive",
              "title": "World State (Purple) & Engine Core (Pink)",
              "desc": "Independently safeguard user saves, profiles, and configs (World State) and index clean vanilla game binaries + DLC folders (Engine Core, automatically excluding deployed artifacts)."
            },
            {
              "id": "mod_8_c2",
              "icon": "home_storage",
              "title": "9-Second Delta Math & Zero-Copy Pointers",
              "desc": "Because game and patch files are already on your PC, indexing computes delta math and writes native OS hardlink pointers instead of copying gigabytes of data."
            },
            {
              "id": "mod_8_c3",
              "icon": "settings_backup_restore",
              "title": "Instant Version Pointer Swaps & Additive Saves",
              "desc": "Let your launcher update normally, index the new patch to avoid redownloading, and Swap Pointers between builds in seconds—or surgically extract individual save slots."
            },
            {
              "id": "mod_8_c4",
              "icon": "construction",
              "title": "Live-Wire Workbench & Open Mason Workshop",
              "desc": "Edit artifact .json/.ini/.cfg files with safe visual toggles and sliders synced live with a Monaco Raw Code Diff editor—plus full local Sandbox & Export Release tools for all Citizens."
            }
          ]
        },
        {
          "id": "mod_9",
          "icon": "shield",
          "overline": "MODULE 9 OF 12",
          "badge": "9. Themes & Security",
          "title": "Liquid Glass Optics, Zero-Knowledge Seal & Zero-Choice Lockdown",
          "footerMeta": "Liquid Glass V3 • Core + Spoke Heuristics",
          "desc": "1:1 physical-pixel WebGL2 refraction, <= 250 KB content-addressed WebP wallpapers + external HTTPS URLs, OWASP 600k Zero-Knowledge Auth, Pairwise Per-Spoke Blinded UUIDv8 + Citizen_<8hex> handles, **Gatekeeper Clearance** Touch ID & Companion Handshakes, **Ghost Scrubber**, and **Bytecode Hound v4** **Zero-Choice Lockdown**.",
          "tip": "Sanctuary OS works 100% offline without an account—and if you sign in, elevated roles are protected by hardware/biometric FIDO2 Passkeys.",
          "subCards": [
            {
              "id": "mod_9_c1",
              "icon": "palette",
              "title": "Liquid Glass Optics",
              "desc": "Switch between Dark and Light presets, download community Chameleons, or build your own in Theme Forge with live refractive saturation, rim light, and specular glare sliders."
            },
            {
              "id": "mod_9_c2",
              "icon": "translate",
              "title": "Code-Switch",
              "desc": "Hot-swap the entire OS vocabulary between Standard Technical English, Sanctuary Sci-Fi Cyberpunk, Community Casual, or Spoke Dialect Packs."
            },
            {
              "id": "mod_9_c3",
              "icon": "security",
              "title": "Bytecode Hound",
              "desc": "Combines Core Heuristics and Spoke Heuristics with Zlib/Zstd binary stream decompression to inspect .zip, .mod, .bin, .dll, .exe, and compiled script bytecode."
            },
            {
              "id": "mod_9_c4",
              "icon": "gpp_bad",
              "title": "Zero-Choice Lockdown",
              "desc": "If Tier 8 Malware is detected, Sanctuary isolates the file in Quarantine, locks the workspace shell, displays the exact trigger & source in the side panel, and overwrites the file with zeros upon your Secure Shred signature."
            }
          ]
        },
        {
          "id": "mod_10",
          "icon": "cloud_upload",
          "overline": "MODULE 10 OF 12",
          "badge": "10. Edge Pulse",
          "title": "Edge Pulse & Edge Direct Push",
          "footerMeta": ".Sanctuary.Manifest.JSON • .Sanctuary.Catalog.JSON • Edge Direct Push",
          "desc": "Bounded concurrent Rust polling (ETag / 304 cached .sanctuary.manifest.json & .sanctuary.catalog.json), multi-host 1-click **Edge Direct Push**, Metadata-Only Static Edge sync, and automatic previous_hashes lineage rollover.",
          "tip": "Use a single .sanctuary.catalog.json URL across your entire artifact portfolio so Citizens receive update pings for every artifact from one static file.",
          "subCards": [
            {
              "id": "mod_10_c1",
              "icon": "cloud_upload",
              "title": "Edge Direct Push (6 Providers)",
              "desc": "Push .sanctuary.manifest.json or .sanctuary.catalog.json directly from the Rust backend to GitHub, GitHub Gist, GitLab/Codeberg, Neocities, WebDAV, or a Local Synced Folder."
            },
            {
              "id": "mod_10_c2",
              "icon": "history",
              "title": "Automatic previous_hashes Lineage Rollover",
              "desc": "Absorbs historical SHA-256 hashes from your Sandbox and remote manifest so existing Citizens are notified immediately when v1.1+ ships."
            },
            {
              "id": "mod_10_c3",
              "icon": "find_replace",
              "title": "In-Place Lineage File Replacement",
              "desc": "Dropping an updated .zip automatically locates the older file by its previous_hashes lineage and replaces it in-place without leaving duplicate artifacts."
            },
            {
              "id": "mod_10_c4",
              "icon": "lock",
              "title": "100% Local API Token Isolation",
              "desc": "Personal Access Tokens stay strictly on your local machine and are never transmitted to Sanctuary servers or bundled into exported .zip archives."
            }
          ]
        },
        {
          "id": "mod_11",
          "icon": "schema",
          "overline": "MODULE 11 OF 12",
          "badge": "11. Schema & Lexicon",
          "title": "Universal Master Schema & Code-Switch",
          "footerMeta": "27 Engine Presets • 21 Glossary Tokens • Icon Overrides",
          "desc": "**Schema Forge** with **27** engine presets, multi-folder asset trees, secondary install_routes, launch_args_dlc_mask_template DLC masking, **10,400+**-key auto-extracted baseline, 21 {Glossary} tokens, Source-First Studio, DB-driven categories/exception rules, and **1-Click Neural Auto-Translate (28+ languages)**.",
          "tip": "Click the book icon (Schema Codex / Lexicon Codex) in the studio header at any time for an interactive field-by-field reference.",
          "subCards": [
            {
              "id": "mod_11_c1",
              "icon": "terminal",
              "title": "Schema Forge (Routes & Config Watcher)",
              "desc": "Map Windows (.exe), macOS (.app), and Linux / SteamOS (Proton compatdata) paths, custom secondary install_routes (.dll, .asi, .lua), and config_extensions for live in-game config syncing."
            },
            {
              "id": "mod_11_c2",
              "icon": "category",
              "title": "Database Taxonomy & Exception Rule Tables",
              "desc": "Manage per-game artifact categories in Spoke public.taxonomy (Oversight Game Management) and regex/keyword crash-log diagnostic rules in Spoke public.known_exception_rules (Architect Console)—automatically synced to offline desktop caches."
            },
            {
              "id": "mod_11_c3",
              "icon": "translate",
              "title": "21 Dynamic Glossary Tokens & Smart Grammar",
              "desc": "Change Artifact, Vault, or Blueprint once in Tab 1 to interpolate across 10,400+ strings with automatic casing and indefinite article ('a'/'an') grammar."
            },
            {
              "id": "mod_11_c4",
              "icon": "apps",
              "title": "Guided Searchable Icon Override Builder",
              "desc": "Select any target OS icon from a searchable dropdown and pick a replacement Material Symbol with live Default → New glyph previews."
            }
          ]
        },
        {
          "id": "mod_12",
          "icon": "handshake",
          "overline": "MODULE 12 OF 12",
          "badge": "12. Spoke & Covenants",
          "title": "Sovereign Covenants, Cut the Cord & Mirror Uplink",
          "footerMeta": "Partners Agreement • Cut The Cord • 0%-Cut Donations",
          "desc": "Sub-second Elevated Hubs, schema.sql v18 (64 tables) & schema_os.sql v13 (32 tables), 100% Wayfinder-isolated community donations, burn-on-redeem quantized $5 Blind Donation Vouchers (bdv1_*), **Cut the Cord** severance, cryptographic **SRK1 Spoke Relink Tokens**, and **Mirror Uplink** bilateral sync.",
          "tip": "All Directives, Legal Covenants, Schemas, and Lexicons use local codebase files for offline backup while syncing live updates from the Hub database.",
          "subCards": [
            {
              "id": "mod_12_c1",
              "icon": "gavel",
              "title": "Partners Agreement & Compliance Protocol",
              "desc": "Accessible anytime in Wayfinder Spoke Maintenance and required before submitting a Partner Spoke application on the Landing Page."
            },
            {
              "id": "mod_12_c2",
              "icon": "link_off",
              "title": "Unilateral 'Cut the Cord' Severance",
              "desc": "Complete the phrase-locked Cut the Cord safeguard in Wayfinder Operations to revoke all Spoke Gateway Tokens and purge your sealed Vault credential from the Hub while keeping 100% of your community's 64-table schema.sql v18 Supabase database."
            },
            {
              "id": "mod_12_c3",
              "icon": "volunteer_activism",
              "title": "0%-Cut Non-Custodial Community Donations",
              "desc": "Bind your community's own Stripe, Ko-fi, or OpenCollective checkout link in Spoke Control—Sanctuary OS takes 0% platform cut."
            },
            {
              "id": "mod_12_c4",
              "icon": "system_update_alt",
              "title": "Dev Builds & Cross-Platform Auto-Updater",
              "desc": "Supporters ($5 = +30 Days) and Partner team members receive automated Windows (.msi/.exe), macOS (.dmg/.app.tar.gz), and Linux / SteamOS (.AppImage/.deb) Dev Build updates."
            }
          ]
        }
      ]
    },
    {
      "id": "roles",
      "icon": "admin_panel_settings",
      "label": "6 Tiers",
      "value": "Role Tiers",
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
    }
  ],
  "_bodySig": 1618510589,
  "isActive": true
}
-->
