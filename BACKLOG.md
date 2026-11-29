# Backlog

Pre-existing issues found while working on something else, including the "pre-existing issues" section of an `agy-pr-review` report (AGENTS.md §3, Phase 3). They're logged here instead of being fixed on an unrelated branch. Each entry says where it was found and how it was verified. Remove an entry in the PR that fixes it.

## Open

- **Live Stripe webhook is registered on the apex domain, which redirects.** The live-mode endpoint is `https://amiunderpaid.com/api/stripe/webhook`. The apex answers `POST` with `307` → `https://www.amiunderpaid.com/api/stripe/webhook`, and Stripe treats a redirect as a failed delivery, so live webhook deliveries are likely failing. Fix: point the endpoint at the `www` URL in the Stripe Dashboard (the signing secret is unchanged). _Found 2026-11-29 during `site-separation` task 1.3; verified with `curl -X POST` (apex `307`, www `400` = reached the handler, no signature)._
- **Local dev SSR renders raw i18n keys.** Under `pnpm dev`, server-rendered pages show keys like `meta.index.title`, and the log reports `Not found '<key>' key in 'en' locale messages`: SSR resolves the locale `en`, which has no messages. The client hydrates with the right strings, and production and e2e (`E2E=true`, no `differentDomains`) are unaffected. _Found 2026-11-28 during `site-separation`; reproduced on `main` @ `5702a9a`._
