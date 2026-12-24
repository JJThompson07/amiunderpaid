import { computed, ref } from 'vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { analyticsPath, useAnalyticsConsent } from '../useAnalyticsConsent';

// codebase audit C2 (2026-12-03): nothing reaches Google Analytics before Accept
const consent = ref<string | null>(null);
const gtag = vi.fn();
const initialize = vi.fn();
const states = new Map<string, ReturnType<typeof ref>>();

vi.stubGlobal('computed', computed);
vi.stubGlobal('useAnalytics', () => ({ analyticsConsent: consent }));
vi.stubGlobal('useGtag', () => ({ gtag, initialize }));
vi.stubGlobal('useRuntimeConfig', () => ({ public: { gtagId: 'G-TEST' } }));
vi.stubGlobal('useState', <T>(key: string, init: () => T) => {
  if (!states.has(key)) {
    states.set(key, ref(init()));
  }
  return states.get(key);
});

const gaDisabled = (): unknown =>
  (window as unknown as Record<string, unknown>)['ga-disable-G-TEST'];

type Hook = (to: { path: string }) => void;
const fakeRouter = (path: string): { router: never; before: Hook[]; after: Hook[] } => {
  const before: Hook[] = [];
  const after: Hook[] = [];
  const router = {
    currentRoute: { value: { path } },
    beforeEach: (hook: Hook): number => before.push(hook),
    afterEach: (hook: Hook): number => after.push(hook)
  } as never;
  return { router, before, after };
};
const navigate = (hooks: { before: Hook[]; after: Hook[] }, path: string): void => {
  hooks.before.forEach((hook) => hook({ path }));
  hooks.after.forEach((hook) => hook({ path }));
};

const setHost = (host: string, pathname = '/'): void => {
  Object.defineProperty(window, 'location', {
    value: { host, hostname: host.split(':')[0], pathname, origin: `https://${host}` },
    configurable: true
  });
};

beforeEach(() => {
  vi.clearAllMocks();
  states.clear();
  consent.value = null;
  setHost('www.amiunderpaid.co.uk');
});

describe('start', () => {
  it.each([null, 'denied'])('loads nothing when consent is %s', (value) => {
    consent.value = value;
    useAnalyticsConsent().start();
    expect(initialize).not.toHaveBeenCalled();
    expect(gtag).not.toHaveBeenCalled();
  });

  it('loads Google Analytics once with consent, tagging the site', () => {
    consent.value = 'granted';
    const { start } = useAnalyticsConsent();
    start();
    start();
    expect(initialize).toHaveBeenCalledTimes(1);
    expect(gtag).toHaveBeenCalledWith('set', {
      site_domain: 'www.amiunderpaid.co.uk',
      site_market: 'UK'
    });
  });

  it.each([
    ['www.amiunderpaid.com', 'US'],
    ['www.benchmarkmyrole.com', 'API']
  ])('tags %s as %s', (host, market) => {
    setHost(host);
    consent.value = 'granted';
    useAnalyticsConsent().start();
    expect(gtag).toHaveBeenCalledWith('set', { site_domain: host, site_market: market });
  });
});

describe('the page GA reports', () => {
  it('is set to the path alone before the tag loads, then a page view is sent', () => {
    // the visitor's URL is /salary/nurse/uk?compare=41000; GA must never see the query
    setHost('www.amiunderpaid.co.uk', '/salary/nurse/uk');
    consent.value = 'granted';
    initialize.mockImplementationOnce(() =>
      expect(gtag).toHaveBeenCalledWith('set', {
        page_location: 'https://www.amiunderpaid.co.uk/salary/nurse/uk'
      })
    );
    document.title = 'Nurse salary';
    useAnalyticsConsent().start();
    expect(gtag).toHaveBeenLastCalledWith('event', 'page_view', { page_title: 'Nurse salary' });
  });

  it('follows each tracked navigation, by path', () => {
    consent.value = 'granted';
    const hooks = fakeRouter('/');
    useAnalyticsConsent().trackNavigation(hooks.router);
    navigate(hooks, '/how-it-works');
    expect(gtag).toHaveBeenCalledWith('set', {
      page_location: 'https://www.amiunderpaid.co.uk/how-it-works'
    });
  });
});

describe('accept and decline', () => {
  it('Accept records consent and starts Google Analytics', () => {
    useAnalyticsConsent().accept();
    expect(consent.value).toBe('granted');
    expect(initialize).toHaveBeenCalledTimes(1);
  });

  it('Accept lifts the opt-out on the page the visitor is on, before the tag loads', () => {
    setHost('www.amiunderpaid.co.uk', '/salary/nurse/uk');
    const analytics = useAnalyticsConsent();
    analytics.trackNavigation(fakeRouter('/salary/nurse/uk').router);
    expect(gaDisabled()).toBe(true);
    initialize.mockImplementationOnce(() => expect(gaDisabled()).toBe(false));
    analytics.accept();
    expect(initialize).toHaveBeenCalledTimes(1);
    expect(gaDisabled()).toBe(false);
  });

  it('keeps the opt-out on an admin page after Accept', () => {
    setHost('www.amiunderpaid.co.uk', '/admin/search-logs');
    useAnalyticsConsent().accept();
    expect(gaDisabled()).toBe(true);
  });

  it('Decline records it and loads nothing', () => {
    useAnalyticsConsent().decline();
    expect(consent.value).toBe('denied');
    expect(initialize).not.toHaveBeenCalled();
  });
});

describe('trackNavigation', () => {
  it('sends nothing and keeps GA disabled without consent', () => {
    const hooks = fakeRouter('/');
    useAnalyticsConsent().trackNavigation(hooks.router);
    expect(gaDisabled()).toBe(true);
    navigate(hooks, '/salary/nurse/uk');
    expect(gaDisabled()).toBe(true);
    expect(gtag).not.toHaveBeenCalled();
  });

  it('sends the path only, never the query, with consent', () => {
    consent.value = 'granted';
    document.title = 'Nurse salary';
    const hooks = fakeRouter('/');
    useAnalyticsConsent().trackNavigation(hooks.router);
    expect(gaDisabled()).toBe(false);
    // vue-router's `to.path` has no query; the page sent must be exactly that
    navigate(hooks, '/salary/nurse/uk');
    expect(gtag).toHaveBeenCalledWith('event', 'page_nav', {
      page: '/salary/nurse/uk',
      page_title: 'Nurse salary'
    });
  });

  it('starts sending once the visitor accepts mid-visit', () => {
    const hooks = fakeRouter('/');
    const analytics = useAnalyticsConsent();
    analytics.trackNavigation(hooks.router);
    navigate(hooks, '/a');
    expect(gtag).not.toHaveBeenCalledWith('event', 'page_nav', expect.anything());
    analytics.accept();
    navigate(hooks, '/b');
    expect(gtag).toHaveBeenCalledWith('event', 'page_nav', expect.objectContaining({ page: '/b' }));
  });

  it.each([
    ['the admin console', 'www.amiunderpaid.co.uk', '/admin/search-logs'],
    ['localhost', 'localhost:3000', '/'],
    ['127.0.0.1', '127.0.0.1:3000', '/']
  ])('never tracks %s, even with consent', (_label, host, path) => {
    setHost(host);
    consent.value = 'granted';
    const hooks = fakeRouter(path);
    useAnalyticsConsent().trackNavigation(hooks.router);
    expect(gaDisabled()).toBe(true);
    navigate(hooks, path);
    expect(gaDisabled()).toBe(true);
    expect(gtag).not.toHaveBeenCalled();
  });
});

describe('report paths (openspec report-framework)', () => {
  it.each([
    ['/r/k7Qx2mVb9TzL4pWn', '/r/[id]'],
    ['/r/k7Qx2mVb9TzL4pWn/', '/r/[id]/'],
    ['/account/reports/cv_score', '/account/reports/[id]'],
    ['/account/reports', '/account/reports'],
    ['/recruiter', '/recruiter'],
    ['/salary/nurse/uk', '/salary/nurse/uk']
  ])('reports %s as %s', (path, expected) => {
    expect(analyticsPath(path)).toBe(expected);
  });

  it('never sends a public link id or a report id, as the page or its location', () => {
    consent.value = 'granted';
    setHost('www.amiunderpaid.co.uk', '/r/k7Qx2mVb9TzL4pWn');
    const hooks = fakeRouter('/r/k7Qx2mVb9TzL4pWn');
    const analytics = useAnalyticsConsent();
    analytics.start();
    analytics.trackNavigation(hooks.router);
    navigate(hooks, '/account/reports/cv_score');
    const sent = JSON.stringify(gtag.mock.calls);
    expect(sent).not.toContain('k7Qx2mVb9TzL4pWn');
    expect(sent).not.toContain('cv_score');
    expect(gtag).toHaveBeenCalledWith('set', {
      page_location: 'https://www.amiunderpaid.co.uk/r/[id]'
    });
    expect(gtag).toHaveBeenCalledWith(
      'event',
      'page_nav',
      expect.objectContaining({ page: '/account/reports/[id]' })
    );
  });

  it('sends nothing for a report page before consent', () => {
    const hooks = fakeRouter('/');
    useAnalyticsConsent().trackNavigation(hooks.router);
    navigate(hooks, '/r/k7Qx2mVb9TzL4pWn');
    expect(gtag).not.toHaveBeenCalled();
  });
});
