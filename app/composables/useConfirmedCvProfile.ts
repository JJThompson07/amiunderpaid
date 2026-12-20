// The confirmed career profile (openspec cv-confirm-form): its saved versions, saving a new one,
// and the two lookups the /account/profile form makes as the user edits (ESCO skill suggestions and
// transfer factors for the live band preview). Shared through useState, held per user so another
// sign-in in the same tab never sees someone else's profile. Reactive user state comes from
// useCurrentUser() (CODE_STANDARDS §3).
import type { ComputedRef, Ref } from 'vue';
import { useCurrentUser, useFirebaseAuth } from 'vuefire';
import { cvErrorKey } from '~/helpers/cvErrorMessage';
import { freshIdToken } from '~/helpers/idToken';
import { MIN_TRANSFER } from '~~/shared/utils/skills';
import type {
  CvVersion,
  CvVersionListResponse,
  CvVersionSaveRequest,
  CvVersionSaveResponse,
  SkillsSuggestResponse,
  TransferFactorsResponse
} from '~~/shared/utils/cvConfirm';

type VersionsState = { uid: string; items: CvVersion[] } | null;

export type ConfirmedCvProfileApi = {
  /** Newest first; empty until loaded, and for anyone but the user they were loaded for. */
  versions: ComputedRef<CvVersion[]>;
  latestVersion: ComputedRef<CvVersion | null>;
  versionCount: ComputedRef<number>;
  /** Loaded for the user signed in now. */
  loaded: ComputedRef<boolean>;
  loading: Ref<boolean>;
  loadVersions: (force?: boolean) => Promise<CvVersion[]>;
  saveVersion: (request: CvVersionSaveRequest) => Promise<CvVersion>;
  fetchSkillSuggestions: (soc: string) => Promise<SkillsSuggestResponse>;
  fetchTransferFactors: (
    currentSoc: string,
    otherSocs: readonly string[]
  ) => Promise<TransferFactorsResponse>;
  clearConfirmedProfile: () => void;
  errorMessage: (error: unknown) => string;
};

export const useConfirmedCvProfile = (): ConfirmedCvProfileApi => {
  const auth = useFirebaseAuth();
  const user = useCurrentUser();
  const { t } = useI18n();
  const state = useState<VersionsState>('consumer-cv-versions', () => null);
  // answers that don't depend on who asks; a failed or unavailable answer is never kept
  const skillCache = useState<Record<string, SkillsSuggestResponse>>(
    'consumer-skill-suggestions',
    () => ({})
  );
  const factorCache = useState<Record<string, number>>('consumer-transfer-factors', () => ({}));
  const loading = ref(false);

  const loaded = computed(() => !!state.value && state.value.uid === user.value?.uid);
  const versions = computed(() => (loaded.value ? (state.value?.items ?? []) : []));
  const latestVersion = computed(() => versions.value[0] ?? null);
  const versionCount = computed(() => versions.value.length);

  const token = async (): Promise<string> => {
    await auth?.authStateReady();
    if (!user.value) {
      throw Object.assign(new Error('signed out'), { statusCode: 401 });
    }
    return freshIdToken(user.value);
  };

  const call = async <T>(
    url: string,
    options: { method?: 'GET' | 'POST'; body?: object; query?: Record<string, string> } = {}
  ): Promise<{ uid: string; result: T }> => {
    const idToken = await token();
    const uid = user.value?.uid ?? '';
    // a plain string and an unknown result, as in useSavedCvs: typed routes overflow the checker
    const path: string = url;
    const result: unknown = await $fetch(path, {
      method: options.method ?? 'GET',
      ...(options.body ? { body: options.body } : {}),
      ...(options.query ? { query: options.query } : {}),
      headers: { Authorization: `Bearer ${idToken}` }
    });
    return { uid, result: result as T };
  };

  const loadVersions = async (force = false): Promise<CvVersion[]> => {
    if (loaded.value && !force) {
      return versions.value;
    }
    loading.value = true;
    try {
      const { uid, result } = await call<CvVersionListResponse>('/api/account/cv/versions');
      state.value = { uid, items: result.versions };
      return result.versions;
    } finally {
      loading.value = false;
    }
  };

  const saveVersion = async (request: CvVersionSaveRequest): Promise<CvVersion> => {
    const { uid, result } = await call<CvVersionSaveResponse>('/api/account/cv/versions', {
      method: 'POST',
      body: request
    });
    // the server's list, so pruning shows straight away; never onto another user's state
    state.value = { uid, items: result.versions };
    return result.version;
  };

  const fetchSkillSuggestions = async (soc: string): Promise<SkillsSuggestResponse> => {
    const cached = skillCache.value[soc];
    if (cached) {
      return cached;
    }
    const { result } = await call<SkillsSuggestResponse>('/api/account/skills/suggest', {
      query: { soc }
    });
    if (!result.unavailable) {
      skillCache.value = { ...skillCache.value, [soc]: result };
    }
    return result;
  };

  const fetchTransferFactors = async (
    currentSoc: string,
    otherSocs: readonly string[]
  ): Promise<TransferFactorsResponse> => {
    const key = (soc: string): string => `${soc}>${currentSoc}`;
    const others = [...new Set(otherSocs)].filter((soc) => soc !== currentSoc);
    const missing = others.filter((soc) => factorCache.value[key(soc)] === undefined);
    let fresh: Record<string, number> = {};
    let unavailable = false;
    if (missing.length) {
      const { result } = await call<TransferFactorsResponse>('/api/account/cv/transfer-factors', {
        method: 'POST',
        body: { currentSoc, otherSocs: missing }
      });
      fresh = result.factors;
      unavailable = result.unavailable;
      // a partly failed answer is used for this preview only, so a later edit asks again
      if (!unavailable) {
        factorCache.value = {
          ...factorCache.value,
          ...Object.fromEntries(missing.map((soc) => [key(soc), fresh[soc] ?? MIN_TRANSFER]))
        };
      }
    }
    return {
      factors: Object.fromEntries(
        others.map((soc) => [soc, factorCache.value[key(soc)] ?? fresh[soc] ?? MIN_TRANSFER])
      ),
      unavailable
    };
  };

  const clearConfirmedProfile = (): void => {
    state.value = null;
  };

  const errorMessage = (error: unknown): string => t(cvErrorKey(error));

  return {
    versions,
    latestVersion,
    versionCount,
    loaded,
    loading,
    loadVersions,
    saveVersion,
    fetchSkillSuggestions,
    fetchTransferFactors,
    clearConfirmedProfile,
    errorMessage
  };
};
