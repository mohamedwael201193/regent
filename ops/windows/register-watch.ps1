# Register the Regent rules daemon (Mode C watcher) as an ONSTART scheduled
# task on Windows. Run from an elevated PowerShell. No secrets inside: the
# agent passphrase lives in the user's environment (set it at user level
# first, never echoed or committed):
#   [Environment]::SetEnvironmentVariable('REGENT_AGENT_PASSPHRASE', '<passphrase>', 'User')
#   [Environment]::SetEnvironmentVariable('REGENT_HOME', "$env:USERPROFILE\.regent", 'User')
# Usage:
#   .\register-watch.ps1 [-RepoRoot C:\regent] [-NodeExe node] [-User $env:USERNAME]
param(
  [string]$RepoRoot = 'C:\regent',
  [string]$NodeExe = 'node',
  [string]$User = $env:USERNAME
)

$ErrorActionPreference = 'Stop'
$cli = Join-Path $RepoRoot 'packages\mcp\dist\cli.js'
if (-not (Test-Path $cli)) {
  throw "CLI not found at $cli — clone the repo to $RepoRoot and run 'npm ci && npm run build' first."
}
$passphrase = [Environment]::GetEnvironmentVariable('REGENT_AGENT_PASSPHRASE', 'User')
if (-not $passphrase) {
  Write-Warning 'REGENT_AGENT_PASSPHRASE is not set at user level; the task will fail to open the agent keystore until it is set.'
}
$action = "`"$NodeExe`" `"$cli`" watch --rules"
schtasks /Create /SC ONSTART /TN RegentWatch /TR $action /RU $User /F
if ($LASTEXITCODE -ne 0) { throw "schtasks failed with exit code $LASTEXITCODE" }
Write-Host 'RegentWatch registered (ONSTART). Start it now with: schtasks /Run /TN RegentWatch'
