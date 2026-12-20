<template>
  <div class="flex items-start min-w-0 gap-3">
    <span class="grid w-10 h-10 rounded-xl place-items-center shrink-0" :class="TONES[tone]">
      <component :is="icon" class="w-5 h-5" />
    </span>
    <div>
      <h2 class="text-lg font-black text-slate-900">{{ title }}</h2>
      <p class="mt-0.5 text-xs leading-relaxed text-slate-500">{{ body }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
// A section's icon, heading and one-line explanation on /account/profile (openspec
// cv-confirm-form).
import type { Component, PropType } from 'vue';

defineProps({
  icon: { type: [Object, Function] as PropType<Component>, required: true },
  tone: { type: String as PropType<'primary' | 'secondary' | 'warning'>, default: 'primary' },
  title: { type: String, required: true },
  body: { type: String, required: true }
});

const TONES = {
  primary: 'bg-primary-100 text-primary-700',
  secondary: 'bg-secondary-100 text-secondary-700',
  warning: 'bg-warning-100 text-warning-800'
};
</script>
