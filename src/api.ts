import type {
  AiSmartSearchResult,
  AiStatus,
  AiSuggestResult,
  AiSummaryData,
  AiTagSuggestion,
  ApiTokenCreateResult,
  ApiTokenRecord,
  AuthStatus,
  Bookmark,
  BookmarkType,
  CardColor,
  Collection,
  CorsSettings,
  GitHubFeedData,
  GitHubRepoDetailsData,
  GitHubSyncStatus,
  Highlight,
  HighlightColor,
  LinkCheckData,
  ScrapedMetadata,
  SortMode,
  TelegramBotStatus,
  TodoItem,
  VideoDownloadJob,
  VideoQuality,
  WorkspaceData,
  YouTubeVideoDetails,
} from './types';

import { getCurrentLang, trStatic } from './i18n';

// Keep session token strictly in memory (never in localStorage/sessionStorage)
let authToken = '';

export function setAuthToken(token: string): void {
  authToken = token;
}

export function getAuthToken(): string {
  return authToken;
}

async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('X-Requested-With', 'dropkeep');
  headers.set('X-Dropkeep-Lang', getCurrentLang());
  if (authToken) {
    headers.set('Authorization', `Bearer ${authToken}`);
  }

  const res = await fetch(url, { ...options, headers, credentials: 'include' });
  if (!res.ok) {
    let message = trStatic(`Ошибка запроса (${res.status})`, `Request failed (${res.status})`);
    try {
      const data = (await res.json()) as { error?: string };
      if (data.error) message = data.error;
    } catch {
      // keep default message
    }
    const err = new Error(message) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }

  return (await res.json()) as T;
}

export const api = {
  // Auth
  getAuthStatus: () => apiFetch<AuthStatus>('/api/auth/status'),
  login: (password: string) =>
    apiFetch<{ token: string; authEnabled: boolean }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),
  logout: () =>
    apiFetch<{ ok: boolean }>('/api/auth/logout', {
      method: 'POST',
    }),
  updatePassword: (payload: { action: 'set' | 'disable'; password?: string }) =>
    apiFetch<{ authEnabled: boolean; source: 'db' | 'none'; token?: string }>('/api/auth/password', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listApiTokens: () => apiFetch<{ tokens: ApiTokenRecord[] }>('/api/auth/tokens'),
  createApiToken: (name: string) =>
    apiFetch<ApiTokenCreateResult>('/api/auth/tokens', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),
  deleteApiToken: (id: string) =>
    apiFetch<{ deleted: boolean }>(`/api/auth/tokens/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  getCorsSettings: () => apiFetch<CorsSettings>('/api/auth/cors'),
  saveCorsSettings: (origins: string[]) =>
    apiFetch<CorsSettings>('/api/auth/cors', {
      method: 'POST',
      body: JSON.stringify({ origins }),
    }),

  // Workspace
  getWorkspace: () => apiFetch<WorkspaceData>('/api/workspace'),

  // Collections
  createCollection: (payload: {
    title: string;
    parent_id?: string | null;
    icon?: string;
    color?: string;
  }) =>
    apiFetch<Collection>('/api/collections', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateCollection: (
    id: string,
    payload: { title?: string; parent_id?: string | null; icon?: string; color?: string }
  ) =>
    apiFetch<Collection>(`/api/collections/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteCollection: (id: string) =>
    apiFetch<{ deleted: boolean }>(`/api/collections/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Bookmarks
  listBookmarks: (params: {
    scope: string;
    collectionId?: string;
    filterType?: string;
    tag?: string;
    search?: string;
    sort: SortMode;
    includeNested?: boolean;
  }) => {
    const qs = new URLSearchParams();
    qs.set('scope', params.scope);
    if (params.collectionId) qs.set('collectionId', params.collectionId);
    if (params.filterType) qs.set('filterType', params.filterType);
    if (params.tag) qs.set('tag', params.tag);
    if (params.search) qs.set('search', params.search);
    qs.set('sort', params.sort);
    if (params.includeNested === false) qs.set('includeNested', 'false');
    return apiFetch<Bookmark[]>(`/api/bookmarks?${qs.toString()}`);
  },
  getBookmark: (id: string) => apiFetch<Bookmark>(`/api/bookmarks/${encodeURIComponent(id)}`),
  createBookmark: (payload: {
    url?: string;
    title?: string;
    excerpt?: string;
    note?: string;
    cover?: string;
    favicon?: string;
    type?: BookmarkType;
    card_color?: CardColor;
    todo_items?: TodoItem[];
    collection_id?: string | null;
    is_favorite?: boolean;
    reader_content?: string;
    tags?: string[];
    save_offline_pdf?: boolean;
    auto_ai_youtube?: boolean;
    user_edited_excerpt?: boolean;
  }) =>
    apiFetch<Bookmark>('/api/bookmarks', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateBookmark: (
    id: string,
    payload: Partial<{
      url: string;
      title: string;
      excerpt: string;
      note: string;
      cover: string;
      favicon: string;
      type: BookmarkType;
      card_color: CardColor;
      todo_items: TodoItem[];
      collection_id: string | null;
      is_favorite: boolean;
      is_trashed: boolean;
      reader_content: string;
      tags: string[];
    }>
  ) =>
    apiFetch<Bookmark>(`/api/bookmarks/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  refreshBookmark: (id: string) =>
    apiFetch<Bookmark>(`/api/bookmarks/${encodeURIComponent(id)}/refresh`, {
      method: 'POST',
    }),
  refreshBookmarkCover: (id: string) =>
    apiFetch<Bookmark>(`/api/bookmarks/${encodeURIComponent(id)}/cover`, {
      method: 'POST',
    }),
  checkBookmarkLink: (id: string) =>
    apiFetch<{ bookmark: Bookmark; check: LinkCheckData }>(
      `/api/bookmarks/${encodeURIComponent(id)}/check`,
      { method: 'POST' }
    ),
  createPdfSnapshot: (id: string) =>
    apiFetch<Bookmark>(`/api/bookmarks/${encodeURIComponent(id)}/snapshot`, {
      method: 'POST',
    }),
  deletePdfSnapshot: (id: string) =>
    apiFetch<Bookmark>(`/api/bookmarks/${encodeURIComponent(id)}/snapshot`, {
      method: 'DELETE',
    }),
  fetchSnapshotContent: async (
    id: string
  ): Promise<{ format: 'html'; html: string } | { format: 'pdf'; buffer: ArrayBuffer }> => {
    const headers = new Headers({ 'X-Requested-With': 'dropkeep' });
    if (authToken) {
      headers.set('Authorization', `Bearer ${authToken}`);
    }
    const res = await fetch(`/api/bookmarks/${encodeURIComponent(id)}/snapshot`, {
      headers,
      credentials: 'include',
    });
    if (!res.ok) {
      throw new Error(trStatic('Не удалось загрузить офлайн-копию', 'Failed to load offline copy'));
    }
    const formatHeader = (res.headers.get('X-Snapshot-Format') || '').toLowerCase();
    const contentType = (res.headers.get('Content-Type') || '').toLowerCase();
    if (formatHeader === 'html' || contentType.includes('text/html')) {
      return { format: 'html', html: await res.text() };
    }
    return { format: 'pdf', buffer: await res.arrayBuffer() };
  },
  fetchPdfSnapshotBuffer: async (id: string): Promise<ArrayBuffer> => {
    const headers = new Headers({ 'X-Requested-With': 'dropkeep' });
    if (authToken) {
      headers.set('Authorization', `Bearer ${authToken}`);
    }
    const res = await fetch(`/api/bookmarks/${encodeURIComponent(id)}/snapshot`, {
      headers,
      credentials: 'include',
    });
    if (!res.ok) {
      throw new Error(trStatic('Не удалось загрузить офлайн-копию', 'Failed to load offline copy'));
    }
    return await res.arrayBuffer();
  },
  downloadPdfSnapshot: async (id: string, title: string): Promise<void> => {
    const headers = new Headers({ 'X-Requested-With': 'dropkeep' });
    if (authToken) {
      headers.set('Authorization', `Bearer ${authToken}`);
    }
    const res = await fetch(`/api/bookmarks/${encodeURIComponent(id)}/snapshot?download=1`, {
      headers,
      credentials: 'include',
    });
    if (!res.ok) {
      throw new Error(trStatic('Не удалось скачать офлайн-копию', 'Failed to download offline copy'));
    }
    const formatHeader = (res.headers.get('X-Snapshot-Format') || '').toLowerCase();
    const contentType = (res.headers.get('Content-Type') || '').toLowerCase();
    const ext = formatHeader === 'html' || contentType.includes('text/html') ? 'html' : 'pdf';
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const safeName =
      title
        .replace(/[^\p{L}\p{N}\s_-]+/gu, '')
        .trim()
        .slice(0, 80) || 'dropkeep-offline';
    a.download = `${safeName}.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  // YouTube & Offline Video Downloads (yt-dlp)
  getYouTubeDetails: (id: string) =>
    apiFetch<{ details: YouTubeVideoDetails | null; bookmark: Bookmark }>(
      `/api/bookmarks/${encodeURIComponent(id)}/youtube-details`
    ),
  getYouTubeStatus: (id: string) =>
    apiFetch<{ available: boolean; version: string; job: VideoDownloadJob | null; bookmark: Bookmark }>(
      `/api/bookmarks/${encodeURIComponent(id)}/youtube-status`
    ),
  startYouTubeDownload: (id: string, quality: VideoQuality) =>
    apiFetch<{ job: VideoDownloadJob }>(`/api/bookmarks/${encodeURIComponent(id)}/youtube-download`, {
      method: 'POST',
      body: JSON.stringify({ quality }),
    }),
  deleteDownloadedVideo: (id: string) =>
    apiFetch<Bookmark>(`/api/bookmarks/${encodeURIComponent(id)}/video`, {
      method: 'DELETE',
    }),
  fetchSubtitleText: async (id: string, filename: string): Promise<string> => {
    const headers = new Headers({ 'X-Requested-With': 'dropkeep' });
    if (authToken) {
      headers.set('Authorization', `Bearer ${authToken}`);
    }
    const res = await fetch(
      `/api/bookmarks/${encodeURIComponent(id)}/subtitles/${encodeURIComponent(filename)}`,
      {
        headers,
        credentials: 'include',
      }
    );
    if (!res.ok) {
      throw new Error(trStatic('Не удалось загрузить субтитры', 'Failed to load subtitles'));
    }
    return await res.text();
  },
  downloadSavedVideo: async (id: string, title: string): Promise<void> => {
    const headers = new Headers({ 'X-Requested-With': 'dropkeep' });
    if (authToken) {
      headers.set('Authorization', `Bearer ${authToken}`);
    }
    const res = await fetch(`/api/bookmarks/${encodeURIComponent(id)}/video?download=1`, {
      headers,
      credentials: 'include',
    });
    if (!res.ok) {
      throw new Error(trStatic('Не удалось скачать сохранённое видео', 'Failed to download saved video'));
    }
    const contentType = (res.headers.get('Content-Type') || '').toLowerCase();
    const ext = contentType.includes('webm')
      ? 'webm'
      : contentType.includes('matroska')
        ? 'mkv'
        : 'mp4';
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const safeName =
      title
        .replace(/[^\p{L}\p{N}\s_-]+/gu, '')
        .trim()
        .slice(0, 80) || 'dropkeep-video';
    a.download = `${safeName}.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
  deleteBookmark: (id: string, permanent = false) =>
    apiFetch<{ deleted?: boolean }>(`/api/bookmarks/${encodeURIComponent(id)}${permanent ? '?permanent=true' : ''}`, {
      method: 'DELETE',
    }),
  bulkBookmarks: (payload: {
    ids: string[];
    action: 'move' | 'add_tag' | 'favorite' | 'unfavorite' | 'trash' | 'restore' | 'delete';
    collection_id?: string | null;
    tag?: string;
  }) =>
    apiFetch<{ affected: number }>('/api/bookmarks/bulk', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  emptyTrash: () => apiFetch<{ removed: number }>('/api/trash/empty', { method: 'POST' }),
  deleteAllBookmarks: (deleteCollections = false) =>
    apiFetch<{ removedBookmarks: number; removedCollections: number }>('/api/bookmarks/delete-all', {
      method: 'POST',
      body: JSON.stringify({ deleteCollections }),
    }),

  // Highlights
  addHighlight: (
    bookmarkId: string,
    payload: { text: string; note?: string; color?: HighlightColor }
  ) =>
    apiFetch<Highlight>(`/api/bookmarks/${encodeURIComponent(bookmarkId)}/highlights`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteHighlight: (highlightId: string) =>
    apiFetch<{ deleted: boolean }>(`/api/highlights/${encodeURIComponent(highlightId)}`, {
      method: 'DELETE',
    }),

  // Tags
  renameTag: (oldTag: string, newTag: string) =>
    apiFetch<{ updated: number }>(`/api/tags/${encodeURIComponent(oldTag)}`, {
      method: 'PATCH',
      body: JSON.stringify({ newTag }),
    }),
  deleteTag: (tag: string) =>
    apiFetch<{ removed: number }>(`/api/tags/${encodeURIComponent(tag)}`, {
      method: 'DELETE',
    }),

  // Scraper & Media Uploads
  fetchMetadata: (url: string) =>
    apiFetch<ScrapedMetadata>('/api/metadata/fetch', {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),
  fetchCoverOnly: (url: string) =>
    apiFetch<{ cover: string }>('/api/metadata/cover', {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),
  uploadImage: (dataUrl: string) =>
    apiFetch<{ url: string }>('/api/uploads/image', {
      method: 'POST',
      body: JSON.stringify({ dataUrl }),
    }),

  // AI Enrichment & Tagging
  getAiStatus: () => apiFetch<AiStatus>('/api/ai/status'),
  testAiConnection: () =>
    apiFetch<{ ok: boolean; model: string; latencyMs: number }>('/api/ai/test', {
      method: 'POST',
    }),
  suggestBookmark: (payload: {
    url?: string;
    title?: string;
    excerpt?: string;
    reader_content?: string;
    fields?: { tags?: boolean; collection?: boolean; excerpt?: boolean };
  }) =>
    apiFetch<AiSuggestResult>('/api/ai/suggest', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  suggestTags: (payload: {
    url?: string;
    title?: string;
    excerpt?: string;
    reader_content?: string;
  }) =>
    apiFetch<AiTagSuggestion>('/api/ai/suggest-tags', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  smartSearch: (payload: {
    query: string;
    scope: string;
    collectionId?: string;
    filterType?: string;
    tag?: string;
  }) =>
    apiFetch<AiSmartSearchResult>('/api/ai/search', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  generateBookmarkSummary: (id: string) =>
    apiFetch<{ bookmark: Bookmark; summary: AiSummaryData }>(
      `/api/bookmarks/${encodeURIComponent(id)}/summary`,
      { method: 'POST' }
    ),
  deleteBookmarkSummary: (id: string) =>
    apiFetch<Bookmark>(`/api/bookmarks/${encodeURIComponent(id)}/summary`, {
      method: 'DELETE',
    }),

  // Import & Export
  importBookmarks: (format: 'html' | 'json' | 'csv' | 'md' | 'txt', content: string, filename?: string) =>
    apiFetch<{ imported: number }>('/api/import', {
      method: 'POST',
      body: JSON.stringify({ format, content, filename }),
    }),

  importNotesArchive: async (
    file: File
  ): Promise<{
    imported: number;
    skippedTrashed: number;
    attachmentsSaved: number;
    source: 'google_keep' | 'markdown' | 'mixed';
  }> => {
    const headers = new Headers({
      'Content-Type': 'application/zip',
      'X-Requested-With': 'dropkeep',
    });
    if (authToken) {
      headers.set('Authorization', `Bearer ${authToken}`);
    }
    const buffer = await file.arrayBuffer();
    const res = await fetch('/api/import/notes-archive', {
      method: 'POST',
      headers,
      credentials: 'include',
      body: buffer,
    });
    if (!res.ok) {
      let message = trStatic(`Ошибка импорта архива (${res.status})`, `Archive import failed (${res.status})`);
      try {
        const data = (await res.json()) as { error?: string };
        if (data.error) message = data.error;
      } catch {
        // ignore
      }
      throw new Error(message);
    }
    return (await res.json()) as {
      imported: number;
      skippedTrashed: number;
      attachmentsSaved: number;
      source: 'google_keep' | 'markdown' | 'mixed';
    };
  },

  downloadExport: async (format: 'html' | 'json' | 'csv') => {
    const headers = new Headers({ 'X-Requested-With': 'dropkeep' });
    if (authToken) {
      headers.set('Authorization', `Bearer ${authToken}`);
    }
    const res = await fetch(`/api/export?format=${format}`, {
      headers,
      credentials: 'include',
    });
    if (!res.ok) throw new Error(trStatic('Не удалось выполнить экспорт', 'Failed to export bookmarks'));
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download =
      format === 'json'
        ? 'dropkeep-backup.json'
        : format === 'csv'
          ? 'dropkeep-bookmarks.csv'
          : 'dropkeep-bookmarks.html';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  downloadBrowserExtension: async () => {
    const headers = new Headers({ 'X-Requested-With': 'dropkeep' });
    if (authToken) {
      headers.set('Authorization', `Bearer ${authToken}`);
    }
    const res = await fetch('/api/extension/download', {
      headers,
      credentials: 'include',
    });
    if (!res.ok) throw new Error(trStatic('Не удалось скачать архив расширения', 'Failed to download browser extension archive'));
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'dropkeep-extension.zip';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  },

  // GitHub Release Tracker
  getGitHubFeed: (params?: {
    repoKey?: string;
    bookmarkId?: string;
    unreadOnly?: boolean;
    releaseKind?: 'all' | 'stable' | 'prerelease';
    limit?: number;
    offset?: number;
    includeRepos?: boolean;
  }) => {
    const qs = new URLSearchParams();
    if (params?.repoKey) qs.set('repoKey', params.repoKey);
    if (params?.bookmarkId) qs.set('bookmarkId', params.bookmarkId);
    if (params?.unreadOnly) qs.set('unreadOnly', 'true');
    if (params?.releaseKind && params.releaseKind !== 'all') qs.set('releaseKind', params.releaseKind);
    if (typeof params?.limit === 'number') qs.set('limit', String(params.limit));
    if (typeof params?.offset === 'number' && params.offset > 0) qs.set('offset', String(params.offset));
    if (params?.includeRepos === false) qs.set('includeRepos', '0');
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<GitHubFeedData>(`/api/github/feed${suffix}`);
  },
  getGitHubRepoDetails: (params: { bookmarkId?: string; repoKey?: string; refresh?: boolean }) => {
    const qs = new URLSearchParams();
    if (params.bookmarkId) qs.set('bookmarkId', params.bookmarkId);
    if (params.repoKey) qs.set('repoKey', params.repoKey);
    if (params.refresh) qs.set('refresh', '1');
    return apiFetch<GitHubRepoDetailsData>(`/api/github/repo?${qs.toString()}`);
  },
  syncGitHubReleases: (payload?: { bookmarkId?: string; repoKey?: string }) =>
    apiFetch<{
      mode: 'single' | 'bulk';
      newReleases?: number;
      error?: string | null;
      repo?: GitHubRepoDetailsData['repo'];
      releases?: GitHubRepoDetailsData['releases'];
      totalUnread?: number;
      syncStatus: GitHubSyncStatus;
    }>('/api/github/sync', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),
  getGitHubSyncStatus: () => apiFetch<GitHubSyncStatus>('/api/github/sync/status'),
  cancelGitHubSync: () =>
    apiFetch<GitHubSyncStatus>('/api/github/sync/cancel', {
      method: 'POST',
    }),
  markGitHubReleaseRead: (id: string, isRead = true) =>
    apiFetch<{ ok: boolean; is_read: boolean; totalUnread: number }>(
      `/api/github/releases/${encodeURIComponent(id)}/read`,
      {
        method: 'POST',
        body: JSON.stringify({ is_read: isRead }),
      }
    ),
  markAllGitHubReleasesRead: (payload?: { repoKey?: string; bookmarkId?: string }) =>
    apiFetch<{ marked: number; totalUnread: number }>('/api/github/releases/read-all', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),

  // Telegram Bot
  getTelegramStatus: () => apiFetch<TelegramBotStatus>('/api/telegram/status'),
  saveTelegramConfig: (payload: {
    token?: string;
    clearToken?: boolean;
    enabled?: boolean;
    allowedUsers?: string[];
  }) =>
    apiFetch<TelegramBotStatus>('/api/telegram/config', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  createTelegramPairingCode: () =>
    apiFetch<{ code: string; expiresAt: string }>('/api/telegram/pair', {
      method: 'POST',
    }),
  testTelegramBot: () =>
    apiFetch<{ ok: boolean; username: string; name: string }>('/api/telegram/test', {
      method: 'POST',
    }),
};
