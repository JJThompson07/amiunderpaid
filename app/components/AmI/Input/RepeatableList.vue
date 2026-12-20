<template>
  <div :data-testid="testid">
    <slot name="header" :add="add" :can-add="canAdd" />
    <div :class="listClass">
      <template v-for="(item, index) in items" :key="keyOf(item, index)">
        <slot
          name="item"
          :item="item"
          :index="index"
          :editable="editing || drafts.has(index)"
          :draft="!editing && drafts.has(index)"
          :finish="() => finish(index)"
          :remove="() => remove(index)" />
      </template>
      <p v-if="!items.length" class="text-xs text-slate-400" :data-testid="`${testid}-empty`">
        {{ emptyText }}
      </p>
    </div>
  </div>
</template>

<script setup lang="ts" generic="T">
// A list of entries the user can add to and remove from (openspec cv-confirm-form: roles,
// education, projects, career breaks). In read mode every entry renders read-only, except one the
// user has just added, which stays editable as a draft until they finish it; in edit mode every
// entry is editable. The parent owns the items; this keeps track of which ones are drafts as
// entries are added and removed, and stops adding at `max`.
import type { PropType } from 'vue';

const props = defineProps({
  items: { type: Array as PropType<T[]>, required: true },
  editing: { type: Boolean, default: false },
  max: { type: Number, required: true },
  testid: { type: String, required: true },
  emptyText: { type: String, required: true },
  listClass: { type: String, default: 'space-y-4' },
  /** A stable key per entry; falls back to the position. */
  itemKey: {
    type: Function as PropType<(item: T, index: number) => string | number>,
    default: null
  }
});

const emit = defineEmits<{ add: []; remove: [index: number] }>();

const drafts = ref(new Set<number>());

const canAdd = computed(() => props.items.length < props.max);

const keyOf = (item: T, index: number): string | number =>
  props.itemKey ? props.itemKey(item, index) : index;

/** Asks the parent for a new entry; outside edit mode it opens as a draft. */
const add = (): void => {
  if (!canAdd.value) {
    return;
  }
  if (!props.editing) {
    drafts.value = new Set([...drafts.value, props.items.length]);
  }
  emit('add');
};

const finish = (index: number): void => {
  const next = new Set(drafts.value);
  next.delete(index);
  drafts.value = next;
};

/** Removes an entry; drafts after it move up one place with it. */
const remove = (index: number): void => {
  drafts.value = new Set(
    [...drafts.value]
      .filter((draft) => draft !== index)
      .map((draft) => (draft > index ? draft - 1 : draft))
  );
  emit('remove', index);
};

/** Finishes every draft, e.g. once the parent has saved them. */
const clearDrafts = (): void => {
  drafts.value = new Set();
};

// leaving edit mode finishes every draft: the user has just reviewed the lot
watch(() => props.editing, clearDrafts);

defineExpose({ add, clearDrafts });
</script>
