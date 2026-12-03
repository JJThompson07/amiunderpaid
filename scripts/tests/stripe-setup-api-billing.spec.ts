import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dirname, resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import type Stripe from 'stripe';

vi.mock('../../server/utils/firebase', () => ({ useAdminFirestore: vi.fn() }));

const { checkKey, OVERAGE_UNIT_AMOUNT_DECIMAL, setupApiBilling } =
  await import('../stripe-setup-api-billing');

// --- a Stripe fake that remembers what it created ------------------------------------------------
type Obj = Record<string, unknown> & { id: string };
let seq = 0;
const created: { kind: string; params: Record<string, unknown> }[] = [];
let meters: Obj[] = [];
let products: Obj[] = [];
let prices: Obj[] = [];
let configurations: Obj[] = [];

const listing =
  (items: () => Obj[]): (() => AsyncIterable<Obj>) =>
  (): AsyncIterable<Obj> => ({
    async *[Symbol.asyncIterator](): AsyncGenerator<Obj> {
      yield* items();
    }
  });
const creating =
  (
    kind: string,
    into: () => Obj[],
    shape: (params: Record<string, unknown>) => Obj = (p) => ({ ...p, id: '' })
  ) =>
  async (params: Record<string, unknown>): Promise<Obj> => {
    const obj = { ...shape(params), id: `${kind}_${++seq}` };
    into().push(obj);
    created.push({ kind, params });
    return obj;
  };

const stripe = {
  billing: {
    meters: { list: listing(() => meters), create: creating('mtr', () => meters) }
  },
  products: { list: listing(() => products), create: creating('prod', () => products) },
  prices: {
    list: async (params: { lookup_keys: string[] }): Promise<{ data: Obj[] }> => ({
      data: prices.filter((price) => params.lookup_keys.includes(price.lookup_key as string))
    }),
    create: creating(
      'price',
      () => prices,
      (params) => ({
        ...params,
        id: '',
        unit_amount: params.unit_amount ?? null,
        recurring: params.recurring
      })
    )
  },
  billingPortal: {
    configurations: {
      list: listing(() => configurations),
      create: creating(
        'bpc',
        () => configurations,
        (params) => ({ ...params, id: '', active: true })
      )
    }
  }
} as unknown as Stripe;

const log = vi.fn();

beforeEach(() => {
  seq = 0;
  created.length = 0;
  meters = [];
  products = [];
  prices = [];
  configurations = [];
  log.mockClear();
});

describe('checkKey', () => {
  it('accepts test keys, and live keys only with --live', () => {
    expect(checkKey('sk_test_abc', false)).toBe('sk_test_abc');
    expect(checkKey('rk_test_abc', false)).toBe('rk_test_abc');
    expect(checkKey('sk_live_abc', true)).toBe('sk_live_abc');
    expect(() => checkKey('sk_live_abc', false)).toThrow('Refusing a live key without --live.');
    expect(() => checkKey('pk_test_abc', true)).toThrow('not a Stripe secret');
    expect(() => checkKey(undefined, true)).toThrow('not set');
  });

  it('never echoes the key in its errors', () => {
    expect(() => checkKey('sk_live_SECRETVALUE', false)).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining('SECRETVALUE') })
    );
  });
});

describe('setupApiBilling', () => {
  it('creates the meter, four products, six base prices, the overage and minimum prices and the portal', async () => {
    const result = await setupApiBilling(stripe, log);

    expect(created.filter((c) => c.kind === 'mtr')).toEqual([
      {
        kind: 'mtr',
        params: expect.objectContaining({
          event_name: 'bmr_api_request',
          default_aggregation: { formula: 'sum' },
          customer_mapping: { type: 'by_id', event_payload_key: 'stripe_customer_id' },
          value_settings: { event_payload_key: 'value' }
        })
      }
    ]);
    expect(Object.keys(result.products)).toEqual(['hobby', 'team', 'overage', 'minimum']);
    expect(Object.keys(result.prices).sort()).toEqual([
      'bmr_api_hobby_15k',
      'bmr_api_hobby_30k',
      'bmr_api_hobby_5k',
      'bmr_api_minimum',
      'bmr_api_overage',
      'bmr_api_team_100k',
      'bmr_api_team_250k',
      'bmr_api_team_50k'
    ]);

    const priceParams = Object.fromEntries(
      created.filter((c) => c.kind === 'price').map((c) => [c.params.lookup_key, c.params])
    );
    expect(priceParams.bmr_api_hobby_5k).toMatchObject({
      product: result.products.hobby,
      currency: 'gbp',
      unit_amount: 500,
      recurring: { interval: 'month', usage_type: 'licensed' },
      tax_behavior: 'exclusive'
    });
    expect(priceParams.bmr_api_team_250k).toMatchObject({
      product: result.products.team,
      unit_amount: 5000
    });
    expect(priceParams.bmr_api_overage).toMatchObject({
      product: result.products.overage,
      unit_amount_decimal: '0.1',
      recurring: { interval: 'month', usage_type: 'metered', meter: result.meter },
      billing_scheme: 'per_unit'
    });
    // one-off (no `recurring`), so it can go on the next invoice as an invoice item
    expect(priceParams.bmr_api_minimum).toMatchObject({
      product: result.products.minimum,
      currency: 'gbp',
      unit_amount: 100,
      tax_behavior: 'exclusive'
    });
    expect(priceParams.bmr_api_minimum).not.toHaveProperty('recurring');
    expect(created.find((c) => c.kind === 'bpc')!.params).toMatchObject({
      metadata: { product: 'bmr_api' },
      features: {
        payment_method_update: { enabled: true },
        invoice_history: { enabled: true },
        subscription_cancel: { enabled: true, mode: 'at_period_end' },
        subscription_update: { enabled: false }
      }
    });
    expect(result.mismatches).toEqual([]);
  });

  it('is idempotent: a second run reuses everything', async () => {
    const first = await setupApiBilling(stripe, log);
    created.length = 0;
    const second = await setupApiBilling(stripe, log);
    expect(created).toEqual([]);
    expect(second).toEqual(first);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('(existing)'));
  });

  it('reports, without changing, an existing price that differs from PLANS', async () => {
    await setupApiBilling(stripe, log);
    const hobby = prices.find((price) => price.lookup_key === 'bmr_api_hobby_5k')!;
    hobby.unit_amount = 600;
    const overage = prices.find((price) => price.lookup_key === 'bmr_api_overage')!;
    overage.unit_amount_decimal = '0.2';
    const minimum = prices.find((price) => price.lookup_key === 'bmr_api_minimum')!;
    minimum.unit_amount = 50;
    created.length = 0;

    const result = await setupApiBilling(stripe, log);
    expect(result.mismatches.sort()).toEqual([
      'bmr_api_hobby_5k',
      'bmr_api_minimum',
      'bmr_api_overage'
    ]);
    expect(created).toEqual([]);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('DIFFERS from PLANS'));
  });

  it('ignores inactive portal configurations and other products', async () => {
    configurations.push({ id: 'bpc_old', active: false, metadata: { product: 'bmr_api' } });
    products.push({ id: 'prod_other', metadata: { product: 'territories' } });
    meters.push({ id: 'mtr_other', event_name: 'something_else' });
    const result = await setupApiBilling(stripe, log);
    expect(result.portalConfiguration).not.toBe('bpc_old');
    expect(result.meter).not.toBe('mtr_other');
    expect(Object.values(result.products)).not.toContain('prod_other');
  });

  it('prices overage at £0.001 a request', () => {
    expect(OVERAGE_UNIT_AMOUNT_DECIMAL).toBe('0.1');
  });
});

describe('runs under plain tsx', () => {
  // Vitest resolves Nuxt's `~~`/`~` aliases but `pnpm tsx scripts/…` doesn't, so a file this
  // script imports that uses one fails only when the script is run for real
  const importsOf = (file: string): string[] =>
    [...readFileSync(file, 'utf8').matchAll(/^import [^;]*? from '([^']+)';/gms)].map(
      (match) => match[1]!
    );

  it('imports nothing through a Nuxt alias, all the way down', () => {
    const seen = new Set<string>();
    const aliased: string[] = [];
    const visit = (file: string): void => {
      if (seen.has(file)) {
        return;
      }
      seen.add(file);
      for (const specifier of importsOf(file)) {
        if (/^(~~?|#)/.test(specifier)) {
          aliased.push(`${file}: ${specifier}`);
        } else if (specifier.startsWith('.')) {
          visit(resolve(dirname(file), `${specifier.replace(/\.ts$/, '')}.ts`));
        }
      }
    };
    visit(resolve(__dirname, '../stripe-setup-api-billing.ts'));
    expect(seen.size).toBeGreaterThan(3);
    expect(aliased).toEqual([]);
  });
});
