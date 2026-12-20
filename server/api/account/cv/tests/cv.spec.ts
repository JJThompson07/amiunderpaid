// cspell:ignore Thamesford
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';
import { Document, Packer, Paragraph } from 'docx';
import { CV_MAX_FILE_BYTES, CV_PAGE_BREAK } from '../../../../../shared/utils/cvUpload';

// --- h3 globals over a fake event ---------------------------------------------------------------
type Part = { name?: string; data: Buffer };
type FakeEvent = { body?: unknown; parts?: Part[]; length?: string };
const asEvent = (e: FakeEvent): H3Event => e as unknown as H3Event;

let enabled: unknown = true;
vi.stubGlobal('useRuntimeConfig', () => ({ public: { consumerAccountsEnabled: enabled } }));
vi.stubGlobal('readBody', async (e: FakeEvent) => {
  if (e.body instanceof Error) {
    throw e.body;
  }
  return e.body;
});
vi.stubGlobal(
  'readMultipartFormData',
  vi.fn(async (e: FakeEvent) => e.parts)
);
vi.stubGlobal('getRequestHeader', (e: FakeEvent, name: string) =>
  name === 'content-length' ? e.length : undefined
);
vi.stubGlobal(
  'createError',
  (input: { statusCode: number; statusMessage: string; data?: unknown }) =>
    Object.assign(new Error(input.statusMessage), input)
);

// --- collaborators: the real switch check and CV pipeline, everything stored faked --------------
const requireConsumer = vi.fn();
const limitConsumerByIp = vi.fn();
const limitConsumerByUser = vi.fn();
const getConsumerAccount = vi.fn();
const updateConsumerProfile = vi.fn();
const useAdminFirestore = vi.fn();
vi.mock('../../../../utils/consumer/account', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  defineConsumerHandler: <T>(fn: T): T => fn,
  getConsumerAccount,
  limitConsumerByIp,
  limitConsumerByUser,
  requireConsumer,
  updateConsumerProfile
}));
vi.mock('../../../../utils/firebase', () => ({ useAdminFirestore }));
const countSavedCvs = vi.fn();
vi.mock('../../../../utils/cv/saved', () => ({ countSavedCvs }));

type Handler = (event: H3Event) => Promise<unknown>;
const load = async (path: string): Promise<Handler> =>
  ((await import(path)) as { default: Handler }).default;
const upload = await load('../upload.post');
const confirm = await load('../confirm.post');

// test pack CV 16, with a page break before the second role
const CV16 = [
  'Elizabeth Ward ACA',
  'Finance Director',
  'Reading RG4 - liz.ward.fd@email.com - 07700 900778',
  '',
  'Experience',
  'Finance Director - Thamesford Manufacturing Ltd (turnover £45m) - 2018 to present',
  '- Led refinancing of a £8m debt facility'
];
const docx = async (paragraphs = CV16): Promise<Buffer> =>
  Packer.toBuffer(
    new Document({ sections: [{ children: paragraphs.map((text) => new Paragraph(text)) }] })
  );

const PAGED_TEXT = [
  'Elizabeth Ward ACA',
  'Experience',
  'Finance Director - Thamesford Manufacturing Ltd - 2018 to present',
  'Led refinancing of a £8m debt facility and introduced rolling forecasts.',
  CV_PAGE_BREAK,
  'Financial Controller - 2012 to 2018',
  'Elizabeth ran month-end for the surgical ward supplies contract.'
].join('\n');

const reasonOf = async (promise: Promise<unknown>): Promise<string> =>
  promise.then(
    () => 'no error',
    (error: { statusCode?: number; data?: { reason?: string } }) =>
      `${error.statusCode}${error.data?.reason ? ` ${error.data.reason}` : ''}`
  );

const confirmBody = (overrides: Record<string, unknown> = {}): FakeEvent => ({
  body: {
    text: PAGED_TEXT,
    candidateName: 'Elizabeth Ward',
    employerMode: 'remove_for_me',
    aiConsent: true,
    ...overrides
  }
});

beforeEach(() => {
  vi.clearAllMocks();
  enabled = true;
  requireConsumer.mockResolvedValue({ uid: 'u1', emailVerified: true, email: 'a@b.test' });
  getConsumerAccount.mockResolvedValue({ uid: 'u1', payDataConsent: false, jobTitle: null });
  countSavedCvs.mockResolvedValue(0);
});

describe('with the switch off', () => {
  it.each([
    ['upload', upload],
    ['confirm', confirm]
  ] as const)(
    '%s answers 404 before any limit, auth, parsing or store work',
    async (_n, handler) => {
      enabled = false;
      expect(await reasonOf(handler(asEvent({ parts: [], body: {} })))).toBe('404');
      expect(limitConsumerByIp).not.toHaveBeenCalled();
      expect(requireConsumer).not.toHaveBeenCalled();
      expect(readMultipartFormData).not.toHaveBeenCalled();
      expect(useAdminFirestore).not.toHaveBeenCalled();
    }
  );
});

describe('signed out', () => {
  it.each([
    ['upload', upload],
    ['confirm', confirm]
  ] as const)('%s passes on the 401 before reading the request', async (_n, handler) => {
    requireConsumer.mockRejectedValue(Object.assign(new Error('Sign in'), { statusCode: 401 }));
    expect(await reasonOf(handler(asEvent({ parts: [], body: {} })))).toBe('401');
    expect(readMultipartFormData).not.toHaveBeenCalled();
  });
});

describe('POST /api/account/cv/upload', () => {
  it('returns the stripped text, proposed name and employers, saving nothing', async () => {
    const data = await docx();
    const result = await upload(asEvent({ parts: [{ name: 'file', data }], length: '9000' }));
    expect(result).toMatchObject({
      proposedName: 'Elizabeth Ward',
      detectedEmployers: ['Thamesford Manufacturing Ltd'],
      pageCount: null
    });
    const { strippedText } = result as { strippedText: string };
    expect(strippedText).not.toContain('@');
    expect(strippedText).not.toContain('07700');
    expect(strippedText).toContain('Elizabeth Ward ACA');
    expect(data.every((byte) => byte === 0)).toBe(true);
    expect(limitConsumerByIp).toHaveBeenCalledWith(expect.anything(), 'cvUpload');
    expect(limitConsumerByUser).toHaveBeenCalledWith(expect.anything(), 'u1', 'cvUpload');
    expect(useAdminFirestore).not.toHaveBeenCalled();
    expect(updateConsumerProfile).not.toHaveBeenCalled();
  });

  it('refuses a user with 10 saved CVs before reading the file (openspec saved-cvs)', async () => {
    countSavedCvs.mockResolvedValue(10);
    const data = await docx();
    const e = asEvent({ parts: [{ name: 'file', data }], length: '9000' });
    expect(await reasonOf(upload(e))).toBe('409 cv-limit-reached');
    expect(countSavedCvs).toHaveBeenCalledWith('u1');
    expect(readMultipartFormData).not.toHaveBeenCalled();
  });

  it('reads the file for a user with 9 saved CVs', async () => {
    countSavedCvs.mockResolvedValue(9);
    const data = await docx();
    await expect(
      upload(asEvent({ parts: [{ name: 'file', data }], length: '9000' }))
    ).resolves.toMatchObject({ proposedName: 'Elizabeth Ward' });
  });

  it('refuses an oversized body from its Content-Length before reading it', async () => {
    const e = asEvent({ parts: [], length: String(5 * 1024 * 1024) });
    expect(await reasonOf(upload(e))).toBe('413 file-too-large');
    expect(readMultipartFormData).not.toHaveBeenCalled();
  });

  it('refuses a file over 4 MB and zeroes it', async () => {
    const data = Buffer.alloc(CV_MAX_FILE_BYTES + 1, 1);
    expect(await reasonOf(upload(asEvent({ parts: [{ name: 'file', data }] })))).toBe(
      '413 file-too-large'
    );
    expect(data.every((byte) => byte === 0)).toBe(true);
  });

  it('refuses a request with no file, or an empty one', async () => {
    expect(
      await reasonOf(upload(asEvent({ parts: [{ name: 'other', data: Buffer.from('x') }] })))
    ).toBe('400 unsupported-file-type');
    expect(await reasonOf(upload(asEvent({ parts: undefined })))).toBe('400 unsupported-file-type');
    expect(
      await reasonOf(upload(asEvent({ parts: [{ name: 'file', data: Buffer.alloc(0) }] })))
    ).toBe('400 unsupported-file-type');
  });

  it('refuses a file that is almost all contact details, as confirm would', async () => {
    const data = await docx([
      'jane.doe.long.address@example-domain.test',
      '07700 900123',
      'LS6 2AB',
      'Leeds'
    ]);
    expect(await reasonOf(upload(asEvent({ parts: [{ name: 'file', data }] })))).toBe(
      '400 no-extractable-text'
    );
  });

  it('passes on the parser’s reasons, like a disguised file', async () => {
    const data = Buffer.from('{\\rtf1 not really a pdf}');
    expect(await reasonOf(upload(asEvent({ parts: [{ name: 'file', data }] })))).toBe(
      '400 unsupported-file-type'
    );
  });

  it('passes on a 429 from either limit before reading the file', async () => {
    limitConsumerByUser.mockRejectedValueOnce(
      Object.assign(new Error('Too many'), { statusCode: 429 })
    );
    expect(await reasonOf(upload(asEvent({ parts: [] })))).toBe('429');
    expect(readMultipartFormData).not.toHaveBeenCalled();
  });
});

describe('POST /api/account/cv/confirm', () => {
  it('removes employers, carries one across the page break and replaces the name', async () => {
    const result = (await confirm(asEvent(confirmBody()))) as {
      anonymisedText: string;
      employerMap: Record<string, string>;
    };
    expect(result.employerMap).toEqual({ 'Employer 1': 'Thamesford Manufacturing Ltd' });
    expect(result.anonymisedText).toContain('Financial Controller - 2012 to 2018 — Employer 1');
    expect(result.anonymisedText).toContain('[Candidate] ACA');
    expect(result.anonymisedText).toContain('[Candidate] ran month-end for the surgical ward');
    expect(result.anonymisedText).not.toContain(CV_PAGE_BREAK);
    expect(useAdminFirestore).not.toHaveBeenCalled();
    // read only for a suggested name: this CV has no job-title line at the top
    expect(getConsumerAccount).toHaveBeenCalledTimes(1);
    expect(updateConsumerProfile).not.toHaveBeenCalled();
  });

  it('keeps employers as written', async () => {
    const result = (await confirm(asEvent(confirmBody({ employerMode: 'keep' })))) as {
      anonymisedText: string;
      employerMap: Record<string, string>;
    };
    expect(result.anonymisedText).toContain('Thamesford Manufacturing Ltd');
    expect(result.employerMap).toEqual({});
  });

  it('strips the user’s own edit again for remove_myself, never trusting the page', async () => {
    const editedText = `${PAGED_TEXT.replace('Thamesford Manufacturing Ltd', 'a manufacturer')}\nCall 07700 900778`;
    const result = (await confirm(
      asEvent(confirmBody({ employerMode: 'remove_myself', editedText }))
    )) as { anonymisedText: string; employerMap: Record<string, string> };
    expect(result.anonymisedText).toContain('Finance Director - a manufacturer');
    expect(result.anonymisedText).not.toContain('07700');
    expect(result.anonymisedText).toContain('[Candidate] ACA');
    expect(result.employerMap).toEqual({});
  });

  it('falls back to the text when remove_myself has no edit, and replaces no name when cleared', async () => {
    const result = (await confirm(
      asEvent(confirmBody({ employerMode: 'remove_myself', candidateName: null }))
    )) as { anonymisedText: string };
    expect(result.anonymisedText).toContain('Elizabeth Ward ACA');
  });

  it('refuses a confirm without AI consent', async () => {
    expect(await reasonOf(confirm(asEvent(confirmBody({ aiConsent: false }))))).toBe(
      '400 ai-consent-required'
    );
    expect(await reasonOf(confirm(asEvent(confirmBody({ aiConsent: undefined }))))).toBe(
      '400 ai-consent-required'
    );
  });

  it.each([
    ['no body', null],
    ['an array', []],
    [
      'a short text',
      { text: 'too short', candidateName: null, employerMode: 'keep', aiConsent: true }
    ],
    ['an unknown mode', { ...(confirmBody().body as object), employerMode: 'delete' }],
    ['a long name', { ...(confirmBody().body as object), candidateName: 'x'.repeat(101) }],
    ['a name that is not text', { ...(confirmBody().body as object), candidateName: 7 }],
    ['an edit that is too short', { ...(confirmBody().body as object), editedText: 'hi' }],
    [
      'a pay-data choice that is not a boolean',
      { ...(confirmBody().body as object), payDataConsent: 'yes' }
    ],
    ['text over the limit', { ...(confirmBody().body as object), text: 'word '.repeat(31_000) }]
  ])('answers 400 for %s', async (_label, body) => {
    expect(await reasonOf(confirm(asEvent({ body })))).toBe('400');
  });

  it('answers 400 when the body cannot be read', async () => {
    expect(await reasonOf(confirm(asEvent({ body: new Error('bad json') })))).toBe('400');
  });

  it('saves a changed pay-data choice on the profile, and only when it changed', async () => {
    await confirm(asEvent(confirmBody({ payDataConsent: true })));
    expect(updateConsumerProfile).toHaveBeenCalledWith('u1', { payDataConsent: true });

    updateConsumerProfile.mockClear();
    await confirm(asEvent(confirmBody({ payDataConsent: false })));
    expect(updateConsumerProfile).not.toHaveBeenCalled();

    getConsumerAccount.mockResolvedValueOnce(null);
    await confirm(asEvent(confirmBody({ payDataConsent: true })));
    expect(updateConsumerProfile).not.toHaveBeenCalled();
  });

  it('limits by IP before checking the user', async () => {
    await confirm(asEvent(confirmBody()));
    expect(limitConsumerByIp).toHaveBeenCalledWith(expect.anything(), 'cvConfirm');
  });

  it('suggests a name for saving from the CV’s job title, without reading the profile', async () => {
    const text = ['Sam Fielding', 'Shift Manager', '', 'Experience', PAGED_TEXT].join('\n');
    const result = (await confirm(
      asEvent(confirmBody({ text, candidateName: 'Sam Fielding' }))
    )) as { proposedTitle: string | null };
    expect(result.proposedTitle).toBe('Shift Manager');
    expect(getConsumerAccount).not.toHaveBeenCalled();
  });

  it('falls back to the typed job title over the matched role, reading the profile once', async () => {
    getConsumerAccount.mockResolvedValue({
      uid: 'u1',
      payDataConsent: false,
      jobTitle: 'Finance Director',
      matchedRole: 'Financial managers and directors'
    });
    const result = (await confirm(asEvent(confirmBody({ payDataConsent: false })))) as {
      proposedTitle: string | null;
    };
    expect(result.proposedTitle).toBe('Finance Director');
    expect(getConsumerAccount).toHaveBeenCalledTimes(1);
  });

  it('falls back to the matched role when there is no typed job title', async () => {
    getConsumerAccount.mockResolvedValue({
      uid: 'u1',
      payDataConsent: false,
      jobTitle: null,
      matchedRole: 'Financial managers and directors'
    });
    const result = (await confirm(asEvent(confirmBody({ payDataConsent: false })))) as {
      proposedTitle: string | null;
    };
    expect(result.proposedTitle).toBe('Financial managers and directors');
  });

  it('suggests no name when neither the CV nor a profile gives one', async () => {
    getConsumerAccount.mockResolvedValue(null);
    const result = (await confirm(asEvent(confirmBody()))) as { proposedTitle: string | null };
    expect(result.proposedTitle).toBeNull();
  });

  it('reads a missing account only once, for the pay-data choice and the name together', async () => {
    getConsumerAccount.mockResolvedValue(null);
    const result = (await confirm(asEvent(confirmBody({ payDataConsent: true })))) as {
      proposedTitle: string | null;
    };
    expect(result.proposedTitle).toBeNull();
    expect(getConsumerAccount).toHaveBeenCalledTimes(1);
  });
});
