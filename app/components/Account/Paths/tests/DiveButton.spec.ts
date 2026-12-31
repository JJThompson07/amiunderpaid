import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, nextTick, ref } from 'vue';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import type { VueWrapper } from '@vue/test-utils';
import type { PathDiveJobView } from '~~/shared/utils/pathDive';

vi.stubGlobal('computed', computed);
vi.stubGlobal('ref', ref);
const job = ref<Pick<PathDiveJobView, 'socs' | 'status'> | null>(null);
const startDive = vi.fn();
const errorMessage = vi.fn(() => 'The price has changed to 2 credits.');
vi.stubGlobal('usePathDive', () => ({ job, startDive, errorMessage }));
const cost = ref(1);
vi.stubGlobal('useConsumerCredits', () => ({ costFor: (): number => cost.value }));
const profile = ref<{ socCode: string } | null>({ socCode: '2134' });
vi.stubGlobal('useConsumerAccount', () => ({ profile }));

const { default: diveButton } = await import('../DiveButton.vue');
enableAutoUnmount(afterEach);

const ROUTE = { socs: ['2133', '1137'], segmentLengths: [2] };

const mountButton = (dives: Record<string, { diveId: string }> = {}, route = ROUTE): VueWrapper =>
  mount(diveButton, {
    props: { route, dives },
    global: {
      mocks: {
        $t: (key: string, params?: Record<string, unknown>): string =>
          params ? `${key}:${JSON.stringify(params)}` : key
      },
      components: { NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } }
    }
  });

beforeEach(() => {
  vi.clearAllMocks();
  job.value = null;
  cost.value = 1;
  profile.value = { socCode: '2134' };
  startDive.mockResolvedValue({});
});

describe('Account/Paths/DiveButton (openspec paths-dive)', () => {
  it('offers the plan at its price and starts it for the whole route', async () => {
    const wrapper = mountButton();
    const button = wrapper.find('[data-testid="path-dive-start"]');
    expect(button.text()).toContain('account.paths.dive.button');
    expect(wrapper.find('[data-testid="path-dive-cost"]').text()).toBe(
      'account.paths.dive.cost:{"count":1}'
    );
    await button.trigger('click');
    expect(startDive).toHaveBeenCalledWith(ROUTE);
  });

  it('offers no plan on a Keep going route that comes back to a job on it, or to their own', () => {
    const offered = (socs: string[]): boolean =>
      mountButton({}, { socs, segmentLengths: [socs.length] })
        .find('[data-testid="path-dive"]')
        .exists();
    expect(offered(['2133', '1137', '2133'])).toBe(false);
    expect(offered(['2133', '2134'])).toBe(false);
    // before their profile has loaded, the server is left to judge
    profile.value = null;
    expect(offered(['2133', '2134'])).toBe(true);
  });

  it('opens the plan the path has', () => {
    const link = mountButton({ '2133>1137': { diveId: '2134__2133_1137' } }).find(
      '[data-testid="path-dive-open"]'
    );
    expect(link.attributes('href')).toBe('/account/paths/plan/2134__2133_1137');
  });

  it('can’t be bought twice, and waits while another plan is written', async () => {
    job.value = { socs: ['2133', '1137'], status: 'writing' };
    const wrapper = mountButton();
    const button = (): ReturnType<VueWrapper['find']> =>
      wrapper.find('[data-testid="path-dive-start"]');
    expect(button().text()).toBe('account.paths.dive.writing');
    expect(button().attributes('disabled')).toBeDefined();
    job.value = { socs: ['2136'], status: 'writing' };
    await nextTick();
    expect(button().text()).toBe('account.paths.dive.busy');
    expect(button().attributes('disabled')).toBeDefined();
  });

  it('says why a start was refused', async () => {
    startDive.mockRejectedValue(new Error('409'));
    const wrapper = mountButton();
    await wrapper.find('[data-testid="path-dive-start"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[role="alert"]').text()).toBe('The price has changed to 2 credits.');
  });
});
