param([string]$RuntimeSource)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (!(Test-Path -LiteralPath $compiler)) { throw 'Install .NET Framework 4.8 on Windows x64.' }
New-Item -ItemType Directory -Force -Path runtime | Out-Null
if ($RuntimeSource) {
    $from = (Resolve-Path -LiteralPath $RuntimeSource).Path
    foreach ($name in 'node.exe','ffmpeg.exe','ffprobe.exe','FFmpeg-LICENSE.txt','FFmpeg-README.txt','Node-LICENSE.txt') {
        Copy-Item -LiteralPath (Join-Path $from $name) -Destination runtime
    }
    New-Item -ItemType Directory -Force -Path runtime\node_modules | Out-Null
    Copy-Item -LiteralPath (Join-Path $from 'node_modules\playwright-core') -Destination runtime\node_modules -Recurse -Force
}
foreach ($name in 'node.exe','ffmpeg.exe','ffprobe.exe') {
    if (!(Test-Path "runtime\$name")) {
        Copy-Item -LiteralPath (Get-Command $name -CommandType Application).Source -Destination runtime
    }
}
if (!(Test-Path runtime\node_modules\playwright-core\package.json) -and !(Test-Path node_modules\playwright-core\package.json)) {
    & npm.cmd ci --ignore-scripts
    if ($LASTEXITCODE) {throw 'Failed to install playwright-core'}
}
$version = (Get-Content -Raw package.json | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Expected X.Y.Z in package.json' }
@(
    "[assembly: System.Reflection.AssemblyVersion(""$version.0"")]"
    "[assembly: System.Reflection.AssemblyFileVersion(""$version.0"")]"
    "[assembly: System.Reflection.AssemblyInformationalVersion(""$version"")]"
) | Set-Content runtime\Version.cs -Encoding ASCII
foreach ($name in 'Noctra','Picker','FxCode') {
    $dest = if ($name -ne 'Noctra') { "runtime\$name.exe" } else { 'Noctra.exe' }
    & $compiler /nologo /target:winexe /codepage:65001 /optimize+ /win32icon:Source\Noctra.ico "/out:$dest" "Source\$name.cs" runtime\Version.cs
    if ($LASTEXITCODE) { throw "Compilation failed for $name" }
}
& $compiler /nologo /target:exe /codepage:65001 /optimize+ /reference:System.IO.Compression.dll /out:runtime\Unpack.exe Source\Unpack.cs runtime\Version.cs
if ($LASTEXITCODE) {throw 'Compilation failed for Unpack'}
$pkg = if (Test-Path runtime\node_modules\playwright-core\package.json) { 'runtime\node_modules\playwright-core\package.json' } else { 'node_modules\playwright-core\package.json' }
if ((Get-Content -Raw $pkg | ConvertFrom-Json).version -ne (Get-Content -Raw package.json | ConvertFrom-Json).dependencies.'playwright-core') {
    throw 'Playwright Core version does not match package.json'
}
& .\runtime\node.exe --check server.mjs
if ($LASTEXITCODE) {throw 'server.mjs syntax error'}
Write-Output 'Ready. Open Noctra.exe.'
