# Sanctuary OS — Safe Local Sandbox Testing Guide

There are **two built-in ways** to test game architectures, symlinks, multi-root install routes, structured XML/JSON/INI merges, Conflict Radar, and Anti-Cheat disarm **with zero risk to your real games or cloud Spokes**.

---

## Option A — 1-Click In-App Offline Sandbox (Fastest, No VM Needed)

Use this right inside your normal Sanctuary OS desktop window whenever you want to test any of the **27 engine presets** (such as **Grand Theft Auto V** or **The Sims 4**) or a **custom Master Schema JSON** without connecting to a cloud Spoke or touching your real game folders.

### Step-by-Step (Takes ~10 Seconds)
1. In Sanctuary OS, click the **Workspace Pill** in the top title bar (or **Active Workspaces** on the Landing Hub).
2. Switch to the **Offline Sandbox** tab and click **Create Sandbox**.
3. Pick any engine preset (for example, **Grand Theft Auto V** or **The Sims 4**).
4. Leave **Auto-Mock Folders** turned **ON** (the default) and click **Create & Mount Offline Sandbox**:
   - Sanctuary OS automatically builds an isolated mock game rig (`MockGame`, `MockMods`, `MockUserData`, and `Sample_Test_Files`) in a separate `Sanctuary_Mock_Rigs` folder alongside your Master Vault, captures a SHA-256 Clean Vanilla Baseline, and isolates the sandbox's Vault under `<MasterVault>\sandbox_<game>` so your real Vault is **never** touched.
   - File Explorer opens automatically to **`Sample_Test_Files\`** (you can also re-open it anytime by clicking **Test Files** on the sandbox card inside **Active Workspaces → Offline Sandbox**).
5. **Drag the sample files** from `Sample_Test_Files\` directly onto the Sanctuary OS window, equip them in **Blueprints**, and open **System Telemetry** (top-right health icon) to test **Engine Preflight**, **Anti-Cheat Dirty-Root Interlock**, and **1-Click Disarm to Pure Vanilla**.

> **Want to test against an actual installed game folder on your PC instead of mock folders?**
> Turn **Auto-Mock Folders** **OFF** before clicking **Create & Mount Offline Sandbox**. Cartographer will open so you can browse to your real game folder while still keeping the sandbox's Vault (`sandbox_<game>`) 100% isolated from your live Spokes.

---

## Option B — Disposable Windows Sandbox Virtual Machine (`.wsb`)

Use this when you want **total virtual-machine isolation** on **Windows 10/11 Pro, Enterprise, or Education**. Windows boots a clean, disposable mini-Windows desktop in ~4 seconds, mounts your host Sanctuary OS build **strictly Read-Only** (`<ReadOnly>true</ReadOnly>`), pre-builds full **GTA V** and **The Sims 4** test labs inside the VM, and **closing the VM window vaporizes everything**.

### 1. One-Time Windows Check (Only Needed Once)
Make sure **Windows Sandbox** is turned on in Windows:
1. Press **`Win + R`**, type **`optionalfeatures.exe`**, and press **Enter**.
2. Scroll down, check **Windows Sandbox**, click **OK**, and restart Windows if prompted.

*(Also make sure you have either an installed Sanctuary OS desktop app or a compiled binary in `src-tauri\target\release` or `src-tauri\target\debug`.)*

### 2. Launch the Disposable VM (Pick Whichever You Prefer)
- **From inside Sanctuary OS:** Open **Active Workspaces → Offline Sandbox → Create Sandbox**, scroll to **Disposable Windows Sandbox VM (`.wsb`)**, and click **Launch Disposable Windows Sandbox VM**.
- **From File Explorer (Double-Click):** Double-click **`Launch-Windows-Sandbox-Lab.cmd`** right inside this `sanctuary-os\scripts\sandbox\` folder.
- **From Terminal:**
  ```powershell
  cd sanctuary-os
  npm run sandbox:wsb
  ```

### 3. What Happens Automatically When the VM Window Opens
Within a few seconds of the VM desktop appearing, a PowerShell setup window automatically creates **`Desktop\Sanctuary_Test_Lab\`** inside the VM, captures SHA-256 Clean Vanilla Baselines for both test games, pre-configures both Offline Sandbox Workspaces, and launches Sanctuary OS for you.

### 4. Exact 5-Step Test Walkthrough Inside the VM
Once Sanctuary OS opens inside the Windows Sandbox VM:

1. **Drop the 5 GTA V Test Packages into Sanctuary OS:**
   - Open **`Sanctuary_Test_Lab\Drop_Into_Sanctuary\GTAV_Test_Packages\`** on the VM Desktop and drag all 5 archives onto Sanctuary OS:
     - `01_Interceptor_Cruiser_AddOn.oiv` — Real `.oiv` (`assembly.xml`) package that unrolls `dlcpacks/interceptor/dlc.rpf`, `stream/police.ytd`, and a `dlclist.xml` structured merge patch without touching vanilla `.rpf` archives.
     - `02_HD_Police_Livery_StreamCollision.zip` — Loose `stream/police.ytd` (`RSC7`) containing texture `police_livery_01`, which collides with the texture inside `01_Interceptor_Cruiser_AddOn`'s nested `dlc.rpf`.
     - `03_Handling_ModA_Comet2.zip` & `04_Handling_ModB_PolicePursuit.zip` — Two separate `handling.meta` vehicle mods that merge non-destructively instead of overwriting each other.
     - `05_WeatherTrainer_RootHook_BattlEyeTest.zip` — Root `.asi` hook that triggers the **BattlEye Anti-Cheat Dirty-Root Interlock**.
2. **Test Cross-Depth Sub-Texture Conflict Radar:**
   - Open **Conflict Radar** and run a sweep — confirm Sanctuary OS flags the `police_livery_01` texture collision between the nested `dlc.rpf` and the loose `.ytd`.
3. **Test Non-Destructive Structured XML Merges:**
   - Equip `01`, `03`, and `04` in **Blueprints** — open `Sanctuary_Test_Lab\Games\Grand Theft Auto V\mods\common\data\handling.meta` inside the VM to verify both custom vehicles and the vanilla baseline entry coexist cleanly.
4. **Test BattlEye Dirty-Root Shield & 1-Click Disarm to Pure Vanilla:**
   - Equip `05_WeatherTrainer_RootHook_BattlEyeTest` and click **Quick Launch** (or open **System Telemetry** in the top-right bar).
   - Confirm the **BattlEye Dirty-Root Interlock** warns before online launch, then click **Disarm to Pure Vanilla** to strip every root hook, routed file, and merged config back out.
5. **Verify 100% Byte-for-Byte Zero Vanilla Corruption:**
   - Run **`Verify_Zero_Vanilla_Corruption.ps1`** on the VM Desktop (right-click → **Run with PowerShell**) to verify every file and SHA-256 hash in both **GTA V** and **The Sims 4** matches the pre-Sanctuary clean baseline 100%.
   - Close the Windows Sandbox window — the entire VM disappears instantly.

---

### Optional Advanced PowerShell Flags
- **100% Airgapped VM (No Internet / Virtual NIC Disabled):**
  ```powershell
  powershell -ExecutionPolicy Bypass -File scripts/sandbox/launch-windows-sandbox.ps1 -Offline
  ```
- **Read-Only Shadow of Your Real Installed Game Folder** *(still `<ReadOnly>true</ReadOnly>`, so the VM cannot alter a single byte on your host PC)*:
  ```powershell
  powershell -ExecutionPolicy Bypass -File scripts/sandbox/launch-windows-sandbox.ps1 -RealGtaVDir "D:\SteamLibrary\steamapps\common\Grand Theft Auto V"
  ```
- **Preview / Generate `.wsb` File Only Without Booting VM:**
  ```powershell
  powershell -ExecutionPolicy Bypass -File scripts/sandbox/launch-windows-sandbox.ps1 -GenerateOnly
  ```
