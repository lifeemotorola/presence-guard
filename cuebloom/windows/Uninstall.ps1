# CueBloom for OBS Studio -- Copyright (C) 2026 Emmanuel Suah, GPL-2.0-or-later.
[CmdletBinding(SupportsShouldProcess=$true)]
param([string] $PluginRoot = (Join-Path $env:ProgramData 'obs-studio\plugins'))
$ErrorActionPreference = 'Stop'
if (Get-Process -Name 'obs64', 'obs32' -ErrorAction SilentlyContinue) {
    throw 'Close OBS Studio before uninstalling CueBloom.'
}
$target = Join-Path $PluginRoot 'obs-cuebloom'
if ((Test-Path $target) -and $PSCmdlet.ShouldProcess($target, 'Remove CueBloom')) {
    Remove-Item $target -Recurse -Force
    Write-Host "Removed $target"
}
Write-Host 'CueBloom does not modify your OBS scenes or streaming settings.'
Write-Host 'Your saved rundown remains in OBS plugin_config\obs-cuebloom; remove it manually only if you no longer need it.'
