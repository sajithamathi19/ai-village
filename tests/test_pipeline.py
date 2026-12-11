"""Invariants of the data pipeline outputs. Run: .venv/bin/python -m pytest tests -q"""
import json
import re
import sys
from pathlib import Path

import pandas as pd
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "pipeline"))
import clean  # noqa: E402
import mappings  # noqa: E402
import preprocess  # noqa: E402

VILLAGERS = json.loads((ROOT / "data/curated/villagers.json").read_text())
EVAL = json.loads((ROOT / "data/curated/eval_qa.json").read_text())


def test_eight_villagers_one_per_role():
    assert len(VILLAGERS) == 8
    assert sorted(v["role"] for v in VILLAGERS) == sorted(mappings.ROLES)
    assert len({v["home"] for v in VILLAGERS}) == 8


def test_no_franchise_character_becomes_a_villager():
    blocked = mappings.FRANCHISE | mappings.UNCERTAIN
    assert not {v["source_name"] for v in VILLAGERS} & blocked


def test_ip_filter_list_matches_real_names():
    names = set(pd.read_parquet(ROOT / "data/clean/characters.parquet").name)
    assert (mappings.FRANCHISE | mappings.UNCERTAIN) <= names, "a typo would let a character through"


def test_display_names_are_distinguishable():
    prefixes = [v["name"][:3].lower() for v in VILLAGERS]
    assert len(set(prefixes)) == len(prefixes)


def test_held_out_eval_never_overlaps_prompt_examples():
    for v in VILLAGERS:
        shown = {(e["question"], e["answer"]) for e in v["examples"]}
        held = {(e["question"], e["answer"]) for e in EVAL if e["villager"] == v["id"]}
        assert held and shown and not shown & held


def test_emotion_profiles_are_clean_shares():
    for v in VILLAGERS:
        assert all(isinstance(x, float) and x > 0 for x in v["emotions"].values())
        assert set(v["emotions"]) <= set(mappings.EMOTION)
        assert abs(sum(v["emotions"].values()) - 1) < 0.05


def test_facts_pass_rules_and_are_not_redundant():
    for v in VILLAGERS:
        assert len(v["facts"]) == preprocess.N_FACTS
        for f in v["facts"]:
            assert preprocess.usable_fact(f, v["role"])
        words = [{w for w in preprocess.content_words(f) if len(w) >= 4} for f in v["facts"]]
        for i in range(len(words)):
            for j in range(i + 1, len(words)):
                assert not words[i] & words[j], (v["name"], v["facts"][i], v["facts"][j])


@pytest.mark.parametrize("fact,ok", [
    ("I like to bake bread for my neighbours.", True),
    ("My favorite store to shop at is costco.", False),          # caught by the LLM label, not rules
    ("I have a cat named seven of nine.", False),
    ("I work part time in the campus library.", False),
    ("I like to snowboard in winter.", False),
])
def test_known_fact_cases(fact, ok):
    assert preprocess.usable_fact(fact, "fisher", use_llm_labels=False) or not ok
    if not ok:
        assert not preprocess.usable_fact(fact, "fisher")


def test_baker_cannot_dislike_baking():
    assert not preprocess.usable_fact("I like cooking but not baking at all.", "baker", use_llm_labels=False)


def test_style_lines_avoid_place_names_when_possible():
    leaks = sum(preprocess.has_place_names(t, v["source_name"]) for v in VILLAGERS for t in v["style_lines"])
    assert leaks <= 2


def test_norm_fixes_spacing_and_quotes():
    assert clean.norm("I love  cooking !.") == "I love cooking!"
    assert clean.norm("Itâ€™s") != ""          # never crashes on mojibake
    assert clean.fix_contractions("I m sure i don t know")[0] == "I'm sure i don't know"


def test_emotion_mapping_covers_most_rows():
    stats = json.loads((ROOT / "data/clean/stats.json").read_text())["characters"]
    assert stats["rows_with_emotion"] / stats["parsed_rows"] > 0.85


def test_no_unsafe_text_reaches_villagers():
    text = json.dumps(VILLAGERS)
    assert not re.search("|".join(mappings.UNSAFE), text, re.I)
