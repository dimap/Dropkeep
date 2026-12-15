export type BookmarkType = 'link' | 'article' | 'image' | 'video' | 'document' | 'note' | 'todo';
export type HighlightColor = 'yellow' | 'blue' | 'pink' | 'green';
export type CardColor = '' | 'amber' | 'sage' | 'sky' | 'lavender' | 'rose' | 'sand' | 'slate';
export type TodoPriority = 'low' | 'medium' | 'high' | 'urgent';

export interface TodoItem {
  id: string;
  text: string;
  progress: number;
  priority: TodoPriority;
}

export type ViewMode = 'list' | 'grid' | 'headlines' | 'masonry';
export type SortMode = 'newest' | 'oldest' | 'title_asc' | 'title_desc' | 'domain';

export interface DisplayFields {
  cover: boolean;
  title: boolean;
  note: boolean;
  excerpt: boolean;
  highlights: boolean;
  tags: boolean;
  info: boolean;
}

export type AppTheme = 'light' | 'dark' | 'dark-sidebar' | 'sepia';
export type FallbackCoverStyle = 'minimal' | 'soft-tint' | 'monochrome' | 'paper' | 'dots';
export type BookmarkClickAction = 'new_tab' | 'same_tab' | 'inspector';
export type TagSortMode = 'name' | 'count';
export type CardButtonId = 'edit' | 'open' | 'copy' | 'pdf' | 'favorite' | 'trash';

export interface AppPreferences {
  theme: AppTheme;
  fallbackCoverStyle: FallbackCoverStyle;
  largeFont: boolean;
  defaultViewMode: ViewMode;
  clickAction: BookmarkClickAction;
  cardButtons: CardButtonId[];
  showTypeBadge: boolean;
  tagSort: TagSortMode;
  includeNested: boolean;
  confirmPermanentDelete: boolean;
}

export type NavScope = 'all' | 'unsorted' | 'favorites' | 'trash' | 'collection';
export type SmartFilter =
  | ''
  | 'note'
  | 'todo'
  | 'article'
  | 'video'
  | 'youtube'
  | 'github'
  | 'image'
  | 'link'
  | 'document'
  | 'highlights'
  | 'offline'
  | 'untagged'
  | 'duplicates'
  | 'broken'
  | 'local_blocked';

export type LinkOverallStatus = '' | 'ok' | 'local_blocked' | 'local_only' | 'broken';

export interface LinkCheckProbeResult {
  ok: boolean;
  statusCode: number | null;
  statusText: string;
  latencyMs: number | null;
  provider: string;
  location: string;
  error: string;
  serviceUnavailable?: boolean;
}

export interface LinkCheckData {
  overall: LinkOverallStatus;
  checked_at: string;
  local: LinkCheckProbeResult;
  external: LinkCheckProbeResult;
}

export interface Collection {
  id: string;
  title: string;
  parent_id: string | null;
  icon: string;
  color: string;
  sort_order: number;
  created_at: string;
  count: number;
}

export interface Highlight {
  id: string;
  bookmark_id: string;
  text: string;
  note: string;
  color: HighlightColor;
  created_at: string;
}

export type VideoQuality = '360' | '480' | '720' | '1080' | 'best';

export interface VideoSubtitleTrack {
  lang: string;
  label: string;
  isAuto: boolean;
  filename: string;
}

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

export interface YouTubeVideoDetails {
  videoId: string;
  canonicalUrl: string;
  title: string;
  author: string;
  lengthSeconds: number;
  description: string;
  chapters: string[];
  transcript: string;
  transcriptLang: string;
  cover: string;
}

export interface Bookmark {
  id: string;
  url: string;
  title: string;
  excerpt: string;
  note: string;
  cover: string;
  favicon: string;
  domain: string;
  type: BookmarkType;
  card_color: CardColor;
  todo_items: TodoItem[];
  collection_id: string | null;
  is_favorite: boolean;
  is_trashed: boolean;
  reader_content: string;
  ai_summary: string;
  snapshot_size: number;
  snapshot_created_at: string | null;
  video_size: number;
  video_quality: string;
  video_downloaded_at: string | null;
  video_subtitles: VideoSubtitleTrack[];
  link_status: LinkOverallStatus;
  link_check: string;
  created_at: string;
  updated_at: string;
  tags: string[];
  highlights: Highlight[];
}

export interface TagCount {
  tag: string;
  count: number;
}

export interface SmartStats {
  all: number;
  unsorted: number;
  favorites: number;
  trash: number;
  notes: number;
  todos: number;
  articles: number;
  videos: number;
  youtube: number;
  github: number;
  githubUnread?: number;
  images: number;
  links: number;
  documents: number;
  highlights: number;
  untagged: number;
  duplicates: number;
  broken: number;
  localBlocked: number;
  offline: number;
  offlineVideos?: number;
  dbSizeBytes: number;
  snapshotsSizeBytes: number;
  videosSizeBytes?: number;
  ytDlpAvailable?: boolean;
  pdfEngine?: 'chromium' | 'builtin';
  pdfEngineStatus?: 'chromium' | 'chromium_unreachable' | 'builtin';
  scraperProxy?: {
    configured: boolean;
    mode: 'fallback' | 'always';
    protocol: string;
  };
  dbPath: string;
}

export interface WorkspaceData {
  collections: Collection[];
  tags: TagCount[];
  stats: SmartStats;
  aiConfigured: boolean;
  githubTokenConfigured?: boolean;
}

export interface ScrapedMetadata {
  url: string;
  title: string;
  excerpt: string;
  cover: string;
  favicon: string;
  domain: string;
  type: BookmarkType;
  reader_content: string;
  warning?: string;
}

export interface AuthStatus {
  authEnabled: boolean;
  authenticated: boolean;
  source: 'env' | 'db' | 'none';
}

export interface AiStatus {
  configured: boolean;
  endpointHost: string;
  model: string;
  hasApiKey: boolean;
}

export interface AiTagSuggestion {
  tags: string[];
  existingMatches: string[];
  newTags: string[];
  model: string;
  metadata?: ScrapedMetadata | null;
}

export interface AiSuggestResult extends AiTagSuggestion {
  excerpt: string | null;
  collection_id: string | null;
  collection_title: string | null;
}

export interface AiSummaryData {
  tldr: string;
  bullets: string[];
  model?: string;
  created_at?: string;
}

export interface AiSmartSearchResult {
  bookmarks: Bookmark[];
  reasons: Record<string, string>;
  model: string;
  scannedCount: number;
}

export interface ApiTokenRecord {
  id: string;
  name: string;
  token_prefix: string;
  created_at: string;
  last_used_at: string | null;
}

export interface ApiTokenCreateResult {
  token: ApiTokenRecord;
  rawToken: string;
}

export interface CorsSettings {
  origins: string[];
  envOrigins: string[];
}

export interface GitHubRepoInfo {
  repo_key: string;
  owner: string;
  repo: string;
  full_name: string;
  canonical_url: string;
  description: string;
  stars: number;
  forks: number;
  language: string;
  license: string;
  homepage: string;
  topics: string[];
  avatar_url: string;
  default_branch: string;
  pushed_at: string | null;
  etag: string;
  last_checked_at: string | null;
  meta_fetched_at: string | null;
  last_error: string;
  bookmark_ids: string[];
  unread_count: number;
  latest_release_tag: string;
  latest_release_at: string | null;
}

export type GitHubReleaseKindFilter = 'all' | 'stable' | 'prerelease';

export interface GitHubReleaseItem {
  id: string;
  repo_key: string;
  owner: string;
  avatar_url: string;
  full_name: string;
  canonical_url: string;
  tag_name: string;
  title: string;
  body: string;
  url: string;
  author: string;
  is_prerelease: boolean;
  published_at: string;
  is_read: boolean;
  fetched_at: string;
  bookmark_id: string | null;
  bookmark_title: string;
}

export interface GitHubSyncStatus {
  running: boolean;
  total: number;
  completed: number;
  newReleases: number;
  errors: number;
  lastSyncedAt: string | null;
}

export interface GitHubFeedData {
  releases: GitHubReleaseItem[];
  repos: GitHubRepoInfo[];
  totalUnread: number;
  stableUnread?: number;
  prereleaseUnread?: number;
  trackedRepoCount: number;
  hasMore?: boolean;
  tokenConfigured: boolean;
  syncStatus: GitHubSyncStatus;
}

export interface GitHubRepoDetailsData {
  repo: GitHubRepoInfo | null;
  releases: GitHubReleaseItem[];
  totalUnread: number;
  tokenConfigured: boolean;
  syncStatus: GitHubSyncStatus;
}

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
