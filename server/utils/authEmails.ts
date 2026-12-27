/**
 * Verify-email and password-reset emails for both sites, sent through Resend (openspec
 * consumer-auth D4, D9). Firebase makes the one-time link (firebase-admin), we point it at our own
 * /auth/action page and send it branded; Firebase's own template emails are never used.
 *
 * The copy is English here, like every server email (api-billing-emails D5): the i18n locale
 * files are the client app's and aren't loaded in Nitro handlers. Josh approved it on 2026-12-13.
 */
import { createHash } from 'node:crypto';
import type { H3Event } from 'h3';
import type { Auth } from 'firebase-admin/auth';
import { getAuth } from 'firebase-admin/auth';
import { getBrandName, renderBrandedEmail } from './emailTemplate';
import type { EmailBrand } from './emailTemplate';
import { resendSender } from './resend';
import type { EmailMessage, SendEmail } from './resend';
import { supportAlert } from './supportAlert';
import type { AlertSender } from './supportAlert';
import { checkRateLimit } from './api/rateLimit';
import { consumerOrigin, validateContinueUrl } from '../../shared/utils/authContinueUrl';
import { DEV_HOSTS, PRODUCTION_HOSTS } from '../../shared/utils/hostRouting';
import { usAccountsActive } from '../../shared/utils/usAccounts';
import { redactCredentials } from '../../shared/utils/sanitize';

export type AuthEmailKind = 'verify' | 'reset';

// both domains are verified in Resend (checked 2026-12-13); amiunderpaid.co.uk is not one
export const AUTH_FROM: Record<EmailBrand, string> = {
  amiunderpaid: 'Am I Underpaid <account@amiunderpaid.com>',
  benchmarkmyrole: 'BenchmarkMyRole <account@benchmarkmyrole.com>'
};

// where each brand's logo is served from: always production, so it loads in any mail client
const SITE_URL: Record<EmailBrand, string> = {
  amiunderpaid: 'https://www.amiunderpaid.co.uk',
  benchmarkmyrole: 'https://www.benchmarkmyrole.com'
};

type AuthEmailCopy = { subject: string; body: string; cta: string };

export const AUTH_EMAIL_FOOTER = "If you didn't ask for this, you can ignore this email.";

export const AUTH_EMAIL_COPY: Record<EmailBrand, Record<AuthEmailKind, AuthEmailCopy>> = {
  amiunderpaid: {
    verify: {
      subject: 'Confirm your email for Am I Underpaid',
      body: 'Thanks for signing up. Confirm this is your email address to finish setting up your account.',
      cta: 'Confirm email'
    },
    reset: {
      subject: 'Reset your Am I Underpaid password',
      body: 'We got a request to reset the password for this email. If you also use BenchmarkMyRole, this changes your password there too.',
      cta: 'Reset password'
    }
  },
  benchmarkmyrole: {
    verify: {
      subject: 'Confirm your email for BenchmarkMyRole',
      body: 'Confirm this is your email address so you can start creating API keys.',
      cta: 'Confirm email'
    },
    // nothing sends this yet: the developer portal has no Forgot password link
    reset: {
      subject: 'Reset your BenchmarkMyRole password',
      body: 'We got a request to reset the password for this email. If you also use Am I Underpaid, this changes your password there too.',
      cta: 'Reset password'
    }
  }
};

/** The email itself: branded HTML (every value escaped by the template) and a plain-text part. */
export const renderAuthEmail = (
  kind: AuthEmailKind,
  brand: EmailBrand,
  actionUrl: string
): EmailMessage => {
  const copy = AUTH_EMAIL_COPY[brand][kind];
  return {
    subject: copy.subject,
    html: renderBrandedEmail({
      brand,
      siteUrl: SITE_URL[brand],
      heading: copy.subject,
      paragraphs: [copy.body, AUTH_EMAIL_FOOTER],
      cta: { label: copy.cta, url: actionUrl }
    }),
    text: [
      copy.subject,
      copy.body,
      `${copy.cta}: ${actionUrl}`,
      AUTH_EMAIL_FOOTER,
      getBrandName(brand)
    ].join('\n\n')
  };
};

/**
 * Firebase's link, pointed at our own /auth/action page on `actionOrigin`. Production Firebase
 * builds it on the console's Action URL and the Auth emulator on its own /emulator/action page;
 * either way only `mode`, `oobCode` and an allowed `continueUrl` carry over (not `apiKey`, which
 * our pages don't use).
 */
export const rewriteAuthActionLink = (
  generatedLink: string,
  actionOrigin: string,
  dev = false,
  us = false
): string => {
  const source = new URL(generatedLink).searchParams;
  const mode = source.get('mode');
  const oobCode = source.get('oobCode');
  if (!mode || !oobCode) {
    throw new Error('Auth action link has no mode or code');
  }
  const params = new URLSearchParams({ mode, oobCode });
  const continueUrl = validateContinueUrl(source.get('continueUrl'), dev, us);
  if (continueUrl) {
    params.set('continueUrl', continueUrl);
  }
  return `${actionOrigin}/auth/action?${params.toString()}`;
};

/**
 * A password-reset request's address, trimmed and lower-cased, or null when it isn't a plausible
 * address (the endpoint answers 400). Firebase matches addresses without case.
 */
export const parseEmail = (value: unknown): string | null => {
  if (typeof value !== 'string') {
    return null;
  }
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
};

/** An email address as a short, stable key part: the address itself never reaches Redis. */
export const hashEmail = (email: string): string =>
  createHash('sha256').update(email.trim().toLowerCase()).digest('hex').slice(0, 16);

/** Count one request against `bucket`, or answer 429 with Retry-After. */
export const limitAuthEmail = async (
  event: H3Event,
  bucket: string,
  limit: number,
  windowSeconds: number,
  now = Date.now()
): Promise<void> => {
  const result = await checkRateLimit(bucket, limit, windowSeconds, { now });
  if (!result.allowed) {
    setResponseHeader(event, 'Retry-After', result.retryAfter);
    throw createError({ statusCode: 429, statusMessage: 'Too many requests. Try again shortly.' });
  }
};

/** Per user: 3 verification emails per 15 minutes. */
export const VERIFY_EMAIL_LIMIT = { limit: 3, windowSeconds: 15 * 60 };
/** Per address: 3 reset emails per 15 minutes, whether or not it has an account. */
export const RESET_EMAIL_LIMIT = { limit: 3, windowSeconds: 15 * 60 };

export type AuthEmailDeps = {
  /** null when no Resend key is configured. */
  send: SendEmail | null;
  auth: Pick<Auth, 'generateEmailVerificationLink' | 'generatePasswordResetLink'>;
  alert: AlertSender;
  /** `import.meta.dev`: local sites allowed, and with no key the link is logged instead. */
  dev: boolean;
  /**
   * The request came to amiunderpaid.com while US accounts are on (openspec us-accounts-profile):
   * its links come back to amiunderpaid.com instead of the UK domain.
   */
  us?: boolean;
};

/** Whether `host` is amiunderpaid.com (or its local twin in dev) with US accounts on. */
export const isUsConsumerHost = (
  host: string,
  dev: boolean,
  config: Record<string, unknown>
): boolean =>
  usAccountsActive(config) && (host === PRODUCTION_HOSTS.us || (dev && host === DEV_HOSTS.us));

/** The live dependencies; pass the event so a request on amiunderpaid.com gets `us`. */
export const authEmailDeps = (event?: H3Event): AuthEmailDeps => {
  const config = useRuntimeConfig();
  const key = config.resendApiKey as string | undefined;
  const dev = import.meta.dev === true;
  return {
    send: resendSender(key),
    auth: getAuth(),
    alert: supportAlert(key),
    dev,
    us: event ? isUsConsumerHost(getRequestURL(event).host, dev, config.public) : false
  };
};

export type AuthEmailOptions = {
  brand: EmailBrand;
  email: string;
  /** Where /auth/action offers to send them afterwards, or null for no link. */
  continueUrl: string | null;
};

const misconfigured = (): Error =>
  createError({ statusCode: 500, statusMessage: 'Email is not configured.' });

// no account to send to; an address Firebase finds malformed (parseEmail is looser) can't have one
const NO_ACCOUNT = new Set(['auth/email-not-found', 'auth/user-not-found', 'auth/invalid-email']);
const notFound = (error: unknown): boolean =>
  NO_ACCOUNT.has(String((error as { code?: unknown } | null)?.code));

/** Sends, or in dev with no key logs the link. Throws what Resend throws. */
const deliver = async (
  deps: AuthEmailDeps,
  kind: AuthEmailKind,
  { brand, email }: AuthEmailOptions,
  generatedLink: string
): Promise<void> => {
  const us = deps.us === true;
  const link = rewriteAuthActionLink(generatedLink, consumerOrigin(deps.dev, us), deps.dev, us);
  if (!deps.send) {
    // only reachable in dev: production refuses before any link is made (see the callers)
    // eslint-disable-next-line no-console -- the local way to open the link, with no email sent
    console.info(`[dev auth email] ${kind} ${brand}: ${link}`);
    return;
  }
  // keyed on the link, which is new on every send: Resend answers 409 to a reused key whose
  // content changed, so a key per address and minute broke a second send within the minute.
  // A retry of this same send still shares the key and is sent once.
  const linkKey = createHash('sha256').update(link).digest('hex').slice(0, 16);
  await deps.send(
    { ...renderAuthEmail(kind, brand, link), from: AUTH_FROM[brand], to: email },
    `auth-${kind}-${brand}-${linkKey}`
  );
};

const settings = (continueUrl: string | null): { url: string } | undefined =>
  continueUrl ? { url: continueUrl } : undefined;

/**
 * A verification email for a signed-in user. A failure (Firebase or Resend) is thrown, for the
 * endpoint to answer with an opaque 503; the link and the address are never logged.
 */
export const sendVerificationEmail = async (
  deps: AuthEmailDeps,
  options: AuthEmailOptions
): Promise<void> => {
  if (!deps.send && !deps.dev) {
    throw misconfigured();
  }
  const link = await deps.auth.generateEmailVerificationLink(
    options.email,
    settings(options.continueUrl)
  );
  await deliver(deps, 'verify', options, link);
};

/**
 * A password-reset email. An unknown address sends nothing and answers like a sent one, so nobody
 * can use it to find out who has an account. A send that fails alerts support and is thrown, for
 * the endpoint to answer with an opaque 503 (spec: delivery failures are 503; Josh chose this
 * over a false "sent" on 2026-12-13, accepting that only a Resend outage could hint at an account).
 */
export const sendPasswordResetEmail = async (
  deps: AuthEmailDeps,
  options: AuthEmailOptions
): Promise<void> => {
  // refused for every address alike, before Firebase is asked whether this one exists
  if (!deps.send && !deps.dev) {
    throw misconfigured();
  }
  let link: string;
  try {
    link = await deps.auth.generatePasswordResetLink(options.email, settings(options.continueUrl));
  } catch (error) {
    if (notFound(error)) {
      return;
    }
    throw error;
  }
  try {
    await deliver(deps, 'reset', options, link);
  } catch (error) {
    const reason = redactCredentials(error instanceof Error ? error.message : String(error));
    await deps.alert(
      'Password reset email failed',
      `A ${options.brand} password reset email could not be sent: ${reason}`
    );
    throw error;
  }
};
