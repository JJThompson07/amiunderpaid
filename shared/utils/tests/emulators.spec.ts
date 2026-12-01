import { describe, expect, it } from 'vitest';
import { emulatorStartupProblem, resolveEmulatorMode, wantsEmulators } from '../emulators';

const ready = {
  LOCAL_EMULATORS: 'true',
  FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
  FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
  GCLOUD_PROJECT: 'demo-amiunderpaid'
};

describe('emulators', () => {
  it('only treats LOCAL_EMULATORS=true as emulator mode', () => {
    expect(wantsEmulators({ LOCAL_EMULATORS: 'true' })).toBe(true);
    expect(wantsEmulators({ LOCAL_EMULATORS: '1' })).toBe(false);
    expect(wantsEmulators({})).toBe(false);
  });

  it('has nothing to say when emulator mode was not asked for', () => {
    expect(emulatorStartupProblem({})).toBeNull();
  });

  it('passes when both emulators and a demo- project are set', () => {
    expect(emulatorStartupProblem(ready)).toBeNull();
  });

  it.each([
    ['FIRESTORE_EMULATOR_HOST', 'the Firestore emulator'],
    ['FIREBASE_AUTH_EMULATOR_HOST', 'the Auth emulator']
  ])('names a missing %s', (key, label) => {
    expect(emulatorStartupProblem({ ...ready, [key]: undefined })).toContain(label);
  });

  it('refuses a non-demo project id, including the production one from .env', () => {
    const problem = emulatorStartupProblem({
      ...ready,
      GCLOUD_PROJECT: undefined,
      FIREBASE_PROJECT_ID: 'amiunderpaid-5a509'
    });
    expect(problem).toContain('a demo- project id (got "amiunderpaid-5a509")');
    expect(problem).toContain('pnpm dev:live');
    expect(emulatorStartupProblem({ ...ready, GCLOUD_PROJECT: undefined })).toContain('(got "")');
  });

  describe('resolveEmulatorMode', () => {
    const ready = {
      LOCAL_EMULATORS: 'true',
      FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
      FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
      GCLOUD_PROJECT: 'demo-amiunderpaid'
    };

    it('is off outside dev, even when asked for', () => {
      expect(resolveEmulatorMode(ready, false)).toBe(false);
    });

    it('is off in dev when not asked for', () => {
      expect(resolveEmulatorMode({}, true)).toBe(false);
    });

    it('is on in dev when asked for and the emulators are there', () => {
      expect(resolveEmulatorMode(ready, true)).toBe(true);
    });

    it('throws in dev when asked for but an emulator is missing', () => {
      expect(() =>
        resolveEmulatorMode({ ...ready, FIRESTORE_EMULATOR_HOST: undefined }, true)
      ).toThrow('Firestore emulator');
    });
  });
});
