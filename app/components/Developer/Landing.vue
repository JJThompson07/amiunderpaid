<template>
  <section class="relative max-w-5xl mx-auto px-4 pt-24 pb-16">
    <div class="max-w-3xl mx-auto text-center">
      <span
        class="inline-block mb-6 px-3 py-1 text-xs font-bold tracking-wide uppercase rounded-full bg-primary-100 text-primary-700">
        {{ $t('developers.landing.badge') }}
      </span>
      <h1 class="text-4xl md:text-5xl font-bold tracking-tight text-slate-900">
        {{ $t('developers.landing.title') }}
      </h1>
      <p class="mt-6 text-lg leading-relaxed text-slate-600">
        {{ $t('developers.landing.body') }}
      </p>
      <div class="flex flex-wrap justify-center gap-4 mt-10">
        <NuxtLink
          to="/signup"
          class="px-6 py-3 text-sm font-bold text-white rounded-lg shadow-md bg-primary-600 hover:bg-primary-700 transition-colors">
          {{ $t('developers.landing.cta-primary') }}
        </NuxtLink>
        <NuxtLink
          to="/docs"
          class="px-6 py-3 text-sm font-bold bg-white border rounded-lg border-slate-300 hover:bg-slate-50 transition-colors">
          {{ $t('developers.landing.cta-secondary') }}
        </NuxtLink>
      </div>
      <p class="mt-4 text-sm text-slate-500">{{ $t('developers.landing.free-note') }}</p>
    </div>

    <div class="grid gap-6 mt-20 md:grid-cols-3">
      <div
        v-for="feature in FEATURES"
        :key="feature"
        class="p-6 bg-white border rounded-2xl border-slate-200">
        <h2 class="font-bold text-slate-900">
          {{ $t(`developers.landing.features.${feature}.title`) }}
        </h2>
        <p class="mt-2 text-sm leading-relaxed text-slate-600">
          {{ $t(`developers.landing.features.${feature}.body`) }}
        </p>
      </div>
    </div>

    <div class="mt-16">
      <h2 class="text-sm font-bold tracking-wider uppercase text-slate-500">
        {{ $t('developers.landing.example-title') }}
      </h2>
      <pre
        class="p-4 mt-2 overflow-x-auto text-xs text-left text-slate-100 rounded-xl bg-slate-900"><code>{{ EXAMPLE }}</code></pre>
    </div>
  </section>
</template>

<script setup lang="ts">
const FEATURES = ['roles', 'pay', 'geo'] as const;

const EXAMPLE = `curl "https://api.benchmarkmyrole.com/v1/benchmark?role=software%20developer&location=M1&salary=52000" \\
  -H "Authorization: Bearer $BMR_API_KEY"`;
</script>
