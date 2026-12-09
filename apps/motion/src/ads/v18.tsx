/**
 * 18 — videos/18-snacks-like-a-housewife. Car/kitchen storytime talking head; see storytime.tsx.
 * Segment trims/durations are cut to her lines (end of the last word + a beat).
 */
import { Segment, storySeconds, Storytime } from './storytime';

const SEGMENTS: Segment[] = [
  ['a_hook', 1.80, 4.08],
  ['b_talysman', 0.00, 5.22],
  ['c_usb', 0.43, 5.45],
  // the take stumbles ("lock ins, completely lock in"): jump-cut over the first try
  ['d_kitchen', 0.00, 2.45],
  ['d_kitchen', 4.20, 1.95],
  ['e_hours', 0.10, 3.74],
  ['f_snacks', 1.72, 4.88],
];
export const V18_SECONDS = storySeconds(SEGMENTS);

export function V18() {
  return (
    <Storytime
      ad="18-snacks-like-a-housewife"
      segments={SEGMENTS}
      hook="the exact moment I started liking him"
  fix={{ fucking: 'f***ing' }}
    />
  );
}
