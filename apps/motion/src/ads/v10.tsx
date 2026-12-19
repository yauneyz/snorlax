/**
 * 10 — "Someone finally made a website blocker for this" (videos/10-literally-why-i-built-this).
 * Comment-reply sticker over the founder → "That's literally why I built this." (beat drops) →
 * focus on, key out, key tossed on the couch → refused → "Talysman."
 *
 * The comment comes from public/ads/10-…/comment.json (written by make.py publish from the
 * spec's `comment:`). It is a SAMPLE until replaced with a real comment — see the spec.
 */
import React, { useEffect, useState } from 'react';
import { AbsoluteFill, continueRender, delayRender, interpolate, staticFile } from 'remotion';
import { Ad, At, Captions, EndCard, Flash, Shot, Sound, TIKTOK, useLocal } from './kit';

const AD = '10-literally-why-i-built-this';
export const V10_SECONDS = 15.8;

function useComment() {
  const [c, setC] = useState<{ user: string; text: string } | null>(null);
  const [h] = useState(() => delayRender('comment'));
  useEffect(() => {
    fetch(staticFile(`ads/${AD}/comment.json`))
      .then((r) => r.json())
      .then((j) => {
        setC(j);
        continueRender(h);
      });
  }, [h]);
  return c;
}

/** TikTok's "Reply to <user>'s comment" sticker. */
function CommentSticker() {
  const c = useComment();
  const t = useLocal();
  const s = interpolate(t, [0, 0.15, 0.25], [0.7, 1.05, 1], { extrapolateRight: 'clamp' });
  if (!c) return null;
  return (
    <AbsoluteFill style={{ alignItems: 'center' }}>
      <div style={{ position: 'absolute', top: 330, width: 820, transform: `scale(${s}) rotate(-2deg)`, background: '#fff', borderRadius: 26, padding: '22px 30px 26px', boxShadow: '0 12px 40px rgba(0,0,0,.35)', fontFamily: TIKTOK }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <span style={{ width: 54, height: 54, borderRadius: 99, background: 'linear-gradient(135deg,#9aa6b2,#5b6773)' }} />
          <span style={{ fontSize: 30, color: '#666', fontWeight: 600 }}>Reply to {c.user}'s comment</span>
        </div>
        <div style={{ fontSize: 44, fontWeight: 700, color: '#111', marginTop: 12, lineHeight: 1.22 }}>{c.text}</div>
      </div>
    </AbsoluteFill>
  );
}

export function V10() {
  return (
    <Ad>
      {/* the beat drops on the reveal: silent before 4.65 s, ducked under his line, then full */}
      <Sound src={`ads/${AD}/music.wav`} from={4.65} dur={1.85} volume={0.3} />
      <Sound src={`ads/${AD}/music.wav`} from={6.5} trim={1.85} volume={0.6} />
      {/* 0–6.6 reads the comment (silent; a murmur at 0.1 s is muted) → raises the key → the line at 4.7 s */}
      <Shot ad={AD} clip="c1_founder" from={0} dur={6.6} volume={(t) => (t < 1.0 ? 0 : 1)} />
      <At from={0} dur={6.6}>
        <CommentSticker />
      </At>
      <Captions src={`ads/${AD}/c1_founder.words.json`} from={4.6} dur={2.0} trim={4.6} y={0.72} />
      <Flash at={4.65} dur={0.2} />
      <Shot ad={AD} clip="c2_unplug" from={6.6} dur={2.5} trim={0.8} volume={0.7} />
      <Shot ad={AD} clip="c3_toss" from={9.1} dur={1.6} trim={0.3} volume={0.8} />
      <Shot ad={AD} clip="c4_try" from={10.7} dur={3.2} volume={0.7} zoom={[[2.0, 1], [2.5, 1.6]]} origin={[0.5, 0.63]} />
      <Sound src={`ads/${AD}/tryit.wav`} from={10.9} />
      <Captions src={`ads/${AD}/tryit.words.json`} from={10.9} dur={2.6} y={0.72} />
      <Shot ad={AD} clip="c5_close" from={13.9} dur={1.9} volume={0.6} zoom={[[0, 1.05], [1.9, 1.15]]} />
      <Sound src={`ads/${AD}/name.wav`} from={14.05} />
      <EndCard from={14.6} dur={1.2} line="A blocker for people who disable blockers." />
    </Ad>
  );
}
