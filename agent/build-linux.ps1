$ErrorActionPreference = "Stop"

$AgentDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$CargoBin = Join-Path $env:USERPROFILE ".cargo\bin"
$ToolchainBin = Join-Path $env:USERPROFILE ".rustup\toolchains\stable-x86_64-pc-windows-gnu\lib\rustlib\x86_64-pc-windows-gnu\bin"
$RustLld = Join-Path $ToolchainBin "rust-lld.exe"

if (-not (Test-Path $RustLld)) {
    throw "rust-lld.exe not found at $RustLld"
}

$env:PATH = "$CargoBin;$ToolchainBin;$env:PATH"
$env:CARGO_TARGET_X86_64_UNKNOWN_LINUX_MUSL_LINKER = $RustLld
$env:CARGO_TARGET_X86_64_UNKNOWN_LINUX_MUSL_RUSTFLAGS = "-C linker-flavor=ld.lld -C link-self-contained=yes -C target-feature=+crt-static"

Push-Location $AgentDir
try {
    Write-Host "[HyperView] Building hyperview-agent for x86_64-unknown-linux-musl..."
    cargo build --release --target x86_64-unknown-linux-musl

    $DistDir = Join-Path $AgentDir "dist"
    New-Item -ItemType Directory -Force -Path $DistDir | Out-Null
    $Built = Join-Path $AgentDir "target\x86_64-unknown-linux-musl\release\hyperview-agent"
    $OutBin = Join-Path $DistDir "hyperview-agent-linux-x86_64"
    Copy-Item -Force $Built $OutBin

    $SizeMb = [math]::Round(((Get-Item $OutBin).Length / 1MB), 2)
    Write-Host "[HyperView] Built $OutBin ($SizeMb MB)"
}
finally {
    Pop-Location
}
