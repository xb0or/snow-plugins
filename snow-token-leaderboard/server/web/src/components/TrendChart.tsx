import { useEffect, useRef } from 'react';
import * as echarts from 'echarts';
import type { EChartsOption } from 'echarts';
import { BarChart3, TrendingUp } from 'lucide-react';
import type { DailyPoint } from '../types';
import type { ResolvedTheme } from '../hooks/useTheme';
import type { ChartMetric, ChartType, StylePreset } from '../hooks/useUiPreferences';
import { getChartPalette } from '../lib/chartTheme';
import { escapeHtml } from '../lib/escape';
import { formatDateLabel, formatExact, formatTokens, toNumber } from '../lib/format';
import { EmptyState, Skeleton } from './ui';

const SERIES_META = [
  { key: 'uncachedInputTokens', name: '未缓存输入', colorIndex: 0 },
  { key: 'cacheReadTokens', name: '缓存读取', colorIndex: 1 },
  { key: 'outputTokens', name: '输出', colorIndex: 2 }
] as const;

interface TrendChartProps {
  daily: DailyPoint[];
  excludeCache: boolean;
  onToggleExclude: () => void;
  theme: ResolvedTheme;
  preset: StylePreset;
  chartType: ChartType;
  onChartTypeChange: (type: ChartType) => void;
  chartMetric: ChartMetric;
  onChartMetricChange: (metric: ChartMetric) => void;
  loading: boolean;
  compact?: boolean;
}

interface TooltipItem {
  dataIndex?: number;
}

export function TrendChart({
  daily,
  excludeCache,
  onToggleExclude,
  theme,
  preset,
  chartType,
  onChartTypeChange,
  chartMetric,
  onChartMetricChange,
  loading,
  compact = false
}: TrendChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const palette = getChartPalette(theme, preset);
  const heightClass = compact ? 'h-[260px]' : 'h-[300px]';

  useEffect(() => {
    const element = containerRef.current;
    if (!element || daily.length === 0) return;
    const chart = echarts.init(element, undefined, { renderer: 'canvas' });
    const currentPalette = getChartPalette(theme, preset);
    const activeSeries = SERIES_META.filter((meta) => !(excludeCache && meta.key === 'cacheReadTokens'));

    const showAnnotations = preset === 'terminal' || preset === 'linear';

    let series: EChartsOption['series'];

    if (chartMetric === 'requests') {
      const reqValues = daily.map((point) => toNumber(point.requests));
      series = [
        {
          name: '请求数',
          type: chartType === 'area' ? 'line' : 'bar',
          smooth: chartType === 'area' ? 0.28 : false,
          barMaxWidth: 40,
          symbolSize: 6,
          itemStyle: {
            color: currentPalette.requestsLine,
            borderRadius: chartType === 'bar' ? [4, 4, 0, 0] : 0
          },
          areaStyle:
            chartType === 'area'
              ? {
                  opacity: 0.16,
                  color: currentPalette.requestsLine
                }
              : undefined,
          markLine: showAnnotations
            ? {
                silent: true,
                symbol: 'none',
                lineStyle: { color: currentPalette.markLine, type: 'dashed', width: 1 },
                label: {
                  color: currentPalette.axisText,
                  fontSize: 10,
                  formatter: (p) => `日均 ${formatTokens(typeof p.value === 'number' ? p.value : Number(p.value ?? 0))}`
                },
                data: [{ type: 'average', name: '日均' }]
              }
            : undefined,
          data: reqValues
        }
      ];
    } else {
      series = activeSeries.map((meta, index) => {
        const isTop = index === activeSeries.length - 1;
        if (chartType === 'area') {
          return {
            name: meta.name,
            type: 'line' as const,
            stack: 'total',
            smooth: 0.25,
            symbol: 'circle',
            symbolSize: 5,
            emphasis: { focus: 'series' as const },
            itemStyle: { color: currentPalette.series[meta.colorIndex] },
            lineStyle: { width: 2 },
            areaStyle: { opacity: 0.22 },
            data: daily.map((point) => toNumber(point[meta.key]))
          };
        }
        return {
          name: meta.name,
          type: 'bar' as const,
          stack: 'total',
          barMaxWidth: 40,
          emphasis: { focus: 'series' as const },
          itemStyle: {
            color: currentPalette.series[meta.colorIndex],
            borderRadius: isTop ? ([4, 4, 0, 0] as [number, number, number, number]) : 0
          },
          markPoint:
            preset === 'terminal' && isTop
              ? {
                  symbolSize: 36,
                  label: { fontSize: 10, color: '#fff', formatter: 'PEAK' },
                  data: [{ type: 'max', name: '峰值' }]
                }
              : undefined,
          data: daily.map((point) => toNumber(point[meta.key]))
        };
      });
    }

    const option: EChartsOption = {
      animationDuration: 340,
      grid: { left: 4, right: 14, top: 24, bottom: 4, containLabel: true },
      tooltip: {
        trigger: 'axis',
        axisPointer: {
          type: chartType === 'area' ? 'line' : 'shadow',
          shadowStyle: { color: theme === 'dark' ? 'rgba(255,255,255,0.04)' : 'rgba(15,23,42,0.04)' }
        },
        backgroundColor: currentPalette.tooltipBg,
        borderColor: currentPalette.tooltipBorder,
        borderWidth: 1,
        padding: [8, 10],
        textStyle: { color: currentPalette.tooltipText, fontSize: 12 },
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? (params as TooltipItem[]) : [];
          const dataIndex = typeof list[0]?.dataIndex === 'number' ? list[0].dataIndex : -1;
          const point = dataIndex >= 0 ? daily[dataIndex] : undefined;
          if (!point) return '';
          const header = `<div style="font-weight:600;margin-bottom:4px">${escapeHtml(point.date)}</div>`;
          if (chartMetric === 'requests') {
            return `${header}<div style="display:flex;align-items:center;gap:6px;line-height:20px"><span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${currentPalette.requestsLine}"></span><span style="flex:1;padding-right:12px">请求数</span><span style="font-variant-numeric:tabular-nums">${formatExact(point.requests)}</span></div>`;
          }
          const rows = activeSeries
            .map((meta) => {
              const color = currentPalette.series[meta.colorIndex];
              return `<div style="display:flex;align-items:center;gap:6px;line-height:20px"><span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${color}"></span><span style="flex:1;padding-right:12px">${meta.name}</span><span style="font-variant-numeric:tabular-nums">${formatExact(point[meta.key])}</span></div>`;
            })
            .join('');
          return header + rows;
        }
      },
      xAxis: {
        type: 'category',
        boundaryGap: chartType === 'bar',
        data: daily.map((point) => formatDateLabel(point.date)),
        axisLine: { lineStyle: { color: currentPalette.axisLine } },
        axisTick: { show: false },
        axisLabel: { color: currentPalette.axisText, fontSize: 11, hideOverlap: true }
      },
      yAxis: {
        type: 'value',
        splitNumber: 4,
        axisLine: { show: false },
        splitLine: { lineStyle: { color: currentPalette.splitLine, type: 'dashed' } },
        axisLabel: {
          color: currentPalette.axisText,
          fontSize: 11,
          formatter: (value: number) => formatTokens(value)
        }
      },
      series
    };

    chart.setOption(option, { notMerge: true });
    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(element);
    return () => {
      observer.disconnect();
      chart.dispose();
    };
  }, [daily, excludeCache, theme, preset, chartType, chartMetric]);

  return (
    <section className="card flex h-full flex-col p-4 sm:p-5" aria-labelledby="trend-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="trend-title" className="text-sm font-semibold text-ink">
            全站每日趋势
          </h2>
          <p className="mt-0.5 text-xs text-muted">
            {chartMetric === 'requests' ? '按日请求量趋势' : '按日堆叠 Token 用量'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {chartMetric === 'tokens' ? (
            <div className="flex items-center gap-2.5 text-[11px] text-muted">
              {SERIES_META.map((meta) => {
                const dimmed = excludeCache && meta.key === 'cacheReadTokens';
                return (
                  <span key={meta.key} className={`inline-flex items-center gap-1.5 ${dimmed ? 'opacity-40' : ''}`}>
                    <span
                      className="inline-block h-2 w-2 rounded-sm"
                      style={{ backgroundColor: palette.series[meta.colorIndex] }}
                      aria-hidden="true"
                    />
                    {meta.name}
                  </span>
                );
              })}
            </div>
          ) : null}

          <span className="hidden h-4 w-px bg-line sm:inline-block" aria-hidden="true" />

          <div className="seg-group" role="group" aria-label="趋势指标">
            <button
              type="button"
              onClick={() => onChartMetricChange('tokens')}
              aria-pressed={chartMetric === 'tokens'}
              className={`seg-item px-2 py-1 text-[11px] ${chartMetric === 'tokens' ? 'seg-item-active' : ''}`}
            >
              Tokens
            </button>
            <button
              type="button"
              onClick={() => onChartMetricChange('requests')}
              aria-pressed={chartMetric === 'requests'}
              className={`seg-item px-2 py-1 text-[11px] ${chartMetric === 'requests' ? 'seg-item-active' : ''}`}
            >
              请求数
            </button>
          </div>

          <div className="seg-group" role="group" aria-label="图表形态">
            <button
              type="button"
              onClick={() => onChartTypeChange('bar')}
              aria-pressed={chartType === 'bar'}
              title="柱状图"
              aria-label="柱状图"
              className={`seg-item px-2 py-1 ${chartType === 'bar' ? 'seg-item-active' : ''}`}
            >
              <BarChart3 size={13} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => onChartTypeChange('area')}
              aria-pressed={chartType === 'area'}
              title="面积折线图"
              aria-label="面积折线图"
              className={`seg-item px-2 py-1 ${chartType === 'area' ? 'seg-item-active' : ''}`}
            >
              <TrendingUp size={13} aria-hidden="true" />
            </button>
          </div>

          {chartMetric === 'tokens' ? (
            <button
              type="button"
              role="switch"
              aria-checked={excludeCache}
              onClick={onToggleExclude}
              title="切换是否在趋势图中排除缓存读取"
              className="inline-flex items-center gap-2 rounded-[var(--radius-control)] border border-line bg-card px-2.5 py-1 text-xs text-muted transition-colors hover:text-ink"
            >
              <span>排除缓存</span>
              <span
                className={`relative inline-flex h-4 w-8 shrink-0 items-center rounded-full transition-colors ${
                  excludeCache ? 'bg-accent' : 'bg-line'
                }`}
                aria-hidden="true"
              >
                <span
                  className={`absolute left-0.5 h-3 w-3 rounded-full bg-white shadow transition-transform ${
                    excludeCache ? 'translate-x-4' : ''
                  }`}
                />
              </span>
            </button>
          ) : null}
        </div>
      </div>

      <div className="mt-3 flex-1">
        {daily.length === 0 ? (
          loading ? (
            <Skeleton className={`${heightClass} w-full`} />
          ) : (
            <EmptyState title="当前区间暂无趋势数据" hint="等待客户端上报后刷新" />
          )
        ) : (
          <div
            ref={containerRef}
            className={`${heightClass} w-full`}
            role="img"
            aria-label="全站每日用量趋势图"
          />
        )}
      </div>
    </section>
  );
}
