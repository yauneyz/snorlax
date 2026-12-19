/**
 * 04 — "A website blocker with a removable off button" (videos/04-removable-off-button).
 * Paradoxical claim → escalating escape attempts with a counter → the specific key → name.
 * Voiceover is the cloned hero voice; captions are word-synced to it.
 */
import React from 'react';
import { Ad, Captions, Counter, EndCard, Hook, Shot, Sound } from './kit';

const AD = '04-removable-off-button';
export const V04_SECONDS = 32.6;

/** [clip, from, dur, trim, zoom keys, origin] */
const SHOTS: [string, number, number, number, [number, number][] | undefined, [number, number]][] = [
  ['c1_focused', 0, 3.1, 0, undefined, [0.5, 0.45]],
  ['c2_reddit', 3.1, 3.0, 0.2, undefined, [0.5, 0.42]],
  ['c3_refusal', 6.1, 4.0, 0, [[1.6, 1], [2.1, 1.45]], [0.5, 0.42]],
  ['c4_closeapp', 10.1, 4.0, 0.3, undefined, [0.5, 0.42]],
  ['c5_restart', 14.1, 5.0, 0.6, undefined, [0.5, 0.42]],
  ['c6_wrongkey', 19.1, 4.0, 0.2, [[2.7, 1], [3.1, 1.3]], [0.6, 0.3]],
  ['c7_kitchen', 23.1, 3.9, 0, undefined, [0.5, 0.5]],
  ['c8_rightkey', 27.0, 1.9, 0.2, undefined, [0.5, 0.4]],
  // the payoff, full frame: KEY PRESENT → Turn off → UNPROTECTED (centre crop of the real app)
  ['screen-keyback-off', 28.9, 1.8, 1.0, [[0, 1.0], [1.8, 1.08]], [0.5, 0.5]],
];

const VO: [string, number][] = [
  ['vo1', 0.15],
  ['vo2', 3.2],
  ['vo3', 6.2],
  ['vo4', 10.2],
  ['vo5', 14.2],
  ['vo6', 19.2],
  ['vo7', 23.3],
  ['vo8', 27.1],
  ['vo9', 30.9],
];

export function V04() {
  return (
    <Ad>
      {SHOTS.map(([clip, from, dur, trim, zoom, origin]) => (
        <Shot key={clip} ad={AD} clip={clip} from={from} dur={dur} trim={trim} zoom={zoom} origin={origin} volume={0.55} />
      ))}
      <EndCard from={30.7} dur={1.9} />
      {VO.map(([name, at], i) => (
        <React.Fragment key={name}>
          <Sound src={`ads/${AD}/${name}.wav`} from={at} />
          <Captions src={`ads/${AD}/${name}.words.json`} from={at} dur={(VO[i + 1]?.[1] ?? V04_SECONDS) - at} y={i === 8 ? 0.78 : 0.7} />
        </React.Fragment>
      ))}
      <Hook text="A website blocker with a removable off button" from={0} dur={3.1} y={0.15} size={56} />
      <Counter n={1} from={6.1} dur={4.0} />
      <Counter n={2} from={10.1} dur={4.0} />
      <Counter n={3} from={14.1} dur={5.0} />
      <Counter n={4} from={19.1} dur={4.0} />
    </Ad>
  );
}
