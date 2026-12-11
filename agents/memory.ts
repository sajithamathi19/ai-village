// A villager's memory stream. Retrieval = recency + importance + relevance, as in Generative Agents
// (Park et al., 2023), kept simple: keyword overlap instead of embeddings until the eval says otherwise.
import type { Memory } from "./types";

const STOP = new Set(["the", "and", "a", "an", "to", "of", "in", "at", "on", "is", "was", "i", "me", "my", "with",
  "for", "it", "that", "this", "you", "your", "about", "be", "are", "have", "has", "had"]);

export function keywords(text: string): Set<string> {
  return new Set((text.toLowerCase().match(/[a-z]{3,}/g) ?? []).filter((w) => !STOP.has(w)));
}

export const RECENCY_DECAY = 0.995;   // per game minute: a memory loses half its recency in ~2.3 game hours
export const MAX_MEMORIES = 200;

export class MemoryStream {
  items: Memory[] = [];

  add(m: Memory) {
    this.items.push({ ...m, importance: Math.max(1, Math.min(10, Math.round(m.importance))) });
    if (this.items.length > MAX_MEMORIES) {
      // forget the least important of the oldest half, never the newest memories
      const old = this.items.slice(0, MAX_MEMORIES / 2);
      const drop = old.reduce((lo, x, i) => (x.importance < old[lo].importance ? i : lo), 0);
      this.items.splice(drop, 1);
    }
  }

  score(m: Memory, now: number, query: Set<string>): number {
    const recency = Math.pow(RECENCY_DECAY, Math.max(0, now - m.t));
    const importance = m.importance / 10;
    const words = keywords(m.text);
    let hits = 0;
    for (const q of query) if (words.has(q)) hits++;
    const relevance = query.size ? hits / query.size : 0;
    return recency + importance + relevance;
  }

  retrieve(now: number, query: string, k = 6): Memory[] {
    const q = keywords(query);
    return [...this.items]
      .map((m) => ({ m, s: this.score(m, now, q) }))
      .sort((a, b) => b.s - a.s)
      .slice(0, k)
      .map((x) => x.m)
      .sort((a, b) => a.t - b.t);
  }

  /** the most important thing I know about someone other than `listener` (what gets passed on as gossip) */
  gossipFor(listener: string, self: string, sinceT = 0): Memory | undefined {
    return this.items
      .filter((m) => m.news && m.t >= sinceT && m.importance >= 5 && !m.about.includes(listener) && m.about.some((a) => a !== self))
      .sort((a, b) => b.importance - a.importance || b.t - a.t)[0];
  }
}

export function clock(t: number): string {
  const day = Math.floor(t / 1440) + 1, h = Math.floor((t % 1440) / 60), m = t % 60;
  return `day ${day} ${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}
