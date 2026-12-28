import { expect, test, type Page, type TestInfo } from '@playwright/test';

// files#446 (factory #513): the page was about half a line higher than the window, so beside the scrollbar of the
// shortcuts list a page scrollbar showed, and the last entry of the list stayed cut off.
// Rule (PO 2026-12-25): content that fits the window gives no page scrollbar (scrollHeight <= innerHeight); taller
// content (a long folder, the settings at 720 px) reaches no further than the bottom of the main area's last element
// (with its bottom margin) plus the main area's bottom padding: the page keeps scrolling long folders (virtual.ts
// follows the page scroll).
// The #446 tests measure the desktop layout and the pinned list (desktop-chrome only). The regression checks at the
// end (phone width, long folder) hold without the fix as well and therefore carry no "#446" tag (MUTATION=no-fix-446
// expects every #446 test red). Both projects share one server and one "testuser"; every test works in its own folder.

const tag = (info: TestInfo) => info.project.name + '-' + info.repeatEachIndex + '-' + info.retry;
const pinned = (page: Page) => page.getByRole('complementary', { name: /^(Tastenkürzel|Keyboard shortcuts)$/ });
const help = (page: Page) => page.getByRole('dialog', { name: /^(Tastenkürzel|Keyboard shortcuts)$/ });
const helpButton = (page: Page) => page.getByRole('banner').getByRole('button', { name: /^(Tastenkürzel|Keyboard shortcuts)$/ });
const places = (page: Page) => page.getByRole('navigation', { name: /Orte|Places/ });
const fileRow = (page: Page, name: string) => page.locator('tbody tr', { has: page.locator('.name').getByText(name, { exact: true }) });

async function headers(page: Page) {
  const me = await (await page.request.get('/api/v1/me')).json() as { csrfToken: string };
  return { 'x-csrf-token': me.csrfToken, origin: new URL(page.url()).origin };
}
async function put(page: Page, url: string, data: unknown) {
  const r = await page.request.put(url, { data, headers: await headers(page) });
  expect(r.status(), await r.text()).toBe(200);
}
/** A folder of the home with `files` small files in it. */
async function folder(page: Page, info: TestInfo, prefix: string, files: number): Promise<string> {
  const h = await headers(page);
  const dir = '/' + prefix + '-' + tag(info);
  const r = await page.request.post('/api/v1/sources/home/mkdir', { data: { path: dir }, headers: h });
  expect([201, 409]).toContain(r.status());
  for (let i = 1; i <= files; i++) {
    const name = 'file-' + String(i).padStart(3, '0') + '.txt';
    const w = await page.request.put('/api/v1/sources/home/content?path=' + encodeURIComponent(dir + '/' + name) + '&onCollision=replace', {
      data: Buffer.from(name), headers: { ...h, 'content-type': 'application/octet-stream' } });
    expect(w.status(), await w.text()).toBeLessThan(300);
  }
  return dir;
}

/**
 * The page height against the rule above, measured at the top of the page. `culprits` names the deepest elements
 * whose bottom lies below the allowed height (the cause when the check fails).
 */
async function pageHeight(page: Page) {
  return page.evaluate(() => {
    window.scrollTo(0, 0);
    const main = document.querySelector('#main') as HTMLElement;
    const last = main.lastElementChild as HTMLElement | null;
    const pad = parseFloat(getComputedStyle(main).paddingBottom);
    // The bottom margin of the last element counts as content, also where it collapses through its parents (the
    // settings' last section): main is a flex item, so such a margin lengthens main without being an overhang.
    let margin = 0;
    for (let el = last; el; el = el.lastElementChild as HTMLElement | null) {
      const cs = getComputedStyle(el);
      margin = Math.max(margin, parseFloat(cs.marginBottom));
      if (cs.display !== 'block' || parseFloat(cs.paddingBottom) > 0 || parseFloat(cs.borderBottomWidth) > 0 || cs.overflow !== 'visible') break;
    }
    const contentBottom = Math.ceil((last ? last.getBoundingClientRect().bottom + margin : main.getBoundingClientRect().top) + pad);
    const limit = Math.max(window.innerHeight, contentBottom);
    const name = (el: Element) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '')
      + (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).join('.') : '');
    const below = [...document.body.querySelectorAll('*')]
      .filter((el) => el.getBoundingClientRect().height > 0 && el.getBoundingClientRect().bottom > limit + 0.5);
    const culprits = below.filter((el) => !below.some((o) => o !== el && el.contains(o)))
      .slice(0, 8).map((el) => name(el) + ' (' + name(el.parentElement!) + ') bottom=' + Math.round(el.getBoundingClientRect().bottom));
    return { scrollHeight: document.documentElement.scrollHeight, innerHeight: window.innerHeight, contentBottom, limit, culprits };
  });
}
async function expectNoOverhang(page: Page, where: string, fits: boolean) {
  // Layout settles after fonts and the last fetch; the check holds once it has settled.
  await page.evaluate(() => document.fonts.ready);
  await expect.poll(async () => {
    const h = await pageHeight(page);
    return h.scrollHeight <= h.limit ? 'ok' : JSON.stringify(h);
  }, { message: where, timeout: 5000 }).toBe('ok');
  if (fits) {
    const h = await pageHeight(page);
    expect(h.contentBottom, where + ': content fits the window').toBeLessThanOrEqual(h.innerHeight);
    expect(h.scrollHeight, where + ': no page scrollbar').toBeLessThanOrEqual(h.innerHeight);
  }
}

/**
 * Scrolls every scroll container around the list's last row to its end, the page itself staying at its top (the user
 * scrolls the list, not the page), then returns the row's bottom and the bottom of what is visible of it (its clipping
 * ancestors and the window).
 */
async function lastRowAtEnd(page: Page, list: 'dialog' | 'pinned') {
  const root = list === 'dialog' ? help(page) : pinned(page);
  const row = root.locator('table.shortcuts tbody tr').last();
  await expect(row).toBeAttached();
  return row.evaluate((tr) => {
    const scrollers: HTMLElement[] = [];
    for (let el = tr.parentElement; el && el !== document.body; el = el.parentElement) {
      if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(el).overflowY)) scrollers.push(el);
    }
    window.scrollTo(0, 0);
    for (const el of scrollers) el.scrollTop = el.scrollHeight;
    let visible = window.innerHeight;
    for (const el of scrollers) visible = Math.min(visible, el.getBoundingClientRect().bottom);
    return { bottom: tr.getBoundingClientRect().bottom, visible, scrollers: scrollers.map((el) => el.tagName.toLowerCase() + '.' + el.className) };
  });
}
async function pin(page: Page) {
  if (await pinned(page).count() === 0) {
    await helpButton(page).click();
    await help(page).getByRole('button', { name: 'Pin', exact: true }).click();
  }
  await expect(pinned(page)).toBeVisible();
}

let settingsBefore: Record<string, unknown> = {};
test.beforeEach(async ({ page }) => {
  await page.goto('/home');
  // The session comes with the first page load; API calls before the app stands race it (CSRF/sign-in errors).
  await expect(places(page)).toBeAttached();
  const s = await page.request.get('/api/v1/settings');
  expect(s.status(), await s.text()).toBe(200);
  settingsBefore = await s.json() as Record<string, unknown>;
  await put(page, '/api/v1/settings', { ...settingsBefore, locale: 'en' });
});
test.afterEach(async ({ page }) => {
  await page.evaluate(() => localStorage.removeItem('files.shortcutsPinned'));
  await put(page, '/api/v1/settings/layout', { dualPane: false, tabs: false });
  await put(page, '/api/v1/settings', settingsBefore);
});

test('#446: the page is no higher than the window (or its content) in My storage, Favourites, My shares, Settings and with the shortcuts list', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop-chrome', 'measures the desktop layout and the pinned list');
  const dir = await folder(page, info, 'pageheight-small', 2);
  for (const [width, height] of [[1280, 720], [1920, 1080]]) {
    await page.setViewportSize({ width, height });
    const at = (view: string) => width + 'x' + height + ' ' + view;
    await page.goto('/home' + dir);
    await expect(fileRow(page, 'file-002.txt')).toBeVisible();
    await expectNoOverhang(page, at('My storage'), true);

    // Other specs may add favourites and shares to the shared testuser: only the content rule is safe here.
    await page.goto('/favourites');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectNoOverhang(page, at('Favourites'), false);

    await page.goto('/my-shares');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectNoOverhang(page, at('My shares'), false);

    // [Annahme] Since files#441 the settings may be higher than 720 px; then only the content rule applies.
    await page.goto('/settings');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectNoOverhang(page, at('Settings'), false);

    await page.goto('/home' + dir);
    await expect(fileRow(page, 'file-002.txt')).toBeVisible();
    await helpButton(page).click();
    await expect(help(page)).toBeVisible();
    await expectNoOverhang(page, at('shortcuts dialog'), true);
    await page.keyboard.press('Escape');
    await expect(help(page)).toHaveCount(0);
  }
  // Pinned (only with room for the 960 px column beside it): in a low and in a high window.
  for (const [width, height] of [[1920, 720], [1920, 1080]]) {
    await page.setViewportSize({ width, height });
    await page.goto('/home' + dir);
    await expect(fileRow(page, 'file-002.txt')).toBeVisible();
    await pin(page);
    await expectNoOverhang(page, width + 'x' + height + ' pinned shortcuts list', true);
  }
});

test('#446: scrolled to its end, the last entry of the shortcuts list is fully visible, as a dialog and pinned', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop-chrome', 'needs a wide window for the pinned list');
  const dir = await folder(page, info, 'pageheight-list', 2);
  for (const [width, height] of [[1280, 720], [1920, 1080], [1280, 500]]) {
    await page.setViewportSize({ width, height });
    await page.goto('/home' + dir);
    await expect(fileRow(page, 'file-002.txt')).toBeVisible();
    await helpButton(page).click();
    await expect(help(page)).toBeVisible();
    const r = await lastRowAtEnd(page, 'dialog');
    expect(r.bottom, width + 'x' + height + ' dialog: ' + JSON.stringify(r)).toBeLessThanOrEqual(r.visible + 0.5);
    await page.keyboard.press('Escape');
    await expect(help(page)).toHaveCount(0);
  }
  for (const [width, height] of [[1920, 720], [1920, 1080]]) {
    await page.setViewportSize({ width, height });
    await page.goto('/home' + dir);
    await expect(fileRow(page, 'file-002.txt')).toBeVisible();
    await pin(page);
    const r = await lastRowAtEnd(page, 'pinned');
    expect(r.bottom, width + 'x' + height + ' pinned: ' + JSON.stringify(r)).toBeLessThanOrEqual(r.visible + 0.5);
  }
});

// Regression checks of files 446 (green without the fix too, hence without the tag).
test('files 446 regression: at phone width no horizontal overflow and a long folder still scrolls', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const dir = await folder(page, info, 'pageheight-phone', 40);
  for (const view of ['/home' + dir, '/settings', '/favourites', '/my-shares']) {
    await page.goto(view);
    await expect(page.locator('#main')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const w = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
    expect(w.scrollWidth, view + ': ' + JSON.stringify(w)).toBeLessThanOrEqual(w.innerWidth);
  }
  await page.goto('/home' + dir);
  await expect(page.getByText('file-001.txt', { exact: true }).first()).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
});

// Runs in both projects: a skip in mobile-chrome would count as one more upstream skip there.
test('files 446 regression: on the desktop a folder higher than the window scrolls the page', async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const dir = await folder(page, info, 'pageheight-long', 40);
  await page.goto('/home' + dir);
  await expect(fileRow(page, 'file-001.txt')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeGreaterThan(720);
  await page.mouse.move(640, 400);
  await page.mouse.wheel(0, 3000);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await expect(fileRow(page, 'file-040.txt')).toBeInViewport();
});
