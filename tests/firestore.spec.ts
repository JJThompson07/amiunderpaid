import type { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment
} from '@firebase/rules-unit-testing';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

let testEnv: RulesTestEnvironment;

beforeAll(async () => {
  // Initialize the test environment, loading the local rules file
  testEnv = await initializeTestEnvironment({
    projectId: 'demo-amiunderpaid',
    firestore: {
      rules: readFileSync(resolve(__dirname, '../firestore.rules'), 'utf8')
    }
  });
});

beforeEach(async () => {
  // Clear the database before each test
  await testEnv.clearFirestore();
});

afterAll(async () => {
  // Clean up
  await testEnv.cleanup();
});

describe('Firestore Security Rules', () => {
  describe('Users Collection (/users/{userId})', () => {
    it('allows a user to read their own profile', async () => {
      const alice = testEnv.authenticatedContext('alice', { email: 'alice@example.com' });
      await assertSucceeds(alice.firestore().collection('users').doc('alice').get());
    });

    it('denies a user from reading another user profile', async () => {
      const alice = testEnv.authenticatedContext('alice');
      await assertFails(alice.firestore().collection('users').doc('bob').get());
    });

    it('allows admins to read any profile', async () => {
      const admin = testEnv.authenticatedContext('admin', { admin: true });
      await assertSucceeds(admin.firestore().collection('users').doc('bob').get());
    });

    it('allows a user to update allowed fields on their profile', async () => {
      const alice = testEnv.authenticatedContext('alice');
      await assertSucceeds(
        alice
          .firestore()
          .collection('users')
          .doc('alice')
          .set({ name: 'Alice', agency_name: 'Agency' })
      );
    });

    it('denies a user from setting protected fields (role, status)', async () => {
      const alice = testEnv.authenticatedContext('alice');
      await assertFails(
        alice.firestore().collection('users').doc('alice').set({ name: 'Alice', role: 'admin' })
      );

      // Seed an existing doc via unauthenticated admin context
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await context
          .firestore()
          .collection('users')
          .doc('bob')
          .set({ name: 'Bob', status: 'active' });
      });

      const bob = testEnv.authenticatedContext('bob');
      await assertFails(
        bob.firestore().collection('users').doc('bob').update({ status: 'banned' })
      );
    });

    it('denies a user from self-granting UK national recruiter status', async () => {
      const alice = testEnv.authenticatedContext('alice');
      await assertFails(
        alice
          .firestore()
          .collection('users')
          .doc('alice')
          .set({ name: 'Alice', ukNationalStatus: 'active' })
      );

      await testEnv.withSecurityRulesDisabled(async (context) => {
        await context
          .firestore()
          .collection('users')
          .doc('bob')
          .set({ name: 'Bob', ukNationalStatus: 'inactive' });
      });

      const bob = testEnv.authenticatedContext('bob');
      await assertFails(
        bob.firestore().collection('users').doc('bob').update({ ukNationalStatus: 'active' })
      );
    });

    it('denies a user from self-granting USA national recruiter status', async () => {
      const alice = testEnv.authenticatedContext('alice');
      await assertFails(
        alice
          .firestore()
          .collection('users')
          .doc('alice')
          .set({ name: 'Alice', usaNationalStatus: 'active' })
      );

      await testEnv.withSecurityRulesDisabled(async (context) => {
        await context
          .firestore()
          .collection('users')
          .doc('bob')
          .set({ name: 'Bob', usaNationalStatus: 'inactive' });
      });

      const bob = testEnv.authenticatedContext('bob');
      await assertFails(
        bob.firestore().collection('users').doc('bob').update({ usaNationalStatus: 'active' })
      );
    });

    it('denies a user from self-granting territory claims', async () => {
      const alice = testEnv.authenticatedContext('alice');
      await assertFails(
        alice
          .firestore()
          .collection('users')
          .doc('alice')
          .set({ name: 'Alice', claims: ['east'] })
      );

      await testEnv.withSecurityRulesDisabled(async (context) => {
        await context.firestore().collection('users').doc('bob').set({ name: 'Bob' });
      });

      const bob = testEnv.authenticatedContext('bob');
      await assertFails(
        bob
          .firestore()
          .collection('users')
          .doc('bob')
          .update({ claims: ['east'] })
      );
    });

    it('allows admins to modify protected recruiter fields', async () => {
      const admin = testEnv.authenticatedContext('admin', { admin: true });

      await testEnv.withSecurityRulesDisabled(async (context) => {
        await context.firestore().collection('users').doc('bob').set({ name: 'Bob' });
      });

      await assertSucceeds(
        admin.firestore().collection('users').doc('bob').update({
          ukNationalStatus: 'active',
          usaNationalStatus: 'active',
          basicDiscount: 10,
          role: 'recruiter'
        })
      );
    });
  });

  describe('Server-Only Collections', () => {
    it('denies all client writes and reads to search_history', async () => {
      const alice = testEnv.authenticatedContext('alice');
      const admin = testEnv.authenticatedContext('admin', { admin: true });

      await assertFails(alice.firestore().collection('search_history').doc('1').get());
      await assertFails(admin.firestore().collection('search_history').doc('1').get());
      await assertFails(
        alice.firestore().collection('search_history').doc('1').set({ foo: 'bar' })
      );
    });

    it.each([
      'uk_regional_occupation_benchmarks',
      'uk_economic_indicators',
      'uk_rents',
      'uk_house_prices',
      'ecb_exchange_rates',
      'us_state_housing',
      'us_cpi_divisions',
      'us_economic_indicators',
      'esco_skills',
      'uk_soc_skills',
      'usa_soc_skills',
      'uk_regulated_professions',
      'market_jobs_cache',
      'market_distribution_cache',
      'industry_trends',
      'industry_trends_meta',
      'provider_usage',
      'api_keys',
      'api_accounts',
      'api_usage_fallback',
      'api_billing_emails',
      'ai_usage_records',
      'ai_usage_summaries',
      'consumer_tool_settings',
      'adzuna_categories',
      'adzuna_industry_trends',
      'adzuna_jobs_cache',
      'adzuna_distribution_cache'
    ])('denies all client reads and writes to %s, admins included', async (collectionName) => {
      const alice = testEnv.authenticatedContext('alice');
      const admin = testEnv.authenticatedContext('admin', { admin: true });

      await assertFails(alice.firestore().collection(collectionName).doc('1').get());
      await assertFails(admin.firestore().collection(collectionName).doc('1').get());
      await assertFails(alice.firestore().collection(collectionName).doc('1').set({ foo: 'bar' }));
      await assertFails(admin.firestore().collection(collectionName).doc('1').set({ foo: 'bar' }));
    });

    it('denies everyone the saved credit prices and their history, admins included', async () => {
      const anon = testEnv.unauthenticatedContext();
      const alice = testEnv.authenticatedContext('alice');
      const admin = testEnv.authenticatedContext('admin', { admin: true });
      for (const context of [anon, alice, admin]) {
        const prices = context
          .firestore()
          .collection('consumer_tool_settings')
          .doc('credit_prices');
        await assertFails(prices.get());
        await assertFails(prices.set({ prices: {} }));
        await assertFails(prices.collection('history').doc('h1').get());
        await assertFails(prices.collection('history').doc('h1').set({ changes: [] }));
      }
    });

    it.each([
      'esco_skills',
      'uk_soc_skills',
      'usa_soc_skills',
      'uk_regulated_professions',
      'ai_usage_records',
      'ai_usage_summaries'
    ])('denies signed-out reads and writes to %s', async (collectionName) => {
      const anon = testEnv.unauthenticatedContext();
      await assertFails(anon.firestore().collection(collectionName).doc('1').get());
      await assertFails(anon.firestore().collection(collectionName).doc('1').set({ foo: 'bar' }));
    });

    it('denies a developer their own API account, key and usage docs', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        const db = context.firestore();
        await db.collection('api_accounts').doc('alice').set({ plan: 'free', activeKeyCount: 1 });
        await db.collection('api_keys').doc('hash1').set({ uid: 'alice', last4: 'abcd' });
        await db
          .collection('api_usage_fallback')
          .doc('alice_2026-11')
          .set({ uid: 'alice', count: 3 });
      });
      const alice = testEnv.authenticatedContext('alice', { email_verified: true });

      await assertFails(alice.firestore().collection('api_accounts').doc('alice').get());
      await assertFails(
        alice.firestore().collection('api_accounts').doc('alice').update({ plan: 'enterprise' })
      );
      await assertFails(alice.firestore().collection('api_keys').doc('hash1').get());
      await assertFails(alice.firestore().collection('api_keys').where('uid', '==', 'alice').get());
      await assertFails(
        alice.firestore().collection('api_usage_fallback').doc('alice_2026-11').update({ count: 0 })
      );
    });

    it('denies everyone direct access to consumer accounts and their sub-collections', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        const db = context.firestore();
        await db
          .collection('consumer_accounts')
          .doc('alice')
          .set({ displayName: 'Alex', country: 'uk' });
        await db
          .collection('consumer_accounts')
          .doc('alice')
          .collection('cv_versions')
          .doc('1')
          .set({ title: 'Nurse' });
        await db
          .collection('consumer_accounts')
          .doc('alice')
          .collection('saved_cvs')
          .doc('cv1')
          .set({ name: 'Nurse CV', anonymisedText: '[Candidate]', inUse: true });
        await db
          .collection('consumer_accounts')
          .doc('alice')
          .collection('salary_history')
          .doc('h1')
          .set({ amount: 54000, date: '2025-03-01T00:00:00.000Z', source: 'backfill' });
        await db
          .collection('consumer_accounts')
          .doc('alice')
          .collection('credit_ledger')
          .doc('welcome')
          .set({ kind: 'welcome', amount: 10, balanceAfter: 10 });
        const report = db
          .collection('consumer_accounts')
          .doc('alice')
          .collection('reports')
          .doc('cv_score');
        await report.set({ toolId: 'cv_score', cvVersionNumber: 1 });
        await report.collection('versions').doc('1').set({ version: 1 });
        await db
          .collection('consumer_accounts')
          .doc('alice')
          .collection('path_unlocks')
          .doc('2134')
          .set({ socCode: '2134', kind: 'paid', treeSocs: ['2133'], chosenPath: null });
        // the path dive's job, a dive and its version (openspec paths-dive)
        const seeded = db.collection('consumer_accounts').doc('alice');
        await seeded
          .collection('path_dive_jobs')
          .doc('current')
          .set({ jobId: 'j1', status: 'ready', lockedPrice: 1 });
        const dive = seeded.collection('path_unlocks').doc('2134').collection('dives').doc('d1');
        await dive.set({ versionCount: 1, favouriteVersion: 1 });
        await dive
          .collection('versions')
          .doc('1')
          .set({ version: 1, plan: { moves: [] } });
        // a detailed comparison summary and its version (openspec paths-compare)
        const comparison = seeded
          .collection('path_unlocks')
          .doc('2134')
          .collection('comparisons')
          .doc('c1');
        await comparison.set({ versionCount: 1, favouriteVersion: 1 });
        await comparison
          .collection('versions')
          .doc('1')
          .set({ version: 1, result: { betterFit: 'a' } });
      });
      const contexts = [
        testEnv.authenticatedContext('alice', { email_verified: true }),
        testEnv.authenticatedContext('bob'),
        testEnv.authenticatedContext('admin', { admin: true }),
        testEnv.unauthenticatedContext()
      ];
      for (const ctx of contexts) {
        const account = ctx.firestore().collection('consumer_accounts').doc('alice');
        const cv = account.collection('cv_versions').doc('1');
        await assertFails(account.get());
        await assertFails(account.set({ displayName: 'Changed' }));
        await assertFails(account.update({ credits: 1000 }));
        await assertFails(account.delete());
        await assertFails(cv.get());
        await assertFails(cv.set({ title: 'Changed' }));
        // confirmed career profile versions (openspec cv-confirm-form): server-only too
        await assertFails(cv.update({ experience: { band: 'veteran' } }));
        await assertFails(cv.delete());
        await assertFails(account.collection('cv_versions').get());
        await assertFails(account.collection('cv_versions').doc('2').set({ title: 'New' }));
        // saved CVs (openspec saved-cvs): server-only like the rest of the account
        const saved = account.collection('saved_cvs').doc('cv1');
        await assertFails(saved.get());
        await assertFails(account.collection('saved_cvs').get());
        await assertFails(saved.set({ name: 'Changed' }));
        await assertFails(saved.update({ inUse: false }));
        await assertFails(saved.delete());
        await assertFails(account.collection('saved_cvs').doc('cv2').set({ name: 'New' }));
        // salary history (openspec dashboard-history): server-only like the rest of the account
        const salary = account.collection('salary_history').doc('h1');
        await assertFails(salary.get());
        await assertFails(account.collection('salary_history').get());
        await assertFails(salary.set({ amount: 1 }));
        await assertFails(salary.update({ amount: 1 }));
        await assertFails(salary.delete());
        await assertFails(account.collection('salary_history').doc('h2').set({ amount: 99000 }));
        // credit ledger (openspec credits): nobody adds or edits credits from a client
        const ledger = account.collection('credit_ledger');
        await assertFails(ledger.doc('welcome').get());
        await assertFails(ledger.get());
        await assertFails(ledger.doc('welcome').update({ amount: 1000 }));
        await assertFails(ledger.doc('welcome').delete());
        await assertFails(ledger.doc('e1').set({ kind: 'goodwill', amount: 1000 }));
        await assertFails(account.update({ creditsBalance: 1000 }));
        // reports (openspec report-framework): server-only, versions too
        const report = account.collection('reports').doc('cv_score');
        await assertFails(report.get());
        await assertFails(account.collection('reports').get());
        await assertFails(report.update({ 'sharing.enabled': true }));
        await assertFails(report.delete());
        await assertFails(account.collection('reports').doc('r2').set({ toolId: 'cv_score' }));
        await assertFails(report.collection('versions').doc('1').get());
        await assertFails(report.collection('versions').doc('2').set({ version: 2 }));
        // Define Your Path unlocks (openspec paths-unlock): nobody unlocks or edits a path from a
        // client
        const unlocks = account.collection('path_unlocks');
        await assertFails(unlocks.doc('2134').get());
        await assertFails(unlocks.get());
        await assertFails(unlocks.where('kind', '==', 'paid').get());
        await assertFails(unlocks.doc('2134').update({ chosenPath: { steps: [] } }));
        await assertFails(unlocks.doc('2134').delete());
        await assertFails(unlocks.doc('1137').set({ socCode: '1137', kind: 'paid' }));
        // path dives (openspec paths-dive): the job, the plans and their versions are server-only;
        // a client can't start, finish, charge or rewrite one
        const job = account.collection('path_dive_jobs').doc('current');
        await assertFails(job.get());
        await assertFails(job.set({ status: 'writing' }));
        await assertFails(job.update({ status: 'ready' }));
        await assertFails(job.delete());
        await assertFails(account.collection('path_dive_jobs').get());
        const dive = unlocks.doc('2134').collection('dives').doc('d1');
        await assertFails(dive.get());
        await assertFails(dive.set({ versionCount: 0 }));
        await assertFails(dive.update({ favouriteVersion: 2 }));
        await assertFails(dive.delete());
        await assertFails(unlocks.doc('2134').collection('dives').get());
        await assertFails(dive.collection('versions').doc('1').get());
        await assertFails(dive.collection('versions').doc('2').set({ version: 2 }));
        // detailed comparison summaries (openspec paths-compare): server-only, versions too; a
        // client can't buy, rewrite or pick the favourite of one
        const comparison = unlocks.doc('2134').collection('comparisons').doc('c1');
        await assertFails(comparison.get());
        await assertFails(comparison.set({ versionCount: 0 }));
        await assertFails(comparison.update({ favouriteVersion: 2 }));
        await assertFails(comparison.delete());
        await assertFails(unlocks.doc('2134').collection('comparisons').get());
        await assertFails(comparison.collection('versions').doc('1').get());
        await assertFails(comparison.collection('versions').doc('2').set({ version: 2 }));
      }
    });

    it('denies everyone every operation on the credits support collections', async () => {
      const collections = [
        'consumer_email_claims',
        'consumer_stripe_events',
        'consumer_credit_receipts',
        'public_report_links'
      ];
      await testEnv.withSecurityRulesDisabled(async (context) => {
        for (const name of collections) {
          await context.firestore().collection(name).doc('d1').set({ at: '2026-12-23' });
        }
      });
      const contexts = [
        testEnv.unauthenticatedContext(),
        testEnv.authenticatedContext('alice', { email_verified: true }),
        testEnv.authenticatedContext('bob'),
        testEnv.authenticatedContext('admin', { admin: true })
      ];
      for (const ctx of contexts) {
        for (const name of collections) {
          const collection = ctx.firestore().collection(name);
          await assertFails(collection.doc('d1').get());
          await assertFails(collection.get());
          await assertFails(collection.doc('d2').set({ welcomeCreditsGranted: false }));
          await assertFails(collection.doc('d1').update({ at: 'changed' }));
          await assertFails(collection.doc('d1').delete());
        }
      }
    });

    it('denies everyone every operation on the CV score skill-match cache', async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await context
          .firestore()
          .collection('cv_skill_match_cache')
          .doc('abc')
          .set({ escoVersion: 'v1.2.1', matchedSkillId: null, relatedToJob: true });
      });
      const contexts = [
        testEnv.unauthenticatedContext(),
        testEnv.authenticatedContext('alice', { email_verified: true }),
        testEnv.authenticatedContext('bob'),
        testEnv.authenticatedContext('admin', { admin: true })
      ];
      for (const ctx of contexts) {
        const cache = ctx.firestore().collection('cv_skill_match_cache');
        await assertFails(cache.doc('abc').get());
        await assertFails(cache.get());
        await assertFails(cache.doc('new').set({ matchedSkillId: 'x' }));
        await assertFails(cache.doc('abc').update({ relatedToJob: false }));
        await assertFails(cache.doc('abc').delete());
      }
    });

    it("denies a developer their own bonus calls and the admin's adjustment log", async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        const db = context.firestore();
        await db
          .collection('api_accounts')
          .doc('alice')
          .set({ plan: 'free', bonusCalls: { '2026-12': 500 } });
        await db
          .collection('api_accounts')
          .doc('alice')
          .collection('bonus_adjustments')
          .doc('a1')
          .set({ month: '2026-12', change: 500, balance: 500, adminUid: 'admin' });
      });
      const alice = testEnv.authenticatedContext('alice', { email_verified: true });
      const admin = testEnv.authenticatedContext('admin', { admin: true });
      const adjustments = (
        ctx: typeof alice
      ): ReturnType<ReturnType<typeof alice.firestore>['collection']> =>
        ctx.firestore().collection('api_accounts').doc('alice').collection('bonus_adjustments');

      await assertFails(
        alice
          .firestore()
          .collection('api_accounts')
          .doc('alice')
          .update({ 'bonusCalls.2026-12': 100_000 })
      );
      for (const ctx of [alice, admin]) {
        await assertFails(adjustments(ctx).doc('a1').get());
        await assertFails(adjustments(ctx).get());
        await assertFails(adjustments(ctx).doc('a2').set({ change: 1_000 }));
      }
    });

    it('denies all client writes and reads to mail', async () => {
      const alice = testEnv.authenticatedContext('alice');

      await assertFails(alice.firestore().collection('mail').doc('1').get());
      await assertFails(alice.firestore().collection('mail').doc('1').set({ to: 'x@x.com' }));
    });
  });

  describe('Retired recruiter collections are server-only', () => {
    it.each([
      ['leads', { recruiterId: 'recruiter_uid' }],
      ['territory_category_owners', { territoryId: 1, categoryValue: 'dev' }],
      ['recruiter_contact_settings', { logoUrl: 'x' }]
    ])('denies client reads and writes on %s, even for the owner', async (name, data) => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await context.firestore().collection(name).doc('recruiter_uid').set(data);
      });

      const owner = testEnv.authenticatedContext('recruiter_uid');
      const ref = owner.firestore().collection(name).doc('recruiter_uid');
      await assertFails(ref.get());
      await assertFails(ref.set(data));
      await assertFails(owner.firestore().collection(name).get());
      await assertFails(
        testEnv.unauthenticatedContext().firestore().collection(name).doc('recruiter_uid').get()
      );
    });
  });
});
