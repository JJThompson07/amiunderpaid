import { describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

const sendApiError = vi.fn(() => ({ error: { code: 'not_found' } }));
vi.mock('../../utils/api/envelope', () => ({
  newRequestId: (): string => 'req_1',
  sendApiError
}));
vi.stubGlobal('defineEventHandler', <T>(fn: T): T => fn);

const handler = (await import('../v1/[...path]')).default as (event: H3Event) => unknown;

describe('/v1 catch-all', () => {
  it("answers an unknown path with the API's JSON not_found", () => {
    const event = {} as H3Event;
    expect(handler(event)).toEqual({ error: { code: 'not_found' } });
    expect(sendApiError).toHaveBeenCalledWith(event, 'not_found', 'req_1');
  });
});
