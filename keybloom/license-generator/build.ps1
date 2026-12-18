# Build and test the separate Windows-only KeyBloom operator tool. GPL-2.0-or-later.
param(
    [string]$OutputDirectory = (Join-Path $PSScriptRoot '..\out\license-generator'),
    [switch]$SkipTests
)
$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$repoRoot = (Resolve-Path (Join-Path $projectRoot '..')).Path
$framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$compiler = Join-Path $framework 'csc.exe'
if (-not (Test-Path $compiler)) {
    $framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319'
    $compiler = Join-Path $framework 'csc.exe'
}
if (-not (Test-Path $compiler)) { throw 'The .NET Framework C# compiler was not found.' }
$source = Join-Path $PSScriptRoot 'LicenseGenerator.cs'
$testSource = Join-Path $PSScriptRoot 'tests\LicenseGenerator.Tests.cs'
$fixture = Join-Path $PSScriptRoot 'tests\worker-fixture.cjs'
$icon = Join-Path $projectRoot 'app\assets\icon.ico'
$license = Join-Path $repoRoot 'LICENSE'
foreach ($item in @($source, $testSource, $fixture, $icon, $license)) {
    if (-not (Test-Path $item)) { throw "Missing source file: $item" }
}
$references = @(
    '/reference:System.dll', '/reference:System.Core.dll', '/reference:System.Net.Http.dll',
    '/reference:System.Drawing.dll', '/reference:System.Windows.Forms.dll', '/reference:System.Web.Extensions.dll'
)
New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null
$output = (Resolve-Path $OutputDirectory).Path
$exe = Join-Path $output 'KeyBloom-License-Generator.exe'
& $compiler /nologo /codepage:65001 /optimize+ /target:winexe /main:KeyBloom.LicenseGenerator.Program @references "/win32icon:$icon" "/out:$exe" $source
if ($LASTEXITCODE -ne 0) { throw 'Could not compile the generator.' }

if (-not $SkipTests) {
    if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Node.js 22.19 or newer is required for the local Worker test.' }
    $temp = Join-Path ([System.IO.Path]::GetTempPath()) ('keybloom-generator-tests-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $temp | Out-Null
    try {
        $testExe = Join-Path $temp 'generator-tests.exe'
        & $compiler /nologo /codepage:65001 /optimize+ /target:exe /main:KeyBloom.LicenseGenerator.TestProgram @references "/out:$testExe" $source $testSource
        if ($LASTEXITCODE -ne 0) { throw 'Could not compile the generator tests.' }
        & node $fixture $testExe
        if ($LASTEXITCODE -ne 0) { throw 'Generator tests failed.' }
    } finally {
        Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue
    }

    # Also launch the actual packaged executable, not only the test build that
    # contains the same form and client. No service or credentials are used.
    $process = Start-Process -FilePath $exe -PassThru
    try {
        if (-not $process.WaitForInputIdle(15000)) { throw 'The generator window did not become ready.' }
        $deadline = [DateTime]::UtcNow.AddSeconds(15)
        do {
            $process.Refresh()
            if ($process.HasExited) { throw 'The packaged generator exited before its window opened.' }
            if ($process.MainWindowTitle -eq 'KeyBloom License Generator') { break }
            Start-Sleep -Milliseconds 100
        } while ([DateTime]::UtcNow -lt $deadline)
        if ($process.MainWindowTitle -ne 'KeyBloom License Generator') { throw 'The packaged generator window did not open correctly.' }
        if (-not $process.CloseMainWindow()) { throw 'The generator window did not close.' }
        if (-not $process.WaitForExit(10000)) { throw 'The generator process did not exit.' }
        if ($process.ExitCode -ne 0) { throw 'The generator exited with an error.' }
        Write-Host 'Packaged generator window opened and closed successfully.'
    } finally {
        if (-not $process.HasExited) { $process.Kill(); $process.WaitForExit() }
        $process.Dispose()
    }
}

# A release contains the executable, instructions, GPL license, and the source
# required to rebuild and run the isolated Worker/D1 tests. No secrets are copied.
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'README.txt') -Destination $output -Force
Copy-Item -LiteralPath $license -Destination (Join-Path $output 'LICENSE.txt') -Force
$sourceRoot = Join-Path $output 'SOURCE'
$generatorSource = Join-Path $sourceRoot 'keybloom\license-generator'
$fixtureSource = Join-Path $generatorSource 'tests'
$workerSource = Join-Path $sourceRoot 'keybloom\license-service\src'
$migrationsSource = Join-Path $sourceRoot 'keybloom\license-service\migrations'
$iconSource = Join-Path $sourceRoot 'keybloom\app\assets'
foreach ($dir in @($generatorSource, $fixtureSource, $workerSource, $migrationsSource, $iconSource)) {
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
}
Copy-Item -LiteralPath $license -Destination (Join-Path $sourceRoot 'LICENSE') -Force
foreach ($file in @('LicenseGenerator.cs', 'README.txt', 'build.ps1')) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $file) -Destination $generatorSource -Force
}
foreach ($file in @('LicenseGenerator.Tests.cs', 'worker-fixture.cjs')) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot "tests\$file") -Destination $fixtureSource -Force
}
Copy-Item -LiteralPath (Join-Path $projectRoot 'license-service\src\service.mjs') -Destination $workerSource -Force
Copy-Item -LiteralPath (Join-Path $projectRoot 'license-service\migrations\0001_license.sql') -Destination $migrationsSource -Force
Copy-Item -LiteralPath $icon -Destination $iconSource -Force
$hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $exe).Hash.ToLowerInvariant()
Set-Content -LiteralPath (Join-Path $output 'SHA256SUMS.txt') -Value "$hash  KeyBloom-License-Generator.exe" -Encoding ascii
Write-Host "Generator packaged in $output (unsigned; SHA-256 $hash)."
