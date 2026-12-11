import type { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { assertFails, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { readFileSync } from 'fs';
import { resolve } from 'path';

// storage.rules denies everything: nothing uses Firebase Storage since the recruiter product was
// retired (codebase audit C3, 2026-12-03)
let testEnv: RulesTestEnvironment;

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: 'demo-amiunderpaid',
    storage: {
      rules: readFileSync(resolve(__dirname, '../storage.rules'), 'utf8')
    }
  });
});

afterAll(async () => {
  await testEnv.cleanup();
});

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

describe('Storage Security Rules', () => {
  it('denies a signed-in user writing under their own recruiter_logos folder', async () => {
    const alice = testEnv.authenticatedContext('alice');
    await assertFails(alice.storage().ref('recruiter_logos/alice/logo.png').put(png));
  });

  it('denies a signed-in user writing anywhere else', async () => {
    const alice = testEnv.authenticatedContext('alice');
    await assertFails(alice.storage().ref('uploads/page.html').put(png));
  });

  it('denies anonymous reads', async () => {
    const anonymous = testEnv.unauthenticatedContext();
    await assertFails(anonymous.storage().ref('recruiter_logos/alice/logo.png').getDownloadURL());
  });
});
