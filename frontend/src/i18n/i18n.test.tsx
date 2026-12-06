import { describe, expect, it } from 'vitest';
import { EN_MESSAGES, MESSAGES, UI_LANGUAGES } from './messages';
import { translate } from './index';

describe('interface translations', () => {
  it('every language only uses keys that exist in English', () => {
    for (const l of UI_LANGUAGES) for (const k of Object.keys(MESSAGES[l.value])) expect(k in EN_MESSAGES, `${l.value}:${k}`).toBe(true);
  });
  it('non-English languages translate the whole shell (no missing key)', () => {
    for (const l of UI_LANGUAGES.filter((x) => x.value !== 'en')) {
      const missing = Object.keys(EN_MESSAGES).filter((k) => !(k in MESSAGES[l.value]));
      expect(missing, l.value).toEqual([]);
    }
  });
  it('keeps placeholders and product names intact and falls back to English', () => {
    expect(translate('hi', 'nav.world')).not.toBe(EN_MESSAGES['nav.world']);
    expect(translate('kn', 'signin.builtBy')).toContain('VOXELNEX');
    expect(translate('ta', 'search.assets')).toContain('Ctrl+K');
    expect(translate('en', 'nav.world')).toBe('Factory World');
  });
});
