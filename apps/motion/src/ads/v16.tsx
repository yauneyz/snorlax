/**
 * 16 — "The Reddit Ritual" (videos/16-the-reddit-ritual). A completely serious wildlife
 * documentary about the modern knowledge worker, cut from real phone footage (no generated
 * video). Hushed British narrator, filmed through a houseplant, a species label that leaves
 * before you finish reading it, a migration counter that never moves, the score cut dead on
 * "the same feeding ground", and a triumphant finale for the tool use.
 */
import React, { useEffect, useState } from 'react';
import { AbsoluteFill, Audio, Sequence, continueRender, delayRender, interpolate, random, staticFile, useCurrentFrame } from 'remotion';
import { Ad, At, SERIF, Shot, Sound, f, useLocal, useSerif } from './kit';

const AD = '16-the-reddit-ritual';

// ── timeline (seconds) ───────────────────────────────────────────────────────
// [clip, from, dur, trim, zoom keys, origin]
type K = [number, number][];
const SHOTS: [string, number, number, number, K?, [number, number]?][] = [
  ['establish', 0, 1.5, 0, [[0, 1.12], [1.5, 1.0]], [0.3, 0.5]], // through the leaves
  ['establish', 1.5, 4.5, 13.0, [[0, 1.0], [4.5, 1.18]], [0.45, 0.33]], // the specimen
  ['scroll', 6.0, 4.6, 3.0, [[0, 1.55], [4.6, 1.68]], [0.5, 0.12]], // the feeding ground (framed above the post images)
  ['migrate', 10.6, 5.5, 1.0, [[0, 1.0], [2.5, 1.0], [3.4, 1.55], [5.5, 1.62]], [0.32, 0.12]], // new tab, types reddit
  ['migrate', 16.1, 4.2, 6.5, [[0, 1.2], [0.3, 1.85], [4.2, 1.95]], [0.45, 0.08]], // the same feeding ground — crash zoom on the logo
  ['stare', 20.3, 4.4, 0.9, [[0, 1.15], [3.6, 1.6], [4.4, 1.62]], [0.5, 0.28]], // baffled scientists; he glances at us
  ['focus', 24.7, 2.5, 1.9, [[0, 1.1], [2.5, 1.25]], [0.5, 0.25]], // Talysman → Focused
  ['unplug', 27.2, 2.2, 0.2, [[0, 1.0], [2.2, 1.1]], [0.5, 0.4]], // pulls the key
  ['drawer', 29.4, 2.8, 0.2, [[0, 1.0], [2.8, 1.06]], [0.5, 0.4]], // into the drawer
  ['blocked', 32.2, 3.8, 0.4, [[0, 1.2], [3.8, 1.34]], [0.55, 0.9]], // reddit → block page (dialog lifted clear of the captions)
  ['ending', 36.0, 10.0, 1.0, [[0, 1.0], [10, 1.12]], [0.55, 0.4]], // finally working
];
export const V16_SECONDS = 46.0;

const VO: [string, number][] = [
  ['n1', 0.4],
  ['n2', 6.0],
  ['n3', 11.2],
  ['n4', 16.6],
  ['n5', 20.9],
  ['n6', 24.9],
  ['n7', 33.9],
  ['n8', 39.3],
  ['n9', 43.6],
];

const MUSIC_CUT = 16.6; // "Remarkably…" — the score stops dead
const TRIUMPH_AT = 24.7; // tool use

export function V16() {
  useSerif();
  return (
    <Ad>
      {SHOTS.map(([clip, from, dur, trim, zoom, origin], i) => (
        <Shot key={i} ad={AD} clip={clip} from={from} dur={dur} trim={trim} zoom={zoom} origin={origin ?? [0.5, 0.5]} volume={0.18} />
      ))}
      <Grade />

      {/* score + ambience */}
      <Bed src={`ads/${AD}/ambience.wav`} from={0} dur={V16_SECONDS} volume={(t) => 0.55 * fade(t, 0, 1.0, V16_SECONDS, 1.2)} />
      {/* the silence after "the same feeding ground": one distant bird */}
      <Sound src={`ads/${AD}/bird.wav`} from={20.15} volume={0.7} />
      <Bed src={`ads/${AD}/music_wonder.wav`} from={0} dur={MUSIC_CUT} volume={(t) => 0.42 * fade(t, 0, 1.5, MUSIC_CUT, 0.08) * swell(t)} />
      <Bed src={`ads/${AD}/music_triumph.wav`} from={TRIUMPH_AT} dur={V16_SECONDS - TRIUMPH_AT} volume={(t) => 0.4 * fade(t, 0, 0.3, V16_SECONDS - TRIUMPH_AT, 1.5) * duck(t + TRIUMPH_AT)} />

      {VO.map(([name, at], i) => (
        <React.Fragment key={name}>
          <Sound src={`ads/${AD}/${name}.wav`} from={at} />
          <DocCaption src={`ads/${AD}/${name}.words.json`} from={at} dur={(VO[i + 1]?.[1] ?? V16_SECONDS) - at} whisper={name === 'n9'} />
        </React.Fragment>
      ))}

      <TitleCard from={0.15} dur={2.6} />
      <SpeciesLabel from={1.8} dur={2.9} />
      <MigrationCounter from={11.0} dur={9.1} />
      <Stamp from={20.6} dur={4.0} lines={['FIELD NOTES · DAY 1,107', 'Reddit reopened: 47 times today']} />
      <EndTag from={43.0} dur={V16_SECONDS - 43.0} />
    </Ad>
  );
}

// ── audio helpers ────────────────────────────────────────────────────────────
function fade(t: number, a: number, fin: number, b: number, fout: number) {
  return Math.min(interpolate(t, [a, a + fin], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }), interpolate(t, [b - fout, b], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }));
}
/** The wonder cue swells into the reveal. */
function swell(t: number) {
  return interpolate(t, [0, 12.0, 15.3, MUSIC_CUT], [0.8, 0.85, 1.35, 1.35], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
}
/** Dip the triumphant cue under each narration line. */
function duck(t: number) {
  let g = 1;
  for (const [name, at] of VO) {
    if (at < TRIUMPH_AT) continue;
    const len = name === 'n9' ? 1.4 : 4.6;
    g = Math.min(g, 1 - 0.45 * fade(t, at - 0.2, 0.25, at + len, 0.4));
  }
  return g;
}

function Bed({ src, from, dur, volume, loop }: { src: string; from: number; dur: number; volume: (t: number) => number; loop?: boolean }) {
  return (
    <Sequence from={f(from)} durationInFrames={f(dur)} layout="none">
      <Audio src={staticFile(src)} loop={loop} volume={(fr) => volume(fr / 30)} />
    </Sequence>
  );
}

// ── look ─────────────────────────────────────────────────────────────────────
/** Documentary grade: warm lift, soft vignette, fine film grain. */
function Grade() {
  const frame = useCurrentFrame();
  const seed = Math.floor(random(`g${frame}`) * 1000);
  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      <AbsoluteFill style={{ background: 'rgba(255,190,120,0.06)', mixBlendMode: 'soft-light' }} />
      <AbsoluteFill style={{ background: 'radial-gradient(ellipse 75% 60% at 50% 48%, rgba(0,0,0,0) 55%, rgba(0,0,0,0.42) 100%)' }} />
      <svg width="100%" height="100%" style={{ position: 'absolute', opacity: 0.11, mixBlendMode: 'overlay' }}>
        <filter id="grain">
          <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed={seed} stitchTiles="stitch" />
          <feColorMatrix type="saturate" values="0" />
        </filter>
        <rect width="100%" height="100%" filter="url(#grain)" />
      </svg>
    </AbsoluteFill>
  );
}

function TopScrim({ opacity }: { opacity: number }) {
  return <AbsoluteFill style={{ opacity, background: 'linear-gradient(180deg, rgba(0,0,0,.55) 0%, rgba(0,0,0,.35) 28%, rgba(0,0,0,0) 45%)' }} />;
}

const SHADOW = '0 2px 4px rgba(0,0,0,.85), 0 0 18px rgba(0,0,0,.55)';

function inOut(t: number, dur: number, fin = 0.35, fout = 0.35) {
  return Math.min(interpolate(t, [0, fin], [0, 1], { extrapolateRight: 'clamp' }), interpolate(t, [dur - fout, dur], [1, 0], { extrapolateLeft: 'clamp' }));
}

// ── overlays ─────────────────────────────────────────────────────────────────
function TitleCard({ from, dur }: { from: number; dur: number }) {
  return (
    <At from={from} dur={dur}>
      <TitleInner dur={dur} />
    </At>
  );
}
function TitleInner({ dur }: { dur: number }) {
  const t = useLocal();
  const o = inOut(t, dur, 0.5, 0.6);
  return (
    <AbsoluteFill style={{ alignItems: 'center' }}>
      <TopScrim opacity={o} />
      <div style={{ position: 'absolute', top: 300, opacity: o, textAlign: 'center', color: '#fff', textShadow: SHADOW, fontFamily: SERIF }}>
        <div style={{ fontSize: 30, letterSpacing: 12, fontWeight: 500, opacity: 0.85 }}>PLANET DESK</div>
        <div style={{ width: 80, height: 1.5, background: 'rgba(255,255,255,.7)', margin: '18px auto' }} />
        <div style={{ fontSize: 74, fontWeight: 500, fontStyle: 'italic', letterSpacing: 1 }}>The Reddit Ritual</div>
      </div>
    </AbsoluteFill>
  );
}

function SpeciesLabel({ from, dur }: { from: number; dur: number }) {
  return (
    <At from={from} dur={dur}>
      <SpeciesInner dur={dur} />
    </At>
  );
}
function SpeciesInner({ dur }: { dur: number }) {
  const t = useLocal();
  const o = inOut(t, dur, 0.3, 0.25);
  const line = interpolate(t, [0, 0.45], [0, 1], { extrapolateRight: 'clamp', easing: (x) => 1 - Math.pow(1 - x, 3) });
  return (
    <div style={{ position: 'absolute', left: 80, top: 1080, opacity: o, color: '#fff', textShadow: SHADOW, fontFamily: SERIF }}>
      <div style={{ fontSize: 66, fontStyle: 'italic', fontWeight: 500, lineHeight: 1 }}>Homo procrastinatus</div>
      <div style={{ height: 2, width: 560 * line, background: 'rgba(255,255,255,.85)', margin: '16px 0 14px' }} />
      <div style={{ fontSize: 36, fontWeight: 500, letterSpacing: 1 }}>Male · 32 years old</div>
      <div style={{ fontSize: 36, fontWeight: 500, letterSpacing: 1, marginTop: 4 }}>
        Conservation status: <span style={{ color: '#FF8A7A' }}>Unproductive</span>
      </div>
    </div>
  );
}

/** "MIGRATION DISTANCE" — the digits churn as if measuring, and stay at 0.00 km. */
function MigrationCounter({ from, dur }: { from: number; dur: number }) {
  return (
    <At from={from} dur={dur}>
      <CounterInner dur={dur} />
    </At>
  );
}
function CounterInner({ dur }: { dur: number }) {
  const t = useLocal();
  const frame = useCurrentFrame();
  const o = inOut(t, dur, 0.3, 0.3);
  // flicker the last digit for a beat after it appears, then settle on 0.00 for good
  const churn = t > 0.4 && t < 1.4 && frame % 3 === 0 ? `0.0${Math.floor(random(`c${frame}`) * 3)}` : '0.00';
  return (
    <div style={{ position: 'absolute', left: 50, top: 1100, opacity: o, padding: '14px 24px', borderRadius: 14, background: 'rgba(0,0,0,.55)', color: '#fff', textShadow: SHADOW, fontFamily: '"JetBrains Mono Variable", "DejaVu Sans Mono", monospace' }}>
      <div style={{ fontSize: 27, letterSpacing: 5, opacity: 0.85 }}>MIGRATION DISTANCE</div>
      <div style={{ fontSize: 76, fontWeight: 600, marginTop: 4 }}>
        {churn}
        <span style={{ fontSize: 40, marginLeft: 12, opacity: 0.85 }}>km</span>
      </div>
    </div>
  );
}

/** Small researcher's field-note stamp. */
function Stamp({ from, dur, lines }: { from: number; dur: number; lines: string[] }) {
  return (
    <At from={from} dur={dur}>
      <StampInner dur={dur} lines={lines} />
    </At>
  );
}
function StampInner({ dur, lines }: { dur: number; lines: string[] }) {
  const t = useLocal();
  return (
    <div style={{ position: 'absolute', left: 50, top: 250, opacity: inOut(t, dur, 0.3, 0.3), padding: '14px 24px', borderRadius: 14, background: 'rgba(0,0,0,.55)', color: '#fff', textShadow: SHADOW, fontFamily: '"JetBrains Mono Variable", "DejaVu Sans Mono", monospace' }}>
      <div style={{ fontSize: 27, letterSpacing: 5, opacity: 0.85 }}>{lines[0]}</div>
      <div style={{ fontSize: 38, fontWeight: 600, marginTop: 8 }}>{lines[1]}</div>
    </div>
  );
}

function EndTag({ from, dur }: { from: number; dur: number }) {
  return (
    <At from={from} dur={dur}>
      <EndTagInner />
    </At>
  );
}
function EndTagInner() {
  const t = useLocal();
  const o = interpolate(t, [0, 0.6], [0, 1], { extrapolateRight: 'clamp' });
  return (
    <AbsoluteFill style={{ alignItems: 'center' }}>
      <TopScrim opacity={o} />
      <div style={{ position: 'absolute', top: 330, opacity: o, textAlign: 'center', color: '#fff', textShadow: SHADOW, fontFamily: SERIF }}>
        <div style={{ fontSize: 30, letterSpacing: 10, opacity: 0.85 }}>HABITAT MANAGED BY</div>
        <div style={{ fontSize: 88, fontWeight: 600, marginTop: 6 }}>talysman.app</div>
      </div>
    </AbsoluteFill>
  );
}

// ── documentary subtitles ────────────────────────────────────────────────────
type Word = { w: string; s: number | null; e: number | null };
function useWords(src: string): Word[] | null {
  const [words, setWords] = useState<Word[] | null>(null);
  const [handle] = useState(() => delayRender(`words ${src}`));
  useEffect(() => {
    fetch(staticFile(src))
      .then((r) => r.json())
      .then((w: Word[]) => setWords(w))
      .catch(() => setWords([]))
      .finally(() => continueRender(handle));
  }, [src, handle]);
  return words;
}

/**
 * The whole line as a classy documentary subtitle (serif, soft shadow), each word fading in as
 * it's spoken so it still reads like a short-form caption. Lines wrap at ~26 characters.
 */
function DocCaption({ src, from, dur, whisper }: { src: string; from: number; dur: number; whisper?: boolean }) {
  return (
    <At from={from} dur={dur}>
      <DocCaptionInner src={src} whisper={whisper} />
    </At>
  );
}
function DocCaptionInner({ src, whisper }: { src: string; whisper?: boolean }) {
  const words = useWords(src);
  const t = useLocal();
  if (!words || words.length === 0) return null;
  const timed = words.map((w, i) => ({ ...w, s: w.s ?? words[i - 1]?.e ?? 0, e: w.e ?? (w.s ?? 0) + 0.3 }));
  const end = timed[timed.length - 1]!.e + 0.9;
  if (t < timed[0]!.s - 0.1 || t > end) return null;
  const out = interpolate(t, [end - 0.3, end], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return (
    <AbsoluteFill style={{ alignItems: 'center' }}>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 1250, height: 360, opacity: out, background: 'linear-gradient(180deg, rgba(0,0,0,0) 0%, rgba(0,0,0,.68) 30%, rgba(0,0,0,.68) 70%, rgba(0,0,0,0) 100%)' }} />
      <div style={{ position: 'absolute', top: 1360, width: 900, textAlign: 'center', opacity: out, fontFamily: SERIF, color: '#fff', textShadow: SHADOW, fontSize: whisper ? 58 : 64, fontStyle: whisper ? 'italic' : 'normal', fontWeight: 500, lineHeight: 1.22 }}>
        {timed.map((w, i) => {
          const a = interpolate(t, [w.s - 0.08, w.s + 0.12], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
          return (
            <span key={i} style={{ opacity: a }}>
              {w.w.replace(/behavior/i, 'behaviour')}{' '}
            </span>
          );
        })}
      </div>
    </AbsoluteFill>
  );
}
