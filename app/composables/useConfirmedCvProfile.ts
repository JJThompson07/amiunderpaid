// The confirmed career profile (openspec cv-confirm-form): its saved versions, saving a new one,
// and the two lookups the /account/profile form makes as the user edits (ESCO skill suggestions and
// transfer factors for the live band preview). The CV score (openspec cv-score) comes with the
// versions: scoring again, in-place answers, and a background score when the list says one is due. Shared through useState, held per user so another
// sign-in in the same tab never sees someone else's profile. Reactive user state comes from
// useCurrentUser() (CODE_STANDARDS §3).
import type { ComputedRef, Ref } from 'vue';
import { useCurrentUser, useFirebaseAuth } from 'vuefire';
import { cvErrorKey } from '~/helpers/cvErrorMessage';
import { freshIdToken } from '~/helpers/idToken';
import { MIN_TRANSFER } from '~~/shared/utils/skills';
import type {
  CvScoreMeta,
  CvVersion,
  CvVersionListResponse,
  CvVersionSaveRequest,
  CvVersionSaveResponse,
  SkillsSuggestResponse,
  TransferFactorsResponse
} from '~~/shared/utils/cvConfirm';
import type { CvScoreAnswerRequest } from '~~/shared/utils/cvScore';

type VersionsState = { uid: string; items: CvVersion[]; meta: CvScoreMeta | null } | null;

export type ConfirmedCvProfileApi = {
  /** Newest first; empty until loaded, and for anyone but the user they were loaded for. */
  versions: ComputedRef<CvVersion[]>;
  latestVersion: ComputedRef<CvVersion | null>;
  versionCount: ComputedRef<number>;
  /** The CV score state that came with the list; null until loaded. */
  scoreMeta: ComputedRef<CvScoreMeta | null>;
  /** A scoring read is running (a retry, consent, or the background score). */
  scoring: Ref<boolean>;
  /** Loaded for the user signed in now. */
  loaded: ComputedRef<boolean>;
  loading: Ref<boolean>;
  loadVersions: (force?: boolean) => Promise<CvVersion[]>;
  saveVersion: (request: CvVersionSaveRequest) => Promise<CvVersion>;
  /** Score the latest version now: "Try scoring again", or consent on a version saved before 3b. */
  scoreVersion: (version: number, payload?: { aiConsent?: boolean }) => Promise<CvVersion>;
  /** An in-place answer on the latest scored version: no AI, no scored save. */
  answerScore: (version: number, answer: CvScoreAnswerRequest) => Promise<CvVersion>;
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
  // versions already scored in the background this session, so a due score fires once
  const autoScored = useState<string[]>('consumer-cv-auto-scored', () => []);
  const scoring = useState<boolean>('consumer-cv-scoring', () => false);
  // the dashboard's Other roles for you ranks by the latest score's skills (openspec other-roles)
  const { clearOtherRoles } = useOtherRoles();
  // counts stored changes (save, score, answer), so a list sent before one never overwrites it
  const changes = useState<number>('consumer-cv-changes', () => 0);
  const loading = ref(false);

  const loaded = computed(() => !!state.value && state.value.uid === user.value?.uid);
  const versions = computed(() => (loaded.value ? (state.value?.items ?? []) : []));
  const latestVersion = computed(() => versions.value[0] ?? null);
  const versionCount = computed(() => versions.value.length);
  const scoreMeta = computed(() => (loaded.value ? (state.value?.meta ?? null) : null));

  const token = async (): Promise<string> => {
    await auth?.authStateReady();
    if (!user.value) {
      throw Object.assign(new Error('signed out'), { statusCode: 401 });
    }
    return freshIdToken(user.value);
  };

  const call = async <T>(
    url: string,
    options: {
      method?: 'GET' | 'POST' | 'PATCH';
      body?: object;
      query?: Record<string, string>;
    } = {}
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
      const sentAfter = changes.value;
      const { uid, result } = await call<CvVersionListResponse>('/api/account/cv/versions');
      if (changes.value !== sentAfter) {
        // a save, score or answer came back while this list was on its way: it's newer
        return versions.value;
      }
      store(uid, result);
      autoScore(uid, result);
      return result.versions;
    } finally {
      loading.value = false;
    }
  };

  // the server's list and score state, so pruning and scores show straight away; never onto
  // another user's state
  const store = (uid: string, result: CvVersionListResponse): void => {
    const { versions: items, ...meta } = result;
    state.value = { uid, items, meta: 'scoreUsage' in meta ? (meta as CvScoreMeta) : null };
  };

  // a save, score or answer: always newer than any list still on its way
  const storeChange = (uid: string, result: CvVersionSaveResponse): CvVersion => {
    changes.value += 1;
    store(uid, result);
    clearOtherRoles();
    return result.version;
  };

  const scoreUrl = (version: number): string => `/api/account/cv/versions/${version}/score`;

  const scoreVersion = async (
    version: number,
    payload: { aiConsent?: boolean } = {}
  ): Promise<CvVersion> => {
    scoring.value = true;
    try {
      const { uid, result } = await call<CvVersionSaveResponse>(scoreUrl(version), {
        method: 'POST',
        body: payload
      });
      return storeChange(uid, result);
    } finally {
      scoring.value = false;
    }
  };

  /**
   * Score the latest version in the background when the list says it's due (a new month after
   * the cap, or the AI back after an outage). Fires once per version per session and never blocks
   * the page; a failure leaves the list as it was.
   */
  const autoScore = (uid: string, result: CvVersionListResponse): void => {
    const latest = result.versions[0];
    const key = `${uid}:${latest?.version}`;
    if (!result.autoScoreDue || !latest || autoScored.value.includes(key) || scoring.value) {
      return;
    }
    autoScored.value = [...autoScored.value, key];
    // a failure changed the version on the server (AI unavailable, or the cap again): show that.
    // The version is in autoScored now, so the reload starts no second background score.
    scoreVersion(latest.version).catch(() => loadVersions(true).catch(() => undefined));
  };

  const answerScore = async (version: number, answer: CvScoreAnswerRequest): Promise<CvVersion> => {
    const { uid, result } = await call<CvVersionSaveResponse>(scoreUrl(version), {
      method: 'PATCH',
      body: answer
    });
    return storeChange(uid, result);
  };

  const saveVersion = async (request: CvVersionSaveRequest): Promise<CvVersion> => {
    const { uid, result } = await call<CvVersionSaveResponse>('/api/account/cv/versions', {
      method: 'POST',
      body: request
    });
    return storeChange(uid, result);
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
    scoreMeta,
    scoring,
    loaded,
    loading,
    loadVersions,
    saveVersion,
    scoreVersion,
    answerScore,
    fetchSkillSuggestions,
    fetchTransferFactors,
    clearConfirmedProfile,
    errorMessage
  };
};
