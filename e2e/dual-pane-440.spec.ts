import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';

// files#440 (UAT of 1.0.0): with two panes (#218) the dashed drop hairline ran over the crumbs and the toolbar (items
// from the other pane) or was cut off by the pane (files from the desktop), and the highlighted crumb followed the
// focused pane's address instead of each pane's own end. Home folders only, so the default server is enough; the
// layout is a setting of `testuser`, so every test turns it off again (as dual-pane.spec.ts).

const left = (page: Page) => page.getByRole('region', { name: /^(Linker Bereich|Left pane)$/ });
const right = (page: Page) => page.getByRole('region', { name: /^(Rechter Bereich|Right pane)$/ });
const row = (scope: Locator, name: string) => scope.locator('tbody tr', { has: scope.page().locator('.name').getByText(name, { exact: true }) });
const wideOnly = (info: TestInfo) => test.skip(info.project.name !== 'desktop-chrome', 'two panes need a wide screen');

async function headersOf(page: Page) {
  const { csrfToken } = await (await page.request.get('/api/v1/me')).json() as { csrfToken: string };
  return { 'x-csrf-token': csrfToken, origin: new URL(page.url()).origin };
}
async function putLayout(page: Page, layout: { dualPane: boolean; tabs: boolean }) {
  const r = await page.request.put('/api/v1/settings/layout', { data: layout, headers: await headersOf(page) });
  expect(r.status(), await r.text()).toBe(200);
}
/** A fresh tree under the home: `dir` with the folders and files given (paths relative to it). */
async function tree(page: Page, dir: string, folders: string[], files: string[]) {
  const headers = await headersOf(page);
  await page.request.post('/api/v1/sources/home/delete', { headers, data: { paths: [dir] } }); // an earlier run's
  for (const d of [dir, ...folders.map((f) => `${dir}/${f}`)]) {
    expect((await page.request.post('/api/v1/sources/home/mkdir', { headers, data: { path: d } })).status()).toBe(201);
  }
  for (const f of files) {
    const r = await page.request.put(`/api/v1/sources/home/content?path=${encodeURIComponent(`${dir}/${f}`)}&onCollision=fail`, {
      data: Buffer.from(f), headers: { ...headers, 'content-type': 'application/octet-stream' } });
    expect(r.status(), await r.text()).toBeLessThan(300);
  }
}
async function signedIn(page: Page) {
  await page.goto('/home');
  await expect(page.locator('.breadcrumbs').first()).toBeVisible();
}

type Box = { x: number; y: number; width: number; height: number };
const bottom = (b: Box) => b.y + b.height;
const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < bottom(b) && b.y < bottom(a);

/** The drop hairline of a pane: its folder section must not carry it; its contents draw it inside their own box,
 *  under the crumbs and the toolbar and inside the pane's visible scroll box. */
async function expectHairlineOnContents(pane: Locator) {
  const geo = await pane.evaluate((p) => {
    const box = (el: Element | null) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; };
    const section = p.querySelector('section.folder')!;
    const content = p.querySelector('.folder-content')!;
    const after = getComputedStyle(content, '::after');
    return {
      sectionOutline: getComputedStyle(section).outlineStyle,
      after: { border: after.borderTopStyle, position: after.position, inset: [after.top, after.right, after.bottom, after.left] },
      content: box(content), crumbs: box(p.querySelector('.breadcrumbs')), toolbar: box(p.querySelector('.toolbar')),
      body: box(p.querySelector('.pane-body')), list: box(p.querySelector('.file-list')),
      scroll: (() => { const b = p.querySelector('.pane-body')!; return { left: b.scrollLeft, width: b.scrollWidth, client: b.clientWidth }; })(),
    };
  });
  expect(geo.sectionOutline, 'the whole section (crumbs, toolbar) carries no drop outline').toBe('none');
  expect(geo.after.border, 'the contents draw the dashed hairline').toBe('dashed');
  expect(geo.after.position).toBe('absolute');
  expect(geo.after.inset).toEqual(['0px', '0px', '0px', '0px']); // exactly the contents' box
  const c = geo.content!;
  expect(overlaps(c, geo.crumbs!), 'hairline over the crumbs').toBe(false);
  if (geo.toolbar) expect(overlaps(c, geo.toolbar), 'hairline over the toolbar').toBe(false);
  const body = geo.body!;
  // In two panes a wide list may scroll the pane sideways (Playwright's click scrolls it into view by a pixel); the
  // hairline then scrolls with the contents like the list does. What counts is that it is as wide as the pane's
  // scroll box and starts at its left edge, so it is not cut off by the pane (the old outline stood 8px outside).
  const where = `inside the pane's scroll box: ${JSON.stringify({ content: c, body, list: geo.list, scroll: geo.scroll })}`;
  const x = c.x + geo.scroll.left;
  expect(x, where).toBeGreaterThanOrEqual(body.x - 0.5);
  expect(x + c.width, where).toBeLessThanOrEqual(body.x + geo.scroll.client + 0.5);
  expect(c.y, where).toBeGreaterThanOrEqual(body.y - 0.5);
  expect(bottom(c), where).toBeLessThanOrEqual(bottom(body) + 0.5);
}

test.afterEach(async ({ page }) => { if (page.url().startsWith('http')) await putLayout(page, { dualPane: false, tabs: false }); });

test('#440: items dragged over from the other pane frame only the folder contents, not crumbs or toolbar', async ({ page }, info) => {
  wideOnly(info);
  await signedIn(page);
  const dir = `/c440-drag-${info.project.name}`;
  await tree(page, dir, ['from', 'into'], ['from/moved.txt']);
  await putLayout(page, { dualPane: true, tabs: false });

  await page.goto(`/home${dir}/from`);
  await expect(row(left(page), 'moved.txt')).toBeVisible();
  await row(right(page), dir.slice(1)).getByRole('button', { name: dir.slice(1), exact: true }).click();
  await row(right(page), 'into').getByRole('button', { name: 'into', exact: true }).click();
  await expect(right(page).locator('.empty-state')).toBeVisible();

  // Held over the right pane's contents, not let go.
  const source = await row(left(page), 'moved.txt').locator('td.size').boundingBox();
  const target = await right(page).locator('.folder-content').boundingBox();
  await page.mouse.move(source!.x + source!.width / 2, source!.y + source!.height / 2);
  await page.mouse.down();
  await page.mouse.move(target!.x + target!.width / 2, target!.y + 40, { steps: 8 });
  await page.mouse.move(target!.x + target!.width / 2, target!.y + 48, { steps: 2 });
  await expect(right(page).locator('section.folder')).toHaveClass(/\bitems-over\b/);
  await expectHairlineOnContents(right(page));
  await expect(right(page)).toHaveScreenshot('items-over.png', { animations: 'disabled', caret: 'hide' });
  await page.keyboard.press('Escape');
  await page.mouse.up();
});

test('#440: files dragged in from the desktop frame only the folder contents, inside the pane', async ({ page }, info) => {
  wideOnly(info);
  await signedIn(page);
  const dir = `/c440-desk-${info.project.name}`;
  await tree(page, dir, [], ['one.txt']);
  await putLayout(page, { dualPane: true, tabs: false });

  await page.goto('/home');
  await row(right(page), dir.slice(1)).getByRole('button', { name: dir.slice(1), exact: true }).click();
  await expect(row(right(page), 'one.txt')).toBeVisible();

  // A desktop drag carries the type "Files"; the browser fires enter/over on the element under the pointer.
  const content = right(page).locator('.folder-content');
  const dt = await page.evaluateHandle(() => { const d = new DataTransfer(); d.items.add(new File(['x'], 'desk.txt', { type: 'text/plain' })); return d; });
  await content.dispatchEvent('dragenter', { dataTransfer: dt });
  await content.dispatchEvent('dragover', { dataTransfer: dt });
  await expect(right(page).locator('section.folder')).toHaveClass(/\bdrop-active\b/);
  await expectHairlineOnContents(right(page));
  await content.dispatchEvent('dragleave', { dataTransfer: dt });
  await expect(right(page).locator('section.folder')).not.toHaveClass(/\bdrop-active\b/);
});

test('#440: each breadcrumb marks its own last segment, whichever pane has the focus', async ({ page }, info) => {
  wideOnly(info);
  await signedIn(page);
  const dir = `/c440-crumbs-${info.project.name}`;
  const name = dir.slice(1);
  await tree(page, dir, ['Q3'], ['Q3/left.txt', 'right.txt']);
  await putLayout(page, { dualPane: true, tabs: false });

  // Left in the child, right in its parent: the parent's path is a crumb of the left pane too.
  await page.goto(`/home${dir}/Q3`);
  await expect(row(left(page), 'left.txt')).toBeVisible();
  await row(right(page), name).getByRole('button', { name, exact: true }).click();
  await expect(row(right(page), 'right.txt')).toBeVisible();

  const current = (pane: Locator) => pane.locator('.breadcrumbs a[aria-current="page"]');
  const lastCrumb = (pane: Locator) => pane.locator('.breadcrumbs a').last();
  async function expectOwnEnds() {
    await expect(current(left(page))).toHaveCount(1);
    await expect(current(left(page))).toHaveText('Q3');
    await expect(lastCrumb(left(page))).toHaveAttribute('aria-current', 'page');
    await expect(current(right(page))).toHaveCount(1);
    await expect(current(right(page))).toHaveText(name);
    await expect(lastCrumb(right(page))).toHaveAttribute('aria-current', 'page');
  }

  // The right pane has the focus (and the address).
  await expect(right(page)).toHaveAttribute('aria-current', 'true');
  await expect(page).toHaveURL(new RegExp(`/home${dir}$`));
  await expectOwnEnds();

  // Focus to the left: only the pane's edge and its aria-current move, the crumbs stay.
  await row(left(page), 'left.txt').locator('td.size').click();
  await expect(left(page)).toHaveAttribute('aria-current', 'true');
  await expect(right(page)).not.toHaveAttribute('aria-current', 'true');
  await expect(page.locator('.pane.focused')).toHaveCount(1);
  await expect(page.locator('.pane.focused')).toHaveAttribute('aria-label', /^(Linker Bereich|Left pane)$/);
  await expect(page).toHaveURL(new RegExp(`/home${dir}/Q3$`));
  await expectOwnEnds();

  // And back with Tab from the left list.
  await row(left(page), 'left.txt').focus();
  await page.keyboard.press('Tab');
  await expect(right(page)).toHaveAttribute('aria-current', 'true');
  await expectOwnEnds();

  // A crumb still navigates its own pane: the parent opens in the left pane, which then marks it.
  await left(page).locator('.breadcrumbs a', { hasText: name }).click();
  await expect(row(left(page), 'Q3')).toBeVisible();
  await expect(current(left(page))).toHaveText(name);
});
