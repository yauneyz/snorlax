/**
 * 12 — "What did she just hand the barista?" (videos/12-what-did-she-hand-the-barista).
 * Clone of the methaphone clip: a stranger's candid zoomed-in café footage of a woman doing
 * something inexplicable, one onlooker caption, café ambience only. The reveal: over her
 * shoulder, the real app refusing to turn off without the key.
 */
import { Ad, Hook, Shot, Tag } from './kit';

const AD = '12-what-did-she-hand-the-barista';
export const V12_SECONDS = 15.5;

export function V12() {
  return (
    <Ad>
      <Shot ad={AD} clip="c1_unplug" from={0} dur={5.8} shake={3} />
      <Shot ad={AD} clip="c2_handoff" from={5.8} dur={5.7} shake={3} />
      <Shot ad={AD} clip="c3_reveal" from={11.5} dur={4} zoom={[[1.4, 1], [2.3, 1.45]]} origin={[0.35, 0.3]} />
      <Hook text="why did she just give the barista a USB stick" from={0} dur={11.5} y={0.15} size={52} variant="outline" pop={false} />
      <Hook text="ohhh. it's the key to her website blocker" from={11.5} dur={4} y={0.15} size={52} variant="outline" />
      <Tag from={13.4} dur={2.1} />
    </Ad>
  );
}
