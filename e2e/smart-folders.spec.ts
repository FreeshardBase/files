import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { openPlaces, places } from './places.ts';

// #214: smart folders. A search is saved as a smart folder from the header search; it appears in the sidebar below
// Favourites, its page shows the live result (a file added later appears, one renamed away disappears), and it can be
// edited, renamed and deleted. Both projects share one server and one `testuser`; every name carries the project.
const tag = (info: TestInfo) => `${info.project.name}-${info.repeatEachIndex}-${info.retry}`;
const crumbs = (page: Page) => page.getByRole('navigation', { name: /Pfad|Path/ });
const box = (page: Page) => page.getByRole('combobox', { name: /Dateien nach Namen suchen|Search files by name/ });
const row = (page: Page, name: string): Locator =>
  page.locator('tbody tr', { has: page.locator('.name').getByText(name, { exact: true }) });
const rows = (page: Page) => page.getByRole('region', { name: /Mein Speicher|My storage/ }).locator('tbody tr');

test('save a search as a smart folder, see it change, edit, rename and delete it', async ({ page }, info) => {
  await page.goto('/');
  await expect(crumbs(page)).toBeVisible();
  const { csrfToken } = await (await page.request.get('/api/v1/me')).json();
  const headers = { 'x-csrf-token': csrfToken, origin: new URL(page.url()).origin };
  const dir = `smart-${tag(info)}`;
  const key = `zebra-${tag(info)}`;
  expect((await page.request.post('/api/v1/sources/home/mkdir', { headers, data: { path: `/${dir}` } })).status()).toBe(201);
  const put = async (name: string) => expect((await page.request.put(
    `/api/v1/sources/home/content?path=${encodeURIComponent(`/${dir}/${name}`)}&onCollision=fail`,
    { headers: { ...headers, 'content-type': 'application/octet-stream' }, data: Buffer.from('x') })).status()).toBe(201);
  await put(`${key} notes.txt`);
  await put(`${key} photo.png`);

  // From the search: the dialog starts with the typed text as name and filter.
  await box(page).fill(key);
  await expect(page.getByRole('listbox', { name: /Suchergebnisse|Search results/ }).getByRole('option')).toHaveCount(2);
  await page.getByRole('button', { name: /^(Als intelligenten Ordner speichern|Save as smart folder)$/ }).click();
  const dialog = page.getByRole('dialog', { name: /Als intelligenten Ordner speichern|Save as smart folder/ });
  await expect(dialog.getByRole('textbox', { name: /Name des intelligenten Ordners|Name of the smart folder/ })).toHaveValue(key);
  await expect(dialog.getByRole('textbox', { name: /Name enthält|Name contains/ })).toHaveValue(key);
  await dialog.getByRole('button', { name: /^(Speichern|Save)$/ }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/\/smart\/[0-9a-f]{32}$/);
  await expect(page.getByRole('heading', { name: key, level: 1 })).toBeVisible();
  await expect(rows(page)).toHaveCount(2);
  const nav = await openPlaces(page);
  const entry = nav.getByRole('link', { name: key });
  await expect(entry).toBeVisible();
  // Below Favourites, in the same group.
  const links = await nav.getByRole('group', { name: /Sammlungen|Collections/ }).getByRole('link').allTextContents();
  expect(links.map((l) => l.trim()).indexOf(key)).toBe(links.map((l) => l.trim()).findIndex((l) => /^(Favoriten|Favourites)$/.test(l)) + 1);

  // A file added later appears and one renamed away disappears, the next time it is opened.
  await put(`${key} later.txt`);
  expect((await page.request.post('/api/v1/sources/home/move', { headers,
    data: { from: `/${dir}/${key} notes.txt`, to: `/${dir}/horse.txt`, onCollision: 'fail' } })).status()).toBe(200);
  await page.reload();
  await expect(rows(page)).toHaveCount(2);
  await expect(row(page, `${key} later.txt`)).toBeVisible();
  await expect(row(page, `${key} notes.txt`)).toHaveCount(0);

  // A result behaves like a list row: its file opens in the preview.
  await row(page, `${key} later.txt`).getByRole('link', { name: `${key} later.txt` }).click();
  const preview = page.getByRole('dialog', { name: new RegExp(`${key} later\\.txt`) });
  await expect(preview).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(preview).toHaveCount(0);

  // Edit: only images now.
  await page.getByRole('button', { name: /^(Bearbeiten|Edit)$/ }).click();
  const edit = page.getByRole('dialog', { name: new RegExp(`(„${key}“ bearbeiten|Edit “${key}”)`) });
  await edit.getByRole('checkbox', { name: /^(Bilder|Images)$/ }).check();
  await edit.getByRole('button', { name: /^(Speichern|Save)$/ }).click();
  await expect(edit).toHaveCount(0);
  await expect(rows(page)).toHaveCount(1);
  await expect(row(page, `${key} photo.png`)).toBeVisible();

  // Rename, then delete after the confirmation.
  await page.getByRole('button', { name: /^(Umbenennen|Rename)$/ }).click();
  const rename = page.getByRole('dialog');
  await rename.getByRole('textbox').fill(`Pictures ${tag(info)}`);
  await rename.getByRole('button', { name: /^(Umbenennen|Rename)$/ }).click();
  await expect(page.getByRole('heading', { name: `Pictures ${tag(info)}`, level: 1 })).toBeVisible();
  await expect((await openPlaces(page)).getByRole('link', { name: `Pictures ${tag(info)}` })).toBeVisible();
  await page.getByRole('button', { name: /^(Löschen|Delete)$/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^(Löschen|Delete)$/ }).click();
  await expect(page).toHaveURL(/\/home$/);
  await expect((await openPlaces(page)).getByRole('link', { name: `Pictures ${tag(info)}` })).toHaveCount(0);
});

// files#442: smart folders are easy to find and to tell apart. Saving one from the search says where it is in the
// sidebar (and only right after saving, not on a reload); its sidebar entry has an icon of its own, not the search
// magnifier; its page says it is a smart folder and what it shows.
const headersOf = async (page: Page) => {
  const { csrfToken } = await (await page.request.get('/api/v1/me')).json();
  return { 'x-csrf-token': csrfToken, origin: new URL(page.url()).origin };
};
const putLocale = async (page: Page, locale: 'de-du' | 'de-sie' | 'en' | null) => {
  const r = await page.request.put('/api/v1/settings', { data: { locale, theme: 'system' }, headers: await headersOf(page) });
  expect(r.status(), await r.text()).toBe(200);
};
const removeSmart = async (page: Page, ids: string[]) => {
  const headers = await headersOf(page);
  for (const id of ids) expect((await page.request.delete(`/api/v1/smart-folders/${id}`, { headers })).status()).toBe(204);
};
const createSmart = async (page: Page, name: string, query: Record<string, unknown>): Promise<string> => {
  const r = await page.request.post('/api/v1/smart-folders', { headers: await headersOf(page), data: { name, query } });
  expect(r.status(), await r.text()).toBe(201);
  return (await r.json() as { id: string }).id;
};

test('#442: saving a search as a smart folder says where it is in the sidebar, in every locale, once', async ({ page }, info) => {
  await page.goto('/');
  await expect(crumbs(page)).toBeVisible();
  const headers = await headersOf(page);
  const dir = `smart442-${tag(info)}`;
  expect((await page.request.post('/api/v1/sources/home/mkdir', { headers, data: { path: `/${dir}` } })).status()).toBe(201);
  const ids: string[] = [];
  try {
    for (const [locale, want] of [
      ['de-du', 'Intelligenter Ordner gespeichert. Du findest ihn in der Seitenleiste unter „Sammlungen“.'],
      ['de-sie', 'Intelligenter Ordner gespeichert. Sie finden ihn in der Seitenleiste unter „Sammlungen“.'],
      ['en', 'Smart folder saved. You’ll find it in the sidebar under “Collections”.'],
    ] as const) {
      await putLocale(page, locale);
      const key = `otter-${locale}-${tag(info)}`;
      expect((await page.request.put(`/api/v1/sources/home/content?path=${encodeURIComponent(`/${dir}/${key}.txt`)}&onCollision=fail`,
        { headers: { ...headers, 'content-type': 'application/octet-stream' }, data: Buffer.from('x') })).status()).toBe(201);
      await page.goto('/');
      await box(page).fill(key);
      await expect(page.getByRole('listbox', { name: /Suchergebnisse|Search results/ }).getByRole('option')).toHaveCount(1);
      await page.getByRole('button', { name: /^(Als intelligenten Ordner speichern|Save as smart folder)$/ }).click();
      const dialog = page.getByRole('dialog', { name: /Als intelligenten Ordner speichern|Save as smart folder/ });
      await dialog.getByRole('button', { name: /^(Speichern|Save)$/ }).click();
      await expect(dialog).toHaveCount(0);
      await expect(page).toHaveURL(/\/smart\/[0-9a-f]{32}$/);
      ids.push(page.url().split('/').pop()!);
      await expect(page.locator('.smart-folder').getByRole('status'), locale).toHaveText(want);
      // The entry is the current place in the sidebar and in view.
      const entry = (await openPlaces(page)).getByRole('link', { name: key });
      await expect(entry).toHaveAttribute('aria-current', 'page');
      await expect(entry).toBeInViewport();
      // A reload (or a shared address) opens the folder without the message.
      await page.reload();
      await expect(page.getByRole('heading', { name: key, level: 1 })).toBeVisible();
      await expect(page.locator('.smart-folder').getByRole('status')).toHaveText('');
    }
  } finally {
    await putLocale(page, null);
    await removeSmart(page, ids);
  }
});

test('#442: with a long sidebar, saving brings the entry into view and leaves the page where it is', async ({ page }, info) => {
  // 1280×640 with 14 more smart folders: the sidebar is longer than the window, the new entry is last in its group.
  // The phone keeps its places collapsed (the first #442 test covers it), so this is about the wide sidebar only.
  test.skip(info.project.name.startsWith('mobile'), 'wide sidebar only');
  await page.setViewportSize({ width: 1280, height: 640 });
  await page.goto('/');
  await expect(crumbs(page)).toBeVisible();
  const headers = await headersOf(page);
  const ids: string[] = [];
  try {
    for (let i = 0; i < 14; i++) ids.push(await createSmart(page, `aa442-fill-${i}-${tag(info)}`, { name: `nothing-${i}` }));
    const key = `zz442-scroll-${tag(info)}`;
    expect((await page.request.post('/api/v1/sources/home/mkdir', { headers, data: { path: `/s442-${tag(info)}` } })).status()).toBe(201);
    expect((await page.request.put(`/api/v1/sources/home/content?path=${encodeURIComponent(`/s442-${tag(info)}/${key}.txt`)}&onCollision=fail`,
      { headers: { ...headers, 'content-type': 'application/octet-stream' }, data: Buffer.from('x') })).status()).toBe(201);
    await page.goto('/');
    await box(page).fill(key);
    await expect(page.getByRole('listbox', { name: /Suchergebnisse|Search results/ }).getByRole('option')).toHaveCount(1);
    await page.getByRole('button', { name: /^(Als intelligenten Ordner speichern|Save as smart folder)$/ }).click();
    const dialog = page.getByRole('dialog', { name: /Als intelligenten Ordner speichern|Save as smart folder/ });
    await dialog.getByRole('button', { name: /^(Speichern|Save)$/ }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(/\/smart\/[0-9a-f]{32}$/);
    ids.push(page.url().split('/').pop()!);
    await expect(page.locator('.smart-folder').getByRole('status')).not.toHaveText('');
    const entry = places(page).getByRole('link', { name: key });
    await expect(entry).toHaveAttribute('aria-current', 'page');
    await expect(entry).toBeInViewport({ ratio: 1 });
    // Only the sidebar moved: the page is not scrolled, the title and the kind line are in view.
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await expect(page.getByRole('heading', { name: key, level: 1 })).toBeInViewport({ ratio: 1 });
    await expect(page.locator('.smart-kind')).toBeInViewport({ ratio: 1 });
  } finally {
    await removeSmart(page, ids);
  }
});

test('#442: a smart folder in the sidebar has an icon of its own, not the search magnifier', async ({ page }, info) => {
  await page.goto('/');
  await expect(crumbs(page)).toBeVisible();
  const key = `icon442-${tag(info)}`;
  const id = await createSmart(page, key, { name: key });
  try {
    await page.reload();
    const icon = (await openPlaces(page)).getByRole('link', { name: key }).locator('.icon');
    await expect(icon).toHaveClass(/\bicon-smart-folder\b/);
    await expect(icon).not.toHaveClass(/\bicon-search\b/);
    const mask = await icon.evaluate((el) => getComputedStyle(el).getPropertyValue('--icon').trim());
    const search = await page.evaluate(() => {
      const probe = document.createElement('span');
      probe.className = 'icon icon-search';
      document.body.append(probe);
      const v = getComputedStyle(probe).getPropertyValue('--icon').trim();
      probe.remove();
      return v;
    });
    expect(mask).toMatch(/^url\(/);
    expect(search).toMatch(/^url\(/);
    expect(mask).not.toBe(search);
  } finally {
    await removeSmart(page, [id]);
  }
});

test('#442: an open smart folder says that it is one and what it shows', async ({ page }, info) => {
  await page.goto('/');
  await expect(crumbs(page)).toBeVisible();
  const key = `kind442-${tag(info)}`;
  const id = await createSmart(page, key, { name: key, types: ['images'], modifiedWithinDays: 7, sizeMin: 1_000_000 });
  try {
    await page.goto(`/smart/${id}`);
    await expect(page.getByRole('heading', { name: key, level: 1 })).toBeVisible();
    await expect(page.locator('.smart-kind')).toHaveText(/^\s*(Intelligenter Ordner|Smart folder)\s*$/);
    await expect(page.locator('.smart-kind .icon')).toHaveClass(/\bicon-smart-folder\b/);
    const criteria = page.locator('.smart-criteria');
    await expect(criteria).toBeVisible();
    await expect(criteria).toContainText(new RegExp(`^(Zeigt|Shows): `));
    await expect(criteria).toContainText(key);
    await expect(criteria).toContainText(/Bilder|Images/);
    await expect(criteria).toContainText(/7/);
    await expect(criteria).toContainText(/1 MB/);
    // The heading is described by the line, so a screen reader hears it with the name.
    const described = await page.getByRole('heading', { name: key, level: 1 }).getAttribute('aria-describedby');
    expect(described).toBeTruthy();
  } finally {
    await removeSmart(page, [id]);
  }
});

// Regression (files 442): deleting a smart folder still says that only the definition goes, its files stay.
test('deleting a smart folder says its files stay where they are', async ({ page }, info) => {
  await page.goto('/');
  await expect(crumbs(page)).toBeVisible();
  const key = `del442-${tag(info)}`;
  const id = await createSmart(page, key, { name: key });
  let deleted = false;
  try {
    await page.goto(`/smart/${id}`);
    await page.getByRole('button', { name: /^(Löschen|Delete)$/ }).click();
    const confirm = page.getByRole('dialog');
    await expect(confirm).toContainText(/Seine Dateien bleiben, wo sie sind\.|Its files stay where they are\./);
    await confirm.getByRole('button', { name: /^(Löschen|Delete)$/ }).click();
    await expect(page).toHaveURL(/\/home$/);
    deleted = true;
  } finally {
    if (!deleted) await removeSmart(page, [id]);
  }
});
