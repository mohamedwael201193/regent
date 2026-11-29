# Register the log publisher as a 30-minute scheduled task on Windows. Run
# from an elevated PowerShell. Publishes evidence/log/regent-log.jsonl to
# main as DEVMO. The push uses a fine-grained GitHub token limited to this
# repo, read from the user's GITHUB_TOKEN environment variable at run time
# (set it at user level; never echoed, never stored in the task):
#   [Environment]::SetEnvironmentVariable('GITHUB_TOKEN', '<fine-grained token>', 'User')
# Usage:
#   .\register-publish-log.ps1 [-RepoRoot C:\regent] [-NodeExe node] [-User $env:USERNAME]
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
if (-not [Environment]::GetEnvironmentVariable('GITHUB_TOKEN', 'User')) {
  Write-Warning 'GITHUB_TOKEN is not set at user level; publish-log --push will fail until a fine-grained token (this repo only) is set.'
}
$action = "`"$NodeExe`" `"$cli`" publish-log --push"
schtasks /Create /SC MINUTE /MO 30 /TN RegentPublishLog /TR $action /RU $User /F
if ($LASTEXITCODE -ne 0) { throw "schtasks failed with exit code $LASTEXITCODE" }
Write-Host 'RegentPublishLog registered (every 30 minutes).'
