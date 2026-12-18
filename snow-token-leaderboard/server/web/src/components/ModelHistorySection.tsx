import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUpDown, Search } from 'lucide-react';
import type { ModelStatItem, Range } from '../types';
import type { TableDensity } from '../hooks/useUiPreferences';
import { formatExact, formatPercent, formatTokens, toNumber } from '../lib/format';
import { mergeModelStats } from '../lib/models';
import { ModelBadge } from './ModelBadge';
import { EmptyState, Skeleton } from './ui';

type ModelSortKey = 'totalTokens' | 'requests' | 'users' | 'cacheHitRate' | 'avgTokensPerRequest';

const SORT_HEADERS: Array<{ key: ModelSortKey; label: string }> = [
  { key: 'totalTokens', label: '总 Tokens' },
  { key: 'cacheHitRate', label: '缓存命中率' },
  { key: 'requests', label: '总请求数' },
  { key: 'avgTokensPerRequest', label: '均次 Tokens' },
  { key: 'users', label: '使用人数' }
];

const RANGE_LABELS: Record<Range, string> = {
  today: '今日',
  yesterday: '昨天',
  '7d': '近 7 天',
  '30d': '近 30 天',
  all: '全部时间'
};

interface ModelHistorySectionProps {
  items: ModelStatItem[];
  totalTokens: number;
  loading: boolean;
  range: Range;
  density: TableDensity;
}

export function ModelHistorySection({
  items,
  totalTokens,
  loading,
  range,
  density
}: ModelHistorySectionProps) {
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<ModelSortKey>('totalTokens');
  const cellPadY = density === 'compact' ? 'py-2' : 'py-3';
  const mergedItems = useMemo(() => mergeModelStats(items), [items]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list =
      q.length > 0
        ? mergedItems.filter((item) => item.modelName.toLowerCase().includes(q))
        : mergedItems;
    return [...list].sort((a, b) => toNumber(b[sortKey]) - toNumber(a[sortKey]));
  }, [mergedItems, search, sortKey]);

  const totalRequests = useMemo(
    () => mergedItems.reduce((sum, item) => sum + toNumber(item.requests), 0),
    [mergedItems]
  );

  const maxModelTokens = Math.max(...filtered.map((item) => toNumber(item.totalTokens)), 1);

  return (
    <section className="card overflow-hidden" aria-labelledby="model-history-title">
      <div className="flex flex-col gap-3 border-b border-line px-4 py-3.5 sm:px-5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="model-history-title" className="text-sm font-semibold text-ink">
            Snow App 全站模型历史用量
          </h2>
          <span className="rounded-full bg-panel px-2 py-0.5 font-mono text-[11px] text-muted tabular-nums">
            共 {mergedItems.length} 个模型
          </span>
          <span className="hidden text-xs text-muted sm:inline">{RANGE_LABELS[range]}</span>

          <div className="ml-auto flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <div className="hidden items-center gap-2 text-xs text-muted lg:flex">
              <span className="rounded-md bg-panel px-2 py-1 font-mono text-[11px] tabular-nums">
                总用量 {formatTokens(totalTokens)}
              </span>
              <span className="rounded-md bg-panel px-2 py-1 font-mono text-[11px] tabular-nums">
                总请求 {formatTokens(totalRequests)}
              </span>
            </div>
            <div className="relative flex-1 sm:w-60 sm:flex-none">
              <Search
                size={15}
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted"
                aria-hidden="true"
              />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="筛选模型名称或前缀"
                aria-label="筛选模型名称"
                className="h-9 w-full rounded-[var(--radius-control)] border border-line bg-page pl-8 pr-3 text-sm text-ink placeholder:text-muted/70"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 md:hidden" role="group" aria-label="模型排序">
          {SORT_HEADERS.map((h) => {
            const active = sortKey === h.key;
            return (
              <button
                key={h.key}
                type="button"
                onClick={() => setSortKey(h.key)}
                aria-pressed={active}
                className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  active
                    ? 'border-accent/40 bg-accent/12 text-accent'
                    : 'border-line bg-page text-muted hover:text-ink'
                }`}
              >
                {h.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Mobile card list */}
      <div className="divide-y divide-line/70 md:hidden">
        {loading && items.length === 0 ? (
          <div className="space-y-3 p-4">
            {[0, 1, 2, 3].map((idx) => (
              <Skeleton key={idx} className="h-20 w-full" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <EmptyState
            title={search.trim().length > 0 ? '没有匹配的模型' : '当前区间暂无模型历史数据'}
            hint={search.trim().length > 0 ? '换个模型关键词试试' : '等待客户端上报模型明细后刷新'}
          />
        ) : (
          filtered.map((item, idx) => {
            const barPct = Math.min(100, Math.round((toNumber(item.totalTokens) / maxModelTokens) * 100));
            return (
              <div key={item.modelName} className="space-y-2 px-4 py-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="w-6 shrink-0 font-mono text-xs font-semibold text-muted tabular-nums">
                      {idx + 1}
                    </span>
                    <ModelBadge model={item.modelName} size="md" />
                  </div>
                  <span className="shrink-0 font-mono text-sm font-semibold text-ink tabular-nums">
                    {formatTokens(item.totalTokens)}
                  </span>
                </div>
                <div className="h-1 w-full overflow-hidden rounded-full bg-panel">
                  <div className="h-full rounded-full bg-accent/75" style={{ width: `${barPct}%` }} />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-muted tabular-nums">
                  <span>
                    {item.users} 人 · {formatTokens(item.requests)} 请求 · 命中 {formatPercent(item.cacheHitRate, 1)}
                  </span>
                  <span>
                    {item.firstDate && item.lastDate ? `${item.firstDate.slice(5)} ~ ${item.lastDate.slice(5)}` : ''}
                  </span>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Desktop table */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full min-w-[920px] border-collapse text-sm" aria-label="全站模型历史用量">
          <thead>
            <tr className="border-b border-line bg-panel/60 text-xs">
              <th scope="col" className="w-14 px-3 py-2 text-left font-medium text-muted">
                序号
              </th>
              <th scope="col" className="min-w-[200px] px-3 py-2 text-left font-medium text-muted">
                模型
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                <button
                  type="button"
                  onClick={() => setSortKey('totalTokens')}
                  className={`inline-flex items-center gap-1 ${sortKey === 'totalTokens' ? 'text-accent' : 'text-muted hover:text-ink'}`}
                >
                  总 Tokens
                  {sortKey === 'totalTokens' ? <ArrowDown size={12} /> : <ArrowUpDown size={12} />}
                </button>
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium text-muted">
                输入 / 输出
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                <button
                  type="button"
                  onClick={() => setSortKey('cacheHitRate')}
                  className={`inline-flex items-center gap-1 ${sortKey === 'cacheHitRate' ? 'text-accent' : 'text-muted hover:text-ink'}`}
                >
                  缓存命中率
                  {sortKey === 'cacheHitRate' ? <ArrowDown size={12} /> : <ArrowUpDown size={12} />}
                </button>
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                <button
                  type="button"
                  onClick={() => setSortKey('requests')}
                  className={`inline-flex items-center gap-1 ${sortKey === 'requests' ? 'text-accent' : 'text-muted hover:text-ink'}`}
                >
                  请求数
                  {sortKey === 'requests' ? <ArrowDown size={12} /> : <ArrowUpDown size={12} />}
                </button>
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                <button
                  type="button"
                  onClick={() => setSortKey('avgTokensPerRequest')}
                  className={`inline-flex items-center gap-1 ${sortKey === 'avgTokensPerRequest' ? 'text-accent' : 'text-muted hover:text-ink'}`}
                >
                  均次 Tokens
                  {sortKey === 'avgTokensPerRequest' ? <ArrowDown size={12} /> : <ArrowUpDown size={12} />}
                </button>
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                <button
                  type="button"
                  onClick={() => setSortKey('users')}
                  className={`inline-flex items-center gap-1 ${sortKey === 'users' ? 'text-accent' : 'text-muted hover:text-ink'}`}
                >
                  使用人数
                  {sortKey === 'users' ? <ArrowDown size={12} /> : <ArrowUpDown size={12} />}
                </button>
              </th>
              <th scope="col" className="px-3 py-2 text-left font-medium text-muted">
                活跃周期
              </th>
            </tr>
          </thead>
          <tbody>
            {loading && items.length === 0 ? (
              Array.from({ length: 6 }).map((_, idx) => (
                <tr key={idx} className="border-b border-line/70">
                  {Array.from({ length: 9 }).map((__, cellIdx) => (
                    <td key={cellIdx} className={`px-3 ${cellPadY}`}>
                      <Skeleton className={`h-4 ${cellIdx === 1 ? 'w-36' : 'w-14'}`} />
                    </td>
                  ))}
                </tr>
              ))
            ) : filtered.length === 0 ? (
              <tr>
                <td colSpan={9}>
                  <EmptyState
                    title={search.trim().length > 0 ? '没有匹配的模型' : '当前区间暂无模型历史数据'}
                    hint={search.trim().length > 0 ? '换个模型关键词试试' : '等待客户端上报模型明细后刷新'}
                  />
                </td>
              </tr>
            ) : (
              filtered.map((item, idx) => {
                const barPct = Math.min(100, Math.round((toNumber(item.totalTokens) / maxModelTokens) * 100));
                return (
                  <tr
                    key={item.modelName}
                    className="border-b border-line/70 transition-colors last:border-b-0 hover:bg-panel/60"
                  >
                    <td className={`px-3 ${cellPadY} font-mono text-xs text-muted tabular-nums`}>{idx + 1}</td>
                    <td className={`max-w-[260px] px-3 ${cellPadY}`}>
                      <ModelBadge model={item.modelName} size="md" />
                    </td>
                    <td className={`px-3 ${cellPadY} text-right`}>
                      <div className="inline-flex flex-col items-end gap-1">
                        <span
                          className="font-mono font-medium text-ink tabular-nums"
                          title={`${formatExact(item.totalTokens)} Tokens (${formatPercent(item.share, 1)})`}
                        >
                          {formatTokens(item.totalTokens)}
                        </span>
                        <div className="h-1 w-20 overflow-hidden rounded-full bg-panel">
                          <div className="h-full rounded-full bg-accent/75" style={{ width: `${barPct}%` }} />
                        </div>
                      </div>
                    </td>
                    <td className={`px-3 ${cellPadY} text-right font-mono text-xs leading-5 text-muted tabular-nums`}>
                      <div className="inline-grid grid-cols-[1rem_1fr] items-baseline gap-x-1.5 text-right">
                        <span className="text-left text-[11px] text-muted/75">入</span>
                        <span title={`未缓存输入 ${formatExact(item.inputTokens)}`}>{formatTokens(item.inputTokens)}</span>
                        <span className="text-left text-[11px] text-muted/75">出</span>
                        <span title={`输出 ${formatExact(item.outputTokens)}`}>{formatTokens(item.outputTokens)}</span>
                      </div>
                    </td>
                    <td className={`px-3 ${cellPadY} text-right font-mono tabular-nums`}>
                      <span
                        className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${
                          item.cacheHitRate >= 0.7
                            ? 'bg-accent/12 text-accent'
                            : item.cacheHitRate >= 0.4
                              ? 'bg-accent2/12 text-accent2'
                              : 'bg-panel text-muted'
                        }`}
                      >
                        {formatPercent(item.cacheHitRate)}
                      </span>
                    </td>
                    <td
                      className={`px-3 ${cellPadY} text-right font-mono tabular-nums`}
                      title={`${formatExact(item.requests)} 次请求 · 错误 ${formatExact(item.errors)} 次`}
                    >
                      {formatTokens(item.requests)}
                    </td>
                    <td className={`px-3 ${cellPadY} text-right font-mono text-xs text-muted tabular-nums`}>
                      {formatTokens(item.avgTokensPerRequest)}
                    </td>
                    <td className={`px-3 ${cellPadY} text-right font-mono tabular-nums`}>{item.users}</td>
                    <td className={`whitespace-nowrap px-3 ${cellPadY} font-mono text-xs text-muted tabular-nums`}>
                      {item.firstDate && item.lastDate
                        ? `${item.firstDate.slice(5)} ~ ${item.lastDate.slice(5)} (${item.activeDays}天)`
                        : '—'}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
