import { expect, test } from "@playwright/test";
import { open } from "./helpers";

test("on a phone the panel sits below the game and tapping the ground walks", async ({ page }) => {
  await open(page);
  const game = await page.locator("#game").boundingBox(), panel = await page.locator("#panel").boundingBox();
  expect(panel!.y).toBeGreaterThanOrEqual(game!.y + game!.height - 1);
  const start = await page.evaluate(() => ({ ...(window as any).__aiv.world().me }));
  const canvas = await page.locator("canvas").boundingBox();
  await page.locator("canvas").tap({ position: { x: canvas!.width * 0.5, y: canvas!.height * 0.2 } });   // toward the north road
  await expect.poll(() => page.evaluate(() => (window as any).__aiv.world().me.y), { timeout: 5_000 }).toBeLessThan(start.y);
});
