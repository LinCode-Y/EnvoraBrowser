$ErrorActionPreference = 'Stop'
$ui = Join-Path $PSScriptRoot 'electron-ui'
if (-not (Test-Path (Join-Path $ui 'node_modules\electron'))) {
    Push-Location $ui
    try { npm install } finally { Pop-Location }
}
Push-Location $ui
try { npm start } finally { Pop-Location }
