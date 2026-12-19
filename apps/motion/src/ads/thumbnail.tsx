/**
 * YouTube Shorts / TikTok cover for an ad: one frame of a published clip (no captions) with a
 * big, legible title. Rendered by `make.py <id> thumbnail` from the spec's `thumbnail:` block
 * as a still → videos/<id>/<id>-thumbnail.jpg.
 *
 * Keep text inside the middle of the frame (y ≈ 12–62 %): feeds and the Shorts shelf crop the
 * edges, and the bottom is covered by the platform UI.
 */
import { AbsoluteFill, OffthreadVideo, staticFile } from 'remotion';
import { Ad, Hook, SERIF, f, useSerif } from './kit';

export type ThumbProps = {
  ad: string;
  clip: string;
  /** Seconds into the published clip. */
  at: number;
  zoom?: number;
  origin?: [number, number];
  /** `doc`: serif kicker / italic title / subtitle (documentary look). `box`: TikTok white pills. */
  style?: 'doc' | 'box';
  kicker?: string;
  title: string;
  sub?: string;
  /** Vertical centre of the text block, fraction of the frame height. */
  y?: number;
};

export const THUMB_DEFAULTS: ThumbProps = { ad: '16-the-reddit-ritual', clip: 'stare', at: 5.2, title: 'Homo procrastinatus' };

export function Thumbnail(props: ThumbProps) {
  useSerif();
  const { ad, clip, at, zoom = 1, origin = [0.5, 0.5], style = 'box', kicker, title, sub, y = 0.24 } = props;
  return (
    <Ad>
      <AbsoluteFill style={{ overflow: 'hidden' }}>
        <OffthreadVideo
          src={staticFile(`ads/${ad}/${clip}.mp4`)}
          startFrom={f(at)}
          muted
          style={{ width: '100%', height: '100%', objectFit: 'cover', transform: `scale(${zoom})`, transformOrigin: `${origin[0] * 100}% ${origin[1] * 100}%` }}
        />
      </AbsoluteFill>
      {/* lift contrast where the text sits; soft vignette */}
      <AbsoluteFill
        style={{
          background: `linear-gradient(180deg, rgba(0,0,0,.15) 0%, rgba(0,0,0,.6) ${Math.max(0, y * 100 - 14)}%, rgba(0,0,0,.6) ${y * 100 + 12}%, rgba(0,0,0,0) ${y * 100 + 30}%), radial-gradient(ellipse 80% 65% at 50% 55%, rgba(0,0,0,0) 55%, rgba(0,0,0,.45) 100%)`,
        }}
      />
      {style === 'doc' ? <DocTitle kicker={kicker} title={title} sub={sub} y={y} /> : <Hook text={title} from={0} dur={1} y={y} size={84} pop={false} />}
      {style === 'box' && sub ? <Hook text={sub} from={0} dur={1} y={y + 0.115} size={56} variant="dark" pop={false} /> : null}
    </Ad>
  );
}

const SHADOW = '0 3px 6px rgba(0,0,0,.9), 0 0 28px rgba(0,0,0,.6)';

function DocTitle({ kicker, title, sub, y }: { kicker?: string; title: string; sub?: string; y: number }) {
  return (
    <AbsoluteFill style={{ alignItems: 'center' }}>
      <div style={{ position: 'absolute', top: `${y * 100}%`, transform: 'translateY(-50%)', width: 980, textAlign: 'center', color: '#fff', textShadow: SHADOW, fontFamily: SERIF }}>
        {kicker ? (
          <>
            <div style={{ fontSize: 40, letterSpacing: 14, fontWeight: 600, opacity: 0.9 }}>{kicker}</div>
            <div style={{ width: 110, height: 2, background: 'rgba(255,255,255,.8)', margin: '22px auto 18px' }} />
          </>
        ) : null}
        <div style={{ fontSize: 128, fontStyle: 'italic', fontWeight: 600, lineHeight: 1.0 }}>{title}</div>
        {sub ? <div style={{ fontSize: 54, fontWeight: 500, marginTop: 26, lineHeight: 1.15 }}>{sub}</div> : null}
      </div>
    </AbsoluteFill>
  );
}
