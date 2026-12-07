# Rebuild the DRIFTLINE armory with the portable Blender in .tools/.
#
#   powershell -ExecutionPolicy Bypass -File tools\blender\weapons\build_all.ps1 [build_all.py options]
#
# Example: tools\blender\weapons\build_all.ps1 --only pike --no-lineup
#
# Blender is started through its 8.3 short path: when the install path is long, this
# portable build re-launches itself and passes its own exe path on as a file to open,
# which makes "-b" runs fail with "File format is not supported".
param([Parameter(ValueFromRemainingArguments = $true)] [string[]] $Rest)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$exe = Join-Path $repo '.tools\blender\blender-4.5.17-windows-x64\blender.exe'
if (-not (Test-Path $exe)) { throw "Blender not found at $exe" }
$short = (New-Object -ComObject Scripting.FileSystemObject).GetFile($exe).ShortPath
$script = Join-Path $PSScriptRoot 'build_all.py'
Push-Location $repo
try {
    $blenderArgs = @('-b', '--factory-startup', '-P', $script, '--', '--out', 'public\assets\weapons') + $Rest
    & $short @blenderArgs
    exit $LASTEXITCODE
} finally {
    Pop-Location
}
