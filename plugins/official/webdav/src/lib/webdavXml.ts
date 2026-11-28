import type { SortMode, WebDavEntry, WebDavEntryKind } from "../types.ts";
import {
  buildWebDavUrl,
  getBaseName,
  getDirPath,
  hrefToLogicalPath,
  normalizeDavPath,
} from "./url.ts";
import { childLocalText, findChildLocal, findChildrenLocal, parseXml, type XmlNode } from "./xml.ts";

export const VIDEO_EXTENSIONS = new Set([
  "mp4",
  "mkv",
  "mov",
  "webm",
  "avi",
  "m4v",
  "ts",
  "m2ts",
  "flv",
  "wmv",
  "mpg",
  "mpeg",
]);

export const SUBTITLE_EXTENSIONS = new Set(["srt", "ass", "ssa", "vtt"]);

export function getExtension(filename: string): string {
  const dot = filename.lastIndexOf(".");
  if (dot <= 0 || dot === filename.length - 1) return "";
  return filename.slice(dot + 1).toLowerCase();
}

export function classifyEntryKind(name: string, isDir: boolean): WebDavEntryKind {
  if (isDir) return "dir";
  const ext = getExtension(name);
  if (VIDEO_EXTENSIONS.has(ext)) return "video";
  if (SUBTITLE_EXTENSIONS.has(ext)) return "subtitle";
  return "other";
}

function isOkPropstat(propstat: XmlNode): boolean {
  const status = childLocalText(propstat, "status");
  if (!status) return true;
  return /\b2\d\d\b/.test(status);
}

function extractProperties(responseNode: XmlNode): {
  isCollection: boolean;
  hasResourceType: boolean;
  displayName: string;
  contentLength: number | null;
  lastModified: number;
  contentType: string;
} {
  const propstats = findChildrenLocal(responseNode, "propstat");
  const okPropstats = propstats.filter(isOkPropstat);
  const targets = okPropstats.length > 0 ? okPropstats : propstats.slice(0, 1);

  let isCollection = false;
  let hasResourceType = false;
  let displayName = "";
  let contentLength: number | null = null;
  let lastModified = 0;
  let contentType = "";

  for (const ps of targets) {
    const prop = findChildLocal(ps, "prop");
    if (!prop) continue;

    const rt = findChildLocal(prop, "resourcetype");
    if (rt) {
      hasResourceType = true;
      if (findChildLocal(rt, "collection")) {
        isCollection = true;
      }
    }

    if (!displayName) {
      displayName = childLocalText(prop, "displayname");
    }

    if (contentLength === null) {
      const lenStr = childLocalText(prop, "getcontentlength");
      if (lenStr) {
        const parsed = Number.parseInt(lenStr, 10);
        if (Number.isFinite(parsed) && parsed >= 0) {
          contentLength = parsed;
        }
      }
    }

    if (lastModified === 0) {
      const modStr =
        childLocalText(prop, "getlastmodified") || childLocalText(prop, "creationdate");
      if (modStr) {
        const ts = Date.parse(modStr);
        if (Number.isFinite(ts) && ts > 0) {
          lastModified = ts;
        }
      }
    }

    if (!contentType) {
      contentType = childLocalText(prop, "getcontenttype");
    }
  }

  return {
    isCollection,
    hasResourceType,
    displayName,
    contentLength,
    lastModified,
    contentType,
  };
}

/**
 * Parses an RFC 4918 `PROPFIND` `207 Multi-Status` XML body into normalized `WebDavEntry` items.
 * Handles arbitrary XML namespace prefixes (`D:`, `d:`, `DAV:`, `lp1:`, or unprefixed),
 * UTF-8 percent-encoded paths, and reliably excludes the requested directory itself.
 */
export function parsePropfindXml(
  xml: string,
  baseUrl: string,
  requestedDirPath: string,
): WebDavEntry[] {
  const root = parseXml(xml);
  if (!root) return [];

  const multistatus =
    root.local === "multistatus" ? root : findChildLocal(root, "multistatus");
  if (!multistatus) return [];

  const normRequested = normalizeDavPath(requestedDirPath);
  const responses = findChildrenLocal(multistatus, "response");
  const seenPaths = new Set<string>();
  const entries: WebDavEntry[] = [];

  for (const res of responses) {
    const rawHref = childLocalText(res, "href");
    if (!rawHref) continue;

    const logicalPath = hrefToLogicalPath(rawHref, baseUrl);
    if (logicalPath === normRequested) {
      // Skip self-entry representing the queried directory.
      continue;
    }
    if (seenPaths.has(logicalPath)) continue;
    seenPaths.add(logicalPath);

    const props = extractProperties(res);
    const hrefEndsWithSlash = rawHref.trim().split(/[?#]/)[0].endsWith("/");
    const isDir =
      props.isCollection ||
      (!props.hasResourceType && hrefEndsWithSlash && props.contentLength === null) ||
      props.contentType.toLowerCase() === "httpd/unix-directory";

    const nameFromPath = getBaseName(logicalPath);
    const name = nameFromPath || props.displayName;
    if (!name) continue;

    const kind = classifyEntryKind(name, isDir);
    const ext = isDir ? "" : getExtension(name);
    const url = buildWebDavUrl(baseUrl, logicalPath, isDir);

    entries.push({
      path: logicalPath,
      dirPath: getDirPath(logicalPath),
      name,
      url,
      kind,
      isDir,
      ext,
      sizeBytes: isDir ? 0 : (props.contentLength ?? 0),
      modifiedAt: props.lastModified,
      contentType: props.contentType || undefined,
    });
  }

  return entries;
}

const naturalCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

export function sortWebDavEntries(entries: WebDavEntry[], mode: SortMode = "name"): WebDavEntry[] {
  return [...entries].sort((a, b) => {
    // Directories always come first.
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;

    if (mode === "modified") {
      if (a.modifiedAt !== b.modifiedAt) return b.modifiedAt - a.modifiedAt;
    } else if (mode === "size" && !a.isDir && !b.isDir) {
      if (a.sizeBytes !== b.sizeBytes) return b.sizeBytes - a.sizeBytes;
    }

    return naturalCollator.compare(a.name, b.name);
  });
}
