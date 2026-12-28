import { describe, expect, it } from 'vitest';
import { i18n } from '../src/i18n/index.ts';

// files#427: the request badge is a figure for one new file as for two, the same in de-du and de-sie.
describe('requests.newFiles', () => {
  const say = (locale: 'de-du' | 'de-sie' | 'en', n: number) => {
    i18n.global.locale.value = locale;
    return i18n.global.t('requests.newFiles', { count: n }, n);
  };
  it('counts one new file as "1 neu" / "1 new"', () => {
    expect(say('de-du', 1)).toBe('1 neu');
    expect(say('de-sie', 1)).toBe('1 neu');
    expect(say('en', 1)).toBe('1 new');
  });
  it('counts more new files the same way', () => {
    expect(say('de-du', 2)).toBe('2 neu');
    expect(say('de-sie', 12)).toBe('12 neu');
    expect(say('en', 3)).toBe('3 new');
  });
});
