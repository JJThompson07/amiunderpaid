// Reports (openspec report-framework): the signed-in user's report list and the reports they've
// opened, from `/api/account/reports`, shared by the reports pages, the dashboard card and the
// progress history. Held per user in useState so another sign-in in the same tab never sees
// someone else's reports. Reactive user state comes from useCurrentUser() (CODE_STANDARDS §3).
import type { ComputedRef, Ref } from 'vue';
import { useCurrentUser, useFirebaseAuth } from 'vuefire';
import type {
  ReportDetailResponse,
  ReportListItem,
  ReportSharing,
  ReportSharingPatch,
  ReportStyle
} from '~~/shared/utils/reports';
import { cvErrorReason } from '~/helpers/cvErrorMessage';
import { freshIdToken } from '~/helpers/idToken';
import { triggerBlobDownload } from '~/helpers/reportView';
import { useCareerPaths } from './useCareerPaths';

type ReportsState = {
  uid: string;
  list: ReportListItem[] | null;
  details: Record<string, ReportDetailResponse>;
} | null;

export type PdfDownloadOptions = { style: ReportStyle; includePast: boolean };

export type ConsumerReportsApi = {
  /** Newest first; empty until loaded, and for anyone but the user they were loaded for. */
  reports: ComputedRef<ReportListItem[]>;
  loaded: ComputedRef<boolean>;
  loading: Ref<boolean>;
  loadReports: (force?: boolean) => Promise<ReportListItem[]>;
  /** One report in full; asks the server each time, since a CV score report follows the latest score. */
  loadReport: (id: string) => Promise<ReportDetailResponse>;
  /** A report opened before, without asking again. */
  cachedReport: (id: string) => ReportDetailResponse | null;
  updateSharing: (
    id: string,
    patch: ReportSharingPatch
  ) => Promise<ReportSharing & { favouriteVersion: number }>;
  setFavouriteVersion: (id: string, version: number) => Promise<void>;
  deleteReport: (id: string) => Promise<void>;
  /**
   * Removes a kept path from a Define Your Path report's tree (openspec paths-gaps-and-report),
   * then shows the report and the list as they are now.
   */
  removeKeptPath: (id: string, socCode: string, socs: readonly string[]) => Promise<void>;
  /** Makes the PDF on the server and saves it. */
  downloadPdf: (id: string, options: PdfDownloadOptions) => Promise<void>;
  clearReports: () => void;
  errorMessage: (error: unknown) => string;
};

const REASON_KEYS: Record<string, string> = {
  'no-versions': 'account.reports.errors.invalid-version',
  'invalid-version': 'account.reports.errors.invalid-version',
  'pdf-not-available': 'account.reports.errors.pdf-not-available',
  'invalid-report-style': 'account.reports.errors.invalid-style',
  // a path kept by a detailed comparison can't be removed (openspec paths-compare)
  'cannot-remove-paid-path': 'account.paths.errors.cannot-remove-paid-path'
};

const STATUS_KEYS: Record<number, string> = {
  401: 'account.consumer.errors.signed-out',
  404: 'account.reports.errors.not-found',
  429: 'account.reports.errors.too-many',
  503: 'account.reports.errors.unavailable'
};

const statusOf = (error: unknown): number | undefined => {
  const value = error as { statusCode?: number; response?: { status?: number } } | null;
  return value?.response?.status ?? value?.statusCode;
};

/** The i18n key for a failed report call: the server's reason when it sent one, else the status. */
export const reportsErrorKey = (error: unknown): string => {
  const reason = cvErrorReason(error);
  if (reason && REASON_KEYS[reason]) {
    return REASON_KEYS[reason];
  }
  const status = statusOf(error);
  return (status && STATUS_KEYS[status]) || 'account.reports.errors.generic';
};

const filenameOf = (disposition: string | null, fallback: string): string =>
  /filename="([^"]+)"/.exec(disposition ?? '')?.[1] ?? fallback;

export const useConsumerReports = (): ConsumerReportsApi => {
  const auth = useFirebaseAuth();
  const user = useCurrentUser();
  const { t } = useI18n();
  const state = useState<ReportsState>('consumer-reports', () => null);
  const loading = ref(false);

  const mine = computed(() => !!state.value && state.value.uid === user.value?.uid);
  const loaded = computed(() => mine.value && !!state.value?.list);
  const reports = computed(() => (loaded.value ? (state.value?.list ?? []) : []));

  const signedIn = async (): Promise<{ uid: string; token: string }> => {
    await auth?.authStateReady();
    const current = user.value;
    if (!current) {
      throw Object.assign(new Error('signed out'), { statusCode: 401 });
    }
    return { uid: current.uid, token: await freshIdToken(current) };
  };

  /** This user's state, started afresh for a new user; null if another sign-in happened. */
  const stateFor = (uid: string): NonNullable<ReportsState> | null => {
    if (user.value?.uid !== uid) {
      return null;
    }
    if (!state.value || state.value.uid !== uid) {
      state.value = { uid, list: null, details: {} };
    }
    return state.value;
  };

  const call = async (
    path: string,
    options: { method?: 'GET' | 'PATCH' | 'DELETE'; body?: object } = {}
  ): Promise<{ uid: string; result: unknown }> => {
    const { uid, token } = await signedIn();
    const url: string = `/api/account/reports${path}`;
    // an unknown result: comparing Nitro's typed routes with the response type overflows
    const result: unknown = await $fetch(url, {
      method: options.method ?? 'GET',
      headers: { Authorization: `Bearer ${token}` },
      ...(options.body ? { body: options.body } : {})
    });
    return { uid, result };
  };

  const loadReports = async (force = false): Promise<ReportListItem[]> => {
    if (loaded.value && !force && state.value?.list) {
      return state.value.list;
    }
    loading.value = true;
    try {
      const { uid, result } = await call('');
      const list = (result as { reports: ReportListItem[] }).reports;
      const current = stateFor(uid);
      if (current) {
        current.list = list;
        state.value = { ...current };
      }
      return list;
    } finally {
      loading.value = false;
    }
  };

  const encode = (id: string): string => `/${encodeURIComponent(id)}`;

  const loadReport = async (id: string): Promise<ReportDetailResponse> => {
    const { uid, result } = await call(encode(id));
    const detail = result as ReportDetailResponse;
    const current = stateFor(uid);
    if (current) {
      state.value = { ...current, details: { ...current.details, [id]: detail } };
    }
    return detail;
  };

  const cachedReport = (id: string): ReportDetailResponse | null =>
    mine.value ? (state.value?.details[id] ?? null) : null;

  const updateSharing = async (
    id: string,
    patch: ReportSharingPatch
  ): Promise<ReportSharing & { favouriteVersion: number }> => {
    const { uid, result } = await call(encode(id), { method: 'PATCH', body: patch });
    const { favouriteVersion, ...sharing } = result as ReportSharing & {
      favouriteVersion: number;
    };
    const current = stateFor(uid);
    if (current) {
      const detail = current.details[id];
      state.value = {
        ...current,
        list:
          current.list?.map((item) =>
            item.id === id ? { ...item, shared: sharing.enabled, favouriteVersion } : item
          ) ?? null,
        details: detail
          ? { ...current.details, [id]: { ...detail, sharing } as ReportDetailResponse }
          : current.details
      };
    }
    return { ...sharing, favouriteVersion };
  };

  const setFavouriteVersion = async (id: string, version: number): Promise<void> => {
    await updateSharing(id, { favouriteVersion: version });
    // the list's total and the detail's favourite follow the new favourite
    await Promise.all([loadReport(id), loaded.value ? loadReports(true) : Promise.resolve([])]);
  };

  const deleteReport = async (id: string): Promise<void> => {
    const { uid } = await call(encode(id), { method: 'DELETE' });
    const current = stateFor(uid);
    if (current) {
      const details = Object.fromEntries(
        Object.entries(current.details).filter(([key]) => key !== id)
      );
      state.value = {
        ...current,
        list: current.list?.filter((item) => item.id !== id) ?? null,
        details
      };
    }
  };

  const careerPaths = useCareerPaths();
  const removeKeptPath = async (
    id: string,
    socCode: string,
    socs: readonly string[]
  ): Promise<void> => {
    await careerPaths.removeKeptPath(socCode, socs);
    await Promise.all([loadReport(id), loaded.value ? loadReports(true) : Promise.resolve([])]);
  };

  const downloadPdf = async (id: string, options: PdfDownloadOptions): Promise<void> => {
    const { token } = await signedIn();
    const query = new URLSearchParams({ style: options.style });
    if (options.includePast) {
      query.set('includePast', '1');
    }
    const response = await fetch(`/api/account/reports${encode(id)}/pdf?${query}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { data?: unknown } | null;
      throw Object.assign(new Error('pdf failed'), {
        statusCode: response.status,
        data: { data: body?.data }
      });
    }
    const blob = await response.blob();
    triggerBlobDownload(
      blob,
      filenameOf(
        response.headers.get('Content-Disposition'),
        `${t('account.reports.pdf.filename')}.pdf`
      )
    );
  };

  const clearReports = (): void => {
    state.value = null;
  };

  const errorMessage = (error: unknown): string => t(reportsErrorKey(error));

  return {
    reports,
    loaded,
    loading,
    loadReports,
    loadReport,
    cachedReport,
    removeKeptPath,
    updateSharing,
    setFavouriteVersion,
    deleteReport,
    downloadPdf,
    clearReports,
    errorMessage
  };
};
