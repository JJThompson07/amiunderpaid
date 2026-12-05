import { describe, expect, it, vi } from 'vitest';

vi.stubGlobal('defineNitroPlugin', <T>(fn: T): T => fn);
vi.mock('../../utils/siteRequest', () => ({ siteRequestToken: (): string => 'tok' }));

const { default: plugin } = (await import('../siteRequest')) as unknown as {
  default: (app: { hooks: { hook: (name: string, fn: (event: unknown) => void) => void } }) => void;
};

describe('siteRequest plugin', () => {
  it("puts the token on each request's server-side context", () => {
    const hook = vi.fn();
    plugin({ hooks: { hook } });
    expect(hook).toHaveBeenCalledWith('request', expect.any(Function));
    const event = { context: {} as Record<string, unknown> };
    hook.mock.calls[0]![1](event);
    expect(event.context.siteRequestToken).toBe('tok');
  });
});
