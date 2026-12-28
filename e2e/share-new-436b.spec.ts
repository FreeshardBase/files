import { expect, test, type Browser, type Locator, type Page, type TestInfo } from '@playwright/test';

// factory #498 (files#436 part 1b): "My shares" has one "New share" button. It opens a picker of the folders and files
// of the member's own storage (crumbs like the folder picker, "Cancel" and "Next", "Next" only with a choice); "Next"
// opens the item's share dialog, the same one as the row menu's "Share", and what is made there shows in "My shares"
// once it closes, without a reload. Runs on the cloud server like my-shares.spec.ts; member2 never shares anything
// (share-hint-cards-436.spec.ts relies on that), it only looks and receives.
test.use({ baseURL: `http://127.0.0.1:${process.env.E2E_CLOUD_PORT}` });

const tag = (info: TestInfo) => `${info.project.name}-${info.repeatEachIndex}-${info.retry}`;
const mobile = (info: TestInfo) => info.project.name.startsWith('mobile');
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
type Lang = 'de-du' | 'de-sie' | 'en';
const NEW: Record<Lang, string> = { 'de-du': 'Neue Freigabe', 'de-sie': 'Neue Freigabe', en: 'New share' };
const PICK: Record<Lang, string> = { 'de-du': 'Was möchtest du freigeben?', 'de-sie': 'Was möchten Sie freigeben?', en: 'What do you want to share?' };
const title = (p: Page) => p.getByRole('heading', { level: 1, name: /Meine Freigaben|My shares/ });
const newButton = (p: Page) => p.locator('main').getByRole('button', { name: /^(Neue Freigabe|New share)$/ });
const picker = (p: Page) => p.getByRole('dialog', { name: /Was möchtest du freigeben\?|Was möchten Sie freigeben\?|What do you want to share\?/ });
const next = (d: Locator) => d.getByRole('button', { name: /^(Weiter|Next)$/ });
const cancel = (d: Locator) => d.getByRole('button', { name: /^(Abbrechen|Cancel)$/ });
const openFolder = (d: Locator, name: string) =>
  d.getByRole('button', { name: new RegExp(`^(Ordner „${escape(name)}“ öffnen|Open folder “${escape(name)}”)$`) });
const shareDialog = (p: Page, name: string) =>
  p.getByRole('dialog', { name: new RegExp(`(„${escape(name)}“ freigeben|Share “${escape(name)}”)`) });

async function headersOf(p: Page) {
  const { csrfToken } = await (await p.request.get('/api/v1/me')).json();
  return { 'x-csrf-token': csrfToken, origin: new URL(p.url()).origin };
}
async function signedIn(browser: Browser, info: TestInfo, baseURL: string, login: string, returnTo: string): Promise<Page> {
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = info.project.use;
  const ctx = await browser.newContext({ baseURL, viewport, userAgent, deviceScaleFactor, isMobile, hasTouch });
  const p = await ctx.newPage();
  await p.goto(`/auth/login?login_hint=${login}&returnTo=${encodeURIComponent(returnTo)}`);
  return p;
}
async function home(page: Page) {
  await page.goto('/auth/login?returnTo=%2Fhome');
  await expect(page).toHaveURL(/\/home$/);
}
/** testuser's files, path → content; the upload makes the folders on the way. */
async function put(p: Page, files: Record<string, string>) {
  const headers = await headersOf(p);
  for (const [path, body] of Object.entries(files)) {
    const r = await p.request.put(`/api/v1/sources/home/content?path=${encodeURIComponent(path)}&onCollision=fail`,
      { headers: { ...headers, 'content-type': 'application/octet-stream' }, data: Buffer.from(body) });
    expect(r.status(), await r.text()).toBe(201);
  }
}
async function mine(p: Page) {
  const [l, s] = await Promise.all([p.request.get('/api/v1/links/mine'), p.request.get('/api/v1/shares/outgoing')]);
  return { links: await l.json(), shares: await s.json() };
}
async function openPicker(p: Page) {
  await p.goto('/my-shares');
  await expect(title(p)).toBeVisible();
  await newButton(p).click();
  const d = picker(p);
  await expect(d).toBeVisible();
  return d;
}

test('#436b: "My shares" has exactly one plain "New share" button, empty and filled, in every locale', async ({ browser, baseURL, page }, info) => {
  const p = await signedIn(browser, info, baseURL!, 'member2', '/my-shares');
  await expect(title(p)).toBeVisible();
  const headers = await headersOf(p);
  const putLocale = async (locale: Lang | null) => {
    const r = await p.request.put('/api/v1/settings', { data: { locale, theme: 'system' }, headers });
    expect(r.status(), await r.text()).toBe(200);
  };
  try {
    for (const locale of ['de-du', 'de-sie', 'en'] as const) {
      await putLocale(locale);
      await p.goto('/my-shares');
      await expect(title(p)).toBeVisible();
      await expect(p.getByText(/(Du hast|Sie haben) noch nichts freigegeben|You have not shared anything yet/)).toBeVisible();
      const b = p.locator('main').getByRole('button', { name: NEW[locale], exact: true });
      await expect(b, locale).toHaveCount(1);
      await expect(newButton(p), locale).toHaveCount(1);
      // A plain outline (DESIGN.md "Buttons"): neither the forward action nor a danger one.
      const cls = await b.getAttribute('class');
      expect(cls?.split(/\s+/), locale).toContain('button');
      expect(cls, locale).not.toMatch(/\b(primary|danger)\b/);
      // Under the hint, which keeps its place under the title.
      expect((await b.boundingBox())!.y, locale).toBeGreaterThan((await p.getByTestId('my-shares-hint').boundingBox())!.y);
      await b.click();
      await expect(p.getByRole('dialog', { name: PICK[locale] }), locale).toBeVisible();
      await p.keyboard.press('Escape');
      await expect(p.getByRole('dialog'), locale).toHaveCount(0);
    }
  } finally {
    await putLocale(null);
    await p.context().close();
  }

  // Filled: testuser with a public link still has exactly one.
  await home(page);
  const path = `/btn436b-${tag(info)}/btn-${tag(info)}.txt`;
  await put(page, { [path]: 'b' });
  const l = await page.request.post('/api/v1/links', { headers: await headersOf(page), data: { source: 'home', path, label: `Btn ${tag(info)}` } });
  expect(l.status(), await l.text()).toBe(201);
  await page.goto('/my-shares');
  await expect(page.locator('main').getByRole('listitem').filter({ hasText: `Btn ${tag(info)}` })).toBeVisible();
  await expect(newButton(page)).toHaveCount(1);
});

test('#436b: choose a file in a folder, make a public link, it shows in "My shares" without a reload', async ({ page }, info) => {
  await home(page);
  const dir = `new436b-${tag(info)}`; const name = `report-${tag(info)}.txt`; const label = `New link ${tag(info)}`;
  await put(page, { [`/${dir}/${name}`]: 'report' });
  const d = await openPicker(page);
  await expect(next(d)).toBeDisabled();
  await expect(d.getByRole('radio', { name: dir, exact: true })).toBeVisible();
  await openFolder(d, dir).click();
  await expect(d.getByRole('navigation').getByRole('button', { name: dir, exact: true })).toHaveAttribute('aria-current', 'location');
  await expect(next(d)).toBeDisabled();
  await d.getByRole('radio', { name, exact: true }).check();
  await expect(next(d)).toBeEnabled();
  let navigations = 0;
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) navigations++; });
  await next(d).click();
  await expect(picker(page)).toHaveCount(0);
  const s = shareDialog(page, name);
  await expect(s).toBeVisible();
  await s.getByRole('button', { name: /^(Neuer öffentlicher Link|New public link)$/ }).click();
  const form = s.getByRole('form', { name: /Neuer öffentlicher Link|New public link/ });
  await form.getByLabel(/Bezeichnung|Label/).fill(label);
  await form.getByRole('button', { name: /Link erstellen|Create link/ }).click();
  await expect(form).toHaveCount(0);
  await expect(s.getByRole('list', { name: /Öffentliche Links|Public links/ })).toContainText(label);
  await s.getByRole('button', { name: /^(Schließen|Close)$/ }).last().click();
  await expect(s).toHaveCount(0);
  const links = page.locator('main').getByRole('list', { name: /Öffentliche Links|Public links/ });
  const row = links.getByRole('listitem').filter({ hasText: label });
  await expect(row).toBeVisible();
  await expect(row).toContainText(name);
  expect(navigations, 'no reload since the picker opened').toBe(0);
  await expect(newButton(page)).toBeFocused();
});

test('#436b: choose a folder and share it with a member, it shows under "Shared with members"', async ({ page, browser, baseURL }, info) => {
  // The member picker offers members who have signed in once.
  await (await signedIn(browser, info, baseURL!, 'member2', '/')).context().close();
  await home(page);
  const dir = `member436b-${tag(info)}`;
  await put(page, { [`/${dir}/plan.txt`]: 'plan' });
  const d = await openPicker(page);
  await d.getByRole('radio', { name: dir, exact: true }).check();
  await next(d).click();
  const s = shareDialog(page, dir);
  await expect(s).toBeVisible();
  const member = s.getByRole('combobox', { name: /Mitglied|Member/ });
  await member.fill('Second');
  await s.getByRole('option', { name: /Second Member/ }).click();
  await expect(member).toHaveValue('Second Member');
  await s.locator('.share-submit').click();
  await expect(s.getByRole('button', { name: /(Zugriff für|Remove access for) Second Member/ })).toBeVisible();
  await s.getByRole('button', { name: /^(Schließen|Close)$/ }).last().click();
  await expect(s).toHaveCount(0);
  const shares = page.locator('main').getByRole('list', { name: /Für Mitglieder freigegeben|Shared with members/ });
  await expect(shares.getByRole('listitem').filter({ hasText: dir })).toContainText(/Second Member/);
});

test('#436b: Cancel and Esc in the picker make nothing, the page stays and the button has the focus', async ({ page }, info) => {
  await home(page);
  const dir = `cancel436b-${tag(info)}`;
  await put(page, { [`/${dir}/x.txt`]: 'x' });
  const before = await mine(page);
  for (const how of ['cancel', 'escape'] as const) {
    const d = await openPicker(page);
    const rowsBefore = await page.locator('main li').count();
    await d.getByRole('radio', { name: dir, exact: true }).check();
    await expect(next(d)).toBeEnabled();
    if (how === 'cancel') await cancel(d).click(); else await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog'), how).toHaveCount(0);
    await expect(newButton(page), how).toBeFocused();
    expect(await page.locator('main li').count(), how).toBe(rowsBefore);
  }
  expect(await mine(page)).toEqual(before);
});

test('#436b: the picker lists what the tree shows; the folder shown is no choice, and moving clears the choice', async ({ page }, info) => {
  await home(page);
  const dir = `pick436b-${tag(info)}`;
  await put(page, { [`/${dir}/inner/deep.txt`]: 'd', [`/${dir}/top.txt`]: 't' });
  const d = await openPicker(page);
  // The root: the folder, never the internal .files (trash, versions) and never the root itself.
  await expect(d.getByRole('radio', { name: dir, exact: true })).toBeVisible();
  await expect(d.getByText('.files', { exact: true })).toHaveCount(0);
  await expect(d.getByRole('radio', { name: /^(Mein Speicher|My storage)$/ })).toHaveCount(0);
  await d.getByRole('radio', { name: dir, exact: true }).check();
  await expect(next(d)).toBeEnabled();
  await openFolder(d, dir).click();
  await expect(next(d), 'moving clears the choice').toBeDisabled();
  await expect(d.getByRole('radio', { name: dir, exact: true }), 'the folder shown').toHaveCount(0);
  // Folders first, then files; nothing chosen.
  const options = d.getByRole('radio');
  await expect(options).toHaveCount(2);
  expect(await options.evaluateAll((els) => els.map((e) => (e as HTMLInputElement).labels?.[0]?.innerText.trim()))).toEqual(['inner', 'top.txt']);
  await expect(d.getByRole('radio', { checked: true })).toHaveCount(0);
  // Back up by the crumb: the choice is cleared again, the folder is a choice again.
  await d.getByRole('radio', { name: 'top.txt', exact: true }).check();
  await d.getByRole('navigation').getByRole('button', { name: /^(Mein Speicher|My storage)$/ }).click();
  await expect(next(d)).toBeDisabled();
  await expect(d.getByRole('radio', { name: dir, exact: true })).toBeVisible();
});

test('#436b: on a phone the button, the rows and the actions are 44 px, and the picker does not scroll sideways', async ({ page }, info) => {
  test.skip(!mobile(info), 'phone width only');
  await home(page);
  const dir = `phone436b-${tag(info)}-with-a-rather-long-folder-name-that-has-to-wrap-inside-the-sheet`;
  await put(page, { [`/${dir}/a.txt`]: 'a' });
  await page.goto('/my-shares');
  await expect(title(page)).toBeVisible();
  expect((await newButton(page).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await newButton(page).click();
  const d = picker(page);
  await expect(d).toBeVisible();
  const radio = d.getByRole('radio', { name: dir, exact: true });
  // `has` is queried inside each label, so it must not start at the dialog again.
  const row = d.locator('label', { has: page.getByRole('radio', { name: dir, exact: true }) });
  expect((await row.boundingBox())!.height, 'row').toBeGreaterThanOrEqual(44);
  const open = await openFolder(d, dir).boundingBox();
  expect(open!.height, 'open folder').toBeGreaterThanOrEqual(44);
  expect(open!.width, 'open folder').toBeGreaterThanOrEqual(44);
  await row.click();
  await expect(radio).toBeChecked();
  for (const b of [next(d), cancel(d)]) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  const [sw, cw] = await d.evaluate((e) => [e.scrollWidth, e.clientWidth]);
  expect(sw).toBeLessThanOrEqual(cw);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
