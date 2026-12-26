import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';
import { REDIRECT_STATUS } from '../../../shared/utils/hostRouting';

const sendRedirect = vi.fn();
let switches: Record<string, unknown> = {};
vi.stubGlobal('useRuntimeConfig', () => ({ public: switches }));

vi.stubGlobal('defineEventHandler', (fn: (event: H3Event) => Promise<void>) => fn);
vi.stubGlobal('getRequestURL', (event: H3Event) => new URL(event.path));
vi.stubGlobal('sendRedirect', sendRedirect);

const event = (url: string): H3Event => ({ path: url }) as unknown as H3Event;

describe('dev host routing middleware', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    switches = {};
  });

  it('is a no-op outside dev', async () => {
    const { createDevHostRouting } = await import('../dev-host-routing');
    await createDevHostRouting(false)(event('http://bmr.localhost:3000/about'));
    expect(sendRedirect).not.toHaveBeenCalled();
  });

  it('the default export is gated off under vitest (import.meta.dev is false)', async () => {
    const { default: handler } = await import('../dev-host-routing');
    await handler(event('http://bmr.localhost:3000/about'));
    expect(sendRedirect).not.toHaveBeenCalled();
  });

  it('redirects benchmarkmyrole paths to the local UK host, keeping the query', async () => {
    const { createDevHostRouting } = await import('../dev-host-routing');
    const applyDevHostRouting = createDevHostRouting(true);
    const e = event('http://bmr.localhost:3000/about?ref=x');
    await applyDevHostRouting(e);
    expect(sendRedirect).toHaveBeenCalledWith(
      e,
      'http://ami-uk.localhost:3000/about?ref=x',
      REDIRECT_STATUS
    );
  });

  it('redirects country content to its owning local host', async () => {
    const { createDevHostRouting } = await import('../dev-host-routing');
    const applyDevHostRouting = createDevHostRouting(true);
    const e = event('http://ami-uk.localhost:3000/salary/actuary/usa');
    await applyDevHostRouting(e);
    expect(sendRedirect).toHaveBeenCalledWith(
      e,
      'http://ami-us.localhost:3000/salary/actuary/usa',
      REDIRECT_STATUS
    );
  });

  it('passes plain localhost through untouched', async () => {
    const { createDevHostRouting } = await import('../dev-host-routing');
    const applyDevHostRouting = createDevHostRouting(true);
    await applyDevHostRouting(event('http://localhost:3000/benchmark/actuary/usa'));
    expect(sendRedirect).not.toHaveBeenCalled();
  });

  it('sends local US account pages to the UK host until US accounts are on', async () => {
    const { createDevHostRouting } = await import('../dev-host-routing');
    const applyDevHostRouting = createDevHostRouting(true);
    const e = event('http://ami-us.localhost:3000/account');
    switches = { consumerAccountsEnabled: true, usAccountsEnabled: false };
    await applyDevHostRouting(e);
    expect(sendRedirect).toHaveBeenCalledWith(
      e,
      'http://ami-uk.localhost:3000/account',
      REDIRECT_STATUS
    );
    sendRedirect.mockClear();
    switches = { consumerAccountsEnabled: true, usAccountsEnabled: true };
    await applyDevHostRouting(e);
    expect(sendRedirect).not.toHaveBeenCalled();
  });
});
