import { afterEach, describe, expect, it, vi } from 'vitest';
import { computed, ref } from 'vue';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { DEFAULT_TOOL_COSTS } from '~~/shared/utils/credits';
import type { ToolCreditCostMap } from '~~/shared/utils/credits';

vi.stubGlobal('computed', computed);
vi.stubGlobal('ref', ref);
const toolCosts = ref<ToolCreditCostMap>(DEFAULT_TOOL_COSTS);
vi.stubGlobal('useConsumerCredits', () => ({ toolCosts: computed(() => toolCosts.value) }));
const translate = (key: string, params?: Record<string, unknown>): string =>
  params ? `${key}:${JSON.stringify(params)}` : key;
vi.stubGlobal('useI18n', () => ({ t: translate }));

const { default: card } = await import('../WhatCreditsAreForCard.vue');
enableAutoUnmount(afterEach);

const costOf = (wrapper: ReturnType<typeof mount>, toolId: string): string =>
  wrapper.find(`[data-testid="credits-tool-${toolId}"] [data-testid="credits-tool-cost"]`).text();

const mountCard = (): ReturnType<typeof mount> =>
  mount(card, { global: { mocks: { $t: translate } } });

describe('Account/Credits/WhatCreditsAreForCard', () => {
  it('shows a path plan from its shortest to its longest price on every depth tab', async () => {
    const wrapper = mountCard();
    // 2 credits for up to 3 moves, then 1 more for each 2: 15 moves cost 8 (paths-dive-length)
    expect(costOf(wrapper, 'define_your_path_dive')).toBe(
      'account.credits.tools.cost-range:{"min":2,"max":8}'
    );
    await wrapper.find('[data-testid="credits-depth-deepest"]').trigger('click');
    expect(costOf(wrapper, 'define_your_path_dive')).toBe(
      'account.credits.tools.cost-range:{"min":2,"max":8}'
    );
  });

  it('shows a flat or depth price as one number, and the live prices', async () => {
    const wrapper = mountCard();
    expect(costOf(wrapper, 'define_your_path')).toBe('account.credits.tools.cost:{"count":1}');
    toolCosts.value = {
      ...DEFAULT_TOOL_COSTS,
      define_your_path_dive: { base: 3, baseMoves: 3, stepMoves: 2, step: 2 }
    };
    await wrapper.vm.$nextTick();
    expect(costOf(wrapper, 'define_your_path_dive')).toBe(
      'account.credits.tools.cost-range:{"min":3,"max":15}'
    );
  });
});
