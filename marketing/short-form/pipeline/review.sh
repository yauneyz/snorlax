#!/usr/bin/env bash
# review.sh clip.mp4 [n] -> writes an n-frame contact sheet and prints its path.
set -e
f="$1"; n="${2:-6}"
dir="${REVIEW_DIR:-${TSH_WORK:-$HOME/Games/VideoAI/projects/talysman-shorts}/review}"; mkdir -p "$dir"
out="$dir/$(basename "${f%.*}")_sheet.jpg"
d=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$f")
ffmpeg -loglevel error -y -i "$f" -vf "fps=$(python3 -c "print($n/$d)"),scale=-2:400,tile=${n}x1" -frames:v 1 "$out"
echo "$out"
