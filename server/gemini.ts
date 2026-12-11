// Calls Gemini by ROLE, never by model name. Each role tries its models in order (config/models.json) and
// moves to the next one on access, quota or overload errors. The key is sent only in a header, and error
// messages never include it.
import models from "../config/models.json";

export type Role = "routine" | "conversation" | "reflection";
const BASE = "https://generativelanguage.googleapis.com/v1beta";
// 404 = model retired / not available to this key; 400 = this model rejects a parameter (models differ in
// which thinking settings they accept), so the next model in the chain may still take the same request
const RETRYABLE = new Set([400, 404, 429, 500, 503]);

export interface GeminiResult { json: any; model: string; ms: number }

export class AllModelsFailed extends Error {}

/** last few failures (model + status only, never the key) for /api/health */
const recent: { at: string; role: Role; model: string; status: string }[] = [];
function note(role: Role, model: string, status: string) {
  recent.push({ at: new Date().toISOString().slice(11, 19), role, model, status });
  if (recent.length > 12) recent.shift();
}
export const recentFailures = () => [...recent];

/** remembers models that recently failed, so a busy model isn't retried on every request */
const coolDown = new Map<string, number>();
const COOL_MS = 60_000;
/** a slow model is treated like a busy one: a villager can't stand frozen for 20 s waiting to decide */
const TIMEOUT_MS: Record<Role, number> = { routine: 6_000, conversation: 9_000, reflection: 15_000 };

/** `chain` overrides the configured models for this call (the eval pins one model per run) */
export async function callRole(role: Role, body: object, key: string, fetchImpl: typeof fetch = fetch,
                               chain: string[] = (models as Record<string, any>)[role]): Promise<GeminiResult> {
  const errors: string[] = [];
  for (const model of chain) {
    if ((coolDown.get(model) ?? 0) > Date.now()) { errors.push(`${model}: cooling down`); continue; }
    const t0 = Date.now();
    let res: Response;
    try {
      res = await fetchImpl(`${BASE}/models/${model}:generateContent`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS[role]),
      });
    } catch (e) {
      errors.push(`${model}: ${(e as Error).name}`);
      note(role, model, (e as Error).name);
      coolDown.set(model, Date.now() + COOL_MS);
      continue;
    }
    if (res.ok) {
      const json: any = await res.json();
      const finish = json?.candidates?.[0]?.finishReason;
      if (finish && finish !== "STOP") note(role, model, `finish ${finish}`);   // e.g. MAX_TOKENS, SAFETY
      return { json, model, ms: Date.now() - t0 };
    }
    errors.push(`${model}: HTTP ${res.status}`);
    note(role, model, `HTTP ${res.status}`);
    if (!RETRYABLE.has(res.status)) break;              // 401/403: a bad key won't work on another model either
    coolDown.set(model, Date.now() + (res.status === 404 ? 3_600_000 : res.status === 400 ? 600_000 : res.status === 503 ? 15_000 : COOL_MS));
  }
  throw new AllModelsFailed(errors.join("; "));
}

export function resetCoolDown() { coolDown.clear(); recent.length = 0; }
export const coolingDown = () => [...coolDown].filter(([, t]) => t > Date.now()).map(([m]) => m);

export function firstFunctionCall(json: any) {
  const parts = json?.candidates?.[0]?.content?.parts ?? [];
  return parts.find((p: any) => p.functionCall)?.functionCall;
}

export function firstText(json: any): string {
  const parts = json?.candidates?.[0]?.content?.parts ?? [];
  return parts.map((p: any) => p.text ?? "").join("").trim();
}

/** Text of a reply; if the model ran out of tokens mid-sentence, cut back to the last full sentence. */
export function completeText(json: any): string {
  const t = firstText(json);
  if (json?.candidates?.[0]?.finishReason !== "MAX_TOKENS") return t;
  const cut = Math.max(t.lastIndexOf(". "), t.lastIndexOf("! "), t.lastIndexOf("? "));
  return cut > 0 ? t.slice(0, cut + 1) : /[.!?]$/.test(t) ? t : "";
}

export function usage(json: any): number {
  return json?.usageMetadata?.totalTokenCount ?? 0;
}
