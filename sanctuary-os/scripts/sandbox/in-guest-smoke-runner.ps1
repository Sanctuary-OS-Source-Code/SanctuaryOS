<#
.SYNOPSIS
    In-Guest Automated Smoke-Test Environment Provisioner & Vanilla Integrity Verifier
    (Executed automatically inside Windows Sandbox on boot).
#>
Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$Desktop = [Environment]::GetFolderPath("Desktop")
$DocsRoot = [Environment]::GetFolderPath("MyDocuments")
$LabRoot = Join-Path $Desktop "Sanctuary_Test_Lab"
$GamesRoot = Join-Path $LabRoot "Games"
$MasterVault = Join-Path $LabRoot "Sanctuary_Master_Vault"
$DropPacksRoot = Join-Path $LabRoot "Drop_Into_Sanctuary"
$BaselinesDir = Join-Path $LabRoot ".vanilla_baselines"

New-Item -ItemType Directory -Force -Path $GamesRoot, $MasterVault, $DropPacksRoot, $BaselinesDir | Out-Null

# ==============================================================================
# 1. PROVISION CONTRADICTORY ARCHETYPE #1: GTA V (Shared Root + BattlEye + OIV + Nested RPF7/RSC7 + Structured XML)
# ==============================================================================
$GtaLive = Join-Path $GamesRoot "Grand Theft Auto V"
$GtaMods = Join-Path $GtaLive "mods"
$GtaDocs = Join-Path $DocsRoot "Rockstar Games\GTA V"
$GtaProfileSaveDir = Join-Path $GtaDocs "Profiles\DFE3B7A1"

New-Item -ItemType Directory -Force -Path `
    (Join-Path $GtaLive "BattlEye"), `
    (Join-Path $GtaLive "update\x64\dlcpacks\mpbeach"), `
    (Join-Path $GtaMods "common\data"), `
    $GtaProfileSaveDir | Out-Null

if (Test-Path "C:\HostGame_GTAV\GTA5.exe") {
    # Lightweight skeleton mirror from read-only host mount (never copies multi-GB .rpf archives)
    Copy-Item "C:\HostGame_GTAV\GTA5.exe" (Join-Path $GtaLive "GTA5.exe") -Force
} else {
    [System.IO.File]::WriteAllBytes((Join-Path $GtaLive "GTA5.exe"), [System.Text.Encoding]::ASCII.GetBytes("MZ_SYNTHETIC_GTA5_BINARY_V1_0_3351"))
}
[System.IO.File]::WriteAllBytes((Join-Path $GtaLive "BattlEye\BEService_x64.exe"), [System.Text.Encoding]::ASCII.GetBytes("MZ_BATTLEYE_SERVICE_GUARD"))
[System.IO.File]::WriteAllBytes((Join-Path $GtaLive "GTA5_BE.exe"), [System.Text.Encoding]::ASCII.GetBytes("MZ_BATTLEYE_LAUNCHER"))
[System.IO.File]::WriteAllBytes((Join-Path $GtaLive "update\update.rpf"), [System.Text.Encoding]::ASCII.GetBytes("RPF7_VANILLA_BASE_UPDATE_ARCHIVE_DO_NOT_MUTATE"))
[System.IO.File]::WriteAllBytes((Join-Path $GtaLive "update\x64\dlcpacks\mpbeach\dlc.rpf"), [System.Text.Encoding]::ASCII.GetBytes("RPF7_VANILLA_MPBEACH_DLC"))

$VanillaDlcList = @"
<?xml version="1.0" encoding="UTF-8"?>
<SMandatoryPacksData>
  <Paths>
    <Item>dlcpacks:/mpbeach/</Item>
    <Item>dlcpacks:/mpbusiness/</Item>
  </Paths>
</SMandatoryPacksData>
"@
Set-Content -Path (Join-Path $GtaMods "common\data\dlclist.xml") -Value $VanillaDlcList -Encoding UTF8

$VanillaHandling = @"
<?xml version="1.0" encoding="UTF-8"?>
<CHandlingDataMgr>
  <HandlingData>
    <Item type="CHandlingData">
      <handlingName>ADDER</handlingName>
      <fMass value="1800.000000" />
    </Item>
    <Item type="CHandlingData">
      <handlingName>POLICE</handlingName>
      <fMass value="1750.000000" />
    </Item>
  </HandlingData>
</CHandlingDataMgr>
"@
Set-Content -Path (Join-Path $GtaMods "common\data\handling.meta") -Value $VanillaHandling -Encoding UTF8
[System.IO.File]::WriteAllBytes((Join-Path $GtaProfileSaveDir "SGTA50000"), [System.Text.Encoding]::ASCII.GetBytes("PRECIOUS_STORY_MODE_100PCT_SAVE_SLOT_00"))
[System.IO.File]::WriteAllBytes((Join-Path $GtaProfileSaveDir "SGTA50000.bak"), [System.Text.Encoding]::ASCII.GetBytes("PRECIOUS_STORY_MODE_100PCT_SAVE_SLOT_00_BAK"))

# Build Synthetic RSC7 Texture Dictionary (.ytd) + Open RPF7 Container with Sub-Texture Collision (`cruiser_livery_01`)
function New-SyntheticRsc7Blob([string[]]$TextureNames) {
    $ms = New-Object System.IO.MemoryStream
    $pad = New-Object byte[] 16
    $ms.Write($pad, 0, $pad.Length)
    foreach ($t in $TextureNames) {
        $tb = [System.Text.Encoding]::ASCII.GetBytes($t)
        $ms.Write($tb, 0, $tb.Length)
        $ms.WriteByte(0)
        $ms.Write((New-Object byte[] 8), 0, 8)
    }
    $rawPage = $ms.ToArray()

    $compOut = New-Object System.IO.MemoryStream
    $deflate = New-Object System.IO.Compression.DeflateStream($compOut, [System.IO.Compression.CompressionMode]::Compress, $true)
    $deflate.Write($rawPage, 0, $rawPage.Length)
    $deflate.Close()
    $compBytes = $compOut.ToArray()

    $final = New-Object System.IO.MemoryStream
    $bw = New-Object System.IO.BinaryWriter($final)
    $bw.Write([System.Text.Encoding]::ASCII.GetBytes("RSC7"))
    $bw.Write([uint32]13)
    $bw.Write([uint32]0x50000000)
    $bw.Write([uint32]0)
    $bw.Write($compBytes)
    $bw.Flush()
    return ,$final.ToArray()
}

function New-SyntheticOpenRpf7WithRsc7([string]$EntryLeafName, [byte[]]$Rsc7Bytes) {
    $namesMs = New-Object System.IO.MemoryStream
    $namesMs.WriteByte(0)
    $nb = [System.Text.Encoding]::ASCII.GetBytes($EntryLeafName)
    $namesMs.Write($nb, 0, $nb.Length)
    $namesMs.WriteByte(0)
    $namesBytes = $namesMs.ToArray()

    $rpf = New-Object System.IO.MemoryStream
    $bw = New-Object System.IO.BinaryWriter($rpf)
    $bw.Write([System.Text.Encoding]::ASCII.GetBytes("RPF7"))
    $bw.Write([uint32]2)
    $bw.Write([uint32]$namesBytes.Length)
    $bw.Write([uint32]0x4E45504F) # 'OPEN'
    # Entry 0: Root Dir
    $bw.Write([uint16]0)
    $bw.Write([uint16]0)
    $bw.Write([uint32]0x7FFFFF00)
    $bw.Write([uint32]1)
    $bw.Write([uint32]1)
    # Entry 1: Resource file at block 1 (offset 512), is_resource = 0x80
    $len = [uint32]$Rsc7Bytes.Length
    $bw.Write([uint16]1)
    $bw.Write([byte]($len -band 0xFF))
    $bw.Write([byte](($len -shr 8) -band 0xFF))
    $bw.Write([byte](($len -shr 16) -band 0xFF))
    $bw.Write([byte]1)
    $bw.Write([byte]0)
    $bw.Write([byte]0x80)
    $bw.Write([uint32]0x50000000)
    $bw.Write([uint32]0)
    $bw.Write($namesBytes)
    while ($rpf.Length -lt 512) { $rpf.WriteByte(0) }
    $bw.Write($Rsc7Bytes)
    $bw.Flush()
    return ,$rpf.ToArray()
}

$GtaDrops = Join-Path $DropPacksRoot "GTAV_Test_Packages"
New-Item -ItemType Directory -Force -Path $GtaDrops | Out-Null

# Drop Package 1: Real .OIV Add-On Car Package (`assembly.xml` + `content/dlc.rpf` + `content/police.ytd` + `dlclist.xml` patch)
$OivStaging = Join-Path $env:TEMP "oiv_build_tmp"
if (Test-Path $OivStaging) { Remove-Item -Recurse -Force $OivStaging }
New-Item -ItemType Directory -Force -Path (Join-Path $OivStaging "content") | Out-Null
$OivYtdBytes = New-SyntheticRsc7Blob @("police_livery_01", "wheel_rim_carbon")
$OivRpfBytes = New-SyntheticOpenRpf7WithRsc7 "police.ytd" $OivYtdBytes
[System.IO.File]::WriteAllBytes((Join-Path $OivStaging "content\dlc.rpf"), $OivRpfBytes)
[System.IO.File]::WriteAllBytes((Join-Path $OivStaging "content\police_hi.ytd"), $OivYtdBytes)
$AssemblyXml = @"
<?xml version="1.0" encoding="UTF-8"?>
<package version="2.2" id="{A1B2C3D4-E5F6-4711-9988-776655443322}">
  <metadata>
    <name>Interceptor Cruiser Add-On</name>
    <version><major>2</major><minor>1</minor></version>
    <author><displayName>SanctuarySmokeLab</displayName></author>
  </metadata>
  <content>
    <archive path="update\update.rpf" createIfNotExist="True" type="RPF7">
      <xml path="common\data\dlclist.xml">
        <add xpath="/SMandatoryPacksData/Paths"><Item>dlcpacks:/interceptor/</Item></add>
      </xml>
    </archive>
    <archive path="update\x64\dlcpacks\interceptor\dlc.rpf" createIfNotExist="True" type="RPF7">
      <add source="dlc.rpf">update\x64\dlcpacks\interceptor\dlc.rpf</add>
    </archive>
    <archive path="x64e.rpf" type="RPF7">
      <archive path="levels\gta5\vehicles.rpf" type="RPF7">
        <add source="police_hi.ytd">police.ytd</add>
      </archive>
    </archive>
  </content>
</package>
"@
Set-Content -Path (Join-Path $OivStaging "assembly.xml") -Value $AssemblyXml -Encoding UTF8
$OivOut = Join-Path $GtaDrops "01_Interceptor_Cruiser_AddOn.oiv"
if (Test-Path $OivOut) { Remove-Item -Force $OivOut }
[System.IO.Compression.ZipFile]::CreateFromDirectory($OivStaging, $OivOut)
Remove-Item -Recurse -Force $OivStaging

# Drop Package 2: CollidingLoose LML Stream Texture (`police.ytd` colliding on `police_livery_01` with the OIV's RPF!)
$LooseStreamStaging = Join-Path $env:TEMP "lml_stream_tmp"
if (Test-Path $LooseStreamStaging) { Remove-Item -Recurse -Force $LooseStreamStaging }
New-Item -ItemType Directory -Force -Path (Join-Path $LooseStreamStaging "stream") | Out-Null
[System.IO.File]::WriteAllBytes((Join-Path $LooseStreamStaging "stream\police.ytd"), (New-SyntheticRsc7Blob @("police_livery_01", "lightbar_glass_4k")))
$LooseZip = Join-Path $GtaDrops "02_HD_Police_Livery_StreamCollision.zip"
if (Test-Path $LooseZip) { Remove-Item -Force $LooseZip }
[System.IO.Compression.ZipFile]::CreateFromDirectory($LooseStreamStaging, $LooseZip)
Remove-Item -Recurse -Force $LooseStreamStaging

# Drop Packages 3 & 4: Two separate Vehicle Handling Mods editing `common/data/handling.meta` (Structured XML Keyed Merge test)
foreach ($Spec in @(
    @{ Zip = "03_Handling_ModA_Comet2.zip"; Name = "COMET2"; Mass = "1420.0" },
    @{ Zip = "04_Handling_ModB_PolicePursuit.zip"; Name = "POLICE"; Mass = "2180.0" }
)) {
    $TmpH = Join-Path $env:TEMP "handling_tmp"
    if (Test-Path $TmpH) { Remove-Item -Recurse -Force $TmpH }
    New-Item -ItemType Directory -Force -Path (Join-Path $TmpH "common\data") | Out-Null
    $MetaXml = @"
<?xml version="1.0" encoding="UTF-8"?>
<CHandlingDataMgr>
  <HandlingData>
    <Item type="CHandlingData">
      <handlingName>$($Spec.Name)</handlingName>
      <fMass value="$($Spec.Mass)" />
    </Item>
  </HandlingData>
</CHandlingDataMgr>
"@
    Set-Content -Path (Join-Path $TmpH "common\data\handling.meta") -Value $MetaXml -Encoding UTF8
    $OutH = Join-Path $GtaDrops $Spec.Zip
    if (Test-Path $OutH) { Remove-Item -Force $OutH }
    [System.IO.Compression.ZipFile]::CreateFromDirectory($TmpH, $OutH)
    Remove-Item -Recurse -Force $TmpH
}

# Drop Package 5: Root ASI Script Hook (Triggers BattlEye Anti-Cheat Dirty-Root Interlock & 1-Click Pure Vanilla Disarm)
$AsiTmp = Join-Path $env:TEMP "asi_tmp"
if (Test-Path $AsiTmp) { Remove-Item -Recurse -Force $AsiTmp }
New-Item -ItemType Directory -Force -Path $AsiTmp | Out-Null
[System.IO.File]::WriteAllBytes((Join-Path $AsiTmp "WeatherTrainer.asi"), [System.Text.Encoding]::ASCII.GetBytes("MZ_SYNTHETIC_ASI_PLUGIN"))
$AsiOut = Join-Path $GtaDrops "05_WeatherTrainer_RootHook_BattlEyeTest.zip"
if (Test-Path $AsiOut) { Remove-Item -Force $AsiOut }
[System.IO.Compression.ZipFile]::CreateFromDirectory($AsiTmp, $AsiOut)
Remove-Item -Recurse -Force $AsiTmp

# ==============================================================================
# 2. PROVISION CONTRADICTORY ARCHETYPE #2: THE SIMS 4 (Dedicated UserData Mods + DBPF Binary Chunks + Depth-1 Script + Tray)
# ==============================================================================
$SimsLive = Join-Path $GamesRoot "The Sims 4"
$SimsDocs = Join-Path $DocsRoot "Electronic Arts\The Sims 4"
$SimsMods = Join-Path $SimsDocs "Mods"
$SimsSaves = Join-Path $SimsDocs "saves"
$SimsTray = Join-Path $SimsDocs "Tray"

New-Item -ItemType Directory -Force -Path (Join-Path $SimsLive "Game\Bin"), $SimsMods, $SimsSaves, $SimsTray | Out-Null
if (Test-Path "C:\HostGame_Sims4\Game\Bin\TS4_x64.exe") {
    Copy-Item "C:\HostGame_Sims4\Game\Bin\TS4_x64.exe" (Join-Path $SimsLive "Game\Bin\TS4_x64.exe") -Force
} else {
    [System.IO.File]::WriteAllBytes((Join-Path $SimsLive "Game\Bin\TS4_x64.exe"), [System.Text.Encoding]::ASCII.GetBytes("MZ_SYNTHETIC_TS4_X64_BINARY"))
}
Set-Content -Path (Join-Path $SimsLive "Game\Bin\Default.ini") -Value "[Version]`ngameversion = 1.129.1020" -Encoding UTF8
Set-Content -Path (Join-Path $SimsMods "Resource.cfg") -Value "Priority 500`nPackedFile *.package`nPackedFile */*.package`nPackedFile */*/*.package`nPackedFile */*/*/*.package`nPackedFile */*/*/*/*.package`n" -Encoding UTF8
[System.IO.File]::WriteAllBytes((Join-Path $SimsSaves "Slot_00000002.save"), [System.Text.Encoding]::ASCII.GetBytes("PRECIOUS_LEGACY_FAMILY_GEN10_SAVE"))

$SimsDrops = Join-Path $DropPacksRoot "Sims4_Test_Packages"
New-Item -ItemType Directory -Force -Path $SimsDrops | Out-Null
# Synthetic DBPF v2.1 header packages sharing an identical TGI resource key to test Binary Chunk Index Conflict Radar
function New-SyntheticDbpfPackage([uint64]$InstanceId) {
    $buf = New-Object byte[] 128
    [System.Text.Encoding]::ASCII.GetBytes("DBPF").CopyTo($buf, 0)
    [BitConverter]::GetBytes([uint32]2).CopyTo($buf, 4)
    [BitConverter]::GetBytes([uint32]1).CopyTo($buf, 8)
    [BitConverter]::GetBytes([uint32]1).CopyTo($buf, 36)  # index entry count = 1
    [BitConverter]::GetBytes([uint32]36).CopyTo($buf, 44) # index byte size
    [BitConverter]::GetBytes([uint32]64).CopyTo($buf, 64) # index offset = 64
    # index_flags = 0 at offset 64, followed by 32-byte entry at offset 68 (Type, Group, InstanceHi, InstanceLo...)
    [BitConverter]::GetBytes([uint32]0x0333406C).CopyTo($buf, 68)
    [BitConverter]::GetBytes([uint32]0x00000000).CopyTo($buf, 72)
    [BitConverter]::GetBytes([uint32](($InstanceId -shr 32) -band 0xFFFFFFFF)).CopyTo($buf, 76)
    [BitConverter]::GetBytes([uint32]($InstanceId -band 0xFFFFFFFF)).CopyTo($buf, 80)
    [BitConverter]::GetBytes([uint32]100).CopyTo($buf, 84)
    [BitConverter]::GetBytes([uint32]28).CopyTo($buf, 88)
    return ,$buf
}
[System.IO.File]::WriteAllBytes((Join-Path $SimsDrops "01_TuningOverhaul_A.package"), (New-SyntheticDbpfPackage 0xCAFEBABE11223344))
[System.IO.File]::WriteAllBytes((Join-Path $SimsDrops "02_TuningOverhaul_B_ConflictsWithA.package"), (New-SyntheticDbpfPackage 0xCAFEBABE11223344))

# ==============================================================================
# 3. SNAPSHOT CRYPTOGRAPHIC SHA-256 VANILLA BASELINES & DROP 1-CLICK DESKTOP VERIFIER
# ==============================================================================
function Get-TreeSha256Map([string]$RootPath) {
    $Map = [ordered]@{}
    if (-not (Test-Path $RootPath)) { return $Map }
    $Files = Get-ChildItem -Path $RootPath -Recurse -File -Force | Sort-Object FullName
    foreach ($F in $Files) {
        $Rel = $F.FullName.Substring($RootPath.Length).TrimStart('\', '/')
        $Hash = (Get-FileHash -Path $F.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
        $Map[$Rel] = $Hash
    }
    return $Map
}

$BaselineSnapshot = [ordered]@{
    captured_at_utc = (Get-Date).ToUniversalTime().ToString("o")
    gtav_live       = Get-TreeSha256Map $GtaLive
    gtav_docs       = Get-TreeSha256Map $GtaDocs
    sims4_live      = Get-TreeSha256Map $SimsLive
    sims4_docs      = Get-TreeSha256Map $SimsDocs
}
$BaselineJsonPath = Join-Path $BaselinesDir "pre_sanctuary_sha256_baseline.json"
($BaselineSnapshot | ConvertTo-Json -Depth 6) | Set-Content -Path $BaselineJsonPath -Encoding UTF8

# Pre-seed `%APPDATA%\sanctuary-os\sanctuary_config.json` with both Offline Sandbox Workspaces mapped!
$SanctuaryAppData = Join-Path $env:APPDATA "sanctuary-os"
New-Item -ItemType Directory -Force -Path $SanctuaryAppData, (Join-Path $MasterVault "sandbox_gtav\Mods"), (Join-Path $MasterVault "sandbox_sims4\Mods") | Out-Null

$PreseededConfig = [ordered]@{
    live_path            = $GtaLive
    mods_path            = $GtaMods
    vault_path           = $MasterVault
    docs_path            = $GtaDocs
    active_workspace_id  = "sandbox_gtav"
    engine_agency_level  = 2
    workspaces           = @(
        [ordered]@{
            id                = "sandbox_gtav"
            name              = "Grand Theft Auto V (Sandbox)"
            schema_id         = "gtav"
            live_path         = $GtaLive
            mods_path         = $GtaMods
            vault_path        = (Join-Path $MasterVault "sandbox_gtav")
            master_vault_path = $MasterVault
            docs_path         = $GtaDocs
            is_local_sandbox  = $true
        },
        [ordered]@{
            id                = "sandbox_sims4"
            name              = "The Sims 4 (Sandbox)"
            schema_id         = "sims4"
            live_path         = $SimsLive
            mods_path         = $SimsMods
            vault_path        = (Join-Path $MasterVault "sandbox_sims4")
            master_vault_path = $MasterVault
            docs_path         = $SimsDocs
            is_local_sandbox  = $true
        }
    )
}
($PreseededConfig | ConvertTo-Json -Depth 6) | Set-Content -Path (Join-Path $SanctuaryAppData "sanctuary_config.json") -Encoding UTF8

# Create 1-Click Desktop Verifier Script (`Verify_Zero_Vanilla_Corruption.ps1`)
$VerifierPath = Join-Path $Desktop "Verify_Zero_Vanilla_Corruption.ps1"
$VerifierScript = @"
`$ErrorActionPreference = 'Stop'
`$Baseline = Get-Content '$BaselineJsonPath' -Raw | ConvertFrom-Json
function Compare-Tree([string]`$Label, [string]`$Root, `$ExpectedObj) {
    `$Expected = @{}
    foreach (`$P in `$ExpectedObj.PSObject.Properties) { `$Expected[`$P.Name] = `$P.Value }
    `$Actual = @{}
    if (Test-Path `$Root) {
        foreach (`$F in (Get-ChildItem -Path `$Root -Recurse -File -Force)) {
            `$Rel = `$F.FullName.Substring(`$Root.Length).TrimStart('\', '/')
            `$Actual[`$Rel] = (Get-FileHash -Path `$F.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
        }
    }
    `$Drifts = @()
    foreach (`$K in `$Expected.Keys) {
        if (-not `$Actual.ContainsKey(`$K)) { `$Drifts += "MISSING VANILLA FILE: `$K" }
        elseif (`$Actual[`$K] -ne `$Expected[`$K]) { `$Drifts += "MODIFIED VANILLA HASH: `$K" }
    }
    foreach (`$K in `$Actual.Keys) {
        if (-not `$Expected.ContainsKey(`$K)) { `$Drifts += "LEFTOVER DEPLOYED FILE/LINK: `$K" }
    }
    if (`$Drifts.Count -eq 0) {
        Write-Host "[PASS] `$Label — 100.0% Byte-for-Byte SHA-256 Match (`$(`$Expected.Count) files verified)" -ForegroundColor Green
        return `$true
    } else {
        Write-Host "[DRIFT] `$Label — `$(`$Drifts.Count) difference(s) detected (run 'Disarm to Pure Vanilla' in Sanctuary OS first if mods are still equipped!):" -ForegroundColor Yellow
        `$Drifts | ForEach-Object { Write-Host "   - `$_" -ForegroundColor Yellow }
        return `$false
    }
}
Write-Host ""
Write-Host "=== SANCTUARY OS VANILLA & SAVE INTEGRITY AUDIT ===" -ForegroundColor Cyan
`$ok1 = Compare-Tree "GTA V Game Root" '$GtaLive' `$Baseline.gtav_live
`$ok2 = Compare-Tree "GTA V User Saves" '$GtaDocs' `$Baseline.gtav_docs
`$ok3 = Compare-Tree "Sims 4 Game Root" '$SimsLive' `$Baseline.sims4_live
`$ok4 = Compare-Tree "Sims 4 User Saves & Mods" '$SimsDocs' `$Baseline.sims4_docs
Write-Host ""
if (`$ok1 -and `$ok2 -and `$ok3 -and `$ok4) {
    Write-Host "VERDICT: 100% PURE VANILLA & SAVE INTEGRITY VERIFIED!" -ForegroundColor Green
}
Read-Host "Press Enter to close"
"@
Set-Content -Path $VerifierPath -Value $VerifierScript -Encoding UTF8

# ==============================================================================
# 4. INSTALL OR LAUNCH SANCTUARY OS INSIDE WINDOWS SANDBOX
# ==============================================================================
Write-Host "=================================================================" -ForegroundColor Cyan
Write-Host " SANCTUARY OS DISPOSABLE WINDOWS SANDBOX LAB READY" -ForegroundColor Green
Write-Host "=================================================================" -ForegroundColor Cyan
Write-Host " Lab Folder     : $LabRoot"
Write-Host " Test Packages  : $DropPacksRoot (GTA V .oiv / .ytd / handling.meta / .asi + Sims 4 DBPF)"
Write-Host " Integrity Audit: Desktop\Verify_Zero_Vanilla_Corruption.ps1"
Write-Host ""

if (Test-Path "C:\SanctuaryBuild") {
    $SetupInstaller = Get-ChildItem "C:\SanctuaryBuild" -Filter "*setup*.exe" -File -ErrorAction SilentlyContinue | Select-Object -First 1
    $DirectBinary = Get-ChildItem "C:\SanctuaryBuild" -Filter "*.exe" -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -notmatch "setup|uninstall" } | Select-Object -First 1
    if ($DirectBinary) {
        $LocalAppDir = Join-Path $LabRoot "App"
        New-Item -ItemType Directory -Force -Path $LocalAppDir | Out-Null
        Copy-Item "C:\SanctuaryBuild\*" $LocalAppDir -Recurse -Force -ErrorAction SilentlyContinue
        $Runnable = Join-Path $LocalAppDir $DirectBinary.Name
        if (Test-Path $Runnable) {
            Write-Host "Launching Sanctuary OS ($($DirectBinary.Name))..." -ForegroundColor Green
            Start-Process -FilePath $Runnable
        }
    } elseif ($SetupInstaller) {
        Write-Host "Running Sanctuary OS NSIS Installer silently (/S)..." -ForegroundColor Green
        Start-Process -FilePath $SetupInstaller.FullName -ArgumentList "/S" -Wait
        $InstalledExe = Get-ChildItem "$env:LOCALAPPDATA\Programs" -Recurse -Filter "*Sanctuary*.exe" -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($InstalledExe) {
            Start-Process -FilePath $InstalledExe.FullName
        }
    }
} else {
    Start-Process "explorer.exe" -ArgumentList "`"$LabRoot`""
}
