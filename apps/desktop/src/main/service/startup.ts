import type { ServiceConnection } from './connection.js';

// Windows recovery waits a second before restarting, then rebuilds policy before opening
// the pipe. Allow several 1.5s reconnect attempts before asking for administrator approval.
export const WINDOWS_STARTUP_MS = 15_000;

export async function waitForService(pipe: ServiceConnection, timeoutMs: number, platform = process.platform): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('The Talysman background service did not respond in time.')), timeoutMs);
  });
  try {
    do {
      await Promise.race([pipe.connect(), timeout]);
      try {
        // On other platforms the short initial timeout only limits connecting.
        const ping = pipe.request('ping', undefined);
        await (platform === 'win32' ? Promise.race([ping, timeout]) : ping);
        if (pipe.connected) return;
      } catch (error) {
        // The old service can disappear between accepting the pipe and answering ping.
        if (pipe.connected || Date.now() >= deadline) throw error;
      }
    } while (Date.now() < deadline);
    throw new Error('The Talysman background service disconnected during startup.');
  } catch (error) {
    pipe.close();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
