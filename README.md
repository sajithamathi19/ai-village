# AI Village

**Live: [ai-village.ai-village.workers.dev](https://ai-village.ai-village.workers.dev)** (open it in two windows to meet yourself)

**One shared, persistent village** in the browser whose residents are **AI agents**. Everyone online
walks around the same village in real time. Each villager's personality is built from real datasets that
were fetched, cleaned and preprocessed. A Gemini model makes the villager's choices through typed tools
that the world validates. Villagers remember what players tell them, gossip about it to each other, and
talk with you in character, so what one player says can reach the next player who visits.

## Why this project exists

In most games, the people you meet are empty. An NPC (non-player character) is usually a name, a
sprite and a few fixed lines:

- **They say the same thing every time.** Talk to the shopkeeper ten times, get the same line ten times.
- **They don't remember you.** Help someone today and tomorrow they greet you like a stranger.
- **They don't know each other.** Tell one villager big news and nobody else in town ever hears it.
- **They have no life of their own.** They stand on one spot, or walk the same loop, waiting for you.
- **You can't really talk to them.** You pick from a menu of lines someone wrote in advance.

AI Village asks a simple question: **what if the villagers had something inside?** Each one has a
personality built from real character data, a job and a daily routine, a memory of what happened and
who told them what, and opinions of you that change as you help them. They make their own choices
(where to go, who to talk to), they talk with you in your own words, and they pass news on to each
other, so a story you tell one villager can reach a stranger who visits later.

Making that work for real is also the engineering challenge this project is about:

- **Keep AI villagers believable but safe.** The model only acts through typed tools; the world checks
  every action and rejects the impossible ones; prompt injection from players is defended against.
- **Keep it cheap enough to run for free.** A router asks the model only when there's a real choice, and
  everything keeps working on labelled fallbacks when the free quota runs out.
- **Make it shared and persistent.** One village for everyone online, saved between visits, with the
  server in charge so nobody can cheat.
- **Measure it instead of claiming it.** An eval measures whether villagers remember, stay in
  character and pick valid actions, with held-out questions and honest baselines.

**The game:** villagers ask you for small errands that fit their jobs ("could you ask Bikram the trader for
a sack of flour? I need it before 10:10"). Walk over and deliver the message before the deadline to earn
friendship hearts with both villagers. The village remembers you across visits (a private token in your
browser): your name, hearts and open errands are saved, and villagers you have helped treat you as a friend.
Errands are rules, not model output, so the game works the same with or without Gemini.

![AI Village](docs/screenshot.png)

*An errand just delivered: Luna the baker asked for flour, Bikram the trader got the message, and both
hearts went up. Mock mode shown (badge top right): the game runs with no API key, and every reply is labelled
with where it came from: `errand`, `schedule`, `mock`, `scripted` fallback, or the Gemini model that answered.*

## How to play

1. Walk with **WASD** / arrow keys, or tap the ground (phones work too).
2. Click a villager to open their card: what they're doing, your hearts with them, and what they remember.
3. Walk next to them and press **📜 Need any help?** They give you an errand that fits their job.
4. A 📩 appears over the villager the message is for. Click the errand in the **Errands** panel to find
   them, walk over and press **Deliver** before the deadline. You earn a heart with both villagers.
5. Chat with anyone in your own words. The chat box can be hidden (×) and opened again (**💬 Chat**);
   **Esc** closes the card.

Every villager gives one errand a day, you can hold three at once, and hearts go up to five. The more
hearts you have, the more the villagers treat you like a friend.

## Results (free Gemini key, measured by `eval/run_eval.ts`; full tables in [eval/REPORT.md](eval/REPORT.md))

| What | Result |
|---|---|
| Villager tool calls valid on the first try / after one retry | **95%** / **100%** (40 recorded situations, `gemini-flash-lite-latest`) |
| Decision latency p50 / p95 | 1.4 s / 3.3 s |
| Memory retrieval vs recency-only baseline: the fact is among the 6 memories given to the villager a game day later | **8/8** vs **5/8** (100% vs 62.5%) |
| "Who said it?" on held-out questions (chance 13%) | see the honest reading below |
| Decisions that need the model at all (router) | 46%: about 10.5 calls per villager per game day |
| Cost | **$0** (free key, no billing) |

Gemini 4 Hydrogen returned 429 (free-tier quota) on all 12 comparison calls, so it isn't compared on quality.

**How to read these, honestly**

- **Small samples, so preliminary evidence, not established reliability.** The report gives a 95% interval
  for every rate. For example, 8/8 has an interval of 68–100%.
- **Memory: the comparison that matters is retrieval vs a recency-only baseline**, 8/8 vs 5/8. That is
  what shows the scoring (recency + importance + relevance) beats just using the latest memories. The live
  check that a villager given no memories recalls 0/8 is only a sanity check: of course it can't recall
  what it was never told. The 8 cases were written during development, and a bigger set of about 50
  reworded cases is next.
- **Persona: the full dataset persona does not beat a role-only prompt when the judge can see the job.**
  With jobs on the judge's cards: full persona 29/30 (97%), role only 12/12 (the role-only run is
  incomplete; the free quota ran out after 12 of 30 questions). Job words alone are enough to identify a
  villager there.
- **The more interesting finding: personality may help when the job isn't visible.** With the jobs taken
  off the judge's cards: full persona 26/30 (87%) vs role only 8/13 (62%). This suggests the dataset
  personality carries identity beyond the job title, but the role-only baseline is partial (13 of 30), so
  it isn't a confident claim until the full 30-question rerun is done.
- **The judge is the same model family as the villagers**, so it may favour its own phrasing. A second
  judge from a different family (Llama on Cloudflare Workers AI) is planned.


## Architecture

```
 browsers (Phaser + TypeScript)              Cloudflare (free tier)
 ──────────────────────────────              ─────────────────────────────────────────────────────────────
 render snapshots, move locally  ──WS──►  Worker ──► VillageDO: one Durable Object = the one shared village
 escape all server text                     │          • server-authoritative simulation, 1 game min / s,
 auto-reconnect with backoff                │            runs only while someone is online
                                            │          • validates every player move and chat (range, rate)
                                            │          • calls Gemini; the key never leaves the server
                                            │          • SQLite: village state, memories, chat history,
                                            │            returning players (name, hearts, errands)
                                            └─ static game files (Workers static assets)
```

- **Server-authoritative** (`server/village-server.ts`): the browser only renders and sends intents
  (`move`, `talk`, `inspect`, `errand`, `deliver`). The server rejects teleports, walls, floods and out-of-range chat, and
  clients snap back. The logic is platform-free, so the whole server is unit-tested with fake sockets.
- **Persistent**: the village is saved to the Durable Object's SQLite every game hour and when the last
  player leaves, then restored on start. Verified across a real process restart (same game time and
  memories after the restart).
- **Slow model calls never block the game** (load test, `scripts/load_test.ts`): 40 bot players walking
  and chatting for 2 minutes while every model call took 3.3 s (the measured Gemini p95). Every player
  still got a tick every **1,003 ms (p50) / 1,009 ms (p99)**, 0 of 31,599 moves were wrongly rejected, and
  chat replies took 3.3 s, which is just the model's time. Result: `eval/results/2026-12-11-load-40-players.json`.
- **Cheap by design**: the village pauses when nobody is online, one global budget covers every player, and
  each player gets 3 messages a minute on top of a global chat limit.

## How a villager thinks

```
 every game minute                                     same process (key never leaves the server)
 ─────────────────                                     ───────────────────────────
 Village.tick() (in the Durable Object)                handleDecide
   │  idle villager                                      │ rate limit + daily budget
   ▼                                                     ▼
 router ── no real choice ──► schedule (no call)       Gemini, function calling, mode ANY
   │  (sleep, commute, work alone)                       │ tools: move_to | talk_to | do_activity | rest
   │                                                     ▼
   └─ free time / someone nearby ───────────────────►  world validator  ── invalid ──► 1 retry with the error
                                                         │ valid                            │ still invalid / no model
                                                         ▼                                  ▼
                                                       action                        scripted fallback (labelled)
```

- **Router** (`agents/router.ts`): the model is only asked when there's a real choice. Obligations follow
  the schedule. This halves the calls (see results) and keeps the village inside a free-tier budget.
- **Tools, not text** (`agents/tools.ts`): Gemini function calling with enums for places and names. The
  model can't invent an action.
- **The world has the final say** (`agents/validator.ts`): unknown or closed places, talking to someone
  asleep, far away or yourself are all rejected. The model gets one retry with the validator's error, then
  the villager falls back to its schedule. Every fallback is labelled.
- **Memory** (`agents/memory.ts`): a stream of `{time, text, importance, about}`. Retrieval scores recency
  (0.995 per game minute), importance and keyword relevance. Important things heard about a third person
  become **gossip** that spreads to other villagers.
- **Prompt-injection defence** (`agents/prompt.ts`): everything from the browser or the dataset goes inside
  one `<data>` block with delimiters stripped. The instructions say it's data, and the only way to act is
  the closed tool list. Tested.
- **Models by role, never by name** (`config/models.json`, `server/gemini.ts`): each role has a chain of
  models with per-model cooldowns and timeouts. A 503, 429, timeout or retired model moves to the next one.
  The chains come from a measured access check (`scripts/check_access.py`, `docs/MODELS.md`).

## Data pipeline

`pipeline/` fetches from the Hugging Face datasets API (paged, backoff, resumable), cleans, preprocesses,
and writes a data-quality report: **[data/REPORT.md](data/REPORT.md)**.

| Step | What happens |
|---|---|
| Fetch | 3 sources, 12,350 rows: NPC characters + dialogue (Apache-2.0), Synthetic-Persona-Chat (CC-BY-4.0) |
| Clean | 1,723 rows turn out to be 101 characters; 258 emotion labels → 9 classes; 3,105 lost contractions restored; 80,247 persona facts → 4,713 unique |
| IP filter | 52 franchise characters + 4 uncertain removed: a dataset license can't grant rights to characters owned by others |
| Facts | rules cut 4,713 facts to 928 candidates; an LLM label keeps 444; audited precision 84% → **97%** after extra rules |
| Villagers | 8 villagers matched to village jobs by keyword fit, each with facts, voice lines and prompt examples |
| Held out | **55 Q&A pairs** never shown to the agents, used only by the eval |

## Run it

```bash
npm install
npm run dev                       # http://localhost:5173: the Worker + Durable Object run locally
                                  # (wrangler dev, no Cloudflare account needed), mock villagers
# real Gemini: put GEMINI_API_KEY in .env (see .env.example), then
npm run dev -- --var MOCK_AI:0    # open two browser windows to see the shared village

npm test                          # 65 unit tests: agents, errands, server (fake fetch), shared village (fake sockets)
.venv/bin/python -m pytest tests  # 19 Python tests: pipeline, art
npm run test:e2e                  # 10 end-to-end tests in real Chrome against the real Worker + SQLite
npm run eval:offline              # router / memory / gossip metrics, no API calls
npm run eval && npm run report    # full eval on the key (~300 throttled calls), writes eval/REPORT.md
```

CI (`.github/workflows/ci.yml`, free on public repos) runs the secret scan, both type checks, all unit
tests, the offline eval, the build and the end-to-end suite on every push.

Deploy (free Workers plan): `npx wrangler login`, `npx wrangler secret put GEMINI_API_KEY`, `npm run deploy`.

Data pipeline (Python 3.14):

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
for step in fetch clean label_facts preprocess report; do .venv/bin/python pipeline/$step.py; done
```

## Design decisions: why this, and not that

Every choice below was made for a reason, and most of them gave something up. This is the honest list.

### The product

| Decision | Why | What it costs |
|---|---|---|
| **One shared village for everyone** instead of a private copy per tab | It turns a demo into a real-time system: concurrency, authority, persistence and rate limits all become real problems. And it makes the AI part matter, because what one player tells a villager can reach a stranger as gossip | Needs a real backend, and everyone shares one daily model budget |
| **Errands + friendship as the game loop** | Without a goal it was "watch dots walk around". Errands give a reason to walk, talk and come back, and they use what is special here: villagers with jobs, memories and opinions of you | It's a small game. The depth comes from the villagers, not the mechanics |
| **Errands are rules, not model output** (`agents/errands.ts`) | Game rules have to be fair, testable and always working. A model can phrase things and play a character; it shouldn't decide whether you earned a heart. So the game works the same when the free quota is gone | Errand texts are templates, so they repeat over time |
| **Friendship goes into the conversation prompt** | Delivering errands should change how villagers talk to you, so the model is told "you have met X once or twice" or "X is a close friend" | Offline replies can't use it, so they only add a greeting by name |
| **A private browser token** instead of accounts | Zero friction: no sign-up, no email, no personal data stored. You still keep your name, hearts and errands | Clearing the browser storage starts you over |
| **Labels on every reply** (`errand`, `schedule`, `mock`, `scripted`, model name) | You can always see what came from the model and what didn't. Nothing pretends to be AI when it isn't | The UI shows a little more detail than a pure game would |

### The backend

| Decision | Why | What it costs |
|---|---|---|
| **Cloudflare Durable Object** instead of a Node server + Redis/Postgres | A Durable Object is one single stateful instance with its own SQLite, which is exactly "one shared village". No server, database or queue to run, and it's free | One object = one region and a 40-player cap. More players would need several villages (one object each) |
| **Server-authoritative** instead of trusting the browser | The browser could teleport, spam or read the API key. The server checks every step and every message; the browser moves your star at once and snaps back if a move is rejected | The rules run on both sides, so they live in shared code (`agents/world.ts`) |
| **WebSockets** instead of polling | One tick a second goes to every player; polling would cost a request per player per second | Reconnects need handling (exponential backoff, resync) |
| **The village only runs while someone is online** | Keeps it far inside the free tier, and nobody misses anything they could have seen | Time stops when the village is empty |
| **A build stamp on every deploy** | After a deploy, an old Durable Object kept running old code while a tab was open. Now an outdated object saves, closes its sockets and restarts on the new code, and old tabs reload | A one-second blip for anyone online during a deploy |
| **Platform-free server logic** | `VillageServer` only needs a socket and a store, so the whole server is unit-tested with fake sockets, and the same code runs in production | A thin adapter layer (`worker/index.ts`) |

### The agents

| Decision | Why | What it costs |
|---|---|---|
| **A router before the model** | Most moments have no real choice (sleep, go to work). Asking the model only for real choices cuts calls to 46%, which is what makes a free key last a day | Routine moments are scripted, not "thought about" |
| **Function calling with enums** instead of parsing free text | The model can only pick a real place or a real person, so it can't invent an action | Less expressive than free text |
| **A validator, one retry, then the schedule** | Models still make mistakes (talking to someone asleep, going to a closed shop). The world rejects it, the model gets one try with the error, and the game never stalls | A failed retry falls back to something plain |
| **Model chains by role** instead of one hard-coded model | Free-tier models return 503 and 429 often, and models get retired. Each role has a measured chain with cooldowns and timeouts | More config to keep up to date (`config/models.json`) |
| **Keyword + recency + importance memory** instead of embeddings and a vector database | Eight villagers with small memories don't need a vector database, and the simple version scored 8/8 on the recall test | Paraphrases can be missed. An embeddings A/B test is planned, and it gets adopted only if it wins |
| **No agent framework** (LangChain and similar) | The whole loop (route, tools, validate, retry, fallback) is under 200 lines, fully tested, and runs unchanged in a Worker, in tests and in the eval | Features a framework has (tracing UI, integrations) had to be built or skipped |
| **Gossip passes on one structured piece of news** | The first version quoted quotes ("Marcella told Luna: Thalassa told me: Arin told me: …"). Now news carries its text and origin, and is passed on as "(from Arin)" | Detail is lost the further it travels, a bit like real gossip |
| **Prompt-injection defence** | Players type whatever they like. Their text goes inside a `<data>` block that the prompt says is data only, and the only way to act is the closed tool list | Some creative "instructions" from players are just ignored |

### Data, evaluation and tooling

| Decision | Why | What it costs |
|---|---|---|
| **Personalities from real datasets** instead of hand-written ones | Grounded and measurable: the "who said it?" test checks that villagers really sound like their data | Needed a cleaning pipeline, licence checks and an IP filter (franchise characters removed) |
| **Held-out questions, 95% intervals, honest baselines** | Small samples can look better than they are. The eval never trains on its test questions and reports intervals | Results read less flashy ("8/8 vs 5/8" instead of "100%") |
| **No ML model like XGBoost** | There's no prediction problem in this game that a model would solve better than a rule; adding one would be decoration | — |
| **All art drawn in code** instead of an image model or sprite packs | Free, no licensing questions, and one consistent palette | Simpler-looking than hand-drawn pixel art |
| **Phaser** instead of a game engine like Unity, or a raw canvas | Runs in any browser, phones included, and handles input, cameras and drawing, so the work goes into the agents | Not a full engine, and that's fine for a 2D village |
| **End-to-end tests against the real Worker runtime** | Unit tests can't catch a socket that never reconnects or a layout broken on a phone. Playwright drives real Chrome (desktop + Pixel 7) against `wrangler dev` with SQLite | Slower than unit tests, so they run once per push in CI |
| **Everything free** | A portfolio project shouldn't be able to create a bill. Free Gemini key with no billing, Workers free plan, GitHub Actions on a public repo | Quota runs out; when it does, the game keeps working on labelled fallbacks |

## Bugs found along the way (and what fixed them)

| Bug | Cause | Fix |
|---|---|---|
| Live replies cut off mid-sentence | The model's hidden "thinking" tokens counted against the reply limit | Lower thinking level, a bigger output limit, and only the final text is read |
| After a deploy, the site kept old behaviour | A Durable Object kept running old code while a tab stayed connected | Build stamp: outdated objects save and restart, old tabs reload |
| A villager sometimes jumped two tiles | Pathfinding wrapped around the map edge (about 2.5% of paths) | Bounds check, plus a regression test over many random paths |
| Villagers all stood in one clump | Everyone walked to the same door tile | Free spots around each place, walkable park and garden, pottering about |
| Unreadable nested gossip | Gossip quoted the whole chain of quotes | Structured news with one origin |
| Every live call fell back to scripted | Google returned 503 (overloaded) and the cooldowns were too long | Shorter 503 cooldown, a more reliable model first, timeouts per role |
| The load test froze | Wrangler restarted the Worker whenever its state files changed inside the project | State kept outside the project folder |
| Two players' names overlapped | Everyone joined on the same tile | New players get the nearest free tile |

## Project map

```
agents/      the villagers: simulation, schedule, router, tools, validator, memory, errands, pathfinding
server/      the shared village server, model calls, budgets (platform-free, unit-tested)
worker/      the Cloudflare Worker + Durable Object adapter (sockets, SQLite)
game/        the browser: Phaser scene, side panel, client state
pipeline/    Python: fetch, clean, label and curate the datasets
data/        cleaned datasets, the 8 villagers, the data-quality report
eval/        the evaluation runner, its cases, results and the generated report
tests/       Vitest unit tests, pytest tests, Playwright end-to-end tests
scripts/     dev, deploy, load test, model access check, secret scan
docs/        design notes, model notes, screenshot
```

## Tech stack, and why

| Layer | Choice | Why |
|---|---|---|
| Game | **Phaser 3** + TypeScript | Mature 2D engine, so the work goes into the agents, not a renderer |
| Real-time backend | **Cloudflare Workers + Durable Objects** (WebSockets, SQLite) | A Durable Object is a single stateful instance, which is exactly "one shared village": no separate game server, database or queue to run, and it's free |
| Build / dev | **Vite**, Wrangler | Hot reload for the game; Wrangler runs the real Worker runtime locally, so dev and e2e match production |
| Agents | Plain TypeScript in `agents/` | No framework: the loop (route → tools → validate → retry → fallback) is under 200 lines, fully tested, and runs the same in the browser, the server and the eval |
| Models | **Gemini** via REST: Flash-Lite for routine choices, Gemini 4 Hydrogen → Flash → Flash-Lite for conversation | Picked from a measured access check, not a guess; role chains survive quota and overload errors |
| Server logic | Framework-free TypeScript | The same handlers run in the Durable Object, in unit tests (fake fetch, fake sockets) and in the eval |
| Data | **Python**, pandas, Parquet | The standard tools for fetch / clean / audit; Parquet keeps types between steps |
| Art | Shapes drawn in code; optional Nano Banana script | Free. `scripts/make_art.py` can make sprites with Nano Banana, but image models need billing (429 on the free tier), so it isn't used |
| Tests + CI | Vitest, pytest, Playwright, GitHub Actions | Unit tests for logic; end-to-end tests drive real browsers (desktop + phone) against the real Worker; CI runs everything on every push |
| Safety | Pre-commit secret scan, `.env` only, key only in a server-side header | The key never reaches the browser, a URL or a log |
| Cost | **$0**: free Gemini key (no billing), Workers free plan | Nothing in the project can create a bill |

## Status

| Milestone | State |
|---|---|
| M0 model access check | done: `docs/MODELS.md` |
| M1 data pipeline | done: `data/REPORT.md` |
| M2 village + scripted villagers | done |
| M3 Gemini agents (tools, validator, memory, router, mock mode) | done |
| M4 player chat + gossip | done |
| Shared world (multiplayer, server-authoritative, persistent, CI) | done |
| Game loop: errands, friendship hearts, returning players | done |
| Visual redesign (map, panel, chat) | done |
| M5 Nano Banana sprites | skipped: needs billing; the game stays 100% free |
| M6 eval + model comparison | done: `eval/REPORT.md` |
| M7 deploy | live on the Cloudflare Workers free plan |
| Bigger memory eval, cross-family judge, embeddings A/B, persona rerun | next, when the free Gemini quota resets |

## Limits, honestly

- On a free key the Gemini 4 models mostly return 429 (quota) or 503 (overloaded), so the game runs mainly
  on Flash-Lite and the model comparison has few Gemini 4 samples.
- The fact audit was done by the AI assistant during development; review by the project owner is still pending.
- Villager backgrounds come from a fantasy NPC dataset, so a villager may mention a past life (magic, a far
  city). The prompt treats it as "before settling in this village".
- The key is free-tier with no billing, so it can't be charged; when its daily quota runs out, villagers
  follow their schedules and chat falls back to labelled offline replies.
- The village runs in one Durable Object, so it's capped at 40 players at a time.

## Credits

- [chimbiwide/NPC-Dialogue_v2](https://huggingface.co/datasets/chimbiwide/NPC-Dialogue_v2), Apache-2.0.
- [google/Synthetic-Persona-Chat](https://huggingface.co/datasets/google/Synthetic-Persona-Chat), CC-BY-4.0.
- [Phaser](https://phaser.io), MIT.
