import { expect, test, type Browser, type Page, type TestInfo } from '@playwright/test';

// #217: file requests. `testuser` creates a request on a folder in the "File requests" page; the visitor is a fresh
// browser context with no session, the project's device and English. Both projects share one server; every test works
// in its own folder named after the project and test.
const tag = (info: TestInfo) => `${info.project.name}-${info.repeatEachIndex}-${info.retry}`;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Creates `/<dir>` with files through the API as the page's user. */
async function setup(page: Page, dir: string, files: Record<string, string> = {}) {
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: /Pfad|Path/ })).toBeVisible();
  const { csrfToken } = await (await page.request.get('/api/v1/me')).json();
  const headers = { 'x-csrf-token': csrfToken, origin: new URL(page.url()).origin };
  expect((await page.request.post('/api/v1/sources/home/mkdir', { headers, data: { path: `/${dir}` } })).status()).toBe(201);
  for (const [name, text] of Object.entries(files)) {
    const r = await page.request.put(`/api/v1/sources/home/content?path=${encodeURIComponent(`/${dir}/${name}`)}&onCollision=fail`,
      { headers: { ...headers, 'content-type': 'application/octet-stream' }, data: Buffer.from(text) });
    expect(r.status()).toBe(201);
  }
}

async function visitor(browser: Browser, info: TestInfo, baseURL: string): Promise<Page> {
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = info.project.use;
  const ctx = await browser.newContext({ baseURL, viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, locale: 'en-US' });
  return ctx.newPage();
}

/** Opens "File requests" from the sidebar (the menu button first on a phone). */
async function openRequests(page: Page) {
  const toggle = page.getByRole('button', { name: /^(Orte|Places)$/ });
  if (await toggle.isVisible()) await toggle.click();
  await page.getByRole('link', { name: /^(Dateianfragen|File requests)/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: /Dateianfragen|File requests/ })).toBeVisible();
}

/** Creates a request on `/<dir>` through the dialog and returns its address. */
async function createRequest(page: Page, dir: string, title: string, fill?: (d: ReturnType<Page['getByRole']>) => Promise<void>) {
  await openRequests(page);
  await page.getByRole('button', { name: /Neue Dateianfrage|New file request/ }).click();
  const d = page.getByRole('dialog', { name: /Neue Dateianfrage|New file request/ });
  await expect(d).toBeVisible();
  await d.getByRole('button', { name: dir, exact: true }).click();
  await expect(d).toContainText(new RegExp(`(Dateien landen in|Files go to): (Mein Speicher|My storage) › ${escape(dir)}`));
  await d.getByLabel(/^(Titel|Title)$/).fill(title);
  if (fill) await fill(d);
  await d.getByRole('button', { name: /Anfrage erstellen|Create request/ }).click();
  await expect(d).toHaveCount(0);
  const list = page.getByRole('list', { name: /Dateianfragen|File requests/ });
  return list.getByRole('textbox', { name: new RegExp(`(Adresse von|Address of) ${escape(title)}`) }).inputValue();
}

test('an anonymous visitor uploads two files; the owner sees the badge, the files and the sender\'s name', async ({ page, browser, baseURL }, info) => {
  const dir = `request-${tag(info)}`;
  await setup(page, dir, { 'private.txt': 'owner only' });
  const title = `Photos ${tag(info)}`;
  const address = await createRequest(page, dir, title, async (d) => {
    await d.getByLabel(/Nach dem Namen fragen|Ask senders for their name/).check();
  });
  expect(address).toMatch(new RegExp(`^${escape(baseURL!)}/r/[A-Za-z0-9_-]{22}$`));

  const v = await visitor(browser, info, baseURL!);
  await v.goto(address);
  await expect(v.getByTestId('request-title')).toHaveText(title);
  // The app's brand mark (#314): the 22 px app icon (files#431) in front of the name, as in the signed-in header.
  const glyph = v.locator('.app-header .app-title img.app-logo');
  await expect(glyph).toBeVisible();
  await expect(glyph).toHaveAttribute('src', '/icons/icon.svg');
  expect((await glyph.boundingBox())?.width).toBe(22);
  await expect(v.locator('.app-header .app-title')).toHaveText('Files');
  await expect(v.getByText('You have not sent any files yet.')).toBeVisible();
  // The folder is never shown: neither its name nor what is in it.
  await expect(v.locator('body')).not.toContainText('private.txt');
  await expect(v.locator('body')).not.toContainText(dir);
  await v.getByLabel('Your name (optional)').fill('Test User');
  await v.getByTestId('request-picker').setInputFiles([
    { name: 'beach.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('sand and sea') },
    { name: 'hike.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('mountains') },
  ]);
  const yours = v.getByRole('list', { name: 'Your files' });
  await expect(yours.getByRole('listitem')).toHaveCount(2);
  await expect(yours.getByRole('listitem').filter({ hasText: 'beach.jpg' })).toContainText('Sent');
  await expect(yours.getByRole('listitem').filter({ hasText: 'hike.jpg' })).toContainText('Sent');
  await expect(v.locator('body')).not.toContainText('private.txt');

  // The owner: the sidebar's badge and the request's own, then the files with the sender's name; looking clears both.
  await page.reload();
  const item = page.getByRole('list', { name: /Dateianfragen|File requests/ }).getByRole('listitem').filter({ hasText: title });
  await expect(item).toContainText(/2 neu|2 new/);
  await expect(item).toContainText(/2 Dateien|2 files/);
  // The sidebar counts the new files of all requests (other tests' requests share the server).
  const toggle = page.getByRole('button', { name: /^(Orte|Places)$/ });
  const navLink = page.getByRole('link', { name: /^(Dateianfragen|File requests)/ });
  const newInNav = async () => {
    if (await toggle.isVisible()) await toggle.click();
    const badge = navLink.locator('.nav-badge');
    const said = await badge.count() ? await badge.getAttribute('title') ?? '' : '';
    if (await toggle.isVisible()) await toggle.click();
    if (/^(eine neue Datei|one new file)$/.test(said)) return 1;
    return Number(/^(\d+) (neue Dateien|new files)$/.exec(said)?.[1] ?? 0);
  };
  const before = await newInNav();
  expect(before).toBeGreaterThanOrEqual(2);
  await item.getByRole('button', { name: new RegExp(`(Dateien anzeigen, die über ${escape(title)}|Show the files received through ${escape(title)})`) }).click();
  const files = page.getByRole('dialog', { name: new RegExp(escape(title)) });
  await expect(files.getByRole('listitem')).toHaveCount(2);
  await expect(files.getByRole('listitem').filter({ hasText: 'beach.jpg' })).toContainText(/von Test User|from Test User/);
  await expect(files.getByRole('listitem').filter({ hasText: 'hike.jpg' })).toContainText(/Neu|New/);
  await files.getByRole('button', { name: /^(Schließen|Close)$/ }).click();
  await expect(item).not.toContainText(/2 neu|2 new/);
  await expect.poll(newInNav).toBe(before - 2);
  // The files are in the folder, beside what was there.
  await page.goto(`/home/${encodeURIComponent(dir)}`);
  for (const name of ['beach.jpg', 'hike.jpg', 'private.txt']) await expect(page.locator('tbody .name').getByText(name, { exact: true })).toBeVisible();
  await v.context().close();
});

// #305: the saved name `secret-contract (1).pdf` would tell the visitor that the folder holds `secret-contract.pdf`.
test('the visitor sees the name they sent, not the keep-both name of a taken one', async ({ page, browser, baseURL }, info) => {
  const dir = `request-probe-${tag(info)}`;
  await setup(page, dir, { 'secret-contract.pdf': 'owner only' });
  const address = await createRequest(page, dir, `Contracts ${tag(info)}`);

  const v = await visitor(browser, info, baseURL!);
  await v.goto(address);
  await v.getByTestId('request-picker').setInputFiles([{ name: 'secret-contract.pdf', mimeType: 'application/pdf', buffer: Buffer.from('visitor') }]);
  const yours = v.getByRole('list', { name: 'Your files' });
  await expect(yours.getByRole('listitem').filter({ hasText: 'secret-contract.pdf' })).toContainText('Sent');
  await v.reload();
  await expect(yours.getByRole('listitem')).toHaveCount(1);
  await expect(yours.getByRole('listitem').filter({ hasText: 'secret-contract.pdf' })).toContainText('Sent');
  await expect(v.locator('body')).not.toContainText('secret-contract (1).pdf');
  await v.context().close();
});

test('a request with a file limit refuses the next file; a revoked request says it is closed', async ({ page, browser, baseURL }, info) => {
  const dir = `request-limit-${tag(info)}`;
  await setup(page, dir);
  const title = `One file ${tag(info)}`;
  const address = await createRequest(page, dir, title, async (d) => {
    await d.getByLabel(/Höchstens so viele Dateien|Maximum number of files/).fill('1');
  });

  const v = await visitor(browser, info, baseURL!);
  await v.goto(address);
  await expect(v.getByTestId('files-left')).toHaveText('1');
  await v.getByTestId('request-picker').setInputFiles([{ name: 'first.txt', mimeType: 'text/plain', buffer: Buffer.from('1') }]);
  await expect(v.getByRole('list', { name: 'Your files' }).getByRole('listitem').filter({ hasText: 'first.txt' })).toContainText('Sent');
  await expect(v.getByTestId('files-left')).toHaveText('0');
  await v.getByTestId('request-picker').setInputFiles([{ name: 'second.txt', mimeType: 'text/plain', buffer: Buffer.from('2') }]);
  await expect(v.getByRole('alert')).toHaveText('Not sent: This file request accepts no more files.');

  const item = page.getByRole('list', { name: /Dateianfragen|File requests/ }).getByRole('listitem').filter({ hasText: title });
  await item.getByRole('button', { name: new RegExp(`(${escape(title)} widerrufen|Revoke ${escape(title)})`) }).click();
  await expect(item).toContainText(/Widerrufen|Revoked/);
  await expect(item.getByRole('textbox')).toHaveCount(0);
  await v.reload();
  await expect(v.getByText('This file request can’t be opened')).toBeVisible();
  await expect(v.getByText('The person who sent you this link has closed it.')).toBeVisible();
  await expect(v.getByTestId('request-picker')).toHaveCount(0);
  await v.context().close();
});

/**
 * #401: creates `/<dir>` and a request without limits on it through the API, and returns its address. `cleanUp`
 * deletes the folder and purges it from the trash again: the home root windows from 200 entries (#225), and other
 * specs expect their own folders to render in it.
 */
async function apiHeaders(page: Page) {
  const { csrfToken } = await (await page.request.get('/api/v1/me')).json();
  return { 'x-csrf-token': csrfToken, origin: new URL(page.url()).origin };
}
async function limitlessRequest(page: Page, dir: string, label: string): Promise<string> {
  const headers = await apiHeaders(page);
  expect((await page.request.post('/api/v1/sources/home/mkdir', { headers, data: { path: `/${dir}` } })).status()).toBe(201);
  const r = await page.request.post('/api/v1/requests', { headers, data: { source: 'home', path: `/${dir}`, label } });
  expect(r.status()).toBe(201);
  return `${headers.origin}/r/${(await r.json()).token}`;
}
async function cleanUp(page: Page, dir: string) {
  const headers = await apiHeaders(page);
  const del = await page.request.post('/api/v1/sources/home/delete', { data: { paths: [`/${dir}`] }, headers });
  expect(del.status(), await del.text()).toBeLessThan(300);
  const trash = await (await page.request.get('/api/v1/trash')).json() as { items: { id: string; originalPath: string }[] };
  const ids = trash.items.filter((i) => i.originalPath === `/${dir}`).map((i) => i.id);
  const purge = await page.request.post('/api/v1/trash/delete', { data: { ids }, headers });
  expect(purge.status(), await purge.text()).toBe(204);
}

test('#401: a request without a file limit shows the ceiling to the owner and the files left to the visitor', async ({ page, browser, baseURL }, info) => {
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: /Pfad|Path/ })).toBeVisible();
  await openRequests(page);
  await page.getByRole('button', { name: /Neue Dateianfrage|New file request/ }).click();
  const d = page.getByRole('dialog', { name: /Neue Dateianfrage|New file request/ });
  await expect(d).toBeVisible();
  const files = d.getByLabel(/Höchstens so viele Dateien|Maximum number of files/);
  await expect(files).toHaveValue('');
  // The ceiling is a hint under the field since files#425, no longer a placeholder (that is the #425 test below).
  await expect(d).toContainText(/(1\.000 Dateien(?: an)?, höchstens 100 von jeder Person|1,000 files, at most 100 from each sender)/);
  await page.keyboard.press('Escape');
  await expect(d).toHaveCount(0);
  const dir = `request-ceiling-${tag(info)}`;
  const address = await limitlessRequest(page, dir, `No limit ${tag(info)}`);

  const v = await visitor(browser, info, baseURL!);
  await v.goto(address);
  await expect(v.getByTestId('files-left')).toHaveText('100');
  await v.getByTestId('request-picker').setInputFiles([{ name: 'empty.txt', mimeType: 'text/plain', buffer: Buffer.alloc(0) }]);
  await expect(v.getByRole('list', { name: 'Your files' }).getByRole('listitem').filter({ hasText: 'empty.txt' })).toContainText('Sent');
  await expect(v.getByTestId('files-left')).toHaveText('99');
  await v.context().close();
  await cleanUp(page, dir);
});

test('#401: a visitor\'s page waits out the creation rate limit; refused again and again, it says why', async ({ page, browser, baseURL }, info) => {
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: /Pfad|Path/ })).toBeVisible();
  const dir = `request-rate-${tag(info)}`;
  const address = await limitlessRequest(page, dir, `Rate ${tag(info)}`);
  const v = await visitor(browser, info, baseURL!);
  // The server's answer to a creation over the rate, as `rateLimit` sends it; `refuse` says how many creations get it.
  let refuse = 1; const refusedAt: number[] = [];
  await v.route(/\/r\/[^/]+\/uploads$/, async (route) => {
    if (route.request().method() !== 'POST' || refuse === 0) return route.fallback();
    refuse--; refusedAt.push(Date.now());
    return route.fulfill({ status: 429, headers: { 'retry-after': '2', 'content-type': 'application/json' }, body: JSON.stringify({ code: 'TOO_MANY_ATTEMPTS' }) });
  });
  await v.goto(address);
  const yours = v.getByRole('list', { name: 'Your files' });
  await v.getByTestId('request-picker').setInputFiles([{ name: 'waited.txt', mimeType: 'text/plain', buffer: Buffer.from('w') }]);
  await expect(yours.getByRole('listitem').filter({ hasText: 'waited.txt' })).toContainText('Sent', { timeout: 15_000 });
  expect(refusedAt).toHaveLength(1);

  refuse = 3;
  await v.getByTestId('request-picker').setInputFiles([{ name: 'refused.txt', mimeType: 'text/plain', buffer: Buffer.from('r') }]);
  await expect(v.getByRole('alert')).toHaveText('Not sent: Too many files in a short time. Wait a minute and try again.', { timeout: 15_000 });
  expect(refusedAt).toHaveLength(4);
  // Each wait is the server's `retry-after` of 2 s.
  expect(refusedAt[3]! - refusedAt[1]!).toBeGreaterThanOrEqual(3900);
  await v.context().close();
  await cleanUp(page, dir);
});

// #304: an unfinished upload of a visitor: the tus creation of HELD bytes and half of them, through the visitor's own
// session. It holds HELD bytes of the owner's quota (half staged, half reserved).
const HELD = 400_000;
async function unfinished(v: Page, address: string, name: string) {
  await v.goto(address);
  await expect(v.getByText('You have not sent any files yet.')).toBeVisible();
  const token = new URL(address).pathname.split('/')[2]!;
  const tus = { origin: new URL(address).origin, 'tus-resumable': '1.0.0' };
  const c = await v.request.post(`/r/${token}/uploads`, { headers: { ...tus, 'upload-length': String(HELD),
    'upload-metadata': `name ${Buffer.from(name).toString('base64')}` } });
  expect(c.status()).toBe(201);
  const p = await v.request.patch(c.headers().location!, { data: Buffer.alloc(HELD / 2, 1),
    headers: { ...tus, 'upload-offset': '0', 'content-type': 'application/offset+octet-stream' } });
  expect(p.status()).toBe(204);
}

/** The storage page's "uploads in progress" figure. */
async function uploadsFigure(page: Page): Promise<string> {
  await page.goto('/storage');
  const figure = page.locator('.storage-breakdown div').filter({ hasText: /Laufende Uploads|Uploads in progress/ }).locator('dd');
  await expect(figure).toBeVisible();
  return (await figure.textContent())!.trim();
}

test('revoking a request drops a visitor\'s unfinished upload: the uploads figure is back and the owner uploads', async ({ page, browser, baseURL }, info) => {
  const dir = `request-halfway-${tag(info)}`;
  await setup(page, dir);
  const before = await uploadsFigure(page);
  const title = `Halfway ${tag(info)}`;
  const address = await createRequest(page, dir, title);
  // A quota that leaves 100 kB once the visitor's upload holds its bytes: what the home uses now, what the owner's own
  // open uploads still reserve, the visitor's upload and 100 kB (testuser is the admin and sets their own).
  const { csrfToken, id } = await (await page.request.get('/api/v1/me')).json() as { csrfToken: string; id: string };
  const headers = { 'x-csrf-token': csrfToken, origin: new URL(page.url()).origin };
  const used = (await (await page.request.get('/api/v1/storage')).json() as { home: { usage: { total: number } } }).home.usage.total;
  const own = (await (await page.request.get('/api/v1/uploads')).json() as { items: { length: number; offset: number }[] }).items
    .reduce((n, u) => n + u.length - u.offset, 0);
  const setQuota = (quotaBytes: number | null) => page.request.put(`/api/v1/admin/members/${id}/quota`, { headers, data: { quotaBytes } });
  expect((await setQuota(used + own + HELD + 100_000)).status()).toBe(200);
  try {
    const v = await visitor(browser, info, baseURL!);
    await unfinished(v, address, 'half.bin');
    expect(await uploadsFigure(page)).not.toBe(before);

    await openRequests(page);
    const item = page.getByRole('list', { name: /Dateianfragen|File requests/ }).getByRole('listitem').filter({ hasText: title });
    await expect(item).toContainText(/ein unfertiger Upload|one unfinished upload/);
    await item.getByRole('button', { name: new RegExp(`(${escape(title)} widerrufen|Revoke ${escape(title)})`) }).click();
    await expect(item).toContainText(/Widerrufen|Revoked/);
    await expect(item).not.toContainText(/unfertig|unfinished/);
    expect(await uploadsFigure(page)).toBe(before);

    // 300 kB fit only because the visitor's upload no longer holds the quota.
    await page.goto(`/home/${encodeURIComponent(dir)}`);
    await page.getByTestId('upload-input').setInputFiles({ name: 'mine.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(300_000, 2) });
    await expect(page.locator('tbody .name').getByText('mine.bin', { exact: true })).toBeVisible();
    await v.context().close();
  } finally { expect((await setQuota(null)).status()).toBe(200); }
});

test('the owner discards a visitor\'s unfinished uploads and the request stays open', async ({ page, browser, baseURL }, info) => {
  const dir = `request-discard-${tag(info)}`;
  await setup(page, dir);
  const title = `Dropping ${tag(info)}`;
  const address = await createRequest(page, dir, title);
  const v = await visitor(browser, info, baseURL!);
  await unfinished(v, address, 'first.bin');

  await page.reload();
  const item = page.getByRole('list', { name: /Dateianfragen|File requests/ }).getByRole('listitem').filter({ hasText: title });
  await expect(item).toContainText(/ein unfertiger Upload|one unfinished upload/);
  await item.getByRole('button', { name: new RegExp(`(Unfertige Uploads an ${escape(title)} verwerfen|Discard the unfinished uploads to ${escape(title)})`) }).click();
  await expect(item).not.toContainText(/unfertig|unfinished/);
  await expect(item.getByRole('button', { name: /^(Unfertige|Discard the unfinished)/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Neue Dateianfrage|New file request/ })).toBeFocused();
  // Still open: the visitor sends a whole file now.
  await v.reload();
  await v.getByTestId('request-picker').setInputFiles([{ name: 'whole.txt', mimeType: 'text/plain', buffer: Buffer.from('whole') }]);
  await expect(v.getByRole('list', { name: 'Your files' }).getByRole('listitem').filter({ hasText: 'whole.txt' })).toContainText('Sent');
  await v.context().close();
});

// #311: the Files dialog leads to what came in: a name opens the request's folder with that file selected, and
// "Open folder" opens the folder itself.
test('a received file in the Files dialog opens the request\'s folder with it selected', async ({ page, browser, baseURL }, info) => {
  const dir = `request-open-${tag(info)}`;
  await setup(page, dir, { 'Anderes.txt': 'owner only' });
  const title = `Belege ${tag(info)}`;
  const address = await createRequest(page, dir, title);
  const v = await visitor(browser, info, baseURL!);
  await v.goto(address);
  await v.getByTestId('request-picker').setInputFiles([{ name: 'Quittung.txt', mimeType: 'text/plain', buffer: Buffer.from('12,50') }]);
  await expect(v.getByRole('list', { name: 'Your files' }).getByRole('listitem').filter({ hasText: 'Quittung.txt' })).toContainText('Sent');
  await v.context().close();

  const row = (name: string) => page.locator('tbody tr').filter({ has: page.locator('.name').getByText(name, { exact: true }) });
  const showFiles = async () => {
    await page.goto('/requests');
    const item = page.getByRole('list', { name: /Dateianfragen|File requests/ }).getByRole('listitem').filter({ hasText: title });
    await item.getByRole('button', { name: new RegExp(`(Dateien anzeigen, die über ${escape(title)}|Show the files received through ${escape(title)})`) }).click();
    const files = page.getByRole('dialog', { name: new RegExp(escape(title)) });
    await expect(files.getByRole('listitem')).toHaveCount(1);
    return files;
  };

  let files = await showFiles();
  await files.getByRole('link', { name: 'Quittung.txt', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/home/${encodeURIComponent(dir)}\\?select=`));
  await expect(row('Quittung.txt')).toHaveAttribute('aria-selected', 'true');
  await expect(row('Quittung.txt')).toBeFocused();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  files = await showFiles();
  await files.getByRole('link', { name: /^(Ordner öffnen|Open folder)$/ }).click();
  await expect(page).toHaveURL(new RegExp(`/home/${encodeURIComponent(dir)}$`));
  await expect(row('Anderes.txt')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

// files#427: one new file reads as a figure like two, "1 neu" and not "eine neu", in de-du, de-sie and en.
test('#427: a request\'s badge counts one new file as "1 neu" / "1 new" in every locale', async ({ page, browser, baseURL }, info) => {
  const dir = `request427-${tag(info)}`;
  await setup(page, dir);
  const title = `One ${tag(info)}`;
  const address = await createRequest(page, dir, title);
  const v = await visitor(browser, info, baseURL!);
  await v.goto(address);
  await v.getByTestId('request-picker').setInputFiles([{ name: 'beleg.pdf', mimeType: 'application/pdf', buffer: Buffer.from('one') }]);
  await expect(v.getByRole('list', { name: 'Your files' }).getByRole('listitem').filter({ hasText: 'beleg.pdf' })).toContainText('Sent');
  await v.context().close();

  const { csrfToken } = await (await page.request.get('/api/v1/me')).json();
  const headers = { 'x-csrf-token': csrfToken, origin: new URL(page.url()).origin };
  const putLocale = async (locale: 'de-du' | 'de-sie' | 'en' | null) => {
    const r = await page.request.put('/api/v1/settings', { data: { locale, theme: 'system' }, headers });
    expect(r.status(), await r.text()).toBe(200);
  };
  try {
    for (const [locale, want] of [['de-du', '1 neu'], ['de-sie', '1 neu'], ['en', '1 new']] as const) {
      await putLocale(locale);
      await page.goto('/requests');
      const item = page.getByRole('list', { name: /Dateianfragen|File requests/ }).getByRole('listitem').filter({ hasText: title });
      await expect(item.locator('.request-badge'), locale).toHaveText(want);
    }
  } finally {
    await putLocale(null);
  }
});

// files#425: the file limit is a hint under its own field (DESIGN.md "Fields": never in the placeholder), referenced by
// aria-describedby; the size field's hint speaks only about the size.
test('#425: the file limit is a hint under the files field, not a placeholder', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: /Pfad|Path/ })).toBeVisible();
  await openRequests(page);
  await page.getByRole('button', { name: /Neue Dateianfrage|New file request/ }).click();
  const d = page.getByRole('dialog', { name: /Neue Dateianfrage|New file request/ });
  await expect(d).toBeVisible();
  const files = d.getByLabel(/Höchstens so viele Dateien|Maximum number of files/);
  expect(await files.getAttribute('placeholder') ?? '').toBe('');
  const filesHintId = await files.getAttribute('aria-describedby');
  expect(filesHintId).toBeTruthy();
  const filesHint = d.locator(`[id="${filesHintId}"]`);
  await expect(filesHint).toBeVisible();
  await expect(filesHint).toContainText(/1\.000|1,000/);
  // Directly after the input, in the files field.
  expect(await files.evaluate((el) => el.nextElementSibling?.id ?? '')).toBe(filesHintId);
  const size = d.getByLabel(/Höchstens so viel Speicher in MB|Maximum total size in MB/);
  const sizeHintId = await size.getAttribute('aria-describedby');
  expect(sizeHintId).toBeTruthy();
  expect(sizeHintId).not.toBe(filesHintId);
  await expect(d.locator(`[id="${sizeHintId}"]`)).not.toContainText(/1\.000|1,000/);
  await page.keyboard.press('Escape');
  await expect(d).toHaveCount(0);
});

// files#426: on a phone the unlock form's field and "Open" button span the page column (DESIGN.md "Public links": "On
// phone width the page's buttons take the full row and are 44 px high"), not 68 px of 380.
test('#426: on a phone the locked file request page\'s password field and "Open" button take the full row', async ({ page, browser, baseURL }, info) => {
  test.skip(info.project.name !== 'mobile-chrome', 'phone width');
  const dir = `request426-${tag(info)}`;
  await setup(page, dir);
  const headers = await apiHeaders(page);
  const r = await page.request.post('/api/v1/requests', { headers, data: { source: 'home', path: `/${dir}`, label: `Locked ${tag(info)}`, password: 'pw' } });
  expect(r.status(), await r.text()).toBe(201);
  const { token } = await r.json();
  try {
    const v = await visitor(browser, info, baseURL!);
    await v.goto(`/r/${token}`);
    const column = (await v.locator('main section').boundingBox())!;
    const field = (await v.getByLabel('Password').boundingBox())!;
    const open = (await v.getByRole('button', { name: 'Open' }).boundingBox())!;
    expect(field.width, 'password field').toBeGreaterThanOrEqual(0.9 * column.width);
    expect(open.width, 'Open button').toBeGreaterThanOrEqual(0.9 * column.width);
    expect(open.height).toBeGreaterThanOrEqual(44);
    await v.context().close();
  } finally {
    await cleanUp(page, dir);
  }
});

// files#390: in the Files dialog of a request, a received file's facts (pill, size, sender, date) sit on their own muted
// line under the name, indented to the name's text (DESIGN.md "Stacked rows"); the date never wraps back under the icon.
test('#390: a received file\'s date sits under its name, never under the icon, and the dates line up', async ({ page, browser, baseURL }, info) => {
  const dir = `request390-${tag(info)}`;
  await setup(page, dir);
  const title = `Received ${tag(info)}`;
  const headers = await apiHeaders(page);
  const r = await page.request.post('/api/v1/requests', { headers, data: { source: 'home', path: `/${dir}`, label: title, askName: true } });
  expect(r.status(), await r.text()).toBe(201);
  const { token } = await r.json();
  try {
    const v = await visitor(browser, info, baseURL!);
    await v.goto(`/r/${token}`);
    await v.getByLabel('Your name (optional)').fill('Test User');
    // Same content length, so both rows' size reads the same and only the name's length differs.
    const names = ['Rechnung Oktober 2026 für Test User.pdf', 'Beleg.txt'];
    await v.getByTestId('request-picker').setInputFiles(names.map((name) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from('twelve bytes') })));
    const yours = v.getByRole('list', { name: 'Your files' });
    for (const name of names) await expect(yours.getByRole('listitem').filter({ hasText: name })).toContainText('Sent');
    await v.context().close();

    await page.goto('/requests');
    const item = page.getByRole('list', { name: /Dateianfragen|File requests/ }).getByRole('listitem').filter({ hasText: title });
    await item.getByRole('button', { name: new RegExp(`(Dateien anzeigen, die über ${escape(title)}|Show the files received through ${escape(title)})`) }).click();
    const files = page.getByRole('dialog', { name: new RegExp(escape(title)) });
    await expect(files.getByRole('listitem')).toHaveCount(2);
    const dateXs: number[] = [];
    for (const name of names) {
      const row = files.getByRole('listitem').filter({ hasText: name });
      const link = (await row.getByRole('link', { name, exact: true }).boundingBox())!;
      const icon = (await row.locator('.icon-file').boundingBox())!;
      const date = (await row.locator('.share-level').last().boundingBox())!;
      expect(date.x, `${name}: date starts at the name's text`).toBeGreaterThanOrEqual(link.x - 0.5);
      expect(date.x, `${name}: date is not under the icon`).toBeGreaterThanOrEqual(icon.x + icon.width);
      expect(date.y, `${name}: facts on the line under the name`).toBeGreaterThanOrEqual(link.y + link.height - 0.5);
      dateXs.push(date.x);
    }
    expect(Math.abs(dateXs[0] - dateXs[1]), 'the dates line up').toBeLessThanOrEqual(0.5);
  } finally {
    await cleanUp(page, dir);
  }
});

// factory #467 (files#437): /r/ is public on the shard, so the dialog that makes a request link says, before the link
// exists, that anyone who has it can upload any files without signing in; in de-du, de-sie and en, and the create
// button points to it for screen readers.
test('#467: the new file request dialog warns that anyone with the link can upload any files, in every locale', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: /Pfad|Path/ })).toBeVisible();
  const { csrfToken } = await (await page.request.get('/api/v1/me')).json();
  const headers = { 'x-csrf-token': csrfToken, origin: new URL(page.url()).origin };
  const putLocale = async (locale: 'de-du' | 'de-sie' | 'en' | null) => {
    const r = await page.request.put('/api/v1/settings', { data: { locale, theme: 'system' }, headers });
    expect(r.status(), await r.text()).toBe(200);
  };
  const want = {
    'de-du': /^Achtung: Jede Person, die den Link hat, kann ohne Anmeldung beliebige Dateien auf deinen Shard hochladen\..*\bdu\b/,
    'de-sie': /^Achtung: Jede Person, die den Link hat, kann ohne Anmeldung beliebige Dateien auf Ihren Shard hochladen\..*\bSie\b/,
    en: /^Warning: anyone with the link can upload any files to your shard without signing in\./,
  } as const;
  try {
    for (const locale of ['de-du', 'de-sie', 'en'] as const) {
      await putLocale(locale);
      await page.goto('/requests');
      await page.getByRole('button', { name: /Neue Dateianfrage|New file request/ }).click();
      const d = page.getByRole('dialog', { name: /Neue Dateianfrage|New file request/ });
      await expect(d).toBeVisible();
      const warning = d.getByTestId('request-upload-warning');
      await expect(warning, locale).toBeVisible();
      expect((await warning.innerText()).trim(), locale).toMatch(want[locale]);
      const id = await warning.getAttribute('id');
      expect(id).toBeTruthy();
      await expect(d.getByRole('button', { name: /^(Anfrage erstellen|Create request)$/ })).toHaveAttribute('aria-describedby', id!);
      await page.keyboard.press('Escape');
      await expect(d).toHaveCount(0);
    }
  } finally {
    await putLocale(null);
  }
});
