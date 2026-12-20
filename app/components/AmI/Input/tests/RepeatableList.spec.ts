import { describe, expect, it, vi } from 'vitest';
import { computed, h, ref, watch } from 'vue';
import { mount } from '@vue/test-utils';
import type { VueWrapper } from '@vue/test-utils';

vi.stubGlobal('computed', computed);
vi.stubGlobal('ref', ref);
vi.stubGlobal('watch', watch);

const repeatableList = (await import('../RepeatableList.vue')).default;

type SlotProps = {
  item: unknown;
  index: number;
  editable: boolean;
  draft: boolean;
  finish: () => void;
  remove: () => void;
};

// the generic component's props aren't typed through mount, so read them as a plain record
const itemsOf = (wrapper: VueWrapper): string[] =>
  (wrapper.props() as Record<string, unknown>).items as string[];

const render = (props: Record<string, unknown> = {}): VueWrapper => {
  const wrapper: VueWrapper = mount(repeatableList, {
    props: {
      items: ['a', 'b'],
      max: 3,
      testid: 'list',
      emptyText: 'Nothing yet',
      ...props,
      onAdd: () => wrapper.setProps({ items: [...itemsOf(wrapper), 'new'] }),
      onRemove: (index: number) =>
        wrapper.setProps({
          items: itemsOf(wrapper).filter((_, i) => i !== index)
        })
    },
    slots: {
      header: ({ add, canAdd }: { add: () => void; canAdd: boolean }) =>
        h('button', { 'data-testid': 'add', disabled: !canAdd, onClick: add }, 'Add'),
      item: (slot: SlotProps) =>
        h(
          'div',
          {
            'data-testid': 'row',
            'data-editable': String(slot.editable),
            'data-draft': String(slot.draft)
          },
          [
            String(slot.item),
            h('button', { 'data-testid': 'finish', onClick: slot.finish }, 'Done'),
            h('button', { 'data-testid': 'remove', onClick: slot.remove }, 'Remove')
          ]
        )
    }
  });
  return wrapper;
};

const state = (wrapper: VueWrapper): string[] =>
  wrapper
    .findAll('[data-testid="row"]')
    .map(
      (row) =>
        `${row.text().replace('DoneRemove', '')}:${row.attributes('data-editable')}:${row.attributes('data-draft')}`
    );

describe('AmI/Input/RepeatableList', () => {
  it('renders every entry read-only in read mode', () => {
    expect(state(render())).toEqual(['a:false:false', 'b:false:false']);
  });

  it('renders every entry editable, none as drafts, in edit mode', () => {
    expect(state(render({ editing: true }))).toEqual(['a:true:false', 'b:true:false']);
  });

  it('opens an entry added in read mode as a draft until it is finished', async () => {
    const wrapper = render();
    await wrapper.get('[data-testid="add"]').trigger('click');
    expect(state(wrapper)).toEqual(['a:false:false', 'b:false:false', 'new:true:true']);
    await wrapper.findAll('[data-testid="finish"]')[2]!.trigger('click');
    expect(state(wrapper)).toEqual(['a:false:false', 'b:false:false', 'new:false:false']);
  });

  it('finishes every draft when the parent clears them, edit mode unchanged', async () => {
    const wrapper = render();
    await wrapper.get('[data-testid="add"]').trigger('click');
    (wrapper.vm as unknown as { clearDrafts: () => void }).clearDrafts();
    await wrapper.vm.$nextTick();
    expect(state(wrapper)).toEqual(['a:false:false', 'b:false:false', 'new:false:false']);
  });

  it('adds no draft in edit mode', async () => {
    const wrapper = render({ editing: true });
    await wrapper.get('[data-testid="add"]').trigger('click');
    await wrapper.setProps({ editing: false });
    expect(state(wrapper)).toEqual(['a:false:false', 'b:false:false', 'new:false:false']);
  });

  it('moves a draft up when an entry before it is removed', async () => {
    const wrapper = render();
    await wrapper.get('[data-testid="add"]').trigger('click');
    await wrapper.findAll('[data-testid="remove"]')[0]!.trigger('click');
    expect(state(wrapper)).toEqual(['b:false:false', 'new:true:true']);
    // removing the draft itself drops it
    await wrapper.findAll('[data-testid="remove"]')[1]!.trigger('click');
    expect(state(wrapper)).toEqual(['b:false:false']);
  });

  it('stops adding at the limit', async () => {
    const wrapper = render({ items: ['a', 'b', 'c'] });
    expect(wrapper.get('[data-testid="add"]').attributes('disabled')).toBeDefined();
    (wrapper.vm as unknown as { add: () => void }).add();
    await wrapper.vm.$nextTick();
    expect(itemsOf(wrapper)).toEqual(['a', 'b', 'c']);
  });

  it('finishes every draft when edit mode ends', async () => {
    const wrapper = render();
    await wrapper.get('[data-testid="add"]').trigger('click');
    await wrapper.setProps({ editing: true });
    await wrapper.setProps({ editing: false });
    expect(state(wrapper)).toEqual(['a:false:false', 'b:false:false', 'new:false:false']);
  });

  it('shows the empty text and uses a given key', () => {
    const wrapper = render({ items: [], itemKey: (item: string) => item });
    expect(wrapper.get('[data-testid="list-empty"]').text()).toBe('Nothing yet');
    const keyed = render({ itemKey: (item: string) => `k-${item}` });
    expect(state(keyed)).toHaveLength(2);
  });
});
