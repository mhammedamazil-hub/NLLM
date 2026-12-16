import { test, expect } from "@playwright/test";

/**
 * Enforces the minimalist design contract on the Home surface:
 * one primary action, four hero elements, ≤3 cards per row, utilities in the
 * footer, one accent colour, two font families, and no competing composer.
 */
test("Home follows the one-primary-action, progressive-disclosure contract", async ({ page }) => {
  await page.goto("/");
  const home = page.locator("main.home");
  await expect(home).toBeVisible();

  // Exactly one primary (gold) action on the page.
  await expect(home.locator(".btn-gold")).toHaveCount(1);
  await expect(home.locator(".home-hero .btn-gold")).toHaveText("New notebook");

  // Hero = headline, subheadline, one CTA + one low-contrast link, one visual.
  await expect(home.locator(".home-hero h1")).toHaveCount(1);
  await expect(home.locator(".home-hero > .home-hero-copy > p")).toHaveCount(1);
  await expect(home.locator(".home-hero .home-link")).toHaveCount(1);
  await expect(home.locator(".home-hero-visual img")).toHaveCount(1);
  await expect(home.locator(".home-hero .btn-outline, .home-hero .btn-primary")).toHaveCount(0);

  // No competing composer on the landing surface.
  await expect(home.getByLabel("Ask a question about your sources")).toHaveCount(0);

  // Utilities are demoted to the footer, not competing in the hero.
  const footer = home.locator(".home-footer");
  await expect(footer).toContainText("Local-first");
  await expect(footer.getByRole("button", { name: "Export", exact: true })).toBeVisible();

  // 60-30-10: the accent is not applied to decorative benefit copy.
  const benefits = home.locator(".home-benefits strong");
  await expect(benefits).toHaveCount(3);
  const colour = await benefits.first().evaluate((el) => getComputedStyle(el).color);
  expect(colour).not.toMatch(/217, 169, 85/); // gold is reserved for primary actions

  // Typography: at most two font families in rendered text.
  const families = await page.evaluate(() => {
    const set = new Set<string>();
    document.querySelectorAll("h1,h2,h3,p,li,strong,small,a,button").forEach((el) => {
      if (!(el as HTMLElement).offsetParent) return;
      set.add(getComputedStyle(el).fontFamily.split(",")[0].trim());
    });
    return [...set];
  });
  expect(families.length).toBeLessThanOrEqual(2);
});

test("Home grid stays ≤3 columns and never overflows", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Load sample notebook" }).click();
  await page.getByRole("button", { name: "Home", exact: true }).click();
  for (const width of [390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const columns = await page.locator(".home-cards").evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(" ").length);
    expect(columns).toBeLessThanOrEqual(3);
    const benefits = await page.locator(".home-benefits").evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(" ").length);
    expect(benefits).toBeLessThanOrEqual(3);
  }
  await page.screenshot({ path: "artifacts/audit/home-minimal.png", fullPage: false });
});
