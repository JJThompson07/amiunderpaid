import { describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';

// The consumer-account passages are drafts until the switch goes on (openspec consumer-profile):
// they must never render on the live policy while it's off.
let enabled: unknown = false;
// US accounts (openspec us-accounts-profile) need both switches
let usEnabled: unknown = false;
// US sales tax on credits (openspec us-credits) needs all three
let taxEnabled: unknown = false;
vi.stubGlobal('useRuntimeConfig', () => ({
  public: {
    consumerAccountsEnabled: enabled,
    usAccountsEnabled: usEnabled,
    consumerCreditsTaxEnabled: taxEnabled
  }
}));
vi.stubGlobal('useI18n', () => ({ locale: { value: 'en-GB' }, t: (key: string): string => key }));
vi.stubGlobal('useSeoMeta', () => undefined);

const privacyPolicy = (await import('../privacy-policy.vue')).default;

const render = (): ReturnType<typeof mount> =>
  mount(privacyPolicy, {
    global: {
      mocks: { $t: (key: string): string => key },
      stubs: { 'i18n-t': { template: '<p><slot /></p>' } }
    }
  });

describe('privacy policy', () => {
  it('shows no consumer-account passage while the switch is off', () => {
    enabled = false;
    const wrapper = render();
    expect(wrapper.find('[data-testid="privacy-consumers"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="privacy-collection-intro"]').text()).toBe(
      'privacy-policy.collection.body.1'
    );
    expect(wrapper.html()).not.toContain('privacy-policy.consumers');
    // the AI CV read's processor is listed only with the switch on (cv-ai-reading)
    expect(wrapper.html()).not.toContain('processors.list.anthropic');
    expect(wrapper.html()).toContain('processors.list.upstash.name');
    // the storage paragraph is today's, without the Define Your Path choices (paths-web)
    expect(wrapper.find('[data-testid="privacy-cookies-4"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="privacy-cookies-4-accounts"]').exists()).toBe(false);
  });

  it('shows the consumer section and the accounts intro once it is on', () => {
    enabled = true;
    const wrapper = render();
    expect(wrapper.get('[data-testid="privacy-consumers"]').text()).toContain(
      'privacy-policy.consumers.body.3'
    );
    // the CV upload paragraph (cv-upload)
    expect(wrapper.get('[data-testid="privacy-consumers"]').text()).toContain(
      'privacy-policy.consumers.body.4'
    );
    // what a saved CV keeps, employer names included, and for how long (saved-cvs)
    expect(wrapper.get('[data-testid="privacy-consumers"]').text()).toContain(
      'privacy-policy.consumers.body.5'
    );
    // confirmed career profile versions (cv-confirm-form)
    expect(wrapper.get('[data-testid="privacy-consumers"]').text()).toContain(
      'privacy-policy.consumers.body.6'
    );
    // dated salary history and the reminder (dashboard-history)
    expect(wrapper.get('[data-testid="privacy-consumers"]').text()).toContain(
      'privacy-policy.consumers.body.7'
    );
    // reports, the report style, the name on PDFs and public links (report-framework)
    expect(wrapper.get('[data-testid="privacy-consumers"]').text()).toContain(
      'privacy-policy.consumers.body.9'
    );
    // where they live, take-home settings and an earlier salary (money-and-place)
    expect(wrapper.get('[data-testid="privacy-consumers"]').text()).toContain(
      'privacy-policy.consumers.body.10'
    );
    // their use on salary pages and job adverts, never sent to job sites (jobs-and-salary-pages)
    expect(wrapper.get('[data-testid="privacy-consumers"]').text()).toContain(
      'privacy-policy.consumers.body.11'
    );
    // Define Your Path unlocks and the chosen path, kept with the account (paths-unlock)
    expect(wrapper.get('[data-testid="privacy-consumers"]').text()).toContain(
      'privacy-policy.consumers.body.12'
    );
    expect(wrapper.get('[data-testid="privacy-collection-intro"]').text()).toBe(
      'privacy-policy.collection.body.1-accounts'
    );
    expect(wrapper.html()).toContain('privacy-policy.processors.list.anthropic.name');
    expect(wrapper.html()).toContain('privacy-policy.processors.list.anthropic.desc');
    // the storage paragraph lists the Define Your Path choices in place of today's (paths-web)
    expect(wrapper.get('[data-testid="privacy-cookies-4-accounts"]').text()).toBe(
      'privacy-policy.cookies.body.4-accounts'
    );
    expect(wrapper.find('[data-testid="privacy-cookies-4"]').exists()).toBe(false);
  });

  it('says Stripe asks for a billing address for sales tax only while all three switches are on', () => {
    const tax = (): boolean => render().find('[data-testid="privacy-consumers-us-tax"]').exists();
    enabled = true;
    usEnabled = true;
    taxEnabled = false;
    expect(tax()).toBe(false);
    taxEnabled = true;
    expect(tax()).toBe(true);
    expect(render().get('[data-testid="privacy-consumers-us-tax"]').text()).toBe(
      'privacy-policy.consumers.us.tax'
    );
    usEnabled = false;
    expect(tax()).toBe(false);
    usEnabled = true;
    enabled = false;
    expect(tax()).toBe(false);
    taxEnabled = false;
  });

  it('shows the US paragraphs only while US accounts are on, both switches together', () => {
    const us = (wrapper: ReturnType<typeof mount>): boolean[] =>
      [1, 2, 3, 4].map((n) => wrapper.find(`[data-testid="privacy-consumers-us-${n}"]`).exists());
    enabled = true;
    usEnabled = false;
    expect(us(render())).toEqual([false, false, false, false]);
    enabled = false;
    usEnabled = true;
    expect(us(render())).toEqual([false, false, false, false]);
    enabled = true;
    const wrapper = render();
    expect(us(wrapper)).toEqual([true, true, true, true]);
    // the US take-home settings, and that the US statistics sources receive no one's data
    // (openspec us-take-home-living)
    expect(wrapper.get('[data-testid="privacy-consumers-us-4"]').text()).toBe(
      'privacy-policy.consumers.us.4'
    );
    // the intro names both countries
    expect(wrapper.get('[data-testid="privacy-collection-intro"]').text()).toBe(
      'privacy-policy.collection.body.1-accounts-us'
    );
    expect(wrapper.get('[data-testid="privacy-consumers-us-1"]').text()).toContain(
      'privacy-policy.consumers.us.1'
    );
    // US salary pages and other-country adverts named (us-job-comparisons)
    expect(wrapper.get('[data-testid="privacy-consumers-11"]').text()).toBe(
      'privacy-policy.consumers.body.11-us'
    );
    usEnabled = false;
    expect(render().get('[data-testid="privacy-consumers-11"]').text()).toBe(
      'privacy-policy.consumers.body.11'
    );
  });
});
