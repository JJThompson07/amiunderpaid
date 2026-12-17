// The CV upload's shared limits, shapes and pure helpers (openspec cv-upload), used by the
// /account/cv page and the /api/account/cv routes alike.

/** 4 MB: leaves room for the multipart wrapping under Vercel's 4.5 MB request body limit. */
export const CV_MAX_FILE_BYTES = 4 * 1024 * 1024;
/** The whole request body, checked from `Content-Length` before the upload is read. */
export const CV_MAX_BODY_BYTES = Math.floor(4.25 * 1024 * 1024);
export const CV_MAX_DOCX_ENTRIES = 200;
export const CV_MAX_DOCX_UNCOMPRESSED_BYTES = 25 * 1024 * 1024;
export const CV_MAX_DOCX_COMPRESSION_RATIO = 100;
/** Entries smaller than this skip the ratio check: a tiny, highly compressible XML part is normal. */
export const CV_DOCX_RATIO_MIN_BYTES = 10 * 1024;
export const CV_MAX_PDF_PAGES = 10;
/** Fewer non-whitespace characters than this means a scanned or empty file. */
export const CV_MIN_TEXT_LENGTH = 50;
/** At least `CV_MIN_TEXT_LENGTH` non-whitespace characters: the one test upload and confirm share. */
export const hasEnoughCvText = (text: string): boolean =>
  text.replace(/\s/g, '').length >= CV_MIN_TEXT_LENGTH;
export const CV_MAX_TEXT_LENGTH = 150_000;
export const CV_PARSE_TIMEOUT_MS = 10_000;
/** The longest name the user can confirm for replacement. */
export const CV_MAX_NAME_LENGTH = 100;

/**
 * Marks a page break in extracted text. It stays in the text the upload returns, so the confirm
 * step can still carry an employer across a page (the server keeps no copy in between), and is
 * turned into a blank line once the employer choice is applied.
 */
export const CV_PAGE_BREAK = '\u000C';

export const CV_ACCEPTED_EXTENSIONS = ['.docx', '.pdf'] as const;

export const EMPLOYER_MODES = ['keep', 'remove_myself', 'remove_for_me'] as const;
export type EmployerMode = (typeof EMPLOYER_MODES)[number];

/** Placeholder → the employer name it stands for, e.g. `{ 'Employer 1': 'Fold Studio' }`. */
export type EmployerMap = Record<string, string>;

/** What `POST /api/account/cv/upload` returns. Nothing is saved. */
export type CvUploadPreview = {
  /** Contact details removed; page breaks kept as `CV_PAGE_BREAK`. */
  strippedText: string;
  /** The name found at the top of the CV, or null when none could be found. */
  proposedName: string | null;
  /** Employer names the rules found, in first-seen order. */
  detectedEmployers: string[];
  /** PDF pages, or null for a Word file (it has no fixed pages). */
  pageCount: number | null;
};

/** What `POST /api/account/cv/confirm` takes. */
export type CvConfirmRequest = {
  /** `strippedText` from the upload, sent back unchanged. */
  text: string;
  /** The real name to replace with `[Candidate]`, or null to replace nothing. */
  candidateName: string | null;
  employerMode: EmployerMode;
  /** The user's own edit of the text, for `remove_myself` only. */
  editedText?: string;
  aiConsent: boolean;
  payDataConsent?: boolean;
};

/** What `POST /api/account/cv/confirm` returns, for the preview only: none of it is saved. */
export type CvConfirmResponse = {
  anonymisedText: string;
  employerMode: EmployerMode;
  employerMap: EmployerMap;
};

export const CV_ERROR_REASONS = [
  'ai-consent-required',
  'ai-output-invalid',
  'ai-timeout',
  'ai-unavailable',
  'corrupt-file',
  'email-verification-required',
  'file-too-large',
  'free-read-already-used',
  'no-extractable-text',
  'password-protected',
  'processing-timeout',
  'read-in-progress',
  'text-too-long',
  'too-many-pages',
  'unsafe-archive',
  'unsupported-file-type'
] as const;
export type CvErrorReason = (typeof CV_ERROR_REASONS)[number];

export const isCvErrorReason = (value: unknown): value is CvErrorReason =>
  typeof value === 'string' && (CV_ERROR_REASONS as readonly string[]).includes(value);

/**
 * The browser's quick check before sending a file, so an obvious mistake shows at once. The
 * server checks the file's contents itself and never trusts the name.
 */
export const validateCvFileClient = (file: {
  name: string;
  size: number;
}): CvErrorReason | null => {
  if (file.size > CV_MAX_FILE_BYTES) {
    return 'file-too-large';
  }
  const name = file.name.toLowerCase();
  if (file.size === 0 || !CV_ACCEPTED_EXTENSIONS.some((extension) => name.endsWith(extension))) {
    return 'unsupported-file-type';
  }
  return null;
};

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const restoreString = (text: string, pattern: RegExp | null, map: EmployerMap): string =>
  pattern ? text.replace(pattern, (placeholder) => map[placeholder] ?? placeholder) : text;

const restoreValue = (value: unknown, pattern: RegExp | null, map: EmployerMap): unknown => {
  if (typeof value === 'string') {
    return restoreString(value, pattern, map);
  }
  if (Array.isArray(value)) {
    return value.map((item) => restoreValue(item, pattern, map));
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, restoreValue(item, pattern, map)])
    );
  }
  return value;
};

/**
 * Swap `Employer N` placeholders back for the real names, in a string or in every string of a
 * structured value (2b's AI output). One pass, longest placeholder first and never followed by a
 * digit, so `Employer 1` never matches inside `Employer 10` or inside a restored name.
 */
export const restoreEmployerPlaceholders = <T>(input: T, employerMap: EmployerMap): T => {
  const keys = Object.keys(employerMap).sort((a, b) => b.length - a.length);
  const pattern = keys.length
    ? new RegExp(`(?:${keys.map(escapeRegExp).join('|')})(?!\\d)`, 'g')
    : null;
  return restoreValue(input, pattern, employerMap) as T;
};
