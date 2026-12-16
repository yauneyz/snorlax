/**
 * 21 — "Studying for finals" (videos/21-studying-for-finals). Homemade talking head: Zac's real
 * phone takes, tightened with jump cuts that alternate wide / punched-in framing, word-synced
 * TikTok captions from hand-checked transcripts, a section chip per tip, and the real Talysman
 * B-roll from video 16 under the product explanation. No music (voice only); no end card.
 */
import React, { useEffect, useState } from 'react';
import { AbsoluteFill, Img, continueRender, delayRender, interpolate, staticFile, useCurrentFrame } from 'remotion';
import { Ad, At, Hook, Shot, Sound, useLocal } from './kit';
import { alpha } from '../theme';

const AD = '21-studying-for-finals';

// ── the cut ──────────────────────────────────────────────────────────────────
// [take, in, out, framing] — source seconds (snapped to the 30 fps grid, every cut in a pause;
// checked with 10 ms RMS). Framing: w = wide (slow drift), t = tight punch-in, p = slow push.
type Framing = 'w' | 't' | 'p';
const SEGMENTS: [string, number, number, Framing][] = [
  ['hook', 0.333, 4.3, 'w'], //        0  If you're supposed to be studying for finals right now, but somehow ended up watching this video,
  ['hook', 4.767, 5.6, 't'], //        1  this is for you.
  ['four', 0.1, 2.333, 'w'], //        2  Here are four steps to get yourself locked in.
  ['four', 2.4, 5.0, 't'], //          3  The last one sounds a little weird, but it's crazy effective.
  ['s1', 0.133, 1.9, 'p'], //          4  Step one, get specific.
  ['brain', 0.067, 2.733, 'w'], //     5  Your brain doesn't know what to do with "study for finals."
  ['vague', 0.5, 3.767, 't'], //       6  That's a vague, overwhelming task that's easy to put off.
  ['figure', 0.267, 3.933, 'w'], //    7  Figure out exactly what you need to know and how you're going to practice remembering it.
  ['figure', 4.167, 6.067, 't'], //    8  Personally, I love flashcards for this.
  ['s2', 0.067, 1.8, 'p'], //          9  Step two, get everything ready.
  ['ready', 0.067, 3.2, 'w'], //      10  Pull up your lecture notes, grab your flashcards, open your textbook.
  ['ready', 3.3, 6.333, 't'], //      11  Make it so there's nothing standing between you and getting started.
  ['s3', 0.1, 2.467, 'p'], //         12  Step three, protect yourself from distraction.
  ['brick', 0.033, 3.6, 't'], //      13  For your phone, I like using Brick. It blocks your most distracting apps
  ['brick', 3.7, 7.333, 'w'], //      14  and you can put it in another room so you have to physically get up to unblock it.
  ['phone', 0.133, 0.5, 't'], //      15  Or            (cut: a half-word "and")
  ['phone', 0.933, 3.067, 'w'], //    16  just put your phone in an entirely different room.
  ['laptop', 0.1, 3.467, 't'], //     17  But your laptop is trickier because you actually need it to study.
  ['talysman', 0.367, 4.067, 'w'], // 18  That's where Talysman comes in. It's basically Brick, but for your laptop.
  ['talysman', 4.3, 7.0, 't'], //     19  You pair a USB drive with your computer,
  ['talysman', 7.2, 9.033, 'w'], //   20  and then you can only turn off the blocker   (cut: "that's blocking … You can only unblock them")
  ['talysman', 15.3, 17.5, 't'], //   21  when the USB drive is plugged into your computer.
  ['talysman', 17.667, 20.333, 'w'], // 22 So you can just put the USB drive in another room,
  ['talysman', 20.533, 23.5, 't'], // 23  and then you have to physically get up if you want to unblock those sites.
  ['youtube', 0.4, 4.3, 'w'], //      24  No more accidentally spending 45 minutes on YouTube when you should be doing something else.
  ['nothing', 0.367, 1.2, 'p'], //    25  Step four,
  ['nothing', 1.733, 3.933, 't'], //  26  do absolutely nothing.
  ['sit', 0.0, 2.667, 'w'], //        27  Seriously, for two minutes, just sit there.
  ['sit', 2.7, 6.133, 't'], //        28  No podcasts, no music, no scrolling, nothing.
  ['wall', 0.033, 2.667, 'w'], //     29  Going from something super stimulating to studying,
  ['wall', 2.967, 3.9, 't'], //       30  that can be hard.
  ['wall', 4.1, 6.633, 'w'], //       31  But going from staring at a wall to studying,
  ['wall', 7.167, 9.0, 't'], //       32  suddenly studying doesn't seem so bad.
  ['trust', 0.2, 1.2, 'w'], //        33  Trust me on this one,
  ['trust', 1.367, 2.2, 't'], //      34  just try it.
  ['close', 0.0, 2.4, 'p'], //        35  Alright, close this app and go kill it.
];

const STARTS = SEGMENTS.reduce<number[]>((acc, [, a, b], i) => [...acc, (acc[i] ?? 0) + (b - a)], [0]);
/** Timeline second where segment i starts. */
const at = (i: number) => STARTS[i]!;
export const V21_SECONDS = Math.round(at(SEGMENTS.length) * 30) / 30;

const ORIGIN: [number, number] = [0.5, 0.42]; // the face

function zoomFor(fr: Framing, dur: number): [number, number][] {
  if (fr === 't') return [[0, 1.17], [dur, 1.2]];
  if (fr === 'p') return [[0, 1.06], [dur, 1.24]];
  return [[0, 1.0], [dur, 1.03]];
}

// B-roll over the voice (muted): [clip, timeline from, dur, trim, zoom, origin]
const BROLL: [string, number, number, number, [number, number][], [number, number]][] = [
  ['b_focus', at(20), at(22) - at(20), 2.6, [[0, 1.26], [4, 1.33]], [0.5, 0.14]], //       "turn off the blocker … plugged into your computer"
  ['b_unplug', at(22), at(23) - at(22), 0.2, [[0, 1.0], [2.7, 1.08]], [0.5, 0.4]], //    "put the USB drive in another room"
  ['b_blocked', at(24) + 0.85, at(25) - at(24) - 0.85, 1.5, [[0, 1.2], [3.1, 1.3]], [0.55, 0.9]], // "no more … 45 minutes on YouTube"
];

// the four steps: [chip n, title, first segment, end segment, note]
const STEPS: [number, string, number, number, string?][] = [
  [1, 'Get specific', 4, 9],
  [2, 'Get everything ready', 9, 12],
  [3, 'Protect yourself from distraction', 12, 25],
  [4, 'Do absolutely nothing', 25, 33, 'sounds weird. works.'],
];

export function V21() {
  // "lecture notes", "flashcards", "textbook" (ready take, source s) → timeline
  const readyAt = (s: number) => at(10) + s - SEGMENTS[10]![1];
  return (
    <Ad>
      {SEGMENTS.map(([take, a, b, fr], i) => (
        <Shot key={i} ad={AD} clip={take} from={at(i)} dur={b - a} trim={a} zoom={zoomFor(fr, b - a)} origin={ORIGIN} />
      ))}
      {BROLL.map(([clip, from, dur, trim, zoom, origin]) => (
        <Shot key={clip} ad={AD} clip={clip} from={from} dur={dur} trim={trim} zoom={zoom} origin={origin} volume={0} />
      ))}

      <CaptionTrack />

      {/* hook → "4 steps" → one chip per step */}
      <Hook text="Studying for finals rn?" from={0} dur={at(4)} y={0.15} size={66} />
      <Hook text="4 steps to actually lock in" from={at(2)} dur={at(4) - at(2)} y={0.215} size={50} variant="dark" />
      {STEPS.map(([n, text, a, b, note]) => (
        <SectionChip key={n} n={n} text={text} from={at(a)} dur={at(b) - at(a)} note={note} />
      ))}

      {/* context */}
      <Checklist items={[['Lecture notes', readyAt(0.83)], ['Flashcards', readyAt(1.65)], ['Textbook', readyAt(2.68)]]} from={readyAt(0.6)} dur={at(12) - readyAt(0.6)} />
      <Sticker from={at(13) + 1.15} dur={2.3} y={0.25} rotate={2}>
        Brick = a phone blocker
      </Sticker>
      <Sticker from={at(18) + 0.45} dur={1.9} y={0.25} rotate={-3} dark>
        <Img src={staticFile('extension/blocked-logo.svg')} style={{ width: 54, height: 54, marginRight: 14 }} />
        Talysman
      </Sticker>
      <Sticker from={at(18) + 2.15} dur={1.55} y={0.25} rotate={2}>
        Brick, but for your laptop
      </Sticker>
      <Sticker from={at(20) + 0.1} dur={at(22) - at(20) - 0.2} y={0.25} rotate={-2}>
        Off switch needs the USB key
      </Sticker>
      <Countdown from={at(27) + 0.5} dur={at(33) - at(27) - 0.5} />
      <UrlTag from={at(35)} dur={V21_SECONDS - at(35)} />

      {/* a soft pop on each new chip / sticker */}
      {[at(2), ...STEPS.map(([, , a]) => at(a)), readyAt(0.6), at(13) + 1.15, at(18) + 0.45, at(18) + 2.15, at(20) + 0.1, at(27) + 0.5].map((t, i) => (
        <Sound key={i} src={`ads/${AD}/pop.wav`} from={t} volume={0.28} />
      ))}
    </Ad>
  );
}

// ── captions ─────────────────────────────────────────────────────────────────
type Word = { w: string; s: number; e: number };
const TAKES = [...new Set(SEGMENTS.map(([t]) => t))];

function useTranscripts(): Record<string, Word[]> | null {
  const [data, setData] = useState<Record<string, Word[]> | null>(null);
  const [handle] = useState(() => delayRender('v21 transcripts'));
  useEffect(() => {
    Promise.all(TAKES.map((t) => fetch(staticFile(`ads/${AD}/${t}.words.json`)).then((r) => r.json() as Promise<Word[]>)))
      .then((all) => setData(Object.fromEntries(TAKES.map((t, i) => [t, all[i]!]))))
      .catch(() => setData({}))
      .finally(() => continueRender(handle));
  }, [handle]);
  return data;
}

/**
 * One caption track across every cut: each segment contributes the words spoken inside its
 * [in, out] window, mapped onto the timeline. Groups of ≤3 words, broken at punctuation and at
 * every cut; the spoken word turns yellow.
 */
function CaptionTrack() {
  const words = useTranscripts();
  const t = useCurrentFrame() / 30;
  if (!words) return null;
  const groups: { w: string; s: number; e: number }[][] = [];
  SEGMENTS.forEach(([take, a, b], i) => {
    let cur: Word[] = [];
    for (const w of words[take] ?? []) {
      const mid = (w.s + w.e) / 2;
      if (mid < a || mid > b) continue;
      cur.push({ w: w.w, s: at(i) + Math.max(w.s, a) - a, e: at(i) + Math.min(w.e, b) - a });
      if (cur.length >= 3 || /[.,!?]$/.test(w.w)) {
        groups.push(cur);
        cur = [];
      }
    }
    if (cur.length) groups.push(cur);
  });
  const g = groups.find((gr, i) => {
    const end = Math.min(groups[i + 1]?.[0]?.s ?? Infinity, gr[gr.length - 1]!.e + 0.5);
    return t >= gr[0]!.s - 0.06 && t < end - 0.06;
  });
  if (!g) return null;
  const size = 68;
  return (
    <AbsoluteFill style={{ alignItems: 'center' }}>
      <div style={{ position: 'absolute', top: '70%', width: 980, textAlign: 'center', transform: 'translateY(-50%)' }}>
        {g.map((w, i) => {
          const active = t >= w.s - 0.03 && t < w.e + 0.05;
          const word = i === 0 ? w.w.charAt(0).toUpperCase() + w.w.slice(1) : w.w;
          return (
            <span
              key={i}
              style={{
                display: 'inline-block',
                margin: `0 ${size * 0.17}px`,
                fontSize: size,
                fontWeight: 850,
                color: active ? '#FFE14D' : '#fff',
                WebkitTextStroke: `${size * 0.1}px #000`,
                paintOrder: 'stroke fill',
                transform: `scale(${active ? 1.08 : 1})`,
                textShadow: '0 4px 12px rgba(0,0,0,.4)',
              }}
            >
              {word.replace(/[,]$/, '')}
            </span>
          );
        })}
      </div>
    </AbsoluteFill>
  );
}

// ── overlays ─────────────────────────────────────────────────────────────────
function pop(t: number) {
  return interpolate(t, [0, 0.1, 0.18], [0.7, 1.06, 1], { extrapolateRight: 'clamp' });
}
function fadeOut(t: number, dur: number, d = 0.18) {
  return interpolate(t, [dur - d, dur], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
}

/** "① Make distractions inconvenient": the tip number + title, top of frame, clear of the app UI. */
function SectionChip({ n, text, from, dur, note }: { n: number; text: string; from: number; dur: number; note?: string }) {
  return (
    <At from={from} dur={dur}>
      <ChipInner n={n} text={text} dur={dur} note={note} />
    </At>
  );
}
function ChipInner({ n, text, dur, note }: { n: number; text: string; dur: number; note?: string }) {
  const t = useLocal();
  const noteO = note ? interpolate(t, [0.5, 0.7, 2.9, 3.2], [0, 1, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }) : 0;
  return (
    <AbsoluteFill style={{ alignItems: 'center', opacity: fadeOut(t, dur) }}>
      <div style={{ position: 'absolute', top: 250, display: 'flex', alignItems: 'center', gap: 18, padding: '14px 30px 14px 16px', borderRadius: 999, background: alpha('#000000', 0.62), transform: `scale(${pop(t)})` }}>
        <div style={{ width: 62, height: 62, borderRadius: 31, background: '#FFE14D', color: '#000', fontSize: 40, fontWeight: 900, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{n}</div>
        <div style={{ color: '#fff', fontSize: 46, fontWeight: 800, whiteSpace: 'nowrap' }}>{text}</div>
      </div>
      {note ? (
        <div style={{ position: 'absolute', top: 350, opacity: noteO, color: '#000', background: '#fff', padding: '6px 22px', borderRadius: 14, fontSize: 38, fontWeight: 800, transform: 'rotate(-2deg)' }}>{note}</div>
      ) : null}
    </AbsoluteFill>
  );
}

/** Small tilted label pill (context for a name). */
function Sticker({ from, dur, y, rotate = 0, dark, children }: { from: number; dur: number; y: number; rotate?: number; dark?: boolean; children: React.ReactNode }) {
  return (
    <At from={from} dur={dur}>
      <StickerInner y={y} rotate={rotate} dark={dark} dur={dur}>
        {children}
      </StickerInner>
    </At>
  );
}
function StickerInner({ y, rotate, dark, dur, children }: { y: number; rotate: number; dark?: boolean; dur: number; children: React.ReactNode }) {
  const t = useLocal();
  return (
    <AbsoluteFill style={{ alignItems: 'center', opacity: fadeOut(t, dur, 0.15) }}>
      <div
        style={{
          position: 'absolute',
          top: `${y * 100}%`,
          display: 'flex',
          alignItems: 'center',
          padding: '12px 28px',
          borderRadius: 20,
          background: dark ? alpha('#000000', 0.72) : '#fff',
          color: dark ? '#fff' : '#000',
          fontSize: 46,
          fontWeight: 800,
          whiteSpace: 'nowrap',
          boxShadow: '0 8px 28px rgba(0,0,0,.3)',
          transform: `translateY(-50%) rotate(${rotate}deg) scale(${pop(t)})`,
        }}
      >
        {children}
      </div>
    </AbsoluteFill>
  );
}

/** Step 2's "get everything ready" list: each item ticks as it's said. */
function Checklist({ items, from, dur }: { items: [string, number][]; from: number; dur: number }) {
  return (
    <At from={from} dur={dur}>
      <ChecklistInner items={items.map(([l, t]) => [l, t - from])} dur={dur} />
    </At>
  );
}
function ChecklistInner({ items, dur }: { items: [string, number][]; dur: number }) {
  const t = useLocal();
  return (
    <div style={{ position: 'absolute', left: 60, top: 350, opacity: fadeOut(t, dur), transform: `scale(${pop(t)})`, transformOrigin: 'left top', display: 'flex', flexDirection: 'column', gap: 14, padding: '22px 30px', borderRadius: 28, background: alpha('#000000', 0.62) }}>
      {items.map(([label, at0]) => {
        const k = interpolate(t, [at0, at0 + 0.15], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
        return (
          <div key={label} style={{ display: 'flex', alignItems: 'center', gap: 18, color: '#fff', fontSize: 42, fontWeight: 800 }}>
            <div style={{ width: 46, height: 46, borderRadius: 12, border: '4px solid #FFE14D', background: k > 0 ? '#FFE14D' : 'transparent', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <svg width={30} height={30} viewBox="0 0 24 24" style={{ transform: `scale(${k})` }}>
                <path d="M4 12.5l5 5L20 6.5" stroke="#000" strokeWidth={3.5} fill="none" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </div>
            <span style={{ opacity: 0.55 + 0.45 * k }}>{label}</span>
          </div>
        );
      })}
    </div>
  );
}

/** A real-time 2:00 countdown ring for the "two minutes of nothing" tip. */
function Countdown({ from, dur }: { from: number; dur: number }) {
  return (
    <At from={from} dur={dur}>
      <CountdownInner dur={dur} />
    </At>
  );
}
function CountdownInner({ dur }: { dur: number }) {
  const t = useLocal();
  const left = Math.max(0, 120 - Math.floor(t));
  const label = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  const R = 46;
  const C = 2 * Math.PI * R;
  const frac = (120 - t) / 120;
  return (
    <div style={{ position: 'absolute', right: 60, top: 400, opacity: fadeOut(t, dur), transform: `scale(${pop(t)})`, display: 'flex', alignItems: 'center', gap: 14, padding: '10px 24px 10px 12px', borderRadius: 999, background: alpha('#000000', 0.62) }}>
      <svg width={108} height={108} viewBox="0 0 108 108">
        <circle cx={54} cy={54} r={R} stroke="rgba(255,255,255,.25)" strokeWidth={9} fill="none" />
        <circle cx={54} cy={54} r={R} stroke="#FFE14D" strokeWidth={9} fill="none" strokeDasharray={C} strokeDashoffset={C * (1 - frac)} strokeLinecap="round" transform="rotate(-90 54 54)" />
      </svg>
      <div style={{ color: '#fff', fontSize: 52, fontWeight: 850, fontVariantNumeric: 'tabular-nums' }}>{label}</div>
    </div>
  );
}

function UrlTag({ from, dur }: { from: number; dur: number }) {
  return (
    <At from={from} dur={dur}>
      <UrlInner />
    </At>
  );
}
function UrlInner() {
  const t = useLocal();
  const o = interpolate(t, [0, 0.3], [0, 1], { extrapolateRight: 'clamp' });
  return (
    <AbsoluteFill style={{ alignItems: 'center' }}>
      <div style={{ position: 'absolute', top: 250, opacity: o, display: 'flex', alignItems: 'center', gap: 14, padding: '12px 28px 12px 16px', borderRadius: 999, background: alpha('#000000', 0.62), color: '#fff', fontSize: 44, fontWeight: 800 }}>
        <Img src={staticFile('extension/blocked-logo.svg')} style={{ width: 52, height: 52 }} />
        talysman.app
      </div>
    </AbsoluteFill>
  );
}
