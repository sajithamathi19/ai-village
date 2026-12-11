import type { PlaceId } from "./world";

/** The only things a villager can do. The model picks one through a typed tool call. */
export type Action =
  | { type: "move_to"; place: PlaceId; reason: string }
  | { type: "talk_to"; villager: string; topic: string }
  | { type: "do_activity"; activity: string }
  | { type: "rest"; reason?: string };

/** What the browser knows about a villager (from data/curated/villagers.json). */
export interface VillagerPublic {
  id: string;
  name: string;
  role: string;
  workplace: PlaceId;
  home: PlaceId;
  work_hours: [number, number];
}

/** What the villager can see right now. Built by the simulation, sent to the server as untrusted data. */
export interface Perception {
  day: number;
  hour: number;
  minute: number;
  place: PlaceId | null;
  openPlaces: PlaceId[];
  nearby: { id: string; name: string; doing: string }[];
  events: string[];
}

export interface Memory {
  /** game minutes since the start of day 1 */
  t: number;
  text: string;
  /** 1 (trivial) .. 10 (life-changing) */
  importance: number;
  /** villager ids or "player" this memory is about */
  about: string[];
  /** set when this memory is a piece of news that can be passed on: the news itself and who started it */
  news?: { text: string; origin: string };
}

export interface Decision {
  action: Action;
  /** which model answered, "mock", or "scripted" (fallback / baseline) */
  source: string;
  /** did the first proposal pass the validator? */
  validFirstTry: boolean;
  attempts: number;
  fallback: boolean;
  error?: string;
  latencyMs?: number;
}

export interface ValidationContext {
  selfId: string;
  hour: number;
  place: PlaceId | null;
  /** tile positions of every villager, by id */
  positions: Record<string, { x: number; y: number }>;
  /** villager name -> id */
  nameToId: Record<string, string>;
  asleep: Record<string, boolean>;
}
