// The CV upload's shared limits, shapes and pure helpers (openspec cv-upload, saved-cvs), used by
// the /account/cv and /account/cvs pages and the /api/account/cv routes alike.
import type { AiDepth, CvReadData } from './cvRead';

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

/** What `POST /api/account/cv/upload` returns. Nothing is saved: the file is deleted at once. */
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

/**
 * What `POST /api/account/cv/confirm` returns: the preview the user checks before saving. Confirm
 * itself saves nothing; `POST /api/account/cv` anonymises the same request again and saves that.
 */
export type CvConfirmResponse = {
  anonymisedText: string;
  employerMode: EmployerMode;
  employerMap: EmployerMap;
  /** A name for the saved CV, from its job title or the profile's, or null when there's none. */
  proposedTitle?: string | null;
};

/** How many CVs one account can keep (Josh, 2026-12-19). */
export const CV_MAX_SAVED = 10;
/** The longest name a saved CV can have. */
export const CV_SAVED_NAME_MAX = 60;
/** The stored anonymised text, in UTF-8 bytes: well inside Firestore's 1 MiB document limit. */
export const CV_MAX_SAVED_TEXT_BYTES = 500 * 1024;
/** The whole saved CV document as JSON, leaving headroom for field names and framing. */
export const CV_MAX_DOC_BYTES = 850 * 1024;

/** A saved CV's AI read, kept with the CV it read. */
export type SavedCvRead = { data: CvReadData; depth: AiDepth; readAt: string };

/**
 * A saved CV as the page sees it. The employer map stays on the server: the page already showed
 * it in the preview, and the read result has the real names put back.
 */
export type SavedCv = {
  id: string;
  name: string;
  anonymisedText: string;
  wordCount: number;
  employerMode: EmployerMode;
  inUse: boolean;
  read: SavedCvRead | null;
  createdAt: string;
  updatedAt: string;
};

/** What `POST /api/account/cv` takes: confirm's request, the name, and whether it's in use. */
export type CvSaveRequest = CvConfirmRequest & { name: string; inUse?: boolean };

/** What `GET /api/account/cv` returns. */
export type SavedCvListResponse = { cvs: SavedCv[] };
/** What `POST /api/account/cv` returns. */
export type SavedCvSaveResponse = { cv: SavedCv };
/** What `PATCH /api/account/cv/[id]` returns: the CV and the whole list after the change. */
export type SavedCvUpdateResponse = { cv: SavedCv; cvs: SavedCv[] };
/** What `DELETE /api/account/cv/[id]` returns: which CV is in use now, if any are left. */
export type SavedCvDeleteResponse = { deleted: true; inUseId: string | null };

/** What `PATCH /api/account/cv/[id]` takes: a new name, or making it the CV in use. */
export type CvUpdateRequest = { name?: string; inUse?: true };

// C0 and C1 control characters, including tabs and line breaks
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const CONTROL_CHARACTERS = /[\u0000-\u001F\u007F-\u009F]/;

/**
 * A saved CV's name: trimmed, inner runs of spaces collapsed, 1–60 characters, no control
 * characters. Null when it isn't one.
 */
export const normalizeSavedCvName = (value: unknown): string | null => {
  if (typeof value !== 'string' || CONTROL_CHARACTERS.test(value)) {
    return null;
  }
  const name = value.trim().replace(/ {2,}/g, ' ');
  const length = [...name].length;
  return length >= 1 && length <= CV_SAVED_NAME_MAX ? name : null;
};

/** Cut to `CV_SAVED_NAME_MAX` characters at a word break where there is one. */
const fitName = (value: string): string => {
  const chars = [...value.trim().replace(/\s+/g, ' ')];
  if (chars.length <= CV_SAVED_NAME_MAX) {
    return chars.join('');
  }
  const cut = chars.slice(0, CV_SAVED_NAME_MAX).join('');
  const space = cut.lastIndexOf(' ');
  return (space > 0 ? cut.slice(0, space) : cut).trim();
};

const TITLE_LINES = 4;
const TITLE_MAX_WORDS = 8;
/** Lines near the top that are never a job title. */
const NOT_A_TITLE =
  /^(?:curriculum vitae|cv|r[eé]sum[eé]|personal (?:profile|statement|details)|profile|summary|professional summary|about(?: me)?|contact(?: details)?|objective|career objective|(?:work |professional )?experience|employment(?: history)?|career history|education|skills|key skills)\s*:?$/i;

/**
 * A suggested name for a saved CV: the first short line in the CV's top few that reads like a job
 * title (skipping `[Candidate]`, `[Link]`, headings, dates and leftovers of contact lines), else the
 * profile's job title, else null. A suggestion only: the user can change it before saving.
 */
export const proposeCvTitle = (
  anonymisedText: string,
  fallbackTitle?: string | null
): string | null => {
  const lines = anonymisedText
    .split(/\r?\n/)
    .flatMap((line) => line.split(CV_PAGE_BREAK))
    .map((line) => line.trim())
    .filter((line) => line && line !== '[Candidate]' && line !== '[Link]')
    .slice(0, TITLE_LINES);
  const title = lines.find(
    (line) =>
      !NOT_A_TITLE.test(line) &&
      // digits are dates or contact leftovers; these marks are contact lines, places or sentences
      !/[\d|@:/.;,]|\[Candidate\]|\[Link\]/.test(line) &&
      /\p{L}{2}/u.test(line) &&
      line.split(/\s+/).length <= TITLE_MAX_WORDS &&
      [...line].length <= CV_SAVED_NAME_MAX
  );
  // through the same check as a saved name, so a suggestion never leaves Save disabled (a tab
  // in the line, say, reads as a space but fails it)
  const suggested = title ? normalizeSavedCvName(title.replace(/\s+/g, ' ')) : null;
  if (suggested) {
    return suggested;
  }
  const fallback = fallbackTitle?.trim();
  return fallback ? normalizeSavedCvName(fitName(fallback)) : null;
};

/** Words in a CV's text, for the saved card's "N words". */
export const countCvWords = (text: string): number => text.split(/\s+/).filter(Boolean).length;

export const CV_ERROR_REASONS = [
  'ai-consent-required',
  'ai-output-invalid',
  'ai-timeout',
  'ai-unavailable',
  'corrupt-file',
  'cv-limit-reached',
  'cv-not-found',
  'cv-profile-too-large',
  'email-verification-required',
  'file-too-large',
  'free-read-already-used',
  'insufficient-credits',
  'invalid-cv-name',
  'invalid-cv-profile',
  'invalid-score-answer',
  'invalid-soc-code',
  'no-extractable-text',
  'password-protected',
  'price-changed',
  'processing-timeout',
  'read-in-progress',
  'score-cap-reached',
  'score-in-progress',
  'score-not-available',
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
