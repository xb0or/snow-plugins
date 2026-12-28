export type RangeValue = "today" | "7d" | "30d" | "all";

export interface LeaderboardConfig {
  clientId: string;
  clientSecret: string;
  deviceId: string;
  accountBound: boolean;
  displayName: string;
  serverUrl: string;
  range: RangeValue;
  autoSync: boolean;
  intervalMinutes: number;
  lockPosition?: boolean;
  enableEffects?: boolean;
}

export interface PillPosition {
  x: number;
  y: number;
}

export interface HistoryCache {
  clientId: string;
  deviceId: string;
  latestDate: string;
  totalCount: number;
  records: AggregatedRecord[];
}

export interface RankUser {
  displayName: string;
  tokens: number;
  gapTokens?: number;
  leadTokens?: number;
}

export interface RankCache {
  rank: number;
  totalUsers: number;
  myTokens: number;
  range: RangeValue;
  prevUser: RankUser | null;
  nextUser: RankUser | null;
  leaderboardUrl: string;
  updatedAt: string;
  lastError: string;
}

export interface UsageRecord {
  id?: string | number;
  conversationId?: string;
  responseId?: string;
  model?: string;
  apiProfileName?: string;
  requestMethod?: string;
  inputTokens?: number;
  outputTokens?: number;
  cacheCreationInputTokens?: number;
  cacheReadInputTokens?: number;
  status?: string;
  isSubAgent?: boolean;
  directoryId?: string;
  createdAt?: string;
  totalTokens?: number;
  effectiveCacheReadTokens?: number;
  nonCachedInputTokens?: number;
}

export interface AggregatedRecord {
  date: string;
  modelName: string;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  requests: number;
  errors: number;
}

export interface HourlyBucket {
  hour: string;
  totalTokens: number;
  requests: number;
}

export interface ReportPayload {
  clientId: string;
  clientSecret: string;
  deviceId: string;
  replaceDevice: boolean;
  fullSync: boolean;
  displayName: string;
  range: RangeValue;
  records: AggregatedRecord[];
  hourly?: HourlyBucket[];
}

export interface ReportIdentity {
  clientId?: string;
  clientSecret?: string;
  deviceId?: string;
  replaceDevice?: boolean;
  fullSync?: boolean;
  displayName?: string;
  hourly?: HourlyBucket[];
}

export interface ValidationErrors {
  displayName?: string;
  serverUrl?: string;
  range?: string;
  intervalMinutes?: string;
}

export interface ValidationResult {
  ok: boolean;
  config: LeaderboardConfig;
  errors: ValidationErrors;
}

export interface UsagePage {
  items: UsageRecord[];
  total?: number;
}

export interface ReadUsageOptions {
  pageSize?: number;
  max?: number;
  onProgress?: (loaded: number, total: number) => void;
  sleep?: (ms: number) => Promise<void>;
  retryDelay?: (ms: number) => Promise<void>;
}

export interface RangeOption {
  value: RangeValue;
  label: string;
  labelKey: string;
}
