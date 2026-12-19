/**
 * 13 — "GRWM while I tell you why my roommate has my USB stick hostage"
 * (videos/13-grwm-roommate-has-my-key). GRWM storytime: a makeup step per jump cut, chatty
 * story to the lens, auto-captions, a text hook. One insert of the real app (Turn off refused
 * without the key) under her line about the key.
 */
import { Ad, At, Captions, Hook, Shot } from './kit';

const AD = '13-grwm-roommate-has-my-key';

/** [clip, trim, dur] laid end to end. */
const SEGMENTS: [string, number, number][] = [
  ['a_hook', 0.0, 5.4],
  ['b_problem', 0.0, 7.29],
  ['c_key', 0.0, 8.0],
  ['d_hostage', 0.0, 7.29],
];
export const V13_SECONDS = SEGMENTS.reduce((s, x) => s + x[2], 0);
/** When, inside c_key, the app insert starts (on "can't turn it off"). */
const INSERT_AT = 5.6;

export function V13() {
  const starts = SEGMENTS.reduce<number[]>((acc, _, i) => [...acc, i === 0 ? 0 : acc[i - 1]! + SEGMENTS[i - 1]![2]], []);
  const c = starts[2]!;
  const cDur = SEGMENTS[2]![2];
  return (
    <Ad>
      {SEGMENTS.map(([clip, trim, dur], i) => (
        <Shot key={clip} ad={AD} clip={clip} from={starts[i]!} dur={dur} trim={trim} />
      ))}
      <At from={c + INSERT_AT} dur={cDur - INSERT_AT}>
        <Shot ad={AD} clip="screen-app-refusal" from={0} dur={cDur - INSERT_AT} trim={1.0} volume={0} fit="contain" zoom={[[0, 1.5], [3, 1.6]]} origin={[0.55, 0.5]} />
      </At>
      {SEGMENTS.map(([clip, trim, dur], i) => (
        <Captions key={`cap-${clip}`} src={`ads/${AD}/${clip}.words.json`} from={starts[i]!} dur={dur} trim={trim} y={clip === 'c_key' ? 0.82 : 0.72} />
      ))}
      <Hook text="GRWM while I tell you why my roommate is holding my USB stick hostage" from={0} dur={SEGMENTS[0]![2]} y={0.16} size={52} />
    </Ad>
  );
}
