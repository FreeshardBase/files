import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Browser, type Locator, type Page, type TestInfo } from '@playwright/test';
import { openPlaces } from './places.ts';

// files#449 (factory #516): the extra roots of FILES_EXTRA_ROOTS (the server on E2E_ROOTS_PORT, globalSetup.ts: "Shard"
// rw, "AppData" ro without Files' own folder) are the admin's only. `testuser` is the admin, `member` is not. In the
// sidebar, navigable, with only what the source routes allow; on the storage page each one is a segment of its own.
test.use({ baseURL: `http://localhost:${process.env.E2E_ROOTS_PORT}` });
const places = (page: Page) => page.getByRole('navigation', { name: /Orte|Places/ });
const row = (page: Page, name: string): Locator =>
  page.locator('tbody tr, .gallery-tile', { has: page.locator('.name').getByText(name, { exact: true }) });
const shard = () => process.env.E2E_ROOTS_SHARD!;
const appdata = () => process.env.E2E_ROOTS_APPDATA!;
// Desktop and phone share the one server and its shard folder: every test writes names of its own.
const tag = (info: TestInfo) => `${info.project.name}-${info.repeatEachIndex}-${info.retry}`;
// Share, favourite and the transfers "Move to …"/"Copy to …"; "Move to trash" is a change and allowed in Shard.
const NOT_IN_SHARD = /Teilen|Share|Favorit|favourite|Verschieben nach|Move to(?! trash)|Kopieren nach|Copy to/i;

async function newFolder(page: Page, name: string, isMobile: boolean): Promise<void> {
  const actions = page.locator('.toolbar-actions');
  if (isMobile) {
    await actions.getByRole('button', { name: /^(Hochladen|Upload)$/ }).and(page.locator('[aria-haspopup="menu"]')).click();
    await page.getByRole('menuitem', { name: /^(Neuer Ordner|New folder)$/ }).click();
  } else {
    await actions.getByRole('button', { name: /^(Neuer Ordner|New folder)$/ }).click();
  }
  const d = page.getByRole('dialog', { name: /Neuer Ordner|New folder/ });
  await d.getByRole('textbox').fill(name);
  await d.getByRole('textbox').press('Enter');
  await expect(d).toHaveCount(0);
}

async function signedIn(browser: Browser, info: TestInfo, baseURL: string, login: string): Promise<Page> {
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = info.project.use;
  const ctx = await browser.newContext({ baseURL, viewport, userAgent, deviceScaleFactor, isMobile, hasTouch });
  const p = await ctx.newPage();
  await p.goto(`/auth/login?login_hint=${login}&returnTo=%2Fhome`);
  await expect(places(p)).toBeVisible();
  return p;
}
async function menuItems(page: Page, name: string): Promise<string[]> {
  await row(page, name).getByRole('button', { name: /Aktionen für|Actions for/ }).click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  const items = (await menu.getByRole('menuitem').allInnerTexts()).map((s) => s.trim());
  await page.keyboard.press('Escape');
  return items;
}

test('the admin opens Shard and AppData from the sidebar; AppData is read-only and without Files\' own folder (files#449)', async ({ page }) => {
  await page.goto('/home');
  await openPlaces(page);
  await places(page).getByRole('link', { name: 'Shard', exact: true }).click();
  await expect(page).toHaveURL(/\/root:shard\/?$/);
  await expect(row(page, 'Docs')).toBeVisible();
  await openPlaces(page);
  await places(page).getByRole('link', { name: 'AppData', exact: true }).click();
  await expect(page).toHaveURL(/\/root:appdata\/?$/);
  await expect(row(page, 'photos')).toBeVisible();
  await expect(row(page, 'files')).toHaveCount(0);
  await page.goto('/root:appdata/photos');
  await expect(row(page, 'config.json')).toBeVisible();
  // Read-only: no upload, no new folder; the item menu has neither a change nor a share, favourite or transfer.
  await expect(page.getByTestId('upload-input')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^(Neuer Ordner|New folder)$/ })).toHaveCount(0);
  const items = await menuItems(page, 'config.json');
  expect(items.length).toBeGreaterThan(0);
  for (const label of items) {
    expect(label).not.toMatch(/Teilen|Share|Umbenennen|Rename|Papierkorb|trash|Favorit|favourite|Verschieben|Move|Kopieren nach|Copy to|Ausschneiden|Cut/i);
  }
  await expect(row(page, 'config.json').locator('.star-toggle')).toHaveCount(0);
  expect(readFileSync(join(appdata(), 'photos', 'config.json'), 'utf8')).toBe('{"a":1}');
});

test('in Shard the admin uploads and creates a folder; the files land in the shard\'s folder (files#449)', async ({ page, isMobile }, info) => {
  const file = `from-browser-${tag(info)}.txt`;
  const dir = `made-${tag(info)}`;
  await page.goto('/root:shard');
  await expect(row(page, 'Docs')).toBeVisible();
  await page.getByTestId('upload-input').setInputFiles({ name: file, mimeType: 'text/plain', buffer: Buffer.from('hello shard') });
  await expect(row(page, file)).toBeVisible();
  await expect.poll(() => existsSync(join(shard(), file)) && readFileSync(join(shard(), file), 'utf8')).toBe('hello shard');
  await newFolder(page, dir, isMobile);
  await expect(row(page, dir)).toBeVisible();
  await expect.poll(() => existsSync(join(shard(), dir)) && statSync(join(shard(), dir)).isDirectory()).toBe(true);
  // An item of the shard has no share, favourite or transfer in its menu either.
  const items = await menuItems(page, file);
  expect(items.length).toBeGreaterThan(0);
  for (const label of items) expect(label).not.toMatch(NOT_IN_SHARD);
});

test('the storage page shows the admin Shard and AppData as segments of their own; a member sees no root anywhere (files#449)', async ({ page, browser, baseURL }, info) => {
  await page.goto('/storage');
  const bar = page.getByRole('meter', { name: /Belegter Speicher auf dem Shard|Storage used on the shard/ });
  await expect(bar).toBeVisible();
  await expect(bar.locator('[data-segment="root:shard"]')).toHaveCount(1);
  await expect(bar.locator('[data-segment="root:appdata"]')).toHaveCount(1);
  const legend = page.locator('.usage-legend');
  await expect(legend.locator('[data-segment="root:shard"]')).toContainText(/^\s*Shard: \S+/);
  await expect(legend.locator('[data-segment="root:appdata"]')).toContainText(/^\s*AppData: \S+/);
  await expect(bar).toHaveAttribute('aria-valuetext', /Shard: .+ · AppData: /);

  const member = await signedIn(browser, info, baseURL!, 'member');
  await expect(places(member).getByRole('link', { name: 'Shard', exact: true })).toHaveCount(0);
  await expect(places(member).getByRole('link', { name: 'AppData', exact: true })).toHaveCount(0);
  await member.goto('/storage');
  await expect(member.getByRole('meter', { name: /Belegter Speicher auf dem Shard|Storage used on the shard/ })).toBeVisible();
  await expect(member.locator('[data-segment^="root:"]')).toHaveCount(0);
  await member.goto('/root:appdata/photos');
  await expect(member.getByText('config.json', { exact: true })).toHaveCount(0);
  await expect(member.getByText(/^(Ordner nicht gefunden|Folder not found)$/)).toBeVisible();
  await member.context().close();
});
