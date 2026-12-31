// The translated message for a failed CV call (openspec cv-upload, cv-ai-reading, saved-cvs),
// shared by useCvUpload and useSavedCvs: the server's `reason` when it sent one, else the status.
import { isCvErrorReason } from '~~/shared/utils/cvUpload';

const HTTP_ERRORS: Record<number, string> = {
  400: 'account.cv.errors.invalid',
  401: 'account.consumer.errors.signed-out',
  402: 'account.cv.errors.insufficient-credits',
  404: 'account.consumer.errors.not-found',
  409: 'account.cv.errors.read-in-progress',
  // Vercel answers an over-limit body itself, with no reason attached
  413: 'account.cv.errors.file-too-large',
  429: 'account.consumer.errors.rate-limited',
  503: 'account.consumer.errors.unavailable'
};

const httpStatus = (error: unknown): number | undefined => {
  const fetchError = error as { statusCode?: number; response?: { status?: number } } | null;
  return fetchError?.response?.status ?? fetchError?.statusCode;
};

/** The reason an h3 error carries (createError({ data: { reason } })), or one thrown locally. */
export const cvErrorReason = (error: unknown): string | undefined => {
  const value = error as { reason?: unknown; data?: { data?: { reason?: unknown } } } | null;
  const reason = value?.reason ?? value?.data?.data?.reason;
  return typeof reason === 'string' ? reason : undefined;
};

/**
 * A read the server refused before calling the AI, rather than one that failed: the free read
 * used meanwhile, too few credits, or a new price to show (openspec ai-usage-tracking). The panel
 * offers no "Try again" for these.
 */
export const isReadRefusal = (reason: string | undefined): boolean =>
  reason === 'free-read-already-used' ||
  reason === 'insufficient-credits' ||
  reason === 'price-changed';

/** The figures a message needs, as the server sent them: a changed price's new `cost`. */
export const cvErrorParams = (error: unknown): { cost?: number } => {
  const value = error as { data?: { data?: { cost?: unknown } } } | null;
  const cost = value?.data?.data?.cost;
  return typeof cost === 'number' ? { cost } : {};
};

/**
 * The plural count for an error's message: a changed price's new cost ("1 credit" or "3
 * credits"), and 1 for every other message, which has one form.
 */
export const cvErrorCount = (error: unknown): number => cvErrorParams(error).cost ?? 1;

/** The i18n key for any CV upload, confirm, save or read error. */
export const cvErrorKey = (error: unknown): string => {
  const reason = cvErrorReason(error);
  if (isCvErrorReason(reason)) {
    return `account.cv.errors.${reason}`;
  }
  const status = httpStatus(error);
  return (status && HTTP_ERRORS[status]) || 'account.consumer.errors.unexpected';
};
