import { describe, expect, it } from "vitest";
import {
  extractShowNotesChapters,
  parseDurationSeconds,
  parseJsonChapters,
  parsePodcastFeed,
} from "./feedParser.ts";
import { htmlToPlainText, sanitizeShowNotesHtml } from "./sanitizeHtml.ts";

const RSS_FIXTURE = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"
  xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"
  xmlns:content="http://purl.org/rss/1.0/modules/content/"
  xmlns:psc="http://podlove.org/simple-chapters"
  xmlns:podcast="https://podcastindex.org/namespace/1.0">
  <channel>
    <title>Systems &amp; Craft</title>
    <link>https://craft.example.com</link>
    <language>en-us</language>
    <description><![CDATA[<p>Deep dives into <strong>software craft</strong> &amp; audio.</p>]]></description>
    <itunes:author>Ada &amp; Alan</itunes:author>
    <itunes:image href="https://cdn.example.com/show-cover.jpg" />
    <itunes:category text="Technology" />
    <item>
      <guid>ep-042</guid>
      <title>Episode 42: Designing Fast Media Players</title>
      <pubDate>Tue, 24 Nov 2026 09:00:00 GMT</pubDate>
      <enclosure url="https://cdn.example.com/audio/ep42.mp3" length="48230112" type="audio/mpeg" />
      <itunes:duration>01:02:15</itunes:duration>
      <itunes:season>2</itunes:season>
      <itunes:episode>42</itunes:episode>
      <itunes:explicit>no</itunes:explicit>
      <itunes:image href="https://cdn.example.com/ep42.jpg" />
      <content:encoded><![CDATA[
        <p>Notes with <a href="https://craft.example.com/42" onclick="alert(1)">links</a>.</p>
        <script>alert('xss')</script>
        <p><a href="javascript:alert(2)">Bad link</a> and <iframe src="https://evil.test"></iframe></p>
      ]]></content:encoded>
      <psc:chapters version="1.2">
        <psc:chapter start="00:00:00.000" title="Intro" />
        <psc:chapter start="00:08:30" title="Rendering Pipeline" href="https://craft.example.com/pipeline" />
        <psc:chapter start="00:45:00" title="Q&amp;A" />
      </psc:chapters>
      <podcast:transcript url="https://cdn.example.com/ep42.vtt" type="text/vtt" />
    </item>
    <item>
      <guid>ep-041</guid>
      <title>Episode 41: Podcasting 2.0 JSON Chapters</title>
      <pubDate>Tue, 17 Nov 2026 09:00:00 GMT</pubDate>
      <enclosure url="https://cdn.example.com/audio/ep41.m4a" type="audio/mp4" />
      <itunes:duration>2745</itunes:duration>
      <podcast:chapters url="https://cdn.example.com/ep41.chapters.json" type="application/json+chapters" />
      <description>Plain summary with no HTML tags.</description>
    </item>
  </channel>
</rss>`;

const ATOM_FIXTURE = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
  <title>Atom Radio</title>
  <subtitle>Weekly science dispatches</subtitle>
  <link href="https://atom.example.com" rel="alternate" />
  <logo>https://atom.example.com/logo.png</logo>
  <author><name>Grace Hopper</name></author>
  <entry>
    <id>urn:atom:ep-1</id>
    <title>First Signal</title>
    <published>2026-11-20T12:00:00Z</published>
    <link rel="enclosure" type="audio/mpeg" length="123456" href="https://atom.example.com/ep1.mp3" />
    <itunes:duration>18:45</itunes:duration>
    <summary>Exploring radio telescopes.</summary>
  </entry>
</feed>`;

describe("Podcast feed parser & sanitizer", () => {
  it("parses RSS 2.0 + iTunes + Podlove chapters + Podcasting 2.0 tags", () => {
    const parsed = parsePodcastFeed(RSS_FIXTURE, "https://craft.example.com/feed.xml");
    expect(parsed.show.title).toBe("Systems & Craft");
    expect(parsed.show.author).toBe("Ada & Alan");
    expect(parsed.show.artworkUrl).toBe("https://cdn.example.com/show-cover.jpg");
    expect(parsed.show.categories).toContain("Technology");
    expect(parsed.episodes).toHaveLength(2);

    const [ep42, ep41] = parsed.episodes;
    expect(ep42.id).toBe("ep-042");
    expect(ep42.durationSeconds).toBe(3735);
    expect(ep42.seasonNumber).toBe(2);
    expect(ep42.episodeNumber).toBe(42);
    expect(ep42.artworkUrl).toBe("https://cdn.example.com/ep42.jpg");
    expect(ep42.transcriptUrl).toBe("https://cdn.example.com/ep42.vtt");
    expect(ep42.chapters).toEqual([
      { startSeconds: 0, title: "Intro", href: undefined, img: undefined },
      {
        startSeconds: 510,
        title: "Rendering Pipeline",
        href: "https://craft.example.com/pipeline",
        img: undefined,
      },
      { startSeconds: 2700, title: "Q&A", href: undefined, img: undefined },
    ]);

    // Show notes HTML must be sanitized against XSS.
    expect(ep42.showNotesHtml).not.toContain("<script");
    expect(ep42.showNotesHtml).not.toContain("onclick");
    expect(ep42.showNotesHtml).not.toContain("javascript:");
    expect(ep42.showNotesHtml).not.toContain("<iframe");
    expect(ep42.showNotesHtml).toContain('href="https://craft.example.com/42"');
    expect(ep42.showNotesHtml).toContain('rel="noopener noreferrer"');

    // Episode 41 inherits show artwork and records external Podcasting 2.0 chapters URL.
    expect(ep41.durationSeconds).toBe(2745);
    expect(ep41.artworkUrl).toBe("https://cdn.example.com/show-cover.jpg");
    expect(ep41.chaptersUrl).toBe("https://cdn.example.com/ep41.chapters.json");
  });

  it("parses Atom 1.0 podcast feeds with enclosure links", () => {
    const parsed = parsePodcastFeed(ATOM_FIXTURE, "https://atom.example.com/atom.xml");
    expect(parsed.show.title).toBe("Atom Radio");
    expect(parsed.show.author).toBe("Grace Hopper");
    expect(parsed.show.artworkUrl).toBe("https://atom.example.com/logo.png");
    expect(parsed.episodes).toHaveLength(1);
    expect(parsed.episodes[0].audioUrl).toBe("https://atom.example.com/ep1.mp3");
    expect(parsed.episodes[0].durationSeconds).toBe(1125);
  });

  it("parses Podcasting 2.0 JSON chapters and skips non-TOC entries", () => {
    const raw = JSON.stringify({
      version: "1.2.0",
      chapters: [
        { startTime: 300, title: "Deep Dive", url: "https://example.com/dive" },
        { startTime: 0, title: "Welcome" },
        { startTime: 120, title: "Hidden Ad", toc: false },
      ],
    });
    const chapters = parseJsonChapters(raw);
    expect(chapters).toEqual([
      { startSeconds: 0, title: "Welcome", href: undefined, img: undefined },
      { startSeconds: 300, title: "Deep Dive", href: "https://example.com/dive", img: undefined },
    ]);
  });

  it("parses durations and extracts fallback timestamp chapters from show notes", () => {
    expect(parseDurationSeconds("3661")).toBe(3661);
    expect(parseDurationSeconds("05:30")).toBe(330);
    expect(parseDurationSeconds("1:02:03.500")).toBe(3723);
    expect(parseDurationSeconds("invalid")).toBe(0);

    const chapters = extractShowNotesChapters("00:00 Cold Open\n04:15 - Main Topic\n1:02:10 Outro");
    expect(chapters).toEqual([
      { startSeconds: 0, title: "Cold Open" },
      { startSeconds: 255, title: "Main Topic" },
      { startSeconds: 3730, title: "Outro" },
    ]);
  });

  it("sanitizes unsafe HTML payloads and produces clean plain text", () => {
    const dirty =
      '<div onmouseover="x()"><script>bad()</script><a href="JaVaScRiPt:alert(1)">click</a><p>Safe <b>bold</b></p></div>';
    const clean = sanitizeShowNotesHtml(dirty);
    expect(clean).not.toContain("script");
    expect(clean).not.toContain("onmouseover");
    expect(clean).not.toContain("JaVaScRiPt");
    expect(clean).toContain("<p>Safe <b>bold</b></p>");
    expect(htmlToPlainText(dirty)).toBe("click Safe bold");
  });

  it("explains when a feed URL returns an HTML page instead of RSS", () => {
    const blocked = "<!doctype html><html><head><title>403</title></head><body>Forbidden</body></html>";
    expect(() => parsePodcastFeed(blocked, "https://feeds.example.com/show")).toThrow(/web page instead of RSS/);
  });
});
