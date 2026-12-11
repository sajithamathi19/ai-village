// Cost controls: a per-client rate limit and a global daily call budget. When the budget is spent the
// village switches to scripted villagers and says so, instead of failing or running up a bill.
// In-memory here (one dev server); the deployed version swaps in Upstash Redis behind the same interface.

export interface Budget {
  /** `bucket` separates traffic kinds (e.g. "decide:<ip>" vs "talk:<ip>"), each with its own per-minute limit */
  allow(bucket: string, perMinute?: number): { ok: true } | { ok: false; reason: "rate_limited" | "daily_budget_spent" };
  stats(): { callsToday: number; dailyLimit: number; tokensToday: number };
  addTokens(n: number): void;
}

export function memoryBudget(perMinute = Number(process.env.RATE_PER_MINUTE ?? 30),
                             dailyLimit = Number(process.env.DAILY_CALL_LIMIT ?? 1500),
                             now = () => Date.now()): Budget {
  const windows = new Map<string, number[]>();
  let day = new Date(now()).toDateString(), callsToday = 0, tokensToday = 0;
  return {
    allow(client, limit = perMinute) {
      const today = new Date(now()).toDateString();
      if (today !== day) { day = today; callsToday = 0; tokensToday = 0; }
      if (callsToday >= dailyLimit) return { ok: false, reason: "daily_budget_spent" };
      const t = now();
      const recent = (windows.get(client) ?? []).filter((x) => t - x < 60_000);
      if (recent.length >= limit) { windows.set(client, recent); return { ok: false, reason: "rate_limited" }; }
      recent.push(t);
      windows.set(client, recent);
      callsToday++;
      return { ok: true };
    },
    stats: () => ({ callsToday, dailyLimit, tokensToday }),
    addTokens(n) { tokensToday += n; },
  };
}
