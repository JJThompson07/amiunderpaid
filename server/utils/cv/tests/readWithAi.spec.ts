// cspell:ignore Thamesford
// The SDK is replaced by a fake throughout: these tests never call Anthropic.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APIConnectionError, APIConnectionTimeoutError, APIError } from '@anthropic-ai/sdk';
import { CV_SCHEMA } from '../../../../shared/utils/cvRead';
import type { CvReadData } from '../../../../shared/utils/cvRead';
import { fakeDb } from '../../../../shared/utils/tests/fixtures/fakeFirestore';

const { constructed, mockCreate } = vi.hoisted(() => ({
  constructed: [] as unknown[],
  mockCreate: vi.fn()
}));
vi.mock('@anthropic-ai/sdk', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  class FakeAnthropic {
    messages = { create: mockCreate };
    constructor(options: unknown) {
      constructed.push(options);
    }
  }
  return { ...actual, default: FakeAnthropic };
});

// every read records its usage (openspec ai-usage-tracking): into a fake, never Firestore
const { usageStore } = vi.hoisted(() => ({ usageStore: { current: null as unknown } }));
vi.mock('../../firebase', () => ({ useAdminFirestore: (): unknown => usageStore.current }));

let apiKey: unknown = 'sk-ant-test-key';
vi.stubGlobal('useRuntimeConfig', () => ({ anthropicApiKey: apiKey }));
vi.stubGlobal(
  'createError',
  (input: { statusCode: number; statusMessage: string; data?: unknown }) =>
    Object.assign(new Error(input.statusMessage), input)
);

const { AI_MAX_RETRIES, AI_TIMEOUT_MS, readCvWithAi } = await import('../readWithAi');

const CV_TEXT = '[Candidate]\nExperience\nEmployer 1\nShift Manager, 2020 - Present';
const CV: CvReadData = {
  summary: 'Led shifts at Employer 1.',
  roles: [
    {
      title: 'Shift Manager',
      employer: 'Employer 1',
      start: '2020',
      end: 'present',
      partTime: false,
      responsibilities: ['Ran Employer 1 night shift'],
      achievements: []
    }
  ],
  careerBreaks: [],
  skills: ['Scheduling'],
  education: [],
  certifications: [],
  projects: [
    {
      kind: 'project',
      title: 'Rota app',
      description: 'Built a rota planner [Link]',
      start: null,
      end: null,
      hasLink: true
    }
  ],
  languages: []
};
const input = {
  anonymisedText: CV_TEXT,
  employerMap: { 'Employer 1': 'Thamesford Manufacturing Ltd' },
  depth: 'deepest' as const
};
const NOW = new Date(Date.UTC(2027, 1, 3));

const answer = (text: string, stopReason = 'end_turn'): object => ({
  stop_reason: stopReason,
  content: [
    { type: 'thinking', thinking: '', signature: 's' },
    { type: 'text', text }
  ]
});

const apiError = (status: number): APIError =>
  APIError.generate(
    status,
    { type: 'error', error: { type: 'x', message: 'nope' } },
    'nope',
    new Headers()
  );

let logError: ReturnType<typeof vi.spyOn>;

let usage: ReturnType<typeof fakeDb>;
const usageRecords = (): Record<string, unknown>[] =>
  [...usage.docs.entries()]
    .filter(([path]) => path.startsWith('ai_usage_records/'))
    .map(([, data]) => data);

beforeEach(() => {
  usage = fakeDb();
  usageStore.current = usage.db;
  apiKey = 'sk-ant-test-key';
  constructed.length = 0;
  mockCreate.mockReset();
  logError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('readCvWithAi: the request', () => {
  it('sends only the anonymised text, with the tested prompt, schema and effort, and no temperature', async () => {
    mockCreate.mockResolvedValueOnce(answer(JSON.stringify(CV)));
    await readCvWithAi(input, { now: NOW });
    expect(constructed).toEqual([
      { apiKey: 'sk-ant-test-key', timeout: AI_TIMEOUT_MS, maxRetries: AI_MAX_RETRIES }
    ]);
    expect(mockCreate).toHaveBeenCalledOnce();
    const params = mockCreate.mock.calls[0]![0] as Record<string, unknown>;
    expect(params).toEqual({
      model: 'claude-fable-5-2',
      max_tokens: 16_000,
      system: [{ type: 'text', text: expect.any(String), cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: CV_TEXT }],
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: CV_SCHEMA } }
    });
    expect(params).not.toHaveProperty('temperature');
    const [system] = params.system as { text: string }[];
    expect(system!.text).toContain('- Today is February 2027.');
  });

  it.each([
    ['base', 'claude-sonnet-5-5'],
    ['deeper', 'claude-opus-5-5'],
    ['deepest', 'claude-fable-5-2']
  ] as const)('uses the %s model', async (depth, model) => {
    mockCreate.mockResolvedValueOnce(answer(JSON.stringify(CV)));
    await readCvWithAi({ ...input, depth });
    expect(mockCreate.mock.calls[0]![0]).toMatchObject({ model });
  });

  it('uses an injected client without reading the key', async () => {
    apiKey = undefined;
    const create = vi.fn().mockResolvedValueOnce(answer(JSON.stringify(CV)));
    await readCvWithAi(input, { client: { messages: { create } } as never });
    expect(create).toHaveBeenCalledOnce();
    expect(constructed).toEqual([]);
  });
});

describe('readCvWithAi: the answer', () => {
  it('returns the checked CV with employer names put back', async () => {
    mockCreate.mockResolvedValueOnce(answer(JSON.stringify(CV)));
    const cv = await readCvWithAi(input);
    expect(cv.roles[0]!.employer).toBe('Thamesford Manufacturing Ltd');
    expect(cv.summary).toBe('Led shifts at Thamesford Manufacturing Ltd.');
    expect(cv.roles[0]!.responsibilities).toEqual(['Ran Thamesford Manufacturing Ltd night shift']);
    expect(cv.projects[0]!.hasLink).toBe(true);
  });

  it.each([
    ['a refusal', answer(JSON.stringify(CV), 'refusal')],
    ['a cut-off answer', answer('{"summary":', 'max_tokens')],
    ['no stop reason', answer(JSON.stringify(CV), null as never)],
    ['no text block', { stop_reason: 'end_turn', content: [] }],
    ['text that is not JSON', answer('Here is the CV: {')],
    ['JSON missing a section', answer(JSON.stringify({ ...CV, skills: undefined }))],
    [
      'a project with no hasLink',
      answer(JSON.stringify({ ...CV, projects: [{ ...CV.projects[0], hasLink: undefined }] }))
    ]
  ])('rejects %s as ai-output-invalid, with no guess at the CV', async (_label, response) => {
    mockCreate.mockResolvedValueOnce(response);
    await expect(readCvWithAi(input)).rejects.toMatchObject({
      statusCode: 503,
      data: { reason: 'ai-output-invalid' }
    });
  });
});

describe('readCvWithAi: failures', () => {
  it.each([undefined, '', '   '])('answers an opaque 500 when the key is %j', async (key) => {
    apiKey = key;
    await expect(readCvWithAi(input)).rejects.toMatchObject({
      statusCode: 500,
      statusMessage: 'CV reading is not available.'
    });
    expect(constructed).toEqual([]);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it.each([401, 403])(
    'answers an opaque 500 when the provider refuses our key (%i)',
    async (status) => {
      mockCreate.mockRejectedValueOnce(apiError(status));
      await expect(readCvWithAi(input)).rejects.toMatchObject({ statusCode: 500 });
    }
  );

  it.each([429, 529, 500, 503, 402, 400])('answers ai-unavailable for HTTP %i', async (status) => {
    mockCreate.mockRejectedValueOnce(apiError(status));
    await expect(readCvWithAi(input)).rejects.toMatchObject({
      statusCode: 503,
      data: { reason: 'ai-unavailable' }
    });
  });

  it('answers ai-unavailable when the provider cannot be reached', async () => {
    mockCreate.mockRejectedValueOnce(new APIConnectionError({ message: 'Connection error.' }));
    await expect(readCvWithAi(input)).rejects.toMatchObject({
      data: { reason: 'ai-unavailable' }
    });
  });

  it('answers ai-unavailable for an unexpected error', async () => {
    mockCreate.mockRejectedValueOnce('boom');
    await expect(readCvWithAi(input)).rejects.toMatchObject({
      data: { reason: 'ai-unavailable' }
    });
  });

  it.each([
    ['the client times out', new APIConnectionTimeoutError()],
    ['the provider answers 408', apiError(408)]
  ])('answers ai-timeout when %s', async (_label, error) => {
    mockCreate.mockRejectedValueOnce(error);
    await expect(readCvWithAi(input)).rejects.toMatchObject({
      statusCode: 503,
      data: { reason: 'ai-timeout' }
    });
  });

  it('never logs the key, the CV text or the prompt', async () => {
    mockCreate.mockRejectedValueOnce(
      APIError.generate(401, undefined, 'invalid x-api-key sk-ant-test-key', new Headers())
    );
    await expect(readCvWithAi(input)).rejects.toMatchObject({ statusCode: 500 });
    mockCreate.mockResolvedValueOnce(answer('not json'));
    await expect(readCvWithAi(input)).rejects.toMatchObject({ statusCode: 503 });
    const logged = JSON.stringify(logError.mock.calls);
    expect(logged).not.toContain('sk-ant-test-key');
    expect(logged).not.toContain('Shift Manager');
    expect(logged).not.toContain('[Candidate]');
    expect(logged).not.toContain('not json');
    expect(logged).toContain('AuthenticationError 401');
  });
});

describe('readCvWithAi: the usage record', () => {
  const billed = {
    ...answer(JSON.stringify(CV)),
    usage: { input_tokens: 1200, output_tokens: 800, cache_read_input_tokens: 2634 }
  };

  it('records a read that worked, with its tokens, cost and what commit charged', async () => {
    mockCreate.mockResolvedValueOnce(billed);
    const commit = vi.fn().mockResolvedValue({
      creditsCharged: 3,
      creditsFromFree: 0,
      creditsBought: 3,
      incomeMinor: { GBP: 30, USD: 0 }
    });
    const cv = await readCvWithAi(input, { country: 'usa', commit });
    expect(commit).toHaveBeenCalledWith(cv);
    expect(usageRecords()).toEqual([
      expect.objectContaining({
        toolId: 'cv_reread',
        model: 'claude-fable-5-2',
        depth: 'deepest',
        inputTokens: 1200,
        outputTokens: 800,
        cacheReadTokens: 2634,
        // (1200 * 8 + 800 * 40 + 2634 * 0.2) / 1M
        costUsd: 0.0421268,
        outcome: 'worked',
        creditsCharged: 3,
        incomeMinor: { GBP: 30, USD: 0 },
        country: 'usa'
      })
    ]);
  });

  it('records a refused answer as failed with its tokens, charging nothing and never committing', async () => {
    mockCreate.mockResolvedValueOnce({ ...billed, stop_reason: 'refusal' });
    const commit = vi.fn();
    await expect(readCvWithAi(input, { commit })).rejects.toMatchObject({
      data: { reason: 'ai-output-invalid' }
    });
    expect(commit).not.toHaveBeenCalled();
    expect(usageRecords()).toEqual([
      expect.objectContaining({ outcome: 'failed', inputTokens: 1200, creditsCharged: 0 })
    ]);
  });

  it('records a commit that fails as failed, keeping its error', async () => {
    mockCreate.mockResolvedValueOnce(billed);
    const refused = Object.assign(new Error('Not enough credits.'), { statusCode: 402 });
    await expect(readCvWithAi(input, { commit: () => Promise.reject(refused) })).rejects.toBe(
      refused
    );
    expect(usageRecords()).toEqual([
      expect.objectContaining({ outcome: 'failed', costUsd: 0.0421268, creditsCharged: 0 })
    ]);
  });

  it('records a timeout with an unknown cost', async () => {
    mockCreate.mockRejectedValueOnce(new APIConnectionTimeoutError());
    await expect(readCvWithAi(input)).rejects.toMatchObject({ data: { reason: 'ai-timeout' } });
    expect(usageRecords()).toEqual([
      expect.objectContaining({ outcome: 'timed_out', costUsd: null, country: 'uk' })
    ]);
  });

  it('records nothing when the key is missing and nothing was called', async () => {
    apiKey = '';
    await expect(readCvWithAi(input)).rejects.toMatchObject({ statusCode: 500 });
    expect(usageRecords()).toEqual([]);
  });
});
