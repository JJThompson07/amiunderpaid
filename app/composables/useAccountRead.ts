// One signed-in read of the caller's own account data (an `/api/account/*` GET with no query):
// held per user in useState so another sign-in in the same tab never sees someone else's answer,
// loaded once and shared, and cleared when what it's worked out from changes. Reactive user state
// comes from useCurrentUser() (CODE_STANDARDS §3). Used by Other roles for you (openspec
// other-roles) and Define Your Path (openspec define-your-path).
import type { ComputedRef, Ref } from 'vue';
import { useCurrentUser, useFirebaseAuth } from 'vuefire';
import { cvErrorKey } from '~/helpers/cvErrorMessage';
import { freshIdToken } from '~/helpers/idToken';

type AccountReadState<T> = { uid: string; data: T } | null;

export type AccountReadApi<T> = {
  /** Null until loaded, and for anyone but the user it was loaded for. */
  data: ComputedRef<T | null>;
  loaded: ComputedRef<boolean>;
  loading: Ref<boolean>;
  load: (force?: boolean) => Promise<T>;
  clear: () => void;
  /** Keeps a newer answer for the signed-in user, from a write that returned one (paths-unlock). */
  set: (data: T) => void;
  errorMessage: (error: unknown) => string;
};

export const useAccountRead = <T>(key: string, url: string): AccountReadApi<T> => {
  const auth = useFirebaseAuth();
  const user = useCurrentUser();
  const { t } = useI18n();
  const state = useState<AccountReadState<T>>(key, () => null);
  // counts clears, so an answer asked for before one is never stored over it
  const clears = useState<number>(`${key}-clears`, () => 0);
  const loading = ref(false);

  const loaded = computed(() => !!state.value && state.value.uid === user.value?.uid);
  const data = computed(() => (loaded.value ? (state.value?.data ?? null) : null));

  const load = async (force = false): Promise<T> => {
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
      const asked = clears.value;
      const idToken = await freshIdToken(user.value);
      // no query: the server reads everything from the account. An unknown result: comparing
      // Nitro's typed routes with the response type overflows
      const result: unknown = await $fetch(url, {
        headers: { Authorization: `Bearer ${idToken}` }
      });
      if (clears.value !== asked) {
        // cleared while on its way (a new salary, say): this answer is already old, ask again
        return await load(true);
      }
      state.value = { uid, data: result as T };
      return result as T;
    } finally {
      loading.value = false;
    }
  };

  const clear = (): void => {
    clears.value += 1;
    state.value = null;
  };

  const set = (value: T): void => {
    if (user.value) {
      state.value = { uid: user.value.uid, data: value };
    }
  };

  const errorMessage = (error: unknown): string => t(cvErrorKey(error));

  return { data, loaded, loading, load, clear, set, errorMessage };
};
