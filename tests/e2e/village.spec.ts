import { type Browser, type BrowserContext, expect, test } from "@playwright/test";
import { myName, open, select, walkTo } from "./helpers";

// extra players get their own browser context; close them after each test so the next one starts alone
const contexts: BrowserContext[] = [];
const player = async (browser: Browser) => { const c = await browser.newContext(); contexts.push(c); return c.newPage(); };
test.afterEach(async () => { await Promise.all(contexts.splice(0).map((c) => c.close())); });

test("the game loads, connects and the shared clock runs", async ({ page }) => {
  const errors = await open(page);
  await expect(page.locator("#mode")).toHaveText("mock");
  await expect(page.locator("canvas")).toBeVisible();
  const t0 = await page.locator("#clock").innerText();
  await expect.poll(() => page.locator("#clock").innerText(), { timeout: 5_000 }).not.toBe(t0);
  await expect(page.locator("#log li").first()).toBeVisible({ timeout: 20_000 });
  expect(errors).toEqual([]);
});

test("two players see each other in the same village", async ({ browser }) => {
  const a = await player(browser);
  const b = await player(browser);
  await open(a); await open(b);
  await expect(a.locator("#online")).toHaveText("2 online");
  await expect(b.locator("#online")).toHaveText("2 online");
  expect(await myName(a)).not.toBe(await myName(b));
  await expect.poll(() => a.evaluate(() => (window as any).__aiv.world().others.length)).toBe(1);
  await b.close();
  await expect(a.locator("#online")).toHaveText("1 online", { timeout: 5_000 });
});

test("chat is locked until you walk over, then the villager answers", async ({ page }) => {
  await open(page);
  await select(page, "v8");
  await expect(page.locator("#card h3")).toBeVisible();
  await expect(page.locator("#chatinput")).toBeDisabled();
  await walkTo(page, "v8");
  await expect(page.locator("#chatinput")).toBeEnabled({ timeout: 5_000 });
  await page.fill("#chatinput", "What are you up to today?");
  await page.press("#chatinput", "Enter");
  await expect(page.locator("#chatlog p").last()).toContainText("mock", { timeout: 15_000 });
  await expect(page.locator("#card")).toContainText(/asked me: What are you up to today\?/, { timeout: 10_000 });
});

test("what one player says shows up in the other player's village log", async ({ browser }) => {
  const a = await player(browser);
  const b = await player(browser);
  await open(a); await open(b);
  await select(a, "v7");
  await walkTo(a, "v7");
  await expect(a.locator("#chatinput")).toBeEnabled({ timeout: 5_000 });
  await a.fill("#chatinput", "a white stag is drinking at the dock");
  await a.press("#chatinput", "Enter");
  await expect(b.locator("#log")).toContainText("white stag", { timeout: 15_000 });
  await expect(b.locator("#log")).toContainText(await myName(a));
});

test("chat text is shown as text, never run as HTML", async ({ page }) => {
  await open(page);
  await select(page, "v6");
  await walkTo(page, "v6");
  await expect(page.locator("#chatinput")).toBeEnabled({ timeout: 5_000 });
  let alerted = false;
  page.on("dialog", (d) => { alerted = true; void d.dismiss(); });
  await page.fill("#chatinput", `<img src=x onerror="alert(1)">`);
  await page.press("#chatinput", "Enter");
  await expect(page.locator("#chatlog")).toContainText("<img src=x", { timeout: 10_000 });
  await expect(page.locator("#chatlog img, #log img")).toHaveCount(0);
  expect(alerted).toBe(false);
});

test("the village pauses when nobody is online and resumes where it was", async ({ page, request }) => {
  await open(page);
  await page.waitForTimeout(2_000);
  await page.close();
  await expect.poll(async () => (await (await request.get("/api/health")).json()).players, { timeout: 5_000 }).toBe(0);
  const paused = (await (await request.get("/api/health")).json()).game_time;
  await new Promise((r) => setTimeout(r, 3_000));
  expect((await (await request.get("/api/health")).json()).game_time).toBe(paused);   // no ticks while empty
});

test("the server rejects a teleport and the client snaps back", async ({ page }) => {
  await open(page);
  const before = await page.evaluate(() => ({ ...(window as any).__aiv.world().me }));
  await page.evaluate(() => {   // cheat: jump across the map and tell the server
    const w = (window as any).__aiv.world();
    w.me.x = 2; w.me.y = 2;
    (window as any).__aiv.scene.hooks.onMove(2, 2);
  });
  await expect.poll(() => page.evaluate(() => { const m = (window as any).__aiv.world().me; return [m.x, m.y]; }), { timeout: 5_000 })
    .toEqual([before.x, before.y]);
});

test("errand loop: ask the baker, deliver to the right villager, earn hearts that survive a reload", async ({ page }) => {
  await open(page);
  await select(page, "v1");
  await walkTo(page, "v1");
  await page.locator('#card button[data-act="errand"]').click();
  const errand = page.locator("#errands li[data-to]");
  await expect(errand).toHaveCount(1, { timeout: 5_000 });
  const to = (await errand.getAttribute("data-to"))!;
  await errand.click();                                            // selects the recipient
  await walkTo(page, to);
  await page.locator('#card button[data-act="deliver"]').click();
  await expect(page.locator("#score")).toHaveText("❤ 2 · ✔ 1", { timeout: 5_000 });
  await expect(page.locator("#errands li[data-to]")).toHaveCount(0);
  const name = await myName(page);
  await page.reload();                                             // same browser token: same player
  await expect(page.locator("#score")).toHaveText("❤ 2 · ✔ 1", { timeout: 15_000 });
  await expect(page.locator("#you")).toHaveText(name);
});

test("the chat can be hidden and opened again, and the card closes with × or Esc", async ({ page }) => {
  await open(page);
  await select(page, "v8");
  await expect(page.locator("#chat")).toBeVisible();
  await page.click("#chatclose");
  await expect(page.locator("#chat")).toBeHidden();
  await page.click('#card button[data-ui="chat"]');
  await expect(page.locator("#chat")).toBeVisible();
  await page.click('#card button[data-ui="close"]');
  await expect(page.locator("#card")).toHaveClass(/empty/);
  await expect(page.locator("#chat")).toBeHidden();
  await select(page, "v8");
  await page.keyboard.press("Escape");
  await expect(page.locator("#card")).toHaveClass(/empty/);
});
