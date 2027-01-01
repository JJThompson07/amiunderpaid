// The report building blocks (openspec report-framework): the area card in both styles, the PDF
// panel's preview and style choice, the share panel and the versions view.
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import type { DOMWrapper, VueWrapper } from '@vue/test-utils';
import { fixtureDetail, fixtureScore } from '~~/shared/utils/tests/fixtures/cvScoreReport';
import {
  fixturePath,
  fixturePathDetail,
  fixtureReportPlan
} from '~~/shared/utils/tests/fixtures/pathReport';
import type { PaidReportDetail } from '~~/shared/utils/reports';

vi.stubGlobal('ref', ref);
vi.stubGlobal('computed', computed);
vi.stubGlobal('onBeforeUnmount', onBeforeUnmount);
vi.stubGlobal('watch', watch);
const translate = (key: string, params?: Record<string, unknown>, plural?: number): string =>
  `${key}${params ? JSON.stringify(params) : ''}${plural === undefined ? '' : `#${plural}`}`;
vi.stubGlobal('useI18n', () => ({ t: translate }));
const renderShareImageBlob = vi.fn(async () => new Blob(['png'], { type: 'image/png' }));
const shareOrDownloadImage = vi.fn(async () => 'shared');
vi.mock('~/helpers/shareImage', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  renderShareImageBlob,
  shareOrDownloadImage
}));
const triggerBlobDownload = vi.fn();
vi.mock('~/helpers/reportView', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  triggerBlobDownload
}));

const { default: areaCard } = await import('../AreaCard.vue');
const { default: areaIcon } = await import('../AreaIcon.vue');
const { default: splitBar } = await import('../SplitBar.vue');
const { default: gauge } = await import('../Gauge.vue');
const { default: atAGlance } = await import('../AtAGlanceCard.vue');
const { default: publicAreas } = await import('../PublicAreas.vue');
const { default: pdfModal } = await import('../PdfModal.vue');
const { default: shareModal } = await import('../ShareModal.vue');
const { default: deleteModal } = await import('../DeleteModal.vue');
const { default: versionsView } = await import('../VersionsView.vue');
const { default: pathPdfPages } = await import('../PathPdfPages.vue');
const { default: pathPdfBlock } = await import('../PathPdfBlock.vue');
const { default: pathReport } = await import('../PathReport.vue');
const { default: pathPlanSummary } = await import('../PathPlanSummary.vue');

const global = {
  mocks: { $t: translate },
  components: {
    AccountReportsAreaIcon: areaIcon,
    AccountReportsSplitBar: splitBar,
    AccountReportsGauge: gauge,
    AccountReportsPathPdfPages: pathPdfPages,
    AccountReportsPathPdfBlock: pathPdfBlock,
    AccountReportsPathPlanSummary: pathPlanSummary,
    AccountPathsPathList: { props: ['paths'], template: '<div data-testid="path-list-stub" />' },
    NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
    'i18n-t': {
      props: ['keypath'],
      template: '<span :data-keypath="keypath"><slot name="link" /></span>'
    }
  }
};

const testId = (wrapper: VueWrapper, id: string): DOMWrapper<Element> =>
  wrapper.find(`[data-testid="${id}"]`);
const all = (wrapper: VueWrapper, id: string): DOMWrapper<Element>[] =>
  wrapper.findAll(`[data-testid="${id}"]`);

afterEach(() => {
  vi.clearAllMocks();
});

describe('AreaCard', () => {
  const achievements = (): ReturnType<typeof fixtureScore>['areas'][number] =>
    fixtureScore().areas.find((area) => area.id === 'achievements')!;

  it('draws Bold as a coloured card with ✓ lines before the −n lines, biggest loss first', () => {
    const area = achievements();
    const wrapper = mount(areaCard, { props: { area, reportStyle: 'bold' }, global });
    const card = testId(wrapper, 'report-area-card');
    expect(card.attributes('style')).toContain('linear-gradient');
    expect(card.attributes('data-style')).toBe('bold');
    expect(all(wrapper, 'report-area-hit')).toHaveLength(area.highlights!.length);
    const misses = all(wrapper, 'report-area-miss').map((item) => item.text());
    const lost = area.reasons
      .filter((reason) => reason.pointsLost > 0)
      .map((reason) => reason.pointsLost)
      .sort((a, b) => b - a);
    expect(misses).toHaveLength(lost.length);
    expect(misses[0]).toContain(`account.reports.area.lost{"points":${lost[0]}}`);
    expect(testId(wrapper, 'report-area-score').text()).toBe(`${area.score}/${area.maxScore}`);
    expect(wrapper.find('[data-kind="earned"]').classes()).toContain('bg-white');
  });

  it('draws Light as a white card with a teal and amber bar', () => {
    const wrapper = mount(areaCard, {
      props: { area: achievements(), reportStyle: 'light' },
      global
    });
    expect(testId(wrapper, 'report-area-card').attributes('style')).toBeUndefined();
    expect(wrapper.find('[data-kind="earned"]').classes()).toContain('bg-primary-500');
    expect(wrapper.find('[data-kind="missed"]').classes()).toContain('bg-warning-200');
    expect(testId(wrapper, 'report-area-strength').classes().join(' ')).toMatch(
      /bg-(warning|primary|positive)-100/
    );
  });

  it('falls back to a points line for a score from before ✓ lines, and says when nothing was lost', () => {
    const area = { ...achievements(), score: 30, maxScore: 30, reasons: [], highlights: undefined };
    const wrapper = mount(areaCard, { props: { area }, global });
    expect(all(wrapper, 'report-area-hit')[0]!.text()).toContain('highlights.fallback-full');
    const empty = mount(areaCard, {
      props: { area: { ...area, score: 0, highlights: [] }, reportStyle: 'light' },
      global
    });
    expect(empty.text()).toContain('account.reports.area.nothing-lost');
  });
});

describe('Gauge, glance and public areas', () => {
  it('labels the gauge with the score and clamps the arc', () => {
    const wrapper = mount(gauge, { props: { total: 120, onDark: true }, global });
    expect(testId(wrapper, 'report-gauge').attributes('aria-label')).toBe(
      'account.reports.gauge.label{"total":120}'
    );
    expect(wrapper.findAll('path')[1]!.attributes('stroke-dashoffset')).toBe('0');
  });

  it('shows the strongest area, the most to gain and what the fixes are worth', () => {
    const wrapper = mount(atAGlance, { props: { score: fixtureScore() }, global });
    expect(wrapper.text()).toContain('account.reports.glance.strongest');
    expect(wrapper.text()).toContain('account.reports.glance.most-to-gain');
    expect(testId(wrapper, 'report-glance-fixes').text()).toContain('fixes-gain');
    const perfect = fixtureScore();
    const none = mount(atAGlance, {
      props: {
        score: {
          ...perfect,
          topFixes: [],
          areas: perfect.areas.map((area) => ({ ...area, reasons: [] }))
        }
      },
      global
    });
    expect(testId(none, 'report-glance-fixes').text()).toContain('fixes-none');
  });

  it('lists public areas with one missed block, never a reason', () => {
    const areas = [
      { id: 'skills', score: 17, maxScore: 20 },
      { id: 'timeline', score: 15, maxScore: 15 }
    ];
    const wrapper = mount(publicAreas, { props: { areas }, global });
    const bars = wrapper.findAll('[data-testid="report-split-bar"]');
    expect(bars[0]!.findAll('[data-kind="missed"]')).toHaveLength(1);
    expect(bars[1]!.findAll('[data-kind="missed"]')).toHaveLength(0);
    expect(wrapper.text()).not.toContain('reasons');
  });
});

describe('PdfModal', () => {
  const mountPdf = (props: Record<string, unknown> = {}): VueWrapper =>
    mount(pdfModal, { props: { detail: fixtureDetail(), name: 'Sam Taylor', ...props }, global });

  it('starts on the style being viewed and previews page 1 with the name', () => {
    const wrapper = mountPdf({ initialStyle: 'light' });
    expect(testId(wrapper, 'report-pdf-preview').attributes('data-style')).toBe('light');
    expect((testId(wrapper, 'report-pdf-style-light').element as HTMLInputElement).checked).toBe(
      true
    );
    expect(testId(wrapper, 'report-pdf-prepared').text()).toContain('"name":"Sam Taylor"');
    expect(testId(wrapper, 'report-pdf-page-1').exists()).toBe(true);
    expect(testId(wrapper, 'report-pdf-past').exists()).toBe(false);
  });

  it('previews page 2’s five cards, the past scores and no name', async () => {
    const wrapper = mountPdf({ includePast: true, name: null });
    expect(testId(wrapper, 'report-pdf-past').exists()).toBe(true);
    expect(testId(wrapper, 'report-pdf-prepared').text()).toContain('prepared-on');
    await testId(wrapper, 'report-pdf-tab-2').trigger('click');
    expect(all(wrapper, 'report-pdf-card')).toHaveLength(5);
    expect(all(wrapper, 'report-pdf-card')[0]!.attributes('style')).toContain('background');
  });

  it('downloads in the style picked, shows an error and closes', async () => {
    const wrapper = mountPdf({ error: 'Too many' });
    await testId(wrapper, 'report-pdf-style-light').setValue(true);
    expect(testId(wrapper, 'report-pdf-preview').attributes('data-style')).toBe('light');
    await testId(wrapper, 'report-pdf-tab-2').trigger('click');
    expect(all(wrapper, 'report-pdf-card')[0]!.attributes('style')).toBeUndefined();
    await testId(wrapper, 'report-pdf-download').trigger('click');
    expect(wrapper.emitted('download')).toEqual([['light']]);
    expect(testId(wrapper, 'report-pdf-error').text()).toBe('Too many');
    await testId(wrapper, 'report-pdf-close').trigger('click');
    expect(wrapper.emitted('close')).toHaveLength(1);
    const busy = mountPdf({ downloading: true });
    expect(testId(busy, 'report-pdf-download').attributes('disabled')).toBeDefined();
  });
});

describe('ShareModal', () => {
  const sharing = {
    enabled: false,
    publicId: null,
    showName: false,
    enabledAt: null,
    version: null
  };
  const mountShare = (props: Record<string, unknown> = {}): VueWrapper =>
    mount(shareModal, {
      props: {
        detail: { ...fixtureDetail(), sharing },
        displayName: 'Sam',
        origin: 'https://www.amiunderpaid.co.uk',
        update: vi.fn(async () => undefined),
        ...props
      },
      global
    });

  it('is anonymous by default and the link starts off', () => {
    const wrapper = mountShare();
    expect(testId(wrapper, 'report-share-who').text()).toBe(
      'account.reports.share.image-anonymous'
    );
    expect(testId(wrapper, 'report-share-link').exists()).toBe(false);
    expect(testId(wrapper, 'report-share-link-off').text()).toBe(
      'account.reports.share.link-never-on'
    );
    expect(testId(wrapper, 'report-share-version').exists()).toBe(false);
  });

  it('shows the display name when ticked, and the live link with Copy', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const wrapper = mountShare({
      detail: {
        ...fixtureDetail(),
        sharing: {
          ...sharing,
          enabled: true,
          publicId: 'k7Qx2mVb9TzL4pWn',
          showName: true,
          enabledAt: 'x'
        }
      }
    });
    expect(testId(wrapper, 'report-share-who').text()).toContain('"name":"Sam"');
    expect(testId(wrapper, 'report-share-link').text()).toBe(
      'www.amiunderpaid.co.uk/r/k7Qx2mVb9TzL4pWn'
    );
    await testId(wrapper, 'report-share-copy').trigger('click');
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith('https://www.amiunderpaid.co.uk/r/k7Qx2mVb9TzL4pWn');
    expect(testId(wrapper, 'report-share-copy').text()).toContain('copied');
    // a second copy a second later still shows "copied" for two seconds from then
    vi.useFakeTimers();
    try {
      await testId(wrapper, 'report-share-copy').trigger('click');
      await vi.advanceTimersByTimeAsync(1000);
      await testId(wrapper, 'report-share-copy').trigger('click');
      await vi.advanceTimersByTimeAsync(1500);
      expect(testId(wrapper, 'report-share-copy').text()).toContain('copied');
      await vi.advanceTimersByTimeAsync(600);
      expect(testId(wrapper, 'report-share-copy').text()).not.toContain('copied');
      wrapper.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it('sends each change and shows the off message once the link was on', async () => {
    const update = vi.fn(async () => undefined);
    const wrapper = mountShare({ update });
    await testId(wrapper, 'report-share-show-name').setValue(true);
    await testId(wrapper, 'report-share-link-switch').setValue(true);
    await flushPromises();
    expect(update.mock.calls).toEqual([[{ showName: true }], [{ publicEnabled: true }]]);
    expect(testId(wrapper, 'report-share-link-off').text()).toBe('account.reports.share.link-off');
  });

  it('shows the server’s message, or a general one, when a change fails', async () => {
    const wrapper = mountShare({
      update: vi.fn(async () => Promise.reject(new Error('Too many')))
    });
    await testId(wrapper, 'report-share-link-switch').setValue(true);
    await flushPromises();
    expect(testId(wrapper, 'report-share-error').text()).toBe('Too many');
    // nothing was saved: the switch goes back, and the old link isn't called off
    expect((testId(wrapper, 'report-share-link-switch').element as HTMLInputElement).checked).toBe(
      false
    );
    expect(testId(wrapper, 'report-share-link-off').text()).toBe(
      'account.reports.share.link-never-on'
    );
    const plain = mountShare({ update: vi.fn(async () => Promise.reject(new Error(''))) });
    await testId(plain, 'report-share-show-name').setValue(true);
    await flushPromises();
    expect(testId(plain, 'report-share-error').text()).toBe('account.reports.share.update-error');
    expect((testId(plain, 'report-share-show-name').element as HTMLInputElement).checked).toBe(
      false
    );
  });

  it('shares or downloads the image, and says when it could not be made', async () => {
    const wrapper = mountShare();
    await testId(wrapper, 'report-share-image-share').trigger('click');
    await flushPromises();
    expect(shareOrDownloadImage).toHaveBeenCalledTimes(1);
    await testId(wrapper, 'report-share-image-download').trigger('click');
    await flushPromises();
    expect(triggerBlobDownload).toHaveBeenCalledWith(
      expect.any(Blob),
      'account.reports.share.image-filename.png'
    );
    renderShareImageBlob.mockRejectedValueOnce(new Error('no canvas'));
    await testId(wrapper, 'report-share-image-download').trigger('click');
    await flushPromises();
    expect(testId(wrapper, 'report-share-error').text()).toBe('account.reports.share.image-error');
    await testId(wrapper, 'report-share-close').trigger('click');
    expect(wrapper.emitted('close')).toHaveLength(1);
  });

  it('lets a paid report pick the version it shares, starting on the favourite', async () => {
    const update = vi.fn(async () => undefined);
    const wrapper = mountShare({ detail: PAID, update });
    const select = testId(wrapper, 'report-share-version');
    expect((select.element as HTMLSelectElement).value).toBe('3');
    expect(testId(wrapper, 'report-share-image').exists()).toBe(true);
    await select.setValue('1');
    await flushPromises();
    expect(update).toHaveBeenCalledWith({ sharedVersion: 1 });
    const failing = mountShare({
      detail: PAID,
      update: vi.fn(async () => Promise.reject(new Error('Too many')))
    });
    await testId(failing, 'report-share-version').setValue('1');
    await flushPromises();
    expect((testId(failing, 'report-share-version').element as HTMLSelectElement).value).toBe('3');
    const missing = mountShare({ detail: { ...PAID, sharing: { ...PAID.sharing, version: 9 } } });
    expect(testId(missing, 'report-share-image').exists()).toBe(false);
    const noScore = mountShare({ detail: { ...PAID, versions: [] } });
    expect(testId(noScore, 'report-share-image').exists()).toBe(false);
  });
});

const version = (
  n: number,
  depth: 'deeper' | 'deepest' | null
): PaidReportDetail['versions'][number] =>
  ({
    version: n,
    depth,
    creditsSpent: 4,
    tone: null,
    headline: { total: 60 + n, areas: [] },
    payload: {},
    createdAt: `2026-12-2${n}T10:00:00.000Z`
  }) as PaidReportDetail['versions'][number];

const PAID = {
  kind: 'paid',
  report: {
    id: 'r1',
    toolId: 'climb_job_title',
    title: 'Data analyst to product analyst',
    isPaid: true,
    paidCredits: 4,
    paidDepth: 'deeper',
    versionCount: 3,
    favouriteVersion: 3,
    total: 63,
    shared: false,
    createdAt: '2026-12-20T10:00:00.000Z',
    updatedAt: '2026-12-22T10:00:00.000Z'
  },
  sharing: { enabled: false, publicId: null, showName: false, enabledAt: null, version: null },
  versions: [version(1, 'deeper'), version(2, null), version(3, 'deepest')],
  regenerationsLeft: 0
} as PaidReportDetail;

describe('VersionsView', () => {
  it('compares the first version with the favourite and marks the favourite', async () => {
    const wrapper = mount(versionsView, { props: { detail: PAID }, global });
    const cards = all(wrapper, 'report-version-card');
    expect(cards.map((card) => card.attributes('data-version'))).toEqual(['1', '3']);
    expect(cards[1]!.find('[data-testid="report-version-favourite"]').exists()).toBe(true);
    expect(testId(wrapper, 'report-versions-regenerate').text()).toBe(
      'account.reports.versions.regenerate-none'
    );
    await cards[0]!.find('[data-testid="report-version-make-favourite"]').trigger('click');
    expect(wrapper.emitted('favourite')).toEqual([[1]]);
    await testId(wrapper, 'report-versions-share').trigger('click');
    expect(wrapper.emitted('share')).toHaveLength(1);
  });

  it('dates the versions the US way for a US account', () => {
    const uk = mount(versionsView, { props: { detail: PAID }, global });
    const us = mount(versionsView, { props: { detail: PAID, country: 'usa' }, global });
    expect(uk.text()).toContain('21 Dec 2026');
    expect(us.text()).toContain('Dec 21, 2026');
  });

  it('shows one card when both sides pick the same version, and the regenerations left', async () => {
    const wrapper = mount(versionsView, {
      props: {
        detail: { ...PAID, regenerationsLeft: 2, report: { ...PAID.report, favouriteVersion: 1 } }
      },
      global
    });
    expect(
      all(wrapper, 'report-version-card').map((card) => card.attributes('data-version'))
    ).toEqual(['3', '1']);
    await testId(wrapper, 'report-versions-left').setValue(1);
    expect(all(wrapper, 'report-version-card')).toHaveLength(1);
    expect(testId(wrapper, 'report-versions-regenerate').text()).toContain('"left":2');
  });

  it('leaves the depth out of a version that has none recorded', () => {
    const versions = PAID.versions.map((entry) =>
      entry.version === 1 ? { ...entry, depth: null } : entry
    );
    const wrapper = mount(versionsView, { props: { detail: { ...PAID, versions } }, global });
    const options = testId(wrapper, 'report-versions-left').findAll('option');
    expect(options[0]!.text()).toBe('account.reports.versions.version{"version":1}');
    expect(options[1]!.text()).toBe('account.reports.versions.version{"version":2}');
    expect(options[2]!.text()).toContain('account.reports.versions.version-option');
    const metaLines = all(wrapper, 'report-version-meta').map((meta) => meta.text());
    expect(metaLines[0]).not.toContain('version-meta');
    expect(metaLines[1]).toContain('account.reports.versions.version-meta');
  });
});

describe('DeleteModal', () => {
  it('warns that a paid report’s credits don’t come back, and confirms or keeps', async () => {
    const wrapper = mount(deleteModal, { props: { isPaid: true, error: 'Failed' }, global });
    expect(testId(wrapper, 'report-delete-credits').exists()).toBe(true);
    expect(testId(wrapper, 'report-delete-error').text()).toBe('Failed');
    await testId(wrapper, 'report-delete-confirm').trigger('click');
    await testId(wrapper, 'report-delete-keep').trigger('click');
    expect(wrapper.emitted('confirm')).toHaveLength(1);
    expect(wrapper.emitted('cancel')).toHaveLength(1);
    const free = mount(deleteModal, { props: { deleting: true }, global });
    expect(testId(free, 'report-delete-cv-note').exists()).toBe(true);
    expect(testId(free, 'report-delete-confirm').attributes('disabled')).toBeDefined();
  });
});

// ---- Define Your Path (openspec paths-gaps-and-report) ----

describe('the Define Your Path report in the modals', () => {
  it('previews the path PDF’s two pages, in the report’s currency, with its gaps and kept paths', async () => {
    const wrapper = mount(pdfModal, {
      props: { detail: fixturePathDetail(), name: 'Sam Taylor' },
      global
    });
    const first = testId(wrapper, 'report-pdf-page-1');
    expect(first.text()).toContain('account.reports.path.headline');
    expect(first.text()).toContain('£');
    expect(all(wrapper, 'report-pdf-path-block')).toHaveLength(1);
    await testId(wrapper, 'report-pdf-tab-2').trigger('click');
    expect(testId(wrapper, 'report-pdf-page-2').text()).toContain(
      'account.reports.path.kept-title'
    );
    // the kept path that is also the chosen path shows once, under the chosen path
    expect(all(wrapper, 'report-pdf-path-block')).toHaveLength(1);
    await testId(wrapper, 'report-pdf-download').trigger('click');
    expect(wrapper.emitted('download')).toEqual([['bold']]);
  });

  it('previews a path PDF with nothing chosen or kept, in dollars for a US tree', async () => {
    const wrapper = mount(pdfModal, {
      props: {
        detail: fixturePathDetail({
          chosenPath: null,
          keptPaths: [],
          topPaths: [],
          country: 'usa',
          currency: 'USD'
        }),
        initialStyle: 'light'
      },
      global
    });
    expect(testId(wrapper, 'report-pdf-page-1').text()).toContain(
      'account.reports.path.chosen-empty'
    );
    await testId(wrapper, 'report-pdf-tab-2').trigger('click');
    expect(testId(wrapper, 'report-pdf-page-2').text()).toContain(
      'account.reports.path.kept-empty'
    );
  });

  it('shares the route by official names, with the national end pay until unticked', async () => {
    const update = vi.fn(async () => undefined);
    const detail = fixturePathDetail();
    const wrapper = mount(shareModal, {
      props: { detail, displayName: 'Sam', origin: 'https://www.amiunderpaid.co.uk', update },
      global
    });
    expect(testId(wrapper, 'report-share-route').text()).toBe('Programmers → Job 2133 → Job 2136');
    expect(testId(wrapper, 'report-share-path-extras').text()).toContain('£55,000');
    expect(wrapper.text()).not.toContain('Senior developer');
    const showPay = testId(wrapper, 'report-share-show-pay');
    expect((showPay.element as HTMLInputElement).checked).toBe(true);
    (showPay.element as HTMLInputElement).checked = false;
    await showPay.trigger('change');
    expect(update).toHaveBeenCalledWith({ showPay: false });
    await wrapper.setProps({
      detail: { ...detail, sharing: { ...detail.sharing, showPay: false } }
    });
    expect(testId(wrapper, 'report-share-path-extras').text()).not.toContain('£');
    await testId(wrapper, 'report-share-image-download').trigger('click');
    await flushPromises();
    expect(renderShareImageBlob).toHaveBeenCalledWith(expect.objectContaining({ kind: 'path' }));
  });

  it('puts the switch back when a pay change fails, and says when no path is chosen', async () => {
    const update = vi.fn(async () => {
      throw new Error('Nope');
    });
    const wrapper = mount(shareModal, {
      props: {
        detail: fixturePathDetail({ chosenPath: null }),
        origin: 'https://www.amiunderpaid.co.uk',
        update
      },
      global
    });
    expect(wrapper.text()).toContain('account.reports.share.path-image-empty');
    const showPay = testId(wrapper, 'report-share-show-pay');
    (showPay.element as HTMLInputElement).checked = false;
    await showPay.trigger('change');
    await flushPromises();
    expect((showPay.element as HTMLInputElement).checked).toBe(true);
    expect(testId(wrapper, 'report-share-error').text()).toBe('Nope');
  });

  it('previews the chosen path’s plan on as many pages as it needs, kept paths last', async () => {
    const wrapper = mount(pdfModal, {
      props: {
        detail: fixturePathDetail({
          chosenPlan: fixtureReportPlan(['2133', '2136']),
          keptPlans: { '2135': fixtureReportPlan(['2135']) }
        })
      },
      global
    });
    const tabs = wrapper.findAll('[role="tab"]');
    expect(tabs.length).toBeGreaterThanOrEqual(3);
    await tabs[1]!.trigger('click');
    const plan = testId(wrapper, 'report-pdf-plan');
    expect(plan.text()).toContain('Action 1 for 2133');
    expect(plan.text()).toContain('account.paths.dive.start-here');
    expect(plan.text()).toContain('Watch 2133');
    await tabs.at(-1)!.trigger('click');
    expect(testId(wrapper, `report-pdf-page-${tabs.length}`).text()).toContain(
      'account.reports.path.kept-title'
    );
    // a kept path's plan stays on the page: never in the PDF
    expect(wrapper.text()).not.toContain('Action 1 for 2135');

    // a shorter layout keeps the preview on a page that's there
    await wrapper.setProps({ detail: fixturePathDetail() });
    expect(wrapper.findAll('[role="tab"]')).toHaveLength(2);
    expect(testId(wrapper, 'report-pdf-page-2').exists()).toBe(true);
  });

  it('shows the chosen and kept plans on the report, with no Remove on a path that has one', () => {
    const chosenPath = fixturePath(['2133', '2136']);
    const wrapper = mount(pathReport, {
      props: {
        detail: fixturePathDetail({
          chosenPath,
          keptPaths: [fixturePath(['2135']), fixturePath(['2137']), chosenPath],
          chosenPlan: fixtureReportPlan(['2133', '2136']),
          keptPlans: { '2135': fixtureReportPlan(['2135']) }
        })
      },
      global
    });
    const plans = all(wrapper, 'report-path-plan');
    expect(plans).toHaveLength(2);
    expect(plans[0]!.text()).toContain('"job":"Job 2133"');
    expect(plans[0]!.text()).toContain('Action 1 for 2133');
    expect(all(wrapper, 'report-path-plan-link')[0]!.attributes('href')).toBe(
      '/account/paths/plan/2134__2133_2136'
    );
    // the dived chosen path is kept by its plan: no Also kept / Remove under it
    expect(testId(wrapper, 'report-path-chosen-kept').exists()).toBe(false);
    // of the kept paths, only the one without a plan has Remove, and only it counts
    expect(all(wrapper, 'report-path-remove')).toHaveLength(1);
    expect(testId(wrapper, 'report-path-kept').text()).toContain('"count":1');
  });

  it('lists each comparison, with no Remove on a path it keeps (openspec paths-compare)', () => {
    const chosenPath = fixturePath(['2133', '2136']);
    const comparison = {
      compareId: '2134__2133_2136__2135',
      routeAKey: '2133>2136',
      routeBKey: '2135',
      endTitleA: 'Job 2136',
      endTitleB: 'Job 2135',
      favouriteVersion: 2,
      versionCount: 3,
      result: {
        betterFit: 'b' as const,
        verdictHeadline: 'Job 2135 suits you better',
        verdictDetail: 'It builds on what you do.',
        pathA: { tradeOffs: ['Longer route', 'Licence'], risksAndChecks: ['Few roles', 'Ask'] },
        pathB: { tradeOffs: ['Less pay', 'Ceiling'], risksAndChecks: ['Crowded', 'Check'] }
      }
    };
    const wrapper = mount(pathReport, {
      props: {
        detail: fixturePathDetail({
          chosenPath,
          keptPaths: [fixturePath(['2135']), fixturePath(['2137']), chosenPath],
          paidKeptKeys: ['2135', '2133>2136'],
          comparisons: [comparison]
        })
      },
      global
    });
    const items = all(wrapper, 'report-path-comparison');
    expect(items).toHaveLength(1);
    expect(items[0]!.text()).toContain('Job 2135 suits you better');
    expect(items[0]!.text()).toContain('"job":"Job 2135"');
    expect(items[0]!.text()).toContain('Longer route');
    expect(items[0]!.text()).toContain('Crowded');
    expect(items[0]!.text()).toContain('"count":3');
    expect(testId(wrapper, 'report-path-comparison-open').attributes('href')).toBe(
      '/account/paths?compare=2134__2133_2136__2135'
    );
    // both compared paths stay kept: only the free one has Remove, and only it counts
    expect(testId(wrapper, 'report-path-chosen-kept').exists()).toBe(false);
    expect(all(wrapper, 'report-path-kept-by-compare')).toHaveLength(1);
    expect(all(wrapper, 'report-path-remove')).toHaveLength(1);
    expect(testId(wrapper, 'report-path-kept').text()).toContain('"count":1');
  });

  it('says either could suit them, with no link on an older tree', () => {
    const wrapper = mount(pathReport, {
      props: {
        detail: fixturePathDetail({
          isCurrentJobGroup: false,
          comparisons: [
            {
              compareId: 'c1',
              routeAKey: '2135',
              routeBKey: '2137',
              endTitleA: 'Job 2135',
              endTitleB: 'Job 2137',
              favouriteVersion: 1,
              versionCount: 1,
              result: {
                betterFit: 'either',
                verdictHeadline: 'Close call',
                verdictDetail: 'Both fit.',
                pathA: { tradeOffs: ['a', 'b'], risksAndChecks: ['c', 'd'] },
                pathB: { tradeOffs: ['e', 'f'], risksAndChecks: ['g', 'h'] }
              }
            }
          ]
        })
      },
      global
    });
    expect(testId(wrapper, 'report-path-comparisons').text()).toContain(
      'account.reports.path.comparisons.either'
    );
    expect(testId(wrapper, 'report-path-comparison-open').exists()).toBe(false);
    expect(testId(wrapper, 'report-path-comparisons').text()).toContain('"count":1');
  });

  it('shows a part plan’s moves still to plan, with a link to extend it (paths-dive-length)', async () => {
    const socs = ['2133', '2136', '2137'];
    const chosenPath = fixturePath(socs);
    const wrapper = mount(pathReport, {
      props: {
        detail: fixturePathDetail({
          chosenPath,
          chosenPlan: { ...fixtureReportPlan(socs.slice(0, 1)), plannedMoves: 1, totalMoves: 3 }
        })
      },
      global
    });
    const plan = testId(wrapper, 'report-path-plan');
    // moves count the whole route, not just the ones planned
    expect(plan.text()).toContain('"n":1,"total":3');
    expect(testId(wrapper, 'report-path-plan-unplanned').text()).toContain(
      'account.reports.path.plan.unplanned-title{"from":2,"total":3}#2'
    );
    expect(testId(wrapper, 'report-path-plan-unplanned').text()).toContain('Job 2136 → Job 2137');
    expect(testId(wrapper, 'report-path-plan-extend').attributes('href')).toBe(
      '/account/paths/plan/2134__2133#extend'
    );
  });

  it('notes a part plan’s moves still to plan in the PDF preview, as the PDF does', async () => {
    const socs = ['2133', '2136', '2137'];
    const wrapper = mount(pdfModal, {
      props: {
        detail: fixturePathDetail({
          chosenPath: fixturePath(socs),
          chosenPlan: { ...fixtureReportPlan(socs.slice(0, 1)), plannedMoves: 1, totalMoves: 3 }
        })
      },
      global
    });
    const tabs = wrapper.findAll('[role="tab"]');
    for (const tab of tabs.slice(1)) {
      await tab.trigger('click');
      if (testId(wrapper, 'report-pdf-plan-unplanned').exists()) {
        break;
      }
    }
    expect(testId(wrapper, 'report-pdf-plan-unplanned').text()).toContain(
      'account.reports.path.plan.unplanned-title'
    );
  });

  it('shows no moves still to plan for a whole plan', () => {
    const wrapper = mount(pathReport, {
      props: {
        detail: fixturePathDetail({
          chosenPath: fixturePath(['2133', '2136']),
          chosenPlan: fixtureReportPlan(['2133', '2136'])
        })
      },
      global
    });
    expect(testId(wrapper, 'report-path-plan-unplanned').exists()).toBe(false);
  });

  it('says deleting a path report keeps the tree unlocked', () => {
    const wrapper = mount(deleteModal, { props: { toolId: 'define_your_path' }, global });
    expect(testId(wrapper, 'report-delete-path-note').exists()).toBe(true);
    expect(testId(wrapper, 'report-delete-cv-note').exists()).toBe(false);
  });
});
