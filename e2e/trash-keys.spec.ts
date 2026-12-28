import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { crc32, deflateSync } from 'node:zlib';
import { openPlaces, places } from './places.ts';

// files#438: Delete on a selection made with the row's or the tile's checkbox moves it to the trash (the click leaves
// the focus in the checkbox), and the trash shows the same thumbnail as the list.
// Both projects share one server, one user and so one trash; every test works in its own folder named after the
// project and test and removes it and its trash items afterwards.
const tag = (info: TestInfo) => `${info.project.name}-${info.repeatEachIndex}-${info.retry}`;
const isMobile = (info: TestInfo) => info.project.name.startsWith('mobile');

/** A `w`×`h` RGB PNG in one colour. */
function png(w: number, h: number, rgb: [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(rgb, y * (w * 3 + 1) + 1 + x * 3);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

async function headers(page: Page) {
  const { csrfToken } = await (await page.request.get('/api/v1/me')).json();
  return { 'x-csrf-token': csrfToken, origin: new URL(page.url()).origin };
}
/** Creates `/<dir>` with the given files through the API, then opens it in the SPA. */
async function setup(page: Page, dir: string, files: Record<string, string | Buffer>) {
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: /Pfad|Path/ })).toBeVisible();
  const h = await headers(page);
  expect((await page.request.post('/api/v1/sources/home/mkdir', { headers: h, data: { path: `/${dir}` } })).status()).toBe(201);
  for (const [name, data] of Object.entries(files)) {
    const r = await page.request.put(`/api/v1/sources/home/content?path=${encodeURIComponent(`/${dir}/${name}`)}&onCollision=fail`,
      { headers: { ...h, 'content-type': 'application/octet-stream' }, data: typeof data === 'string' ? Buffer.from(data) : data });
    expect(r.status()).toBe(201);
  }
  await page.goto(`/home/${encodeURIComponent(dir)}`);
  await expect(page.locator('tbody tr')).toHaveCount(Object.keys(files).length);
}
type Trashed = { id: string; name: string; originalPath: string };
/** The trash items that came from `/<dir>` (the folder itself or anything in it). */
async function trashed(page: Page, dir: string): Promise<Trashed[]> {
  const r = await page.request.get('/api/v1/trash');
  expect(r.status()).toBe(200);
  const { items } = await r.json() as { items: Trashed[] };
  return items.filter((i) => i.originalPath === `/${dir}` || i.originalPath.startsWith(`/${dir}/`));
}
const trashedNames = async (page: Page, dir: string) => (await trashed(page, dir)).map((i) => i.name).sort();
/** Removes the test's folder and everything of it from the trash. */
async function cleanup(page: Page, dir: string) {
  const h = await headers(page);
  expect((await page.request.post('/api/v1/sources/home/delete', { headers: h, data: { paths: [`/${dir}`] } })).status()).toBe(204);
  const ids = (await trashed(page, dir)).map((i) => i.id);
  expect((await page.request.post('/api/v1/trash/delete', { headers: h, data: { ids } })).status()).toBe(204);
}
const row = (page: Page, name: string): Locator =>
  page.locator('tbody tr', { has: page.locator('.name').getByText(name, { exact: true }) });
const names = (page: Page) => page.locator('tbody tr .name').allInnerTexts();
const selectedRows = (page: Page) => page.locator('tbody tr[aria-selected="true"]');
const status = (page: Page) => page.getByRole('status');
const ONE = /Ein Element in den Papierkorb verschoben|One item moved to the trash/;

test('#438 Delete after selecting with the row checkbox moves the file to the trash', async ({ page }, info) => {
  const dir = `del438-one-${tag(info)}`;
  await setup(page, dir, { 'a.txt': 'a', 'b.txt': 'b', 'c.txt': 'c' });
  const box = row(page, 'b.txt').getByRole('checkbox');
  await box.click();
  await expect(selectedRows(page)).toHaveCount(1);
  await expect(box).toBeFocused(); // the click leaves the focus in the checkbox
  await page.keyboard.press('Delete');
  await expect(status(page)).toContainText(ONE);
  await expect(row(page, 'b.txt')).toHaveCount(0);
  expect(await names(page)).toEqual(['a.txt', 'c.txt']);
  expect(await trashedNames(page, dir)).toEqual(['b.txt']);
  // The focus goes back to the list, so the next key still works there.
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('tbody tr'))).toBe(true);
  await cleanup(page, dir);
});

test('#438 Delete after selecting several files with their checkboxes moves all of them', async ({ page }, info) => {
  const dir = `del438-many-${tag(info)}`;
  await setup(page, dir, { 'a.txt': 'a', 'b.txt': 'b', 'c.txt': 'c' });
  await row(page, 'a.txt').getByRole('checkbox').click();
  await row(page, 'c.txt').getByRole('checkbox').click();
  await expect(selectedRows(page)).toHaveCount(2);
  await page.keyboard.press('Delete');
  await expect(status(page)).toContainText(/2 Elemente in den Papierkorb verschoben|2 items moved to the trash/);
  await expect(page.locator('tbody tr')).toHaveCount(1);
  expect(await names(page)).toEqual(['b.txt']);
  expect(await trashedNames(page, dir)).toEqual(['a.txt', 'c.txt']);
  await cleanup(page, dir);
});

test('#438 Delete after selecting with the tile checkbox in the gallery moves the file to the trash', async ({ page }, info) => {
  const dir = `del438-tile-${tag(info)}`;
  await setup(page, dir, { 'a.txt': 'a', 'b.txt': 'b' });
  const view = page.getByRole('group', { name: /Ansicht|View/ });
  await view.getByRole('button', { name: /Galerie|Gallery/ }).click();
  const gallery = page.getByRole('list', { name: /Galerie|Gallery/ });
  await expect(gallery.getByRole('listitem')).toHaveCount(2);
  if (!isMobile(info)) await gallery.getByRole('button', { name: 'b.txt', exact: true }).hover(); // checkbox shows on hover
  const box = gallery.getByRole('checkbox', { name: /b\.txt/ });
  await box.click();
  await expect(gallery.locator('li.selected')).toHaveCount(1);
  await expect(box).toBeFocused();
  await page.keyboard.press('Delete');
  await expect(status(page)).toContainText(ONE);
  await expect(gallery.getByRole('listitem')).toHaveCount(1);
  expect(await trashedNames(page, dir)).toEqual(['b.txt']);
  await view.getByRole('button', { name: /^(Liste|List)$/ }).click();
  await cleanup(page, dir);
});

// Guard for files#438 (green before and after the fix, so without the issue tag in its name): Delete typed into a
// field belongs to the field, also while a selection lasts.
test('Delete in the search field or the rename field deletes nothing while files are selected', async ({ page }, info) => {
  const dir = `del438-field-${tag(info)}`;
  await setup(page, dir, { 'a.txt': 'a', 'b.txt': 'b' });
  await row(page, 'a.txt').getByRole('checkbox').click();
  await row(page, 'b.txt').getByRole('checkbox').click();
  await expect(selectedRows(page)).toHaveCount(2);

  const search = page.getByRole('combobox', { name: /Dateien nach Namen suchen|Search files by name/ });
  await search.click();
  await search.fill('zq');
  await search.press('Home');
  await search.press('Delete');
  await expect(search).toHaveValue('q');
  await search.fill('');
  await expect(selectedRows(page)).toHaveCount(2);

  await row(page, 'a.txt').focus();
  await page.keyboard.press('F2');
  const rename = page.getByRole('dialog', { name: /Umbenennen|Rename/ });
  const input = rename.getByRole('textbox');
  await expect(input).toBeFocused();
  await input.press('Home');
  await input.press('Delete');
  await expect(input).toHaveValue('.txt');
  await input.press('Escape');
  await expect(rename).toHaveCount(0);

  expect(await names(page)).toEqual(['a.txt', 'b.txt']);
  expect(await trashedNames(page, dir)).toEqual([]);
  await cleanup(page, dir);
});

test('#438 an image in the trash shows the same thumbnail as in the list', async ({ page }, info) => {
  const dir = `thumb438-${tag(info)}`;
  const name = `red-${tag(info)}.png`;
  await setup(page, dir, { [name]: png(320, 240, [200, 40, 40]) });
  const listThumb = row(page, name).locator('img');
  await expect.poll(() => listThumb.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { timeout: 15_000 }).toBe(true);
  const listSize = await listThumb.evaluate((el: HTMLImageElement) => [el.naturalWidth, el.naturalHeight]);
  expect((await page.request.post('/api/v1/sources/home/delete',
    { headers: await headers(page), data: { paths: [`/${dir}/${name}`] } })).status()).toBe(204);

  const response = page.waitForResponse((r) => r.url().includes('/api/v1/trash/thumbnail?'));
  await openPlaces(page);
  await places(page).getByRole('link', { name: /Papierkorb|Trash/ }).click();
  await expect(page.getByRole('heading', { name: /Papierkorb|Trash/ })).toBeVisible();
  const r = await response;
  expect(r.status()).toBe(200);
  expect(r.headers()['content-type']).toMatch(/^image\/webp/);
  const thumb = row(page, name).locator('img');
  await expect.poll(() => thumb.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { timeout: 15_000 }).toBe(true);
  // The same derivative as in the list: same size, and its middle is the picture's red.
  expect(await thumb.evaluate((el: HTMLImageElement) => [el.naturalWidth, el.naturalHeight])).toEqual(listSize);
  const [red, green, blue] = await thumb.evaluate((el: HTMLImageElement) => {
    const c = document.createElement('canvas'); c.width = el.naturalWidth; c.height = el.naturalHeight;
    const g = c.getContext('2d')!; g.drawImage(el, 0, 0);
    return Array.from(g.getImageData(c.width >> 1, c.height >> 1, 1, 1).data.slice(0, 3));
  });
  expect(red).toBeGreaterThan(150);
  expect(green).toBeLessThan(90);
  expect(blue).toBeLessThan(90);
  await cleanup(page, dir);
});
