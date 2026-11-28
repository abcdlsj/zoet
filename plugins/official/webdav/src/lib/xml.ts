/**
 * Lightweight, zero-dependency XML parser for RFC 4918 WebDAV responses.
 * Runs identically in browser WebViews and Node Vitest tests.
 */

export interface XmlNode {
  tag: string;
  /** Lowercased local name without namespace prefix (e.g. `D:multistatus` -> `multistatus`). */
  local: string;
  /** Lowercased namespace prefix if present (e.g. `D:multistatus` -> `d`). */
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
      stack[stack.length - 1].text += decodeXmlEntities(xml.slice(i));
      break;
    }

    if (lt > i) {
      stack[stack.length - 1].text += decodeXmlEntities(xml.slice(i, lt));
    }

    if (xml.startsWith("<!--", lt)) {
      const end = xml.indexOf("-->", lt + 4);
      i = end === -1 ? len : end + 3;
      continue;
    }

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

    if (inner.startsWith("/")) {
      const closeName = inner.slice(1).trim().toLowerCase();
      const closeColon = closeName.indexOf(":");
      const closeLocal = closeColon === -1 ? closeName : closeName.slice(closeColon + 1);
      for (let k = stack.length - 1; k >= 1; k--) {
        if (stack[k].tag === closeName || stack[k].local === closeLocal) {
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

export function findChildLocal(
  node: XmlNode | null | undefined,
  localName: string,
): XmlNode | undefined {
  if (!node) return undefined;
  const target = localName.toLowerCase();
  return node.children.find((c) => c.local === target);
}

export function findChildrenLocal(
  node: XmlNode | null | undefined,
  localName: string,
): XmlNode[] {
  if (!node) return [];
  const target = localName.toLowerCase();
  return node.children.filter((c) => c.local === target);
}

export function childLocalText(node: XmlNode | null | undefined, localName: string): string {
  return findChildLocal(node, localName)?.text.trim() ?? "";
}
