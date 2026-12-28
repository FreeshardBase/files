import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { openPlaces } from './places.ts';

// files#432, #434, #439 (factory #469): Files 1.0 ships without cloud providers, so the shell shows nothing of the
// cloud accounts: no "Cloud accounts" and no "Move to the shard" in the sidebar, no cloud section on the storage page,
// and their addresses land on the file view. The switch is the provider list of GET /api/v1/connections: the main
// e2e server has none, the cloud server (e2e/cloudServer.ts) has the fake one and keeps the cloud UI. The header has no
// "Sign out" (the shard's single sign-on signs the member in again at once); Settings still signs out. An empty folder
// has no upload button of its own; its sentence points to "Upload" in the toolbar and to dragging files in.

const cloudLinks = /^(Cloud-Konten|Cloud accounts|Auf den Shard umziehen|Move to the shard)$/;
const tag = (info: TestInfo) => `${info.project.name}-${info.repeatEachIndex}-${info.retry}`;

async function apiHeaders(page: Page) {
  const me = await (await page.request.get('/api/v1/me')).json() as { csrfToken: string };
  return { 'x-csrf-token': me.csrfToken, origin: new URL(page.url()).origin };
}
async function signedIn(page: Page) {
  await page.goto('/home');
  await expect(page.getByRole('navigation', { name: /Pfad|Path/ })).toBeVisible();
}

test('#432: the header has no "Sign out", Settings still has it', async ({ page }, info) => {
  await signedIn(page);
  const banner = page.getByRole('banner');
  // The header is complete before the absence counts: its user sits at its end on every screen. The shortcuts
  // button only exists for a keyboard, so it marks the complete header on the desktop alone.
  await expect(banner.locator('.app-user')).toBeVisible();
  if (info.project.name !== 'mobile-chrome') {
    await expect(banner.getByRole('button', { name: /^(Tastenkürzel|Keyboard shortcuts)$/ })).toBeVisible();
  }
  await expect(banner.getByRole('button', { name: /^(Abmelden|Sign out)$/ })).toHaveCount(0);
  await page.goto('/settings');
  await expect(page.getByRole('main').getByRole('button', { name: /^(Abmelden|Sign out)$/ })).toBeVisible();
});

test('#434: without a cloud provider the sidebar has neither "Cloud accounts" nor "Move to the shard"', async ({ page }) => {
  await signedIn(page);
  const nav = await openPlaces(page);
  // The sidebar is complete (Settings is in its last group) before the absence counts.
  await expect(nav.getByRole('link', { name: /^(Einstellungen|Settings)$/ })).toBeVisible();
  const providers = await (await page.request.get('/api/v1/connections')).json() as { providers: unknown[]; items: unknown[] };
  expect(providers).toMatchObject({ providers: [], items: [] });
  await expect(nav.getByRole('link', { name: cloudLinks })).toHaveCount(0);
  await expect(nav.getByText(/Cloud/)).toHaveCount(0);
  // The archive import needs no cloud and keeps its way in from the sidebar.
  await nav.getByRole('link', { name: /^(Archiv importieren|Import archive)$/ }).click();
  await expect(page).toHaveURL(/\/import$/);
  await expect(page.getByRole('heading', { level: 1, name: /Export-Archiv importieren|Import an export archive/ })).toBeVisible();
});

test('#434: the addresses of the hidden pages land on the file view', async ({ page }) => {
  await signedIn(page);
  for (const path of ['/connections', '/migrate', `/migrate/${'0'.repeat(32)}`, '/conn:abc/', '/conn:abc/some/folder']) {
    await page.goto(path);
    await expect(page, path).toHaveURL(/\/home$/);
    await expect(page.getByRole('navigation', { name: /Pfad|Path/ }), path).toBeVisible();
    await expect(page.getByRole('heading', { name: /Cloud-Konten|Cloud accounts|Auf den Shard umziehen|Move to the shard/ }), path).toHaveCount(0);
  }
  // In-app navigation takes the same way, not only a fresh load.
  await page.evaluate(() => { history.pushState({}, '', '/migrate'); dispatchEvent(new PopStateEvent('popstate')); });
  await expect(page).toHaveURL(/\/home$/);
});

test('#434: an empty folder has no upload button of its own and points to the toolbar and to dragging, in every locale', async ({ page }, info) => {
  await signedIn(page);
  const headers = await apiHeaders(page);
  const dir = `/zz-empty-434-${tag(info)}`;
  expect((await page.request.post('/api/v1/sources/home/mkdir', { headers, data: { path: dir } })).status()).toBe(201);
  const putLocale = async (locale: 'de-du' | 'de-sie' | 'en' | null) => {
    const r = await page.request.put('/api/v1/settings', { data: { locale, theme: 'system' }, headers });
    expect(r.status(), await r.text()).toBe(200);
  };
  const want = {
    'de-du': 'Dieser Ordner ist leer. Lade Dateien über „Hochladen“ in der Werkzeugleiste hoch oder zieh sie hierher.',
    'de-sie': 'Dieser Ordner ist leer. Laden Sie Dateien über „Hochladen“ in der Werkzeugleiste hoch oder ziehen Sie sie hierher.',
    en: 'This folder is empty. Upload files with “Upload” in the toolbar or drag them here.',
  } as const;
  try {
    for (const locale of ['de-du', 'de-sie', 'en'] as const) {
      await putLocale(locale);
      await page.goto(`/home${dir}`);
      const empty = page.locator('.empty-state');
      await expect(empty, locale).toHaveText(want[locale]);
      await expect(empty.getByRole('button'), locale).toHaveCount(0);
    }
  } finally {
    await putLocale(null);
    const del = await page.request.post('/api/v1/sources/home/delete', { data: { paths: [dir] }, headers });
    expect(del.status(), await del.text()).toBeLessThan(300);
    const trash = await (await page.request.get('/api/v1/trash')).json() as { items: { id: string; originalPath: string }[] };
    const ids = trash.items.filter((i) => i.originalPath === dir).map((i) => i.id);
    const purge = await page.request.post('/api/v1/trash/delete', { data: { ids }, headers });
    expect(purge.status(), await purge.text()).toBeLessThan(300);
  }
});

test.describe('with a cloud provider', () => {
  test.use({ baseURL: `http://127.0.0.1:${process.env.E2E_CLOUD_PORT}` });
  // Counter-check, deliberately without the #<n> tag: it stays green without the fix, so the no-fix-434 mutation
  // (GREP '#434') must not pick it up.
  test('counter-check for files 434: the cloud server offers its provider, so "Cloud accounts" and "Move to the shard" are there', async ({ page }) => {
    await page.goto('/auth/login?returnTo=%2Fhome');
    await expect(page.getByRole('navigation', { name: /Pfad|Path/ })).toBeVisible();
    const nav = await openPlaces(page);
    await expect(nav.getByRole('link', { name: /^(Cloud-Konten|Cloud accounts)$/ })).toBeVisible();
    await expect(nav.getByRole('link', { name: /^(Auf den Shard umziehen|Move to the shard)$/ })).toBeVisible();
    await page.goto('/connections');
    await expect(page).toHaveURL(/\/connections$/);
    await expect(page.getByRole('heading', { name: /Cloud-Konten|Cloud accounts/ })).toBeVisible();
  });
});

test('#439: the storage page says nothing about cloud accounts', async ({ page }) => {
  await signedIn(page);
  await page.goto('/storage');
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(main.locator('.storage-source').first()).toBeVisible();
  await expect(main.getByText(/Cloud/i)).toHaveCount(0);
});
