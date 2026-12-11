// Connects to the shared village over a WebSocket, then renders it (scene.ts) and runs the side panel.
// Everything the server sends is treated as untrusted text: it is escaped before it touches the DOM.
import Phaser from "phaser";
import { clock } from "../agents/memory";
import { GRID } from "../agents/world";
import { BUILD } from "../server/build";
import type { ServerMessage } from "../server/village-server";
import { ClientWorld } from "./client-world";
import { TILE, VillageScene, ZOOM } from "./scene";

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const badge = (source: string) => {
  const cls = source === "mock" ? "mock" : source === "scripted" || source === "schedule" ? "scripted" : "live";
  return `<span class="badge ${cls}">${esc(source)}</span>`;
};

let ws: WebSocket;
let world: ClientWorld | null = null;
let scene: VillageScene | null = null;
let selected: string | null = null;
let ticks = 0;
let retry = 0;
const log: { t: number; kind: string; text: string }[] = [];
const send = (m: object) => { if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); };

function setStatus(text: string, cls: string) { const el = $("#mode"); el.textContent = text; el.className = `badge ${cls}`; }

function connect() {
  ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
  ws.onopen = () => { retry = 0; };
  ws.onmessage = (e) => onMessage(JSON.parse(e.data) as ServerMessage);
  ws.onclose = () => {
    setStatus("reconnecting…", "scripted");
    setTimeout(connect, Math.min(10_000, 500 * 2 ** retry++));   // back off: 0.5 s, 1 s, 2 s … 10 s
  };
}

function onMessage(m: ServerMessage) {
  switch (m.type) {
    case "welcome":
      if (m.build !== BUILD && m.build !== "dev" && BUILD !== "dev") { location.reload(); return; }   // a new version is live
      if (world) world.rejoin(m);   // reconnected: same scene, new identity and snapshot
      else start((world = new ClientWorld(m)));
      $("#you").textContent = m.you.name;
      setStatus(m.mode === "live" ? "live gemini" : "mock", m.mode === "live" ? "live" : "mock");
      log.length = 0;
      addEvents(m.tick.events);
      break;
    case "tick":
      world?.apply(m);
      addEvents(m.events);
      $("#clock").textContent = clock(m.t);
      $("#online").textContent = `${m.players.length} online`;
      if (selected && ++ticks % 5 === 0) send({ type: "inspect", villagerId: selected });
      renderChatAccess();
      break;
    case "card":
      if (m.villagerId === selected) renderCard(m);
      break;
    case "reply": {
      const v = world?.get(m.villagerId);
      if (v && m.villagerId === selected) {
        $("#pending")?.remove();
        chat(`<b>${esc(v.name)}:</b> ${esc(m.reply)} ${badge(m.source)}`);
      }
      break;
    }
    case "error":
      if (m.message === "move rejected") world?.moveRejected();
      else { $("#pending")?.remove(); chat(`<i>${esc(m.message)}</i>`); }
      break;
  }
}

function select(id: string) {
  selected = id;
  $("#chatlog").innerHTML = "";
  send({ type: "inspect", villagerId: id });
  renderChatAccess();
}

function start(w: ClientWorld) {
  scene = new VillageScene(w, {
    onSelect: select,
    onMove: (x, y) => send({ type: "move", x, y }),
  });
  new Phaser.Game({
    type: Phaser.AUTO, parent: "game", width: GRID.w * TILE * ZOOM, height: GRID.h * TILE * ZOOM, backgroundColor: "#1d2126",
    scene, scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  });
  // test hook for the end-to-end tests; stripped from production builds
  if (import.meta.env.DEV || import.meta.env.VITE_E2E) (window as any).__aiv = { world: () => world, scene, select };
}

function addEvents(events: { t: number; kind: string; text: string }[]) {
  if (!events.length) return;
  log.push(...events);
  log.splice(0, Math.max(0, log.length - 14));
  $("#log").innerHTML = [...log].reverse().map((e) => `<li class="${esc(e.kind)}">${clock(e.t).slice(6)} ${esc(e.text)}</li>`).join("");
}

function renderCard(c: Extract<ServerMessage, { type: "card" }>) {
  const v = world!.get(c.villagerId);
  const why = !c.last ? "" : c.last.budget ? ` <small>(${esc(c.last.budget.replace(/_/g, " "))})</small>`
    : c.last.fallback ? " <small>(model unavailable, followed schedule)</small>"
    : !c.last.validFirstTry && c.last.attempts > 1 ? " <small>(fixed after validator feedback)</small>" : "";
  $("#card").className = "";
  $("#card").innerHTML = `
    <h3>${esc(v.name)}</h3><div class="role">the ${esc(v.role)} · works at the ${esc(v.workplace)} ${v.work_hours[0]}:00–${v.work_hours[1]}:00</div>
    <div class="doing">Now: <b>${esc(c.doing)}</b></div>
    <div>Last decision: ${c.last ? badge(c.last.source) + why : "—"}</div>
    <div class="facts"><b>About ${esc(v.name)}:</b> ${v.facts.map(esc).join(" · ")}</div>
    <ul>${c.memories.map((m) => `<li>${clock(m.t).slice(6)} ${esc(m.text)}</li>`).join("") || "<li>no memories yet</li>"}</ul>`;
}

function renderChatAccess() {
  if (!world) return;
  const near = selected ? world.near(selected) : false;
  const input = $("#chatinput") as HTMLInputElement;
  $("#chat").hidden = !selected;
  input.disabled = !near;
  ($("#chatform button") as HTMLButtonElement).disabled = !near;
  input.placeholder = near ? `Say something to ${world.get(selected!).name}…` : "Walk closer to talk…";
}

function chat(html: string, id?: string) {
  $("#chatlog").insertAdjacentHTML("beforeend", `<p${id ? ` id="${id}"` : ""}>${html}</p>`);
  $("#chatlog").scrollTop = 1e9;
}

$("#chatform").addEventListener("submit", (ev) => {
  ev.preventDefault();
  const input = $("#chatinput") as HTMLInputElement;
  const message = input.value.trim();
  if (!message || !selected || !world) return;
  input.value = "";
  chat(`<span class="you">You: ${esc(message)}</span>`);
  chat(`<i>${esc(world.get(selected).name)} is thinking…</i>`, "pending");
  send({ type: "talk", villagerId: selected, message });
});

connect();
