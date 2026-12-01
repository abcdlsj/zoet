#!/usr/bin/env python3
"""Pre-populate SwiftPM's binary artifact cache for ZoetMpvKit.

Xcode's built-in SPM downloader enforces a short per-request timeout when fetching
all 28 XCFrameworks concurrently, which frequently times out on slower links to
GitHub Releases. This script downloads the exact pinned URLs from
`Packages/ZoetMpvKit/Package.swift` with resume/retry and SHA-256 verification
into `~/Library/Caches/org.swift.swiftpm/artifacts/`, where `xcodebuild` picks
them up immediately without hitting the network.
"""

import concurrent.futures
import hashlib
import os
import pathlib
import re
import subprocess
import sys
import time

ROOT = pathlib.Path(__file__).resolve().parent.parent
PKG_SWIFT = ROOT / "apps/desktop/src-tauri/gen/apple/Packages/ZoetMpvKit/Package.swift"
CACHE_DIR = pathlib.Path.home() / "Library/Caches/org.swift.swiftpm/artifacts"


def cache_key(url: str) -> str:
    return re.sub(r"[^A-Za-z0-9]", "_", url)


def sha256_file(path: pathlib.Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def fetch_one(item: tuple[str, str, str]) -> tuple[str, str]:
    name, url, expected = item
    dest = CACHE_DIR / cache_key(url)
    if dest.exists() and sha256_file(dest) == expected:
        return name, "cached"

    tmp = CACHE_DIR / (cache_key(url) + ".part")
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
                return name, f"downloaded {mb:.1f} MB in {dt:.1f}s"
            tmp.unlink(missing_ok=True)
        if attempt == 5:
            raise RuntimeError(f"failed to download {name} ({url}): {res.stderr.strip()}")
        time.sleep(2 * attempt)
    raise RuntimeError(f"unreachable: {name}")


def main() -> int:
    text = PKG_SWIFT.read_text()
    targets = re.findall(
        r'name:\s*"([^"]+)",\s*url:\s*"([^"]+)",\s*checksum:\s*"([^"]+)"',
        text,
    )
    if not targets:
        print("No binary targets found in Package.swift", file=sys.stderr)
        return 1

    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    workers = int(os.environ.get("ZOET_PREFETCH_JOBS", "6"))
    print(f"Prefetching {len(targets)} LGPL XCFrameworks into {CACHE_DIR} (jobs={workers})...")

    done = 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as ex:
        futs = {ex.submit(fetch_one, t): t[0] for t in targets}
        for fut in concurrent.futures.as_completed(futs):
            name, status = fut.result()
            done += 1
            print(f"[{done:2d}/{len(targets)}] {name:22s} {status}", flush=True)
    print("All ZoetMpvKit artifacts ready.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
