// "How far your pay goes" (openspec money-and-place, Phase 9a): the signed-in user's take-home,
// rent, house prices and pay against prices, from `GET /api/account/money-and-place`. Held per
// user in useState so another sign-in in the same tab never sees someone else's figures, and
// cleared whenever the profile or salary history changes. Reactive user state comes from
// useCurrentUser() (CODE_STANDARDS §3).
import type { ComputedRef, Ref } from 'vue';
import { useCurrentUser, useFirebaseAuth } from 'vuefire';
import { cvErrorKey } from '~/helpers/cvErrorMessage';
import { freshIdToken } from '~/helpers/idToken';
import type { MoneyAndPlaceResponse } from '~~/shared/utils/moneyAndPlace';

type MoneyAndPlaceState = { uid: string; data: MoneyAndPlaceResponse } | null;

export type MoneyAndPlaceApi = {
  /** Null until loaded, and for anyone but the user it was loaded for. */
  moneyAndPlace: ComputedRef<MoneyAndPlaceResponse | null>;
  loaded: ComputedRef<boolean>;
  loading: Ref<boolean>;
  loadMoneyAndPlace: (force?: boolean) => Promise<MoneyAndPlaceResponse>;
  clearMoneyAndPlace: () => void;
  errorMessage: (error: unknown) => string;
};

export const useMoneyAndPlace = (): MoneyAndPlaceApi => {
  const auth = useFirebaseAuth();
  const user = useCurrentUser();
  const { t } = useI18n();
  const state = useState<MoneyAndPlaceState>('consumer-money-and-place', () => null);
  const loading = ref(false);

  const loaded = computed(() => !!state.value && state.value.uid === user.value?.uid);
  const moneyAndPlace = computed(() => (loaded.value ? (state.value?.data ?? null) : null));

  const loadMoneyAndPlace = async (force = false): Promise<MoneyAndPlaceResponse> => {
    if (loaded.value && !force && state.value) {
      return state.value.data;
    }
    loading.value = true;
    try {
      await auth?.authStateReady();
      if (!user.value) {
        throw Object.assign(new Error('signed out'), { statusCode: 401 });
      }
      const uid = user.value.uid;
      const idToken = await freshIdToken(user.value);
      // no query: the server reads everything from the account
      const url: string = '/api/account/money-and-place';
      // an unknown result: comparing Nitro's typed routes with the response type overflows
      const result: unknown = await $fetch(url, {
        headers: { Authorization: `Bearer ${idToken}` }
      });
      const data = result as MoneyAndPlaceResponse;
      state.value = { uid, data };
      return data;
    } finally {
      loading.value = false;
    }
  };

  const clearMoneyAndPlace = (): void => {
    state.value = null;
  };

  const errorMessage = (error: unknown): string => t(cvErrorKey(error));

  return { moneyAndPlace, loaded, loading, loadMoneyAndPlace, clearMoneyAndPlace, errorMessage };
};
