<template>
  <div
    class="flex flex-col gap-4 p-5 bg-slate-900 rounded-2xl text-slate-100"
    data-testid="explorer-api-sample">
    <div>
      <h2 class="text-lg font-black text-white">{{ $t('explorer.api.title') }}</h2>
      <p class="mt-1 text-sm text-slate-300">{{ $t('explorer.api.body') }}</p>
    </div>

    <template v-if="sample">
      <p class="text-xs text-slate-400">
        {{ $t('explorer.api.illustrative', { region: regionName }) }}
      </p>
      <code class="block px-3 py-2 text-xs break-all rounded-lg bg-slate-800 text-primary-300">
        GET {{ sample.url }}
      </code>
      <pre
        class="overflow-auto max-h-96 px-3 py-2 text-xs rounded-lg bg-slate-800 text-slate-200"
        >{{ json }}</pre>
    </template>
    <p v-else class="text-sm text-slate-400">{{ $t('explorer.api.pick-role') }}</p>

    <a
      :href="PLAYGROUND_URL"
      rel="noopener"
      class="self-start px-4 py-2 text-sm font-bold rounded-full bg-primary-500 text-white hover:bg-primary-600 transition-colors"
      data-testid="explorer-try-live">
      {{ $t('explorer.api.cta') }}
    </a>
  </div>
</template>

<script setup lang="ts">
import { benchmarkMyRoleUrl } from '~~/shared/utils/crossBrand';
import { buildBenchmarkSample } from '~~/shared/utils/explorer';
import type { ExplorerResponse } from '~~/shared/utils/explorer';

const props = defineProps<{
  response: ExplorerResponse | null;
  regionGss: string | null;
}>();

// This panel is /explorer's "use this data in your product" CTA (cross-brand-cta spec)
const PLAYGROUND_URL = benchmarkMyRoleUrl('explorer', '/playground', import.meta.dev);

// Built from the explorer's own data: no API call, no key
const sample = computed(() =>
  props.response?.mode === 'role' && props.regionGss
    ? buildBenchmarkSample(props.response, props.regionGss)
    : null
);
const regionName = computed(() =>
  props.response?.mode === 'role'
    ? (props.response.regions.find((region) => region.gss === props.regionGss)?.name ?? '')
    : ''
);
const json = computed(() => (sample.value ? JSON.stringify(sample.value.body, null, 2) : ''));
</script>
