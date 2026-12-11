// Shared wrapper for the serverless functions (files starting with _ are not routes).
import { HttpError, makeEnv, type Env } from "../server/handlers";

let env: Env | undefined;   // one per warm instance (limits are per instance; the free key cannot be charged)
export const getEnv = () => (env ??= makeEnv());

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

export function clientOf(req: Request) {
  return (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
}

export async function respond(work: () => Promise<unknown>) {
  try {
    return json(200, await work());
  } catch (e) {
    if (e instanceof HttpError) return json(e.status, { error: e.message });
    console.error("api error:", (e as Error).message);   // message only: never the request or the key
    return json(500, { error: "internal error" });
  }
}

export async function readBody(req: Request) {
  const text = await req.text();
  if (text.length > 64_000) throw new HttpError(413, "body too large");
  try { return JSON.parse(text || "{}"); } catch { throw new HttpError(400, "invalid JSON"); }
}
