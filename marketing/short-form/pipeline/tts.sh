#!/usr/bin/env bash
# Frees ComfyUI's VRAM, then runs tts.py inside the qwen-tts venv with the launcher's library path.
[[ "${TTS_DEVICE:-cuda}" == cpu ]] || curl -s -X POST http://127.0.0.1:8188/free -H 'Content-Type: application/json' -d '{"unload_models":true,"free_memory":true}' >/dev/null || true
eval "$(grep -o 'export LD_LIBRARY_PATH=[^ ]*' "$(readlink -f "$(command -v video-ai-qwen-tts)")" | head -1)"
root=$HOME/Games/VideoAI
export HF_HOME=$root/cache/huggingface HUGGINGFACE_HUB_CACHE=$root/cache/huggingface/hub TORCH_HOME=$root/cache/torch TMPDIR=$root/tmp/qwen-tts
mkdir -p "$TMPDIR"
exec "$root/envs/qwen-tts/current/bin/python" "$(dirname "$0")/tts.py" "$@"
