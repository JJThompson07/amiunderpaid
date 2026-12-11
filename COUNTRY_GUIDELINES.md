# Multi-Tenant & Country Guidelines

Am I Underpaid & Benchmark My Role operate as multi-tenant platforms dynamically adjusting behaviour based on the user's region (UK vs USA).

When building or updating features, you MUST ensure that all UI, data fetching, and business logic respect these boundaries.

## 1. Domain & Region Detection

- **Detection Method:** Use the `useRegion()` composable (`isUSSite`, `isUKSite`, `currentCountry`) on the frontend to determine the active tenant.
- **Server-Side:** Use the `country` query parameter (e.g. `country=us` or `country=gb`) passed to endpoints.

## 2. Market Data Providers

Each region has one live job board for listings and salary distributions, and one official statistics body for benchmarks and industry earnings trends:

| Region         | Live listings  | Official statistics                                   | API credentials             |
| -------------- | -------------- | ----------------------------------------------------- | --------------------------- |
| **UK (`gb`)**  | **Reed API**   | **ONS** (ASHE benchmarks, AWE by industry for trends) | `reedApiKey`                |
| **USA (`us`)** | **Jooble API** | **BLS** (OEWS benchmarks, CES for industry trends)    | `joobleApiKey`, `blsApiKey` |

### Provider Routing

- Server endpoints (`/api/market-data/jobs.ts`, `/api/market-data/salary.ts`) call `fetchRegionalMarketData` in `server/utils/fallback.ts`, which routes on `countryCode`. Never hardcode a provider.
- There is no secondary job board. When the provider fails (429, 5xx, network), the endpoint returns an opaque 503 and the benchmark engine scores from the official baselines alone. Zero listings is a normal, empty answer.
- Cached responses live in `market_jobs_cache` / `market_distribution_cache` and are served only when they came from the country's current provider (`server/utils/marketCachePolicy.ts`).

### Salary Data Normalization

Each provider returns salaries in its own shape:

- **Reed (UK):** Returns distinct numerical boundaries (`minimumSalary`, `maximumSalary`).
- **Jooble (USA):** Returns unstructured text strings (`salary: "$95k - $120k"`).
- We use dedicated parser utilities (e.g. `parseJoobleSalary` in `server/utils/jooble.ts`) to normalize unstructured data into predictable `salary_min`, `salary_max`, and `raw_salary` outputs.

### Histogram Capping

To ensure consistent frontend rendering of salary distributions, histograms built from provider listings must be capped to a **maximum of 7 cleanly rounded buckets**, which keeps the UI from breaking horizontally. This logic is enforced by `buildHistogramBuckets` in `shared/utils/math.ts`.

## 3. UI and Content Boundaries

- **Translations:** Ensure all brand references match the target region.
  - UK: Use `en-GB` translations (e.g. ONS, Reed, £).
  - USA: Use `en-US` translations (e.g. BLS, Jooble, $).
- **Trust Badges:** Components like `TrustBadges.vue` choose their sources from `useRegion()` (`isUSSite`): ONS and Reed for the UK, BLS and Jooble for the USA.
- **Job Cards:** Provider attribution tags (e.g. "By Jooble" vs "By Reed") and external tracking links MUST route dynamically. Ensure `AmICardRole` gracefully handles edge cases like missing salaries (displaying "Salary not provided" instead of `$0`).

## 4. Environment Validation

Always ensure that provider credentials (e.g. `joobleApiKey`, `reedApiKey`) are accessed exclusively via `useRuntimeConfig()` server-side. Never expose these via `config.public`. Dev-only overrides (e.g. `devProvider=jooble`) must remain strictly gated behind `import.meta.dev` checks to ensure zero testing artifacts bleed into production.
