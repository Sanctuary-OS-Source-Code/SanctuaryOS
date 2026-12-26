# Sanctuary OS: Zero-Reinstall Player & Creator Migration Guide

Switching mod managers has historically meant wiping your game folder, losing months of curated load-order rules, and re-downloading hundreds of gigabytes of archives—exemplified by Nexus Mods retiring the *Nexus Mods App* in January 2026 with zero automated migration path.

**Sanctuary OS** eliminates migration friction completely through **Zero-Copy Exodus** (1-click external mod manager hardlink import), **The Rosetta Protocol** (third-party modlist translation), **The Quartermaster** (FOMOD/BAIN guided installer), and the **Open Mason Workshop**.

---

## Quick Migration Path Reference Matrix

| Source Platform / Tool | What Sanctuary OS Imports Automatically | Disk Duplication | Clean Uninstall / Disarm Behavior |
| :--- | :--- | :--- | :--- |
| **Mod Organizer 2 (MO2)** | `mods/<Mod>/` folders, `meta.ini` (IDs, versions, URLs), `modlist.txt`, `plugins.txt`, `loadorder.txt` via **Zero-Copy Exodus** | **0 Extra Bytes** (OS Hardlink Vaulting) | Leaves vanilla game folder clean; converts MO2 profiles directly into hot-swappable Blueprints |
| **Vortex (Nexus Mods)** | Staging folders, `vortex.deployment.json` / `.vortex_deployment`, directional load rules & `collection.json` via **Zero-Copy Exodus** | **0 Extra Bytes** (OS Hardlink Vaulting) | Surgically unlinks Vortex deployment state without deleting shared root engine binaries |
| **Sims 4 Mod Manager (S4MM)** | Existing `Mods/` packages, `.ts4script` twins, subfolders & CurseForge/creator metadata | **0 Extra Bytes** (Airgap Evacuation) | Evacuates live `Mods/` into an airgapped Vault, groups suites, and compiles clean `Resource.cfg` tiers |
| **BG3 Mod Manager (BG3MM)** | `.pak` archives in `%LOCALAPPDATA%` + `modsettings.lsx` active load order profiles via **Zero-Copy Exodus** | **0 Extra Bytes** (OS Hardlink Vaulting) | Replaces brittle manual XML edits with declarative Master Schema manifest compilation |
| **r2modman / Gale (Thunderstore)** | `mods.yml`, `BepInEx/plugins`, and Thunderstore profile trees via **Zero-Copy Exodus** (`ror2mm://` supported) | **0 Extra Bytes** (OS Hardlink Vaulting) | Disarms legacy links cleanly while adding Bytecode Hound scanning & Crash Autopsy |
| **Wabbajack / CurseForge / `.mrpack`** | `.wabbajack`, `collection.json`, CurseForge `manifest.json` & Modrinth `modrinth.index.json` | **0 Re-Downloads** for owned SHA-256 files | Binds owned local hashes instantly; queues missing files in Guided Side Browser (`1 of N`) (note: `.wabbajack` translates manifest lists & hashes, not legacy binary BSDiff patches) |

---

## Part A: Player ("Citizen") Zero-Reinstall Migration Workflow

### Step 1: Initialize Cartographer & Clear Cloud-Sync Traps
1. **Install & Map Coordinates:** Launch `SanctuaryOS.exe` (Windows), the universal `.dmg` (macOS, with automatic `com.apple.quarantine` handling), or the portable `.AppImage` / `.deb` (Linux & SteamOS). Use **Cloud Auto-Detect** in **The Cartographer** to map your **Game Bin Folder** (verified offline via Rust `pelite` PE headers or macOS `Info.plist`), **Active Mods Folder**, and isolated **Vault Folder** (across any SSD/NVMe drive with Windows Developer Mode or POSIX symlinks).
2. **Verify Cloud-Sync Safety:** Let **Cloud-Sync Folder Sentinel** inspect your `Documents` and user-data directories against OneDrive, iCloud Drive, Dropbox, Google Drive, and 5+ other sync clients so cloud "Files On-Demand" dehydration never breaks symlinks or locks save files.

### Step 2: Import Existing Manager Setups With Zero-Copy Exodus (Zero Duplication)
1. **1-Click External Manager Import (`Blueprints -> Migrate External Manager`) or Legacy Dirty Folder Untangler:** Point **Zero-Copy Exodus** at your existing **MO2**, **Vortex** (`vortex.deployment.json`), **BG3MM** (`modsettings.lsx`), or **r2modman / Gale** (`mods.yml`) directories. If your game root or `Mods/` directory already contains loose unmanaged mods dropped directly into vanilla folders, run the **1-Click Legacy Dirty Folder Untangler** inside Cartographer / Setup to safely evacuate foreign mod files into your airgapped Vault while preserving your SHA-256 Clean Vanilla Baseline untouched.
2. **Zero-Byte Vaulting & Suite Grouping:** Sanctuary computes SHA-256 fingerprints, runs **Bytecode Hound** heuristic scans, links files into `<Vault>/Mods/` and `<Vault>/Backups/Mods/` via OS hardlinks (`fs::hard_link`, consuming **0 extra bytes** on same-volume imports), safely disarms legacy deployment links, coalesces multi-file suites into single Parent Cards, and converts your old profiles into **Blueprints**.
3. **100% Offline Local Sandbox Prototyping (Optional):** Want to test Sanctuary OS on any of the **27 Master Schema engine presets** (or a custom Master Schema JSON) without touching your live game directory or connecting a cloud Spoke? Open **Active Workspaces -> Offline Sandbox -> Create Offline Sandbox Workspace** with **Auto-Mock Folders** enabled to spin up an isolated local `sandbox_<slug>` workspace complete with mock game/mods/user-data folders, a SHA-256 vanilla baseline, and ready-to-drop sample test files.

### Step 3: Translate Third-Party Packs (Rosetta Protocol & Quartermaster)
1. **Instant Local DNA Binding (Rosetta Protocol):** Drop any Nexus `collection.json`, `.wabbajack`, CurseForge `manifest.json`, or Modrinth `.mrpack` archive onto Sanctuary OS or import in **Blueprints**. **The Rosetta Protocol** compiles external manifests into native Sanctuary **Blueprints**, binds owned Vault SHA-256 hashes immediately, and walks multi-option archives interactively with **The Quartermaster** (`fomod/ModuleConfig.xml` / BAIN wizard).
2. **Browser Autoloader Stepper (`1 of N`):** Missing files queue into the **Integrated Side Browser**, opening each creator's official page in sequence with target version chips, intercepting the `.zip`/`.7z`/`.rar` download in memory for Bytecode Hound scanning, hashing it into your Vault, and auto-advancing to `2 of N`—with zero speed caps or Premium API fees.

### Step 4: Seal Your Baseline, Protect Saves & Sync Across Rigs
1. **Save Doctor & Time Capsule Pointer Baselines:** Open **Time Capsule** to index a ~9-second zero-copy OS hardlink pointer baseline of your **Engine Core** (and seal your **World State** saves), while **Save Doctor** automatically pairs `{Vault}/.sanctuary_save_doctor/<ws>.sanctuary-save-manifest.json` with your active save state and warns before launch if switching Blueprints removes required mods. When a new game patch arrives, let your launcher update normally, index the new version's pointers so you never have to redownload it, and **Swap Pointers** between builds anytime.
2. **Beam to Steam Deck or Secondary PC (Opt-In Cloud Sync):** Export an offline Blueprint `.json` (preserving custom `modMeta` titles and URLs), share a 6-character `SNCXXX` uplink code, or opt in to stage an AES-256-GCM encrypted queue (**Pocket Radar / Beam to Rig** sync defaults strictly **OFF** until enabled by you) to your Steam Deck or Mobile PWA.

---

## Part B: Mod Creator ("Mason") Zero-Lock-In Publishing Workflow

Every Citizen account inherits the local **Open Mason Workshop** out of the box—no gatekeeping required to build, test, or package releases—plus **Creator Airlock** when running external authoring tools inside a save-airgapped Homestead session with automatic post-exit save restoration.

### Step 1: Stage Multi-File Suites & Visual Config UIs
1. **Build in Mod Creation Studio & Configure Metadata Records:** Use **Mod Creation Studio** (`Guided Visual Builder`, **Two-Tier Community Creation Kits**, `NameMap` Virtual Archive Cloner with live `DDS`/`KTX2` previews, Spreadsheet Tuning IDE, WebGL2 `.glb` 3D Viewport, and Visual Modular Installer Composer) to build and test assets in `Sandbox`, then group multi-file suites, version ranges, DLC requirements, and conflict rules inside **Metadata Records**.
2. **Author Config Templates in Workbench:** Open any `.cfg`/`.ini`/`.json`/`.toml`/`.yaml` file in **Live-Wire Workbench (Author Mode)** to publish safe visual **Config Templates** (`workbench_template`) separate from **Creation Kits** (`creation_kit`).

### Step 2: Validate Stability in Groundhog Sandbox
1. **Run Airgapped Ignition Proof:** Launch your staged mod inside **Groundhog Sandbox**. Sanctuary strips unrelated loadout symlinks (**100% Nuke Injection**), mounts a disposable **Homestead Save Airgap**, and monitors engine stability and exception logs via **Crash Autopsy**.
2. **Local Cert Storage & Opt-In Cloud Publishing:** Starting in `v0.6.0-Dev.15`, passing 4-stage Lab certificates (`_lab_cert_proof`) remain strictly **local on your device by default** for zero-identity privacy, and are submitted to the cloud only when you explicitly choose to publish to the **Scout** or **Verified Mason Queue**.

### Step 3: Distribute Updates via $0 Static Edge Direct Push
1. **Attest FIDO2 Ed25519 Lineage & Multi-Host Push (`.sanctuary.manifest.json` or `.sanctuary.catalog.json`):** Enroll a FIDO2-attested Ed25519 rig signing key inside the **5-Stage Guided Release Studio** and push deterministic signed `.zip` archives + `.sanctuary.catalog.json` feeds in 1 click from Sanctuary's Rust backend to **Cloudflare R2 / AWS S3 / Backblaze B2**, **GitHub / Codeberg / Gitea Releases**, **GitLab Generic Packages**, **GitHub Gist**, **Neocities**, **Personal WebDAV**, or a **Local Synced Folder** (while keeping tokens 100% local on your PC).
2. **Automatic Lineage Rollover & 0% Tax:** Whenever you export v1.1+, Sanctuary automatically rolls old v1.0 SHA-256 hashes into `previous_hashes` and bundles `.sanctuary.override.json` into your `.zip`—so whether players download your archive from Patreon, itch.io, Nexus, CurseForge, or your own site, **Edge Pulse** notifies them of updates, replaces outdated files in place, and routes **100% of supporter donations (0% Sanctuary cut)** directly to you.

<!-- SANCTUARY_DIRECTIVE_BUILDER_JSON:
{
  "slug": "zero_reinstall_migration",
  "title": "Zero-Reinstall Player & Creator Migration Guide",
  "summary": "Switching mod managers has historically meant wiping your game folder, losing months of curated load-order rules, and re-downloading hundreds of gigabytes of archives—exemplified by Nexus Mods retiring the *Nexus Mods App* in January 2026 with zero automated migration path.",
  "_schemaVersion": 89,
  "tabs": [
    {
      "id": "tab_overview",
      "icon": "info",
      "label": "Overview",
      "value": "Overview",
      "cards": [
        {
          "id": "zero_reinstall_migration_intro_main",
          "icon": "info",
          "overline": "Section 01",
          "badge": "01/01",
          "title": "Overview",
          "footerMeta": "1 Item",
          "desc": "Switching mod managers has historically meant wiping your game folder, losing months of curated load-order rules, and re-downloading hundreds of gigabytes of archives—exemplified by Nexus Mods retiring the Nexus Mods App in January 2026 with zero automated migration path.",
          "subCards": []
        }
      ]
    },
    {
      "id": "tab_1",
      "icon": "article",
      "label": "Section 01",
      "value": "Quick Migration Path Reference Matrix",
      "cards": [
        {
          "id": "zero_reinstall_migration_t1_main",
          "icon": "article",
          "overline": "Quick Migration Path Reference Matrix",
          "badge": "01/01",
          "title": "Quick Migration Path Reference Matrix",
          "footerMeta": "Overview",
          "desc": "",
          "subCards": []
        }
      ]
    },
    {
      "id": "tab_2",
      "icon": "article",
      "label": "Section 02",
      "value": "Part A: Player (\"Citizen\") Zero-Reinstall Migration Workflow",
      "cards": [
        {
          "id": "zero_reinstall_migration_t2_c_1",
          "icon": "article",
          "overline": "Part A: Player (\"Citizen\") Zero-Reinstall Migration Workflow",
          "badge": "01/04",
          "title": "Step 1: Initialize Cartographer & Clear Cloud-Sync Traps",
          "footerMeta": "Part A: Player (\"Citizen\") Zero-Reinstall Migration Workflow",
          "desc": "1. Install & Map Coordinates: Launch SanctuaryOS.exe (Windows), the universal .dmg (macOS, with automatic com.apple.quarantine handling), or the portable .AppImage / .deb (Linux & SteamOS). Use Cloud Auto-Detect in The Cartographer to map your Game Bin Folder (verified offline via Rust pelite PE headers or macOS Info.plist), Active Mods Folder, and isolated Vault Folder (across any SSD/NVMe drive with Windows Developer Mode or POSIX symlinks).\n2. Verify Cloud-Sync Safety: Let Cloud-Sync Folder Sentinel inspect your Documents and user-data directories against OneDrive, iCloud Drive, Dropbox, Google Drive, and 5+ other sync clients so cloud \"Files On-Demand\" dehydration never breaks symlinks or locks save files.",
          "subCards": []
        },
        {
          "id": "zero_reinstall_migration_t2_c_2",
          "icon": "article",
          "overline": "Part A: Player (\"Citizen\") Zero-Reinstall Migration Workflow",
          "badge": "02/04",
          "title": "Step 2: Import Existing Manager Setups With Zero-Copy Exodus (Zero Duplication)",
          "footerMeta": "Part A: Player (\"Citizen\") Zero-Reinstall Migration Workflow",
          "desc": "1. 1-Click External Manager Import (Blueprints -> Migrate External Manager) or Legacy Dirty Folder Untangler: Point Zero-Copy Exodus at your existing MO2, Vortex (vortex.deployment.json), BG3MM (modsettings.lsx), or r2modman / Gale (mods.yml) directories. If your game root or Mods/ directory already contains loose unmanaged mods dropped directly into vanilla folders, run the 1-Click Legacy Dirty Folder Untangler inside Cartographer / Setup to safely evacuate foreign mod files into your airgapped Vault while preserving your SHA-256 Clean Vanilla Baseline untouched.\n2. Zero-Byte Vaulting & Suite Grouping: Sanctuary computes SHA-256 fingerprints, runs Bytecode Hound heuristic scans, links files into <Vault>/Mods/ and <Vault>/Backups/Mods/ via OS hardlinks (fs::hard_link, consuming 0 extra bytes on same-volume imports), safely disarms legacy deployment links, coalesces multi-file suites into single Parent Cards, and converts your old profiles into Blueprints.\n3. 100% Offline Local Sandbox Prototyping (Optional): Want to test Sanctuary OS on any of the 27 Master Schema engine presets (or a custom Master Schema JSON) without touching your live game directory or connecting a cloud Spoke? Open Active Workspaces -> Offline Sandbox -> Create Offline Sandbox Workspace with Auto-Mock Folders enabled to spin up an isolated local sandbox_<slug> workspace complete with mock game/mods/user-data folders, a SHA-256 vanilla baseline, and ready-to-drop sample test files.",
          "subCards": []
        },
        {
          "id": "zero_reinstall_migration_t2_c_3",
          "icon": "article",
          "overline": "Part A: Player (\"Citizen\") Zero-Reinstall Migration Workflow",
          "badge": "03/04",
          "title": "Step 3: Translate Third-Party Packs (Rosetta Protocol & Quartermaster)",
          "footerMeta": "Part A: Player (\"Citizen\") Zero-Reinstall Migration Workflow",
          "desc": "1. Instant Local DNA Binding (Rosetta Protocol): Drop any Nexus collection.json, .wabbajack, CurseForge manifest.json, or Modrinth .mrpack archive onto Sanctuary OS or import in Blueprints. The Rosetta Protocol compiles external manifests into native Sanctuary Blueprints, binds owned Vault SHA-256 hashes immediately, and walks multi-option archives interactively with The Quartermaster (fomod/ModuleConfig.xml / BAIN wizard).\n2. Browser Autoloader Stepper (1 of N): Missing files queue into the Integrated Side Browser, opening each creator's official page in sequence with target version chips, intercepting the .zip/.7z/.rar download in memory for Bytecode Hound scanning, hashing it into your Vault, and auto-advancing to 2 of N—with zero speed caps or Premium API fees.",
          "subCards": []
        },
        {
          "id": "zero_reinstall_migration_t2_c_4",
          "icon": "article",
          "overline": "Part A: Player (\"Citizen\") Zero-Reinstall Migration Workflow",
          "badge": "04/04",
          "title": "Step 4: Seal Your Baseline, Protect Saves & Sync Across Rigs",
          "footerMeta": "Part A: Player (\"Citizen\") Zero-Reinstall Migration Workflow",
          "desc": "1. Save Doctor & Time Capsule Pointer Baselines: Open Time Capsule to index a ~9-second zero-copy OS hardlink pointer baseline of your Engine Core (and seal your World State saves), while Save Doctor automatically pairs Vault/.sanctuary_save_doctor/<ws>.sanctuary-save-manifest.json with your active save state and warns before launch if switching Blueprints removes required mods. When a new game patch arrives, let your launcher update normally, index the new version's pointers so you never have to redownload it, and Swap Pointers between builds anytime.\n2. Beam to Steam Deck or Secondary PC (Opt-In Cloud Sync): Export an offline Blueprint .json (preserving custom modMeta titles and URLs), share a 6-character SNCXXX uplink code, or opt in to stage an AES-256-GCM encrypted queue (Pocket Radar / Beam to Rig sync defaults strictly OFF until enabled by you) to your Steam Deck or Mobile PWA.",
          "subCards": []
        }
      ]
    },
    {
      "id": "tab_3",
      "icon": "article",
      "label": "Section 03",
      "value": "Part B: Mod Creator (\"Mason\") Zero-Lock-In Publishing Workflow",
      "cards": [
        {
          "id": "zero_reinstall_migration_t3_c_1",
          "icon": "article",
          "overline": "Part B: Mod Creator (\"Mason\") Zero-Lock-In Publishing Workflow",
          "badge": "01/03",
          "title": "Step 1: Stage Multi-File Suites & Visual Config UIs",
          "footerMeta": "Part B: Mod Creator (\"Mason\") Zero-Lock-In Publishing Workflow",
          "desc": "1. Build in Mod Creation Studio & Configure Metadata Records: Use Mod Creation Studio (Guided Visual Builder, Two-Tier Community Creation Kits, NameMap Virtual Archive Cloner with live DDS/KTX2 previews, Spreadsheet Tuning IDE, WebGL2 .glb 3D Viewport, and Visual Modular Installer Composer) to build and test assets in Sandbox, then group multi-file suites, version ranges, DLC requirements, and conflict rules inside Metadata Records.\n2. Author Config Templates in Workbench: Open any .cfg/.ini/.json/.toml/.yaml file in Live-Wire Workbench (Author Mode) to publish safe visual Config Templates (workbench_template) separate from Creation Kits (creation_kit).",
          "subCards": []
        },
        {
          "id": "zero_reinstall_migration_t3_c_2",
          "icon": "article",
          "overline": "Part B: Mod Creator (\"Mason\") Zero-Lock-In Publishing Workflow",
          "badge": "02/03",
          "title": "Step 2: Validate Stability in Groundhog Sandbox",
          "footerMeta": "Part B: Mod Creator (\"Mason\") Zero-Lock-In Publishing Workflow",
          "desc": "1. Run Airgapped Ignition Proof: Launch your staged mod inside Groundhog Sandbox. Sanctuary strips unrelated loadout symlinks (100% Nuke Injection), mounts a disposable Homestead Save Airgap, and monitors engine stability and exception logs via Crash Autopsy.\n2. Local Cert Storage & Opt-In Cloud Publishing: Starting in v0.6.0-Dev.15, passing 4-stage Lab certificates (_lab_cert_proof) remain strictly local on your device by default for zero-identity privacy, and are submitted to the cloud only when you explicitly choose to publish to the Scout or Verified Mason Queue.",
          "subCards": []
        },
        {
          "id": "zero_reinstall_migration_t3_c_3",
          "icon": "article",
          "overline": "Part B: Mod Creator (\"Mason\") Zero-Lock-In Publishing Workflow",
          "badge": "03/03",
          "title": "Step 3: Distribute Updates via $0 Static Edge Direct Push",
          "footerMeta": "Part B: Mod Creator (\"Mason\") Zero-Lock-In Publishing Workflow",
          "desc": "1. Attest FIDO2 Ed25519 Lineage & Multi-Host Push (.sanctuary.manifest.json or .sanctuary.catalog.json): Enroll a FIDO2-attested Ed25519 rig signing key inside the 5-Stage Guided Release Studio and push deterministic signed .zip archives + .sanctuary.catalog.json feeds in 1 click from Sanctuary's Rust backend to Cloudflare R2 / AWS S3 / Backblaze B2, GitHub / Codeberg / Gitea Releases, GitLab Generic Packages, GitHub Gist, Neocities, Personal WebDAV, or a Local Synced Folder (while keeping tokens 100% local on your PC).\n2. Automatic Lineage Rollover & 0% Tax: Whenever you export v1.1+, Sanctuary automatically rolls old v1.0 SHA-256 hashes into previous_hashes and bundles .sanctuary.override.json into your .zip—so whether players download your archive from Patreon, itch.io, Nexus, CurseForge, or your own site, Edge Pulse notifies them of updates, replaces outdated files in place, and routes 100% of supporter donations (0% Sanctuary cut) directly to you.",
          "subCards": []
        }
      ]
    }
  ],
  "_bodySig": 3286048228,
  "isActive": true
}
-->
