<template>
  <!-- The account side menu (openspec account-navigation): the five groups, Settings and Sign out,
       from app/helpers/accountNav.ts. From 900px it's a column beside the page; narrower, a menu
       button opens the same card in a panel from the left that keeps focus until it closes. -->
  <div class="min-[900px]:self-start">
    <button
      v-if="!wide"
      ref="menuButton"
      type="button"
      class="inline-flex items-center gap-2 px-4 text-sm font-bold bg-white border shadow-sm min-h-11 rounded-xl border-slate-200 text-slate-700 hover:bg-slate-50"
      :aria-expanded="open ? 'true' : 'false'"
      :aria-controls="open ? 'account-side-menu' : undefined"
      data-testid="account-menu-button"
      @click="openMenu">
      <MenuIcon class="w-5 h-5" aria-hidden="true" />
      {{ $t('account.nav.menu-button') }}
    </button>

    <div
      v-if="wide || open"
      ref="layer"
      :class="wide ? '' : 'fixed inset-0 z-[90] flex bg-slate-900/50'"
      data-testid="account-side-menu-layer"
      @click.self="close()"
      @keydown="onKeydown">
      <div
        id="account-side-menu"
        :tabindex="wide ? undefined : -1"
        :role="wide ? undefined : 'dialog'"
        :aria-modal="wide ? undefined : 'true'"
        :aria-label="wide ? undefined : $t('account.nav.menu-label')"
        :class="
          wide
            ? ''
            : 'flex flex-col w-72 max-w-[85vw] h-full gap-3 p-3 overflow-y-auto shadow-2xl outline-none bg-secondary-100 animate-in slide-in-from-left motion-reduce:animate-none'
        "
        data-testid="account-side-menu">
        <!-- tabindex -1: a tap on plain text in the panel keeps focus in it, so Escape and Tab
             still reach onKeydown (focus would otherwise fall to the page's body) -->
        <button
          v-if="!wide"
          ref="closeButton"
          type="button"
          class="grid self-end bg-white min-w-11 min-h-11 rounded-xl place-items-center text-slate-700 hover:bg-slate-50"
          :aria-label="$t('account.nav.menu-close')"
          data-testid="account-menu-close"
          @click="close()">
          <XIcon class="w-5 h-5" aria-hidden="true" />
        </button>

        <nav
          :aria-label="$t('account.nav.menu-label')"
          class="flex flex-col gap-4 px-3 py-5 bg-white border shadow-sm rounded-3xl border-slate-200">
          <!-- who's signed in and their balance: both already loaded for the header -->
          <div class="flex items-center gap-2.5 px-2" data-testid="account-nav-summary">
            <span
              class="grid text-base font-black text-white w-9 h-9 shrink-0 rounded-xl place-items-center bg-primary-700"
              aria-hidden="true">
              {{ initial }}
            </span>
            <span class="flex flex-col min-w-0">
              <b v-if="name" class="text-sm truncate text-slate-900" data-testid="account-nav-name">
                {{ name }}
              </b>
              <NuxtLink
                v-if="balance !== null"
                to="/account/credits"
                aria-current="false"
                class="inline-flex items-center text-xs font-bold min-h-11 text-primary-700 hover:text-primary-800"
                data-testid="account-nav-balance"
                @click="close(false)">
                {{ $t('account.nav.credits-balance', { count: balance }, balance) }}
              </NuxtLink>
            </span>
          </div>

          <div v-for="group in groups" :key="group.id" class="flex flex-col gap-0.5">
            <!-- Home needs no heading: the dashboard is the menu's own top -->
            <span
              v-if="group.id !== 'home'"
              class="px-2.5 pb-1 text-[11px] font-extrabold tracking-wider uppercase text-slate-600">
              {{ $t(group.labelKey) }}
            </span>
            <NuxtLink
              v-for="entry in group.items"
              :key="entry.id"
              :to="entry.to"
              :class="itemClass(entry.id)"
              :aria-current="entry.id === activeId ? 'page' : undefined"
              :data-testid="`account-nav-${entry.id}`"
              @click="close(false)">
              <component
                :is="ICONS[entry.id]"
                class="w-[18px] h-[18px] shrink-0"
                aria-hidden="true" />
              <span>{{ $t(entry.labelKey) }}</span>
            </NuxtLink>
          </div>

          <div class="flex flex-col gap-0.5 pt-3 border-t border-slate-200">
            <NuxtLink
              :to="ACCOUNT_NAV_SETTINGS.to"
              :class="itemClass('settings')"
              :aria-current="activeId === 'settings' ? 'page' : undefined"
              data-testid="account-nav-settings"
              @click="close(false)">
              <SettingsIcon class="w-[18px] h-[18px] shrink-0" aria-hidden="true" />
              <span>{{ $t(ACCOUNT_NAV_SETTINGS.labelKey) }}</span>
            </NuxtLink>
            <button
              type="button"
              :class="itemClass(null)"
              data-testid="account-nav-sign-out"
              @click="leave">
              <LogOutIcon class="w-[18px] h-[18px] shrink-0" aria-hidden="true" />
              <span>{{ $t('account.nav.sign-out') }}</span>
            </button>
          </div>
        </nav>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  BanknoteIcon,
  CoinsIcon,
  CompassIcon,
  FileChartColumnIcon,
  FileTextIcon,
  HouseIcon,
  LogOutIcon,
  MenuIcon,
  RouteIcon,
  SettingsIcon,
  TrendingUpIcon,
  TrophyIcon,
  UserIcon,
  XIcon
} from 'lucide-vue-next';
import type { Component } from 'vue';
import { useCurrentUser } from 'vuefire';
import type { AccountNavId } from '~/helpers/accountNav';
import {
  ACCOUNT_NAV_SETTINGS,
  resolveActiveAccountNavId,
  visibleAccountNavGroups
} from '~/helpers/accountNav';
import { wrapFocus } from '~/helpers/focusTrap';
import { usAccountsActive } from '~~/shared/utils/usAccounts';

const ICONS: Record<AccountNavId, Component> = {
  dashboard: HouseIcon,
  profile: UserIcon,
  cvs: FileTextIcon,
  score: TrophyIcon,
  living: BanknoteIcon,
  regions: CompassIcon,
  paths: RouteIcon,
  progress: TrendingUpIcon,
  reports: FileChartColumnIcon,
  credits: CoinsIcon,
  settings: SettingsIcon
};

const { t } = useI18n();
const route = useRoute();
const user = useCurrentUser();
const { errorMessage, profile, signOut } = useConsumerAccount();
const { showToast } = useSystemToast();
const usAccountsOn = usAccountsActive(useRuntimeConfig().public);

// the pages US accounts keep back while they're off, by the profile a page already loaded; none
// loaded yet (a page that doesn't need it), everything shows and each page gates itself
const groups = computed(() => visibleAccountNavGroups(profile.value, usAccountsOn));
const activeId = computed(() => resolveActiveAccountNavId(route.path));

const name = computed(() => profile.value?.displayName ?? user.value?.displayName ?? null);
const initial = computed(() => name.value?.trim().charAt(0).toUpperCase() || '·');

// the header's credits pill loads the balance too: one request between them, shared in state
const { balance, loadCredits } = useConsumerCredits();
watch(
  (): string | undefined => user.value?.uid,
  (uid): void => {
    if (import.meta.client && uid) {
      // no balance rather than an error: the credits page says what went wrong
      loadCredits().catch(() => undefined);
    }
  },
  { immediate: true }
);

const itemClass = (id: AccountNavId | null): string =>
  [
    'flex items-center gap-2.5 w-full min-h-11 px-2.5 rounded-xl text-sm text-left',
    id !== null && id === activeId.value
      ? 'bg-primary-100 text-primary-800 font-extrabold'
      : 'text-slate-700 font-semibold hover:bg-slate-100'
  ].join(' ');

// ---- the phone panel
const wide = useMediaQuery('(min-width: 900px)');
const open = ref(false);
const layer = ref<HTMLElement | null>(null);
const menuButton = ref<HTMLButtonElement | null>(null);
const closeButton = ref<HTMLButtonElement | null>(null);

const openMenu = async (): Promise<void> => {
  open.value = true;
  document.body.style.overflow = 'hidden';
  await nextTick();
  closeButton.value?.focus();
};

/** `returnFocus` is false when a page was picked: the new page takes focus, not this button. */
const close = async (returnFocus = true): Promise<void> => {
  if (!open.value) {
    return;
  }
  open.value = false;
  document.body.style.overflow = '';
  if (returnFocus) {
    await nextTick();
    menuButton.value?.focus();
  }
};

const onKeydown = (event: KeyboardEvent): void => {
  if (wide.value || !open.value) {
    return;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    void close();
    return;
  }
  if (layer.value) {
    wrapFocus(event, layer.value);
  }
};

// widened past 900px with the panel open: the column takes over
watch(wide, (isWide) => {
  if (isWide) {
    void close(false);
  }
});
watch(
  () => route.fullPath,
  () => close(false)
);
onBeforeUnmount(() => {
  if (open.value) {
    document.body.style.overflow = '';
  }
});

const leave = async (): Promise<void> => {
  await close(false);
  try {
    await signOut();
    await navigateTo('/account/login');
  } catch (caught) {
    showToast(t('account.nav.sign-out'), errorMessage(caught), 'error');
  }
};
</script>
