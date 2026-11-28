import { describe, expect, it } from "vitest";
import { matchExternalSubtitles } from "./subtitles.ts";
import {
  buildBasicAuthHeader,
  buildWebDavUrl,
  getBreadcrumbs,
  getParentPath,
  hrefToLogicalPath,
  normalizeBaseUrl,
  normalizeDavPath,
} from "./url.ts";
import { parsePropfindXml, sortWebDavEntries } from "./webdavXml.ts";

describe("WebDAV URL helpers", () => {
  it("normalizes server URLs and root paths", () => {
    expect(normalizeBaseUrl("  https://alist.example.com/dav///  ")).toBe(
      "https://alist.example.com/dav",
    );
    expect(normalizeBaseUrl("http://nas.local:5005/")).toBe("http://nas.local:5005");
    expect(normalizeBaseUrl("ftp://invalid.local")).toBe("");
    expect(normalizeDavPath("movies/4k/")).toBe("/movies/4k");
    expect(normalizeDavPath("")).toBe("/");
    expect(normalizeDavPath("/a/b/../c/")).toBe("/a/c");
  });

  it("builds percent-encoded URLs preserving mount prefix and UTF-8 segments", () => {
    expect(
      buildWebDavUrl("https://alist.example.com/dav", "/动漫/葬送的芙莉莲 [1080p]#1.mkv", false),
    ).toBe(
      "https://alist.example.com/dav/%E5%8A%A8%E6%BC%AB/%E8%91%AC%E9%80%81%E7%9A%84%E8%8A%99%E8%8E%89%E8%8E%B2%20%5B1080p%5D%231.mkv",
    );
    expect(buildWebDavUrl("https://nas.local:5006", "/电影", true)).toBe(
      "https://nas.local:5006/%E7%94%B5%E5%BD%B1/",
    );
    expect(buildWebDavUrl("https://alist.example.com/dav", "/", true)).toBe(
      "https://alist.example.com/dav/",
    );
  });

  it("maps absolute and relative hrefs back to logical paths", () => {
    expect(
      hrefToLogicalPath(
        "https://alist.example.com/dav/%E5%8A%A8%E6%BC%AB/EP01.mkv",
        "https://alist.example.com/dav",
      ),
    ).toBe("/动漫/EP01.mkv");
    expect(
      hrefToLogicalPath(
        "/remote.php/dav/files/alice/Videos/Movie%20%231.mp4",
        "https://cloud.example.com/remote.php/dav/files/alice",
      ),
    ).toBe("/Videos/Movie #1.mp4");
    expect(hrefToLogicalPath("/dav/", "https://alist.example.com/dav")).toBe("/");
  });

  it("builds breadcrumbs and parent paths constrained by rootPath", () => {
    expect(getBreadcrumbs("/Movies/Anime/S01", "/Movies", "Root")).toEqual([
      { label: "Root", path: "/Movies" },
      { label: "Anime", path: "/Movies/Anime" },
      { label: "S01", path: "/Movies/Anime/S01" },
    ]);
    expect(getParentPath("/Movies/Anime", "/Movies")).toBe("/Movies");
    expect(getParentPath("/Movies", "/Movies")).toBeNull();
  });

  it("encodes UTF-8 Basic Auth headers and omits empty credentials", () => {
    expect(buildBasicAuthHeader("", "")).toBeUndefined();
    expect(buildBasicAuthHeader("admin", "secret")).toBe("Basic YWRtaW46c2VjcmV0");
    // UTF-8 credentials should encode cleanly without throwing.
    const utf8Auth = buildBasicAuthHeader("用户", "密码");
    expect(utf8Auth).toBe(`Basic ${Buffer.from("用户:密码", "utf8").toString("base64")}`);
  });
});

describe("RFC 4918 WebDAV XML parser", () => {
  it("parses Alist / OpenList D: namespace with Chinese percent-encoded paths and filters self", () => {
    const alistXml = `<?xml version="1.0" encoding="utf-8"?>
    <D:multistatus xmlns:D="DAV:">
      <D:response>
        <D:href>/dav/%E5%8A%A8%E6%BC%AB/</D:href>
        <D:propstat>
          <D:prop>
            <D:resourcetype><D:collection/></D:resourcetype>
            <D:getlastmodified>Tue, 28 Nov 2026 04:00:00 GMT</D:getlastmodified>
          </D:prop>
          <D:status>HTTP/1.1 200 OK</D:status>
        </D:propstat>
      </D:response>
      <D:response>
        <D:href>/dav/%E5%8A%A8%E6%BC%AB/%E8%91%AC%E9%80%81%E7%9A%84%E8%8A%99%E8%8E%89%E8%8E%B2/</D:href>
        <D:propstat>
          <D:prop>
            <D:resourcetype><D:collection/></D:resourcetype>
            <D:displayname>葬送的芙莉莲</D:displayname>
          </D:prop>
          <D:status>HTTP/1.1 200 OK</D:status>
        </D:propstat>
      </D:response>
      <D:response>
        <D:href>/dav/%E5%8A%A8%E6%BC%AB/EP10.mkv</D:href>
        <D:propstat>
          <D:prop>
            <D:resourcetype/>
            <D:getcontentlength>1073741824</D:getcontentlength>
            <D:getlastmodified>Mon, 27 Nov 2026 12:30:00 GMT</D:getlastmodified>
          </D:prop>
          <D:status>HTTP/1.1 200 OK</D:status>
        </D:propstat>
      </D:response>
      <D:response>
        <D:href>/dav/%E5%8A%A8%E6%BC%AB/EP2.mkv</D:href>
        <D:propstat>
          <D:prop>
            <D:resourcetype/>
            <D:getcontentlength>536870912</D:getcontentlength>
          </D:prop>
          <D:status>HTTP/1.1 200 OK</D:status>
        </D:propstat>
      </D:response>
    </D:multistatus>`;

    const entries = sortWebDavEntries(
      parsePropfindXml(alistXml, "https://alist.example.com/dav", "/动漫"),
      "name",
    );
    expect(entries).toHaveLength(3);
    expect(entries[0]).toMatchObject({
      path: "/动漫/葬送的芙莉莲",
      name: "葬送的芙莉莲",
      isDir: true,
      kind: "dir",
    });
    // Natural numeric sort puts EP2 before EP10.
    expect(entries[1]).toMatchObject({
      path: "/动漫/EP2.mkv",
      name: "EP2.mkv",
      kind: "video",
      ext: "mkv",
      sizeBytes: 536870912,
    });
    expect(entries[2]).toMatchObject({
      path: "/动漫/EP10.mkv",
      name: "EP10.mkv",
      sizeBytes: 1073741824,
    });
  });

  it("parses Synology DAV: namespace, Nextcloud dual propstats, and default unprefixed XML", () => {
    const synologyXml = `<?xml version="1.0" encoding="utf-8"?>
    <DAV:multistatus xmlns:DAV="DAV:">
      <DAV:response>
        <DAV:href>/video</DAV:href>
        <DAV:propstat>
          <DAV:prop><DAV:resourcetype><DAV:collection/></DAV:resourcetype></DAV:prop>
          <DAV:status>HTTP/1.1 200 OK</DAV:status>
        </DAV:propstat>
      </DAV:response>
      <DAV:response>
        <DAV:href>/video/%E6%97%A5%E6%9C%AC%E8%AA%9E%20Movie.mp4</DAV:href>
        <DAV:propstat>
          <DAV:prop>
            <DAV:getcontentlength>2048</DAV:getcontentlength>
            <DAV:resourcetype/>
          </DAV:prop>
          <DAV:status>HTTP/1.1 200 OK</DAV:status>
        </DAV:propstat>
        <DAV:propstat>
          <DAV:prop><DAV:displayname/></DAV:prop>
          <DAV:status>HTTP/1.1 404 Not Found</DAV:status>
        </DAV:propstat>
      </DAV:response>
    </DAV:multistatus>`;

    const synEntries = parsePropfindXml(synologyXml, "https://nas.local:5006", "/video");
    expect(synEntries).toHaveLength(1);
    expect(synEntries[0].name).toBe("日本語 Movie.mp4");
    expect(synEntries[0].kind).toBe("video");
    expect(synEntries[0].sizeBytes).toBe(2048);

    const defaultNsXml = `<?xml version="1.0" encoding="utf-8"?>
    <multistatus xmlns="DAV:">
      <response>
        <href>/</href>
        <propstat><prop><resourcetype><collection/></resourcetype></prop><status>HTTP/1.1 200 OK</status></propstat>
      </response>
      <response>
        <href>/clip.m2ts</href>
        <propstat><prop><getcontentlength>99999</getcontentlength></prop><status>HTTP/1.1 200 OK</status></propstat>
      </response>
      <response>
        <href>/clip.zh.srt</href>
        <propstat><prop><getcontentlength>1234</getcontentlength></prop><status>HTTP/1.1 200 OK</status></propstat>
      </response>
    </multistatus>`;

    const caddyEntries = parsePropfindXml(defaultNsXml, "http://192.168.1.9:8080", "/");
    expect(caddyEntries).toHaveLength(2);
    expect(caddyEntries[0]).toMatchObject({ name: "clip.m2ts", kind: "video", ext: "m2ts" });
    expect(caddyEntries[1]).toMatchObject({ name: "clip.zh.srt", kind: "subtitle", ext: "srt" });
  });
});

describe("Same-directory external subtitle discovery", () => {
  it("matches exact and language-tagged subtitles and ignores unrelated videos", () => {
    const base = "https://nas.local:5006";
    const xml = `<?xml version="1.0" encoding="utf-8"?>
    <d:multistatus xmlns:d="DAV:">
      <d:response><d:href>/Shows/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>
      <d:response><d:href>/Shows/Frieren.S01E01.mkv</d:href><d:propstat><d:prop><d:getcontentlength>1000</d:getcontentlength></d:prop></d:propstat></d:response>
      <d:response><d:href>/Shows/Frieren.S01E01.srt</d:href><d:propstat><d:prop><d:getcontentlength>100</d:getcontentlength></d:prop></d:propstat></d:response>
      <d:response><d:href>/Shows/Frieren.S01E01.chs.ass</d:href><d:propstat><d:prop><d:getcontentlength>120</d:getcontentlength></d:prop></d:propstat></d:response>
      <d:response><d:href>/Shows/Frieren.S01E01.en.vtt</d:href><d:propstat><d:prop><d:getcontentlength>90</d:getcontentlength></d:prop></d:propstat></d:response>
      <d:response><d:href>/Shows/Frieren.S01E010.chs.ass</d:href><d:propstat><d:prop><d:getcontentlength>120</d:getcontentlength></d:prop></d:propstat></d:response>
      <d:response><d:href>/Shows/Frieren.S01E02.chs.ass</d:href><d:propstat><d:prop><d:getcontentlength>120</d:getcontentlength></d:prop></d:propstat></d:response>
    </d:multistatus>`;

    const entries = parsePropfindXml(xml, base, "/Shows");
    const ep1 = entries.find((e) => e.name === "Frieren.S01E01.mkv")!;
    const subs = matchExternalSubtitles(ep1, entries);

    expect(subs).toHaveLength(3);
    // Simplified Chinese ASS should be prioritized and selected first.
    expect(subs[0]).toMatchObject({
      language: "zh-Hans",
      selected: true,
      url: "https://nas.local:5006/Shows/Frieren.S01E01.chs.ass",
    });
    expect(subs[0].title).toContain("简体中文");
    expect(subs.map((s) => s.url)).toContain("https://nas.local:5006/Shows/Frieren.S01E01.srt");
    expect(subs.map((s) => s.url)).toContain("https://nas.local:5006/Shows/Frieren.S01E01.en.vtt");
    // Must not falsely match E010 or E02!
    expect(subs.some((s) => s.url.includes("S01E010") || s.url.includes("S01E02"))).toBe(false);
    expect(subs.filter((s) => s.selected)).toHaveLength(1);
  });
});
