/**
 * 08 — "My friend built something ridiculous" (videos/08-my-friend-built-this).
 * Friend intro → founder pitch with the key → hand-off → she walks off with it → "It's called
 * Talysman." Four r2v segments in one living room, jump-cut; auto-captions.
 *
 * When he turns the laptop to camera, the edit cuts to a full-frame insert of the real app
 * (the refusal) while his line continues underneath — r2v draws its own laptop screens, which
 * can't be keyed reliably.
 */
import { Ad, At, Captions, Shot } from './kit';

const AD = '08-my-friend-built-this';

/** [clip, trim, dur] laid end to end. */
const SEGMENTS: [string, number, number][] = [
  ['a_intro', 0.1, 7.05],
  ['b_pitch', 0.0, 8.5],
  ['c_handoff', 0.0, 8.5],
  ['d_walkaway', 0.1, 7.8],
];
export const V08_SECONDS = SEGMENTS.reduce((s, x) => s + x[2], 0);

export function V08() {
  const starts = SEGMENTS.reduce<number[]>((acc, _, i) => [...acc, i === 0 ? 0 : acc[i - 1]! + SEGMENTS[i - 1]![2]], []);
  const b = starts[1]!;
  return (
    <Ad>
      {SEGMENTS.map(([clip, trim, dur], i) => (
        <Shot
          key={clip}
          ad={AD}
          clip={clip}
          from={starts[i]!}
          dur={dur}
          trim={trim}
          // d: punch in on his reaction (also crops a ceiling artifact that appears at ~4 s)
          zoom={clip === 'd_walkaway' ? [[3.3, 1], [3.8, 1.42]] : undefined}
          origin={[0.55, 1]}
        />
      ))}
      {/* the laptop turns → the real app: Turn off refused without the key */}
      <At from={b + 5.0} dur={3.5}>
        <Shot ad={AD} clip="screen-app-refusal" from={0} dur={3.5} trim={0.9} volume={0} fit="contain" zoom={[[0, 1.5], [3.5, 1.58]]} origin={[0.55, 0.5]} />
      </At>
      {SEGMENTS.map(([clip, trim, dur], i) => (
        <Captions key={`cap-${clip}`} src={`ads/${AD}/${clip}.words.json`} from={starts[i]!} dur={dur} trim={trim} y={clip === 'b_pitch' ? 0.8 : 0.7} />
      ))}
    </Ad>
  );
}
