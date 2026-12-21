// The dashboard's "Your pay" card (openspec dashboard): the signed-in user's salary against
// official figures, from `GET /api/account/pay`. Held per user in useState so another sign-in in
// the same tab never sees someone else's pay, and cleared whenever the profile changes.
// Reactive user state comes from useCurrentUser() (CODE_STANDARDS §3).
import type { ComputedRef, Ref } from 'vue';
import { useCurrentUser, useFirebaseAuth } from 'vuefire';
import { cvErrorKey } from '~/helpers/cvErrorMessage';
import { freshIdToken } from '~/helpers/idToken';
import type { ConsumerPayResponse } from '~~/shared/utils/consumerPay';

type ConsumerPayState = { uid: string; data: ConsumerPayResponse } | null;

export type ConsumerPayApi = {
  /** Null until loaded, and for anyone but the user it was loaded for. */
  pay: ComputedRef<ConsumerPayResponse | null>;
  loaded: ComputedRef<boolean>;
  loading: Ref<boolean>;
  loadPay: (force?: boolean) => Promise<ConsumerPayResponse>;
  clearPay: () => void;
  errorMessage: (error: unknown) => string;
};

export const useConsumerPay = (): ConsumerPayApi => {
  const auth = useFirebaseAuth();
  const user = useCurrentUser();
  const { t } = useI18n();
  const state = useState<ConsumerPayState>('consumer-pay', () => null);
  const loading = ref(false);

  const loaded = computed(() => !!state.value && state.value.uid === user.value?.uid);
  const pay = computed(() => (loaded.value ? (state.value?.data ?? null) : null));

  const loadPay = async (force = false): Promise<ConsumerPayResponse> => {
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
      // no query: the server reads the salary, job group and area from the account
      const url: string = '/api/account/pay';
      // an unknown result: comparing Nitro's typed routes with the response type overflows
      const result: unknown = await $fetch(url, {
        headers: { Authorization: `Bearer ${idToken}` }
      });
      const data = result as ConsumerPayResponse;
      state.value = { uid, data };
      return data;
    } finally {
      loading.value = false;
    }
  };

  const clearPay = (): void => {
    state.value = null;
  };

  const errorMessage = (error: unknown): string => t(cvErrorKey(error));

  return { pay, loaded, loading, loadPay, clearPay, errorMessage };
};
