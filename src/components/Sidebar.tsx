import { memo, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  Bookmark,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Copy,
  FileText,
  FolderPlus,
  Github,
  Globe,
  HardDrive,
  Hash,
  Highlighter,
  Image as ImageIcon,
  Inbox,
  Link2,
  ListChecks,
  Moon,
  PanelLeftClose,
  Pencil,
  Pin,
  PinOff,
  PlayCircle,
  Plus,
  Settings,
  Star,
  StickyNote,
  Sun,
  Tag,
  Trash2,
  Unlink,
  X,
  Youtube,
} from 'lucide-react';
import type { Collection, NavScope, SmartFilter, SmartStats, TagCount } from '../types';
import { CollectionIconView } from '../utils/icons';
import { DropkeepLogo } from './DropkeepLogo';
import { PanelResizeHandle, useIsDesktopViewport } from './PanelResizeHandle';
import { PWAInstallButton } from './PWAInstallButton';
import { useI18n } from '../i18n';

interface SidebarProps {
  collections: Collection[];
  tags: TagCount[];
  stats: SmartStats;
  scope: NavScope;
  activeCollectionId: string | null;
  activeFilter: SmartFilter;
  activeTag: string | null;
  pinnedFilters: SmartFilter[];
  darkMode: boolean;
  darkSidebar?: boolean;
  mobileOpen: boolean;
  desktopOpen: boolean;
  sidebarWidth: number;
  minSidebarWidth: number;
  maxSidebarWidth: number;
  onCloseMobile: () => void;
  onCollapseDesktop: () => void;
  onResizeSidebar: (nextWidth: number) => void;
  onResetSidebarWidth: () => void;
  onToggleTheme: () => void;
  onOpenSettings: () => void;
  onSelectScope: (scope: NavScope, collectionId?: string | null) => void;
  onSelectFilter: (filter: SmartFilter) => void;
  onTogglePinFilter: (filter: SmartFilter) => void;
  onSelectTag: (tag: string) => void;
  onCreateCollection: (parentId: string | null) => void;
  onEditCollection: (collection: Collection) => void;
  onDeleteCollection: (collection: Collection) => void;
  onDeleteTag: (tag: string) => void;
  onDropBookmark: (bookmarkId: string, target: { collectionId?: string | null; favorite?: boolean; trash?: boolean }) => void;
}

export const Sidebar = memo(function Sidebar({
  collections,
  tags,
  stats,
  scope,
  activeCollectionId,
  activeFilter,
  activeTag,
  pinnedFilters,
  darkMode,
  darkSidebar = false,
  mobileOpen,
  desktopOpen,
  sidebarWidth,
  minSidebarWidth,
  maxSidebarWidth,
  onCloseMobile,
  onCollapseDesktop,
  onResizeSidebar,
  onResetSidebarWidth,
  onToggleTheme,
  onOpenSettings,
  onSelectScope,
  onSelectFilter,
  onTogglePinFilter,
  onSelectTag,
  onCreateCollection,
  onEditCollection,
  onDeleteCollection,
  onDeleteTag,
  onDropBookmark,
}: SidebarProps) {
  const { tr } = useI18n();
  const isDesktop = useIsDesktopViewport(1024);
  const asideRef = useRef<HTMLElement>(null);
  const [sidebarState, setSidebarState] = useState<{
    collectionsOpen: boolean;
    filtersOpen: boolean;
    tagsOpen: boolean;
    collapsedNodes: Record<string, boolean>;
  }>(() => {
    const defaults = {
      collectionsOpen: true,
      filtersOpen: true,
      tagsOpen: true,
      collapsedNodes: {} as Record<string, boolean>,
    };
    try {
      const raw = window.localStorage.getItem('dropkeep_sidebar_state');
      if (!raw) return defaults;
      const parsed = JSON.parse(raw) as Partial<typeof defaults>;
      return {
        collectionsOpen: typeof parsed.collectionsOpen === 'boolean' ? parsed.collectionsOpen : true,
        filtersOpen: typeof parsed.filtersOpen === 'boolean' ? parsed.filtersOpen : true,
        tagsOpen: typeof parsed.tagsOpen === 'boolean' ? parsed.tagsOpen : true,
        collapsedNodes:
          parsed.collapsedNodes && typeof parsed.collapsedNodes === 'object' && !Array.isArray(parsed.collapsedNodes)
            ? Object.fromEntries(
                Object.entries(parsed.collapsedNodes).filter(([, v]) => typeof v === 'boolean')
              )
            : {},
      };
    } catch {
      return defaults;
    }
  });

  const { collectionsOpen, filtersOpen, tagsOpen, collapsedNodes } = sidebarState;
  const setCollectionsOpen = (updater: boolean | ((prev: boolean) => boolean)) =>
    setSidebarState((prev) => ({
      ...prev,
      collectionsOpen: typeof updater === 'function' ? updater(prev.collectionsOpen) : updater,
    }));
  const setFiltersOpen = (updater: boolean | ((prev: boolean) => boolean)) =>
    setSidebarState((prev) => ({
      ...prev,
      filtersOpen: typeof updater === 'function' ? updater(prev.filtersOpen) : updater,
    }));
  const setTagsOpen = (updater: boolean | ((prev: boolean) => boolean)) =>
    setSidebarState((prev) => ({
      ...prev,
      tagsOpen: typeof updater === 'function' ? updater(prev.tagsOpen) : updater,
    }));
  const setCollapsedNodes = (
    updater:
      | Record<string, boolean>
      | ((prev: Record<string, boolean>) => Record<string, boolean>)
  ) =>
    setSidebarState((prev) => ({
      ...prev,
      collapsedNodes: typeof updater === 'function' ? updater(prev.collapsedNodes) : updater,
    }));

  useEffect(() => {
    try {
      window.localStorage.setItem('dropkeep_sidebar_state', JSON.stringify(sidebarState));
    } catch {
      // ignore storage quota errors
    }
  }, [sidebarState]);

  const [dragOverKey, setDragOverKey] = useState<string | null>(null);

  // Build parent -> children map and O(N) deep counts once per collections change
  const { childrenByParent, deepCounts } = useMemo(() => {
    const byId = new Map<string, Collection>();
    const map = new Map<string | null, Collection[]>();
    for (const col of collections) {
      byId.set(col.id, col);
      const key = col.parent_id ?? null;
      const list = map.get(key) || [];
      list.push(col);
      map.set(key, list);
    }

    const counts = new Map<string, number>();
    const compute = (id: string, depth = 0): number => {
      if (depth > 20) return 0;
      const cached = counts.get(id);
      if (cached !== undefined) return cached;
      const own = byId.get(id)?.count || 0;
      const kids = map.get(id) || [];
      const total = own + kids.reduce((acc, k) => acc + compute(k.id, depth + 1), 0);
      counts.set(id, total);
      return total;
    };
    for (const col of collections) compute(col.id);
    return { childrenByParent: map, deepCounts: counts };
  }, [collections]);

  const getDeepCount = (id: string): number => deepCounts.get(id) || 0;

  const toggleNode = (id: string) => {
    setCollapsedNodes((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleDragOver = (e: DragEvent, key: string) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverKey !== key) setDragOverKey(key);
  };

  const handleDragLeave = () => {
    setDragOverKey(null);
  };

  const handleDrop = (
    e: DragEvent,
    target: { collectionId?: string | null; favorite?: boolean; trash?: boolean }
  ) => {
    e.preventDefault();
    setDragOverKey(null);
    const bookmarkId = e.dataTransfer.getData('text/dropkeep-bookmark');
    if (bookmarkId) {
      onDropBookmark(bookmarkId, target);
    }
  };

  const isSystemActive = (target: NavScope) =>
    scope === target && !activeFilter && !activeTag;

  const renderCollectionTree = (parentId: string | null, depth: number) => {
    const nodes = childrenByParent.get(parentId) || [];
    return nodes.map((col) => {
      const children = childrenByParent.get(col.id) || [];
      const hasChildren = children.length > 0;
      const isExpanded = !collapsedNodes[col.id];
      const isActive =
        scope === 'collection' && activeCollectionId === col.id && !activeFilter && !activeTag;
      const isDragTarget = dragOverKey === `col-${col.id}`;
      const totalCount = getDeepCount(col.id);

      return (
        <div key={col.id}>
          <div
            onDragOver={(e) => handleDragOver(e, `col-${col.id}`)}
            onDragLeave={handleDragLeave}
            onDrop={(e) => handleDrop(e, { collectionId: col.id })}
            style={{ paddingLeft: `${8 + depth * 16}px` }}
            className={`dk-nav-item group flex items-center gap-1.5 pr-2 py-1.5 rounded-md text-[13px] transition-colors cursor-pointer select-none ${
              isDragTarget
                ? 'bg-[#0B72E7]/15 ring-1 ring-[#0B72E7] text-[#0B72E7] dark:text-[#60A5FA]'
                : isActive
                  ? 'bg-[#E8F1FD] dark:bg-[#192B44] text-[#0B72E7] dark:text-[#58A6FF] font-medium'
                  : 'text-[#2C313A] dark:text-[#D3D7DF] hover:bg-[#EBEDF0] dark:hover:bg-[#25272C]'
            }`}
            onClick={() => {
              onSelectScope('collection', col.id);
              onCloseMobile();
            }}
          >
            <button
              type="button"
              aria-label={isExpanded ? tr('Свернуть', 'Collapse') : tr('Развернуть', 'Expand')}
              onClick={(e) => {
                e.stopPropagation();
                if (hasChildren) toggleNode(col.id);
              }}
              className={`w-4 h-4 flex items-center justify-center rounded text-[#8B929E] hover:text-[#181A1F] dark:hover:text-white shrink-0 ${
                hasChildren ? 'visible' : 'invisible'
              }`}
            >
              {isExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            </button>

            <CollectionIconView
              icon={col.icon}
              color={isActive ? undefined : col.color}
              className="w-4 h-4 shrink-0"
            />

            <span className="truncate flex-1">{col.title}</span>

            <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                title={tr('Создать подколлекцию', 'Create subcollection')}
                onClick={(e) => {
                  e.stopPropagation();
                  onCreateCollection(col.id);
                }}
                className="p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/10 text-[#5F6672] dark:text-[#A1A7B3]"
              >
                <FolderPlus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                title={tr('Редактировать коллекцию', 'Edit collection')}
                onClick={(e) => {
                  e.stopPropagation();
                  onEditCollection(col);
                }}
                className="p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/10 text-[#5F6672] dark:text-[#A1A7B3]"
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                title={tr('Удалить коллекцию', 'Delete collection')}
                onClick={(e) => {
                  e.stopPropagation();
                  onDeleteCollection(col);
                }}
                className="p-0.5 rounded hover:bg-red-500/15 text-[#5F6672] hover:text-red-600 dark:text-[#A1A7B3] dark:hover:text-red-400"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>

            <span className="text-[11px] tabular-nums text-[#8B929E] dark:text-[#747B88] group-hover:hidden shrink-0">
              {totalCount}
            </span>
          </div>

          {hasChildren && isExpanded && renderCollectionTree(col.id, depth + 1)}
        </div>
      );
    });
  };

  const smartFilters: Array<{
    key: SmartFilter;
    label: string;
    count: number;
    unreadCount?: number;
    icon: typeof BookOpen;
  }> = [
    { key: 'note', label: tr('Заметки', 'Notes'), count: stats.notes, icon: StickyNote },
    { key: 'todo', label: tr('Списки задач', 'Todo lists'), count: stats.todos, icon: ListChecks },
    { key: 'article', label: tr('Статьи', 'Articles'), count: stats.articles, icon: BookOpen },
    { key: 'video', label: tr('Видео', 'Videos'), count: stats.videos, icon: PlayCircle },
    { key: 'youtube', label: tr('Видео YouTube', 'YouTube'), count: stats.youtube, icon: Youtube },
    {
      key: 'github',
      label: 'GitHub',
      count: stats.github,
      unreadCount: stats.githubUnread,
      icon: Github,
    },
    { key: 'image', label: tr('Изображения', 'Images'), count: stats.images, icon: ImageIcon },
    { key: 'link', label: tr('Ссылки', 'Links'), count: stats.links, icon: Link2 },
    { key: 'document', label: tr('Документы', 'Documents'), count: stats.documents, icon: FileText },
    { key: 'highlights', label: tr('С заметками', 'Highlights'), count: stats.highlights, icon: Highlighter },
    { key: 'offline', label: tr('Офлайн-копии', 'Offline copies'), count: stats.offline, icon: HardDrive },
    { key: 'untagged', label: tr('Без тегов', 'Untagged'), count: stats.untagged, icon: Tag },
    { key: 'duplicates', label: tr('Дубликаты', 'Duplicates'), count: stats.duplicates, icon: Copy },
    { key: 'broken', label: tr('Сломанные', 'Broken'), count: stats.broken, icon: Unlink },
    { key: 'local_blocked', label: tr('Доступны извне', 'Blocked locally'), count: stats.localBlocked, icon: Globe },
  ];

  const pinnedSet = new Set(pinnedFilters);
  const pinnedFilterItems = pinnedFilters
    .map((key) => smartFilters.find((f) => f.key === key))
    .filter((item): item is (typeof smartFilters)[number] => Boolean(item));

  const sidebarContent = (
    <aside
      ref={asideRef}
      style={isDesktop ? { width: `${sidebarWidth}px`, maxWidth: '45vw' } : undefined}
      className={`${
        darkSidebar ? 'dark ' : ''
      }relative dk-sidebar w-[260px] h-full flex flex-col bg-[#F6F7F9] dark:bg-[#1A1B1E] border-r border-[#E6E8EC] dark:border-[#2B2D32] select-none shrink-0`}
    >
      <PanelResizeHandle
        side="right"
        width={sidebarWidth}
        minWidth={minSidebarWidth}
        maxWidth={maxSidebarWidth}
        targetRef={asideRef}
        onResize={onResizeSidebar}
        onReset={onResetSidebarWidth}
      />
      {/* Brand + Utility Row */}
      <div className="h-[54px] px-2.5 flex items-center justify-between gap-1.5 border-b border-[#E6E8EC]/80 dark:border-[#2B2D32] shrink-0 min-w-0">
        <button
          type="button"
          onClick={() => {
            onSelectScope('all');
            onCloseMobile();
          }}
          className="min-w-0 flex items-center gap-2 text-left group focus:outline-none"
        >
          <DropkeepLogo className="w-7 h-7 shrink-0" />
          <span className="text-[15px] font-bold tracking-[-0.02em] text-[#181A1F] dark:text-[#F1F3F5] whitespace-nowrap truncate">
            Dropkeep
          </span>
        </button>

        <div className="flex items-center gap-0.5 shrink-0">
          <PWAInstallButton variant="icon" />
          <button
            type="button"
            onClick={onToggleTheme}
            title={darkMode ? tr('Светлая тема', 'Light theme') : tr('Тёмная тема', 'Dark theme')}
            aria-label={darkMode ? tr('Включить светлую тему', 'Enable light theme') : tr('Включить тёмную тему', 'Enable dark theme')}
            className="w-7 h-7 rounded-md flex items-center justify-center text-[#5F6672] dark:text-[#A1A7B3] hover:bg-[#EBEDF0] dark:hover:bg-[#25272C] hover:text-[#181A1F] dark:hover:text-white transition-colors"
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            title={tr('Настройки, импорт и Docker', 'Settings, import & Docker')}
            aria-label={tr('Открыть настройки', 'Open settings')}
            className="w-7 h-7 rounded-md flex items-center justify-center text-[#5F6672] dark:text-[#A1A7B3] hover:bg-[#EBEDF0] dark:hover:bg-[#25272C] hover:text-[#181A1F] dark:hover:text-white transition-colors"
          >
            <Settings className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onCollapseDesktop}
            title={tr('Скрыть левое меню', 'Hide sidebar')}
            aria-label={tr('Скрыть левое меню', 'Hide sidebar')}
            className="hidden lg:flex w-7 h-7 rounded-md items-center justify-center text-[#5F6672] dark:text-[#A1A7B3] hover:bg-[#EBEDF0] dark:hover:bg-[#25272C] hover:text-[#181A1F] dark:hover:text-white transition-colors cursor-pointer"
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label={tr('Закрыть меню', 'Close menu')}
            className="lg:hidden w-7 h-7 rounded-md flex items-center justify-center text-[#5F6672] dark:text-[#A1A7B3] hover:bg-[#EBEDF0] dark:hover:bg-[#25272C]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Scrollable Navigation */}
      <div className="flex-1 overflow-y-auto px-2.5 py-3 space-y-5">
        {/* System Views */}
        <nav aria-label={tr('Основные разделы', 'Main sections')} className="space-y-0.5">
          <button
            type="button"
            onClick={() => {
              onSelectScope('all');
              onCloseMobile();
            }}
            className={`dk-nav-item w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-md text-[13px] transition-colors ${
              isSystemActive('all')
                ? 'bg-[#E8F1FD] dark:bg-[#192B44] text-[#0B72E7] dark:text-[#58A6FF] font-medium'
                : 'text-[#2C313A] dark:text-[#D3D7DF] hover:bg-[#EBEDF0] dark:hover:bg-[#25272C]'
            }`}
          >
            <Bookmark className="w-4 h-4 shrink-0" strokeWidth={1.85} />
            <span className="flex-1 text-left truncate">{tr('Все закладки', 'All bookmarks')}</span>
            <span className="text-[11px] tabular-nums text-[#8B929E] dark:text-[#747B88]">{stats.all}</span>
          </button>

          <button
            type="button"
            onDragOver={(e) => handleDragOver(e, 'sys-unsorted')}
            onDragLeave={handleDragLeave}
            onDrop={(e) => handleDrop(e, { collectionId: null })}
            onClick={() => {
              onSelectScope('unsorted');
              onCloseMobile();
            }}
            className={`dk-nav-item w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-md text-[13px] transition-colors ${
              dragOverKey === 'sys-unsorted'
                ? 'bg-[#0B72E7]/15 ring-1 ring-[#0B72E7] text-[#0B72E7]'
                : isSystemActive('unsorted')
                  ? 'bg-[#E8F1FD] dark:bg-[#192B44] text-[#0B72E7] dark:text-[#58A6FF] font-medium'
                  : 'text-[#2C313A] dark:text-[#D3D7DF] hover:bg-[#EBEDF0] dark:hover:bg-[#25272C]'
            }`}
          >
            <Inbox className="w-4 h-4 shrink-0" strokeWidth={1.85} />
            <span className="flex-1 text-left truncate">{tr('Несортированные', 'Unsorted')}</span>
            <span className="text-[11px] tabular-nums text-[#8B929E] dark:text-[#747B88]">{stats.unsorted}</span>
          </button>

          <button
            type="button"
            onDragOver={(e) => handleDragOver(e, 'sys-favorites')}
            onDragLeave={handleDragLeave}
            onDrop={(e) => handleDrop(e, { favorite: true })}
            onClick={() => {
              onSelectScope('favorites');
              onCloseMobile();
            }}
            className={`dk-nav-item w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-md text-[13px] transition-colors ${
              dragOverKey === 'sys-favorites'
                ? 'bg-[#0B72E7]/15 ring-1 ring-[#0B72E7] text-[#0B72E7]'
                : isSystemActive('favorites')
                  ? 'bg-[#E8F1FD] dark:bg-[#192B44] text-[#0B72E7] dark:text-[#58A6FF] font-medium'
                  : 'text-[#2C313A] dark:text-[#D3D7DF] hover:bg-[#EBEDF0] dark:hover:bg-[#25272C]'
            }`}
          >
            <Star className="w-4 h-4 shrink-0 text-[#D97706]" strokeWidth={1.85} />
            <span className="flex-1 text-left truncate">{tr('Избранное', 'Favorites')}</span>
            <span className="text-[11px] tabular-nums text-[#8B929E] dark:text-[#747B88]">{stats.favorites}</span>
          </button>

          <button
            type="button"
            onDragOver={(e) => handleDragOver(e, 'sys-trash')}
            onDragLeave={handleDragLeave}
            onDrop={(e) => handleDrop(e, { trash: true })}
            onClick={() => {
              onSelectScope('trash');
              onCloseMobile();
            }}
            className={`dk-nav-item w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-md text-[13px] transition-colors ${
              dragOverKey === 'sys-trash'
                ? 'bg-red-500/15 ring-1 ring-red-500 text-red-600'
                : isSystemActive('trash')
                  ? 'bg-[#E8F1FD] dark:bg-[#192B44] text-[#0B72E7] dark:text-[#58A6FF] font-medium'
                  : 'text-[#2C313A] dark:text-[#D3D7DF] hover:bg-[#EBEDF0] dark:hover:bg-[#25272C]'
            }`}
          >
            <Trash2 className="w-4 h-4 shrink-0" strokeWidth={1.85} />
            <span className="flex-1 text-left truncate">{tr('Корзина', 'Trash')}</span>
            <span className="text-[11px] tabular-nums text-[#8B929E] dark:text-[#747B88]">{stats.trash}</span>
          </button>

          {pinnedFilterItems.length > 0 && (
            <div className="pt-1 mt-1 border-t border-[#E6E8EC]/70 dark:border-[#2B2D32]/80 space-y-0.5">
              {pinnedFilterItems.map((f) => {
                const Icon = f.icon;
                const isActive = activeFilter === f.key;
                return (
                  <div
                    key={`pinned-${f.key}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      onSelectFilter(isActive ? '' : f.key);
                      onCloseMobile();
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectFilter(isActive ? '' : f.key);
                        onCloseMobile();
                      }
                    }}
                    className={`dk-nav-item group flex items-center gap-2.5 px-2.5 py-1.5 rounded-md text-[13px] cursor-pointer transition-colors ${
                      isActive
                        ? 'bg-[#E8F1FD] dark:bg-[#192B44] text-[#0B72E7] dark:text-[#58A6FF] font-medium'
                        : 'text-[#2C313A] dark:text-[#D3D7DF] hover:bg-[#EBEDF0] dark:hover:bg-[#25272C]'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0 opacity-80" strokeWidth={1.85} />
                    <span className="flex-1 text-left truncate">{f.label}</span>
                    <button
                      type="button"
                      title={tr('Открепить из верхней панели', 'Unpin from top')}
                      aria-label={tr('Открепить фильтр', 'Unpin filter')}
                      onClick={(e) => {
                        e.stopPropagation();
                        onTogglePinFilter(f.key);
                      }}
                      className="flex lg:hidden lg:group-hover:flex p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/10 text-[#8B929E] hover:text-[#181A1F] dark:hover:text-white shrink-0 cursor-pointer"
                    >
                      <PinOff className="w-3.5 h-3.5" />
                    </button>
                    <span className="inline-flex lg:group-hover:hidden items-center gap-2 shrink-0">
                      {typeof f.unreadCount === 'number' && f.unreadCount > 0 && (
                        <span
                          title={tr(`Новых релизов: ${f.unreadCount}`, `New releases: ${f.unreadCount}`)}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold tabular-nums text-[#0B72E7] dark:text-[#58A6FF]"
                        >
                          <span className="w-1.5 h-1.5 rounded-full bg-[#0B72E7] dark:bg-[#58A6FF]" />
                          {f.unreadCount}
                        </span>
                      )}
                      <span className="text-[11px] tabular-nums text-[#8B929E] dark:text-[#747B88]">
                        {f.count}
                      </span>
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </nav>

        {/* Collections Section */}
        <div>
          <div className="flex items-center justify-between px-2 mb-1">
            <button
              type="button"
              onClick={() => setCollectionsOpen((v) => !v)}
              className="flex items-center gap-1 text-[12px] font-semibold text-[#5F6672] dark:text-[#8E96A4] hover:text-[#181A1F] dark:hover:text-white transition-colors"
            >
              {collectionsOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
              <span>{tr('Коллекции', 'Collections')}</span>
            </button>
            <button
              type="button"
              onClick={() => onCreateCollection(null)}
              title={tr('Новая коллекция', 'New collection')}
              aria-label={tr('Создать коллекцию', 'Create collection')}
              className="w-6 h-6 rounded flex items-center justify-center text-[#5F6672] dark:text-[#8E96A4] hover:bg-[#EBEDF0] dark:hover:bg-[#25272C] hover:text-[#181A1F] dark:hover:text-white transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          {collectionsOpen && (
            <div className="space-y-0.5">
              {collections.length === 0 ? (
                <button
                  type="button"
                  onClick={() => onCreateCollection(null)}
                  className="w-full text-left px-3 py-2 text-[12px] text-[#8B929E] hover:text-[#0B72E7] transition-colors"
                >
                  {tr('Создать первую коллекцию', 'Create first collection')}
                </button>
              ) : (
                renderCollectionTree(null, 0)
              )}
            </div>
          )}
        </div>

        {/* Smart Filters Section */}
        <div>
          <button
            type="button"
            onClick={() => setFiltersOpen((v) => !v)}
            className="flex items-center gap-1 px-2 mb-1 text-[12px] font-semibold text-[#5F6672] dark:text-[#8E96A4] hover:text-[#181A1F] dark:hover:text-white transition-colors"
          >
            {filtersOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            <span>{tr('Фильтры', 'Filters')}</span>
          </button>

          {filtersOpen && (
            <div className="space-y-0.5">
              {smartFilters.map((f) => {
                const Icon = f.icon;
                const isActive = activeFilter === f.key;
                const isPinned = pinnedSet.has(f.key);
                return (
                  <div
                    key={f.key}
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      onSelectFilter(isActive ? '' : f.key);
                      onCloseMobile();
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectFilter(isActive ? '' : f.key);
                        onCloseMobile();
                      }
                    }}
                    className={`dk-nav-item group flex items-center gap-2.5 px-2.5 py-1.5 rounded-md text-[13px] cursor-pointer transition-colors ${
                      isActive
                        ? 'bg-[#E8F1FD] dark:bg-[#192B44] text-[#0B72E7] dark:text-[#58A6FF] font-medium'
                        : 'text-[#2C313A] dark:text-[#D3D7DF] hover:bg-[#EBEDF0] dark:hover:bg-[#25272C]'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0 opacity-75" strokeWidth={1.8} />
                    <span className="flex-1 text-left truncate">{f.label}</span>
                    <button
                      type="button"
                      title={
                        isPinned
                          ? tr('Открепить из верхней панели', 'Unpin from top')
                          : tr('Закрепить в верхней панели', 'Pin to top')
                      }
                      aria-label={
                        isPinned
                          ? tr('Открепить фильтр', 'Unpin filter')
                          : tr('Закрепить фильтр', 'Pin filter')
                      }
                      onClick={(e) => {
                        e.stopPropagation();
                        onTogglePinFilter(f.key);
                      }}
                      className={`flex lg:hidden lg:group-hover:flex p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/10 shrink-0 cursor-pointer ${
                        isPinned
                          ? 'text-[#0B72E7] dark:text-[#58A6FF]'
                          : 'text-[#8B929E] hover:text-[#181A1F] dark:hover:text-white'
                      }`}
                    >
                      {isPinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
                    </button>
                    <span className="inline-flex lg:group-hover:hidden items-center gap-1.5 shrink-0">
                      {isPinned && (
                        <Pin
                          className="w-3 h-3 text-[#0B72E7]/80 dark:text-[#58A6FF]/80"
                          aria-hidden="true"
                        />
                      )}
                      {typeof f.unreadCount === 'number' && f.unreadCount > 0 && (
                        <span
                          title={tr(`Новых релизов: ${f.unreadCount}`, `New releases: ${f.unreadCount}`)}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold tabular-nums text-[#0B72E7] dark:text-[#58A6FF]"
                        >
                          <span className="w-1.5 h-1.5 rounded-full bg-[#0B72E7] dark:bg-[#58A6FF]" />
                          {f.unreadCount}
                        </span>
                      )}
                      <span className="text-[11px] tabular-nums text-[#8B929E] dark:text-[#747B88]">
                        {f.count}
                      </span>
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Tags Section */}
        <div>
          <button
            type="button"
            onClick={() => setTagsOpen((v) => !v)}
            className="flex items-center gap-1 px-2 mb-1 text-[12px] font-semibold text-[#5F6672] dark:text-[#8E96A4] hover:text-[#181A1F] dark:hover:text-white transition-colors"
          >
            {tagsOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            <span>{tr('Теги', 'Tags')}</span>
            <span className="ml-1 text-[11px] font-normal tabular-nums text-[#8B929E]">({tags.length})</span>
          </button>

          {tagsOpen && (
            <div className="space-y-0.5">
              {tags.length === 0 ? (
                <p className="px-3 py-1.5 text-[12px] text-[#8B929E]">{tr('Тегов пока нет', 'No tags yet')}</p>
              ) : (
                tags.map((item) => {
                  const isActive = activeTag === item.tag;
                  return (
                    <div
                      key={item.tag}
                      onClick={() => {
                        onSelectTag(item.tag);
                        onCloseMobile();
                      }}
                      className={`dk-nav-item group flex items-center gap-2 px-2.5 py-1.5 rounded-md text-[13px] cursor-pointer transition-colors ${
                        isActive
                          ? 'bg-[#E8F1FD] dark:bg-[#192B44] text-[#0B72E7] dark:text-[#58A6FF] font-medium'
                          : 'text-[#2C313A] dark:text-[#D3D7DF] hover:bg-[#EBEDF0] dark:hover:bg-[#25272C]'
                      }`}
                    >
                      <Hash className="w-3.5 h-3.5 shrink-0 text-[#8B929E]" />
                      <span className="flex-1 truncate">{item.tag}</span>
                      <button
                        type="button"
                        title={tr('Удалить тег', 'Delete tag')}
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteTag(item.tag);
                        }}
                        className="hidden group-hover:flex p-0.5 rounded hover:bg-red-500/15 text-[#8B929E] hover:text-red-500"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                      <span className="text-[11px] tabular-nums text-[#8B929E] dark:text-[#747B88] group-hover:hidden">
                        {item.count}
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>
    </aside>
  );

  return (
    <>
      {/* Desktop persistent sidebar */}
      {desktopOpen && <div className="hidden lg:block h-full shrink-0">{sidebarContent}</div>}

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/40"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full">{sidebarContent}</div>
        </div>
      )}
    </>
  );
});
