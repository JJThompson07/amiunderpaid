<template>
  <!-- What each tool costs at each depth (openspec credits, design §6). The tab changes only this
       list: the depth is still chosen each time a tool is used. -->
  <section
    class="p-6 bg-white border shadow-xl rounded-3xl border-slate-200"
    data-testid="credits-tools">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h2 id="tools" class="text-lg font-black scroll-mt-28">
        {{ $t('account.credits.tools.title') }}
      </h2>
      <div
        role="tablist"
        :aria-label="$t('account.credits.tools.tabs-label')"
        class="flex p-1 text-sm font-bold rounded-xl bg-slate-100">
        <button
          v-for="option in AI_DEPTHS"
          :id="`credits-depth-${option}`"
          :key="option"
          type="button"
          role="tab"
          :aria-selected="depth === option"
          aria-controls="credits-tools-list"
          :tabindex="depth === option ? 0 : -1"
          :class="[
            'px-3 py-1.5 rounded-lg',
            depth === option
              ? 'bg-white shadow text-primary-700'
              : 'text-slate-500 hover:text-slate-800'
          ]"
          :data-testid="`credits-depth-${option}`"
          @click="depth = option"
          @keydown.right.prevent="step(1)"
          @keydown.left.prevent="step(-1)">
          {{ $t(`account.depths.${option}.label`) }}
        </button>
      </div>
    </div>
    <p class="mt-3 text-sm text-slate-600" data-testid="credits-depth-note">
      {{ $t(`account.depths.${depth}.description`) }}
    </p>
    <ul
      id="credits-tools-list"
      role="tabpanel"
      :aria-labelledby="`credits-depth-${depth}`"
      class="grid gap-2 mt-4 text-sm sm:grid-cols-2">
      <li
        v-for="tool in PRICED_CREDIT_TOOLS"
        :key="tool.id"
        class="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50"
        :data-testid="`credits-tool-${tool.id}`">
        <span>
          {{ $t(`account.credits.tools.names.${tool.id}`) }}
          <span v-if="tool.comingSoon" class="ml-1 text-xs font-bold text-slate-400">
            {{ $t('account.credits.tools.coming-soon') }}
          </span>
        </span>
        <b class="shrink-0" data-testid="credits-tool-cost">{{ costLabel(tool) }}</b>
      </li>
    </ul>
    <p class="mt-3 text-xs text-slate-500">{{ $t('account.credits.tools.footer') }}</p>
  </section>
</template>

<script setup lang="ts">
import { AI_DEPTHS } from '~~/shared/utils/cvRead';
import type { AiDepth } from '~~/shared/utils/cvRead';
import { PRICED_CREDIT_TOOLS, toolCostAtDepth } from '~~/shared/utils/credits';
import type { CreditTool } from '~~/shared/utils/credits';
import { PATH_DIVE_MAX_STEPS } from '~~/shared/utils/pathDive';

// the prices in force, from the credits the page loaded (openspec ai-usage-tracking)
const { toolCosts } = useConsumerCredits();
const { t } = useI18n();
const depth = ref<AiDepth>('base');

// a price by length runs from its shortest plan to the longest route (openspec paths-dive-length)
const costLabel = (tool: CreditTool): string => {
  const { min, max } = toolCostAtDepth(tool, depth.value, toolCosts.value, PATH_DIVE_MAX_STEPS);
  return min === max
    ? t('account.credits.tools.cost', { count: min }, min)
    : t('account.credits.tools.cost-range', { min, max });
};

// arrow keys move between the tabs, as a tablist does
const step = (by: number): void => {
  const index = AI_DEPTHS.indexOf(depth.value);
  const next = AI_DEPTHS[(index + by + AI_DEPTHS.length) % AI_DEPTHS.length]!;
  depth.value = next;
  document.getElementById(`credits-depth-${next}`)?.focus();
};
</script>
