/**
 * 03 — "All this just to watch one YouTube video" (marketing/short-form/videos/03-key-in-the-car).
 * One continuous shot, one sentence pinned on screen. No VO, no end card.
 */
import React from 'react';
import { Ad, Hook, Shot } from './kit';

const AD = '03-key-in-the-car';
export const V03_SECONDS = 7.6;

export function V03() {
  return (
    <Ad>
      <Shot ad={AD} clip="c1_car" from={0} dur={V03_SECONDS} />
      <Hook text="When my website blocker won't turn off without a USB key and I left it in my car" from={0} dur={V03_SECONDS} y={0.15} size={54} pop={false} />
    </Ad>
  );
}
