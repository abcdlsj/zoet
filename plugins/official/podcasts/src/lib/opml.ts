import type { OpmlEntry, PodcastShow } from "../types.ts";
import { escapeXml, findChild, parseXml, type XmlNode } from "./xml.ts";

export function normalizeFeedUrl(raw: string): string {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return "";
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    return parsed.toString();
  } catch {
    return "";
  }
}

/**
 * Parses OPML 1.0/2.0 documents, traversing nested category `<outline>` groups
 * and deduplicating subscriptions by normalized `xmlUrl`.
 */
export function parseOpml(xml: string): OpmlEntry[] {
  const root = parseXml(xml);
  if (!root || root.local !== "opml") {
    throw new Error("Invalid OPML document: missing <opml> root element");
  }
  const body = findChild(root, "body") ?? root;
  const entries: OpmlEntry[] = [];
  const seen = new Set<string>();

  const walk = (node: XmlNode, category?: string) => {
    for (const child of node.children) {
      if (child.local !== "outline") continue;
      const xmlUrlRaw = child.attrs.xmlurl || child.attrs.url || "";
      const normalized = normalizeFeedUrl(xmlUrlRaw);
      const label = (child.attrs.title || child.attrs.text || "").trim();

      if (normalized) {
        if (!seen.has(normalized)) {
          seen.add(normalized);
          entries.push({
            feedUrl: normalized,
            title: label || normalized,
            htmlUrl: child.attrs.htmlurl?.trim() || undefined,
            category,
          });
        }
      }

      if (child.children.length > 0) {
        walk(child, !normalized && label ? label : category);
      }
    }
  };

  walk(body);
  return entries;
}

/** Exports subscribed shows into a valid UTF-8 OPML 2.0 XML document. */
export function exportOpml(
  shows: Array<Pick<PodcastShow, "feedUrl" | "title" | "link">>,
  title = "Zoet Podcast Subscriptions",
): string {
  const now = new Date().toUTCString();
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    "  <head>",
    `    <title>${escapeXml(title)}</title>`,
    `    <dateCreated>${escapeXml(now)}</dateCreated>`,
    "  </head>",
    "  <body>",
  ];

  for (const show of shows) {
    const text = escapeXml(show.title || show.feedUrl);
    const xmlUrl = escapeXml(show.feedUrl);
    const htmlAttr = show.link ? ` htmlUrl="${escapeXml(show.link)}"` : "";
    lines.push(
      `    <outline type="rss" text="${text}" title="${text}" xmlUrl="${xmlUrl}"${htmlAttr} />`,
    );
  }

  lines.push("  </body>", "</opml>");
  return lines.join("\n");
}
