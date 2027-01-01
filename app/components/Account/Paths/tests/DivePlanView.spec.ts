import { afterEach, describe, expect, it, vi } from 'vitest';
import { computed, ref, watch } from 'vue';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import type { VueWrapper } from '@vue/test-utils';
import type {
  PathDiveDetailResponse,
  PathDivePlan,
  PathDiveVersionView
} from '~~/shared/utils/pathDive';

vi.stubGlobal('computed', computed);
vi.stubGlobal('ref', ref);
vi.stubGlobal('watch', watch);
vi.stubGlobal('useId', () => 'plan');

const { default: divePlanView } = await import('../DivePlanView.vue');
enableAutoUnmount(afterEach);

const planOf = (tag: string, socs = ['2133', '1137']): PathDivePlan => ({
  totalTime: '4 to 7 years',
  totalTimeNote: 'it varies',
  moves: socs.map((soc) => ({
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

const version = (
  n: number,
  usedCvProfile: boolean,
  plan: PathDivePlan,
  extendedFrom: number | null = null
): PathDiveVersionView => ({
  version: n,
  plannedMoves: plan.moves.length,
  extendedFrom,
  usedCvProfile,
  plan,
  createdAt: ''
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
  plannedMoves: 2,
  versions: [version(1, true, planOf('v1'))],
  createdAt: '',
  updatedAt: '',
  ...extra
});

const mountView = (props: Record<string, unknown> = {}): VueWrapper =>
  mount(divePlanView, {
    props: { dive: diveOf(), rewriteCost: 2, ...props },
    global: {
      mocks: {
        $t: (key: string, params?: Record<string, unknown>): string =>
          params ? `${key}:${JSON.stringify(params)}` : key
      },
      components: {
        NuxtLink: { props: ['to'], template: '<a :href="JSON.stringify(to)"><slot /></a>' }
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

  it('writes it again at its price while nothing else is being written, with a top-up', async () => {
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
    await wrapper.setProps({ rewriting: false, rewriteCost: 3 });
    expect(button().text()).toBe('account.paths.dive.plan.rewrite:{"count":3}');
    expect(button().attributes('disabled')).toBeUndefined();
    expect(find(wrapper, 'dive-plan-rewrite-top-up').exists()).toBe(false);
    await wrapper.setProps({ topUp: 'rewrite' });
    expect(find(wrapper, 'dive-plan-rewrite-top-up').attributes('href')).toContain('#buy');
  });

  it('shows a new version once written, compares versions and picks a favourite', async () => {
    const wrapper = mountView({ currentSocCode: null });
    expect(
      find(wrapper, 'dive-plan-versions').findAll('[data-testid="dive-plan-version"]')
    ).toHaveLength(0);
    await wrapper.setProps({
      dive: diveOf({
        versionCount: 2,
        versions: [version(1, true, planOf('v1')), version(2, false, planOf('v2'))]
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

  describe('a part plan (openspec paths-dive-length)', () => {
    const STEPS = [
      { soc: '2133', title: 'IT system analyst', groupTitle: 'IT business analysts', overlap: 0.6 },
      { soc: '1137', title: 'Technology director', groupTitle: 'IT directors', overlap: 0.4 },
      {
        soc: '1150',
        title: 'Chief technology officer',
        groupTitle: 'Chief executives',
        overlap: 0.3
      },
      { soc: '1151', title: 'Board member', groupTitle: 'Directors', overlap: 0.2 }
    ];
    const SOCS = STEPS.map((step) => step.soc);
    const partDive = (extra: Partial<PathDiveDetailResponse> = {}): PathDiveDetailResponse =>
      diveOf({
        id: `2134__${SOCS.join('_')}`,
        socs: SOCS,
        segmentLengths: [2, 2],
        steps: STEPS,
        plannedMoves: 3,
        versions: [version(1, true, planOf('v1', SOCS.slice(0, 3)))],
        ...extra
      });
    const OPTIONS = [{ moves: 4, credits: 1 }];

    it('says how much it covers and lists the moves not planned yet', () => {
      const wrapper = mountView({ dive: partDive(), extendOptions: OPTIONS });
      // the route muted past the plan
      expect(
        find(wrapper, 'dive-plan-route')
          .findAll('[data-unplanned]')
          .map((step) => step.text())
      ).toEqual(['Board member']);
      expect(find(wrapper, 'dive-plan-coverage').text()).toBe(
        'account.paths.dive.plan.covers:{"planned":3,"total":4}'
      );
      expect(find(wrapper, 'dive-plan-total').text()).toContain(
        'account.paths.dive.plan.total-part:{"time":"4 to 7 years"}'
      );
      const unplanned = wrapper.findAll('[data-testid="dive-plan-unplanned-move"]');
      expect(unplanned.map((move) => move.text())).toEqual(['4Board member']);
      expect(wrapper.findAll('[data-testid="dive-plan-later-move"]')).toHaveLength(2);
    });

    it('extends it to the length chosen, at the gap price, and not while anything is written', async () => {
      const options = [
        { moves: 5, credits: 1 },
        { moves: 6, credits: 2 }
      ];
      const steps = [
        ...STEPS,
        { soc: '1152', title: 'Job 1152', groupTitle: 'G', overlap: 0.2 },
        { soc: '1153', title: 'Job 1153', groupTitle: 'G', overlap: 0.2 }
      ];
      const wrapper = mountView({
        dive: partDive({ steps, socs: steps.map((step) => step.soc) }),
        extendOptions: options
      });
      expect(find(wrapper, 'dive-plan-extend-5').text()).toBe(
        'account.paths.dive.plan.extend-to:{"moves":5,"cost":"account.paths.dive.cost:{\\"count\\":1}"}'
      );
      expect(find(wrapper, 'dive-plan-extend-6').text()).toContain(
        'account.paths.dive.plan.extend-all'
      );
      await find(wrapper, 'dive-plan-extend-6').find('input').setValue(true);
      await find(wrapper, 'dive-plan-extend-start').trigger('click');
      expect(wrapper.emitted('extend')).toEqual([[6]]);
      for (const state of [{ extending: true }, { rewriting: true }, { busy: true }]) {
        await wrapper.setProps({ extending: false, rewriting: false, busy: false, ...state });
        expect(find(wrapper, 'dive-plan-extend-start').attributes('disabled')).toBeDefined();
      }
      await wrapper.setProps({ extending: true, rewriting: false, busy: false });
      expect(find(wrapper, 'dive-plan-extend-start').text()).toBe(
        'account.paths.dive.plan.extending'
      );
      expect(find(wrapper, 'dive-plan-rewrite').attributes('disabled')).toBeDefined();
    });

    it('keeps a choice new prices still offer, picks the first when not, and offers a top-up', async () => {
      const wrapper = mountView({ dive: partDive(), extendOptions: OPTIONS });
      expect(find(wrapper, 'dive-plan-top-up').exists()).toBe(false);
      await wrapper.setProps({ extendOptions: [{ moves: 4, credits: 2 }], topUp: 'extend' });
      expect(find(wrapper, 'dive-plan-extend-start').attributes('disabled')).toBeUndefined();
      expect(find(wrapper, 'dive-plan-top-up').attributes('href')).toContain(
        '/account/paths/plan/2134__2133_1137_1150_1151'
      );
      // whole now: nothing to extend
      await wrapper.setProps({ extendOptions: [] });
      expect(find(wrapper, 'dive-plan-extend').exists()).toBe(false);
    });

    it('asks them to extend once they reach the end of what is planned', () => {
      const wrapper = mountView({
        dive: partDive(),
        extendOptions: OPTIONS,
        currentSocCode: '1150'
      });
      expect(find(wrapper, 'dive-plan-focus-title').text()).toBe('Board member');
      expect(find(wrapper, 'dive-plan-needs-extension').text()).toContain(
        'account.paths.dive.plan.extend-link'
      );
      expect(wrapper.findAll('[data-testid="dive-plan-action"]')).toHaveLength(0);
      // the focus move is in the panel, not listed again
      expect(find(wrapper, 'dive-plan-unplanned').exists()).toBe(false);
    });

    it('labels versions by length, and never makes a shorter one the favourite', async () => {
      const wrapper = mountView({
        dive: partDive({
          plannedMoves: 4,
          versionCount: 2,
          favouriteVersion: 2,
          versions: [
            version(1, true, planOf('v1', SOCS.slice(0, 3))),
            version(2, true, planOf('v2', SOCS), 3)
          ]
        })
      });
      const labels = wrapper.findAll('[data-testid="dive-plan-version"]').map((b) => b.text());
      expect(labels[0]).toBe('account.paths.dive.plan.version-moves:{"n":1,"moves":3}');
      expect(find(wrapper, 'dive-plan-coverage').exists()).toBe(false);
      const muted = (): string[] =>
        find(wrapper, 'dive-plan-route')
          .findAll('[data-unplanned]')
          .map((step) => step.text());
      expect(muted()).toEqual([]);
      await wrapper.findAll('[data-testid="dive-plan-version"]')[0]!.trigger('click');
      // the route mutes by the version shown, like its coverage line
      expect(muted()).toEqual(['Board member']);
      expect(find(wrapper, 'dive-plan-favourite').exists()).toBe(false);
      expect(find(wrapper, 'dive-plan-shorter-version').text()).toBe(
        'account.paths.dive.plan.shorter-version:{"planned":4}'
      );
      // reading the older version shows what it didn't cover
      expect(find(wrapper, 'dive-plan-coverage').exists()).toBe(true);
    });
  });
});
