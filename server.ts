import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import {
  getAiStatus,
  smartSearchBookmarksWithAi,
  suggestBookmarkEnrichment,
  suggestTagsWithAi,
  summarizeBookmarkWithAi,
  summarizeYouTubeExcerptWithAi,
  testAiConnection,
} from './server/ai.ts';
import {
  API_TOKEN_PREFIX,
  apiCorsMiddleware,
  checkLoginRateLimit,
  clearDbPassword,
  clearLoginFailures,
  clearSessionCookie,
  createApiToken,
  createSessionToken,
  extractAuthFromRequest,
  getAuthConfig,
  getClientIp,
  getCorsSettings,
  recordFailedLogin,
  requireAuthMiddleware,
  requireWebSessionMiddleware,
  saveDbCorsOrigins,
  setDbPassword,
  setSessionCookie,
  verifyApiToken,
  verifyAuthToken,
  verifyMasterPassword,
} from './server/auth.ts';
import {
  addHighlight,
  bulkUpdateBookmarks,
  clearBookmarkSnapshot,
  clearBookmarkVideo,
  createBookmark,
  createCollection,
  deleteAllBookmarks,
  deleteApiToken,
  deleteBookmarkPermanent,
  deleteCollection,
  deleteHighlight,
  deleteTag,
  emptyTrash,
  ensureCollectionPath,
  ensureGitHubRepoRow,
  getBookmarkById,
  getGitHubFeed,
  getGitHubRepoRow,
  getSmartStats,
  listApiTokens,
  listBookmarks,
  listCollections,
  listTags,
  listTrackedGitHubRepos,
  markAllGitHubReleasesRead,
  markGitHubReleaseRead,
  renameTag,
  updateBookmark,
  updateBookmarkAiSummary,
  updateBookmarkLinkCheck,
  updateBookmarkSnapshot,
  updateBookmarkVideo,
  updateCollection,
  updateGitHubRepoSyncState,
  upsertGitHubReleases,
  upsertGitHubRepoMeta,
} from './server/db.ts';
import { buildExtensionZipBuffer } from './server/extensionZip.ts';
import {
  fetchGitHubReleasesForRepo,
  fetchGitHubRepoMeta,
  isGitHubTokenConfigured,
  parseGitHubRepoUrl,
  type ParsedGitHubRepo,
} from './server/github.ts';
import {
  exportBookmarksCsv,
  exportNetscapeHtml,
  parseBookmarksCsv,
  parseNetscapeHtml,
} from './server/importExport.ts';
import { checkBookmarkAvailability } from './server/linkChecker.ts';
import {
  isGoogleKeepNoteJson,
  parseGoogleKeepNote,
  parseMarkdownOrTextNote,
  parseNotesZipArchive,
} from './server/notesImport.ts';
import { formatScrapeError, getScraperProxyInfo, scrapeUrlMetadata } from './server/scraper.ts';
import {
  fetchYouTubeVideoDetails,
  isYouTubeUrl,
  scrapeYouTubeMetadata,
} from './server/youtube.ts';
import {
  captureCoverScreenshot,
  captureCoverScreenshotWithReason,
  getCoverScreenshotPath,
  isBrowserConfigured,
  removeCoverScreenshotByUrl,
  saveUploadedCoverImage,
} from './server/screenshot.ts';
import {
  checkGotenbergHealth,
  fetchProxiedBookmarkContent,
  generateBookmarkPdfSnapshot,
  getSnapshotFileInfo,
  removeSnapshotFile,
  renderProxyErrorHtml,
} from './server/snapshot.ts';
import {
  generateTelegramPairingCode,
  getTelegramBotStatus,
  saveTelegramBotConfig,
  startTelegramBotIfConfigured,
  stopTelegramBot,
  testTelegramBotConnection,
} from './server/telegram.ts';
import type {
  BookmarkType,
  CardColor,
  GitHubSyncStatus,
  HighlightColor,
  TodoItem,
} from './server/types.ts';
import {
  checkYtDlpAvailability,
  getSubtitleFileInfo,
  getVideoDownloadJob,
  getVideoFileInfo,
  removeVideoFiles,
  startYouTubeDownloadJob,
} from './server/videoArchive.ts';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

function getRequestLang(req: express.Request): 'ru' | 'en' {
  const q = typeof req.query?.lang === 'string' ? req.query.lang.trim().toLowerCase() : '';
  if (q === 'en') return 'en';
  if (q === 'ru') return 'ru';
  const hdr = req.get('x-dropkeep-lang')?.trim().toLowerCase() || '';
  if (hdr.startsWith('en')) return 'en';
  if (hdr.startsWith('ru')) return 'ru';
  const acceptLang = req.get('accept-language')?.trim().toLowerCase() || '';
  if (acceptLang) {
    for (const part of acceptLang.split(',')) {
      const tag = part.split(';')[0]?.trim() || '';
      if (!tag) continue;
      if (
        tag.startsWith('ru') ||
        tag.startsWith('uk') ||
        tag.startsWith('be') ||
        tag.startsWith('kk')
      ) {
        return 'ru';
      }
      if (tag.startsWith('en')) {
        return 'en';
      }
    }
  }
  return 'en';
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });
  app.use(express.json({ limit: '10mb' }));

  app.use('/api', apiCorsMiddleware);

  // --- Healthcheck (used by Docker HEALTHCHECK) ---
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'dropkeep', timestamp: new Date().toISOString() });
  });

  // --- Auth Routes ---
  app.get('/api/auth/status', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const config = getAuthConfig();
    const { token, via } = extractAuthFromRequest(req);

    if (!config.enabled) {
      if (via === 'bearer' && token.startsWith(API_TOKEN_PREFIX)) {
        const valid = Boolean(verifyApiToken(token));
        res.json({
          authEnabled: false,
          authenticated: valid,
          source: 'none',
          authKind: valid ? 'api_token' : 'none',
        });
        return;
      }
      res.json({ authEnabled: false, authenticated: true, source: 'none', authKind: 'open' });
      return;
    }

    const kind = verifyAuthToken(token);
    const authenticated = kind === 'session' || (kind === 'api_token' && via === 'bearer');
    res.json({
      authEnabled: true,
      authenticated,
      source: config.source,
      authKind: authenticated ? kind : 'none',
    });
  });

  app.post('/api/auth/login', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const config = getAuthConfig();
    if (!config.enabled) {
      res.json({ token: '', authEnabled: false });
      return;
    }
    const clientIp = getClientIp(req);
    const limit = checkLoginRateLimit(clientIp);
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSec));
      res.status(429).json({
        error: 'Слишком много неудачных попыток входа. Повторите попытку позже.',
      });
      return;
    }

    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!verifyMasterPassword(password)) {
      recordFailedLogin(clientIp);
      res.status(401).json({ error: 'Неверный пароль' });
      return;
    }

    clearLoginFailures(clientIp);
    const token = createSessionToken();
    setSessionCookie(req, res, token);
    res.json({ token, authEnabled: true });
  });

  // Protect all remaining /api/* routes when password protection is enabled
  app.use('/api', requireAuthMiddleware);

  // --- Lightweight Local Cover Screenshots & Uploaded Note Images (authenticated, UUID filenames, path-confined) ---
  app.get('/api/covers/:filename', (req, res) => {
    const resolved = getCoverScreenshotPath(req.params.filename);
    if (!resolved) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', resolved.contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=604800, immutable');
    fs.createReadStream(resolved.filePath).pipe(res);
  });

  app.post('/api/uploads/image', (req, res) => {
    try {
      const dataUrl = typeof req.body?.dataUrl === 'string' ? req.body.dataUrl : '';
      const url = saveUploadedCoverImage(dataUrl);
      res.status(201).json({ url });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Не удалось загрузить изображение',
      });
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.post('/api/auth/password', requireWebSessionMiddleware, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const config = getAuthConfig();
    if (config.source === 'env') {
      res.status(400).json({
        error: 'Пароль задан через переменную окружения APP_PASSWORD. Измените её в docker-compose.yml или .env.',
      });
      return;
    }

    const action = req.body?.action;
    if (action === 'disable') {
      clearDbPassword();
      clearSessionCookie(req, res);
      res.json({ authEnabled: false, source: 'none' });
      return;
    }

    const newPassword = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
    if (newPassword.length < 6) {
      res.status(400).json({ error: 'Пароль должен содержать минимум 6 символов' });
      return;
    }

    setDbPassword(newPassword);
    const token = createSessionToken();
    setSessionCookie(req, res, token);
    res.json({ authEnabled: true, source: 'db', token });
  });

  // --- Persistent API Tokens (for browser extensions, Android apps, scripts) ---
  app.get('/api/auth/tokens', requireWebSessionMiddleware, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ tokens: listApiTokens() });
  });

  app.post('/api/auth/tokens', requireWebSessionMiddleware, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      if (!name) {
        res.status(400).json({ error: 'Укажите название токена (например: Chrome-расширение)' });
        return;
      }
      const created = createApiToken(name);
      res.status(201).json(created);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Не удалось создать API-токен',
      });
    }
  });

  app.delete('/api/auth/tokens/:id', requireWebSessionMiddleware, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const deleted = deleteApiToken(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Токен не найден' });
      return;
    }
    res.json({ deleted: true });
  });

  // --- CORS Allowed Origins for External Web Clients ---
  app.get('/api/auth/cors', requireWebSessionMiddleware, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(getCorsSettings());
  });

  app.post('/api/auth/cors', requireWebSessionMiddleware, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const rawOrigins = Array.isArray(req.body?.origins)
        ? req.body.origins.filter((item: unknown): item is string => typeof item === 'string')
        : [];
      saveDbCorsOrigins(rawOrigins);
      res.json(getCorsSettings());
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Не удалось сохранить список источников',
      });
    }
  });

  // --- Bootstrap / Sidebar Data ---
  app.get('/api/workspace', async (_req, res) => {
    const baseStats = getSmartStats();
    const [pdfEngineStatus, ytStatus] = await Promise.all([
      checkGotenbergHealth(),
      checkYtDlpAvailability(),
    ]);
    res.json({
      collections: listCollections(),
      tags: listTags(),
      stats: {
        ...baseStats,
        ytDlpAvailable: ytStatus.available,
        pdfEngine: pdfEngineStatus === 'chromium' ? 'chromium' : 'builtin',
        pdfEngineStatus,
        scraperProxy: getScraperProxyInfo(),
      },
      aiConfigured: getAiStatus().configured,
      githubTokenConfigured: isGitHubTokenConfigured(),
    });
  });

  // --- Collections ---
  app.get('/api/collections', (_req, res) => {
    res.json(listCollections());
  });

  app.post('/api/collections', (req, res) => {
    try {
      const col = createCollection({
        title: String(req.body?.title || ''),
        parent_id: req.body?.parent_id ?? null,
        icon: typeof req.body?.icon === 'string' ? req.body.icon : 'folder',
        color: typeof req.body?.color === 'string' ? req.body.color : '#0B72E7',
      });
      res.status(201).json(col);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Ошибка создания коллекции' });
    }
  });

  app.patch('/api/collections/:id', (req, res) => {
    try {
      const updated = updateCollection(req.params.id, {
        title: req.body?.title,
        parent_id: req.body?.parent_id,
        icon: req.body?.icon,
        color: req.body?.color,
      });
      if (!updated) {
        res.status(404).json({ error: 'Коллекция не найдена' });
        return;
      }
      res.json(updated);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Ошибка обновления коллекции' });
    }
  });

  app.delete('/api/collections/:id', (req, res) => {
    const ok = deleteCollection(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Коллекция не найдена' });
      return;
    }
    res.json({ deleted: true });
  });

  // --- Bookmarks ---
  app.get('/api/bookmarks', (req, res) => {
    const items = listBookmarks({
      scope: typeof req.query.scope === 'string' ? req.query.scope : 'all',
      collectionId: typeof req.query.collectionId === 'string' ? req.query.collectionId : undefined,
      filterType: typeof req.query.filterType === 'string' ? req.query.filterType : undefined,
      tag: typeof req.query.tag === 'string' ? req.query.tag : undefined,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      sort: typeof req.query.sort === 'string' ? req.query.sort : 'newest',
      includeNested: req.query.includeNested !== 'false',
      includeContent: false,
    });
    res.json(items);
  });

  app.get('/api/bookmarks/:id', (req, res) => {
    const bm = getBookmarkById(req.params.id);
    if (!bm) {
      res.status(404).json({ error: 'Закладка не найдена' });
      return;
    }
    res.json(bm);
  });

  app.post('/api/bookmarks', async (req, res) => {
    try {
      let created = createBookmark({
        url: typeof req.body?.url === 'string' ? req.body.url : '',
        title: typeof req.body?.title === 'string' ? req.body.title : undefined,
        excerpt: typeof req.body?.excerpt === 'string' ? req.body.excerpt : undefined,
        note: typeof req.body?.note === 'string' ? req.body.note : undefined,
        cover: typeof req.body?.cover === 'string' ? req.body.cover : undefined,
        favicon: typeof req.body?.favicon === 'string' ? req.body.favicon : undefined,
        type: req.body?.type as BookmarkType | undefined,
        card_color: typeof req.body?.card_color === 'string' ? (req.body.card_color as never) : undefined,
        todo_items: Array.isArray(req.body?.todo_items) ? req.body.todo_items : undefined,
        collection_id: req.body?.collection_id ?? null,
        is_favorite: Boolean(req.body?.is_favorite),
        reader_content: typeof req.body?.reader_content === 'string' ? req.body.reader_content : undefined,
        tags: Array.isArray(req.body?.tags) ? req.body.tags.map(String) : [],
      });

      const shouldAutoAiYoutube =
        req.body?.auto_ai_youtube !== false &&
        req.body?.user_edited_excerpt !== true &&
        Boolean(created.url) &&
        isYouTubeUrl(created.url) &&
        getAiStatus().configured;

      if (shouldAutoAiYoutube) {
        try {
          let nextTitle = created.title;
          let nextCover = created.cover;
          let nextFavicon = created.favicon;
          let nextReader = created.reader_content;
          let nextExcerpt = created.excerpt;

          if (
            nextReader.trim().length < 250 ||
            !nextReader.includes('Расшифровка видео')
          ) {
            const ytMeta = await scrapeYouTubeMetadata(created.url);
            if (ytMeta) {
              if (!nextTitle || nextTitle === created.domain || nextTitle === created.url) {
                nextTitle = ytMeta.title;
              }
              if (!nextCover) nextCover = ytMeta.cover;
              if (!nextFavicon) nextFavicon = ytMeta.favicon;
              if (ytMeta.reader_content.trim().length > nextReader.trim().length) {
                nextReader = ytMeta.reader_content;
              }
              if (!nextExcerpt) nextExcerpt = ytMeta.excerpt;
            }
          }

          if (nextReader.trim().length >= 40 || nextTitle.trim() || nextExcerpt.trim()) {
            const aiRes = await summarizeYouTubeExcerptWithAi({
              url: created.url,
              title: nextTitle,
              excerpt: nextExcerpt,
              readerContent: nextReader,
              lang: getRequestLang(req),
            });
            const updated = updateBookmark(created.id, {
              title: nextTitle,
              excerpt: aiRes.excerpt,
              cover: nextCover,
              favicon: nextFavicon,
              type: 'video',
              reader_content: nextReader,
            });
            if (updated) created = updated;
          }
        } catch {
          // Never fail bookmark creation if YouTube transcript or AI summary fails
        }
      }

      if (Array.isArray(req.body?.highlights) && req.body.highlights.length > 0) {
        const incomingHighlights = req.body.highlights.slice(0, 20);
        let addedAny = false;
        for (const item of incomingHighlights) {
          const text = typeof item?.text === 'string' ? item.text.trim() : '';
          if (!text) continue;
          try {
            addHighlight(created.id, {
              text,
              note: typeof item?.note === 'string' ? item.note : '',
              color: item?.color as HighlightColor | undefined,
            });
            addedAny = true;
          } catch {
            // Skip invalid highlight entry
          }
        }
        if (addedAny) {
          const refreshed = getBookmarkById(created.id);
          if (refreshed) created = refreshed;
        }
      }

      if (req.body?.save_offline_pdf && created.url) {
        try {
          const providedHtml = typeof req.body?.offline_html === 'string' ? req.body.offline_html : undefined;
          const snap = await generateBookmarkPdfSnapshot(created, { providedHtml });
          const withSnap = updateBookmarkSnapshot(created.id, snap);
          if (withSnap) created = withSnap;
        } catch {
          // Bookmark itself is created even if offline copy fails
        }
      }

      res.status(201).json(created);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Ошибка добавления закладки' });
    }
  });

  app.patch('/api/bookmarks/:id', (req, res) => {
    try {
      const updated = updateBookmark(req.params.id, {
        url: req.body?.url,
        title: req.body?.title,
        excerpt: req.body?.excerpt,
        note: req.body?.note,
        cover: req.body?.cover,
        favicon: req.body?.favicon,
        type: req.body?.type,
        card_color: req.body?.card_color,
        todo_items: Array.isArray(req.body?.todo_items) ? req.body.todo_items : undefined,
        collection_id: req.body?.collection_id,
        is_favorite: req.body?.is_favorite,
        is_trashed: req.body?.is_trashed,
        reader_content: req.body?.reader_content,
        tags: Array.isArray(req.body?.tags) ? req.body.tags.map(String) : undefined,
      });
      if (!updated) {
        res.status(404).json({ error: 'Закладка не найдена' });
        return;
      }
      res.json(updated);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Ошибка сохранения закладки' });
    }
  });

  app.post('/api/bookmarks/:id/refresh', async (req, res) => {
    const existing = getBookmarkById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Закладка не найдена' });
      return;
    }
    if (!existing.url) {
      res.status(400).json({ error: 'Для локальных заметок и списков задач обновление по URL недоступно' });
      return;
    }
    try {
      const meta = await scrapeUrlMetadata(existing.url);
      let nextCover = meta.cover;
      let screenshotError = '';

      // If page has no og:image cover and Chromium/Gotenberg is configured, capture a lightweight 800x500 WebP screenshot
      if (!nextCover && isBrowserConfigured()) {
        const shot = await captureCoverScreenshotWithReason(meta.url || existing.url);
        if (shot.cover) {
          nextCover = shot.cover;
        } else if (shot.error) {
          screenshotError = shot.error;
        }
      }

      // If HTML scraping failed and we didn't get a cover screenshot either, surface the exact cause instead of succeeding silently
      if (meta.warning && !nextCover && !meta.excerpt && !meta.reader_content) {
        const details = screenshotError
          ? `${meta.warning}. Скриншот: ${screenshotError}`
          : meta.warning;
        res.status(400).json({ error: details });
        return;
      }

      const previousCover = existing.cover;
      const updated = updateBookmark(existing.id, {
        title: !meta.warning && meta.title ? meta.title : existing.title,
        excerpt: meta.excerpt || existing.excerpt,
        cover: nextCover || existing.cover,
        favicon: meta.favicon || existing.favicon,
        type: meta.type || existing.type,
        reader_content: meta.reader_content || existing.reader_content,
      });

      if (nextCover && previousCover && previousCover !== nextCover) {
        removeCoverScreenshotByUrl(previousCover);
      }

      res.json(updated);
    } catch (err) {
      res.status(400).json({ error: formatScrapeError(err) });
    }
  });

  app.post('/api/bookmarks/:id/cover', async (req, res) => {
    const existing = getBookmarkById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Закладка не найдена' });
      return;
    }
    if (!existing.url) {
      res.status(400).json({ error: 'Обновление превью доступно только для веб-закладок' });
      return;
    }
    try {
      let nextCover = '';
      let targetUrl = existing.url;
      let scrapedFavicon = '';
      let scrapeReason = '';

      try {
        const meta = await scrapeUrlMetadata(existing.url);
        targetUrl = meta.url || existing.url;
        nextCover = meta.cover || '';
        scrapedFavicon = meta.favicon || '';
        if (!nextCover) {
          scrapeReason = meta.warning || 'на странице не найдена мета-картинка (og:image)';
        }
      } catch (err) {
        scrapeReason = formatScrapeError(err);
      }

      let screenshotReason = '';
      if (!nextCover) {
        if (isBrowserConfigured()) {
          const shot = await captureCoverScreenshotWithReason(targetUrl);
          if (shot.cover) {
            nextCover = shot.cover;
          } else {
            screenshotReason = shot.error || 'не удалось снять скриншот в Gotenberg';
          }
        } else {
          screenshotReason = 'Gotenberg для скриншотов не подключён (GOTENBERG_URL не задан)';
        }
      }

      if (!nextCover) {
        const parts = [
          scrapeReason ? `Метаданные: ${scrapeReason}` : '',
          screenshotReason ? `Скриншот: ${screenshotReason}` : '',
        ].filter(Boolean);
        res.status(400).json({
          error: parts.length
            ? `Не удалось получить превью. ${parts.join('. ')}.`
            : 'Не удалось получить превью со страницы',
        });
        return;
      }

      const previousCover = existing.cover;
      const updated = updateBookmark(existing.id, {
        cover: nextCover,
        favicon: existing.favicon || scrapedFavicon,
      });

      if (previousCover && previousCover !== nextCover) {
        removeCoverScreenshotByUrl(previousCover);
      }

      res.json(updated);
    } catch (err) {
      res.status(400).json({ error: formatScrapeError(err) });
    }
  });

  app.post('/api/bookmarks/:id/check', async (req, res) => {
    const existing = getBookmarkById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Закладка не найдена' });
      return;
    }
    if (!existing.url) {
      res.status(400).json({ error: 'Проверка доступности доступна только для веб-закладок' });
      return;
    }
    try {
      const check = await checkBookmarkAvailability(existing.url);
      const updated = updateBookmarkLinkCheck(existing.id, check);
      res.json({ bookmark: updated || existing, check });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Не удалось проверить доступность ссылки',
      });
    }
  });

  // --- Offline Page Copies (Readability Self-Contained HTML + legacy PDF support) ---
  app.post('/api/bookmarks/:id/snapshot', async (req, res) => {
    const existing = getBookmarkById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Закладка не найдена' });
      return;
    }
    if (!existing.url) {
      res.status(400).json({ error: 'Офлайн-копия доступна только для веб-закладок' });
      return;
    }
    try {
      const providedHtml = typeof req.body?.html === 'string' ? req.body.html : undefined;
      const snap = await generateBookmarkPdfSnapshot(existing, { providedHtml });
      const updated = updateBookmarkSnapshot(existing.id, snap);
      res.json(updated);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Не удалось создать офлайн-копию',
      });
    }
  });

  app.get('/api/bookmarks/:id/snapshot', (req, res) => {
    const existing = getBookmarkById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Закладка не найдена' });
      return;
    }
    const info = getSnapshotFileInfo(existing.id);
    if (!info) {
      res.status(404).json({ error: 'Офлайн-копия не найдена' });
      return;
    }

    const safeBaseName =
      (existing.title || existing.domain || 'bookmark')
        .replace(/[^\p{L}\p{N}\s_-]+/gu, '')
        .trim()
        .slice(0, 80) || 'bookmark';
    const disposition = req.query.download === '1' ? 'attachment' : 'inline';

    res.setHeader('Content-Type', info.contentType);
    res.setHeader('X-Snapshot-Format', info.format);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (info.format === 'html') {
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; img-src data: https: http:; style-src 'unsafe-inline' https: http:; font-src data: https: http:; sandbox allow-popups allow-popups-to-escape-sandbox"
      );
    }
    res.setHeader(
      'Content-Disposition',
      `${disposition}; filename="dropkeep-offline.${info.extension}"; filename*=UTF-8''${encodeURIComponent(safeBaseName + '.' + info.extension)}`
    );
    fs.createReadStream(info.filePath).pipe(res);
  });

  // --- Sandboxed Proxy Opening via Server SCRAPER_PROXY_URL ---
  app.get('/api/bookmarks/:id/proxy-open', async (req, res) => {
    const reqLang = getRequestLang(req);
    const isEn = reqLang === 'en';
    const sendProxyError = (statusCode: number, title: string, message: string, targetUrl?: string) => {
      res.status(statusCode);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; style-src 'unsafe-inline'; sandbox allow-popups allow-popups-to-escape-sandbox"
      );
      res.send(renderProxyErrorHtml({ title, message, targetUrl, lang: reqLang }));
    };

    const existing = getBookmarkById(req.params.id);
    if (!existing) {
      sendProxyError(
        404,
        isEn ? 'Bookmark not found' : 'Закладка не найдена',
        isEn
          ? 'Could not find a bookmark with the specified ID.'
          : 'Не удалось найти закладку с указанным идентификатором.'
      );
      return;
    }

    if (!existing.url || (!existing.url.startsWith('http://') && !existing.url.startsWith('https://'))) {
      sendProxyError(
        400,
        isEn ? 'Proxy open unavailable' : 'Прокси-открытие недоступно',
        isEn
          ? 'Opening through the server proxy is only supported for HTTP/HTTPS web links.'
          : 'Открытие через прокси поддерживается только для веб-ссылок HTTP/HTTPS.'
      );
      return;
    }

    const proxyInfo = getScraperProxyInfo();
    if (!proxyInfo.configured) {
      sendProxyError(
        400,
        isEn ? 'Server proxy is not configured' : 'Прокси на сервере не настроен',
        isEn
          ? 'Set SCRAPER_PROXY_URL in your server environment to open locally blocked links through the proxy.'
          : 'Чтобы открывать недоступные локально ссылки через сервер, задайте SCRAPER_PROXY_URL в настройках окружения.',
        existing.url
      );
      return;
    }

    try {
      const result = await fetchProxiedBookmarkContent(
        existing.url,
        existing.title || existing.domain || existing.url
      );
      res.status(result.status);
      res.setHeader('Content-Type', result.contentType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');
      if (result.kind === 'html') {
        res.setHeader(
          'Content-Security-Policy',
          "default-src 'none'; img-src data: https: http:; style-src 'unsafe-inline' https: http:; font-src data: https: http:; sandbox allow-popups allow-popups-to-escape-sandbox"
        );
      } else {
        res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      }
      res.send(result.body);
    } catch (err) {
      sendProxyError(
        502,
        isEn ? 'Failed to load page via proxy' : 'Не удалось загрузить страницу через прокси',
        formatScrapeError(err),
        existing.url
      );
    }
  });

  app.delete('/api/bookmarks/:id/snapshot', (req, res) => {
    const existing = getBookmarkById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Закладка не найдена' });
      return;
    }
    removeSnapshotFile(existing.id);
    const updated = clearBookmarkSnapshot(existing.id);
    res.json(updated);
  });

  // --- YouTube Details & Offline Video Archive (yt-dlp + subtitles + Range streaming) ---
  app.get('/api/bookmarks/:id/youtube-details', async (req, res) => {
    const existing = getBookmarkById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Закладка не найдена' });
      return;
    }
    if (!isYouTubeUrl(existing.url)) {
      res.status(400).json({ error: 'Закладка не является ссылкой на YouTube' });
      return;
    }
    try {
      const details = await fetchYouTubeVideoDetails(existing.url);
      let updatedBookmark = existing;
      if (details) {
        const patch: Partial<{
          title: string;
          cover: string;
          reader_content: string;
        }> = {};
        if (
          details.title &&
          (!existing.title ||
            existing.title === existing.domain ||
            existing.title === existing.url ||
            existing.title.startsWith('YouTube ('))
        ) {
          patch.title = details.title;
        }
        if (details.cover && !existing.cover) {
          patch.cover = details.cover;
        }
        const metaHeader = ['YouTube видео', details.author ? `Канал: ${details.author}` : '']
          .filter(Boolean)
          .join(' · ');
        const assembledParts = [metaHeader];
        if (details.chapters.length > 0) {
          assembledParts.push(`Главы видео:\n${details.chapters.join('\n')}`);
        }
        if (details.description.trim()) {
          assembledParts.push(`Описание видео:\n${details.description.trim().slice(0, 2800)}`);
        }
        if (details.transcript) {
          const langTag = details.transcriptLang ? `, ${details.transcriptLang}` : '';
          assembledParts.push(`Расшифровка видео (субтитры${langTag}):\n${details.transcript}`);
        }
        const assembled = assembledParts.join('\n\n').slice(0, 15000);
        if (assembled.length > existing.reader_content.length) {
          patch.reader_content = assembled;
        }
        if (Object.keys(patch).length > 0) {
          updatedBookmark = updateBookmark(existing.id, patch) || existing;
        }
      }
      res.json({ details, bookmark: updatedBookmark });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Не удалось загрузить информацию о видео',
      });
    }
  });

  app.get('/api/bookmarks/:id/youtube-status', async (req, res) => {
    const existing = getBookmarkById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Закладка не найдена' });
      return;
    }
    const ytStatus = await checkYtDlpAvailability();
    const job = getVideoDownloadJob(existing.id);
    res.json({
      available: ytStatus.available,
      version: ytStatus.version,
      job,
      bookmark: existing,
    });
  });

  app.post('/api/bookmarks/:id/youtube-download', async (req, res) => {
    const existing = getBookmarkById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Закладка не найдена' });
      return;
    }
    if (!isYouTubeUrl(existing.url)) {
      res.status(400).json({ error: 'Закладка не является ссылкой на YouTube' });
      return;
    }
    try {
      const job = await startYouTubeDownloadJob(existing, req.body?.quality, (result) => {
        updateBookmarkVideo(existing.id, result);
      });
      res.status(202).json({ job });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Не удалось запустить загрузку видео',
      });
    }
  });

  app.get('/api/bookmarks/:id/video', (req, res) => {
    const existing = getBookmarkById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Закладка не найдена' });
      return;
    }
    const info = getVideoFileInfo(existing.id);
    if (!info) {
      res.status(404).json({ error: 'Скачанное видео не найдено' });
      return;
    }

    const total = info.sizeBytes;
    const safeBaseName =
      (existing.title || 'youtube-video')
        .replace(/[^\p{L}\p{N}\s_-]+/gu, '')
        .trim()
        .slice(0, 80) || 'youtube-video';
    const disposition = req.query.download === '1' ? 'attachment' : 'inline';

    res.setHeader('Content-Type', info.contentType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-cache');
    res.setHeader(
      'Content-Disposition',
      `${disposition}; filename="dropkeep-video.${info.extension}"; filename*=UTF-8''${encodeURIComponent(safeBaseName + '.' + info.extension)}`
    );

    const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range.trim() : '';
    if (rangeHeader && rangeHeader.startsWith('bytes=')) {
      const rawSpec = rangeHeader.slice(6).split(',')[0].trim();
      const dashIdx = rawSpec.indexOf('-');
      if (dashIdx === -1) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }

      const startRaw = rawSpec.slice(0, dashIdx).trim();
      const endRaw = rawSpec.slice(dashIdx + 1).trim();

      let start: number;
      let end: number;

      if (startRaw === '' && endRaw !== '') {
        const suffixLen = Number.parseInt(endRaw, 10);
        if (!Number.isFinite(suffixLen) || suffixLen <= 0) {
          res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
          return;
        }
        start = Math.max(0, total - suffixLen);
        end = total - 1;
      } else {
        start = Number.parseInt(startRaw, 10);
        end = endRaw ? Number.parseInt(endRaw, 10) : total - 1;
      }

      if (
        !Number.isFinite(start) ||
        !Number.isFinite(end) ||
        start < 0 ||
        start >= total ||
        end < start
      ) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }

      end = Math.min(end, total - 1);
      const chunkSize = end - start + 1;

      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
      res.setHeader('Content-Length', String(chunkSize));

      const stream = fs.createReadStream(info.filePath, { start, end });
      res.on('close', () => stream.destroy());
      stream.on('error', () => {
        if (!res.headersSent) res.status(500).end();
        else res.end();
      });
      stream.pipe(res);
      return;
    }

    res.setHeader('Content-Length', String(total));
    const stream = fs.createReadStream(info.filePath);
    res.on('close', () => stream.destroy());
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
      else res.end();
    });
    stream.pipe(res);
  });

  app.get('/api/bookmarks/:id/subtitles/:filename', (req, res) => {
    const existing = getBookmarkById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Закладка не найдена' });
      return;
    }
    const subInfo = getSubtitleFileInfo(existing.id, req.params.filename);
    if (!subInfo) {
      res.status(404).json({ error: 'Файл субтитров не найден' });
      return;
    }
    res.setHeader('Content-Type', subInfo.contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    const stream = fs.createReadStream(subInfo.filePath);
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  });

  app.delete('/api/bookmarks/:id/video', (req, res) => {
    const existing = getBookmarkById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Закладка не найдена' });
      return;
    }
    removeVideoFiles(existing.id);
    const updated = clearBookmarkVideo(existing.id);
    res.json(updated);
  });

  app.delete('/api/bookmarks/:id', (req, res) => {
    const permanent = req.query.permanent === 'true';
    if (permanent) {
      const ok = deleteBookmarkPermanent(req.params.id);
      if (!ok) {
        res.status(404).json({ error: 'Закладка не найдена' });
        return;
      }
      res.json({ deleted: true });
      return;
    }
    const trashed = updateBookmark(req.params.id, { is_trashed: true });
    if (!trashed) {
      res.status(404).json({ error: 'Закладка не найдена' });
      return;
    }
    res.json(trashed);
  });

  app.post('/api/bookmarks/bulk', (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [];
    const action = req.body?.action;
    if (!['move', 'add_tag', 'favorite', 'unfavorite', 'trash', 'restore', 'delete'].includes(action)) {
      res.status(400).json({ error: 'Недопустимое массовое действие' });
      return;
    }
    const affected = bulkUpdateBookmarks({
      ids,
      action,
      collection_id: req.body?.collection_id ?? null,
      tag: typeof req.body?.tag === 'string' ? req.body.tag : undefined,
    });
    res.json({ affected });
  });

  app.post('/api/trash/empty', (_req, res) => {
    const removed = emptyTrash();
    res.json({ removed });
  });

  app.post('/api/bookmarks/delete-all', requireWebSessionMiddleware, (req, res) => {
    const deleteCollections = Boolean(req.body?.deleteCollections);
    const result = deleteAllBookmarks({ deleteCollections });
    res.json(result);
  });

  // --- Highlights ---
  app.post('/api/bookmarks/:id/highlights', (req, res) => {
    try {
      const hl = addHighlight(req.params.id, {
        text: String(req.body?.text || ''),
        note: typeof req.body?.note === 'string' ? req.body.note : '',
        color: req.body?.color as HighlightColor | undefined,
      });
      res.status(201).json(hl);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Ошибка добавления выделения' });
    }
  });

  app.delete('/api/highlights/:id', (req, res) => {
    const ok = deleteHighlight(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Выделение не найдено' });
      return;
    }
    res.json({ deleted: true });
  });

  // --- Tags ---
  app.get('/api/tags', (_req, res) => {
    res.json(listTags());
  });

  app.patch('/api/tags/:tag', (req, res) => {
    const newTag = typeof req.body?.newTag === 'string' ? req.body.newTag : '';
    const updated = renameTag(req.params.tag, newTag);
    res.json({ updated });
  });

  app.delete('/api/tags/:tag', (req, res) => {
    const removed = deleteTag(req.params.tag);
    res.json({ removed });
  });

  // --- Safe URL Metadata Scraper ---
  app.post('/api/metadata/fetch', async (req, res) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url : '';
    if (!rawUrl.trim()) {
      res.status(400).json({ error: 'Укажите URL' });
      return;
    }
    try {
      const metadata = await scrapeUrlMetadata(rawUrl);
      if (!metadata.cover && isBrowserConfigured()) {
        const shot = await captureCoverScreenshotWithReason(metadata.url);
        if (shot.cover) {
          metadata.cover = shot.cover;
        } else if (metadata.warning && shot.error) {
          metadata.warning = `${metadata.warning}. Скриншот: ${shot.error}`;
        }
      }
      res.json(metadata);
    } catch (err) {
      res.status(400).json({ error: formatScrapeError(err) });
    }
  });

  app.post('/api/metadata/cover', async (req, res) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    if (!rawUrl) {
      res.status(400).json({ error: 'Укажите URL' });
      return;
    }
    try {
      let nextCover = '';
      let targetUrl = rawUrl;
      let scrapeReason = '';

      try {
        const metadata = await scrapeUrlMetadata(rawUrl);
        targetUrl = metadata.url || rawUrl;
        nextCover = metadata.cover || '';
        if (!nextCover) {
          scrapeReason = metadata.warning || 'на странице не найдена мета-картинка (og:image)';
        }
      } catch (err) {
        scrapeReason = formatScrapeError(err);
      }

      let screenshotReason = '';
      if (!nextCover) {
        if (isBrowserConfigured()) {
          const shot = await captureCoverScreenshotWithReason(targetUrl);
          if (shot.cover) {
            nextCover = shot.cover;
          } else {
            screenshotReason = shot.error || 'не удалось снять скриншот в Gotenberg';
          }
        } else {
          screenshotReason = 'Gotenberg для скриншотов не подключён (GOTENBERG_URL не задан)';
        }
      }

      if (!nextCover) {
        const parts = [
          scrapeReason ? `Метаданные: ${scrapeReason}` : '',
          screenshotReason ? `Скриншот: ${screenshotReason}` : '',
        ].filter(Boolean);
        res.status(400).json({
          error: parts.length
            ? `Не удалось получить превью. ${parts.join('. ')}.`
            : 'Не удалось получить превью со страницы',
        });
        return;
      }

      res.json({ cover: nextCover });
    } catch (err) {
      res.status(400).json({ error: formatScrapeError(err) });
    }
  });

  // --- AI Enrichment & Tagging (On-Demand Only, Custom OpenAI-Compatible API via Server Env) ---
  app.get('/api/ai/status', (_req, res) => {
    res.json(getAiStatus());
  });

  app.post('/api/ai/test', async (_req, res) => {
    try {
      const result = await testAiConnection();
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Не удалось подключиться к ИИ-модели',
      });
    }
  });

  app.post('/api/ai/suggest', async (req, res) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    let title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    let excerpt = typeof req.body?.excerpt === 'string' ? req.body.excerpt.trim() : '';
    let readerContent = typeof req.body?.reader_content === 'string' ? req.body.reader_content.trim() : '';

    const rawFields = req.body?.fields && typeof req.body.fields === 'object' ? req.body.fields : null;
    const fields = {
      tags: rawFields ? Boolean(rawFields.tags) : true,
      collection: rawFields ? Boolean(rawFields.collection) : true,
      excerpt: rawFields ? Boolean(rawFields.excerpt) : true,
    };

    if (!fields.tags && !fields.collection && !fields.excerpt) {
      res.status(400).json({ error: 'Выберите хотя бы одно поле для подбора ИИ' });
      return;
    }

    if (!rawUrl && !title && !excerpt && !readerContent) {
      res.status(400).json({ error: 'Укажите URL или описание страницы' });
      return;
    }

    try {
      let metadata = null;
      const needsYoutubeTranscript =
        rawUrl &&
        isYouTubeUrl(rawUrl) &&
        (!readerContent || !readerContent.includes('Расшифровка видео'));
      if (rawUrl && (!title || !readerContent || needsYoutubeTranscript)) {
        try {
          metadata = await scrapeUrlMetadata(rawUrl);
          if (!metadata.cover && isBrowserConfigured()) {
            const screenshotCover = await captureCoverScreenshot(metadata.url);
            if (screenshotCover) metadata.cover = screenshotCover;
          }
          if (!title) title = metadata.title;
          if (!excerpt) excerpt = metadata.excerpt;
          if (!readerContent || metadata.reader_content.length > readerContent.length) {
            readerContent = metadata.reader_content;
          }
        } catch {
          // Proceed with available fields if target blocks scraping
        }
      }

      const existingTags = fields.tags ? listTags().map((t) => t.tag) : [];
      const collections = fields.collection
        ? listCollections().map((c) => ({ id: c.id, title: c.title, parent_id: c.parent_id }))
        : [];

      const suggestion = await suggestBookmarkEnrichment({
        url: metadata?.url || rawUrl,
        title,
        excerpt,
        readerContent,
        existingTags,
        collections,
        fields,
        lang: getRequestLang(req),
      });

      res.json({
        ...suggestion,
        metadata,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Не удалось получить подсказки от ИИ',
      });
    }
  });

  app.post('/api/ai/suggest-tags', async (req, res) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    let title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    let excerpt = typeof req.body?.excerpt === 'string' ? req.body.excerpt.trim() : '';
    let readerContent = typeof req.body?.reader_content === 'string' ? req.body.reader_content.trim() : '';

    if (!rawUrl && !title && !excerpt && !readerContent) {
      res.status(400).json({ error: 'Укажите URL или описание страницы' });
      return;
    }

    try {
      let metadata = null;
      if (rawUrl && (!title || !readerContent)) {
        try {
          metadata = await scrapeUrlMetadata(rawUrl);
          if (!metadata.cover && isBrowserConfigured()) {
            const screenshotCover = await captureCoverScreenshot(metadata.url);
            if (screenshotCover) metadata.cover = screenshotCover;
          }
          if (!title) title = metadata.title;
          if (!excerpt) excerpt = metadata.excerpt;
          if (!readerContent) readerContent = metadata.reader_content;
        } catch {
          // Proceed with URL and whatever fields are available if target blocks scraping
        }
      }

      const existingTags = listTags().map((t) => t.tag);
      const suggestion = await suggestTagsWithAi({
        url: metadata?.url || rawUrl,
        title,
        excerpt,
        readerContent,
        existingTags,
        lang: getRequestLang(req),
      });

      res.json({
        ...suggestion,
        metadata,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Не удалось подобрать теги',
      });
    }
  });

  app.post('/api/ai/search', async (req, res) => {
    const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
    if (query.length < 2) {
      res.status(400).json({ error: 'Введите запрос для умного поиска (минимум 2 символа)' });
      return;
    }

    try {
      const candidates = listBookmarks({
        scope: typeof req.body?.scope === 'string' ? req.body.scope : 'all',
        collectionId: typeof req.body?.collectionId === 'string' ? req.body.collectionId : undefined,
        filterType: typeof req.body?.filterType === 'string' ? req.body.filterType : undefined,
        tag: typeof req.body?.tag === 'string' ? req.body.tag : undefined,
        sort: 'newest',
        includeNested: true,
      });

      const result = await smartSearchBookmarksWithAi({
        query: query.slice(0, 300),
        bookmarks: candidates,
        lang: getRequestLang(req),
      });

      const byId = new Map(candidates.map((bm) => [bm.id, bm]));
      const rankedBookmarks = result.matchedIds
        .map((id) => byId.get(id))
        .filter((bm): bm is NonNullable<typeof bm> => Boolean(bm));

      res.json({
        bookmarks: rankedBookmarks,
        reasons: result.reasons,
        model: result.model,
        scannedCount: result.scannedCount,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Не удалось выполнить умный поиск с ИИ',
      });
    }
  });

  app.post('/api/bookmarks/:id/summary', async (req, res) => {
    const existing = getBookmarkById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Закладка не найдена' });
      return;
    }

    try {
      let readerContent = existing.reader_content;
      if (readerContent.trim().length < 250) {
        try {
          const meta = await scrapeUrlMetadata(existing.url);
          if (meta.reader_content && meta.reader_content.trim().length > readerContent.trim().length) {
            readerContent = meta.reader_content;
          }
        } catch {
          // Proceed with existing title/excerpt/note/highlights if target site blocks scraping
        }
      }

      if (!readerContent.trim() && !existing.excerpt.trim() && !existing.note.trim() && !existing.title.trim()) {
        res.status(400).json({ error: 'Недостаточно текста для создания краткой выжимки' });
        return;
      }

      const summary = await summarizeBookmarkWithAi({
        url: existing.url,
        title: existing.title,
        excerpt: existing.excerpt,
        note: existing.note,
        readerContent,
        highlights: existing.highlights.map((h) => h.text),
        lang: getRequestLang(req),
      });

      const storedPayload = JSON.stringify({
        tldr: summary.tldr,
        bullets: summary.bullets,
        model: summary.model,
        created_at: new Date().toISOString(),
      });

      const updated = updateBookmarkAiSummary(existing.id, storedPayload, readerContent);
      res.json({
        bookmark: updated || existing,
        summary,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Не удалось создать краткую выжимку',
      });
    }
  });

  app.delete('/api/bookmarks/:id/summary', (req, res) => {
    const updated = updateBookmarkAiSummary(req.params.id, '');
    if (!updated) {
      res.status(404).json({ error: 'Закладка не найдена' });
      return;
    }
    res.json(updated);
  });

  // --- Browser Extension ZIP Download ---
  app.get('/api/extension/download', (_req, res) => {
    try {
      const zipBuffer = buildExtensionZipBuffer(__dirname);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="dropkeep-extension.zip"');
      res.setHeader('Cache-Control', 'no-store');
      res.send(zipBuffer);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Не удалось собрать архив расширения',
      });
    }
  });

  // --- Import / Export ---
  app.post(
    '/api/import/notes-archive',
    express.raw({
      type: ['application/zip', 'application/x-zip-compressed', 'application/octet-stream'],
      limit: '25mb',
    }),
    (req, res) => {
      if (!Buffer.isBuffer(req.body) || req.body.byteLength === 0) {
        res.status(400).json({ error: 'Передайте корректный ZIP-архив с заметками' });
        return;
      }

      try {
        const parsed = parseNotesZipArchive(req.body);
        let importedCount = 0;

        for (const item of parsed.items) {
          const colId = item.folderPath.length ? ensureCollectionPath(item.folderPath) : null;
          try {
            createBookmark({
              url: '',
              title: item.title,
              note: item.note,
              cover: item.cover,
              type: item.type,
              card_color: item.card_color,
              todo_items: item.todo_items,
              collection_id: colId,
              is_favorite: item.is_favorite,
              tags: item.tags,
              created_at: item.created_at,
            });
            importedCount++;
          } catch {
            // Skip invalid note records
          }
        }

        res.json({
          imported: importedCount,
          skippedTrashed: parsed.skippedTrashed,
          attachmentsSaved: parsed.attachmentsSaved,
          source: parsed.source,
        });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Ошибка разбора архива заметок',
        });
      }
    }
  );

  app.post('/api/import', (req, res) => {
    const format = req.body?.format;
    const content = typeof req.body?.content === 'string' ? req.body.content : '';
    const filename = typeof req.body?.filename === 'string' ? req.body.filename : 'note.md';
    if (!content.trim()) {
      res.status(400).json({ error: 'Пустой файл импорта' });
      return;
    }

    try {
      let importedCount = 0;

      if (format === 'md' || format === 'txt') {
        const noteItem = parseMarkdownOrTextNote(content, filename, ['Импорт заметок']);
        if (noteItem) {
          const colId = noteItem.folderPath.length ? ensureCollectionPath(noteItem.folderPath) : null;
          createBookmark({
            url: '',
            title: noteItem.title,
            note: noteItem.note,
            cover: noteItem.cover,
            type: noteItem.type,
            card_color: noteItem.card_color,
            todo_items: noteItem.todo_items,
            collection_id: colId,
            is_favorite: noteItem.is_favorite,
            tags: noteItem.tags,
            created_at: noteItem.created_at,
          });
          importedCount = 1;
        }
      } else if (format === 'json') {
        const parsed = JSON.parse(content) as unknown;

        // Auto-detect single Google Keep JSON note export
        if (isGoogleKeepNoteJson(parsed)) {
          const keepRes = parseGoogleKeepNote(parsed, { fallbackFilename: filename });
          if (keepRes.item) {
            const colId = keepRes.item.folderPath.length
              ? ensureCollectionPath(keepRes.item.folderPath)
              : null;
            createBookmark({
              url: '',
              title: keepRes.item.title,
              note: keepRes.item.note,
              cover: keepRes.item.cover,
              type: keepRes.item.type,
              card_color: keepRes.item.card_color,
              todo_items: keepRes.item.todo_items,
              collection_id: colId,
              is_favorite: keepRes.item.is_favorite,
              tags: keepRes.item.tags,
              created_at: keepRes.item.created_at,
            });
            importedCount = 1;
          }
        } else {
          const rawObj = parsed as {
            collections?: Array<{ title: string }>;
            bookmarks?: Array<{
              url?: string;
              title?: string;
              excerpt?: string;
              note?: string;
              cover?: string;
              type?: BookmarkType;
              card_color?: CardColor;
              todo_items?: TodoItem[];
              tags?: string[];
              folder?: string;
              created_at?: string;
            }>;
          };
          const items = Array.isArray(parsed) ? parsed : rawObj.bookmarks || [];
          for (const item of items) {
            // Also handle an array of Google Keep JSON notes
            if (isGoogleKeepNoteJson(item)) {
              const keepRes = parseGoogleKeepNote(item, { fallbackFilename: filename });
              if (keepRes.item) {
                const colId = keepRes.item.folderPath.length
                  ? ensureCollectionPath(keepRes.item.folderPath)
                  : null;
                try {
                  createBookmark({
                    url: '',
                    title: keepRes.item.title,
                    note: keepRes.item.note,
                    cover: keepRes.item.cover,
                    type: keepRes.item.type,
                    card_color: keepRes.item.card_color,
                    todo_items: keepRes.item.todo_items,
                    collection_id: colId,
                    is_favorite: keepRes.item.is_favorite,
                    tags: keepRes.item.tags,
                    created_at: keepRes.item.created_at,
                  });
                  importedCount++;
                } catch {
                  // Skip invalid note
                }
              }
              continue;
            }

            const bmItem = item as {
              url?: string;
              title?: string;
              excerpt?: string;
              note?: string;
              cover?: string;
              type?: BookmarkType;
              card_color?: CardColor;
              todo_items?: TodoItem[];
              tags?: string[];
              folder?: string;
              created_at?: string;
            };
            const isLocal = bmItem?.type === 'note' || bmItem?.type === 'todo';
            if (!isLocal && !bmItem?.url) continue;
            const folderPath =
              typeof bmItem.folder === 'string' && bmItem.folder.trim()
                ? bmItem.folder
                    .split('/')
                    .map((s: string) => s.trim())
                    .filter(Boolean)
                : [];
            const colId = folderPath.length ? ensureCollectionPath(folderPath) : null;
            try {
              createBookmark({
                url: bmItem.url || '',
                title: bmItem.title,
                excerpt: bmItem.excerpt,
                note: bmItem.note,
                cover: bmItem.cover,
                type: bmItem.type,
                card_color: bmItem.card_color,
                todo_items: Array.isArray(bmItem.todo_items) ? bmItem.todo_items : undefined,
                collection_id: colId,
                tags: Array.isArray(bmItem.tags) ? bmItem.tags.map(String) : [],
                created_at: bmItem.created_at,
              });
              importedCount++;
            } catch {
              // Skip invalid URLs in batch import
            }
          }
        }
      } else if (format === 'csv') {
        const items = parseBookmarksCsv(content);
        for (const item of items) {
          const colId = item.folderPath.length ? ensureCollectionPath(item.folderPath) : null;
          try {
            createBookmark({
              url: item.url,
              title: item.title,
              excerpt: item.excerpt,
              note: item.note,
              cover: item.cover,
              type: item.type,
              collection_id: colId,
              tags: item.tags,
              created_at: item.created_at,
            });
            importedCount++;
          } catch {
            // Skip invalid rows
          }
        }
      } else {
        // Default: Netscape HTML (Raindrop.io / Chrome / Firefox / Safari)
        const items = parseNetscapeHtml(content);
        for (const item of items) {
          const colId = item.folderPath.length ? ensureCollectionPath(item.folderPath) : null;
          try {
            createBookmark({
              url: item.url,
              title: item.title,
              excerpt: item.excerpt,
              note: item.note,
              cover: item.cover,
              type: item.type,
              collection_id: colId,
              tags: item.tags,
              created_at: item.created_at,
            });
            importedCount++;
          } catch {
            // Skip invalid links
          }
        }
      }

      res.json({ imported: importedCount });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Ошибка разбора файла импорта' });
    }
  });

  app.get('/api/export', (req, res) => {
    const format = typeof req.query.format === 'string' ? req.query.format : 'html';
    const collections = listCollections();
    const bookmarks = listBookmarks({ scope: 'all', sort: 'newest' });

    if (format === 'json') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="dropkeep-backup.json"');
      res.send(
        JSON.stringify(
          {
            exported_at: new Date().toISOString(),
            collections,
            bookmarks,
          },
          null,
          2
        )
      );
      return;
    }

    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="dropkeep-bookmarks.csv"');
      res.send(exportBookmarksCsv(collections, bookmarks));
      return;
    }

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="dropkeep-bookmarks.html"');
    res.send(exportNetscapeHtml(collections, bookmarks));
  });

  // --- GitHub Release Tracker & Repo Info ---
  let githubSyncStatus: GitHubSyncStatus = {
    running: false,
    total: 0,
    completed: 0,
    newReleases: 0,
    errors: 0,
    lastSyncedAt: null,
  };
  let githubSyncCancelRequested = false;

  async function syncSingleGitHubRepo(
    parsed: ParsedGitHubRepo,
    options?: { force?: boolean; refreshMeta?: boolean }
  ): Promise<{ insertedUnread: number; error: string | null }> {
    ensureGitHubRepoRow(parsed);
    const existingRow = getGitHubRepoRow(parsed.repoKey);
    let insertedUnread = 0;
    let errorMessage: string | null = null;

    try {
      const feedRes = await fetchGitHubReleasesForRepo(parsed, {
        etag: options?.force ? undefined : existingRow?.etag || undefined,
      });

      if (!feedRes.notModified) {
        const upserted = upsertGitHubReleases(parsed, feedRes.releases);
        insertedUnread = upserted.insertedUnread;
      }

      updateGitHubRepoSyncState(parsed, {
        etag: feedRes.etag || existingRow?.etag || '',
        lastCheckedAt: new Date().toISOString(),
        lastError: '',
      });
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : 'Не удалось получить релизы';
      updateGitHubRepoSyncState(parsed, {
        lastCheckedAt: new Date().toISOString(),
        lastError: errorMessage,
      });
    }

    const metaStale =
      !existingRow?.meta_fetched_at ||
      Date.now() - Date.parse(existingRow.meta_fetched_at) > 12 * 3600 * 1000;
    if (options?.refreshMeta || (isGitHubTokenConfigured() && metaStale)) {
      try {
        const meta = await fetchGitHubRepoMeta(parsed);
        if (meta) {
          upsertGitHubRepoMeta(parsed, meta);
        }
      } catch {
        // Metadata enrichment failure is non-fatal
      }
    }

    return { insertedUnread, error: errorMessage };
  }

  function startBulkGitHubSync(options?: { onlyStaleMinutes?: number }): GitHubSyncStatus {
    if (githubSyncStatus.running) {
      return githubSyncStatus;
    }

    const allTracked = listTrackedGitHubRepos();
    const staleMs =
      options?.onlyStaleMinutes && options.onlyStaleMinutes > 0
        ? options.onlyStaleMinutes * 60 * 1000
        : 0;

    const targets = staleMs
      ? allTracked.filter((entry) => {
          const row = getGitHubRepoRow(entry.parsed.repoKey);
          if (!row?.last_checked_at) return true;
          const ts = Date.parse(row.last_checked_at);
          return !Number.isFinite(ts) || Date.now() - ts >= staleMs;
        })
      : allTracked;

    if (targets.length === 0) {
      githubSyncStatus = {
        ...githubSyncStatus,
        running: false,
        total: 0,
        completed: 0,
        newReleases: 0,
        errors: 0,
        lastSyncedAt: new Date().toISOString(),
      };
      return githubSyncStatus;
    }

    githubSyncCancelRequested = false;
    githubSyncStatus = {
      running: true,
      total: targets.length,
      completed: 0,
      newReleases: 0,
      errors: 0,
      lastSyncedAt: githubSyncStatus.lastSyncedAt,
    };

    void (async () => {
      let cursor = 0;
      const concurrency = Math.min(3, targets.length);
      const workers = Array.from({ length: concurrency }, async () => {
        while (!githubSyncCancelRequested) {
          const idx = cursor++;
          if (idx >= targets.length) break;
          const entry = targets[idx];
          const res = await syncSingleGitHubRepo(entry.parsed, {
            force: false,
            refreshMeta: false,
          });
          githubSyncStatus = {
            ...githubSyncStatus,
            completed: githubSyncStatus.completed + 1,
            newReleases: githubSyncStatus.newReleases + res.insertedUnread,
            errors: githubSyncStatus.errors + (res.error ? 1 : 0),
          };
        }
      });

      await Promise.all(workers);

      githubSyncStatus = {
        ...githubSyncStatus,
        running: false,
        lastSyncedAt: new Date().toISOString(),
      };
    })();

    return githubSyncStatus;
  }

  app.get('/api/github/feed', (req, res) => {
    let repoKey = typeof req.query.repoKey === 'string' ? req.query.repoKey.trim().toLowerCase() : '';
    const bookmarkId = typeof req.query.bookmarkId === 'string' ? req.query.bookmarkId.trim() : '';

    if (bookmarkId && !repoKey) {
      const bm = getBookmarkById(bookmarkId);
      if (bm) {
        const parsed = parseGitHubRepoUrl(bm.url);
        if (parsed) repoKey = parsed.repoKey;
      }
    }

    const unreadOnly = req.query.unreadOnly === 'true' || req.query.unreadOnly === '1';
    const rawKind = typeof req.query.releaseKind === 'string' ? req.query.releaseKind : 'all';
    const releaseKind =
      rawKind === 'stable' || rawKind === 'prerelease' ? rawKind : 'all';
    const parsedLimit = typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : 10;
    const parsedOffset = typeof req.query.offset === 'string' ? Number.parseInt(req.query.offset, 10) : 0;
    const limit = Number.isFinite(parsedLimit) ? Math.max(1, Math.min(200, parsedLimit)) : 10;
    const offset = Number.isFinite(parsedOffset) ? Math.max(0, parsedOffset) : 0;
    const includeRepos = req.query.includeRepos !== '0' && req.query.includeRepos !== 'false';

    const feed = getGitHubFeed({
      repoKey: repoKey || undefined,
      unreadOnly,
      releaseKind,
      limit,
      offset,
      includeRepos,
    });

    res.json({
      ...feed,
      tokenConfigured: isGitHubTokenConfigured(),
      syncStatus: githubSyncStatus,
    });
  });

  app.get('/api/github/repo', async (req, res) => {
    const bookmarkId = typeof req.query.bookmarkId === 'string' ? req.query.bookmarkId.trim() : '';
    const rawRepoKey = typeof req.query.repoKey === 'string' ? req.query.repoKey.trim() : '';
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';

    let parsed: ParsedGitHubRepo | null = null;
    if (bookmarkId) {
      const bm = getBookmarkById(bookmarkId);
      if (!bm) {
        res.status(404).json({ error: 'Закладка не найдена' });
        return;
      }
      parsed = parseGitHubRepoUrl(bm.url);
      if (!parsed) {
        res.status(400).json({ error: 'Ссылка не указывает на репозиторий GitHub' });
        return;
      }
    } else if (rawRepoKey) {
      parsed = parseGitHubRepoUrl(`https://github.com/${rawRepoKey}`);
    }

    if (!parsed) {
      res.status(400).json({ error: 'Укажите bookmarkId или repoKey' });
      return;
    }

    ensureGitHubRepoRow(parsed);
    const existingRow = getGitHubRepoRow(parsed.repoKey);
    const metaMissingOrStale =
      forceRefresh ||
      !existingRow?.meta_fetched_at ||
      Date.now() - Date.parse(existingRow.meta_fetched_at) > 12 * 3600 * 1000;
    const releasesMissing = forceRefresh || !existingRow?.last_checked_at;

    if (releasesMissing) {
      await syncSingleGitHubRepo(parsed, {
        force: forceRefresh,
        refreshMeta: metaMissingOrStale,
      });
    } else if (metaMissingOrStale) {
      try {
        const meta = await fetchGitHubRepoMeta(parsed);
        if (meta) {
          upsertGitHubRepoMeta(parsed, meta);
        }
      } catch {
        // Keep existing cached meta if GitHub fetch fails
      }
    }

    const feed = getGitHubFeed({ repoKey: parsed.repoKey, limit: 50 });
    const repo = feed.repos.find((r) => r.repo_key === parsed.repoKey) || null;

    res.json({
      repo,
      releases: feed.releases,
      totalUnread: feed.totalUnread,
      tokenConfigured: isGitHubTokenConfigured(),
      syncStatus: githubSyncStatus,
    });
  });

  app.post('/api/github/sync', async (req, res) => {
    const bookmarkId = typeof req.body?.bookmarkId === 'string' ? req.body.bookmarkId.trim() : '';
    const rawRepoKey = typeof req.body?.repoKey === 'string' ? req.body.repoKey.trim() : '';

    if (bookmarkId || rawRepoKey) {
      let parsed: ParsedGitHubRepo | null = null;
      if (bookmarkId) {
        const bm = getBookmarkById(bookmarkId);
        if (!bm) {
          res.status(404).json({ error: 'Закладка не найдена' });
          return;
        }
        parsed = parseGitHubRepoUrl(bm.url);
      } else {
        parsed = parseGitHubRepoUrl(`https://github.com/${rawRepoKey}`);
      }

      if (!parsed) {
        res.status(400).json({ error: 'Некорректный репозиторий GitHub' });
        return;
      }

      const result = await syncSingleGitHubRepo(parsed, { force: true, refreshMeta: true });
      const feed = getGitHubFeed({ repoKey: parsed.repoKey, limit: 50 });
      const repo = feed.repos.find((r) => r.repo_key === parsed.repoKey) || null;
      res.json({
        mode: 'single',
        newReleases: result.insertedUnread,
        error: result.error,
        repo,
        releases: feed.releases,
        totalUnread: feed.totalUnread,
        syncStatus: githubSyncStatus,
      });
      return;
    }

    const status = startBulkGitHubSync();
    res.status(status.running ? 202 : 200).json({
      mode: 'bulk',
      syncStatus: status,
    });
  });

  app.get('/api/github/sync/status', (_req, res) => {
    res.json(githubSyncStatus);
  });

  app.post('/api/github/sync/cancel', (_req, res) => {
    githubSyncCancelRequested = true;
    res.json(githubSyncStatus);
  });

  app.post('/api/github/releases/:id/read', (req, res) => {
    const isRead = req.body?.is_read !== false;
    const ok = markGitHubReleaseRead(req.params.id, isRead);
    if (!ok) {
      res.status(404).json({ error: 'Релиз не найден' });
      return;
    }
    const stats = getSmartStats();
    res.json({ ok: true, is_read: isRead, totalUnread: stats.githubUnread });
  });

  app.post('/api/github/releases/read-all', (req, res) => {
    let repoKey = typeof req.body?.repoKey === 'string' ? req.body.repoKey.trim().toLowerCase() : '';
    const bookmarkId = typeof req.body?.bookmarkId === 'string' ? req.body.bookmarkId.trim() : '';

    if (bookmarkId && !repoKey) {
      const bm = getBookmarkById(bookmarkId);
      if (bm) {
        const parsed = parseGitHubRepoUrl(bm.url);
        if (parsed) repoKey = parsed.repoKey;
      }
    }

    const marked = markAllGitHubReleasesRead(repoKey || undefined);
    const stats = getSmartStats();
    res.json({ marked, totalUnread: stats.githubUnread });
  });

  // Gentle periodic background sync for GitHub releases (default every 6h)
  const rawSyncInterval = Number(process.env.GITHUB_SYNC_INTERVAL_MINUTES ?? 360);
  const syncIntervalMinutes = Number.isFinite(rawSyncInterval) ? Math.max(0, rawSyncInterval) : 360;
  if (syncIntervalMinutes > 0) {
    const initialTimer = setTimeout(() => {
      startBulkGitHubSync({ onlyStaleMinutes: syncIntervalMinutes });
    }, 90_000);
    initialTimer.unref();

    const intervalTimer = setInterval(
      () => {
        startBulkGitHubSync({ onlyStaleMinutes: syncIntervalMinutes });
      },
      Math.max(15, syncIntervalMinutes) * 60 * 1000
    );
    intervalTimer.unref();
  }

  // --- Telegram Bot Configuration & Status (web-session only) ---
  app.get('/api/telegram/status', requireWebSessionMiddleware, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(getTelegramBotStatus());
  });

  app.post('/api/telegram/config', requireWebSessionMiddleware, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const lang = getRequestLang(req);
    try {
      const updated = await saveTelegramBotConfig({
        token: typeof req.body?.token === 'string' ? req.body.token : undefined,
        clearToken: req.body?.clearToken === true,
        enabled: typeof req.body?.enabled === 'boolean' ? req.body.enabled : undefined,
        allowedUsers: Array.isArray(req.body?.allowedUsers)
          ? req.body.allowedUsers.map(String)
          : undefined,
        lang,
      });
      res.json(updated);
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : lang === 'en'
              ? 'Failed to update Telegram bot settings'
              : 'Не удалось обновить настройки Telegram-бота',
      });
    }
  });

  app.post('/api/telegram/pair', requireWebSessionMiddleware, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const lang = getRequestLang(req);
    try {
      const pairing = generateTelegramPairingCode(lang);
      res.json(pairing);
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : lang === 'en'
              ? 'Failed to generate pairing code'
              : 'Не удалось создать код привязки',
      });
    }
  });

  app.post('/api/telegram/test', requireWebSessionMiddleware, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const lang = getRequestLang(req);
    try {
      const result = await testTelegramBotConnection(lang);
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : lang === 'en'
              ? 'Failed to connect to Telegram Bot API'
              : 'Не удалось подключиться к Telegram Bot API',
      });
    }
  });

  // --- Serve Frontend ---
  const publicDir = path.resolve(__dirname, 'public');
  if (fs.existsSync(publicDir)) {
    app.use(express.static(publicDir));
  }

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Dropkeep server listening on http://0.0.0.0:${PORT}`);
    startTelegramBotIfConfigured();
  });

  const shutdown = () => {
    void stopTelegramBot();
    server.close();
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

startServer().catch((err) => {
  console.error('Failed to start Dropkeep server:', err);
  process.exit(1);
});
