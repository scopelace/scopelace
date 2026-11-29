# ScopeLace setup for Windows 10 and 11 (PowerShell).
#
#   powershell -ExecutionPolicy Bypass -File scripts\setup.ps1           check, install dependencies, build, preflight
#   powershell -ExecutionPolicy Bypass -File scripts\setup.ps1 -Browser  also download Chromium for lab recorders and browser tests
#
# It installs only what lives inside this folder (npm packages) and, if
# missing, pnpm through npm. When Node.js or Git is missing it prints the
# winget command; it never installs system software on its own.
param([switch]$Browser)
$ErrorActionPreference = 'Stop'
# No "update available" or funding notices from npm and pnpm during setup: they read like errors to a new user.
$env:npm_config_update_notifier = 'false'; $env:npm_config_fund = 'false'; $env:npm_config_audit = 'false'
Set-Location (Join-Path $PSScriptRoot '..')

$NeedNode = 22
$PnpmVersion = ((Get-Content package.json -Raw | ConvertFrom-Json).packageManager -replace '^pnpm@', '')
function Say($t) { Write-Host "`n$t" -ForegroundColor Cyan }

Say '1/5  Tools'
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  Write-Host 'Git is missing. Install it, then open a new PowerShell:' -ForegroundColor Red
  Write-Host '  winget install --id Git.Git -e'
  exit 1
}
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host "Node.js is missing. Install Node.js $NeedNode or newer, then open a new PowerShell:" -ForegroundColor Red
  Write-Host "  winget install --id Schniz.fnm -e ; fnm install 24 ; fnm default 24"
  Write-Host '  (or the installer from https://nodejs.org)'
  exit 1
}
# Windows PowerShell 5.1 strips double quotes inside a single-quoted argument, so the script uses single quotes inside.
$major = [int](node -p "process.versions.node.split('.')[0]")
if ($major -lt $NeedNode) {
  Write-Host "Node.js $(node -v) is too old; ScopeLace needs $NeedNode or newer:" -ForegroundColor Red
  Write-Host "  fnm install 24 ; fnm default 24   (or https://nodejs.org)"
  exit 1
}
Write-Host "$(git --version) · node $(node -v)"

Say "2/5  pnpm $PnpmVersion"
if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
  Write-Host "Installing pnpm $PnpmVersion with npm (Node.js 25+ no longer ships corepack)..."
  npm install --global "pnpm@$PnpmVersion"
  if ($LASTEXITCODE -ne 0) { throw 'Could not install pnpm' }
}
Write-Host "pnpm $(pnpm -v)"

Say '3/5  Dependencies'
pnpm install --frozen-lockfile; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Say '4/5  Build'
pnpm build; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

if ($Browser) {
  Say '     Chromium for the lab recorders and browser tests'
  pnpm exec playwright install chromium
}

Say '5/5  Preflight'
pnpm preflight

Say 'Done. Start it with:'
Write-Host '  pnpm start          # ScopeLace on http://127.0.0.1:8765'
Write-Host '  pnpm start --lab    # plus ShopLab :4100, TeamBoard :4200, GraphLab :4300, WalletLab :4400, FileHub :4500'
