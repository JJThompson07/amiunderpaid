<template>
  <!-- "Share" (openspec report-framework, design 4): a share image drawn in the browser, and the
       public link. The image says "A CV scored" unless "Show my name" is ticked, and then only
       the display name, never the PDF name. A Define Your Path image (openspec paths-gaps-and-report)
       shows the chosen route by official names, its rating and, with "Show typical end pay", the
       end job's national typical pay. -->
  <div
    class="fixed inset-0 z-50 flex items-start justify-center p-4 overflow-y-auto bg-slate-900/60 backdrop-blur-sm"
    role="dialog"
    aria-modal="true"
    aria-labelledby="report-share-title"
    tabindex="-1"
    data-testid="report-share-modal"
    @keydown.esc="$emit('close')">
    <div class="w-full max-w-lg min-w-0 p-6 my-8 bg-white shadow-2xl rounded-3xl">
      <div class="flex items-start justify-between gap-4">
        <h2 id="report-share-title" class="text-lg font-black">
          {{ $t('account.reports.share.title') }}
        </h2>
        <button
          type="button"
          class="text-slate-400 hover:text-slate-700"
          :aria-label="$t('account.reports.actions.close')"
          data-testid="report-share-close"
          @click="$emit('close')">
          <XIcon class="w-5 h-5" />
        </button>
      </div>

      <label v-if="versions.length > 1" class="block mt-4">
        <span class="text-sm font-bold">{{ $t('account.reports.share.version-label') }}</span>
        <select
          class="block w-full px-3 py-2 mt-1 text-sm bg-white border rounded-lg border-slate-200"
          :value="selectedVersion ?? ''"
          :disabled="busy"
          data-testid="report-share-version"
          @change="pickVersion($event.target as HTMLSelectElement)">
          <option v-for="entry in versions" :key="entry" :value="entry">
            {{ $t('account.reports.share.version-option', { version: entry }) }}
          </option>
        </select>
      </label>

      <template v-if="pathModel">
        <div
          class="relative mt-4 overflow-hidden text-white aspect-[1200/630] rounded-2xl bg-gradient-to-br from-primary-600 to-primary-900"
          role="img"
          :aria-label="
            $t('account.reports.share.path-image-alt', {
              headline: pathModel.headline,
              route: pathModel.route.join(' → ') || pathModel.empty
            })
          "
          data-testid="report-share-image">
          <div class="absolute inset-0 flex flex-col justify-between p-5">
            <p class="text-xs font-black tracking-wide uppercase text-primary-100">
              {{ pathModel.brand }}
            </p>
            <div class="min-w-0">
              <p class="text-sm font-bold text-primary-100" data-testid="report-share-who">
                {{ pathModel.headline }}
              </p>
              <p v-if="pathModel.empty" class="mt-1 text-base font-bold">{{ pathModel.empty }}</p>
              <p
                v-else
                class="mt-1 text-sm font-black leading-snug"
                data-testid="report-share-route">
                {{ pathModel.route.join(' → ') }}
              </p>
              <p
                v-if="pathModel.label || pathModel.endPay"
                class="mt-1 text-xs text-primary-100"
                data-testid="report-share-path-extras">
                {{ [pathModel.label, pathModel.endPay].filter(Boolean).join('  ·  ') }}
              </p>
            </div>
            <p class="text-xs text-primary-100">{{ pathModel.footer }}</p>
          </div>
        </div>
      </template>
      <template v-else-if="scoreModel">
        <div
          class="relative mt-4 overflow-hidden text-white aspect-[1200/630] rounded-2xl bg-gradient-to-br from-primary-600 to-primary-900"
          role="img"
          :aria-label="
            $t('account.reports.share.image-alt', { headline: scoreModel.headline, total })
          "
          data-testid="report-share-image">
          <div class="absolute inset-0 flex flex-col justify-between p-5">
            <p class="text-xs font-black tracking-wide uppercase text-primary-100">
              {{ scoreModel.brand }}
            </p>
            <div>
              <p class="text-sm font-bold text-primary-100" data-testid="report-share-who">
                {{ scoreModel.headline }}
              </p>
              <p class="text-5xl font-black leading-none">
                {{ scoreModel.total
                }}<span class="text-xl text-primary-200"> {{ scoreModel.outOf }}</span>
              </p>
            </div>
            <p class="text-xs text-primary-100">{{ scoreModel.footer }}</p>
          </div>
        </div>
      </template>
      <template v-if="imageModel">
        <label v-if="pathModel" class="flex items-center gap-3 mt-4 text-sm">
          <input
            type="checkbox"
            class="accent-primary-600"
            :checked="sharingShowsPay(sharing)"
            :disabled="busy"
            data-testid="report-share-show-pay"
            @change="toggle('showPay', $event.target as HTMLInputElement)" />
          <span>
            <b>{{ $t('account.reports.share.show-pay') }}</b>
            <span class="text-slate-500">{{ $t('account.reports.share.show-pay-detail') }}</span>
          </span>
        </label>
        <label class="flex items-center gap-3 mt-4 text-sm">
          <input
            type="checkbox"
            class="accent-primary-600"
            :checked="sharing.showName"
            :disabled="busy || !displayName"
            data-testid="report-share-show-name"
            @change="toggle('showName', $event.target as HTMLInputElement)" />
          <span>
            <b>{{ $t('account.reports.share.show-name') }}</b>
            <span v-if="displayName" class="text-slate-500">
              {{ $t('account.reports.share.show-name-detail', { name: displayName }) }}
            </span>
          </span>
        </label>
        <div class="grid gap-2 mt-4 sm:grid-cols-2">
          <button
            type="button"
            class="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-bold text-white rounded-xl bg-primary-600 hover:bg-primary-700 disabled:opacity-60"
            :disabled="imageBusy"
            data-testid="report-share-image-share"
            @click="shareImage(true)">
            <Share2Icon class="w-4 h-4" />{{ $t('account.reports.share.share-image') }}
          </button>
          <button
            type="button"
            class="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-bold bg-white border rounded-xl border-slate-200 hover:border-primary-300 disabled:opacity-60"
            :disabled="imageBusy"
            data-testid="report-share-image-download"
            @click="shareImage(false)">
            <ImageIcon class="w-4 h-4" />{{ $t('account.reports.share.download-image') }}
          </button>
        </div>
      </template>

      <div class="p-4 mt-5 border rounded-2xl border-slate-200">
        <label class="flex items-start justify-between gap-4">
          <span>
            <span class="block text-sm font-bold">{{
              $t('account.reports.share.link-title')
            }}</span>
            <span class="block text-xs text-slate-500">{{
              $t('account.reports.share.link-body')
            }}</span>
          </span>
          <input
            type="checkbox"
            class="w-5 h-5 mt-1 accent-primary-600 shrink-0"
            :checked="sharing.enabled"
            :disabled="busy"
            :aria-label="$t('account.reports.share.link-switch')"
            data-testid="report-share-link-switch"
            @change="toggle('publicEnabled', $event.target as HTMLInputElement)" />
        </label>
        <div v-if="link" class="flex items-center min-w-0 gap-2 mt-3">
          <code
            class="flex-1 min-w-0 px-3 py-2 text-xs truncate rounded-lg bg-slate-100"
            data-testid="report-share-link">
            {{ link.replace(/^https?:\/\//, '') }}
          </code>
          <button
            type="button"
            class="inline-flex items-center gap-1 px-3 py-2 text-xs font-bold bg-white border rounded-lg border-slate-200 shrink-0"
            data-testid="report-share-copy"
            @click="copy">
            <CopyIcon class="w-3.5 h-3.5" />{{
              copied ? $t('account.reports.share.copied') : $t('account.reports.share.copy')
            }}
          </button>
        </div>
        <p v-else class="mt-3 text-xs text-slate-500" data-testid="report-share-link-off">
          {{
            sharing.enabledAt === null && !wasOn
              ? $t('account.reports.share.link-never-on')
              : $t('account.reports.share.link-off')
          }}
        </p>
      </div>
      <p
        v-if="error"
        class="p-3 mt-3 text-sm font-semibold text-red-700 border border-red-200 rounded-xl bg-red-50"
        role="alert"
        data-testid="report-share-error">
        {{ error }}
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  Copy as CopyIcon,
  Image as ImageIcon,
  Share2 as Share2Icon,
  X as XIcon
} from 'lucide-vue-next';
import type { PropType } from 'vue';
import { sharingShowsPay } from '~~/shared/utils/reports';
import type { ReportDetailResponse, ReportSharingPatch } from '~~/shared/utils/reports';
import { formatCurrency } from '~~/shared/utils/exchangeRate';
import {
  buildPathShareImageModel,
  buildShareImageModel,
  renderShareImageBlob,
  shareOrDownloadImage
} from '~/helpers/shareImage';
import { triggerBlobDownload } from '~/helpers/reportView';

const props = defineProps({
  detail: { type: Object as PropType<ReportDetailResponse>, required: true },
  displayName: { type: String as PropType<string | null>, default: null },
  /** The site's own origin, for the link (the page passes it; the tests a fixed one). */
  origin: { type: String, required: true },
  /** Applies a change and resolves when it's saved; rejects with a message to show. */
  update: {
    type: Function as PropType<(patch: ReportSharingPatch) => Promise<unknown>>,
    required: true
  }
});
defineEmits<{ close: [] }>();

const { t } = useI18n();
const busy = ref(false);
const imageBusy = ref(false);
const copied = ref(false);
const wasOn = ref(props.detail.sharing.enabled);
const error = ref<string | null>(null);

const sharing = computed(() => props.detail.sharing);
const versions = computed(() =>
  props.detail.kind === 'paid' ? props.detail.versions.map((entry) => entry.version) : []
);
const selectedVersion = computed(() =>
  props.detail.kind === 'paid'
    ? (props.detail.sharing.version ?? props.detail.report.favouriteVersion)
    : null
);
const total = computed((): number | null => {
  if (props.detail.kind === 'cv_score') {
    return props.detail.score.total;
  }
  if (props.detail.kind !== 'paid') {
    return null;
  }
  const shown = props.detail.versions.find((entry) => entry.version === selectedVersion.value);
  return shown?.headline.total ?? null;
});
const scoreModel = computed(() =>
  total.value === null
    ? null
    : buildShareImageModel({ total: total.value }, sharing.value.showName, props.displayName, t)
);
const pathModel = computed(() => {
  const detail = props.detail;
  if (detail.kind !== 'define_your_path') {
    return null;
  }
  return buildPathShareImageModel(
    {
      startTitle: detail.jobGroupTitle,
      path: detail.chosenPath
        ? { steps: detail.chosenPath.steps, label: detail.chosenPath.label }
        : null,
      endNationalPay: detail.chosenEndNationalPay,
      showPay: sharingShowsPay(sharing.value)
    },
    sharing.value.showName,
    props.displayName,
    (amount) => formatCurrency(amount, detail.currency),
    t
  );
});
const imageModel = computed(() => pathModel.value ?? scoreModel.value);
const link = computed(() =>
  sharing.value.enabled && sharing.value.publicId
    ? `${props.origin}/r/${sharing.value.publicId}`
    : null
);

/** Saves a change; resolves false when it failed, with the reason shown. */
const run = async (patch: ReportSharingPatch): Promise<boolean> => {
  busy.value = true;
  error.value = null;
  try {
    await props.update(patch);
    return true;
  } catch (caught) {
    error.value =
      caught instanceof Error && caught.message
        ? caught.message
        : t('account.reports.share.update-error');
    return false;
  } finally {
    busy.value = false;
  }
};

// The inputs only follow the saved sharing, so a failed save puts them back to it: otherwise
// the switch would stay flipped with nothing saved.
const toggle = async (
  key: 'showName' | 'publicEnabled' | 'showPay',
  input: HTMLInputElement
): Promise<void> => {
  const value = input.checked;
  if (!(await run({ [key]: value }))) {
    input.checked =
      key === 'showName'
        ? sharing.value.showName
        : key === 'showPay'
          ? sharingShowsPay(sharing.value)
          : sharing.value.enabled;
    return;
  }
  if (key === 'publicEnabled' && value) {
    wasOn.value = true;
  }
};

const pickVersion = async (select: HTMLSelectElement): Promise<void> => {
  if (!(await run({ sharedVersion: Number(select.value) }))) {
    select.value = String(selectedVersion.value ?? '');
  }
};

const shareImage = async (useSheet: boolean): Promise<void> => {
  const model = imageModel.value;
  if (!model) {
    return;
  }
  imageBusy.value = true;
  error.value = null;
  try {
    const blob = await renderShareImageBlob(model);
    const filename = `${t('account.reports.share.image-filename')}.png`;
    if (useSheet) {
      await shareOrDownloadImage(blob, filename, model.headline, triggerBlobDownload);
    } else {
      triggerBlobDownload(blob, filename);
    }
  } catch {
    error.value = t('account.reports.share.image-error');
  } finally {
    imageBusy.value = false;
  }
};

let copiedTimer: ReturnType<typeof setTimeout> | undefined;
onBeforeUnmount(() => clearTimeout(copiedTimer));

const copy = async (): Promise<void> => {
  if (!link.value) {
    return;
  }
  try {
    await navigator.clipboard.writeText(link.value);
    copied.value = true;
    // a second copy restarts the two seconds rather than an older timer cutting them short
    clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => (copied.value = false), 2000);
  } catch {
    error.value = t('account.reports.share.update-error');
  }
};
</script>
