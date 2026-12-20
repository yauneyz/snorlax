import { EventEmitter } from 'node:events';
import net from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseEventProps } from '../../../apps/web/src/lib/analytics/events.js';
import { waitForService, WINDOWS_STARTUP_MS } from '../../../apps/desktop/src/main/service/startup.js';
import { PipeServiceConnection } from '../../../apps/desktop/src/main/service/client.js';
import { isElevationCancelled, windowsServiceError } from '../../../apps/desktop/src/main/service/installer.js';
import { track } from '../../../apps/desktop/src/main/analytics.js';

vi.mock('../../../apps/desktop/src/main/analytics.js', () => ({ track: vi.fn(), flushEvents: vi.fn() }));
vi.mock('../../../apps/desktop/src/main/logging.js', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.useRealTimers();
});

function fixture() {
  vi.useFakeTimers();
  const sockets: EventEmitter[] = [];
  vi.spyOn(net, 'connect').mockImplementation(() => {
    const socket = Object.assign(new EventEmitter(), {
      setEncoding: vi.fn(), destroy: vi.fn(), write: vi.fn(),
    });
    sockets.push(socket);
    return socket as unknown as net.Socket;
  });
  const pipe = new PipeServiceConnection('test');
  return { pipe, sockets };
}

describe('Windows service recovery', () => {
  it('allows multiple reconnects and recovers when a service exits during ping', async () => {
    const { pipe, sockets } = fixture();
    const ready = waitForService(pipe, WINDOWS_STARTUP_MS, 'win32');
    for (let i = 0; i < 3; ++i) {
      sockets[i]!.emit('close');
      await vi.advanceTimersByTimeAsync(1500);
    }
    expect(track).not.toHaveBeenCalled();
    sockets[3]!.emit('connect');
    await vi.advanceTimersByTimeAsync(0);
    sockets[3]!.emit('close');
    await vi.advanceTimersByTimeAsync(1500);
    sockets[4]!.emit('connect');
    await vi.advanceTimersByTimeAsync(0);
    sockets[4]!.emit('data', '{"kind":"response","id":4,"ok":true,"result":{}}\n');
    await ready;
    pipe.close();
    expect(track).toHaveBeenCalledTimes(2);
    expect(track).toHaveBeenNthCalledWith(1, 'service_disconnected', expect.objectContaining({
      message: 'Service closed the connection.',
      connected_for_s: 0,
    }));
    // The drop is paired with how long RPC was unavailable.
    expect(track).toHaveBeenNthCalledWith(2, 'service_reconnected', expect.objectContaining({ downtime_ms: 1500 }));
    expect(vi.getTimerCount()).toBe(0);
  });

  it('bounds an unavailable service and stops reconnecting', async () => {
    const { pipe, sockets } = fixture();
    const failure = expect(waitForService(pipe, WINDOWS_STARTUP_MS, 'win32')).rejects.toThrow('did not respond');
    sockets[0]!.emit('close');
    await vi.advanceTimersByTimeAsync(WINDOWS_STARTUP_MS);
    await failure;
    expect(vi.getTimerCount()).toBe(0);
    expect(track).not.toHaveBeenCalled();
  });

  it('includes a stalled Windows ping in the same startup deadline', async () => {
    const { pipe, sockets } = fixture();
    const failure = expect(waitForService(pipe, WINDOWS_STARTUP_MS, 'win32')).rejects.toThrow('did not respond');
    await vi.advanceTimersByTimeAsync(WINDOWS_STARTUP_MS - 100);
    sockets[0]!.emit('connect');
    await vi.advanceTimersByTimeAsync(100);
    await failure;
    expect(pipe.connected).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('counts an error and close once and ignores deliberate shutdown', async () => {
    const { pipe, sockets } = fixture();
    const connected = pipe.connect();
    sockets[0]!.emit('connect');
    await connected;
    sockets[0]!.emit('error', new Error('broken pipe'));
    sockets[0]!.emit('close');
    await vi.advanceTimersByTimeAsync(1500);
    sockets[1]!.emit('connect');
    expect(track).toHaveBeenCalledTimes(1);
    sockets[1]!.emit('data', '{"kind":"response","id":2,"ok":true,"result":{}}\n');
    await vi.advanceTimersByTimeAsync(0);
    sockets[1]!.emit('data', '{"kind":"response","id":3,"ok":true,"result":{"instanceId":"new"}}\n');
    pipe.close();
    sockets[1]!.emit('close');
    expect(track).toHaveBeenCalledTimes(2);
    expect(track).toHaveBeenNthCalledWith(1, 'service_disconnected', expect.objectContaining({ message: 'broken pipe', connected_for_s: 0 }));
    expect(track).toHaveBeenNthCalledWith(2, 'service_reconnected', expect.objectContaining({ downtime_ms: 1500 }));
  });

  it('accepts the legacy failure and preserves phase without allowing unbounded payloads', () => {
    const reason = String.raw`Command failed: powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command $process = Start-Process -FilePath 'C:\Program Files\Talysman\resources\bin\talysman-svcctl.exe' -ArgumentList 'install' -Verb RunAs -Wait -PassThru; exit $process.ExitCode` + '\n';
    expect(reason).toHaveLength(264);
    const props = { platform: 'win', reason, phase: 'repair' };
    expect(parseEventProps('service_install_failed', props)).toEqual({ ok: true, props });
    expect(parseEventProps('service_install_failed', { ...props, reason: 'x'.repeat(2001) }).ok).toBe(false);
  });

  it('distinguishes UAC cancellation from service errors without exposing the command', () => {
    const failure = windowsServiceError(Object.assign(new Error('powershell.exe'), { code: 1053 }));
    expect(failure.message).toContain('1053');
    expect(failure.message).not.toContain('powershell');
    expect(isElevationCancelled(failure)).toBe(false);
    expect(isElevationCancelled(windowsServiceError({ code: 1223 }))).toBe(true);
  });
});
