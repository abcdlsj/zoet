import type { HostBridge } from "@zoet/plugin-sdk";
import type { Messages } from "../lib/i18n.ts";
import { buildBasicAuthHeader, buildWebDavUrl, normalizeDavPath } from "../lib/url.ts";
import { parsePropfindXml } from "../lib/webdavXml.ts";
import type { WebDavEntry } from "../types.ts";

export type WebDavErrorCode =
  | "auth"
  | "not_found"
  | "not_webdav"
  | "cert"
  | "network"
  | "http";

export class WebDavApiError extends Error {
  readonly code: WebDavErrorCode;
  readonly status?: number;

  constructor(message: string, code: WebDavErrorCode, status?: number) {
    super(message);
    this.name = "WebDavApiError";
    this.code = code;
    this.status = status;
  }
}

export interface WebDavClientConfig {
  baseUrl: string;
  username: string;
  password: string;
  trustSelfSigned: boolean;
}

const PROPFIND_BODY = `<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:">
  <d:prop>
    <d:resourcetype/>
    <d:displayname/>
    <d:getcontentlength/>
    <d:getlastmodified/>
    <d:getcontenttype/>
  </d:prop>
</d:propfind>`;

const CACHE_TTL_MS = 30_000;

function looksLikeCertError(message: string): boolean {
  const low = message.toLowerCase();
  return (
    low.includes("certificate") ||
    low.includes("tls") ||
    low.includes("ssl") ||
    low.includes("self-signed") ||
    low.includes("self signed") ||
    low.includes("unknownissuer")
  );
}

function classifyHttpError(status: number, messages: Messages): WebDavApiError {
  if (status === 401 || status === 403) {
    return new WebDavApiError(messages.errAuthFailed, "auth", status);
  }
  if (status === 404) {
    return new WebDavApiError(messages.errPathNotFound, "not_found", status);
  }
  if (status === 405 || status === 501) {
    return new WebDavApiError(messages.errNotWebDav, "not_webdav", status);
  }
  return new WebDavApiError(messages.errUnexpectedStatus(status), "http", status);
}

function classifyNetworkError(
  err: unknown,
  baseUrl: string,
  trustSelfSigned: boolean,
  messages: Messages,
): WebDavApiError {
  const raw = err instanceof Error ? err.message : String(err);
  if (looksLikeCertError(raw)) {
    return new WebDavApiError(messages.errCertFailed, "cert");
  }
  const isHttps = baseUrl.toLowerCase().startsWith("https://");
  if (isHttps && !trustSelfSigned && raw.toLowerCase().includes("could not connect")) {
    return new WebDavApiError(`${messages.errServerUnreachable} (${raw})`, "network");
  }
  return new WebDavApiError(raw || messages.errServerUnreachable, "network");
}

function looksLikeMultistatusXml(body: string): boolean {
  return /<\s*(?:[a-zA-Z_][\w.-]*:)?multistatus\b/i.test(body);
}

export class WebDavClient {
  private readonly host: HostBridge;
  readonly config: WebDavClientConfig;
  private readonly dirCache = new Map<string, { entries: WebDavEntry[]; expiresAt: number }>();

  constructor(host: HostBridge, config: WebDavClientConfig) {
    this.host = host;
    this.config = config;
  }

  authHeaders(): Record<string, string> {
    const auth = buildBasicAuthHeader(this.config.username, this.config.password);
    return auth ? { Authorization: auth } : {};
  }

  clearCache(): void {
    this.dirCache.clear();
  }

  private async propfind(
    logicalPath: string,
    depth: "0" | "1",
    messages: Messages,
  ): Promise<{ status: number; body: string }> {
    const url = buildWebDavUrl(this.config.baseUrl, logicalPath, true);
    const headers: Record<string, string> = {
      ...this.authHeaders(),
      Depth: depth,
      "Content-Type": "application/xml; charset=utf-8",
    };

    try {
      const resp = await this.host.http.fetch({
        url,
        method: "PROPFIND",
        headers,
        body: PROPFIND_BODY,
        responseType: "text",
      });
      return { status: resp.status, body: resp.body };
    } catch (err) {
      throw classifyNetworkError(
        err,
        this.config.baseUrl,
        this.config.trustSelfSigned,
        messages,
      );
    }
  }

  /**
   * Verifies server connectivity, auth credentials, TLS trust, and root path
   * with a lightweight `PROPFIND` (`Depth: 0`, falling back to `Depth: 1`).
   */
  async testConnection(rootPath: string, messages: Messages): Promise<void> {
    const normRoot = normalizeDavPath(rootPath);
    let resp = await this.propfind(normRoot, "0", messages);

    // Some minimal WebDAV servers reject Depth: 0; retry with Depth: 1.
    if (resp.status === 400 || resp.status === 403 || resp.status === 501) {
      const retry = await this.propfind(normRoot, "1", messages);
      if (retry.status === 207 || (retry.status >= 200 && retry.status < 300)) {
        resp = retry;
      }
    }

    if (resp.status === 207 || (resp.status >= 200 && resp.status < 300)) {
      if (resp.status === 207 || looksLikeMultistatusXml(resp.body)) {
        return;
      }
      throw new WebDavApiError(messages.errNotWebDav, "not_webdav", resp.status);
    }

    throw classifyHttpError(resp.status, messages);
  }

  async listDirectory(
    logicalPath: string,
    messages: Messages,
    options?: { force?: boolean },
  ): Promise<WebDavEntry[]> {
    const normPath = normalizeDavPath(logicalPath);
    const now = Date.now();
    if (!options?.force) {
      const cached = this.dirCache.get(normPath);
      if (cached && cached.expiresAt > now) {
        return cached.entries;
      }
    }

    const resp = await this.propfind(normPath, "1", messages);
    if (resp.status !== 207 && !(resp.status >= 200 && resp.status < 300)) {
      throw classifyHttpError(resp.status, messages);
    }
    if (resp.status !== 207 && !looksLikeMultistatusXml(resp.body)) {
      throw new WebDavApiError(messages.errNotWebDav, "not_webdav", resp.status);
    }

    const entries = parsePropfindXml(resp.body, this.config.baseUrl, normPath);
    this.dirCache.set(normPath, { entries, expiresAt: now + CACHE_TTL_MS });
    return entries;
  }
}
