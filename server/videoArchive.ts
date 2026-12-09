import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { getInternalScraperProxyConfig } from './scraper.ts';
import { assertSafeFetchUrl } from './security.ts';
import type { BookmarkRecord, VideoQuality, VideoSubtitleTrack } from './types.ts';
import { extractYouTubeVideoId } from './youtube.ts';

const DATA_DIR = path.resolve(process.env.DATA_DIR || './data');
export const VIDEOS_DIR = path.resolve(DATA_DIR, 'videos');

if (!fs.existsSync(VIDEOS_DIR)) {
  fs.mkdirSync(VIDEOS_DIR, { recursive: true });
}

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;
const SAFE_LANG_RE = /^[a-zA-Z0-9_-]{2,24}$/;
const VALID_QUALITIES = new Set<VideoQuality>(['360', '480', '720', '1080', 'best']);
const VIDEO_EXTENSIONS = ['mp4', 'webm', 'mkv'] as const;
const MAX_CONCURRENT_JOBS = 3;

const LANG_LABELS: Record<string, string> = {
  ru: 'Русский',
  en: 'English',
  uk: 'Українська',
  de: 'Deutsch',
  fr: 'Français',
  es: 'Español',
  it: 'Italiano',
  pt: 'Português',
  ja: '日本語',
  ko: '한국어',
  zh: '中文',
  pl: 'Polski',
  tr: 'Türkçe',
  ar: 'العربية',
};

export interface VideoDownloadJob {
  bookmarkId: string;
  status: 'running' | 'completed' | 'error';
  stage: 'probe' | 'downloading' | 'merging' | 'subtitles' | 'done' | 'error';
  quality: VideoQuality;
  progress: number;
  speed?: string;
  eta?: string;
  message?: string;
  startedAt: string;
  finishedAt?: string;
  error?: string;
}

export interface VideoFileInfo {
  filePath: string;
  contentType: string;
  extension: string;
  sizeBytes: number;
}

interface YtDlpStatusCache {
  available: boolean;
  binPath: string;
  version: string;
  checkedAt: number;
}

let cachedYtDlp: YtDlpStatusCache | null = null;
const activeJobs = new Map<string, VideoDownloadJob>();

export function normalizeVideoQuality(raw: unknown): VideoQuality {
  if (typeof raw === 'string' && VALID_QUALITIES.has(raw as VideoQuality)) {
    return raw as VideoQuality;
  }
  return '720';
}

function getVideoFormatSelector(quality: VideoQuality): string {
  switch (quality) {
    case '360':
      return 'bv*[height<=360][ext=mp4]+ba[ext=m4a]/b[height<=360][ext=mp4]/bv*[height<=360]+ba/b[height<=360]/best';
    case '480':
      return 'bv*[height<=480][ext=mp4]+ba[ext=m4a]/b[height<=480][ext=mp4]/bv*[height<=480]+ba/b[height<=480]/best';
    case '1080':
      return 'bv*[height<=1080][ext=mp4]+ba[ext=m4a]/b[height<=1080][ext=mp4]/bv*[height<=1080]+ba/b[height<=1080]/best';
    case 'best':
      return 'bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/best';
    case '720':
    default:
      return 'bv*[height<=720][ext=mp4]+ba[ext=m4a]/b[height<=720][ext=mp4]/bv*[height<=720]+ba/b[height<=720]/best';
  }
}

function execFileAsync(
  cmd: string,
  args: string[],
  timeoutMs = 15_000
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      cmd,
      args,
      {
        timeout: timeoutMs,
        maxBuffer: 12 * 1024 * 1024,
        shell: false,
      },
      (err, stdout, stderr) => {
        if (err) {
          const e = new Error(
            (stderr || err.message || 'Ошибка выполнения yt-dlp').trim()
          );
          reject(e);
          return;
        }
        resolve({ stdout: stdout || '', stderr: stderr || '' });
      }
    );
  });
}

export async function checkYtDlpAvailability(): Promise<{
  available: boolean;
  binPath: string;
  version: string;
}> {
  const now = Date.now();
  if (cachedYtDlp && now - cachedYtDlp.checkedAt < 60_000) {
    return {
      available: cachedYtDlp.available,
      binPath: cachedYtDlp.binPath,
      version: cachedYtDlp.version,
    };
  }

  const candidates = [
    process.env.YTDLP_PATH?.trim() || '',
    'yt-dlp',
    '/usr/local/bin/yt-dlp',
    '/usr/bin/yt-dlp',
  ].filter(Boolean);

  for (const bin of candidates) {
    try {
      const { stdout } = await execFileAsync(bin, ['--version'], 4000);
      const version = stdout.trim().split('\n')[0] || 'unknown';
      cachedYtDlp = { available: true, binPath: bin, version, checkedAt: now };
      return { available: true, binPath: bin, version };
    } catch {
      // Try next candidate
    }
  }

  cachedYtDlp = { available: false, binPath: '', version: '', checkedAt: now };
  return { available: false, binPath: '', version: '' };
}

function assertSafeBookmarkId(bookmarkId: string): void {
  if (!SAFE_ID_RE.test(bookmarkId)) {
    throw new Error('Некорректный идентификатор закладки');
  }
}

function resolveInsideVideosDir(fileName: string): string {
  const candidate = path.resolve(VIDEOS_DIR, fileName);
  if (!candidate.startsWith(VIDEOS_DIR + path.sep)) {
    throw new Error('Недопустимый путь к файлу видео');
  }
  return candidate;
}

export function getVideoFileInfo(bookmarkId: string): VideoFileInfo | null {
  try {
    assertSafeBookmarkId(bookmarkId);
    for (const ext of VIDEO_EXTENSIONS) {
      const candidate = resolveInsideVideosDir(`${bookmarkId}.${ext}`);
      if (fs.existsSync(candidate)) {
        const stat = fs.statSync(candidate);
        if (!stat.isFile() || stat.size <= 0) continue;
        const contentType =
          ext === 'mp4'
            ? 'video/mp4'
            : ext === 'webm'
              ? 'video/webm'
              : 'video/x-matroska';
        return {
          filePath: candidate,
          contentType,
          extension: ext,
          sizeBytes: stat.size,
        };
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function getSubtitleFileInfo(
  bookmarkId: string,
  rawFileName: string
): { filePath: string; contentType: string } | null {
  try {
    assertSafeBookmarkId(bookmarkId);
    const cleanName = path.basename(rawFileName);
    if (cleanName !== rawFileName) return null;
    const prefix = `${bookmarkId}.`;
    if (!cleanName.startsWith(prefix) || !cleanName.endsWith('.vtt')) return null;
    const langPart = cleanName.slice(prefix.length, -4);
    if (!SAFE_LANG_RE.test(langPart)) return null;

    const candidate = resolveInsideVideosDir(cleanName);
    if (!fs.existsSync(candidate)) return null;
    return { filePath: candidate, contentType: 'text/vtt; charset=utf-8' };
  } catch {
    return null;
  }
}

function cleanupTempFiles(bookmarkId: string): void {
  try {
    if (!fs.existsSync(VIDEOS_DIR)) return;
    const files = fs.readdirSync(VIDEOS_DIR);
    for (const file of files) {
      if (file.startsWith(`${bookmarkId}.dl.`)) {
        const full = resolveInsideVideosDir(file);
        try {
          fs.unlinkSync(full);
        } catch {
          // ignore
        }
      }
    }
  } catch {
    // ignore
  }
}

export function removeVideoFiles(bookmarkId: string): void {
  try {
    assertSafeBookmarkId(bookmarkId);
    if (!fs.existsSync(VIDEOS_DIR)) return;
    const files = fs.readdirSync(VIDEOS_DIR);
    for (const file of files) {
      if (file.startsWith(`${bookmarkId}.`)) {
        const full = resolveInsideVideosDir(file);
        try {
          fs.unlinkSync(full);
        } catch {
          // ignore
        }
      }
    }
  } catch {
    // ignore
  }
}

export function getTotalVideosSizeBytes(): number {
  try {
    if (!fs.existsSync(VIDEOS_DIR)) return 0;
    const files = fs.readdirSync(VIDEOS_DIR);
    let total = 0;
    for (const file of files) {
      if (file.includes('.dl.') || file.endsWith('.part')) continue;
      const full = resolveInsideVideosDir(file);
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

export function getVideoDownloadJob(bookmarkId: string): VideoDownloadJob | null {
  return activeJobs.get(bookmarkId) || null;
}

interface ProbeSubtitleDecision {
  useOfficialSubs: boolean;
  useAutoSubs: boolean;
  subLangs: string[];
  originalLang: string;
}

function formatSubtitleLabel(langCode: string, isAuto: boolean): string {
  const base = langCode.replace(/-orig$/i, '').split('-')[0].toLowerCase();
  const displayName = LANG_LABELS[base] || langCode.toUpperCase();
  return isAuto ? `${displayName} (авто)` : displayName;
}

interface YtDlpJsonInfo {
  title?: string;
  description?: string;
  uploader?: string;
  channel?: string;
  duration?: number;
  language?: string | null;
  subtitles?: Record<string, unknown>;
  automatic_captions?: Record<string, unknown>;
}

export function decideSubtitlePlan(info: YtDlpJsonInfo): ProbeSubtitleDecision {
  const origLangRaw = typeof info.language === 'string' ? info.language.trim() : '';
  const origLower = origLangRaw.toLowerCase();
  const origBase = origLower.split('-')[0];

  const officialKeys = Object.keys(info.subtitles || {}).filter(
    (k) => k && k.toLowerCase() !== 'live_chat'
  );

  if (officialKeys.length > 0) {
    const picked: string[] = [];
    const findMatch = (targetLower: string, targetBase: string) =>
      officialKeys.find((k) => k.toLowerCase() === targetLower) ||
      officialKeys.find((k) => k.toLowerCase().split('-')[0] === targetBase);

    if (origLower) {
      const origMatch = findMatch(origLower, origBase);
      if (origMatch) picked.push(origMatch);
    }
    const ruMatch = findMatch('ru', 'ru');
    if (ruMatch && !picked.includes(ruMatch)) {
      picked.push(ruMatch);
    }
    if (picked.length === 0) {
      const enMatch = findMatch('en', 'en');
      picked.push(enMatch || officialKeys[0]);
    }
    return {
      useOfficialSubs: true,
      useAutoSubs: false,
      subLangs: picked.slice(0, 2),
      originalLang: origLangRaw,
    };
  }

  // No official subtitles -> pick ONLY auto-generated captions in the video's original language
  const autoKeys = Object.keys(info.automatic_captions || {}).filter(
    (k) => k && k.toLowerCase() !== 'live_chat'
  );
  if (autoKeys.length > 0) {
    const pickedAuto =
      (origLower && autoKeys.find((k) => k.toLowerCase() === `${origLower}-orig`)) ||
      (origBase && autoKeys.find((k) => k.toLowerCase() === `${origBase}-orig`)) ||
      autoKeys.find((k) => k.toLowerCase().endsWith('-orig')) ||
      (origLower && autoKeys.find((k) => k.toLowerCase() === origLower)) ||
      (origBase && autoKeys.find((k) => k.toLowerCase().split('-')[0] === origBase)) ||
      autoKeys.find((k) => k.toLowerCase() === 'en' || k.toLowerCase().startsWith('en-')) ||
      autoKeys.find((k) => k.toLowerCase() === 'ru' || k.toLowerCase().startsWith('ru-')) ||
      autoKeys[0];

    return {
      useOfficialSubs: false,
      useAutoSubs: true,
      subLangs: pickedAuto ? [pickedAuto] : [],
      originalLang: origLangRaw,
    };
  }

  return {
    useOfficialSubs: false,
    useAutoSubs: false,
    subLangs: [],
    originalLang: origLangRaw,
  };
}

async function probeVideoWithYtDlp(
  binPath: string,
  canonicalUrl: string,
  proxyUrl?: string
): Promise<YtDlpJsonInfo> {
  const args = [
    '--dump-single-json',
    '--no-download',
    '--no-playlist',
    '--no-warnings',
    '--js-runtimes',
    'node',
  ];
  if (proxyUrl) {
    args.push('--proxy', proxyUrl);
  }
  args.push(canonicalUrl);

  const { stdout } = await execFileAsync(binPath, args, 25_000);
  return JSON.parse(stdout) as YtDlpJsonInfo;
}

function runYtDlpDownloadProcess(
  binPath: string,
  args: string[],
  onProgress: (patch: Partial<VideoDownloadJob>) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(binPath, args, {
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stderrBuf = '';
    let stdoutRemainder = '';

    const handleLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return;

      const dlMatch = trimmed.match(
        /^\[download\]\s+(\d+(?:\.\d+)?)%(?:.*?at\s+(\S+))?(?:.*?ETA\s+(\S+))?/i
      );
      if (dlMatch) {
        const pct = Math.min(99, Math.max(0, Math.round(parseFloat(dlMatch[1]))));
        onProgress({
          stage: 'downloading',
          progress: pct,
          speed: dlMatch[2] || undefined,
          eta: dlMatch[3] || undefined,
          message: `Загрузка: ${pct}%`,
        });
        return;
      }

      if (trimmed.includes('[Merger]') || trimmed.includes('Merging formats')) {
        onProgress({
          stage: 'merging',
          progress: 96,
          message: 'Объединение видео и аудио...',
        });
        return;
      }

      if (trimmed.includes('[info]') && trimmed.includes('subtitles')) {
        onProgress({
          stage: 'subtitles',
          message: 'Скачивание субтитров...',
        });
      }
    };

    child.stdout.on('data', (chunk: Buffer) => {
      stdoutRemainder += chunk.toString('utf8');
      const lines = stdoutRemainder.split(/\r?\n/);
      stdoutRemainder = lines.pop() || '';
      for (const l of lines) handleLine(l);
    });

    child.stderr.on('data', (chunk: Buffer) => {
      stderrBuf += chunk.toString('utf8');
      if (stderrBuf.length > 4000) {
        stderrBuf = stderrBuf.slice(-4000);
      }
    });

    child.on('error', (err) => reject(err));
    child.on('close', (code) => {
      if (stdoutRemainder) handleLine(stdoutRemainder);
      if (code === 0) {
        resolve();
      } else {
        const errMsg = stderrBuf
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => l && !l.startsWith('WARNING:'))
          .slice(-3)
          .join(' ')
          .slice(0, 260);
        reject(new Error(errMsg || `yt-dlp завершился с кодом ${code}`));
      }
    });
  });
}

export async function startYouTubeDownloadJob(
  bookmark: BookmarkRecord,
  rawQuality: unknown,
  onCompleted: (result: {
    sizeBytes: number;
    quality: VideoQuality;
    downloadedAt: string;
    subtitles: VideoSubtitleTrack[];
    readerContent?: string;
    title?: string;
  }) => void
): Promise<VideoDownloadJob> {
  assertSafeBookmarkId(bookmark.id);
  const videoId = extractYouTubeVideoId(bookmark.url);
  if (!videoId) {
    throw new Error('Закладка не является ссылкой на YouTube-видео');
  }

  const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
  await assertSafeFetchUrl(canonicalUrl);

  const existingJob = activeJobs.get(bookmark.id);
  if (existingJob && existingJob.status === 'running') {
    return existingJob;
  }

  const runningCount = Array.from(activeJobs.values()).filter(
    (j) => j.status === 'running'
  ).length;
  if (runningCount >= MAX_CONCURRENT_JOBS) {
    throw new Error('Одновременно выполняется слишком много загрузок видео. Дождитесь завершения текущей.');
  }

  const ytStatus = await checkYtDlpAvailability();
  if (!ytStatus.available) {
    throw new Error(
      'Утилита yt-dlp не найдена на сервере. В Docker-образе Dropkeep она устанавливается автоматически.'
    );
  }

  const quality = normalizeVideoQuality(rawQuality);
  const job: VideoDownloadJob = {
    bookmarkId: bookmark.id,
    status: 'running',
    stage: 'probe',
    quality,
    progress: 0,
    message: 'Анализ форматов и субтитров...',
    startedAt: new Date().toISOString(),
  };
  activeJobs.set(bookmark.id, job);

  const updateJob = (patch: Partial<VideoDownloadJob>) => {
    const curr = activeJobs.get(bookmark.id);
    if (curr && curr.status === 'running') {
      Object.assign(curr, patch);
    }
  };

  // Run asynchronously so HTTP POST responds right away and client can poll progress
  void (async () => {
    cleanupTempFiles(bookmark.id);
    const proxyCfg = getInternalScraperProxyConfig();

    const executeAttempt = async (proxyUrl?: string): Promise<YtDlpJsonInfo> => {
      updateJob({ stage: 'probe', progress: 3, message: 'Поиск доступных потоков и субтитров...' });
      const info = await probeVideoWithYtDlp(ytStatus.binPath, canonicalUrl, proxyUrl);
      const subPlan = decideSubtitlePlan(info);

      const outputTemplate = resolveInsideVideosDir(`${bookmark.id}.dl.%(ext)s`);
      const args: string[] = [
        '--no-playlist',
        '--newline',
        '--no-mtime',
        '--js-runtimes',
        'node',
        '-f',
        getVideoFormatSelector(quality),
        '--merge-output-format',
        'mp4',
        '-o',
        outputTemplate,
      ];

      if (proxyUrl) {
        args.push('--proxy', proxyUrl);
      }

      if (subPlan.subLangs.length > 0) {
        if (subPlan.useOfficialSubs) {
          args.push('--write-subs');
        } else if (subPlan.useAutoSubs) {
          args.push('--write-auto-subs');
        }
        args.push('--sub-langs', subPlan.subLangs.join(','));
        args.push('--sub-format', 'vtt/srt/best');
        args.push('--convert-subs', 'vtt');
      }

      args.push(canonicalUrl);

      updateJob({ stage: 'downloading', progress: 6, message: `Скачивание (${quality === 'best' ? 'Макс.' : `${quality}p`})...` });
      await runYtDlpDownloadProcess(ytStatus.binPath, args, updateJob);

      // Locate downloaded temp video file & subtitles inside VIDEOS_DIR
      const dirEntries = fs.readdirSync(VIDEOS_DIR);
      let tempVideoFile = '';
      let tempVideoExt = '';
      for (const ext of VIDEO_EXTENSIONS) {
        const candidate = `${bookmark.id}.dl.${ext}`;
        if (dirEntries.includes(candidate)) {
          tempVideoFile = resolveInsideVideosDir(candidate);
          tempVideoExt = ext;
          break;
        }
      }

      if (!tempVideoFile || !fs.existsSync(tempVideoFile) || fs.statSync(tempVideoFile).size <= 0) {
        throw new Error('yt-dlp завершился без сохранения видеофайла');
      }

      // Remove old final video & old subtitles before moving the new download in place
      for (const ext of VIDEO_EXTENSIONS) {
        const oldVid = resolveInsideVideosDir(`${bookmark.id}.${ext}`);
        if (fs.existsSync(oldVid)) {
          try {
            fs.unlinkSync(oldVid);
          } catch {
            // ignore
          }
        }
      }
      for (const file of dirEntries) {
        if (file.startsWith(`${bookmark.id}.`) && !file.startsWith(`${bookmark.id}.dl.`) && file.endsWith('.vtt')) {
          try {
            fs.unlinkSync(resolveInsideVideosDir(file));
          } catch {
            // ignore
          }
        }
      }

      // Rename subtitles: <id>.dl.<lang>.vtt -> <id>.<lang>.vtt
      const savedSubtitles: VideoSubtitleTrack[] = [];
      for (const file of dirEntries) {
        const dlPrefix = `${bookmark.id}.dl.`;
        if (!file.startsWith(dlPrefix) || !file.endsWith('.vtt')) continue;
        const rawLang = file.slice(dlPrefix.length, -4);
        const safeLang = rawLang.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 24) || 'und';
        const destName = `${bookmark.id}.${safeLang}.vtt`;
        const srcPath = resolveInsideVideosDir(file);
        const destPath = resolveInsideVideosDir(destName);
        fs.renameSync(srcPath, destPath);
        savedSubtitles.push({
          lang: safeLang,
          label: formatSubtitleLabel(rawLang, !subPlan.useOfficialSubs),
          isAuto: !subPlan.useOfficialSubs,
          filename: destName,
        });
      }

      const finalVideoPath = resolveInsideVideosDir(`${bookmark.id}.${tempVideoExt}`);
      fs.renameSync(tempVideoFile, finalVideoPath);
      const sizeBytes = fs.statSync(finalVideoPath).size;
      const downloadedAt = new Date().toISOString();

      let nextReader = bookmark.reader_content || '';
      if (info.description && info.description.trim() && !nextReader.includes('Описание видео:')) {
        const authorLine = info.channel || info.uploader || '';
        const header = ['YouTube видео', authorLine ? `Канал: ${authorLine}` : '']
          .filter(Boolean)
          .join(' · ');
        nextReader = `${header}\n\nОписание видео:\n${info.description.trim().slice(0, 5000)}`.slice(0, 15_000);
      }

      onCompleted({
        sizeBytes,
        quality: quality === 'best' ? 'best' : quality,
        downloadedAt,
        subtitles: savedSubtitles,
        readerContent: nextReader !== bookmark.reader_content ? nextReader : undefined,
        title:
          info.title && (!bookmark.title || bookmark.title.startsWith('YouTube ('))
            ? info.title.trim().slice(0, 240)
            : undefined,
      });

      return info;
    };

    try {
      if (proxyCfg && proxyCfg.mode === 'always') {
        await executeAttempt(proxyCfg.url);
      } else {
        try {
          await executeAttempt(undefined);
        } catch (directErr) {
          if (proxyCfg && proxyCfg.mode === 'fallback') {
            cleanupTempFiles(bookmark.id);
            updateJob({ message: 'Прямая загрузка не удалась, пробую через прокси...' });
            await executeAttempt(proxyCfg.url);
          } else {
            throw directErr;
          }
        }
      }

      const doneJob = activeJobs.get(bookmark.id);
      if (doneJob) {
        doneJob.status = 'completed';
        doneJob.stage = 'done';
        doneJob.progress = 100;
        doneJob.speed = undefined;
        doneJob.eta = undefined;
        doneJob.message = 'Видео сохранено';
        doneJob.finishedAt = new Date().toISOString();
      }
    } catch (err) {
      cleanupTempFiles(bookmark.id);
      const failedJob = activeJobs.get(bookmark.id);
      if (failedJob) {
        failedJob.status = 'error';
        failedJob.stage = 'error';
        failedJob.error =
          err instanceof Error ? err.message : 'Не удалось скачать видео через yt-dlp';
        failedJob.message = failedJob.error;
        failedJob.finishedAt = new Date().toISOString();
      }
    }
  })();

  return job;
}
