import { isDeveloperHost } from '~~/shared/utils/hostRouting';

/** How long a visit lasts before it counts, so instant bounces don't. */
export const SESSION_DELAY_MS = 2000;
const CRAWLER = /bot|crawler|spider|google|bing|yandex|baidu|duckduckgo|slurp/i;
const MARKER = 'last_session_logged';

const logToday = (): void => {
  // headless browsers and search engine crawlers aren't visitors
  if (navigator.webdriver || CRAWLER.test(navigator.userAgent)) {
    return;
  }
  const today = new Date().toISOString().split('T')[0]!;
  // storage can throw (blocked site data, some private windows): then skip the count
  try {
    if (localStorage.getItem(MARKER) === today) {
      return;
    }
    localStorage.setItem(MARKER, today);
  } catch {
    return;
  }
  // fire and forget
  $fetch('/api/analytics/session', { method: 'POST' }).catch(() => undefined);
};

/**
 * The daily visit count (`user_sessions`), for visitors who accepted analytics only: without
 * consent nothing is written to browser storage and nothing is posted (CODE_STANDARDS §9.8,
 * codebase audit C2, 2026-12-03). A visitor who accepts during the visit is counted then. Call it
 * from setup and run `start` once mounted.
 */
export const useSessionLogging = (): { start: () => void } => {
  const { granted } = useAnalyticsConsent();

  const start = (): void => {
    // not local development sessions, and amiunderpaid only: on benchmarkmyrole the edge redirects
    // /api/analytics/** to amiunderpaid, and the browser refuses that cross-origin POST anyway
    if (import.meta.dev || isDeveloperHost(window.location.host, false)) {
      return;
    }
    const schedule = (): void => void setTimeout(logToday, SESSION_DELAY_MS);
    if (granted.value) {
      schedule();
      return;
    }
    const stop = watch(granted, (now) => {
      if (now) {
        stop();
        schedule();
      }
    });
  };

  return { start };
};
