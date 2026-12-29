<template>
  <AccountPageShell>
    <NuxtLink
      to="/account"
      class="inline-flex items-center gap-1 text-sm font-bold text-primary-600 hover:text-primary-700"
      data-testid="paths-back">
      <ArrowLeftIcon class="w-4 h-4" />
      {{ $t('account.paths.back') }}
    </NuxtLink>
    <div class="min-w-0">
      <div class="flex flex-wrap items-center gap-3">
        <span
          class="grid text-white w-11 h-11 rounded-2xl place-items-center bg-secondary-600 shrink-0">
          <RouteIcon class="w-6 h-6" aria-hidden="true" />
        </span>
        <h1 class="text-3xl font-black tracking-tight text-slate-900">
          {{ $t('account.paths.title') }}
        </h1>
      </div>
      <p v-if="intro" class="max-w-2xl mt-3 text-slate-600" data-testid="paths-intro">
        {{ intro }}
      </p>
    </div>

    <div v-if="failed" class="space-y-2" data-testid="paths-error">
      <p class="text-sm font-semibold text-red-600">{{ $t('account.paths.load-error') }}</p>
      <button
        type="button"
        class="text-sm font-bold underline text-primary-700 hover:text-primary-800"
        data-testid="paths-retry"
        @click="load">
        {{ $t('account.paths.retry') }}
      </button>
    </div>
    <AmILoader v-else-if="!data || retrying" />
    <div
      v-else-if="data.status === 'missing_job_group' || data.status === 'coming_soon'"
      class="p-6 bg-white shadow-sm rounded-3xl"
      :data-testid="`paths-${data.status}`">
      <p class="text-sm text-slate-600">{{ $t(missing.body) }}</p>
      <NuxtLink
        :to="missing.to"
        class="inline-flex items-center gap-2 px-4 py-2 mt-3 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700"
        data-testid="paths-missing-link">
        {{ $t(missing.link) }}
      </NuxtLink>
    </div>
    <!-- honest about why, with no tree and no locked panel (6b decisions) -->
    <section
      v-else-if="data.status === 'no_links'"
      class="p-6 bg-white shadow-sm rounded-3xl"
      data-testid="paths-none">
      <span class="grid w-10 h-10 rounded-full place-items-center bg-slate-100 text-slate-500">
        <InfoIcon class="w-5 h-5" aria-hidden="true" />
      </span>
      <p class="mt-3 font-black text-slate-900">{{ $t('account.paths.none.title') }}</p>
      <p class="max-w-xl mt-1 text-slate-600">
        {{ $t('account.paths.none.body', { job: data.jobGroupTitle }) }}
      </p>
      <NuxtLink
        to="/account/profile"
        class="inline-flex items-center gap-1.5 px-4 py-2 mt-4 text-sm font-bold text-white rounded-xl bg-primary-600 hover:bg-primary-700"
        data-testid="paths-none-link">
        <PencilIcon class="w-4 h-4" aria-hidden="true" />
        {{ $t('account.paths.none.link') }}
      </NuxtLink>
      <p class="mt-2 text-xs text-slate-500">{{ $t('account.paths.none.note') }}</p>
    </section>

    <template v-else-if="ready">
      <section data-testid="paths-free">
        <div class="flex flex-wrap items-center gap-2 mb-3">
          <h2 class="text-lg font-black text-slate-900">
            {{ $t('account.paths.free-title', { count: ready.paths.length }, ready.paths.length) }}
          </h2>
          <span
            class="px-2 py-0.5 text-[10px] font-bold tracking-wider uppercase rounded-full bg-positive-100 text-positive-700">
            {{ $t('account.paths.free') }}
          </span>
        </div>
        <AccountPathsPathList
          :paths="ready.paths"
          :user-job-title="ready.jobTitle"
          :user-pay="ready.userPay"
          :currency="ready.currency"
          :country="ready.country" />
      </section>
      <AccountPathsLockedPanel :more-routes="ready.moreRoutes" :more-end-jobs="ready.moreEndJobs" />
      <p class="text-xs text-slate-500" data-testid="paths-source">
        {{ $t(`account.paths.source-${ready.country}`) }}
      </p>
    </template>
  </AccountPageShell>
</template>

<script setup lang="ts">
// Define Your Path (openspec define-your-path, Phase 6b): the five strongest career paths from the
// saved job, worked out at import, with official typical pay where they work, then the locked
// count. For the signed-in user only; nothing personal goes in the title or any analytics event.
import {
  ArrowLeft as ArrowLeftIcon,
  Info as InfoIcon,
  Pencil as PencilIcon,
  Route as RouteIcon
} from 'lucide-vue-next';

definePageMeta({ middleware: ['consumer-enabled', 'consumer'] });
const { t } = useI18n();
useSeoMeta({ title: () => t('account.paths.meta.title'), robots: 'noindex, nofollow' });

const { careerPaths: data, loadCareerPaths } = useCareerPaths();
const failed = ref(false);
// a retry after a failed read shows the loader, not the paths from an earlier visit
const retrying = ref(false);

const load = async (): Promise<void> => {
  retrying.value = failed.value;
  failed.value = false;
  try {
    await loadCareerPaths(true);
  } catch {
    failed.value = true;
  } finally {
    retrying.value = false;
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

const missing = computed(() =>
  data.value?.status === 'coming_soon'
    ? {
        body: 'account.paths.coming-soon.body',
        link: 'account.paths.coming-soon.link',
        to: '/account'
      }
    : {
        body: 'account.paths.missing.body',
        link: 'account.paths.missing.link',
        to: '/account/settings#profile'
      }
);

const intro = computed(() => {
  const value = ready.value;
  if (!value) {
    return '';
  }
  return value.workAreaName
    ? t('account.paths.intro', { job: value.jobTitle, area: value.workAreaName })
    : t('account.paths.intro-no-area', { job: value.jobTitle });
});
</script>
