import { type App, cert, getApps, initializeApp, type ServiceAccount } from 'firebase-admin/app';
import { type Firestore, getFirestore, type Query } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import type { H3Event } from 'h3';

/**
 * The emulator project to use, or null outside emulator mode (openspec
 * local-dev-firestore-emulator, design D2). Only in dev, and only once `pnpm dev`
 * (scripts/dev-emulated.ts) has set FIRESTORE_EMULATOR_HOST: the app then runs without credentials under the emulator's
 * `demo-` project, so the production service account that `.env` still loads is never used.
 */
export const emulatorProjectId = (env: NodeJS.ProcessEnv, isDev: boolean): string | null =>
  isDev && env.FIRESTORE_EMULATOR_HOST
    ? env.GCLOUD_PROJECT || env.FIREBASE_PROJECT_ID || null
    : null;

export const useAdminApp = (): App => {
  const apps = getApps();
  // If VueFire already initialized the app via nuxt.config.ts, just use it!
  if (apps.length > 0) {
    return apps[0]!;
  }

  const emulatorProject = emulatorProjectId(process.env, import.meta.dev === true);
  if (emulatorProject) {
    return initializeApp({ projectId: emulatorProject });
  }

  let serviceAccount: ServiceAccount | undefined;
  const b64Env = process.env.FIREBASE_SERVICE_ACCOUNT_BASE64;

  if (b64Env) {
    try {
      const decoded = Buffer.from(b64Env, 'base64').toString('utf-8');
      serviceAccount = JSON.parse(decoded);
    } catch (e) {
      throw createError({
        statusCode: 500,
        statusMessage: 'Server configuration error: Invalid Firebase credentials.',
        cause: e
      });
    }
  }

  return initializeApp(serviceAccount ? { credential: cert(serviceAccount) } : undefined);
};

export const useAdminFirestore = (): Firestore => {
  return getFirestore(useAdminApp());
};

// One check per request: admin-guard and then the handler both call verifyAdmin, and each check
// is a round trip to Firebase Auth. Keyed on the event, so it ends with the request.
const adminChecks = new WeakMap<H3Event, Promise<{ uid: string }>>();

/** 401/403 unless the request carries an admin's ID token or session cookie; returns the admin's uid. */
export const verifyAdmin = (event: H3Event): Promise<{ uid: string }> => {
  let check = adminChecks.get(event);
  if (!check) {
    check = checkAdmin(event);
    adminChecks.set(event, check);
  }
  return check;
};

const checkAdmin = async (event: H3Event): Promise<{ uid: string }> => {
  const auth = getAuth(useAdminApp());
  let decodedToken = null;

  // 1. Check for the fresh Authorization Bearer token first (Client-side fetches)
  const authHeader = getHeader(event, 'Authorization');
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const idToken = authHeader.split('Bearer ')[1] || '';
    try {
      decodedToken = await auth.verifyIdToken(idToken);
    } catch {
      // Intentional diagnostic log: no server-side logging utility exists yet for this path.
      // eslint-disable-next-line no-console
      console.warn('ID Token invalid, falling back to cookie check...');
    }
  }

  // 2. SSR Fallback: Check the __session cookie (Server-side fetches)
  if (!decodedToken) {
    const sessionCookie = getCookie(event, '__session');
    if (!sessionCookie) {
      throw createError({
        statusCode: 401,
        statusMessage: 'Unauthorized: No session cookie or token'
      });
    }

    try {
      decodedToken = await auth.verifySessionCookie(sessionCookie, true);
    } catch (error) {
      const message = (error as Error).message;

      throw createError({
        statusCode: 401,
        statusMessage: message ?? 'Unauthorized: Invalid session'
      });
    }
  }

  // 3. Verify the admin custom claim
  if (decodedToken.admin !== true) {
    throw createError({
      statusCode: 403,
      statusMessage: 'Forbidden: Admin access required'
    });
  }
  return { uid: decodedToken.uid };
};

export const batchDelete = async (
  collectionName: string,
  filters: Record<string, unknown>
): Promise<number> => {
  const db = useAdminFirestore();
  let query: Query = db.collection(collectionName);

  for (const [key, value] of Object.entries(filters)) {
    query = query.where(key, '==', value);
  }

  const snapshot = await query.get();
  if (snapshot.empty) {
    return 0;
  }

  let count = 0;
  const docs = snapshot.docs;

  for (let i = 0; i < docs.length; i += 500) {
    const chunk = docs.slice(i, i + 500);
    const batch = db.batch();
    chunk.forEach((doc) => batch.delete(doc.ref));
    await batch.commit();
    count += chunk.length;
  }

  return count;
};

type SeedableDocument = {
  objectID?: string;
  updatedAt?: string | number | Date;
  [key: string]: unknown;
};

export const batchSeed = async (
  collectionName: string,
  data: SeedableDocument[]
): Promise<number> => {
  const db = useAdminFirestore();
  let count = 0;

  for (let i = 0; i < data.length; i += 500) {
    const chunk = data.slice(i, i + 500);
    const batch = db.batch();

    chunk.forEach((item) => {
      const { objectID, ...rest } = item;
      const docRef = objectID
        ? db.collection(collectionName).doc(objectID)
        : db.collection(collectionName).doc();

      if (rest.updatedAt) {
        rest.updatedAt = new Date(rest.updatedAt);
      }

      batch.set(docRef, rest);
    });

    await batch.commit();
    count += chunk.length;
  }

  return count;
};
