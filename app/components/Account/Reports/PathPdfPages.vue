<template>
  <!-- A Define Your Path PDF's pages in the "Download PDF" preview (openspec
       paths-gaps-and-report), drawn from the same layout model as the file so they always match:
       the chosen path and top five, then its plan if they asked for one (openspec paths-dive),
       then the paths they kept. -->
  <div
    class="flex flex-col p-10 bg-white origin-top-left"
    style="width: 595px; height: 842px; transform: scale(0.5)"
    :data-testid="`report-pdf-page-${page}`">
    <div :class="bandClass">
      <p class="text-sm font-black" :class="bold ? 'text-white' : 'text-primary-700'">
        {{ layout.brand }}
      </p>
      <p class="text-[10px]" :class="bold ? 'text-primary-100' : 'text-slate-500'">
        {{ current?.pageLabel }}
      </p>
    </div>
    <template v-if="page === 1">
      <p class="mt-4 text-[10px] text-slate-500">{{ summary.preparedFor }}</p>
      <h3 class="mt-1 text-2xl font-black">{{ summary.headline }}</h3>
      <p class="text-sm text-slate-500">{{ summary.subtitle }}</p>
      <h4 class="mt-6 text-sm font-black">{{ summary.chosenTitle }}</h4>
      <AccountReportsPathPdfBlock v-if="summary.chosen" class="mt-2" :block="summary.chosen" />
      <p v-else class="mt-2 text-xs text-slate-500">{{ summary.chosenEmpty }}</p>
      <template v-if="summary.top.length">
        <h4 class="mt-6 text-sm font-black">{{ summary.topTitle }}</h4>
        <ul class="mt-2 space-y-2 text-xs">
          <li v-for="(row, index) in summary.top" :key="index" class="flex items-center gap-2">
            <span
              class="px-2 py-0.5 text-[9px] font-black rounded-full"
              :class="RATING_CLASSES[row.tone]">
              {{ row.label }}
            </span>
            <span class="flex-1 truncate text-slate-600">{{ row.route }}</span>
            <span class="font-black">{{ row.endPay }}</span>
          </li>
        </ul>
      </template>
      <span class="flex-1" />
      <p class="pt-3 text-[10px] border-t text-slate-400 border-slate-200">
        {{ summary.footer }}
      </p>
    </template>
    <template v-else-if="current?.kind === 'path-plan'">
      <template v-if="current.intro">
        <h3 class="mt-5 text-base font-black">{{ current.intro.title }}</h3>
        <p class="text-xs text-slate-500">
          {{ current.intro.totalTime
          }}<template v-if="current.intro.note"> · {{ current.intro.note }}</template>
        </p>
      </template>
      <div class="mt-3 space-y-2" data-testid="report-pdf-plan">
        <template v-for="(item, index) in current.items" :key="index">
          <p v-if="item.kind === 'move'" class="pt-2 text-sm font-black">
            {{ item.title }}<template v-if="item.continued"> {{ current.continued }}</template>
            <span class="text-[10px] font-normal text-slate-500"> · {{ item.roughTime }}</span>
          </p>
          <div
            v-else-if="item.kind === 'action'"
            class="p-2 text-[10px] rounded-lg"
            :class="PATH_ACTION_STYLES[item.type].badge">
            <p class="font-black">
              {{ item.typeLabel }}<template v-if="item.start"> · {{ item.start }}</template>
            </p>
            <p class="font-bold text-slate-900">{{ item.summary }}</p>
            <p class="text-slate-600">{{ item.detail }}</p>
            <p class="text-slate-500">{{ item.meta }}</p>
            <p v-if="item.gaps" class="text-slate-500">{{ item.gaps }}</p>
          </div>
          <div
            v-else-if="item.kind === 'watch-out'"
            class="p-2 text-[10px] rounded-lg bg-warning-50 text-warning-900">
            <p class="font-black">{{ item.label }}: {{ item.title }}</p>
            <p>{{ item.detail }}</p>
          </div>
          <!-- a part plan's later moves (openspec paths-dive-length), as the PDF draws them -->
          <div
            v-else
            class="p-2 text-[10px] rounded-lg bg-slate-100 text-slate-700"
            data-testid="report-pdf-plan-unplanned">
            <p class="font-black">{{ item.title }}</p>
            <p class="text-slate-600">{{ item.detail }}</p>
          </div>
        </template>
      </div>
      <span class="flex-1" />
      <p class="pt-3 text-[10px] border-t text-slate-400 border-slate-200">
        {{ current.footer }}
      </p>
    </template>
    <template v-else-if="current?.kind === 'path-kept'">
      <h3 class="mt-5 text-base font-black">{{ current.title }}</h3>
      <p v-if="current.empty" class="mt-2 text-xs text-slate-500">{{ current.empty }}</p>
      <div class="mt-2 space-y-2">
        <AccountReportsPathPdfBlock
          v-for="(block, index) in current.kept"
          :key="index"
          :block="block" />
      </div>
      <span class="flex-1" />
      <p class="pt-3 text-[10px] border-t text-slate-400 border-slate-200">
        {{ current.footer }}
      </p>
    </template>
  </div>
</template>

<script setup lang="ts">
import type { PropType } from 'vue';
import { PATH_ACTION_STYLES, RATING_CLASSES } from '~/helpers/pathsView';
import type { PathReportPdfLayout } from '~~/shared/utils/reportPdfLayout';

const props = defineProps({
  layout: { type: Object as PropType<PathReportPdfLayout>, required: true },
  page: { type: Number, default: 1 }
});

const bold = computed(() => props.layout.style === 'bold');
const summary = computed(() => props.layout.pages[0]);
// any page after the summary: the chosen path's plan (as many pages as it needs), then kept paths
const current = computed(() => props.layout.pages[props.page - 1] ?? null);
const bandClass = computed(() =>
  bold.value
    ? 'flex items-center justify-between px-10 py-4 -mx-10 -mt-10 bg-primary-700'
    : 'flex items-center justify-between pb-3 border-b-2 border-primary-600'
);
</script>
