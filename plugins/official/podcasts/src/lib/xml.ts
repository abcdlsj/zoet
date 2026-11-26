/**
 * Lightweight, zero-dependency XML parser for RSS, Atom, Podcast Namespace,
 * Podlove Chapters, and OPML documents. Runs identically in browsers and Node tests.
 */

export interface XmlNode {
  tag: string;
  /** Lowercased local name without namespace prefix (e.g. `itunes:image` -> `image`). */
  local: string;
  /** Lowercased namespace prefix if present (e.g. `itunes:image` -> `itunes`). */
  prefix: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
  mdash: "\u2014",
  ndash: "\u2013",
  hellip: "\u2026",
  lsquo: "\u2018",
  rsquo: "\u2019",
  ldquo: "\u201c",
  rdquo: "\u201d",
  copy: "\u00a9",
};

export function decodeXmlEntities(input: string): string {
  if (!input || !input.includes("&")) return input;
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]+);/g, (full, body: string) => {
    if (body.startsWith("#x") || body.startsWith("#X")) {
      const code = Number.parseInt(body.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : full;
    }
    if (body.startsWith("#")) {
      const code = Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : full;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? full;
  });
}

export function escapeXml(input: string): string {
  return String(input ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function splitTagName(raw: string): { tag: string; prefix: string; local: string } {
  const lowered = raw.toLowerCase();
  const colon = lowered.indexOf(":");
  if (colon === -1) {
    return { tag: lowered, prefix: "", local: lowered };
  }
  return {
    tag: lowered,
    prefix: lowered.slice(0, colon),
    local: lowered.slice(colon + 1),
  };
}

function parseAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([a-zA-Z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let match: RegExpExecArray | null;
  while ((match = attrRe.exec(raw)) !== null) {
    const key = match[1].toLowerCase();
    const val = match[2] ?? match[3] ?? match[4] ?? "";
    attrs[key] = decodeXmlEntities(val);
  }
  return attrs;
}

/**
 * Parses an XML string into a root `XmlNode` (or `null` if no element was found).
 * Tolerates XML declarations, DOCTYPE, comments, CDATA blocks, and minor unclosed tags.
 */
export function parseXml(source: string): XmlNode | null {
  const xml = source.replace(/^\uFEFF/, "");
  const root: XmlNode = {
    tag: "#root",
    prefix: "",
    local: "#root",
    attrs: {},
    children: [],
    text: "",
  };
  const stack: XmlNode[] = [root];

  let i = 0;
  const len = xml.length;

  while (i < len) {
    const lt = xml.indexOf("<", i);
    if (lt === -1) {
      const tail = decodeXmlEntities(xml.slice(i));
      stack[stack.length - 1].text += tail;
      break;
    }

    if (lt > i) {
      stack[stack.length - 1].text += decodeXmlEntities(xml.slice(i, lt));
    }

    // Comment <!-- ... -->
    if (xml.startsWith("<!--", lt)) {
      const end = xml.indexOf("-->", lt + 4);
      i = end === -1 ? len : end + 3;
      continue;
    }

    // CDATA <![CDATA[ ... ]]>
    if (xml.startsWith("<![CDATA[", lt)) {
      const end = xml.indexOf("]]>", lt + 9);
      if (end === -1) {
        stack[stack.length - 1].text += xml.slice(lt + 9);
        break;
      }
      stack[stack.length - 1].text += xml.slice(lt + 9, end);
      i = end + 3;
      continue;
    }

    // Processing instruction <? ... ?> or DOCTYPE <!DOCTYPE ...>
    if (xml.startsWith("<?", lt)) {
      const end = xml.indexOf("?>", lt + 2);
      i = end === -1 ? len : end + 2;
      continue;
    }
    if (xml.startsWith("<!", lt)) {
      const end = xml.indexOf(">", lt + 2);
      i = end === -1 ? len : end + 1;
      continue;
    }

    // Find closing `>` respecting quoted attribute values.
    let gt = -1;
    let quote: string | null = null;
    for (let j = lt + 1; j < len; j++) {
      const ch = xml[j];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === ">") {
        gt = j;
        break;
      }
    }
    if (gt === -1) break;

    const inner = xml.slice(lt + 1, gt).trim();
    i = gt + 1;

    if (!inner) continue;

    // Closing tag </name>
    if (inner.startsWith("/")) {
      const closeName = inner.slice(1).trim().toLowerCase();
      // Walk up the stack to tolerate mismatched/unclosed optional inner tags.
      for (let k = stack.length - 1; k >= 1; k--) {
        if (stack[k].tag === closeName) {
          stack.length = k;
          break;
        }
      }
      continue;
    }

    const selfClosing = inner.endsWith("/");
    const body = selfClosing ? inner.slice(0, -1).trim() : inner;
    const spaceIdx = body.search(/\s/);
    const rawName = spaceIdx === -1 ? body : body.slice(0, spaceIdx);
    const rawAttrs = spaceIdx === -1 ? "" : body.slice(spaceIdx + 1);

    if (!rawName || !/^[a-zA-Z_][\w:.-]*$/.test(rawName)) {
      continue;
    }

    const { tag, prefix, local } = splitTagName(rawName);
    const node: XmlNode = {
      tag,
      prefix,
      local,
      attrs: rawAttrs ? parseAttributes(rawAttrs) : {},
      children: [],
      text: "",
    };

    stack[stack.length - 1].children.push(node);
    if (!selfClosing) {
      stack.push(node);
    }
  }

  return root.children[0] ?? null;
}

export function findChild(node: XmlNode | null | undefined, tagName: string): XmlNode | undefined {
  if (!node) return undefined;
  const target = tagName.toLowerCase();
  return node.children.find((c) => c.tag === target);
}

export function findChildren(node: XmlNode | null | undefined, tagName: string): XmlNode[] {
  if (!node) return [];
  const target = tagName.toLowerCase();
  return node.children.filter((c) => c.tag === target);
}

export function findChildLocal(
  node: XmlNode | null | undefined,
  localName: string,
  prefix?: string,
): XmlNode | undefined {
  if (!node) return undefined;
  const targetLocal = localName.toLowerCase();
  const targetPrefix = prefix?.toLowerCase();
  return node.children.find(
    (c) => c.local === targetLocal && (targetPrefix === undefined || c.prefix === targetPrefix),
  );
}

export function childText(node: XmlNode | null | undefined, ...tagNames: string[]): string {
  if (!node) return "";
  for (const name of tagNames) {
    const child = findChild(node, name);
    const value = child?.text.trim();
    if (value) return value;
  }
  return "";
}
