// Browser smoke test: loads the game in real Chrome, runs it at 4x, clicks a villager, walks over, chats.
// usage: node scripts/smoke.mjs [url]   (the dev server must be running)
import { chromium } from "playwright-core";
const url = process.argv[2] ?? "http://localhost:5173/";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1400, height: 800 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(url);
await page.click(`button[data-speed="${process.env.SPEED ?? 4}"]`);
await page.waitForTimeout(20000);
const clock = await page.textContent("#clock");
const logItems = await page.$$eval("#log li", (l) => l.map((x) => x.textContent));
// select the first awake villager, stand next to them, and talk
const target = await page.evaluate(() => {
  const { village, scene, select } = window.__aiv;
  const s = village.villagers.find((v) => !v.asleep);
  scene.playerTile = { x: s.pos.x, y: s.pos.y + 1 };
  select(s.v.id);
  return s.v.name;
});
await page.waitForTimeout(1500);   // one tick so chat access refreshes
const chatEnabled = await page.isEnabled("#chatinput");
let reply = null;
if (chatEnabled) {
  await page.fill("#chatinput", "Hello! What are you working on today?");
  await page.press("#chatinput", "Enter");
  await page.waitForSelector("#chatlog p:nth-child(2)", { timeout: 30000 });
  reply = await page.textContent("#chatlog p:nth-child(2)");
}
const card = await page.textContent("#card");
const sources = await page.evaluate(() => {
  const by = {};
  for (const { d } of window.__aiv.village.decisions) {
    const k = d.budget ? `scripted (${d.budget})` : d.fallback ? `${d.source} (model failed)` : d.source;
    by[k] = (by[k] ?? 0) + 1;
  }
  return by;
});
await page.screenshot({ path: process.env.SHOT ?? "/tmp/aiv-run.png" });
console.log(JSON.stringify({ clock, mode: await page.textContent("#mode"), logCount: logItems.length, target, sources, chatEnabled, reply, cardHasPlayerMemory: /visitor|player|told me/i.test(card ?? ""), log: logItems.slice(0, 6), errors }, null, 2));
await browser.close();
process.exit(errors.length || !chatEnabled || !reply ? 1 : 0);
