#!/usr/bin/env bash
# queue.sh <video>... — run the GPU stages (stills, clips) for each video, one after another,
# so ComfyUI never thrashes between image and video models. Logs to $WORK/queue.log.
cd "$(dirname "$0")/.."
WORK="${TSH_WORK:-$HOME/Games/VideoAI/projects/talysman-shorts}"
for v in "$@"; do
  echo "=== $v $(date +%T)" >> "$WORK/queue.log"
  pipeline/py pipeline/make.py "$v" stills clips >> "$WORK/queue.log" 2>&1 || echo "!!! $v failed" >> "$WORK/queue.log"
done
echo "=== queue done $(date +%T)" >> "$WORK/queue.log"
