// Advert posting dates (openspec jobs-and-salary-pages, design 4): Reed sends `DD/MM/YYYY`, Jooble
// an ISO date or timestamp. Kept out of market-data.ts, which is a coverage-excluded lookup table.

import type { JobListing } from './market-data';

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A `YYYY-MM-DD` string that names a real calendar date, or undefined. */
const realIsoDate = (year: string, month: string, day: string): string | undefined => {
  const iso = `${year}-${month}-${day}`;
  const parsed = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso
    ? iso
    : undefined;
};

/**
 * An advert's posting date as `YYYY-MM-DD`, from Reed's `DD/MM/YYYY` or an ISO date or timestamp
 * (Jooble's `updated`). Anything else, including impossible dates, gives undefined.
 */
export const toPostedAt = (value: unknown): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  const reed = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(trimmed);
  if (reed) {
    return realIsoDate(reed[3]!, reed[2]!, reed[1]!);
  }
  const iso = ISO_DATE.exec(trimmed.slice(0, 10));
  if (iso && (trimmed.length === 10 || trimmed[10] === 'T')) {
    return realIsoDate(iso[1]!, iso[2]!, iso[3]!);
  }
  return undefined;
};

/** `{ posted_at }` for a listing when the date parses, `{}` otherwise, so no undefined is stored. */
export const postedAtField = (value: unknown): Pick<JobListing, 'posted_at'> => {
  const postedAt = toPostedAt(value);
  return postedAt ? { posted_at: postedAt } : {};
};
