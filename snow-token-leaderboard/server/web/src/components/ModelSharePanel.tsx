import { useEffect, useMemo, useRef } from 'react';
import * as echarts from 'echarts';
import type { EChartsOption } from 'echarts';
import { ArrowRight } from 'lucide-react';
import type { LeaderboardItem, ModelStatItem } from '../types';
import type { ResolvedTheme } from '../hooks/useTheme';
import type { StylePreset } from '../hooks/useUiPreferences';
import { getChartPalette } from '../lib/chartTheme';
import { escapeHtml } from '../lib/escape';
import { formatPercent, formatTokens, toNumber } from '../lib/format';
import { aggregateModelsFromItems } from '../lib/stats';
import { mergeModelStats } from '../lib/models';
import { ModelBadge } from './ModelBadge';
import { EmptyState, Skeleton } from './ui';

interface ModelSharePanelProps {
  items: LeaderboardItem[];
  modelStats: ModelStatItem[] | null;
  loading: boolean;
  theme: ResolvedTheme;
  preset: StylePreset;
  degraded?: boolean;
  onViewAll?: () => void;
}

export function ModelSharePanel({
  items,
  modelStats,
  loading,
  theme,
  preset,
  degraded = false,
  onViewAll
}: ModelSharePanelProps) {
  const chartRef = useRef<HTMLDivElement | null>(null);
  const mergedStats = useMemo(
    () => (modelStats && modelStats.length > 0 ? mergeModelStats(modelStats) : null),
    [modelStats]
  );
  const models = useMemo(() => {
    if (mergedStats && mergedStats.length > 0) {
      const top = mergedStats.slice(0, 5).map((m) => ({
        modelName: m.modelName,
        totalTokens: toNumber(m.totalTokens),
        users: toNumber(m.users),
        share: toNumber(m.share)
      }));
      if (mergedStats.length > 5) {
        const rest = mergedStats.slice(5);
        const restTokens = rest.reduce((sum, m) => sum + toNumber(m.totalTokens), 0);
        const restShare = rest.reduce((sum, m) => sum + toNumber(m.share), 0);
        top.push({
          modelName: '其他模型',
          totalTokens: restTokens,
          users: 0,
          share: restShare
        });
      }
      return top;
    }
    return aggregateModelsFromItems(items, 5);
  }, [items, mergedStats]);

  const totalModelCount = mergedStats && mergedStats.length > 0 ? mergedStats.length : models.length;
  const palette = getChartPalette(theme, preset);

  useEffect(() => {
    const el = chartRef.current;
    if (!el || models.length === 0) return;
    const chart = echarts.init(el, undefined, { renderer: 'canvas' });
    const currentPalette = getChartPalette(theme, preset);

    const option: EChartsOption = {
      animationDuration: 320,
      tooltip: {
        trigger: 'item',
        backgroundColor: currentPalette.tooltipBg,
        borderColor: currentPalette.tooltipBorder,
        borderWidth: 1,
        textStyle: { color: currentPalette.tooltipText, fontSize: 12 },
        formatter: (params: unknown) => {
          const item = params as { name?: string; value?: number; percent?: number };
          return `<div style="font-weight:600">${escapeHtml(item.name ?? '')}</div><div style="font-variant-numeric:tabular-nums">${formatTokens(item.value ?? 0)} (${(item.percent ?? 0).toFixed(1)}%)</div>`;
        }
      },
      series: [
        {
          type: 'pie',
          radius: ['52%', '78%'],
          center: ['50%', '50%'],
          avoidLabelOverlap: true,
          itemStyle: {
            borderColor: currentPalette.cardBg,
            borderWidth: 2
          },
          label: { show: false },
          data: models.map((m, idx) => ({
            name: m.modelName,
            value: m.totalTokens,
            itemStyle: { color: currentPalette.pie[idx % currentPalette.pie.length] }
          }))
        }
      ]
    };

    chart.setOption(option);
    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(el);
    return () => {
      observer.disconnect();
      chart.dispose();
    };
  }, [models, theme, preset]);

  return (
    <section className="card flex h-full flex-col p-4 sm:p-5" aria-labelledby="model-share-title">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 id="model-share-title" className="text-sm font-semibold text-ink">
            {degraded ? '当前页模型分布' : '全站模型分布'}
          </h2>
          <p className="mt-0.5 text-xs text-muted">
            {degraded
              ? totalModelCount > 0
                ? `当前页模型用量占比（共 ${totalModelCount} 个模型）`
                : '当前页模型历史用量占比'
              : totalModelCount > 0
                ? `全站模型用量占比（共 ${totalModelCount} 个模型）`
                : '全站模型历史用量占比'}
          </p>
        </div>
        {onViewAll ? (
          <button type="button" onClick={onViewAll} className="text-btn shrink-0">
            <span>全部</span>
            <ArrowRight size={12} aria-hidden="true" />
          </button>
        ) : null}
      </div>

      {loading && models.length === 0 ? (
        <div className="mt-4 flex flex-1 flex-col gap-3">
          <Skeleton className="mx-auto h-36 w-36 rounded-full" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-5/6" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      ) : models.length === 0 ? (
        <EmptyState title="暂无模型分布" hint="等待模型数据上报" className="flex-1" />
      ) : (
        <div className="mt-3 flex flex-1 flex-col justify-between gap-3">
          <div ref={chartRef} className="h-[150px] w-full" aria-label={degraded ? '当前页模型用量环形图' : '全站模型用量环形图'} />
          <ul className="space-y-2">
            {models.map((item, idx) => (
              <li key={item.modelName} className="flex items-center justify-between gap-2 text-xs">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: palette.pie[idx % palette.pie.length] }}
                    aria-hidden="true"
                  />
                  {item.modelName === '其他模型' ? (
                    <span className="truncate text-muted">其他模型</span>
                  ) : (
                    <ModelBadge model={item.modelName} variant="plain" />
                  )}
                </div>
                <span className="shrink-0 font-mono text-[11px] text-muted tabular-nums">
                  {formatPercent(item.share, 1)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
