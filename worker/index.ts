// Cloudflare Worker + Durable Object (free tier). The Worker serves the game and routes /ws and /api/health
// to the single VillageDO; the DO owns the shared village (server/village-server.ts) and stores it in SQLite.
import { DurableObject } from "cloudflare:workers";
import type { SavedVillage } from "../agents/sim";
import { handleHealth, makeEnv, type Env as AppEnv } from "../server/handlers";
import { BUILD } from "../server/build";
import { type Store, VillageServer } from "../server/village-server";

export interface Env {
  VILLAGE: DurableObjectNamespace<VillageDO>;
  ASSETS: Fetcher;
  GEMINI_API_KEY?: string;
  MOCK_AI?: string;
  DAILY_CALL_LIMIT?: string;
}

const MS_PER_GAME_MINUTE = 1000;   // one game day = 24 real minutes

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/ws" || url.pathname === "/api/health") {
      const fwd = new Request(req);
      fwd.headers.set("x-build", BUILD);   // the Worker always runs the newest deploy
      return env.VILLAGE.get(env.VILLAGE.idFromName("main")).fetch(fwd);
    }
    return env.ASSETS.fetch(req);
  },
} satisfies ExportedHandler<Env>;

function sqlStore(sql: SqlStorage): Store {
  sql.exec(`CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
  sql.exec(`CREATE TABLE IF NOT EXISTS chats (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, t INTEGER,
            player TEXT, villager TEXT, message TEXT, reply TEXT, source TEXT)`);
  sql.exec(`CREATE TABLE IF NOT EXISTS players (token TEXT PRIMARY KEY, profile TEXT NOT NULL, seen TEXT NOT NULL)`);
  return {
    async load() {
      const row = sql.exec<{ value: string }>(`SELECT value FROM kv WHERE key = 'village'`).toArray()[0];
      return row ? (JSON.parse(row.value) as SavedVillage) : null;
    },
    async save(v) {
      sql.exec(`INSERT INTO kv (key, value) VALUES ('village', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, JSON.stringify(v));
    },
    async logChat(r) {
      sql.exec(`INSERT INTO chats (at, t, player, villager, message, reply, source) VALUES (?, ?, ?, ?, ?, ?, ?)`,
               new Date().toISOString(), r.t, r.player, r.villager, r.message, r.reply, r.source);
      sql.exec(`DELETE FROM chats WHERE id <= (SELECT MAX(id) FROM chats) - 5000`);   // keep the newest 5,000
    },
    loadProfile(token) {
      const row = sql.exec<{ profile: string }>(`SELECT profile FROM players WHERE token = ?`, token).toArray()[0];
      return row ? JSON.parse(row.profile) : null;
    },
    saveProfile(token, p) {
      sql.exec(`INSERT INTO players (token, profile, seen) VALUES (?, ?, ?) ON CONFLICT(token) DO UPDATE SET profile = excluded.profile, seen = excluded.seen`,
               token, JSON.stringify(p), new Date().toISOString());
    },
  };
}

export class VillageDO extends DurableObject<Env> {
  private server: VillageServer;
  private appEnv: AppEnv;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.appEnv = makeEnv();   // nodejs_compat fills process.env from Worker vars and secrets
    this.server = new VillageServer(this.appEnv, sqlStore(ctx.storage.sql));
    ctx.blockConcurrencyWhile(() => this.server.init());
  }

  async fetch(req: Request): Promise<Response> {
    const latest = req.headers.get("x-build");
    if (latest && latest !== BUILD) {
      // this instance is still running an older deploy: save, disconnect everyone, and restart on the new code
      await this.server.shutdown("updating to a new version");
      if (this.timer) { clearInterval(this.timer); this.timer = null; }
      this.ctx.abort("new version deployed");
    }
    if (new URL(req.url).pathname === "/api/health") {
      const h = await handleHealth(this.appEnv);
      return Response.json({ ...h, build: BUILD, players: this.server.players.size, game_time: this.server.village.t }, { headers: { "cache-control": "no-store" } });
    }
    if (req.headers.get("upgrade") !== "websocket") return new Response("expected a WebSocket", { status: 426 });
    const [client, socket] = Object.values(new WebSocketPair());
    socket.accept();
    const id = this.server.connect(socket, new URL(req.url).searchParams.get("token"));
    if (id) {
      socket.addEventListener("message", (e) => { void this.server.message(id, String(e.data)); });
      const leave = () => { void this.server.disconnect(id).then(() => this.stopIfEmpty()); };
      socket.addEventListener("close", leave);
      socket.addEventListener("error", leave);
      this.timer ??= setInterval(() => { void this.server.tick(); }, MS_PER_GAME_MINUTE);
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  /** the village only runs while someone is watching, which keeps it well inside the free tier */
  private stopIfEmpty() {
    if (!this.server.active && this.timer) { clearInterval(this.timer); this.timer = null; }
  }
}
