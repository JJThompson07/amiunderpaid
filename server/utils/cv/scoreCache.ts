/**
 * The CV score's skill-match cache (openspec cv-score, design §2): how the scoring read mapped one
 * skill for one job, so an unchanged skill always maps the same way. Global and server-only
 * (`cv_skill_match_cache`, `allow read, write: if false`).
 *
 * It holds no user text: the doc id is a SHA-256 of the ESCO version, the job scope and the skill,
 * and the doc keeps only `{ escoVersion, matchedSkillId, relatedToJob, updatedAt }`. So it outlives
 * account deletion without keeping anything about a person.
 */
import { createHash } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import { normalizeScoreText } from '../../../shared/utils/cvScoreRead';
import { redactCredentials } from '../../../shared/utils/sanitize';
import { ESCO_VERSION } from '../../../shared/utils/skills';
import { useAdminFirestore } from '../firebase';

export const CV_SKILL_MATCH_CACHE_COLLECTION = 'cv_skill_match_cache';
/** Entries kept in this instance's memory, on top of Firestore. */
export const SKILL_MATCH_MEMORY_MAX = 5000;

export type CachedSkillMatch = { matchedSkillId: string | null; relatedToJob: boolean };

type Options = { db?: Firestore; version?: string; now?: number };

const memory = new Map<string, CachedSkillMatch>();

/** Test hook. */
export const clearSkillMatchMemory = (): void => {
  memory.clear();
};

/**
 * The job a mapping holds for: the unit group with its list, a unit with no usable list, or the
 * job title when no group is chosen. Only ever hashed, never stored.
 */
export const skillMatchJobScope = (
  soc: string | null,
  hasUsableList: boolean,
  jobTitle: string
): string =>
  soc ? `${hasUsableList ? 'soc' : 'soc-nolist'}:${soc}` : `title:${normalizeScoreText(jobTitle)}`;

export const skillMatchCacheId = (version: string, jobScope: string, skill: string): string =>
  createHash('sha256')
    .update(`${version}|${jobScope}|${normalizeScoreText(skill)}`)
    .digest('hex');

const remember = (id: string, match: CachedSkillMatch): void => {
  memory.delete(id);
  while (memory.size >= SKILL_MATCH_MEMORY_MAX) {
    memory.delete(memory.keys().next().value as string);
  }
  memory.set(id, match);
};

const warn = (what: string, error: unknown): void => {
  // eslint-disable-next-line no-console -- the score still runs; the log says why it read again
  console.warn(
    `Skill match cache ${what} failed:`,
    redactCredentials(error instanceof Error ? error.message : String(error))
  );
};

const isMatch = (value: unknown): value is CachedSkillMatch => {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const { matchedSkillId, relatedToJob } = value as Record<string, unknown>;
  return (
    (matchedSkillId === null || typeof matchedSkillId === 'string') &&
    typeof relatedToJob === 'boolean'
  );
};

/**
 * The cached mappings for these skills, by normalised skill, in one read. A skill with no entry
 * is missing from the result. A failed read counts as no entries: the scoring read maps them.
 */
export const readSkillMatches = async (
  skills: readonly string[],
  jobScope: string,
  { db = useAdminFirestore(), version = ESCO_VERSION }: Options = {}
): Promise<Map<string, CachedSkillMatch>> => {
  const found = new Map<string, CachedSkillMatch>();
  const missing: { key: string; id: string }[] = [];
  for (const key of new Set(skills.map(normalizeScoreText))) {
    const id = skillMatchCacheId(version, jobScope, key);
    const hit = memory.get(id);
    if (hit) {
      found.set(key, hit);
    } else {
      missing.push({ key, id });
    }
  }
  if (missing.length === 0) {
    return found;
  }
  try {
    const collection = db.collection(CV_SKILL_MATCH_CACHE_COLLECTION);
    const snapshots = await db.getAll(...missing.map(({ id }) => collection.doc(id)));
    snapshots.forEach((snapshot, position) => {
      const data: unknown = snapshot.exists ? snapshot.data() : null;
      if (isMatch(data)) {
        const match = { matchedSkillId: data.matchedSkillId, relatedToJob: data.relatedToJob };
        remember(missing[position]!.id, match);
        found.set(missing[position]!.key, match);
      }
    });
  } catch (error) {
    warn('read', error);
  }
  return found;
};

/**
 * Save new mappings, outside any user transaction. Writes only the hash id and the four fields;
 * never the skill, the job title or the scope. A failed write is logged and skipped.
 */
export const writeSkillMatches = async (
  matches: readonly ({ skill: string } & CachedSkillMatch)[],
  jobScope: string,
  { db = useAdminFirestore(), version = ESCO_VERSION, now = Date.now() }: Options = {}
): Promise<void> => {
  if (matches.length === 0) {
    return;
  }
  const collection = db.collection(CV_SKILL_MATCH_CACHE_COLLECTION);
  const batch = db.batch();
  const updatedAt = new Date(now).toISOString();
  // skills that differ only in spacing share an id: write it once, as the first one read it
  const written = new Set<string>();
  for (const { skill, matchedSkillId, relatedToJob } of matches) {
    const id = skillMatchCacheId(version, jobScope, skill);
    if (written.has(id)) {
      continue;
    }
    written.add(id);
    remember(id, { matchedSkillId, relatedToJob });
    batch.set(collection.doc(id), {
      escoVersion: version,
      matchedSkillId,
      relatedToJob,
      updatedAt
    });
  }
  try {
    await batch.commit();
  } catch (error) {
    warn('write', error);
  }
};
