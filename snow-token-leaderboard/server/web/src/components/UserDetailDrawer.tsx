import { useEffect, useMemo, useRef, useState } from 'react';
import * as echarts from 'echarts';
import type { EChartsOption } from 'echarts';
import { X } from 'lucide-react';
import type { LeaderboardItem, ModelStatItem, Range } from '../types';
import type { ResolvedTheme } from '../hooks/useTheme';
import type { StylePreset } from '../hooks/useUiPreferences';
import { fetchUserModels, isAbortError } from '../lib/api';
import { avatarColor, avatarInitial } from '../lib/avatar';
import { getChartPalette } from '../lib/chartTheme';
import { formatDateTime, formatExact, formatPercent, formatRank, formatTokens, toNumber } from '../lib/format';
import {
  costTooltip,
  estimateModelCost,
  formatCost,
  PRICING_NOTE,
  type UserCostEstimate
} from '../lib/pricing';
import { computeComposition } from '../lib/stats';
import { ModelBadge } from './ModelBadge';
import { Skeleton } from './ui';

interface UserDetailDrawerProps {
  user: LeaderboardItem | null;
  range: Range;
  isMe: boolean;
  cost?: UserCostEstimate | null;
  onClose: () => void;
  theme: ResolvedTheme;
  preset: StylePreset;
}

export function UserDetailDrawer({ user, range, isMe, cost, onClose, theme, preset }: UserDetailDrawerProps) {
  const chartRef = useRef<HTMLDivElement | null>(null);
  const [userModels, setUserModels] = useState<ModelStatItem[] | null>(null);
  const [modelsLoading, setModelsLoading] = useState(false);

  const composition = useMemo(() => {
    if (!user) return null;
    return computeComposition({
      uncachedInput: user.inputTokens,
      cacheRead: user.cacheReadTokens,
      cacheWrite: user.cacheWriteTokens,
      output: user.outputTokens
    });
  }, [user]);

  useEffect(() => {
    if (!user) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [user, onClose]);

  useEffect(() => {
    if (!user) {
      setUserModels(null);
      setModelsLoading(false);
      return;
    }
    const controller = new AbortController();
    let cancelled = false;
    setModelsLoading(true);
    setUserModels(null);

    fetchUserModels(user.clientId, range, controller.signal)
      .then((res) => {
        if (!cancelled) setUserModels(Array.isArray(res.items) ? res.items : []);
      })
      .catch((error: unknown) => {
        if (!cancelled && !isAbortError(error)) setUserModels(null);
      })
      .finally(() => {
        if (!cancelled) setModelsLoading(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [user, range]);

  useEffect(() => {
    const el = chartRef.current;
    if (!user || !composition || !el) return;

    const chart = echarts.init(el, undefined, { renderer: 'canvas' });
    const palette = getChartPalette(theme, preset);
    const sliceColors = [palette.series[0], palette.series[1], palette.pie[3], palette.series[2]];

    const option: EChartsOption = {
      animationDuration: 280,
      tooltip: {
        trigger: 'item',
        backgroundColor: palette.tooltipBg,
        borderColor: palette.tooltipBorder,
        borderWidth: 1,
        textStyle: { color: palette.tooltipText, fontSize: 12 },
        formatter: (params: unknown) => {
          const item = params as { name?: string; value?: number; percent?: number };
          return `<div style="font-weight:600">${item.name ?? ''}</div><div style="font-variant-numeric:tabular-nums">${formatExact(item.value ?? 0)} (${(item.percent ?? 0).toFixed(1)}%)</div>`;
        }
      },
      series: [
        {
          type: 'pie',
          radius: ['56%', '82%'],
          center: ['50%', '50%'],
          itemStyle: {
            borderColor: palette.cardBg,
            borderWidth: 2
          },
          label: { show: false },
          data: composition.segments.map((seg, index) => ({
            name: seg.label,
            value: seg.value,
            itemStyle: { color: sliceColors[index] }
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
  }, [user, composition, theme, preset]);

  if (!user || !composition) return null;

  const requests = toNumber(user.requests);
  const errors = toNumber(user.errors);
  const successRate = requests > 0 ? Math.max(0, (requests - errors) / requests) : 1;
  const palette = getChartPalette(theme, preset);
  const sliceColors = [palette.series[0], palette.series[1], palette.pie[3], palette.series[2]];

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-black/45 backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={`${user.displayName} 用量详情`}
        className="drawer-slide-in relative z-10 flex h-full w-full max-w-md flex-col overflow-y-auto border-l border-line bg-card p-5 shadow-lift"
      >
        <div className="flex items-start justify-between gap-3 border-b border-line pb-4">
          <div className="flex min-w-0 items-center gap-3">
            <span
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-base font-semibold text-white"
              style={{ backgroundColor: avatarColor(user.clientId || user.displayName) }}
              aria-hidden="true"
            >
              {avatarInitial(user.displayName)}
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="rounded bg-panel px-1.5 py-0.5 font-mono text-xs font-semibold text-ink tabular-nums">
                  第 {formatRank(user.rank)} 名
                </span>
                <h2 className="truncate text-base font-semibold text-ink">
                  {user.displayName || '未命名用户'}
                </h2>
                {isMe ? (
                  <span className="shrink-0 rounded bg-accent/15 px-1.5 py-0.5 text-[10px] font-medium text-accent">
                    我
                  </span>
                ) : null}
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <ModelBadge model={user.topModel} size="md" />
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="关闭详情抽屉"
            className="icon-btn h-8 w-8"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="mt-4">
          <h3 className="text-xs font-semibold text-ink">Token 用量构成</h3>
          <div className="mt-2 grid grid-cols-1 items-center gap-3 rounded-[var(--radius-control)] border border-line bg-page/60 p-3 sm:grid-cols-2">
            <div ref={chartRef} className="h-[150px] w-full" aria-label="用户 Token 构成环形图" />
            <ul className="space-y-2">
              {composition.segments.map((seg, idx) => (
                <li key={seg.key} className="flex items-center justify-between gap-2 text-xs">
                  <span className="flex items-center gap-1.5 text-muted">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-sm"
                      style={{ backgroundColor: sliceColors[idx] }}
                      aria-hidden="true"
                    />
                    {seg.label}
                  </span>
                  <span className="font-mono text-ink tabular-nums" title={formatExact(seg.value)}>
                    {formatTokens(seg.value)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="mt-4">
          <h3 className="text-xs font-semibold text-ink">核心指标明细</h3>
          <dl className="mt-2 grid grid-cols-2 gap-2.5">
            <div className="rounded-[var(--radius-control)] border border-line bg-page/60 p-3">
              <dt className="text-[11px] text-muted">总 Tokens</dt>
              <dd className="mt-1 font-mono text-base font-semibold text-ink tabular-nums" title={formatExact(user.totalTokens)}>
                {formatTokens(user.totalTokens)}
              </dd>
            </div>
            <div className="rounded-[var(--radius-control)] border border-line bg-page/60 p-3">
              <dt className="text-[11px] text-muted">缓存命中率</dt>
              <dd className="mt-1 font-mono text-base font-semibold text-accent tabular-nums">
                {formatPercent(user.cacheHitRate)}
              </dd>
            </div>
            <div className="rounded-[var(--radius-control)] border border-line bg-page/60 p-3">
              <dt className="text-[11px] text-muted">总请求数</dt>
              <dd className="mt-1 font-mono text-base font-semibold text-ink tabular-nums" title={formatExact(requests)}>
                {formatTokens(requests)}
              </dd>
            </div>
            <div className="rounded-[var(--radius-control)] border border-line bg-page/60 p-3">
              <dt className="text-[11px] text-muted">请求成功率</dt>
              <dd className="mt-1 font-mono text-base font-semibold text-ink tabular-nums">
                {formatPercent(successRate)}
              </dd>
            </div>
            <div className="rounded-[var(--radius-control)] border border-line bg-page/60 p-3">
              <dt className="text-[11px] text-muted">未缓存输入</dt>
              <dd className="mt-1 font-mono text-sm font-medium text-ink tabular-nums" title={formatExact(user.inputTokens)}>
                {formatTokens(user.inputTokens)}
              </dd>
            </div>
            <div className="rounded-[var(--radius-control)] border border-line bg-page/60 p-3">
              <dt className="text-[11px] text-muted">输出 Tokens</dt>
              <dd className="mt-1 font-mono text-sm font-medium text-ink tabular-nums" title={formatExact(user.outputTokens)}>
                {formatTokens(user.outputTokens)}
              </dd>
            </div>
            <div className="rounded-[var(--radius-control)] border border-line bg-page/60 p-3">
              <dt className="text-[11px] text-muted">估算价格</dt>
              <dd
                className="mt-1 font-mono text-base font-semibold text-accent tabular-nums"
                title={cost ? costTooltip(cost) : PRICING_NOTE}
              >
                {cost ? formatCost(cost.total) : '—'}
              </dd>
            </div>
          </dl>
        </div>

        <div className="mt-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-ink">历史使用模型明细</h3>
            {userModels && userModels.length > 0 ? (
              <span className="font-mono text-[11px] text-muted tabular-nums">共 {userModels.length} 个模型</span>
            ) : null}
          </div>
          {modelsLoading ? (
            <div className="mt-2 space-y-2">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : userModels && userModels.length > 0 ? (
            <ul className="mt-2 space-y-2">
              {userModels.map((item) => {
                const sharePct = Math.min(100, Math.max(2, Math.round(toNumber(item.share) * 100)));
                return (
                  <li
                    key={item.modelName}
                    className="rounded-[var(--radius-control)] border border-line bg-page/60 p-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <ModelBadge model={item.modelName} />
                      <span
                        className="shrink-0 font-mono text-xs font-semibold text-ink tabular-nums"
                        title={formatExact(item.totalTokens)}
                      >
                        {formatTokens(item.totalTokens)}
                      </span>
                    </div>
                    <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-panel">
                      <div className="h-full rounded-full bg-accent/75" style={{ width: `${sharePct}%` }} />
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-muted tabular-nums">
                      <span>
                        占比 {formatPercent(item.share, 1)} · 命中 {formatPercent(item.cacheHitRate, 1)} ·{' '}
                        {formatTokens(item.requests)} 请求
                      </span>
                      <span title={PRICING_NOTE}>
                        估算 {formatCost(estimateModelCost(item).cost)}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between font-mono text-[11px] text-muted tabular-nums">
                      <span />
                      <span>
                        {item.firstDate && item.lastDate
                          ? `${item.firstDate.slice(5)}~${item.lastDate.slice(5)}`
                          : ''}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="mt-2 rounded-[var(--radius-control)] border border-line bg-page/60 px-3 py-2 text-xs text-muted">
              当前主力模型：{user.topModel || '暂无记录'}
            </p>
          )}
        </div>

        <div className="mt-5 border-t border-line pt-4 text-xs text-muted">
          <div className="flex items-center justify-between gap-2">
            <span>最近同步时间</span>
            <span className="font-mono tabular-nums">{formatDateTime(user.lastReportedAt)}</span>
          </div>
        </div>
      </aside>
    </div>
  );
}
