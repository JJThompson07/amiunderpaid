import { computed, nextTick, ref } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import type { DOMWrapper, VueWrapper } from '@vue/test-utils';

vi.stubGlobal('computed', computed);
vi.stubGlobal('nextTick', nextTick);
vi.stubGlobal('ref', ref);
vi.stubGlobal('useId', () => 'm1');
vi.stubGlobal('useI18n', () => ({ t: (key: string): string => key, locale: ref('en-GB') }));

const month = (await import('../Month.vue')).default;

const render = (props: Record<string, unknown> = {}): VueWrapper =>
  mount(month, {
    attachTo: document.body,
    props: { label: 'Month it started', testId: 'mp', ...props },
    global: { mocks: { $t: (key: string): string => key } }
  });

const field = (wrapper: VueWrapper): Omit<DOMWrapper<Element>, 'exists'> =>
  wrapper.get('[data-testid="mp"]');

describe('AmI/Input/Month', () => {
  it('shows the picked month in full, or the placeholder', () => {
    const picked = render({ modelValue: '2025-03' });
    expect(field(picked).text()).toBe('March 2025');
    picked.unmount();
    const empty = render({ placeholder: 'Pick one' });
    expect(field(empty).text()).toBe('Pick one');
    empty.unmount();
    const fallback = render();
    expect(field(fallback).text()).toBe('common.month-picker.placeholder');
    fallback.unmount();
  });

  it('ties the visible label and the value to the field for screen readers', () => {
    const wrapper = render();
    expect(field(wrapper).attributes('aria-labelledby')).toBe('m1-label m1-value');
    // clicking the label reaches the field, as it did for the old month box
    expect(wrapper.get('label').attributes('for')).toBe('m1-field');
    expect(field(wrapper).attributes('id')).toBe('m1-field');
    expect(field(wrapper).attributes('type')).toBe('button');
    wrapper.unmount();
    // with no visible label, the name is read out with the picked month too
    const unlabelled = render({ label: '', ariaLabel: 'Start', modelValue: '2025-03' });
    expect(field(unlabelled).attributes('aria-labelledby')).toBe('m1-label m1-value');
    expect(unlabelled.get('#m1-label').text()).toBe('Start');
    expect(unlabelled.get('#m1-value').text()).toBe('March 2025');
    unlabelled.unmount();
  });

  it('opens on the picked year with the picked month focused, and picking closes it', async () => {
    const wrapper = render({ modelValue: '2024-06' });
    await field(wrapper).trigger('click');
    await nextTick();
    expect(wrapper.get('[data-testid="mp-year"]').text()).toBe('2024');
    expect(field(wrapper).attributes('aria-expanded')).toBe('true');
    expect(document.activeElement?.getAttribute('data-testid')).toBe('mp-month-06');
    await wrapper.get('[data-testid="mp-month-09"]').trigger('click');
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['2024-09']);
    expect(wrapper.find('[data-testid="mp-panel"]').exists()).toBe(false);
    expect(document.activeElement).toBe(field(wrapper).element);
    wrapper.unmount();
  });

  it('greys out months after max and stops the next-year arrow there', async () => {
    const wrapper = render({ max: '2026-03' });
    await field(wrapper).trigger('click');
    await nextTick();
    expect(wrapper.get('[data-testid="mp-year"]').text()).toBe('2026');
    expect(wrapper.get('[data-testid="mp-month-03"]').attributes('disabled')).toBeUndefined();
    expect(wrapper.get('[data-testid="mp-month-04"]').attributes('disabled')).toBeDefined();
    expect(wrapper.get('[data-testid="mp-year-next"]').attributes('disabled')).toBeDefined();
    // nothing picked: focus goes to the first month that can be picked
    expect(document.activeElement?.getAttribute('data-testid')).toBe('mp-month-01');
    await wrapper.get('[data-testid="mp-year-previous"]').trigger('click');
    expect(wrapper.get('[data-testid="mp-year"]').text()).toBe('2025');
    expect(wrapper.get('[data-testid="mp-month-12"]').attributes('disabled')).toBeUndefined();
    await wrapper.get('[data-testid="mp-year-next"]').trigger('click');
    expect(wrapper.get('[data-testid="mp-year"]').text()).toBe('2026');
    wrapper.unmount();
  });

  it('keeps focus in the panel when stepping onto the last allowed year disables the arrow', async () => {
    const wrapper = render({ modelValue: '2025-02', max: '2026-03' });
    await field(wrapper).trigger('click');
    await nextTick();
    const next = wrapper.get('[data-testid="mp-year-next"]');
    (next.element as HTMLButtonElement).focus();
    await next.trigger('click');
    await nextTick();
    expect(wrapper.get('[data-testid="mp-year"]').text()).toBe('2026');
    expect(next.attributes('disabled')).toBeDefined();
    // the picked month is in 2025, so focus goes to the first month of 2026 that can be picked
    expect(document.activeElement?.getAttribute('data-testid')).toBe('mp-month-01');
    // a step that leaves the arrow enabled keeps focus on it
    const previous = wrapper.get('[data-testid="mp-year-previous"]');
    (previous.element as HTMLButtonElement).focus();
    await previous.trigger('click');
    await nextTick();
    expect(document.activeElement).toBe(previous.element);
    wrapper.unmount();
  });

  it('focuses the field when no month can be picked, and skips a picked month outside the bounds', async () => {
    const none = render({ min: '2026-05', max: '2026-04' });
    await field(none).trigger('click');
    await nextTick();
    expect(document.activeElement).toBe(field(none).element);
    none.unmount();
    const outside = render({ modelValue: '2026-06', max: '2026-03' });
    await field(outside).trigger('click');
    await nextTick();
    expect(document.activeElement?.getAttribute('data-testid')).toBe('mp-month-01');
    outside.unmount();
  });

  it('stops the previous-year arrow at min', async () => {
    const wrapper = render({ modelValue: '2020-05', min: '2020-02' });
    await field(wrapper).trigger('click');
    expect(wrapper.get('[data-testid="mp-year-previous"]').attributes('disabled')).toBeDefined();
    expect(wrapper.get('[data-testid="mp-month-01"]').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('shows the hint under the grid, in a panel that can hold focus', async () => {
    const wrapper = render({ hint: 'Before April 2026.' });
    await field(wrapper).trigger('click');
    expect(wrapper.get('[data-testid="mp-panel"]').text()).toContain('Before April 2026.');
    // a click on the panel's text keeps focus in the panel, so Tab and focus-out still work
    expect(wrapper.get('[data-testid="mp-panel"]').attributes('tabindex')).toBe('-1');
    wrapper.unmount();
  });

  it('moves focus with the arrow keys, skipping greyed-out months', async () => {
    const wrapper = render({ modelValue: '2026-01', max: '2026-03' });
    await field(wrapper).trigger('click');
    await nextTick();
    const focused = (): string | null | undefined =>
      document.activeElement?.getAttribute('data-testid');
    const grid = wrapper.get('[data-testid="mp-month-01"]');
    await grid.trigger('keydown', { key: 'ArrowRight' });
    expect(focused()).toBe('mp-month-02');
    await wrapper.get('[data-testid="mp-month-02"]').trigger('keydown', { key: 'ArrowLeft' });
    expect(focused()).toBe('mp-month-01');
    // down from January lands on April, which is greyed out, and beyond: stays put
    await wrapper.get('[data-testid="mp-month-01"]').trigger('keydown', { key: 'ArrowDown' });
    expect(focused()).toBe('mp-month-01');
    await wrapper.get('[data-testid="mp-month-01"]').trigger('keydown', { key: 'ArrowUp' });
    expect(focused()).toBe('mp-month-01');
    // other keys are left alone
    await wrapper.get('[data-testid="mp-month-01"]').trigger('keydown', { key: 'a' });
    expect(focused()).toBe('mp-month-01');
    wrapper.unmount();
  });

  it('closes when focus leaves the field and panel, not when it moves inside them', async () => {
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    const wrapper = render();
    await field(wrapper).trigger('click');
    const month = wrapper.get('[data-testid="mp-month-05"]');
    await month.trigger('focusout', { relatedTarget: field(wrapper).element });
    expect(wrapper.find('[data-testid="mp-panel"]').exists()).toBe(true);
    await month.trigger('focusout', { relatedTarget: null });
    expect(wrapper.find('[data-testid="mp-panel"]').exists()).toBe(true);
    await month.trigger('focusout', { relatedTarget: outside });
    expect(wrapper.find('[data-testid="mp-panel"]').exists()).toBe(false);
    wrapper.unmount();
    outside.remove();
  });

  it('closes on Escape (focus back on the field), a second click, or a click outside', async () => {
    const wrapper = render();
    await field(wrapper).trigger('click');
    await wrapper.get('[data-testid="mp-panel"]').trigger('keydown', { key: 'Escape' });
    expect(wrapper.find('[data-testid="mp-panel"]').exists()).toBe(false);
    expect(document.activeElement).toBe(field(wrapper).element);
    // Escape closes it wherever focus is, e.g. on the page after a click on the year
    await field(wrapper).trigger('click');
    (document.activeElement as HTMLElement | null)?.blur();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await nextTick();
    expect(wrapper.find('[data-testid="mp-panel"]').exists()).toBe(false);
    // Escape with it closed is left for whatever is around the field
    const outer = vi.fn();
    wrapper.element.parentElement?.addEventListener('keydown', outer);
    await field(wrapper).trigger('keydown', { key: 'Escape' });
    expect(outer).toHaveBeenCalledTimes(1);
    wrapper.element.parentElement?.removeEventListener('keydown', outer);
    await field(wrapper).trigger('click');
    await field(wrapper).trigger('click');
    expect(wrapper.find('[data-testid="mp-panel"]').exists()).toBe(false);
    await field(wrapper).trigger('click');
    // onClickOutside ignores a second click in the same tick as the last one
    await new Promise((resolve) => setTimeout(resolve, 0));
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await nextTick();
    expect(wrapper.find('[data-testid="mp-panel"]').exists()).toBe(false);
    wrapper.unmount();
  });
});
