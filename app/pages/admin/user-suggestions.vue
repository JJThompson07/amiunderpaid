<template>
  <div class="min-h-screen bg-slate-50 p-4 pt-24 pb-32">
    <SectionSharedBackdrop bg-from="from-secondary-900/50" />
    <div class="p-6 md:p-8 max-w-7xl mx-auto w-full relative">
      <header class="mb-8">
        <h1 class="text-2xl font-black text-slate-900">User Suggestions Queue</h1>
        <p class="text-slate-500 mt-1">Review and approve job title synonyms mapped by users.</p>
      </header>

      <div v-if="pending" class="text-slate-500 font-medium flex items-center gap-2">
        <span
          class="animate-spin h-4 w-4 border-2 border-slate-400 border-t-transparent rounded-full" />
        Loading queue...
      </div>

      <div v-else class="flex flex-col gap-4">
        <AmITable
          :columns="tableColumns"
          :data="suggestions"
          empty-message="The queue is currently empty. Good job!">
          <template #search_term="{ value }">
            <span class="font-bold text-slate-900">"{{ value }}"</span>
          </template>

          <template #target_group_name="{ value }">
            <span class="text-sm text-slate-600">{{ value }}</span>
          </template>

          <template #country="{ value }">
            <span class="text-sm font-mono text-slate-500">{{ value }}</span>
          </template>

          <!-- docs written before suggestions recorded a source are results-page matches -->
          <template #source="{ value }">
            <span
              class="inline-flex px-2 py-0.5 text-xs font-bold rounded-full"
              :class="
                value === 'user'
                  ? 'bg-primary-50 text-primary-700'
                  : value === 'api'
                    ? 'bg-amber-50 text-amber-700'
                    : 'bg-slate-100 text-slate-600'
              ">
              {{ value || 'site' }}
            </span>
          </template>

          <template #target_id_code="{ value }">
            <span class="text-sm font-mono text-slate-500">{{ value }}</span>
          </template>

          <template #count="{ value }">
            <div class="text-center">
              <span
                class="inline-flex items-center justify-center bg-slate-100 text-slate-700 text-xs font-bold px-2.5 py-1 rounded-full">
                {{ value }}
              </span>
            </div>
          </template>

          <template #actions="{ row }">
            <div class="flex items-center justify-end gap-2">
              <button
                class="px-3 py-1.5 text-xs font-bold text-negative-600 bg-negative-50 hover:bg-negative-100 rounded-lg transition-colors disabled:opacity-50"
                :disabled="isProcessing === asSuggestion(row).id"
                @click="rejectItem(asSuggestion(row).id)">
                Reject
              </button>
              <button
                class="px-3 py-1.5 text-xs font-bold text-white bg-positive-600 hover:bg-positive-700 rounded-lg shadow-sm transition-colors disabled:opacity-50"
                :disabled="isProcessing === asSuggestion(row).id"
                @click="approveItem(asSuggestion(row))">
                Approve
              </button>
            </div>
          </template>
        </AmITable>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
type Suggestion = {
  id: string;
  search_term: string;
  target_id_code: string;
  target_group_name: string;
  country: string;
  count: number;
  status: string;
  // absent on docs written before the field existed
  source?: 'site' | 'user' | 'api';
};

// AmITable's slot-scoped `row` is typed Record<string, unknown> (it's a
// generic reusable table), but every row here is always a Suggestion.
const asSuggestion = (row: Record<string, unknown>): Suggestion => row as unknown as Suggestion;

// Define layout and middleware if required for your admin section
definePageMeta({
  middleware: 'admin'
});

const adminFetch = useAdminFetch();
const isProcessing = ref<string | null>(null);
const { showToast } = useSystemToast();

// --- Define AmITable Columns ---
const tableColumns = [
  { key: 'search_term', label: 'User Searched For', class: 'w-1/4' },
  { key: 'target_group_name', label: 'Mapped To (Target Group)' },
  { key: 'country', label: 'Country', class: 'w-24' },
  { key: 'source', label: 'Source', class: 'w-24' },
  { key: 'target_id_code', label: 'Code', class: 'w-24' },
  { key: 'count', label: 'Requests', class: 'w-24 text-center', cellClass: 'text-center' },
  { key: 'actions', label: 'Actions', class: 'w-48 text-right', cellClass: 'text-right' }
];

// 1. Fetch the Queue
const { data, pending, refresh } = useAsyncData(
  'admin-suggestions',
  () => adminFetch<{ suggestions: Suggestion[] }>('/api/admin/suggestions'),
  { server: false }
);

const suggestions = computed<Suggestion[]>(() => {
  return (data.value?.suggestions as Suggestion[]) || [];
});

// 2. Approve Action
const approveItem = async (item: Suggestion): Promise<void> => {
  isProcessing.value = item.id;
  try {
    await adminFetch('/api/admin/suggestions/approve', {
      method: 'POST',
      body: {
        suggestionId: item.id,
        searchTerm: item.search_term,
        targetIdCode: item.target_id_code,
        targetGroupName: item.target_group_name,
        country: item.country
      }
    });
    // Remove it from the local list instantly for snappy UX
    await refresh();
    showToast('Success', 'Suggestion approved', 'success');
  } catch (error) {
    // eslint-disable-next-line no-console -- surfaces approval failures for admin debugging; no dedicated error-logging utility for this admin tooling
    console.error('Failed to approve', error);
    showToast('Error', 'Failed to approve suggestion.', 'error');
  } finally {
    isProcessing.value = null;
  }
};

// 3. Reject Action
const rejectItem = async (id: string): Promise<void> => {
  isProcessing.value = id;
  try {
    await adminFetch('/api/admin/suggestions/reject', {
      method: 'DELETE',
      query: { suggestionId: id }
    });
    await refresh();
    showToast('Success', 'Suggestion rejected', 'success');
  } catch (error) {
    // eslint-disable-next-line no-console -- surfaces rejection failures for admin debugging; no dedicated error-logging utility for this admin tooling
    console.error('Failed to reject', error);
    showToast('Error', 'Failed to reject suggestion.', 'error');
  } finally {
    isProcessing.value = null;
  }
};
</script>
