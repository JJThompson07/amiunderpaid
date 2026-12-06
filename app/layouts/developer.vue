<template>
  <div
    class="theme-benchmarkmyrole flex flex-col min-h-screen font-sans text-slate-900 bg-slate-50">
    <header class="relative z-10 border-b bg-white/80 backdrop-blur-md border-slate-200/50">
      <div class="flex flex-wrap items-center gap-x-6 gap-y-2 min-h-16 px-4 md:px-8 py-2">
        <NuxtLink href="/" :title="$t('developers.nav.home')">
          <img src="/benchmarkmyrole-logo.png" class="h-12 w-12" alt="BenchmarkMyRole" />
        </NuxtLink>
        <nav class="flex flex-wrap items-center flex-1 gap-4 text-sm font-semibold text-slate-600">
          <NuxtLink
            v-for="link in LINKS"
            :key="link"
            :to="`/${link}`"
            class="hover:text-primary-600"
            active-class="text-primary-600">
            {{ $t(`developers.nav.${link}`) }}
          </NuxtLink>
          <!-- the way back to the consumer site, which links here from its nav and footer -->
          <a
            :href="AMIUNDERPAID_LINKS.nav"
            rel="noopener"
            :title="$t('developers.nav.amiunderpaid-title')"
            class="whitespace-nowrap hover:text-primary-600"
            data-testid="amiunderpaid-link-nav">
            {{ $t('developers.nav.amiunderpaid') }}
          </a>
        </nav>
        <!-- the auth state only exists in the browser, so it never renders during SSR -->
        <ClientOnly>
          <div class="flex items-center gap-3 text-sm font-semibold">
            <template v-if="user">
              <NuxtLink to="/dashboard" class="text-slate-600 hover:text-primary-600">
                {{ $t('developers.nav.dashboard') }}
              </NuxtLink>
              <button type="button" class="text-slate-500 hover:text-slate-800" @click="logout">
                {{ $t('developers.nav.signout') }}
              </button>
            </template>
            <template v-else>
              <NuxtLink to="/login" class="text-slate-600 hover:text-primary-600">
                {{ $t('developers.nav.login') }}
              </NuxtLink>
              <NuxtLink
                to="/signup"
                class="px-3 py-1.5 text-white rounded-lg bg-primary-600 hover:bg-primary-700">
                {{ $t('developers.nav.signup') }}
              </NuxtLink>
            </template>
          </div>
        </ClientOnly>
      </div>
    </header>

    <main class="flex-1">
      <slot />
    </main>

    <footer
      class="relative z-10 py-8 px-4 text-sm text-center bg-white border-t border-slate-200 text-slate-400">
      <p>&copy; {{ $t('developers.footer.copy') }}</p>
      <p class="mt-1 text-xs">{{ $t('developers.footer.contains-ons') }}</p>
      <div class="flex flex-wrap items-center justify-center mt-3 gap-x-4 gap-y-1 text-xs">
        <a
          :href="AMIUNDERPAID_LINKS.footer"
          rel="noopener"
          class="font-semibold text-primary-700 hover:text-primary-800 transition-colors"
          data-testid="amiunderpaid-link-footer">
          {{ $t('developers.footer.amiunderpaid') }}
        </a>
        <NuxtLink
          to="/privacy-policy"
          class="text-slate-400 hover:text-slate-600 transition-colors">
          {{ $t('navbar.privacy-policy') }}
        </NuxtLink>
      </div>
    </footer>

    <SectionSharedCookieBanner />
    <ToastNotification
      v-model="toastState.isOpen"
      :title="toastState.title"
      :message="toastState.message"
      :type="toastState.type" />
  </div>
</template>

<script setup lang="ts">
import { useCurrentUser } from 'vuefire';
import { amiUnderpaidUrl } from '~~/shared/utils/crossBrand';

const LINKS = ['docs', 'pricing', 'playground'] as const;
// the local site under `pnpm dev`, so a click stays in the local app
const AMIUNDERPAID_LINKS = {
  nav: amiUnderpaidUrl('bmr-nav', import.meta.dev),
  footer: amiUnderpaidUrl('bmr-footer', import.meta.dev)
};

const { locale, t } = useI18n();
const route = useRoute();
const user = useCurrentUser();
const { signOut } = useDeveloperAccount();
const { toastState } = useSystemToast();

const logout = async (): Promise<void> => {
  await signOut();
  await navigateTo('/');
};

// Every portal page lives only on benchmarkmyrole (amiunderpaid redirects them at the edge), and
// none is ISR-cached, so the canonical comes from the path alone
useHead({
  // default.vue sets lang via useLocaleHead; this layout has to set it itself
  htmlAttrs: { class: 'theme-benchmarkmyrole', lang: () => locale.value || 'en-GB' },
  title: (): string => t('developers.meta.title'),
  meta: [{ name: 'description', content: (): string => t('developers.meta.description') }],
  link: [
    { rel: 'canonical', href: (): string => `https://www.benchmarkmyrole.com${route.path}` },
    { rel: 'icon', type: 'image/x-icon', href: '/benchmarkmyrole-favicon.ico' }
  ]
});
</script>
