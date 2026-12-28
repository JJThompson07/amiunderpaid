import { describe, expect, it } from 'vitest';
import {
  EMULATOR_DATA_DIR,
  EMULATOR_HUB,
  EMULATOR_PROJECT_ID,
  emulatorEnv,
  emulatorsReady,
  emulatorStartArgs
} from '../dev-emulated';

const HUB = {
  firestore: { host: '127.0.0.1', port: 8080 },
  auth: { host: '127.0.0.1', port: 9099 }
};

describe('dev-emulated', () => {
  it('uses an emulator-only demo- project id', () => {
    expect(EMULATOR_PROJECT_ID).toMatch(/^demo-/);
  });

  it('starts only Firestore and Auth, importing and exporting the local data', () => {
    const args = emulatorStartArgs();
    expect(args.slice(0, 3)).toEqual(['-y', 'firebase-tools@latest', 'emulators:start']);
    expect(args[args.indexOf('--only') + 1]).toBe('firestore,auth');
    expect(args[args.indexOf('--project') + 1]).toBe(EMULATOR_PROJECT_ID);
    expect(args[args.indexOf('--import') + 1]).toBe(EMULATOR_DATA_DIR);
    expect(args[args.indexOf('--export-on-exit') + 1]).toBe(EMULATOR_DATA_DIR);
  });

  it('is ready only once the hub lists both emulators', () => {
    expect(emulatorsReady(null)).toBe(false);
    expect(emulatorsReady({ firestore: HUB.firestore })).toBe(false);
    expect(emulatorsReady(HUB)).toBe(true);
  });

  it('points the SDKs at the emulators and overrides the production project id', () => {
    const env = emulatorEnv({ FIREBASE_PROJECT_ID: 'amiunderpaid-5a509', KEEP: 'me' }, HUB);
    expect(env).toMatchObject({
      LOCAL_EMULATORS: 'true',
      FIREBASE_PROJECT_ID: EMULATOR_PROJECT_ID,
      GCLOUD_PROJECT: EMULATOR_PROJECT_ID,
      FIREBASE_EMULATOR_HUB: EMULATOR_HUB,
      FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
      FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
      KEEP: 'me'
    });
  });

  it('drops production credentials so nothing in emulator mode can use them', () => {
    const env = emulatorEnv(
      {
        GOOGLE_APPLICATION_CREDENTIALS: '/keys/prod.json',
        FIREBASE_PRIVATE_KEY: 'pk',
        FIREBASE_SERVICE_ACCOUNT_BASE64: 'c2E='
      },
      HUB
    );
    expect('GOOGLE_APPLICATION_CREDENTIALS' in env).toBe(false);
    expect('FIREBASE_PRIVATE_KEY' in env).toBe(false);
    expect(env.FIREBASE_SERVICE_ACCOUNT_BASE64).toBe('');
  });

  it('turns the consumer accounts switch on, unless it is set', () => {
    expect(emulatorEnv({}, HUB).NUXT_PUBLIC_CONSUMER_ACCOUNTS_ENABLED).toBe('true');
    expect(
      emulatorEnv({ NUXT_PUBLIC_CONSUMER_ACCOUNTS_ENABLED: 'false' }, HUB)
        .NUXT_PUBLIC_CONSUMER_ACCOUNTS_ENABLED
    ).toBe('false');
  });

  it('turns the US accounts switch on, unless it is set', () => {
    expect(emulatorEnv({}, HUB).NUXT_PUBLIC_US_ACCOUNTS_ENABLED).toBe('true');
    expect(
      emulatorEnv({ NUXT_PUBLIC_US_ACCOUNTS_ENABLED: 'false' }, HUB).NUXT_PUBLIC_US_ACCOUNTS_ENABLED
    ).toBe('false');
  });

  it('leaves the credits sales tax switch off, unless it is set', () => {
    expect(emulatorEnv({}, HUB).NUXT_PUBLIC_CONSUMER_CREDITS_TAX_ENABLED).toBe('false');
    expect(
      emulatorEnv({ NUXT_PUBLIC_CONSUMER_CREDITS_TAX_ENABLED: 'true' }, HUB)
        .NUXT_PUBLIC_CONSUMER_CREDITS_TAX_ENABLED
    ).toBe('true');
  });

  it('leaves a host unset when the hub does not list that emulator', () => {
    const env = emulatorEnv({}, { firestore: HUB.firestore });
    expect(env.FIREBASE_AUTH_EMULATOR_HOST).toBeUndefined();
  });

  it('blanks the runtime overrides of the shared production services', () => {
    const env = emulatorEnv(
      { NUXT_RESEND_API_KEY: 're_live', NUXT_ALGOLIA_ADMIN_API_KEY: 'a' },
      HUB
    );
    expect(env).toMatchObject({
      NUXT_ALGOLIA_ADMIN_API_KEY: '',
      NUXT_RESEND_API_KEY: '',
      NUXT_REDIS_REST_URL: '',
      NUXT_REDIS_REST_TOKEN: ''
    });
  });
});
