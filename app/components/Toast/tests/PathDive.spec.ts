import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, nextTick, ref, watch } from 'vue';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import type { VueWrapper } from '@vue/test-utils';
import type { PathDiveJobView } from '~~/shared/utils/pathDive';

const user = ref<{ uid: string } | null>({ uid: 'u1' });
vi.mock('vuefire', () => ({ useCurrentUser: (): typeof user => user }));
const locale = ref('en-GB');
vi.stubGlobal('useI18n', () => ({
  locale,
  t: (key: string, params?: Record<string, unknown>): string =>
    params && Object.keys(params).length ? `${key}:${JSON.stringify(params)}` : key
}));
const isAdmin = ref(false);
vi.stubGlobal('useUserRole', () => ({ isAdmin, isRoleLoading: ref(false) }));
const analyticsConsent = ref<string | null>('denied');
vi.stubGlobal('useAnalytics', () => ({ analyticsConsent }));
const runtime = { public: { consumerAccountsEnabled: true, usAccountsEnabled: false } };
vi.stubGlobal('useRuntimeConfig', () => runtime);
vi.stubGlobal('computed', computed);
vi.stubGlobal('ref', ref);
vi.stubGlobal('watch', watch);

const job = ref<PathDiveJobView | null>(null);
const visible = ref(true);
const secondsLeft = ref<number | null>(null);
const dive = {
  loadStatus: vi.fn(async () => undefined),
  retry: vi.fn(async () => null),
  hide: vi.fn(),
  dismiss: vi.fn(async () => undefined),
  errorMessage: vi.fn(() => 'No credits left')
};
vi.stubGlobal('usePathDive', () => ({ job, visible, secondsLeft, ...dive }));

const { default: pathDiveToast } = await import('../PathDive.vue');

// each test's toast goes with it, so its watcher doesn't see the next test's resets
enableAutoUnmount(afterEach);

const writing = (extra: Partial<PathDiveJobView> = {}): PathDiveJobView => ({
  jobId: 'j1',
  socCode: '2134',
  socs: ['2133', '1137'],
  segmentLengths: [2],
  diveId: '2134__2133_1137',
  endJobTitle: 'Technology director',
  isRewrite: false,
  isExtend: false,
  plannedMoves: 2,
  previousPlannedMoves: null,
  movesToWrite: 2,
  status: 'writing',
  stage: 'reading_cv',
  usesCvProfile: null,
  errorReason: null,
  startedAt: '2026-12-31T12:00:00.000Z',
  dismissed: false,
  kind: 'dive',
  compare: null,
  totalTime: null,
  ...extra
});

const mountToast = (): VueWrapper =>
  mount(pathDiveToast, {
    global: {
      mocks: {
        $t: (key: string, params?: Record<string, unknown>): string =>
          params ? `${key}:${JSON.stringify(params)}` : key
      },
      components: {
        ToastGeneric: {
          props: ['modelValue', 'zIndexClass', 'positionClasses', 'duration'],
          template:
            '<div v-if="modelValue" class="toast" :data-z="zIndexClass" :data-position="positionClasses"><slot /></div>'
        },
        NuxtLink: {
          props: ['to'],
          emits: ['click'],
          template: '<a :href="to" @click="$emit(\'click\')"><slot /></a>'
        }
      }
    }
  });

beforeEach(() => {
  vi.clearAllMocks();
  user.value = { uid: 'u1' };
  locale.value = 'en-GB';
  isAdmin.value = false;
  analyticsConsent.value = 'denied';
  runtime.public.consumerAccountsEnabled = true;
  job.value = writing();
  visible.value = true;
  secondsLeft.value = 120;
});

describe('Toast/PathDive (openspec paths-dive)', () => {
  it('says it is adding moves while an extension is written (openspec paths-dive-length)', async () => {
    job.value = writing({
      isExtend: true,
      plannedMoves: 4,
      previousPlannedMoves: 3,
      movesToWrite: 1
    });
    const wrapper = mountToast();
    await flushPromises();
    expect(wrapper.text()).toContain(
      'account.paths.dive.toast.extending-title:{"job":"Technology director"}'
    );
    expect(wrapper.text()).not.toContain('account.paths.dive.toast.writing-title');
  });

  describe('a detailed comparison (openspec paths-compare)', () => {
    const compare = {
      socsA: ['2133'],
      segmentLengthsA: [1],
      socsB: ['1137'],
      segmentLengthsB: [1],
      endTitleA: 'Analyst',
      endTitleB: 'Director'
    };

    it('says which two paths it compares, and its own stage words', async () => {
      job.value = writing({ kind: 'compare', compare, diveId: 'c 1' });
      const wrapper = mountToast();
      await flushPromises();
      expect(wrapper.text()).toContain(
        'account.paths.compare.toast.writing-title:{"a":"Analyst","b":"Director"}'
      );
      expect(wrapper.text()).toContain('account.paths.compare.toast.stage.reading_jobs');
      job.value = writing({ kind: 'compare', compare, stage: 'writing_actions' });
      await nextTick();
      expect(wrapper.text()).toContain('account.paths.compare.toast.stage.writing');
      job.value = writing({ kind: 'compare', compare, stage: 'checking_over' });
      await nextTick();
      expect(wrapper.text()).toContain('account.paths.dive.toast.stage.checking_over');
      job.value = writing({ kind: 'compare', compare, usesCvProfile: true });
      await nextTick();
      expect(wrapper.text()).toContain('account.paths.dive.toast.stage.reading_cv');
    });

    it('opens the comparison on the paths page when it is ready', async () => {
      job.value = writing({
        kind: 'compare',
        compare,
        diveId: 'c 1',
        status: 'ready',
        stage: null
      });
      const wrapper = mountToast();
      await flushPromises();
      expect(wrapper.text()).toContain('account.paths.compare.toast.ready-title');
      expect(wrapper.text()).toContain('account.paths.compare.toast.see');
      expect(wrapper.find('[data-testid="path-dive-see-plan"]').attributes('href')).toBe(
        '/account/paths?compare=c%201'
      );
    });
  });

  it('reads the job once for a signed-in user, and shows the real stage', async () => {
    const wrapper = mountToast();
    await flushPromises();
    expect(dive.loadStatus).toHaveBeenCalledOnce();
    expect(wrapper.text()).toContain(
      'account.paths.dive.toast.writing-title:{"job":"Technology director"}'
    );
    expect(wrapper.find('[role="progressbar"]').attributes('aria-valuenow')).toBe('25');
    expect(wrapper.text()).toContain('account.paths.dive.toast.step:{"n":1,"total":4}');
    expect(wrapper.find('[data-testid="path-dive-time-left"]').text()).toBe(
      'account.paths.dive.toast.minutes-left:{"count":2}'
    );
  });

  it('words the first stage for a user without a confirmed CV, and with one', async () => {
    const wrapper = mountToast();
    expect(wrapper.find('[data-testid="path-dive-stage"]').text()).toBe(
      'account.paths.dive.toast.stage.reading_jobs'
    );
    job.value = writing({ usesCvProfile: false });
    await nextTick();
    expect(wrapper.find('[data-testid="path-dive-stage"]').text()).toBe(
      'account.paths.dive.toast.stage.reading_jobs'
    );
    job.value = writing({ usesCvProfile: true });
    await nextTick();
    expect(wrapper.find('[data-testid="path-dive-stage"]').text()).toBe(
      'account.paths.dive.toast.stage.reading_cv'
    );
    job.value = writing({ stage: 'writing_actions', usesCvProfile: true });
    secondsLeft.value = 34;
    await nextTick();
    expect(wrapper.find('[data-testid="path-dive-stage"]').text()).toBe(
      'account.paths.dive.toast.stage.writing_actions'
    );
    expect(wrapper.find('[role="progressbar"]').attributes('aria-valuenow')).toBe('75');
    expect(wrapper.find('[data-testid="path-dive-time-left"]').text()).toBe(
      'account.paths.dive.toast.seconds-left:{"count":30}'
    );
    secondsLeft.value = 57;
    await nextTick();
    expect(wrapper.find('[data-testid="path-dive-time-left"]').text()).toBe(
      'account.paths.dive.toast.minutes-left:{"count":1}'
    );
    secondsLeft.value = 5;
    await nextTick();
    expect(wrapper.find('[data-testid="path-dive-time-left"]').text()).toBe(
      'account.paths.dive.toast.almost-done'
    );
  });

  it('sits bottom right on a computer and across the bottom on a phone, over the cookie banner', async () => {
    analyticsConsent.value = null;
    const wrapper = mountToast();
    const toast = (): string => wrapper.find('.toast').attributes('data-position') ?? '';
    expect(wrapper.find('.toast').attributes('data-z')).toBe('z-[110]');
    expect(toast()).toContain('left-4 right-4 sm:left-auto sm:right-6');
    expect(toast()).toContain('bottom-28 sm:bottom-36');
    analyticsConsent.value = 'denied';
    await nextTick();
    expect(toast()).toContain('bottom-4 sm:bottom-6');
  });

  it('hides while written without stopping the plan', async () => {
    const wrapper = mountToast();
    expect(wrapper.find('[data-testid="path-dive-close"]').text()).toBe(
      'account.paths.dive.toast.hide'
    );
    await wrapper.find('[data-testid="path-dive-close"]').trigger('click');
    expect(dive.hide).toHaveBeenCalled();
    expect(dive.dismiss).not.toHaveBeenCalled();
    visible.value = false;
    await nextTick();
    expect(wrapper.find('.toast').exists()).toBe(false);
  });

  it('opens a ready plan, and closing it dismisses it', async () => {
    job.value = writing({ status: 'ready', stage: null });
    const wrapper = mountToast();
    const link = wrapper.find('[data-testid="path-dive-see-plan"]');
    expect(link.attributes('href')).toBe('/account/paths/plan/2134__2133_1137');
    await link.trigger('click');
    expect(dive.dismiss).toHaveBeenCalledTimes(1);
    await wrapper.find('[data-testid="path-dive-close"]').trigger('click');
    expect(dive.dismiss).toHaveBeenCalledTimes(2);
  });

  it('says nothing was charged on a failure, and tries again', async () => {
    job.value = writing({ status: 'failed', stage: null });
    const wrapper = mountToast();
    expect(wrapper.text()).toContain('account.paths.dive.toast.failed-message');
    await wrapper.find('[data-testid="path-dive-retry"]').trigger('click');
    await flushPromises();
    expect(dive.retry).toHaveBeenCalled();
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);

    dive.retry.mockRejectedValueOnce(new Error('402'));
    await wrapper.find('[data-testid="path-dive-retry"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[role="alert"]').text()).toBe('No credits left');

    // a later plan that fails starts without the old refusal
    job.value = writing({ jobId: 'j2', status: 'failed', stage: null });
    await nextTick();
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  });

  it.each([
    ['signed out', (): void => void (user.value = null)],
    ['an admin', (): void => void (isAdmin.value = true)],
    ['accounts switched off', (): void => void (runtime.public.consumerAccountsEnabled = false)],
    ['on the US site while US accounts are off', (): void => void (locale.value = 'en-US')]
  ])('shows nothing and reads nothing when %s', (_, arrange) => {
    arrange();
    const wrapper = mountToast();
    expect(wrapper.find('.toast').exists()).toBe(false);
    expect(dive.loadStatus).not.toHaveBeenCalled();
  });
});
