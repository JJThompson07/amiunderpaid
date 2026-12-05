import { describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

type FakeEvent = { headers: Record<string, string>; ip?: string };
vi.stubGlobal('getRequestHeader', (e: FakeEvent, name: string) => e.headers[name]);
vi.stubGlobal('getRequestIP', (e: FakeEvent) => e.ip);

const { getClientIP, liveSearchVisitor, visitorOfIp } = await import('../clientIp');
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

describe('visitorOfIp', () => {
  it.each([
    ['1.2.3.4', '1.2.3.4'],
    ['::ffff:1.2.3.4', '1.2.3.4'],
    ['2001:db8:85a3:8d3:1319:8a2e:370:7348', '2001:db8:85a3:8d3::/64'],
    ['2001:0db8:0000:0000:0000:0000:0000:0001', '2001:db8:0:0::/64'],
    ['2001:db8::1', '2001:db8:0:0::/64'],
    ['2001:db8:1:2::', '2001:db8:1:2::/64'],
    ['::ffff:c000:201', '192.0.2.1'],
    ['::FFFF:C000:0201', '192.0.2.1'],
    ['::1', '::1'],
    ['::2', '::2'],
    ['2001:DB8::ABCD', '2001:db8:0:0::/64']
  ])('%s -> %s', (ip, visitor) => {
    expect(visitorOfIp(ip)).toBe(visitor);
  });

  it('puts every address in one /64 into one visitor', () => {
    expect(visitorOfIp('2001:db8:1:2:aaaa::1')).toBe(visitorOfIp('2001:db8:1:2:ffff:1:2:3'));
    expect(visitorOfIp('2001:db8:1:2::1')).not.toBe(visitorOfIp('2001:db8:1:3::1'));
  });

  it.each(['1::2::3', '2001:db8:1:2:3:4:5:6:7', '2001:db8::1:2:3:4:5:6:7', 'zzzz::1'])(
    'keeps an address it cannot read (%s) as it is',
    (ip) => {
      expect(visitorOfIp(ip)).toBe(ip);
    }
  );

  it('gives liveSearchVisitor the /64 for an IPv6 caller', () => {
    expect(
      liveSearchVisitor(asEvent({ headers: { 'x-vercel-forwarded-for': '2001:db8::1' } }))
    ).toBe('2001:db8:0:0::/64');
  });
});
