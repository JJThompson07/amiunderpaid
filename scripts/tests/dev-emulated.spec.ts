import { describe, expect, it } from 'vitest';
import {
  EMULATOR_DATA_DIR,
  EMULATOR_PROJECT_ID,
  emulatorEnv,
  emulatorExecArgs
} from '../dev-emulated';

describe('dev-emulated', () => {
  it('uses an emulator-only demo- project id', () => {
    expect(EMULATOR_PROJECT_ID).toMatch(/^demo-/);
  });

  it('puts the command before --export-on-exit, which would otherwise swallow it', () => {
    const args = emulatorExecArgs('nuxt dev');
    expect(args.slice(0, 4)).toEqual(['-y', 'firebase-tools@latest', 'emulators:exec', 'nuxt dev']);
    expect(args.indexOf('nuxt dev')).toBeLessThan(args.indexOf('--export-on-exit'));
    expect(args).toEqual(
      expect.arrayContaining(['--only', 'firestore,auth', '--import', EMULATOR_DATA_DIR])
    );
    expect(args[args.indexOf('--project') + 1]).toBe(EMULATOR_PROJECT_ID);
  });

  it('marks emulator mode and overrides the production project id', () => {
    const env = emulatorEnv({ FIREBASE_PROJECT_ID: 'amiunderpaid-5a509', KEEP: 'me' });
    expect(env).toMatchObject({
      LOCAL_EMULATORS: 'true',
      FIREBASE_PROJECT_ID: EMULATOR_PROJECT_ID,
      KEEP: 'me'
    });
  });

  it('blanks the runtime overrides of the shared production services', () => {
    const env = emulatorEnv({
      NUXT_RESEND_API_KEY: 're_live',
      NUXT_ALGOLIA_ADMIN_API_KEY: 'admin'
    });
    expect(env).toMatchObject({
      NUXT_ALGOLIA_ADMIN_API_KEY: '',
      NUXT_RESEND_API_KEY: '',
      NUXT_REDIS_REST_URL: '',
      NUXT_REDIS_REST_TOKEN: ''
    });
  });
});
