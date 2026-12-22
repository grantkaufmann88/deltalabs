$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$runtime = $null
foreach ($candidate in (Get-Command node -All -ErrorAction SilentlyContinue)) {
    $version = & $candidate.Source --version
    if ($LASTEXITCODE -eq 0 -and [version]$version.TrimStart('v') -ge [version]'24.13.0') {
        $runtime = $candidate.Source
        break
    }
}
if (-not $runtime) { throw 'Install Node.js 24.13 or newer, then reopen this launcher.' }
if (-not (Test-Path -LiteralPath '.env')) { & $runtime src/setup.mjs }
Write-Host 'Open http://localhost:4874 after the server starts. Keep this window open.'
& $runtime --env-file=.env src/server.mjs
