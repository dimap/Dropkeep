import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileCheck2,
  FileDown,
  FileText,
  Folder,
  Globe,
  Highlighter,
  History,
  Image as ImageIcon,
  ListChecks,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Server,
  Sparkles,
  Star,
  StickyNote,
  Trash2,
  X,
  XCircle,
  Youtube,
} from 'lucide-react';
import { api } from '../api';
import type {
  AiSummaryData,
  Bookmark,
  BookmarkType,
  CardColor,
  Collection,
  FallbackCoverStyle,
  HighlightColor,
  LinkCheckData,
  TagCount,
  TodoItem,
  TodoPriority,
} from '../types';
import {
  formatBytes,
  formatShortDate,
  getProxyOpenUrl,
  getWaybackMachineUrl,
  isSafeExternalHref,
  isYouTubeUrl,
} from '../utils/icons';
import {
  formatTodoItemsForAi,
  getCardColorOption,
  getTodoSummary,
  TODO_PRIORITY_META,
} from '../utils/notes';
import { BookmarkCover } from './BookmarkCover';
import { NoteImagePicker } from './NoteImagePicker';
import { PanelResizeHandle, useIsDesktopViewport } from './PanelResizeHandle';
import { CardColorPicker, TodoItemsEditor } from './TodoItemsEditor';
import { useI18n } from '../i18n';

interface InspectorPanelProps {
  bookmark: Bookmark;
  collections: Collection[];
  allTags: TagCount[];
  aiConfigured: boolean;
  scraperProxyConfigured?: boolean;
  savingPdf: boolean;
  fallbackCoverStyle?: FallbackCoverStyle;
  mode?: 'preview' | 'edit';
  onModeChange?: (mode: 'preview' | 'edit') => void;
  onClose: () => void;
  onUpdated: (bookmark: Bookmark) => void;
  onUpdateTodoItems?: (bookmark: Bookmark, items: TodoItem[]) => void;
  onClickTag?: (tag: string) => void;
  onOpenPdf: (bookmark: Bookmark) => void;
  onSaveOfflinePdf: (bookmark: Bookmark) => Promise<void>;
  onDeleteOfflinePdf: (bookmark: Bookmark) => Promise<void>;
  onTrash: (bookmark: Bookmark) => void;
  onRestore: (bookmark: Bookmark) => void;
  onDeletePermanent: (bookmark: Bookmark) => void;
  onOpenYouTube?: (bookmark: Bookmark) => void;
  panelWidth?: number;
  minPanelWidth?: number;
  maxPanelWidth?: number;
  onResizePanel?: (nextWidth: number) => void;
  onResetPanelWidth?: () => void;
}

function parseSavedSummary(raw: string): AiSummaryData | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed) as Partial<AiSummaryData>;
    if (parsed && typeof parsed === 'object' && (parsed.tldr || (Array.isArray(parsed.bullets) && parsed.bullets.length > 0))) {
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

function parseLinkCheck(raw: string): LinkCheckData | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed) as Partial<LinkCheckData>;
    if (parsed && typeof parsed === 'object' && parsed.local && parsed.external) {
      return parsed as LinkCheckData;
    }
  } catch {
    return null;
  }
  return null;
}

const HIGHLIGHT_STYLES: Record<HighlightColor, { bg: string; dot: string; label: string; labelEn: string }> = {
  yellow: {
    bg: 'bg-[#FEF9C3]/70 dark:bg-[#713F12]/30 border-[#FDE047]/60 dark:border-[#854D0E]',
    dot: 'bg-[#EAB308]',
    label: 'Жёлтый',
    labelEn: 'Yellow',
  },
  blue: {
    bg: 'bg-[#DBEAFE]/70 dark:bg-[#1E3A8A]/30 border-[#93C5FD]/60 dark:border-[#1D4ED8]',
    dot: 'bg-[#3B82F6]',
    label: 'Синий',
    labelEn: 'Blue',
  },
  pink: {
    bg: 'bg-[#FCE7F3]/70 dark:bg-[#831843]/30 border-[#F9A8D4]/60 dark:border-[#9D174D]',
    dot: 'bg-[#EC4899]',
    label: 'Розовый',
    labelEn: 'Pink',
  },
  green: {
    bg: 'bg-[#DCFCE7]/70 dark:bg-[#14532D]/30 border-[#86EFAC]/60 dark:border-[#15803D]',
    dot: 'bg-[#22C55E]',
    label: 'Зелёный',
    labelEn: 'Green',
  },
};

export function InspectorPanel({
  bookmark,
  collections,
  allTags,
  aiConfigured,
  scraperProxyConfigured = false,
  savingPdf,
  fallbackCoverStyle = 'minimal',
  mode = 'edit',
  onModeChange,
  onClose,
  onUpdated,
  onUpdateTodoItems,
  onClickTag,
  onOpenPdf,
  onSaveOfflinePdf,
  onDeleteOfflinePdf,
  onTrash,
  onRestore,
  onDeletePermanent,
  onOpenYouTube,
  panelWidth = 400,
  minPanelWidth = 360,
  maxPanelWidth = 820,
  onResizePanel,
  onResetPanelWidth,
}: InspectorPanelProps) {
  const { isEn, tr } = useI18n();
  const isDesktop = useIsDesktopViewport(1024);
  const asideRef = useRef<HTMLElement>(null);
  const [tab, setTab] = useState<'edit' | 'reader'>('edit');
  const [title, setTitle] = useState(bookmark.title);
  const [excerpt, setExcerpt] = useState(bookmark.excerpt);
  const [note, setNote] = useState(bookmark.note);
  const [url, setUrl] = useState(bookmark.url);
  const [cover, setCover] = useState(bookmark.cover);
  const [type, setType] = useState<BookmarkType>(bookmark.type);
  const [cardColor, setCardColor] = useState<CardColor>(bookmark.card_color || '');
  const [todoItems, setTodoItems] = useState<TodoItem[]>(bookmark.todo_items || []);
  const [collectionId, setCollectionId] = useState<string>(bookmark.collection_id || '');
  const [tags, setTags] = useState<string[]>(bookmark.tags);
  const [tagInput, setTagInput] = useState('');
  const [readerContent, setReaderContent] = useState(bookmark.reader_content);
  const [aiSummaryRaw, setAiSummaryRaw] = useState(bookmark.ai_summary);

  const isNote = type === 'note';
  const isTodo = type === 'todo';
  const isLocalItem = isNote || isTodo;
  const isPreviewMode = isLocalItem && mode === 'preview';
  const previewColorOpt = getCardColorOption(bookmark.card_color);
  const previewCollectionTitle = useMemo(
    () =>
      bookmark.collection_id
        ? collections.find((c) => c.id === bookmark.collection_id)?.title || null
        : null,
    [bookmark.collection_id, collections]
  );
  const previewTodoSummary = useMemo(
    () => (isTodo ? getTodoSummary(bookmark.todo_items || []) : null),
    [isTodo, bookmark.todo_items]
  );

  const [saving, setSaving] = useState(false);
  const [savedFeedback, setSavedFeedback] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshingCover, setRefreshingCover] = useState(false);
  const [checkingLink, setCheckingLink] = useState(false);
  const [aiBusy, setAiBusy] = useState<null | 'all' | 'tags' | 'excerpt' | 'collection' | 'summary'>(null);
  const [aiNote, setAiNote] = useState('');
  const [summaryCopied, setSummaryCopied] = useState(false);
  const [summarySavedToNote, setSummarySavedToNote] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');

  const savedSummary = useMemo(() => parseSavedSummary(aiSummaryRaw), [aiSummaryRaw]);
  const linkCheckData = useMemo(() => parseLinkCheck(bookmark.link_check), [bookmark.link_check]);

  // Highlight composer
  const [hlText, setHlText] = useState('');
  const [hlNote, setHlNote] = useState('');
  const [hlColor, setHlColor] = useState<HighlightColor>('yellow');
  const [addingHl, setAddingHl] = useState(false);
  const [quickTodoText, setQuickTodoText] = useState('');
  const [quickTodoPriority, setQuickTodoPriority] = useState<TodoPriority>('medium');

  const prevBookmarkIdRef = useRef<string | null>(null);
  const prevBookmarkRef = useRef<Bookmark | null>(null);

  useEffect(() => {
    const isDifferentBookmark = prevBookmarkIdRef.current !== bookmark.id;
    const prev = prevBookmarkRef.current;
    prevBookmarkIdRef.current = bookmark.id;
    prevBookmarkRef.current = bookmark;

    if (isDifferentBookmark) {
      setTitle(bookmark.title);
      setExcerpt(bookmark.excerpt);
      setNote(bookmark.note);
      setUrl(bookmark.url);
      setCover(bookmark.cover);
      setType(bookmark.type);
      setCardColor(bookmark.card_color || '');
      setTodoItems(bookmark.todo_items || []);
      setCollectionId(bookmark.collection_id || '');
      setTags(bookmark.tags);
      setReaderContent(bookmark.reader_content);
      setAiSummaryRaw(bookmark.ai_summary);
      if (bookmark.type === 'note' || bookmark.type === 'todo') {
        setTab('edit');
      }
      setTagInput('');
      setQuickTodoText('');
      setQuickTodoPriority('medium');
      setError('');
      setAiNote('');
      setSummaryCopied(false);
      setSummarySavedToNote(false);
      setSavedFeedback(false);
      return;
    }

    // Same bookmark updated (e.g. cover refresh, link check, PDF snapshot, AI summary, favorite):
    // Only sync fields that actually changed on the server so unsaved edits/AI suggestions are never wiped.
    if (prev) {
      if (bookmark.cover !== prev.cover) setCover(bookmark.cover);
      if (bookmark.ai_summary !== prev.ai_summary) setAiSummaryRaw(bookmark.ai_summary);
      if (bookmark.reader_content && bookmark.reader_content !== prev.reader_content) {
        setReaderContent(bookmark.reader_content);
      }
      if (bookmark.todo_items !== prev.todo_items && isTodo) {
        setTodoItems(bookmark.todo_items || []);
      }
    }
  }, [bookmark, isTodo]);

  // Close preview popup on Escape key
  useEffect(() => {
    if (!isPreviewMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isPreviewMode, onClose]);

  // Hydrate full reader_content & ai_summary lazily so list API stays tiny & instant
  useEffect(() => {
    if (bookmark.type === 'note' || bookmark.type === 'todo') return;
    let cancelled = false;
    api
      .getBookmark(bookmark.id)
      .then((full) => {
        if (cancelled) return;
        setReaderContent(full.reader_content);
        setAiSummaryRaw(full.ai_summary);
      })
      .catch(() => {
        // ignore background hydration failure
      });
    return () => {
      cancelled = true;
    };
  }, [bookmark.id, bookmark.type]);

  const addTagValue = (raw: string) => {
    const clean = raw.trim().toLowerCase().replace(/^#/, '');
    if (clean && !tags.includes(clean)) {
      setTags((prev) => [...prev, clean]);
    }
    setTagInput('');
  };

  const handleSave = async () => {
    setSaving(true);
    setError('');
    try {
      const updated = await api.updateBookmark(bookmark.id, {
        title,
        excerpt,
        note,
        url: isLocalItem ? '' : url,
        cover: isTodo ? '' : cover,
        type,
        card_color: cardColor,
        todo_items: isTodo ? todoItems.filter((item) => item.text.trim().length > 0) : [],
        collection_id: collectionId || null,
        tags,
      });
      onUpdated(updated);
      setSavedFeedback(true);
      setTimeout(() => setSavedFeedback(false), 1600);
    } catch (err) {
      setError(err instanceof Error ? err.message : tr('Не удалось сохранить изменения', 'Failed to save changes'));
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePreviewTodo = (itemId: string) => {
    if (!isTodo || bookmark.is_trashed) return;
    const current = bookmark.todo_items || [];
    const next = current.map((item) =>
      item.id === itemId ? { ...item, progress: item.progress >= 100 ? 0 : 100 } : item
    );
    if (onUpdateTodoItems) {
      onUpdateTodoItems(bookmark, next);
    } else {
      api
        .updateBookmark(bookmark.id, { todo_items: next })
        .then(onUpdated)
        .catch(() => {});
    }
  };

  const handleQuickAddPreviewTodo = () => {
    const cleanText = quickTodoText.replace(/\s+/g, ' ').trim().slice(0, 400);
    if (!isTodo || bookmark.is_trashed || !cleanText) return;
    const nextItem: TodoItem = {
      id:
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `todo-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      text: cleanText,
      progress: 0,
      priority: quickTodoPriority,
    };
    const next = [...(bookmark.todo_items || []), nextItem];
    setQuickTodoText('');
    if (onUpdateTodoItems) {
      onUpdateTodoItems(bookmark, next);
    } else {
      api
        .updateBookmark(bookmark.id, { todo_items: next })
        .then(onUpdated)
        .catch(() => {});
    }
  };

  const handleRefreshMetadata = async () => {
    if (isLocalItem) return;
    setRefreshing(true);
    setError('');
    try {
      const updated = await api.refreshBookmark(bookmark.id);
      setTitle(updated.title);
      setExcerpt(updated.excerpt);
      setCover(updated.cover);
      setType(updated.type);
      setReaderContent(updated.reader_content);
      onUpdated(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : tr('Не удалось обновить данные со страницы', 'Failed to refresh page metadata'));
    } finally {
      setRefreshing(false);
    }
  };

  const handleRefreshCoverOnly = async () => {
    if (isLocalItem || !bookmark.url) return;
    setRefreshingCover(true);
    setError('');
    try {
      const updated = await api.refreshBookmarkCover(bookmark.id);
      setCover(updated.cover);
      onUpdated(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : tr('Не удалось обновить превью', 'Failed to refresh preview cover'));
    } finally {
      setRefreshingCover(false);
    }
  };

  const handleCheckLink = async () => {
    if (isLocalItem || !bookmark.url) return;
    setCheckingLink(true);
    setError('');
    try {
      const res = await api.checkBookmarkLink(bookmark.id);
      onUpdated(res.bookmark);
    } catch (err) {
      setError(err instanceof Error ? err.message : tr('Не удалось проверить доступность ссылки', 'Failed to check link availability'));
    } finally {
      setCheckingLink(false);
    }
  };

  const runAiSuggest = async (modeType: 'all' | 'tags' | 'excerpt' | 'collection') => {
    setError('');
    setAiNote('');

    const fields =
      modeType === 'all'
        ? {
            excerpt: !isNote && !excerpt.trim(),
            collection: !collectionId,
            tags: tags.length === 0,
          }
        : {
            excerpt: !isNote && modeType === 'excerpt',
            collection: modeType === 'collection',
            tags: modeType === 'tags',
          };

    if (!fields.excerpt && !fields.collection && !fields.tags) {
      setAiNote(
        tr(
          'Описание, коллекция и теги уже заполнены — обновите нужное поле отдельной кнопкой',
          'Description, collection, and tags are already filled — use individual buttons to regenerate a field'
        )
      );
      return;
    }

    setAiBusy(modeType);

    const aiReaderContent = isNote
      ? note
      : isTodo
        ? formatTodoItemsForAi(todoItems)
        : readerContent;

    try {
      const res = await api.suggestBookmark({
        url: isLocalItem ? '' : url,
        title,
        excerpt: isNote ? '' : excerpt,
        reader_content: aiReaderContent,
        fields,
      });

      if (!isLocalItem && res.metadata?.reader_content) {
        setReaderContent((curr) =>
          res.metadata && res.metadata.reader_content.length > curr.length
            ? res.metadata.reader_content
            : curr
        );
      }

      const parts: string[] = [];
      if (fields.excerpt && res.excerpt) {
        setExcerpt(res.excerpt);
        parts.push(tr('описание', 'description'));
      }
      if (fields.collection) {
        if (res.collection_id) {
          setCollectionId(res.collection_id);
          parts.push(tr(`коллекция «${res.collection_title}»`, `collection "${res.collection_title}"`));
        } else if (modeType === 'collection') {
          parts.push(tr('коллекция не подобрана', 'no matching collection'));
        }
      }
      if (fields.tags && res.tags.length > 0) {
        setTags((prev) => Array.from(new Set([...prev, ...res.tags])));
        parts.push(tr(`теги: ${res.tags.map((t) => `#${t}`).join(', ')}`, `tags: ${res.tags.map((t) => `#${t}`).join(', ')}`));
      }

      if (parts.length > 0) {
        setAiNote(tr(`ИИ: ${parts.join(' · ')} (нажмите «Сохранить»)`, `AI: ${parts.join(' · ')} (click "Save")`));
      } else {
        setAiNote(tr('ИИ не смог подобрать новые значения для этой записи', 'AI could not suggest new values for this item'));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : tr('Не удалось получить подсказки от ИИ', 'Failed to get AI suggestions'));
    } finally {
      setAiBusy(null);
    }
  };

  const handleGenerateSummary = async (switchToReader = false) => {
    setAiBusy('summary');
    setError('');
    try {
      const res = await api.generateBookmarkSummary(bookmark.id);
      onUpdated(res.bookmark);
      if (switchToReader) setTab('reader');
    } catch (err) {
      setError(err instanceof Error ? err.message : tr('Не удалось создать краткую выжимку', 'Failed to generate AI summary'));
    } finally {
      setAiBusy(null);
    }
  };

  const handleDeleteSummary = async () => {
    setAiBusy('summary');
    setError('');
    try {
      const updated = await api.deleteBookmarkSummary(bookmark.id);
      onUpdated(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : tr('Не удалось удалить выжимку', 'Failed to delete summary'));
    } finally {
      setAiBusy(null);
    }
  };

  const formatSummaryPlainText = (summary: AiSummaryData): string => {
    const lines: string[] = [];
    if (summary.tldr) lines.push(summary.tldr);
    if (summary.bullets.length > 0) {
      lines.push(...summary.bullets.map((b) => `• ${b}`));
    }
    return lines.join('\n');
  };

  const handleCopySummary = () => {
    if (!savedSummary) return;
    navigator.clipboard?.writeText(formatSummaryPlainText(savedSummary)).catch(() => {});
    setSummaryCopied(true);
    setTimeout(() => setSummaryCopied(false), 1500);
  };

  const handleSaveSummaryToNote = async () => {
    if (!savedSummary) return;
    const textBlock = formatSummaryPlainText(savedSummary);
    const nextNote = note.trim() ? `${note.trim()}\n\n${textBlock}` : textBlock;
    setSaving(true);
    setError('');
    try {
      const updated = await api.updateBookmark(bookmark.id, { note: nextNote });
      setNote(updated.note);
      onUpdated(updated);
      setSummarySavedToNote(true);
      setTimeout(() => setSummarySavedToNote(false), 1600);
    } catch (err) {
      setError(err instanceof Error ? err.message : tr('Не удалось сохранить выжимку в заметку', 'Failed to save summary to note'));
    } finally {
      setSaving(false);
    }
  };

  const handleToggleFavorite = async () => {
    try {
      const updated = await api.updateBookmark(bookmark.id, { is_favorite: !bookmark.is_favorite });
      onUpdated(updated);
    } catch {
      // ignore
    }
  };

  const handleAddHighlight = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hlText.trim()) return;
    setAddingHl(true);
    setError('');
    try {
      const created = await api.addHighlight(bookmark.id, {
        text: hlText.trim(),
        note: hlNote.trim(),
        color: hlColor,
      });
      onUpdated({
        ...bookmark,
        highlights: [created, ...bookmark.highlights],
      });
      setHlText('');
      setHlNote('');
    } catch (err) {
      setError(err instanceof Error ? err.message : tr('Ошибка добавления выделения', 'Failed to add highlight'));
    } finally {
      setAddingHl(false);
    }
  };

  const handleDeleteHighlight = async (hlId: string) => {
    try {
      await api.deleteHighlight(hlId);
      onUpdated({
        ...bookmark,
        highlights: bookmark.highlights.filter((h) => h.id !== hlId),
      });
    } catch {
      // ignore
    }
  };

  const tagSuggestions = allTags
    .map((t) => t.tag)
    .filter((t) => !tags.includes(t) && (!tagInput.trim() || t.includes(tagInput.trim().toLowerCase())))
    .slice(0, 6);

  if (isPreviewMode) {
    const popupSurfaceClass = bookmark.card_color
      ? previewColorOpt.cardClass
      : 'bg-white dark:bg-[#1E1F23] border-[#E6E8EC] dark:border-[#34373E]';

    return (
      <div
        onClick={onClose}
        className="fixed inset-0 z-40 flex justify-end sm:items-center sm:justify-center sm:bg-black/45 sm:backdrop-blur-[2px] sm:p-6"
      >
        <aside
          data-card-color={bookmark.card_color ? 'true' : undefined}
          onClick={(e) => e.stopPropagation()}
          role="dialog"
          aria-modal="true"
          aria-label={bookmark.title}
          className={`w-full max-w-[400px] h-full sm:max-w-[640px] sm:h-auto sm:max-h-[86vh] flex flex-col border-l sm:border sm:rounded-2xl shadow-xl sm:shadow-2xl overflow-hidden ${popupSurfaceClass}`}
        >
          {/* Top Header: Title + Favorite + Close */}
          <div className="px-5 py-3.5 flex items-start justify-between gap-3 border-b border-black/8 dark:border-white/10 shrink-0">
            <h2 className="text-[17px] sm:text-[18px] font-semibold leading-snug text-[#181A1F] dark:text-[#F1F3F5] break-words min-w-0 flex-1 pt-0.5">
              {bookmark.title}
            </h2>

            <div className="flex items-center gap-1 shrink-0 -mr-1">
              {!bookmark.is_trashed && (
                <button
                  type="button"
                  onClick={handleToggleFavorite}
                  title={bookmark.is_favorite ? tr('Убрать из избранного', 'Remove from Favorites') : tr('В избранное', 'Add to Favorites')}
                  aria-label={bookmark.is_favorite ? tr('Убрать из избранного', 'Remove from Favorites') : tr('В избранное', 'Add to Favorites')}
                  className={`w-8 h-8 rounded-md flex items-center justify-center hover:bg-black/6 dark:hover:bg-white/10 transition-colors cursor-pointer ${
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
                className="w-8 h-8 rounded-md flex items-center justify-center text-[#5F6672] dark:text-[#A1A7B3] hover:bg-black/6 dark:hover:bg-white/10 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Note / To-Do Body */}
          <div className="flex-1 overflow-y-auto">
            {isNote && bookmark.cover && (
              <div className="w-full border-b border-black/8 dark:border-white/10 bg-black/4 dark:bg-black/20 overflow-hidden flex items-center justify-center">
                <img
                  src={bookmark.cover}
                  alt={bookmark.title}
                  referrerPolicy="no-referrer"
                  className="w-full max-h-[300px] sm:max-h-[420px] object-contain block"
                />
              </div>
            )}

            <div className="px-5 py-4 space-y-4">
              {isNote && (
                bookmark.note ? (
                  <div className="text-[14px] leading-[1.7] text-[#1F242D] dark:text-[#E5E7EB] whitespace-pre-wrap break-words">
                    {bookmark.note}
                  </div>
                ) : (
                  <p className="text-[13.5px] italic text-[#7A828F] dark:text-[#8E96A4]">
                    {tr('Текст заметки не заполнен', 'Note body is empty')}
                  </p>
                )
              )}

              {isTodo && (
                <div className="space-y-4">
                  {bookmark.excerpt && (
                    <p className="text-[13.5px] leading-relaxed text-[#4B5563] dark:text-[#C4C9D4] whitespace-pre-wrap break-words">
                      {bookmark.excerpt}
                    </p>
                  )}

                  {previewTodoSummary && previewTodoSummary.total > 0 ? (
                    <>
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-[12px] font-medium text-[#5F6672] dark:text-[#A1A7B3]">
                          <span className="tabular-nums">
                            {tr(
                              `Выполнено ${previewTodoSummary.completed} из ${previewTodoSummary.total}`,
                              `Completed ${previewTodoSummary.completed} of ${previewTodoSummary.total}`
                            )}
                          </span>
                          <span className="tabular-nums font-semibold text-[#181A1F] dark:text-[#F1F3F5]">
                            {previewTodoSummary.avgProgress}%
                          </span>
                        </div>
                        <div className="h-2 w-full rounded-full bg-black/8 dark:bg-white/10 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-200 ${
                              previewTodoSummary.avgProgress >= 100
                                ? 'bg-[#16A34A]'
                                : 'bg-[#0B72E7] dark:bg-[#58A6FF]'
                            }`}
                            style={{ width: `${previewTodoSummary.avgProgress}%` }}
                          />
                        </div>
                      </div>

                      <ul className="space-y-2.5 pt-0.5">
                        {(bookmark.todo_items || []).map((item) => {
                          const done = item.progress >= 100;
                          const partial = item.progress > 0 && item.progress < 100;
                          const prio =
                            TODO_PRIORITY_META[item.priority] || TODO_PRIORITY_META.medium;
                          return (
                            <li key={item.id} className="space-y-1">
                              <div className="flex items-start gap-2.5 text-[14px] leading-snug">
                                <button
                                  type="button"
                                  disabled={bookmark.is_trashed}
                                  onClick={() => handleTogglePreviewTodo(item.id)}
                                  title={
                                    done
                                      ? tr('Снять отметку выполнения', 'Mark as incomplete')
                                      : tr('Отметить выполненной (100%)', 'Mark as completed (100%)')
                                  }
                                  aria-label={tr(`Переключить задачу: ${item.text}`, `Toggle task: ${item.text}`)}
                                  className={`mt-0.5 w-[18px] h-[18px] rounded-[4px] border flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-50 ${
                                    done
                                      ? 'bg-[#16A34A] border-[#16A34A] text-white'
                                      : partial
                                        ? 'bg-white/90 dark:bg-[#1E2024]/90 border-[#0B72E7] text-[#0B72E7] dark:text-[#58A6FF]'
                                        : 'bg-white/85 dark:bg-[#1E2024]/85 border-black/20 dark:border-white/25 hover:border-[#0B72E7]'
                                  }`}
                                >
                                  {done ? (
                                    <Check className="w-3 h-3 stroke-[2.8]" />
                                  ) : partial ? (
                                    <span className="w-1.5 h-1.5 rounded-full bg-current" />
                                  ) : null}
                                </button>

                                <div className="flex-1 min-w-0 space-y-1">
                                  <div className="flex items-start justify-between gap-2">
                                    <span
                                      className={`break-words ${
                                        done
                                          ? 'line-through text-[#7A828F] dark:text-[#8E96A4]'
                                          : 'text-[#181A1F] dark:text-[#F1F3F5]'
                                      }`}
                                    >
                                      {item.text}
                                    </span>
                                    <span
                                      className={`shrink-0 inline-flex items-center px-1.5 py-[1px] rounded text-[10.5px] font-medium border ${prio.badgeClass}`}
                                    >
                                      {isEn ? prio.labelEn : prio.label}
                                    </span>
                                  </div>

                                  {partial && (
                                    <div className="flex items-center gap-2">
                                      <div className="flex-1 h-1.5 rounded-full bg-black/8 dark:bg-white/10 overflow-hidden">
                                        <div
                                          className={`h-full rounded-full ${prio.barClass}`}
                                          style={{ width: `${item.progress}%` }}
                                        />
                                      </div>
                                      <span className="text-[11px] font-semibold tabular-nums text-[#0B72E7] dark:text-[#60A5FA] shrink-0">
                                        {item.progress}%
                                      </span>
                                    </div>
                                  )}
                                </div>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </>
                  ) : (
                    <p className="text-[13.5px] italic text-[#7A828F] dark:text-[#8E96A4]">
                      {tr(
                        'В этом списке пока нет задач — добавьте первый пункт ниже.',
                        'No tasks in this list yet — add your first item below.'
                      )}
                    </p>
                  )}

                  {!bookmark.is_trashed && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        handleQuickAddPreviewTodo();
                      }}
                      className="flex items-center gap-2 pt-1"
                    >
                      <input
                        type="text"
                        value={quickTodoText}
                        onChange={(e) => setQuickTodoText(e.target.value)}
                        placeholder={tr('Быстро добавить пункт...', 'Quick-add a task...')}
                        maxLength={400}
                        className="flex-1 min-w-0 h-9 px-3 rounded-lg text-[13px] bg-white/85 dark:bg-[#1E2024]/85 border border-black/12 dark:border-white/15 text-[#181A1F] dark:text-[#F1F3F5] placeholder:text-[#8B929E] focus:outline-none focus:ring-1 focus:ring-[#0B72E7]"
                      />
                      <select
                        aria-label={tr('Приоритет задачи', 'Task priority')}
                        value={quickTodoPriority}
                        onChange={(e) => setQuickTodoPriority(e.target.value as TodoPriority)}
                        className="h-9 px-2 rounded-lg text-[12px] bg-white/85 dark:bg-[#1E2024]/85 border border-black/12 dark:border-white/15 text-[#374151] dark:text-[#D3D7DF] focus:outline-none focus:ring-1 focus:ring-[#0B72E7] cursor-pointer"
                      >
                        {(Object.keys(TODO_PRIORITY_META) as TodoPriority[]).map((p) => (
                          <option key={p} value={p}>
                            {isEn ? TODO_PRIORITY_META[p].labelEn : TODO_PRIORITY_META[p].label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="submit"
                        disabled={!quickTodoText.trim()}
                        aria-label={tr('Добавить задачу', 'Add task')}
                        title={tr('Добавить задачу', 'Add task')}
                        className="h-9 px-3 rounded-lg bg-[#0B72E7] hover:bg-[#0960C5] disabled:opacity-45 text-white text-[12.5px] font-medium inline-flex items-center gap-1 transition-colors shrink-0 cursor-pointer disabled:cursor-default"
                      >
                        <Plus className="w-4 h-4" />
                        <span className="hidden sm:inline">{tr('Добавить', 'Add')}</span>
                      </button>
                    </form>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Bottom Footer: Folder, Tags, Dates + Single Edit button */}
          <div className="px-5 py-3.5 border-t border-black/8 dark:border-white/10 flex flex-wrap items-end justify-between gap-3 shrink-0">
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-[#5F6672] dark:text-[#A1A7B3]">
                <span className="inline-flex items-center gap-1.5 font-medium text-[#374151] dark:text-[#D1D5DB]">
                  <Folder className="w-3.5 h-3.5 shrink-0 opacity-80" />
                  <span className="truncate max-w-[200px]">
                    {previewCollectionTitle || tr('Несортированные', 'Unsorted')}
                  </span>
                </span>

                {bookmark.tags.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1">
                    {bookmark.tags.map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => {
                          onClickTag?.(t);
                          onClose();
                        }}
                        className="px-1.5 py-0.5 rounded bg-black/6 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 text-[11.5px] text-[#374151] dark:text-[#D8DCE4] hover:text-[#0B72E7] dark:hover:text-[#58A6FF] transition-colors cursor-pointer"
                      >
                        #{t}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="text-[11.5px] text-[#6B7280] dark:text-[#9CA3AF] tabular-nums">
                {tr('Добавлено', 'Added')} {formatShortDate(bookmark.created_at)} · {tr('Обновлено', 'Updated')}{' '}
                {formatShortDate(bookmark.updated_at)}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {bookmark.is_trashed && (
                <button
                  type="button"
                  onClick={() => onRestore(bookmark)}
                  className="h-9 px-3.5 rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-white text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>{tr('Восстановить', 'Restore')}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onModeChange?.('edit')}
                className="h-9 px-4 rounded-lg bg-[#0B72E7] hover:bg-[#0960C5] text-white text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>{tr('Редактировать', 'Edit')}</span>
              </button>
            </div>
          </div>
        </aside>
      </div>
    );
  }

  return (
    <aside
      ref={asideRef}
      style={isDesktop ? { width: `${panelWidth}px`, maxWidth: 'calc(100vw - 320px)' } : undefined}
      className="dk-right-panel fixed inset-y-0 right-0 z-30 w-full max-w-[400px] lg:relative lg:inset-auto lg:max-w-none lg:shrink-0 h-full flex flex-col bg-white dark:bg-[#1E1F23] border-l border-[#E6E8EC] dark:border-[#2B2D32] shadow-xl lg:shadow-none"
    >
      {onResizePanel && onResetPanelWidth && (
        <PanelResizeHandle
          side="left"
          width={panelWidth}
          minWidth={minPanelWidth}
          maxWidth={maxPanelWidth}
          targetRef={asideRef}
          onResize={onResizePanel}
          onReset={onResetPanelWidth}
        />
      )}
      {/* Header */}
      <div className="h-[54px] px-4 flex items-center justify-between gap-2 border-b border-[#E6E8EC] dark:border-[#2B2D32] shrink-0">
        {isLocalItem ? (
          <div className="flex items-center gap-2 min-w-0">
            {isNote ? (
              <StickyNote className="w-4 h-4 text-[#D97706] dark:text-[#FBBF24] shrink-0" />
            ) : (
              <ListChecks className="w-4 h-4 text-[#16A34A] dark:text-[#4ADE80] shrink-0" />
            )}
            <span className="text-[13.5px] font-semibold text-[#181A1F] dark:text-[#F1F3F5] truncate">
              {isNote ? tr('Заметка', 'Note') : tr('Список задач', 'Task List')}
            </span>
          </div>
        ) : (
          <div className="flex items-center p-0.5 rounded-lg bg-[#F4F5F7] dark:bg-[#2A2C31]">
            <button
              type="button"
              onClick={() => setTab('edit')}
              className={`px-3 py-1 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap ${
                tab === 'edit'
                  ? 'bg-white dark:bg-[#3A3D45] text-[#181A1F] dark:text-white shadow-xs'
                  : 'text-[#5F6672] dark:text-[#A1A7B3] hover:text-[#181A1F] dark:hover:text-white'
              }`}
            >
              {tr('Свойства', 'Details')}
            </button>
            <button
              type="button"
              onClick={() => setTab('reader')}
              className={`px-3 py-1 rounded-md text-[12px] font-medium transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                tab === 'reader'
                  ? 'bg-white dark:bg-[#3A3D45] text-[#181A1F] dark:text-white shadow-xs'
                  : 'text-[#5F6672] dark:text-[#A1A7B3] hover:text-[#181A1F] dark:hover:text-white'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>{tr('Копия и цитаты', 'Copy & Highlights')}</span>
              {bookmark.highlights.length > 0 && (
                <span className="tabular-nums text-[11px] opacity-75">({bookmark.highlights.length})</span>
              )}
            </button>
          </div>
        )}

        <div className="flex items-center gap-1 shrink-0">
          {isLocalItem && onModeChange && (
            <button
              type="button"
              onClick={() => onModeChange('preview')}
              title={tr('Предпросмотр', 'Preview')}
              className="h-8 px-2.5 rounded-md text-[12px] font-medium inline-flex items-center gap-1.5 text-[#5F6672] dark:text-[#C4C9D4] hover:bg-[#F3F4F6] dark:hover:bg-[#2B2D32] hover:text-[#0B72E7] dark:hover:text-[#58A6FF] transition-colors whitespace-nowrap cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>{tr('Просмотр', 'Preview')}</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleToggleFavorite}
            title={bookmark.is_favorite ? tr('Убрать из избранного', 'Remove from Favorites') : tr('В избранное', 'Add to Favorites')}
            className={`w-8 h-8 rounded-md flex items-center justify-center hover:bg-[#F3F4F6] dark:hover:bg-[#2B2D32] transition-colors ${
              bookmark.is_favorite ? 'text-[#D97706]' : 'text-[#5F6672] dark:text-[#A1A7B3]'
            }`}
          >
            <Star className="w-4 h-4" fill={bookmark.is_favorite ? 'currentColor' : 'none'} />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label={tr('Закрыть панель', 'Close panel')}
            className="w-8 h-8 rounded-md flex items-center justify-center text-[#5F6672] dark:text-[#A1A7B3] hover:bg-[#F3F4F6] dark:hover:bg-[#2B2D32]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {error && (
          <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-[12.5px] text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        {tab === 'edit' || isLocalItem ? (
          <>
            {/* Cover Preview & Offline PDF (web bookmarks only) */}
            {!isLocalItem && (
              <div className="space-y-2">
                <div className="relative aspect-[16/9] rounded-lg overflow-hidden border border-[#E6E8EC] dark:border-[#32353B]">
                  <BookmarkCover
                    cover={cover}
                    title={title}
                    domain={bookmark.domain}
                    type={type}
                    fallbackStyle={fallbackCoverStyle}
                    className="w-full h-full"
                  />
                  <div className="absolute bottom-2 right-2 flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleRefreshCoverOnly}
                      disabled={refreshingCover || refreshing}
                      title={tr('Обновить только картинку превью (название и описание останутся без изменений)', 'Refresh cover image only (title and description stay unchanged)')}
                      className="h-7 px-2.5 rounded-md bg-white/95 dark:bg-[#202124]/95 border border-[#D4DCE6] dark:border-[#383B42] text-[11.5px] font-medium text-[#181A1F] dark:text-[#F1F3F5] flex items-center gap-1.5 hover:border-[#0B72E7] transition-colors disabled:opacity-60"
                    >
                      {refreshingCover ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <ImageIcon className="w-3 h-3" />
                      )}
                      <span>{refreshingCover ? tr('Превью...', 'Cover...') : tr('Превью', 'Cover')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleRefreshMetadata}
                      disabled={refreshing || refreshingCover}
                      title={tr('Обновить обложку, название, описание и копию текста со страницы', 'Refresh cover, title, description, and reader copy from page')}
                      className="h-7 px-2.5 rounded-md bg-white/95 dark:bg-[#202124]/95 border border-[#D4DCE6] dark:border-[#383B42] text-[11.5px] font-medium text-[#181A1F] dark:text-[#F1F3F5] flex items-center gap-1.5 hover:border-[#0B72E7] transition-colors disabled:opacity-60"
                    >
                      <RefreshCw className={`w-3 h-3 ${refreshing ? 'animate-spin' : ''}`} />
                      <span>{refreshing ? tr('Обновление...', 'Refreshing...') : tr('Метаданные', 'Metadata')}</span>
                    </button>
                  </div>
                </div>

                {/* YouTube Player & yt-dlp Popup Shortcut */}
                {isYouTubeUrl(bookmark.url) && onOpenYouTube && (
                  <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#FEF2F2]/75 dark:bg-[#2F1B1D]/70 border border-[#FECACA] dark:border-[#5C2429]">
                    <div className="flex items-center gap-2 min-w-0">
                      <Youtube className="w-4 h-4 text-[#DC2626] dark:text-[#F87171] shrink-0" />
                      <div className="min-w-0">
                        <div className="text-[12px] font-medium text-[#181A1F] dark:text-[#F1F3F5] truncate">
                          {tr('YouTube-плеер и yt-dlp', 'YouTube Player & yt-dlp')}
                        </div>
                        <div className="text-[11px] text-[#7A828F] dark:text-[#9CA3AF] truncate tabular-nums">
                          {bookmark.video_size > 0
                            ? `${tr('Сохранено', 'Saved')} · ${
                                bookmark.video_quality === 'best'
                                  ? tr('Макс.', 'Max')
                                  : bookmark.video_quality
                                    ? `${bookmark.video_quality}p`
                                    : ''
                              } · ${formatBytes(bookmark.video_size)}`
                            : tr('Просмотр и скачивание видео', 'Watch and download video')}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenYouTube(bookmark)}
                      className="h-7 px-2.5 rounded-md bg-[#DC2626] hover:bg-[#B91C1C] text-white text-[11.5px] font-medium whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {tr('Открыть', 'Open')}
                    </button>
                  </div>
                )}

                {/* On-demand AI enrichment action bar (hidden when AI is not configured) */}
                {aiConfigured && (
                  <>
                    <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#F6F7F9] dark:bg-[#26282C] border border-[#E6E8EC] dark:border-[#32353B]">
                      <div className="min-w-0">
                        <div className="text-[12px] font-medium text-[#181A1F] dark:text-[#F1F3F5] flex items-center gap-1.5">
                          <Sparkles className="w-3.5 h-3.5 text-[#0B72E7] dark:text-[#58A6FF] shrink-0" />
                          <span className="truncate">{tr('ИИ по запросу', 'AI On Demand')}</span>
                        </div>
                        <div className="text-[11px] text-[#7A828F] truncate">
                          {tr('Поля или краткая выжимка', 'Fill fields or TL;DR summary')}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={Boolean(aiBusy)}
                          onClick={() => handleGenerateSummary(true)}
                          title={tr('Создать краткую выжимку (TL;DR) по содержимому страницы', 'Generate a TL;DR summary of this page')}
                          className="h-7 px-2 rounded-md border border-[#D4DCE6] dark:border-[#3A3D46] hover:border-[#0B72E7] text-[11.5px] font-medium text-[#5F6672] dark:text-[#C4C9D4] hover:text-[#181A1F] dark:hover:text-white inline-flex items-center gap-1 disabled:opacity-50 whitespace-nowrap"
                        >
                          {aiBusy === 'summary' && <Loader2 className="w-3 h-3 animate-spin" />}
                          <span>{tr('Выжимка', 'TL;DR')}</span>
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(aiBusy)}
                          onClick={() => runAiSuggest('all')}
                          title={tr('Заполнить описание, коллекцию и 2–3 тега', 'Fill description, collection, and 2–3 tags')}
                          className="h-7 px-2.5 rounded-md border border-[#D4DCE6] dark:border-[#3A3D46] hover:border-[#0B72E7] text-[11.5px] font-medium text-[#181A1F] dark:text-[#F1F3F5] inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
                        >
                          {aiBusy === 'all' && <Loader2 className="w-3 h-3 animate-spin" />}
                          <span>{aiBusy === 'all' ? tr('Анализ...', 'Analyzing...') : tr('Заполнить', 'Auto-fill')}</span>
                        </button>
                      </div>
                    </div>

                    {aiNote && (
                      <div className="text-[11.5px] text-[#0B72E7] dark:text-[#58A6FF] px-1 leading-snug">
                        {aiNote}
                      </div>
                    )}
                  </>
                )}

                {/* Compact 1-click Offline PDF status bar */}
                <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#F6F7F9] dark:bg-[#26282C] border border-[#E6E8EC] dark:border-[#32353B]">
                  <div className="flex items-center gap-2 min-w-0">
                    {bookmark.snapshot_size > 0 ? (
                      <FileCheck2 className="w-4 h-4 text-[#0B72E7] dark:text-[#58A6FF] shrink-0" />
                    ) : (
                      <FileDown className="w-4 h-4 text-[#7A828F] shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="text-[12px] font-medium text-[#181A1F] dark:text-[#F1F3F5] truncate">
                        {bookmark.snapshot_size > 0 ? tr('Офлайн-копия сохранена', 'Offline copy saved') : tr('Офлайн-копия страницы', 'Page offline copy')}
                      </div>
                      {bookmark.snapshot_size > 0 && (
                        <div className="text-[11px] text-[#7A828F] tabular-nums">
                          {formatBytes(bookmark.snapshot_size)}
                          {bookmark.snapshot_created_at
                            ? ` · ${formatShortDate(bookmark.snapshot_created_at)}`
                            : ''}
                        </div>
                      )}
                    </div>
                  </div>

                  {bookmark.snapshot_size > 0 ? (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => onOpenPdf(bookmark)}
                        className="h-7 px-2.5 rounded-md bg-[#0B72E7] hover:bg-[#0960C5] text-white text-[11.5px] font-medium whitespace-nowrap"
                      >
                        {tr('Читать', 'Read')}
                      </button>
                      <button
                        type="button"
                        onClick={() => api.downloadPdfSnapshot(bookmark.id, bookmark.title).catch(() => {})}
                        title={tr('Скачать офлайн-копию', 'Download offline copy')}
                        aria-label={tr('Скачать офлайн-копию', 'Download offline copy')}
                        className="w-7 h-7 rounded-md border border-[#E2E5EB] dark:border-[#383B42] flex items-center justify-center text-[#5F6672] dark:text-[#A1A7B3] hover:text-[#181A1F] dark:hover:text-white"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={savingPdf}
                      onClick={() => onSaveOfflinePdf(bookmark)}
                      className="h-7 px-2.5 rounded-md border border-[#D4DCE6] dark:border-[#3A3D46] hover:border-[#0B72E7] text-[11.5px] font-medium text-[#181A1F] dark:text-[#F1F3F5] inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      {savingPdf && <Loader2 className="w-3 h-3 animate-spin" />}
                      <span>{savingPdf ? tr('Сохранение...', 'Saving...') : tr('Сохранить копию', 'Save copy')}</span>
                    </button>
                  )}
                </div>

                {/* Dual Link Availability Checker (Local server + External probe) */}
                <div className="px-3 py-2 rounded-lg bg-[#F6F7F9] dark:bg-[#26282C] border border-[#E6E8EC] dark:border-[#32353B] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {bookmark.link_status === 'ok' ? (
                        <CheckCircle2 className="w-4 h-4 text-[#16A34A] dark:text-[#4ADE80] shrink-0" />
                      ) : bookmark.link_status === 'local_blocked' ? (
                        <AlertTriangle className="w-4 h-4 text-[#D97706] dark:text-[#FBBF24] shrink-0" />
                      ) : bookmark.link_status === 'broken' ? (
                        <XCircle className="w-4 h-4 text-[#DC2626] dark:text-[#F87171] shrink-0" />
                      ) : (
                        <Activity className="w-4 h-4 text-[#7A828F] shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="text-[12px] font-medium text-[#181A1F] dark:text-[#F1F3F5] truncate">
                          {bookmark.link_status === 'ok'
                            ? tr('Ссылка доступна', 'Link is reachable')
                            : bookmark.link_status === 'local_blocked'
                              ? tr('Доступна извне (блок локально)', 'Reachable externally (blocked on server)')
                              : bookmark.link_status === 'local_only'
                                ? tr('Доступна только с сервера', 'Reachable from server only')
                                : bookmark.link_status === 'broken'
                                  ? tr('Ссылка недоступна', 'Link is unreachable')
                                  : linkCheckData
                                    ? tr('Проверка не завершена', 'Check incomplete')
                                    : tr('Доступность ссылки', 'Link Availability')}
                        </div>
                        <div className="text-[11px] text-[#7A828F] truncate tabular-nums">
                          {linkCheckData?.checked_at
                            ? `${tr('Проверено', 'Checked')} ${formatShortDate(linkCheckData.checked_at)}`
                            : tr('Сервер и внешний сервис', 'Server & external check')}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={checkingLink}
                      onClick={handleCheckLink}
                      title={tr('Проверить доступность одновременно с вашего сервера и через внешний сервис', 'Check availability from both your server and an external service')}
                      className="h-7 px-2.5 rounded-md border border-[#D4DCE6] dark:border-[#3A3D46] hover:border-[#0B72E7] text-[11.5px] font-medium text-[#181A1F] dark:text-[#F1F3F5] inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      {checkingLink && <Loader2 className="w-3 h-3 animate-spin" />}
                      <span>{checkingLink ? tr('Проверка...', 'Checking...') : linkCheckData ? tr('Повторить', 'Recheck') : tr('Проверить', 'Check')}</span>
                    </button>
                  </div>

                  {linkCheckData && (
                    <div className="pt-1.5 border-t border-[#E6E8EC] dark:border-[#32353B] space-y-1.5 text-[11.5px]">
                      {/* Local server probe row */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-[#5F6672] dark:text-[#A1A7B3] shrink-0">
                          <Server className="w-3.5 h-3.5 shrink-0" />
                          <span>{tr('Ваш сервер', 'Your server')}</span>
                        </div>
                        <div
                          className={`text-right leading-snug min-w-0 ${
                            linkCheckData.local.ok
                              ? 'text-[#15803D] dark:text-[#4ADE80]'
                              : 'text-[#DC2626] dark:text-[#F87171]'
                          }`}
                        >
                          <span className="font-medium">
                            {linkCheckData.local.ok
                              ? `HTTP ${linkCheckData.local.statusCode ?? 'OK'}`
                              : linkCheckData.local.error || `HTTP ${linkCheckData.local.statusCode ?? '—'}`}
                          </span>
                          {linkCheckData.local.latencyMs !== null && (
                            <span className="text-[#7A828F] dark:text-[#8E96A4] tabular-nums ml-1">
                              ({linkCheckData.local.latencyMs} {tr('мс', 'ms')})
                            </span>
                          )}
                        </div>
                      </div>

                      {/* External probe row */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-[#5F6672] dark:text-[#A1A7B3] shrink-0">
                          <Globe className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate max-w-[140px]">
                            {tr('Извне', 'External')} · {linkCheckData.external.location || 'EU/US'}
                          </span>
                        </div>
                        <div
                          className={`text-right leading-snug min-w-0 ${
                            linkCheckData.external.ok
                              ? 'text-[#15803D] dark:text-[#4ADE80]'
                              : linkCheckData.external.serviceUnavailable
                                ? 'text-[#B45309] dark:text-[#FBBF24]'
                                : 'text-[#DC2626] dark:text-[#F87171]'
                          }`}
                        >
                          <span className="font-medium">
                            {linkCheckData.external.ok
                              ? `HTTP ${linkCheckData.external.statusCode ?? 'OK'}`
                              : linkCheckData.external.error || `HTTP ${linkCheckData.external.statusCode ?? '—'}`}
                          </span>
                          {linkCheckData.external.latencyMs !== null && (
                            <span className="text-[#7A828F] dark:text-[#8E96A4] tabular-nums ml-1">
                              ({linkCheckData.external.latencyMs} {tr('мс', 'ms')})
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {(bookmark.link_status === 'broken' || bookmark.link_status === 'local_blocked') && (
                    <div className="pt-1.5 border-t border-[#E6E8EC] dark:border-[#32353B] flex flex-wrap items-center gap-2">
                      {bookmark.link_status === 'local_blocked' && isSafeExternalHref(bookmark.url) && (
                        scraperProxyConfigured ? (
                          <a
                            href={getProxyOpenUrl(bookmark.id)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="h-7 px-2.5 rounded-md bg-[#0B72E7] hover:bg-[#0960C5] text-white text-[11.5px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                          >
                            <ExternalLink className="w-3 h-3 shrink-0" />
                            <span>{tr('Открыть через прокси', 'Open via proxy')}</span>
                          </a>
                        ) : (
                          <span className="text-[11px] text-[#7A828F] dark:text-[#8E96A4]">
                            {tr(
                              'Чтобы открывать через прокси, задайте SCRAPER_PROXY_URL на сервере',
                              'Set SCRAPER_PROXY_URL on the server to open links via proxy'
                            )}
                          </span>
                        )
                      )}

                      {getWaybackMachineUrl(bookmark.url) && (
                        <a
                          href={getWaybackMachineUrl(bookmark.url)!}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="h-7 px-2.5 rounded-md border border-[#D4DCE6] dark:border-[#3A3D46] hover:border-[#0B72E7] bg-white dark:bg-[#222428] text-[11.5px] font-medium text-[#181A1F] dark:text-[#F1F3F5] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                        >
                          <History className="w-3 h-3 shrink-0 text-[#0B72E7] dark:text-[#58A6FF]" />
                          <span>Wayback Machine</span>
                        </a>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Compact AI bar for Notes & To-Do lists */}
            {isLocalItem && aiConfigured && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#F6F7F9] dark:bg-[#26282C] border border-[#E6E8EC] dark:border-[#32353B]">
                  <div className="min-w-0">
                    <div className="text-[12px] font-medium text-[#181A1F] dark:text-[#F1F3F5] flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-[#0B72E7] dark:text-[#58A6FF] shrink-0" />
                      <span className="truncate">{tr('Подбор ИИ', 'AI Suggestions')}</span>
                    </div>
                    <div className="text-[11px] text-[#7A828F] truncate">
                      {isTodo ? tr('Описание, коллекция и теги', 'Description, collection, and tags') : tr('Коллекция и теги по тексту', 'Collection and tags from text')}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={Boolean(aiBusy)}
                    onClick={() => runAiSuggest('all')}
                    className="h-7 px-2.5 rounded-md border border-[#D4DCE6] dark:border-[#3A3D46] hover:border-[#0B72E7] text-[11.5px] font-medium text-[#181A1F] dark:text-[#F1F3F5] inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {aiBusy === 'all' && <Loader2 className="w-3 h-3 animate-spin" />}
                    <span>{aiBusy === 'all' ? tr('Анализ...', 'Analyzing...') : tr('Заполнить', 'Auto-fill')}</span>
                  </button>
                </div>
                {aiNote && (
                  <div className="text-[11.5px] text-[#0B72E7] dark:text-[#58A6FF] px-1 leading-snug">
                    {aiNote}
                  </div>
                )}
              </div>
            )}

            {/* Title */}
            <div>
              <label className="block text-[12px] font-medium text-[#5F6672] dark:text-[#A1A7B3] mb-1">
                {tr('Название', 'Title')}
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full px-3 py-2 rounded-lg text-[13.5px] font-medium bg-[#F6F7F9] dark:bg-[#26282C] border border-[#E6E8EC] dark:border-[#32353B] focus:border-[#0B72E7] focus:bg-white dark:focus:bg-[#202124] focus:outline-none"
              />
            </div>

            {/* Optional Preview Image for Notes */}
            {isNote && (
              <NoteImagePicker value={cover} onChange={setCover} compact />
            )}

            {/* Background Color Picker for All Bookmarks, Notes & To-Do Lists */}
            <CardColorPicker value={cardColor} onChange={setCardColor} />

            {/* Description (Web bookmarks & To-Do lists) */}
            {!isNote && (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[12px] font-medium text-[#5F6672] dark:text-[#A1A7B3]">
                    {tr('Описание', 'Description')}
                  </label>
                  {aiConfigured && (
                    <button
                      type="button"
                      onClick={() => runAiSuggest('excerpt')}
                      disabled={Boolean(aiBusy)}
                      className="text-[11.5px] text-[#0B72E7] dark:text-[#58A6FF] hover:underline inline-flex items-center gap-1 disabled:opacity-50"
                    >
                      {aiBusy === 'excerpt' ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Sparkles className="w-3 h-3" />
                      )}
                      <span>{tr('Составить', 'Generate')}</span>
                    </button>
                  )}
                </div>
                <textarea
                  rows={isTodo ? 2 : 3}
                  value={excerpt}
                  onChange={(e) => setExcerpt(e.target.value)}
                  placeholder={isTodo ? tr('Краткое описание списка задач...', 'Brief description of this task list...') : tr('Краткое описание страницы...', 'Brief page description...')}
                  className="w-full px-3 py-2 rounded-lg text-[13px] bg-[#F6F7F9] dark:bg-[#26282C] border border-[#E6E8EC] dark:border-[#32353B] focus:border-[#0B72E7] focus:bg-white dark:focus:bg-[#202124] focus:outline-none resize-none leading-relaxed"
                />
              </div>
            )}

            {/* To-Do Items Editor (To-Do Lists only) */}
            {isTodo && (
              <div>
                <label className="block text-[12px] font-medium text-[#5F6672] dark:text-[#A1A7B3] mb-1.5">
                  {tr('Задачи (прогресс % и приоритет)', 'Tasks (progress % and priority)')}
                </label>
                <TodoItemsEditor items={todoItems} onChange={setTodoItems} compact />
              </div>
            )}

            {/* Note Body (full note for Notes, personal commentary for Bookmarks) */}
            {!isTodo && (
              <div>
                <label className="block text-[12px] font-medium text-[#5F6672] dark:text-[#A1A7B3] mb-1">
                  {isNote ? tr('Текст заметки', 'Note content') : tr('Личная заметка', 'Personal note')}
                </label>
                <textarea
                  rows={isNote ? 9 : 3}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder={
                    isNote
                      ? tr('Запишите мысли, команды, фрагменты или план...', 'Write thoughts, commands, snippets, or a plan...')
                      : tr('Ваши комментарии, команды или выводы...', 'Your comments, commands, or takeaways...')
                  }
                  className="w-full px-3 py-2 rounded-lg text-[13px] bg-[#F6F7F9] dark:bg-[#26282C] border border-[#E6E8EC] dark:border-[#32353B] focus:border-[#0B72E7] focus:bg-white dark:focus:bg-[#202124] focus:outline-none resize-y leading-relaxed"
                />
              </div>
            )}

            {/* Collection (& Type for web bookmarks) */}
            <div className={isLocalItem ? '' : 'grid grid-cols-2 gap-3'}>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[12px] font-medium text-[#5F6672] dark:text-[#A1A7B3]">
                    {tr('Коллекция', 'Collection')}
                  </label>
                  {aiConfigured && (
                    <button
                      type="button"
                      onClick={() => runAiSuggest('collection')}
                      disabled={Boolean(aiBusy)}
                      title={tr('Подобрать коллекцию с помощью ИИ', 'Pick collection using AI')}
                      className="text-[11px] text-[#0B72E7] dark:text-[#58A6FF] hover:underline inline-flex items-center gap-0.5 disabled:opacity-50"
                    >
                      {aiBusy === 'collection' ? (
                        <Loader2 className="w-2.5 h-2.5 animate-spin" />
                      ) : (
                        <Sparkles className="w-2.5 h-2.5" />
                      )}
                      <span>{tr('ИИ', 'AI')}</span>
                    </button>
                  )}
                </div>
                <select
                  value={collectionId}
                  onChange={(e) => setCollectionId(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-lg text-[13px] bg-[#F6F7F9] dark:bg-[#26282C] border border-[#E6E8EC] dark:border-[#32353B] focus:border-[#0B72E7] focus:outline-none"
                >
                  <option value="">{tr('Несортированные', 'Unsorted')}</option>
                  {collections.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.parent_id ? '↳ ' : ''}
                      {c.title}
                    </option>
                  ))}
                </select>
              </div>

              {!isLocalItem && (
                <div>
                  <label className="block text-[12px] font-medium text-[#5F6672] dark:text-[#A1A7B3] mb-1">
                    {tr('Тип', 'Type')}
                  </label>
                  <select
                    value={type}
                    onChange={(e) => setType(e.target.value as BookmarkType)}
                    className="w-full h-9 px-2.5 rounded-lg text-[13px] bg-[#F6F7F9] dark:bg-[#26282C] border border-[#E6E8EC] dark:border-[#32353B] focus:border-[#0B72E7] focus:outline-none"
                  >
                    <option value="link">{tr('Ссылка', 'Link')}</option>
                    <option value="article">{tr('Статья', 'Article')}</option>
                    <option value="video">{tr('Видео', 'Video')}</option>
                    <option value="image">{tr('Изображение', 'Image')}</option>
                    <option value="document">{tr('Документ', 'Document')}</option>
                  </select>
                </div>
              )}
            </div>

            {/* Tags Editor */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[12px] font-medium text-[#5F6672] dark:text-[#A1A7B3]">
                  {tr('Теги', 'Tags')}
                </label>
                {aiConfigured && (
                  <button
                    type="button"
                    onClick={() => runAiSuggest('tags')}
                    disabled={Boolean(aiBusy)}
                    className="text-[11.5px] font-medium text-[#0B72E7] dark:text-[#58A6FF] hover:underline inline-flex items-center gap-1 disabled:opacity-50"
                  >
                    {aiBusy === 'tags' ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Sparkles className="w-3 h-3" />
                    )}
                    <span>{aiBusy === 'tags' ? tr('Подбор...', 'Suggesting...') : tr('Получить теги', 'Suggest tags')}</span>
                  </button>
                )}
              </div>
              <div className="p-2 rounded-lg bg-[#F6F7F9] dark:bg-[#26282C] border border-[#E6E8EC] dark:border-[#32353B] focus-within:border-[#0B72E7]">
                {tags.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mb-1.5">
                    {tags.map((t) => (
                      <span
                        key={t}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white dark:bg-[#32353B] border border-[#E2E5EB] dark:border-[#424650] text-[12px] text-[#2C313A] dark:text-[#E5E7EB]"
                      >
                        <span>#{t}</span>
                        <button
                          type="button"
                          onClick={() => setTags((prev) => prev.filter((item) => item !== t))}
                          aria-label={tr(`Удалить тег ${t}`, `Remove tag ${t}`)}
                          className="text-[#8B929E] hover:text-red-500"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                <input
                  type="text"
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ',') {
                      e.preventDefault();
                      addTagValue(tagInput);
                    }
                  }}
                  placeholder={tr('Введите тег и нажмите Enter...', 'Type a tag and press Enter...')}
                  className="w-full text-[13px] bg-transparent focus:outline-none placeholder:text-[#8B929E]"
                />
              </div>
              {tagSuggestions.length > 0 && (
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 mt-1.5 text-[11.5px] text-[#8B929E]">
                  <span>{tr('Частые:', 'Frequent:')}</span>
                  {tagSuggestions.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => addTagValue(s)}
                      className="hover:text-[#0B72E7] dark:hover:text-[#58A6FF] transition-colors"
                    >
                      +{s}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* URL & Cover URL (web bookmarks only) */}
            {!isLocalItem && (
              <>
                <div>
                  <label className="block text-[12px] font-medium text-[#5F6672] dark:text-[#A1A7B3] mb-1">
                    {tr('Адрес URL', 'URL address')}
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="url"
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                      className="flex-1 min-w-0 h-9 px-3 rounded-lg text-[12.5px] font-mono bg-[#F6F7F9] dark:bg-[#26282C] border border-[#E6E8EC] dark:border-[#32353B] focus:border-[#0B72E7] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(url).catch(() => {});
                        setCopied(true);
                        setTimeout(() => setCopied(false), 1400);
                      }}
                      title={tr('Копировать URL', 'Copy URL')}
                      className="w-9 h-9 rounded-lg border border-[#E6E8EC] dark:border-[#32353B] flex items-center justify-center text-[#5F6672] dark:text-[#A1A7B3] hover:text-[#181A1F] dark:hover:text-white shrink-0"
                    >
                      {copied ? <Check className="w-4 h-4 text-[#16A34A]" /> : <Copy className="w-4 h-4" />}
                    </button>
                    {isSafeExternalHref(url) && (
                      <a
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={tr('Открыть в новой вкладке', 'Open in new tab')}
                        className="w-9 h-9 rounded-lg border border-[#E6E8EC] dark:border-[#32353B] flex items-center justify-center text-[#5F6672] dark:text-[#A1A7B3] hover:text-[#0B72E7] shrink-0"
                      >
                        <ExternalLink className="w-4 h-4" />
                      </a>
                    )}
                  </div>
                </div>

                <div>
                  <label className="block text-[12px] font-medium text-[#5F6672] dark:text-[#A1A7B3] mb-1">
                    {tr('URL обложки', 'Cover URL')}
                  </label>
                  <input
                    type="text"
                    value={cover}
                    onChange={(e) => setCover(e.target.value)}
                    placeholder={tr('https://... или /covers/...', 'https://... or /covers/...')}
                    className="w-full h-9 px-3 rounded-lg text-[12.5px] font-mono bg-[#F6F7F9] dark:bg-[#26282C] border border-[#E6E8EC] dark:border-[#32353B] focus:border-[#0B72E7] focus:outline-none"
                  />
                </div>
              </>
            )}

            <div className="text-[11.5px] text-[#8B929E] tabular-nums pt-1">
              {tr('Добавлено', 'Added')} {formatShortDate(bookmark.created_at)} · {tr('Обновлено', 'Updated')} {formatShortDate(bookmark.updated_at)}
            </div>
          </>
        ) : (
          /* READER SNAPSHOT & HIGHLIGHTS TAB */
          <div className="space-y-5">
            {/* Offline Local PDF Snapshot Card */}
            <section className="p-3.5 rounded-lg bg-[#F6F7F9] dark:bg-[#25272C] border border-[#E6E8EC] dark:border-[#32353B] space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-[13px] font-semibold text-[#181A1F] dark:text-[#F1F3F5] flex items-center gap-1.5">
                    {bookmark.snapshot_size > 0 ? (
                      <FileCheck2 className="w-4 h-4 text-[#0B72E7] dark:text-[#58A6FF]" />
                    ) : (
                      <FileDown className="w-4 h-4 text-[#5F6672] dark:text-[#A1A7B3]" />
                    )}
                    <span>{tr('Локальная офлайн-копия', 'Local Offline Copy')}</span>
                  </h3>
                  <p className="text-[12px] text-[#5F6672] dark:text-[#A1A7B3] mt-0.5 leading-relaxed">
                    {bookmark.snapshot_size > 0
                      ? tr(
                          `Сохранена на сервере (${formatBytes(bookmark.snapshot_size)}${
                            bookmark.snapshot_created_at
                              ? ` · ${formatShortDate(bookmark.snapshot_created_at)}`
                              : ''
                          }). Открывается автономно даже при удалении оригинала.`,
                          `Saved on your server (${formatBytes(bookmark.snapshot_size)}${
                            bookmark.snapshot_created_at
                              ? ` · ${formatShortDate(bookmark.snapshot_created_at)}`
                              : ''
                          }). Opens offline even if the original page disappears.`
                        )
                      : tr(
                          'Сохраняет очищенную статью со встроенными изображениями, без рекламы и cookie-баннеров, в автономный HTML-файл.',
                          'Saves a clean article with embedded images, free of ads and cookie banners, into a self-contained HTML file.'
                        )}
                  </p>
                </div>
              </div>

              {bookmark.snapshot_size > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <button
                    type="button"
                    onClick={() => onOpenPdf(bookmark)}
                    className="h-8 px-3 rounded-md bg-[#0B72E7] hover:bg-[#0960C5] text-white text-[12px] font-medium inline-flex items-center gap-1.5"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>{tr('Открыть копию', 'Open copy')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => api.downloadPdfSnapshot(bookmark.id, bookmark.title).catch(() => {})}
                    className="h-8 px-2.5 rounded-md bg-white dark:bg-[#2E3138] border border-[#D4DCE6] dark:border-[#3F434D] text-[12px] font-medium text-[#2C313A] dark:text-[#E5E7EB] inline-flex items-center gap-1.5 hover:border-[#0B72E7]"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{tr('Скачать', 'Download')}</span>
                  </button>
                  <button
                    type="button"
                    disabled={savingPdf}
                    onClick={() => onSaveOfflinePdf(bookmark)}
                    title={tr('Пересоздать офлайн-копию со свежими данными', 'Rebuild offline copy with fresh content')}
                    className="h-8 px-2.5 rounded-md bg-white dark:bg-[#2E3138] border border-[#D4DCE6] dark:border-[#3F434D] text-[12px] font-medium text-[#5F6672] dark:text-[#A1A7B3] hover:text-[#181A1F] dark:hover:text-white inline-flex items-center gap-1 disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${savingPdf ? 'animate-spin' : ''}`} />
                    <span>{tr('Обновить', 'Rebuild')}</span>
                  </button>
                  <button
                    type="button"
                    disabled={savingPdf}
                    onClick={() => onDeleteOfflinePdf(bookmark)}
                    title={tr('Удалить локальную копию', 'Delete local copy')}
                    className="h-8 px-2 rounded-md text-[12px] text-[#8B929E] hover:text-red-600 hover:bg-red-500/10 inline-flex items-center"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={savingPdf}
                  onClick={() => onSaveOfflinePdf(bookmark)}
                  className="h-8 px-3.5 rounded-md bg-[#0B72E7] hover:bg-[#0960C5] disabled:opacity-60 text-white text-[12px] font-medium inline-flex items-center gap-1.5"
                >
                  {savingPdf ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FileDown className="w-3.5 h-3.5" />
                  )}
                  <span>{savingPdf ? tr('Сохранение копии...', 'Saving copy...') : tr('Сохранить офлайн-копию', 'Save offline copy')}</span>
                </button>
              )}
            </section>

            {/* On-demand AI TL;DR Summary Section (shown when AI is configured or summary already saved) */}
            {(aiConfigured || savedSummary) && (
              <section className="p-3.5 rounded-lg bg-[#F6F7F9] dark:bg-[#25272C] border border-[#E6E8EC] dark:border-[#32353B] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[13px] font-semibold text-[#181A1F] dark:text-[#F1F3F5] flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4 text-[#0B72E7] dark:text-[#58A6FF] shrink-0" />
                    <span>{tr('Краткая выжимка (TL;DR)', 'AI Summary (TL;DR)')}</span>
                  </h3>
                  {savedSummary && aiConfigured && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={Boolean(aiBusy)}
                        onClick={() => handleGenerateSummary(false)}
                        title={tr('Обновить выжимку', 'Regenerate summary')}
                        className="h-6 px-2 rounded text-[11.5px] text-[#5F6672] dark:text-[#A1A7B3] hover:text-[#0B72E7] dark:hover:text-[#58A6FF] inline-flex items-center gap-1 disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3 h-3 ${aiBusy === 'summary' ? 'animate-spin' : ''}`} />
                        <span>{tr('Обновить', 'Refresh')}</span>
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(aiBusy)}
                        onClick={handleDeleteSummary}
                        title={tr('Удалить выжимку', 'Delete summary')}
                        aria-label={tr('Удалить выжимку', 'Delete summary')}
                        className="w-6 h-6 rounded flex items-center justify-center text-[#8B929E] hover:text-red-600 hover:bg-red-500/10 disabled:opacity-50"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>

                {savedSummary ? (
                  <div className="space-y-2.5">
                    {savedSummary.tldr && (
                      <p className="text-[13px] leading-relaxed text-[#181A1F] dark:text-[#F1F3F5]">
                        {savedSummary.tldr}
                      </p>
                    )}

                    {savedSummary.bullets.length > 0 && (
                      <ul className="space-y-1.5 pl-4 list-disc text-[12.5px] leading-relaxed text-[#2C313A] dark:text-[#D3D7DF]">
                        {savedSummary.bullets.map((point, idx) => (
                          <li key={idx}>{point}</li>
                        ))}
                      </ul>
                    )}

                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={handleCopySummary}
                        className="h-7 px-2.5 rounded-md bg-white dark:bg-[#2E3138] border border-[#D4DCE6] dark:border-[#3F434D] text-[11.5px] font-medium text-[#2C313A] dark:text-[#E5E7EB] hover:border-[#0B72E7] inline-flex items-center gap-1.5"
                      >
                        {summaryCopied ? (
                          <Check className="w-3 h-3 text-[#16A34A]" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>{summaryCopied ? tr('Скопировано', 'Copied') : tr('Копировать', 'Copy')}</span>
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={handleSaveSummaryToNote}
                        className="h-7 px-2.5 rounded-md bg-white dark:bg-[#2E3138] border border-[#D4DCE6] dark:border-[#3F434D] text-[11.5px] font-medium text-[#2C313A] dark:text-[#E5E7EB] hover:border-[#0B72E7] inline-flex items-center gap-1.5 disabled:opacity-50"
                      >
                        {summarySavedToNote ? (
                          <Check className="w-3 h-3 text-[#16A34A]" />
                        ) : (
                          <FileText className="w-3 h-3" />
                        )}
                        <span>{summarySavedToNote ? tr('Добавлено в заметку', 'Added to note') : tr('В заметку', 'Add to note')}</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <p className="text-[12px] text-[#5F6672] dark:text-[#A1A7B3] leading-relaxed">
                      {tr(
                        'ИИ прочитает сохранённый текст статьи (или загрузит страницу) и соберёт 3–5 главных тезисов.',
                        'AI will read the saved article text (or fetch the page) and distill 3–5 key takeaways.'
                      )}
                    </p>
                    <button
                      type="button"
                      disabled={Boolean(aiBusy)}
                      onClick={() => handleGenerateSummary(false)}
                      className="h-8 px-3.5 rounded-md bg-[#0B72E7] hover:bg-[#0960C5] disabled:opacity-60 text-white text-[12px] font-medium inline-flex items-center gap-1.5"
                    >
                      {aiBusy === 'summary' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" />
                      )}
                      <span>{aiBusy === 'summary' ? tr('Составление выжимки...', 'Summarizing...') : tr('Сделать выжимку', 'Summarize')}</span>
                    </button>
                  </div>
                )}
              </section>
            )}

            {/* Highlights Composer */}
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-[13px] font-semibold text-[#181A1F] dark:text-[#F1F3F5] flex items-center gap-1.5">
                  <Highlighter className="w-4 h-4 text-[#D97706]" />
                  <span>{tr('Выделения и цитаты', 'Highlights & Quotes')}</span>
                </h3>
                <span className="text-[11.5px] tabular-nums text-[#8B929E]">
                  {bookmark.highlights.length}
                </span>
              </div>

              <form onSubmit={handleAddHighlight} className="space-y-2">
                <textarea
                  rows={2}
                  value={hlText}
                  onChange={(e) => setHlText(e.target.value)}
                  placeholder={tr('Сохранить важную цитату со страницы...', 'Save an important quote from the page...')}
                  className="w-full px-3 py-2 rounded-lg text-[13px] bg-[#F6F7F9] dark:bg-[#26282C] border border-[#E6E8EC] dark:border-[#32353B] focus:border-[#0B72E7] focus:outline-none resize-none"
                />
                <input
                  type="text"
                  value={hlNote}
                  onChange={(e) => setHlNote(e.target.value)}
                  placeholder={tr('Комментарий к выделению (необязательно)', 'Comment on highlight (optional)')}
                  className="w-full h-8 px-3 rounded-lg text-[12.5px] bg-[#F6F7F9] dark:bg-[#26282C] border border-[#E6E8EC] dark:border-[#32353B] focus:border-[#0B72E7] focus:outline-none"
                />
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    {(Object.keys(HIGHLIGHT_STYLES) as HighlightColor[]).map((colorKey) => (
                      <button
                        key={colorKey}
                        type="button"
                        title={isEn ? HIGHLIGHT_STYLES[colorKey].labelEn : HIGHLIGHT_STYLES[colorKey].label}
                        onClick={() => setHlColor(colorKey)}
                        className={`w-5 h-5 rounded-full flex items-center justify-center transition-transform ${
                          hlColor === colorKey ? 'ring-2 ring-offset-2 ring-[#0B72E7] dark:ring-offset-[#1E1F23] scale-105' : ''
                        }`}
                      >
                        <span className={`w-4 h-4 rounded-full ${HIGHLIGHT_STYLES[colorKey].dot}`} />
                      </button>
                    ))}
                  </div>
                  <button
                    type="submit"
                    disabled={addingHl || !hlText.trim()}
                    className="h-8 px-3 rounded-md bg-[#0B72E7] hover:bg-[#0960C5] disabled:opacity-50 text-white text-[12px] font-medium inline-flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{tr('Добавить', 'Add')}</span>
                  </button>
                </div>
              </form>

              {bookmark.highlights.length > 0 && (
                <div className="space-y-2 pt-1">
                  {bookmark.highlights.map((hl) => {
                    const style = HIGHLIGHT_STYLES[hl.color] || HIGHLIGHT_STYLES.yellow;
                    return (
                      <div
                        key={hl.id}
                        className={`p-3 rounded-lg border text-[13px] space-y-1.5 ${style.bg}`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-[#181A1F] dark:text-[#F1F3F5] leading-relaxed">{hl.text}</p>
                          <button
                            type="button"
                            onClick={() => handleDeleteHighlight(hl.id)}
                            aria-label={tr('Удалить выделение', 'Delete highlight')}
                            className="text-[#8B929E] hover:text-red-600 shrink-0"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        {hl.note && (
                          <p className="text-[12px] text-[#5F6672] dark:text-[#CBD5E1]">{hl.note}</p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Offline Reader Snapshot */}
            <section className="pt-3 border-t border-[#ECEEF2] dark:border-[#2B2D32] space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-[13px] font-semibold text-[#181A1F] dark:text-[#F1F3F5]">
                  {tr('Постоянная офлайн-копия', 'Permanent Text Copy')}
                </h3>
                <button
                  type="button"
                  onClick={handleRefreshMetadata}
                  disabled={refreshing}
                  className="text-[12px] text-[#0B72E7] dark:text-[#58A6FF] hover:underline inline-flex items-center gap-1 disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${refreshing ? 'animate-spin' : ''}`} />
                  <span>{readerContent ? tr('Обновить', 'Refresh') : tr('Скачать текст', 'Download text')}</span>
                </button>
              </div>

              {readerContent ? (
                <div className="space-y-3 text-[13.5px] leading-[1.65] text-[#2C313A] dark:text-[#D3D7DF] bg-[#F8F9FB] dark:bg-[#25272C] border border-[#E6E8EC] dark:border-[#32353B] rounded-lg p-3.5">
                  {readerContent.split('\n\n').map((para, idx) => (
                    <p key={idx}>{para}</p>
                  ))}
                </div>
              ) : (
                <p className="text-[12.5px] text-[#8B929E] leading-relaxed">
                  {tr(
                    'Текстовая копия ещё не сохранена. Нажмите «Скачать текст», чтобы сохранить содержимое страницы локально в SQLite на вашем сервере.',
                    'Text copy is not saved yet. Click "Download text" to store the page content locally in SQLite on your server.'
                  )}
                </p>
              )}
            </section>
          </div>
        )}
      </div>

      {/* Footer Actions */}
      <div className="px-4 py-3 border-t border-[#E6E8EC] dark:border-[#2B2D32] flex items-center justify-between gap-2 shrink-0">
        {bookmark.is_trashed ? (
          <>
            <button
              type="button"
              onClick={() => onDeletePermanent(bookmark)}
              className="h-9 px-3 rounded-lg text-[12.5px] font-medium text-red-600 dark:text-red-400 hover:bg-red-500/10 inline-flex items-center gap-1.5"
            >
              <Trash2 className="w-4 h-4" />
              <span>{tr('Удалить навсегда', 'Delete permanently')}</span>
            </button>
            <button
              type="button"
              onClick={() => onRestore(bookmark)}
              className="h-9 px-4 rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-white text-[13px] font-medium inline-flex items-center gap-1.5"
            >
              <RotateCcw className="w-4 h-4" />
              <span>{tr('Восстановить', 'Restore')}</span>
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => onTrash(bookmark)}
              className="h-9 px-3 rounded-lg text-[12.5px] font-medium text-[#5F6672] dark:text-[#A1A7B3] hover:text-red-600 dark:hover:text-red-400 hover:bg-red-500/10 inline-flex items-center gap-1.5 transition-colors"
            >
              <Trash2 className="w-4 h-4" />
              <span>{tr('В корзину', 'Move to Trash')}</span>
            </button>

            {(tab === 'edit' || isLocalItem) && (
              <button
                type="button"
                onClick={handleSave}
                disabled={saving}
                className="h-9 px-4 rounded-lg bg-[#0B72E7] hover:bg-[#0960C5] disabled:opacity-60 text-white text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors"
              >
                {savedFeedback ? (
                  <>
                    <Check className="w-4 h-4" />
                    <span>{tr('Сохранено', 'Saved')}</span>
                  </>
                ) : (
                  <span>{saving ? tr('Сохранение...', 'Saving...') : tr('Сохранить', 'Save')}</span>
                )}
              </button>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
