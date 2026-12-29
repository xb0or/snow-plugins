import type { CSSProperties, RefObject } from 'react';
import { ArrowDown, ArrowUpDown, ChevronLeft, ChevronRight, Search } from 'lucide-react';
import type { LeaderboardItem, LeaderboardResponse, Range, SortBy } from '../types';
import type { StylePreset, TableDensity } from '../hooks/useUiPreferences';
import { formatDateTime, formatExact, formatPercent, formatRank, formatTokens, toNumber } from '../lib/format';
import { avatarColor, avatarInitial } from '../lib/avatar';
import { PAGE_SIZE } from '../lib/constants';
import { costTooltip, formatCost, PRICING_NOTE, type UserCostEstimate } from '../lib/pricing';
import { ModelBadge } from './ModelBadge';
import { HourlySparkline } from './HourlySparkline';
import { EmptyState, Skeleton } from './ui';

function CostValue({ estimate }: { estimate?: UserCostEstimate | null }) {
  if (estimate === undefined) return <span className="text-muted">…</span>;
  if (estimate === null) return <span className="text-muted">—</span>;
  return (
    <span className="cursor-help" title={costTooltip(estimate)}>
      {formatCost(estimate.total)}
    </span>
  );
}

function FlagBadges({ flags }: { flags?: string[] }) {
  if (!flags || flags.length === 0) return null;
  return (
    <>
      {flags.includes('new_account') ? (
        <span
          title="账号创建不足 24 小时且用量较高，数据待核验"
          className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-600"
        >
          新账号
        </span>
      ) : null}
      {flags.includes('high_avg') ? (
        <span
          title="单请求均次 Tokens 超过 2M，数据待核验"
          className="shrink-0 rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-medium text-rose-600"
        >
          均次异常
        </span>
      ) : null}
    </>
  );
}

const SORT_OPTIONS: Array<{ value: SortBy; label: string }> = [
  { value: 'total_tokens', label: '总 Tokens' },
  { value: 'output_tokens', label: '输出 Tokens' },
  { value: 'requests', label: '请求数' },
  { value: 'cache_hit_rate', label: '缓存命中率' }
];

const RANGE_LABELS: Record<Range, string> = {
  today: '今日',
  yesterday: '昨天',
  '7d': '近 7 天',
  '30d': '近 30 天',
  all: '全部时间'
};

interface SortHeaderProps {
  label: string;
  value: SortBy;
  sortBy: SortBy;
  onSort: (value: SortBy) => void;
  align?: 'left' | 'right';
}

function SortHeader({ label, value, sortBy, onSort, align = 'right' }: SortHeaderProps) {
  const active = sortBy === value;
  return (
    <th
      scope="col"
      aria-sort={active ? 'descending' : 'none'}
      className={`px-3 py-2 font-medium ${align === 'right' ? 'text-right' : 'text-left'}`}
    >
      <button
        type="button"
        onClick={() => onSort(value)}
        title={`按${label}降序排序`}
        className={`inline-flex items-center gap-1 transition-colors ${
          active ? 'text-accent' : 'text-muted hover:text-ink'
        }`}
      >
        {label}
        {active ? (
          <ArrowDown size={12} aria-hidden="true" />
        ) : (
          <ArrowUpDown size={12} aria-hidden="true" />
        )}
      </button>
    </th>
  );
}

function cacheHitBadgeClass(rate: number): string {
  if (rate >= 0.7) return 'bg-accent/12 text-accent';
  if (rate >= 0.4) return 'bg-accent2/12 text-accent2';
  return 'bg-panel text-muted';
}

function rankBadgeClass(rank: number): string {
  if (rank === 1) return 'inline-flex h-6 min-w-[24px] items-center justify-center rounded-full bg-gold/15 px-1.5 font-semibold text-gold';
  if (rank === 2) return 'inline-flex h-6 min-w-[24px] items-center justify-center rounded-full bg-silver/15 px-1.5 font-semibold text-silver';
  if (rank === 3) return 'inline-flex h-6 min-w-[24px] items-center justify-center rounded-full bg-bronze/15 px-1.5 font-semibold text-bronze';
  return 'inline-flex h-6 min-w-[24px] items-center justify-center font-medium text-muted';
}

interface LeaderboardTableProps {
  board: LeaderboardResponse | null;
  loading: boolean;
  range: Range;
  sortBy: SortBy;
  onSortBy: (value: SortBy) => void;
  searchInput: string;
  onSearchInput: (value: string) => void;
  page: number;
  onPageChange: (page: number) => void;
  me: string | null;
  preset: StylePreset;
  density: TableDensity;
  onDensityChange: (density: TableDensity) => void;
  onSelectUser: (item: LeaderboardItem) => void;
  searchInputRef: RefObject<HTMLInputElement>;
  maxTokensReference: number;
  costs?: Record<string, UserCostEstimate | null>;
}

export function LeaderboardTable({
  board,
  loading,
  range,
  sortBy,
  onSortBy,
  searchInput,
  onSearchInput,
  page,
  onPageChange,
  me,
  preset,
  density,
  onDensityChange,
  onSelectUser,
  searchInputRef,
  maxTokensReference,
  costs = {}
}: LeaderboardTableProps) {
  const items = board?.items ?? [];
  const total = toNumber(board?.total);
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const currentPage = Math.min(Math.max(1, page), totalPages);
  const trimmedSearch = searchInput.trim();
  const cellPadY = density === 'compact' ? 'py-2' : 'py-3';
  const maxPageTokens = Math.max(
    maxTokensReference,
    ...items.map((item) => toNumber(item.totalTokens)),
    1
  );

  const renderSkeletonRows = () =>
    Array.from({ length: 6 }).map((_, index) => (
      <tr key={`skeleton-${index}`} className="border-b border-line/70">
        {Array.from({ length: 9 }).map((__, cellIndex) => (
          <td key={`skeleton-cell-${cellIndex}`} className={`px-3 ${cellPadY}`}>
            <Skeleton className={`h-4 ${cellIndex === 1 ? 'w-28' : 'w-16'}`} />
          </td>
        ))}
      </tr>
    ));

  return (
    <section className="card overflow-hidden" aria-labelledby="leaderboard-title">
      <div className="flex flex-col gap-3 border-b border-line px-4 py-3 sm:px-5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="leaderboard-title" className="text-sm font-semibold text-ink">
            用户排行榜
          </h2>
          <span className="rounded-full bg-panel px-2 py-0.5 font-mono text-[11px] text-muted tabular-nums">
            共 {total} 位用户
          </span>
          <span className="hidden text-xs text-muted sm:inline">{RANGE_LABELS[range]}</span>
          {loading ? <span className="text-[11px] font-medium text-accent">更新中</span> : null}

          <div className="ml-auto flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <div className="relative flex-1 sm:w-56 sm:flex-none">
              <Search
                size={15}
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted"
                aria-hidden="true"
              />
              <input
                ref={searchInputRef}
                type="search"
                value={searchInput}
                onChange={(event) => onSearchInput(event.target.value)}
                placeholder={preset === 'terminal' ? '搜索昵称 (按 / 聚焦)' : '搜索昵称'}
                aria-label="按昵称搜索用户"
                className="h-9 w-full rounded-[var(--radius-control)] border border-line bg-page pl-8 pr-3 text-sm text-ink placeholder:text-muted/70"
              />
            </div>

            <div className="seg-group hidden sm:inline-flex" role="group" aria-label="表格行密度">
              <button
                type="button"
                onClick={() => onDensityChange('comfortable')}
                aria-pressed={density === 'comfortable'}
                className={`seg-item px-2.5 py-1 text-[11px] ${
                  density === 'comfortable' ? 'seg-item-active' : ''
                }`}
              >
                舒适
              </button>
              <button
                type="button"
                onClick={() => onDensityChange('compact')}
                aria-pressed={density === 'compact'}
                className={`seg-item px-2.5 py-1 text-[11px] ${
                  density === 'compact' ? 'seg-item-active' : ''
                }`}
              >
                紧凑
              </button>
            </div>
          </div>
        </div>

        {/* Mobile sort pills */}
        <div className="flex flex-wrap items-center gap-1.5 md:hidden" role="group" aria-label="排序方式">
          {SORT_OPTIONS.map((option) => {
            const active = sortBy === option.value;
            return (
              <button
                key={option.value}
                type="button"
                onClick={() => onSortBy(option.value)}
                aria-pressed={active}
                className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  active
                    ? 'border-accent/40 bg-accent/12 text-accent'
                    : 'border-line bg-page text-muted hover:text-ink'
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Mobile Card View (< md) */}
      <div className="divide-y divide-line/70 md:hidden">
        {loading && items.length === 0 ? (
          <div className="space-y-3 p-4">
            {[0, 1, 2, 3].map((idx) => (
              <Skeleton key={idx} className="h-20 w-full" />
            ))}
          </div>
        ) : null}
        {!loading && items.length === 0 ? (
          <EmptyState
            title={trimmedSearch.length > 0 ? '没有匹配的用户' : '当前区间暂无数据'}
            hint={trimmedSearch.length > 0 ? '换个昵称关键词试试' : '等待客户端上报后刷新'}
          />
        ) : null}
        {items.map((item) => {
          const isMe = Boolean(me) && item.clientId === me;
          const shareRatio = Math.min(100, Math.round((toNumber(item.totalTokens) / maxPageTokens) * 100));
          return (
            <button
              key={item.clientId}
              type="button"
              onClick={() => onSelectUser(item)}
              className={`flex w-full flex-col gap-2.5 px-4 py-3 text-left transition-colors ${
                isMe ? 'bg-accent/[0.09]' : 'hover:bg-panel/50'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="w-7 shrink-0 font-mono text-xs font-semibold text-muted tabular-nums">
                    {formatRank(item.rank)}
                  </span>
                  <span
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white"
                    style={{ backgroundColor: avatarColor(item.clientId || item.displayName) }}
                    aria-hidden="true"
                  >
                    {avatarInitial(item.displayName)}
                  </span>
                  <span className="truncate text-sm font-medium text-ink">{item.displayName || '未命名用户'}</span>
                  <FlagBadges flags={item.flags} />
                  {isMe ? (
                    <span className="shrink-0 rounded bg-accent/15 px-1.5 py-0.5 text-[10px] font-medium text-accent">
                      我
                    </span>
                  ) : null}
                </div>
                <span className="shrink-0 font-mono text-sm font-semibold text-ink tabular-nums">
                  {formatTokens(item.totalTokens)}
                </span>
              </div>

              <div className="h-1 w-full overflow-hidden rounded-full bg-panel">
                <div className="h-full rounded-full bg-accent/75" style={{ width: `${shareRatio}%` }} />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <HourlySparkline values={item.hourly} />
                  <ModelBadge model={item.topModel} />
                </div>
                <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums">
                  <span className={`rounded-full px-2 py-0.5 ${cacheHitBadgeClass(item.cacheHitRate)}`}>
                    命中 {formatPercent(item.cacheHitRate, 1)}
                  </span>
                  <span className="text-muted">{formatTokens(item.requests)} 请求</span>
                  <span className="text-muted" title={PRICING_NOTE}>
                    估算 <CostValue estimate={costs[item.clientId]} />
                  </span>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Desktop Table View (>= md) */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full min-w-[1000px] border-collapse text-sm" aria-label="用户 Token 排行榜">
          <caption className="sr-only">
            {RANGE_LABELS[range]}用户 Token 用量排行，共 {total} 位用户，当前第 {currentPage} 页
          </caption>
          <thead>
            <tr className="border-b border-line bg-panel/60 text-xs">
              <th scope="col" className="w-16 px-3 py-2 text-left font-medium text-muted">
                排名
              </th>
              <th scope="col" className="min-w-[150px] px-3 py-2 text-left font-medium text-muted">
                昵称
              </th>
              <SortHeader label="总 Tokens" value="total_tokens" sortBy={sortBy} onSort={onSortBy} />
              <th
                scope="col"
                className="px-3 py-2 text-right font-medium text-muted"
                title={PRICING_NOTE}
              >
                估算价格
              </th>
              <SortHeader label="输入 / 输出" value="output_tokens" sortBy={sortBy} onSort={onSortBy} />
              <SortHeader label="缓存命中率" value="cache_hit_rate" sortBy={sortBy} onSort={onSortBy} />
              <SortHeader label="总请求数" value="requests" sortBy={sortBy} onSort={onSortBy} />
              <th scope="col" className="px-3 py-2 text-left font-medium text-muted">
                主力模型
              </th>
              <th scope="col" className="px-3 py-2 text-left font-medium text-muted">
                最近同步时间
              </th>
            </tr>
          </thead>
          <tbody>
            {loading && items.length === 0 ? renderSkeletonRows() : null}
            {!loading && items.length === 0 ? (
              <tr>
                <td colSpan={9}>
                  <EmptyState
                    title={trimmedSearch.length > 0 ? '没有匹配的用户' : '当前区间暂无数据'}
                    hint={trimmedSearch.length > 0 ? '换个昵称关键词试试' : '等待客户端上报后刷新'}
                  />
                </td>
              </tr>
            ) : null}
            {items.map((item, rowIdx) => {
              const isMe = Boolean(me) && item.clientId === me;
              const shareRatio = Math.min(100, Math.round((toNumber(item.totalTokens) / maxPageTokens) * 100));
              return (
                <tr
                  key={item.clientId}
                  onClick={() => onSelectUser(item)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      onSelectUser(item);
                    }
                  }}
                  tabIndex={0}
                  style={{ '--row-i': rowIdx } as CSSProperties}
                  title="点击查看该用户用量详情"
                  className={`row-rise cursor-pointer border-b border-line/70 transition-colors last:border-b-0 ${
                    isMe ? 'bg-accent/[0.09] hover:bg-accent/[0.13]' : 'hover:bg-panel/60'
                  }`}
                >
                  <td className={`px-3 ${cellPadY} text-left font-mono text-xs tabular-nums`}>
                    <span className={rankBadgeClass(item.rank)}>{formatRank(item.rank)}</span>
                  </td>
                  <td className={`max-w-[220px] px-3 ${cellPadY}`}>
                    <div className="flex min-w-0 flex-col gap-1">
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white"
                          style={{ backgroundColor: avatarColor(item.clientId || item.displayName) }}
                          aria-hidden="true"
                        >
                          {avatarInitial(item.displayName)}
                        </span>
                        <span className="truncate font-medium text-ink" title={item.displayName}>
                          {item.displayName || '未命名用户'}
                        </span>
                        <FlagBadges flags={item.flags} />
                        {isMe ? (
                          <span className="shrink-0 rounded bg-accent/15 px-1.5 py-0.5 text-[10px] font-medium text-accent">
                            我
                          </span>
                        ) : null}
                      </div>
                      <HourlySparkline values={item.hourly} className="pl-9" />
                    </div>
                  </td>
                  <td className={`px-3 ${cellPadY} text-right`}>
                    <div className="inline-flex flex-col items-end gap-1">
                      <span
                        className="font-mono font-medium text-ink tabular-nums"
                        title={`${formatExact(item.totalTokens)} Tokens`}
                      >
                        {formatTokens(item.totalTokens)}
                      </span>
                      <div className={`h-1 w-20 overflow-hidden rounded-full bg-panel ${item.rank <= 3 ? 'bar-shimmer' : ''}`}>
                        <div className="h-full rounded-full bg-accent/75" style={{ width: `${shareRatio}%` }} />
                      </div>
                    </div>
                  </td>
                  <td
                    className={`px-3 ${cellPadY} text-right font-mono text-xs text-ink tabular-nums`}
                    title={PRICING_NOTE}
                  >
                    <CostValue estimate={costs[item.clientId]} />
                  </td>
                  <td className={`px-3 ${cellPadY} text-right font-mono text-xs leading-5 text-muted tabular-nums`}>
                    <div className="inline-grid grid-cols-[1rem_1fr] items-baseline gap-x-1.5 text-right">
                      <span className="text-left text-[11px] text-muted/75">入</span>
                      <span title={`未缓存输入 ${formatExact(item.inputTokens)}`}>{formatTokens(item.inputTokens)}</span>
                      <span className="text-left text-[11px] text-muted/75">出</span>
                      <span title={`输出 ${formatExact(item.outputTokens)}`}>{formatTokens(item.outputTokens)}</span>
                    </div>
                  </td>
                  <td
                    className={`px-3 ${cellPadY} text-right font-mono tabular-nums`}
                    title={`缓存读取 ${formatExact(item.cacheReadTokens)}`}
                  >
                    <span
                      className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${cacheHitBadgeClass(
                        item.cacheHitRate
                      )}`}
                    >
                      {formatPercent(item.cacheHitRate)}
                    </span>
                  </td>
                  <td
                    className={`px-3 ${cellPadY} text-right font-mono tabular-nums`}
                    title={`${formatExact(item.requests)} 次请求`}
                  >
                    {formatTokens(item.requests)}
                  </td>
                  <td className={`max-w-[200px] px-3 ${cellPadY}`}>
                    <ModelBadge model={item.topModel} />
                  </td>
                  <td className={`whitespace-nowrap px-3 ${cellPadY} font-mono text-xs text-muted tabular-nums`}>
                    {formatDateTime(item.lastReportedAt)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3">
        <p className="font-mono text-xs text-muted tabular-nums">
          共 {total} 位用户 · 每页 {PAGE_SIZE} 条
        </p>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onPageChange(currentPage - 1)}
            disabled={currentPage <= 1}
            aria-label="上一页"
            title="上一页"
            className="icon-btn h-8 w-8"
          >
            <ChevronLeft size={16} aria-hidden="true" />
          </button>
          <span className="font-mono text-xs text-muted tabular-nums">
            第 {currentPage} / {totalPages} 页
          </span>
          <button
            type="button"
            onClick={() => onPageChange(currentPage + 1)}
            disabled={currentPage >= totalPages}
            aria-label="下一页"
            title="下一页"
            className="icon-btn h-8 w-8"
          >
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </div>
      </div>
    </section>
  );
}
