// Connects to the shared village over a WebSocket, then renders it (scene.ts) and runs the side panel.
// Everything the server sends is treated as untrusted text: it is escaped before it touches the DOM.
import Phaser from "phaser";
import { clock } from "../agents/memory";
import { GRID } from "../agents/world";
import { BUILD } from "../server/build";
import type { ServerMessage } from "../server/village-server";
import { ClientWorld } from "./client-world";
import { COLORS, hex, TILE, VillageScene, ZOOM } from "./scene";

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
let lastCard: Extract<ServerMessage, { type: "card" }> | null = null;

/** a private id kept in this browser, so the village remembers you (name, hearts, errands) next visit */
function token() {
  let t = localStorage.getItem("aiv-token");
  if (!t) { t = crypto.randomUUID().replace(/-/g, ""); localStorage.setItem("aiv-token", t); }
  return t;
}
const colorOf = (id: string) => hex(COLORS[Math.max(0, world!.villagers.findIndex((v) => v.id === id)) % COLORS.length]);
const avatar = (id: string, cls = "") => `<span class="avatar ${cls}" style="background:${colorOf(id)}">${esc(world!.get(id).name[0])}</span>`;
const hearts = (n: number) => `${"♥".repeat(n)}<span class="off">${"♥".repeat(5 - n)}</span>`;

function toast(text: string) {
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = text;
  $("#toasts").append(el);
  setTimeout(() => el.remove(), 4600);
}

function setStatus(text: string, cls: string) { const el = $("#mode"); el.textContent = text; el.className = `badge ${cls}`; }

function connect() {
  ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws?token=${token()}`);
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
    case "profile":
      if (!world) break;
      world.profile = m;
      $("#you").textContent = m.name;
      $("#score").textContent = `❤ ${Object.values(m.hearts).reduce((a, b) => a + b, 0)} · ✔ ${m.done}`;
      renderErrands();
      if (lastCard) renderCard(lastCard);
      break;
    case "toast":
      toast(m.text);
      break;
    case "tick":
      world?.apply(m);
      addEvents(m.events);
      $("#clock").textContent = clock(m.t);
      $("#online").textContent = `${m.players.length} online`;
      if (selected && ++ticks % 5 === 0) send({ type: "inspect", villagerId: selected });
      renderChatAccess();
      if (ticks % 5 === 0) renderErrands();
      break;
    case "card":
      if (m.villagerId === selected) renderCard(m);
      break;
    case "reply": {
      const v = world?.get(m.villagerId);
      if (v && m.villagerId === selected) {
        $("#pending")?.remove();
        chat(`${avatar(v.id, "sm")}<span class="text">${esc(m.reply)}${badge(m.source)}</span>`);
      }
      if (m.villagerId === selected) send({ type: "inspect", villagerId: selected });   // show the new memory right away
      break;
    }
    case "error":
      if (m.message === "move rejected") world?.moveRejected();
      else { $("#pending")?.remove(); chat(esc(m.message), "note"); }
      break;
  }
}

/** whether the chat box is open; closing it is remembered in this browser */
let chatOpen = localStorage.getItem("aiv-chat") !== "closed";
function setChat(open: boolean) {
  chatOpen = open;
  localStorage.setItem("aiv-chat", open ? "open" : "closed");
  renderChatAccess();
  if (lastCard) renderCard(lastCard);
  if (open) ($("#chatinput") as HTMLInputElement).focus();
}

/** close the villager card (and its chat); click any villager to open it again */
function deselect() {
  selected = null;
  lastCard = null;
  if (world) world.selected = null;
  $("#card").className = "box empty";
  $("#card").innerHTML = "Click a villager to meet them.";
  renderChatAccess();
}

function select(id: string) {
  selected = id;
  lastCard = null;
  if (world) world.selected = id;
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
  $("#log").innerHTML = [...log].reverse().map((e) => `<li class="${esc(e.kind)}"><span class="t">${clock(e.t).slice(6)}</span>${esc(e.text)}</li>`).join("");
}

function renderCard(c: Extract<ServerMessage, { type: "card" }>) {
  lastCard = c;
  const v = world!.get(c.villagerId), near = world!.near(v.id);
  const why = !c.last ? "" : c.last.budget ? ` (${esc(c.last.budget.replace(/_/g, " "))})`
    : c.last.fallback ? " (model unavailable, followed its schedule)"
    : !c.last.validFirstTry && c.last.attempts > 1 ? " (fixed after validator feedback)" : "";
  const forThem = world!.profile.errands.find((e) => e.to === v.id && e.status === "open");
  const fromThem = world!.profile.errands.find((e) => e.from === v.id && e.status === "open");
  const actions = !near ? `<span class="note">Walk closer to ${esc(v.name)} to talk or help.</span>`
    : forThem ? `<button class="deliver" data-act="deliver">📩 Deliver ${esc(world!.get(forThem.from).name)}'s message</button>`
    : fromThem ? `<span class="note">Waiting for you to reach ${esc(world!.get(fromThem.to).name)}.</span>`
    : `<button data-act="errand">📜 Need any help?</button>`;
  $("#card").className = "box";
  $("#card").innerHTML = `
    <button class="x" data-ui="close" aria-label="Close" title="Close (Esc)">×</button>
    <div class="who">${avatar(v.id)}<div><h3>${esc(v.name)}</h3>
      <div class="role">${esc(cap(v.role))} · ${esc(cap(v.workplace))} ${v.work_hours[0]}:00–${v.work_hours[1]}:00</div></div>
      <div class="hearts" title="friendship">${hearts(world!.hearts(v.id))}</div></div>
    <div class="doing">${esc(cap(c.doing))}</div>
    <div class="actions">${actions}${chatOpen ? "" : `<button class="ghost" data-ui="chat">💬 Chat</button>`}</div>
    <h4>${esc(v.name)} remembers</h4>
    <ul>${c.memories.map((m) => `<li><span class="t">${clock(m.t).slice(6)}</span>${esc(m.text)}</li>`).join("") || "<li>nothing yet</li>"}</ul>
    <details><summary>About ${esc(v.name)}</summary>${v.facts.map(esc).join(" · ")}</details>
    <div class="decision">Last decision: ${c.last ? badge(c.last.source) + why : "—"}</div>`;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function renderErrands() {
  if (!world) return;
  const open = world.profile.errands.filter((e) => e.status === "open");
  $("#errands").innerHTML = open.length ? open.map((e) => {
    const left = e.due - world!.t, from = world!.get(e.from), to = world!.get(e.to);
    return `<li data-to="${esc(e.to)}">📩 Ask <b>${esc(to.name)}</b> for ${esc(e.item)} <span class="t">for ${esc(from.name)}</span>
      <span class="due${left < 60 ? " soon" : ""}">${Math.max(0, Math.floor(left / 60))}h ${Math.max(0, left % 60)}m</span></li>`;
  }).join("") : `<li class="empty">No errands yet. Click a villager and ask if they need help.</li>`;
}

$("#chatclose").addEventListener("click", () => setChat(false));
document.addEventListener("keydown", (ev) => {
  if (ev.key !== "Escape") return;
  if (document.activeElement instanceof HTMLInputElement) (document.activeElement as HTMLInputElement).blur();
  else if (selected) deselect();
});

$("#errands").addEventListener("click", (ev) => {
  const li = (ev.target as HTMLElement).closest("li[data-to]") as HTMLElement | null;
  if (li) select(li.dataset.to!);
});

$("#card").addEventListener("click", (ev) => {
  const ui = (ev.target as HTMLElement).closest("button[data-ui]") as HTMLButtonElement | null;
  if (ui?.dataset.ui === "close") return deselect();
  if (ui?.dataset.ui === "chat") return setChat(true);
  const act = (ev.target as HTMLElement).closest("button[data-act]") as HTMLButtonElement | null;
  if (!act || !selected) return;
  act.disabled = true;
  send({ type: act.dataset.act, villagerId: selected });
});

let wasNear = false;
function renderChatAccess() {
  if (!world) return;
  const near = selected ? world.near(selected) : false;
  const input = $("#chatinput") as HTMLInputElement;
  $("#chat").hidden = !selected || !chatOpen;
  if (selected) $("#chattitle").textContent = `Chat with ${world.get(selected).name}`;
  input.disabled = !near;
  ($("#chatform button") as HTMLButtonElement).disabled = !near;
  input.placeholder = near ? `Say something to ${world.get(selected!).name}…` : "Walk closer to talk…";
  if (lastCard && near !== wasNear) renderCard(lastCard);   // show or hide the errand buttons right away
  wasNear = near;
}

function chat(html: string, cls = "", id?: string) {
  $("#chatlog").insertAdjacentHTML("beforeend", `<p class="${cls}"${id ? ` id="${id}"` : ""}>${html}</p>`);
  $("#chatlog").scrollTop = 1e9;
}

$("#chatform").addEventListener("submit", (ev) => {
  ev.preventDefault();
  const input = $("#chatinput") as HTMLInputElement;
  const message = input.value.trim();
  if (!message || !selected || !world) return;
  input.value = "";
  chat(`<span class="text">${esc(message)}</span>`, "mine");
  chat(`${avatar(selected, "sm")}<span class="text typing" aria-label="${esc(world.get(selected).name)} is typing"><span></span><span></span><span></span></span>`, "", "pending");
  send({ type: "talk", villagerId: selected, message });
});

connect();
