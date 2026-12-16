"""Build a short from its spec.

    pipeline/py pipeline/make.py <video-dir-or-id> [stage...] [--only id,id] [--force]

Stages (default: all, in this order):
  refs     shared references in refs/refs.yaml (hero, usb, friend, hero voice)
  stills   MiniMax H3 Image stills (t2i, or edit when `refs` are given)
  screens  Remotion renders of real Talysman UI for green-screen composites
  clips    MiniMax H3 video clips (i2v from a still, or r2v from references)
  comp     composite screens into clips that declare `screen:`
  tts      Qwen3-TTS lines (cloned hero voice or a preset speaker)
  publish  conform clips to 1080x1920 + copy audio/words into apps/motion/public/ads/<id>/
  (music, ambience: ACE-Step cues and the procedural nature bed, when the spec has them)
  render   Remotion render of the ad composition → videos/<id>/<id>.mp4
  thumbnail  the cover still from the spec's `thumbnail:` → videos/<id>/<id>-thumbnail.jpg

Clips can also be real footage instead of generated video: `{footage: <file>, trim: [start, end]}`
(the file relative to the spec's `footage_dir`, itself relative to marketing/short-form). The
generate stages skip them; `publish` trims and conforms them like any other clip. Optional for
footage: `af:` (an ffmpeg audio filter applied at publish) and `words:` (a hand-checked transcript
json used for captions instead of ASR).

Every generated file gets a `<file>.spec.json` sidecar with the exact settings and input hashes
that made it; a stage skips an item whose sidecar still matches, so editing one prompt in a spec
regenerates only that item (and anything downstream of it).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import subprocess
import sys
from pathlib import Path

import yaml

HERE = Path(__file__).resolve().parent
SF = HERE.parent  # marketing/short-form
REPO = SF.parent.parent
MOTION = REPO / "apps/motion"
WORK = Path.home() / "Games/VideoAI/projects/talysman-shorts"
sys.path.insert(0, str(HERE))
import comfy  # noqa: E402
from fit import fit  # noqa: E402

GEN_W, GEN_H = 704, 1280
FINAL_W, FINAL_H = 1080, 1920


def sha(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()[:16]


def fresh(out: Path, spec: dict, force: bool) -> bool:
    side = out.with_name(out.name + ".spec.json")
    return out.exists() and side.exists() and not force and json.loads(side.read_text()) == spec


def mark(out: Path, spec: dict) -> None:
    out.with_name(out.name + ".spec.json").write_text(json.dumps(spec, indent=1))


def load_refs() -> dict:
    return yaml.safe_load((SF / "refs/refs.yaml").read_text())


def ref_path(name: str) -> Path:
    r = load_refs()[name]
    return WORK / "refs" / (name + (".wav" if r["kind"] == "voice" else ".png"))


# ── stages ──────────────────────────────────────────────────────────────────

def stage_refs(_v, only, force):
    refs = load_refs()
    (WORK / "refs").mkdir(parents=True, exist_ok=True)
    for name, r in refs.items():
        if only and name not in only:
            continue
        out = ref_path(name)
        if r["kind"] == "image":
            spec = {"prompt": r["prompt"], "seed": r["seed"], "size": r.get("size", [1536, 2752])}
            if fresh(out, spec, force):
                continue
            comfy.run(comfy.image_graph(r["prompt"], *spec["size"], s=r["seed"]), out)
            mark(out, spec)
        elif r["kind"] == "voice":
            spec = {"instruct": r["instruct"], "text": r["text"]}
            if fresh(out, spec, force):
                continue
            job = WORK / "refs/_voice_job.json"
            job.write_text(json.dumps({"model": "design", "items": [{"out": str(out), "instruct": r["instruct"], "text": r["text"], "force": True}]}))
            subprocess.run([str(HERE / "tts.sh"), str(job)], check=True)
            mark(out, spec)


def resolve_image(v, name: str) -> Path:
    """A still id in this video, `<video-id>/<still>`, a shared ref name, or `clip:<id>` (that clip's last frame)."""
    if name.startswith("clip:"):
        cid = name[5:]
        src = clip_out(v, cid)
        out = v["work"] / "stills" / f"_last_{cid}.png"
        if not out.exists() or out.stat().st_mtime < src.stat().st_mtime:
            subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-sseof", "-0.1", "-i", str(src), "-frames:v", "1", "-update", "1", str(out)], check=True)
        return out
    if name in v.get("stills", {}):
        return v["work"] / "stills" / f"{name}.png"
    if "/" in name:  # another video's still: `<video-id>/<still>` (series reference packs)
        vid, sid = name.split("/", 1)
        return WORK / vid / "stills" / f"{sid}.png"
    return ref_path(name)


def stage_stills(v, only, force):
    for sid, st in (v.get("stills") or {}).items():
        if only and sid not in only:
            continue
        out = v["work"] / "stills" / f"{sid}.png"
        refs = [resolve_image(v, r) for r in st.get("refs", [])]
        size = st.get("size", [1536, 2752])
        spec = {"prompt": st["prompt"], "seed": st["seed"], "size": size, "refs": [sha(r) for r in refs]}
        if fresh(out, spec, force):
            continue
        print(f"[still] {v['id']}/{sid}", file=sys.stderr)
        staged = [comfy.stage_input(r) for r in refs]
        comfy.run(comfy.image_graph(st["prompt"], *size, refs=staged, s=st["seed"]), out)
        mark(out, spec)


def clip_out(v, cid) -> Path:
    return v["work"] / "clips" / f"{cid}.mp4"


def stage_clips(v, only, force):
    for cid, c in (v.get("clips") or {}).items():
        if (only and cid not in only) or c.get("footage"):
            continue
        out = clip_out(v, cid)
        mode = c.get("mode", "i2v")
        w, h = c.get("size", [GEN_W, GEN_H])
        spec = {k: c.get(k) for k in ("mode", "prompt", "seconds", "seed", "turbo", "steps", "size")}
        inputs = {}
        if mode == "i2v":
            for k in ("first", "last"):
                if c.get(k):
                    src = resolve_image(v, c[k])
                    fitted = v["work"] / "stills" / f"_fit_{cid}_{k}.png"
                    fit(src, fitted, w, h, c.get("anchor_y", 0.5))
                    inputs[k] = fitted
        else:
            inputs = {f"img{i}": resolve_image(v, r) for i, r in enumerate(c.get("images", []))}
            inputs.update({f"aud{i}": resolve_image(v, r) if not r.endswith(".wav") else Path(r) for i, r in enumerate(c.get("audios", []))})
        spec["inputs"] = {k: sha(p) for k, p in inputs.items()}
        if fresh(out, spec, force):
            continue
        print(f"[clip] {v['id']}/{cid} ({mode}, {c['seconds']}s)", file=sys.stderr)
        turbo = c.get("turbo", True)
        if mode == "i2v":
            g = comfy.i2v_graph(c["prompt"], w, h, c["seconds"], first=comfy.stage_input(inputs["first"]) if "first" in inputs else None,
                                last=comfy.stage_input(inputs["last"]) if "last" in inputs else None, s=c["seed"], turbo=turbo, steps=c.get("steps"))
        else:
            imgs = [comfy.stage_input(p) for k, p in inputs.items() if k.startswith("img")]
            auds = [comfy.stage_input(p) for k, p in inputs.items() if k.startswith("aud")]
            g = comfy.r2v_graph(c["prompt"], w, h, c["seconds"], images=imgs, audios=auds, s=c["seed"], turbo=turbo, steps=c.get("steps"))
        comfy.run(g, out)
        mark(out, spec)


def stage_screens(v, only, force):
    names = sorted({c["screen"]["src"] for c in (v.get("clips") or {}).values() if c.get("screen")} | set(v.get("screens", [])))
    for name in names:
        if only and name not in only:
            continue
        out = WORK / "screens" / f"{name}.mp4"
        out.parent.mkdir(parents=True, exist_ok=True)
        srcs = [MOTION / "src/ads/screens.tsx", *sorted((MOTION / "src/ui").glob("*.tsx")), MOTION / "src/fixtures/generated/states.json"]
        src_hash = hashlib.sha256(b"".join(p.read_bytes() for p in srcs)).hexdigest()[:16]
        spec = {"src": src_hash}
        if fresh(out, spec, force):
            continue
        print(f"[screen] {name}", file=sys.stderr)
        subprocess.run(["pnpm", "exec", "remotion", "render", "src/index.ts", f"ad-screen-{name}", str(out), "--log=error"], cwd=MOTION, check=True)
        mark(out, spec)


def comp_out(v, cid) -> Path:
    return v["work"] / "comp" / f"{cid}.mp4"


def stage_comp(v, only, force):
    for cid, c in (v.get("clips") or {}).items():
        if not c.get("screen") or (only and cid not in only):
            continue
        s = c["screen"]
        src = clip_out(v, cid)
        scr = WORK / "screens" / f"{s['src']}.mp4"
        out = comp_out(v, cid)
        out.parent.mkdir(parents=True, exist_ok=True)
        spec = {"clip": sha(src), "screen": sha(scr), **s}
        if fresh(out, spec, force):
            continue
        print(f"[comp] {v['id']}/{cid} ← {s['src']}", file=sys.stderr)
        args = [str(HERE / "py"), str(HERE / "screencomp.py"), str(src), str(scr), str(out), "--offset", str(s.get("offset", 0)), "--gain", str(s.get("gain", 0.9))]
        if s.get("rotate"):
            args += ["--rotate", str(s["rotate"])]
        if "start" in s or "end" in s:
            args += ["--start", str(s.get("start", 0)), "--end", str(s.get("end", 1e9))]
        if s.get("fit"):
            args += ["--fit", s["fit"], "--focus", ",".join(str(x) for x in s.get("focus", [0.5, 0.5]))]
        subprocess.run(args, check=True)
        mark(out, spec)


def stage_tts(v, only, force):
    items = []
    for name, t in (v.get("tts") or {}).items():
        if only and name not in only:
            continue
        out = v["work"] / "audio" / f"{name}.wav"
        out.parent.mkdir(parents=True, exist_ok=True)
        if t.get("voice"):
            rv = load_refs()[t["voice"]]
            ref = ref_path(t["voice"])
            spec = {"text": t["text"], "voice": sha(ref)}
            item = {"out": str(out), "text": t["text"], "ref_audio": str(ref), "ref_text": rv["text"], "force": True}
            model = "clone"
        else:
            spec = {"text": t["text"], "speaker": t.get("speaker", "aiden"), "instruct": t.get("instruct", "")}
            item = {"out": str(out), "text": t["text"], "speaker": spec["speaker"], "instruct": spec["instruct"], "force": True}
            model = "custom"
        if fresh(out, spec, force):
            continue
        items.append((model, item, out, spec))
    for model in ("clone", "custom"):
        batch = [i for i in items if i[0] == model]
        if not batch:
            continue
        job = v["work"] / "audio" / f"_job_{model}.json"
        job.write_text(json.dumps({"model": model, "items": [b[1] for b in batch]}))
        subprocess.run([str(HERE / "tts.sh"), str(job)], check=True)
        for _, _, out, spec in batch:
            mark(out, spec)


def stage_music(v, only, force):
    """ACE-Step 1.5 instrumental beds. Needs the ace-step service (it stops ComfyUI):
    systemctl --user start ace-step   …   systemctl --user start comfyui
    `music:` is one cue (→ music.wav) or a map of named cues (→ <name>.wav)."""
    m = v.get("music")
    if not m:
        return
    cues = {"music": m} if "prompt" in m else m
    for name, cue in cues.items():
        if not only or name in only:
            music_cue(v, name, cue, force)


def music_cue(v, name, m, force):
    import time
    import urllib.request
    out = v["work"] / "audio" / f"{name}.wav"
    spec = {k: m.get(k) for k in ("prompt", "seconds", "bpm", "seed")}
    if fresh(out, spec, force):
        return
    api = "http://127.0.0.1:8001"

    def post(path, body):
        req = urllib.request.Request(api + path, data=json.dumps(body).encode(), headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req) as r:
            return json.load(r)["data"]

    print(f"[music] {v['id']}/{name}", file=sys.stderr)
    tid = post("/release_task", {"prompt": m["prompt"], "lyrics": "[Instrumental]", "audio_duration": m["seconds"], "bpm": m.get("bpm"),
                                 "use_random_seed": False, "seed": m["seed"], "audio_format": "wav", "thinking": False, "inference_steps": 8})["task_id"]
    while True:
        r = post("/query_result", {"task_id_list": [tid]})[0]
        if r["status"] == 2:
            raise RuntimeError(f"ACE-Step failed: {r}")
        if r["status"] == 1:
            break
        time.sleep(2)
    url = json.loads(r["result"])[0]["file"]
    with urllib.request.urlopen(api + url) as resp:
        raw = resp.read()
    tmp = out.with_suffix(".raw.wav")
    tmp.write_bytes(raw)
    # trim/fade to length, 48 kHz stereo
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", str(tmp), "-t", str(m["seconds"]), "-af",
                    f"afade=t=out:st={m['seconds'] - 1.2}:d=1.2", "-ar", "48000", "-ac", "2", str(out)], check=True)
    tmp.unlink()
    mark(out, spec)


def stage_ambience(v, only, force):
    """Procedural jungle ambience + a lone bird call (`ambience: {seconds, seed}`) → ambience.wav, bird.wav."""
    a = v.get("ambience")
    if not a:
        return
    out = v["work"] / "audio" / "ambience.wav"
    spec = {"seconds": a["seconds"], "seed": a["seed"], "script": sha(HERE / "ambience.py")}
    if fresh(out, spec, force):
        return
    print(f"[ambience] {v['id']}", file=sys.stderr)
    subprocess.run([str(HERE / "py"), str(HERE / "ambience.py"), str(out.parent), "--seconds", str(a["seconds"]), "--seed", str(a["seed"])], check=True)
    mark(out, spec)


def words(src: Path, dst: Path) -> None:
    """Word timings (WhisperX, CPU) → [{w, s, e}] json for the composition's captions."""
    tmp = WORK / "asr"
    tmp.mkdir(exist_ok=True)
    subprocess.run(["video-ai-caption", str(src), "--model", "medium.en", "--language", "en", "--device", "cpu", "--compute_type", "int8",
                    "--output_dir", str(tmp), "--output_format", "json"], check=True, capture_output=True)
    d = json.loads((tmp / f"{src.stem}.json").read_text())
    ws = [{"w": w["word"], "s": w.get("start"), "e": w.get("end")} for seg in d["segments"] for w in seg.get("words", [])]
    dst.write_text(json.dumps(ws))


def stage_publish(v, only, force):
    pub = MOTION / "public/ads" / v["id"]
    pub.mkdir(parents=True, exist_ok=True)
    fonts = MOTION / "public/ads/fonts"
    fonts.mkdir(parents=True, exist_ok=True)
    for f in (HERE / "fonts").iterdir():
        shutil.copy(f, fonts / f.name)
    for cid, c in (v.get("clips") or {}).items():
        if only and cid not in only:
            continue
        if c.get("footage"):
            src = SF / v.get("footage_dir", "") / c["footage"]
            cut = ["-ss", str(c["trim"][0]), "-to", str(c["trim"][1])] if c.get("trim") else []
        else:
            src = comp_out(v, cid) if c.get("screen") else clip_out(v, cid)
            cut = []
        if not src.exists():
            print(f"  (skip {cid}: not generated yet)", file=sys.stderr)
            continue
        out = pub / f"{cid}.mp4"
        spec = {"src": sha(src) if not c.get("footage") else f"{src.name}:{src.stat().st_size}", "size": c.get("publish_size", [FINAL_W, FINAL_H]), "trim": c.get("trim")}
        if c.get("af"):  # audio filter for phone footage (e.g. high-pass + denoise + level match), ffmpeg -af syntax
            spec["af"] = c["af"]
        if not fresh(out, spec, force):
            # Conform: lanczos cover-scale to the target (1080x1920, or `publish_size`, e.g. a split-screen
            # half), centre crop, light sharpen. Phone footage (variable frame rate) is resampled to 30 fps.
            tw, th = c.get("publish_size", [FINAL_W, FINAL_H])
            print(f"[publish] {v['id']}/{cid}", file=sys.stderr)
            subprocess.run(["ffmpeg", "-loglevel", "error", "-y", *cut, "-i", str(src), "-vf",
                            f"scale={tw}:{th}:force_original_aspect_ratio=increase:flags=lanczos,crop={tw}:{th},unsharp=5:5:0.45:5:5:0,fps=30", "-c:v", "libx264", "-crf", "14", "-preset", "slow",
                            "-pix_fmt", "yuv420p", *(["-af", c["af"]] if c.get("af") else []), "-c:a", "aac", "-b:a", "256k", "-ar", "48000", str(out)], check=True)
            mark(out, spec)
        if c.get("words"):
            # A hand-checked transcript ([{w, s, e}] in source-file seconds, relative to the video dir)
            # instead of ASR: for real footage, where WhisperX's VAD can drop quiet takes and misspell names.
            wsrc = v["dir"] / c["words"]
            wj = pub / f"{cid}.words.json"
            if not fresh(wj, {"words": sha(wsrc)}, force):
                shutil.copy(wsrc, wj)
                mark(wj, {"words": sha(wsrc)})
        elif c.get("captions"):
            wj = pub / f"{cid}.words.json"
            if not fresh(wj, spec, force):
                words(src, wj)
                mark(wj, spec)
    for name in (v.get("tts") or {}):
        if only and name not in only:
            continue
        src = v["work"] / "audio" / f"{name}.wav"
        if not src.exists():
            continue
        out = pub / f"{name}.wav"
        spec = {"src": sha(src)}
        if fresh(out, spec, force):
            continue
        shutil.copy(src, out)
        words(src, pub / f"{name}.words.json")
        mark(out, spec)
    # Screen renders used directly as full-frame inserts in the edit (not composited).
    for name in v.get("publish_screens", []):
        shutil.copy(WORK / "screens" / f"{name}.mp4", pub / f"screen-{name}.mp4")
    if v.get("comment"):
        (pub / "comment.json").write_text(json.dumps(v["comment"]))
    for sid in v.get("publish_stills", []):
        shutil.copy(v["work"] / "stills" / f"{sid}.png", pub / f"{sid}.png")
    # Extra audio (music beds) lives in the work dir: <work>/<id>/audio/<file>.
    for name, src in (v.get("audio_files") or {}).items():
        if (v["work"] / "audio" / src).exists():
            shutil.copy(v["work"] / "audio" / src, pub / name)


def stage_thumbnail(v, only, force):
    """The Shorts/TikTok cover: `thumbnail: {clip, at, title, …}` (props of apps/motion/src/ads/thumbnail.tsx)
    rendered as a still from a published clip → videos/<id>/<id>-thumbnail.jpg (1080×1920, under YouTube's 2 MB)."""
    t = v.get("thumbnail")
    if not t:
        print(f"  (no thumbnail: in {v['id']}/spec.yaml)", file=sys.stderr)
        return
    props = {"ad": v["id"], **t}
    png = v["work"] / "thumbnail.png"
    pj = v["work"] / "thumbnail.props.json"
    pj.write_text(json.dumps(props))
    print(f"[thumbnail] {v['id']}", file=sys.stderr)
    subprocess.run(["pnpm", "exec", "remotion", "still", "src/index.ts", "ad-thumbnail", str(png), f"--props={pj}", "--frame=0", "--log=error"], cwd=MOTION, check=True)
    out = v["dir"] / f"{v['id']}-thumbnail.jpg"
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", str(png), "-q:v", "2", str(out)], check=True)
    print(f"  → {out}", file=sys.stderr)


def stage_render(v, only, force):
    out = v["dir"] / f"{v['id']}.mp4"
    print(f"[render] {v['composition']}", file=sys.stderr)
    tmp = v["work"] / "render.mp4"
    subprocess.run(["pnpm", "exec", "remotion", "render", "src/index.ts", v["composition"], str(tmp), "--log=error", "--crf=16", "--audio-codec=aac", "--audio-bitrate=320k"],
                   cwd=MOTION, check=True)
    loudnorm(tmp, out)
    print(f"  → {out}", file=sys.stderr)


def loudnorm(src: Path, dst: Path, target: float = -14.0) -> None:
    """Two-pass EBU R128 normalisation to the platforms' target (TikTok/Shorts ≈ -14 LUFS); video copied."""
    r = subprocess.run(["ffmpeg", "-hide_banner", "-i", str(src), "-af", f"loudnorm=I={target}:TP=-1.0:LRA=11:print_format=json", "-f", "null", "-"],
                       capture_output=True, text=True, check=True)
    blob = r.stderr[r.stderr.rindex("{"):]
    m = json.loads(blob[: blob.index("}") + 1])
    af = (f"loudnorm=I={target}:TP=-1.0:LRA=11:linear=true:measured_I={m['input_i']}:measured_TP={m['input_tp']}"
          f":measured_LRA={m['input_lra']}:measured_thresh={m['input_thresh']}:offset={m['target_offset']}")
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", str(src), "-c:v", "copy", "-af", af, "-c:a", "aac", "-b:a", "320k", "-ar", "48000",
                    "-movflags", "+faststart", str(dst)], check=True)
    # Linear gain can't reach the target when peaks hit the -1 dBTP ceiling (spiky natural sound:
    # rain, clicks). Then add the missing gain and let a brickwall limiter take the peaks.
    def integrated(path: Path) -> float:
        r = subprocess.run(["ffmpeg", "-hide_banner", "-i", str(path), "-af", "ebur128", "-f", "null", "-"], capture_output=True, text=True)
        return float(r.stderr.rsplit(" I:", 1)[1].split("LUFS")[0])

    for _ in range(3):  # the limiter eats some of the gain, so iterate
        got = integrated(dst)
        if got >= target - 1.0:
            break
        boosted = dst.with_name(dst.stem + ".boost.mp4")
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", str(dst), "-c:v", "copy", "-af",
                        f"volume={target - got + 1.0:.1f}dB,alimiter=limit=0.85:attack=1:release=60:level=false",
                        "-c:a", "aac", "-b:a", "320k", "-ar", "48000", "-movflags", "+faststart", str(boosted)], check=True)
        boosted.replace(dst)


STAGES = {"refs": stage_refs, "stills": stage_stills, "screens": stage_screens, "clips": stage_clips, "comp": stage_comp,
          "tts": stage_tts, "music": stage_music, "ambience": stage_ambience, "publish": stage_publish, "render": stage_render, "thumbnail": stage_thumbnail}


def load_video(arg: str) -> dict:
    d = Path(arg)
    if not d.is_dir():
        matches = [p for p in (SF / "videos").iterdir() if p.name.startswith(arg)]
        if len(matches) != 1:
            raise SystemExit(f"no unique video matching {arg!r}")
        d = matches[0]
    v = yaml.safe_load((d / "spec.yaml").read_text())
    v["dir"] = d.resolve()
    v["work"] = WORK / v["id"]
    for sub in ("stills", "clips", "comp", "audio"):
        (v["work"] / sub).mkdir(parents=True, exist_ok=True)
    return v


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("video")
    ap.add_argument("stages", nargs="*", default=list(STAGES))
    ap.add_argument("--only", default="")
    ap.add_argument("--force", action="store_true")
    a = ap.parse_args()
    v = load_video(a.video)
    only = set(filter(None, a.only.split(",")))
    for s in a.stages:
        STAGES[s](v, only, a.force)


if __name__ == "__main__":
    main()
