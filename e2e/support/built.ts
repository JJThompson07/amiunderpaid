// True when the suite runs against a production build (CI and `pnpm test:verify`), false against
// the dev server. playwright.config.ts sets E2E_BUILT. Under a build the cross-site links are the
// live hosts; under dev they are the local ones (shared/utils/crossBrand.ts).
export const builtSite = process.env.E2E_BUILT === 'true';
