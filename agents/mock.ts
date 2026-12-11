// MOCK_AI=1: a deterministic stand-in for the model, so the game, server and tests run with no key.
// Every decision it makes is labelled source "mock" and the UI shows a MOCK badge; it never looks live.
import { scriptedAction } from "./schedule";
import type { Action, Memory, Perception, VillagerPublic } from "./types";

export function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Mostly the schedule, but sometimes chats with someone nearby, so conversations and gossip get exercised. */
export function mockDecide(v: VillagerPublic, p: Perception, memories: Memory[]): Action {
  const awake = p.hour >= 6 && p.hour < 22;
  const roll = hash(`${v.id}:${p.day}:${p.hour}:${p.minute}`) % 100;
  if (awake && p.nearby.length && roll < 35) {
    const other = p.nearby[roll % p.nearby.length];
    const recent = memories.filter((m) => m.importance >= 5).at(-1);
    return { type: "talk_to", villager: other.name, topic: recent ? `what I heard: ${recent.text.slice(0, 50)}` : "how the day is going" };
  }
  return scriptedAction(v, p);
}
