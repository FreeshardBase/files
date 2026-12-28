import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { readFileSync } from 'node:fs';

const input = { mimeType: 'text/plain' };

test('log in, upload a real file, see it, download the same bytes', async ({ page }, info) => {
  const fileName = `Prüfung #1 50% ${info.project.name}.txt`;
  await page.goto('/');
  await expect(page).toHaveURL(/\/home$/);
  await expect(page.getByRole('navigation', { name: /Pfad|Path/ })).toBeVisible();

  await page.getByTestId('upload-input').setInputFiles({ name: fileName, ...input, buffer: Buffer.from('hallo welt') });
  await expect(page.getByRole('status')).toContainText(/1 von 1|1 of 1/);
  const link = page.getByRole('link', { name: fileName });
  await expect(link).toBeVisible();

  // A click previews the file; its Download button downloads it.
  await link.click();
  const preview = page.getByRole('dialog', { name: fileName });
  await expect(preview.locator('pre')).toHaveText('hallo welt');
  const [download] = await Promise.all([page.waitForEvent('download'),
    preview.getByRole('link', { name: /^(Herunterladen|Download)$/ }).click()]);
  expect(download.suggestedFilename()).toBe(fileName);
  expect(readFileSync(await download.path()).toString()).toBe('hallo welt');
});

async function apiHeaders(page: Page) {
  const { csrfToken } = await (await page.request.get('/api/v1/me')).json();
  return { 'x-csrf-token': csrfToken, origin: new URL(page.url()).origin };
}
/**
 * Opens a folder of the test's own, so that the file list holds only the two rows the test uploads (factory #257): by
 * the time the phone project runs, the shared home root holds every spec's entries and windows from 200 (#225); walking
 * it row by row with ArrowDown ran into the 30 s test timeout under load. `cleanUp` removes the folder and purges it
 * from the trash, so the root stays short for the specs after this one.
 */
async function ownFolder(page: Page, info: TestInfo): Promise<string> {
  await page.goto('/');
  await expect(page).toHaveURL(/\/home$/);
  await expect(page.getByRole('navigation', { name: /Pfad|Path/ })).toBeVisible();
  const dir = `/zz-kbd-${info.project.name}-${info.repeatEachIndex}-${info.retry}`;
  const headers = await apiHeaders(page);
  expect((await page.request.post('/api/v1/sources/home/mkdir', { headers, data: { path: dir } })).status()).toBe(201);
  await page.goto(`/home${dir}`);
  await expect(page.getByRole('navigation', { name: /Pfad|Path/ })).toContainText(dir.slice(1));
  return dir;
}
async function cleanUp(page: Page, dir: string) {
  const headers = await apiHeaders(page);
  const del = await page.request.post('/api/v1/sources/home/delete', { data: { paths: [dir] }, headers });
  expect(del.status(), await del.text()).toBeLessThan(300);
  const trash = await (await page.request.get('/api/v1/trash')).json() as { items: { id: string; originalPath: string }[] };
  const ids = trash.items.filter((i) => i.originalPath === dir).map((i) => i.id);
  expect(ids).toHaveLength(1);
  const purge = await page.request.post('/api/v1/trash/delete', { data: { ids }, headers });
  expect(purge.status(), await purge.text()).toBeLessThan(300);
}

test('file list is keyboard reachable and operable', async ({ page }, info) => {
  const fileName = `kbd-${info.project.name}.txt`;
  const dir = await ownFolder(page, info);
  const files = page.getByTestId('upload-input');
  await files.setInputFiles({ name: fileName, ...input, buffer: Buffer.from('kbd') });
  await expect(page.getByRole('link', { name: fileName })).toBeVisible();
  await files.setInputFiles({ name: `kbd2-${info.project.name}.txt`, ...input, buffer: Buffer.from('kbd') });
  await expect(page.getByRole('link', { name: `kbd2-${info.project.name}.txt` })).toBeVisible();
  await expect(page.locator('tbody tr')).toHaveCount(2);

  const role = () => page.evaluate(() => document.activeElement?.getAttribute('role'));
  const rowName = () => page.evaluate(() => document.activeElement?.querySelector('.name')?.textContent?.trim());
  await page.locator('body').click({ position: { x: 1, y: 1 } });
  let presses = 0;
  // The sidebar comes first; its entries for the admin (Storage usage, Members, #156) and File requests (#217) are on the
  // way, and the path's crumbs of the own folder.
  while ((await role()) !== 'row' && presses < 40) { await page.keyboard.press('Tab'); presses++; }
  expect(await role()).toBe('row');
  // Roving tab stop sits on the first body row; header row has no tabindex.
  const first = await rowName();
  await page.keyboard.press('ArrowDown');
  const second = await rowName();
  expect(second).toBeTruthy();
  expect(second).not.toBe(first);
  await page.keyboard.press('ArrowUp');
  expect(await rowName()).toBe(first);

  // Focus the target file row, then Enter previews it. The folder holds the two uploads only.
  for (let i = 0; i < 2 && !(await rowName())?.startsWith(fileName); i++) await page.keyboard.press('ArrowDown');
  expect(await rowName()).toContain(fileName);
  await page.keyboard.press('Enter');
  const preview = page.getByRole('dialog', { name: fileName });
  await expect(preview.locator('pre')).toHaveText('kbd');
  const [download] = await Promise.all([page.waitForEvent('download'),
    preview.getByRole('link', { name: /^(Herunterladen|Download)$/ }).click()]);
  expect(download.suggestedFilename()).toBe(fileName);
  await page.keyboard.press('Escape');
  await expect(preview).toHaveCount(0);
  await cleanUp(page, dir);
});

test('a folder named like a server route survives a reload', async ({ page, baseURL }, info) => {
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: /Pfad|Path/ })).toBeVisible();
  const origin = new URL(baseURL!).origin;
  const { csrfToken } = await (await page.request.get('/api/v1/me')).json();
  const headers = { 'x-csrf-token': csrfToken, origin };
  const mk = await page.request.post('/api/v1/sources/home/mkdir', { headers, data: { path: '/api' } });
  expect([201, 409]).toContain(mk.status()); // 409: the other project already created it
  const fileName = `inside-api-${info.project.name}.txt`;
  const up = await page.request.put(`/api/v1/sources/home/content?path=${encodeURIComponent(`/api/${fileName}`)}&onCollision=replace`,
    { headers: { ...headers, 'content-type': 'application/octet-stream' }, data: Buffer.from('in api') });
  expect(up.status()).toBe(201);

  await page.reload();
  await page.getByRole('button', { name: 'api', exact: true }).click();
  await expect(page).toHaveURL(/\/home\/api$/);
  await expect(page.getByRole('link', { name: fileName })).toBeVisible();

  await page.reload();
  await expect(page.getByRole('navigation', { name: /Pfad|Path/ })).toContainText('api');
  await expect(page.getByRole('link', { name: fileName })).toBeVisible();
  await expect(page.locator('body')).not.toContainText('"code"');
});

test('a failed login shows the error and a way to sign in again, without a redirect loop', async ({ page }) => {
  await page.goto('/auth/callback?code=bogus&state=bogus');
  await expect(page.getByRole('alert')).toContainText(/Anmeldung|sign/i);
  await expect(page.getByRole('link', { name: /Erneut anmelden|Sign in again/ })).toHaveAttribute('href', '/auth/login');
  // Once shown, the flag leaves the URL (history replace, no reload), so a reload does not repeat the alert.
  await expect(page).toHaveURL(/\/home$/);
  expect(await page.evaluate(() => location.search)).not.toContain('loginError');
  await expect(page.getByRole('alert')).toContainText(/Anmeldung|sign/i);
  // A reload is a fresh start: it signs in instead of showing the old failure.
  await page.reload();
  await expect(page).toHaveURL(/\/home$/);
  await expect(page.getByRole('navigation', { name: /Pfad|Path/ })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});
