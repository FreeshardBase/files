import { describe, expect, it } from 'vitest';
import { i18n } from '../src/i18n/index.ts';

// factory #467 (files#437): the file request dialog warns that anyone with the link can upload any files to the
// shard without signing in (decision 2026-12-17), in both German address forms and in English.
describe('file request upload warning', () => {
  const want = {
    'de-du': 'Achtung: Jede Person, die den Link hat, kann ohne Anmeldung beliebige Dateien auf deinen Shard hochladen. Gib ihn nur an Personen weiter, denen du vertraust.',
    'de-sie': 'Achtung: Jede Person, die den Link hat, kann ohne Anmeldung beliebige Dateien auf Ihren Shard hochladen. Geben Sie ihn nur an Personen weiter, denen Sie vertrauen.',
    en: 'Warning: anyone with the link can upload any files to your shard without signing in. Only give it to people you trust.',
  } as const;
  it('says who can upload, what and where, in every locale', () => {
    for (const [name, text] of Object.entries(want)) {
      i18n.global.locale.value = name as keyof typeof want;
      expect(i18n.global.t('requests.uploadWarning'), name).toBe(text);
    }
  });
});
