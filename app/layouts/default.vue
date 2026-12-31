<template>
  <div class="flex flex-col min-h-screen font-sans text-slate-900 bg-slate-50">
    <!-- Navbar -->
    <header
      class="fixed top-0 left-0 right-0 z-50 transition-all duration-300 border-b bg-white/80 backdrop-blur-md border-slate-200/50">
      <!-- in normal flow, so nothing overlaps: below 1024px everything is in the menu button -->
      <div class="flex items-center justify-between gap-4 min-h-16 px-4 md:px-8 py-2">
        <!-- Logo -->
        <NuxtLink
          href="/"
          class="flex items-center gap-2 shrink-0"
          :title="$t('navbar.home')"
          @click="openMenu = false">
          <div
            class="flex items-center gap-1 text-xl font-bold tracking-tight text-primary-600 select-none rounded-xl bg-slate-100/50">
            <img src="/amiunderpaid-logo.png" class="h-12 w-12" alt="amiunderpaid" />
          </div>
        </NuxtLink>

        <!-- Nav -->
        <LazyAmINavBar v-if="!isCompact" class="min-w-0" />

        <!-- CTA -->
        <div class="flex items-center justify-end gap-4 shrink-0">
          <AccountHeaderLinks v-if="!isCompact" />
          <AmIButton
            v-if="isAdmin"
            bg-colour="bg-transparent"
            text-colour="text-slate-600"
            animation-colour="bg-primary-400"
            title="Sign out"
            @click="handleLogout"
            >{{ $t('buttons.sign-out') }}</AmIButton
          >
          <button
            v-if="isCompact"
            class="p-1"
            :aria-label="$t('navbar.menu')"
            data-testid="menu-button"
            @click="openMenu = !openMenu">
            <MenuIcon v-if="!openMenu" class="w-5 h-5" />
            <XIcon v-else class="w-5 h-5" />
          </button>
        </div>
      </div>
    </header>

    <LazyAmINavBar v-if="openMenu && isCompact" :is-mobile="true" @close="openMenu = false" />

    <!-- Main Content -->
    <!-- flex column so the account pages' tint can reach the footer; *:w-full keeps each page
         root full width, as in block layout (a flex item with mx-auto shrinks to its content) -->
    <div class="flex flex-col flex-1 *:w-full">
      <slot />
    </div>

    <!-- Simple Footer -->
    <footer class="py-8 text-sm text-center bg-white border-t border-slate-200 text-slate-400">
      <p>
        &copy;
        {{ $t('common.footer.copy') }}
      </p>
      <div class="mt-4 flex justify-center gap-6 items-center">
        <NuxtLink
          to="/privacy-policy"
          class="text-xs text-slate-400 hover:text-slate-600 transition-colors">
          {{ $t('navbar.privacy-policy') }}
        </NuxtLink>
        <NuxtLink
          to="/frequently-asked-questions"
          class="text-xs text-slate-400 hover:text-slate-600 transition-colors">
          {{ $t('navbar.faq') }}
        </NuxtLink>
        <AmIBenchmarkMyRoleCta
          placement="footer"
          class="text-xs font-bold text-slate-500 hover:text-primary-600 transition-colors" />
      </div>
    </footer>

    <SectionSharedCookieBanner />
    <!-- the path dive's progress, on every page while a plan is written (openspec paths-dive);
         per visitor, so after hydration only -->
    <ClientOnly>
      <ToastPathDive />
    </ClientOnly>
    <ToastNotification
      v-model="toastState.isOpen"
      :title="toastState.title"
      :message="toastState.message"
      :type="toastState.type" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { MenuIcon, XIcon } from 'lucide-vue-next';
import type { Link, Meta } from '@unhead/vue';
import { countryOrigin } from '~~/shared/utils/hostRouting';
const { isAdmin } = useUserRole();
const { locale } = useI18n();

const route = useRoute();
const { toastState } = useSystemToast();

const { isDesktop } = useViewport();

const i18nHead = useLocaleHead({
  seo: true // This single flag now handles SEO and direction attributes
});

const { logout } = useAdminAuth();

const isMounted = ref(false);
onMounted(() => {
  isMounted.value = true;
});
// the full menu needs 1024px: narrower screens get the menu button, which holds every link
const isCompact = computed(() => isMounted.value && !isDesktop.value);

const openMenu = ref<boolean>(false);

const handleLogout = async (): Promise<void> => {
  await logout();
  await navigateTo('/');
};

useHead({
  htmlAttrs: {
    lang: computed(() => locale.value || i18nHead.value.htmlAttrs?.lang),
    dir: computed(() => i18nHead.value.htmlAttrs?.dir as 'ltr' | 'rtl' | 'auto' | undefined)
  },
  // @nuxtjs/i18n types `i18nHead.value.link` as the untyped `MetaAttrs` (Record<string, string>)
  // shape, which cannot structurally satisfy unhead's strict per-`rel` discriminated `Link`
  // union; the runtime shape is verified correct below, so the return is cast via `unknown`.
  link: computed((): Link[] => {
    // 1. Extract the links Nuxt i18n generates, but filter out rogue canonicals
    let i18nLinks = (i18nHead.value.link || []).filter((l) => l.rel !== 'canonical');

    const cleanPath = route.path === '/' ? '' : route.path;

    // Country-scoped pages (/salary|/jobs/<title>/<country>, and /explorer through its page
    // meta) are ISR-cached and host-blind, so their domain comes from the route (design D6)
    const scopedCountry = route.params.country ?? route.meta.country;
    const routeCountry = typeof scopedCountry === 'string' ? scopedCountry.toLowerCase() : null;

    // ✨ 2. Build a rock-solid SSR base URL (No more localhost leaks!)
    const baseUrl = countryOrigin(
      routeCountry ?? (locale.value === 'en-GB' ? 'uk' : 'usa'),
      import.meta.dev
    );

    // 3. Explicit multi-domain alternates. Not for country-scoped pages: a UK and a USA result
    // page describe different data, so neither is a locale variant of the other
    // Remove i18n's generated alternates to prevent conflicting rules
    i18nLinks = i18nLinks.filter((l) => l.rel !== 'alternate');

    if (!import.meta.dev && !routeCountry) {
      i18nLinks.push(
        {
          rel: 'alternate',
          hreflang: 'en-GB',
          href: `https://www.amiunderpaid.co.uk${cleanPath}`
        },
        { rel: 'alternate', hreflang: 'en-US', href: `https://www.amiunderpaid.com${cleanPath}` },
        {
          rel: 'alternate',
          hreflang: 'x-default',
          href: `https://www.amiunderpaid.com${cleanPath}`
        }
      );
    }

    return [
      ...i18nLinks,
      // ✨ 4. Force the absolute, correct Canonical URL using our bulletproof baseUrl
      { rel: 'canonical', href: `${baseUrl}${cleanPath || '/'}` },
      { rel: 'icon', type: 'image/x-icon', href: '/amiunderpaid-favicon.ico' }
    ] as unknown as Link[];
  }),
  // Same untyped `MetaAttrs` (Record<string, string>) shape from @nuxtjs/i18n cannot
  // structurally satisfy unhead's strict per-`name`/`property` `Meta` union.
  meta: computed((): Meta[] => [...(i18nHead.value.meta || [])] as unknown as Meta[])
});
</script>

<style scoped></style>
