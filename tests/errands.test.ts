import { describe, expect, it } from "vitest";
import villagersJson from "../data/curated/villagers.json";
import { accept, deliver, expire, ERRAND_MINUTES, heartsOf, MAX_HEARTS, MAX_OPEN, newProfile, offerFrom, relationship, totalHearts } from "../agents/errands";
import type { VillagerPublic } from "../agents/types";

const ROSTER = villagersJson as unknown as VillagerPublic[];
const byRole = (r: string) => ROSTER.find((v) => v.role === r)!;
const T = 8 * 60;   // day 1, 08:00

describe("errands and friendship", () => {
  it("every villager has an errand for someone else in the village", () => {
    for (const v of ROSTER) {
      const o = offerFrom(newProfile("Tester"), v, ROSTER, T);
      expect(o, v.role).not.toBeNull();
      expect(o!.to).not.toBe(v.id);
      expect(o!.ask).toContain(ROSTER.find((x) => x.id === o!.to)!.name);
    }
  });

  it("delivering to the right villager in time earns a heart with both of them", () => {
    const p = newProfile("Tester");
    const baker = byRole("baker");
    const e = accept(p, offerFrom(p, baker, ROSTER, T)!, T);
    const r = deliver(p, e.id, e.to, T + 30);
    expect(r).toMatchObject({ ok: true, hearts: { from: 1, to: 1 } });
    expect(p.done).toBe(1);
    expect(totalHearts(p)).toBe(2);
    expect(p.errands).toHaveLength(0);
  });

  it("the wrong villager, a late delivery or a repeat delivery all fail without hearts", () => {
    const p = newProfile("Tester");
    const e = accept(p, offerFrom(p, byRole("fisher"), ROSTER, T)!, T);
    const wrong = ROSTER.find((v) => v.id !== e.to && v.id !== e.from)!;
    expect(deliver(p, e.id, wrong.id, T + 1)).toEqual({ ok: false, error: "this message is for someone else" });
    expect(deliver(p, e.id, e.to, T + ERRAND_MINUTES + 1)).toMatchObject({ ok: false, error: expect.stringMatching(/expired/) });
    expect(deliver(p, e.id, e.to, T + 2)).toMatchObject({ ok: false });
    expect(totalHearts(p)).toBe(0);
  });

  it("one errand per villager per day, at most three open at once", () => {
    const p = newProfile("Tester");
    const baker = byRole("baker");
    accept(p, offerFrom(p, baker, ROSTER, T)!, T);
    expect(offerFrom(p, baker, ROSTER, T + 5)).toBeNull();                  // already asked today
    for (const r of ["guard", "teacher"]) accept(p, offerFrom(p, byRole(r), ROSTER, T)!, T);
    expect(offerFrom(p, byRole("trader"), ROSTER, T)).toBeNull();           // three open
    expect(expire(p, T + ERRAND_MINUTES + 1)).toHaveLength(MAX_OPEN);
    expect(offerFrom(p, baker, ROSTER, T + 1440)).not.toBeNull();           // a new day, a new errand
  });

  it("hearts are capped and change how villagers see the player", () => {
    const p = newProfile("Tester");
    const healer = byRole("healer");
    expect(relationship(p, healer.id)).toMatch(/newcomer/);
    for (let day = 0; day < 8; day++) {
      const t = T + day * 1440;
      const e = accept(p, offerFrom(p, healer, ROSTER, t)!, t);
      deliver(p, e.id, e.to, t + 10);
    }
    expect(heartsOf(p, healer.id)).toBe(MAX_HEARTS);
    expect(relationship(p, healer.id)).toMatch(/close friend/);
  });
});
