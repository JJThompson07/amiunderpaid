// cspell:ignore Thamesford
// POST /api/account/cv/read with the real checks, AI reader and lock, the saved-CV store faked and
// the SDK replaced by a fake: these tests never call Anthropic.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';
import { APIError } from '@anthropic-ai/sdk';
import type { CvReadData } from '../../../../../shared/utils/cvRead';
import { creditCostFor } from '../../../../../shared/utils/credits';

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
const useAdminFirestore = vi.fn();
vi.mock('../../../../utils/consumer/account', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  defineConsumerHandler: <T>(fn: T): T => fn,
  getConsumerAccount,
  limitConsumerByIp,
  limitConsumerByUser,
  requireConsumer
}));
vi.mock('../../../../utils/firebase', () => ({ useAdminFirestore }));
const getSavedCvForServer = vi.fn();
const claimFreeCvReadAndSaveResult = vi.fn();
const spendCreditsAndSaveCvRead = vi.fn();
vi.mock('../../../../utils/cv/saved', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  claimFreeCvReadAndSaveResult,
  getSavedCvForServer,
  spendCreditsAndSaveCvRead
}));
const getCurrentCreditsBalance = vi.fn();
const newCreditSpendId = vi.fn();
vi.mock('../../../../utils/consumer/credits', () => ({
  getCurrentCreditsBalance,
  newCreditSpendId
}));
// the saved prices, as the admin page left them: the defaults unless a test changes them
const getToolCreditCost = vi.fn();
vi.mock('../../../../utils/consumer/creditPrices', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getToolCreditCost
}));
// no Redis: the lock uses this instance's memory
vi.mock('../../../../utils/api/redis', () => ({ getRedis: (): null => null }));

const { clearCvReadLockMemory } = await import('../../../../utils/cv/readLock');
const read = ((await import('../read.post')) as { default: (e: H3Event) => Promise<unknown> })
  .default;

// what POST /api/account/cv saved: anonymised on the server, with its employer map
const SAVED_TEXT = [
  '[Candidate]',
  '',
  'Experience',
  'Employer 1',
  'Shift Manager, Jan 2020 - Present',
  'Ran the night shift; [Candidate] trained twelve new starters.'
].join('\n');
const SAVED = {
  id: 'cv1',
  anonymisedText: SAVED_TEXT,
  employerMap: { 'Employer 1': 'Thamesford Manufacturing Ltd' }
};

// the page sends the price it showed; 3 covers every default
const body = (overrides: Record<string, unknown> = {}): FakeEvent => ({
  body: { cvId: 'cv1', depth: 'base', expectedCost: 3, ...overrides }
});
const INCOME = { creditsFromFree: 1, creditsBought: 1, incomeMinor: { GBP: 10, USD: 0 } };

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
  getSavedCvForServer.mockResolvedValue(SAVED);
  claimFreeCvReadAndSaveResult.mockResolvedValue(true);
  getCurrentCreditsBalance.mockResolvedValue(12);
  newCreditSpendId.mockReturnValue('spend_1');
  spendCreditsAndSaveCvRead.mockResolvedValue({ balanceAfter: 10, income: INCOME });
  getToolCreditCost.mockImplementation(async (toolId, depth) => creditCostFor(toolId, depth));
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
    ['no CV id', body({ cvId: undefined })],
    ['an empty CV id', body({ cvId: '' })],
    ['a path for a CV id', body({ cvId: '../other' })],
    ['a default that is not true or false', body({ makeDefault: 'yes' })],
    ['confirm’s old request instead of a CV id', { body: { text: SAVED_TEXT, depth: 'base' } }]
  ])('refuses %s with a 400', async (_label, event) => {
    expect(await outcome(read(asEvent(event)))).toBe('400');
    expect(getSavedCvForServer).not.toHaveBeenCalled();
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('answers 404 for a saved CV that is not there', async () => {
    getSavedCvForServer.mockRejectedValueOnce(
      Object.assign(new Error('x'), { statusCode: 404, data: { reason: 'cv-not-found' } })
    );
    expect(await outcome(read(asEvent(body({ cvId: 'gone' }))))).toBe('404 cv-not-found');
    expect(getSavedCvForServer).toHaveBeenCalledWith('u1', 'gone');
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('answers 404 when the user has no consumer profile', async () => {
    getConsumerAccount.mockResolvedValueOnce(null);
    expect(await outcome(read(asEvent(body())))).toBe('404');
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('never charges the free read, at any depth, and needs no price from the page', async () => {
    await read(asEvent(body({ depth: 'deepest', expectedCost: undefined })));
    expect(getToolCreditCost).not.toHaveBeenCalled();
    expect(getCurrentCreditsBalance).not.toHaveBeenCalled();
    expect(spendCreditsAndSaveCvRead).not.toHaveBeenCalled();
    // checked with the email, so a free read used on a deleted account counts (openspec credits)
    expect(getConsumerAccount).toHaveBeenCalledWith('u1', { email: 'a@b.test' });
  });
});

describe('POST /api/account/cv/read: paid reads (spend-credits)', () => {
  beforeEach(() => {
    getConsumerAccount.mockResolvedValue({ uid: 'u1', freeCvReadUsedAt: '2026-12-17' });
  });

  it('charges by depth, after the read, and returns the balance', async () => {
    const response = (await read(asEvent(body({ depth: 'deeper' })))) as Record<string, unknown>;
    expect(getCurrentCreditsBalance).toHaveBeenCalledWith('u1', {
      email: 'a@b.test',
      emailVerified: true
    });
    expect(spendCreditsAndSaveCvRead).toHaveBeenCalledWith(
      'u1',
      'cv1',
      { data: expect.any(Object), depth: 'deeper', readAt: response.readAt },
      { cost: 2, spendId: 'spend_1', makeDefault: false }
    );
    expect(mockCreate.mock.invocationCallOrder[0]).toBeLessThan(
      spendCreditsAndSaveCvRead.mock.invocationCallOrder[0]!
    );
    expect(response).toMatchObject({ cvId: 'cv1', depth: 'deeper', creditsBalance: 10 });
    expect(claimFreeCvReadAndSaveResult).not.toHaveBeenCalled();
  });

  it.each([
    ['base', 1],
    ['deepest', 3]
  ])('prices %s at %i, whatever the page says', async (depth, cost) => {
    await read(asEvent(body({ depth, cost: 0, price: 0 })));
    expect(spendCreditsAndSaveCvRead.mock.calls[0]![3]).toMatchObject({ cost });
  });

  it('charges the saved price, worked out once before the AI is called', async () => {
    getToolCreditCost.mockResolvedValueOnce(2).mockResolvedValue(9);
    await read(asEvent(body({ depth: 'base' })));
    expect(getToolCreditCost).toHaveBeenCalledOnce();
    expect(getToolCreditCost).toHaveBeenCalledWith('cv_reread', 'base');
    expect(getToolCreditCost.mock.invocationCallOrder[0]).toBeLessThan(
      mockCreate.mock.invocationCallOrder[0]!
    );
    expect(spendCreditsAndSaveCvRead.mock.calls[0]![3]).toMatchObject({ cost: 2 });
  });

  it.each([
    ['above the price the page showed', { expectedCost: 2 }],
    ['with no price from the page', { expectedCost: undefined }],
    ['with a price that is not a number', { expectedCost: '3' }]
  ])('refuses a read priced %s with a 409, before the AI or any charge', async (_label, sent) => {
    expect(await outcome(read(asEvent(body({ depth: 'deepest', ...sent }))))).toBe(
      '409 price-changed'
    );
    // with the new price, for the message
    await expect(read(asEvent(body({ depth: 'deepest', ...sent })))).rejects.toMatchObject({
      data: { reason: 'price-changed', cost: 3 }
    });
    expect(mockCreate).not.toHaveBeenCalled();
    expect(getCurrentCreditsBalance).not.toHaveBeenCalled();
    expect(spendCreditsAndSaveCvRead).not.toHaveBeenCalled();
  });

  it('charges a lower price than the page showed at the lower price', async () => {
    getToolCreditCost.mockResolvedValueOnce(1);
    await read(asEvent(body({ depth: 'deeper', expectedCost: 2 })));
    expect(spendCreditsAndSaveCvRead.mock.calls[0]![3]).toMatchObject({ cost: 1 });
  });

  it('refuses a read the balance cannot cover before calling the AI', async () => {
    getCurrentCreditsBalance.mockResolvedValueOnce(1);
    expect(await outcome(read(asEvent(body({ depth: 'deepest' }))))).toBe(
      '402 insufficient-credits'
    );
    expect(mockCreate).not.toHaveBeenCalled();
    expect(getSavedCvForServer).not.toHaveBeenCalled();
    expect(spendCreditsAndSaveCvRead).not.toHaveBeenCalled();
  });

  it('passes on the 402 when the balance fell short while the AI ran', async () => {
    spendCreditsAndSaveCvRead.mockRejectedValueOnce(
      Object.assign(new Error('x'), { statusCode: 402, data: { reason: 'insufficient-credits' } })
    );
    expect(await outcome(read(asEvent(body())))).toBe('402 insufficient-credits');
  });

  it('takes nothing when the AI read fails', async () => {
    mockCreate.mockRejectedValueOnce(new Error('network down'));
    expect(await outcome(read(asEvent(body())))).toMatch(/^503/);
    expect(spendCreditsAndSaveCvRead).not.toHaveBeenCalled();
  });

  it('saves the default with the spend when ticked', async () => {
    await read(asEvent(body({ depth: 'deeper', makeDefault: true })));
    expect(spendCreditsAndSaveCvRead.mock.calls[0]![3]).toMatchObject({ makeDefault: true });
  });

  it('frees the lock after a paid read, so the next one can start', async () => {
    await read(asEvent(body()));
    expect(await outcome(read(asEvent(body())))).toBe('ok');
  });
});

describe('POST /api/account/cv/read: what reaches the AI', () => {
  it('sends the saved anonymised text and puts the employer back from the saved map', async () => {
    const response = (await read(asEvent(body()))) as Record<string, unknown>;
    expect(sentText()).toBe(SAVED_TEXT);
    expect(response).toEqual({
      cvId: 'cv1',
      cv: { ...CV, roles: [{ ...CV.roles[0], employer: 'Thamesford Manufacturing Ltd' }] },
      depth: 'base',
      readAt: expect.any(String)
    });
  });

  it('ignores any text or employer map the page sends', async () => {
    await read(
      asEvent(
        body({
          text: 'Sam Fielding sam.fielding@example.com',
          anonymisedText: 'Sam Fielding sam.fielding@example.com',
          employerMap: { 'Employer 1': 'Somewhere Else' }
        })
      )
    );
    expect(sentText()).toBe(SAVED_TEXT);
    const [, , saved] = claimFreeCvReadAndSaveResult.mock.calls[0] as [string, string, never];
    expect(JSON.stringify(saved)).not.toContain('Somewhere Else');
  });

  it('saves the result with the CV and the free read together, only after the read', async () => {
    const response = (await read(asEvent(body({ depth: 'deepest' })))) as { readAt: string };
    expect(mockCreate.mock.calls[0]![0]).toMatchObject({ model: 'claude-fable-5-2' });
    expect(claimFreeCvReadAndSaveResult).toHaveBeenCalledWith(
      'u1',
      'cv1',
      {
        data: { ...CV, roles: [{ ...CV.roles[0], employer: 'Thamesford Manufacturing Ltd' }] },
        depth: 'deepest',
        readAt: response.readAt
      },
      { email: 'a@b.test', makeDefault: false }
    );
    expect(mockCreate.mock.invocationCallOrder[0]).toBeLessThan(
      claimFreeCvReadAndSaveResult.mock.invocationCallOrder[0]!
    );
  });

  it('saves the default with the free read when ticked', async () => {
    await read(asEvent(body({ makeDefault: true })));
    expect(claimFreeCvReadAndSaveResult.mock.calls[0]![3]).toEqual({
      email: 'a@b.test',
      makeDefault: true
    });
  });

  it('refuses the result when another read claimed the free read first', async () => {
    claimFreeCvReadAndSaveResult.mockResolvedValueOnce(false);
    expect(await outcome(read(asEvent(body())))).toBe('403 free-read-already-used');
  });

  it('answers 404 when the CV was deleted during the read', async () => {
    claimFreeCvReadAndSaveResult.mockRejectedValueOnce(
      Object.assign(new Error('x'), { statusCode: 404, data: { reason: 'cv-not-found' } })
    );
    expect(await outcome(read(asEvent(body())))).toBe('404 cv-not-found');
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
    // the lock is free again: the next read reaches the balance check
    getConsumerAccount.mockResolvedValueOnce({ uid: 'u1', freeCvReadUsedAt: '2026-12-17' });
    getCurrentCreditsBalance.mockResolvedValueOnce(0);
    expect(await outcome(read(asEvent(body())))).toBe('402 insufficient-credits');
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
      (): unknown =>
        claimFreeCvReadAndSaveResult.mockRejectedValueOnce(new Error('firestore down')),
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
      expect(claimFreeCvReadAndSaveResult).not.toHaveBeenCalled();
    }
    // the lock was released: a retry is not refused as in progress
    apiKey = 'sk-ant-test-key';
    mockCreate.mockResolvedValueOnce(answer());
    expect(await outcome(read(asEvent(body())))).toBe('ok');
  });
});
