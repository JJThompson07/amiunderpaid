<template>
  <AccountPageShell>
    <AmILoader v-if="loading" />
    <p
      v-else-if="error"
      role="alert"
      class="p-4 text-sm font-bold text-red-600 border border-red-100 rounded-xl bg-red-50"
      data-testid="cv-profile-error">
      {{ error }}
    </p>
    <template v-else-if="start">
      <NuxtLink
        to="/account"
        class="inline-flex items-center gap-1 text-sm font-bold text-primary-600 hover:text-primary-700">
        <ArrowLeftIcon class="w-4 h-4" />
        {{ $t('account.consumer.settings.back') }}
      </NuxtLink>
      <AccountConfirmProfileForm
        ref="formRef"
        :key="start.key"
        :initial-profile="start.profile"
        :source="source.type"
        :source-cv-id="source.cvId"
        :start-editing="start.editing"
        :manual="start.manual"
        :match-on-open="start.match"
        :fallback-soc-code="profile?.socCode ?? null"
        :fallback-group="profile?.matchedRole ?? null"
        :job-country="profile?.country === 'usa' ? 'USA' : 'UK'"
        :latest-version="latestVersion?.version ?? null"
        :needs-consent="!(scoreMeta?.aiConsentGiven ?? false)"
        :eyebrow="start.eyebrow"
        :heading="start.heading"
        :intro="start.intro"
        @saved="onSaved">
        <template #banner>
          <!-- a CV read the saved profile didn't come from: offer it, never load it unasked -->
          <div
            v-if="offerCv"
            class="flex flex-wrap items-center justify-between gap-3 p-4 border rounded-2xl border-secondary-200 bg-secondary-50"
            data-testid="cv-profile-switch">
            <p class="flex items-start gap-2 text-sm font-semibold text-secondary-900">
              <RefreshCwIcon class="w-4 h-4 mt-0.5 text-secondary-600 shrink-0" />
              {{ $t('account.cv-profile.switch.body', { name: offerCv.name }) }}
            </p>
            <div class="flex flex-wrap gap-2">
              <button
                type="button"
                class="px-3.5 py-2 text-xs font-bold text-white rounded-xl bg-secondary-600 hover:bg-secondary-700"
                data-testid="cv-profile-switch-load"
                @click="loadFromCv">
                {{ $t('account.cv-profile.switch.load', { name: offerCv.name }) }}
              </button>
              <button
                type="button"
                class="px-3.5 py-2 text-xs font-bold bg-white border rounded-xl text-secondary-700 border-secondary-200 hover:bg-secondary-100"
                data-testid="cv-profile-switch-keep"
                @click="dismissedCvId = offerCv.id">
                {{ $t('account.cv-profile.switch.keep') }}
              </button>
            </div>
          </div>
        </template>
      </AccountConfirmProfileForm>
    </template>
  </AccountPageShell>
</template>

<script setup lang="ts">
// /account/profile (openspec cv-confirm-form): check and confirm the career profile, behind
// the consumer switch. It opens on the latest saved version when there is one, else on a
// CV's AI read (?cv=<id>, or the CV in use), else empty in Edit mode for manual entry
// (?mode=manual). A CV read the saved version didn't come from is offered in a banner, never
// loaded over the user's confirmed edits unasked. Pay-data consent stays on /account: a profile
// without its role, area and salary goes back there first.
import { ArrowLeft as ArrowLeftIcon, RefreshCw as RefreshCwIcon } from 'lucide-vue-next';
import { offersCvLoad, withDisplayName } from '~/helpers/confirmProfileForm';
import { isConsumerProfileComplete } from '~~/shared/utils/consumerAccount';
import {
  type ConfirmedCvProfile,
  confirmedProfileFromCvRead,
  type CvVersion,
  type CvVersionSource,
  emptyConfirmedProfile
} from '~~/shared/utils/cvConfirm';
import type { SavedCv } from '~~/shared/utils/cvUpload';

definePageMeta({ middleware: ['consumer-enabled', 'consumer'] });
const { t } = useI18n();
useSeoMeta({ title: () => t('account.cv-profile.meta.title'), robots: 'noindex, nofollow' });

const route = useRoute();
const { showToast } = useSystemToast();
const { errorMessage, loadProfile, profile } = useConsumerAccount();
const { cvs, loadCvs } = useSavedCvs();
const { latestVersion, loadVersions, scoreMeta } = useConfirmedCvProfile();

type Start = {
  key: number;
  profile: ConfirmedCvProfile;
  editing: boolean;
  manual: boolean;
  match: boolean;
  eyebrow: string;
  heading: string;
  intro: string;
};

const loading = ref(true);
const error = ref('');
const start = ref<Start | null>(null);
const source = ref<{ type: CvVersionSource; cvId: string | null }>({ type: 'manual', cvId: null });
const dismissedCvId = ref<string | null>(null);
const formRef = ref<{ replaceProfile: (profile: ConfirmedCvProfile, match?: boolean) => void }>();

const queryCvId = computed(() => (typeof route.query.cv === 'string' ? route.query.cv : null));
const manualMode = computed(() => route.query.mode === 'manual');

// the CV to offer over a saved version: the one asked for, else the one in use
const candidateCv = computed<SavedCv | null>(
  () =>
    cvs.value.find((cv) => cv.id === queryCvId.value) ?? cvs.value.find((cv) => cv.inUse) ?? null
);
const offerCv = computed(() => {
  const latest = latestVersion.value;
  const cv = candidateCv.value;
  if (
    !latest ||
    !cv ||
    cv.id === dismissedCvId.value ||
    !offersCvLoad(latest, cv, cv.id === queryCvId.value)
  ) {
    return null;
  }
  return cv;
});

const fromRead = (cv: SavedCv): ConfirmedCvProfile =>
  confirmedProfileFromCvRead(withDisplayName(cv.read!.data, profile.value?.displayName ?? ''));

// a saved version whose CV has since been deleted is edited as a manual save: the server refuses
// a source CV that's gone. Unknown when the CV list failed to load, so the source stays then.
const decideStart = (cvsLoaded: boolean): void => {
  const latest = latestVersion.value;
  const asked = cvs.value.find((cv) => cv.id === queryCvId.value && cv.read) ?? null;
  const base = { key: Date.now(), manual: false, match: false, eyebrow: '' };
  if (latest) {
    const sourceGone =
      cvsLoaded &&
      latest.sourceCvId !== null &&
      !cvs.value.some((cv) => cv.id === latest.sourceCvId);
    source.value = sourceGone
      ? { type: 'manual', cvId: null }
      : { type: latest.source, cvId: latest.sourceCvId };
    start.value = {
      ...base,
      profile: latest.profile,
      editing: manualMode.value,
      heading: t('account.cv-profile.saved.title'),
      intro: t('account.cv-profile.saved.intro')
    };
    return;
  }
  const cv = manualMode.value ? null : (asked ?? cvs.value.find((item) => item.inUse && item.read));
  if (cv) {
    source.value = { type: 'cv_read', cvId: cv.id };
    start.value = {
      ...base,
      profile: fromRead(cv),
      editing: false,
      match: true,
      eyebrow: t('account.cv-profile.prefilled.eyebrow', { name: cv.name }),
      heading: t('account.cv-profile.prefilled.title'),
      intro: t('account.cv-profile.prefilled.intro')
    };
    return;
  }
  source.value = { type: 'manual', cvId: null };
  start.value = {
    ...base,
    profile: emptyConfirmedProfile(),
    editing: true,
    manual: true,
    heading: t('account.cv-profile.manual.title'),
    intro: t('account.cv-profile.manual.intro')
  };
};

const loadFromCv = (): void => {
  const cv = offerCv.value;
  if (!cv) {
    return;
  }
  formRef.value?.replaceProfile(fromRead(cv), true);
  source.value = { type: 'cv_read', cvId: cv.id };
  dismissedCvId.value = cv.id;
  showToast(
    t('account.cv-profile.switch.loaded-title'),
    t('account.cv-profile.switch.loaded', { name: cv.name }),
    'success'
  );
};

// every save is scored (or says why not): the score page shows the result
const onSaved = async (version: CvVersion): Promise<void> => {
  source.value = { type: version.source, cvId: version.sourceCvId };
  await navigateTo('/account/score');
};

onMounted(async () => {
  try {
    await loadProfile();
    if (!profile.value || !isConsumerProfileComplete(profile.value)) {
      await navigateTo('/account');
      return;
    }
    // a CV list that fails to load only loses the offer to load from it
    const [, cvsLoaded] = await Promise.all([
      loadVersions(true),
      loadCvs(true).then(
        () => true,
        () => false
      )
    ]);
    decideStart(cvsLoaded);
  } catch (caught) {
    error.value = errorMessage(caught);
  } finally {
    loading.value = false;
  }
});
</script>
