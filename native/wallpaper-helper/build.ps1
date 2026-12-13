$ErrorActionPreference = "Stop"

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$binDir = Join-Path $scriptDir "bin"
New-Item -ItemType Directory -Force -Path $binDir | Out-Null

$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
if (-not (Test-Path $vswhere)) {
    throw "vswhere.exe not found at $vswhere"
}

$vsPath = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (-not $vsPath) {
    throw "Visual Studio with C++ x64 build tools not found."
}

$vcvars = Join-Path $vsPath "VC\Auxiliary\Build\vcvars64.bat"
if (-not (Test-Path $vcvars)) {
    throw "vcvars64.bat not found at $vcvars"
}

$src = Join-Path $scriptDir "wallpaper-helper.cpp"
$manifest = Join-Path $scriptDir "wallpaper-helper.manifest"
$outExe = Join-Path $binDir "wallpaper-helper.exe"
$objFile = Join-Path $binDir "wallpaper-helper.obj"

$cmd = "`"$vcvars`" && cl.exe /nologo /std:c++20 /EHsc /O2 /W4 /WX /DUNICODE /D_UNICODE `"$src`" /Fo:`"$objFile`" /Fe:`"$outExe`" /link ole32.lib user32.lib shell32.lib runtimeobject.lib windowsapp.lib && mt.exe -nologo -manifest `"$manifest`" -outputresource:`"$outExe`";#1"

cmd.exe /c $cmd
if ($LASTEXITCODE -ne 0) {
    throw "Build failed with exit code $LASTEXITCODE"
}

Remove-Item $objFile -ErrorAction SilentlyContinue
Write-Host "Built $outExe"
