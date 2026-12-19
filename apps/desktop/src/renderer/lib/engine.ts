/**
 * Renderer helpers around the engine protocol: run a command, explain a refusal the way the spec
 * words it (§5.5 — "Insert your key to save — this loosens an active profile and will reset your
 * N-day streak"), and small formatting helpers for engine times.
 */

import {
  ErrorCode,
  profileInput,
  type Command,
  type Gate,
  type Profile,
  type ProfileConfig,
  type ProfileStatus,
  type Streak,
} from '@talysman/shared';
import { request, type BridgeError } from './bridge.js';
import { useFocusStore } from '../store/useFocusStore.js';
import { confirmArming } from './armConfirm.js';

function bridgeError(code: string, message: string): BridgeError {
  const e = new Error(message) as BridgeError;
  e.code = code;
  return e;
}

/** What `command` needs right now (a dry run through the service). */
export async function gateOf(command: Command): Promise<Gate> {
  const result = await request('applyCommand', { command, dryRun: true });
  return result.gate ?? { kind: 'free' };
}

/** A human sentence for a gate that isn't free. */
export function gateMessage(gate: Gate, streakDays: number): string {
  switch (gate.kind) {
    case 'free':
      return '';
    case 'needsKey': {
      const what = gate.relaxations.length > 0 ? ` — ${gate.relaxations.join('; ').toLowerCase()}` : '';
      const streak = streakDays > 0 ? ` This resets your ${streakDays}-day streak.` : '';
      return `Insert your key to do this${what}.${streak}`;
    }
    case 'locked':
      return useFocusStore.getState().engine.emergencyEnabled
        ? `A locked window holds this until ${formatClock(gate.untilMs)}. Only an emergency unlock gets past it.`
        : `A locked window holds this until ${formatClock(gate.untilMs)}. Emergency unlocks are turned off, so nothing gets past it.`;
    case 'denied':
      return gate.message;
  }
}

/**
 * What `command` would commit the user to that only the key could undo (a dry run). Empty when
 * it's freely reversible — or the service is too old to say, or the dry run fails (the real run
 * will report that failure itself).
 */
export async function armingOf(command: Command): Promise<string[]> {
  try {
    const result = await request('applyCommand', { command, dryRun: true });
    return result.arming ?? [];
  } catch (error) {
    // BAD_REQUEST is an older service that doesn't support dry runs — expected, not a fault.
    if ((error as BridgeError).code !== ErrorCode.BAD_REQUEST) {
      const err = error instanceof Error ? error : new Error(String(error));
      void window.api.reportRendererError(`applyCommand dry run failed: ${err.message}`, err.stack);
    }
    return [];
  }
}

/** An empty allow list with a blocking default cuts off web access for apps, too. */
export function blocksInternet(policy: ProfileConfig['policy']): boolean {
  return policy.defaultAction === 'block' && policy.allowedDomains.length === 0;
}

// Detect the transition from the policy itself. The engine's arming list can be
// empty for an inactive profile, and its display strings are not an API.
function internetWarning(command: Command): string | undefined {
  const { profiles, overrides } = useFocusStore.getState().engine;
  if (command.type === 'upsertProfile') {
    const next = command.profile;
    const previous = profiles.find((p) => p.profile.id === next.id)?.profile.config.policy;
    if (!blocksInternet(next.config.policy) || (previous && blocksInternet(previous))) return;
    const count = previous?.allowedDomains.length ?? 0;
    return count
      ? `This clears ${count} allowed ${count === 1 ? 'site' : 'sites'} from “${next.name}”.`
      : `This sets “${next.name}” to block every website.`;
  }
  if (command.type === 'setLatch' && command.on) {
    const target = profiles.find((p) => p.profile.id === command.profileId);
    if (target && !target.activation.active && blocksInternet(target.profile.config.policy)) {
      return `Turning on “${target.profile.name}” will block every website.`;
    }
  }
  if (command.type === 'reenableAll') {
    const returning = new Set([
      ...(overrides.allOff?.priorLatches ?? []),
      ...(overrides.exempt?.priorLatches ?? []),
      ...overrides.suppressed,
      ...overrides.lockedBypass,
    ].map((entry) => entry.profileId));
    const target = profiles.find(({ profile, activation }) =>
      blocksInternet(profile.config.policy) && (activation.paused || returning.has(profile.id)),
    );
    if (target) return `Resuming “${target.profile.name}” will block every website.`;
  }
}

/** Declining a confirmation cancels the command without showing an error. */
export const CANCELLED = 'CANCELLED';

export async function runCommand(command: Command): Promise<void> {
  const warning = internetWarning(command);
  const arming = useFocusStore.getState().keyPresent ? [] : await armingOf(command);
  if ((warning || arming.length) && !(await confirmArming(arming, warning))) {
    throw bridgeError(CANCELLED, '');
  }
  try {
    await request('applyCommand', { command });
  } catch (e) {
    const code = (e as BridgeError).code;
    if (code === ErrorCode.KEY_REQUIRED || code === ErrorCode.LOCKED) {
      const gate = await gateOf(command).catch((gateError: unknown) => {
        const err = gateError instanceof Error ? gateError : new Error(String(gateError));
        void window.api.reportRendererError(`gate lookup failed: ${err.message}`, err.stack);
        return undefined;
      });
      const streak = useFocusStore.getState().engine.streak.currentDays;
      if (gate && gate.kind !== 'free') throw bridgeError(code, gateMessage(gate, streak));
    }
    throw e;
  } finally {
    await useFocusStore.getState().refresh();
  }
}

/** Save a profile's name/colour/config (key-gated when it loosens a committed profile). */
export function saveProfile(profile: Pick<Profile, 'id' | 'name' | 'color'> & { config: ProfileConfig }): Promise<void> {
  return runCommand({ type: 'upsertProfile', profile: profileInput(profile) });
}

export function statusOf(profileId: string): ProfileStatus | undefined {
  return useFocusStore.getState().engine.profiles.find((p) => p.profile.id === profileId);
}

/** Whose streak `streak` is, for labelling it — only worth saying when there's more than one mode. */
export function streakOwner(streak: Streak, profiles: ProfileStatus[]): string | undefined {
  if (profiles.length < 2) return undefined;
  return profiles.find((p) => p.profile.id === streak.profileId)?.profile.name;
}

/** "9:30 AM" (today) or "Tue 9:30 AM" (another day). */
export function formatClock(ms: number, now = Date.now()): string {
  const date = new Date(ms);
  const time = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (new Date(now).toDateString() === date.toDateString()) return time;
  return `${date.toLocaleDateString([], { weekday: 'short' })} ${time}`;
}

/** "midnight" or "3:00 AM": when group unlocks next reset. */
export function formatResetTime(ms: number): string {
  const date = new Date(ms);
  if (date.getHours() === 0 && date.getMinutes() === 0) return 'midnight';
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/** "12 min", "1 h 5 min", "45 s". */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  if (total < 60) return `${total} s`;
  const minutes = Math.round(total / 60);
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** Why a profile is (or isn't) on, in a few words. */
export function activationLabel(status: ProfileStatus, now = Date.now()): string {
  const a = status.activation;
  if (a.paused) return 'paused';
  if (!a.active) return 'off';
  if (a.lockedUntilMs !== null) return `locked until ${formatClock(a.lockedUntilMs, now)}`;
  const window = a.windows[0];
  if (window) return `scheduled until ${formatClock(window.endMs, now)}`;
  return 'on';
}
