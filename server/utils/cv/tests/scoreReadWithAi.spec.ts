// cspell:ignore Thamesford Managment
// The SDK is replaced by a fake throughout: these tests never call Anthropic.
import { APIConnectionTimeoutError, APIError } from '@anthropic-ai/sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConfirmedCvProfile } from '../../../../shared/utils/cvConfirm';
import { CV_SCORING_READ_SCHEMA } from '../../../../shared/utils/cvScoreRead';
import { fakeDb } from '../../../../shared/utils/tests/fixtures/fakeFirestore';

// every scoring read records its usage (openspec ai-usage-tracking): into a fake, never Firestore
const { usageStore } = vi.hoisted(() => ({ usageStore: { current: null as unknown } }));
vi.mock('../../firebase', () => ({ useAdminFirestore: (): unknown => usageStore.current }));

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

let apiKey: unknown = 'sk-ant-test-key';
vi.stubGlobal('useRuntimeConfig', () => ({ anthropicApiKey: apiKey }));
vi.stubGlobal(
  'createError',
  (input: { statusCode: number; statusMessage: string; data?: unknown }) =>
    Object.assign(new Error(input.statusMessage), input)
);

const { anonymiseScoringText, buildCvScoringPrompt, scoreReadWithAi, scoringPayload } =
  await import('../scoreReadWithAi');
const { AI_MAX_RETRIES, AI_TIMEOUT_MS } = await import('../readWithAi');

const PROFILE: ConfirmedCvProfile = {
  summary: 'Liz Ward runs shifts at Thamesford Manufacturing Ltd.',
  roles: [
    {
      title: 'Shift Manager',
      employer: 'Thamesford Manufacturing Ltd',
      start: '2020',
      end: 'present',
      partTime: false,
      responsibilities: ['Ran the thamesford manufacturing ltd night shift', 'Managment of rotas'],
      achievements: ['Cut waste'],
      socCode: '5443',
      matchedRole: 'Production managers'
    },
    {
      title: 'Clerk',
      employer: 'Thamesford',
      start: '2018',
      end: '2019',
      partTime: false,
      responsibilities: [],
      achievements: [],
      socCode: null,
      matchedRole: null
    }
  ],
  careerBreaks: [],
  skills: ['Excel', 'Rota planning'],
  education: [],
  certifications: [],
  projects: [
    {
      kind: 'project',
      title: 'Rota app',
      description: 'Built by Liz',
      start: null,
      end: null,
      hasLink: false
    }
  ],
  languages: []
};

const input = {
  jobTitle: 'Production managers',
  profile: PROFILE,
  displayName: 'Liz Ward',
  jobSkills: [{ id: 'esco-1', label: 'use spreadsheets software', group: 'core' as const }],
  cachedSkillMappings: [{ skill: 'Excel', matchedSkillId: 'esco-1', relatedToJob: true }]
};

const READ = {
  skills: [
    { userSkill: 'Excel', matchedSkillId: 'esco-1', relatedToJob: true, shownInExperience: false },
    {
      userSkill: 'Rota planning',
      matchedSkillId: null,
      relatedToJob: true,
      shownInExperience: true
    }
  ],
  unquantifiedOutcomes: [{ roleIndex: 0, source: 'achievement', lineIndex: 0 }],
  spellingGrammarFlags: [
    {
      location: 'role_responsibility',
      itemIndex: 0,
      lineIndex: 1,
      flaggedText: 'Managment',
      suggestion: 'Management',
      kind: 'spelling'
    }
  ]
};

const answer = (text: string, stopReason = 'end_turn'): object => ({
  stop_reason: stopReason,
  content: [{ type: 'text', text }]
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

describe('the scoring payload', () => {
  it('never sends an employer or the user name, in any field', () => {
    const payload = scoringPayload(input);
    const sent = JSON.stringify(payload);
    expect(sent).not.toMatch(/thamesford|liz|ward/i);
    expect(sent).not.toContain('employer"');
    expect(payload).toMatchObject({
      jobTitle: 'Production managers',
      summary: '[Candidate] runs shifts at Employer 1.',
      roles: [
        {
          index: 0,
          title: 'Shift Manager',
          responsibilities: ['Ran the Employer 1 night shift', 'Managment of rotas'],
          achievements: ['Cut waste']
        },
        { index: 1, title: 'Clerk', responsibilities: [], achievements: [] }
      ],
      projects: [{ index: 0, title: 'Rota app', description: 'Built by [Candidate]' }],
      skills: ['Excel', 'Rota planning'],
      cachedSkillMappings: [{ skill: 'Excel', matchedSkillId: 'esco-1', relatedToJob: true }],
      jobSkills: input.jobSkills
    });
    // no dates, education or anything else
    expect(Object.keys(payload)).toEqual([
      'jobTitle',
      'summary',
      'roles',
      'projects',
      'skills',
      'cachedSkillMappings',
      'jobSkills'
    ]);
  });

  it('never sends the name on PDFs, even if a caller passes the whole account (openspec report-framework)', () => {
    const withAccount = { ...input, pdfName: 'Elizabeth Ward-Pemberton', reportStyle: 'light' };
    const sent = JSON.stringify(scoringPayload(withAccount));
    expect(sent).not.toMatch(/Elizabeth|Pemberton|pdfName|reportStyle/);
  });

  it('keeps a profile with no summary, descriptions or employers as it is', () => {
    const clean = anonymiseScoringText(
      { ...PROFILE, roles: [{ ...PROFILE.roles[0]!, employer: null }] },
      null
    );
    expect(clean('Thamesford Manufacturing Ltd')).toBe('Thamesford Manufacturing Ltd');
    const payload = scoringPayload({
      ...input,
      profile: {
        ...PROFILE,
        summary: null,
        projects: [{ ...PROFILE.projects[0]!, description: null }]
      }
    });
    expect(payload).toMatchObject({ summary: null, projects: [{ description: null }] });
  });

  it('asks for UK and US spellings both being right and no tool names flagged', () => {
    const prompt = buildCvScoringPrompt();
    expect(prompt).toContain('UK and US spellings are both correct.');
    expect(prompt).toContain('Never flag names of tools, products, software');
  });

  it('reads a UK or a US profile alike (openspec us-cv-skills)', () => {
    expect(buildCvScoringPrompt()).toMatch(/^You read a career profile for/);
    expect(buildCvScoringPrompt()).not.toContain('UK career profile');
  });
});

describe('scoreReadWithAi', () => {
  it('reads at Base depth with the schema and no temperature, and returns the checked read', async () => {
    mockCreate.mockResolvedValueOnce(answer(JSON.stringify(READ)));
    const read = await scoreReadWithAi(input);
    expect(constructed).toEqual([
      { apiKey: 'sk-ant-test-key', timeout: AI_TIMEOUT_MS, maxRetries: AI_MAX_RETRIES }
    ]);
    const params = mockCreate.mock.calls[0]![0] as Record<string, unknown>;
    expect(params).toEqual({
      model: 'claude-sonnet-5-5',
      max_tokens: 8_000,
      system: [
        { type: 'text', text: buildCvScoringPrompt(), cache_control: { type: 'ephemeral' } }
      ],
      messages: [{ role: 'user', content: JSON.stringify(scoringPayload(input)) }],
      output_config: {
        effort: 'medium',
        format: { type: 'json_schema', schema: CV_SCORING_READ_SCHEMA }
      }
    });
    expect(params).not.toHaveProperty('temperature');
    expect(read.skills.map((skill) => skill.userSkill)).toEqual(['Excel', 'Rota planning']);
    expect(read.spellingGrammarFlags).toHaveLength(1);
  });

  it('gives skills back in the profile spelling even when the name was in one', async () => {
    const profile = { ...PROFILE, skills: ['Excel', 'Liz method'] };
    mockCreate.mockResolvedValueOnce(
      answer(
        JSON.stringify({
          ...READ,
          skills: [READ.skills[0], { ...READ.skills[1], userSkill: '[Candidate] method' }]
        })
      )
    );
    const read = await scoreReadWithAi({ ...input, profile });
    expect(read.skills[1]!.userSkill).toBe('Liz method');
  });

  it('uses an injected client without reading the key', async () => {
    apiKey = undefined;
    const create = vi.fn().mockResolvedValueOnce(answer(JSON.stringify(READ)));
    await scoreReadWithAi(input, { client: { messages: { create } } as never });
    expect(create).toHaveBeenCalledOnce();
    expect(constructed).toEqual([]);
  });

  it.each([
    ['a refusal', answer(JSON.stringify(READ), 'refusal')],
    ['no text block', { stop_reason: 'end_turn', content: [] }],
    ['text that is not JSON', answer('{')],
    [
      'a match to a skill that was not sent',
      answer(
        JSON.stringify({
          ...READ,
          skills: [{ ...READ.skills[0], matchedSkillId: 'esco-9' }, READ.skills[1]]
        })
      )
    ],
    [
      'a line index past the role',
      answer(
        JSON.stringify({
          ...READ,
          unquantifiedOutcomes: [{ roleIndex: 0, source: 'achievement', lineIndex: 4 }]
        })
      )
    ]
  ])('rejects %s as ai-output-invalid, with no partial read', async (_label, response) => {
    mockCreate.mockResolvedValueOnce(response);
    await expect(scoreReadWithAi(input)).rejects.toMatchObject({
      statusCode: 503,
      data: { reason: 'ai-output-invalid' }
    });
  });

  it.each([undefined, '  '])('answers an opaque 500 when the key is %j', async (key) => {
    apiKey = key;
    await expect(scoreReadWithAi(input)).rejects.toMatchObject({
      statusCode: 500,
      statusMessage: 'CV scoring is not available.'
    });
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it.each([
    [apiError(401), 500, undefined],
    [apiError(403), 500, undefined],
    [apiError(429), 503, 'ai-unavailable'],
    [apiError(529), 503, 'ai-unavailable'],
    ['boom', 503, 'ai-unavailable'],
    [new APIConnectionTimeoutError(), 503, 'ai-timeout'],
    [apiError(408), 503, 'ai-timeout']
  ])('answers %s with an opaque %i', async (error, status, reason) => {
    mockCreate.mockRejectedValueOnce(error);
    const failure = scoreReadWithAi(input);
    await expect(failure).rejects.toMatchObject({ statusCode: status });
    if (reason) {
      await expect(failure).rejects.toMatchObject({ data: { reason } });
    }
  });

  it('never logs the key or the profile text', async () => {
    mockCreate.mockRejectedValueOnce(
      APIError.generate(401, undefined, 'invalid x-api-key sk-ant-test-key', new Headers())
    );
    await expect(scoreReadWithAi(input)).rejects.toMatchObject({ statusCode: 500 });
    mockCreate.mockResolvedValueOnce(answer('not json'));
    await expect(scoreReadWithAi(input)).rejects.toMatchObject({ statusCode: 503 });
    const logged = JSON.stringify(logError.mock.calls);
    expect(logged).not.toContain('sk-ant-test-key');
    expect(logged).not.toContain('Shift Manager');
    expect(logged).not.toContain('not json');
    expect(logged).toContain('AuthenticationError 401');
  });
});

describe('scoreReadWithAi: the usage record', () => {
  it('records a free scoring read at Base, with its tokens and cost', async () => {
    mockCreate.mockResolvedValueOnce({
      ...answer(JSON.stringify(READ)),
      usage: { input_tokens: 3000, output_tokens: 1000, cache_read_input_tokens: 2000 }
    });
    await scoreReadWithAi(input, { country: 'usa' });
    expect(usageRecords()).toEqual([
      expect.objectContaining({
        toolId: 'cv_score',
        model: 'claude-sonnet-5-5',
        depth: 'base',
        // (3000 * 2 + 1000 * 10 + 2000 * 0.1) / 1M
        costUsd: 0.0162,
        outcome: 'worked',
        creditsCharged: 0,
        country: 'usa'
      })
    ]);
  });

  it('records a rejected answer as failed and a timeout as timed out', async () => {
    mockCreate.mockResolvedValueOnce(answer('not json'));
    await expect(scoreReadWithAi(input)).rejects.toMatchObject({ statusCode: 503 });
    mockCreate.mockRejectedValueOnce(new APIConnectionTimeoutError());
    await expect(scoreReadWithAi(input)).rejects.toMatchObject({ statusCode: 503 });
    expect(usageRecords().map((record) => [record.outcome, record.country])).toEqual([
      ['failed', 'uk'],
      ['timed_out', 'uk']
    ]);
  });
});
