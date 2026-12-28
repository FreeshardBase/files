import { describe, expect, it } from 'vitest';
import en from '../src/i18n/en.json';
import deDu from '../src/i18n/de-du.json';
import deSie from '../src/i18n/de-sie.json';

// files#441 (factory #474): every step of the computer guides carries the same address placeholders in every
// language, and each system gets the address form its file manager takes (https for Windows/macOS, davs:// for GNOME
// Files, webdavs:// for KDE Dolphin). A language that loses `{address}` would show a step without the address.
type Guides = Record<string, { steps?: Record<string, string> }>;
type Locale = { settings: { webdav: { guides: Guides } } };
const LOCALES: { en: Locale; 'de-du': Locale; 'de-sie': Locale } = { en, 'de-du': deDu, 'de-sie': deSie } as unknown as {
  en: Locale;
  'de-du': Locale;
  'de-sie': Locale;
};
const holders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('#441 computer guides', () => {
  const ref = LOCALES.en.settings.webdav.guides;
  it('#441: each system names the address form its file manager takes', () => {
    for (const [locale, l] of Object.entries(LOCALES)) {
      const g = l.settings.webdav.guides;
      const all = (key: string) => Object.values(g[key]?.steps ?? {}).flatMap(holders);
      expect(all('windows'), locale).toContain('address');
      expect(all('macos'), locale).toContain('address');
      expect(all('gnome'), locale).toEqual(['davs']);
      expect(all('kde'), locale).toEqual(['webdavs']);
    }
  });
  it('#441: every step has the same placeholders in every language', () => {
    for (const [key, list] of Object.entries(ref)) {
      for (const [i, text] of Object.entries(list.steps ?? {})) {
        for (const [locale, l] of Object.entries(LOCALES)) {
          const other = (l as Locale).settings.webdav.guides[key]?.steps?.[i];
          expect(other, `${locale} ${key}.${i}`).toBeTypeOf('string');
          expect(holders(other!), `${locale} ${key}.${i}`).toEqual(holders(text));
        }
      }
    }
  });
});
