// GET /api/account/skills/suggest (openspec cv-confirm-form) with the real switch and SOC checks
// and the skills read model faked.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

type FakeEvent = { query?: Record<string, unknown> };
const asEvent = (e: FakeEvent): H3Event => e as unknown as H3Event;

let enabled: unknown = true;
vi.stubGlobal('useRuntimeConfig', () => ({ public: { consumerAccountsEnabled: enabled } }));
vi.stubGlobal('getQuery', (e: FakeEvent) => e.query ?? {});
vi.stubGlobal(
  'createError',
  (input: { statusCode: number; statusMessage: string; data?: unknown }) =>
    Object.assign(new Error(input.statusMessage), input)
);

const requireConsumer = vi.fn();
const limitConsumerByIp = vi.fn();
vi.mock('../../../../utils/consumer/account', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  defineConsumerHandler: <T>(fn: T): T => fn,
  limitConsumerByIp,
  requireConsumer
}));
vi.mock('../../../../utils/firebase', () => ({ useAdminFirestore: vi.fn() }));
const getSocSkills = vi.fn();
vi.mock('../../../../utils/skills', () => ({ getSocSkills }));

const { default: handler, SKILL_SUGGESTIONS_MAX } = (await import('../suggest.get')) as {
  default: (event: H3Event) => Promise<unknown>;
  SKILL_SUGGESTIONS_MAX: number;
};

const skill = (i: number): Record<string, unknown> => ({
  skillId: `s${i}`,
  label: `Skill ${i}`,
  weight: 1,
  essentialShare: 1,
  importance: i % 2 ? 'desirable' : 'essential'
});

beforeEach(() => {
  vi.clearAllMocks();
  enabled = true;
  requireConsumer.mockResolvedValue({ uid: 'u1' });
  getSocSkills.mockResolvedValue({
    soc: '2134',
    skills: Array.from({ length: 20 }, (_, i) => skill(i))
  });
});

describe('GET /api/account/skills/suggest', () => {
  it('answers 404 with the switch off before checking anything', async () => {
    enabled = false;
    await expect(handler(asEvent({ query: { soc: '2134' } }))).rejects.toMatchObject({
      statusCode: 404
    });
    expect(limitConsumerByIp).not.toHaveBeenCalled();
  });

  it('answers 401 signed out without reading skills', async () => {
    requireConsumer.mockRejectedValue(Object.assign(new Error('Sign in'), { statusCode: 401 }));
    await expect(handler(asEvent({ query: { soc: '2134' } }))).rejects.toMatchObject({
      statusCode: 401
    });
    expect(getSocSkills).not.toHaveBeenCalled();
  });

  it("gives a US job group's skills, and none while the lookup has none (US accounts off)", async () => {
    await expect(handler(asEvent({ query: { soc: '15-1252' } }))).resolves.toMatchObject({
      soc: '15-1252',
      unavailable: false
    });
    expect(getSocSkills).toHaveBeenCalledWith('15-1252');
    getSocSkills.mockResolvedValueOnce(null);
    await expect(handler(asEvent({ query: { soc: '15-1252' } }))).resolves.toEqual({
      soc: '15-1252',
      skills: [],
      unavailable: true
    });
  });

  it.each([[undefined], ['21'], [['2134', '3131']]])('answers 400 for soc %j', async (soc) => {
    await expect(handler(asEvent({ query: { soc } }))).rejects.toMatchObject({
      statusCode: 400,
      data: { reason: 'invalid-soc-code' }
    });
    expect(getSocSkills).not.toHaveBeenCalled();
  });

  it('gives the top skills, label and importance only', async () => {
    const result = (await handler(asEvent({ query: { soc: '2134' } }))) as {
      skills: Record<string, unknown>[];
    };
    expect(result).toMatchObject({ soc: '2134', unavailable: false });
    expect(result.skills).toHaveLength(SKILL_SUGGESTIONS_MAX);
    expect(result.skills[0]).toEqual({ label: 'Skill 0', importance: 'essential' });
    expect(limitConsumerByIp).toHaveBeenCalledWith(expect.anything(), 'skillsSuggest');
    expect(getSocSkills).toHaveBeenCalledWith('2134');
  });

  it.each([
    ['no skills doc', null],
    ['a doc with no skills', { soc: '5443', skills: [] }]
  ])('says unavailable for %s', async (_label, doc) => {
    getSocSkills.mockResolvedValue(doc);
    await expect(handler(asEvent({ query: { soc: '5443' } }))).resolves.toEqual({
      soc: '5443',
      skills: [],
      unavailable: true
    });
  });

  it.each([
    ['an Error', new Error('Firestore down https://x.test/?key=secret123')],
    ['something else', 'plain failure']
  ])(
    'says unavailable, with the key kept out of the log, when the read throws %s',
    async (_l, failure) => {
      getSocSkills.mockRejectedValue(failure);
      const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      await expect(handler(asEvent({ query: { soc: '2134' } }))).resolves.toEqual({
        soc: '2134',
        skills: [],
        unavailable: true
      });
      expect(errors).toHaveBeenCalled();
      expect(JSON.stringify(errors.mock.calls)).not.toContain('secret123');
      errors.mockRestore();
    }
  );
});
