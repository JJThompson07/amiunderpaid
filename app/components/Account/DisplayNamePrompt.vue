<template>
  <form
    class="p-5 border rounded-2xl border-primary-200 bg-primary-50"
    data-testid="display-name-prompt"
    novalidate
    @submit.prevent="save">
    <h2 class="font-bold text-slate-900">{{ $t('account.consumer.display-name-prompt.title') }}</h2>
    <p class="mt-1 text-sm text-slate-600">{{ $t('account.consumer.auth.display-name-note') }}</p>
    <div class="flex flex-wrap gap-3 mt-4">
      <input
        v-model="name"
        type="text"
        autocomplete="nickname"
        maxlength="60"
        :aria-label="$t('account.consumer.auth.display-name')"
        data-testid="display-name-input"
        class="flex-1 min-w-48 px-4 py-2 text-sm bg-white border outline-none rounded-xl border-slate-200 focus:border-primary-500 focus:ring-2 focus:ring-primary-100" />
      <button
        type="submit"
        :disabled="busy"
        class="px-4 py-2 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700 disabled:opacity-50">
        {{ $t('account.consumer.display-name-prompt.save') }}
      </button>
    </div>
    <p v-if="error" role="alert" class="mt-2 text-sm font-semibold text-red-600">{{ error }}</p>
  </form>
</template>

<script setup lang="ts">
const emit = defineEmits<{ (e: 'saved'): void }>();

const { errorMessage, updateDisplayName } = useConsumerAccount();
const name = ref('');
const busy = ref(false);
const error = ref('');

const save = async (): Promise<void> => {
  // Enter can submit again while the button is disabled
  if (busy.value) {
    return;
  }
  busy.value = true;
  error.value = '';
  try {
    await updateDisplayName(name.value);
    emit('saved');
  } catch (caught) {
    error.value = errorMessage(caught);
  } finally {
    busy.value = false;
  }
};
</script>
