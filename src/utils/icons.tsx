import {
  Archive,
  BookOpen,
  Bookmark as BookmarkIcon,
  Briefcase,
  Calendar,
  Camera,
  Cloud,
  Code,
  Coffee,
  Compass,
  Cpu,
  Database,
  Dumbbell,
  FileText,
  Film,
  Flame,
  Folder,
  Gamepad2,
  Globe,
  GraduationCap,
  Headphones,
  Heart,
  Home,
  Image as ImageIcon,
  Layers,
  Lightbulb,
  Link2,
  ListChecks,
  Lock,
  MapPin,
  Music,
  Newspaper,
  Palette,
  PlayCircle,
  Rocket,
  Server,
  Shield,
  ShoppingBag,
  Sparkles,
  Star,
  StickyNote,
  Terminal,
  Type,
  Utensils,
  Wallet,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import type { BookmarkType } from '../types';
import { getCurrentLang, trStatic } from '../i18n';

export const COLLECTION_ICONS: Record<string, { icon: LucideIcon; label: string; labelEn: string }> = {
  folder: { icon: Folder, label: 'Папка', labelEn: 'Folder' },
  server: { icon: Server, label: 'Сервер', labelEn: 'Server' },
  cpu: { icon: Cpu, label: 'Железо', labelEn: 'Hardware' },
  layers: { icon: Layers, label: 'Слои', labelEn: 'Layers' },
  palette: { icon: Palette, label: 'Дизайн', labelEn: 'Design' },
  type: { icon: Type, label: 'Шрифты', labelEn: 'Typography' },
  code: { icon: Code, label: 'Код', labelEn: 'Code' },
  terminal: { icon: Terminal, label: 'Терминал', labelEn: 'Terminal' },
  database: { icon: Database, label: 'База данных', labelEn: 'Database' },
  'book-open': { icon: BookOpen, label: 'Чтение', labelEn: 'Reading' },
  compass: { icon: Compass, label: 'Вдохновение', labelEn: 'Inspiration' },
  globe: { icon: Globe, label: 'Веб', labelEn: 'Web' },
  bookmark: { icon: BookmarkIcon, label: 'Закладки', labelEn: 'Bookmarks' },
  star: { icon: Star, label: 'Важное', labelEn: 'Important' },
  camera: { icon: Camera, label: 'Фото', labelEn: 'Photos' },
  film: { icon: Film, label: 'Видео', labelEn: 'Videos' },
  music: { icon: Music, label: 'Музыка', labelEn: 'Music' },
  briefcase: { icon: Briefcase, label: 'Работа', labelEn: 'Work' },
  home: { icon: Home, label: 'Дом', labelEn: 'Home' },
  archive: { icon: Archive, label: 'Архив', labelEn: 'Archive' },
  sparkles: { icon: Sparkles, label: 'ИИ и магия', labelEn: 'AI & Magic' },
  rocket: { icon: Rocket, label: 'Стартапы и запуск', labelEn: 'Launches & Startups' },
  flame: { icon: Flame, label: 'Горячее', labelEn: 'Trending' },
  heart: { icon: Heart, label: 'Любимое', labelEn: 'Favorites' },
  lightbulb: { icon: Lightbulb, label: 'Идеи', labelEn: 'Ideas' },
  'graduation-cap': { icon: GraduationCap, label: 'Обучение', labelEn: 'Learning' },
  newspaper: { icon: Newspaper, label: 'Новости', labelEn: 'News' },
  'shopping-bag': { icon: ShoppingBag, label: 'Покупки', labelEn: 'Shopping' },
  wallet: { icon: Wallet, label: 'Финансы', labelEn: 'Finance' },
  shield: { icon: Shield, label: 'Безопасность', labelEn: 'Security' },
  wrench: { icon: Wrench, label: 'Инструменты', labelEn: 'Tools' },
  'gamepad-2': { icon: Gamepad2, label: 'Игры', labelEn: 'Gaming' },
  headphones: { icon: Headphones, label: 'Подкасты', labelEn: 'Podcasts' },
  'map-pin': { icon: MapPin, label: 'Путешествия', labelEn: 'Travel' },
  utensils: { icon: Utensils, label: 'Рецепты и еда', labelEn: 'Food & Recipes' },
  dumbbell: { icon: Dumbbell, label: 'Спорт', labelEn: 'Fitness' },
  coffee: { icon: Coffee, label: 'Отдых', labelEn: 'Relax' },
  cloud: { icon: Cloud, label: 'Облако', labelEn: 'Cloud' },
  lock: { icon: Lock, label: 'Личное', labelEn: 'Private' },
  calendar: { icon: Calendar, label: 'Планы', labelEn: 'Planning' },
};

export const COLLECTION_EMOJIS = [
  '📁', '🚀', '💡', '🔥', '⭐', '❤️', '🧠', '🤖', '💻', '🛠️',
  '🎨', '📸', '🎬', '🎧', '📚', '📝', '📰', '🌐', '☁️', '🔒',
  '💼', '💰', '🛒', '🏠', '✈️', '🗺️', '🍕', '☕', '🏋️', '🎮',
  '🧪', '📊', '📅', '🎯', '📌', '🔖', '⚡', '🌿', '🎵', '🧩',
];

export const COLLECTION_COLORS = [
  '#0B72E7',
  '#2563EB',
  '#0284C7',
  '#0D9488',
  '#16A34A',
  '#D97706',
  '#EA580C',
  '#DC2626',
  '#DB2777',
  '#7C3AED',
  '#64748B',
];

export function isEmojiCollectionIcon(name: string): boolean {
  const trimmed = (name || '').trim();
  if (!trimmed || COLLECTION_ICONS[trimmed]) return false;
  return !/^[a-z0-9_-]+$/i.test(trimmed);
}

export function extractFirstGrapheme(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  const IntlWithSeg = Intl as unknown as {
    Segmenter?: new (
      locale?: string,
      options?: { granularity?: 'grapheme' | 'word' | 'sentence' }
    ) => { segment: (s: string) => Iterable<{ segment: string }> };
  };
  if (typeof IntlWithSeg.Segmenter === 'function') {
    const segmenter = new IntlWithSeg.Segmenter(undefined, { granularity: 'grapheme' });
    for (const part of segmenter.segment(trimmed)) {
      return part.segment;
    }
  }
  return Array.from(trimmed)[0] || '';
}

export function getCollectionIcon(name: string): LucideIcon {
  return COLLECTION_ICONS[name]?.icon || Folder;
}

export function CollectionIconView({
  icon,
  color,
  className = 'w-4 h-4 shrink-0',
}: {
  icon: string;
  color?: string;
  className?: string;
}) {
  if (isEmojiCollectionIcon(icon)) {
    return (
      <span
        aria-hidden="true"
        className="w-4 h-4 shrink-0 inline-flex items-center justify-center text-[14px] leading-none select-none"
      >
        {icon}
      </span>
    );
  }
  const Icon = getCollectionIcon(icon);
  return <Icon className={className} style={color ? { color } : undefined} strokeWidth={1.85} />;
}

export function getBookmarkTypeMeta(type: BookmarkType): {
  label: string;
  icon: LucideIcon;
} {
  switch (type) {
    case 'article':
      return { label: trStatic('Статья', 'Article'), icon: BookOpen };
    case 'video':
      return { label: trStatic('Видео', 'Video'), icon: PlayCircle };
    case 'image':
      return { label: trStatic('Изображение', 'Image'), icon: ImageIcon };
    case 'document':
      return { label: trStatic('Документ', 'Document'), icon: FileText };
    case 'note':
      return { label: trStatic('Заметка', 'Note'), icon: StickyNote };
    case 'todo':
      return { label: trStatic('Задачи', 'Tasks'), icon: ListChecks };
    default:
      return { label: trStatic('Ссылка', 'Link'), icon: Link2 };
  }
}

const CURRENT_YEAR = new Date().getFullYear();
const SAME_YEAR_DATE_FMT_RU = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'short',
});
const OTHER_YEAR_DATE_FMT_RU = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});
const SAME_YEAR_DATE_FMT_EN = new Intl.DateTimeFormat('en-US', {
  day: 'numeric',
  month: 'short',
});
const OTHER_YEAR_DATE_FMT_EN = new Intl.DateTimeFormat('en-US', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});
const SHORT_DATE_CACHE = new Map<string, string>();

export function formatShortDate(isoString: string): string {
  if (!isoString) return '';
  const lang = getCurrentLang();
  const cacheKey = `${lang}:${isoString}`;
  const cached = SHORT_DATE_CACHE.get(cacheKey);
  if (cached !== undefined) return cached;

  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';
  const sameFmt = lang === 'en' ? SAME_YEAR_DATE_FMT_EN : SAME_YEAR_DATE_FMT_RU;
  const otherFmt = lang === 'en' ? OTHER_YEAR_DATE_FMT_EN : OTHER_YEAR_DATE_FMT_RU;
  const formatted =
    date.getFullYear() === CURRENT_YEAR ? sameFmt.format(date) : otherFmt.format(date);

  if (SHORT_DATE_CACHE.size > 4000) SHORT_DATE_CACHE.clear();
  SHORT_DATE_CACHE.set(cacheKey, formatted);
  return formatted;
}

export function formatBytes(bytes: number): string {
  const isEn = getCurrentLang() === 'en';
  if (bytes < 1024) return `${bytes} ${isEn ? 'B' : 'Б'}`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} ${isEn ? 'KB' : 'КБ'}`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} ${isEn ? 'MB' : 'МБ'}`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} ${isEn ? 'GB' : 'ГБ'}`;
}

const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'www.youtu.be',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

export function extractYouTubeVideoId(url: string): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (!YOUTUBE_HOSTS.has(host)) return null;

    if (host.includes('youtu.be')) {
      const id = parsed.pathname.split('/').filter(Boolean)[0] || '';
      return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    }

    const vParam = parsed.searchParams.get('v');
    if (vParam && /^[A-Za-z0-9_-]{11}$/.test(vParam)) {
      return vParam;
    }

    const segments = parsed.pathname.split('/').filter(Boolean);
    if (
      segments.length >= 2 &&
      (segments[0] === 'shorts' || segments[0] === 'embed' || segments[0] === 'live' || segments[0] === 'v') &&
      /^[A-Za-z0-9_-]{11}$/.test(segments[1])
    ) {
      return segments[1];
    }

    return null;
  } catch {
    return null;
  }
}

export function isYouTubeUrl(url: string): boolean {
  return extractYouTubeVideoId(url) !== null;
}

export function isSafeExternalHref(url: string): boolean {
  if (!url || (!url.startsWith('https://') && !url.startsWith('http://'))) {
    return false;
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function getWaybackMachineUrl(url: string): string | null {
  if (!isSafeExternalHref(url)) return null;
  return `https://web.archive.org/web/${url}`;
}

export function getProxyOpenUrl(bookmarkId: string): string {
  return `/api/bookmarks/${encodeURIComponent(bookmarkId)}/proxy-open?lang=${getCurrentLang()}`;
}

const GITHUB_RESERVED = new Set([
  'about', 'account', 'apps', 'blog', 'codespaces', 'collections', 'contact',
  'copilot', 'customer-stories', 'discussions', 'enterprise', 'events', 'explore',
  'features', 'followers', 'following', 'gist', 'issues', 'join', 'login', 'logout',
  'marketplace', 'new', 'notifications', 'organizations', 'orgs', 'packages', 'pricing',
  'projects', 'pulls', 'readme', 'repositories', 'search', 'security', 'settings',
  'signup', 'site', 'sponsors', 'stars', 'team', 'topics', 'trending', 'users', 'watching',
]);

export function parseGitHubRepoKey(url: string): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (host !== 'github.com' && host !== 'www.github.com') return null;
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length < 2) return null;
    const owner = decodeURIComponent(parts[0]).trim();
    let repo = decodeURIComponent(parts[1]).trim();
    if (repo.endsWith('.git')) repo = repo.slice(0, -4);
    if (!owner || !repo || GITHUB_RESERVED.has(owner.toLowerCase())) return null;
    return `${owner}/${repo}`.toLowerCase();
  } catch {
    return null;
  }
}

