import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import Tooltip from '../Tooltip.vue';

const mountTip = (): ReturnType<typeof mount> =>
  mount(Tooltip, {
    props: { text: 'Part of this is the exchange rate.', label: 'About rates', id: 'tip-1' },
    slots: { default: 'Up 29% since Jan 2025.' }
  });

describe('AmI/Tooltip', () => {
  it('shows the line and a labelled button, with the note closed', () => {
    const wrapper = mountTip();
    expect(wrapper.text()).toContain('Up 29% since Jan 2025.');
    const button = wrapper.get('[data-testid="tooltip-button"]');
    expect(button.attributes('aria-label')).toBe('About rates');
    expect(button.attributes('aria-expanded')).toBe('false');
    expect(button.attributes('aria-describedby')).toBeUndefined();
    expect(wrapper.find('[role="tooltip"]').exists()).toBe(false);
  });

  it('opens on focus, tied to the button, and closes on Escape and on blur', async () => {
    const wrapper = mountTip();
    const button = wrapper.get('[data-testid="tooltip-button"]');
    await button.trigger('focus');
    const tip = wrapper.get('[role="tooltip"]');
    expect(tip.text()).toBe('Part of this is the exchange rate.');
    expect(tip.attributes('id')).toBe('tip-1');
    expect(button.attributes('aria-describedby')).toBe('tip-1');
    expect(button.attributes('aria-expanded')).toBe('true');
    await button.trigger('keydown', { key: 'Escape' });
    expect(wrapper.find('[role="tooltip"]').exists()).toBe(false);
    await button.trigger('focus');
    await button.trigger('blur');
    expect(wrapper.find('[role="tooltip"]').exists()).toBe(false);
  });

  it('opens on hover and closes when the pointer leaves', async () => {
    const wrapper = mountTip();
    await wrapper.trigger('mouseenter');
    expect(wrapper.find('[role="tooltip"]').exists()).toBe(true);
    await wrapper.trigger('mouseleave');
    expect(wrapper.find('[role="tooltip"]').exists()).toBe(false);
  });

  it('stays open when a tap focuses and clicks it', async () => {
    const wrapper = mountTip();
    const button = wrapper.get('[data-testid="tooltip-button"]');
    await button.trigger('focus');
    await button.trigger('click');
    expect(wrapper.find('[role="tooltip"]').exists()).toBe(true);
  });
});
