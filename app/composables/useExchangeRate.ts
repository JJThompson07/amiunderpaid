// Today's dollar/pound rate for the profile's conversion preview (openspec us-accounts-profile):
// `GET /api/account/exchange-rate`, worked out from the European Central Bank's euro reference
// rates. Fetched only when someone is paid in another currency than the one they live in, and
// kept for the visit: the rate changes once a working day.
// Reactive user state comes from useCurrentUser() (CODE_STANDARDS §3).
import type { Ref } from 'vue';
import { useCurrentUser, useFirebaseAuth } from 'vuefire';
import { freshIdToken } from '~/helpers/idToken';
import type { RateUsed } from '~~/shared/utils/exchangeRate';

export type ExchangeRateApi = {
  /** Null until loaded, or when it couldn't be. */
  rate: Ref<RateUsed | null>;
  loading: Ref<boolean>;
  failed: Ref<boolean>;
  /** Loads the rate once; later calls reuse it. Never throws: a failure sets `failed`. */
  loadRate: () => Promise<RateUsed | null>;
};

export const useExchangeRate = (): ExchangeRateApi => {
  const auth = useFirebaseAuth();
  const user = useCurrentUser();
  // the same for everyone, so one copy serves every form on the page
  const rate = useState<RateUsed | null>('exchange-rate-today', () => null);
  const loading = ref(false);
  const failed = ref(false);

  const loadRate = async (): Promise<RateUsed | null> => {
    if (rate.value) {
      return rate.value;
    }
    loading.value = true;
    failed.value = false;
    try {
      await auth?.authStateReady();
      if (!user.value) {
        throw new Error('signed out');
      }
      const idToken = await freshIdToken(user.value);
      const url: string = '/api/account/exchange-rate';
      // an unknown result: comparing Nitro's typed routes with the response type overflows
      const result: unknown = await $fetch(url, {
        headers: { Authorization: `Bearer ${idToken}` }
      });
      rate.value = result as RateUsed;
      return rate.value;
    } catch {
      failed.value = true;
      return null;
    } finally {
      loading.value = false;
    }
  };

  return { rate, loading, failed, loadRate };
};
