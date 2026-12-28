import { expect, test, type Browser, type Locator, type Page, type TestInfo } from '@playwright/test';

// factory #515 (files#448): "My shares" shows every entry of both sections ("Public links", "Shared with members") as
// a card of its own, like the link cards of the share dialog (files#436): a hairline all round, the tile radius, a gap
// between cards, no shadow, no fill, no rule between entries. Everything a row had stays inside its card, the tab
// order stays the DOM order, and on a 390 px phone the cards take the content width without a horizontal scroll.
// Other lists on .fs-entry-list (here the share dialog's member rows) keep their hairline rows. Runs on the cloud
// server like my-shares.spec.ts; earlier tests leave their own entries behind, so this test finds its own by name.
test.use({ baseURL: `http://127.0.0.1:${process.env.E2E_CLOUD_PORT}` });

const tag = (info: TestInfo) => `${info.project.name}-${info.repeatEachIndex}-${info.retry}`;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const nav = (p: Page) => p.getByRole('navigation', { name: /Orte|Places/ });
const title = (p: Page) => p.getByRole('heading', { level: 1, name: /Meine Freigaben|My shares/ });
const linkList = (p: Page) => p.locator('main').getByRole('list', { name: /Öffentliche Links|Public links/ });
const shareList = (p: Page) => p.locator('main').getByRole('list', { name: /Für Mitglieder freigegeben|Shared with members/ });
/** The entry of `list` whose item link opens `name`. */
const rowOf = (list: Locator, name: string) => list.getByRole('listitem')
  .filter({ has: list.page().getByRole('link', { name: new RegExp(`^(${escape(name)} öffnen|Open ${escape(name)})$`) }) });

type Box = { x: number; y: number; width: number; height: number };
const box = async (l: Locator) => (await l.boundingBox())!;
const inside = (outer: Box, inner: Box) =>
  inner.x >= outer.x - 0.5 && inner.y >= outer.y - 0.5 && inner.x + inner.width <= outer.x + outer.width + 0.5
  && inner.y + inner.height <= outer.y + outer.height + 0.5;
const look = (l: Locator) => l.evaluate((e) => {
  const s = getComputedStyle(e);
  return {
    borders: [s.borderTopWidth, s.borderRightWidth, s.borderBottomWidth, s.borderLeftWidth].map(parseFloat),
    radius: parseFloat(s.borderTopLeftRadius), shadow: s.boxShadow, fill: s.backgroundColor,
  };
});

/** testuser's files `/<dir>/<name>` (one per name), the request headers and the member's id. */
async function setUp(page: Page, browser: Browser, baseURL: string, dir: string, names: string[]) {
  // The member is known to the shard once they have signed in.
  const ctx = await browser.newContext({ baseURL });
  const m = await ctx.newPage();
  await m.goto('/auth/login?login_hint=member&returnTo=%2F');
  await expect(nav(m)).toBeAttached();
  await ctx.close();
  await page.goto('/auth/login?returnTo=%2Fhome');
  await expect(page).toHaveURL(/\/home$/);
  const { csrfToken } = await (await page.request.get('/api/v1/me')).json();
  const headers = { 'x-csrf-token': csrfToken, origin: new URL(page.url()).origin };
  for (const name of names) {
    const r = await page.request.put(`/api/v1/sources/home/content?path=${encodeURIComponent(`/${dir}/${name}`)}&onCollision=fail`,
      { headers: { ...headers, 'content-type': 'application/octet-stream' }, data: Buffer.from('report') });
    expect(r.status(), await r.text()).toBe(201);
  }
  const grantee = ((await (await page.request.get('/api/v1/members')).json()).items as { id: string; displayName: string }[])
    .find((x) => x.displayName === 'Test Member')!.id;
  return { headers, grantee };
}

/** Every entry of `list` is a card, consecutive cards have a gap, no rule sits in the list. */
async function expectCards(list: Locator, what: string) {
  const items = list.getByRole('listitem');
  const n = await items.count();
  expect(n, `${what}: entries`).toBeGreaterThanOrEqual(2);
  expect(await list.locator('hr').count(), `${what}: no rule in the list`).toBe(0);
  let prev: Box | null = null;
  for (let i = 0; i < n; i++) {
    const card = items.nth(i);
    const s = await look(card);
    s.borders.forEach((w, k) => expect(w, `${what} ${i}: border ${['top', 'right', 'bottom', 'left'][k]}`).toBeGreaterThan(0));
    expect(s.radius, `${what} ${i}: radius`).toBeGreaterThan(0);
    expect(s.shadow, `${what} ${i}: no shadow`).toBe('none');
    expect(s.fill, `${what} ${i}: no fill`).toBe('rgba(0, 0, 0, 0)');
    const b = await box(card);
    if (prev) expect(b.y - (prev.y + prev.height), `${what}: gap above card ${i}`).toBeGreaterThan(0);
    prev = b;
  }
}

test('#448: every entry of both sections of "My shares" is a card that holds all its parts', async ({ page, browser, baseURL }, info) => {
  if (info.project.name === 'mobile-chrome') await page.setViewportSize({ width: 390, height: 844 });
  const dir = `cards448-${tag(info)}`;
  const names = [`a-${tag(info)}.txt`, `b-${tag(info)}.txt`];
  const { headers, grantee } = await setUp(page, browser, baseURL!, dir, names);
  for (const name of names) {
    const path = `/${dir}/${name}`;
    const l = await page.request.post('/api/v1/links', { headers, data: { source: 'home', path, label: `Link ${name}`, maxDownloads: 3 } });
    expect(l.status(), await l.text()).toBe(201);
    const s = await page.request.post('/api/v1/shares', { headers, data: { source: 'home', path, grantee, access: 'read' } });
    expect(s.status(), await s.text()).toBe(201);
  }
  await page.goto('/my-shares');
  await expect(title(page)).toBeVisible();
  for (const name of names) {
    await expect(rowOf(linkList(page), name)).toBeVisible();
    await expect(rowOf(shareList(page), name)).toBeVisible();
  }
  await expectCards(linkList(page), 'public links');
  await expectCards(shareList(page), 'member shares');

  for (const name of names) {
    // A link card: item link, location, label, facts, address, Copy, Edit, Revoke, all inside the card.
    const link = rowOf(linkList(page), name);
    const lb = await box(link);
    const linkParts = [
      link.getByRole('link', { name: new RegExp(escape(name)) }),
      link.locator('.mine-where'),
      link.getByText(`Link ${name}`, { exact: true }),
      link.locator('.share-level'),
      link.getByRole('textbox'),
      link.getByRole('button', { name: /kopieren|Copy/i }),
      link.getByRole('button', { name: /bearbeiten|Edit/i }),
      link.getByRole('button', { name: /widerrufen|Revoke/i }),
    ];
    for (const [k, part] of linkParts.entries()) {
      await expect(part, `link ${name} part ${k}`).toBeVisible();
      expect(inside(lb, await box(part)), `link ${name}: part ${k} inside its card`).toBe(true);
    }
    // A share card: item link, location, member, access pill, Remove access, all inside the card.
    const share = rowOf(shareList(page), name);
    const sb = await box(share);
    const shareParts = [
      share.getByRole('link', { name: new RegExp(escape(name)) }),
      share.locator('.mine-where'),
      share.getByText('Test Member', { exact: true }),
      share.locator('.fs-pill'),
      share.getByRole('button'),
    ];
    for (const [k, part] of shareParts.entries()) {
      await expect(part, `share ${name} part ${k}`).toBeVisible();
      expect(inside(sb, await box(part)), `share ${name}: part ${k} inside its card`).toBe(true);
    }
  }

  // Full content width, no horizontal scroll (phone: 390 × 844).
  for (const list of [linkList(page), shareList(page)]) {
    const lw = (await box(list)).width;
    for (const name of names) expect((await box(rowOf(list, name))).width, 'card takes the content width').toBeGreaterThan(lw - 1);
  }
  const [scroll, client] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  expect(scroll, 'no horizontal scroll').toBeLessThanOrEqual(client);

  // Keyboard: Tab goes through a card in DOM order, from the item link to its last button.
  for (const card of [rowOf(linkList(page), names[0]), rowOf(shareList(page), names[0])]) {
    const want = await card.locator('a, input, button').evaluateAll((els) => els.map((e) => e.outerHTML));
    expect(want.length, 'item link and the actions').toBeGreaterThanOrEqual(2);
    await card.getByRole('link').focus();
    for (let i = 1; i < want.length; i++) {
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => document.activeElement!.outerHTML), `tab stop ${i}`).toBe(want[i]);
    }
  }
});

// Guard, without the tag (green without the fix as well): the card rule belongs to "My shares" alone; the share
// dialog's member rows, which also sit on .fs-entry-list, keep their hairline rows.
test('the share dialog keeps hairline rows for its member shares (factory #515)', async ({ page, browser, baseURL }, info) => {
  const dir = `rows448-${tag(info)}`; const name = `rows-${tag(info)}.txt`;
  const { headers, grantee } = await setUp(page, browser, baseURL!, dir, [name]);
  const s = await page.request.post('/api/v1/shares', { headers, data: { source: 'home', path: `/${dir}/${name}`, grantee, access: 'read' } });
  expect(s.status(), await s.text()).toBe(201);
  await page.goto(`/home/${dir}`);
  const fileRow = page.locator('tbody tr', { has: page.locator('.name').getByText(name, { exact: true }) });
  await fileRow.getByRole('button', { name: new RegExp(`(Aktionen für|Actions for) ${escape(name)}`) }).click();
  await page.getByRole('menu').getByRole('menuitem', { name: /^(Freigeben|Share)$/ }).click();
  const d = page.getByRole('dialog', { name: /freigeben|Share/ });
  const row = d.getByRole('listitem').filter({ hasText: 'Test Member' });
  await expect(row).toBeVisible();
  const st = await look(row);
  expect([st.borders[0], st.borders[1], st.borders[3], st.radius]).toEqual([0, 0, 0, 0]);
});
