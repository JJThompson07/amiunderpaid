/**
 * `pnpm dev` (openspec local-dev-firestore-emulator, design D1): runs `nuxt dev` against the
 * Firestore and Auth emulators, under the emulator-only `demo-amiunderpaid` project, so local
 * development can't reach production data.
 *
 * The emulators run in their own process group, so a terminal Ctrl-C reaches `nuxt dev` but not
 * them. When the command exits, this script stops them, and they export their data to
 * `.emulator-data/` on the way out. (Under `firebase emulators:exec`, Ctrl-C reached the emulators
 * as well, and the export failed because they were already shutting down.) `pnpm dev:live` is the
 * explicit way to run against production; `pnpm dev:reset` deletes the local data.
 *
 * Usage: `pnpm dev [nuxt dev options]`, e.g. `pnpm dev --port 3101`.
 */
import type { ChildProcess } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';

/** Firebase reserves `demo-` ids for the emulators: a call that escapes them fails. */
export const EMULATOR_PROJECT_ID = 'demo-amiunderpaid';
export const EMULATOR_DATA_DIR = '.emulator-data';
export const EMULATOR_HUB = '127.0.0.1:4400';
const START_TIMEOUT_MS = 180_000;

/** The `npx` arguments that start the emulators, importing and exporting `.emulator-data/`. */
export const emulatorStartArgs = (): string[] => [
  '-y',
  'firebase-tools@latest',
  'emulators:start',
  '--only',
  'firestore,auth',
  '--project',
  EMULATOR_PROJECT_ID,
  '--import',
  EMULATOR_DATA_DIR,
  '--export-on-exit',
  EMULATOR_DATA_DIR
];

/** Runtime overrides of the shared production services emulator mode switches off. */
export const SHARED_SERVICE_OVERRIDES = [
  'NUXT_ALGOLIA_ADMIN_API_KEY',
  'NUXT_RESEND_API_KEY',
  'NUXT_REDIS_REST_URL',
  'NUXT_REDIS_REST_TOKEN'
];

/** The emulator hub's `/emulators` listing, keyed by emulator name. */
export type HubListing = Record<string, { host: string; port: number } | undefined>;

/** Whether the hub lists both emulators this setup needs. */
export const emulatorsReady = (hub: HubListing | null): hub is HubListing =>
  !!hub?.firestore && !!hub.auth;

/**
 * The command's environment. `LOCAL_EMULATORS` is what nuxt.config.ts and
 * server/plugins/1.firebaseInit.ts check. The emulator hosts and `GCLOUD_PROJECT` point the
 * Firebase SDKs at the emulators. `FIREBASE_PROJECT_ID` is set here so `.env`'s production id
 * can't win (Nuxt's dotenv loading never overrides a variable that's already set).
 */
export const emulatorEnv = (env: NodeJS.ProcessEnv, hub: HubListing): NodeJS.ProcessEnv => {
  const address = (name: string): string | undefined => {
    const entry = hub[name];
    return entry ? `${entry.host}:${entry.port}` : undefined;
  };
  // a shell-exported service account would still reach nuxt-vuefire's admin app, which reads
  // GOOGLE_APPLICATION_CREDENTIALS itself; drop it (deleted, not blanked: nuxt-vuefire resolves
  // any non-JSON value, even '', as a file path)
  const rest = { ...env };
  delete rest.GOOGLE_APPLICATION_CREDENTIALS;
  delete rest.FIREBASE_PRIVATE_KEY;
  return {
    ...rest,
    // set, so .env can't fill it in (Nuxt's dotenv loading never overrides a set variable)
    FIREBASE_SERVICE_ACCOUNT_BASE64: '',
    LOCAL_EMULATORS: 'true',
    FIREBASE_PROJECT_ID: EMULATOR_PROJECT_ID,
    GCLOUD_PROJECT: EMULATOR_PROJECT_ID,
    FIREBASE_EMULATOR_HUB: EMULATOR_HUB,
    FIRESTORE_EMULATOR_HOST: address('firestore'),
    FIREBASE_AUTH_EMULATOR_HOST: address('auth'),
    // the logged-in consumer section is built behind a switch that's off in production; local
    // work has it on, unless NUXT_PUBLIC_CONSUMER_ACCOUNTS_ENABLED=false is set to see the off state
    NUXT_PUBLIC_CONSUMER_ACCOUNTS_ENABLED: env.NUXT_PUBLIC_CONSUMER_ACCOUNTS_ENABLED ?? 'true',
    // US accounts (openspec us-accounts-profile): on locally too, unless set to 'false'
    NUXT_PUBLIC_US_ACCOUNTS_ENABLED: env.NUXT_PUBLIC_US_ACCOUNTS_ENABLED ?? 'true',
    // US sales tax on credits (openspec us-credits): off locally, as at launch, unless set to 'true'
    NUXT_PUBLIC_CONSUMER_CREDITS_TAX_ENABLED:
      env.NUXT_PUBLIC_CONSUMER_CREDITS_TAX_ENABLED ?? 'false',
    // nuxt.config.ts turns these off in emulator mode; blank their runtime overrides too, since
    // Nitro applies a NUXT_* variable over runtimeConfig at runtime (design D4)
    ...Object.fromEntries(SHARED_SERVICE_OVERRIDES.map((name) => [name, '']))
  };
};

const readHub = async (): Promise<HubListing | null> =>
  fetch(`http://${EMULATOR_HUB}/emulators`)
    .then((res) => (res.ok ? (res.json() as Promise<HubListing>) : null))
    .catch(() => null);

// rejects when the process couldn't start (e.g. ENOENT), so a caller's `finally` still runs
const exited = (child: ChildProcess): Promise<number> =>
  new Promise((resolve, reject) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve(child.exitCode ?? 1);
      return;
    }
    child.once('error', reject);
    child.once('exit', (code) => resolve(code ?? 1));
  });

const waitForEmulators = async (
  emulators: ChildProcess,
  spawnError: () => Error | undefined
): Promise<HubListing> => {
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const error = spawnError();
    if (error) {
      throw new Error(`The Firebase emulators could not start: ${error.message}`);
    }
    if (emulators.exitCode !== null || emulators.signalCode !== null) {
      throw new Error('The Firebase emulators exited before they were ready.');
    }
    const hub = await readHub();
    if (emulatorsReady(hub)) {
      return hub;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error('The Firebase emulators did not start within 3 minutes.');
};

/**
 * Starts the emulators, runs `command` with `args` against them, then stops them (they export on
 * the way out). Resolves with the command's exit code.
 *
 * Signals: a terminal Ctrl-C reaches the command directly (same process group), so this script
 * only notes it. SIGTERM, from an IDE's stop button or `kill`, reaches this script alone, so it's
 * forwarded to the command. Either way the `finally` stops the emulators, and they export. A
 * signal during startup cancels the command, but the emulators are stopped only once they're up:
 * stopped mid-import, their export fails.
 */
export const runInEmulators = async (command: string, args: string[]): Promise<number> => {
  if (await readHub()) {
    throw new Error(
      `Firebase emulators are already running (hub at ${EMULATOR_HUB}). Stop them first, or run \`pnpm kill-ports\`.`
    );
  }
  mkdirSync(EMULATOR_DATA_DIR, { recursive: true });
  // own process group, so a terminal Ctrl-C can't stop them before they've exported
  const emulators = spawn('npx', emulatorStartArgs(), { stdio: 'inherit', detached: true });
  // a failed spawn (no npx) emits 'error' and never exits: record it instead of crashing
  let emulatorsError: Error | undefined;
  emulators.on('error', (error) => {
    emulatorsError = error;
  });

  let child: ChildProcess | undefined;
  let interrupted = false;
  const interrupt = (): void => {
    if (!child && !interrupted) {
      console.log('Stopping once the emulators are up, so their data exports cleanly...');
    }
    interrupted = true;
  };
  const onSigint = interrupt;
  const onSigterm = (): void => {
    interrupt();
    child?.kill('SIGTERM');
  };
  process.on('SIGINT', onSigint);
  process.on('SIGTERM', onSigterm);
  try {
    const hub = await waitForEmulators(emulators, () => emulatorsError);
    if (interrupted) {
      return 130; // interrupted while the emulators were starting
    }
    child = spawn(command, args, { stdio: 'inherit', env: emulatorEnv(process.env, hub) });
    return await exited(child);
  } finally {
    if (!emulatorsError && emulators.exitCode === null && emulators.signalCode === null) {
      emulators.kill('SIGINT');
      await exited(emulators);
    }
    process.off('SIGINT', onSigint);
    process.off('SIGTERM', onSigterm);
  }
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runInEmulators('nuxt', ['dev', ...process.argv.slice(2)]).then(
    (code) => process.exit(code),
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    }
  );
}
