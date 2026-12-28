import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// files#434 part 2 (factory #502, UAT): the desktop toolbar has one "Upload" instead of "Upload" and "Upload folder". It
// is a menu button with "Files…" and "Folder…", which open the toolbar's own two pickers; Esc or a click outside
// closes it without an upload, and a dialog opened by an upload returns the focus to it. Desktop only: the phone's menu
// (#245) is mobile-layout.spec.ts. Every test works in a folder of its own.
type Lang = 'de-du' | 'de-sie' | 'en';
const WANT: Record<Lang, { button: string; files: string; folder: string }> = {
  'de-du': { button: 'Hochladen', files: 'Dateien …', folder: 'Ordner …' },
  'de-sie': { button: 'Hochladen', files: 'Dateien …', folder: 'Ordner …' },
  en: { button: 'Upload', files: 'Files…', folder: 'Folder…' },
};
const tag = (info: TestInfo) => `${info.project.name}-${info.repeatEachIndex}-${info.retry}`;
const actions = (p: Page) => p.locator('.toolbar-actions');
const uploadButton = (p: Page) =>
  actions(p).getByRole('button', { name: /^(Hochladen|Upload)$/ }).and(p.locator('[aria-haspopup="menu"]'));
const menu = (p: Page) => p.getByRole('menu', { name: /^(Hochladen|Upload)$/ });
const entry = (p: Page, name: RegExp) => menu(p).getByRole('menuitem', { name });
const FILES = /^(Dateien\u00a0…|Files…)$/;
const FOLDER = /^(Ordner\u00a0…|Folder…)$/;
const status = (p: Page) => p.getByRole('status');
const panel = (p: Page) => p.getByTestId('upload-panel');
const file = (name: string, text: string) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });

async function headersOf(p: Page) {
  const { csrfToken } = await (await p.request.get('/api/v1/me')).json() as { csrfToken: string };
  return { 'x-csrf-token': csrfToken, origin: new URL(p.url()).origin };
}
async function putLocale(p: Page, locale: Lang | null) {
  const r = await p.request.put('/api/v1/settings', { data: { locale, theme: 'system' }, headers: await headersOf(p) });
  expect(r.status(), await r.text()).toBe(200);
}
/** Makes a folder of the test's own and opens it; returns its path. */
async function ownFolder(p: Page, info: TestInfo, name: string): Promise<string> {
  await p.goto('/');
  await expect(p).toHaveURL(/\/home$/);
  await expect(p.getByRole('navigation', { name: /Pfad|Path/ })).toBeVisible();
  const path = `/zz-434b-${name}-${tag(info)}`;
  const r = await p.request.post('/api/v1/sources/home/mkdir', { headers: await headersOf(p), data: { path } });
  expect(r.status(), await r.text()).toBe(201);
  await p.goto(`/home${path}`);
  await expect(p.getByRole('navigation', { name: /Pfad|Path/ })).toContainText(path.slice(1));
  await expect(actions(p).getByRole('button', { name: /^(Neuer Ordner|New folder)$/ })).toBeVisible();
  return path;
}

test.skip(({ isMobile }) => isMobile, 'desktop toolbar; the phone keeps its own Upload menu (#245, mobile-layout.spec.ts)');

test('#434b: the desktop toolbar has one primary "Upload" menu button and no "Upload folder", in every locale', async ({ page }, info) => {
  await ownFolder(page, info, 'one');
  try {
    for (const locale of ['de-du', 'de-sie', 'en'] as const) {
      const want = WANT[locale];
      await putLocale(page, locale);
      await page.reload();
      const button = uploadButton(page);
      await expect(button, locale).toHaveCount(1);
      await expect(button, locale).toBeVisible();
      await expect(button, locale).toHaveText(want.button);
      await expect(button, locale).toHaveClass(/\bprimary\b/);
      // Exactly one visible upload control: no second button or label that uploads a folder.
      await expect(actions(page).getByText(/^\s*(Ordner hochladen|Upload folder)\s*$/).filter({ visible: true }), locale).toHaveCount(0);
      await expect(actions(page).getByText(/hochladen|upload/i).filter({ visible: true }), locale).toHaveCount(1);

      await button.click();
      await expect(menu(page), locale).toBeVisible();
      await expect(menu(page).getByRole('menuitem'), locale).toHaveText([want.files, want.folder]);
      await expect(button, locale).toHaveAttribute('aria-expanded', 'true');
      await page.keyboard.press('Escape');
      await expect(menu(page), locale).toHaveCount(0);
      await expect(button, locale).toBeFocused();
    }
  } finally {
    await putLocale(page, null);
  }
});

test('#434b: Esc or a click outside closes the "Upload" menu without an upload', async ({ page }, info) => {
  await ownFolder(page, info, 'close');
  let chooser = false;
  page.on('filechooser', () => { chooser = true; });
  await uploadButton(page).click();
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);
  await expect(uploadButton(page)).toBeFocused();

  await uploadButton(page).click();
  await expect(menu(page)).toBeVisible();
  // A click on the empty folder's free area below the toolbar.
  const vp = page.viewportSize()!;
  await page.mouse.click(vp.width / 2, vp.height - 20);
  await expect(menu(page)).toHaveCount(0);
  await expect(uploadButton(page)).toHaveAttribute('aria-expanded', 'false');
  expect(chooser).toBe(false);
  await expect(panel(page)).toHaveCount(0);
});

test('#434b: "Upload" → "Files…" uploads several files into the open folder', async ({ page }, info) => {
  await ownFolder(page, info, 'files');
  await uploadButton(page).click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), entry(page, FILES).click()]);
  expect(await chooser.element().getAttribute('data-testid')).toBe('upload-input');
  expect(chooser.isMultiple()).toBe(true);
  await expect(menu(page)).toHaveCount(0);
  await chooser.setFiles([file('first.txt', 'one'), file('second.txt', 'two')]);
  await expect(status(page)).toContainText(/2 von 2|2 of 2/);
  await expect(page.getByRole('link', { name: 'first.txt', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'second.txt', exact: true })).toBeVisible();
});

test('#434b: "Upload" → "Folder…" uploads a folder with a subfolder and keeps its paths', async ({ page }, info) => {
  const dir = await ownFolder(page, info, 'folder');
  await uploadButton(page).click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), entry(page, FOLDER).click()]);
  expect(await chooser.element().getAttribute('data-testid')).toBe('upload-folder-input');
  const scratch = mkdtempSync(join(tmpdir(), 'files-e2e-434b-'));
  try {
    const album = join(scratch, 'Album');
    mkdirSync(join(album, 'Sommer 2026'), { recursive: true });
    writeFileSync(join(album, 'a.txt'), 'top level');
    writeFileSync(join(album, 'Sommer 2026', 'b.txt'), 'second level');
    await chooser.setFiles(album);
    await expect(status(page)).toContainText(/2 von 2|2 of 2/);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  await page.getByRole('button', { name: 'Album', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/home${dir}/Album$`));
  await expect(page.getByRole('link', { name: 'a.txt', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Sommer 2026', exact: true }).click();
  await expect(page.getByRole('link', { name: 'b.txt', exact: true })).toBeVisible();
});

test('#434b: the keyboard reaches "Upload", opens it with Enter or Space and picks "Folder…" with the arrows', async ({ page }, info) => {
  await ownFolder(page, info, 'keys');
  // Tab from "New folder" lands on "Upload": no hidden input is in between.
  await actions(page).getByRole('button', { name: /^(Neuer Ordner|New folder)$/ }).focus();
  await page.keyboard.press('Tab');
  await expect(uploadButton(page)).toBeFocused();
  await page.keyboard.press('Space');
  await expect(menu(page)).toBeVisible();
  await expect(entry(page, FILES)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(uploadButton(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(entry(page, FILES)).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(entry(page, FOLDER)).toBeFocused();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Enter')]);
  expect(await chooser.element().getAttribute('data-testid')).toBe('upload-folder-input');
  await expect(uploadButton(page)).toBeFocused();
});

test('#434b: after the collision dialog of an upload from the menu the focus is back on "Upload"', async ({ page }, info) => {
  await ownFolder(page, info, 'collide');
  const pick = async (text: string) => {
    await uploadButton(page).click();
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), entry(page, FILES).click()]);
    await chooser.setFiles([file('same.txt', text)]);
  };
  await pick('old');
  await expect(status(page)).toContainText(/1 von 1|1 of 1/);
  await page.getByRole('button', { name: /^(Meldung schließen|Dismiss message)$/ }).click();
  await pick('new');
  const dialog = page.getByRole('dialog', { name: /schon vergeben|bereits vergeben|already taken/ });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(uploadButton(page)).toBeFocused();
});
