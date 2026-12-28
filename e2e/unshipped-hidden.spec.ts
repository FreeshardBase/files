import { expect, test, type Page } from '@playwright/test';

// files#432, #434, #439 (factory #469): Files 1.0 ships without cloud providers, so the shell shows nothing of the
// cloud accounts: no "Cloud accounts" and no "Move to the shard" in the sidebar, no cloud section on the storage page,
// and their addresses land on the file view. The switch is the provider list of GET /api/v1/connections: the main
// e2e server has none, the cloud server (e2e/cloudServer.ts) has the fake one and keeps the cloud UI. The header has no
// "Sign out" (the shard's single sign-on signs the member in again at once); Settings still signs out. An empty folder
// has no upload button of its own; its sentence points to "Upload" in the toolbar and to dragging files in.

async function signedIn(page: Page) {
  await page.goto('/home');
  await expect(page.getByRole('navigation', { name: /Pfad|Path/ })).toBeVisible();
}

test('#432: the header has no "Sign out", Settings still has it', async ({ page }, info) => {
  await signedIn(page);
  const banner = page.getByRole('banner');
  // The header is complete before the absence counts: its user sits at its end on every screen. The shortcuts
  // button only exists for a keyboard, so it marks the complete header on the desktop alone.
  await expect(banner.locator('.app-user')).toBeVisible();
  if (info.project.name !== 'mobile-chrome') {
    await expect(banner.getByRole('button', { name: /^(Tastenkürzel|Keyboard shortcuts)$/ })).toBeVisible();
  }
  await expect(banner.getByRole('button', { name: /^(Abmelden|Sign out)$/ })).toHaveCount(0);
  await page.goto('/settings');
  await expect(page.getByRole('main').getByRole('button', { name: /^(Abmelden|Sign out)$/ })).toBeVisible();
});
