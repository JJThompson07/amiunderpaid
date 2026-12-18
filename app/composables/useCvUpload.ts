// The CV upload's calls (openspec cv-upload, cv-ai-reading): send a Word or PDF CV to be read and
// stripped, confirm the name and employer choice, then have it read by AI. Nothing from the CV is
// saved on the server. Reactive user state comes from useCurrentUser() (CODE_STANDARDS §3);
// useFirebaseAuth() is only used to wait for it.
import type { ComputedRef } from 'vue';
import { useCurrentUser, useFirebaseAuth } from 'vuefire';
import { freshIdToken } from '~/helpers/idToken';
import type { CvReadRequest, CvReadResponse } from '~~/shared/utils/cvRead';
import { isCvErrorReason, validateCvFileClient } from '~~/shared/utils/cvUpload';
import type {
  CvConfirmRequest,
  CvConfirmResponse,
  CvUploadPreview
} from '~~/shared/utils/cvUpload';

const HTTP_ERRORS: Record<number, string> = {
  400: 'account.cv.errors.invalid',
  401: 'account.consumer.errors.signed-out',
  409: 'account.cv.errors.read-in-progress',
  // Vercel answers an over-limit body itself, with no reason attached
  413: 'account.cv.errors.file-too-large',
  429: 'account.consumer.errors.rate-limited',
  503: 'account.consumer.errors.unavailable'
};

const httpStatus = (error: unknown): number | undefined => {
  const fetchError = error as { statusCode?: number; response?: { status?: number } } | null;
  return fetchError?.response?.status ?? fetchError?.statusCode;
};

// the reason an h3 error carries (createError({ data: { reason } })), or one thrown here
const errorReason = (error: unknown): string | undefined => {
  const value = error as { reason?: unknown; data?: { data?: { reason?: unknown } } } | null;
  const reason = value?.reason ?? value?.data?.data?.reason;
  return typeof reason === 'string' ? reason : undefined;
};

export type CvUploadApi = {
  uploadCv: (file: File) => Promise<CvUploadPreview>;
  confirmCv: (request: CvConfirmRequest) => Promise<CvConfirmResponse>;
  /** The AI read. The result is also kept as `cvDraft` for the confirm form (3a). */
  readCv: (request: CvReadRequest) => Promise<CvReadResponse>;
  /** The last AI read, in this tab's memory only, and only for the user who made it. */
  cvDraft: ComputedRef<CvReadResponse | null>;
  clearCvDraft: () => void;
  errorMessage: (error: unknown) => string;
};

export const useCvUpload = (): CvUploadApi => {
  const auth = useFirebaseAuth();
  const user = useCurrentUser();
  const { t } = useI18n();
  // held per user, so a different sign-in in the same tab never sees someone else's CV
  const draft = useState<{ uid: string; read: CvReadResponse } | null>(
    'consumer-cv-read-draft',
    () => null
  );
  const cvDraft = computed(() =>
    draft.value && draft.value.uid === user.value?.uid ? draft.value.read : null
  );
  const clearCvDraft = (): void => {
    draft.value = null;
  };

  const token = async (): Promise<string> => {
    await auth?.authStateReady();
    if (!user.value) {
      throw Object.assign(new Error('signed out'), { statusCode: 401 });
    }
    return freshIdToken(user.value);
  };

  /** Check the file in the browser first, then send it to be read. */
  const uploadCv = async (file: File): Promise<CvUploadPreview> => {
    const problem = validateCvFileClient(file);
    if (problem) {
      throw Object.assign(new Error(problem), { reason: problem });
    }
    const body = new FormData();
    body.append('file', file);
    return $fetch<CvUploadPreview>('/api/account/cv/upload', {
      method: 'POST',
      body,
      headers: { Authorization: `Bearer ${await token()}` }
    });
  };

  const confirmCv = async (request: CvConfirmRequest): Promise<CvConfirmResponse> =>
    $fetch<CvConfirmResponse>('/api/account/cv/confirm', {
      method: 'POST',
      body: request,
      headers: { Authorization: `Bearer ${await token()}` }
    });

  const readCv = async (request: CvReadRequest): Promise<CvReadResponse> => {
    const idToken = await token();
    const uid = user.value?.uid ?? '';
    const read = await $fetch<CvReadResponse>('/api/account/cv/read', {
      method: 'POST',
      body: request,
      headers: { Authorization: `Bearer ${idToken}` }
    });
    draft.value = { uid, read };
    return read;
  };

  /** A translated message for any upload, confirm or read error. */
  const errorMessage = (error: unknown): string => {
    const reason = errorReason(error);
    if (isCvErrorReason(reason)) {
      return t(`account.cv.errors.${reason}`);
    }
    const status = httpStatus(error);
    return t((status && HTTP_ERRORS[status]) || 'account.consumer.errors.unexpected');
  };

  return { uploadCv, confirmCv, readCv, cvDraft, clearCvDraft, errorMessage };
};
