import { ArrowUpRight, Crosshair, Flame, Trophy } from 'lucide-react';
import type { RankResponse } from '../types';
import type { StylePreset } from '../hooks/useUiPreferences';
import { formatExact, formatRank, formatTokens } from '../lib/format';
import { computeRankProgress } from '../lib/stats';

interface MyRankBannerProps {
  me: string | null;
  myRank: RankResponse | null;
  meLoading: boolean;
  canLocate: boolean;
  onLocate: () => void;
  preset: StylePreset;
}

export function MyRankBanner({ me, myRank, meLoading, canLocate, onLocate, preset }: MyRankBannerProps) {
  if (!me) return null;

  const progress = computeRankProgress(myRank);

  if (!progress) {
    return (
      <div className="card flex items-center justify-between gap-2 px-4 py-2.5 text-xs text-muted">
        <span>{meLoading && !myRank ? '正在读取你的排名与追赶战报...' : '当前区间暂无你的上报数据'}</span>
      </div>
    );
  }

  if (preset === 'terminal') {
    return (
      <div className="card flex flex-wrap items-center gap-x-4 gap-y-2 border-accent/40 bg-accent/[0.06] px-3.5 py-2 font-mono text-xs">
        <span className="font-semibold text-accent">ME RANK {formatRank(progress.rank)}</span>
        <span className="text-muted">TOTAL {progress.totalUsers}</span>
        <span className="text-ink tabular-nums" title={`${formatExact(progress.myTokens)} Tokens`}>
          TOKENS {formatTokens(progress.myTokens)}
        </span>
        {progress.prevName ? (
          <span className="text-muted tabular-nums">
            GAP_PREV({progress.prevName}) -{formatTokens(progress.gapTokens)}
          </span>
        ) : (
          <span className="text-gold">TOP_1 LEADER</span>
        )}
        {progress.nextName ? (
          <span className="text-muted tabular-nums">
            LEAD_NEXT +{formatTokens(progress.leadTokens)}
          </span>
        ) : null}
        {canLocate ? (
          <button type="button" onClick={onLocate} className="text-btn ml-auto">
            <Crosshair size={13} aria-hidden="true" />
            定位到我
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <section
      aria-label="我的排名与追赶进度"
      className={`card px-4 py-3 sm:px-5 ${
        preset === 'cyber'
          ? 'border-accent/40 bg-gradient-to-r from-accent/[0.09] via-card to-accent2/[0.08]'
          : 'border-accent/35 bg-accent/[0.06]'
      }`}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-accent/15 text-accent">
            {progress.rank === 1 ? <Trophy size={16} aria-hidden="true" /> : <Flame size={16} aria-hidden="true" />}
          </span>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-ink tabular-nums">
                当前第 {formatRank(progress.rank)} 名
              </span>
              <span className="rounded-full bg-card/80 px-2 py-0.5 text-[11px] font-medium text-muted tabular-nums">
                共 {progress.totalUsers} 人
              </span>
            </div>
            <p className="text-xs text-muted tabular-nums" title={`${formatExact(progress.myTokens)} Tokens`}>
              我的累计 <span className="font-semibold text-ink">{formatTokens(progress.myTokens)}</span> Tokens
            </p>
          </div>
        </div>

        <div className="flex min-w-[220px] flex-1 flex-col gap-1.5 sm:max-w-md">
          {progress.prevName ? (
            <>
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1 truncate text-ink">
                  <ArrowUpRight size={13} className="shrink-0 text-accent" aria-hidden="true" />
                  <span className="truncate">
                    距上一名 <strong className="font-medium">{progress.prevName}</strong> 差{' '}
                    <strong className="font-mono font-semibold text-accent tabular-nums">
                      {formatTokens(progress.gapTokens)}
                    </strong>
                  </span>
                </span>
                <span className="shrink-0 font-mono text-[11px] text-muted tabular-nums">
                  {progress.chasePercent.toFixed(0)}%
                </span>
              </div>
              <div className="bar-shimmer h-1.5 w-full overflow-hidden rounded-full bg-panel">
                <div
                  className={`h-full rounded-full transition-all ${
                    preset === 'cyber'
                      ? 'bg-gradient-to-r from-accent to-accent2'
                      : 'bg-accent'
                  }`}
                  style={{ width: `${progress.chasePercent}%` }}
                />
              </div>
            </>
          ) : (
            <div className="flex items-center gap-2 text-xs font-medium text-gold">
              <span>当前全站榜首 · 持续领跑中</span>
            </div>
          )}
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          {progress.nextName ? (
            <span className="rounded-full border border-line bg-card/80 px-2.5 py-1 text-[11px] text-muted tabular-nums">
              领先下一名 +{formatTokens(progress.leadTokens)}
            </span>
          ) : null}
          {canLocate ? (
            <button type="button" onClick={onLocate} title="跳转到包含我的排名页" className="text-btn">
              <Crosshair size={13} aria-hidden="true" />
              定位到我
            </button>
          ) : null}
        </div>
      </div>
    </section>
  );
}
