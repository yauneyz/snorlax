/**
 * zustand store mirroring the authoritative service state (architecture §15). One source of
 * truth for the whole UI. On mount it fetches a snapshot and subscribes to pushed events so
 * the indicator, focus toggle, and pages all react together.
 */

import { create } from 'zustand';
import type { EngineSnapshot, Policy, Profile, ServiceState, Settings } from '@talysman/shared';
import { CONFIRM_MESSAGE_MAX, DEFAULT_PROFILE_ID, DEFAULT_SETTINGS, EMPTY_POLICY } from '@talysman/shared';
import { productFeaturesForEnvironment } from '@talysman/product';
import {
  aiModeStatus,
  appInfo,
  authStatus,
  completeOnboarding,
  devSetEntitlementPlan,
  entitlement,
  onAppEvent,
  onEvent,
  onboardingStatus,
  request,
  resetOnboarding,
  setAiMode as setAiModeRequest,
  setLocalEntitlementEnabled,
  subscriptionDetail,
  type SubscriptionDetailInfo,
  type SubscriptionPlan,
} from '../lib/bridge.js';
import { limitsForPlan, type ProductLimits } from '../../shared/productLimits.js';
import { initSessionReplay } from '../lib/posthog.js';

const SMART_FILTERING_ENABLED = productFeaturesForEnvironment(
  __APP_CONFIG__.APP_ENV,
).smartFiltering;

interface FocusStore {
  ready: boolean;
  usingMock: boolean;
  appVersion: string;
  appEnv: string;
  isLocalRelease: boolean;
  platform: NodeJS.Platform;
  localEntitlementEnabled: boolean;
  signedIn: boolean;
  email?: string;
  /** True while a password-recovery session awaits a new password (reset deep link). */
  passwordRecovery: boolean;
  authError?: string;
  /** False until the first entitlement fetch resolves — UI shows a neutral state meanwhile. */
  entitlementLoaded: boolean;
  subscriptionPlan: SubscriptionPlan;
  entitlementActive: boolean;
  entitlementSource: string;
  /** The entitlement's status, e.g. DEVICE_LIMIT_STATUS when this computer is over the limit. */
  entitlementStatus?: string;
  productLimits: ProductLimits | null;
  /** Display-only subscription snapshot from the web API; undefined when signed out/offline. */
  subscriptionDetail?: SubscriptionDetailInfo;

  /** Anything is being enforced right now (some profile is active). */
  focusActive: boolean;
  keyPresent: boolean;
  /** An active profile is held by a locked schedule window. */
  scheduleLocked: boolean;
  /** Everything the engine reports: profiles and why they're active, overrides, pools, streak. */
  engine: EngineSnapshot;
  /** Every blocking profile the user has defined (from `engine`). */
  profiles: Profile[];
  /** The profile "Turn on focus" (and the tray) latches on. */
  defaultProfileId: string;
  /** The merged policy enforcement applies right now. */
  policy: Policy;
  settings: Settings;
  pairedKeys: ServiceState['pairedKeys'];
  serviceVersion: string;

  /** The override sheet (turn everything off / some things off / pause) is open. */
  overridesOpen: boolean;
  setOverridesOpen: (open: boolean) => void;

  /** Last error surfaced from a request, for transient UI messaging. */
  lastError?: { code: string; message: string };
  /** Transient watchdog warning surfaced as a toast in the UI. */
  watchdogWarning?: { browser: string; pid: number };
  /**
   * The most recent extension heartbeat this session, or undefined if no browser extension has
   * reached the service yet. Strict watchdog sessions beat every ~5s; idle contact is throttled.
   */
  extensionContact?: {
    browser: string;
    pid: number;
    extensionVersion?: string;
    healthy: boolean;
    /** Client clock, epoch ms — only ever compared against other client-clock readings. */
    at: number;
  };

  /** Undefined until the first-run status has been read from main. */
  onboardingComplete?: boolean;
  finishOnboarding: () => Promise<void>;
  /** Dev-only: forget the first run and show the walkthrough again immediately. */
  replayOnboarding: () => Promise<void>;

  /**
   * Effective AI mode: the build ships AI filtering AND the user turned it on in Settings. When
   * false, every AI control is hidden and judged rules are shown as their fallback.
   */
  aiMode: boolean;
  setAiMode: (enabled: boolean) => Promise<void>;

  init: () => Promise<void>;
  refresh: () => Promise<void>;
  refreshAuth: () => Promise<void>;
  /** `fresh` bypasses main's short entitlement cache, for an explicit re-check. */
  refreshEntitlement: (opts?: { fresh?: boolean }) => Promise<void>;
  refreshSubscriptionDetail: () => Promise<void>;
  setDevSubscriptionPlan: (plan: SubscriptionPlan) => Promise<void>;
  setLocalEntitlementEnabled: (enabled: boolean) => Promise<void>;
  setBrowserHandshake: (enabled: boolean) => Promise<void>;
  setTrayIconEnabled: (enabled: boolean) => Promise<void>;
  setStreakBadgeEnabled: (enabled: boolean) => Promise<void>;
  setBlockedSiteStatsEnabled: (enabled: boolean) => Promise<void>;
  setRegexDomainPatternsEnabled: (enabled: boolean) => Promise<void>;
  setRemovalResistantMode: (enabled: boolean) => Promise<void>;
  setConfirmWhenOff: (enabled: boolean, message: string) => Promise<void>;
  clearWatchdogWarning: () => void;
  setError: (e?: { code: string; message: string }) => void;
  applySnapshot: (s: ServiceState) => void;
}

let initialization: Promise<void> | undefined;

const EMPTY_SNAPSHOT: EngineSnapshot = {
  nowMs: 0,
  generation: 0,
  profiles: [],
  defaultProfileId: null,
  anyActive: false,
  overrides: { allOff: null, exempt: null, timed: null, suppressed: [], lockedBypass: [] },
  overridden: false,
  pools: [],
  pendingUnlocks: [],
  streak: { profileId: null, currentDays: 0, bestDays: 0, lastBreakLocalDate: null },
  emergencyLeft: 5,
  emergencyRefillAtMs: null,
  emergencyEnabled: true,
  nextEvents: [],
  poolResetMinute: 0,
};

export const useFocusStore = create<FocusStore>((set, get) => ({
  ready: false,
  usingMock: false,
  appVersion: 'unknown',
  appEnv: 'development',
  isLocalRelease: false,
  platform: 'darwin',
  localEntitlementEnabled: false,
  signedIn: false,
  email: undefined,
  passwordRecovery: false,
  authError: undefined,
  // Unknown until the first fetch resolves; pages render a neutral "Checking…" state. Values
  // below are placeholders (fail-closed) and are not shown while entitlementLoaded is false.
  entitlementLoaded: false,
  subscriptionPlan: 'free',
  entitlementActive: false,
  entitlementSource: 'server',
  productLimits: limitsForPlan('free'),

  focusActive: false,
  keyPresent: false,
  scheduleLocked: false,
  engine: EMPTY_SNAPSHOT,
  profiles: [],
  defaultProfileId: DEFAULT_PROFILE_ID,
  policy: EMPTY_POLICY,
  settings: DEFAULT_SETTINGS,
  pairedKeys: [],
  serviceVersion: 'unknown',
  aiMode: false,

  applySnapshot: (s) =>
    set({
      focusActive: s.focusActive,
      keyPresent: s.keyPresent,
      scheduleLocked: s.scheduleLocked,
      engine: s.engine,
      profiles: s.engine.profiles.map((status) => status.profile),
      defaultProfileId: s.engine.defaultProfileId ?? s.engine.profiles[0]?.profile.id ?? DEFAULT_PROFILE_ID,
      policy: s.policy,
      settings: s.settings,
      pairedKeys: s.pairedKeys,
      serviceVersion: s.serviceVersion,
    }),

  overridesOpen: false,
  setOverridesOpen: (overridesOpen) => set({ overridesOpen }),

  clearWatchdogWarning: () => set({ watchdogWarning: undefined }),

  setError: (lastError) => set({ lastError }),

  finishOnboarding: async () => {
    const status = await completeOnboarding();
    set({ onboardingComplete: status.complete });
  },

  replayOnboarding: async () => {
    const res = await resetOnboarding();
    if (!res.ok) throw new Error(res.message ?? 'Unable to reset the first-run walkthrough.');
    set({ onboardingComplete: false });
  },

  refreshAuth: async () => {
    const status = await authStatus();
    set({
      signedIn: status.signedIn,
      email: status.email,
      passwordRecovery: Boolean(status.passwordRecovery),
      authError: status.authError,
    });
  },

  refreshSubscriptionDetail: async () => {
    if (!get().signedIn) {
      set({ subscriptionDetail: undefined });
      return;
    }
    const res = await subscriptionDetail();
    // Keep the last snapshot on transient failures (offline etc.).
    if (res.ok && res.detail) set({ subscriptionDetail: res.detail });
  },

  refreshEntitlement: async (opts) => {
    const current = await entitlement(opts);
    set({
      entitlementLoaded: true,
      subscriptionPlan: current.plan,
      entitlementActive: current.active,
      entitlementSource: current.source,
      entitlementStatus: current.status,
      productLimits: limitsForPlan(current.plan),
    });
  },

  setDevSubscriptionPlan: async (plan) => {
    const res = await devSetEntitlementPlan(plan);
    if (!res.ok || !res.entitlement) {
      throw new Error(res.message ?? 'Unable to update subscription plan.');
    }

    set({
      subscriptionPlan: res.entitlement.plan,
      entitlementActive: res.entitlement.active,
      entitlementSource: res.entitlement.source,
      entitlementStatus: res.entitlement.status,
      productLimits: limitsForPlan(res.entitlement.plan),
    });
    await get().refresh();
  },

  setLocalEntitlementEnabled: async (enabled) => {
    const res = await setLocalEntitlementEnabled(enabled);
    if (!res.ok || typeof res.enabled !== 'boolean' || !res.entitlement) {
      throw new Error(res.message ?? 'Unable to update the local Pro entitlement.');
    }

    set({
      localEntitlementEnabled: res.enabled,
      subscriptionPlan: res.entitlement.plan,
      entitlementActive: res.entitlement.active,
      entitlementSource: res.entitlement.source,
      entitlementStatus: res.entitlement.status,
      productLimits: limitsForPlan(res.entitlement.plan),
    });
    await get().refresh();
  },

  setBrowserHandshake: async (enabled) => {
    await request('setBrowserHandshake', { enabled });
    // The service emits settingsChanged; optimistically reflect it so the toggle feels instant.
    set((s) => ({ settings: { ...s.settings, browserHandshakeEnabled: enabled } }));
  },

  setAiMode: async (enabled) => {
    const res = await setAiModeRequest(enabled);
    set({ aiMode: SMART_FILTERING_ENABLED && res.enabled });
  },

  setTrayIconEnabled: async (enabled) => {
    await request('setTrayIconEnabled', { enabled });
    set((s) => ({ settings: { ...s.settings, trayIconEnabled: enabled } }));
  },

  setStreakBadgeEnabled: async (enabled) => {
    await request('setStreakBadgeEnabled', { enabled });
    set((s) => ({ settings: { ...s.settings, streakBadgeEnabled: enabled } }));
  },

  setBlockedSiteStatsEnabled: async (enabled) => {
    await request('setBlockedSiteStatsEnabled', { enabled });
    set((s) => ({ settings: { ...s.settings, blockedSiteStatsEnabled: enabled } }));
  },

  setRegexDomainPatternsEnabled: async (enabled) => {
    await request('setRegexDomainPatternsEnabled', { enabled });
    set((s) => ({ settings: { ...s.settings, regexDomainPatternsEnabled: enabled } }));
  },

  setRemovalResistantMode: async (enabled) => {
    await request('setRemovalResistantMode', { enabled });
    // The service emits settingsChanged; optimistically reflect it so the toggle feels instant.
    set((s) => ({ settings: { ...s.settings, removalResistantMode: enabled, removalRecoveryPending: false } }));
  },

  setConfirmWhenOff: async (enabled, message) => {
    await request('setConfirmWhenOff', { enabled, message });
    const confirmMessage = message.trim().slice(0, CONFIRM_MESSAGE_MAX);
    set((s) => ({ settings: { ...s.settings, confirmWhenOffEnabled: enabled, confirmMessage } }));
  },

  refresh: async () => {
    const snap = await request('getState', undefined);
    get().applySnapshot(snap);
  },

  init: async () => {
    if (initialization) return initialization;
    initialization = (async () => {
      const [info, onboarding, aiMode] = await Promise.all([
        appInfo(),
        onboardingStatus(),
        aiModeStatus(),
        get().refreshAuth(),
        get().refreshEntitlement(),
      ]);
      set({
        usingMock: info.usingMock,
        appVersion: info.appVersion,
        appEnv: info.appEnv,
        isLocalRelease: info.isLocalRelease,
        localEntitlementEnabled: info.localEntitlementEnabled,
        platform: info.platform,
        onboardingComplete: onboarding.complete,
        aiMode: SMART_FILTERING_ENABLED && aiMode.enabled,
      });
      void get().refreshSubscriptionDetail();
      initSessionReplay({
        posthogKey: info.posthogKey,
        posthogHost: info.posthogHost,
        isDev: info.isDev,
        isLocalRelease: info.isLocalRelease,
        deviceId: info.deviceId,
      });

      // Subscribe before taking the initial snapshot. If another desktop client changes the daemon
      // during startup, the following getState either includes it or a later event applies it.
      onEvent('stateChanged', ({ state }) => get().applySnapshot(state));
      onEvent('keyPresenceChanged', ({ present }) => set({ keyPresent: present }));
      onEvent('focusChanged', ({ active }) => set({ focusActive: active }));
      onEvent('policyChanged', ({ policy }) => set({ policy }));
      onEvent('settingsChanged', ({ settings }) => set({ settings }));
      onEvent('browserWatchdogWarning', ({ browser, pid }) =>
        set({ watchdogWarning: { browser, pid } }),
      );
      onEvent('extensionHeartbeat', ({ browser, pid, extensionVersion, healthy }) =>
        set({ extensionContact: { browser, pid, extensionVersion, healthy, at: Date.now() } }),
      );
      onEvent('scheduleFired', () => {
        // Schedule boundaries can change focus + lock state; re-pull the snapshot.
        void get().refresh();
      });

      // Main pushes these after sign-in/out and billing deep-link returns, and when the
      // app-blocked popup asks for the override options.
      onAppEvent((event) => {
        if (event === 'openOverrides') {
          set({ overridesOpen: true });
          return;
        }
        void get()
          .refreshAuth()
          .then(() => get().refreshSubscriptionDetail());
        void get().refreshEntitlement();
      });

      await get().refresh();
      set({ ready: true });
    })();
    try {
      await initialization;
    } catch (error) {
      initialization = undefined;
      throw error;
    }
  },
}));
