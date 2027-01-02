import { afterEach, describe, expect, it, vi } from 'vitest';
import { computed, ref, watch } from 'vue';
import { createReusableTemplate } from '@vueuse/core';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import type { VueWrapper } from '@vue/test-utils';
import { familyAreaPalette, type PathAreaGroupView, pathKeyOf } from '~/helpers/pathsView';
import type { CareerPathView } from '~~/shared/utils/skills';

vi.stubGlobal('computed', computed);
vi.stubGlobal('ref', ref);
vi.stubGlobal('watch', watch);
vi.stubGlobal('createReusableTemplate', createReusableTemplate);
vi.stubGlobal('useId', () => 'list');
vi.stubGlobal('useI18n', () => ({ t: (key: string): string => key }));
vi.stubGlobal('usePathCompare', () => ({ openCompare: vi.fn() }));
vi.stubGlobal('useCareerPaths', () => ({ careerPaths: ref(null) }));

const { default: pathList } = await import('../PathList.vue');
enableAutoUnmount(afterEach);

const route = (socs: string[], label: CareerPathView['label']): CareerPathView => ({
  steps: socs.map((soc) => ({
    soc,
    title: `Job ${soc}`,
    groupTitle: `Group ${soc}`,
    overlap: 0.4,
    typicalPay: 50_000,
    typicalPayNational: false,
    payChange: null,
    payChangePct: null
  })),
  label,
  weakestOverlap: 0.4,
  endPay: 50_000,
  gainOverUserPct: null
});

const finance = [route(['2421'], 'strong'), route(['2422'], 'strong')];
const managers = [route(['1131'], 'good')];
const groups: PathAreaGroupView[] = [
  {
    group: 'strong',
    routeCount: 7,
    areas: [
      {
        key: 'strong:242',
        group: 'strong',
        familyCode: '242',
        title: 'Finance professionals',
        total: 7,
        expanded: false,
        palette: familyAreaPalette('strong', '242', 'uk'),
        paths: finance
      }
    ]
  },
  {
    group: 'good',
    routeCount: 1,
    areas: [
      {
        key: 'good:113',
        group: 'good',
        familyCode: '113',
        title: '',
        total: 1,
        expanded: false,
        palette: familyAreaPalette('good', '113', 'uk'),
        paths: managers
      }
    ]
  }
];

const mountList = (props: Record<string, unknown> = {}): VueWrapper =>
  mount(pathList, {
    props: {
      paths: [...finance, ...managers],
      userJobTitle: 'Accountant',
      userPay: 45_000,
      currency: 'GBP',
      country: 'uk',
      ...props
    },
    global: {
      mocks: {
        $t: (key: string, params?: Record<string, unknown>): string =>
          params ? `${key}:${JSON.stringify(params)}` : key
      }
    }
  });

const all = (wrapper: VueWrapper, id: string): ReturnType<VueWrapper['findAll']> =>
  wrapper.findAll(`[data-testid="${id}"]`);

describe('Account/Paths/PathList (openspec paths-grouped-web)', () => {
  it('draws one plain list without groups, the first row open', () => {
    const wrapper = mountList();
    expect(all(wrapper, 'paths-group')).toHaveLength(0);
    expect(all(wrapper, 'paths-list')).toHaveLength(1);
    expect(all(wrapper, 'path-row')).toHaveLength(3);
    expect(all(wrapper, 'path-toggle')[0]!.attributes('aria-expanded')).toBe('true');
    expect(all(wrapper, 'path-area')).toHaveLength(0);
  });

  it('puts the rows under group (h3) and family (h4) headings, in their colours', () => {
    const wrapper = mountList({ groups });
    const headings = wrapper.findAll('h3').map((h) => h.text());
    expect(headings[0]).toContain('account.paths.groups.name.strong');
    expect(headings[1]).toContain('account.paths.groups.name.good');
    const areas = all(wrapper, 'paths-area');
    expect(areas.map((area) => area.find('h4').text())).toEqual([
      'account.paths.groups.fit.strong · Finance professionals',
      // a job with no family still has a heading
      'account.paths.groups.fit.good · account.paths.groups.no-family'
    ]);
    expect(areas[0]!.findAll('[data-testid="path-row"]')).toHaveLength(2);
    expect(areas[1]!.find('[data-testid="paths-area-title"]').attributes('style')).toContain(
      'color'
    );
    // only the first row of all starts open, and each row's panel id is its own
    const toggles = all(wrapper, 'path-toggle');
    expect(toggles.map((toggle) => toggle.attributes('aria-expanded'))).toEqual([
      'true',
      'false',
      'false'
    ]);
    expect(new Set(toggles.map((toggle) => toggle.attributes('aria-controls'))).size).toBe(3);
  });

  it('offers Show all in an area with more than its top 5, and says which it toggles', async () => {
    const wrapper = mountList({ groups });
    const toggles = all(wrapper, 'paths-area-toggle');
    expect(toggles).toHaveLength(1);
    expect(toggles[0]!.text()).toBe('account.paths.groups.show-all:{"count":7}');
    expect(toggles[0]!.attributes('aria-expanded')).toBe('false');
    // each area's button says which area it opens
    expect(toggles[0]!.attributes('aria-label')).toBe(
      'account.paths.groups.show-all-label:{"fit":"account.paths.groups.fit.strong","family":"Finance professionals","count":7}'
    );
    await toggles[0]!.trigger('click');
    expect(wrapper.emitted('toggleArea')).toEqual([['strong:242']]);

    const expanded = mountList({
      groups: [{ ...groups[0]!, areas: [{ ...groups[0]!.areas[0]!, expanded: true }] }]
    });
    expect(all(expanded, 'paths-area-toggle')[0]!.text()).toBe(
      'account.paths.groups.top:{"count":5}'
    );
  });

  it('labels each row with its area beside the web', () => {
    const wrapper = mountList({
      areaLabels: { [pathKeyOf(finance[0]!)]: 'Most suited · Finance professionals' }
    });
    const labels = all(wrapper, 'path-area');
    expect(labels).toHaveLength(1);
    expect(labels[0]!.text()).toBe('Most suited · Finance professionals');
  });
});
