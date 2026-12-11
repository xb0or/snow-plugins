import type {
  ApiError,
  GlobalStats,
  HealthResponse,
  LeaderboardResponse,
  ModelStatsResponse,
  Range,
  RankResponse,
  ReportRequest,
  ReportResponse,
  SortBy,
  UserModelsResponse
} from '../types';

const RAW_BASE = import.meta.env.VITE_API_BASE ?? '';
const BASE = RAW_BASE.replace(/\/+$/, '');
const PREFIX = '/api/v1';

export class ApiRequestError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
  }
}

async function requestJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`${BASE}${PREFIX}${path}`, {
    signal,
    headers: { Accept: 'application/json' },
    credentials: 'omit'
  });
  if (!response.ok) {
    let message = `请求失败（HTTP ${response.status}）`;
    try {
      const body = (await response.json()) as Partial<ApiError>;
      if (typeof body.message === 'string' && body.message.length > 0) message = body.message;
    } catch (error) {
      void error;
    }
    throw new ApiRequestError(message, response.status);
  }
  return (await response.json()) as T;
}

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

export function describeError(error: unknown): string {
  if (error instanceof ApiRequestError) return error.message;
  if (error instanceof TypeError) return '网络请求失败，请检查服务端连接';
  if (error instanceof Error && error.message.length > 0) return error.message;
  return '网络请求失败';
}

export function fetchGlobalStats(range: Range, signal?: AbortSignal): Promise<GlobalStats> {
  return requestJson<GlobalStats>(`/stats/global?range=${encodeURIComponent(range)}`, signal);
}

export function fetchModelStats(range: Range, signal?: AbortSignal): Promise<ModelStatsResponse> {
  return requestJson<ModelStatsResponse>(`/stats/models?range=${encodeURIComponent(range)}`, signal);
}

export function fetchUserModels(
  clientId: string,
  range: Range,
  signal?: AbortSignal
): Promise<UserModelsResponse> {
  return requestJson<UserModelsResponse>(
    `/users/${encodeURIComponent(clientId)}/models?range=${encodeURIComponent(range)}`,
    signal
  );
}

export function fetchLeaderboard(
  params: { range: Range; sortBy?: SortBy; search?: string; page?: number; pageSize?: number },
  signal?: AbortSignal
): Promise<LeaderboardResponse> {
  const query = new URLSearchParams();
  query.set('range', params.range);
  if (params.sortBy) query.set('sortBy', params.sortBy);
  if (typeof params.search === 'string' && params.search.trim().length > 0) query.set('search', params.search.trim());
  if (typeof params.page === 'number') query.set('page', String(params.page));
  if (typeof params.pageSize === 'number') query.set('pageSize', String(params.pageSize));
  return requestJson<LeaderboardResponse>(`/leaderboard?${query.toString()}`, signal);
}

export function fetchRank(clientId: string, range: Range, signal?: AbortSignal): Promise<RankResponse> {
  const query = new URLSearchParams();
  query.set('clientId', clientId);
  query.set('range', range);
  return requestJson<RankResponse>(`/usage/rank?${query.toString()}`, signal);
}

export function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  return requestJson<HealthResponse>('/health', signal);
}

export function reportUsage(payload: ReportRequest, signal?: AbortSignal): Promise<ReportResponse> {
  const request = (async () => {
    const response = await fetch(`${BASE}${PREFIX}/usage/report`, {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      credentials: 'omit',
      body: JSON.stringify(payload)
    });
    if (!response.ok) {
      let message = `上报失败（HTTP ${response.status}）`;
      try {
        const body = (await response.json()) as Partial<ApiError>;
        if (typeof body.message === 'string' && body.message.length > 0) message = body.message;
      } catch (error) {
        void error;
      }
      throw new ApiRequestError(message, response.status);
    }
    return (await response.json()) as ReportResponse;
  })();
  return request;
}
