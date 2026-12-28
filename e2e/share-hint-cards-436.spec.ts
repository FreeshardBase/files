import { expect, test, type Browser, type Locator, type Page, type TestInfo } from '@playwright/test';

// factory #473 (files#436): "My shares" says where shares and public links are made (the item's menu, "Freigeben" /
// "Share"), whether the page is empty or not; in the share dialog every public link is its own card (hairline all
// round, tile radius, a gap between cards); since files#448 (factory #515) the entries of "My shares" are such cards
// too (my-shares-cards-448.spec.ts). Runs on the cloud server like my-shares.spec.ts, where member2 never shares
// anything. Desktop and phone width.
test.use({ baseURL: `http://127.0.0.1:${process.env.E2E_CLOUD_PORT}` });

const tag = (info: TestInfo) => `${info.project.name}-${info.repeatEachIndex}-${info.retry}`;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const title = (p: Page) => p.getByRole('heading', { level: 1, name: /Meine Freigaben|My shares/ });
const hint = (p: Page) => p.getByTestId('my-shares-hint');
type Lang = 'de-du' | 'de-sie' | 'en';
// The hint names the menu entry exactly as the menu does (actions.share); German says "Freigeben", never "Teilen" (#246).
const WANT: Record<Lang, { re: RegExp; action: string }> = {
  'de-du': { re: /^Freigaben und öffentliche Links legst du an der Datei oder dem Ordner an: .*⋮.*Rechtsklick.*lange drücken/, action: 'Freigeben' },
  'de-sie': { re: /^Freigaben und öffentliche Links legen Sie an der Datei oder dem Ordner an: .*⋮.*Rechtsklick.*lange drücken/, action: 'Freigeben' },
  en: { re: /^Shares with members and public links are made on the file or folder: .*⋮.*right-click.*long-press/, action: 'Share' },
};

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
/** testuser's file `/<dir>/<name>` with one public link per label. */
async function fileWithLinks(p: Page, dir: string, name: string, labels: string[]) {
  const headers = await headersOf(p);
  const path = `/${dir}/${name}`;
  const put = await p.request.put(`/api/v1/sources/home/content?path=${encodeURIComponent(path)}&onCollision=fail`,
    { headers: { ...headers, 'content-type': 'application/octet-stream' }, data: Buffer.from('report') });
  expect(put.status(), await put.text()).toBe(201);
  for (const label of labels) {
    const l = await p.request.post('/api/v1/links', { headers, data: { source: 'home', path, label, maxDownloads: 3 } });
    expect(l.status(), await l.text()).toBe(201);
  }
}
const box = async (l: Locator) => (await l.boundingBox())!;
const inside = (outer: { x: number; y: number; width: number; height: number }, inner: typeof outer) =>
  inner.x >= outer.x - 0.5 && inner.y >= outer.y - 0.5 && inner.x + inner.width <= outer.x + outer.width + 0.5
  && inner.y + inner.height <= outer.y + outer.height + 0.5;
const frame = (l: Locator) => l.evaluate((e) => {
  const s = getComputedStyle(e);
  return [s.borderTopWidth, s.borderRightWidth, s.borderBottomWidth, s.borderLeftWidth, s.borderTopLeftRadius].map(parseFloat);
});

test('#436: "My shares" of a member who has shared nothing says where shares are made, in every locale', async ({ browser, baseURL }, info) => {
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
      await expect(hint(p), locale).toBeVisible();
      const text = (await hint(p).innerText()).trim();
      expect(text, locale).toMatch(WANT[locale].re);
      expect(text, locale).toContain(locale === 'en' ? `“${WANT[locale].action}”` : `„${WANT[locale].action}“`);
      if (locale !== 'en') expect(text, locale).not.toMatch(/teilen/i);
      // The empty sentence stays, under the hint.
      const empty = p.getByText(/(Du hast|Sie haben) noch nichts freigegeben|You have not shared anything yet/);
      await expect(empty, locale).toBeVisible();
      expect((await box(hint(p))).y, locale).toBeLessThan((await box(empty)).y);
    }
  } finally {
    await putLocale(null);
    await p.context().close();
  }
});

test('#436: "My shares" with a link still says where shares are made, and its rows are cards (#448)', async ({ page }, info) => {
  await page.goto('/auth/login?returnTo=%2Fhome');
  await expect(page).toHaveURL(/\/home$/);
  const dir = `hint436-${tag(info)}`; const name = `hint-${tag(info)}.txt`;
  await fileWithLinks(page, dir, name, [`Hint link ${tag(info)}`]);
  await page.goto('/my-shares');
  await expect(title(page)).toBeVisible();
  await expect(hint(page)).toBeVisible();
  await expect(hint(page)).toContainText(/⋮/);
  const list = page.locator('main').getByRole('list', { name: /Öffentliche Links|Public links/ });
  const row = list.getByRole('listitem').filter({ hasText: `Hint link ${tag(info)}` });
  await expect(row).toBeVisible();
  // Max (files#448): a "My shares" entry is a card like the dialog's, hairline all round and the tile radius.
  const [top, right, bottom, left, radius] = await frame(row);
  for (const [side, w] of Object.entries({ top, right, bottom, left })) expect(w, `row border-${side}`).toBeGreaterThan(0);
  expect(radius, 'row radius').toBeGreaterThan(0);
});

test('#436: in the share dialog every public link is a card of its own', async ({ page }, info) => {
  await page.goto('/auth/login?returnTo=%2Fhome');
  await expect(page).toHaveURL(/\/home$/);
  const dir = `cards436-${tag(info)}`; const name = `cards-${tag(info)}.txt`;
  const labels = [`First ${tag(info)}`, `Second ${tag(info)}`];
  await fileWithLinks(page, dir, name, labels);
  await page.goto(`/home/${dir}`);
  const fileRow = page.locator('tbody tr', { has: page.locator('.name').getByText(name, { exact: true }) });
  await fileRow.getByRole('button', { name: new RegExp(`(Aktionen für|Actions for) ${escape(name)}`) }).click();
  await page.getByRole('menu').getByRole('menuitem', { name: /^(Freigeben|Share)$/ }).click();
  const d = page.getByRole('dialog', { name: /freigeben|Share/ });
  await expect(d).toBeVisible();
  const cards = d.getByRole('list', { name: /Öffentliche Links|Public links/ }).getByRole('listitem');
  await expect(cards).toHaveCount(2);
  const boxes = [];
  for (let i = 0; i < 2; i++) {
    const card = cards.nth(i);
    await expect(card).toContainText(labels[i]);
    const [top, right, bottom, left, radius] = await frame(card);
    for (const [side, w] of Object.entries({ top, right, bottom, left })) expect(w, `card ${i} border-${side}`).toBeGreaterThan(0);
    expect(radius, `card ${i} radius`).toBeGreaterThan(0);
    const b = await box(card);
    expect(inside(b, await box(card.getByRole('textbox'))), `card ${i}: address inside`).toBe(true);
    expect(inside(b, await box(card.getByRole('button', { name: /widerrufen|Revoke/ }))), `card ${i}: revoke inside`).toBe(true);
    boxes.push(b);
  }
  expect(boxes[1].y - (boxes[0].y + boxes[0].height), 'gap between the cards').toBeGreaterThan(0);
});
