import io, sys
from pathlib import Path

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from make_art import SIZE, key_out_magenta, prompt_for  # noqa: E402


def test_magenta_background_becomes_transparent_and_character_is_kept():
    img = Image.new("RGB", (200, 200), (255, 0, 255))
    for x in range(80, 120):
        for y in range(40, 160):
            img.putpixel((x, y), (200, 120, 60))
    buf = io.BytesIO(); img.save(buf, "PNG")
    out = key_out_magenta(buf.getvalue())
    assert out.size == (SIZE, SIZE)
    assert out.getpixel((0, 0))[3] == 0                      # background keyed out
    assert out.getpixel((SIZE // 2, SIZE - 2))[3] == 255     # character kept, standing on the bottom edge


def test_prompt_uses_role_not_source_character_name():
    v = {"role": "baker", "traits": ["honesty"], "emotions": {"joy": 0.5, "fear": 0.1},
         "name": "Luna", "source_name": "Luna the Enchanter"}
    p = prompt_for(v)
    assert "baker" in p and "joy" in p
    assert "Enchanter" not in p and "Luna" not in p
