import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { noSidewaysScroll } from './helpers';

// The page at /sound/: how the file is kept sound, reached from the home page's footer.

test('is reached from the footer, and links back home', async ({ page }) => {
  await page.goto('/');
  await page
    .getByRole('contentinfo')
    .getByRole('link', { name: 'How the file is kept sound' })
    .click();
  await expect(page).toHaveURL(/\/sound\/$/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'How the file is kept sound' }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'What doesn’t hold yet' })).toBeVisible();
  await page.getByRole('link', { name: /home$/ }).click();
  await expect(page.locator('#hero-title')).toBeVisible();
});

for (const scheme of ['light', 'dark'] as const) {
  test(`has no serious or critical accessibility violations, ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/sound/');
    const { violations } = await new AxeBuilder({ page }).analyze();
    const bad = violations.filter(({ impact }) => impact === 'serious' || impact === 'critical');
    expect(
      bad.map(({ id, nodes }) => `${id}: ${nodes.map((n) => n.target.join(' ')).join(', ')}`),
    ).toEqual([]);
  });
}

for (const width of [320, 375, 768, 1120]) {
  test(`fits ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/sound/');
    expect(await noSidewaysScroll(page)).toBe(true);
  });
}

// With SITE_URL set, as the deploy sets it (CI builds the smoke test's site so), the page names
// itself, not the home page, as its canonical address, and has the site's social image.
test('has its own canonical link and a social image', async ({ page, request }) => {
  const site = process.env.SITE_URL;
  test.skip(!site, 'the site was built without SITE_URL');
  await page.goto('/sound/');
  const base = `${site!.replace(/\/$/, '')}/`;
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `${base}sound/`);
  await expect(page.locator('meta[property="og:url"]')).toHaveAttribute('content', `${base}sound/`);
  const image = await page.locator('meta[property="og:image"]').getAttribute('content');
  expect(image).toBe(`${base}opengraph-image.png`);
  expect((await request.get(new URL(image!).pathname)).ok()).toBe(true);
  await page.goto('/');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', base);
  // The home page's image too, with the base path once (Next's file convention put it in twice).
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
    'content',
    `${base}opengraph-image.png`,
  );
});
