/**
 * The CV score's scoring read (openspec cv-score, design §3): a confirmed career profile, without
 * the user's name or any employer, read once at Base depth to say which of the job's skills each
 * of the user's skills means, which are shown in a role or project, which lines show an outcome
 * without a number, and which have spelling or grammar mistakes. Our rules (cvScore.ts) do the
 * scoring. Any failure is an opaque 503 with no partial answer. It's free, but its AI cost is
 * recorded like every other call's (openspec ai-usage-tracking, tool `cv_score`).
 *
 * Never logs the API key, the request or the profile text: failures log the error's class, status
 * and redacted message only (CODE_STANDARDS §9.6).
 */
import Anthropic, {
  APIConnectionTimeoutError,
  APIError,
  AuthenticationError,
  PermissionDeniedError,
  RequestTimeoutError
} from '@anthropic-ai/sdk';
import { callTrackedAi, NO_CHARGE } from '../aiUsage';
import type { ConsumerCountry } from '../../../shared/utils/consumerAccount';
import type { ConfirmedCvProfile } from '../../../shared/utils/cvConfirm';
import { CV_SCORING_READ_SCHEMA, parseCvScoringReadData } from '../../../shared/utils/cvScoreRead';
import type { CvScoringReadData } from '../../../shared/utils/cvScoreRead';
import type { CvScoreSkillGroup } from '../../../shared/utils/cvScore';
import { redactCredentials } from '../../../shared/utils/sanitize';
import { cvError } from './errors';
import { AI_DEPTH_MODELS, AI_EFFORT } from './prompt';
import { AI_MAX_RETRIES, AI_TIMEOUT_MS } from './readWithAi';
import { replaceCandidateName } from './stripPersonalDetails';

/** The answer is short: a line per skill and per flag. */
export const SCORING_READ_MAX_TOKENS = 8_000;

export type CvScoringJobSkill = { id: string; label: string; group: CvScoreSkillGroup };
export type CvCachedSkillMapping = {
  skill: string;
  matchedSkillId: string | null;
  relatedToJob: boolean;
};

export type CvScoringReadInput = {
  /** The matched role group's name, or the user's own title when there's none. */
  jobTitle: string;
  profile: ConfirmedCvProfile;
  /** The user's display name, replaced wherever it appears; never sent. */
  displayName: string | null;
  /** Empty for a general rating. */
  jobSkills: readonly CvScoringJobSkill[];
  cachedSkillMappings: readonly CvCachedSkillMapping[];
};

export type CvScoringClient = Pick<Anthropic, 'messages'>;

export const buildCvScoringPrompt =
  (): string => `You read a career profile for a careers site's CV score. Our own rules do all the scoring; your job is only to read accurately and answer in the given JSON format.

The profile
- "[Candidate]" stands for the person's name. "Employer 1", "Employer 2" and so on stand for employer names.
- Roles and projects carry an index. Refer to lines by their position in the role's responsibilities or achievements list, counting from 0.

skills: one entry for every skill in "skills", using its exact text as userSkill.
- matchedSkillId: the id from "jobSkills" whose meaning the skill has, judged by meaning rather than exact words (for example "Excel" means "use spreadsheets software"). null when none means it. Only ever an id from "jobSkills".
- For a skill listed in "cachedSkillMappings", copy its matchedSkillId and relatedToJob exactly.
- relatedToJob: true when the skill matches a job skill, or is genuinely useful in the job named in "jobTitle" even though it isn't listed. false for skills unrelated to that job.
- shownInExperience: true only when a role line or a project shows the skill being used (the skill or a clear use of it). false when it is only listed.

unquantifiedOutcomes: role lines that describe a clear result or impact without any number, percentage or money figure (for example "Cut waiting times"). Never flag a plain duty ("Answered customer calls") or a line that already has a number.

spellingGrammarFlags: genuine spelling or grammar mistakes only.
- UK and US spellings are both correct.
- Never flag names of tools, products, software, libraries, companies, places, qualifications, acronyms or industry jargon.
- Never flag style, tone, capitalisation of headings, or missing full stops on bullet points.
- flaggedText is the exact wrong word or short phrase as written; suggestion is the fix.
- location says where it is. itemIndex is the role or project index (0 for the summary). lineIndex is the line's position for role responsibilities and achievements, otherwise null.`;

const misconfigured = (): Error =>
  createError({ statusCode: 500, statusMessage: 'CV scoring is not available.' });

const logFailure = (what: string, error: unknown): void => {
  const status = error instanceof APIError ? ` ${String(error.status)}` : '';
  const name = error instanceof Error ? error.constructor.name : typeof error;
  const message = error instanceof Error ? redactCredentials(error.message) : '';
  // eslint-disable-next-line no-console -- a failed scoring read must show in the function logs
  console.error(`CV scoring read failed (${what}): ${name}${status}`, message);
};

const providerError = (error: unknown): Error => {
  if (error instanceof AuthenticationError || error instanceof PermissionDeniedError) {
    logFailure('credentials', error);
    return misconfigured();
  }
  logFailure('provider', error);
  if (error instanceof APIConnectionTimeoutError || error instanceof RequestTimeoutError) {
    return cvError('ai-timeout');
  }
  return cvError('ai-unavailable');
};

const invalidOutput = (detail: string): Error => {
  // eslint-disable-next-line no-console -- a rejected answer must show in the function logs
  console.error(`CV scoring read failed (output): ${detail}`);
  return cvError('ai-output-invalid');
};

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The profile's text with the user's name as `[Candidate]` and every employer named on a role as
 * `Employer N`, whole words, case ignored, longest name first.
 */
export const anonymiseScoringText = (
  profile: ConfirmedCvProfile,
  displayName: string | null
): ((text: string) => string) => {
  const employers = [
    ...new Set(
      profile.roles.flatMap((role) => (role.employer?.trim() ? [role.employer.trim()] : []))
    )
  ];
  const patterns = employers
    .map((name, index) => ({ name, placeholder: `Employer ${index + 1}` }))
    .sort((a, b) => b.name.length - a.name.length)
    .map(({ name, placeholder }) => ({
      pattern: new RegExp(
        `(?<![\\p{L}\\p{N}])${name.split(/\s+/).map(escapeRegExp).join('\\s+')}(?![\\p{L}\\p{N}])`,
        'giu'
      ),
      placeholder
    }));
  return (text: string): string =>
    replaceCandidateName(
      patterns.reduce(
        (current, { pattern, placeholder }) => current.replace(pattern, placeholder),
        text
      ),
      displayName
    );
};

/** What the model is sent: no employer field, no name, no dates or education. */
export const scoringPayload = (input: CvScoringReadInput): Record<string, unknown> => {
  const clean = anonymiseScoringText(input.profile, input.displayName);
  const { profile } = input;
  return {
    jobTitle: clean(input.jobTitle),
    summary: profile.summary === null ? null : clean(profile.summary),
    roles: profile.roles.map((role, index) => ({
      index,
      title: clean(role.title),
      responsibilities: role.responsibilities.map(clean),
      achievements: role.achievements.map(clean)
    })),
    projects: profile.projects.map((project, index) => ({
      index,
      title: clean(project.title),
      description: project.description === null ? null : clean(project.description)
    })),
    skills: profile.skills.map(clean),
    cachedSkillMappings: input.cachedSkillMappings.map((mapping) => ({
      ...mapping,
      skill: clean(mapping.skill)
    })),
    jobSkills: input.jobSkills
  };
};

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/**
 * The scoring read for a profile, checked against the profile and job skills it was sent. Skills
 * come back in the profile's own spelling; flagged text as it was sent.
 */
export const scoreReadWithAi = async (
  input: CvScoringReadInput,
  { client, country = 'uk' }: { client?: CvScoringClient; country?: ConsumerCountry } = {}
): Promise<CvScoringReadData> => {
  let reader = client;
  if (!reader) {
    const apiKey = String(useRuntimeConfig().anthropicApiKey ?? '').trim();
    if (!apiKey) {
      // eslint-disable-next-line no-console -- a missing secret must show in the function logs
      console.error('CV scoring read failed (credentials): the API key is not set');
      throw misconfigured();
    }
    reader = new Anthropic({ apiKey, timeout: AI_TIMEOUT_MS, maxRetries: AI_MAX_RETRIES });
  }
  const payload = scoringPayload(input);

  return callTrackedAi(
    {
      toolId: 'cv_score',
      depth: 'base',
      country,
      client: reader,
      mapProviderError: providerError,
      params: {
        model: AI_DEPTH_MODELS.base,
        max_tokens: SCORING_READ_MAX_TOKENS,
        system: [
          { type: 'text', text: buildCvScoringPrompt(), cache_control: { type: 'ephemeral' } }
        ],
        messages: [{ role: 'user', content: JSON.stringify(payload) }],
        output_config: {
          effort: AI_EFFORT,
          format: { type: 'json_schema', schema: CV_SCORING_READ_SCHEMA }
        }
      }
    },
    async (message) => ({ value: checkedScoringRead(message, input, payload), charge: NO_CHARGE })
  );
};

const checkedScoringRead = (
  message: Anthropic.Message,
  input: CvScoringReadInput,
  payload: ReturnType<typeof scoringPayload>
): CvScoringReadData => {
  if (message.stop_reason !== 'end_turn') {
    throw invalidOutput(`stop reason ${String(message.stop_reason)}`);
  }
  const block = message.content.find((item) => item.type === 'text');
  if (!block || block.type !== 'text') {
    throw invalidOutput('no text block');
  }
  const sent = payload as {
    summary: string | null;
    roles: { title: string; responsibilities: string[]; achievements: string[] }[];
    projects: { title: string; description: string | null }[];
    skills: string[];
  };
  const read = parseCvScoringReadData(parseJson(block.text), {
    summary: sent.summary,
    roles: sent.roles,
    projects: sent.projects,
    skills: sent.skills,
    jobSkillIds: new Set(input.jobSkills.map((skill) => skill.id))
  });
  if (!read) {
    throw invalidOutput('answer does not match the schema or the profile');
  }
  // the skills as the profile spells them, whatever the anonymising changed
  return {
    ...read,
    skills: read.skills.map((entry, index) => ({
      ...entry,
      userSkill: input.profile.skills[index]!
    }))
  };
};
