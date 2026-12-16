import fs from 'node:fs';
import path from 'node:path';
import { Readability } from '@mozilla/readability';
import * as cheerio from 'cheerio';
import { parseHTML } from 'linkedom';
import {
  fetchBinarySafe,
  fetchProxiedDocumentSafe,
  fetchRawHtmlSafe,
  fetchTextAssetSafe,
  formatScrapeError,
  isBotChallengePage,
} from './scraper.ts';
import {
  extractFallbackStructuredFromHtml,
  fetchNotionStructuredData,
  fetchRedditStructuredData,
  isLoadingShellHtml,
  isNotionUrl,
  isRedditUrl,
  type SpecialPageExtract,
} from './specialSnapshots.ts';
import type { ArticleBlock, BookmarkRecord } from './types.ts';
import { isYouTubeUrl, scrapeYouTubeArticleForPdf } from './youtube.ts';

const DATA_DIR = path.resolve(process.env.DATA_DIR || './data');
export const SNAPSHOTS_DIR = path.resolve(DATA_DIR, 'snapshots');

if (!fs.existsSync(SNAPSHOTS_DIR)) {
  fs.mkdirSync(SNAPSHOTS_DIR, { recursive: true });
}

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;

// Archive budgets (SingleFile-style complete webpage archiving)
const MAX_PROVIDED_HTML_BYTES = 6 * 1024 * 1024; // 6 MB cap for browser-captured HTML
const MAX_STYLESHEETS = 25;
const MAX_SINGLE_CSS_BYTES = 512 * 1024; // 512 KB per CSS file
const MAX_TOTAL_CSS_BYTES = 4 * 1024 * 1024; // 4 MB total CSS
const MAX_CSS_IMPORTS_PER_SHEET = 6;

const MAX_INLINE_IMAGES = 64;
const MAX_SINGLE_IMAGE_BYTES = 1_500_000; // 1.5 MB per image
const MAX_TOTAL_IMAGES_BYTES = 14 * 1024 * 1024; // 14 MB total embedded images

const MAX_INLINE_FONTS = 6;
const MAX_SINGLE_FONT_BYTES = 260_000; // 260 KB per woff2/woff font
const MAX_TOTAL_FONTS_BYTES = 1_500_000; // 1.5 MB total embedded fonts

export type SnapshotFormat = 'html' | 'pdf';

export interface SnapshotFileInfo {
  filePath: string;
  format: SnapshotFormat;
  contentType: string;
  extension: 'html' | 'pdf';
}

function resolveSnapshotPath(bookmarkId: string, ext: 'html' | 'pdf'): string {
  if (!SAFE_ID_RE.test(bookmarkId)) {
    throw new Error('Некорректный идентификатор закладки');
  }
  const candidate = path.resolve(SNAPSHOTS_DIR, `${bookmarkId}.${ext}`);
  if (!candidate.startsWith(SNAPSHOTS_DIR + path.sep)) {
    throw new Error('Недопустимый путь к файлу снимка');
  }
  return candidate;
}

export function getSnapshotFileInfo(bookmarkId: string): SnapshotFileInfo | null {
  try {
    const htmlPath = resolveSnapshotPath(bookmarkId, 'html');
    if (fs.existsSync(htmlPath)) {
      return {
        filePath: htmlPath,
        format: 'html',
        contentType: 'text/html; charset=utf-8',
        extension: 'html',
      };
    }
    const pdfPath = resolveSnapshotPath(bookmarkId, 'pdf');
    if (fs.existsSync(pdfPath)) {
      return {
        filePath: pdfPath,
        format: 'pdf',
        contentType: 'application/pdf',
        extension: 'pdf',
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function getSnapshotFilePath(bookmarkId: string): string | null {
  return getSnapshotFileInfo(bookmarkId)?.filePath ?? null;
}

export function removeSnapshotFile(bookmarkId: string): void {
  for (const ext of ['html', 'pdf'] as const) {
    try {
      const filePath = resolveSnapshotPath(bookmarkId, ext);
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    } catch {
      // ignore missing or invalid id
    }
  }
}

export function getTotalSnapshotsSizeBytes(): number {
  try {
    if (!fs.existsSync(SNAPSHOTS_DIR)) return 0;
    const files = fs.readdirSync(SNAPSHOTS_DIR);
    let total = 0;
    for (const file of files) {
      if (!file.endsWith('.html') && !file.endsWith('.pdf')) continue;
      const full = path.resolve(SNAPSHOTS_DIR, file);
      if (!full.startsWith(SNAPSHOTS_DIR + path.sep)) continue;
      try {
        total += fs.statSync(full).size;
      } catch {
        // skip
      }
    }
    return total;
  } catch {
    return 0;
  }
}

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function detectImageOrSvgMime(buf: Buffer, headerCt: string): string | null {
  if (buf.byteLength < 4) return null;
  // WebP: RIFF....WEBP
  if (
    buf.byteLength >= 12 &&
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return 'image/webp';
  }
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  // GIF
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return 'image/gif';
  // ICO
  if (buf[0] === 0x00 && buf[1] === 0x00 && buf[2] === 0x01 && buf[3] === 0x00) {
    return 'image/x-icon';
  }
  // AVIF (ftypavif / ftypavis)
  if (
    buf.byteLength >= 12 &&
    buf[4] === 0x66 &&
    buf[5] === 0x74 &&
    buf[6] === 0x79 &&
    buf[7] === 0x70
  ) {
    const brand = buf.subarray(8, 12).toString('ascii');
    if (brand === 'avif' || brand === 'avis') return 'image/avif';
  }
  // SVG (sanitized before embedding!)
  if (
    headerCt.includes('svg') ||
    buf.subarray(0, 256).toString('utf8').trimStart().startsWith('<svg') ||
    buf.subarray(0, 256).toString('utf8').includes('<svg')
  ) {
    const snippet = buf.subarray(0, 512).toString('utf8');
    if (/<svg[\s>]/i.test(snippet)) {
      return 'image/svg+xml';
    }
  }
  return null;
}

function detectFontMime(buf: Buffer, urlStr: string, headerCt: string): string | null {
  if (buf.byteLength < 4) return null;
  // WOFF2: "wOF2"
  if (buf[0] === 0x77 && buf[1] === 0x4f && buf[2] === 0x46 && buf[3] === 0x32) {
    return 'font/woff2';
  }
  // WOFF: "wOFF"
  if (buf[0] === 0x77 && buf[1] === 0x4f && buf[2] === 0x46 && buf[3] === 0x46) {
    return 'font/woff';
  }
  if (headerCt.includes('font/woff2') || /\.woff2(\?|$)/i.test(urlStr)) return 'font/woff2';
  if (headerCt.includes('font/woff') || /\.woff(\?|$)/i.test(urlStr)) return 'font/woff';
  return null;
}

/**
 * Strips scripts, foreignObject, animations, and event handlers from fetched SVG files
 * before embedding them as data:image/svg+xml;base64 URIs.
 */
function sanitizeSvgBuffer(buf: Buffer): Buffer {
  try {
    const raw = buf.toString('utf8');
    const $ = cheerio.load(raw, { xmlMode: true });
    $('script, foreignObject, iframe, object, embed, animate, set').remove();
    $('*').each((_, node) => {
      if (node.type !== 'tag' || !node.attribs) return;
      const $el = $(node);
      for (const [attr, val] of Object.entries(node.attribs)) {
        if (/^on/i.test(attr)) {
          $el.removeAttr(attr);
          continue;
        }
        if (/^(href|xlink:href|src)$/i.test(attr) && typeof val === 'string') {
          const trimmed = val.trim().toLowerCase();
          if (
            trimmed.startsWith('javascript:') ||
            trimmed.startsWith('vbscript:') ||
            trimmed.startsWith('http:') ||
            trimmed.startsWith('https:')
          ) {
            $el.removeAttr(attr);
          }
        }
      }
    });
    return Buffer.from($.xml(), 'utf8');
  } catch {
    return buf;
  }
}

function resolveHttpUrl(raw: string | undefined, baseUrl: URL): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('#')) return '';
  if (/^(javascript|vbscript|file):/i.test(trimmed)) return '';
  if (trimmed.startsWith('data:')) {
    return /^data:(image\/(png|jpeg|jpg|gif|webp|avif|svg\+xml|x-icon)|font\/woff2?);base64,/i.test(
      trimmed
    )
      ? trimmed
      : '';
  }
  try {
    const resolved = new URL(trimmed, baseUrl);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return '';
    return resolved.toString();
  } catch {
    return '';
  }
}

function pickBestSrcFromSrcset(srcset: string, baseUrl: URL): string {
  const candidates: Array<{ url: string; score: number }> = [];
  for (const part of srcset.split(',')) {
    const tokens = part.trim().split(/\s+/);
    if (!tokens[0]) continue;
    const resolved = resolveHttpUrl(tokens[0], baseUrl);
    if (!resolved) continue;
    const desc = tokens[1] || '1x';
    let score = 1000;
    if (desc.endsWith('w')) {
      const w = parseInt(desc, 10) || 800;
      // Prefer sharp 900-1400w images without downloading 4000px originals
      score = w <= 1600 ? w : Math.max(400, 2400 - Math.floor(w / 4));
    } else if (desc.endsWith('x')) {
      const mult = parseFloat(desc) || 1;
      score = mult <= 2 ? mult * 700 : 1200;
    }
    candidates.push({ url: resolved, score });
  }
  if (candidates.length === 0) return '';
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0].url;
}

function pickBestImageSrc($el: cheerio.Cheerio<any>, baseUrl: URL): string {
  const directCandidates = [
    $el.attr('data-src'),
    $el.attr('data-original'),
    $el.attr('data-lazy-src'),
    $el.attr('data-actualsrc'),
    $el.attr('data-url'),
    $el.attr('src'),
  ];
  for (const cand of directCandidates) {
    if (!cand) continue;
    const trimmed = cand.trim();
    if (!trimmed) continue;
    // Skip tiny SVG/GIF placeholder spinners often placed in src while real URL is in data-srcset
    if (trimmed.startsWith('data:image/svg') || trimmed.startsWith('data:image/gif;base64,R0lGOD')) {
      continue;
    }
    const resolved = resolveHttpUrl(trimmed, baseUrl);
    if (resolved) return resolved;
  }

  const srcset = $el.attr('data-srcset') || $el.attr('srcset') || '';
  if (srcset) {
    const picked = pickBestSrcFromSrcset(srcset, baseUrl);
    if (picked) return picked;
  }

  // Fallback to original src even if it was a data URI
  const fallback = resolveHttpUrl($el.attr('src'), baseUrl);
  return fallback;
}

/**
 * Sanitizes CSS text to prevent </style> breakout and legacy script expressions,
 * resolves relative url(...) against cssBaseUrl, and collects candidate image/font URLs.
 */
function sanitizeAndRewriteCss(
  cssText: string,
  cssBaseUrl: URL,
  imageUrlBag: Set<string>,
  fontUrlBag: Set<string>
): string {
  // Prevent breaking out of <style> tag
  let clean = cssText.replace(/<\/style/gi, '<\\/style');
  // Strip dangerous legacy IE/Firefox CSS bindings
  clean = clean.replace(/expression\s*\([^)]*\)/gi, 'none');
  clean = clean.replace(/behavior\s*:\s*[^;}\n]+/gi, '');
  clean = clean.replace(/-moz-binding\s*:\s*[^;}\n]+/gi, '');

  // Rewrite url(...) references
  clean = clean.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (full, _quote, rawTarget) => {
    const target = String(rawTarget || '').trim();
    if (!target || target.startsWith('#')) return full;
    if (/^(javascript|vbscript|file):/i.test(target)) return 'url()';
    if (target.startsWith('data:')) {
      if (
        /^data:(image\/(png|jpeg|jpg|gif|webp|avif|svg\+xml|x-icon)|font\/woff2?|application\/font-woff2?)/i.test(
          target
        )
      ) {
        return full;
      }
      return 'url()';
    }
    const resolved = resolveHttpUrl(target, cssBaseUrl);
    if (!resolved) return 'url()';

    const pathOnly = resolved.split(/[?#]/)[0].toLowerCase();
    if (/\.(woff2|woff)$/.test(pathOnly)) {
      if (fontUrlBag.size < MAX_INLINE_FONTS * 2) {
        fontUrlBag.add(resolved);
      }
    } else if (/\.(png|jpe?g|gif|webp|avif|svg|ico)$/.test(pathOnly)) {
      if (imageUrlBag.size < MAX_INLINE_IMAGES * 2) {
        imageUrlBag.add(resolved);
      }
    }

    return `url("${resolved}")`;
  });

  return clean;
}

/**
 * Expands @import rules (1 level deep) inside a fetched stylesheet, enforcing SSRF checks and byte caps.
 */
async function expandCssImports(
  cssText: string,
  cssBaseUrl: URL,
  referer: string,
  budget: { remainingCssBytes: number },
  imageUrlBag: Set<string>,
  fontUrlBag: Set<string>,
  forceProxy = false
): Promise<string> {
  const importRegex = /@import\s+(?:url\(\s*(['"]?)([^'")]+)\1\s*\)|(['"])([^'"]+)\3)([^;]*);/gi;
  const matches = Array.from(cssText.matchAll(importRegex)).slice(0, MAX_CSS_IMPORTS_PER_SHEET);
  if (matches.length === 0) {
    return sanitizeAndRewriteCss(cssText, cssBaseUrl, imageUrlBag, fontUrlBag);
  }

  let result = cssText;
  for (const m of matches) {
    const rawHref = (m[2] || m[4] || '').trim();
    const mediaQuery = (m[5] || '').trim();
    const resolved = resolveHttpUrl(rawHref, cssBaseUrl);
    if (!resolved || budget.remainingCssBytes <= 0) {
      result = result.replace(m[0], '');
      continue;
    }

    const fetched = await fetchTextAssetSafe(
      resolved,
      Math.min(MAX_SINGLE_CSS_BYTES, budget.remainingCssBytes),
      6000,
      { referer, forceProxy }
    );
    if (!fetched || !fetched.text) {
      result = result.replace(m[0], '');
      continue;
    }

    budget.remainingCssBytes -= Buffer.byteLength(fetched.text, 'utf8');
    // Strip nested @imports at depth 2 to avoid recursion loops
    const nestedStripped = fetched.text.replace(importRegex, '');
    const rewrittenChild = sanitizeAndRewriteCss(
      nestedStripped,
      fetched.finalUrl,
      imageUrlBag,
      fontUrlBag
    );
    const wrapped = mediaQuery ? `@media ${mediaQuery} {\n${rewrittenChild}\n}` : rewrittenChild;
    result = result.replace(m[0], wrapped);
  }

  return sanitizeAndRewriteCss(result, cssBaseUrl, imageUrlBag, fontUrlBag);
}

/**
 * Concurrently downloads remote images/SVGs and encodes them as base64 data URIs.
 */
async function inlineRemoteImages(
  urls: string[],
  referer: string,
  forceProxy = false
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  const unique = Array.from(new Set(urls)).slice(0, MAX_INLINE_IMAGES);
  if (unique.length === 0) return result;

  let totalBytes = 0;
  let cursor = 0;

  async function worker() {
    while (cursor < unique.length) {
      if (totalBytes >= MAX_TOTAL_IMAGES_BYTES) return;
      const idx = cursor++;
      const url = unique[idx];
      try {
        const asset = await fetchBinarySafe(url, MAX_SINGLE_IMAGE_BYTES, 6500, {
          referer,
          forceProxy,
        });
        if (!asset || asset.buffer.byteLength === 0) continue;
        const mime = detectImageOrSvgMime(asset.buffer, asset.contentType);
        if (!mime) continue;

        let finalBuf = asset.buffer;
        if (mime === 'image/svg+xml') {
          finalBuf = sanitizeSvgBuffer(asset.buffer);
        }

        if (totalBytes + finalBuf.byteLength > MAX_TOTAL_IMAGES_BYTES) continue;
        totalBytes += finalBuf.byteLength;
        result.set(url, `data:${mime};base64,${finalBuf.toString('base64')}`);
      } catch {
        // Ignore single broken/blocked image
      }
    }
  }

  const workers = Array.from({ length: Math.min(8, unique.length) }, () => worker());
  await Promise.all(workers);
  return result;
}

/**
 * Concurrently downloads compact woff2/woff webfonts referenced by CSS and encodes them as data URIs.
 */
async function inlineRemoteFonts(
  urls: string[],
  referer: string,
  forceProxy = false
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  const unique = Array.from(new Set(urls)).slice(0, MAX_INLINE_FONTS);
  if (unique.length === 0) return result;

  let totalBytes = 0;
  let cursor = 0;

  async function worker() {
    while (cursor < unique.length) {
      if (totalBytes >= MAX_TOTAL_FONTS_BYTES) return;
      const idx = cursor++;
      const url = unique[idx];
      try {
        const asset = await fetchBinarySafe(url, MAX_SINGLE_FONT_BYTES, 5500, {
          referer,
          accept: 'font/woff2,font/woff,*/*;q=0.5',
          forceProxy,
        });
        if (!asset || asset.buffer.byteLength === 0) continue;
        const mime = detectFontMime(asset.buffer, url, asset.contentType);
        if (!mime) continue;
        if (totalBytes + asset.buffer.byteLength > MAX_TOTAL_FONTS_BYTES) continue;
        totalBytes += asset.buffer.byteLength;
        result.set(url, `data:${mime};base64,${asset.buffer.toString('base64')}`);
      } catch {
        // Ignore unreachable webfont
      }
    }
  }

  const workers = Array.from({ length: Math.min(4, unique.length) }, () => worker());
  await Promise.all(workers);
  return result;
}

const KNOWN_OVERLAY_SELECTORS = [
  '#onetrust-consent-sdk',
  '#CybotCookiebotDialog',
  '#CybotCookiebotDialogBodyUnderlay',
  '#didomi-host',
  '.fc-consent-root',
  '.qc-cmp2-container',
  '.truste_overlay',
  '.truste_box_overlay',
  '#cookie-law-info-bar',
  '#cookie-notice',
  '#gdpr-cookie-message',
  '.cc-window',
  '.cc-banner',
  'ins.adsbygoogle',
  '[id^="google_ads_iframe"]',
  '[id^="div-gpt-ad"]',
];

const COOKIE_AD_ATTR_RE =
  /\b(cookie[-_ ]?(banner|consent|notice|modal|popup|overlay|wall|dialog|bar)|gdpr[-_ ]?(banner|modal|overlay|popup)|onetrust|cybot|didomi|quantcast|consent[-_ ]?(modal|banner|overlay|popup|wall)|ad[-_ ]?(slot|banner|overlay|popup)|paywall[-_ ]?(modal|overlay|backdrop))\b/i;

const LOADING_SCREEN_ATTR_RE =
  /\b(pre[-_]?load(?:er|ing)?|page[-_]?load(?:er|ing)?|splash[-_]?(?:screen|overlay)?|load(?:ing)?[-_]?(?:screen|overlay|backdrop|mask|curtain|spinner)|initial[-_]?loader|app[-_]?loader|nuxt-loading)\b/i;

const ACTIVE_DROP_SELECTORS = [
  'script',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'base',
  'meta[http-equiv="refresh"]',
  'meta[http-equiv="Refresh"]',
  'meta[http-equiv="content-security-policy"]',
  'meta[http-equiv="Content-Security-Policy"]',
  'link[rel="modulepreload"]',
  'link[rel="prefetch"]',
  'link[rel="dns-prefetch"]',
  'link[rel="preconnect"]',
  'link[rel="manifest"]',
  'link[rel="pingback"]',
  'link[rel="preload"][as="script"]',
].join(', ');

const ARCHIVE_RESET_CSS = `
/* Dropkeep SingleFile Archive Cleanup */
html, body {
  opacity: 1 !important;
  visibility: visible !important;
  overflow: auto !important;
}
#onetrust-consent-sdk,
#CybotCookiebotDialog,
#CybotCookiebotDialogBodyUnderlay,
#didomi-host,
.fc-consent-root,
.qc-cmp2-container,
.truste_overlay,
.truste_box_overlay,
ins.adsbygoogle,
[id^="google_ads_iframe"],
[id^="div-gpt-ad"] {
  display: none !important;
  visibility: hidden !important;
}
img[data-src], img.lazyload, img.lazy {
  opacity: 1 !important;
  visibility: visible !important;
}
`;

function replaceAssetUrlsInCss(cssText: string, assetMap: Map<string, string>): string {
  if (!cssText || assetMap.size === 0) return cssText;
  return cssText.replace(/url\(\s*(['"]?)(https?:\/\/[^'")]+)\1\s*\)/gi, (full, _q, url) => {
    const dataUri = assetMap.get(url);
    return dataUri ? `url("${dataUri}")` : full;
  });
}

function extractReaderTextQuick(rawHtml: string, baseUrl: URL): { text: string; title: string } {
  try {
    const { document } = parseHTML(rawHtml);
    try {
      const baseEl = document.createElement('base');
      baseEl.setAttribute('href', baseUrl.toString());
      document.head?.appendChild(baseEl);
    } catch {
      // ignore
    }
    const reader = new Readability(document as unknown as Document, { charThreshold: 120 });
    const parsed = reader.parse();
    if (!parsed) return { text: '', title: '' };
    return {
      text: (parsed.textContent || '')
        .replace(/\r\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
        .slice(0, 60_000),
      title: (parsed.title || '').trim(),
    };
  } catch {
    return { text: '', title: '' };
  }
}

/**
 * Archives an entire webpage in SingleFile / Wayback-Machine style:
 * preserves original HTML layout, inlines external & imported CSS stylesheets,
 * embeds images/icons/SVGs/compact webfonts as data URIs, removes cookie overlays & ads,
 * and strips all executable scripts/event handlers for safe sandboxed viewing.
 */
async function archiveFullWebPageHtml(
  rawHtml: string,
  baseUrl: URL,
  meta: { createdAt: string; originalUrl: string; titleFallback: string; forceProxy?: boolean }
): Promise<string> {
  const $ = cheerio.load(rawHtml);
  const referer = baseUrl.href;
  const forceProxy = Boolean(meta.forceProxy);

  // 1. Rescue real <img> tags inside <noscript> fallbacks if their sibling <img> lacks a real src
  $('noscript').each((_, node) => {
    const inner = $(node).html() || '';
    if (!inner || !/<img\b/i.test(inner)) return;
    const $frag = cheerio.load(`<div id="dk-ns">${inner}</div>`);
    const $nsImg = $frag('#dk-ns img').first();
    if (!$nsImg.length) return;
    const nsSrc = resolveHttpUrl($nsImg.attr('src'), baseUrl);
    if (!nsSrc) return;
    const $prev = $(node).prev('img');
    if ($prev.length) {
      const prevSrc = ($prev.attr('src') || '').trim();
      if (!prevSrc || prevSrc.startsWith('data:image/gif') || prevSrc.startsWith('data:image/svg')) {
        $prev.attr('src', nsSrc);
      }
    }
  });
  $('noscript').remove();

  // 2. Remove active/dangerous tags and unnecessary prefetch links
  $(ACTIVE_DROP_SELECTORS).remove();

  // 3. Remove known cookie-consent overlays and ad containers without ever touching page content
  for (const sel of KNOWN_OVERLAY_SELECTORS) {
    try {
      $(sel).remove();
    } catch {
      // ignore selector mismatch
    }
  }
  $('body *').each((_, node) => {
    if (node.type !== 'tag') return;
    const tag = node.name.toLowerCase();
    if (tag === 'main' || tag === 'article' || tag === 'body' || tag === 'html') return;
    const $el = $(node);
    const idAndClass = `${$el.attr('id') || ''} ${$el.attr('class') || ''}`;
    if (!idAndClass.trim()) return;
    const textLen = $el.text().trim().length;
    if (COOKIE_AD_ATTR_RE.test(idAndClass)) {
      if (textLen < 2200 && $el.find('article, main').length === 0) {
        $el.remove();
      }
      return;
    }
    if (LOADING_SCREEN_ATTR_RE.test(idAndClass)) {
      if (textLen < 450 && $el.find('article, main, h1').length === 0 && $el.find('p').length <= 1) {
        $el.remove();
      }
    }
  });

  // Unlock scroll and strip pre-hydration hidden cloaks left over after removing JS
  for (const rootSel of ['html', 'body', 'main', '#__next', '#__nuxt', '#app', '#root']) {
    const $root = $(rootSel);
    if (!$root.length) continue;
    const st = $root.attr('style');
    if (st) {
      const cleanedStyle = st
        .replace(/overflow(?:-[xy])?\s*:\s*hidden\s*(!important)?\s*;?/gi, '')
        .replace(/opacity\s*:\s*0(?:\.0+)?\s*(!important)?\s*;?/gi, '')
        .replace(/visibility\s*:\s*hidden\s*(!important)?\s*;?/gi, '');
      $root.attr('style', cleanedStyle);
    }
    $root.removeAttr('hidden');
  }

  // 4. Sanitize inline <svg> elements (strip scripts/foreignObject/animations while keeping vectors!)
  $('svg').each((_, svgNode) => {
    const $svg = $(svgNode);
    $svg.find('script, foreignObject, iframe, object, embed, animate, set').remove();
    $svg.find('use').each((__, useNode) => {
      const $use = $(useNode);
      const href = ($use.attr('href') || $use.attr('xlink:href') || '').trim();
      if (href && !href.startsWith('#')) {
        $use.removeAttr('href');
        $use.removeAttr('xlink:href');
      }
    });
  });

  // 5. Collect and inline external CSS stylesheets (<link rel="stylesheet"> + preload as="style")
  const imageUrlBag = new Set<string>();
  const fontUrlBag = new Set<string>();
  const cssBudget = { remainingCssBytes: MAX_TOTAL_CSS_BYTES };

  const linkNodes: Array<{ el: any; href: string; media: string }> = [];
  $('link[rel]').each((_, node) => {
    if (linkNodes.length >= MAX_STYLESHEETS) return;
    const $link = $(node);
    const rel = ($link.attr('rel') || '').toLowerCase();
    const asAttr = ($link.attr('as') || '').toLowerCase();
    const isStylesheet =
      rel.split(/\s+/).includes('stylesheet') || (rel.includes('preload') && asAttr === 'style');
    if (!isStylesheet) return;

    const href = resolveHttpUrl($link.attr('href'), baseUrl);
    if (!href) {
      $link.remove();
      return;
    }
    linkNodes.push({ el: node, href, media: ($link.attr('media') || '').trim() });
  });

  // Fetch stylesheets concurrently (pool of 6)
  const fetchedStylesheets = new Map<string, { css: string }>();
  const uniqueSheetUrls = Array.from(new Set(linkNodes.map((n) => n.href)));
  let sheetCursor = 0;

  async function cssWorker() {
    while (sheetCursor < uniqueSheetUrls.length) {
      if (cssBudget.remainingCssBytes <= 0) return;
      const idx = sheetCursor++;
      const sheetUrl = uniqueSheetUrls[idx];
      try {
        const res = await fetchTextAssetSafe(
          sheetUrl,
          Math.min(MAX_SINGLE_CSS_BYTES, cssBudget.remainingCssBytes),
          7000,
          { referer, forceProxy }
        );
        if (!res || !res.text) continue;
        cssBudget.remainingCssBytes -= Buffer.byteLength(res.text, 'utf8');
        const processed = await expandCssImports(
          res.text,
          res.finalUrl,
          referer,
          cssBudget,
          imageUrlBag,
          fontUrlBag,
          forceProxy
        );
        fetchedStylesheets.set(sheetUrl, { css: processed });
      } catch {
        // Keep graceful fallback below
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(6, uniqueSheetUrls.length) }, () => cssWorker()));

  // Replace <link rel="stylesheet"> in-place with <style> preserving cascade order & media queries
  for (const item of linkNodes) {
    const $link = $(item.el);
    const inlined = fetchedStylesheets.get(item.href);
    if (inlined) {
      const mediaAttr =
        item.media && item.media.toLowerCase() !== 'all'
          ? ` media="${escapeHtml(item.media)}"`
          : '';
      $link.replaceWith(`<style data-dk-inlined="1"${mediaAttr}>${inlined.css}</style>`);
    } else {
      // Update href to resolved absolute URL as a graceful fallback if CDN blocked server fetch
      $link.attr('href', item.href);
      $link.removeAttr('integrity');
      $link.removeAttr('crossorigin');
      $link.removeAttr('nonce');
    }
  }

  // 6. Sanitize & rewrite inline <style> blocks
  $('style').each((_, node) => {
    const $style = $(node);
    if ($style.attr('data-dk-inlined') === '1') return;
    const rawCss = $style.html() || '';
    if (!rawCss.trim()) return;
    const cleanCss = sanitizeAndRewriteCss(rawCss, baseUrl, imageUrlBag, fontUrlBag);
    $style.html(cleanCss);
  });

  // 7. Collect <img>, favicon, and inline style="...url(...)..." image URLs
  const imgBindings: Array<{ el: any; url: string }> = [];
  $('img').each((_, node) => {
    const $img = $(node);
    // Skip 1x1 tracking pixels
    const wAttr = Number($img.attr('width') || 0);
    const hAttr = Number($img.attr('height') || 0);
    if ((wAttr > 0 && wAttr <= 2) || (hAttr > 0 && hAttr <= 2)) {
      $img.remove();
      return;
    }

    const bestSrc = pickBestImageSrc($img, baseUrl);
    if (!bestSrc) {
      $img.removeAttr('srcset');
      $img.removeAttr('data-srcset');
      return;
    }

    $img.attr('src', bestSrc);
    $img.removeAttr('loading');
    $img.removeAttr('decoding');
    $img.removeAttr('data-src');
    $img.removeAttr('data-original');
    $img.removeAttr('data-lazy-src');
    $img.removeAttr('data-srcset');

    if (bestSrc.startsWith('http://') || bestSrc.startsWith('https://')) {
      imgBindings.push({ el: node, url: bestSrc });
      imageUrlBag.add(bestSrc);
    } else {
      // Already a data: URI (e.g., canvas capture from extension)
      $img.removeAttr('srcset');
    }
  });

  // Collect favicon so downloaded .html keeps the original site's icon
  let faviconNode: any = null;
  let faviconUrl = '';
  $('link[rel]').each((_, node) => {
    if (faviconNode) return;
    const rel = ($(node).attr('rel') || '').toLowerCase();
    if (rel.includes('icon')) {
      const resolved = resolveHttpUrl($(node).attr('href'), baseUrl);
      if (resolved && (resolved.startsWith('http://') || resolved.startsWith('https://'))) {
        faviconNode = node;
        faviconUrl = resolved;
        imageUrlBag.add(resolved);
      }
    }
  });

  // Collect inline style="background-image: url(...)" URLs & sanitize inline style attributes
  $('[style]').each((_, node) => {
    const $el = $(node);
    const rawStyle = $el.attr('style') || '';
    if (!rawStyle) return;
    const cleanStyle = sanitizeAndRewriteCss(rawStyle, baseUrl, imageUrlBag, fontUrlBag);
    $el.attr('style', cleanStyle);
  });

  // 8. Download and embed images & compact webfonts concurrently
  const [inlinedImages, inlinedFonts] = await Promise.all([
    inlineRemoteImages(Array.from(imageUrlBag), referer, forceProxy),
    inlineRemoteFonts(Array.from(fontUrlBag), referer, forceProxy),
  ]);

  const combinedAssets = new Map<string, string>([...inlinedImages, ...inlinedFonts]);

  // Apply inlined data URIs to <img> elements (and drop <picture><source> when <img> is inlined!)
  for (const binding of imgBindings) {
    const $img = $(binding.el);
    const dataUri = inlinedImages.get(binding.url);
    if (dataUri) {
      $img.attr('src', dataUri);
      $img.removeAttr('srcset');
      $img.removeAttr('sizes');
      const $parent = $img.parent();
      if ($parent.length && $parent[0].type === 'tag' && $parent[0].name.toLowerCase() === 'picture') {
        $parent.children('source').remove();
      }
    } else {
      // Rewrite srcset to absolute URLs if any remain
      const rawSrcset = $img.attr('srcset');
      if (rawSrcset) {
        const picked = pickBestSrcFromSrcset(rawSrcset, baseUrl);
        if (picked) $img.attr('src', picked);
        $img.removeAttr('srcset');
      }
    }
  }

  // Apply inlined favicon
  if (faviconNode && faviconUrl) {
    const favData = inlinedImages.get(faviconUrl);
    if (favData) {
      $(faviconNode).attr('href', favData);
    } else {
      $(faviconNode).attr('href', faviconUrl);
    }
  }

  // Apply inlined data URIs into <style> tags and inline style="..." attributes
  if (combinedAssets.size > 0) {
    $('style').each((_, node) => {
      const $style = $(node);
      const css = $style.html() || '';
      if (!css.includes('url(')) return;
      $style.html(replaceAssetUrlsInCss(css, combinedAssets));
    });
    $('[style]').each((_, node) => {
      const $el = $(node);
      const st = $el.attr('style') || '';
      if (!st.includes('url(')) return;
      $el.attr('style', replaceAssetUrlsInCss(st, combinedAssets));
    });
  }

  // 9. Final strict security sweep across EVERY element in the DOM
  $('*').each((_, node) => {
    if (node.type !== 'tag' || !node.attribs) return;
    const tag = node.name.toLowerCase();
    const $el = $(node);

    for (const [attr, rawVal] of Object.entries(node.attribs)) {
      const lowerAttr = attr.toLowerCase();
      // Strip every inline event handler (onclick, onload, onerror, etc.)
      if (lowerAttr.startsWith('on')) {
        $el.removeAttr(attr);
        continue;
      }
      if (
        lowerAttr === 'srcdoc' ||
        lowerAttr === 'formaction' ||
        lowerAttr === 'ping' ||
        lowerAttr === 'nonce'
      ) {
        $el.removeAttr(attr);
        continue;
      }
      if (tag === 'form' && lowerAttr === 'action') {
        $el.removeAttr(attr);
        continue;
      }
      if (tag === 'a' || tag === 'area') {
        if (lowerAttr === 'href') {
          const val = String(rawVal || '').trim();
          if (!val || val.startsWith('#')) continue;
          if (/^(javascript|vbscript|file|data):/i.test(val)) {
            $el.removeAttr(attr);
            continue;
          }
          try {
            const resolved = new URL(val, baseUrl);
            if (
              resolved.protocol === 'http:' ||
              resolved.protocol === 'https:' ||
              resolved.protocol === 'mailto:'
            ) {
              $el.attr('href', resolved.toString());
              $el.attr('target', '_blank');
              $el.attr('rel', 'noopener noreferrer');
            } else {
              $el.removeAttr(attr);
            }
          } catch {
            $el.removeAttr(attr);
          }
        }
      } else if (lowerAttr === 'src' || lowerAttr === 'poster') {
        const val = String(rawVal || '').trim();
        if (!val) continue;
        if (val.startsWith('data:')) {
          if (!/^data:image\/(png|jpeg|jpg|gif|webp|avif|svg\+xml|x-icon);base64,/i.test(val)) {
            $el.removeAttr(attr);
          }
          continue;
        }
        const resolved = resolveHttpUrl(val, baseUrl);
        if (resolved) {
          $el.attr(attr, resolved);
        } else {
          $el.removeAttr(attr);
        }
      } else if (lowerAttr === 'srcset') {
        // Resolve remaining <source srcset> (e.g. inside un-inlined <picture>)
        const picked = pickBestSrcFromSrcset(String(rawVal || ''), baseUrl);
        if (picked) {
          $el.attr('srcset', picked);
        } else {
          $el.removeAttr('srcset');
        }
      }
    }
  });

  // 10. Ensure proper HTML5 structure, charset, archive metadata, and cleanup CSS
  const $html = $('html');
  if ($html.length) {
    $html.attr('data-dk-snapshot', 'fullpage');
  }
  let $head = $('head');
  if (!$head.length) {
    $('html').prepend('<head></head>');
    $head = $('head');
  }
  if ($head.find('meta[charset]').length === 0) {
    $head.prepend('<meta charset="utf-8" />');
  }
  if ($head.find('title').length === 0) {
    $head.append(`<title>${escapeHtml(meta.titleFallback)}</title>`);
  }
  $head.append(
    `<meta name="dropkeep-archived-url" content="${escapeHtml(meta.originalUrl)}" />` +
      `<meta name="dropkeep-archived-at" content="${escapeHtml(meta.createdAt)}" />` +
      `<style data-dk-reset="1">${ARCHIVE_RESET_CSS}</style>`
  );

  let serialized = $.html();
  if (!/^\s*<!doctype\s+html/i.test(serialized)) {
    serialized = `<!doctype html>\n${serialized}`;
  }
  return serialized;
}

/**
 * Fallback styled archive page used ONLY when the remote webpage could not be fetched at all
 * (e.g. Cloudflare / 403 / YouTube SPA) and no browser-captured HTML was provided.
 */
function buildFallbackArchiveDocument(params: {
  title: string;
  url: string;
  domain: string;
  byline?: string;
  excerpt: string;
  createdAt: string;
  notice: string;
  blocks?: ArticleBlock[];
  readerContent: string;
  coverDataUri: string;
}): string {
  const safeHref =
    params.url.startsWith('http://') || params.url.startsWith('https://') ? params.url : '';
  const bodyParts: string[] = [];

  if (params.notice) {
    bodyParts.push(`<div class="dk-notice">${escapeHtml(params.notice)}</div>`);
  }
  if (params.coverDataUri) {
    bodyParts.push(
      `<figure class="dk-cover"><img src="${params.coverDataUri}" alt="" /></figure>`
    );
  }
  if (params.blocks && params.blocks.length > 0) {
    for (const block of params.blocks) {
      const txt = escapeHtml(block.text);
      if (block.kind === 'h1' || block.kind === 'h2' || block.kind === 'h3') {
        bodyParts.push(`<h2>${txt}</h2>`);
      } else if (block.kind === 'quote') {
        bodyParts.push(`<blockquote>${txt}</blockquote>`);
      } else if (block.kind === 'code') {
        bodyParts.push(`<pre><code>${txt}</code></pre>`);
      } else if (block.kind === 'li') {
        bodyParts.push(`<ul><li>${txt}</li></ul>`);
      } else {
        bodyParts.push(`<p>${txt}</p>`);
      }
    }
  } else if (params.readerContent.trim()) {
    const paragraphs = params.readerContent
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);
    for (const p of paragraphs) {
      bodyParts.push(`<p>${escapeHtml(p).replace(/\n/g, '<br />')}</p>`);
    }
  } else if (params.excerpt.trim()) {
    bodyParts.push(`<p>${escapeHtml(params.excerpt)}</p>`);
  }

  return `<!doctype html>
<html lang="ru" data-dk-snapshot="fallback">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(params.title)}</title>
<style>
:root { --dk-bg:#ffffff; --dk-surface:#f6f7f9; --dk-border:#e4e7ec; --dk-text:#1c2026; --dk-muted:#5d6673; --dk-accent:#0b72e7; --dk-code-bg:#f1f4f8; --dk-font-scale:1; }
* { box-sizing: border-box; }
body { margin:0; background:var(--dk-bg); color:var(--dk-text); font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif; font-size:calc(16px * var(--dk-font-scale)); line-height:1.7; }
main { max-width:760px; margin:0 auto; padding:32px 22px 64px; }
h1 { margin:0 0 10px; font-size:1.85em; line-height:1.25; }
.dk-meta { font-size:0.86em; color:var(--dk-muted); margin-bottom:20px; word-break:break-all; }
.dk-meta a { color:var(--dk-accent); }
.dk-notice { padding:12px 14px; border-radius:8px; background:var(--dk-surface); border:1px solid var(--dk-border); color:var(--dk-muted); font-size:0.9em; margin-bottom:20px; }
.dk-cover { margin:0 0 22px; }
.dk-cover img { width:100%; max-height:420px; object-fit:cover; border-radius:10px; }
p { margin:0 0 1.05em; }
h2 { margin:1.5em 0 0.6em; font-size:1.3em; }
blockquote { margin:16px 0; padding:4px 0 4px 14px; border-left:3px solid var(--dk-accent); color:var(--dk-muted); }
pre { padding:14px; border-radius:8px; background:var(--dk-code-bg); overflow-x:auto; font-size:0.86em; }
</style>
</head>
<body>
<main>
  <h1>${escapeHtml(params.title)}</h1>
  <div class="dk-meta">${params.byline ? `${escapeHtml(params.byline)} · ` : ''}${safeHref ? `<a href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer">${escapeHtml(safeHref)}</a>` : escapeHtml(params.domain)}</div>
  ${bodyParts.join('\n')}
</main>
</body>
</html>`;
}

async function buildSpecialExtractArchiveDocument(
  extract: SpecialPageExtract,
  createdAt: string
): Promise<string> {
  const safeHref =
    extract.url.startsWith('http://') || extract.url.startsWith('https://') ? extract.url : '';
  const allImgs = Array.from(
    new Set([extract.cover, ...extract.imageUrls].filter((u) => /^https?:\/\//i.test(u)))
  );
  const inlinedMap = allImgs.length
    ? await inlineRemoteImages(allImgs, extract.url)
    : new Map<string, string>();

  let bodyHtml = extract.bodyHtml;
  if (inlinedMap.size > 0) {
    const $body = cheerio.load(`<div id="dk-root">${bodyHtml}</div>`, null, false);
    $body('img').each((_, node) => {
      const src = $body(node).attr('src') || '';
      const dataUri = inlinedMap.get(src);
      if (dataUri) {
        $body(node).attr('src', dataUri);
      }
    });
    bodyHtml = $body('#dk-root').html() || bodyHtml;
  }

  const coverDataUri = extract.cover ? inlinedMap.get(extract.cover) || extract.cover : '';

  return `<!doctype html>
<html lang="ru" data-dk-snapshot="special-${escapeHtml(extract.source)}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="dropkeep-archived-url" content="${escapeHtml(extract.url)}" />
<meta name="dropkeep-archived-at" content="${escapeHtml(createdAt)}" />
<title>${escapeHtml(extract.title)}</title>
<style>
:root { --dk-bg:#ffffff; --dk-surface:#f6f7f9; --dk-border:#e4e7ec; --dk-text:#1c2026; --dk-muted:#5d6673; --dk-accent:#0b72e7; --dk-code-bg:#f1f4f8; --dk-font-scale:1; }
@media (prefers-color-scheme: dark) {
  :root { --dk-bg:#191a1e; --dk-surface:#22242a; --dk-border:#32353e; --dk-text:#e6e8ec; --dk-muted:#9aa1ad; --dk-accent:#58a6ff; --dk-code-bg:#23262e; }
}
* { box-sizing: border-box; }
body { margin:0; background:var(--dk-bg); color:var(--dk-text); font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif; font-size:calc(16px * var(--dk-font-scale)); line-height:1.7; }
main { max-width:800px; margin:0 auto; padding:28px 22px 64px; }
.dk-hero-cover { width:100%; max-height:260px; object-fit:cover; border-radius:10px; margin:0 0 20px; display:block; }
h1 { margin:0 0 10px; font-size:1.85em; line-height:1.25; }
h2 { margin:1.5em 0 0.6em; font-size:1.32em; line-height:1.3; }
h3 { margin:1.25em 0 0.5em; font-size:1.12em; }
.dk-meta { font-size:0.86em; color:var(--dk-muted); margin-bottom:22px; word-break:break-all; }
.dk-meta a, a { color:var(--dk-accent); }
p { margin:0 0 0.95em; }
blockquote { margin:14px 0; padding:4px 0 4px 14px; border-left:3px solid var(--dk-accent); color:var(--dk-muted); }
pre { padding:14px; border-radius:8px; background:var(--dk-code-bg); overflow-x:auto; font-size:0.86em; position:relative; }
code { font-family:ui-monospace,SFMono-Regular,Menlo,monospace; background:var(--dk-code-bg); padding:1px 5px; border-radius:4px; font-size:0.9em; }
pre code { background:none; padding:0; }
.dk-code-lang { font-size:0.75em; text-transform:uppercase; color:var(--dk-muted); margin-bottom:6px; }
hr { border:0; border-top:1px solid var(--dk-border); margin:20px 0; }
.dk-media { margin:16px 0; }
.dk-media img { max-width:100%; height:auto; border-radius:8px; display:block; }
.dk-media figcaption { font-size:0.85em; color:var(--dk-muted); margin-top:6px; }
.dk-callout { display:flex; gap:10px; padding:12px 14px; border-radius:8px; background:var(--dk-surface); border:1px solid var(--dk-border); margin:12px 0; }
.dk-callout-icon { font-size:1.15em; line-height:1.4; }
.dk-callout-body { flex:1; min-width:0; }
.dk-todo { display:flex; align-items:flex-start; gap:9px; margin:6px 0; }
.dk-todo-box { width:17px; height:17px; margin-top:4px; border:1.5px solid var(--dk-muted); border-radius:4px; display:inline-flex; align-items:center; justify-content:center; font-size:12px; flex-shrink:0; }
.dk-todo-box.checked { background:var(--dk-accent); border-color:var(--dk-accent); color:#fff; }
.dk-done { text-decoration:line-through; color:var(--dk-muted); }
.dk-indent { padding-left:20px; }
.dk-ul, .dk-ol { margin:4px 0 8px; padding-left:22px; }
.dk-bookmark-card { display:flex; flex-direction:column; gap:3px; padding:11px 14px; border:1px solid var(--dk-border); border-radius:8px; background:var(--dk-surface); text-decoration:none; margin:10px 0; }
.dk-bookmark-card small { color:var(--dk-muted); font-size:0.8em; word-break:break-all; }
.dk-subpage { padding:8px 12px; border-radius:7px; background:var(--dk-surface); margin:6px 0; }
.dk-table { width:100%; border-collapse:collapse; margin:14px 0; font-size:0.92em; }
.dk-table td { border:1px solid var(--dk-border); padding:7px 10px; vertical-align:top; }
.dk-ext-link { padding:10px 12px; border-radius:8px; background:var(--dk-surface); border:1px solid var(--dk-border); margin-bottom:16px; word-break:break-all; }
.dk-comments { margin-top:28px; padding-top:16px; border-top:1px solid var(--dk-border); }
.dk-comment { padding:10px 12px; border-left:2px solid var(--dk-border); margin:10px 0; }
.dk-comment-meta { font-size:0.84em; color:var(--dk-muted); margin-bottom:4px; }
.dk-feed-item { padding:14px 0; border-bottom:1px solid var(--dk-border); }
.dk-feed-item h3 { margin:0 0 4px; }
</style>
</head>
<body>
<main>
  ${coverDataUri && extract.source === 'notion' ? `<img class="dk-hero-cover" src="${escapeHtml(coverDataUri)}" alt="" />` : ''}
  <h1>${escapeHtml(extract.title)}</h1>
  <div class="dk-meta">${extract.byline ? `${escapeHtml(extract.byline)} · ` : ''}${safeHref ? `<a href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer">${escapeHtml(safeHref)}</a>` : ''}</div>
  ${bodyHtml}
</main>
</body>
</html>`;
}

/**
 * Generates a SingleFile / Wayback-style complete offline HTML webpage copy
 * (full original layout + inlined CSS stylesheets + embedded images & icons + zero scripts/cookie banners).
 * Accepts optional browser-captured `providedHtml` from the Dropkeep extension so even sites
 * behind login, Cloudflare, or heavy client-side JS render cleanly offline.
 */
export async function generateBookmarkPdfSnapshot(
  bookmark: BookmarkRecord,
  options?: { providedHtml?: string }
): Promise<{ sizeBytes: number; createdAt: string; readerContent: string; format: SnapshotFormat }> {
  const htmlTargetPath = resolveSnapshotPath(bookmark.id, 'html');
  const legacyPdfPath = resolveSnapshotPath(bookmark.id, 'pdf');
  const tempPath = `${htmlTargetPath}.tmp`;
  const createdAt = new Date().toISOString();

  let baseUrl: URL;
  try {
    baseUrl = new URL(bookmark.url);
  } catch {
    throw new Error('Некорректный URL закладки для создания офлайн-копии');
  }

  let readerContent = bookmark.reader_content || '';
  let finalHtml = '';

  const providedHtml =
    typeof options?.providedHtml === 'string' && options.providedHtml.trim().length > 0
      ? options.providedHtml.slice(0, MAX_PROVIDED_HTML_BYTES)
      : '';

  if (providedHtml) {
    // Browser extension sent the live rendered page DOM (+ captured CSS)
    if (!readerContent || readerContent.trim().length < 200) {
      const extracted = extractReaderTextQuick(providedHtml, baseUrl);
      if (extracted.text.length > readerContent.length) {
        readerContent = extracted.text;
      }
    }
    finalHtml = await archiveFullWebPageHtml(providedHtml, baseUrl, {
      createdAt,
      originalUrl: bookmark.url,
      titleFallback: bookmark.title || bookmark.domain || bookmark.url,
    });
  } else if (isYouTubeUrl(bookmark.url)) {
    const ytArticle = await scrapeYouTubeArticleForPdf(bookmark.url);
    if (ytArticle?.reader_content) readerContent = ytArticle.reader_content;
    const coverMap =
      bookmark.cover && /^https?:\/\//i.test(bookmark.cover)
        ? await inlineRemoteImages([bookmark.cover], baseUrl.href)
        : new Map<string, string>();
    finalHtml = buildFallbackArchiveDocument({
      title: ytArticle?.title || bookmark.title || bookmark.url,
      url: bookmark.url,
      domain: bookmark.domain,
      byline: ytArticle?.author || '',
      excerpt: ytArticle?.excerpt || bookmark.excerpt || '',
      createdAt,
      notice:
        'YouTube-видео не воспроизводится офлайн. Сохранены описание и расшифровка видео (полную страницу с комментариями можно сохранить через расширение браузера).',
      blocks: ytArticle?.blocks,
      readerContent,
      coverDataUri: coverMap.get(bookmark.cover) || '',
    });
  } else {
    let fetchErrorReason = '';

    // Try dedicated extractors first for Notion & Reddit (which ship empty JS loading shells or block standard HTML fetch)
    if (isNotionUrl(bookmark.url)) {
      const notion = await fetchNotionStructuredData(bookmark.url);
      if (notion) {
        if (notion.readerContent.length > readerContent.length) {
          readerContent = notion.readerContent;
        }
        finalHtml = await buildSpecialExtractArchiveDocument(notion, createdAt);
      }
    } else if (isRedditUrl(bookmark.url)) {
      const reddit = await fetchRedditStructuredData(bookmark.url);
      if (reddit) {
        if (reddit.readerContent.length > readerContent.length) {
          readerContent = reddit.readerContent;
        }
        finalHtml = await buildSpecialExtractArchiveDocument(reddit, createdAt);
      }
    }

    if (!finalHtml) {
      try {
        // For Reddit if JSON API was unavailable, prefer old.reddit.com SSR HTML over shreddit JS shell
        let targetFetchUrl = bookmark.url;
        if (isRedditUrl(bookmark.url)) {
          try {
            const u = new URL(bookmark.url);
            if (u.hostname.endsWith('reddit.com')) {
              u.hostname = 'old.reddit.com';
              targetFetchUrl = u.toString();
            }
          } catch {
            // keep original URL
          }
        }

        const page = await fetchRawHtmlSafe(targetFetchUrl);
        baseUrl = page.finalUrl;

        if (page.status >= 400) {
          fetchErrorReason = `Сайт вернул HTTP ${page.status}`;
        } else if (
          !page.contentType.toLowerCase().includes('text/html') &&
          !page.contentType.toLowerCase().includes('application/xhtml')
        ) {
          fetchErrorReason = `Страница вернула не-HTML контент (${page.contentType.split(';')[0] || 'unknown'})`;
        } else {
          const $check = cheerio.load(page.body.slice(0, 8000));
          const checkTitle = ($check('title').first().text() || '').trim();
          if (isBotChallengePage(page.status, checkTitle, page.body.slice(0, 4000), page.headers)) {
            fetchErrorReason = 'Сайт показал защиту от ботов (Cloudflare / WAF)';
          } else if (page.body.includes('notion-app')) {
            const notion = await fetchNotionStructuredData(page.finalUrl.toString(), page.body);
            if (notion) {
              if (notion.readerContent.length > readerContent.length) {
                readerContent = notion.readerContent;
              }
              finalHtml = await buildSpecialExtractArchiveDocument(notion, createdAt);
            } else {
              fetchErrorReason = 'Публичная страница Notion требует выполнения JavaScript или авторизации';
            }
          } else if (isLoadingShellHtml(page.body)) {
            const spaFallback = extractFallbackStructuredFromHtml(page.body, page.finalUrl);
            if (spaFallback.readerContent.length > readerContent.length) {
              readerContent = spaFallback.readerContent;
            }
            const coverToUse = bookmark.cover || spaFallback.cover;
            const coverMap =
              coverToUse && /^https?:\/\//i.test(coverToUse)
                ? await inlineRemoteImages([coverToUse], page.finalUrl.href)
                : new Map<string, string>();
            finalHtml = buildFallbackArchiveDocument({
              title: spaFallback.title || bookmark.title || bookmark.domain || bookmark.url,
              url: bookmark.url,
              domain: bookmark.domain,
              excerpt: spaFallback.excerpt || bookmark.excerpt || '',
              createdAt,
              notice:
                'Сайт отдаёт пустой экран загрузки без JavaScript (SPA). Сохранены извлечённые данные; чтобы сохранить полную интерактивную версию страницы, используйте расширение Dropkeep в браузере.',
              blocks: spaFallback.blocks.length ? spaFallback.blocks : undefined,
              readerContent,
              coverDataUri: coverMap.get(coverToUse) || '',
            });
          } else {
            if (!readerContent || readerContent.trim().length < 200) {
              const extracted = extractReaderTextQuick(page.body, page.finalUrl);
              if (extracted.text.length > readerContent.length) {
                readerContent = extracted.text;
              }
            }
            finalHtml = await archiveFullWebPageHtml(page.body, page.finalUrl, {
              createdAt,
              originalUrl: bookmark.url,
              titleFallback: bookmark.title || bookmark.domain || bookmark.url,
            });
          }
        }
      } catch (err) {
        fetchErrorReason = formatScrapeError(err);
      }
    }

    if (!finalHtml) {
      const coverMap =
        bookmark.cover && /^https?:\/\//i.test(bookmark.cover)
          ? await inlineRemoteImages([bookmark.cover], baseUrl.href)
          : new Map<string, string>();
      finalHtml = buildFallbackArchiveDocument({
        title: bookmark.title || bookmark.domain || bookmark.url,
        url: bookmark.url,
        domain: bookmark.domain,
        excerpt: bookmark.excerpt || '',
        createdAt,
        notice: fetchErrorReason
          ? `Полную веб-страницу не удалось загрузить с сервера (${fetchErrorReason}). Чтобы сохранить точную копию защищённой страницы с оформлением, откройте её в браузере и сохраните через расширение Dropkeep.`
          : 'Не удалось получить HTML страницы. Сохранены данные карточки.',
        readerContent,
        coverDataUri: coverMap.get(bookmark.cover) || '',
      });
    }
  }

  fs.writeFileSync(tempPath, finalHtml, 'utf8');
  fs.renameSync(tempPath, htmlTargetPath);

  if (fs.existsSync(legacyPdfPath)) {
    try {
      fs.unlinkSync(legacyPdfPath);
    } catch {
      // ignore cleanup error
    }
  }

  const sizeBytes = fs.statSync(htmlTargetPath).size;
  return { sizeBytes, createdAt, readerContent, format: 'html' };
}

export async function fetchProxiedBookmarkContent(
  rawUrl: string,
  titleFallback: string
): Promise<{
  kind: 'html' | 'binary' | 'text';
  status: number;
  contentType: string;
  body: string | Buffer;
}> {
  const doc = await fetchProxiedDocumentSafe(rawUrl);
  const baseMime = doc.contentType.split(';')[0].trim().toLowerCase();
  const headSample = doc.buffer.subarray(0, 512).toString('utf8');
  const looksLikeHtml =
    baseMime.includes('text/html') ||
    baseMime.includes('application/xhtml') ||
    (!baseMime && /^\s*<!doctype\s+html|^\s*<html[\s>]/i.test(headSample));

  if (looksLikeHtml) {
    if (doc.buffer.byteLength === 0) {
      throw new Error(`Сайт вернул пустой ответ (HTTP ${doc.status || '—'})`);
    }
    const rawHtml = doc.buffer.toString('utf8');
    const safeHtml = await archiveFullWebPageHtml(rawHtml, doc.finalUrl, {
      createdAt: new Date().toISOString(),
      originalUrl: rawUrl,
      titleFallback,
      forceProxy: true,
    });
    return {
      kind: 'html',
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: safeHtml,
    };
  }

  if (baseMime === 'application/pdf') {
    return {
      kind: 'binary',
      status: 200,
      contentType: 'application/pdf',
      body: doc.buffer,
    };
  }

  if (baseMime === 'image/svg+xml') {
    return {
      kind: 'binary',
      status: 200,
      contentType: 'image/svg+xml; charset=utf-8',
      body: sanitizeSvgBuffer(doc.buffer),
    };
  }

  if (/^image\/(png|jpeg|jpg|gif|webp|avif|x-icon|vnd\.microsoft\.icon)$/.test(baseMime)) {
    return {
      kind: 'binary',
      status: 200,
      contentType: baseMime,
      body: doc.buffer,
    };
  }

  return {
    kind: 'text',
    status: 200,
    contentType: 'text/plain; charset=utf-8',
    body: doc.buffer.toString('utf8'),
  };
}

export function renderProxyErrorHtml(params: {
  title: string;
  message: string;
  targetUrl?: string;
  lang?: 'ru' | 'en';
}): string {
  const lang = params.lang === 'en' ? 'en' : 'ru';
  const safeTarget =
    params.targetUrl && (params.targetUrl.startsWith('http://') || params.targetUrl.startsWith('https://'))
      ? params.targetUrl
      : '';
  const waybackHref = safeTarget ? `https://web.archive.org/web/${safeTarget}` : '';
  const directLabel = lang === 'en' ? 'Open directly' : 'Открыть напрямую';

  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(params.title)}</title>
<style>
  body { margin:0; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif; background:#f6f7f9; color:#181a1f; display:flex; align-items:center; justify-content:center; min-height:100vh; padding:24px; box-sizing:border-box; }
  .card { max-width:520px; width:100%; background:#fff; border:1px solid #e2e5eb; border-radius:12px; padding:24px; box-shadow:0 8px 24px rgba(15,23,42,0.06); }
  h1 { margin:0 0 8px; font-size:18px; line-height:1.35; }
  p { margin:0 0 18px; font-size:14px; line-height:1.55; color:#5f6672; word-break:break-word; }
  .actions { display:flex; flex-wrap:wrap; gap:10px; }
  a { display:inline-flex; align-items:center; padding:8px 14px; border-radius:8px; font-size:13px; font-weight:500; text-decoration:none; border:1px solid #d4dce6; color:#181a1f; background:#fff; }
  a.primary { background:#0b72e7; border-color:#0b72e7; color:#fff; }
</style>
</head>
<body>
  <div class="card">
    <h1>${escapeHtml(params.title)}</h1>
    <p>${escapeHtml(params.message)}</p>
    ${
      safeTarget
        ? `<div class="actions">
            <a class="primary" href="${escapeHtml(safeTarget)}" target="_blank" rel="noopener noreferrer">${directLabel}</a>
            <a href="${escapeHtml(waybackHref)}" target="_blank" rel="noopener noreferrer">Wayback Machine</a>
          </div>`
        : ''
    }
  </div>
</body>
</html>`;
}

