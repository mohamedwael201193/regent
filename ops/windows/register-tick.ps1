# Register the scheduled AI tick (Mode B) as a 30-minute scheduled task on
# Windows. Run from an elevated PowerShell. The tick runs Claude Code with
# the /regent-tick prompt and REGENT_RUN_MODE=scheduled; it needs the
# non-interactive MCP flag PR13 found (allow ONLY mcp__regent__* tools,
# never shell or file-write tools). If PR13 failed, do not schedule this:
# run the tick interactively when DEVMO is present instead (labelled
# *supervised*). No secrets inside.
# Usage:
#   .\register-tick.ps1 [-ClaudeExe claude] [-TickCommand 'claude -p "/regent-tick"'] [-User $env:USERNAME]
param(
  [string]$ClaudeExe = 'claude',
  [string]$TickCommand = 'claude -p "/regent-tick"',
  [string]$User = $env:USERNAME
)

$ErrorActionPreference = 'Stop'
if (-not (Get-Command $ClaudeExe -ErrorAction SilentlyContinue)) {
  throw "Claude Code ($ClaudeExe) not found on PATH — install it first."
}
if ($env:REGENT_RUN_MODE -ne 'scheduled') {
  Write-Warning 'Set REGENT_RUN_MODE=scheduled at user level so the tick is labelled scheduled, not interactive.'
}
schtasks /Create /SC MINUTE /MO 30 /TN RegentTick /TR $TickCommand /RU $User /F
if ($LASTEXITCODE -ne 0) { throw "schtasks failed with exit code $LASTEXITCODE" }
Write-Host 'RegentTick registered (every 30 minutes).'
