<template>
  <!-- focusable so keyboard users can scroll it (axe scrollable-region-focusable) -->
  <div
    tabindex="0"
    role="region"
    :aria-label="$t('developers.docs.fields.title')"
    class="overflow-auto border rounded-xl border-slate-200 max-h-112 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500">
    <table class="w-full text-sm text-left">
      <thead class="sticky top-0 text-xs uppercase text-white bg-primary-700">
        <tr>
          <th scope="col" class="px-3 py-2">{{ $t('developers.docs.fields.field') }}</th>
          <th scope="col" class="px-3 py-2">{{ $t('developers.docs.fields.type') }}</th>
          <th scope="col" class="px-3 py-2">{{ $t('developers.docs.description') }}</th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="field in fields"
          :key="field.name"
          class="border-t border-slate-100 align-top odd:bg-white even:bg-slate-50 hover:bg-primary-50"
          data-testid="response-field">
          <td class="px-3 py-2 font-mono text-xs break-all text-slate-900">{{ field.name }}</td>
          <td class="px-3 py-2">
            <code class="text-xs text-slate-600">{{ field.type }}</code>
          </td>
          <td class="px-3 py-2 text-slate-700">{{ field.description }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<script setup lang="ts">
import type { PropType } from 'vue';
import type { DocField } from '~~/shared/utils/openapiDoc';

defineProps({
  fields: { type: Array as PropType<DocField[]>, required: true }
});
</script>
