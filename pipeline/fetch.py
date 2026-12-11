"""Stage 1: download the raw datasets from the Hugging Face datasets-server API.

    .venv/bin/python pipeline/fetch.py

Writes untouched rows to data/raw/<name>.jsonl and a manifest (row counts, source, license, fetch time).
Nothing is cleaned here: the raw layer is kept exactly as the API returned it, so every later step can be
re-run and audited.
"""
import json
import time
from datetime import datetime, timezone
from pathlib import Path

import requests

API = "https://datasets-server.huggingface.co/rows"
PAGE = 100   # the API's maximum page size
RAW = Path(__file__).resolve().parents[1] / "data" / "raw"

SOURCES = {
    "npc_characters": {"dataset": "chimbiwide/NPC-Dialogue_v2", "config": "info", "split": "train",
                       "license": "apache-2.0"},
    "npc_dialogues": {"dataset": "chimbiwide/NPC-Dialogue_v2", "config": "dialogue", "split": "train",
                      "license": "apache-2.0"},
    "persona_chat": {"dataset": "google/Synthetic-Persona-Chat", "config": "default", "split": "train",
                     "license": "cc-by-4.0"},
}


def get_page(src, offset, retries=8):
    params = {"dataset": src["dataset"], "config": src["config"], "split": src["split"],
              "offset": offset, "length": PAGE}
    for attempt in range(retries):
        r = requests.get(API, params=params, timeout=60)
        if r.status_code == 200:
            return r.json()
        if r.status_code in (429, 500, 502, 503, 504):     # rate limited or busy: back off and retry
            wait = int(r.headers.get("Retry-After", 0)) or min(120, 5 * 2 ** attempt)
            print(f"  {r.status_code} at offset {offset}, waiting {wait}s")
            time.sleep(wait)
            continue
        r.raise_for_status()
    raise RuntimeError(f"{src['dataset']} offset {offset}: gave up after {retries} retries")


def fetch(name, src):
    out = RAW / f"{name}.jsonl"
    first = get_page(src, 0)
    total = first["num_rows_total"]
    if out.exists() and sum(1 for _ in out.open()) == total:   # already complete: resume, don't re-download
        print(f"{name:16s} {total:6d} rows already downloaded")
        return {"rows": total, "expected": total, **src}
    rows = [r["row"] for r in first["rows"]]
    for offset in range(PAGE, total, PAGE):
        rows += [r["row"] for r in get_page(src, offset)["rows"]]
        time.sleep(0.5)                                   # be polite to a free API
    with out.open("w") as f:
        for row in rows:
            f.write(json.dumps(row, ensure_ascii=False) + "\n")
    print(f"{name:16s} {len(rows):6d} / {total} rows -> {out.relative_to(RAW.parents[1])}")
    return {"rows": len(rows), "expected": total, **src}


def main():
    RAW.mkdir(parents=True, exist_ok=True)
    manifest = {"fetched_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                "sources": {name: fetch(name, src) for name, src in SOURCES.items()}}
    (RAW / "manifest.json").write_text(json.dumps(manifest, indent=2))
    incomplete = [n for n, s in manifest["sources"].items() if s["rows"] != s["expected"]]
    if incomplete:
        raise SystemExit(f"incomplete download: {incomplete}")


if __name__ == "__main__":
    main()
