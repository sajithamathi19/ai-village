// Cost controls: per-bucket rate limits and a global daily call budget. When the budget is spent the
// village switches to scripted villagers and says so, instead of failing or running up a bill.
// memoryBudget: one process (dev server, tests). upstashBudget: shared across serverless instances.

export type Allowed = { ok: true } | { ok: false; reason: "rate_limited" | "daily_budget_spent" };
export interface BudgetStats { callsToday: number; dailyLimit: number; tokensToday: number }

export interface Budget {
  /** `bucket` separates traffic kinds (e.g. "decide:<ip>" vs "talk:<ip>"), each with its own per-minute limit */
  allow(bucket: string, perMinute?: number): Allowed | Promise<Allowed>;
  stats(): BudgetStats | Promise<BudgetStats>;
  addTokens(n: number): void | Promise<void>;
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

/** Same rules on Upstash Redis (REST API, no SDK): fixed one-minute windows and a per-UTC-day counter. */
export function upstashBudget(url: string, token: string, perMinute = env("RATE_PER_MINUTE", 30),
                              dailyLimit = env("DAILY_CALL_LIMIT", 1500), fetchImpl: typeof fetch = fetch,
                              now = () => Date.now()): Budget {
  const redis = async (commands: (string | number)[][]): Promise<number[]> => {
    const res = await fetchImpl(`${url}/pipeline`, {
      method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(commands),
    });
    if (!res.ok) throw new Error(`budget store: HTTP ${res.status}`);
    return ((await res.json()) as { result: number }[]).map((r) => Number(r.result ?? 0));
  };
  const dayKey = () => `aiv:calls:${new Date(now()).toISOString().slice(0, 10)}`;
  const tokKey = () => `aiv:tokens:${new Date(now()).toISOString().slice(0, 10)}`;
  return {
    async allow(bucket, limit = perMinute) {
      const minute = Math.floor(now() / 60_000);
      const [calls] = await redis([["GET", dayKey()]]);
      if (calls >= dailyLimit) return { ok: false, reason: "daily_budget_spent" };
      const [inWindow] = await redis([["INCR", `aiv:rl:${bucket}:${minute}`], ["EXPIRE", `aiv:rl:${bucket}:${minute}`, 120]]);
      if (inWindow > limit) return { ok: false, reason: "rate_limited" };
      await redis([["INCR", dayKey()], ["EXPIRE", dayKey(), 172_800]]);
      return { ok: true };
    },
    async stats() {
      const [callsToday, tokensToday] = await redis([["GET", dayKey()], ["GET", tokKey()]]);
      return { callsToday, dailyLimit, tokensToday };
    },
    async addTokens(n) { if (n > 0) await redis([["INCRBY", tokKey(), n], ["EXPIRE", tokKey(), 172_800]]); },
  };
}

/** Upstash when configured (deploy), otherwise in-memory (dev). */
export function defaultBudget(): Budget {
  const { UPSTASH_REDIS_REST_URL: url, UPSTASH_REDIS_REST_TOKEN: token } = process.env;
  return url && token ? upstashBudget(url, token) : memoryBudget();
}
