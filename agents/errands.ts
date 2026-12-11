// The game loop: villagers ask the player for small errands that fit their jobs ("tell the fisher I need
// fresh fish"); delivering one earns friendship hearts with both villagers. Pure rules with no I/O, so the
// server, the tests and the eval all use the same code. Works without the model: errands are templates.
import { hash } from "./mock";
import type { VillagerPublic } from "./types";

export const MAX_HEARTS = 5;
export const MAX_OPEN = 3;
export const ERRAND_MINUTES = 4 * 60;   // game time to deliver (4 real minutes at 1 game minute per second)

/** what each job needs from another job; the recipient is whoever holds that job in the village */
const NEEDS: Record<string, { from: string; item: string }[]> = {
  baker: [{ from: "trader", item: "a sack of flour" }, { from: "herbalist", item: "fresh mint for the pastries" }],
  blacksmith: [{ from: "trader", item: "a bag of charcoal" }, { from: "fisher", item: "an old anchor chain to mend" }],
  healer: [{ from: "herbalist", item: "chamomile for a sleepy patient" }, { from: "baker", item: "a warm loaf for a patient" }],
  herbalist: [{ from: "blacksmith", item: "a new pair of garden shears" }, { from: "teacher", item: "a book about wild plants" }],
  teacher: [{ from: "baker", item: "biscuits for the class" }, { from: "guard", item: "a visit to teach the children about safety" }],
  guard: [{ from: "blacksmith", item: "a sharpened spear" }, { from: "healer", item: "bandages for the night watch" }],
  fisher: [{ from: "blacksmith", item: "new fish hooks" }, { from: "trader", item: "a length of strong rope" }],
  trader: [{ from: "fisher", item: "the morning catch for the stall" }, { from: "baker", item: "bread rolls to sell" }],
};

export interface Errand {
  id: string;
  from: string;          // villager id who asked
  to: string;            // villager id to deliver the message to
  item: string;
  ask: string;           // what the giver says
  created: number;       // game minutes
  due: number;
  status: "open" | "done" | "expired";
}

export interface Profile {
  name: string;
  hearts: Record<string, number>;
  errands: Errand[];
  done: number;
  /** villager id -> the game day they last offered this player an errand (one per villager per day) */
  offered: Record<string, number>;
}

export const newProfile = (name: string): Profile => ({ name, hearts: {}, errands: [], done: 0, offered: {} });
export const heartsOf = (p: Profile, id: string) => p.hearts[id] ?? 0;
export const totalHearts = (p: Profile) => Object.values(p.hearts).reduce((a, b) => a + b, 0);
export const openErrands = (p: Profile) => p.errands.filter((e) => e.status === "open");
const dayOf = (t: number) => Math.floor(t / 1440) + 1;

/** the errand this villager would offer right now, or null (already asked today, too many open, etc.) */
export function offerFrom(p: Profile, giver: VillagerPublic, roster: VillagerPublic[], t: number): Omit<Errand, "id" | "created" | "due" | "status"> | null {
  if (p.offered[giver.id] === dayOf(t) || openErrands(p).length >= MAX_OPEN) return null;
  if (openErrands(p).some((e) => e.from === giver.id)) return null;
  const options = (NEEDS[giver.role] ?? [])
    .map((n) => ({ ...n, to: roster.find((v) => v.role === n.from && v.id !== giver.id) }))
    .filter((n): n is { from: string; item: string; to: VillagerPublic } => Boolean(n.to));
  if (!options.length) return null;
  const pick = options[hash(`${p.name}:${giver.id}:${dayOf(t)}`) % options.length];
  return { from: giver.id, to: pick.to.id, item: pick.item,
           ask: `Could you ask ${pick.to.name} the ${pick.to.role} for ${pick.item}? I need it before ${clockOf(t + ERRAND_MINUTES)}.` };
}

export function accept(p: Profile, offer: NonNullable<ReturnType<typeof offerFrom>>, t: number): Errand {
  const e: Errand = { ...offer, id: `e${t}-${offer.from}`, created: t, due: t + ERRAND_MINUTES, status: "open" };
  p.errands = [...p.errands.filter((x) => x.status === "open"), e];   // keep only open errands in the profile
  p.offered[offer.from] = dayOf(t);
  return e;
}

export type Delivery = { ok: true; errand: Errand; hearts: { from: number; to: number } } | { ok: false; error: string };

/** the player is next to `recipientId` and hands over the message for errand `id` */
export function deliver(p: Profile, id: string, recipientId: string, t: number): Delivery {
  const e = p.errands.find((x) => x.id === id);
  if (!e || e.status !== "open") return { ok: false, error: "that errand is no longer open" };
  if (t > e.due) { e.status = "expired"; return { ok: false, error: "too late: that errand has expired" }; }
  if (e.to !== recipientId) return { ok: false, error: "this message is for someone else" };
  e.status = "done";
  p.done++;
  for (const id of [e.from, e.to]) p.hearts[id] = Math.min(MAX_HEARTS, heartsOf(p, id) + 1);
  p.errands = p.errands.filter((x) => x.status === "open");
  return { ok: true, errand: e, hearts: { from: heartsOf(p, e.from), to: heartsOf(p, e.to) } };
}

/** mark overdue errands as expired and remove them; returns the ones that just expired */
export function expire(p: Profile, t: number): Errand[] {
  const late = p.errands.filter((e) => e.status === "open" && t > e.due);
  for (const e of late) e.status = "expired";
  p.errands = p.errands.filter((e) => e.status === "open");
  return late;
}

/** how a villager feels about the player, in words the conversation model can use */
export function relationship(p: Profile, id: string): string {
  const h = heartsOf(p, id);
  return h >= 4 ? `${p.name} is a close friend who has helped you many times.`
    : h >= 2 ? `You know ${p.name}: they have run errands for you and you like them.`
    : h === 1 ? `You have met ${p.name} once or twice; they helped you before.`
    : `${p.name} is a newcomer you don't know yet.`;
}

function clockOf(t: number) {
  const h = Math.floor((t % 1440) / 60), m = t % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}
