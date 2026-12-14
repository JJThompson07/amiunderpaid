import { describe, expect, it, vi } from 'vitest';
import { computed, ref, watch } from 'vue';
import { mount } from '@vue/test-utils';
import type { VueWrapper } from '@vue/test-utils';

vi.stubGlobal('computed', computed);
vi.stubGlobal('ref', ref);
vi.stubGlobal('watch', watch);

const autocomplete = (await import('../Autocomplete.vue')).default;

const OPTIONS = [
  { label: 'Software engineer (Programmers)', value: 'Software engineer (Programmers)' },
  { label: 'Software tester (Testers)', value: 'Software tester (Testers)' }
];

const render = (): VueWrapper =>
  mount(autocomplete, {
    attachTo: document.body,
    props: { modelValue: '', label: 'Job title', options: OPTIONS, preFilteredOptions: true },
    global: { mocks: { $t: (key: string): string => key } }
  });

describe('AmI/Input/Autocomplete', () => {
  it('picks a suggestion without submitting the form around it (consumer-profile review)', async () => {
    const wrapper = render();
    await wrapper.get('input').setValue('Soft');
    const option = wrapper.findAll('button').find((b) => b.text().startsWith('Software engineer'));
    // a <button> with no type is a submit button inside a <form>
    expect(option?.attributes('type')).toBe('button');
    await option?.trigger('click');
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([OPTIONS[0]?.value]);
    wrapper.unmount();
  });

  it('tells the parent when the clear button empties it', async () => {
    const wrapper = render();
    await wrapper.get('input').setValue('Soft');
    await wrapper.get('.cursor-pointer').trigger('click');
    expect((wrapper.get('input').element as HTMLInputElement).value).toBe('');
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['']);
    wrapper.unmount();
  });
});
