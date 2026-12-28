import { describe, expect, it } from 'vitest';
import deDu from '../src/i18n/de-du.json';
import deSie from '../src/i18n/de-sie.json';
import en from '../src/i18n/en.json';
import { i18n } from '../src/i18n/index.ts';

// files#425: the file limit is a hint of its own (DESIGN.md "Fields": never a placeholder), the size hint only speaks
// about the size.
describe('file request limit hints', () => {
  const all = [['de-du', deDu], ['de-sie', deSie], ['en', en]] as const;
  it('has no placeholder text for the file limit in any locale', () => {
    for (const [name, t] of all) expect(Object.keys(t.requests), name).not.toContain('maxFilesPlaceholder');
  });
  it('names the ceiling and the per-sender limit in the files hint, and nothing about files in the size hint', () => {
    const want = { 'de-du': /^Leer lassen: bis zu 1\.000 Dateien, höchstens 100 von jeder Person\.$/,
      'de-sie': /^Leer lassen: bis zu 1\.000 Dateien, höchstens 100 von jeder Person\.$/,
      en: /^Leave empty for up to 1,000 files, at most 100 from each sender\.$/ } as const;
    for (const [name] of all) {
      i18n.global.locale.value = name;
      expect(i18n.global.t('requests.maxFilesHint', { max: name === 'en' ? '1,000' : '1.000', perSender: '100' })).toMatch(want[name]);
      expect(i18n.global.t('requests.maxSizeHint')).not.toMatch(/1[.,]000|Datei|file/i);
    }
  });
});
