<template>
  <!-- The consumer account pages' wide container over a soft tint (openspec account-layout). The
       tint lives here, not in the layout, so no other page gets it. pt-24 clears the fixed header.
       Every signed-in account page uses it, so the side menu and the breadcrumbs live here too
       (openspec account-navigation); the login and sign-up pages don't, and get neither. -->
  <div class="flex-1 bg-secondary-100/60" data-testid="account-page-shell">
    <section class="max-w-7xl px-4 pt-24 pb-12 mx-auto md:px-8">
      <div
        class="grid items-start gap-4 min-[900px]:gap-6 min-[900px]:grid-cols-[15rem_minmax(0,1fr)]">
        <AccountSideMenu />
        <div class="min-w-0 space-y-6" data-testid="account-page-content">
          <nav
            v-if="breadcrumbs.length"
            :aria-label="$t('account.nav.breadcrumbs-label')"
            data-testid="account-breadcrumbs">
            <!-- one line on a phone, so the page starts near the top: the group's name, which
                 isn't a link, shows from sm, and a long name ends in an ellipsis -->
            <ol
              class="flex items-center min-w-0 text-sm font-semibold sm:flex-wrap gap-x-1.5 text-slate-600">
              <li
                v-for="(crumb, index) in breadcrumbs"
                :key="index"
                class="items-center min-w-0 gap-1.5"
                :class="[
                  crumb.to || crumb.current ? 'flex' : 'hidden sm:flex',
                  index === 0 ? 'shrink-0' : ''
                ]">
                <ChevronRightIcon
                  v-if="index > 0"
                  class="w-4 h-4 shrink-0 text-slate-500"
                  aria-hidden="true" />
                <!-- only the last crumb is the page: the router would mark My CVs current on
                     /account/cvs?cv=, as it compares paths, not queries -->
                <NuxtLink
                  v-if="crumb.to"
                  :to="crumb.to"
                  aria-current="false"
                  class="block truncate min-h-11 leading-11 text-primary-700 hover:text-primary-800 hover:underline"
                  :data-testid="`account-breadcrumb-${index}`">
                  {{ crumb.label }}
                </NuxtLink>
                <span
                  v-else
                  class="block truncate min-h-11 leading-11"
                  :class="crumb.current ? 'font-extrabold text-slate-900' : ''"
                  :aria-current="crumb.current ? 'page' : undefined"
                  :data-testid="`account-breadcrumb-${index}`">
                  {{ crumb.label }}
                </span>
              </li>
            </ol>
          </nav>
          <slot />
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { ChevronRightIcon } from 'lucide-vue-next';
import type { PropType } from 'vue';
import { buildAccountBreadcrumbs } from '~/helpers/accountNav';

const props = defineProps({
  /** A name the page already loaded for its last breadcrumb: a saved CV's, a report's, a plan's. */
  breadcrumbTail: { type: String as PropType<string | null>, default: null }
});

const route = useRoute();
const { t } = useI18n();
const breadcrumbs = computed(() =>
  buildAccountBreadcrumbs({
    path: route.fullPath,
    tail: props.breadcrumbTail,
    t: (key) => t(key)
  })
);
</script>
