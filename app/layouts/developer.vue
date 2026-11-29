<template>
  <div
    class="theme-benchmarkmyrole flex flex-col min-h-screen font-sans text-slate-900 bg-slate-50">
    <header class="relative z-10 border-b bg-white/80 backdrop-blur-md border-slate-200/50">
      <div class="flex items-center min-h-16 px-4 md:px-8 py-2">
        <NuxtLink href="/" :title="$t('developers.nav.home')">
          <img src="/benchmarkmyrole-logo.png" class="h-12 w-12" alt="BenchmarkMyRole" />
        </NuxtLink>
      </div>
    </header>

    <main class="flex-1">
      <slot />
    </main>

    <footer
      class="relative z-10 py-8 text-sm text-center bg-white border-t border-slate-200 text-slate-400">
      <p>&copy; {{ $t('developers.footer.copy') }}</p>
    </footer>
  </div>
</template>

<script setup lang="ts">
const { locale, t } = useI18n();

// The developer site has a single page and its own domain, so nothing here is brand-switched
useHead({
  // default.vue sets lang via useLocaleHead; this layout has to set it itself
  htmlAttrs: { class: 'theme-benchmarkmyrole', lang: () => locale.value || 'en-GB' },
  title: (): string => t('developers.meta.title'),
  meta: [{ name: 'description', content: (): string => t('developers.meta.description') }],
  link: [
    { rel: 'canonical', href: 'https://www.benchmarkmyrole.com/' },
    { rel: 'icon', type: 'image/x-icon', href: '/benchmarkmyrole-favicon.ico' }
  ]
});
</script>
