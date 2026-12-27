// POST /api/account/cv/transfer-factors (openspec cv-confirm-form): the real transfer factors
// (`getTransferFactorForSocs`, 0.1–0.5) from each of the profile's other SOC codes to the current
// one, for the live experience band preview. Only a preview: saving works the band out again.
import {
  TRANSFER_FACTORS_MAX_SOCS,
  type TransferFactorsResponse
} from '../../../../shared/utils/cvConfirm';
import { isAnySocCode } from '../../../../shared/utils/consumerAccount';
import {
  defineConsumerHandler,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../../utils/consumer/account';
import { cvError } from '../../../utils/cv/errors';
import { transferFactorsFor } from '../../../utils/cv/versions';

export default defineConsumerHandler(async (event): Promise<TransferFactorsResponse> => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'cvTransferFactors');
  await requireConsumer(event);

  const body: unknown = await readBody(event).catch(() => null);
  const { currentSoc, otherSocs } = (body ?? {}) as { currentSoc?: unknown; otherSocs?: unknown };
  if (
    !isAnySocCode(currentSoc) ||
    !Array.isArray(otherSocs) ||
    otherSocs.length > TRANSFER_FACTORS_MAX_SOCS ||
    !otherSocs.every((soc) => isAnySocCode(soc))
  ) {
    throw cvError('invalid-soc-code');
  }
  return transferFactorsFor(currentSoc, otherSocs);
});
