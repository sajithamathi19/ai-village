// One shared, persistent village. Every connected player sees the same villagers, and what one player tells
// a villager can reach the others as gossip. Platform-free: the Cloudflare Durable Object (worker/index.ts)
// only supplies sockets, a clock and storage, so all of this runs in unit tests too.
//
// Protocol (JSON over WebSocket)
//   client -> server  {type:"move", x, y} | {type:"talk", villagerId, message} | {type:"inspect", villagerId}
//                     | {type:"errand", villagerId}  (ask for an errand) | {type:"deliver", villagerId}
//   server -> client  welcome | tick | reply | card | profile | toast | error   (see the ServerMessage type)
// A player who connects with the same ?token= keeps their name, hearts and open errands across visits.
import villagers from "../data/curated/villagers.json";
import { decide } from "../agents/agent";
import { accept, deliver, expire, heartsOf, newProfile, offerFrom, type Profile, relationship } from "../agents/errands";
import type { Persona } from "../agents/prompt";
import { route } from "../agents/router";
import { scriptedAction } from "../agents/schedule";
import { type Brain, type SavedVillage, type SimEvent, Village } from "../agents/sim";
import type { Decision } from "../agents/types";
import { TALK_RANGE } from "../agents/validator";
import { isBlocked } from "../agents/world";
import { BUILD } from "./build";
import { handleDecide, handleRoster, handleTalk, type Env } from "./handlers";

export interface Socket { send(data: string): void; close(code?: number, reason?: string): void }

export interface Store {
  load(): Promise<SavedVillage | null>;
  save(v: SavedVillage): Promise<void>;
  logChat(row: { t: number; player: string; villager: string; message: string; reply: string; source: string }): Promise<void>;
  /** returning players (synchronous so no socket message can arrive before the profile is loaded) */
  loadProfile(token: string): Profile | null;
  saveProfile(token: string, p: Profile): void;
}

interface Player { id: string; name: string; pos: { x: number; y: number }; socket: Socket; talks: number[]; moves: number[];
                   token: string | null; profile: Profile }

export const validToken = (t: string | null | undefined): t is string => typeof t === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(t);

export type ServerMessage =
  | { type: "welcome"; build: string; you: { id: string; name: string; x: number; y: number }; roster: ReturnType<typeof handleRoster>; mode: string; tick: Tick }
  | ({ type: "tick" } & Tick)
  | { type: "reply"; villagerId: string; reply: string; source: string }
  | { type: "card"; villagerId: string; doing: string; memories: { t: number; text: string }[]; last: Pick<Decision, "source" | "fallback" | "validFirstTry" | "attempts"> & { budget?: string } | null }
  | { type: "profile"; name: string; hearts: Record<string, number>; done: number; errands: Profile["errands"] }
  | { type: "toast"; text: string }
  | { type: "error"; message: string };

interface Tick {
  t: number;
  villagers: { id: string; x: number; y: number; place: string | null; doing: string; asleep: boolean; walking: boolean; say: string | null }[];
  players: { id: string; name: string; x: number; y: number }[];
  events: SimEvent[];
}

export const SPAWN = { x: 20, y: 22 };
export const MAX_PLAYERS = 40;
const PLAYER_TALKS_PER_MINUTE = 3;      // per player, on top of the global chat limit in handlers.ts
const MOVES_PER_SECOND = 15;
const SAVE_EVERY_MINUTES = 60;          // game minutes

const PERSONAS = villagers as unknown as Persona[];
const ADJECTIVES = ["Curious", "Wandering", "Quiet", "Cheerful", "Brave", "Sleepy", "Lucky", "Gentle"];
const NOUNS = ["Traveler", "Pilgrim", "Bard", "Stranger", "Visitor", "Wayfarer", "Rambler", "Guest"];

export class VillageServer {
  village!: Village;
  players = new Map<string, Player>();
  private sentEvents = 0;
  private lastSaveT = 0;
  private seq = 0;

  constructor(private env: Env, private store: Store, private now = () => Date.now()) {}

  /** the server-side brain: obligations follow the schedule, real choices go to the model (or mock) */
  private brain: Brain = async (v, perception, memories, ctx) => {
    if (!route(v, perception).ask) {
      return decide(v, perception, ctx, async () => ({ action: scriptedAction(v, perception), source: "schedule" }));
    }
    return handleDecide({ villagerId: v.id, perception, memories, ctx }, "village", this.env);
  };

  async init() {
    const saved = await this.store.load();
    this.village = saved?.version === 1 ? Village.restore(PERSONAS, this.brain, saved) : new Village(PERSONAS, this.brain);
    this.sentEvents = this.village.log.length;
    this.lastSaveT = this.village.t;
  }

  get active() { return this.players.size > 0; }

  connect(socket: Socket, token?: string | null): string | null {
    if (this.players.size >= MAX_PLAYERS) {
      socket.send(JSON.stringify({ type: "error", message: "The village is full right now. Try again soon." }));
      socket.close(1013, "full");
      return null;
    }
    const n = this.seq++;
    const id = `p${n}-${Math.floor(this.now() % 1e6).toString(36)}`;
    const tok = validToken(token) ? token : null;
    const saved = tok ? this.store.loadProfile(tok) : null;
    const profile = saved ?? newProfile(`${ADJECTIVES[n % ADJECTIVES.length]} ${NOUNS[Math.floor(n / ADJECTIVES.length) % NOUNS.length]}`);
    const p: Player = { id, name: profile.name, pos: this.spawnTile(), socket, talks: [], moves: [], token: tok, profile };
    this.players.set(id, p);
    this.send(p, { type: "welcome", build: BUILD, you: { id, name: p.name, ...p.pos }, roster: handleRoster(), mode: this.env.mock ? "mock" : "live",
                   tick: this.snapshot(this.village.log.slice(-14)) });
    this.sendProfile(p);
    if (saved) this.send(p, { type: "toast", text: `Welcome back, ${p.name}!` });
    else this.send(p, { type: "toast", text: "Click a villager and ask if they need help with anything." });
    return id;
  }

  /** the start tile, or the nearest free tile next to it, so two players never stand on (and label) the same spot */
  private spawnTile() {
    const taken = new Set([...this.players.values()].map((p) => `${p.pos.x},${p.pos.y}`));
    for (let r = 0; r <= 4; r++) {
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const t = { x: SPAWN.x + dx, y: SPAWN.y + dy };
        if (!isBlocked(t.x, t.y) && !taken.has(`${t.x},${t.y}`)) return t;
      }
    }
    return { ...SPAWN };
  }

  async disconnect(id: string) {
    this.players.delete(id);
    if (!this.active) await this.persist();   // nobody left: the village pauses, so save where it is
  }

  async message(id: string, raw: string) {
    const p = this.players.get(id);
    if (!p) return;
    let m: any;
    try { m = JSON.parse(raw); } catch { return this.send(p, { type: "error", message: "bad message" }); }
    if (m?.type === "move") return this.move(p, Number(m.x), Number(m.y));
    if (m?.type === "inspect") return this.inspect(p, String(m.villagerId));
    if (m?.type === "talk") return this.talk(p, String(m.villagerId), String(m.message ?? ""));
    if (m?.type === "errand") return this.askErrand(p, String(m.villagerId));
    if (m?.type === "deliver") return this.deliver(p, String(m.villagerId));
    this.send(p, { type: "error", message: "unknown message type" });
  }

  /** one game minute: advance the simulation, tell everyone, save once a game hour */
  async tick() {
    this.village.tick();
    const events = this.village.log.slice(this.sentEvents);
    this.sentEvents = this.village.log.length;
    this.broadcast({ type: "tick", ...this.snapshot(events) });
    for (const p of this.players.values()) {
      const late = expire(p.profile, this.village.t);
      if (!late.length) continue;
      for (const e of late) this.send(p, { type: "toast", text: `Too late: ${this.village.get(e.from).v.name} stopped waiting for ${e.item}.` });
      this.saveProfile(p);
    }
    if (this.village.t - this.lastSaveT >= SAVE_EVERY_MINUTES) await this.persist();
  }

  /** a newer version was deployed: save, and tell every browser to reconnect (they land on the new code) */
  async shutdown(reason: string) {
    await this.persist();
    for (const p of this.players.values()) { try { p.socket.close(1012, reason); } catch { /* already gone */ } }
    this.players.clear();
  }

  async persist() {
    this.lastSaveT = this.village.t;
    await this.store.save(this.village.save());
  }

  // ── player actions ────────────────────────────────────────────────────────────────────────────────────
  private move(p: Player, x: number, y: number) {
    const t = this.now();
    p.moves = p.moves.filter((m) => t - m < 1000);
    const step = Math.max(Math.abs(x - p.pos.x), Math.abs(y - p.pos.y));
    if (!Number.isInteger(x) || !Number.isInteger(y) || step > 1 || isBlocked(x, y) || p.moves.length >= MOVES_PER_SECOND) {
      return this.send(p, { type: "error", message: "move rejected" });   // the client snaps back to its last position
    }
    p.moves.push(t);
    p.pos = { x, y };
  }

  private inspect(p: Player, villagerId: string) {
    const s = this.village.get(villagerId);
    if (!s) return this.send(p, { type: "error", message: "unknown villager" });
    const last = s.last ? { source: s.last.source, fallback: s.last.fallback, validFirstTry: s.last.validFirstTry,
                            attempts: s.last.attempts, budget: (s.last as { budget?: string }).budget } : null;
    this.send(p, { type: "card", villagerId, doing: s.doing, last,
                   memories: s.memory.items.slice(-5).reverse().map(({ t, text }) => ({ t, text })) });
  }

  private async talk(p: Player, villagerId: string, message: string) {
    const s = this.village.get(villagerId);
    const text = message.trim().slice(0, 300);
    if (!s || !text) return this.send(p, { type: "error", message: "nothing to say" });
    if (this.village.distance(s.pos, p.pos) > TALK_RANGE) return this.send(p, { type: "error", message: `walk closer to ${s.v.name}` });
    const t = this.now();
    p.talks = p.talks.filter((x) => t - x < 60_000);
    if (p.talks.length >= PLAYER_TALKS_PER_MINUTE) return this.send(p, { type: "error", message: "slow down a little" });
    p.talks.push(t);

    this.village.playerTells(villagerId, text, p.name);
    const memories = s.memory.retrieve(this.village.t, text);
    const friendship = relationship(p.profile, villagerId);
    const r = await handleTalk({ villagerId, message: text, memories, perception: this.village.perception(s), friendship }, "all", this.env);
    // the offline replies can't read the friendship line, so friends at least get greeted by name
    if ((r.source === "mock" || r.source === "scripted") && heartsOf(p.profile, villagerId) >= 2) r.reply = `Good to see you, ${p.name}! ${r.reply}`;
    s.say = { text: r.reply, until: this.village.t + 20 };
    this.village.remember(villagerId, { text: `I told ${p.name}: ${r.reply.slice(0, 160)}`, importance: 3, about: ["player"] });
    this.send(p, { type: "reply", villagerId, reply: r.reply, source: r.source });
    await this.store.logChat({ t: this.village.t, player: p.name, villager: villagerId, message: text, reply: r.reply, source: r.source });
  }

  // ── errands and friendship (agents/errands.ts has the rules) ─────────────────────────────────────────
  private near(p: Player, villagerId: string) {
    const s = this.village.get(villagerId);
    if (!s) { this.send(p, { type: "error", message: "unknown villager" }); return null; }
    if (this.village.distance(s.pos, p.pos) > TALK_RANGE) { this.send(p, { type: "error", message: `walk closer to ${s.v.name}` }); return null; }
    return s;
  }

  private askErrand(p: Player, villagerId: string) {
    const s = this.near(p, villagerId);
    if (!s) return;
    if (s.asleep) return this.send(p, { type: "toast", text: `${s.v.name} is asleep. Come back in the morning.` });
    const offer = offerFrom(p.profile, s.v, this.village.villagers.map((x) => x.v), this.village.t);
    if (!offer) return this.send(p, { type: "toast", text: `${s.v.name}: "Nothing today, thank you! Maybe tomorrow."` });
    const e = accept(p.profile, offer, this.village.t);
    s.say = { text: e.ask, until: this.village.t + 25 };
    this.village.remember(villagerId, { text: `I asked ${p.name} to fetch ${e.item} from ${this.village.get(e.to).v.name}.`, importance: 5, about: ["player", e.to] });
    this.send(p, { type: "reply", villagerId, reply: e.ask, source: "errand" });
    this.saveProfile(p);
  }

  private deliver(p: Player, villagerId: string) {
    const s = this.near(p, villagerId);
    if (!s) return;
    const e = p.profile.errands.find((x) => x.to === villagerId && x.status === "open");
    if (!e) return this.send(p, { type: "toast", text: `You have no message for ${s.v.name}.` });
    const r = deliver(p.profile, e.id, villagerId, this.village.t);
    if (!r.ok) { this.send(p, { type: "toast", text: r.error }); this.sendProfile(p); this.saveProfile(p); return; }
    const giver = this.village.get(e.from).v.name;
    const thanks = `Of course! Tell ${giver} I'll send ${e.item} right away. Thank you, ${p.name}!`;
    s.say = { text: thanks, until: this.village.t + 20 };
    this.village.remember(villagerId, { text: `${p.name} brought me a request from ${giver} for ${e.item}.`, importance: 5, about: ["player", e.from] });
    this.village.remember(e.from, { text: `${p.name} delivered my request for ${e.item} to ${s.v.name}. Very kind.`, importance: 6, about: ["player", villagerId] });
    this.send(p, { type: "reply", villagerId, reply: thanks, source: "errand" });
    this.send(p, { type: "toast", text: `Errand done! ❤ ${giver} ${r.hearts.from}/5 · ❤ ${s.v.name} ${r.hearts.to}/5` });
    this.saveProfile(p);
  }

  private saveProfile(p: Player) {
    this.sendProfile(p);
    if (p.token) this.store.saveProfile(p.token, p.profile);
  }

  private sendProfile(p: Player) {
    const { name, hearts, done, errands } = p.profile;
    this.send(p, { type: "profile", name, hearts, done, errands });
  }

  // ── output ───────────────────────────────────────────────────────────────────────────────────────────
  private snapshot(events: SimEvent[]): Tick {
    const v = this.village;
    return {
      t: v.t, events,
      villagers: v.villagers.map((s) => ({ id: s.v.id, x: s.pos.x, y: s.pos.y, place: s.place, doing: s.doing, asleep: s.asleep,
                                           walking: s.path.length > 0, say: s.say && s.say.until > v.t ? s.say.text : null })),
      players: [...this.players.values()].map(({ id, name, pos }) => ({ id, name, ...pos })),
    };
  }

  private send(p: Player, m: ServerMessage) {
    try { p.socket.send(JSON.stringify(m)); } catch { this.players.delete(p.id); }
  }

  private broadcast(m: ServerMessage) {
    const data = JSON.stringify(m);
    for (const p of this.players.values()) {
      try { p.socket.send(data); } catch { this.players.delete(p.id); }
    }
  }
}
