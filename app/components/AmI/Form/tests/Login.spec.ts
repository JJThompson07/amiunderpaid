import { describe, expect, it } from 'vitest';
import { defineComponent, h } from 'vue';
import { mount } from '@vue/test-utils';
import type { VueWrapper } from '@vue/test-utils';
import Login from '../Login.vue';

// One sign-in per submit (audit C7 review): AmIButton is a native submit button now, so Enter
// submits the form natively, and the old `@keyup.enter` on the password field submitted again
const inputStub = defineComponent({
  inheritAttrs: false,
  props: { modelValue: { type: String, default: '' }, type: { type: String, default: 'text' } },
  emits: ['update:modelValue'],
  setup(props, { attrs, emit }) {
    return (): ReturnType<typeof h> =>
      h('input', {
        ...attrs,
        type: props.type,
        value: props.modelValue,
        onInput: (event: Event) =>
          emit('update:modelValue', (event.target as HTMLInputElement).value)
      });
  }
});
const slotStub = defineComponent({
  setup(_props, { slots }) {
    return (): ReturnType<typeof h> => h('div', slots.default?.());
  }
});

const mountLogin = (loading = false): VueWrapper =>
  mount(Login, {
    props: {
      icon: {},
      title: 'Sign in',
      subtitle: '',
      emailLabel: 'Email',
      emailPlaceholder: '',
      footerText: '',
      loading
    },
    global: {
      mocks: { $t: (key: string): string => key },
      stubs: {
        NuxtLink: slotStub,
        AmIInputGeneric: inputStub,
        AmIAnimatedBorder: slotStub,
        AmIButton: slotStub,
        ModalForgotPassword: true
      }
    }
  });

describe('AmIFormLogin', () => {
  it('signs in once when Enter is pressed in the password field', async () => {
    const wrapper = mountLogin();
    const [email, password] = wrapper.findAll('input');
    await email!.setValue('dev@example.com');
    await password!.setValue('secret');
    // what the browser does on Enter: keyup on the field, plus the form's native submit
    await password!.trigger('keyup', { key: 'Enter' });
    await wrapper.find('form').trigger('submit');
    expect(wrapper.emitted('login')).toEqual([[{ email: 'dev@example.com', password: 'secret' }]]);
  });

  it('ignores a submit while signing in', async () => {
    const wrapper = mountLogin(true);
    await wrapper.find('form').trigger('submit');
    expect(wrapper.emitted('login')).toBeUndefined();
  });
});
