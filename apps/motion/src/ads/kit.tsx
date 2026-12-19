/**
 * Building blocks for the 9:16 short-form ads (marketing/short-form/videos/<id>).
 *
 * Every ad is written in seconds on one timeline: <Shot> places a generated clip (published by
 * `make.py publish` to public/ads/<id>/), <Hook> is TikTok's native on-screen text, <Captions>
 * are word-synced from the WhisperX words the pipeline writes next to each audio file.
 */
import React, { useEffect, useState } from 'react';
import { AbsoluteFill, Audio, Img, OffthreadVideo, Sequence, continueRender, delayRender, interpolate, staticFile, useCurrentFrame } from 'remotion';
import { alpha, c } from '../theme';

export const AD_W = 1080;
export const AD_H = 1920;
export const AD_FPS = 30;
export const f = (seconds: number) => Math.round(seconds * AD_FPS);

// ── font ─────────────────────────────────────────────────────────────────────
let fontLoaded = false;
export const TIKTOK = '"TikTok Sans", "Space Grotesk Variable", sans-serif';
export function useAdFont() {
  const [handle] = useState(() => (fontLoaded ? null : delayRender('TikTok Sans')));
  useEffect(() => {
    if (!handle) return;
    const face = new FontFace('TikTok Sans', `url(${staticFile('ads/fonts/TikTokSans.ttf')})`, { weight: '300 900', stretch: '75% 125%' });
    face.load().then((loaded) => {
      document.fonts.add(loaded);
      fontLoaded = true;
      continueRender(handle);
    });
  }, [handle]);
}

/** EB Garamond (OFL, pipeline/fonts) for documentary-style titles and subtitles. */
export const SERIF = '"EB Garamond", Georgia, serif';
let serifLoaded = false;
export function useSerif() {
  const [handle] = useState(() => (serifLoaded ? null : delayRender('EB Garamond')));
  useEffect(() => {
    if (!handle) return;
    Promise.all([
      new FontFace('EB Garamond', `url(${staticFile('ads/fonts/EBGaramond.ttf')})`, { weight: '400 800' }).load(),
      new FontFace('EB Garamond', `url(${staticFile('ads/fonts/EBGaramond-Italic.ttf')})`, { weight: '400 800', style: 'italic' }).load(),
    ]).then((faces) => {
      faces.forEach((x) => document.fonts.add(x));
      serifLoaded = true;
      continueRender(handle);
    });
  }, [handle]);
}

export function Ad({ children }: { children: React.ReactNode }) {
  useAdFont();
  return <AbsoluteFill style={{ background: '#000', fontFamily: TIKTOK }}>{children}</AbsoluteFill>;
}

// ── time helpers ───────────────────────────────────────────────────────────────
export function At({ from, dur, children, layout = 'absolute-fill' }: { from: number; dur: number; children: React.ReactNode; layout?: 'absolute-fill' | 'none' }) {
  return (
    <Sequence from={f(from)} durationInFrames={Math.max(1, f(dur))} layout={layout}>
      {children}
    </Sequence>
  );
}

/** Seconds since the enclosing <At> started. */
export function useLocal(): number {
  return useCurrentFrame() / AD_FPS;
}

type Key = [number, number];
function keyed(t: number, keys: Key[] | undefined, fallback: number) {
  if (!keys || keys.length === 0) return fallback;
  if (keys.length === 1) return keys[0]![1];
  return interpolate(t, keys.map((k) => k[0]), keys.map((k) => k[1]), { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: (x) => 1 - Math.pow(1 - x, 3) });
}

/**
 * A published clip on the timeline. `trim` = seconds into the clip; `zoom` = [[localSec, scale]]
 * keyframes (punch-ins), centred on `origin` (fractions of the frame).
 */
export function Shot({
  ad,
  clip,
  from,
  dur,
  trim = 0,
  volume = 1,
  zoom,
  origin = [0.5, 0.5],
  rate = 1,
  style,
  shake = 0,
  fit = 'cover',
}: {
  ad: string;
  clip: string;
  from: number;
  dur: number;
  trim?: number;
  volume?: number | ((localSec: number) => number);
  zoom?: Key[];
  origin?: [number, number];
  rate?: number;
  style?: React.CSSProperties;
  /** Extra handheld wobble in px (for punch-ins on footage that is otherwise steady). */
  shake?: number;
  /** `contain` letterboxes a landscape source (screen inserts) instead of cropping it. */
  fit?: 'cover' | 'contain';
}) {
  return (
    <At from={from} dur={dur}>
      <ShotInner ad={ad} clip={clip} trim={trim} volume={volume} zoom={zoom} origin={origin} rate={rate} style={style} shake={shake} fit={fit} />
    </At>
  );
}

function ShotInner({ ad, clip, trim, volume, zoom, origin, rate, style, shake, fit }: { ad: string; clip: string; trim: number; volume: number | ((t: number) => number); zoom?: Key[]; origin: [number, number]; rate: number; style?: React.CSSProperties; shake: number; fit: 'cover' | 'contain' }) {
  const t = useLocal();
  const z = keyed(t, zoom, 1);
  const dx = shake ? Math.sin(t * 7.3) * shake + Math.sin(t * 13.1) * shake * 0.4 : 0;
  const dy = shake ? Math.cos(t * 6.1) * shake * 0.8 : 0;
  return (
    <AbsoluteFill style={{ overflow: 'hidden', ...style }}>
      <OffthreadVideo
        src={staticFile(`ads/${ad}/${clip}.mp4`)}
        startFrom={f(trim)}
        playbackRate={rate}
        volume={typeof volume === 'function' ? (fr: number) => volume(fr / AD_FPS) : volume}
        style={{ width: '100%', height: '100%', objectFit: fit, background: '#050607', transform: `translate(${dx}px, ${dy}px) scale(${z})`, transformOrigin: `${origin[0] * 100}% ${origin[1] * 100}%` }}
      />
    </AbsoluteFill>
  );
}

/** A still with a slow push (Ken Burns), for the rare beat that doesn't need motion. */
export function StillShot({ ad, still, from, dur, zoom = [[0, 1], [3, 1.08]] as Key[] }: { ad: string; still: string; from: number; dur: number; zoom?: Key[] }) {
  return (
    <At from={from} dur={dur}>
      <StillInner src={`ads/${ad}/${still}.png`} zoom={zoom} />
    </At>
  );
}
function StillInner({ src, zoom }: { src: string; zoom: Key[] }) {
  const t = useLocal();
  return (
    <AbsoluteFill style={{ overflow: 'hidden' }}>
      <Img src={staticFile(src)} style={{ width: '100%', height: '100%', objectFit: 'cover', transform: `scale(${keyed(t, zoom, 1)})` }} />
    </AbsoluteFill>
  );
}

export function Sound({ src, from, volume = 1, trim = 0, dur }: { src: string; from: number; volume?: number; trim?: number; dur?: number }) {
  return (
    <Sequence from={f(from)} durationInFrames={dur ? f(dur) : undefined} layout="none">
      <Audio src={staticFile(src)} volume={volume} startFrom={f(trim)} />
    </Sequence>
  );
}

// ── text ─────────────────────────────────────────────────────────────────────

/**
 * TikTok's native text. `box`: the white rounded background with black text (the in-app
 * "background" style, usual for POV hooks). `outline`: white with a heavy black stroke.
 */
export function Hook({
  text,
  from,
  dur,
  y = 0.2,
  size = 58,
  variant = 'box',
  width = 900,
  pop = true,
}: {
  text: string;
  from: number;
  dur: number;
  y?: number;
  size?: number;
  variant?: 'box' | 'outline' | 'dark';
  width?: number;
  pop?: boolean;
}) {
  return (
    <At from={from} dur={dur}>
      <HookInner text={text} y={y} size={size} variant={variant} width={width} pop={pop} />
    </At>
  );
}

function HookInner({ text, y, size, variant, width, pop }: { text: string; y: number; size: number; variant: 'box' | 'outline' | 'dark'; width: number; pop: boolean }) {
  const t = useLocal();
  const s = pop ? interpolate(t, [0, 0.12, 0.2], [0.85, 1.04, 1], { extrapolateRight: 'clamp' }) : 1;
  const lines = text.split('\n');
  return (
    <AbsoluteFill style={{ alignItems: 'center' }}>
      <div style={{ position: 'absolute', top: `${y * 100}%`, width, display: 'flex', flexDirection: 'column', alignItems: 'center', transform: `translateY(-50%) scale(${s})` }}>
        {variant === 'outline' ? (
          <div style={{ fontSize: size, fontWeight: 800, lineHeight: 1.18, color: '#fff', textAlign: 'center', WebkitTextStroke: `${size * 0.11}px #000`, paintOrder: 'stroke fill', textShadow: '0 3px 10px rgba(0,0,0,.35)' }}>{text}</div>
        ) : (
          <BoxLines lines={wrapLines(lines, size, width)} size={size} dark={variant === 'dark'} />
        )}
      </div>
    </AbsoluteFill>
  );
}

/** Break text into lines the way TikTok's text tool does: by width, each line its own pill. */
function wrapLines(lines: string[], size: number, width: number): string[] {
  const max = Math.floor((width - size) / (size * 0.53));
  const out: string[] = [];
  for (const line of lines) {
    let cur = '';
    for (const word of line.split(' ')) {
      if ((cur + ' ' + word).trim().length > max && cur) {
        out.push(cur);
        cur = word;
      } else cur = (cur + ' ' + word).trim();
    }
    out.push(cur);
  }
  return out;
}

function BoxLines({ lines, size, dark }: { lines: string[]; size: number; dark: boolean }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
      {lines.map((l, i) => (
        <span
          key={i}
          style={{
            background: dark ? alpha('#000000', 0.72) : '#fff',
            color: dark ? '#fff' : '#000',
            fontSize: size,
            fontWeight: 700,
            lineHeight: 1.25,
            padding: `${size * 0.1}px ${size * 0.32}px`,
            borderRadius: size * 0.28,
            marginTop: i === 0 ? 0 : -size * 0.08,
            textAlign: 'center',
            whiteSpace: 'nowrap',
          }}
        >
          {l}
        </span>
      ))}
    </div>
  );
}

type Word = { w: string; s: number | null; e: number | null };

/** ASR spellings of the product name (and friends) fixed in every caption. */
const ALWAYS_FIX: Record<string, string> = { talisman: 'Talysman', talysman: 'Talysman', talismans: 'Talysman' };

function useWords(src: string): Word[] | null {
  const [words, setWords] = useState<Word[] | null>(null);
  const [handle] = useState(() => delayRender(`words ${src}`));
  useEffect(() => {
    fetch(staticFile(src))
      .then((r) => r.json())
      .then((w: Word[]) => {
        setWords(w);
        continueRender(handle);
      })
      .catch(() => {
        setWords([]);
        continueRender(handle);
      });
  }, [src, handle]);
  return words;
}

/**
 * Word-synced captions for one audio source (a VO wav or a dialogue clip), placed at `from`
 * on the timeline, offset by `trim` (seconds cut from the start of the source).
 * Groups of up to `per` words; the spoken word pops.
 */
export function Captions({ src, from, dur, trim = 0, y = 0.68, per = 3, size = 64, fix }: { src: string; from: number; dur: number; trim?: number; y?: number; per?: number; size?: number; fix?: Record<string, string> }) {
  return (
    <At from={from} dur={dur}>
      <CaptionsInner src={src} trim={trim} y={y} per={per} size={size} fix={fix} />
    </At>
  );
}

function CaptionsInner({ src, trim, y, per, size, fix }: { src: string; trim: number; y: number; per: number; size: number; fix?: Record<string, string> }) {
  const words = useWords(src);
  const t = useLocal() + trim;
  if (!words) return null;
  const timed = fillTimes(words);
  // group into chunks, breaking after punctuation
  const groups: Word[][] = [];
  let cur: Word[] = [];
  for (const w of timed) {
    cur.push(w);
    if (cur.length >= per || /[.,!?—]$/.test(w.w)) {
      groups.push(cur);
      cur = [];
    }
  }
  if (cur.length) groups.push(cur);
  // a group shows from its first word until the next group starts — but never more than 0.7 s
  // after its own last word (so a muted murmur or a long pause doesn't leave stale text up)
  const g = groups.find((gr, i) => {
    const end = Math.min(groups[i + 1]?.[0]?.s ?? Infinity, gr[gr.length - 1]!.e! + 0.7);
    return t >= gr[0]!.s! - 0.05 && t < end - 0.05;
  });
  if (!g) return null;
  return (
    <AbsoluteFill style={{ alignItems: 'center' }}>
      <div style={{ position: 'absolute', top: `${y * 100}%`, width: 960, textAlign: 'center', transform: 'translateY(-50%)' }}>
        {g.map((w, i) => {
          const active = t >= w.s! && t < w.e! + 0.05;
          const core = w.w.replace(/[^A-Za-z']/g, '');
          const repl = { ...ALWAYS_FIX, ...fix }[core.toLowerCase()];
          const word = repl ? w.w.replace(core, repl) : w.w;
          return (
            <span
              key={i}
              style={{
                display: 'inline-block',
                margin: `0 ${size * 0.13}px`,
                fontSize: size,
                fontWeight: 850,
                color: active ? '#FFE14D' : '#fff',
                WebkitTextStroke: `${size * 0.1}px #000`,
                paintOrder: 'stroke fill',
                transform: `scale(${active ? 1.08 : 1})`,
                textShadow: '0 4px 12px rgba(0,0,0,.4)',
              }}
            >
              {word}
            </span>
          );
        })}
      </div>
    </AbsoluteFill>
  );
}

function fillTimes(words: Word[]): Word[] {
  const out = words.map((w) => ({ ...w }));
  for (let i = 0; i < out.length; i += 1) {
    if (out[i]!.s == null) out[i]!.s = i > 0 ? out[i - 1]!.e : 0;
    if (out[i]!.e == null) out[i]!.e = (out[i]!.s ?? 0) + 0.25;
  }
  return out;
}

/** A small attempt counter (video 04): "ATTEMPT #2" sticker top-left. */
export function Counter({ n, from, dur, label = 'ATTEMPT' }: { n: number; from: number; dur: number; label?: string }) {
  return (
    <At from={from} dur={dur}>
      <CounterInner n={n} label={label} />
    </At>
  );
}
function CounterInner({ n, label }: { n: number; label: string }) {
  const t = useLocal();
  const s = interpolate(t, [0, 0.1, 0.18], [0.6, 1.12, 1], { extrapolateRight: 'clamp' });
  return (
    <div style={{ position: 'absolute', top: 250, left: 60, transform: `scale(${s}) rotate(-4deg)`, transformOrigin: 'left center', background: c.danger, color: '#fff', fontWeight: 900, fontSize: 46, padding: '10px 26px', borderRadius: 16, boxShadow: '0 8px 30px rgba(0,0,0,.45)' }}>
      {label} #{n}
    </div>
  );
}

/** Label pill for split-screen halves. */
export function Label({ text, x, y, color = '#fff', bg = 'rgba(0,0,0,.7)' }: { text: string; x: number; y: number; color?: string; bg?: string }) {
  return (
    <div style={{ position: 'absolute', left: x, top: y, transform: 'translate(-50%, -50%)', background: bg, color, fontWeight: 800, fontSize: 44, padding: '10px 24px', borderRadius: 14, whiteSpace: 'nowrap' }}>{text}</div>
  );
}

/** Brand end card: logo, name, URL — used only where the reference video has one. */
export function EndCard({ from, dur, line, sub = 'talysman.app' }: { from: number; dur: number; line?: string; sub?: string }) {
  return (
    <At from={from} dur={dur}>
      <EndInner line={line} sub={sub} />
    </At>
  );
}
function EndInner({ line, sub }: { line?: string; sub: string }) {
  const t = useLocal();
  const o = interpolate(t, [0, 0.25], [0, 1], { extrapolateRight: 'clamp' });
  const y = interpolate(t, [0, 0.35], [30, 0], { extrapolateRight: 'clamp', easing: (x) => 1 - Math.pow(1 - x, 3) });
  return (
    <AbsoluteFill style={{ background: '#050607', alignItems: 'center', justifyContent: 'center', opacity: o }}>
      <div style={{ transform: `translateY(${y}px)`, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 34, padding: '0 80px' }}>
        <Img src={staticFile('extension/blocked-logo.svg')} style={{ width: 190, height: 190 }} />
        {line ? <div style={{ color: '#fff', fontSize: 72, fontWeight: 800, textAlign: 'center', lineHeight: 1.12 }}>{line}</div> : null}
        <div style={{ color: c.signal, fontSize: 56, fontWeight: 700, letterSpacing: 1 }}>{sub}</div>
      </div>
    </AbsoluteFill>
  );
}

/** Small persistent product tag at the end of a no-end-card video. */
export function Tag({ from, dur, text = 'talysman.app', y = 0.86 }: { from: number; dur: number; text?: string; y?: number }) {
  return (
    <At from={from} dur={dur}>
      <AbsoluteFill style={{ alignItems: 'center' }}>
        <div style={{ position: 'absolute', top: `${y * 100}%`, color: '#fff', fontSize: 40, fontWeight: 700, background: 'rgba(0,0,0,.55)', padding: '8px 22px', borderRadius: 12 }}>{text}</div>
      </AbsoluteFill>
    </At>
  );
}

/** Hard flash to white for a beat drop. */
export function Flash({ at, dur = 0.25 }: { at: number; dur?: number }) {
  return (
    <At from={at} dur={dur}>
      <FlashInner dur={dur} />
    </At>
  );
}
function FlashInner({ dur }: { dur: number }) {
  const t = useLocal();
  return <AbsoluteFill style={{ background: '#fff', opacity: interpolate(t, [0, dur], [0.85, 0], { extrapolateRight: 'clamp' }) }} />;
}
