import { describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

type FakeEvent = { headers: Record<string, string>; ip?: string };
vi.stubGlobal('getRequestHeader', (e: FakeEvent, name: string) => e.headers[name]);
vi.stubGlobal('getRequestIP', (e: FakeEvent) => e.ip);

const { getClientIP, liveSearchVisitor } = await import('../clientIp');
const asEvent = (e: FakeEvent): H3Event => e as unknown as H3Event;

describe('getClientIP', () => {
  it("prefers the first address in Vercel's header", () => {
    expect(
      getClientIP(
        asEvent({ headers: { 'x-vercel-forwarded-for': ' 1.2.3.4 , 5.6.7.8' }, ip: '9.9.9.9' })
      )
    ).toBe('1.2.3.4');
  });

  it('falls back to the request IP, then unknown-ip', () => {
    expect(getClientIP(asEvent({ headers: {}, ip: '9.9.9.9' }))).toBe('9.9.9.9');
    expect(getClientIP(asEvent({ headers: {} }))).toBe('unknown-ip');
    expect(getClientIP(asEvent({ headers: { 'x-vercel-forwarded-for': ' ' } }))).toBe('unknown-ip');
  });
});

describe('liveSearchVisitor', () => {
  it("is the caller's IP, or undefined when it isn't known", () => {
    expect(liveSearchVisitor(asEvent({ headers: { 'x-vercel-forwarded-for': '1.2.3.4' } }))).toBe(
      '1.2.3.4'
    );
    expect(liveSearchVisitor(asEvent({ headers: {} }))).toBeUndefined();
  });
});
