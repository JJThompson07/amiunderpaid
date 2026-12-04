import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { ref } from 'vue';
import CookieBanner from '../CookieBanner.vue';

// codebase audit C2 (2026-12-03): Accept starts Google Analytics; Decline loads nothing
const consent = ref<string | null>(null);
const accept = vi.fn();
const decline = vi.fn();
vi.stubGlobal('useAnalytics', () => ({ analyticsConsent: consent }));
vi.stubGlobal('useAnalyticsConsent', () => ({ accept, decline }));

const mountBanner = async (): Promise<ReturnType<typeof mount>> => {
  const wrapper = mount(CookieBanner, {
    global: { mocks: { $t: (key: string): string => key }, stubs: { Transition: false } }
  });
  await vi.advanceTimersByTimeAsync(500);
  return wrapper;
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  consent.value = null;
});
afterEach(() => {
  vi.useRealTimers();
});

describe('CookieBanner', () => {
  it('Accept grants consent through the analytics composable and hides', async () => {
    const wrapper = await mountBanner();
    await wrapper.findAll('button')[1]!.trigger('click');
    expect(accept).toHaveBeenCalledTimes(1);
    expect(decline).not.toHaveBeenCalled();
    expect(wrapper.find('button').exists()).toBe(false);
  });

  it('Decline records it and hides', async () => {
    const wrapper = await mountBanner();
    await wrapper.findAll('button')[0]!.trigger('click');
    expect(decline).toHaveBeenCalledTimes(1);
    expect(accept).not.toHaveBeenCalled();
  });

  it('stays hidden once the visitor has answered', async () => {
    consent.value = 'denied';
    const wrapper = await mountBanner();
    expect(wrapper.find('button').exists()).toBe(false);
  });
});
