import type {
  AppPreferences,
  AppTheme,
  BookmarkClickAction,
  CardButtonId,
  DisplayFields,
  FallbackCoverStyle,
  NavScope,
  SmartFilter,
  TagSortMode,
  ViewMode,
} from '../types';

const PREFERENCES_STORAGE_KEY = 'dropkeep_preferences';
const CONTEXT_VIEW_STORAGE_KEY = 'dropkeep_view_settings_by_context';
const MAX_STORED_VIEW_CONTEXTS = 500;

const VALID_THEMES: AppTheme[] = ['system', 'light', 'dark', 'dark-sidebar', 'sepia'];
const VALID_COVER_STYLES: FallbackCoverStyle[] = ['minimal', 'soft-tint', 'monochrome', 'paper', 'dots'];
const VALID_VIEW_MODES: ViewMode[] = ['list', 'grid', 'headlines', 'masonry'];
const VALID_CLICK_ACTIONS: BookmarkClickAction[] = ['new_tab', 'same_tab', 'inspector'];
const VALID_TAG_SORTS: TagSortMode[] = ['name', 'count'];
export const ALL_CARD_BUTTONS: CardButtonId[] = ['edit', 'open', 'copy', 'pdf', 'favorite', 'trash'];
export const VALID_PINNABLE_FILTERS: SmartFilter[] = [
  'note',
  'todo',
  'article',
  'video',
  'youtube',
  'github',
  'image',
  'link',
  'document',
  'highlights',
  'offline',
  'untagged',
  'duplicates',
  'broken',
  'local_blocked',
];

export const DEFAULT_DISPLAY_FIELDS: DisplayFields = {
  cover: true,
  title: true,
  note: true,
  excerpt: true,
  highlights: true,
  tags: true,
  info: true,
};

export interface ContextViewSettings {
  viewMode: ViewMode;
  columnCount: number;
  displayFields: DisplayFields;
}

export type ContextViewSettingsMap = Record<string, ContextViewSettings>;

export const DEFAULT_PREFERENCES: AppPreferences = {
  theme: 'system',
  fallbackCoverStyle: 'minimal',
  largeFont: false,
  defaultViewMode: 'grid',
  clickAction: 'new_tab',
  cardButtons: ['edit', 'open', 'copy', 'pdf', 'trash'],
  showTypeBadge: true,
  tagSort: 'count',
  includeNested: true,
  confirmPermanentDelete: true,
  pinnedFilters: [],
};

function detectDefaultTheme(): AppTheme {
  if (typeof window === 'undefined') return 'system';
  try {
    const legacy = window.localStorage.getItem('dropkeep_theme');
    if (legacy === 'system' || legacy === 'dark' || legacy === 'light') return legacy;
  } catch {
    // ignore storage errors
  }
  return 'system';
}

function detectLegacyViewMode(): ViewMode {
  if (typeof window === 'undefined') return 'grid';
  try {
    const legacy = window.localStorage.getItem('dropkeep_view') as ViewMode | null;
    if (legacy && VALID_VIEW_MODES.includes(legacy)) return legacy;
  } catch {
    // ignore storage errors
  }
  return 'grid';
}

export function loadPreferences(): AppPreferences {
  const fallbackTheme = detectDefaultTheme();
  const fallbackView = detectLegacyViewMode();
  const base: AppPreferences = {
    ...DEFAULT_PREFERENCES,
    theme: fallbackTheme,
    defaultViewMode: fallbackView,
  };

  if (typeof window === 'undefined') return base;
  try {
    const raw = window.localStorage.getItem(PREFERENCES_STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<AppPreferences>;
    if (!parsed || typeof parsed !== 'object') return base;

    const cardButtons = Array.isArray(parsed.cardButtons)
      ? parsed.cardButtons.filter((btn): btn is CardButtonId =>
          ALL_CARD_BUTTONS.includes(btn as CardButtonId)
        )
      : base.cardButtons;

    const pinnedFilters = Array.isArray(parsed.pinnedFilters)
      ? Array.from(
          new Set(
            parsed.pinnedFilters.filter((f): f is SmartFilter =>
              VALID_PINNABLE_FILTERS.includes(f as SmartFilter)
            )
          )
        )
      : base.pinnedFilters;

    return {
      theme: parsed.theme && VALID_THEMES.includes(parsed.theme) ? parsed.theme : base.theme,
      fallbackCoverStyle:
        parsed.fallbackCoverStyle && VALID_COVER_STYLES.includes(parsed.fallbackCoverStyle)
          ? parsed.fallbackCoverStyle
          : base.fallbackCoverStyle,
      largeFont: typeof parsed.largeFont === 'boolean' ? parsed.largeFont : base.largeFont,
      defaultViewMode:
        parsed.defaultViewMode && VALID_VIEW_MODES.includes(parsed.defaultViewMode)
          ? parsed.defaultViewMode
          : base.defaultViewMode,
      clickAction:
        parsed.clickAction && VALID_CLICK_ACTIONS.includes(parsed.clickAction)
          ? parsed.clickAction
          : base.clickAction,
      cardButtons,
      showTypeBadge:
        typeof parsed.showTypeBadge === 'boolean' ? parsed.showTypeBadge : base.showTypeBadge,
      tagSort:
        parsed.tagSort && VALID_TAG_SORTS.includes(parsed.tagSort)
          ? parsed.tagSort
          : base.tagSort,
      includeNested:
        typeof parsed.includeNested === 'boolean' ? parsed.includeNested : base.includeNested,
      confirmPermanentDelete:
        typeof parsed.confirmPermanentDelete === 'boolean'
          ? parsed.confirmPermanentDelete
          : base.confirmPermanentDelete,
      pinnedFilters,
    };
  } catch {
    return base;
  }
}

export function savePreferences(prefs: AppPreferences): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify(prefs));
    // Keep legacy theme key synced for clean fallback compatibility
    window.localStorage.setItem(
      'dropkeep_theme',
      prefs.theme === 'system' ? 'system' : prefs.theme === 'dark' ? 'dark' : 'light'
    );
  } catch {
    // ignore storage errors
  }
}

export function getViewContextKey(nav: {
  scope: NavScope;
  activeCollectionId: string | null;
  activeFilter: SmartFilter;
  activeTag: string | null;
}): string {
  if (nav.activeFilter) return `filter:${nav.activeFilter}`;
  if (nav.activeTag) return `tag:${nav.activeTag}`;
  if (nav.scope === 'collection' && nav.activeCollectionId) {
    return `collection:${nav.activeCollectionId}`;
  }
  return `scope:${nav.scope}`;
}

function sanitizeDisplayFields(
  raw: Partial<DisplayFields> | null | undefined,
  fallback: DisplayFields = DEFAULT_DISPLAY_FIELDS
): DisplayFields {
  if (!raw || typeof raw !== 'object') return { ...fallback };
  return {
    cover: typeof raw.cover === 'boolean' ? raw.cover : fallback.cover,
    title: typeof raw.title === 'boolean' ? raw.title : fallback.title,
    note: typeof raw.note === 'boolean' ? raw.note : fallback.note,
    excerpt: typeof raw.excerpt === 'boolean' ? raw.excerpt : fallback.excerpt,
    highlights: typeof raw.highlights === 'boolean' ? raw.highlights : fallback.highlights,
    tags: typeof raw.tags === 'boolean' ? raw.tags : fallback.tags,
    info: typeof raw.info === 'boolean' ? raw.info : fallback.info,
  };
}

function sanitizeContextViewSettings(
  raw: Partial<ContextViewSettings> | null | undefined,
  fallback: ContextViewSettings
): ContextViewSettings {
  if (!raw || typeof raw !== 'object') {
    return {
      viewMode: fallback.viewMode,
      columnCount: fallback.columnCount,
      displayFields: { ...fallback.displayFields },
    };
  }
  const col =
    typeof raw.columnCount === 'number' && !Number.isNaN(raw.columnCount)
      ? Math.max(0, Math.min(6, Math.round(raw.columnCount)))
      : fallback.columnCount;

  return {
    viewMode:
      raw.viewMode && VALID_VIEW_MODES.includes(raw.viewMode) ? raw.viewMode : fallback.viewMode,
    columnCount: col,
    displayFields: sanitizeDisplayFields(raw.displayFields, fallback.displayFields),
  };
}

export function loadGlobalDefaultViewSettings(defaultViewMode: ViewMode): ContextViewSettings {
  const safeView = VALID_VIEW_MODES.includes(defaultViewMode) ? defaultViewMode : 'grid';
  let columnCount = 0;
  let displayFields: DisplayFields = { ...DEFAULT_DISPLAY_FIELDS };

  if (typeof window !== 'undefined') {
    try {
      const savedCols = Number(window.localStorage.getItem('dropkeep_columns'));
      if (!Number.isNaN(savedCols) && savedCols >= 0 && savedCols <= 6) {
        columnCount = Math.round(savedCols);
      }
      const rawFields = window.localStorage.getItem('dropkeep_display_fields');
      if (rawFields) {
        displayFields = sanitizeDisplayFields(
          JSON.parse(rawFields) as Partial<DisplayFields>,
          DEFAULT_DISPLAY_FIELDS
        );
      }
    } catch {
      // ignore storage errors
    }
  }

  return {
    viewMode: safeView,
    columnCount,
    displayFields,
  };
}

export function loadContextViewSettingsMap(defaultViewMode: ViewMode): ContextViewSettingsMap {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(CONTEXT_VIEW_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, Partial<ContextViewSettings>>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};

    const fallback = loadGlobalDefaultViewSettings(defaultViewMode);
    const result: ContextViewSettingsMap = {};
    for (const [key, val] of Object.entries(parsed)) {
      if (!key || typeof val !== 'object' || !val) continue;
      result[key] = sanitizeContextViewSettings(val, fallback);
    }
    return result;
  } catch {
    return {};
  }
}

export function saveContextViewSettingsMap(map: ContextViewSettingsMap): void {
  if (typeof window === 'undefined') return;
  try {
    const entries = Object.entries(map);
    const trimmed =
      entries.length > MAX_STORED_VIEW_CONTEXTS
        ? Object.fromEntries(entries.slice(-MAX_STORED_VIEW_CONTEXTS))
        : map;
    window.localStorage.setItem(CONTEXT_VIEW_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore storage errors
  }
}

