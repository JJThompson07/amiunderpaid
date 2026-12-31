/**
 * Saved CVs (openspec saved-cvs): up to 10 anonymised CVs per consumer account, in the server-only
 * `consumer_accounts/{uid}/saved_cvs/{cvId}` sub-collection. Each holds the anonymised text, the
 * employer map behind any `Employer N` placeholders (so a read can put the real names back; Josh
 * chose to store it and say so, 2026-12-19), the user's name for it, and its AI read once there is
 * one. Never the uploaded file or contact details. Every change that touches the limit or the
 * one-in-use rule runs in a Firestore transaction. Account deletion removes the sub-collection
 * with the rest of the account (`deleteConsumerAccount`'s `recursiveDelete`).
 */
import type { CollectionReference, DocumentReference, Firestore } from 'firebase-admin/firestore';
import { isAiDepth, parseStoredCvReadData } from '../../../shared/utils/cvRead';
import {
  countCvWords,
  CV_MAX_DOC_BYTES,
  CV_MAX_SAVED,
  CV_MAX_SAVED_TEXT_BYTES,
  EMPLOYER_MODES,
  normalizeSavedCvName
} from '../../../shared/utils/cvUpload';
import type {
  CvUpdateRequest,
  EmployerMap,
  EmployerMode,
  SavedCv,
  SavedCvRead
} from '../../../shared/utils/cvUpload';
import { CONSUMER_ACCOUNTS_COLLECTION } from '../consumer/account';
import {
  balanceOf,
  creditSpendRefs,
  storedSpendIncome,
  writeCreditSpend
} from '../consumer/credits';
import type { CreditSpendResult } from '../consumer/credits';
import { claimOf, emailClaimRef } from '../consumer/emailClaim';
import { useAdminFirestore } from '../firebase';
import { cvError } from './errors';

export const SAVED_CVS_COLLECTION = 'saved_cvs';

/** What a saved CV document holds. */
export type StoredSavedCv = {
  name: string;
  anonymisedText: string;
  wordCount: number;
  employerMode: EmployerMode;
  employerMap: EmployerMap;
  inUse: boolean;
  read: SavedCvRead | null;
  createdAt: string;
  updatedAt: string;
};

/** The parts of a saved CV only the server uses: the read needs the text and the employer map. */
export type SavedCvForServer = SavedCv & { employerMap: EmployerMap };

type Store = { db?: Firestore };
type Clock = Store & { now?: number };

const MAX_ID_LENGTH = 128;

/** A saved CV's id from a URL: Firestore's own ids are 20 letters and digits. */
export const isValidSavedCvId = (id: unknown): id is string =>
  typeof id === 'string' && id.length <= MAX_ID_LENGTH && /^[A-Za-z0-9_-]+$/.test(id);

/** The id from the URL, or a 400 before anything touches Firestore. */
export const requireSavedCvId = (id: unknown): string => {
  if (!isValidSavedCvId(id)) {
    throw createError({ statusCode: 400, statusMessage: 'CV not found.' });
  }
  return id;
};

const accountRef = (db: Firestore, uid: string): DocumentReference =>
  db.collection(CONSUMER_ACCOUNTS_COLLECTION).doc(uid);

const savedCvsRef = (db: Firestore, uid: string): CollectionReference =>
  accountRef(db, uid).collection(SAVED_CVS_COLLECTION);

const bytes = (value: string): number => Buffer.byteLength(value, 'utf8');

/**
 * A 400 before anything is written when the document could pass Firestore's 1 MiB limit: the text
 * over 500 KB, or the whole document over 850 KB once its read is added.
 */
export const assertSavedCvFitsFirestoreLimit = (doc: StoredSavedCv): void => {
  if (
    bytes(doc.anonymisedText) > CV_MAX_SAVED_TEXT_BYTES ||
    bytes(JSON.stringify(doc)) > CV_MAX_DOC_BYTES
  ) {
    throw cvError('text-too-long');
  }
};

const readOrNull = (value: unknown): SavedCvRead | null => {
  const read = value as Partial<SavedCvRead> | null | undefined;
  const data = parseStoredCvReadData(read?.data);
  return data && isAiDepth(read?.depth) && typeof read?.readAt === 'string'
    ? { data, depth: read.depth, readAt: read.readAt }
    : null;
};

const toStored = (data: Partial<StoredSavedCv>): StoredSavedCv => ({
  name: typeof data.name === 'string' ? data.name : '',
  anonymisedText: typeof data.anonymisedText === 'string' ? data.anonymisedText : '',
  wordCount: typeof data.wordCount === 'number' ? data.wordCount : 0,
  employerMode: (EMPLOYER_MODES as readonly unknown[]).includes(data.employerMode)
    ? (data.employerMode as EmployerMode)
    : 'keep',
  employerMap:
    typeof data.employerMap === 'object' && data.employerMap !== null ? data.employerMap : {},
  inUse: data.inUse === true,
  read: readOrNull(data.read),
  createdAt: typeof data.createdAt === 'string' ? data.createdAt : '',
  updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : ''
});

/** The page's copy, without the employer map. */
const toSavedCv = (id: string, stored: StoredSavedCv): SavedCv => ({
  id,
  name: stored.name,
  anonymisedText: stored.anonymisedText,
  wordCount: stored.wordCount,
  employerMode: stored.employerMode,
  inUse: stored.inUse,
  read: stored.read,
  createdAt: stored.createdAt,
  updatedAt: stored.updatedAt
});

type Entry = { id: string; ref: DocumentReference; stored: StoredSavedCv };

// newest first; the id breaks a tie so the order never flickers
const newestFirst = (a: Entry, b: Entry): number =>
  b.stored.createdAt.localeCompare(a.stored.createdAt) || b.id.localeCompare(a.id);

const entriesOf = (docs: { id: string; ref: DocumentReference; data: () => unknown }[]): Entry[] =>
  docs
    .map((doc) => ({
      id: doc.id,
      ref: doc.ref,
      stored: toStored(doc.data() as Partial<StoredSavedCv>)
    }))
    .sort(newestFirst);

/** How many CVs the user has saved: the upload's early check against the limit. */
export const countSavedCvs = async (
  uid: string,
  { db = useAdminFirestore() }: Store = {}
): Promise<number> => {
  const snapshot = await savedCvsRef(db, uid).count().get();
  return snapshot.data().count;
};

/** The user's saved CVs, newest first, without employer maps. */
export const listSavedCvs = async (
  uid: string,
  { db = useAdminFirestore() }: Store = {}
): Promise<SavedCv[]> => {
  const snapshot = await savedCvsRef(db, uid).get();
  return entriesOf(snapshot.docs).map((entry) => toSavedCv(entry.id, entry.stored));
};

/** One saved CV with its employer map, for the AI read, or a 404. */
export const getSavedCvForServer = async (
  uid: string,
  cvId: string,
  { db = useAdminFirestore() }: Store = {}
): Promise<SavedCvForServer> => {
  const snapshot = await savedCvsRef(db, uid).doc(cvId).get();
  if (!snapshot.exists) {
    throw cvError('cv-not-found');
  }
  const stored = toStored(snapshot.data() as Partial<StoredSavedCv>);
  return { ...toSavedCv(cvId, stored), employerMap: stored.employerMap };
};

export type SaveSavedCvInput = {
  name: string;
  anonymisedText: string;
  employerMode: EmployerMode;
  employerMap: EmployerMap;
  /** Whether it becomes the CV in use; ignored for the first CV, which always is. */
  inUse?: boolean;
};

/**
 * Save a new CV, in one transaction: refuses an 11th (409), makes the first CV the one in use
 * whatever was asked, and takes "in use" off the old one when the new one has it.
 */
export const saveSavedCv = async (
  uid: string,
  input: SaveSavedCvInput,
  { db = useAdminFirestore(), now = Date.now() }: Clock = {}
): Promise<SavedCv> => {
  const at = new Date(now).toISOString();
  const draft: StoredSavedCv = {
    name: input.name,
    anonymisedText: input.anonymisedText,
    wordCount: countCvWords(input.anonymisedText),
    employerMode: input.employerMode,
    employerMap: input.employerMap,
    inUse: true,
    read: null,
    createdAt: at,
    updatedAt: at
  };
  assertSavedCvFitsFirestoreLimit(draft);
  const collection = savedCvsRef(db, uid);
  return db.runTransaction(async (transaction) => {
    const account = await transaction.get(accountRef(db, uid));
    if (!account.exists) {
      throw createError({ statusCode: 404, statusMessage: 'Account not found.' });
    }
    const existing = entriesOf((await transaction.get(collection)).docs);
    if (existing.length >= CV_MAX_SAVED) {
      throw cvError('cv-limit-reached');
    }
    const stored = { ...draft, inUse: existing.length === 0 ? true : (input.inUse ?? true) };
    if (stored.inUse) {
      for (const entry of existing.filter((item) => item.stored.inUse)) {
        transaction.update(entry.ref, { inUse: false, updatedAt: at });
      }
    }
    const ref = collection.doc();
    transaction.create(ref, stored);
    return toSavedCv(ref.id, stored);
  });
};

/**
 * `PATCH /api/account/cv/[id]`'s body, checked: a new name, `inUse: true`, or both. "In use" can
 * only be moved to another CV, never switched off, so one CV is always in use. 400 otherwise.
 */
export const parseCvUpdateRequest = (body: unknown): CvUpdateRequest => {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw createError({ statusCode: 400, statusMessage: 'Nothing to update.' });
  }
  const input = body as Record<string, unknown>;
  const keys = Object.keys(input);
  if (keys.length === 0 || keys.some((key) => key !== 'name' && key !== 'inUse')) {
    throw createError({ statusCode: 400, statusMessage: 'Nothing to update.' });
  }
  if ('inUse' in input && input.inUse !== true) {
    throw createError({ statusCode: 400, statusMessage: 'Nothing to update.' });
  }
  const update: CvUpdateRequest = 'inUse' in input ? { inUse: true } : {};
  if ('name' in input) {
    const name = normalizeSavedCvName(input.name);
    if (!name) {
      throw cvError('invalid-cv-name');
    }
    update.name = name;
  }
  return update;
};

/**
 * Rename a saved CV or make it the one in use, in one transaction that takes "in use" off any
 * other. Returns the CV and the whole list after the change, or a 404.
 */
export const updateSavedCv = async (
  uid: string,
  cvId: string,
  update: CvUpdateRequest,
  { db = useAdminFirestore(), now = Date.now() }: Clock = {}
): Promise<{ cv: SavedCv; cvs: SavedCv[] }> => {
  const at = new Date(now).toISOString();
  const collection = savedCvsRef(db, uid);
  return db.runTransaction(async (transaction) => {
    const entries = entriesOf((await transaction.get(collection)).docs);
    const target = entries.find((entry) => entry.id === cvId);
    if (!target) {
      throw cvError('cv-not-found');
    }
    const changes: Partial<StoredSavedCv> = { updatedAt: at };
    if (update.name !== undefined) {
      changes.name = update.name;
    }
    if (update.inUse) {
      changes.inUse = true;
      for (const entry of entries.filter((item) => item.stored.inUse && item.id !== cvId)) {
        transaction.update(entry.ref, { inUse: false, updatedAt: at });
        entry.stored = { ...entry.stored, inUse: false, updatedAt: at };
      }
    }
    transaction.update(target.ref, changes);
    target.stored = { ...target.stored, ...changes };
    return {
      cv: toSavedCv(target.id, target.stored),
      cvs: entries.map((entry) => toSavedCv(entry.id, entry.stored))
    };
  });
};

/**
 * Delete a saved CV and its AI read, in one transaction. When it was the CV in use, the newest
 * remaining one takes over. The free-read marker on the account stays: a deleted read is not
 * given back. Returns the id now in use (null when none are left), or a 404.
 */
export const deleteSavedCv = async (
  uid: string,
  cvId: string,
  { db = useAdminFirestore(), now = Date.now() }: Clock = {}
): Promise<{ deleted: true; inUseId: string | null }> => {
  const at = new Date(now).toISOString();
  const collection = savedCvsRef(db, uid);
  return db.runTransaction(async (transaction) => {
    const entries = entriesOf((await transaction.get(collection)).docs);
    const target = entries.find((entry) => entry.id === cvId);
    if (!target) {
      throw cvError('cv-not-found');
    }
    const remaining = entries.filter((entry) => entry.id !== cvId);
    let inUse = remaining.find((entry) => entry.stored.inUse) ?? null;
    if (!inUse && remaining[0]) {
      inUse = remaining[0];
      transaction.update(inUse.ref, { inUse: true, updatedAt: at });
    }
    transaction.delete(target.ref);
    return { deleted: true, inUseId: inUse?.id ?? null };
  });
};

/**
 * After a successful AI read: mark the account's free read used and keep the result on the CV, in
 * one transaction, so the free read is never spent without the result being saved. False when
 * there's no account or the free read was already used; a 404 when the CV was deleted meanwhile.
 * With `makeDefault`, the read's depth becomes the account's default in the same write.
 */
export const claimFreeCvReadAndSaveResult = async (
  uid: string,
  cvId: string,
  read: SavedCvRead,
  {
    db = useAdminFirestore(),
    email,
    makeDefault = false
  }: Store & { email?: string | null; makeDefault?: boolean } = {}
): Promise<boolean> => {
  const account = accountRef(db, uid);
  const cvRef = savedCvsRef(db, uid).doc(cvId);
  // the once-per-email record (openspec credits): checked and set in the same transaction
  const claimRef = email ? emailClaimRef(db, email) : null;
  return db.runTransaction(async (transaction) => {
    const [accountSnapshot, cvSnapshot, claimSnapshot] = await Promise.all([
      transaction.get(account),
      transaction.get(cvRef),
      claimRef ? transaction.get(claimRef) : Promise.resolve(null)
    ]);
    if (
      !accountSnapshot.exists ||
      typeof accountSnapshot.data()?.freeCvReadUsedAt === 'string' ||
      claimOf(claimSnapshot?.data()).freeCvReadUsed
    ) {
      return false;
    }
    if (!cvSnapshot.exists) {
      throw cvError('cv-not-found');
    }
    const stored = toStored(cvSnapshot.data() as Partial<StoredSavedCv>);
    assertSavedCvFitsFirestoreLimit({ ...stored, read, updatedAt: read.readAt });
    transaction.update(account, {
      freeCvReadUsedAt: read.readAt,
      freeCvReadDepth: read.depth,
      ...(makeDefault ? { defaultAiDepth: read.depth } : {}),
      updatedAt: read.readAt
    });
    transaction.update(cvRef, { read, updatedAt: read.readAt });
    if (claimRef) {
      transaction.set(
        claimRef,
        { freeCvReadUsed: true, freeCvReadUsedAt: read.readAt },
        { merge: true }
      );
    }
    return true;
  });
};

/**
 * After a successful paid AI read (spend-credits design §2): spend the credits and keep the result
 * on the CV in one transaction, every read first, so credits are never taken without the read
 * being saved, or the reverse. The balance is checked again here: when it can no longer cover the
 * cost (a refund while the AI ran), nothing is saved or taken and it's a 402. `spendId` is made
 * once before the transaction, so a retried transaction finds its own spend and adds nothing.
 * Returns the balance after the spend and what it drew from free and bought credits.
 */
export const spendCreditsAndSaveCvRead = async (
  uid: string,
  cvId: string,
  read: SavedCvRead,
  {
    cost,
    spendId,
    makeDefault = false,
    db = useAdminFirestore()
  }: Store & { cost: number; spendId: string; makeDefault?: boolean }
): Promise<CreditSpendResult> => {
  const refs = creditSpendRefs(db, uid, spendId);
  const cvRef = savedCvsRef(db, uid).doc(cvId);
  return db.runTransaction(async (transaction) => {
    const [account, ledger, cvSnapshot, spendSnapshot] = await Promise.all([
      transaction.get(refs.account),
      transaction.get(refs.ledger),
      transaction.get(cvRef),
      transaction.get(refs.spend)
    ]);
    if (!account.exists) {
      throw createError({ statusCode: 404, statusMessage: 'Account not found.' });
    }
    if (spendSnapshot.exists) {
      return {
        balanceAfter: balanceOf(account.data()),
        income: storedSpendIncome(spendSnapshot, ledger)
      };
    }
    if (!cvSnapshot.exists) {
      throw cvError('cv-not-found');
    }
    const stored = toStored(cvSnapshot.data() as Partial<StoredSavedCv>);
    assertSavedCvFitsFirestoreLimit({ ...stored, read, updatedAt: read.readAt });
    const spent = writeCreditSpend(
      transaction,
      refs,
      { account, ledger },
      {
        toolId: 'cv_reread',
        depth: read.depth,
        cost,
        targetId: cvId,
        targetName: stored.name,
        at: read.readAt
      },
      makeDefault ? { defaultAiDepth: read.depth } : {}
    );
    if (spent === null) {
      throw cvError('insufficient-credits');
    }
    transaction.update(cvRef, { read, updatedAt: read.readAt });
    return spent;
  });
};
