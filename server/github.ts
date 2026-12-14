import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';
import * as cheerio from 'cheerio';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { SocksProxyAgent } from 'socks-proxy-agent';
import { getInternalScraperProxyConfig } from './scraper.ts';
import { assertSafeFetchUrl, sanitizeBookmarkUrl, sanitizeMediaUrl } from './security.ts';

try {
  dns.setDefaultResultOrder('ipv4first');
} catch {
  // ignore where unavailable
}

const FETCH_TIMEOUT_MS = 10_000;
const MAX_FEED_BYTES = 1_800_000;
const MAX_REDIRECTS = 4;

const GITHUB_HOSTS = new Set(['github.com', 'www.github.com']);

const RESERVED_OWNER_SEGMENTS = new Set([
  'about',
  'account',
  'apps',
  'blog',
  'codespaces',
  'collections',
  'contact',
  'copilot',
  'customer-stories',
  'discussions',
  'enterprise',
  'events',
  'explore',
  'features',
  'followers',
  'following',
  'gist',
  'issues',
  'join',
  'login',
  'logout',
  'marketplace',
  'new',
  'notifications',
  'organizations',
  'orgs',
  'packages',
  'pricing',
  'projects',
  'pulls',
  'readme',
  'repositories',
  'search',
  'security',
  'settings',
  'signup',
  'site',
  'sponsors',
  'stars',
  'team',
  'topics',
  'trending',
  'users',
  'watching',
]);

export interface ParsedGitHubRepo {
  owner: string;
  repo: string;
  fullName: string;
  repoKey: string;
  canonicalUrl: string;
}

export interface FetchedGitHubRepoMeta {
  owner: string;
  repo: string;
  fullName: string;
  description: string;
  stars: number;
  forks: number;
  language: string;
  license: string;
  homepage: string;
  topics: string[];
  avatarUrl: string;
  defaultBranch: string;
  pushedAt: string | null;
}

export interface FetchedGitHubRelease {
  externalId: string;
  tagName: string;
  title: string;
  body: string;
  url: string;
  author: string;
  isPrerelease: boolean;
  publishedAt: string;
}

export interface FetchedGitHubFeedResult {
  notModified: boolean;
  etag: string;
  releases: FetchedGitHubRelease[];
  source: 'api' | 'atom' | 'tags_atom';
}

export function isGitHubTokenConfigured(): boolean {
  return Boolean((process.env.GITHUB_TOKEN || '').trim());
}

function getGitHubToken(): string {
  return (process.env.GITHUB_TOKEN || '').trim();
}

export function parseGitHubRepoUrl(rawUrl: string): ParsedGitHubRepo | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  const host = parsed.hostname.toLowerCase();
  if (!GITHUB_HOSTS.has(host)) return null;

  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length < 2) return null;

  const owner = decodeURIComponent(segments[0]).trim();
  let repo = decodeURIComponent(segments[1]).trim();
  if (repo.endsWith('.git')) {
    repo = repo.slice(0, -4);
  }

  if (!owner || !repo || repo === '.' || repo === '..') return null;
  if (RESERVED_OWNER_SEGMENTS.has(owner.toLowerCase())) return null;

  if (!/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,38})$/.test(owner)) return null;
  if (!/^[a-zA-Z0-9._-]{1,100}$/.test(repo)) return null;

  const fullName = `${owner}/${repo}`;
  return {
    owner,
    repo,
    fullName,
    repoKey: fullName.toLowerCase(),
    canonicalUrl: `https://github.com/${owner}/${repo}`,
  };
}

export function isGitHubRepoUrl(rawUrl: string): boolean {
  return parseGitHubRepoUrl(rawUrl) !== null;
}

function createProxyAgent(proxyUrl: string): http.Agent {
  if (proxyUrl.toLowerCase().startsWith('socks')) {
    return new SocksProxyAgent(proxyUrl);
  }
  return new HttpsProxyAgent(proxyUrl);
}

interface HttpTextResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
  finalUrl: URL;
}

function requestNodeText(
  targetUrl: URL,
  options: {
    agent?: http.Agent;
    family?: 4;
    headers: Record<string, string>;
    timeoutMs: number;
    maxBytes: number;
  }
): Promise<{ status: number; headers: Record<string, string>; body: string }> {
  return new Promise((resolve, reject) => {
    const isHttps = targetUrl.protocol === 'https:';
    const mod = isHttps ? https : http;
    const req = mod.request(
      {
        protocol: targetUrl.protocol,
        hostname: targetUrl.hostname,
        port: targetUrl.port || (isHttps ? 443 : 80),
        path: `${targetUrl.pathname}${targetUrl.search}`,
        method: 'GET',
        agent: options.agent,
        family: options.agent ? undefined : options.family,
        servername: isHttps ? targetUrl.hostname : undefined,
        headers: {
          ...options.headers,
          'Accept-Encoding': 'gzip, deflate, br',
        },
        timeout: options.timeoutMs,
      },
      (res) => {
        const status = res.statusCode || 0;
        const headers: Record<string, string> = {};
        for (const [k, v] of Object.entries(res.headers)) {
          if (typeof v === 'string') headers[k.toLowerCase()] = v;
          else if (Array.isArray(v)) headers[k.toLowerCase()] = v.join(', ');
        }

        if ((status >= 300 && status < 400) || status === 304 || status === 204) {
          res.resume();
          resolve({ status, headers, body: '' });
          return;
        }

        const encoding = (headers['content-encoding'] || '').toLowerCase();
        let stream: NodeJS.ReadableStream = res;
        if (encoding.includes('br')) {
          stream = res.pipe(zlib.createBrotliDecompress());
        } else if (encoding.includes('gzip')) {
          stream = res.pipe(zlib.createGunzip());
        } else if (encoding.includes('deflate')) {
          stream = res.pipe(zlib.createInflate());
        }

        const chunks: Buffer[] = [];
        let total = 0;
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          resolve({ status, headers, body: Buffer.concat(chunks).toString('utf8') });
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
      const err = new Error('Таймаут запроса к GitHub');
      err.name = 'TimeoutError';
      req.destroy(err);
    });
    req.on('error', reject);
    req.end();
  });
}

async function fetchGitHubTextSafe(
  rawUrl: string,
  extraHeaders: Record<string, string> = {}
): Promise<HttpTextResponse> {
  const proxy = getInternalScraperProxyConfig();
  const useProxyDirectly = Boolean(proxy && proxy.mode === 'always');
  let currentUrl = await assertSafeFetchUrl(rawUrl);

  const reqHeaders: Record<string, string> = {
    'User-Agent': 'Dropkeep-ReleaseTracker/1.4 (+https://github.com/dimap/Dropkeep)',
    Accept: 'application/atom+xml, application/xml, application/vnd.github+json, text/html, */*;q=0.8',
    ...extraHeaders,
  };

  for (let hopCount = 0; hopCount <= MAX_REDIRECTS; hopCount++) {
    let res: { status: number; headers: Record<string, string>; body: string };
    if (useProxyDirectly && proxy) {
      res = await requestNodeText(currentUrl, {
        agent: createProxyAgent(proxy.url),
        headers: reqHeaders,
        timeoutMs: FETCH_TIMEOUT_MS + 2000,
        maxBytes: MAX_FEED_BYTES,
      });
    } else {
      try {
        res = await requestNodeText(currentUrl, {
          family: 4,
          headers: reqHeaders,
          timeoutMs: FETCH_TIMEOUT_MS,
          maxBytes: MAX_FEED_BYTES,
        });
        if (
          proxy &&
          proxy.mode === 'fallback' &&
          (res.status === 403 || res.status === 429 || res.status === 503)
        ) {
          try {
            const proxied = await requestNodeText(currentUrl, {
              agent: createProxyAgent(proxy.url),
              headers: reqHeaders,
              timeoutMs: FETCH_TIMEOUT_MS + 2000,
              maxBytes: MAX_FEED_BYTES,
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
          res = await requestNodeText(currentUrl, {
            agent: createProxyAgent(proxy.url),
            headers: reqHeaders,
            timeoutMs: FETCH_TIMEOUT_MS + 2000,
            maxBytes: MAX_FEED_BYTES,
          });
        } else {
          throw err;
        }
      }
    }

    if (res.status >= 300 && res.status < 400 && res.status !== 304 && res.headers.location) {
      const nextUrl = new URL(res.headers.location, currentUrl);
      currentUrl = await assertSafeFetchUrl(nextUrl.toString());
      continue;
    }

    return {
      status: res.status,
      headers: res.headers,
      body: res.body,
      finalUrl: currentUrl,
    };
  }

  throw new Error('Превышено число перенаправлений GitHub');
}

/**
 * Converts HTML release notes (from Atom feed) cleanly to plain, well-formatted lines
 * without storing or rendering raw HTML.
 */
export function htmlChangelogToText(rawHtml: string): string {
  const trimmed = (rawHtml || '').trim();
  if (!trimmed) return '';

  const $ = cheerio.load(`<div id="dk-gh-root">${trimmed}</div>`);
  const root = $('#dk-gh-root');

  root.find('script, style, iframe, object, embed, svg').remove();

  // Preserve clear line breaks & list structure before extracting plain text
  root.find('br').replaceWith('\n');
  root.find('h1, h2, h3, h4, h5, h6').each((_, el) => {
    const heading = $(el).text().replace(/\s+/g, ' ').trim();
    if (heading) {
      $(el).replaceWith(`\n${heading}\n`);
    } else {
      $(el).remove();
    }
  });
  root.find('li').each((_, el) => {
    const itemText = $(el).text().replace(/[ \t]+/g, ' ').replace(/\n+/g, ' ').trim();
    if (itemText) {
      $(el).replaceWith(`\n• ${itemText}`);
    } else {
      $(el).remove();
    }
  });
  root.find('p, div, blockquote, tr').each((_, el) => {
    const inner = $(el).text();
    if (inner && !inner.endsWith('\n')) {
      $(el).append('\n');
    }
  });
  root.find('pre').each((_, el) => {
    const code = $(el).text().replace(/\r\n/g, '\n').trim();
    if (code) {
      $(el).replaceWith(`\n${code}\n`);
    }
  });

  const text = root
    .text()
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return text.slice(0, 12_000);
}

/**
 * Normalizes Markdown release body from GitHub REST API into clean, line-preserved text.
 */
export function markdownChangelogToText(rawMd: string): string {
  const withoutComments = (rawMd || '').replace(/<!--[\s\S]*?-->/g, '');
  // Strip any inline HTML tags cleanly via cheerio if present
  const hasHtmlTags = /<[a-z][\s\S]*?>/i.test(withoutComments);
  const baseText = hasHtmlTags ? htmlChangelogToText(withoutComments) : withoutComments;

  const lines = baseText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => {
      let cleaned = line.replace(/[ \t]+$/g, '');
      // Tidy Markdown ATX headings (# Title -> Title) and list bullets (- item -> • item)
      cleaned = cleaned.replace(/^#{1,6}\s+/, '');
      cleaned = cleaned.replace(/^(\s*)[-*]\s+/, '$1• ');
      // Simplify markdown links [label](https://...) -> label (url) or label if label is URL
      cleaned = cleaned.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (_, label: string, url: string) => {
        const cleanLabel = label.trim();
        if (!cleanLabel || cleanLabel === url || cleanLabel.startsWith('http')) return url;
        return `${cleanLabel} (${url})`;
      });
      // Strip bold/italic wrappers while keeping text crisp
      cleaned = cleaned.replace(/\*\*([^*]+)\*\*/g, '$1');
      return cleaned;
    });

  return lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 12_000);
}

function extractTagFromReleaseUrl(releaseUrl: string, fallbackId: string): string {
  try {
    const parsed = new URL(releaseUrl);
    const marker = '/releases/tag/';
    const idx = parsed.pathname.indexOf(marker);
    if (idx !== -1) {
      return decodeURIComponent(parsed.pathname.slice(idx + marker.length)).trim();
    }
  } catch {
    // ignore
  }
  const parts = fallbackId.split('/');
  return parts[parts.length - 1]?.trim() || '';
}

export function detectPrerelease(tagName: string, title: string): boolean {
  const tag = (tagName || '').trim();
  const ttl = (title || '').trim();

  // Tag names are version identifiers: check semver pre-release tags, PEP440 (1.0a1 / 1.0b2), rc, nightly, etc.
  if (
    tag &&
    (/(?:^|[-._\s/+]|(?<=\d))(?:alpha|beta|rc|pre|prerelease|pre-release|preview|dev|nightly|canary|snapshot|next|insiders|experimental|eap?|stage|staging)(?:$|[-._\s/+]|\d)/i.test(
      tag
    ) ||
      /^\s*v?\d+(?:\.\d+)+[ab]\d+(?:$|[.-])/i.test(tag))
  ) {
    return true;
  }

  // Release titles are prose: only match unambiguous prerelease markers or versioned prerelease tags
  if (
    ttl &&
    (/\b(?:alpha|beta|rc\d*|pre-?release|release[- ]candidate|nightly|canary|insiders|preview)\b/i.test(
      ttl
    ) ||
      /(?:^|\s)v?\d+(?:\.\d+)+[-._](?:alpha|beta|rc|pre|preview|dev|nightly|canary|snapshot|next)(?:[-._\d]|\b)/i.test(
        ttl
      ))
  ) {
    return true;
  }

  return false;
}

function parseAtomFeed(xml: string, repo: ParsedGitHubRepo): FetchedGitHubRelease[] {
  const $ = cheerio.load(xml, { xmlMode: true });
  const releases: FetchedGitHubRelease[] = [];

  $('entry').each((_, el) => {
    if (releases.length >= 20) return;
    const entry = $(el);
    const id = entry.find('id').first().text().trim();
    const rawTitle = entry.find('title').first().text().replace(/\s+/g, ' ').trim();
    const href =
      entry.find('link[rel="alternate"]').attr('href') ||
      entry.find('link').first().attr('href') ||
      '';
    const safeUrl = sanitizeBookmarkUrl(href || repo.canonicalUrl) || repo.canonicalUrl;
    const updatedRaw =
      entry.find('updated').first().text().trim() ||
      entry.find('published').first().text().trim() ||
      new Date().toISOString();
    const publishedAt = !Number.isNaN(Date.parse(updatedRaw))
      ? new Date(updatedRaw).toISOString()
      : new Date().toISOString();
    const author = entry.find('author > name').first().text().trim().slice(0, 80);

    const contentNode = entry.find('content').first();
    const contentType = (contentNode.attr('type') || '').toLowerCase();
    const rawContent = contentNode.text() || '';
    const body =
      contentType === 'html' || contentType === 'xhtml'
        ? htmlChangelogToText(rawContent)
        : markdownChangelogToText(rawContent);

    const tagName = extractTagFromReleaseUrl(safeUrl, id).slice(0, 120) || rawTitle.slice(0, 120);
    const title = (rawTitle || tagName || 'Release').slice(0, 200);
    const externalId = (id || tagName || safeUrl).slice(0, 240);

    if (!externalId) return;

    const isPrerelease = detectPrerelease(tagName, title);

    releases.push({
      externalId,
      tagName,
      title,
      body,
      url: safeUrl,
      author,
      isPrerelease,
      publishedAt,
    });
  });

  return releases;
}

export async function fetchGitHubReleasesForRepo(
  repo: ParsedGitHubRepo,
  options?: { etag?: string }
): Promise<FetchedGitHubFeedResult> {
  const token = getGitHubToken();
  const condHeaders: Record<string, string> = {};
  if (options?.etag) {
    condHeaders['If-None-Match'] = options.etag;
  }

  // Prefer GitHub REST API when GITHUB_TOKEN is configured (gives exact prerelease flag & 5000 req/hr)
  if (token) {
    const apiUrl = `https://api.github.com/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}/releases?per_page=15`;
    const res = await fetchGitHubTextSafe(apiUrl, {
      ...condHeaders,
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    });

    if (res.status === 304) {
      return { notModified: true, etag: options?.etag || '', releases: [], source: 'api' };
    }

    if (res.status >= 200 && res.status < 300) {
      const parsed = JSON.parse(res.body) as Array<{
        id?: number | string;
        tag_name?: string;
        name?: string;
        body?: string;
        html_url?: string;
        prerelease?: boolean;
        draft?: boolean;
        published_at?: string;
        created_at?: string;
        author?: { login?: string };
      }>;

      if (Array.isArray(parsed) && parsed.length > 0) {
        const releases: FetchedGitHubRelease[] = [];
        for (const item of parsed) {
          if (item.draft) continue;
          const tagName = String(item.tag_name || '').trim().slice(0, 120);
          const title = String(item.name || tagName || 'Release').trim().slice(0, 200);
          const url = sanitizeBookmarkUrl(item.html_url || repo.canonicalUrl) || repo.canonicalUrl;
          const pubRaw = item.published_at || item.created_at || new Date().toISOString();
          const publishedAt = !Number.isNaN(Date.parse(pubRaw))
            ? new Date(pubRaw).toISOString()
            : new Date().toISOString();
          releases.push({
            externalId: String(item.id || tagName || url).slice(0, 240),
            tagName,
            title,
            body: markdownChangelogToText(item.body || ''),
            url,
            author: String(item.author?.login || '').trim().slice(0, 80),
            isPrerelease: Boolean(item.prerelease),
            publishedAt,
          });
        }
        return {
          notModified: false,
          etag: res.headers.etag || '',
          releases,
          source: 'api',
        };
      }
    }
    // Fall through to releases.atom if API returned 0 releases or non-fatal fallback
  }

  // Zero-config Atom feed (no API rate limit for public repos)
  const atomUrl = `https://github.com/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}/releases.atom`;
  const atomRes = await fetchGitHubTextSafe(atomUrl, condHeaders);

  if (atomRes.status === 304) {
    return { notModified: true, etag: options?.etag || '', releases: [], source: 'atom' };
  }

  if (atomRes.status === 404) {
    throw new Error('Репозиторий не найден или является приватным');
  }
  if (atomRes.status === 429) {
    throw new Error('GitHub временно ограничил частоту запросов (HTTP 429)');
  }
  if (atomRes.status < 200 || atomRes.status >= 300) {
    throw new Error(`GitHub вернул HTTP ${atomRes.status}`);
  }

  const releases = parseAtomFeed(atomRes.body, repo);
  if (releases.length > 0) {
    return {
      notModified: false,
      etag: atomRes.headers.etag || '',
      releases,
      source: 'atom',
    };
  }

  // Fallback to tags.atom for repositories that push git tags without formal GitHub Releases
  try {
    const tagsUrl = `https://github.com/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}/tags.atom`;
    const tagsRes = await fetchGitHubTextSafe(tagsUrl);
    if (tagsRes.status >= 200 && tagsRes.status < 300) {
      const tagReleases = parseAtomFeed(tagsRes.body, repo);
      if (tagReleases.length > 0) {
        return {
          notModified: false,
          etag: atomRes.headers.etag || '',
          releases: tagReleases,
          source: 'tags_atom',
        };
      }
    }
  } catch {
    // ignore tags fallback error
  }

  return {
    notModified: false,
    etag: atomRes.headers.etag || '',
    releases: [],
    source: 'atom',
  };
}

function parseCompactCount(raw: string): number {
  const cleaned = raw.replace(/,/g, '').trim().toLowerCase();
  if (!cleaned) return 0;
  const match = cleaned.match(/^(\d+(?:\.\d+)?)([km])?$/);
  if (!match) {
    const num = Number.parseInt(cleaned.replace(/[^\d]/g, ''), 10);
    return Number.isFinite(num) ? num : 0;
  }
  const base = Number.parseFloat(match[1]);
  if (!Number.isFinite(base)) return 0;
  if (match[2] === 'k') return Math.round(base * 1000);
  if (match[2] === 'm') return Math.round(base * 1_000_000);
  return Math.round(base);
}

export async function fetchGitHubRepoMeta(repo: ParsedGitHubRepo): Promise<FetchedGitHubRepoMeta | null> {
  const token = getGitHubToken();

  // 1. Try GitHub REST API (cleanest metadata; uses token if available)
  try {
    const apiUrl = `https://api.github.com/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}`;
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    const res = await fetchGitHubTextSafe(apiUrl, headers);
    if (res.status >= 200 && res.status < 300) {
      const data = JSON.parse(res.body) as {
        full_name?: string;
        description?: string | null;
        stargazers_count?: number;
        forks_count?: number;
        language?: string | null;
        license?: { spdx_id?: string; name?: string } | null;
        homepage?: string | null;
        topics?: string[];
        default_branch?: string;
        pushed_at?: string | null;
        owner?: { login?: string; avatar_url?: string };
      };

      const fullName = String(data.full_name || repo.fullName);
      const [parsedOwner, parsedRepo] = fullName.split('/');
      return {
        owner: parsedOwner || repo.owner,
        repo: parsedRepo || repo.repo,
        fullName,
        description: String(data.description || '').trim().slice(0, 1000),
        stars: Number(data.stargazers_count || 0),
        forks: Number(data.forks_count || 0),
        language: String(data.language || '').trim().slice(0, 60),
        license:
          data.license?.spdx_id && data.license.spdx_id !== 'NOASSERTION'
            ? data.license.spdx_id
            : String(data.license?.name || '').trim().slice(0, 60),
        homepage: data.homepage ? sanitizeBookmarkUrl(data.homepage) || '' : '',
        topics: Array.isArray(data.topics)
          ? data.topics.map((t) => String(t).trim()).filter(Boolean).slice(0, 12)
          : [],
        avatarUrl: sanitizeMediaUrl(data.owner?.avatar_url),
        defaultBranch: String(data.default_branch || '').trim().slice(0, 60),
        pushedAt: data.pushed_at ? String(data.pushed_at) : null,
      };
    }
  } catch {
    // Fallback to HTML scraping below
  }

  // 2. Fallback: scrape public GitHub repository page HTML (immune to REST API 60/hr limit)
  try {
    const htmlRes = await fetchGitHubTextSafe(repo.canonicalUrl, {
      Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
    });
    if (htmlRes.status < 200 || htmlRes.status >= 300) return null;

    const $ = cheerio.load(htmlRes.body);
    const aboutSection = $('.BorderGrid-cell').first();
    const rawDesc =
      aboutSection.find('p.f4').first().text().trim() ||
      $('meta[name="description"]').attr('content') ||
      '';
    const description = rawDesc
      .replace(/\s*Contribute to .* development by creating an account on GitHub\.$/i, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 1000);

    const starsText =
      $('#repo-stars-counter-star').attr('title') ||
      $('#repo-stars-counter-star').text() ||
      '0';
    const forksText =
      $('#repo-network-counter').attr('title') ||
      $('#repo-network-counter').text() ||
      '0';

    const topics: string[] = [];
    $('a.topic-tag').each((_, el) => {
      if (topics.length >= 12) return;
      const t = $(el).text().trim();
      if (t) topics.push(t);
    });

    const language =
      aboutSection
        .find('a[href*="/search?l="] span.color-fg-default')
        .first()
        .text()
        .trim() || '';

    const licenseHref = aboutSection.find('a[data-analytics-event*="LICENSE"]').first().text().trim();
    const license = licenseHref.replace(/\s+license$/i, '').trim().slice(0, 60);

    const homepageRaw =
      aboutSection.find('span.flex-auto a[rel="noopener noreferrer nofollow"]').first().attr('href') ||
      '';
    const homepage = homepageRaw ? sanitizeBookmarkUrl(homepageRaw) || '' : '';

    const avatarUrl = sanitizeMediaUrl(
      $('meta[property="og:image"]').attr('content')?.includes('avatars.githubusercontent.com')
        ? $('meta[property="og:image"]').attr('content')
        : `https://github.com/${encodeURIComponent(repo.owner)}.png?size=96`
    );

    return {
      owner: repo.owner,
      repo: repo.repo,
      fullName: repo.fullName,
      description,
      stars: parseCompactCount(starsText),
      forks: parseCompactCount(forksText),
      language,
      license,
      homepage,
      topics,
      avatarUrl,
      defaultBranch: '',
      pushedAt: null,
    };
  } catch {
    return null;
  }
}
