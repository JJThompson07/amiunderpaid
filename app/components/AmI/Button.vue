<template>
  <!-- A native <button>, or a link when given `to`, so forms submit, and keyboard and
       screen-reader users can use it (codebase audit C7, 2026-12-03: a <div role="button">
       ignored type="submit", which left the password reset's Save button doing nothing) -->
  <!-- a disabled one is a disabled <button> even with `to`: a link can't be disabled, and would
       still navigate and take focus (audit C7 review) -->
  <NuxtLink
    v-if="to && !disabled && !loading"
    ref="button"
    :to="to"
    class="block"
    :class="classes"
    :title="title || undefined"
    @click="emit('click', $event)">
    <span class="relative z-10 flex h-full flex-col rounded-md">
      <slot />
    </span>
  </NuxtLink>
  <button
    v-else
    ref="button"
    :type="type"
    :class="[classes, { block: to }]"
    :disabled="disabled || loading"
    :aria-busy="loading || undefined"
    :title="title || undefined"
    @click="emit('click', $event)">
    <!-- loading: a spinner beside the label, so a slow wait (an AI read) visibly is one -->
    <span
      v-if="loading"
      class="relative z-10 flex h-full items-center justify-center gap-2 rounded-md"
      data-testid="button-loading">
      <LoaderCircle
        class="w-4 h-4 shrink-0 animate-spin motion-reduce:animate-none"
        aria-hidden="true" />
      <span class="flex flex-col"><slot /></span>
    </span>
    <span v-else class="relative z-10 flex h-full flex-col rounded-md">
      <slot />
    </span>
  </button>
</template>

<script setup lang="ts">
import type { PropType } from 'vue';
import type { RouteLocationRaw } from 'vue-router';
import { LoaderCircle } from 'lucide-vue-next';
import { useElementHover } from '@vueuse/core';

const props = defineProps({
  bgColour: {
    type: String,
    default: 'bg-primary-500'
  },
  textColour: {
    type: String,
    default: 'text-white'
  },
  animationColour: {
    type: String,
    default: 'bg-primary-400'
  },
  loading: {
    type: Boolean,
    default: false
  },
  disabled: {
    type: Boolean,
    default: false
  },
  wrap: {
    type: Boolean,
    default: false
  },
  title: {
    type: String,
    default: ''
  },
  equalPadding: {
    type: Boolean,
    default: false
  },
  /** Fills its container's width, as the old <div> did in normal flow. */
  block: {
    type: Boolean,
    default: false
  },
  type: {
    type: String as PropType<'button' | 'submit' | 'reset'>,
    default: 'button'
  },
  /** Renders a link to this destination instead of a button. */
  to: {
    type: [String, Object] as PropType<RouteLocationRaw>,
    default: undefined
  }
});

const emit = defineEmits<{
  (e: 'click', event: Event): void;
}>();

// ** Data & Refs **
const button = ref<HTMLElement | null>(null);
const isHovered = useElementHover(button);

const backgroundColour = computed<string>(() => {
  // a loading button keeps its colour: greyed out, a long wait reads as a dead button
  if (props.loading) {
    return props.bgColour;
  }
  if (props.disabled) {
    return 'bg-slate-400 opacity-50';
  }
  return isHovered.value ? props.animationColour : props.bgColour;
});

const classes = computed(() => [
  'relative overflow-hidden rounded-lg select-none transition-all duration-700 ease-in-out font-bold text-center shadow-md',
  backgroundColour.value,
  props.loading ? 'cursor-wait' : props.disabled ? 'cursor-not-allowed' : 'cursor-pointer',
  props.textColour,
  { 'whitespace-nowrap': !props.wrap, 'w-full': props.block },
  props.equalPadding ? 'p-2' : 'px-4 py-2'
]);
</script>
