/**
 * Builds what the models are sent: every CV goes through 2a's real pipeline (file → text →
 * contact details stripped → name replaced → employer choice applied), so only anonymised text
 * ever leaves this machine.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { EmployerMode } from '../../shared/utils/cvUpload';
import { applyEmployerChoice } from '../../server/utils/cv/employers';
import { readCvFile } from '../../server/utils/cv/extractText';
import {
  proposeCandidateName,
  replaceCandidateName,
  stripContactDetails
} from '../../server/utils/cv/stripPersonalDetails';
import { buildDocx, buildTwoColumnPdf, moveSectionsToSide, splitColumns } from './documents';
import { parseAdverts, parseCvs, PRIVATE_DIR, readPack } from './pack';

export type CvInput = {
  id: string;
  number: number;
  /** The anonymised text the models read. */
  text: string;
  file: 'docx' | 'pdf';
  employerMode: EmployerMode;
  /** The name 2a proposed and replaced, kept only to check it is gone. */
  name: string | null;
};

export type AdvertInput = { id: string; letter: string; text: string };

export const cvId = (number: number): string => `cv${String(number).padStart(2, '0')}`;

export const CV20_PDF = join(PRIVATE_DIR, 'cv-20.pdf');
export const CV20_EMPLOYERS = join(PRIVATE_DIR, 'cv-20-employers.json');

/** Real name → placeholder. */
export type EmployerSwaps = Record<string, string>;

/** Replaces each name, longest first so a longer name wins over a name inside it, in any case. */
export const swapEmployers = (text: string, swaps: EmployerSwaps): string =>
  Object.keys(swaps)
    .sort((a, b) => b.length - a.length)
    .reduce(
      (current, name) =>
        current.replace(
          new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'),
          () => swaps[name]!
        ),
      text
    );

// Nitro auto-imports createError; under plain tsx 2a's error helper needs it defined
const globals = globalThis as { createError?: unknown };
globals.createError ??= (input: { statusMessage: string }): Error =>
  Object.assign(new Error(input.statusMessage), input);

/** The file each fake CV is uploaded as. */
const fileFor = async (number: number, text: string): Promise<Buffer> => {
  if (number === 11) {
    return buildTwoColumnPdf(splitColumns(text));
  }
  if (number === 18) {
    return buildTwoColumnPdf(moveSectionsToSide(text, ['STUDY', 'TOOLS & SKILLS']));
  }
  return buildDocx(text);
};

export const anonymise = async (
  file: Buffer,
  employerMode: EmployerMode
): Promise<{ text: string; kind: 'docx' | 'pdf'; name: string | null }> => {
  const { text, kind } = await readCvFile(file);
  const name = proposeCandidateName(text);
  const named = replaceCandidateName(stripContactDetails(text), name);
  return { text: applyEmployerChoice(named, employerMode).anonymisedText, kind, name };
};

export const buildCvInputs = async (root = process.cwd()): Promise<CvInput[]> => {
  const inputs: CvInput[] = [];
  for (const [number, raw] of parseCvs(readPack(root))) {
    const { text, kind, name } = await anonymise(await fileFor(number, raw), 'keep');
    inputs.push({ id: cvId(number), number, text, file: kind, employerMode: 'keep', name });
  }
  const cv20 = join(root, CV20_PDF);
  if (existsSync(cv20)) {
    // A real CV: its employers become placeholders, as its answer key expects. 2a's rules miss
    // this layout (user-login BACKLOG), so a gitignored list does it, as "remove them myself" would.
    const { text, kind, name } = await anonymise(readFileSync(cv20), 'keep');
    const swaps = JSON.parse(readFileSync(join(root, CV20_EMPLOYERS), 'utf8')) as EmployerSwaps;
    inputs.push({
      id: cvId(20),
      number: 20,
      text: swapEmployers(text, swaps),
      file: kind,
      employerMode: 'remove_myself',
      name
    });
  }
  return inputs.sort((a, b) => a.number - b.number);
};

export const buildAdvertInputs = (root = process.cwd()): AdvertInput[] =>
  [...parseAdverts(readPack(root))].map(([letter, text]) => ({ id: `ad${letter}`, letter, text }));
