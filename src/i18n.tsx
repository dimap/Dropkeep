import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type Lang = 'ru' | 'en';

export const LANG_STORAGE_KEY = 'dropkeep_lang';

let cachedLang: Lang | null = null;

export function normalizeLang(raw: unknown): Lang | null {
  if (typeof raw !== 'string') return null;
  const val = raw.trim().toLowerCase();
  if (val === 'ru' || val.startsWith('ru-') || val.startsWith('ru_')) return 'ru';
  if (val === 'en' || val.startsWith('en-') || val.startsWith('en_')) return 'en';
  return null;
}

function detectLangFromBrowserTag(raw: unknown): Lang | null {
  if (typeof raw !== 'string') return null;
  const val = raw.trim().toLowerCase();
  if (!val) return null;
  if (
    val === 'ru' ||
    val.startsWith('ru-') ||
    val.startsWith('ru_') ||
    val === 'uk' ||
    val.startsWith('uk-') ||
    val.startsWith('uk_') ||
    val === 'be' ||
    val.startsWith('be-') ||
    val.startsWith('be_') ||
    val === 'kk' ||
    val.startsWith('kk-') ||
    val.startsWith('kk_')
  ) {
    return 'ru';
  }
  if (val === 'en' || val.startsWith('en-') || val.startsWith('en_')) {
    return 'en';
  }
  return null;
}

export function detectInitialLang(): Lang {
  if (typeof window !== 'undefined') {
    try {
      const stored = normalizeLang(window.localStorage.getItem(LANG_STORAGE_KEY));
      if (stored) return stored;
    } catch {
      // ignore storage access issues
    }
    try {
      if (typeof navigator !== 'undefined') {
        const navList = Array.isArray(navigator.languages) && navigator.languages.length > 0
          ? navigator.languages
          : [navigator.language];
        for (const candidate of navList) {
          const parsed = detectLangFromBrowserTag(candidate);
          if (parsed) return parsed;
        }
      }
    } catch {
      // ignore
    }
  }
  return 'en';
}

export function getCurrentLang(): Lang {
  if (cachedLang) return cachedLang;
  cachedLang = detectInitialLang();
  return cachedLang;
}

export function setCurrentLang(lang: Lang): void {
  cachedLang = lang;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(LANG_STORAGE_KEY, lang);
    } catch {
      // ignore
    }
    try {
      document.documentElement.lang = lang;
    } catch {
      // ignore
    }
  }
}

export function trStatic(ru: string, en: string, langOverride?: Lang): string {
  const lang = langOverride ?? getCurrentLang();
  return lang === 'en' ? en : ru;
}

export function pluralRu(n: number, one: string, few: string, many: string): string {
  const abs = Math.abs(n) % 100;
  const mod10 = abs % 10;
  if (abs >= 11 && abs <= 19) return many;
  if (mod10 === 1) return one;
  if (mod10 >= 2 && mod10 <= 4) return few;
  return many;
}

export function pluralRuEn(
  n: number,
  oneRu: string,
  fewRu: string,
  manyRu: string,
  oneEn: string,
  otherEn: string,
  langOverride?: Lang
): string {
  const lang = langOverride ?? getCurrentLang();
  if (lang === 'en') {
    return Math.abs(n) === 1 ? oneEn : otherEn;
  }
  return pluralRu(n, oneRu, fewRu, manyRu);
}

export interface I18nContextValue {
  lang: Lang;
  isEn: boolean;
  setLang: (lang: Lang) => void;
  tr: (ru: string, en: string) => string;
  plural: (
    n: number,
    oneRu: string,
    fewRu: string,
    manyRu: string,
    oneEn: string,
    otherEn: string
  ) => string;
}

const defaultContext: I18nContextValue = {
  lang: 'en',
  isEn: true,
  setLang: (lang) => setCurrentLang(lang),
  tr: (ru, en) => trStatic(ru, en),
  plural: (n, oneRu, fewRu, manyRu, oneEn, otherEn) =>
    pluralRuEn(n, oneRu, fewRu, manyRu, oneEn, otherEn),
};

const I18nContext = createContext<I18nContextValue>(defaultContext);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => getCurrentLang());

  useEffect(() => {
    setCurrentLang(lang);
  }, [lang]);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === LANG_STORAGE_KEY && e.newValue) {
        const next = normalizeLang(e.newValue);
        if (next && next !== lang) {
          cachedLang = next;
          setLangState(next);
        }
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [lang]);

  const setLang = useCallback((next: Lang) => {
    setCurrentLang(next);
    setLangState(next);
  }, []);

  const tr = useCallback(
    (ru: string, en: string) => (lang === 'en' ? en : ru),
    [lang]
  );

  const plural = useCallback(
    (
      n: number,
      oneRu: string,
      fewRu: string,
      manyRu: string,
      oneEn: string,
      otherEn: string
    ) => pluralRuEn(n, oneRu, fewRu, manyRu, oneEn, otherEn, lang),
    [lang]
  );

  const value = useMemo<I18nContextValue>(
    () => ({
      lang,
      isEn: lang === 'en',
      setLang,
      tr,
      plural,
    }),
    [lang, setLang, tr, plural]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
