import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Activity, ArrowDownToLine, ArrowUpFromLine, CircleDollarSign, Coins, Database } from 'lucide-react';
import type { GlobalStats } from '../types';
import type { StylePreset } from '../hooks/useUiPreferences';
import { formatExact, formatPercent, formatTokens, toNumber } from '../lib/format';
import { formatCost, formatCostExact, PRICING_NOTE } from '../lib/pricing';
import { computeComposition } from '../lib/stats';
import { AnimatedNumber } from './AnimatedNumber';
import { Skeleton } from './ui';

interface KpiCardsProps {
  stats: GlobalStats | null;
  loading: boolean;
  preset: StylePreset;
  animateNumbers?: boolean;
  estimatedCost?: number | null;
}

interface KpiDefinition {
  key: string;
  label: string;
  raw: number;
  format: (n: number) => string;
  value: string;
  exact: string;
  sub: string;
  icon: LucideIcon;
}

function buildDefinitions(stats: GlobalStats | null, estimatedCost?: number | null): KpiDefinition[] {
  const totalTokens = toNumber(stats?.totalTokens);
  const avgDailyTokens = toNumber(stats?.avgDailyTokens);
  const inputTokens = toNumber(stats?.inputTokens);
  const cacheWriteTokens = toNumber(stats?.cacheWriteTokens);
  const cacheReadTokens = toNumber(stats?.cacheReadTokens);
  const outputTokens = toNumber(stats?.outputTokens);
  const avgDailyOutputTokens = toNumber(stats?.avgDailyOutputTokens);
  const cacheHitRate = toNumber(stats?.cacheHitRate);
  const requests = toNumber(stats?.requests);
  const users = toNumber(stats?.users);
  const successRate = toNumber(stats?.successRate);
  const costKnown = typeof estimatedCost === 'number' && Number.isFinite(estimatedCost);
  const costValue = costKnown ? estimatedCost : 0;

  return [
    {
      key: 'total',
      label: '全站总 Tokens',
      raw: totalTokens,
      format: formatTokens,
      value: formatTokens(totalTokens),
      exact: `${formatExact(totalTokens)} Tokens`,
      sub: `日均 ${formatTokens(avgDailyTokens)}`,
      icon: Coins
    },
    {
      key: 'input',
      label: '输入 Tokens（含缓存写入）',
      raw: inputTokens,
      format: formatTokens,
      value: formatTokens(inputTokens),
      exact: `${formatExact(inputTokens)} Tokens`,
      sub: `缓存写入 ${formatTokens(cacheWriteTokens)}`,
      icon: ArrowDownToLine
    },
    {
      key: 'output',
      label: '输出 Tokens',
      raw: outputTokens,
      format: formatTokens,
      value: formatTokens(outputTokens),
      exact: `${formatExact(outputTokens)} Tokens`,
      sub: `日均 ${formatTokens(avgDailyOutputTokens)}`,
      icon: ArrowUpFromLine
    },
    {
      key: 'cache',
      label: '全站缓存命中率',
      raw: cacheHitRate * 100,
      format: (n: number) => `${n.toFixed(2)}%`,
      value: `${(cacheHitRate * 100).toFixed(2)}%`,
      exact: `输入总量 ${formatExact(inputTokens)} · 缓存读取 ${formatExact(cacheReadTokens)}`,
      sub: `缓存读取 ${formatTokens(cacheReadTokens)}`,
      icon: Database
    },
    {
      key: 'requests',
      label: '全站总请求数',
      raw: requests,
      format: formatTokens,
      value: formatTokens(requests),
      exact: `${formatExact(requests)} 次请求`,
      sub: `${formatExact(users)} 人参与 · 成功率 ${formatPercent(successRate)}`,
      icon: Activity
    },
    {
      key: 'cost',
      label: '全站估算总成本',
      raw: costValue,
      format: (n: number) => (costKnown ? formatCost(n) : '—'),
      value: costKnown ? formatCost(costValue) : '—',
      exact: costKnown ? `${formatCostExact(costValue)} · ${PRICING_NOTE}` : PRICING_NOTE,
      sub: '按模型刊例价估算 · 不参与排名',
      icon: CircleDollarSign
    }
  ];
}

function MiniSparkline({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const span = Math.max(max - min, 1);
  const width = 180;
  const height = 42;
  const points = values
    .map((val, idx) => {
      const x = (idx / (values.length - 1)) * width;
      const y = height - 4 - ((val - min) / span) * (height - 8);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const areaPoints = `0,${height} ${points} ${width},${height}`;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className="h-10 w-full overflow-visible"
      aria-hidden="true"
    >
      <polygon points={areaPoints} fill="rgb(var(--c-accent) / 0.14)" />
      <polyline
        fill="none"
        stroke="rgb(var(--c-accent))"
        strokeWidth="2"
        vectorEffect="non-scaling-stroke"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points}
      />
    </svg>
  );
}

function handleSpotMove(event: ReactPointerEvent<HTMLElement>) {
  const rect = event.currentTarget.getBoundingClientRect();
  event.currentTarget.style.setProperty('--spot-x', `${event.clientX - rect.left}px`);
  event.currentTarget.style.setProperty('--spot-y', `${event.clientY - rect.top}px`);
}

const COMP_COLORS = ['bg-accent', 'bg-accent2', 'bg-indigo-400', 'bg-amber-400'];

export function KpiCards({ stats, loading, preset, animateNumbers = true, estimatedCost }: KpiCardsProps) {
  const definitions = buildDefinitions(stats, estimatedCost);
  const showSkeleton = loading && stats === null;
  const empty = !loading && stats === null;

  const composition = stats
    ? computeComposition({
        uncachedInput: stats.uncachedInputTokens,
        cacheRead: stats.cacheReadTokens,
        cacheWrite: stats.cacheWriteTokens,
        output: stats.outputTokens
      })
    : null;

  if (preset === 'linear') {
    const hero = definitions[0];
    const rest = definitions.slice(1);
    const dailyValues = (stats?.daily ?? []).map((d) => toNumber(d.totalTokens));

    return (
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
        <article
          onPointerMove={handleSpotMove}
          className="card card-interactive spotlight-card beam-card champion-glow card-rise flex min-w-0 flex-col justify-between p-4 sm:p-5 lg:col-span-5"
        >
          <div>
            <div className="flex items-start justify-between gap-2">
              <p className="text-xs font-medium text-muted">{hero.label}</p>
              <Coins size={16} className="shrink-0 text-accent" aria-hidden="true" />
            </div>
            {showSkeleton ? (
              <Skeleton className="mt-3 h-9 w-36" />
            ) : empty ? (
              <p className="mt-2 truncate font-mono text-3xl font-semibold tracking-tight text-ink tabular-nums">—</p>
            ) : (
              <p
                title={hero.exact}
                className="mt-2 truncate font-mono text-3xl font-semibold tracking-tight text-ink tabular-nums"
              >
                <AnimatedNumber value={hero.raw} format={hero.format} animate={animateNumbers} />
              </p>
            )}
            <p className="mt-1 text-xs text-muted tabular-nums">{empty ? '暂无数据' : hero.sub}</p>
          </div>

          <div className="mt-4 space-y-2.5">
            {dailyValues.length >= 2 ? <MiniSparkline values={dailyValues} /> : null}
            {composition && composition.total > 0 ? (
              <div>
                <div className="bar-shimmer flex h-1.5 w-full overflow-hidden rounded-full bg-panel">
                  {composition.segments.map((seg, idx) => (
                    <div
                      key={seg.key}
                      className={COMP_COLORS[idx]}
                      style={{ width: `${(seg.ratio * 100).toFixed(2)}%` }}
                      title={`${seg.label}: ${formatPercent(seg.ratio, 1)}`}
                    />
                  ))}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted tabular-nums">
                  {composition.segments.map((seg, idx) => (
                    <span key={seg.key} className="inline-flex items-center gap-1">
                      <span className={`h-1.5 w-1.5 rounded-full ${COMP_COLORS[idx]}`} aria-hidden="true" />
                      {seg.label} {formatPercent(seg.ratio, 0)}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </article>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:col-span-7">
          {rest.map((definition, idx) => {
            const Icon = definition.icon;
            return (
              <article
                key={definition.key}
                style={{ '--stagger': idx + 1 } as CSSProperties}
                className="card card-interactive card-rise min-w-0 p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="text-xs font-medium leading-5 text-muted">{definition.label}</p>
                  <Icon size={15} className="mt-0.5 shrink-0 text-muted" aria-hidden="true" />
                </div>
                {showSkeleton ? (
                  <Skeleton className="mt-3 h-7 w-24" />
                ) : empty ? (
                  <p className="mt-2 truncate font-mono text-2xl font-semibold tracking-tight text-ink tabular-nums">—</p>
                ) : (
                  <p
                    title={definition.exact}
                    className="mt-2 truncate font-mono text-2xl font-semibold tracking-tight text-ink tabular-nums"
                  >
                    <AnimatedNumber value={definition.raw} format={definition.format} animate={animateNumbers} />
                  </p>
                )}
                <p className="mt-1 truncate text-xs text-muted tabular-nums" title={empty ? '暂无数据' : definition.sub}>
                  {empty ? '暂无数据' : definition.sub}
                </p>
              </article>
            );
          })}
        </div>
      </div>
    );
  }

  if (preset === 'snow') {
    const hero = definitions[0];
    const rest = definitions.slice(1);
    return (
      <div className="flex h-full flex-col gap-3">
        <article
          onPointerMove={handleSpotMove}
          className="card card-interactive spotlight-card beam-card champion-glow card-rise min-w-0 bg-gradient-to-br from-accent/[0.09] via-card to-accent2/[0.06] p-4 sm:p-5"
        >
          <div className="flex items-start justify-between gap-2">
            <p className="text-xs font-medium text-muted">{hero.label}</p>
            <Coins size={16} className="shrink-0 text-accent" aria-hidden="true" />
          </div>
          {showSkeleton ? (
            <Skeleton className="mt-3 h-8 w-32" />
          ) : empty ? (
            <p className="mt-2 truncate font-display text-3xl font-bold tracking-tight text-ink tabular-nums">—</p>
          ) : (
            <p
              title={hero.exact}
              className="mt-2 truncate font-display text-3xl font-bold tracking-tight text-ink tabular-nums"
            >
              <AnimatedNumber value={hero.raw} format={hero.format} animate={animateNumbers} />
            </p>
          )}
          <p className="mt-1 text-xs text-muted tabular-nums">{empty ? '暂无数据' : hero.sub}</p>
        </article>

        <div className="grid flex-1 grid-cols-2 gap-3">
          {rest.map((definition, idx) => {
            const Icon = definition.icon;
            return (
              <article
                key={definition.key}
                style={{ '--stagger': idx + 1 } as CSSProperties}
                className="card card-interactive card-rise flex min-w-0 flex-col justify-between p-3.5 sm:p-4"
              >
                <div className="flex items-start justify-between gap-1.5">
                  <p className="line-clamp-2 text-[11px] font-medium leading-4 text-muted">{definition.label}</p>
                  <Icon size={14} className="mt-0.5 shrink-0 text-muted" aria-hidden="true" />
                </div>
                {showSkeleton ? (
                  <Skeleton className="mt-2 h-6 w-20" />
                ) : empty ? (
                  <p className="mt-2 truncate font-display text-xl font-bold tracking-tight text-ink tabular-nums">—</p>
                ) : (
                  <p
                    title={definition.exact}
                    className="mt-2 truncate font-display text-xl font-bold tracking-tight text-ink tabular-nums"
                  >
                    <AnimatedNumber value={definition.raw} format={definition.format} animate={animateNumbers} />
                  </p>
                )}
                <p className="mt-1 truncate text-[11px] text-muted tabular-nums" title={empty ? '暂无数据' : definition.sub}>
                  {empty ? '暂无数据' : definition.sub}
                </p>
              </article>
            );
          })}
        </div>
      </div>
    );
  }

  if (preset === 'terminal') {
    return (
      <div className="space-y-3">
        <div className="grid grid-cols-1 overflow-hidden rounded-[var(--radius-card)] border border-line bg-card sm:grid-cols-2 lg:grid-cols-3">
          {definitions.map((definition, index) => {
            const Icon = definition.icon;
            return (
              <article
                key={definition.key}
                className={`min-w-0 p-3.5 ${
                  index > 0 ? 'border-t border-line sm:border-l sm:border-t-0' : ''
                }`}
              >
                <div className="flex items-center justify-between gap-2 font-mono text-[11px] text-muted">
                  <span className="truncate">{definition.label}</span>
                  <Icon size={13} className="shrink-0" aria-hidden="true" />
                </div>
                {showSkeleton ? (
                  <Skeleton className="mt-2 h-7 w-24" />
                ) : empty ? (
                  <p className="mt-1.5 truncate font-mono text-2xl font-bold tracking-tight text-ink tabular-nums">—</p>
                ) : (
                  <p
                    title={definition.exact}
                    className="mt-1.5 truncate font-mono text-2xl font-bold tracking-tight text-ink tabular-nums"
                  >
                    <AnimatedNumber value={definition.raw} format={definition.format} animate={animateNumbers} />
                  </p>
                )}
                <p className="mt-1 truncate font-mono text-[11px] text-muted tabular-nums">
                  {empty ? '暂无数据' : definition.sub}
                </p>
              </article>
            );
          })}
        </div>

        {composition && composition.total > 0 ? (
          <div className="card px-3.5 py-2.5 font-mono text-[11px]">
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-ink">TOKEN_COMPOSITION</span>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-muted tabular-nums">
                {composition.segments.map((seg, idx) => (
                  <span key={seg.key} className="inline-flex items-center gap-1.5">
                    <span className={`h-2 w-2 ${COMP_COLORS[idx]}`} aria-hidden="true" />
                    <span>
                      {seg.label} {formatPercent(seg.ratio, 1)}
                    </span>
                  </span>
                ))}
              </div>
            </div>
            <div className="bar-shimmer flex h-2 w-full overflow-hidden bg-panel">
              {composition.segments.map((seg, idx) => (
                <div
                  key={seg.key}
                  className={COMP_COLORS[idx]}
                  style={{ width: `${(seg.ratio * 100).toFixed(2)}%` }}
                  title={`${seg.label}: ${formatExact(seg.value)}`}
                />
              ))}
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  // Cyber preset
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {definitions.map((definition, index) => {
        const Icon = definition.icon;
        return (
          <article
            key={definition.key}
            style={{ '--stagger': index } as CSSProperties}
            className={`card card-interactive card-rise min-w-0 p-4 ${index === 0 ? 'champion-glow border-accent/45' : ''}`}
          >
            <div className="flex items-start justify-between gap-2">
              <p className="text-xs font-medium leading-5 text-muted">{definition.label}</p>
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-panel text-accent">
                <Icon size={13} aria-hidden="true" />
              </span>
            </div>
            {showSkeleton ? (
              <Skeleton className="mt-3 h-7 w-24" />
            ) : empty ? (
              <p className="mt-2 truncate font-mono text-2xl font-semibold tracking-tight text-ink tabular-nums">—</p>
            ) : (
              <p
                title={definition.exact}
                className="mt-2 truncate font-mono text-2xl font-semibold tracking-tight text-ink tabular-nums"
              >
                <AnimatedNumber value={definition.raw} format={definition.format} animate={animateNumbers} />
              </p>
            )}
            <p className="mt-1 truncate text-xs text-muted tabular-nums" title={empty ? '暂无数据' : definition.sub}>
              {empty ? '暂无数据' : definition.sub}
            </p>
          </article>
        );
      })}
    </div>
  );
}
