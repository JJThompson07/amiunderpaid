// "Where your job goes furthest" (openspec regions-ranking, Phase 9c): the GB regions ranked for
// the signed-in user's saved job, from `GET /api/account/regions-ranking`. Held per user in
// useState so another sign-in in the same tab never sees someone else's figures, and cleared with
// 9a's reading whenever the profile or salary history changes. Reactive user state comes from
// useCurrentUser() (CODE_STANDARDS §3).
import type { ComputedRef, Ref } from 'vue';
import { useCurrentUser, useFirebaseAuth } from 'vuefire';
import { cvErrorKey } from '~/helpers/cvErrorMessage';
import { freshIdToken } from '~/helpers/idToken';
import type { RegionsRankingResponse } from '~~/shared/utils/regionsRanking';

type RegionsRankingState = { uid: string; data: RegionsRankingResponse } | null;

export type RegionsRankingApi = {
  /** Null until loaded, and for anyone but the user it was loaded for. */
  regionsRanking: ComputedRef<RegionsRankingResponse | null>;
  loaded: ComputedRef<boolean>;
  loading: Ref<boolean>;
  loadRegionsRanking: (force?: boolean) => Promise<RegionsRankingResponse>;
  clearRegionsRanking: () => void;
  errorMessage: (error: unknown) => string;
};

export const useRegionsRanking = (): RegionsRankingApi => {
  const auth = useFirebaseAuth();
  const user = useCurrentUser();
  const { t } = useI18n();
  const state = useState<RegionsRankingState>('consumer-regions-ranking', () => null);
  const loading = ref(false);

  const loaded = computed(() => !!state.value && state.value.uid === user.value?.uid);
  const regionsRanking = computed(() => (loaded.value ? (state.value?.data ?? null) : null));

  const loadRegionsRanking = async (force = false): Promise<RegionsRankingResponse> => {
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
      const url: string = '/api/account/regions-ranking';
      // an unknown result: comparing Nitro's typed routes with the response type overflows
      const result: unknown = await $fetch(url, {
        headers: { Authorization: `Bearer ${idToken}` }
      });
      const data = result as RegionsRankingResponse;
      state.value = { uid, data };
      return data;
    } finally {
      loading.value = false;
    }
  };

  const clearRegionsRanking = (): void => {
    state.value = null;
  };

  const errorMessage = (error: unknown): string => t(cvErrorKey(error));

  return { regionsRanking, loaded, loading, loadRegionsRanking, clearRegionsRanking, errorMessage };
};
