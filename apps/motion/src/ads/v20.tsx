/**
 * 20 — videos/20-work-on-your-attention-spans. Car/kitchen storytime talking head; see storytime.tsx.
 * Segment trims/durations are cut to her lines (end of the last word + a beat).
 */
import { Segment, storySeconds, Storytime } from './storytime';

const SEGMENTS: Segment[] = [
  ['a_hook', 0.04, 5.12],
  ['b_talysman', 0.04, 6.56],
  ['c_usb', 0.00, 3.48],
  ['d_room', 0.18, 4.72],
  ['e_gym', 0.00, 5.88],
  ['f_jawlines', 0.00, 6.24],
];
export const V20_SECONDS = storySeconds(SEGMENTS);

export function V20() {
  return (
    <Storytime
      ad="20-work-on-your-attention-spans"
      segments={SEGMENTS}
      hook="what's actually attractive (it's not your jawline)"
    />
  );
}
