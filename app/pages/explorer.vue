<template>
  <div class="min-h-screen pt-24 pb-12">
    <SectionSharedBackdrop bg-from="from-slate-900/15" />

    <section class="relative px-4">
      <div class="max-w-6xl mx-auto">
        <div class="mb-8 text-center">
          <h1 class="text-3xl font-black text-slate-900 md:text-4xl">
            {{ $t('explorer.header') }}
          </h1>
          <p class="max-w-2xl mx-auto mt-4 text-lg text-slate-500">{{ $t('explorer.intro') }}</p>
        </div>

        <div class="flex flex-col gap-2 max-w-xl mx-auto mb-8 md:flex-row md:items-end">
          <div class="flex-1">
            <AmIInputAutocomplete
              v-model="roleInput"
              :label="$t('explorer.role.label')"
              :helper="$t('explorer.role.helper')"
              :placeholder="$t('explorer.role.placeholder')"
              :icon="Search"
              :options="titleOptions"
              :loading="fetching"
              pre-filtered-options
              data-testid="explorer-role-input"
              @update:model-value="fetchTitles" />
          </div>
          <NuxtLink
            v-if="soc"
            to="/explorer"
            class="px-4 py-3 text-sm font-bold text-center rounded-lg text-primary-600 hover:bg-primary-50"
            data-testid="explorer-clear">
            {{ $t('explorer.role.clear') }}
          </NuxtLink>
        </div>

        <div class="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <div class="flex flex-col gap-4 p-5 bg-white shadow-sm rounded-2xl">
            <div v-if="data">
              <h2 class="text-xl font-black text-slate-900" data-testid="explorer-heading">
                {{
                  data.mode === 'role'
                    ? $t('explorer.heading.role', { title: data.title })
                    : $t('explorer.heading.all')
                }}
              </h2>
              <p v-if="nationalMedian" class="mt-1 text-sm font-bold text-slate-500">
                {{ $t('explorer.national', { value: formatPay(nationalMedian) }) }}
              </p>
            </div>

            <p v-if="error" class="py-16 text-center text-slate-500" data-testid="explorer-error">
              {{ error.statusCode === 404 ? $t('explorer.not-found') : $t('explorer.error') }}
            </p>
            <ClientOnly v-else-if="data">
              <ExplorerMap
                :response="data"
                :selected-gss="sampleRegion"
                @select="sampleRegion = $event" />
              <template #fallback>
                <div class="aspect-[4/5] max-h-[640px]" />
              </template>
            </ClientOnly>

            <p v-if="data?.mode === 'role'" class="text-xs text-slate-400">
              {{ $t('explorer.ni-note') }}
            </p>
            <p v-if="data?.dataYear" class="text-xs text-slate-400">
              {{ $t('explorer.source', { year: data.dataYear }) }}
            </p>
          </div>

          <ExplorerApiSample :response="data ?? null" :region-gss="sampleRegion" />
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { Search } from 'lucide-vue-next';
import { computed, ref, watch } from 'vue';
import { defaultSampleRegion, isExplorerSoc } from '~~/shared/utils/explorer';
import type { ExplorerResponse } from '~~/shared/utils/explorer';

// UK-only data on an ISR-cached route: the locale and canonical come from this country, never the
// request host (CODE_STANDARDS §2; app/middleware/domain-routing.global.ts, app/layouts/default.vue)
definePageMeta({ country: 'uk' });

const route = useRoute();
const { t } = useI18n();

// Output depends only on the path and ?soc= (Vercel ISR keys on it: nuxt.config.ts allowQuery)
const soc = computed((): string | null =>
  isExplorerSoc(route.query.soc) ? route.query.soc : null
);

const { data, error } = await useFetch<ExplorerResponse>('/api/explorer/regions', {
  query: computed(() => (soc.value ? { soc: soc.value } : {})),
  key: computed(() => `explorer-${soc.value ?? 'all'}`)
});

const nationalMedian = computed((): number | null => {
  if (!data.value) {
    return null;
  }
  return data.value.mode === 'role' ? data.value.national.median : data.value.nationalMedian;
});

const sampleRegion = ref<string | null>(null);
watch(
  data,
  (response) => {
    sampleRegion.value = response?.mode === 'role' ? defaultSampleRegion(response) : null;
  },
  { immediate: true }
);

// Role picker: the UK job-title index maps each label to its SOC code
const roleInput = ref('');
const { fetching, titleOptions, labelToIdMap, fetchTitles } = useJobAutocomplete(
  ref('UK'),
  ref(''),
  roleInput
);
watch(roleInput, (label) => {
  const id = labelToIdMap.value[label];
  const code = id === undefined ? null : String(id);
  if (isExplorerSoc(code) && code !== soc.value) {
    navigateTo({ path: '/explorer', query: { soc: code } });
  }
});

// "Show all roles" (or Back) drops the soc: clear the picker so the same role can be picked again
watch(soc, (code) => {
  if (!code) {
    roleInput.value = '';
  }
});

const formatPay = (value: number): string =>
  new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency: 'GBP',
    maximumFractionDigits: 0
  }).format(value);

useSeoMeta({
  title: t('explorer.meta.title'),
  description: t('explorer.meta.description'),
  ogTitle: t('explorer.meta.title'),
  ogDescription: t('explorer.meta.description')
});
</script>
