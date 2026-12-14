import { describe, expect, it, vi } from 'vitest';
import { computed, defineComponent, h, onMounted, ref } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import type { VueWrapper } from '@vue/test-utils';

// The nav's links (openspec consumer-profile review): an admin keeps every ordinary page and gets
// one Admin dropdown on top, instead of the admin pages replacing the site's.
const isAdmin = ref(false);
const isRoleLoading = ref(false);
const locale = ref('en-GB');
vi.stubGlobal('computed', computed);
vi.stubGlobal('ref', ref);
vi.stubGlobal('onMounted', onMounted);
vi.stubGlobal('useI18n', () => ({ locale, t: (key: string): string => key }));
vi.stubGlobal('useUserRole', () => ({ isAdmin, isRoleLoading }));

const navBar = (await import('../NavBar.vue')).default;

const linkStub = defineComponent({
  props: { to: { type: String, default: '' } },
  setup(props, { slots }) {
    return (): ReturnType<typeof h> => h('a', { href: props.to }, slots.default?.());
  }
});

const render = async (isMobile = false): Promise<VueWrapper> => {
  const wrapper = mount(navBar, {
    props: { isMobile },
    global: {
      mocks: { $t: (key: string): string => key },
      stubs: { NuxtLink: linkStub, AmIBenchmarkMyRoleCta: true, AccountHeaderLinks: true }
    }
  });
  await flushPromises();
  return wrapper;
};

const linkTargets = (wrapper: VueWrapper): string[] =>
  wrapper.findAll('a').map((link) => link.attributes('href') ?? '');

describe('AmI/NavBar', () => {
  it('gives a visitor the site pages and no admin pages', async () => {
    isAdmin.value = false;
    const links = linkTargets(await render());
    expect(links).toEqual(expect.arrayContaining(['/', '/jobs', '/about', '/explorer']));
    expect(links.some((href) => href.startsWith('/admin'))).toBe(false);
  });

  it('gives an admin the same site pages plus an Admin dropdown', async () => {
    isAdmin.value = true;
    const wrapper = await render();
    const links = linkTargets(wrapper);
    expect(links).toEqual(
      expect.arrayContaining(['/', '/jobs', '/about', '/admin/seed', '/admin/api-accounts'])
    );
    expect(wrapper.text()).toContain('navbar.group.admin');
  });

  it('lists the admin pages in the menu drawer too, with the account links', async () => {
    isAdmin.value = true;
    const wrapper = await render(true);
    expect(linkTargets(wrapper)).toEqual(expect.arrayContaining(['/jobs', '/admin/job-groups']));
    expect(wrapper.findComponent({ name: 'AccountHeaderLinks' }).exists()).toBe(true);
  });

  it('hides the UK-only explorer on US pages', async () => {
    isAdmin.value = false;
    locale.value = 'en-US';
    expect(linkTargets(await render())).not.toContain('/explorer');
    locale.value = 'en-GB';
  });

  it('shows nothing while the role is loading', async () => {
    isRoleLoading.value = true;
    expect(linkTargets(await render())).toEqual([]);
    isRoleLoading.value = false;
  });
});
