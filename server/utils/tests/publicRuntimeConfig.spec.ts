import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// runtimeConfig.public is serialised into every page, so nothing secret may live there
// (CODE_STANDARDS §9.1). Codebase audit C4 (2026-12-03): an admin access key did. Read from the
// source, not imported: nuxt.config.ts isn't part of the server's type project.
const source = readFileSync(resolve(__dirname, '../../../nuxt.config.ts'), 'utf8');
const runtimeConfig = source.slice(source.indexOf('runtimeConfig: {'));
const publicBlock = /\n {4}public: \{\n([\s\S]*?)\n {4}\}/.exec(runtimeConfig)?.[1] ?? '';
const publicKeys = [...publicBlock.matchAll(/^ {6}(\w+)\b/gm)].map((match) => match[1]);

// public by design: browser-side identifiers and on/off switches, never credentials
const PUBLIC_KEYS = [
  'consumerAccountsEnabled',
  'consumerCreditsTaxEnabled',
  'firebaseProjectId',
  'gtagId',
  'siteUrl',
  'stripePublicKey',
  'usAccountsEnabled'
];

describe('public runtime config', () => {
  it('holds only the known public values', () => {
    expect(publicKeys.sort()).toEqual(PUBLIC_KEYS);
  });

  it('keeps the consumer accounts switch off unless it is set (or an e2e build)', () => {
    expect(publicBlock).toMatch(
      /consumerAccountsEnabled:\s*process\.env\.NUXT_PUBLIC_CONSUMER_ACCOUNTS_ENABLED === 'true' \|\|\s*\(isE2E && process\.env\.NUXT_PUBLIC_CONSUMER_ACCOUNTS_ENABLED !== 'false'\)/
    );
  });

  it('keeps the US accounts switch off unless it is set (or an e2e build)', () => {
    expect(publicBlock).toMatch(
      /usAccountsEnabled:\s*process\.env\.NUXT_PUBLIC_US_ACCOUNTS_ENABLED === 'true' \|\|\s*\(isE2E && process\.env\.NUXT_PUBLIC_US_ACCOUNTS_ENABLED !== 'false'\)/
    );
  });

  it('keeps the credits sales tax switch off unless it is set (or an e2e build)', () => {
    expect(publicBlock).toMatch(
      /consumerCreditsTaxEnabled:\s*process\.env\.NUXT_PUBLIC_CONSUMER_CREDITS_TAX_ENABLED === 'true' \|\|\s*\(isE2E && process\.env\.NUXT_PUBLIC_CONSUMER_CREDITS_TAX_ENABLED !== 'false'\)/
    );
  });

  it('has no admin access key', () => {
    expect(publicBlock).not.toMatch(/adminAccessKey|ADMIN_ACCESS_KEY/);
  });
});
