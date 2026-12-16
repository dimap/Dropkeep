import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  CheckSquare,
  ChevronDown,
  Layers,
  Link2,
  ListChecks,
  Loader2,
  Menu,
  PanelLeftOpen,
  Plus,
  Search,
  Sparkles,
  Square,
  StickyNote,
  X,
} from 'lucide-react';
import { useI18n, type Lang } from '../i18n';
import type { DisplayFields, SortMode, ViewMode } from '../types';
import type { AddModalMode } from './AddBookmarkModal';
import { ViewSettingsMenu } from './ViewSettingsMenu';

interface TopBarProps {
  title: string;
  count: number;
  selectedCount: number;
  search: string;
  aiConfigured: boolean;
  smartSearchMode: boolean;
  smartSearchLoading: boolean;
  viewMode: ViewMode;
  displayFields: DisplayFields;
  sortMode: SortMode;
  columnCount: number;
  isCustomViewForContext?: boolean;
  onSearchChange: (val: string) => void;
  onToggleSmartSearch: () => void;
  onRunSmartSearch: () => void;
  onViewModeChange: (mode: ViewMode) => void;
  onToggleDisplayField: (field: keyof DisplayFields) => void;
  onSortModeChange: (sort: SortMode) => void;
  onColumnCountChange: (cols: number) => void;
  onResetContextView?: () => void;
  onToggleSelectAll: () => void;
  onOpenAddModal: (mode?: AddModalMode) => void;
  onOpenMobileSidebar: () => void;
  desktopSidebarOpen: boolean;
  onOpenDesktopSidebar: () => void;
}

export const SORT_LABELS: Record<SortMode, string> = {
  newest: 'Сначала новые',
  oldest: 'Сначала старые',
  title_asc: 'По названию (А–Я)',
  title_desc: 'По названию (Я–А)',
  domain: 'По домену',
};

export const SORT_LABELS_EN: Record<SortMode, string> = {
  newest: 'Newest first',
  oldest: 'Oldest first',
  title_asc: 'Title (A–Z)',
  title_desc: 'Title (Z–A)',
  domain: 'By domain',
};

export function getSortLabel(sort: SortMode, lang: Lang): string {
  return lang === 'en' ? SORT_LABELS_EN[sort] : SORT_LABELS[sort];
}

const SEARCH_HINTS = [
  { token: 'is:favorite', descRu: 'Только избранное', descEn: 'Favorites only' },
  { token: 'is:github', descRu: 'Репозитории GitHub', descEn: 'GitHub repositories' },
  { token: 'type:note', descRu: 'Только заметки', descEn: 'Notes only' },
  { token: 'type:todo', descRu: 'Только списки задач', descEn: 'To-do lists only' },
  { token: 'type:article', descRu: 'Только статьи', descEn: 'Articles only' },
  { token: 'type:video', descRu: 'Только видео', descEn: 'Videos only' },
  { token: 'is:offline', descRu: 'Сохранённые оффлайн-копии', descEn: 'Saved offline copies' },
  { token: 'is:untagged', descRu: 'Без тегов', descEn: 'Untagged bookmarks' },
  { token: 'domain:github.com', descRu: 'Поиск по сайту', descEn: 'Filter by domain' },
];

function matchesOperatorHintPrefix(token: string, query: string): boolean {
  const lower = token.toLowerCase();
  const colonIdx = lower.indexOf(':');
  const ns = colonIdx !== -1 ? lower.slice(0, colonIdx) : lower;
  // Require 2+ chars for "is" and 3+ chars for "type"/"domain" so words like "docker" or "table" don't trigger hints
  const minPrefixLen = ns.length <= 2 ? 2 : 3;
  if (query.length < minPrefixLen) return false;
  if (lower.startsWith(query)) return true;
  if (colonIdx !== -1 && query.startsWith(`${ns}:`)) {
    return ns === 'domain' || lower.startsWith(query);
  }
  return false;
}

export function TopBar({
  title,
  count,
  selectedCount,
  search,
  aiConfigured,
  smartSearchMode,
  smartSearchLoading,
  viewMode,
  displayFields,
  sortMode,
  columnCount,
  isCustomViewForContext = false,
  onSearchChange,
  onToggleSmartSearch,
  onRunSmartSearch,
  onViewModeChange,
  onToggleDisplayField,
  onSortModeChange,
  onColumnCountChange,
  onResetContextView,
  onToggleSelectAll,
  onOpenAddModal,
  onOpenMobileSidebar,
  desktopSidebarOpen,
  onOpenDesktopSidebar,
}: TopBarProps) {
  const { lang, tr } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);
  const addMenuRef = useRef<HTMLDivElement>(null);
  const [searchFocused, setSearchFocused] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);

  // Cmd/Ctrl + K shortcut to focus search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
      }
      if (e.key === 'Escape') {
        setAddMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (!addMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (addMenuRef.current && !addMenuRef.current.contains(e.target as Node)) {
        setAddMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [addMenuOpen]);

  const trimmedSearch = search.trim();
  const endsWithSpace = /\s$/.test(search);
  const rawActiveToken = trimmedSearch && !endsWithSpace ? (search.split(/\s+/).pop() || '') : '';
  const isNegatedToken = rawActiveToken.startsWith('-') && rawActiveToken.length > 1;
  const activeOperatorQuery = (isNegatedToken ? rawActiveToken.slice(1) : rawActiveToken).toLowerCase();

  const matchingSearchHints = useMemo(() => {
    if (!trimmedSearch) return SEARCH_HINTS;
    if (!activeOperatorQuery) return [];
    return SEARCH_HINTS.filter((hint) => matchesOperatorHintPrefix(hint.token, activeOperatorQuery));
  }, [trimmedSearch, activeOperatorQuery]);

  const showSearchPopover =
    searchFocused &&
    (smartSearchMode
      ? !trimmedSearch
      : !trimmedSearch || matchingSearchHints.length > 0);

  const applySearchHint = (token: string) => {
    const resolved = isNegatedToken ? `-${token}` : token;
    let next: string;
    if (!trimmedSearch) {
      next = `${resolved} `;
    } else if (!endsWithSpace && activeOperatorQuery) {
      next = search.replace(/\S+$/, `${resolved} `);
    } else {
      next = `${trimmedSearch} ${resolved} `;
    }
    onSearchChange(next);
    inputRef.current?.focus();
  };

  return (
    <header className="relative h-[54px] px-4 lg:px-6 flex items-center justify-between gap-3 lg:gap-4 border-b border-[#E6E8EC] dark:border-[#2B2D32] bg-white dark:bg-[#202124] shrink-0 z-30">
      {/* Left: Mobile + Desktop Sidebar toggles + Section Title */}
      <div className="flex items-center gap-2 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileSidebar}
          aria-label={tr('Открыть боковую панель', 'Open sidebar')}
          className="lg:hidden w-9 h-9 rounded-md flex items-center justify-center text-[#5F6672] dark:text-[#A1A7B3] hover:bg-[#F3F4F6] dark:hover:bg-[#2B2D32] shrink-0"
        >
          <Menu className="w-5 h-5" />
        </button>

        {!desktopSidebarOpen && (
          <button
            type="button"
            onClick={onOpenDesktopSidebar}
            title={tr('Показать левое меню', 'Show sidebar')}
            aria-label={tr('Показать левое меню', 'Show sidebar')}
            className="hidden lg:flex w-9 h-9 rounded-md items-center justify-center text-[#5F6672] dark:text-[#A1A7B3] hover:bg-[#F3F4F6] dark:hover:bg-[#2B2D32] hover:text-[#181A1F] dark:hover:text-white shrink-0 cursor-pointer"
          >
            <PanelLeftOpen className="w-5 h-5" />
          </button>
        )}

        <h1 className="text-[15px] font-semibold tracking-[-0.01em] text-[#181A1F] dark:text-[#F1F3F5] truncate">
          {title}
        </h1>
        <span className="text-[12px] tabular-nums text-[#8B929E] dark:text-[#747B88] whitespace-nowrap shrink-0">
          {count}
        </span>

        {count > 0 && (
          <button
            type="button"
            onClick={onToggleSelectAll}
            title={
              selectedCount > 0 && selectedCount === count
                ? tr('Снять выделение со всех закладок', 'Deselect all bookmarks')
                : tr(`Выбрать все отображаемые закладки (${count})`, `Select all visible bookmarks (${count})`)
            }
            aria-label={
              selectedCount > 0 && selectedCount === count
                ? tr('Снять выделение', 'Clear selection')
                : tr('Выбрать все отображаемые закладки', 'Select all visible bookmarks')
            }
            className={`h-7 px-2 rounded-md text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              selectedCount > 0 && selectedCount === count
                ? 'bg-[#EDF4FE] dark:bg-[#192B44] text-[#0B72E7] dark:text-[#60A5FA]'
                : 'text-[#5F6672] dark:text-[#9CA3AF] hover:bg-[#F3F4F6] dark:hover:bg-[#2B2D32] hover:text-[#181A1F] dark:hover:text-white'
            }`}
          >
            {selectedCount > 0 && selectedCount === count ? (
              <CheckSquare className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <Square className="w-3.5 h-3.5 shrink-0" />
            )}
            <span className="hidden xl:inline">
              {selectedCount > 0 && selectedCount === count
                ? tr('Снять выбор', 'Clear')
                : tr('Выбрать все', 'Select all')}
            </span>
          </button>
        )}
      </div>

      {/* Center: Integrated Search Bar (+ optional AI Smart Search when AI is configured) */}
      <div className="relative flex-1 max-w-[460px] hidden sm:block">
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
          ref={inputRef}
          type="text"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && smartSearchMode && aiConfigured && search.trim().length >= 2) {
              e.preventDefault();
              setSearchFocused(false);
              onRunSmartSearch();
            }
          }}
          onFocus={() => setSearchFocused(true)}
          onBlur={() => setTimeout(() => setSearchFocused(false), 160)}
          placeholder={
            smartSearchMode && aiConfigured
              ? tr('Умный поиск по смыслу... Нажмите Enter', 'AI semantic search... Press Enter')
              : tr('Поиск закладок, заметок, #тегов, is:offline...', 'Search bookmarks, notes, #tags, is:offline...')
          }
          className={`w-full h-9 pl-9 ${
            aiConfigured ? 'pr-24' : 'pr-14'
          } rounded-lg text-[13px] bg-[#F4F5F7] dark:bg-[#2A2C31] text-[#181A1F] dark:text-[#F1F3F5] placeholder:text-[#8B929E] border ${
            smartSearchMode && aiConfigured
              ? 'border-[#0B72E7]/60 bg-white dark:bg-[#202124]'
              : 'border-transparent focus:border-[#0B72E7] focus:bg-white dark:focus:bg-[#202124]'
          } focus:outline-none transition-colors`}
        />

        <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
          {search ? (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label={tr('Очистить поиск', 'Clear search')}
              className="p-1 rounded text-[#8B929E] hover:text-[#181A1F] dark:hover:text-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          ) : (
            !aiConfigured && (
              <kbd className="px-1 text-[11px] font-mono text-[#8B929E] pointer-events-none">
                ⌘K
              </kbd>
            )
          )}

          {aiConfigured && (
            <button
              type="button"
              disabled={smartSearchLoading}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                if (smartSearchMode && search.trim().length >= 2) {
                  onRunSmartSearch();
                } else {
                  onToggleSmartSearch();
                  inputRef.current?.focus();
                }
              }}
              title={
                smartSearchMode
                  ? search.trim().length >= 2
                    ? tr('Искать по смыслу (Enter)', 'Run semantic search (Enter)')
                    : tr('Выключить умный поиск ИИ', 'Disable AI smart search')
                  : tr('Включить умный поиск по смыслу с ИИ', 'Enable AI semantic search')
              }
              className={`h-6 px-2 rounded-md text-[11.5px] font-medium inline-flex items-center gap-1 transition-colors whitespace-nowrap ${
                smartSearchMode
                  ? 'bg-[#0B72E7] text-white hover:bg-[#0960C5]'
                  : 'text-[#5F6672] dark:text-[#A1A7B3] hover:text-[#0B72E7] dark:hover:text-[#58A6FF] hover:bg-white/80 dark:hover:bg-[#353840]'
              }`}
            >
              <Sparkles className="w-3 h-3" />
              <span>
                {smartSearchMode && search.trim().length >= 2
                  ? tr('Найти', 'Search')
                  : tr('ИИ', 'AI')}
              </span>
            </button>
          )}
        </div>

        {/* Raindrop-style search operators popover (shown on empty focus or while typing an operator prefix) */}
        {showSearchPopover && (
          <div className="absolute left-0 right-0 top-[calc(100%+6px)] rounded-lg bg-white dark:bg-[#26282C] border border-[#E6E8EC] dark:border-[#34373E] shadow-lg py-2 px-2 z-30">
            {aiConfigured && !trimmedSearch && (
              <div className="pb-1.5 mb-1.5 border-b border-[#ECEEF2] dark:border-[#34373E]">
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    if (smartSearchMode && search.trim().length >= 2) {
                      setSearchFocused(false);
                      onRunSmartSearch();
                    } else {
                      onToggleSmartSearch();
                    }
                  }}
                  className="w-full flex items-center justify-between px-2 py-1.5 rounded-md text-[12px] hover:bg-[#EDF4FE] dark:hover:bg-[#192B44] text-left transition-colors"
                >
                  <span className="inline-flex items-center gap-1.5 font-medium text-[#0B72E7] dark:text-[#58A6FF]">
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>
                      {smartSearchMode
                        ? tr('Умный поиск ИИ активен (нажмите Enter)', 'AI smart search active (press Enter)')
                        : tr('Переключить на умный поиск ИИ', 'Switch to AI smart search')}
                    </span>
                  </span>
                  <span className="text-[11px] text-[#8B929E]">
                    {smartSearchMode ? tr('Выкл', 'Off') : tr('По смыслу', 'Semantic')}
                  </span>
                </button>
              </div>
            )}

            {!smartSearchMode && matchingSearchHints.length > 0 && (
              <>
                <div className="px-2 pb-1.5 text-[11px] font-medium text-[#8B929E]">
                  {tr('Операторы быстрого поиска', 'Quick search operators')}
                </div>
                <div className="space-y-0.5">
                  {matchingSearchHints.map((hint) => (
                    <button
                      key={hint.token}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        applySearchHint(hint.token);
                      }}
                      className="w-full flex items-center justify-between px-2 py-1.5 rounded-md text-[12px] hover:bg-[#F4F5F7] dark:hover:bg-[#32353B] text-left transition-colors"
                    >
                      <span className="font-mono text-[#0B72E7] dark:text-[#58A6FF]">
                        {isNegatedToken ? `-${hint.token}` : hint.token}
                      </span>
                      <span className="text-[#5F6672] dark:text-[#A1A7B3]">
                        {lang === 'en' ? hint.descEn : hint.descRu}
                      </span>
                    </button>
                  ))}
                </div>
              </>
            )}

            {smartSearchMode && aiConfigured && !trimmedSearch && (
              <div className="px-2 py-1 text-[11.5px] text-[#5F6672] dark:text-[#A1A7B3] leading-relaxed">
                {tr(
                  'Опишите своими словами, что ищете — например: «статья про бэкапы Docker» или «настройка HTTPS без проброса портов», и нажмите Enter.',
                  'Describe what you are looking for in your own words — e.g. "article about Docker backups" or "HTTPS setup without port forwarding" — then press Enter.'
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Right: Sort + Unified Raindrop View Menu + Primary Add CTA */}
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        {/* Sort Dropdown */}
        <div className="relative hidden md:block">
          <button
            type="button"
            onClick={() => setSortOpen((v) => !v)}
            onBlur={() => setTimeout(() => setSortOpen(false), 150)}
            className="h-9 px-2.5 rounded-lg flex items-center gap-1.5 text-[12.5px] font-medium text-[#5F6672] dark:text-[#C4C9D4] hover:bg-[#F3F4F6] dark:hover:bg-[#2B2D32] hover:text-[#181A1F] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowUpDown className="w-3.5 h-3.5" />
            <span>{getSortLabel(sortMode, lang)}</span>
          </button>

          {sortOpen && (
            <div className="absolute right-0 top-[calc(100%+4px)] w-48 rounded-lg bg-white dark:bg-[#26282C] border border-[#E6E8EC] dark:border-[#34373E] shadow-lg py-1 z-30">
              {(Object.keys(SORT_LABELS) as SortMode[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onSortModeChange(key);
                    setSortOpen(false);
                  }}
                  className={`w-full text-left px-3 py-1.5 text-[13px] transition-colors ${
                    sortMode === key
                      ? 'text-[#0B72E7] dark:text-[#58A6FF] bg-[#EDF4FE] dark:bg-[#192B44] font-medium'
                      : 'text-[#2C313A] dark:text-[#D3D7DF] hover:bg-[#F4F5F7] dark:hover:bg-[#32353B]'
                  }`}
                >
                  {getSortLabel(key, lang)}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Unified Raindrop-style View / Fields / Columns Menu (Desktop & Tablet) */}
        <div className="hidden sm:block">
          <ViewSettingsMenu
            viewMode={viewMode}
            displayFields={displayFields}
            columnCount={columnCount}
            contextLabel={title}
            isCustomForContext={isCustomViewForContext}
            onViewModeChange={onViewModeChange}
            onToggleField={onToggleDisplayField}
            onColumnCountChange={onColumnCountChange}
            onResetContextView={onResetContextView}
          />
        </div>

        {/* Primary Add Split CTA with Note & To-Do List menu */}
        <div ref={addMenuRef} className="relative flex items-center shrink-0">
          <button
            type="button"
            onClick={() => {
              setAddMenuOpen(false);
              onOpenAddModal('single');
            }}
            className="h-9 pl-3 pr-2.5 sm:pl-3.5 sm:pr-3 rounded-l-lg bg-[#0B72E7] hover:bg-[#0960C5] active:bg-[#0852A8] text-white text-[13px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-4 h-4" strokeWidth={2.2} />
            <span>{tr('Добавить', 'Add')}</span>
          </button>
          <button
            type="button"
            onClick={() => setAddMenuOpen((v) => !v)}
            aria-label={tr('Выбрать тип добавления', 'Choose item type')}
            aria-expanded={addMenuOpen}
            className="h-9 w-7 rounded-r-lg bg-[#0B72E7] hover:bg-[#0960C5] active:bg-[#0852A8] border-l border-white/20 text-white flex items-center justify-center transition-colors cursor-pointer"
          >
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${addMenuOpen ? 'rotate-180' : ''}`} />
          </button>

          {addMenuOpen && (
            <div className="absolute right-0 top-[calc(100%+6px)] w-56 rounded-lg bg-white dark:bg-[#26282C] border border-[#E6E8EC] dark:border-[#34373E] shadow-xl py-1.5 z-30">
              <button
                type="button"
                onClick={() => {
                  setAddMenuOpen(false);
                  onOpenAddModal('single');
                }}
                className="w-full px-3 py-2 flex items-center gap-2.5 text-left hover:bg-[#F4F5F7] dark:hover:bg-[#32353B] transition-colors cursor-pointer"
              >
                <Link2 className="w-4 h-4 text-[#0B72E7] dark:text-[#58A6FF] shrink-0" />
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-[#181A1F] dark:text-[#F1F3F5]">
                    {tr('Закладку', 'Bookmark')}
                  </div>
                  <div className="text-[11px] text-[#7A828F] dark:text-[#8E96A4]">
                    {tr('Сохранить ссылку или статью', 'Save a link or article')}
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setAddMenuOpen(false);
                  onOpenAddModal('note');
                }}
                className="w-full px-3 py-2 flex items-center gap-2.5 text-left hover:bg-[#F4F5F7] dark:hover:bg-[#32353B] transition-colors cursor-pointer"
              >
                <StickyNote className="w-4 h-4 text-[#D97706] dark:text-[#FBBF24] shrink-0" />
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-[#181A1F] dark:text-[#F1F3F5]">
                    {tr('Заметку', 'Note')}
                  </div>
                  <div className="text-[11px] text-[#7A828F] dark:text-[#8E96A4]">
                    {tr('Текст, цвет фона и теги', 'Text, card color, and tags')}
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setAddMenuOpen(false);
                  onOpenAddModal('todo');
                }}
                className="w-full px-3 py-2 flex items-center gap-2.5 text-left hover:bg-[#F4F5F7] dark:hover:bg-[#32353B] transition-colors cursor-pointer"
              >
                <ListChecks className="w-4 h-4 text-[#16A34A] dark:text-[#4ADE80] shrink-0" />
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-[#181A1F] dark:text-[#F1F3F5]">
                    {tr('Список задач', 'To-do list')}
                  </div>
                  <div className="text-[11px] text-[#7A828F] dark:text-[#8E96A4]">
                    {tr('Прогресс в % и приоритет', 'Completion progress & priority')}
                  </div>
                </div>
              </button>

              <div className="my-1 border-t border-[#ECEEF2] dark:border-[#34373E]" />

              <button
                type="button"
                onClick={() => {
                  setAddMenuOpen(false);
                  onOpenAddModal('batch');
                }}
                className="w-full px-3 py-2 flex items-center gap-2.5 text-left hover:bg-[#F4F5F7] dark:hover:bg-[#32353B] transition-colors cursor-pointer"
              >
                <Layers className="w-4 h-4 text-[#5F6672] dark:text-[#A1A7B3] shrink-0" />
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-[#181A1F] dark:text-[#F1F3F5]">
                    {tr('Несколько ссылок', 'Multiple links')}
                  </div>
                  <div className="text-[11px] text-[#7A828F] dark:text-[#8E96A4]">
                    {tr('Добавить списком по одной в строке', 'Add one URL per line')}
                  </div>
                </div>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
