<template>
  <ModalGeneric
    :model-value="modelValue"
    :title="$t('account.forgot-password.title')"
    @update:model-value="$emit('update:modelValue', $event)">
    <div class="p-6">
      <p class="text-sm text-slate-500 mb-6">
        {{ $t('account.forgot-password.description') }}
      </p>
      <p
        v-if="note"
        class="p-3 mb-6 text-xs font-semibold border rounded-xl text-amber-800 border-amber-200 bg-amber-50"
        data-testid="forgot-password-note">
        {{ note }}
      </p>

      <AmIInputGeneric
        v-model="resetEmail"
        :label="$t('account.forgot-password.email-label')"
        :placeholder="$t('account.forgot-password.email-placeholder')"
        :icon="Mail"
        @keyup.enter="submitPasswordReset" />
    </div>

    <template #footer>
      <div class="flex items-center gap-3 w-full justify-end">
        <button
          type="button"
          class="text-sm font-bold text-slate-500 hover:text-slate-700 px-4 py-2 cursor-pointer transition-colors"
          @click="$emit('update:modelValue', false)">
          {{ $t('common.cancel') }}
        </button>

        <AmIButton
          :title="$t('account.forgot-password.action.send-link')"
          :loading="resetLoading"
          :disabled="resetLoading"
          class="py-2! px-5! text-sm shadow-none"
          @click="submitPasswordReset">
          <span class="flex items-center gap-2">
            <span
              v-if="resetLoading"
              class="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            <span>{{ $t('account.forgot-password.action.send-link') }}</span>
          </span>
        </AmIButton>
      </div>
    </template>
  </ModalGeneric>
</template>

<script setup lang="ts">
import { Mail } from 'lucide-vue-next';
import { ADMIN_RESET_ENDPOINT } from '~/composables/useAuth';

const props = defineProps({
  modelValue: {
    type: Boolean,
    default: false
  },
  initialEmail: {
    type: String,
    default: ''
  },
  // the server endpoint that sends the reset email: the admin login's by default
  endpoint: {
    type: String,
    default: ADMIN_RESET_ENDPOINT
  },
  // a notice shown above the email field (the consumer login's shared-password notice)
  note: {
    type: String,
    default: ''
  }
});

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
}>();

const { error: resetError, resetPassword } = useAuth();
const { showToast } = useSystemToast();
const { t } = useI18n();

const resetEmail = ref('');
const resetLoading = ref(false);

// Reset the modal state every time it opens
watch(
  () => props.modelValue,
  (isOpen) => {
    if (isOpen) {
      resetEmail.value = props.initialEmail;
      resetLoading.value = false;
    }
  }
);

const submitPasswordReset = async (): Promise<void> => {
  // Enter in the field can submit again while the button is disabled
  if (resetLoading.value) {
    return;
  }
  if (!resetEmail.value) {
    showToast(
      t('account.forgot-password.email-required.title'),
      t('account.forgot-password.email-required.message'),
      'error'
    );
    return;
  }

  resetLoading.value = true;

  const success = await resetPassword(resetEmail.value, props.endpoint);

  if (success) {
    // Show the success toast and automatically close the modal
    showToast(
      t('account.forgot-password.success.title'),
      t('account.forgot-password.success.message', { email: resetEmail.value }),
      'success'
    );
    emit('update:modelValue', false);
  } else {
    showToast(
      t('account.forgot-password.reset-failed.title'),
      // the server's reason (a bad address, too many tries, an outage) when there is one
      resetError.value || t('account.forgot-password.reset-failed.message'),
      'error'
    );
  }

  resetLoading.value = false;
};
</script>
