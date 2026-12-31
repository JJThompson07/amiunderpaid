// The CV upload's calls (openspec cv-upload, cv-ai-reading, saved-cvs): send a Word or PDF CV to be
// read and stripped, confirm the name and employer choice, then, once the CV is saved, have it read
// by AI. The file is never stored; the anonymised CV is saved only when the user chooses to (see
// useSavedCvs), and a read's result is kept with the CV it read. Reactive user state comes from
// useCurrentUser() (CODE_STANDARDS §3); useFirebaseAuth() is only used to wait for it.
import { useCurrentUser, useFirebaseAuth } from 'vuefire';
import { cvErrorCount, cvErrorKey, cvErrorParams, cvErrorReason } from '~/helpers/cvErrorMessage';
import { freshIdToken } from '~/helpers/idToken';
import type { CvReadRequest, CvReadResponse } from '~~/shared/utils/cvRead';
import { validateCvFileClient } from '~~/shared/utils/cvUpload';
import type {
  CvConfirmRequest,
  CvConfirmResponse,
  CvUploadPreview
} from '~~/shared/utils/cvUpload';

export type CvUploadApi = {
  uploadCv: (file: File) => Promise<CvUploadPreview>;
  confirmCv: (request: CvConfirmRequest) => Promise<CvConfirmResponse>;
  /**
   * The AI read of a saved CV. Its result is kept on that CV in useSavedCvs too; a paid read
   * refreshes the credits, and "Make this my default" updates the profile's default depth.
   */
  readCv: (request: CvReadRequest) => Promise<CvReadResponse>;
  errorMessage: (error: unknown) => string;
};

export const useCvUpload = (): CvUploadApi => {
  const auth = useFirebaseAuth();
  const user = useCurrentUser();
  const { t } = useI18n();
  const { applyReadResult } = useSavedCvs();
  const { profile } = useConsumerAccount();
  const { costFor, loadCredits, setBalance } = useConsumerCredits();
  // the header pill, the panel and History follow the balance (spend-credits); a failed refresh
  // leaves the old figure, and the server checks the balance itself anyway
  const refreshCredits = (): void => {
    loadCredits(true).catch(() => undefined);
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
    let read: CvReadResponse;
    try {
      read = await $fetch<CvReadResponse>('/api/account/cv/read', {
        method: 'POST',
        // the price the panel showed: a higher one is refused before anything is charged
        body: { expectedCost: costFor('cv_reread', request.depth), ...request },
        headers: { Authorization: `Bearer ${await token()}` }
      });
    } catch (error) {
      const reason = cvErrorReason(error);
      // short of credits: show the real balance so the panel offers Top up; a new price: show it
      if (reason === 'insufficient-credits' || reason === 'price-changed') {
        refreshCredits();
      }
      throw error;
    }
    applyReadResult(read);
    if (request.makeDefault && profile.value) {
      profile.value.defaultAiDepth = request.depth;
    }
    if (read.creditsBalance !== undefined) {
      // the pill and the panel show the new balance at once; the reload brings History
      setBalance(read.creditsBalance);
      refreshCredits();
    }
    return read;
  };

  /** A translated message for any upload, confirm or read error. */
  const errorMessage = (error: unknown): string =>
    t(cvErrorKey(error), cvErrorParams(error), cvErrorCount(error));

  return { uploadCv, confirmCv, readCv, errorMessage };
};
