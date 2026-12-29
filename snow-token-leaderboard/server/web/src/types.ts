export type Range = 'today' | 'yesterday' | '7d' | '30d' | 'all';

export type SortBy = 'total_tokens' | 'output_tokens' | 'requests' | 'cache_hit_rate';

export interface UsageRecordPayload {
  date: string;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  requests: number;
  errors: number;
}

export interface ReportRequest {
  clientId: string;
  clientSecret: string;
  displayName: string;
  range: Range;
  records: UsageRecordPayload[];
}

export interface NeighborUser {
  displayName: string;
  tokens: number;
  gapTokens?: number;
  leadTokens?: number;
}

export interface RankResponse {
  rank: number;
  totalUsers: number;
  myTokens: number;
  range: Range;
  prevUser: NeighborUser | null;
  nextUser: NeighborUser | null;
  leaderboardUrl: string;
  updatedAt: string;
}

export type ReportResponse = RankResponse;

export interface LeaderboardItem {
  rank: number;
  clientId: string;
  displayName: string;
  totalTokens: number;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  cacheHitRate: number;
  requests: number;
  errors: number;
  topModel: string;
  lastReportedAt: string;
  flags?: string[];
  hourly?: number[];
}

export interface LeaderboardResponse {
  range: Range;
  sortBy: SortBy;
  page: number;
  pageSize: number;
  total: number;
  totalUsers: number;
  items: LeaderboardItem[];
}

export interface DailyPoint {
  date: string;
  uncachedInputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  totalTokens: number;
  requests: number;
  errors: number;
}

export interface GlobalStats {
  range: Range;
  days: number;
  firstDate: string;
  lastDate: string;
  totalTokens: number;
  avgDailyTokens: number;
  uncachedInputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  inputTokens: number;
  outputTokens: number;
  avgDailyOutputTokens: number;
  cacheHitRate: number;
  requests: number;
  errors: number;
  successRate: number;
  users: number;
  daily: DailyPoint[];
}

export interface HealthResponse {
  ok: boolean;
  time: string;
}

export interface ApiError {
  error: string;
  message: string;
}

export interface ModelStatItem {
  modelName: string;
  totalTokens: number;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  cacheHitRate: number;
  requests: number;
  errors: number;
  users: number;
  avgTokensPerRequest: number;
  share: number;
  firstDate: string;
  lastDate: string;
  activeDays: number;
}

export interface ModelStatsResponse {
  range: Range;
  totalTokens: number;
  items: ModelStatItem[];
}

export interface UserModelsResponse {
  clientId: string;
  range: Range;
  totalTokens: number;
  totalModels?: number;
  truncated?: boolean;
  items: ModelStatItem[];
}
