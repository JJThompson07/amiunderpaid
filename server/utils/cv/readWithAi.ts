/**
 * The AI CV read (openspec cv-ai-reading): sends the server-anonymised CV text, and nothing else
 * from the CV, to the depth's model, checks the answer against `CV_SCHEMA`, and puts employer
 * names back. Any failure is an opaque error with no fallback guess at the CV; the caller records
 * the free read only after this returns.
 *
 * Never logs the API key, the request or the CV text: failures log the error's class, status and
 * redacted message only (CODE_STANDARDS §9.6).
 */
import Anthropic, {
  APIConnectionTimeoutError,
  APIError,
  AuthenticationError,
  PermissionDeniedError,
  RequestTimeoutError
} from '@anthropic-ai/sdk';
import { CV_SCHEMA, parseCvReadData } from '../../../shared/utils/cvRead';
import type { AiDepth, CvReadData } from '../../../shared/utils/cvRead';
import { restoreEmployerPlaceholders } from '../../../shared/utils/cvUpload';
import type { EmployerMap } from '../../../shared/utils/cvUpload';
import { redactCredentials } from '../../../shared/utils/sanitize';
import { cvError } from './errors';
import {
  AI_DEPTH_MODELS,
  AI_EFFORT,
  AI_MAX_TOKENS,
  buildCvPrompt,
  formatPromptToday
} from './prompt';

/**
 * Pre-flight 1.3 measured 4–7s a read. 50s and one retry stay well inside Vercel's 300s limit and
 * the read lock's 120s (server/utils/cv/readLock.ts).
 */
export const AI_TIMEOUT_MS = 50_000;
export const AI_MAX_RETRIES = 1;

export type CvReadClient = Pick<Anthropic, 'messages'>;

export type CvReadInput = {
  /** Built on the server by `anonymiseCvRequest`, never taken from the page. */
  anonymisedText: string;
  employerMap: EmployerMap;
  depth: AiDepth;
};

/** An opaque 500: the server's own credentials are missing or refused (CODE_STANDARDS §9.4). */
const misconfigured = (): Error =>
  createError({ statusCode: 500, statusMessage: 'CV reading is not available.' });

const logFailure = (what: string, error: unknown): void => {
  const status = error instanceof APIError ? ` ${String(error.status)}` : '';
  const name = error instanceof Error ? error.constructor.name : typeof error;
  const message = error instanceof Error ? redactCredentials(error.message) : '';
  // eslint-disable-next-line no-console -- a failed AI read must show in the function logs
  console.error(`CV read failed (${what}): ${name}${status}`, message);
};

/** A provider error as one of our opaque errors. */
const providerError = (error: unknown): Error => {
  if (error instanceof AuthenticationError || error instanceof PermissionDeniedError) {
    logFailure('credentials', error);
    return misconfigured();
  }
  logFailure('provider', error);
  // APIConnectionTimeoutError is a kind of APIConnectionError, so it's checked first
  if (error instanceof APIConnectionTimeoutError || error instanceof RequestTimeoutError) {
    return cvError('ai-timeout');
  }
  return cvError('ai-unavailable');
};

const invalidOutput = (detail: string): Error => {
  // eslint-disable-next-line no-console -- a rejected answer must show in the function logs
  console.error(`CV read failed (output): ${detail}`);
  return cvError('ai-output-invalid');
};

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

export const readCvWithAi = async (
  { anonymisedText, employerMap, depth }: CvReadInput,
  { client, now = new Date() }: { client?: CvReadClient; now?: Date } = {}
): Promise<CvReadData> => {
  let reader = client;
  if (!reader) {
    const apiKey = String(useRuntimeConfig().anthropicApiKey ?? '').trim();
    if (!apiKey) {
      // eslint-disable-next-line no-console -- a missing secret must show in the function logs
      console.error('CV read failed (credentials): the API key is not set');
      throw misconfigured();
    }
    // always an explicit key: a client built without one would look in the environment itself
    reader = new Anthropic({ apiKey, timeout: AI_TIMEOUT_MS, maxRetries: AI_MAX_RETRIES });
  }

  let message: Anthropic.Message;
  try {
    message = await reader.messages.create({
      model: AI_DEPTH_MODELS[depth],
      max_tokens: AI_MAX_TOKENS,
      // cached on the system block only: the prompt and schema are the same for every read, the
      // CV text never is (pre-flight 1.3: 2,634 tokens, above every model's 512-token minimum)
      system: [
        {
          type: 'text',
          text: buildCvPrompt(formatPromptToday(now)),
          cache_control: { type: 'ephemeral' }
        }
      ],
      messages: [{ role: 'user', content: anonymisedText }],
      output_config: { effort: AI_EFFORT, format: { type: 'json_schema', schema: CV_SCHEMA } }
    });
  } catch (error) {
    throw providerError(error);
  }

  if (message.stop_reason !== 'end_turn') {
    throw invalidOutput(`stop reason ${String(message.stop_reason)}`);
  }
  const block = message.content.find((item) => item.type === 'text');
  if (!block || block.type !== 'text') {
    throw invalidOutput('no text block');
  }
  const cv = parseCvReadData(parseJson(block.text));
  if (!cv) {
    throw invalidOutput('answer does not match the schema');
  }
  return restoreEmployerPlaceholders(cv, employerMap);
};
