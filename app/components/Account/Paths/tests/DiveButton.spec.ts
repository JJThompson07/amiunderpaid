import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, nextTick, ref, watch } from 'vue';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import type { VueWrapper } from '@vue/test-utils';
import { creditCostFor, DEFAULT_TOOL_COSTS } from '~~/shared/utils/credits';
import type { ToolCreditCostMap } from '~~/shared/utils/credits';
import type { PathDiveJobView } from '~~/shared/utils/pathDive';

vi.stubGlobal('computed', computed);
vi.stubGlobal('ref', ref);
vi.stubGlobal('watch', watch);
const job = ref<Pick<PathDiveJobView, 'socs' | 'status'> | null>(null);
const startDive = vi.fn();
const errorMessage = vi.fn(() => 'The price has changed to 2 credits.');
vi.stubGlobal('usePathDive', () => ({ job, startDive, errorMessage }));
const toolCosts = ref<ToolCreditCostMap>(DEFAULT_TOOL_COSTS);
vi.stubGlobal('useConsumerCredits', () => ({
  toolCosts: computed(() => toolCosts.value),
  costFor: (toolId: 'define_your_path_dive', moves: number): number =>
    creditCostFor(toolId, moves, toolCosts.value)
}));
const profile = ref<{ socCode: string } | null>({ socCode: '2134' });
vi.stubGlobal('useConsumerAccount', () => ({ profile }));

const { default: diveButton } = await import('../DiveButton.vue');
enableAutoUnmount(afterEach);

const ROUTE = { socs: ['2133', '1137'], segmentLengths: [2] };

const mountButton = (
  dives: Record<string, { diveId: string; plannedMoves?: number; totalMoves?: number }> = {},
  route = ROUTE
): VueWrapper =>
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
  toolCosts.value = DEFAULT_TOOL_COSTS;
  profile.value = { socCode: '2134' };
  startDive.mockResolvedValue({});
});

describe('Account/Paths/DiveButton (openspec paths-dive)', () => {
  it('offers the plan at its price and starts it for the whole route', async () => {
    const wrapper = mountButton();
    const button = wrapper.find('[data-testid="path-dive-start"]');
    expect(button.text()).toContain('account.paths.dive.button');
    expect(wrapper.find('[data-testid="path-dive-cost"]').text()).toBe(
      'account.paths.dive.cost:{"count":2}'
    );
    // a route within the first price step has no choice to make
    expect(wrapper.find('[data-testid="path-dive-lengths"]').exists()).toBe(false);
    await button.trigger('click');
    expect(startDive).toHaveBeenCalledWith({ ...ROUTE, plannedMoves: 2 });
  });

  it('offers how far to plan a longer route, each at its price (openspec paths-dive-length)', async () => {
    const socs = Array.from({ length: 12 }, (_, index) => `${2100 + index}`);
    const wrapper = mountButton({}, { socs, segmentLengths: [3, 3, 3, 3] });
    const choices = wrapper.findAll('[data-testid^="path-dive-length-"]');
    expect(choices.map((choice) => choice.text())).toEqual([
      'account.paths.dive.length-first:{"moves":5,"cost":"account.paths.dive.cost:{\\"count\\":2}"}',
      'account.paths.dive.length-first:{"moves":10,"cost":"account.paths.dive.cost:{\\"count\\":3}"}',
      'account.paths.dive.length-all:{"moves":12,"cost":"account.paths.dive.cost:{\\"count\\":4}"}'
    ]);
    const cost = (): string => wrapper.find('[data-testid="path-dive-cost"]').text();
    // the first price step by default
    expect(cost()).toBe('account.paths.dive.cost:{"count":2}');
    await wrapper.find('[data-testid="path-dive-length-12"] input').setValue(true);
    expect(cost()).toBe('account.paths.dive.cost:{"count":4}');
    await wrapper.find('[data-testid="path-dive-start"]').trigger('click');
    expect(startDive).toHaveBeenCalledWith({
      socs,
      segmentLengths: [3, 3, 3, 3],
      plannedMoves: 12
    });
  });

  it('keeps a choice the new prices still offer, and falls back to the first when not', async () => {
    const socs = Array.from({ length: 12 }, (_, index) => `${2100 + index}`);
    const wrapper = mountButton({}, { socs, segmentLengths: [3, 3, 3, 3] });
    await wrapper.find('[data-testid="path-dive-length-10"] input').setValue(true);
    toolCosts.value = {
      ...DEFAULT_TOOL_COSTS,
      define_your_path_dive: { base: 3, baseMoves: 5, stepMoves: 5, step: 1 }
    };
    await nextTick();
    expect(wrapper.find('[data-testid="path-dive-cost"]').text()).toBe(
      'account.paths.dive.cost:{"count":4}'
    );
    // a route that grew (a page reload can bring one) drops a length it no longer offers
    await wrapper.setProps({ route: { socs: socs.slice(0, 7), segmentLengths: [3, 3, 1] } });
    expect(wrapper.find('[data-testid="path-dive-cost"]').text()).toBe(
      'account.paths.dive.cost:{"count":3}'
    );
  });

  it('says how much of the route a part plan covers', () => {
    const socs = ['2133', '1137', '1150', '1151', '1152', '1153', '1154'];
    const part = mountButton(
      { [socs.join('>')]: { diveId: 'x', plannedMoves: 5, totalMoves: 7 } },
      { socs, segmentLengths: [3, 3, 1] }
    );
    expect(part.find('[data-testid="path-dive-open"]').exists()).toBe(true);
    expect(part.find('[data-testid="path-dive-planned"]').text()).toBe(
      'account.paths.dive.planned-part:{"planned":5,"total":7}'
    );
    expect(part.find('[data-testid="path-dive-lengths"]').exists()).toBe(false);
    const whole = mountButton({ '2133>1137': { diveId: 'y' } });
    expect(whole.find('[data-testid="path-dive-planned"]').exists()).toBe(false);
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
