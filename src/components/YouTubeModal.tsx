import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Film,
  Folder,
  Globe,
  Loader2,
  Play,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Star,
  Subtitles,
  Trash2,
  User,
  X,
  Youtube,
} from 'lucide-react';
import { api } from '../api';
import { trStatic, useI18n, type Lang } from '../i18n';
import type {
  AiSummaryData,
  Bookmark,
  Collection,
  VideoDownloadJob,
  VideoQuality,
  YouTubeVideoDetails,
} from '../types';
import {
  extractYouTubeVideoId,
  formatBytes,
  formatShortDate,
  isSafeExternalHref,
} from '../utils/icons';
import {
  OfflineVideoPlayer,
  type LoadedSubtitleTrack,
  type VideoChapterPoint,
} from './OfflineVideoPlayer';

interface YouTubeModalProps {
  bookmark: Bookmark;
  collections: Collection[];
  aiConfigured: boolean;
  onClose: () => void;
  onUpdated: (bookmark: Bookmark) => void;
  onOpenInspector: (bookmark: Bookmark) => void;
  onClickTag: (tag: string) => void;
  onDataChanged: () => void;
}

const QUALITY_OPTIONS: Array<{ value: VideoQuality; label: string; labelEn?: string }> = [
  { value: '360', label: '360p' },
  { value: '480', label: '480p' },
  { value: '720', label: '720p (по умолч.)', labelEn: '720p (default)' },
  { value: '1080', label: '1080p' },
  { value: 'best', label: 'Максимум', labelEn: 'Best available' },
];

const STAGE_LABELS: Record<VideoDownloadJob['stage'], { ru: string; en: string }> = {
  probe: { ru: 'Анализ видео и субтитров...', en: 'Analyzing video and subtitles...' },
  downloading: { ru: 'Скачивание видео...', en: 'Downloading video...' },
  merging: { ru: 'Сборка MP4 (видео + звук)...', en: 'Merging MP4 (video + audio)...' },
  subtitles: { ru: 'Загрузка субтитров...', en: 'Downloading subtitles...' },
  done: { ru: 'Готово', en: 'Done' },
  error: { ru: 'Ошибка загрузки', en: 'Download failed' },
};

function formatDuration(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return '';
  const sec = Math.floor(totalSeconds);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatQualityBadge(q: string, lang: Lang): string {
  if (!q) return '';
  return q === 'best' ? trStatic('Макс.', 'Max', lang) : `${q}p`;
}

function parseSavedSummary(raw: string): AiSummaryData | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed) as Partial<AiSummaryData>;
    if (
      parsed &&
      typeof parsed === 'object' &&
      (parsed.tldr || (Array.isArray(parsed.bullets) && parsed.bullets.length > 0))
    ) {
      return {
        tldr: typeof parsed.tldr === 'string' ? parsed.tldr : '',
        bullets: Array.isArray(parsed.bullets) ? parsed.bullets.map(String).filter(Boolean) : [],
        model: typeof parsed.model === 'string' ? parsed.model : undefined,
        created_at: typeof parsed.created_at === 'string' ? parsed.created_at : undefined,
      };
    }
  } catch {
    return { tldr: trimmed, bullets: [] };
  }
  return null;
}

function parseTimestampToSeconds(ts: string): number | null {
  const parts = ts.trim().split(':').map((p) => Number.parseInt(p, 10));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 2) {
    const [m, s] = parts;
    if (s >= 60) return null;
    return m * 60 + s;
  }
  if (parts.length === 3) {
    const [h, m, s] = parts;
    if (m >= 60 || s >= 60) return null;
    return h * 3600 + m * 60 + s;
  }
  return null;
}

function parseChaptersList(
  rawChapters: string[],
  fallbackDescription: string
): VideoChapterPoint[] {
  const result: VideoChapterPoint[] = [];
  const seenSeconds = new Set<number>();

  const pushEntry = (timeLabel: string, label: string) => {
    const sec = parseTimestampToSeconds(timeLabel);
    if (sec === null) return;
    if (seenSeconds.has(sec)) return;
    seenSeconds.add(sec);
    result.push({
      seconds: sec,
      timeLabel,
      label: label.replace(/^[-–—:|•·\s]+/, '').trim() || timeLabel,
    });
  };

  if (rawChapters.length > 0) {
    for (const line of rawChapters) {
      const m = line.match(/^((?:\d{1,2}:)?\d{1,2}:\d{2})\s*(?:[-–—:|•·]\s*)?(.*)$/);
      if (m) pushEntry(m[1], m[2]);
    }
  }

  if (result.length === 0 && fallbackDescription) {
    for (const rawLine of fallbackDescription.split(/\r?\n/)) {
      if (result.length >= 40) break;
      const line = rawLine.trim();
      if (!line) continue;
      const m = line.match(
        /^[\[(]?((?:\d{1,2}:)?\d{1,2}:\d{2})[\])]?\s*(?:[-–—:|•·]\s*)?(.{2,140})$/
      );
      if (m && !/^https?:\/\//i.test(m[2].trim())) {
        pushEntry(m[1], m[2]);
      }
    }
    if (result.length < 2) {
      return [];
    }
  }

  return result;
}

function renderTextWithTimestamps(
  text: string,
  onSeek: (seconds: number) => void
): ReactNode {
  const tokenRegex = /\b((?:\d{1,2}:)?\d{1,2}:\d{2})\b/g;
  const parts: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    const ts = match[1];
    const sec = parseTimestampToSeconds(ts);
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    if (sec !== null) {
      parts.push(
        <button
          key={`ts-${keyIdx++}-${match.index}`}
          type="button"
          onClick={() => onSeek(sec)}
          title={trStatic(`Перейти к ${ts}`, `Jump to ${ts}`)}
          className="inline font-semibold tabular-nums text-[#0B72E7] dark:text-[#58A6FF] hover:underline cursor-pointer"
        >
          {ts}
        </button>
      );
    } else {
      parts.push(ts);
    }
    lastIndex = match.index + ts.length;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}

export function YouTubeModal({
  bookmark,
  collections,
  aiConfigured,
  onClose,
  onUpdated,
  onOpenInspector,
  onClickTag,
  onDataChanged,
}: YouTubeModalProps) {
  const { lang, tr } = useI18n();
  const videoId = useMemo(() => extractYouTubeVideoId(bookmark.url), [bookmark.url]);
  const safeHref = isSafeExternalHref(bookmark.url);
  const hasOfflineVideo = bookmark.video_size > 0;

  const scrollBodyRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const [quality, setQuality] = useState<VideoQuality>(() => {
    const q = bookmark.video_quality;
    if (q === '360' || q === '480' || q === '720' || q === '1080' || q === 'best') return q;
    return '720';
  });
  const [playerMode, setPlayerMode] = useState<'offline' | 'preview'>(
    hasOfflineVideo ? 'offline' : 'preview'
  );
  const [embedActive, setEmbedActive] = useState(false);
  const [embedStartSeconds, setEmbedStartSeconds] = useState(0);
  const [seekRequest, setSeekRequest] = useState<{ seconds: number; nonce: number } | null>(null);

  const [details, setDetails] = useState<YouTubeVideoDetails | null>(null);
  const [loadingDetails, setLoadingDetails] = useState(true);

  const [ytAvailable, setYtAvailable] = useState<boolean | null>(null);
  const [ytVersion, setYtVersion] = useState('');
  const [job, setJob] = useState<VideoDownloadJob | null>(null);
  const [actionError, setActionError] = useState('');
  const [startingDownload, setStartingDownload] = useState(false);
  const [deletingVideo, setDeletingVideo] = useState(false);
  const [downloadingFile, setDownloadingFile] = useState(false);

  const [descExpanded, setDescExpanded] = useState(false);
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [loadedSubtitles, setLoadedSubtitles] = useState<LoadedSubtitleTrack[]>([]);

  const [summaryBusy, setSummaryBusy] = useState(false);
  const [summaryCopied, setSummaryCopied] = useState(false);
  const [summaryError, setSummaryError] = useState('');

  const prevHasOfflineRef = useRef(hasOfflineVideo);

  useEffect(() => {
    if (!prevHasOfflineRef.current && hasOfflineVideo) {
      setPlayerMode('offline');
      setEmbedActive(false);
    } else if (prevHasOfflineRef.current && !hasOfflineVideo) {
      setPlayerMode('preview');
    }
    prevHasOfflineRef.current = hasOfflineVideo;
  }, [hasOfflineVideo]);

  // Fetch YouTube video details (author, full description, chapters, transcript)
  useEffect(() => {
    let cancelled = false;
    setLoadingDetails(true);
    setDetails(null);

    api
      .getYouTubeDetails(bookmark.id)
      .then((res) => {
        if (cancelled) return;
        setDetails(res.details);
        if (res.bookmark && res.bookmark.id === bookmark.id) {
          onUpdated(res.bookmark);
        }
      })
      .catch(() => {
        // Fallback smoothly to saved bookmark metadata
      })
      .finally(() => {
        if (!cancelled) setLoadingDetails(false);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookmark.id]);

  // Fetch initial yt-dlp availability and active job status
  useEffect(() => {
    let cancelled = false;

    api
      .getYouTubeStatus(bookmark.id)
      .then((res) => {
        if (cancelled) return;
        setYtAvailable(res.available);
        setYtVersion(res.version || '');
        setJob(res.job);
        if (res.bookmark && res.bookmark.id === bookmark.id) {
          onUpdated(res.bookmark);
        }
      })
      .catch(() => {
        if (!cancelled) setYtAvailable(false);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookmark.id]);

  // Poll yt-dlp download progress while running
  const isJobRunning = job?.status === 'running';
  useEffect(() => {
    if (!isJobRunning) return;
    let cancelled = false;

    const timer = window.setInterval(async () => {
      try {
        const res = await api.getYouTubeStatus(bookmark.id);
        if (cancelled) return;
        setYtAvailable(res.available);
        setYtVersion(res.version || '');
        setJob(res.job);

        if (res.job && res.job.status !== 'running') {
          onUpdated(res.bookmark);
          onDataChanged();
          if (res.job.status === 'completed') {
            setPlayerMode('offline');
            setEmbedActive(false);
          } else if (res.job.status === 'error' && res.job.error) {
            setActionError(res.job.error);
          }
        }
      } catch {
        // Keep polling transiently if brief network hiccup
      }
    }, 900);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [bookmark.id, isJobRunning, onDataChanged, onUpdated]);

  // Fetch VTT subtitles as text for the custom centered subtitle renderer
  useEffect(() => {
    const subs = bookmark.video_subtitles || [];
    if (!hasOfflineVideo || subs.length === 0) {
      setLoadedSubtitles([]);
      return;
    }

    let cancelled = false;

    Promise.all(
      subs.map(async (sub): Promise<LoadedSubtitleTrack | null> => {
        try {
          const vttText = await api.fetchSubtitleText(bookmark.id, sub.filename);
          return {
            filename: sub.filename,
            lang: sub.lang,
            label: sub.label,
            isAuto: sub.isAuto,
            vttText,
          };
        } catch {
          return null;
        }
      })
    ).then((items) => {
      if (cancelled) return;
      setLoadedSubtitles(items.filter((x): x is LoadedSubtitleTrack => Boolean(x)));
    });

    return () => {
      cancelled = true;
    };
  }, [bookmark.id, hasOfflineVideo, bookmark.video_downloaded_at, bookmark.video_subtitles]);

  const collectionTitle = useMemo(() => {
    if (!bookmark.collection_id) return null;
    return collections.find((c) => c.id === bookmark.collection_id)?.title || null;
  }, [collections, bookmark.collection_id]);

  const posterUrl = useMemo(() => {
    if (bookmark.cover && (isSafeExternalHref(bookmark.cover) || bookmark.cover.startsWith('/api/'))) {
      return bookmark.cover;
    }
    if (details?.cover && isSafeExternalHref(details.cover)) {
      return details.cover;
    }
    if (videoId) {
      return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
    }
    return '';
  }, [bookmark.cover, details?.cover, videoId]);

  const descriptionText = useMemo(() => {
    const raw = (details?.description || bookmark.excerpt || '').trim();
    if (raw) return raw;
    if (bookmark.reader_content) {
      const cleaned = bookmark.reader_content
        .replace(/^Канал:\s*.*$/im, '')
        .replace(/^Описание:\s*/im, '')
        .trim();
      return cleaned;
    }
    return '';
  }, [details?.description, bookmark.excerpt, bookmark.reader_content]);

  const parsedChapters = useMemo(
    () => parseChaptersList(details?.chapters || [], descriptionText),
    [details?.chapters, descriptionText]
  );

  const savedSummary = useMemo(() => parseSavedSummary(bookmark.ai_summary), [bookmark.ai_summary]);

  const authorName = details?.author || '';
  const durationLabel = details?.lengthSeconds ? formatDuration(details.lengthSeconds) : '';
  const shouldClampDescription =
    descriptionText.length > 260 || descriptionText.split('\n').length > 4;

  const handleSeekTo = useCallback(
    (seconds: number) => {
      const target = Math.max(0, seconds);
      scrollBodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });

      if (hasOfflineVideo && playerMode === 'offline') {
        setSeekRequest({ seconds: target, nonce: Date.now() });
        return;
      }

      if (!videoId) return;
      if (!embedActive) {
        setEmbedStartSeconds(Math.floor(target));
        setEmbedActive(true);
        return;
      }

      const win = iframeRef.current?.contentWindow;
      if (win) {
        win.postMessage(
          JSON.stringify({ event: 'command', func: 'seekTo', args: [target, true] }),
          'https://www.youtube-nocookie.com'
        );
        win.postMessage(
          JSON.stringify({ event: 'command', func: 'playVideo', args: [] }),
          'https://www.youtube-nocookie.com'
        );
      }
    },
    [hasOfflineVideo, playerMode, videoId, embedActive]
  );

  const handleToggleFavorite = async () => {
    try {
      const updated = await api.updateBookmark(bookmark.id, {
        is_favorite: !bookmark.is_favorite,
      });
      onUpdated(updated);
      onDataChanged();
    } catch {
      // ignore
    }
  };

  const handleStartDownload = async () => {
    setActionError('');
    setStartingDownload(true);
    try {
      const res = await api.startYouTubeDownload(bookmark.id, quality);
      setJob(res.job);
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : tr('Не удалось запустить загрузку', 'Failed to start download')
      );
    } finally {
      setStartingDownload(false);
    }
  };

  const handleDeleteVideo = async () => {
    setActionError('');
    setDeletingVideo(true);
    try {
      const updated = await api.deleteDownloadedVideo(bookmark.id);
      setJob(null);
      setPlayerMode('preview');
      onUpdated(updated);
      onDataChanged();
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : tr('Не удалось удалить файл видео', 'Failed to delete video file')
      );
    } finally {
      setDeletingVideo(false);
    }
  };

  const handleDownloadMp4ToDevice = async () => {
    setActionError('');
    setDownloadingFile(true);
    try {
      await api.downloadSavedVideo(bookmark.id, bookmark.title);
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : tr('Не удалось скачать видеофайл', 'Failed to download video file')
      );
    } finally {
      setDownloadingFile(false);
    }
  };

  const handleGenerateSummary = async () => {
    setSummaryBusy(true);
    setSummaryError('');
    try {
      const res = await api.generateBookmarkSummary(bookmark.id);
      onUpdated(res.bookmark);
      onDataChanged();
    } catch (err) {
      setSummaryError(
        err instanceof Error
          ? err.message
          : tr('Не удалось создать краткую выжимку', 'Failed to generate summary')
      );
    } finally {
      setSummaryBusy(false);
    }
  };

  const handleDeleteSummary = async () => {
    setSummaryBusy(true);
    setSummaryError('');
    try {
      const updated = await api.deleteBookmarkSummary(bookmark.id);
      onUpdated(updated);
      onDataChanged();
    } catch (err) {
      setSummaryError(
        err instanceof Error
          ? err.message
          : tr('Не удалось удалить выжимку', 'Failed to delete summary')
      );
    } finally {
      setSummaryBusy(false);
    }
  };

  const handleCopySummary = () => {
    if (!savedSummary) return;
    const lines: string[] = [];
    if (savedSummary.tldr) lines.push(savedSummary.tldr);
    if (savedSummary.bullets.length > 0) {
      lines.push(...savedSummary.bullets.map((b) => `• ${b}`));
    }
    navigator.clipboard?.writeText(lines.join('\n')).catch(() => {});
    setSummaryCopied(true);
    setTimeout(() => setSummaryCopied(false), 1500);
  };

  const videoSrc = `/api/bookmarks/${encodeURIComponent(bookmark.id)}/video?v=${encodeURIComponent(
    bookmark.video_downloaded_at || String(bookmark.video_size || 1)
  )}`;

  const embedSrc = useMemo(() => {
    if (!videoId) return '';
    const params = new URLSearchParams({
      autoplay: '1',
      rel: '0',
      playsinline: '1',
      enablejsapi: '1',
      hl: lang,
    });
    if (typeof window !== 'undefined' && window.location?.origin) {
      params.set('origin', window.location.origin);
    }
    if (embedStartSeconds > 0) {
      params.set('start', String(embedStartSeconds));
    }
    return `https://www.youtube-nocookie.com/embed/${videoId}?${params.toString()}`;
  }, [videoId, embedStartSeconds, lang]);

  return (
    <div className="fixed inset-0 z-40 flex justify-end sm:items-center sm:justify-center sm:p-5">
      {/* Separate backdrop element so backdrop-blur does not interfere with video/iframe compositing */}
      <div
        onClick={onClose}
        className="fixed inset-0 bg-black/55 sm:backdrop-blur-[2px]"
      />

      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={bookmark.title}
        className="relative z-10 w-full h-full sm:w-[94vw] sm:max-w-[900px] sm:h-auto sm:max-h-[92vh] flex flex-col bg-white dark:bg-[#1E1F23] sm:rounded-2xl border-0 sm:border border-[#E6E8EC] dark:border-[#34373E] shadow-2xl overflow-hidden"
      >
        {/* Top Modal Header */}
        <div className="px-3.5 sm:px-5 py-2.5 sm:py-3 flex items-center justify-between gap-2 border-b border-[#E6E8EC] dark:border-[#2B2D32] shrink-0 bg-white dark:bg-[#1E1F23]">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-7 h-7 rounded-lg bg-[#FEE2E2] dark:bg-[#3B181A] text-[#DC2626] dark:text-[#F87171] flex items-center justify-center shrink-0">
              <Youtube className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <div className="text-[12.5px] font-semibold text-[#181A1F] dark:text-[#F1F3F5] truncate">
                {authorName || tr('Видео YouTube', 'YouTube Video')}
              </div>
              <div className="text-[11px] text-[#7A828F] dark:text-[#8E96A4] truncate">
                {bookmark.domain || 'youtube.com'}
                {durationLabel ? ` · ${durationLabel}` : ''}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
            {hasOfflineVideo && videoId && (
              <button
                type="button"
                onClick={() => {
                  if (playerMode === 'offline') {
                    setPlayerMode('preview');
                    setEmbedStartSeconds(0);
                    setEmbedActive(true);
                  } else {
                    setPlayerMode('offline');
                    setEmbedActive(false);
                  }
                }}
                className="h-8 px-2 sm:px-2.5 rounded-md text-[12px] font-medium inline-flex items-center gap-1.5 bg-[#F4F5F7] dark:bg-[#2A2C31] hover:bg-[#E7E9EE] dark:hover:bg-[#34373E] text-[#181A1F] dark:text-[#F1F3F5] transition-colors cursor-pointer"
                title={
                  playerMode === 'offline'
                    ? tr('Переключиться на онлайн-плеер YouTube', 'Switch to YouTube online player')
                    : tr('Переключиться на скачанное офлайн-видео', 'Switch to downloaded offline video')
                }
              >
                {playerMode === 'offline' ? (
                  <>
                    <Globe className="w-3.5 h-3.5 text-[#0B72E7] dark:text-[#58A6FF]" />
                    <span className="hidden sm:inline">YouTube Embed</span>
                  </>
                ) : (
                  <>
                    <Film className="w-3.5 h-3.5 text-[#16A34A] dark:text-[#4ADE80]" />
                    <span className="hidden sm:inline">{tr('Офлайн-видео', 'Offline video')}</span>
                  </>
                )}
              </button>
            )}

            {safeHref && (
              <a
                href={bookmark.url}
                target="_blank"
                rel="noopener noreferrer"
                title={tr('Открыть на YouTube', 'Open on YouTube')}
                className="h-8 px-2 sm:px-2.5 rounded-md text-[12px] font-medium inline-flex items-center gap-1.5 text-[#5F6672] dark:text-[#A1A7B3] hover:bg-[#F3F4F6] dark:hover:bg-[#2B2D32] hover:text-[#181A1F] dark:hover:text-white transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">YouTube</span>
              </a>
            )}

            <button
              type="button"
              onClick={() => onOpenInspector(bookmark)}
              title={tr('Редактировать свойства и теги', 'Edit properties and tags')}
              className="h-8 px-2 sm:px-2.5 rounded-md text-[12px] font-medium inline-flex items-center gap-1.5 text-[#5F6672] dark:text-[#A1A7B3] hover:bg-[#F3F4F6] dark:hover:bg-[#2B2D32] hover:text-[#181A1F] dark:hover:text-white transition-colors cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{tr('Свойства', 'Details')}</span>
            </button>

            {!bookmark.is_trashed && (
              <button
                type="button"
                onClick={handleToggleFavorite}
                title={bookmark.is_favorite ? tr('Убрать из избранного', 'Remove from favorites') : tr('В избранное', 'Add to favorites')}
                aria-label={bookmark.is_favorite ? tr('Убрать из избранного', 'Remove from favorites') : tr('В избранное', 'Add to favorites')}
                className={`w-8 h-8 rounded-md flex items-center justify-center hover:bg-[#F3F4F6] dark:hover:bg-[#2B2D32] transition-colors cursor-pointer ${
                  bookmark.is_favorite ? 'text-[#D97706]' : 'text-[#5F6672] dark:text-[#A1A7B3]'
                }`}
              >
                <Star className="w-4 h-4" fill={bookmark.is_favorite ? 'currentColor' : 'none'} />
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label={tr('Закрыть', 'Close')}
              className="w-8 h-8 rounded-md flex items-center justify-center text-[#5F6672] dark:text-[#A1A7B3] hover:bg-[#F3F4F6] dark:hover:bg-[#2B2D32] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable YouTube Watch Body */}
        <div ref={scrollBodyRef} className="flex-1 overflow-y-auto overflow-x-hidden">
          {/* Center 16:9 Stage (Custom Offline Player Wrapper / Cover Preview / YouTube Embed) */}
          <div className="w-full bg-black aspect-video relative overflow-hidden shrink-0">
            {hasOfflineVideo && playerMode === 'offline' ? (
              <OfflineVideoPlayer
                key={`${bookmark.id}-${bookmark.video_downloaded_at || 'offline'}`}
                src={videoSrc}
                poster={posterUrl || undefined}
                subtitles={loadedSubtitles}
                chapters={parsedChapters}
                seekRequest={seekRequest}
              />
            ) : embedActive && videoId ? (
              <iframe
                ref={iframeRef}
                src={embedSrc}
                title={bookmark.title}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                referrerPolicy="strict-origin-when-cross-origin"
                allowFullScreen
                className="absolute inset-0 w-full h-full border-0"
              />
            ) : (
              <div className="relative w-full h-full bg-[#0F1115]">
                {posterUrl ? (
                  <img
                    src={posterUrl}
                    alt={bookmark.title}
                    referrerPolicy="no-referrer"
                    className="absolute inset-0 w-full h-full object-cover"
                  />
                ) : (
                  <div className="absolute inset-0 flex items-center justify-center">
                    <Youtube className="w-16 h-16 text-white/30" />
                  </div>
                )}

                <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-black/15 to-transparent pointer-events-none" />

                {videoId && (
                  <div className="absolute inset-0 z-10 flex items-center justify-center pointer-events-none">
                    <button
                      type="button"
                      onClick={() => {
                        setEmbedStartSeconds(0);
                        setEmbedActive(true);
                      }}
                      aria-label={tr('Воспроизвести видео', 'Play video')}
                      className="pointer-events-auto w-16 h-11 sm:w-[74px] sm:h-[52px] rounded-2xl bg-[#FF0000]/92 hover:bg-[#FF0000] text-white flex items-center justify-center shadow-2xl transition-transform hover:scale-105 cursor-pointer"
                    >
                      <Play className="w-7 h-7 fill-white ml-0.5" />
                    </button>
                  </div>
                )}

                {durationLabel && (
                  <span className="absolute bottom-3 right-3 z-10 px-2 py-0.5 rounded bg-black/80 text-white text-[12px] font-medium tabular-nums pointer-events-none">
                    {durationLabel}
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Below-Player Content (YouTube Watch Layout) */}
          <div className="px-3.5 sm:px-6 py-4 space-y-4">
            {/* Title + Channel + Meta */}
            <div className="space-y-2.5">
              <h2 className="text-[16.5px] sm:text-[19px] font-semibold text-[#181A1F] dark:text-[#F1F3F5] leading-snug break-words">
                {bookmark.title}
              </h2>

              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[12.5px] text-[#5F6672] dark:text-[#A1A7B3]">
                  <span className="inline-flex items-center gap-1.5 font-medium text-[#181A1F] dark:text-[#E5E7EB]">
                    <span className="w-7 h-7 rounded-full bg-[#F1F3F6] dark:bg-[#2A2C31] flex items-center justify-center text-[#5F6672] dark:text-[#A1A7B3] shrink-0">
                      <User className="w-3.5 h-3.5" />
                    </span>
                    <span>{authorName || bookmark.domain || 'YouTube'}</span>
                  </span>

                  {durationLabel && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1 tabular-nums">
                        <Clock className="w-3.5 h-3.5 opacity-75" />
                        <span>{durationLabel}</span>
                      </span>
                    </>
                  )}

                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{formatShortDate(bookmark.created_at)}</span>

                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1">
                    <Folder className="w-3.5 h-3.5 opacity-75" />
                    <span className="truncate max-w-[160px]">
                      {collectionTitle || tr('Несортированные', 'Unsorted')}
                    </span>
                  </span>
                </div>

                {bookmark.tags.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {bookmark.tags.map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => {
                          onClickTag(t);
                          onClose();
                        }}
                        className="px-2 py-0.5 rounded-md bg-[#F4F5F7] dark:bg-[#2A2C31] hover:bg-[#E7E9EE] dark:hover:bg-[#34373E] text-[12px] text-[#374151] dark:text-[#D1D5DB] hover:text-[#0B72E7] dark:hover:text-[#58A6FF] transition-colors cursor-pointer"
                      >
                        #{t}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* 1. Official YouTube-style Collapsible Description Box + Clickable Chapters & Timestamps */}
            <div className="p-3.5 sm:p-4 rounded-xl bg-[#F4F5F7] dark:bg-[#26282C] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-[#181A1F] dark:text-[#F1F3F5]">
                  {tr('Описание видео', 'Video description')}
                </span>
                {loadingDetails && (
                  <span className="inline-flex items-center gap-1.5 text-[11.5px] text-[#7A828F]">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    <span>{tr('Загрузка с YouTube...', 'Loading from YouTube...')}</span>
                  </span>
                )}
              </div>

              {descriptionText ? (
                <div className="space-y-1.5">
                  <div
                    className={`text-[13.5px] text-[#2C313A] dark:text-[#D3D7DF] whitespace-pre-wrap break-words leading-relaxed ${
                      !descExpanded && shouldClampDescription ? 'line-clamp-4' : ''
                    }`}
                  >
                    {renderTextWithTimestamps(descriptionText, handleSeekTo)}
                  </div>
                  {shouldClampDescription && (
                    <button
                      type="button"
                      onClick={() => setDescExpanded((v) => !v)}
                      className="text-[12.5px] font-semibold text-[#181A1F] dark:text-[#F1F3F5] hover:text-[#0B72E7] dark:hover:text-[#58A6FF] cursor-pointer"
                    >
                      {descExpanded ? tr('Свернуть', 'Show less') : tr('Ещё', 'More')}
                    </button>
                  )}
                </div>
              ) : (
                !loadingDetails && (
                  <p className="text-[13px] text-[#7A828F] dark:text-[#8E96A4]">
                    {tr('Описание отсутствует.', 'No description available.')}
                  </p>
                )
              )}

              {parsedChapters.length > 0 && (
                <div className="pt-2.5 border-t border-black/8 dark:border-white/10 space-y-2">
                  <div className="text-[12px] font-semibold text-[#374151] dark:text-[#D1D5DB]">
                    {tr(`Эпизоды (${parsedChapters.length}) — нажмите для перехода`, `Chapters (${parsedChapters.length}) — click to jump`)}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {parsedChapters.map((ch, idx) => (
                      <button
                        key={`${idx}-${ch.seconds}`}
                        type="button"
                        onClick={() => handleSeekTo(ch.seconds)}
                        className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-white/80 dark:bg-[#1E1F23]/80 hover:bg-white dark:hover:bg-[#1E1F23] border border-black/6 dark:border-white/8 hover:border-[#0B72E7]/50 text-left transition-colors cursor-pointer min-w-0"
                      >
                        <span className="px-1.5 py-0.5 rounded bg-[#E8F1FD] dark:bg-[#192B44] text-[#0B72E7] dark:text-[#58A6FF] text-[11.5px] font-semibold tabular-nums shrink-0">
                          {ch.timeLabel}
                        </span>
                        <span className="text-[12.5px] text-[#2C313A] dark:text-[#D3D7DF] truncate">
                          {ch.label}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {details && details.transcript && (
                <div className="pt-2 border-t border-black/8 dark:border-white/10 space-y-2">
                  <button
                    type="button"
                    onClick={() => setTranscriptOpen((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[#0B72E7] dark:text-[#58A6FF] hover:underline cursor-pointer"
                  >
                    {transcriptOpen ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {transcriptOpen
                        ? tr('Скрыть расшифровку', 'Hide transcript')
                        : tr('Показать расшифровку (субтитры)', 'Show transcript (subtitles)')}
                      {details.transcriptLang ? ` · ${details.transcriptLang}` : ''}
                    </span>
                  </button>

                  {transcriptOpen && (
                    <div className="max-h-64 overflow-y-auto p-3 rounded-lg bg-white dark:bg-[#1E1F23] border border-[#E2E5EB] dark:border-[#34373E] text-[12.5px] leading-relaxed text-[#374151] dark:text-[#D1D5DB] whitespace-pre-wrap">
                      {details.transcript}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* 2. Saved AI TL;DR Card (from bookmark properties) */}
            {(savedSummary || aiConfigured) && (
              <section className="p-3.5 rounded-xl bg-[#F5F9FF] dark:bg-[#192334] border border-[#DCE8FB] dark:border-[#263854] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[#181A1F] dark:text-[#F1F3F5]">
                    <Sparkles className="w-4 h-4 text-[#0B72E7] dark:text-[#58A6FF] shrink-0" />
                    <span>{tr('Краткая выжимка (TL;DR)', 'AI Summary (TL;DR)')}</span>
                    {savedSummary?.model && (
                      <span className="text-[11px] font-normal text-[#7A828F] dark:text-[#8E96A4]">
                        · {savedSummary.model}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    {savedSummary && (
                      <button
                        type="button"
                        onClick={handleCopySummary}
                        className="h-7 px-2 rounded-md bg-white/80 dark:bg-[#222E42] border border-[#DCE8FB] dark:border-[#304566] text-[11.5px] font-medium text-[#374151] dark:text-[#D1D5DB] hover:text-[#0B72E7] inline-flex items-center gap-1 cursor-pointer"
                      >
                        {summaryCopied ? (
                          <Check className="w-3 h-3 text-[#16A34A]" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>{summaryCopied ? tr('Скопировано', 'Copied') : tr('Копировать', 'Copy')}</span>
                      </button>
                    )}

                    {aiConfigured && (
                      <button
                        type="button"
                        disabled={summaryBusy}
                        onClick={handleGenerateSummary}
                        className="h-7 px-2.5 rounded-md bg-[#0B72E7] hover:bg-[#0960C5] text-white text-[11.5px] font-medium inline-flex items-center gap-1.5 disabled:opacity-55 cursor-pointer"
                      >
                        {summaryBusy ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : savedSummary ? (
                          <RefreshCw className="w-3 h-3" />
                        ) : (
                          <Sparkles className="w-3 h-3" />
                        )}
                        <span>
                          {summaryBusy
                            ? tr('Генерация...', 'Generating...')
                            : savedSummary
                              ? tr('Обновить', 'Regenerate')
                              : tr('Создать TL;DR', 'Generate TL;DR')}
                        </span>
                      </button>
                    )}

                    {aiConfigured && savedSummary && (
                      <button
                        type="button"
                        disabled={summaryBusy}
                        onClick={handleDeleteSummary}
                        title={tr('Удалить выжимку', 'Delete summary')}
                        aria-label={tr('Удалить выжимку', 'Delete summary')}
                        className="w-7 h-7 rounded-md text-[#7A828F] hover:text-red-500 flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {summaryError && (
                  <div className="text-[12px] text-red-600 dark:text-red-400">{summaryError}</div>
                )}

                {savedSummary ? (
                  <div className="space-y-2">
                    {savedSummary.tldr && (
                      <p className="text-[13.5px] font-medium text-[#181A1F] dark:text-[#F1F3F5] leading-relaxed">
                        {savedSummary.tldr}
                      </p>
                    )}
                    {savedSummary.bullets.length > 0 && (
                      <ul className="space-y-1 text-[13px] text-[#2C313A] dark:text-[#D3D7DF] leading-relaxed list-disc pl-5">
                        {savedSummary.bullets.map((bullet, idx) => (
                          <li key={idx}>{renderTextWithTimestamps(bullet, handleSeekTo)}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                ) : (
                  <p className="text-[12.5px] text-[#5F6672] dark:text-[#A1A7B3]">
                    {tr(
                      'Выжимка ещё не создана — нажмите «Создать TL;DR», чтобы получить главные тезисы ролика.',
                      'No summary yet — click "Generate TL;DR" to extract key takeaways from this video.'
                    )}
                  </p>
                )}
              </section>
            )}

            {/* Personal User Note (if any) */}
            {bookmark.note && (
              <div className="p-3.5 rounded-xl bg-[#FEFCE8] dark:bg-[#2F2B1A] border border-[#FDE68A]/70 dark:border-[#6B5B1E]/50 space-y-1">
                <div className="text-[11.5px] font-semibold uppercase tracking-wide text-[#92400E] dark:text-[#FCD34D]">
                  {tr('Личная заметка', 'Personal note')}
                </div>
                <p className="text-[13.5px] text-[#374151] dark:text-[#E5E7EB] whitespace-pre-wrap leading-relaxed">
                  {renderTextWithTimestamps(bookmark.note, handleSeekTo)}
                </p>
              </div>
            )}

            {/* 3. Offline Save / yt-dlp Quality & Subtitles Controls */}
            <div className="p-3 sm:p-3.5 rounded-xl bg-[#F6F7F9] dark:bg-[#26282C] border border-[#E6E8EC] dark:border-[#32353B] space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div className="flex items-start sm:items-center gap-2 min-w-0">
                  {hasOfflineVideo ? (
                    <CheckCircle2 className="w-4 h-4 text-[#16A34A] dark:text-[#4ADE80] shrink-0 mt-0.5 sm:mt-0" />
                  ) : (
                    <Film className="w-4 h-4 text-[#0B72E7] dark:text-[#58A6FF] shrink-0 mt-0.5 sm:mt-0" />
                  )}
                  <div className="min-w-0">
                    <div className="text-[13px] font-semibold text-[#181A1F] dark:text-[#F1F3F5] flex flex-wrap items-center gap-1.5">
                      <span>
                        {hasOfflineVideo
                          ? tr('Видео сохранено офлайн', 'Video saved offline')
                          : tr('Сохранение видео (yt-dlp)', 'Save video offline (yt-dlp)')}
                      </span>
                      {hasOfflineVideo && (
                        <span className="text-[11.5px] font-medium text-[#15803D] dark:text-[#4ADE80] tabular-nums">
                          {formatQualityBadge(bookmark.video_quality, lang)}
                          {bookmark.video_quality ? ' · ' : ''}
                          {formatBytes(bookmark.video_size)}
                        </span>
                      )}
                    </div>
                    <div className="text-[11.5px] text-[#6B7280] dark:text-[#9CA3AF]">
                      {tr(
                        'Официальные субтитры, а при их отсутствии — автосубтитры на языке оригинала',
                        'Official subtitles when available, otherwise original-language auto-captions'
                      )}
                    </div>
                  </div>
                </div>

                {/* Quality Selector + Download via yt-dlp */}
                <div className="w-full sm:w-auto flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 text-[12px] text-[#5F6672] dark:text-[#A1A7B3] flex-1 sm:flex-initial min-w-[145px]">
                    <span className="shrink-0">{tr('Качество:', 'Quality:')}</span>
                    <select
                      aria-label={tr('Качество видео', 'Video quality')}
                      value={quality}
                      disabled={isJobRunning || startingDownload}
                      onChange={(e) => setQuality(e.target.value as VideoQuality)}
                      className="w-full sm:w-auto h-9 sm:h-8 px-2.5 rounded-lg bg-white dark:bg-[#1E1F23] border border-[#D4DCE6] dark:border-[#383B42] text-[12.5px] font-medium text-[#181A1F] dark:text-[#F1F3F5] focus:outline-none focus:border-[#0B72E7] disabled:opacity-60"
                    >
                      {QUALITY_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {lang === 'en' && opt.labelEn ? opt.labelEn : opt.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <button
                    type="button"
                    disabled={isJobRunning || startingDownload || ytAvailable === false}
                    onClick={handleStartDownload}
                    className="flex-1 sm:flex-initial justify-center h-9 sm:h-8 px-3.5 rounded-lg bg-[#0B72E7] hover:bg-[#0960C5] text-white text-[12.5px] font-medium inline-flex items-center gap-1.5 transition-colors disabled:opacity-55 cursor-pointer whitespace-nowrap"
                  >
                    {isJobRunning || startingDownload ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : hasOfflineVideo ? (
                      <RefreshCw className="w-3.5 h-3.5" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {isJobRunning
                        ? tr('Сохранение...', 'Saving...')
                        : hasOfflineVideo
                          ? tr('Перескачать', 'Re-download')
                          : tr('Скачать видео', 'Download video')}
                    </span>
                  </button>

                  {hasOfflineVideo && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={downloadingFile}
                        onClick={handleDownloadMp4ToDevice}
                        title={tr('Скачать MP4-файл на устройство', 'Download MP4 file to device')}
                        className="h-9 sm:h-8 px-2.5 rounded-lg bg-white dark:bg-[#1E1F23] border border-[#D4DCE6] dark:border-[#383B42] hover:border-[#0B72E7] text-[12px] font-medium text-[#181A1F] dark:text-[#F1F3F5] inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
                      >
                        {downloadingFile ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Download className="w-3.5 h-3.5" />
                        )}
                        <span>MP4</span>
                      </button>

                      <button
                        type="button"
                        disabled={deletingVideo || isJobRunning}
                        onClick={handleDeleteVideo}
                        title={tr('Удалить сохранённое видео с сервера', 'Delete saved video from server')}
                        aria-label={tr('Удалить сохранённое видео', 'Delete saved video')}
                        className="w-9 h-9 sm:w-8 sm:h-8 rounded-lg bg-white dark:bg-[#1E1F23] border border-[#D4DCE6] dark:border-[#383B42] hover:border-red-500 text-[#5F6672] hover:text-red-600 dark:text-[#A1A7B3] dark:hover:text-red-400 inline-flex items-center justify-center disabled:opacity-60 cursor-pointer"
                      >
                        {deletingVideo ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Active yt-dlp Progress Bar */}
              {isJobRunning && job && (
                <div className="space-y-1.5 pt-1">
                  <div className="flex items-center justify-between gap-2 text-[12px] text-[#374151] dark:text-[#D1D5DB]">
                    <span className="truncate">
                      {job.message ||
                        (STAGE_LABELS[job.stage] ? STAGE_LABELS[job.stage][lang] : '') ||
                        tr('Обработка...', 'Processing...')}
                    </span>
                    <span className="tabular-nums font-medium shrink-0">
                      {job.progress}%
                      {job.speed ? ` · ${job.speed}` : ''}
                      {job.eta ? ` · ${tr('остал.', 'ETA')} ${job.eta}` : ''}
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#0B72E7] dark:bg-[#58A6FF] transition-all duration-300"
                      style={{ width: `${Math.max(4, Math.min(100, job.progress))}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Saved Subtitles List */}
              {hasOfflineVideo && (bookmark.video_subtitles || []).length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11.5px] text-[#5F6672] dark:text-[#A1A7B3]">
                  <span className="inline-flex items-center gap-1 font-medium text-[#374151] dark:text-[#D1D5DB]">
                    <Subtitles className="w-3.5 h-3.5" />
                    <span>{tr('Субтитры:', 'Subtitles:')}</span>
                  </span>
                  {bookmark.video_subtitles.map((sub) => (
                    <span
                      key={sub.filename}
                      className="px-2 py-0.5 rounded bg-white dark:bg-[#1E1F23] border border-[#E2E5EB] dark:border-[#34373E] text-[#181A1F] dark:text-[#E5E7EB]"
                    >
                      {sub.label}
                      {sub.isAuto ? tr(' (авто-оригинал)', ' (auto-generated)') : ''}
                    </span>
                  ))}
                </div>
              )}

              {ytAvailable === false && (
                <div className="text-[12px] text-[#B45309] dark:text-[#FBBF24]">
                  {lang === 'en' ? (
                    <>
                      The <code className="font-mono">yt-dlp</code> binary was not found in the current environment. In the official Dropkeep Docker image, it is bundled automatically.
                    </>
                  ) : (
                    <>
                      Бинарный файл <code className="font-mono">yt-dlp</code> не найден в текущем окружении. В готовом Docker-образе Dropkeep он подключается автоматически.
                    </>
                  )}
                </div>
              )}

              {ytAvailable && ytVersion && !isJobRunning && !actionError && (
                <div className="text-[11px] text-[#7A828F] dark:text-[#8E96A4]">
                  yt-dlp {ytVersion}
                </div>
              )}

              {actionError && (
                <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-[12px] text-red-700 dark:text-red-300">
                  {actionError}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
