# Downloads a pinned shinchiro libmpv build, creates an MSVC import library,
# and stages files for `cargo`/`tauri build` on Windows.
#
# Output:
#   apps/desktop/src-tauri/libmpv/libmpv-2.dll   (bundled next to Zoet.exe)
#   apps/desktop/src-tauri/libmpv/mpv.lib        (MSVC import library, MPV_LIB_DIR)
#
# Requires: 7z on PATH and an MSVC developer environment (dumpbin, lib).
param(
  [string]$Release = "20261111",
  [string]$Asset = "mpv-dev-x86_64-20261111-git-bcde6b93cc.7z"
)
$ErrorActionPreference = "Stop"

$root = Resolve-Path (Join-Path $PSScriptRoot "..")
$out = Join-Path $root "apps/desktop/src-tauri/libmpv"
$tmp = Join-Path ([System.IO.Path]::GetTempPath()) "zoet-libmpv"
New-Item -ItemType Directory -Force -Path $out, $tmp | Out-Null

$archive = Join-Path $tmp $Asset
if (-not (Test-Path $archive)) {
  $url = "https://github.com/shinchiro/mpv-winbuild-cmake/releases/download/$Release/$Asset"
  Write-Host "Downloading $url"
  Invoke-WebRequest -Uri $url -OutFile $archive
}
7z x -y "-o$tmp" $archive | Out-Null
if ($LASTEXITCODE -ne 0) { throw "7z failed with exit code $LASTEXITCODE" }

Copy-Item (Join-Path $tmp "libmpv-2.dll") $out -Force

# Build mpv.lib from the DLL's export table so link.exe can resolve `mpv`.
$def = Join-Path $tmp "mpv.def"
$exports = dumpbin /exports (Join-Path $tmp "libmpv-2.dll") |
  Select-String -Pattern '^\s+\d+\s+[0-9A-F]+\s+[0-9A-F]{8}\s+(\S+)' |
  ForEach-Object { $_.Matches[0].Groups[1].Value }
if (-not $exports) { throw "no exports found in libmpv-2.dll" }
# dumpbin may report a non-zero code even when the export table was read.
$global:LASTEXITCODE = 0
@("LIBRARY libmpv-2", "EXPORTS") + $exports | Set-Content -Encoding ascii $def
$importLib = Join-Path $out "mpv.lib"
lib /nologo "/def:$def" /machine:x64 "/out:$importLib"
if ($LASTEXITCODE -ne 0) { throw "lib.exe failed with exit code $LASTEXITCODE" }

Write-Host "Staged libmpv in $out ($($exports.Count) exports)"
