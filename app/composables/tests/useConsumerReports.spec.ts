import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReportDetailResponse, ReportListItem } from '../../../shared/utils/reports';

type FakeUser = {
  uid: string;
  emailVerified: boolean;
  getIdToken: ReturnType<typeof vi.fn>;
  getIdTokenResult: ReturnType<typeof vi.fn>;
};
const fakeUser = (uid = 'u1'): FakeUser => ({
  uid,
  emailVerified: true,
  getIdToken: vi.fn(async () => 'id-token'),
  getIdTokenResult: vi.fn(async () => ({ token: 'id-token', claims: { email_verified: true } }))
});
const user: { value: FakeUser | null } = { value: null };
const auth = { authStateReady: vi.fn(async () => undefined) };
vi.mock('vuefire', () => ({
  useCurrentUser: (): typeof user => user,
  useFirebaseAuth: (): typeof auth => auth
}));
const triggerBlobDownload = vi.fn();
vi.mock('~/helpers/reportView', () => ({ triggerBlobDownload }));
const removeKeptPath = vi.fn(async () => ({ socCode: '2134', keptPathKeys: [], keptCount: 0 }));
vi.mock('../useCareerPaths', () => ({
  useCareerPaths: (): { removeKeptPath: typeof removeKeptPath } => ({ removeKeptPath })
}));

const fetchMock = vi.fn();
vi.stubGlobal('$fetch', fetchMock);
const httpFetch = vi.fn();
vi.stubGlobal('fetch', httpFetch);
vi.stubGlobal('useI18n', () => ({ t: (key: string): string => `t:${key}` }));
const states = new Map<string, { value: unknown }>();
vi.stubGlobal('useState', (key: string, init: () => unknown) => {
  if (!states.has(key)) {
    states.set(key, { value: init() });
  }
  return states.get(key);
});
vi.stubGlobal('ref', <T>(value: T) => ({ value }));
vi.stubGlobal('computed', <T>(get: () => T) => ({
  get value(): T {
    return get();
  }
}));

const { reportsErrorKey, useConsumerReports } = await import('../useConsumerReports');

const ITEM: ReportListItem = {
  id: 'cv_score',
  toolId: 'cv_score',
  title: 'CV score',
  isPaid: false,
  paidCredits: 0,
  paidDepth: null,
  versionCount: 1,
  favouriteVersion: 1,
  total: 77,
  shared: false,
  createdAt: '2026-12-23T10:00:00.000Z',
  updatedAt: '2026-12-23T10:00:00.000Z'
};
const SHARING = { enabled: false, publicId: null, showName: false, enabledAt: null, version: null };
const DETAIL = {
  kind: 'cv_score',
  report: ITEM,
  sharing: SHARING
} as unknown as ReportDetailResponse;
const AUTH = { Authorization: 'Bearer id-token' };

beforeEach(() => {
  vi.clearAllMocks();
  states.clear();
  user.value = fakeUser();
  fetchMock.mockImplementation(async (url: string, options: { method?: string }) => {
    if (url === '/api/account/reports') {
      return { reports: [ITEM, { ...ITEM, id: 'r2' }] };
    }
    if (options.method === 'PATCH') {
      return { ...SHARING, enabled: true, publicId: 'k7Qx2mVb9TzL4pWn', favouriteVersion: 2 };
    }
    if (options.method === 'DELETE') {
      return { deleted: true };
    }
    return DETAIL;
  });
});

describe('useConsumerReports', () => {
  it('loads the list once, with the user’s token', async () => {
    const reports = useConsumerReports();
    expect(reports.loaded.value).toBe(false);
    expect(reports.reports.value).toEqual([]);
    await reports.loadReports();
    await reports.loadReports();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/account/reports', {
      method: 'GET',
      headers: AUTH
    });
    expect(reports.reports.value.map((item) => item.id)).toEqual(['cv_score', 'r2']);
    expect(reports.loading.value).toBe(false);
    await reports.loadReports(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('never shows one user’s reports to the next sign-in', async () => {
    const reports = useConsumerReports();
    await reports.loadReports();
    await reports.loadReport('cv_score');
    user.value = fakeUser('u2');
    expect(reports.loaded.value).toBe(false);
    expect(reports.reports.value).toEqual([]);
    expect(reports.cachedReport('cv_score')).toBeNull();
  });

  it('drops a reply that comes back after another sign-in', async () => {
    fetchMock.mockImplementationOnce(async () => {
      user.value = fakeUser('u2');
      return { reports: [ITEM] };
    });
    const reports = useConsumerReports();
    await expect(reports.loadReports()).resolves.toEqual([ITEM]);
    expect(reports.loaded.value).toBe(false);
    fetchMock.mockImplementationOnce(async () => {
      user.value = fakeUser('u3');
      return DETAIL;
    });
    await reports.loadReport('cv_score');
    expect(reports.cachedReport('cv_score')).toBeNull();
  });

  it('refuses to call while signed out', async () => {
    user.value = null;
    await expect(useConsumerReports().loadReports()).rejects.toMatchObject({ statusCode: 401 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('loads a report by its escaped id and keeps it', async () => {
    const reports = useConsumerReports();
    await expect(reports.loadReport('a/b')).resolves.toBe(DETAIL);
    expect(fetchMock).toHaveBeenCalledWith('/api/account/reports/a%2Fb', expect.anything());
    expect(reports.cachedReport('a/b')).toBe(DETAIL);
  });

  it('updates sharing in the list and the open report', async () => {
    const reports = useConsumerReports();
    await reports.loadReports();
    await reports.loadReport('cv_score');
    const result = await reports.updateSharing('cv_score', { publicEnabled: true });
    expect(fetchMock).toHaveBeenLastCalledWith('/api/account/reports/cv_score', {
      method: 'PATCH',
      headers: AUTH,
      body: { publicEnabled: true }
    });
    expect(result).toMatchObject({ enabled: true, favouriteVersion: 2 });
    expect(reports.reports.value[0]).toMatchObject({ shared: true, favouriteVersion: 2 });
    expect(reports.reports.value[1]!.shared).toBe(false);
    expect(reports.cachedReport('cv_score')?.sharing.publicId).toBe('k7Qx2mVb9TzL4pWn');
  });

  it('updates sharing with nothing loaded yet', async () => {
    const reports = useConsumerReports();
    await reports.updateSharing('cv_score', { showName: true });
    expect(reports.cachedReport('cv_score')).toBeNull();
    expect(reports.loaded.value).toBe(false);
  });

  it('reloads the report, and the list when loaded, after a new favourite', async () => {
    const reports = useConsumerReports();
    await reports.setFavouriteVersion('r2', 2);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      '/api/account/reports/r2',
      '/api/account/reports/r2'
    ]);
    await reports.loadReports();
    fetchMock.mockClear();
    await reports.setFavouriteVersion('r2', 1);
    expect(fetchMock.mock.calls.map(([url]) => url)).toContain('/api/account/reports');
  });

  it('removes a kept path through the paths, then reloads the report and a loaded list', async () => {
    const reports = useConsumerReports();
    await reports.removeKeptPath('path_2134', '2134', ['2133']);
    expect(removeKeptPath).toHaveBeenCalledWith('2134', ['2133']);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/account/reports/path_2134']);
    await reports.loadReports();
    fetchMock.mockClear();
    await reports.removeKeptPath('path_2134', '2134', ['2133']);
    expect(fetchMock.mock.calls.map(([url]) => url)).toContain('/api/account/reports');
  });

  it('removes a deleted report from the list and the cache', async () => {
    const reports = useConsumerReports();
    await reports.loadReports();
    await reports.loadReport('cv_score');
    await reports.deleteReport('cv_score');
    expect(reports.reports.value.map((item) => item.id)).toEqual(['r2']);
    expect(reports.cachedReport('cv_score')).toBeNull();
    await useConsumerReports().deleteReport('r2');
    expect(reports.reports.value).toEqual([]);
  });

  it('downloads the PDF under the server’s file name', async () => {
    const blob = new Blob(['%PDF-']);
    httpFetch.mockResolvedValue({
      ok: true,
      blob: async () => blob,
      headers: new Headers({
        'Content-Disposition': 'attachment; filename="cv-score-report-2026-12-23.pdf"'
      })
    });
    await useConsumerReports().downloadPdf('cv_score', { style: 'light', includePast: true });
    expect(httpFetch).toHaveBeenCalledWith(
      '/api/account/reports/cv_score/pdf?style=light&includePast=1',
      {
        headers: AUTH
      }
    );
    expect(triggerBlobDownload).toHaveBeenCalledWith(blob, 'cv-score-report-2026-12-23.pdf');
  });

  it('names the file itself when the server does not', async () => {
    httpFetch.mockResolvedValue({ ok: true, blob: async () => new Blob(), headers: new Headers() });
    await useConsumerReports().downloadPdf('cv_score', { style: 'bold', includePast: false });
    expect(httpFetch.mock.calls[0]![0]).toBe('/api/account/reports/cv_score/pdf?style=bold');
    expect(triggerBlobDownload).toHaveBeenCalledWith(
      expect.any(Blob),
      't:account.reports.pdf.filename.pdf'
    );
  });

  it('turns a failed PDF into an error with its status and reason', async () => {
    httpFetch.mockResolvedValue({
      ok: false,
      status: 409,
      json: async () => ({ data: { reason: 'pdf-not-available' } })
    });
    const reports = useConsumerReports();
    const error = await reports
      .downloadPdf('r2', { style: 'bold', includePast: false })
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({ statusCode: 409 });
    expect(reports.errorMessage(error)).toBe('t:account.reports.errors.pdf-not-available');
    httpFetch.mockResolvedValue({
      ok: false,
      status: 429,
      json: async () => Promise.reject(new Error('x'))
    });
    const limited = await reports
      .downloadPdf('r2', { style: 'bold', includePast: false })
      .catch((caught: unknown) => caught);
    expect(reports.errorMessage(limited)).toBe('t:account.reports.errors.too-many');
  });

  it('clears everything', async () => {
    const reports = useConsumerReports();
    await reports.loadReports();
    reports.clearReports();
    expect(reports.loaded.value).toBe(false);
  });
});

describe('reportsErrorKey', () => {
  it.each([
    [{ data: { data: { reason: 'invalid-version' } } }, 'account.reports.errors.invalid-version'],
    [{ data: { data: { reason: 'no-versions' } } }, 'account.reports.errors.invalid-version'],
    [
      { data: { data: { reason: 'invalid-report-style' } } },
      'account.reports.errors.invalid-style'
    ],
    [
      { data: { data: { reason: 'cannot-remove-paid-path' } } },
      'account.paths.errors.cannot-remove-paid-path'
    ],
    [{ data: { data: { reason: 'other' } }, statusCode: 404 }, 'account.reports.errors.not-found'],
    [{ response: { status: 401 } }, 'account.consumer.errors.signed-out'],
    [{ statusCode: 503 }, 'account.reports.errors.unavailable'],
    [{ statusCode: 500 }, 'account.reports.errors.generic'],
    [null, 'account.reports.errors.generic']
  ])('maps %j to %s', (error, key) => {
    expect(reportsErrorKey(error)).toBe(key);
  });
});
