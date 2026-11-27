# Podcasts 官方插件（`media.podcasts`）设计文档

本文档记录 Zoet 官方播客客户端插件（`plugins/official/podcasts`）的竞品调研结论、信息架构、协议解析规范、播放控制与持久化设计。

遵循 `docs/DESIGN.md` 第五章的架构红线：Zoet 核心保持 100% 媒体源无关，所有播客订阅管理、RSS/Atom 解析、iTunes 检索、OPML 导入导出与队列状态完全收敛在沙箱插件 `media.podcasts` 内；音频解码与输出完全复用 Zoet 宿主 `libmpv` 播放管线。

---

## 1. 标杆播客客户端调研与提炼

| 客户端 | 核心优势 | 对 Zoet Podcasts 的启发 |
| :--- | :--- | :--- |
| **Apple Podcasts** | 清晰的两层结构（Home/Up Next → Library → Show 详情），1:1 方形封面网格，图文排版克制的 Show Notes，按单集记录进度与已播状态。 | 顶部极简导航（`New & Queue` / `Library` / `Discover`），单集行清晰呈现时长、剩余时间与进度条；视觉严格对齐 Zoet 中性单色毛玻璃美学。 |
| **Overcast** | 极致的播放效率与信息密度：顺手的倍速调节、非对称快退/快进（`-15s / +30s`）、一键添加 RSS 链接与 OPML 导入导出、无多余装饰。 | 底部常驻迷你 Now Playing 栏，所有高频操作（播停、`-15s` / `+30s`、倍速、章节跳转、睡眠定时器）一跳直达；支持直接粘贴任意 RSS/Atom URL 订阅。 |
| **Pocket Casts** | 行业标杆的「Up Next」播放队列（Play Next / Play Last / 上下调整顺序 / 队列剩余总时长按当前倍速折算）与睡眠定时器（定时 + 播完本集）。 | 以「New & Queue」作为默认主视图，上半区为可调整顺序的 Up Next 队列（实时显示折算倍速后的队列总时长），下半区为全部订阅的最新/进行中单集流；睡眠定时器同时支持分钟预设与「End of Episode」。 |
| **AntennaPod** | 开源生态中对 RSS 2.0 / Atom 1.0 / iTunes / Podcasting 2.0 兼容性最稳健的参考实现：条件请求缓存（`ETag` / `Last-Modified` → `304`）、Podlove Simple Chapters 与 JSON Chapters、严格的 Show Notes HTML 消毒与标准 OPML 2.0。 | 全自研零依赖 XML 解析器（兼容 Node 单测与浏览器沙箱）、完整支持 `ETag`/`Last-Modified` 增量刷新、支持 `psc:chapters` 与 `podcast:chapters` JSON 章节、严格白名单 HTML 消毒器与完整 OPML 2.0 导入导出。 |

---

## 2. 信息架构与核心视图

与官方 Emby 插件一致的「侧栏 + 主内容列」布局（共用 `@zoet/plugin-sdk/sidebar` 与 `sidebar.css`）：左侧固定侧栏，右侧主内容独立滚动，Now Playing 控制栏固定在主内容列底部（有活跃播客会话时显示）。侧栏可通过按钮或 `Cmd+\` / `Ctrl+\` 折叠为图标栏（状态保存在插件存储中），窗口宽度低于 720 px 时自动折叠，按钮改为以浮层展开；`↑` / `↓` 在条目间移动焦点。

```text
Sidebar: [ Up Next (队列数) ] [ Library ] [ Discover ] | Shows: 已订阅节目（小封面 + 未播数） | [ Refresh All ] [ Import / Export OPML ]
Main bar (节目页): [ ‹ 返回来源页 ]
──────────────────────────────────────────────────────────────────────────────────────────
  ├── Up Next     : Up Next 播放队列（排序/移除/总时长） + 全站最新单集流（Unplayed / In Progress / All）
  ├── Library     : 已订阅节目 1:1 方形封面网格（未播计数角标、最后更新日期）
  │      └── Show Detail : 节目头图与简介、刷新/全部标已播/退订、单集筛选与排序、
  │                        展开式 Show Notes（已消毒 HTML）与章节列表（点击直跳时间戳）
  ├── Discover    : RSS/Atom URL 直订输入框 + iTunes Search API 实时搜索（免 Key）+ 分类快捷词
  └── OPML Modal  : 上传 `.opml`/`.xml` 文件或粘贴 XML 批量导入；一键下载 `.opml` 或复制 XML
──────────────────────────────────────────────────────────────────────────────────────────
Now Playing Bar (pinned bottom):
  [Cover + Title/Show]  [-15s] [Play/Pause] [+30s] [Next]  [Seek + Chapters]  [Chapters] [1.25x] [Sleep] [Stop]
```

---

## 3. 网络、解析与缓存设计

### 3.1 RSS / Atom & Podcast Namespace 解析
- **零 DOM 依赖 XML 解析器（`src/lib/xml.ts`）**：纯 TypeScript 轻量解析器，完整处理 CDATA、XML/数字实体、属性与命名空间前缀，确保所有单测可在纯 Node Vitest 环境下零网络运行。
- **Feed 解析器（`src/lib/feedParser.ts`）**：
  - 支持 **RSS 2.0**（`<rss><channel><item>`、`<enclosure>`、`<media:content>`）及 **Atom 1.0**（`<feed><entry>`、`<link rel="enclosure">`）。
  - 提取 **iTunes 扩展字段**：`itunes:author`、`itunes:image`、`itunes:duration`（兼容 `HH:MM:SS`、`MM:SS`、纯秒数及小数）、`itunes:summary`、`itunes:season`、`itunes:episode`、`itunes:explicit`。
  - 提取 **章节信息**：
    1. 内联 **Podlove Simple Chapters**（`<psc:chapters><psc:chapter start="..." title="..." href="..." /></psc:chapters>`）；
    2. **Podcasting 2.0 JSON Chapters**（`<podcast:chapters url="..." type="application/json+chapters" />`，按需通过 `host.http.fetch` 拉取解析）；
    3. 当无显式章节数据时，可选从 Show Notes 中提取标准时间戳章节（如 `01:23 Topic`）。
- **Show Notes HTML 消毒（`src/lib/sanitizeHtml.ts`）**：
  - 采用严格标签与属性白名单（`p, br, a, strong, b, em, i, ul, ol, li, blockquote, code, pre, h1-h6, hr, span`），彻底剥离 `<script>`、`<style>`、`<iframe>`、内联事件属性（`on*`）及非 `http:`/`https:`/`mailto:` 链接，所有外链强制附带 `target="_blank" rel="noopener noreferrer"`。

### 3.2 条件刷新缓存（ETag / Last-Modified）
- 每个订阅记录保存上次响应的 `etag` 与 `lastModified`。
- 刷新时经由 `host.http.fetch` 附带 `If-None-Match` / `If-Modified-Since` 请求头：
  - 返回 `304 Not Modified` 时跳过解析，仅更新 `lastFetchedAt`；
  - 返回 `200 OK` 时更新缓存头并合并单集列表（保留本地已存的播放进度与已播状态）。

### 3.3 检索与 OPML
- **发现检索**：通过 `host.http.fetch` 请求 `https://itunes.apple.com/search?media=podcast&entity=podcast&limit=24&term=...`（无需 API Key，经由 Rust 代理天然免 CORS）。
- **OPML 2.0（`src/lib/opml.ts`）**：递归解析任意嵌套分组 `<outline xmlUrl="...">`，按规范化 URL 去重；导出标准 UTF-8 OPML 2.0 文档。

---

## 4. 播放管线与存储设计

### 4.1 宿主音频播放集成
- 播放单集时调用 `host.player.play` 并指定 `presentation: "background"` 与当前倍速 `speed`：
  - Zoet 宿主保持 `WindowMode::Browse`（不切黑屏视频窗口，插件 UI 保持可见），同时通过 `libmpv`（`vid=no` 防止内嵌 ID3 封面触发视频窗口）播放音频流；
  - 底部 Now Playing 栏通过 `@zoet/plugin-sdk` 通用播控 RPC（`player.setPaused`、`player.seek`、`player.seekRelative`、`player.setSpeed`、`player.stop`）驱动 `libmpv`；
  - 宿主在暂停、Seek、EOF 及稳态每 10 秒推送 `playback:progress` / `playback:stopped`，插件据此持久化每集断点并在自然播完（`reason: "eof"`）时自动标记已播并连播 Up Next 下一集（若睡眠定时器设为 `end-of-episode` 则播完当前集后自动停止）。

### 4.2 隔离持久化 Schema（`host.storage`）

| Storage Key | 数据结构 | 说明 |
| :--- | :--- | :--- |
| `podcasts.subscriptions.v1` | `PodcastShow[]` | 订阅列表（含 `feedUrl`, `title`, `author`, `artworkUrl`, `etag`, `lastModified`, `lastFetchedAt`） |
| `podcasts.episodes.<feedHash>` | `PodcastEpisode[]` | 按订阅分桶存储单集列表，单次刷新仅写入单个 Key |
| `podcasts.progress.v1` | `Record<string, EpisodeProgress>` | 按 `episodeKey` 存储 `{ positionSeconds, durationSeconds, played, updatedAt }` |
| `podcasts.queue.v1` | `QueueEntry[]` | Up Next 播放队列（`{ feedUrl, episodeId }` 有序数组） |
| `podcasts.settings.v1` | `PodcastSettings` | `{ playbackSpeed, skipBackSeconds, skipForwardSeconds }` |

---

## 5. 插件清单与验证策略

- **插件目录**：`plugins/official/podcasts/`，在 `plugins/official/registry.json` 与 `apps/desktop/src-tauri/tauri.conf.json` 注册，遵循 ADR-013 提交确定性 `dist/app.js` 与 `dist/app.css`。
- **权限声明**：`network: ["*"]`（订阅任意公开 RSS 源及 iTunes Search）、`allowSelfSignedTls: false`、`storage: true`、`player: true`、`overlay: false`。
- **无网络单测覆盖**：
  - RSS 2.0 / Atom 1.0 / iTunes / Podlove Chapters / Podcasting 2.0 JSON Chapters 解析与边界用例；
  - HTML Show Notes XSS/脚本清洗测试；
  - OPML 嵌套导入、去重与往返导出测试；
  - 条件刷新（`ETag`/`Last-Modified` 与 `304 Not Modified`）缓存测试；
  - 队列管理（Play Next / Play Last / 重排 / 移除 / 自动续播）、断点持久化、标记已播与睡眠定时器逻辑测试。
