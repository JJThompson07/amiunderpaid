/**
 * The models under test, their prices, and every request the harness sends: each CV, advert and
 * pairing, three times per model, with the same prompt, schema and effort.
 */
import type { MessageCreateParamsNonStreaming } from '@anthropic-ai/sdk/resources/messages/messages';
import type { AdvertKey, PairingKey } from './answerKeys';
import type { AdvertInput, CvInput } from './inputs';
import { ADVERT_PROMPT, CV_PROMPT, MATCH_PROMPT } from './prompts';
import { ADVERT_SCHEMA, CV_SCHEMA, MATCH_SCHEMA } from './schemas';
import type { StepKind } from './types';

export type ModelKey = 'haiku' | 'sonnet' | 'opus' | 'fable';

/** US dollars per million tokens, standard (non-batch) prices, checked 16 Dec 2026. */
export const MODELS: Record<
  ModelKey,
  { id: string; depth: string; input: number; output: number }
> = {
  haiku: { id: 'claude-haiku-5-5', depth: 'Not used', input: 0.1, output: 0.5 },
  sonnet: { id: 'claude-sonnet-5-5', depth: 'Base', input: 2, output: 10 },
  opus: { id: 'claude-opus-5-5', depth: 'Deeper', input: 4, output: 20 },
  fable: { id: 'claude-fable-5-2', depth: 'Deepest', input: 8, output: 40 }
};

export const MODEL_KEYS = Object.keys(MODELS) as ModelKey[];

/** The Batch API charges half. */
export const BATCH_DISCOUNT = 0.5;

/** One effort for every model, so the comparison is like for like. */
export const EFFORT = 'medium';

export const MAX_TOKENS = 16_000;

export const RUNS = 3;

export type Usage = { input_tokens: number; output_tokens: number };

export const costOf = (model: ModelKey, usage: Usage, batch = false): number => {
  const { input, output } = MODELS[model];
  const full = (usage.input_tokens * input + usage.output_tokens * output) / 1_000_000;
  return batch ? full * BATCH_DISCOUNT : full;
};

export type HarnessRequest = {
  customId: string;
  model: ModelKey;
  kind: StepKind;
  inputId: string;
  run: number;
  params: MessageCreateParamsNonStreaming;
};

export const pairingId = (pairing: { cv: number; advert: string }): string =>
  `m-cv${String(pairing.cv).padStart(2, '0')}-${pairing.advert}`;

/** Only the CV reads and matches of the given CVs, to add a new CV without rerunning the rest. */
export const requestsForCvs = (requests: HarnessRequest[], numbers: number[]): HarnessRequest[] => {
  const ids = numbers.map((number) => `cv${String(number).padStart(2, '0')}`);
  return requests.filter((request) =>
    ids.some((id) => request.inputId === id || request.inputId.startsWith(`m-${id}-`))
  );
};

/** Batch custom ids allow letters, digits, `_` and `-`, up to 64 characters. */
export const customIdOf = (model: ModelKey, inputId: string, run: number): string =>
  `${model}__${inputId}__r${run}`;

export const parseCustomId = (
  customId: string
): { model: ModelKey; inputId: string; run: number; kind: StepKind } => {
  const [model, inputId, run] = customId.split('__') as [ModelKey, string, string];
  const kind: StepKind = inputId.startsWith('cv')
    ? 'cv'
    : inputId.startsWith('ad')
      ? 'advert'
      : 'match';
  return { model, inputId, run: Number(run.slice(1)), kind };
};

export const matchMessage = (cv: CvInput, advert: AdvertKey): string =>
  [
    'CV:',
    cv.text,
    '',
    'Requirements:',
    ...advert.requirements.map((line) => `- ${line.id} (${line.type}): ${line.text}`)
  ].join('\n');

const params = (
  model: ModelKey,
  system: string,
  schema: Record<string, unknown>,
  content: string
): MessageCreateParamsNonStreaming => ({
  model: MODELS[model].id,
  max_tokens: MAX_TOKENS,
  system,
  messages: [{ role: 'user', content }],
  output_config: { effort: EFFORT, format: { type: 'json_schema', schema } }
});

export type PlanInput = {
  cvs: CvInput[];
  adverts: AdvertInput[];
  advertKeys: AdvertKey[];
  pairings: PairingKey[];
  models?: ModelKey[];
  runs?: number;
};

export const buildRequests = ({
  cvs,
  adverts,
  advertKeys,
  pairings,
  models = MODEL_KEYS,
  runs = RUNS
}: PlanInput): HarnessRequest[] => {
  const steps: {
    kind: StepKind;
    inputId: string;
    system: string;
    schema: Record<string, unknown>;
    content: string;
  }[] = [
    ...cvs.map((cv) => ({
      kind: 'cv' as const,
      inputId: cv.id,
      system: CV_PROMPT,
      schema: CV_SCHEMA,
      content: cv.text
    })),
    ...adverts.map((advert) => ({
      kind: 'advert' as const,
      inputId: advert.id,
      system: ADVERT_PROMPT,
      schema: ADVERT_SCHEMA,
      content: advert.text
    })),
    ...pairings.flatMap((pairing) => {
      const cv = cvs.find((input) => input.number === pairing.cv);
      const advert = advertKeys.find((key) => key.letter === pairing.advert);
      return cv && advert
        ? [
            {
              kind: 'match' as const,
              inputId: pairingId(pairing),
              system: MATCH_PROMPT,
              schema: MATCH_SCHEMA,
              content: matchMessage(cv, advert)
            }
          ]
        : [];
    })
  ];
  return models.flatMap((model) =>
    steps.flatMap((step) =>
      Array.from({ length: runs }, (_, index) => ({
        customId: customIdOf(model, step.inputId, index + 1),
        model,
        kind: step.kind,
        inputId: step.inputId,
        run: index + 1,
        params: params(model, step.system, step.schema, step.content)
      }))
    )
  );
};
