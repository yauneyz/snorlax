/**
 * 06 — "I found the most unhinged productivity app" (videos/06-off-your-chair).
 * Handheld phone filming the laptop: blocked → refused → push in on the key requirement → pan to
 * the far doorway → "…never mind." → back to work. POV text pinned throughout.
 */
import React from 'react';
import { Ad, Captions, Hook, Shot, Sound } from './kit';

const AD = '06-off-your-chair';
export const V06_SECONDS = 17.2;

export function V06() {
  return (
    <Ad>
      <Shot ad={AD} clip="c1_try" from={0} dur={8.7} />
      <Shot ad={AD} clip="c2_door" from={8.7} dur={3.6} trim={0.1} />
      <Shot ad={AD} clip="c3_back" from={12.3} dur={1.9} trim={0.3} />
      <Shot ad={AD} clip="c4_work" from={14.2} dur={3.0} trim={0.3} />
      <Sound src={`ads/${AD}/nevermind.wav`} from={11.3} volume={0.9} />
      <Captions src={`ads/${AD}/nevermind.words.json`} from={11.3} dur={1.5} y={0.72} />
      <Hook text="POV: you install a website blocker that makes you get off your chair to disable it" from={0} dur={V06_SECONDS} y={0.15} size={52} pop={false} />
    </Ad>
  );
}
