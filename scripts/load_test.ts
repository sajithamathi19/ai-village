// Load test: N bot players in the shared village at once. Every bot walks real paths (each step validated
// by the server) and keeps trying to chat with the nearest villager, while villager decisions and replies
// take as long as the real model (MOCK_LATENCY_MS on the server). It measures what every player feels:
// the gap between ticks (should stay ~1000 ms if slow model calls never block the game loop) and chat time.
//
//   npx wrangler dev --port 8792 --var MOCK_AI:1 --var MOCK_LATENCY_MS:3300 --persist-to /tmp/aiv-load
//   (keep the state directory outside the project: wrangler restarts when files in the project change)
//   npx tsx scripts/load_test.ts ws://localhost:8792/ws 40 120
import { findPath } from "../agents/path";
import { TALK_RANGE } from "../agents/validator";
import { GRID, isBlocked } from "../agents/world";

const [url = "ws://localhost:8792/ws", nArg = "40", secondsArg = "120"] = process.argv.slice(2);
const N = Number(nArg), SECONDS = Number(secondsArg);
const gaps: number[] = [], chatMs: number[] = [];
let ticks = 0, moves = 0, rejected = 0, talks = 0, replies = 0, limited = 0, tooFar = 0, connected = 0;

const pct = (xs: number[], q: number) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : NaN; };
const randomTile = () => { for (;;) { const t = { x: Math.floor(Math.random() * GRID.w), y: Math.floor(Math.random() * GRID.h) }; if (!isBlocked(t.x, t.y)) return t; } };

function bot(i: number) {
  return new Promise<void>((done) => {
    const ws = new WebSocket(url);
    let myId = "", resync = false;
    let me = { x: 0, y: 0 }, path: { x: number; y: number }[] = [], lastTick = 0;
    let villagers: { id: string; x: number; y: number }[] = [];
    let talkSent = 0;
    const timers: ReturnType<typeof setInterval>[] = [];
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data));
      if (m.type === "welcome") {
        connected++;
        me = { x: m.you.x, y: m.you.y }; myId = m.you.id;
        villagers = m.tick.villagers;
        timers.push(setInterval(() => {                 // walk: one step every 150 ms (server allows 15/s)
          if (resync) return;                           // wait for the server's position
          if (!path.length) path = findPath(me, randomTile());
          const step = path.shift();
          if (!step) return;
          me = step; moves++;
          ws.send(JSON.stringify({ type: "move", ...step }));
        }, 150));
        timers.push(setInterval(() => {                 // chat: try the nearest villager every ~8 s
          const near = villagers.map((v) => ({ v, d: Math.max(Math.abs(v.x - me.x), Math.abs(v.y - me.y)) })).sort((a, b) => a.d - b.d)[0];
          if (!near) return;
          if (near.d > TALK_RANGE) { path = findPath(me, { x: near.v.x, y: near.v.y }); return; }
          talks++; talkSent = performance.now();
          ws.send(JSON.stringify({ type: "talk", villagerId: near.v.id, message: `hello from bot ${i}` }));
        }, 8000 + Math.random() * 2000));
      }
      if (m.type === "tick") {
        const now = performance.now();
        if (lastTick) gaps.push(now - lastTick);
        lastTick = now; ticks++;
        villagers = m.villagers;
        const mine = m.players.find((p: { id: string }) => p.id === myId);
        if (resync && mine) { me = { x: mine.x, y: mine.y }; path = []; resync = false; }   // like the real client
      }
      if (m.type === "reply") { replies++; chatMs.push(performance.now() - talkSent); }
      if (m.type === "error") {
        if (m.message === "move rejected") { rejected++; path = []; resync = true; }
        else if (m.message === "slow down a little") limited++;
        else if (String(m.message).startsWith("walk closer")) tooFar++;
      }
    };
    setTimeout(() => { timers.forEach(clearInterval); ws.close(); done(); }, SECONDS * 1000);
  });
}

const t0 = performance.now();
await Promise.all(Array.from({ length: N }, (_, i) => new Promise<void>((r) => setTimeout(() => bot(i).then(r), i * 50))));
const result = {
  bots: N, connected, seconds: Math.round((performance.now() - t0) / 1000), ticks_received: ticks,
  tick_gap_ms: { p50: Math.round(pct(gaps, 0.5)), p95: Math.round(pct(gaps, 0.95)), p99: Math.round(pct(gaps, 0.99)), max: Math.round(Math.max(...gaps)) },
  moves_sent: moves, moves_rejected: rejected,
  chats_sent: talks, replies, rate_limited: limited, too_far: tooFar,
  chat_reply_ms: { p50: Math.round(pct(chatMs, 0.5)), p95: Math.round(pct(chatMs, 0.95)) },
};
console.log(JSON.stringify(result, null, 2));
process.exit(0);
