/**
 * `pnpm kill-ports`: frees the ports `pnpm dev`, `pnpm preview` and the Firebase emulators bind,
 * for when an earlier run didn't shut down (a closed terminal, a force-killed launcher) and
 * `pnpm dev` refuses to start because the emulators are still up.
 *
 * Unlike a plain SIGKILL sweep, it stops the emulators the way Ctrl-C does: SIGINT to the
 * Firebase CLI process (the one holding the hub port), which exports `.emulator-data/` on the way
 * out. A SIGKILL would throw away everything since the emulators started. Only what's still
 * holding a port after the timeout is force-killed. Scoped to this repo's own ports
 * (firebase.json, firebase-tools' defaults, Nuxt's 3000), never a blanket sweep.
 */
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export type KnownPort = {
  port: number;
  label: string;
};

/** The Firebase CLI process listens here; SIGINT to it stops every emulator and exports. */
export const EMULATOR_HUB_PORT = 4400;

export const EMULATOR_PORTS: KnownPort[] = [
  { port: EMULATOR_HUB_PORT, label: 'Emulator hub' },
  { port: 4000, label: 'Emulator UI' },
  { port: 4500, label: 'Emulator logging' },
  { port: 8080, label: 'Firestore emulator' },
  { port: 9150, label: 'Firestore emulator websocket' },
  { port: 9099, label: 'Auth emulator' }
];

export const SERVER_PORTS: KnownPort[] = [
  { port: 3000, label: 'nuxt dev / preview (Playwright webServer)' }
];

/** How long to wait for sockets to close after a SIGKILL. */
const KILL_WAIT_MS = 5_000;

export type KillPortsDeps = {
  pidsOn: (port: number) => number[];
  signal: (pid: number, signal: NodeJS.Signals) => void;
  sleep: (ms: number) => Promise<void>;
  log: (message: string) => void;
};

export type StopResult = 'free' | 'stopped' | 'forced';

/** Parses `lsof -t` output (one pid per line) into unique pids. */
export const parsePids = (output: string): number[] => [
  ...new Set(
    output
      .split('\n')
      .map((line) => Number(line.trim()))
      .filter((pid) => Number.isInteger(pid) && pid > 0)
  )
];

const pidsOnAll = (ports: KnownPort[], deps: KillPortsDeps): number[] => [
  ...new Set(ports.flatMap(({ port }) => deps.pidsOn(port)))
];

const send = (pids: number[], signal: NodeJS.Signals, deps: KillPortsDeps): void => {
  for (const pid of pids) {
    try {
      deps.signal(pid, signal);
    } catch (error: unknown) {
      // already gone (ESRCH) or not ours (EPERM): report it, keep going
      deps.log(`Could not send ${signal} to process ${pid}: ${(error as Error).message}`);
    }
  }
};

const waitUntilFree = async (
  ports: KnownPort[],
  deps: KillPortsDeps,
  timeoutMs: number
): Promise<boolean> => {
  for (let waited = 0; waited < timeoutMs; waited += 500) {
    if (pidsOnAll(ports, deps).length === 0) {
      return true;
    }
    await deps.sleep(500);
  }
  return pidsOnAll(ports, deps).length === 0;
};

/**
 * SIGKILL whatever still holds `ports`, then wait for the sockets to close, so a following
 * `pnpm dev` doesn't race them. Throws when a port is still held (e.g. a process we can't signal).
 */
const forceKill = async (
  ports: KnownPort[],
  deps: KillPortsDeps,
  name: string,
  timeoutMs: number
): Promise<void> => {
  send(pidsOnAll(ports, deps), 'SIGKILL', deps);
  if (!(await waitUntilFree(ports, deps, timeoutMs))) {
    const held = ports.filter(({ port }) => deps.pidsOn(port).length > 0).map(({ port }) => port);
    throw new Error(`${name}: port ${held.join(', ')} still in use after SIGKILL.`);
  }
};

/** SIGINT to the Firebase CLI so the emulators export; SIGKILL only what's left after `timeoutMs`. */
export const stopEmulators = async (
  deps: KillPortsDeps,
  timeoutMs = 60_000
): Promise<StopResult> => {
  if (pidsOnAll(EMULATOR_PORTS, deps).length === 0) {
    deps.log('Emulators: not running.');
    return 'free';
  }
  const cli = deps.pidsOn(EMULATOR_HUB_PORT);
  if (cli.length > 0) {
    deps.log('Emulators: stopping them so they save their data (this can take a minute)...');
    send(cli, 'SIGINT', deps);
    if (await waitUntilFree(EMULATOR_PORTS, deps, timeoutMs)) {
      deps.log('Emulators: stopped, data saved.');
      return 'stopped';
    }
    deps.log(`Emulators: still running after ${timeoutMs / 1000}s, force-killing them.`);
  } else {
    deps.log('Emulators: ports held without a hub, so their data cannot be saved. Force-killing.');
  }
  await forceKill(EMULATOR_PORTS, deps, 'Emulators', KILL_WAIT_MS);
  deps.log('Emulators: force-killed.');
  return 'forced';
};

/** SIGTERM to whatever holds the Nuxt ports; SIGKILL what's left after `timeoutMs`. */
export const stopServers = async (deps: KillPortsDeps, timeoutMs = 10_000): Promise<StopResult> => {
  const pids = pidsOnAll(SERVER_PORTS, deps);
  if (pids.length === 0) {
    deps.log('Nuxt (port 3000): not running.');
    return 'free';
  }
  send(pids, 'SIGTERM', deps);
  if (await waitUntilFree(SERVER_PORTS, deps, timeoutMs)) {
    deps.log('Nuxt (port 3000): stopped.');
    return 'stopped';
  }
  await forceKill(SERVER_PORTS, deps, 'Nuxt', KILL_WAIT_MS);
  deps.log('Nuxt (port 3000): force-killed.');
  return 'forced';
};

type Exec = (file: string, args: string[], options: { encoding: 'utf8' }) => string;

/**
 * Pids listening on `port`. lsof exits 1 when nothing is listening; any other failure (no lsof
 * binary, a permissions error) is thrown, so the script never reports a port free it didn't check.
 */
export const lsofPids = (port: number, exec: Exec = execFileSync): number[] => {
  try {
    return parsePids(
      exec('lsof', ['-nP', '-ti', `tcp:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8' })
    );
  } catch (error: unknown) {
    if ((error as { status?: unknown }).status === 1) {
      return [];
    }
    throw error;
  }
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const deps: KillPortsDeps = {
    pidsOn: (port) => lsofPids(port),
    signal: (pid, signal) => process.kill(pid, signal),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    log: (message) => console.log(message)
  };
  // emulators first: stopping Nuxt first would make a still-running `pnpm dev` launcher signal
  // them too, and a second SIGINT can cut their export short
  stopEmulators(deps)
    .then(() => stopServers(deps))
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    });
}
