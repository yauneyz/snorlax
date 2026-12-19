/**
 * 15 — "My 5–9 before my 9–5 (laptop on lockdown)" (videos/15-my-5-to-9).
 * Wordless routine montage: native ASMR sound per clip, a timestamp per beat, soft music.
 * The 6:30 beat composites the real app (focus on, key unplugged, blocking holds).
 */
import React from 'react';
import { AbsoluteFill } from 'remotion';
import { Ad, At, Hook, Shot, Sound, Tag, TIKTOK } from './kit';

const AD = '15-my-5-to-9';

/** [clip, trim, dur, timestamp label] */
const BEATS: [string, number, number, string][] = [
  ['c1_wake', 0.2, 2.8, '5:00 am'],
  ['c2_matcha', 0.0, 2.8, '5:15 matcha'],
  ['c3_walk', 0.0, 2.8, '5:40 hot girl walk'],
  ['c4_plug', 0.0, 4.0, '6:30 key in, focus on'],
  ['c5_stash', 0.0, 2.6, '6:31 key goes in the drawer'],
  ['c6_work', 0.0, 3.8, '6:35 – 8:50 actually working'],
  ['c7_out', 0.0, 2.8, '8:55 off to my 9–5'],
];
export const V15_SECONDS = BEATS.reduce((s, x) => s + x[2], 0);

function Stamp({ text }: { text: string }) {
  return (
    <AbsoluteFill style={{ alignItems: 'center' }}>
      <div style={{ position: 'absolute', top: '70%', fontFamily: TIKTOK, fontSize: 64, fontWeight: 800, color: '#fff', WebkitTextStroke: '6px #000', paintOrder: 'stroke fill', textShadow: '0 3px 10px rgba(0,0,0,.35)' }}>{text}</div>
    </AbsoluteFill>
  );
}

export function V15() {
  const starts = BEATS.reduce<number[]>((acc, _, i) => [...acc, i === 0 ? 0 : acc[i - 1]! + BEATS[i - 1]![2]], []);
  return (
    <Ad>
      <Sound src={`ads/${AD}/music.wav`} from={0} volume={0.35} />
      {BEATS.map(([clip, trim, dur, label], i) => (
        <React.Fragment key={clip}>
          <Shot ad={AD} clip={clip} from={starts[i]!} dur={dur} trim={trim} volume={0.9} zoom={clip === 'c4_plug' ? [[1.6, 1], [2.6, 1.3]] : [[0, 1.0], [dur, 1.05]]} origin={clip === 'c4_plug' ? [0.55, 0.35] : [0.5, 0.5]} />
          <At from={starts[i]!} dur={dur}>
            <Stamp text={label} />
          </At>
        </React.Fragment>
      ))}
      <Hook text={'my 5–9 before my 9–5\n(laptop on lockdown edition)'} from={0} dur={2.8} y={0.17} size={54} />
      <Tag from={V15_SECONDS - 2.8} dur={2.8} y={0.8} />
    </Ad>
  );
}
