/**
 * "Change the Equation" — the four-part animated series (videos/23–26), built from the kit in
 * marketing/short-form/kits/change_the_equation_animated_series/change_the_equation.
 *
 * Each episode is nine beats in the kit's order: seven (part 4: six) cut-paper H3 shots of Milo,
 * the S04 graphic (the term highlighted, the illustrative meter falls), and the S09 end graphic
 * (term highlighted, meter rises, "Part n / 4"); part 4 also has the S08 recap (all four terms
 * highlight in turn). The graphics are the kit's layout and palette (build_graphics_and_package.py
 * `graphic()`), animated here instead of its crossfaded PNG pairs, and lifted 150 px so the
 * captions sit clear under them. Each beat lasts as long as its narration line plus a little air
 * (the kit: "record to cue boundaries … actual VO timing must be checked"). Overlays from the
 * kit's storyboard sit on a paper label at the top; captions at the bottom; paper wipes mark the
 * cuts into and out of imagined cutaways and graphics; generated clip audio is muted (kit).
 */
import React from 'react';
import { AbsoluteFill, Audio, interpolate, Sequence, staticFile } from 'remotion';
import { Ad, At, Captions, Shot, Sound, useLocal } from './kit';

// Kit palette (STYLE_AND_CHARACTER_LOCK.txt).
const PAPER = '#F4E8D4';
const INK = '#24333B';
const TEAL = '#367D79';
const CORAL = '#D96B55';
const OCHRE = '#E4B44C';
const TRACK = '#D9CDBA';

const KIT = [5, 6, 6, 6, 7, 7, 8, 9, 6]; // timeline.csv edit durations
const PAD = 0.75; // air after each narration line
const LEAD = 0.2; // narration starts this far into its beat

type Gfx = { kind: 'drop' } | { kind: 'end' } | { kind: 'recap' };
type Beat = {
  /** a clip id in the video (s01…), or a graphic */
  clip?: string;
  gfx?: Gfx;
  /** seconds of the generated clip (to slow it down a touch when the line runs longer) */
  len?: number;
  /** seconds to skip at the start of the clip */
  trim?: number;
  overlay?: string;
  /** imagined cutaway: paper wipe in and out */
  imagined?: boolean;
  /** slow push: [start, end] scale */
  push?: [number, number];
  origin?: [number, number];
  /** [file, offset from beat start, volume] */
  sfx?: [string, number, number][];
  /** seconds of the narration line (measured from the TTS take) */
  vo: number;
  /** minimum beat length */
  min?: number;
};

export type Episode = {
  ad: string;
  part: number;
  /** highlighted term: 0 E, 1 V, 2 I, 3 D, -1 all */
  term: number;
  drop: string;
  tag: string;
  next?: string;
  beats: Beat[];
};

const TERMS = [
  { x: 300, y: 760, letter: 'E', name: 'Expectancy', color: TEAL },
  { x: 780, y: 760, letter: 'V', name: 'Value', color: TEAL },
  { x: 400, y: 1010, letter: 'I', name: 'Impulsiveness', color: CORAL },
  { x: 820, y: 1010, letter: 'D', name: 'Delay', color: CORAL },
];
const LIFT = -150;

export function timeline(ep: Episode) {
  const starts: number[] = [];
  const lens: number[] = [];
  let acc = 0;
  ep.beats.forEach((b, i) => {
    // the kit's cue lengths less a second (our narrator reads faster than its 125–150 wpm plan);
    // the opening beat is cut tight to its line
    const d = Math.max(b.min ?? (i === 0 ? 0 : KIT[i]! - 1), LEAD + b.vo + PAD);
    starts.push(acc);
    lens.push(d);
    acc += d;
  });
  return { starts, lens, total: Math.round(acc * 30) / 30 };
}

function Txt({ x, y, size, color = INK, children, weight = 800, style }: { x: number; y: number; size: number; color?: string; children: React.ReactNode; weight?: number; style?: React.CSSProperties }) {
  return (
    <div style={{ position: 'absolute', left: x, top: y, transform: 'translate(-50%, -50%)', fontSize: size, fontWeight: weight, color, whiteSpace: 'nowrap', lineHeight: 1, ...style }}>{children}</div>
  );
}

const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;
const ease = (v: number) => v * v * (3 - 2 * v);
const pop = (t: number) => interpolate(t, [0, 0.12, 0.24], [0.5, 1.12, 1], clamp);

/** The kit's graphic (`graphic()`): title, part, MOTIVATION = (E × V) / (1 + I × D), meter, tag. */
function Equation({ t, part, lit, litAt, meter, tag }: { t: number; part: number; lit: boolean[]; litAt: number[]; meter: number; tag: React.ReactNode }) {
  return (
    <div style={{ position: 'absolute', left: 0, top: LIFT, width: 1080, height: 1920 }}>
      <Txt x={540} y={300} size={48}>CHANGE THE EQUATION</Txt>
      <Txt x={540} y={410} size={35}>PART {part} / 4</Txt>
      <Txt x={540} y={565} size={75}>MOTIVATION</Txt>
      <Txt x={540} y={650} size={55}>=</Txt>
      <div style={{ position: 'absolute', left: 120, top: 886, width: 840, height: 8, background: INK }} />
      <Txt x={540} y={760} size={55}>×</Txt>
      <Txt x={180} y={1010} size={55}>1 +</Txt>
      <Txt x={610} y={1010} size={55}>×</Txt>
      {TERMS.map((term, j) => {
        const on = lit[j] && t >= litAt[j]!;
        const k = on ? pop(t - litAt[j]!) : 1;
        return (
          <React.Fragment key={term.letter}>
            {on ? <div style={{ position: 'absolute', left: term.x - 75, top: term.y - 70, width: 150, height: 140, borderRadius: 20, background: OCHRE, transform: `scale(${k})`, boxShadow: '0 6px 0 rgba(36,51,59,.18)' }} /> : null}
            <Txt x={term.x} y={term.y} size={95} color={on ? term.color : INK} style={{ transform: `translate(-50%, -50%) scale(${k})` }}>{term.letter}</Txt>
            <Txt x={term.x} y={term.y + 100} size={32}>{term.name}</Txt>
          </React.Fragment>
        );
      })}
      <Txt x={540} y={1260} size={32}>ILLUSTRATIVE MOTIVATION</Txt>
      <div style={{ position: 'absolute', left: 160, top: 1320, width: 760, height: 60, borderRadius: 30, background: TRACK }} />
      <div style={{ position: 'absolute', left: 160, top: 1320, width: Math.max(60, 760 * meter), height: 60, borderRadius: 30, background: TEAL }} />
      <div style={{ position: 'absolute', left: 0, top: 1480, width: 1080, display: 'flex', justifyContent: 'center' }}>{tag}</div>
    </div>
  );
}

function Grain() {
  // a fixed, faint paper fibre texture (kit: "subtle fixed paper grain")
  return (
    <AbsoluteFill
      style={{
        opacity: 0.35,
        mixBlendMode: 'multiply',
        backgroundImage:
          'radial-gradient(rgba(36,51,59,.06) 1px, transparent 1.2px), radial-gradient(rgba(36,51,59,.04) 1px, transparent 1.4px)',
        backgroundSize: '7px 7px, 11px 13px',
        backgroundPosition: '0 0, 3px 5px',
      }}
    />
  );
}

function Graphic({ ep, gfx, dur }: { ep: Episode; gfx: Gfx; dur: number }) {
  const t = useLocal();
  const all = [true, true, true, true];
  const one = TERMS.map((_, j) => j === ep.term);
  if (gfx.kind === 'drop') {
    // S04: the term pops in its ochre box, then the meter falls 0.75 → 0.28 (kit values)
    const q = ease(interpolate(t, [0.9, 2.4], [0, 1], clamp));
    return (
      <AbsoluteFill style={{ background: PAPER }}>
        <Grain />
        <Equation t={t} part={ep.part} lit={one} litAt={[0.35, 0.35, 0.35, 0.35]} meter={0.75 - 0.47 * q} tag={<Tag t={t} at={1.2} text={ep.drop} />} />
      </AbsoluteFill>
    );
  }
  if (gfx.kind === 'recap') {
    // part 4, S08: E, V, I, D light up in turn; each step raises the meter (0.3 → 0.8)
    const at = recapAt(dur);
    const n = at.filter((a) => t >= a).length;
    const k = n === 0 ? 0 : ease(Math.min(1, (t - at[n - 1]!) / 0.5));
    const meter = 0.3 + 0.125 * (Math.max(0, n - 1) + k);
    const parts = ['E ↑', 'V ↑', 'I ↓', 'D ↓'];
    return (
      <AbsoluteFill style={{ background: PAPER }}>
        <Grain />
        <Equation
          t={t}
          part={ep.part}
          lit={all}
          litAt={at}
          meter={meter}
          tag={
            <div style={{ display: 'flex', gap: 46, fontSize: 44, fontWeight: 800, color: INK }}>
              {parts.map((p, j) => (
                <span key={p} style={{ opacity: t >= at[j]! ? 1 : 0.18, color: t >= at[j]! ? TERMS[j]!.color : INK }}>{p}</span>
              ))}
            </div>
          }
        />
      </AbsoluteFill>
    );
  }
  // S09: end graphic, meter rises 0.3 → 0.8, part tag, next-part teaser
  const q = ease(interpolate(t, [0.6, 2.0], [0, 1], clamp));
  const lit = ep.part === 4 ? all : one; // the finale lights every term (kit: S09 'ALL')
  return (
    <AbsoluteFill style={{ background: PAPER }}>
      <Grain />
      <Equation t={t} part={ep.part} lit={lit} litAt={[0.2, 0.2, 0.2, 0.2]} meter={0.3 + 0.5 * q} tag={<Tag t={t} at={0.9} text={ep.tag} />} />
      {ep.next ? <Txt x={540} y={1585} size={34} color={TEAL} weight={800} style={{ opacity: interpolate(t, [1.6, 2.0], [0, 1], clamp), letterSpacing: 1 }}>{`NEXT → ${ep.next}`}</Txt> : null}
      <Txt x={540} y={1640} size={30} color={INK} weight={700} style={{ opacity: 0.55 * interpolate(t, [1.0, 1.4], [0, 1], clamp) }}>talysman.app</Txt>
    </AbsoluteFill>
  );
}

function Tag({ t, at, text }: { t: number; at: number; text: string }) {
  const o = interpolate(t, [at, at + 0.25], [0, 1], clamp);
  return <div style={{ fontSize: 44, fontWeight: 800, color: INK, opacity: o, transform: `translateY(${(1 - o) * 14}px)` }}>{text}</div>;
}

/** The storyboard overlay: ink text on a cut-paper label at the top of the frame. */
function Overlay({ text, dur }: { text: string; dur: number }) {
  const t = useLocal();
  const i = interpolate(t, [0.15, 0.4], [0, 1], { ...clamp, easing: ease });
  const o = interpolate(t, [dur - 0.25, dur], [1, 0], clamp);
  const size = text.length > 30 ? 44 : 54;
  return (
    <AbsoluteFill style={{ alignItems: 'center' }}>
      <div
        style={{
          position: 'absolute',
          top: 150,
          maxWidth: 900,
          padding: '20px 34px 22px',
          background: PAPER,
          color: INK,
          fontSize: size,
          fontWeight: 850,
          lineHeight: 1.12,
          textAlign: 'center',
          border: `5px solid ${INK}`,
          borderRadius: 16,
          boxShadow: `7px 8px 0 rgba(36,51,59,.28)`,
          opacity: i * o,
          transform: `translateY(${(1 - i) * -30}px) rotate(${-1.2 + i * 0.4}deg)`,
        }}
      >
        {text}
      </div>
    </AbsoluteFill>
  );
}

/** A quick torn-paper wipe (kit: "4-frame paper wipe between reality and imagination"). */
const TORN = Array.from({ length: 33 }, (_, k) => `${[0, 22, 8, 30, 14, 4, 26, 12][k % 8]}px ${(k / 32) * 1920}px`).join(', ');
function Wipe() {
  const t = useLocal();
  const x = interpolate(t, [0, 0.3], [1100, -1300], clamp);
  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      <div style={{ position: 'absolute', top: 0, left: x, width: 1240, height: 1920, background: PAPER, clipPath: `polygon(${TORN}, 1240px 1920px, 1240px 0px)` }}>
        <Grain />
      </div>
    </AbsoluteFill>
  );
}

const recapAt = (dur: number) => {
  const step = Math.max(0.9, (dur - 1.2) / 4);
  return [0.3, 0.3 + step, 0.3 + 2 * step, 0.3 + 3 * step];
};

export function makeEpisode(ep: Episode) {
  const { starts, lens, total } = timeline(ep);
  const A = ep.ad;
  const last = ep.beats.length - 1;

  function musicVolume(sec: number) {
    const base = 0.14;
    const fadeIn = interpolate(sec, [0, 0.6], [0.4, 1], clamp);
    const lift = interpolate(sec, [starts[last - 1]!, starts[last - 1]! + 1.5], [1, 1.35], clamp);
    const out = interpolate(sec, [total - 1.2, total], [1, 0], clamp);
    return base * fadeIn * lift * out;
  }

  function Comp() {
    return (
      <Ad>
        {ep.beats.map((b, i) => {
          const from = starts[i]!;
          const dur = lens[i]!;
          if (b.gfx) {
            return (
              <At key={i} from={from} dur={dur}>
                <Graphic ep={ep} gfx={b.gfx} dur={dur} />
              </At>
            );
          }
          const len = b.len ?? 6;
          const trim = b.trim ?? 0;
          const rate = Math.min(1, Math.max(0.78, (len - trim - 0.15) / dur));
          return (
            <Shot key={i} ad={A} clip={b.clip!} from={from} dur={dur} trim={trim} rate={rate} volume={0} zoom={b.push ? [[0, b.push[0]], [dur, b.push[1]]] : undefined} origin={b.origin ?? [0.5, 0.45]} />
          );
        })}

        {/* paper wipes into/out of imagined cutaways and graphics */}
        {ep.beats.map((b, i) => {
          const prev = ep.beats[i - 1];
          const change = i > 0 && (!!b.imagined !== !!prev?.imagined || !!b.gfx !== !!prev?.gfx);
          return change ? (
            <At key={`w${i}`} from={starts[i]! - 0.15} dur={0.32}>
              <Wipe />
            </At>
          ) : null;
        })}

        {/* overlays */}
        {ep.beats.map((b, i) =>
          b.overlay ? (
            <At key={`o${i}`} from={starts[i]!} dur={lens[i]!}>
              <Overlay text={b.overlay} dur={lens[i]!} />
            </At>
          ) : null,
        )}

        {/* narration + captions */}
        {ep.beats.map((_, i) => {
          const n = `n0${i + 1}`;
          const at = starts[i]! + LEAD;
          return (
            <React.Fragment key={n}>
              <Sound src={`ads/${A}/${n}.wav`} from={at} />
              <Captions src={`ads/${A}/${n}.words.json`} from={at} dur={lens[i]! - LEAD} y={0.765} size={60} fix={{ meelo: 'Milo' }} />
            </React.Fragment>
          );
        })}

        {/* music bed (the series theme), ducked under the narration */}
        <Sequence from={0} layout="none">
          <Audio src={staticFile(`ads/${A}/music.wav`)} volume={(fr) => musicVolume(fr / 30)} />
        </Sequence>

        {/* kit SFX */}
        {ep.beats.flatMap((b, i) => (b.sfx ?? []).map(([s, off, vol], k) => <Sound key={`s${i}-${k}`} src={`ads/${A}/${s}.wav`} from={starts[i]! + off} volume={vol} />))}
        {ep.beats.map((b, i) => (b.gfx || b.imagined) && i > 0 ? <Sound key={`ws${i}`} src={`ads/${A}/slide.wav`} from={starts[i]! - 0.12} volume={0.22} /> : null)}
        {ep.beats.flatMap((b, i) => (b.gfx?.kind === 'recap' ? recapAt(lens[i]!).map((d, k) => <Sound key={`r${k}`} src={`ads/${A}/click.wav`} from={starts[i]! + d} volume={0.55} />) : []))}
        <Sound src={`ads/${A}/chime.wav`} from={starts[last]! + 0.15} volume={0.55} />
        <Sound src={`ads/${A}/chime.wav`} from={total - 1.6} volume={0.4} />
      </Ad>
    );
  }
  return { Comp, seconds: total };
}

// ── the four episodes ────────────────────────────────────────────────────────
// `vo` = measured narration lengths (s); `len` = generated clip lengths (s).

export const EP1 = makeEpisode({
  ad: '23-cte-expectancy',
  part: 1,
  term: 0,
  drop: 'E ↓  Motivation ↓',
  tag: 'Part 1 / 4 • Expectancy',
  next: 'PART 2 · VALUE',
  beats: [
    { clip: 's01', len: 6.58, overlay: 'Why can’t I start?', push: [1, 1.06], vo: 4.4, sfx: [['rustle', 0.1, 0.5], ['thump', 1.2, 0.6]] },
    { clip: 's02', len: 6.58, overlay: 'What if I fail?', vo: 3.6, sfx: [['tap', 0.6, 0.6], ['tap', 1.1, 0.45]] },
    { clip: 's03', len: 6.58, imagined: true, overlay: 'Expectancy = belief you can succeed', vo: 3.92, sfx: [['soft', 0.3, 0.45]] },
    { gfx: { kind: 'drop' }, vo: 4.88, sfx: [['pop', 0.35, 0.5], ['down', 1.0, 0.5]] },
    { clip: 's05', len: 7.29, overlay: 'One question.', vo: 4.48, sfx: [['slide', 0.4, 0.6]] },
    { clip: 's06', len: 7.29, overlay: 'Make success easier.', vo: 3.2, sfx: [['scratch', 0.5, 0.45], ['pop', 2.2, 0.35]] },
    { clip: 's07', len: 8.0, imagined: true, overlay: 'Small wins build confidence.', push: [1, 1.05], vo: 3.6, sfx: [['ascend', 0.4, 0.45]] },
    { clip: 's08', len: 8.0, overlay: 'Try the smallest doable step.', vo: 5.44, sfx: [['swell', 0.1, 0.4]] },
    { gfx: { kind: 'end' }, vo: 5.12, min: 5.5 },
  ],
});

export const EP2 = makeEpisode({
  ad: '24-cte-value',
  part: 2,
  term: 1,
  drop: 'V ↓  Motivation ↓',
  tag: 'Part 2 / 4 • Value',
  next: 'PART 3 · IMPULSIVENESS',
  beats: [
    { clip: 's01', len: 6.58, overlay: 'Why bother?', vo: 3.6, sfx: [['tick', 0.3, 0.4], ['tick', 1.3, 0.4], ['tick', 2.3, 0.4], ['tick', 3.3, 0.4]] },
    { clip: 's02', len: 6.58, overlay: 'Same effort. Different value.', vo: 4.96, sfx: [['scratch', 0.3, 0.5]] },
    { clip: 's03', len: 6.58, imagined: true, overlay: 'Value = how worthwhile it feels', vo: 4.32, sfx: [['pop', 0.4, 0.5], ['pop', 0.9, 0.45]] },
    { gfx: { kind: 'drop' }, vo: 4.0, sfx: [['pop', 0.35, 0.5], ['down', 1.0, 0.5]] },
    { clip: 's05', len: 7.29, trim: 0.9, imagined: true, overlay: 'Why does this matter to me?', push: [1, 1.05], vo: 4.4, sfx: [['swell', 0.2, 0.45]] },
    { clip: 's06', len: 7.29, overlay: 'Make the process nicer.', vo: 3.44, sfx: [['clink', 1.4, 0.55]] },
    { clip: 's07', len: 8.0, overlay: 'More value. More pull.', vo: 4.16, sfx: [['swell', 0.6, 0.35]] },
    { clip: 's08', len: 8.0, overlay: 'Find a reason or add enjoyment.', vo: 4.56, sfx: [['rustle', 1.0, 0.45]] },
    { gfx: { kind: 'end' }, vo: 4.4, min: 5.5 },
  ],
});

export const EP3 = makeEpisode({
  ad: '25-cte-impulsiveness',
  part: 3,
  term: 2,
  drop: 'I ↑  Motivation ↓',
  tag: 'Part 3 / 4 • Impulsiveness',
  next: 'PART 4 · DELAY',
  beats: [
    { clip: 's01', len: 6.58, overlay: 'One notification later…', vo: 4.72, sfx: [['ping', 1.0, 0.6]] },
    { clip: 's02', len: 6.58, imagined: true, overlay: 'Now vs. later', vo: 3.84, sfx: [['whoosh', 0.4, 0.55]] },
    { clip: 's03', len: 6.58, imagined: true, overlay: 'Impulsiveness = sensitivity to immediate rewards', vo: 4.8, sfx: [['pop', 0.4, 0.5]] },
    { gfx: { kind: 'drop' }, vo: 4.0, sfx: [['pop', 0.35, 0.5], ['down', 1.0, 0.5]] },
    { clip: 's05', len: 7.29, overlay: 'Remove the temptation.', vo: 3.92, sfx: [['click', 3.0, 0.6]] },
    { clip: 's06', len: 7.29, overlay: 'Add friction to distractions.', vo: 4.4, sfx: [['ping', 0.3, 0.2]] },
    { clip: 's07', len: 8.0, overlay: 'Make the better choice easier.', vo: 4.4, sfx: [['scratch', 2.6, 0.45]] },
    { clip: 's08', len: 8.0, overlay: 'Move one distraction away.', vo: 5.68, sfx: [['swell', 0.1, 0.4]] },
    { gfx: { kind: 'end' }, vo: 5.52, min: 5.5 },
  ],
});

export const EP4 = makeEpisode({
  ad: '26-cte-delay',
  part: 4,
  term: 3,
  drop: 'D ↑  Motivation ↓',
  tag: 'Part 4 / 4 • Change the equation',
  beats: [
    { clip: 's01', len: 6.58, imagined: true, overlay: 'Due in two weeks.', push: [1, 1.05], vo: 4.8, sfx: [['rustle', 0.1, 0.5]] },
    { clip: 's02', len: 6.58, overlay: 'Due tomorrow.', vo: 3.84, sfx: [0, 0.5, 0.9, 1.2, 1.45, 1.65, 1.82, 1.97, 2.1, 2.22, 2.33].map((d) => ['tick', d, 0.45] as [string, number, number]) },
    { clip: 's03', len: 6.58, imagined: true, overlay: 'Delay = time until reward', vo: 3.68, sfx: [['soft', 0.3, 0.45]] },
    { gfx: { kind: 'drop' }, vo: 3.84, sfx: [['pop', 0.35, 0.5], ['down', 1.0, 0.5]] },
    { clip: 's05', len: 7.29, overlay: 'Today’s mini finish line.', vo: 3.84, sfx: [['tap', 1.2, 0.6]] },
    { clip: 's06', len: 7.29, overlay: '10 minutes → short drawing break', vo: 3.68, sfx: [['click', 0.3, 0.55]] },
    { clip: 's07', len: 8.0, imagined: true, overlay: 'Bring the payoff closer.', push: [1, 1.05], vo: 4.8, sfx: [['bell', 1.5, 0.45]] },
    { gfx: { kind: 'recap' }, vo: 5.44 },
    { gfx: { kind: 'end' }, vo: 4.48, min: 5.5 },
  ],
});
