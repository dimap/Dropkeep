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
const SETTING_USER_LANGS_KEY = 'telegram_user_langs';

export type BotLang = 'ru' | 'en';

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
  language_code?: string;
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

function normalizeBotLang(raw?: string | null): BotLang | null {
  if (!raw || typeof raw !== 'string') return null;
  const clean = raw.trim().toLowerCase();
  if (clean === 'ru' || clean.startsWith('ru-') || clean.startsWith('ru_')) return 'ru';
  if (clean === 'en' || clean.startsWith('en-') || clean.startsWith('en_')) return 'en';
  return null;
}

export function detectLangFromTelegramCode(languageCode?: string): BotLang {
  if (!languageCode || typeof languageCode !== 'string') return 'en';
  const clean = languageCode.trim().toLowerCase();
  if (!clean) return 'en';
  if (
    clean.startsWith('ru') ||
    clean.startsWith('uk') ||
    clean.startsWith('be') ||
    clean.startsWith('kk')
  ) {
    return 'ru';
  }
  return 'en';
}

function readUserLangMap(): Record<string, BotLang> {
  const raw = getSetting(SETTING_USER_LANGS_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, BotLang> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string') {
        const norm = normalizeBotLang(v);
        if (norm) out[k] = norm;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function getTelegramUserLang(
  userId?: number,
  chatId?: number,
  languageCode?: string
): BotLang {
  const map = readUserLangMap();
  if (userId !== undefined && Number.isFinite(userId)) {
    const saved = map[String(userId)];
    if (saved) return saved;
  }
  if (chatId !== undefined && Number.isFinite(chatId)) {
    const saved = map[String(chatId)];
    if (saved) return saved;
  }
  return detectLangFromTelegramCode(languageCode);
}

export function setTelegramUserLang(lang: BotLang, userId?: number, chatId?: number): void {
  const map = readUserLangMap();
  if (userId !== undefined && Number.isFinite(userId)) {
    delete map[String(userId)];
    map[String(userId)] = lang;
  }
  if (chatId !== undefined && Number.isFinite(chatId)) {
    delete map[String(chatId)];
    map[String(chatId)] = lang;
  }
  const entries = Object.entries(map);
  const trimmed = entries.length > 500 ? Object.fromEntries(entries.slice(-500)) : map;
  setSetting(SETTING_USER_LANGS_KEY, JSON.stringify(trimmed));
}

function bt(lang: BotLang, ru: string, en: string): string {
  return lang === 'en' ? en : ru;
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

export function generateTelegramPairingCode(lang: BotLang = 'ru'): { code: string; expiresAt: string } {
  const { token } = getEffectiveTokenConfig();
  if (!token) {
    throw new Error(bt(lang, 'Сначала сохраните токен Telegram-бота', 'Save your Telegram bot token first'));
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
  lang?: BotLang;
}): Promise<TelegramBotStatus> {
  const envToken = getEnvToken();
  const lang: BotLang = input.lang === 'en' ? 'en' : 'ru';

  if (input.clearToken) {
    if (envToken) {
      throw new Error(bt(lang, 'Токен задан через переменную окружения TELEGRAM_BOT_TOKEN', 'Token is configured via the TELEGRAM_BOT_TOKEN environment variable'));
    }
    deleteSetting(SETTING_TOKEN_KEY);
    deleteSetting(SETTING_ENABLED_KEY);
    botIdentity = { username: '', name: '' };
    lastError = '';
  } else if (typeof input.token === 'string' && input.token.trim()) {
    if (envToken) {
      throw new Error(bt(lang, 'Токен задан через переменную окружения TELEGRAM_BOT_TOKEN', 'Token is configured via the TELEGRAM_BOT_TOKEN environment variable'));
    }
    const cleanToken = input.token.trim();
    if (!BOT_TOKEN_RE.test(cleanToken)) {
      throw new Error(
        bt(
          lang,
          'Некорректный формат токена (ожидается строка от @BotFather вида 123456789:ABC...)',
          'Invalid token format (expected a @BotFather token like 123456789:ABC...)'
        )
      );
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

export async function testTelegramBotConnection(lang: BotLang = 'ru'): Promise<{
  ok: boolean;
  username: string;
  name: string;
}> {
  const { token } = getEffectiveTokenConfig();
  if (!token) {
    throw new Error(bt(lang, 'Токен Telegram-бота не настроен', 'Telegram bot token is not configured'));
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

export function getMainMenuKeyboard(lang: BotLang) {
  return {
    keyboard:
      lang === 'en'
        ? [
            [{ text: '📚 Recent' }, { text: '⭐ Favorites' }, { text: '🔍 Search' }],
            [{ text: '📁 Collections' }, { text: '🏷 Tags' }, { text: '📊 Stats' }],
          ]
        : [
            [{ text: '📚 Последние' }, { text: '⭐ Избранное' }, { text: '🔍 Поиск' }],
            [{ text: '📁 Коллекции' }, { text: '🏷 Теги' }, { text: '📊 Статистика' }],
          ],
    resize_keyboard: true,
    is_persistent: true,
  };
}

export function buildLanguagePickerResponse(currentLang: BotLang): {
  text: string;
  keyboard: InlineButton[][];
} {
  return {
    text: bt(
      currentLang,
      '🌐 <b>Язык бота:</b> выберите Русский или English.\nВы также можете использовать <code>/lang ru</code> или <code>/lang en</code>.',
      '🌐 <b>Bot language:</b> choose Russian or English.\nYou can also run <code>/lang ru</code> or <code>/lang en</code>.'
    ),
    keyboard: [
      [
        {
          text: `${currentLang === 'ru' ? '✓ ' : ''}🇷🇺 Русский`,
          callback_data: 'lang:ru',
        },
        {
          text: `${currentLang === 'en' ? '✓ ' : ''}🇬🇧 English`,
          callback_data: 'lang:en',
        },
      ],
    ],
  };
}

export function buildHelpText(lang: BotLang): string {
  if (lang === 'en') {
    return [
      '👋 <b>Dropkeep is ready!</b>',
      '',
      '<b>How to add a bookmark:</b>',
      '• Send or forward any link — you can include <code>#tags</code> and a note in the same message.',
      '• Send plain text or <code>/note Text</code> to create a note.',
      '',
      '<b>Browse and search:</b>',
      '• /list — recent bookmarks',
      '• /fav — favorites',
      '• /search &lt;query&gt; — search (supports <code>#tags</code>, <code>domain:</code>, <code>is:youtube</code>, <code>is:github</code>)',
      '• /collections — folders and collections',
      '• /tags — tags',
      '• /stats — library stats',
      '• /lang — switch bot language (RU / EN)',
    ].join('\n');
  }
  return [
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
    '• /lang — сменить язык бота (RU / EN)',
  ].join('\n');
}

async function sendTelegramMessage(
  token: string,
  chatId: number,
  text: string,
  options?: {
    inlineKeyboard?: InlineButton[][];
    replyKeyboard?: boolean;
    lang?: BotLang;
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
    payload.reply_markup = getMainMenuKeyboard(options.lang || 'ru');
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

function formatBookmarkSummaryLine(
  bm: BookmarkRecord,
  index: number,
  colMap: Map<string, string>,
  lang: BotLang = 'ru'
): string {
  const icon = getTypeEmoji(bm.type);
  const favStar = bm.is_favorite ? ' ⭐' : '';
  const title = escapeHtml(
    truncateText(bm.title || bm.domain || bt(lang, 'Без названия', 'Untitled'), 95)
  );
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

export function buildBookmarkListResponse(
  ctx: ListContext,
  lang: BotLang = 'ru'
): {
  text: string;
  keyboard: InlineButton[][];
} {
  const collections = listCollections();
  const colMap = new Map(collections.map((c) => [c.id, c.title]));

  let heading = bt(lang, '📚 <b>Последние закладки</b>', '📚 <b>Recent bookmarks</b>');
  let items: BookmarkRecord[] = [];
  let pageCallbackPrefix = 'l:r';

  if (ctx.kind === 'fav') {
    heading = bt(lang, '⭐ <b>Избранные закладки</b>', '⭐ <b>Favorite bookmarks</b>');
    items = listBookmarks({ scope: 'favorites', sort: 'newest', includeContent: false });
    pageCallbackPrefix = 'l:f';
  } else if (ctx.kind === 'search') {
    const q = (ctx.query || '').trim();
    heading = `${bt(lang, '🔍 <b>Поиск:</b>', '🔍 <b>Search:</b>')} <code>${escapeHtml(q)}</code>`;
    items = listBookmarks({ scope: 'all', search: q, sort: 'newest', includeContent: false });
    const token = shortTokenForString('sq', q, searchQueryCache);
    pageCallbackPrefix = `l:s:${token}`;
  } else if (ctx.kind === 'col' && ctx.collectionId) {
    const colTitle = colMap.get(ctx.collectionId) || bt(lang, 'Коллекция', 'Collection');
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
        ? `${heading}\n\n${bt(
            lang,
            'Ничего не найдено. Попробуйте другой запрос, #тег или оператор вроде <code>is:youtube</code>.',
            'Nothing found. Try another query, #tag, or operator like <code>is:youtube</code>.'
          )}`
        : `${heading}\n\n${bt(lang, 'Пока здесь пусто.', 'Nothing here yet.')}`;
    return { text: emptyText, keyboard: [] };
  }

  const totalPages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const page = Math.max(0, Math.min(totalPages - 1, ctx.page));
  const slice = items.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  const headerLine = bt(
    lang,
    `${heading} · <i>${items.length} шт.</i> (стр. ${page + 1}/${totalPages})`,
    `${heading} · <i>${items.length} items</i> (page ${page + 1}/${totalPages})`
  );
  const bodyLines = slice.map((bm, idx) =>
    formatBookmarkSummaryLine(bm, page * PAGE_SIZE + idx + 1, colMap, lang)
  );

  const keyboard: InlineButton[][] = [];
  // Per-item detail buttons (2 per row for clean mobile touch targets)
  const itemButtons: InlineButton[] = slice.map((bm, idx) => ({
    text: `${page * PAGE_SIZE + idx + 1}. ${truncateText(bm.title || bm.domain || bt(lang, 'Запись', 'Item'), 22)}`,
    callback_data: `v:${bm.id}`,
  }));
  for (let i = 0; i < itemButtons.length; i += 2) {
    keyboard.push(itemButtons.slice(i, i + 2));
  }

  if (totalPages > 1) {
    const navRow: InlineButton[] = [];
    if (page > 0) {
      navRow.push({
        text: bt(lang, '⬅️ Назад', '⬅️ Prev'),
        callback_data: `${pageCallbackPrefix}:${page - 1}`,
      });
    }
    navRow.push({ text: `${page + 1} / ${totalPages}`, callback_data: 'noop' });
    if (page + 1 < totalPages) {
      navRow.push({
        text: bt(lang, '➡️ Далее', '➡️ Next'),
        callback_data: `${pageCallbackPrefix}:${page + 1}`,
      });
    }
    keyboard.push(navRow);
  }

  return {
    text: `${headerLine}\n\n${bodyLines.join('\n\n')}`,
    keyboard,
  };
}

export function buildBookmarkDetailResponse(
  bm: BookmarkRecord,
  options?: { backCallback?: string; headerPrefix?: string; lang?: BotLang }
): { text: string; keyboard: InlineButton[][] } {
  const lang: BotLang = options?.lang || 'ru';
  const collections = listCollections();
  const colMap = new Map(collections.map((c) => [c.id, c.title]));
  const icon = getTypeEmoji(bm.type);
  const lines: string[] = [];

  if (options?.headerPrefix) {
    lines.push(options.headerPrefix, '');
  }

  lines.push(
    `${icon} <b>${escapeHtml(bm.title || bm.domain || bt(lang, 'Без названия', 'Untitled'))}</b>${bm.is_favorite ? ' ⭐' : ''}`
  );

  const meta: string[] = [];
  if (bm.domain) meta.push(escapeHtml(bm.domain));
  if (bm.collection_id && colMap.has(bm.collection_id)) {
    meta.push(`📁 ${escapeHtml(colMap.get(bm.collection_id)!)}`);
  }
  if (bm.is_trashed) meta.push(bt(lang, '🗑 В корзине', '🗑 In Trash'));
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
      text: bm.is_favorite
        ? bt(lang, '★ В избранном', '★ Favorited')
        : bt(lang, '⭐ В избранное', '⭐ Favorite'),
      callback_data: `f:${bm.id}`,
    },
    {
      text: bt(lang, '📁 Папка', '📁 Folder'),
      callback_data: `pc:${bm.id}`,
    },
  ];
  if (bm.is_trashed) {
    row1.push({ text: bt(lang, '↩️ Вернуть', '↩️ Restore'), callback_data: `rs:${bm.id}` });
  } else {
    row1.push({ text: bt(lang, '🗑 В корзину', '🗑 Trash'), callback_data: `tr:${bm.id}` });
  }
  keyboard.push(row1);

  const row2: InlineButton[] = [];
  if (isHttpUrl(bm.url)) {
    row2.push({ text: bt(lang, '↗️ Открыть ссылку', '↗️ Open link'), url: bm.url });
  }
  if (options?.backCallback) {
    row2.push({ text: bt(lang, '⬅️ К списку', '⬅️ Back to list'), callback_data: options.backCallback });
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
  extra: { tags?: string[]; note?: string; lang?: BotLang }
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
          lang: extra.lang || 'ru',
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
  lang: BotLang,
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
        headerPrefix: bt(
          lang,
          'ℹ️ <b>Эта ссылка уже сохранена в Dropkeep</b>',
          'ℹ️ <b>This link is already saved in Dropkeep</b>'
        ),
        lang,
      });
      detail.keyboard.push([
        {
          text: bt(lang, '➕ Сохранить ещё одну копию', '➕ Save another copy'),
          callback_data: `dup:${dupKey}`,
        },
      ]);
      await sendTelegramMessage(token, chatId, detail.text, { inlineKeyboard: detail.keyboard });
      return true;
    }

    try {
      const created = await createBookmarkFromUrlInput(targetUrl, { tags, note, lang });
      const detail = buildBookmarkDetailResponse(created, {
        headerPrefix: bt(
          lang,
          '✅ <b>Закладка добавлена в Dropkeep</b>',
          '✅ <b>Bookmark added to Dropkeep</b>'
        ),
        lang,
      });
      await sendTelegramMessage(token, chatId, detail.text, { inlineKeyboard: detail.keyboard });
    } catch (err) {
      const msg = err instanceof Error ? err.message : bt(lang, 'Не удалось сохранить ссылку', 'Failed to save link');
      await sendTelegramMessage(token, chatId, `❌ ${escapeHtml(msg)}`);
    }
    return true;
  }

  // Batch save 2..5 URLs from a single message
  const results: string[] = [];
  for (const u of urls) {
    try {
      const created = await createBookmarkFromUrlInput(u, { tags, note: '', lang });
      const label = escapeHtml(truncateText(created.title, 70));
      results.push(
        isHttpUrl(created.url)
          ? `• <a href="${escapeHtml(created.url)}">${label}</a>`
          : `• <b>${label}</b>`
      );
    } catch {
      results.push(`• ❌ ${bt(lang, 'Не удалось сохранить', 'Failed to save')}: ${escapeHtml(u)}`);
    }
  }
  await sendTelegramMessage(
    token,
    chatId,
    `${bt(
      lang,
      `✅ <b>Обработано ссылок (${results.length}):</b>`,
      `✅ <b>Processed links (${results.length}):</b>`
    )}\n\n${results.join('\n')}`
  );
  return true;
}

async function handleShowCollections(
  token: string,
  chatId: number,
  lang: BotLang,
  editMessageId?: number
): Promise<void> {
  const cols = listCollections();
  if (cols.length === 0) {
    const text = bt(
      lang,
      '📁 <b>Коллекции</b>\n\nУ вас пока нет коллекций.',
      '📁 <b>Collections</b>\n\nYou have no collections yet.'
    );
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

  const text = bt(
    lang,
    `📁 <b>Коллекции (${cols.length})</b>\n\nВыберите папку для просмотра закладок:`,
    `📁 <b>Collections (${cols.length})</b>\n\nChoose a folder to browse bookmarks:`
  );
  if (editMessageId) {
    await editTelegramMessage(token, chatId, editMessageId, text, keyboard);
  } else {
    await sendTelegramMessage(token, chatId, text, { inlineKeyboard: keyboard });
  }
}

async function handleShowTags(
  token: string,
  chatId: number,
  lang: BotLang,
  editMessageId?: number
): Promise<void> {
  const tags = listTags();
  if (tags.length === 0) {
    const text = bt(
      lang,
      '🏷 <b>Теги</b>\n\nТеги пока не добавлены.',
      '🏷 <b>Tags</b>\n\nNo tags yet.'
    );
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

  const text = bt(
    lang,
    '🏷 <b>Популярные теги</b>\n\nВыберите тег, чтобы открыть подходящие закладки:',
    '🏷 <b>Popular tags</b>\n\nChoose a tag to view matching bookmarks:'
  );
  if (editMessageId) {
    await editTelegramMessage(token, chatId, editMessageId, text, keyboard);
  } else {
    await sendTelegramMessage(token, chatId, text, { inlineKeyboard: keyboard });
  }
}

async function handleShowStats(token: string, chatId: number, lang: BotLang): Promise<void> {
  const stats = getSmartStats();
  const cols = listCollections();
  const text = (
    lang === 'en'
      ? [
          '📊 <b>Dropkeep Library</b>',
          '',
          `📚 Active total: <b>${stats.all}</b>`,
          `⭐ Favorites: <b>${stats.favorites}</b>`,
          `📥 Unsorted: <b>${stats.unsorted}</b>`,
          `📁 Collections: <b>${cols.length}</b>`,
          `📝 Notes: <b>${stats.notes}</b> · ✅ To-dos: <b>${stats.todos}</b>`,
          `💾 Offline copies: <b>${stats.offline}</b>`,
          stats.github > 0 ? `🐙 GitHub repos: <b>${stats.github}</b>` : '',
          stats.trash > 0 ? `🗑 In Trash: <b>${stats.trash}</b>` : '',
        ]
      : [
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
  )
    .filter(Boolean)
    .join('\n');
  await sendTelegramMessage(token, chatId, text);
}

async function handleIncomingMessage(token: string, msg: TelegramMessage): Promise<void> {
  const chatId = msg.chat.id;
  const userId = msg.from?.id;
  const lang = getTelegramUserLang(userId, chatId, msg.from?.language_code);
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
        (lang === 'en'
          ? [
              '✅ <b>Telegram linked to Dropkeep!</b>',
              '',
              'Now you can:',
              '• Send links (with optional <code>#tags</code> and a note) — I will save them with cover & description.',
              '• Send plain text or <code>/note Text</code> to save a note.',
              '• Browse and search bookmarks using the menu buttons below.',
            ]
          : [
              '✅ <b>Telegram успешно привязан к Dropkeep!</b>',
              '',
              'Теперь вы можете:',
              '• Отправлять ссылки (можно с <code>#тегами</code> и комментарием) — я сохраню их с превью и описанием.',
              '• Отправлять обычный текст или <code>/note Текст</code> — сохраню как заметку.',
              '• Просматривать и искать закладки кнопками меню ниже.',
            ]
        ).join('\n'),
        { replyKeyboard: true, lang }
      );
      return;
    }
    await sendTelegramMessage(
      token,
      chatId,
      bt(
        lang,
        '❌ Неверный или просроченный код привязки. Сгенерируйте новый код в настройках Dropkeep.',
        '❌ Invalid or expired pairing code. Generate a new code in Dropkeep settings.'
      )
    );
    return;
  }

  if (!isAuthorizedUser(userId, chatId)) {
    if (msg.chat.type === 'private' || rawText.startsWith('/')) {
      const displayId = userId ?? chatId;
      await sendTelegramMessage(
        token,
        chatId,
        (lang === 'en'
          ? [
              '🔒 <b>Access to this Dropkeep instance is restricted.</b>',
              '',
              `Your Telegram ID: <code>${escapeHtml(String(displayId))}</code>`,
              '',
              'Add this ID in <b>Settings → Tools → Telegram bot</b> or run <code>/pair CODE</code> with a one-time code from Settings.',
            ]
          : [
              '🔒 <b>Доступ к этому Dropkeep ограничен.</b>',
              '',
              `Ваш Telegram ID: <code>${escapeHtml(String(displayId))}</code>`,
              '',
              'Добавьте этот ID в <b>Настройки → Инструменты → Telegram-бот</b> или введите команду <code>/pair КОД</code> с одноразовым кодом из настроек.',
            ]
        ).join('\n')
      );
    }
    return;
  }

  // /lang [ru|en] command — works for authorized users to switch language anytime
  const langCmdMatch = rawText.match(/^\/lang(?:@[a-zA-Z0-9_]+)?(?:\s+([a-zA-Z_-]+))?$/i);
  if (langCmdMatch) {
    const requested = normalizeBotLang(langCmdMatch[1]);
    if (requested) {
      setTelegramUserLang(requested, userId, chatId);
      await sendTelegramMessage(
        token,
        chatId,
        bt(
          requested,
          '✅ Язык бота переключён на <b>Русский</b>.',
          '✅ Bot language switched to <b>English</b>.'
        ),
        { replyKeyboard: true, lang: requested }
      );
    } else {
      const picker = buildLanguagePickerResponse(lang);
      await sendTelegramMessage(token, chatId, picker.text, { inlineKeyboard: picker.keyboard });
    }
    return;
  }

  // /start and /help
  if (/^\/start(?:@[a-zA-Z0-9_]+)?$/i.test(rawText) || /^\/help(?:@[a-zA-Z0-9_]+)?$/i.test(rawText)) {
    await sendTelegramMessage(token, chatId, buildHelpText(lang), {
      replyKeyboard: true,
      lang,
    });
    return;
  }

  if (/^\/id(?:@[a-zA-Z0-9_]+)?$/i.test(rawText)) {
    await sendTelegramMessage(
      token,
      chatId,
      `${bt(lang, 'Ваш Telegram ID:', 'Your Telegram ID:')} <code>${escapeHtml(String(userId ?? chatId))}</code>`
    );
    return;
  }

  // Handle menu buttons & slash commands (accept both RU and EN keyboard labels)
  if (
    rawText === '📚 Последние' ||
    rawText === '📚 Recent' ||
    /^\/list(?:@[a-zA-Z0-9_]+)?$/i.test(rawText)
  ) {
    awaitingSearchByChat.delete(chatId);
    const ctx: ListContext = { kind: 'recent', page: 0 };
    setBoundedMap(lastListContextByChat, chatId, ctx);
    const res = buildBookmarkListResponse(ctx, lang);
    await sendTelegramMessage(token, chatId, res.text, { inlineKeyboard: res.keyboard });
    return;
  }

  if (
    rawText === '⭐ Избранное' ||
    rawText === '⭐ Favorites' ||
    /^\/fav(?:@[a-zA-Z0-9_]+)?$/i.test(rawText)
  ) {
    awaitingSearchByChat.delete(chatId);
    const ctx: ListContext = { kind: 'fav', page: 0 };
    setBoundedMap(lastListContextByChat, chatId, ctx);
    const res = buildBookmarkListResponse(ctx, lang);
    await sendTelegramMessage(token, chatId, res.text, { inlineKeyboard: res.keyboard });
    return;
  }

  if (
    rawText === '📁 Коллекции' ||
    rawText === '📁 Collections' ||
    /^\/collections(?:@[a-zA-Z0-9_]+)?$/i.test(rawText)
  ) {
    awaitingSearchByChat.delete(chatId);
    await handleShowCollections(token, chatId, lang);
    return;
  }

  if (
    rawText === '🏷 Теги' ||
    rawText === '🏷 Tags' ||
    /^\/tags(?:@[a-zA-Z0-9_]+)?$/i.test(rawText)
  ) {
    awaitingSearchByChat.delete(chatId);
    await handleShowTags(token, chatId, lang);
    return;
  }

  if (
    rawText === '📊 Статистика' ||
    rawText === '📊 Stats' ||
    /^\/stats(?:@[a-zA-Z0-9_]+)?$/i.test(rawText)
  ) {
    awaitingSearchByChat.delete(chatId);
    await handleShowStats(token, chatId, lang);
    return;
  }

  if (
    rawText === '🔍 Поиск' ||
    rawText === '🔍 Search' ||
    /^\/search(?:@[a-zA-Z0-9_]+)?$/i.test(rawText) ||
    /^\/s(?:@[a-zA-Z0-9_]+)?$/i.test(rawText)
  ) {
    setBoundedMap(awaitingSearchByChat, chatId, Date.now());
    await sendTelegramMessage(
      token,
      chatId,
      bt(
        lang,
        '🔍 Отправьте поисковый запрос (слово, <code>#тег</code>, <code>domain:github.com</code> или <code>is:youtube</code>):',
        '🔍 Send a search query (keyword, <code>#tag</code>, <code>domain:github.com</code>, or <code>is:youtube</code>):'
      )
    );
    return;
  }

  const searchWithArg = rawText.match(/^\/(?:search|s)(?:@[a-zA-Z0-9_]+)?\s+([\s\S]+)$/i);
  if (searchWithArg) {
    awaitingSearchByChat.delete(chatId);
    const ctx: ListContext = { kind: 'search', query: searchWithArg[1].trim(), page: 0 };
    setBoundedMap(lastListContextByChat, chatId, ctx);
    const res = buildBookmarkListResponse(ctx, lang);
    await sendTelegramMessage(token, chatId, res.text, { inlineKeyboard: res.keyboard });
    return;
  }

  // If user clicked "🔍 Поиск" / "🔍 Search" recently and sent a non-URL text query
  const searchPromptAt = awaitingSearchByChat.get(chatId);
  if (searchPromptAt && Date.now() - searchPromptAt < 3 * 60 * 1000 && !rawText.startsWith('/')) {
    const { urls } = extractUrlsAndMetaFromText(rawText, entities);
    if (urls.length === 0) {
      awaitingSearchByChat.delete(chatId);
      const ctx: ListContext = { kind: 'search', query: rawText, page: 0 };
      setBoundedMap(lastListContextByChat, chatId, ctx);
      const res = buildBookmarkListResponse(ctx, lang);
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
        bt(
          lang,
          '📝 Укажите текст заметки после команды, например:\n<code>/note Идея для проекта #идеи</code>',
          '📝 Provide note text after the command, e.g.:\n<code>/note Project idea #ideas</code>'
        )
      );
      return;
    }
    const { tags, note } = extractUrlsAndMetaFromText(noteRaw);
    const finalNote = note || noteRaw;
    const firstLine = finalNote.split(/\r?\n/)[0]?.trim() || bt(lang, 'Заметка из Telegram', 'Telegram note');
    const created = createBookmark({
      type: 'note',
      title: firstLine.slice(0, 80),
      note: finalNote,
      tags,
    });
    const detail = buildBookmarkDetailResponse(created, {
      headerPrefix: bt(
        lang,
        '📝 <b>Заметка сохранена в Dropkeep</b>',
        '📝 <b>Note saved to Dropkeep</b>'
      ),
      lang,
    });
    await sendTelegramMessage(token, chatId, detail.text, { inlineKeyboard: detail.keyboard });
    return;
  }

  // Save URLs (both /add <url> and direct URL messages / forwards)
  const handledUrls = await handleSaveUrlsMessage(token, chatId, rawText, lang, entities);
  if (handledUrls) return;

  if (rawText.startsWith('/')) {
    await sendTelegramMessage(
      token,
      chatId,
      bt(
        lang,
        'Неизвестная команда. Нажмите /help, чтобы увидеть список команд.',
        'Unknown command. Tap /help to see the list of commands.'
      )
    );
    return;
  }

  // Fallback: plain text message -> save as a note
  const { tags, note } = extractUrlsAndMetaFromText(rawText);
  const finalNote = note || rawText;
  const firstLine = finalNote.split(/\r?\n/)[0]?.trim() || bt(lang, 'Заметка из Telegram', 'Telegram note');
  const created = createBookmark({
    type: 'note',
    title: firstLine.slice(0, 80),
    note: finalNote,
    tags,
  });
  const detail = buildBookmarkDetailResponse(created, {
    headerPrefix: bt(
      lang,
      '📝 <b>Сохранено как заметка</b>',
      '📝 <b>Saved as a note</b>'
    ),
    lang,
  });
  await sendTelegramMessage(token, chatId, detail.text, { inlineKeyboard: detail.keyboard });
}

async function handleCallbackQuery(token: string, cq: TelegramCallbackQuery): Promise<void> {
  const data = cq.data || '';
  const msg = cq.message;
  const chatId = msg?.chat.id;
  const userId = cq.from.id;
  const lang = getTelegramUserLang(userId, chatId, cq.from.language_code);

  const answer = (text?: string, showAlert = false) =>
    callTelegramApi(token, 'answerCallbackQuery', {
      callback_query_id: cq.id,
      text,
      show_alert: showAlert,
    }).catch(() => {});

  if (!isAuthorizedUser(userId, chatId)) {
    await answer(bt(lang, 'Нет доступа к этому Dropkeep', 'No access to this Dropkeep'), true);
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

  // Switch bot language: lang:ru | lang:en
  if (data.startsWith('lang:')) {
    const requested = normalizeBotLang(data.slice(5));
    if (!requested) {
      await answer();
      return;
    }
    setTelegramUserLang(requested, userId, chatId);
    const picker = buildLanguagePickerResponse(requested);
    await editTelegramMessage(token, chatId, msg.message_id, picker.text, picker.keyboard);
    await answer(
      bt(
        requested,
        'Язык переключён на Русский',
        'Language switched to English'
      )
    );
    await sendTelegramMessage(
      token,
      chatId,
      bt(
        requested,
        '✅ Меню обновлено (<b>Русский</b>).',
        '✅ Menu updated (<b>English</b>).'
      ),
      { replyKeyboard: true, lang: requested }
    );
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
        await answer(
          bt(lang, 'Поисковый запрос устарел — отправьте /search заново', 'Search session expired — run /search again'),
          true
        );
        return;
      }
      ctx = { kind: 'search', query: q, page: Number.parseInt(parts[3] || '0', 10) || 0 };
    } else if (kindCode === 't') {
      const tag = tagNameCache.get(`tg:${parts[2] || ''}`);
      if (!tag) {
        await answer(
          bt(lang, 'Фильтр устарел — выберите тег из /tags заново', 'Filter expired — pick a tag from /tags again'),
          true
        );
        return;
      }
      ctx = { kind: 'tag', tag, page: Number.parseInt(parts[3] || '0', 10) || 0 };
    } else {
      ctx = { kind: 'recent', page: Number.parseInt(parts[2] || '0', 10) || 0 };
    }
    setBoundedMap(lastListContextByChat, chatId, ctx);
    const res = buildBookmarkListResponse(ctx, lang);
    await editTelegramMessage(token, chatId, msg.message_id, res.text, res.keyboard);
    await answer();
    return;
  }

  // View bookmark detail: v:<id>
  if (data.startsWith('v:')) {
    const bm = getBookmarkById(data.slice(2));
    if (!bm) {
      await answer(bt(lang, 'Закладка не найдена', 'Bookmark not found'), true);
      return;
    }
    const detail = buildBookmarkDetailResponse(bm, { backCallback: getBackCallback(), lang });
    await editTelegramMessage(token, chatId, msg.message_id, detail.text, detail.keyboard);
    await answer();
    return;
  }

  // Toggle favorite: f:<id>
  if (data.startsWith('f:')) {
    const id = data.slice(2);
    const bm = getBookmarkById(id);
    if (!bm) {
      await answer(bt(lang, 'Закладка не найдена', 'Bookmark not found'), true);
      return;
    }
    const updated = updateBookmark(id, { is_favorite: !bm.is_favorite });
    if (updated) {
      const detail = buildBookmarkDetailResponse(updated, { backCallback: getBackCallback(), lang });
      await editTelegramMessage(token, chatId, msg.message_id, detail.text, detail.keyboard);
      await answer(
        updated.is_favorite
          ? bt(lang, 'Добавлено в избранное ⭐', 'Added to Favorites ⭐')
          : bt(lang, 'Убрано из избранного', 'Removed from Favorites')
      );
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
      await answer(bt(lang, 'Закладка не найдена', 'Bookmark not found'), true);
      return;
    }
    const detail = buildBookmarkDetailResponse(updated, { backCallback: getBackCallback(), lang });
    await editTelegramMessage(token, chatId, msg.message_id, detail.text, detail.keyboard);
    await answer(bt(lang, 'Перемещено в корзину', 'Moved to Trash'));
    return;
  }

  // Restore from trash: rs:<id>
  if (data.startsWith('rs:')) {
    const id = data.slice(3);
    const updated = updateBookmark(id, { is_trashed: false });
    if (!updated) {
      await answer(bt(lang, 'Закладка не найдена', 'Bookmark not found'), true);
      return;
    }
    const detail = buildBookmarkDetailResponse(updated, { backCallback: getBackCallback(), lang });
    await editTelegramMessage(token, chatId, msg.message_id, detail.text, detail.keyboard);
    await answer(bt(lang, 'Восстановлено из корзины', 'Restored from Trash'));
    return;
  }

  // Pick collection for bookmark: pc:<id>
  if (data.startsWith('pc:')) {
    const id = data.slice(3);
    const bm = getBookmarkById(id);
    if (!bm) {
      await answer(bt(lang, 'Закладка не найдена', 'Bookmark not found'), true);
      return;
    }
    const cols = listCollections();
    const byId = new Map(cols.map((c) => [c.id, c]));
    const bmKey = crypto.createHash('sha1').update(id).digest('base64url').slice(0, 10);
    setBoundedMap(pendingDuplicateUrlCache, `bm:${bmKey}`, { url: id, tags: [], note: '' });

    const keyboard: InlineButton[][] = [
      [
        {
          text: bt(lang, '📥 Несортированные (без папки)', '📥 Unsorted (no folder)'),
          callback_data: `mv:${bmKey}:none`,
        },
      ],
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
    keyboard.push([{ text: bt(lang, '⬅️ Отмена', '⬅️ Cancel'), callback_data: `v:${bm.id}` }]);

    await editTelegramMessage(
      token,
      chatId,
      msg.message_id,
      `📁 <b>${bt(lang, 'Выберите папку для закладки:', 'Choose a folder for this bookmark:')}</b>\n\n<i>${escapeHtml(truncateText(bm.title, 100))}</i>`,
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
      await answer(bt(lang, 'Сессия выбора папки устарела', 'Folder selection session expired'), true);
      return;
    }
    let nextCollectionId: string | null = null;
    if (target !== 'none') {
      const idx = Number.parseInt(target || '-1', 10);
      const cols = listCollections();
      if (!Number.isFinite(idx) || idx < 0 || idx >= cols.length) {
        await answer(bt(lang, 'Папка не найдена', 'Folder not found'), true);
        return;
      }
      nextCollectionId = cols[idx].id;
    }
    const updated = updateBookmark(rec.url, { collection_id: nextCollectionId });
    if (!updated) {
      await answer(bt(lang, 'Закладка не найдена', 'Bookmark not found'), true);
      return;
    }
    const detail = buildBookmarkDetailResponse(updated, { backCallback: getBackCallback(), lang });
    await editTelegramMessage(token, chatId, msg.message_id, detail.text, detail.keyboard);
    await answer(
      nextCollectionId
        ? bt(lang, 'Перенесено в папку 📁', 'Moved to folder 📁')
        : bt(lang, 'Перенесено в «Несортированные»', 'Moved to "Unsorted"')
    );
    return;
  }

  // Force save duplicate URL: dup:<key>
  if (data.startsWith('dup:')) {
    const key = data.slice(4);
    const rec = pendingDuplicateUrlCache.get(key);
    if (!rec) {
      await answer(bt(lang, 'Ссылка устарела — отправьте её снова', 'Link expired — send it again'), true);
      return;
    }
    pendingDuplicateUrlCache.delete(key);
    await answer(bt(lang, 'Сохраняю копию...', 'Saving copy...'));
    try {
      const created = await createBookmarkFromUrlInput(rec.url, {
        tags: rec.tags,
        note: rec.note,
        lang,
      });
      const detail = buildBookmarkDetailResponse(created, {
        headerPrefix: bt(
          lang,
          '✅ <b>Копия закладки сохранена</b>',
          '✅ <b>Bookmark copy saved</b>'
        ),
        lang,
      });
      await sendTelegramMessage(token, chatId, detail.text, { inlineKeyboard: detail.keyboard });
    } catch (err) {
      await sendTelegramMessage(
        token,
        chatId,
        `❌ ${escapeHtml(err instanceof Error ? err.message : bt(lang, 'Ошибка сохранения', 'Save error'))}`
      );
    }
    return;
  }

  if (data === 'cols') {
    await handleShowCollections(token, chatId, lang, msg.message_id);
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

const BOT_COMMANDS_RU = [
  { command: 'list', description: 'Последние закладки' },
  { command: 'fav', description: 'Избранные закладки' },
  { command: 'search', description: 'Поиск по закладкам' },
  { command: 'collections', description: 'Коллекции (папки)' },
  { command: 'tags', description: 'Популярные теги' },
  { command: 'note', description: 'Добавить заметку' },
  { command: 'stats', description: 'Статистика библиотеки' },
  { command: 'lang', description: 'Сменить язык (RU / EN)' },
  { command: 'help', description: 'Справка по командам' },
];

const BOT_COMMANDS_EN = [
  { command: 'list', description: 'Recent bookmarks' },
  { command: 'fav', description: 'Favorite bookmarks' },
  { command: 'search', description: 'Search bookmarks' },
  { command: 'collections', description: 'Collections (folders)' },
  { command: 'tags', description: 'Popular tags' },
  { command: 'note', description: 'Create a note' },
  { command: 'stats', description: 'Library statistics' },
  { command: 'lang', description: 'Switch language (RU / EN)' },
  { command: 'help', description: 'Command help' },
];

async function syncBotCommands(token: string): Promise<void> {
  await callTelegramApi(token, 'setMyCommands', {
    commands: BOT_COMMANDS_EN,
  }).catch(() => {});
  await callTelegramApi(token, 'setMyCommands', {
    commands: BOT_COMMANDS_EN,
    language_code: 'en',
  }).catch(() => {});
  await callTelegramApi(token, 'setMyCommands', {
    commands: BOT_COMMANDS_RU,
    language_code: 'ru',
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
