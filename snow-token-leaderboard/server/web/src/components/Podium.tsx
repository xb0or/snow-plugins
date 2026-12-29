import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import { Crown, Medal } from 'lucide-react';
import type { LeaderboardItem } from '../types';
import type { StylePreset } from '../hooks/useUiPreferences';
import { avatarColor, avatarInitial } from '../lib/avatar';
import { formatExact, formatPercent, formatRank, formatTokens } from '../lib/format';
import { costTooltip, formatCost, type UserCostEstimate } from '../lib/pricing';
import { ModelBadge } from './ModelBadge';
import { HourlySparkline } from './HourlySparkline';
import { Skeleton } from './ui';

function PodiumCost({ estimate }: { estimate?: UserCostEstimate | null }) {
  if (!estimate) return null;
  return (
    <span
      className="cursor-help font-mono text-[11px] text-muted tabular-nums"
      title={costTooltip(estimate)}
    >
      估算 {formatCost(estimate.total)}
    </span>
  );
}

interface PodiumProps {
  items: LeaderboardItem[];
  loading: boolean;
  preset: StylePreset;
  me: string | null;
  costs?: Record<string, UserCostEstimate | null>;
  onSelectUser: (item: LeaderboardItem) => void;
}

function handleSpotMove(event: ReactPointerEvent<HTMLElement>) {
  const rect = event.currentTarget.getBoundingClientRect();
  event.currentTarget.style.setProperty('--spot-x', `${event.clientX - rect.left}px`);
  event.currentTarget.style.setProperty('--spot-y', `${event.clientY - rect.top}px`);
}

function getTierStyles(rank: number, preset: StylePreset) {
  if (rank === 1) {
    return {
      badgeClass: 'bg-gold/15 text-gold border-gold/30',
      cardClass:
        preset === 'cyber'
          ? 'border-gold/50 bg-gradient-to-b from-gold/[0.12] to-card sm:pb-6'
          : 'border-gold/45 bg-gold/[0.06] sm:pb-6'
    };
  }
  if (rank === 2) {
    return {
      badgeClass: 'bg-silver/15 text-silver border-silver/30',
      cardClass: preset === 'cyber' ? 'border-silver/40 bg-card/90' : 'border-line bg-card'
    };
  }
  return {
    badgeClass: 'bg-bronze/15 text-bronze border-bronze/30',
    cardClass: preset === 'cyber' ? 'border-bronze/40 bg-card/90' : 'border-line bg-card'
  };
}

export function Podium({ items, loading, preset, me, costs = {}, onSelectUser }: PodiumProps) {
  if (loading && items.length === 0) {
    return (
      <div className="mb-4 grid grid-cols-3 items-end gap-2 sm:gap-4">
        {[0, 1, 2].map((index) => (
          <div key={index} className="card flex flex-col items-center gap-2 px-3 py-5">
            <Skeleton className="h-12 w-12 rounded-full" />
            <Skeleton className="h-4 w-16" />
            <Skeleton className="h-3 w-12" />
          </div>
        ))}
      </div>
    );
  }

  if (items.length === 0) return null;

  const order = preset === 'terminal' ? [0, 1, 2] : [1, 0, 2];
  const entries = order.map((position) => items[position]).filter((item): item is LeaderboardItem => Boolean(item));
  const topTokens = Math.max(items[0]?.totalTokens ?? 0, 1);

  if (preset === 'terminal') {
    return (
      <div className="mb-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        {entries.map((item) => {
          const isMe = Boolean(me) && item.clientId === me;
          return (
            <button
              key={item.clientId}
              type="button"
              onClick={() => onSelectUser(item)}
              className={`card card-interactive flex min-w-0 flex-col gap-2 p-3.5 text-left font-mono transition-colors hover:border-accent/60 ${
                item.rank === 1 ? 'border-accent/50 bg-accent/[0.05]' : ''
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-accent">TOP {formatRank(item.rank)}</span>
                <div className="flex items-center gap-1.5">
                  {isMe ? (
                    <span className="rounded bg-accent/15 px-1.5 py-0.5 text-[10px] font-medium text-accent">我</span>
                  ) : null}
                  <span className="text-[11px] text-muted tabular-nums">
                    HIT {formatPercent(item.cacheHitRate, 1)}
                  </span>
                </div>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-sm font-semibold text-ink">{item.displayName || '未命名用户'}</span>
                <span className="shrink-0 text-sm font-bold text-ink tabular-nums">
                  {formatTokens(item.totalTokens)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <ModelBadge model={item.topModel} variant="plain" />
                <PodiumCost estimate={costs[item.clientId]} />
              </div>
              <HourlySparkline values={item.hourly} className="mt-0.5" />
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div className="mb-4 grid grid-cols-3 items-end gap-2 sm:gap-4">
      {entries.map((item, idx) => {
        const isFirst = item.rank === 1;
        const isMe = Boolean(me) && item.clientId === me;
        const tier = getTierStyles(item.rank, preset);
        const sharePct = Math.min(100, Math.round((item.totalTokens / topTokens) * 100));

        return (
          <button
            key={item.clientId}
            type="button"
            onClick={() => onSelectUser(item)}
            onPointerMove={handleSpotMove}
            title="点击查看用量详情"
            style={{ '--stagger': idx } as CSSProperties}
            className={`card card-interactive spotlight-card card-rise flex min-w-0 flex-col items-center px-2 pb-4 pt-4 text-center sm:px-3 ${
              isFirst ? 'beam-card champion-glow' : ''
            } ${tier.cardClass}`}
          >
            <div className="mb-2 flex items-center gap-1">
              {isFirst ? (
                <Crown size={15} className="crown-float text-gold" aria-hidden="true" />
              ) : (
                <Medal size={13} className={item.rank === 2 ? 'text-silver' : 'text-bronze'} aria-hidden="true" />
              )}
              <span
                className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${tier.badgeClass}`}
              >
                TOP {formatRank(item.rank)}
              </span>
            </div>

            <span
              className={`flex items-center justify-center rounded-full font-semibold text-white ring-2 ring-card ${
                isFirst ? 'h-14 w-14 text-lg' : 'h-11 w-11 text-base'
              }`}
              style={{ backgroundColor: avatarColor(item.clientId || item.displayName) }}
              aria-hidden="true"
            >
              {avatarInitial(item.displayName)}
            </span>

            <div className="mt-2 flex w-full items-center justify-center gap-1">
              <p className="truncate text-sm font-semibold text-ink" title={item.displayName}>
                {item.displayName || '未命名用户'}
              </p>
              {isMe ? (
                <span className="shrink-0 rounded bg-accent/15 px-1.5 py-0.5 text-[10px] font-medium text-accent">
                  我
                </span>
              ) : null}
            </div>

            <p
              className={`mt-0.5 w-full truncate font-mono font-semibold text-ink tabular-nums ${
                isFirst ? 'text-base' : 'text-sm'
              }`}
              title={`${formatExact(item.totalTokens)} Tokens`}
            >
              {formatTokens(item.totalTokens)}
            </p>
            <PodiumCost estimate={costs[item.clientId]} />

            <div className="bar-shimmer mt-2 hidden w-4/5 overflow-hidden rounded-full bg-panel sm:block">
              <div
                className={`h-1 rounded-full ${isFirst ? 'bg-gold' : 'bg-accent/70'}`}
                style={{ width: `${sharePct}%` }}
              />
            </div>

            <HourlySparkline values={item.hourly} className="mt-1.5" />

            <div className="mt-2 flex max-w-full justify-center">
              <ModelBadge model={item.topModel} />
            </div>
          </button>
        );
      })}
    </div>
  );
}
