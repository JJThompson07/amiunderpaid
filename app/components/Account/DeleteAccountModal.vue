<template>
  <div
    class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm"
    role="dialog"
    aria-modal="true"
    aria-labelledby="delete-account-title"
    tabindex="-1"
    data-testid="delete-account-modal"
    @keydown.esc="cancel">
    <form
      class="w-full max-w-md p-6 space-y-4 bg-white shadow-2xl rounded-3xl"
      novalidate
      @submit.prevent="confirm">
      <h2 id="delete-account-title" class="text-xl font-black text-slate-900">
        {{ $t('account.delete.modal-title') }}
      </h2>
      <p class="text-sm text-slate-600">{{ $t('account.delete.warning') }}</p>
      <!-- remaining credits go with the account and can't be refunded (openspec credits) -->
      <p
        v-if="balance"
        class="p-3 text-sm font-bold border rounded-xl text-red-700 border-red-200 bg-red-50"
        data-testid="delete-account-credits">
        {{ $t('account.delete.credits-warning', { count: balance }, balance) }}
      </p>
      <p
        class="p-3 text-xs font-semibold border rounded-xl text-amber-800 border-amber-200 bg-amber-50">
        {{ $t('account.delete.shared-login') }}
      </p>
      <label class="block">
        <span class="text-xs font-bold tracking-wider uppercase text-slate-500">
          {{ $t('account.delete.password') }}
        </span>
        <input
          ref="passwordInput"
          v-model="password"
          type="password"
          autocomplete="current-password"
          data-testid="delete-account-password"
          class="w-full px-4 py-3 mt-1 text-sm border outline-none rounded-xl border-slate-200 focus:border-red-500 focus:ring-2 focus:ring-red-100" />
      </label>
      <p
        v-if="error"
        role="alert"
        class="p-3 text-sm font-bold text-red-600 border border-red-100 rounded-xl bg-red-50"
        data-testid="delete-account-error">
        {{ error }}
      </p>
      <div class="flex flex-wrap justify-end gap-3">
        <button
          type="button"
          class="px-4 py-2 text-sm font-bold rounded-lg text-slate-600 hover:bg-slate-100"
          :disabled="busy"
          @click="cancel">
          {{ $t('account.delete.cancel') }}
        </button>
        <button
          type="submit"
          class="px-4 py-2 text-sm font-bold text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-50"
          :disabled="busy"
          data-testid="delete-account-confirm">
          {{ busy ? $t('account.delete.working') : $t('account.delete.confirm') }}
        </button>
      </div>
    </form>
  </div>
</template>

<script setup lang="ts">
// Deleting the consumer account (openspec consumer-profile): the password is entered again, as the
// server only deletes for a sign-in from the last five minutes.
const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'deleted', result: { authDeleted: boolean }): void;
}>();

const { deleteAccount, errorMessage } = useConsumerAccount();
// loaded by the settings page; nothing shows until it is, or with no credits
const { balance } = useConsumerCredits();
const password = ref('');
const busy = ref(false);
const error = ref('');
const passwordInput = ref<HTMLInputElement | null>(null);

// the password is the only thing to do here, so start there. tabindex="-1" on the dialog keeps
// Escape working after a click on its text moves focus off the input
onMounted(() => passwordInput.value?.focus());

const cancel = (): void => {
  if (!busy.value) {
    emit('close');
  }
};

const confirm = async (): Promise<void> => {
  if (busy.value) {
    return;
  }
  busy.value = true;
  error.value = '';
  try {
    const result = await deleteAccount(password.value);
    password.value = '';
    emit('deleted', result);
  } catch (caught) {
    error.value = errorMessage(caught);
  } finally {
    busy.value = false;
  }
};
</script>
