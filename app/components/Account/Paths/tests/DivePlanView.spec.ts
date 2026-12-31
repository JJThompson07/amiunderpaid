import { afterEach, describe, expect, it, vi } from 'vitest';
import { computed, ref, watch } from 'vue';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import type { VueWrapper } from '@vue/test-utils';
import type { PathDiveDetailResponse, PathDivePlan } from '~~/shared/utils/pathDive';

vi.stubGlobal('computed', computed);
vi.stubGlobal('ref', ref);
vi.stubGlobal('watch', watch);
vi.stubGlobal('useId', () => 'plan');

const { default: divePlanView } = await import('../DivePlanView.vue');
enableAutoUnmount(afterEach);

const planOf = (tag: string): PathDivePlan => ({
  totalTime: '4 to 7 years',
  totalTimeNote: 'it varies',
  moves: ['2133', '1137'].map((soc) => ({
    soc,
    roughTime: `${soc} time`,
    actions: [
      {
        type: 'practise',
        summary: `${tag} ${soc} first`,
        detail: `${tag} ${soc} detail`,
        time: 'A few months',
        effort: 'low',
        skillGapsClosed: ['requirements']
      },
      {
        type: 'learn',
        summary: `${tag} ${soc} second`,
        detail: 'Learn it',
        time: '4–8 weeks',
        effort: 'medium',
        skillGapsClosed: []
      }
    ],
    watchOuts: [{ title: 'less hands-on', detail: 'Mostly meetings.' }]
  }))
});

const diveOf = (extra: Partial<PathDiveDetailResponse> = {}): PathDiveDetailResponse => ({
  id: '2134__2133_1137',
  socCode: '2134',
  socs: ['2133', '1137'],
  segmentLengths: [2],
  steps: [
    { soc: '2133', title: 'IT system analyst', groupTitle: 'IT business analysts', overlap: 0.6 },
    { soc: '1137', title: 'Technology director', groupTitle: 'IT directors', overlap: 0.4 }
  ],
  startTitle: 'Software developer',
  versionCount: 1,
  favouriteVersion: 1,
  rewritesLeft: 2,
  versions: [{ version: 1, usedCvProfile: true, plan: planOf('v1'), createdAt: '' }],
  createdAt: '',
  updatedAt: '',
  ...extra
});

const mountView = (props: Record<string, unknown> = {}): VueWrapper =>
  mount(divePlanView, {
    props: { dive: diveOf(), ...props },
    global: {
      mocks: {
        $t: (key: string, params?: Record<string, unknown>): string =>
          params ? `${key}:${JSON.stringify(params)}` : key
      }
    }
  });

const find = (wrapper: VueWrapper, id: string): ReturnType<VueWrapper['find']> =>
  wrapper.find(`[data-testid="${id}"]`);

describe('Account/Paths/DivePlanView (openspec paths-dive, Version C)', () => {
  it('puts the first move in focus, Start here on its first action, the rest after', async () => {
    const wrapper = mountView();
    expect(find(wrapper, 'dive-plan-focus-title').text()).toBe('IT system analyst');
    const actions = wrapper.findAll('[data-testid="dive-plan-action"]');
    expect(actions).toHaveLength(2);
    expect(actions[0]!.find('[data-testid="dive-plan-start-here"]').exists()).toBe(true);
    expect(actions[1]!.find('[data-testid="dive-plan-start-here"]').exists()).toBe(false);
    expect(actions[0]!.text()).toContain('v1 2133 detail');
    expect(wrapper.findAll('[data-testid="dive-plan-watch-out"]')).toHaveLength(1);
    const later = wrapper.findAll('[data-testid="dive-plan-later-move"]');
    expect(later).toHaveLength(1);
    expect(later[0]!.text()).toContain('Technology director');
    expect(later[0]!.find('[data-testid="dive-plan-done"]').exists()).toBe(false);
    expect(find(wrapper, 'dive-plan-climb').text()).toContain('"job":"Technology director"');
    expect(find(wrapper, 'dive-plan-disclaimer').text()).toBe('account.paths.dive.plan.written-cv');

    // the later move's detail opens in place
    const detail = find(wrapper, 'dive-plan-detail');
    expect(detail.classes()).toContain('grid-rows-[0fr]');
    await find(wrapper, 'dive-plan-show-detail').trigger('click');
    expect(detail.classes()).toContain('grid-rows-[1fr]');
    await find(wrapper, 'dive-plan-show-detail').trigger('click');
    expect(detail.classes()).toContain('grid-rows-[0fr]');
  });

  it('moves the focus on once their job is the first move’s, and says when they’ve got there', async () => {
    const wrapper = mountView({ currentSocCode: '2133' });
    expect(find(wrapper, 'dive-plan-focus-title').text()).toBe('Technology director');
    const later = wrapper.findAll('[data-testid="dive-plan-later-move"]');
    expect(later[0]!.text()).toContain('IT system analyst');
    expect(later[0]!.find('[data-testid="dive-plan-done"]').exists()).toBe(true);

    await wrapper.setProps({ currentSocCode: '1137' });
    expect(find(wrapper, 'dive-plan-reached').exists()).toBe(true);
    expect(wrapper.findAll('[data-testid="dive-plan-action"]')).toHaveLength(0);
    expect(wrapper.findAll('[data-testid="dive-plan-later-move"]')).toHaveLength(2);
  });

  it('writes it again while rewrites are left and nothing else is being written', async () => {
    const wrapper = mountView();
    const button = (): ReturnType<VueWrapper['find']> => find(wrapper, 'dive-plan-rewrite');
    expect(button().text()).toBe('account.paths.dive.plan.rewrite:{"count":2}');
    await button().trigger('click');
    expect(wrapper.emitted('rewrite')).toHaveLength(1);
    await wrapper.setProps({ busy: true });
    expect(button().attributes('disabled')).toBeDefined();
    await wrapper.setProps({ busy: false, rewriting: true });
    expect(button().text()).toBe('account.paths.dive.writing');
    expect(button().attributes('disabled')).toBeDefined();
    await wrapper.setProps({ rewriting: false, dive: diveOf({ rewritesLeft: 0 }) });
    expect(button().attributes('disabled')).toBeDefined();
  });

  it('shows a new version once written, compares versions and picks a favourite', async () => {
    const wrapper = mountView({ currentSocCode: null });
    expect(
      find(wrapper, 'dive-plan-versions').findAll('[data-testid="dive-plan-version"]')
    ).toHaveLength(0);
    await wrapper.setProps({
      dive: diveOf({
        versionCount: 2,
        rewritesLeft: 1,
        versions: [
          { version: 1, usedCvProfile: true, plan: planOf('v1'), createdAt: '' },
          { version: 2, usedCvProfile: false, plan: planOf('v2'), createdAt: '' }
        ]
      }),
      error: 'Something went wrong.'
    });
    expect(wrapper.findAll('[data-testid="dive-plan-action"]')[0]!.text()).toContain('v2 2133');
    expect(find(wrapper, 'dive-plan-disclaimer').text()).toBe(
      'account.paths.dive.plan.written-jobs'
    );
    expect(wrapper.find('[role="alert"]').text()).toBe('Something went wrong.');
    await find(wrapper, 'dive-plan-favourite').trigger('click');
    expect(wrapper.emitted('favourite')).toEqual([[2]]);

    await wrapper.findAll('[data-testid="dive-plan-version"]')[0]!.trigger('click');
    expect(wrapper.findAll('[data-testid="dive-plan-action"]')[0]!.text()).toContain('v1 2133');
    expect(find(wrapper, 'dive-plan-is-favourite').exists()).toBe(true);
  });

  it('falls back to the favourite for a version that isn’t there, and shows nothing for no plan', async () => {
    const wrapper = mountView({
      dive: diveOf({ favouriteVersion: 3 })
    });
    expect(wrapper.findAll('[data-testid="dive-plan-action"]')[0]!.text()).toContain('v1');
    await wrapper.setProps({ dive: diveOf({ versions: [], steps: [] }) });
    expect(wrapper.findAll('[data-testid="dive-plan-action"]')).toHaveLength(0);
  });
});
