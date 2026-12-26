// cspell:ignore Fwww Faccount didn
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';
import type { AuthEmailDeps } from '../authEmails';

const { mockCheckRateLimit, resendKeys } = vi.hoisted(() => ({
  mockCheckRateLimit: vi.fn(),
  resendKeys: [] as string[]
}));
vi.mock('../api/rateLimit', () => ({ checkRateLimit: mockCheckRateLimit }));
vi.mock('firebase-admin/auth', () => ({ getAuth: (): object => ({ fake: 'auth' }) }));
vi.mock('resend', () => ({
  Resend: class {
    emails = { send: vi.fn() };
    constructor(key: string) {
      resendKeys.push(key);
    }
  }
}));

const setResponseHeader = vi.fn();
let runtimeConfig: Record<string, unknown> = {};
vi.stubGlobal('setResponseHeader', setResponseHeader);
vi.stubGlobal('useRuntimeConfig', () => runtimeConfig);
vi.stubGlobal('createError', (err: { statusCode: number; statusMessage: string }) =>
  Object.assign(new Error(err.statusMessage), err)
);

const {
  AUTH_EMAIL_COPY,
  AUTH_EMAIL_FOOTER,
  AUTH_FROM,
  authEmailDeps,
  isUsConsumerHost,
  hashEmail,
  limitAuthEmail,
  parseEmail,
  renderAuthEmail,
  rewriteAuthActionLink,
  sendPasswordResetEmail,
  sendVerificationEmail
} = await import('../authEmails');

const PROD_LINK =
  'https://amiunderpaid.com/auth/action?mode=verifyEmail&oobCode=abc&apiKey=key&lang=en&continueUrl=https%3A%2F%2Fwww.amiunderpaid.co.uk%2Faccount';
const UK = 'https://www.amiunderpaid.co.uk';

const makeDeps = (overrides: Partial<AuthEmailDeps> = {}): AuthEmailDeps => ({
  send: vi.fn().mockResolvedValue(undefined),
  auth: {
    generateEmailVerificationLink: vi.fn().mockResolvedValue(PROD_LINK),
    generatePasswordResetLink: vi
      .fn()
      .mockResolvedValue(PROD_LINK.replace('verifyEmail', 'resetPassword'))
  },
  alert: vi.fn().mockResolvedValue(undefined),
  dev: false,
  ...overrides
});

const options = {
  brand: 'amiunderpaid' as const,
  email: 'alex@example.com',
  continueUrl: `${UK}/account`
};

describe('rewriteAuthActionLink', () => {
  it('points a production link at our own page, keeping mode, code and an allowed continueUrl', () => {
    expect(rewriteAuthActionLink(PROD_LINK, UK)).toBe(
      `${UK}/auth/action?mode=verifyEmail&oobCode=abc&continueUrl=https%3A%2F%2Fwww.amiunderpaid.co.uk%2Faccount`
    );
  });

  it('rewrites an Auth emulator link onto the local site in dev', () => {
    const emulator =
      'http://127.0.0.1:9099/emulator/action?mode=resetPassword&lang=en&oobCode=xyz&apiKey=fake&continueUrl=http%3A%2F%2Fami-uk.localhost%3A3000%2Faccount%2Flogin';
    expect(rewriteAuthActionLink(emulator, 'http://ami-uk.localhost:3000', true)).toBe(
      'http://ami-uk.localhost:3000/auth/action?mode=resetPassword&oobCode=xyz&continueUrl=http%3A%2F%2Fami-uk.localhost%3A3000%2Faccount%2Flogin'
    );
  });

  it('drops a continueUrl that is not allowed', () => {
    const link =
      'https://x.test/a?mode=verifyEmail&oobCode=c&continueUrl=https%3A%2F%2Fevil.example';
    expect(rewriteAuthActionLink(link, UK)).toBe(`${UK}/auth/action?mode=verifyEmail&oobCode=c`);
  });

  it('refuses a link with no mode or code', () => {
    expect(() => rewriteAuthActionLink('https://x.test/a?mode=verifyEmail', UK)).toThrow();
    expect(() => rewriteAuthActionLink('https://x.test/a?oobCode=c', UK)).toThrow();
  });
});

describe('renderAuthEmail', () => {
  it.each([
    ['amiunderpaid', 'verify'],
    ['amiunderpaid', 'reset'],
    ['benchmarkmyrole', 'verify'],
    ['benchmarkmyrole', 'reset']
  ] as const)('renders the %s %s email with its approved copy', (brand, kind) => {
    const copy = AUTH_EMAIL_COPY[brand][kind];
    const message = renderAuthEmail(kind, brand, `${UK}/auth/action?mode=x&oobCode=y`);
    expect(message.subject).toBe(copy.subject);
    expect(message.text).toContain(copy.body);
    expect(message.text).toContain(`${copy.cta}: ${UK}/auth/action?mode=x&oobCode=y`);
    expect(message.text).toContain(AUTH_EMAIL_FOOTER);
    expect(message.html).toContain(copy.cta);
    expect(message.html).toContain('If you didn&#39;t ask for this');
  });

  it('escapes the link in the HTML', () => {
    const message = renderAuthEmail('verify', 'amiunderpaid', `${UK}/a?x="><script>`);
    expect(message.html).not.toContain('"><script>');
  });

  it('sends from each brand’s verified domain', () => {
    expect(AUTH_FROM.amiunderpaid).toBe('Am I Underpaid <account@amiunderpaid.com>');
    expect(AUTH_FROM.benchmarkmyrole).toBe('BenchmarkMyRole <account@benchmarkmyrole.com>');
  });
});

describe('parseEmail', () => {
  it('trims and lower-cases a plausible address', () => {
    expect(parseEmail('  Alex@Example.COM ')).toBe('alex@example.com');
  });

  it.each([
    undefined,
    42,
    '',
    'alex',
    'alex@',
    'alex@example',
    'a b@c.d',
    `${'a'.repeat(250)}@x.co`
  ])('refuses %j', (value) => {
    expect(parseEmail(value)).toBeNull();
  });
});

describe('hashEmail', () => {
  it('is stable across case and spaces and never the address itself', () => {
    expect(hashEmail(' Alex@Example.com ')).toBe(hashEmail('alex@example.com'));
    expect(hashEmail('alex@example.com')).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe('limitAuthEmail', () => {
  const event = {} as H3Event;

  it('lets a request within the limit through', async () => {
    mockCheckRateLimit.mockResolvedValueOnce({ allowed: true, retryAfter: 0 });
    await limitAuthEmail(event, 'uid:verify-email:u1', 3, 900, 5);
    expect(mockCheckRateLimit).toHaveBeenCalledWith('uid:verify-email:u1', 3, 900, { now: 5 });
  });

  it('answers 429 with Retry-After over the limit', async () => {
    mockCheckRateLimit.mockResolvedValueOnce({ allowed: false, retryAfter: 42 });
    await expect(limitAuthEmail(event, 'b', 3, 900)).rejects.toMatchObject({ statusCode: 429 });
    expect(setResponseHeader).toHaveBeenCalledWith(event, 'Retry-After', 42);
  });
});

describe('authEmailDeps', () => {
  it('builds a Resend sender from the private key', () => {
    runtimeConfig = { resendApiKey: 're_live' };
    const deps = authEmailDeps();
    expect(deps.send).not.toBeNull();
    expect(resendKeys).toContain('re_live');
    expect(deps.dev).toBe(false);
  });

  it('has no sender without a key', () => {
    runtimeConfig = {};
    expect(authEmailDeps().send).toBeNull();
  });

  it('marks a request on amiunderpaid.com as US only while US accounts are on', () => {
    vi.stubGlobal('getRequestURL', (e: { host: string }) => new URL(`https://${e.host}/x`));
    const on = { consumerAccountsEnabled: true, usAccountsEnabled: true };
    runtimeConfig = { public: on };
    const at = (host: string): boolean | undefined =>
      authEmailDeps({ host } as unknown as Parameters<typeof authEmailDeps>[0]).us;
    expect(at('www.amiunderpaid.com')).toBe(true);
    expect(at('www.amiunderpaid.co.uk')).toBe(false);
    runtimeConfig = { public: { ...on, usAccountsEnabled: false } };
    expect(at('www.amiunderpaid.com')).toBe(false);
    expect(authEmailDeps().us).toBe(false);
  });

  it('isUsConsumerHost accepts the local US site only in dev', () => {
    const on = { consumerAccountsEnabled: true, usAccountsEnabled: true };
    expect(isUsConsumerHost('ami-us.localhost:3000', true, on)).toBe(true);
    expect(isUsConsumerHost('ami-us.localhost:3000', false, on)).toBe(false);
  });
});

describe('US links (openspec us-accounts-profile)', () => {
  it("sends a US request's link back to amiunderpaid.com", async () => {
    const deps = makeDeps({ us: true });
    await sendVerificationEmail(deps, {
      ...options,
      continueUrl: 'https://www.amiunderpaid.com/account'
    });
    const [message] = vi.mocked(deps.send!).mock.calls[0]!;
    expect(message.text).toContain(
      'https://www.amiunderpaid.com/auth/action?mode=verifyEmail&oobCode=abc'
    );
  });
});

describe('sendVerificationEmail', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('makes the link with the continue URL and sends the branded email', async () => {
    const deps = makeDeps();
    await sendVerificationEmail(deps, options);
    expect(deps.auth.generateEmailVerificationLink).toHaveBeenCalledWith('alex@example.com', {
      url: `${UK}/account`
    });
    const [message, key] = vi.mocked(deps.send!).mock.calls[0]!;
    expect(message).toMatchObject({
      from: AUTH_FROM.amiunderpaid,
      to: 'alex@example.com',
      subject: 'Confirm your email for Am I Underpaid'
    });
    expect(message.text).toContain(`${UK}/auth/action?mode=verifyEmail&oobCode=abc`);
    expect(key).toMatch(/^auth-verify-amiunderpaid-[0-9a-f]{16}$/);
  });

  it('gives each new link its own idempotency key, so a resend in the same minute is sent', async () => {
    const deps = makeDeps();
    vi.mocked(deps.auth.generateEmailVerificationLink)
      .mockResolvedValueOnce(PROD_LINK)
      .mockResolvedValueOnce(PROD_LINK.replace('oobCode=abc', 'oobCode=def'));
    await sendVerificationEmail(deps, options);
    await sendVerificationEmail(deps, options);
    const [first, second] = vi.mocked(deps.send!).mock.calls.map(([, key]) => key);
    expect(first).not.toBe(second);
  });

  it('asks for no continue URL when there is none', async () => {
    const deps = makeDeps();
    await sendVerificationEmail(deps, { ...options, continueUrl: null });
    expect(deps.auth.generateEmailVerificationLink).toHaveBeenCalledWith(
      'alex@example.com',
      undefined
    );
  });

  it('refuses with a 500 in production when there is no Resend key', async () => {
    const deps = makeDeps({ send: null });
    await expect(sendVerificationEmail(deps, options)).rejects.toMatchObject({ statusCode: 500 });
    expect(deps.auth.generateEmailVerificationLink).not.toHaveBeenCalled();
  });

  it('logs the local link in dev when there is no key', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const deps = makeDeps({ send: null, dev: true });
    await sendVerificationEmail(deps, options);
    expect(info).toHaveBeenCalledWith(
      expect.stringContaining('http://ami-uk.localhost:3000/auth/action?mode=verifyEmail')
    );
  });

  it('throws a send failure for the endpoint to answer 503', async () => {
    const deps = makeDeps({ send: vi.fn().mockRejectedValue(new Error('Email failed: x')) });
    await expect(sendVerificationEmail(deps, options)).rejects.toThrow('Email failed');
  });
});

describe('sendPasswordResetEmail', () => {
  it('sends the reset email', async () => {
    const deps = makeDeps();
    await sendPasswordResetEmail(deps, { ...options, continueUrl: `${UK}/account/login` });
    expect(deps.auth.generatePasswordResetLink).toHaveBeenCalledWith('alex@example.com', {
      url: `${UK}/account/login`
    });
    expect(vi.mocked(deps.send!).mock.calls[0]![0].subject).toBe(
      'Reset your Am I Underpaid password'
    );
  });

  it.each(['auth/email-not-found', 'auth/user-not-found', 'auth/invalid-email'])(
    'sends nothing and answers normally for an unknown address (%s)',
    async (code) => {
      const deps = makeDeps();
      vi.mocked(deps.auth.generatePasswordResetLink).mockRejectedValueOnce(
        Object.assign(new Error('no user'), { code })
      );
      await expect(sendPasswordResetEmail(deps, options)).resolves.toBeUndefined();
      expect(deps.send).not.toHaveBeenCalled();
    }
  );

  it('throws any other Firebase failure', async () => {
    const deps = makeDeps();
    vi.mocked(deps.auth.generatePasswordResetLink).mockRejectedValueOnce(
      Object.assign(new Error('outage'), { code: 'auth/internal-error' })
    );
    await expect(sendPasswordResetEmail(deps, options)).rejects.toThrow('outage');
  });

  it('alerts support and throws when the send fails, without the link or address', async () => {
    const deps = makeDeps({ send: vi.fn().mockRejectedValue(new Error('Email failed: down')) });
    await expect(sendPasswordResetEmail(deps, options)).rejects.toThrow('Email failed: down');
    const [subject, text] = vi.mocked(deps.alert).mock.calls[0]!;
    expect(subject).toBe('Password reset email failed');
    expect(text).toContain('Email failed: down');
    expect(text).not.toContain('alex@example.com');
    expect(text).not.toContain('oobCode');
  });

  it('alerts with a non-Error failure too', async () => {
    const deps = makeDeps({ send: vi.fn().mockRejectedValue('plain') });
    await expect(sendPasswordResetEmail(deps, options)).rejects.toBe('plain');
    expect(vi.mocked(deps.alert).mock.calls[0]![1]).toContain('plain');
  });

  it('refuses every address alike in production when there is no key', async () => {
    const deps = makeDeps({ send: null });
    await expect(sendPasswordResetEmail(deps, options)).rejects.toMatchObject({
      statusCode: 500
    });
    expect(deps.auth.generatePasswordResetLink).not.toHaveBeenCalled();
  });
});
