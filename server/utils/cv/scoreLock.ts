/**
 * One CV scoring at a time per user (openspec cv-score, design §2): the same Redis lock as the AI
 * read (`cv-score-lock:<uid>`, memory as the fallback), so a double click or a second tab can't
 * start a second billed scoring read while one runs. The monthly cap is still checked and counted
 * inside the scoring transaction, so even a degraded lock can't take a user past 20.
 */
import { createUserLock, CV_READ_LOCK_SECONDS } from './readLock';

/** Longer than the slowest scoring read (50s and one retry), like the read lock. */
export const CV_SCORE_LOCK_SECONDS = CV_READ_LOCK_SECONDS;

const scoreLock = createUserLock(
  'cv-score-lock',
  CV_SCORE_LOCK_SECONDS,
  'score-in-progress',
  'CV score'
);

export const clearCvScoreLockMemory = scoreLock.clearMemory;

/** Take the user's score lock, or a 409 `score-in-progress` when scoring is already running. */
export const acquireCvScoreLock = scoreLock.acquire;

/** Release the score lock, if it's still ours. Never throws. */
export const releaseCvScoreLock = scoreLock.release;
