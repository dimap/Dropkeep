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

export interface CollectionRecord {
  id: string;
  title: string;
  parent_id: string | null;
  icon: string;
  color: string;
  sort_order: number;
  created_at: string;
  count?: number;
}

export interface HighlightRecord {
  id: string;
  bookmark_id: string;
  text: string;
  note: string;
  color: HighlightColor;
  created_at: string;
}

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

export type VideoQuality = '360' | '480' | '720' | '1080' | 'best';

export interface VideoSubtitleTrack {
  lang: string;
  label: string;
  isAuto: boolean;
  filename: string;
}

export interface BookmarkRecord {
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
  highlights: HighlightRecord[];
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

export interface ArticleBlock {
  kind: 'h1' | 'h2' | 'h3' | 'p' | 'quote' | 'li' | 'code';
  text: string;
}

export interface ScrapedArticle {
  title: string;
  excerpt: string;
  author: string;
  blocks: ArticleBlock[];
  reader_content: string;
}

export interface ApiTokenRecord {
  id: string;
  name: string;
  token_prefix: string;
  created_at: string;
  last_used_at: string | null;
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

export interface GitHubReleaseRecord {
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

