<#
.SYNOPSIS
    1-Command Disposable Windows Sandbox (.wsb) Smoke-Test Launcher for Sanctuary OS.
.DESCRIPTION
    Generates an isolated Windows 10/11 Pro Sandbox configuration (.wsb) with all host folders
    mapped strictly READ-ONLY (<ReadOnly>true</ReadOnly>), boots a clean disposable VM in ~4 seconds,
    synthesizes (or read-only shadows) contrasting game test rigs (GTA V RPF/OIV/BattlEye/LML +
    The Sims 4 DBPF/Script/Tray/Saves), seeds ready-to-drop test packages (including real .oiv,
    nested RPF7 + RSC7 sub-textures, colliding structured XML merges, and DBPF binary chunks),
    records SHA-256 vanilla baselines, and launches Sanctuary OS inside the VM.
    Closing the Windows Sandbox window vaporizes the entire VM with zero risk to the host PC.
#>
[CmdletBinding()]
param(
    [string]$BinaryOrInstallerPath = "",
    [string]$RealGtaVDir = "",
    [string]$RealSims4Dir = "",
    [int]$MemoryMB = 8192,
    [switch]$Offline,
    [switch]$GenerateOnly
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$HarnessDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$AppRoot = Resolve-Path (Join-Path $HarnessDir "..\..")
$FixturesDir = Join-Path $AppRoot "src-tauri\tests\fixtures"

# Auto-locate built Sanctuary OS binary or NSIS/MSI installer if not explicitly supplied
$ResolvedBuildDir = ""
if ($BinaryOrInstallerPath -and (Test-Path $BinaryOrInstallerPath)) {
    $Item = Get-Item $BinaryOrInstallerPath
    $ResolvedBuildDir = if ($Item.PSIsContainer) { $Item.FullName } else { $Item.Directory.FullName }
} else {
    $Candidates = @(
        (Join-Path $AppRoot "src-tauri\target\release\bundle\nsis"),
        (Join-Path $AppRoot "src-tauri\target\release"),
        (Join-Path $AppRoot "src-tauri\target\debug"),
        (Join-Path $env:LOCALAPPDATA "Programs\Sanctuary OS"),
        (Join-Path $env:LOCALAPPDATA "Programs\sanctuary-os"),
        (Join-Path $env:LOCALAPPDATA "Sanctuary OS")
    )
    foreach ($Cand in $Candidates) {
        if (Test-Path $Cand) {
            $HasExe = Get-ChildItem -Path $Cand -Filter "*.exe" -File -ErrorAction SilentlyContinue | Select-Object -First 1
            if ($HasExe) {
                $ResolvedBuildDir = (Resolve-Path $Cand).Path
                break
            }
        }
    }
}

$StagingOutDir = Join-Path $env:TEMP "Sanctuary_WSB_Launcher"
New-Item -ItemType Directory -Force -Path $StagingOutDir | Out-Null
$WsbFilePath = Join-Path $StagingOutDir "SanctuarySmokeLab.wsb"

$NetworkingValue = if ($Offline) { "Disable" } else { "Default" }

$MappedFoldersXml = New-Object System.Text.StringBuilder
[void]$MappedFoldersXml.AppendLine("    <MappedFolder>")
[void]$MappedFoldersXml.AppendLine("      <HostFolder>$HarnessDir</HostFolder>")
[void]$MappedFoldersXml.AppendLine("      <SandboxFolder>C:\SanctuaryHarness</SandboxFolder>")
[void]$MappedFoldersXml.AppendLine("      <ReadOnly>true</ReadOnly>")
[void]$MappedFoldersXml.AppendLine("    </MappedFolder>")

if (Test-Path $FixturesDir) {
    [void]$MappedFoldersXml.AppendLine("    <MappedFolder>")
    [void]$MappedFoldersXml.AppendLine("      <HostFolder>$FixturesDir</HostFolder>")
    [void]$MappedFoldersXml.AppendLine("      <SandboxFolder>C:\SanctuaryFixtures</SandboxFolder>")
    [void]$MappedFoldersXml.AppendLine("      <ReadOnly>true</ReadOnly>")
    [void]$MappedFoldersXml.AppendLine("    </MappedFolder>")
}

if ($ResolvedBuildDir) {
    [void]$MappedFoldersXml.AppendLine("    <MappedFolder>")
    [void]$MappedFoldersXml.AppendLine("      <HostFolder>$ResolvedBuildDir</HostFolder>")
    [void]$MappedFoldersXml.AppendLine("      <SandboxFolder>C:\SanctuaryBuild</SandboxFolder>")
    [void]$MappedFoldersXml.AppendLine("      <ReadOnly>true</ReadOnly>")
    [void]$MappedFoldersXml.AppendLine("    </MappedFolder>")
}

if ($RealGtaVDir -and (Test-Path $RealGtaVDir)) {
    $CleanGta = (Resolve-Path $RealGtaVDir).Path
    [void]$MappedFoldersXml.AppendLine("    <MappedFolder>")
    [void]$MappedFoldersXml.AppendLine("      <HostFolder>$CleanGta</HostFolder>")
    [void]$MappedFoldersXml.AppendLine("      <SandboxFolder>C:\HostGame_GTAV</SandboxFolder>")
    [void]$MappedFoldersXml.AppendLine("      <ReadOnly>true</ReadOnly>")
    [void]$MappedFoldersXml.AppendLine("    </MappedFolder>")
}

if ($RealSims4Dir -and (Test-Path $RealSims4Dir)) {
    $CleanSims = (Resolve-Path $RealSims4Dir).Path
    [void]$MappedFoldersXml.AppendLine("    <MappedFolder>")
    [void]$MappedFoldersXml.AppendLine("      <HostFolder>$CleanSims</HostFolder>")
    [void]$MappedFoldersXml.AppendLine("      <SandboxFolder>C:\HostGame_Sims4</SandboxFolder>")
    [void]$MappedFoldersXml.AppendLine("      <ReadOnly>true</ReadOnly>")
    [void]$MappedFoldersXml.AppendLine("    </MappedFolder>")
}

$WsbXml = @"
<Configuration>
  <VGpu>Enable</VGpu>
  <Networking>$NetworkingValue</Networking>
  <MemoryInMB>$MemoryMB</MemoryInMB>
  <ClipboardRedirection>Default</ClipboardRedirection>
  <MappedFolders>
$($MappedFoldersXml.ToString().TrimEnd())
  </MappedFolders>
  <LogonCommand>
    <Command>powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Normal -File "C:\SanctuaryHarness\in-guest-smoke-runner.ps1"</Command>
  </LogonCommand>
</Configuration>
"@

Set-Content -Path $WsbFilePath -Value $WsbXml -Encoding UTF8

Write-Host ""
Write-Host "[Sanctuary OS] Disposable Windows Sandbox (.wsb) profile generated:" -ForegroundColor Cyan
Write-Host "  WSB Path     : $WsbFilePath"
Write-Host "  Networking   : $NetworkingValue"
Write-Host "  Host Build   : $(if ($ResolvedBuildDir) { "$ResolvedBuildDir (READ-ONLY)" } else { "None found yet (run 'npm run tauri build' first to auto-mount binary)" })"
if ($RealGtaVDir)  { Write-Host "  GTA V Shadow : $RealGtaVDir (READ-ONLY)" }
if ($RealSims4Dir) { Write-Host "  Sims 4 Shadow: $RealSims4Dir (READ-ONLY)" }
Write-Host ""

if ($GenerateOnly) {
    exit 0
}

$WsbExe = Get-Command "WindowsSandbox.exe" -ErrorAction SilentlyContinue
if (-not $WsbExe) {
    Write-Warning "WindowsSandbox.exe was not found on PATH."
    Write-Host "On Windows 10/11 Pro or Enterprise, enable it once in an elevated PowerShell with:" -ForegroundColor Yellow
    Write-Host '  Enable-WindowsOptionalFeature -FeatureName "Containers-DisposableClientVM" -All -Online' -ForegroundColor White
    Write-Host "You can still double-click '$WsbFilePath' anytime after enabling Windows Sandbox."
    exit 0
}

Write-Host "[Sanctuary OS] Launching isolated Windows Sandbox VM..." -ForegroundColor Green
Start-Process -FilePath $WsbExe.Source -ArgumentList "`"$WsbFilePath`""
