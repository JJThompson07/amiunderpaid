<template>
  <article :id="operation.id" class="py-10 border-t border-slate-200 scroll-mt-24">
    <h3 class="flex flex-wrap items-center gap-3 font-mono text-lg">
      <span class="px-2 py-0.5 text-xs font-bold text-white rounded bg-primary-600">
        {{ operation.method }}
      </span>
      <span class="text-slate-900 break-all">{{ operation.path }}</span>
    </h3>
    <p class="mt-2 font-semibold text-slate-800">{{ operation.summary }}</p>
    <p class="mt-1 text-sm leading-relaxed text-slate-600">{{ operation.description }}</p>

    <template v-if="operation.parameters.length">
      <h4 class="mt-6 text-sm font-bold tracking-wider uppercase text-slate-500">
        {{ $t('developers.docs.parameters') }}
      </h4>
      <div class="mt-2 overflow-x-auto border rounded-xl border-slate-200">
        <table class="w-full text-sm text-left">
          <thead class="text-xs uppercase text-white bg-primary-700">
            <tr>
              <th scope="col" class="px-3 py-2">{{ $t('developers.docs.parameter') }}</th>
              <th scope="col" class="px-3 py-2">{{ $t('developers.docs.in') }}</th>
              <th scope="col" class="px-3 py-2">{{ $t('developers.docs.description') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="parameter in operation.parameters"
              :key="parameter.name"
              class="border-t border-slate-100 align-top odd:bg-white even:bg-slate-50 hover:bg-primary-50">
              <td class="px-3 py-2 font-mono whitespace-nowrap">
                {{ parameter.name }}
                <span v-if="parameter.required" class="block text-xs text-red-600 font-sans">
                  {{ $t('developers.docs.required') }}
                </span>
              </td>
              <td class="px-3 py-2 text-slate-600">{{ parameter.in }}</td>
              <td class="px-3 py-2">
                <code class="text-xs text-slate-600">{{ parameter.type }}</code>
                <p class="text-slate-700">{{ parameter.description }}</p>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>

    <h4 class="mt-6 text-sm font-bold tracking-wider uppercase text-slate-500">
      {{ $t('developers.docs.example-request') }}
    </h4>
    <pre
      class="p-4 mt-2 overflow-x-auto text-xs text-slate-100 rounded-xl bg-slate-900"><code>{{ operation.exampleRequest }}</code></pre>

    <h4 class="mt-6 text-sm font-bold tracking-wider uppercase text-slate-500">
      {{ $t('developers.docs.responses') }}
    </h4>
    <div class="mt-2 overflow-x-auto border rounded-xl border-slate-200">
      <table class="w-full text-sm text-left">
        <thead class="text-xs uppercase text-white bg-primary-700">
          <tr>
            <th scope="col" class="px-3 py-2">{{ $t('developers.docs.status') }}</th>
            <th scope="col" class="px-3 py-2">{{ $t('developers.docs.meaning') }}</th>
            <th scope="col" class="px-3 py-2">{{ $t('developers.docs.error-codes') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="response in operation.responses"
            :key="response.status"
            class="border-t border-slate-100 align-top odd:bg-white even:bg-slate-50 hover:bg-primary-50"
            data-testid="response-status">
            <td class="px-3 py-2 font-mono font-bold">{{ response.status }}</td>
            <td class="px-3 py-2 text-slate-700">{{ response.description }}</td>
            <td class="px-3 py-2">
              <code v-for="code in response.codes" :key="code" class="block text-xs text-slate-600">
                {{ code }}
              </code>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <template v-if="operation.fields.length">
      <h4 class="mt-6 text-sm font-bold tracking-wider uppercase text-slate-500">
        {{ $t('developers.docs.fields.title') }}
      </h4>
      <p class="mt-1 text-sm text-slate-600">{{ $t('developers.docs.fields.intro') }}</p>
      <DeveloperResponseFields :fields="operation.fields" class="mt-2" />
    </template>

    <template v-if="operation.exampleResponse">
      <h4 class="mt-6 text-sm font-bold tracking-wider uppercase text-slate-500">
        {{ $t('developers.docs.example-response') }}
      </h4>
      <pre
        class="p-4 mt-2 overflow-x-auto text-xs text-slate-100 rounded-xl bg-slate-900 max-h-96"><code>{{ operation.exampleResponse }}</code></pre>
    </template>
  </article>
</template>

<script setup lang="ts">
import type { PropType } from 'vue';
import type { DocOperation } from '~~/shared/utils/openapiDoc';

defineProps({
  operation: { type: Object as PropType<DocOperation>, required: true }
});
</script>
