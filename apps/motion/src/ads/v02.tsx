/**
 * 02 — "I'm regretting every decision that led to this" (videos/02-regretting-yesterday-me).
 * Selfie vlog with jump cuts. On-camera lines are spoken inside the r2v clips; off-camera lines
 * (camera on the laptop) are TTS clones of the same voice. Auto-captions throughout.
 */
import React from 'react';
import { Ad, Captions, Hook, Shot, Sound } from './kit';

const AD = '02-regretting-yesterday-me';
export const V02_SECONDS = 22.6;
const FIX = { yesterday: 'yesterday', me: 'me' };

export function V02() {
  return (
    <Ad>
      {/* 0–4.4 "I absolutely hate yesterday me." */}
      <Shot ad={AD} clip="c1_hate" from={0} dur={4.4} />
      <Captions src={`ads/${AD}/c1_hate.words.json`} from={0} dur={4.4} fix={FIX} />
      {/* 4.4–8.2 camera flips to the laptop: blocked — "I just want to watch one video." */}
      <Shot ad={AD} clip="c2_ytblocked" from={4.4} dur={3.8} zoom={[[0.4, 1], [1.0, 1.45]]} origin={[0.6, 0.45]} volume={0.8} />
      <Sound src={`ads/${AD}/vo_onevideo.wav`} from={4.7} />
      <Captions src={`ads/${AD}/vo_onevideo.words.json`} from={4.7} dur={3.4} />
      {/* 8.2–12.6 the key requirement — "But I made it so I need a physical key to turn this off." */}
      <Shot ad={AD} clip="c3_keyreq" from={8.2} dur={4.4} zoom={[[1.6, 1], [2.2, 1.45]]} origin={[0.5, 0.45]} volume={0.8} />
      <Sound src={`ads/${AD}/vo_physkey.wav`} from={8.4} />
      <Captions src={`ads/${AD}/vo_physkey.words.json`} from={8.4} dur={4.2} />
      {/* 12.6–16.6 downstairs, muttering (line ends at 3.4 s) */}
      <Shot ad={AD} clip="c4_stairs" from={12.6} dur={4.0} />
      <Captions src={`ads/${AD}/c4_stairs.words.json`} from={12.6} dur={4.0} />
      {/* 16.6–19.2 the key, deadpan — "Who does this?" (audio cut at 1.2 s: the take mumbles after it) */}
      <Shot ad={AD} clip="c5_whodoes" from={16.6} dur={2.6} volume={(t) => (t < 1.2 ? 1 : 0)} />
      <Captions src={`ads/${AD}/c5_whodoes.words.json`} from={16.6} dur={1.3} />
      {/* 19.2–22.6 working — "Unfortunately… it works." */}
      <Shot ad={AD} clip="c6_works" from={19.2} dur={3.4} volume={0.7} />
      <Sound src={`ads/${AD}/vo_works.wav`} from={19.5} />
      <Captions src={`ads/${AD}/vo_works.words.json`} from={19.5} dur={3.1} />

      <Hook text="Losing my mind because yesterday me hid the key to YouTube" from={0} dur={4.4} y={0.16} size={56} />
    </Ad>
  );
}
