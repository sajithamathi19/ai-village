# AI Village

A browser game set in a small, original village whose background characters are **AI agents**. Each
villager's personality is built from real datasets that were fetched, cleaned and preprocessed. A Gemini
model makes the villager's choices through typed tools that the world validates. Villagers remember what
happened, gossip about it, and talk with you in character.

![AI Village](docs/screenshot.png)

*Mock mode shown (badge top right): the same game runs with no API key, and every decision is labelled with
where it came from: `schedule`, `mock`, `scripted` fallback, or the Gemini model that answered.*

## Results (free Gemini key, measured by `eval/run_eval.ts`; full tables in [eval/REPORT.md](eval/REPORT.md))

| What | Result |
|---|---|
| Villager tool calls valid on the first try / after one retry | **95%** / **100%** (40 recorded situations, `gemini-flash-lite-latest`) |
| Decision latency p50 / p95 | 1.4 s / 3.3 s |
| Remembers what you told them a game day later | **8/8** with memory retrieval vs **0/8** without |
| Retrieval finds the fact (top 6) vs recency-only baseline | **8/8** vs 5/8 |
| "Who said it?" on held-out questions, judge sees traits/facts but **not the job** | **87%** (26/30, chance 13%) |
| Decisions that need the model at all (router) | 46%: about 10.5 calls per villager per game day |
| Cost | **$0** (free key, no billing) |

Gemini 4 Hydrogen returned 429 (free-tier quota) on all 12 comparison calls, so it isn't compared on quality.
Small samples: the report gives 95% intervals for every rate.


## How a villager thinks

```
 every game minute                                     server (key never leaves it)
 ─────────────────                                     ───────────────────────────
 Village.tick()                                        /api/decide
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
npm run dev                       # http://localhost:5173, mock villagers, no key needed

# real Gemini: put GEMINI_API_KEY in .env (see .env.example), then
MOCK_AI=0 npm run dev

npm test                          # 41 TypeScript tests (agents, server with a fake fetch)
.venv/bin/python -m pytest tests  # 19 Python tests (pipeline, art)
npm run smoke                     # drives real Chrome: loads, runs, clicks a villager, chats
npm run eval:offline              # router / memory / gossip metrics, no API calls
npm run eval && npm run report    # full eval on the key (~300 throttled calls), writes eval/REPORT.md
```

Data pipeline (Python 3.14):

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
for step in fetch clean label_facts preprocess report; do .venv/bin/python pipeline/$step.py; done
```

## Tech stack, and why

| Layer | Choice | Why |
|---|---|---|
| Game | **Phaser 3** + TypeScript | Mature 2D engine, so the work goes into the agents, not a renderer |
| Build / dev | **Vite** | Instant reload; one dev server for the game and the API (`server/dev.ts`) |
| Agents | Plain TypeScript in `agents/` | No framework: the loop (route → tools → validate → retry → fallback) is under 200 lines, fully tested, and runs the same in the browser, the server and the eval |
| Models | **Gemini** via REST: Flash-Lite for routine choices, Gemini 4 Hydrogen → Flash → Flash-Lite for conversation | Picked from a measured access check, not a guess; role chains survive quota and overload errors |
| Server | Framework-free handlers | The same handlers run in the dev server, in tests (fake fetch) and in serverless functions |
| Data | **Python**, pandas, Parquet | The standard tools for fetch / clean / audit; Parquet keeps types between steps |
| Art | Shapes drawn in code; optional Nano Banana script | Free. `scripts/make_art.py` can make sprites with Nano Banana, but image models need billing (429 on the free tier), so it isn't used |
| Tests | Vitest, pytest, Playwright-core | Unit tests for logic; a real-browser smoke test for the game |
| Safety | Pre-commit secret scan, `.env` only, key only in a server-side header | The key never reaches the browser, a URL or a log |
| Cost | **$0**: free Gemini key (no billing), free hosting tier | Nothing in the project can create a bill |

## Status

| Milestone | State |
|---|---|
| M0 model access check | done: `docs/MODELS.md` |
| M1 data pipeline | done: `data/REPORT.md` |
| M2 village + scripted villagers | done |
| M3 Gemini agents (tools, validator, memory, router, mock mode) | done |
| M4 player chat + gossip | done |
| M5 Nano Banana sprites | skipped: needs billing; the game stays 100% free |
| M6 eval + model comparison | done: `eval/REPORT.md` |
| M7 deploy | not yet |

## Limits, honestly

- On a free key the Gemini 4 models mostly return 429 (quota) or 503 (overloaded), so the game runs mainly
  on Flash-Lite and the model comparison has few Gemini 4 samples.
- The fact audit was done by the AI assistant during development; review by the project owner is still pending.
- Villager backgrounds come from a fantasy NPC dataset, so a villager may mention a past life (magic, a far
  city). The prompt treats it as "before settling in this village".
- Rate limits are in memory, per server instance. That's enough because the key is free-tier with no
  billing: it can't be charged, and when its daily quota runs out villagers simply follow their schedules.

## Credits

- [chimbiwide/NPC-Dialogue_v2](https://huggingface.co/datasets/chimbiwide/NPC-Dialogue_v2), Apache-2.0.
- [google/Synthetic-Persona-Chat](https://huggingface.co/datasets/google/Synthetic-Persona-Chat), CC-BY-4.0.
- [Phaser](https://phaser.io), MIT.
