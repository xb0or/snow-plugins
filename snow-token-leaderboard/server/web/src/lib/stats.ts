import type { LeaderboardItem, RankResponse } from '../types';
import { toNumber } from './format';

export interface CompositionParts {
  uncachedInput: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
}

export interface CompositionSegment {
  key: 'uncachedInput' | 'cacheRead' | 'cacheWrite' | 'output';
  label: string;
  value: number;
  ratio: number;
}

export function computeComposition(parts: CompositionParts): {
  total: number;
  segments: CompositionSegment[];
} {
  const uncachedInput = Math.max(0, toNumber(parts.uncachedInput));
  const cacheRead = Math.max(0, toNumber(parts.cacheRead));
  const cacheWrite = Math.max(0, toNumber(parts.cacheWrite));
  const output = Math.max(0, toNumber(parts.output));
  const total = uncachedInput + cacheRead + cacheWrite + output;
  const denom = total > 0 ? total : 1;

  return {
    total,
    segments: [
      { key: 'uncachedInput', label: '未缓存输入', value: uncachedInput, ratio: uncachedInput / denom },
      { key: 'cacheRead', label: '缓存读取', value: cacheRead, ratio: cacheRead / denom },
      { key: 'cacheWrite', label: '缓存写入', value: cacheWrite, ratio: cacheWrite / denom },
      { key: 'output', label: '输出', value: output, ratio: output / denom }
    ]
  };
}

export interface AggregatedModelItem {
  modelName: string;
  totalTokens: number;
  users: number;
  share: number;
}

export function aggregateModelsFromItems(items: LeaderboardItem[], maxVisible = 6): AggregatedModelItem[] {
  if (items.length === 0) return [];
  const map = new Map<string, { totalTokens: number; users: number }>();
  let grandTotal = 0;

  for (const item of items) {
    const tokens = Math.max(0, toNumber(item.totalTokens));
    grandTotal += tokens;
    const modelName = item.topModel?.trim() || '未知模型';
    const current = map.get(modelName) ?? { totalTokens: 0, users: 0 };
    current.totalTokens += tokens;
    current.users += 1;
    map.set(modelName, current);
  }

  const sorted = Array.from(map.entries())
    .map(([modelName, entry]) => ({
      modelName,
      totalTokens: entry.totalTokens,
      users: entry.users,
      share: grandTotal > 0 ? entry.totalTokens / grandTotal : 0
    }))
    .sort((a, b) => b.totalTokens - a.totalTokens);

  if (sorted.length <= maxVisible) return sorted;

  const head = sorted.slice(0, maxVisible);
  const rest = sorted.slice(maxVisible);
  const otherTokens = rest.reduce((sum, item) => sum + item.totalTokens, 0);
  const otherUsers = rest.reduce((sum, item) => sum + item.users, 0);
  head.push({
    modelName: '其他模型',
    totalTokens: otherTokens,
    users: otherUsers,
    share: grandTotal > 0 ? otherTokens / grandTotal : 0
  });
  return head;
}

export interface RankProgress {
  rank: number;
  totalUsers: number;
  myTokens: number;
  prevName: string | null;
  gapTokens: number;
  chasePercent: number;
  nextName: string | null;
  leadTokens: number;
}

export function computeRankProgress(myRank: RankResponse | null): RankProgress | null {
  if (!myRank) return null;
  const rank = toNumber(myRank.rank);
  const totalUsers = toNumber(myRank.totalUsers);
  if (rank < 1 || rank > totalUsers) return null;

  const myTokens = Math.max(0, toNumber(myRank.myTokens));
  const prevTokens = Math.max(0, toNumber(myRank.prevUser?.tokens));
  const gapTokens = Math.max(0, toNumber(myRank.prevUser?.gapTokens));
  const leadTokens = Math.max(0, toNumber(myRank.nextUser?.leadTokens));

  let chasePercent = 100;
  if (myRank.prevUser && prevTokens > 0) {
    chasePercent = Math.min(99.5, Math.max(4, (myTokens / prevTokens) * 100));
  }

  return {
    rank,
    totalUsers,
    myTokens,
    prevName: myRank.prevUser?.displayName ?? null,
    gapTokens,
    chasePercent,
    nextName: myRank.nextUser?.displayName ?? null,
    leadTokens
  };
}
