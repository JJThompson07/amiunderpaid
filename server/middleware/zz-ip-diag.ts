// TEMPORARY diagnostic (fix/reed-per-ip-cap review run 2, finding 1): does the visitor IP header in
// a /salary/** ISR render, and in the data calls it makes, hold the visitor's own IP, on a cold
// render and on a background revalidation? Logs a short hash of the value, never the value.
import { createHash } from 'node:crypto';

const WATCHED = ['/salary/', '/api/engine/benchmark', '/api/market-data/'];

export default defineEventHandler((event) => {
  const path = getRequestURL(event).pathname;
  if (!WATCHED.some((prefix) => path.startsWith(prefix))) {
    return;
  }
  const value = getRequestHeader(event, 'x-vercel-forwarded-for');
  const hash = value ? createHash('sha256').update(value).digest('hex').slice(0, 10) : 'absent';
  const names = Object.keys(getRequestHeaders(event)).sort().join(',');
  console.log(`[ip-diag] path=${path} xvff=${hash} headers=${names}`);
});
