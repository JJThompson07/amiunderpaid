// Host redirects (benchmarkmyrole, /benchmark, UK/US domain ownership) happen at Vercel's edge:
// see shared/utils/hostRouting.ts. ISR renders of /salary/** never see the request host, so the
// locale of a country-scoped page comes from its route param, never the host (design D6). A
// page with no country param but one fixed country (e.g. the UK-only /explorer) declares it with
// definePageMeta({ country: 'uk' }).

type SiteLocale = 'en-GB' | 'en-US';

const COUNTRY_LOCALES: Record<string, SiteLocale> = { uk: 'en-GB', usa: 'en-US' };

export const resolveLocale = (country: unknown, hostname: string): SiteLocale | null => {
  if (typeof country === 'string' && country) {
    return COUNTRY_LOCALES[country.toLowerCase()] ?? null;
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
  const target = resolveLocale(to.params.country ?? to.meta.country, useRequestURL().hostname);

  if (target && $i18n.locale.value !== target) {
    await $i18n.setLocale(target);
  }
});
