<template>
  <ModalGeneric
    :model-value="modelValue"
    :title="$t('account.cv.how-it-works-modal.title')"
    data-testid="cv-how-it-works-modal"
    @update:model-value="$emit('update:modelValue', $event)">
    <ol class="p-6 space-y-3 text-sm list-decimal list-inside text-slate-700">
      <li v-for="item in ITEMS" :key="item">
        {{ $t(`account.cv.how-it-works-modal.body.${item}`) }}
      </li>
    </ol>
  </ModalGeneric>
</template>

<script setup lang="ts">
// The "How this works" explainer behind the CV upload notice (openspec cv-upload).
defineProps({
  modelValue: {
    type: Boolean,
    default: false
  }
});
defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
}>();

const ITEMS = ['1', '2', '3', '4', '5'] as const;
</script>
