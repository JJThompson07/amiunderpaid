<template>
  <div class="max-w-5xl px-4 py-12 mx-auto">
    <h1 class="text-3xl font-black text-slate-900">{{ $t('developers.playground.title') }}</h1>
    <p class="mt-2 text-slate-600">{{ $t('developers.playground.subtitle') }}</p>

    <DeveloperVerifyEmail v-if="!verified" class="mt-8" @verified="verified = true" />

    <div v-else class="grid gap-8 mt-8 lg:grid-cols-2">
      <form class="space-y-4" @submit.prevent="run">
        <label class="block">
          <span :class="LABEL">{{ $t('developers.playground.endpoint') }}</span>
          <select v-model="endpoint" :class="FIELD">
            <option v-for="option in ENDPOINTS" :key="option" :value="option">
              {{ $t(`developers.playground.endpoints.${option}`) }}
            </option>
          </select>
        </label>

        <template v-for="field in FIELDS[endpoint]" :key="`${endpoint}-${field}`">
          <label v-if="field === 'strict'" class="flex items-center gap-2 text-sm">
            <input v-model="strict" type="checkbox" class="w-4 h-4" />
            {{ $t('developers.playground.fields.strict') }}
          </label>
          <label v-else-if="field === 'tax_region'" class="block">
            <span :class="LABEL">{{ $t('developers.playground.fields.tax_region') }}</span>
            <select v-model="values.tax_region" :class="FIELD">
              <option value="">{{ $t('developers.playground.fields.default') }}</option>
              <option value="ruk">{{ $t('developers.playground.tax-regions.ruk') }}</option>
              <option value="scotland">
                {{ $t('developers.playground.tax-regions.scotland') }}
              </option>
            </select>
          </label>
          <label v-else-if="field === 'pension_method'" class="block">
            <span :class="LABEL">{{ $t('developers.playground.fields.pension_method') }}</span>
            <select v-model="values.pension_method" :class="FIELD">
              <option value="">{{ $t('developers.playground.pension-methods.default') }}</option>
              <option value="net_pay">
                {{ $t('developers.playground.pension-methods.net_pay') }}
              </option>
              <option value="relief_at_source">
                {{ $t('developers.playground.pension-methods.relief_at_source') }}
              </option>
            </select>
          </label>
          <label v-else class="block">
            <span :class="LABEL">{{ $t(`developers.playground.fields.${field}`) }}</span>
            <input
              v-model="values[field]"
              :inputmode="INPUT_MODES[field]"
              :placeholder="$t(`developers.playground.placeholders.${field}`)"
              :class="FIELD" />
          </label>
        </template>

        <button
          type="submit"
          :disabled="running"
          class="w-full px-4 py-3 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700 disabled:opacity-50 disabled:cursor-wait">
          {{ running ? $t('developers.playground.running') : $t('developers.playground.run') }}
        </button>
      </form>

      <section>
        <h2 class="text-sm font-bold tracking-wider uppercase text-slate-500">
          {{ $t('developers.playground.response') }}
        </h2>
        <pre
          class="p-4 mt-2 overflow-auto text-xs text-slate-100 rounded-xl bg-slate-900 min-h-64 max-h-160"
          data-testid="playground-response"><code>{{ response || $t('developers.playground.empty') }}</code></pre>

        <h2 class="mt-8 text-sm font-bold tracking-wider uppercase text-slate-500">
          {{ $t('developers.docs.fields.title') }}
        </h2>
        <p class="mt-1 text-sm text-slate-600">{{ $t('developers.playground.fields-intro') }}</p>
        <DeveloperResponseFields :fields="fields" class="mt-2" />
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import openapi from '~~/public/benchmarkmyrole-openapi.json';
import { flattenOperations } from '~~/shared/utils/openapiDoc';
import type { PlaygroundEndpoint } from '~/composables/useDeveloperAccount';

definePageMeta({ layout: 'developer', middleware: ['developer'] });
const { t } = useI18n();
useHead({ title: () => t('developers.meta.pages.playground') });

type Field =
  | 'role'
  | 'soc'
  | 'location'
  | 'salary'
  | 'student_loan'
  | 'tax_region'
  | 'pension'
  | 'pension_method'
  | 'strict'
  | 'q';

const ENDPOINTS: PlaygroundEndpoint[] = ['benchmark', 'roles/search', 'geo/economics'];
const FIELDS: Record<PlaygroundEndpoint, Field[]> = {
  benchmark: [
    'role',
    'soc',
    'location',
    'salary',
    'student_loan',
    'tax_region',
    'pension',
    'pension_method',
    'strict'
  ],
  'roles/search': ['q'],
  'geo/economics': ['location']
};
const INPUT_MODES: Partial<Record<Field, 'numeric' | 'decimal'>> = {
  salary: 'numeric',
  pension: 'decimal'
};
// Each endpoint's operation in the OpenAPI document, for its field key
const OPERATION_PATHS: Record<PlaygroundEndpoint, string> = {
  benchmark: '/v1/benchmark',
  'roles/search': '/v1/roles/search',
  'geo/economics': '/v1/geo/{location}/economics'
};
const operations = flattenOperations(openapi as unknown as Record<string, unknown>);
const LABEL = 'text-xs font-bold tracking-wider uppercase text-slate-500';
const FIELD = 'w-full px-3 py-2 mt-1 text-sm bg-white border rounded-lg border-slate-200';

const { errorMessage, runPlayground, user } = useDeveloperAccount();
const verified = ref(user.value?.emailVerified === true);
const endpoint = ref<PlaygroundEndpoint>('benchmark');
// The selects' "default" options have value '': starting undefined would match no option and show
// a blank select. params() still drops the empty values.
const values = reactive<Record<string, string>>({ tax_region: '', pension_method: '' });
const strict = ref(false);
const running = ref(false);
const response = ref('');
const fields = computed(
  () =>
    operations.find((operation) => operation.path === OPERATION_PATHS[endpoint.value])?.fields ?? []
);

// Only this endpoint's non-empty fields, as the query string would carry them
const params = (): Record<string, string> => {
  const entries = FIELDS[endpoint.value]
    .filter((field) => field !== 'strict')
    .map((field) => [field, (values[field] ?? '').trim()] as const)
    .filter(([, value]) => value !== '');
  return Object.fromEntries(
    endpoint.value === 'benchmark' && strict.value ? [...entries, ['strict', 'true']] : entries
  );
};

const run = async (): Promise<void> => {
  running.value = true;
  try {
    response.value = JSON.stringify(await runPlayground(endpoint.value, params()), null, 2);
  } catch (error) {
    // The v1 error envelope comes back as the body of a non-2xx response
    const body = (error as { data?: unknown }).data;
    response.value =
      body && typeof body === 'object' && 'error' in body
        ? JSON.stringify(body, null, 2)
        : errorMessage(error);
  } finally {
    running.value = false;
  }
};
</script>
