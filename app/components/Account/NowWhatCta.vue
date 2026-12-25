<template>
  <div
    class="p-6 text-white shadow-xl md:p-8 rounded-3xl bg-linear-to-br from-primary-600 to-primary-800"
    data-testid="now-what-cta">
    <h2 class="text-2xl font-black">{{ $t('account.now-what.title') }}</h2>
    <template v-if="user">
      <p class="mt-2 text-sm text-primary-50">{{ $t('account.now-what.signed-in-body') }}</p>
      <NuxtLink
        to="/account"
        class="inline-block px-5 py-3 mt-5 text-sm font-bold bg-white rounded-xl text-primary-700 hover:bg-primary-50"
        data-testid="now-what-account"
        @click="carry">
        {{ $t('account.now-what.account') }}
      </NuxtLink>
    </template>
    <template v-else>
      <p class="mt-2 text-sm text-primary-50">{{ $t('account.now-what.body') }}</p>
      <div class="flex flex-wrap items-center gap-4 mt-5">
        <NuxtLink
          to="/account/signup"
          class="px-5 py-3 text-sm font-bold bg-white rounded-xl text-primary-700 hover:bg-primary-50"
          data-testid="now-what-signup"
          @click="carry">
          {{ $t('account.now-what.signup') }}
        </NuxtLink>
        <NuxtLink
          to="/account/login"
          class="text-sm font-bold text-white underline underline-offset-4 hover:text-primary-100"
          data-testid="now-what-login"
          @click="carry">
          {{ $t('account.now-what.login') }}
        </NuxtLink>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { useCurrentUser } from 'vuefire';

// "Now what?" on a UK result page (openspec consumer-profile). The page mounts it inside
// <ClientOnly>. The search is carried to onboarding in memory, never in the URL, so the
// visitor's salary stays out of links, history and analytics (CODE_STANDARDS §9.8).
// `title` is what the visitor searched (kept as their job title); `matchedRole` is the SOC group
// it resolved to, shown in the Matched role box (openspec profile-matched-role). `workRegionGss`
// is the search's UK region, pre-filling "Where you work" (openspec money-and-place).
const props = defineProps<{
  title: string;
  socCode?: string;
  matchedRole?: string;
  workRegionGss?: string;
  salary?: number;
}>();

const user = useCurrentUser();
const { setProfilePrefill } = useConsumerAccount();

const carry = (): void => {
  setProfilePrefill({
    title: props.title,
    ...(props.socCode ? { socCode: props.socCode } : {}),
    ...(props.socCode && props.matchedRole ? { matchedRole: props.matchedRole } : {}),
    ...(props.workRegionGss ? { workRegionGss: props.workRegionGss } : {}),
    ...(props.salary && props.salary > 0 ? { salary: props.salary } : {})
  });
};
</script>
