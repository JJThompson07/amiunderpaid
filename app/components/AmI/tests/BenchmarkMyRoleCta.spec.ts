import { describe, expect, it, vi } from 'vitest';
import { computed } from 'vue';
import { mount } from '@vue/test-utils';
import type { CtaPlacement } from '~~/shared/utils/crossBrand';
import BenchmarkMyRoleCta from '../BenchmarkMyRoleCta.vue';

vi.stubGlobal('computed', computed);

const mountCta = (props: {
  placement: CtaPlacement;
  variant?: 'inline' | 'panel';
}): ReturnType<typeof mount> =>
  mount(BenchmarkMyRoleCta, {
    props,
    global: { mocks: { $t: (key: string): string => key } }
  });

describe('AmI/BenchmarkMyRoleCta', () => {
  it('renders an inline link tagged with its placement, in the same tab', () => {
    const wrapper = mountCta({ placement: 'footer' });
    const link = wrapper.get('a');

    expect(link.attributes('href')).toBe(
      'https://www.benchmarkmyrole.com/?utm_source=amiunderpaid&utm_medium=footer'
    );
    expect(link.attributes('rel')).toBe('noopener');
    expect(link.attributes('target')).toBeUndefined();
    expect(link.text()).toBe('navbar.for-employers');
    expect(wrapper.find('[data-testid="bmr-cta-panel"]').exists()).toBe(false);
  });

  it('renders the panel with its copy and a tagged button', () => {
    const wrapper = mountCta({ placement: 'data-sources', variant: 'panel' });

    expect(wrapper.get('[data-testid="bmr-cta-panel"]').text()).toContain('common.bmr-cta.title');
    expect(wrapper.get('[data-testid="bmr-cta-data-sources"]').attributes('href')).toBe(
      'https://www.benchmarkmyrole.com/?utm_source=amiunderpaid&utm_medium=data-sources'
    );
  });

  it('follows a placement change', async () => {
    const wrapper = mountCta({ placement: 'nav' });
    await wrapper.setProps({ placement: 'nav-mobile' });
    expect(wrapper.get('a').attributes('href')).toContain('utm_medium=nav-mobile');
  });
});
