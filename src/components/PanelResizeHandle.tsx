import { useCallback, useEffect, useState, type RefObject } from 'react';
import { trStatic } from '../i18n';

export function useIsDesktopViewport(minWidth = 1024): boolean {
  const [isDesktop, setIsDesktop] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    return window.innerWidth >= minWidth;
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia(`(min-width: ${minWidth}px)`);
    const update = () => setIsDesktop(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, [minWidth]);

  return isDesktop;
}

export function clampPanelWidth(width: number, minWidth: number, maxWidth: number): number {
  const viewportCap =
    typeof window !== 'undefined' ? Math.max(minWidth, window.innerWidth - 340) : maxWidth;
  return Math.round(Math.max(minWidth, Math.min(maxWidth, viewportCap, width)));
}

export function usePersistedPanelWidth(
  storageKey: string,
  defaultWidth: number,
  minWidth: number,
  maxWidth: number
): [number, (next: number) => void, () => void] {
  const [width, setWidthState] = useState<number>(() => {
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) {
        const parsed = Number.parseInt(raw, 10);
        if (Number.isFinite(parsed) && parsed >= minWidth) {
          return Math.min(maxWidth, parsed);
        }
      }
    } catch {
      // ignore storage errors
    }
    return defaultWidth;
  });

  const setWidth = useCallback(
    (next: number) => {
      const clamped = clampPanelWidth(next, minWidth, maxWidth);
      setWidthState(clamped);
      try {
        window.localStorage.setItem(storageKey, String(clamped));
      } catch {
        // ignore storage errors
      }
    },
    [storageKey, minWidth, maxWidth]
  );

  const resetWidth = useCallback(() => {
    setWidth(defaultWidth);
  }, [defaultWidth, setWidth]);

  return [width, setWidth, resetWidth];
}

interface PanelResizeHandleProps {
  side: 'left' | 'right';
  width: number;
  minWidth: number;
  maxWidth: number;
  targetRef?: RefObject<HTMLElement | null>;
  onResize: (nextWidth: number) => void;
  onReset: () => void;
  label?: string;
}

export function PanelResizeHandle({
  side,
  width,
  minWidth,
  maxWidth,
  targetRef,
  onResize,
  onReset,
  label,
}: PanelResizeHandleProps) {
  const effectiveLabel =
    label ??
    trStatic(
      'Изменить ширину панели (двойной клик — сброс)',
      'Resize panel (double-click to reset)'
    );
  const [dragging, setDragging] = useState(false);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const panelEl = targetRef?.current || null;
    const startWidth = panelEl ? Math.round(panelEl.getBoundingClientRect().width) || width : width;
    let latestWidth = startWidth;
    let hasDragged = false;
    let rafId = 0;

    const root = document.documentElement;
    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;

    const flushWidth = () => {
      rafId = 0;
      if (panelEl) {
        panelEl.style.width = `${latestWidth}px`;
      } else {
        onResize(latestWidth);
      }
    };

    const onMove = (ev: PointerEvent) => {
      const delta = ev.clientX - startX;
      if (!hasDragged) {
        if (Math.abs(delta) < 3) return;
        hasDragged = true;
        setDragging(true);
        root.setAttribute('data-panel-resizing', 'true');
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';
        window.dispatchEvent(new CustomEvent('dk:panel-resize-start'));
      }
      const rawNext = side === 'left' ? startWidth - delta : startWidth + delta;
      const clamped = clampPanelWidth(rawNext, minWidth, maxWidth);
      if (clamped === latestWidth) return;
      latestWidth = clamped;
      if (!rafId) {
        rafId = window.requestAnimationFrame(flushWidth);
      }
    };

    const onUp = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('blur', onUp);

      if (!hasDragged) return;

      if (panelEl) {
        panelEl.style.width = `${latestWidth}px`;
      }
      root.removeAttribute('data-panel-resizing');
      setDragging(false);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      onResize(latestWidth);
      window.dispatchEvent(new CustomEvent('dk:panel-resize-end'));
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    window.addEventListener('blur', onUp);
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={effectiveLabel}
      title={effectiveLabel}
      onPointerDown={handlePointerDown}
      onDoubleClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onReset();
      }}
      className={`dk-resize-handle hidden lg:flex items-center justify-center absolute inset-y-0 w-2.5 z-20 cursor-col-resize group touch-none ${
        side === 'left' ? '-left-1' : '-right-1'
      }`}
    >
      <div
        className={`w-[2px] h-full transition-colors ${
          dragging
            ? 'bg-[#0B72E7] dark:bg-[#58A6FF]'
            : 'bg-transparent group-hover:bg-[#0B72E7]/65 dark:group-hover:bg-[#58A6FF]/65'
        }`}
      />
    </div>
  );
}
