import { describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import { mount } from '@vue/test-utils';

vi.stubGlobal('ref', ref);
vi.stubGlobal('useAnalytics', () => ({ trackDistribution: vi.fn() }));

const comparison = (await import('../Comparison.vue')).default;

// Echoes the key and its params, so the tests check what the template asks i18n for
const $t = (key: string, params?: unknown): string =>
  params === undefined ? key : `${key}:${JSON.stringify(params)}`;

const baseProps = {
  buckets: [{ value: 28000, count: 9 }],
  histogramRange: 1000,
  histogramMaxCount: 9,
  histogramTotalCount: 9,
  currencySymbol: '£',
  isUnderpaid: false,
  country: 'UK',
  location: 'york',
  displayTitle: 'Accounts Assistant'
};

const mountWith = (props: Record<string, unknown>): ReturnType<typeof mount> =>
  mount(comparison, {
    props: { ...baseProps, ...props },
    global: {
      mocks: { $t },
      stubs: {
        CardResult: { template: '<div><slot name="info" /></div>' },
        SectionSalaryVerdict: true,
        AmIButton: true,
        LazySectionMarketHistogram: true
      }
    }
  });

describe('Section/Market/Comparison live sample', () => {
  it('shows the sample size and the p25–p75 range for an exact search', () => {
    const wrapper = mountWith({
      sampleSize: 9,
      percentiles: { p10: 27000, p25: 28000, p50: 29000, p75: 30500, p90: 32600 },
      liveBasis: 'exact'
    });

    expect(wrapper.find('.market-sample-size').text()).toBe('sections.market.sample-size:9');
    expect(wrapper.find('.market-typical-range').text()).toBe(
      'sections.market.typical-range:{"currency":"£","low":"28,000","high":"30,500"}'
    );
    expect(wrapper.find('.market-wider-area').exists()).toBe(false);
  });

  it.each(['regional-cache', 'national-scaled'])('says a %s tier is wider-area', (basis) => {
    const wrapper = mountWith({ sampleSize: 38, liveBasis: basis });

    expect(wrapper.find('.market-wider-area').text()).toBe('sections.market.wider-area');
    expect(wrapper.find('.market-typical-range').exists()).toBe(false);
  });

  it('hides the sample block for data without a sample size', () => {
    expect(mountWith({}).find('.market-sample').exists()).toBe(false);
  });
});
