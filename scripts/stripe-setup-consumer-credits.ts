// Am I Underpaid credits setup (openspec credits, task 0.3, design §2). On the Am I Underpaid
// Stripe account (CONSUMER_STRIPE_SECRET_KEY, never Benchmark My Role's), idempotently ensures:
//
// - the "Am I Underpaid Credits" product (found by `metadata.product = 'ami_credits'`)
// - one one-time GBP price per bundle in shared/utils/credits.ts (lookup keys `ami_credits_30`,
//   `ami_credits_100`)
//
// Dry run by default: it reads and prints what it would create, and writes nothing. Existing
// objects are reused and never modified; a price whose amount differs from the bundle is reported,
// not changed (Stripe prices are immutable: make a new lookup key instead).
//
//   pnpm tsx scripts/stripe-setup-consumer-credits.ts                    dry run, test key only
//   pnpm tsx scripts/stripe-setup-consumer-credits.ts --execute          create, test key only
//   pnpm tsx scripts/stripe-setup-consumer-credits.ts --execute --live   also accepts a live key
//
// Prints object ids only, never the key.
import * as dotenv from 'dotenv';
import { pathToFileURL } from 'node:url';
import Stripe from 'stripe';
import { CONSUMER_CREDITS_PRODUCT, CREDIT_BUNDLES } from '../shared/utils/credits';
import { STRIPE_API_VERSION } from '../server/utils/consumer/stripe';

type Log = (line: string) => void;

const TEST_KEY = /^(sk|rk)_test_/;
const LIVE_KEY = /^(sk|rk)_live_/;

export const PRODUCT_NAME = 'Am I Underpaid Credits';

/** The key, if this run may use it: test keys always, live keys only with --live. */
export const checkKey = (key: string | undefined, allowLive: boolean): string => {
  if (!key) {
    throw new Error('CONSUMER_STRIPE_SECRET_KEY is not set.');
  }
  if (TEST_KEY.test(key) || (allowLive && LIVE_KEY.test(key))) {
    return key;
  }
  throw new Error(
    LIVE_KEY.test(key)
      ? 'Refusing a live key without --live.'
      : 'CONSUMER_STRIPE_SECRET_KEY is not a Stripe secret or restricted key.'
  );
};

export type SetupResult = {
  product: string | null;
  prices: Record<string, string | null>;
  mismatches: string[];
};

const findProduct = async (stripe: Stripe): Promise<string | null> => {
  for await (const product of stripe.products.list({ active: true, limit: 100 })) {
    if (product.metadata?.product === CONSUMER_CREDITS_PRODUCT) {
      return product.id;
    }
  }
  return null;
};

/** Create (with `execute`) or report every Stripe object 5a's checkout needs. */
export const setupConsumerCredits = async (
  stripe: Stripe,
  log: Log,
  execute: boolean
): Promise<SetupResult> => {
  let product = await findProduct(stripe);
  if (product) {
    log(`product ${product} (existing)`);
  } else if (execute) {
    product = (
      await stripe.products.create({
        name: PRODUCT_NAME,
        metadata: { product: CONSUMER_CREDITS_PRODUCT }
      })
    ).id;
    log(`product ${product} (created)`);
  } else {
    log(`product "${PRODUCT_NAME}" (would create)`);
  }

  const { data } = await stripe.prices.list({
    lookup_keys: CREDIT_BUNDLES.map((bundle) => bundle.stripeLookupKey),
    active: true,
    limit: CREDIT_BUNDLES.length
  });
  const existing = new Map(data.map((price) => [price.lookup_key, price]));
  const prices: Record<string, string | null> = {};
  const mismatches: string[] = [];

  for (const bundle of CREDIT_BUNDLES) {
    const key = bundle.stripeLookupKey;
    const found = existing.get(key);
    if (found) {
      const matches =
        found.currency === 'gbp' && found.unit_amount === bundle.pricePence && !found.recurring;
      if (!matches) {
        mismatches.push(key);
      }
      prices[key] = found.id;
      log(`price ${key} ${found.id} (existing${matches ? '' : ', DIFFERS from the bundle'})`);
      continue;
    }
    if (!execute || !product) {
      prices[key] = null;
      log(`price ${key} £${(bundle.pricePence / 100).toFixed(2)} (would create)`);
      continue;
    }
    const created = await stripe.prices.create({
      product,
      currency: 'gbp',
      unit_amount: bundle.pricePence,
      lookup_key: key,
      nickname: `${bundle.credits} credits`,
      metadata: { product: CONSUMER_CREDITS_PRODUCT, bundleId: bundle.id }
    });
    prices[key] = created.id;
    log(`price ${key} ${created.id} (created)`);
  }
  return { product, prices, mismatches };
};

const main = async (): Promise<void> => {
  dotenv.config({ path: '.env', quiet: true } as never);
  const execute = process.argv.includes('--execute');
  const key = checkKey(process.env.CONSUMER_STRIPE_SECRET_KEY, process.argv.includes('--live'));
  const log: Log = (line) => console.log(line);
  log(`Stripe ${TEST_KEY.test(key) ? 'test' : 'LIVE'} mode, ${execute ? 'EXECUTE' : 'dry run'}`);
  const result = await setupConsumerCredits(
    new Stripe(key, { apiVersion: STRIPE_API_VERSION }),
    log,
    execute
  );
  if (result.mismatches.length > 0) {
    log(`WARNING: these prices differ from the bundles: ${result.mismatches.join(', ')}`);
    process.exitCode = 1;
  }
  if (!execute) {
    log('Dry run: nothing was written. Run again with --execute to create.');
  }
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Setup failed');
    process.exitCode = 1;
  });
}
