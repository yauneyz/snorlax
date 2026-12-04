/**
 * 14 — "Girl math: my website blocker is basically free" (videos/14-girl-math).
 * Talking head in the car, rapid rationalisations; a GIRL MATH title and each item stacking on
 * screen as she says it. Every number is real (packages/product/src/pricing.ts).
 */
import React from 'react';
import { AbsoluteFill, interpolate } from 'remotion';
import { Ad, At, Captions, Shot, Tag, TIKTOK, useLocal } from './kit';

const AD = '14-girl-math';

/** [clip, trim, dur, audible seconds] laid end to end; b is cut around a 2 s pause after "And Pro". */
const SEGMENTS: [string, number, number, number][] = [
  ['a_math', 0.0, 8.0, 99],
  ['b_free', 0.0, 1.0, 99],
  ['b_free', 2.5, 6.0, 99],
  // the take improvises a mumble after "So it's free." — muted, captions stop there
  ['c_free', 0.7, 3.3, 1.1],
];
export const V14_SECONDS = SEGMENTS.reduce((s, x) => s + x[2], 0);

/** [timeline second it appears, text] — timed to her lines. */
const ITEMS: [number, string][] = [
  [5.4, 'USB key: $0 (already had one)'],
  [7.5, 'Free plan: literally $0'],
  [9.7, 'Pro: $49.99/yr'],
  [11.4, '= under $1/week'],
  [14.6, '= $0'],
];

function Item({ text, row }: { text: string; row: number }) {
  const t = useLocal();
  const s = interpolate(t, [0, 0.12, 0.2], [0.7, 1.06, 1], { extrapolateRight: 'clamp' });
  return (
    <div style={{ position: 'absolute', left: 70, top: 330 + row * 88, transform: `scale(${s})`, transformOrigin: 'left center', background: '#fff', color: '#111', fontFamily: TIKTOK, fontWeight: 800, fontSize: 46, padding: '6px 20px', borderRadius: 14, whiteSpace: 'nowrap' }}>{text}</div>
  );
}

function Title() {
  const t = useLocal();
  const s = interpolate(t, [0, 0.12, 0.2], [0.7, 1.08, 1], { extrapolateRight: 'clamp' });
  return (
    <div style={{ position: 'absolute', left: 70, top: 220, transform: `scale(${s}) rotate(-3deg)`, transformOrigin: 'left center', background: '#ff5fa2', color: '#fff', fontFamily: TIKTOK, fontWeight: 900, fontSize: 70, padding: '6px 26px', borderRadius: 18 }}>GIRL MATH</div>
  );
}

export function V14() {
  const starts = SEGMENTS.reduce<number[]>((acc, _, i) => [...acc, i === 0 ? 0 : acc[i - 1]! + SEGMENTS[i - 1]![2]], []);
  const end = V14_SECONDS;
  return (
    <Ad>
      {SEGMENTS.map(([clip, trim, dur, audible], i) => (
        <Shot key={i} ad={AD} clip={clip} from={starts[i]!} dur={dur} trim={trim} volume={(t) => (t < audible ? 1 : 0)} />
      ))}
      <At from={0.6} dur={end - 0.6}>
        <AbsoluteFill>
          <Title />
        </AbsoluteFill>
      </At>
      {ITEMS.map(([at, text], row) => (
        <At key={text} from={at} dur={end - at}>
          <AbsoluteFill>
            <Item text={text} row={row} />
          </AbsoluteFill>
        </At>
      ))}
      {SEGMENTS.map(([clip, trim, dur, audible], i) => (
        <Captions key={`cap-${i}`} src={`ads/${AD}/${clip}.words.json`} from={starts[i]!} dur={Math.min(dur, audible)} trim={trim} y={0.74} />
      ))}
      <Tag from={end - 2.5} dur={2.5} y={0.62} />
    </Ad>
  );
}
