// The browser's brain: asks the server for each decision that involves a real choice (agents/router.ts). If the server can't be reached, the villager
// falls back to its schedule locally, labelled "scripted", so the village never freezes.
import { decide } from "../agents/agent";
import { route } from "../agents/router";
import { scriptedAction } from "../agents/schedule";
import type { Brain } from "../agents/sim";
import type { Decision, VillagerPublic } from "../agents/types";

export const remoteBrain: Brain = async (v, perception, memories, ctx) => {
  if (!route(v, perception).ask) {   // no real choice: follow the schedule without a model call
    return decide(v, perception, ctx, async () => ({ action: scriptedAction(v, perception), source: "schedule" }));
  }
  try {
    const res = await fetch("/api/decide", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ villagerId: v.id, perception, memories, ctx }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as Decision;
  } catch {
    return decide(v, perception, ctx, async () => ({ action: scriptedAction(v, perception), source: "scripted" }));
  }
};

export async function talk(villagerId: string, message: string, memories: unknown, perception: unknown) {
  const res = await fetch("/api/talk", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ villagerId, message, memories, perception }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as { reply: string; source: string; budget?: string };
}

export async function health(): Promise<{ mode: string }> {
  try { return await (await fetch("/api/health")).json(); } catch { return { mode: "offline" }; }
}

export async function roster(): Promise<(VillagerPublic & { facts: string[] })[]> {
  const res = await fetch("/api/roster");
  if (!res.ok) throw new Error(`roster: HTTP ${res.status}`);
  return res.json();
}
