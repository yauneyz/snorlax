/**
 * The 9:16 short-form ads. Each is built by `marketing/short-form/pipeline/make.py <id>` from
 * marketing/short-form/videos/<id>/spec.yaml; the composition here is the edit.
 */
import React from 'react';
import { Composition } from 'remotion';
import { AD_FPS, AD_H, AD_W } from './kit';
import { V01, V01_SECONDS } from './v01';
import { V07, V07_SECONDS } from './v07';
import { V02, V02_SECONDS } from './v02';
import { V03, V03_SECONDS } from './v03';
import { V04, V04_SECONDS } from './v04';
import { V05, V05_SECONDS } from './v05';
import { V06, V06_SECONDS } from './v06';
import { V10, V10_SECONDS } from './v10';
import { V08, V08_SECONDS } from './v08';
import { V09, V09_SECONDS } from './v09';
import { V11, V11_SECONDS } from './v11';
import { V12, V12_SECONDS } from './v12';
import { V13, V13_SECONDS } from './v13';
import { V14, V14_SECONDS } from './v14';
import { V15, V15_SECONDS } from './v15';
import { V16, V16_SECONDS } from './v16';
import { V17, V17_SECONDS } from './v17';
import { V18, V18_SECONDS } from './v18';
import { V19, V19_SECONDS } from './v19';
import { V20, V20_SECONDS } from './v20';
import { V21, V21_SECONDS } from './v21';
import { V22, V22_SECONDS } from './v22';
import { EP1, EP2, EP3, EP4 } from './cte';
import { THUMB_DEFAULTS, Thumbnail } from './thumbnail';

const ADS: { id: string; component: React.FC; seconds: number }[] = [
  { id: 'ad-01-bathroom-key', component: V01, seconds: V01_SECONDS },
  { id: 'ad-07-delete-the-feed', component: V07, seconds: V07_SECONDS },
  { id: 'ad-02-regretting-yesterday-me', component: V02, seconds: V02_SECONDS },
  { id: 'ad-03-key-in-the-car', component: V03, seconds: V03_SECONDS },
  { id: 'ad-04-removable-off-button', component: V04, seconds: V04_SECONDS },
  { id: 'ad-05-two-guys-same-deadline', component: V05, seconds: V05_SECONDS },
  { id: 'ad-06-off-your-chair', component: V06, seconds: V06_SECONDS },
  { id: 'ad-08-my-friend-built-this', component: V08, seconds: V08_SECONDS },
  { id: 'ad-09-make-the-decision-once', component: V09, seconds: V09_SECONDS },
  { id: 'ad-10-literally-why-i-built-this', component: V10, seconds: V10_SECONDS },
  { id: 'ad-11-it-survived', component: V11, seconds: V11_SECONDS },
  { id: 'ad-12-what-did-she-hand-the-barista', component: V12, seconds: V12_SECONDS },
  { id: 'ad-13-grwm-roommate-has-my-key', component: V13, seconds: V13_SECONDS },
  { id: 'ad-14-girl-math', component: V14, seconds: V14_SECONDS },
  { id: 'ad-15-my-5-to-9', component: V15, seconds: V15_SECONDS },
  { id: 'ad-16-the-reddit-ritual', component: V16, seconds: V16_SECONDS },
  { id: 'ad-17-my-ex-could-lock-in', component: V17, seconds: V17_SECONDS },
  { id: 'ad-18-snacks-like-a-housewife', component: V18, seconds: V18_SECONDS },
  { id: 'ad-19-he-ruined-other-men', component: V19, seconds: V19_SECONDS },
  { id: 'ad-20-work-on-your-attention-spans', component: V20, seconds: V20_SECONDS },
  { id: 'ad-21-studying-for-finals', component: V21, seconds: V21_SECONDS },
  { id: 'ad-22-procrastination-equation', component: V22, seconds: V22_SECONDS },
  { id: 'ad-23-cte-expectancy', component: EP1.Comp, seconds: EP1.seconds },
  { id: 'ad-24-cte-value', component: EP2.Comp, seconds: EP2.seconds },
  { id: 'ad-25-cte-impulsiveness', component: EP3.Comp, seconds: EP3.seconds },
  { id: 'ad-26-cte-delay', component: EP4.Comp, seconds: EP4.seconds },
];

export function AdCompositions() {
  return (
    <>
      {ADS.map((ad) => (
        <Composition key={ad.id} id={ad.id} component={ad.component} durationInFrames={Math.round(ad.seconds * AD_FPS)} fps={AD_FPS} width={AD_W} height={AD_H} />
      ))}
      {/* covers: rendered as stills with props from each spec's `thumbnail:` (make.py <id> thumbnail) */}
      <Composition id="ad-thumbnail" component={Thumbnail} durationInFrames={1} fps={AD_FPS} width={AD_W} height={AD_H} defaultProps={THUMB_DEFAULTS} />
    </>
  );
}
