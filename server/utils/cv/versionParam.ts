/**
 * The `[version]` path segment of the career profile version routes (openspec cv-score): a whole
 * number from 1. Anything else is the opaque 409 a version that can't be scored gets, so a guessed
 * path tells the caller nothing.
 */
import { cvError } from './errors';

export const requireCvVersionNumber = (value: string | undefined): number => {
  const number = value && /^[1-9]\d{0,8}$/.test(value) ? Number(value) : Number.NaN;
  if (!Number.isSafeInteger(number)) {
    throw cvError('score-not-available');
  }
  return number;
};
