// The shared village server, tested with fake sockets and an in-memory store (mock villagers, no network).
import { describe, expect, it } from "vitest";
import type { SavedVillage } from "../agents/sim";
import { memoryBudget } from "../server/budget";
import { MAX_PLAYERS, SPAWN, type ServerMessage, type Store, VillageServer } from "../server/village-server";

function fakeSocket() {
  const s = { sent: [] as ServerMessage[], closed: false,
    send(d: string) { s.sent.push(JSON.parse(d)); }, close() { s.closed = true; } };
  return s;
}
const last = <T extends ServerMessage["type"]>(s: ReturnType<typeof fakeSocket>, type: T) =>
  [...s.sent].reverse().find((m) => m.type === type) as Extract<ServerMessage, { type: T }> | undefined;

function memoryStore() {
  const st = { saved: null as SavedVillage | null, saves: 0, chats: [] as unknown[] };
  const store: Store = {
    async load() { return st.saved ? structuredClone(st.saved) : null; },
    async save(v) { st.saved = structuredClone(v); st.saves++; },
    async logChat(r) { st.chats.push(r); },
  };
  return { st, store };
}

async function server(store = memoryStore().store) {
  const s = new VillageServer({ mock: true, budget: memoryBudget() }, store);
  await s.init();
  return s;
}

/** put a player right next to a villager (tests skip the walk) */
function standNextTo(srv: VillageServer, playerId: string, villagerId: string) {
  const v = srv.village.get(villagerId);
  srv.players.get(playerId)!.pos = { ...v.pos };
}

describe("shared village server", () => {
  it("welcomes a player with a name, the public roster only, and a snapshot", async () => {
    const srv = await server();
    const sock = fakeSocket();
    srv.connect(sock);
    const w = last(sock, "welcome")!;
    expect(w.you).toMatchObject({ name: expect.any(String), ...SPAWN });
    expect(w.roster).toHaveLength(8);
    expect(Object.keys(w.roster[0]).sort()).toEqual(["facts", "home", "id", "name", "role", "work_hours", "workplace"]);
    expect(w.mode).toBe("mock");
    expect(w.tick.villagers).toHaveLength(8);
  });

  it("every player sees every other player in each tick", async () => {
    const srv = await server();
    const a = fakeSocket(), b = fakeSocket();
    const ida = srv.connect(a)!, idb = srv.connect(b)!;
    await srv.tick();
    for (const s of [a, b]) expect(last(s, "tick")!.players.map((p) => p.id).sort()).toEqual([ida, idb].sort());
    expect(new Set([last(a, "welcome")!.you.name, last(b, "welcome")!.you.name]).size).toBe(2);
  });

  it("accepts one-tile steps and rejects jumps, walls and floods", async () => {
    const srv = await server();
    const sock = fakeSocket();
    const id = srv.connect(sock)!;
    await srv.message(id, JSON.stringify({ type: "move", x: SPAWN.x + 1, y: SPAWN.y }));
    expect(srv.players.get(id)!.pos).toEqual({ x: SPAWN.x + 1, y: SPAWN.y });
    await srv.message(id, JSON.stringify({ type: "move", x: 0, y: 0 }));                      // teleport
    expect(last(sock, "error")?.message).toBe("move rejected");
    expect(srv.players.get(id)!.pos).toEqual({ x: SPAWN.x + 1, y: SPAWN.y });
    srv.players.get(id)!.pos = { x: 36, y: 19 };
    await srv.message(id, JSON.stringify({ type: "move", x: 36, y: 20 }));                    // into the harbour
    expect(srv.players.get(id)!.pos).toEqual({ x: 36, y: 19 });
    for (let i = 0; i < 40; i++) await srv.message(id, JSON.stringify({ type: "move", x: 36 - (i % 2), y: 19 }));
    expect(sock.sent.filter((m) => m.type === "error").length).toBeGreaterThan(20);          // 15 moves/s cap
  });

  it("talking needs the player to be close, and the reply is remembered and logged", async () => {
    const { st, store } = memoryStore();
    const srv = await server(store);
    const sock = fakeSocket();
    const id = srv.connect(sock)!;
    const name = last(sock, "welcome")!.you.name;
    srv.players.get(id)!.pos = { x: 0, y: 27 };
    await srv.message(id, JSON.stringify({ type: "talk", villagerId: "v1", message: "hello" }));
    expect(last(sock, "error")?.message).toMatch(/walk closer/);

    standNextTo(srv, id, "v1");
    await srv.message(id, JSON.stringify({ type: "talk", villagerId: "v1", message: "the bridge is closed" }));
    expect(last(sock, "reply")).toMatchObject({ villagerId: "v1", source: "mock", reply: expect.any(String) });
    expect(srv.village.get("v1").memory.items.some((m) => m.text === `${name} told me: the bridge is closed`)).toBe(true);
    expect(st.chats).toHaveLength(1);
  });

  it("one player's news reaches the other player's log", async () => {
    const srv = await server();
    const a = fakeSocket(), b = fakeSocket();
    const ida = srv.connect(a)!;
    srv.connect(b);
    standNextTo(srv, ida, "v1");
    await srv.message(ida, JSON.stringify({ type: "talk", villagerId: "v1", message: "a white stag is in the park" }));
    await srv.tick();
    expect(last(b, "tick")!.events.some((e) => e.kind === "player" && e.text.includes("white stag"))).toBe(true);
  });

  it("limits each player to 3 messages a minute", async () => {
    const srv = await server();
    const sock = fakeSocket();
    const id = srv.connect(sock)!;
    standNextTo(srv, id, "v2");
    for (let i = 0; i < 4; i++) await srv.message(id, JSON.stringify({ type: "talk", villagerId: "v2", message: `hi ${i}` }));
    expect(sock.sent.filter((m) => m.type === "reply")).toHaveLength(3);
    expect(last(sock, "error")?.message).toBe("slow down a little");
  });

  it("survives a restart: time, positions and memories come back from storage", async () => {
    const { st, store } = memoryStore();
    const first = await server(store);
    const id = first.connect(fakeSocket())!;
    standNextTo(first, id, "v3");
    await first.message(id, JSON.stringify({ type: "talk", villagerId: "v3", message: "remember the blue chest" }));
    for (let i = 0; i < 90; i++) await first.tick();
    await first.disconnect(id);                         // last player leaves -> saved
    expect(st.saves).toBeGreaterThan(0);

    const second = await server(store);
    expect(second.village.t).toBe(first.village.t);
    expect(second.village.get("v3").memory.items.some((m) => m.text.includes("blue chest"))).toBe(true);
    expect(second.village.villagers.map((s) => s.pos)).toEqual(first.village.villagers.map((s) => s.pos));
  });

  it("turns players away when the village is full", async () => {
    const srv = await server();
    for (let i = 0; i < MAX_PLAYERS; i++) srv.connect(fakeSocket());
    const extra = fakeSocket();
    expect(srv.connect(extra)).toBeNull();
    expect(extra.closed).toBe(true);
    expect(last(extra, "error")?.message).toMatch(/full/);
  });

  it("ignores garbage and unknown messages without crashing", async () => {
    const srv = await server();
    const sock = fakeSocket();
    const id = srv.connect(sock)!;
    await srv.message(id, "{not json");
    await srv.message(id, JSON.stringify({ type: "hack" }));
    await srv.message(id, JSON.stringify({ type: "talk", villagerId: "nobody", message: "x" }));
    expect(sock.sent.filter((m) => m.type === "error")).toHaveLength(3);
  });
});
