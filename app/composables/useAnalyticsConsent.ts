import type { Ref } from 'vue';
import { isDeveloperHost } from '~~/shared/utils/hostRouting';

// Google Analytics' opt-out flag: gtag.js skips tracking while `window['ga-disable-<ID>']` is true
type GtagDisableWindow = Window & Record<`ga-disable-${string}`, boolean>;

type AppRouter = ReturnType<typeof useRouter>;

type UseAnalyticsConsentReturn = {
  granted: Ref<boolean>;
  /** Starts Google Analytics, once, if the visitor has accepted. */
  start: () => void;
  accept: () => void;
  decline: () => void;
  /** Keeps GA off where it shouldn't track, and sends a path-only `page_nav` per navigation. */
  trackNavigation: (router: AppRouter) => void;
};

/**
 * The path as analytics sees it: a public report link's id is a secret that opens the report, and
 * a report's own id says which report someone read, so both become a placeholder
 * (openspec report-framework).
 */
export const analyticsPath = (path: string): string =>
  path
    .replace(/^\/r\/[^/]+/, '/r/[id]')
    .replace(/^\/account\/reports\/[^/]+/, '/account/reports/[id]');

const isLocalhost = (): boolean =>
  window.location.hostname.includes('localhost') || window.location.hostname === '127.0.0.1';

/**
 * Analytics wait for consent (CODE_STANDARDS §9.8, codebase audit C2, 2026-12-03). `nuxt-gtag`
 * runs with `initMode: 'manual'`, so the Google tag isn't loaded, no cookie is set and nothing is
 * sent until `start()` finds `analytics_consent === 'granted'`: on load for a returning visitor
 * who accepted, or from the cookie banner's Accept. Declining, or not answering, sends nothing.
 */
export const useAnalyticsConsent = (): UseAnalyticsConsentReturn => {
  const { analyticsConsent } = useAnalytics();
  const { gtag, initialize } = useGtag();
  const started = useState('analytics-started', () => false);
  const granted = computed(() => analyticsConsent.value === 'granted');

  // local development and the admin console are never tracked, even with consent
  const silent = (path: string): boolean =>
    !granted.value || isLocalhost() || path.startsWith('/admin');
  // gtag.js reads this opt-out flag on every hit, so it must be right before the tag loads
  const syncOptOut = (path: string): void => {
    const gtagWindow = window as unknown as GtagDisableWindow;
    gtagWindow[`ga-disable-${useRuntimeConfig().public.gtagId}`] = silent(path);
  };

  // Every hit reports this as its page, so it's the path alone: GA would otherwise use the full
  // URL, and a query can carry the visitor's salary (`?compare=`, audit C2 review)
  const setPage = (path: string): void => {
    gtag('set', { page_location: `${window.location.origin}${analyticsPath(path)}` });
  };

  const start = (): void => {
    if (started.value || !granted.value) {
      return;
    }
    started.value = true;
    // Accept comes after trackNavigation disabled GA for this page; lift that first, or this
    // page's view and events are dropped until the next navigation (audit C2 review)
    syncOptOut(window.location.pathname);
    setPage(window.location.pathname);
    initialize();
    // benchmarkmyrole.com contains ".com" too, but isn't the US consumer site
    const developerSite = isDeveloperHost(window.location.host, false);
    gtag('set', {
      site_domain: window.location.hostname,
      site_market: developerSite ? 'API' : window.location.hostname.includes('.com') ? 'US' : 'UK'
    });
    // the page view GA no longer sends itself (`send_page_view: false` in nuxt.config.ts)
    gtag('event', 'page_view', { page_title: document.title });
  };

  const accept = (): void => {
    analyticsConsent.value = 'granted';
    start();
  };

  const decline = (): void => {
    analyticsConsent.value = 'denied';
  };

  const trackNavigation = (router: AppRouter): void => {
    syncOptOut(router.currentRoute.value.path);
    router.beforeEach((to) => {
      syncOptOut(to.path);
      if (!silent(to.path)) {
        setPage(to.path);
      }
    });
    router.afterEach((to) => {
      if (!silent(to.path)) {
        // the path only: a query can carry the visitor's salary (`?compare=`)
        gtag('event', 'page_nav', { page: analyticsPath(to.path), page_title: document.title });
      }
    });
  };

  return { granted, start, accept, decline, trackNavigation };
};
