import { socCountryOf } from '~~/shared/utils/consumerAccount';
import { usAccountsActive } from '~~/shared/utils/usAccounts';

/**
 * How a job group code is shown: "UK SOC 2134" or "US SOC 15-1252" while US accounts are on, so a
 * code always says whose job groups it's from, and plain "SOC 2134" while they're off, as before
 * (openspec us-accounts-profile). One rule for every place a code is shown.
 */
export const useSocLabel = (): ((code: string | null) => string) => {
  const { t } = useI18n();
  const usOn = usAccountsActive(useRuntimeConfig().public);
  return (code) =>
    usOn
      ? t(`account.profile.matched-role.${socCountryOf(code) === 'usa' ? 'soc-us' : 'soc-uk'}`, {
          code
        })
      : t('account.profile.matched-role.soc', { code });
};
