// The world has the final say: a model can propose anything, but only valid actions happen.
import type { Action, ValidationContext } from "./types";
import { isOpen, PLACE_BY_ID, PLACE_IDS } from "./world";

export const TALK_RANGE = 4;   // tiles

export type Validation = { ok: true } | { ok: false; error: string };

export function validateAction(a: Action, ctx: ValidationContext): Validation {
  switch (a.type) {
    case "move_to": {
      if (!PLACE_IDS.includes(a.place)) return { ok: false, error: `there is no place called "${a.place}"` };
      if (a.place === ctx.place) return { ok: false, error: `you are already at the ${a.place}` };
      if (!isOpen(PLACE_BY_ID[a.place], ctx.hour)) return { ok: false, error: `the ${a.place} is closed at ${ctx.hour}:00` };
      return { ok: true };
    }
    case "talk_to": {
      const id = ctx.nameToId[a.villager] ?? (ctx.positions[a.villager] ? a.villager : undefined);
      if (!id) return { ok: false, error: `nobody called "${a.villager}" lives here` };
      if (id === ctx.selfId) return { ok: false, error: "you can't talk to yourself" };
      if (ctx.asleep[id]) return { ok: false, error: `${a.villager} is asleep` };
      const me = ctx.positions[ctx.selfId], them = ctx.positions[id];
      const dist = Math.max(Math.abs(me.x - them.x), Math.abs(me.y - them.y));
      if (dist > TALK_RANGE) return { ok: false, error: `${a.villager} is too far away to talk to` };
      if (!a.topic) return { ok: false, error: "a conversation needs a topic" };
      return { ok: true };
    }
    case "do_activity": {
      if (!a.activity || a.activity.length > 80) return { ok: false, error: "describe the activity in a short phrase" };
      if (!ctx.place) return { ok: false, error: "you are on the road; go somewhere first" };
      return { ok: true };
    }
    case "rest":
      return { ok: true };
  }
}
