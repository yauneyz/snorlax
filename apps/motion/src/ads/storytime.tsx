/**
 * Talking-head storytime edit shared by videos 17–20 ("my ex could lock in" series): r2v clips
 * laid end to end as jump cuts, word-synced captions, a white-pill hook over the first line, and
 * optionally one insert of the real app under her USB line (unused: these read as organic).
 */
import { Ad, At, Captions, Hook, Shot } from './kit';

/** [clip, trim (s into the clip), dur] laid end to end. */
export type Segment = [string, number, number];

export type StorytimeProps = {
  ad: string;
  segments: Segment[];
  hook: string;
  /** Optional real-app insert under the USB line. Off by default: the ads read as organic, so the product is never shown. */
  insert?: { clip: string; at: number; dur: number };
  fix?: Record<string, string>;
};

export const storySeconds = (segments: Segment[]) => segments.reduce((s, x) => s + x[2], 0);

export function Storytime({ ad, segments, hook, insert, fix }: StorytimeProps) {
  const starts = segments.reduce<number[]>((acc, _, i) => [...acc, i === 0 ? 0 : acc[i - 1]! + segments[i - 1]![2]], []);
  const insFrom = insert ? starts[segments.findIndex(([c]) => c === insert.clip)]! + insert.at : 0;
  return (
    <Ad>
      {segments.map(([clip, trim, dur], i) => (
        <Shot key={i} ad={ad} clip={clip} from={starts[i]!} dur={dur} trim={trim} />
      ))}
      {insert && (
      <At from={insFrom} dur={insert.dur}>
        <Shot ad={ad} clip="screen-app-refusal" from={0} dur={insert.dur} trim={0.6} volume={0} fit="contain" zoom={[[0, 1.5], [3, 1.6]]} origin={[0.55, 0.5]} />
      </At>
      )}
      {segments.map(([clip, trim, dur], i) => (
        <Captions key={`cap-${i}`} src={`ads/${ad}/${clip}.words.json`} from={starts[i]!} dur={dur} trim={trim} y={0.72} fix={fix} />
      ))}
      <Hook text={hook} from={0} dur={segments[0]![2]} y={0.16} size={56} />
    </Ad>
  );
}
