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

const DOCKER_COMPOSE_SNIPPET = `services:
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

const AI_ENV_SNIPPET = `# OpenAI / OpenRouter / DeepSeek / LiteLLM:
AI_API_URL=https://openrouter.ai/api/v1
AI_API_KEY=your-api-key
AI_MODEL=openai/gpt-4o-mini

# Или локальная Ollama на вашем сервере (API-ключ не обязателен):
# AI_API_URL=http://host.docker.internal:11434/v1
# AI_API_KEY=
# AI_MODEL=qwen2.5:7b`;

const THEME_OPTIONS: Array<{
  id: AppTheme;
  label: string;
  sidebarBg: string;
  sidebarLine: string;
  mainBg: string;
  cardBg: string;
}> = [
  {
    id: 'light',
    label: 'Светлая',
    sidebarBg: '#F1F3F6',
    sidebarLine: '#C5CCD6',
    mainBg: '#FFFFFF',
    cardBg: '#E6E9EF',
  },
  {
    id: 'dark',
    label: 'Тёмная',
    sidebarBg: '#1E2024',
    sidebarLine: '#484D57',
    mainBg: '#2A2C32',
    cardBg: '#3D414A',
  },
  {
    id: 'dark-sidebar',
    label: 'Тёмная панель',
    sidebarBg: '#1E2024',
    sidebarLine: '#4F5561',
    mainBg: '#FFFFFF',
    cardBg: '#E4E7EE',
  },
  {
    id: 'sepia',
    label: 'Сепия',
    sidebarBg: '#EFE5CE',
    sidebarLine: '#C2B496',
    mainBg: '#FAF5E8',
    cardBg: '#E6DAC0',
  },
];

const FALLBACK_COVER_OPTIONS: Array<{
  id: FallbackCoverStyle;
  label: string;
  description: string;
}> = [
  { id: 'minimal', label: 'Спокойный', description: 'Ровный нейтральный фон без узора' },
  { id: 'soft-tint', label: 'Оттенок', description: 'Мягкий пастельный тон по сайту' },
  { id: 'monochrome', label: 'Монохром', description: 'Буква домена на сдержанном фоне' },
  { id: 'paper', label: 'Тёплый', description: 'Кремовая бумага для глаз' },
  { id: 'dots', label: 'Точки', description: 'Деликатная еле заметная сетка' },
];

const CARD_BUTTON_OPTIONS: Array<{
  id: CardButtonId;
  label: string;
  icon: typeof Pencil;
}> = [
  { id: 'edit', label: 'Редактировать', icon: Pencil },
  { id: 'open', label: 'Открыть сайт', icon: ExternalLink },
  { id: 'copy', label: 'Копировать ссылку', icon: Copy },
  { id: 'pdf', label: 'Офлайн-копия', icon: FileDown },
  { id: 'favorite', label: 'Избранное', icon: Star },
  { id: 'trash', label: 'В корзину', icon: Trash2 },
];

const VIEW_MODE_OPTIONS: Array<{ id: ViewMode; label: string; icon: typeof LayoutGrid }> = [
  { id: 'grid', label: 'Карточки', icon: LayoutGrid },
  { id: 'masonry', label: 'Плитка', icon: LayoutGrid },
  { id: 'list', label: 'Список', icon: LayoutList },
  { id: 'headlines', label: 'Заголовки', icon: Rows3 },
];

const CLICK_ACTION_OPTIONS: Array<{ id: BookmarkClickAction; label: string }> = [
  { id: 'new_tab', label: 'Открыть в новой вкладке' },
  { id: 'same_tab', label: 'Открыть в текущей вкладке' },
  { id: 'inspector', label: 'Открыть предпросмотр' },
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
    const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<!-- This is an automatically generated file. -->
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Dropkeep Bookmarklet</TITLE>
<H1>Dropkeep</H1>
<DL><p>
    <DT><A HREF="${escapeHtmlAttr(bookmarkletCode)}" ADD_DATE="${nowSec}">+ Сохранить в Dropkeep</A>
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
        setTokenError(err instanceof Error ? err.message : 'Не удалось загрузить настройки доступа');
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
      setAiTestMsg(`Подключение успешно: ${res.model} (${res.latencyMs} мс)`);
    } catch (err) {
      setAiTestError(err instanceof Error ? err.message : 'Ошибка проверки подключения');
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
          ? `Бот @${updated.botUsername} подключён и запущен.`
          : 'Токен сохранён, бот запущен.'
      );
    } catch (err) {
      setTgError(err instanceof Error ? err.message : 'Не удалось подключить бота');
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
      setTgError(err instanceof Error ? err.message : 'Не удалось изменить состояние бота');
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
      setTgMessage('Токен Telegram-бота удалён.');
    } catch (err) {
      setTgError(err instanceof Error ? err.message : 'Не удалось удалить токен');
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
      setTgMessage(`Подключение успешно: @${res.username || res.name}`);
    } catch (err) {
      setTgError(err instanceof Error ? err.message : 'Ошибка проверки Telegram-бота');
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
      setTgError(err instanceof Error ? err.message : 'Не удалось создать код привязки');
    } finally {
      setTgPairingLoading(false);
    }
  };

  const handleAddTelegramUserId = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = tgUserIdInput.trim();
    if (!/^-?\d{4,20}$/.test(clean) || !tgStatus) {
      setTgError('Введите числовой Telegram ID (например 123456789)');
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
      setTgError(err instanceof Error ? err.message : 'Не удалось добавить Telegram ID');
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
      setTgError(err instanceof Error ? err.message : 'Не удалось удалить Telegram ID');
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
        if (res.attachmentsSaved > 0) extras.push(`изображений: ${res.attachmentsSaved}`);
        if (res.skippedTrashed > 0) extras.push(`пропущено из корзины: ${res.skippedTrashed}`);
        const suffix = extras.length ? ` (${extras.join(', ')})` : '';
        setImportStatus(`Успешно импортировано заметок: ${res.imported}${suffix}`);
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
      setImportStatus(`Успешно импортировано записей: ${result.imported}`);
      onDataChanged();
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Не удалось импортировать файл');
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
      if (totalAttachments > 0) extras.push(`изображений: ${totalAttachments}`);
      if (totalSkippedTrashed > 0) extras.push(`пропущено из корзины: ${totalSkippedTrashed}`);
      const suffix = extras.length ? ` (${extras.join(', ')})` : '';
      setImportStatus(`Успешно импортировано заметок и списков: ${totalImported}${suffix}`);
      onDataChanged();
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Не удалось импортировать заметки');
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
        res.removedCollections > 0 ? ` и коллекций: ${res.removedCollections}` : '';
      setDeleteAllStatus(`Удалено закладок: ${res.removedBookmarks}${colSuffix}.`);
      onDataChanged();
    } catch (err) {
      setDeleteAllError(err instanceof Error ? err.message : 'Не удалось удалить закладки');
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
      setSecMessage('Мастер-пароль установлен. Хэш сохранён в SQLite с использованием scrypt.');
    } catch (err) {
      setSecError(err instanceof Error ? err.message : 'Ошибка установки пароля');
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
      setSecMessage('Защита паролем отключена.');
    } catch (err) {
      setSecError(err instanceof Error ? err.message : 'Ошибка отключения пароля');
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
      setSecError(err instanceof Error ? err.message : 'Не удалось завершить сессию');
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
      setTokenError(err instanceof Error ? err.message : 'Не удалось создать API-токен');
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
      setTokenError(err instanceof Error ? err.message : 'Не удалось отозвать токен');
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
          ? `Сохранено разрешённых источников: ${res.origins.length}`
          : 'Дополнительный список веб-источников очищен.'
      );
    } catch (err) {
      setCorsError(err instanceof Error ? err.message : 'Не удалось сохранить список источников');
    } finally {
      setCorsSaving(false);
    }
  };

  const formatTokenDate = (iso: string | null) => {
    if (!iso) return 'не использовался';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString('ru-RU', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const tabs = [
    { id: 'app' as const, label: 'Приложение', icon: SlidersHorizontal },
    { id: 'data' as const, label: 'Данные', icon: Database },
    { id: 'tools' as const, label: 'Инструменты', icon: Wrench },
    { id: 'security' as const, label: 'Доступ', icon: Lock },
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
            Настройки Dropkeep
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть настройки"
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
                {/* Theme Swatches (Raindrop-style mini windows) */}
                <div className="grid grid-cols-1 sm:grid-cols-[180px_1fr] gap-2 sm:gap-4 items-start">
                  <div className="text-[13px] text-[#5F6672] dark:text-[#A1A7B3] sm:text-right sm:pt-2">
                    Тема
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    {THEME_OPTIONS.map((opt) => {
                      const active = preferences.theme === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => onUpdatePreferences({ theme: opt.id })}
                          className="group flex flex-col items-center gap-1.5 focus:outline-none"
                          title={opt.label}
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
                            {opt.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Fallback Cover Style Selector */}
                <div className="grid grid-cols-1 sm:grid-cols-[180px_1fr] gap-2 sm:gap-4 items-start">
                  <div className="text-[13px] text-[#5F6672] dark:text-[#A1A7B3] sm:text-right sm:pt-2">
                    Фон без превью
                  </div>
                  <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                    {FALLBACK_COVER_OPTIONS.map((opt) => {
                      const active = preferences.fallbackCoverStyle === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => onUpdatePreferences({ fallbackCoverStyle: opt.id })}
                          title={opt.description}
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
                            {opt.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Font Size */}
                <div className="grid grid-cols-1 sm:grid-cols-[180px_1fr] gap-2 sm:gap-4 items-center">
                  <div className="text-[13px] text-[#5F6672] dark:text-[#A1A7B3] sm:text-right">
                    Размер шрифта
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none w-fit">
                    <input
                      type="checkbox"
                      checked={preferences.largeFont}
                      onChange={(e) => onUpdatePreferences({ largeFont: e.target.checked })}
                      className="w-4 h-4 rounded accent-[#0B72E7]"
                    />
                    <span className="text-[13.5px] text-[#181A1F] dark:text-[#F1F3F5]">Крупный</span>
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
                    Вид по умолчанию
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
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <p className="text-[11.5px] text-[#7A828F] dark:text-[#8E94A0]">
                      Для фильтров и разделов, где вид не настроен отдельно.
                    </p>
                  </div>
                </div>

                {/* Bookmark Click Action */}
                <div className="grid grid-cols-1 sm:grid-cols-[180px_1fr] gap-2 sm:gap-4 items-center">
                  <label
                    htmlFor="pref-click-action"
                    className="text-[13px] text-[#5F6672] dark:text-[#A1A7B3] sm:text-right"
                  >
                    Клик по закладке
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
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Card Quick-Action Buttons */}
                <div className="grid grid-cols-1 sm:grid-cols-[180px_1fr] gap-2 sm:gap-4 items-start">
                  <div className="text-[13px] text-[#5F6672] dark:text-[#A1A7B3] sm:text-right sm:pt-2">
                    Кнопки
                  </div>
                  <div className="space-y-1.5">
                    <div className="inline-flex items-center gap-1 p-1 rounded-lg border border-[#D4DCE6] dark:border-[#3A3D46] bg-[#F8F9FB] dark:bg-[#272A30]">
                      {CARD_BUTTON_OPTIONS.map((btn) => {
                        const Icon = btn.icon;
                        const active = preferences.cardButtons.includes(btn.id);
                        return (
                          <button
                            key={btn.id}
                            type="button"
                            onClick={() => handleToggleCardButton(btn.id)}
                            title={`${btn.label} (${active ? 'включено' : 'выключено'})`}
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
                      Нажимайте на иконки, чтобы выбрать кнопки быстрого меню при наведении на карточку.
                    </p>
                  </div>
                </div>

                {/* Show Type Badge on Preview */}
                <div className="grid grid-cols-1 sm:grid-cols-[180px_1fr] gap-2 sm:gap-4 items-center">
                  <div className="text-[13px] text-[#5F6672] dark:text-[#A1A7B3] sm:text-right">
                    Метка на превью
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none w-fit">
                    <input
                      type="checkbox"
                      checked={preferences.showTypeBadge}
                      onChange={(e) => onUpdatePreferences({ showTypeBadge: e.target.checked })}
                      className="w-4 h-4 rounded accent-[#0B72E7]"
                    />
                    <span className="text-[13.5px] text-[#181A1F] dark:text-[#F1F3F5]">
                      Показывать тип закладки (Статья, Видео, Ссылка…)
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
                    Сортировать теги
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
                        По имени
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
                        По количеству закладок
                      </span>
                    </label>
                  </div>
                </div>

                {/* Nested Collections */}
                <div className="grid grid-cols-1 sm:grid-cols-[180px_1fr] gap-2 sm:gap-4 items-center">
                  <div className="text-[13px] text-[#5F6672] dark:text-[#A1A7B3] sm:text-right">
                    Вложенные коллекции
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none w-fit">
                    <input
                      type="checkbox"
                      checked={preferences.includeNested}
                      onChange={(e) => onUpdatePreferences({ includeNested: e.target.checked })}
                      className="w-4 h-4 rounded accent-[#0B72E7]"
                    />
                    <span className="text-[13.5px] text-[#181A1F] dark:text-[#F1F3F5]">
                      Показывать закладки из подпапок
                    </span>
                  </label>
                </div>

                {/* Confirm Permanent Delete */}
                <div className="grid grid-cols-1 sm:grid-cols-[180px_1fr] gap-2 sm:gap-4 items-center">
                  <div className="text-[13px] text-[#5F6672] dark:text-[#A1A7B3] sm:text-right">
                    Удаление навсегда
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
                      Запрашивать подтверждение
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
                    Закладок в базе
                  </div>
                  <div className="text-[17px] font-semibold tabular-nums text-[#181A1F] dark:text-[#F1F3F5] mt-0.5">
                    {stats.all}
                    {stats.trash > 0 && (
                      <span className="text-[12px] font-normal text-[#8B929E] ml-1">
                        (+{stats.trash} в корзине)
                      </span>
                    )}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-[#F6F7F9] dark:bg-[#272A30] border border-[#E6E8EC] dark:border-[#34373E]">
                  <div className="text-[11.5px] text-[#5F6672] dark:text-[#A1A7B3]">База SQLite</div>
                  <div className="text-[17px] font-semibold tabular-nums text-[#181A1F] dark:text-[#F1F3F5] mt-0.5">
                    {formatBytes(stats.dbSizeBytes)}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-[#F6F7F9] dark:bg-[#272A30] border border-[#E6E8EC] dark:border-[#34373E]">
                  <div className="text-[11.5px] text-[#5F6672] dark:text-[#A1A7B3]">
                    Офлайн-копии ({stats.offline})
                  </div>
                  <div className="text-[17px] font-semibold tabular-nums text-[#181A1F] dark:text-[#F1F3F5] mt-0.5">
                    {formatBytes(stats.snapshotsSizeBytes)}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-[#F6F7F9] dark:bg-[#272A30] border border-[#E6E8EC] dark:border-[#34373E]">
                  <div className="text-[11.5px] text-[#5F6672] dark:text-[#A1A7B3]">
                    Офлайн-видео ({stats.offlineVideos ?? 0})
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
                    Импорт закладок и заметок
                  </h3>
                  <p className="text-[12.5px] text-[#5F6672] dark:text-[#A1A7B3]">
                    Закладки из Raindrop.io, Chrome, Firefox, Safari и заметки из Google Keep, Obsidian, Markdown.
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
                      {importing ? 'Импорт...' : 'Закладки (.html, .csv, .json)'}
                    </div>
                    <div className="text-[11.5px] text-[#8B929E] mt-0.5">
                      Сохраняется дерево папок, теги и даты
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
                      {importing ? 'Импорт...' : 'Google Keep (.zip / .json) и .md'}
                    </div>
                    <div className="text-[11.5px] text-[#8B929E] mt-0.5">
                      Архив Takeout: тексты, чек-листы, цвета, метки и фото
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
                    Экспорт и резервная копия
                  </h3>
                  <p className="text-[12.5px] text-[#5F6672] dark:text-[#A1A7B3]">
                    Выгрузите библиотеку в открытом формате в любой момент.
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
                      Для браузеров и Raindrop
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => api.downloadExport('json')}
                    className="p-3 rounded-lg border border-[#E2E5EB] dark:border-[#34373E] hover:border-[#0B72E7] text-left transition-colors bg-white dark:bg-[#272A30]"
                  >
                    <div className="text-[13px] font-medium text-[#181A1F] dark:text-[#F1F3F5] flex items-center justify-between">
                      <span>Бэкап JSON</span>
                      <Download className="w-3.5 h-3.5 text-[#0B72E7]" />
                    </div>
                    <div className="text-[11.5px] text-[#7A828F] dark:text-[#8E96A4] mt-0.5">
                      Заметки, цитаты и метаданные
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => api.downloadExport('csv')}
                    className="p-3 rounded-lg border border-[#E2E5EB] dark:border-[#34373E] hover:border-[#0B72E7] text-left transition-colors bg-white dark:bg-[#272A30]"
                  >
                    <div className="text-[13px] font-medium text-[#181A1F] dark:text-[#F1F3F5] flex items-center justify-between">
                      <span>Таблица CSV</span>
                      <Download className="w-3.5 h-3.5 text-[#0B72E7]" />
                    </div>
                    <div className="text-[11.5px] text-[#7A828F] dark:text-[#8E96A4] mt-0.5">
                      Совместим с Excel и Raindrop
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
                      Удалить все закладки
                    </h3>
                    <p className="text-[12.5px] text-[#5F6672] dark:text-[#A1A7B3] leading-relaxed">
                      Удобно, чтобы очистить стартовые примеры или начать с чистого листа. Удаляются все закладки, корзина, заметки, офлайн PDF и локальные обложки — стартовые закладки повторно не создадутся.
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
                    Также удалить все коллекции (папки)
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
                        Удалить все закладки
                        {totalBookmarksCount > 0 ? ` (${totalBookmarksCount})` : ''}
                      </span>
                    </button>
                  </div>
                ) : (
                  <div className="p-3 rounded-lg bg-white dark:bg-[#1E2025] border border-red-300 dark:border-red-800/80 space-y-2.5">
                    <div className="text-[12.5px] font-medium text-[#181A1F] dark:text-[#F1F3F5]">
                      Точно удалить все закладки ({totalBookmarksCount})
                      {deleteCollectionsToo ? ' и все коллекции' : ''}? Это действие нельзя отменить.
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={deletingAll}
                        onClick={handleDeleteAllBookmarks}
                        className="h-8 px-3.5 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-[12.5px] font-medium inline-flex items-center gap-1.5"
                      >
                        {deletingAll && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        <span>{deletingAll ? 'Удаление...' : 'Да, удалить всё'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={deletingAll}
                        onClick={() => setDeleteAllConfirming(false)}
                        className="h-8 px-3 rounded-lg text-[12.5px] font-medium text-[#5F6672] dark:text-[#A1A7B3] hover:bg-[#F3F4F6] dark:hover:bg-[#2E3138]"
                      >
                        Отмена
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
                    Мобильное приложение (PWA)
                  </h3>
                </div>

                <PWAInstallButton variant="panel" />

                <p className="text-[12px] text-[#5F6672] dark:text-[#A1A7B3] leading-relaxed">
                  После установки на Android через Chrome Dropkeep появляется в системном меню{' '}
                  <strong className="font-medium text-[#181A1F] dark:text-[#F1F3F5]">«Поделиться»</strong>{' '}
                  — можно отправлять ссылки из Telegram, YouTube и браузера прямо в коллекцию. Для установки PWA
                  сервер должен открываться по HTTPS (или локально).
                </p>
              </section>

              <hr className="border-[#ECEEF2] dark:border-[#30333A]" />

              {/* Browser Extension */}
              <section className="space-y-3">
                <div className="flex items-center gap-2">
                  <Puzzle className="w-4 h-4 text-[#0B72E7]" />
                  <h3 className="text-[13.5px] font-semibold text-[#181A1F] dark:text-[#F1F3F5]">
                    Расширение для браузера
                  </h3>
                </div>

                <div className="p-3.5 rounded-xl bg-[#F6F7F9] dark:bg-[#272A30] border border-[#E6E8EC] dark:border-[#34373E] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-0.5 min-w-0">
                    <div className="text-[13px] font-medium text-[#181A1F] dark:text-[#F1F3F5]">
                      Chrome, Edge, Brave, Яндекс, Vivaldi и Firefox
                    </div>
                    <div className="text-[12px] text-[#5F6672] dark:text-[#A1A7B3]">
                      Сохранение по клику, горячая клавиша{' '}
                      <kbd className="px-1 py-0.5 rounded bg-white dark:bg-[#1E2025] border border-[#DCE0E6] dark:border-[#3A3D46] text-[11px] font-mono">
                        Alt+Shift+D
                      </kbd>
                      , контекстное меню и ИИ-подбор.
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
                          err instanceof Error ? err.message : 'Не удалось скачать расширение'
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
                    <span>Скачать архив (.zip)</span>
                  </button>
                </div>

                {extDownloadError && (
                  <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-[12px] text-red-700 dark:text-red-300">
                    {extDownloadError}
                  </div>
                )}

                <ol className="text-[12px] text-[#5F6672] dark:text-[#A1A7B3] space-y-1 pl-4 list-decimal leading-relaxed">
                  <li>Распакуйте скачанный архив <code className="font-mono">dropkeep-extension.zip</code>.</li>
                  <li>
                    Откройте <code className="font-mono">chrome://extensions</code>, включите{' '}
                    <strong className="font-medium text-[#181A1F] dark:text-[#F1F3F5]">Режим разработчика</strong>{' '}
                    и нажмите{' '}
                    <strong className="font-medium text-[#181A1F] dark:text-[#F1F3F5]">Загрузить распакованное</strong>.
                  </li>
                  <li>
                    Укажите адрес сервера и API-токен — создать его можно во вкладке{' '}
                    <button
                      type="button"
                      onClick={() => setTab('security')}
                      className="text-[#0B72E7] dark:text-[#58A6FF] font-medium hover:underline"
                    >
                      Доступ → API-токены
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
                    Букмарклет для браузера
                  </h3>
                </div>

                <div className="p-3.5 rounded-xl bg-[#F6F7F9] dark:bg-[#272A30] border border-[#E6E8EC] dark:border-[#34373E] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="text-[13px] font-medium text-[#181A1F] dark:text-[#F1F3F5]">
                      Перетащите кнопку на панель закладок
                    </div>
                    <div className="text-[12px] text-[#5F6672] dark:text-[#A1A7B3]">
                      Показать панель:{' '}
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
                    title="Перетащите эту кнопку на панель закладок браузера"
                    className="h-9 px-3.5 rounded-lg bg-[#0B72E7] hover:bg-[#0960C5] text-white text-[13px] font-medium inline-flex items-center justify-center gap-1.5 shadow-xs cursor-grab active:cursor-grabbing whitespace-nowrap shrink-0 select-none"
                  >
                    <GripVertical className="w-3.5 h-3.5 opacity-75" />
                    <span>+ Сохранить в Dropkeep</span>
                  </a>
                </div>

                {bookmarkletClickHint && (
                  <div className="p-2.5 rounded-lg bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900 text-[12px] text-blue-700 dark:text-blue-300">
                    Зажмите кнопку мышкой и перетащите на панель закладок, либо скопируйте JS-код ниже.
                  </div>
                )}

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <input
                    type="url"
                    value={bookmarkletBaseUrl}
                    onChange={(e) => setBookmarkletBaseUrl(e.target.value)}
                    placeholder="https://bookmarks.example.com"
                    aria-label="Адрес вашего Dropkeep"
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
                      <span>{copiedBookmarklet ? 'Скопировано' : 'JS-код'}</span>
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
                    Введите корректный адрес, начинающийся с http:// или https://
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
                      <span>Telegram-бот</span>
                      {tgStatus?.running && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 text-[11px] font-medium">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                          Активен
                        </span>
                      )}
                    </h3>
                    <p className="text-[12px] text-[#5F6672] dark:text-[#A1A7B3] mt-1 leading-relaxed">
                      Сохраняйте ссылки и заметки прямо из Telegram и просматривайте свои закладки,
                      коллекции и теги без открытия браузера.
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
                        <span>Проверить</span>
                      </button>
                      {tgStatus.source === 'db' && (
                        <button
                          type="button"
                          onClick={handleToggleTelegramEnabled}
                          disabled={tgSaving}
                          className="h-8 px-2.5 rounded-lg border border-[#D4DCE6] dark:border-[#3A3D46] hover:border-[#0B72E7] text-[12px] font-medium text-[#5F6672] dark:text-[#C4C9D4] hover:text-[#181A1F] dark:hover:text-white disabled:opacity-50"
                        >
                          {tgStatus.enabled ? 'Пауза' : 'Включить'}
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
                              'Бот настроен'
                            )}
                          </span>
                          <code className="px-1.5 py-0.5 rounded bg-white dark:bg-[#1E2025] border border-[#E2E5EB] dark:border-[#3A3D46] text-[11px] font-mono text-[#5F6672] dark:text-[#A1A7B3]">
                            {tgStatus.maskedToken}
                          </code>
                          {tgStatus.source === 'env' && (
                            <span className="text-[11px] text-[#7A828F]">(из .env)</span>
                          )}
                        </div>
                        <div className="text-[11.5px] text-[#7A828F] dark:text-[#8E96A4]">
                          {tgStatus.running
                            ? 'Long polling работает · внешние порты не требуются'
                            : tgStatus.enabled
                              ? 'Остановлен'
                              : 'На паузе'}
                        </div>
                      </div>

                      {tgStatus.source === 'db' && (
                        <button
                          type="button"
                          onClick={handleClearTelegramToken}
                          disabled={tgSaving}
                          className="text-[12px] font-medium text-red-600 dark:text-red-400 hover:underline disabled:opacity-50"
                        >
                          Отключить
                        </button>
                      )}
                    </div>

                    {/* Authorized Telegram Users & One-Time Pairing */}
                    <div className="pt-2.5 border-t border-[#E6E8EC] dark:border-[#34373E] space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-[12px] font-medium text-[#181A1F] dark:text-[#F1F3F5]">
                          Доступ по Telegram ID
                        </div>
                        <button
                          type="button"
                          onClick={handleGenerateTelegramPairing}
                          disabled={tgPairingLoading}
                          className="h-7 px-2.5 rounded-md bg-[#0B72E7] hover:bg-[#0960C5] disabled:opacity-55 text-white text-[11.5px] font-medium inline-flex items-center gap-1.5"
                        >
                          {tgPairingLoading && <Loader2 className="w-3 h-3 animate-spin" />}
                          <span>Привязать кодом</span>
                        </button>
                      </div>

                      {tgStatus.pairingCode && (
                        <div className="p-2.5 rounded-lg bg-blue-50 dark:bg-blue-950/35 border border-blue-200 dark:border-blue-900 flex flex-wrap items-center justify-between gap-2 text-[12px]">
                          <div className="text-blue-900 dark:text-blue-200">
                            Отправьте боту:{' '}
                            <code className="px-1.5 py-0.5 rounded bg-white dark:bg-[#1A2233] font-mono font-semibold">
                              /pair {tgStatus.pairingCode}
                            </code>{' '}
                            <span className="text-[11px] opacity-80">(действует 10 мин.)</span>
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
                            <span>{copiedPairCmd ? 'Скопировано' : 'Копировать'}</span>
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
                                title="Удалить доступ"
                                className="p-0.5 rounded text-[#8B929E] hover:text-red-500"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </span>
                          ))}
                        </div>
                      ) : (
                        <p className="text-[11.5px] text-[#B45309] dark:text-[#FBBF24]">
                          Список пуст — бот никому не отвечает, пока вы не привяжете свой Telegram ID или код.
                        </p>
                      )}

                      <form onSubmit={handleAddTelegramUserId} className="flex items-center gap-2">
                        <input
                          type="text"
                          value={tgUserIdInput}
                          onChange={(e) => setTgUserIdInput(e.target.value)}
                          placeholder="Добавить числовой Telegram ID вручную"
                          className="flex-1 min-w-0 h-8 px-2.5 rounded-lg text-[12px] font-mono bg-white dark:bg-[#1E2025] border border-[#DCE0E6] dark:border-[#3A3D46] focus:border-[#0B72E7] focus:outline-none"
                        />
                        <button
                          type="submit"
                          disabled={tgSaving || !tgUserIdInput.trim()}
                          className="h-8 px-3 rounded-lg border border-[#D4DCE6] dark:border-[#3A3D46] hover:border-[#0B72E7] text-[12px] font-medium inline-flex items-center gap-1 disabled:opacity-50"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Добавить</span>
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
                      Создайте бота через{' '}
                      <a
                        href="https://t.me/BotFather"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#0B72E7] dark:text-[#58A6FF] font-medium hover:underline"
                      >
                        @BotFather
                      </a>{' '}
                      командой <code className="font-mono">/newbot</code> и вставьте токен ниже:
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
                        <span>Подключить</span>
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
                  Команды: <code className="font-mono">/list</code> (последние),{' '}
                  <code className="font-mono">/fav</code> (избранное),{' '}
                  <code className="font-mono">/search</code> (поиск),{' '}
                  <code className="font-mono">/collections</code> (папки),{' '}
                  <code className="font-mono">/tags</code> (теги),{' '}
                  <code className="font-mono">/note</code> (заметка) или просто отправьте любую ссылку с{' '}
                  <code className="font-mono">#тегами</code>.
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
                          ? `ИИ подключён (${aiStatus.model})`
                          : 'ИИ-помощник не настроен'}
                      </span>
                    </div>
                    <p className="text-[12px] text-[#5F6672] dark:text-[#A1A7B3] leading-relaxed">
                      {aiStatus?.configured
                        ? `Сервер: ${aiStatus.endpointHost} · ${
                            aiStatus.hasApiKey ? 'API-ключ задан' : 'локальный режим без ключа'
                          } · умный поиск, TL;DR и авто-описание YouTube-видео активны`
                        : 'Опционально: умный поиск, краткие выжимки (TL;DR), авто-описание YouTube-роликов по содержимому и подбор тегов через OpenAI, OpenRouter или локальную Ollama.'}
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
                      <span>{aiTesting ? 'Проверка...' : 'Проверить'}</span>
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
                    <span>Показать переменные .env для подключения ИИ</span>
                  </button>
                  {showAiEnv && (
                    <div className="mt-2 space-y-1.5">
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(AI_ENV_SNIPPET).catch(() => {});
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
                          <span>{copiedAiEnv ? 'Скопировано' : 'Копировать'}</span>
                        </button>
                      </div>
                      <pre className="p-3 rounded-lg bg-[#16181D] text-[#E2E8F0] text-[11.5px] font-mono overflow-x-auto leading-relaxed">
                        {AI_ENV_SNIPPET}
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
                    <span>Сервер и Docker</span>
                  </div>
                  <div className="text-[12px] text-[#5F6672] dark:text-[#A1A7B3] leading-relaxed">
                    Офлайн-копии:{' '}
                    <strong className="text-[#181A1F] dark:text-[#F1F3F5] font-medium">
                      Полная HTML-копия страницы (со стилями и картинками, без Gotenberg)
                    </strong>
                    {' · '}
                    Прокси сборщика:{' '}
                    <strong className="text-[#181A1F] dark:text-[#F1F3F5] font-medium">
                      {stats.scraperProxy?.configured
                        ? `${stats.scraperProxy.protocol.toUpperCase()} (${
                            stats.scraperProxy.mode === 'always' ? 'всегда' : 'фолбэк'
                          })`
                        : 'не задан'}
                    </strong>
                    {stats.pdfEngineStatus === 'chromium' && (
                      <>
                        {' · '}
                        Скриншоты обложек:{' '}
                        <strong className="text-[#181A1F] dark:text-[#F1F3F5] font-medium">
                          Gotenberg подключён
                        </strong>
                      </>
                    )}
                    {' · '}
                    YouTube yt-dlp:{' '}
                    <strong className="text-[#181A1F] dark:text-[#F1F3F5] font-medium">
                      {stats.ytDlpAvailable ? 'подключён' : 'не найден (доступен в Docker-образе)'}
                    </strong>
                    {' · '}
                    Том данных: <code className="font-mono">/data</code>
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
                    <span>Показать пример docker-compose.yml</span>
                  </button>
                  {showDockerCompose && (
                    <div className="mt-2 space-y-1.5">
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(DOCKER_COMPOSE_SNIPPET).catch(() => {});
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
                          <span>{copiedCompose ? 'Скопировано' : 'Копировать'}</span>
                        </button>
                      </div>
                      <pre className="p-3 rounded-lg bg-[#16181D] text-[#E2E8F0] text-[11.5px] font-mono overflow-x-auto leading-relaxed">
                        {DOCKER_COMPOSE_SNIPPET}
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
                          ? 'Защита активна (через APP_PASSWORD)'
                          : 'Защита мастер-паролем активна'
                        : 'Открытый локальный режим (без пароля)'}
                    </div>
                    <p className="text-[#5F6672] dark:text-[#A1A7B3] leading-relaxed">
                      {authStatus.authEnabled
                        ? 'Сессия сохраняется в защищённой HttpOnly-cookie на время работы браузера (переживает обновление страницы и новые вкладки, сбрасывается при закрытии браузера).'
                        : 'Для домашней сети за Tailscale можно оставить без пароля. При публикации через обратный прокси (Caddy / Nginx) задайте мастер-пароль здесь или через переменную APP_PASSWORD в Docker.'}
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
                    <span>Выйти</span>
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
                        ? 'Новый мастер-пароль'
                        : 'Установить мастер-пароль (от 6 символов)'}
                    </label>
                    <input
                      type="password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="Введите надёжный пароль"
                      className="w-full h-9 px-3 rounded-lg text-[13.5px] bg-[#F6F7F9] dark:bg-[#2B2D33] border border-[#E2E5EB] dark:border-[#3A3D46] focus:border-[#0B72E7] focus:outline-none"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="submit"
                      disabled={secLoading || newPassword.trim().length < 6}
                      className="h-9 px-4 rounded-lg bg-[#0B72E7] hover:bg-[#0960C5] disabled:opacity-50 text-white text-[13px] font-medium"
                    >
                      {authStatus.authEnabled ? 'Сменить пароль' : 'Включить защиту'}
                    </button>
                    {authStatus.authEnabled && (
                      <button
                        type="button"
                        onClick={handleDisablePassword}
                        disabled={secLoading}
                        className="h-9 px-3.5 rounded-lg border border-red-300 dark:border-red-800 text-red-600 dark:text-red-400 text-[13px] font-medium hover:bg-red-500/10"
                      >
                        Отключить пароль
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
                      <span>API-токены для расширений и приложений</span>
                    </h3>
                    <p className="text-[12px] text-[#5F6672] dark:text-[#A1A7B3] mt-1 leading-relaxed">
                      Постоянные ключи доступа для расширения браузера, Android-приложения или скриптов.
                      Не сбрасываются при закрытии браузера и работают отдельно от мастер-пароля.
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#F6F7F9] dark:bg-[#272A30] border border-[#E6E8EC] dark:border-[#34373E] text-[12px]">
                  <div className="min-w-0 truncate text-[#5F6672] dark:text-[#A1A7B3]">
                    Адрес сервера:{' '}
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
                    <span>{copiedServerUrl ? 'Скопировано' : 'Копировать'}</span>
                  </button>
                </div>

                {createdRawToken && (
                  <div className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-900 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="text-[12.5px] font-semibold text-emerald-800 dark:text-emerald-200">
                        Токен «{createdRawToken.name}» создан — скопируйте его сейчас
                      </div>
                      <button
                        type="button"
                        onClick={() => setCreatedRawToken(null)}
                        className="p-0.5 rounded text-emerald-700/70 dark:text-emerald-300/70 hover:text-emerald-900 dark:hover:text-emerald-100"
                        title="Скрыть"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    <p className="text-[11.5px] text-emerald-700 dark:text-emerald-300/90 leading-relaxed">
                      Для безопасности полный ключ показывается только один раз — на сервере хранится лишь его хэш.
                      Передавайте его в заголовке <code className="font-mono">Authorization: Bearer &lt;токен&gt;</code>.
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
                        <span>{copiedRawToken ? 'Скопировано' : 'Копировать'}</span>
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
                    placeholder="Название, напр. Chrome-расширение или Android"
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
                    <span>Создать токен</span>
                  </button>
                </form>

                {tokensLoading ? (
                  <div className="py-3 text-[12px] text-[#8B929E] flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Загрузка токенов...</span>
                  </div>
                ) : apiTokens.length === 0 ? (
                  <div className="p-3 rounded-lg bg-[#F6F7F9] dark:bg-[#272A30] border border-dashed border-[#DCE0E8] dark:border-[#383C45] text-[12px] text-[#6B7280] dark:text-[#9CA3AF]">
                    Активных API-токенов пока нет. Создайте отдельный токен для каждого устройства или расширения — его можно отозвать в любой момент.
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
                            Создан: {formatTokenDate(item.created_at)} · Активность: {formatTokenDate(item.last_used_at)}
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
                          <span>Отозвать</span>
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
                    <span>Доступ внешних веб-клиентов (CORS)</span>
                  </div>
                  {showCorsAdvanced ? (
                    <ChevronDown className="w-4 h-4 text-[#7A8290]" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-[#7A8290]" />
                  )}
                </button>
                <p className="text-[12px] text-[#5F6672] dark:text-[#A1A7B3] leading-relaxed">
                  Расширения браузера (<code className="font-mono">chrome-extension://</code>,{' '}
                  <code className="font-mono">moz-extension://</code>) и Android-приложения работают с API-токенами сразу.
                  Дополнительные адреса нужны только если вы подключаете сторонний веб-сайт.
                </p>

                {showCorsAdvanced && (
                  <form onSubmit={handleSaveCorsOrigins} className="space-y-2.5 pt-1">
                    {corsEnvOrigins.length > 0 && (
                      <div className="p-2.5 rounded-lg bg-[#F6F7F9] dark:bg-[#272A30] border border-[#E6E8EC] dark:border-[#34373E] text-[11.5px] text-[#5F6672] dark:text-[#A1A7B3]">
                        Из переменной <code className="font-mono">CORS_ALLOWED_ORIGINS</code>:{' '}
                        <span className="font-mono text-[#181A1F] dark:text-[#F1F3F5]">
                          {corsEnvOrigins.join(', ')}
                        </span>
                      </div>
                    )}

                    <div>
                      <label className="block text-[12px] font-medium text-[#5F6672] dark:text-[#A1A7B3] mb-1">
                        Разрешённые веб-источники (по одному на строку, без «*» и путей)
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
                      <span>Сохранить источники</span>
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
