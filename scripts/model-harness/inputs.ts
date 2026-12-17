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

export type PrivateCv = {
  number: number;
  /** The upload, in the gitignored private folder. */
  file: string;
  employerMode: EmployerMode;
  /** A swap list: the CV goes in as "remove them myself" would leave it. */
  swaps?: string;
  /** The CV has no name on it, so 2a has none to replace. */
  noName?: boolean;
};

/**
 * Real CVs kept in the gitignored private folder, each with its key in `cv-<number>-key.json`.
 * Without a swap list a CV uses 2a's own employer choice, as a user would.
 */
export const PRIVATE_CVS: PrivateCv[] = [
  // Josh's CV. 2a's rules missed its employer-heading layout when the harness ran, so a list does
  // it. The rules catch it since cv-upload-detection-fixes; the list keeps the inputs as they ran
  { number: 20, file: 'cv-20.pdf', employerMode: 'remove_myself', swaps: 'cv-20-employers.json' },
  // StandOut CV's Sales Administrator example, typed out from its two page images
  { number: 21, file: 'cv-21.pdf', employerMode: 'remove_for_me' },
  // A senior data analyst's CV, pasted as text with no name or contact details. Kept employers,
  // because "remove them for me" took "Outline" for one when the harness ran (fixed since)
  { number: 22, file: 'cv-22.docx', employerMode: 'keep', noName: true }
];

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

/**
 * Whether any part of the name 2a would replace is still in the text. It reruns 2a's own rule, so
 * it skips the same common words ("May 2023" stays) and escapes the same characters.
 */
export const nameLeftIn = (text: string, name: string | null): boolean =>
  replaceCandidateName(text, name) !== text;

/** `named: false` is a CV with no name on it, where the user would turn down 2a's proposal. */
export const anonymise = async (
  file: Buffer,
  employerMode: EmployerMode,
  { named: hasName = true }: { named?: boolean } = {}
): Promise<{ text: string; kind: 'docx' | 'pdf'; name: string | null }> => {
  const { text, kind } = await readCvFile(file);
  const name = hasName ? proposeCandidateName(text) : null;
  const named = hasName
    ? replaceCandidateName(stripContactDetails(text), name)
    : stripContactDetails(text);
  return { text: applyEmployerChoice(named, employerMode).anonymisedText, kind, name };
};

export const buildCvInputs = async (root = process.cwd()): Promise<CvInput[]> => {
  const inputs: CvInput[] = [];
  for (const [number, raw] of parseCvs(readPack(root))) {
    const { text, kind, name } = await anonymise(await fileFor(number, raw), 'keep');
    inputs.push({ id: cvId(number), number, text, file: kind, employerMode: 'keep', name });
  }
  for (const { number, file: upload, employerMode, swaps, noName } of PRIVATE_CVS) {
    const path = join(root, PRIVATE_DIR, upload);
    if (!existsSync(path)) {
      continue;
    }
    const file = readFileSync(path);
    if (swaps) {
      const { text, kind, name } = await anonymise(file, 'keep', { named: !noName });
      const list = JSON.parse(
        readFileSync(join(root, PRIVATE_DIR, swaps), 'utf8')
      ) as EmployerSwaps;
      inputs.push({
        id: cvId(number),
        number,
        text: swapEmployers(text, list),
        file: kind,
        employerMode,
        name
      });
    } else {
      const { text, kind, name } = await anonymise(file, employerMode, { named: !noName });
      inputs.push({ id: cvId(number), number, text, file: kind, employerMode, name });
    }
  }
  return inputs.sort((a, b) => a.number - b.number);
};

export const buildAdvertInputs = (root = process.cwd()): AdvertInput[] =>
  [...parseAdverts(readPack(root))].map(([letter, text]) => ({ id: `ad${letter}`, letter, text }));
