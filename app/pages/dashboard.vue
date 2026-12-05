<template>
  <div class="max-w-5xl px-4 py-12 mx-auto space-y-8">
    <h1 class="text-3xl font-black text-slate-900">{{ $t('developers.dashboard.title') }}</h1>

    <DeveloperVerifyEmail v-if="user && !user.emailVerified" @verified="load" />

    <p v-if="loading" class="text-sm text-slate-500" role="status">
      {{ $t('developers.dashboard.loading') }}
    </p>

    <template v-else>
      <!-- Usage -->
      <section v-if="usage" class="p-6 bg-white border rounded-3xl border-slate-200">
        <h2 class="text-lg font-bold text-slate-900">
          {{ $t('developers.dashboard.usage.title') }}
        </h2>
        <p class="mt-1 text-xs text-slate-500">
          {{ $t('developers.dashboard.usage.month', { month: usage.month }) }}
        </p>
        <p class="mt-4 text-2xl font-black text-slate-900" data-testid="usage">
          {{
            usage.included === null
              ? $t('developers.dashboard.usage.count', { used: format(usage.used) })
              : $t('developers.dashboard.usage.of', {
                  used: format(usage.used),
                  included: format(usage.included)
                })
          }}
        </p>
        <div
          v-if="usage.included !== null"
          class="h-2 mt-3 overflow-hidden rounded-full bg-slate-100"
          role="progressbar"
          :aria-valuenow="usage.used"
          :aria-valuemax="usage.included">
          <div
            class="h-full rounded-full transition-all"
            :class="usage.used >= usage.included ? 'bg-amber-500' : 'bg-primary-500'"
            :style="{
              width: `${Math.min(100, (usage.used / Math.max(1, usage.included)) * 100)}%`
            }" />
        </div>
        <p v-if="usage.bonus > 0" class="mt-3 text-xs text-slate-500" data-testid="usage-bonus">
          {{ $t('developers.dashboard.usage.bonus', { bonus: format(usage.bonus) }, usage.bonus) }}
        </p>
        <p v-if="usage.family === 'free'" class="mt-3 text-xs text-slate-500">
          {{ $t('developers.dashboard.usage.free-stop') }}
        </p>
        <!-- an overdue payment is capped at the allowance (server/utils/api/metering.ts) -->
        <p v-else-if="usage.overdue" class="mt-3 text-xs text-slate-500">
          {{ $t('developers.dashboard.usage.overdue-stop') }}
        </p>
        <p v-else-if="usage.family !== 'enterprise' && plans" class="mt-3 text-xs text-slate-500">
          {{ $t('developers.dashboard.usage.overage', { rate: plans.overageGbpPer1000 }) }}
        </p>
        <p v-if="!usage.complete" class="mt-2 text-xs text-amber-700">
          {{ $t('developers.dashboard.usage.incomplete') }}
        </p>
      </section>

      <!-- Keys -->
      <section class="p-6 bg-white border rounded-3xl border-slate-200">
        <h2 class="text-lg font-bold text-slate-900">
          {{ $t('developers.dashboard.keys.title') }}
        </h2>

        <p v-if="!keys.length" class="mt-3 text-sm text-slate-500">
          {{ $t('developers.dashboard.keys.empty') }}
        </p>
        <ul v-else class="mt-4 divide-y divide-slate-100" data-testid="key-list">
          <li
            v-for="key in keys"
            :key="key.id"
            class="flex flex-wrap items-center justify-between gap-3 py-3">
            <div>
              <p class="font-semibold text-slate-900">{{ key.name }}</p>
              <p class="font-mono text-xs text-slate-500">{{ key.masked }}</p>
              <p class="text-xs text-slate-400">
                {{ $t('developers.dashboard.keys.created', { date: formatDate(key.createdAt) }) }} ·
                {{
                  key.lastUsedAt
                    ? $t('developers.dashboard.keys.last-used', {
                        date: formatDate(key.lastUsedAt)
                      })
                    : $t('developers.dashboard.keys.never-used')
                }}
              </p>
            </div>
            <span
              v-if="key.revokedAt"
              class="px-2 py-1 text-xs font-bold rounded-full bg-slate-100 text-slate-500">
              {{ $t('developers.dashboard.keys.revoked') }}
            </span>
            <button
              v-else
              type="button"
              :disabled="busy"
              class="px-3 py-1 text-sm font-bold text-red-600 rounded-lg hover:bg-red-50 disabled:opacity-50"
              @click="revoke(key.id)">
              {{ $t('developers.dashboard.keys.revoke') }}
            </button>
          </li>
        </ul>

        <form
          v-if="user?.emailVerified"
          class="flex flex-wrap items-end gap-3 mt-6"
          @submit.prevent="create">
          <label class="flex-1 min-w-48">
            <span class="text-xs font-bold tracking-wider uppercase text-slate-500">
              {{ $t('developers.dashboard.keys.name-label') }}
            </span>
            <input
              v-model="keyName"
              maxlength="60"
              :placeholder="$t('developers.dashboard.keys.name-placeholder')"
              class="w-full px-3 py-2 mt-1 text-sm border rounded-lg border-slate-200" />
          </label>
          <button
            type="submit"
            :disabled="busy || atKeyLimit"
            class="px-4 py-2 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700 disabled:opacity-50">
            {{ $t('developers.dashboard.keys.create') }}
          </button>
        </form>
        <p v-if="atKeyLimit && usage" class="mt-2 text-xs text-slate-500">
          {{ $t('developers.dashboard.keys.limit', { count: usage.maxKeys }, usage.maxKeys) }}
        </p>
        <p class="mt-2 text-xs text-slate-400">{{ $t('developers.dashboard.keys.revoke-note') }}</p>
      </section>

      <!-- Plan -->
      <section v-if="usage" class="p-6 bg-white border rounded-3xl border-slate-200">
        <h2 class="text-lg font-bold text-slate-900">
          {{ $t('developers.dashboard.plan.title') }}
        </h2>
        <p class="mt-2 text-sm text-slate-700" data-testid="current-plan">
          <template v-if="usage.family === 'enterprise'">
            {{ $t('developers.dashboard.plan.enterprise') }}
          </template>
          <template v-else>
            {{
              $t('developers.dashboard.plan.current', {
                name: $t(`developers.pricing.families.${usage.family}.name`),
                included: $t('developers.pricing.included', { count: format(levelIncluded) })
              })
            }}
          </template>
        </p>
        <p v-if="usage.overdue" class="mt-2 text-sm text-red-600">
          {{ $t('developers.dashboard.plan.past-due') }}
        </p>

        <!-- Free → choose a paid level -->
        <template v-if="usage.family === 'free' && plans">
          <p v-if="!plans.checkoutEnabled" class="mt-3 text-sm text-slate-500">
            {{ $t('developers.dashboard.plan.unavailable') }}
          </p>
          <div v-else class="grid gap-4 mt-5 md:grid-cols-2">
            <DeveloperPlanCard
              v-for="family in PAID_FAMILIES"
              :key="family"
              :family="family"
              :levels="plans.plans.filter((plan) => plan.family === family)"
              :overage-gbp-per1000="plans.overageGbpPer1000">
              <template #default="{ level }">
                <button
                  type="button"
                  :disabled="busy || !user?.emailVerified"
                  class="w-full px-4 py-3 mt-6 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700 disabled:opacity-50"
                  @click="upgrade(level)">
                  {{ $t('developers.dashboard.plan.upgrade') }}
                </button>
              </template>
            </DeveloperPlanCard>
          </div>
          <p v-if="plans.checkoutEnabled" class="mt-3 text-xs text-slate-500">
            {{ $t('developers.pricing.billing') }}
          </p>
        </template>

        <!-- Hobby/Team → billing portal and level changes -->
        <div v-else-if="usage.family !== 'enterprise'" class="flex flex-wrap items-end gap-3 mt-5">
          <button
            type="button"
            :disabled="busy"
            class="px-4 py-2 text-sm font-bold border rounded-lg border-slate-300 hover:bg-slate-50 disabled:opacity-50"
            @click="manageBilling">
            {{ $t('developers.dashboard.plan.manage') }}
          </button>
          <form
            v-if="plans?.checkoutEnabled"
            class="flex flex-wrap items-end gap-3"
            @submit.prevent="changeTo">
            <label>
              <span class="block text-xs font-bold tracking-wider uppercase text-slate-500">
                {{ $t('developers.dashboard.plan.change') }}
              </span>
              <select
                v-model="targetLevel"
                class="px-3 py-2 mt-1 text-sm bg-white border rounded-lg border-slate-200">
                <option v-for="plan in otherPaidLevels" :key="plan.level" :value="plan.level">
                  {{ $t(`developers.pricing.families.${plan.family}.name`) }} ·
                  {{
                    $t('developers.pricing.included', { count: format(plan.monthlyIncluded ?? 0) })
                  }}
                  · {{ $t('developers.pricing.per-month', { price: plan.priceGbp }) }}
                </option>
              </select>
            </label>
            <button
              type="submit"
              :disabled="busy || !targetLevel"
              class="px-4 py-2 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700 disabled:opacity-50">
              {{ $t('developers.dashboard.plan.change-submit') }}
            </button>
            <p class="w-full text-xs text-slate-500">
              {{ $t('developers.dashboard.plan.change-note') }}
            </p>
          </form>
        </div>
      </section>
    </template>

    <ModalApiKeyCreated v-model="showCreated" :api-key="createdKey" />
  </div>
</template>

<script setup lang="ts">
import type { PlansResponse } from '~~/server/api/developer/plans.get';
import type { DeveloperKey, DeveloperUsage } from '~/composables/useDeveloperAccount';

definePageMeta({ layout: 'developer', middleware: ['developer'] });
const { t } = useI18n();
useHead({ title: () => t('developers.meta.pages.dashboard') });

const PAID_FAMILIES = ['hobby', 'team'] as const;

const account = useDeveloperAccount();
const { user } = account;
const { showToast } = useSystemToast();
const route = useRoute();

const loading = ref(true);
const busy = ref(false);
const keys = ref<DeveloperKey[]>([]);
const usage = ref<DeveloperUsage | null>(null);
const plans = ref<PlansResponse | null>(null);
const keyName = ref('');
const createdKey = ref('');
const showCreated = ref(false);
const targetLevel = ref('');

// The level's own monthly allowance: `usage.included` is this month's, which a first part-month
// or a mid-month level change makes different
const levelIncluded = computed(
  () =>
    plans.value?.plans.find((plan) => plan.level === usage.value?.plan)?.monthlyIncluded ??
    usage.value?.included ??
    0
);

const format = (count: number): string => count.toLocaleString('en-GB');
const formatDate = (iso: string | null): string =>
  iso ? new Date(iso).toLocaleDateString('en-GB', { dateStyle: 'medium' }) : '';

const activeKeys = computed(() => keys.value.filter((key) => !key.revokedAt).length);
const atKeyLimit = computed(() => !!usage.value && activeKeys.value >= usage.value.maxKeys);
const otherPaidLevels = computed(() =>
  (plans.value?.plans ?? []).filter(
    (plan) =>
      (plan.family === 'hobby' || plan.family === 'team') && plan.level !== usage.value?.plan
  )
);

const fail = (error: unknown): void => {
  showToast(t('developers.toast.error'), account.errorMessage(error), 'error');
};

// The account endpoint is rate limited, so it's only called when the account is missing (a user
// who signed up before the portal, or whose sign-up call failed)
const readUsage = async (): Promise<DeveloperUsage> => {
  try {
    return await account.getUsage();
  } catch (error) {
    if ((error as { statusCode?: number }).statusCode !== 404) {
      throw error;
    }
    await account.ensureAccount();
    return account.getUsage();
  }
};

const load = async (): Promise<void> => {
  try {
    const [usageResult, keyResult, planResult] = await Promise.all([
      readUsage(),
      account.listKeys(),
      $fetch<PlansResponse>('/api/developer/plans')
    ]);
    usage.value = usageResult;
    keys.value = keyResult.keys;
    plans.value = planResult;
    // Keep the level picker on a real option: the first other paid level, until one is chosen
    if (!otherPaidLevels.value.some((plan) => plan.level === targetLevel.value)) {
      targetLevel.value = otherPaidLevels.value[0]?.level ?? '';
    }
  } catch (error) {
    fail(error);
  } finally {
    loading.value = false;
  }
};

const act = async (action: () => Promise<void>): Promise<void> => {
  busy.value = true;
  try {
    await action();
  } catch (error) {
    fail(error);
  } finally {
    busy.value = false;
  }
};

const create = (): Promise<void> =>
  act(async () => {
    const created = await account.createKey(keyName.value.trim());
    createdKey.value = created.key;
    showCreated.value = true;
    keyName.value = '';
    await load();
  });

const revoke = (id: string): Promise<void> =>
  act(async () => {
    await account.revokeKey(id);
    showToast(t('developers.toast.success'), t('developers.toast.key-revoked'), 'success');
    await load();
  });

const upgrade = (level: string): Promise<void> =>
  act(async () => {
    const { url } = await account.startCheckout(level);
    if (url) {
      window.location.assign(url);
    }
  });

const manageBilling = (): Promise<void> =>
  act(async () => {
    const { url } = await account.openBillingPortal();
    window.location.assign(url);
  });

const LEVEL_RELOAD_ATTEMPTS = 5;
const LEVEL_RELOAD_DELAY_MS = 1500;
// stops the level check when the user leaves the page
let unmounted = false;
onBeforeUnmount(() => {
  unmounted = true;
});

const changeTo = (): Promise<void> =>
  act(async () => {
    const level = targetLevel.value;
    await account.changeLevel(level);
    // the toast says the change shows once billing confirms it
    showToast(t('developers.toast.success'), t('developers.dashboard.plan.changed'), 'success');
    // Stripe has applied it (or already had: a repeat click answers `changed: false` while the
    // webhook is still on its way), and the account moves when the webhook lands, usually within
    // seconds. Check usage alone, quietly, until it shows the level, then reload the page's data
    // once; if it never does, reload anyway, so a failure is reported and the page is current
    for (
      let attempt = 0;
      attempt < LEVEL_RELOAD_ATTEMPTS && usage.value?.plan !== level && !unmounted;
      attempt++
    ) {
      await new Promise((resolve) => setTimeout(resolve, LEVEL_RELOAD_DELAY_MS));
      const current = await account.getUsage().catch(() => null);
      if (current?.plan === level) {
        break;
      }
    }
    if (!unmounted) {
      await load();
    }
  });

// The key is shown once: drop it from memory when the modal closes
watch(showCreated, (open) => {
  if (!open) {
    createdKey.value = '';
  }
});

onMounted(async () => {
  await load();
  if (route.query.checkout === 'success') {
    showToast(
      t('developers.toast.success'),
      t('developers.dashboard.plan.checkout-success'),
      'success'
    );
  }
});
</script>
