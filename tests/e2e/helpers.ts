import { expect, type Page } from "@playwright/test";

export async function open(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto("/");
  await expect(page.locator("#online")).toContainText("online", { timeout: 15_000 });
  return errors;
}

/** walk (with the real tap-to-walk code path and server-validated steps) until next to a villager */
export async function walkTo(page: Page, villagerId: string) {
  await expect.poll(async () => page.evaluate((id) => {
    const { world, scene } = (window as any).__aiv;
    const w = world(), v = w.get(id);
    scene.target = { x: v.pos.x, y: v.pos.y + 1 };
    return w.near(id);
  }, villagerId), { timeout: 40_000, intervals: [500] }).toBe(true);
}

export const select = (page: Page, id: string) => page.evaluate((v) => (window as any).__aiv.select(v), id);
export const myName = (page: Page) => page.locator("#you").innerText();
