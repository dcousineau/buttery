import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.goto("/design/index.html");
  await expect(page.getByRole("heading", { name: "Design system" })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
});
test("split view uses the remaining width inside the shell", async ({ page }) => {
  const split = page.getByTestId("split");
  for (const width of [1024, 960, 959, 768, 720, 719, 390, 320]) {
    await split.evaluate((node, w) => (node.style.width = w + "px"), width);
    await expect(split.getByText("Collections")).toBeVisible({ visible: width >= 960 });
    await expect(split.getByRole("button", { name: "Lemon pasta" })).toBeVisible({ visible: width >= 720 });
    await expect(split.getByRole("button", { name: "All recipes" })).toBeVisible({ visible: width < 720 });
    expect(await split.locator("section").evaluate((el) => el.clientWidth)).toBeGreaterThanOrEqual(Math.min(width, 360));
  }
  await split.getByRole("button", { name: "All recipes" }).click();
  await expect(split.getByRole("heading")).toBeHidden();
  await split.getByRole("button", { name: "Lemon pasta" }).click();
  await expect(split.getByRole("heading")).toBeVisible();
});
test("selection, clear focus and reduced motion", async ({ page }) => {
  const days = page.getByRole("button", { name: "Days", exact: true });
  await days.click();
  await expect(days).toHaveAttribute("aria-pressed", "true");
  const search = page.getByRole("searchbox");
  await search.fill("toast");
  await page.getByRole("button", { name: "Clear the search" }).click();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");
  await expect(search.locator("..")).toHaveCSS("outline-width", "3px");
  const button = page.getByRole("button", { name: "Favorites" });
  await button.hover();
  await expect(button).toHaveCSS("translate", "none");
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
});
test("dialog changes layout without losing edits", async ({ page }) => {
  await page.getByRole("button", { name: "Edit dinner" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading")).toHaveCSS("font-size", "24px");
  await dialog.getByRole("button", { name: "Increase dinner servings" }).click();
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(dialog).toHaveCSS("width", "390px");
  await expect(dialog.getByRole("textbox", { name: "dinner servings" })).toHaveValue("5");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.getByText("Start cooking").click();
  await expect(dialog.getByRole("heading", { name: "Lemon pasta" })).toHaveCSS("font-size", "36px");
  await dialog.getByRole("button", { name: "Increase scale" }).click();
  await expect(dialog.getByText("Serves 6")).toBeVisible();
  await dialog.getByRole("button", { name: "Start cooking" }).click();
  await expect(dialog.getByText("Zest the lemons into a bowl.")).toBeVisible();
  await expect(dialog.getByText("Finish")).toHaveCSS("height", "64px");
});
for (const width of [390, 1024]) {
  test("planning controls at " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const planning = page.locator("section").filter({ hasText: "Planning dinner" });
    for (const theme of ["light", "dark"]) {
      if (theme === "dark") await page.getByRole("button", { name: "Dark theme" }).click();
      await expect(planning).toHaveScreenshot("planning-" + width + "-" + theme + ".png");
    }
  });
}
test.describe("touch", () => {
  test.use({ hasTouch: true });
  test("touch density works on narrow and wide screens", async ({ page }) => {
    for (const width of [320, 390, 1024]) {
      await page.setViewportSize({ width, height: 800 });
      expect(await page.locator("main").evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(width);
      for (const name of ["Week", "Favorites", "Edit dinner"]) {
        expect((await page.getByRole("button", { name, exact: true }).boundingBox())?.height).toBeGreaterThanOrEqual(44);
      }
    }
  });
});
