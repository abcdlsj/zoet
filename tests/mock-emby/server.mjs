/**
 * Local Mock Emby Server (test fixture — NOT shipped with Zoet).
 *
 * Implements the minimal Emby REST API and HTTP Range video streaming needed to
 * verify the official `plugins/emby` plugin end-to-end:
 * - POST /Users/AuthenticateByName
 * - GET  /Users/:userId/Items (poster wall with resume ticks)
 * - GET  /Shows/:seriesId/Episodes (episodes with resume ticks & Intro chapters)
 * - GET  /Items/:id/Images/Primary (SVG poster art)
 * - GET  /Videos/:id/stream (HTTP Range MP4 stream requiring X-Emby-Token)
 * - GET  /Videos/:id/subtitles.srt (external SRT subtitle)
 * - POST /Sessions/Playing, /Sessions/Playing/Progress, /Sessions/Playing/Stopped
 * - GET  /__fixture/events (recorded session callbacks for assertions)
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

function makePosterSvg(title, subtitle) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">
  <rect width="640" height="360" fill="#18181d"/>
  <rect x="20" y="20" width="600" height="320" rx="16" fill="#222229" stroke="rgba(255,255,255,0.12)"/>
  <text x="48" y="176" fill="#f5f5f7" font-family="sans-serif" font-size="30" font-weight="600">${title}</text>
  <text x="48" y="214" fill="#a1a1aa" font-family="sans-serif" font-size="18">${subtitle}</text>
</svg>`;
}

export async function startMockEmbyServer({
  port = 0,
  mediaPath = null,
  validToken = "mock-emby-token-001",
} = {}) {
  const state = {
    validToken,
    userId: "user-demo-1",
    positions: new Map([
      ["ep-1", Math.round(1.5 * TICKS_PER_SECOND)], // 1.5s resume point
      ["ep-2", 0],
    ]),
    events: [],
    streamRequests: [],
  };

  const series = {
    Id: "series-1",
    Type: "Series",
    Name: "Frieren: Beyond Journey's End",
    Overview: "Mock Emby benchmark series for Zoet Phase 2 verification.",
    RunTimeTicks: 6 * TICKS_PER_SECOND,
    UserData: { PlaybackPositionTicks: state.positions.get("ep-1") },
  };

  function buildEpisodes() {
    return [
      {
        Id: "ep-1",
        Type: "Episode",
        SeriesName: series.Name,
        ParentIndexNumber: 1,
        IndexNumber: 1,
        Name: "The Journey's End",
        Overview: "First benchmark episode with resume ticks and intro chapter.",
        RunTimeTicks: 6 * TICKS_PER_SECOND,
        MediaSources: [{ Id: "ms-ep-1" }],
        UserData: { PlaybackPositionTicks: state.positions.get("ep-1") ?? 0 },
        Chapters: [
          { Name: "Intro", StartPositionTicks: 0 },
          { Name: "Main Story", StartPositionTicks: Math.round(2.5 * TICKS_PER_SECOND) },
        ],
        ExternalSubtitles: [
          {
            Title: "Mock English (External)",
            Language: "eng",
            Url: "/Videos/ep-1/subtitles.srt",
          },
        ],
      },
      {
        Id: "ep-2",
        Type: "Episode",
        SeriesName: series.Name,
        ParentIndexNumber: 1,
        IndexNumber: 2,
        Name: "It Didn't Have to Be Magic",
        Overview: "Second benchmark episode for next/prev and auto-play verification.",
        RunTimeTicks: 6 * TICKS_PER_SECOND,
        MediaSources: [{ Id: "ms-ep-2" }],
        UserData: { PlaybackPositionTicks: state.positions.get("ep-2") ?? 0 },
        Chapters: [
          { Name: "Intro", StartPositionTicks: 0 },
          { Name: "Main Story", StartPositionTicks: Math.round(2.0 * TICKS_PER_SECOND) },
        ],
      },
    ];
  }

  function isAuthorized(req) {
    const token = req.headers["x-emby-token"];
    if (token === state.validToken) return true;
    const auth = String(req.headers["x-emby-authorization"] ?? "");
    return auth.includes(`Token="${state.validToken}"`);
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = url.pathname;

    if (req.method === "GET" && pathname === "/__fixture/events") {
      return sendJson(res, 200, {
        events: state.events,
        positions: Object.fromEntries(state.positions.entries()),
        streamRequests: state.streamRequests,
      });
    }

    if (req.method === "POST" && pathname === "/Users/AuthenticateByName") {
      const body = await readJsonBody(req);
      if (!body.Username) {
        return sendJson(res, 401, { error: "Username required" });
      }
      return sendJson(res, 200, {
        AccessToken: state.validToken,
        User: { Id: state.userId, Name: body.Username },
      });
    }

    if (req.method === "GET" && pathname.endsWith("/Images/Primary")) {
      const svg = makePosterSvg(series.Name, "Mock Emby Library");
      res.writeHead(200, {
        "Content-Type": "image/svg+xml",
        "Content-Length": Buffer.byteLength(svg),
      });
      res.end(svg);
      return;
    }

    if (req.method === "GET" && /^\/Videos\/[^/]+\/subtitles\.srt$/.test(pathname)) {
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

    // All remaining Emby API and stream endpoints require X-Emby-Token.
    if (!isAuthorized(req)) {
      return sendJson(res, 401, { error: "Unauthorized: missing or invalid X-Emby-Token" });
    }

    if (req.method === "GET" && pathname === `/Users/${state.userId}/Items`) {
      series.UserData.PlaybackPositionTicks = state.positions.get("ep-1") ?? 0;
      return sendJson(res, 200, { Items: [series], TotalRecordCount: 1 });
    }

    if (req.method === "GET" && pathname === `/Shows/${series.Id}/Episodes`) {
      const episodes = buildEpisodes();
      return sendJson(res, 200, { Items: episodes, TotalRecordCount: episodes.length });
    }

    if (req.method === "GET" && /^\/Videos\/([^/]+)\/stream$/.test(pathname)) {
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
  const port = portArg ? Number(portArg.split("=")[1]) : 8096;
  const mediaPath = mediaArg ? mediaArg.split("=")[1] : null;

  startMockEmbyServer({ port, mediaPath }).then((srv) => {
    console.log(`Mock Emby server listening at ${srv.baseUrl}`);
    if (mediaPath) console.log(`Streaming local media file: ${mediaPath}`);
  });
}
