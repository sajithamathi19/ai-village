// npm run dev: the Worker (wrangler dev, port 8787), then the Vite dev server (port 5173) once the Worker
// answers. Local secrets come from .env (wrangler reads it for local dev); nothing is printed.
import { spawn } from "node:child_process";
const run = (cmd, args) => spawn(cmd, args, { stdio: "inherit", env: { ...process.env, WRANGLER_SEND_METRICS: "false" } });
// mock villagers unless told otherwise (`npm run dev -- --var MOCK_AI:0` for live Gemini)
const extra = process.argv.slice(2);
const children = [run("npx", ["wrangler", "dev", "--port", "8787", ...(extra.length ? extra : ["--var", "MOCK_AI:1"])])];
const stop = () => { for (const c of children) c.kill(); process.exit(); };
process.on("SIGINT", stop); process.on("SIGTERM", stop);
children[0].on("exit", stop);

for (let i = 0; ; i++) {
  try { if ((await fetch("http://localhost:8787/api/health")).ok) break; } catch {}
  if (i > 120) { console.error("the Worker did not start"); stop(); }
  await new Promise((r) => setTimeout(r, 500));
}
const vite = run("npx", ["vite", "--port", "5173"]);
children.push(vite);
vite.on("exit", stop);
