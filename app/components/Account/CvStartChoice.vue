<template>
  <!-- How to get a first CV score, wherever there's no career profile yet: the dashboard banner,
       its score card and the score page. With a CV already saved, scoring that one comes first
       and uploading is "a new CV" (the 1 Jan 2027 walkthrough: every one of these offered only
       an upload, even with a CV saved). Until the CVs load, or if they can't, the upload stays. -->
  <div class="flex flex-wrap gap-2">
    <NuxtLink
      v-if="savedLink"
      :to="savedLink"
      :class="classOf('primary')"
      :data-testid="`${testidPrefix}-saved`">
      <FileTextIcon class="w-4 h-4" aria-hidden="true" />
      {{ $t('account.consumer.home.banner.use-saved') }}
    </NuxtLink>
    <NuxtLink
      to="/account/cv"
      :class="classOf(savedLink ? 'secondary' : 'primary')"
      :data-testid="`${testidPrefix}-upload`">
      <UploadIcon class="w-4 h-4" aria-hidden="true" />
      {{
        savedLink
          ? $t('account.consumer.home.banner.upload-new')
          : $t('account.consumer.home.banner.upload')
      }}
    </NuxtLink>
    <NuxtLink
      to="/account/profile?mode=manual"
      :class="classOf('secondary')"
      :data-testid="`${testidPrefix}-manual`">
      <PencilIcon class="w-4 h-4" aria-hidden="true" />
      {{ $t('account.consumer.home.banner.manual') }}
    </NuxtLink>
  </div>
</template>

<script setup lang="ts">
import {
  FileText as FileTextIcon,
  Pencil as PencilIcon,
  Upload as UploadIcon
} from 'lucide-vue-next';
import { savedCvScoreLink } from '~/helpers/cvScoreView';

const props = defineProps({
  /** On the dashboard's coloured banner: white buttons instead of coloured ones. */
  onDark: { type: Boolean, default: false },
  /** Each link's test id is `<prefix>-saved`, `<prefix>-upload` or `<prefix>-manual`. */
  testidPrefix: { type: String, required: true }
});

const { cvs, loadCvs } = useSavedCvs();
const savedLink = computed(() => savedCvScoreLink(cvs.value));

const BASE = 'inline-flex items-center gap-2 px-4 py-2 text-sm font-bold rounded-lg';
const STYLES = {
  light: {
    primary: `${BASE} text-white bg-primary-600 hover:bg-primary-700`,
    // bordered: on the score page the card behind it is white too
    secondary: `${BASE} bg-white text-primary-700 border border-primary-200 hover:bg-primary-100`
  },
  dark: {
    primary: `${BASE} bg-white text-primary-700 hover:bg-primary-50`,
    secondary: `${BASE} text-white border border-white/40 hover:bg-white/10`
  }
} as const;
const classOf = (part: 'primary' | 'secondary'): string =>
  STYLES[props.onDark ? 'dark' : 'light'][part];

// the list is shared state, so a page that loaded it already costs nothing here; a failure keeps
// the upload, which is what the page offered before
onMounted(() => {
  loadCvs().catch(() => undefined);
});
</script>
