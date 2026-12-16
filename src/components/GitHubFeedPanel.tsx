import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  GitFork,
  Github,
  Globe,
  Loader2,
  Pencil,
  RefreshCw,
  Scale,
  Star,
  Tag,
  X,
} from 'lucide-react';
import { useI18n, type Lang } from '../i18n';
import type {
  Bookmark,
  GitHubReleaseItem,
  GitHubReleaseKindFilter,
  GitHubRepoInfo,
  GitHubSyncStatus,
} from '../types';
import { formatShortDate, isSafeExternalHref, parseGitHubRepoKey } from '../utils/icons';
import { PanelResizeHandle, useIsDesktopViewport } from './PanelResizeHandle';

interface GitHubFeedPanelProps {
  selectedBookmark: Bookmark | null;
  releases: GitHubReleaseItem[];
  repos: GitHubRepoInfo[];
  repoDetails: {
    repo: GitHubRepoInfo | null;
    releases: GitHubReleaseItem[];
  } | null;
  loadingFeed: boolean;
  loadingMoreFeed?: boolean;
  hasMore?: boolean;
  loadingRepoDetails: boolean;
  syncStatus: GitHubSyncStatus;
  singleSyncing: boolean;
  totalUnread: number;
  stableUnread?: number;
  prereleaseUnread?: number;
  trackedRepoCount: number;
  unreadOnly: boolean;
  releaseKind: GitHubReleaseKindFilter;
  panelWidth: number;
  minPanelWidth: number;
  maxPanelWidth: number;
  onResizePanel: (nextWidth: number) => void;
  onResetPanelWidth: () => void;
  onUnreadOnlyChange: (val: boolean) => void;
  onReleaseKindChange: (val: GitHubReleaseKindFilter) => void;
  onLoadMore: () => void;
  onSyncAll: () => void;
  onCancelSync: () => void;
  onSyncSingleRepo: (bookmark: Bookmark) => void;
  onMarkReleaseRead: (releaseId: string, isRead: boolean) => void;
  onMarkAllRead: (repoKey?: string) => void;
  onSelectBookmarkById: (bookmarkId: string) => void;
  onClearSelectedBookmark: () => void;
  onEditBookmark: (bookmark: Bookmark) => void;
  onClickTag: (tag: string) => void;
  onClose: () => void;
}

const COMPACT_NUMBER_FMT_RU = new Intl.NumberFormat('ru-RU', {
  notation: 'compact',
  maximumFractionDigits: 1,
});
const COMPACT_NUMBER_FMT_EN = new Intl.NumberFormat('en-US', {
  notation: 'compact',
  maximumFractionDigits: 1,
});

function formatCompactCount(val: number, lang: Lang): string {
  if (!Number.isFinite(val) || val <= 0) return '0';
  if (val < 1000) return String(val);
  return (lang === 'en' ? COMPACT_NUMBER_FMT_EN : COMPACT_NUMBER_FMT_RU).format(val);
}

function getRepoAvatarSrc(owner: string, avatarUrl?: string): string {
  if (avatarUrl && isSafeExternalHref(avatarUrl)) return avatarUrl;
  const cleanOwner = (owner || '').trim();
  if (cleanOwner) {
    return `https://github.com/${encodeURIComponent(cleanOwner)}.png?size=64`;
  }
  return '';
}

function RepoAvatar({
  owner,
  avatarUrl,
  sizeClass = 'w-5 h-5 rounded-[5px]',
  iconClass = 'w-3 h-3',
}: {
  owner: string;
  avatarUrl?: string;
  sizeClass?: string;
  iconClass?: string;
}) {
  const src = getRepoAvatarSrc(owner, avatarUrl);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return (
      <span
        className={`${sizeClass} inline-flex items-center justify-center border border-[#E6E8EC] dark:border-[#32353B] bg-[#F4F5F7] dark:bg-[#2A2C31] text-[#5F6672] dark:text-[#A1A7B3] shrink-0`}
      >
        <Github className={iconClass} />
      </span>
    );
  }

  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${sizeClass} border border-[#E6E8EC] dark:border-[#32353B] object-cover shrink-0 bg-[#F4F5F7] dark:bg-[#2A2C31]`}
    />
  );
}

function CollapsibleChangelog({ body }: { body: string }) {
  const { tr } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const [isVisuallyClamped, setIsVisuallyClamped] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);

  const { fullText, hasLineOverflow, hiddenLines } = useMemo(() => {
    const trimmed = (body || '').trim();
    if (!trimmed) {
      return { fullText: '', hasLineOverflow: false, hiddenLines: 0 };
    }
    const lines = trimmed.split(/\r?\n/);
    const long = lines.length > 10;
    return {
      fullText: trimmed,
      hasLineOverflow: long,
      hiddenLines: long ? lines.length - 10 : 0,
    };
  }, [body]);

  useEffect(() => {
    setExpanded(false);
  }, [body]);

  useLayoutEffect(() => {
    const el = contentRef.current;
    if (!el || expanded || !fullText) return;

    const measure = () => {
      setIsVisuallyClamped(el.scrollHeight > el.clientHeight + 3);
    };

    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [expanded, fullText]);

  if (!fullText) {
    return (
      <p className="text-[12px] italic text-[#8B929E] dark:text-[#747B88]">
        {tr('Описание релиза не указано', 'No release notes provided')}
      </p>
    );
  }

  const showToggle = hasLineOverflow || isVisuallyClamped || expanded;

  return (
    <div className="space-y-1.5">
      <div
        ref={contentRef}
        className={`text-[12.5px] leading-[1.55] text-[#2C313A] dark:text-[#D3D7DF] whitespace-pre-wrap break-words font-normal ${
          expanded ? '' : 'line-clamp-10 max-h-[15.5em] overflow-hidden'
        }`}
      >
        {fullText}
      </div>

      {showToggle && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex items-center gap-1 text-[12px] font-medium text-[#0B72E7] dark:text-[#58A6FF] hover:underline cursor-pointer"
        >
          {expanded ? (
            <>
              <ChevronUp className="w-3.5 h-3.5" />
              <span>{tr('Свернуть', 'Show less')}</span>
            </>
          ) : (
            <>
              <ChevronDown className="w-3.5 h-3.5" />
              <span className="tabular-nums">
                {hiddenLines > 0
                  ? tr(`Показать полностью (ещё ${hiddenLines} строк)`, `Show all (${hiddenLines} more lines)`)
                  : tr('Показать полностью', 'Show all')}
              </span>
            </>
          )}
        </button>
      )}
    </div>
  );
}

function ReleaseCard({
  release,
  fallbackAvatarUrl,
  showRepoHeader,
  onSelectBookmarkById,
  onMarkReleaseRead,
}: {
  release: GitHubReleaseItem;
  fallbackAvatarUrl?: string;
  showRepoHeader: boolean;
  onSelectBookmarkById: (bookmarkId: string) => void;
  onMarkReleaseRead: (releaseId: string, isRead: boolean) => void;
}) {
  const { tr } = useI18n();
  const safeReleaseHref = isSafeExternalHref(release.url);
  const formattedDate = formatShortDate(release.published_at);
  const showDistinctTitle =
    Boolean(release.title) &&
    release.title.trim().toLowerCase() !== release.tag_name.trim().toLowerCase();
  const owner = release.owner || release.full_name.split('/')[0] || '';
  const avatarUrl = release.avatar_url || fallbackAvatarUrl || '';

  return (
    <article
      className={`px-4 py-3.5 border-b border-[#ECEEF2] dark:border-[#2B2D32] transition-colors ${
        !release.is_read
          ? 'bg-[#F8FBFF] dark:bg-[#192334]/45'
          : 'hover:bg-[#FAFBFD] dark:hover:bg-[#23252A]/60'
      }`}
    >
      {/* Top Row: Repo (in global mode) / Tag + Prerelease + Date + Actions */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          {showRepoHeader && (
            <div className="flex items-center gap-2 min-w-0">
              {!release.is_read && (
                <span
                  title={tr('Непрочитанный релиз', 'Unread release')}
                  className="w-2 h-2 rounded-full bg-[#0B72E7] dark:bg-[#58A6FF] shrink-0"
                />
              )}
              {release.bookmark_id ? (
                <button
                  type="button"
                  onClick={() => onSelectBookmarkById(release.bookmark_id!)}
                  className="inline-flex items-center gap-1.5 min-w-0 text-[12.5px] font-semibold text-[#181A1F] dark:text-[#F1F3F5] hover:text-[#0B72E7] dark:hover:text-[#58A6FF] text-left cursor-pointer"
                >
                  <RepoAvatar owner={owner} avatarUrl={avatarUrl} />
                  <span className="truncate">{release.full_name}</span>
                </button>
              ) : (
                <span className="inline-flex items-center gap-1.5 min-w-0 text-[12.5px] font-semibold text-[#181A1F] dark:text-[#F1F3F5]">
                  <RepoAvatar owner={owner} avatarUrl={avatarUrl} />
                  <span className="truncate">{release.full_name}</span>
                </span>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px]">
            {!showRepoHeader && !release.is_read && (
              <span
                title={tr('Непрочитанный релиз', 'Unread release')}
                className="w-2 h-2 rounded-full bg-[#0B72E7] dark:bg-[#58A6FF] shrink-0"
              />
            )}

            {release.tag_name && (
              <span className="inline-flex items-center gap-1 font-mono text-[11.5px] font-medium text-[#0B72E7] dark:text-[#58A6FF]">
                <Tag className="w-3 h-3 shrink-0" />
                <span>{release.tag_name}</span>
              </span>
            )}

            {release.is_prerelease && (
              <span className="text-[11px] font-medium text-[#B45309] dark:text-[#FBBF24]">
                Pre-release
              </span>
            )}

            {formattedDate && (
              <span className="text-[11.5px] tabular-nums text-[#8B929E] dark:text-[#747B88]">
                {formattedDate}
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => onMarkReleaseRead(release.id, !release.is_read)}
            title={
              release.is_read
                ? tr('Отметить непрочитанным', 'Mark as unread')
                : tr('Отметить прочитанным', 'Mark as read')
            }
            aria-label={
              release.is_read
                ? tr('Отметить непрочитанным', 'Mark as unread')
                : tr('Отметить прочитанным', 'Mark as read')
            }
            className={`w-7 h-7 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
              release.is_read
                ? 'text-[#8B929E] hover:bg-[#F3F4F6] dark:hover:bg-[#2B2D32] hover:text-[#181A1F] dark:hover:text-white'
                : 'text-[#0B72E7] dark:text-[#58A6FF] hover:bg-[#E8F1FD] dark:hover:bg-[#192B44]'
            }`}
          >
            <Check className="w-3.5 h-3.5" />
          </button>

          {safeReleaseHref && (
            <a
              href={release.url}
              target="_blank"
              rel="noopener noreferrer"
              title={tr('Открыть релиз на GitHub', 'Open release on GitHub')}
              aria-label={tr('Открыть релиз на GitHub', 'Open release on GitHub')}
              className="w-7 h-7 rounded-md flex items-center justify-center text-[#5F6672] dark:text-[#A1A7B3] hover:bg-[#F3F4F6] dark:hover:bg-[#2B2D32] hover:text-[#181A1F] dark:hover:text-white transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
        </div>
      </div>

      {showDistinctTitle && (
        <h4 className="mt-1.5 text-[13.5px] font-semibold text-[#181A1F] dark:text-[#F1F3F5] leading-snug">
          {release.title}
        </h4>
      )}

      <div className="mt-2">
        <CollapsibleChangelog body={release.body} />
      </div>
    </article>
  );
}

export function GitHubFeedPanel({
  selectedBookmark,
  releases,
  repos,
  repoDetails,
  loadingFeed,
  loadingMoreFeed = false,
  hasMore = false,
  loadingRepoDetails,
  syncStatus,
  singleSyncing,
  totalUnread,
  stableUnread,
  prereleaseUnread,
  trackedRepoCount,
  unreadOnly,
  releaseKind,
  panelWidth,
  minPanelWidth,
  maxPanelWidth,
  onResizePanel,
  onResetPanelWidth,
  onUnreadOnlyChange,
  onReleaseKindChange,
  onLoadMore,
  onSyncAll,
  onCancelSync,
  onSyncSingleRepo,
  onMarkReleaseRead,
  onMarkAllRead,
  onSelectBookmarkById,
  onClearSelectedBookmark,
  onEditBookmark,
  onClickTag,
  onClose,
}: GitHubFeedPanelProps) {
  const { lang, tr } = useI18n();
  const isDesktop = useIsDesktopViewport(1024);
  const asideRef = useRef<HTMLElement>(null);
  const [olderReleasesExpanded, setOlderReleasesExpanded] = useState(false);

  useEffect(() => {
    setOlderReleasesExpanded(false);
  }, [selectedBookmark?.id]);

  const repoAvatarByKey = useMemo(() => {
    const map: Record<string, string> = {};
    for (const r of repos) {
      if (r.avatar_url) {
        map[r.repo_key] = r.avatar_url;
      }
    }
    return map;
  }, [repos]);

  const selectedRepoKey = selectedBookmark ? parseGitHubRepoKey(selectedBookmark.url) : null;
  const cachedRepoFromList = selectedRepoKey
    ? repos.find((r) => r.repo_key === selectedRepoKey) || null
    : null;
  const activeRepo = repoDetails?.repo || cachedRepoFromList;
  const projectReleases = repoDetails?.releases ?? (
    selectedRepoKey ? releases.filter((r) => r.repo_key === selectedRepoKey) : []
  );

  // Project Overview + Per-Repo Feed Mode
  if (selectedBookmark) {
    const safeRepoHref = isSafeExternalHref(activeRepo?.canonical_url || selectedBookmark.url);
    const safeHomepageHref = activeRepo?.homepage ? isSafeExternalHref(activeRepo.homepage) : false;
    const owner =
      activeRepo?.owner ||
      (selectedRepoKey ? selectedRepoKey.split('/')[0] : '') ||
      '';
    const repoUnreadCount =
      activeRepo?.unread_count ?? projectReleases.filter((r) => !r.is_read).length;

    const metaSegments: string[] = [];
    if (activeRepo?.language) metaSegments.push(activeRepo.language);
    if (activeRepo?.license) metaSegments.push(activeRepo.license);
    if (activeRepo?.pushed_at) {
      metaSegments.push(`${tr('Обновлён', 'Updated')} ${formatShortDate(activeRepo.pushed_at)}`);
    }

    const latestRelease = projectReleases[0] || null;
    const olderReleases = projectReleases.slice(1);
    const olderUnreadCount = olderReleases.filter((r) => !r.is_read).length;

    return (
      <aside
        ref={asideRef}
        style={isDesktop ? { width: `${panelWidth}px`, maxWidth: 'calc(100vw - 320px)' } : undefined}
        className="dk-surface dk-right-panel fixed inset-y-0 right-0 z-30 w-full max-w-[440px] lg:relative lg:inset-auto lg:max-w-none lg:shrink-0 h-full flex flex-col bg-white dark:bg-[#1E1F23] border-l border-[#E6E8EC] dark:border-[#2B2D32]"
      >
        <PanelResizeHandle
          side="left"
          width={panelWidth}
          minWidth={minPanelWidth}
          maxWidth={maxPanelWidth}
          targetRef={asideRef}
          onResize={onResizePanel}
          onReset={onResetPanelWidth}
        />

        {/* Header */}
        <div className="h-[54px] px-4 flex items-center justify-between gap-2 border-b border-[#E6E8EC] dark:border-[#2B2D32] shrink-0">
          <button
            type="button"
            onClick={onClearSelectedBookmark}
            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#5F6672] dark:text-[#C4C9D4] hover:text-[#181A1F] dark:hover:text-white transition-colors cursor-pointer min-w-0"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" />
            <span className="truncate">{tr('Все релизы', 'All releases')}</span>
            {totalUnread > 0 && (
              <span className="text-[11.5px] tabular-nums text-[#0B72E7] dark:text-[#58A6FF] font-semibold">
                ({totalUnread})
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label={tr('Закрыть панель GitHub', 'Close GitHub panel')}
            className="w-8 h-8 rounded-md flex items-center justify-center text-[#5F6672] dark:text-[#A1A7B3] hover:bg-[#F3F4F6] dark:hover:bg-[#2B2D32] shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Project Overview + Per-Repo Releases */}
        <div className="flex-1 overflow-y-auto">
          {/* Brief Project Info Block */}
          <div className="p-4 border-b border-[#E6E8EC] dark:border-[#2B2D32] space-y-3">
            <div className="flex items-start gap-3">
              <RepoAvatar
                owner={owner}
                avatarUrl={activeRepo?.avatar_url}
                sizeClass="w-10 h-10 rounded-lg"
                iconClass="w-5 h-5"
              />

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <h2 className="text-[15px] font-semibold text-[#181A1F] dark:text-[#F1F3F5] leading-snug truncate">
                    {activeRepo?.full_name || selectedBookmark.title}
                  </h2>
                  {selectedBookmark.is_favorite && (
                    <Star className="w-3.5 h-3.5 text-[#F59E0B] shrink-0" fill="currentColor" />
                  )}
                </div>

                {selectedBookmark.title &&
                  activeRepo?.full_name &&
                  selectedBookmark.title.trim() !== activeRepo.full_name.trim() && (
                    <p className="text-[12.5px] text-[#5F6672] dark:text-[#A1A7B3] truncate mt-0.5">
                      {selectedBookmark.title}
                    </p>
                  )}
              </div>
            </div>

            {(activeRepo?.description || selectedBookmark.excerpt) && (
              <p className="text-[13px] text-[#374151] dark:text-[#D1D5DB] leading-relaxed">
                {activeRepo?.description || selectedBookmark.excerpt}
              </p>
            )}

            {/* Compact Repository Stats & Meta */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[#5F6672] dark:text-[#A1A7B3]">
              {activeRepo && activeRepo.stars > 0 && (
                <span className="inline-flex items-center gap-1 tabular-nums text-[#181A1F] dark:text-[#F1F3F5] font-medium">
                  <Star className="w-3.5 h-3.5 text-[#D97706]" />
                  <span>{formatCompactCount(activeRepo.stars, lang)}</span>
                </span>
              )}
              {activeRepo && activeRepo.forks > 0 && (
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <GitFork className="w-3.5 h-3.5" />
                  <span>{formatCompactCount(activeRepo.forks, lang)}</span>
                </span>
              )}
              {metaSegments.map((seg) => (
                <span key={seg} className="inline-flex items-center gap-1">
                  {seg === activeRepo?.license && <Scale className="w-3 h-3 opacity-80" />}
                  <span>{seg}</span>
                </span>
              ))}
            </div>

            {activeRepo && activeRepo.topics.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-[#7A828F] dark:text-[#8E96A4]">
                {activeRepo.topics.slice(0, 8).map((topic) => (
                  <span key={topic} className="font-mono">
                    {topic}
                  </span>
                ))}
              </div>
            )}

            {selectedBookmark.note && (
              <div className="rounded-md bg-[#F6F7F9] dark:bg-[#26282D] border border-[#ECEEF2] dark:border-[#32353B] px-3 py-2 text-[12.5px] text-[#2C313A] dark:text-[#D3D7DF] whitespace-pre-wrap leading-relaxed">
                {selectedBookmark.note}
              </div>
            )}

            {selectedBookmark.tags.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px]">
                {selectedBookmark.tags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => onClickTag(tag)}
                    className="text-[#5F6672] dark:text-[#A1A7B3] hover:text-[#0B72E7] dark:hover:text-[#58A6FF] transition-colors cursor-pointer"
                  >
                    #{tag}
                  </button>
                ))}
              </div>
            )}

            {activeRepo?.last_error && (
              <div className="flex items-start gap-2 text-[12px] text-[#B45309] dark:text-[#FBBF24]">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{activeRepo.last_error}</span>
              </div>
            )}

            {/* Action Bar: Compact single-row layout */}
            <div className="pt-1 flex flex-nowrap items-center gap-1 sm:gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              <button
                type="button"
                onClick={() => onEditBookmark(selectedBookmark)}
                className="h-7 sm:h-7.5 px-2 sm:px-2.5 rounded-md bg-[#0B72E7] hover:bg-[#0960C5] text-white text-[11.5px] sm:text-[12px] font-medium inline-flex items-center gap-1 sm:gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                <Pencil className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
                <span>{tr('Редактировать', 'Edit')}</span>
              </button>

              {safeRepoHref && (
                <a
                  href={activeRepo?.canonical_url || selectedBookmark.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-7 sm:h-7.5 px-1.5 sm:px-2 rounded-md border border-[#DCE1E8] dark:border-[#34373E] text-[11.5px] sm:text-[12px] font-medium text-[#2C313A] dark:text-[#D3D7DF] hover:border-[#0B72E7] hover:text-[#0B72E7] dark:hover:text-[#58A6FF] inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
                >
                  <ExternalLink className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
                  <span>GitHub</span>
                </a>
              )}

              {safeHomepageHref && (
                <a
                  href={activeRepo!.homepage}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={activeRepo!.homepage}
                  className="h-7 sm:h-7.5 px-1.5 sm:px-2 rounded-md border border-[#DCE1E8] dark:border-[#34373E] text-[11.5px] sm:text-[12px] font-medium text-[#5F6672] dark:text-[#A1A7B3] hover:border-[#0B72E7] hover:text-[#181A1F] dark:hover:text-white inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
                >
                  <Globe className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
                  <span>{tr('Сайт', 'Website')}</span>
                </a>
              )}

              <button
                type="button"
                disabled={singleSyncing || loadingRepoDetails}
                onClick={() => onSyncSingleRepo(selectedBookmark)}
                title={tr('Обновить информацию и релизы', 'Refresh info and releases')}
                className="h-7 sm:h-7.5 px-1.5 sm:px-2 rounded-md border border-[#DCE1E8] dark:border-[#34373E] text-[11.5px] sm:text-[12px] font-medium text-[#5F6672] dark:text-[#A1A7B3] hover:border-[#0B72E7] hover:text-[#181A1F] dark:hover:text-white inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors disabled:opacity-55 cursor-pointer"
              >
                <RefreshCw
                  className={`w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0 ${singleSyncing || loadingRepoDetails ? 'animate-spin' : ''}`}
                />
                <span>{tr('Обновить', 'Refresh')}</span>
              </button>
            </div>
          </div>

          {/* Per-Repo Releases Header */}
          <div className="px-4 py-2.5 border-b border-[#ECEEF2] dark:border-[#2B2D32] flex items-center justify-between gap-2 bg-[#FAFBFD] dark:bg-[#191B1F]">
            <div className="flex items-center gap-2">
              <span className="text-[12px] font-semibold uppercase tracking-[0.04em] text-[#5F6672] dark:text-[#8E96A4]">
                {tr('Последний релиз', 'Latest release')}
              </span>
              {repoUnreadCount > 0 && (
                <span className="text-[11.5px] font-semibold tabular-nums text-[#0B72E7] dark:text-[#58A6FF]">
                  {repoUnreadCount} {tr('новых', 'unread')}
                </span>
              )}
            </div>

            {repoUnreadCount > 0 && activeRepo && (
              <button
                type="button"
                onClick={() => onMarkAllRead(activeRepo.repo_key)}
                className="inline-flex items-center gap-1 text-[12px] font-medium text-[#0B72E7] dark:text-[#58A6FF] hover:underline cursor-pointer"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                <span>{tr('Прочитать все', 'Mark all read')}</span>
              </button>
            )}
          </div>

          {/* Per-Repo Release List: Latest directly + older releases under collapsible section */}
          {loadingRepoDetails && projectReleases.length === 0 ? (
            <div className="py-14 flex flex-col items-center justify-center gap-2 text-[13px] text-[#7A828F] dark:text-[#8E96A4]">
              <Loader2 className="w-5 h-5 animate-spin text-[#0B72E7]" />
              <span>{tr('Загрузка релизов из GitHub...', 'Loading releases from GitHub...')}</span>
            </div>
          ) : !latestRelease ? (
            <div className="px-6 py-12 text-center space-y-2.5">
              <p className="text-[13px] font-medium text-[#181A1F] dark:text-[#F1F3F5]">
                {tr('У этого репозитория нет опубликованных релизов', 'This repository has no published releases')}
              </p>
              <p className="text-[12.5px] text-[#7A828F] dark:text-[#8E96A4]">
                {tr(
                  'GitHub Releases и теги не найдены или ещё не проверялись.',
                  'No GitHub Releases or tags were found, or it has not been checked yet.'
                )}
              </p>
              <button
                type="button"
                disabled={singleSyncing}
                onClick={() => onSyncSingleRepo(selectedBookmark)}
                className="mt-1 h-8 px-3 rounded-md border border-[#DCE1E8] dark:border-[#34373E] text-[12.5px] font-medium text-[#2C313A] dark:text-[#D3D7DF] hover:border-[#0B72E7] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${singleSyncing ? 'animate-spin' : ''}`} />
                <span>{tr('Проверить снова', 'Check again')}</span>
              </button>
            </div>
          ) : (
            <div>
              <ReleaseCard
                release={latestRelease}
                fallbackAvatarUrl={activeRepo?.avatar_url}
                showRepoHeader={false}
                onSelectBookmarkById={onSelectBookmarkById}
                onMarkReleaseRead={onMarkReleaseRead}
              />

              {olderReleases.length > 0 && (
                <div>
                  <button
                    type="button"
                    onClick={() => setOlderReleasesExpanded((v) => !v)}
                    className="w-full px-4 py-2.5 border-b border-[#ECEEF2] dark:border-[#2B2D32] bg-[#FAFBFD] dark:bg-[#191B1F] hover:bg-[#F3F5F8] dark:hover:bg-[#23252A] flex items-center justify-between gap-2 text-[12.5px] font-medium text-[#5F6672] dark:text-[#C4C9D4] transition-colors cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-2 tabular-nums">
                      <span>{tr(`Предыдущие релизы (${olderReleases.length})`, `Previous releases (${olderReleases.length})`)}</span>
                      {olderUnreadCount > 0 && (
                        <span className="text-[11.5px] font-semibold text-[#0B72E7] dark:text-[#58A6FF]">
                          +{olderUnreadCount} {tr('новых', 'unread')}
                        </span>
                      )}
                    </span>
                    {olderReleasesExpanded ? (
                      <ChevronUp className="w-4 h-4 shrink-0" />
                    ) : (
                      <ChevronDown className="w-4 h-4 shrink-0" />
                    )}
                  </button>

                  {olderReleasesExpanded &&
                    olderReleases.map((rel) => (
                      <ReleaseCard
                        key={rel.id}
                        release={rel}
                        fallbackAvatarUrl={activeRepo?.avatar_url}
                        showRepoHeader={false}
                        onSelectBookmarkById={onSelectBookmarkById}
                        onMarkReleaseRead={onMarkReleaseRead}
                      />
                    ))}
                </div>
              )}
            </div>
          )}
        </div>
      </aside>
    );
  }

  // Global Releases Feed Mode (default when GitHub filter is selected)
  const neverCheckedCount = repos.filter((r) => !r.last_checked_at).length;
  const activeUnreadForKind =
    releaseKind === 'stable'
      ? (stableUnread ?? totalUnread)
      : releaseKind === 'prerelease'
        ? (prereleaseUnread ?? totalUnread)
        : totalUnread;

  return (
    <aside
      ref={asideRef}
      style={isDesktop ? { width: `${panelWidth}px`, maxWidth: 'calc(100vw - 320px)' } : undefined}
      className="dk-surface dk-right-panel fixed inset-y-0 right-0 z-30 w-full max-w-[440px] lg:relative lg:inset-auto lg:max-w-none lg:shrink-0 h-full flex flex-col bg-white dark:bg-[#1E1F23] border-l border-[#E6E8EC] dark:border-[#2B2D32]"
    >
      <PanelResizeHandle
        side="left"
        width={panelWidth}
        minWidth={minPanelWidth}
        maxWidth={maxPanelWidth}
        targetRef={asideRef}
        onResize={onResizePanel}
        onReset={onResetPanelWidth}
      />

      {/* Header */}
      <div className="h-[54px] px-4 flex items-center justify-between gap-2 border-b border-[#E6E8EC] dark:border-[#2B2D32] shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Github className="w-4 h-4 text-[#181A1F] dark:text-[#F1F3F5] shrink-0" />
          <span className="text-[14px] font-semibold text-[#181A1F] dark:text-[#F1F3F5] truncate">
            {tr('Релизы GitHub', 'GitHub Releases')}
          </span>
          {totalUnread > 0 && (
            <span className="inline-flex items-center gap-1 text-[12px] font-semibold tabular-nums text-[#0B72E7] dark:text-[#58A6FF] shrink-0">
              <span className="w-1.5 h-1.5 rounded-full bg-[#0B72E7] dark:bg-[#58A6FF]" />
              {totalUnread}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {syncStatus.running ? (
            <button
              type="button"
              onClick={onCancelSync}
              title={tr('Остановить проверку', 'Stop sync')}
              className="h-8 px-2.5 rounded-md bg-[#F4F5F7] dark:bg-[#2A2C31] text-[12px] font-medium text-[#2C313A] dark:text-[#D3D7DF] hover:text-red-600 inline-flex items-center gap-1.5 tabular-nums cursor-pointer"
            >
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0B72E7]" />
              <span>
                {syncStatus.completed}/{syncStatus.total}
              </span>
              <X className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              type="button"
              disabled={trackedRepoCount === 0}
              onClick={onSyncAll}
              title={tr('Проверить новые релизы по всем репозиториям', 'Check new releases across all repositories')}
              className="h-8 px-2.5 rounded-md text-[12.5px] font-medium text-[#5F6672] dark:text-[#C4C9D4] hover:bg-[#F3F4F6] dark:hover:bg-[#2B2D32] hover:text-[#181A1F] dark:hover:text-white inline-flex items-center gap-1.5 transition-colors disabled:opacity-45 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{tr('Обновить', 'Refresh')}</span>
            </button>
          )}

          {totalUnread > 0 && (
            <button
              type="button"
              onClick={() => onMarkAllRead()}
              title={tr('Отметить все релизы прочитанными', 'Mark all releases as read')}
              aria-label={tr('Отметить все релизы прочитанными', 'Mark all releases as read')}
              className="w-8 h-8 rounded-md flex items-center justify-center text-[#5F6672] dark:text-[#A1A7B3] hover:bg-[#F3F4F6] dark:hover:bg-[#2B2D32] hover:text-[#0B72E7] dark:hover:text-[#58A6FF] transition-colors cursor-pointer"
            >
              <CheckCheck className="w-4 h-4" />
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label={tr('Закрыть панель GitHub', 'Close GitHub panel')}
            className="w-8 h-8 rounded-md flex items-center justify-center text-[#5F6672] dark:text-[#A1A7B3] hover:bg-[#F3F4F6] dark:hover:bg-[#2B2D32] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Subheader: Read/Unread + Stable/Prerelease filters + Repo counter */}
      <div className="px-4 py-2 border-b border-[#ECEEF2] dark:border-[#2B2D32] bg-[#FAFBFD] dark:bg-[#191B1F] space-y-1.5 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1 p-0.5 rounded-md bg-[#ECEEF2]/80 dark:bg-[#26282D]">
            <button
              type="button"
              onClick={() => onUnreadOnlyChange(false)}
              className={`h-6 px-2.5 rounded-[4px] text-[12px] font-medium transition-colors cursor-pointer ${
                !unreadOnly
                  ? 'bg-white dark:bg-[#1E1F23] text-[#181A1F] dark:text-[#F1F3F5] shadow-xs'
                  : 'text-[#5F6672] dark:text-[#9CA3AF] hover:text-[#181A1F] dark:hover:text-white'
              }`}
            >
              {tr('Все', 'All')}
            </button>
            <button
              type="button"
              onClick={() => onUnreadOnlyChange(true)}
              className={`h-6 px-2.5 rounded-[4px] text-[12px] font-medium transition-colors tabular-nums cursor-pointer ${
                unreadOnly
                  ? 'bg-white dark:bg-[#1E1F23] text-[#181A1F] dark:text-[#F1F3F5] shadow-xs'
                  : 'text-[#5F6672] dark:text-[#9CA3AF] hover:text-[#181A1F] dark:hover:text-white'
              }`}
            >
              {tr('Непрочитанные', 'Unread')}
              {activeUnreadForKind > 0 ? ` (${activeUnreadForKind})` : ''}
            </button>
          </div>

          <span className="text-[11.5px] tabular-nums text-[#7A828F] dark:text-[#8E96A4]">
            {tr('Репозиториев:', 'Repositories:')} {trackedRepoCount}
          </span>
        </div>

        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1 p-0.5 rounded-md bg-[#ECEEF2]/80 dark:bg-[#26282D]">
            {(
              [
                {
                  key: 'all',
                  label: tr('Все типы', 'All types'),
                  title: tr('Показывать все релизы и пре-релизы', 'Show all releases and pre-releases'),
                },
                {
                  key: 'stable',
                  label: tr('Релизы', 'Releases'),
                  title: tr('Только стабильные релизы', 'Stable releases only'),
                },
                {
                  key: 'prerelease',
                  label: 'Pre-release',
                  title: tr('Только пре-релизы', 'Pre-releases only'),
                },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                title={opt.title}
                onClick={() => onReleaseKindChange(opt.key)}
                className={`h-6 px-2 rounded-[4px] text-[11.5px] font-medium transition-colors cursor-pointer ${
                  releaseKind === opt.key
                    ? 'bg-white dark:bg-[#1E1F23] text-[#181A1F] dark:text-[#F1F3F5] shadow-xs'
                    : 'text-[#5F6672] dark:text-[#9CA3AF] hover:text-[#181A1F] dark:hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {releases.length > 0 && (
            <span className="text-[11px] tabular-nums text-[#8B929E] dark:text-[#747B88]">
              {tr('Показано:', 'Shown:')} {releases.length}
            </span>
          )}
        </div>
      </div>

      {/* Sync Prompt Banner if new un-checked repos exist */}
      {!syncStatus.running && trackedRepoCount > 0 && neverCheckedCount > 0 && (
        <div className="px-4 py-2 border-b border-[#ECEEF2] dark:border-[#2B2D32] bg-[#F5F9FF] dark:bg-[#192334]/60 flex items-center justify-between gap-2 text-[12px]">
          <span className="text-[#2C313A] dark:text-[#D3D7DF] tabular-nums">
            {tr('Не проверено репозиториев:', 'Unchecked repositories:')} {neverCheckedCount}
          </span>
          <button
            type="button"
            onClick={onSyncAll}
            className="font-medium text-[#0B72E7] dark:text-[#58A6FF] hover:underline shrink-0 cursor-pointer"
          >
            {tr('Проверить сейчас', 'Check now')}
          </button>
        </div>
      )}

      {/* Feed Body */}
      <div className="flex-1 overflow-y-auto">
        {loadingFeed && releases.length === 0 ? (
          <div className="py-16 flex flex-col items-center justify-center gap-2 text-[13px] text-[#7A828F] dark:text-[#8E96A4]">
            <Loader2 className="w-5 h-5 animate-spin text-[#0B72E7]" />
            <span>{tr('Загрузка ленты релизов...', 'Loading release feed...')}</span>
          </div>
        ) : trackedRepoCount === 0 ? (
          <div className="px-6 py-16 text-center space-y-2">
            <Github className="w-8 h-8 mx-auto text-[#8B929E] opacity-70" />
            <p className="text-[14px] font-semibold text-[#181A1F] dark:text-[#F1F3F5]">
              {tr('Нет репозиториев GitHub', 'No GitHub repositories')}
            </p>
            <p className="text-[12.5px] text-[#7A828F] dark:text-[#8E96A4] leading-relaxed">
              {tr(
                'Сохраните или импортируйте ссылки вида github.com/владелец/репозиторий — здесь появится единая лента их релизов.',
                'Save or import links like github.com/owner/repo to see a unified feed of their releases here.'
              )}
            </p>
          </div>
        ) : releases.length === 0 ? (
          <div className="px-6 py-16 text-center space-y-3">
            <Github className="w-8 h-8 mx-auto text-[#8B929E] opacity-70" />
            <div className="space-y-1">
              <p className="text-[14px] font-semibold text-[#181A1F] dark:text-[#F1F3F5]">
                {unreadOnly
                  ? tr('Непрочитанных релизов нет', 'No unread releases')
                  : releaseKind !== 'all'
                    ? tr('По выбранному фильтру обновлений нет', 'No releases match this filter')
                    : tr('Лента релизов пока пуста', 'Release feed is empty')}
              </p>
              <p className="text-[12.5px] text-[#7A828F] dark:text-[#8E96A4]">
                {unreadOnly
                  ? tr('Все загруженные обновления уже отмечены прочитанными.', 'All loaded updates have already been marked as read.')
                  : releaseKind !== 'all'
                    ? tr('Попробуйте переключить фильтр типа релизов на «Все типы».', 'Try switching the release type filter to "All types".')
                    : tr('Нажмите «Проверить релизы», чтобы загрузить последние версии репозиториев.', 'Click "Check releases" to fetch the latest versions from your repositories.')}
              </p>
            </div>
            {unreadOnly ? (
              <button
                type="button"
                onClick={() => onUnreadOnlyChange(false)}
                className="h-8 px-3 rounded-md border border-[#DCE1E8] dark:border-[#34373E] text-[12.5px] font-medium text-[#2C313A] dark:text-[#D3D7DF] hover:border-[#0B72E7] cursor-pointer"
              >
                {tr('Показать все релизы', 'Show all releases')}
              </button>
            ) : releaseKind !== 'all' ? (
              <button
                type="button"
                onClick={() => onReleaseKindChange('all')}
                className="h-8 px-3 rounded-md border border-[#DCE1E8] dark:border-[#34373E] text-[12.5px] font-medium text-[#2C313A] dark:text-[#D3D7DF] hover:border-[#0B72E7] cursor-pointer"
              >
                {tr('Показать все типы', 'Show all types')}
              </button>
            ) : (
              <button
                type="button"
                disabled={syncStatus.running}
                onClick={onSyncAll}
                className="h-8 px-3.5 rounded-md bg-[#0B72E7] hover:bg-[#0960C5] text-white text-[12.5px] font-medium inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncStatus.running ? 'animate-spin' : ''}`} />
                <span>{tr('Проверить релизы', 'Check releases')}</span>
              </button>
            )}
          </div>
        ) : (
          <div>
            {releases.map((rel) => (
              <ReleaseCard
                key={rel.id}
                release={rel}
                fallbackAvatarUrl={repoAvatarByKey[rel.repo_key]}
                showRepoHeader
                onSelectBookmarkById={onSelectBookmarkById}
                onMarkReleaseRead={onMarkReleaseRead}
              />
            ))}

            {hasMore && (
              <div className="p-4 flex justify-center">
                <button
                  type="button"
                  disabled={loadingMoreFeed}
                  onClick={onLoadMore}
                  className="w-full h-9 px-4 rounded-lg border border-[#DCE1E8] dark:border-[#34373E] bg-[#FAFBFD] dark:bg-[#23252A] hover:border-[#0B72E7] hover:text-[#0B72E7] dark:hover:text-[#58A6FF] text-[12.5px] font-medium text-[#2C313A] dark:text-[#D3D7DF] inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60 cursor-pointer"
                >
                  {loadingMoreFeed && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{loadingMoreFeed ? tr('Загрузка...', 'Loading...') : tr('Загрузить ещё 10', 'Load 10 more')}</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
