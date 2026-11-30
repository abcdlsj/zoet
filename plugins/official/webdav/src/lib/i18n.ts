export type Locale = "zh" | "en";

export function detectLocale(): Locale {
  if (typeof navigator !== "undefined" && typeof navigator.language === "string") {
    return navigator.language.toLowerCase().startsWith("zh") ? "zh" : "en";
  }
  return "en";
}

export interface Messages {
  appName: string;
  connectTitle: string;
  addServerTitle: string;
  editServerTitle: string;
  connectSubtitle: string;
  serverUrlLabel: string;
  serverUrlPlaceholder: string;
  usernameLabel: string;
  usernamePlaceholder: string;
  passwordLabel: string;
  passwordPlaceholder: string;
  passwordKeepPlaceholder: string;
  rootPathLabel: string;
  rootPathPlaceholder: string;
  displayNameLabel: string;
  displayNamePlaceholder: string;
  trustSelfSignedLabel: string;
  cancel: string;
  connectAction: string;
  saveAction: string;
  connecting: string;
  savedServers: string;
  servers: string;
  addServer: string;
  editServer: string;
  removeServer: string;
  refresh: string;
  autoPlayNext: string;
  on: string;
  off: string;
  browse: string;
  continueWatching: string;
  rootFolder: string;
  searchPlaceholder: string;
  sortName: string;
  sortModified: string;
  sortSize: string;
  foldersCount: (n: number) => string;
  videosCount: (n: number) => string;
  emptyFolderTitle: string;
  emptyFolderCopy: string;
  noSearchMatchTitle: string;
  noSearchMatchCopy: string;
  clearSearch: string;
  loadFailedTitle: string;
  retry: string;
  dismiss: string;
  anonymous: string;
  offline: string;
  connected: string;
  hubNotConfigured: string;
  subBadgeTitle: (count: number) => string;
  removeFromContinueWatching: string;
  playbackFailed: string;
  errUrlRequired: string;
  errUrlInvalid: string;
  errAuthFailed: string;
  errPathNotFound: string;
  errNotWebDav: string;
  errCertFailed: string;
  errServerUnreachable: string;
  errUnexpectedStatus: (status: number) => string;
  showSidebar: string;
  hideSidebar: string;
  openMenu: string;
  upOneLevel: string;
  watched: string;
  done: string;
  options: string;
}

const ZH: Messages = {
  appName: "WebDAV",
  connectTitle: "连接 WebDAV / NAS",
  addServerTitle: "添加 WebDAV 服务器",
  editServerTitle: "编辑 WebDAV 服务器",
  connectSubtitle:
    "兼容 Alist / OpenList、群晖、飞牛 fnOS、极空间、绿联、Nextcloud 与 rclone。密码仅保存在 Zoet 安全存储中。",
  serverUrlLabel: "WebDAV 地址",
  serverUrlPlaceholder: "https://nas.local:5006 或 https://alist.example.com/dav",
  usernameLabel: "用户名（可选）",
  usernamePlaceholder: "留空则匿名访问",
  passwordLabel: "密码（可选）",
  passwordPlaceholder: "留空则匿名访问",
  passwordKeepPlaceholder: "留空保持原密码不变",
  rootPathLabel: "根路径（可选）",
  rootPathPlaceholder: "/",
  displayNameLabel: "名称（可选）",
  displayNamePlaceholder: "默认根据地址自动推导",
  trustSelfSignedLabel: "信任此服务器的自签名 HTTPS 证书",
  cancel: "取消",
  connectAction: "测试并连接",
  saveAction: "测试并保存",
  connecting: "正在连接…",
  savedServers: "已保存服务器",
  servers: "服务器",
  addServer: "添加服务器…",
  editServer: "编辑当前服务器",
  removeServer: "移除服务器",
  refresh: "刷新目录",
  autoPlayNext: "播完自动连播下一集",
  on: "开",
  off: "关",
  browse: "文件浏览",
  continueWatching: "继续观看",
  rootFolder: "根目录",
  searchPlaceholder: "筛选当前目录…",
  sortName: "名称",
  sortModified: "修改时间",
  sortSize: "大小",
  foldersCount: (n) => `${n} 个文件夹`,
  videosCount: (n) => `${n} 个视频`,
  emptyFolderTitle: "此目录没有视频",
  emptyFolderCopy: "当前文件夹中没有子目录或受支持的视频文件。",
  noSearchMatchTitle: "没有匹配结果",
  noSearchMatchCopy: "尝试更换关键词，或清空筛选条件。",
  clearSearch: "清空筛选",
  loadFailedTitle: "无法读取目录",
  retry: "重试",
  dismiss: "移除",
  anonymous: "匿名",
  offline: "离线",
  connected: "已连接",
  hubNotConfigured: "连接 NAS 或网盘",
  subBadgeTitle: (n) => `已自动匹配 ${n} 个外挂字幕`,
  removeFromContinueWatching: "从继续观看移除",
  playbackFailed: "无法开始播放",
  errUrlRequired: "请输入 WebDAV 服务器地址",
  errUrlInvalid: "请输入有效的 http:// 或 https:// 地址",
  errAuthFailed: "鉴权失败：请检查用户名、密码或该目录的访问权限。",
  errPathNotFound: "路径不存在（404）：请检查 WebDAV 地址或根路径（例如 Alist 通常为 /dav）。",
  errNotWebDav: "服务器不支持 WebDAV（拒绝了 PROPFIND 请求），请确认地址是否指向 WebDAV 端点。",
  errCertFailed: "HTTPS 证书校验失败：如使用自签名证书，请勾选下方“信任自签名 HTTPS 证书”。",
  errServerUnreachable: "无法连接到服务器：请检查地址、端口、局域网权限或服务器状态。",
  errUnexpectedStatus: (s) => `服务器返回异常状态码 HTTP ${s}`,
  showSidebar: "展开侧边栏 (⌘\\)",
  hideSidebar: "收起侧边栏 (⌘\\)",
  openMenu: "打开 WebDAV 菜单",
  upOneLevel: "返回上一级",
  watched: "已看完",
  done: "完成",
  options: "选项",
};

const EN: Messages = {
  appName: "WebDAV",
  connectTitle: "Connect WebDAV / NAS",
  addServerTitle: "Add WebDAV Server",
  editServerTitle: "Edit WebDAV Server",
  connectSubtitle:
    "Works with Alist / OpenList, Synology, fnOS, QNAP, Nextcloud, Caddy, and rclone. Passwords stay in Zoet's secure storage.",
  serverUrlLabel: "WebDAV URL",
  serverUrlPlaceholder: "https://nas.local:5006 or https://alist.example.com/dav",
  usernameLabel: "Username (optional)",
  usernamePlaceholder: "Leave blank for anonymous",
  passwordLabel: "Password (optional)",
  passwordPlaceholder: "Leave blank for anonymous",
  passwordKeepPlaceholder: "Leave blank to keep existing password",
  rootPathLabel: "Root Path (optional)",
  rootPathPlaceholder: "/",
  displayNameLabel: "Display Name (optional)",
  displayNamePlaceholder: "Auto-derived from host",
  trustSelfSignedLabel: "Trust self-signed HTTPS certificate for this server",
  cancel: "Cancel",
  connectAction: "Test & Connect",
  saveAction: "Test & Save",
  connecting: "Connecting…",
  savedServers: "Saved Servers",
  servers: "Servers",
  addServer: "Add Server…",
  editServer: "Edit Server",
  removeServer: "Remove Server",
  refresh: "Refresh Folder",
  autoPlayNext: "Auto-play Next Video",
  on: "On",
  off: "Off",
  browse: "Files",
  continueWatching: "Continue Watching",
  rootFolder: "Root",
  searchPlaceholder: "Filter this folder…",
  sortName: "Name",
  sortModified: "Modified",
  sortSize: "Size",
  foldersCount: (n) => `${n} ${n === 1 ? "folder" : "folders"}`,
  videosCount: (n) => `${n} ${n === 1 ? "video" : "videos"}`,
  emptyFolderTitle: "No videos in this folder",
  emptyFolderCopy: "This directory has no subfolders or supported video files.",
  noSearchMatchTitle: "No matching items",
  noSearchMatchCopy: "Try a different keyword or clear the filter.",
  clearSearch: "Clear Filter",
  loadFailedTitle: "Could not load folder",
  retry: "Retry",
  dismiss: "Remove",
  anonymous: "Anonymous",
  offline: "Offline",
  connected: "Connected",
  hubNotConfigured: "Connect a NAS or WebDAV drive",
  subBadgeTitle: (n) => `${n} external ${n === 1 ? "subtitle" : "subtitles"} matched`,
  removeFromContinueWatching: "Remove from Continue Watching",
  playbackFailed: "Failed to start playback",
  errUrlRequired: "WebDAV server URL is required",
  errUrlInvalid: "Enter a valid http:// or https:// URL",
  errAuthFailed: "Authentication failed. Check your username, password, or folder permissions.",
  errPathNotFound:
    "Path not found (404). Check the WebDAV URL or root path (e.g. Alist uses /dav).",
  errNotWebDav:
    "Server rejected WebDAV PROPFIND. Make sure the URL points to a WebDAV endpoint.",
  errCertFailed:
    "TLS certificate verification failed. Enable \"Trust self-signed HTTPS certificate\" if using a self-signed cert.",
  errServerUnreachable:
    "Could not reach the server. Check the host, port, and local network access.",
  errUnexpectedStatus: (s) => `Server returned unexpected status HTTP ${s}`,
  showSidebar: "Show Sidebar (⌘\\)",
  hideSidebar: "Hide Sidebar (⌘\\)",
  openMenu: "Open WebDAV menu",
  upOneLevel: "Up one level",
  watched: "Watched",
  done: "Done",
  options: "Options",
};

export function getMessages(locale: Locale): Messages {
  return locale === "zh" ? ZH : EN;
}
