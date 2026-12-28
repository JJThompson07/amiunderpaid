import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CvVersion } from '../../../shared/utils/cvConfirm';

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
let authInstance: typeof auth | null = auth;
vi.mock('vuefire', () => ({
  useCurrentUser: (): typeof user => user,
  useFirebaseAuth: (): typeof auth | null => authInstance
}));

const fetchMock = vi.fn();
vi.stubGlobal('$fetch', fetchMock);
vi.stubGlobal('useI18n', () => ({ t: (key: string): string => `t:${key}` }));
const clearOtherRoles = vi.fn();
vi.stubGlobal('useOtherRoles', () => ({ clearOtherRoles }));
// Nuxt's useState, shared by key like the real one; plain ref and computed (no watchers here)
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

const { useConfirmedCvProfile } = await import('../useConfirmedCvProfile');

const version = (n: number): CvVersion =>
  ({ version: n, source: 'manual', sourceCvId: null }) as unknown as CvVersion;
const authed = { Authorization: 'Bearer id-token' };

beforeEach(() => {
  vi.clearAllMocks();
  states.clear();
  user.value = fakeUser();
  authInstance = auth;
});

describe('loadVersions', () => {
  it('fetches once with the ID token and shares the list', async () => {
    fetchMock.mockResolvedValueOnce({ versions: [version(2), version(1)] });
    const profile = useConfirmedCvProfile();
    await profile.loadVersions();
    expect(fetchMock).toHaveBeenCalledWith('/api/account/cv/versions', {
      method: 'GET',
      headers: authed
    });
    expect(profile.latestVersion.value?.version).toBe(2);
    expect(profile.versionCount.value).toBe(2);
    expect(profile.loaded.value).toBe(true);
    expect(profile.loading.value).toBe(false);

    await expect(useConfirmedCvProfile().loadVersions()).resolves.toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('fetches again when forced', async () => {
    fetchMock.mockResolvedValueOnce({ versions: [version(1)] });
    const profile = useConfirmedCvProfile();
    await profile.loadVersions();
    fetchMock.mockResolvedValueOnce({ versions: [] });
    await expect(profile.loadVersions(true)).resolves.toEqual([]);
    expect(profile.latestVersion.value).toBeNull();
  });

  it("never shows one user's versions to another signing in after", async () => {
    fetchMock.mockResolvedValueOnce({ versions: [version(1)] });
    const profile = useConfirmedCvProfile();
    await profile.loadVersions();
    user.value = fakeUser('u2');
    expect(profile.loaded.value).toBe(false);
    expect(profile.versions.value).toEqual([]);
  });

  it('refuses when signed out, and clears loading after a failure', async () => {
    user.value = null;
    const profile = useConfirmedCvProfile();
    await expect(profile.loadVersions()).rejects.toMatchObject({ statusCode: 401 });
    expect(profile.loading.value).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('works without a Firebase auth instance', async () => {
    authInstance = null;
    fetchMock.mockResolvedValueOnce({ versions: [] });
    await expect(useConfirmedCvProfile().loadVersions()).resolves.toEqual([]);
  });
});

describe('saveVersion', () => {
  it("posts the request and takes the server's list after it", async () => {
    fetchMock.mockResolvedValueOnce({ version: version(3), versions: [version(3), version(2)] });
    const profile = useConfirmedCvProfile();
    const request = { source: 'manual' as const, sourceCvId: null, profile: {} as never };
    await expect(profile.saveVersion(request)).resolves.toEqual(version(3));
    expect(fetchMock).toHaveBeenCalledWith('/api/account/cv/versions', {
      method: 'POST',
      body: request,
      headers: authed
    });
    expect(profile.versions.value.map((item) => item.version)).toEqual([3, 2]);
  });
});

const META = {
  scoreUsage: { used: 2, limit: 20, resetsAt: '2027-01-01T00:00:00.000Z' },
  checklistCandidates: [],
  rulesUpdated: false,
  autoScoreDue: false,
  aiConsentGiven: true
};

describe('the CV score (openspec cv-score)', () => {
  it('keeps the score state that comes with the list', async () => {
    fetchMock.mockResolvedValueOnce({ versions: [version(1)], ...META });
    const profile = useConfirmedCvProfile();
    expect(profile.scoreMeta.value).toBeNull();
    await profile.loadVersions();
    expect(profile.scoreMeta.value).toEqual(META);
    user.value = fakeUser('u2');
    expect(profile.scoreMeta.value).toBeNull();
  });

  it('scores a version, passing consent, and takes the new state', async () => {
    const profile = useConfirmedCvProfile();
    const meta = { ...META, scoreUsage: { ...META.scoreUsage, used: 3 } };
    fetchMock.mockResolvedValueOnce({ version: version(2), versions: [version(2)], ...meta });
    await expect(profile.scoreVersion(2, { aiConsent: true })).resolves.toEqual(version(2));
    expect(fetchMock).toHaveBeenCalledWith('/api/account/cv/versions/2/score', {
      method: 'POST',
      body: { aiConsent: true },
      headers: authed
    });
    expect(profile.scoreMeta.value?.scoreUsage.used).toBe(3);
    expect(profile.scoring.value).toBe(false);
    // a new score changes the skills Other roles for you ranks by
    expect(clearOtherRoles).toHaveBeenCalledOnce();
  });

  it('clears scoring after a failure', async () => {
    const profile = useConfirmedCvProfile();
    fetchMock.mockRejectedValueOnce(Object.assign(new Error('x'), { statusCode: 503 }));
    await expect(profile.scoreVersion(1)).rejects.toMatchObject({ statusCode: 503 });
    expect(profile.scoring.value).toBe(false);
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ body: {} });
    expect(clearOtherRoles).not.toHaveBeenCalled();
  });

  it('never lets a list sent before a score overwrite it', async () => {
    const profile = useConfirmedCvProfile();
    let listArrives: (value: unknown) => void = () => undefined;
    fetchMock.mockReturnValueOnce(new Promise((resolve) => (listArrives = resolve)));
    const listing = profile.loadVersions(true);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const scored = { ...version(1), scoreStatus: 'scored' } as CvVersion;
    fetchMock.mockResolvedValueOnce({ version: scored, versions: [scored], ...META });
    await profile.scoreVersion(1);
    listArrives({ versions: [version(1)], ...META, autoScoreDue: true });
    await expect(listing).resolves.toEqual([scored]);
    expect(profile.versions.value).toEqual([scored]);
    // and its stale autoScoreDue starts no background score
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('sends an answer as a PATCH', async () => {
    const profile = useConfirmedCvProfile();
    fetchMock.mockResolvedValueOnce({ version: version(1), versions: [version(1)], ...META });
    await profile.answerScore(1, { action: 'keep_role_order' });
    expect(fetchMock).toHaveBeenCalledWith('/api/account/cv/versions/1/score', {
      method: 'PATCH',
      body: { action: 'keep_role_order' },
      headers: authed
    });
    expect(profile.versions.value).toEqual([version(1)]);
  });

  it('scores a due version in the background once, without waiting for it', async () => {
    let finish: (value: unknown) => void = () => undefined;
    fetchMock
      .mockResolvedValueOnce({ versions: [version(4)], ...META, autoScoreDue: true })
      .mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    const profile = useConfirmedCvProfile();
    await expect(profile.loadVersions()).resolves.toEqual([version(4)]);
    expect(fetchMock).toHaveBeenLastCalledWith('/api/account/cv/versions/4/score', {
      method: 'POST',
      body: {},
      headers: authed
    });
    await vi.waitFor(() => expect(profile.scoring.value).toBe(true));
    finish({ version: version(4), versions: [version(4)], ...META });
    await vi.waitFor(() => expect(profile.scoring.value).toBe(false));

    fetchMock.mockResolvedValueOnce({ versions: [version(4)], ...META, autoScoreDue: true });
    await profile.loadVersions(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('reloads the list once after a background score fails, scoring nothing again', async () => {
    const down = { ...version(1), scoreStatus: 'ai_unavailable' } as CvVersion;
    fetchMock
      .mockResolvedValueOnce({ versions: [version(1)], ...META, autoScoreDue: true })
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValueOnce({ versions: [down], ...META, autoScoreDue: true });
    const profile = useConfirmedCvProfile();
    await profile.loadVersions();
    await vi.waitFor(() => expect(profile.versions.value).toEqual([down]));
    expect(profile.scoring.value).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('keeps the list when that reload fails too', async () => {
    fetchMock
      .mockResolvedValueOnce({ versions: [version(1)], ...META, autoScoreDue: true })
      .mockRejectedValueOnce(new Error('down'))
      .mockRejectedValueOnce(new Error('offline'));
    const profile = useConfirmedCvProfile();
    await profile.loadVersions();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    await vi.waitFor(() => expect(profile.loading.value).toBe(false));
    expect(profile.versions.value).toEqual([version(1)]);
  });

  it('starts no background score with no versions, or while one is running', async () => {
    fetchMock.mockResolvedValueOnce({ versions: [], ...META, autoScoreDue: true });
    const profile = useConfirmedCvProfile();
    await profile.loadVersions();
    profile.scoring.value = true;
    fetchMock.mockResolvedValueOnce({ versions: [version(1)], ...META, autoScoreDue: true });
    await profile.loadVersions(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('fetchSkillSuggestions', () => {
  it('asks once per SOC and keeps the answer', async () => {
    const answer = {
      soc: '2134',
      skills: [{ label: 'SQL', importance: 'essential' }],
      unavailable: false
    };
    fetchMock.mockResolvedValueOnce(answer);
    const profile = useConfirmedCvProfile();
    await expect(profile.fetchSkillSuggestions('2134')).resolves.toEqual(answer);
    await expect(profile.fetchSkillSuggestions('2134')).resolves.toEqual(answer);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/account/skills/suggest', {
      method: 'GET',
      query: { soc: '2134' },
      headers: authed
    });
  });

  it('asks again after an unavailable answer', async () => {
    fetchMock.mockResolvedValue({ soc: '2134', skills: [], unavailable: true });
    const profile = useConfirmedCvProfile();
    await profile.fetchSkillSuggestions('2134');
    await profile.fetchSkillSuggestions('2134');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('fetchTransferFactors', () => {
  it('asks only for the SOCs it has no factor for, never the current one', async () => {
    const profile = useConfirmedCvProfile();
    fetchMock.mockResolvedValueOnce({ factors: { '3131': 0.5 }, unavailable: false });
    await expect(profile.fetchTransferFactors('2134', ['3131', '2134', '3131'])).resolves.toEqual({
      factors: { '3131': 0.5 },
      unavailable: false
    });
    expect(fetchMock).toHaveBeenLastCalledWith('/api/account/cv/transfer-factors', {
      method: 'POST',
      body: { currentSoc: '2134', otherSocs: ['3131'] },
      headers: authed
    });

    fetchMock.mockResolvedValueOnce({ factors: { '1223': 0.1 }, unavailable: false });
    await expect(profile.fetchTransferFactors('2134', ['3131', '1223'])).resolves.toEqual({
      factors: { '3131': 0.5, '1223': 0.1 },
      unavailable: false
    });
    expect(fetchMock).toHaveBeenLastCalledWith('/api/account/cv/transfer-factors', {
      method: 'POST',
      body: { currentSoc: '2134', otherSocs: ['1223'] },
      headers: authed
    });

    // all known now: no call at all
    await profile.fetchTransferFactors('2134', ['1223']);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('makes no call when there is nothing else to compare', async () => {
    await expect(useConfirmedCvProfile().fetchTransferFactors('2134', ['2134'])).resolves.toEqual({
      factors: {},
      unavailable: false
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('uses an unavailable answer once and asks again next time', async () => {
    const profile = useConfirmedCvProfile();
    fetchMock.mockResolvedValue({ factors: { '3131': 0.1 }, unavailable: true });
    await expect(profile.fetchTransferFactors('2134', ['3131', '5434'])).resolves.toEqual({
      factors: { '3131': 0.1, '5434': 0.1 },
      unavailable: true
    });
    await profile.fetchTransferFactors('2134', ['3131']);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('counts a SOC the server left out at 0.1', async () => {
    const profile = useConfirmedCvProfile();
    fetchMock.mockResolvedValueOnce({ factors: {}, unavailable: false });
    await expect(profile.fetchTransferFactors('2134', ['3131'])).resolves.toEqual({
      factors: { '3131': 0.1 },
      unavailable: false
    });
  });
});

describe('clearConfirmedProfile and errorMessage', () => {
  it('forgets the versions', async () => {
    fetchMock.mockResolvedValueOnce({ versions: [version(1)] });
    const profile = useConfirmedCvProfile();
    await profile.loadVersions();
    profile.clearConfirmedProfile();
    expect(profile.loaded.value).toBe(false);
    expect(profile.versions.value).toEqual([]);
  });

  it("translates the server's reason", () => {
    const error = { data: { data: { reason: 'invalid-soc-code' } } };
    expect(useConfirmedCvProfile().errorMessage(error)).toBe(
      't:account.cv.errors.invalid-soc-code'
    );
  });
});
