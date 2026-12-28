import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { openPlaces } from './places.ts';

// #155: favourites across sources. A folder of the home is starred from its row, a file of the generic fake cloud
// (e2e/cloudServer.ts, /report.txt) from its action menu; the details drawer shows the state; both open from the
// Favourites view. Unlinking the connection leaves its favourite in the list as unavailable. Both projects share one
// server and one `testuser`, so each test first clears what an earlier one left.
const tag = (info: TestInfo) => `${info.project.name}-${info.repeatEachIndex}-${info.retry}`;
const nav = (page: Page) => page.getByRole('navigation', { name: /Orte|Places/ });
const crumbs = (page: Page) => page.getByRole('navigation', { name: /Pfad|Path/ });
const row = (page: Page, name: string) => page.locator('tbody tr', { has: page.locator('.name').getByText(name, { exact: true }) });
const favLink = (page: Page) => nav(page).getByRole('link', { name: /^(Favoriten|Favourites)$/ });

test.describe('with a cloud connection', () => {
  test.use({ baseURL: `http://127.0.0.1:${process.env.E2E_CLOUD_PORT}` });

  test('star a home folder and a cloud file, open both from Favourites, unlink the cloud', async ({ page }, info) => {
    const dialogs: string[] = [];
    page.on('dialog', (d) => { dialogs.push(d.message()); void d.dismiss(); });
    await page.goto('/auth/login?returnTo=%2Fconnections');
    await expect(page.getByRole('heading', { name: /Cloud-Konten|Cloud accounts/ })).toBeVisible();
    const { csrfToken } = await (await page.request.get('/api/v1/me')).json();
    const headers = { 'x-csrf-token': csrfToken, origin: new URL(page.url()).origin };
    for (const c of (await (await page.request.get('/api/v1/connections')).json()).items as { id: string }[]) {
      expect((await page.request.delete(`/api/v1/connections/${c.id}`, { headers })).status()).toBe(204);
    }
    for (const f of (await (await page.request.get('/api/v1/favourites')).json()).items as { id: number }[]) {
      expect((await page.request.delete(`/api/v1/favourites/${f.id}`, { headers })).status()).toBe(204);
    }
    const dir = `fav-${tag(info)}`;
    expect((await page.request.post('/api/v1/sources/home/mkdir', { headers, data: { path: `/${dir}` } })).status()).toBe(201);

    // The home folder, from the star in its row.
    await openPlaces(page);
    await nav(page).getByRole('link', { name: /Mein Speicher|My storage/ }).click();
    const star = row(page, dir).getByRole('button', { name: new RegExp(`(Favorit|Favourite): ${dir}`) });
    await expect(star).toHaveAttribute('aria-pressed', 'false');
    await star.click();
    await expect(star).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('status')).toContainText(/zu den Favoriten hinzugefügt|added to favourites/);

    // The cloud file, from its action menu; the details drawer shows it is a favourite now.
    await openPlaces(page);
    await page.getByRole('link', { name: /Cloud-Konten|Cloud accounts/ }).first().click();
    await page.getByRole('button', { name: /Fake Cloud verbinden|Connect Fake Cloud/ }).click();
    await page.getByRole('button', { name: 'Allow' }).click();
    await expect(page).toHaveURL(/\/conn:[0-9a-f]{32}$/);
    const conn = new URL(page.url()).pathname.slice(1);
    await row(page, 'report.txt').getByRole('button', { name: /(Aktionen für|Actions for) report\.txt/ }).click();
    await page.getByRole('menu').getByRole('menuitem', { name: /Zu Favoriten hinzufügen|Add to favourites/ }).click();
    await expect(row(page, 'report.txt').getByRole('button', { name: /(Favorit|Favourite): report\.txt/ }))
      .toHaveAttribute('aria-pressed', 'true');
    await row(page, 'report.txt').getByRole('button', { name: /(Aktionen für|Actions for) report\.txt/ }).click();
    await page.getByRole('menu').getByRole('menuitem', { name: /^(Details)$/ }).click();
    const drawer = page.getByRole('dialog', { name: /report\.txt/ });
    const drawerStar = drawer.getByRole('button', { name: /^(Favorit|Favourite)$/ });
    await expect(drawerStar).toHaveAttribute('aria-pressed', 'true');
    // The drawer's star is the same toggle: off and on again, and the row follows.
    await drawerStar.click();
    await expect(drawerStar).toHaveAttribute('aria-pressed', 'false');
    await expect(row(page, 'report.txt').getByRole('button', { name: /(Favorit|Favourite): report\.txt/, includeHidden: true }))
      .toHaveAttribute('aria-pressed', 'false');
    await drawerStar.click();
    await expect(drawerStar).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    await expect(drawer).toHaveCount(0);

    // Favourites lists both, in the order they were starred; each opens.
    await openPlaces(page);
    await favLink(page).click();
    await expect(page).toHaveURL(/\/favourites$/);
    await expect(page.getByRole('heading', { name: /^(Favoriten|Favourites)$/ })).toBeVisible();
    await expect(page.locator('tbody tr')).toHaveCount(2);
    await expect(page.locator('tbody tr').nth(0)).toContainText(dir);
    await expect(page.locator('tbody tr').nth(1)).toContainText('report.txt');
    await expect(row(page, 'report.txt').locator('.origin')).toContainText(/Fake Cloud/);

    // The name opens the favourite (a folder itself, a file its folder with the file selected); files#447 dropped the
    // separate "Open" button.
    await row(page, dir).getByRole('link', { name: dir, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/home/${dir}$`));
    await expect(crumbs(page)).toContainText(dir);

    await openPlaces(page);
    await favLink(page).click();
    await row(page, 'report.txt').getByRole('link', { name: 'report.txt', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/${conn}\\?select=`));
    await expect(row(page, 'report.txt')).toHaveAttribute('aria-selected', 'true');
    await expect(row(page, 'report.txt')).toBeFocused();

    // Unlinked: the cloud favourite stays, marked unavailable, with no way to open it; it can be removed.
    expect((await page.request.delete(`/api/v1/connections/${conn.slice('conn:'.length)}`, { headers })).status()).toBe(204);
    await page.goto('/favourites');
    await expect(row(page, 'report.txt')).toContainText(/Nicht verfügbar|Unavailable/);
    await expect(row(page, 'report.txt').getByRole('link')).toHaveCount(0);
    await row(page, 'report.txt').getByRole('button', { name: /^(Aus Favoriten entfernen|Remove from favourites)$/ }).click();
    await expect(row(page, 'report.txt')).toHaveCount(0);
    await expect(page.locator('tbody tr')).toHaveCount(1);
    await openPlaces(page);
    await expect(favLink(page)).toHaveClass(/active/);
    expect(dialogs).toEqual([]);
  });
});

test('an empty Favourites view shows its own empty-state text, not the folder one (#127)', async ({ page }) => {
  await page.goto('/auth/login?login_hint=member&returnTo=%2Ffavourites');
  await expect(page).toHaveURL(/\/favourites$/);
  await expect(page.getByRole('heading', { name: /^(Favoriten|Favourites)$/ })).toBeVisible();
  await expect(page.getByText(/Noch keine Favoriten\.|No favourites yet\./)).toBeVisible();
  await expect(page.getByText(/Dieser Ordner ist leer\.|This folder is empty\./)).toHaveCount(0);
  await expect(page.locator('table')).toHaveCount(0);
  await openPlaces(page);
  await expect(favLink(page)).toHaveClass(/active/);
});

// files#447 (factory #514): "Open folder" beside the location opens the folder a favourite is in, for a file and for a
// folder, with the favourite selected and focused (`?select=`, as from Recent). The filled star replaces "Remove": it
// removes the favourite only, the item stays where it is and is not moved to the trash. Both are in the tab order and
// work with Enter. Each test has its own folder under one parent with names of its own, so the two projects (one server,
// one testuser) and the favourites of other specs never meet.
const PARENT_447 = 'fav-447';
const STAR_447 = { 'de-du': 'Aus Favoriten entfernen', en: 'Remove from favourites' } as const;
const openFolder447 = (page: Page, name: string) => row(page, name).getByRole('link', { name: /^(Ordner öffnen|Open folder)$/ });
const star447 = (page: Page, name: string) => row(page, name).getByRole('button', { name: /^(Aus Favoriten entfernen|Remove from favourites)$/ });
type Setup447 = { sub: string; file: string; folder: string; body: string; headers: Record<string, string> };

async function setup447(page: Page, info: TestInfo, what: string): Promise<Setup447> {
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: /Pfad|Path/ })).toBeVisible();
  const { csrfToken } = await (await page.request.get('/api/v1/me')).json() as { csrfToken: string };
  const headers = { 'x-csrf-token': csrfToken, origin: new URL(page.url()).origin };
  expect([201, 409]).toContain((await page.request.post('/api/v1/sources/home/mkdir', { headers, data: { path: `/${PARENT_447}` } })).status());
  const s = { sub: `/${PARENT_447}/${what}-${tag(info)}`, file: `a-${what}-${tag(info)}.txt`, folder: `inner-${what}-${tag(info)}`,
    body: `Inhalt ${tag(info)}\n`, headers };
  expect((await page.request.post('/api/v1/sources/home/mkdir', { headers, data: { path: s.sub } })).status()).toBe(201);
  expect((await page.request.post('/api/v1/sources/home/mkdir', { headers, data: { path: `${s.sub}/${s.folder}` } })).status()).toBe(201);
  const put = await page.request.put(`/api/v1/sources/home/content?path=${encodeURIComponent(`${s.sub}/${s.file}`)}&onCollision=fail`,
    { headers: { ...headers, 'content-type': 'application/octet-stream' }, data: Buffer.from(s.body) });
  expect(put.status(), await put.text()).toBe(201);
  for (const name of [s.file, s.folder]) {
    const r = await page.request.post('/api/v1/favourites', { headers, data: { source: 'home', path: `${s.sub}/${name}` } });
    expect(r.status(), await r.text()).toBeLessThan(300);
  }
  return s;
}
/** The folder of the favourites with the item selected, in any encoding of the slash. */
const inSub447 = (s: Setup447) => new RegExp(`/home/${s.sub.slice(1).split('/').join('(/|%2F)')}\\?select=`);
async function favouritePaths(page: Page): Promise<string[]> {
  return ((await (await page.request.get('/api/v1/favourites')).json()).items as { path: string }[]).map((f) => f.path);
}
async function stillThere447(page: Page, s: Setup447, name: string) {
  const list = await (await page.request.get(`/api/v1/sources/home/list?path=${encodeURIComponent(s.sub)}`)).json() as { entries: { name: string }[] };
  expect(list.entries.map((e) => e.name), 'the item is still in its folder').toContain(name);
  const trash = await (await page.request.get('/api/v1/trash')).json() as { items: { originalPath: string }[] };
  expect(trash.items.map((t) => t.originalPath), 'the item is not in the trash').not.toContain(`${s.sub}/${name}`);
}
async function putLocale447(page: Page, locale: 'de-du' | 'en' | null, headers: Record<string, string>) {
  const r = await page.request.put('/api/v1/settings', { data: { locale, theme: 'system' }, headers });
  expect(r.status(), await r.text()).toBe(200);
}

test('#447: "Open folder" opens the folder a favourite file or folder is in, with it selected and focused', async ({ page }, info) => {
  const s = await setup447(page, info, 'open');
  for (const name of [s.file, s.folder]) {
    await page.goto('/favourites');
    await expect(openFolder447(page, name)).toHaveAttribute('title', /^(Ordner öffnen|Open folder)$/);
    await openFolder447(page, name).click();
    // The parent folder, not the folder itself.
    await expect(page, name).toHaveURL(inSub447(s));
    await expect(crumbs(page)).toContainText(s.sub.split('/').pop()!);
    await expect(row(page, name)).toHaveAttribute('aria-selected', 'true');
    await expect(row(page, name)).toBeFocused();
  }
});

test('#447: the star removes only the favourite; the file stays unchanged in its folder, not in the trash', async ({ page }, info) => {
  const s = await setup447(page, info, 'star');
  try {
    for (const locale of ['de-du', 'en'] as const) {
      await putLocale447(page, locale, s.headers);
      await page.goto('/favourites');
      await expect(row(page, s.file)).toBeVisible();
      // No button that only says "Remove" any more; the star carries the full label as its name and tooltip.
      await expect(page.locator('main').locator('button, a').filter({ hasText: /^\s*(Entfernen|Remove)\s*$/ }), locale).toHaveCount(0);
      const star = row(page, s.file).getByRole('button', { name: STAR_447[locale], exact: true });
      await expect(star, locale).toBeVisible();
      await expect(star, locale).toHaveAttribute('title', STAR_447[locale]);
      await expect(star.locator('.icon-star-filled'), locale).toHaveCount(1);
    }
    await star447(page, s.file).click();
    await expect(row(page, s.file)).toHaveCount(0);
    await expect(row(page, s.folder)).toBeVisible();
    await expect(page.getByRole('status')).toContainText(/removed from favourites/);
    expect(await favouritePaths(page)).not.toContain(`${s.sub}/${s.file}`);
    await stillThere447(page, s, s.file);
    const body = await page.request.get(`/api/v1/sources/home/content?path=${encodeURIComponent(`${s.sub}/${s.file}`)}`);
    expect(body.status()).toBe(200);
    expect(await body.text(), 'the file is unchanged').toBe(s.body);
    // In its folder it is just no favourite any more.
    await page.goto(`/home${s.sub}`);
    await expect(row(page, s.file).getByRole('button', { name: new RegExp(`(Favorit|Favourite): ${s.file.replace(/[.]/g, '\\.')}`) }))
      .toHaveAttribute('aria-pressed', 'false');
  } finally {
    await putLocale447(page, null, s.headers);
  }
});

test('#447: "Open folder" and the star are reached with Tab and work with Enter', async ({ page }, info) => {
  const s = await setup447(page, info, 'keys');
  await page.goto('/favourites');
  // From the name, Tab goes to "Open folder" of the same row; Enter opens the folder with the file selected.
  await row(page, s.file).getByRole('link', { name: s.file, exact: true }).focus();
  await page.keyboard.press('Tab');
  await expect(openFolder447(page, s.file)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(inSub447(s));
  await expect(row(page, s.file)).toHaveAttribute('aria-selected', 'true');
  await expect(row(page, s.file)).toBeFocused();

  // From "Open folder", Tab goes to the star; Enter removes the favourite, the folder stays.
  await page.goto('/favourites');
  await openFolder447(page, s.folder).focus();
  await page.keyboard.press('Tab');
  await expect(star447(page, s.folder)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(row(page, s.folder)).toHaveCount(0);
  expect(await favouritePaths(page)).not.toContain(`${s.sub}/${s.folder}`);
  await stillThere447(page, s, s.folder);
});
