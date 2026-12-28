import { expect, test, type Page, type TestInfo } from '@playwright/test';

// #408: every list view starts its content the same distance under the title. An empty status line above the list
// pushed Favourites, Shared with me, My shares and a tag view ~32 px further down than Recent.
const tag = (info: TestInfo) => `${info.project.name}-${info.repeatEachIndex}-${info.retry}`;

/** Distance from the title's bottom to the top of the first visible content below the toolbar, the live region aside. */
async function gapUnderTitle(page: Page, path: string): Promise<number> {
  await page.goto(path);
  await expect(page.locator('.page h1.view-title')).toBeVisible();
  await expect(page.locator('.row-skeleton')).toHaveCount(0);
  return page.evaluate(() => {
    const section = document.querySelector('.page')!;
    const title = section.querySelector('h1.view-title')!.getBoundingClientRect();
    const content = [...section.children].find((el) => !el.classList.contains('toolbar')
      && el.getAttribute('role') !== 'status' && el.getBoundingClientRect().height > 0);
    if (!content) throw new Error('no content under the title');
    return content.getBoundingClientRect().top - title.bottom;
  });
}

test('#408: Favourites, Shared with me, My shares and a tag view start as close under the title as Recent', async ({ page }, info) => {
  test.skip(!!info.project.use.isMobile, 'desktop layout');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/home');
  await expect(page.getByRole('navigation', { name: /Orte|Places/ })).toBeAttached();
  const { csrfToken } = await (await page.request.get('/api/v1/me')).json();
  const headers = { 'x-csrf-token': csrfToken, origin: new URL(page.url()).origin };
  const dir = `title-gap-${tag(info)}`;
  const name = `Gap ${tag(info)}`;
  expect((await page.request.post('/api/v1/sources/home/mkdir', { headers, data: { path: `/${dir}` } })).status()).toBe(201);
  expect([200, 201]).toContain((await page.request.post('/api/v1/favourites', { headers, data: { source: 'home', path: `/${dir}` } })).status());
  expect((await page.request.post('/api/v1/tags/add', { headers, data: { source: 'home', paths: [`/${dir}`], tag: name } })).status()).toBeLessThan(300);

  const recent = await gapUnderTitle(page, '/recent');
  for (const path of ['/favourites', '/shared', '/my-shares', `/tags/${encodeURIComponent(name)}`]) {
    expect(Math.abs(await gapUnderTitle(page, path) - recent), `${path} vs /recent (${recent} px)`).toBeLessThanOrEqual(4);
  }
});

/**
 * #423: distance from the view's intro note to the first content below it, the live region aside. Measured from the
 * intro, not the title: these views put a note between the two.
 */
async function gapUnderIntro(page: Page, path: string, ready: string): Promise<number> {
  await page.goto(path);
  await expect(page.locator(ready).first()).toBeVisible();
  return page.evaluate(() => {
    const intro = document.querySelector('.page > .trash-note, .page > .share-note');
    if (!intro) throw new Error('no intro note under the title');
    let content = intro.nextElementSibling;
    while (content && (content.getAttribute('role') === 'status' || content.getBoundingClientRect().height === 0)) {
      content = content.nextElementSibling;
    }
    if (!content) throw new Error('no content under the intro');
    return content.getBoundingClientRect().top - intro.getBoundingClientRect().bottom;
  });
}

test('#423: Trash, Members, Cloud accounts and phone setup start their content as close under the intro as File requests', async ({ page }, info) => {
  if (!info.project.use.isMobile) await page.setViewportSize({ width: 1280, height: 800 });
  const fixed = '2026-03-04T09:30:00.000Z';
  // files#434: the cloud pages show only where a provider is offered; the main server has none, so it is answered here.
  await page.route(/\/api\/v1\/connections(\?|$)/, (r) => (r.request().method() === 'GET'
    ? r.fulfill({ json: { items: [], providers: [{ id: 'fake', name: 'Fake Cloud' }] } }) : r.fallback()));
  let trashItems: unknown[] = [];
  await page.route('**/api/v1/trash', (route) => route.request().method() === 'GET'
    ? route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ items: trashItems, totalSize: trashItems.length * 1000, retentionDays: 30 }) })
    : route.fallback());
  await page.goto('/home');
  await expect(page.getByRole('navigation', { name: /Orte|Places/ })).toBeAttached();

  const requests = await gapUnderIntro(page, '/requests', '.page h1.view-title');
  expect(requests, '/requests').toBeLessThanOrEqual(20);
  const gaps: [string, number][] = [];
  gaps.push(['/trash (empty)', await gapUnderIntro(page, '/trash', '.page.trash > p:not(.trash-note):not([role])')]);
  trashItems = [{ id: 'a'.repeat(32), name: 'Budget.ods', originalPath: '/Finance/Budget.ods', type: 'file', size: 1000, deletedAt: fixed }];
  gaps.push(['/trash (one item)', await gapUnderIntro(page, '/trash', '.trash-list tbody tr')]);
  gaps.push(['/members', await gapUnderIntro(page, '/members', '.members-list')]);
  gaps.push(['/connections', await gapUnderIntro(page, '/connections', '.page.connections h1.view-title')]);
  gaps.push(['/settings/phone', await gapUnderIntro(page, '/settings/phone', '.phone-setup .settings-section')]);
  for (const [path, gap] of gaps) {
    expect(gap, `${path} vs /requests (${requests} px)`).toBeLessThanOrEqual(20);
    expect(Math.abs(gap - requests), `${path} vs /requests (${requests} px)`).toBeLessThanOrEqual(4);
  }
});
