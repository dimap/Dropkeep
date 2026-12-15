import crypto from 'node:crypto';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { SocksProxyAgent } from 'socks-proxy-agent';
import { getAiStatus, summarizeYouTubeExcerptWithAi } from './ai.ts';
import {
  createBookmark,
  deleteSetting,
  getBookmarkById,
  getSetting,
  getSmartStats,
  listBookmarks,
  listCollections,
  listTags,
  setSetting,
  updateBookmark,
} from './db.ts';
import { captureCoverScreenshot, isBrowserConfigured } from './screenshot.ts';
import { getInternalScraperProxyConfig, scrapeUrlMetadata } from './scraper.ts';
import type { BookmarkRecord, BookmarkType, CollectionRecord } from './types.ts';
import { isYouTubeUrl } from './youtube.ts';

try {
  dns.setDefaultResultOrder('ipv4first');
} catch {
  // ignore where unavailable
}

const SETTING_TOKEN_KEY = 'telegram_bot_token';
const SETTING_ENABLED_KEY = 'telegram_bot_enabled';
const SETTING_ALLOWED_USERS_KEY = 'telegram_allowed_users';

const BOT_TOKEN_RE = /^\d{5,15}:[A-Za-z0-9_-]{20,}$/;
const URL_IN_TEXT_RE = /https?:\/\/[^\s<>"'()]+/gi;
const HASHTAG_RE = /(?:^|\s)#([\p{L}\p{N}_-]{1,40})/gu;

const PAGE_SIZE = 5;
const TELEGRAM_TEXT_LIMIT = 3900;
const LONG_POLL_TIMEOUT_SEC = 25;
const PAIRING_TTL_MS = 10 * 60 * 1000;

export interface TelegramBotStatus {
  configured: boolean;
  enabled: boolean;
  running: boolean;
  source: 'env' | 'db' | 'none';
  maskedToken: string;
  botUsername: string;
  botName: string;
  allowedUsers: string[];
  envAllowedUsers: string[];
  pairingCode: string;
  pairingExpiresAt: string | null;
  lastError: string;
  lastPollAt: string | null;
}

interface TelegramUser {
  id: number;
  is_bot?: boolean;
  first_name?: string;
  username?: string;
}

interface TelegramChat {
  id: number;
  type: string;
}

interface TelegramMessageEntity {
  type: string;
  offset: number;
  length: number;
  url?: string;
}

interface TelegramMessage {
  message_id: number;
  from?: TelegramUser;
  chat: TelegramChat;
  text?: string;
  caption?: string;
  entities?: TelegramMessageEntity[];
  caption_entities?: TelegramMessageEntity[];
}

interface TelegramCallbackQuery {
  id: string;
  from: TelegramUser;
  message?: TelegramMessage;
  data?: string;
}

interface TelegramInlineQuery {
  id: string;
  from: TelegramUser;
  query: string;
  offset?: string;
}

interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  callback_query?: TelegramCallbackQuery;
  inline_query?: TelegramInlineQuery;
}

interface InlineButton {
  text: string;
  callback_data?: string;
  url?: string;
}

interface ListContext {
  kind: 'recent' | 'fav' | 'search' | 'col' | 'tag';
  query?: string;
  collectionId?: string;
  tag?: string;
  page: number;
}

let pollActive = false;
let pollAbortController: AbortController | null = null;
let pollLoopPromise: Promise<void> | null = null;
let updateOffset = 0;

let botIdentity: { username: string; name: string } = { username: '', name: '' };
let lastError = '';
let lastPollAt: string | null = null;

const MAX_PAIRING_ATTEMPTS = 5;
let activePairing: { codeHash: string; rawCode: string; expiresAtMs: number; attempts: number } | null = null;

// Bounded per-chat / callback helper state
const awaitingSearchByChat = new Map<number, number>();
const lastListContextByChat = new Map<number, ListContext>();
const searchQueryCache = new Map<string, string>();
const tagNameCache = new Map<string, string>();
const pendingDuplicateUrlCache = new Map<string, { url: string; tags: string[]; note: string }>();

function setBoundedMap<K, V>(map: Map<K, V>, key: K, val: V, max = 300): void {
  if (map.has(key)) map.delete(key);
  map.set(key, val);
  while (map.size > max) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function shortTokenForString(prefix: string, value: string, cache: Map<string, string>): string {
  const hash = crypto.createHash('sha1').update(value).digest('base64url').slice(0, 10);
  const key = `${prefix}:${hash}`;
  setBoundedMap(cache, key, value);
  return hash;
}

function scrubBotToken(raw: string): string {
  return raw.replace(/\d{5,15}:[A-Za-z0-9_-]{15,}/g, '[BOT_TOKEN]');
}

export function maskBotToken(token: string): string {
  const clean = token.trim();
  if (!clean) return '';
  const colonIdx = clean.indexOf(':');
  if (colonIdx === -1) return `${clean.slice(0, 4)}***`;
  const idPart = clean.slice(0, colonIdx);
  const secretPart = clean.slice(colonIdx + 1);
  return `${idPart}:${secretPart.slice(0, 4)}...${secretPart.slice(-4)}`;
}

function parseUserIdList(raw: string): string[] {
  if (!raw.trim()) return [];
  const seen = new Set<string>();
  for (const part of raw.split(/[\s,;]+/)) {
    const clean = part.trim();
    if (/^-?\d{4,20}$/.test(clean)) {
      seen.add(clean);
    }
  }
  return Array.from(seen);
}

function getEnvToken(): string {
  return (process.env.TELEGRAM_BOT_TOKEN || '').trim();
}

function getEnvAllowedUsers(): string[] {
  return parseUserIdList(process.env.TELEGRAM_ALLOWED_USERS || '');
}

function getDbAllowedUsers(): string[] {
  const raw = getSetting(SETTING_ALLOWED_USERS_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parseUserIdList(parsed.map(String).join(','));
  } catch {
    return [];
  }
}

function getEffectiveTokenConfig(): { token: string; source: 'env' | 'db' | 'none' } {
  const envToken = getEnvToken();
  if (envToken) {
    return { token: envToken, source: 'env' };
  }
  const dbToken = (getSetting(SETTING_TOKEN_KEY) || '').trim();
  if (dbToken) {
    return { token: dbToken, source: 'db' };
  }
  return { token: '', source: 'none' };
}

function isBotEnabledInConfig(source: 'env' | 'db' | 'none'): boolean {
  if (source === 'env') return true;
  if (source === 'none') return false;
  const raw = getSetting(SETTING_ENABLED_KEY);
  return raw !== '0';
}

function getAllowedUserIdSet(): Set<string> {
  return new Set([...getEnvAllowedUsers(), ...getDbAllowedUsers()]);
}

function isAuthorizedUser(userId?: number, chatId?: number): boolean {
  const allowed = getAllowedUserIdSet();
  if (allowed.size === 0) return false;
  if (userId !== undefined && allowed.has(String(userId))) return true;
  if (chatId !== undefined && allowed.has(String(chatId))) return true;
  return false;
}

export function getTelegramBotStatus(): TelegramBotStatus {
  const { token, source } = getEffectiveTokenConfig();
  const configured = Boolean(token);
  const enabled = isBotEnabledInConfig(source);
  const now = Date.now();
  const pairingValid = Boolean(activePairing && activePairing.expiresAtMs > now);

  if (!pairingValid) {
    activePairing = null;
  }

  return {
    configured,
    enabled,
    running: pollActive,
    source,
    maskedToken: configured ? maskBotToken(token) : '',
    botUsername: botIdentity.username,
    botName: botIdentity.name,
    allowedUsers: getDbAllowedUsers(),
    envAllowedUsers: getEnvAllowedUsers(),
    pairingCode: pairingValid && activePairing ? activePairing.rawCode : '',
    pairingExpiresAt:
      pairingValid && activePairing ? new Date(activePairing.expiresAtMs).toISOString() : null,
    lastError,
    lastPollAt,
  };
}

export function generateTelegramPairingCode(): { code: string; expiresAt: string } {
  const { token } = getEffectiveTokenConfig();
  if (!token) {
    throw new Error('Сначала сохраните токен Telegram-бота');
  }
  const rawCode = String(crypto.randomInt(100000, 1000000));
  const codeHash = crypto.createHash('sha256').update(rawCode).digest('hex');
  const expiresAtMs = Date.now() + PAIRING_TTL_MS;
  activePairing = { codeHash, rawCode, expiresAtMs, attempts: 0 };
  return {
    code: rawCode,
    expiresAt: new Date(expiresAtMs).toISOString(),
  };
}

function tryConsumePairingCode(candidate: string, userId?: number, chatId?: number): boolean {
  if (!activePairing || activePairing.expiresAtMs <= Date.now()) {
    activePairing = null;
    return false;
  }
  const clean = candidate.trim();
  if (!/^\d{6}$/.test(clean)) {
    activePairing.attempts += 1;
    if (activePairing.attempts >= MAX_PAIRING_ATTEMPTS) activePairing = null;
    return false;
  }

  const candidateHash = crypto.createHash('sha256').update(clean).digest();
  const expectedHash = Buffer.from(activePairing.codeHash, 'hex');
  if (candidateHash.length !== expectedHash.length || !crypto.timingSafeEqual(candidateHash, expectedHash)) {
    activePairing.attempts += 1;
    if (activePairing.attempts >= MAX_PAIRING_ATTEMPTS) activePairing = null;
    return false;
  }

  activePairing = null;

  const idsToAdd: string[] = [];
  if (userId !== undefined && Number.isFinite(userId)) idsToAdd.push(String(userId));
  if (chatId !== undefined && Number.isFinite(chatId) && chatId > 0) idsToAdd.push(String(chatId));

  if (idsToAdd.length === 0) return false;

  const current = new Set(getDbAllowedUsers());
  for (const id of idsToAdd) current.add(id);
  setSetting(SETTING_ALLOWED_USERS_KEY, JSON.stringify(Array.from(current)));
  return true;
}

export async function saveTelegramBotConfig(input: {
  token?: string;
  clearToken?: boolean;
  enabled?: boolean;
  allowedUsers?: string[];
}): Promise<TelegramBotStatus> {
  const envToken = getEnvToken();

  if (input.clearToken) {
    if (envToken) {
      throw new Error('Токен задан через переменную окружения TELEGRAM_BOT_TOKEN');
    }
    deleteSetting(SETTING_TOKEN_KEY);
    deleteSetting(SETTING_ENABLED_KEY);
    botIdentity = { username: '', name: '' };
    lastError = '';
  } else if (typeof input.token === 'string' && input.token.trim()) {
    if (envToken) {
      throw new Error('Токен задан через переменную окружения TELEGRAM_BOT_TOKEN');
    }
    const cleanToken = input.token.trim();
    if (!BOT_TOKEN_RE.test(cleanToken)) {
      throw new Error('Некорректный формат токена (ожидается строка от @BotFather вида 123456789:ABC...)');
    }
    const me = await callTelegramApi<TelegramUser>(cleanToken, 'getMe', {});
    setSetting(SETTING_TOKEN_KEY, cleanToken);
    if (input.enabled !== false) {
      setSetting(SETTING_ENABLED_KEY, '1');
    }
    botIdentity = {
      username: me.username || '',
      name: me.first_name || 'Dropkeep Bot',
    };
    lastError = '';
  }

  if (typeof input.enabled === 'boolean' && !envToken && !input.clearToken) {
    setSetting(SETTING_ENABLED_KEY, input.enabled ? '1' : '0');
  }

  if (Array.isArray(input.allowedUsers)) {
    const normalized = parseUserIdList(input.allowedUsers.map(String).join(','));
    if (normalized.length === 0) {
      deleteSetting(SETTING_ALLOWED_USERS_KEY);
    } else {
      setSetting(SETTING_ALLOWED_USERS_KEY, JSON.stringify(normalized));
    }
  }

  await restartTelegramBot();
  return getTelegramBotStatus();
}

export async function testTelegramBotConnection(): Promise<{
  ok: boolean;
  username: string;
  name: string;
}> {
  const { token } = getEffectiveTokenConfig();
  if (!token) {
    throw new Error('Токен Telegram-бота не настроен');
  }
  const me = await callTelegramApi<TelegramUser>(token, 'getMe', {});
  botIdentity = {
    username: me.username || '',
    name: me.first_name || 'Dropkeep Bot',
  };
  lastError = '';
  return {
    ok: true,
    username: botIdentity.username,
    name: botIdentity.name,
  };
}

function createProxyAgent(proxyUrl: string): http.Agent {
  if (proxyUrl.toLowerCase().startsWith('socks')) {
    return new SocksProxyAgent(proxyUrl);
  }
  return new HttpsProxyAgent(proxyUrl);
}

function postJsonNode(
  targetUrl: string,
  payload: string,
  options: { timeoutMs: number; agent?: http.Agent; signal?: AbortSignal }
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(targetUrl);
    let settled = false;
    const req = https.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || 443,
        path: `${parsed.pathname}${parsed.search}`,
        method: 'POST',
        agent: options.agent,
        family: options.agent ? undefined : 4,
        servername: parsed.hostname,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
        },
        timeout: options.timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          if (settled) return;
          settled = true;
          resolve({
            status: res.statusCode || 0,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
        res.on('error', (err) => {
          if (settled) return;
          settled = true;
          reject(err);
        });
      }
    );

    const onAbort = () => {
      if (settled) return;
      settled = true;
      const err = new Error('Запрос к Telegram отменён');
      err.name = 'AbortError';
      req.destroy(err);
      reject(err);
    };

    if (options.signal) {
      if (options.signal.aborted) {
        onAbort();
        return;
      }
      options.signal.addEventListener('abort', onAbort, { once: true });
    }

    req.on('timeout', () => {
      if (settled) return;
      settled = true;
      const err = new Error('Таймаут запроса к Telegram API');
      err.name = 'TimeoutError';
      req.destroy(err);
      reject(err);
    });

    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });

    req.on('close', () => {
      if (options.signal) {
        options.signal.removeEventListener('abort', onAbort);
      }
    });

    req.write(payload);
    req.end();
  });
}

async function callTelegramApi<T>(
  token: string,
  method: string,
  params: Record<string, unknown>,
  options?: { timeoutMs?: number; signal?: AbortSignal }
): Promise<T> {
  const url = `https://api.telegram.org/bot${token}/${method}`;
  const payload = JSON.stringify(params);
  const timeoutMs = options?.timeoutMs ?? 12_000;
  const proxy = getInternalScraperProxyConfig();

  let rawRes: { status: number; body: string };
  try {
    if (proxy && proxy.mode === 'always') {
      rawRes = await postJsonNode(url, payload, {
        timeoutMs,
        agent: createProxyAgent(proxy.url),
        signal: options?.signal,
      });
    } else {
      try {
        rawRes = await postJsonNode(url, payload, {
          timeoutMs,
          signal: options?.signal,
        });
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') throw err;
        if (proxy && proxy.mode === 'fallback') {
          rawRes = await postJsonNode(url, payload, {
            timeoutMs: timeoutMs + 2000,
            agent: createProxyAgent(proxy.url),
            signal: options?.signal,
          });
        } else {
          throw err;
        }
      }
    }
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Сетевая ошибка Telegram API';
    const cleanErr = new Error(scrubBotToken(rawMsg));
    if (err instanceof Error) cleanErr.name = err.name;
    throw cleanErr;
  }

  let parsed: { ok?: boolean; result?: T; description?: string; error_code?: number };
  try {
    parsed = JSON.parse(rawRes.body) as {
      ok?: boolean;
      result?: T;
      description?: string;
      error_code?: number;
    };
  } catch {
    throw new Error(`Telegram API вернул некорректный ответ (HTTP ${rawRes.status})`);
  }

  if (!parsed.ok) {
    throw new Error(scrubBotToken(parsed.description || `Ошибка Telegram API (${rawRes.status})`));
  }

  return parsed.result as T;
}

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function isHttpUrl(raw: string | undefined | null): raw is string {
  if (!raw || typeof raw !== 'string') return false;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function truncateText(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`;
}

function getTypeEmoji(type: BookmarkType): string {
  switch (type) {
    case 'article':
      return '📄';
    case 'video':
      return '🎬';
    case 'image':
      return '🖼';
    case 'document':
      return '📑';
    case 'note':
      return '📝';
    case 'todo':
      return '✅';
    default:
      return '🔗';
  }
}

const MAIN_MENU_KEYBOARD = {
  keyboard: [
    [{ text: '📚 Последние' }, { text: '⭐ Избранное' }, { text: '🔍 Поиск' }],
    [{ text: '📁 Коллекции' }, { text: '🏷 Теги' }, { text: '📊 Статистика' }],
  ],
  resize_keyboard: true,
  is_persistent: true,
};

async function sendTelegramMessage(
  token: string,
  chatId: number,
  text: string,
  options?: {
    inlineKeyboard?: InlineButton[][];
    replyKeyboard?: boolean;
    disablePreview?: boolean;
  }
): Promise<void> {
  const payload: Record<string, unknown> = {
    chat_id: chatId,
    text: text.slice(0, TELEGRAM_TEXT_LIMIT),
    parse_mode: 'HTML',
    link_preview_options: options?.disablePreview === false ? undefined : { is_disabled: true },
  };
  if (options?.inlineKeyboard && options.inlineKeyboard.length > 0) {
    payload.reply_markup = { inline_keyboard: options.inlineKeyboard };
  } else if (options?.replyKeyboard) {
    payload.reply_markup = MAIN_MENU_KEYBOARD;
  }
  await callTelegramApi(token, 'sendMessage', payload);
}

async function editTelegramMessage(
  token: string,
  chatId: number,
  messageId: number,
  text: string,
  inlineKeyboard?: InlineButton[][]
): Promise<void> {
  try {
    await callTelegramApi(token, 'editMessageText', {
      chat_id: chatId,
      message_id: messageId,
      text: text.slice(0, TELEGRAM_TEXT_LIMIT),
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      reply_markup: inlineKeyboard ? { inline_keyboard: inlineKeyboard } : undefined,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    if (msg.includes('message is not modified')) return;
    await sendTelegramMessage(token, chatId, text, { inlineKeyboard });
  }
}

function formatBookmarkSummaryLine(bm: BookmarkRecord, index: number, colMap: Map<string, string>): string {
  const icon = getTypeEmoji(bm.type);
  const favStar = bm.is_favorite ? ' ⭐' : '';
  const title = escapeHtml(truncateText(bm.title || bm.domain || 'Без названия', 95));
  const titlePart = isHttpUrl(bm.url)
    ? `<a href="${escapeHtml(bm.url)}">${title}</a>`
    : `<b>${title}</b>`;

  const metaParts: string[] = [];
  if (bm.domain) metaParts.push(escapeHtml(bm.domain));
  if (bm.collection_id && colMap.has(bm.collection_id)) {
    metaParts.push(`📁 ${escapeHtml(colMap.get(bm.collection_id)!)}`);
  }
  if (bm.tags.length > 0) {
    metaParts.push(bm.tags.slice(0, 4).map((t) => `#${escapeHtml(t)}`).join(' '));
  }

  const lines = [`<b>${index}.</b> ${icon} ${titlePart}${favStar}`];
  if (metaParts.length > 0) {
    lines.push(`    <i>${metaParts.join(' · ')}</i>`);
  }
  if (bm.excerpt) {
    lines.push(`    ${escapeHtml(truncateText(bm.excerpt, 120))}`);
  } else if (bm.type === 'note' && bm.note) {
    lines.push(`    ${escapeHtml(truncateText(bm.note, 120))}`);
  }
  return lines.join('\n');
}

function buildBookmarkListResponse(ctx: ListContext): {
  text: string;
  keyboard: InlineButton[][];
} {
  const collections = listCollections();
  const colMap = new Map(collections.map((c) => [c.id, c.title]));

  let heading = '📚 <b>Последние закладки</b>';
  let items: BookmarkRecord[] = [];
  let pageCallbackPrefix = 'l:r';

  if (ctx.kind === 'fav') {
    heading = '⭐ <b>Избранные закладки</b>';
    items = listBookmarks({ scope: 'favorites', sort: 'newest', includeContent: false });
    pageCallbackPrefix = 'l:f';
  } else if (ctx.kind === 'search') {
    const q = (ctx.query || '').trim();
    heading = `🔍 <b>Поиск:</b> <code>${escapeHtml(q)}</code>`;
    items = listBookmarks({ scope: 'all', search: q, sort: 'newest', includeContent: false });
    const token = shortTokenForString('sq', q, searchQueryCache);
    pageCallbackPrefix = `l:s:${token}`;
  } else if (ctx.kind === 'col' && ctx.collectionId) {
    const colTitle = colMap.get(ctx.collectionId) || 'Коллекция';
    heading = `📁 <b>${escapeHtml(colTitle)}</b>`;
    items = listBookmarks({
      scope: 'collection',
      collectionId: ctx.collectionId,
      includeNested: true,
      sort: 'newest',
      includeContent: false,
    });
    pageCallbackPrefix = `l:c:${ctx.collectionId}`;
  } else if (ctx.kind === 'tag' && ctx.tag) {
    heading = `🏷 <b>#${escapeHtml(ctx.tag)}</b>`;
    items = listBookmarks({ scope: 'all', tag: ctx.tag, sort: 'newest', includeContent: false });
    const token = shortTokenForString('tg', ctx.tag, tagNameCache);
    pageCallbackPrefix = `l:t:${token}`;
  } else {
    items = listBookmarks({ scope: 'all', sort: 'newest', includeContent: false });
  }

  if (items.length === 0) {
    const emptyText =
      ctx.kind === 'search'
        ? `${heading}\n\nНичего не найдено. Попробуйте другой запрос, #тег или оператор вроде <code>is:youtube</code>.`
        : `${heading}\n\nПока здесь пусто.`;
    return { text: emptyText, keyboard: [] };
  }

  const totalPages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const page = Math.max(0, Math.min(totalPages - 1, ctx.page));
  const slice = items.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  const headerLine = `${heading} · <i>${items.length} шт.</i> (стр. ${page + 1}/${totalPages})`;
  const bodyLines = slice.map((bm, idx) =>
    formatBookmarkSummaryLine(bm, page * PAGE_SIZE + idx + 1, colMap)
  );

  const keyboard: InlineButton[][] = [];
  // Per-item detail buttons (2 per row for clean mobile touch targets)
  const itemButtons: InlineButton[] = slice.map((bm, idx) => ({
    text: `${page * PAGE_SIZE + idx + 1}. ${truncateText(bm.title || bm.domain || 'Запись', 22)}`,
    callback_data: `v:${bm.id}`,
  }));
  for (let i = 0; i < itemButtons.length; i += 2) {
    keyboard.push(itemButtons.slice(i, i + 2));
  }

  if (totalPages > 1) {
    const navRow: InlineButton[] = [];
    if (page > 0) {
      navRow.push({ text: '⬅️ Назад', callback_data: `${pageCallbackPrefix}:${page - 1}` });
    }
    navRow.push({ text: `${page + 1} / ${totalPages}`, callback_data: 'noop' });
    if (page + 1 < totalPages) {
      navRow.push({ text: '➡️ Далее', callback_data: `${pageCallbackPrefix}:${page + 1}` });
    }
    keyboard.push(navRow);
  }

  return {
    text: `${headerLine}\n\n${bodyLines.join('\n\n')}`,
    keyboard,
  };
}

function buildBookmarkDetailResponse(
  bm: BookmarkRecord,
  options?: { backCallback?: string; headerPrefix?: string }
): { text: string; keyboard: InlineButton[][] } {
  const collections = listCollections();
  const colMap = new Map(collections.map((c) => [c.id, c.title]));
  const icon = getTypeEmoji(bm.type);
  const lines: string[] = [];

  if (options?.headerPrefix) {
    lines.push(options.headerPrefix, '');
  }

  lines.push(`${icon} <b>${escapeHtml(bm.title || bm.domain || 'Без названия')}</b>${bm.is_favorite ? ' ⭐' : ''}`);

  const meta: string[] = [];
  if (bm.domain) meta.push(escapeHtml(bm.domain));
  if (bm.collection_id && colMap.has(bm.collection_id)) {
    meta.push(`📁 ${escapeHtml(colMap.get(bm.collection_id)!)}`);
  }
  if (bm.is_trashed) meta.push('🗑 В корзине');
  if (meta.length > 0) {
    lines.push(`<i>${meta.join(' · ')}</i>`);
  }

  if (bm.tags.length > 0) {
    lines.push(`🏷 ${bm.tags.map((t) => `#${escapeHtml(t)}`).join(' ')}`);
  }

  if (bm.excerpt) {
    lines.push('', escapeHtml(truncateText(bm.excerpt, 600)));
  }

  if (bm.note) {
    lines.push('', `📝 ${escapeHtml(truncateText(bm.note, 800))}`);
  }

  if (bm.url) {
    lines.push('', `🔗 ${escapeHtml(bm.url)}`);
  }

  const keyboard: InlineButton[][] = [];
  const row1: InlineButton[] = [
    {
      text: bm.is_favorite ? '★ В избранном' : '⭐ В избранное',
      callback_data: `f:${bm.id}`,
    },
    {
      text: '📁 Папка',
      callback_data: `pc:${bm.id}`,
    },
  ];
  if (bm.is_trashed) {
    row1.push({ text: '↩️ Вернуть', callback_data: `rs:${bm.id}` });
  } else {
    row1.push({ text: '🗑 В корзину', callback_data: `tr:${bm.id}` });
  }
  keyboard.push(row1);

  const row2: InlineButton[] = [];
  if (isHttpUrl(bm.url)) {
    row2.push({ text: '↗️ Открыть ссылку', url: bm.url });
  }
  if (options?.backCallback) {
    row2.push({ text: '⬅️ К списку', callback_data: options.backCallback });
  }
  if (row2.length > 0) {
    keyboard.push(row2);
  }

  return {
    text: lines.join('\n'),
    keyboard,
  };
}

function getCollectionPathTitle(col: CollectionRecord, byId: Map<string, CollectionRecord>): string {
  const parts: string[] = [col.title];
  let curr = col;
  for (let depth = 0; depth < 6 && curr.parent_id; depth++) {
    const parent = byId.get(curr.parent_id);
    if (!parent) break;
    parts.unshift(parent.title);
    curr = parent;
  }
  return parts.join(' / ');
}

async function createBookmarkFromUrlInput(
  rawUrl: string,
  extra: { tags?: string[]; note?: string }
): Promise<BookmarkRecord> {
  const meta = await scrapeUrlMetadata(rawUrl);
  let cover = meta.cover;
  if (!cover && isBrowserConfigured()) {
    try {
      const shot = await captureCoverScreenshot(meta.url || rawUrl);
      if (shot) cover = shot;
    } catch {
      // non-fatal
    }
  }

  let title = meta.title;
  let excerpt = meta.excerpt;
  let type = meta.type;
  const readerContent = meta.reader_content;

  if (isYouTubeUrl(meta.url || rawUrl) && getAiStatus().configured) {
    try {
      if (readerContent.trim().length >= 40 || title.trim() || excerpt.trim()) {
        const aiRes = await summarizeYouTubeExcerptWithAi({
          url: meta.url || rawUrl,
          title,
          excerpt,
          readerContent,
        });
        if (aiRes.excerpt) {
          excerpt = aiRes.excerpt;
        }
        type = 'video';
      }
    } catch {
      // non-fatal
    }
  }

  return createBookmark({
    url: meta.url || rawUrl,
    title,
    excerpt,
    note: extra.note || '',
    cover,
    favicon: meta.favicon,
    type,
    reader_content: readerContent,
    tags: extra.tags || [],
  });
}

function extractUrlsAndMetaFromText(text: string, entities?: TelegramMessageEntity[]): {
  urls: string[];
  tags: string[];
  note: string;
} {
  const foundUrls: string[] = [];
  const seenUrls = new Set<string>();

  if (Array.isArray(entities)) {
    for (const ent of entities) {
      let candidate = '';
      if (ent.type === 'text_link' && ent.url) {
        candidate = ent.url.trim();
      } else if (ent.type === 'url') {
        candidate = text.slice(ent.offset, ent.offset + ent.length).trim();
      }
      if (candidate && /^https?:\/\//i.test(candidate) && !seenUrls.has(candidate)) {
        seenUrls.add(candidate);
        foundUrls.push(candidate);
      }
    }
  }

  const regexMatches = text.match(URL_IN_TEXT_RE) || [];
  for (const m of regexMatches) {
    const clean = m.replace(/[),.;!?]+$/, '');
    if (!seenUrls.has(clean)) {
      seenUrls.add(clean);
      foundUrls.push(clean);
    }
  }

  const tags: string[] = [];
  const seenTags = new Set<string>();
  for (const match of text.matchAll(HASHTAG_RE)) {
    const cleanTag = match[1].trim().toLowerCase();
    if (cleanTag && !seenTags.has(cleanTag)) {
      seenTags.add(cleanTag);
      tags.push(cleanTag);
    }
  }

  // Build clean optional note by stripping URLs, leading /add command, and standalone hashtags
  let cleanedNote = text
    .replace(/^\/add(?:@[a-zA-Z0-9_]+)?\s*/i, '')
    .replace(URL_IN_TEXT_RE, ' ')
    .replace(HASHTAG_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleanedNote.length > 2000) {
    cleanedNote = cleanedNote.slice(0, 2000);
  }

  return {
    urls: foundUrls.slice(0, 5),
    tags,
    note: cleanedNote,
  };
}

function findExistingBookmarkByUrl(url: string): BookmarkRecord | null {
  const cleanTarget = url.trim().replace(/\/+$/, '');
  const all = listBookmarks({ scope: 'all', sort: 'newest', includeContent: false });
  return (
    all.find((bm) => bm.url && bm.url.trim().replace(/\/+$/, '') === cleanTarget) || null
  );
}

async function handleSaveUrlsMessage(
  token: string,
  chatId: number,
  rawText: string,
  entities?: TelegramMessageEntity[]
): Promise<boolean> {
  const { urls, tags, note } = extractUrlsAndMetaFromText(rawText, entities);
  if (urls.length === 0) return false;

  await callTelegramApi(token, 'sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {});

  if (urls.length === 1) {
    const targetUrl = urls[0];
    const existing = findExistingBookmarkByUrl(targetUrl);
    if (existing && tags.length === 0 && !note) {
      const dupKey = crypto.createHash('sha1').update(`${chatId}:${targetUrl}`).digest('base64url').slice(0, 10);
      setBoundedMap(pendingDuplicateUrlCache, dupKey, { url: targetUrl, tags, note });
      const detail = buildBookmarkDetailResponse(existing, {
        headerPrefix: 'ℹ️ <b>Эта ссылка уже сохранена в Dropkeep</b>',
      });
      detail.keyboard.push([{ text: '➕ Сохранить ещё одну копию', callback_data: `dup:${dupKey}` }]);
      await sendTelegramMessage(token, chatId, detail.text, { inlineKeyboard: detail.keyboard });
      return true;
    }

    try {
      const created = await createBookmarkFromUrlInput(targetUrl, { tags, note });
      const detail = buildBookmarkDetailResponse(created, {
        headerPrefix: '✅ <b>Закладка добавлена в Dropkeep</b>',
      });
      await sendTelegramMessage(token, chatId, detail.text, { inlineKeyboard: detail.keyboard });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Не удалось сохранить ссылку';
      await sendTelegramMessage(token, chatId, `❌ ${escapeHtml(msg)}`);
    }
    return true;
  }

  // Batch save 2..5 URLs from a single message
  const results: string[] = [];
  for (const u of urls) {
    try {
      const created = await createBookmarkFromUrlInput(u, { tags, note: '' });
      const label = escapeHtml(truncateText(created.title, 70));
      results.push(
        isHttpUrl(created.url)
          ? `• <a href="${escapeHtml(created.url)}">${label}</a>`
          : `• <b>${label}</b>`
      );
    } catch {
      results.push(`• ❌ Не удалось сохранить: ${escapeHtml(u)}`);
    }
  }
  await sendTelegramMessage(
    token,
    chatId,
    `✅ <b>Обработано ссылок (${results.length}):</b>\n\n${results.join('\n')}`
  );
  return true;
}

async function handleShowCollections(
  token: string,
  chatId: number,
  editMessageId?: number
): Promise<void> {
  const cols = listCollections();
  if (cols.length === 0) {
    const text = '📁 <b>Коллекции</b>\n\nУ вас пока нет коллекций.';
    if (editMessageId) {
      await editTelegramMessage(token, chatId, editMessageId, text);
    } else {
      await sendTelegramMessage(token, chatId, text);
    }
    return;
  }

  const byId = new Map(cols.map((c) => [c.id, c]));
  const topCols = cols.slice(0, 20);
  const keyboard: InlineButton[][] = [];
  for (let i = 0; i < topCols.length; i += 2) {
    const row = topCols.slice(i, i + 2).map((c) => ({
      text: `📁 ${truncateText(getCollectionPathTitle(c, byId), 24)} (${c.count ?? 0})`,
      callback_data: `l:c:${c.id}:0`,
    }));
    keyboard.push(row);
  }

  const text = `📁 <b>Коллекции (${cols.length})</b>\n\nВыберите папку для просмотра закладок:`;
  if (editMessageId) {
    await editTelegramMessage(token, chatId, editMessageId, text, keyboard);
  } else {
    await sendTelegramMessage(token, chatId, text, { inlineKeyboard: keyboard });
  }
}

async function handleShowTags(token: string, chatId: number, editMessageId?: number): Promise<void> {
  const tags = listTags();
  if (tags.length === 0) {
    const text = '🏷 <b>Теги</b>\n\nТеги пока не добавлены.';
    if (editMessageId) {
      await editTelegramMessage(token, chatId, editMessageId, text);
    } else {
      await sendTelegramMessage(token, chatId, text);
    }
    return;
  }

  const topTags = tags.slice(0, 24);
  const keyboard: InlineButton[][] = [];
  for (let i = 0; i < topTags.length; i += 2) {
    const row = topTags.slice(i, i + 2).map((t) => {
      const hash = shortTokenForString('tg', t.tag, tagNameCache);
      return {
        text: `#${truncateText(t.tag, 18)} (${t.count})`,
        callback_data: `l:t:${hash}:0`,
      };
    });
    keyboard.push(row);
  }

  const text = `🏷 <b>Популярные теги</b>\n\nВыберите тег, чтобы открыть подходящие закладки:`;
  if (editMessageId) {
    await editTelegramMessage(token, chatId, editMessageId, text, keyboard);
  } else {
    await sendTelegramMessage(token, chatId, text, { inlineKeyboard: keyboard });
  }
}

async function handleShowStats(token: string, chatId: number): Promise<void> {
  const stats = getSmartStats();
  const cols = listCollections();
  const text = [
    '📊 <b>Библиотека Dropkeep</b>',
    '',
    `📚 Всего активных: <b>${stats.all}</b>`,
    `⭐ Избранных: <b>${stats.favorites}</b>`,
    `📥 Несортированных: <b>${stats.unsorted}</b>`,
    `📁 Коллекций: <b>${cols.length}</b>`,
    `📝 Заметок: <b>${stats.notes}</b> · ✅ Задач: <b>${stats.todos}</b>`,
    `💾 Офлайн-копий: <b>${stats.offline}</b>`,
    stats.github > 0 ? `🐙 GitHub-репозиториев: <b>${stats.github}</b>` : '',
    stats.trash > 0 ? `🗑 В корзине: <b>${stats.trash}</b>` : '',
  ]
    .filter(Boolean)
    .join('\n');
  await sendTelegramMessage(token, chatId, text);
}

async function handleIncomingMessage(token: string, msg: TelegramMessage): Promise<void> {
  const chatId = msg.chat.id;
  const userId = msg.from?.id;
  const rawText = (msg.text ?? msg.caption ?? '').trim();
  const entities = msg.text ? msg.entities : msg.caption_entities;

  if (!rawText) return;

  // Allow one-time /pair <code > (or /start <code>) for authorization
  const pairMatch = rawText.match(/^\/(?:pair|start)(?:@[a-zA-Z0-9_]+)?\s+(\d{6})$/i);
  if (pairMatch) {
    if (tryConsumePairingCode(pairMatch[1], userId, chatId)) {
      await sendTelegramMessage(
        token,
        chatId,
        [
          '✅ <b>Telegram успешно привязан к Dropkeep!</b>',
          '',
          'Теперь вы можете:',
          '• Отправлять ссылки (можно с <code>#тегами</code> и комментарием) — я сохраню их с превью и описанием.',
          '• Отправлять обычный текст или <code>/note Текст</code> — сохраню как заметку.',
          '• Просматривать и искать закладки кнопками меню ниже.',
        ].join('\n'),
        { replyKeyboard: true }
      );
      return;
    }
    await sendTelegramMessage(
      token,
      chatId,
      '❌ Неверный или просроченный код привязки. Сгенерируйте новый код в настройках Dropkeep.'
    );
    return;
  }

  if (!isAuthorizedUser(userId, chatId)) {
    if (msg.chat.type === 'private' || rawText.startsWith('/')) {
      const displayId = userId ?? chatId;
      await sendTelegramMessage(
        token,
        chatId,
        [
          '🔒 <b>Доступ к этому Dropkeep ограничен.</b>',
          '',
          `Ваш Telegram ID: <code>${escapeHtml(String(displayId))}</code>`,
          '',
          'Добавьте этот ID в <b>Настройки → Инструменты → Telegram-бот</b> или введите команду <code>/pair КОД</code> с одноразовым кодом из настроек.',
        ].join('\n')
      );
    }
    return;
  }

  // Support Telegram deep-link start parameter /start view_<uuid>
  if (/^\/start(?:@[a-zA-Z0-9_]+)?$/i.test(rawText) || /^\/help(?:@[a-zA-Z0-9_]+)?$/i.test(rawText)) {
    await sendTelegramMessage(
      token,
      chatId,
      [
        '👋 <b>Dropkeep на связи!</b>',
        '',
        '<b>Как добавить закладку:</b>',
        '• Просто отправьте или перешлите ссылку — можно добавить <code>#теги</code> и заметку в этом же сообщении.',
        '• Отправьте обычный текст или <code>/note Текст</code>, чтобы создать заметку.',
        '',
        '<b>Как смотреть и искать:</b>',
        '• /list — последние закладки',
        '• /fav — избранное',
        '• /search &lt;запрос&gt; — поиск (поддерживаются <code>#теги</code>, <code>domain:</code>, <code>is:youtube</code>, <code>is:github</code>)',
        '• /collections — папки и коллекции',
        '• /tags — теги',
        '• /stats — статистика библиотеки',
      ].join('\n'),
      { replyKeyboard: true }
    );
    return;
  }

  if (/^\/id(?:@[a-zA-Z0-9_]+)?$/i.test(rawText)) {
    await sendTelegramMessage(
      token,
      chatId,
      `Ваш Telegram ID: <code>${escapeHtml(String(userId ?? chatId))}</code>`
    );
    return;
  }

  // Handle menu buttons & slash commands
  if (rawText === '📚 Последние' || /^\/list(?:@[a-zA-Z0-9_]+)?$/i.test(rawText)) {
    awaitingSearchByChat.delete(chatId);
    const ctx: ListContext = { kind: 'recent', page: 0 };
    setBoundedMap(lastListContextByChat, chatId, ctx);
    const res = buildBookmarkListResponse(ctx);
    await sendTelegramMessage(token, chatId, res.text, { inlineKeyboard: res.keyboard });
    return;
  }

  if (rawText === '⭐ Избранное' || /^\/fav(?:@[a-zA-Z0-9_]+)?$/i.test(rawText)) {
    awaitingSearchByChat.delete(chatId);
    const ctx: ListContext = { kind: 'fav', page: 0 };
    setBoundedMap(lastListContextByChat, chatId, ctx);
    const res = buildBookmarkListResponse(ctx);
    await sendTelegramMessage(token, chatId, res.text, { inlineKeyboard: res.keyboard });
    return;
  }

  if (rawText === '📁 Коллекции' || /^\/collections(?:@[a-zA-Z0-9_]+)?$/i.test(rawText)) {
    awaitingSearchByChat.delete(chatId);
    await handleShowCollections(token, chatId);
    return;
  }

  if (rawText === '🏷 Теги' || /^\/tags(?:@[a-zA-Z0-9_]+)?$/i.test(rawText)) {
    awaitingSearchByChat.delete(chatId);
    await handleShowTags(token, chatId);
    return;
  }

  if (rawText === '📊 Статистика' || /^\/stats(?:@[a-zA-Z0-9_]+)?$/i.test(rawText)) {
    awaitingSearchByChat.delete(chatId);
    await handleShowStats(token, chatId);
    return;
  }

  if (rawText === '🔍 Поиск' || /^\/search(?:@[a-zA-Z0-9_]+)?$/i.test(rawText) || /^\/s(?:@[a-zA-Z0-9_]+)?$/i.test(rawText)) {
    setBoundedMap(awaitingSearchByChat, chatId, Date.now());
    await sendTelegramMessage(
      token,
      chatId,
      '🔍 Отправьте поисковый запрос (слово, <code>#тег</code>, <code>domain:github.com</code> или <code>is:youtube</code>):'
    );
    return;
  }

  const searchWithArg = rawText.match(/^\/(?:search|s)(?:@[a-zA-Z0-9_]+)?\s+([\s\S]+)$/i);
  if (searchWithArg) {
    awaitingSearchByChat.delete(chatId);
    const ctx: ListContext = { kind: 'search', query: searchWithArg[1].trim(), page: 0 };
    setBoundedMap(lastListContextByChat, chatId, ctx);
    const res = buildBookmarkListResponse(ctx);
    await sendTelegramMessage(token, chatId, res.text, { inlineKeyboard: res.keyboard });
    return;
  }

  // If user clicked "🔍 Поиск" recently and sent a non-URL text query
  const searchPromptAt = awaitingSearchByChat.get(chatId);
  if (searchPromptAt && Date.now() - searchPromptAt < 3 * 60 * 1000 && !rawText.startsWith('/')) {
    const { urls } = extractUrlsAndMetaFromText(rawText, entities);
    if (urls.length === 0) {
      awaitingSearchByChat.delete(chatId);
      const ctx: ListContext = { kind: 'search', query: rawText, page: 0 };
      setBoundedMap(lastListContextByChat, chatId, ctx);
      const res = buildBookmarkListResponse(ctx);
      await sendTelegramMessage(token, chatId, res.text, { inlineKeyboard: res.keyboard });
      return;
    }
  }
  awaitingSearchByChat.delete(chatId);

  // Explicit /note command
  const noteCmdMatch = rawText.match(/^\/note(?:@[a-zA-Z0-9_]+)?(?:\s+([\s\S]+))?$/i);
  if (noteCmdMatch) {
    const noteRaw = (noteCmdMatch[1] || '').trim();
    if (!noteRaw) {
      await sendTelegramMessage(
        token,
        chatId,
        '📝 Укажите текст заметки после команды, например:\n<code>/note Идея для проекта #идеи</code>'
      );
      return;
    }
    const { tags, note } = extractUrlsAndMetaFromText(noteRaw);
    const finalNote = note || noteRaw;
    const firstLine = finalNote.split(/\r?\n/)[0]?.trim() || 'Заметка из Telegram';
    const created = createBookmark({
      type: 'note',
      title: firstLine.slice(0, 80),
      note: finalNote,
      tags,
    });
    const detail = buildBookmarkDetailResponse(created, {
      headerPrefix: '📝 <b>Заметка сохранена в Dropkeep</b>',
    });
    await sendTelegramMessage(token, chatId, detail.text, { inlineKeyboard: detail.keyboard });
    return;
  }

  // Save URLs (both /add <url> and direct URL messages / forwards)
  const handledUrls = await handleSaveUrlsMessage(token, chatId, rawText, entities);
  if (handledUrls) return;

  if (rawText.startsWith('/')) {
    await sendTelegramMessage(
      token,
      chatId,
      'Неизвестная команда. Нажмите /help, чтобы увидеть список команд.'
    );
    return;
  }

  // Fallback: plain text message -> save as a note
  const { tags, note } = extractUrlsAndMetaFromText(rawText);
  const finalNote = note || rawText;
  const firstLine = finalNote.split(/\r?\n/)[0]?.trim() || 'Заметка из Telegram';
  const created = createBookmark({
    type: 'note',
    title: firstLine.slice(0, 80),
    note: finalNote,
    tags,
  });
  const detail = buildBookmarkDetailResponse(created, {
    headerPrefix: '📝 <b>Сохранено как заметка</b>',
  });
  await sendTelegramMessage(token, chatId, detail.text, { inlineKeyboard: detail.keyboard });
}

async function handleCallbackQuery(token: string, cq: TelegramCallbackQuery): Promise<void> {
  const data = cq.data || '';
  const msg = cq.message;
  const chatId = msg?.chat.id;
  const userId = cq.from.id;

  const answer = (text?: string, showAlert = false) =>
    callTelegramApi(token, 'answerCallbackQuery', {
      callback_query_id: cq.id,
      text,
      show_alert: showAlert,
    }).catch(() => {});

  if (!isAuthorizedUser(userId, chatId)) {
    await answer('Нет доступа к этому Dropkeep', true);
    return;
  }

  if (data === 'noop') {
    await answer();
    return;
  }

  if (!msg || chatId === undefined) {
    await answer();
    return;
  }

  const getBackCallback = (): string => {
    const ctx = lastListContextByChat.get(chatId);
    if (!ctx) return 'l:r:0';
    if (ctx.kind === 'fav') return `l:f:${ctx.page}`;
    if (ctx.kind === 'col' && ctx.collectionId) return `l:c:${ctx.collectionId}:${ctx.page}`;
    if (ctx.kind === 'search' && ctx.query) {
      const h = shortTokenForString('sq', ctx.query, searchQueryCache);
      return `l:s:${h}:${ctx.page}`;
    }
    if (ctx.kind === 'tag' && ctx.tag) {
      const h = shortTokenForString('tg', ctx.tag, tagNameCache);
      return `l:t:${h}:${ctx.page}`;
    }
    return `l:r:${ctx.page}`;
  };

  // List navigation callbacks: l:r:0 | l:f:0 | l:c:<colId>:0 | l:s:<hash>:0 | l:t:<hash>:0
  if (data.startsWith('l:')) {
    const parts = data.split(':');
    const kindCode = parts[1];
    let ctx: ListContext = { kind: 'recent', page: 0 };
    if (kindCode === 'f') {
      ctx = { kind: 'fav', page: Number.parseInt(parts[2] || '0', 10) || 0 };
    } else if (kindCode === 'c') {
      ctx = {
        kind: 'col',
        collectionId: parts[2] || '',
        page: Number.parseInt(parts[3] || '0', 10) || 0,
      };
    } else if (kindCode === 's') {
      const q = searchQueryCache.get(`sq:${parts[2] || ''}`);
      if (!q) {
        await answer('Поисковый запрос устарел — отправьте /search заново', true);
        return;
      }
      ctx = { kind: 'search', query: q, page: Number.parseInt(parts[3] || '0', 10) || 0 };
    } else if (kindCode === 't') {
      const tag = tagNameCache.get(`tg:${parts[2] || ''}`);
      if (!tag) {
        await answer('Фильтр устарел — выберите тег из /tags заново', true);
        return;
      }
      ctx = { kind: 'tag', tag, page: Number.parseInt(parts[3] || '0', 10) || 0 };
    } else {
      ctx = { kind: 'recent', page: Number.parseInt(parts[2] || '0', 10) || 0 };
    }
    setBoundedMap(lastListContextByChat, chatId, ctx);
    const res = buildBookmarkListResponse(ctx);
    await editTelegramMessage(token, chatId, msg.message_id, res.text, res.keyboard);
    await answer();
    return;
  }

  // View bookmark detail: v:<id>
  if (data.startsWith('v:')) {
    const bm = getBookmarkById(data.slice(2));
    if (!bm) {
      await answer('Закладка не найдена', true);
      return;
    }
    const detail = buildBookmarkDetailResponse(bm, { backCallback: getBackCallback() });
    await editTelegramMessage(token, chatId, msg.message_id, detail.text, detail.keyboard);
    await answer();
    return;
  }

  // Toggle favorite: f:<id>
  if (data.startsWith('f:')) {
    const id = data.slice(2);
    const bm = getBookmarkById(id);
    if (!bm) {
      await answer('Закладка не найдена', true);
      return;
    }
    const updated = updateBookmark(id, { is_favorite: !bm.is_favorite });
    if (updated) {
      const detail = buildBookmarkDetailResponse(updated, { backCallback: getBackCallback() });
      await editTelegramMessage(token, chatId, msg.message_id, detail.text, detail.keyboard);
      await answer(updated.is_favorite ? 'Добавлено в избранное ⭐' : 'Убрано из избранного');
    } else {
      await answer();
    }
    return;
  }

  // Move to trash: tr:<id>
  if (data.startsWith('tr:')) {
    const id = data.slice(3);
    const updated = updateBookmark(id, { is_trashed: true });
    if (!updated) {
      await answer('Закладка не найдена', true);
      return;
    }
    const detail = buildBookmarkDetailResponse(updated, { backCallback: getBackCallback() });
    await editTelegramMessage(token, chatId, msg.message_id, detail.text, detail.keyboard);
    await answer('Перемещено в корзину');
    return;
  }

  // Restore from trash: rs:<id>
  if (data.startsWith('rs:')) {
    const id = data.slice(3);
    const updated = updateBookmark(id, { is_trashed: false });
    if (!updated) {
      await answer('Закладка не найдена', true);
      return;
    }
    const detail = buildBookmarkDetailResponse(updated, { backCallback: getBackCallback() });
    await editTelegramMessage(token, chatId, msg.message_id, detail.text, detail.keyboard);
    await answer('Восстановлено из корзины');
    return;
  }

  // Pick collection for bookmark: pc:<id>
  if (data.startsWith('pc:')) {
    const id = data.slice(3);
    const bm = getBookmarkById(id);
    if (!bm) {
      await answer('Закладка не найдена', true);
      return;
    }
    const cols = listCollections();
    const byId = new Map(cols.map((c) => [c.id, c]));
    const bmKey = crypto.createHash('sha1').update(id).digest('base64url').slice(0, 10);
    setBoundedMap(pendingDuplicateUrlCache, `bm:${bmKey}`, { url: id, tags: [], note: '' });

    const keyboard: InlineButton[][] = [
      [{ text: '📥 Несортированные (без папки)', callback_data: `mv:${bmKey}:none` }],
    ];
    const topCols = cols.slice(0, 18);
    for (let i = 0; i < topCols.length; i += 2) {
      const row = topCols.slice(i, i + 2).map((col, offset) => {
        const idx = i + offset;
        return {
          text: `${bm.collection_id === col.id ? '✓ ' : ''}📁 ${truncateText(getCollectionPathTitle(col, byId), 24)}`,
          callback_data: `mv:${bmKey}:${idx}`,
        };
      });
      keyboard.push(row);
    }
    keyboard.push([{ text: '⬅️ Отмена', callback_data: `v:${bm.id}` }]);

    await editTelegramMessage(
      token,
      chatId,
      msg.message_id,
      `📁 <b>Выберите папку для закладки:</b>\n\n<i>${escapeHtml(truncateText(bm.title, 100))}</i>`,
      keyboard
    );
    await answer();
    return;
  }

  // Apply collection move: mv:<bmKey>:<idx|none>
  if (data.startsWith('mv:')) {
    const [, bmKey, target] = data.split(':');
    const rec = pendingDuplicateUrlCache.get(`bm:${bmKey}`);
    if (!rec) {
      await answer('Сессия выбора папки устарела', true);
      return;
    }
    let nextCollectionId: string | null = null;
    if (target !== 'none') {
      const idx = Number.parseInt(target || '-1', 10);
      const cols = listCollections();
      if (!Number.isFinite(idx) || idx < 0 || idx >= cols.length) {
        await answer('Папка не найдена', true);
        return;
      }
      nextCollectionId = cols[idx].id;
    }
    const updated = updateBookmark(rec.url, { collection_id: nextCollectionId });
    if (!updated) {
      await answer('Закладка не найдена', true);
      return;
    }
    const detail = buildBookmarkDetailResponse(updated, { backCallback: getBackCallback() });
    await editTelegramMessage(token, chatId, msg.message_id, detail.text, detail.keyboard);
    await answer(nextCollectionId ? 'Перенесено в папку 📁' : 'Перенесено в «Несортированные»');
    return;
  }

  // Force save duplicate URL: dup:<key>
  if (data.startsWith('dup:')) {
    const key = data.slice(4);
    const rec = pendingDuplicateUrlCache.get(key);
    if (!rec) {
      await answer('Ссылка устарела — отправьте её снова', true);
      return;
    }
    pendingDuplicateUrlCache.delete(key);
    await answer('Сохраняю копию...');
    try {
      const created = await createBookmarkFromUrlInput(rec.url, { tags: rec.tags, note: rec.note });
      const detail = buildBookmarkDetailResponse(created, {
        headerPrefix: '✅ <b>Копия закладки сохранена</b>',
      });
      await sendTelegramMessage(token, chatId, detail.text, { inlineKeyboard: detail.keyboard });
    } catch (err) {
      await sendTelegramMessage(
        token,
        chatId,
        `❌ ${escapeHtml(err instanceof Error ? err.message : 'Ошибка сохранения')}`
      );
    }
    return;
  }

  if (data === 'cols') {
    await handleShowCollections(token, chatId, msg.message_id);
    await answer();
    return;
  }

  await answer();
}

async function handleInlineQuery(token: string, iq: TelegramInlineQuery): Promise<void> {
  if (!isAuthorizedUser(iq.from.id)) {
    await callTelegramApi(token, 'answerInlineQuery', {
      inline_query_id: iq.id,
      results: [],
      cache_time: 10,
      is_personal: true,
    }).catch(() => {});
    return;
  }

  const query = (iq.query || '').trim();
  const items = listBookmarks({
    scope: 'all',
    search: query || undefined,
    sort: 'newest',
    includeContent: false,
  })
    .filter((bm) => isHttpUrl(bm.url))
    .slice(0, 15);

  const results = items.map((bm) => ({
    type: 'article',
    id: bm.id,
    title: truncateText(bm.title || bm.domain, 80),
    description: truncateText(bm.excerpt || bm.domain || bm.url, 120),
    url: bm.url,
    input_message_content: {
      message_text: `<b>${escapeHtml(bm.title)}</b>\n${
        bm.excerpt ? `${escapeHtml(truncateText(bm.excerpt, 240))}\n` : ''
      }${escapeHtml(bm.url)}`,
      parse_mode: 'HTML',
    },
  }));

  await callTelegramApi(token, 'answerInlineQuery', {
    inline_query_id: iq.id,
    results,
    cache_time: 5,
    is_personal: true,
  }).catch(() => {});
}

async function syncBotCommands(token: string): Promise<void> {
  await callTelegramApi(token, 'setMyCommands', {
    commands: [
      { command: 'list', description: 'Последние закладки' },
      { command: 'fav', description: 'Избранные закладки' },
      { command: 'search', description: 'Поиск по закладкам' },
      { command: 'collections', description: 'Коллекции (папки)' },
      { command: 'tags', description: 'Популярные теги' },
      { command: 'note', description: 'Добавить заметку' },
      { command: 'stats', description: 'Статистика библиотеки' },
      { command: 'help', description: 'Справка по командам' },
    ],
  }).catch(() => {});
}

async function runPollLoop(token: string, controller: AbortController): Promise<void> {
  try {
    const me = await callTelegramApi<TelegramUser>(token, 'getMe', {}, { signal: controller.signal });
    botIdentity = {
      username: me.username || '',
      name: me.first_name || 'Dropkeep Bot',
    };
    lastError = '';
    await syncBotCommands(token);
  } catch (err) {
    if (controller.signal.aborted) return;
    lastError = err instanceof Error ? scrubBotToken(err.message) : 'Не удалось подключиться к Telegram';
    pollActive = false;
    return;
  }

  let backoffMs = 2000;

  while (pollActive && !controller.signal.aborted) {
    try {
      const updates = await callTelegramApi<TelegramUpdate[]>(
        token,
        'getUpdates',
        {
          offset: updateOffset,
          timeout: LONG_POLL_TIMEOUT_SEC,
          allowed_updates: ['message', 'callback_query', 'inline_query'],
        },
        {
          timeoutMs: (LONG_POLL_TIMEOUT_SEC + 10) * 1000,
          signal: controller.signal,
        }
      );

      lastPollAt = new Date().toISOString();
      lastError = '';
      backoffMs = 2000;

      for (const update of updates) {
        updateOffset = Math.max(updateOffset, update.update_id + 1);
        try {
          if (update.message) {
            await handleIncomingMessage(token, update.message);
          } else if (update.callback_query) {
            await handleCallbackQuery(token, update.callback_query);
          } else if (update.inline_query) {
            await handleInlineQuery(token, update.inline_query);
          }
        } catch (handlerErr) {
          console.error('Telegram update error:', scrubBotToken(String(handlerErr)));
        }
      }
    } catch (err) {
      if (controller.signal.aborted || !pollActive) break;
      lastError = err instanceof Error ? scrubBotToken(err.message) : 'Ошибка опроса Telegram';
      // Exponential backoff up to 30s on network or rate limit errors
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, backoffMs);
        controller.signal.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true }
        );
      });
      backoffMs = Math.min(30_000, backoffMs * 2);
    }
  }
}

export function startTelegramBotIfConfigured(): void {
  const { token, source } = getEffectiveTokenConfig();
  if (!token || !isBotEnabledInConfig(source)) {
    return;
  }
  if (!BOT_TOKEN_RE.test(token)) {
    lastError = 'Некорректный формат токена Telegram-бота';
    return;
  }
  if (pollActive) return;

  const controller = new AbortController();
  pollAbortController = controller;
  pollActive = true;
  pollLoopPromise = runPollLoop(token, controller).finally(() => {
    if (pollAbortController === controller) {
      pollActive = false;
      pollAbortController = null;
    }
  });
}

export async function stopTelegramBot(): Promise<void> {
  pollActive = false;
  if (pollAbortController) {
    pollAbortController.abort();
    pollAbortController = null;
  }
  if (pollLoopPromise) {
    await pollLoopPromise.catch(() => {});
    pollLoopPromise = null;
  }
}

export async function restartTelegramBot(): Promise<void> {
  await stopTelegramBot();
  startTelegramBotIfConfigured();
}
