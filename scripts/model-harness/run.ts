/**
 * Pre-2b model test harness (user-login-feature, "Hard stop before 2b"). Runs the CV model test
 * pack through each candidate model and scores the answers.
 *
 *   pnpm tsx scripts/model-harness/run.ts prepare   build the anonymised inputs, count tokens, estimate cost (free)
 *   pnpm tsx scripts/model-harness/run.ts smoke     one live CV read, advert and match per model, timed (a few cents)
 *   pnpm tsx scripts/model-harness/run.ts submit    send every request as one batch (the billed run)
 *     add --steps match to rerun one step, or --cvs 21 to add one CV; collect merges it over the earlier results
 *   pnpm tsx scripts/model-harness/run.ts collect   fetch the batch's results once it has ended
 *   pnpm tsx scripts/model-harness/run.ts report    score the results and write report.md
 *
 * Add `--models haiku,sonnet` to limit the models. Auth is the `ant auth login` profile, which the
 * SDK's zero-argument client picks up. Everything written goes to results/, which is gitignored:
 * it holds the private CVs' anonymised text and results.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import type { Message } from '@anthropic-ai/sdk/resources/messages/messages';
import { ADVERT_KEYS, CV_KEYS, PAIRING_KEYS } from './answerKeys';
import type { PrivateKey } from './answerKeys';
import { buildAdvertInputs, buildCvInputs, nameLeftIn, PRIVATE_CVS } from './inputs';
import { PRIVATE_DIR } from './pack';
import type { HarnessRequest, ModelKey, Usage } from './plan';
import {
  buildRequests,
  costOf,
  MODEL_KEYS,
  MODELS,
  parseCustomId,
  requestsForCvs,
  RUNS
} from './plan';
import type { Keys, ResultRecord } from './report';
import { renderReport, scoreAll } from './report';
import type { StepKind } from './types';

const RESULTS = join(process.cwd(), 'scripts/model-harness/results');
const file = (name: string): string => join(RESULTS, name);
const SMOKE_INPUTS = ['cv01', 'adA', 'm-cv02-A'];
/** Output tokens per call, thinking included, until the smoke run measures them. */
const OUTPUT_GUESS = { cv: 2500, advert: 1000, match: 2000 };

const loadKeys = (): Keys => {
  const extras = PRIVATE_CVS.map(({ number }) =>
    join(process.cwd(), PRIVATE_DIR, `cv-${String(number)}-key.json`)
  )
    .filter((path) => existsSync(path))
    .map((path) => JSON.parse(readFileSync(path, 'utf8')) as PrivateKey);
  return {
    cvs: [...CV_KEYS, ...extras.map((extra) => extra.cv)],
    adverts: ADVERT_KEYS,
    pairings: [...PAIRING_KEYS, ...extras.flatMap((extra) => extra.pairings)]
  };
};

const modelsArg = (): ModelKey[] => {
  const index = process.argv.indexOf('--models');
  if (index < 0) {
    return MODEL_KEYS;
  }
  const chosen = (process.argv[index + 1] ?? '').split(',') as ModelKey[];
  const unknown = chosen.filter((model) => !MODEL_KEYS.includes(model));
  if (unknown.length > 0) {
    throw new Error(`Unknown model(s): ${unknown.join(', ')}. Use ${MODEL_KEYS.join(', ')}.`);
  }
  return chosen;
};

const readJsonLines = <T>(name: string): T[] =>
  existsSync(file(name))
    ? readFileSync(file(name), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as T)
    : [];

const outputOf = (message: Message): { status: string; output: unknown; error?: string } => {
  if (message.stop_reason === 'refusal' || message.stop_reason === 'max_tokens') {
    return { status: message.stop_reason, output: null };
  }
  const text = message.content.find((block) => block.type === 'text');
  try {
    return { status: 'succeeded', output: text && 'text' in text ? JSON.parse(text.text) : null };
  } catch {
    return { status: 'invalid_json', output: null };
  }
};

const usageOf = (message: Message): Usage => ({
  input_tokens: message.usage.input_tokens,
  output_tokens: message.usage.output_tokens
});

const prepare = async (models: ModelKey[]): Promise<HarnessRequest[]> => {
  mkdirSync(file('inputs'), { recursive: true });
  const cvs = await buildCvInputs();
  const adverts = buildAdvertInputs();
  for (const input of [...cvs, ...adverts]) {
    writeFileSync(file(`inputs/${input.id}.txt`), input.text);
  }
  for (const cv of cvs) {
    // the name 2a proposed must be gone from what is sent
    const named = !PRIVATE_CVS.find((entry) => entry.number === cv.number)?.noName;
    if ((named && !cv.name) || nameLeftIn(cv.text, cv.name)) {
      throw new Error(`${cv.id}: the candidate's name was not fully replaced`);
    }
  }
  const keys = loadKeys();
  const requests = buildRequests({
    cvs,
    adverts,
    advertKeys: keys.adverts,
    pairings: keys.pairings,
    models
  });
  writeFileSync(file('requests.json'), JSON.stringify(requests, null, 2));
  console.log(
    `${cvs.length} CVs (private: ${
      cvs
        .filter((cv) => cv.number >= 20)
        .map((cv) => cv.number)
        .join(', ') || 'none'
    }), ${adverts.length} adverts, ${keys.pairings.length} pairings, ${requests.length} requests.`
  );
  console.log(`Inputs written to ${file('inputs')} for checking.`);
  return requests;
};

const estimate = async (requests: HarnessRequest[]): Promise<void> => {
  const client = new Anthropic();
  const totals = new Map<ModelKey, number>();
  const counted = new Map<string, number>();
  for (const request of requests) {
    const cacheKey = `${request.model}|${request.inputId}`;
    if (!counted.has(cacheKey)) {
      const counts = await client.messages.countTokens({
        model: request.params.model,
        system: request.params.system,
        messages: request.params.messages,
        output_config: request.params.output_config
      });
      counted.set(cacheKey, counts.input_tokens);
    }
    const usage = {
      input_tokens: counted.get(cacheKey)!,
      output_tokens: OUTPUT_GUESS[request.kind]
    };
    totals.set(
      request.model,
      (totals.get(request.model) ?? 0) + costOf(request.model, usage, true)
    );
  }
  let all = 0;
  for (const [model, total] of totals) {
    all += total;
    console.log(`${MODELS[model].id}: about $${total.toFixed(2)} at batch prices`);
  }
  console.log(
    `Total: about $${all.toFixed(2)} (input tokens counted; output guessed at ${JSON.stringify(OUTPUT_GUESS)} per call)`
  );
};

const smoke = async (models: ModelKey[]): Promise<void> => {
  const requests = await prepare(models);
  const client = new Anthropic();
  const records: (ResultRecord & { seconds: number })[] = [];
  for (const request of requests.filter(
    (entry) => entry.run === 1 && SMOKE_INPUTS.includes(entry.inputId)
  )) {
    const started = performance.now();
    const message = await client.messages.create(request.params);
    const seconds = (performance.now() - started) / 1000;
    const usage = usageOf(message);
    const result = outputOf(message);
    records.push({
      customId: request.customId,
      model: request.model,
      kind: request.kind,
      inputId: request.inputId,
      run: 1,
      usage,
      seconds,
      ...result
    });
    console.log(
      `${request.customId}: ${result.status}, ${seconds.toFixed(1)}s, ${usage.input_tokens} in / ${usage.output_tokens} out, $${costOf(request.model, usage).toFixed(4)}`
    );
  }
  // keep earlier smoke runs of models not run this time, so `report` still has their timings
  const kept = readJsonLines<ResultRecord & { seconds: number }>('smoke.jsonl').filter(
    (record) => !models.includes(record.model)
  );
  writeFileSync(
    file('smoke.jsonl'),
    [...kept, ...records].map((record) => JSON.stringify(record)).join('\n')
  );
};

type BatchEntry = {
  id: string;
  models: ModelKey[];
  steps: StepKind[];
  created: string;
  collected: boolean;
};

const BATCHES = 'batches.json';

const readBatches = (): BatchEntry[] =>
  existsSync(file(BATCHES))
    ? (JSON.parse(readFileSync(file(BATCHES), 'utf8')) as BatchEntry[])
    : [];

const writeBatches = (batches: BatchEntry[]): void => {
  writeFileSync(file(BATCHES), JSON.stringify(batches, null, 2));
};

const stepsArg = (): StepKind[] => {
  const index = process.argv.indexOf('--steps');
  const all: StepKind[] = ['cv', 'advert', 'match'];
  if (index < 0) {
    return all;
  }
  const chosen = (process.argv[index + 1] ?? '').split(',') as StepKind[];
  if (chosen.some((step) => !all.includes(step))) {
    throw new Error(`Steps are ${all.join(', ')}.`);
  }
  return chosen;
};

/** `--cvs 21` limits a submit to those CVs' reads and matches. */
const cvsArg = (): number[] | null => {
  const index = process.argv.indexOf('--cvs');
  if (index < 0) {
    return null;
  }
  const chosen = (process.argv[index + 1] ?? '').split(',').map(Number);
  if (chosen.some((number) => !Number.isInteger(number) || number < 1)) {
    throw new Error('--cvs takes CV numbers, e.g. --cvs 21.');
  }
  return chosen;
};

const submit = async (models: ModelKey[], steps: StepKind[]): Promise<void> => {
  const batches = readBatches();
  if (batches.some((batch) => !batch.collected) && !process.argv.includes('--force')) {
    throw new Error(
      'A batch has not been collected yet. Run "collect", or pass --force to send another.'
    );
  }
  const cvs = cvsArg();
  const prepared = await prepare(models);
  const requests = (cvs ? requestsForCvs(prepared, cvs) : prepared).filter((request) =>
    steps.includes(request.kind)
  );
  if (requests.length === 0) {
    // e.g. --cvs 21 --steps advert: a CV filter keeps only CV reads and matches
    throw new Error('No requests match the --cvs, --steps and --models given. Nothing was sent.');
  }
  const batch = await new Anthropic().messages.batches.create({
    requests: requests.map((request) => ({ custom_id: request.customId, params: request.params }))
  });
  writeBatches([
    ...batches,
    { id: batch.id, models, steps, created: batch.created_at, collected: false }
  ]);
  console.log(
    `Batch ${batch.id} submitted with ${requests.length} requests. Run "collect" once it has ended (usually within the hour).`
  );
};

const fetchResults = async (client: Anthropic, id: string): Promise<ResultRecord[]> => {
  const records: ResultRecord[] = [];
  for await (const entry of await client.messages.batches.results(id)) {
    const meta = parseCustomId(entry.custom_id);
    if (entry.result.type === 'succeeded') {
      const message = entry.result.message;
      records.push({
        customId: entry.custom_id,
        ...meta,
        usage: usageOf(message),
        ...outputOf(message)
      });
    } else {
      const error = entry.result.type === 'errored' ? entry.result.error.error.message : undefined;
      records.push({
        customId: entry.custom_id,
        ...meta,
        status: entry.result.type,
        output: null,
        usage: null,
        ...(error && { error })
      });
    }
  }
  return records;
};

/**
 * Merges each ended batch into raw.jsonl. A later batch replaces an earlier result with the same
 * custom id (a rerun after a prompt change); the first batch's results are kept in raw-first.jsonl.
 */
const collect = async (): Promise<boolean> => {
  const batches = readBatches();
  const client = new Anthropic();
  let waiting = false;
  for (const entry of batches.filter((batch) => !batch.collected)) {
    const batch = await client.messages.batches.retrieve(entry.id);
    if (batch.processing_status !== 'ended') {
      console.log(`Batch ${entry.id}: ${batch.processing_status}`, batch.request_counts);
      waiting = true;
      continue;
    }
    const existing = readJsonLines<ResultRecord>('raw.jsonl');
    if (existing.length > 0 && !existsSync(file('raw-first.jsonl'))) {
      writeFileSync(file('raw-first.jsonl'), readFileSync(file('raw.jsonl')));
    }
    const fresh = await fetchResults(client, entry.id);
    const replaced = new Set(fresh.map((record) => record.customId));
    const merged = [...existing.filter((record) => !replaced.has(record.customId)), ...fresh];
    writeFileSync(file('raw.jsonl'), merged.map((record) => JSON.stringify(record)).join('\n'));
    entry.collected = true;
    writeBatches(batches);
    console.log(`Collected ${fresh.length} results from ${entry.id}`, batch.request_counts);
  }
  return !waiting;
};

const report = (): void => {
  const records = readJsonLines<ResultRecord>('raw.jsonl');
  const models = MODEL_KEYS.filter((model) => records.some((record) => record.model === model));
  const smokeRecords = readJsonLines<ResultRecord & { seconds: number }>('smoke.jsonl');
  const timings = Object.fromEntries(
    smokeRecords
      .filter((record) => record.kind === 'cv')
      .map((record) => [record.model, record.seconds])
  );
  const keys = loadKeys();
  const scores = scoreAll(records, keys);
  writeFileSync(file('scores.json'), JSON.stringify(scores, null, 2));
  const batchIds = readBatches()
    .map((batch) => batch.id)
    .join(', ');
  writeFileSync(
    file('report.md'),
    renderReport(scores, keys, { models, runs: RUNS, batchId: batchIds, timings })
  );
  console.log(`Report written to ${file('report.md')}.`);
};

const main = async (): Promise<void> => {
  mkdirSync(RESULTS, { recursive: true });
  const command = process.argv[2];
  const models = modelsArg();
  if (command === 'prepare') {
    await estimate(await prepare(models));
  } else if (command === 'smoke') {
    await smoke(models);
  } else if (command === 'submit') {
    await submit(models, stepsArg());
  } else if (command === 'collect') {
    if (await collect()) {
      console.log('All batches collected.');
    }
  } else if (command === 'report') {
    report();
  } else {
    console.log(
      'Usage: pnpm tsx scripts/model-harness/run.ts <prepare|smoke|submit|collect|report> [--models haiku,sonnet,opus,fable] [--steps cv,advert,match] [--cvs 21]'
    );
    process.exitCode = 1;
  }
};

await main();
