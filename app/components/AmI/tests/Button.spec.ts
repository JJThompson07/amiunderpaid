import type { VNode } from 'vue';
import { computed, defineComponent, h, ref } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import AmIButton from '../Button.vue';

// Nuxt auto-imports, which plain Vitest doesn't provide (CODE_STANDARDS §8); used at mount
vi.stubGlobal('ref', ref);
vi.stubGlobal('computed', computed);

const nuxtLinkStub = defineComponent({
  props: { to: { type: [String, Object], required: true } },
  setup(props, { slots }) {
    return (): VNode => h('a', { href: String(props.to) }, slots.default?.());
  }
});
const global = { stubs: { NuxtLink: nuxtLinkStub } };

// codebase audit C7 (2026-12-03): a <div role="button"> ignored type="submit"
describe('AmI/Button', () => {
  it('renders a native button, type button by default', () => {
    const wrapper = mount(AmIButton, { slots: { default: 'Go' }, global });
    const button = wrapper.find('button');
    expect(button.exists()).toBe(true);
    expect(button.attributes('type')).toBe('button');
    expect(button.text()).toBe('Go');
  });

  it('submits its form once when it is a submit button', async () => {
    const onSubmit = vi.fn();
    const formWithButton = defineComponent({
      setup() {
        return (): VNode =>
          h('form', { onSubmit: (event: Event) => (event.preventDefault(), onSubmit()) }, [
            h(AmIButton, { type: 'submit' }, () => 'Save')
          ]);
      }
    });
    const wrapper = mount(formWithButton, { attachTo: document.body, global });
    (wrapper.find('button').element as HTMLButtonElement).click();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it('emits click when enabled', async () => {
    const wrapper = mount(AmIButton, { global });
    await wrapper.find('button').trigger('click');
    expect(wrapper.emitted('click')).toHaveLength(1);
  });

  it('is natively disabled and emits nothing when disabled', async () => {
    const wrapper = mount(AmIButton, { props: { disabled: true }, global });
    expect(wrapper.find('button').classes()).not.toContain('block');
    const button = wrapper.find('button');
    expect(button.attributes('disabled')).toBeDefined();
    await button.trigger('click');
    expect(wrapper.emitted('click')).toBeUndefined();
  });

  it('renders one link and no button when given a destination', () => {
    const wrapper = mount(AmIButton, {
      props: { to: '/insights' },
      slots: { default: 'Read' },
      global
    });
    expect(wrapper.findAll('a')).toHaveLength(1);
    expect(wrapper.find('a').attributes('href')).toBe('/insights');
    expect(wrapper.find('button').exists()).toBe(false);
  });

  it('renders a disabled link as a disabled button: no destination, no focus', async () => {
    const wrapper = mount(AmIButton, { props: { to: '/x', disabled: true }, global });
    expect(wrapper.find('a').exists()).toBe(false);
    const button = wrapper.find('button');
    expect(button.attributes('disabled')).toBeDefined();
    // laid out like the link it stands in for, so disabling it doesn't change its width
    expect(button.classes()).toContain('block');
    await button.trigger('click');
    expect(wrapper.emitted('click')).toBeUndefined();
  });

  it('fills its container when block', () => {
    const wrapper = mount(AmIButton, { props: { block: true }, global });
    expect(wrapper.find('button').classes()).toContain('w-full');
  });
});
