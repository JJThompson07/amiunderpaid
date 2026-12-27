import { beforeEach, describe, expect, it, vi } from 'vitest';

const config = { public: { consumerAccountsEnabled: true, usAccountsEnabled: true } };
vi.stubGlobal('useRuntimeConfig', () => config);
vi.stubGlobal('useI18n', () => ({
  t: (key: string, params: Record<string, unknown>): string => `${key} ${JSON.stringify(params)}`
}));

const { useSocLabel } = await import('../useSocLabel');

describe('useSocLabel', () => {
  beforeEach(() => {
    config.public.usAccountsEnabled = true;
  });

  it('names the country of a code while US accounts are on', () => {
    const label = useSocLabel();
    expect(label('2134')).toBe('account.profile.matched-role.soc-uk {"code":"2134"}');
    expect(label('15-1252')).toBe('account.profile.matched-role.soc-us {"code":"15-1252"}');
  });

  it('shows the plain label while US accounts are off', () => {
    config.public.usAccountsEnabled = false;
    expect(useSocLabel()('2134')).toBe('account.profile.matched-role.soc {"code":"2134"}');
  });
});
