import { expect, test, type Page, type TestInfo } from '@playwright/test';

// #424: the empty sentences of Favourites, a tag, a smart folder and the trash are muted like every other non-folder
// empty state (DESIGN.md "Empty states"), in both themes. Favourites and the trash are answered empty by a route, since
// other specs leave items there for `testuser`; the tag and the smart folder are made empty with names nothing carries.

const SCHEMES = ['light', 'dark'] as const;
const tag = (info: TestInfo) => `${info.project.name}-${info.repeatEachIndex}-${info.retry}`;

async function headers(page: Page) {
  const me = await (await page.request.get('/api/v1/me')).json() as { csrfToken: string };
  return { 'x-csrf-token': me.csrfToken, origin: new URL(page.url()).origin };
}
/** A CSS colour expression as the page computes it in the current theme. */
async function resolved(page: Page, css: string): Promise<string> {
  return page.evaluate((value) => {
    const probe = document.createElement('div');
    probe.style.color = value;
    document.body.append(probe);
    const out = getComputedStyle(probe).color;
    probe.remove();
    return out;
  }, css);
}

const smartIds: string[] = [];
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  const h = await headers(page);
  while (smartIds.length) {
    const r = await page.request.delete(`/api/v1/smart-folders/${smartIds.pop()}`, { headers: h });
    expect(r.status()).toBeLessThan(300);
  }
});

test('#424: Favourites, tag, smart folder and trash set their empty sentence in the muted colour, in light and dark', async ({ page }, info) => {
  await page.goto('/home');
  await expect(page.getByRole('navigation', { name: /Orte|Places/ })).toBeAttached();
  const key = `nothing-424-${tag(info)}`;
  const r = await page.request.post('/api/v1/smart-folders', { headers: await headers(page), data: { name: key, query: { name: key } } });
  expect(r.status(), await r.text()).toBe(201);
  const smart = (await r.json() as { id: string }).id;
  smartIds.push(smart);
  await page.route(/\/api\/v1\/favourites(\?|$)/, (route) => (route.request().method() === 'GET'
    ? route.fulfill({ json: { items: [] } }) : route.continue()));
  await page.route(/\/api\/v1\/trash(\?|$)/, (route) => (route.request().method() === 'GET'
    ? route.fulfill({ json: { items: [], totalSize: 0, retentionDays: 30 } }) : route.continue()));

  const views = [
    { path: '/favourites', text: /Noch keine Favoriten\.|No favourites yet\./ },
    { path: '/trash', text: /Der Papierkorb ist leer\.|The trash is empty\./ },
    { path: `/tags/${encodeURIComponent(key)}`, text: /Kein Element hat diesen Tag\.|No item has this tag\./ },
    { path: `/smart/${smart}`, text: /Gerade passt nichts\.|Nothing matches right now\./ },
  ];
  for (const scheme of SCHEMES) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const v of views) {
      await page.goto(v.path);
      await expect(page.locator('html')).toHaveAttribute('data-theme', scheme);
      const sentence = page.locator('.page').getByText(v.text);
      await expect(sentence).toBeVisible();
      const muted = await resolved(page, 'var(--ink-muted)');
      expect(muted, 'muted differs from ink').not.toBe(await resolved(page, 'var(--ink)'));
      await expect.poll(() => sentence.evaluate((el) => getComputedStyle(el).color), `${v.path} (${scheme})`).toBe(muted);
    }
  }
});
