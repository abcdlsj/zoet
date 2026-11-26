import { describe, expect, it } from "vitest";
import { exportOpml, parseOpml } from "./opml.ts";

const NESTED_OPML = `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head><title>My Podcasts</title></head>
  <body>
    <outline text="Technology">
      <outline type="rss" text="ATP" title="Accidental Tech Podcast" xmlUrl="https://atp.fm/rss" htmlUrl="https://atp.fm/" />
      <outline type="rss" text="Duplicate ATP" xmlUrl="https://atp.fm/rss" />
    </outline>
    <outline type="rss" text="99% Invisible" xmlUrl="https://feeds.simplecast.com/BqbsxVfO" />
  </body>
</opml>`;

describe("OPML import and export", () => {
  it("parses nested OPML outlines, preserves categories, and deduplicates feed URLs", () => {
    const entries = parseOpml(NESTED_OPML);
    expect(entries).toEqual([
      {
        feedUrl: "https://atp.fm/rss",
        title: "Accidental Tech Podcast",
        htmlUrl: "https://atp.fm/",
        category: "Technology",
      },
      {
        feedUrl: "https://feeds.simplecast.com/BqbsxVfO",
        title: "99% Invisible",
        htmlUrl: undefined,
        category: undefined,
      },
    ]);
  });

  it("round-trips exported OPML cleanly including XML special characters", () => {
    const xml = exportOpml([
      {
        feedUrl: "https://example.com/feed.xml?a=1&b=2",
        title: 'Design & "Craft" <Show>',
        link: "https://example.com",
      },
    ]);
    const parsed = parseOpml(xml);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].title).toBe('Design & "Craft" <Show>');
    expect(parsed[0].feedUrl).toBe("https://example.com/feed.xml?a=1&b=2");
    expect(parsed[0].htmlUrl).toBe("https://example.com");
  });

  it("rejects non-OPML XML documents", () => {
    expect(() => parseOpml("<rss><channel></channel></rss>")).toThrow(/missing <opml>/i);
  });
});
