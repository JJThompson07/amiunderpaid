// cspell:ignore valuenow valuemin valuemax valuetext
import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import BenchmarkBar from '../BenchmarkBar.vue';

const BASE = {
  lowValue: 40000,
  midValue: 50000,
  highValue: 70000,
  lowLabel: '10th',
  midLabel: 'Typical',
  highLabel: '90th',
  formatter: (value: number): string => `£${value.toLocaleString('en-GB')}`,
  belowLowText: 'Below the 10th percentile: £39,000',
  aboveHighText: 'Above the 90th percentile: £74,800',
  label: 'Your pay against typical pay'
};
const mountAt = (salary: number, props: Record<string, unknown> = {}): ReturnType<typeof mount> =>
  mount(BenchmarkBar, { props: { ...BASE, salary, ...props } });
const dotLeft = (wrapper: ReturnType<typeof mount>): number =>
  parseFloat((wrapper.get('[data-testid="benchmark-bar-dot"]').element as HTMLElement).style.left);
const callout = (wrapper: ReturnType<typeof mount>): string | null =>
  wrapper.find('[data-testid="benchmark-bar-callout"]').exists()
    ? wrapper.get('[data-testid="benchmark-bar-callout"]').text()
    : null;

describe('AmI/Chart/BenchmarkBar', () => {
  it.each([
    ['below the low mark', 39000, 8.4, BASE.belowLowText],
    ['at the low mark', 40000, 12, null],
    ['between low and typical', 45000, 31, null],
    ['at typical', 50000, 50, null],
    ['between typical and high', 60000, 69, null],
    ['at the high mark', 70000, 88, null],
    ['above the high mark', 74800, 96.64, BASE.aboveHighText],
    ['far above the high mark', 500000, 97, BASE.aboveHighText]
  ])('places pay %s and says so only beyond a mark', (_label, salary, left, text) => {
    const wrapper = mountAt(salary);
    expect(dotLeft(wrapper)).toBeCloseTo(left);
    expect(callout(wrapper)).toBe(text);
  });

  it('labels the marks inside the bar with formatted values', () => {
    const wrapper = mountAt(50000);
    expect(wrapper.get('[data-testid="benchmark-bar-low"]').text()).toBe('10th£40,000');
    expect(wrapper.get('[data-testid="benchmark-bar-mid"]').text()).toBe('Typical£50,000');
    const high = wrapper.get('[data-testid="benchmark-bar-high"]');
    expect(high.text()).toBe('90th£70,000');
    expect((high.element as HTMLElement).style.left).toBe('88%');
  });

  it('is a meter whose range covers pay beyond the marks', () => {
    const meter = mountAt(74800).get('[role="meter"]');
    expect(meter.attributes()).toMatchObject({
      'aria-label': BASE.label,
      'aria-valuenow': '74800',
      'aria-valuemin': '40000',
      'aria-valuemax': '74800',
      'aria-valuetext': '£74,800'
    });
    expect(mountAt(30000).get('[role="meter"]').attributes('aria-valuemin')).toBe('30000');
  });

  it('renders nothing when the marks cannot draw a bar', () => {
    expect(mountAt(50000, { lowValue: null }).html()).not.toContain('benchmark-bar');
    expect(mountAt(50000, { highValue: 45000 }).html()).not.toContain('benchmark-bar');
  });

  it('takes other mark positions, classes and a plain formatter', () => {
    const wrapper = mount(BenchmarkBar, {
      props: {
        lowValue: 0,
        midValue: 50,
        highValue: 100,
        salary: 75,
        lowLabel: 'Low',
        midLabel: 'Mid',
        highLabel: 'High',
        lowPct: 0,
        highPct: 100,
        trackClass: 'bg-slate-200',
        dotClass: 'bg-primary-700',
        label: 'Score'
      }
    });
    expect(dotLeft(wrapper)).toBe(75);
    expect(wrapper.get('[role="meter"]').classes()).toContain('bg-slate-200');
    expect(wrapper.get('[data-testid="benchmark-bar-dot"]').classes()).toContain('bg-primary-700');
    expect(wrapper.get('[data-testid="benchmark-bar-high"]').text()).toBe('High100');
    expect(callout(wrapper)).toBeNull();
  });
});
