import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Github, Loader2, Search, Sparkles, X } from 'lucide-react';
import { api } from './api';
import { AddBookmarkModal, type AddModalMode, type BookmarkDraft } from './components/AddBookmarkModal';
import { AuthGate } from './components/AuthGate';
import { BookmarkViews, type BulkRefreshProgress } from './components/BookmarkViews';
import { CollectionModal } from './components/CollectionModal';
import { GitHubFeedPanel } from './components/GitHubFeedPanel';
import { InspectorPanel } from './components/InspectorPanel';
import { OfflineIndicator } from './components/OfflineIndicator';
import { usePersistedPanelWidth } from './components/PanelResizeHandle';
import { PdfViewerModal } from './components/PdfViewerModal';
import { SettingsModal } from './components/SettingsModal';
import { Sidebar } from './components/Sidebar';
import { getSortLabel, SORT_LABELS, TopBar } from './components/TopBar';
import { ViewSettingsMenu } from './components/ViewSettingsMenu';
import { YouTubeModal } from './components/YouTubeModal';
import { type Lang, useI18n } from './i18n';
import type {
  AppPreferences,
  AuthStatus,
  Bookmark,
  Collection,
  DisplayFields,
  GitHubFeedData,
  GitHubReleaseItem,
  GitHubReleaseKindFilter,
  GitHubRepoInfo,
  GitHubSyncStatus,
  NavScope,
  SmartFilter,
  SmartStats,
  SortMode,
  TagCount,
  TodoItem,
  ViewMode,
} from './types';
import { isYouTubeUrl } from './utils/icons';
import {
  type ContextViewSettings,
  type ContextViewSettingsMap,
  getViewContextKey,
  loadContextViewSettingsMap,
  loadGlobalDefaultViewSettings,
  loadPreferences,
  saveContextViewSettingsMap,
  savePreferences,
} from './utils/preferences';

const EMPTY_STATS: SmartStats = {
  all: 0,
  unsorted: 0,
  favorites: 0,
  trash: 0,
  articles: 0,
  videos: 0,
  youtube: 0,
  github: 0,
  githubUnread: 0,
  images: 0,
  links: 0,
  documents: 0,
  notes: 0,
  todos: 0,
  highlights: 0,
  untagged: 0,
  duplicates: 0,
  broken: 0,
  localBlocked: 0,
  offline: 0,
  offlineVideos: 0,
  dbSizeBytes: 0,
  snapshotsSizeBytes: 0,
  videosSizeBytes: 0,
  ytDlpAvailable: false,
  dbPath: '',
};

const FILTER_TITLES: Record<SmartFilter, string> = {
  '': '',
  note: 'Заметки',
  todo: 'Списки задач',
  article: 'Статьи',
  video: 'Видео',
  youtube: 'Видео YouTube',
  github: 'GitHub',
  image: 'Изображения',
  link: 'Ссылки',
  document: 'Документы',
  highlights: 'С заметками и цитатами',
  offline: 'Офлайн-копии',
  untagged: 'Без тегов',
  duplicates: 'Дубликаты',
  broken: 'Сломанные ссылки',
  local_blocked: 'Доступны извне (блок локально)',
};

const FILTER_TITLES_EN: Record<SmartFilter, string> = {
  '': '',
  note: 'Notes',
  todo: 'To-do lists',
  article: 'Articles',
  video: 'Videos',
  youtube: 'YouTube videos',
  github: 'GitHub',
  image: 'Images',
  link: 'Links',
  document: 'Documents',
  highlights: 'Notes & Highlights',
  offline: 'Offline copies',
  untagged: 'Untagged',
  duplicates: 'Duplicates',
  broken: 'Broken links',
  local_blocked: 'Available externally (blocked locally)',
};

function getFilterTitle(filter: SmartFilter, lang: Lang): string {
  return lang === 'en' ? FILTER_TITLES_EN[filter] : FILTER_TITLES[filter];
}

const VALID_NAV_SCOPES: NavScope[] = ['all', 'unsorted', 'favorites', 'trash', 'collection'];

interface SavedNavState {
  scope: NavScope;
  activeCollectionId: string | null;
  activeFilter: SmartFilter;
  activeTag: string | null;
}

function sanitizeNavState(raw: Partial<SavedNavState> | null | undefined): SavedNavState {
  const scopeVal =
    typeof raw?.scope === 'string' && VALID_NAV_SCOPES.includes(raw.scope as NavScope)
      ? (raw.scope as NavScope)
      : 'all';
  const filterVal =
    typeof raw?.activeFilter === 'string' && raw.activeFilter in FILTER_TITLES
      ? (raw.activeFilter as SmartFilter)
      : '';
  const collectionVal =
    scopeVal === 'collection' &&
    typeof raw?.activeCollectionId === 'string' &&
    raw.activeCollectionId.trim()
      ? raw.activeCollectionId.trim()
      : null;
  const tagVal =
    typeof raw?.activeTag === 'string' && raw.activeTag.trim() ? raw.activeTag.trim() : null;

  return {
    scope: scopeVal === 'collection' && !collectionVal ? 'all' : scopeVal,
    activeCollectionId: collectionVal,
    activeFilter: filterVal,
    activeTag: tagVal,
  };
}

function readNavStateFromHash(): SavedNavState | null {
  if (typeof window === 'undefined') return null;
  const rawHash = window.location.hash.replace(/^#/, '').trim();
  if (!rawHash) return null;
  try {
    const params = new URLSearchParams(rawHash);
    const tag = params.get('tag');
    const filter = params.get('filter');
    const collection = params.get('collection');
    const scope = params.get('scope');
    if (!tag && !filter && !collection && !scope) return null;
    return sanitizeNavState({
      scope: collection ? 'collection' : ((scope as NavScope) || 'all'),
      activeCollectionId: collection || null,
      activeFilter: (filter as SmartFilter) || '',
      activeTag: tag || null,
    });
  } catch {
    return null;
  }
}

function loadInitialNavState(): SavedNavState {
  const fromHash = readNavStateFromHash();
  if (fromHash) return fromHash;
  if (typeof window === 'undefined') {
    return { scope: 'all', activeCollectionId: null, activeFilter: '', activeTag: null };
  }
  for (const storage of [window.localStorage, window.sessionStorage]) {
    try {
      const raw = storage.getItem('dropkeep_nav_state');
      if (raw) {
        return sanitizeNavState(JSON.parse(raw) as Partial<SavedNavState>);
      }
    } catch {
      // ignore storage access errors
    }
  }
  return { scope: 'all', activeCollectionId: null, activeFilter: '', activeTag: null };
}

function persistNavState(nav: SavedNavState): void {
  if (typeof window === 'undefined') return;
  const serialized = JSON.stringify(nav);
  for (const storage of [window.localStorage, window.sessionStorage]) {
    try {
      storage.setItem('dropkeep_nav_state', serialized);
    } catch {
      // ignore storage quota errors
    }
  }
  try {
    const params = new URLSearchParams();
    if (nav.activeTag) {
      params.set('tag', nav.activeTag);
    } else if (nav.activeFilter) {
      params.set('filter', nav.activeFilter);
    } else if (nav.scope === 'collection' && nav.activeCollectionId) {
      params.set('collection', nav.activeCollectionId);
    } else if (nav.scope !== 'all') {
      params.set('scope', nav.scope);
    }
    const nextHash = params.toString() ? `#${params.toString()}` : '';
    const nextUrl = `${window.location.pathname}${window.location.search}${nextHash}`;
    if (`${window.location.pathname}${window.location.search}${window.location.hash}` !== nextUrl) {
      window.history.replaceState(null, '', nextUrl);
    }
  } catch {
    // ignore history API errors in restricted iframes
  }
}

function extractHttpUrlFromText(input: string): string | null {
  const match = input.match(/https?:\/\/[^\s<>"')]+/i);
  if (!match) return null;
  const candidate = match[0].replace(/[.,!?;:]+$/, '');
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function readBookmarkletDraftFromUrl(): BookmarkDraft | null {
  if (typeof window === 'undefined') return null;
  try {
    const params = new URLSearchParams(window.location.search);
    const isAddTrigger = params.get('add') === '1';
    const rawUrl = (params.get('url') || '').trim();
    const rawTitle = (params.get('title') || '').trim().slice(0, 300);
    const rawExcerpt = (params.get('excerpt') || '').trim().slice(0, 1000);
    const rawText = (params.get('text') || '').trim().slice(0, 2000);

    if (!isAddTrigger && !rawUrl && !rawText && !rawTitle) return null;

    // Direct URL param or URL embedded inside Android Web Share `text`
    let resolvedUrl = '';
    if (rawUrl) {
      const parsed = new URL(rawUrl);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        resolvedUrl = parsed.toString();
      }
    }
    if (!resolvedUrl && rawText) {
      resolvedUrl = extractHttpUrlFromText(rawText) || '';
    }

    if (resolvedUrl) {
      let excerpt = rawExcerpt;
      if (!excerpt && rawText) {
        const cleaned = rawText.replace(resolvedUrl, '').trim().slice(0, 1000);
        if (cleaned && cleaned !== rawTitle) excerpt = cleaned;
      }
      return {
        url: resolvedUrl,
        title: rawTitle,
        excerpt,
      };
    }

    // Shared plain text without a URL -> open as Note
    if (rawText || rawTitle) {
      return {
        url: '',
        title: rawTitle,
        note: rawText || rawTitle,
      };
    }

    // PWA home-screen shortcut (/?add=1) -> open empty Add modal
    if (isAddTrigger) {
      return { url: '' };
    }

    return null;
  } catch {
    return null;
  }
}

export default function App() {
  const { lang, tr } = useI18n();
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [preferences, setPreferences] = useState<AppPreferences>(() => loadPreferences());
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  });
  const darkMode =
    preferences.theme === 'dark' || (preferences.theme === 'system' && systemPrefersDark);

  const [viewSettingsByContext, setViewSettingsByContext] = useState<ContextViewSettingsMap>(() =>
    loadContextViewSettingsMap(loadPreferences().defaultViewMode)
  );

  const [sortMode, setSortMode] = useState<SortMode>(() => {
    try {
      const saved = window.localStorage.getItem('dropkeep_sort') as SortMode | null;
      if (saved && ['newest', 'oldest', 'title_asc', 'title_desc', 'domain'].includes(saved)) {
        return saved;
      }
    } catch {
      // ignore
    }
    return 'newest';
  });

  const initialNav = useMemo(() => loadInitialNavState(), []);

  const [scope, setScope] = useState<NavScope>(initialNav.scope);
  const [activeCollectionId, setActiveCollectionId] = useState<string | null>(
    initialNav.activeCollectionId
  );
  const [activeFilter, setActiveFilter] = useState<SmartFilter>(initialNav.activeFilter);
  const [activeTag, setActiveTag] = useState<string | null>(initialNav.activeTag);

  const viewContextKey = useMemo(
    () =>
      getViewContextKey({
        scope,
        activeCollectionId,
        activeFilter,
        activeTag,
      }),
    [scope, activeCollectionId, activeFilter, activeTag]
  );

  const defaultContextView = useMemo<ContextViewSettings>(
    () => loadGlobalDefaultViewSettings(preferences.defaultViewMode),
    [preferences.defaultViewMode]
  );

  const customContextView = viewSettingsByContext[viewContextKey];
  const activeViewSettings = customContextView || defaultContextView;
  const viewMode = activeViewSettings.viewMode;
  const columnCount = activeViewSettings.columnCount;
  const displayFields = activeViewSettings.displayFields;
  const isCustomViewForContext = Boolean(customContextView);
  const [search, setSearch] = useState('');
  const [aiConfigured, setAiConfigured] = useState(false);
  const [smartSearchMode, setSmartSearchMode] = useState(false);
  const [smartSearchLoading, setSmartSearchLoading] = useState(false);
  const [smartSearchMeta, setSmartSearchMeta] = useState<{
    query: string;
    scannedCount: number;
    reasons: Record<string, string>;
  } | null>(null);
  const [smartSearchError, setSmartSearchError] = useState('');

  const [collections, setCollections] = useState<Collection[]>([]);
  const [tags, setTags] = useState<TagCount[]>([]);
  const [stats, setStats] = useState<SmartStats>(EMPTY_STATS);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [loading, setLoading] = useState(true);

  const [activeBookmark, setActiveBookmark] = useState<Bookmark | null>(null);
  const [inspectorMode, setInspectorMode] = useState<'preview' | 'edit'>('edit');
  const [pdfViewerBookmark, setPdfViewerBookmark] = useState<Bookmark | null>(null);
  const [savingPdfId, setSavingPdfId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [refreshingIds, setRefreshingIds] = useState<string[]>([]);
  const [bulkRefreshProgress, setBulkRefreshProgress] = useState<BulkRefreshProgress | null>(null);
  const bulkRefreshCancelRef = useRef(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('dropkeep_sidebar_open') !== '0';
    } catch {
      return true;
    }
  });
  const [sidebarWidth, setSidebarWidth, resetSidebarWidth] = usePersistedPanelWidth(
    'dropkeep_sidebar_width',
    260,
    210,
    420
  );
  const [rightPanelWidth, setRightPanelWidth, resetRightPanelWidth] = usePersistedPanelWidth(
    'dropkeep_right_panel_width',
    440,
    360,
    820
  );
  const [youtubeModalBookmark, setYoutubeModalBookmark] = useState<Bookmark | null>(null);

  // GitHub Release Tracker State
  const [githubPanelOpen, setGithubPanelOpen] = useState<boolean>(() => {
    if (initialNav.activeFilter !== 'github') return false;
    return typeof window === 'undefined' || window.innerWidth >= 1024;
  });
  const [selectedGitHubBookmark, setSelectedGitHubBookmark] = useState<Bookmark | null>(null);
  const [githubFeed, setGithubFeed] = useState<GitHubFeedData | null>(null);
  const [githubFeedLoading, setGithubFeedLoading] = useState(false);
  const [githubFeedLoadingMore, setGithubFeedLoadingMore] = useState(false);
  const [githubUnreadOnly, setGithubUnreadOnly] = useState(false);
  const [githubReleaseKind, setGithubReleaseKind] = useState<GitHubReleaseKindFilter>(() => {
    try {
      const saved = window.localStorage.getItem('dropkeep_github_release_kind');
      if (saved === 'stable' || saved === 'prerelease' || saved === 'all') return saved;
    } catch {
      // ignore
    }
    return 'all';
  });
  const [githubRepoDetails, setGithubRepoDetails] = useState<{
    bookmarkId: string;
    repo: GitHubRepoInfo | null;
    releases: GitHubReleaseItem[];
  } | null>(null);
  const [githubRepoLoading, setGithubRepoLoading] = useState(false);
  const [githubSingleSyncing, setGithubSingleSyncing] = useState(false);
  const [githubSyncStatus, setGithubSyncStatus] = useState<GitHubSyncStatus>({
    running: false,
    total: 0,
    completed: 0,
    newReleases: 0,
    errors: 0,
    lastSyncedAt: null,
  });
  const wasGithubSyncRunningRef = useRef(false);
  const githubLoadedCountRef = useRef(10);

  // Modals
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addModalMode, setAddModalMode] = useState<AddModalMode>('single');
  const [addModalDraft, setAddModalDraft] = useState<BookmarkDraft | null>(null);
  const [pendingBookmarklet, setPendingBookmarklet] = useState<BookmarkDraft | null>(() =>
    readBookmarkletDraftFromUrl()
  );
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [collectionModalState, setCollectionModalState] = useState<{
    open: boolean;
    editing: Collection | null;
    parentId: string | null;
  }>({ open: false, editing: null, parentId: null });
  const [confirmState, setConfirmState] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 2600);
  }, []);

  // Listen for OS light/dark changes when theme is set to 'system'
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
    setSystemPrefersDark(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Sync theme (system / light / dark / dark-sidebar / sepia), largeFont, and persistence
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', darkMode);
    root.classList.toggle('theme-sepia', preferences.theme === 'sepia');
    root.classList.toggle('font-large', preferences.largeFont);
    savePreferences(preferences);
  }, [preferences, darkMode]);

  useEffect(() => {
    try {
      window.localStorage.setItem('dropkeep_sort', sortMode);
    } catch {
      // ignore
    }
  }, [sortMode]);

  useEffect(() => {
    persistNavState({ scope, activeCollectionId, activeFilter, activeTag });
  }, [scope, activeCollectionId, activeFilter, activeTag]);

  const handleUpdatePreferences = useCallback((patch: Partial<AppPreferences>) => {
    setPreferences((prev) => ({ ...prev, ...patch }));
    if (patch.defaultViewMode) {
      try {
        window.localStorage.setItem('dropkeep_view', patch.defaultViewMode);
      } catch {
        // ignore
      }
    }
  }, []);

  const handleTogglePinFilter = useCallback((filter: SmartFilter) => {
    if (!filter) return;
    setPreferences((prev) => {
      const exists = prev.pinnedFilters.includes(filter);
      const nextPinned = exists
        ? prev.pinnedFilters.filter((f) => f !== filter)
        : [...prev.pinnedFilters, filter];
      return { ...prev, pinnedFilters: nextPinned };
    });
  }, []);

  const updateCurrentContextView = useCallback(
    (updater: (current: ContextViewSettings) => ContextViewSettings) => {
      setViewSettingsByContext((prev) => {
        const current = prev[viewContextKey] || defaultContextView;
        const nextForKey = updater(current);
        const nextMap: ContextViewSettingsMap = {
          ...prev,
          [viewContextKey]: nextForKey,
        };
        saveContextViewSettingsMap(nextMap);
        return nextMap;
      });
    },
    [viewContextKey, defaultContextView]
  );

  const handleViewModeChange = useCallback(
    (mode: ViewMode) => {
      updateCurrentContextView((curr) => ({ ...curr, viewMode: mode }));
    },
    [updateCurrentContextView]
  );

  const handleColumnCountChange = useCallback(
    (cols: number) => {
      const clamped = Math.max(0, Math.min(6, Math.round(cols)));
      updateCurrentContextView((curr) => ({ ...curr, columnCount: clamped }));
    },
    [updateCurrentContextView]
  );

  const handleToggleDisplayField = useCallback(
    (field: keyof DisplayFields) => {
      updateCurrentContextView((curr) => ({
        ...curr,
        displayFields: {
          ...curr.displayFields,
          [field]: !curr.displayFields[field],
        },
      }));
    },
    [updateCurrentContextView]
  );

  const handleResetContextView = useCallback(() => {
    setViewSettingsByContext((prev) => {
      if (!(viewContextKey in prev)) return prev;
      const nextMap = { ...prev };
      delete nextMap[viewContextKey];
      saveContextViewSettingsMap(nextMap);
      return nextMap;
    });
  }, [viewContextKey]);

  // Check auth status on initial mount
  const checkAuth = useCallback(async () => {
    try {
      const status = await api.getAuthStatus();
      setAuthStatus(status);
    } catch {
      setAuthStatus({ authEnabled: false, authenticated: true, source: 'none' });
    }
  }, []);

  useEffect(() => {
    checkAuth();
  }, [checkAuth]);

  const loadWorkspace = useCallback(async () => {
    try {
      const data = await api.getWorkspace();
      setCollections(data.collections);
      setTags(data.tags);
      setStats(data.stats);
      setAiConfigured(Boolean(data.aiConfigured));
      setActiveCollectionId((curr) => {
        if (curr && !data.collections.some((c) => c.id === curr)) {
          setScope((prevScope) => (prevScope === 'collection' ? 'all' : prevScope));
          return null;
        }
        return curr;
      });
      setActiveTag((curr) => (curr && !data.tags.some((t) => t.tag === curr) ? null : curr));
    } catch (err) {
      if ((err as { status?: number }).status === 401) {
        setAuthStatus((prev) => (prev ? { ...prev, authenticated: false } : prev));
      }
    }
  }, []);

  const effectiveSearch = smartSearchMode ? '' : search.trim();

  const loadBookmarks = useCallback(async () => {
    setLoading(true);
    try {
      const items = await api.listBookmarks({
        scope,
        collectionId: scope === 'collection' && activeCollectionId ? activeCollectionId : undefined,
        filterType: activeFilter || undefined,
        tag: activeTag || undefined,
        search: effectiveSearch || undefined,
        sort: sortMode,
        includeNested: preferences.includeNested,
      });
      setBookmarks(items);
      setSelectedIds([]);
      setActiveBookmark((curr) => (curr ? items.find((b) => b.id === curr.id) || null : null));
      setSelectedGitHubBookmark((curr) => (curr ? items.find((b) => b.id === curr.id) || null : null));
      setYoutubeModalBookmark((curr) => (curr ? items.find((b) => b.id === curr.id) || curr : null));
    } catch (err) {
      if ((err as { status?: number }).status === 401) {
        setAuthStatus((prev) => (prev ? { ...prev, authenticated: false } : prev));
      }
    } finally {
      setLoading(false);
    }
  }, [
    scope,
    activeCollectionId,
    activeFilter,
    activeTag,
    effectiveSearch,
    sortMode,
    preferences.includeNested,
  ]);

  const runSmartSearch = useCallback(
    async (explicitQuery?: string) => {
      const q = (explicitQuery ?? search).trim();
      if (!aiConfigured || q.length < 2) return;
      setSmartSearchMode(true);
      setSmartSearchLoading(true);
      setSmartSearchError('');
      try {
        const res = await api.smartSearch({
          query: q,
          scope,
          collectionId: scope === 'collection' && activeCollectionId ? activeCollectionId : undefined,
          filterType: activeFilter || undefined,
          tag: activeTag || undefined,
        });
        setBookmarks(res.bookmarks);
        setSelectedIds([]);
        setSmartSearchMeta({
          query: q,
          scannedCount: res.scannedCount,
          reasons: res.reasons,
        });
      } catch (err) {
        setSmartSearchError(
          err instanceof Error ? err.message : tr('Не удалось выполнить умный поиск с ИИ', 'Failed to run AI smart search')
        );
      } finally {
        setSmartSearchLoading(false);
      }
    },
    [aiConfigured, search, scope, activeCollectionId, activeFilter, activeTag, tr]
  );

  const handleSearchChange = (val: string) => {
    setSearch(val);
    setSmartSearchError('');
    if (!val.trim() && smartSearchMeta) {
      setSmartSearchMeta(null);
      loadBookmarks();
    }
  };

  const handleToggleSmartSearch = () => {
    if (!aiConfigured) return;
    setSmartSearchError('');
    if (smartSearchMode) {
      setSmartSearchMode(false);
      setSmartSearchMeta(null);
    } else {
      setSmartSearchMode(true);
      if (search.trim().length >= 2) {
        runSmartSearch(search);
      }
    }
  };

  const handleExitSmartSearch = () => {
    setSmartSearchMode(false);
    setSmartSearchMeta(null);
    setSmartSearchError('');
  };

  useEffect(() => {
    if (authStatus?.authenticated) {
      loadWorkspace();
    }
  }, [authStatus?.authenticated, loadWorkspace]);

  useEffect(() => {
    if (!authStatus?.authenticated) return;
    if (smartSearchMode && (smartSearchMeta || smartSearchLoading)) return;
    const timer = window.setTimeout(() => {
      loadBookmarks();
    }, effectiveSearch ? 140 : 0);
    return () => window.clearTimeout(timer);
  }, [authStatus?.authenticated, loadBookmarks, effectiveSearch, smartSearchMode, smartSearchMeta, smartSearchLoading]);

  // Auto-open AddBookmarkModal when launched via browser bookmarklet (?add=1&url=...)
  useEffect(() => {
    if (!authStatus?.authenticated || !pendingBookmarklet) return;
    setAddModalDraft(pendingBookmarklet);
    setAddModalOpen(true);
    setPendingBookmarklet(null);
    try {
      window.history.replaceState({}, '', `${window.location.pathname}${window.location.hash}`);
    } catch {
      // ignore
    }
  }, [authStatus?.authenticated, pendingBookmarklet]);

  // Global keyboard shortcuts (Escape to close, N to add bookmark)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (confirmState) {
          setConfirmState(null);
        } else if (pdfViewerBookmark) {
          setPdfViewerBookmark(null);
        } else if (youtubeModalBookmark) {
          setYoutubeModalBookmark(null);
        } else if (addModalOpen) {
          setAddModalOpen(false);
          setAddModalDraft(null);
        } else if (collectionModalState.open) {
          setCollectionModalState({ open: false, editing: null, parentId: null });
        } else if (settingsModalOpen) {
          setSettingsModalOpen(false);
        } else if (activeBookmark) {
          setActiveBookmark(null);
        } else if (activeFilter === 'github' && selectedGitHubBookmark) {
          setSelectedGitHubBookmark(null);
        }
        return;
      }

      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      const isEditing = tag === 'input' || tag === 'textarea' || tag === 'select';
      if (!isEditing && !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        setAddModalDraft(null);
        setAddModalMode(
          activeFilter === 'note' ? 'note' : activeFilter === 'todo' ? 'todo' : 'single'
        );
        setAddModalOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    confirmState,
    pdfViewerBookmark,
    youtubeModalBookmark,
    addModalOpen,
    collectionModalState.open,
    settingsModalOpen,
    activeBookmark,
    activeFilter,
    selectedGitHubBookmark,
  ]);

  const handleToggleDesktopSidebar = useCallback((open: boolean) => {
    setDesktopSidebarOpen(open);
    try {
      window.localStorage.setItem('dropkeep_sidebar_open', open ? '1' : '0');
    } catch {
      // ignore
    }
  }, []);

  const handleReleaseKindChange = useCallback((nextKind: GitHubReleaseKindFilter) => {
    setGithubReleaseKind(nextKind);
    try {
      window.localStorage.setItem('dropkeep_github_release_kind', nextKind);
    } catch {
      // ignore
    }
  }, []);

  const loadGitHubFeed = useCallback(
    async (options?: { preserveLoadedCount?: boolean }) => {
      const limit = options?.preserveLoadedCount
        ? Math.max(10, githubLoadedCountRef.current)
        : 10;
      if (!options?.preserveLoadedCount) {
        githubLoadedCountRef.current = 10;
      }
      setGithubFeedLoading(true);
      try {
        const data = await api.getGitHubFeed({
          unreadOnly: githubUnreadOnly,
          releaseKind: githubReleaseKind,
          limit,
          offset: 0,
        });
        githubLoadedCountRef.current = Math.max(10, data.releases.length);
        setGithubFeed(data);
        setGithubSyncStatus(data.syncStatus);
      } catch {
        // ignore transient error
      } finally {
        setGithubFeedLoading(false);
      }
    },
    [githubUnreadOnly, githubReleaseKind]
  );

  const handleLoadMoreGitHubFeed = useCallback(async () => {
    if (githubFeedLoadingMore || !githubFeed?.hasMore) return;
    setGithubFeedLoadingMore(true);
    try {
      const offset = githubFeed.releases.length;
      const data = await api.getGitHubFeed({
        unreadOnly: githubUnreadOnly,
        releaseKind: githubReleaseKind,
        limit: 10,
        offset,
        includeRepos: false,
      });
      setGithubFeed((prev) => {
        if (!prev) return data;
        const existingIds = new Set(prev.releases.map((r) => r.id));
        const appended = data.releases.filter((r) => !existingIds.has(r.id));
        const merged = [...prev.releases, ...appended];
        githubLoadedCountRef.current = Math.max(10, merged.length);
        return {
          ...prev,
          releases: merged,
          totalUnread: data.totalUnread,
          stableUnread: data.stableUnread,
          prereleaseUnread: data.prereleaseUnread,
          trackedRepoCount: data.trackedRepoCount,
          hasMore: data.hasMore,
          syncStatus: data.syncStatus,
        };
      });
      setGithubSyncStatus(data.syncStatus);
    } catch {
      showToast(tr('Не удалось загрузить ещё релизы', 'Failed to load more releases'));
    } finally {
      setGithubFeedLoadingMore(false);
    }
  }, [githubFeed, githubFeedLoadingMore, githubUnreadOnly, githubReleaseKind, showToast, tr]);

  const loadGitHubRepoDetails = useCallback(
    async (bm: Bookmark, refresh = false) => {
      setGithubRepoLoading(true);
      try {
        const res = await api.getGitHubRepoDetails({ bookmarkId: bm.id, refresh });
        setGithubRepoDetails({
          bookmarkId: bm.id,
          repo: res.repo,
          releases: res.releases,
        });
        setGithubSyncStatus(res.syncStatus);
        void loadGitHubFeed({ preserveLoadedCount: true });
        void loadWorkspace();
      } catch (err) {
        showToast(err instanceof Error ? err.message : tr('Не удалось загрузить данные репозитория', 'Failed to load repository details'));
      } finally {
        setGithubRepoLoading(false);
      }
    },
    [loadGitHubFeed, loadWorkspace, showToast, tr]
  );

  useEffect(() => {
    if (!authStatus?.authenticated || activeFilter !== 'github') return;
    void loadGitHubFeed();
  }, [authStatus?.authenticated, activeFilter, loadGitHubFeed]);

  useEffect(() => {
    if (!authStatus?.authenticated || !githubSyncStatus.running) {
      if (wasGithubSyncRunningRef.current && !githubSyncStatus.running) {
        wasGithubSyncRunningRef.current = false;
        void loadGitHubFeed();
        void loadWorkspace();
        if (selectedGitHubBookmark) {
          void loadGitHubRepoDetails(selectedGitHubBookmark, false);
        }
        if (githubSyncStatus.total > 0) {
          showToast(
            githubSyncStatus.newReleases > 0
              ? tr(
                  `Проверено репозиториев: ${githubSyncStatus.completed}. Новых релизов: ${githubSyncStatus.newReleases}`,
                  `Repositories checked: ${githubSyncStatus.completed}. New releases: ${githubSyncStatus.newReleases}`
                )
              : tr(
                  `Репозитории проверены (${githubSyncStatus.completed}), новых релизов нет`,
                  `Repositories checked (${githubSyncStatus.completed}), no new releases`
                )
          );
        }
      }
      return;
    }

    wasGithubSyncRunningRef.current = true;
    const timer = window.setInterval(() => {
      void api
        .getGitHubSyncStatus()
        .then((nextStatus) => {
          setGithubSyncStatus(nextStatus);
        })
        .catch(() => {});
    }, 700);
    return () => window.clearInterval(timer);
  }, [
    authStatus?.authenticated,
    githubSyncStatus.running,
    githubSyncStatus.completed,
    githubSyncStatus.total,
    githubSyncStatus.newReleases,
    loadGitHubFeed,
    loadWorkspace,
    selectedGitHubBookmark,
    loadGitHubRepoDetails,
    showToast,
    tr,
  ]);

  const refreshAll = useCallback(async () => {
    await Promise.all([loadWorkspace(), loadBookmarks()]);
    if (activeFilter === 'github') {
      void loadGitHubFeed();
    }
  }, [loadWorkspace, loadBookmarks, activeFilter, loadGitHubFeed]);

  const handleSelectScope = useCallback((nextScope: NavScope, collectionId: string | null = null) => {
    setScope(nextScope);
    setActiveCollectionId(collectionId);
    setActiveFilter('');
    setActiveTag(null);
    setSmartSearchMeta(null);
    setSmartSearchError('');
    setGithubPanelOpen(false);
    setSelectedGitHubBookmark(null);
    setGithubRepoDetails(null);
  }, []);

  const handleSelectFilter = useCallback((filter: SmartFilter) => {
    setActiveFilter(filter);
    setActiveTag(null);
    setScope('all');
    setActiveCollectionId(null);
    setSmartSearchMeta(null);
    setSmartSearchError('');
    if (filter === 'github') {
      setActiveBookmark(null);
      setYoutubeModalBookmark(null);
      setSelectedGitHubBookmark(null);
      setGithubRepoDetails(null);
      const isDesktop = typeof window === 'undefined' || window.innerWidth >= 1024;
      setGithubPanelOpen(isDesktop);
    } else {
      setGithubPanelOpen(false);
      setSelectedGitHubBookmark(null);
      setGithubRepoDetails(null);
    }
  }, []);

  const handleSelectTag = useCallback((tag: string) => {
    setActiveTag((curr) => (curr === tag ? null : tag));
    setActiveFilter('');
    setScope('all');
    setActiveCollectionId(null);
    setSmartSearchMeta(null);
    setSmartSearchError('');
    setGithubPanelOpen(false);
    setSelectedGitHubBookmark(null);
    setGithubRepoDetails(null);
  }, []);

  const handleToggleFavorite = useCallback(
    async (bm: Bookmark) => {
      const updated = await api.updateBookmark(bm.id, { is_favorite: !bm.is_favorite });
      setBookmarks((prev) => prev.map((item) => (item.id === bm.id ? updated : item)));
      setActiveBookmark((curr) => (curr?.id === bm.id ? updated : curr));
      setSelectedGitHubBookmark((curr) => (curr?.id === bm.id ? updated : curr));
      setYoutubeModalBookmark((curr) => (curr?.id === bm.id ? updated : curr));
      loadWorkspace();
    },
    [loadWorkspace]
  );

  const handleUpdateTodoItems = useCallback(
    async (bm: Bookmark, items: TodoItem[]) => {
      const optimistic: Bookmark = { ...bm, todo_items: items };
      setBookmarks((prev) => prev.map((item) => (item.id === bm.id ? optimistic : item)));
      setActiveBookmark((curr) => (curr?.id === bm.id ? optimistic : curr));
      try {
        const updated = await api.updateBookmark(bm.id, { todo_items: items });
        setBookmarks((prev) => prev.map((item) => (item.id === bm.id ? updated : item)));
        setActiveBookmark((curr) => (curr?.id === bm.id ? updated : curr));
      } catch {
        setBookmarks((prev) => prev.map((item) => (item.id === bm.id ? bm : item)));
        setActiveBookmark((curr) => (curr?.id === bm.id ? bm : curr));
        showToast(tr('Не удалось обновить статус задачи', 'Failed to update task status'));
      }
    },
    [showToast, tr]
  );

  const handleSaveOfflinePdf = useCallback(
    async (bm: Bookmark) => {
      setSavingPdfId(bm.id);
      try {
        const updated = await api.createPdfSnapshot(bm.id);
        setBookmarks((prev) => prev.map((item) => (item.id === bm.id ? updated : item)));
        setActiveBookmark((curr) => (curr?.id === bm.id ? updated : curr));
        setSelectedGitHubBookmark((curr) => (curr?.id === bm.id ? updated : curr));
        setPdfViewerBookmark((curr) => (curr?.id === bm.id ? updated : curr));
        showToast(tr('Офлайн-копия сохранена', 'Offline copy saved'));
        loadWorkspace();
      } catch (err) {
        showToast(err instanceof Error ? err.message : tr('Не удалось создать офлайн-копию', 'Failed to create offline copy'));
      } finally {
        setSavingPdfId(null);
      }
    },
    [loadWorkspace, showToast, tr]
  );

  const handleDeleteOfflinePdf = useCallback(
    async (bm: Bookmark) => {
      setSavingPdfId(bm.id);
      try {
        const updated = await api.deletePdfSnapshot(bm.id);
        setBookmarks((prev) => prev.map((item) => (item.id === bm.id ? updated : item)));
        setActiveBookmark((curr) => (curr?.id === bm.id ? updated : curr));
        setSelectedGitHubBookmark((curr) => (curr?.id === bm.id ? updated : curr));
        setPdfViewerBookmark((curr) => (curr?.id === bm.id ? null : curr));
        showToast(tr('Офлайн-копия удалена', 'Offline copy deleted'));
        loadWorkspace();
      } catch (err) {
        showToast(err instanceof Error ? err.message : tr('Не удалось удалить офлайн-копию', 'Failed to delete offline copy'));
      } finally {
        setSavingPdfId(null);
      }
    },
    [loadWorkspace, showToast, tr]
  );

  const handleTrashBookmark = useCallback(
    async (bm: Bookmark) => {
      await api.deleteBookmark(bm.id, false);
      setActiveBookmark((curr) => (curr?.id === bm.id ? null : curr));
      setSelectedGitHubBookmark((curr) => (curr?.id === bm.id ? null : curr));
      setYoutubeModalBookmark((curr) => (curr?.id === bm.id ? null : curr));
      showToast(tr('Перемещено в корзину', 'Moved to Trash'));
      refreshAll();
    },
    [refreshAll, showToast, tr]
  );

  const handleRestoreBookmark = useCallback(
    async (bm: Bookmark) => {
      await api.updateBookmark(bm.id, { is_trashed: false });
      setActiveBookmark((curr) => (curr?.id === bm.id ? null : curr));
      setSelectedGitHubBookmark((curr) => (curr?.id === bm.id ? null : curr));
      setYoutubeModalBookmark((curr) => (curr?.id === bm.id ? null : curr));
      showToast(tr('Закладка восстановлена', 'Bookmark restored'));
      refreshAll();
    },
    [refreshAll, showToast, tr]
  );

  const handleDeletePermanent = useCallback(
    (bm: Bookmark) => {
      const runDelete = async () => {
        await api.deleteBookmark(bm.id, true);
        setActiveBookmark((curr) => (curr?.id === bm.id ? null : curr));
        setSelectedGitHubBookmark((curr) => (curr?.id === bm.id ? null : curr));
        setYoutubeModalBookmark((curr) => (curr?.id === bm.id ? null : curr));
        showToast(tr('Закладка удалена', 'Bookmark deleted'));
        await refreshAll();
      };
      if (!preferences.confirmPermanentDelete) {
        void runDelete();
        return;
      }
      setConfirmState({
        title: tr('Удалить навсегда?', 'Delete permanently?'),
        message: tr(
          `Закладка «${bm.title}» и её офлайн-копия будут удалены без возможности восстановления.`,
          `Bookmark "${bm.title}" and its offline copy will be permanently deleted.`
        ),
        confirmLabel: tr('Удалить', 'Delete'),
        onConfirm: runDelete,
      });
    },
    [preferences.confirmPermanentDelete, refreshAll, showToast, tr]
  );

  const handleEmptyTrash = useCallback(() => {
    setConfirmState({
      title: tr('Очистить корзину?', 'Empty Trash?'),
      message: tr('Все закладки в корзине будут удалены безвозвратно.', 'All bookmarks in Trash will be permanently deleted.'),
      confirmLabel: tr('Очистить', 'Empty'),
      onConfirm: async () => {
        const res = await api.emptyTrash();
        setActiveBookmark(null);
        showToast(tr(`Корзина очищена (${res.removed})`, `Trash emptied (${res.removed})`));
        await refreshAll();
      },
    });
  }, [refreshAll, showToast, tr]);

  const handleDeleteCollection = useCallback(
    (col: Collection) => {
      setConfirmState({
        title: tr(`Удалить коллекцию «${col.title}»?`, `Delete collection "${col.title}"?`),
        message: tr(
          'Закладки внутри коллекции не пропадут — они будут перенесены в раздел «Несортированные».',
          'Bookmarks inside the collection will not be lost — they will be moved to "Unsorted".'
        ),
        confirmLabel: tr('Удалить коллекцию', 'Delete collection'),
        onConfirm: async () => {
          await api.deleteCollection(col.id);
          if (activeCollectionId === col.id) {
            handleSelectScope('all');
          }
          showToast(tr('Коллекция удалена', 'Collection deleted'));
          await refreshAll();
        },
      });
    },
    [activeCollectionId, handleSelectScope, refreshAll, showToast, tr]
  );

  const handleDeleteTag = useCallback(
    (tag: string) => {
      setConfirmState({
        title: tr(`Удалить тег #${tag}?`, `Delete tag #${tag}?`),
        message: tr('Тег будет снят со всех закладок, сами закладки сохранятся.', 'The tag will be removed from all bookmarks; the bookmarks themselves will remain.'),
        confirmLabel: tr('Удалить тег', 'Delete tag'),
        onConfirm: async () => {
          await api.deleteTag(tag);
          setActiveTag((curr) => (curr === tag ? null : curr));
          showToast(tr(`Тег #${tag} удалён`, `Tag #${tag} deleted`));
          await refreshAll();
        },
      });
    },
    [refreshAll, showToast, tr]
  );

  const handleSelectBookmark = useCallback(
    (bm: Bookmark) => {
      if (activeFilter === 'github') {
        setActiveBookmark(null);
        setYoutubeModalBookmark(null);
        setSelectedGitHubBookmark(bm);
        setGithubPanelOpen(true);
        setGithubRepoDetails(null);
        void loadGitHubRepoDetails(bm, false);
        return;
      }
      if (isYouTubeUrl(bm.url)) {
        setActiveBookmark(null);
        setYoutubeModalBookmark(bm);
        return;
      }
      setActiveBookmark(bm);
      setInspectorMode(bm.type === 'note' || bm.type === 'todo' ? 'preview' : 'edit');
    },
    [activeFilter, loadGitHubRepoDetails]
  );

  const handleSelectGitHubBookmarkById = useCallback(
    async (bookmarkId: string) => {
      const existing = bookmarks.find((b) => b.id === bookmarkId);
      if (existing) {
        handleSelectBookmark(existing);
        return;
      }
      try {
        const fetched = await api.getBookmark(bookmarkId);
        handleSelectBookmark(fetched);
      } catch {
        // ignore if bookmark no longer exists
      }
    },
    [bookmarks, handleSelectBookmark]
  );

  const handleSyncAllGitHub = useCallback(async () => {
    try {
      const res = await api.syncGitHubReleases();
      setGithubSyncStatus(res.syncStatus);
      if (!res.syncStatus.running) {
        await loadGitHubFeed();
        await loadWorkspace();
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : tr('Не удалось запустить проверку релизов', 'Failed to start release check'));
    }
  }, [loadGitHubFeed, loadWorkspace, showToast, tr]);

  const handleCancelGitHubSync = useCallback(async () => {
    try {
      const status = await api.cancelGitHubSync();
      setGithubSyncStatus(status);
    } catch {
      // ignore
    }
  }, []);

  const handleSyncSingleGitHubRepo = useCallback(
    async (bm: Bookmark) => {
      setGithubSingleSyncing(true);
      try {
        const res = await api.syncGitHubReleases({ bookmarkId: bm.id });
        if (res.repo !== undefined && res.releases) {
          setGithubRepoDetails({
            bookmarkId: bm.id,
            repo: res.repo,
            releases: res.releases,
          });
        }
        setGithubSyncStatus(res.syncStatus);
        void loadGitHubFeed();
        void loadWorkspace();
        if (res.error) {
          showToast(res.error);
        } else if ((res.newReleases || 0) > 0) {
          showToast(tr(`Найдено новых релизов: ${res.newReleases}`, `New releases found: ${res.newReleases}`));
        } else {
          showToast(tr('Релизы и данные проекта обновлены', 'Releases and repository details updated'));
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : tr('Не удалось обновить репозиторий', 'Failed to refresh repository'));
      } finally {
        setGithubSingleSyncing(false);
      }
    },
    [loadGitHubFeed, loadWorkspace, showToast, tr]
  );

  const handleMarkGitHubReleaseRead = useCallback(
    async (releaseId: string, isRead: boolean) => {
      setGithubFeed((prev) =>
        prev
          ? {
              ...prev,
              releases: prev.releases.map((r) => (r.id === releaseId ? { ...r, is_read: isRead } : r)),
            }
          : prev
      );
      setGithubRepoDetails((prev) =>
        prev
          ? {
              ...prev,
              releases: prev.releases.map((r) => (r.id === releaseId ? { ...r, is_read: isRead } : r)),
            }
          : prev
      );
      try {
        await api.markGitHubReleaseRead(releaseId, isRead);
        void loadGitHubFeed({ preserveLoadedCount: true });
        void loadWorkspace();
      } catch {
        void loadGitHubFeed({ preserveLoadedCount: true });
      }
    },
    [loadGitHubFeed, loadWorkspace]
  );

  const handleMarkAllGitHubRead = useCallback(
    async (repoKey?: string) => {
      try {
        await api.markAllGitHubReleasesRead(repoKey ? { repoKey } : undefined);
        await Promise.all([loadGitHubFeed({ preserveLoadedCount: true }), loadWorkspace()]);
        if (selectedGitHubBookmark) {
          setGithubRepoDetails((prev) =>
            prev
              ? {
                  ...prev,
                  repo: prev.repo ? { ...prev.repo, unread_count: 0 } : prev.repo,
                  releases: prev.releases.map((r) => ({ ...r, is_read: true })),
                }
              : prev
          );
        }
        showToast(tr('Отмечено прочитанным', 'Marked as read'));
      } catch {
        showToast(tr('Не удалось обновить статус прочтения', 'Failed to update read status'));
      }
    },
    [loadGitHubFeed, loadWorkspace, selectedGitHubBookmark, showToast, tr]
  );

  const handleEditBookmark = useCallback((bm: Bookmark) => {
    setYoutubeModalBookmark(null);
    setActiveBookmark(bm);
    setInspectorMode('edit');
  }, []);

  const handleToggleSelectId = useCallback((id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }, []);

  const handleSetIdsSelected = useCallback((ids: string[], selected: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (selected) next.add(id);
        else next.delete(id);
      }
      return Array.from(next);
    });
  }, []);

  const handleSelectAll = useCallback(() => {
    setSelectedIds(bookmarks.map((b) => b.id));
  }, [bookmarks]);

  const handleToggleSelectAll = useCallback(() => {
    setSelectedIds((prev) =>
      bookmarks.length > 0 && prev.length === bookmarks.length
        ? []
        : bookmarks.map((b) => b.id)
    );
  }, [bookmarks]);

  const handleClearSelection = useCallback(() => {
    setSelectedIds([]);
  }, []);

  const handleOpenPdf = useCallback((bm: Bookmark) => {
    setPdfViewerBookmark(bm);
  }, []);

  const handleOpenAddModal = useCallback((mode: AddModalMode = 'single') => {
    setAddModalDraft(null);
    setAddModalMode(mode);
    setAddModalOpen(true);
  }, []);

  const handleCollapseDesktopSidebar = useCallback(() => {
    handleToggleDesktopSidebar(false);
  }, [handleToggleDesktopSidebar]);

  const handleOpenDesktopSidebar = useCallback(() => {
    handleToggleDesktopSidebar(true);
  }, [handleToggleDesktopSidebar]);

  const handleOpenMobileSidebar = useCallback(() => {
    setMobileSidebarOpen(true);
  }, []);

  const handleOpenAddModalForContext = useCallback(() => {
    handleOpenAddModal(
      activeFilter === 'note' ? 'note' : activeFilter === 'todo' ? 'todo' : 'single'
    );
  }, [activeFilter, handleOpenAddModal]);

  const handleCloseMobileSidebar = useCallback(() => {
    setMobileSidebarOpen(false);
  }, []);

  const handleToggleTheme = useCallback(() => {
    setPreferences((prev) => {
      const currentlyDark =
        prev.theme === 'dark' || (prev.theme === 'system' && systemPrefersDark);
      return {
        ...prev,
        theme: currentlyDark ? 'light' : 'dark',
      };
    });
  }, [systemPrefersDark]);

  const handleOpenSettings = useCallback(() => {
    setSettingsModalOpen(true);
  }, []);

  const handleCreateCollection = useCallback((parentId: string | null) => {
    setCollectionModalState({ open: true, editing: null, parentId });
  }, []);

  const handleEditCollection = useCallback((col: Collection) => {
    setCollectionModalState({ open: true, editing: col, parentId: col.parent_id });
  }, []);

  const handleDropBookmark = useCallback(async (
    bookmarkId: string,
    target: { collectionId?: string | null; favorite?: boolean; trash?: boolean }
  ) => {
    if (target.trash) {
      await api.deleteBookmark(bookmarkId, false);
      showToast(tr('Перемещено в корзину', 'Moved to Trash'));
    } else if (target.favorite) {
      await api.updateBookmark(bookmarkId, { is_favorite: true });
      showToast(tr('Добавлено в избранное', 'Added to Favorites'));
    } else if (target.collectionId !== undefined) {
      await api.updateBookmark(bookmarkId, { collection_id: target.collectionId, is_trashed: false });
      const colName = target.collectionId
        ? collections.find((c) => c.id === target.collectionId)?.title || tr('коллекцию', 'collection')
        : tr('Несортированные', 'Unsorted');
      showToast(tr(`Перемещено в «${colName}»`, `Moved to "${colName}"`));
    }
    refreshAll();
  }, [collections, refreshAll, showToast, tr]);

  const handleBulkAction = useCallback(async (
    action: 'move' | 'add_tag' | 'favorite' | 'trash' | 'restore' | 'delete',
    extra?: { collection_id?: string | null; tag?: string }
  ) => {
    if (!selectedIds.length) return;
    if (action === 'delete') {
      const runBulkDelete = async () => {
        await api.bulkBookmarks({ ids: selectedIds, action: 'delete' });
        setSelectedIds([]);
        showToast(tr('Выбранные закладки удалены', 'Selected bookmarks deleted'));
        await refreshAll();
      };
      if (!preferences.confirmPermanentDelete) {
        await runBulkDelete();
        return;
      }
      setConfirmState({
        title: tr(`Удалить выбранные (${selectedIds.length})?`, `Delete selected (${selectedIds.length})?`),
        message: tr('Выбранные закладки будут удалены безвозвратно.', 'Selected bookmarks will be permanently deleted.'),
        confirmLabel: tr('Удалить навсегда', 'Delete permanently'),
        onConfirm: runBulkDelete,
      });
      return;
    }

    await api.bulkBookmarks({
      ids: selectedIds,
      action,
      collection_id: extra?.collection_id,
      tag: extra?.tag,
    });
    setSelectedIds([]);
    showToast(tr('Изменения применены', 'Changes applied'));
    refreshAll();
  }, [preferences.confirmPermanentDelete, selectedIds, refreshAll, showToast, tr]);

  const handleCancelBulkRefresh = useCallback(() => {
    bulkRefreshCancelRef.current = true;
  }, []);

  const handleBulkRefresh = useCallback(async () => {
    const idsToRefresh = selectedIds.filter((id) => {
      const bm = bookmarks.find((item) => item.id === id);
      return bm ? Boolean(bm.url) : true;
    });
    if (!idsToRefresh.length || bulkRefreshProgress) {
      if (selectedIds.length > 0 && idsToRefresh.length === 0) {
        showToast(tr('Для заметок и списков задач обновление превью не требуется', 'Notes and to-do lists do not need preview updates'));
      }
      return;
    }

    bulkRefreshCancelRef.current = false;
    let cursor = 0;
    let completed = 0;
    let succeeded = 0;
    let failed = 0;
    const failedIds: string[] = [];

    setBulkRefreshProgress({
      completed: 0,
      total: idsToRefresh.length,
      succeeded: 0,
      failed: 0,
    });

    const workerCount = Math.min(3, idsToRefresh.length);
    const workers = Array.from({ length: workerCount }, async () => {
      while (!bulkRefreshCancelRef.current) {
        const idx = cursor++;
        if (idx >= idsToRefresh.length) break;
        const id = idsToRefresh[idx];

        setRefreshingIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
        try {
          const updated = await api.refreshBookmark(id);
          succeeded += 1;
          setBookmarks((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
          setActiveBookmark((curr) => (curr && curr.id === updated.id ? updated : curr));
        } catch {
          failed += 1;
          failedIds.push(id);
        } finally {
          completed += 1;
          setRefreshingIds((prev) => prev.filter((item) => item !== id));
          setBulkRefreshProgress({
            completed,
            total: idsToRefresh.length,
            succeeded,
            failed,
          });
        }
      }
    });

    await Promise.all(workers);

    setBulkRefreshProgress(null);
    setRefreshingIds([]);
    loadWorkspace();

    if (bulkRefreshCancelRef.current) {
      showToast(tr(`Обновление остановлено (обновлено: ${succeeded} из ${idsToRefresh.length})`, `Refresh stopped (updated: ${succeeded} of ${idsToRefresh.length})`));
    } else if (failed === 0) {
      setSelectedIds([]);
      showToast(tr(`Обновлено превью и описаний: ${succeeded}`, `Previews and descriptions updated: ${succeeded}`));
    } else if (succeeded > 0) {
      setSelectedIds(failedIds);
      showToast(tr(`Обновлено: ${succeeded} из ${idsToRefresh.length} (не удалось: ${failed})`, `Updated: ${succeeded} of ${idsToRefresh.length} (failed: ${failed})`));
    } else {
      showToast(tr('Не удалось обновить превью для выбранных закладок', 'Failed to refresh previews for selected bookmarks'));
    }
  }, [selectedIds, bookmarks, bulkRefreshProgress, loadWorkspace, showToast, tr]);

  const handleBulkCheckLinks = useCallback(async () => {
    const idsToCheck = selectedIds.filter((id) => {
      const bm = bookmarks.find((item) => item.id === id);
      return bm ? Boolean(bm.url) : true;
    });
    if (!idsToCheck.length || bulkRefreshProgress) {
      if (selectedIds.length > 0 && idsToCheck.length === 0) {
        showToast(tr('Для заметок и списков задач проверка ссылок не требуется', 'Notes and to-do lists do not require link checks'));
      }
      return;
    }

    bulkRefreshCancelRef.current = false;
    let cursor = 0;
    let completed = 0;
    let okCount = 0;
    let localBlockedCount = 0;
    let brokenCount = 0;
    let failedCount = 0;

    setBulkRefreshProgress({
      mode: 'check',
      completed: 0,
      total: idsToCheck.length,
      succeeded: 0,
      failed: 0,
    });

    const workerCount = Math.min(2, idsToCheck.length);
    const workers = Array.from({ length: workerCount }, async () => {
      while (!bulkRefreshCancelRef.current) {
        const idx = cursor++;
        if (idx >= idsToCheck.length) break;
        const id = idsToCheck[idx];

        setRefreshingIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
        try {
          const { bookmark: updated, check } = await api.checkBookmarkLink(id);
          if (check.overall === 'ok' || check.overall === 'local_only') {
            okCount += 1;
          } else if (check.overall === 'local_blocked') {
            localBlockedCount += 1;
          } else if (check.overall === 'broken') {
            brokenCount += 1;
          }
          setBookmarks((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
          setActiveBookmark((curr) => (curr && curr.id === updated.id ? updated : curr));
        } catch {
          failedCount += 1;
        } finally {
          completed += 1;
          setRefreshingIds((prev) => prev.filter((item) => item !== id));
          setBulkRefreshProgress({
            mode: 'check',
            completed,
            total: idsToCheck.length,
            succeeded: okCount + localBlockedCount,
            failed: brokenCount + failedCount,
          });
        }
      }
    });

    await Promise.all(workers);

    setBulkRefreshProgress(null);
    setRefreshingIds([]);
    loadWorkspace();

    if (bulkRefreshCancelRef.current) {
      showToast(tr(`Проверка остановлена (${completed} из ${idsToCheck.length})`, `Check stopped (${completed} of ${idsToCheck.length})`));
    } else {
      setSelectedIds([]);
      const parts = [tr(`Проверено: ${completed}`, `Checked: ${completed}`)];
      if (okCount > 0) parts.push(tr(`доступно: ${okCount}`, `ok: ${okCount}`));
      if (localBlockedCount > 0) parts.push(tr(`извне: ${localBlockedCount}`, `external: ${localBlockedCount}`));
      if (brokenCount > 0) parts.push(tr(`сломано: ${brokenCount}`, `broken: ${brokenCount}`));
      showToast(parts.join(' · '));
    }
  }, [selectedIds, bookmarks, bulkRefreshProgress, loadWorkspace, showToast, tr]);

  // Compute current workspace header title
  const getHeaderTitle = () => {
    if (activeTag) return `#${activeTag}`;
    if (activeFilter) return getFilterTitle(activeFilter, lang);
    if (scope === 'unsorted') return tr('Несортированные', 'Unsorted');
    if (scope === 'favorites') return tr('Избранное', 'Favorites');
    if (scope === 'trash') return tr('Корзина', 'Trash');
    if (scope === 'collection' && activeCollectionId) {
      return collections.find((c) => c.id === activeCollectionId)?.title || tr('Коллекция', 'Collection');
    }
    return tr('Все закладки', 'All bookmarks');
  };

  const sortedTags = useMemo(() => {
    const copy = [...tags];
    if (preferences.tagSort === 'name') {
      copy.sort((a, b) => a.tag.localeCompare(b.tag, lang));
    } else {
      copy.sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, lang));
    }
    return copy;
  }, [tags, preferences.tagSort, lang]);

  const githubRepoByKey = useMemo(() => {
    if (!githubFeed?.repos?.length) return undefined;
    const map: Record<string, GitHubRepoInfo> = {};
    for (const r of githubFeed.repos) {
      map[r.repo_key] = r;
    }
    return map;
  }, [githubFeed]);

  if (!authStatus) {
    return (
      <div className="h-screen flex items-center justify-center bg-white dark:bg-[#202124] text-[13px] text-[#8B929E]">
        {tr('Загрузка Dropkeep...', 'Loading Dropkeep...')}
      </div>
    );
  }

  if (authStatus.authEnabled && !authStatus.authenticated) {
    return (
      <AuthGate
        onAuthenticated={() => {
          setAuthStatus((prev) => (prev ? { ...prev, authenticated: true } : prev));
        }}
      />
    );
  }

  return (
    <div className="dk-app-shell h-screen w-screen overflow-hidden flex bg-white dark:bg-[#202124] text-[#181A1F] dark:text-[#F1F3F5]">
      {/* Left Navigation Sidebar */}
      <Sidebar
        collections={collections}
        tags={sortedTags}
        stats={stats}
        scope={scope}
        activeCollectionId={activeCollectionId}
        activeFilter={activeFilter}
        activeTag={activeTag}
        pinnedFilters={preferences.pinnedFilters}
        darkMode={darkMode}
        darkSidebar={preferences.theme === 'dark-sidebar'}
        mobileOpen={mobileSidebarOpen}
        desktopOpen={desktopSidebarOpen}
        sidebarWidth={sidebarWidth}
        minSidebarWidth={210}
        maxSidebarWidth={420}
        onCloseMobile={handleCloseMobileSidebar}
        onCollapseDesktop={handleCollapseDesktopSidebar}
        onResizeSidebar={setSidebarWidth}
        onResetSidebarWidth={resetSidebarWidth}
        onToggleTheme={handleToggleTheme}
        onOpenSettings={handleOpenSettings}
        onSelectScope={handleSelectScope}
        onSelectFilter={handleSelectFilter}
        onTogglePinFilter={handleTogglePinFilter}
        onSelectTag={handleSelectTag}
        onCreateCollection={handleCreateCollection}
        onEditCollection={handleEditCollection}
        onDeleteCollection={handleDeleteCollection}
        onDeleteTag={handleDeleteTag}
        onDropBookmark={handleDropBookmark}
      />

      {/* Main Content Area */}
      <main className="flex-1 min-w-0 h-full flex flex-col overflow-hidden">
        <TopBar
          title={getHeaderTitle()}
          count={bookmarks.length}
          selectedCount={selectedIds.length}
          search={search}
          aiConfigured={aiConfigured}
          smartSearchMode={smartSearchMode}
          smartSearchLoading={smartSearchLoading}
          viewMode={viewMode}
          displayFields={displayFields}
          sortMode={sortMode}
          columnCount={columnCount}
          isCustomViewForContext={isCustomViewForContext}
          onSearchChange={handleSearchChange}
          onToggleSmartSearch={handleToggleSmartSearch}
          onRunSmartSearch={() => runSmartSearch()}
          onViewModeChange={handleViewModeChange}
          onToggleDisplayField={handleToggleDisplayField}
          onSortModeChange={setSortMode}
          onColumnCountChange={handleColumnCountChange}
          onResetContextView={handleResetContextView}
          onToggleSelectAll={handleToggleSelectAll}
          onOpenAddModal={handleOpenAddModal}
          onOpenMobileSidebar={handleOpenMobileSidebar}
          desktopSidebarOpen={desktopSidebarOpen}
          onOpenDesktopSidebar={handleOpenDesktopSidebar}
        />

        {/* Mobile Toolbar: Search (+ optional AI Smart Search) + Unified Raindrop View Menu + Sort */}
        <div className="relative z-20 sm:hidden px-3.5 py-2 border-b border-[#E6E8EC] dark:border-[#2B2D32] space-y-2 bg-white dark:bg-[#202124] shrink-0">
          <div className="relative">
            {smartSearchMode && aiConfigured ? (
              smartSearchLoading ? (
                <Loader2 className="w-4 h-4 text-[#0B72E7] dark:text-[#58A6FF] animate-spin absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              ) : (
                <Sparkles className="w-4 h-4 text-[#0B72E7] dark:text-[#58A6FF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              )
            ) : (
              <Search className="w-4 h-4 text-[#8B929E] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            )}
            <input
              type="text"
              value={search}
              onChange={(e) => handleSearchChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && smartSearchMode && aiConfigured && search.trim().length >= 2) {
                  e.preventDefault();
                  runSmartSearch();
                }
              }}
              placeholder={
                smartSearchMode && aiConfigured
                  ? tr('Умный поиск по смыслу...', 'Semantic AI smart search...')
                  : tr('Поиск закладок, #тегов...', 'Search bookmarks, #tags...')
              }
              className={`w-full h-9 pl-9 ${
                aiConfigured ? 'pr-24' : 'pr-8'
              } rounded-lg text-[13px] bg-[#F4F5F7] dark:bg-[#2A2C31] border ${
                smartSearchMode && aiConfigured
                  ? 'border-[#0B72E7]/60 bg-white dark:bg-[#202124]'
                  : 'border-transparent'
              } focus:outline-none focus:ring-1 focus:ring-[#0B72E7]`}
            />
            <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
              {search && (
                <button
                  type="button"
                  onClick={() => handleSearchChange('')}
                  aria-label={tr('Очистить поиск', 'Clear search')}
                  className="p-1 text-[#8B929E]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
              {aiConfigured && (
                <button
                  type="button"
                  disabled={smartSearchLoading}
                  onClick={() => {
                    if (smartSearchMode && search.trim().length >= 2) {
                      runSmartSearch();
                    } else {
                      handleToggleSmartSearch();
                    }
                  }}
                  className={`h-6 px-2 rounded-md text-[11.5px] font-medium inline-flex items-center gap-1 ${
                    smartSearchMode
                      ? 'bg-[#0B72E7] text-white'
                      : 'text-[#5F6672] dark:text-[#A1A7B3]'
                  }`}
                >
                  <Sparkles className="w-3 h-3" />
                  <span>{smartSearchMode && search.trim().length >= 2 ? tr('Найти', 'Search') : tr('ИИ', 'AI')}</span>
                </button>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            {/* Mobile Unified Raindrop View / Fields / Columns Menu */}
            <ViewSettingsMenu
              compact
              align="left"
              viewMode={viewMode}
              displayFields={displayFields}
              columnCount={columnCount}
              contextLabel={getHeaderTitle()}
              isCustomForContext={isCustomViewForContext}
              onViewModeChange={handleViewModeChange}
              onToggleField={handleToggleDisplayField}
              onColumnCountChange={handleColumnCountChange}
              onResetContextView={handleResetContextView}
            />

            {/* Mobile Sort selector */}
            <select
              aria-label={tr('Сортировка', 'Sort')}
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as SortMode)}
              className="h-8 px-2.5 rounded-lg text-[12px] font-medium bg-[#F4F5F7] dark:bg-[#2A2C31] text-[#2C313A] dark:text-[#D3D7DF] focus:outline-none focus:ring-1 focus:ring-[#0B72E7] max-w-[170px] truncate"
            >
              {(Object.keys(SORT_LABELS) as SortMode[]).map((key) => (
                <option key={key} value={key}>
                  {getSortLabel(key, lang)}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Smart Search Active Status / Error Strip */}
        {aiConfigured && (smartSearchMeta || smartSearchError) && (
          <div className="px-4 lg:px-6 py-2 border-b border-[#ECEEF2] dark:border-[#2B2D32] flex flex-wrap items-center justify-between gap-2 text-[12.5px] bg-[#F5F9FF] dark:bg-[#192334] shrink-0">
            {smartSearchError ? (
              <span className="text-red-600 dark:text-red-300">{smartSearchError}</span>
            ) : smartSearchMeta ? (
              <div className="flex items-center gap-2 text-[#2C313A] dark:text-[#D3D7DF] min-w-0">
                <Sparkles className="w-3.5 h-3.5 text-[#0B72E7] dark:text-[#58A6FF] shrink-0" />
                <span className="truncate">
                  {lang === 'en' ? (
                    <>
                      AI smart search for <strong className="font-medium">"{smartSearchMeta.query}"</strong>: found {bookmarks.length} of {smartSearchMeta.scannedCount}
                    </>
                  ) : (
                    <>
                      Умный поиск ИИ по запросу <strong className="font-medium">«{smartSearchMeta.query}»</strong>: найдено {bookmarks.length} из {smartSearchMeta.scannedCount}
                    </>
                  )}
                </span>
              </div>
            ) : null}
            <button
              type="button"
              onClick={handleExitSmartSearch}
              className="text-[12px] font-medium text-[#0B72E7] dark:text-[#58A6FF] hover:underline whitespace-nowrap shrink-0"
            >
              {tr('Обычный поиск', 'Standard search')}
            </button>
          </div>
        )}

        {/* Active Secondary Filter Bar (when tag or smart filter is active alongside a collection) */}
        {(activeFilter || activeTag) && (
          <div className="px-4 lg:px-6 py-2 border-b border-[#ECEEF2] dark:border-[#2B2D32] flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 text-[12.5px] text-[#5F6672] dark:text-[#A1A7B3] bg-[#FAFBFD] dark:bg-[#1D1E22] shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <span>{tr('Активные фильтры:', 'Active filters:')}</span>
              {activeFilter && (
                <button
                  type="button"
                  onClick={() => handleSelectFilter('')}
                  className="inline-flex items-center gap-1 text-[#0B72E7] dark:text-[#58A6FF] hover:underline font-medium"
                >
                  <span>{getFilterTitle(activeFilter, lang)}</span>
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
              {activeTag && (
                <button
                  type="button"
                  onClick={() => setActiveTag(null)}
                  className="inline-flex items-center gap-1 text-[#0B72E7] dark:text-[#58A6FF] hover:underline font-medium"
                >
                  <span>#{activeTag}</span>
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {activeFilter === 'github' && (!githubPanelOpen || Boolean(activeBookmark)) && (
              <button
                type="button"
                onClick={() => {
                  setActiveBookmark(null);
                  setGithubPanelOpen(true);
                }}
                className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#0B72E7] dark:text-[#58A6FF] hover:underline shrink-0 cursor-pointer"
              >
                <Github className="w-3.5 h-3.5" />
                <span>
                  {tr('Лента релизов', 'Release feed')}{(stats.githubUnread || 0) > 0 ? ` (${stats.githubUnread})` : ''}
                </span>
              </button>
            )}
          </div>
        )}

        {/* Bookmarks Workspace */}
        <BookmarkViews
          bookmarks={bookmarks}
          collections={collections}
          viewMode={viewMode}
          displayFields={displayFields}
          columnCount={columnCount}
          fallbackCoverStyle={preferences.fallbackCoverStyle}
          clickAction={preferences.clickAction}
          cardButtons={preferences.cardButtons}
          showTypeBadge={preferences.showTypeBadge}
          scope={scope}
          activeFilter={activeFilter}
          scraperProxyConfigured={Boolean(stats.scraperProxy?.configured)}
          loading={loading || smartSearchLoading}
          activeBookmarkId={
            activeBookmark?.id || (activeFilter === 'github' ? selectedGitHubBookmark?.id || null : null)
          }
          selectedIds={selectedIds}
          savingPdfId={savingPdfId}
          refreshingIds={refreshingIds}
          bulkRefreshProgress={bulkRefreshProgress}
          preferSelectOnClick={activeFilter === 'github'}
          githubRepoByKey={activeFilter === 'github' ? githubRepoByKey : undefined}
          onSelectBookmark={handleSelectBookmark}
          onEditBookmark={handleEditBookmark}
          onToggleSelectId={handleToggleSelectId}
          onSetIdsSelected={handleSetIdsSelected}
          onSelectAll={handleSelectAll}
          onClearSelection={handleClearSelection}
          onToggleFavorite={handleToggleFavorite}
          onUpdateTodoItems={handleUpdateTodoItems}
          onOpenPdf={handleOpenPdf}
          onSaveOfflinePdf={handleSaveOfflinePdf}
          onTrashBookmark={handleTrashBookmark}
          onRestoreBookmark={handleRestoreBookmark}
          onDeletePermanent={handleDeletePermanent}
          onEmptyTrash={handleEmptyTrash}
          onBulkAction={handleBulkAction}
          onBulkRefresh={handleBulkRefresh}
          onBulkCheck={handleBulkCheckLinks}
          onCancelBulkRefresh={handleCancelBulkRefresh}
          onClickTag={handleSelectTag}
          onOpenAddModal={handleOpenAddModalForContext}
        />
      </main>

      {/* Right Split-View Inspector & Reader Panel */}
      {activeBookmark ? (
        <InspectorPanel
          bookmark={activeBookmark}
          collections={collections}
          allTags={sortedTags}
          aiConfigured={aiConfigured}
          scraperProxyConfigured={Boolean(stats.scraperProxy?.configured)}
          savingPdf={savingPdfId === activeBookmark.id}
          fallbackCoverStyle={preferences.fallbackCoverStyle}
          mode={inspectorMode}
          onModeChange={setInspectorMode}
          onClose={() => setActiveBookmark(null)}
          onUpdated={(updated) => {
            setActiveBookmark(updated);
            setSelectedGitHubBookmark((curr) => (curr?.id === updated.id ? updated : curr));
            setYoutubeModalBookmark((curr) => (curr?.id === updated.id ? updated : curr));
            setBookmarks((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
            loadWorkspace();
          }}
          onUpdateTodoItems={handleUpdateTodoItems}
          onClickTag={handleSelectTag}
          onOpenPdf={(bm) => setPdfViewerBookmark(bm)}
          onOpenYouTube={(bm) => {
            setActiveBookmark(null);
            setYoutubeModalBookmark(bm);
          }}
          onSaveOfflinePdf={handleSaveOfflinePdf}
          onDeleteOfflinePdf={handleDeleteOfflinePdf}
          onTrash={handleTrashBookmark}
          onRestore={handleRestoreBookmark}
          onDeletePermanent={handleDeletePermanent}
          panelWidth={rightPanelWidth}
          minPanelWidth={360}
          maxPanelWidth={820}
          onResizePanel={setRightPanelWidth}
          onResetPanelWidth={resetRightPanelWidth}
        />
      ) : (
        activeFilter === 'github' &&
        githubPanelOpen && (
          <GitHubFeedPanel
            selectedBookmark={selectedGitHubBookmark}
            releases={githubFeed?.releases || []}
            repos={githubFeed?.repos || []}
            repoDetails={
              selectedGitHubBookmark && githubRepoDetails?.bookmarkId === selectedGitHubBookmark.id
                ? {
                    repo: githubRepoDetails.repo,
                    releases: githubRepoDetails.releases,
                  }
                : null
            }
            loadingFeed={githubFeedLoading}
            loadingMoreFeed={githubFeedLoadingMore}
            hasMore={Boolean(githubFeed?.hasMore)}
            loadingRepoDetails={githubRepoLoading}
            syncStatus={githubSyncStatus}
            singleSyncing={githubSingleSyncing}
            totalUnread={githubFeed?.totalUnread ?? stats.githubUnread ?? 0}
            stableUnread={githubFeed?.stableUnread}
            prereleaseUnread={githubFeed?.prereleaseUnread}
            trackedRepoCount={githubFeed?.trackedRepoCount ?? stats.github}
            unreadOnly={githubUnreadOnly}
            releaseKind={githubReleaseKind}
            panelWidth={rightPanelWidth}
            minPanelWidth={360}
            maxPanelWidth={820}
            onResizePanel={setRightPanelWidth}
            onResetPanelWidth={resetRightPanelWidth}
            onUnreadOnlyChange={setGithubUnreadOnly}
            onReleaseKindChange={handleReleaseKindChange}
            onLoadMore={handleLoadMoreGitHubFeed}
            onSyncAll={handleSyncAllGitHub}
            onCancelSync={handleCancelGitHubSync}
            onSyncSingleRepo={handleSyncSingleGitHubRepo}
            onMarkReleaseRead={handleMarkGitHubReleaseRead}
            onMarkAllRead={handleMarkAllGitHubRead}
            onSelectBookmarkById={handleSelectGitHubBookmarkById}
            onClearSelectedBookmark={() => {
              setSelectedGitHubBookmark(null);
              setGithubRepoDetails(null);
            }}
            onEditBookmark={handleEditBookmark}
            onClickTag={handleSelectTag}
            onClose={() => setGithubPanelOpen(false)}
          />
        )
      )}

      {/* YouTube Player & yt-dlp Download Popup Modal */}
      {youtubeModalBookmark && (
        <YouTubeModal
          bookmark={youtubeModalBookmark}
          collections={collections}
          aiConfigured={aiConfigured}
          onClose={() => setYoutubeModalBookmark(null)}
          onUpdated={(updated) => {
            setYoutubeModalBookmark(updated);
            setBookmarks((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
          }}
          onOpenInspector={(bm) => {
            setYoutubeModalBookmark(null);
            handleEditBookmark(bm);
          }}
          onClickTag={handleSelectTag}
          onDataChanged={loadWorkspace}
        />
      )}

      {/* Offline PDF Viewer Modal */}
      {pdfViewerBookmark && (
        <PdfViewerModal
          bookmark={pdfViewerBookmark}
          refreshing={savingPdfId === pdfViewerBookmark.id}
          onClose={() => setPdfViewerBookmark(null)}
          onRefreshSnapshot={() => handleSaveOfflinePdf(pdfViewerBookmark)}
        />
      )}

      {/* Modals */}
      {addModalOpen && (
        <AddBookmarkModal
          collections={collections}
          defaultCollectionId={scope === 'collection' ? activeCollectionId : null}
          aiConfigured={aiConfigured}
          initialMode={addModalMode}
          initialDraft={addModalDraft}
          onClose={() => {
            setAddModalOpen(false);
            setAddModalDraft(null);
          }}
          onCreated={(created) => {
            showToast(
              created.type === 'note'
                ? tr('Заметка создана', 'Note created')
                : created.type === 'todo'
                  ? tr('Список задач создан', 'To-do list created')
                  : created.snapshot_size > 0
                    ? tr('Закладка и офлайн-копия сохранены', 'Bookmark and offline copy saved')
                    : tr('Закладка добавлена', 'Bookmark added')
            );
            setInspectorMode(created.type === 'note' || created.type === 'todo' ? 'preview' : 'edit');
            setActiveBookmark(created);
            refreshAll();
          }}
          onBatchDone={() => {
            showToast(tr('Ссылки добавлены', 'Links added'));
            refreshAll();
          }}
        />
      )}

      {collectionModalState.open && (
        <CollectionModal
          collections={collections}
          editingCollection={collectionModalState.editing}
          defaultParentId={collectionModalState.parentId}
          onClose={() => setCollectionModalState({ open: false, editing: null, parentId: null })}
          onSaved={() => {
            showToast(
              collectionModalState.editing
                ? tr('Коллекция обновлена', 'Collection updated')
                : tr('Коллекция создана', 'Collection created')
            );
            refreshAll();
          }}
        />
      )}

      {settingsModalOpen && (
        <SettingsModal
          stats={stats}
          authStatus={authStatus}
          preferences={preferences}
          onUpdatePreferences={handleUpdatePreferences}
          onClose={() => setSettingsModalOpen(false)}
          onDataChanged={refreshAll}
          onAuthChanged={setAuthStatus}
        />
      )}

      {/* Clean In-App Confirmation Dialog (no window.confirm) */}
      {confirmState && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          onClick={() => setConfirmState(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[380px] rounded-xl bg-white dark:bg-[#222429] border border-[#E6E8EC] dark:border-[#34373E] shadow-2xl p-5 space-y-4"
          >
            <div>
              <h3 className="text-[15px] font-semibold text-[#181A1F] dark:text-[#F1F3F5]">
                {confirmState.title}
              </h3>
              <p className="text-[13px] text-[#5F6672] dark:text-[#A1A7B3] mt-1.5 leading-relaxed">
                {confirmState.message}
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmState(null)}
                className="h-9 px-3.5 rounded-lg text-[13px] font-medium text-[#5F6672] dark:text-[#A1A7B3] hover:bg-[#F3F4F6] dark:hover:bg-[#30333A]"
              >
                {tr('Отмена', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={async () => {
                  const action = confirmState.onConfirm;
                  setConfirmState(null);
                  await action();
                }}
                className="h-9 px-4 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[13px] font-medium"
              >
                {confirmState.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Subtle Toast Notification */}
      {toast && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-lg bg-[#181A1F] dark:bg-[#F1F3F5] text-white dark:text-[#181A1F] text-[13px] font-medium shadow-lg pointer-events-none">
          {toast}
        </div>
      )}

      <OfflineIndicator />
    </div>
  );
}
