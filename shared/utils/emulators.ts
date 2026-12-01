/**
 * Local emulator mode (openspec local-dev-firestore-emulator). `pnpm dev` sets LOCAL_EMULATORS
 * and runs the app inside `firebase emulators:exec`, which sets the emulator hosts and a `demo-`
 * project. LOCAL_EMULATORS is never set on Vercel.
 */

/** Whether `pnpm dev` asked for emulator mode. */
export const wantsEmulators = (env: NodeJS.ProcessEnv): boolean => env.LOCAL_EMULATORS === 'true';

/**
 * Why emulator mode can't start, or null when it can (design D3). Without the emulators the app
 * would quietly use production, so startup fails instead.
 */
export const emulatorStartupProblem = (env: NodeJS.ProcessEnv): string | null => {
  if (!wantsEmulators(env)) {
    return null;
  }
  const missing: string[] = [];
  if (!env.FIRESTORE_EMULATOR_HOST) {
    missing.push('the Firestore emulator (FIRESTORE_EMULATOR_HOST)');
  }
  if (!env.FIREBASE_AUTH_EMULATOR_HOST) {
    missing.push('the Auth emulator (FIREBASE_AUTH_EMULATOR_HOST)');
  }
  const project = env.GCLOUD_PROJECT || env.FIREBASE_PROJECT_ID || '';
  if (!project.startsWith('demo-')) {
    missing.push(`a demo- project id (got "${project}")`);
  }
  return missing.length
    ? `Emulator mode is missing ${missing.join(', ')}. Start it with \`pnpm dev\`, or use \`pnpm dev:live\` to run against production on purpose.`
    : null;
};
