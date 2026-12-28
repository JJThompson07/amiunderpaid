import { describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';

// The ESCO credit (openspec skills-data-import) waits for the logged-in consumer section: no page
// shows ESCO-derived data before it, and its wording is signed off with the section's.
let enabled: unknown = false;
// US accounts (openspec us-accounts-profile) need both switches
let usEnabled: unknown = false;
vi.stubGlobal('useRuntimeConfig', () => ({
  public: { consumerAccountsEnabled: enabled, usAccountsEnabled: usEnabled }
}));
vi.stubGlobal('useI18n', () => ({ t: (key: string): string => key }));
vi.stubGlobal('useSeoMeta', () => undefined);

const dataSources = (await import('../data-sources.vue')).default;

const render = (): ReturnType<typeof mount> =>
  mount(dataSources, {
    global: {
      mocks: { $t: (key: string): string => key },
      stubs: { SectionSharedBackdrop: true, AmIBenchmarkMyRoleCta: true }
    }
  });

describe('data sources', () => {
  it('shows no ESCO card or licence line while the switch is off', () => {
    enabled = false;
    const wrapper = render();
    expect(wrapper.find('#esco').exists()).toBe(false);
    expect(wrapper.html()).not.toContain('data-sources.licence.esco');
    // the other sources are unaffected
    expect(wrapper.find('#ashe').exists()).toBe(true);
    expect(wrapper.find('[data-testid="data-source-ashe-modified"]').exists()).toBe(false);
  });

  it('credits ESCO, says it was modified and links to it once the switch is on', () => {
    enabled = true;
    const wrapper = render();
    const card = wrapper.get('#esco');
    expect(card.text()).toContain('data-sources.sources.esco.attribution');
    expect(card.get('[data-testid="data-source-esco-modified"]').text()).toBe(
      'data-sources.sources.esco.modified'
    );
    expect(card.get('a').attributes('href')).toBe('https://esco.ec.europa.eu/');
    expect(wrapper.get('[data-testid="data-sources-licence"]').text()).toContain(
      'data-sources.licence.esco'
    );
  });

  it('credits the US living-costs sources whatever the switches (openspec us-take-home-living)', () => {
    // US salary pages' Living costs link to these for every visitor, so they never wait on a switch
    enabled = false;
    usEnabled = false;
    const wrapper = render();
    const links: Record<string, string> = {
      'census-acs': 'https://www.census.gov/programs-surveys/acs',
      'bls-cpi': 'https://www.bls.gov/cpi/',
      'us-tax-rates': 'https://www.irs.gov/'
    };
    for (const [id, href] of Object.entries(links)) {
      const card = wrapper.get(`#${id}`);
      expect(card.text()).toContain(`data-sources.sources.${id}.attribution`);
      expect(card.get('a').attributes('href')).toBe(href);
    }
  });

  it('credits the ECB only while US accounts are on, both switches together', () => {
    enabled = true;
    usEnabled = false;
    expect(render().find('#ecb-fx').exists()).toBe(false);
    enabled = false;
    usEnabled = true;
    expect(render().find('#ecb-fx').exists()).toBe(false);
    enabled = true;
    const card = render().get('#ecb-fx');
    expect(card.text()).toContain('data-sources.sources.ecb-fx.attribution');
    expect(card.get('[data-testid="data-source-ecb-fx-modified"]').text()).toBe(
      'data-sources.sources.ecb-fx.modified'
    );
    expect(card.get('a').attributes('href')).toBe('https://data.ecb.europa.eu/');
    usEnabled = false;
  });

  it('credits O*NET and ESCO for the US skills only while US accounts are on (openspec us-cv-skills)', () => {
    enabled = true;
    usEnabled = false;
    expect(render().find('#onet-crosswalk').exists()).toBe(false);
    expect(render().find('[data-testid="data-sources-onet"]').exists()).toBe(false);
    enabled = false;
    usEnabled = true;
    expect(render().find('#onet-crosswalk').exists()).toBe(false);
    enabled = true;
    const page = render();
    const card = page.get('#onet-crosswalk');
    expect(card.text()).toContain('data-sources.sources.onet-crosswalk.attribution');
    expect(card.get('[data-testid="data-source-onet-crosswalk-modified"]').text()).toBe(
      'data-sources.sources.onet-crosswalk.modified'
    );
    expect(card.get('a').attributes('href')).toBe('https://www.onetcenter.org/crosswalks.html');
    const licence = page.get('[data-testid="data-sources-onet"]');
    expect(licence.text()).toContain('data-sources.licence.onet');
    expect(licence.get('a').attributes('href')).toBe(
      'https://creativecommons.org/licenses/by/4.0/'
    );
    usEnabled = false;
  });
});
