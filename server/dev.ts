// Local dev server: Vite (the game) + the /api routes, on one port. Run: npm run dev
//   MOCK_AI=1 (default)  deterministic mock villagers, no key needed, labelled "mock" in the UI
//   MOCK_AI=0            real Gemini through the role/fallback chain (needs GEMINI_API_KEY in .env)
import { readFileSync, existsSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { createServer as createVite } from "vite";

// load .env without printing it (process env wins, so `MOCK_AI=0 npm run dev` works)
if (existsSync(".env")) {
  for (const line of readFileSync(".env", "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}
const { handleDecide, handleHealth, handleRoster, handleTalk, HttpError, makeEnv } = await import("./handlers");
const env = makeEnv();
const PORT = Number(process.env.PORT ?? 5173);

const vite = await createVite({ server: { middlewareMode: true }, appType: "spa" });

async function readJson(req: IncomingMessage) {
  let raw = "";
  for await (const chunk of req) { raw += chunk; if (raw.length > 64_000) throw new HttpError(413, "body too large"); }
  try { return JSON.parse(raw || "{}"); } catch { throw new HttpError(400, "invalid JSON"); }
}

createServer(async (req, res) => {
  if (!req.url?.startsWith("/api/")) return vite.middlewares(req, res);
  const client = req.socket.remoteAddress ?? "local";
  const send = (status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  try {
    if (req.url === "/api/health") return send(200, await handleHealth(env));
    if (req.url === "/api/roster") return send(200, handleRoster());
    if (req.method !== "POST") return send(405, { error: "POST only" });
    const body = await readJson(req);
    if (req.url === "/api/decide") return send(200, await handleDecide(body, client, env));
    if (req.url === "/api/talk") return send(200, await handleTalk(body, client, env));
    return send(404, { error: "not found" });
  } catch (e) {
    if (e instanceof HttpError) return send(e.status, { error: e.message });
    console.error("api error:", (e as Error).message);
    return send(500, { error: "internal error" });
  }
}).listen(PORT, () => {
  console.log(`AI Village on http://localhost:${PORT}  (${env.mock ? "MOCK villagers: no API calls" : "LIVE Gemini villagers"})`);
});
