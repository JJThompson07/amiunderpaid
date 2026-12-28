// Other roles for you (openspec other-roles, Phase 6a+): job titles the signed-in user's skills
// fit, from `GET /api/account/other-roles`. Held per user in useState so another sign-in in the
// same tab never sees someone else's roles, and cleared with the pay cards whenever the profile or
// salary changes. Reactive user state comes from useCurrentUser() (CODE_STANDARDS §3).
import type { ComputedRef, Ref } from 'vue';
import { useCurrentUser, useFirebaseAuth } from 'vuefire';
import { cvErrorKey } from '~/helpers/cvErrorMessage';
import { freshIdToken } from '~/helpers/idToken';
import type { OtherRolesResponse } from '~~/shared/utils/skills';

type OtherRolesState = { uid: string; data: OtherRolesResponse } | null;

export type OtherRolesApi = {
  /** Null until loaded, and for anyone but the user it was loaded for. */
  otherRoles: ComputedRef<OtherRolesResponse | null>;
  loaded: ComputedRef<boolean>;
  loading: Ref<boolean>;
  loadOtherRoles: (force?: boolean) => Promise<OtherRolesResponse>;
  clearOtherRoles: () => void;
  errorMessage: (error: unknown) => string;
};

export const useOtherRoles = (): OtherRolesApi => {
  const auth = useFirebaseAuth();
  const user = useCurrentUser();
  const { t } = useI18n();
  const state = useState<OtherRolesState>('consumer-other-roles', () => null);
  // counts clears, so an answer asked for before one is never stored over it
  const clears = useState<number>('consumer-other-roles-clears', () => 0);
  const loading = ref(false);

  const loaded = computed(() => !!state.value && state.value.uid === user.value?.uid);
  const otherRoles = computed(() => (loaded.value ? (state.value?.data ?? null) : null));

  const loadOtherRoles = async (force = false): Promise<OtherRolesResponse> => {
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
      // no query: the server reads everything from the account
      const url: string = '/api/account/other-roles';
      // an unknown result: comparing Nitro's typed routes with the response type overflows
      const result: unknown = await $fetch(url, {
        headers: { Authorization: `Bearer ${idToken}` }
      });
      const data = result as OtherRolesResponse;
      if (clears.value !== asked) {
        // cleared while on its way (a new CV score, say): this answer is already old, ask again
        return await loadOtherRoles(true);
      }
      state.value = { uid, data };
      return data;
    } finally {
      loading.value = false;
    }
  };

  const clearOtherRoles = (): void => {
    clears.value += 1;
    state.value = null;
  };

  const errorMessage = (error: unknown): string => t(cvErrorKey(error));

  return { otherRoles, loaded, loading, loadOtherRoles, clearOtherRoles, errorMessage };
};
