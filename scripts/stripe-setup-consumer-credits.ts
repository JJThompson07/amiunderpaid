// Am I Underpaid credits setup (openspec credits, task 0.3, design §2). On the Am I Underpaid
// Stripe account (CONSUMER_STRIPE_SECRET_KEY, never Benchmark My Role's), idempotently ensures:
//
// - the "Am I Underpaid Credits" product (found by `metadata.product = 'ami_credits'`), with the
//   tax code US sales tax is worked out on (`txcd_10103000`, openspec us-credits)
// - one one-time price per bundle and currency in shared/utils/credits.ts: GBP (`ami_credits_30`,
//   `ami_credits_100`) and tax-exclusive USD (`ami_credits_30_usd`, `ami_credits_100_usd`)
//
// Dry run by default: it reads and prints what it would create, and writes nothing. Existing
// objects are reused, and only the product's missing tax code is ever set; a price whose amount
// differs from the bundle is reported, not changed (Stripe prices are immutable: make a new lookup key instead).
//
//   pnpm tsx scripts/stripe-setup-consumer-credits.ts                    dry run, test key only
//   pnpm tsx scripts/stripe-setup-consumer-credits.ts --execute          create, test key only
//   pnpm tsx scripts/stripe-setup-consumer-credits.ts --execute --live   also accepts a live key
//
// Prints object ids only, never the key.
import * as dotenv from 'dotenv';
import { pathToFileURL } from 'node:url';
import Stripe from 'stripe';
import {
  bundlePriceFor,
  CONSUMER_CREDITS_PRODUCT,
  CREDIT_BUNDLES,
  stripeCurrencyOf
} from '../shared/utils/credits';
import { CURRENCIES, formatCurrency } from '../shared/utils/exchangeRate';
import { STRIPE_API_VERSION } from '../server/utils/api/billing';

type Log = (line: string) => void;

const TEST_KEY = /^(sk|rk)_test_/;
const LIVE_KEY = /^(sk|rk)_live_/;

export const PRODUCT_NAME = 'Am I Underpaid Credits';
/**
 * Stripe's "Software as a service, personal use" code (openspec us-credits): its code for
 * AI-powered software for consumers, and what US sales tax is worked out on once it's on.
 */
export const CONSUMER_TAX_CODE = 'txcd_10103000';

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

type FoundProduct = { id: string; taxCode: string | null };

const findProduct = async (stripe: Stripe): Promise<FoundProduct | null> => {
  for await (const product of stripe.products.list({ active: true, limit: 100 })) {
    if (product.metadata?.product === CONSUMER_CREDITS_PRODUCT) {
      const taxCode = product.tax_code;
      return {
        id: product.id,
        taxCode: typeof taxCode === 'string' ? taxCode : (taxCode?.id ?? null)
      };
    }
  }
  return null;
};

/** The product, with its tax code set (created, updated, or reported on a dry run). */
const ensureProduct = async (
  stripe: Stripe,
  log: Log,
  execute: boolean
): Promise<string | null> => {
  const found = await findProduct(stripe);
  if (!found) {
    if (!execute) {
      log(`product "${PRODUCT_NAME}" (would create)`);
      return null;
    }
    const created = await stripe.products.create({
      name: PRODUCT_NAME,
      tax_code: CONSUMER_TAX_CODE,
      metadata: { product: CONSUMER_CREDITS_PRODUCT }
    });
    log(`product ${created.id} (created)`);
    return created.id;
  }
  if (found.taxCode === CONSUMER_TAX_CODE) {
    log(`product ${found.id} (existing)`);
  } else if (execute) {
    await stripe.products.update(found.id, { tax_code: CONSUMER_TAX_CODE });
    log(`product ${found.id} (existing, tax code set to ${CONSUMER_TAX_CODE})`);
  } else {
    log(`product ${found.id} (existing, would set tax code ${CONSUMER_TAX_CODE})`);
  }
  return found.id;
};

/** Create (with `execute`) or report every Stripe object the credits checkout needs. */
export const setupConsumerCredits = async (
  stripe: Stripe,
  log: Log,
  execute: boolean
): Promise<SetupResult> => {
  const product = await ensureProduct(stripe, log, execute);
  // one price per bundle and currency (openspec us-credits)
  const wanted = CREDIT_BUNDLES.flatMap((bundle) =>
    CURRENCIES.map((currency) => ({ bundle, currency, price: bundlePriceFor(bundle, currency) }))
  );
  const { data } = await stripe.prices.list({
    lookup_keys: wanted.map(({ price }) => price.stripeLookupKey),
    active: true,
    limit: wanted.length
  });
  const existing = new Map(data.map((price) => [price.lookup_key, price]));
  const prices: Record<string, string | null> = {};
  const mismatches: string[] = [];

  for (const { bundle, currency, price } of wanted) {
    const key = price.stripeLookupKey;
    const stripeCurrency = stripeCurrencyOf(currency);
    // dollars are tax-exclusive, so US sales tax goes on top once it's switched on; pounds are
    // the whole price (not VAT-registered, 5a) and keep 5a's prices as they are
    const taxBehavior = currency === 'USD' ? 'exclusive' : null;
    const found = existing.get(key);
    if (found) {
      const matches =
        found.currency === stripeCurrency &&
        found.unit_amount === price.amountMinor &&
        !found.recurring &&
        (taxBehavior === null || found.tax_behavior === taxBehavior);
      if (!matches) {
        mismatches.push(key);
      }
      prices[key] = found.id;
      log(`price ${key} ${found.id} (existing${matches ? '' : ', DIFFERS from the bundle'})`);
      continue;
    }
    if (!execute || !product) {
      prices[key] = null;
      log(`price ${key} ${formatCurrency(price.amountMinor / 100, currency, 2)} (would create)`);
      continue;
    }
    const created = await stripe.prices.create({
      product,
      currency: stripeCurrency,
      unit_amount: price.amountMinor,
      ...(taxBehavior ? { tax_behavior: taxBehavior } : {}),
      lookup_key: key,
      nickname: `${bundle.credits} credits (${currency})`,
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
