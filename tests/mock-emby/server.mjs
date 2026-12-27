/**
 * Local Mock Emby Server (test fixture — NOT shipped with Zoet).
 *
 * Implements the standard Emby / Jellyfin-compatible REST API and HTTP Range streaming
 * needed to verify `plugins/emby` end-to-end and interactively during visual testing.
 */

import fs from "node:fs";
import http from "node:http";
import { URL } from "node:url";

const TICKS_PER_SECOND = 10_000_000;

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8");
        resolve(text ? JSON.parse(text) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function escapeXml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function wrapTitle(text, maxChars) {
  const words = String(text ?? "").split(/\s+/);
  const lines = [];
  let cur = "";
  for (const w of words) {
    if ((cur + " " + w).trim().length <= maxChars) {
      cur = (cur + " " + w).trim();
    } else {
      if (cur) lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines.slice(0, 3);
}

function makeArtworkSvg(item, imageType) {
  const [c1, c2, accent] = item._palette ?? ["#1d2432", "#0f131a", "#94a3b8"];
  const title = item.SeriesName && imageType !== "Primary" ? item.SeriesName : item.Name;
  const sub =
    item.Type === "Episode"
      ? `S${String(item.ParentIndexNumber ?? 1).padStart(2, "0")}E${String(item.IndexNumber ?? 1).padStart(2, "0")} · ${item.Name}`
      : [item.ProductionYear, (item.Genres ?? []).slice(0, 2).join(" / ")].filter(Boolean).join(" · ");

  if (imageType === "Logo") {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="520" height="110" viewBox="0 0 520 110">
  <text x="4" y="68" fill="#f5f5f7" font-family="Avenir Next, SF Pro Display, sans-serif" font-size="44" font-weight="700" letter-spacing="-0.8">${escapeXml(item.Name)}</text>
  <rect x="4" y="84" width="64" height="3" rx="1.5" fill="${accent}" opacity="0.85"/>
</svg>`;
  }

  if (imageType === "Backdrop") {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${c1}"/>
      <stop offset="100%" stop-color="${c2}"/>
    </linearGradient>
    <radialGradient id="glow1" cx="78%" cy="32%" r="54%">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.42"/>
      <stop offset="100%" stop-color="${accent}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="glow2" cx="25%" cy="82%" r="48%">
      <stop offset="0%" stop-color="${c1}" stop-opacity="0.45"/>
      <stop offset="100%" stop-color="${c2}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="1280" height="720" fill="url(#bg)"/>
  <rect width="1280" height="720" fill="url(#glow1)"/>
  <rect width="1280" height="720" fill="url(#glow2)"/>
  <circle cx="980" cy="230" r="240" fill="none" stroke="${accent}" stroke-opacity="0.16" stroke-width="1.5"/>
  <circle cx="980" cy="230" r="150" fill="none" stroke="#ffffff" stroke-opacity="0.09" stroke-width="1"/>
  <path d="M0 590 Q 420 510 880 575 T 1280 520 L 1280 720 L 0 720 Z" fill="#000000" fill-opacity="0.18"/>
</svg>`;
  }

  if (imageType === "Thumb" || item.Type === "Episode") {
    const lines = wrapTitle(title, 26);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${c1}"/>
      <stop offset="100%" stop-color="${c2}"/>
    </linearGradient>
    <radialGradient id="glow" cx="76%" cy="28%" r="58%">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.34"/>
      <stop offset="100%" stop-color="${accent}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="960" height="540" fill="url(#bg)"/>
  <rect width="960" height="540" fill="url(#glow)"/>
  <circle cx="760" cy="140" r="190" fill="none" stroke="${accent}" stroke-opacity="0.14" stroke-width="1.5"/>
  <circle cx="760" cy="140" r="120" fill="none" stroke="#ffffff" stroke-opacity="0.08" stroke-width="1"/>
  <rect x="48" y="48" width="864" height="444" rx="22" fill="none" stroke="#ffffff" stroke-opacity="0.08"/>
  ${lines
    .map(
      (line, idx) =>
        `<text x="64" y="${336 + idx * 46}" fill="#f5f5f7" font-family="Avenir Next, SF Pro Display, sans-serif" font-size="38" font-weight="600" letter-spacing="-0.6">${escapeXml(line)}</text>`,
    )
    .join("\n  ")}
  <text x="64" y="${348 + lines.length * 42}" fill="#d4d4d8" font-family="Avenir Next, SF Pro Text, sans-serif" font-size="20" opacity="0.82">${escapeXml(sub)}</text>
</svg>`;
  }

  // 2:3 vertical poster
  const lines = wrapTitle(title, 15);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="420" height="630" viewBox="0 0 420 630">
  <defs>
    <linearGradient id="pbg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${c1}"/>
      <stop offset="100%" stop-color="${c2}"/>
    </linearGradient>
    <radialGradient id="pglow" cx="50%" cy="26%" r="60%">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.4"/>
      <stop offset="100%" stop-color="${accent}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="420" height="630" fill="url(#pbg)"/>
  <rect width="420" height="630" fill="url(#pglow)"/>
  <circle cx="210" cy="215" r="110" fill="none" stroke="${accent}" stroke-opacity="0.22" stroke-width="1.5"/>
  <circle cx="210" cy="215" r="68" fill="none" stroke="#ffffff" stroke-opacity="0.12" stroke-width="1"/>
  <line x1="36" y1="410" x2="96" y2="410" stroke="${accent}" stroke-width="2.5" stroke-linecap="round"/>
  ${lines
    .map(
      (line, idx) =>
        `<text x="36" y="${456 + idx * 38}" fill="#f5f5f7" font-family="Avenir Next, SF Pro Display, sans-serif" font-size="30" font-weight="600" letter-spacing="-0.5">${escapeXml(line)}</text>`,
    )
    .join("\n  ")}
  <text x="36" y="${466 + lines.length * 36}" fill="#d4d4d8" font-family="Avenir Next, SF Pro Text, sans-serif" font-size="15" opacity="0.82">${escapeXml(sub)}</text>
</svg>`;
}

export async function startMockEmbyServer({
  port = 0,
  mediaPath = null,
  validToken = "mock-emby-token-001",
  serverName = "Studio NAS",
} = {}) {
  const state = {
    serverName,
    validToken,
    userId: "user-demo-1",
    positions: new Map([
      ["ep-1", Math.round(1.5 * TICKS_PER_SECOND)],
      ["ep-2", 0],
      ["movie-1", Math.round(2892 * TICKS_PER_SECOND)],
      ["movie-2", 0],
    ]),
    played: new Set(["movie-3"]),
    favorites: new Set(["movie-2", "series-1"]),
    events: [],
    streamRequests: [],
    logoutCount: 0,
  };

  const libraries = [
    { Id: "lib-movies", Name: "Movies", Type: "CollectionFolder", CollectionType: "movies" },
    { Id: "lib-shows", Name: "TV Shows", Type: "CollectionFolder", CollectionType: "tvshows" },
    { Id: "lib-collections", Name: "Collections", Type: "CollectionFolder", CollectionType: "boxsets" },
  ];

  const baseCatalog = [
    {
      Id: "movie-1",
      ParentId: "lib-movies",
      Type: "Movie",
      Name: "Blade Runner 2049",
      Taglines: ["The key to the future is finally unearthed."],
      Overview:
        "Young Blade Runner K's discovery of a long-buried secret leads him to track down former Blade Runner Rick Deckard, who's been missing for thirty years.",
      ProductionYear: 2017,
      PremiereDate: "2017-10-06T00:00:00Z",
      DateCreated: "2026-11-18T10:00:00Z",
      OfficialRating: "R",
      CommunityRating: 8.0,
      Genres: ["Sci-Fi", "Drama", "Mystery"],
      Studios: [{ Name: "Alcon Entertainment" }, { Name: "Columbia Pictures" }],
      RunTimeTicks: 9840 * TICKS_PER_SECOND,
      ImageTags: { Primary: "p-m1", Thumb: "t-m1", Logo: "l-m1" },
      BackdropImageTags: ["b-m1"],
      ImageBlurHashes: { Primary: { "p-m1": "LEHV6nWB2yk8pyo0adR*.7kCMdnj" } },
      People: [
        { Id: "per-1", Name: "Ryan Gosling", Role: "K", Type: "Actor" },
        { Id: "per-2", Name: "Harrison Ford", Role: "Rick Deckard", Type: "Actor" },
        { Id: "per-3", Name: "Ana de Armas", Role: "Joi", Type: "Actor" },
        { Id: "per-4", Name: "Denis Villeneuve", Role: "Director", Type: "Director" },
      ],
      MediaSources: [
        {
          Id: "ms-m1-4k",
          Name: "2160p HDR10 Remux",
          Container: "mkv",
          MediaStreams: [
            { Type: "Video", Index: 0, Width: 3840, Height: 2160, Codec: "hevc", VideoRange: "HDR10", IsDefault: true },
            { Type: "Audio", Index: 1, Codec: "truehd", Channels: 8, Language: "eng", DisplayTitle: "English · TrueHD 7.1", IsDefault: true },
            { Type: "Audio", Index: 2, Codec: "dts", Channels: 6, Language: "jpn", DisplayTitle: "Japanese · DTS 5.1", IsDefault: false },
            { Type: "Subtitle", Index: 3, Codec: "pgs", Language: "eng", DisplayTitle: "English (Embedded)", IsExternal: false, IsDefault: false },
            {
              Type: "Subtitle",
              Index: 4,
              Codec: "subrip",
              Language: "eng",
              DisplayTitle: "English (External SRT)",
              IsExternal: true,
              DeliveryUrl: "/Videos/movie-1/subtitles.srt",
            },
          ],
        },
        {
          Id: "ms-m1-1080p",
          Name: "1080p Web-DL",
          Container: "mp4",
          MediaStreams: [
            { Type: "Video", Index: 0, Width: 1920, Height: 1080, Codec: "h264", IsDefault: true },
            { Type: "Audio", Index: 1, Codec: "aac", Channels: 6, Language: "eng", IsDefault: true },
          ],
        },
      ],
      _palette: ["#3a2216", "#111319", "#f59e0b"],
    },
    {
      Id: "movie-2",
      ParentId: "lib-movies",
      Type: "Movie",
      Name: "Dune: Part Two",
      Taglines: ["Long live the fighters."],
      Overview:
        "Paul Atreides unites with Chani and the Fremen while seeking revenge against the conspirators who destroyed his family.",
      ProductionYear: 2024,
      PremiereDate: "2024-03-01T00:00:00Z",
      DateCreated: "2026-11-24T12:00:00Z",
      OfficialRating: "PG-13",
      CommunityRating: 8.6,
      Genres: ["Sci-Fi", "Adventure"],
      Studios: [{ Name: "Legendary Pictures" }],
      RunTimeTicks: 9960 * TICKS_PER_SECOND,
      ImageTags: { Primary: "p-m2", Thumb: "t-m2" },
      BackdropImageTags: ["b-m2"],
      ImageBlurHashes: { Primary: { "p-m2": "L6PZfSi_.AyE_3t7t7R**0o#DgR4" } },
      People: [
        { Id: "per-5", Name: "Timothée Chalamet", Role: "Paul Atreides", Type: "Actor" },
        { Id: "per-6", Name: "Zendaya", Role: "Chani", Type: "Actor" },
        { Id: "per-4", Name: "Denis Villeneuve", Role: "Director", Type: "Director" },
      ],
      MediaSources: [
        {
          Id: "ms-m2-4k",
          Name: "2160p Dolby Vision",
          Container: "mkv",
          MediaStreams: [
            { Type: "Video", Index: 0, Width: 3840, Height: 2160, Codec: "hevc", VideoRange: "DV", IsDefault: true },
            { Type: "Audio", Index: 1, Codec: "eac3", Channels: 6, Language: "eng", IsDefault: true },
          ],
        },
      ],
      _palette: ["#4a3219", "#14110f", "#eab308"],
    },
    {
      Id: "movie-3",
      ParentId: "lib-movies",
      Type: "Movie",
      Name: "Arrival",
      Overview:
        "Linguistics professor Louise Banks leads an elite team of investigators when gigantic spaceships touch down in twelve locations around the world.",
      ProductionYear: 2016,
      PremiereDate: "2016-11-11T00:00:00Z",
      DateCreated: "2026-11-12T08:00:00Z",
      OfficialRating: "PG-13",
      CommunityRating: 7.9,
      Genres: ["Sci-Fi", "Drama"],
      Studios: [{ Name: "Paramount Pictures" }],
      RunTimeTicks: 6960 * TICKS_PER_SECOND,
      ImageTags: { Primary: "p-m3", Thumb: "t-m3" },
      BackdropImageTags: ["b-m3"],
      People: [
        { Id: "per-7", Name: "Amy Adams", Role: "Louise Banks", Type: "Actor" },
        { Id: "per-8", Name: "Jeremy Renner", Role: "Ian Donnelly", Type: "Actor" },
      ],
      MediaSources: [
        {
          Id: "ms-m3",
          Name: "1080p Blu-ray",
          Container: "mkv",
          MediaStreams: [
            { Type: "Video", Index: 0, Width: 1920, Height: 1080, Codec: "h264", IsDefault: true },
            { Type: "Audio", Index: 1, Codec: "dts", Channels: 6, Language: "eng", IsDefault: true },
          ],
        },
      ],
      _palette: ["#25303b", "#0f1419", "#93c5fd"],
    },
    {
      Id: "movie-4",
      ParentId: "lib-movies",
      Type: "Movie",
      Name: "Spirited Away",
      Overview:
        "During her family's move to the suburbs, a sullen ten-year-old girl wanders into a world ruled by gods, witches, and spirits.",
      ProductionYear: 2001,
      PremiereDate: "2001-07-20T00:00:00Z",
      DateCreated: "2026-11-20T09:00:00Z",
      OfficialRating: "PG",
      CommunityRating: 8.6,
      Genres: ["Animation", "Fantasy"],
      Studios: [{ Name: "Studio Ghibli" }],
      RunTimeTicks: 7500 * TICKS_PER_SECOND,
      ImageTags: { Primary: "p-m4", Thumb: "t-m4" },
      BackdropImageTags: ["b-m4"],
      People: [
        { Id: "per-9", Name: "Rumi Hiiragi", Role: "Chihiro", Type: "Actor" },
        { Id: "per-10", Name: "Hayao Miyazaki", Role: "Director", Type: "Director" },
      ],
      MediaSources: [{ Id: "ms-m4", Name: "1080p Remux", Container: "mkv", MediaStreams: [] }],
      _palette: ["#1e3a3a", "#0f171c", "#5eead4"],
    },
    {
      Id: "movie-5",
      ParentId: "lib-movies",
      Type: "Movie",
      Name: "Past Lives",
      Overview:
        "Nora and Hae Sung, two deeply connected childhood friends, are wrested apart after Nora's family emigrates from South Korea.",
      ProductionYear: 2023,
      PremiereDate: "2023-06-02T00:00:00Z",
      DateCreated: "2026-11-22T09:00:00Z",
      OfficialRating: "PG-13",
      CommunityRating: 7.8,
      Genres: ["Drama", "Romance"],
      Studios: [{ Name: "A24" }],
      RunTimeTicks: 6360 * TICKS_PER_SECOND,
      ImageTags: { Primary: "p-m5", Thumb: "t-m5" },
      BackdropImageTags: ["b-m5"],
      People: [
        { Id: "per-11", Name: "Greta Lee", Role: "Nora", Type: "Actor" },
        { Id: "per-12", Name: "Teo Yoo", Role: "Hae Sung", Type: "Actor" },
      ],
      MediaSources: [{ Id: "ms-m5", Name: "1080p Web-DL", Container: "mp4", MediaStreams: [] }],
      _palette: ["#2c2338", "#13111a", "#c4b5fd"],
    },
    {
      Id: "series-1",
      ParentId: "lib-shows",
      Type: "Series",
      Name: "Frieren: Beyond Journey's End",
      Taglines: ["An adventure that begins after the quest is over."],
      Overview:
        "After a ten-year quest alongside the hero Himmel and his party, the elven mage Frieren begins a quiet journey to understand humanity.",
      ProductionYear: 2023,
      PremiereDate: "2023-09-29T00:00:00Z",
      DateCreated: "2026-11-25T14:00:00Z",
      OfficialRating: "TV-14",
      CommunityRating: 8.9,
      Genres: ["Animation", "Fantasy", "Adventure"],
      Studios: [{ Name: "Madhouse" }],
      RunTimeTicks: 1440 * TICKS_PER_SECOND,
      ImageTags: { Primary: "p-s1", Thumb: "t-s1" },
      BackdropImageTags: ["b-s1"],
      ImageBlurHashes: { Primary: { "p-s1": "LEHV6nWB2yk8pyo0adR*.7kCMdnj" } },
      People: [
        { Id: "per-13", Name: "Atsumi Tanezaki", Role: "Frieren", Type: "Actor" },
        { Id: "per-14", Name: "Kana Ichinose", Role: "Fern", Type: "Actor" },
        { Id: "per-15", Name: "Chiaki Kobayashi", Role: "Stark", Type: "Actor" },
      ],
      _palette: ["#1e2b3c", "#0f131b", "#7dd3fc"],
    },
    {
      Id: "series-2",
      ParentId: "lib-shows",
      Type: "Series",
      Name: "Andor",
      Overview:
        "In an era filled with danger, deception and intrigue, Cassian Andor embarks on a path destined to turn him into a rebel hero.",
      ProductionYear: 2022,
      PremiereDate: "2022-09-21T00:00:00Z",
      DateCreated: "2026-11-19T11:00:00Z",
      OfficialRating: "TV-14",
      CommunityRating: 8.4,
      Genres: ["Sci-Fi", "Drama", "Thriller"],
      Studios: [{ Name: "Lucasfilm" }],
      RunTimeTicks: 2700 * TICKS_PER_SECOND,
      ImageTags: { Primary: "p-s2", Thumb: "t-s2" },
      BackdropImageTags: ["b-s2"],
      People: [
        { Id: "per-16", Name: "Diego Luna", Role: "Cassian Andor", Type: "Actor" },
        { Id: "per-17", Name: "Stellan Skarsgård", Role: "Luthen Rael", Type: "Actor" },
      ],
      _palette: ["#332421", "#131012", "#fb923c"],
    },
    {
      Id: "series-3",
      ParentId: "lib-shows",
      Type: "Series",
      Name: "Severance",
      Overview:
        "Mark leads a team of office workers whose memories have been surgically divided between their work and personal lives.",
      ProductionYear: 2022,
      PremiereDate: "2022-02-18T00:00:00Z",
      DateCreated: "2026-11-23T16:00:00Z",
      OfficialRating: "TV-MA",
      CommunityRating: 8.7,
      Genres: ["Sci-Fi", "Mystery", "Thriller"],
      Studios: [{ Name: "Fifth Season" }],
      RunTimeTicks: 3000 * TICKS_PER_SECOND,
      ImageTags: { Primary: "p-s3", Thumb: "t-s3" },
      BackdropImageTags: ["b-s3"],
      People: [
        { Id: "per-18", Name: "Adam Scott", Role: "Mark Scout", Type: "Actor" },
        { Id: "per-19", Name: "Britt Lower", Role: "Helly R.", Type: "Actor" },
      ],
      _palette: ["#16302b", "#0d1414", "#6ee7b7"],
    },
    {
      Id: "col-1",
      ParentId: "lib-collections",
      Type: "BoxSet",
      Name: "Villeneuve Sci-Fi",
      Overview: "Atmospheric science fiction features directed by Denis Villeneuve.",
      ProductionYear: 2024,
      DateCreated: "2026-11-21T10:00:00Z",
      ChildCount: 3,
      Genres: ["Sci-Fi", "Drama"],
      ImageTags: { Primary: "p-c1" },
      BackdropImageTags: ["b-c1"],
      _childIds: ["movie-3", "movie-1", "movie-2"],
      _palette: ["#31271e", "#121114", "#fcd34d"],
    },
    {
      Id: "col-2",
      ParentId: "lib-collections",
      Type: "BoxSet",
      Name: "Animated Journeys",
      Overview: "Hand-crafted fantasy worlds and quiet character odysseys.",
      ProductionYear: 2023,
      DateCreated: "2026-11-15T10:00:00Z",
      ChildCount: 2,
      Genres: ["Animation", "Fantasy"],
      ImageTags: { Primary: "p-c2" },
      BackdropImageTags: ["b-c2"],
      _childIds: ["movie-4", "series-1"],
      _palette: ["#1e3240", "#0e141a", "#38bdf8"],
    },
  ];

  const seasonsBySeries = {
    "series-1": [
      { Id: "season-1", SeriesId: "series-1", Type: "Season", Name: "Season 1", IndexNumber: 1 },
      { Id: "season-2", SeriesId: "series-1", Type: "Season", Name: "Season 2", IndexNumber: 2 },
    ],
    "series-2": [
      { Id: "season-andor-1", SeriesId: "series-2", Type: "Season", Name: "Season 1", IndexNumber: 1 },
    ],
    "series-3": [
      { Id: "season-sev-1", SeriesId: "series-3", Type: "Season", Name: "Season 1", IndexNumber: 1 },
    ],
  };

  const episodesTemplate = [
    {
      Id: "ep-1",
      Type: "Episode",
      SeriesId: "series-1",
      SeriesName: "Frieren: Beyond Journey's End",
      SeasonId: "season-1",
      SeasonName: "Season 1",
      ParentIndexNumber: 1,
      IndexNumber: 1,
      Name: "The Journey's End",
      Overview: "Frieren and her companions return to the capital after defeating the Demon King, promising to watch the next meteor shower fifty years later.",
      CommunityRating: 8.8,
      RunTimeTicks: 6 * TICKS_PER_SECOND,
      ImageTags: { Primary: "p-ep1" },
      MediaSources: [
        {
          Id: "ms-ep-1",
          Name: "1080p HEVC",
          Container: "mp4",
          MediaStreams: [
            { Type: "Video", Index: 0, Width: 1920, Height: 1080, Codec: "hevc", IsDefault: true },
            { Type: "Audio", Index: 1, Codec: "aac", Channels: 2, Language: "jpn", IsDefault: true },
            {
              Type: "Subtitle",
              Index: 2,
              Codec: "srt",
              Language: "eng",
              DisplayTitle: "Mock English (External)",
              IsExternal: true,
              DeliveryUrl: "/Videos/ep-1/subtitles.srt",
            },
          ],
        },
      ],
      Chapters: [
        { Name: "Intro", StartPositionTicks: 0, MarkerType: "IntroStart" },
        { Name: "Main Story", StartPositionTicks: Math.round(2.5 * TICKS_PER_SECOND), MarkerType: "IntroEnd" },
      ],
      _palette: ["#1e2b3c", "#0f131b", "#7dd3fc"],
    },
    {
      Id: "ep-2",
      Type: "Episode",
      SeriesId: "series-1",
      SeriesName: "Frieren: Beyond Journey's End",
      SeasonId: "season-1",
      SeasonName: "Season 1",
      ParentIndexNumber: 1,
      IndexNumber: 2,
      Name: "It Didn't Have to Be Magic",
      Overview: "Frieren visits Heiter in the forest and begins tutoring a determined young apprentice named Fern.",
      CommunityRating: 8.7,
      RunTimeTicks: 6 * TICKS_PER_SECOND,
      ImageTags: { Primary: "p-ep2" },
      MediaSources: [{ Id: "ms-ep-2", Name: "1080p HEVC", Container: "mp4", MediaStreams: [] }],
      Chapters: [
        { Name: "Intro", StartPositionTicks: 0 },
        { Name: "Main Story", StartPositionTicks: Math.round(2.0 * TICKS_PER_SECOND) },
      ],
      _palette: ["#203044", "#0f141c", "#93c5fd"],
    },
    {
      Id: "ep-3",
      Type: "Episode",
      SeriesId: "series-1",
      SeriesName: "Frieren: Beyond Journey's End",
      SeasonId: "season-1",
      SeasonName: "Season 1",
      ParentIndexNumber: 1,
      IndexNumber: 3,
      Name: "Killing Magic",
      Overview: "Frieren and Fern travel to a northern village where the seal on an ancient demon has begun to weaken.",
      CommunityRating: 8.9,
      RunTimeTicks: 1440 * TICKS_PER_SECOND,
      ImageTags: { Primary: "p-ep3" },
      MediaSources: [{ Id: "ms-ep-3", Name: "1080p HEVC", Container: "mp4", MediaStreams: [] }],
      _palette: ["#252742", "#10121c", "#a5b4fc"],
    },
    {
      Id: "ep-4",
      Type: "Episode",
      SeriesId: "series-1",
      SeriesName: "Frieren: Beyond Journey's End",
      SeasonId: "season-2",
      SeasonName: "Season 2",
      ParentIndexNumber: 2,
      IndexNumber: 1,
      Name: "Northward Once More",
      Overview: "With Fern now a first-class mage, the party sets out across the northern plateau toward Ende.",
      CommunityRating: 9.0,
      RunTimeTicks: 1440 * TICKS_PER_SECOND,
      ImageTags: { Primary: "p-ep4" },
      MediaSources: [{ Id: "ms-ep-4", Name: "1080p HEVC", Container: "mp4", MediaStreams: [] }],
      _palette: ["#1c343d", "#0e151a", "#67e8f9"],
    },
    {
      Id: "ep-andor-1",
      Type: "Episode",
      SeriesId: "series-2",
      SeriesName: "Andor",
      SeasonId: "season-andor-1",
      SeasonName: "Season 1",
      ParentIndexNumber: 1,
      IndexNumber: 1,
      Name: "Kassa",
      Overview: "Cassian Andor's reckless search for his missing sister triggers an Imperial corporate investigation on Morlana One.",
      CommunityRating: 8.1,
      RunTimeTicks: 2460 * TICKS_PER_SECOND,
      ImageTags: { Primary: "p-a1" },
      MediaSources: [{ Id: "ms-a1", Name: "4K HDR", Container: "mp4", MediaStreams: [] }],
      _palette: ["#332421", "#131012", "#fb923c"],
    },
    {
      Id: "ep-sev-1",
      Type: "Episode",
      SeriesId: "series-3",
      SeriesName: "Severance",
      SeasonId: "season-sev-1",
      SeasonName: "Season 1",
      ParentIndexNumber: 1,
      IndexNumber: 1,
      Name: "Good News About Hell",
      Overview: "Mark is promoted to lead a team of severed employees at Lumon Industries as a skeptical new recruit arrives.",
      CommunityRating: 8.6,
      RunTimeTicks: 3420 * TICKS_PER_SECOND,
      ImageTags: { Primary: "p-sv1" },
      MediaSources: [{ Id: "ms-sv1", Name: "4K HDR", Container: "mp4", MediaStreams: [] }],
      _palette: ["#16302b", "#0d1414", "#6ee7b7"],
    },
  ];

  function hydrateItem(raw) {
    const pos = state.positions.get(raw.Id) ?? 0;
    const isPlayed = state.played.has(raw.Id);
    const isFav = state.favorites.has(raw.Id);
    const clean = { ...raw };
    delete clean._palette;
    delete clean._childIds;

    let unplayedItemCount;
    if (raw.Type === "Series") {
      const eps = episodesTemplate.filter((e) => e.SeriesId === raw.Id);
      unplayedItemCount = eps.filter((e) => !state.played.has(e.Id)).length;
    }

    clean.UserData = {
      PlaybackPositionTicks: raw.Type === "Series" ? 0 : pos,
      Played: isPlayed,
      IsFavorite: isFav,
      ...(unplayedItemCount != null ? { UnplayedItemCount: unplayedItemCount } : {}),
    };
    return clean;
  }

  const allRawById = new Map([
    ...baseCatalog.map((item) => [item.Id, item]),
    ...episodesTemplate.map((item) => [item.Id, item]),
  ]);

  function isAuthorized(req, url) {
    const token = req.headers["x-emby-token"];
    if (token === state.validToken) return true;
    const auth = String(req.headers["x-emby-authorization"] ?? req.headers.authorization ?? "");
    if (auth.includes(`Token="${state.validToken}"`)) return true;
    if (url.searchParams.get("api_key") === state.validToken) return true;
    return false;
  }

  function applyQuerySort(list, sortBy, sortOrder) {
    const dir = sortOrder === "Descending" ? -1 : 1;
    const sorted = [...list];
    sorted.sort((a, b) => {
      switch (sortBy) {
        case "DateCreated":
          return String(a.DateCreated ?? "").localeCompare(String(b.DateCreated ?? "")) * dir;
        case "PremiereDate":
          return String(a.PremiereDate ?? "").localeCompare(String(b.PremiereDate ?? "")) * dir;
        case "CommunityRating":
          return ((a.CommunityRating ?? 0) - (b.CommunityRating ?? 0)) * dir;
        default:
          return String(a.Name ?? "").localeCompare(String(b.Name ?? "")) * dir;
      }
    });
    return sorted;
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = url.pathname;

    if (req.method === "GET" && pathname === "/__fixture/events") {
      return sendJson(res, 200, {
        events: state.events,
        positions: Object.fromEntries(state.positions.entries()),
        played: [...state.played],
        favorites: [...state.favorites],
        streamRequests: state.streamRequests,
        logoutCount: state.logoutCount,
      });
    }

    if (req.method === "GET" && pathname === "/System/Info/Public") {
      return sendJson(res, 200, {
        Id: "mock-server-001",
        ServerName: state.serverName,
        Version: "4.8.10.0",
        ProductName: "Emby Server (Mock)",
      });
    }

    if (req.method === "POST" && pathname === "/Users/AuthenticateByName") {
      const body = await readJsonBody(req);
      if (!body.Username) {
        return sendJson(res, 401, { error: "Username required" });
      }
      return sendJson(res, 200, {
        AccessToken: state.validToken,
        ServerId: "mock-server-001",
        User: { Id: state.userId, Name: body.Username },
      });
    }

    const imgMatch = pathname.match(/^\/Items\/([^/]+)\/Images\/(Primary|Backdrop|Thumb|Logo)$/);
    if (req.method === "GET" && imgMatch) {
      const [, itemId, imageType] = imgMatch;
      const item = allRawById.get(itemId) ?? { Name: itemId, Type: "Movie" };
      const svg = makeArtworkSvg(item, imageType);
      res.writeHead(200, {
        "Content-Type": "image/svg+xml; charset=utf-8",
        "Content-Length": Buffer.byteLength(svg),
        "Cache-Control": "public, max-age=300",
      });
      res.end(svg);
      return;
    }

    if (
      req.method === "GET" &&
      (/^\/Videos\/[^/]+\/subtitles\.srt$/.test(pathname) ||
        /^\/Videos\/[^/]+\/[^/]+\/Subtitles\/\d+\/Stream\.\w+$/.test(pathname))
    ) {
      const srt =
        "1\n00:00:00,100 --> 00:00:02,400\n[Mock Emby External Subtitle] Intro Sequence\n\n" +
        "2\n00:00:02,500 --> 00:00:05,800\n[Mock Emby External Subtitle] Main Story Resumed\n";
      res.writeHead(200, {
        "Content-Type": "application/x-subrip; charset=utf-8",
        "Content-Length": Buffer.byteLength(srt),
      });
      res.end(srt);
      return;
    }

    // All remaining endpoints require Emby authentication.
    if (!isAuthorized(req, url)) {
      return sendJson(res, 401, { error: "Unauthorized: missing or invalid token" });
    }

    if (req.method === "GET" && pathname === `/Users/${state.userId}`) {
      return sendJson(res, 200, { Id: state.userId, Name: "demo" });
    }

    if (req.method === "POST" && pathname === "/Sessions/Logout") {
      state.logoutCount += 1;
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === "GET" && pathname === `/Users/${state.userId}/Views`) {
      return sendJson(res, 200, { Items: libraries, TotalRecordCount: libraries.length });
    }

    if (req.method === "GET" && pathname === `/Users/${state.userId}/Items/Resume`) {
      const resumable = [...allRawById.values()]
        .filter((item) => item.Type !== "Series" && (state.positions.get(item.Id) ?? 0) > 0)
        .map(hydrateItem);
      return sendJson(res, 200, { Items: resumable, TotalRecordCount: resumable.length });
    }

    if (req.method === "GET" && pathname === "/Shows/NextUp") {
      const nextUp = episodesTemplate
        .filter((ep) => ep.Id === "ep-2" || ep.Id === "ep-andor-1" || ep.Id === "ep-sev-1")
        .map(hydrateItem);
      return sendJson(res, 200, { Items: nextUp, TotalRecordCount: nextUp.length });
    }

    if (req.method === "GET" && pathname === `/Users/${state.userId}/Items/Latest`) {
      const parentId = url.searchParams.get("ParentId");
      const limit = Number(url.searchParams.get("Limit") ?? 16);
      const list = baseCatalog
        .filter((item) => !parentId || item.ParentId === parentId)
        .sort((a, b) => String(b.DateCreated ?? "").localeCompare(String(a.DateCreated ?? "")))
        .slice(0, limit)
        .map(hydrateItem);
      // Real Emby/Jellyfin `/Items/Latest` returns a raw JSON array.
      return sendJson(res, 200, list);
    }

    if (req.method === "GET" && pathname === "/Genres") {
      const parentId = url.searchParams.get("ParentId");
      const genreSet = new Set();
      for (const item of baseCatalog) {
        if (parentId && item.ParentId !== parentId) continue;
        for (const g of item.Genres ?? []) genreSet.add(g);
      }
      const items = [...genreSet]
        .sort()
        .map((name) => ({ Id: `genre-${name.toLowerCase()}`, Name: name }));
      return sendJson(res, 200, { Items: items, TotalRecordCount: items.length });
    }

    const itemDetailMatch = pathname.match(new RegExp(`^/Users/${state.userId}/Items/([^/]+)$`));
    if (req.method === "GET" && itemDetailMatch) {
      const item = allRawById.get(itemDetailMatch[1]);
      if (!item) return sendJson(res, 404, { error: "Item not found" });
      return sendJson(res, 200, hydrateItem(item));
    }

    if (req.method === "GET" && pathname === `/Users/${state.userId}/Items`) {
      const parentId = url.searchParams.get("ParentId");
      const searchTerm = (url.searchParams.get("SearchTerm") ?? "").trim().toLowerCase();
      const typesRaw = url.searchParams.get("IncludeItemTypes");
      const allowedTypes = typesRaw ? new Set(typesRaw.split(",").map((s) => s.trim())) : null;
      const filtersRaw = url.searchParams.get("Filters");
      const filters = filtersRaw ? new Set(filtersRaw.split(",").map((s) => s.trim())) : new Set();
      const genreFilter = url.searchParams.get("Genres");
      const sortBy = url.searchParams.get("SortBy") ?? "SortName";
      const sortOrder = url.searchParams.get("SortOrder") ?? "Ascending";
      const startIndex = Number(url.searchParams.get("StartIndex") ?? 0);
      const limit = Number(url.searchParams.get("Limit") ?? 60);

      let pool;
      const parentCollection = parentId ? baseCatalog.find((i) => i.Id === parentId && i.Type === "BoxSet") : null;
      if (parentCollection) {
        pool = (parentCollection._childIds ?? [])
          .map((id) => allRawById.get(id))
          .filter(Boolean);
      } else if (searchTerm) {
        const seriesParentById = new Map(
          baseCatalog.filter((i) => i.Type === "Series").map((s) => [s.Id, s.ParentId]),
        );
        pool = [...baseCatalog, ...episodesTemplate].filter((item) => {
          if (!parentId) return true;
          if (item.ParentId === parentId) return true;
          return item.SeriesId ? seriesParentById.get(item.SeriesId) === parentId : false;
        });
      } else {
        pool = baseCatalog.filter((item) => !parentId || item.ParentId === parentId);
      }

      if (allowedTypes && !parentCollection) {
        pool = pool.filter((item) => allowedTypes.has(item.Type));
      }
      if (searchTerm) {
        pool = pool.filter(
          (item) =>
            String(item.Name ?? "").toLowerCase().includes(searchTerm) ||
            String(item.SeriesName ?? "").toLowerCase().includes(searchTerm) ||
            String(item.Overview ?? "").toLowerCase().includes(searchTerm),
        );
      }
      const personIds = url.searchParams.get("PersonIds")?.split(",");
      const personName = url.searchParams.get("Person");
      if (personIds || personName) {
        pool = pool.filter((item) => item.People?.some((p) =>
          personIds ? personIds.includes(p.Id) : p.Name === personName));
      }
      if (genreFilter) {
        pool = pool.filter((item) => (item.Genres ?? []).includes(genreFilter));
      }
      if (filters.has("IsPlayed")) {
        pool = pool.filter((item) => state.played.has(item.Id));
      }
      if (filters.has("IsUnplayed")) {
        pool = pool.filter((item) => !state.played.has(item.Id));
      }
      if (filters.has("IsFavorite")) {
        pool = pool.filter((item) => state.favorites.has(item.Id));
      }

      const sorted = parentCollection ? pool : applyQuerySort(pool, sortBy, sortOrder);
      const paged = sorted.slice(startIndex, startIndex + limit).map(hydrateItem);
      return sendJson(res, 200, { Items: paged, TotalRecordCount: sorted.length });
    }

    const seasonsMatch = pathname.match(/^\/Shows\/([^/]+)\/Seasons$/);
    if (req.method === "GET" && seasonsMatch) {
      const list = (seasonsBySeries[seasonsMatch[1]] ?? []).map(hydrateItem);
      return sendJson(res, 200, { Items: list, TotalRecordCount: list.length });
    }

    const episodesMatch = pathname.match(/^\/Shows\/([^/]+)\/Episodes$/);
    if (req.method === "GET" && episodesMatch) {
      const seriesId = episodesMatch[1];
      const seasonId = url.searchParams.get("SeasonId");
      const eps = episodesTemplate
        .filter((e) => e.SeriesId === seriesId && (!seasonId || e.SeasonId === seasonId))
        .map(hydrateItem);
      return sendJson(res, 200, { Items: eps, TotalRecordCount: eps.length });
    }

    const playbackInfoMatch = pathname.match(/^\/Items\/([^/]+)\/PlaybackInfo$/);
    if (req.method === "POST" && playbackInfoMatch) {
      const item = allRawById.get(playbackInfoMatch[1]);
      if (!item) return sendJson(res, 404, { error: "Item not found" });
      return sendJson(res, 200, {
        PlaySessionId: `mock-ps-${item.Id}-${Date.now()}`,
        MediaSources: item.MediaSources ?? [{ Id: `ms-${item.Id}`, Container: "mp4", MediaStreams: [] }],
      });
    }

    const playedMatch = pathname.match(new RegExp(`^/Users/${state.userId}/PlayedItems/([^/]+)(/Delete)?$`));
    if (playedMatch) {
      const [, itemId, legacyDel] = playedMatch;
      if (req.method === "POST" && !legacyDel) {
        state.played.add(itemId);
        state.positions.set(itemId, 0);
      } else if (req.method === "DELETE" || legacyDel) {
        state.played.delete(itemId);
      }
      return sendJson(res, 200, { Played: state.played.has(itemId) });
    }

    const favMatch = pathname.match(new RegExp(`^/Users/${state.userId}/FavoriteItems/([^/]+)(/Delete)?$`));
    if (favMatch) {
      const [, itemId, legacyDel] = favMatch;
      if (req.method === "POST" && !legacyDel) {
        state.favorites.add(itemId);
      } else if (req.method === "DELETE" || legacyDel) {
        state.favorites.delete(itemId);
      }
      return sendJson(res, 200, { IsFavorite: state.favorites.has(itemId) });
    }

    if (req.method === "GET" && /^\/Videos\/([^/]+)\/stream(\.[a-z0-9]+)?$/.test(pathname)) {
      state.streamRequests.push({
        path: pathname,
        range: req.headers.range ?? null,
        hasToken: true,
      });
      if (!mediaPath || !fs.existsSync(mediaPath)) {
        const fakeBytes = Buffer.from("MOCK_MP4_STREAM_BYTES");
        res.writeHead(200, {
          "Content-Type": "video/mp4",
          "Content-Length": fakeBytes.length,
          "Accept-Ranges": "bytes",
        });
        res.end(fakeBytes);
        return;
      }

      const stat = fs.statSync(mediaPath);
      const total = stat.size;
      const rangeHeader = req.headers.range;
      if (rangeHeader && rangeHeader.startsWith("bytes=")) {
        const [startRaw, endRaw] = rangeHeader.replace("bytes=", "").split("-");
        const start = Number.parseInt(startRaw, 10) || 0;
        const end = endRaw ? Math.min(total - 1, Number.parseInt(endRaw, 10)) : total - 1;
        res.writeHead(206, {
          "Content-Type": "video/mp4",
          "Accept-Ranges": "bytes",
          "Content-Range": `bytes ${start}-${end}/${total}`,
          "Content-Length": end - start + 1,
        });
        fs.createReadStream(mediaPath, { start, end }).pipe(res);
      } else {
        res.writeHead(200, {
          "Content-Type": "video/mp4",
          "Accept-Ranges": "bytes",
          "Content-Length": total,
        });
        fs.createReadStream(mediaPath).pipe(res);
      }
      return;
    }

    if (req.method === "GET" && /^\/Videos\/([^/]+)\/master\.m3u8$/.test(pathname)) {
      const m3u8 = "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-ENDLIST\n";
      res.writeHead(200, {
        "Content-Type": "application/vnd.apple.mpegurl",
        "Content-Length": Buffer.byteLength(m3u8),
      });
      res.end(m3u8);
      return;
    }

    if (
      req.method === "POST" &&
      (pathname === "/Sessions/Playing" ||
        pathname === "/Sessions/Playing/Progress" ||
        pathname === "/Sessions/Playing/Stopped")
    ) {
      const body = await readJsonBody(req);
      state.events.push({ endpoint: pathname, body, at: Date.now() });
      if (body.ItemId && typeof body.PositionTicks === "number") {
        state.positions.set(body.ItemId, body.PositionTicks);
      }
      res.writeHead(204);
      res.end();
      return;
    }

    sendJson(res, 404, { error: `Unhandled mock Emby route: ${req.method} ${pathname}` });
  });

  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    baseUrl,
    port: address.port,
    state,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

// Standalone fixture runner for interactive testing against Zoet desktop.
if (import.meta.url === `file://${process.argv[1]}`) {
  const portArg = process.argv.find((a) => a.startsWith("--port="));
  const mediaArg = process.argv.find((a) => a.startsWith("--media="));
  const nameArg = process.argv.find((a) => a.startsWith("--name="));
  const port = portArg ? Number(portArg.split("=")[1]) : 8096;
  const mediaPath = mediaArg ? mediaArg.split("=")[1] : null;
  const serverName = nameArg ? nameArg.split("=")[1] : "Studio NAS";

  startMockEmbyServer({ port, mediaPath, serverName }).then((srv) => {
    console.log(`Mock Emby server (${serverName}) listening at ${srv.baseUrl}`);
    if (mediaPath) console.log(`Streaming local media file: ${mediaPath}`);
  });
}
