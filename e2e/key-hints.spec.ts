import { expect, test, type Page, type TestInfo } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

// files#433 (factory #477): holding Alt alone shows the key of the shortcuts list on each visible button that key
// triggers directly (no new keys), and the list can be pinned as a sidebar on the right while the 960 px page column
// still fits beside it. A keyboard and a wide window: desktop-chrome only. Both projects share one server and one
// "testuser"; every test works in its own folder and puts language and layout back afterwards.

const tag = (info: TestInfo) => info.project.name + '-' + info.repeatEachIndex + '-' + info.retry;
const row = (page: Page, name: string) =>
  page.locator('tbody tr', { has: page.locator('.name').getByText(name, { exact: true }) });
const badges = (page: Page) => page.locator('.key-hint:visible');
const pinned = (page: Page) => page.getByRole('complementary', { name: /^(Tastenkürzel|Keyboard shortcuts)$/ });
const help = (page: Page) => page.getByRole('dialog', { name: /^(Tastenkürzel|Keyboard shortcuts)$/ });
const helpButton = (page: Page) => page.getByRole('banner').getByRole('button', { name: /^(Tastenkürzel|Keyboard shortcuts)$/ });
// The keys as the shortcuts list names them in English.
const KEYS: Record<string, string> = {
  newFolder: 'Shift + N', help: '?', moveTo: 'Shift + M', copyTo: 'Shift + C', trash: 'Delete', newTab: 'Ctrl + T',
};

async function headers(page: Page) {
  const me = await (await page.request.get('/api/v1/me')).json() as { csrfToken: string };
  return { 'x-csrf-token': me.csrfToken, origin: new URL(page.url()).origin };
}
async function put(page: Page, url: string, data: unknown) {
  const r = await page.request.put(url, { data, headers: await headers(page) });
  expect(r.status(), await r.text()).toBe(200);
}
async function sampleFolder(page: Page, info: TestInfo, prefix: string): Promise<string> {
  const h = await headers(page);
  const dir = '/' + prefix + '-' + tag(info);
  for (const path of [dir, dir + '/Inner']) {
    const r = await page.request.post('/api/v1/sources/home/mkdir', { data: { path }, headers: h });
    expect([201, 409]).toContain(r.status());
  }
  for (const f of ['notes.txt', 'plan.md']) {
    const r = await page.request.put('/api/v1/sources/home/content?path=' + encodeURIComponent(dir + '/' + f) + '&onCollision=replace', {
      data: Buffer.from(f), headers: { ...h, 'content-type': 'application/octet-stream' } });
    expect(r.status(), await r.text()).toBeLessThan(300);
  }
  return dir;
}
/** The visible badges as "<shortcut>=<text>", sorted. */
async function shown(page: Page): Promise<string[]> {
  return (await badges(page).evaluateAll((els) => els.map((el) => el.getAttribute('data-key-hint') + '=' + el.textContent))).sort();
}
const expected = (ids: string[]) => ids.map((id) => id + '=' + KEYS[id]).sort();
/** Holds Alt alone past the 300 ms and checks the badges came. */
async function holdAlt(page: Page) {
  await page.keyboard.down('Alt');
  await expect(badges(page).first()).toBeVisible();
}
// Alt as the browser sends it, dispatched in the page: during a native drag Chromium hands Playwright's key events to
// the drag, not to the page, and a press shorter than HOLD_MS needs page timing, not round trips.
async function altInPage(page: Page, type: 'keydown' | 'keyup' | 'tap', holdMs = 0) {
  await page.evaluate(async ([t, ms]) => {
    const send = (k: string) => (document.activeElement ?? document.body).dispatchEvent(
      new KeyboardEvent(k, { key: 'Alt', code: 'AltLeft', altKey: k === 'keydown', bubbles: true, cancelable: true }));
    if (t !== 'keyup') send('keydown');
    if (t === 'tap') { await new Promise((r) => setTimeout(r, ms)); send('keyup'); }
    if (t === 'keyup') send('keyup');
  }, [type, holdMs] as const);
}
// A drag of the row's items as the browser starts and ends it (FileList's dragstart, DragBadge's dragend), without
// the pointer press that hides the badges on its own.
async function dragEvent(page: Page, name: string, type: 'dragstart' | 'dragend') {
  await row(page, name).evaluate((tr, t) => {
    tr.dispatchEvent(new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() }));
  }, type);
}

let settingsBefore: Record<string, unknown> = {};
test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop-chrome', 'needs a keyboard and a wide window');
  await page.goto('/home');
  // The session comes with the first page load; API calls before the app stands race it (CSRF/sign-in errors).
  await expect(page.getByRole('navigation', { name: /Orte|Places/ })).toBeAttached();
  const s = await page.request.get('/api/v1/settings');
  expect(s.status(), await s.text()).toBe(200);
  settingsBefore = await s.json() as Record<string, unknown>;
  await put(page, '/api/v1/settings', { ...settingsBefore, locale: 'en' });
});
test.afterEach(async ({ page }, info) => {
  if (info.project.name !== 'desktop-chrome') return;
  await page.keyboard.up('Alt');
  await put(page, '/api/v1/settings/layout', { dualPane: false, tabs: false });
  await put(page, '/api/v1/settings', settingsBefore);
});

test('#433: holding Alt shows the key on exactly the visible buttons it triggers; releasing Alt hides them', async ({ page }, info) => {
  const dir = await sampleFolder(page, info, 'keyhints');
  await page.goto('/home' + dir);
  await expect(row(page, 'notes.txt')).toBeVisible();
  await expect(badges(page)).toHaveCount(0);

  // No selection: the selection bar is not there, so only "New folder" and the header's keyboard button.
  await holdAlt(page);
  expect(await shown(page)).toEqual(expected(['help', 'newFolder']));
  await expect(page.getByRole('button', { name: 'New folder', exact: true }).locator('.key-hint')).toHaveText('Shift + N');
  await expect(helpButton(page).locator('.key-hint')).toHaveText('?');
  for (const b of await badges(page).all()) await expect(b).toHaveAttribute('aria-hidden', 'true');
  await page.keyboard.up('Alt');
  await expect(badges(page)).toHaveCount(0);

  // A selection: its bar's "Move to …", "Copy to …" and "Move to trash". Keys without a button of their own
  // (Ctrl+C, the arrows, Home/End …) never get one.
  await row(page, 'notes.txt').focus();
  await page.keyboard.press(' ');
  const trash = page.getByRole('button', { name: 'Move to trash', exact: true });
  await expect(trash).toBeVisible();
  const newFolderShown = await page.getByRole('button', { name: 'New folder', exact: true }).isVisible();
  await holdAlt(page);
  expect(await shown(page)).toEqual(expected(['help', 'moveTo', 'copyTo', 'trash', ...(newFolderShown ? ['newFolder'] : [])]));
  await expect(trash.locator('.key-hint')).toHaveText('Delete');
  await expect(page.getByRole('button', { name: 'Move to…', exact: true }).locator('.key-hint')).toHaveText('Shift + M');
  await expect(page.getByRole('button', { name: 'Copy to…', exact: true }).locator('.key-hint')).toHaveText('Shift + C');
  await page.keyboard.up('Alt');
  await expect(badges(page)).toHaveCount(0);

  // With tabs on, "New tab" too.
  await put(page, '/api/v1/settings/layout', { dualPane: false, tabs: true });
  await page.goto('/home' + dir);
  await expect(row(page, 'notes.txt')).toBeVisible();
  await holdAlt(page);
  expect(await shown(page)).toEqual(expected(['help', 'newFolder', 'newTab']));
  await expect(page.getByRole('button', { name: 'New tab', exact: true }).locator('.key-hint')).toHaveText('Ctrl + T');
  await page.keyboard.up('Alt');

  // The key names are the list's own, in German too.
  await put(page, '/api/v1/settings', { ...settingsBefore, locale: 'de-du' });
  await page.goto('/home' + dir);
  await expect(row(page, 'notes.txt')).toBeVisible();
  await holdAlt(page);
  await expect(page.getByRole('button', { name: 'Neuer Ordner', exact: true }).locator('.key-hint')).toHaveText('Umschalt + N');
  await page.keyboard.up('Alt');
  await row(page, 'notes.txt').focus();
  await page.keyboard.press(' ');
  await holdAlt(page);
  await expect(page.getByRole('button', { name: 'In den Papierkorb', exact: true }).locator('.key-hint')).toHaveText('Entf');
});

test('#433: Alt pressed briefly or together with another key shows no badges, and the other key is not taken', async ({ page }, info) => {
  const dir = await sampleFolder(page, info, 'keyhints-short');
  await page.goto('/home' + dir);
  await expect(row(page, 'notes.txt')).toBeVisible();
  // Each keydown as the page saw it after the app's own handlers (registered last, on the window), even if Alt+←
  // takes the page back in history.
  const keys: string[] = [];
  await page.exposeFunction('recordKey', (k: string) => { keys.push(k); });
  await page.evaluate(() => {
    const w = window as unknown as { recordKey: (k: string) => void };
    window.addEventListener('keydown', (e) => { w.recordKey(e.key + ':' + e.defaultPrevented); });
  });

  await holdAlt(page);
  // The second key takes the badges away at once; Alt+← stays the browser's (history back), nothing prevents it.
  await page.keyboard.press('ArrowLeft');
  await expect(badges(page)).toHaveCount(0);
  // Alt still held: the badges do not come back.
  await page.waitForTimeout(600);
  await expect(badges(page)).toHaveCount(0);
  await page.keyboard.up('Alt');
  expect(keys).toEqual(['Alt:false', 'ArrowLeft:false']);
  await page.goto('/home' + dir);
  await expect(row(page, 'notes.txt')).toBeVisible();

  // Shorter than 300 ms (timed in the page): nothing.
  await altInPage(page, 'tap', 60);
  await page.waitForTimeout(600);
  await expect(badges(page)).toHaveCount(0);

  // Alt with Shift held first: a combination, not Alt alone.
  await page.keyboard.down('Shift');
  await page.keyboard.down('Alt');
  await page.waitForTimeout(600);
  await expect(badges(page)).toHaveCount(0);
  await page.keyboard.up('Alt');
  await page.keyboard.up('Shift');
});

test('#433: no badges while typing in a field, in a dialog, or while items are dragged', async ({ page }, info) => {
  const dir = await sampleFolder(page, info, 'keyhints-quiet');
  await page.goto('/home' + dir);
  await expect(row(page, 'notes.txt')).toBeVisible();
  await holdAlt(page);
  await page.keyboard.up('Alt');
  await expect(badges(page)).toHaveCount(0);

  await page.getByRole('combobox', { name: /Search/ }).focus();
  await page.keyboard.down('Alt');
  await page.waitForTimeout(600);
  await expect(badges(page)).toHaveCount(0);
  await page.keyboard.up('Alt');

  await helpButton(page).click();
  await expect(help(page)).toBeVisible();
  await page.keyboard.down('Alt');
  await page.waitForTimeout(600);
  await expect(badges(page)).toHaveCount(0);
  await page.keyboard.up('Alt');
  await page.keyboard.press('Escape');
  await expect(help(page)).toHaveCount(0);

  // Badges showing, then a drag of items starts (Alt there means "copy"): they go at once ...
  await row(page, 'Inner').focus();
  await holdAlt(page);
  await dragEvent(page, 'notes.txt', 'dragstart');
  await expect(badges(page)).toHaveCount(0);
  await page.keyboard.up('Alt');
  // ... and Alt held while the drag lasts brings none, also when the drag starts during the wait.
  await altInPage(page, 'keydown');
  await page.waitForTimeout(600);
  await expect(badges(page)).toHaveCount(0);
  await altInPage(page, 'keyup');
  await dragEvent(page, 'notes.txt', 'dragend');
  await altInPage(page, 'keydown');
  await dragEvent(page, 'notes.txt', 'dragstart');
  await page.waitForTimeout(600);
  await expect(badges(page)).toHaveCount(0);
  await altInPage(page, 'keyup');
  // Once the drag is over, the same Alt in the page shows them again (so the checks above are not blind).
  await dragEvent(page, 'notes.txt', 'dragend');
  await altInPage(page, 'keydown');
  await expect(badges(page).first()).toBeVisible();
  await altInPage(page, 'keyup');
  await expect(badges(page)).toHaveCount(0);
});

test('#433: pinned, the list stands right of the files, which stay usable, and it stays after a reload, with two panes too', async ({ page }, info) => {
  await page.setViewportSize({ width: 1700, height: 1000 });
  const dir = await sampleFolder(page, info, 'keyhints-pin');
  await page.goto('/home' + dir);
  await expect(row(page, 'notes.txt')).toBeVisible();
  await expect(pinned(page)).toHaveCount(0);

  await helpButton(page).click();
  await help(page).getByRole('button', { name: 'Pin', exact: true }).click();
  await expect(help(page)).toHaveCount(0);
  await expect(pinned(page)).toBeVisible();
  await expect(pinned(page)).toBeFocused();
  await expect(pinned(page).getByRole('row').filter({ hasText: 'Show this help' })).toBeVisible();
  const noOverlap = async () => {
    const main = (await page.locator('#main').boundingBox())!;
    const aside = (await pinned(page).boundingBox())!;
    expect(main.x + main.width).toBeLessThanOrEqual(aside.x + 1);
    expect(aside.x + aside.width).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
    // The page column keeps its 960 px beside the list.
    expect(await page.locator('#main').evaluate((el) => {
      const s = getComputedStyle(el);
      return el.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
    })).toBeGreaterThanOrEqual(960);
  };
  await noOverlap();
  const axe = await new AxeBuilder({ page }).analyze();
  expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);

  // The files stay usable beside it.
  await row(page, 'Inner').getByRole('button', { name: 'Inner', exact: true }).click();
  await expect(page).toHaveURL(new RegExp('/home' + dir + '/Inner$'));
  await expect(pinned(page)).toBeVisible();
  // "?" goes to the list instead of opening it a second time.
  await page.locator('#main').focus();
  await page.keyboard.press('?');
  await expect(help(page)).toHaveCount(0);
  await expect(pinned(page)).toBeFocused();

  await page.reload();
  await expect(pinned(page)).toBeVisible();

  // Two panes: the list stays while the page column fits beside it.
  await put(page, '/api/v1/settings/layout', { dualPane: true, tabs: false });
  await page.goto('/home' + dir);
  await expect(page.locator('.workspace.dual .pane')).toHaveCount(2);
  await expect(pinned(page)).toBeVisible();
  await noOverlap();

  // Too narrow (two panes, then one): the list goes instead of covering the files; "?" opens the dialog, which says
  // the list is pinned and offers "Unpin".
  await page.setViewportSize({ width: 1300, height: 1000 });
  await expect(pinned(page)).toHaveCount(0);
  await put(page, '/api/v1/settings/layout', { dualPane: false, tabs: false });
  await page.goto('/home' + dir);
  await expect(row(page, 'notes.txt')).toBeVisible();
  await expect(pinned(page)).toHaveCount(0);
  await row(page, 'notes.txt').focus();
  await page.keyboard.press('?');
  await expect(help(page)).toBeVisible();
  await expect(help(page).getByText(/^Pinned: /)).toBeVisible();
  await help(page).getByRole('button', { name: 'Unpin', exact: true }).click();
  await expect(help(page).getByText(/^Pinned: /)).toHaveCount(0);
  await expect(help(page).getByRole('button', { name: 'Pin', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');

  // Wide again, unpinned: no list, also after a reload.
  await page.setViewportSize({ width: 1700, height: 1000 });
  await expect(row(page, 'notes.txt')).toBeVisible();
  await expect(pinned(page)).toHaveCount(0);
  await page.reload();
  await expect(row(page, 'notes.txt')).toBeVisible();
  await expect(pinned(page)).toHaveCount(0);
});

test('#433: "Pin" and "Unpin" in Deutsch (Du), Deutsch (Sie) and English; Unpin gives the focus back to the header', async ({ page }) => {
  await page.setViewportSize({ width: 1700, height: 1000 });
  const words: [string, string, string, string][] = [['de-du', 'Anheften', 'Lösen', 'Tastenkürzel'],
    ['de-sie', 'Anheften', 'Lösen', 'Tastenkürzel'], ['en', 'Pin', 'Unpin', 'Keyboard shortcuts']];
  for (const [locale, pin, unpin, title] of words) {
    await put(page, '/api/v1/settings', { ...settingsBefore, locale });
    await page.goto('/home');
    await helpButton(page).click();
    await help(page).getByRole('button', { name: pin, exact: true }).click();
    const aside = page.getByRole('complementary', { name: title });
    await expect(aside).toBeVisible();
    await aside.getByRole('button', { name: unpin, exact: true }).click();
    await expect(aside).toHaveCount(0);
    await expect(helpButton(page)).toBeFocused();
  }
});
