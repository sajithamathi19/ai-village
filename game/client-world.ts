// What the browser knows about the shared village: the latest server snapshot, plus this player's own
// position (moved locally for instant feedback, corrected by the server if a move is rejected).
import type { ServerMessage } from "../server/village-server";
import { TALK_RANGE } from "../agents/validator";

type Welcome = Extract<ServerMessage, { type: "welcome" }>;
type Tick = Omit<Extract<ServerMessage, { type: "tick" }>, "type">;
export type ProfileView = Omit<Extract<ServerMessage, { type: "profile" }>, "type">;
export type RosterEntry = Welcome["roster"][number];

export interface ViewVillager extends RosterEntry {
  pos: { x: number; y: number };
  place: string | null;
  doing: string;
  asleep: boolean;
  walking: boolean;
  say: string | null;
}

export class ClientWorld {
  t = 0;
  villagers: ViewVillager[];
  others: Tick["players"] = [];
  me: { id: string; name: string; x: number; y: number };
  profile: ProfileView = { name: "", hearts: {}, done: 0, errands: [] };
  selected: string | null = null;
  private byId: Record<string, ViewVillager>;
  private resync = false;

  constructor(w: Welcome) {
    this.me = { ...w.you };
    this.villagers = w.roster.map((r) => ({ ...r, pos: { x: 0, y: 0 }, place: null, doing: "", asleep: false, walking: false, say: null }));
    this.byId = Object.fromEntries(this.villagers.map((v) => [v.id, v]));
    this.apply(w.tick);
  }

  /** after a reconnect: the server gives a new identity and a fresh snapshot */
  rejoin(w: Welcome) {
    this.me = { ...w.you };
    this.resync = false;
    this.apply(w.tick);
  }

  get(id: string) { return this.byId[id]; }
  get hour() { return Math.floor((this.t % 1440) / 60); }
  get minute() { return this.t % 60; }

  apply(tick: Tick) {
    this.t = tick.t;
    for (const s of tick.villagers) {
      const v = this.byId[s.id];
      if (v) Object.assign(v, { pos: { x: s.x, y: s.y }, place: s.place, doing: s.doing, asleep: s.asleep, walking: s.walking, say: s.say });
    }
    this.others = tick.players.filter((p) => p.id !== this.me.id);
    const mine = tick.players.find((p) => p.id === this.me.id);
    if (mine && this.resync) { this.me.x = mine.x; this.me.y = mine.y; this.resync = false; }
  }

  /** the server rejected a move: take its position on the next tick */
  moveRejected() { this.resync = true; }

  /** villagers this player is carrying a message to */
  get recipients() { return new Set(this.profile.errands.filter((e) => e.status === "open").map((e) => e.to)); }
  hearts(id: string) { return this.profile.hearts[id] ?? 0; }

  near(id: string) {
    const v = this.byId[id];
    return Boolean(v) && Math.max(Math.abs(v.pos.x - this.me.x), Math.abs(v.pos.y - this.me.y)) <= TALK_RANGE;
  }
}
