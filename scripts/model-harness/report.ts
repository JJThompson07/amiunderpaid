/** Turns the scored results into the comparison the "Hard stop before 2b" decision needs. */
import type { AdvertKey, CvKey, PairingKey } from './answerKeys';
import type { ModelKey, Usage } from './plan';
import { costOf, MODELS, pairingId } from './plan';
import {
  accuracy,
  bandFor,
  experienceYears,
  identical,
  rerunDifferences,
  scoreAdvert,
  scoreCv,
  scoreMatch
} from './score';
import type {
  AdvertExtraction,
  CvExtraction,
  FieldResult,
  MatchExtraction,
  StepKind
} from './types';

export type ResultRecord = {
  customId: string;
  model: ModelKey;
  kind: StepKind;
  inputId: string;
  run: number;
  /** `succeeded`, or why there's no usable output (errored, expired, max_tokens, …). */
  status: string;
  output: unknown;
  usage: Usage | null;
  error?: string;
};

export type Keys = { cvs: CvKey[]; adverts: AdvertKey[]; pairings: PairingKey[] };

/** The rerun bar (decided 16 Dec 2026): at most 5% of verdicts change between runs, and no role's title, employer or dates. */
export const PASS_BAR = { fields: 0.95, verdicts: 0.9, verdictFlips: 0.05 };

/**
 * A role's title (`found`), employer, start or end, or a role the key doesn't have: the fields that
 * must never change between runs (a role added or dropped on one rerun changes all of them).
 */
const IDENTITY_FIELD = /^(?:role .*: (?:found|employer|start|end)$|extra role )/;

const EMPTY_CV: CvExtraction = {
  summary: null,
  roles: [],
  careerBreaks: [],
  skills: [],
  education: [],
  certifications: [],
  projects: [],
  languages: []
};

export type InputScore = {
  model: ModelKey;
  kind: StepKind;
  inputId: string;
  /** One list of fields per run, in run order. */
  runs: FieldResult[][];
  accuracy: number;
  identical: boolean;
  differences: string[];
  years: number | null;
  costs: number[];
  failures: string[];
};

/** Scores one input's runs. A run with no usable output scores as an empty answer. */
const scoreInput = (records: ResultRecord[], keys: Keys): InputScore | null => {
  const first = records[0]!;
  const usable = (record: ResultRecord): boolean =>
    record.status === 'succeeded' && !!record.output;
  let score: (output: unknown) => FieldResult[];
  if (first.kind === 'cv') {
    const key = keys.cvs.find((cv) => `cv${String(cv.number).padStart(2, '0')}` === first.inputId);
    if (!key) {
      return null;
    }
    score = (output): FieldResult[] => scoreCv(key, (output as CvExtraction | null) ?? EMPTY_CV);
  } else if (first.kind === 'advert') {
    const key = keys.adverts.find((advert) => `ad${advert.letter}` === first.inputId);
    if (!key) {
      return null;
    }
    score = (output): FieldResult[] =>
      scoreAdvert(
        key,
        (output as AdvertExtraction | null) ?? { level: 'Junior', requirements: [] }
      );
  } else {
    const key = keys.pairings.find((pairing) => pairingId(pairing) === first.inputId);
    if (!key) {
      return null;
    }
    score = (output): FieldResult[] =>
      scoreMatch(key, (output as MatchExtraction | null) ?? { checks: [] });
  }
  const sorted = [...records].sort((a, b) => a.run - b.run);
  const runs = sorted.map((record) => score(usable(record) ? record.output : null));
  const firstOutput = sorted.find(usable)?.output as CvExtraction | undefined;
  return {
    model: first.model,
    kind: first.kind,
    inputId: first.inputId,
    runs,
    accuracy: accuracy(runs.flat()),
    identical: sorted.every(usable) && identical(sorted.map((record) => record.output)),
    differences: rerunDifferences(runs),
    years: first.kind === 'cv' && firstOutput ? experienceYears(firstOutput.roles) : null,
    costs: sorted.flatMap((record) => (record.usage ? [costOf(record.model, record.usage)] : [])),
    failures: sorted
      .filter((record) => !usable(record))
      .map(
        (record) => `run ${record.run}: ${record.status}${record.error ? ` (${record.error})` : ''}`
      )
  };
};

export const scoreAll = (records: ResultRecord[], keys: Keys): InputScore[] => {
  const groups = new Map<string, ResultRecord[]>();
  for (const record of records) {
    const group = `${record.model}|${record.inputId}`;
    groups.set(group, [...(groups.get(group) ?? []), record]);
  }
  return [...groups.values()].flatMap((group) => scoreInput(group, keys) ?? []);
};

export type ModelSummary = {
  model: ModelKey;
  cvFields: number;
  advertFields: number;
  verdicts: number;
  identical: { same: number; total: number };
  /** Verdicts (met, possible, not met) that changed between runs, out of all verdicts. */
  verdictFlips: { flipped: number; total: number };
  /** CVs whose roles, dates and qualifications came out the same on every run (skills may vary). */
  coreStable: { same: number; total: number };
  /** CVs whose role titles, employers and dates came out the same on every run (the rerun bar). */
  identityStable: { same: number; total: number };
  /** Average standard-price cost per call, in dollars. */
  cost: Record<StepKind, number>;
  passes: { fields: boolean; verdicts: boolean; reruns: boolean };
};

const mean = (values: number[]): number =>
  values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;

export const summarise = (scores: InputScore[], model: ModelKey): ModelSummary => {
  const mine = scores.filter((score) => score.model === model);
  const of = (kind: StepKind): InputScore[] => mine.filter((score) => score.kind === kind);
  const fieldShare = (kind: StepKind): number =>
    accuracy(of(kind).flatMap((score) => score.runs.flat()));
  const cvFields = fieldShare('cv');
  const verdicts = fieldShare('match');
  const same = mine.filter((score) => score.identical).length;
  const verdictFlips = { flipped: 0, total: 0 };
  for (const score of of('match')) {
    for (const field of score.runs[0] ?? []) {
      verdictFlips.total += 1;
      const verdicts = score.runs.map(
        (fields) => (fields.find((entry) => entry.id === field.id)?.got ?? '—').split(':')[0]
      );
      if (new Set(verdicts).size > 1) {
        verdictFlips.flipped += 1;
      }
    }
  }
  const cvScores = of('cv');
  const coreStable = {
    same: cvScores.filter((score) => score.differences.every((id) => id.startsWith('skill')))
      .length,
    total: cvScores.length
  };
  const identityStable = {
    same: cvScores.filter((score) => !score.differences.some((id) => IDENTITY_FIELD.test(id)))
      .length,
    total: cvScores.length
  };
  const flipShare = verdictFlips.total === 0 ? 1 : verdictFlips.flipped / verdictFlips.total;
  return {
    model,
    cvFields,
    advertFields: fieldShare('advert'),
    verdicts,
    identical: { same, total: mine.length },
    verdictFlips,
    coreStable,
    identityStable,
    cost: {
      cv: mean(of('cv').flatMap((score) => score.costs)),
      advert: mean(of('advert').flatMap((score) => score.costs)),
      match: mean(of('match').flatMap((score) => score.costs))
    },
    passes: {
      fields: cvFields >= PASS_BAR.fields,
      verdicts: verdicts >= PASS_BAR.verdicts,
      reruns:
        verdictFlips.total > 0 &&
        flipShare <= PASS_BAR.verdictFlips &&
        identityStable.same === identityStable.total
    }
  };
};

const percent = (value: number): string => `${(value * 100).toFixed(1)}%`;
const pence = (dollars: number): string => `$${dollars.toFixed(4)}`;
const tick = (pass: boolean): string => (pass ? '✅' : '❌');

/** Trap label → number of runs in which at least one of its fields failed. */
export const trapFailures = (
  scores: InputScore[],
  model: ModelKey
): Map<string, { failed: number; runs: number }> => {
  const traps = new Map<string, { failed: number; runs: number }>();
  for (const score of scores.filter((entry) => entry.model === model)) {
    for (const fields of score.runs) {
      const labels = new Set(fields.flatMap((field) => (field.trap ? [field.trap] : [])));
      for (const label of labels) {
        const entry = traps.get(label) ?? { failed: 0, runs: 0 };
        entry.runs += 1;
        if (fields.some((field) => field.trap === label && !field.pass)) {
          entry.failed += 1;
        }
        traps.set(label, entry);
      }
    }
  }
  return traps;
};

export const renderReport = (
  scores: InputScore[],
  keys: Keys,
  {
    models,
    runs,
    batchId,
    timings
  }: {
    models: ModelKey[];
    runs: number;
    batchId: string;
    timings: Partial<Record<ModelKey, number>>;
  }
): string => {
  const summaries = models.map((model) => summarise(scores, model));
  const lines: string[] = [
    '# Model test harness results',
    '',
    `Batch \`${batchId}\`. ${runs} runs of every CV, advert and pairing per model, effort \`medium\`, same prompts and schemas for all. Costs are standard prices (what a live CV read costs); the batch run itself cost half.`,
    '',
    `Pass bar: ${percent(PASS_BAR.fields)} of CV fields right, ${percent(PASS_BAR.verdicts)} of requirement verdicts right, and on reruns at most ${percent(PASS_BAR.verdictFlips)} of verdicts changing and no role title, employer or date changing.`,
    '',
    '| Model | Depth | CV fields | Verdicts | Advert split | Reruns pass | Verdict flips | Titles, employers, dates stable | CV core fields stable | Identical reruns | Per CV read | Per advert | Per match | Live CV read time |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...summaries.map((summary) => {
      const time = timings[summary.model];
      return `| ${MODELS[summary.model].id} | ${MODELS[summary.model].depth} | ${tick(summary.passes.fields)} ${percent(summary.cvFields)} | ${tick(summary.passes.verdicts)} ${percent(summary.verdicts)} | ${percent(summary.advertFields)} | ${tick(summary.passes.reruns)} | ${summary.verdictFlips.flipped}/${summary.verdictFlips.total} | ${summary.identityStable.same}/${summary.identityStable.total} | ${summary.coreStable.same}/${summary.coreStable.total} | ${summary.identical.same}/${summary.identical.total} | ${pence(summary.cost.cv)} | ${pence(summary.cost.advert)} | ${pence(summary.cost.match)} | ${time === undefined ? '—' : `${time.toFixed(1)}s`} |`;
    }),
    '',
    '## Traps',
    '',
    "Runs in which the model got at least one of the trap's fields wrong.",
    '',
    `| Trap | ${models.join(' | ')} |`,
    `| --- | ${models.map(() => '---').join(' | ')} |`
  ];
  const traps = new Map(models.map((model) => [model, trapFailures(scores, model)]));
  const labels = [...new Set([...traps.values()].flatMap((map) => [...map.keys()]))].sort();
  for (const label of labels) {
    lines.push(
      `| ${label} | ${models
        .map((model) => {
          const entry = traps.get(model)?.get(label);
          return entry ? `${entry.failed === 0 ? '✅' : '❌'} ${entry.failed}/${entry.runs}` : '—';
        })
        .join(' | ')} |`
    );
  }
  const table = (kind: StepKind, title: string): void => {
    const inputs = [
      ...new Set(scores.filter((score) => score.kind === kind).map((score) => score.inputId))
    ].sort();
    lines.push(
      '',
      `## ${title}`,
      '',
      `| Input | ${models.join(' | ')} |`,
      `| --- | ${models.map(() => '---').join(' | ')} |`
    );
    for (const inputId of inputs) {
      lines.push(
        `| ${inputId} | ${models
          .map((model) => {
            const score = scores.find(
              (entry) => entry.model === model && entry.inputId === inputId
            );
            return score
              ? `${percent(score.accuracy)}${score.identical ? '' : ' ↻'}${score.failures.length ? ' ⚠️' : ''}`
              : '—';
          })
          .join(' | ')} |`
      );
    }
    lines.push('', '↻ reruns differed. ⚠️ a run gave no usable output.');
  };
  table('cv', 'CV reading by CV');
  table('advert', 'Advert splitting by advert');
  table('match', 'Requirement verdicts by pairing');

  lines.push(
    '',
    '## Years and bands (a guide, not scored)',
    '',
    "Ours: full-time months once, part-time at half, from run 1's roles. The pack also weights years in other fields, which 3c will define.",
    '',
    `| CV | Pack | ${models.join(' | ')} |`,
    `| --- | --- | ${models.map(() => '---').join(' | ')} |`
  );
  for (const key of keys.cvs) {
    const inputId = `cv${String(key.number).padStart(2, '0')}`;
    lines.push(
      `| ${inputId} | ${key.years} ${key.band} | ${models
        .map((model) => {
          const years = scores.find(
            (entry) => entry.model === model && entry.inputId === inputId
          )?.years;
          return years === null || years === undefined
            ? '—'
            : `${years.toFixed(1)} ${bandFor(years)}`;
        })
        .join(' | ')} |`
    );
  }

  for (const model of models) {
    const mine = scores.filter((score) => score.model === model);
    lines.push(
      '',
      `## ${MODELS[model].id}: what it got wrong`,
      '',
      '<details><summary>Every failed field, and fields that changed between runs</summary>',
      ''
    );
    for (const score of mine) {
      const failed = new Map<string, { field: FieldResult; runs: number[] }>();
      score.runs.forEach((fields, index) => {
        for (const field of fields.filter((entry) => !entry.pass)) {
          const entry = failed.get(field.id) ?? { field, runs: [] };
          entry.runs.push(index + 1);
          failed.set(field.id, entry);
        }
      });
      if (failed.size === 0 && score.differences.length === 0 && score.failures.length === 0) {
        continue;
      }
      lines.push(`**${score.inputId}**`, '');
      for (const failure of score.failures) {
        lines.push(`- ⚠️ ${failure}`);
      }
      for (const { field, runs: failedRuns } of failed.values()) {
        lines.push(
          `- ${field.id}: expected \`${field.expected}\`, got \`${field.got}\` (runs ${failedRuns.join(', ')})`
        );
      }
      for (const id of score.differences.filter((entry) => !failed.has(entry))) {
        lines.push(`- ↻ ${id} changed between runs`);
      }
      lines.push('');
    }
    lines.push('</details>');
  }
  return `${lines.join('\n')}\n`;
};
