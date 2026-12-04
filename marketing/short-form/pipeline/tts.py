"""Batch Qwen3-TTS. Usage: tts.sh jobs.json
jobs.json: {"model": "custom"|"design"|"clone", "items": [{"out": "x.wav", "text": "...", "speaker": "Ryan", "instruct": "...", "ref_audio": "...", "ref_text": "..."}]}
"""
import json, sys, os
import torch, soundfile as sf
from qwen_tts import Qwen3TTSModel
M = {"custom": "Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice", "design": "Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign", "clone": "Qwen/Qwen3-TTS-12Hz-1.7B-Base"}
job = json.load(open(sys.argv[1]))
dev = os.environ.get("TTS_DEVICE", "cuda:0")
if dev == "cpu":
    torch.set_num_threads(int(os.environ.get("TTS_THREADS", "16")))
tts = Qwen3TTSModel.from_pretrained(M[job["model"]], device_map=dev, dtype=torch.bfloat16 if dev != "cpu" else torch.float32)
if job["model"] == "custom":
    print("speakers:", tts.get_supported_speakers())
for it in job["items"]:
    if os.path.exists(it["out"]) and not it.get("force"):
        continue
    os.makedirs(os.path.dirname(it["out"]) or ".", exist_ok=True)
    kw = dict(text=it["text"], language=it.get("language", "English"))
    if job["model"] == "custom":
        wavs, sr = tts.generate_custom_voice(speaker=it.get("speaker", "Ryan"), instruct=it.get("instruct", ""), **kw)
    elif job["model"] == "design":
        wavs, sr = tts.generate_voice_design(instruct=it["instruct"], **kw)
    else:
        wavs, sr = tts.generate_voice_clone(ref_audio=it["ref_audio"], ref_text=it["ref_text"], **kw)
    sf.write(it["out"], wavs[0], sr)
    print("wrote", it["out"], f"{len(wavs[0])/sr:.2f}s", flush=True)
