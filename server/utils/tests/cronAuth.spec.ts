import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

const config: { cronSecret: string | undefined } = { cronSecret: 'cron-secret-123' };
const getHeader = vi.fn();
vi.stubGlobal('useRuntimeConfig', () => config);
vi.stubGlobal('getHeader', getHeader);
vi.stubGlobal('createError', (err: { statusCode?: number; statusMessage?: string }) =>
  Object.assign(new Error(err.statusMessage), { statusCode: err.statusCode })
);

const { verifyCronSecret } = await import('../cronAuth');
const event = {} as H3Event;

describe('verifyCronSecret', () => {
  beforeEach(() => {
    config.cronSecret = 'cron-secret-123';
    getHeader.mockReset();
  });

  it('accepts the correct bearer secret', () => {
    getHeader.mockReturnValue('Bearer cron-secret-123');
    expect(() => verifyCronSecret(event)).not.toThrow();
    expect(getHeader).toHaveBeenCalledWith(event, 'authorization');
  });

  it.each([
    ['a missing header', undefined],
    ['a wrong secret of the same length', 'Bearer cron-secret-124'],
    ['a length mismatch', 'Bearer cron-secret-1234'],
    ['the secret without the Bearer scheme', 'cron-secret-123']
  ])('rejects %s with 401', (_case, header) => {
    getHeader.mockReturnValue(header);
    expect(() => verifyCronSecret(event)).toThrow(expect.objectContaining({ statusCode: 401 }));
  });

  it('fails with an opaque 500 when CRON_SECRET is unset, before reading the header', () => {
    config.cronSecret = undefined;
    expect(() => verifyCronSecret(event)).toThrow(
      expect.objectContaining({ statusCode: 500, message: 'Cron job is misconfigured.' })
    );
    expect(getHeader).not.toHaveBeenCalled();
  });
});
