/**
 * 19 — videos/19-he-ruined-other-men. Car/kitchen storytime talking head; see storytime.tsx.
 * Segment trims/durations are cut to her lines (end of the last word + a beat).
 */
import { Segment, storySeconds, Storytime } from './storytime';

const SEGMENTS: Segment[] = [
  ['a_hook', 0.00, 5.88],
  ['b_talysman', 0.00, 5.51],
  ['c_usb', 0.02, 2.97],
  ['d_upstairs', 0.00, 7.30],
  ['e_hate', 0.02, 6.58],
  // she pauses 4.3 s between the lines: keep ~1.5 s of it (jump cut) so the payoff lands
  ['f_terribly', 0.02, 3.40],
  ['f_terribly', 5.80, 1.70],
];
export const V19_SECONDS = storySeconds(SEGMENTS);

export function V19() {
  return (
    <Storytime
      ad="19-he-ruined-other-men"
      segments={SEGMENTS}
      hook="my ex ruined other men for me (in one way)"
    />
  );
}
