import { useState } from 'react';
import { CheckCircle2, Download, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { useI18n } from '../i18n';

interface PWAInstallButtonProps {
  variant?: 'icon' | 'panel';
}

export function PWAInstallButton({ variant = 'icon' }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const { tr } = useI18n();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  const iosGuideModal = showIOSGuide ? (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4"
      onClick={() => setShowIOSGuide(false)}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-xl bg-white dark:bg-[#222429] border border-[#E6E8EC] dark:border-[#34373E] p-5 shadow-2xl space-y-3"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[14.5px] font-semibold text-[#181A1F] dark:text-[#F1F3F5]">
            {tr('Установка на iPhone и iPad', 'Install on iPhone and iPad')}
          </h3>
          <button
            type="button"
            onClick={() => setShowIOSGuide(false)}
            aria-label={tr('Закрыть', 'Close')}
            className="w-7 h-7 rounded-md flex items-center justify-center text-[#7A8290] hover:bg-[#F1F3F6] dark:hover:bg-[#2E3138]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <ol className="text-[13px] text-[#4B525E] dark:text-[#C5CAD4] space-y-2 pl-4 list-decimal leading-relaxed">
          <li>
            {tr('Нажмите кнопку ', 'Tap the ')}
            <strong className="font-semibold text-[#181A1F] dark:text-[#F1F3F5] inline-flex items-center gap-1">
              <Share className="w-3.5 h-3.5 text-[#0B72E7]" /> {tr('Поделиться', 'Share')}
            </strong>
            {tr(' в нижней панели Safari.', ' button in the Safari toolbar.')}
          </li>
          <li>
            {tr('Прокрутите меню вниз и выберите ', 'Scroll down the menu and choose ')}
            <strong className="font-semibold text-[#181A1F] dark:text-[#F1F3F5]">
              {tr('На экран «Домой»', 'Add to Home Screen')}
            </strong>
            .
          </li>
          <li>
            {tr(
              'Нажмите «Добавить» — Dropkeep откроется как отдельное приложение.',
              'Tap "Add" — Dropkeep will launch as a standalone app.'
            )}
          </li>
        </ol>
        <button
          type="button"
          onClick={() => setShowIOSGuide(false)}
          className="w-full h-9 rounded-lg bg-[#0B72E7] hover:bg-[#0960C5] text-white text-[13px] font-medium"
        >
          {tr('Понятно', 'Got it')}
        </button>
      </div>
    </div>
  ) : null;

  if (variant === 'icon') {
    if (isInstalled) return null;

    if (isInstallable) {
      return (
        <button
          type="button"
          onClick={() => {
            void install();
          }}
          title={tr('Установить Dropkeep как приложение (PWA)', 'Install Dropkeep as an app (PWA)')}
          aria-label={tr('Установить Dropkeep как приложение', 'Install Dropkeep as an app')}
          className="w-8 h-8 rounded-md flex items-center justify-center text-[#0B72E7] dark:text-[#58A6FF] hover:bg-[#E8F1FD] dark:hover:bg-[#192B44] transition-colors"
        >
          <Download className="w-4 h-4" />
        </button>
      );
    }

    if (isIOS) {
      return (
        <>
          <button
            type="button"
            onClick={() => setShowIOSGuide(true)}
            title={tr('Установить на экран «Домой»', 'Add to Home Screen')}
            aria-label={tr('Установить на iPhone или iPad', 'Install on iPhone or iPad')}
            className="w-8 h-8 rounded-md flex items-center justify-center text-[#0B72E7] dark:text-[#58A6FF] hover:bg-[#E8F1FD] dark:hover:bg-[#192B44] transition-colors"
          >
            <Smartphone className="w-4 h-4" />
          </button>
          {iosGuideModal}
        </>
      );
    }

    return null;
  }

  // Panel variant inside Settings -> Tools
  return (
    <>
      <div className="p-3.5 rounded-xl bg-[#F6F7F9] dark:bg-[#272A30] border border-[#E6E8EC] dark:border-[#34373E] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <div className="text-[13px] font-medium text-[#181A1F] dark:text-[#F1F3F5]">
            {isInstalled
              ? tr('Приложение Dropkeep уже установлено', 'Dropkeep app is already installed')
              : tr('Android, iOS и настольные браузеры', 'Android, iOS, and desktop browsers')}
          </div>
          <div className="text-[12px] text-[#5F6672] dark:text-[#A1A7B3]">
            {isInstalled
              ? tr(
                  'Работает в отдельном окне. На Android доступно сохранение через системное меню «Поделиться».',
                  'Runs in a standalone window. On Android, you can save links directly from the system Share sheet.'
                )
              : tr(
                  'Открывается как отдельное приложение без панели браузера. На Android появляется в меню «Поделиться».',
                  'Opens as a standalone app without browser chrome. On Android, it appears in the system Share menu.'
                )}
          </div>
        </div>

        {isInstalled ? (
          <span className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-emerald-700 dark:text-emerald-400 whitespace-nowrap shrink-0">
            <CheckCircle2 className="w-4 h-4" />
            <span>{tr('Установлено', 'Installed')}</span>
          </span>
        ) : isInstallable ? (
          <button
            type="button"
            onClick={() => {
              void install();
            }}
            className="h-9 px-3.5 rounded-lg bg-[#0B72E7] hover:bg-[#0960C5] text-white text-[13px] font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{tr('Установить приложение', 'Install app')}</span>
          </button>
        ) : isIOS ? (
          <button
            type="button"
            onClick={() => setShowIOSGuide(true)}
            className="h-9 px-3.5 rounded-lg bg-[#0B72E7] hover:bg-[#0960C5] text-white text-[13px] font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Smartphone className="w-3.5 h-3.5" />
            <span>{tr('Как установить на iOS', 'How to install on iOS')}</span>
          </button>
        ) : (
          <span className="text-[12px] text-[#7A8290] dark:text-[#98A0AE] whitespace-nowrap shrink-0">
            {tr('Меню браузера → «Установить»', 'Browser menu → "Install"')}
          </span>
        )}
      </div>
      {iosGuideModal}
    </>
  );
}
