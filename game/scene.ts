// Draws the shared village. The server runs the simulation; this file renders the latest snapshot,
// moves this player's star locally, and reports each step to the server. All art is drawn in code
// (no image assets), in one warm palette.
import Phaser from "phaser";
import { GRID, isBlocked, OPEN_AIR, type Place, PLACES } from "../agents/world";
import type { ClientWorld, ViewVillager } from "./client-world";

export const TILE = 22;
/** one colour per villager, shared with the side panel's avatars */
export const COLORS = [0xe07a5f, 0x3d85c6, 0x81b29a, 0xf2cc8f, 0x9b72cf, 0xe5989b, 0x4fb3bf, 0xc9844a];
export const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;
const px = (tile: number) => tile * TILE + TILE / 2;
/** draw at the screen's real pixel density so text and shapes stay sharp when the canvas is scaled up */
export const ZOOM = Math.min(3, Math.max(1, Math.ceil((window.devicePixelRatio || 1) * 1.5)));
const TEXT = { resolution: ZOOM, fontFamily: "system-ui, -apple-system, 'Segoe UI', sans-serif" };

const PAL = {
  grass: 0x9ccc6c, grass2: 0x93c464, tuft: 0x7cb052, path: 0xecdcb0, pathEdge: 0xcfb787,
  water: 0x5bb4d8, wave: 0xa8dcee, sand: 0xf1e0ae, wall: 0xf5ead2, outline: 0x5b4636, window: 0x9fd7ee,
  glow: 0xffd56b, door: 0x7a4b2a, wood: 0xb98b5b, stone: 0xb5ada3, hedge: 0x5e9a46, soil: 0x9a7149,
};
const ROOF: Record<string, number> = { bakery: 0xd0603f, forge: 0x6d6a75, school: 0xc0483f, clinic: 0x4f8fc0, market: 0xe0a03a,
                                       cafe: 0x8d5a9e, dock: 0x6f8f9f, gate: 0x8f877d };
const HOUSE_ROOFS = [0xc8553d, 0x7a6fb0, 0x4f8f6b, 0xd08c3a];
const ROADS = { rows: [7, 8, 15, 16], cols: [11, 19, 20, 28], colFrom: 6, colTo: 26 };

const ROLE_ICON: Record<string, string> = { baker: "🍞", blacksmith: "🔨", healer: "🩺", herbalist: "🌿", teacher: "📚",
                                            guard: "🛡️", fisher: "🎣", trader: "💰" };
const PLACE_ICON: Record<string, string> = { cafe: "☕", park: "🌳", market: "🛒", garden: "🌿", dock: "⚓", school: "📚",
                                             clinic: "🩺", bakery: "🍞", forge: "🔨", gate: "🛡️" };

/** what the villager is up to, as one icon above their head */
export function activityIcon(v: ViewVillager): string {
  if (v.asleep) return "💤";
  if (v.doing.startsWith("talking")) return "💬";
  if (v.walking) return "";
  if (v.place === v.workplace) return ROLE_ICON[v.role] ?? "";
  if (v.place?.startsWith("house")) return "🏠";
  return (v.place && PLACE_ICON[v.place]) ?? "";
}

/** a small deterministic random generator, so the decorations are the same for everyone */
function rng(seed: number) { return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32); }

interface Sprite { body: Phaser.GameObjects.Container; figure: Phaser.GameObjects.Container; status: Phaser.GameObjects.Text;
                   name: Phaser.GameObjects.Text; ring: Phaser.GameObjects.Ellipse; marker: Phaser.GameObjects.Text;
                   bubble: Phaser.GameObjects.Container; bubbleText: Phaser.GameObjects.Text; bubbleBg: Phaser.GameObjects.Graphics;
                   said: string; phase: number }

export interface SceneHooks {
  onSelect(id: string): void;
  onMove(x: number, y: number): void;
}

export class VillageScene extends Phaser.Scene {
  private sprites = new Map<string, Sprite>();
  private others = new Map<string, Phaser.GameObjects.Container>();
  private player!: Phaser.GameObjects.Container;
  private night!: Phaser.GameObjects.Rectangle;
  private glow!: Phaser.GameObjects.Graphics;
  private waves!: Phaser.GameObjects.Graphics;
  private keys!: Record<string, Phaser.Input.Keyboard.Key>;
  private moveCooldown = 0;
  /** click/tap-to-walk destination (mobile has no keyboard) */
  target: { x: number; y: number } | null = null;

  constructor(private world: ClientWorld, private hooks: SceneHooks) { super("village"); }

  create() {
    this.cameras.main.setZoom(ZOOM).centerOn((GRID.w * TILE) / 2, (GRID.h * TILE) / 2);
    this.drawGround();
    this.waves = this.add.graphics().setDepth(1);
    this.glow = this.add.graphics().setDepth(9);
    for (const p of PLACES) this.drawPlace(p);
    this.world.villagers.forEach((v, i) => this.sprites.set(v.id, this.makeVillager(v, COLORS[i % COLORS.length])));
    this.player = this.makeStar(this.world.me.x, this.world.me.y, 0xffffff, "you").setDepth(6);
    this.night = this.add.rectangle(0, 0, GRID.w * TILE, GRID.h * TILE, 0x14204a, 0).setOrigin(0).setDepth(8);
    this.keys = this.input.keyboard!.addKeys("W,A,S,D,UP,DOWN,LEFT,RIGHT", false) as Record<string, Phaser.Input.Keyboard.Key>;
    this.input.on("pointerdown", (p: Phaser.Input.Pointer, over: unknown[]) => {
      if (over.length) return;   // clicked a villager
      this.target = { x: Math.floor(p.worldX / TILE), y: Math.floor(p.worldY / TILE) };
    });
  }

  // ── the map ─────────────────────────────────────────────────────────────────────────────────────────
  private drawGround() {
    const g = this.add.graphics().setDepth(0), r = rng(7), W = GRID.w * TILE, H = GRID.h * TILE;
    g.fillStyle(PAL.grass).fillRect(0, 0, W, H);
    for (let y = 0; y < GRID.h; y++) for (let x = 0; x < GRID.w; x++) if ((x + y) % 2) g.fillStyle(PAL.grass2, 0.5).fillRect(x * TILE, y * TILE, TILE, TILE);
    // roads: edge colour first, then the path on top, so crossings join cleanly
    const rows = ROADS.rows.map((y) => [0, y * TILE, W, TILE] as const);
    const cols = ROADS.cols.map((x) => [x * TILE, ROADS.colFrom * TILE, TILE, (ROADS.colTo - ROADS.colFrom) * TILE] as const);
    g.fillStyle(PAL.pathEdge);
    for (const [x, y, w, h] of [...rows, ...cols]) g.fillRoundedRect(x - 2, y - 2, w + 4, h + 4, 6);
    g.fillStyle(PAL.path);
    for (const [x, y, w, h] of [...rows, ...cols]) g.fillRoundedRect(x, y, w, h, 5);
    for (let i = 0; i < 160; i++) {   // pebbles on the roads
      const [x, y, w, h] = [...rows, ...cols][i % (rows.length + cols.length)];
      g.fillStyle(PAL.pathEdge, 0.7).fillCircle(x + r() * w, y + r() * h, 1 + r());
    }
    // the harbour: sand, then water
    g.fillStyle(PAL.sand).fillRoundedRect(34 * TILE - 4, 19 * TILE - 4, 6 * TILE + 8, 9 * TILE + 8, 10);
    g.fillStyle(PAL.water).fillRoundedRect(35 * TILE, 20 * TILE, 5 * TILE, 8 * TILE, { tl: 12, tr: 0, bl: 0, br: 0 });
    g.fillStyle(PAL.wood).fillRect(36.6 * TILE, 19 * TILE, TILE * 0.8, 3.2 * TILE);   // a little pier
    g.lineStyle(1, PAL.outline, 0.35);
    for (let y = 19 * TILE + 5; y < 22.2 * TILE; y += 5) g.lineBetween(36.6 * TILE, y, 37.4 * TILE, y);
    // grass tufts and flowers on open grass, away from roads and buildings
    const busy = (x: number, y: number) => ROADS.rows.includes(y) || (ROADS.cols.includes(x) && y >= ROADS.colFrom && y < ROADS.colTo)
      || PLACES.some((p) => x >= p.x - 1 && x <= p.x + p.w && y >= p.y - 1 && y <= p.y + p.h) || (x >= 34 && y >= 19);
    const flowers = [0xffffff, 0xffd166, 0xef476f, 0xc77dff];
    for (let i = 0; i < 260; i++) {
      const x = Math.floor(r() * GRID.w), y = Math.floor(r() * GRID.h);
      if (busy(x, y)) continue;
      const cx = x * TILE + r() * TILE, cy = y * TILE + r() * TILE;
      if (r() < 0.6) { g.fillStyle(PAL.tuft).fillTriangle(cx - 3, cy + 2, cx, cy - 4, cx + 1, cy + 2).fillTriangle(cx, cy + 2, cx + 3, cy - 3, cx + 4, cy + 2); }
      else { g.fillStyle(flowers[i % flowers.length]).fillCircle(cx, cy, 1.8); g.fillStyle(0xffe08a).fillCircle(cx, cy, 0.7); }
    }
    for (let i = 0; i < 30; i++) {   // trees around the edges of the village
      const x = Math.floor(r() * GRID.w), y = Math.floor(r() * GRID.h);
      if (busy(x, y) || !(x < 2 || x > 36 || y < 2 || y > 25 || (y > 19 && x > 12 && x < 18))) continue;
      this.tree(g, px(x), px(y), 7 + r() * 3);
    }
  }

  private tree(g: Phaser.GameObjects.Graphics, x: number, y: number, size: number) {
    g.fillStyle(0x000000, 0.15).fillEllipse(x + 2, y + size * 0.9, size * 1.8, size * 0.7);
    g.fillStyle(0x8a5a3b).fillRect(x - 1.5, y, 3, size * 0.9);
    g.fillStyle(0x4f8f3e).fillCircle(x, y - size * 0.2, size);
    g.fillStyle(0x6aad4f).fillCircle(x - size * 0.3, y - size * 0.5, size * 0.6);
  }

  private drawPlace(p: Place) {
    const g = this.add.graphics().setDepth(2);
    const x = p.x * TILE, y = p.y * TILE, w = p.w * TILE, h = p.h * TILE;
    if (p.id === "park") {
      g.fillStyle(PAL.hedge).fillRoundedRect(x - 2, y - 2, w + 4, h + 4, 10);
      g.fillStyle(0x8fc862).fillRoundedRect(x + 1, y + 1, w - 2, h - 2, 8);
      g.fillStyle(PAL.path, 0.9).fillRect(x + w / 2 - 5, y + 2, 10, h - 4).fillRect(x + 2, y + h / 2 - 5, w - 4, 10);
      g.fillStyle(PAL.stone).fillCircle(x + w / 2, y + h / 2, 11);
      g.fillStyle(PAL.water).fillCircle(x + w / 2, y + h / 2, 8);
      g.fillStyle(PAL.wave).fillCircle(x + w / 2 - 2, y + h / 2 - 2, 3);
      for (const [tx, ty] of [[0.12, 0.2], [0.88, 0.22], [0.1, 0.8], [0.9, 0.78], [0.3, 0.15], [0.7, 0.85]]) this.tree(g, x + tx * w, y + ty * h, 8);
      g.fillStyle(PAL.wood).fillRect(x + w * 0.62, y + h * 0.18, 18, 5);   // a bench
    } else if (p.id === "garden") {
      g.fillStyle(0xc9a26b).fillRoundedRect(x - 2, y - 2, w + 4, h + 4, 6);
      g.fillStyle(PAL.soil).fillRoundedRect(x + 1, y + 1, w - 2, h - 2, 4);
      const r = rng(3), crops = [0x6aad4f, 0x8bc34a, 0x4f8f3e];
      for (let row = 0; row < 4; row++) {
        const cy = y + 9 + row * ((h - 14) / 3);
        g.fillStyle(0x7d5a3a).fillRect(x + 4, cy - 1, w - 8, 3);
        for (let cx = x + 8; cx < x + w - 6; cx += 9) {
          g.fillStyle(crops[(row + cx) % 3]).fillCircle(cx, cy - 2, 3.5);
          if (r() < 0.3) g.fillStyle([0xef476f, 0xffd166, 0xc77dff][row % 3]).fillCircle(cx + 1, cy - 4, 1.5);
        }
      }
    } else {
      this.building(g, p);
    }
    const isHouse = p.kind === "home";
    const owner = isHouse ? this.world.villagers.find((v) => v.home === p.id)?.name : null;
    const text = isHouse ? (owner ? `${owner}'s` : "") : `${p.emoji} ${p.label}`;
    if (!text) return;
    const roofMid = OPEN_AIR.has(p.id) ? y - 1 : y + h * 0.22;
    const label = this.add.text(x + w / 2, roofMid, text, {
      ...TEXT, fontSize: isHouse ? "8px" : "10px", color: "#fffaf0", fontStyle: "bold",
      backgroundColor: "#3b2c22cc", padding: { x: 4, y: 1 },
    }).setOrigin(0.5).setDepth(3);
    if (label.width > w + 2) label.setScale((w + 2) / label.width);   // a label never sticks out past its building
  }

  private building(g: Phaser.GameObjects.Graphics, p: Place) {
    const x = p.x * TILE, y = p.y * TILE, w = p.w * TILE, h = p.h * TILE;
    const roofH = h * 0.48, wallY = y + roofH - 2, roof = ROOF[p.id] ?? HOUSE_ROOFS[Number(p.id.split("_")[1] ?? 0) % HOUSE_ROOFS.length];
    g.fillStyle(0x000000, 0.18).fillRoundedRect(x + 3, y + 5, w, h, 4);                     // shadow
    g.fillStyle(p.id === "gate" ? PAL.stone : PAL.wall).fillRect(x + 2, wallY, w - 4, y + h - wallY);
    g.lineStyle(1.5, PAL.outline, 0.8).strokeRect(x + 2, wallY, w - 4, y + h - wallY);
    // roof with an overhang and a darker ridge
    g.fillStyle(roof).fillRoundedRect(x - 2, y, w + 4, roofH, { tl: 5, tr: 5, bl: 1, br: 1 });
    g.fillStyle(0x000000, 0.18).fillRect(x - 2, y + roofH - 4, w + 4, 4);
    g.lineStyle(1, 0xffffff, 0.18);
    for (let ly = y + 5; ly < y + roofH - 5; ly += 5) g.lineBetween(x + 1, ly, x + w - 1, ly);
    g.lineStyle(1.5, PAL.outline, 0.8).strokeRoundedRect(x - 2, y, w + 4, roofH, { tl: 5, tr: 5, bl: 1, br: 1 });
    // door (centred on the door tile) and windows either side
    const dx = p.door.x * TILE + TILE / 2, wallH = y + h - wallY;
    g.fillStyle(PAL.door).fillRoundedRect(dx - 5, y + h - Math.min(14, wallH - 2), 10, Math.min(14, wallH - 2), { tl: 4, tr: 4, bl: 0, br: 0 });
    g.fillStyle(0xffd166).fillCircle(dx + 2.5, y + h - 6, 1);
    const winY = wallY + Math.max(3, wallH * 0.2), winSize = Math.min(8, wallH * 0.45);
    for (let wx = x + 7; wx < x + w - 10; wx += 16) {
      if (Math.abs(wx + winSize / 2 - dx) < 10) continue;
      g.fillStyle(PAL.window).fillRect(wx, winY, winSize, winSize);
      g.lineStyle(1.2, PAL.outline, 0.8).strokeRect(wx, winY, winSize, winSize);
      this.glow.fillStyle(PAL.glow).fillRect(wx, winY, winSize, winSize);   // lit at night
    }
    if (p.id === "forge") { g.fillStyle(0x4a4a52).fillRect(x + w - 16, y - 6, 7, 10); g.fillStyle(0xbdbdbd, 0.6).fillCircle(x + w - 12, y - 10, 4); }
    if (p.id === "market") {   // a striped awning
      for (let i = 0; i < w / 8; i++) g.fillStyle(i % 2 ? 0xffffff : 0xd0603f).fillRect(x + i * 8, wallY - 1, 8, 5);
    }
  }

  // ── people ──────────────────────────────────────────────────────────────────────────────────────────
  private makeStar(x: number, y: number, color: number, label: string) {
    return this.add.container(px(x), px(y), [
      this.add.ellipse(0, 9, 16, 6, 0x000000, 0.2),
      this.add.star(0, 0, 5, 4.5, 10, color).setStrokeStyle(2, 0x2b2f3a),
      this.add.text(0, 12, label, { ...TEXT, fontSize: "9px", color: "#fff", fontStyle: "bold", stroke: "#2b2f3a", strokeThickness: 3 }).setOrigin(0.5, 0),
    ]).setDepth(5);
  }

  private makeVillager(v: ViewVillager, color: number): Sprite {
    const dark = Phaser.Display.Color.IntegerToColor(color).darken(30).color;
    const figure = this.add.container(0, 0, [
      this.add.ellipse(0, 3, 14, 13, color).setStrokeStyle(1.5, 0x2b2f3a),
      this.add.circle(0, -6, 5.5, 0xf6d5b0).setStrokeStyle(1.5, 0x2b2f3a),
      this.add.arc(0, -7, 5.5, 180, 360, false, dark),
      this.add.circle(-2, -5.5, 0.8, 0x2b2f3a), this.add.circle(2, -5.5, 0.8, 0x2b2f3a),
    ]);
    const ring = this.add.ellipse(0, 9, 22, 8, 0xffd166, 0).setStrokeStyle(2, 0xffd166).setVisible(false);
    const shadow = this.add.ellipse(0, 9, 14, 5, 0x000000, 0.2);
    const name = this.add.text(0, 12, v.name, { ...TEXT, fontSize: "9px", color: "#fff", fontStyle: "bold", stroke: "#2b2f3a", strokeThickness: 3 }).setOrigin(0.5, 0);
    const status = this.add.text(9, -16, "", { ...TEXT, fontSize: "9px" }).setOrigin(0.5);
    const marker = this.add.text(0, -24, "📩", { ...TEXT, fontSize: "12px" }).setOrigin(0.5).setVisible(false);
    const body = this.add.container(px(v.pos.x), px(v.pos.y), [shadow, ring, figure, name, status, marker]).setDepth(4);
    body.setSize(24, 26).setInteractive({ cursor: "pointer" }).on("pointerdown", () => this.hooks.onSelect(v.id));
    // speech bubbles live on their own top layer, above buildings, labels and other villagers
    const bubbleBg = this.add.graphics();
    const bubbleText = this.add.text(0, 0, "", { ...TEXT, fontSize: "9px", color: "#2b2f3a", wordWrap: { width: 120 }, lineSpacing: 1 }).setOrigin(0.5, 1);
    const bubble = this.add.container(0, 0, [bubbleBg, bubbleText]).setVisible(false).setDepth(10);
    return { body, figure, status, name, ring, marker, bubble, bubbleText, bubbleBg, said: "", phase: Math.random() * Math.PI * 2 };
  }

  update(time: number, dt: number) {
    const recipients = this.world.recipients;
    for (const v of this.world.villagers) this.drawVillager(v, time, recipients.has(v.id));
    this.unstackBubbles();
    this.drawOthers();
    this.movePlayer(dt);
    const me = this.world.me;
    this.player.x += (px(me.x) - this.player.x) * 0.5;
    this.player.y += (px(me.y) - this.player.y) * 0.5;
    const h = this.world.hour + this.world.minute / 60;
    const dark = h < 5 || h >= 22 ? 0.5 : h < 7 ? (7 - h) * 0.25 : h >= 19 ? (h - 19) * 0.16 : 0;
    this.night.setFillStyle(0x14204a, Math.min(0.5, dark));
    this.glow.setAlpha(Math.min(0.9, dark * 1.8));
    this.drawWaves(time);
  }

  private drawWaves(time: number) {
    const g = this.waves.clear().lineStyle(1.2, PAL.wave, 0.8);
    for (let i = 0; i < 7; i++) {
      const y = (20.6 + i) * TILE + Math.sin(time / 900 + i) * 2, x = 35.5 * TILE + ((i * 37) % 60);
      g.beginPath().arc(x, y, 4, Math.PI * 1.1, Math.PI * 1.9).strokePath();
    }
  }

  private drawVillager(v: ViewVillager, time: number, isRecipient: boolean) {
    const sp = this.sprites.get(v.id)!;
    sp.body.x += (px(v.pos.x) - sp.body.x) * 0.15;
    sp.body.y += (px(v.pos.y) - sp.body.y) * 0.15;
    // small signs of life: a bounce while walking, gentle breathing while busy, still while asleep
    const speed = v.walking ? 90 : 600, height = v.asleep ? 0 : v.walking ? 2.5 : 1;
    sp.figure.y = -Math.abs(Math.sin(time / speed + sp.phase)) * height;
    sp.figure.alpha = v.asleep ? 0.75 : 1;
    sp.status.setText(activityIcon(v));
    const me = this.world.me, close = Math.max(Math.abs(v.pos.x - me.x), Math.abs(v.pos.y - me.y)) <= 6;
    const selected = this.world.selected === v.id;
    sp.name.setVisible(close || selected || isRecipient);   // names only where they help, so the map stays calm
    sp.ring.setVisible(selected);
    sp.marker.setVisible(isRecipient).setY(-26 - Math.abs(Math.sin(time / 250)) * 3);
    const say = v.say ? (v.say.length > 110 ? `${v.say.slice(0, 107)}…` : v.say) : "";
    if (say !== sp.said) { sp.said = say; this.drawBubble(sp, say); }
    const half = (sp.bubbleText.width + 10) / 2, W = GRID.w * TILE;   // keep bubbles inside the map
    sp.bubble.setVisible(Boolean(say)).setPosition(Math.min(W - half - 2, Math.max(half + 2, sp.body.x)), sp.body.y - 22);
  }

  /** bubbles that would cover each other are nudged upwards, so every line stays readable */
  private unstackBubbles() {
    const placed: { x: number; y: number; w: number; h: number }[] = [];
    const shown = [...this.sprites.values()].filter((s) => s.bubble.visible).sort((a, b) => b.body.y - a.body.y);
    for (const sp of shown) {
      const w = sp.bubbleText.width + 10, h = sp.bubbleText.height + 9;
      let y = sp.bubble.y;
      for (let guard = 0; guard < 8; guard++) {
        const hit = placed.find((r) => Math.abs(r.x - sp.bubble.x) < (r.w + w) / 2 && y > r.y - r.h && y - h < r.y);
        if (!hit) break;
        y = hit.y - hit.h - 2;
      }
      sp.bubble.y = y;
      placed.push({ x: sp.bubble.x, y, w, h });
    }
  }

  private drawBubble(sp: Sprite, text: string) {
    sp.bubbleText.setText(text);
    const w = sp.bubbleText.width + 10, h = sp.bubbleText.height + 6;
    sp.bubbleText.setPosition(0, -6);
    sp.bubbleBg.clear()
      .fillStyle(0x000000, 0.15).fillRoundedRect(-w / 2 + 1, -h - 3 + 2, w, h, 6)
      .fillStyle(0xfffdf6).fillRoundedRect(-w / 2, -h - 3, w, h, 6)
      .fillTriangle(-4, -4, 4, -4, 0, 2)
      .lineStyle(1, 0x2b2f3a, 0.35).strokeRoundedRect(-w / 2, -h - 3, w, h, 6);
  }

  private drawOthers() {
    const seen = new Set<string>();
    for (const o of this.world.others) {
      seen.add(o.id);
      let c = this.others.get(o.id);
      if (!c) { c = this.makeStar(o.x, o.y, 0xbfc7ff, o.name).setAlpha(0.85); this.others.set(o.id, c); }
      c.x += (px(o.x) - c.x) * 0.3;
      c.y += (px(o.y) - c.y) * 0.3;
    }
    for (const [id, c] of this.others) if (!seen.has(id)) { c.destroy(); this.others.delete(id); }
  }

  private movePlayer(dt: number) {
    this.moveCooldown -= dt;
    if (this.moveCooldown > 0) return;
    const k = this.keys, me = this.world.me;
    const typing = document.activeElement instanceof HTMLInputElement;   // don't walk while typing in the chat
    let dx = typing ? 0 : (k.D.isDown || k.RIGHT.isDown ? 1 : 0) - (k.A.isDown || k.LEFT.isDown ? 1 : 0);
    let dy = typing ? 0 : (k.S.isDown || k.DOWN.isDown ? 1 : 0) - (k.W.isDown || k.UP.isDown ? 1 : 0);
    if (dx || dy) this.target = null;
    else if (this.target) {
      const tx = Math.sign(this.target.x - me.x), ty = Math.sign(this.target.y - me.y);
      if (!tx && !ty) { this.target = null; return; }
      // slide along walls: the diagonal step first, then each axis alone
      const step = ([[tx, ty], [tx, 0], [0, ty]] as const).find(([a, b]) => (a || b) && !isBlocked(me.x + a, me.y + b));
      if (!step) { this.target = null; return; }
      [dx, dy] = step;
    }
    if (!dx && !dy) return;
    const n = { x: me.x + dx, y: me.y + dy };
    if (n.x < 0 || n.y < 0 || n.x >= GRID.w || n.y >= GRID.h || isBlocked(n.x, n.y)) return;
    me.x = n.x; me.y = n.y;
    this.hooks.onMove(n.x, n.y);
    this.moveCooldown = 110;
  }
}
