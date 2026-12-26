<template>
  <span class="relative block" @mouseenter="open = true" @mouseleave="open = false">
    <!-- A line with an info button at its end; the note opens full width under the line, so it
         never runs off a phone screen. Hover, keyboard focus or a tap opens it; Escape, moving
         away or tapping elsewhere closes it. -->
    <slot />
    <button
      type="button"
      class="inline-grid w-5 h-5 ml-1 align-middle rounded-full place-items-center text-slate-400 hover:text-primary-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-300"
      :aria-label="label"
      :aria-expanded="open"
      :aria-describedby="open ? id : undefined"
      :data-testid="`${testid}-button`"
      @click="open = true"
      @focus="open = true"
      @blur="open = false"
      @keydown.esc="open = false">
      <Info class="w-3.5 h-3.5" aria-hidden="true" />
    </button>
    <span
      v-if="open"
      :id="id"
      role="tooltip"
      class="absolute left-0 right-0 z-20 p-3 mt-1 text-xs font-medium leading-relaxed text-white rounded-lg shadow-lg top-full bg-slate-900 animate-in fade-in"
      :data-testid="testid">
      {{ text }}
    </span>
  </span>
</template>

<script setup lang="ts">
import { Info } from 'lucide-vue-next';
import { ref } from 'vue';

defineProps({
  /** The note itself. */
  text: { type: String, required: true },
  /** What the info button is for, for screen readers. */
  label: { type: String, required: true },
  /** Unique on the page: ties the button to its note. */
  id: { type: String, required: true },
  testid: { type: String, default: 'tooltip' }
});

const open = ref(false);
</script>
