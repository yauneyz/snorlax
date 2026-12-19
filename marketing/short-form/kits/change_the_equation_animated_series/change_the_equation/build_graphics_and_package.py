from pathlib import Path
import csv, json, zipfile, subprocess
from PIL import Image,ImageDraw,ImageFont
R=Path(__file__).resolve().parent
style='Original 2D editorial cut-paper animation, matte warm ivory paper #F4E8D4, ink outlines #24333B, muted teal #367D79, coral #D96B55, ochre #E4B44C, subtle fixed paper grain, simple geometric silhouettes, limited animation, soft flat shadows, no gradients, no photorealism, no lettering.'
char='Milo, fictional young adult, warm medium-brown skin, round face, three short dark curls, dot eyes, small rounded nose, teal crewneck sweatshirt with one ochre chest stripe, charcoal trousers, ivory sneakers, compact rounded proportions; no accessories.'
room='Same compact study room: oak desk at screen right, rounded teal chair, cream wall, coral lamp on left edge of desk, window upper left, one small plant, closed coral notebook, dark phone. Keep geography fixed.'
episodes=[
('01_expectancy','The Mountain','Expectancy','E','↑','Make the first step smaller',[
(0,5,'Milo has one assignment. So why does opening it feel like climbing a mountain?','Wide: Milo opens notebook; giant paper mountain rises behind desk.','Milo opens the coral notebook; paper mountain unfolds upward; slow push in.','paper rustle; low thump','Why can’t I start?'),
(5,11,'He imagines getting every answer wrong before he even writes one.','Close: pencil hovers; imagined red crosses float around head.','Pencil trembles slightly, Milo glances down; simple coral cross shapes drift in.','pencil tap','What if I fail?'),
(11,17,'That’s expectancy: how much you believe your effort can actually succeed.','Medium: Milo looks up at a tiny paper flag on mountain summit.','Milo looks from pencil to summit; fixed camera, small sigh.','soft chime','Expectancy = belief you can succeed'),
(17,23,'In the procrastination equation, lower expectancy means lower motivation.','Graphic: highlight E; meter falls.','GRAPHIC','low descending note','E ↓  Motivation ↓'),
(23,30,'So Milo stops trying to finish the entire assignment. He picks one question.','Overhead: Milo covers all but one question with a blank sheet.','Slide an ivory sheet over notebook leaving a single simple blank line visible.','paper slide','One question.'),
(30,37,'Then he makes it even easier: just write the first thing he knows.','Close: pencil makes one short mark; tiny stair unfolds from paper.','One simple pencil stroke; a single paper step unfolds, no legible text.','pencil scratch','Make success easier.'),
(37,45,'That small win gives him a reason to believe the next step is possible.','Wide: mountain becomes three manageable steps; Milo climbs one in imagined cutaway.','Milo takes one slow step onto low paper stair; keep silhouette unchanged.','gentle ascending notes','Small wins build confidence.'),
(45,54,'If a task feels impossible, shrink it until you can imagine succeeding. Then start there.','Medium: back at desk, Milo writes calmly and smiles.','Small steady pencil movement, relaxed shoulders, slight smile.','warm music lift','Try the smallest doable step.'),
(54,60,'Raise expectancy. Change the equation. Next up: why boring tasks are so hard.','End graphic with E highlighted and next episode teaser.','GRAPHIC','signature two-note chime','Part 1 / 4 • Expectancy')]),
('02_value','The Gray Task','Value','V','↑','Make the task worth doing',[
(0,5,'Milo can solve the assignment now. But he still doesn’t want to.','Wide: Milo stares at notebook, bored; colors around notebook fade.','Milo slumps, pencil rests on desk; slow push in.','clock tick','Why bother?'),
(5,11,'Meanwhile, making a little comic feels effortless. Same pencil. Different task.','Match cut: Milo draws playful doodles on loose paper, bright ochre accents.','Milo sketches a simple star shape and smiles; fixed camera.','bright pencil scratch','Same effort. Different value.'),
(11,17,'That’s value: how rewarding, interesting, or worthwhile something feels.','Medium: two paper thought bubbles, dull notebook and colorful comic.','Two icon bubbles float gently above Milo; no text.','soft pop','Value = how worthwhile it feels'),
(17,23,'When the value of a task drops, so does its pull on your motivation.','Graphic: V highlighted; meter falls.','GRAPHIC','descending tone','V ↓  Motivation ↓'),
(23,30,'Milo asks what finishing this actually gets him. A free evening to draw.','Imagined cutaway: Milo at desk drawing comic beside moonlit window.','Milo draws a star on paper; moon rises slightly outside window.','warm swell','Why does this matter to me?'),
(30,37,'He also makes the work itself a little nicer, with a favorite drink.','Close: Milo places ochre mug beside notebook.','Milo sets mug on clear desk corner; small steam curls.','mug clink','Make the process nicer.'),
(37,45,'The assignment hasn’t magically become fun. But now it feels more worth doing.','Medium: Milo sits upright and works; warm color returns to notebook area.','Milo straightens and makes two small pencil strokes.','music warms','More value. More pull.'),
(45,54,'For your next boring task, find a reason you care about, or make the process more pleasant.','Overhead: mug, notebook and small comic page neatly arranged.','Slow overhead push toward notebook; Milo hand turns one page.','page turn','Find a reason or add enjoyment.'),
(54,60,'Raise value. Change the equation. Next up: the power of distractions.','End graphic V highlighted.','GRAPHIC','signature chime','Part 2 / 4 • Value')]),
('03_impulsiveness','The Phone Magnet','Impulsiveness','I','↓','Make distractions harder to reach',[
(0,5,'Milo sits down to work. One notification later, his phone has won.','Wide: phone lights up; Milo turns away from notebook.','Phone emits small coral glow; Milo turns his head and reaches once.','notification ping','One notification later…'),
(5,11,'His assignment pays off later. His phone offers something interesting right now.','Close: phone and notebook as competing paper magnets.','Two illustrated magnets hover; phone magnet draws a small attention dot.','magnetic whoosh','Now vs. later'),
(11,17,'Impulsiveness is how strongly immediate rewards pull you away from delayed ones.','Medium: Milo follows floating phone icon with eyes.','Phone icon gently drifts; Milo tracks it with eyes only.','soft pop','Impulsiveness = sensitivity to immediate rewards'),
(17,23,'The more sensitive you are to that delay, the harder the future reward has to compete.','Graphic: I highlighted; meter falls.','GRAPHIC','descending tone','I ↑  Motivation ↓'),
(23,30,'Milo doesn’t try to win a staring contest with his phone. He puts it away.','Medium: Milo places phone in desk drawer.','Milo slides phone into drawer and closes drawer slowly.','drawer click','Remove the temptation.'),
(30,37,'He turns notifications off and leaves only the materials he needs within reach.','Close insert: phone screen darkens; match cut to clear desk.','Phone screen goes dark, then hold; no text or interface detail.','muted ping','Add friction to distractions.'),
(37,45,'He still wants to check his phone. But now acting on that impulse takes more effort.','Medium: Milo glances toward drawer, pauses, returns to notebook.','Milo glances at drawer, pauses, returns gaze to notebook.','tiny pause; pencil scratch','Make the better choice easier.'),
(45,54,'Try moving one distraction out of reach before you start. Change the environment, not just your intentions.','Wide: clear desk, Milo writing steadily.','Locked camera; subtle writing motion, relaxed posture.','music lift','Move one distraction away.'),
(54,60,'Reduce the pull of impulses. Change the equation. Next up: why deadlines work.','End graphic I highlighted.','GRAPHIC','signature chime','Part 3 / 4 • Impulsiveness')]),
('04_delay','The Faraway Flag','Delay','D','↓','Bring a meaningful reward closer',[
(0,5,'Milo has two weeks to finish. Somehow, that feels like forever.','Wide: calendar represented by long paper road; tiny flag far away.','Paper road unfolds toward distant ochre flag; Milo watches.','paper unfurl','Due in two weeks.'),
(5,11,'Then the deadline gets close, and suddenly the same assignment feels urgent.','Match cut: flag moves close; Milo jolts upright.','Flag slides closer along road; Milo straightens, no frantic movement.','clock tick accelerates','Due tomorrow.'),
(11,17,'That’s delay: the time between your effort and the reward you care about.','Medium: Milo points toward distant flag in imagined scene.','Milo points once toward flag; locked camera.','soft chime','Delay = time until reward'),
(17,23,'The farther away that reward feels, the less motivating it can be right now.','Graphic: D highlighted; meter falls.','GRAPHIC','descending tone','D ↑  Motivation ↓'),
(23,30,'Instead of waiting for panic, Milo makes a small finish line for today.','Overhead: one notebook section; small paper flag beside it.','Milo places tiny ochre flag next to notebook; no written text.','paper tap','Today’s mini finish line.'),
(30,37,'He works for ten minutes, then takes a short break to draw something he likes.','Close: ochre timer beside notebook; Milo writes.','Timer hand moves slightly; pencil makes one stroke; no legible digits.','timer click','10 minutes → short drawing break'),
(37,45,'Now there’s a reward nearby, instead of only one waiting at the end of two weeks.','Imagined road: close flag and distant flag both visible.','Milo reaches near flag and smiles; distant flag stays fixed.','gentle bell','Bring the payoff closer.'),
(45,54,'Make success feel possible, make work worthwhile, limit distractions, and bring rewards closer.','Graphic recap: all four variables highlight sequentially.','GRAPHIC','four soft clicks','E ↑  V ↑  I ↓  D ↓'),
(54,60,'You don’t have to wait for motivation. Try changing one variable. Change the equation.','End graphic with all variables; series finale.','GRAPHIC','signature chime','Part 4 / 4 • Change the equation')])]
main=f'''# CHANGE THE EQUATION — GENERAL INSTRUCTIONS
Four standalone animated shorts, 60 seconds each. 1080×1920, 30 fps delivery. Same fictional protagonist Milo. Read this file before generating anything. Each episode contains its own timeline, prompts, voiceover, subtitles, graphics and render log. Animated inserts replace live-action B-roll.

## Creative bible / style lock
STYLE: {style}
CHARACTER: {char}
LOCATION: {room}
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
'''
(R/'GENERAL_INSTRUCTIONS.md').write_text(main)
(R/'STYLE_AND_CHARACTER_LOCK.txt').write_text(style+'\n\n'+char+'\n\n'+room)
(R/'STYLE_CONCEPT.svg').write_text('''<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920" viewBox="0 0 1080 1920"><rect width="1080" height="1920" fill="#F4E8D4"/><g stroke="#24333B" stroke-width="10" stroke-linejoin="round"><rect x="100" y="220" width="260" height="330" rx="16" fill="#B8D3CB"/><path d="M230 220V550M100 385H360"/><rect x="555" y="990" width="450" height="45" rx="15" fill="#C79965"/><path d="M590 1035V1470M970 1035V1470" stroke-width="25"/><rect x="660" y="930" width="180" height="55" rx="8" fill="#D96B55"/><path d="M915 985V835L965 790" fill="none"/><path d="M925 790H1005L1020 850H910Z" fill="#D96B55"/><rect x="300" y="1110" width="250" height="200" rx="50" fill="#367D79"/><path d="M425 1310V1480" stroke-width="25"/><path d="M385 1090L385 1275L530 1430L590 1430L510 1220L510 1090Z" fill="#24333B"/><rect x="520" y="1410" width="105" height="52" rx="25" fill="#F4E8D4"/><rect x="340" y="805" width="235" height="315" rx="80" fill="#367D79"/><path d="M350 930H565" stroke="#E4B44C" stroke-width="35"/><path d="M510 890Q560 975 670 960" fill="none" stroke="#367D79" stroke-width="65"/><circle cx="680" cy="960" r="26" fill="#A96C4D"/><circle cx="460" cy="690" r="132" fill="#A96C4D"/><path d="M350 635Q320 535 405 555Q430 500 474 550Q555 515 575 620" fill="#24333B"/><circle cx="488" cy="675" r="8" fill="#24333B"/><circle cx="540" cy="675" r="8" fill="#24333B"/><path d="M520 708q12 9 20 0M490 750q28 18 45 0" fill="none" stroke-width="6"/></g></svg>''')
font='/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
def graphic(letter,tag,number,stage):
 im=Image.new('RGB',(1080,1920),'#F4E8D4');d=ImageDraw.Draw(im)
 def t(x,y,s,size=50,c='#24333B'):d.text((x,y),s,font=ImageFont.truetype(font,size),fill=c,anchor='mm')
 t(540,300,'CHANGE THE EQUATION',48);t(540,410,f'PART {number} / 4',35);t(540,565,'MOTIVATION',75);t(540,650,'=',55)
 d.line((120,890,960,890),fill='#24333B',width=8)
 for x,y,l,word in [(300,760,'E','Expectancy'),(780,760,'V','Value'),(400,1010,'I','Impulsiveness'),(820,1010,'D','Delay')]:
  active=l==letter or letter=='ALL'; c='#367D79' if l in 'EV' else '#D96B55'
  if active:d.rounded_rectangle((x-75,y-70,x+75,y+70),radius=20,fill='#E4B44C')
  t(x,y,l,95,c if active else '#24333B');t(x,y+100,word,32)
 t(540,760,'×',55);t(180,1010,'1 +',55);t(610,1010,'×',55)
 t(540,1260,'ILLUSTRATIVE MOTIVATION',32);d.rounded_rectangle((160,1320,920,1380),radius=30,fill='#D9CDBA');d.rounded_rectangle((160,1320,160+int(760*stage),1380),radius=30,fill='#367D79')
 import textwrap
 for j,line in enumerate(textwrap.wrap(tag,30)):t(540,1480+j*65,line,44)
 return im

def tc(s):return f'00:{s//60:02d}:{s%60:02d},000'
for n,(folder,title,var,letter,arrow,action,beats) in enumerate(episodes,1):
 p=R/folder;p.mkdir(exist_ok=True)
 storyboard=[f'# Part {n}: {title} — {var}\n60 seconds | 9:16 | Animated storytelling\nObjective: {action}.\n']
 rows=[];prompts=[];logs=[];subs=[];vo=[]
 for j,(a,b,voice,visual,motion,sfx,caption) in enumerate(beats,1):
  sid=f'EP{n:02d}_S{j:02d}';g=motion=='GRAPHIC';dur=b-a; src=dur if g else dur+2
  asset=f'{sid}_graphic.mp4' if g else f'{sid}_approved.mp4'
  rows.append([sid,a,b,dur,src,'NLE graphic' if g else 'I2V (R2V/FLF fallback)',asset,voice,visual,caption,sfx])
  storyboard.append(f'## {a:02d}–{b:02d}s | {sid}\n**Narration:** {voice}\n\n**Animated B-roll / visual:** {visual}\n\n**Direction:** {motion if not g else "Import supplied graphic; hold caption readable."}\n\n**Overlay:** {caption}\n\n**Audio:** {sfx}\n')
  vo.append(f'{a:02d}–{b:02d}s  {voice}');subs.append(f'{j}\n{tc(a)} --> {tc(b)}\n{voice}\n')
  if not g:
   prompts.append(dict(shot_id=sid,edit_seconds=dur,requested_source_seconds=src,mode='I2V',references=['MILO_34_v01.png','STYLE_v01.png','ROOM_WIDE_v01.png'],still_prompt=f'{style} {char} {room} Shot: {visual} Preserve approved identity, layout, palette and wardrobe. Vertical 9:16, no text, no watermark.',motion_prompt=f'Animate the supplied first frame in the same original cut-paper style. {motion} Keep Milo’s exact face, three curls, teal sweatshirt and ochre stripe, room geometry and paper texture fixed. One continuous shot, no new characters, no captions, no speech, no music. Hold the final pose briefly.',fallback='Use approved still with subtle NLE push-in; for R2V assign Image 1 identity, Image 2 style, Image 3 layout.'))
   logs.append([sid,'','','','','','','','','pending'])
  else:
   start=0.75 if a==17 else .3;end=.28 if a==17 else .8; highlight='ALL' if n==4 and a>=45 else letter
   for k in range(2):graphic(highlight,caption,n,[start,end][k]).save(p/f'{sid}_frame{k}.png')
   subprocess.run(['ffmpeg','-y','-loglevel','error','-loop','1','-framerate','30','-i',str(p/f'{sid}_frame0.png'),'-loop','1','-framerate','30','-i',str(p/f'{sid}_frame1.png'),'-filter_complex_threads','2','-filter_complex',f'[0:v][1:v]xfade=transition=fade:duration=0.5:offset={dur/2-0.25},format=yuv420p','-t',str(dur),'-threads','2','-c:v','libx264','-preset','ultrafast','-crf','20','-an',str(p/asset)],check=True)
 (p/'storyboard.md').write_text('\n'.join(storyboard));(p/'voiceover.txt').write_text('\n'.join(vo));(p/'captions.srt').write_text('\n'.join(subs));(p/'prompts.jsonl').write_text('\n'.join(json.dumps(x,ensure_ascii=False) for x in prompts)+'\n')
 (p/'prompts_readable.md').write_text('\n\n'.join(f"## {x['shot_id']}\nReferences: {', '.join(x['references'])}\n\n**Still prompt:** {x['still_prompt']}\n\n**H3 motion prompt:** {x['motion_prompt']}\n\nSource: {x['requested_source_seconds']}s. {x['fallback']}" for x in prompts))
 for fn,head,data in [('timeline.csv',['shot_id','edit_in_s','edit_out_s','edit_duration_s','source_request_s','mode','asset','narration','visual','overlay','audio'],rows),('generation_log.csv',['shot_id','model_version','workflow_json','seed','reference_versions','resolution','actual_duration','candidate','approved_file','status'],logs)]:
  with (p/fn).open('w',newline='') as f:w=csv.writer(f);w.writerow(head);w.writerows(data)
 (p/'editor_notes.md').write_text(f'# {title}\nUse general instructions and timeline. Opening: immediate action. Graphic at 17s demonstrates {var.lower()}; ending highlights {letter} and next part. '+('Final recap graphic at 45s; add sequential E/V/I/D text highlights in NLE.' if n==4 else 'Keep visual solution clear and grounded in the room.')+'\nUse supplied graphic PNG pairs as editable layer references; MP4 uses a simple crossfade. Add captions separately, avoid duplicate overlay text. Record VO against cue lengths; check actual read.\nSocial caption: '+action+'. Which variable will you change today? #Procrastination #ChangeTheEquation\n')
count=sum(1 for e in episodes for b in e[-1] if b[4]!='GRAPHIC')
(R/'GENERAL_INSTRUCTIONS.md').open('a').write(f'\nSeries inventory: {count} narrative shots, {count*2} first-pass candidates, 9 graphic beats.\n')
import shutil
# source already in package
f=R/'build_graphics_and_package.py';s=f.read_text().replace("R=Path(__file__).resolve().parent","R=Path(__file__).resolve().parent").replace("# source already in package","# source already in package").replace("R.parent/'change_the_equation_animated_series.zip'","R.parent/'change_the_equation_animated_series.zip'");f.write_text(s)
z=R.parent/'change_the_equation_animated_series.zip'
with zipfile.ZipFile(z,'w',zipfile.ZIP_DEFLATED) as out:
 for f in sorted(R.rglob('*')):
  if f.is_file():out.write(f,Path('change_the_equation')/f.relative_to(R))
print(z,z.stat().st_size,count)
