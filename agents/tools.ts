// Tool declarations in Gemini's function-calling format, and parsing of the model's tool call into an Action.
import type { Action } from "./types";
import { PLACE_BY_ID, PLACE_IDS, type PlaceId } from "./world";

export function toolDeclarations(villagerNames: string[]) {
  return [{
    function_declarations: [
      {
        name: "move_to",
        description: "Walk to a place in the village. Only open places can be entered.",
        parameters: {
          type: "object",
          properties: {
            place: { type: "string", enum: PLACE_IDS },
            reason: { type: "string", description: "why, in a few words, in your own voice" },
          },
          required: ["place", "reason"],
        },
      },
      {
        name: "talk_to",
        description: "Start a short conversation with a villager who is nearby.",
        parameters: {
          type: "object",
          properties: {
            villager: { type: "string", enum: villagerNames },
            topic: { type: "string", description: "what you want to talk about" },
          },
          required: ["villager", "topic"],
        },
      },
      {
        name: "do_activity",
        description: "Do something where you are now (work, eat, read, tidy up...).",
        parameters: {
          type: "object",
          properties: { activity: { type: "string", description: "a short phrase, e.g. 'kneading bread'" } },
          required: ["activity"],
        },
      },
      {
        name: "rest",
        description: "Rest or sleep where you are.",
        parameters: { type: "object", properties: { reason: { type: "string" } } },
      },
    ],
  }];
}

/** Turn a Gemini functionCall into an Action, or null if it isn't one of our tools / is malformed. */
export function parseToolCall(call: { name?: string; args?: Record<string, unknown> } | undefined): Action | null {
  if (!call?.name) return null;
  const a = call.args ?? {};
  const str = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 120) : "");
  switch (call.name) {
    case "move_to":
      return { type: "move_to", place: str(a.place) as PlaceId, reason: str(a.reason) };
    case "talk_to":
      return { type: "talk_to", villager: str(a.villager), topic: str(a.topic) };
    case "do_activity":
      return { type: "do_activity", activity: str(a.activity) };
    case "rest":
      return { type: "rest", reason: str(a.reason) };
    default:
      return null;
  }
}

export function describeAction(a: Action, nameOf: (id: string) => string = (x) => x): string {
  switch (a.type) {
    case "move_to": return a.place.startsWith("house") ? "heading home" : `heading to the ${PLACE_BY_ID[a.place]?.label.toLowerCase() ?? a.place}`;
    case "talk_to": return `talking with ${nameOf(a.villager)}`;
    case "do_activity": return a.activity;
    case "rest": return "resting";
  }
}
