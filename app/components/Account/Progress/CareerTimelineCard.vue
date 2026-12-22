<template>
  <section
    class="flex flex-col min-w-0 p-6 bg-white border shadow-xl md:p-8 rounded-3xl border-slate-200"
    data-testid="progress-career">
    <h2 class="flex items-center gap-3 text-lg font-black text-slate-900">
      <span class="grid w-9 h-9 rounded-xl place-items-center bg-primary-100 text-primary-700">
        <CalendarIcon class="w-5 h-5" />
      </span>
      {{ $t('account.progress.career.title') }}
    </h2>

    <AmILoader v-if="!loaded" />
    <div v-else-if="error" class="mt-4 space-y-2" data-testid="progress-career-error">
      <p class="text-sm font-semibold text-red-600">{{ $t('account.progress.load-error') }}</p>
      <button
        type="button"
        class="text-sm font-bold underline text-primary-700 hover:text-primary-800"
        data-testid="progress-career-retry"
        @click="emit('retry')">
        {{ $t('account.progress.retry') }}
      </button>
    </div>
    <div v-else-if="!version" class="mt-3" data-testid="progress-career-empty">
      <p class="text-sm text-slate-500">{{ $t('account.progress.career.empty') }}</p>
      <div class="flex flex-wrap gap-2 mt-3">
        <NuxtLink
          to="/account/cv"
          class="inline-flex items-center gap-2 px-4 py-2 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700"
          data-testid="progress-career-upload">
          <UploadIcon class="w-4 h-4" />
          {{ $t('account.progress.career.upload') }}
        </NuxtLink>
        <NuxtLink
          to="/account/profile?mode=manual"
          class="px-4 py-2 text-sm font-bold rounded-lg text-primary-700 bg-primary-50 hover:bg-primary-100"
          data-testid="progress-career-manual">
          {{ $t('account.progress.career.manual') }}
        </NuxtLink>
      </div>
    </div>
    <template v-else>
      <ol class="relative mt-5 ml-3 space-y-5 border-l-2 border-slate-200">
        <li
          v-for="(item, index) in timeline"
          :key="index"
          class="relative pl-5"
          :data-kind="item.kind"
          data-testid="progress-career-item">
          <span
            class="absolute -left-[7px] top-1.5 w-3 h-3 rounded-full ring-4 ring-white"
            :class="
              item.kind === 'break'
                ? 'bg-slate-300'
                : item.current
                  ? 'bg-primary-600'
                  : 'bg-primary-400'
            " />
          <p v-if="item.kind === 'break'" class="text-sm italic text-slate-500">
            {{
              $t('account.progress.career.break', { dates: datesOf(item.start, item.end, false) })
            }}
          </p>
          <template v-else>
            <p class="text-sm font-black text-slate-900">{{ item.title }}</p>
            <p class="text-xs text-slate-500">{{ detailsOf(item) }}</p>
            <p
              v-if="item.tips[0]"
              class="inline-flex items-start gap-1 px-2 py-1 mt-2 text-xs rounded-lg bg-warning-50 text-warning-800"
              data-testid="progress-career-tip">
              <InfoIcon class="w-3.5 h-3.5 mt-px shrink-0" />
              {{ $t(`account.progress.career.tips.${item.tips[0].code}`) }}
            </p>
          </template>
        </li>
      </ol>
      <NuxtLink
        to="/account/profile"
        class="inline-flex items-center gap-1 pt-4 mt-auto text-sm font-bold text-primary-600 hover:text-primary-700"
        data-testid="progress-career-open">
        {{ $t('account.progress.career.open') }}
        <ChevronRightIcon class="w-4 h-4" />
      </NuxtLink>
    </template>
  </section>
</template>

<script setup lang="ts">
// "Your career" on /account/progress (openspec dashboard-history): the latest career profile's
// roles and breaks, newest first, with a tip beside a role the latest score flagged.
import {
  Calendar as CalendarIcon,
  ChevronRight as ChevronRightIcon,
  Info as InfoIcon,
  Upload as UploadIcon
} from 'lucide-vue-next';
import {
  buildCareerTimeline,
  profileMonthLabel,
  type TimelineRole
} from '~~/shared/utils/progressView';
import type { CvVersion } from '~~/shared/utils/cvConfirm';
import type { PropType } from 'vue';

const props = defineProps({
  version: { type: Object as PropType<CvVersion | null>, default: null },
  loaded: { type: Boolean, required: true },
  error: { type: Boolean, required: true }
});
const emit = defineEmits<{ retry: [] }>();

const { t } = useI18n();
const timeline = computed(() => buildCareerTimeline(props.version));

const datesOf = (start: string | null, end: string | null, current: boolean): string => {
  const from = profileMonthLabel(start);
  const to = current ? t('account.progress.career.now') : profileMonthLabel(end);
  if (!from && !to) {
    return t('account.progress.career.undated');
  }
  return t('account.progress.career.dates', { start: from ?? '…', end: to ?? '…' });
};

const durationOf = (months: number | null): string | null => {
  if (months === null || months < 1) {
    return null;
  }
  if (months < 12) {
    return t('account.progress.career.months', { months }, months);
  }
  const years = Math.round((months / 12) * 10) / 10;
  return t('account.progress.career.years', { years }, years);
};

const detailsOf = (role: TimelineRole): string =>
  [role.employer, datesOf(role.start, role.end, role.current), durationOf(role.months)]
    .filter((part): part is string => !!part)
    .join(' · ');
</script>
