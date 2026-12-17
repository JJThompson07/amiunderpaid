/** Reads the CVs and job adverts out of the CV model test pack. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const PACK_PATH = 'docs/user-login-feature/cv-model-test-pack.md';
export const PRIVATE_DIR = 'docs/user-login-feature/private';

export const readPack = (root = process.cwd()): string =>
  readFileSync(join(root, PACK_PATH), 'utf8');

/** Each fake CV's raw text, by number, exactly as written in the pack. */
export const parseCvs = (pack: string): Map<number, string> =>
  new Map(
    [...pack.matchAll(/^## CV (\d+):[^\n]*\n[\s\S]*?```text\n([\s\S]*?)```/gm)].map((match) => [
      Number(match[1]),
      match[2]!
    ])
  );

/** Each job advert's raw text, by letter. */
export const parseAdverts = (pack: string): Map<string, string> =>
  new Map(
    [...pack.matchAll(/^### Advert ([A-Z]):[^\n]*\n[\s\S]*?```text\n([\s\S]*?)```/gm)].map(
      (match) => [match[1]!, match[2]!.trim()]
    )
  );
