#!/usr/bin/env bash
# Make a built Zoet.app self-contained on macOS by bundling libmpv, all of its
# non-system dylib dependencies, and MoltenVK into Contents/Frameworks, rewriting
# install names, stripping host rpaths, ad-hoc signing, and optionally creating a DMG.
set -euo pipefail

usage() {
  cat >&2 <<'EOF'
Usage: bundle-macos.sh <path/to/Zoet.app> [--dmg <output.dmg> | --dmg-dir <dir>] [--max-minos <ver>]
EOF
  exit 2
}

[[ "$(uname -s)" == "Darwin" ]] || { echo "bundle-macos.sh only runs on macOS" >&2; exit 1; }
[[ $# -ge 1 ]] || usage

APP_PATH="$1"
shift

DMG_PATH=""
DMG_DIR=""
MAX_MINOS=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dmg)
      [[ $# -ge 2 ]] || usage
      DMG_PATH="$2"
      shift 2
      ;;
    --dmg-dir)
      [[ $# -ge 2 ]] || usage
      DMG_DIR="$2"
      shift 2
      ;;
    --max-minos)
      [[ $# -ge 2 ]] || usage
      MAX_MINOS="$2"
      shift 2
      ;;
    *)
      usage
      ;;
  esac
done

[[ -d "$APP_PATH" ]] || { echo "app bundle not found: $APP_PATH" >&2; exit 1; }
APP_PATH="$(cd "$APP_PATH" && pwd)"

if [[ -z "$MAX_MINOS" ]]; then
  MAX_MINOS="$(/usr/libexec/PlistBuddy -c 'Print :LSMinimumSystemVersion' "${APP_PATH}/Contents/Info.plist" 2>/dev/null || echo "13.0")"
fi

BREW_PREFIX=""
if command -v brew >/dev/null 2>&1; then
  BREW_PREFIX="$(brew --prefix)"
elif [[ -d /opt/homebrew ]]; then
  BREW_PREFIX="/opt/homebrew"
elif [[ -d /usr/local ]]; then
  BREW_PREFIX="/usr/local"
fi

python3 - "$APP_PATH" "$BREW_PREFIX" "$MAX_MINOS" <<'PY'
import json
import os
import re
import shutil
import stat
import subprocess
import sys
from collections import deque

app_path = sys.argv[1]
brew_prefix = sys.argv[2]
max_minos = sys.argv[3]

macos_dir = os.path.join(app_path, "Contents", "MacOS")
frameworks_dir = os.path.join(app_path, "Contents", "Frameworks")
resources_dir = os.path.join(app_path, "Contents", "Resources")
os.makedirs(frameworks_dir, exist_ok=True)

executables = [
    os.path.join(macos_dir, name)
    for name in sorted(os.listdir(macos_dir))
    if os.path.isfile(os.path.join(macos_dir, name))
]
if not executables:
    raise SystemExit(f"No executables found in {macos_dir}")

LOAD_CMDS = {
    "LC_LOAD_DYLIB",
    "LC_LOAD_WEAK_DYLIB",
    "LC_REEXPORT_DYLIB",
    "LC_LAZY_LOAD_DYLIB",
}


def run(cmd):
    res = subprocess.run(cmd, check=True, text=True, capture_output=True)
    return res.stdout


def parse_macho(path):
    """Return (deps, rpaths) parsed from `otool -l`."""
    out = run(["otool", "-l", path])
    deps = []
    rpaths = []
    current_cmd = None
    for line in out.splitlines():
        s = line.strip()
        if s.startswith("cmd "):
            current_cmd = s.split()[1]
        elif current_cmd in LOAD_CMDS and s.startswith("name "):
            m = re.match(r"name\s+(.+?)\s+\(offset\s+\d+\)$", s)
            if m:
                deps.append(m.group(1))
        elif current_cmd == "LC_RPATH" and s.startswith("path "):
            m = re.match(r"path\s+(.+?)\s+\(offset\s+\d+\)$", s)
            if m:
                rpaths.append(m.group(1))
    return deps, rpaths


def is_system_lib(dep):
    return dep.startswith("/System/Library/") or dep.startswith("/usr/lib/")


def resolve_dep(dep, loader_real_path, loader_rpaths):
    """Resolve a Mach-O dependency reference to an existing absolute file path."""
    loader_dir = os.path.dirname(loader_real_path)
    candidates = []
    if dep.startswith("@loader_path/"):
        rel = dep[len("@loader_path/"):]
        candidates.append(os.path.join(loader_dir, rel))
    elif dep.startswith("@executable_path/"):
        rel = dep[len("@executable_path/"):]
        candidates.append(os.path.join(loader_dir, rel))
    elif dep.startswith("@rpath/"):
        rel = dep[len("@rpath/"):]
        for rp in loader_rpaths:
            if rp.startswith("@loader_path"):
                rp_resolved = rp.replace("@loader_path", loader_dir, 1)
            elif rp.startswith("@executable_path"):
                rp_resolved = rp.replace("@executable_path", macos_dir, 1)
            else:
                rp_resolved = rp
            candidates.append(os.path.join(rp_resolved, rel))
        candidates.append(os.path.join(loader_dir, rel))
        if brew_prefix:
            candidates.append(os.path.join(brew_prefix, "lib", rel))
    else:
        candidates.append(dep)

    for cand in candidates:
        if os.path.exists(cand):
            return os.path.realpath(cand)
    raise SystemExit(
        f"Failed to resolve dependency '{dep}' referenced by '{loader_real_path}' "
        f"(tried: {candidates})"
    )


def find_moltenvk():
    candidates = []
    if brew_prefix:
        candidates.append(os.path.join(brew_prefix, "opt", "molten-vk", "lib", "libMoltenVK.dylib"))
        candidates.append(os.path.join(brew_prefix, "lib", "libMoltenVK.dylib"))
    candidates.extend([
        "/opt/homebrew/opt/molten-vk/lib/libMoltenVK.dylib",
        "/usr/local/opt/molten-vk/lib/libMoltenVK.dylib",
    ])
    for cand in candidates:
        if os.path.exists(cand):
            return os.path.realpath(cand)
    return None


def find_moltenvk_icd():
    candidates = []
    if brew_prefix:
        candidates.append(os.path.join(brew_prefix, "etc", "vulkan", "icd.d", "MoltenVK_icd.json"))
        candidates.append(os.path.join(brew_prefix, "opt", "molten-vk", "etc", "vulkan", "icd.d", "MoltenVK_icd.json"))
    candidates.extend([
        "/opt/homebrew/etc/vulkan/icd.d/MoltenVK_icd.json",
        "/usr/local/etc/vulkan/icd.d/MoltenVK_icd.json",
    ])
    for cand in candidates:
        if os.path.isfile(cand):
            return cand
    return None


# Map canonical source path -> bundled filename inside Contents/Frameworks.
bundled_by_real = {}
real_by_name = {}
# Map target Mach-O path -> list of (old_dep, target_bundled_name) rewrites.
rewrites = {}
# Original rpaths for each Mach-O file we will modify.
rpaths_to_clean = {}

queue = deque()


def ensure_bundled(real_src):
    if real_src in bundled_by_real:
        return bundled_by_real[real_src]
    name = os.path.basename(real_src)
    if name in real_by_name and real_by_name[name] != real_src:
        raise SystemExit(
            f"Basename collision in Contents/Frameworks: {name} from both "
            f"{real_by_name[name]} and {real_src}"
        )
    dst = os.path.join(frameworks_dir, name)
    shutil.copy2(real_src, dst)
    mode = os.stat(dst).st_mode
    os.chmod(dst, mode | stat.S_IWUSR | stat.S_IRUSR | stat.S_IRGRP | stat.S_IROTH)
    bundled_by_real[real_src] = name
    real_by_name[name] = real_src
    queue.append((real_src, dst, False))
    return name


for exe in executables:
    queue.append((os.path.realpath(exe), exe, True))

def drain_queue():
    while queue:
        orig_real, target_path, is_exe = queue.popleft()
        deps, rpaths = parse_macho(orig_real)
        rpaths_to_clean[target_path] = (rpaths, is_exe)
        changes = []
        for dep in deps:
            if is_system_lib(dep):
                continue
            dep_real = resolve_dep(dep, orig_real, rpaths)
            dep_name = ensure_bundled(dep_real)
            new_ref = f"@rpath/{dep_name}" if is_exe else f"@loader_path/{dep_name}"
            if dep != new_ref:
                changes.append((dep, new_ref))
        rewrites[target_path] = changes


drain_queue()

# Only bundle external MoltenVK + Vulkan ICD when a bundled dylib links libvulkan
# dynamically (e.g. Homebrew libmpv). Self-contained MPVKit builds link MoltenVK statically.
needs_vulkan_icd = any(name.startswith("libvulkan") for name in real_by_name)
moltenvk_name = None
if needs_vulkan_icd:
    moltenvk_src = find_moltenvk()
    if moltenvk_src:
        moltenvk_name = ensure_bundled(moltenvk_src)
        drain_queue()

# Apply install_name_tool rewrites to executables and bundled dylibs.
for target_path, changes in rewrites.items():
    rpaths, is_exe = rpaths_to_clean[target_path]
    cmd = ["install_name_tool"]
    if not is_exe:
        cmd.extend(["-id", f"@rpath/{os.path.basename(target_path)}"])
    for rp in rpaths:
        if rp.startswith("/") or (is_exe and rp != "@executable_path/../Frameworks"):
            cmd.extend(["-delete_rpath", rp])
    if is_exe and "@executable_path/../Frameworks" not in rpaths:
        cmd.extend(["-add_rpath", "@executable_path/../Frameworks"])
    seen_old = set()
    for old, new in changes:
        if old in seen_old:
            continue
        seen_old.add(old)
        cmd.extend(["-change", old, new])
    if len(cmd) > 1:
        cmd.append(target_path)
        run(cmd)

# Stage Vulkan ICD manifest pointing at Contents/Frameworks/libMoltenVK.dylib.
if moltenvk_name:
    icd_dir = os.path.join(resources_dir, "vulkan", "icd.d")
    os.makedirs(icd_dir, exist_ok=True)
    icd_src = find_moltenvk_icd()
    if icd_src:
        with open(icd_src, "r", encoding="utf-8") as f:
            icd_data = json.load(f)
    else:
        icd_data = {
            "file_format_version": "1.0.0",
            "ICD": {
                "api_version": "1.4.0",
                "is_portability_driver": True,
            },
        }
    icd_data.setdefault("ICD", {})["library_path"] = f"../../../Frameworks/{moltenvk_name}"
    icd_dst = os.path.join(icd_dir, "MoltenVK_icd.json")
    with open(icd_dst, "w", encoding="utf-8") as f:
        json.dump(icd_data, f, indent=4)
        f.write("\n")

def parse_minos(path):
    """Return all Mach-O minimum macOS versions declared in `otool -l`."""
    out = run(["otool", "-l", path])
    versions = []
    current_cmd = None
    for line in out.splitlines():
        s = line.strip()
        if s.startswith("cmd "):
            current_cmd = s.split()[1]
        elif current_cmd == "LC_BUILD_VERSION" and s.startswith("minos "):
            versions.append(s.split()[1])
        elif current_cmd == "LC_VERSION_MIN_MACOSX" and s.startswith("version "):
            versions.append(s.split()[1])
    return versions


def ver_tuple(v):
    return tuple(int(part) for part in v.strip().split("."))


max_minos_tuple = ver_tuple(max_minos)
highest_seen = (0, 0)

# Strict verification: no /opt/homebrew, /usr/local, unresolved bundle refs, or minos > max_minos.
all_targets = list(executables) + [
    os.path.join(frameworks_dir, name) for name in sorted(real_by_name)
]
errors = []
for path in all_targets:
    otool_l = run(["otool", "-L", path])
    for line in otool_l.splitlines()[1:]:
        dep = line.strip().split(" (compatibility version", 1)[0]
        if dep.startswith("/opt/homebrew") or dep.startswith("/usr/local"):
            errors.append(f"{path}: host library reference remains: {dep}")
        elif dep.startswith("@rpath/"):
            target_file = os.path.join(frameworks_dir, dep[len("@rpath/"):])
            if not os.path.isfile(target_file):
                errors.append(f"{path}: missing @rpath target {dep}")
        elif dep.startswith("@loader_path/"):
            target_file = os.path.join(os.path.dirname(path), dep[len("@loader_path/"):])
            if not os.path.isfile(target_file):
                errors.append(f"{path}: missing @loader_path target {dep}")
        elif not is_system_lib(dep):
            errors.append(f"{path}: unexpected non-system dependency: {dep}")

    _, rpaths = parse_macho(path)
    for rp in rpaths:
        if rp.startswith("/opt/homebrew") or rp.startswith("/usr/local"):
            errors.append(f"{path}: host LC_RPATH remains: {rp}")

    minos_list = parse_minos(path)
    if not minos_list:
        errors.append(f"{path}: missing LC_BUILD_VERSION / LC_VERSION_MIN_MACOSX")
    for m in minos_list:
        mt = ver_tuple(m)
        if mt > highest_seen:
            highest_seen = mt
        if mt > max_minos_tuple:
            errors.append(
                f"{path}: minos {m} exceeds target macOS {max_minos} (would fail to launch on macOS {max_minos})"
            )

if moltenvk_name:
    icd_dst = os.path.join(resources_dir, "vulkan", "icd.d", "MoltenVK_icd.json")
    with open(icd_dst, "r", encoding="utf-8") as f:
        lib_rel = json.load(f)["ICD"]["library_path"]
    resolved_icd_lib = os.path.normpath(os.path.join(os.path.dirname(icd_dst), lib_rel))
    if not os.path.isfile(resolved_icd_lib):
        errors.append(f"MoltenVK ICD points to missing library: {resolved_icd_lib}")

if errors:
    raise SystemExit("Bundle verification failed:\n" + "\n".join(errors))

highest_str = ".".join(str(x) for x in highest_seen)
print(
    f"Bundled {len(real_by_name)} dylib(s) into {frameworks_dir} "
    f"(max minos={highest_str} <= {max_minos})"
    + (f" (including {moltenvk_name} + Vulkan ICD)" if moltenvk_name else "")
)
PY

# Ad-hoc sign every bundled dylib first, then the full .app bundle.
while IFS= read -r -d '' dylib; do
  codesign --force --sign - "$dylib"
done < <(find "${APP_PATH}/Contents/Frameworks" -maxdepth 1 -name '*.dylib' -print0)

codesign --force --deep --sign - "$APP_PATH"
codesign --verify --deep --strict "$APP_PATH"
echo "Ad-hoc signed and verified ${APP_PATH}"

if [[ -n "$DMG_DIR" ]]; then
  VERSION="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "${APP_PATH}/Contents/Info.plist")"
  ARCH="$(uname -m)"
  if [[ "$ARCH" == "arm64" ]]; then
    ARCH="aarch64"
  fi
  mkdir -p "$DMG_DIR"
  DMG_PATH="${DMG_DIR}/Zoet_${VERSION}_${ARCH}.dmg"
fi

if [[ -n "$DMG_PATH" ]]; then
  mkdir -p "$(dirname "$DMG_PATH")"
  STAGE="$(mktemp -d "${TMPDIR:-/tmp}/zoet-dmg.XXXXXX")"
  trap 'rm -rf "$STAGE"' EXIT
  ditto "$APP_PATH" "${STAGE}/$(basename "$APP_PATH")"
  ln -s /Applications "${STAGE}/Applications"
  rm -f "$DMG_PATH"
  hdiutil create -volname "Zoet" -srcfolder "$STAGE" -ov -format UDZO "$DMG_PATH"
  echo "Created ${DMG_PATH}"
fi
