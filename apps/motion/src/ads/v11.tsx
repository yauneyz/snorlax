/**
 * 11 — "It survived everything" (videos/11-it-survived). Clone of the Stanley-survives-a-car-fire
 * walk-through: calm narration from behind the camera over the "aftermath", the proof beat
 * (typing the site: still blocked), then a flat selfie closer. Real app states composited
 * onto the green laptop screens (restart → still blocked; YouTube blocked).
 */
import { Ad, Captions, Hook, Shot, Sound } from './kit';

const AD = '11-it-survived';
export const V11_SECONDS = 14.6;

export function V11() {
  return (
    <Ad>
      {/* 0–6 the aftermath; the screen: app → restart spinner → still blocked */}
      <Shot ad={AD} clip="c1_walk" from={0} dur={6} volume={0.7} />
      <Sound src={`ads/${AD}/vo_tried.wav`} from={0.6} />
      <Captions src={`ads/${AD}/vo_tried.words.json`} from={0.6} dur={4.2} />
      {/* 6–9.6 proof: types the site, still blocked */}
      <Shot ad={AD} clip="c2_proof" from={6} dur={3.6} volume={0.8} zoom={[[1.2, 1], [1.9, 1.35]]} origin={[0.5, 0.35]} />
      <Sound src={`ads/${AD}/vo_still.wav`} from={7.4} />
      <Captions src={`ads/${AD}/vo_still.words.json`} from={7.4} dur={2.2} />
      {/* 9.6– selfie: "It didn't even flinch." … "Guess I'm writing my essay." */}
      <Shot ad={AD} clip="c3_flinch" from={9.6} dur={5} />
      <Captions src={`ads/${AD}/c3_flinch.words.json`} from={9.6} dur={5} y={0.72} />

      <Hook text="I tried EVERYTHING to end my focus session early" from={0} dur={4.6} y={0.17} size={56} />
    </Ad>
  );
}
