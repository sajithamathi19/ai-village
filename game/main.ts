import Phaser from "phaser";
import villagers from "../data/curated/villagers.json";
import { clock } from "../agents/memory";
import { Village } from "../agents/sim";
import type { VillagerPublic } from "../agents/types";
import { health, remoteBrain, talk } from "./brain";
import { TILE, VillageScene } from "./scene";
import { GRID } from "../agents/world";

// only the public fields reach the game; the persona text stays on the server (handlers.ts)
const roster: VillagerPublic[] = (villagers as any[]).map(({ id, name, role, workplace, home, work_hours }) =>
  ({ id, name, role, workplace, home, work_hours }));
const facts = Object.fromEntries((villagers as any[]).map((v) => [v.id, v.facts as string[]]));

const village = new Village(roster, remoteBrain);
const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
let msPerMinute = 750;   // 1x: one game hour every 45 s
let selected: string | null = null;
let lastLog = 0;

const badge = (source: string) => {
  const cls = source === "mock" ? "mock" : source === "scripted" || source === "schedule" ? "scripted" : "live";
  return `<span class="badge ${cls}">${source}</span>`;
};

const why = (d: { fallback: boolean; validFirstTry: boolean; attempts: number } & { budget?: string }) =>
  d.budget ? ` <small>(${d.budget.replace(/_/g, " ")})</small>`
  : d.fallback ? " <small>(model unavailable, followed schedule)</small>"
  : !d.validFirstTry && d.attempts > 1 ? " <small>(fixed after validator feedback)</small>" : "";

function renderCard() {
  if (!selected) return;
  const s = village.get(selected);
  const mem = s.memory.items.slice(-5).reverse();
  $("#card").className = "";
  $("#card").innerHTML = `
    <h3>${s.v.name}</h3><div class="role">the ${s.v.role} · works at the ${s.v.workplace} ${s.v.work_hours[0]}:00–${s.v.work_hours[1]}:00</div>
    <div class="doing">Now: <b>${s.doing}</b></div>
    <div>Last decision: ${s.last ? badge(s.last.source) + why(s.last) : "—"}</div>
    <div class="facts">${(facts[s.v.id] ?? []).join(" · ")}</div>
    <ul>${mem.map((m) => `<li>${clock(m.t).slice(6)} ${escapeHtml(m.text)}</li>`).join("") || "<li>no memories yet</li>"}</ul>`;
}

function renderChatAccess(scene: VillageScene) {
  const near = selected ? scene.near(selected) : false;
  $("#chat").hidden = !selected;
  ($("#chatinput") as HTMLInputElement).disabled = !near;
  ($("#chatform button") as HTMLButtonElement).disabled = !near;
  ($("#chatinput") as HTMLInputElement).placeholder = near ? `Say something to ${village.get(selected!).v.name}…` : "Walk closer to talk…";
}

function renderLog() {
  if (village.log.length === lastLog) return;
  lastLog = village.log.length;
  $("#log").innerHTML = village.log.slice(-14).reverse()
    .map((e) => `<li class="${e.kind}">${clock(e.t).slice(6)} ${escapeHtml(e.text)}</li>`).join("");
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

const scene = new VillageScene(village, {
  onSelect: (id) => { selected = id; $("#chatlog").innerHTML = ""; renderCard(); renderChatAccess(scene); },
  onTick: () => { $("#clock").textContent = clock(village.t); renderLog(); if (selected) renderCard(); renderChatAccess(scene); },
  speed: () => msPerMinute,
});

new Phaser.Game({
  type: Phaser.AUTO, parent: "game", width: GRID.w * TILE, height: GRID.h * TILE, backgroundColor: "#1d2126",
  scene, scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
});

document.querySelectorAll<HTMLButtonElement>(".speed button").forEach((b) => b.addEventListener("click", () => {
  document.querySelectorAll(".speed button").forEach((x) => x.classList.remove("on"));
  b.classList.add("on");
  const v = Number(b.dataset.speed);
  msPerMinute = v === 0 ? 0 : 750 / v;
}));

$("#chatform").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const input = $("#chatinput") as HTMLInputElement;
  const message = input.value.trim();
  if (!message || !selected) return;
  const s = village.get(selected);
  input.value = "";
  $("#chatlog").insertAdjacentHTML("beforeend", `<p class="you">You: ${escapeHtml(message)}</p>`);
  village.playerTells(selected, message);
  try {
    const memories = s.memory.retrieve(village.t, message);
    const r = await talk(selected, message, memories, village.perception(s));
    s.say = { text: r.reply, until: village.t + 20 };
    village.remember(selected, { text: `I told the visitor: ${r.reply.slice(0, 160)}`, importance: 3, about: ["player"] });
    $("#chatlog").insertAdjacentHTML("beforeend", `<p><b>${s.v.name}:</b> ${escapeHtml(r.reply)} ${badge(r.source)}</p>`);
  } catch {
    $("#chatlog").insertAdjacentHTML("beforeend", `<p><i>${s.v.name} didn't hear you (server unreachable).</i></p>`);
  }
  $("#chatlog").scrollTop = 1e9;
  renderCard();
});

health().then((h) => {
  const el = $("#mode");
  el.textContent = h.mode === "live" ? "live gemini" : h.mode;
  el.className = `badge ${h.mode === "live" ? "live" : "mock"}`;
});

// test hook for scripts/smoke.mjs; stripped from production builds
if (import.meta.env.DEV) (window as any).__aiv = { village, scene, select: (id: string) => scene["hooks"].onSelect(id) };
