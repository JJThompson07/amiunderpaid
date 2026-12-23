import { beforeEach, describe, expect, it } from 'vitest';
import { dirname, resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import type Stripe from 'stripe';

const { checkKey, PRODUCT_NAME, setupConsumerCredits } =
  await import('../stripe-setup-consumer-credits');

type Obj = Record<string, unknown> & { id: string };
let seq = 0;
let products: Obj[] = [];
let prices: Obj[] = [];
const created: string[] = [];

const stripe = {
  products: {
    list: (): AsyncIterable<Obj> => ({
      async *[Symbol.asyncIterator](): AsyncGenerator<Obj> {
        yield* products;
      }
    }),
    create: async (params: Record<string, unknown>): Promise<Obj> => {
      const product = { ...params, id: `prod_${++seq}` };
      products.push(product);
      created.push(`product:${String(params.name)}`);
      return product;
    }
  },
  prices: {
    list: async (params: { lookup_keys: string[] }): Promise<{ data: Obj[] }> => ({
      data: prices.filter((price) => params.lookup_keys.includes(price.lookup_key as string))
    }),
    create: async (params: Record<string, unknown>): Promise<Obj> => {
      const price = { ...params, id: `price_${++seq}`, recurring: null };
      prices.push(price);
      created.push(`price:${String(params.lookup_key)}`);
      return price;
    }
  }
} as unknown as Stripe;

let lines: string[] = [];
const log = (line: string): void => {
  lines.push(line);
};

beforeEach(() => {
  seq = 0;
  products = [];
  prices = [];
  created.length = 0;
  lines = [];
});

describe('checkKey', () => {
  it('accepts test keys, and live keys only with --live', () => {
    expect(checkKey('rk_test_1', false)).toBe('rk_test_1');
    expect(checkKey('sk_live_1', true)).toBe('sk_live_1');
    expect(() => checkKey('rk_live_1', false)).toThrow('Refusing a live key without --live.');
    expect(() => checkKey(undefined, false)).toThrow('CONSUMER_STRIPE_SECRET_KEY is not set.');
    expect(() => checkKey('pk_test_1', true)).toThrow('not a Stripe secret or restricted key');
  });
});

describe('setupConsumerCredits', () => {
  it('writes nothing on a dry run', async () => {
    const result = await setupConsumerCredits(stripe, log, false);
    expect(created).toEqual([]);
    expect(result).toEqual({
      product: null,
      prices: { ami_credits_30: null, ami_credits_100: null },
      mismatches: []
    });
    expect(lines).toEqual([
      `product "${PRODUCT_NAME}" (would create)`,
      'price ami_credits_30 £5.00 (would create)',
      'price ami_credits_100 £10.00 (would create)'
    ]);
  });

  it('creates the product and both one-time GBP prices with --execute', async () => {
    const result = await setupConsumerCredits(stripe, log, true);
    expect(created).toEqual([
      `product:${PRODUCT_NAME}`,
      'price:ami_credits_30',
      'price:ami_credits_100'
    ]);
    expect(products[0]).toMatchObject({ metadata: { product: 'ami_credits' } });
    expect(prices.map((p) => [p.lookup_key, p.currency, p.unit_amount, p.product])).toEqual([
      ['ami_credits_30', 'gbp', 500, 'prod_1'],
      ['ami_credits_100', 'gbp', 1000, 'prod_1']
    ]);
    expect(result.mismatches).toEqual([]);
  });

  it('reuses what exists and reports a price that differs, without changing it', async () => {
    products = [
      { id: 'prod_other', metadata: { product: 'bmr_api' } },
      { id: 'prod_ami', metadata: { product: 'ami_credits' } }
    ];
    prices = [
      {
        id: 'price_a',
        lookup_key: 'ami_credits_30',
        currency: 'gbp',
        unit_amount: 500,
        recurring: null
      },
      {
        id: 'price_b',
        lookup_key: 'ami_credits_100',
        currency: 'gbp',
        unit_amount: 900,
        recurring: null
      }
    ];
    const result = await setupConsumerCredits(stripe, log, true);
    expect(created).toEqual([]);
    expect(result).toEqual({
      product: 'prod_ami',
      prices: { ami_credits_30: 'price_a', ami_credits_100: 'price_b' },
      mismatches: ['ami_credits_100']
    });
    expect(lines).toContain('price ami_credits_100 price_b (existing, DIFFERS from the bundle)');
  });
});

describe('runs under plain tsx', () => {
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
    visit(resolve(__dirname, '../stripe-setup-consumer-credits.ts'));
    expect(seen.size).toBeGreaterThan(3);
    expect(aliased).toEqual([]);
  });
});
