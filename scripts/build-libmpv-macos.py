#!/usr/bin/env python3
"""Build a self-contained macOS libmpv.2.dylib from pinned MPVKit XCFrameworks.

Homebrew bottles on GitHub Actions `macos-latest` (macOS 26 Tahoe) carry
`LC_BUILD_VERSION minos 26.0`, which causes dyld to abort at launch on macOS 13–15.
Upstream `mpvkit/MPVKit 1.0.0` (already pinned for Zoet iOS in
`apps/desktop/src-tauri/gen/apple/Packages/ZoetMpvKit/Package.swift`) ships
universal `macos-arm64_x86_64` static archives built with `minos 12.0` including
`vo=gpu-next`, `macvk`, `MoltenVK`, `VideoToolbox`, `libplacebo`, `libass`,
`libdovi`, and `libdav1d`.

This script fetches the pinned archives (sharing SwiftPM's local cache with iOS
builds), extracts the macOS static libraries, links them into a single
`libmpv.2.dylib` targeting macOS 13.0+, and verifies that:
- `LC_BUILD_VERSION` `minos` is <= `--min-os`
- Only macOS system frameworks/libraries are referenced (no Homebrew paths)
- Core `mpv_*` C API symbols are exported
"""

import argparse
import concurrent.futures
import hashlib
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import time
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
IOS_PKG_SWIFT = ROOT / "apps/desktop/src-tauri/gen/apple/Packages/ZoetMpvKit/Package.swift"
DEFAULT_CACHE_DIR = pathlib.Path.home() / "Library/Caches/org.swift.swiftpm/artifacts"

# macOS-only LuaJIT archive from upstream mpvkit/MPVKit 1.0.0 (omitted from iOS Package.swift).
MACOS_EXTRA_TARGETS = [
    (
        "Libluajit",
        "https://github.com/mpvkit/libluajit-build/releases/download/2.1.0-fix/Libluajit.xcframework.zip",
        "3a171ef1627fb88260893dc452f989bd93dd8510814771ba3aff7753470d3f3e",
    ),
]

MACOS_FRAMEWORKS = [
    "Accelerate",
    "AppKit",
    "AudioToolbox",
    "AVFoundation",
    "Cocoa",
    "CoreAudio",
    "CoreFoundation",
    "CoreGraphics",
    "CoreMedia",
    "CoreServices",
    "CoreText",
    "CoreVideo",
    "Foundation",
    "IOKit",
    "IOSurface",
    "Metal",
    "OpenGL",
    "QuartzCore",
    "Security",
    "VideoToolbox",
]

MACOS_SYSTEM_LIBS = [
    "bz2",
    "c++",
    "expat",
    "iconv",
    "objc",
    "resolv",
    "xml2",
    "z",
]


def cache_key(url: str) -> str:
    return re.sub(r"[^A-Za-z0-9]", "_", url)


def sha256_file(path: pathlib.Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def parse_version_tuple(v: str) -> tuple[int, ...]:
    return tuple(int(part) for part in v.strip().split("."))


def load_targets() -> list[tuple[str, str, str]]:
    text = IOS_PKG_SWIFT.read_text(encoding="utf-8")
    targets = re.findall(
        r'name:\s*"([^"]+)",\s*url:\s*"([^"]+)",\s*checksum:\s*"([^"]+)"',
        text,
    )
    if not targets:
        raise RuntimeError(f"No binary targets found in {IOS_PKG_SWIFT}")
    names = {name for name, _, _ in targets}
    for extra in MACOS_EXTRA_TARGETS:
        if extra[0] not in names:
            targets.append(extra)
    return targets


def fetch_one(item: tuple[str, str, str], cache_dir: pathlib.Path) -> tuple[str, pathlib.Path, str]:
    name, url, expected = item
    dest = cache_dir / cache_key(url)
    if dest.exists() and sha256_file(dest) == expected:
        return name, dest, "cached"

    tmp = cache_dir / (cache_key(url) + f".part.{os.getpid()}")
    for attempt in range(1, 6):
        t0 = time.time()
        res = subprocess.run(
            [
                "curl",
                "-sS",
                "-L",
                "-C",
                "-",
                "--connect-timeout",
                "20",
                "--speed-limit",
                "1024",
                "--speed-time",
                "30",
                "-o",
                str(tmp),
                url,
            ],
            capture_output=True,
            text=True,
        )
        if res.returncode == 0 and tmp.exists():
            actual = sha256_file(tmp)
            if actual == expected:
                tmp.replace(dest)
                mb = dest.stat().st_size / (1024 * 1024)
                dt = max(0.1, time.time() - t0)
                return name, dest, f"downloaded {mb:.1f} MB in {dt:.1f}s"
            tmp.unlink(missing_ok=True)
        if attempt == 5:
            raise RuntimeError(f"failed to download {name} ({url}): {res.stderr.strip()}")
        time.sleep(2 * attempt)
    raise RuntimeError(f"unreachable: {name}")


def extract_macos_archive(name: str, zip_path: pathlib.Path, extract_dir: pathlib.Path) -> pathlib.Path:
    """Extract the macOS static archive from an XCFramework zip."""
    with zipfile.ZipFile(zip_path, "r") as zf:
        candidates = []
        for info in zf.infolist():
            if info.is_dir():
                continue
            p = info.filename
            if "/macos-" not in p:
                continue
            # Skip symlinks (zip external_attr symlink bit 0o120000) and headers/plists/modulemaps.
            if (info.external_attr >> 16) & 0o170000 == 0o120000:
                continue
            base = os.path.basename(p)
            if base.endswith(".a"):
                candidates.append(info)
            elif "/Versions/A/" in p and "/Headers/" not in p and "/Resources/" not in p and base == name:
                candidates.append(info)
            elif p.endswith(f".framework/{name}"):
                candidates.append(info)

        if not candidates:
            raise RuntimeError(f"No macOS static library found in {zip_path.name} for {name}")
        # Prefer largest binary entry if multiple match.
        chosen = max(candidates, key=lambda info: info.file_size)
        out_path = extract_dir / f"lib{name}.a"
        with zf.open(chosen, "r") as src, out_path.open("wb") as dst:
            shutil.copyfileobj(src, dst)
        return out_path


def verify_dylib(dylib: pathlib.Path, max_minos: str) -> None:
    # 1. Verify LC_BUILD_VERSION minos <= max_minos.
    otool_l = subprocess.run(["otool", "-l", str(dylib)], check=True, text=True, capture_output=True).stdout
    minos_values = []
    in_build_ver = False
    for line in otool_l.splitlines():
        s = line.strip()
        if s.startswith("cmd "):
            in_build_ver = s == "cmd LC_BUILD_VERSION"
        elif in_build_ver and s.startswith("minos "):
            minos_values.append(s.split()[1])
    if not minos_values:
        raise RuntimeError(f"{dylib}: missing LC_BUILD_VERSION minos")
    max_tuple = parse_version_tuple(max_minos)
    for m in minos_values:
        if parse_version_tuple(m) > max_tuple:
            raise RuntimeError(f"{dylib}: minos {m} exceeds target {max_minos}")

    # 2. Verify only system libraries are linked.
    otool_deps = subprocess.run(["otool", "-L", str(dylib)], check=True, text=True, capture_output=True).stdout
    for line in otool_deps.splitlines()[2:]:
        dep = line.strip().split(" (compatibility version", 1)[0]
        if not (dep.startswith("/System/Library/") or dep.startswith("/usr/lib/")):
            raise RuntimeError(f"{dylib}: unexpected non-system dependency: {dep}")

    # 3. Verify key libmpv symbols are exported.
    nm_out = subprocess.run(["nm", "-gU", str(dylib)], check=True, text=True, capture_output=True).stdout
    required_syms = ["_mpv_create", "_mpv_initialize", "_mpv_client_api_version", "_mpv_wait_event"]
    missing = [sym for sym in required_syms if sym not in nm_out]
    if missing:
        raise RuntimeError(f"{dylib}: missing exported symbols: {missing}")

    mb = dylib.stat().st_size / (1024 * 1024)
    print(f"Verified {dylib} ({mb:.1f} MB, minos={','.join(minos_values)}, system-only deps)")


def find_swift_lib_dirs() -> list[str]:
    dirs = []
    res = subprocess.run(["xcode-select", "-p"], text=True, capture_output=True)
    if res.returncode == 0:
        dev = pathlib.Path(res.stdout.strip())
        for rel in (
            "Toolchains/XcodeDefault.xctoolchain/usr/lib/swift/macosx",
            "usr/lib/swift/macosx",
        ):
            p = dev / rel
            if p.is_dir():
                dirs.append(str(p))
    return dirs


def link_single_arch(
    arch: str,
    min_os: str,
    libmpv_a: pathlib.Path,
    other_archives: list[pathlib.Path],
    out_dylib: pathlib.Path,
) -> None:
    cmd = [
        "clang++",
        "-dynamiclib",
        "-arch",
        arch,
        f"-mmacosx-version-min={min_os}",
        "-install_name",
        "@rpath/libmpv.2.dylib",
        "-Wl,-dead_strip",
        "-Wl,-exported_symbol,_mpv_*",
        f"-Wl,-force_load,{libmpv_a}",
        "-o",
        str(out_dylib),
    ]
    for swift_dir in find_swift_lib_dirs():
        cmd.extend(["-L", swift_dir])
    cmd.extend(str(a) for a in other_archives)
    for fw in MACOS_FRAMEWORKS:
        cmd.extend(["-framework", fw])
    for lib in MACOS_SYSTEM_LIBS:
        cmd.append(f"-l{lib}")

    print(f"Linking {out_dylib.name} ({arch}, minos={min_os})...", flush=True)
    res = subprocess.run(cmd, text=True, capture_output=True)
    if res.returncode != 0:
        sys.stderr.write(res.stdout)
        sys.stderr.write(res.stderr)
        raise RuntimeError(f"clang++ link failed for {arch} (exit {res.returncode})")


def main() -> int:
    parser = argparse.ArgumentParser(description="Build self-contained macOS libmpv.2.dylib from MPVKit")
    parser.add_argument("--out-dir", type=pathlib.Path, required=True, help="Output directory for libmpv.2.dylib")
    parser.add_argument("--arch", choices=["arm64", "x86_64", "universal"], default="arm64")
    parser.add_argument("--min-os", default="13.0", help="macOS deployment target (default: 13.0)")
    parser.add_argument("--cache-dir", type=pathlib.Path, default=DEFAULT_CACHE_DIR)
    parser.add_argument("--jobs", type=int, default=int(os.environ.get("ZOET_PREFETCH_JOBS", "6")))
    args = parser.parse_args()

    targets = load_targets()
    args.cache_dir.mkdir(parents=True, exist_ok=True)
    args.out_dir.mkdir(parents=True, exist_ok=True)

    print(f"Preparing {len(targets)} MPVKit archives in {args.cache_dir} (jobs={args.jobs})...", flush=True)
    zips: dict[str, pathlib.Path] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=args.jobs) as ex:
        futs = {ex.submit(fetch_one, t, args.cache_dir): t[0] for t in targets}
        done = 0
        for fut in concurrent.futures.as_completed(futs):
            name, path, status = fut.result()
            zips[name] = path
            done += 1
            print(f"[{done:2d}/{len(targets)}] {name:22s} {status}", flush=True)

    with tempfile.TemporaryDirectory(prefix="zoet-libmpv-macos.") as tmp:
        tmp_dir = pathlib.Path(tmp)
        archives: dict[str, pathlib.Path] = {}
        for name, _, _ in targets:
            archives[name] = extract_macos_archive(name, zips[name], tmp_dir)

        libmpv_a = archives.pop("Libmpv")
        # Order dependent libs before their dependencies; Apple ld64 resolves archives in any order,
        # but deterministic ordering keeps link output reproducible.
        other_archives = [archives[k] for k in sorted(archives)]

        final_dylib = args.out_dir / "libmpv.2.dylib"
        if args.arch == "universal":
            arm_dylib = tmp_dir / "libmpv.arm64.dylib"
            x64_dylib = tmp_dir / "libmpv.x86_64.dylib"
            link_single_arch("arm64", args.min_os, libmpv_a, other_archives, arm_dylib)
            link_single_arch("x86_64", args.min_os, libmpv_a, other_archives, x64_dylib)
            subprocess.run(
                ["lipo", "-create", str(arm_dylib), str(x64_dylib), "-output", str(final_dylib)],
                check=True,
            )
        else:
            link_single_arch(args.arch, args.min_os, libmpv_a, other_archives, final_dylib)

        symlink = args.out_dir / "libmpv.dylib"
        if symlink.exists() or symlink.is_symlink():
            symlink.unlink()
        symlink.symlink_to("libmpv.2.dylib")

        verify_dylib(final_dylib, args.min_os)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
