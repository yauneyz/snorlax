/**
 * 07 — "Social media without the algorithm" (marketing/short-form/videos/07-delete-the-feed).
 *
 * AFTER frames are the real captures of Instagram/Reddit with Talysman's site rules applied
 * (public/media/browser-*-no-feed.png, staged from apps/web). BEFORE frames are those same
 * captures with a fictional feed (made-up accounts, generated photos) scrolling in the column
 * the rule empties. The how-to is the real desktop app's Blocklists page: Soft blocks →
 * Instagram on, which applies the catalog defaults (Home feed, Explore & Reels, Stories and
 * Suggestions hidden; Search and DMs kept).
 */
import React, { useLayoutEffect, useRef, useState } from 'react';
import { AbsoluteFill, Img, continueRender, delayRender, interpolate, staticFile } from 'remotion';
import type { ServiceState } from '@talysman/shared';
import App from '../../../desktop/src/renderer/App';
import { useFocusStore } from '../../../desktop/src/renderer/store/useFocusStore';
import { applyDesktopPaletteOverrides } from '../../../desktop/src/renderer/lib/desktopPalette';
import { limitsForPlan } from '../../../desktop/src/shared/productLimits';
import '../../../desktop/src/renderer/styles/globals.css';
import { FIXTURES } from '../fixtures';
import { APP_H, APP_W } from '../ui/RealApp';
import { measure, type Rect } from '../ui/Pointer';
import { c } from '../theme';
import { Ad, At, Hook, Sound, useLocal, Flash } from './kit';

const AD = '07-delete-the-feed';
export const V07_SECONDS = 15.5;

// ── pages (1280-px base coordinates) ─────────────────────────────────────────
const IG = { src: 'media/browser-instagram-no-feed.png', h: 719, col: [405, 875] as const, bg: '#0c1014' };
export const RD = { src: 'media/browser-reddit-no-feed.png', h: 655, col: [392, 848] as const, top: 66, bg: '#0b1416' };

/** A page at 1280-px base width, framed so (cx, cy) sits at the frame's (fx, fy). */
function PageView({ cx, cy, k, fy = 0.52, children }: { cx: number; cy: number; k: number; fy?: number; children: React.ReactNode }) {
  return (
    <AbsoluteFill style={{ background: '#000', overflow: 'hidden' }}>
      <div style={{ position: 'absolute', left: 540 - cx * k, top: 1920 * fy - cy * k, width: 1280, transform: `scale(${k})`, transformOrigin: '0 0' }}>{children}</div>
    </AbsoluteFill>
  );
}

const IG_POSTS = [
  { user: 'maya.outdoors', img: 'ig4', likes: '18,204', cap: 'woke up at 4am for this and it was worth it' },
  { user: 'brunchclub.nyc', img: 'ig2', likes: '7,912', cap: 'sunday reset 🥞' },
  { user: 'theo.skates', img: 'ig5', likes: '3,388', cap: 'finally landed it' },
  { user: 'goldie.the.pup', img: 'ig1', likes: '41,067', cap: 'first fall 🍂' },
  { user: 'jules.wanders', img: 'ig3', likes: '9,450', cap: 'summer never ended' },
  { user: 'coffee.hours', img: 'ig6', likes: '2,119', cap: 'my office today' },
  { user: 'nightcity.walks', img: 'ig7', likes: '22,876', cap: 'shibuya in the rain' },
  { user: 'liftwithleo', img: 'ig8', likes: '5,604', cap: 'day 212' },
];

function Icon({ d, size = 24 }: { d: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="#f5f5f5" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}
const HEART = 'M12 20s-7-4.4-9.3-8.6C1.2 8.6 3 5 6.5 5c2 0 3.5 1.2 5.5 3.3C14 6.2 15.5 5 17.5 5 21 5 22.8 8.6 21.3 11.4 19 15.6 12 20 12 20z';
const BUBBLE = 'M20 12a8 8 0 1 1-3.1-6.3A8 8 0 0 1 20 12zm0 0l1 6-5.3-2';
const SEND = 'M22 3L11 13M22 3l-7 18-4-8-8-4z';
const SAVE = 'M6 3h12v18l-6-5-6 5z';

function IgFeed({ scroll }: { scroll: number }) {
  const [x0, x1] = IG.col;
  const w = x1 - x0;
  const postH = w + 150;
  return (
    <div style={{ position: 'absolute', left: x0 - 20, top: 0, width: w + 40, height: IG.h, background: IG.bg, overflow: 'hidden' }}>
      <div style={{ position: 'absolute', left: 20, top: 24 - scroll, width: w, fontFamily: 'Helvetica, Arial, sans-serif', color: '#f5f5f5' }}>
        {[...IG_POSTS, ...IG_POSTS].map((p, i) => (
          <div key={i} style={{ height: postH, borderBottom: '1px solid #262626', marginBottom: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, height: 44 }}>
              <span style={{ width: 32, height: 32, borderRadius: 99, padding: 2, background: 'linear-gradient(45deg,#f9a825,#e91e63,#9c27b0)' }}>
                <Img src={staticFile(`ads/${AD}/${p.img}.png`)} style={{ width: 28, height: 28, borderRadius: 99, objectFit: 'cover', border: '2px solid #000' }} />
              </span>
              <span style={{ fontWeight: 700, fontSize: 14 }}>{p.user}</span>
              <span style={{ color: '#a8a8a8', fontSize: 14 }}>• {1 + (i % 9)}h</span>
            </div>
            <Img src={staticFile(`ads/${AD}/${p.img}.png`)} style={{ width: w, height: w, objectFit: 'cover', borderRadius: 4, display: 'block' }} />
            <div style={{ display: 'flex', gap: 14, padding: '10px 0 6px' }}>
              <Icon d={HEART} />
              <Icon d={BUBBLE} />
              <Icon d={SEND} />
              <span style={{ marginLeft: 'auto' }}>
                <Icon d={SAVE} />
              </span>
            </div>
            <div style={{ fontSize: 14, fontWeight: 700 }}>{p.likes} likes</div>
            <div style={{ fontSize: 14, marginTop: 4 }}>
              <b>{p.user}</b> {p.cap}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

const RD_POSTS = [
  { sub: 'r/mildlyinteresting', img: 'rd2', title: 'This bike has been chained to the same wall since 2009', up: '24.1k', com: '612' },
  { sub: 'r/cats', img: 'rd1', title: 'Caught him red-handed. He shows no remorse.', up: '51.3k', com: '1.2k' },
  { sub: 'r/FoodPorn', img: 'rd3', title: 'My grandma’s lasagna recipe, finally got it right', up: '18.7k', com: '934' },
  { sub: 'r/battlestations', img: 'rd4', title: 'Three years of upgrades. Wife says it’s “a lot”.', up: '9.8k', com: '1.6k' },
];

export function RdFeed({ scroll }: { scroll: number }) {
  const [x0, x1] = RD.col;
  const w = x1 - x0;
  return (
    <div style={{ position: 'absolute', left: x0, top: RD.top, width: w, height: RD.h - RD.top, background: RD.bg, overflow: 'hidden' }}>
      <div style={{ position: 'absolute', left: 0, top: 8 - scroll, width: w, fontFamily: 'Helvetica, Arial, sans-serif', color: '#d7dadc' }}>
        {[...RD_POSTS, ...RD_POSTS, ...RD_POSTS].map((p, i) => (
          <div key={i} style={{ padding: '10px 12px 14px', borderBottom: '1px solid #2a3236' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: '#9aa4a8' }}>
              <span style={{ width: 20, height: 20, borderRadius: 99, background: ['#ff4500', '#0dd3bb', '#ffb000', '#7193ff'][i % 4] }} />
              <b style={{ color: '#d7dadc' }}>{p.sub}</b> • {2 + (i % 7)}h
            </div>
            <div style={{ fontSize: 17, fontWeight: 700, margin: '8px 0', color: '#f2f4f5', lineHeight: 1.25 }}>{p.title}</div>
            <Img src={staticFile(`ads/${AD}/${p.img}.png`)} style={{ width: w - 24, height: 290, objectFit: 'cover', borderRadius: 14, display: 'block' }} />
            <div style={{ display: 'flex', gap: 10, marginTop: 10, fontSize: 12, fontWeight: 700 }}>
              <span style={{ background: '#1a282d', borderRadius: 99, padding: '6px 12px' }}>⇧ {p.up} ⇩</span>
              <span style={{ background: '#1a282d', borderRadius: 99, padding: '6px 12px' }}>💬 {p.com}</span>
              <span style={{ background: '#1a282d', borderRadius: 99, padding: '6px 12px' }}>Share</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Instagram({ feed, speed = 1500, k = 1.95, cx = 640, cy = 330 }: { feed: boolean; speed?: number; k?: number; cx?: number; cy?: number }) {
  const t = useLocal();
  return (
    <PageView cx={cx} cy={cy} k={k}>
      <Img src={staticFile(IG.src)} style={{ width: 1280, display: 'block' }} />
      {feed ? <IgFeed scroll={t * speed} /> : null}
    </PageView>
  );
}

function Reddit({ feed, speed = 1300, k = 1.95 }: { feed: boolean; speed?: number; k?: number }) {
  const t = useLocal();
  return (
    <PageView cx={620} cy={330} k={k}>
      <Img src={staticFile(RD.src)} style={{ width: 1280, display: 'block' }} />
      {feed ? <RdFeed scroll={t * speed} /> : null}
    </PageView>
  );
}

// ── the real app, with a state built for this video ────────────────────────────────────────

/** `idle` with Instagram un-hard-blocked, and Instagram's soft block off or on (catalog defaults). */
function softState(instagramOn: boolean): ServiceState {
  const s = structuredClone(FIXTURES.states.idle) as ServiceState & { engine: { profiles: { profile: { config: { policy: { blockedDomains: string[]; sites: Record<string, unknown> } } } }[] } };
  for (const p of s.engine.profiles) {
    const policy = p.profile.config.policy;
    policy.blockedDomains = policy.blockedDomains.filter((d) => d !== 'instagram.com');
    policy.sites = instagramOn ? { instagram: { features: {} }, ...policy.sites } : { ...policy.sites };
  }
  return s;
}
const OFF = softState(false);
const ON = softState(true);

function useAppState(state: ServiceState) {
  globalThis.__motionState = state;
  Date.now = () => state.engine.nowMs;
  useLayoutEffect(() => {
    useFocusStore.setState({
      ready: true,
      onboardingComplete: true,
      signedIn: true,
      entitlementLoaded: true,
      subscriptionPlan: 'pro',
      entitlementActive: true,
      productLimits: limitsForPlan('pro'),
      usingMock: false,
      overridesOpen: false,
    });
    useFocusStore.getState().applySnapshot(state);
  }, [state]);
}

/**
 * Blocklists → Soft blocks open → Instagram selected (clicked once on mount, so every render
 * worker starts from the same UI), then the switch flips at `flip` (state OFF → ON).
 */
function SoftBlocksApp({ flip }: { flip: number }) {
  const t = useLocal();
  const on = t >= flip;
  useAppState(on ? ON : OFF);
  const root = useRef<HTMLDivElement>(null);
  const [handle] = useState(() => delayRender('open soft blocks'));
  const [anchors, setAnchors] = useState<{ sw?: Rect; feed?: Rect }>({});

  useLayoutEffect(() => {
    if (root.current) applyDesktopPaletteOverrides(root.current);
    let tries = 0;
    const tick = () => {
      const el = root.current;
      const header = el && [...el.querySelectorAll<HTMLElement>('[role="button"]')].find((b) => b.textContent?.includes('Soft blocks'));
      if (!header) {
        if (tries++ < 200) requestAnimationFrame(tick);
        else continueRender(handle);
        return;
      }
      header.click();
      requestAnimationFrame(() => {
        const ig = [...el!.querySelectorAll('button')].find((b) => b.textContent?.trim().startsWith('Instagram'));
        ig?.click();
        requestAnimationFrame(() => continueRender(handle));
      });
    };
    tick();
  }, [handle]);

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const sw = el.querySelector<HTMLElement>('[aria-label="Soft block Instagram"]');
    const box = el.getBoundingClientRect();
    const scale = box.width / el.offsetWidth || 1;
    const rel = (r: DOMRect): Rect => ({ x: (r.left - box.left) / scale, y: (r.top - box.top) / scale, w: r.width / scale, h: r.height / scale });
    const next = { sw: sw ? rel(sw.getBoundingClientRect()) : undefined, feed: measure(el, 'Home feed') ?? undefined };
    if (JSON.stringify(next) !== JSON.stringify(anchors)) setAnchors(next);
  });

  // framing: whole window → zoom onto the Soft blocks panel
  const k = interpolate(t, [0, 0.8], [0.86, 1.14], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: (x) => 1 - Math.pow(1 - x, 3) });
  const fx = interpolate(t, [0, 0.8], [APP_W / 2, 700], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const fy = interpolate(t, [0, 0.8], [APP_H / 2, 430], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });

  const sw = anchors.sw;
  const ptrFrom = { x: 760, y: 600 };
  const ptrTo = sw ? { x: sw.x + sw.w / 2, y: sw.y + sw.h / 2 } : ptrFrom;
  const pk = interpolate(t, [flip - 1.1, flip - 0.15], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: (x) => 1 - Math.pow(1 - x, 3) });
  const px = ptrFrom.x + (ptrTo.x - ptrFrom.x) * pk;
  const py = ptrFrom.y + (ptrTo.y - ptrFrom.y) * pk;
  const down = t > flip - 0.1 && t < flip + 0.08;
  const feed = anchors.feed;

  return (
    <AbsoluteFill style={{ background: '#05070a' }}>
      <div style={{ position: 'absolute', left: 540 - fx * k, top: 960 - fy * k, width: APP_W, height: APP_H, transform: `scale(${k})`, transformOrigin: '0 0', borderRadius: 12, overflow: 'hidden', boxShadow: '0 30px 90px rgba(0,0,0,.7)' }}>
        <div ref={root} className="motion-desktop" style={{ position: 'relative', width: APP_W, height: APP_H }}>
          <App key="blocklists" initialRoute="blocklists" />
          {/* pointer */}
          <svg style={{ position: 'absolute', left: px - 3, top: py - 2, overflow: 'visible', transform: `scale(${down ? 0.85 : 1})` }} width="22" height="30" viewBox="0 0 26 34">
            <path d="M1 1 L1 27 L8 21 L13 32 L18 30 L13 19 L23 19 Z" fill="#fff" stroke="#000" strokeWidth="1.6" />
          </svg>
          {on && feed ? (
            <div style={{ position: 'absolute', left: feed.x - 10, top: feed.y - 6, width: 520, height: feed.h + 12, borderRadius: 8, border: `2px solid ${c.success}`, opacity: interpolate(t, [flip + 0.25, flip + 0.45], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }) }} />
          ) : null}
        </div>
      </div>
    </AbsoluteFill>
  );
}

/** Pulsing rings on Instagram's search + Messages (what the rule keeps). */
function KeepParts() {
  const t = useLocal();
  const ring = (x: number, y: number, w: number, h: number, delay: number) => {
    const o = interpolate(t, [delay, delay + 0.2], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
    const s = 1 + 0.06 * Math.sin((t - delay) * 6);
    return <div style={{ position: 'absolute', left: x, top: y, width: w, height: h, borderRadius: 14, border: `3px solid ${c.success}`, opacity: o, transform: `scale(${s})` }} />;
  };
  // pan: the nav's search icon first, then the Messages pill
  const ease = (x: number) => 1 - Math.pow(1 - x, 3);
  const p = interpolate(t, [1.2, 1.8], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: ease });
  const cx = 250 + (1010 - 250) * p;
  const cy = 360 + (600 - 360) * p;
  return (
    <PageView cx={cx} cy={cy} k={1.9} fy={0.5}>
      <Img src={staticFile(IG.src)} style={{ width: 1280, display: 'block' }} />
      {ring(2, 306, 36, 32, 0.25)}
      {ring(1100, 662, 168, 42, 1.85)}
    </PageView>
  );
}

export function V07() {
  return (
    <Ad>
      <Sound src={`ads/${AD}/music.wav`} from={0} volume={0.55} />
      {/* 0–2 BEFORE / 2–4 AFTER */}
      <At from={0} dur={2.1}>
        <Instagram feed speed={1700} />
      </At>
      <At from={2.1} dur={2.1}>
        <Instagram feed={false} />
      </At>
      <Flash at={2.1} />
      <Sound src={`ads/${AD}/click.wav`} from={2.08} />
      {/* 4.2–8.4 HOW: the real app */}
      <At from={4.2} dur={4.2}>
        <SoftBlocksApp flip={2.0} />
      </At>
      <Sound src={`ads/${AD}/click.wav`} from={6.2} volume={0.8} />
      {/* 8.4–10.2 Instagram again: feed → gone */}
      <At from={8.4} dur={0.8}>
        <Instagram feed speed={1700} />
      </At>
      <At from={9.2} dur={1.2}>
        <Instagram feed={false} />
      </At>
      <Flash at={9.2} />
      <Sound src={`ads/${AD}/click.wav`} from={9.18} />
      {/* 10.4–12.4 Reddit: feed → gone */}
      <At from={10.4} dur={0.9}>
        <Reddit feed speed={1500} />
      </At>
      <At from={11.3} dur={1.3}>
        <Reddit feed={false} />
      </At>
      <Flash at={11.3} />
      <Sound src={`ads/${AD}/click.wav`} from={11.28} />
      {/* 12.6–15.5 keep the useful parts */}
      <At from={12.6} dur={2.9}>
        <KeepParts />
      </At>

      <Hook text="You can use social media without the endless feed." from={0} dur={2.1} y={0.16} size={60} />
      <Hook text="Before" from={0} dur={2.1} y={0.84} size={72} variant="outline" />
      <Hook text="After" from={2.1} dur={2.1} y={0.84} size={72} variant="outline" />
      <Hook text="Here's how" from={4.2} dur={2.0} y={0.16} size={64} />
      <Hook text="Block the feed" from={6.2} dur={2.2} y={0.16} size={64} />
      <Hook text="Gone." from={9.2} dur={1.2} y={0.84} size={84} variant="outline" />
      <Hook text="Gone." from={11.3} dur={1.3} y={0.84} size={84} variant="outline" />
      <Hook text="Keep the useful parts." from={12.6} dur={2.9} y={0.16} size={64} />
      <Hook text={'Search ✓   Messages ✓'} from={13.3} dur={2.2} y={0.84} size={60} variant="outline" />
    </Ad>
  );
}
