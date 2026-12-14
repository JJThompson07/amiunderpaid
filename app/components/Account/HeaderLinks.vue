<template>
  <ClientOnly>
    <div
      v-if="show"
      :class="mobile ? 'flex flex-col w-full gap-3' : 'flex items-center gap-3'"
      data-testid="consumer-header-links">
      <template v-if="user">
        <NuxtLink to="/account" :class="linkClass" data-testid="header-my-account" @click="close">
          {{ $t('navbar.my-account') }}
        </NuxtLink>
        <button type="button" :class="linkClass" data-testid="header-sign-out" @click="leave">
          {{ $t('navbar.sign-out') }}
        </button>
      </template>
      <template v-else>
        <NuxtLink to="/account/login" :class="linkClass" data-testid="header-log-in" @click="close">
          {{ $t('navbar.log-in') }}
        </NuxtLink>
        <NuxtLink
          to="/account/signup"
          :class="primaryClass"
          data-testid="header-sign-up"
          @click="close">
          {{ $t('navbar.sign-up') }}
        </NuxtLink>
      </template>
    </div>
  </ClientOnly>
</template>

<script setup lang="ts">
import { useCurrentUser } from 'vuefire';

// The consumer Log in / Sign up / My account links (openspec consumer-profile, design D3): after
// hydration only, since sign-in state is per visitor and the header sits on cached pages. UK only,
// read from the locale (set from the route on cached pages), never the host.
const props = defineProps<{ mobile?: boolean }>();
const emit = defineEmits<{ (e: 'close'): void }>();

const user = useCurrentUser();
const { locale, t } = useI18n();
const { isAdmin, isRoleLoading } = useUserRole();
const { errorMessage, signOut } = useConsumerAccount();
const { showToast } = useSystemToast();
const enabled = useRuntimeConfig().public.consumerAccountsEnabled === true;

const show = computed(
  () => enabled && locale.value !== 'en-US' && !isAdmin.value && !isRoleLoading.value
);

const linkClass = computed(() =>
  props.mobile
    ? 'shadow-md w-full p-4 rounded-lg bg-white text-center font-bold text-slate-700'
    : 'text-sm font-bold text-slate-600 hover:text-primary-600 whitespace-nowrap'
);
const primaryClass = computed(() =>
  props.mobile
    ? 'shadow-md w-full p-4 rounded-lg bg-primary-600 text-center font-bold text-white'
    : 'px-3 py-1.5 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700 whitespace-nowrap'
);

const close = (): void => emit('close');

const leave = async (): Promise<void> => {
  close();
  try {
    await signOut();
    await navigateTo('/');
  } catch (caught) {
    showToast(t('navbar.sign-out'), errorMessage(caught), 'error');
  }
};
</script>
