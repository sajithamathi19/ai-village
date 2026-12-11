"""M0 probe: which text model suits a villager's decision step? Prints no secrets.

    .venv/bin/python scripts/probe_models.py

Each candidate gets the same small task 3 times: a villager persona, the time, the open places, and two
tools (move_to, talk_to) with enum-typed arguments. We record whether a tool call came back, whether it was
valid against the world, and the latency. A tiny probe, not the eval: it only informs the model choice.
"""
import json
import statistics
import sys
import time
from pathlib import Path

import requests

sys.path.insert(0, str(Path(__file__).resolve().parent))
from check_access import BASE, load_key, safe_error  # noqa: E402

CANDIDATES = ["gemini-4-neon", "gemini-4-hydrogen", "gemini-4-argon", "gemini-4-carbon",
              "gemini-flash-latest", "gemini-flash-lite-latest"]
OPEN_PLACES = ["bakery", "dock", "park", "home"]          # the clinic and forge are closed at this hour
VILLAGERS = ["Rowan", "Ilse"]
TOOLS = [{"function_declarations": [
    {"name": "move_to", "description": "Walk to a place in the village.",
     "parameters": {"type": "object", "properties": {
         "place": {"type": "string", "enum": OPEN_PLACES + ["clinic", "forge"]},
         "reason": {"type": "string"}}, "required": ["place", "reason"]}},
    {"name": "talk_to", "description": "Start a short conversation with a villager who is nearby.",
     "parameters": {"type": "object", "properties": {
         "villager": {"type": "string", "enum": VILLAGERS}, "topic": {"type": "string"}},
         "required": ["villager", "topic"]}}]}]
PROMPT = """You are Mara, the village baker: warm, early riser, worries about her ageing father.
It is 6:00 in the morning. Open now: bakery, dock, park, home. Closed: clinic, forge.
Nearby: Rowan (fisher). Memory: yesterday Rowan said the storm damaged his boat.
Choose your next action by calling exactly one tool."""


def probe(key, model):
    t0 = time.time()
    r = requests.post(f"{BASE}/models/{model}:generateContent", headers={"x-goog-api-key": key}, timeout=120,
                      json={"contents": [{"role": "user", "parts": [{"text": PROMPT}]}], "tools": TOOLS,
                            "tool_config": {"function_calling_config": {"mode": "ANY"}},
                            "generationConfig": {"temperature": 0.7}})
    dt = time.time() - t0
    if r.status_code != 200:
        return {"ok": False, "error": safe_error(r), "s": dt}
    try:
        parts = r.json()["candidates"][0]["content"]["parts"]
        call = next(p["functionCall"] for p in parts if "functionCall" in p)
    except (KeyError, IndexError, StopIteration):
        return {"ok": False, "error": "no tool call", "s": dt}
    args = call.get("args", {})
    valid = (call["name"] == "move_to" and args.get("place") in OPEN_PLACES) or \
            (call["name"] == "talk_to" and args.get("villager") == "Rowan")
    usage = r.json().get("usageMetadata", {})
    return {"ok": True, "valid": valid, "s": dt, "call": f"{call['name']}({json.dumps(args)[:90]})",
            "tokens": usage.get("totalTokenCount")}


def main():
    key = load_key()
    results = {}
    for model in CANDIDATES:
        runs = []
        for _ in range(3):
            runs.append(probe(key, model))
            time.sleep(1)
        results[model] = runs
        ok = [r for r in runs if r["ok"]]
        print(f"\n{model}: {len(ok)}/3 answered, {sum(r['valid'] for r in ok)}/3 valid, "
              f"median {statistics.median(r['s'] for r in runs):.1f}s"
              + (f", ~{ok[0]['tokens']} tokens" if ok else ""))
        for r in runs:
            print("   ", r.get("call") or r.get("error"))
    out = Path(__file__).resolve().parents[1] / "docs" / "model_probe.json"
    out.write_text(json.dumps(results, indent=2))


if __name__ == "__main__":
    main()
