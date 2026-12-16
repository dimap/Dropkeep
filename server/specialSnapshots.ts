import * as cheerio from 'cheerio';
import { fetchJsonSafe, postJsonSafe } from './scraper.ts';
import { sanitizeMediaUrl } from './security.ts';
import type { ArticleBlock, BookmarkType } from './types.ts';

export interface SpecialPageExtract {
  source: 'reddit' | 'notion';
  url: string;
  title: string;
  excerpt: string;
  byline: string;
  cover: string;
  favicon?: string;
  type: BookmarkType;
  blocks: ArticleBlock[];
  readerContent: string;
  /** Safe pre-built body HTML (all text & links strictly escaped) */
  bodyHtml: string;
  /** Image URLs found inside bodyHtml / cover to inline as base64 in snapshots */
  imageUrls: string[];
}

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeExternalLink(raw: string, baseOrigin?: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  try {
    const resolved = baseOrigin ? new URL(trimmed, baseOrigin) : new URL(trimmed);
    if (resolved.protocol === 'http:' || resolved.protocol === 'https:') {
      return resolved.toString();
    }
    return '';
  } catch {
    return '';
  }
}

export function isRedditUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    return host === 'reddit.com' || host.endsWith('.reddit.com') || host === 'redd.it';
  } catch {
    return false;
  }
}

export function isNotionUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    return (
      host === 'notion.so' ||
      host.endsWith('.notion.so') ||
      host === 'notion.site' ||
      host.endsWith('.notion.site')
    );
  } catch {
    return false;
  }
}

export function isLoadingShellHtml(html: string): boolean {
  if (!html || !html.trim()) return true;
  try {
    const $ = cheerio.load(html);
    const hasNotionApp = $('#notion-app').length > 0;
    const hasShreddit = $('shreddit-app').length > 0;
    $('script, style, noscript, svg, template').remove();

    const bodyText = ($('body').text() || '').replace(/\s+/g, ' ').trim();
    if (hasNotionApp && bodyText.length < 400) return true;

    const imgCount = $('img').length;
    const loadingCueRe =
      /^(loading\.{0,3}|загрузка\.{0,3}|please wait\.{0,3}|please enable javascript|you need to enable javascript|javascript is required|reddit\s*[-–—]\s*dive into anything|notion\s*[-–—])/i;

    if (bodyText.length < 180 && imgCount < 3) {
      if (
        $('#root').length > 0 ||
        $('#app').length > 0 ||
        $('#__next').length > 0 ||
        hasShreddit ||
        loadingCueRe.test(bodyText) ||
        bodyText.length < 60
      ) {
        return true;
      }
    }

    if (bodyText.length < 320 && loadingCueRe.test(bodyText)) {
      return true;
    }

    return false;
  } catch {
    return false;
  }
}

/**
 * Extracts fallback readable text & metadata from embedded __NEXT_DATA__ or JSON-LD
 * when an SPA page ships its payload in script JSON instead of rendered DOM nodes.
 */
export function extractFallbackStructuredFromHtml(
  rawHtml: string,
  baseUrl: URL
): { title: string; excerpt: string; cover: string; blocks: ArticleBlock[]; readerContent: string } {
  const result = {
    title: '',
    excerpt: '',
    cover: '',
    blocks: [] as ArticleBlock[],
    readerContent: '',
  };
  if (!rawHtml) return result;

  try {
    const $ = cheerio.load(rawHtml);
    result.title = (
      $('meta[property="og:title"]').attr('content') ||
      $('meta[name="twitter:title"]').attr('content') ||
      $('title').first().text() ||
      ''
    )
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 240);

    result.excerpt = (
      $('meta[property="og:description"]').attr('content') ||
      $('meta[name="description"]').attr('content') ||
      ''
    )
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 500);

    const rawCover =
      $('meta[property="og:image"]').attr('content') ||
      $('meta[name="twitter:image"]').attr('content') ||
      '';
    if (rawCover) {
      try {
        result.cover = sanitizeMediaUrl(new URL(rawCover, baseUrl).toString());
      } catch {
        result.cover = '';
      }
    }

    const collectedTexts: string[] = [];
    const seen = new Set<string>();
    const pushText = (txt: string) => {
      const clean = txt.replace(/\s+/g, ' ').trim();
      if (clean.length < 35 || seen.has(clean)) return;
      seen.add(clean);
      collectedTexts.push(clean.slice(0, 2400));
    };

    // 1. JSON-LD articleBody / text / description
    $('script[type="application/ld+json"]').each((_, el) => {
      const raw = $(el).html() || '';
      if (!raw.trim()) return;
      try {
        const data = JSON.parse(raw) as unknown;
        const visit = (node: unknown, depth = 0) => {
          if (!node || depth > 8 || collectedTexts.length >= 60) return;
          if (Array.isArray(node)) {
            for (const item of node) visit(item, depth + 1);
            return;
          }
          if (typeof node === 'object') {
            const rec = node as Record<string, unknown>;
            if (typeof rec.headline === 'string' && !result.title) {
              result.title = rec.headline.slice(0, 240);
            }
            if (typeof rec.articleBody === 'string') {
              for (const para of rec.articleBody.split(/\n{2,}/)) pushText(para);
            }
            if (typeof rec.text === 'string') {
              for (const para of rec.text.split(/\n{2,}/)) pushText(para);
            }
            if (typeof rec.description === 'string' && !result.excerpt) {
              result.excerpt = rec.description.slice(0, 500);
            }
            for (const val of Object.values(rec)) {
              if (val && typeof val === 'object') visit(val, depth + 1);
            }
          }
        };
        visit(data);
      } catch {
        // ignore invalid json-ld
      }
    });

    // 2. __NEXT_DATA__ longest readable string fields
    const nextDataRaw = $('script#__NEXT_DATA__').html() || '';
    if (nextDataRaw && collectedTexts.length < 5) {
      try {
        const data = JSON.parse(nextDataRaw) as unknown;
        const skipKeyRe = /(html|css|style|token|script|svg|url|href|src|className)/i;
        const visit = (node: unknown, keyName = '', depth = 0) => {
          if (!node || depth > 12 || collectedTexts.length >= 60) return;
          if (typeof node === 'string') {
            if (skipKeyRe.test(keyName)) return;
            if (node.length >= 45 && node.length <= 4000 && !/^[{[<]/.test(node.trim()) && /\s/.test(node)) {
              pushText(node);
            }
            return;
          }
          if (Array.isArray(node)) {
            for (const item of node.slice(0, 80)) visit(item, keyName, depth + 1);
            return;
          }
          if (typeof node === 'object') {
            for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
              if (!skipKeyRe.test(k)) visit(v, k, depth + 1);
            }
          }
        };
        visit(data);
      } catch {
        // ignore invalid __NEXT_DATA__
      }
    }

    result.blocks = collectedTexts.map((text) => ({ kind: 'p' as const, text }));
    result.readerContent = collectedTexts.join('\n\n').slice(0, 18000);
  } catch {
    // ignore parse failure
  }

  return result;
}

// ============================================================================
// REDDIT EXTRACTOR
// ============================================================================

function renderPlainMarkdownToSafeHtmlAndText(rawMarkdown: string): {
  html: string;
  plain: string;
  imageUrls: string[];
} {
  const normalized = (rawMarkdown || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return { html: '', plain: '', imageUrls: [] };

  const imageUrls: string[] = [];
  const paragraphs = normalized.split(/\n{2,}/);
  const htmlParts: string[] = [];
  const plainParts: string[] = [];

  const renderInline = (line: string): string => {
    let out = '';
    const linkRe = /\[([^\]]+)\]\(((?:https?:\/\/|(?:javascript|data|vbscript):)[^\s)]+)\)/gi;
    let lastIdx = 0;
    let match: RegExpExecArray | null;
    while ((match = linkRe.exec(line)) !== null) {
      out += escapeHtml(line.slice(lastIdx, match.index));
      const label = escapeHtml(match[1]);
      const safeHref = safeExternalLink(match[2]);
      if (safeHref) {
        if (/\.(png|jpe?g|webp|gif)(\?|$)/i.test(safeHref) && safeHref.includes('redd.it')) {
          imageUrls.push(safeHref);
        }
        out += `<a href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
      } else {
        out += label;
      }
      lastIdx = match.index + match[0].length;
    }
    out += escapeHtml(line.slice(lastIdx));
    out = out
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    return out;
  };

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) continue;
    plainParts.push(trimmed);

    if (trimmed.startsWith('```') && trimmed.endsWith('```')) {
      const code = trimmed.replace(/^```[^\n]*\n?/, '').replace(/\n?```$/, '');
      htmlParts.push(`<pre><code>${escapeHtml(code)}</code></pre>`);
      continue;
    }

    const lines = trimmed.split('\n');
    if (lines.every((l) => l.trim().startsWith('>'))) {
      const q = lines.map((l) => renderInline(l.replace(/^\s*>\s?/, ''))).join('<br />');
      htmlParts.push(`<blockquote>${q}</blockquote>`);
      continue;
    }
    if (lines.every((l) => /^\s*[-*]\s+/.test(l))) {
      const lis = lines
        .map((l) => `<li>${renderInline(l.replace(/^\s*[-*]\s+/, ''))}</li>`)
        .join('');
      htmlParts.push(`<ul>${lis}</ul>`);
      continue;
    }
    if (/^#{1,3}\s+/.test(trimmed)) {
      const level = trimmed.startsWith('###') ? 3 : trimmed.startsWith('##') ? 2 : 2;
      const heading = trimmed.replace(/^#{1,3}\s+/, '');
      htmlParts.push(`<h${level}>${renderInline(heading)}</h${level}>`);
      continue;
    }

    htmlParts.push(`<p>${lines.map(renderInline).join('<br />')}</p>`);
  }

  return {
    html: htmlParts.join('\n'),
    plain: plainParts.join('\n\n'),
    imageUrls,
  };
}

interface RedditCommentNode {
  author: string;
  score: number;
  body: string;
  depth: number;
}

function collectRedditComments(
  children: unknown,
  depth = 0,
  out: RedditCommentNode[] = [],
  maxTotal = 36
): RedditCommentNode[] {
  if (!Array.isArray(children) || depth > 3 || out.length >= maxTotal) return out;
  for (const child of children) {
    if (out.length >= maxTotal) break;
    if (!child || typeof child !== 'object') continue;
    const c = child as { kind?: string; data?: Record<string, unknown> };
    if (c.kind !== 't1' || !c.data) continue;
    const body = typeof c.data.body === 'string' ? c.data.body.trim() : '';
    const author = typeof c.data.author === 'string' ? c.data.author : 'deleted';
    const score = typeof c.data.score === 'number' ? c.data.score : 0;
    if (body && body !== '[deleted]' && body !== '[removed]') {
      out.push({ author, score, body: body.slice(0, 2200), depth });
    }
    const replies = c.data.replies as { data?: { children?: unknown[] } } | undefined;
    if (replies && typeof replies === 'object' && replies.data?.children) {
      collectRedditComments(replies.data.children, depth + 1, out, maxTotal);
    }
  }
  return out;
}

function buildRedditJsonCandidates(rawUrl: string): string[] {
  const candidates: string[] = [];
  try {
    const parsed = new URL(rawUrl);
    if (parsed.hostname.toLowerCase() === 'redd.it') {
      const id = parsed.pathname.replace(/^\/+|\/+$/g, '').split('/')[0];
      if (id) {
        candidates.push(`https://www.reddit.com/comments/${id}.json?raw_json=1`);
        candidates.push(`https://old.reddit.com/comments/${id}.json?raw_json=1`);
      }
      return candidates;
    }

    const buildForHost = (host: string) => {
      const u = new URL(parsed.toString());
      u.hostname = host;
      let path = u.pathname.replace(/\/+$/, '');
      if (!path.endsWith('.json')) {
        path = `${path || ''}/.json`;
      }
      u.pathname = path;
      u.searchParams.set('raw_json', '1');
      return u.toString();
    };

    candidates.push(buildForHost('www.reddit.com'));
    candidates.push(buildForHost('old.reddit.com'));
  } catch {
    // ignore invalid url
  }
  return candidates;
}

export function parseRedditJsonPayload(jsonData: unknown, originalUrl: string): SpecialPageExtract | null {
  // Case 1: Post thread -> [postListing, commentsListing]
  if (Array.isArray(jsonData) && jsonData.length >= 1) {
    const postListing = jsonData[0] as { data?: { children?: Array<{ data?: Record<string, unknown> }> } };
    const post = postListing?.data?.children?.[0]?.data;
    if (!post || typeof post.title !== 'string') return null;

    const title = post.title.replace(/\s+/g, ' ').trim().slice(0, 240);
    const subreddit =
      typeof post.subreddit_name_prefixed === 'string'
        ? post.subreddit_name_prefixed
        : typeof post.subreddit === 'string'
          ? `r/${post.subreddit}`
          : '';
    const author = typeof post.author === 'string' ? `u/${post.author}` : '';
    const score = typeof post.score === 'number' ? post.score : null;
    const numComments = typeof post.num_comments === 'number' ? post.num_comments : null;
    const selftext = typeof post.selftext === 'string' ? post.selftext.trim() : '';

    const imageUrls: string[] = [];
    const seenImgs = new Set<string>();
    const addImage = (raw: unknown) => {
      if (typeof raw !== 'string') return;
      const safe = sanitizeMediaUrl(raw.replace(/&amp;/g, '&'));
      if (!safe || seenImgs.has(safe)) return;
      seenImgs.add(safe);
      imageUrls.push(safe);
    };

    // Gallery images
    const galleryItems = (post.gallery_data as { items?: Array<{ media_id?: string }> } | undefined)?.items;
    const mediaMeta = post.media_metadata as
      | Record<string, { s?: { u?: string; gif?: string } }>
      | undefined;
    if (post.is_gallery && Array.isArray(galleryItems) && mediaMeta) {
      for (const item of galleryItems.slice(0, 12)) {
        const meta = item.media_id ? mediaMeta[item.media_id] : undefined;
        addImage(meta?.s?.u || meta?.s?.gif);
      }
    }

    // Direct image / preview image
    const destUrl = typeof post.url_overridden_by_dest === 'string' ? post.url_overridden_by_dest : '';
    if (/\.(png|jpe?g|webp|gif)(\?|$)/i.test(destUrl)) {
      addImage(destUrl);
    }
    const previewImgs = (
      post.preview as { images?: Array<{ source?: { url?: string } }> } | undefined
    )?.images;
    if (imageUrls.length === 0 && Array.isArray(previewImgs)) {
      addImage(previewImgs[0]?.source?.url);
    }
    if (
      imageUrls.length === 0 &&
      typeof post.thumbnail === 'string' &&
      post.thumbnail.startsWith('http')
    ) {
      addImage(post.thumbnail);
    }

    const cover = imageUrls[0] || '';
    const renderedBody = renderPlainMarkdownToSafeHtmlAndText(selftext);
    for (const u of renderedBody.imageUrls) addImage(u);

    const htmlParts: string[] = [];
    const blocks: ArticleBlock[] = [];
    const metaBadges: string[] = [];
    if (subreddit) metaBadges.push(subreddit);
    if (author) metaBadges.push(author);
    if (score !== null) metaBadges.push(`▲ ${score}`);
    if (numComments !== null) metaBadges.push(`💬 ${numComments}`);

    if (destUrl && !destUrl.includes('reddit.com/r/')) {
      const safeDest = safeExternalLink(destUrl);
      if (safeDest) {
        htmlParts.push(
          `<div class="dk-ext-link">🔗 <a href="${escapeHtml(safeDest)}" target="_blank" rel="noopener noreferrer">${escapeHtml(safeDest)}</a></div>`
        );
        blocks.push({ kind: 'p', text: safeDest });
      }
    }

    for (const imgUrl of imageUrls) {
      htmlParts.push(`<figure class="dk-media"><img src="${escapeHtml(imgUrl)}" alt="" /></figure>`);
    }

    if (renderedBody.html) {
      htmlParts.push(`<div class="dk-post-body">${renderedBody.html}</div>`);
      for (const line of renderedBody.plain.split(/\n{2,}/)) {
        blocks.push({ kind: 'p', text: line.slice(0, 2400) });
      }
    }

    const commentsRoot = (
      jsonData[1] as { data?: { children?: unknown[] } } | undefined
    )?.data?.children;
    const comments = collectRedditComments(commentsRoot);
    const readerSections: string[] = [];
    if (renderedBody.plain) readerSections.push(renderedBody.plain);

    if (comments.length > 0) {
      htmlParts.push(`<section class="dk-comments"><h2>Comments (${comments.length})</h2>`);
      for (const c of comments) {
        const renderedComment = renderPlainMarkdownToSafeHtmlAndText(c.body);
        const indentPx = c.depth * 18;
        htmlParts.push(
          `<div class="dk-comment" style="margin-left:${indentPx}px">` +
            `<div class="dk-comment-meta"><strong>u/${escapeHtml(c.author)}</strong> · ▲ ${c.score}</div>` +
            `<div class="dk-comment-body">${renderedComment.html}</div>` +
            `</div>`
        );
        blocks.push({ kind: 'quote', text: `u/${c.author}: ${c.body.slice(0, 800)}` });
        readerSections.push(`u/${c.author}: ${c.body}`);
      }
      htmlParts.push(`</section>`);
    }

    const excerpt = (selftext || comments[0]?.body || metaBadges.join(' · '))
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 460);

    return {
      source: 'reddit',
      url: originalUrl,
      title,
      excerpt,
      byline: metaBadges.join(' · '),
      cover,
      favicon: 'https://www.reddit.com/favicon.ico',
      type: renderedBody.plain.length >= 250 || comments.length >= 3 ? 'article' : 'link',
      blocks,
      readerContent: readerSections.join('\n\n').slice(0, 30_000),
      bodyHtml: htmlParts.join('\n'),
      imageUrls,
    };
  }

  // Case 2: Subreddit / user feed listing
  if (jsonData && typeof jsonData === 'object' && !Array.isArray(jsonData)) {
    const children = (
      jsonData as { data?: { children?: Array<{ kind?: string; data?: Record<string, unknown> }> } }
    )?.data?.children;
    if (!Array.isArray(children) || children.length === 0) return null;

    const posts = children
      .filter((c) => c?.kind === 't3' && c.data && typeof c.data.title === 'string')
      .slice(0, 25);
    if (posts.length === 0) return null;

    const firstSub = posts[0]?.data?.subreddit_name_prefixed;
    const feedTitle = typeof firstSub === 'string' ? `Reddit — ${firstSub}` : 'Reddit';
    const htmlParts: string[] = ['<div class="dk-feed">'];
    const blocks: ArticleBlock[] = [];
    const readerLines: string[] = [];

    for (const item of posts) {
      const p = item.data!;
      const pTitle = String(p.title || '').replace(/\s+/g, ' ').trim();
      const permalink =
        typeof p.permalink === 'string' ? `https://www.reddit.com${p.permalink}` : originalUrl;
      const safeLink = safeExternalLink(permalink) || originalUrl;
      const sub = typeof p.subreddit_name_prefixed === 'string' ? p.subreddit_name_prefixed : '';
      const score = typeof p.score === 'number' ? p.score : 0;
      const snippet =
        typeof p.selftext === 'string' && p.selftext.trim()
          ? p.selftext.replace(/\s+/g, ' ').trim().slice(0, 260)
          : '';

      htmlParts.push(
        `<article class="dk-feed-item">` +
          `<h3><a href="${escapeHtml(safeLink)}" target="_blank" rel="noopener noreferrer">${escapeHtml(pTitle)}</a></h3>` +
          `<div class="dk-meta">${escapeHtml([sub, `▲ ${score}`].filter(Boolean).join(' · '))}</div>` +
          (snippet ? `<p>${escapeHtml(snippet)}</p>` : '') +
          `</article>`
      );
      blocks.push({ kind: 'h2', text: pTitle });
      if (snippet) blocks.push({ kind: 'p', text: snippet });
      readerLines.push(`${pTitle}${snippet ? `\n${snippet}` : ''}`);
    }
    htmlParts.push('</div>');

    return {
      source: 'reddit',
      url: originalUrl,
      title: feedTitle,
      excerpt: posts
        .slice(0, 3)
        .map((p) => String(p.data?.title || ''))
        .join(' · ')
        .slice(0, 420),
      byline: `${posts.length} posts`,
      cover: '',
      favicon: 'https://www.reddit.com/favicon.ico',
      type: 'link',
      blocks,
      readerContent: readerLines.join('\n\n').slice(0, 20_000),
      bodyHtml: htmlParts.join('\n'),
      imageUrls: [],
    };
  }

  return null;
}

export async function fetchRedditStructuredData(rawUrl: string): Promise<SpecialPageExtract | null> {
  const candidates = buildRedditJsonCandidates(rawUrl);
  for (const jsonUrl of candidates) {
    const res = await fetchJsonSafe<unknown>(jsonUrl, {
      timeoutMs: 11_000,
      headers: {
        Accept: 'application/json',
      },
    });
    if (res && res.status >= 200 && res.status < 300 && res.data) {
      const parsed = parseRedditJsonPayload(res.data, rawUrl);
      if (parsed) return parsed;
    }
  }
  return null;
}

// ============================================================================
// NOTION EXTRACTOR
// ============================================================================

function formatUuid32(hex32: string): string {
  const clean = hex32.toLowerCase().replace(/[^a-f0-9]/g, '');
  if (clean.length !== 32) return '';
  return `${clean.slice(0, 8)}-${clean.slice(8, 12)}-${clean.slice(12, 16)}-${clean.slice(16, 20)}-${clean.slice(20, 32)}`;
}

export function extractNotionPageIdFromUrl(rawUrl: string, htmlHint?: string): string | null {
  try {
    const u = new URL(rawUrl);
    // Peek item ?p=<32hex> takes priority
    const pParam = u.searchParams.get('p') || '';
    const pClean = pParam.replace(/-/g, '');
    if (/^[a-f0-9]{32}$/i.test(pClean)) {
      return formatUuid32(pClean);
    }

    const pathClean = u.pathname.replace(/-/g, '');
    const m = pathClean.match(/([a-f0-9]{32})(?:\/|$)/i) || u.pathname.match(/([a-f0-9]{32})/i);
    if (m?.[1]) {
      return formatUuid32(m[1]);
    }
  } catch {
    // ignore url error
  }

  if (htmlHint) {
    const uuidMatch =
      htmlHint.match(/property=["']og:url["'][^>]*content=["'][^"']*([a-f0-9]{32})/i) ||
      htmlHint.match(/"pageId"\s*:\s*"([a-f0-9-]{32,36})"/i);
    if (uuidMatch?.[1]) {
      const hex = uuidMatch[1].replace(/-/g, '');
      if (/^[a-f0-9]{32}$/i.test(hex)) return formatUuid32(hex);
    }
  }

  return null;
}

interface NotionRichTextSegment {
  0: string;
  1?: Array<Array<string>>;
}

function renderNotionRichText(raw: unknown, pageOrigin: string): { html: string; plain: string } {
  if (!Array.isArray(raw)) return { html: '', plain: '' };
  let html = '';
  let plain = '';

  for (const seg of raw as NotionRichTextSegment[]) {
    if (!Array.isArray(seg) || typeof seg[0] !== 'string') continue;
    const txt = seg[0];
    plain += txt;
    let piece = escapeHtml(txt).replace(/\n/g, '<br />');
    const decorations = Array.isArray(seg[1]) ? seg[1] : [];
    for (const dec of decorations) {
      if (!Array.isArray(dec) || typeof dec[0] !== 'string') continue;
      const code = dec[0];
      if (code === 'b') piece = `<strong>${piece}</strong>`;
      else if (code === 'i') piece = `<em>${piece}</em>`;
      else if (code === 's') piece = `<s>${piece}</s>`;
      else if (code === 'c') piece = `<code>${piece}</code>`;
      else if (code === 'a' && typeof dec[1] === 'string') {
        const safeHref = safeExternalLink(dec[1], pageOrigin);
        if (safeHref) {
          piece = `<a href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer">${piece}</a>`;
        }
      }
    }
    html += piece;
  }

  return { html, plain };
}

function resolveNotionImageUrl(rawSrc: string, blockId: string, pageOrigin: string): string {
  const trimmed = (rawSrc || '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/images/')) {
    return sanitizeMediaUrl(`${pageOrigin}${trimmed}`);
  }
  if (trimmed.includes('images.unsplash.com') || trimmed.startsWith('https://www.notion.so/image/')) {
    return sanitizeMediaUrl(trimmed);
  }
  // Signed / attachment / S3 Notion files must go through Notion's public image proxy endpoint
  return sanitizeMediaUrl(
    `https://www.notion.so/image/${encodeURIComponent(trimmed)}?table=block&id=${encodeURIComponent(blockId)}&cache=v2`
  );
}

interface NotionBlockValue {
  id?: string;
  type?: string;
  properties?: Record<string, unknown>;
  format?: Record<string, unknown>;
  content?: string[];
}

function unwrapNotionValue(entry: unknown): NotionBlockValue | null {
  if (!entry || typeof entry !== 'object') return null;
  const obj = entry as { value?: unknown };
  const inner = obj.value && typeof obj.value === 'object' ? obj.value : entry;
  if (!inner || typeof inner !== 'object') return null;
  const innerObj = inner as { value?: unknown; type?: unknown };
  if (innerObj.value && typeof innerObj.value === 'object' && !innerObj.type) {
    return innerObj.value as NotionBlockValue;
  }
  return inner as NotionBlockValue;
}

export function parseNotionRecordMap(
  recordMap: { block?: Record<string, unknown> },
  pageId: string,
  originalUrl: string
): SpecialPageExtract | null {
  const blockMap = recordMap?.block;
  if (!blockMap || typeof blockMap !== 'object') return null;

  let pageOrigin = 'https://www.notion.so';
  try {
    pageOrigin = new URL(originalUrl).origin;
  } catch {
    // ignore
  }

  let rootBlock = unwrapNotionValue(blockMap[pageId]);
  if (!rootBlock) {
    for (const entry of Object.values(blockMap)) {
      const candidate = unwrapNotionValue(entry);
      if (candidate?.type === 'page') {
        rootBlock = candidate;
        break;
      }
    }
  }
  if (!rootBlock) return null;

  const titleRt = renderNotionRichText(rootBlock.properties?.title, pageOrigin);
  const title = titleRt.plain.replace(/\s+/g, ' ').trim().slice(0, 240) || 'Notion';
  const rawIcon = typeof rootBlock.format?.page_icon === 'string' ? rootBlock.format.page_icon : '';
  const iconPrefix = rawIcon && !rawIcon.startsWith('http') && !rawIcon.startsWith('/') ? `${rawIcon} ` : '';
  const rawCover = typeof rootBlock.format?.page_cover === 'string' ? rootBlock.format.page_cover : '';
  const coverUrl = rawCover ? resolveNotionImageUrl(rawCover, rootBlock.id || pageId, pageOrigin) : '';

  const imageUrls: string[] = [];
  const seenImages = new Set<string>();
  const addImage = (u: string) => {
    if (!u || seenImages.has(u)) return;
    seenImages.add(u);
    imageUrls.push(u);
  };
  if (coverUrl) addImage(coverUrl);

  const htmlParts: string[] = [];
  const blocks: ArticleBlock[] = [];
  const readerParts: string[] = [];
  const visited = new Set<string>();
  let renderedCount = 0;

  const renderBlock = (blockId: string, depth: number): string => {
    if (depth > 10 || renderedCount >= 450 || visited.has(blockId)) return '';
    visited.add(blockId);
    const b = unwrapNotionValue(blockMap[blockId]);
    if (!b || !b.type) return '';
    renderedCount += 1;

    const props = b.properties || {};
    const fmt = b.format || {};
    const rt = renderNotionRichText(props.title, pageOrigin);
    const childrenHtml = Array.isArray(b.content)
      ? b.content.map((cid) => renderBlock(cid, depth + 1)).filter(Boolean).join('\n')
      : '';

    switch (b.type) {
      case 'header': {
        if (rt.plain.trim()) {
          blocks.push({ kind: 'h1', text: rt.plain.trim() });
          readerParts.push(rt.plain.trim());
        }
        return `<h1>${rt.html}</h1>${childrenHtml}`;
      }
      case 'sub_header': {
        if (rt.plain.trim()) {
          blocks.push({ kind: 'h2', text: rt.plain.trim() });
          readerParts.push(rt.plain.trim());
        }
        return `<h2>${rt.html}</h2>${childrenHtml}`;
      }
      case 'sub_sub_header': {
        if (rt.plain.trim()) {
          blocks.push({ kind: 'h3', text: rt.plain.trim() });
          readerParts.push(rt.plain.trim());
        }
        return `<h3>${rt.html}</h3>${childrenHtml}`;
      }
      case 'text': {
        if (rt.plain.trim()) {
          blocks.push({ kind: 'p', text: rt.plain.trim() });
          readerParts.push(rt.plain.trim());
        }
        const nested = childrenHtml ? `<div class="dk-indent">${childrenHtml}</div>` : '';
        return rt.html ? `<p>${rt.html}</p>${nested}` : nested;
      }
      case 'bulleted_list': {
        if (rt.plain.trim()) {
          blocks.push({ kind: 'li', text: rt.plain.trim() });
          readerParts.push(`• ${rt.plain.trim()}`);
        }
        return `<ul class="dk-ul"><li>${rt.html}${childrenHtml ? `<div class="dk-indent">${childrenHtml}</div>` : ''}</li></ul>`;
      }
      case 'numbered_list': {
        if (rt.plain.trim()) {
          blocks.push({ kind: 'li', text: rt.plain.trim() });
          readerParts.push(`- ${rt.plain.trim()}`);
        }
        return `<ol class="dk-ol"><li>${rt.html}${childrenHtml ? `<div class="dk-indent">${childrenHtml}</div>` : ''}</li></ol>`;
      }
      case 'to_do': {
        const checked = Array.isArray(props.checked) && (props.checked as unknown[][])?.[0]?.[0] === 'Yes';
        if (rt.plain.trim()) {
          blocks.push({ kind: 'li', text: `[${checked ? 'x' : ' '}] ${rt.plain.trim()}` });
          readerParts.push(`[${checked ? 'x' : ' '}] ${rt.plain.trim()}`);
        }
        return `<div class="dk-todo"><span class="dk-todo-box${checked ? ' checked' : ''}">${checked ? '✓' : ''}</span><span class="${checked ? 'dk-done' : ''}">${rt.html}</span></div>${childrenHtml ? `<div class="dk-indent">${childrenHtml}</div>` : ''}`;
      }
      case 'quote': {
        if (rt.plain.trim()) {
          blocks.push({ kind: 'quote', text: rt.plain.trim() });
          readerParts.push(rt.plain.trim());
        }
        return `<blockquote>${rt.html}${childrenHtml}</blockquote>`;
      }
      case 'callout': {
        const icon = typeof fmt.page_icon === 'string' && !fmt.page_icon.startsWith('http') ? fmt.page_icon : '💡';
        if (rt.plain.trim()) {
          blocks.push({ kind: 'quote', text: rt.plain.trim() });
          readerParts.push(rt.plain.trim());
        }
        return `<div class="dk-callout"><span class="dk-callout-icon">${escapeHtml(icon)}</span><div class="dk-callout-body">${rt.html}${childrenHtml}</div></div>`;
      }
      case 'code': {
        const lang = renderNotionRichText(props.language, pageOrigin).plain.trim();
        if (rt.plain.trim()) {
          blocks.push({ kind: 'code', text: rt.plain });
          readerParts.push(rt.plain);
        }
        return `<pre>${lang ? `<div class="dk-code-lang">${escapeHtml(lang)}</div>` : ''}<code>${escapeHtml(rt.plain)}</code></pre>`;
      }
      case 'divider':
        return '<hr />';
      case 'toggle': {
        if (rt.plain.trim()) {
          blocks.push({ kind: 'h3', text: rt.plain.trim() });
          readerParts.push(rt.plain.trim());
        }
        return `<details open class="dk-toggle"><summary>${rt.html}</summary><div class="dk-indent">${childrenHtml}</div></details>`;
      }
      case 'image': {
        const srcArr = props.source as unknown[][] | undefined;
        const rawSrc =
          (Array.isArray(srcArr) && typeof srcArr[0]?.[0] === 'string' ? srcArr[0][0] : '') ||
          (typeof fmt.display_source === 'string' ? fmt.display_source : '');
        const resolvedImg = rawSrc ? resolveNotionImageUrl(rawSrc, b.id || blockId, pageOrigin) : '';
        const cap = renderNotionRichText(props.caption, pageOrigin);
        if (resolvedImg) {
          addImage(resolvedImg);
          return `<figure class="dk-media"><img src="${escapeHtml(resolvedImg)}" alt="${escapeHtml(cap.plain)}" />${cap.html ? `<figcaption>${cap.html}</figcaption>` : ''}</figure>`;
        }
        return '';
      }
      case 'bookmark':
      case 'embed':
      case 'video': {
        const linkRaw = Array.isArray(props.link) ? String((props.link as unknown[][])?.[0]?.[0] || '') : '';
        const safeLink = safeExternalLink(linkRaw, pageOrigin);
        const linkTitle = renderNotionRichText(props.title, pageOrigin).plain.trim() || safeLink;
        const linkDesc = renderNotionRichText(props.description, pageOrigin).plain.trim();
        if (!safeLink) return '';
        readerParts.push(`${linkTitle} (${safeLink})`);
        return `<a class="dk-bookmark-card" href="${escapeHtml(safeLink)}" target="_blank" rel="noopener noreferrer"><strong>${escapeHtml(linkTitle)}</strong>${linkDesc ? `<span>${escapeHtml(linkDesc)}</span>` : ''}<small>${escapeHtml(safeLink)}</small></a>`;
      }
      case 'page': {
        if (!rt.plain.trim()) return childrenHtml;
        const subUuid = (b.id || blockId).replace(/-/g, '');
        const subUrl = safeExternalLink(`${pageOrigin}/${subUuid}`);
        readerParts.push(rt.plain.trim());
        return `<div class="dk-subpage">📄 ${subUrl ? `<a href="${escapeHtml(subUrl)}" target="_blank" rel="noopener noreferrer">${rt.html}</a>` : rt.html}</div>`;
      }
      case 'column_list':
      case 'column':
        return childrenHtml ? `<div class="dk-col">${childrenHtml}</div>` : '';
      case 'table':
        return childrenHtml ? `<table class="dk-table"><tbody>${childrenHtml}</tbody></table>` : '';
      case 'table_row': {
        const cells = Object.entries(props)
          .sort(([a], [bKey]) => a.localeCompare(bKey))
          .map(([, v]) => `<td>${renderNotionRichText(v, pageOrigin).html}</td>`)
          .join('');
        return cells ? `<tr>${cells}</tr>` : '';
      }
      default:
        return `${rt.html ? `<p>${rt.html}</p>` : ''}${childrenHtml}`;
    }
  };

  if (Array.isArray(rootBlock.content)) {
    for (const cid of rootBlock.content) {
      const rendered = renderBlock(cid, 0);
      if (rendered) htmlParts.push(rendered);
    }
  }

  // Require at least some real blocks or a real page title (not generic "Notion")
  if (blocks.length === 0 && htmlParts.length === 0) return null;

  const readerContent = readerParts.join('\n\n').slice(0, 40_000);
  const firstParagraph = blocks.find((b) => b.kind === 'p' || b.kind === 'quote' || b.kind === 'li')?.text || '';
  const excerpt = firstParagraph.replace(/\s+/g, ' ').trim().slice(0, 440);

  return {
    source: 'notion',
    url: originalUrl,
    title: `${iconPrefix}${title}`.trim(),
    excerpt,
    byline: 'Notion',
    cover: coverUrl,
    favicon: `${pageOrigin}/images/favicon.ico`,
    type: readerContent.length >= 220 ? 'article' : 'link',
    blocks,
    readerContent,
    bodyHtml: htmlParts.join('\n'),
    imageUrls,
  };
}

export async function fetchNotionStructuredData(
  rawUrl: string,
  htmlHint?: string
): Promise<SpecialPageExtract | null> {
  let pageOrigin = 'https://www.notion.so';
  try {
    pageOrigin = new URL(rawUrl).origin;
  } catch {
    return null;
  }

  let pageId = extractNotionPageIdFromUrl(rawUrl, htmlHint);
  if (!pageId) {
    // Public custom domain or workspace root without UUID in path: resolve via getPublicPageData
    const pubData = await postJsonSafe<{ pageId?: string }>(
      `${pageOrigin}/api/v3/getPublicPageData`,
      {
        type: 'block-space',
        name: 'page',
        requestedOnPublicDomain: true,
        resolveOnly: false,
        saveParent: false,
        showMoveTo: false,
        isPublicOnly: true,
      },
      { timeoutMs: 10_000 }
    );
    if (pubData?.data?.pageId) {
      const hex = pubData.data.pageId.replace(/-/g, '');
      if (/^[a-f0-9]{32}$/i.test(hex)) {
        pageId = formatUuid32(hex);
      }
    }
  }
  if (!pageId) return null;

  const endpoints = Array.from(
    new Set([
      `${pageOrigin}/api/v3/loadCachedPageChunk`,
      'https://www.notion.so/api/v3/loadCachedPageChunk',
    ])
  );

  for (const endpoint of endpoints) {
    const mergedBlocks: Record<string, unknown> = {};
    let cursor: { stack: unknown[] } = { stack: [] };
    let fetchedAny = false;

    for (let chunkNumber = 0; chunkNumber < 3; chunkNumber++) {
      const res = await postJsonSafe<{
        recordMap?: { block?: Record<string, unknown> };
        cursor?: { stack?: unknown[] };
      }>(
        endpoint,
        {
          pageId,
          limit: 100,
          cursor,
          chunkNumber,
          verticalColumns: false,
        },
        { timeoutMs: 12_000 }
      );

      const blocks = res?.data?.recordMap?.block;
      if (!blocks || Object.keys(blocks).length === 0) break;
      Object.assign(mergedBlocks, blocks);
      fetchedAny = true;

      const nextStack = res?.data?.cursor?.stack;
      if (!Array.isArray(nextStack) || nextStack.length === 0) break;
      cursor = { stack: nextStack };
    }

    if (fetchedAny) {
      const parsed = parseNotionRecordMap({ block: mergedBlocks }, pageId, rawUrl);
      if (parsed) return parsed;
    }
  }

  return null;
}
