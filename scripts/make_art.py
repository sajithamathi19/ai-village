"""M5: villager sprites with Nano Banana (Gemini image models), generated OFFLINE once, never at runtime.

    .venv/bin/python scripts/make_art.py            # all villagers missing a sprite
    .venv/bin/python scripts/make_art.py --force v3 # redo one

Each prompt is built from the curated persona (role, traits, mood), never from the source character's name,
so the art stays original. The model draws on a flat magenta background, which is keyed out to transparency.
Every sprite is recorded in game/sprites/manifest.json with the model, prompt and prompt version.
Image models need a billed key: on the free tier all of them return 429, and this script says so and stops.
"""
import argparse, base64, io, json, sys, time
from datetime import date
from pathlib import Path

import requests
from PIL import Image

sys.path.insert(0, str(Path(__file__).parent))
from check_access import BASE, load_key, safe_error  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "game" / "sprites"
MODELS = json.loads((ROOT / "config" / "models.json").read_text())["art"]
PROMPT_VERSION = "v1"
SIZE = 64

LOOK = {  # what each job looks like, so the role reads at a glance even at 24 px
    "baker": "a flour-dusted white apron and a small baker's cap",
    "blacksmith": "a leather apron, rolled sleeves and a small hammer",
    "healer": "a soft green robe and a satchel with a red cross",
    "herbalist": "a straw hat, a basket of herbs and earthy clothes",
    "teacher": "a neat cardigan, round glasses and a book under one arm",
    "guard": "a simple padded tunic, a short cape and a wooden spear",
    "fisher": "a yellow raincoat, rubber boots and a fishing rod",
    "trader": "a colourful vest, a coin pouch and a wide-brimmed hat",
}


def prompt_for(v: dict) -> str:
    mood = max(v["emotions"], key=v["emotions"].get)
    traits = ", ".join(v["traits"][:2]) or "kind"
    return (f"One cute full-body character sprite for a cozy top-down village game: a {v['role']} wearing "
            f"{LOOK.get(v['role'], 'simple village clothes')}. Personality: {traits}; current mood: {mood}. "
            "Front-facing, chunky readable silhouette, soft pixel-art shading, centred, filling most of the frame. "
            "Solid flat pure magenta (#FF00FF) background with no shadow, no ground, no border and no text.")


def generate(prompt: str, key: str) -> tuple[bytes, str]:
    errors = []
    for model in MODELS:
        r = requests.post(f"{BASE}/models/{model}:generateContent", headers={"x-goog-api-key": key}, timeout=120,
                          json={"contents": [{"parts": [{"text": prompt}]}],
                                "generationConfig": {"responseModalities": ["IMAGE"]}})
        if not r.ok:
            errors.append(f"{model}: {safe_error(r)}")
            continue
        for part in r.json()["candidates"][0]["content"]["parts"]:
            if "inlineData" in part:
                return base64.b64decode(part["inlineData"]["data"]), model
        errors.append(f"{model}: no image in the reply")
    raise RuntimeError("; ".join(errors))


def key_out_magenta(raw: bytes) -> Image.Image:
    """Magenta background -> transparent, crop to the character, fit into a SIZE x SIZE square."""
    img = Image.open(io.BytesIO(raw)).convert("RGBA")
    px = img.load()
    for y in range(img.height):
        for x in range(img.width):
            r, g, b, _ = px[x, y]
            if r > 180 and b > 180 and g < 110:       # magenta, including anti-aliased edges
                px[x, y] = (0, 0, 0, 0)
    img = img.crop(img.getbbox() or (0, 0, img.width, img.height))
    img.thumbnail((SIZE, SIZE), Image.Resampling.LANCZOS)
    square = Image.new("RGBA", (SIZE, SIZE))
    square.paste(img, ((SIZE - img.width) // 2, SIZE - img.height))
    return square


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--force", nargs="*", default=[], help="villager ids to regenerate")
    args = ap.parse_args()
    villagers = json.loads((ROOT / "data" / "curated" / "villagers.json").read_text())
    manifest_path = OUT / "manifest.json"
    manifest = json.loads(manifest_path.read_text()) if manifest_path.exists() else {}
    key = load_key()
    OUT.mkdir(parents=True, exist_ok=True)
    for v in villagers:
        path = OUT / f"{v['id']}.png"
        if path.exists() and v["id"] not in args.force:
            continue
        prompt = prompt_for(v)
        t0 = time.time()
        try:
            raw, model = generate(prompt, key)
        except RuntimeError as e:
            print(f"{v['id']}: failed: {e}")
            if "429" in str(e):
                print("Image models returned 429 quota errors: image generation needs billing on this key.")
                return 2
            continue
        key_out_magenta(raw).save(path)
        manifest[v["id"]] = {"file": path.name, "model": model, "prompt": prompt, "prompt_version": PROMPT_VERSION,
                             "created": date.today().isoformat(), "seconds": round(time.time() - t0, 1)}
        manifest_path.write_text(json.dumps(manifest, indent=2) + "\n")
        print(f"{v['id']} {v['name']} ({v['role']}): {model}, {time.time() - t0:.1f}s")
    return 0


if __name__ == "__main__":
    sys.exit(main())
