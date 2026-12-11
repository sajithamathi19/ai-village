// Draws the village and runs the clock. All behaviour lives in agents/sim.ts; this file only renders it.
import Phaser from "phaser";
import { clock } from "../agents/memory";
import type { Village, VillagerState } from "../agents/sim";
import { TALK_RANGE } from "../agents/validator";
import { GRID, isBlocked, PLACES } from "../agents/world";

export const TILE = 22;
// Nano Banana sprites made offline by scripts/make_art.py; villagers without one are drawn as coloured discs
const SPRITES = import.meta.glob("./sprites/*.png", { eager: true, query: "?url", import: "default" }) as Record<string, string>;
const spriteUrl = (id: string) => SPRITES[`./sprites/${id}.png`];
export const COLORS = [0xe76f51, 0xf4a261, 0x2a9d8f, 0x8ab17d, 0xe9c46a, 0x9b5de5, 0x4cc9f0, 0xf15bb5];
const KIND_COLOR = { work: 0x9c6b4a, public: 0x5f7f9c, home: 0xb5835a } as const;

interface Sprite { body: Phaser.GameObjects.Container; status: Phaser.GameObjects.Text; bubble: Phaser.GameObjects.Text }

export interface SceneHooks {
  onSelect(id: string): void;
  onTick(): void;
  speed(): number;   // real ms per game minute; 0 = paused
}

export class VillageScene extends Phaser.Scene {
  private sprites = new Map<string, Sprite>();
  private player!: Phaser.GameObjects.Container;
  playerTile = { x: 20, y: 22 };
  private night!: Phaser.GameObjects.Rectangle;
  private clockText!: Phaser.GameObjects.Text;
  private acc = 0;
  private keys!: Record<string, Phaser.Input.Keyboard.Key>;
  private moveCooldown = 0;

  constructor(private village: Village, private hooks: SceneHooks) { super("village"); }

  preload() {
    for (const s of this.village.villagers) {
      const url = spriteUrl(s.v.id);
      if (url) this.load.image(`sprite-${s.v.id}`, url);
    }
  }

  create() {
    const g = this.add.graphics();
    g.fillStyle(0x7fb069).fillRect(0, 0, GRID.w * TILE, GRID.h * TILE);
    // cosmetic roads
    g.fillStyle(0xd9c8a0);
    for (const y of [7, 8, 15, 16]) g.fillRect(0, y * TILE, GRID.w * TILE, TILE);
    for (const x of [11, 19, 20, 28]) g.fillRect(x * TILE, 6 * TILE, TILE, 20 * TILE);
    g.fillStyle(0x4f9dd9).fillRect(35 * TILE, 20 * TILE, 5 * TILE, 8 * TILE);   // harbour
    for (const p of PLACES) {
      g.fillStyle(p.id === "park" ? 0x4f8a3c : p.id === "garden" ? 0x6b9e4a : KIND_COLOR[p.kind]);
      g.fillRoundedRect(p.x * TILE, p.y * TILE, p.w * TILE, p.h * TILE, 6);
      g.fillStyle(0x3b2a1e).fillRect(p.door.x * TILE + 6, (p.door.y - 1) * TILE + TILE - 5, TILE - 12, 5);
      this.add.text((p.x + p.w / 2) * TILE, (p.y + p.h / 2) * TILE, `${p.emoji} ${p.label}`, {
        fontSize: "12px", color: "#fff", fontStyle: "bold", stroke: "#0006", strokeThickness: 3,
      }).setOrigin(0.5);
    }

    this.village.villagers.forEach((s, i) => this.sprites.set(s.v.id, this.makeVillager(s, COLORS[i % COLORS.length])));

    const star = this.add.star(0, 0, 5, 5, 11, 0xffffff).setStrokeStyle(2, 0x1d2126);
    this.player = this.add.container(this.playerTile.x * TILE + TILE / 2, this.playerTile.y * TILE + TILE / 2, [
      star, this.add.text(0, 14, "you", { fontSize: "10px", color: "#fff", stroke: "#000", strokeThickness: 2 }).setOrigin(0.5, 0),
    ]).setDepth(5);

    this.night = this.add.rectangle(0, 0, GRID.w * TILE, GRID.h * TILE, 0x0b1430, 0).setOrigin(0).setDepth(8);
    this.clockText = this.add.text(8, 6, "", { fontSize: "13px", color: "#fff", stroke: "#000", strokeThickness: 3 }).setDepth(9);
    this.keys = this.input.keyboard!.addKeys("W,A,S,D,UP,DOWN,LEFT,RIGHT") as Record<string, Phaser.Input.Keyboard.Key>;
  }

  private makeVillager(s: VillagerState, color: number): Sprite {
    const look: Phaser.GameObjects.GameObject[] = this.textures.exists(`sprite-${s.v.id}`)
      ? [this.add.image(0, -4, `sprite-${s.v.id}`).setDisplaySize(30, 30)]
      : [this.add.circle(0, 0, 9, color).setStrokeStyle(2, 0x1d2126),
         this.add.text(0, 0, s.v.name[0], { fontSize: "11px", color: "#1d2126", fontStyle: "bold" }).setOrigin(0.5)];
    const name = this.add.text(0, 12, s.v.name, { fontSize: "10px", color: "#fff", stroke: "#000", strokeThickness: 2 }).setOrigin(0.5, 0);
    const status = this.add.text(0, -22, "", { fontSize: "13px" }).setOrigin(0.5);
    const bubble = this.add.text(0, -40, "", {
      fontSize: "10px", color: "#1d2126", backgroundColor: "#fffbe9", padding: { x: 4, y: 2 }, wordWrap: { width: 150 },
    }).setOrigin(0.5, 1).setVisible(false);
    const body = this.add.container(s.pos.x * TILE + TILE / 2, s.pos.y * TILE + TILE / 2, [...look, name, status, bubble]).setDepth(4);
    body.setSize(22, 22).setInteractive({ cursor: "pointer" }).on("pointerdown", () => this.hooks.onSelect(s.v.id));
    return { body, status, bubble };
  }

  update(_: number, dt: number) {
    const ms = this.hooks.speed();
    if (ms > 0) {
      this.acc += dt;
      while (this.acc >= ms) { this.acc -= ms; this.village.tick(); this.hooks.onTick(); }
    }
    this.movePlayer(dt);
    for (const s of this.village.villagers) this.draw(s);
    const h = this.village.hour + this.village.minute / 60;
    const dark = h < 5 || h >= 22 ? 0.55 : h < 7 ? (7 - h) * 0.25 : h >= 19 ? (h - 19) * 0.15 : 0;
    this.night.setFillStyle(0x0b1430, Math.min(0.55, dark));
    this.clockText.setText(clock(this.village.t));
  }

  private draw(s: VillagerState) {
    const sp = this.sprites.get(s.v.id)!;
    const tx = s.pos.x * TILE + TILE / 2, ty = s.pos.y * TILE + TILE / 2;
    sp.body.x += (tx - sp.body.x) * 0.25;
    sp.body.y += (ty - sp.body.y) * 0.25;
    sp.status.setText(s.asleep ? "💤" : s.doing.startsWith("talking") ? "💬" : s.path.length ? "🚶" : s.doing.startsWith("at the") ? "" : "✨");
    const say = s.say && s.say.until > this.village.t ? s.say.text : "";
    sp.bubble.setText(say).setVisible(Boolean(say));
  }

  private movePlayer(dt: number) {
    this.moveCooldown -= dt;
    if (this.moveCooldown > 0) return;
    const k = this.keys;
    const dx = (k.D.isDown || k.RIGHT.isDown ? 1 : 0) - (k.A.isDown || k.LEFT.isDown ? 1 : 0);
    const dy = (k.S.isDown || k.DOWN.isDown ? 1 : 0) - (k.W.isDown || k.UP.isDown ? 1 : 0);
    if (!dx && !dy) return;
    const n = { x: this.playerTile.x + dx, y: this.playerTile.y + dy };
    if (!isBlocked(n.x, n.y)) this.playerTile = n;
    this.moveCooldown = 110;
    this.tweens.add({ targets: this.player, x: this.playerTile.x * TILE + TILE / 2, y: this.playerTile.y * TILE + TILE / 2, duration: 100 });
  }

  /** move the player instantly (test hook) */
  teleport(x: number, y: number) {
    this.playerTile = { x, y };
    this.player.setPosition(x * TILE + TILE / 2, y * TILE + TILE / 2);
  }

  /** is the player close enough to talk to this villager? */
  near(id: string) {
    const s = this.village.get(id);
    return Math.max(Math.abs(s.pos.x - this.playerTile.x), Math.abs(s.pos.y - this.playerTile.y)) <= TALK_RANGE;
  }
}
