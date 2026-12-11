// Decides WHO decides. The model is only asked when a villager has a real choice to make; obligations
// (sleeping, going to work, working alone) follow the schedule. This keeps calls for the decisions where
// judgment shows, and keeps the village inside a free-tier request budget.
import type { Perception, VillagerPublic } from "./types";
import { isOpen, PLACE_BY_ID } from "./world";

export type Route = { ask: true; why: "free time" | "someone nearby" } | { ask: false; why: "night" | "commuting" | "working alone" };

export function route(v: VillagerPublic, p: Perception): Route {
  if (p.hour >= 22 || p.hour < 5) return { ask: false, why: "night" };
  const [start, end] = v.work_hours;
  if (p.hour >= start && p.hour < end && isOpen(PLACE_BY_ID[v.workplace], p.hour)) {
    if (p.place !== v.workplace) return { ask: false, why: "commuting" };
    return p.nearby.length ? { ask: true, why: "someone nearby" } : { ask: false, why: "working alone" };
  }
  return { ask: true, why: "free time" };
}
