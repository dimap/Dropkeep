import { useEffect, useMemo, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  Download,
  ExternalLink,
  History,
  Loader2,
  Minus,
  Monitor,
  Plus,
  RefreshCw,
  Smartphone,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { api } from '../api';
import { useI18n } from '../i18n';
import type { Bookmark } from '../types';
import { formatBytes, formatShortDate, isSafeExternalHref } from '../utils/icons';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

type ReaderTheme = 'light' | 'sepia' | 'dark';
type ViewportMode = 'desktop' | 'mobile';

interface PdfViewerModalProps {
  bookmark: Bookmark;
  onClose: () => void;
  onRefreshSnapshot: () => Promise<void>;
  refreshing: boolean;
}

const READER_THEME_VARS: Record<ReaderTheme, string> = {
  light:
    '--dk-bg:#ffffff;--dk-surface:#f6f7f9;--dk-border:#e4e7ec;--dk-text:#1c2026;--dk-muted:#5d6673;--dk-accent:#0b72e7;--dk-code-bg:#f1f4f8;',
  sepia:
    '--dk-bg:#faf4e6;--dk-surface:#f1e8d3;--dk-border:#dfd3b7;--dk-text:#2d251b;--dk-muted:#6e614e;--dk-accent:#9a5b13;--dk-code-bg:#efe5ce;',
  dark:
    '--dk-bg:#1b1d22;--dk-surface:#23262d;--dk-border:#323640;--dk-text:#e8ecf2;--dk-muted:#9aa3b2;--dk-accent:#58a6ff;--dk-code-bg:#262a33;',
};

function injectArchiveTheme(html: string, theme: ReaderTheme, fontScale: number): string {
  const overrideStyle = `<style>:root{${READER_THEME_VARS[theme]}--dk-font-scale:${fontScale.toFixed(2)};}</style>`;
  if (html.includes('</head>')) {
    return html.replace('</head>', `${overrideStyle}</head>`);
  }
  return `${overrideStyle}${html}`;
}

function isFullPageArchiveHtml(html: string): boolean {
  if (!html) return false;
  const headSlice = html.slice(0, 600);
  return /data-dk-snapshot\s*=\s*["']fullpage["']/i.test(headSlice);
}

function PdfPageCanvas({
  pdfDoc,
  pageNumber,
  scale,
}: {
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  scale: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;

    pdfDoc
      .getPage(pageNumber)
      .then((page) => {
        if (cancelled) return;
        const canvas = canvasRef.current;
        if (!canvas) return;

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = page.getViewport({ scale });
        const context = canvas.getContext('2d');
        if (!context) return;

        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        context.setTransform(dpr, 0, 0, dpr, 0, 0);
        renderTask = page.render({
          canvasContext: context,
          viewport,
          canvas,
        });
        return renderTask.promise;
      })
      .catch(() => {
        // Ignore cancelled renders on zoom/unmount
      });

    return () => {
      cancelled = true;
      try {
        renderTask?.cancel();
      } catch {
        // ignore
      }
    };
  }, [pdfDoc, pageNumber, scale]);

  return (
    <div className="bg-white shadow-md rounded-xs overflow-hidden max-w-full">
      <canvas ref={canvasRef} className="block max-w-full h-auto" />
    </div>
  );
}

export function PdfViewerModal({
  bookmark,
  onClose,
  onRefreshSnapshot,
  refreshing,
}: PdfViewerModalProps) {
  const { tr } = useI18n();
  const [format, setFormat] = useState<'html' | 'pdf' | null>(null);
  const [rawHtml, setRawHtml] = useState('');
  const [viewportMode, setViewportMode] = useState<ViewportMode>('desktop');
  const [readerTheme, setReaderTheme] = useState<ReaderTheme>(() =>
    document.documentElement.classList.contains('dark') ? 'dark' : 'light'
  );
  const [fontScale, setFontScale] = useState(1);

  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [scale, setScale] = useState(() => (window.innerWidth < 640 ? 0.65 : 1.15));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;

    setLoading(true);
    setError('');
    setFormat(null);
    setRawHtml('');
    setPdfDoc(null);
    setNumPages(0);

    api
      .fetchSnapshotContent(bookmark.id)
      .then((res) => {
        if (!active) return null;
        if (res.format === 'html') {
          setFormat('html');
          setRawHtml(res.html);
          return null;
        }
        setFormat('pdf');
        loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(res.buffer) });
        return loadingTask.promise;
      })
      .then((doc) => {
        if (!doc) return;
        if (!active) {
          loadingTask?.destroy().catch(() => {});
          return;
        }
        setPdfDoc(doc);
        setNumPages(doc.numPages);
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof Error
              ? err.message
              : tr('Не удалось отобразить офлайн-копию', 'Failed to display offline copy')
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      loadingTask?.destroy().catch(() => {});
    };
  }, [bookmark.id, bookmark.snapshot_created_at]);

  const isFullPage = useMemo(() => isFullPageArchiveHtml(rawHtml), [rawHtml]);

  const iframeHtml = useMemo(() => {
    if (!rawHtml) return '';
    // Preserve exact original CSS for full-page archives; only inject reader theme on fallback/legacy reader copies
    if (isFullPage) return rawHtml;
    return injectArchiveTheme(rawHtml, readerTheme, fontScale);
  }, [rawHtml, isFullPage, readerTheme, fontScale]);

  const handleDownload = async () => {
    try {
      await api.downloadPdfSnapshot(bookmark.id, bookmark.title);
    } catch {
      // ignore
    }
  };

  const waybackHref = isSafeExternalHref(bookmark.url)
    ? `https://web.archive.org/web/*/${bookmark.url}`
    : '';
  const zoomPercent = Math.round(scale * 100);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-2 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full ${
          isFullPage ? 'max-w-[1360px] h-[94vh]' : 'max-w-[980px] h-[92vh]'
        } flex flex-col rounded-xl bg-white dark:bg-[#1E1F23] border border-[#E6E8EC] dark:border-[#34373E] shadow-2xl overflow-hidden`}
      >
        {/* Header */}
        <div className="px-4 py-2.5 border-b border-[#E6E8EC] dark:border-[#2B2D32] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-[14px] font-semibold text-[#181A1F] dark:text-[#F1F3F5] truncate">
              {bookmark.title}
            </h2>
            <div className="text-[12px] text-[#7A828F] dark:text-[#8E96A4] flex items-center gap-2 tabular-nums">
              <span>
                {format === 'pdf'
                  ? tr('PDF (архив)', 'PDF (archive)')
                  : isFullPage
                    ? tr('Копия веб-страницы (HTML)', 'Archived web page (HTML)')
                    : tr('Офлайн-копия HTML', 'Offline HTML copy')}
              </span>
              <span aria-hidden="true">·</span>
              <span>{formatBytes(bookmark.snapshot_size)}</span>
              {format === 'pdf' && numPages > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    {numPages} {tr('стр.', 'pp.')}
                  </span>
                </>
              )}
              {bookmark.snapshot_created_at && (
                <>
                  <span aria-hidden="true" className="hidden sm:inline">·</span>
                  <span className="hidden sm:inline">{formatShortDate(bookmark.snapshot_created_at)}</span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {/* Full-Page Viewport Width Switcher */}
            {format === 'html' && isFullPage && (
              <div className="hidden md:flex items-center rounded-lg bg-[#F4F5F7] dark:bg-[#2A2C31] p-0.5 mr-1">
                <button
                  type="button"
                  onClick={() => setViewportMode('desktop')}
                  title={tr('Ширина ПК (100%)', 'Desktop width (100%)')}
                  aria-pressed={viewportMode === 'desktop'}
                  className={`w-7 h-7 rounded flex items-center justify-center transition-colors ${
                    viewportMode === 'desktop'
                      ? 'bg-white dark:bg-[#1E2025] text-[#0B72E7] shadow-xs ring-1 ring-[#D4DCE6] dark:ring-[#3E424C]'
                      : 'text-[#5F6672] dark:text-[#A1A7B3] hover:text-[#181A1F] dark:hover:text-white'
                  }`}
                >
                  <Monitor className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewportMode('mobile')}
                  title={tr('Мобильный вид (420px)', 'Mobile view (420px)')}
                  aria-pressed={viewportMode === 'mobile'}
                  className={`w-7 h-7 rounded flex items-center justify-center transition-colors ${
                    viewportMode === 'mobile'
                      ? 'bg-white dark:bg-[#1E2025] text-[#0B72E7] shadow-xs ring-1 ring-[#D4DCE6] dark:ring-[#3E424C]'
                      : 'text-[#5F6672] dark:text-[#A1A7B3] hover:text-[#181A1F] dark:hover:text-white'
                  }`}
                >
                  <Smartphone className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Fallback/Legacy Reader HTML Theme + Font Controls */}
            {format === 'html' && !isFullPage && (
              <div className="hidden md:flex items-center gap-1 mr-1">
                <div className="flex items-center rounded-lg bg-[#F4F5F7] dark:bg-[#2A2C31] p-0.5">
                  {(
                    [
                      { id: 'light', label: tr('Светлая', 'Light'), dot: 'bg-white border border-[#CBD5E1]' },
                      { id: 'sepia', label: tr('Сепия', 'Sepia'), dot: 'bg-[#F4EBD5] border border-[#D4C3A1]' },
                      { id: 'dark', label: tr('Тёмная', 'Dark'), dot: 'bg-[#1B1D22] border border-[#475569]' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setReaderTheme(opt.id)}
                      title={tr(`Тема чтения: ${opt.label}`, `Reader theme: ${opt.label}`)}
                      aria-pressed={readerTheme === opt.id}
                      className={`w-7 h-7 rounded flex items-center justify-center transition-colors ${
                        readerTheme === opt.id
                          ? 'bg-white dark:bg-[#1E2025] shadow-xs ring-1 ring-[#D4DCE6] dark:ring-[#3E424C]'
                          : 'opacity-70 hover:opacity-100'
                      }`}
                    >
                      <span className={`w-3.5 h-3.5 rounded-full ${opt.dot}`} />
                    </button>
                  ))}
                </div>

                <div className="flex items-center rounded-lg bg-[#F4F5F7] dark:bg-[#2A2C31] p-0.5">
                  <button
                    type="button"
                    onClick={() => setFontScale((s) => Math.max(0.85, Number((s - 0.1).toFixed(2))))}
                    aria-label={tr('Уменьшить шрифт', 'Decrease font size')}
                    title={tr('Уменьшить шрифт', 'Decrease font size')}
                    className="w-7 h-7 rounded flex items-center justify-center text-[#5F6672] dark:text-[#A1A7B3] hover:text-[#181A1F] dark:hover:text-white"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <span className="px-1 text-[11px] font-medium tabular-nums text-[#2C313A] dark:text-[#D3D7DF] w-9 text-center">
                    {Math.round(fontScale * 100)}%
                  </span>
                  <button
                    type="button"
                    onClick={() => setFontScale((s) => Math.min(1.4, Number((s + 0.1).toFixed(2))))}
                    aria-label={tr('Увеличить шрифт', 'Increase font size')}
                    title={tr('Увеличить шрифт', 'Increase font size')}
                    className="w-7 h-7 rounded flex items-center justify-center text-[#5F6672] dark:text-[#A1A7B3] hover:text-[#181A1F] dark:hover:text-white"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Legacy PDF Zoom Controls */}
            {format === 'pdf' && pdfDoc && (
              <div className="hidden sm:flex items-center rounded-lg bg-[#F4F5F7] dark:bg-[#2A2C31] p-0.5 mr-1">
                <button
                  type="button"
                  onClick={() => setScale((s) => Math.max(0.5, Number((s - 0.15).toFixed(2))))}
                  aria-label={tr('Уменьшить масштаб', 'Zoom out')}
                  className="w-7 h-7 rounded flex items-center justify-center text-[#5F6672] dark:text-[#A1A7B3] hover:text-[#181A1F] dark:hover:text-white"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <span className="px-1.5 text-[11.5px] font-medium tabular-nums text-[#2C313A] dark:text-[#D3D7DF] w-11 text-center">
                  {zoomPercent}%
                </span>
                <button
                  type="button"
                  onClick={() => setScale((s) => Math.min(2.2, Number((s + 0.15).toFixed(2))))}
                  aria-label={tr('Увеличить масштаб', 'Zoom in')}
                  className="w-7 h-7 rounded flex items-center justify-center text-[#5F6672] dark:text-[#A1A7B3] hover:text-[#181A1F] dark:hover:text-white"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={onRefreshSnapshot}
              disabled={refreshing}
              title={tr('Обновить офлайн-копию со страницы', 'Refresh offline copy from page')}
              className="h-8 px-2.5 rounded-lg border border-[#E2E5EB] dark:border-[#383B42] text-[12px] font-medium text-[#2C313A] dark:text-[#E5E7EB] hover:border-[#0B72E7] inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span className="hidden md:inline">{tr('Обновить', 'Refresh')}</span>
            </button>

            <button
              type="button"
              onClick={handleDownload}
              className="h-8 px-3 rounded-lg bg-[#0B72E7] hover:bg-[#0960C5] text-white text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">
                {format === 'pdf' ? tr('Скачать PDF', 'Download PDF') : tr('Скачать .html', 'Download .html')}
              </span>
            </button>

            {waybackHref && (
              <a
                href={waybackHref}
                target="_blank"
                rel="noopener noreferrer"
                title={tr('Открыть историю страницы в Wayback Machine', 'Open page history in Wayback Machine')}
                className="w-8 h-8 rounded-lg border border-[#E2E5EB] dark:border-[#383B42] flex items-center justify-center text-[#5F6672] dark:text-[#A1A7B3] hover:text-[#0B72E7]"
              >
                <History className="w-3.5 h-3.5" />
              </a>
            )}

            {isSafeExternalHref(bookmark.url) && (
              <a
                href={bookmark.url}
                target="_blank"
                rel="noopener noreferrer"
                title={tr('Открыть оригинал', 'Open original')}
                className="w-8 h-8 rounded-lg border border-[#E2E5EB] dark:border-[#383B42] flex items-center justify-center text-[#5F6672] dark:text-[#A1A7B3] hover:text-[#0B72E7]"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label={tr('Закрыть просмотр копии', 'Close archive viewer')}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-[#8B929E] hover:bg-[#F3F4F6] dark:hover:bg-[#30333A]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Viewer Body */}
        {loading ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-2 text-[13px] text-[#5F6672] dark:text-[#A1A7B3] bg-[#F6F7F9] dark:bg-[#141518]">
            <Loader2 className="w-5 h-5 animate-spin text-[#0B72E7]" />
            <span>{tr('Загрузка офлайн-копии...', 'Loading offline copy...')}</span>
          </div>
        ) : error ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-3 p-6 text-center bg-[#F6F7F9] dark:bg-[#141518]">
            <p className="text-[13.5px] text-red-600 dark:text-red-400">
              {error || tr('Не удалось загрузить документ', 'Failed to load document')}
            </p>
            <button
              type="button"
              onClick={handleDownload}
              className="h-9 px-4 rounded-lg bg-[#0B72E7] text-white text-[13px] font-medium"
            >
              {tr('Скачать файл', 'Download file')}
            </button>
          </div>
        ) : format === 'html' ? (
          /* Sandboxed iframe: zero scripts, zero same-origin, zero forms; external target=_blank links allowed */
          <div
            className={`flex-1 flex justify-center overflow-hidden ${
              isFullPage && viewportMode === 'mobile'
                ? 'bg-[#E9ECEF] dark:bg-[#121316] p-3'
                : 'bg-white'
            }`}
          >
            <iframe
              sandbox="allow-popups allow-popups-to-escape-sandbox"
              srcDoc={iframeHtml}
              title={bookmark.title || tr('Офлайн-копия страницы', 'Offline page copy')}
              className={`h-full border-0 bg-white ${
                isFullPage && viewportMode === 'mobile'
                  ? 'w-[420px] max-w-full rounded-lg shadow-lg border border-[#D4D8DF] dark:border-[#34373E]'
                  : 'w-full'
              }`}
            />
          </div>
        ) : !pdfDoc ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-3 p-6 text-center bg-[#F6F7F9] dark:bg-[#141518]">
            <p className="text-[13.5px] text-red-600 dark:text-red-400">
              {tr('Не удалось отобразить документ', 'Failed to display document')}
            </p>
          </div>
        ) : (
          <div className="flex-1 overflow-auto bg-[#E9ECEF] dark:bg-[#141518] p-3 sm:p-6">
            <div className="flex flex-col items-center gap-4">
              {Array.from({ length: numPages }, (_, idx) => (
                <PdfPageCanvas
                  key={`${bookmark.id}-${bookmark.snapshot_created_at || ''}-${idx + 1}`}
                  pdfDoc={pdfDoc}
                  pageNumber={idx + 1}
                  scale={scale}
                />
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
