<template>
  <AccountPageShell>
    <NuxtLink
      to="/account"
      class="inline-flex items-center gap-1 text-sm font-bold text-primary-600 hover:text-primary-700">
      <ArrowLeftIcon class="w-4 h-4" />
      {{ $t('account.consumer.settings.back') }}
    </NuxtLink>
    <h1 class="text-2xl font-black md:text-3xl text-slate-900">
      {{ $t('account.consumer.settings.title') }}
    </h1>

    <AccountVerifyEmail
      v-if="user && !user.emailVerified && !verified"
      @verified="verified = true" />

    <!-- a sticky side menu beside the sections from 900px; a row of chips above them below -->
    <div class="grid items-start gap-6 min-[900px]:grid-cols-4">
      <nav
        :aria-label="$t('account.consumer.settings.nav-label')"
        class="flex gap-2 pb-1 overflow-x-auto text-sm font-bold min-[900px]:flex-col min-[900px]:sticky min-[900px]:top-24"
        data-testid="settings-nav">
        <a
          v-for="item in navItems"
          :key="item.id"
          :href="`#${item.id}`"
          class="flex items-center gap-2 px-3 py-2 rounded-xl shrink-0"
          :class="navClass(item.id)"
          :aria-current="activeSection === item.id ? 'true' : undefined"
          @click="activeSection = item.id">
          <component :is="item.icon" class="w-4 h-4" />
          {{ $t(`account.consumer.settings.nav.${item.label}`) }}
        </a>
      </nav>

      <div class="space-y-6 min-[900px]:col-span-3">
        <section
          id="account"
          class="p-6 bg-white border shadow-xl scroll-mt-24 md:p-8 rounded-3xl border-slate-200">
          <h2 class="flex items-center gap-3 text-lg font-black text-slate-900">
            <span
              class="grid w-9 h-9 rounded-xl place-items-center bg-primary-100 text-primary-700">
              <UserIcon class="w-5 h-5" />
            </span>
            {{ $t('account.consumer.settings.nav.account') }}
          </h2>
          <div class="grid gap-6 mt-5 md:grid-cols-2">
            <div>
              <h3 class="text-xs font-bold tracking-wider uppercase text-slate-500">
                {{ $t('account.consumer.settings.email') }}
              </h3>
              <p class="mt-1 text-sm text-slate-900" data-testid="settings-email">
                {{ user?.email }}
              </p>
              <p
                class="inline-flex items-center gap-1 mt-1 text-xs"
                :class="
                  user?.emailVerified || verified ? 'font-bold text-positive-700' : 'text-slate-500'
                ">
                <CheckIcon v-if="user?.emailVerified || verified" class="w-3.5 h-3.5" />
                {{
                  $t(
                    user?.emailVerified || verified
                      ? 'account.consumer.settings.verified'
                      : 'account.consumer.settings.not-verified'
                  )
                }}
              </p>
            </div>

            <form novalidate @submit.prevent="saveName">
              <label class="block">
                <span class="text-xs font-bold tracking-wider uppercase text-slate-500">
                  {{ $t('account.consumer.settings.display-name') }}
                </span>
                <span class="flex gap-2 mt-1">
                  <input
                    v-model="name"
                    type="text"
                    autocomplete="nickname"
                    maxlength="60"
                    data-testid="settings-display-name"
                    class="flex-1 min-w-0 px-4 py-2.5 text-sm border outline-none rounded-xl border-slate-200 focus:border-primary-500 focus:ring-2 focus:ring-primary-100" />
                  <button
                    type="submit"
                    :disabled="busy"
                    class="px-4 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700 disabled:opacity-50">
                    {{ $t('account.consumer.settings.save') }}
                  </button>
                </span>
                <span class="block mt-1 ml-1 text-xs text-slate-400">
                  {{ $t('account.consumer.auth.display-name-note') }}
                </span>
              </label>
            </form>

            <!-- the name on downloaded PDFs (openspec report-framework): optional, PDFs only -->
            <form
              v-if="profile"
              class="md:col-span-2"
              novalidate
              data-testid="settings-pdf-name-form"
              @submit.prevent="savePdfName">
              <label class="block">
                <span class="text-xs font-bold tracking-wider uppercase text-slate-500">
                  {{ $t('account.consumer.settings.pdf-name.label') }}
                </span>
                <span class="flex gap-2 mt-1">
                  <input
                    v-model="pdfName"
                    type="text"
                    autocomplete="name"
                    :maxlength="CONSUMER_PDF_NAME_MAX"
                    :placeholder="$t('account.consumer.settings.pdf-name.placeholder')"
                    :aria-invalid="pdfNameInvalid"
                    data-testid="settings-pdf-name"
                    class="flex-1 min-w-0 px-4 py-2.5 text-sm border outline-none rounded-xl border-slate-200 focus:border-primary-500 focus:ring-2 focus:ring-primary-100" />
                  <button
                    type="submit"
                    :disabled="busy"
                    data-testid="settings-pdf-name-save"
                    class="px-4 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700 disabled:opacity-50">
                    {{ $t('account.consumer.settings.pdf-name.save') }}
                  </button>
                </span>
                <span
                  v-if="pdfNameInvalid"
                  class="block mt-1 ml-1 text-xs font-semibold text-red-600"
                  role="alert"
                  data-testid="settings-pdf-name-error">
                  {{ $t('account.consumer.settings.pdf-name.invalid') }}
                </span>
                <span class="block mt-1 ml-1 text-xs text-slate-400">
                  {{ $t('account.consumer.settings.pdf-name.help') }}
                </span>
              </label>
            </form>

            <div class="md:col-span-2">
              <h3 class="text-xs font-bold tracking-wider uppercase text-slate-500">
                {{ $t('account.consumer.settings.password') }}
              </h3>
              <p
                class="p-3 mt-2 text-xs font-semibold border rounded-xl text-amber-800 border-amber-200 bg-amber-50">
                {{ $t('account.shared-password') }}
              </p>
              <div class="flex flex-wrap gap-2 mt-3">
                <button
                  type="button"
                  :disabled="busy || !user?.email"
                  data-testid="settings-reset"
                  class="px-4 py-2 text-sm font-bold rounded-lg text-primary-700 bg-primary-50 hover:bg-primary-100 disabled:opacity-50"
                  @click="reset">
                  {{ $t('account.consumer.settings.send-reset') }}
                </button>
                <button
                  type="button"
                  class="inline-flex items-center gap-2 px-4 py-2 text-sm font-bold rounded-lg text-slate-600 hover:bg-slate-100"
                  data-testid="sign-out"
                  @click="leave">
                  <LogOutIcon class="w-4 h-4" />
                  {{ $t('account.consumer.settings.sign-out') }}
                </button>
              </div>
            </div>
          </div>
        </section>

        <section
          v-if="profile"
          id="profile"
          class="p-6 bg-white border shadow-xl scroll-mt-24 md:p-8 rounded-3xl border-slate-200"
          data-testid="settings-profile">
          <h2 class="flex items-center gap-3 mb-5 text-lg font-black text-slate-900">
            <span
              class="grid w-9 h-9 rounded-xl place-items-center bg-secondary-100 text-secondary-700">
              <BriefcaseIcon class="w-5 h-5" />
            </span>
            {{ $t('account.profile.settings-title') }}
          </h2>
          <AccountProfileForm mode="settings" />
        </section>

        <!-- take-home settings follow where they live: student loan and pension in the UK (openspec
             money-and-place), filing status and 401(k) in the US (us-take-home-living) -->
        <section
          v-if="takeHomeCountry"
          id="take-home"
          class="p-6 bg-white border shadow-xl scroll-mt-24 md:p-8 rounded-3xl border-slate-200"
          data-testid="settings-take-home">
          <h2 class="flex items-center gap-3 text-lg font-black text-slate-900">
            <span
              class="grid w-9 h-9 rounded-xl place-items-center bg-secondary-100 text-secondary-700">
              <BanknoteIcon class="w-5 h-5" />
            </span>
            {{ $t('account.consumer.settings.take-home.title') }}
          </h2>
          <p class="mt-1 mb-5 text-sm text-slate-500">
            {{
              takeHomeCountry === 'usa'
                ? $t('account.consumer.settings.us-take-home.intro', { state: livingStateName })
                : $t('account.consumer.settings.take-home.intro')
            }}
          </p>
          <AccountUsTakeHomeForm v-if="takeHomeCountry === 'usa'" />
          <AccountTakeHomeForm v-else />
        </section>

        <section
          v-if="profile"
          id="privacy"
          class="p-6 bg-white border shadow-xl scroll-mt-24 md:p-8 rounded-3xl border-slate-200"
          data-testid="settings-privacy">
          <h2 class="flex items-center gap-3 text-lg font-black text-slate-900">
            <span
              class="grid w-9 h-9 rounded-xl place-items-center bg-positive-100 text-positive-700">
              <ShieldIcon class="w-5 h-5" />
            </span>
            {{ $t('account.consumer.settings.privacy.title') }}
          </h2>
          <div class="grid gap-4 mt-5 md:grid-cols-2">
            <!-- the optional consent: its own card, unticked until chosen, saved on change -->
            <label
              class="flex items-start gap-3 p-4 border border-dashed cursor-pointer rounded-2xl border-slate-300 bg-slate-50"
              data-testid="profile-consent">
              <input
                type="checkbox"
                :checked="profile.payDataConsent"
                :disabled="consentBusy"
                class="w-4 h-4 mt-1 rounded accent-primary-600"
                data-testid="profile-consent-input"
                @change="toggleConsent" />
              <span>
                <span
                  class="inline-block px-2 py-0.5 mb-1 text-3xs font-bold tracking-wider uppercase rounded-full text-slate-600 bg-slate-200">
                  {{ $t('account.profile.pay-data-consent.optional') }}
                </span>
                <span class="block text-sm font-semibold text-slate-800">
                  {{ $t('account.profile.pay-data-consent.label') }}
                </span>
                <span class="block mt-1 text-xs text-slate-500">
                  {{ $t('account.profile.pay-data-consent.note') }}
                </span>
              </span>
            </label>
            <div class="p-4 border rounded-2xl border-slate-200">
              <p class="flex items-center gap-2 text-sm font-bold text-slate-900">
                <ScrollTextIcon class="w-4 h-4 text-primary-600" />
                {{ $t('account.consumer.settings.privacy.policy-title') }}
              </p>
              <p class="mt-1 text-xs text-slate-500">
                {{ $t('account.consumer.settings.privacy.policy-body') }}
              </p>
              <NuxtLink
                to="/privacy-policy"
                class="inline-block mt-2 text-xs font-bold text-primary-600 hover:text-primary-700">
                {{ $t('account.consumer.settings.privacy.policy-link') }}
              </NuxtLink>
            </div>
          </div>
        </section>

        <section
          v-if="profile"
          id="ai-depth"
          class="p-6 bg-white border shadow-xl scroll-mt-24 md:p-8 rounded-3xl border-slate-200"
          data-testid="settings-ai-depth">
          <h2 class="flex items-center gap-3 text-lg font-black text-slate-900">
            <span
              class="grid w-9 h-9 rounded-xl place-items-center bg-primary-100 text-primary-700">
              <SparklesIcon class="w-5 h-5" />
            </span>
            {{ $t('account.consumer.settings.ai-depth.title') }}
          </h2>
          <p class="mt-1 text-sm text-slate-500">
            {{ $t('account.consumer.settings.ai-depth.intro') }}
          </p>
          <!-- saved as soon as one is picked; "Ask me each time" clears the default -->
          <div class="grid gap-2 mt-4 text-sm md:grid-cols-2 xl:grid-cols-4">
            <label
              v-for="option in depthOptions"
              :key="option.value ?? 'ask'"
              class="flex items-start gap-2 p-3 border cursor-pointer rounded-xl"
              :class="
                depthChoice === option.value
                  ? 'border-primary-500 bg-primary-50'
                  : 'border-slate-200'
              ">
              <input
                v-model="depthChoice"
                type="radio"
                name="default-ai-depth"
                :value="option.value"
                :disabled="depthBusy"
                class="mt-0.5 accent-primary-600"
                :data-testid="`settings-ai-depth-${option.value ?? 'ask'}`"
                @change="saveDefaultDepth(option.value)" />
              <span class="min-w-0">
                <b class="block">{{ option.label }}</b>
                <span class="text-xs text-slate-500">{{ option.description }}</span>
              </span>
            </label>
          </div>
          <i18n-t
            keypath="account.consumer.settings.ai-depth.footer"
            tag="p"
            class="mt-3 text-xs text-slate-500">
            <template #link>
              <NuxtLink
                to="/account/credits#tools"
                class="font-bold underline text-primary-700 hover:text-primary-800"
                data-testid="settings-ai-depth-tools">
                {{ $t('account.consumer.settings.ai-depth.footer-link') }}
              </NuxtLink>
            </template>
          </i18n-t>
        </section>

        <section
          id="danger"
          class="p-6 border border-red-200 shadow-xl scroll-mt-24 md:p-8 rounded-3xl bg-linear-to-br from-red-50 to-white">
          <h2 class="flex items-center gap-3 text-lg font-black text-red-700">
            <span class="grid text-red-600 bg-red-100 w-9 h-9 rounded-xl place-items-center">
              <Trash2Icon class="w-5 h-5" />
            </span>
            {{ $t('account.delete.title') }}
          </h2>
          <p class="mt-2 text-sm text-slate-600">{{ $t('account.delete.intro') }}</p>
          <button
            type="button"
            class="px-4 py-2 mt-4 text-sm font-bold text-white bg-red-600 rounded-lg hover:bg-red-700"
            data-testid="delete-account-open"
            @click="showDelete = true">
            {{ $t('account.delete.open') }}
          </button>
        </section>
      </div>
    </div>

    <AccountDeleteAccountModal v-if="showDelete" @close="showDelete = false" @deleted="onDeleted" />
  </AccountPageShell>
</template>

<script setup lang="ts">
import {
  ArrowLeftIcon,
  BanknoteIcon,
  BriefcaseIcon,
  CheckIcon,
  LogOutIcon,
  ScrollTextIcon,
  ShieldIcon,
  SparklesIcon,
  Trash2Icon,
  UserIcon
} from 'lucide-vue-next';
import { AI_DEPTHS } from '~~/shared/utils/cvRead';
import {
  CONSUMER_PDF_NAME_MAX,
  homeCountryOf,
  normalizePdfName
} from '~~/shared/utils/consumerAccount';
import type { AiDepth } from '~~/shared/utils/cvRead';
import { placeContextOf } from '~~/shared/utils/moneyAndPlace';
import { usAccountsActive } from '~~/shared/utils/usAccounts';
import { usStateByCode } from '~~/shared/utils/usStates';
import { useCurrentUser } from 'vuefire';

definePageMeta({ middleware: ['consumer-enabled', 'consumer'] });
const { t } = useI18n();
useSeoMeta({ title: () => t('account.consumer.meta.settings'), robots: 'noindex, nofollow' });

const user = useCurrentUser();
const {
  errorMessage,
  loadProfile,
  profile,
  sendPasswordReset,
  signOut,
  updateDisplayName,
  updateProfile
} = useConsumerAccount();
const { showToast } = useSystemToast();
const name = ref('');
const pdfName = ref('');
const pdfNameInvalid = ref(false);
const busy = ref(false);
const verified = ref(false);
const showDelete = ref(false);
const consentBusy = ref(false);
const depthBusy = ref(false);
// the radios' own value, so a failed save can put the old choice back
const depthChoice = ref<AiDepth | null>(null);
watch(
  () => profile.value?.defaultAiDepth ?? null,
  (value) => {
    depthChoice.value = value;
  },
  { immediate: true }
);

type SectionId = 'account' | 'profile' | 'take-home' | 'privacy' | 'ai-depth' | 'danger';
// Profile and Privacy show only once the profile has loaded, like their cards
// US take-home settings only while US accounts are on: the server refuses them otherwise
const usAccountsOn = usAccountsActive(useRuntimeConfig().public);
const takeHomeCountry = computed<'uk' | 'usa' | null>(() => {
  if (!profile.value) {
    return null;
  }
  const home = homeCountryOf(profile.value);
  return home === 'uk' || usAccountsOn ? home : null;
});
const livingStateName = computed(
  () => usStateByCode(profile.value ? placeContextOf(profile.value)?.living.gss : null)?.name ?? ''
);

const navItems = computed(() =>
  [
    { id: 'account' as const, label: 'account', icon: UserIcon, needsProfile: false },
    { id: 'profile' as const, label: 'profile', icon: BriefcaseIcon, needsProfile: true },
    { id: 'take-home' as const, label: 'take-home', icon: BanknoteIcon, needsProfile: true },
    { id: 'privacy' as const, label: 'privacy', icon: ShieldIcon, needsProfile: true },
    { id: 'ai-depth' as const, label: 'ai-depth', icon: SparklesIcon, needsProfile: true },
    { id: 'danger' as const, label: 'delete', icon: Trash2Icon, needsProfile: false }
  ].filter(
    (item) =>
      (!item.needsProfile || profile.value !== null) &&
      (item.id !== 'take-home' || takeHomeCountry.value !== null)
  )
);
const route = useRoute();
const activeSection = ref<SectionId>('account');
const navClass = (id: SectionId): string => {
  if (activeSection.value !== id) {
    return id === 'danger' ? 'text-red-600 hover:bg-white' : 'text-slate-600 hover:bg-white';
  }
  return id === 'danger'
    ? 'bg-red-600 text-white shadow-md'
    : 'bg-primary-600 text-white shadow-md';
};

const SECTION_IDS: readonly string[] = [
  'account',
  'profile',
  'take-home',
  'privacy',
  'ai-depth',
  'danger'
];
// The menu links are plain #anchors, which the router doesn't track, so follow the browser's
// own hashchange: it fires for a click and for Back and Forward alike
const syncSection = (): void => {
  const hash = window.location.hash.slice(1);
  if (SECTION_IDS.includes(hash)) {
    activeSection.value = hash as SectionId;
  }
};
onBeforeUnmount(() => window.removeEventListener('hashchange', syncSection));

// the delete modal warns about remaining credits (openspec credits): read the balance fresh, as it
// may have changed in another tab. A failure only leaves the warning out.
const { loadCredits } = useConsumerCredits();

onMounted(async () => {
  loadCredits(true).catch(() => undefined);
  syncSection();
  window.addEventListener('hashchange', syncSection);
  const hash = route.hash.slice(1);
  const hadProfile = profile.value !== null;
  try {
    const loaded = profile.value ?? (await loadProfile());
    name.value = loaded.displayName ?? '';
    pdfName.value = loaded.pdfName ?? '';
    // Profile, Take-home, Privacy and AI depth mount only once the profile loads, after the browser's own
    // jump to the hash, so a fresh /account/settings#profile scrolls there itself
    if (
      !hadProfile &&
      (hash === 'profile' || hash === 'take-home' || hash === 'privacy' || hash === 'ai-depth')
    ) {
      await nextTick();
      document.getElementById(hash)?.scrollIntoView();
    }
  } catch (caught) {
    showToast(t('account.consumer.settings.title'), errorMessage(caught), 'error');
  }
});

const run = async (action: () => Promise<void>): Promise<void> => {
  // Enter in the name field can submit again while the button is disabled
  if (busy.value) {
    return;
  }
  busy.value = true;
  try {
    await action();
  } catch (caught) {
    showToast(t('account.consumer.settings.title'), errorMessage(caught), 'error');
  } finally {
    busy.value = false;
  }
};

// blank clears it, and PDFs go back to the display name
const savePdfName = (): Promise<void> => {
  const typed = pdfName.value.trim();
  const value = typed ? normalizePdfName(typed) : null;
  pdfNameInvalid.value = !!typed && value === null;
  if (pdfNameInvalid.value) {
    return Promise.resolve();
  }
  return run(async () => {
    pdfName.value = (await updateProfile({ pdfName: value })).pdfName ?? '';
    showToast(
      t('account.consumer.settings.title'),
      t(
        value
          ? 'account.consumer.settings.pdf-name.saved'
          : 'account.consumer.settings.pdf-name.cleared'
      ),
      'success'
    );
  });
};

const saveName = (): Promise<void> =>
  run(async () => {
    name.value = (await updateDisplayName(name.value)).displayName ?? '';
    showToast(
      t('account.consumer.settings.title'),
      t('account.consumer.settings.saved'),
      'success'
    );
  });

const reset = (): Promise<void> =>
  run(async () => {
    await sendPasswordReset(user.value?.email ?? '');
    showToast(
      t('account.consumer.settings.title'),
      t('account.consumer.settings.reset-sent'),
      'success'
    );
  });

// the consent saves as soon as it changes; a failed save puts the tick back as it was
const toggleConsent = async (event: Event): Promise<void> => {
  const input = event.target as HTMLInputElement;
  if (consentBusy.value || !profile.value) {
    return;
  }
  consentBusy.value = true;
  try {
    await updateProfile({ payDataConsent: input.checked });
    showToast(
      t('account.consumer.settings.privacy.title'),
      t('account.consumer.settings.privacy.saved'),
      'success'
    );
  } catch (caught) {
    input.checked = profile.value?.payDataConsent ?? false;
    showToast(t('account.consumer.settings.privacy.title'), errorMessage(caught), 'error');
  } finally {
    consentBusy.value = false;
  }
};

// the default AI depth (spend-credits): "Ask me each time" first, then the three depths
const depthOptions = computed(() => [
  {
    value: null,
    label: t('account.consumer.settings.ai-depth.ask-label'),
    description: t('account.consumer.settings.ai-depth.ask-description')
  },
  ...AI_DEPTHS.map((depth) => ({
    value: depth,
    label: t(`account.depths.${depth}.label`),
    description: t(`account.depths.${depth}.description`)
  }))
]);

// saved as soon as it changes; a failed save puts the old choice back
const saveDefaultDepth = async (value: AiDepth | null): Promise<void> => {
  if (depthBusy.value || !profile.value) {
    return;
  }
  depthBusy.value = true;
  try {
    await updateProfile({ defaultAiDepth: value });
    showToast(
      t('account.consumer.settings.ai-depth.title'),
      t('account.consumer.settings.ai-depth.saved'),
      'success'
    );
  } catch (caught) {
    depthChoice.value = profile.value?.defaultAiDepth ?? null;
    showToast(t('account.consumer.settings.ai-depth.title'), errorMessage(caught), 'error');
  } finally {
    depthBusy.value = false;
  }
};

const onDeleted = async ({ authDeleted }: { authDeleted: boolean }): Promise<void> => {
  showDelete.value = false;
  showToast(
    t('account.delete.title'),
    t(authDeleted ? 'account.delete.done' : 'account.delete.done-kept-login'),
    'success'
  );
  await navigateTo('/');
};

const leave = async (): Promise<void> => {
  await signOut();
  await navigateTo('/account/login');
};
</script>
