/**
 * 01 — "I put my off switch in the bathroom" (marketing/short-form/videos/01-bathroom-key).
 * POV hook pinned for the whole video, natural sound only, no end card.
 */
import React from 'react';
import { Ad, Hook, Shot } from './kit';

const AD = '01-bathroom-key';
export const V01_SECONDS = 15.4;

export function V01() {
  return (
    <Ad>
      {/* 0–5.4 desk: reddit → block page → Talysman → Turn off refused; punch in on the refusal */}
      <Shot ad={AD} clip="c1_desk" from={0} dur={5.4} zoom={[[3.9, 1], [4.4, 1.55]]} origin={[0.55, 0.5]} />
      {/* 5.4–8.8 hallway walk */}
      <Shot ad={AD} clip="c2_hall" from={5.4} dur={3.4} trim={0.2} />
      {/* 8.8–11.6 cabinet opens: the key */}
      <Shot ad={AD} clip="c3_cabinet" from={8.8} dur={2.8} />
      {/* 11.6–15.4 stare… close it… walk away */}
      <Shot ad={AD} clip="c4_giveup" from={11.6} dur={3.8} trim={0.6} />
      <Hook text="POV: I have to go to the bathroom to turn off my website blocker 💀" from={0} dur={V01_SECONDS} y={0.14} size={54} pop={false} />
    </Ad>
  );
}
