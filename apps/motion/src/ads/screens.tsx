/**
 * Laptop-screen content for the short-form ads (marketing/short-form).
 *
 * Each composition is what a laptop display shows during one generated shot: 1440×900, a dark
 * desktop, and the real UI — the desktop app's own renderer (RealApp via AppWindow) and the
 * extension's own block page. `marketing/short-form/pipeline/screencomp.py` warps these renders
 * onto the chroma-green screen of the generated footage, frame by frame.
 *
 * Unlike the search-page demos, scenes here hard-cut (a monitor doesn't cross-fade).
 */
import React from 'react';
import { AbsoluteFill, Composition, IFrame, staticFile } from 'remotion';
import { alpha, c, fonts, s } from '../theme';
import { AppWindow } from '../ui/AppWindow';
import { Browser, BROWSER_H, BROWSER_W } from '../ui/Browser';
import { Callout, Pointer, Ring } from '../ui/Pointer';
import { step, track, typed, useTime, ramp } from '../ui/anim';
import type { StateName } from '../fixtures';
import { Img } from 'remotion';
import { RD, RdFeed } from './v07';

export const SCREEN_W = 1440;
export const SCREEN_H = 900;
const FPS = 30;

/** Rendered only inside [from, to) — a hard cut. */
function Cut({ from, to = 1e9, children }: { from: number; to?: number; children: React.ReactNode }) {
  const t = useTime();
  if (t < from || t >= to) return null;
  return <AbsoluteFill>{children}</AbsoluteFill>;
}

function Desktop({ children }: { children: React.ReactNode }) {
  return (
    <AbsoluteFill style={{ background: `radial-gradient(ellipse at 30% 20%, #1d2533 0%, #0d1117 55%, #07090c 100%)`, fontFamily: fonts.sans }}>
      <MenuBar />
      <AbsoluteFill style={{ top: 28 }}>{children}</AbsoluteFill>
    </AbsoluteFill>
  );
}

function MenuBar() {
  return (
    <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 28, background: alpha('#000000', 0.55), display: 'flex', alignItems: 'center', padding: '0 18px', gap: 22, fontSize: 14, color: alpha(c.white, 0.85), zIndex: 5 }}>
      <span style={{ fontWeight: 700 }}>●</span>
      <span style={{ fontWeight: 600 }}>Chrome</span>
      <span>File</span>
      <span>Edit</span>
      <span>View</span>
      <span style={{ marginLeft: 'auto' }}>Tue 11:42 PM</span>
    </div>
  );
}

/** The block page at a readable zoom (the card is the point of the shot). */
function BlockPageZoomed({ zoom = 1.25 }: { zoom?: number }) {
  return (
    <div style={{ width: BROWSER_W, height: BROWSER_H, overflow: 'hidden', background: '#0a0a0a' }}>
      <IFrame
        src={staticFile('extension/blocked.html')}
        style={{ width: BROWSER_W / zoom, height: BROWSER_H / zoom, border: 0, transform: `scale(${zoom})`, transformOrigin: '0 0' }}
      />
    </div>
  );
}

/** A browser at ~maximized size: types `url`, Enter, the block page. */
function BlockedBrowser({ url, typeFrom }: { url: string; typeFrom: number }) {
  return (
    <Browser url={url} typeFrom={typeFrom} title="Website blocked by Talysman" platform="mac" scale={1.04} offset={{ x: 0, y: 0 }}>
      <BlockPageZoomed />
    </Browser>
  );
}

/** Dashboard without the key: pointer to "Turn off", click, refused (the button's own tooltip). */
function Refusal({ at, state = 'focusedNoKey', zoomTo = 1.35 }: { at: number; state?: StateName; zoomTo?: number }) {
  const click = at + 1.5;
  return (
    <AppWindow
      platform="mac"
      state={state}
      scale={1.1}
      offset={{ x: 0, y: 0 }}
      focus="Turn off"
      zoom={[
        { at: click - 0.1, value: 1 },
        { at: click + 0.9, value: zoomTo },
      ]}
      targets={['Turn off', 'NO KEY']}
      overlay={(a) => (
        <>
          <Pointer start={{ x: 860, y: 620 }} anchors={a} keys={[{ at: click - 0.5, to: 'Turn off', travel: 1.0 }, { at: click, to: 'Turn off', click: true, travel: 0.2 }]} />
          <Callout anchor={a['Turn off']} text="Insert your key to turn off the blocker" from={click + 0.3} to={1e9} />
          <Ring anchor={a['NO KEY']} from={click + 0.6} to={1e9} />
        </>
      )}
    />
  );
}

function Focused({ state = 'focusedNoKey', pushTo = 1 }: { state?: StateName; pushTo?: number }) {
  return <AppWindow platform="mac" state={state} scale={1.1} offset={{ x: 0, y: 0 }} focus="FOCUSED" zoom={[{ at: 0, value: 1 }, { at: 4, value: pushTo }]} targets={['NO KEY']} />;
}

/** Key back in: KEY PRESENT, Turn off works, session ends. */
function KeyBackOff({ at }: { at: number }) {
  const t = useTime();
  const click = at + 1.8;
  return (
    <AppWindow
      platform="mac"
      scale={1.1}
      offset={{ x: 0, y: 0 }}
      state={step<StateName>(t, [
        { at: 0, value: 'focusedNoKey' },
        { at: at + 0.5, value: 'focusedKeyBack' },
        { at: click + 0.25, value: 'idle' },
      ])}
      targets={['KEY PRESENT', 'Turn off']}
      overlay={(a) => (
        <>
          <Ring anchor={a['KEY PRESENT']} from={at + 0.6} to={1e9} color={c.success} />
          <Pointer start={{ x: 860, y: 640 }} anchors={a} keys={[{ at: click - 0.4, to: 'Turn off', travel: 1.0 }, { at: click, to: 'Turn off', click: true, travel: 0.2 }]} hideAfter={click + 0.8} />
        </>
      )}
    />
  );
}

/** Idle → Turn on focus → FOCUSED, then the key comes out → NO KEY. */
function TurnOnKeyLeaves({ at }: { at: number }) {
  const t = useTime();
  const click = at + 1.3;
  const out = click + 1.8;
  return (
    <AppWindow
      platform="mac"
      scale={1.1}
      offset={{ x: 0, y: 0 }}
      state={step<StateName>(t, [
        { at: 0, value: 'idle' },
        { at: click + 0.25, value: 'focused' },
        { at: out, value: 'focusedNoKey' },
      ])}
      targets={['Turn on focus', 'KEY PRESENT', 'NO KEY']}
      overlay={(a) => (
        <>
          <Pointer start={{ x: 860, y: 650 }} anchors={a} keys={[{ at: click - 0.4, to: 'Turn on focus', travel: 1.0 }, { at: click, to: 'Turn on focus', click: true, travel: 0.2 }]} hideAfter={click + 0.7} />
          <Ring anchor={a['NO KEY']} from={out + 0.1} to={1e9} />
          <Callout anchor={a['NO KEY']} text="Key unplugged — blocking holds" from={out + 0.3} to={1e9} place="below-end" />
        </>
      )}
    />
  );
}

/** A plain document editor with text being written. */
export function DocEditor({ lines, typeFrom = 0, title = 'Q3 report — draft', cps = 22 }: { lines: string[]; typeFrom?: number; title?: string; cps?: number }) {
  const t = useTime();
  const all = lines.join('\n');
  const shown = typed(all, t, typeFrom, cps);
  return (
    <AbsoluteFill style={{ padding: '20px 40px 30px' }}>
      <div style={{ flex: 1, borderRadius: 12, overflow: 'hidden', background: '#f4f4f2', boxShadow: `0 30px 80px ${alpha(c.black, 0.6)}`, display: 'flex', flexDirection: 'column' }}>
        <div style={{ height: 52, background: '#ffffff', borderBottom: '1px solid #ddd', display: 'flex', alignItems: 'center', padding: '0 22px', gap: 14 }}>
          <span style={{ width: 26, height: 32, borderRadius: 3, background: '#2f6fed' }} />
          <span style={{ fontSize: 18, color: '#222', fontWeight: 500 }}>{title}</span>
          <span style={{ marginLeft: 'auto', fontSize: 14, color: '#888' }}>Saved</span>
        </div>
        <div style={{ flex: 1, display: 'flex', justifyContent: 'center', paddingTop: 30 }}>
          <div style={{ width: 860, background: '#fff', boxShadow: '0 1px 4px rgba(0,0,0,.12)', padding: '60px 80px', fontFamily: 'Georgia, serif', fontSize: 24, lineHeight: 1.65, color: '#1d1d1f', whiteSpace: 'pre-wrap' }}>
            {shown}
            <span style={{ display: 'inline-block', width: 2, height: '1.1em', verticalAlign: 'text-bottom', background: Math.floor(t * 2.2) % 2 ? 'transparent' : '#1d1d1f' }} />
          </div>
        </div>
      </div>
    </AbsoluteFill>
  );
}

const DOC = [
  'Q3 Report — Customer Retention',
  '',
  'Retention improved across every cohort this quarter, driven mostly by the onboarding changes shipped in July. ',
  'The biggest gain came from first-week activation, which rose from 41% to 53%.',
];

/** A generic video site's home grid — a distraction that is NOT blocked (before Talysman). */
export function VideoGrid({ dim = 0 }: { dim?: number }) {
  const thumbs = ['#c2410c', '#0e7490', '#7c3aed', '#be123c', '#15803d', '#a16207', '#1d4ed8', '#9d174d', '#4d7c0f'];
  return (
    <AbsoluteFill style={{ background: '#0f0f0f', padding: '18px 26px', opacity: 1 - dim }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 18, marginBottom: 20 }}>
        <span style={{ fontSize: 22, fontWeight: 700, color: '#fff' }}>▶ VideoTube</span>
        <span style={{ flex: 1, maxWidth: 480, height: 36, borderRadius: 99, border: '1px solid #333', marginLeft: 60 }} />
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 18 }}>
        {thumbs.map((color, i) => (
          <div key={i}>
            <div style={{ height: 150, borderRadius: 12, background: `linear-gradient(135deg, ${color}, ${alpha('#000000', 0.2)})` }} />
            <div style={{ height: 14, width: '85%', marginTop: 10, borderRadius: 6, background: '#3a3a3a' }} />
            <div style={{ height: 12, width: '50%', marginTop: 8, borderRadius: 6, background: '#2a2a2a' }} />
          </div>
        ))}
      </div>
    </AbsoluteFill>
  );
}

/** Two windows side by side: the work doc and a video site. */
function SideBySide() {
  return (
    <AbsoluteFill style={{ flexDirection: 'row' }}>
      <div style={{ width: '50%', position: 'relative' }}>
        <DocEditor lines={DOC} typeFrom={0.3} cps={14} />
      </div>
      <div style={{ width: '50%', position: 'relative', padding: '20px 40px 30px 0' }}>
        <div style={{ position: 'relative', height: '100%', borderRadius: 12, overflow: 'hidden' }}>
          <VideoGrid />
        </div>
      </div>
    </AbsoluteFill>
  );
}

/** Alt-tabbing between the doc and the video site, faster and faster. */
function TabSwitching() {
  const t = useTime();
  const flips = [0.9, 1.6, 2.1, 2.5, 2.8, 3.05, 3.25, 3.45, 3.6, 3.75];
  const onVideo = flips.filter((f) => t >= f).length % 2 === 1;
  return onVideo ? (
    <AbsoluteFill style={{ padding: '20px 40px 30px' }}>
      <div style={{ position: 'relative', height: '100%', borderRadius: 12, overflow: 'hidden' }}>
        <VideoGrid />
      </div>
    </AbsoluteFill>
  ) : (
    <DocEditor lines={DOC} typeFrom={-10} />
  );
}

/** "What if you close the app?" — the window closes; reddit is still blocked. */
function CloseAppRetry() {
  const t = useTime();
  const close = 1.0;
  const shrink = ramp(t, close, 0.35);
  return (
    <>
      <Cut from={0} to={close + 0.4}>
        <AbsoluteFill style={{ opacity: 1 - shrink, transform: `scale(${1 - 0.15 * shrink})` }}>
          <AppWindow platform="mac" state="focusedNoKey" scale={1.1} offset={{ x: 0, y: 0 }} targets={['NO KEY']} overlay={() => <CloseDot at={close} />} />
        </AbsoluteFill>
      </Cut>
      <Cut from={close + 0.9}>
        <BlockedBrowser url="reddit.com" typeFrom={close + 1.0} />
      </Cut>
    </>
  );
}

/** A pointer travelling to the window's red close button and clicking it. */
function CloseDot({ at }: { at: number }) {
  const t = useTime();
  const k = ramp(t, at - 0.8, 0.7);
  const x = 700 + (12 - 700) * k;
  const y = 500 + (-26 - 500) * k;
  const down = t > at && t < at + 0.15;
  return (
    <svg style={{ position: 'absolute', left: x, top: y, overflow: 'visible', transform: `scale(${down ? 0.85 : 1})` }} width="26" height="34" viewBox="0 0 26 34">
      <path d="M1 1 L1 27 L8 21 L13 32 L18 30 L13 19 L23 19 Z" fill="#fff" stroke="#000" strokeWidth="1.6" />
    </svg>
  );
}

/** "What if you restart your entire computer?" — restart, login, and the block page again. */
function RestartRetry() {
  const t = useTime();
  const spin = t * 360;
  return (
    <>
      <Cut from={0} to={0.7}>
        <AppWindow platform="mac" state="focusedNoKey" scale={1.1} offset={{ x: 0, y: 0 }} />
      </Cut>
      <Cut from={0.7} to={2.4}>
        <AbsoluteFill style={{ background: '#000', alignItems: 'center', justifyContent: 'center' }}>
          {t > 1.1 ? (
            <svg width="64" height="64" viewBox="0 0 64 64" style={{ transform: `rotate(${spin}deg)` }}>
              <circle cx="32" cy="32" r="24" fill="none" stroke={alpha(c.white, 0.15)} strokeWidth="5" />
              <path d="M32 8 A24 24 0 0 1 56 32" fill="none" stroke={c.white} strokeWidth="5" strokeLinecap="round" />
            </svg>
          ) : null}
        </AbsoluteFill>
      </Cut>
      <Cut from={2.4}>
        <BlockedBrowser url="reddit.com" typeFrom={2.6} />
      </Cut>
    </>
  );
}

/** A different (unpaired) drive goes in: the OS mounts it, the app still says NO KEY. */
function WrongKey() {
  const t = useTime();
  const mount = 0.6;
  const toast = ramp(t, mount, 0.3) * (1 - ramp(t, mount + 2.6, 0.3));
  return (
    <>
      <Refusal at={1.4} zoomTo={1.25} />
      <div style={{ position: 'absolute', top: 40, right: 24, width: 340, padding: '14px 18px', borderRadius: 14, background: alpha('#2a2d33', 0.96), border: `1px solid ${alpha(c.white, 0.12)}`, color: '#fff', fontFamily: fonts.sans, opacity: toast, transform: `translateX(${(1 - toast) * 40}px)` }}>
        <div style={{ fontSize: 14, fontWeight: 700 }}>USB DRIVE connected</div>
        <div style={{ fontSize: 13, color: alpha(c.white, 0.7), marginTop: 4 }}>“USB DRIVE” was mounted.</div>
      </div>
    </>
  );
}

/** Reddit with its feed (fictional posts over the real page chrome) — before Talysman. */
function RedditFeedScroll() {
  const t = useTime();
  const scroll = Math.max(0, t - 0.8) * 95 + Math.max(0, t - 4) * 120;
  return (
    <Browser url="reddit.com" title="Reddit - Dive into anything" platform="mac" scale={1.04} offset={{ x: 0, y: 0 }}>
      <div style={{ position: 'relative', width: BROWSER_W, height: BROWSER_H, background: RD.bg, overflow: 'hidden' }}>
        <Img src={staticFile(RD.src)} style={{ width: 1280, display: 'block' }} />
        <RdFeed scroll={scroll} />
      </div>
    </Browser>
  );
}

type ScreenDef = { id: string; seconds: number; render: () => React.ReactNode };

export const SCREENS: ScreenDef[] = [
  { id: 'reddit-blocked', seconds: 4, render: () => <BlockedBrowser url="reddit.com" typeFrom={0.4} /> },
  { id: 'youtube-blocked', seconds: 4, render: () => <BlockedBrowser url="youtube.com" typeFrom={0.4} /> },
  {
    id: 'reddit-then-refusal',
    seconds: 7,
    render: () => (
      <>
        <Cut from={0} to={2.8}>
          <BlockedBrowser url="reddit.com" typeFrom={0.3} />
        </Cut>
        <Cut from={2.8}>
          <Refusal at={2.8} />
        </Cut>
      </>
    ),
  },
  {
    id: 'youtube-then-refusal',
    seconds: 10,
    render: () => (
      <>
        <Cut from={0} to={3.0}>
          <BlockedBrowser url="youtube.com" typeFrom={0.4} />
        </Cut>
        <Cut from={3.0}>
          <Refusal at={3.4} zoomTo={1.6} />
        </Cut>
      </>
    ),
  },
  { id: 'reddit-feed-scroll', seconds: 8, render: () => <RedditFeedScroll /> },
  { id: 'app-focused', seconds: 5, render: () => <Focused pushTo={1.15} /> },
  { id: 'app-refusal', seconds: 6, render: () => <Refusal at={0.2} zoomTo={1.5} /> },
  { id: 'close-app-retry', seconds: 5, render: () => <CloseAppRetry /> },
  { id: 'restart-retry', seconds: 6, render: () => <RestartRetry /> },
  { id: 'wrong-key', seconds: 5, render: () => <WrongKey /> },
  { id: 'keyback-off', seconds: 5, render: () => <KeyBackOff at={0.2} /> },
  { id: 'turnon-keyleaves', seconds: 6, render: () => <TurnOnKeyLeaves at={0.2} /> },
  { id: 'app-blocklists', seconds: 4, render: () => <AppWindow platform="mac" state="idle" route="blocklists" scale={1.1} offset={{ x: 0, y: 0 }} /> },
  { id: 'doc-typing', seconds: 8, render: () => <DocEditor lines={DOC} typeFrom={0.3} /> },
  { id: 'doc-side-video', seconds: 5, render: () => <SideBySide /> },
  { id: 'tab-switching', seconds: 5, render: () => <TabSwitching /> },
  {
    id: 'youtube-blocked-then-doc',
    seconds: 6,
    render: () => (
      <>
        <Cut from={0} to={2.8}>
          <BlockedBrowser url="youtube.com" typeFrom={0.3} />
        </Cut>
        <Cut from={2.8}>
          <DocEditor lines={DOC} typeFrom={-3} />
        </Cut>
      </>
    ),
  },
];

export function ScreenCompositions() {
  return (
    <>
      {SCREENS.map((sc) => (
        <Composition
          key={sc.id}
          id={`ad-screen-${sc.id}`}
          component={() => <Desktop>{sc.render()}</Desktop>}
          durationInFrames={s(sc.seconds)}
          fps={FPS}
          width={SCREEN_W}
          height={SCREEN_H}
        />
      ))}
    </>
  );
}

export { track };
