$ErrorActionPreference = "Stop"

$ServerDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RootDir = Split-Path -Parent $ServerDir
$FrontendDir = Join-Path $RootDir "frontend"

$CargoBin = Join-Path $env:USERPROFILE ".cargo\bin"
$WinGetLinks = Join-Path $env:LOCALAPPDATA "Microsoft\WinGet\Links"
$MinGwPkg = Get-ChildItem (Join-Path $env:LOCALAPPDATA "Microsoft\WinGet\Packages") -Filter "BrechtSanders.WinLibs*" -ErrorAction SilentlyContinue | Select-Object -First 1
$MinGwBin = $null
if ($MinGwPkg) {
    $Gcc = Get-ChildItem $MinGwPkg.FullName -Recurse -Filter "gcc.exe" -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($Gcc) {
        $MinGwBin = $Gcc.DirectoryName
    }
}

$ExtraPaths = @($MinGwBin, $WinGetLinks, $CargoBin) | Where-Object { $_ -and (Test-Path $_) }
$env:PATH = ($ExtraPaths -join ";") + ";" + $env:PATH

Write-Host "[HyperView] Building frontend SPA (dist/)..."
Push-Location $FrontendDir
try {
    npm run build
}
finally {
    Pop-Location
}

Write-Host "[HyperView] Building hyperview-server (release)..."
Push-Location $ServerDir
try {
    cargo build --release
    $Bin = Join-Path $ServerDir "target\release\hyperview-server.exe"
    $SizeMb = [math]::Round(((Get-Item $Bin).Length / 1MB), 2)
    Write-Host "[HyperView] Built $Bin ($SizeMb MB)"
}
finally {
    Pop-Location
}
