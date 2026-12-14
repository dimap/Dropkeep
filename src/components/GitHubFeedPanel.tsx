import { useMemo, useState } from 'react';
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
import type {
  Bookmark,
  GitHubReleaseItem,
  GitHubRepoInfo,
  GitHubSyncStatus,
} from '../types';
import { formatShortDate, isSafeExternalHref, parseGitHubRepoKey } from '../utils/icons';

interface GitHubFeedPanelProps {
  selectedBookmark: Bookmark | null;
  releases: GitHubReleaseItem[];
  repos: GitHubRepoInfo[];
  repoDetails: {
    repo: GitHubRepoInfo | null;
    releases: GitHubReleaseItem[];
  } | null;
  loadingFeed: boolean;
  loadingRepoDetails: boolean;
  syncStatus: GitHubSyncStatus;
  singleSyncing: boolean;
  totalUnread: number;
  trackedRepoCount: number;
  unreadOnly: boolean;
  onUnreadOnlyChange: (val: boolean) => void;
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

const COMPACT_NUMBER_FMT = new Intl.NumberFormat('ru-RU', {
  notation: 'compact',
  maximumFractionDigits: 1,
});

function formatCompactCount(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return '0';
  if (val < 1000) return String(val);
  return COMPACT_NUMBER_FMT.format(val);
}

function CollapsibleChangelog({ body }: { body: string }) {
  const [expanded, setExpanded] = useState(false);

  const { previewText, fullText, isLong, hiddenLines } = useMemo(() => {
    const trimmed = (body || '').trim();
    if (!trimmed) {
      return { previewText: '', fullText: '', isLong: false, hiddenLines: 0 };
    }
    const lines = trimmed.split(/\r?\n/);
    const long = lines.length > 10;
    return {
      previewText: long ? lines.slice(0, 10).join('\n') : trimmed,
      fullText: trimmed,
      isLong: long,
      hiddenLines: long ? lines.length - 10 : 0,
    };
  }, [body]);

  if (!fullText) {
    return (
      <p className="text-[12px] italic text-[#8B929E] dark:text-[#747B88]">
        Описание релиза не указано
      </p>
    );
  }

  return (
    <div className="space-y-1.5">
      <div className="text-[12.5px] leading-[1.55] text-[#2C313A] dark:text-[#D3D7DF] whitespace-pre-wrap break-words font-normal">
        {expanded ? fullText : previewText}
      </div>

      {isLong && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex items-center gap-1 text-[12px] font-medium text-[#0B72E7] dark:text-[#58A6FF] hover:underline cursor-pointer"
        >
          {expanded ? (
            <>
              <ChevronUp className="w-3.5 h-3.5" />
              <span>Свернуть</span>
            </>
          ) : (
            <>
              <ChevronDown className="w-3.5 h-3.5" />
              <span className="tabular-nums">Показать полностью (ещё {hiddenLines} строк)</span>
            </>
          )}
        </button>
      )}
    </div>
  );
}

function ReleaseCard({
  release,
  showRepoHeader,
  onSelectBookmarkById,
  onMarkReleaseRead,
}: {
  release: GitHubReleaseItem;
  showRepoHeader: boolean;
  onSelectBookmarkById: (bookmarkId: string) => void;
  onMarkReleaseRead: (releaseId: string, isRead: boolean) => void;
}) {
  const safeReleaseHref = isSafeExternalHref(release.url);
  const formattedDate = formatShortDate(release.published_at);
  const showDistinctTitle =
    Boolean(release.title) &&
    release.title.trim().toLowerCase() !== release.tag_name.trim().toLowerCase();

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
            <div className="flex items-center gap-1.5 min-w-0">
              {!release.is_read && (
                <span
                  title="Непрочитанный релиз"
                  className="w-2 h-2 rounded-full bg-[#0B72E7] dark:bg-[#58A6FF] shrink-0"
                />
              )}
              {release.bookmark_id ? (
                <button
                  type="button"
                  onClick={() => onSelectBookmarkById(release.bookmark_id!)}
                  className="text-[12.5px] font-semibold text-[#181A1F] dark:text-[#F1F3F5] hover:text-[#0B72E7] dark:hover:text-[#58A6FF] truncate text-left cursor-pointer"
                >
                  {release.full_name}
                </button>
              ) : (
                <span className="text-[12.5px] font-semibold text-[#181A1F] dark:text-[#F1F3F5] truncate">
                  {release.full_name}
                </span>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px]">
            {!showRepoHeader && !release.is_read && (
              <span
                title="Непрочитанный релиз"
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
            title={release.is_read ? 'Отметить непрочитанным' : 'Отметить прочитанным'}
            aria-label={release.is_read ? 'Отметить непрочитанным' : 'Отметить прочитанным'}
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
              title="Открыть релиз на GitHub"
              aria-label="Открыть релиз на GitHub"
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
  loadingRepoDetails,
  syncStatus,
  singleSyncing,
  totalUnread,
  trackedRepoCount,
  unreadOnly,
  onUnreadOnlyChange,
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
    const safeAvatar = activeRepo?.avatar_url ? isSafeExternalHref(activeRepo.avatar_url) : false;
    const repoUnreadCount =
      activeRepo?.unread_count ?? projectReleases.filter((r) => !r.is_read).length;

    const metaSegments: string[] = [];
    if (activeRepo?.language) metaSegments.push(activeRepo.language);
    if (activeRepo?.license) metaSegments.push(activeRepo.license);
    if (activeRepo?.pushed_at) metaSegments.push(`Обновлён ${formatShortDate(activeRepo.pushed_at)}`);

    return (
      <aside className="dk-surface fixed inset-y-0 right-0 z-30 w-full max-w-[440px] lg:static lg:w-[420px] xl:w-[460px] lg:shrink-0 h-full flex flex-col bg-white dark:bg-[#1E1F23] border-l border-[#E6E8EC] dark:border-[#2B2D32]">
        {/* Header */}
        <div className="h-[54px] px-4 flex items-center justify-between gap-2 border-b border-[#E6E8EC] dark:border-[#2B2D32] shrink-0">
          <button
            type="button"
            onClick={onClearSelectedBookmark}
            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#5F6672] dark:text-[#C4C9D4] hover:text-[#181A1F] dark:hover:text-white transition-colors cursor-pointer min-w-0"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" />
            <span className="truncate">Все релизы</span>
            {totalUnread > 0 && (
              <span className="text-[11.5px] tabular-nums text-[#0B72E7] dark:text-[#58A6FF] font-semibold">
                ({totalUnread})
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть панель GitHub"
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
              {safeAvatar ? (
                <img
                  src={activeRepo!.avatar_url}
                  alt=""
                  referrerPolicy="no-referrer"
                  className="w-10 h-10 rounded-lg border border-[#E6E8EC] dark:border-[#32353B] object-cover shrink-0 bg-[#F4F5F7] dark:bg-[#2A2C31]"
                />
              ) : (
                <div className="w-10 h-10 rounded-lg border border-[#E6E8EC] dark:border-[#32353B] bg-[#F4F5F7] dark:bg-[#2A2C31] flex items-center justify-center text-[#5F6672] dark:text-[#A1A7B3] shrink-0">
                  <Github className="w-5 h-5" />
                </div>
              )}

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
                  <span>{formatCompactCount(activeRepo.stars)}</span>
                </span>
              )}
              {activeRepo && activeRepo.forks > 0 && (
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <GitFork className="w-3.5 h-3.5" />
                  <span>{formatCompactCount(activeRepo.forks)}</span>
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

            {/* Action Bar: Dedicated Edit Button + GitHub Link + Homepage + Refresh */}
            <div className="pt-1 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onEditBookmark(selectedBookmark)}
                className="h-8 px-3 rounded-md bg-[#0B72E7] hover:bg-[#0960C5] text-white text-[12.5px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>Редактировать</span>
              </button>

              {safeRepoHref && (
                <a
                  href={activeRepo?.canonical_url || selectedBookmark.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-8 px-2.5 rounded-md border border-[#DCE1E8] dark:border-[#34373E] text-[12.5px] font-medium text-[#2C313A] dark:text-[#D3D7DF] hover:border-[#0B72E7] hover:text-[#0B72E7] dark:hover:text-[#58A6FF] inline-flex items-center gap-1.5 transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>GitHub</span>
                </a>
              )}

              {safeHomepageHref && (
                <a
                  href={activeRepo!.homepage}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={activeRepo!.homepage}
                  className="h-8 px-2.5 rounded-md border border-[#DCE1E8] dark:border-[#34373E] text-[12.5px] font-medium text-[#5F6672] dark:text-[#A1A7B3] hover:border-[#0B72E7] hover:text-[#181A1F] dark:hover:text-white inline-flex items-center gap-1.5 transition-colors"
                >
                  <Globe className="w-3.5 h-3.5" />
                  <span>Сайт</span>
                </a>
              )}

              <button
                type="button"
                disabled={singleSyncing || loadingRepoDetails}
                onClick={() => onSyncSingleRepo(selectedBookmark)}
                title="Обновить информацию и релизы"
                className="h-8 px-2.5 rounded-md border border-[#DCE1E8] dark:border-[#34373E] text-[12.5px] font-medium text-[#5F6672] dark:text-[#A1A7B3] hover:border-[#0B72E7] hover:text-[#181A1F] dark:hover:text-white inline-flex items-center gap-1.5 transition-colors disabled:opacity-55 cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${singleSyncing || loadingRepoDetails ? 'animate-spin' : ''}`}
                />
                <span>Обновить</span>
              </button>
            </div>
          </div>

          {/* Per-Repo Releases Header */}
          <div className="px-4 py-2.5 border-b border-[#ECEEF2] dark:border-[#2B2D32] flex items-center justify-between gap-2 bg-[#FAFBFD] dark:bg-[#191B1F]">
            <div className="flex items-center gap-2">
              <span className="text-[12px] font-semibold uppercase tracking-[0.04em] text-[#5F6672] dark:text-[#8E96A4]">
                Релизы проекта
              </span>
              {repoUnreadCount > 0 && (
                <span className="text-[11.5px] font-semibold tabular-nums text-[#0B72E7] dark:text-[#58A6FF]">
                  {repoUnreadCount} новых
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
                <span>Прочитать все</span>
              </button>
            )}
          </div>

          {/* Per-Repo Release List */}
          {loadingRepoDetails && projectReleases.length === 0 ? (
            <div className="py-14 flex flex-col items-center justify-center gap-2 text-[13px] text-[#7A828F] dark:text-[#8E96A4]">
              <Loader2 className="w-5 h-5 animate-spin text-[#0B72E7]" />
              <span>Загрузка релизов из GitHub...</span>
            </div>
          ) : projectReleases.length === 0 ? (
            <div className="px-6 py-12 text-center space-y-2.5">
              <p className="text-[13px] font-medium text-[#181A1F] dark:text-[#F1F3F5]">
                У этого репозитория нет опубликованных релизов
              </p>
              <p className="text-[12.5px] text-[#7A828F] dark:text-[#8E96A4]">
                GitHub Releases и теги не найдены или ещё не проверялись.
              </p>
              <button
                type="button"
                disabled={singleSyncing}
                onClick={() => onSyncSingleRepo(selectedBookmark)}
                className="mt-1 h-8 px-3 rounded-md border border-[#DCE1E8] dark:border-[#34373E] text-[12.5px] font-medium text-[#2C313A] dark:text-[#D3D7DF] hover:border-[#0B72E7] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${singleSyncing ? 'animate-spin' : ''}`} />
                <span>Проверить снова</span>
              </button>
            </div>
          ) : (
            <div>
              {projectReleases.map((rel) => (
                <ReleaseCard
                  key={rel.id}
                  release={rel}
                  showRepoHeader={false}
                  onSelectBookmarkById={onSelectBookmarkById}
                  onMarkReleaseRead={onMarkReleaseRead}
                />
              ))}
            </div>
          )}
        </div>
      </aside>
    );
  }

  // Global Releases Feed Mode (default when GitHub filter is selected)
  const neverCheckedCount = repos.filter((r) => !r.last_checked_at).length;

  return (
    <aside className="dk-surface fixed inset-y-0 right-0 z-30 w-full max-w-[440px] lg:static lg:w-[420px] xl:w-[460px] lg:shrink-0 h-full flex flex-col bg-white dark:bg-[#1E1F23] border-l border-[#E6E8EC] dark:border-[#2B2D32]">
      {/* Header */}
      <div className="h-[54px] px-4 flex items-center justify-between gap-2 border-b border-[#E6E8EC] dark:border-[#2B2D32] shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Github className="w-4 h-4 text-[#181A1F] dark:text-[#F1F3F5] shrink-0" />
          <span className="text-[14px] font-semibold text-[#181A1F] dark:text-[#F1F3F5] truncate">
            Релизы GitHub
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
              title="Остановить проверку"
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
              title="Проверить новые релизы по всем репозиториям"
              className="h-8 px-2.5 rounded-md text-[12.5px] font-medium text-[#5F6672] dark:text-[#C4C9D4] hover:bg-[#F3F4F6] dark:hover:bg-[#2B2D32] hover:text-[#181A1F] dark:hover:text-white inline-flex items-center gap-1.5 transition-colors disabled:opacity-45 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Обновить</span>
            </button>
          )}

          {totalUnread > 0 && (
            <button
              type="button"
              onClick={() => onMarkAllRead()}
              title="Отметить все релизы прочитанными"
              aria-label="Отметить все релизы прочитанными"
              className="w-8 h-8 rounded-md flex items-center justify-center text-[#5F6672] dark:text-[#A1A7B3] hover:bg-[#F3F4F6] dark:hover:bg-[#2B2D32] hover:text-[#0B72E7] dark:hover:text-[#58A6FF] transition-colors cursor-pointer"
            >
              <CheckCheck className="w-4 h-4" />
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть панель GitHub"
            className="w-8 h-8 rounded-md flex items-center justify-center text-[#5F6672] dark:text-[#A1A7B3] hover:bg-[#F3F4F6] dark:hover:bg-[#2B2D32] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Subheader: Read/Unread filter + Repo counter */}
      <div className="px-4 py-2 border-b border-[#ECEEF2] dark:border-[#2B2D32] flex items-center justify-between gap-2 bg-[#FAFBFD] dark:bg-[#191B1F] shrink-0">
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
            Все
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
            Непрочитанные{totalUnread > 0 ? ` (${totalUnread})` : ''}
          </button>
        </div>

        <span className="text-[11.5px] tabular-nums text-[#7A828F] dark:text-[#8E96A4]">
          Репозиториев: {trackedRepoCount}
        </span>
      </div>

      {/* Sync Prompt Banner if new un-checked repos exist */}
      {!syncStatus.running && trackedRepoCount > 0 && neverCheckedCount > 0 && (
        <div className="px-4 py-2 border-b border-[#ECEEF2] dark:border-[#2B2D32] bg-[#F5F9FF] dark:bg-[#192334]/60 flex items-center justify-between gap-2 text-[12px]">
          <span className="text-[#2C313A] dark:text-[#D3D7DF] tabular-nums">
            Не проверено репозиториев: {neverCheckedCount}
          </span>
          <button
            type="button"
            onClick={onSyncAll}
            className="font-medium text-[#0B72E7] dark:text-[#58A6FF] hover:underline shrink-0 cursor-pointer"
          >
            Проверить сейчас
          </button>
        </div>
      )}

      {/* Feed Body */}
      <div className="flex-1 overflow-y-auto">
        {loadingFeed && releases.length === 0 ? (
          <div className="py-16 flex flex-col items-center justify-center gap-2 text-[13px] text-[#7A828F] dark:text-[#8E96A4]">
            <Loader2 className="w-5 h-5 animate-spin text-[#0B72E7]" />
            <span>Загрузка ленты релизов...</span>
          </div>
        ) : trackedRepoCount === 0 ? (
          <div className="px-6 py-16 text-center space-y-2">
            <Github className="w-8 h-8 mx-auto text-[#8B929E] opacity-70" />
            <p className="text-[14px] font-semibold text-[#181A1F] dark:text-[#F1F3F5]">
              Нет репозиториев GitHub
            </p>
            <p className="text-[12.5px] text-[#7A828F] dark:text-[#8E96A4] leading-relaxed">
              Сохраните или импортируйте ссылки вида github.com/владелец/репозиторий — здесь появится единая лента их релизов.
            </p>
          </div>
        ) : releases.length === 0 ? (
          <div className="px-6 py-16 text-center space-y-3">
            <Github className="w-8 h-8 mx-auto text-[#8B929E] opacity-70" />
            <div className="space-y-1">
              <p className="text-[14px] font-semibold text-[#181A1F] dark:text-[#F1F3F5]">
                {unreadOnly ? 'Непрочитанных релизов нет' : 'Лента релизов пока пуста'}
              </p>
              <p className="text-[12.5px] text-[#7A828F] dark:text-[#8E96A4]">
                {unreadOnly
                  ? 'Все загруженные обновления уже отмечены прочитанными.'
                  : 'Нажмите «Проверить релизы», чтобы загрузить последние версии репозиториев.'}
              </p>
            </div>
            {unreadOnly ? (
              <button
                type="button"
                onClick={() => onUnreadOnlyChange(false)}
                className="h-8 px-3 rounded-md border border-[#DCE1E8] dark:border-[#34373E] text-[12.5px] font-medium text-[#2C313A] dark:text-[#D3D7DF] hover:border-[#0B72E7] cursor-pointer"
              >
                Показать все релизы
              </button>
            ) : (
              <button
                type="button"
                disabled={syncStatus.running}
                onClick={onSyncAll}
                className="h-8 px-3.5 rounded-md bg-[#0B72E7] hover:bg-[#0960C5] text-white text-[12.5px] font-medium inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncStatus.running ? 'animate-spin' : ''}`} />
                <span>Проверить релизы</span>
              </button>
            )}
          </div>
        ) : (
          <div>
            {releases.map((rel) => (
              <ReleaseCard
                key={rel.id}
                release={rel}
                showRepoHeader
                onSelectBookmarkById={onSelectBookmarkById}
                onMarkReleaseRead={onMarkReleaseRead}
              />
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}
