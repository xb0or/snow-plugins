import type {
  AggregatedRecord,
  HistoryCache,
  HourlyBucket,
  LeaderboardConfig,
  PillPosition,
  RangeOption,
  RangeValue,
  RankCache,
  RankUser,
  ReadUsageOptions,
  ReportIdentity,
  ReportPayload,
  UsagePage,
  UsageRecord,
  ValidationResult,
} from "./types";

export const STORAGE_KEYS = {
  config: "snow.tokenLeaderboard.config.v1",
  rank: "snow.tokenLeaderboard.rank.v1",
  position: "snow.tokenLeaderboard.position.v1",
  historyCache: "snow.tokenLeaderboard.historyCache.v1",
} as const;

export const EVENTS = {
  configChanged: "snow-token-leaderboard:config-changed",
  syncNow: "snow-token-leaderboard:sync-now",
  rankChanged: "snow-token-leaderboard:rank-changed",
  openSettings: "snow-token-leaderboard:open-settings",
} as const;

export const DEFAULT_SERVER_URL = "https://snow-token-leaderboard.fly.dev";

export const DEFAULT_RANGE: RangeValue = "7d";

export const MIN_INTERVAL_MINUTES = 5;

export const MAX_INTERVAL_MINUTES = 60;

export const DEFAULT_INTERVAL_MINUTES = 10;

export const RANGES: readonly RangeOption[] = [
  { value: "today", label: "今天", labelKey: "range.today" },
  { value: "7d", label: "近 7 天", labelKey: "range.7d" },
  { value: "30d", label: "近 30 天", labelKey: "range.30d" },
  { value: "all", label: "全部", labelKey: "range.all" },
];

export const DEFAULT_CONFIG: LeaderboardConfig = {
  clientId: "",
  clientSecret: "",
  deviceId: "",
  accountBound: false,
  displayName: "未命名用户",
  serverUrl: DEFAULT_SERVER_URL,
  range: DEFAULT_RANGE,
  autoSync: true,
  intervalMinutes: DEFAULT_INTERVAL_MINUTES,
  lockPosition: false,
  enableEffects: true,
};

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const HOUR_PATTERN = /^\d{4}-\d{2}-\d{2} (?:[01]\d|2[0-3])$/;

const memoryStorage = new Map<string, string>();

let storageBroken = false;

function storageAvailable(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage !== null;
  } catch {
    return false;
  }
}

function readStorage(key: string): string | null {
  if (!storageBroken && storageAvailable()) {
    try {
      return localStorage.getItem(key);
    } catch {
      storageBroken = true;
    }
  }
  return memoryStorage.get(key) ?? null;
}

function writeStorage(key: string, value: string): void {
  memoryStorage.set(key, value);
  if (storageAvailable()) {
    try {
      localStorage.setItem(key, value);
    } catch {
      storageBroken = true;
    }
  }
}

function removeStorage(key: string): void {
  memoryStorage.delete(key);
  if (storageAvailable()) {
    try {
      localStorage.removeItem(key);
    } catch {
      storageBroken = true;
    }
  }
}

export function safeJsonParse<T>(text: string | null | undefined, fallback: T): T {
  if (typeof text !== "string" || text === "") return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function formatDateTime(value: unknown): string {
  if (typeof value !== "string" || value === "") return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  try {
    return date.toLocaleString("zh-CN", { hour12: false });
  } catch {
    return value;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function toInt(value: unknown): number {
  if (!isFiniteNumber(value)) return 0;
  const truncated = Math.trunc(value);
  return truncated > 0 ? truncated : 0;
}

function trimTrailingZeros(text: string): string {
  if (!text.includes(".")) return text;
  return text.replace(/0+$/, "").replace(/\.$/, "");
}

export function formatTokens(value: unknown): string {
  const n = isFiniteNumber(value) ? value : 0;
  const abs = Math.abs(n);
  if (abs >= 1e9) return trimTrailingZeros((n / 1e9).toFixed(2)) + "B";
  if (abs >= 1e6) return trimTrailingZeros((n / 1e6).toFixed(1)) + "M";
  if (abs >= 1e3) return String(Math.round(n / 1e3)) + "k";
  return String(Math.round(n));
}

export function formatExact(value: unknown): string {
  const n = isFiniteNumber(value) ? Math.round(value) : 0;
  try {
    return n.toLocaleString("zh-CN");
  } catch {
    return String(n);
  }
}

export function formatGap(value: unknown): string {
  return formatTokens(Math.abs(isFiniteNumber(value) ? value : 0));
}

export function pillText(rank: RankCache | null, configured = true): string {
  if (!configured) return "排行榜未配置";
  if (!rank || rank.rank < 1) return "同步失败";
  if (rank.rank === 1) {
    if (rank.totalUsers > 1) {
      return "第 1 名 · 领先 " + formatGap(rank.nextUser ? rank.nextUser.leadTokens ?? 0 : 0);
    }
    return "第 1 名";
  }
  const gap = rank.prevUser ? rank.prevUser.gapTokens ?? 0 : 0;
  return "第 " + rank.rank + " 名 · 距上名 " + formatGap(gap);
}

export function isRangeValue(value: unknown): value is RangeValue {
  if (typeof value !== "string") return false;
  for (const option of RANGES) {
    if (option.value === value) return true;
  }
  return false;
}

export function rangeLabel(range: unknown): string {
  for (const option of RANGES) {
    if (option.value === range) return option.label;
  }
  return "";
}

export function todayString(value?: Date | number): string {
  const date = value === undefined ? new Date() : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function dayIndex(value: string): number | null {
  if (!DATE_PATTERN.test(value)) return null;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  const ms = Date.UTC(year, month - 1, day);
  if (!Number.isFinite(ms)) return null;
  return Math.floor(ms / 86400000);
}

export function resolveRangeDays(
  range: RangeValue,
  earliestDate?: string | null,
  today?: string,
): number {
  if (range === "today") return 1;
  if (range === "7d") return 7;
  if (range === "30d") return 30;
  const end = dayIndex(today && DATE_PATTERN.test(today) ? today : todayString());
  const start =
    typeof earliestDate === "string" && DATE_PATTERN.test(earliestDate)
      ? dayIndex(earliestDate)
      : end;
  if (end === null || start === null) return 1;
  const days = end - start + 1;
  return days >= 1 ? days : 1;
}

export function normalizeServerUrl(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.trim().replace(/\/+$/, "");
}

export function parseHttpUrl(value: string): URL | null {
  if (!value) return null;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  if (!parsed.hostname) return null;
  return parsed;
}

export function clampInterval(value: unknown, fallback = DEFAULT_INTERVAL_MINUTES): number {
  const base = isFiniteNumber(fallback) ? fallback : DEFAULT_INTERVAL_MINUTES;
  if (value === null || value === undefined || value === "") {
    return clampInterval(base, DEFAULT_INTERVAL_MINUTES);
  }
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return clampInterval(base, DEFAULT_INTERVAL_MINUTES);
  return Math.min(MAX_INTERVAL_MINUTES, Math.max(MIN_INTERVAL_MINUTES, Math.round(n)));
}

export function validateConfig(input: unknown): ValidationResult {
  const source = isRecord(input) ? input : {};
  const errors: ValidationResult["errors"] = {};
  const displayName =
    typeof source.displayName === "string" ? source.displayName.trim() : "";
  const length = Array.from(displayName).length;
  if (length < 1 || length > 32) {
    errors.displayName = "昵称需为 1-32 个字符";
  }
  const serverUrl = DEFAULT_SERVER_URL;
  const range = isRangeValue(source.range) ? source.range : DEFAULT_RANGE;
  const intervalMinutes = clampInterval(source.intervalMinutes);
  const clientId = typeof source.clientId === "string" ? source.clientId.trim() : "";
  const clientSecret =
    typeof source.clientSecret === "string" ? source.clientSecret.trim() : "";
  const autoSync = typeof source.autoSync === "boolean" ? source.autoSync : true;
  const deviceId = typeof source.deviceId === "string" ? source.deviceId.trim() : "";
  const accountBound = source.accountBound === true;
  const lockPosition = source.lockPosition === true;
  const enableEffects = source.enableEffects !== false;
  const config: LeaderboardConfig = {
    clientId,
    clientSecret,
    deviceId,
    accountBound,
    displayName,
    serverUrl,
    range,
    autoSync,
    intervalMinutes,
    lockPosition,
    enableEffects,
  };
  return { ok: Object.keys(errors).length === 0, config, errors };
}

function mergeWithDefaults(input: unknown): LeaderboardConfig {
  if (!isRecord(input)) return { ...DEFAULT_CONFIG };
  return validateConfig({ ...DEFAULT_CONFIG, ...input }).config;
}

export function loadConfig(): LeaderboardConfig {
  const raw = readStorage(STORAGE_KEYS.config);
  if (raw === null) return { ...DEFAULT_CONFIG };
  const parsed = safeJsonParse<unknown>(raw, null);
  return mergeWithDefaults(parsed);
}

export function readStoredConfig(): LeaderboardConfig | null {
  const raw = readStorage(STORAGE_KEYS.config);
  if (raw === null || raw === "") return null;
  const parsed = safeJsonParse<unknown>(raw, null);
  if (!isRecord(parsed)) return null;
  return mergeWithDefaults(parsed);
}

export function saveConfig(config: LeaderboardConfig): LeaderboardConfig {
  const normalized = mergeWithDefaults({ ...DEFAULT_CONFIG, ...config });
  writeStorage(STORAGE_KEYS.config, JSON.stringify(normalized));
  return normalized;
}

export function clampPosition(
  x: number,
  y: number,
  width: number,
  height: number,
  viewportW: number,
  viewportH: number,
  margin = 6,
): PillPosition {
  const maxX = Math.max(margin, viewportW - width - margin);
  const maxY = Math.max(margin, viewportH - height - margin);
  const clampedX = Math.min(Math.max(margin, Number.isFinite(x) ? x : margin), maxX);
  const clampedY = Math.min(Math.max(margin, Number.isFinite(y) ? y : margin), maxY);
  return { x: Math.round(clampedX), y: Math.round(clampedY) };
}

export function loadPosition(): PillPosition | null {
  const raw = readStorage(STORAGE_KEYS.position);
  if (!raw) return null;
  const parsed = safeJsonParse<unknown>(raw, null);
  if (!isRecord(parsed)) return null;
  if (!isFiniteNumber(parsed.x) || !isFiniteNumber(parsed.y)) return null;
  return { x: Math.round(parsed.x), y: Math.round(parsed.y) };
}

export function savePosition(pos: PillPosition): PillPosition {
  const normalized = {
    x: Math.round(isFiniteNumber(pos.x) ? pos.x : 0),
    y: Math.round(isFiniteNumber(pos.y) ? pos.y : 0),
  };
  writeStorage(STORAGE_KEYS.position, JSON.stringify(normalized));
  return normalized;
}

export function clearPosition(): void {
  removeStorage(STORAGE_KEYS.position);
}

export function loadHistoryCache(
  identity?: Pick<LeaderboardConfig, "clientId" | "deviceId"> | null,
): HistoryCache | null {
  const raw = readStorage(STORAGE_KEYS.historyCache);
  if (!raw) return null;
  const parsed = safeJsonParse<unknown>(raw, null);
  if (!isRecord(parsed)) return null;
  const latestDate = typeof parsed.latestDate === "string" ? parsed.latestDate : "";
  if (!DATE_PATTERN.test(latestDate) || !Array.isArray(parsed.records)) return null;
  const clientId = typeof parsed.clientId === "string" ? parsed.clientId : "";
  const deviceId = typeof parsed.deviceId === "string" ? parsed.deviceId : "";
  const currentClientId = typeof identity?.clientId === "string" ? identity.clientId : "";
  const currentDeviceId = typeof identity?.deviceId === "string" ? identity.deviceId : "";
  if (
    !clientId ||
    !deviceId ||
    clientId !== currentClientId ||
    deviceId !== currentDeviceId
  ) {
    removeStorage(STORAGE_KEYS.historyCache);
    return null;
  }
  const records: AggregatedRecord[] = [];
  for (const item of parsed.records) {
    if (!isRecord(item)) continue;
    const date = typeof item.date === "string" ? item.date : "";
    const modelName = typeof item.modelName === "string" ? item.modelName : "";
    if (!DATE_PATTERN.test(date) || !modelName) continue;
    records.push({
      date,
      modelName,
      totalTokens: toInt(item.totalTokens),
      inputTokens: toInt(item.inputTokens),
      outputTokens: toInt(item.outputTokens),
      cacheReadTokens: toInt(item.cacheReadTokens),
      cacheWriteTokens: toInt(item.cacheWriteTokens),
      requests: toInt(item.requests),
      errors: toInt(item.errors),
    });
  }
  return {
    clientId,
    deviceId,
    latestDate,
    totalCount: toInt(parsed.totalCount),
    records,
  };
}

export function saveHistoryCache(cache: HistoryCache): void {
  writeStorage(STORAGE_KEYS.historyCache, JSON.stringify(cache));
}

export function clearHistoryCache(): void {
  removeStorage(STORAGE_KEYS.historyCache);
}

export type UsageSourceKind = "incremental" | "cache" | "full" | "daily";

export function resolveUsageSource(input: {
  hasCache: boolean;
  readSucceeded: boolean;
  recordCount: number;
}): UsageSourceKind {
  if (input.hasCache) return input.readSucceeded ? "incremental" : "cache";
  if (input.readSucceeded && input.recordCount > 0) return "full";
  return "daily";
}

export function mergeAggregatedHistory(
  cached: readonly AggregatedRecord[],
  fresh: readonly AggregatedRecord[],
  _cutoffDate: string,
): AggregatedRecord[] {
  const merged = new Map<string, AggregatedRecord>();
  for (const row of cached) {
    merged.set(row.date + "\x00" + row.modelName, row);
  }
  for (const row of fresh) {
    merged.set(row.date + "\x00" + row.modelName, row);
  }
  return Array.from(merged.values()).sort(compareAggregated);
}

export function normalizeRankUser(value: unknown): RankUser | null {
  if (!isRecord(value)) return null;
  const displayName = typeof value.displayName === "string" ? value.displayName : "";
  const tokens = toInt(value.tokens);
  const user: RankUser = { displayName, tokens };
  if (value.gapTokens !== undefined) user.gapTokens = toInt(value.gapTokens);
  if (value.leadTokens !== undefined) user.leadTokens = toInt(value.leadTokens);
  return user;
}

export function normalizeRank(value: unknown): RankCache {
  const source = isRecord(value) ? value : {};
  return {
    rank: toInt(source.rank),
    totalUsers: toInt(source.totalUsers),
    myTokens: toInt(source.myTokens),
    range: isRangeValue(source.range) ? source.range : DEFAULT_RANGE,
    prevUser: normalizeRankUser(source.prevUser),
    nextUser: normalizeRankUser(source.nextUser),
    leaderboardUrl:
      typeof source.leaderboardUrl === "string" ? source.leaderboardUrl : "",
    updatedAt: typeof source.updatedAt === "string" ? source.updatedAt : "",
    lastError: typeof source.lastError === "string" ? source.lastError : "",
  };
}

export function emptyRank(range: RangeValue = DEFAULT_RANGE, lastError = ""): RankCache {
  return {
    rank: 0,
    totalUsers: 0,
    myTokens: 0,
    range,
    prevUser: null,
    nextUser: null,
    leaderboardUrl: "",
    updatedAt: "",
    lastError,
  };
}

export function loadRank(): RankCache | null {
  const raw = readStorage(STORAGE_KEYS.rank);
  if (raw === null || raw === "") return null;
  const parsed = safeJsonParse<unknown>(raw, null);
  if (!isRecord(parsed)) return null;
  return normalizeRank(parsed);
}

export function saveRank(rank: RankCache): RankCache {
  const normalized = normalizeRank({ ...emptyRank(), ...rank });
  writeStorage(STORAGE_KEYS.rank, JSON.stringify(normalized));
  return normalized;
}

export function clearRank(): void {
  removeStorage(STORAGE_KEYS.rank);
}

function getCrypto(): Crypto | undefined {
  try {
    const scope = globalThis as unknown as Record<string, unknown>;
    const candidate = scope.crypto;
    if (candidate && typeof candidate === "object") return candidate as Crypto;
  } catch {
    return undefined;
  }
  return undefined;
}

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  const cryptoApi = getCrypto();
  if (cryptoApi && typeof cryptoApi.getRandomValues === "function") {
    try {
      cryptoApi.getRandomValues(bytes);
      return bytes;
    } catch {
      bytes.fill(0);
    }
  }
  for (let i = 0; i < length; i += 1) {
    bytes[i] = Math.floor(Math.random() * 256);
  }
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

function createClientId(): string {
  const cryptoApi = getCrypto();
  if (cryptoApi && typeof cryptoApi.randomUUID === "function") {
    try {
      return cryptoApi.randomUUID();
    } catch {
      const fallbackBytes = randomBytes(16);
      return formatUuid(fallbackBytes);
    }
  }
  return formatUuid(randomBytes(16));
}

function formatUuid(bytes: Uint8Array): string {
  const copy = new Uint8Array(bytes);
  copy[6] = (copy[6] & 0x0f) | 0x40;
  copy[8] = (copy[8] & 0x3f) | 0x80;
  const hex = bytesToHex(copy);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join("-");
}

export function generateIdentity(): { clientId: string; clientSecret: string } {
  return {
    clientId: createClientId(),
    clientSecret: bytesToHex(randomBytes(32)),
  };
}

export function generateDeviceId(): string {
  return createClientId();
}

const ACCOUNT_KEY_PREFIX = "snow-lb:v1:";
const ACCOUNT_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

export function encodeAccountKey(clientId: string, clientSecret: string): string {
  const raw = clientId + ":" + clientSecret;
  const bytes = new TextEncoder().encode(raw);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return (
    ACCOUNT_KEY_PREFIX +
    btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
  );
}

export function decodeAccountKey(
  value: string,
): { clientId: string; clientSecret: string } | null {
  if (typeof value !== "string" || !value.startsWith(ACCOUNT_KEY_PREFIX)) return null;
  let encoded = value.slice(ACCOUNT_KEY_PREFIX.length).trim().replace(/-/g, "+").replace(/_/g, "/");
  while (encoded.length % 4 !== 0) encoded += "=";
  try {
    const binary = atob(encoded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    const raw = new TextDecoder().decode(bytes);
    const separator = raw.indexOf(":");
    if (separator <= 0) return null;
    const clientId = raw.slice(0, separator);
    const clientSecret = raw.slice(separator + 1);
    if (!ACCOUNT_ID_PATTERN.test(clientId)) return null;
    if (clientSecret.length < 16 || clientSecret.length > 128) return null;
    return { clientId, clientSecret };
  } catch {
    return null;
  }
}

export function withIdentity(config: LeaderboardConfig): LeaderboardConfig {
  const next = { ...config };
  if (!next.clientId) next.clientId = createClientId();
  if (!next.clientSecret) next.clientSecret = bytesToHex(randomBytes(32));
  if (!next.deviceId) next.deviceId = createClientId();
  next.accountBound = next.accountBound || Boolean(next.clientId && next.clientSecret);
  return next;
}

export function aggregateRecords(records: readonly UsageRecord[]): AggregatedRecord[] {
  if (!Array.isArray(records)) return [];
  const map = new Map<string, AggregatedRecord>();
  for (const record of records) {
    if (!isRecord(record)) continue;
    const createdAt = typeof record.createdAt === "string" ? record.createdAt : "";
    const date = createdAt.slice(0, 10);
    if (!DATE_PATTERN.test(date)) continue;
    const rawModel = typeof record.model === "string" ? record.model : "";
    const modelName = rawModel.trim() ? rawModel : "unknown";
    const hostInput = toInt(record.inputTokens);
    const output = toInt(record.outputTokens);
    const cacheReadRaw = toInt(record.cacheReadInputTokens);
    const cacheRead = isFiniteNumber(record.effectiveCacheReadTokens)
      ? toInt(record.effectiveCacheReadTokens)
      : Math.min(cacheReadRaw, hostInput);
    const uncachedInput = isFiniteNumber(record.nonCachedInputTokens)
      ? toInt(record.nonCachedInputTokens)
      : Math.max(0, hostInput - cacheRead);
    const cacheWrite = toInt(record.cacheCreationInputTokens);
    const total = isFiniteNumber(record.totalTokens)
      ? toInt(record.totalTokens)
      : hostInput + output;
    const key = date + "\u0000" + modelName;
    let row = map.get(key);
    if (!row) {
      row = {
        date,
        modelName,
        totalTokens: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        requests: 0,
        errors: 0,
      };
      map.set(key, row);
    }
    row.totalTokens += total;
    row.inputTokens += uncachedInput;
    row.outputTokens += output;
    row.cacheReadTokens += cacheRead;
    row.cacheWriteTokens += cacheWrite;
    row.requests += 1;
    if (record.status === "error") row.errors += 1;
  }
  return Array.from(map.values()).sort(compareAggregated);
}

function compareAggregated(a: AggregatedRecord, b: AggregatedRecord): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  if (a.modelName !== b.modelName) return a.modelName < b.modelName ? -1 : 1;
  return 0;
}

export function aggregateHourlyRecords(records: readonly UsageRecord[]): HourlyBucket[] {
  if (!Array.isArray(records)) return [];
  const map = new Map<string, HourlyBucket>();
  for (const record of records) {
    if (!isRecord(record)) continue;
    const createdAt = typeof record.createdAt === "string" ? record.createdAt.trim().replace("T", " ") : "";
    const hour = createdAt.slice(0, 13);
    if (!HOUR_PATTERN.test(hour)) continue;
    const hostInput = toInt(record.inputTokens);
    const output = toInt(record.outputTokens);
    const total = isFiniteNumber(record.totalTokens) ? toInt(record.totalTokens) : hostInput + output;
    const existing = map.get(hour);
    if (existing) {
      existing.totalTokens += total;
      existing.requests += 1;
    } else {
      map.set(hour, { hour, totalTokens: total, requests: 1 });
    }
  }
  return Array.from(map.values()).sort((left, right) =>
    left.hour < right.hour ? -1 : left.hour > right.hour ? 1 : 0,
  );
}

export function buildRecordsFromBreakdown(
  daily: readonly unknown[],
  models: readonly unknown[],
): AggregatedRecord[] {
  const modelTotals = new Map<string, number>();
  for (const raw of models) {
    if (!isRecord(raw)) continue;
    const model = typeof raw.model === "string" ? raw.model.trim() : "";
    if (!model) continue;
    modelTotals.set(model, (modelTotals.get(model) ?? 0) + toInt(raw.totalTokens));
  }
  let topModel = "unknown";
  let best = -1;
  for (const [model, tokens] of modelTotals) {
    if (tokens > best) {
      best = tokens;
      topModel = model;
    }
  }
  const rows: AggregatedRecord[] = [];
  for (const raw of daily) {
    if (!isRecord(raw)) continue;
    const date = typeof raw.date === "string" ? raw.date.slice(0, 10) : "";
    if (!DATE_PATTERN.test(date)) continue;
    const input = toInt(raw.totalInputTokens);
    const cacheRead = Math.min(toInt(raw.totalCacheReadInputTokens), input);
    const output = toInt(raw.totalOutputTokens);
    const total = isFiniteNumber(raw.totalTokens) ? toInt(raw.totalTokens) : input + output;
    rows.push({
      date,
      modelName: topModel,
      totalTokens: total,
      inputTokens: Math.max(0, input - cacheRead),
      outputTokens: output,
      cacheReadTokens: cacheRead,
      cacheWriteTokens: toInt(raw.totalCacheCreationInputTokens),
      requests: toInt(raw.totalRequests),
      errors: toInt(raw.errorRequests),
    });
  }
  return rows.sort(compareAggregated);
}

export function buildBatchPayload(
  records: readonly AggregatedRecord[],
  range: RangeValue,
  identity?: ReportIdentity,
): ReportPayload {
  const source = identity ?? {};
  const payloadRecords: AggregatedRecord[] = [];
  for (const record of records) {
    payloadRecords.push({
      date: record.date,
      modelName: record.modelName,
      totalTokens: toInt(record.totalTokens),
      inputTokens: toInt(record.inputTokens),
      outputTokens: toInt(record.outputTokens),
      cacheReadTokens: toInt(record.cacheReadTokens),
      cacheWriteTokens: toInt(record.cacheWriteTokens),
      requests: toInt(record.requests),
      errors: toInt(record.errors),
    });
  }
  const payloadHourly: HourlyBucket[] = [];
  if (Array.isArray(source.hourly)) {
    for (const item of source.hourly) {
      if (!isRecord(item)) continue;
      const hour = typeof item.hour === "string" ? item.hour : "";
      if (!HOUR_PATTERN.test(hour)) continue;
      payloadHourly.push({
        hour,
        totalTokens: toInt(item.totalTokens),
        requests: toInt(item.requests),
      });
    }
  }
  return {
    clientId: typeof source.clientId === "string" ? source.clientId : "",
    clientSecret: typeof source.clientSecret === "string" ? source.clientSecret : "",
    deviceId: typeof source.deviceId === "string" ? source.deviceId : "legacy",
    replaceDevice: source.replaceDevice === true,
    fullSync: source.fullSync === true,
    displayName:
      typeof source.displayName === "string" ? source.displayName.trim() : "",
    range: isRangeValue(range) ? range : DEFAULT_RANGE,
    records: payloadRecords,
    hourly: payloadHourly.length > 0 ? payloadHourly : undefined,
  };
}

export function buildReportPayload(
  records: readonly UsageRecord[],
  range: RangeValue,
  identity?: ReportIdentity,
): ReportPayload {
  return buildBatchPayload(aggregateRecords(records), range, identity);
}

export function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export async function readAllUsageRecords(
  getPage: (offset: number, limit: number) => Promise<UsagePage | null | undefined>,
  options: ReadUsageOptions = {},
): Promise<UsageRecord[]> {
  const pageSize = Math.min(2000, Math.max(1, Math.trunc(options.pageSize ?? 500)));
  const max = Math.max(1, Math.trunc(options.max ?? 200000));
  const sleep = options.sleep ?? defaultSleep;
  const retryDelay = options.retryDelay ?? defaultSleep;
  const collected: UsageRecord[] = [];
  let offset = 0;
  let total = Number.POSITIVE_INFINITY;
  let lastProgress = -1;
  const report = (): void => {
    if (!options.onProgress) return;
    if (collected.length === lastProgress) return;
    lastProgress = collected.length;
    try {
      options.onProgress(collected.length, Number.isFinite(total) ? total : 0);
    } catch {
      lastProgress = collected.length;
    }
  };
  while (offset < max && collected.length < max) {
    const limit = Math.min(pageSize, max - offset);
    let page: UsagePage | null | undefined = null;
    let lastError: unknown = null;
    for (let attempt = 0; attempt <= 2; attempt += 1) {
      try {
        page = await getPage(offset, limit);
        lastError = null;
        break;
      } catch (error) {
        lastError = error;
        if (attempt < 2) {
          await retryDelay(attempt === 0 ? 1000 : 3000);
        }
      }
    }
    if (lastError !== null) {
      throw lastError instanceof Error ? lastError : new Error(String(lastError));
    }
    if (!page) break;
    const items = Array.isArray(page.items) ? page.items : [];
    for (const item of items) {
      if (collected.length >= max) break;
      collected.push(item);
    }
    if (typeof page.total === "number" && Number.isFinite(page.total)) {
      total = page.total;
    }
    report();
    if (items.length < limit) break;
    offset += items.length;
    if (offset >= total) break;
    if (collected.length >= max) break;
    await sleep(30);
  }
  report();
  return collected;
}
