/**
 * 17 — videos/17-my-ex-could-lock-in. Car/kitchen storytime talking head; see storytime.tsx.
 * Segment trims/durations are cut to her lines (end of the last word + a beat).
 */
import { Segment, storySeconds, Storytime } from './storytime';

const SEGMENTS: Segment[] = [
  ['a_hook', 1.03, 5.57],
  ['b_talysman', 0.00, 7.30],
  ['c_usb', 0.00, 4.77],
  ['d_room', 0.04, 4.81],
  ['e_desk', 0.00, 4.56],
  ['f_distraction', 2.02, 4.58],
];
export const V17_SECONDS = storySeconds(SEGMENTS);

export function V17() {
  return (
    <Storytime
      ad="17-my-ex-could-lock-in"
      segments={SEGMENTS}
      hook="my ex's one redeeming quality"
    />
  );
}
