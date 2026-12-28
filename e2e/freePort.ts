import { createServer, type Server } from 'node:net';

function probe(): Promise<Server> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => resolve(s));
  });
}

function close(s: Server): Promise<void> {
  return new Promise((resolve, reject) => s.close((err) => (err ? reject(err) : resolve())));
}

function portOf(s: Server): number {
  return (s.address() as { port: number }).port;
}

/**
 * `n` different free ports, none of them in `taken`. All probes stay bound until the last one is found: a port that
 * was free and released once can come back from the kernel on the next bind (it did, so the main server and the fake
 * IdP got the same one: EADDRINUSE, factory #191).
 */
export async function freePorts(n: number, taken: readonly number[] = []): Promise<number[]> {
  const probes: Server[] = [];
  const ports: number[] = [];
  try {
    // Every bound probe holds its port, so each round yields a new one; at most n + taken.length rounds.
    while (ports.length < n) {
      const s = await probe();
      probes.push(s);
      if (!taken.includes(portOf(s))) ports.push(portOf(s));
    }
  } finally {
    await Promise.all(probes.map(close));
  }
  return ports;
}

/** The ports of the four e2e servers and of the fake IdP (globalSetup.ts). */
export const E2E_PORT_VARS = ['E2E_PORT', 'E2E_CLOUD_PORT', 'E2E_FULL_PORT', 'E2E_ROOTS_PORT', 'E2E_IDP_PORT'] as const;

/**
 * Sets each unset variable of E2E_PORT_VARS in `env` to a free port of its own, different from the others and from
 * those already set.
 */
export async function assignE2ePorts(env: NodeJS.ProcessEnv): Promise<void> {
  const missing = E2E_PORT_VARS.filter((k) => !env[k]);
  const taken = E2E_PORT_VARS.filter((k) => env[k]).map((k) => Number(env[k]));
  const ports = await freePorts(missing.length, taken);
  missing.forEach((k, i) => { env[k] = String(ports[i]); });
}
