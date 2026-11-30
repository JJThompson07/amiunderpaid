<template>
  <div class="p-5 border rounded-2xl border-amber-200 bg-amber-50" data-testid="verify-email">
    <h2 class="font-bold text-amber-900">{{ $t('developers.verify.title') }}</h2>
    <p class="mt-1 text-sm text-amber-800">
      {{ $t('developers.verify.body', { email: user?.email ?? '' }) }}
    </p>
    <p v-if="notice" class="mt-2 text-sm font-semibold text-amber-900" role="status">
      {{ notice }}
    </p>
    <div class="flex flex-wrap gap-3 mt-4">
      <button
        type="button"
        :disabled="busy"
        class="px-4 py-2 text-sm font-bold text-white rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-50"
        @click="check">
        {{ $t('developers.verify.check') }}
      </button>
      <button
        type="button"
        :disabled="busy"
        class="px-4 py-2 text-sm font-bold rounded-lg text-amber-800 hover:bg-amber-100 disabled:opacity-50"
        @click="resend">
        {{ $t('developers.verify.resend') }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
const emit = defineEmits<{ (e: 'verified'): void }>();

const { t } = useI18n();
const { errorMessage, refreshVerification, resendVerification, user } = useDeveloperAccount();
const busy = ref(false);
const notice = ref('');

const run = async (action: () => Promise<void>): Promise<void> => {
  busy.value = true;
  notice.value = '';
  try {
    await action();
  } catch (error) {
    notice.value = errorMessage(error);
  } finally {
    busy.value = false;
  }
};

const check = (): Promise<void> =>
  run(async () => {
    if (await refreshVerification()) {
      emit('verified');
    } else {
      notice.value = t('developers.verify.not-yet');
    }
  });

const resend = (): Promise<void> =>
  run(async () => {
    await resendVerification();
    notice.value = t('developers.verify.resent');
  });
</script>
