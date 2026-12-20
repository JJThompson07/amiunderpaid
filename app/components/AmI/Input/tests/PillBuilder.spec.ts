import { describe, expect, it, vi } from 'vitest';
import { computed, ref } from 'vue';
import { mount } from '@vue/test-utils';
import type { VueWrapper } from '@vue/test-utils';

vi.stubGlobal('computed', computed);
vi.stubGlobal('ref', ref);

const pillBuilder = (await import('../PillBuilder.vue')).default;

type Item = { label: string; secondary: string | null };

const LABELS = {
  testid: 'skills',
  addLabel: 'Add skill',
  submitLabel: 'Add',
  doneLabel: 'Done',
  removeLabel: 'Remove',
  placeholder: 'Type a skill',
  inputLabel: 'Skill',
  emptyText: 'No skills yet',
  fullText: 'That is the most allowed'
};

const render = (props: Record<string, unknown> = {}): VueWrapper => {
  const wrapper: VueWrapper = mount(pillBuilder, {
    props: {
      modelValue: [] as Item[],
      max: 3,
      maxLength: 10,
      ...LABELS,
      ...props,
      'onUpdate:modelValue': (value: Item[]) => wrapper.setProps({ modelValue: value })
    }
  });
  return wrapper;
};

const modelOf = (wrapper: VueWrapper): Item[] =>
  (wrapper.props() as Record<string, unknown>).modelValue as Item[];

const labels = (wrapper: VueWrapper): string[] => modelOf(wrapper).map((item) => item.label);

describe('AmI/Input/PillBuilder', () => {
  it('shows the pills read-only with an Add button and no adder', () => {
    const wrapper = render({ modelValue: [{ label: 'SQL', secondary: null }] });
    expect(wrapper.findAll('[data-testid="skills-pill"]').map((p) => p.text())).toEqual(['SQL']);
    expect(wrapper.find('[data-testid="skills-remove"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="skills-form"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="skills-add"]').exists()).toBe(true);
  });

  it('shows the empty text with no items', () => {
    expect(render().text()).toContain('No skills yet');
  });

  it('opens the adder in read mode and adds a trimmed item without touching the others', async () => {
    const wrapper = render({ modelValue: [{ label: 'SQL', secondary: null }] });
    await wrapper.get('[data-testid="skills-add"]').trigger('click');
    await wrapper.get('[data-testid="skills-input"]').setValue('  Python ');
    await wrapper.get('[data-testid="skills-form"]').trigger('submit');
    expect(labels(wrapper)).toEqual(['SQL', 'Python']);
    expect((wrapper.get('[data-testid="skills-input"]').element as HTMLInputElement).value).toBe(
      ''
    );
    // existing pills stay read-only
    expect(wrapper.find('[data-testid="skills-remove"]').exists()).toBe(false);
    await wrapper.get('[data-testid="skills-done"]').trigger('click');
    expect(wrapper.find('[data-testid="skills-form"]').exists()).toBe(false);
  });

  it('closes an open adder when the parent asks, clearing its draft', async () => {
    const wrapper = render();
    await wrapper.get('[data-testid="skills-add"]').trigger('click');
    await wrapper.get('[data-testid="skills-input"]').setValue('Half typed');
    (wrapper.vm as unknown as { closeAdder: () => void }).closeAdder();
    await wrapper.vm.$nextTick();
    expect(wrapper.find('[data-testid="skills-form"]').exists()).toBe(false);
    await wrapper.get('[data-testid="skills-add"]').trigger('click');
    expect((wrapper.get('[data-testid="skills-input"]').element as HTMLInputElement).value).toBe(
      ''
    );
  });

  it('ignores blanks and duplicates (case ignored) and cuts to the length limit', async () => {
    const wrapper = render({ editing: true, modelValue: [{ label: 'SQL', secondary: null }] });
    const input = wrapper.get('[data-testid="skills-input"]');
    for (const value of ['   ', 'sql', ' SQL ']) {
      await input.setValue(value);
      await wrapper.get('[data-testid="skills-form"]').trigger('submit');
    }
    expect(labels(wrapper)).toEqual(['SQL']);
    // a duplicate stays in the box so the user can see why nothing happened
    expect((input.element as HTMLInputElement).value).toBe(' SQL ');
    await input.setValue('Kubernetes123');
    await wrapper.get('[data-testid="skills-form"]').trigger('submit');
    expect(labels(wrapper)).toEqual(['SQL', 'Kubernetes']);
  });

  it('stops at the limit and says so', async () => {
    const wrapper = render({
      editing: true,
      modelValue: ['A', 'B', 'C'].map((label) => ({ label, secondary: null }))
    });
    expect(wrapper.find('[data-testid="skills-full"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="skills-submit"]').attributes('disabled')).toBeDefined();
    await wrapper.get('[data-testid="skills-input"]').setValue('D');
    await wrapper.get('[data-testid="skills-form"]').trigger('submit');
    expect(labels(wrapper)).toEqual(['A', 'B', 'C']);
    // and read mode offers no Add
    await wrapper.setProps({ editing: false });
    expect(wrapper.find('[data-testid="skills-add"]').exists()).toBe(false);
  });

  it('removes a pill in edit mode', async () => {
    const wrapper = render({
      editing: true,
      modelValue: ['A', 'B'].map((label) => ({ label, secondary: null }))
    });
    await wrapper.findAll('[data-testid="skills-remove"]')[0]!.trigger('click');
    expect(labels(wrapper)).toEqual(['B']);
  });

  it('adds with a status from a select, shown by its label, and resets it', async () => {
    const wrapper = render({
      editing: true,
      secondaryOptions: [
        { value: 'held', label: 'Held' },
        { value: 'in_progress', label: 'In progress' }
      ],
      secondaryLabel: 'Status'
    });
    await wrapper.get('[data-testid="skills-input"]').setValue('CKA');
    await wrapper.get('[data-testid="skills-secondary"]').setValue('in_progress');
    await wrapper.get('[data-testid="skills-form"]').trigger('submit');
    expect(modelOf(wrapper)).toEqual([{ label: 'CKA', secondary: 'in_progress' }]);
    expect(wrapper.get('[data-testid="skills-pill"]').text()).toContain('In progress');
    expect(
      (wrapper.get('[data-testid="skills-secondary"]').element as HTMLSelectElement).value
    ).toBe('held');
  });

  it('adds with an optional free-text level', async () => {
    const wrapper = render({ editing: true, secondaryPlaceholder: 'Level', max: 5 });
    await wrapper.get('[data-testid="skills-input"]').setValue('Welsh');
    await wrapper.get('[data-testid="skills-secondary"]').setValue('Fluent');
    await wrapper.get('[data-testid="skills-form"]').trigger('submit');
    await wrapper.get('[data-testid="skills-input"]').setValue('French');
    await wrapper.get('[data-testid="skills-form"]').trigger('submit');
    expect(modelOf(wrapper)).toEqual([
      { label: 'Welsh', secondary: 'Fluent' },
      { label: 'French', secondary: null }
    ]);
    expect(wrapper.findAll('[data-testid="skills-pill"]')[0]!.text()).toContain('Fluent');
  });

  it('shows a stored value with no matching option as it is', () => {
    const wrapper = render({
      modelValue: [{ label: 'CKA', secondary: 'lapsed' }],
      secondaryOptions: [{ value: 'held', label: 'Held' }]
    });
    expect(wrapper.get('[data-testid="skills-pill"]').text()).toContain('lapsed');
  });

  it('toggles a suggestion on and off', async () => {
    const wrapper = render({
      editing: true,
      suggestions: ['Docker', 'SQL'],
      suggestionsTitle: 'Suggested'
    });
    const docker = (): ReturnType<VueWrapper['get']> =>
      wrapper.findAll('[data-testid="skills-suggestion"]')[0]!;
    expect(docker().attributes('aria-pressed')).toBe('false');
    await docker().trigger('click');
    expect(labels(wrapper)).toEqual(['Docker']);
    expect(docker().attributes('aria-pressed')).toBe('true');
    await docker().trigger('click');
    expect(labels(wrapper)).toEqual([]);
  });

  it('toggles off a suggestion longer than the limit, which was added cut short', async () => {
    const wrapper = render({ editing: true, suggestions: ['Kubernetes administration'] });
    const chip = (): ReturnType<VueWrapper['get']> =>
      wrapper.get('[data-testid="skills-suggestion"]');
    await chip().trigger('click');
    expect(labels(wrapper)).toEqual(['Kubernetes']);
    expect(chip().attributes('aria-pressed')).toBe('true');
    await chip().trigger('click');
    expect(labels(wrapper)).toEqual([]);
  });

  it('closing the adder puts the status back to the first option', async () => {
    const wrapper = render({
      secondaryOptions: [
        { value: 'held', label: 'Held' },
        { value: 'in_progress', label: 'In progress' }
      ]
    });
    await wrapper.get('[data-testid="skills-add"]').trigger('click');
    await wrapper.get('[data-testid="skills-secondary"]').setValue('in_progress');
    (wrapper.vm as unknown as { closeAdder: () => void }).closeAdder();
    await wrapper.vm.$nextTick();
    await wrapper.get('[data-testid="skills-add"]').trigger('click');
    expect(
      (wrapper.get('[data-testid="skills-secondary"]').element as HTMLSelectElement).value
    ).toBe('held');
  });
});
