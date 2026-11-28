/**
 * WebDAV URL normalization, UTF-8 path encoding/decoding, breadcrumb derivation,
 * and UTF-8 safe HTTP Basic Auth header encoding.
 */

export function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return "";
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return "";
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  return `${parsed.origin}${cleanPath}`;
}

export function normalizeDavPath(raw: string | undefined): string {
  const trimmed = (raw ?? "").trim().replace(/\\/g, "/");
  if (!trimmed || trimmed === "/") return "/";
  const parts = trimmed.split("/").filter((seg) => seg.length > 0 && seg !== ".");
  const resolved: string[] = [];
  for (const seg of parts) {
    if (seg === "..") {
      resolved.pop();
    } else {
      resolved.push(seg);
    }
  }
  return resolved.length === 0 ? "/" : `/${resolved.join("/")}`;
}

export function safeDecodeSegment(segment: string): string {
  if (!segment.includes("%")) return segment;
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function decodePathname(rawPathname: string): string {
  const clean = rawPathname.replace(/\\/g, "/");
  const segments = clean
    .split("/")
    .filter((seg) => seg.length > 0)
    .map(safeDecodeSegment);
  return segments.length === 0 ? "/" : `/${segments.join("/")}`;
}

export function encodePathSegments(logicalPath: string): string {
  const norm = normalizeDavPath(logicalPath);
  if (norm === "/") return "/";
  return (
    "/" +
    norm
      .slice(1)
      .split("/")
      .map((seg) => encodeURIComponent(seg))
      .join("/")
  );
}

/**
 * Joins a server `baseUrl` (which may include a mount prefix such as `/dav` or
 * `/remote.php/dav/files/alice`) with a decoded `logicalPath` relative to `baseUrl`.
 */
export function buildWebDavUrl(baseUrl: string, logicalPath: string, isDir = false): string {
  const cleanBase = normalizeBaseUrl(baseUrl);
  if (!cleanBase) {
    throw new Error("Invalid WebDAV server URL");
  }
  const parsed = new URL(cleanBase);
  const basePrefix = parsed.pathname.replace(/\/+$/, "");
  const encodedRel = encodePathSegments(logicalPath);

  let pathname: string;
  if (!basePrefix) {
    pathname = encodedRel;
  } else if (encodedRel === "/") {
    pathname = `${basePrefix}/`;
  } else {
    pathname = `${basePrefix}${encodedRel}`;
  }

  if (isDir && !pathname.endsWith("/")) {
    pathname = `${pathname}/`;
  }

  return `${parsed.origin}${pathname}`;
}

/**
 * Converts a WebDAV `<href>` value (absolute URL or server-relative path, encoded or raw UTF-8)
 * into a normalized decoded logical path relative to `baseUrl`.
 */
export function hrefToLogicalPath(rawHref: string, baseUrl: string): string {
  const trimmed = rawHref.trim();
  if (!trimmed) return "/";

  let rawPath: string;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      rawPath = new URL(trimmed).pathname;
    } catch {
      rawPath = trimmed;
    }
  } else {
    const qIdx = trimmed.search(/[?#]/);
    rawPath = qIdx === -1 ? trimmed : trimmed.slice(0, qIdx);
  }

  const decodedHrefPath = decodePathname(rawPath);
  const parsedBase = new URL(normalizeBaseUrl(baseUrl));
  const decodedBasePrefix = decodePathname(parsedBase.pathname);

  if (decodedBasePrefix !== "/") {
    if (decodedHrefPath === decodedBasePrefix) {
      return "/";
    }
    if (decodedHrefPath.startsWith(`${decodedBasePrefix}/`)) {
      return normalizeDavPath(decodedHrefPath.slice(decodedBasePrefix.length));
    }
  }

  return decodedHrefPath;
}

export function getDirPath(logicalPath: string): string {
  const norm = normalizeDavPath(logicalPath);
  if (norm === "/") return "/";
  const idx = norm.lastIndexOf("/");
  return idx <= 0 ? "/" : norm.slice(0, idx);
}

export function getBaseName(logicalPath: string): string {
  const norm = normalizeDavPath(logicalPath);
  if (norm === "/") return "";
  const idx = norm.lastIndexOf("/");
  return idx === -1 ? norm : norm.slice(idx + 1);
}

export function getParentPath(logicalPath: string, rootPath: string): string | null {
  const norm = normalizeDavPath(logicalPath);
  const normRoot = normalizeDavPath(rootPath);
  if (norm === normRoot) return null;
  if (normRoot !== "/" && !norm.startsWith(`${normRoot}/`)) {
    return normRoot;
  }
  const parent = getDirPath(norm);
  if (normRoot !== "/" && parent !== normRoot && !parent.startsWith(`${normRoot}/`)) {
    return normRoot;
  }
  return parent;
}

export interface BreadcrumbSegment {
  label: string;
  path: string;
}

export function getBreadcrumbs(
  logicalPath: string,
  rootPath: string,
  rootLabel: string,
): BreadcrumbSegment[] {
  const normRoot = normalizeDavPath(rootPath);
  const norm = normalizeDavPath(logicalPath);
  const crumbs: BreadcrumbSegment[] = [{ label: rootLabel, path: normRoot }];

  let rel = "";
  if (normRoot === "/") {
    rel = norm === "/" ? "" : norm.slice(1);
  } else if (norm.startsWith(`${normRoot}/`)) {
    rel = norm.slice(normRoot.length + 1);
  } else if (norm !== normRoot) {
    rel = norm === "/" ? "" : norm.slice(1);
  }

  if (!rel) return crumbs;

  const segments = rel.split("/").filter(Boolean);
  let acc = normRoot === "/" ? "" : normRoot;
  for (const seg of segments) {
    acc = `${acc}/${seg}`;
    crumbs.push({ label: seg, path: acc });
  }
  return crumbs;
}

export function formatHostLabel(serverUrl: string): string {
  try {
    const parsed = new URL(serverUrl);
    return parsed.host;
  } catch {
    return serverUrl;
  }
}

export function encodeBase64Utf8(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const TABLE = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += TABLE[(triple >> 18) & 0x3f];
    out += TABLE[(triple >> 12) & 0x3f];
    out += i + 1 < bytes.length ? TABLE[(triple >> 6) & 0x3f] : "=";
    out += i + 2 < bytes.length ? TABLE[triple & 0x3f] : "=";
  }
  return out;
}

export function buildBasicAuthHeader(username: string, password: string): string | undefined {
  if (!username && !password) return undefined;
  return `Basic ${encodeBase64Utf8(`${username}:${password}`)}`;
}
