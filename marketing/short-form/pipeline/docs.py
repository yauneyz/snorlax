"""Write videos/<id>/PROMPTS.md: every prompt, seed, reference and line from spec.yaml, readable.

    pipeline/py pipeline/docs.py [id…]      (default: all videos)

spec.yaml stays the source of truth (make.py reads it); this is the human-readable copy that
also records the shared references each item used.
"""
from __future__ import annotations

import sys
from pathlib import Path

import yaml

SF = Path(__file__).resolve().parent.parent


def block(text: str) -> str:
    return "\n".join("> " + line for line in text.strip().splitlines())


def main() -> None:
    refs = yaml.safe_load((SF / "refs/refs.yaml").read_text())
    want = sys.argv[1:]
    for d in sorted((SF / "videos").iterdir()):
        if not (d / "spec.yaml").exists() or (want and not any(d.name.startswith(w) for w in want)):
            continue
        v = yaml.safe_load((d / "spec.yaml").read_text())
        out = [f"# {v['id']} — prompts, seeds and lines", "",
               "Generated from `spec.yaml` by `pipeline/docs.py` — edit the spec, not this file.", "",
               f"- Edit (timing, text, captions): `apps/motion/src/ads/v{v['id'][:2]}.tsx` → composition `{v['composition']}`",
               f"- Post caption: **{v.get('post_caption', '')}**", ""]
        if v.get("comment"):
            out += ["## Comment (video 10)", "", f"- user: `{v['comment']['user']}`", f"- text: {v['comment']['text']}",
                    "- ⚠ sample — replace with a real comment before posting", ""]
        used = set()
        if v.get("stills"):
            out += ["## Stills — MiniMax H3 Image (6 steps, cfg 1)", ""]
            for sid, st in v["stills"].items():
                size = st.get("size", [1536, 2752])
                mode = f"edit with refs {', '.join(st['refs'])}" if st.get("refs") else "text-to-image"
                used.update(r for r in st.get("refs", []) if r in refs)
                out += [f"### `{sid}` — {mode}, {size[0]}×{size[1]}, seed {st['seed']}", "", block(st["prompt"]), ""]
        if v.get("clips"):
            out += ["## Clips — MiniMax H3 video (+ native audio)", ""]
            for cid, c in v["clips"].items():
                mode = c.get("mode", "i2v")
                w, h = c.get("size", [704, 1280])
                bits = [mode, f"{c['seconds']} s", f"{w}×{h}", f"seed {c['seed']}", "turbo LoRA" if c.get("turbo", True) else "full steps"]
                if mode == "i2v":
                    bits.append(f"first frame `{c['first']}`" + (f", last frame `{c['last']}`" if c.get("last") else ""))
                else:
                    bits.append("refs " + ", ".join(f"`{x}`" for x in c.get("images", []) + c.get("audios", [])))
                    used.update(x for x in c.get("images", []) + c.get("audios", []) if x in refs)
                if c.get("screen"):
                    bits.append(f"screen `{c['screen']['src']}` from {c['screen'].get('offset', 0)} s")
                out += [f"### `{cid}` — " + " · ".join(bits), "", block(c["prompt"]), ""]
        if v.get("tts"):
            out += ["## Voice lines — Qwen3-TTS", "", "| id | voice | line |", "|---|---|---|"]
            for name, t in v["tts"].items():
                voice = f"clone of `{t['voice']}`" if t.get("voice") else f"preset `{t.get('speaker')}` — {t.get('instruct', '')}"
                used.update([t["voice"]] if t.get("voice") else [])
                out.append(f"| `{name}` | {voice} | {t['text']} |")
            out.append("")
        if v.get("music"):
            m = v["music"]
            out += ["## Music — ACE-Step 1.5 (instrumental)", "", f"{m['seconds']} s · {m.get('bpm')} bpm · seed {m['seed']}", "", block(m["prompt"]), ""]
        if used:
            out += ["## Shared references used (`refs/refs.yaml`)", ""]
            for r in sorted(used):
                ref = refs[r]
                if ref["kind"] == "image":
                    out += [f"### `{r}` — image, seed {ref['seed']}", "", block(ref["prompt"]), ""]
                else:
                    out += [f"### `{r}` — voice (Qwen3-TTS VoiceDesign; the approved take is the reference)", "",
                            f"Voice description: {ref['instruct'].strip()}", "", f"Reference line: “{ref['text'].strip()}”", ""]
        (d / "PROMPTS.md").write_text("\n".join(out))
        print("wrote", d / "PROMPTS.md")


if __name__ == "__main__":
    main()
