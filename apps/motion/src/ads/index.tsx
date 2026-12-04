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
];

export function AdCompositions() {
  return (
    <>
      {ADS.map((ad) => (
        <Composition key={ad.id} id={ad.id} component={ad.component} durationInFrames={Math.round(ad.seconds * AD_FPS)} fps={AD_FPS} width={AD_W} height={AD_H} />
      ))}
    </>
  );
}
