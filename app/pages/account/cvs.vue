<template>
  <AccountPageShell :breadcrumb-tail="queriedCv?.name ?? null">
    <AmILoader v-if="loading" />
    <p
      v-else-if="loadError"
      role="alert"
      class="p-4 text-sm font-bold text-red-600 border border-red-100 rounded-xl bg-red-50">
      {{ loadError }}
    </p>
    <AccountVerifyEmail
      v-if="!loading && profile && user && !user.emailVerified && !verified"
      @verified="verified = true" />
    <div v-if="!loading && !loadError && profile" class="space-y-6" data-testid="saved-cvs-page">
      <div>
        <div class="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <div>
            <h1 class="flex items-center gap-3 text-2xl font-black md:text-3xl text-slate-900">
              <span class="grid text-white w-9 h-9 rounded-xl place-items-center bg-primary-600">
                <FileTextIcon class="w-5 h-5" />
              </span>
              {{ $t('account.cv.list.title') }}
            </h1>
            <p class="mt-1 text-sm text-slate-500">{{ $t('account.cv.list.intro') }}</p>
          </div>
          <div class="self-start md:self-auto">
            <span
              v-if="isAtLimit"
              class="inline-flex items-center gap-2 px-4 py-2 text-sm font-bold rounded-lg cursor-not-allowed text-slate-400 bg-slate-100"
              aria-disabled="true"
              data-testid="saved-cvs-upload-disabled">
              <UploadIcon class="w-4 h-4" />
              {{ $t('account.cv.list.upload') }}
            </span>
            <NuxtLink
              v-else
              to="/account/cv"
              class="inline-flex items-center gap-2 px-4 py-2 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700"
              data-testid="saved-cvs-upload">
              <UploadIcon class="w-4 h-4" />
              {{ $t('account.cv.list.upload') }}
            </NuxtLink>
          </div>
        </div>
        <p
          v-if="isAtLimit"
          class="p-3 mt-3 text-sm font-semibold border rounded-xl border-amber-200 bg-amber-50 text-amber-900"
          data-testid="saved-cvs-limit">
          {{ $t('account.cv.list.limit', { max: CV_MAX_SAVED }) }}
        </p>
      </div>

      <p
        v-if="notice"
        role="status"
        class="p-3 text-sm font-bold border rounded-xl border-positive-100 bg-positive-50 text-positive-700"
        data-testid="saved-cvs-notice">
        {{ notice }}
      </p>
      <p
        v-if="error"
        role="alert"
        class="p-3 text-sm font-bold text-red-600 border border-red-100 rounded-xl bg-red-50"
        data-testid="saved-cvs-error">
        {{ error }}
      </p>

      <div
        v-if="!cvs.length"
        class="p-6 text-center bg-white border shadow-xl md:p-8 rounded-3xl border-slate-200"
        data-testid="saved-cvs-empty">
        <h2 class="text-lg font-black text-slate-900">{{ $t('account.cv.list.empty-title') }}</h2>
        <p class="mt-1 text-sm text-slate-500">{{ $t('account.cv.list.empty-body') }}</p>
        <NuxtLink
          to="/account/cv"
          class="inline-flex items-center gap-2 px-4 py-2 mt-4 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700">
          <UploadIcon class="w-4 h-4" />
          {{ $t('account.cv.list.upload') }}
        </NuxtLink>
      </div>

      <div v-else class="grid items-start gap-6 min-[900px]:grid-cols-5">
        <section class="min-w-0 min-[900px]:col-span-2">
          <p class="mb-2 text-xs font-bold text-slate-400" data-testid="saved-cvs-count">
            {{ $t('account.cv.list.count', { count: cvs.length, max: CV_MAX_SAVED }) }}
          </p>
          <ul class="space-y-3" data-testid="saved-cvs-list">
            <li
              v-for="cv in cvs"
              :key="cv.id"
              class="bg-white border rounded-2xl"
              :class="rowClass(cv.id)"
              data-testid="saved-cv-item"
              :data-cv-id="cv.id">
              <button
                type="button"
                class="flex items-center w-full gap-3 p-4 text-left"
                :aria-expanded="openId === cv.id"
                :aria-current="selectedId === cv.id ? 'true' : undefined"
                data-testid="saved-cv-row"
                @click="choose(cv.id)">
                <span
                  class="grid w-10 h-10 rounded-xl place-items-center shrink-0"
                  :class="
                    cv.inUse ? 'bg-primary-50 text-primary-700' : 'bg-slate-100 text-slate-400'
                  ">
                  <FileTextIcon class="w-5 h-5" />
                </span>
                <span class="flex-1 min-w-0">
                  <span
                    class="block text-sm font-black truncate text-slate-900"
                    data-testid="saved-cv-row-name">
                    {{ cv.name }}
                  </span>
                  <span class="block text-xs text-slate-500" data-testid="saved-cv-row-meta">
                    {{ savedOn(cv) }} · {{ readStatus(cv) }}
                  </span>
                </span>
                <span
                  v-if="cv.inUse"
                  class="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-bold text-white rounded-full bg-primary-600 shrink-0"
                  data-testid="saved-cv-row-in-use">
                  <StarIcon class="w-3 h-3" />
                  {{ $t('account.cv.list.in-use') }}
                </span>
                <ChevronDownIcon
                  class="w-5 h-5 transition-transform min-[900px]:hidden text-slate-400 shrink-0"
                  :class="{ 'rotate-180': openId === cv.id }" />
                <ChevronRightIcon
                  class="hidden w-4 h-4 min-[900px]:inline text-slate-400 shrink-0" />
              </button>
              <!-- mobile: the CV opens in place (CODE_STANDARDS §5 grid rows); a closed one is inert, so
                   its controls leave the Tab order and the accessibility tree -->
              <div
                class="grid transition-all duration-300 ease-in-out min-[900px]:hidden"
                :class="openId === cv.id ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'"
                :inert="openId !== cv.id"
                data-testid="saved-cv-accordion">
                <div class="min-w-0 overflow-hidden">
                  <div class="px-4 pb-4">
                    <AccountSavedCvDetail v-bind="detailProps(cv)" v-on="detailHandlers(cv)" />
                  </div>
                </div>
              </div>
            </li>
          </ul>
        </section>

        <!-- desktop: the chosen CV in a sticky viewer beside the list -->
        <section
          class="hidden min-[900px]:block min-[900px]:col-span-3 min-[900px]:sticky min-[900px]:top-24 p-6 md:p-8 overflow-hidden bg-white border shadow-xl rounded-3xl border-slate-200"
          data-testid="saved-cvs-viewer">
          <AccountSavedCvDetail
            v-if="selectedCv"
            :key="selectedCv.id"
            v-bind="detailProps(selectedCv)"
            with-header
            v-on="detailHandlers(selectedCv)" />
          <p v-else class="text-sm text-slate-500">{{ $t('account.cv.list.choose') }}</p>
        </section>
      </div>
    </div>
  </AccountPageShell>
</template>

<script setup lang="ts">
import {
  ChevronDown as ChevronDownIcon,
  ChevronRight as ChevronRightIcon,
  FileText as FileTextIcon,
  Star as StarIcon,
  Upload as UploadIcon
} from 'lucide-vue-next';
import { cvErrorReason, isReadRefusal } from '~/helpers/cvErrorMessage';
import { formatShortDate } from '~/helpers/utility';
import { depthCostsOf } from '~~/shared/utils/credits';
import { isAiDepth } from '~~/shared/utils/cvRead';
import type { AiDepth } from '~~/shared/utils/cvRead';
import { CV_MAX_SAVED, normalizeSavedCvName } from '~~/shared/utils/cvUpload';
import type { SavedCv } from '~~/shared/utils/cvUpload';

// /account/cvs (openspec saved-cvs): the user's saved CVs, behind the consumer switch. A
// list beside a sticky viewer from 900px; below that, each CV opens in place. `?cv=<id>` opens one
// straight away (the links on /account). Back from a top-up (spend-credits), `&toppedUp=<credits>`
// and `&depth=` say so on that CV's read panel, then leave the address.
definePageMeta({ middleware: ['consumer-enabled', 'consumer'] });
const { t, locale } = useI18n();
useSeoMeta({ title: () => t('account.cv.list.meta.title'), robots: 'noindex, nofollow' });
const route = useRoute();
const router = useRouter();

const { errorMessage: accountError, loadProfile, profile, user } = useConsumerAccount();
const { cvs, deleteCv, errorMessage, inUseCv, isAtLimit, loadCvs, renameCv, setInUseCv } =
  useSavedCvs();
const { readCv } = useCvUpload();
const { balance: creditsBalance, loadCredits, toolCosts } = useConsumerCredits();
// the read's prices in force (openspec ai-usage-tracking)
const readCosts = computed(() => depthCostsOf(toolCosts.value.cv_reread));

const loading = ref(true);
const loadError = ref('');
const error = ref('');
const notice = ref('');
const busy = ref(false);
const verified = ref(false);
const selectedId = ref<string | null>(null);
const openId = ref<string | null>(null);
const renamingId = ref<string | null>(null);
const deletingId = ref<string | null>(null);
const readFailedId = ref<string | null>(null);
const usedHere = ref(false);
// back from a top-up: which CV, the credits added and the depth that was picked
const returned = ref<{ cvId: string; toppedUp: number | null; depth: AiDepth | null } | null>(null);

const selectedCv = computed(() => cvs.value.find((cv) => cv.id === selectedId.value) ?? null);
// a CV asked for by link (?cv=): its name ends the breadcrumb (openspec account-navigation)
const queriedCv = computed((): SavedCv | null => {
  const asked = typeof route.query.cv === 'string' ? route.query.cv : null;
  return asked ? (cvs.value.find((cv) => cv.id === asked) ?? null) : null;
});
// the breadcrumb's My CVs link takes ?cv= away on the same page: close the CV it had opened
watch(
  () => route.query.cv,
  () => {
    if (loading.value) {
      return;
    }
    openId.value = queriedCv.value?.id ?? null;
    if (queriedCv.value) {
      selectedId.value = queriedCv.value.id;
    }
  }
);
const freeReadUsed = computed(() => usedHere.value || !!profile.value?.freeCvReadUsedAt);
const emailVerified = computed(() => user.value?.emailVerified === true || verified.value);

const savedOn = (cv: SavedCv): string =>
  t('account.cv.list.saved-on', { date: formatShortDate(cv.createdAt, locale.value) });
const readStatus = (cv: SavedCv): string =>
  cv.read
    ? t('account.cv.list.read-status', {
        depth: t(`account.depths.${cv.read.depth}.label`)
      })
    : t('account.cv.list.not-read');

// desktop rings the CV in the viewer; mobile rings the one open in place
const rowClass = (id: string): string => {
  const mobile =
    openId.value === id
      ? 'border-primary-500 ring-2 ring-primary-100 shadow-lg'
      : 'border-slate-200 shadow-sm hover:border-primary-300';
  const desktop =
    selectedId.value === id
      ? 'min-[900px]:border-primary-500 min-[900px]:ring-2 min-[900px]:ring-primary-100 min-[900px]:shadow-lg'
      : 'min-[900px]:border-slate-200 min-[900px]:ring-0 min-[900px]:shadow-sm';
  return `${mobile} ${desktop}`;
};

const clearMessages = (): void => {
  error.value = '';
  notice.value = '';
};

const choose = (id: string): void => {
  selectedId.value = id;
  openId.value = openId.value === id ? null : id;
  renamingId.value = null;
  deletingId.value = null;
  // arrived by a link to one CV: the link follows the CV picked, so the breadcrumb names it
  if (typeof route.query.cv === 'string' && route.query.cv !== id) {
    void router.replace({ query: { ...route.query, cv: id } });
  }
};

const run = async (action: () => Promise<void>): Promise<void> => {
  if (busy.value) {
    return;
  }
  busy.value = true;
  clearMessages();
  try {
    await action();
  } catch (caught) {
    error.value = errorMessage(caught);
  } finally {
    busy.value = false;
  }
};

const use = (cv: SavedCv): Promise<void> =>
  run(async () => {
    await setInUseCv(cv.id);
    notice.value = t('account.cv.list.in-use-set', { name: cv.name });
  });

const renameSave = (cv: SavedCv, value: string): Promise<void> => {
  const name = normalizeSavedCvName(value);
  if (!name) {
    error.value = errorMessage({ reason: 'invalid-cv-name' });
    return Promise.resolve();
  }
  return run(async () => {
    await renameCv(cv.id, name);
    renamingId.value = null;
    notice.value = t('account.cv.list.renamed');
  });
};

const deleteConfirm = (cv: SavedCv): Promise<void> =>
  run(async () => {
    await deleteCv(cv.id);
    deletingId.value = null;
    if (openId.value === cv.id) {
      openId.value = null;
    }
    if (selectedId.value === cv.id) {
      selectedId.value = inUseCv.value?.id ?? cvs.value[0]?.id ?? null;
    }
    notice.value = t('account.cv.list.deleted');
  });

const read = (cv: SavedCv, depth: AiDepth, makeDefault: boolean): Promise<void> =>
  run(async () => {
    returned.value = null;
    try {
      await readCv({ cvId: cv.id, depth, ...(makeDefault ? { makeDefault } : {}) });
      readFailedId.value = null;
      if (!freeReadUsed.value && profile.value) {
        profile.value.freeCvReadUsedAt = new Date().toISOString();
      }
      usedHere.value = true;
    } catch (caught) {
      const reason = cvErrorReason(caught);
      // used in another tab meanwhile: the panel turns into a paid read rather than a retry
      // a refusal isn't a failed read (short, or a new price to show): drop an earlier "Try again"
      readFailedId.value = isReadRefusal(reason) ? null : cv.id;
      if (reason === 'free-read-already-used') {
        usedHere.value = true;
      }
      throw caught;
    }
  });

type DetailProps = {
  cv: SavedCv;
  savedOn: string;
  readStatus: string;
  renaming: boolean;
  deleting: boolean;
  busy: boolean;
  freeReadUsed: boolean;
  emailVerified: boolean;
  readFailed: boolean;
  displayName: string;
  creditsBalance: number | null;
  costs: Record<AiDepth, number> | null;
  defaultDepth: AiDepth | null;
  initialDepth: AiDepth | null;
  toppedUp: number | null;
};

const detailProps = (cv: SavedCv): DetailProps => ({
  cv,
  savedOn: savedOn(cv),
  readStatus: readStatus(cv),
  renaming: renamingId.value === cv.id,
  deleting: deletingId.value === cv.id,
  busy: busy.value,
  freeReadUsed: freeReadUsed.value,
  emailVerified: emailVerified.value,
  readFailed: readFailedId.value === cv.id,
  displayName: profile.value?.displayName ?? '',
  creditsBalance: creditsBalance.value,
  costs: readCosts.value,
  defaultDepth: profile.value?.defaultAiDepth ?? null,
  initialDepth: returned.value?.cvId === cv.id ? returned.value.depth : null,
  toppedUp: returned.value?.cvId === cv.id ? returned.value.toppedUp : null
});

// one handler per SavedCvDetail event, so a misnamed event or a wrong argument fails typecheck
type DetailHandlers = {
  use: () => Promise<void>;
  renameStart: () => void;
  renameCancel: () => void;
  renameSave: (name: string) => Promise<void>;
  deleteStart: () => void;
  deleteCancel: () => void;
  deleteConfirm: () => Promise<void>;
  read: (depth: AiDepth, makeDefault: boolean) => Promise<void>;
};

const detailHandlers = (cv: SavedCv): DetailHandlers => ({
  use: (): Promise<void> => use(cv),
  renameStart: (): void => {
    clearMessages();
    deletingId.value = null;
    renamingId.value = cv.id;
  },
  renameCancel: (): void => {
    renamingId.value = null;
  },
  renameSave: (name: string): Promise<void> => renameSave(cv, name),
  deleteStart: (): void => {
    clearMessages();
    renamingId.value = null;
    deletingId.value = cv.id;
  },
  deleteCancel: (): void => {
    deletingId.value = null;
  },
  deleteConfirm: (): Promise<void> => deleteConfirm(cv),
  read: (depth: AiDepth, makeDefault: boolean): Promise<void> => read(cv, depth, makeDefault)
});

/** Read `toppedUp` and `depth` once, then take them out of the address so a refresh says nothing. */
const takeReturn = (cvId: string | null): void => {
  const { toppedUp, depth, ...rest } = route.query;
  if (toppedUp === undefined && depth === undefined) {
    return;
  }
  const credits = typeof toppedUp === 'string' && /^\d{1,6}$/.test(toppedUp) ? Number(toppedUp) : 0;
  if (cvId) {
    returned.value = {
      cvId,
      toppedUp: credits > 0 ? credits : null,
      depth: isAiDepth(depth) ? depth : null
    };
  }
  router.replace({ query: rest }).catch(() => undefined);
};

onMounted(async () => {
  // paid reads are priced from the balance; the server checks it again anyway
  // forced, so the prices shown are today's
  loadCredits(true).catch(() => undefined);
  try {
    const [loaded] = await Promise.all([loadProfile(), loadCvs(true)]);
    if (loaded.displayName === null) {
      await navigateTo('/account');
      return;
    }
    const asked = typeof route.query.cv === 'string' ? route.query.cv : null;
    const askedCv = asked ? cvs.value.find((cv) => cv.id === asked) : undefined;
    selectedId.value = askedCv?.id ?? inUseCv.value?.id ?? cvs.value[0]?.id ?? null;
    // a CV asked for by link opens in place on mobile too
    openId.value = askedCv?.id ?? null;
    takeReturn(askedCv?.id ?? null);
  } catch (caught) {
    loadError.value = accountError(caught);
  } finally {
    loading.value = false;
  }
});
</script>
