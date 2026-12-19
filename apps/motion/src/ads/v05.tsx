/**
 * 05 — "Two guys. Same deadline." (videos/05-two-guys-same-deadline).
 * Top/bottom split (each half 1080×960): the same guy, same desk, same afternoon — top relies on
 * willpower, bottom put the key in a drawer. Narrator VO, labels, end on the key + the work.
 */
import React from 'react';
import { AbsoluteFill } from 'remotion';
import { Ad, At, Captions, Hook, Label, Shot, Sound, Tag } from './kit';

const AD = '05-two-guys-same-deadline';
export const V05_SECONDS = 30.4;
const TOP = { top: 0, height: 958 };
const BOTTOM = { top: 962, height: 958 };

const top: [string, number, number, number?][] = [
  ['t1_open', 0, 6.2],
  ['t2_reddit', 6.2, 6.8],
  ['t3_scroll', 13.0, 8.0, 0.875],
  ['t4_late', 21.0, 5.2],
];
const bottom: [string, number, number, number?][] = [
  ['b1_open', 0, 6.2],
  ['b2_drawer', 6.2, 2.8],
  ['b3_blocked', 9.0, 8.0],
  ['b4_hallway', 17.0, 4.0],
  ['b5_done', 21.0, 5.2],
];

const VO: [string, number][] = [
  ['n1', 0.3],
  ['n2', 3.1],
  ['n3', 6.2],
  ['n4', 9.6],
  ['n5', 13.3],
  ['n6', 16.4],
  ['n7', 20.4],
  ['n8', 26.6],
];

export function V05() {
  return (
    <Ad>
      {top.map(([clip, from, dur, rate]) => (
        <Shot key={clip} ad={AD} clip={clip} from={from} dur={dur} rate={rate ?? 1} style={TOP} volume={0.45} />
      ))}
      {bottom.map(([clip, from, dur, rate]) => (
        <Shot key={clip} ad={AD} clip={clip} from={from} dur={dur} rate={rate ?? 1} style={BOTTOM} volume={0.45} />
      ))}
      <At from={0} dur={26.2}>
        <AbsoluteFill>
          <div style={{ position: 'absolute', top: 958, left: 0, right: 0, height: 4, background: '#000' }} />
          <Label text="Willpower alone" x={540} y={70} />
          <Label text="Physical commitment" x={540} y={1852} bg="rgba(10,120,90,.85)" />
        </AbsoluteFill>
      </At>
      {/* slowed: the push-in ends on the report's (generated, unreadable) body text */}
      <Shot ad={AD} clip="e_final" from={26.2} dur={4.2} rate={0.65} volume={0.5} />
      {VO.map(([name, at], i) => (
        <React.Fragment key={name}>
          <Sound src={`ads/${AD}/${name}.wav`} from={at} />
          {/* the last line is the end hook itself — no duplicate captions */}
          {i < 7 ? <Captions src={`ads/${AD}/${name}.words.json`} from={at} dur={(VO[i + 1]?.[1] ?? V05_SECONDS) - at} y={0.5} size={58} /> : null}
        </React.Fragment>
      ))}
      <Hook text="Same person. Different environment." from={27.6} dur={2.8} y={0.2} size={60} />
      <Tag from={27.6} dur={2.8} y={0.86} />
    </Ad>
  );
}
