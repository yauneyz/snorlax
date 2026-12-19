#!/usr/bin/env bash
# asr.sh file... -> prints a timestamped transcript of each file (WhisperX on CPU, so it runs while ComfyUI holds the GPU).
WORK="${TSH_WORK:-$HOME/Games/VideoAI/projects/talysman-shorts}"; out="$WORK/asr"; mkdir -p "$out"
for f in "$@"; do
  video-ai-caption "$f" --model "${ASR_MODEL:-medium.en}" --language en --device cpu --compute_type int8 --output_dir "$out" --output_format json >/dev/null 2>&1
  b=$(basename "${f%.*}")
  echo "== $b: $(python3 -c "import json;d=json.load(open('$out/$b.json'));print(' | '.join(f\"[{s['start']:.1f}-{s['end']:.1f}] {s['text'].strip()}\" for s in d['segments']))")"
done
