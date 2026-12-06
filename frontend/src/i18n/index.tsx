import { useEffect } from 'react';
import { clsx } from 'clsx';
import { useUiStore } from '@/store/uiStore';
import { EN_MESSAGES, MESSAGES, UI_LANGUAGES, type MessageKey, type UiLang } from './messages';

export type { MessageKey, UiLang };

/** Translate one key; missing keys fall back to English. Usable outside React (reads the store). */
export function translate(lang: UiLang, key: MessageKey): string {
  return MESSAGES[lang]?.[key] ?? EN_MESSAGES[key];
}

export function useT(): (key: MessageKey) => string {
  const lang = useUiStore((s) => s.uiLang);
  return (key) => translate(lang, key);
}

/** Keeps <html lang> in step with the chosen interface language (screen readers pick the right voice). */
export function useHtmlLang(): void {
  const lang = useUiStore((s) => s.uiLang);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
}

/** Compact interface-language picker (top bar and sign-in page). */
export function LanguageSwitcher({ className }: { className?: string }) {
  const lang = useUiStore((s) => s.uiLang);
  const setLang = useUiStore((s) => s.setUiLang);
  const t = useT();
  return (
    <select
      aria-label={t('lang.interface')}
      title={t('lang.interface')}
      value={lang}
      onChange={(e) => setLang(e.target.value as UiLang)}
      className={clsx('h-9 rounded-lg border border-graphite-600 bg-graphite-850 px-1.5 text-[13px] text-graphite-100 hover:border-accent-500 focus:border-accent-500 focus:outline-none', className)}
    >
      {UI_LANGUAGES.map((l) => (
        <option key={l.value} value={l.value}>
          {l.label}
        </option>
      ))}
    </select>
  );
}
