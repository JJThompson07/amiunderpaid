// Host redirects (benchmarkmyrole, /benchmark, UK/US domain ownership) happen at Vercel's edge:
// see shared/utils/hostRouting.ts. ISR renders of /salary/** never see the request host, so the
// locale of a country-scoped page comes from its route param, never the host (design D6). A
// page with no country param but one fixed country (e.g. the UK-only /explorer) declares it with
// definePageMeta({ country: 'uk' }).
//
// benchmarkmyrole is a UK site, so it gets en-GB from its host too. @nuxtjs/i18n's own `domains`
// check never decides it: with detectBrowserLanguage on, the cookie, the browser language and
// fallbackLocale all come first. No developer page is ISR-cached, so deciding from the host is safe.

import { isDeveloperHost } from '~~/shared/utils/hostRouting';

type SiteLocale = 'en-GB' | 'en-US';

const COUNTRY_LOCALES: Record<string, SiteLocale> = { uk: 'en-GB', usa: 'en-US' };

export const resolveLocale = (
  country: unknown,
  hostname: string,
  developerHost = false
): SiteLocale | null => {
  if (typeof country === 'string' && country) {
    return COUNTRY_LOCALES[country.toLowerCase()] ?? null;
  }
  if (developerHost) {
    return 'en-GB';
  }
  if (hostname.endsWith('amiunderpaid.co.uk') || hostname === 'ami-uk.localhost') {
    return 'en-GB';
  }
  if (hostname.endsWith('amiunderpaid.com') || hostname === 'ami-us.localhost') {
    return 'en-US';
  }
  return null;
};

export default defineNuxtRouteMiddleware(async (to) => {
  const { $i18n } = useNuxtApp();
  const url = useRequestURL();
  const target = resolveLocale(
    to.params.country ?? to.meta.country,
    url.hostname,
    isDeveloperHost(url.host, import.meta.dev === true)
  );

  if (target && $i18n.locale.value !== target) {
    await $i18n.setLocale(target);
  }
});
