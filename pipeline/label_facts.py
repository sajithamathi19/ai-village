"""Stage 2b: LLM-assisted cleaning of the everyday facts (the long tail the rules can't catch).

    .venv/bin/python pipeline/label_facts.py

Persona-Chat is lower-cased and set in the modern world, so "i shop at costco" or "my team is the
washington nationals" can't be caught by capital letters or a word list. After the rule filter, Gemini
Flash-Lite labels each remaining fact: does it fit a resident of a small pre-industrial village?

Labels are cached in data/clean/fact_labels.json with the model and prompt version, so the pipeline is
reproducible and never calls the API twice for the same fact. A human spot-check of a random sample is
recorded separately (data/clean/fact_label_audit.json) to measure the classifier's precision.
"""
import json
import sys
import time
from pathlib import Path

import pandas as pd
import requests

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from check_access import BASE, load_key, safe_error  # noqa: E402

from preprocess import usable_fact  # the same rule filter the villagers use  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data" / "clean" / "fact_labels.json"
MODEL = "gemini-flash-lite-latest"
PROMPT_VERSION = "v1"
BATCH = 100
PROMPT = """You are cleaning data for a cozy game set in a small pre-industrial village (bakery, forge, dock,
market, school, clinic). Each line below is a first-person fact about a person. Return the ids of facts that a
villager could plausibly say. REJECT a fact if it mentions any of: modern technology or media, brands, shops or
chains, sports teams or leagues, real countries/cities/places, celebrities or real people, TV shows, books or
films by title, holidays, family members or other people, a job or working, money, alcohol, or anything crude.
Also reject facts that don't make sense on their own. When unsure, reject.

Facts:
{facts}"""


def candidate_facts():
    facts = pd.read_parquet(ROOT / "data" / "clean" / "persona_facts.parquet").fact
    # any role's rule filter: the role-specific contradiction check runs later in preprocess
    return sorted(f for f in facts if any(usable_fact(f, r, use_llm_labels=False) for r in ("baker", "fisher", "teacher")))


def label_batch(key, batch):
    listing = "\n".join(f"{i}: {f}" for i, f in enumerate(batch))
    body = {"contents": [{"parts": [{"text": PROMPT.format(facts=listing)}]}],
            "generationConfig": {"temperature": 0, "responseMimeType": "application/json",
                                 "responseSchema": {"type": "object", "properties": {
                                     "keep": {"type": "array", "items": {"type": "integer"}}}, "required": ["keep"]}}}
    for attempt in range(8):
        r = requests.post(f"{BASE}/models/{MODEL}:generateContent", headers={"x-goog-api-key": key},
                          json=body, timeout=120)
        if r.status_code == 200:
            keep = set(json.loads(r.json()["candidates"][0]["content"]["parts"][0]["text"])["keep"])
            return {f: (i in keep) for i, f in enumerate(batch)}
        if r.status_code in (429, 500, 503):
            time.sleep(min(60, 5 * 2 ** attempt))
            continue
        raise SystemExit(f"labelling failed: {safe_error(r)}")
    raise SystemExit("labelling failed after retries")


def main():
    key = load_key()
    cache = json.loads(OUT.read_text()) if OUT.exists() else {"model": MODEL, "prompt_version": PROMPT_VERSION,
                                                               "labels": {}}
    if cache["model"] != MODEL or cache["prompt_version"] != PROMPT_VERSION:
        cache = {"model": MODEL, "prompt_version": PROMPT_VERSION, "labels": {}}   # prompt changed: relabel
    todo = [f for f in candidate_facts() if f not in cache["labels"]]
    print(f"{len(cache['labels'])} cached, {len(todo)} to label with {MODEL}")
    for i in range(0, len(todo), BATCH):
        cache["labels"].update(label_batch(key, todo[i:i + BATCH]))
        OUT.write_text(json.dumps(cache, indent=1))       # save after every batch: safe to interrupt
        print(f"  {min(i + BATCH, len(todo))}/{len(todo)}")
        time.sleep(4)                                     # stay under the free tier's per-minute limit
    kept = sum(cache["labels"].values())
    print(f"kept {kept} of {len(cache['labels'])} candidate facts")


if __name__ == "__main__":
    main()
