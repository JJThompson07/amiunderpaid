import { computed } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import type { AdvertComparison } from '../../../../../shared/utils/jobComparison';
import AmICardRole from '../Role.vue';

vi.stubGlobal('computed', computed);
vi.stubGlobal('useAnalytics', () => ({ trackViewRole: vi.fn() }));
vi.stubGlobal('useI18n', () => ({ t: (key: string): string => key }));
vi.stubGlobal('$t', (key: string): string => key);

const mountComponent = (props: Record<string, unknown>): ReturnType<typeof mount> =>
  mount(AmICardRole, {
    props: {
      title: 'Senior Engineer',
      company: 'Acme Corp',
      contract: 'permanent',
      schedule: 'full_time',
      location: 'London',
      salaryMin: 55000,
      salaryMax: 65000,
      currencySymbol: '£',
      ...props
    },
    global: {
      mocks: { $t: (key: string): string => key },
      components: {
        AmIChip: {
          props: ['bgColour', 'textColour', 'icon', 'textSize', 'compact'],
          template: '<div class="chip"><slot /></div>'
        },
        AmIButton: {
          template: '<button><slot /></button>'
        }
      }
    }
  });

describe('AmI/Card/Role', () => {
  it('shows a positive comparison chip when the role pays more than the user currently earns', () => {
    const wrapper = mountComponent({ userSalary: 50000, salaryMax: 60000 });

    expect(wrapper.find('header .chip').exists()).toBe(true);
    expect(wrapper.text()).toContain('20%');
    expect(wrapper.text()).toContain('card.role.amiunderpaid.compare.pay-rise');
  });

  it('shows a negative comparison chip when the role pays less than the user currently earns', () => {
    const wrapper = mountComponent({ userSalary: 50000, salaryMax: 40000 });

    expect(wrapper.find('header .chip').exists()).toBe(true);
    expect(wrapper.text()).toContain('-20%');
    expect(wrapper.text()).toContain('card.role.amiunderpaid.compare.pay-cut');
  });

  it('shows a no-change comparison chip when the role pays the same as the user currently earns', () => {
    const wrapper = mountComponent({ userSalary: 50000, salaryMax: 50000 });

    expect(wrapper.find('header .chip').exists()).toBe(true);
    expect(wrapper.text()).toContain('0%');
    expect(wrapper.text()).toContain('card.role.amiunderpaid.compare.no-change');
  });

  it('omits the comparison chip when no user salary is provided', () => {
    const wrapper = mountComponent({ userSalary: 0 });

    expect(wrapper.find('header .chip').exists()).toBe(false);
  });

  it('renders a company-initial avatar derived from the company prop', () => {
    const wrapper = mountComponent({ company: 'zephyr labs' });

    expect(wrapper.text()).toContain('Z');
  });

  it('renders the formatted salary range', () => {
    const wrapper = mountComponent({ salaryMin: 55000, salaryMax: 65000 });

    expect(wrapper.text()).toContain('55,000');
    expect(wrapper.text()).toContain('65,000');
  });

  it('renders a line-clamped description when provided', () => {
    const wrapper = mountComponent({ description: 'A great role building great things.' });

    const description = wrapper.find('p.line-clamp-3');
    expect(description.exists()).toBe(true);
    expect(description.text()).toBe('A great role building great things.');
  });

  it('omits the description paragraph when none is provided', () => {
    const wrapper = mountComponent({});

    expect(wrapper.find('p.line-clamp-3').exists()).toBe(false);
  });

  it('shows a lone figure on its own when the range has only one end', () => {
    const wrapper = mountComponent({ salaryMin: 0, salaryMax: 60000 });

    expect(wrapper.text()).toContain('£60,000');
    expect(wrapper.text()).not.toContain('£0 -');
  });

  describe('compared with the signed-in user', () => {
    const comparison: AdvertComparison = {
      placeKind: 'region',
      advertCountry: 'uk',
      homeCurrency: 'GBP',
      advertCurrency: 'GBP',
      regionGss: 'E12000002',
      regionName: 'North West',
      isMove: true,
      hourlyRate: null,
      takeHomeReason: null,
      advertPay: 65000,
      takeHomeDiffMonthly: 310,
      payDiffAnnual: 7000,
      afterRentDiffMonthly: -260,
      afterRentReason: null,
      typicalAnnual: null,
      typicalNational: false,
      typicalRegionName: null,
      typicalDiffAnnual: null,
      typicalReason: 'no_match'
    };

    it('replaces the chip and salary box with the band and three figures', () => {
      const wrapper = mountComponent({
        userSalary: 58000,
        comparison,
        description: 'Hidden beside the figures'
      });

      expect(wrapper.find('header .chip').exists()).toBe(false);
      expect(wrapper.find('.ami-role-range').exists()).toBe(false);
      expect(wrapper.text()).not.toContain('Hidden beside the figures');
      const band = wrapper.find('[data-testid="role-band"]');
      expect(band.classes()).toContain('bg-positive-50');
      expect(band.text()).toContain('+£310');
      expect(band.text()).toContain('£55,000 - £65,000');
      expect(wrapper.find('[data-testid="role-figure-pay"]').text()).toContain('+£7,000');
      const afterRent = wrapper.find('[data-testid="role-figure-after-rent"]');
      expect(afterRent.text()).toContain('\u2212£260');
      expect(afterRent.find('.text-negative-700').exists()).toBe(true);
      const typical = wrapper.find('[data-testid="role-figure-typical"]');
      expect(typical.text()).toContain('–');
      expect(typical.text()).toContain('card.role.compare.reason.no_match');
    });

    it('colours a take-home cut red and an even one neutral', () => {
      const cut = mountComponent({ comparison: { ...comparison, takeHomeDiffMonthly: -140 } });
      expect(cut.find('[data-testid="role-band"]').classes()).toContain('bg-negative-50');
      const even = mountComponent({ comparison: { ...comparison, takeHomeDiffMonthly: 0 } });
      expect(even.find('[data-testid="role-band"]').classes()).toContain('bg-slate-50');
    });

    it('shows "–" and why when there is no take-home figure, with no arrow (us-job-comparisons)', () => {
      const wrapper = mountComponent({
        comparison: {
          ...comparison,
          advertCountry: 'usa',
          advertCurrency: 'USD',
          takeHomeDiffMonthly: null,
          takeHomeReason: 'unplaced'
        }
      });
      const band = wrapper.find('[data-testid="role-band"]');
      expect(band.classes()).toContain('bg-slate-50');
      expect(band.find('svg').exists()).toBe(false);
      expect(band.text()).toContain('–');
      expect(wrapper.find('[data-testid="role-band-reason"]').text()).toBe(
        'card.role.compare.reason.unplaced_us'
      );
      expect(wrapper.find('[data-testid="role-hourly-note"]').exists()).toBe(false);
    });

    it('says an hourly advert is compared as full-time pay', () => {
      const wrapper = mountComponent({ comparison: { ...comparison, hourlyRate: 31.25 } });
      expect(wrapper.find('[data-testid="role-band"] svg').exists()).toBe(true);
      expect(wrapper.find('[data-testid="role-band-reason"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid="role-hourly-note"]').text()).toContain(
        'card.role.compare.hourly-note'
      );
    });

    it('keeps the signed-out card for an advert with no salary', () => {
      const wrapper = mountComponent({ comparison, salaryMin: 0, salaryMax: 0 });

      expect(wrapper.find('[data-testid="role-band"]').exists()).toBe(false);
      expect(wrapper.text()).toContain('card.role.not-provided');
    });
  });
});
