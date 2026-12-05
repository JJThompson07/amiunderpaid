import { describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

const setResponseStatus = vi.fn();
const setResponseHeader = vi.fn();
vi.stubGlobal('setResponseStatus', setResponseStatus);
vi.stubGlobal('setResponseHeader', setResponseHeader);

const { API_VERSION, ERROR_STATUS, fail, newRequestId, ok, sendApiError } =
  await import('../envelope');
type ApiErrorCode = keyof typeof ERROR_STATUS;

const CODES = Object.keys(ERROR_STATUS) as ApiErrorCode[];

describe('newRequestId', () => {
  it('is req_ plus 16 hex characters, unique per call', () => {
    const a = newRequestId();
    expect(a).toMatch(/^req_[0-9a-f]{16}$/);
    expect(newRequestId()).not.toBe(a);
  });
});

describe('ok', () => {
  it('wraps data with the version and defaults', () => {
    expect(ok({ x: 1 }, { requestId: 'req_1' })).toEqual({
      data: { x: 1 },
      meta: { requestId: 'req_1', version: API_VERSION, dataYear: null, sources: [] }
    });
  });

  it('carries the data year and sources', () => {
    const sources = [{ name: 'ONS ASHE', licence: 'OGL v3.0', url: 'https://www.ons.gov.uk' }];
    const body = ok([], { requestId: 'req_2', dataYear: 2025, sources });
    expect(body.meta.dataYear).toBe(2025);
    expect(body.meta.sources).toEqual(sources);
  });
});

describe('fail', () => {
  it('has the code, a fixed message and the request id', () => {
    expect(fail('not_found', 'req_3')).toEqual({
      error: {
        code: 'not_found',
        message: expect.stringContaining('https://www.benchmarkmyrole.com/docs'),
        requestId: 'req_3'
      }
    });
  });

  it('adds details only when given', () => {
    expect(fail('role_unresolved', 'req_4', { alternatives: [] }).error.details).toEqual({
      alternatives: []
    });
    expect('details' in fail('invalid_request', 'req_5').error).toBe(false);
  });

  it.each(CODES)('%s has an opaque message', (code) => {
    const { message } = fail(code, 'req_6').error;
    expect(message.length).toBeGreaterThan(10);
    expect(message).not.toMatch(/reed|jooble|adzuna|firestore|algolia|redis|upstash|stripe/i);
  });

  it('maps every code to an error status', () => {
    expect(ERROR_STATUS).toEqual({
      invalid_api_key: 401,
      rate_limited: 429,
      quota_exceeded: 429,
      invalid_request: 400,
      not_found: 404,
      unsupported_country: 422,
      role_unresolved: 422,
      service_unavailable: 503
    });
  });
});

describe('sendApiError', () => {
  it('sets the status and request id header and returns the body', () => {
    const event = {} as H3Event;
    const body = sendApiError(event, 'quota_exceeded', 'req_7');
    expect(setResponseStatus).toHaveBeenCalledWith(event, 429);
    expect(setResponseHeader).toHaveBeenCalledWith(event, 'X-Request-Id', 'req_7');
    expect(body.error.code).toBe('quota_exceeded');
  });
});
