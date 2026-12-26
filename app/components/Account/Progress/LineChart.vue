<template>
  <div class="w-full">
    <div
      ref="container"
      class="w-full"
      :class="variant === 'mini' ? 'h-36' : 'h-64'"
      role="img"
      :aria-label="label" />
    <!-- the same figures for screen readers (and tests): the canvas carries no text -->
    <ul class="sr-only" data-testid="progress-chart-points">
      <li v-for="(point, index) in points" :key="index">
        {{ point.label }}: {{ point.valueLabel }}
      </li>
    </ul>
  </div>
</template>

<script setup lang="ts">
// A small line chart for the progress card and page (openspec dashboard-history). ECharts is
// tree-shaken to the line chart, grid, tooltip and mark line, drawn on a canvas, client only.
import { GridComponent, MarkLineComponent, TooltipComponent } from 'echarts/components';
import { type ECharts, init, use } from 'echarts/core';
import { CanvasRenderer } from 'echarts/renderers';
import { LineChart } from 'echarts/charts';
import type { ProgressChartMarker, ProgressChartPoint } from '~~/shared/utils/progressView';
import type { PropType } from 'vue';

use([LineChart, GridComponent, TooltipComponent, MarkLineComponent, CanvasRenderer]);

const props = defineProps({
  points: { type: Array as PropType<ProgressChartPoint[]>, required: true },
  variant: { type: String as PropType<'mini' | 'full'>, default: 'full' },
  color: { type: String as PropType<'primary' | 'warning'>, default: 'primary' },
  /** Dashed lines at points where the scoring rules changed; full charts only. */
  markers: { type: Array as PropType<ProgressChartMarker[]>, default: () => [] },
  /** The y-axis scale's labels; full charts only. */
  axisFormatter: {
    type: Function as PropType<(value: number) => string>,
    default: (value: number): string => String(value)
  },
  /** What the chart shows, for screen readers. */
  label: { type: String, required: true }
});

const container = ref<HTMLElement | null>(null);
const chart = shallowRef<ECharts | null>(null);
let observer: ResizeObserver | null = null;

// theme colours, read where they're defined (CODE_STANDARDS §5), with the theme's values as a
// fallback for a variable that isn't there
const cssColor = (name: string, fallback: string): string =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;

const SLATE_900 = '#0f172a';
const SLATE_500 = '#64748b';
const SLATE_400 = '#94a3b8';
const SLATE_200 = '#e2e8f0';

const render = (): void => {
  if (!chart.value) {
    return;
  }
  const full = props.variant === 'full';
  const line =
    props.color === 'warning'
      ? cssColor('--color-warning-500', '#d38e1f')
      : cssColor('--primary-600', '#14868d');
  const values = props.points.map((point) => point.value);
  const low = Math.min(...values);
  const high = Math.max(...values);
  // the mini chart has no scale: room above and below for the labels, even on a flat line
  const pad = Math.max((high - low) * 0.35, Math.abs(high) * 0.05, 1);
  chart.value.setOption(
    {
      animationDuration: 300,
      grid: full
        ? { left: 8, right: 16, top: 32, bottom: 8, containLabel: true }
        : { left: 8, right: 8, top: 24, bottom: 24 },
      tooltip: full
        ? {
            trigger: 'axis',
            formatter: (items: { dataIndex: number }[]): string => {
              const point = items[0] ? props.points[items[0].dataIndex] : undefined;
              return point ? `${point.label}: <b>${point.valueLabel}</b>` : '';
            }
          }
        : { show: false },
      // points sit at 0, 1, 2… on a numeric axis labelled with their own labels, so a marker
      // can sit half way between two of them (a category axis snaps it to a point)
      xAxis: {
        type: 'value',
        min: -0.5,
        max: props.points.length - 0.5,
        interval: 1,
        splitLine: { show: false },
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: {
          color: SLATE_500,
          fontSize: 11,
          hideOverlap: true,
          customValues: props.points.map((_, index) => index),
          formatter: (value: number): string => props.points[value]?.label ?? ''
        }
      },
      yAxis: full
        ? {
            type: 'value',
            // round ticks chosen by ECharts; the grid's top margin leaves room for the labels
            scale: true,
            // keep the lowest and highest points off the edges
            boundaryGap: ['12%', '12%'],
            splitNumber: 3,
            axisLine: { show: false },
            axisTick: { show: false },
            axisLabel: { color: SLATE_400, fontSize: 11, formatter: props.axisFormatter },
            splitLine: { lineStyle: { color: SLATE_200 } }
          }
        : { type: 'value', show: false, min: low - pad, max: high + pad },
      series: [
        {
          type: 'line',
          // a converted salary (openspec us-accounts-profile) is drawn hollow
          data: values.map((value, index) =>
            props.points[index]?.hollow
              ? {
                  value: [index, value],
                  itemStyle: { color: '#ffffff', borderColor: line, borderWidth: 3 }
                }
              : [index, value]
          ),
          symbol: 'circle',
          symbolSize: full ? 10 : 8,
          lineStyle: { width: 3, color: line },
          itemStyle: { color: line },
          label: {
            show: true,
            position: 'top',
            color: SLATE_900,
            fontSize: full ? 12 : 11,
            fontWeight: 'bold',
            formatter: ({ dataIndex }: { dataIndex: number }): string =>
              props.points[dataIndex]?.valueLabel ?? ''
          },
          markLine:
            full && props.markers.length
              ? {
                  symbol: 'none',
                  silent: true,
                  lineStyle: { type: 'dashed', color: cssColor('--color-warning-500', '#d38e1f') },
                  label: {
                    position: 'end',
                    color: cssColor('--color-warning-800', '#793f1a'),
                    fontSize: 11
                  },
                  // between the version before the change and the first after it
                  data: props.markers.map((marker) => ({
                    xAxis: marker.index - 0.5,
                    label: { formatter: marker.label }
                  }))
                }
              : undefined
        }
      ]
    },
    true
  );
};

const resize = (): void => {
  chart.value?.resize();
};

watch(
  () => [props.points, props.markers, props.variant, props.color],
  () => render(),
  { deep: true }
);

onMounted(() => {
  if (!container.value) {
    return;
  }
  chart.value = init(container.value);
  render();
  window.addEventListener('resize', resize);
  // the card's width changes without a window resize (the grid stacking at 900px)
  if (typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(resize);
    observer.observe(container.value);
  }
});

onBeforeUnmount(() => {
  window.removeEventListener('resize', resize);
  observer?.disconnect();
  observer = null;
  chart.value?.dispose();
  chart.value = null;
});
</script>
