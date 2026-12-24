<template>
  <!-- An area's icon in its own colour (openspec report-framework): a tinted pill on Light, a
       frosted one on Bold's coloured card. -->
  <span
    class="grid place-items-center shrink-0"
    :class="[
      small ? 'w-8 h-8 rounded-xl' : 'w-12 h-12 rounded-2xl',
      onColour ? 'bg-white/15 ring-1 ring-white/20' : ''
    ]"
    :style="onColour ? undefined : { background: look.tint[0], color: look.tint[1] }"
    aria-hidden="true"
    :data-icon="look.icon">
    <component :is="ICONS[look.icon]" :class="small ? 'w-4 h-4' : 'w-6 h-6'" />
  </span>
</template>

<script setup lang="ts">
import {
  Calendar as CalendarIcon,
  Eye as EyeIcon,
  FileText as FileTextIcon,
  Sparkles as SparklesIcon,
  Trophy as TrophyIcon
} from 'lucide-vue-next';
import { reportAreaStyle } from '~~/shared/utils/reports';
import type { ReportAreaStyle } from '~~/shared/utils/reports';

const props = defineProps({
  areaId: { type: String, required: true },
  /** On a Bold card or the dark public panel. */
  onColour: { type: Boolean, default: false },
  small: { type: Boolean, default: false }
});

const ICONS: Record<ReportAreaStyle['icon'], typeof TrophyIcon> = {
  Trophy: TrophyIcon,
  FileText: FileTextIcon,
  Sparkles: SparklesIcon,
  Calendar: CalendarIcon,
  Eye: EyeIcon
};

const look = computed(() => reportAreaStyle(props.areaId));
</script>
