// The user's saved CVs (openspec saved-cvs): list, save, rename, choose the one in use, delete,
// and keep an AI read's result on the CV it read. Shared by /account, /account/cv and
// /account/cvs through useState, held per user so another sign-in in the same tab never sees
// someone else's CVs. Reactive user state comes from useCurrentUser() (CODE_STANDARDS §3).
import type { ComputedRef, Ref } from 'vue';
import { useCurrentUser, useFirebaseAuth } from 'vuefire';
import { cvErrorCount, cvErrorKey, cvErrorParams } from '~/helpers/cvErrorMessage';
import { freshIdToken } from '~/helpers/idToken';
import type { CvReadResponse } from '~~/shared/utils/cvRead';
import { CV_MAX_SAVED } from '~~/shared/utils/cvUpload';
import type {
  CvSaveRequest,
  SavedCv,
  SavedCvDeleteResponse,
  SavedCvListResponse,
  SavedCvSaveResponse,
  SavedCvUpdateResponse
} from '~~/shared/utils/cvUpload';

type SavedCvsState = { uid: string; items: SavedCv[] } | null;

export type SavedCvsApi = {
  /** Newest first; empty until loaded, and for anyone but the user they were loaded for. */
  cvs: ComputedRef<SavedCv[]>;
  inUseCv: ComputedRef<SavedCv | null>;
  count: ComputedRef<number>;
  isAtLimit: ComputedRef<boolean>;
  /** Loaded for the user signed in now. */
  loaded: ComputedRef<boolean>;
  loading: Ref<boolean>;
  loadCvs: (force?: boolean) => Promise<SavedCv[]>;
  saveCv: (request: CvSaveRequest) => Promise<SavedCv>;
  renameCv: (id: string, name: string) => Promise<SavedCv>;
  setInUseCv: (id: string) => Promise<SavedCv>;
  deleteCv: (id: string) => Promise<void>;
  /** Keep a finished AI read on the CV it read. */
  applyReadResult: (response: CvReadResponse) => void;
  clearSavedCvs: () => void;
  errorMessage: (error: unknown) => string;
};

/** The list request each user is waiting on, shared by every caller (account pages render in the
 *  browser only, so this never outlives one visitor's tab). */
const listsInFlight = new Map<string, Promise<SavedCv[]>>();

export const useSavedCvs = (): SavedCvsApi => {
  const auth = useFirebaseAuth();
  const user = useCurrentUser();
  const { t } = useI18n();
  const state = useState<SavedCvsState>('consumer-saved-cvs', () => null);
  const loading = ref(false);
  let ownRequest: Promise<SavedCv[]> | null = null;

  const loaded = computed(() => !!state.value && state.value.uid === user.value?.uid);
  const cvs = computed(() => (loaded.value ? (state.value?.items ?? []) : []));
  const inUseCv = computed(() => cvs.value.find((cv) => cv.inUse) ?? null);
  const count = computed(() => cvs.value.length);
  const isAtLimit = computed(() => count.value >= CV_MAX_SAVED);

  const token = async (): Promise<string> => {
    await auth?.authStateReady();
    if (!user.value) {
      throw Object.assign(new Error('signed out'), { statusCode: 401 });
    }
    return freshIdToken(user.value);
  };

  const call = async <T>(
    path: string,
    options: { method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; body?: object } = {}
  ): Promise<{ uid: string; result: T }> => {
    const idToken = await token();
    const uid = user.value?.uid ?? '';
    // a plain string and an unknown result: Nitro's typed routes narrow the methods to the
    // collection route's own, and comparing their response type with T overflows the checker
    const url: string = `/api/account/cv${path}`;
    const result: unknown = await $fetch(url, {
      method: options.method ?? 'GET',
      ...(options.body ? { body: options.body } : {}),
      headers: { Authorization: `Bearer ${idToken}` }
    });
    return { uid, result: result as T };
  };

  // a change made for one user never lands on another's list
  const setItems = (uid: string, change: (items: SavedCv[]) => SavedCv[]): void => {
    const current = state.value?.uid === uid ? state.value.items : [];
    state.value = { uid, items: change(current) };
  };

  const loadCvs = async (force = false): Promise<SavedCv[]> => {
    if (loaded.value && !force) {
      return cvs.value;
    }
    const key = user.value?.uid ?? '';
    const pending = listsInFlight.get(key);
    // several parts of one page ask at once (the dashboard and its "score a saved CV" choices):
    // one request answers them all; a forced load still asks afresh
    if (pending && !force) {
      return pending;
    }
    loading.value = true;
    const request = call<SavedCvListResponse>('').then(({ uid, result }) => {
      state.value = { uid, items: result.cvs };
      return result.cvs;
    });
    listsInFlight.set(key, request);
    ownRequest = request;
    try {
      return await request;
    } finally {
      if (listsInFlight.get(key) === request) {
        listsInFlight.delete(key);
      }
      // a later load from this caller still on its way keeps it loading
      if (ownRequest === request) {
        loading.value = false;
      }
    }
  };

  const saveCv = async (request: CvSaveRequest): Promise<SavedCv> => {
    const { uid, result } = await call<SavedCvSaveResponse>('', { method: 'POST', body: request });
    const { cv } = result;
    setItems(uid, (items) => [
      cv,
      ...items.map((item) => (cv.inUse && item.inUse ? { ...item, inUse: false } : item))
    ]);
    return cv;
  };

  const update = async (id: string, body: { name?: string; inUse?: true }): Promise<SavedCv> => {
    const { uid, result } = await call<SavedCvUpdateResponse>(`/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body
    });
    setItems(uid, () => result.cvs);
    return result.cv;
  };

  const renameCv = (id: string, name: string): Promise<SavedCv> => update(id, { name });
  const setInUseCv = (id: string): Promise<SavedCv> => update(id, { inUse: true });

  const deleteCv = async (id: string): Promise<void> => {
    const { uid, result } = await call<SavedCvDeleteResponse>(`/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    });
    setItems(uid, (items) =>
      items
        .filter((item) => item.id !== id)
        .map((item) => ({ ...item, inUse: item.id === result.inUseId }))
    );
  };

  const applyReadResult = (response: CvReadResponse): void => {
    if (!state.value) {
      return;
    }
    state.value = {
      ...state.value,
      items: state.value.items.map((item) =>
        item.id === response.cvId
          ? {
              ...item,
              read: { data: response.cv, depth: response.depth, readAt: response.readAt },
              updatedAt: response.readAt
            }
          : item
      )
    };
  };

  const clearSavedCvs = (): void => {
    state.value = null;
  };

  const errorMessage = (error: unknown): string =>
    t(cvErrorKey(error), cvErrorParams(error), cvErrorCount(error));

  return {
    cvs,
    inUseCv,
    count,
    isAtLimit,
    loaded,
    loading,
    loadCvs,
    saveCv,
    renameCv,
    setInUseCv,
    deleteCv,
    applyReadResult,
    clearSavedCvs,
    errorMessage
  };
};
