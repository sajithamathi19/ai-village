"""Stage 3: turn the cleaned data into the village's residents.

    .venv/bin/python pipeline/preprocess.py

data/clean/*.parquet -> data/curated/villagers.json   the 8 residents the game loads
                     -> data/curated/eval_qa.json     held-out Q&A for the "stays in character" eval
                     -> data/curated/stats.json       counts and decisions for the report

Steps
1. IP filter      drop franchise / uncertain characters (mappings.FRANCHISE, UNCERTAIN)
2. Eligibility    an original character needs >= 12 Q&A pairs and >= 40 dialogue lines
3. Role fit       score every eligible character against each village role (keyword hits in its bios);
                  assign roles greedily by best score, one character per role
4. Profile        name, background, emotion profile, traits, speaking-style lines, everyday facts
5. Split          per villager, Q&A is split into prompt examples (60%) and held-out eval pairs (40%),
                  with a fixed seed; the two sets never overlap
"""
import json
import random
import re
from pathlib import Path

import pandas as pd

from mappings import FACT_ALLOW, FACT_CONFLICTS, FACT_EXTRA_BLOCK, FACT_MODERN, FRANCHISE, ROLES, UNCERTAIN

ROOT = Path(__file__).resolve().parents[1]
CLEAN, CURATED = ROOT / "data" / "clean", ROOT / "data" / "curated"
SEED = 7
MIN_QA, MIN_LINES = 12, 40
EVAL_FRACTION = 0.4
N_STYLE_LINES, N_FACTS = 6, 4
ROLE_HOBBY_WORDS = {
    "blacksmith": r"build|fix|metal|strong|camp", "healer": r"help|volunteer|care|garden|tea",
    "herbalist": r"garden|flower|plant|hike|nature", "teacher": r"read|book|write|learn|history",
    "guard": r"run|exercise|walk|dog|hike", "fisher": r"fish|lake|beach|swim|boat",
    "trader": r"travel|collect|cook|market|sell", "baker": r"bake|cook|cake|coffee|sweet|bread",
}


def emotion_shares(emotions):
    """Parquet stores the per-character dicts as one struct with every key, so absent emotions come back as
    None. Keep the real counts and turn them into shares that sum to 1."""
    counts = {k: int(v) for k, v in emotions.items() if v}
    total = sum(counts.values())
    return {k: round(v / total, 2) for k, v in sorted(counts.items(), key=lambda kv: -kv[1])}


def display_name(full):
    """'Fjorn Frostbeard' -> 'Fjorn'; 'Arin the Cleric' -> 'Arin'."""
    return re.split(r"\s+(?:the\s|,)", full)[0].split()[0]


def ip_filter(chars):
    names = set(chars.name)
    unknown = sorted((FRANCHISE | UNCERTAIN) - names)
    if unknown:   # a typo in the list would silently let a character through
        raise SystemExit(f"IP filter names not found in the data: {unknown}")
    keep = chars[~chars.name.isin(FRANCHISE | UNCERTAIN)]
    return keep, {"franchise_removed": len(FRANCHISE), "uncertain_removed": len(UNCERTAIN),
                  "original_characters": len(keep)}


def role_scores(chars):
    rows = []
    for c in chars.itertuples():
        text = " ".join(c.bios).lower()
        for role, spec in ROLES.items():
            rows.append({"name": c.name, "role": role, "score": len(re.findall(spec["words"], text)) / len(c.bios)})
    return pd.DataFrame(rows)


def assign_roles(scores, chars):
    """Greedy: repeatedly take the highest (character, role) score whose character and role are both free.
    Ties are broken by how much data the character has (Q&A pairs, then dialogue lines)."""
    data = chars.set_index("name")[["n_qa", "lines"]]
    s = scores.join(data, on="name").sort_values(["score", "n_qa", "lines"], ascending=False)
    taken_roles, taken_names, prefixes, out = set(), set(), set(), {}
    for r in s.itertuples():
        prefix = display_name(r.name)[:3].lower()      # "Arin" and "Arinon" would confuse players and the eval
        if r.role not in taken_roles and r.name not in taken_names and prefix not in prefixes and r.score > 0:
            prefixes.add(prefix)
            out[r.role] = {"name": r.name, "score": round(r.score, 2)}
            taken_roles.add(r.role)
            taken_names.add(r.name)
    missing = set(ROLES) - taken_roles
    if missing:
        raise SystemExit(f"no character fits roles: {missing}")
    return out


def has_place_names(text, own_name):
    """A capitalised word that doesn't start a sentence and isn't 'I' or the speaker's name."""
    own = set(own_name.split())
    for m in re.finditer(r"(?<![.!?]\s)(?<!^)\b([A-Z][a-z]+)", text):
        if m.group(1) not in own | {"I"} and text[max(0, m.start() - 2):m.start()].strip() not in {".", "!", "?", '"'}:
            return True
    return False


def pick_style_lines(lines, rng, own_name):
    """Short, complete lines show the voice best: 8-40 words, without the original setting's place names
    (we want the voice, not Calcutta or a temple). Falls back to any short line if too few are left."""
    short = [t for t in lines if 8 <= len(t.split()) <= 40 and t[-1] in ".!?\"'"]
    good = [t for t in short if not has_place_names(t, own_name)]
    if len(good) < 3:
        good = short
    rng.shuffle(good)
    return sorted(good[:N_STYLE_LINES], key=len)


FACT_LABELS = CLEAN / "fact_labels.json"
LLM_KEEP = (json.loads(FACT_LABELS.read_text())["labels"] if FACT_LABELS.exists() else None)


def usable_fact(fact, role, use_llm_labels=True):
    """Rules first; then, when label_facts.py has run, the cached LLM label must also say keep."""
    if use_llm_labels and LLM_KEEP is not None and not LLM_KEEP.get(fact, False):
        return False
    if len(fact.split()) < 4:                           # "I love her though." has no usable content
        return False
    if not re.match(FACT_ALLOW, fact) or any(re.search(p, fact, re.I) for p in (FACT_CONFLICTS, FACT_MODERN, FACT_EXTRA_BLOCK)):
        return False
    if re.search(r"\d", fact) or re.search(r"(?<!^)(?<!\. )\b[A-Z][a-z]+", fact[1:].replace(" I ", " i ")):
        return False                                    # numbers or proper nouns (places, brands, people)
    role_word = {"baker": "bak", "fisher": "fish", "blacksmith": "metal", "healer": "heal", "herbalist": "plant",
                 "teacher": "teach", "guard": "guard", "trader": "sell"}[role]
    return not re.search(rf"(?:not|n't|hate|dislike)\b[^.]*{role_word}", fact, re.I)   # "I like cooking but not baking"


STOP = {"like", "love", "enjoy", "have", "the", "and", "lot", "go", "going", "favorite", "really", "very", "all"}


def stem(word):
    """Tiny suffix stripper: swimming -> swim, gardening -> garden, books -> book, baker -> bak."""
    if word.endswith("ing") and len(word) >= 6:
        base = word[:-3]
        return base[:-1] if len(base) >= 4 and base[-1] == base[-2] else base     # swimm -> swim
    for suffix in ("ers", "ed", "er", "es", "s", "e"):
        if word.endswith(suffix) and len(word) - len(suffix) >= 3:
            return word[: -len(suffix)]
    return word


def content_words(text):
    """Stemmed content words, so "I like to swim" and "I like to go swimming" count as the same fact."""
    return {stem(w) for w in re.findall(r"[a-z]{3,}", text.lower())} - {stem(w) for w in STOP}


def pick_facts(facts, role, rng, used):
    """Two facts themed on the role, the rest random; no two facts share a content word."""
    ok = facts[facts.fact.map(lambda f: usable_fact(f, role)) & ~facts.fact.isin(used)]
    themed = ok[ok.fact.str.contains(ROLE_HOBBY_WORDS[role], case=False, regex=True)]
    chosen = []
    for pool, want in ((themed, 2), (ok, N_FACTS)):
        for fact in pool.sample(frac=1, random_state=rng.randint(0, 10**6)).fact:
            if len(chosen) >= want:
                break
            words = {w for w in content_words(fact) if len(w) >= 4}
            # no shared content word: blocks duplicates ("build things" / "build furniture") and
            # contradictions ("never been to the beach" / "favorite place is the beach")
            if fact not in chosen and all(not (words & {w for w in content_words(c) if len(w) >= 4}) for c in chosen):
                chosen.append(fact)
    used.update(chosen)
    return chosen


def main():
    rng = random.Random(SEED)
    chars = pd.read_parquet(CLEAN / "characters.parquet")
    qa = pd.read_parquet(CLEAN / "qa.parquet")
    lines = pd.read_parquet(CLEAN / "dialogue_lines.parquet")
    facts = pd.read_parquet(CLEAN / "persona_facts.parquet")
    chars["lines"] = chars.name.map(lines.name.value_counts()).fillna(0).astype(int)

    stats = {}
    chars, stats["ip_filter"] = ip_filter(chars)
    eligible = chars[(chars.n_qa >= MIN_QA) & (chars.lines >= MIN_LINES)]
    stats["eligible"] = {"rule": f">= {MIN_QA} Q&A and >= {MIN_LINES} dialogue lines", "count": len(eligible)}
    roles = assign_roles(role_scores(eligible), eligible)

    villagers, eval_qa, used_facts = [], [], set()
    for i, (role, pick) in enumerate(sorted(roles.items())):
        c = eligible.set_index("name").loc[pick["name"]]
        q = qa[qa.name == pick["name"]].sample(frac=1, random_state=SEED + i)
        n_eval = round(len(q) * EVAL_FRACTION)
        held, shown = q.iloc[:n_eval], q.iloc[n_eval:]
        vid = f"v{i + 1}"
        spec = ROLES[role]
        villagers.append({
            "id": vid, "name": display_name(pick["name"]), "source_name": pick["name"],
            "role": role, "workplace": spec["place"], "work_hours": spec["hours"], "home": f"house_{i + 1}",
            "background": max(c.bios, key=len),
            "emotions": emotion_shares(c.emotions), "traits": list(c.trait_labels),
            "facts": pick_facts(facts, role, rng, used_facts),
            "style_lines": pick_style_lines(lines[lines.name == pick["name"]].text.tolist(), rng, pick["name"]),
            "examples": shown[["question", "answer", "emotion"]].to_dict("records"),
            "role_fit": {"score": pick["score"], "rule": "keyword hits per biography, greedy assignment"},
            "provenance": {"dataset": "chimbiwide/NPC-Dialogue_v2 (Apache-2.0)",
                           "rows": [int(x) for x in c.source_rows],
                           "facts_dataset": "google/Synthetic-Persona-Chat (CC-BY-4.0)"},
        })
        eval_qa += [{"villager": vid, "question": r.question, "answer": r.answer, "emotion": r.emotion}
                    for r in held.itertuples()]

    CURATED.mkdir(parents=True, exist_ok=True)
    (CURATED / "villagers.json").write_text(json.dumps(villagers, indent=2, ensure_ascii=False))
    (CURATED / "eval_qa.json").write_text(json.dumps(eval_qa, indent=2, ensure_ascii=False))
    stats["villagers"] = [{"id": v["id"], "name": v["name"], "source": v["source_name"], "role": v["role"],
                           "fit": v["role_fit"]["score"], "examples": len(v["examples"]),
                           "held_out": sum(e["villager"] == v["id"] for e in eval_qa)} for v in villagers]
    stats["eval_qa"] = len(eval_qa)
    (CURATED / "stats.json").write_text(json.dumps(stats, indent=2))
    print(json.dumps(stats, indent=2))


if __name__ == "__main__":
    main()
