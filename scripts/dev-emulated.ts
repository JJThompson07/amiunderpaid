/**
 * `pnpm dev` (openspec local-dev-firestore-emulator, design D1): runs a command inside
 * `firebase emulators:exec` with the Firestore and Auth emulators, under the emulator-only
 * `demo-amiunderpaid` project, so local development can't reach production data.
 *
 * Emulator data persists in `.emulator-data/` (imported on start, exported on exit, including
 * Ctrl-C). `pnpm dev:live` is the explicit way to run against production; `pnpm dev:reset`
 * deletes the local data.
 *
 * Usage: `pnpm dev [nuxt dev options]`, e.g. `pnpm dev --port 3101`.
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** Firebase reserves `demo-` ids for the emulators: a call that escapes them fails. */
export const EMULATOR_PROJECT_ID = 'demo-amiunderpaid';
export const EMULATOR_DATA_DIR = '.emulator-data';

/**
 * The `npx` arguments for `firebase emulators:exec`. The command comes first: `--export-on-exit`
 * takes an optional value, and would otherwise swallow the command.
 */
export const emulatorExecArgs = (command: string): string[] => [
  '-y',
  'firebase-tools@latest',
  'emulators:exec',
  command,
  '--only',
  'firestore,auth',
  '--project',
  EMULATOR_PROJECT_ID,
  '--import',
  EMULATOR_DATA_DIR,
  '--export-on-exit'
];

/** Runtime overrides of the shared production services emulator mode switches off. */
export const SHARED_SERVICE_OVERRIDES = [
  'NUXT_ALGOLIA_ADMIN_API_KEY',
  'NUXT_RESEND_API_KEY',
  'NUXT_REDIS_REST_URL',
  'NUXT_REDIS_REST_TOKEN'
];

/**
 * The child's environment. `LOCAL_EMULATORS` is what server/plugins/1.firebaseInit.ts and
 * nuxt.config.ts check. `FIREBASE_PROJECT_ID` is set here so `.env`'s production id can't win
 * (Nuxt's dotenv loading never overrides a variable that's already set).
 */
export const emulatorEnv = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => ({
  ...env,
  LOCAL_EMULATORS: 'true',
  FIREBASE_PROJECT_ID: EMULATOR_PROJECT_ID,
  // nuxt.config.ts turns these off in emulator mode; blank their runtime overrides too, since
  // Nitro applies a NUXT_* variable over runtimeConfig at runtime (design D4)
  ...Object.fromEntries(SHARED_SERVICE_OVERRIDES.map((name) => [name, '']))
});

/** Runs `command` inside the emulators and resolves with its exit code. */
export const runInEmulators = (command: string): Promise<number> => {
  mkdirSync(EMULATOR_DATA_DIR, { recursive: true });
  const child = spawn('npx', emulatorExecArgs(command), {
    stdio: 'inherit',
    env: emulatorEnv(process.env)
  });
  // Ctrl-C reaches the emulators too; wait for them to export instead of exiting first
  const ignore = (): void => undefined;
  process.on('SIGINT', ignore);
  return new Promise((resolve) => {
    child.on('exit', (code) => {
      process.off('SIGINT', ignore);
      resolve(code ?? 1);
    });
  });
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runInEmulators(['nuxt dev', ...process.argv.slice(2)].join(' ')).then((code) =>
    process.exit(code)
  );
}
