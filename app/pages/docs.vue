<template>
  <div class="max-w-4xl px-4 py-12 mx-auto">
    <h1 class="text-3xl font-black text-slate-900">{{ $t('developers.docs.title') }}</h1>
    <p class="mt-2 text-slate-600">{{ $t('developers.docs.subtitle') }}</p>

    <dl class="grid gap-6 mt-10 md:grid-cols-2">
      <div>
        <dt class="text-sm font-bold tracking-wider uppercase text-slate-500">
          {{ $t('developers.docs.base-url') }}
        </dt>
        <dd class="mt-1 font-mono text-sm">{{ baseUrl }}</dd>
      </div>
      <div>
        <dt class="text-sm font-bold tracking-wider uppercase text-slate-500">
          {{ $t('developers.docs.auth.title') }}
        </dt>
        <dd class="mt-1 text-sm text-slate-700">
          {{ $t('developers.docs.auth.body') }}
          <code class="block mt-1 text-xs">Authorization: Bearer bmr_live_…</code>
        </dd>
      </div>
    </dl>

    <section v-for="topic in topics" :key="topic" class="mt-8">
      <h2 class="text-lg font-bold text-slate-900">{{ $t(`developers.docs.${topic}.title`) }}</h2>
      <p class="mt-1 text-sm leading-relaxed text-slate-700">
        {{ $t(`developers.docs.${topic}.body`) }}
      </p>
    </section>

    <nav class="flex flex-wrap gap-3 mt-10" :aria-label="$t('developers.docs.operations')">
      <a
        v-for="operation in operations"
        :key="operation.id"
        :href="`#${operation.id}`"
        class="px-3 py-1 font-mono text-xs bg-white border rounded-full border-slate-200 hover:border-primary-500">
        {{ operation.method }} {{ operation.path }}
      </a>
    </nav>

    <h2 class="mt-12 text-2xl font-black text-slate-900">{{ $t('developers.docs.operations') }}</h2>
    <DeveloperOpenApiOperation
      v-for="operation in operations"
      :key="operation.id"
      :operation="operation" />

    <a
      :href="openapiUrl"
      class="inline-block mt-6 text-sm font-bold text-primary-600 hover:text-primary-700">
      {{ $t('developers.docs.openapi') }}
    </a>
  </div>
</template>

<script setup lang="ts">
import openapi from '~~/public/benchmarkmyrole-openapi.json';
import { benchmarkMyRoleOrigin } from '~~/shared/utils/crossBrand';
import { flattenOperations } from '~~/shared/utils/openapiDoc';

definePageMeta({ layout: 'developer' });
const { t } = useI18n();
useHead({ title: () => t('developers.meta.pages.docs') });

const document = openapi as unknown as Record<string, unknown>;
const operations = flattenOperations(document);
const baseUrl = openapi.servers[0]?.url ?? '';
// the local API host under `pnpm dev`, so the spec link stays in the local app
const openapiUrl = `${benchmarkMyRoleOrigin(import.meta.dev, 'api')}/openapi.json`;
const topics = ['limits', 'errors', 'attribution'] as const;
</script>
