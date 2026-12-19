// POST /api/account/cv/upload (openspec cv-upload, saved-cvs): reads an uploaded Word or PDF CV in
// memory, removes contact details, proposes the top-of-CV name and finds employer names for the
// user to check. The file is never stored: its bytes are zeroed before the response, and the text
// goes back to the page only, until the user chooses to save the anonymised version. Page breaks
// stay in the text so the confirm step can still use them. A user with 10 saved CVs is refused
// before the file is read.
import {
  CV_MAX_BODY_BYTES,
  CV_MAX_FILE_BYTES,
  CV_MAX_SAVED,
  hasEnoughCvText
} from '../../../../shared/utils/cvUpload';
import type { CvUploadPreview } from '../../../../shared/utils/cvUpload';
import {
  defineConsumerHandler,
  limitConsumerByIp,
  limitConsumerByUser,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../../utils/consumer/account';
import { detectEmployers } from '../../../utils/cv/employers';
import { cvError } from '../../../utils/cv/errors';
import { readCvFile } from '../../../utils/cv/extractText';
import { countSavedCvs } from '../../../utils/cv/saved';
import { proposeCandidateName, stripContactDetails } from '../../../utils/cv/stripPersonalDetails';

export default defineConsumerHandler(async (event): Promise<CvUploadPreview> => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'cvUpload');
  const { uid } = await requireConsumer(event);
  await limitConsumerByUser(event, uid, 'cvUpload');
  // no point reading a CV that couldn't be saved; POST /api/account/cv checks again, atomically
  if ((await countSavedCvs(uid)) >= CV_MAX_SAVED) {
    throw cvError('cv-limit-reached');
  }

  // refuse an oversized body before reading it (Vercel stops anything over 4.5 MB itself)
  if (Number(getRequestHeader(event, 'content-length')) > CV_MAX_BODY_BYTES) {
    throw cvError('file-too-large');
  }
  const parts = (await readMultipartFormData(event)) ?? [];
  try {
    const file = parts.find((part) => part.name === 'file');
    if (!file || file.data.byteLength === 0) {
      throw cvError('unsupported-file-type');
    }
    if (file.data.byteLength > CV_MAX_FILE_BYTES) {
      throw cvError('file-too-large');
    }
    const { text, pageCount } = await readCvFile(file.data);
    const strippedText = stripContactDetails(text);
    // confirm checks the stripped text, so a file that is almost all contact details stops here
    if (!hasEnoughCvText(strippedText)) {
      throw cvError('no-extractable-text');
    }
    return {
      strippedText,
      proposedName: proposeCandidateName(text),
      detectedEmployers: detectEmployers(strippedText).employers,
      pageCount
    };
  } finally {
    // readCvFile zeroes the file; this covers any other part and the early refusals
    for (const part of parts) {
      part.data.fill(0);
    }
  }
});
