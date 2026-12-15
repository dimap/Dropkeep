import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronRight,
  Container,
  Copy,
  Database,
  Download,
  ExternalLink,
  FileDown,
  Globe,
  GripVertical,
  KeyRound,
  LayoutGrid,
  LayoutList,
  Loader2,
  Lock,
  LogOut,
  Pencil,
  Plus,
  Puzzle,
  Rows3,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Star,
  Trash2,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import { api, setAuthToken } from '../api';
import type {
  AiStatus,
  ApiTokenRecord,
  AppPreferences,
  AppTheme,
  AuthStatus,
  BookmarkClickAction,
  CardButtonId,
  FallbackCoverStyle,
  SmartStats,
  TelegramBotStatus,
  ViewMode,
} from '../types';
import { formatBytes } from '../utils/icons';
import { PWAInstallButton } from './PWAInstallButton';
import { useI18n } from '../i18n';

function getDefaultAppBaseUrl(): string {
  if (typeof window === 'undefined') return 'http://localhost:3000';
  const path = window.location.pathname.replace(/\/+$/, '');
  return `${window.location.origin}${path}`;
}

function normalizeAppBaseUrl(raw: string): string | null {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.origin}${cleanPath}`;
  } catch {
    return null;
  }
}

function buildBookmarkletCode(baseUrl: string): string {
  const target = JSON.stringify(`${baseUrl}/`);
  return `javascript:(function(){var u=location.href,t=document.title||'',s='';try{s=(window.getSelection?window.getSelection().toString():'').trim().slice(0,500);}catch(e){}if(!s){var m=document.querySelector('meta[name="description"],meta[property="og:description"]');if(m&&m.content)s=m.content.trim().slice(0,500);}var p='?add=1&url='+encodeURIComponent(u)+'&title='+encodeURIComponent(t)+(s?'&excerpt='+encodeURIComponent(s):'');var w=window.open(${target}+p,'_blank');if(!w)location.href=${target}+p;})();`;
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

interface SettingsModalProps {
  stats: SmartStats;
  authStatus: AuthStatus;
  preferences: AppPreferences;
  onUpdatePreferences: (patch: Partial<AppPreferences>) => void;
  onClose: () => void;
  onDataChanged: () => void;
  onAuthChanged: (status: AuthStatus) => void;
}

const DOCKER_COMPOSE_SNIPPET_RU = `services:
  dropkeep:
    image: ghcr.io/dimap/dropkeep:latest
    container_name: dropkeep
    restart: unless-stopped
    ports:
      - "3000:3000"
    environment:
      - NODE_ENV=production
      - DATA_DIR=/data
      # Опционально: прокси для сборщика метаданных и офлайн-копий (HTTP/HTTPS/SOCKS5):
      # SCRAPER_PROXY_MODE=fallback (по умолчанию — только при сбое прямого запроса) или always
      # - SCRAPER_PROXY_URL=socks5h://gluetun:1080
      # - SCRAPER_PROXY_MODE=fallback
      # Своя OpenAI-совместимая ИИ-модель (OpenAI / OpenRouter / Ollama / vLLM):
      - AI_API_URL=\${AI_API_URL:-}
      - AI_API_KEY=\${AI_API_KEY:-}
      - AI_MODEL=\${AI_MODEL:-}
      # Раскомментируйте для защиты паролем:
      # - APP_PASSWORD=your-strong-password
    volumes:
      - dropkeep_data:/data

  # Gotenberg больше НЕ нужен для офлайн-копий (полная HTML-копия со стилями работает встроенно).
  # Нужен только если хотите скриншоты обложек для сайтов без og:image:
  # docker compose --profile screenshots up -d
  gotenberg:
    image: gotenberg/gotenberg:8
    container_name: dropkeep-gotenberg
    profiles: ["screenshots"]
    restart: unless-stopped

volumes:
  dropkeep_data:`;

const DOCKER_COMPOSE_SNIPPET_EN = `services:
  dropkeep:
    image: ghcr.io/dimap/dropkeep:latest
    container_name: dropkeep
    restart: unless-stopped
    ports:
      - "3000:3000"
    environment:
      - NODE_ENV=production
      - DATA_DIR=/data
      # Optional: proxy for metadata scraper & offline snapshots (HTTP/HTTPS/SOCKS5):
      # SCRAPER_PROXY_MODE=fallback (default — only when direct request fails) or always
      # - SCRAPER_PROXY_URL=socks5h://gluetun:1080
      # - SCRAPER_PROXY_MODE=fallback
      # Custom OpenAI-compatible AI model (OpenAI / OpenRouter / Ollama / vLLM):
      - AI_API_URL=\${AI_API_URL:-}
      - AI_API_KEY=\${AI_API_KEY:-}
      - AI_MODEL=\${AI_MODEL:-}
      # Uncomment to enable password protection:
      # - APP_PASSWORD=your-strong-password
    volumes:
      - dropkeep_data:/data

  # Gotenberg is NO LONGER required for offline copies (full styled HTML snapshots work built-in).
  # Only needed if you want rendered cover screenshots for sites without og:image:
  # docker compose --profile screenshots up -d
  gotenberg:
    image: gotenberg/gotenberg:8
    container_name: dropkeep-gotenberg
    profiles: ["screenshots"]
    restart: unless-stopped

volumes:
  dropkeep_data:`;

const AI_ENV_SNIPPET_RU = `# OpenAI / OpenRouter / DeepSeek / LiteLLM:
AI_API_URL=https://openrouter.ai/api/v1
AI_API_KEY=your-api-key
AI_MODEL=openai/gpt-4o-mini

# Или локальная Ollama на вашем сервере (API-ключ не обязателен):
# AI_API_URL=http://host.docker.internal:11434/v1
# AI_API_KEY=
# AI_MODEL=qwen2.5:7b`;

const AI_ENV_SNIPPET_EN = `# OpenAI / OpenRouter / DeepSeek / LiteLLM:
AI_API_URL=https://openrouter.ai/api/v1
AI_API_KEY=your-api-key
AI_MODEL=openai/gpt-4o-mini

# Or local Ollama on your server (API key optional):
# AI_API_URL=http://host.docker.internal:11434/v1
# AI_API_KEY=
# AI_MODEL=qwen2.5:7b`;

const THEME_OPTIONS: Array<{
  id: AppTheme;
  label: string;
  labelEn: string;
  sidebarBg: string;
  sidebarLine: string;
  mainBg: string;
  cardBg: string;
}> = [
  {
    id: 'light',
    label: 'Светлая',
    labelEn: 'Light',
    sidebarBg: '#F1F3F6',
    sidebarLine: '#C5CCD6',
    mainBg: '#FFFFFF',
    cardBg: '#E6E9EF',
  },
  {
    id: 'dark',
    label: 'Тёмная',
    labelEn: 'Dark',
    sidebarBg: '#1E2024',
    sidebarLine: '#484D57',
    mainBg: '#2A2C32',
    cardBg: '#3D414A',
  },
  {
    id: 'dark-sidebar',
    label: 'Тёмная панель',
    labelEn: 'Dark sidebar',
    sidebarBg: '#1E2024',
    sidebarLine: '#4F5561',
    mainBg: '#FFFFFF',
    cardBg: '#E4E7EE',
  },
  {
    id: 'sepia',
    label: 'Сепия',
    labelEn: 'Sepia',
    sidebarBg: '#EFE5CE',
    sidebarLine: '#C2B496',
    mainBg: '#FAF5E8',
    cardBg: '#E6DAC0',
  },
];

const FALLBACK_COVER_OPTIONS: Array<{
  id: FallbackCoverStyle;
  label: string;
  labelEn: string;
  description: string;
  descriptionEn: string;
}> = [
  {
    id: 'minimal',
    label: 'Спокойный',
    labelEn: 'Minimal',
    description: 'Ровный нейтральный фон без узора',
    descriptionEn: 'Clean neutral background without pattern',
  },
  {
    id: 'soft-tint',
    label: 'Оттенок',
    labelEn: 'Tint',
    description: 'Мягкий пастельный тон по сайту',
    descriptionEn: 'Soft pastel tint derived from domain',
  },
  {
    id: 'monochrome',
    label: 'Монохром',
    labelEn: 'Monochrome',
    description: 'Буква домена на сдержанном фоне',
    descriptionEn: 'Domain initial on muted background',
  },
  {
    id: 'paper',
    label: 'Тёплый',
    labelEn: 'Warm paper',
    description: 'Кремовая бумага для глаз',
    descriptionEn: 'Gentle cream paper texture',
  },
  {
    id: 'dots',
    label: 'Точки',
    labelEn: 'Dots',
    description: 'Деликатная еле заметная сетка',
    descriptionEn: 'Subtle dotted grid pattern',
  },
];

const CARD_BUTTON_OPTIONS: Array<{
  id: CardButtonId;
  label: string;
  labelEn: string;
  icon: typeof Pencil;
}> = [
  { id: 'edit', label: 'Редактировать', labelEn: 'Edit', icon: Pencil },
  { id: 'open', label: 'Открыть сайт', labelEn: 'Open website', icon: ExternalLink },
  { id: 'copy', label: 'Копировать ссылку', labelEn: 'Copy link', icon: Copy },
  { id: 'pdf', label: 'Офлайн-копия', labelEn: 'Offline copy', icon: FileDown },
  { id: 'favorite', label: 'Избранное', labelEn: 'Favorite', icon: Star },
  { id: 'trash', label: 'В корзину', labelEn: 'Move to Trash', icon: Trash2 },
];

const VIEW_MODE_OPTIONS: Array<{
  id: ViewMode;
  label: string;
  labelEn: string;
  icon: typeof LayoutGrid;
}> = [
  { id: 'grid', label: 'Карточки', labelEn: 'Grid', icon: LayoutGrid },
  { id: 'masonry', label: 'Плитка', labelEn: 'Masonry', icon: LayoutGrid },
  { id: 'list', label: 'Список', labelEn: 'List', icon: LayoutList },
  { id: 'headlines', label: 'Заголовки', labelEn: 'Headlines', icon: Rows3 },
];

const CLICK_ACTION_OPTIONS: Array<{
  id: BookmarkClickAction;
  label: string;
  labelEn: string;
}> = [
  { id: 'new_tab', label: 'Открыть в новой вкладке', labelEn: 'Open in new tab' },
  { id: 'same_tab', label: 'Открыть в текущей вкладке', labelEn: 'Open in current tab' },
  { id: 'inspector', label: 'Открыть предпросмотр', labelEn: 'Open inspector panel' },
];

export function SettingsModal({
  stats,
  authStatus,
  preferences,
  onUpdatePreferences,
  onClose,
  onDataChanged,
  onAuthChanged,
}: SettingsModalProps) {
  const { lang, isEn, tr, setLang } = useI18n();
  const [tab, setTab] = useState<'app' | 'data' | 'tools' | 'security'>('app');

  // Data tab state
  const [importStatus, setImportStatus] = useState('');
  const [importError, setImportError] = useState('');
  const [importing, setImporting] = useState(false);
  const [deleteAllConfirming, setDeleteAllConfirming] = useState(false);
  const [deleteCollectionsToo, setDeleteCollectionsToo] = useState(false);
  const [deletingAll, setDeletingAll] = useState(false);
  const [deleteAllStatus, setDeleteAllStatus] = useState('');
  const [deleteAllError, setDeleteAllError] = useState('');

  // Tools tab state
  const [copiedCompose, setCopiedCompose] = useState(false);
  const [copiedAiEnv, setCopiedAiEnv] = useState(false);
  const [showAiEnv, setShowAiEnv] = useState(false);
  const [showDockerCompose, setShowDockerCompose] = useState(false);
  const [bookmarkletBaseUrl, setBookmarkletBaseUrl] = useState<string>(() => getDefaultAppBaseUrl());
  const [copiedBookmarklet, setCopiedBookmarklet] = useState(false);
  const [bookmarkletClickHint, setBookmarkletClickHint] = useState(false);
  const [downloadingExt, setDownloadingExt] = useState(false);
  const [extDownloadError, setExtDownloadError] = useState('');
  const bookmarkletLinkRef = useRef<HTMLAnchorElement | null>(null);

  const normalizedBookmarkletBase = useMemo(
    () => normalizeAppBaseUrl(bookmarkletBaseUrl),
    [bookmarkletBaseUrl]
  );
  const bookmarkletCode = useMemo(
    () => buildBookmarkletCode(normalizedBookmarkletBase || getDefaultAppBaseUrl()),
    [normalizedBookmarkletBase]
  );

  useEffect(() => {
    const el = bookmarkletLinkRef.current;
    if (!el) return;
    el.setAttribute('href', bookmarkletCode);
  }, [tab, bookmarkletCode]);

  const handleDownloadBookmarkletHtml = () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const labelText = tr('+ Сохранить в Dropkeep', '+ Save to Dropkeep');
    const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<!-- This is an automatically generated file. -->
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Dropkeep Bookmarklet</TITLE>
<H1>Dropkeep</H1>
<DL><p>
    <DT><A HREF="${escapeHtmlAttr(bookmarkletCode)}" ADD_DATE="${nowSec}">${escapeHtmlAttr(labelText)}</A>
</DL><p>
`;
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = 'dropkeep-bookmarklet.html';
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
  };

  const [aiStatus, setAiStatus] = useState<AiStatus | null>(null);
  const [aiTesting, setAiTesting] = useState(false);
  const [aiTestMsg, setAiTestMsg] = useState('');
  const [aiTestError, setAiTestError] = useState('');

  // Telegram Bot state (Tools tab)
  const [tgStatus, setTgStatus] = useState<TelegramBotStatus | null>(null);
  const [tgTokenInput, setTgTokenInput] = useState('');
  const [tgUserIdInput, setTgUserIdInput] = useState('');
  const [tgSaving, setTgSaving] = useState(false);
  const [tgTesting, setTgTesting] = useState(false);
  const [tgPairingLoading, setTgPairingLoading] = useState(false);
  const [tgMessage, setTgMessage] = useState('');
  const [tgError, setTgError] = useState('');
  const [copiedPairCmd, setCopiedPairCmd] = useState(false);

  const [newPassword, setNewPassword] = useState('');
  const [secMessage, setSecMessage] = useState('');
  const [secError, setSecError] = useState('');
  const [secLoading, setSecLoading] = useState(false);

  // API tokens & CORS state (Security tab)
  const [apiTokens, setApiTokens] = useState<ApiTokenRecord[]>([]);
  const [tokensLoading, setTokensLoading] = useState(false);
  const [newTokenName, setNewTokenName] = useState('');
  const [creatingToken, setCreatingToken] = useState(false);
  const [createdRawToken, setCreatedRawToken] = useState<{ name: string; rawToken: string } | null>(null);
  const [copiedRawToken, setCopiedRawToken] = useState(false);
  const [copiedServerUrl, setCopiedServerUrl] = useState(false);
  const [revokingTokenId, setRevokingTokenId] = useState<string | null>(null);
  const [tokenError, setTokenError] = useState('');

  const [corsOriginsText, setCorsOriginsText] = useState('');
  const [corsEnvOrigins, setCorsEnvOrigins] = useState<string[]>([]);
  const [corsSaving, setCorsSaving] = useState(false);
  const [corsMessage, setCorsMessage] = useState('');
  const [corsError, setCorsError] = useState('');
  const [showCorsAdvanced, setShowCorsAdvanced] = useState(false);

  useEffect(() => {
    api
      .getAiStatus()
      .then(setAiStatus)
      .catch(() => {
        setAiStatus({ configured: false, endpointHost: '', model: '', hasApiKey: false });
      });
  }, []);

  useEffect(() => {
    if (tab !== 'tools') return;
    let active = true;
    api
      .getTelegramStatus()
      .then((res) => {
        if (active) setTgStatus(res);
      })
      .catch(() => {
        // ignore if unavailable (e.g. token-restricted)
      });
    return () => {
      active = false;
    };
  }, [tab]);

  useEffect(() => {
    if (tab !== 'security') return;
    let active = true;
    setTokensLoading(true);
    setTokenError('');
    Promise.all([api.listApiTokens(), api.getCorsSettings()])
      .then(([tokensRes, corsRes]) => {
        if (!active) return;
        setApiTokens(tokensRes.tokens);
        setCorsOriginsText(corsRes.origins.join('\n'));
        setCorsEnvOrigins(corsRes.envOrigins);
        if (corsRes.origins.length > 0 || corsRes.envOrigins.length > 0) {
          setShowCorsAdvanced(true);
        }
      })
      .catch((err) => {
        if (!active) return;
        setTokenError(err instanceof Error ? err.message : tr('Не удалось загрузить настройки доступа', 'Failed to load access settings'));
      })
      .finally(() => {
        if (active) setTokensLoading(false);
      });
    return () => {
      active = false;
    };
  }, [tab]);

  const handleToggleCardButton = (id: CardButtonId) => {
    const exists = preferences.cardButtons.includes(id);
    const next = exists
      ? preferences.cardButtons.filter((item) => item !== id)
      : [...preferences.cardButtons, id];
    onUpdatePreferences({ cardButtons: next });
  };

  const handleTestAi = async () => {
    setAiTesting(true);
    setAiTestMsg('');
    setAiTestError('');
    try {
      const res = await api.testAiConnection();
      setAiTestMsg(
        tr(
          `Подключение успешно: ${res.model} (${res.latencyMs} мс)`,
          `Connected: ${res.model} (${res.latencyMs} ms)`
        )
      );
    } catch (err) {
      setAiTestError(err instanceof Error ? err.message : tr('Ошибка проверки подключения', 'Connection test failed'));
    } finally {
      setAiTesting(false);
    }
  };

  const handleSaveTelegramToken = async (e: React.FormEvent) => {
    e.preventDefault();
    const token = tgTokenInput.trim();
    if (!token) return;
    setTgSaving(true);
    setTgError('');
    setTgMessage('');
    try {
      const updated = await api.saveTelegramConfig({ token, enabled: true });
      setTgStatus(updated);
      setTgTokenInput('');
      setTgMessage(
        updated.botUsername
          ? tr(`Бот @${updated.botUsername} подключён и запущен.`, `Bot @${updated.botUsername} connected and running.`)
          : tr('Токен сохранён, бот запущен.', 'Token saved, bot started.')
      );
    } catch (err) {
      setTgError(err instanceof Error ? err.message : tr('Не удалось подключить бота', 'Failed to connect bot'));
    } finally {
      setTgSaving(false);
    }
  };

  const handleToggleTelegramEnabled = async () => {
    if (!tgStatus) return;
    setTgSaving(true);
    setTgError('');
    setTgMessage('');
    try {
      const updated = await api.saveTelegramConfig({ enabled: !tgStatus.enabled });
      setTgStatus(updated);
    } catch (err) {
      setTgError(err instanceof Error ? err.message : tr('Не удалось изменить состояние бота', 'Failed to toggle bot status'));
    } finally {
      setTgSaving(false);
    }
  };

  const handleClearTelegramToken = async () => {
    setTgSaving(true);
    setTgError('');
    setTgMessage('');
    try {
      const updated = await api.saveTelegramConfig({ clearToken: true });
      setTgStatus(updated);
      setTgMessage(tr('Токен Telegram-бота удалён.', 'Telegram bot token removed.'));
    } catch (err) {
      setTgError(err instanceof Error ? err.message : tr('Не удалось удалить токен', 'Failed to remove token'));
    } finally {
      setTgSaving(false);
    }
  };

  const handleTestTelegram = async () => {
    setTgTesting(true);
    setTgError('');
    setTgMessage('');
    try {
      const res = await api.testTelegramBot();
      const fresh = await api.getTelegramStatus();
      setTgStatus(fresh);
      setTgMessage(
        tr(
          `Подключение успешно: @${res.username || res.name}`,
          `Connection succeeded: @${res.username || res.name}`
        )
      );
    } catch (err) {
      setTgError(err instanceof Error ? err.message : tr('Ошибка проверки Telegram-бота', 'Telegram bot check failed'));
    } finally {
      setTgTesting(false);
    }
  };

  const handleGenerateTelegramPairing = async () => {
    setTgPairingLoading(true);
    setTgError('');
    setTgMessage('');
    try {
      const res = await api.createTelegramPairingCode();
      setTgStatus((prev) =>
        prev ? { ...prev, pairingCode: res.code, pairingExpiresAt: res.expiresAt } : prev
      );
    } catch (err) {
      setTgError(err instanceof Error ? err.message : tr('Не удалось создать код привязки', 'Failed to generate pairing code'));
    } finally {
      setTgPairingLoading(false);
    }
  };

  const handleAddTelegramUserId = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = tgUserIdInput.trim();
    if (!/^-?\d{4,20}$/.test(clean) || !tgStatus) {
      setTgError(tr('Введите числовой Telegram ID (например 123456789)', 'Enter a numeric Telegram ID (e.g. 123456789)'));
      return;
    }
    setTgSaving(true);
    setTgError('');
    setTgMessage('');
    try {
      const next = Array.from(new Set([...tgStatus.allowedUsers, clean]));
      const updated = await api.saveTelegramConfig({ allowedUsers: next });
      setTgStatus(updated);
      setTgUserIdInput('');
    } catch (err) {
      setTgError(err instanceof Error ? err.message : tr('Не удалось добавить Telegram ID', 'Failed to add Telegram ID'));
    } finally {
      setTgSaving(false);
    }
  };

  const handleRemoveTelegramUserId = async (id: string) => {
    if (!tgStatus) return;
    setTgSaving(true);
    setTgError('');
    setTgMessage('');
    try {
      const next = tgStatus.allowedUsers.filter((item) => item !== id);
      const updated = await api.saveTelegramConfig({ allowedUsers: next });
      setTgStatus(updated);
    } catch (err) {
      setTgError(err instanceof Error ? err.message : tr('Не удалось удалить Telegram ID', 'Failed to remove Telegram ID'));
    } finally {
      setTgSaving(false);
    }
  };

  const handleFileUpload = async (file: File) => {
    setImporting(true);
    setImportError('');
    setImportStatus('');
    try {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.zip')) {
        const res = await api.importNotesArchive(file);
        const extras: string[] = [];
        if (res.attachmentsSaved > 0) extras.push(tr(`изображений: ${res.attachmentsSaved}`, `images: ${res.attachmentsSaved}`));
        if (res.skippedTrashed > 0) extras.push(tr(`пропущено из корзины: ${res.skippedTrashed}`, `skipped trashed: ${res.skippedTrashed}`));
        const suffix = extras.length ? ` (${extras.join(', ')})` : '';
        setImportStatus(
          tr(`Успешно импортировано заметок: ${res.imported}${suffix}`, `Imported notes: ${res.imported}${suffix}`)
        );
        onDataChanged();
        return;
      }

      const content = await file.text();
      const format: 'html' | 'json' | 'csv' | 'md' | 'txt' = lower.endsWith('.json')
        ? 'json'
        : lower.endsWith('.csv')
          ? 'csv'
          : lower.endsWith('.md')
            ? 'md'
            : lower.endsWith('.txt')
              ? 'txt'
              : 'html';
      const result = await api.importBookmarks(format, content, file.name);
      setImportStatus(
        tr(`Успешно импортировано записей: ${result.imported}`, `Imported items: ${result.imported}`)
      );
      onDataChanged();
    } catch (err) {
      setImportError(err instanceof Error ? err.message : tr('Не удалось импортировать файл', 'Failed to import file'));
    } finally {
      setImporting(false);
    }
  };

  const handleNotesFilesUpload = async (fileList: FileList) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    setImporting(true);
    setImportError('');
    setImportStatus('');
    try {
      let totalImported = 0;
      let totalSkippedTrashed = 0;
      let totalAttachments = 0;

      for (const file of files) {
        const lower = file.name.toLowerCase();
        if (lower.endsWith('.zip')) {
          const res = await api.importNotesArchive(file);
          totalImported += res.imported;
          totalSkippedTrashed += res.skippedTrashed;
          totalAttachments += res.attachmentsSaved;
        } else {
          const content = await file.text();
          const format: 'json' | 'md' | 'txt' = lower.endsWith('.json')
            ? 'json'
            : lower.endsWith('.md')
              ? 'md'
              : 'txt';
          const res = await api.importBookmarks(format, content, file.name);
          totalImported += res.imported;
        }
      }

      const extras: string[] = [];
      if (totalAttachments > 0) extras.push(tr(`изображений: ${totalAttachments}`, `images: ${totalAttachments}`));
      if (totalSkippedTrashed > 0) extras.push(tr(`пропущено из корзины: ${totalSkippedTrashed}`, `skipped trashed: ${totalSkippedTrashed}`));
      const suffix = extras.length ? ` (${extras.join(', ')})` : '';
      setImportStatus(
        tr(
          `Успешно импортировано заметок и списков: ${totalImported}${suffix}`,
          `Imported notes and task lists: ${totalImported}${suffix}`
        )
      );
      onDataChanged();
    } catch (err) {
      setImportError(err instanceof Error ? err.message : tr('Не удалось импортировать заметки', 'Failed to import notes'));
    } finally {
      setImporting(false);
    }
  };

  const handleDeleteAllBookmarks = async () => {
    setDeletingAll(true);
    setDeleteAllError('');
    setDeleteAllStatus('');
    try {
      const res = await api.deleteAllBookmarks(deleteCollectionsToo);
      setDeleteAllConfirming(false);
      setDeleteCollectionsToo(false);
      const colSuffix =
        res.removedCollections > 0
          ? tr(` и коллекций: ${res.removedCollections}`, ` and collections: ${res.removedCollections}`)
          : '';
      setDeleteAllStatus(
        tr(
          `Удалено закладок: ${res.removedBookmarks}${colSuffix}.`,
          `Deleted bookmarks: ${res.removedBookmarks}${colSuffix}.`
        )
      );
      onDataChanged();
    } catch (err) {
      setDeleteAllError(err instanceof Error ? err.message : tr('Не удалось удалить закладки', 'Failed to delete bookmarks'));
    } finally {
      setDeletingAll(false);
    }
  };

  const handleSetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setSecLoading(true);
    setSecError('');
    setSecMessage('');
    try {
      const res = await api.updatePassword({ action: 'set', password: newPassword });
      if (res.token) setAuthToken(res.token);
      onAuthChanged({ authEnabled: true, authenticated: true, source: 'db' });
      setNewPassword('');
      setSecMessage(
        tr(
          'Мастер-пароль установлен. Хэш сохранён в SQLite с использованием scrypt.',
          'Master password set. Hash saved in SQLite using scrypt.'
        )
      );
    } catch (err) {
      setSecError(err instanceof Error ? err.message : tr('Ошибка установки пароля', 'Failed to set password'));
    } finally {
      setSecLoading(false);
    }
  };

  const handleDisablePassword = async () => {
    setSecLoading(true);
    setSecError('');
    setSecMessage('');
    try {
      await api.updatePassword({ action: 'disable' });
      setAuthToken('');
      onAuthChanged({ authEnabled: false, authenticated: true, source: 'none' });
      setSecMessage(tr('Защита паролем отключена.', 'Password protection disabled.'));
    } catch (err) {
      setSecError(err instanceof Error ? err.message : tr('Ошибка отключения пароля', 'Failed to disable password'));
    } finally {
      setSecLoading(false);
    }
  };

  const handleLogout = async () => {
    setSecLoading(true);
    setSecError('');
    setSecMessage('');
    try {
      await api.logout();
      setAuthToken('');
      onAuthChanged({ ...authStatus, authenticated: false });
      onClose();
    } catch (err) {
      setSecError(err instanceof Error ? err.message : tr('Не удалось завершить сессию', 'Failed to sign out'));
    } finally {
      setSecLoading(false);
    }
  };

  const handleCreateApiToken = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newTokenName.trim();
    if (!trimmed) return;
    setCreatingToken(true);
    setTokenError('');
    try {
      const res = await api.createApiToken(trimmed);
      setApiTokens((prev) => [res.token, ...prev]);
      setCreatedRawToken({ name: res.token.name, rawToken: res.rawToken });
      setCopiedRawToken(false);
      setNewTokenName('');
    } catch (err) {
      setTokenError(err instanceof Error ? err.message : tr('Не удалось создать API-токен', 'Failed to create API token'));
    } finally {
      setCreatingToken(false);
    }
  };

  const handleRevokeApiToken = async (id: string) => {
    setRevokingTokenId(id);
    setTokenError('');
    try {
      await api.deleteApiToken(id);
      setApiTokens((prev) => prev.filter((item) => item.id !== id));
    } catch (err) {
      setTokenError(err instanceof Error ? err.message : tr('Не удалось отозвать токен', 'Failed to revoke token'));
    } finally {
      setRevokingTokenId(null);
    }
  };

  const handleSaveCorsOrigins = async (e: React.FormEvent) => {
    e.preventDefault();
    setCorsSaving(true);
    setCorsMessage('');
    setCorsError('');
    try {
      const lines = corsOriginsText
        .split(/[\n,]+/)
        .map((line) => line.trim())
        .filter(Boolean);
      const res = await api.saveCorsSettings(lines);
      setCorsOriginsText(res.origins.join('\n'));
      setCorsEnvOrigins(res.envOrigins);
      setCorsMessage(
        res.origins.length > 0
          ? tr(`Сохранено разрешённых источников: ${res.origins.length}`, `Saved allowed origins: ${res.origins.length}`)
          : tr('Дополнительный список веб-источников очищен.', 'Custom allowed origins list cleared.')
      );
    } catch (err) {
      setCorsError(err instanceof Error ? err.message : tr('Не удалось сохранить список источников', 'Failed to save allowed origins'));
    } finally {
      setCorsSaving(false);
    }
  };

  const formatTokenDate = (iso: string | null) => {
    if (!iso) return tr('не использовался', 'never used');
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString(isEn ? 'en-US' : 'ru-RU', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const dockerComposeSnippet = isEn ? DOCKER_COMPOSE_SNIPPET_EN : DOCKER_COMPOSE_SNIPPET_RU;
  const aiEnvSnippet = isEn ? AI_ENV_SNIPPET_EN : AI_ENV_SNIPPET_RU;

  const tabs = [
    { id: 'app' as const, label: tr('Приложение', 'App'), icon: SlidersHorizontal },
    { id: 'data' as const, label: tr('Данные', 'Data'), icon: Database },
    { id: 'tools' as const, label: tr('Инструменты', 'Integrations'), icon: Wrench },
    { id: 'security' as const, label: tr('Доступ', 'Security'), icon: Lock },
  ];

  const totalBookmarksCount = stats.all + stats.trash;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[680px] max-h-[88vh] flex flex-col rounded-xl bg-white dark:bg-[#222429] border border-[#E6E8EC] dark:border-[#34373E] shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#E6E8EC] dark:border-[#30333A] flex items-center justify-between shrink-0">
          <h2 className="text-[15px] font-semibold text-[#181A1F] dark:text-[#F1F3F5]">
            {tr('Настройки Dropkeep', 'Dropkeep Settings')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={tr('Закрыть настройки', 'Close settings')}
            className="w-8 h-8 rounded-md flex items-center justify-center text-[#8B929E] hover:bg-[#F4F5F7] dark:hover:bg-[#30333A]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="px-5 pt-2 border-b border-[#E6E8EC] dark:border-[#30333A] flex items-center gap-1 overflow-x-auto shrink-0">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`px-3.5 py-2 text-[13px] font-medium flex items-center gap-1.5 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-[#0B72E7] text-[#0B72E7] dark:text-[#58A6FF]'
                    : 'border-transparent text-[#5F6672] dark:text-[#A1A7B3] hover:text-[#181A1F] dark:hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-5">
          {tab === 'app' && (
            <div className="space-y-5">
              {/* Group 1: Visual Appearance */}
              <div className="space-y-4">
                {/* Interface Language Switcher */}
                <div className="grid grid-cols-1 sm:grid-cols-[180px_1fr] gap-2 sm:gap-4 items-center">
                  <div className="text-[13px] text-[#5F6672] dark:text-[#A1A7B3] sm:text-right">
                    {tr('Язык', 'Language')}
                  </div>
                  <div className="inline-flex items-center p-1 rounded-lg border border-[#D4DCE6] dark:border-[#3A3D46] bg-[#F8F9FB] dark:bg-[#272A30] w-fit">
                    <button
                      type="button"
                      onClick={() => setLang('ru')}
                      className={`h-7 px-3 rounded-md text-[12.5px] font-medium transition-colors ${
                        lang === 'ru'
                          ? 'bg-white dark:bg-[#1E2025] text-[#0B72E7] dark:text-[#58A6FF] shadow-xs ring-1 ring-[#D4DCE6] dark:ring-[#3E424C]'
                          : 'text-[#5F6672] dark:text-[#A1A7B3] hover:text-[#181A1F] dark:hover:text-white'
                      }`}
                    >
                      Русский
                    </button>
                    <button
                      type="button"
                      onClick={() => setLang('en')}
                      className={`h-7 px-3 rounded-md text-[12.5px] font-medium transition-colors ${
                        lang === 'en'
                          ? 'bg-white dark:bg-[#1E2025] text-[#0B72E7] dark:text-[#58A6FF] shadow-xs ring-1 ring-[#D4DCE6] dark:ring-[#3E424C]'
                          : 'text-[#5F6672] dark:text-[#A1A7B3] hover:text-[#181A1F] dark:hover:text-white'
                      }`}
                    >
                      English
                    </button>
                  </div>
                </div>

                {/* Theme Swatches (Raindrop-style mini windows) */}
                <div className="grid grid-cols-1 sm:grid-cols-[180px_1fr] gap-2 sm:gap-4 items-start">
                  <div className="text-[13px] text-[#5F6672] dark:text-[#A1A7B3] sm:text-right sm:pt-2">
                    {tr('Тема', 'Theme')}
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    {THEME_OPTIONS.map((opt) => {
                      const active = preferences.theme === opt.id;
                      const label = isEn ? opt.labelEn : opt.label;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => onUpdatePreferences({ theme: opt.id })}
                          className="group flex flex-col items-center gap-1.5 focus:outline-none"
                          title={label}
                        >
                          <div
                            className={`w-[68px] h-[48px] rounded-lg overflow-hidden flex border-2 transition-all ${
                              active
                                ? 'border-[#0B72E7] ring-2 ring-[#0B72E7]/20'
                                : 'border-[#D9DDE5] dark:border-[#3A3D46] group-hover:border-[#9CA3AF]'
                            }`}
                          >
                            <div
                              className="w-[24px] h-full p-1.5 flex flex-col gap-1"
                              style={{ backgroundColor: opt.sidebarBg }}
                            >
                              <span
                                className="h-[2.5px] w-full rounded-full opacity-75"
                                style={{ backgroundColor: opt.sidebarLine }}
                              />
                              <span
                                className="h-[2.5px] w-3/4 rounded-full opacity-55"
                                style={{ backgroundColor: opt.sidebarLine }}
                              />
                              <span
                                className="h-[2.5px] w-2/3 rounded-full opacity-40"
                                style={{ backgroundColor: opt.sidebarLine }}
                              />
                            </div>
                            <div
                              className="flex-1 h-full p-1.5 grid grid-cols-3 gap-1 content-start"
                              style={{ backgroundColor: opt.mainBg }}
                            >
                              {Array.from({ length: 6 }).map((_, idx) => (
                                <span
                                  key={idx}
                                  className="h-[9px] rounded-[2px]"
                                  style={{ backgroundColor: opt.cardBg }}
                                />
                              ))}
                            </div>
                          </div>
                          <span
                            className={`text-[11.5px] ${
                              active
                                ? 'font-medium text-[#0B72E7] dark:text-[#58A6FF]'
                                : 'text-[#5F6672] dark:text-[#A1A7B3]'
                            }`}
                          >
                            {label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Fallback Cover Style Selector */}
                <div className="grid grid-cols-1 sm:grid-cols-[180px_1fr] gap-2 sm:gap-4 items-start">
                  <div className="text-[13px] text-[#5F6672] dark:text-[#A1A7B3] sm:text-right sm:pt-2">
                    {tr('Фон без превью', 'Fallback cover')}
                  </div>
                  <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                    {FALLBACK_COVER_OPTIONS.map((opt) => {
                      const active = preferences.fallbackCoverStyle === opt.id;
                      const label = isEn ? opt.labelEn : opt.label;
                      const description = isEn ? opt.descriptionEn : opt.description;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => onUpdatePreferences({ fallbackCoverStyle: opt.id })}
                          title={description}
                          className="group flex flex-col items-center gap-1.5 focus:outline-none"
                        >
                          <div
                            className={`w-full h-[46px] rounded-lg relative overflow-hidden flex items-center justify-center border-2 transition-all ${
                              active
                                ? 'border-[#0B72E7] ring-2 ring-[#0B72E7]/20'
                                : 'border-[#D9DDE5] dark:border-[#3A3D46] group-hover:border-[#9CA3AF]'
                            } ${
                              opt.id === 'minimal'
                                ? 'bg-[#F2F4F7] dark:bg-[#26282E]'
                                : opt.id === 'soft-tint'
                                  ? 'bg-gradient-to-br from-[#EDF3FA] to-[#E3ECF7] dark:from-[#232A35] dark:to-[#1E242E]'
                                  : opt.id === 'monochrome'
                                    ? 'bg-[#EBEEF2] dark:bg-[#24262B]'
                                    : opt.id === 'paper'
                                      ? 'bg-[#F5EFE2] dark:bg-[#2B2721]'
                                      : 'bg-[#F4F5F7] dark:bg-[#27292E]'
                            }`}
                          >
                            {opt.id === 'dots' && (
                              <div
                                className="absolute inset-0 text-[#9CA3AF] opacity-[0.28]"
                                style={{
                                  backgroundImage:
                                    'radial-gradient(circle at 1px 1px, currentColor 1px, transparent 0)',
                                  backgroundSize: '8px 8px',
                                }}
                              />
                            )}
                            {opt.id === 'monochrome' ? (
                              <span className="relative w-6 h-6 rounded-full border border-[#D1D6E0] dark:border-[#3B3F49] bg-[#F8F9FA] dark:bg-[#1C1E22] flex items-center justify-center text-[11px] font-semibold text-[#4B5563] dark:text-[#B4BAC6]">
                                D
                              </span>
                            ) : (
                              <span
                                className={`relative w-6 h-6 rounded-md border flex items-center justify-center ${
                                  opt.id === 'paper'
                                    ? 'bg-[#FBF8F1] dark:bg-[#221F1A] border-[#E5DAC5] dark:border-[#3D372E] text-[#7A6B54] dark:text-[#C5B69C]'
                                    : opt.id === 'soft-tint'
                                      ? 'bg-white/75 dark:bg-black/20 border-white/60 dark:border-white/10 text-[#4C6588] dark:text-[#93AFCF]'
                                      : 'bg-white/90 dark:bg-[#1E2025] border-[#E2E5EB] dark:border-[#363A43] text-[#646D7A] dark:text-[#9DA4B0]'
                                }`}
                              >
                                <LayoutGrid className="w-3 h-3" />
                              </span>
                            )}
                          </div>
                          <span
                            className={`text-[11px] leading-tight text-center ${
                              active
                                ? 'font-medium text-[#0B72E7] dark:text-[#58A6FF]'
                                : 'text-[#5F6672] dark:text-[#A1A7B3]'
                            }`}
                          >
                            {label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Font Size */}
                <div className="grid grid-cols-1 sm:grid-cols-[180px_1fr] gap-2 sm:gap-4 items-center">
                  <div className="text-[13px] text-[#5F6672] dark:text-[#A1A7B3] sm:text-right">
                    {tr('Размер шрифта', 'Font size')}
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none w-fit">
                    <input
                      type="checkbox"
                      checked={preferences.largeFont}
                      onChange={(e) => onUpdatePreferences({ largeFont: e.target.checked })}
                      className="w-4 h-4 rounded accent-[#0B72E7]"
                    />
                    <span className="text-[13.5px] text-[#181A1F] dark:text-[#F1F3F5]">{tr('Крупный', 'Large')}</span>
                  </label>
                </div>
              </div>

              <hr className="border-[#ECEEF2] dark:border-[#30333A]" />

              {/* Group 2: Layout & Interaction */}
              <div className="space-y-4">
                {/* Default View Mode */}
                <div className="grid grid-cols-1 sm:grid-cols-[180px_1fr] gap-2 sm:gap-4 items-center">
                  <label
                    htmlFor="pref-default-view"
                    className="text-[13px] text-[#5F6672] dark:text-[#A1A7B3] sm:text-right"
                  >
                    {tr('Вид по умолчанию', 'Default view')}
                  </label>
                  <div className="space-y-1">
                    <select
                      id="pref-default-view"
                      value={preferences.defaultViewMode}
                      onChange={(e) =>
                        onUpdatePreferences({ defaultViewMode: e.target.value as ViewMode })
                      }
                      className="h-9 px-3 rounded-lg text-[13px] bg-white dark:bg-[#2A2C32] border border-[#D4DCE6] dark:border-[#3A3D46] text-[#181A1F] dark:text-[#F1F3F5] focus:border-[#0B72E7] focus:outline-none w-full max-w-[260px]"
                    >
                      {VIEW_MODE_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {isEn ? opt.labelEn : opt.label}
                        </option>
                      ))}
                    </select>
                    <p className="text-[11.5px] text-[#7A828F] dark:text-[#8E94A0]">
                      {tr(
                        'Для фильтров и разделов, где вид не настроен отдельно.',
                        'Used for filters and sections without a custom view override.'
                      )}
                    </p>
                  </div>
                </div>

                {/* Bookmark Click Action */}
                <div className="grid grid-cols-1 sm:grid-cols-[180px_1fr] gap-2 sm:gap-4 items-center">
                  <label
                    htmlFor="pref-click-action"
                    className="text-[13px] text-[#5F6672] dark:text-[#A1A7B3] sm:text-right"
                  >
                    {tr('Клик по закладке', 'Bookmark click')}
                  </label>
                  <select
                    id="pref-click-action"
                    value={preferences.clickAction}
                    onChange={(e) =>
                      onUpdatePreferences({ clickAction: e.target.value as BookmarkClickAction })
                    }
                    className="h-9 px-3 rounded-lg text-[13px] bg-white dark:bg-[#2A2C32] border border-[#D4DCE6] dark:border-[#3A3D46] text-[#181A1F] dark:text-[#F1F3F5] focus:border-[#0B72E7] focus:outline-none w-full max-w-[260px]"
                  >
                    {CLICK_ACTION_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {isEn ? opt.labelEn : opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Card Quick-Action Buttons */}
                <div className="grid grid-cols-1 sm:grid-cols-[180px_1fr] gap-2 sm:gap-4 items-start">
                  <div className="text-[13px] text-[#5F6672] dark:text-[#A1A7B3] sm:text-right sm:pt-2">
                    {tr('Кнопки', 'Quick buttons')}
                  </div>
                  <div className="space-y-1.5">
                    <div className="inline-flex items-center gap-1 p-1 rounded-lg border border-[#D4DCE6] dark:border-[#3A3D46] bg-[#F8F9FB] dark:bg-[#272A30]">
                      {CARD_BUTTON_OPTIONS.map((btn) => {
                        const Icon = btn.icon;
                        const active = preferences.cardButtons.includes(btn.id);
                        const btnLabel = isEn ? btn.labelEn : btn.label;
                        return (
                          <button
                            key={btn.id}
                            type="button"
                            onClick={() => handleToggleCardButton(btn.id)}
                            title={`${btnLabel} (${active ? tr('включено', 'enabled') : tr('выключено', 'disabled')})`}
                            aria-pressed={active}
                            className={`w-8 h-7 rounded-md flex items-center justify-center transition-colors ${
                              active
                                ? 'bg-white dark:bg-[#1E2025] text-[#0B72E7] dark:text-[#58A6FF] shadow-xs ring-1 ring-[#D4DCE6] dark:ring-[#3E424C]'
                                : 'text-[#9CA3AF] dark:text-[#636A76] opacity-55 hover:opacity-100 hover:bg-black/5 dark:hover:bg-white/5'
                            }`}
                          >
                            <Icon className="w-3.5 h-3.5" />
                          </button>
                        );
                      })}
                    </div>
                    <p className="text-[11.5px] text-[#8B929E] dark:text-[#8E96A4]">
                      {tr(
                        'Нажимайте на иконки, чтобы выбрать кнопки быстрого меню при наведении на карточку.',
                        'Toggle icons to customize hover quick-action buttons on bookmark cards.'
                      )}
                    </p>
                  </div>
                </div>

                {/* Show Type Badge on Preview */}
                <div className="grid grid-cols-1 sm:grid-cols-[180px_1fr] gap-2 sm:gap-4 items-center">
                  <div className="text-[13px] text-[#5F6672] dark:text-[#A1A7B3] sm:text-right">
                    {tr('Метка на превью', 'Preview badge')}
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none w-fit">
                    <input
                      type="checkbox"
                      checked={preferences.showTypeBadge}
                      onChange={(e) => onUpdatePreferences({ showTypeBadge: e.target.checked })}
                      className="w-4 h-4 rounded accent-[#0B72E7]"
                    />
                    <span className="text-[13.5px] text-[#181A1F] dark:text-[#F1F3F5]">
                      {tr(
                        'Показывать тип закладки (Статья, Видео, Ссылка…)',
                        'Show bookmark type badge (Article, Video, Link…)'
                      )}
                    </span>
                  </label>
                </div>
              </div>

              <hr className="border-[#ECEEF2] dark:border-[#30333A]" />

              {/* Group 3: Organization & Safety */}
              <div className="space-y-4">
                {/* Tag Sort */}
                <div className="grid grid-cols-1 sm:grid-cols-[180px_1fr] gap-2 sm:gap-4 items-start">
                  <div className="text-[13px] text-[#5F6672] dark:text-[#A1A7B3] sm:text-right sm:pt-0.5">
                    {tr('Сортировать теги', 'Sort tags')}
                  </div>
                  <div className="space-y-2">
                    <label className="flex items-center gap-2 cursor-pointer select-none w-fit">
                      <input
                        type="radio"
                        name="pref-tag-sort"
                        checked={preferences.tagSort === 'name'}
                        onChange={() => onUpdatePreferences({ tagSort: 'name' })}
                        className="w-4 h-4 accent-[#0B72E7]"
                      />
                      <span className="text-[13.5px] text-[#181A1F] dark:text-[#F1F3F5]">
                        {tr('По имени', 'By name')}
                      </span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer select-none w-fit">
                      <input
                        type="radio"
                        name="pref-tag-sort"
                        checked={preferences.tagSort === 'count'}
                        onChange={() => onUpdatePreferences({ tagSort: 'count' })}
                        className="w-4 h-4 accent-[#0B72E7]"
                      />
                      <span className="text-[13.5px] text-[#181A1F] dark:text-[#F1F3F5]">
                        {tr('По количеству закладок', 'By bookmark count')}
                      </span>
                    </label>
                  </div>
                </div>

                {/* Nested Collections */}
                <div className="grid grid-cols-1 sm:grid-cols-[180px_1fr] gap-2 sm:gap-4 items-center">
                  <div className="text-[13px] text-[#5F6672] dark:text-[#A1A7B3] sm:text-right">
                    {tr('Вложенные коллекции', 'Nested collections')}
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none w-fit">
                    <input
                      type="checkbox"
                      checked={preferences.includeNested}
                      onChange={(e) => onUpdatePreferences({ includeNested: e.target.checked })}
                      className="w-4 h-4 rounded accent-[#0B72E7]"
                    />
                    <span className="text-[13.5px] text-[#181A1F] dark:text-[#F1F3F5]">
                      {tr('Показывать закладки из подпапок', 'Include bookmarks from subcollections')}
                    </span>
                  </label>
                </div>

                {/* Confirm Permanent Delete */}
                <div className="grid grid-cols-1 sm:grid-cols-[180px_1fr] gap-2 sm:gap-4 items-center">
                  <div className="text-[13px] text-[#5F6672] dark:text-[#A1A7B3] sm:text-right">
                    {tr('Удаление навсегда', 'Permanent delete')}
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none w-fit">
                    <input
                      type="checkbox"
                      checked={preferences.confirmPermanentDelete}
                      onChange={(e) =>
                        onUpdatePreferences({ confirmPermanentDelete: e.target.checked })
                      }
                      className="w-4 h-4 rounded accent-[#0B72E7]"
                    />
                    <span className="text-[13.5px] text-[#181A1F] dark:text-[#F1F3F5]">
                      {tr('Запрашивать подтверждение', 'Ask for confirmation')}
                    </span>
                  </label>
                </div>
              </div>
            </div>
          )}

          {tab === 'data' && (
            <div className="space-y-5">
              {/* Storage Summary */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 rounded-lg bg-[#F6F7F9] dark:bg-[#272A30] border border-[#E6E8EC] dark:border-[#34373E]">
                  <div className="text-[11.5px] text-[#5F6672] dark:text-[#A1A7B3]">
                    {tr('Закладок в базе', 'Bookmarks stored')}
                  </div>
                  <div className="text-[17px] font-semibold tabular-nums text-[#181A1F] dark:text-[#F1F3F5] mt-0.5">
                    {stats.all}
                    {stats.trash > 0 && (
                      <span className="text-[12px] font-normal text-[#8B929E] ml-1">
                        (+{stats.trash} {tr('в корзине', 'in trash')})
                      </span>
                    )}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-[#F6F7F9] dark:bg-[#272A30] border border-[#E6E8EC] dark:border-[#34373E]">
                  <div className="text-[11.5px] text-[#5F6672] dark:text-[#A1A7B3]">{tr('База SQLite', 'SQLite DB')}</div>
                  <div className="text-[17px] font-semibold tabular-nums text-[#181A1F] dark:text-[#F1F3F5] mt-0.5">
                    {formatBytes(stats.dbSizeBytes)}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-[#F6F7F9] dark:bg-[#272A30] border border-[#E6E8EC] dark:border-[#34373E]">
                  <div className="text-[11.5px] text-[#5F6672] dark:text-[#A1A7B3]">
                    {tr('Офлайн-копии', 'Offline copies')} ({stats.offline})
                  </div>
                  <div className="text-[17px] font-semibold tabular-nums text-[#181A1F] dark:text-[#F1F3F5] mt-0.5">
                    {formatBytes(stats.snapshotsSizeBytes)}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-[#F6F7F9] dark:bg-[#272A30] border border-[#E6E8EC] dark:border-[#34373E]">
                  <div className="text-[11.5px] text-[#5F6672] dark:text-[#A1A7B3]">
                    {tr('Офлайн-видео', 'Offline videos')} ({stats.offlineVideos ?? 0})
                  </div>
                  <div className="text-[17px] font-semibold tabular-nums text-[#181A1F] dark:text-[#F1F3F5] mt-0.5">
                    {formatBytes(stats.videosSizeBytes || 0)}
                  </div>
                </div>
              </div>

              {/* Import Bookmarks & Notes */}
              <div className="space-y-2.5">
                <div>
                  <h3 className="text-[13.5px] font-semibold text-[#181A1F] dark:text-[#F1F3F5]">
                    {tr('Импорт закладок и заметок', 'Import Bookmarks & Notes')}
                  </h3>
                  <p className="text-[12.5px] text-[#5F6672] dark:text-[#A1A7B3]">
                    {tr(
                      'Закладки из Raindrop.io, Chrome, Firefox, Safari и заметки из Google Keep, Obsidian, Markdown.',
                      'Bookmarks from Raindrop.io, Chrome, Firefox, Safari and notes from Google Keep, Obsidian, or Markdown.'
                    )}
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="block border border-dashed border-[#C7D0DC] dark:border-[#424650] hover:border-[#0B72E7] rounded-xl p-4 text-center cursor-pointer transition-colors bg-[#F8F9FB] dark:bg-[#272A30]">
                    <input
                      type="file"
                      accept=".html,.htm,.csv,.json"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) handleFileUpload(file);
                        e.target.value = '';
                      }}
                    />
                    <Upload className="w-5 h-5 mx-auto text-[#0B72E7] mb-1.5" />
                    <div className="text-[13px] font-medium text-[#181A1F] dark:text-[#F1F3F5]">
                      {importing ? tr('Импорт...', 'Importing...') : tr('Закладки (.html, .csv, .json)', 'Bookmarks (.html, .csv, .json)')}
                    </div>
                    <div className="text-[11.5px] text-[#8B929E] mt-0.5">
                      {tr('Сохраняется дерево папок, теги и даты', 'Preserves folder tree, tags, and dates')}
                    </div>
                  </label>

                  <label className="block border border-dashed border-[#C7D0DC] dark:border-[#424650] hover:border-[#0B72E7] rounded-xl p-4 text-center cursor-pointer transition-colors bg-[#F8F9FB] dark:bg-[#272A30]">
                    <input
                      type="file"
                      multiple
                      accept=".zip,.json,.md,.txt"
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files && e.target.files.length > 0) {
                          handleNotesFilesUpload(e.target.files);
                        }
                        e.target.value = '';
                      }}
                    />
                    <Upload className="w-5 h-5 mx-auto text-[#0B72E7] mb-1.5" />
                    <div className="text-[13px] font-medium text-[#181A1F] dark:text-[#F1F3F5]">
                      {importing ? tr('Импорт...', 'Importing...') : tr('Google Keep (.zip / .json) и .md', 'Google Keep (.zip / .json) & .md')}
                    </div>
                    <div className="text-[11.5px] text-[#8B929E] mt-0.5">
                      {tr(
                        'Архив Takeout: тексты, чек-листы, цвета, метки и фото',
                        'Takeout archive: text, checklists, colors, labels & images'
                      )}
                    </div>
                  </label>
                </div>

                {importStatus && (
                  <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-[12.5px] text-emerald-700 dark:text-emerald-300">
                    {importStatus}
                  </div>
                )}
                {importError && (
                  <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-[12.5px] text-red-700 dark:text-red-300">
                    {importError}
                  </div>
                )}
              </div>

              {/* Export */}
              <div className="space-y-2.5">
                <div>
                  <h3 className="text-[13.5px] font-semibold text-[#181A1F] dark:text-[#F1F3F5]">
                    {tr('Экспорт и резервная копия', 'Export & Backup')}
                  </h3>
                  <p className="text-[12.5px] text-[#5F6672] dark:text-[#A1A7B3]">
                    {tr('Выгрузите библиотеку в открытом формате в любой момент.', 'Export your entire library in open formats anytime.')}
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <button
                    type="button"
                    onClick={() => api.downloadExport('html')}
                    className="p-3 rounded-lg border border-[#E2E5EB] dark:border-[#34373E] hover:border-[#0B72E7] text-left transition-colors bg-white dark:bg-[#272A30]"
                  >
                    <div className="text-[13px] font-medium text-[#181A1F] dark:text-[#F1F3F5] flex items-center justify-between">
                      <span>Netscape HTML</span>
                      <Download className="w-3.5 h-3.5 text-[#0B72E7]" />
                    </div>
                    <div className="text-[11.5px] text-[#7A828F] dark:text-[#8E96A4] mt-0.5">
                      {tr('Для браузеров и Raindrop', 'For browsers & Raindrop')}
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => api.downloadExport('json')}
                    className="p-3 rounded-lg border border-[#E2E5EB] dark:border-[#34373E] hover:border-[#0B72E7] text-left transition-colors bg-white dark:bg-[#272A30]"
                  >
                    <div className="text-[13px] font-medium text-[#181A1F] dark:text-[#F1F3F5] flex items-center justify-between">
                      <span>{tr('Бэкап JSON', 'JSON Backup')}</span>
                      <Download className="w-3.5 h-3.5 text-[#0B72E7]" />
                    </div>
                    <div className="text-[11.5px] text-[#7A828F] dark:text-[#8E96A4] mt-0.5">
                      {tr('Заметки, цитаты и метаданные', 'Notes, highlights & metadata')}
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => api.downloadExport('csv')}
                    className="p-3 rounded-lg border border-[#E2E5EB] dark:border-[#34373E] hover:border-[#0B72E7] text-left transition-colors bg-white dark:bg-[#272A30]"
                  >
                    <div className="text-[13px] font-medium text-[#181A1F] dark:text-[#F1F3F5] flex items-center justify-between">
                      <span>{tr('Таблица CSV', 'CSV Table')}</span>
                      <Download className="w-3.5 h-3.5 text-[#0B72E7]" />
                    </div>
                    <div className="text-[11.5px] text-[#7A828F] dark:text-[#8E96A4] mt-0.5">
                      {tr('Совместим с Excel и Raindrop', 'Compatible with Excel & Raindrop')}
                    </div>
                  </button>
                </div>
              </div>

              {/* Danger Zone: Delete All Bookmarks */}
              <div className="p-4 rounded-xl border border-red-200/90 dark:border-red-900/60 bg-red-50/45 dark:bg-red-950/20 space-y-3">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                  <div className="space-y-1 min-w-0">
                    <h3 className="text-[13.5px] font-semibold text-red-700 dark:text-red-300">
                      {tr('Удалить все закладки', 'Delete All Bookmarks')}
                    </h3>
                    <p className="text-[12.5px] text-[#5F6672] dark:text-[#A1A7B3] leading-relaxed">
                      {tr(
                        'Удобно, чтобы очистить стартовые примеры или начать с чистого листа. Удаляются все закладки, корзина, заметки, офлайн PDF и локальные обложки — стартовые закладки повторно не создадутся.',
                        'Useful to clear starter samples or start from scratch. Permanently deletes all bookmarks, trash, notes, offline copies, and local covers — sample items will not be recreated.'
                      )}
                    </p>
                  </div>
                </div>

                <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={deleteCollectionsToo}
                    onChange={(e) => setDeleteCollectionsToo(e.target.checked)}
                    disabled={deletingAll}
                    className="w-4 h-4 rounded accent-red-600"
                  />
                  <span className="text-[12.5px] text-[#2C313A] dark:text-[#D3D7DF]">
                    {tr('Также удалить все коллекции (папки)', 'Also delete all collections (folders)')}
                  </span>
                </label>

                {!deleteAllConfirming ? (
                  <div>
                    <button
                      type="button"
                      disabled={deletingAll || (totalBookmarksCount === 0 && !deleteCollectionsToo)}
                      onClick={() => {
                        setDeleteAllStatus('');
                        setDeleteAllError('');
                        setDeleteAllConfirming(true);
                      }}
                      className="h-9 px-3.5 rounded-lg border border-red-300 dark:border-red-800 bg-white dark:bg-[#222429] hover:bg-red-600 hover:text-white hover:border-red-600 text-red-600 dark:text-red-400 text-[12.5px] font-medium inline-flex items-center gap-1.5 transition-colors disabled:opacity-45 disabled:hover:bg-white disabled:hover:text-red-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>
                        {tr('Удалить все закладки', 'Delete all bookmarks')}
                        {totalBookmarksCount > 0 ? ` (${totalBookmarksCount})` : ''}
                      </span>
                    </button>
                  </div>
                ) : (
                  <div className="p-3 rounded-lg bg-white dark:bg-[#1E2025] border border-red-300 dark:border-red-800/80 space-y-2.5">
                    <div className="text-[12.5px] font-medium text-[#181A1F] dark:text-[#F1F3F5]">
                      {tr(
                        `Точно удалить все закладки (${totalBookmarksCount})${deleteCollectionsToo ? ' и все коллекции' : ''}? Это действие нельзя отменить.`,
                        `Permanently delete all bookmarks (${totalBookmarksCount})${deleteCollectionsToo ? ' and all collections' : ''}? This action cannot be undone.`
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={deletingAll}
                        onClick={handleDeleteAllBookmarks}
                        className="h-8 px-3.5 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-[12.5px] font-medium inline-flex items-center gap-1.5"
                      >
                        {deletingAll && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        <span>{deletingAll ? tr('Удаление...', 'Deleting...') : tr('Да, удалить всё', 'Yes, delete everything')}</span>
                      </button>
                      <button
                        type="button"
                        disabled={deletingAll}
                        onClick={() => setDeleteAllConfirming(false)}
                        className="h-8 px-3 rounded-lg text-[12.5px] font-medium text-[#5F6672] dark:text-[#A1A7B3] hover:bg-[#F3F4F6] dark:hover:bg-[#2E3138]"
                      >
                        {tr('Отмена', 'Cancel')}
                      </button>
                    </div>
                  </div>
                )}

                {deleteAllStatus && (
                  <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-[12.5px] text-emerald-700 dark:text-emerald-300">
                    {deleteAllStatus}
                  </div>
                )}
                {deleteAllError && (
                  <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-[12.5px] text-red-700 dark:text-red-300">
                    {deleteAllError}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'tools' && (
            <div className="space-y-5">
              {/* Mobile App / PWA */}
              <section className="space-y-2.5">
                <div className="flex items-center gap-2">
                  <Smartphone className="w-4 h-4 text-[#0B72E7]" />
                  <h3 className="text-[13.5px] font-semibold text-[#181A1F] dark:text-[#F1F3F5]">
                    {tr('Мобильное приложение (PWA)', 'Mobile App (PWA)')}
                  </h3>
                </div>

                <PWAInstallButton variant="panel" />

                <p className="text-[12px] text-[#5F6672] dark:text-[#A1A7B3] leading-relaxed">
                  {tr(
                    'После установки на Android через Chrome Dropkeep появляется в системном меню ',
                    'Once installed on Android via Chrome, Dropkeep appears in the system '
                  )}
                  <strong className="font-medium text-[#181A1F] dark:text-[#F1F3F5]">
                    {tr('«Поделиться»', '"Share"')}
                  </strong>
                  {tr(
                    ' — можно отправлять ссылки из Telegram, YouTube и браузера прямо в коллекцию. Для установки PWA сервер должен открываться по HTTPS (или локально).',
                    ' menu so you can send links from Telegram, YouTube, or your browser straight to a collection. PWA install requires HTTPS (or localhost).'
                  )}
                </p>
              </section>

              <hr className="border-[#ECEEF2] dark:border-[#30333A]" />

              {/* Browser Extension */}
              <section className="space-y-3">
                <div className="flex items-center gap-2">
                  <Puzzle className="w-4 h-4 text-[#0B72E7]" />
                  <h3 className="text-[13.5px] font-semibold text-[#181A1F] dark:text-[#F1F3F5]">
                    {tr('Расширение для браузера', 'Browser Extension')}
                  </h3>
                </div>

                <div className="p-3.5 rounded-xl bg-[#F6F7F9] dark:bg-[#272A30] border border-[#E6E8EC] dark:border-[#34373E] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-0.5 min-w-0">
                    <div className="text-[13px] font-medium text-[#181A1F] dark:text-[#F1F3F5]">
                      {tr('Chrome, Edge, Brave, Яндекс, Vivaldi и Firefox', 'Chrome, Edge, Brave, Yandex, Vivaldi & Firefox')}
                    </div>
                    <div className="text-[12px] text-[#5F6672] dark:text-[#A1A7B3]">
                      {tr('Сохранение по клику, горячая клавиша', 'One-click save, shortcut')}{' '}
                      <kbd className="px-1 py-0.5 rounded bg-white dark:bg-[#1E2025] border border-[#DCE0E6] dark:border-[#3A3D46] text-[11px] font-mono">
                        Alt+Shift+D
                      </kbd>
                      {tr(', контекстное меню и ИИ-подбор.', ', context menu & AI suggestions.')}
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={downloadingExt}
                    onClick={async () => {
                      setDownloadingExt(true);
                      setExtDownloadError('');
                      try {
                        await api.downloadBrowserExtension();
                      } catch (err) {
                        setExtDownloadError(
                          err instanceof Error ? err.message : tr('Не удалось скачать расширение', 'Failed to download extension')
                        );
                      } finally {
                        setDownloadingExt(false);
                      }
                    }}
                    className="h-9 px-3.5 rounded-lg bg-[#0B72E7] hover:bg-[#0960C5] disabled:opacity-55 text-white text-[13px] font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    {downloadingExt ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    <span>{tr('Скачать архив (.zip)', 'Download (.zip)')}</span>
                  </button>
                </div>

                {extDownloadError && (
                  <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-[12px] text-red-700 dark:text-red-300">
                    {extDownloadError}
                  </div>
                )}

                <ol className="text-[12px] text-[#5F6672] dark:text-[#A1A7B3] space-y-1 pl-4 list-decimal leading-relaxed">
                  <li>
                    {tr('Распакуйте скачанный архив', 'Unzip the downloaded archive')}{' '}
                    <code className="font-mono">dropkeep-extension.zip</code>.
                  </li>
                  <li>
                    {tr('Откройте', 'Open')} <code className="font-mono">chrome://extensions</code>,{' '}
                    {tr('включите', 'enable')}{' '}
                    <strong className="font-medium text-[#181A1F] dark:text-[#F1F3F5]">
                      {tr('Режим разработчика', 'Developer mode')}
                    </strong>{' '}
                    {tr('и нажмите', 'and click')}{' '}
                    <strong className="font-medium text-[#181A1F] dark:text-[#F1F3F5]">
                      {tr('Загрузить распакованное', 'Load unpacked')}
                    </strong>
                    .
                  </li>
                  <li>
                    {tr('Укажите адрес сервера и API-токен — создать его можно во вкладке', 'Enter your server URL and an API token created in')}{' '}
                    <button
                      type="button"
                      onClick={() => setTab('security')}
                      className="text-[#0B72E7] dark:text-[#58A6FF] font-medium hover:underline"
                    >
                      {tr('Доступ → API-токены', 'Security → API Tokens')}
                    </button>
                    .
                  </li>
                </ol>
              </section>

              <hr className="border-[#ECEEF2] dark:border-[#30333A]" />

              {/* Bookmarklet */}
              <section className="space-y-3">
                <div className="flex items-center gap-2">
                  <BookmarkPlus className="w-4 h-4 text-[#0B72E7]" />
                  <h3 className="text-[13.5px] font-semibold text-[#181A1F] dark:text-[#F1F3F5]">
                    {tr('Букмарклет для браузера', 'Browser Bookmarklet')}
                  </h3>
                </div>

                <div className="p-3.5 rounded-xl bg-[#F6F7F9] dark:bg-[#272A30] border border-[#E6E8EC] dark:border-[#34373E] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="text-[13px] font-medium text-[#181A1F] dark:text-[#F1F3F5]">
                      {tr('Перетащите кнопку на панель закладок', 'Drag button to your bookmarks bar')}
                    </div>
                    <div className="text-[12px] text-[#5F6672] dark:text-[#A1A7B3]">
                      {tr('Показать панель:', 'Show bar:')}{' '}
                      <kbd className="px-1 py-0.5 rounded bg-white dark:bg-[#1E2025] border border-[#DCE0E6] dark:border-[#3A3D46] text-[11px] font-mono">
                        Ctrl+Shift+B
                      </kbd>{' '}
                      /{' '}
                      <kbd className="px-1 py-0.5 rounded bg-white dark:bg-[#1E2025] border border-[#DCE0E6] dark:border-[#3A3D46] text-[11px] font-mono">
                        ⌘+Shift+B
                      </kbd>
                    </div>
                  </div>

                  <a
                    ref={bookmarkletLinkRef}
                    draggable
                    onClick={(e) => {
                      e.preventDefault();
                      setBookmarkletClickHint(true);
                      window.setTimeout(() => setBookmarkletClickHint(false), 3500);
                    }}
                    title={tr('Перетащите эту кнопку на панель закладок браузера', 'Drag this button to your browser bookmarks bar')}
                    className="h-9 px-3.5 rounded-lg bg-[#0B72E7] hover:bg-[#0960C5] text-white text-[13px] font-medium inline-flex items-center justify-center gap-1.5 shadow-xs cursor-grab active:cursor-grabbing whitespace-nowrap shrink-0 select-none"
                  >
                    <GripVertical className="w-3.5 h-3.5 opacity-75" />
                    <span>{tr('+ Сохранить в Dropkeep', '+ Save to Dropkeep')}</span>
                  </a>
                </div>

                {bookmarkletClickHint && (
                  <div className="p-2.5 rounded-lg bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900 text-[12px] text-blue-700 dark:text-blue-300">
                    {tr(
                      'Зажмите кнопку мышкой и перетащите на панель закладок, либо скопируйте JS-код ниже.',
                      'Click and drag the button onto your bookmarks bar, or copy the JS snippet below.'
                    )}
                  </div>
                )}

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <input
                    type="url"
                    value={bookmarkletBaseUrl}
                    onChange={(e) => setBookmarkletBaseUrl(e.target.value)}
                    placeholder="https://bookmarks.example.com"
                    aria-label={tr('Адрес вашего Dropkeep', 'Your Dropkeep URL')}
                    className="flex-1 h-9 px-3 rounded-lg text-[12.5px] font-mono bg-[#F6F7F9] dark:bg-[#2B2D33] border border-[#E2E5EB] dark:border-[#3A3D46] focus:border-[#0B72E7] focus:outline-none"
                  />
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(bookmarkletCode).catch(() => {});
                        setCopiedBookmarklet(true);
                        window.setTimeout(() => setCopiedBookmarklet(false), 1500);
                      }}
                      disabled={!normalizedBookmarkletBase}
                      className="h-9 px-3 rounded-lg border border-[#D4DCE6] dark:border-[#3A3D46] hover:border-[#0B72E7] text-[12px] font-medium inline-flex items-center gap-1.5 disabled:opacity-45"
                    >
                      {copiedBookmarklet ? (
                        <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedBookmarklet ? tr('Скопировано', 'Copied') : tr('JS-код', 'JS code')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadBookmarkletHtml}
                      disabled={!normalizedBookmarkletBase}
                      className="h-9 px-3 rounded-lg border border-[#D4DCE6] dark:border-[#3A3D46] hover:border-[#0B72E7] text-[12px] font-medium inline-flex items-center gap-1.5 disabled:opacity-45"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>.html</span>
                    </button>
                  </div>
                </div>
                {!normalizedBookmarkletBase && (
                  <div className="text-[11.5px] text-red-600 dark:text-red-400">
                    {tr('Введите корректный адрес, начинающийся с http:// или https://', 'Enter a valid URL starting with http:// or https://')}
                  </div>
                )}
              </section>

              <hr className="border-[#ECEEF2] dark:border-[#30333A]" />

              {/* Telegram Bot Integration */}
              <section className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-[13.5px] font-semibold text-[#181A1F] dark:text-[#F1F3F5] flex items-center gap-2">
                      <Send className="w-4 h-4 text-[#0B72E7] shrink-0" />
                      <span>{tr('Telegram-бот', 'Telegram Bot')}</span>
                      {tgStatus?.running && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 text-[11px] font-medium">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                          {tr('Активен', 'Active')}
                        </span>
                      )}
                    </h3>
                    <p className="text-[12px] text-[#5F6672] dark:text-[#A1A7B3] mt-1 leading-relaxed">
                      {tr(
                        'Сохраняйте ссылки и заметки прямо из Telegram и просматривайте свои закладки, коллекции и теги без открытия браузера.',
                        'Save links and notes directly from Telegram and browse your bookmarks, collections, and tags without opening a browser.'
                      )}
                    </p>
                  </div>

                  {tgStatus?.configured && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={handleTestTelegram}
                        disabled={tgTesting || tgSaving}
                        className="h-8 px-2.5 rounded-lg border border-[#D4DCE6] dark:border-[#3A3D46] hover:border-[#0B72E7] text-[12px] font-medium text-[#181A1F] dark:text-[#F1F3F5] inline-flex items-center gap-1.5 disabled:opacity-50"
                      >
                        {tgTesting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        <span>{tr('Проверить', 'Test')}</span>
                      </button>
                      {tgStatus.source === 'db' && (
                        <button
                          type="button"
                          onClick={handleToggleTelegramEnabled}
                          disabled={tgSaving}
                          className="h-8 px-2.5 rounded-lg border border-[#D4DCE6] dark:border-[#3A3D46] hover:border-[#0B72E7] text-[12px] font-medium text-[#5F6672] dark:text-[#C4C9D4] hover:text-[#181A1F] dark:hover:text-white disabled:opacity-50"
                        >
                          {tgStatus.enabled ? tr('Пауза', 'Pause') : tr('Включить', 'Enable')}
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {tgStatus?.configured ? (
                  <div className="p-3.5 rounded-xl bg-[#F6F7F9] dark:bg-[#272A30] border border-[#E6E8EC] dark:border-[#34373E] space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                      <div className="space-y-0.5 min-w-0">
                        <div className="font-medium text-[#181A1F] dark:text-[#F1F3F5] flex items-center gap-2 flex-wrap">
                          <span>
                            {tgStatus.botUsername ? (
                              <a
                                href={`https://t.me/${encodeURIComponent(tgStatus.botUsername)}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[#0B72E7] dark:text-[#58A6FF] hover:underline"
                              >
                                @{tgStatus.botUsername}
                              </a>
                            ) : (
                              tr('Бот настроен', 'Bot configured')
                            )}
                          </span>
                          <code className="px-1.5 py-0.5 rounded bg-white dark:bg-[#1E2025] border border-[#E2E5EB] dark:border-[#3A3D46] text-[11px] font-mono text-[#5F6672] dark:text-[#A1A7B3]">
                            {tgStatus.maskedToken}
                          </code>
                          {tgStatus.source === 'env' && (
                            <span className="text-[11px] text-[#7A828F]">{tr('(из .env)', '(from .env)')}</span>
                          )}
                        </div>
                        <div className="text-[11.5px] text-[#7A828F] dark:text-[#8E96A4]">
                          {tgStatus.running
                            ? tr('Long polling работает · внешние порты не требуются', 'Long polling running · no public ports required')
                            : tgStatus.enabled
                              ? tr('Остановлен', 'Stopped')
                              : tr('На паузе', 'Paused')}
                        </div>
                      </div>

                      {tgStatus.source === 'db' && (
                        <button
                          type="button"
                          onClick={handleClearTelegramToken}
                          disabled={tgSaving}
                          className="text-[12px] font-medium text-red-600 dark:text-red-400 hover:underline disabled:opacity-50"
                        >
                          {tr('Отключить', 'Disconnect')}
                        </button>
                      )}
                    </div>

                    {/* Authorized Telegram Users & One-Time Pairing */}
                    <div className="pt-2.5 border-t border-[#E6E8EC] dark:border-[#34373E] space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-[12px] font-medium text-[#181A1F] dark:text-[#F1F3F5]">
                          {tr('Доступ по Telegram ID', 'Authorized Telegram IDs')}
                        </div>
                        <button
                          type="button"
                          onClick={handleGenerateTelegramPairing}
                          disabled={tgPairingLoading}
                          className="h-7 px-2.5 rounded-md bg-[#0B72E7] hover:bg-[#0960C5] disabled:opacity-55 text-white text-[11.5px] font-medium inline-flex items-center gap-1.5"
                        >
                          {tgPairingLoading && <Loader2 className="w-3 h-3 animate-spin" />}
                          <span>{tr('Привязать кодом', 'Generate pairing code')}</span>
                        </button>
                      </div>

                      {tgStatus.pairingCode && (
                        <div className="p-2.5 rounded-lg bg-blue-50 dark:bg-blue-950/35 border border-blue-200 dark:border-blue-900 flex flex-wrap items-center justify-between gap-2 text-[12px]">
                          <div className="text-blue-900 dark:text-blue-200">
                            {tr('Отправьте боту:', 'Send to the bot:')}{' '}
                            <code className="px-1.5 py-0.5 rounded bg-white dark:bg-[#1A2233] font-mono font-semibold">
                              /pair {tgStatus.pairingCode}
                            </code>{' '}
                            <span className="text-[11px] opacity-80">{tr('(действует 10 мин.)', '(valid for 10 min)')}</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard
                                ?.writeText(`/pair ${tgStatus.pairingCode}`)
                                .catch(() => {});
                              setCopiedPairCmd(true);
                              setTimeout(() => setCopiedPairCmd(false), 1500);
                            }}
                            className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[#0B72E7] dark:text-[#58A6FF] hover:underline"
                          >
                            {copiedPairCmd ? (
                              <Check className="w-3 h-3" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            <span>{copiedPairCmd ? tr('Скопировано', 'Copied') : tr('Копировать', 'Copy')}</span>
                          </button>
                        </div>
                      )}

                      {(tgStatus.allowedUsers.length > 0 || tgStatus.envAllowedUsers.length > 0) ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {tgStatus.envAllowedUsers.map((id) => (
                            <span
                              key={`env-${id}`}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white dark:bg-[#1E2025] border border-[#DCE0E6] dark:border-[#3A3D46] text-[11.5px] font-mono text-[#5F6672] dark:text-[#A1A7B3]"
                            >
                              <span>{id}</span>
                              <span className="text-[10px] opacity-70">env</span>
                            </span>
                          ))}
                          {tgStatus.allowedUsers.map((id) => (
                            <span
                              key={id}
                              className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-md bg-white dark:bg-[#1E2025] border border-[#DCE0E6] dark:border-[#3A3D46] text-[11.5px] font-mono text-[#181A1F] dark:text-[#F1F3F5]"
                            >
                              <span>{id}</span>
                              <button
                                type="button"
                                onClick={() => handleRemoveTelegramUserId(id)}
                                disabled={tgSaving}
                                title={tr('Удалить доступ', 'Remove access')}
                                className="p-0.5 rounded text-[#8B929E] hover:text-red-500"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </span>
                          ))}
                        </div>
                      ) : (
                        <p className="text-[11.5px] text-[#B45309] dark:text-[#FBBF24]">
                          {tr(
                            'Список пуст — бот никому не отвечает, пока вы не привяжете свой Telegram ID или код.',
                            'List is empty — the bot ignores messages until you pair or add your Telegram ID.'
                          )}
                        </p>
                      )}

                      <form onSubmit={handleAddTelegramUserId} className="flex items-center gap-2">
                        <input
                          type="text"
                          value={tgUserIdInput}
                          onChange={(e) => setTgUserIdInput(e.target.value)}
                          placeholder={tr('Добавить числовой Telegram ID вручную', 'Add numeric Telegram ID manually')}
                          className="flex-1 min-w-0 h-8 px-2.5 rounded-lg text-[12px] font-mono bg-white dark:bg-[#1E2025] border border-[#DCE0E6] dark:border-[#3A3D46] focus:border-[#0B72E7] focus:outline-none"
                        />
                        <button
                          type="submit"
                          disabled={tgSaving || !tgUserIdInput.trim()}
                          className="h-8 px-3 rounded-lg border border-[#D4DCE6] dark:border-[#3A3D46] hover:border-[#0B72E7] text-[12px] font-medium inline-flex items-center gap-1 disabled:opacity-50"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>{tr('Добавить', 'Add')}</span>
                        </button>
                      </form>
                    </div>
                  </div>
                ) : (
                  <form
                    onSubmit={handleSaveTelegramToken}
                    className="p-3.5 rounded-xl bg-[#F6F7F9] dark:bg-[#272A30] border border-[#E6E8EC] dark:border-[#34373E] space-y-2.5"
                  >
                    <div className="text-[12px] text-[#5F6672] dark:text-[#A1A7B3] leading-relaxed">
                      {tr('Создайте бота через', 'Create a bot via')}{' '}
                      <a
                        href="https://t.me/BotFather"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#0B72E7] dark:text-[#58A6FF] font-medium hover:underline"
                      >
                        @BotFather
                      </a>{' '}
                      {tr('командой', 'using')} <code className="font-mono">/newbot</code>{' '}
                      {tr('и вставьте токен ниже:', 'and paste the token below:')}
                    </div>
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                      <input
                        type="password"
                        value={tgTokenInput}
                        onChange={(e) => setTgTokenInput(e.target.value)}
                        placeholder="123456789:ABCdefGHIjklMNOpqrsTUVwxyz"
                        className="flex-1 min-w-0 h-9 px-3 rounded-lg text-[12.5px] font-mono bg-white dark:bg-[#1E2025] border border-[#DCE0E6] dark:border-[#3A3D46] focus:border-[#0B72E7] focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={tgSaving || !tgTokenInput.trim()}
                        className="h-9 px-3.5 rounded-lg bg-[#0B72E7] hover:bg-[#0960C5] disabled:opacity-55 text-white text-[12.5px] font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                      >
                        {tgSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        <span>{tr('Подключить', 'Connect')}</span>
                      </button>
                    </div>
                  </form>
                )}

                {tgStatus?.lastError && (
                  <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-900 text-[12px] text-amber-800 dark:text-amber-300">
                    {tgStatus.lastError}
                  </div>
                )}
                {tgMessage && (
                  <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-[12px] text-emerald-700 dark:text-emerald-300">
                    {tgMessage}
                  </div>
                )}
                {tgError && (
                  <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-[12px] text-red-700 dark:text-red-300">
                    {tgError}
                  </div>
                )}

                <div className="text-[11.5px] text-[#7A828F] dark:text-[#8E96A4] leading-relaxed">
                  {tr('Команды:', 'Commands:')} <code className="font-mono">/list</code> ({tr('последние', 'recent')}),{' '}
                  <code className="font-mono">/fav</code> ({tr('избранное', 'favorites')}),{' '}
                  <code className="font-mono">/search</code> ({tr('поиск', 'search')}),{' '}
                  <code className="font-mono">/collections</code> ({tr('папки', 'folders')}),{' '}
                  <code className="font-mono">/tags</code> ({tr('теги', 'tags')}),{' '}
                  <code className="font-mono">/note</code> ({tr('заметка', 'note')}),{' '}
                  <code className="font-mono">/lang</code> ({tr('язык', 'language')}) —{' '}
                  {tr('или просто отправьте любую ссылку с', 'or simply send any link with')}{' '}
                  <code className="font-mono">{tr('#тегами', '#tags')}</code>.
                </div>
              </section>

              <hr className="border-[#ECEEF2] dark:border-[#30333A]" />

              {/* AI Assistant */}
              <section className="space-y-2.5">
                <div className="flex items-start justify-between gap-3 p-3.5 rounded-lg bg-[#F6F7F9] dark:bg-[#272A30] border border-[#E6E8EC] dark:border-[#34373E]">
                  <div className="space-y-1 min-w-0">
                    <div className="text-[13px] font-semibold text-[#181A1F] dark:text-[#F1F3F5] flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-[#0B72E7] shrink-0" />
                      <span>
                        {aiStatus?.configured
                          ? tr(`ИИ подключён (${aiStatus.model})`, `AI Connected (${aiStatus.model})`)
                          : tr('ИИ-помощник не настроен', 'AI Assistant Not Configured')}
                      </span>
                    </div>
                    <p className="text-[12px] text-[#5F6672] dark:text-[#A1A7B3] leading-relaxed">
                      {aiStatus?.configured
                        ? tr(
                            `Сервер: ${aiStatus.endpointHost} · ${
                              aiStatus.hasApiKey ? 'API-ключ задан' : 'локальный режим без ключа'
                            } · умный поиск, TL;DR и авто-описание YouTube-видео активны`,
                            `Endpoint: ${aiStatus.endpointHost} · ${
                              aiStatus.hasApiKey ? 'API key set' : 'keyless local mode'
                            } · smart search, TL;DR, and YouTube summaries enabled`
                          )
                        : tr(
                            'Опционально: умный поиск, краткие выжимки (TL;DR), авто-описание YouTube-роликов по содержимому и подбор тегов через OpenAI, OpenRouter или локальную Ollama.',
                            'Optional: smart search, TL;DR summaries, YouTube content summaries, and tag suggestions via OpenAI, OpenRouter, or local Ollama.'
                          )}
                    </p>
                  </div>

                  {aiStatus?.configured && (
                    <button
                      type="button"
                      onClick={handleTestAi}
                      disabled={aiTesting}
                      className="h-8 px-3 rounded-lg border border-[#D4DCE6] dark:border-[#3A3D46] hover:border-[#0B72E7] text-[12px] font-medium text-[#181A1F] dark:text-[#F1F3F5] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
                    >
                      {aiTesting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>{aiTesting ? tr('Проверка...', 'Testing...') : tr('Проверить', 'Test')}</span>
                    </button>
                  )}
                </div>

                {aiTestMsg && (
                  <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-[12px] text-emerald-700 dark:text-emerald-300">
                    {aiTestMsg}
                  </div>
                )}
                {aiTestError && (
                  <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-[12px] text-red-700 dark:text-red-300">
                    {aiTestError}
                  </div>
                )}

                <div>
                  <button
                    type="button"
                    onClick={() => setShowAiEnv((v) => !v)}
                    className="inline-flex items-center gap-1 text-[12px] font-medium text-[#5F6672] dark:text-[#A1A7B3] hover:text-[#0B72E7] dark:hover:text-[#58A6FF]"
                  >
                    {showAiEnv ? (
                      <ChevronDown className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5" />
                    )}
                    <span>{tr('Показать переменные .env для подключения ИИ', 'Show .env variables for AI setup')}</span>
                  </button>
                  {showAiEnv && (
                    <div className="mt-2 space-y-1.5">
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(aiEnvSnippet).catch(() => {});
                            setCopiedAiEnv(true);
                            setTimeout(() => setCopiedAiEnv(false), 1500);
                          }}
                          className="text-[11.5px] text-[#0B72E7] dark:text-[#58A6FF] inline-flex items-center gap-1 hover:underline"
                        >
                          {copiedAiEnv ? (
                            <Check className="w-3 h-3" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          <span>{copiedAiEnv ? tr('Скопировано', 'Copied') : tr('Копировать', 'Copy')}</span>
                        </button>
                      </div>
                      <pre className="p-3 rounded-lg bg-[#16181D] text-[#E2E8F0] text-[11.5px] font-mono overflow-x-auto leading-relaxed">
                        {aiEnvSnippet}
                      </pre>
                    </div>
                  )}
                </div>
              </section>

              <hr className="border-[#ECEEF2] dark:border-[#30333A]" />

              {/* Server & Docker Info */}
              <section className="space-y-2.5">
                <div className="p-3.5 rounded-lg bg-[#F6F7F9] dark:bg-[#272A30] border border-[#E6E8EC] dark:border-[#34373E] space-y-1">
                  <div className="text-[13px] font-semibold text-[#181A1F] dark:text-[#F1F3F5] flex items-center gap-2">
                    <Container className="w-4 h-4 text-[#0B72E7] shrink-0" />
                    <span>{tr('Сервер и Docker', 'Server & Docker')}</span>
                  </div>
                  <div className="text-[12px] text-[#5F6672] dark:text-[#A1A7B3] leading-relaxed">
                    {tr('Офлайн-копии:', 'Offline copies:')}{' '}
                    <strong className="text-[#181A1F] dark:text-[#F1F3F5] font-medium">
                      {tr(
                        'Полная HTML-копия страницы (со стилями и картинками, без Gotenberg)',
                        'Full standalone HTML snapshot (with styles & images, no Gotenberg required)'
                      )}
                    </strong>
                    {' · '}
                    {tr('Прокси сборщика:', 'Scraper proxy:')}{' '}
                    <strong className="text-[#181A1F] dark:text-[#F1F3F5] font-medium">
                      {stats.scraperProxy?.configured
                        ? `${stats.scraperProxy.protocol.toUpperCase()} (${
                            stats.scraperProxy.mode === 'always' ? tr('всегда', 'always') : tr('фолбэк', 'fallback')
                          })`
                        : tr('не задан', 'not set')}
                    </strong>
                    {stats.pdfEngineStatus === 'chromium' && (
                      <>
                        {' · '}
                        {tr('Скриншоты обложек:', 'Cover screenshots:')}{' '}
                        <strong className="text-[#181A1F] dark:text-[#F1F3F5] font-medium">
                          {tr('Gotenberg подключён', 'Gotenberg connected')}
                        </strong>
                      </>
                    )}
                    {' · '}
                    YouTube yt-dlp:{' '}
                    <strong className="text-[#181A1F] dark:text-[#F1F3F5] font-medium">
                      {stats.ytDlpAvailable ? tr('подключён', 'available') : tr('не найден (доступен в Docker-образе)', 'not found (included in Docker image)')}
                    </strong>
                    {' · '}
                    {tr('Том данных:', 'Data volume:')} <code className="font-mono">/data</code>
                  </div>
                </div>

                <div>
                  <button
                    type="button"
                    onClick={() => setShowDockerCompose((v) => !v)}
                    className="inline-flex items-center gap-1 text-[12px] font-medium text-[#5F6672] dark:text-[#A1A7B3] hover:text-[#0B72E7] dark:hover:text-[#58A6FF]"
                  >
                    {showDockerCompose ? (
                      <ChevronDown className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5" />
                    )}
                    <span>{tr('Показать пример docker-compose.yml', 'Show sample docker-compose.yml')}</span>
                  </button>
                  {showDockerCompose && (
                    <div className="mt-2 space-y-1.5">
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(dockerComposeSnippet).catch(() => {});
                            setCopiedCompose(true);
                            setTimeout(() => setCopiedCompose(false), 1500);
                          }}
                          className="text-[11.5px] text-[#0B72E7] dark:text-[#58A6FF] inline-flex items-center gap-1 hover:underline"
                        >
                          {copiedCompose ? (
                            <Check className="w-3 h-3" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          <span>{copiedCompose ? tr('Скопировано', 'Copied') : tr('Копировать', 'Copy')}</span>
                        </button>
                      </div>
                      <pre className="p-3 rounded-lg bg-[#16181D] text-[#E2E8F0] text-[11.5px] font-mono overflow-x-auto leading-relaxed">
                        {dockerComposeSnippet}
                      </pre>
                    </div>
                  )}
                </div>
              </section>
            </div>
          )}

          {tab === 'security' && (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3 p-3.5 rounded-lg bg-[#F6F7F9] dark:bg-[#272A30] border border-[#E6E8EC] dark:border-[#34373E]">
                <div className="flex items-start gap-3">
                  <ShieldCheck className="w-5 h-5 text-[#0B72E7] shrink-0 mt-0.5" />
                  <div className="text-[13px] space-y-1">
                    <div className="font-semibold text-[#181A1F] dark:text-[#F1F3F5]">
                      {authStatus.authEnabled
                        ? authStatus.source === 'env'
                          ? tr('Защита активна (через APP_PASSWORD)', 'Protection active (via APP_PASSWORD)')
                          : tr('Защита мастер-паролем активна', 'Master password protection active')
                        : tr('Открытый локальный режим (без пароля)', 'Open local mode (no password)')}
                    </div>
                    <p className="text-[#5F6672] dark:text-[#A1A7B3] leading-relaxed">
                      {authStatus.authEnabled
                        ? tr(
                            'Сессия сохраняется в защищённой HttpOnly-cookie на время работы браузера (переживает обновление страницы и новые вкладки, сбрасывается при закрытии браузера).',
                            'Your session is stored in a secure HttpOnly browser-session cookie (persists across reloads and tabs, clears when the browser closes).'
                          )
                        : tr(
                            'Для домашней сети за Tailscale можно оставить без пароля. При публикации через обратный прокси (Caddy / Nginx) задайте мастер-пароль здесь или через переменную APP_PASSWORD в Docker.',
                            'Fine to leave open on a home network behind Tailscale. When exposing through a reverse proxy (Caddy / Nginx), set a master password here or via APP_PASSWORD in Docker.'
                          )}
                    </p>
                  </div>
                </div>
                {authStatus.authEnabled && (
                  <button
                    type="button"
                    onClick={handleLogout}
                    disabled={secLoading}
                    className="h-8 px-3 rounded-lg border border-[#D4DCE6] dark:border-[#3A3D46] hover:border-[#0B72E7] text-[12px] font-medium text-[#181A1F] dark:text-[#F1F3F5] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>{tr('Выйти', 'Sign Out')}</span>
                  </button>
                )}
              </div>

              {secMessage && (
                <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-[12.5px] text-emerald-700 dark:text-emerald-300">
                  {secMessage}
                </div>
              )}
              {secError && (
                <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-[12.5px] text-red-700 dark:text-red-300">
                  {secError}
                </div>
              )}

              {authStatus.source !== 'env' && (
                <form onSubmit={handleSetPassword} className="space-y-3">
                  <div>
                    <label className="block text-[12px] font-medium text-[#5F6672] dark:text-[#A1A7B3] mb-1">
                      {authStatus.authEnabled
                        ? tr('Новый мастер-пароль', 'New master password')
                        : tr('Установить мастер-пароль (от 6 символов)', 'Set master password (min. 6 characters)')}
                    </label>
                    <input
                      type="password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder={tr('Введите надёжный пароль', 'Enter a strong password')}
                      className="w-full h-9 px-3 rounded-lg text-[13.5px] bg-[#F6F7F9] dark:bg-[#2B2D33] border border-[#E2E5EB] dark:border-[#3A3D46] focus:border-[#0B72E7] focus:outline-none"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="submit"
                      disabled={secLoading || newPassword.trim().length < 6}
                      className="h-9 px-4 rounded-lg bg-[#0B72E7] hover:bg-[#0960C5] disabled:opacity-50 text-white text-[13px] font-medium"
                    >
                      {authStatus.authEnabled ? tr('Сменить пароль', 'Change Password') : tr('Включить защиту', 'Enable Protection')}
                    </button>
                    {authStatus.authEnabled && (
                      <button
                        type="button"
                        onClick={handleDisablePassword}
                        disabled={secLoading}
                        className="h-9 px-3.5 rounded-lg border border-red-300 dark:border-red-800 text-red-600 dark:text-red-400 text-[13px] font-medium hover:bg-red-500/10"
                      >
                        {tr('Отключить пароль', 'Disable Password')}
                      </button>
                    )}
                  </div>
                </form>
              )}

              <hr className="border-[#ECEEF2] dark:border-[#30333A]" />

              {/* Persistent API Tokens */}
              <section className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-[13.5px] font-semibold text-[#181A1F] dark:text-[#F1F3F5] flex items-center gap-2">
                      <KeyRound className="w-4 h-4 text-[#0B72E7] shrink-0" />
                      <span>{tr('API-токены для расширений и приложений', 'API Tokens for Extensions & Apps')}</span>
                    </h3>
                    <p className="text-[12px] text-[#5F6672] dark:text-[#A1A7B3] mt-1 leading-relaxed">
                      {tr(
                        'Постоянные ключи доступа для расширения браузера, Android-приложения или скриптов. Не сбрасываются при закрытии браузера и работают отдельно от мастер-пароля.',
                        'Persistent access keys for browser extensions, mobile apps, or scripts. They do not expire on browser close and work independently of the master password.'
                      )}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#F6F7F9] dark:bg-[#272A30] border border-[#E6E8EC] dark:border-[#34373E] text-[12px]">
                  <div className="min-w-0 truncate text-[#5F6672] dark:text-[#A1A7B3]">
                    {tr('Адрес сервера:', 'Server URL:')}{' '}
                    <code className="font-mono text-[#181A1F] dark:text-[#F1F3F5]">
                      {getDefaultAppBaseUrl()}
                    </code>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(getDefaultAppBaseUrl()).catch(() => {});
                      setCopiedServerUrl(true);
                      setTimeout(() => setCopiedServerUrl(false), 1500);
                    }}
                    className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[#0B72E7] dark:text-[#58A6FF] hover:underline shrink-0"
                  >
                    {copiedServerUrl ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedServerUrl ? tr('Скопировано', 'Copied') : tr('Копировать', 'Copy')}</span>
                  </button>
                </div>

                {createdRawToken && (
                  <div className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-900 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="text-[12.5px] font-semibold text-emerald-800 dark:text-emerald-200">
                        {tr(
                          `Токен «${createdRawToken.name}» создан — скопируйте его сейчас`,
                          `Token "${createdRawToken.name}" created — copy it now`
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => setCreatedRawToken(null)}
                        className="p-0.5 rounded text-emerald-700/70 dark:text-emerald-300/70 hover:text-emerald-900 dark:hover:text-emerald-100"
                        title={tr('Скрыть', 'Hide')}
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    <p className="text-[11.5px] text-emerald-700 dark:text-emerald-300/90 leading-relaxed">
                      {tr(
                        'Для безопасности полный ключ показывается только один раз — на сервере хранится лишь его хэш. Передавайте его в заголовке ',
                        'For security, the full token is shown only once — only its hash is stored on the server. Pass it in the header '
                      )}
                      <code className="font-mono">Authorization: Bearer &lt;{tr('токен', 'token')}&gt;</code>.
                    </p>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={createdRawToken.rawToken}
                        onFocus={(e) => e.currentTarget.select()}
                        className="flex-1 min-w-0 h-8 px-2.5 rounded-md font-mono text-[12px] bg-white dark:bg-[#1B1D22] border border-emerald-300 dark:border-emerald-800 text-[#181A1F] dark:text-[#F1F3F5]"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(createdRawToken.rawToken).catch(() => {});
                          setCopiedRawToken(true);
                          setTimeout(() => setCopiedRawToken(false), 1800);
                        }}
                        className="h-8 px-3 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[12px] font-medium inline-flex items-center gap-1.5 shrink-0"
                      >
                        {copiedRawToken ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedRawToken ? tr('Скопировано', 'Copied') : tr('Копировать', 'Copy')}</span>
                      </button>
                    </div>
                  </div>
                )}

                {tokenError && (
                  <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-[12.5px] text-red-700 dark:text-red-300">
                    {tokenError}
                  </div>
                )}

                <form onSubmit={handleCreateApiToken} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newTokenName}
                    onChange={(e) => setNewTokenName(e.target.value)}
                    maxLength={80}
                    placeholder={tr('Название, напр. Chrome-расширение или Android', 'Name, e.g. Chrome Extension or Android')}
                    className="flex-1 min-w-0 h-9 px-3 rounded-lg text-[13px] bg-[#F6F7F9] dark:bg-[#2B2D33] border border-[#E2E5EB] dark:border-[#3A3D46] focus:border-[#0B72E7] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={creatingToken || !newTokenName.trim()}
                    className="h-9 px-3.5 rounded-lg bg-[#0B72E7] hover:bg-[#0960C5] disabled:opacity-50 text-white text-[12.5px] font-medium inline-flex items-center gap-1.5 shrink-0"
                  >
                    {creatingToken ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Plus className="w-3.5 h-3.5" />
                    )}
                    <span>{tr('Создать токен', 'Create Token')}</span>
                  </button>
                </form>

                {tokensLoading ? (
                  <div className="py-3 text-[12px] text-[#8B929E] flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>{tr('Загрузка токенов...', 'Loading tokens...')}</span>
                  </div>
                ) : apiTokens.length === 0 ? (
                  <div className="p-3 rounded-lg bg-[#F6F7F9] dark:bg-[#272A30] border border-dashed border-[#DCE0E8] dark:border-[#383C45] text-[12px] text-[#6B7280] dark:text-[#9CA3AF]">
                    {tr(
                      'Активных API-токенов пока нет. Создайте отдельный токен для каждого устройства или расширения — его можно отозвать в любой момент.',
                      'No active API tokens yet. Create a separate token for each device or extension — you can revoke it anytime.'
                    )}
                  </div>
                ) : (
                  <div className="divide-y divide-[#ECEEF2] dark:divide-[#30333A] rounded-lg border border-[#E6E8EC] dark:border-[#34373E] overflow-hidden">
                    {apiTokens.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-3 px-3 py-2.5 bg-white dark:bg-[#25282E]"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-[13px] font-medium text-[#181A1F] dark:text-[#F1F3F5] truncate">
                              {item.name}
                            </span>
                            <code className="px-1.5 py-0.5 rounded bg-[#F1F3F6] dark:bg-[#31343C] text-[11px] font-mono text-[#5F6672] dark:text-[#B4BAC6]">
                              {item.token_prefix}…
                            </code>
                          </div>
                          <div className="text-[11.5px] text-[#7A8290] dark:text-[#8E96A4]">
                            {tr('Создан:', 'Created:')} {formatTokenDate(item.created_at)} · {tr('Активность:', 'Last used:')} {formatTokenDate(item.last_used_at)}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRevokeApiToken(item.id)}
                          disabled={revokingTokenId === item.id}
                          className="h-7 px-2.5 rounded-md border border-red-200 dark:border-red-900/80 text-red-600 dark:text-red-400 hover:bg-red-500/10 text-[12px] font-medium inline-flex items-center gap-1 shrink-0 disabled:opacity-50"
                        >
                          {revokingTokenId === item.id ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Trash2 className="w-3 h-3" />
                          )}
                          <span>{tr('Отозвать', 'Revoke')}</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <hr className="border-[#ECEEF2] dark:border-[#30333A]" />

              {/* External Clients / CORS */}
              <section className="space-y-2.5">
                <button
                  type="button"
                  onClick={() => setShowCorsAdvanced((v) => !v)}
                  className="w-full flex items-center justify-between text-left group"
                >
                  <div className="flex items-center gap-2 text-[13px] font-semibold text-[#181A1F] dark:text-[#F1F3F5]">
                    <Globe className="w-4 h-4 text-[#0B72E7] shrink-0" />
                    <span>{tr('Доступ внешних веб-клиентов (CORS)', 'External Web Clients Access (CORS)')}</span>
                  </div>
                  {showCorsAdvanced ? (
                    <ChevronDown className="w-4 h-4 text-[#7A8290]" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-[#7A8290]" />
                  )}
                </button>
                <p className="text-[12px] text-[#5F6672] dark:text-[#A1A7B3] leading-relaxed">
                  {tr('Расширения браузера', 'Browser extensions')} (<code className="font-mono">chrome-extension://</code>,{' '}
                  <code className="font-mono">moz-extension://</code>){' '}
                  {tr(
                    'и Android-приложения работают с API-токенами сразу. Дополнительные адреса нужны только если вы подключаете сторонний веб-сайт.',
                    'and mobile apps work with API tokens right away. Extra origins are only needed if you connect a third-party web app.'
                  )}
                </p>

                {showCorsAdvanced && (
                  <form onSubmit={handleSaveCorsOrigins} className="space-y-2.5 pt-1">
                    {corsEnvOrigins.length > 0 && (
                      <div className="p-2.5 rounded-lg bg-[#F6F7F9] dark:bg-[#272A30] border border-[#E6E8EC] dark:border-[#34373E] text-[11.5px] text-[#5F6672] dark:text-[#A1A7B3]">
                        {tr('Из переменной', 'From')} <code className="font-mono">CORS_ALLOWED_ORIGINS</code>:{' '}
                        <span className="font-mono text-[#181A1F] dark:text-[#F1F3F5]">
                          {corsEnvOrigins.join(', ')}
                        </span>
                      </div>
                    )}

                    <div>
                      <label className="block text-[12px] font-medium text-[#5F6672] dark:text-[#A1A7B3] mb-1">
                        {tr(
                          'Разрешённые веб-источники (по одному на строку, без «*» и путей)',
                          'Allowed web origins (one per line, no "*" or paths)'
                        )}
                      </label>
                      <textarea
                        rows={3}
                        value={corsOriginsText}
                        onChange={(e) => setCorsOriginsText(e.target.value)}
                        placeholder={'https://my-app.example.com\nhttp://localhost:5173'}
                        className="w-full px-3 py-2 rounded-lg font-mono text-[12px] bg-[#F6F7F9] dark:bg-[#2B2D33] border border-[#E2E5EB] dark:border-[#3A3D46] focus:border-[#0B72E7] focus:outline-none resize-y"
                      />
                    </div>

                    {corsMessage && (
                      <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-[12px] text-emerald-700 dark:text-emerald-300">
                        {corsMessage}
                      </div>
                    )}
                    {corsError && (
                      <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-[12px] text-red-700 dark:text-red-300">
                        {corsError}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={corsSaving}
                      className="h-8 px-3.5 rounded-lg border border-[#D4DCE6] dark:border-[#3A3D46] hover:border-[#0B72E7] text-[12.5px] font-medium text-[#181A1F] dark:text-[#F1F3F5] inline-flex items-center gap-1.5 disabled:opacity-50"
                    >
                      {corsSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>{tr('Сохранить источники', 'Save Origins')}</span>
                    </button>
                  </form>
                )}
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
