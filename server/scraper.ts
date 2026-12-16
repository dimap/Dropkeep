import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';
import * as cheerio from 'cheerio';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { SocksProxyAgent } from 'socks-proxy-agent';
import { assertSafeFetchUrl, extractDomain, sanitizeMediaUrl } from './security.ts';
import type { ArticleBlock, BookmarkType, ScrapedArticle, ScrapedMetadata } from './types.ts';
import {
  extractFallbackStructuredFromHtml,
  fetchNotionStructuredData,
  fetchRedditStructuredData,
  isLoadingShellHtml,
  isNotionUrl,
  isRedditUrl,
} from './specialSnapshots.ts';
import { isYouTubeUrl, scrapeYouTubeArticleForPdf, scrapeYouTubeMetadata } from './youtube.ts';

// Prefer IPv4 over IPv6 globally so Docker containers without IPv6 routing don't stall on Cloudflare/dual-stack domains
try {
  dns.setDefaultResultOrder('ipv4first');
} catch {
  // ignore on environments where setDefaultResultOrder is unavailable
}

const MAX_BYTES = 1_500_000; // 1.5 MB limit for metadata scraping
const MAX_ARCHIVE_HTML_BYTES = 3_000_000; // 3 MB limit for offline HTML archive
const MAX_REDIRECTS = 5;
const FETCH_TIMEOUT_MS = 10_500;
const ALLOWED_PROXY_PROTOCOLS = new Set([
  'http:',
  'https:',
  'socks4:',
  'socks4a:',
  'socks5:',
  'socks5h:',
]);

export const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

const BROWSER_HEADERS: Record<string, string> = {
  'User-Agent': BROWSER_USER_AGENT,
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'Accept-Language': 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7',
  'Cache-Control': 'no-cache',
  'Upgrade-Insecure-Requests': '1',
  'Sec-Fetch-Dest': 'document',
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-Site': 'none',
  'Sec-Fetch-User': '?1',
};

const BOT_CHALLENGE_TITLE_RE =
  /^(just a moment|attention required|checking your browser|access denied|ddos-guard|one more step|verify you are human|security check|один момент|проверка браузера)/i;

export interface FetchedPage {
  status: number;
  contentType: string;
  headers: Record<string, string>;
  finalUrl: URL;
  body: string;
}

export interface ScraperProxyInfo {
  configured: boolean;
  mode: 'fallback' | 'always';
  protocol: string;
}

interface ParsedProxyConfig {
  rawUrl: string;
  protocol: string;
  mode: 'fallback' | 'always';
}

function getParsedProxyConfig(): ParsedProxyConfig | null {
  const raw = (process.env.SCRAPER_PROXY_URL || '').trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (!ALLOWED_PROXY_PROTOCOLS.has(parsed.protocol)) {
      return null;
    }
    const modeRaw = (process.env.SCRAPER_PROXY_MODE || 'fallback').trim().toLowerCase();
    const mode: 'fallback' | 'always' = modeRaw === 'always' ? 'always' : 'fallback';
    return { rawUrl: raw, protocol: parsed.protocol.replace(/:$/, ''), mode };
  } catch {
    return null;
  }
}

export function getScraperProxyInfo(): ScraperProxyInfo {
  const cfg = getParsedProxyConfig();
  if (!cfg) {
    return { configured: false, mode: 'fallback', protocol: '' };
  }
  return { configured: true, mode: cfg.mode, protocol: cfg.protocol };
}

export function getInternalScraperProxyConfig(): { url: string; mode: 'fallback' | 'always' } | null {
  const cfg = getParsedProxyConfig();
  if (!cfg) return null;
  return { url: cfg.rawUrl, mode: cfg.mode };
}

function createProxyAgent(proxyUrl: string, protocol: string): http.Agent {
  if (protocol.startsWith('socks')) {
    return new SocksProxyAgent(proxyUrl);
  }
  return new HttpsProxyAgent(proxyUrl);
}

function detectTypeFromUrl(url: URL, contentType: string): BookmarkType {
  const ct = contentType.toLowerCase();
  const host = url.hostname.toLowerCase();
  const path = url.pathname.toLowerCase();

  if (ct.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg|avif)$/.test(path)) {
    return 'image';
  }
  if (ct === 'application/pdf' || /\.(pdf|docx?|pptx?|xlsx?|epub)$/.test(path)) {
    return 'document';
  }
  if (
    ct.startsWith('video/') ||
    host.includes('youtube.com') ||
    host === 'youtu.be' ||
    host.includes('vimeo.com') ||
    host.includes('twitch.tv') ||
    host.includes('rutube.ru') ||
    /\.(mp4|webm|mov)$/.test(path)
  ) {
    return 'video';
  }
  return 'link';
}

function resolveRelativeUrl(candidate: string | undefined, base: URL): string {
  if (!candidate) return '';
  const trimmed = candidate.trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('javascript:')) return '';
  try {
    const resolved = new URL(trimmed, base);
    return sanitizeMediaUrl(resolved.toString());
  } catch {
    return '';
  }
}

export function formatScrapeError(err: unknown): string {
  const e = err as { name?: string; message?: string; code?: string; cause?: { code?: string; message?: string } };
  const code = e?.cause?.code || e?.code || '';
  const msg = e?.message || '';

  if (msg.includes('приватный') || msg.includes('локальным') || msg.includes('приватным')) {
    return 'Домен указывает на приватный/локальный или FakeIP-адрес (проверьте DNS/VPN на сервере)';
  }
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError' || msg.includes('aborted') || code === 'ETIMEDOUT' || code === 'UND_ERR_CONNECT_TIMEOUT' || code === 'UND_ERR_HEADERS_TIMEOUT') {
    return 'Таймаут соединения (сайт не ответил за 10 с — возможна блокировка на сети сервера)';
  }
  if (code === 'ECONNRESET' || msg.includes('ECONNRESET')) {
    return 'Соединение сброшено удалённым сервером (ECONNRESET — возможна блокировка DPI/ТСПУ)';
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || msg.includes('ENOTFOUND')) {
    return 'Домен не найден (ошибка DNS на сервере)';
  }
  if (code === 'ECONNREFUSED') {
    return 'Соединение отклонено удалённым сервером';
  }
  if (code === 'ENETUNREACH' || code === 'EHOSTUNREACH') {
    return 'Сеть или хост недоступны с сервера';
  }
  if (code.startsWith('ERR_TLS') || code.includes('CERT') || msg.includes('TLS') || msg.includes('certificate')) {
    return 'Ошибка TLS / SSL-сертификата сайта';
  }
  if (msg.includes('перенаправлен')) {
    return msg;
  }
  return msg ? msg.slice(0, 180) : 'Не удалось подключиться к сайту с сервера';
}

function classifyHttpError(status: number, headers: Record<string, string>, htmlSnippet = ''): string {
  const server = (headers['server'] || '').toLowerCase();
  const cfMitigated = (headers['cf-mitigated'] || '').toLowerCase();
  const isCloudflare = server.includes('cloudflare') || Boolean(headers['cf-ray']) || cfMitigated === 'challenge';
  const isChallengeBody =
    /cf-browser-verification|challenges\.cloudflare\.com|ddos-guard|__cf_chl_/i.test(htmlSnippet);

  if (status === 403 || status === 429 || (status === 503 && (isCloudflare || isChallengeBody))) {
    if (isCloudflare || isChallengeBody) {
      return `Сайт заблокировал запрос защитой от ботов (Cloudflare / WAF, HTTP ${status})`;
    }
    return `Сайт отклонил запрос с сервера (HTTP ${status} — защита от ботов/WAF)`;
  }
  if (status === 401) {
    return 'Страница требует авторизации (HTTP 401)';
  }
  if (status === 404) {
    return 'Страница не найдена (HTTP 404)';
  }
  if (status === 410) {
    return 'Страница удалена (HTTP 410)';
  }
  if (status === 451) {
    return 'Доступ ограничен по региону (HTTP 451)';
  }
  if (status >= 500) {
    return `Сервер сайта вернул ошибку (HTTP ${status})`;
  }
  return `Сайт вернул HTTP ${status}`;
}

export function isBotChallengePage(status: number, title: string, html: string, headers: Record<string, string>): boolean {
  if (BOT_CHALLENGE_TITLE_RE.test(title.trim())) return true;
  if ((headers['cf-mitigated'] || '').toLowerCase() === 'challenge') return true;
  if (status >= 400 && /challenges\.cloudflare\.com|__cf_chl_|ddos-guard/i.test(html)) {
    return true;
  }
  return false;
}

async function readTextLimited(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        chunks.push(value.subarray(0, Math.max(0, value.byteLength - (total - maxBytes))));
        await reader.cancel();
        break;
      }
      chunks.push(value);
    }
  }

  return Buffer.concat(chunks).toString('utf8');
}

interface SingleHopResult {
  status: number;
  headers: Record<string, string>;
  body: string;
}

/**
 * Low-level Node HTTP(S) GET supporting optional HTTP/SOCKS proxy agent or explicit IPv4 socket.
 */
function requestNodeSingleHop(
  targetUrl: URL,
  options: {
    method?: 'GET' | 'POST';
    requestBody?: string;
    agent?: http.Agent;
    family?: 4;
    maxBytes: number;
    timeoutMs: number;
    acceptBinary?: boolean;
    allowAnyContentType?: boolean;
    extraHeaders?: Record<string, string>;
  }
): Promise<{ status: number; headers: Record<string, string>; buffer: Buffer }> {
  return new Promise((resolve, reject) => {
    const isHttps = targetUrl.protocol === 'https:';
    const mod = isHttps ? https : http;
    const method = options.method || 'GET';
    const reqHeaders: Record<string, string> = {
      ...BROWSER_HEADERS,
      ...(options.extraHeaders || {}),
      'Accept-Encoding': options.acceptBinary ? 'identity' : 'gzip, deflate, br',
    };
    if (options.requestBody !== undefined) {
      reqHeaders['Content-Length'] = String(Buffer.byteLength(options.requestBody, 'utf8'));
    }

    const req = mod.request(
      {
        protocol: targetUrl.protocol,
        hostname: targetUrl.hostname,
        port: targetUrl.port || (isHttps ? 443 : 80),
        path: `${targetUrl.pathname}${targetUrl.search}`,
        method,
        agent: options.agent,
        family: options.agent ? undefined : options.family,
        servername: isHttps ? targetUrl.hostname : undefined,
        headers: reqHeaders,
        timeout: options.timeoutMs,
      },
      (res) => {
        const status = res.statusCode || 0;
        const headers: Record<string, string> = {};
        for (const [k, v] of Object.entries(res.headers)) {
          if (typeof v === 'string') headers[k.toLowerCase()] = v;
          else if (Array.isArray(v)) headers[k.toLowerCase()] = v.join(', ');
        }

        if (status >= 300 && status < 400) {
          res.resume();
          resolve({ status, headers, buffer: Buffer.alloc(0) });
          return;
        }

        const contentType = (headers['content-type'] || '').toLowerCase();
        if (
          !options.acceptBinary &&
          !options.allowAnyContentType &&
          !contentType.includes('text/html') &&
          !contentType.includes('application/xhtml')
        ) {
          res.resume();
          resolve({ status, headers, buffer: Buffer.alloc(0) });
          return;
        }

        const encoding = (headers['content-encoding'] || '').toLowerCase();
        let stream: NodeJS.ReadableStream = res;
        if (!options.acceptBinary) {
          if (encoding.includes('br')) {
            stream = res.pipe(zlib.createBrotliDecompress());
          } else if (encoding.includes('gzip')) {
            stream = res.pipe(zlib.createGunzip());
          } else if (encoding.includes('deflate')) {
            stream = res.pipe(zlib.createInflate());
          }
        }

        const chunks: Buffer[] = [];
        let total = 0;
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          resolve({ status, headers, buffer: Buffer.concat(chunks) });
        };

        stream.on('data', (chunk: Buffer) => {
          total += chunk.byteLength;
          if (total > options.maxBytes) {
            chunks.push(chunk.subarray(0, Math.max(0, chunk.byteLength - (total - options.maxBytes))));
            res.destroy();
            finish();
            return;
          }
          chunks.push(chunk);
        });
        stream.on('end', finish);
        stream.on('error', () => finish());
      }
    );

    req.on('timeout', () => {
      const err = new Error('Таймаут соединения');
      err.name = 'TimeoutError';
      req.destroy(err);
    });
    req.on('error', reject);
    if (options.requestBody !== undefined) {
      req.write(options.requestBody, 'utf8');
    }
    req.end();
  });
}

async function fetchSingleHopDirect(currentUrl: URL, maxBytes: number): Promise<SingleHopResult> {
  try {
    const response = await fetch(currentUrl.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: BROWSER_HEADERS,
    });

    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });

    const contentType = (headers['content-type'] || '').toLowerCase();
    const shouldReadBody =
      response.status < 300 || response.status >= 400
        ? contentType.includes('text/html') || contentType.includes('application/xhtml')
        : false;

    const body = shouldReadBody ? await readTextLimited(response, maxBytes) : '';
    if (!shouldReadBody && response.body) {
      response.body.cancel().catch(() => {});
    }

    return { status: response.status, headers, body };
  } catch (primaryErr) {
    // Retry once via explicit IPv4 socket in case Docker IPv6 caused a timeout or unreachable error
    try {
      const res = await requestNodeSingleHop(currentUrl, {
        family: 4,
        maxBytes,
        timeoutMs: FETCH_TIMEOUT_MS,
      });
      return { status: res.status, headers: res.headers, body: res.buffer.toString('utf8') };
    } catch {
      throw primaryErr;
    }
  }
}

async function fetchSingleHopViaProxy(
  currentUrl: URL,
  proxy: ParsedProxyConfig,
  maxBytes: number
): Promise<SingleHopResult> {
  const agent = createProxyAgent(proxy.rawUrl, proxy.protocol);
  const res = await requestNodeSingleHop(currentUrl, {
    agent,
    maxBytes,
    timeoutMs: FETCH_TIMEOUT_MS + 2500,
  });
  return { status: res.status, headers: res.headers, body: res.buffer.toString('utf8') };
}

async function safeFetchPageWithRedirects(
  rawUrl: string,
  options?: { maxBytes?: number; forceProxy?: boolean }
): Promise<FetchedPage> {
  const maxBytes = options?.maxBytes ?? MAX_BYTES;
  const proxy = getParsedProxyConfig();
  const useProxyDirectly = Boolean(proxy && (proxy.mode === 'always' || options?.forceProxy));

  let currentUrl = await assertSafeFetchUrl(rawUrl);

  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    let hop: SingleHopResult;

    if (useProxyDirectly && proxy) {
      hop = await fetchSingleHopViaProxy(currentUrl, proxy, maxBytes);
    } else {
      try {
        hop = await fetchSingleHopDirect(currentUrl, maxBytes);
        // If direct request hit a geo/bot block (403/429/451/503) and a fallback proxy is configured, retry via proxy
        if (
          proxy &&
          proxy.mode === 'fallback' &&
          (hop.status === 403 || hop.status === 429 || hop.status === 451 || hop.status === 503)
        ) {
          try {
            const proxied = await fetchSingleHopViaProxy(currentUrl, proxy, maxBytes);
            if (proxied.status > 0 && proxied.status < 400) {
              hop = proxied;
            }
          } catch {
            // Keep original direct response if proxy fallback fails
          }
        }
      } catch (directErr) {
        if (proxy && proxy.mode === 'fallback') {
          hop = await fetchSingleHopViaProxy(currentUrl, proxy, maxBytes);
        } else {
          throw directErr;
        }
      }
    }

    if (hop.status >= 300 && hop.status < 400) {
      const location = hop.headers['location'];
      if (!location) {
        return {
          status: hop.status,
          contentType: hop.headers['content-type'] || '',
          headers: hop.headers,
          finalUrl: currentUrl,
          body: hop.body,
        };
      }
      const nextUrl = new URL(location, currentUrl);
      currentUrl = await assertSafeFetchUrl(nextUrl.toString());
      continue;
    }

    return {
      status: hop.status,
      contentType: hop.headers['content-type'] || '',
      headers: hop.headers,
      finalUrl: currentUrl,
      body: hop.body,
    };
  }

  throw new Error('Превышено максимальное число перенаправлений');
}

export async function fetchRawHtmlSafe(
  rawUrl: string,
  options?: { forceProxy?: boolean }
): Promise<FetchedPage> {
  return safeFetchPageWithRedirects(rawUrl, {
    maxBytes: MAX_ARCHIVE_HTML_BYTES,
    forceProxy: options?.forceProxy,
  });
}

export async function fetchJsonSafe<T = unknown>(
  rawUrl: string,
  options?: {
    maxBytes?: number;
    timeoutMs?: number;
    headers?: Record<string, string>;
    forceProxy?: boolean;
  }
): Promise<{ status: number; finalUrl: URL; data: T | null; rawText: string } | null> {
  try {
    const maxBytes = options?.maxBytes ?? 2_000_000;
    const timeoutMs = options?.timeoutMs ?? FETCH_TIMEOUT_MS;
    const proxy = getParsedProxyConfig();
    let currentUrl = await assertSafeFetchUrl(rawUrl);

    for (let i = 0; i <= MAX_REDIRECTS; i++) {
      const extraHeaders: Record<string, string> = {
        Accept: 'application/json, text/plain;q=0.9, */*;q=0.8',
        'Sec-Fetch-Dest': 'empty',
        'Sec-Fetch-Mode': 'cors',
        'Sec-Fetch-Site': 'same-origin',
        ...(options?.headers || {}),
      };

      let res: { status: number; headers: Record<string, string>; buffer: Buffer };
      if (proxy && (proxy.mode === 'always' || options?.forceProxy)) {
        const agent = createProxyAgent(proxy.rawUrl, proxy.protocol);
        res = await requestNodeSingleHop(currentUrl, {
          agent,
          maxBytes,
          timeoutMs: timeoutMs + 2500,
          allowAnyContentType: true,
          extraHeaders,
        });
      } else {
        try {
          res = await requestNodeSingleHop(currentUrl, {
            family: 4,
            maxBytes,
            timeoutMs,
            allowAnyContentType: true,
            extraHeaders,
          });
          if (
            proxy &&
            proxy.mode === 'fallback' &&
            (res.status === 403 || res.status === 429 || res.status === 451 || res.status === 503)
          ) {
            try {
              const agent = createProxyAgent(proxy.rawUrl, proxy.protocol);
              const proxied = await requestNodeSingleHop(currentUrl, {
                agent,
                maxBytes,
                timeoutMs: timeoutMs + 2500,
                allowAnyContentType: true,
                extraHeaders,
              });
              if (proxied.status > 0 && proxied.status < 400) {
                res = proxied;
              }
            } catch {
              // keep direct response
            }
          }
        } catch (err) {
          if (proxy && proxy.mode === 'fallback') {
            const agent = createProxyAgent(proxy.rawUrl, proxy.protocol);
            res = await requestNodeSingleHop(currentUrl, {
              agent,
              maxBytes,
              timeoutMs: timeoutMs + 2500,
              allowAnyContentType: true,
              extraHeaders,
            });
          } else {
            throw err;
          }
        }
      }

      if (res.status >= 300 && res.status < 400 && res.headers['location']) {
        const nextUrl = new URL(res.headers['location'], currentUrl);
        currentUrl = await assertSafeFetchUrl(nextUrl.toString());
        continue;
      }

      const rawText = res.buffer.toString('utf8');
      let parsed: T | null = null;
      if (res.status >= 200 && res.status < 300 && rawText.trim()) {
        try {
          parsed = JSON.parse(rawText) as T;
        } catch {
          parsed = null;
        }
      }
      return { status: res.status, finalUrl: currentUrl, data: parsed, rawText };
    }
    return null;
  } catch {
    return null;
  }
}

export async function postJsonSafe<T = unknown>(
  rawUrl: string,
  payload: unknown,
  options?: {
    maxBytes?: number;
    timeoutMs?: number;
    headers?: Record<string, string>;
    forceProxy?: boolean;
  }
): Promise<{ status: number; finalUrl: URL; data: T | null; rawText: string } | null> {
  try {
    const maxBytes = options?.maxBytes ?? 2_000_000;
    const timeoutMs = options?.timeoutMs ?? FETCH_TIMEOUT_MS;
    const proxy = getParsedProxyConfig();
    const targetUrl = await assertSafeFetchUrl(rawUrl);
    const requestBody = JSON.stringify(payload);
    const extraHeaders: Record<string, string> = {
      Accept: 'application/json, */*;q=0.8',
      'Content-Type': 'application/json',
      'Sec-Fetch-Dest': 'empty',
      'Sec-Fetch-Mode': 'cors',
      'Sec-Fetch-Site': 'same-origin',
      ...(options?.headers || {}),
    };

    let res: { status: number; headers: Record<string, string>; buffer: Buffer };
    if (proxy && (proxy.mode === 'always' || options?.forceProxy)) {
      const agent = createProxyAgent(proxy.rawUrl, proxy.protocol);
      res = await requestNodeSingleHop(targetUrl, {
        method: 'POST',
        requestBody,
        agent,
        maxBytes,
        timeoutMs: timeoutMs + 2500,
        allowAnyContentType: true,
        extraHeaders,
      });
    } else {
      try {
        res = await requestNodeSingleHop(targetUrl, {
          method: 'POST',
          requestBody,
          family: 4,
          maxBytes,
          timeoutMs,
          allowAnyContentType: true,
          extraHeaders,
        });
        if (
          proxy &&
          proxy.mode === 'fallback' &&
          (res.status === 403 || res.status === 429 || res.status === 451 || res.status === 503)
        ) {
          try {
            const agent = createProxyAgent(proxy.rawUrl, proxy.protocol);
            const proxied = await requestNodeSingleHop(targetUrl, {
              method: 'POST',
              requestBody,
              agent,
              maxBytes,
              timeoutMs: timeoutMs + 2500,
              allowAnyContentType: true,
              extraHeaders,
            });
            if (proxied.status > 0 && proxied.status < 400) {
              res = proxied;
            }
          } catch {
            // keep direct response
          }
        }
      } catch (err) {
        if (proxy && proxy.mode === 'fallback') {
          const agent = createProxyAgent(proxy.rawUrl, proxy.protocol);
          res = await requestNodeSingleHop(targetUrl, {
            method: 'POST',
            requestBody,
            agent,
            maxBytes,
            timeoutMs: timeoutMs + 2500,
            allowAnyContentType: true,
            extraHeaders,
          });
        } else {
          throw err;
        }
      }
    }

    const rawText = res.buffer.toString('utf8');
    let parsed: T | null = null;
    if (res.status >= 200 && res.status < 300 && rawText.trim()) {
      try {
        parsed = JSON.parse(rawText) as T;
      } catch {
        parsed = null;
      }
    }
    return { status: res.status, finalUrl: targetUrl, data: parsed, rawText };
  } catch {
    return null;
  }
}

export async function fetchProxiedDocumentSafe(
  rawUrl: string,
  maxBytes = 15 * 1024 * 1024
): Promise<{
  status: number;
  contentType: string;
  headers: Record<string, string>;
  finalUrl: URL;
  buffer: Buffer;
}> {
  const proxy = getParsedProxyConfig();
  if (!proxy) {
    throw new Error('Прокси SCRAPER_PROXY_URL не настроен на сервере');
  }

  let currentUrl = await assertSafeFetchUrl(rawUrl);

  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    const agent = createProxyAgent(proxy.rawUrl, proxy.protocol);
    const res = await requestNodeSingleHop(currentUrl, {
      agent,
      maxBytes,
      timeoutMs: FETCH_TIMEOUT_MS + 4500,
      allowAnyContentType: true,
    });

    if (res.status >= 300 && res.status < 400 && res.headers['location']) {
      const nextUrl = new URL(res.headers['location'], currentUrl);
      currentUrl = await assertSafeFetchUrl(nextUrl.toString());
      continue;
    }

    return {
      status: res.status,
      contentType: res.headers['content-type'] || '',
      headers: res.headers,
      finalUrl: currentUrl,
      buffer: res.buffer,
    };
  }

  throw new Error('Превышено максимальное число перенаправлений');
}

/**
 * Safely fetches a binary asset (e.g., an image or webfont to embed in an offline archive) with strict
 * SSRF validation on every redirect hop, byte cap, optional Referer, and SCRAPER_PROXY_URL support.
 */
export async function fetchBinarySafe(
  rawUrl: string,
  maxBytes: number,
  timeoutMs = 7000,
  options?: { referer?: string; accept?: string; forceProxy?: boolean }
): Promise<{ buffer: Buffer; contentType: string; finalUrl: URL } | null> {
  try {
    const proxy = getParsedProxyConfig();
    let currentUrl = await assertSafeFetchUrl(rawUrl);

    for (let i = 0; i <= 3; i++) {
      let res: { status: number; headers: Record<string, string>; buffer: Buffer };
      const extraHeaders: Record<string, string> = {
        Accept:
          options?.accept ||
          'image/avif,image/webp,image/apng,image/svg+xml,image/png,image/jpeg,image/gif,*/*;q=0.8',
        'Sec-Fetch-Dest': 'image',
        'Sec-Fetch-Mode': 'no-cors',
        'Sec-Fetch-Site': 'cross-site',
      };
      if (options?.referer) {
        extraHeaders.Referer = options.referer;
      }

      if (proxy && (proxy.mode === 'always' || options?.forceProxy)) {
        const agent = createProxyAgent(proxy.rawUrl, proxy.protocol);
        res = await requestNodeSingleHop(currentUrl, {
          agent,
          maxBytes,
          timeoutMs,
          acceptBinary: true,
          extraHeaders,
        });
      } else {
        try {
          res = await requestNodeSingleHop(currentUrl, {
            family: 4,
            maxBytes,
            timeoutMs,
            acceptBinary: true,
            extraHeaders,
          });
        } catch (err) {
          if (proxy && proxy.mode === 'fallback') {
            const agent = createProxyAgent(proxy.rawUrl, proxy.protocol);
            res = await requestNodeSingleHop(currentUrl, {
              agent,
              maxBytes,
              timeoutMs: timeoutMs + 2000,
              acceptBinary: true,
              extraHeaders,
            });
          } else {
            throw err;
          }
        }
      }

      if (res.status >= 300 && res.status < 400 && res.headers['location']) {
        const nextUrl = new URL(res.headers['location'], currentUrl);
        currentUrl = await assertSafeFetchUrl(nextUrl.toString());
        continue;
      }

      if (res.status < 200 || res.status >= 300 || res.buffer.byteLength === 0) {
        return null;
      }

      return {
        buffer: res.buffer,
        contentType: (res.headers['content-type'] || '').split(';')[0].trim().toLowerCase(),
        finalUrl: currentUrl,
      };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Safely fetches a text asset (e.g., an external CSS stylesheet) with strict SSRF validation on
 * every redirect hop, gzip/br/deflate decompression, byte cap, and optional SCRAPER_PROXY_URL support.
 */
export async function fetchTextAssetSafe(
  rawUrl: string,
  maxBytes: number,
  timeoutMs = 7000,
  options?: { referer?: string; accept?: string; forceProxy?: boolean }
): Promise<{ text: string; contentType: string; finalUrl: URL } | null> {
  try {
    const proxy = getParsedProxyConfig();
    let currentUrl = await assertSafeFetchUrl(rawUrl);

    for (let i = 0; i <= 3; i++) {
      let res: { status: number; headers: Record<string, string>; buffer: Buffer };
      const extraHeaders: Record<string, string> = {
        Accept: options?.accept || 'text/css,*/*;q=0.1',
        'Sec-Fetch-Dest': 'style',
        'Sec-Fetch-Mode': 'no-cors',
        'Sec-Fetch-Site': 'cross-site',
      };
      if (options?.referer) {
        extraHeaders.Referer = options.referer;
      }

      if (proxy && (proxy.mode === 'always' || options?.forceProxy)) {
        const agent = createProxyAgent(proxy.rawUrl, proxy.protocol);
        res = await requestNodeSingleHop(currentUrl, {
          agent,
          maxBytes,
          timeoutMs,
          allowAnyContentType: true,
          extraHeaders,
        });
      } else {
        try {
          res = await requestNodeSingleHop(currentUrl, {
            family: 4,
            maxBytes,
            timeoutMs,
            allowAnyContentType: true,
            extraHeaders,
          });
        } catch (err) {
          if (proxy && proxy.mode === 'fallback') {
            const agent = createProxyAgent(proxy.rawUrl, proxy.protocol);
            res = await requestNodeSingleHop(currentUrl, {
              agent,
              maxBytes,
              timeoutMs: timeoutMs + 2000,
              allowAnyContentType: true,
              extraHeaders,
            });
          } else {
            throw err;
          }
        }
      }

      if (res.status >= 300 && res.status < 400 && res.headers['location']) {
        const nextUrl = new URL(res.headers['location'], currentUrl);
        currentUrl = await assertSafeFetchUrl(nextUrl.toString());
        continue;
      }

      if (res.status < 200 || res.status >= 300 || res.buffer.byteLength === 0) {
        return null;
      }

      return {
        text: res.buffer.toString('utf8'),
        contentType: (res.headers['content-type'] || '').split(';')[0].trim().toLowerCase(),
        finalUrl: currentUrl,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function extractBlocksFromHtml($: cheerio.CheerioAPI): ArticleBlock[] {
  $('script, style, noscript, iframe, svg, nav, footer, header, aside, form, button, [role="navigation"]').remove();

  const articleRoot = $('article').first().length
    ? $('article').first()
    : $('main').first().length
      ? $('main').first()
      : $('body');

  const blocks: ArticleBlock[] = [];
  const seen = new Set<string>();

  articleRoot.find('h1, h2, h3, p, blockquote, li, pre').each((_, el) => {
    if (blocks.length >= 160) return;
    const tagName = el.type === 'tag' ? el.name.toLowerCase() : '';
    const rawText = tagName === 'pre'
      ? $(el).text().replace(/\r\n/g, '\n').trim()
      : $(el).text().replace(/\s+/g, ' ').trim();

    if (!rawText) return;
    if (tagName === 'p' && rawText.length < 20) return;
    if (tagName === 'li' && rawText.length < 8) return;
    if (seen.has(rawText)) return;
    seen.add(rawText);

    const kind: ArticleBlock['kind'] =
      tagName === 'h1'
        ? 'h1'
        : tagName === 'h2'
          ? 'h2'
          : tagName === 'h3'
            ? 'h3'
            : tagName === 'blockquote'
              ? 'quote'
              : tagName === 'li'
                ? 'li'
                : tagName === 'pre'
                  ? 'code'
                  : 'p';

    blocks.push({ kind, text: rawText.slice(0, 2400) });
  });

  return blocks;
}

export async function scrapeUrlMetadata(rawUrl: string): Promise<ScrapedMetadata> {
  const safeUrl = await assertSafeFetchUrl(rawUrl);

  if (isYouTubeUrl(safeUrl.toString())) {
    const ytMeta = await scrapeYouTubeMetadata(safeUrl.toString());
    if (ytMeta) {
      return ytMeta;
    }
  }

  if (isRedditUrl(safeUrl.toString())) {
    const reddit = await fetchRedditStructuredData(safeUrl.toString());
    if (reddit) {
      return {
        url: safeUrl.toString(),
        title: reddit.title,
        excerpt: reddit.excerpt,
        cover: reddit.cover,
        favicon: reddit.favicon || `${safeUrl.origin}/favicon.ico`,
        domain: extractDomain(safeUrl.toString()),
        type: reddit.type,
        reader_content: reddit.readerContent,
      };
    }
  }

  if (isNotionUrl(safeUrl.toString())) {
    const notion = await fetchNotionStructuredData(safeUrl.toString());
    if (notion) {
      return {
        url: safeUrl.toString(),
        title: notion.title,
        excerpt: notion.excerpt,
        cover: notion.cover,
        favicon: notion.favicon || `${safeUrl.origin}/favicon.ico`,
        domain: extractDomain(safeUrl.toString()),
        type: notion.type,
        reader_content: notion.readerContent,
      };
    }
  }

  const domain = extractDomain(safeUrl.toString());

  const fallback: ScrapedMetadata = {
    url: safeUrl.toString(),
    title: domain || safeUrl.toString(),
    excerpt: '',
    cover: '',
    favicon: `${safeUrl.origin}/favicon.ico`,
    domain,
    type: detectTypeFromUrl(safeUrl, ''),
    reader_content: '',
  };

  try {
    const page = await safeFetchPageWithRedirects(safeUrl.toString());
    const contentType = page.contentType;
    const finalDomain = extractDomain(page.finalUrl.toString());
    let detectedType = detectTypeFromUrl(page.finalUrl, contentType);

    if (page.status >= 400) {
      return {
        ...fallback,
        url: page.finalUrl.toString(),
        domain: finalDomain,
        type: detectedType,
        warning: classifyHttpError(page.status, page.headers, page.body.slice(0, 2000)),
      };
    }

    if (detectedType === 'image') {
      return {
        ...fallback,
        url: page.finalUrl.toString(),
        domain: finalDomain,
        title: decodeURIComponent(page.finalUrl.pathname.split('/').pop() || finalDomain),
        cover: sanitizeMediaUrl(page.finalUrl.toString()),
        type: 'image',
      };
    }

    if (detectedType === 'document') {
      return {
        ...fallback,
        url: page.finalUrl.toString(),
        domain: finalDomain,
        title: decodeURIComponent(page.finalUrl.pathname.split('/').pop() || finalDomain),
        type: 'document',
      };
    }

    if (!contentType.toLowerCase().includes('text/html') && !contentType.toLowerCase().includes('application/xhtml')) {
      return {
        ...fallback,
        url: page.finalUrl.toString(),
        domain: finalDomain,
        type: detectedType,
        warning: contentType
          ? `Страница вернула тип контента ${contentType.split(';')[0]}, метаданные HTML недоступны`
          : 'Сайт вернул пустой ответ без HTML',
      };
    }

    const html = page.body;
    const $ = cheerio.load(html);

    const ogTitle =
      $('meta[property="og:title"]').attr('content') ||
      $('meta[name="twitter:title"]').attr('content');
    const pageTitle = $('title').first().text();
    const rawTitle = (ogTitle || pageTitle || '').replace(/\s+/g, ' ').trim().slice(0, 240);

    if (isBotChallengePage(page.status, rawTitle, html.slice(0, 4000), page.headers)) {
      return {
        ...fallback,
        url: page.finalUrl.toString(),
        domain: finalDomain,
        type: detectedType,
        warning: 'Сайт показал страницу проверки браузера (Cloudflare / антибот-защита)',
      };
    }

    const title = rawTitle || finalDomain;

    const ogDesc =
      $('meta[property="og:description"]').attr('content') ||
      $('meta[name="description"]').attr('content') ||
      $('meta[name="twitter:description"]').attr('content') ||
      '';
    const excerpt = ogDesc.replace(/\s+/g, ' ').trim().slice(0, 480);

    const ogImage =
      $('meta[property="og:image"]').attr('content') ||
      $('meta[property="og:image:secure_url"]').attr('content') ||
      $('meta[name="twitter:image"]').attr('content') ||
      $('meta[name="twitter:image:src"]').attr('content') ||
      $('meta[property="og:image:url"]').attr('content') ||
      $('link[rel="image_src"]').attr('href');
    const cover = resolveRelativeUrl(ogImage, page.finalUrl);

    const iconHref =
      $('link[rel="icon"]').attr('href') ||
      $('link[rel="shortcut icon"]').attr('href') ||
      $('link[rel="apple-touch-icon"]').attr('href');
    const favicon = resolveRelativeUrl(iconHref, page.finalUrl) || `${page.finalUrl.origin}/favicon.ico`;

    const ogType = ($('meta[property="og:type"]').attr('content') || '').toLowerCase();
    if (detectedType === 'link') {
      if (ogType.includes('article') || $('article').length > 0) {
        detectedType = 'article';
      } else if (ogType.includes('video')) {
        detectedType = 'video';
      }
    }

    if (html.includes('notion-app')) {
      const notion = await fetchNotionStructuredData(page.finalUrl.toString(), html);
      if (notion) {
        return {
          url: page.finalUrl.toString(),
          title: notion.title || title,
          excerpt: notion.excerpt || excerpt,
          cover: notion.cover || cover,
          favicon: notion.favicon || favicon,
          domain: finalDomain,
          type: notion.type,
          reader_content: notion.readerContent,
        };
      }
    }

    const blocks = extractBlocksFromHtml($);
    let reader_content = blocks
      .map((b) => b.text)
      .join('\n\n')
      .slice(0, 15000);

    let resolvedTitle = title;
    let resolvedExcerpt = excerpt;
    let resolvedCover = cover;

    if (reader_content.length < 120 && isLoadingShellHtml(html)) {
      const spaFallback = extractFallbackStructuredFromHtml(html, page.finalUrl);
      if (spaFallback.readerContent.length > reader_content.length) {
        reader_content = spaFallback.readerContent;
      }
      if ((!resolvedTitle || resolvedTitle === finalDomain) && spaFallback.title) {
        resolvedTitle = spaFallback.title;
      }
      if (!resolvedExcerpt && spaFallback.excerpt) {
        resolvedExcerpt = spaFallback.excerpt;
      }
      if (!resolvedCover && spaFallback.cover) {
        resolvedCover = spaFallback.cover;
      }
    }

    return {
      url: page.finalUrl.toString(),
      title: resolvedTitle,
      excerpt: resolvedExcerpt,
      cover: resolvedCover,
      favicon,
      domain: finalDomain,
      type: detectedType,
      reader_content,
    };
  } catch (err) {
    return {
      ...fallback,
      warning: formatScrapeError(err),
    };
  }
}

/**
 * Fetches and parses structured article blocks for offline PDF generation.
 * Returns null if the remote site is unreachable or non-HTML, allowing callers
 * to gracefully fall back to stored bookmark reader_content/excerpt/notes.
 */
export async function scrapeArticleForPdf(rawUrl: string): Promise<ScrapedArticle | null> {
  try {
    if (isYouTubeUrl(rawUrl)) {
      const ytArticle = await scrapeYouTubeArticleForPdf(rawUrl);
      if (ytArticle) return ytArticle;
    }
    if (isRedditUrl(rawUrl)) {
      const reddit = await fetchRedditStructuredData(rawUrl);
      if (reddit) {
        return {
          title: reddit.title,
          excerpt: reddit.excerpt,
          author: reddit.byline,
          blocks: reddit.blocks,
          reader_content: reddit.readerContent,
        };
      }
    }
    if (isNotionUrl(rawUrl)) {
      const notion = await fetchNotionStructuredData(rawUrl);
      if (notion) {
        return {
          title: notion.title,
          excerpt: notion.excerpt,
          author: notion.byline,
          blocks: notion.blocks,
          reader_content: notion.readerContent,
        };
      }
    }
    const page = await safeFetchPageWithRedirects(rawUrl);
    if (page.status < 200 || page.status >= 400) return null;
    const contentType = page.contentType.toLowerCase();
    if (!contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
      return null;
    }

    const html = page.body;
    const $ = cheerio.load(html);

    const title = (
      $('meta[property="og:title"]').attr('content') ||
      $('title').first().text() ||
      ''
    )
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 240);

    if (isBotChallengePage(page.status, title, html.slice(0, 4000), page.headers)) {
      return null;
    }

    const excerpt = (
      $('meta[property="og:description"]').attr('content') ||
      $('meta[name="description"]').attr('content') ||
      ''
    )
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 500);

    const author = (
      $('meta[name="author"]').attr('content') ||
      $('meta[property="article:author"]').attr('content') ||
      ''
    )
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120);

    const blocks = extractBlocksFromHtml($);
    const reader_content = blocks
      .map((b) => b.text)
      .join('\n\n')
      .slice(0, 15000);

    if (!blocks.length && !excerpt) return null;

    return { title, excerpt, author, blocks, reader_content };
  } catch {
    return null;
  }
}
