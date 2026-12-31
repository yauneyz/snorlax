/**
 * Real NDJSON-RPC client over the platform IPC endpoint to the privileged service
 * (architecture §6). One line = one message. Auto-reconnects if the service restarts, and
 * re-emits the latest state to subscribers on reconnect.
 *
 * Node's `net.connect({ path })` works for Windows named pipes and Unix-domain sockets.
 */

import { execFile } from 'node:child_process';
import net from 'node:net';
import {
  type EventMessage,
  type EventName,
  type EventPayload,
  type Method,
  type Params,
  type Result,
  type RpcRequest,
  type RpcResponse,
} from '@talysman/shared';
import { logger } from '../logging.js';
import { flushEvents, track } from '../analytics.js';
import type { ServiceConnection, ServiceError } from './connection.js';

const RECONNECT_DELAY_MS = 1500;
const RPC_TIMEOUT_MS = 15_000;
/**
 * `connect()` resolves only on success — it never rejects, because a dead service is expected to
 * come back and the reconnect loop keeps trying. The cost is that a service which never arrives
 * leaves the UI on "Connecting…" forever with nothing in the log to say why. Report it once.
 */
const CONNECT_STUCK_MS = 15_000;

interface Pending {
  method: Method;
  resolve: (value: unknown) => void;
  reject: (err: ServiceError) => void;
  timeout: NodeJS.Timeout;
}

type Listener = (payload: unknown) => void;

function makeError(code: string, message: string): ServiceError {
  const e = new Error(message) as ServiceError;
  e.code = code;
  return e;
}

export class PipeServiceConnection implements ServiceConnection {
  connected = false;

  private socket: net.Socket | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private listeners = new Map<EventName, Set<Listener>>();
  private closed = false;
  private connectWaiters: Array<() => void> = [];
  private stuckTimer: NodeJS.Timeout | null = null;
  /** When the last live connection dropped; cleared once a reconnect is reported. */
  private disconnectedAt: number | null = null;
  private incident?: string;
  private attempts = 0;
  private lastPing?: Result<'ping'>;
  private lastPingAt?: number;
  private focusActive?: boolean;
  private outageTimer?: NodeJS.Timeout;
  private connectedAt: number | null = null;

  constructor(private readonly pipePath: string) {}

  connect(): Promise<void> {
    this.closed = false;
    this.open();
    if (this.connected) return Promise.resolve();
    if (this.stuckTimer === null) {
      this.stuckTimer = setTimeout(() => {
        this.stuckTimer = null;
        if (!this.connected) {
          logger.error(
            `[service] still not connected to ${this.pipePath} after ${CONNECT_STUCK_MS}ms; ` +
              'the UI stays on "Connecting…" until this succeeds. Check that the privileged ' +
              'service is running and that the endpoint exists.',
          );
        }
      }, CONNECT_STUCK_MS);
      this.stuckTimer.unref?.();
    }
    return new Promise((resolve) => this.connectWaiters.push(resolve));
  }

  private clearStuckTimer(): void {
    if (this.stuckTimer !== null) {
      clearTimeout(this.stuckTimer);
      this.stuckTimer = null;
    }
  }

  private open(): void {
    // A socket object represents both an in-progress connect and a live connection. Keeping one
    // here prevents repeated connect() calls and reconnect timers from opening parallel pipes.
    if (this.closed || this.socket) return;
    if (this.incident) this.attempts++;
    const socket = net.connect({ path: this.pipePath });
    this.socket = socket;
    let buffer = '';
    let socketCode: string | undefined;
    let disconnectReason: string | undefined;

    socket.setEncoding('utf8');

    socket.on('connect', () => {
      if (this.socket !== socket || this.closed) {
        socket.destroy();
        return;
      }
      this.connected = true;
      this.connectedAt = Date.now();
      this.clearStuckTimer();
      logger.info(`[service] connected to ${this.pipePath}`);
      this.connectWaiters.forEach((w) => w());
      this.connectWaiters = [];

      // A connection can miss broadcasts while it is down. Reconcile from the daemon's
      // authoritative snapshot after every connect (the initial one is harmless before UI
      // listeners are registered).
      void this.request('getState', undefined)
        .then((state) => {
          this.focusActive = state.focusActive;
          this.listeners.get('stateChanged')?.forEach((cb) => cb({ state }));
        })
        .catch((e: Error) => {
          if ((e as ServiceError).code === 'DISCONNECTED') return;
          logger.error('[service] state reconciliation failed', e);
        })
        .finally(() => {
          // A pipe opening alone does not establish that RPC is healthy.
          if (this.incident && this.socket === socket) this.verifyRecovery(socket);
        });
    });

    socket.on('data', (chunk: string) => {
      // NDJSON fragments are connection-local. Never carry a partial line across a daemon
      // restart: it could be completed by unrelated bytes from the next socket.
      buffer += chunk;
      let nl: number;
      while ((nl = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line) continue;
        try {
          this.dispatch(JSON.parse(line));
        } catch (error) {
          // Either the line isn't JSON or a listener threw while handling it.
          logger.error(`[service] could not handle message from service: ${line.slice(0, 500)}`, error);
        }
      }
    });

    socket.on('error', (e) => {
      if (this.socket !== socket) return;
      logger.warn(`[service] socket error: ${(e).message}`);
      socketCode = (e as NodeJS.ErrnoException).code;
      disconnectReason = e.message;
    });

    socket.on('close', () => {
      if (this.socket !== socket) return;
      // Windows can signal EOF without an error. Record once, excluding failed
      // initial attempts and deliberate close() calls (which detach the socket).
      if (this.connected && !this.incident) {
        this.disconnectedAt = Date.now();
        const incident_id = this.incident = crypto.randomUUID();
        this.outageTimer = setTimeout(() => {
          void managerStatus().then((service_manager_status) => {
            if (this.incident !== incident_id) return;
            track('service_unavailable', {
              incident_id, service_manager_status, reconnect_attempts: this.attempts,
              message: 'Service RPC unavailable for at least 30 seconds.',
            });
            void flushEvents();
          });
        }, 30_000);
        this.outageTimer.unref();
        track('service_disconnected', {
          socket_code: socketCode ?? 'EOF',
          pending_rpc_count: this.pending.size,
          pending_methods: [...new Set([...this.pending.values()].map((p) => p.method))].slice(0, 6).join(','),
          incident_id, focus_active: this.focusActive, daemon_version: this.lastPing?.version,
          daemon_instance_id: this.lastPing?.instanceId, protocol_version: this.lastPing?.protocolVersion,
          previous_unclean: this.lastPing?.previousUnclean,
          daemon_uptime_at_ping_s: this.lastPing?.uptimeS,
          last_ping_age_ms: this.lastPingAt === undefined ? undefined : Date.now() - this.lastPingAt,
          message: (disconnectReason ?? 'Service closed the connection.').slice(0, 2000),
          connected_for_s: this.connectedAt === null ? undefined : Math.round((Date.now() - this.connectedAt) / 1000),
        });
        void flushEvents();
      }
      this.connected = false;
      this.socket = null;
      this.rejectPending(makeError('DISCONNECTED', 'Service disconnected.'));
      if (!this.closed && this.reconnectTimer === null) {
        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = null;
          this.open();
        }, RECONNECT_DELAY_MS);
      }
    });
  }

  private rejectPending(error: ServiceError): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timeout);
      pending.reject(error);
    }
    this.pending.clear();
  }

  private dispatch(msg: RpcResponse | EventMessage): void {
    if (msg.kind === 'response') {
      const pending = this.pending.get(msg.id);
      if (!pending) return;
      this.pending.delete(msg.id);
      clearTimeout(pending.timeout);
      if (msg.ok) pending.resolve(msg.result);
      else pending.reject(makeError(msg.code, msg.message));
    } else if (msg.kind === 'event') {
      if (msg.event === 'focusChanged') this.focusActive = (msg.payload as EventPayload<'focusChanged'>).active;
      this.listeners.get(msg.event)?.forEach((cb) => cb(msg.payload));
    }
  }

  request<M extends Method>(method: M, params: Params<M>): Promise<Result<M>> {
    if (!this.socket || !this.connected) {
      return Promise.reject(makeError('DISCONNECTED', 'Service not connected.'));
    }
    const id = this.nextId++;
    const req: RpcRequest<M> = { kind: 'request', id, method, params };
    return new Promise<Result<M>>((resolve, reject) => {
      const socket = this.socket!;
      const timeout = setTimeout(() => {
        if (!this.pending.delete(id)) return;
        reject(makeError('TIMEOUT', `Service request ${method} timed out.`));
      }, RPC_TIMEOUT_MS);
      this.pending.set(id, {
        method,
        resolve: (value) => {
          if (method === 'ping' && value) this.onPing(value as Result<'ping'>);
          resolve(value as Result<M>);
        }, reject, timeout,
      });
      socket.write(`${JSON.stringify(req)}\n`, (e) => {
        if (e) {
          const pending = this.pending.get(id);
          if (!pending) return;
          this.pending.delete(id);
          clearTimeout(pending.timeout);
          reject(makeError('WRITE_FAILED', e.message));
        }
      });
    });
  }

  on<E extends EventName>(event: E, cb: (payload: EventPayload<E>) => void): () => void {
    const set = this.listeners.get(event) ?? new Set<Listener>();
    set.add(cb as Listener);
    this.listeners.set(event, set);
    return () => set.delete(cb as Listener);
  }

  private verifyRecovery(socket: net.Socket) {
    void this.request('ping', undefined).catch(() => {
      // A stalled pipe can remain open indefinitely. Resume the normal connection loop.
      if (this.incident && this.socket === socket) socket.destroy();
    });
  }

  private onPing(ping: Result<'ping'>) {
    const now = Date.now();
    if (this.incident && this.disconnectedAt !== null) {
      clearTimeout(this.outageTimer);
      track('service_reconnected', {
        incident_id: this.incident, downtime_ms: Math.max(0, now - this.disconnectedAt),
        reconnect_attempts: this.attempts, daemon_instance_id: ping.instanceId,
        previous_unclean: ping.previousUnclean, daemon_version: ping.version, daemon_uptime_s: ping.uptimeS,
      });
      void flushEvents();
      this.incident = undefined;
      this.disconnectedAt = null;
      this.attempts = 0;
    }
    this.lastPing = ping;
    this.lastPingAt = now;
  }

  close(): void {
    clearTimeout(this.outageTimer);
    this.incident = undefined;
    this.disconnectedAt = null;
    this.closed = true;
    this.clearStuckTimer();
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.rejectPending(makeError('DISCONNECTED', 'Service connection closed.'));
    this.connectWaiters = [];
    this.socket?.destroy();
    this.socket = null;
    this.connected = false;
  }
}

// Only send a bounded status token. OS diagnostics may contain paths or account names.
function managerStatus(): Promise<string> {
  const [command, ...args] = process.platform === 'win32' ? ['sc.exe', 'query', 'TalysmanSvc'] :
    process.platform === 'darwin' ? ['launchctl', 'print', 'system/app.talysman.svc'] :
      ['systemctl', 'is-active', 'talysman.service'];
  return new Promise((resolve) => {
    execFile(command, args, { timeout: 2500 }, (_, stdout) => {
      resolve(stdout.match(/\b(running|stopped|inactive|failed|active|activating|paused|waiting)\b/i)?.[1]?.toLowerCase() ?? 'unknown');
    });
  });
}
