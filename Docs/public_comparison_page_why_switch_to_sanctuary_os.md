# Why Switch to Sanctuary OS?

## Your System. Your Sovereignty. Modding Without Gatekeepers.

For over a decade, PC modding has forced players and creators into an unfair compromise: tolerate **throttled ~3 MB/s corporate download portals**, **bloated ad-supported background launchers**, **anti-cheat-flagging Windows DLL hooks**, or **half a dozen disconnected single-game tools** just to keep a load order alive after a Tuesday game patch.

**Sanctuary OS** replaces that entire patchwork with a unified, local-first **Rust + 60 FPS WebGL2 Liquid Glass** modding operating system built natively for **Windows, macOS, Linux, SteamOS (Steam Deck), Web, and Mobile PWA**—100% offline-capable, zero-PII, and free of platform taxes or download speed caps.

---

## Feature-by-Feature Player Comparison

| Capability | Legacy Portals & Managers (Vortex, CurseForge, MO2, S4MM) | Sanctuary OS |
| :--- | :--- | :--- |
| **Disk & Drive Flexibility** | Vortex hardlinks fail across drives (`C:` to `D:`); S4MM & CurseForge overwrite live `Mods` folders directly | **Symlink Airgap 2.5:** Projects zero-byte OS symlinks across any SSD/NVMe partition while keeping game folders 100% clean |
| **Anti-Cheat & OS Compatibility** | MO2 injects `usvfs_x64.dll` into RAM (triggering EAC/BattlEye bans & Wine breaks); Nexus canceled its Linux app in Jan 2026 | **Zero Memory Hooks & Tri-Platform Parity:** 100% anti-cheat safe across Windows (`.exe`), macOS (`.dmg`), and Linux / SteamOS (`.AppImage` + Proton) |
| **Multi-Game Support** | Separate managers per game (MO2 for *Skyrim*, S4MM for *Sims 4*, BG3MM for *BG3*, Modrinth for *Minecraft*) | **Universal Schema Forge & `DLC Manager`:** 27 built-in engine presets + custom schemas + schema-driven `DLC Manager` (`launch_args_dlc_mask_template`) + relational `public.taxonomy` manage your entire library in one app |
| **Modpack & Collection Installs** | Nexus throttles free users & caps Collection auto-downloads; Wabbajack practically requires paid Nexus Premium | **Zero-Paywall Blueprints (Rosetta & Quartermaster):** Translates `.wabbajack`, `collection.json`, CurseForge & `.mrpack` packs, walks FOMOD/BAIN wizards, runs **Verified-Mason Direct CDN** (`mirrors[]`), and guides unlinked pages via the **Two-Stage Download Intercept Queue (`1 of N`)** |
| **Conflict Resolution** | Cryptic cyclic rule lockups in Vortex; manual 50/50 folder halving in S4MM and CurseForge | **Deterministic Conflict Radar & DAG Solver:** Eliminates false-positive binary guessing (Authoritative Slots/Manifests, Physical/VFS Overwrites & SHA-256/Version Duplicates; pairs with Groundhog Sandbox for internal record testing), frame-0 state hydration, Card-Select + Confirm resolver, per-file VFS masking (`.sanctuary_hidden.json`), and `Lock Manual Order` DAG compilation |
| **Patch-Day & Save Survival** | Forced updates silently break script mods and corrupt saves overnight | **100% Offline RIP + Save Doctor + Strict CoW Pointer Backups:** Reads exact local builds & pending storefront updates offline, warns on removed mods before launch, lets launchers update normally, indexes patch delta pointers in ~9s with strict CoW inode isolation, and swaps version pointers instantly |
| **Testing Unverified Mods** | Testing on live profiles bakes broken scripts into saves permanently | **Groundhog Sandbox & Creator Airlock:** 100% Nuke symlink isolation + disposable Save Airgap + multi-root Crash Autopsy suspect scoring + automatic post-exit save restoration on external tools |
| **Editing & Creating Mods** | Hunting through 400-line `.ini`/`.json` files in Notepad or juggling 5 external modding tools | **Lossless Workbench & Sovereign Creator Studio:** Visual Config Templates + Two-Tier **Community Creation Kits**, `NameMap` Asset Cloner (`DDS`/`KTX2` previews), Tuning Spreadsheet IDE, and WebGL2 `.glb` 3D Viewport |
| **Malware Defense** | Cloud scans miss Discord ZIPs, Patreon downloads, and obfuscated `.ts4script` / `.dll` trojans | **Bytecode Hound v4:** Local pre-ingest Rust scanner inspecting `.zip`/`.7z`/`.rar` containers, full-file overlapped chunks, `.NET` `#US` heaps, recursive Base64/Zlib/Gzip streams, `.pyc` bytecode, and RTLO spoofs before Vault entry |

---

## Seven Reasons Players & Creators Are Moving to Sanctuary OS

### 1. True Cross-Drive Symlink Airgap & Suite Cohesion
Never touch your live game folder again. Every archive you drop into Sanctuary OS is hashed with SHA-256, scanned, and stored inside your isolated **Vault** alongside a zero-byte hardlink version archive (`Backups/Mods/`). Multi-file mod suites coalesce automatically into a single **Parent Suite Card** so core frameworks and `.ts4script` / `.dll` twins never get separated or buried past engine subfolder limits.

### 2. One Operating Layer for Every Game Engine
Stop relearning a new UI every time you switch games. Sanctuary's declarative **Master Schema Engine** adapts automatically to dynamic multi-tier override folders (`Resource.cfg`), ordered load manifests (`plugins.txt`, `loadorder.txt`, `modsettings.lsx`), numeric prefixes (`001_`), virtual archive containers, and custom secondary binary routes (`.dll`, `.asi`, `.lua`).

### 3. Safe Mod Testing & Instant Pointer-Swapped Time Capsules
Want to test a brand-new overhaul or pit two conflicting mods 1v1? **Groundhog Sandbox** temporarily strips your main loadout symlinks, swaps in a disposable **Homestead Save Airgap**, monitors live exception logs via **Crash Autopsy**, and restores your real saves untouched the moment you close the game. Meanwhile, **Backups** indexes game patches already on your PC in ~9 seconds via delta math and **zero-copy OS hardlink pointers**—so you can let your launcher update normally, index the new version to avoid redownloading, and swap pointers between builds anytime.

### 4. Visual Config Editing Without Syntax Crashes
Forget broken commas in JSON files. **Live-Wire Workbench** pairs community-crafted visual UI templates (sliders, toggles, min/max steppers) with a real-time Monaco Raw Code Diff editor—and automatically syncs changes made inside the game's own settings menu right back into your Vault via the **Dynamic Config Watcher**.

### 5. First-Class Steam Deck, Linux, macOS & Mobile Companion Support
Sanctuary OS runs natively everywhere you play—complete with **Deck Overdrive** gamepad navigation on SteamOS, automatic Proton `compatdata` prefix mapping, macOS `com.apple.quarantine` stripping, and encrypted **Beam to Rig** staging so you can queue Blueprints from your phone's PWA and deploy them in one click at your PC.

### 6. Zero Bandwidth Taxes & 100% Creator Traffic
Because Sanctuary OS hosts **zero binary mod files**, we never throttle your download speeds, lock features behind monthly subscriptions, or inject adware overlays. Clicking download inside the **Integrated Side Browser** visits the creator's official page directly—preserving 100% of creator attribution, ad/supporter visibility, and 0%-cut Patreon/Ko-fi donations.

### 7. Offline-First & Zero-PII Privacy by Design
Sanctuary OS works 100% offline out of the box with no mandatory account. If you choose to connect to community Spokes, your identity is shielded by **600k-iteration PBKDF2 Blinded Email Aliases**, **Pairwise Per-Spoke Blinded `UUIDv8` identities** & pseudonymous `Citizen_<8hex>` handles, **FIDO2 Hardware/Biometric Passkeys**, **burn-on-redeem Blind Donation Vouchers (`bdv1_*`)**, and **AES-256-GCM Zero-PII** queue encryption—while your local Vault remains completely immune to external cloud censorship.