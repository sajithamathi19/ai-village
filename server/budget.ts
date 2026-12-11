// Cost controls: per-bucket rate limits and a global daily call budget. When the budget is spent the
// village switches to scripted villagers and says so, instead of failing or running up a bill.
// The Gemini key is free-tier with no billing, so it can never be charged: the worst case is running out of
// daily quota, and then villagers follow their schedules. These limits keep one visitor from using it all.

export type Allowed = { ok: true } | { ok: false; reason: "rate_limited" | "daily_budget_spent" };
export interface BudgetStats { callsToday: number; dailyLimit: number; tokensToday: number }

export interface Budget {
  /** `bucket` separates traffic kinds (e.g. "decide:<ip>" vs "talk:<ip>"), each with its own per-minute limit */
  allow(bucket: string, perMinute?: number): Allowed;
  stats(): BudgetStats;
  addTokens(n: number): void;
}

const env = (k: string, d: number) => Number(process.env[k] ?? d);

export function memoryBudget(perMinute = env("RATE_PER_MINUTE", 30), dailyLimit = env("DAILY_CALL_LIMIT", 1500),
                             now = () => Date.now()) {
  const windows = new Map<string, number[]>();
  let day = new Date(now()).toDateString(), callsToday = 0, tokensToday = 0;
  return {
    allow(bucket: string, limit = perMinute): Allowed {
      const today = new Date(now()).toDateString();
      if (today !== day) { day = today; callsToday = 0; tokensToday = 0; }
      if (callsToday >= dailyLimit) return { ok: false, reason: "daily_budget_spent" };
      const t = now();
      const recent = (windows.get(bucket) ?? []).filter((x) => t - x < 60_000);
      if (recent.length >= limit) { windows.set(bucket, recent); return { ok: false, reason: "rate_limited" }; }
      recent.push(t);
      windows.set(bucket, recent);
      callsToday++;
      return { ok: true };
    },
    stats: (): BudgetStats => ({ callsToday, dailyLimit, tokensToday }),
    addTokens(n: number) { tokensToday += n; },
  } satisfies Budget;
}
