import { computed, effectScope, ref, watch } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EffectScope } from 'vue';
import { SESSION_DELAY_MS, useSessionLogging } from '../useSessionLogging';

// codebase audit C2 (2026-12-03): no storage write and no POST without analytics consent
const granted = ref(false);
const fetchMock = vi.fn(async () => ({}));
vi.stubGlobal('computed', computed);
vi.stubGlobal('watch', watch);
vi.stubGlobal('useAnalyticsConsent', () => ({ granted }));
vi.stubGlobal('$fetch', fetchMock);

const setHost = (host: string): void => {
  Object.defineProperty(window, 'location', {
    value: { host, hostname: host },
    configurable: true
  });
};
const setAgent = (userAgent: string, webdriver = false): void => {
  Object.defineProperty(navigator, 'userAgent', { value: userAgent, configurable: true });
  Object.defineProperty(navigator, 'webdriver', { value: webdriver, configurable: true });
};

let scope: EffectScope;
const run = (): void => {
  scope.run(() => useSessionLogging().start());
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-03T12:00:00Z'));
  vi.clearAllMocks();
  localStorage.clear();
  granted.value = false;
  setHost('www.amiunderpaid.co.uk');
  setAgent('Mozilla/5.0 (Macintosh) Safari/605');
  scope = effectScope();
});
afterEach(() => {
  scope.stop();
  vi.useRealTimers();
});

describe('useSessionLogging', () => {
  it('writes nothing and posts nothing without consent', async () => {
    run();
    await vi.advanceTimersByTimeAsync(SESSION_DELAY_MS * 2);
    expect(localStorage.getItem('last_session_logged')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('counts a visitor who already accepted, after the delay', async () => {
    granted.value = true;
    run();
    await vi.advanceTimersByTimeAsync(SESSION_DELAY_MS - 1);
    expect(fetchMock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/analytics/session', { method: 'POST' });
    expect(localStorage.getItem('last_session_logged')).toBe('2026-12-03');
  });

  it('counts a visitor once they accept during the visit, and only once', async () => {
    run();
    granted.value = true;
    await vi.advanceTimersByTimeAsync(SESSION_DELAY_MS);
    granted.value = false;
    granted.value = true;
    await vi.advanceTimersByTimeAsync(SESSION_DELAY_MS);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('counts a day once', async () => {
    granted.value = true;
    localStorage.setItem('last_session_logged', '2026-12-03');
    run();
    await vi.advanceTimersByTimeAsync(SESSION_DELAY_MS);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['a headless browser', 'Mozilla/5.0', true],
    ['a crawler', 'Mozilla/5.0 (compatible; SomeSpider/1.0)', false]
  ])('ignores %s', async (_label, agent, webdriver) => {
    setAgent(agent, webdriver);
    granted.value = true;
    run();
    await vi.advanceTimersByTimeAsync(SESSION_DELAY_MS);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does nothing on benchmarkmyrole', async () => {
    setHost('www.benchmarkmyrole.com');
    granted.value = true;
    run();
    await vi.advanceTimersByTimeAsync(SESSION_DELAY_MS);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('skips the count when storage is blocked', async () => {
    granted.value = true;
    const getItem = vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    run();
    await vi.advanceTimersByTimeAsync(SESSION_DELAY_MS);
    expect(fetchMock).not.toHaveBeenCalled();
    getItem.mockRestore();
  });

  it('ignores a failed post', async () => {
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    granted.value = true;
    run();
    await vi.advanceTimersByTimeAsync(SESSION_DELAY_MS);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
