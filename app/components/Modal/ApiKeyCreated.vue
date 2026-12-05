<template>
  <ModalGeneric
    :model-value="modelValue"
    :title="$t('developers.key-created.title')"
    @update:model-value="$emit('update:modelValue', $event)">
    <div class="p-6 space-y-4">
      <p class="text-sm text-slate-600">{{ $t('developers.key-created.body') }}</p>
      <div class="flex items-stretch gap-2">
        <code
          class="flex-1 p-3 overflow-x-auto font-mono text-sm break-all border rounded-xl select-all bg-slate-50 border-slate-200"
          data-testid="created-key">
          {{ apiKey }}
        </code>
        <button
          type="button"
          class="px-4 text-sm font-bold text-white rounded-xl bg-primary-600 hover:bg-primary-700"
          @click="copy">
          {{ copied ? $t('developers.key-created.copied') : $t('developers.key-created.copy') }}
        </button>
      </div>
      <p class="text-xs text-slate-500">{{ $t('developers.key-created.never-browser') }}</p>
    </div>
    <template #footer>
      <button
        type="button"
        class="px-4 py-2 text-sm font-bold text-white rounded-lg bg-slate-800 hover:bg-slate-900"
        @click="$emit('update:modelValue', false)">
        {{ $t('developers.key-created.done') }}
      </button>
    </template>
  </ModalGeneric>
</template>

<script setup lang="ts">
const props = defineProps({
  modelValue: { type: Boolean, default: false },
  apiKey: { type: String, default: '' }
});
defineEmits<{ (e: 'update:modelValue', value: boolean): void }>();

const { t } = useI18n();
const { showToast } = useSystemToast();
const copied = ref(false);

watch(
  () => props.apiKey,
  () => {
    copied.value = false;
  }
);

const copy = async (): Promise<void> => {
  try {
    await navigator.clipboard.writeText(props.apiKey);
    copied.value = true;
  } catch {
    showToast(t('developers.toast.error'), t('developers.toast.copy-failed'), 'error');
  }
};
</script>
