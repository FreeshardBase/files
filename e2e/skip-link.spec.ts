import { expect, test } from '@playwright/test';

// #369: a keyboard user reaches the file list with at most two Tab presses. The first Tab stop of the shell is a
// "Skip to content" link, out of sight until it has the focus; Enter on it focuses the folder content, so the next Tab
// lands on the list's first control instead of walking through the header and every sidebar entry.
test('#369: the first Tab stop is a skip link, visible on focus, and the next Tab is inside the file list', async ({ page }) => {
  await page.goto('/home');
  const content = page.getByRole('region', { name: /^(Inhalt von|Contents of) / }).first();
  await expect(content).toBeVisible();
  const skip = page.getByRole('link', { name: /^(Zum Inhalt springen|Skip to content)$/ });
  const inView = () => skip.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth;
  });

  await page.keyboard.press('Tab');
  await expect(skip).toBeFocused();
  expect(await inView()).toBe(true);

  await page.keyboard.press('Enter');
  await expect(content).toBeFocused();
  // Without the focus the link is out of sight again.
  expect(await inView()).toBe(false);

  await page.keyboard.press('Tab');
  expect(await content.evaluate((el) => el !== document.activeElement && el.contains(document.activeElement))).toBe(true);
});
