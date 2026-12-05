import document from '../../public/benchmarkmyrole-openapi.json';

// The OpenAPI document at https://api.benchmarkmyrole.com/openapi.json, public and unauthenticated
// (openspec api-keys-metering-billing, design D1). server/middleware/api-host.ts 404s this path on
// every other site host.
export default defineEventHandler((event) => {
  setResponseHeader(event, 'Cache-Control', 'public, max-age=300');
  return document;
});
