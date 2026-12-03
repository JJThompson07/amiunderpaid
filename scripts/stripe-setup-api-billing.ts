// BenchmarkMyRole API billing setup (openspec api-keys-metering-billing, task 6.1, design D4).
// Idempotently creates, in whichever Stripe mode STRIPE_SECRET_KEY is in:
//
// - the `bmr_api_request` meter
// - the Hobby, Team and overage products (found by metadata)
// - one monthly base price per Hobby and Team level (lookup key `bmr_api_<level>`)
// - the shared metered overage price, £0.001 a request (lookup key `bmr_api_overage`)
// - the one-off £1 minimum charge (lookup key `bmr_api_minimum`, openspec api-billing-calendar-month)
// - the API's Billing Portal configuration (found by `metadata.product`): payment method,
//   invoices and cancellation at period end; subscription update off (levels change through
//   /api/developer/change-level)
//
// Existing objects are reused and never modified: a price whose amount differs from PLANS is
// reported, not changed (Stripe prices are immutable; make a new lookup key instead).
//
//   pnpm tsx scripts/stripe-setup-api-billing.ts           test mode only (sk_test_ / rk_test_)
//   pnpm tsx scripts/stripe-setup-api-billing.ts --live    also accepts a live key
//
// Prints object ids only, never the key.
import * as dotenv from 'dotenv';
import { pathToFileURL } from 'node:url';
import Stripe from 'stripe';
import { API_PRODUCT, METER_EVENT_NAME, STRIPE_API_VERSION } from '../server/utils/api/billing';
import { MINIMUM_CHARGE_PENCE } from '../shared/utils/apiBilling';
import {
  MINIMUM_PRICE_LOOKUP_KEY,
  OVERAGE_GBP_PER_1000,
  OVERAGE_PRICE_LOOKUP_KEY,
  PLAN_LEVELS,
  PLANS
} from '../server/utils/api/plans';
import type { PlanFamily } from '../server/utils/api/plans';

type Log = (line: string) => void;

const TEST_KEY = /^(sk|rk)_test_/;
const LIVE_KEY = /^(sk|rk)_live_/;

/** The key, if this run may use it: test keys always, live keys only with --live. */
export const checkKey = (key: string | undefined, allowLive: boolean): string => {
  if (!key) {
    throw new Error('STRIPE_SECRET_KEY is not set.');
  }
  if (TEST_KEY.test(key) || (allowLive && LIVE_KEY.test(key))) {
    return key;
  }
  throw new Error(
    LIVE_KEY.test(key)
      ? 'Refusing a live key without --live.'
      : 'STRIPE_SECRET_KEY is not a Stripe secret or restricted key.'
  );
};

// £0.001 a request in pence, as Stripe's decimal string
export const OVERAGE_UNIT_AMOUNT_DECIMAL = String((OVERAGE_GBP_PER_1000 * 100) / 1000);

type ProductFamily = 'hobby' | 'team' | 'overage' | 'minimum';

const PRODUCT_NAMES: Record<ProductFamily, string> = {
  hobby: 'BenchmarkMyRole API Hobby',
  team: 'BenchmarkMyRole API Team',
  overage: 'BenchmarkMyRole API overage',
  minimum: 'BenchmarkMyRole API minimum charge'
};

export type SetupResult = {
  meter: string;
  products: Record<string, string>;
  prices: Record<string, string>;
  portalConfiguration: string;
  mismatches: string[];
};

const findOrCreateMeter = async (stripe: Stripe, log: Log): Promise<string> => {
  for await (const meter of stripe.billing.meters.list({ status: 'active', limit: 100 })) {
    if (meter.event_name === METER_EVENT_NAME) {
      log(`meter ${meter.id} (existing)`);
      return meter.id;
    }
  }
  const meter = await stripe.billing.meters.create({
    display_name: 'BenchmarkMyRole API requests over the allowance',
    event_name: METER_EVENT_NAME,
    default_aggregation: { formula: 'sum' },
    customer_mapping: { type: 'by_id', event_payload_key: 'stripe_customer_id' },
    value_settings: { event_payload_key: 'value' }
  });
  log(`meter ${meter.id} (created)`);
  return meter.id;
};

const findOrCreateProduct = async (
  stripe: Stripe,
  family: ProductFamily,
  log: Log
): Promise<string> => {
  for await (const product of stripe.products.list({ active: true, limit: 100 })) {
    if (product.metadata?.product === API_PRODUCT && product.metadata?.family === family) {
      log(`product ${family} ${product.id} (existing)`);
      return product.id;
    }
  }
  const product = await stripe.products.create({
    name: PRODUCT_NAMES[family],
    metadata: { product: API_PRODUCT, family }
  });
  log(`product ${family} ${product.id} (created)`);
  return product.id;
};

type WantedPrice = {
  lookupKey: string;
  product: string;
  create: Stripe.PriceCreateParams;
  matches: (price: Stripe.Price) => boolean;
};

const ensurePrices = async (
  stripe: Stripe,
  wanted: WantedPrice[],
  log: Log
): Promise<{ prices: Record<string, string>; mismatches: string[] }> => {
  const { data } = await stripe.prices.list({
    lookup_keys: wanted.map((price) => price.lookupKey),
    active: true,
    limit: wanted.length
  });
  const existing = new Map(data.map((price) => [price.lookup_key, price]));
  const prices: Record<string, string> = {};
  const mismatches: string[] = [];

  for (const price of wanted) {
    const found = existing.get(price.lookupKey);
    if (found) {
      prices[price.lookupKey] = found.id;
      if (!price.matches(found)) {
        mismatches.push(price.lookupKey);
      }
      log(
        `price ${price.lookupKey} ${found.id} (existing${price.matches(found) ? '' : ', DIFFERS from PLANS'})`
      );
      continue;
    }
    const created = await stripe.prices.create(price.create);
    prices[price.lookupKey] = created.id;
    log(`price ${price.lookupKey} ${created.id} (created)`);
  }
  return { prices, mismatches };
};

const findOrCreatePortalConfiguration = async (stripe: Stripe, log: Log): Promise<string> => {
  for await (const configuration of stripe.billingPortal.configurations.list({ limit: 100 })) {
    if (configuration.active && configuration.metadata?.product === API_PRODUCT) {
      log(`portal configuration ${configuration.id} (existing)`);
      return configuration.id;
    }
  }
  const configuration = await stripe.billingPortal.configurations.create({
    metadata: { product: API_PRODUCT },
    business_profile: { headline: 'BenchmarkMyRole API billing' },
    features: {
      payment_method_update: { enabled: true },
      invoice_history: { enabled: true },
      subscription_cancel: { enabled: true, mode: 'at_period_end' },
      subscription_update: { enabled: false }
    }
  });
  log(`portal configuration ${configuration.id} (created)`);
  return configuration.id;
};

/** Create or reuse every Stripe object the API's billing needs. */
export const setupApiBilling = async (stripe: Stripe, log: Log): Promise<SetupResult> => {
  const meter = await findOrCreateMeter(stripe, log);
  const products: Record<string, string> = {};
  for (const family of ['hobby', 'team', 'overage', 'minimum'] as const) {
    products[family] = await findOrCreateProduct(stripe, family, log);
  }

  const wanted: WantedPrice[] = PLAN_LEVELS.filter(
    (level) => PLANS[level].stripeBasePriceLookupKey !== null
  ).map((level) => {
    const plan = PLANS[level];
    const pence = Math.round(plan.priceGbp! * 100);
    const lookupKey = plan.stripeBasePriceLookupKey!;
    const product = products[plan.family as Extract<PlanFamily, 'hobby' | 'team'>]!;
    return {
      lookupKey,
      product,
      create: {
        product,
        currency: 'gbp',
        unit_amount: pence,
        recurring: { interval: 'month', usage_type: 'licensed' },
        tax_behavior: 'exclusive',
        lookup_key: lookupKey,
        nickname: `${plan.monthlyIncluded!.toLocaleString('en-GB')} requests a month`,
        metadata: { product: API_PRODUCT, level }
      },
      matches: (price) =>
        price.currency === 'gbp' &&
        price.unit_amount === pence &&
        price.recurring?.interval === 'month' &&
        price.recurring?.usage_type === 'licensed'
    };
  });
  wanted.push({
    lookupKey: OVERAGE_PRICE_LOOKUP_KEY,
    product: products.overage!,
    create: {
      product: products.overage!,
      currency: 'gbp',
      unit_amount_decimal: OVERAGE_UNIT_AMOUNT_DECIMAL,
      recurring: { interval: 'month', usage_type: 'metered', meter },
      billing_scheme: 'per_unit',
      tax_behavior: 'exclusive',
      lookup_key: OVERAGE_PRICE_LOOKUP_KEY,
      nickname: `Requests over the allowance, £${OVERAGE_GBP_PER_1000} per 1,000`,
      metadata: { product: API_PRODUCT }
    },
    matches: (price) =>
      price.currency === 'gbp' &&
      Number(price.unit_amount_decimal) === Number(OVERAGE_UNIT_AMOUNT_DECIMAL) &&
      price.recurring?.usage_type === 'metered' &&
      price.recurring?.meter === meter
  });

  wanted.push({
    lookupKey: MINIMUM_PRICE_LOOKUP_KEY,
    product: products.minimum!,
    create: {
      product: products.minimum!,
      currency: 'gbp',
      unit_amount: MINIMUM_CHARGE_PENCE,
      tax_behavior: 'exclusive',
      lookup_key: MINIMUM_PRICE_LOOKUP_KEY,
      nickname: 'Minimum charge for a part-month or an upgrade',
      metadata: { product: API_PRODUCT }
    },
    matches: (price) =>
      price.currency === 'gbp' &&
      price.unit_amount === MINIMUM_CHARGE_PENCE &&
      !price.recurring
  });

  const { prices, mismatches } = await ensurePrices(stripe, wanted, log);
  const portalConfiguration = await findOrCreatePortalConfiguration(stripe, log);
  return { meter, products, prices, portalConfiguration, mismatches };
};

const main = async (): Promise<void> => {
  dotenv.config({ path: '.env', quiet: true } as never);
  const allowLive = process.argv.includes('--live');
  const key = checkKey(process.env.STRIPE_SECRET_KEY, allowLive);
  const mode = TEST_KEY.test(key) ? 'test' : 'LIVE';
  const log: Log = (line) => console.log(line);
  log(`Stripe ${mode} mode`);
  const result = await setupApiBilling(new Stripe(key, { apiVersion: STRIPE_API_VERSION }), log);
  if (result.mismatches.length > 0) {
    log(`WARNING: these prices differ from PLANS: ${result.mismatches.join(', ')}`);
    process.exitCode = 1;
  }
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Setup failed');
    process.exitCode = 1;
  });
}
