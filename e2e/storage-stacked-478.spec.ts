import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';

// files#439 (factory #478): "On the shard" is one bar split into files, trash, and versions with uploads, against the
// usage plus what the member may still store (`home.free`); the empty track is the free space. A kind without bytes has
// no segment. A legend names each segment and the free space in words, in de-du, de-sie and en; the segment colours
// reach 3:1 on the track in both themes. `testuser` is shared by both projects, so figures that must be exact come
// from a fixed overview (page.route), and the real server's own answer is checked against the bar it drew.

const shardBar = (page: Page) => page.getByRole('meter', { name: /Belegter Speicher auf dem Shard|Storage used on the shard/ });
const segment = (page: Page, key: string) => shardBar(page).locator(`[data-segment="${key}"]`);
const legendItem = (page: Page, key: string) => page.locator(`.usage-legend [data-segment="${key}"]`);
const tag = (info: TestInfo) => `${info.project.name}-${info.repeatEachIndex}-${info.retry}`;
const GB = 1_000_000_000; const MB = 1_000_000;

async function headersOf(page: Page) {
  const me = await (await page.request.get('/api/v1/me')).json() as { csrfToken: string };
  return { 'x-csrf-token': me.csrfToken, origin: new URL(page.url()).origin };
}
async function putLocale(page: Page, locale: 'de-du' | 'de-sie' | 'en' | null) {
  const r = await page.request.put('/api/v1/settings', { data: { locale, theme: 'system' }, headers: await headersOf(page) });
  expect(r.status(), await r.text()).toBe(200);
}
type Usage = { files: number; trash: number; versions: number; uploads: number };
/** The storage page with a fixed overview: `usage` and `free`, no quota, no clouds. */
async function withOverview(page: Page, usage: Usage, free: number) {
  const total = usage.files + usage.trash + usage.versions + usage.uploads;
  await page.route('**/api/v1/storage', (route) => route.fulfill({ json: {
    home: { usage: { ...usage, total }, quota: null, free, largest: [] }, connections: [] } }));
}
/** A segment's width as a share of the bar's, in percent. */
async function widthShare(bar: Locator, seg: Locator): Promise<number> {
  const [b, s] = [(await bar.boundingBox())!, (await seg.boundingBox())!];
  return (s.width / b.width) * 100;
}

test.beforeEach(async ({ page }) => {
  await page.goto('/home');
  await expect(page.getByRole('navigation', { name: /Orte|Places/ })).toBeAttached();
});

test('#478: the bar splits files, trash and free by their shares, with a legend in words in every locale', async ({ page }) => {
  await withOverview(page, { files: 6 * GB, trash: 2 * GB, versions: 0, uploads: 0 }, 2 * GB);
  const want = {
    'de-du': { files: /^6\sGB Dateien$/, trash: /^2\sGB Papierkorb$/, free: /^2\sGB frei$/ },
    'de-sie': { files: /^6\sGB Dateien$/, trash: /^2\sGB Papierkorb$/, free: /^2\sGB frei$/ },
    en: { files: /^6\sGB files$/, trash: /^2\sGB in the trash$/, free: /^2\sGB free$/ },
  } as const;
  try {
    for (const locale of ['de-du', 'de-sie', 'en'] as const) {
      await putLocale(page, locale);
      await page.goto('/storage');
      const bar = shardBar(page);
      await expect(bar, locale).toBeVisible();
      await expect(bar).toHaveAttribute('aria-valuemax', String(10 * GB));
      await expect(bar.locator('[data-segment]')).toHaveCount(2); // no element for versions and uploads (0 bytes)
      expect(Math.abs(await widthShare(bar, segment(page, 'files')) - 60), locale).toBeLessThanOrEqual(1);
      expect(Math.abs(await widthShare(bar, segment(page, 'trash')) - 20), locale).toBeLessThanOrEqual(1);
      // The free space is the rest of the track, 20 %.
      const [b, t] = [(await bar.boundingBox())!, (await segment(page, 'trash').boundingBox())!];
      expect(Math.abs(((b.x + b.width - (t.x + t.width)) / b.width) * 100 - 20)).toBeLessThanOrEqual(1);
      await expect(page.locator('.usage-legend li')).toHaveCount(3);
      for (const key of ['files', 'trash', 'free'] as const) {
        await expect(legendItem(page, key), `${locale} ${key}`).toHaveText(want[locale][key]);
        await expect(legendItem(page, key).locator('.usage-swatch')).toBeVisible();
        expect(await legendItem(page, key).locator('.value-mono').evaluate((el) => getComputedStyle(el).fontFamily)).toContain('IBM Plex Mono');
      }
      // The meter's text says the same in words, the colours are never the only key.
      const text = await bar.getAttribute('aria-valuetext');
      for (const key of ['files', 'trash', 'free'] as const) {
        expect(text, locale).toContain((await legendItem(page, key).innerText()).trim());
      }
    }
  } finally { await putLocale(page, null); }
});

test('#478: an empty trash has no segment and no legend entry; versions and uploads share one segment', async ({ page }) => {
  await withOverview(page, { files: 5 * MB, trash: 0, versions: 2 * MB, uploads: 1 * MB }, 2 * MB);
  await page.goto('/storage');
  const bar = shardBar(page);
  await expect(bar).toBeVisible();
  await expect(segment(page, 'trash')).toHaveCount(0);
  await expect(legendItem(page, 'trash')).toHaveCount(0);
  await expect(bar.locator('[data-segment]')).toHaveCount(2);
  expect(Math.abs(await widthShare(bar, segment(page, 'files')) - 50)).toBeLessThanOrEqual(1);
  expect(Math.abs(await widthShare(bar, segment(page, 'other')) - 30)).toBeLessThanOrEqual(1);
  await expect(legendItem(page, 'other')).toHaveText(/^3\sMB (Versionen und Uploads|versions and uploads)$/);
  await expect(legendItem(page, 'free')).toHaveText(/^2\sMB (frei|free)$/);
  // The breakdown still lists every kind, the trash with 0.
  await expect(page.locator('.storage-breakdown dd')).toHaveCount(4);
});

test('#478: each segment colour has 3:1 on the track in both themes', async ({ page }) => {
  await withOverview(page, { files: 4 * MB, trash: 3 * MB, versions: 2 * MB, uploads: 0 }, 1 * MB);
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/storage');
    await expect(page.locator('html')).toHaveAttribute('data-theme', scheme);
    const bar = shardBar(page);
    await expect(bar.locator('[data-segment]')).toHaveCount(3);
    const track = await bar.evaluate((el) => getComputedStyle(el).backgroundColor);
    const colours: string[] = [];
    for (const key of ['files', 'trash', 'other'] as const) {
      const c = await segment(page, key).evaluate((el) => getComputedStyle(el).backgroundColor);
      expect(contrast(c, track), `${scheme} ${key}`).toBeGreaterThanOrEqual(3);
      // The legend's swatch is the segment's colour.
      expect(await legendItem(page, key).locator('.usage-swatch').evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(c);
      colours.push(c);
    }
    expect(new Set(colours).size, scheme).toBe(3);
  }
});

test('#478: on the real server a deleted file shows as the trash segment, drawn from the server’s own figures', async ({ page }, info) => {
  const headers = await headersOf(page);
  const path = `/stacked-478-${tag(info)}.bin`;
  const put = await page.request.put(`/api/v1/sources/home/content?path=${encodeURIComponent(path)}&onCollision=replace`,
    { data: Buffer.alloc(200_000, 1), headers: { ...headers, 'content-type': 'application/octet-stream' } });
  expect(put.status(), await put.text()).toBeLessThan(300);
  expect((await page.request.post('/api/v1/sources/home/delete', { data: { paths: [path] }, headers })).status()).toBe(204);
  try {
    const answer = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/storage');
    await page.goto('/storage');
    const home = (await (await answer).json()).home as { usage: Usage & { total: number }; free: number; quota: number | null };
    expect(home.usage.trash).toBeGreaterThanOrEqual(200_000);
    expect(typeof home.free).toBe('number');
    const bar = shardBar(page);
    await expect(bar).toHaveAttribute('aria-valuemax', String(home.usage.total + home.free));
    await expect(segment(page, 'trash')).toBeVisible();
    expect((await segment(page, 'trash').boundingBox())!.width).toBeGreaterThanOrEqual(2);
    await expect(legendItem(page, 'trash')).toContainText(/Papierkorb|in the trash/);
    await expect(legendItem(page, 'free')).toContainText(/frei|free/);
  } finally {
    const trash = await (await page.request.get('/api/v1/trash')).json() as { items: { id: string; originalPath: string }[] };
    const ids = trash.items.filter((i) => i.originalPath === path).map((i) => i.id);
    const purge = await page.request.post('/api/v1/trash/delete', { data: { ids }, headers });
    expect(purge.status(), await purge.text()).toBeLessThan(300);
  }
});

/** WCAG 2 contrast ratio of two opaque `rgb(…)` colours. */
function contrast(a: string, b: string): number {
  const lum = (css: string) => {
    const [r, g, bl] = (css.match(/[\d.]+/g) ?? []).slice(0, 3).map((v) => {
      const c = Number(v) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [x, y] = [lum(a), lum(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
