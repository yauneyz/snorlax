/**
 * 22 — "Procrastination is a math problem" (videos/22-procrastination-equation).
 * Built from the production kit in marketing/short-form/kits/procrastination_equation_production_kit_1:
 * hook → credibility → equation reveal → E, V, I, D (B-roll + inset equation with the term
 * highlighted) → turn (lamp on, punch-in, music drops) → four fixes over the illustrative meter →
 * payoff → end card. Faceless: the kit's to-camera lines A01–A03 are voiceover (v_cred, v_turn,
 * v_close) over B-roll (b21–b24). The kit's motion graphics are rebuilt here with its layout,
 * colours, stage values and meter formula (03_motion_graphics/render_graphics.py) so the term
 * highlights and value changes animate. The timeline follows the actual VO lengths (the kit's
 * own instruction when a take differs from its 60 s plan).
 */
import React from 'react';
import { AbsoluteFill, Audio, interpolate, Sequence, staticFile } from 'remotion';
import { Ad, At, Captions, Hook, Shot, Sound, useLocal } from './kit';

const AD = '22-procrastination-equation';

// Kit palette (04_postproduction/editing_and_delivery.md).
const WHITE = '#F5F5F5';
const BG = '#101010';
const GREEN = '#86EFAC';
const CORAL = '#FCA5A5';
const GREY = '#AAAAAA';

// ── timeline ─────────────────────────────────────────────────────────────────
// Beats that were the kit's to-camera lines: the VO line's length plus a little air.
const CRED = 6.6;
const TURN = 4.6;
const CLOSE = 3.4;
const TURN_HOOK = 1.9; // "You can change the equation" starts here in v_turn

const BEATS = {
  hook: 3.5,
  cred: CRED,
  reveal: 3.9,
  e: 5.8,
  v: 6.5,
  i: 5.9,
  d: 8.7,
  turn: TURN,
  fix: 10.0,
  next: 3.3,
  close: CLOSE,
  end: 2.4,
};
type Beat = keyof typeof BEATS;
const ORDER = Object.keys(BEATS) as Beat[];
const T = {} as Record<Beat, number>;
ORDER.reduce((acc, k) => ((T[k] = acc), acc + BEATS[k]), 0);
export const V22_SECONDS = Math.round((T.end + BEATS.end) * 30) / 30;

const COOL: React.CSSProperties = { filter: 'saturate(0.82) contrast(1.04) brightness(0.98)' };
const WARM: React.CSSProperties = { filter: 'saturate(1.08) sepia(0.07) brightness(1.03)' };

/** [clip, from, dur, trim, grade, zoom?] */
type S = [string, number, number, number, React.CSSProperties, [number, number][]?];
const split = (clips: string[], from: number, dur: number, grade: React.CSSProperties, trim = 0.3): S[] =>
  clips.map((c, i) => [c, from + (dur * i) / clips.length, dur / clips.length, trim, grade]);

const SHOTS: S[] = [
  ...split(['b01_scroll', 'b02_assignment', 'b03_stare'], T.hook, BEATS.hook, COOL, 0.4),
  ...split(['b21_shelf', 'b22_fraction'], T.cred, BEATS.cred, COOL, 0.2),
  ...split(['b04_difficult', 'b05_erase', 'b06_close'], T.e, BEATS.e, COOL),
  ...split(['b07_textbook', 'b08_yawn', 'b09_controller'], T.v, BEATS.v, COOL),
  ...split(['b10_notif', 'b11_reach', 'b12_scroll'], T.i, BEATS.i, COOL),
  ...split(['b13_calendar', 'b14_clock', 'b15_typing'], T.d, BEATS.d, COOL),
  ['b23_lamp', T.turn, BEATS.turn, 0, {}, [[0, 1.0], [BEATS.turn, 1.22]]], // the lamp clicks on; the kit's only punch-in
  ...split(['b16_checklist', 'b17_headphones', 'b18_drawer', 'b19_timer'], T.fix, BEATS.fix, WARM),
  ['b20_focused', T.next, BEATS.next, 0.3, WARM],
  ['b24_tick', T.close, BEATS.close, 0.3, WARM, [[0, 1.04], [BEATS.close, 1.08]]],
];

/** VO lines: [name, at]. */
const VO: [string, number][] = [
  ['v_hook', T.hook + 0.3],
  ['v_cred', T.cred + 0.2],
  ['v_reveal', T.reveal + 0.2],
  ['v_e', T.e + 0.25],
  ['v_v', T.v + 0.25],
  ['v_i', T.i + 0.25],
  ['v_d', T.d + 0.25],
  ['v_turn', T.turn + 0.2],
  ['v_s1', T.fix + 0.15],
  ['v_s2', T.fix + 2.65],
  ['v_s3', T.fix + 5.15],
  ['v_s4', T.fix + 7.65],
  ['v_next', T.next + 0.2],
  ['v_close', T.close + 0.15],
];

// ── the equation (kit coordinates: a 1080×1920 frame) ────────────────────────
const TERMS: { x: number; y: number; letter: string; name: string; color: string }[] = [
  { x: 310, y: 780, letter: 'E', name: 'Expectancy', color: GREEN },
  { x: 770, y: 780, letter: 'V', name: 'Value', color: GREEN },
  { x: 420, y: 1050, letter: 'I', name: 'Impulsiveness', color: CORAL },
  { x: 800, y: 1050, letter: 'D', name: 'Delay', color: CORAL },
];
// Kit stages and labels (illustrative values, not empirical scores).
const STAGES = [[3, 3, 8, 8], [8, 3, 8, 8], [8, 8, 8, 8], [8, 8, 2, 8], [8, 8, 2, 2]];
const LABELS = ['Start', 'Make it smaller', 'Make it enjoyable', 'Remove temptations', 'Reward yourself sooner'];
const score = (v: number[]) => Math.log1p((v[0]! * v[1]!) / (1 + v[2]! * v[3]!)) / Math.log(13.8);

function Txt({ x, y, size, color = WHITE, children, weight = 800, style }: { x: number; y: number; size: number; color?: string; children: React.ReactNode; weight?: number; style?: React.CSSProperties }) {
  return (
    <div style={{ position: 'absolute', left: x, top: y, transform: 'translate(-50%, -50%)', fontSize: size, fontWeight: weight, color, whiteSpace: 'nowrap', lineHeight: 1, ...style }}>{children}</div>
  );
}

const pop = (t: number) => interpolate(t, [0, 0.12, 0.22], [0.6, 1.1, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });

/**
 * The equation drawn in kit coordinates. `reveal` = seconds per letter appearance (undefined: all
 * shown); `highlight` = term index outlined; `values` replaces letters with numbers; `changedAt`
 * = local second the latest value changed (it pops).
 */
function Equation({ t, revealAt, highlight, values, changed, changedAt = -9, meter, label }: {
  t: number;
  revealAt?: number[];
  highlight?: number;
  values?: number[];
  changed?: number;
  changedAt?: number;
  meter?: number;
  label?: string;
}) {
  return (
    <div style={{ position: 'absolute', left: 0, top: 0, width: 1080, height: 1920 }}>
      <Txt x={540} y={290} size={34} color={GREY} style={{ letterSpacing: 2 }}>THE PROCRASTINATION EQUATION</Txt>
      <Txt x={540} y={520} size={84}>MOTIVATION</Txt>
      <Txt x={540} y={635} size={78}>=</Txt>
      <div style={{ position: 'absolute', left: 130, top: 907, width: 820, height: 6, background: WHITE, borderRadius: 3 }} />
      <Txt x={540} y={780} size={74}>×</Txt>
      <Txt x={200} y={1050} size={60}>1 +</Txt>
      <Txt x={610} y={1050} size={65}>×</Txt>
      {TERMS.map((term, j) => {
        const at = revealAt ? revealAt[j]! : -1;
        if (t < at) return null;
        const s = revealAt ? pop(t - at) : j === changed ? pop(t - changedAt) : 1;
        const hl = highlight === j;
        const ring = hl ? interpolate(t, [0, 0.3], [0, 1], { extrapolateRight: 'clamp' }) : 0;
        const pulse = hl ? 1 + 0.04 * Math.sin(t * 6) : 1;
        return (
          <React.Fragment key={term.letter}>
            {hl ? (
              <div style={{ position: 'absolute', left: term.x - 150, top: term.y - 95, width: 300, height: 250, border: `8px solid ${term.color}`, borderRadius: 36, opacity: ring, transform: `scale(${(0.8 + 0.2 * ring) * pulse})`, boxShadow: `0 0 40px ${term.color}66` }} />
            ) : null}
            <Txt x={term.x} y={term.y} size={105} color={term.color} style={{ transform: `translate(-50%, -50%) scale(${s})` }}>{values ? values[j] : term.letter}</Txt>
            <Txt x={term.x} y={term.y + 82} size={32} color={term.color} weight={700}>{term.name}</Txt>
          </React.Fragment>
        );
      })}
      {meter != null ? (
        <>
          <Txt x={540} y={1265} size={33} color={GREY} style={{ letterSpacing: 2 }}>ILLUSTRATIVE MOTIVATION</Txt>
          <div style={{ position: 'absolute', left: 140, top: 1320, width: 800, height: 40, borderRadius: 20, background: '#303030' }} />
          <div style={{ position: 'absolute', left: 140, top: 1320, width: Math.max(20, 800 * meter), height: 40, borderRadius: 20, background: GREEN }} />
          <Txt x={540} y={1430} size={44}>{label}</Txt>
        </>
      ) : null}
    </div>
  );
}

/** The equation as an inset card over footage: the kit frame cropped to [top, bottom], scaled. */
function Card({ children, top, bottom, scale, y = 225 }: { children: React.ReactNode; top: number; bottom: number; scale: number; y?: number }) {
  const t = useLocal();
  const o = interpolate(t, [0, 0.2], [0, 1], { extrapolateRight: 'clamp' });
  const w = 1000 * scale;
  return (
    <AbsoluteFill style={{ alignItems: 'center' }}>
      <div style={{ position: 'absolute', top: y, width: w, height: (bottom - top) * scale, overflow: 'hidden', borderRadius: 34, background: BG, opacity: o, boxShadow: '0 18px 50px rgba(0,0,0,.55)', transform: `scale(${interpolate(t, [0, 0.25], [0.94, 1], { extrapolateRight: 'clamp' })})` }}>
        <div style={{ position: 'absolute', left: -40 * scale, top: -top * scale, width: 1080, height: 1920, transform: `scale(${scale})`, transformOrigin: '0 0' }}>{children}</div>
      </div>
    </AbsoluteFill>
  );
}

function Reveal() {
  const t = useLocal();
  return (
    <AbsoluteFill style={{ background: BG, fontFamily: 'inherit' }}>
      <Equation t={t} revealAt={[0.45, 0.95, 1.45, 1.95]} />
    </AbsoluteFill>
  );
}

function TermInset({ j }: { j: number }) {
  const t = useLocal();
  return (
    <Card top={230} bottom={1180} scale={0.62}>
      <Equation t={t} highlight={j} />
    </Card>
  );
}

function Fixes() {
  const t = useLocal();
  const stage = Math.min(3, Math.floor(t / 2.5)); // 0..3 → kit stages 1..4
  const k = t - stage * 2.5;
  const q0 = Math.min(1, k / 0.6);
  const q = q0 * q0 * (3 - 2 * q0); // the kit's smoothstep
  const m = score(STAGES[stage]!) + (score(STAGES[stage + 1]!) - score(STAGES[stage]!)) * q;
  const changed = STAGES[stage + 1]!.findIndex((v, i) => v !== STAGES[stage]![i]);
  return (
    <Card top={230} bottom={1480} scale={0.6}>
      <Equation t={t} values={STAGES[stage + 1]} changed={changed} changedAt={stage * 2.5} highlight={changed} meter={m} label={LABELS[stage + 1]} />
    </Card>
  );
}

function EndCardKit() {
  const t = useLocal();
  const o = interpolate(t, [0, 0.25], [0, 1], { extrapolateRight: 'clamp' });
  return (
    <AbsoluteFill style={{ background: BG, opacity: o }}>
      <Txt x={540} y={290} size={34} color={GREY} style={{ letterSpacing: 2 }}>THE PROCRASTINATION EQUATION</Txt>
      <Txt x={540} y={800} size={83}>CHANGE THE</Txt>
      <Txt x={540} y={910} size={100} color={GREEN} style={{ transform: `translate(-50%, -50%) scale(${pop(t - 0.15)})` }}>EQUATION.</Txt>
      <Txt x={540} y={1080} size={30} color={GREY} weight={600}>Piers Steel • Temporal Motivation Theory</Txt>
      <Txt x={540} y={1380} size={38} color={WHITE} weight={700} style={{ opacity: 0.85 }}>talysman.app</Txt>
    </AbsoluteFill>
  );
}

/** Dark chip with the kit's term colours: "EXPECTANCY ↓ → MOTIVATION ↓". */
function Chip({ parts, y = 0.2 }: { parts: [string, string][]; y?: number }) {
  const t = useLocal();
  return (
    <AbsoluteFill style={{ alignItems: 'center' }}>
      <div style={{ position: 'absolute', top: `${y * 100}%`, transform: `translateY(-50%) scale(${pop(t)})`, background: 'rgba(16,16,16,.88)', padding: '18px 34px', borderRadius: 22, fontSize: 54, fontWeight: 850, whiteSpace: 'nowrap' }}>
        {parts.map(([s, c], i) => (
          <span key={i} style={{ color: c }}>{s}</span>
        ))}
      </div>
    </AbsoluteFill>
  );
}

function Title() {
  const t = useLocal();
  const o = interpolate(t, [0, 0.3], [0, 1], { extrapolateRight: 'clamp' });
  const x = interpolate(t, [0, 0.4], [-30, 0], { extrapolateRight: 'clamp', easing: (v) => 1 - Math.pow(1 - v, 3) });
  return (
    <div style={{ position: 'absolute', left: 100, top: 1150, opacity: o, transform: `translateX(${x}px)` }}>
      <div style={{ background: 'rgba(16,16,16,.85)', padding: '16px 28px', borderRadius: 18, borderLeft: `8px solid ${GREEN}` }}>
        <div style={{ color: WHITE, fontSize: 48, fontWeight: 850 }}>The Procrastination Equation</div>
        <div style={{ color: GREY, fontSize: 36, fontWeight: 700, marginTop: 6 }}>Piers Steel</div>
      </div>
    </div>
  );
}

// ── music: enters with the credibility line, ducked under voice, drops at the turn, rises into the fix ──────
function musicVolume(sec: number): number {
  const base = 0.2;
  const tIn = interpolate(sec, [T.cred, T.cred + 1.2], [0, base], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const drop = interpolate(sec, [T.turn - 0.15, T.turn + 0.1, T.fix - 0.4, T.fix], [1, 0, 0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const rise = interpolate(sec, [T.next, T.end], [1, 1.35], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const out = interpolate(sec, [V22_SECONDS - 0.8, V22_SECONDS], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return tIn * drop * rise * out;
}

export function V22() {
  const cap = (src: string, from: number, dur: number, trim = 0) => <Captions src={`ads/${AD}/${src}.words.json`} from={from} dur={dur} trim={trim} y={0.72} fix={{ steele: 'Steel' }} />;
  return (
    <Ad>
      {/* picture */}
      {SHOTS.map(([clip, from, dur, trim, grade, zoom]) => (
        <Shot key={clip} ad={AD} clip={clip} from={from} dur={dur} trim={trim} style={grade} zoom={zoom} origin={[0.5, 0.35]} volume={0.3} />
      ))}
      <At from={T.reveal} dur={BEATS.reveal}>
        <Reveal />
      </At>
      <At from={T.fix} dur={BEATS.fix}>
        <Fixes />
      </At>
      <At from={T.end} dur={BEATS.end}>
        <EndCardKit />
      </At>

      {/* the four terms: inset equation with the term outlined, then the effect chip */}
      {(['e', 'v', 'i'] as const).map((b, j) => (
        <React.Fragment key={b}>
          <At from={T[b]} dur={2.4}>
            <TermInset j={j} />
          </At>
          <At from={T[b] + 2.4} dur={BEATS[b] - 2.4}>
            <Chip parts={j < 2 ? [[`${['EXPECTANCY', 'VALUE'][j]} ↓`, GREEN], [' → ', WHITE], ['MOTIVATION ↓', WHITE]] : [['IMPULSIVENESS ↑', CORAL], [' → ', WHITE], ['MOTIVATION ↓', WHITE]]} />
          </At>
        </React.Fragment>
      ))}
      <At from={T.d} dur={2.4}>
        <TermInset j={3} />
      </At>
      <At from={T.d + 2.4} dur={(BEATS.d * 2) / 3 - 2.4}>
        <Chip parts={[['DUE IN 2 WEEKS', WHITE]]} />
      </At>
      <At from={T.d + (BEATS.d * 2) / 3} dur={BEATS.d / 3}>
        <Chip parts={[['DUE TONIGHT', CORAL]]} />
      </At>

      {/* text */}
      <Hook text="PROCRASTINATION = ?" from={T.hook} dur={BEATS.hook} y={0.2} size={68} />
      <At from={T.cred + 0.4} dur={BEATS.cred - 0.6}>
        <Title />
      </At>
      <Hook text="CHANGE THE EQUATION" from={T.turn + TURN_HOOK} dur={BEATS.turn - TURN_HOOK} y={0.2} size={66} />

      {/* voice + captions */}
      {VO.map(([name, at], i) => (
        <React.Fragment key={name}>
          <Sound src={`ads/${AD}/${name}.wav`} from={at} />
          {name === 'v_reveal' ? null : cap(name, at, Math.max(0.5, (VO[i + 1]?.[1] ?? T.end) - at))}
        </React.Fragment>
      ))}

      {/* music + sfx (kit: bass hit, clicks, descending tone, ping, ticking, rising cues, final hit) */}
      <Sequence from={0} layout="none">
        <Audio src={staticFile(`ads/${AD}/music.wav`)} volume={(fr) => musicVolume(fr / 30)} />
      </Sequence>
      <Sound src={`ads/${AD}/hit.wav`} from={0} volume={0.8} />
      {[0.45, 0.95, 1.45, 1.95].map((d) => (
        <Sound key={d} src={`ads/${AD}/click.wav`} from={T.reveal + d} volume={0.7} />
      ))}
      <Sound src={`ads/${AD}/down.wav`} from={T.e + 0.3} volume={0.45} />
      <Sound src={`ads/${AD}/click.wav`} from={T.v + 0.05} volume={0.6} />
      <Sound src={`ads/${AD}/ping.wav`} from={T.i + 1.0} volume={0.6} />
      {Array.from({ length: Math.floor(BEATS.d / 0.5) }, (_, k) => (
        <Sound key={k} src={`ads/${AD}/tick.wav`} from={T.d + k * 0.5} volume={0.22 + (0.2 * k) / (BEATS.d / 0.5)} />
      ))}
      {[0, 1, 2, 3].map((k) => (
        <Sound key={k} src={`ads/${AD}/rise.wav`} from={T.fix + k * 2.5 + 0.05} volume={0.4 + k * 0.08} />
      ))}
      <Sound src={`ads/${AD}/hit.wav`} from={T.end} volume={0.9} />
    </Ad>
  );
}
