// The scripted policy: classic fixed-schedule NPC behaviour. It is the fallback when the model fails or the
// budget runs out, and the baseline the eval compares the AI villagers against.
import type { Action, Perception, VillagerPublic } from "./types";
import { isOpen, PLACE_BY_ID, type PlaceId } from "./world";

const LEISURE: PlaceId[] = ["cafe", "park", "market"];

export function scriptedAction(v: VillagerPublic, p: Perception): Action {
  const h = p.hour;
  const [start, end] = v.work_hours;
  if (h >= 22 || h < 5) {
    return p.place === v.home ? { type: "rest", reason: "night" } : { type: "move_to", place: v.home, reason: "time for bed" };
  }
  if (h >= start && h < end && isOpen(PLACE_BY_ID[v.workplace], h)) {
    return p.place === v.workplace
      ? { type: "do_activity", activity: `working as the ${v.role}` }
      : { type: "move_to", place: v.workplace, reason: "work" };
  }
  // free time: one leisure spot per hour, chosen by a fixed rotation (deterministic, so the baseline is stable)
  const spot = LEISURE[(h + v.id.charCodeAt(1)) % LEISURE.length];
  if (isOpen(PLACE_BY_ID[spot], h) && p.place !== spot) return { type: "move_to", place: spot, reason: "free time" };
  if (p.place) return { type: "do_activity", activity: "taking it easy" };
  return { type: "move_to", place: v.home, reason: "nothing to do" };
}
