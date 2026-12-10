# SceneTrace for OBS Studio -- Copyright (C) 2026 Emmanuel Suah, GPL-2.0-or-later.
[CmdletBinding(SupportsShouldProcess=$true)]
param([string] $PluginRoot = (Join-Path $env:ProgramData 'obs-studio\plugins'))
$ErrorActionPreference = 'Stop'
if (Get-Process -Name 'obs64', 'obs32' -ErrorAction SilentlyContinue) {
    throw 'Close OBS Studio before uninstalling SceneTrace.'
}
$target = Join-Path $PluginRoot 'obs-scenetrace'
if ((Test-Path $target) -and $PSCmdlet.ShouldProcess($target, 'Remove SceneTrace')) {
    Remove-Item $target -Recurse -Force
    Write-Host "Removed $target"
}
Write-Host 'SceneTrace does not modify your OBS scenes or streaming settings.'
Write-Host 'Any reports you exported remain wherever you saved them.'
