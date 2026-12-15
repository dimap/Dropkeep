import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { useI18n } from '../i18n';

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  const { tr } = useI18n();

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-4 z-[60] flex items-center gap-2 rounded-lg bg-[#181A1F] dark:bg-[#2E3138] border border-amber-500/50 px-3 py-2 text-[12px] font-medium text-white shadow-lg"
    >
      <WifiOff className="w-3.5 h-3.5 text-amber-400 shrink-0" />
      <span>{tr('Нет подключения к сети — часть функций недоступна', 'You are offline — some features are unavailable')}</span>
    </div>
  );
}
