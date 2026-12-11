// Draws the shared village. The server runs the simulation; this file renders the latest snapshot,
// moves this player's star locally, and reports each step to the server.
import Phaser from "phaser";
import { clock } from "../agents/memory";
import { GRID, isBlocked, PLACES } from "../agents/world";
import type { ClientWorld, ViewVillager } from "./client-world";

export const TILE = 22;
export const COLORS = [0xe76f51, 0xf4a261, 0x2a9d8f, 0x8ab17d, 0xe9c46a, 0x9b5de5, 0x4cc9f0, 0xf15bb5];
const KIND_COLOR = { work: 0x9c6b4a, public: 0x5f7f9c, home: 0xb5835a } as const;
const px = (tile: number) => tile * TILE + TILE / 2;
/** draw at the screen's real pixel density so text and shapes stay sharp when the canvas is scaled up */
export const ZOOM = Math.min(3, Math.max(1, Math.ceil((window.devicePixelRatio || 1) * 1.5)));
const TEXT = { resolution: ZOOM };

const ROLE_ICON: Record<string, string> = { baker: "🍞", blacksmith: "🔨", healer: "🩺", herbalist: "🌿", teacher: "📚",
                                            guard: "🛡️", fisher: "🎣", trader: "💰" };
const PLACE_ICON: Record<string, string> = { cafe: "☕", park: "🌳", market: "🛒", garden: "🌿", dock: "⚓", school: "📚",
                                             clinic: "🩺", bakery: "🍞", forge: "🔨", gate: "🛡️" };

/** what the villager is up to, as one icon above their head */
export function activityIcon(v: ViewVillager): string {
  if (v.asleep) return "💤";
  if (v.doing.startsWith("talking")) return "💬";
  if (v.walking) return "🚶";
  if (v.place === v.workplace) return ROLE_ICON[v.role] ?? "✨";
  if (v.place?.startsWith("house")) return "🏠";
  return (v.place && PLACE_ICON[v.place]) ?? "✨";
}

interface Sprite { body: Phaser.GameObjects.Container; figure: Phaser.GameObjects.Container; status: Phaser.GameObjects.Text;
                   bubble: Phaser.GameObjects.Text; phase: number }

export interface SceneHooks {
  onSelect(id: string): void;
  onMove(x: number, y: number): void;
}

export class VillageScene extends Phaser.Scene {
  private sprites = new Map<string, Sprite>();
  private others = new Map<string, Phaser.GameObjects.Container>();
  private player!: Phaser.GameObjects.Container;
  private night!: Phaser.GameObjects.Rectangle;
  private clockText!: Phaser.GameObjects.Text;
  private keys!: Record<string, Phaser.Input.Keyboard.Key>;
  private moveCooldown = 0;
  /** click/tap-to-walk destination (mobile has no keyboard) */
  target: { x: number; y: number } | null = null;

  constructor(private world: ClientWorld, private hooks: SceneHooks) { super("village"); }

  create() {
    this.cameras.main.setZoom(ZOOM).centerOn((GRID.w * TILE) / 2, (GRID.h * TILE) / 2);
    const g = this.add.graphics();
    g.fillStyle(0x7fb069).fillRect(0, 0, GRID.w * TILE, GRID.h * TILE);
    g.fillStyle(0xd9c8a0);   // cosmetic roads
    for (const y of [7, 8, 15, 16]) g.fillRect(0, y * TILE, GRID.w * TILE, TILE);
    for (const x of [11, 19, 20, 28]) g.fillRect(x * TILE, 6 * TILE, TILE, 20 * TILE);
    g.fillStyle(0x4f9dd9).fillRect(35 * TILE, 20 * TILE, 5 * TILE, 8 * TILE);   // harbour
    for (const p of PLACES) {
      g.fillStyle(p.id === "park" ? 0x4f8a3c : p.id === "garden" ? 0x6b9e4a : KIND_COLOR[p.kind]);
      g.fillRoundedRect(p.x * TILE, p.y * TILE, p.w * TILE, p.h * TILE, 6);
      g.fillStyle(0x3b2a1e).fillRect(p.door.x * TILE + 6, (p.door.y - 1) * TILE + TILE - 5, TILE - 12, 5);
      // label near the top of the building, so speech bubbles from villagers at the door don't cover it
      this.add.text((p.x + p.w / 2) * TILE, p.y * TILE + 13, `${p.emoji} ${p.label}`, {
        ...TEXT, fontSize: "12px", color: "#fff", fontStyle: "bold", stroke: "#0006", strokeThickness: 3,
      }).setOrigin(0.5);
    }
    this.world.villagers.forEach((v, i) => this.sprites.set(v.id, this.makeVillager(v, COLORS[i % COLORS.length])));
    this.player = this.makeStar(this.world.me.x, this.world.me.y, 0xffffff, "you").setDepth(6);
    this.night = this.add.rectangle(0, 0, GRID.w * TILE, GRID.h * TILE, 0x0b1430, 0).setOrigin(0).setDepth(8);
    this.clockText = this.add.text(8, 6, "", { ...TEXT, fontSize: "13px", color: "#fff", stroke: "#000", strokeThickness: 3 }).setDepth(9);
    this.keys = this.input.keyboard!.addKeys("W,A,S,D,UP,DOWN,LEFT,RIGHT", false) as Record<string, Phaser.Input.Keyboard.Key>;
    this.input.on("pointerdown", (p: Phaser.Input.Pointer, over: unknown[]) => {
      if (over.length) return;   // clicked a villager
      this.target = { x: Math.floor(p.worldX / TILE), y: Math.floor(p.worldY / TILE) };
    });
  }

  private makeStar(x: number, y: number, color: number, label: string) {
    return this.add.container(px(x), px(y), [
      this.add.star(0, 0, 5, 5, 11, color).setStrokeStyle(2, 0x1d2126),
      this.add.text(0, 14, label, { ...TEXT, fontSize: "10px", color: "#fff", stroke: "#000", strokeThickness: 2 }).setOrigin(0.5, 0),
    ]).setDepth(5);
  }

  private makeVillager(v: ViewVillager, color: number): Sprite {
    const figure = this.add.container(0, 0, [
      this.add.circle(0, 0, 9, color).setStrokeStyle(2, 0x1d2126),
      this.add.text(0, 0, v.name[0], { ...TEXT, fontSize: "11px", color: "#1d2126", fontStyle: "bold" }).setOrigin(0.5),
    ]);
    const name = this.add.text(0, 12, v.name, { ...TEXT, fontSize: "10px", color: "#fff", stroke: "#000", strokeThickness: 2 }).setOrigin(0.5, 0);
    const status = this.add.text(0, -20, "", { ...TEXT, fontSize: "13px" }).setOrigin(0.5);
    const body = this.add.container(px(v.pos.x), px(v.pos.y), [figure, name, status]).setDepth(4);
    body.setSize(22, 22).setInteractive({ cursor: "pointer" }).on("pointerdown", () => this.hooks.onSelect(v.id));
    // speech bubbles live on their own top layer, above buildings, labels and other villagers
    const bubble = this.add.text(0, 0, "", {
      ...TEXT, fontSize: "10px", color: "#1d2126", backgroundColor: "#fffbe9", padding: { x: 5, y: 3 }, wordWrap: { width: 150 },
    }).setOrigin(0.5, 1).setVisible(false).setDepth(7);
    return { body, figure, status, bubble, phase: Math.random() * Math.PI * 2 };
  }

  update(time: number, dt: number) {
    for (const v of this.world.villagers) this.drawVillager(v, time);
    this.drawOthers();
    this.movePlayer(dt);
    const me = this.world.me;
    this.player.x += (px(me.x) - this.player.x) * 0.5;
    this.player.y += (px(me.y) - this.player.y) * 0.5;
    const h = this.world.hour + this.world.minute / 60;
    const dark = h < 5 || h >= 22 ? 0.55 : h < 7 ? (7 - h) * 0.25 : h >= 19 ? (h - 19) * 0.15 : 0;
    this.night.setFillStyle(0x0b1430, Math.min(0.55, dark));
    this.clockText.setText(clock(this.world.t));
  }

  private drawVillager(v: ViewVillager, time: number) {
    const sp = this.sprites.get(v.id)!;
    sp.body.x += (px(v.pos.x) - sp.body.x) * 0.15;
    sp.body.y += (px(v.pos.y) - sp.body.y) * 0.15;
    // small signs of life: a bounce while walking, gentle breathing while busy, still while asleep
    const speed = v.walking ? 90 : 600, height = v.asleep ? 0 : v.walking ? 2.5 : 1;
    sp.figure.y = -Math.abs(Math.sin(time / speed + sp.phase)) * height;
    sp.status.setText(activityIcon(v));
    sp.bubble.setText(v.say ?? "").setVisible(Boolean(v.say)).setPosition(sp.body.x, sp.body.y - 30);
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
