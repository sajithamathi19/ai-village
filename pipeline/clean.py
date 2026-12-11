"""Stage 2: clean the raw API rows.

    .venv/bin/python pipeline/clean.py

data/raw/*.jsonl  ->  data/clean/*.parquet  +  data/clean/stats.json (rows kept / dropped and why)

characters      1,723 semi-structured rows -> one row per real character (the raw rows repeat each
                character ~17 times with a different bio wording, location and Q&A)
qa              every distinct sample question/answer, with its emotion mapped to 9 classes
dialogue_lines  the NPC's own lines from the role-play dialogues, linked to the character
persona_facts   short first-person facts from Persona-Chat ("I play the saxophone"), contractions restored
"""
import json
import re
import unicodedata
from collections import Counter
from pathlib import Path

import pandas as pd

from mappings import CONTRACTIONS, EMOTION_OF, LEMMA, UNSAFE

ROOT = Path(__file__).resolve().parents[1]
RAW, CLEAN = ROOT / "data" / "raw", ROOT / "data" / "clean"
UNSAFE_RE = re.compile("|".join(UNSAFE), re.I)
INFO_RE = re.compile(r"Character Name:\s*(?P<name>.*?),\s*Character Biography:\s*(?P<bio>.*?)\s*"
                     r"Sample Question:\s*(?P<q>.*?)\s*(?P=name)'s response:\s*(?P<a>.*?)\s*"
                     r"Current Emotion:\s*(?P<emo>.*)$", re.S)
stats = {}


def read(name):
    return [json.loads(line) for line in (RAW / f"{name}.jsonl").open()]


def norm(text):
    """Unicode NFKC, straight quotes, single spaces, trimmed."""
    text = unicodedata.normalize("NFKC", text or "")
    text = text.replace("’", "'").replace("‘", "'").replace("“", '"').replace("”", '"')
    text = re.sub(r"\s+", " ", text).strip()
    text = re.sub(r"\s+([,.!?;:])", r"\1", text)        # "cooking !" -> "cooking!"
    return re.sub(r"([!?])\.+$", r"\1", text)            # "cooking!." -> "cooking!"


def words(text):
    return len(text.split())


def map_emotion(raw):
    label = norm(raw).rstrip(".").lower()
    label = LEMMA.get(label, label)
    return label, EMOTION_OF.get(label)          # None -> not an emotion: kept as a personality trait


def clean_characters():
    rows = read("npc_characters")
    drop, parsed = Counter(), []
    for i, r in enumerate(rows):
        m = INFO_RE.match(norm(r["Extracted Info"]))
        if not m:
            drop["unparseable"] += 1
            continue
        name, q, a = m["name"], m["q"], m["a"]
        bio, location = norm(r["Character Bio"]), norm(r["Location Description"])
        if words(bio) < 20:
            drop["bio too short"] += 1
            continue
        if UNSAFE_RE.search(" ".join([bio, q, a, location])):
            drop["unsafe text"] += 1
            continue
        label, emotion = map_emotion(m["emo"])
        parsed.append({"source_row": i, "name": name, "bio": bio, "location": location, "question": q,
                       "answer": a, "emotion_label": label, "emotion": emotion or "neutral",
                       "is_trait_label": emotion is None})
    df = pd.DataFrame(parsed)

    # Q&A: one row per distinct (character, question, answer)
    qa = df.assign(key=lambda d: (d.name + "|" + d.question.str.lower() + "|" + d.answer.str.lower()))
    n_before = len(qa)
    qa = qa.drop_duplicates("key").drop(columns="key")
    short = qa.answer.map(words) < 3
    qa = qa[~short]
    drop["duplicate Q&A"] += n_before - len(qa) - int(short.sum())
    drop["answer under 3 words"] += int(short.sum())

    # characters: group the repeated rows
    chars = (df.groupby("name")
               .agg(bios=("bio", lambda s: sorted(set(s))), locations=("location", lambda s: sorted(set(s))),
                    emotions=("emotion", lambda s: dict(Counter(s).most_common())),
                    trait_labels=("emotion_label", lambda s: sorted({x for x, t in zip(s, df.loc[s.index, "is_trait_label"]) if t})),
                    source_rows=("source_row", list), n_raw_rows=("source_row", "size"))
               .reset_index())
    chars["n_qa"] = chars.name.map(qa.name.value_counts()).fillna(0).astype(int)

    mapped = df.emotion_label.map(lambda x: x in EMOTION_OF)
    stats["characters"] = {"raw_rows": len(rows), "parsed_rows": len(df), "characters": len(chars),
                           "qa_pairs": len(qa), "dropped": dict(drop),
                           "raw_emotion_labels": int(pd.Series([norm(r["Extracted Info"]).rsplit("Current Emotion:", 1)[-1].strip().rstrip(".") for r in rows]).nunique()),
                           "canonical_labels": int(df.emotion_label.nunique()),
                           "rows_with_emotion": int(mapped.sum()), "rows_with_trait_label": int((~mapped).sum()),
                           "emotion_classes": dict(Counter(df.emotion).most_common())}
    return chars, qa


def clean_dialogues(known_names):
    rows = read("npc_dialogues")
    drop, lines = Counter(), []
    for i, r in enumerate(rows):
        msgs = r["messages"]
        m = re.search(r"You are (.+?)\.\s", norm(msgs[0]["content"]) + " ")
        if not m or m[1] not in known_names:
            drop["character not linked"] += 1
            continue
        for turn, msg in enumerate(msgs[1:], start=1):
            if msg["role"] != "assistant":
                continue
            text = norm(msg["content"])
            if words(text) < 3:
                drop["line under 3 words"] += 1
            elif UNSAFE_RE.search(text):
                drop["unsafe text"] += 1
            else:
                lines.append({"name": m[1], "source_row": i, "turn": turn, "text": text})
    df = pd.DataFrame(lines)
    n = len(df)
    df = df.drop_duplicates(["name", "text"])
    drop["duplicate line"] += n - len(df)
    stats["dialogues"] = {"raw_dialogues": len(rows), "npc_lines": len(df),
                          "characters_with_lines": int(df.name.nunique()), "dropped": dict(drop)}
    return df


def fix_contractions(text):
    n = 0
    for pattern, repl in CONTRACTIONS:
        text, k = re.subn(pattern, repl, text)
        n += k
    return text, n


def clean_persona_facts():
    rows = read("persona_chat")
    drop, facts, fixes, placeholders = Counter(), [], 0, 0
    for i, r in enumerate(rows):
        placeholders += "[user" in r["Best Generated Conversation"].lower()
        for col in ("user 1 personas", "user 2 personas"):
            for fact in r[col].split("\n"):
                fact, k = fix_contractions(norm(fact))
                fixes += k
                if words(fact) < 3:
                    drop["fact under 3 words"] += 1
                elif UNSAFE_RE.search(fact):
                    drop["unsafe text"] += 1
                else:
                    facts.append({"fact": fact[0].upper() + fact[1:], "source_row": i})
    df = pd.DataFrame(facts)
    n = len(df)
    df = (df.assign(key=df.fact.str.lower().str.rstrip("."))
            .drop_duplicates("key").drop(columns="key"))
    drop["duplicate fact"] += n - len(df)
    stats["persona_facts"] = {"raw_conversations": len(rows), "facts_extracted": n, "unique_facts": len(df),
                              "contractions_restored": fixes, "dropped": dict(drop),
                              "conversations_with_placeholder_names": placeholders}
    return df


def main():
    CLEAN.mkdir(parents=True, exist_ok=True)
    chars, qa = clean_characters()
    lines = clean_dialogues(set(chars.name))
    facts = clean_persona_facts()
    chars.to_parquet(CLEAN / "characters.parquet", index=False)
    qa.to_parquet(CLEAN / "qa.parquet", index=False)
    lines.to_parquet(CLEAN / "dialogue_lines.parquet", index=False)
    facts.to_parquet(CLEAN / "persona_facts.parquet", index=False)
    (CLEAN / "stats.json").write_text(json.dumps(stats, indent=2))
    print(json.dumps(stats, indent=2))


if __name__ == "__main__":
    main()
