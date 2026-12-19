# CHANGE THE EQUATION — GENERAL INSTRUCTIONS
Four standalone animated shorts, 60 seconds each. 1080×1920, 30 fps delivery. Same fictional protagonist Milo. Read this file before generating anything. Each episode contains its own timeline, prompts, voiceover, subtitles, graphics and render log. Animated inserts replace live-action B-roll.

## Creative bible / style lock
STYLE: Original 2D editorial cut-paper animation, matte warm ivory paper #F4E8D4, ink outlines #24333B, muted teal #367D79, coral #D96B55, ochre #E4B44C, subtle fixed paper grain, simple geometric silhouettes, limited animation, soft flat shadows, no gradients, no photorealism, no lettering.
CHARACTER: Milo, fictional young adult, warm medium-brown skin, round face, three short dark curls, dot eyes, small rounded nose, teal crewneck sweatshirt with one ochre chest stripe, charcoal trousers, ivory sneakers, compact rounded proportions; no accessories.
LOCATION: Same compact study room: oak desk at screen right, rounded teal chair, cream wall, coral lamp on left edge of desk, window upper left, one small plant, closed coral notebook, dark phone. Keep geography fixed.
Metaphors: mountains = expectancy; gray vs warm color = value; magnets = impulsiveness; distant flags = delay. Metaphors are imaginary cutaways, not changes to the room. Keep wardrobe, curl count, skin color, eye style, outline thickness and proportions stable. Milo faces right at desk. Use fixed camera or gentle push. Center key actions in x=100–880, y=250–1450 on 1080×1920; keep bottom free for captions.

## Generate and approve the reference pack FIRST
Use a reference-capable image model in ComfyUI (MiniMax H3 Image if available in your installed template library, or a compatible image model with reference conditioning). H3 video and H3 Image are distinct; do not load video weights into an image graph. Choose one still model and version. Generate 4–8 style trials with the style lock and same scene, then select one. Save full resolution PNG, workflow JSON and seed. Build these files in a shared asset location:
- STYLE_v01.png: finished frame of Milo at desk, warm daylight; no text.
- MILO_FRONT_v01.png: full body, neutral stance, plain ivory background, feet visible.
- MILO_34_v01.png: same character three-quarter facing right; condition on approved front image.
- MILO_SIDE_v01.png: profile facing right, same clothes and proportions.
- MILO_FACE_v01.png: close-up neutral face; crop from approved artwork if possible.
- MILO_EXP_v01.png: expression board, neutral, worried, bored, pleased; use approved face as reference, crop individual expressions for generation.
- ROOM_WIDE_v01.png: empty room master, desk orientation locked; ROOM_DESK_v01.png: close desk insert.
- PROPS_v01.png: phone, notebook, pencil, ochre mug, timer and flag; crop individual props when useful.
For each still use locked text plus 'Create [view], match the provided character and style references exactly, preserve outfit and palette, no text.' Start with 9:16 shot canvases (e.g. 768×1360 or nearest supported size). For IPAdapter choose weights compatible with the base model; optional pose/depth ControlNet must also match. Tune reference strength with a small sweep rather than assuming universal settings. Fix seed for comparisons; seeds alone do not lock identity. Inpaint inconsistent faces or regenerate from approved anchors. Approve contact sheet before video generation. Never use a multi-view sheet as an I2V first frame. The supplied STYLE_CONCEPT.svg is a basic palette/layout sketch, not approved AI character art.

## ComfyUI + MiniMax H3 setup
Official native guide: https://github.com/Comfy-Org/docs/blob/main/tutorials/video/minimax/minimax-h3-native.mdx
Official partner/API guide: https://github.com/comfy-org/docs/blob/main/tutorials/partner-nodes/minimax/minimax-h3.mdx
Model repository: https://huggingface.co/MiniMaxAI/MiniMax-H3
Official integration guide: https://design.minimax.io/tools/minimax-h3-comfyui
Update and restart ComfyUI; open Templates and search MiniMax H3. Native route: use official I2V/R2V template, follow its download links and exact loader paths (diffusion_models, text_encoders, vae, optional loras as specified). Start with low resolution and short duration; use compatible GPU or offloading. API route: use authenticated official partner nodes with sufficient credits; search MiniMax H3 Max: Image to Video or Reference to Video. API and local settings differ. Verify node/version, supported size, duration and frame rate before batch; save the official graph and export actual workflow JSON with each approved shot. No invented node graph is supplied. Do not place credentials in project files. Disable optional prompt enhancement initially to preserve style wording; compare with a test if desired. Verify model license and service terms for commercial use. Documentation checked Dec 10, 2026.

## Shot execution (repeat for every CSV row)
1. Generate shot keyframe using shot-specific still prompt + approved references. Inspect at full size; save EPxx_Sxx_KF_v01.png.
2. For I2V load approved single frame as first image. In native template use matching width/height and supported frame count; API select a supported duration at least requested source length. For FLF use approved start and end frames at matching aspect ratio. For R2V assign explicitly: Image 1 = identity, Image 2 = style, Image 3 = room/shot layout; use actual labels in chosen template. If only I2V available, bake identity into first frame. R2V helps identity but is no guarantee.
3. Paste motion prompt from prompts.jsonl. Generate two candidates initially; record model, workflow, seed if exposed, actual dimensions/duration, references and version. Source lengths 7–11 seconds for edited 5–9 second beats; round up to supported lengths, then trim. API guide lists 5–15 seconds for T2V; native settings vary. Do not ask AI to render captions, equation, UI text or precise numbers. One clear action per shot. Mute generated audio; record consistent narrator separately.
4. Compare final frame with keyframe and master. If drift: shorten motion, use static camera, FLF anchors, regenerate from master or cut to insert. Do not chain many generated end frames. If motion fails, use approved still with 2–4% editorial push-in. Save all approved shots and logs.
5. Assemble CSV timeline; graphics rows use supplied deterministic MP4s, not H3. Add captions in NLE. Trim to exact edit in/out, convert source frame rates to constant 30 fps. Upscale after approval and inspect paper edges. Avoid interpolation if it warps outlines.

## Editing and audio
Hook opens immediately on action; no intro bumper. Hard cuts, match cuts on pencil/desk, or 4-frame paper wipe between reality and imagination. Cut on narrative emphasis. Reuse two-note chime on endings. Keep captions above platform UI; two lines max, bold clean sans, dark outline on light background. SRT cues are beat-level starting points; split long cues into short phrases after recording. Record to cue boundaries, roughly 125–150 wpm; actual VO timing must be checked. One narrator, no lip sync. Instrumental music, duck under VO; working targets -14 to -16 LUFS integrated and ≤ -1 dBTP. License music/SFX. Export H.264 MP4, 1080×1920, 30 fps CFR, AAC 48 kHz; review on phone. Deliver clean + captioned master + SRT + source archive.

## Scientific guardrails
Teaching model M = (E × V)/(1 + I × D). E expectancy, V value, I sensitivity to delay/impulsiveness, D delay to reward. Removing distractions changes exposure to tempting alternatives, not necessarily underlying impulsiveness; show reducing effective pull of impulses, not measured trait change. Strategies are not guarantees; meter is illustrative, not diagnostic. Source: Piers Steel (2007), Psychological Bulletin 133(1), 65–94, https://pubmed.ncbi.nlm.nih.gov/17201571/ ; Steel & König (2006), Integrating Theories of Motivation; Piers Steel, The Procrastination Equation. Credit in description.

## Handoff gates
Producer approves style/scripts; art lead approves references/keyframes; AI operator saves workflow/metadata; editor records/times VO and cuts; reviewer checks equation, identity, captions, artifacts, audio, licenses and exports. Budget two candidates per narrative shot plus rerenders. The ZIP contains production materials and rendered teaching graphics, not generated narrative footage, recorded VO or tested executable ComfyUI graphs. Import official templates and run a pilot before production.

Series inventory: 27 narrative shots, 54 first-pass candidates, 9 graphic beats.
