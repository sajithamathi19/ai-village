// The village simulation: clock, walking, actions, conversations, gossip. No rendering and no network,
// so tests and the eval can run whole village days in milliseconds. The game draws it; a Brain decides.
import { MemoryStream } from "./memory";
import { hash } from "./mock";
import { findPath, type Tile } from "./path";
import { describeAction } from "./tools";
import type { Action, Decision, Memory, Perception, ValidationContext, VillagerPublic } from "./types";
import { TALK_RANGE } from "./validator";
import { inside, isBlocked, OPEN_AIR, openPlaces, PLACE_BY_ID, PLACES, type PlaceId, spotsAt } from "./world";

export type Brain = (v: VillagerPublic, p: Perception, memories: Memory[], ctx: ValidationContext) => Promise<Decision>;

export const TILES_PER_MINUTE = 2;
export const ACTIVITY_MINUTES = 60;
export const TALK_MINUTES = 15;
export const MIN_DECISION_GAP = 30;          // a villager asks its brain at most twice per game hour
export const START_T = 6 * 60;               // day 1, 06:00

export interface VillagerState {
  v: VillagerPublic;
  pos: Tile;
  path: Tile[];
  target: PlaceId | null;
  place: PlaceId | null;
  doing: string;
  busyUntil: number;
  lastDecisionT: number;
  pending: boolean;
  asleep: boolean;
  memory: MemoryStream;
  events: string[];
  /** the tile this villager stands on at its current or next place (so villagers spread out) */
  spot?: Tile;
  last?: Decision;
  /** a line to show in a speech bubble, and until when */
  say?: { text: string; until: number };
}

/** Everything needed to resume a village after a restart (stored by the server). */
export interface SavedVillage {
  version: 1;
  t: number;
  villagers: (Omit<VillagerState, "v" | "memory" | "pending"> & { id: string; memories: Memory[] })[];
  log: SimEvent[];
}

/** what the speaker says for the schedule's small-talk topics; model topics get a generic opener */
const OPENERS: Record<string, string> = {
  "the weather": "Lovely weather today, isn't it?", "what's for supper": "Any idea what's for supper tonight?",
  "the market prices": "Have you seen the market prices lately?", "village news": "Heard any news around the village?",
  "the harbour boats": "Did you see the boats come in?", "the festival": "Are you going to the festival?",
};
export const opener = (topic: string) => OPENERS[topic] ?? `Can we talk about ${topic}?`;

/** what the listener says back in the speech bubble (the topic itself comes from the model or the mock) */
const REACTIONS = ["Oh, really?", "Ha, so true!", "Mm-hm, go on.", "I heard that too!", "Is that so?", "You don't say!", "Tell me more."];

const MAX_LOG = 1000, MAX_DECISIONS = 2000;   // a server village runs for weeks: keep memory bounded

/** older saves nested gossip ("A told me: B told me: C told me: x"); keep the first and last link */
function flattenChain(text: string): string {
  const parts = text.split(/ told (?:me|[A-Z][a-z]+): /);
  if (parts.length <= 2) return text;
  const speaker = text.match(/^(.*?) told /)?.[1] ?? "Someone";
  return `${speaker} passed on old news: ${parts.at(-1)}`;
}

export interface SimEvent { t: number; kind: "decision" | "arrive" | "talk" | "gossip" | "player"; text: string; ids: string[] }

export class Village {
  t = START_T;
  villagers: VillagerState[];
  log: SimEvent[] = [];
  decisions: { t: number; id: string; d: Decision }[] = [];
  private byId: Record<string, VillagerState>;

  constructor(public roster: VillagerPublic[], private brain: Brain) {
    this.villagers = roster.map((v, i) => {
      const home = PLACE_BY_ID[v.home];
      return {
        v, pos: { ...home.door }, path: [], target: null, place: v.home, doing: "waking up",
        busyUntil: START_T + i * 4, lastDecisionT: -Infinity, pending: false, asleep: false,
        memory: new MemoryStream(), events: [],
      };
    });
    this.byId = Object.fromEntries(this.villagers.map((s) => [s.v.id, s]));
  }

  get(id: string) { return this.byId[id]; }
  get day() { return Math.floor(this.t / 1440) + 1; }
  get hour() { return Math.floor((this.t % 1440) / 60); }
  get minute() { return this.t % 60; }
  nameOf = (idOrName: string) => this.byId[idOrName]?.v.name ?? idOrName;

  private emit(e: Omit<SimEvent, "t">) {
    const ev = { t: this.t, ...e };
    this.log.push(ev);
    if (this.log.length > MAX_LOG) this.log.splice(0, this.log.length - MAX_LOG);
    for (const id of e.ids) this.byId[id]?.events.push(e.text);
  }

  remember(id: string, m: Omit<Memory, "t">) {
    this.byId[id].memory.add({ t: this.t, ...m });
  }

  distance(a: Tile, b: Tile) { return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)); }

  perception(s: VillagerState): Perception {
    return {
      day: this.day, hour: this.hour, minute: this.minute, place: s.place, openPlaces: openPlaces(this.hour),
      nearby: this.villagers
        .filter((o) => o !== s && !o.asleep && this.distance(o.pos, s.pos) <= TALK_RANGE)
        .map((o) => ({ id: o.v.id, name: o.v.name, doing: o.doing })),
      events: s.events.slice(-5),
    };
  }

  context(s: VillagerState): ValidationContext {
    return {
      selfId: s.v.id, hour: this.hour, place: s.place,
      positions: Object.fromEntries(this.villagers.map((o) => [o.v.id, o.pos])),
      nameToId: Object.fromEntries(this.villagers.map((o) => [o.v.name, o.v.id])),
      asleep: Object.fromEntries(this.villagers.map((o) => [o.v.id, o.asleep])),
    };
  }

  /** Advance one game minute. Returns the decisions that were started (the caller may await them). */
  tick(): Promise<void>[] {
    this.t += 1;
    const started: Promise<void>[] = [];
    for (const s of this.villagers) {
      this.walk(s);
      this.potter(s);
      const idle = s.path.length === 0 && this.t >= s.busyUntil;
      const nightWake = s.asleep && this.hour === 6 && this.minute === 0;
      if (s.asleep && !nightWake) continue;          // asleep: no model calls until 06:00
      if (!s.pending && (idle || nightWake) && this.t - s.lastDecisionT >= (nightWake ? 0 : MIN_DECISION_GAP)) {
        started.push(this.think(s));
      }
    }
    return started;
  }

  private walk(s: VillagerState) {
    for (let i = 0; i < TILES_PER_MINUTE && s.path.length; i++) s.pos = s.path.shift()!;
    if (s.target && s.path.length === 0) {
      s.place = s.target;
      s.target = null;
      const home = s.place === s.v.home;
      s.doing = home ? "at home" : `at the ${PLACE_BY_ID[s.place].label.toLowerCase()}`;
      this.emit({ kind: "arrive", text: home ? `${s.v.name} went home` : `${s.v.name} arrived at the ${PLACE_BY_ID[s.place].label}`,
                  ids: this.atPlace(s.place) });
    }
  }

  /** While busy at a place, now and then take a step around it (behind the counter, between stalls),
   *  so a working village looks alive. Pure movement: no decision and no model call. */
  private potter(s: VillagerState) {
    if (s.asleep || s.pending || s.path.length || !s.place || this.t >= s.busyUntil || s.doing.startsWith("talking")) return;
    const h = hash(`${s.v.id}:${this.t}`);
    if (h % 6) return;                                       // about one step every six game minutes
    const place = PLACE_BY_ID[s.place];
    const home = s.spot ?? place.door;
    const taken = new Set(this.villagers.filter((o) => o !== s).map((o) => `${o.pos.x},${o.pos.y}`));
    const steps = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1]]
      .map(([dx, dy]) => ({ x: s.pos.x + dx, y: s.pos.y + dy }))
      .filter((n) => !isBlocked(n.x, n.y) && !taken.has(`${n.x},${n.y}`) &&
                     (OPEN_AIR.has(place.id) ? inside(place, n.x, n.y) : this.distance(n, home) <= 1));
    if (steps.length) s.pos = steps[(h >>> 3) % steps.length];
  }

  /** the least crowded spot at a place (ties broken per villager, so friends don't pile onto one tile) */
  private freeSpot(s: VillagerState, place: PlaceId): Tile {
    const spots = spotsAt(place);
    if (!spots.length) return PLACE_BY_ID[place].door;
    const claimed = (t: Tile) => this.villagers.filter((o) => o !== s && o.spot && o.spot.x === t.x && o.spot.y === t.y &&
                                                           (o.place === place || o.target === place)).length;
    const offset = hash(s.v.id) % spots.length;
    return [...spots.keys()].map((i) => spots[(i + offset) % spots.length])
      .reduce((best, t) => (claimed(t) < claimed(best) ? t : best));
  }

  private atPlace(place: PlaceId) {
    return this.villagers.filter((o) => o.place === place).map((o) => o.v.id);
  }

  private async think(s: VillagerState) {
    s.pending = true;
    s.lastDecisionT = this.t;
    const p = this.perception(s);
    const memories = s.memory.retrieve(this.t, `${p.place ?? ""} ${p.nearby.map((n) => n.name).join(" ")} ${s.v.role}`);
    try {
      const d = await this.brain(s.v, p, memories, this.context(s));
      this.decisions.push({ t: this.t, id: s.v.id, d });
      if (this.decisions.length > MAX_DECISIONS) this.decisions.splice(0, this.decisions.length - MAX_DECISIONS);
      s.last = d;
      this.apply(s, d.action);
    } finally {
      s.pending = false;
    }
  }

  apply(s: VillagerState, a: Action) {
    s.asleep = false;
    s.doing = describeAction(a, this.nameOf);
    switch (a.type) {
      case "move_to": {
        s.spot = this.freeSpot(s, a.place);
        s.path = findPath(s.pos, s.spot);
        s.target = a.place;
        s.place = null;
        s.busyUntil = this.t + Math.ceil(s.path.length / TILES_PER_MINUTE);
        break;
      }
      case "do_activity":
        s.busyUntil = this.t + ACTIVITY_MINUTES;
        break;
      case "rest":
        s.busyUntil = this.t + ACTIVITY_MINUTES;
        s.asleep = (this.hour >= 22 || this.hour < 6) && s.place === s.v.home;
        if (s.asleep) {
          s.doing = "asleep";
          const wake = this.t - (this.t % 1440) + (this.hour >= 22 ? 1440 : 0) + 6 * 60;   // next 06:00
          s.busyUntil = wake;
        }
        break;
      case "talk_to":
        this.converse(s, this.byId[a.villager] ?? this.villagers.find((o) => o.v.name === a.villager)!, a.topic);
        break;
    }
  }

  /** Both sides remember the conversation, and the speaker passes on the most important news it knows. */
  converse(a: VillagerState, b: VillagerState, topic: string, lines?: { a: string; b: string }) {
    for (const s of [a, b]) {
      s.busyUntil = Math.max(s.busyUntil, this.t + TALK_MINUTES);
      s.doing = `talking with ${(s === a ? b : a).v.name}`;
    }
    a.say = { text: lines?.a ?? opener(topic), until: this.t + TALK_MINUTES };
    b.say = { text: lines?.b ?? REACTIONS[[...topic].reduce((h, c) => h + c.charCodeAt(0), 0) % REACTIONS.length], until: this.t + TALK_MINUTES };
    this.remember(a.v.id, { text: `I talked with ${b.v.name} about ${topic}`, importance: 4, about: [b.v.id] });
    this.remember(b.v.id, { text: `${a.v.name} talked to me about ${topic}`, importance: 4, about: [a.v.id] });
    this.emit({ kind: "talk", text: `${a.v.name} talked with ${b.v.name} about ${topic}`, ids: [a.v.id, b.v.id] });

    const heard = a.memory.gossipFor(b.v.id, a.v.id);
    const news = heard?.news;
    if (heard && news && !b.memory.items.some((m) => m.news?.text === news.text)) {
      const via = news.origin === a.v.name ? "" : ` (from ${news.origin})`;
      this.remember(b.v.id, { text: `${a.v.name} told me${via}: ${news.text}`, importance: Math.max(4, heard.importance - 1),
                              about: [...new Set([...heard.about, a.v.id])], news });
      this.emit({ kind: "gossip", text: `${a.v.name} passed on news to ${b.v.name}${via}: "${news.text}"`, ids: [a.v.id, b.v.id] });
    }
  }

  /** A player tells a villager something. It is important to them, so it becomes gossip. */
  playerTells(id: string, message: string, who = "The visitor") {
    const s = this.byId[id];
    const text = message.slice(0, 200);
    // statements are news that can spread; questions and greetings are just remembered
    const isNews = !/\?\s*$/.test(text) && text.split(/\s+/).length >= 4;
    this.remember(id, { text: `${who} ${isNews ? "told" : "asked"} me: ${text}`, importance: isNews ? 7 : 4, about: ["player"],
                        news: isNews ? { text, origin: who } : undefined });
    this.emit({ kind: "player", text: `${who} ${isNews ? "told" : "asked"} ${s.v.name}: ${text}`, ids: [id] });
  }

  save(): SavedVillage {
    return {
      version: 1, t: this.t, log: this.log.slice(-200),
      villagers: this.villagers.map(({ v, memory, pending: _, events, ...rest }) =>
        ({ ...rest, id: v.id, events: events.slice(-5), memories: memory.items })),
    };
  }

  /** Rebuild a village from save(); villagers missing from the save start fresh. */
  static restore(roster: VillagerPublic[], brain: Brain, saved: SavedVillage): Village {
    const village = new Village(roster, brain);
    village.t = saved.t;
    village.log = saved.log.map((e) => ({ ...e, text: flattenChain(e.text) }));
    for (const sv of saved.villagers) {
      const s = village.byId[sv.id];
      if (!s) continue;
      const { id: _, memories, ...rest } = sv;
      Object.assign(s, rest, { pending: false });
      for (const m of memories) s.memory.items.push({ ...m, text: flattenChain(m.text) });
    }
    return village;
  }

  /** How many villagers have heard something containing `needle` (for the gossip metric). */
  knows(needle: string): string[] {
    const n = needle.toLowerCase();
    return this.villagers.filter((s) => s.memory.items.some((m) => m.text.toLowerCase().includes(n))).map((s) => s.v.id);
  }

  /** Run the simulation headless for `minutes` game minutes, awaiting every decision. */
  async run(minutes: number) {
    for (let i = 0; i < minutes; i++) await Promise.all(this.tick());
  }
}

export const ALL_PLACES = PLACES;
