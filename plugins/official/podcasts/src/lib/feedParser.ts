import type { ParsedFeed, PodcastChapter, PodcastEpisode } from "../types.ts";
import { htmlToPlainText, sanitizeShowNotesHtml } from "./sanitizeHtml.ts";
import {
  childText,
  findChild,
  findChildLocal,
  findChildren,
  parseXml,
  type XmlNode,
} from "./xml.ts";

/**
 * Parses podcast durations in standard iTunes / NPT formats:
 * - `"3661"` or `"3661.5"` (seconds)
 * - `"42:15"` (MM:SS)
 * - `"01:02:03.500"` (HH:MM:SS.mmm)
 */
export function parseDurationSeconds(raw: string | undefined | null): number {
  if (!raw) return 0;
  const trimmed = raw.trim();
  if (!trimmed) return 0;

  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const val = Number.parseFloat(trimmed);
    return Number.isFinite(val) && val >= 0 ? Math.floor(val) : 0;
  }

  const parts = trimmed.split(":").map((p) => p.trim());
  if (parts.length < 2 || parts.length > 3) return 0;
  const nums = parts.map((p) => Number.parseFloat(p));
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) return 0;

  if (nums.length === 2) {
    return Math.floor(nums[0] * 60 + nums[1]);
  }
  return Math.floor(nums[0] * 3600 + nums[1] * 60 + nums[2]);
}

function parseDateMs(raw: string | undefined): number {
  if (!raw) return 0;
  const ms = Date.parse(raw.trim());
  return Number.isFinite(ms) ? ms : 0;
}

function parseOptionalInt(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const n = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(n) ? n : undefined;
}

function isSafeHttpUrl(url: string | undefined): url is string {
  if (!url) return false;
  const trimmed = url.trim();
  return /^https?:\/\//i.test(trimmed);
}

/** Parses inline Podlove Simple Chapters (`<psc:chapters>`). */
export function extractPodloveChapters(itemNode: XmlNode): PodcastChapter[] {
  const container =
    findChild(itemNode, "psc:chapters") ?? findChildLocal(itemNode, "chapters", "psc");
  if (!container) return [];

  const chapters: PodcastChapter[] = [];
  for (const child of container.children) {
    if (child.local !== "chapter") continue;
    const startRaw = child.attrs.start;
    const title = (child.attrs.title ?? "").trim();
    if (!startRaw || !title) continue;
    const startSeconds = parseDurationSeconds(startRaw);
    chapters.push({
      startSeconds,
      title,
      href: isSafeHttpUrl(child.attrs.href) ? child.attrs.href.trim() : undefined,
      img: isSafeHttpUrl(child.attrs.image) ? child.attrs.image.trim() : undefined,
    });
  }
  return chapters.sort((a, b) => a.startSeconds - b.startSeconds);
}

/** Parses Podcasting 2.0 JSON Chapters payload (`application/json+chapters`). */
export function parseJsonChapters(rawJson: string): PodcastChapter[] {
  try {
    const data = JSON.parse(rawJson) as {
      chapters?: Array<{
        startTime?: number;
        title?: string;
        url?: string;
        img?: string;
        toc?: boolean;
      }>;
    };
    if (!Array.isArray(data?.chapters)) return [];
    const chapters: PodcastChapter[] = [];
    for (const ch of data.chapters) {
      if (ch.toc === false) continue;
      if (typeof ch.startTime !== "number" || !Number.isFinite(ch.startTime) || ch.startTime < 0) {
        continue;
      }
      const title = String(ch.title ?? "").trim();
      if (!title) continue;
      chapters.push({
        startSeconds: Math.floor(ch.startTime),
        title,
        href: isSafeHttpUrl(ch.url) ? ch.url.trim() : undefined,
        img: isSafeHttpUrl(ch.img) ? ch.img.trim() : undefined,
      });
    }
    return chapters.sort((a, b) => a.startSeconds - b.startSeconds);
  } catch {
    return [];
  }
}

/**
 * Fallback chapter extraction from show notes lines such as:
 * `00:00 Intro`, `(05:12) Architecture`, `01:12:30 - Q&A`.
 * Only activates when at least 2 distinct ascending timestamps are found.
 */
export function extractShowNotesChapters(plainText: string): PodcastChapter[] {
  if (!plainText) return [];
  const lineRe =
    /(?:^|\n)\s*[\[(]?(\d{1,2}:\d{2}(?::\d{2})?)[\])]?\s*(?:[-–—:]\s*|\s+)([^\n]{2,120})/g;
  const found: PodcastChapter[] = [];
  const seenTimes = new Set<number>();
  let match: RegExpExecArray | null;
  while ((match = lineRe.exec(plainText)) !== null) {
    const startSeconds = parseDurationSeconds(match[1]);
    const title = match[2].trim();
    if (!title || seenTimes.has(startSeconds)) continue;
    seenTimes.add(startSeconds);
    found.push({ startSeconds, title });
  }
  if (found.length < 2) return [];
  return found.sort((a, b) => a.startSeconds - b.startSeconds);
}

function extractRssArtwork(node: XmlNode): string | undefined {
  const itunesImg = findChild(node, "itunes:image");
  if (itunesImg?.attrs.href && isSafeHttpUrl(itunesImg.attrs.href)) {
    return itunesImg.attrs.href.trim();
  }
  const mediaThumb = findChild(node, "media:thumbnail") ?? findChild(node, "media:content");
  if (mediaThumb?.attrs.url && isSafeHttpUrl(mediaThumb.attrs.url)) {
    const medium = (mediaThumb.attrs.medium ?? "").toLowerCase();
    const type = (mediaThumb.attrs.type ?? "").toLowerCase();
    if (!medium || medium === "image" || type.startsWith("image/")) {
      return mediaThumb.attrs.url.trim();
    }
  }
  const imageNode = findChild(node, "image");
  const imgUrl = childText(imageNode, "url");
  if (isSafeHttpUrl(imgUrl)) return imgUrl.trim();
  return undefined;
}

function extractEnclosure(item: XmlNode): { url: string; type?: string; length?: number } | null {
  const enc = findChild(item, "enclosure");
  if (enc?.attrs.url && isSafeHttpUrl(enc.attrs.url)) {
    const length = parseOptionalInt(enc.attrs.length);
    return {
      url: enc.attrs.url.trim(),
      type: enc.attrs.type?.trim(),
      length,
    };
  }

  for (const media of findChildren(item, "media:content")) {
    const url = media.attrs.url;
    const type = (media.attrs.type ?? "").toLowerCase();
    const medium = (media.attrs.medium ?? "").toLowerCase();
    if (
      isSafeHttpUrl(url) &&
      (medium === "audio" || type.startsWith("audio/") || /\.(mp3|m4a|aac|ogg|opus|wav)(\?|$)/i.test(url))
    ) {
      return {
        url: url.trim(),
        type: media.attrs.type?.trim(),
        length: parseOptionalInt(media.attrs.filesize),
      };
    }
  }
  return null;
}

function parseRssFeed(rssRoot: XmlNode, feedUrl: string): ParsedFeed {
  const channel = findChild(rssRoot, "channel") ?? rssRoot;
  const title = childText(channel, "title") || "Untitled Podcast";
  const author =
    childText(channel, "itunes:author", "author", "dc:creator") ||
    childText(findChild(channel, "itunes:owner"), "itunes:name") ||
    "";
  const rawDesc = childText(channel, "description", "itunes:summary", "itunes:subtitle");
  const descriptionHtml = sanitizeShowNotesHtml(rawDesc);
  const description = htmlToPlainText(rawDesc);
  const artworkUrl = extractRssArtwork(channel);
  const link = childText(channel, "link") || undefined;
  const language = childText(channel, "language") || undefined;

  const categories: string[] = [];
  for (const cat of findChildren(channel, "itunes:category")) {
    const text = cat.attrs.text?.trim();
    if (text && !categories.includes(text)) categories.push(text);
  }
  for (const cat of findChildren(channel, "category")) {
    const text = cat.text.trim();
    if (text && !categories.includes(text)) categories.push(text);
  }

  const episodes: PodcastEpisode[] = [];
  const seenIds = new Set<string>();

  for (const item of findChildren(channel, "item")) {
    const enclosure = extractEnclosure(item);
    if (!enclosure) continue;

    const guid = childText(item, "guid") || enclosure.url;
    if (seenIds.has(guid)) continue;
    seenIds.add(guid);

    const epTitle = childText(item, "title", "itunes:title") || "Untitled Episode";
    const publishedAt = parseDateMs(childText(item, "pubdate", "dc:date"));
    const durationSeconds = parseDurationSeconds(childText(item, "itunes:duration"));

    const rawHtml =
      childText(item, "content:encoded", "description", "itunes:summary", "itunes:subtitle") || "";
    const showNotesHtml = sanitizeShowNotesHtml(rawHtml);
    const summaryRaw = childText(item, "itunes:subtitle", "itunes:summary") || rawHtml;
    const summary = htmlToPlainText(summaryRaw).slice(0, 320);

    const epArtwork = extractRssArtwork(item) ?? artworkUrl;
    const epLink = childText(item, "link") || undefined;
    const seasonNumber = parseOptionalInt(childText(item, "podcast:season", "itunes:season"));
    const episodeNumber = parseOptionalInt(childText(item, "podcast:episode", "itunes:episode"));
    const explicitRaw = childText(item, "itunes:explicit").toLowerCase();
    const explicit = explicitRaw === "yes" || explicitRaw === "true" || explicitRaw === "explicit";

    const chaptersNode = findChild(item, "podcast:chapters");
    const chaptersUrl =
      chaptersNode?.attrs.url && isSafeHttpUrl(chaptersNode.attrs.url)
        ? chaptersNode.attrs.url.trim()
        : undefined;

    const transcriptNode = findChild(item, "podcast:transcript");
    const transcriptUrl =
      transcriptNode?.attrs.url && isSafeHttpUrl(transcriptNode.attrs.url)
        ? transcriptNode.attrs.url.trim()
        : undefined;

    let chapters = extractPodloveChapters(item);
    if (chapters.length === 0 && !chaptersUrl) {
      const multilineNotes = rawHtml
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<\/(p|div|li)>/gi, "\n")
        .replace(/<[^>]+>/g, "");
      chapters = extractShowNotesChapters(multilineNotes);
    }

    episodes.push({
      id: guid,
      feedUrl,
      title: epTitle,
      audioUrl: enclosure.url,
      audioType: enclosure.type,
      audioLengthBytes: enclosure.length,
      publishedAt,
      durationSeconds,
      summary,
      showNotesHtml,
      artworkUrl: epArtwork,
      link: isSafeHttpUrl(epLink) ? epLink : undefined,
      seasonNumber,
      episodeNumber,
      explicit,
      chapters,
      chaptersUrl,
      transcriptUrl,
    });
  }

  episodes.sort((a, b) => b.publishedAt - a.publishedAt);

  return {
    show: {
      title,
      author,
      description,
      descriptionHtml,
      artworkUrl,
      link: isSafeHttpUrl(link) ? link : undefined,
      language,
      categories,
    },
    episodes,
  };
}

function parseAtomFeed(feedRoot: XmlNode, feedUrl: string): ParsedFeed {
  const title = childText(feedRoot, "title") || "Untitled Podcast";
  const authorNode = findChild(feedRoot, "author");
  const author = childText(authorNode, "name") || childText(feedRoot, "itunes:author") || "";
  const rawDesc = childText(feedRoot, "subtitle", "tagline", "itunes:summary");
  const descriptionHtml = sanitizeShowNotesHtml(rawDesc);
  const description = htmlToPlainText(rawDesc);

  const itunesImg = findChild(feedRoot, "itunes:image");
  const artworkCandidate =
    itunesImg?.attrs.href || childText(feedRoot, "logo", "icon") || undefined;
  const artworkUrl = isSafeHttpUrl(artworkCandidate) ? artworkCandidate.trim() : undefined;

  const altLink = findChildren(feedRoot, "link").find(
    (l) => !l.attrs.rel || l.attrs.rel === "alternate",
  );
  const link = isSafeHttpUrl(altLink?.attrs.href) ? altLink!.attrs.href.trim() : undefined;

  const categories: string[] = [];
  for (const cat of findChildren(feedRoot, "category")) {
    const label = (cat.attrs.label || cat.attrs.term || "").trim();
    if (label && !categories.includes(label)) categories.push(label);
  }

  const episodes: PodcastEpisode[] = [];
  const seenIds = new Set<string>();

  for (const entry of findChildren(feedRoot, "entry")) {
    const encLink = findChildren(entry, "link").find(
      (l) => l.attrs.rel === "enclosure" && isSafeHttpUrl(l.attrs.href),
    );
    if (!encLink) continue;

    const audioUrl = encLink.attrs.href.trim();
    const id = childText(entry, "id") || audioUrl;
    if (seenIds.has(id)) continue;
    seenIds.add(id);

    const epTitle = childText(entry, "title") || "Untitled Episode";
    const publishedAt = parseDateMs(childText(entry, "published", "updated"));
    const durationSeconds = parseDurationSeconds(childText(entry, "itunes:duration"));

    const rawHtml = childText(entry, "content", "summary", "itunes:summary") || "";
    const showNotesHtml = sanitizeShowNotesHtml(rawHtml);
    const summary = htmlToPlainText(childText(entry, "summary") || rawHtml).slice(0, 320);

    const epAltLink = findChildren(entry, "link").find(
      (l) => !l.attrs.rel || l.attrs.rel === "alternate",
    );
    const chaptersNode = findChild(entry, "podcast:chapters");
    const chaptersUrl =
      chaptersNode?.attrs.url && isSafeHttpUrl(chaptersNode.attrs.url)
        ? chaptersNode.attrs.url.trim()
        : undefined;

    const chapters = extractPodloveChapters(entry);

    episodes.push({
      id,
      feedUrl,
      title: epTitle,
      audioUrl,
      audioType: encLink.attrs.type?.trim(),
      audioLengthBytes: parseOptionalInt(encLink.attrs.length),
      publishedAt,
      durationSeconds,
      summary,
      showNotesHtml,
      artworkUrl: extractRssArtwork(entry) ?? artworkUrl,
      link: isSafeHttpUrl(epAltLink?.attrs.href) ? epAltLink!.attrs.href.trim() : undefined,
      seasonNumber: parseOptionalInt(childText(entry, "podcast:season", "itunes:season")),
      episodeNumber: parseOptionalInt(childText(entry, "podcast:episode", "itunes:episode")),
      chapters,
      chaptersUrl,
    });
  }

  episodes.sort((a, b) => b.publishedAt - a.publishedAt);

  return {
    show: {
      title,
      author,
      description,
      descriptionHtml,
      artworkUrl,
      link,
      categories,
    },
    episodes,
  };
}

/**
 * Parses an RSS 2.0 or Atom 1.0 podcast feed XML string.
 * Throws a descriptive Error if the XML is not a valid feed.
 */
export function parsePodcastFeed(xml: string, feedUrl: string): ParsedFeed {
  const root = parseXml(xml);
  if (!root) {
    throw new Error("Invalid XML: feed document is empty or malformed");
  }

  if (root.local === "rss" || root.local === "rdf" || findChild(root, "channel")) {
    return parseRssFeed(root, feedUrl);
  }
  if (root.local === "feed") {
    return parseAtomFeed(root, feedUrl);
  }

  if (root.local === "html") {
    throw new Error(
      "The feed URL returned a web page instead of RSS. The host may be blocking this network, or the feed has moved.",
    );
  }

  throw new Error(`Unsupported feed root element <${root.tag}>`);
}
