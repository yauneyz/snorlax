/**
 * 09 — "Stop accidentally spending your life on the internet" (videos/09-make-the-decision-once).
 * Educational voiceover over calm B-roll: the problem (work and distractions in the same place)
 * → the insight (you can move a phone, not a computer) → the product as the consequence → the
 * behaviour change ("make the decision once"). Soft music bed, end text.
 */
import React from 'react';
import { Ad, Captions, EndCard, Shot, Sound } from './kit';

const AD = '09-make-the-decision-once';
export const V09_SECONDS = 39.0;

/** [clip, from, dur, trim, rate] */
const SHOTS: [string, number, number, number, number][] = [
  ['c1_side', 0, 4.5, 0, 1], //            work and distractions side by side
  ['c2_tabs', 4.5, 5.1, 0, 0.88], //       alt-tab, faster and faster
  ['c3_phone', 9.6, 3.0, 0.4, 1], //       the phone goes in another room
  ['c4_return', 12.6, 3.6, 0.2, 1], //     back to the desk
  ['c5_holdup', 16.2, 4.0, 0, 1], //       the key to the lens
  ['c6_turnon', 20.2, 4.2, 0.6, 1], //     focus on, key out
  ['c7_drawer', 24.4, 1.5, 1.2, 1], //     drawer shut
  ['c8_blocked', 25.9, 4.7, 0.3, 1], //    blocked → back to the doc
  ['c9_working', 30.6, 3.6, 0.6, 1], //    working peacefully
  ['c10_drawer', 34.2, 2.4, 0.4, 1], //    the key in the drawer
];

const VO: [string, number][] = [
  ['v1', 0.2],
  ['v2', 6.3],
  ['v3', 9.8],
  ['v4', 12.7],
  ['v5', 16.3],
  ['v6', 20.4],
  ['v7', 26.1],
  ['v8', 30.8],
  ['v9', 34.4],
];

export function V09() {
  return (
    <Ad>
      <Sound src={`ads/${AD}/music.wav`} from={0} volume={0.22} />
      {SHOTS.map(([clip, from, dur, trim, rate]) => (
        <Shot key={clip} ad={AD} clip={clip} from={from} dur={dur} trim={trim} rate={rate} volume={0.45} />
      ))}
      {VO.map(([name, at], i) => (
        <React.Fragment key={name}>
          <Sound src={`ads/${AD}/${name}.wav`} from={at} />
          <Captions src={`ads/${AD}/${name}.words.json`} from={at} dur={(VO[i + 1]?.[1] ?? 36.6) - at} y={0.72} />
        </React.Fragment>
      ))}
      <EndCard from={36.6} dur={2.4} line="Make the decision once." />
    </Ad>
  );
}
