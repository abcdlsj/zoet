/**
 * Strict allowlist HTML sanitizer for untrusted RSS/Atom show notes.
 * Strips scripts, styles, iframes, event handlers, and unsafe URI schemes
 * while preserving readable links, lists, headings, and inline emphasis.
 */

import { decodeXmlEntities, escapeXml } from "./xml.ts";

const ALLOWED_TAGS = new Set([
  "p",
  "br",
  "a",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "ul",
  "ol",
  "li",
  "blockquote",
  "code",
  "pre",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "span",
  "div",
]);

const VOID_TAGS = new Set(["br", "hr"]);

const STRIP_CONTENT_TAGS = new Set([
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "svg",
  "math",
  "noscript",
  "template",
]);

function sanitizeHref(raw: string): string | null {
  const cleaned = decodeXmlEntities(raw).trim();
  if (!cleaned) return null;
  // Strip control characters/whitespace before checking scheme.
  const compact = cleaned.replace(/[\u0000-\u0020]+/g, "").toLowerCase();
  if (
    compact.startsWith("http://") ||
    compact.startsWith("https://") ||
    compact.startsWith("mailto:")
  ) {
    return cleaned;
  }
  return null;
}

export function sanitizeShowNotesHtml(raw: string): string {
  if (!raw || !raw.trim()) return "";

  // Remove dangerous elements along with their inner bodies first.
  let html = raw;
  for (const tag of STRIP_CONTENT_TAGS) {
    const blockRe = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, "gi");
    const selfRe = new RegExp(`<${tag}\\b[^>]*\\/?>`, "gi");
    html = html.replace(blockRe, "").replace(selfRe, "");
  }

  // Strip HTML comments.
  html = html.replace(/<!--[\s\S]*?-->/g, "");

  // If the input looks like plain text (no tags), convert newlines to paragraphs cleanly.
  if (!/<[a-z!/]/i.test(html)) {
    return plainTextToHtml(html);
  }

  // Rebuild tag-by-tag against the strict allowlist.
  const out: string[] = [];
  const openStack: string[] = [];
  const tokenRe = /<(\/?)([a-zA-Z][\w:-]*)((?:\s+[^>"']*(?:"[^"]*"|'[^']*')?)*)\s*(\/?)>/g;

  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(html)) !== null) {
    if (match.index > lastIdx) {
      out.push(escapeXml(decodeXmlEntities(html.slice(lastIdx, match.index))));
    }
    lastIdx = tokenRe.lastIndex;

    const isClosing = match[1] === "/";
    const tagName = match[2].toLowerCase();
    const rawAttrs = match[3] ?? "";
    const isSelfClosing = match[4] === "/";

    if (!ALLOWED_TAGS.has(tagName)) {
      continue;
    }

    if (isClosing) {
      const idx = openStack.lastIndexOf(tagName);
      if (idx !== -1) {
        for (let k = openStack.length - 1; k >= idx; k--) {
          out.push(`</${openStack[k]}>`);
        }
        openStack.length = idx;
      }
      continue;
    }

    if (VOID_TAGS.has(tagName)) {
      out.push(`<${tagName} />`);
      continue;
    }

    if (tagName === "a") {
      const hrefMatch = rawAttrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i);
      const rawHref = hrefMatch ? (hrefMatch[1] ?? hrefMatch[2] ?? hrefMatch[3] ?? "") : "";
      const safeHref = sanitizeHref(rawHref);
      if (safeHref) {
        out.push(`<a href="${escapeXml(safeHref)}" target="_blank" rel="noopener noreferrer">`);
        if (!isSelfClosing) openStack.push("a");
        else out.push("</a>");
      } else {
        out.push("<span>");
        if (!isSelfClosing) openStack.push("span");
        else out.push("</span>");
      }
      continue;
    }

    out.push(`<${tagName}>`);
    if (!isSelfClosing) {
      openStack.push(tagName);
    } else {
      out.push(`</${tagName}>`);
    }
  }

  if (lastIdx < html.length) {
    out.push(escapeXml(decodeXmlEntities(html.slice(lastIdx))));
  }

  for (let k = openStack.length - 1; k >= 0; k--) {
    out.push(`</${openStack[k]}>`);
  }

  return out.join("").trim();
}

function plainTextToHtml(text: string): string {
  const paragraphs = text
    .trim()
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);
  if (paragraphs.length === 0) return "";
  return paragraphs
    .map((p) => {
      const escaped = escapeXml(p).replace(
        /(https?:\/\/[^\s<]+)/g,
        '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>',
      );
      return `<p>${escaped.replace(/\n/g, "<br />")}</p>`;
    })
    .join("");
}

/** Strips HTML tags to produce a clean single-line summary snippet. */
export function htmlToPlainText(raw: string): string {
  if (!raw) return "";
  return decodeXmlEntities(
    raw
      .replace(/<(script|style|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
      .replace(/<br\s*\/?>/gi, " ")
      .replace(/<\/(p|div|li|h[1-6]|blockquote)>/gi, " ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim();
}
