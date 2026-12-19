/**
 * The security boundary (architecture §15). Via contextBridge we expose a small, typed
 * `window.api` and nothing else — no Node, no ipcRenderer, no require leak into the UI.
 *
 * The renderer calls `api.request(method, params)` (typed in lib/bridge.ts) and subscribes
 * to pushed service events via `api.onServiceEvent`.
 */

import { contextBridge, ipcRenderer } from 'electron';
import type { AppRef, TransitionKind, UsageTransition } from '@talysman/shared';
import type { CheckoutPrice, SubscriptionPlan } from '../shared/productLimits.js';
import type { AppPickerItem } from '../shared/appPicker.js';
import type { AiConnectionInput, AiConnectionStatus } from '../main/aiConnection.js';
import type { AppMessage } from '@talysman/product';

const Channels = {
  serviceRequest: 'service:request',
  serviceEvent: 'service:event',
  devToggleKey: 'app:devToggleKey',
  devSimulateExtension: 'app:devSimulateExtension',
  devPushUsageTransition: 'app:devPushUsageTransition',
  entitlement: 'app:entitlement',
  devSetEntitlementPlan: 'app:devSetEntitlementPlan',
  setLocalEntitlementEnabled: 'app:setLocalEntitlementEnabled',
  openExternal: 'app:openExternal',
  appInfo: 'app:info',
  checkForUpdates: 'app:checkForUpdates',
  uninstallService: 'app:uninstallService',
  listInstalledApps: 'app:listInstalledApps',
  authStatus: 'app:authStatus',
  signInGoogle: 'app:signInGoogle',
  signInPassword: 'app:signInPassword',
  signUpPassword: 'app:signUpPassword',
  sendPasswordReset: 'app:sendPasswordReset',
  updatePassword: 'app:updatePassword',
  signOut: 'app:signOut',
  startCheckout: 'app:startCheckout',
  openBillingPortal: 'app:openBillingPortal',
  subscriptionDetail: 'app:subscriptionDetail',
  cancelSubscription: 'app:cancelSubscription',
  resumeSubscription: 'app:resumeSubscription',
  redeemCode: 'app:redeemCode',
  onboardingStatus: 'app:onboardingStatus',
  completeOnboarding: 'app:completeOnboarding',
  resetOnboarding: 'app:resetOnboarding',
  aiModeStatus: 'app:aiModeStatus',
  setAiMode: 'app:setAiMode',
  aiConnectionStatus: 'app:aiConnectionStatus',
  testAiConnection: 'app:testAiConnection',
  reportRendererError: 'app:reportRendererError',
  closePopup: 'app:closePopup',
  openOverrides: 'app:openOverrides',
  devSimulateAppBlocked: 'app:devSimulateAppBlocked',
  appMessages: 'app:appMessages',
  dismissAppMessage: 'app:dismissAppMessage',
  appEvent: 'app:event',
} as const;

export interface OnboardingStatusInfo {
  complete: boolean;
  completedAt?: string;
  version?: number;
}

export interface EntitlementInfo {
  active: boolean;
  plan: SubscriptionPlan;
  source: string;
  /** e.g. DEVICE_LIMIT_STATUS when the account has Pro but this computer is over the limit. */
  status?: string;
}

export interface AuthStatusInfo {
  signedIn: boolean;
  email?: string;
  /** Set while a password-recovery session awaits a new password. */
  passwordRecovery?: boolean;
  /** Friendly error from the latest browser-based authentication callback. */
  authError?: string;
}

export interface SubscriptionDetailInfo {
  hasSubscription: boolean;
  plan: SubscriptionPlan;
  status?: string;
  price?: CheckoutPrice;
  cancelAtPeriodEnd?: boolean;
  currentPeriodEnd?: string;
  canceledAt?: string | null;
}

export type AppEventName =
  | 'authChanged'
  | 'entitlementChanged'
  | 'openOverrides'
  | 'aiConnectionChanged'
  | 'messagesChanged';

export interface ActionResult {
  ok: boolean;
  message?: string;
}

export type UninstallServiceResult =
  | { ok: true }
  | { ok: false; blocked: boolean; message: string };

export type AppUpdateCheckResult =
  | { status: 'up-to-date'; version: string }
  | { status: 'update-available'; version: string }
  | { status: 'unavailable'; message: string }
  | { status: 'error'; message: string };

export interface ServiceResponse {
  ok: boolean;
  result?: unknown;
  code?: string;
  message?: string;
}

const api = {
  /** Issue a typed RPC to the service via main. Returns the unwrapped response envelope. */
  request: (method: string, params: unknown): Promise<ServiceResponse> =>
    ipcRenderer.invoke(Channels.serviceRequest, { method, params }),

  /** Subscribe to pushed service events. Returns an unsubscribe function. */
  onServiceEvent: (cb: (msg: { event: string; payload: unknown }) => void): (() => void) => {
    const listener = (_e: unknown, msg: { event: string; payload: unknown }) => cb(msg);
    ipcRenderer.on(Channels.serviceEvent, listener);
    return () => ipcRenderer.removeListener(Channels.serviceEvent, listener);
  },

  appInfo: (): Promise<{
    appVersion: string;
    appEnv: string;
    isDev: boolean;
    isLocalRelease: boolean;
    localEntitlementEnabled: boolean;
    usingMock: boolean;
    serviceConnected: boolean;
    platform: NodeJS.Platform;
    deviceId: string;
    posthogKey: string;
    posthogHost: string;
  }> => ipcRenderer.invoke(Channels.appInfo),

  checkForUpdates: (): Promise<AppUpdateCheckResult> =>
    ipcRenderer.invoke(Channels.checkForUpdates),

  /** Remove the privileged background service. macOS-only; see uninstaller.ts for why. */
  uninstallService: (): Promise<UninstallServiceResult> =>
    ipcRenderer.invoke(Channels.uninstallService),

  listInstalledApps: (): Promise<AppPickerItem[]> =>
    ipcRenderer.invoke(Channels.listInstalledApps),

  openExternal: (url: string): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke(Channels.openExternal, url),

  /** Dev-only: toggle the simulated USB key when running against the mock service. */
  devToggleKey: (): Promise<{ ok: boolean; present?: boolean; message?: string }> =>
    ipcRenderer.invoke(Channels.devToggleKey),

  /** Dev-only: emit one fake extension heartbeat from the mock service. */
  devSimulateExtension: (): Promise<ActionResult> =>
    ipcRenderer.invoke(Channels.devSimulateExtension),
  /** Dev-only: pretend the mock service just closed a blocked app (shows the unlock popup). */
  devSimulateAppBlocked: (app: AppRef): Promise<ActionResult> =>
    ipcRenderer.invoke(Channels.devSimulateAppBlocked, app),
  /** Close the app-blocked unlock popup window. */
  closePopup: (): Promise<ActionResult> => ipcRenderer.invoke(Channels.closePopup),
  /** Close the popup and open the key-gated override options in the main window. */
  openOverrides: (): Promise<ActionResult> => ipcRenderer.invoke(Channels.openOverrides),

  /** Dev-only: push one fake exact-usage transition into the mock service's usage log. */
  devPushUsageTransition: (
    kind: TransitionKind,
  ): Promise<ActionResult & { transition?: UsageTransition }> =>
    ipcRenderer.invoke(Channels.devPushUsageTransition, kind),

  entitlement: (opts?: { fresh?: boolean }): Promise<EntitlementInfo> =>
    ipcRenderer.invoke(Channels.entitlement, opts),

  /** Dev-only: override the simulated subscription plan. */
  devSetEntitlementPlan: (
    plan: SubscriptionPlan,
  ): Promise<{ ok: boolean; entitlement?: EntitlementInfo; message?: string }> =>
    ipcRenderer.invoke(Channels.devSetEntitlementPlan, plan),

  /** release:local-only: temporarily bypass the signed local Pro entitlement. */
  setLocalEntitlementEnabled: (
    enabled: boolean,
  ): Promise<{
    ok: boolean;
    enabled?: boolean;
    entitlement?: EntitlementInfo;
    message?: string;
  }> => ipcRenderer.invoke(Channels.setLocalEntitlementEnabled, enabled),

  // --- auth ---
  authStatus: (): Promise<AuthStatusInfo> => ipcRenderer.invoke(Channels.authStatus),
  signInGoogle: (): Promise<ActionResult> => ipcRenderer.invoke(Channels.signInGoogle),
  signInPassword: (email: string, password: string): Promise<ActionResult> =>
    ipcRenderer.invoke(Channels.signInPassword, { email, password }),
  signUpPassword: (
    email: string,
    password: string,
    fullName?: string,
  ): Promise<ActionResult & { confirmEmail?: boolean }> =>
    ipcRenderer.invoke(Channels.signUpPassword, { email, password, fullName }),
  sendPasswordReset: (email: string): Promise<ActionResult> =>
    ipcRenderer.invoke(Channels.sendPasswordReset, { email }),
  updatePassword: (password: string): Promise<ActionResult> =>
    ipcRenderer.invoke(Channels.updatePassword, { password }),
  signOut: (): Promise<ActionResult> => ipcRenderer.invoke(Channels.signOut),

  // --- billing ---
  startCheckout: (price: CheckoutPrice): Promise<ActionResult> =>
    ipcRenderer.invoke(Channels.startCheckout, price),
  openBillingPortal: (): Promise<ActionResult> =>
    ipcRenderer.invoke(Channels.openBillingPortal),
  subscriptionDetail: (): Promise<
    ActionResult & { detail?: SubscriptionDetailInfo }
  > => ipcRenderer.invoke(Channels.subscriptionDetail),
  cancelSubscription: (): Promise<ActionResult> =>
    ipcRenderer.invoke(Channels.cancelSubscription),
  resumeSubscription: (): Promise<ActionResult> =>
    ipcRenderer.invoke(Channels.resumeSubscription),
  /** Redeem a complimentary-access code. `granted` is true once the account holds Pro. */
  redeemCode: (code: string): Promise<ActionResult & { granted?: boolean }> =>
    ipcRenderer.invoke(Channels.redeemCode, { code }),

  // --- first run ---
  /** Whether the first-run walkthrough has already been completed on this machine. */
  onboardingStatus: (): Promise<OnboardingStatusInfo> =>
    ipcRenderer.invoke(Channels.onboardingStatus),
  /** Mark the first-run walkthrough as done so it doesn't reappear. */
  completeOnboarding: (): Promise<OnboardingStatusInfo> =>
    ipcRenderer.invoke(Channels.completeOnboarding),
  /** Dev-only: forget the first run so the walkthrough replays on the next launch. */
  resetOnboarding: (): Promise<
    ActionResult & { status?: OnboardingStatusInfo }
  > => ipcRenderer.invoke(Channels.resetOnboarding),

  // --- AI mode ---
  /** Whether the user has turned on AI mode (off by default). */
  aiModeStatus: (): Promise<{ enabled: boolean }> => ipcRenderer.invoke(Channels.aiModeStatus),
  /** Turn AI mode on/off; resolves with the persisted value. */
  setAiMode: (enabled: boolean): Promise<{ enabled: boolean }> =>
    ipcRenderer.invoke(Channels.setAiMode, { enabled }),
  aiConnectionStatus: (): Promise<AiConnectionStatus> => ipcRenderer.invoke(Channels.aiConnectionStatus),
  testAiConnection: (input: AiConnectionInput): Promise<AiConnectionStatus> =>
    ipcRenderer.invoke(Channels.testAiConnection, input),

  /** Report an uncaught renderer error/rejection so it's tracked and pushed like a main-process one. */
  // Never rejects: callers sit in the renderer's `unhandledrejection` listener, so a rejection
  // here would re-enter that listener and report the reporter instead of the original. This is
  // the end of the line (there's no channel left to report on), so it goes to the console, which
  // a dev build shows and a packaged build's devtools still keep.
  reportRendererError: (message: string, stack?: string): Promise<void> =>
    ipcRenderer.invoke(Channels.reportRendererError, { message, stack }).catch((error: unknown) => {
      console.error('[talysman] could not report renderer error', { message, stack }, error);
    }),

  /** Messages pushed to this app from the server; re-pull on the `messagesChanged` app event. */
  appMessages: (): Promise<AppMessage[]> => ipcRenderer.invoke(Channels.appMessages),
  dismissAppMessage: (id: string): Promise<void> => ipcRenderer.invoke(Channels.dismissAppMessage, { id }),

  /** Subscribe to main-pushed auth/entitlement change events. Returns an unsubscribe fn. */
  onAppEvent: (cb: (event: AppEventName) => void): (() => void) => {
    const listener = (_e: unknown, msg: { event: AppEventName }) => cb(msg.event);
    ipcRenderer.on(Channels.appEvent, listener);
    return () => ipcRenderer.removeListener(Channels.appEvent, listener);
  },
};

export type TalysmanApi = typeof api;

contextBridge.exposeInMainWorld('api', api);
