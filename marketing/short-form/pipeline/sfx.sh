#!/usr/bin/env bash
# sfx.sh <out.wav> — the "satisfying click" used when a feed disappears (video 07): a short
# filtered noise transient layered on a quick downward sine "pop". Pure ffmpeg, no samples.
set -e
ffmpeg -loglevel error -y \
  -f lavfi -i "anoisesrc=d=0.03:c=white:a=0.9" \
  -f lavfi -i "aevalsrc='0.9*sin(2*PI*(1400-9000*t)*t)*exp(-38*t)':d=0.18:s=48000" \
  -filter_complex "[0]highpass=f=2500,afade=t=out:st=0:d=0.03,volume=0.8[n];[1]lowpass=f=4000[p];[n][p]amix=inputs=2:normalize=0,aformat=channel_layouts=stereo" \
  -ar 48000 "$1"
