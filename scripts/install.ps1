# ScopeLace one-line installer for Windows 10 and 11 (PowerShell).
#
#   irm https://github.com/<owner>/scopelace/releases/latest/download/install.ps1 | iex
#   powershell -ExecutionPolicy Bypass -File install.ps1 -From scopelace-1.0.0-windows-x64.zip
#
# What it does, and nothing else:
#   1. downloads the release bundle and its .sha256 from the project's GitHub
#      releases (or takes the file you give with -From),
#   2. refuses it unless the SHA-256 matches,
#   3. unpacks it into %USERPROFILE%\.scopelace\<version> (Node.js is inside),
#   4. writes scopelace.cmd into %USERPROFILE%\.scopelace\bin and adds that
#      folder to your user PATH.
# No administrator rights, no services. Data lives in %USERPROFILE%\.scopelace\data
# and survives updates. Uninstall: delete %USERPROFILE%\.scopelace.
param([string]$From = '', [string]$Version = 'latest')
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$Repo = if ($env:SCOPELACE_REPO) { $env:SCOPELACE_REPO } else { '<owner>/scopelace' }
$Home_ = if ($env:SCOPELACE_HOME) { $env:SCOPELACE_HOME } else { Join-Path $env:USERPROFILE '.scopelace' }
$Bin = Join-Path $Home_ 'bin'
function Say($t) { Write-Host $t -ForegroundColor Cyan }
function Die($t) { Write-Host $t -ForegroundColor Red; exit 1 }

$Arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
$Tmp = Join-Path ([IO.Path]::GetTempPath()) ("scopelace-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $Tmp | Out-Null
try {
  if ($From) {
    if (-not (Test-Path $From)) { Die "No such file: $From" }
    $Archive = Join-Path $Tmp (Split-Path $From -Leaf)
    Copy-Item $From $Archive
    if (Test-Path "$From.sha256") { Copy-Item "$From.sha256" "$Archive.sha256" }
  } else {
    if ($Repo -like '*<owner>*') { Die 'This copy of the installer has no repository set. Use the one from the release page, or set $env:SCOPELACE_REPO.' }
    if ($Version -eq 'latest') {
      $Tag = (Invoke-RestMethod "https://api.github.com/repos/$Repo/releases/latest").tag_name
    } else { $Tag = 'v' + $Version.TrimStart('v') }
    $Name = "scopelace-$($Tag.TrimStart('v'))-windows-$Arch.zip"
    Say "Downloading $Name ($Tag)"
    $Base = "https://github.com/$Repo/releases/download/$Tag"
    $Archive = Join-Path $Tmp $Name
    try { Invoke-WebRequest "$Base/$Name" -OutFile $Archive } catch { Die "No bundle for windows-$Arch in $Tag. Install from source: docs/install.md" }
    try { Invoke-WebRequest "$Base/$Name.sha256" -OutFile "$Archive.sha256" } catch { Die "The release has no checksum for $Name; not installing it." }
  }

  # The checksum is required: a download that does not match is never unpacked.
  if (-not (Test-Path "$Archive.sha256")) { Die "No $(Split-Path $Archive -Leaf).sha256 next to the file; not installing it." }
  $Want = ((Get-Content "$Archive.sha256" -Raw).Trim() -split '\s+')[0].ToLower()
  $Got = (Get-FileHash $Archive -Algorithm SHA256).Hash.ToLower()
  if ($Want -ne $Got) { Die "Checksum mismatch: expected $Want, got $Got. Not installing." }
  Say "Checksum OK ($Got)"

  $DirName = [IO.Path]::GetFileNameWithoutExtension($Archive)
  New-Item -ItemType Directory -Force -Path $Home_, (Join-Path $Home_ 'data'), $Bin | Out-Null
  $Target = Join-Path $Home_ $DirName
  if (Test-Path $Target) { Remove-Item -Recurse -Force $Target }
  Expand-Archive -Path $Archive -DestinationPath $Home_
  if (-not (Test-Path (Join-Path $Target 'scopelace.cmd'))) { Die 'The bundle does not contain a launcher; not installing.' }

  $Data = Join-Path $Home_ 'data'
  Set-Content -Encoding ASCII -Path (Join-Path $Bin 'scopelace.cmd') -Value @"
@echo off
rem Starts the installed ScopeLace on http://127.0.0.1:8765 (Ctrl+C stops).
if "%SCOPELACE_DATA_DIR%"=="" set "SCOPELACE_DATA_DIR=$Data"
call "$Target\scopelace.cmd" %*
"@

  # Rewritten on every install, like scopelace.cmd, so it always points at the version just installed.
  Set-Content -Encoding ASCII -Path (Join-Path $Bin 'scopelace-mcp.cmd') -Value @"
@echo off
rem ScopeLace's read-only MCP server for AI clients; needs SCOPELACE_KEY (Settings, Command line).
"$Target\runtime\node.exe" "$Target\scopelace-mcp.mjs" %*
"@

  $UserPath = [Environment]::GetEnvironmentVariable('Path', 'User')
  if (-not (($UserPath -split ';') -contains $Bin)) {
    [Environment]::SetEnvironmentVariable('Path', ($(if ($UserPath) { "$UserPath;" } else { '' }) + $Bin), 'User')
    $AddedPath = $true
  }

  Say "Installed $DirName"
  Write-Host "  Start:     scopelace        then open http://127.0.0.1:8765"
  Write-Host "  Data:      $Data (kept across updates)"
  Write-Host "  AI client: scopelace-mcp (read-only MCP server; see Settings, Command line)"
  Write-Host "  Uninstall: Remove-Item -Recurse $Home_   (and remove $Bin from your user PATH)"
  if ($AddedPath) { Write-Host "  Open a NEW PowerShell window so the scopelace command is found." }
} finally {
  Remove-Item -Recurse -Force $Tmp -ErrorAction SilentlyContinue
}
