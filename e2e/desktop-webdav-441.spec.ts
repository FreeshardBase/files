import { expect, test, type Page } from '@playwright/test';

// files#441 (factory #474): Settings → "Network drive (WebDAV)" has collapsible guides for Windows, macOS and Linux
// next to the link to the iPhone/Android page. Each names the shard's own WebDAV address (https for Windows and macOS,
// davs:// for GNOME Files, webdavs:// for KDE Dolphin) and the app password, step by step with the system's menu
// names; Windows also says HTTPS only and its file size limit. In de-du, de-sie and en.
async function putLocale(page: Page, locale: 'de-du' | 'de-sie' | 'en' | null) {
  const { csrfToken } = await (await page.request.get('/api/v1/me')).json() as { csrfToken: string };
  const headers = { 'x-csrf-token': csrfToken, origin: new URL(page.url()).origin };
  const r = await page.request.put('/api/v1/settings', { data: { locale, theme: 'system' }, headers });
  expect(r.status(), await r.text()).toBe(200);
}

const WANT = {
  'de-du': { section: 'Netzlaufwerk (WebDAV)', phone: 'Auf dem iPhone und Android nutzen', password: 'App-Passwort',
    map: 'Netzlaufwerk verbinden', connect: 'Mit Server verbinden', size: /50 MB/, https: /HTTPS/, you: /\b(du|dein)\b/i },
  'de-sie': { section: 'Netzlaufwerk (WebDAV)', phone: 'Auf dem iPhone und Android nutzen', password: 'App-Passwort',
    map: 'Netzlaufwerk verbinden', connect: 'Mit Server verbinden', size: /50 MB/, https: /HTTPS/, you: /\bSie\b/ },
  en: { section: 'Network drive (WebDAV)', phone: 'Use on iPhone and Android', password: 'app password',
    map: 'Map network drive', connect: 'Connect to Server', size: /50 MB/, https: /HTTPS/, you: /\byou\b/i },
} as const;

test('#441: the network drive section has Windows, macOS and Linux guides with the shard address, in every locale', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: /Pfad|Path/ })).toBeVisible();
  try {
    for (const locale of ['de-du', 'de-sie', 'en'] as const) {
      const want = WANT[locale];
      await putLocale(page, locale);
      await page.goto('/settings');
      const section = page.getByRole('region', { name: want.section });
      await expect(section, locale).toBeVisible();
      const origin = new URL(page.url());
      const https = new URL('/dav/', origin).href;
      const host = origin.host;
      await expect(section.getByRole('link', { name: want.phone }), locale).toBeVisible();
      const guides = section.getByTestId('desktop-guide');
      await expect(guides, locale).toHaveCount(3);
      for (const [i, name] of ['Windows', 'macOS', 'Linux'].entries()) {
        const g = guides.nth(i);
        const summary = g.locator('summary');
        await expect(summary, locale).toHaveText(name);
        // Collapsed until the member opens it.
        await expect(g, locale).not.toHaveAttribute('open', /.*/);
        await expect(g.locator('ol').first(), locale).toBeHidden();
        await summary.click();
        await expect(g, locale).toHaveAttribute('open', '');
        await expect(g.locator('ol').first(), locale).toBeVisible();
        const text = await g.innerText();
        expect(text, `${locale} ${name}`).toContain(want.password);
        expect(text, `${locale} ${name}`).toMatch(want.you);
        expect(text, `${locale} ${name}: no placeholder left`).not.toMatch(/[{}]/);
        expect(await g.locator('ol > li').count(), `${locale} ${name}: steps`).toBeGreaterThanOrEqual(3);
        if (name === 'Windows') {
          expect(text).toContain(https);
          expect(text).toContain(want.map);
          expect(text).toMatch(want.https);
          expect(text).toMatch(want.size);
        }
        if (name === 'macOS') {
          expect(text).toContain(https);
          expect(text).toContain(want.connect);
          expect(text).toContain('Finder');
        }
        if (name === 'Linux') {
          expect(text).toContain(`davs://${host}/dav/`);
          expect(text).toContain(`webdavs://${host}/dav/`);
          expect(text).toContain('GNOME');
          expect(text).toContain('Dolphin');
        }
      }
    }
    // Nothing runs wider than the screen with all guides open, on the phone as on the desktop.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  } finally {
    await putLocale(page, null);
  }
});
