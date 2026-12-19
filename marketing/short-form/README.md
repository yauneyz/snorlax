# Short-form video ads (TikTok / YouTube Shorts / Reels)

Ten 9:16 ads for Talysman, each a structural clone of a proven viral short, made end to end
with the local AI stack in `~/nixos-config` (MiniMax H3 image + video, Qwen3-TTS, WhisperX,
ACE-Step) plus the real product UI rendered by Remotion. Everything that went into each video
— every prompt, seed, line of dialogue, voice line, caption and edit decision — is in that
video's folder, so any of them can be regenerated with a tweak.

```
marketing/short-form/
  README.md                 ← this file: the process, the tools, lessons learned
  pipeline/                 ← the scripts (spec → stills → clips → composites → audio → render)
  refs/refs.yaml            ← the shared cast and prop: hero, friend, USB key, voices
  videos/NN-slug/
    spec.yaml               ← every prompt / seed / line for that video (the source of truth)
    README.md               ← reference video, structure, shot list, how to tweak + post copy
    NN-slug.mp4             ← the final 1080×1920 upload file
    NN-slug-thumbnail.jpg   ← the YouTube Shorts thumbnail / TikTok cover (`make.py NN thumbnail`)
apps/motion/src/ads/        ← the edits (Remotion): screens.tsx, kit.tsx, vNN.tsx
~/Games/VideoAI/projects/talysman-shorts/   ← generated media (not in git)
```

## Quick start

```sh
systemctl --user start comfyui          # MiniMax H3 runs inside ComfyUI on the 4090
cd marketing/short-form
pipeline/py pipeline/make.py 03         # everything for video 03, skipping what's up to date
pipeline/py pipeline/make.py 03 render  # just re-render the edit
```

`make.py <video> [stage…] [--only id,id] [--force]` — stages, in order:

| Stage | What it does | Tool |
|---|---|---|
| `refs` | generate any missing shared reference (hero, usb, friend, voices) | H3 Image / Qwen3-TTS VoiceDesign |
| `stills` | first frames and scene references | MiniMax H3 Image (t2i, or edit with `refs`) |
| `screens` | the laptop-screen content: real Talysman UI states | Remotion (`ad-screen-*`) |
| `clips` | video + native audio | MiniMax H3 (i2v from a still, r2v from references) |
| `comp` | warp the screen render onto the green laptop screen | `pipeline/screencomp.py` (OpenCV) |
| `tts` | voiceover lines, cloned from the hero voice (or a preset speaker) | Qwen3-TTS |
| `publish` | conform clips to 1080×1920, copy audio, word timings for captions | ffmpeg, WhisperX |
| `render` | render the edit, normalise to −14 LUFS → `videos/<id>/<id>.mp4` | Remotion, ffmpeg |
| `thumbnail` | the cover still from the spec's `thumbnail:` → `videos/<id>/<id>-thumbnail.jpg` | Remotion (`ad-thumbnail`), ffmpeg |

Every generated file has a `<file>.spec.json` sidecar recording the exact settings and input
hashes that made it. A stage skips anything whose sidecar still matches, so **editing one
prompt or seed in a spec regenerates only that item and what depends on it.** `--force` ignores
the sidecars. Run several videos' GPU stages back to back with `pipeline/queue.sh 01 02 03`.

Other stages: `ambience` (procedural forest bed + bird calls from `ambience: {seconds, seed}`,
`pipeline/ambience.py`). `music` (ACE-Step instrumental bed from the spec's `music:`; needs the ace-step
service — `systemctl --user start ace-step`, which stops ComfyUI). TTS can run on the CPU while
ComfyUI owns the GPU: `TTS_DEVICE=cpu pipeline/py pipeline/make.py 04 tts`.
`pipeline/py pipeline/docs.py` regenerates every `PROMPTS.md` from the specs.

### spec.yaml reference

```yaml
id: 04-removable-off-button          # folder + public/ads/<id>/ + output file name
composition: ad-04-removable-off-button
post_caption: "…"
publish_screens: [keyback-off]       # screen renders copied for full-frame inserts (screen-<name>.mp4)
publish_stills: [ig1, …]             # stills copied for the edit (video 07)
comment: {user, text}                # video 10's comment sticker
stills:
  <id>: {prompt, seed, size: [1536, 2752], refs: [hero, usb, <other still>]}   # refs → edit mode
clips:
  <id>:
    mode: i2v | r2v
    first: <still> | "clip:<clip id>"   # i2v first frame (a clip's last frame for continuations)
    last: <still>                       # optional i2v last frame
    images: [living, hero], audios: [hero_voice]   # r2v references → <Picture N>, <Audio N>
    seconds: 4.5, seed: 4102, size: [704, 1280], publish_size: [1080, 1920]
    captions: true                      # word timings for captions (dialogue clips)
    screen: {src: <screen id>, offset: 0, fit: stretch|cover, focus: [x, y], start: s, end: s}
    prompt: >- …
tts:
  <id>: {voice: hero_voice, text}                  # clone of a refs.yaml voice
  <id>: {speaker: aiden, instruct, text}           # Qwen3-TTS preset speaker
music: {seconds, bpm, seed, prompt}               # or a map of named cues → <name>.wav
footage_dir: homemade/<name>/footage              # real footage instead of generated clips:
clips: {<id>: {footage: PXL_….mp4, trim: [start, end]}}   # trimmed + conformed by publish
thumbnail:                                        # the cover (props of apps/motion/src/ads/thumbnail.tsx)
  clip: <published clip id>, at: 5.3              # seconds into that clip — pick a face looking into the lens
  zoom: 1.3, origin: [0.5, 0.15]                  # optional punch-in
  style: doc | box                                # serif documentary title, or TikTok white pills
  kicker: …, title: …, sub: …, y: 0.6             # text block centre as a fraction of the height
audio_files: {music.wav: music.wav}               # files from <work>/<id>/audio/ for the edit
```

Screen ids are the `SCREENS` list in `apps/motion/src/ads/screens.tsx` (real app states,
block pages, a doc editor, a fictional video grid, Reddit with a fictional feed).

## How to tweak a video

1. Open `videos/<id>/spec.yaml`. Change a still prompt, a clip prompt, a seed (new take), a
   duration, a voice line, the hook text (in the edit), or the comment in video 10.
2. `pipeline/py pipeline/make.py <id>` — only the changed items regenerate.
3. Timing, text, captions, punch-ins and music live in `apps/motion/src/ads/v<NN>.tsx`.
   Preview interactively with `cd apps/motion && pnpm exec remotion studio src/index.ts`
   (compositions `ad-NN-…`), then `make.py <id> render`.
4. Review a clip quickly: `pipeline/review.sh clip.mp4` (contact sheet) and
   `pipeline/asr.sh clip.mp4` (what was actually said, with timestamps).

Every video gets a thumbnail: add a `thumbnail:` block to the spec and run
`make.py <id> thumbnail` after `publish` (it's the last stage, so a full `make.py <id>` makes it
too). Rules for a good one:
- **One readable idea, 3–5 words big** (the species name, the hook). Don't repeat the post title.
- **A face looking into the lens** or the single most absurd moment. Find the exact frame with a
  0.1 s strip (`ffmpeg -ss … -vf fps=10,tile=10x1`): motion blur kills a glance two frames later.
- **Text in the middle of the frame (y ≈ 12–62 %), never over the face.** Feeds crop the edges and
  the bottom is covered by the platform UI. Look at the jpg before you upload it.
- **No real people's photos or film stills** from screen recordings, and no small UI text as the message.
- Upload it as the Shorts thumbnail (YouTube app → edit → thumbnail) and as the TikTok cover image.

To make a **new** video in an existing format (e.g. "Where I put my USB key" episode 4), copy
the closest video folder, edit `spec.yaml` (new `id`, `composition`, prompts, seeds), copy its
`vNN.tsx` to a new file and register it in `apps/motion/src/ads/index.tsx`.

## The method

**Clone the structure, not the content.** Each reference video was reduced to its skeleton —
hook, beat order, escalation, payoff, length, camera grammar, whether it talks, whether it has an
end card — and the skeleton was kept exactly, with Talysman as the subject. Where the reference
has no end card, neither does ours (the post caption carries the name). See each video's
README for the reference link and what was kept.

**Real product, generated world.** Everything on a laptop screen is the real product: the
desktop app's own React renderer fed recorded service states (`RealApp`, `apps/motion/src/ui`),
and the browser extension's own block page. The world around it — rooms, hands, the hero, the
key — is generated. The two meet through a green screen:

1. Generate the shot's first frame with the laptop screen as *solid chroma green, all four
   corners visible*. MiniMax H3 Image follows this reliably.
2. Animate it with H3 i2v; say "the laptop screen stays a perfectly flat uniform solid bright
   green the entire time, unchanged". It does — the green survives handheld shake, typing and
   push-ins.
3. `screencomp.py` keys the green per frame, fits the screen quad (largest blob → convex hull →
   4 corners), smooths the corners over time (Savitzky–Golay), perspective-warps the Remotion
   render into it, keeps anything in front of the screen (hands) in front, despills the fringe
   and adds matching grain. The screen timeline starts at `screen.offset` seconds.

**Consistent cast.** One hero image, one friend image and one key image (`refs/refs.yaml`) are
passed as references everywhere they appear:

- Stills with the hero or the key use H3 Image *edit* with `refs: [hero]` and say "the man
  from `<Picture 1>` — same face, hair, stubble, hoodie". For two frames that must match (a
  cabinet closed and then open), make the second an edit of the first.
- Talking shots use H3 **r2v** with `images: [hero]` and `audios: [hero_voice]`: identity *and*
  voice are locked to the references. This is how the same guy, with the same voice, appears in
  videos 02, 08 and 10.
- Off-camera lines and voiceovers are Qwen3-TTS **clones** of `hero_voice.wav` (Base model), so
  narration matches the on-camera voice. The 05 narrator is deliberately a different preset
  voice (`aiden`) because the hero is the on-screen actor there.

**Audio establishes time.** H3 generates sound with the picture (footsteps, typing, a creak, a
sigh, the dialogue itself), so most shots need no sound design. Voiceover is laid on top;
captions are word-synced from WhisperX timings of the actual audio.

**Native-looking edit.** TikTok Sans (OFL, `pipeline/fonts`) in TikTok's own text styles: the
white pill for POV hooks, white-with-black-stroke for captions with the spoken word in yellow.
Hooks sit at ~14–20% height, clear of the platform UI; nothing important in the bottom ~15%.

## Toolchain (from ~/nixos-config)

| Need | Tool | Notes |
|---|---|---|
| Stills | MiniMax H3 Image W4A8 in ComfyUI | 6 steps, cfg 1, ~4 MP (1536×2752 for 9:16). 8–20 s each. Prompt enhancer off — write detailed prompts yourself. |
| Video + audio | MiniMax H3 (fl2va W6A8) i2v, turbo 8-step LoRA | 704×1280 (dims must be multiples of 32). 4 s ≈ 90–120 s, 6 s ≈ 190 s on the 4090. First and optional last frame. |
| Talking heads | MiniMax H3 ref2va (r2v), turbo 4-step | images as `<Picture N>`, audio refs as `<Audio N>`. 4–8 s ≈ 70–150 s. |
| Voice | Qwen3-TTS 1.7B: VoiceDesign (make a voice), Base (clone it), CustomVoice (presets) | `pipeline/tts.sh` frees ComfyUI's VRAM first. |
| Captions / QA | WhisperX (`video-ai-caption`) on CPU | runs while ComfyUI holds the GPU. |
| Music | ACE-Step 1.5 | its service conflicts with ComfyUI; run after the GPU queue. |
| Edit | Remotion (`apps/motion`) | 1080×1920 @ 30 fps; the ads reuse the real-UI components. |
| Python | `pipeline/py` | a Nix python with pillow/numpy/opencv/scipy/pyyaml, built once. |

The managed ComfyUI workflows (`video-ai/minimax-h3-*.json`) use subgraphs; `pipeline/comfy.py`
contains the same graphs flattened to API format (`image_graph`, `i2v_graph`, `r2v_graph`).

## Lessons learned (read before generating)

- **Dimensions**: H3 video needs width and height divisible by 32 (720 fails; use 704×1280).
  Clips are conformed to 1080×1920 at publish (lanczos + light unsharp).
- **Dialogue**: put the exact line in quotes and end with "He says only this one line; after
  it he stays silent." Without that, r2v improvises extra words. Always check with
  `pipeline/asr.sh`.
- **Burned-in text**: words like "TikTok" in a prompt can make H3 paint garbled fake subtitles
  over the frame (video 08's first take). Say "No on-screen text, no subtitles, no captions" —
  the edit adds the real captions.
- **Close-up laptops** sometimes come out with the screen taller than wide, or the laptop
  sideways. Pin "landscape orientation, keyboard at the bottom, screen wider than tall, the
  whole screen inside the frame with margin", or use `screen: {fit: cover}` to crop the UI to
  the plate instead of stretching it. `screencomp.py` warns when the quad is portrait.
- **Every** clip that shows the laptop — even passing through a pan — needs "the laptop screen
  stays a perfectly flat uniform solid bright green", or the model paints its own desktop.
- **Speech timing**: to put a line late in a clip, say so ("for the first four seconds he is
  completely silent … only after that does he say"). Mute stray murmurs in the edit with a
  volume function rather than regenerating.
- **r2v prompts** should describe the scene fully (it has no first frame); add a scene still as
  an extra `<Picture N>` when several clips must share a set (video 08).
- **Green screens**: ask for "perfectly flat, uniform, solid chroma-key green (#00FF00) … all
  four corners and the black bezel clearly visible". Avoid large green props near the laptop
  (plants) in shots that get composited.
- **Pairs of frames** (first/last): make the last frame an *edit* of the first, otherwise the
  model morphs between two different rooms.
- **Clip ends** occasionally grow an artifact in the last ~0.5 s — trim it in the edit rather
  than regenerating.
- **VRAM**: ComfyUI keeps H3 loaded (~23 GB). Run TTS/ACE-Step between GPU queues, not during.
  Whisper runs on CPU.
- **Order the queue** so image stills and video clips aren't interleaved needlessly; each
  model swap costs ~60 s.
- **Loudness**: final files are two-pass normalised to −14 LUFS / −1 dBTP.
- **Honesty**: every on-screen claim is real product behaviour (block page, Turn off refused
  without the key, closing the window/restarting doesn't end focus, only a paired drive
  unlocks, soft-block catalog defaults). The comment in video 10 is a sample and must be
  replaced by a real one before posting. Disclose AI-generated people where the platform
  requires it (TikTok: "AI-generated content" label; YouTube: "altered or synthetic content").

## The ten videos

Each folder: `NN-slug.mp4` (final), `spec.yaml`, `README.md` (structure + script), `PROMPTS.md`
(every prompt/seed/line), `UPLOAD.md` (titles, captions, hashtags, settings).

| # | Folder | Reference (views) | Length | Format |
|---|---|---|---|---|
| 1 | `01-bathroom-key` | Wayk — photograph your toilet (34.3M) | 15.4 s | POV, no dialogue |
| 2 | `02-regretting-yesterday-me` | Erly — regretting my alarm (15.8M) | 22.6 s | selfie vlog, dialogue |
| 3 | `03-key-in-the-car` | Stepsy — walk to unlock (13M) | 7.6 s | one shot + one sentence |
| 4 | `04-removable-off-button` | Alarmy — can't turn it off (9.1M) | 32.6 s | escalating demo + VO |
| 5 | `05-two-guys-same-deadline` | Unrot — two guys (4.2M) | 30.4 s | split screen + narrator |
| 6 | `06-off-your-chair` | Roast My Focus (2.8M) | 17.2 s | phone filming laptop |
| 7 | `07-delete-the-feed` | Meitu — before/after (11.1M) | 15.5 s | screen recording transformation |
| 8 | `08-my-friend-built-this` | Fitted — girlfriend intros founder (4.8M) | 31.9 s | two actors |
| 9 | `09-make-the-decision-once` | Nooka — doomscrolling (3.3M) | 39 s | educational VO + B-roll |
| 10 | `10-literally-why-i-built-this` | Scrub Daddy — comment → reveal (3.7M) | 15.8 s | comment reply + beat drop (**swap in a real comment before posting**) |

## Uploading (each video has its own `UPLOAD.md`)

Every video folder has an `UPLOAD.md` with a ready-to-paste title, description, hashtags,
caption, cover frame + cover text, pinned comment and the disclosure settings for YouTube
Shorts and TikTok (Reels can reuse the TikTok caption). The common rules they follow:

- **Search first.** Shorts and TikTok are search engines now. Put the phrase people actually type
  (*website blocker you can't turn off*, *block youtube*, *how to stop procrastinating*,
  *remove instagram feed*) in the YouTube **title** and in the **first line** of the description
  and the TikTok caption — that's what gets indexed and what shows before "more".
- **Hashtags:** 3–5 specific ones (#websiteblocker #procrastination #productivity …) rather
  than #fyp/#viral. YouTube: `#Shorts` + 3–4 in the description. Captions: TikTok allows ~4,000
  characters in-app (2,200 via API); keep the hook within the first ~100.
- **Links aren't clickable** in Shorts descriptions or TikTok captions: say "talysman.app" in the
  text/pinned comment and keep the link in the bio / channel links.
- **Disclosures** (required, and they don't reduce reach per both platforms):
  - YouTube → "Altered or synthetic content: **Yes**" (realistic AI people/scenes).
  - TikTok → **AI-generated content** toggle on; **Content disclosure → Your brand** on (you're
    promoting your own product).
- **Cover:** upload `<id>-thumbnail.jpg` (made by the `thumbnail` stage) as the Shorts thumbnail
  and the TikTok cover. For older videos that don't have one, pick the frame named in the kit. **Pinned comment:** every kit has one that invites replies — the replies
  feed video 10's comment-reply format and the "Where I put my USB key" series.
- Don't reuse the same title/description across uploads; post each video natively to each
  platform (no cross-platform watermarks).

Sources consulted for the platform fields (Dec 2026): YouTube's synthetic-content disclosure
announcement (blog.youtube), TikTok's AI-generated content labels (newsroom.tiktok.com), and
current Shorts/TikTok SEO write-ups (vidIQ, Search Engine Land on TikTok description limits).
Re-check the platforms' own help pages before relying on exact limits.

### Series: "Where I put my USB key"

Video 03 is built to be an episode format: one sentence, one continuous shot of the absurd
retrieval. New episode = copy `03-key-in-the-car`, change the still and clip prompts to the new
location (bathroom cabinet, downstairs, across the office, a box inside a box, a friend's
pocket, the bottom of the laundry basket, an oversized safe, the other side of the house, a
giant keychain), change the hook sentence in the edit, render.
