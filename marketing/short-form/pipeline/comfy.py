"""Minimal ComfyUI API client + flattened MiniMax H3 graphs.

Graphs mirror the managed workflows in ~/Games/VideoAI/state/comfyui/user/default/workflows/video-ai
(minimax-h3-image-t2i / -image-edit / -i2v / -r2v) with their subgraphs inlined.
"""
from __future__ import annotations

import json
import random
import shutil
import sys
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

URL = "http://127.0.0.1:8188"
COMFY_IN = Path.home() / "Games/VideoAI/state/comfyui/input"
COMFY_OUT = Path.home() / "Games/VideoAI/exports/comfyui"

CLIP = "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors"
VVAE = "minimax_h3_video_vae_int8_convrot.safetensors"
AVAE = "minimax_h3_audio_vae_fp32.safetensors"


def _post(path: str, body: dict) -> dict:
    req = urllib.request.Request(URL + path, data=json.dumps(body).encode(), headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        raise RuntimeError(e.read().decode()) from e


def _get(path: str) -> dict:
    with urllib.request.urlopen(URL + path) as r:
        return json.load(r)


def stage_input(path: str | Path) -> str:
    """Copy a local file into ComfyUI's input dir; returns the name LoadImage/LoadAudio expects."""
    p = Path(path)
    import hashlib
    name = f"tsh_{p.stem}_{hashlib.sha256(p.read_bytes()).hexdigest()[:10]}{p.suffix}"
    shutil.copy(p, COMFY_IN / name)
    return name


def run(graph: dict, out: str | Path, timeout: int = 3600) -> list[Path]:
    """Queue a graph, wait, copy outputs to `out` (file path; numbered if several)."""
    cid = str(uuid.uuid4())
    pid = _post("/prompt", {"prompt": graph, "client_id": cid})["prompt_id"]
    t0 = time.time()
    while True:
        h = _get(f"/history/{pid}")
        if pid in h:
            entry = h[pid]
            st = entry.get("status", {})
            if st.get("status_str") == "error":
                msgs = [m for m in st.get("messages", []) if m[0] == "execution_error"]
                raise RuntimeError(json.dumps(msgs)[:3000])
            if st.get("completed"):
                break
        if time.time() - t0 > timeout:
            raise TimeoutError(pid)
        time.sleep(2)
    files = []
    for node_out in entry["outputs"].values():
        for key in ("images", "videos", "gifs", "audio"):
            for f in node_out.get(key, []):
                if f.get("type") != "output":
                    continue
                files.append(COMFY_OUT / f.get("subfolder", "") / f["filename"])
    out = Path(out)
    out.parent.mkdir(parents=True, exist_ok=True)
    res = []
    for i, f in enumerate(files):
        dst = out if len(files) == 1 else out.with_name(f"{out.stem}_{i}{out.suffix}")
        shutil.copy(f, dst)
        res.append(dst)
    print(f"  done {out.name} in {time.time()-t0:.0f}s", file=sys.stderr)
    return res


def seed() -> int:
    return random.randint(1, 2**48)


# ── H3 Image ───────────────────────────────────────────────────────────────
def image_graph(prompt: str, width: int, height: int, refs: list[str] | tuple = (), s: int | None = None, steps: int = 6) -> dict:
    g = {
        "1": {"class_type": "UNETLoader", "inputs": {"unet_name": "minimax_h3_image_pruned_w4a8.safetensors", "weight_dtype": "default"}},
        "2": {"class_type": "CLIPLoader", "inputs": {"clip_name": CLIP, "type": "minimax", "device": "default"}},
        "3": {"class_type": "VAELoader", "inputs": {"vae_name": "minimax_h3_image_vae_fp16.safetensors"}},
        "5": {"class_type": "MiniMaxH3ImageConditioning", "inputs": {"clip": ["2", 0], "vae": ["3", 0], "prompt": prompt, "width": width, "height": height}},
        "6": {"class_type": "ConditioningZeroOut", "inputs": {"conditioning": ["5", 0]}},
        "7": {"class_type": "KSampler", "inputs": {"model": ["1", 0], "seed": s or seed(), "steps": steps, "cfg": 1.0, "sampler_name": "euler", "scheduler": "simple", "positive": ["5", 0], "negative": ["6", 0], "latent_image": ["5", 1], "denoise": 1.0}},
        "8": {"class_type": "VAEDecode", "inputs": {"samples": ["7", 0], "vae": ["3", 0]}},
        "9": {"class_type": "SaveImage", "inputs": {"images": ["8", 0], "filename_prefix": "tsh/img"}},
    }
    for i, r in enumerate(refs):
        g[f"r{i}"] = {"class_type": "LoadImage", "inputs": {"image": r}}
        g["5"]["inputs"][f"images.image_{i+1}"] = [f"r{i}", 0]
    return g


# ── H3 video (fl2va: first/last frame → video+audio) ─────────────────────────────
def frames_for(seconds: float) -> int:
    a = max(5, round(seconds * 24))
    return a + (5 - a % 17) % 17


def i2v_graph(prompt: str, width: int, height: int, seconds: float, first: str | None = None, last: str | None = None,
              s: int | None = None, turbo: bool = True, steps: int | None = None) -> dict:
    steps = steps or (8 if turbo else 20)
    g = {
        "6": {"class_type": "UNETLoader", "inputs": {"unet_name": "minimax_h3_fl2va_pruned_w6a8.safetensors", "weight_dtype": "default"}},
        "13": {"class_type": "CLIPLoader", "inputs": {"clip_name": CLIP, "type": "minimax", "device": "default"}},
        "11": {"class_type": "VAELoader", "inputs": {"vae_name": VVAE}},
        "24": {"class_type": "VAELoader", "inputs": {"vae_name": AVAE}},
        "104": {"class_type": "MiniMaxH3ImageToVideo", "inputs": {"clip": ["13", 0], "vae": ["11", 0], "prompt": prompt, "width": width, "height": height, "length": frames_for(seconds)}},
        "15": {"class_type": "RandomNoise", "inputs": {"noise_seed": s or seed()}},
        "17": {"class_type": "KSamplerSelect", "inputs": {"sampler_name": "res_multistep"}},
        "9": {"class_type": "BasicScheduler", "inputs": {"model": ["M", 0], "scheduler": "simple", "steps": steps, "denoise": 1.0}},
        "16": {"class_type": "BasicGuider", "inputs": {"model": ["M", 0], "conditioning": ["104", 0]}},
        "14": {"class_type": "SamplerCustomAdvanced", "inputs": {"noise": ["15", 0], "guider": ["16", 0], "sampler": ["17", 0], "sigmas": ["9", 0], "latent_image": ["104", 1]}},
        "10": {"class_type": "VAEDecode", "inputs": {"samples": ["14", 0], "vae": ["11", 0]}},
        "23": {"class_type": "VAEDecodeAudio", "inputs": {"samples": ["14", 0], "vae": ["24", 0]}},
        "91": {"class_type": "CreateVideo", "inputs": {"images": ["10", 0], "audio": ["23", 0], "fps": 24.0}},
        "92": {"class_type": "SaveVideo", "inputs": {"video": ["91", 0], "filename_prefix": "tsh/vid", "format": "auto", "codec": "auto"}},
    }
    if turbo:
        g["121"] = {"class_type": "LoraLoaderModelOnly", "inputs": {"model": ["6", 0], "lora_name": "minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors", "strength_model": 1.0}}
        m = "121"
    else:
        m = "6"
    for k in ("9", "16"):
        g[k]["inputs"]["model"] = [m, 0]
    if first:
        g["fi"] = {"class_type": "LoadImage", "inputs": {"image": first}}
        g["104"]["inputs"]["first_frame"] = ["fi", 0]
    if last:
        g["la"] = {"class_type": "LoadImage", "inputs": {"image": last}}
        g["104"]["inputs"]["last_frame"] = ["la", 0]
    return g


def r2v_graph(prompt: str, width: int, height: int, seconds: float, images: list[str] | tuple = (), audios: list[str] | tuple = (),
              s: int | None = None, turbo: bool = True, steps: int | None = None, ref_size: str = "match") -> dict:
    steps = steps or (4 if turbo else 20)
    g = {
        "6": {"class_type": "UNETLoader", "inputs": {"unet_name": "minimax_h3_ref2va_pruned_w6a8.safetensors", "weight_dtype": "default"}},
        "13": {"class_type": "CLIPLoader", "inputs": {"clip_name": CLIP, "type": "minimax", "device": "default"}},
        "11": {"class_type": "VAELoader", "inputs": {"vae_name": VVAE}},
        "24": {"class_type": "VAELoader", "inputs": {"vae_name": AVAE}},
        "104": {"class_type": "MiniMaxH3ReferenceToVideo", "inputs": {"clip": ["13", 0], "vae": ["11", 0], "audio_vae": ["24", 0], "prompt": prompt, "width": width, "height": height, "length": frames_for(seconds), "ref_image_size": ref_size}},
        "15": {"class_type": "RandomNoise", "inputs": {"noise_seed": s or seed()}},
        "17": {"class_type": "KSamplerSelect", "inputs": {"sampler_name": "res_multistep"}},
        "9": {"class_type": "BasicScheduler", "inputs": {"model": ["6", 0], "scheduler": "simple", "steps": steps, "denoise": 1.0}},
        "16": {"class_type": "BasicGuider", "inputs": {"model": ["6", 0], "conditioning": ["104", 0]}},
        "14": {"class_type": "SamplerCustomAdvanced", "inputs": {"noise": ["15", 0], "guider": ["16", 0], "sampler": ["17", 0], "sigmas": ["9", 0], "latent_image": ["104", 1]}},
        "10": {"class_type": "VAEDecode", "inputs": {"samples": ["14", 0], "vae": ["11", 0]}},
        "23": {"class_type": "VAEDecodeAudio", "inputs": {"samples": ["14", 0], "vae": ["24", 0]}},
        "91": {"class_type": "CreateVideo", "inputs": {"images": ["10", 0], "audio": ["23", 0], "fps": 24.0}},
        "92": {"class_type": "SaveVideo", "inputs": {"video": ["91", 0], "filename_prefix": "tsh/r2v", "format": "auto", "codec": "auto"}},
    }
    if turbo:
        g["121"] = {"class_type": "LoraLoaderModelOnly", "inputs": {"model": ["6", 0], "lora_name": "minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors", "strength_model": 1.0}}
        for k in ("9", "16"):
            g[k]["inputs"]["model"] = ["121", 0]
    for i, im in enumerate(images):
        g[f"ri{i}"] = {"class_type": "LoadImage", "inputs": {"image": im}}
        g["104"]["inputs"][f"ref_images.ref_image_{i}"] = [f"ri{i}", 0]
    for i, au in enumerate(audios):
        g[f"ra{i}"] = {"class_type": "LoadAudio", "inputs": {"audio": au}}
        g["104"]["inputs"][f"ref_audios.ref_audio_{i}"] = [f"ra{i}", 0]
    return g
