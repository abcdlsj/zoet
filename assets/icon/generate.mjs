/**
 * Builds the Zoet app icon SVGs and renders all desktop Tauri platform icon assets.
 *
 * Shared family language with hark and kip:
 *   - macOS body: 824x824 superellipse (n=5) on a 1024 canvas, 100 px safe margin
 *   - one monochrome glyph on obsidian #141416, nothing else on the plate
 *   - golden-ratio (phi) proportions, -8 deg counter-clockwise cant, top-left lighting
 *   - machined warm-silver metal variant for >= 44 px, flat #FAF9F6 below that
 *
 * Glyph: a right-pointing play prism cleanly divided by a zoetrope shutter slit
 * into two phi-proportioned slabs (trailing frame + leading play head).
 *
 * Usage:
 *   node assets/icon/generate.mjs             # generate SVGs + render all platform icons
 *   node assets/icon/generate.mjs --svg-only  # regenerate source SVGs and favicon only
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// ---- Tunables -------------------------------------------------------------
const C = 512; // canvas center
const PLATE_A = 412; // superellipse half-size => 100 px safe margin
const PLATE_N = 5;
const PLATE_FILL = "#141416";
const PAPER = "#FAF9F6";
const PHI = (1 + Math.sqrt(5)) / 2;

const RADIUS = 316; // circumradius of the play triangle on the 1024 canvas
const OPTICAL_SHIFT = -0.14; // circumcenter X offset (in R) to balance visual mass
const TILT_DEG = -8; // counter-clockwise shutter cant, matching hark
const SPLIT_FRAC = 1 - 1 / PHI; // golden-ratio split across triangle horizontal span
const GAP_LARGE = 52; // shutter slit width for >= 44 px metal icon
const GAP_FLAT = 58; // slightly wider slit for 32 px flat icon
const FILLET_RADIUS = 24; // uniform circular corner fillet radius for machined slabs
const FILLET_SMALL = 28; // slightly fuller corner radius for 16 px solid play mark
// ---------------------------------------------------------------------------

const iconSourceDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(iconSourceDir, "..", "..");
const tauriIconsDir = join(repoRoot, "apps", "desktop", "src-tauri", "icons");
const webPublicDir = join(repoRoot, "apps", "desktop", "public");
const svgOnly = process.argv.includes("--svg-only");

const fmt = (n) => n.toFixed(2);
const pt = ([x, y]) => `${fmt(x)} ${fmt(y)}`;

/** macOS body: 824x824 superellipse (n=5) centered on the canvas, 100 px safe margin. */
function squircle(steps = 720, digits = 2) {
  const pts = [];
  for (let i = 0; i < steps; i++) {
    const t = (i / steps) * 2 * Math.PI;
    const ct = Math.cos(t);
    const st = Math.sin(t);
    const x = C + PLATE_A * Math.sign(ct) * Math.abs(ct) ** (2 / PLATE_N);
    const y = C + PLATE_A * Math.sign(st) * Math.abs(st) ** (2 / PLATE_N);
    pts.push(`${x.toFixed(digits)} ${y.toFixed(digits)}`);
  }
  return `M${pts.join("L")}Z`;
}

/** Clips a convex polygon against the half-plane (p - origin) . normal >= 0. */
function clipHalfPlane(poly, origin, normal) {
  const dot = (p) => (p[0] - origin[0]) * normal[0] + (p[1] - origin[1]) * normal[1];
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const da = dot(a);
    const db = dot(b);
    if (da >= 0) out.push(a);
    if ((da >= 0) !== (db >= 0)) {
      const t = da / (da - db);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}

/**
 * Rounds every corner of a clockwise convex polygon with a true constant
 * circular fillet radius (using SVG elliptical arcs), clamping safely on short edges.
 */
function filletedPolygon(pts, radius) {
  const n = pts.length;
  const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const unit = (from, to) => {
    const d = dist(from, to);
    return [(to[0] - from[0]) / d, (to[1] - from[1]) / d, d];
  };

  const corners = [];
  for (let i = 0; i < n; i++) {
    const prev = pts[(i + n - 1) % n];
    const curr = pts[i];
    const next = pts[(i + 1) % n];
    const [u1x, u1y, d1] = unit(curr, prev);
    const [u2x, u2y, d2] = unit(curr, next);
    const cosTheta = Math.max(-1, Math.min(1, u1x * u2x + u1y * u2y));
    const halfTheta = Math.acos(cosTheta) / 2;
    const tanHalf = Math.tan(halfTheta);
    const maxTangent = Math.min(d1, d2) * 0.44;
    const tangent = Math.min(radius / tanHalf, maxTangent);
    const actualR = tangent * tanHalf;
    // Cross product determines arc sweep direction in SVG Y-down coordinates.
    const cross = u1x * u2y - u1y * u2x;
    const sweep = cross < 0 ? 1 : 0;
    corners.push({
      p1: [curr[0] + u1x * tangent, curr[1] + u1y * tangent],
      p2: [curr[0] + u2x * tangent, curr[1] + u2y * tangent],
      r: actualR,
      sweep,
    });
  }

  let d = `M${pt(corners[0].p1)}`;
  for (let i = 0; i < n; i++) {
    const c = corners[i];
    const next = corners[(i + 1) % n];
    d += `A${fmt(c.r)} ${fmt(c.r)} 0 0 ${c.sweep} ${pt(c.p2)}L${pt(next.p1)}`;
  }
  return `${d}Z`;
}

function buildGeometry(gap) {
  const cx = C + RADIUS * OPTICAL_SHIFT;
  const cy = C;
  const angles = [-120, 0, 120].map((a) => (a * Math.PI) / 180);
  // Clockwise order in SVG Y-down coordinates: top-left -> right apex -> bottom-left.
  const tri = angles.map((a) => [cx + RADIUS * Math.cos(a), cy + RADIUS * Math.sin(a)]);

  const minX = tri[0][0];
  const maxX = tri[1][0];
  const cutX = minX + (maxX - minX) * SPLIT_FRAC;
  const rad = (TILT_DEG * Math.PI) / 180;
  const nx = Math.cos(rad);
  const ny = Math.sin(rad);

  const leftPoly = clipHalfPlane(tri, [cutX - (gap / 2) * nx, cy - (gap / 2) * ny], [-nx, -ny]);
  const rightPoly = clipHalfPlane(tri, [cutX + (gap / 2) * nx, cy + (gap / 2) * ny], [nx, ny]);

  return {
    left: filletedPolygon(leftPoly, FILLET_RADIUS),
    right: filletedPolygon(rightPoly, FILLET_RADIUS),
    solid: filletedPolygon(tri, FILLET_SMALL),
  };
}

const SQ = squircle(720, 2);
const wrapSvg = (body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <!-- Generated by assets/icon/generate.mjs; edit the script, not this file. -->
  <path d="${SQ}" fill="${PLATE_FILL}"/>
${body}
</svg>
`;

const large = buildGeometry(GAP_LARGE);
const flat = buildGeometry(GAP_FLAT);

const metalSvg = wrapSvg(`  <defs>
    <linearGradient id="slab-0" x1="0.15" y1="0" x2="0.85" y2="1"><stop offset="0" stop-color="#FFFFFF"/><stop offset="1" stop-color="#B0ABA1"/></linearGradient>
    <linearGradient id="slab-1" x1="0.15" y1="0" x2="0.85" y2="1"><stop offset="0" stop-color="#FFFFFF"/><stop offset="1" stop-color="#EFECE5"/></linearGradient>
    <filter id="lift" x="-25%" y="-25%" width="150%" height="160%">
      <feDropShadow dx="0" dy="18" stdDeviation="22" flood-color="#000" flood-opacity="0.65"/>
    </filter>
  </defs>
  <g filter="url(#lift)">
    <path d="${large.left}" fill="url(#slab-0)"/>
    <path d="${large.right}" fill="url(#slab-1)"/>
  </g>`);

const flatSvg = wrapSvg(`  <path d="${flat.left}" fill="${PAPER}"/>
  <path d="${flat.right}" fill="${PAPER}"/>`);

const smallSvg = wrapSvg(`  <path d="${large.solid}" fill="${PAPER}"/>`);

mkdirSync(iconSourceDir, { recursive: true });
mkdirSync(webPublicDir, { recursive: true });

const metalSvgPath = join(iconSourceDir, "appicon.svg");
const flatSvgPath = join(iconSourceDir, "appicon-flat.svg");
const smallSvgPath = join(iconSourceDir, "appicon-small.svg");
const faviconPath = join(webPublicDir, "favicon.svg");

writeFileSync(metalSvgPath, metalSvg);
writeFileSync(flatSvgPath, flatSvg);
writeFileSync(smallSvgPath, smallSvg);
writeFileSync(faviconPath, smallSvg);

console.log(
  "Generated SVGs: assets/icon/appicon.svg, assets/icon/appicon-flat.svg, assets/icon/appicon-small.svg, apps/desktop/public/favicon.svg",
);

if (svgOnly) {
  process.exit(0);
}

// ---- Platform icon rasterization ------------------------------------------
function svgForSize(size) {
  if (size <= 16) return smallSvgPath;
  if (size <= 32) return flatSvgPath;
  return metalSvgPath;
}

function renderPng(size) {
  const res = spawnSync("rsvg-convert", ["-w", String(size), "-h", String(size), svgForSize(size)], {
    maxBuffer: 32 * 1024 * 1024,
  });
  if (res.error) {
    throw new Error(
      `Failed to run rsvg-convert (${res.error.message}). Install librsvg (e.g. \`brew install librsvg\`).`,
    );
  }
  if (res.status !== 0) {
    throw new Error(`rsvg-convert failed for ${size}px: ${res.stderr.toString("utf8")}`);
  }
  return res.stdout;
}

function writeIco(outPath, sizes) {
  const images = sizes.map((size) => ({ size, data: renderPng(size) }));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);

  const entries = [];
  let offset = 6 + images.length * 16;
  for (const image of images) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(image.size >= 256 ? 0 : image.size, 0);
    entry.writeUInt8(image.size >= 256 ? 0 : image.size, 1);
    entry.writeUInt8(0, 2);
    entry.writeUInt8(0, 3);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(image.data.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += image.data.length;
  }

  writeFileSync(outPath, Buffer.concat([header, ...entries, ...images.map((i) => i.data)]));
}

mkdirSync(tauriIconsDir, { recursive: true });

// Standard Tauri v2 desktop PNG outputs (including Windows Appx tiles)
const pngOutputs = [
  ["32x32.png", 32],
  ["64x64.png", 64],
  ["128x128.png", 128],
  ["128x128@2x.png", 256],
  ["icon.png", 1024],
  ["StoreLogo.png", 50],
  ["Square30x30Logo.png", 30],
  ["Square44x44Logo.png", 44],
  ["Square71x71Logo.png", 71],
  ["Square89x89Logo.png", 89],
  ["Square107x107Logo.png", 107],
  ["Square142x142Logo.png", 142],
  ["Square150x150Logo.png", 150],
  ["Square284x284Logo.png", 284],
  ["Square310x310Logo.png", 310],
];

for (const [filename, size] of pngOutputs) {
  writeFileSync(join(tauriIconsDir, filename), renderPng(size));
}

// Windows ICO (optical variants: 16 solid, 24/32 flat, 48-256 metal)
writeIco(join(tauriIconsDir, "icon.ico"), [16, 24, 32, 48, 64, 128, 256]);

// macOS ICNS via iconutil (optical variants: 16 solid, 32 flat, 64-1024 metal)
const tmpRoot = mkdtempSync(join(tmpdir(), "zoet-icon-"));
const iconsetDir = join(tmpRoot, "icon.iconset");
mkdirSync(iconsetDir, { recursive: true });
try {
  const icnsSlots = [
    ["icon_16x16.png", 16],
    ["icon_16x16@2x.png", 32],
    ["icon_32x32.png", 32],
    ["icon_32x32@2x.png", 64],
    ["icon_128x128.png", 128],
    ["icon_128x128@2x.png", 256],
    ["icon_256x256.png", 256],
    ["icon_256x256@2x.png", 512],
    ["icon_512x512.png", 512],
    ["icon_512x512@2x.png", 1024],
  ];
  for (const [name, size] of icnsSlots) {
    writeFileSync(join(iconsetDir, name), renderPng(size));
  }
  const icnsOut = join(tauriIconsDir, "icon.icns");
  const iconutil = spawnSync("iconutil", ["-c", "icns", iconsetDir, "-o", icnsOut]);
  if (iconutil.error || iconutil.status !== 0) {
    throw new Error(
      `Failed to generate icon.icns via iconutil (${iconutil.error?.message ?? iconutil.stderr.toString("utf8")}).`,
    );
  }
} finally {
  rmSync(tmpRoot, { recursive: true, force: true });
}

console.log("Rendered Tauri platform icons into apps/desktop/src-tauri/icons/");
