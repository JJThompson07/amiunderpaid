// nuxt.config.ts
import { emulatorStartupProblem, wantsEmulators } from './shared/utils/emulators';
import { PRODUCTION_HOSTS, toVercelRoutes } from './shared/utils/hostRouting';
import tailwindcss from '@tailwindcss/vite';

// Debug: Check if env vars are loaded
if (!process.env.FIREBASE_API_KEY && !process.env.CI && process.env.NODE_ENV !== 'test') {
  // if no key then we want to fail immediately
  throw new Error(
    'FATAL CONFIG ERROR: FIREBASE_API_KEY is missing from environment variables. The application cannot start.'
  );
}

// NOTE: GOOGLE_APPLICATION_CREDENTIALS (needed by vuefire's own admin app —
// see server/plugins/1.firebaseInit.ts) is deliberately NOT set here. This
// top-level nuxt.config.ts code only runs during `nuxt build`; on serverless
// platforms (Vercel) the build and the deployed runtime function are separate
// processes/containers, so a process.env mutation here never reaches request
// handling at runtime. It must be set at Nitro runtime startup instead.

// Local emulator mode (openspec local-dev-firestore-emulator): `pnpm dev` (scripts/dev-emulated.ts)
// sets LOCAL_EMULATORS and the emulator hosts, never on Vercel. Without the emulators the app would
// quietly use production, so `nuxt dev` refuses to start.
const localEmulators = wantsEmulators(process.env);
const emulatorProblem = emulatorStartupProblem(process.env);
if (emulatorProblem) {
  throw new Error(emulatorProblem);
}
// Shared production services that environments don't separate (the live Algolia index, Redis
// counters, alert email) are off in emulator mode, so local work can't change them (design D4).
// scripts/dev-emulated.ts also blanks their NUXT_* runtime overrides.
const offInEmulators = <T>(value: T): T | '' => (localEmulators ? '' : value);
// one project id for the client, vuefire and the server, resolved the way the startup check and
// server/utils/firebase.ts resolve it, so client tokens and the server can't disagree
const firebaseProjectId = localEmulators
  ? process.env.GCLOUD_PROJECT || process.env.FIREBASE_PROJECT_ID || ''
  : process.env.FIREBASE_PROJECT_ID || '';
if (localEmulators) {
  // eslint-disable-next-line no-console -- says once, at startup, what local work can't reach
  console.info(
    `Emulator mode (${firebaseProjectId}): Firestore and Auth are local. Off: Algolia indexing, Redis counters, alert email.`
  );
}

const isDev = process.env.NODE_ENV !== 'production';
const isE2E = process.env.E2E === 'true';
// The two account switches as the build sees them (runtimeConfig.public below repeats these
// expressions). The edge rules are compiled here, so amiunderpaid.com keeps sending /account to the
// UK domain unless both are on at build time; a Vercel env change needs a redeploy anyway, and
// server/middleware/consumer-account-gate.ts redirects at runtime if the runtime value is off.
const consumerAccountsAtBuild =
  process.env.NUXT_PUBLIC_CONSUMER_ACCOUNTS_ENABLED === 'true' ||
  (isE2E && process.env.NUXT_PUBLIC_CONSUMER_ACCOUNTS_ENABLED !== 'false');
const usAccountsAtBuild =
  process.env.NUXT_PUBLIC_US_ACCOUNTS_ENABLED === 'true' ||
  (isE2E && process.env.NUXT_PUBLIC_US_ACCOUNTS_ENABLED !== 'false');
const DAY_IN_S = 86400;

// BenchmarkMyRole portal pages that depend on the signed-in Firebase user render on the client
// only, like the admin area (openspec api-keys-metering-billing, section 7)
const DEVELOPER_AUTH_ROUTE_RULES = {
  '/dashboard': { ssr: false },
  '/playground': { ssr: false },
  '/login': { ssr: false },
  '/signup': { ssr: false }
};

// The consumer account pages (openspec consumer-auth D6) depend on the signed-in user too, and are
// never cached
const CONSUMER_AUTH_ROUTE_RULES = {
  '/account/**': { ssr: false },
  // a public report link (openspec report-framework): never cached, never indexed; the report
  // itself loads in the browser
  '/r/**': {
    headers: { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex, nofollow' }
  }
};

export default defineNuxtConfig({
  // Enable Nuxt 4 features and directory structure
  future: {
    compatibilityVersion: 4
  },
  compatibilityDate: '2024-11-01',
  devtools: { enabled: true },

  imports: {
    dirs: ['shared/utils/**']
  },

  // ** 1. ENABLE SERVER-SIDE RENDERING **
  // This must be true for SEO and Caching to work
  ssr: true,

  // ** 2. CONFIGURE CACHING & HYBRID RENDERING (Route Rules) **
  // SWR caching on /salary/** doesn't vary by cookie, so it
  // would silently ignore the devProviderOverride cookie (see
  // useDevProviderOverride.ts) — the first request to a given URL/build
  // populates the cache and every subsequent request gets served that same
  // response regardless of cookie. Disable it during e2e runs so the
  // fallback-provider tests (and local dev toggling) see the override
  // rather than a stale/unrelated cached render.
  routeRules:
    isDev || isE2E
      ? {
          // In E2E dev, we must disable SSR for protected routes to ensure Firebase auth stability
          '/admin/**': { ssr: false },
          ...DEVELOPER_AUTH_ROUTE_RULES,
          ...CONSUMER_AUTH_ROUTE_RULES
        }
      : {
          '/salary/**': { swr: DAY_IN_S, ssr: true },
          // ISR keyed on ?soc= only: the page's output depends on nothing else (no host)
          '/explorer': { isr: { expiration: DAY_IN_S, allowQuery: ['soc'] } },
          // No swr rule here intentionally: Nitro's internal cache is path-only and
          // doesn't vary by Host, so it would bleed one domain's resolved origin
          // (e.g. localhost, from whatever request first populates it) into every
          // other domain's sitemap for the cache's lifetime. Caching is instead
          // delegated to Vercel's Host-aware Edge Cache via the Cache-Control
          // header set in server/routes/sitemap.xml.ts.
          // Always disable SSR for highly dynamic, user-specific auth routes
          '/admin/**': { ssr: false },
          ...DEVELOPER_AUTH_ROUTE_RULES,
          ...CONSUMER_AUTH_ROUTE_RULES
        },

  // Host routing runs at Vercel's edge, ahead of the ISR routes Nitro generates from swr:
  // ISR renders never see the request host (openspec site-host-routing)
  nitro: {
    vercel: {
      config: {
        routes: toVercelRoutes(PRODUCTION_HOSTS, {
          usAccounts: consumerAccountsAtBuild && usAccountsAtBuild
        })
      }
    }
  },

  css: ['~/assets/css/main.css'],

  // ** 3. Register Modules **
  modules: [
    '@nuxt/eslint',
    '@vueuse/nuxt',
    'nuxt-vuefire',
    'nuxt-gtag',
    '@nuxtjs/algolia',
    '@nuxtjs/i18n'
  ],

  algolia: {
    apiKey: process.env.ALGOLIA_SEARCH_API_KEY,
    applicationId: process.env.ALGOLIA_APPLICATION_ID
  },

  // ** 4. VueFire Configuration **
  vuefire: {
    auth: {
      enabled: true,
      sessionCookie: true
    },
    config: {
      apiKey: process.env.FIREBASE_API_KEY || '',
      authDomain: process.env.FIREBASE_AUTH_DOMAIN || '',
      projectId: firebaseProjectId,
      storageBucket: process.env.FIREBASE_STORAGE_BUCKET || '',
      messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID || '',
      appId: process.env.FIREBASE_APP_ID || '',
      measurementId: process.env.FIREBASE_MEASUREMENT_ID || ''
    }
  },

  // nuxt.config.ts
  i18n: {
    baseUrl: 'https://www.amiunderpaid.com',
    langDir: 'locales',
    defaultLocale: 'en-GB',
    strategy: 'no_prefix',
    differentDomains: !process.env.E2E,
    multiDomainLocales: !process.env.E2E,

    locales: [
      {
        code: 'en-GB',
        iso: 'en-GB',
        language: 'en-GB',
        file: 'en-GB/index.ts',
        domain: isDev ? 'localhost:3000' : 'www.amiunderpaid.co.uk',
        // Update the dev domain here
        domains: isDev
          ? ['localhost:3000', '127.0.0.1:3000', 'ami-uk.localhost:3000', 'bmr.localhost:3000']
          : ['www.amiunderpaid.co.uk']
      },
      {
        code: 'en-US',
        iso: 'en-US',
        language: 'en-US',
        file: 'en-US/index.ts',
        domain: isDev ? 'ami-us.localhost:3000' : 'www.amiunderpaid.com',
        domains: isDev ? ['ami-us.localhost:3000'] : ['www.amiunderpaid.com']
      }
    ],

    // Pointing to your external file handles the defineI18nConfig issue
    vueI18n: './i18n.config.ts',

    detectBrowserLanguage: {
      useCookie: true,
      cookieKey: 'i18n_redirected',
      redirectOn: 'root',
      alwaysRedirect: false,
      fallbackLocale: 'en-US'
    }
  },

  gtag: {
    id: 'G-EZQYZSSRW1',
    // loaded only once the visitor accepts analytics (app/composables/useAnalyticsConsent.ts)
    initMode: 'manual',
    // GA's own page view reports the full URL, query and all (`?compare=` is the visitor's salary);
    // useAnalyticsConsent sends a path-only one instead
    config: { send_page_view: false }
  },

  // ** 5. Runtime Config **
  runtimeConfig: {
    reedApiKey: process.env.REED_API_KEY,
    joobleApiKey: process.env.JOOBLE_API_KEY,
    blsApiKey: process.env.BLS_API_KEY,
    // AI CV reading (2b, server/utils/cv/readWithAi.ts): only anonymised CV text is ever sent
    anthropicApiKey: process.env.ANTHROPIC_API_KEY,
    // Live job-board cache lifetimes (server-only, not secrets): responses with listings, and
    // empty responses. Override with NUXT_LIVE_CACHE_PRIMARY_TTL_DAYS / _FALLBACK_TTL_HOURS.
    liveCachePrimaryTtlDays: Number(process.env.NUXT_LIVE_CACHE_PRIMARY_TTL_DAYS) || 7,
    liveCacheFallbackTtlHours: Number(process.env.NUXT_LIVE_CACHE_FALLBACK_TTL_HOURS) || 24,
    // Reed call budget (openspec reed-percentiles-and-geo-cascade, design D3). Reed publishes no
    // Jobseeker quota, so these are our own caps, counted per UTC day and month in provider_usage.
    reedDailyCallCap: Number(process.env.NUXT_REED_DAILY_CALL_CAP) || 1000,
    reedMonthlyCallCap: Number(process.env.NUXT_REED_MONTHLY_CALL_CAP) || 30000,
    // a blank value means unset (Number('') would be 0); an explicit 0 still turns them off
    reedCallReserve: Number(process.env.NUXT_REED_CALL_RESERVE?.trim() || 50),
    reedPrewarmCallBudget: Number(process.env.NUXT_REED_PREWARM_CALL_BUDGET?.trim() || 300),
    algoliaApplicationId: process.env.ALGOLIA_APPLICATION_ID,
    // Search-only key for the server benchmark engine's fuzzy role resolution (least privilege:
    // it never needs the admin key)
    algoliaSearchApiKey: process.env.ALGOLIA_SEARCH_API_KEY,
    algoliaAdminApiKey: offInEmulators(
      process.env.ALGOLIA_ADMIN_KEY ||
        process.env.ALGOLIA_ADMIN_API_KEY ||
        process.env.ALGOLIA_API_KEY
    ),

    public: {
      firebaseProjectId,
      gtagId: 'G-EZQYZSSRW1',
      stripePublicKey: process.env.NUXT_PUBLIC_STRIPE_KEY,
      siteUrl: process.env.NUXT_PUBLIC_SITE_URL || 'https://amiunderpaid.co.uk',
      // The logged-in consumer section (openspec consumer-auth D8): an on/off switch, not a
      // secret. Off unless set, so each sub-phase ships to main unseen; e2e builds turn it on
      // unless told otherwise, and pnpm dev sets it (scripts/dev-emulated.ts)
      consumerAccountsEnabled:
        process.env.NUXT_PUBLIC_CONSUMER_ACCOUNTS_ENABLED === 'true' ||
        (isE2E && process.env.NUXT_PUBLIC_CONSUMER_ACCOUNTS_ENABLED !== 'false'),
      // US accounts (openspec us-accounts-profile, Phase 10): a second switch, effective only when
      // consumerAccountsEnabled is on too. Off unless set; e2e builds and pnpm dev turn it on
      usAccountsEnabled:
        process.env.NUXT_PUBLIC_US_ACCOUNTS_ENABLED === 'true' ||
        (isE2E && process.env.NUXT_PUBLIC_US_ACCOUNTS_ENABLED !== 'false'),
      // US sales tax on credits (openspec us-credits): a third switch, effective only when both
      // above are on. Off everywhere, production included, until the states to register in are
      // checked with an accountant; e2e builds turn it on so the taxed path is tested
      consumerCreditsTaxEnabled:
        process.env.NUXT_PUBLIC_CONSUMER_CREDITS_TAX_ENABLED === 'true' ||
        (isE2E && process.env.NUXT_PUBLIC_CONSUMER_CREDITS_TAX_ENABLED !== 'false')
    },

    stripeSecretKey: process.env.STRIPE_SECRET_KEY,
    stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET,
    // Am I Underpaid credits (openspec credits): its own Stripe account and webhook, never the
    // two keys above (Platform decision 2), and the keyed hash for the once-per-email record
    consumerStripeSecretKey: process.env.CONSUMER_STRIPE_SECRET_KEY,
    consumerStripeWebhookSecret: process.env.CONSUMER_STRIPE_WEBHOOK_SECRET,
    consumerEmailHashSecret: process.env.CONSUMER_EMAIL_HASH_SECRET,
    resendApiKey: offInEmulators(process.env.RESEND_API_KEY),
    searchTokenSecret: process.env.SEARCH_TOKEN_SECRET,
    // Named CRON_SECRET (not a custom name) to match Vercel's own reserved
    // convention: Vercel automatically sends this env var's value as the
    // Authorization: Bearer header when it invokes a scheduled cron job.
    cronSecret: process.env.CRON_SECRET,
    // Public API (openspec api-keys-metering-billing). apiKeyPepper is the HMAC secret API keys
    // are stored under: without it a database copy can't be turned into working keys, and
    // without it set no key can be created or checked. Generate once; rotating it revokes
    // every key.
    apiKeyPepper: process.env.API_KEY_PEPPER,
    // Upstash Redis (bmr-api-redis, London) for the API's rate limits and usage counters, under the
    // names the Vercel Marketplace integration injects. Unset, rate limits fall back to
    // per-instance memory and usage to Firestore (server/utils/api/redis.ts).
    redisRestUrl: offInEmulators(process.env.KV_REST_API_URL),
    redisRestToken: offInEmulators(process.env.KV_REST_API_TOKEN),
    // Server flags, not secrets. Live (Reed-derived) data stays out of API responses until the
    // licence allows it, and paid checkout stays off until the live-mode Stripe prices exist.
    apiCheckoutEnabled: process.env.NUXT_API_CHECKOUT_ENABLED === 'true'
  },

  // ** 6. Vite / Tailwind **
  vite: {
    plugins: [tailwindcss()],
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (
              id.includes('node_modules') &&
              (id.includes('firebase') || id.includes('@firebase'))
            ) {
              return 'firebase';
            }
          }
        }
      }
    }
  }
});
