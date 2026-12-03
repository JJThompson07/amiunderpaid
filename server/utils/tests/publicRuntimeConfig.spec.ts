import { describe, expect, it, vi } from 'vitest';

// runtimeConfig.public is serialised into every page, so nothing secret may live there
// (CODE_STANDARDS §9.1). Codebase audit C4 (2026-12-03): an admin access key did.
vi.stubGlobal('defineNuxtConfig', <T>(config: T): T => config);
const { default: config } = await import('../../../nuxt.config');

// public by design: browser-side identifiers, never credentials
const PUBLIC_KEYS = ['firebaseProjectId', 'gtagId', 'stripePublicKey', 'siteUrl'];

describe('public runtime config', () => {
  const publicConfig = (config as { runtimeConfig: { public: Record<string, unknown> } })
    .runtimeConfig.public;

  it('holds only the known public values', () => {
    expect(Object.keys(publicConfig).sort()).toEqual([...PUBLIC_KEYS].sort());
  });

  it('has no admin access key', () => {
    expect(publicConfig).not.toHaveProperty('adminAccessKey');
  });
});
