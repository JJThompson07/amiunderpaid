import type { H3Event } from 'h3';

// Vercel overwrites this header at its edge and never forwards a client-supplied
// value (see https://vercel.com/docs/headers/request-headers#x-forwarded-for), so
// x-forwarded-for is not actually spoofable in this deployment today. We read
// x-vercel-forwarded-for specifically as defense-in-depth: unlike x-forwarded-for,
// Vercel guarantees it stays trustworthy even if a proxy/WAF is later added in
// front of Vercel. Falls back to the standard header for local dev, where neither
// Vercel header exists.
/** The caller's IP for per-IP rate limits, or 'unknown-ip'. */
export const getClientIP = (event: H3Event): string => {
  const vercelForwardedFor = getRequestHeader(event, 'x-vercel-forwarded-for');
  if (vercelForwardedFor) {
    return vercelForwardedFor.split(',')[0]?.trim() || 'unknown-ip';
  }
  return getRequestIP(event, { xForwardedFor: true }) || 'unknown-ip';
};

// An IPv6 visitor usually has a whole /64 to themselves, so a limit keyed on the full address
// is one they can step around by changing the low 64 bits
const IPV4_MAPPED = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i;

const ipv6Prefix64 = (ip: string): string | null => {
  const [head = '', tail, extra] = ip.toLowerCase().split('::');
  if (extra !== undefined) {
    return null;
  }
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const missing = 8 - left.length - right.length;
  if (tail === undefined ? missing !== 0 : missing < 1) {
    return null;
  }
  const groups = [...left, ...Array<string>(tail === undefined ? 0 : missing).fill('0'), ...right];
  if (!groups.every((group) => /^[0-9a-f]{1,4}$/.test(group))) {
    return null;
  }
  return `${groups
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ''))
    .join(':')}::/64`;
};

// The same mapping written in hex: ::ffff:c000:201 is 192.0.2.1
const IPV4_MAPPED_HEX = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i;

const hexToIpv4 = (high: string, low: string): string => {
  const h = parseInt(high, 16);
  const l = parseInt(low, 16);
  return [h >> 8, h & 255, l >> 8, l & 255].join('.');
};

// A /64 of all zeros holds the special addresses (loopback, IPv4-mapped and -compatible), not
// one visitor's network: key those by the full address
const ZERO_PREFIX = '0:0:0:0::/64';

/** The visitor an IP stands for: an IPv4 address, or an IPv6 address's /64 network. */
export const visitorOfIp = (ip: string): string => {
  const mapped = IPV4_MAPPED.exec(ip);
  if (mapped?.[1]) {
    return mapped[1];
  }
  const hex = IPV4_MAPPED_HEX.exec(ip);
  if (hex?.[1] && hex[2]) {
    return hexToIpv4(hex[1], hex[2]);
  }
  if (!ip.includes(':')) {
    return ip;
  }
  const prefix = ipv6Prefix64(ip);
  return prefix && prefix !== ZERO_PREFIX ? prefix : ip.toLowerCase();
};

/**
 * The caller as a live-search visitor (see visitorOfIp), or undefined when their IP isn't known:
 * then only the shared Reed budget applies, rather than every unknown caller sharing one small
 * allowance.
 */
export const liveSearchVisitor = (event: H3Event): string | undefined => {
  const ip = getClientIP(event);
  return ip === 'unknown-ip' ? undefined : visitorOfIp(ip);
};
