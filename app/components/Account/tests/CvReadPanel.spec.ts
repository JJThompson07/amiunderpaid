// The CV read panel's choices (openspec spend-credits): free or paid, the default depth, the
// checkbox, the price on the button and the not-enough state with Top up.
import { computed, ref, watch } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import type { DOMWrapper, VueWrapper } from '@vue/test-utils';

// Nuxt auto-imports the component relies on
vi.stubGlobal('ref', ref);
vi.stubGlobal('computed', computed);
vi.stubGlobal('watch', watch);
vi.stubGlobal('useId', () => 'panel');
// "key|{params}" (the plural count last), so a test can see which string and figures were used
const translate = (key: string, params?: Record<string, unknown>, plural?: number): string =>
  `${key}${params ? JSON.stringify(params) : ''}${plural === undefined ? '' : `#${plural}`}`;
vi.stubGlobal('useI18n', () => ({ t: translate }));

const { default: cvReadPanel } = await import('../CvReadPanel.vue');

type Props = Partial<{
  freeReadUsed: boolean;
  emailVerified: boolean;
  busy: boolean;
  failed: boolean;
  creditsBalance: number | null;
  defaultDepth: 'base' | 'deeper' | 'deepest' | null;
  initialDepth: 'base' | 'deeper' | 'deepest' | null;
  returnTo: string | null;
  toppedUp: number | null;
  costs: Record<'base' | 'deeper' | 'deepest', number> | null;
}>;

const mountPanel = (props: Props = {}): VueWrapper =>
  mount(cvReadPanel, {
    props: { emailVerified: true, ...props },
    global: {
      mocks: { $t: translate },
      components: {
        NuxtLink: {
          props: ['to'],
          template: '<a :data-to="JSON.stringify(to)"><slot /></a>'
        },
        AmIButton: {
          props: ['disabled', 'loading', 'title'],
          template: '<button type="submit" :disabled="disabled"><slot /></button>'
        }
      }
    }
  });

const testId = (wrapper: VueWrapper, id: string): DOMWrapper<Element> =>
  wrapper.find(`[data-testid="${id}"]`);
const pick = async (wrapper: VueWrapper, depth: string): Promise<void> => {
  await testId(wrapper, `cv-depth-${depth}`).setValue(true);
};

describe('CvReadPanel', () => {
  it('asks for a verified email first', () => {
    const wrapper = mountPanel({ emailVerified: false });
    expect(testId(wrapper, 'cv-read-verify').exists()).toBe(true);
    expect(testId(wrapper, 'cv-depths').exists()).toBe(false);
  });

  it('shows the free read with no prices, nothing picked and the plain button', async () => {
    const wrapper = mountPanel({ creditsBalance: 10 });
    expect(testId(wrapper, 'cv-read-free').exists()).toBe(true);
    expect(testId(wrapper, 'cv-depth-cost-base').exists()).toBe(false);
    expect(testId(wrapper, 'cv-read-balance').exists()).toBe(false);
    expect(testId(wrapper, 'cv-read-submit').text()).toBe('account.cv.read.submit');
    expect(testId(wrapper, 'cv-read-submit').attributes('disabled')).toBeDefined();
    expect(testId(wrapper, 'cv-read-make-default').exists()).toBe(false);
    await pick(wrapper, 'deepest');
    // the first choice can become the default too
    expect(testId(wrapper, 'cv-read-make-default').exists()).toBe(true);
    expect(testId(wrapper, 'cv-read-submit').text()).toBe('account.cv.read.submit');
  });

  it('prices each depth on a paid read, with the cost on the button and the balance beside it', async () => {
    const wrapper = mountPanel({ freeReadUsed: true, creditsBalance: 12 });
    expect(testId(wrapper, 'cv-read-free').exists()).toBe(false);
    expect(testId(wrapper, 'cv-depth-cost-deeper').text()).toBe(
      'account.cv.read.cost{"count":2}#2'
    );
    expect(testId(wrapper, 'cv-read-balance').text()).toBe(
      'account.cv.read.balance{"count":12}#12'
    );
    await pick(wrapper, 'deeper');
    expect(testId(wrapper, 'cv-read-submit').text()).toBe(
      'account.cv.read.submit-paid{"count":2}#2'
    );
    await wrapper.find('form').trigger('submit');
    expect(wrapper.emitted('read')).toEqual([['deeper', false]]);
  });

  it('shows the prices in force when it is given them (openspec ai-usage-tracking)', async () => {
    const wrapper = mountPanel({
      freeReadUsed: true,
      creditsBalance: 3,
      costs: { base: 2, deeper: 4, deepest: 5 }
    });
    expect(testId(wrapper, 'cv-depth-cost-deeper').text()).toBe(
      'account.cv.read.cost{"count":4}#4'
    );
    await pick(wrapper, 'base');
    expect(testId(wrapper, 'cv-read-submit').text()).toBe(
      'account.cv.read.submit-paid{"count":2}#2'
    );
    // 4 is more than the balance of 3: Top up instead
    await pick(wrapper, 'deeper');
    expect(testId(wrapper, 'cv-read-submit').attributes('disabled')).toBeDefined();
  });

  it('picks the default with its tag, and offers the checkbox only for another depth', async () => {
    const wrapper = mountPanel({ freeReadUsed: true, creditsBalance: 12, defaultDepth: 'deeper' });
    expect((testId(wrapper, 'cv-depth-deeper').element as HTMLInputElement).checked).toBe(true);
    expect(testId(wrapper, 'cv-depth-default-deeper').exists()).toBe(true);
    expect(testId(wrapper, 'cv-read-make-default').exists()).toBe(false);
    await pick(wrapper, 'base');
    await testId(wrapper, 'cv-read-make-default').find('input').setValue(true);
    await wrapper.find('form').trigger('submit');
    expect(wrapper.emitted('read')).toEqual([['base', true]]);
    // back to the default: the checkbox goes, and unticks
    await pick(wrapper, 'deeper');
    expect(testId(wrapper, 'cv-read-make-default').exists()).toBe(false);
    await wrapper.find('form').trigger('submit');
    expect(wrapper.emitted('read')?.[1]).toEqual(['deeper', false]);
  });

  it('picks a default that loads after the panel, unless the user already chose', async () => {
    const late = mountPanel({ freeReadUsed: true, creditsBalance: 12 });
    await late.setProps({ defaultDepth: 'deepest' });
    expect((testId(late, 'cv-depth-deepest').element as HTMLInputElement).checked).toBe(true);
    const chosen = mountPanel({ freeReadUsed: true, creditsBalance: 12 });
    await pick(chosen, 'base');
    await chosen.setProps({ defaultDepth: 'deepest' });
    expect((testId(chosen, 'cv-depth-base').element as HTMLInputElement).checked).toBe(true);
  });

  it('lets a depth it cannot afford be picked, then disables the button and offers Top up', async () => {
    const wrapper = mountPanel({
      freeReadUsed: true,
      creditsBalance: 1,
      returnTo: '/account/cvs?cv=cv1'
    });
    await pick(wrapper, 'deepest');
    expect(testId(wrapper, 'cv-read-short').text()).toContain(
      'account.cv.read.need-more{"need":3,"have":1}#3'
    );
    expect(testId(wrapper, 'cv-read-submit').attributes('disabled')).toBeDefined();
    expect(JSON.parse(testId(wrapper, 'cv-read-top-up').attributes('data-to')!)).toEqual({
      path: '/account/credits',
      query: { returnTo: '/account/cvs?cv=cv1&depth=deepest' },
      hash: '#buy'
    });
    await wrapper.find('form').trigger('submit');
    expect(wrapper.emitted('read')).toBeUndefined();
    // a depth it can afford is still open
    await pick(wrapper, 'base');
    expect(testId(wrapper, 'cv-read-short').exists()).toBe(false);
    expect(testId(wrapper, 'cv-read-submit').attributes('disabled')).toBeUndefined();
  });

  it('builds the Top up link with no return page, or one with no query yet', async () => {
    const none = mountPanel({ freeReadUsed: true, creditsBalance: 0 });
    await pick(none, 'base');
    expect(JSON.parse(testId(none, 'cv-read-top-up').attributes('data-to')!).query).toEqual({});
    const plain = mountPanel({ freeReadUsed: true, creditsBalance: 0, returnTo: '/account/cvs' });
    await pick(plain, 'base');
    expect(JSON.parse(testId(plain, 'cv-read-top-up').attributes('data-to')!).query).toEqual({
      returnTo: '/account/cvs?depth=base'
    });
  });

  it('never blocks while the balance is still loading', async () => {
    const wrapper = mountPanel({ freeReadUsed: true, creditsBalance: null });
    await pick(wrapper, 'deepest');
    expect(testId(wrapper, 'cv-read-short').exists()).toBe(false);
    expect(testId(wrapper, 'cv-read-balance').exists()).toBe(false);
  });

  it('comes back from a top-up with the depth still picked and the credits announced', () => {
    const wrapper = mountPanel({
      freeReadUsed: true,
      creditsBalance: 101,
      initialDepth: 'deepest',
      defaultDepth: 'base',
      toppedUp: 100
    });
    expect((testId(wrapper, 'cv-depth-deepest').element as HTMLInputElement).checked).toBe(true);
    expect(testId(wrapper, 'cv-read-topped-up').text()).toBe(
      'account.cv.read.topped-up{"count":100}'
    );
  });

  it('says nothing was taken after a failed paid read, and offers Try again', async () => {
    const wrapper = mountPanel({
      freeReadUsed: true,
      creditsBalance: 12,
      failed: true,
      toppedUp: 5
    });
    expect(testId(wrapper, 'cv-read-failed-paid').exists()).toBe(true);
    expect(testId(wrapper, 'cv-read-topped-up').exists()).toBe(false);
    expect(testId(wrapper, 'cv-read-manual-note').exists()).toBe(true);
    await pick(wrapper, 'base');
    expect(testId(wrapper, 'cv-read-submit').text()).toBe('account.cv.read.retry');
    const free = mountPanel({ failed: true });
    expect(testId(free, 'cv-read-failed-paid').exists()).toBe(false);
  });

  it('shows the reading label and sends nothing while busy', async () => {
    const wrapper = mountPanel({
      freeReadUsed: true,
      creditsBalance: 12,
      defaultDepth: 'base',
      busy: true
    });
    expect(testId(wrapper, 'cv-read-submit').text()).toBe('account.cv.read.reading');
    await wrapper.find('form').trigger('submit');
    expect(wrapper.emitted('read')).toBeUndefined();
  });
});
