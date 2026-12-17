// cspell:ignore Thamesford samfielding
// POST /api/account/cv/read with the real checks, anonymisation, AI reader and lock, and the SDK
// replaced by a fake: these tests never call Anthropic.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';
import { APIError } from '@anthropic-ai/sdk';
import type { CvReadData } from '../../../../../shared/utils/cvRead';

type FakeEvent = { body?: unknown };
const asEvent = (e: FakeEvent): H3Event => e as unknown as H3Event;

let enabled: unknown = true;
let apiKey: unknown = 'sk-ant-test-key';
vi.stubGlobal('useRuntimeConfig', () => ({
  anthropicApiKey: apiKey,
  public: { consumerAccountsEnabled: enabled }
}));
vi.stubGlobal('readBody', async (e: FakeEvent) => {
  if (e.body instanceof Error) {
    throw e.body;
  }
  return e.body;
});
vi.stubGlobal(
  'createError',
  (input: { statusCode: number; statusMessage: string; data?: unknown }) =>
    Object.assign(new Error(input.statusMessage), input)
);

const { mockCreate } = vi.hoisted(() => ({ mockCreate: vi.fn() }));
vi.mock('@anthropic-ai/sdk', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  class FakeAnthropic {
    messages = { create: mockCreate };
  }
  return { ...actual, default: FakeAnthropic };
});

const requireConsumer = vi.fn();
const limitConsumerByIp = vi.fn();
const limitConsumerByUser = vi.fn();
const getConsumerAccount = vi.fn();
const claimFreeCvRead = vi.fn();
const useAdminFirestore = vi.fn();
vi.mock('../../../../utils/consumer/account', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  claimFreeCvRead,
  defineConsumerHandler: <T>(fn: T): T => fn,
  getConsumerAccount,
  limitConsumerByIp,
  limitConsumerByUser,
  requireConsumer
}));
vi.mock('../../../../utils/firebase', () => ({ useAdminFirestore }));
// no Redis: the lock uses this instance's memory
vi.mock('../../../../utils/api/redis', () => ({ getRedis: (): null => null }));

const { clearCvReadLockMemory } = await import('../../../../utils/cv/readLock');
const read = ((await import('../read.post')) as { default: (e: H3Event) => Promise<unknown> })
  .default;

const TEXT = [
  'Sam Fielding',
  'sam.fielding@example.com | 07700 900123 | linkedin.com/in/samfielding',
  '',
  'Experience',
  'Thamesford Manufacturing Ltd',
  'Shift Manager, Jan 2020 - Present',
  'Ran the night shift; Sam Fielding trained twelve new starters.'
].join('\n');

const body = (overrides: Record<string, unknown> = {}): FakeEvent => ({
  body: {
    text: TEXT,
    candidateName: 'Sam Fielding',
    employerMode: 'remove_for_me',
    aiConsent: true,
    depth: 'base',
    ...overrides
  }
});

const CV: CvReadData = {
  summary: null,
  roles: [
    {
      title: 'Shift Manager',
      employer: 'Employer 1',
      start: '2020-01',
      end: 'present',
      partTime: false,
      responsibilities: ['Ran the night shift'],
      achievements: []
    }
  ],
  careerBreaks: [],
  skills: [],
  education: [],
  certifications: [],
  projects: [],
  languages: []
};
const answer = (cv: unknown = CV): object => ({
  stop_reason: 'end_turn',
  content: [{ type: 'text', text: JSON.stringify(cv) }]
});

const outcome = async (promise: Promise<unknown>): Promise<string> =>
  promise.then(
    () => 'ok',
    (error: { statusCode?: number; data?: { reason?: string } }) =>
      `${error.statusCode}${error.data?.reason ? ` ${error.data.reason}` : ''}`
  );

const sentText = (): string => {
  const params = mockCreate.mock.calls[0]![0] as { messages: { content: string }[] };
  return params.messages[0]!.content;
};

beforeEach(() => {
  vi.clearAllMocks();
  clearCvReadLockMemory();
  enabled = true;
  apiKey = 'sk-ant-test-key';
  requireConsumer.mockResolvedValue({ uid: 'u1', emailVerified: true, email: 'a@b.test' });
  getConsumerAccount.mockResolvedValue({ uid: 'u1', freeCvReadUsedAt: null });
  claimFreeCvRead.mockResolvedValue(true);
  mockCreate.mockResolvedValue(answer());
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('POST /api/account/cv/read: who can read', () => {
  it('answers 404 with the switch off, before any limit, auth, body or store work', async () => {
    enabled = false;
    expect(await outcome(read(asEvent(body())))).toBe('404');
    expect(limitConsumerByIp).not.toHaveBeenCalled();
    expect(requireConsumer).not.toHaveBeenCalled();
    expect(getConsumerAccount).not.toHaveBeenCalled();
    expect(useAdminFirestore).not.toHaveBeenCalled();
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('counts the IP limit first and passes on its 429', async () => {
    limitConsumerByIp.mockRejectedValueOnce(Object.assign(new Error('x'), { statusCode: 429 }));
    expect(await outcome(read(asEvent(body())))).toBe('429');
    expect(limitConsumerByIp).toHaveBeenCalledWith(expect.anything(), 'cvRead');
    expect(requireConsumer).not.toHaveBeenCalled();
  });

  it('passes on a 401 for no sign-in', async () => {
    requireConsumer.mockRejectedValueOnce(Object.assign(new Error('x'), { statusCode: 401 }));
    expect(await outcome(read(asEvent(body())))).toBe('401');
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('needs a verified email before anything is read', async () => {
    requireConsumer.mockResolvedValueOnce({ uid: 'u1', emailVerified: false, email: 'a@b.test' });
    expect(await outcome(read(asEvent(body())))).toBe('403 email-verification-required');
    expect(limitConsumerByUser).not.toHaveBeenCalled();
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('passes on the per-user 429', async () => {
    limitConsumerByUser.mockRejectedValueOnce(Object.assign(new Error('x'), { statusCode: 429 }));
    expect(await outcome(read(asEvent(body())))).toBe('429');
    expect(limitConsumerByUser).toHaveBeenCalledWith(expect.anything(), 'u1', 'cvRead');
    expect(mockCreate).not.toHaveBeenCalled();
  });
});

describe('POST /api/account/cv/read: the request', () => {
  it.each<[string, FakeEvent]>([
    ['no body', { body: null }],
    ['an unreadable body', { body: new Error('bad json') }],
    ['no depth', body({ depth: undefined })],
    ['an unknown depth', body({ depth: 'Deepest' })],
    ['too little text', body({ text: 'short' })],
    ['an unknown employer mode', body({ employerMode: 'hide' })],
    ['a bad edit', body({ employerMode: 'remove_myself', editedText: 1 })]
  ])('refuses %s with a 400', async (_label, event) => {
    expect(await outcome(read(asEvent(event)))).toBe('400');
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('needs AI consent', async () => {
    expect(await outcome(read(asEvent(body({ aiConsent: false }))))).toBe(
      '400 ai-consent-required'
    );
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('answers 404 when the user has no consumer profile', async () => {
    getConsumerAccount.mockResolvedValueOnce(null);
    expect(await outcome(read(asEvent(body())))).toBe('404');
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('refuses a second read once the free read is used', async () => {
    getConsumerAccount.mockResolvedValueOnce({ uid: 'u1', freeCvReadUsedAt: '2026-12-17' });
    expect(await outcome(read(asEvent(body())))).toBe('403 free-read-already-used');
    expect(mockCreate).not.toHaveBeenCalled();
    expect(claimFreeCvRead).not.toHaveBeenCalled();
  });
});

describe('POST /api/account/cv/read: what reaches the AI', () => {
  it('anonymises again on the server, so no contact details, name or employer get through', async () => {
    const response = await read(asEvent(body()));
    const sent = sentText();
    expect(sent).not.toMatch(/sam\.fielding@example\.com|07700|linkedin|Sam|Fielding/);
    expect(sent).not.toContain('Thamesford');
    expect(sent).toContain('[Candidate]');
    expect(sent).toContain('Employer 1');
    // the server's own map puts the employer back
    expect(response).toEqual({
      cv: { ...CV, roles: [{ ...CV.roles[0], employer: 'Thamesford Manufacturing Ltd' }] },
      depth: 'base'
    });
  });

  it('ignores anonymised text or an employer map the page sends', async () => {
    await read(
      asEvent(
        body({
          anonymisedText: 'Sam Fielding sam.fielding@example.com',
          employerMap: { 'Employer 1': 'Somewhere Else' }
        })
      )
    );
    expect(sentText()).not.toMatch(/Sam|@/);
  });

  it('records the free read with the depth only after the read succeeds', async () => {
    await read(asEvent(body({ depth: 'deepest' })));
    expect(mockCreate.mock.calls[0]![0]).toMatchObject({ model: 'claude-fable-5-2' });
    expect(claimFreeCvRead).toHaveBeenCalledWith('u1', 'deepest');
    expect(mockCreate.mock.invocationCallOrder[0]).toBeLessThan(
      claimFreeCvRead.mock.invocationCallOrder[0]!
    );
  });

  it('refuses the result when another read claimed the free read first', async () => {
    claimFreeCvRead.mockResolvedValueOnce(false);
    expect(await outcome(read(asEvent(body())))).toBe('403 free-read-already-used');
  });
});

describe('POST /api/account/cv/read: the lock and failures', () => {
  it('refuses an overlapping read with a 409, without calling the AI, and frees the lock after', async () => {
    let finish: (value: unknown) => void = () => undefined;
    mockCreate.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const first = read(asEvent(body()));
    await vi.waitFor(() => expect(mockCreate).toHaveBeenCalledOnce());
    expect(await outcome(read(asEvent(body())))).toBe('409 read-in-progress');
    expect(mockCreate).toHaveBeenCalledOnce();
    finish(answer());
    expect(await outcome(first)).toBe('ok');
    // the lock is free again: the next read reaches the free-read check
    getConsumerAccount.mockResolvedValueOnce({ uid: 'u1', freeCvReadUsedAt: '2026-12-17' });
    expect(await outcome(read(asEvent(body())))).toBe('403 free-read-already-used');
  });

  it.each<[string, () => unknown, string]>([
    ['no API key', (): unknown => (apiKey = ''), '500'],
    [
      'a refused key',
      (): unknown =>
        mockCreate.mockRejectedValueOnce(APIError.generate(401, undefined, 'x', new Headers())),
      '500'
    ],
    [
      'a rate limit',
      (): unknown =>
        mockCreate.mockRejectedValueOnce(APIError.generate(429, undefined, 'x', new Headers())),
      '503 ai-unavailable'
    ],
    [
      'an overload',
      (): unknown =>
        mockCreate.mockRejectedValueOnce(APIError.generate(529, undefined, 'x', new Headers())),
      '503 ai-unavailable'
    ],
    [
      'a refusal',
      (): unknown => mockCreate.mockResolvedValueOnce({ stop_reason: 'refusal', content: [] }),
      '503 ai-output-invalid'
    ],
    [
      'a schema mismatch',
      (): unknown => mockCreate.mockResolvedValueOnce(answer({ roles: 'none' })),
      '503 ai-output-invalid'
    ],
    [
      'a failed save',
      (): unknown => claimFreeCvRead.mockRejectedValueOnce(new Error('firestore down')),
      'firestore down'
    ]
  ])('with %s, records nothing and frees the lock', async (_label, arrange, expected) => {
    arrange();
    const result = await read(asEvent(body())).then(
      () => 'ok',
      (error: Error & { statusCode?: number; data?: { reason?: string } }) =>
        error.statusCode
          ? `${error.statusCode}${error.data?.reason ? ` ${error.data.reason}` : ''}`
          : error.message
    );
    expect(result).toBe(expected);
    if (expected !== 'firestore down') {
      expect(claimFreeCvRead).not.toHaveBeenCalled();
    }
    // the lock was released: a retry is not refused as in progress
    apiKey = 'sk-ant-test-key';
    mockCreate.mockResolvedValueOnce(answer());
    expect(await outcome(read(asEvent(body())))).toBe('ok');
  });
});
