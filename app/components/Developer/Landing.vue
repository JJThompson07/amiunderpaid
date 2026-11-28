<template>
  <section class="relative max-w-3xl mx-auto px-4 pt-24 pb-16 text-center">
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
    <a
      href="https://www.amiunderpaid.co.uk"
      class="inline-block mt-10 px-6 py-3 text-sm font-bold text-white rounded-lg shadow-md bg-primary-600 hover:bg-primary-700 transition-colors">
      {{ $t('developers.landing.cta') }}
    </a>
  </section>
</template>
