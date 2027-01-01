// The account side menu (openspec account-navigation): the groups the US switch allows, the
// current page marked, the name and balance already loaded, sign-out, and the phone panel that
// keeps focus until Escape, the close button, a tap outside or a page picked closes it.
import { computed, defineComponent, h, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import type { VueWrapper } from '@vue/test-utils';

const user = ref<{ uid: string; displayName: string | null } | null>({
  uid: 'u1',
  displayName: 'Auth Name'
});
vi.mock('vuefire', () => ({ useCurrentUser: (): typeof user => user }));

type Profile = {
  displayName: string | null;
  country: 'uk' | 'usa';
  locationGss: string | null;
  homeLocationGss: string | null;
  liveWhereYouWork: boolean;
};
const profile = ref<Profile | null>(null);
const route = reactive({ path: '/account/cv', fullPath: '/account/cv' });
const wide = ref(true);
const balance = ref<number | null>(12);
const config = { public: { consumerAccountsEnabled: true, usAccountsEnabled: false } };
const signOut = vi.fn(async (): Promise<void> => undefined);
const navigateTo = vi.fn(async (): Promise<void> => undefined);
const showToast = vi.fn();

vi.stubGlobal('computed', computed);
vi.stubGlobal('ref', ref);
vi.stubGlobal('watch', watch);
vi.stubGlobal('nextTick', nextTick);
vi.stubGlobal('onBeforeUnmount', onBeforeUnmount);
const translate = (key: string, params?: Record<string, unknown>): string =>
  `${key}${params ? JSON.stringify(params) : ''}`;
vi.stubGlobal('useI18n', () => ({ t: translate }));
vi.stubGlobal('useRoute', () => route);
vi.stubGlobal('useRuntimeConfig', () => config);
vi.stubGlobal('useMediaQuery', () => wide);
vi.stubGlobal('useConsumerAccount', () => ({
  errorMessage: (): string => 'failed',
  profile,
  signOut
}));
vi.stubGlobal('useConsumerCredits', () => ({
  balance,
  loadCredits: vi.fn(async () => ({}))
}));
vi.stubGlobal('useSystemToast', () => ({ showToast }));
vi.stubGlobal('navigateTo', navigateTo);

const { default: sideMenu } = await import('../SideMenu.vue');

const linkStub = defineComponent({
  props: { to: { type: String, default: '' } },
  emits: ['click'],
  setup(props, { slots, emit, attrs }) {
    return (): ReturnType<typeof h> =>
      h('a', { ...attrs, href: props.to, onClick: () => emit('click') }, slots.default?.());
  }
});

let wrapper: VueWrapper | null = null;
const render = async (): Promise<VueWrapper> => {
  wrapper = mount(sideMenu, {
    attachTo: document.body,
    global: { mocks: { $t: translate }, stubs: { NuxtLink: linkStub } }
  });
  await flushPromises();
  return wrapper;
};
const byTestId = (id: string): HTMLElement | null =>
  document.body.querySelector<HTMLElement>(`[data-testid="${id}"]`);

beforeEach(() => {
  profile.value = null;
  user.value = { uid: 'u1', displayName: 'Auth Name' };
  route.path = '/account/cv';
  route.fullPath = '/account/cv';
  wide.value = true;
  balance.value = 12;
  config.public.usAccountsEnabled = false;
  signOut.mockClear();
  navigateTo.mockClear();
  showToast.mockClear();
  // happy-dom lays nothing out: count every element as shown, for the focus trap
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  vi.restoreAllMocks();
  document.body.style.overflow = '';
});

describe('Account/SideMenu', () => {
  it('lists every group, Settings and Sign out, with the parent of a page below it current', async () => {
    const menu = await render();
    const links = menu
      .findAll('a[data-testid^="account-nav-"]:not([data-testid="account-nav-balance"])')
      .map((link) => link.attributes('href'));
    expect(links).toEqual([
      '/account',
      '/account/profile',
      '/account/cvs',
      '/account/score',
      '/account/living',
      '/account/regions',
      '/account/paths',
      '/account/progress',
      '/account/reports',
      '/account/credits',
      '/account/settings'
    ]);
    // /account/cv is below My CVs
    expect(menu.find('[data-testid="account-nav-cvs"]').attributes('aria-current')).toBe('page');
    expect(menu.findAll('[aria-current="page"]')).toHaveLength(1);
    // Home has no heading; the other four do
    expect(menu.text()).not.toContain('account.nav.groups.home');
    expect(menu.text()).toContain('account.nav.groups.reports-credits');
    expect(menu.find('[data-testid="account-nav-sign-out"]').exists()).toBe(true);
    // the column from 900px: no menu button and no dialog
    expect(menu.find('[data-testid="account-menu-button"]').exists()).toBe(false);
    expect(menu.find('[role="dialog"]').exists()).toBe(false);
  });

  it('marks Settings current on its page', async () => {
    route.path = '/account/settings';
    const menu = await render();
    expect(menu.find('[data-testid="account-nav-settings"]').attributes('aria-current')).toBe(
      'page'
    );
  });

  it("shows the profile's name, else the login's, and the balance once loaded", async () => {
    profile.value = {
      displayName: 'Liz',
      country: 'uk',
      locationGss: 'E12000007',
      homeLocationGss: null,
      liveWhereYouWork: true
    };
    const menu = await render();
    expect(menu.find('[data-testid="account-nav-name"]').text()).toBe('Liz');
    expect(menu.find('[data-testid="account-nav-balance"]').text()).toBe(
      'account.nav.credits-balance{"count":12}'
    );
    expect(menu.find('[data-testid="account-nav-summary"]').text()).toContain('L');

    profile.value = null;
    await nextTick();
    expect(menu.find('[data-testid="account-nav-name"]').text()).toBe('Auth Name');

    user.value = { uid: 'u1', displayName: null };
    balance.value = null;
    await nextTick();
    expect(menu.find('[data-testid="account-nav-name"]').exists()).toBe(false);
    expect(menu.find('[data-testid="account-nav-balance"]').exists()).toBe(false);
  });

  it('hides the US-gated pages from a US profile while US accounts are off', async () => {
    profile.value = {
      displayName: 'Sam',
      country: 'usa',
      locationGss: 'US-CA',
      homeLocationGss: null,
      liveWhereYouWork: true
    };
    const menu = await render();
    expect(menu.find('[data-testid="account-nav-paths"]').exists()).toBe(false);
    expect(menu.find('[data-testid="account-nav-living"]').exists()).toBe(false);
    expect(menu.text()).not.toContain('account.nav.groups.money');
  });

  it('signs out to the login page, and says so when it fails', async () => {
    const menu = await render();
    await menu.find('[data-testid="account-nav-sign-out"]').trigger('click');
    await flushPromises();
    expect(signOut).toHaveBeenCalledOnce();
    expect(navigateTo).toHaveBeenCalledWith('/account/login');

    signOut.mockRejectedValueOnce(new Error('nope'));
    await menu.find('[data-testid="account-nav-sign-out"]').trigger('click');
    await flushPromises();
    expect(showToast).toHaveBeenCalledWith('account.nav.sign-out', 'failed', 'error');
  });

  describe('on a phone', () => {
    beforeEach(() => {
      wide.value = false;
    });

    const openPanel = async (): Promise<VueWrapper> => {
      const menu = await render();
      expect(menu.find('[data-testid="account-side-menu"]').exists()).toBe(false);
      await menu.find('[data-testid="account-menu-button"]').trigger('click');
      await flushPromises();
      return menu;
    };

    it('opens a dialog with focus on its close button and the page behind held still', async () => {
      const menu = await openPanel();
      const button = menu.find('[data-testid="account-menu-button"]');
      expect(button.attributes('aria-expanded')).toBe('true');
      const panel = menu.find('[data-testid="account-side-menu"]');
      expect(panel.attributes('role')).toBe('dialog');
      expect(panel.attributes('aria-modal')).toBe('true');
      expect(document.activeElement).toBe(byTestId('account-menu-close'));
      expect(document.body.style.overflow).toBe('hidden');
    });

    it('keeps Tab inside, and closes on Escape with focus back on the button', async () => {
      const menu = await openPanel();
      byTestId('account-nav-sign-out')!.focus();
      await menu.find('[data-testid="account-side-menu-layer"]').trigger('keydown', { key: 'Tab' });
      expect(document.activeElement).toBe(byTestId('account-menu-close'));

      await menu
        .find('[data-testid="account-side-menu-layer"]')
        .trigger('keydown', { key: 'Escape' });
      await flushPromises();
      expect(menu.find('[data-testid="account-side-menu"]').exists()).toBe(false);
      expect(menu.find('[data-testid="account-menu-button"]').attributes('aria-expanded')).toBe(
        'false'
      );
      expect(document.activeElement).toBe(byTestId('account-menu-button'));
      expect(document.body.style.overflow).toBe('');
    });

    it('closes from the close button and from a tap outside the panel', async () => {
      const menu = await openPanel();
      await menu.find('[data-testid="account-menu-close"]').trigger('click');
      await flushPromises();
      expect(menu.find('[data-testid="account-side-menu"]').exists()).toBe(false);

      await menu.find('[data-testid="account-menu-button"]').trigger('click');
      await flushPromises();
      await menu.find('[data-testid="account-side-menu-layer"]').trigger('click');
      await flushPromises();
      expect(menu.find('[data-testid="account-side-menu"]').exists()).toBe(false);
    });

    it('closes when a page is picked, when the route changes, and when the screen widens', async () => {
      const menu = await openPanel();
      await menu.find('[data-testid="account-nav-living"]').trigger('click');
      await flushPromises();
      expect(menu.find('[data-testid="account-side-menu"]').exists()).toBe(false);

      await menu.find('[data-testid="account-menu-button"]').trigger('click');
      await flushPromises();
      route.path = '/account/living';
      route.fullPath = '/account/living';
      await flushPromises();
      expect(menu.find('[data-testid="account-side-menu"]').exists()).toBe(false);

      await menu.find('[data-testid="account-menu-button"]').trigger('click');
      await flushPromises();
      wide.value = true;
      await flushPromises();
      // the column takes over: no dialog left open
      expect(menu.find('[role="dialog"]').exists()).toBe(false);
      expect(document.body.style.overflow).toBe('');
    });

    it('ignores keys while closed, and lets other keys through while open', async () => {
      const menu = await render();
      // nothing to hear them while closed: the layer isn't there
      expect(menu.find('[data-testid="account-side-menu-layer"]').exists()).toBe(false);
      await menu.find('[data-testid="account-menu-button"]').trigger('click');
      await flushPromises();
      await menu.find('[data-testid="account-side-menu-layer"]').trigger('keydown', { key: 'a' });
      expect(menu.find('[data-testid="account-side-menu"]').exists()).toBe(true);
    });
  });
});
