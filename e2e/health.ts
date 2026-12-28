/**
 * How long globalSetup.ts waits for an e2e server's /healthz (factory #346). A fixed 10 s was too short under load: the
 * cloud server starts through tsx and compiled its TypeScript for longer than that while other suites ran, so a whole
 * e2e run failed in setup. The wait is a budget now, 60 s by default, E2E_HEALTH_TIMEOUT_MS overrides it.
 */
export const DEFAULT_HEALTH_TIMEOUT_MS = 60_000;

/** The budget from E2E_HEALTH_TIMEOUT_MS (a positive integer of milliseconds), else the default. */
export function healthTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.E2E_HEALTH_TIMEOUT_MS;
  if (raw === undefined || raw === '') return DEFAULT_HEALTH_TIMEOUT_MS;
  if (!/^[1-9][0-9]*$/.test(raw)) throw new Error(`E2E_HEALTH_TIMEOUT_MS must be a positive integer of milliseconds, got "${raw}"`);
  return Number(raw);
}

/**
 * Polls `${origin}/healthz` until it answers 2xx. Rejects once `timeoutMs` of wall-clock time have passed (measured
 * from the start, so slow failing fetches count too), naming `name` and the budget. Stops polling once `gone()` is true
 * and rejects (the server process exited; the caller's own exit error usually wins the race).
 */
export async function waitHealthy(origin: string, name: string, timeoutMs = healthTimeoutMs(),
  gone: () => boolean = () => false): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!gone()) {
    if (await fetch(`${origin}/healthz`).then((r) => r.ok, () => false)) return;
    if (Date.now() >= deadline) throw new Error(`server ${name} did not become healthy in ${timeoutMs} ms (E2E_HEALTH_TIMEOUT_MS)`);
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`server ${name} exited before healthy`);
}
