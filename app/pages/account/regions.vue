<template>
  <AccountPageShell>
    <NuxtLink
      to="/account/living"
      class="inline-flex items-center gap-1 text-sm font-bold text-primary-600 hover:text-primary-700"
      data-testid="regions-back">
      <ArrowLeftIcon class="w-4 h-4" />
      {{ $t('account.regions.back') }}
    </NuxtLink>
    <div class="min-w-0">
      <h1 class="text-3xl font-black tracking-tight text-slate-900">
        {{ $t('account.regions.title') }}
      </h1>
      <p v-if="ready" class="mt-1 text-sm text-slate-600" data-testid="regions-intro">
        {{
          $t(`account.regions.${ready.country === 'usa' ? 'us-intro' : 'intro'}`, {
            role: ready.matchedRole || ready.jobTitle || ''
          })
        }}
      </p>
      <p v-if="ready" class="mt-1 text-sm text-slate-600" data-testid="regions-subtitle">
        {{ subtitle }} ·
        <NuxtLink
          to="/account/settings#profile"
          class="font-bold text-primary-700 hover:text-primary-800"
          data-testid="regions-change">
          {{ $t('account.living.change') }}
        </NuxtLink>
      </p>
    </div>

    <div v-if="failed" class="space-y-2" data-testid="regions-error">
      <p class="text-sm font-semibold text-red-600">{{ $t('account.regions.load-error') }}</p>
      <button
        type="button"
        class="text-sm font-bold underline text-primary-700 hover:text-primary-800"
        data-testid="regions-retry"
        @click="load">
        {{ $t('account.regions.retry') }}
      </button>
    </div>
    <AmILoader v-else-if="!data" />
    <div
      v-else-if="missing"
      class="p-6 bg-white shadow-sm rounded-3xl"
      :data-testid="`regions-missing-${data.status}`">
      <p class="text-sm text-slate-600">{{ $t(missing.body) }}</p>
      <NuxtLink
        :to="missing.to"
        class="inline-flex items-center gap-2 px-4 py-2 mt-3 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700"
        data-testid="regions-missing-link">
        {{ $t(missing.link) }}
      </NuxtLink>
    </div>

    <template v-else-if="ready">
      <p
        class="p-3 text-sm font-bold rounded-xl"
        :class="
          ready.summary.kind === 'some_more'
            ? 'bg-positive-50 text-positive-700'
            : 'bg-slate-50 text-slate-700'
        "
        data-testid="regions-summary">
        {{ summary }}
      </p>
      <AccountRegionsTable :ranking="ready" />
      <p class="text-xs text-slate-400" data-testid="regions-footer">
        {{ $t(`account.regions.${ready.country === 'usa' ? 'us-footer' : 'footer'}`) }}
      </p>
      <div>
        <p class="text-xs text-slate-400" data-testid="regions-sources">
          {{ $t(`account.regions.${ready.country === 'usa' ? 'us-sources' : 'sources'}`) }}
        </p>
        <!-- every figure here is worked out from statistics (Josh, 27 Dec 2026), UK and US -->
        <p class="mt-1 text-xs font-bold text-slate-600" data-testid="regions-best-estimate">
          {{ $t('account.regions.best-estimate') }}
        </p>
      </div>
    </template>
  </AccountPageShell>
</template>

<script setup lang="ts">
// "Where your job goes furthest" (openspec regions-ranking, Phase 9c): the GB regions ranked by
// what typical pay for the saved job leaves after rent (or, living in the US, the 50 states and
// DC: us-take-home-living), for the signed-in user only. Nothing
// personal goes in the title or any analytics event. Figures arrive exact and are rounded here.
import { ArrowLeft as ArrowLeftIcon } from 'lucide-vue-next';
import { formatCurrency } from '~/helpers/utility';
import { regionsSummaryText } from '~/helpers/regionsRankingView';

definePageMeta({ middleware: ['consumer-enabled', 'consumer'] });
const { t } = useI18n();
useSeoMeta({ title: () => t('account.regions.meta.title'), robots: 'noindex, nofollow' });

const { regionsRanking: data, loadRegionsRanking } = useRegionsRanking();
const failed = ref(false);

const load = async (): Promise<void> => {
  failed.value = false;
  try {
    await loadRegionsRanking(true);
  } catch {
    failed.value = true;
  }
};

onMounted(() => {
  void load();
});

// a profile or salary change clears it: read it again (not after signing out)
const user = useCurrentUser();
watch(data, (value, previous) => {
  if (value === null && previous && user.value) {
    void load();
  }
});

const ready = computed(() => (data.value?.status === 'ready' ? data.value : null));

const MISSING: Record<string, { body: string; link: string; to: string }> = {
  missing_salary: {
    body: 'account.money.card.no-salary-body',
    link: 'account.money.card.no-salary-link',
    to: '/account/settings#profile'
  },
  missing_place: {
    body: 'account.money.card.no-place-body',
    link: 'account.money.card.no-place-link',
    to: '/account/settings#profile'
  },
  missing_job_group: {
    body: 'account.regions.no-job-group-body',
    link: 'account.regions.no-job-group-link',
    to: '/account/settings#profile'
  },
  // living in the US while US accounts are off (openspec us-accounts-profile)
  unsupported_country: {
    body: 'account.money.card.coming-soon',
    link: 'account.money.card.coming-soon-link',
    to: '/account'
  }
};
const missing = computed(() => {
  const value = data.value;
  if (!value || value.status === 'ready') {
    return null;
  }
  // living in the US, the job group is a US one: the wording says so (us-take-home-living)
  return value.status === 'missing_job_group' && value.country === 'usa'
    ? { ...MISSING.missing_job_group!, body: 'account.regions.us-no-job-group-body' }
    : MISSING[value.status]!;
});

const subtitle = computed(() => {
  const value = ready.value;
  if (!value) {
    return '';
  }
  // the confirmed gross where they live, in its currency
  const salary = formatCurrency(value.salary, value.currency);
  const { work, living } = value.place;
  return value.place.placeMode === 'both'
    ? t('account.living.subtitle.both', { salary, work: work.name, home: living.name })
    : t(`account.living.subtitle.${value.place.placeMode}`, { salary, work: work.name });
});

const summary = computed(() =>
  ready.value ? regionsSummaryText(ready.value.summary, t, ready.value.country) : ''
);
</script>
