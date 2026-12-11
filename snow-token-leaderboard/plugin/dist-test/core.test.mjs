// test/core.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";

// src/core.ts
var STORAGE_KEYS = {
  config: "snow.tokenLeaderboard.config.v1",
  rank: "snow.tokenLeaderboard.rank.v1",
  position: "snow.tokenLeaderboard.position.v1",
  historyCache: "snow.tokenLeaderboard.historyCache.v1"
};
var DEFAULT_SERVER_URL = "https://snow-token-leaderboard.fly.dev";
var DEFAULT_RANGE = "7d";
var MIN_INTERVAL_MINUTES = 5;
var MAX_INTERVAL_MINUTES = 60;
var DEFAULT_INTERVAL_MINUTES = 10;
var RANGES = [
  { value: "today", label: "\u4ECA\u5929", labelKey: "range.today" },
  { value: "7d", label: "\u8FD1 7 \u5929", labelKey: "range.7d" },
  { value: "30d", label: "\u8FD1 30 \u5929", labelKey: "range.30d" },
  { value: "all", label: "\u5168\u90E8", labelKey: "range.all" }
];
var DEFAULT_CONFIG = {
  clientId: "",
  clientSecret: "",
  deviceId: "",
  accountBound: false,
  displayName: "\u672A\u547D\u540D\u7528\u6237",
  serverUrl: DEFAULT_SERVER_URL,
  range: DEFAULT_RANGE,
  autoSync: true,
  intervalMinutes: DEFAULT_INTERVAL_MINUTES,
  lockPosition: false,
  enableEffects: true
};
var DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
var memoryStorage = /* @__PURE__ */ new Map();
var storageBroken = false;
function storageAvailable() {
  try {
    return typeof localStorage !== "undefined" && localStorage !== null;
  } catch {
    return false;
  }
}
function readStorage(key) {
  if (!storageBroken && storageAvailable()) {
    try {
      return localStorage.getItem(key);
    } catch {
      storageBroken = true;
    }
  }
  return memoryStorage.get(key) ?? null;
}
function writeStorage(key, value) {
  memoryStorage.set(key, value);
  if (storageAvailable()) {
    try {
      localStorage.setItem(key, value);
    } catch {
      storageBroken = true;
    }
  }
}
function removeStorage(key) {
  memoryStorage.delete(key);
  if (storageAvailable()) {
    try {
      localStorage.removeItem(key);
    } catch {
      storageBroken = true;
    }
  }
}
function safeJsonParse(text, fallback) {
  if (typeof text !== "string" || text === "") return fallback;
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}
function formatDateTime(value) {
  if (typeof value !== "string" || value === "") return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  try {
    return date.toLocaleString("zh-CN", { hour12: false });
  } catch {
    return value;
  }
}
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}
function toInt(value) {
  if (!isFiniteNumber(value)) return 0;
  const truncated = Math.trunc(value);
  return truncated > 0 ? truncated : 0;
}
function trimTrailingZeros(text) {
  if (!text.includes(".")) return text;
  return text.replace(/0+$/, "").replace(/\.$/, "");
}
function formatTokens(value) {
  const n = isFiniteNumber(value) ? value : 0;
  const abs = Math.abs(n);
  if (abs >= 1e9) return trimTrailingZeros((n / 1e9).toFixed(2)) + "B";
  if (abs >= 1e6) return trimTrailingZeros((n / 1e6).toFixed(1)) + "M";
  if (abs >= 1e3) return String(Math.round(n / 1e3)) + "k";
  return String(Math.round(n));
}
function formatExact(value) {
  const n = isFiniteNumber(value) ? Math.round(value) : 0;
  try {
    return n.toLocaleString("zh-CN");
  } catch {
    return String(n);
  }
}
function formatGap(value) {
  return formatTokens(Math.abs(isFiniteNumber(value) ? value : 0));
}
function pillText(rank, configured = true) {
  if (!configured) return "\u6392\u884C\u699C\u672A\u914D\u7F6E";
  if (!rank || rank.rank < 1) return "\u540C\u6B65\u5931\u8D25";
  if (rank.rank === 1) {
    if (rank.totalUsers > 1) {
      return "\u7B2C 1 \u540D \xB7 \u9886\u5148 " + formatGap(rank.nextUser ? rank.nextUser.leadTokens ?? 0 : 0);
    }
    return "\u7B2C 1 \u540D";
  }
  const gap = rank.prevUser ? rank.prevUser.gapTokens ?? 0 : 0;
  return "\u7B2C " + rank.rank + " \u540D \xB7 \u8DDD\u4E0A\u540D " + formatGap(gap);
}
function isRangeValue(value) {
  if (typeof value !== "string") return false;
  for (const option of RANGES) {
    if (option.value === value) return true;
  }
  return false;
}
function todayString(value) {
  const date = value === void 0 ? /* @__PURE__ */ new Date() : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}
function dayIndex(value) {
  if (!DATE_PATTERN.test(value)) return null;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  const ms = Date.UTC(year, month - 1, day);
  if (!Number.isFinite(ms)) return null;
  return Math.floor(ms / 864e5);
}
function resolveRangeDays(range, earliestDate, today) {
  if (range === "today") return 1;
  if (range === "7d") return 7;
  if (range === "30d") return 30;
  const end = dayIndex(today && DATE_PATTERN.test(today) ? today : todayString());
  const start = typeof earliestDate === "string" && DATE_PATTERN.test(earliestDate) ? dayIndex(earliestDate) : end;
  if (end === null || start === null) return 1;
  const days = end - start + 1;
  return days >= 1 ? days : 1;
}
function normalizeServerUrl(value) {
  if (typeof value !== "string") return "";
  return value.trim().replace(/\/+$/, "");
}
function parseHttpUrl(value) {
  if (!value) return null;
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  if (!parsed.hostname) return null;
  return parsed;
}
function clampInterval(value, fallback = DEFAULT_INTERVAL_MINUTES) {
  const base = isFiniteNumber(fallback) ? fallback : DEFAULT_INTERVAL_MINUTES;
  if (value === null || value === void 0 || value === "") {
    return clampInterval(base, DEFAULT_INTERVAL_MINUTES);
  }
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return clampInterval(base, DEFAULT_INTERVAL_MINUTES);
  return Math.min(MAX_INTERVAL_MINUTES, Math.max(MIN_INTERVAL_MINUTES, Math.round(n)));
}
function validateConfig(input) {
  const source = isRecord(input) ? input : {};
  const errors = {};
  const displayName = typeof source.displayName === "string" ? source.displayName.trim() : "";
  const length = Array.from(displayName).length;
  if (length < 1 || length > 32) {
    errors.displayName = "\u6635\u79F0\u9700\u4E3A 1-32 \u4E2A\u5B57\u7B26";
  }
  const serverUrl = DEFAULT_SERVER_URL;
  const range = isRangeValue(source.range) ? source.range : DEFAULT_RANGE;
  const intervalMinutes = clampInterval(source.intervalMinutes);
  const clientId = typeof source.clientId === "string" ? source.clientId.trim() : "";
  const clientSecret = typeof source.clientSecret === "string" ? source.clientSecret.trim() : "";
  const autoSync = typeof source.autoSync === "boolean" ? source.autoSync : true;
  const deviceId = typeof source.deviceId === "string" ? source.deviceId.trim() : "";
  const accountBound = source.accountBound === true;
  const lockPosition = source.lockPosition === true;
  const enableEffects = source.enableEffects !== false;
  const config = {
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
    enableEffects
  };
  return { ok: Object.keys(errors).length === 0, config, errors };
}
function mergeWithDefaults(input) {
  if (!isRecord(input)) return { ...DEFAULT_CONFIG };
  return validateConfig({ ...DEFAULT_CONFIG, ...input }).config;
}
function loadConfig() {
  const raw = readStorage(STORAGE_KEYS.config);
  if (raw === null) return { ...DEFAULT_CONFIG };
  const parsed = safeJsonParse(raw, null);
  return mergeWithDefaults(parsed);
}
function readStoredConfig() {
  const raw = readStorage(STORAGE_KEYS.config);
  if (raw === null || raw === "") return null;
  const parsed = safeJsonParse(raw, null);
  if (!isRecord(parsed)) return null;
  return mergeWithDefaults(parsed);
}
function saveConfig(config) {
  const normalized = mergeWithDefaults({ ...DEFAULT_CONFIG, ...config });
  writeStorage(STORAGE_KEYS.config, JSON.stringify(normalized));
  return normalized;
}
function clampPosition(x, y, width, height, viewportW, viewportH, margin = 6) {
  const maxX = Math.max(margin, viewportW - width - margin);
  const maxY = Math.max(margin, viewportH - height - margin);
  const clampedX = Math.min(Math.max(margin, Number.isFinite(x) ? x : margin), maxX);
  const clampedY = Math.min(Math.max(margin, Number.isFinite(y) ? y : margin), maxY);
  return { x: Math.round(clampedX), y: Math.round(clampedY) };
}
function loadPosition() {
  const raw = readStorage(STORAGE_KEYS.position);
  if (!raw) return null;
  const parsed = safeJsonParse(raw, null);
  if (!isRecord(parsed)) return null;
  if (!isFiniteNumber(parsed.x) || !isFiniteNumber(parsed.y)) return null;
  return { x: Math.round(parsed.x), y: Math.round(parsed.y) };
}
function savePosition(pos) {
  const normalized = {
    x: Math.round(isFiniteNumber(pos.x) ? pos.x : 0),
    y: Math.round(isFiniteNumber(pos.y) ? pos.y : 0)
  };
  writeStorage(STORAGE_KEYS.position, JSON.stringify(normalized));
  return normalized;
}
function clearPosition() {
  removeStorage(STORAGE_KEYS.position);
}
function loadHistoryCache(identity) {
  const raw = readStorage(STORAGE_KEYS.historyCache);
  if (!raw) return null;
  const parsed = safeJsonParse(raw, null);
  if (!isRecord(parsed)) return null;
  const latestDate = typeof parsed.latestDate === "string" ? parsed.latestDate : "";
  if (!DATE_PATTERN.test(latestDate) || !Array.isArray(parsed.records)) return null;
  const clientId = typeof parsed.clientId === "string" ? parsed.clientId : "";
  const deviceId = typeof parsed.deviceId === "string" ? parsed.deviceId : "";
  const currentClientId = typeof identity?.clientId === "string" ? identity.clientId : "";
  const currentDeviceId = typeof identity?.deviceId === "string" ? identity.deviceId : "";
  if (!clientId || !deviceId || clientId !== currentClientId || deviceId !== currentDeviceId) {
    removeStorage(STORAGE_KEYS.historyCache);
    return null;
  }
  const records = [];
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
      errors: toInt(item.errors)
    });
  }
  return {
    clientId,
    deviceId,
    latestDate,
    totalCount: toInt(parsed.totalCount),
    records
  };
}
function saveHistoryCache(cache) {
  writeStorage(STORAGE_KEYS.historyCache, JSON.stringify(cache));
}
function clearHistoryCache() {
  removeStorage(STORAGE_KEYS.historyCache);
}
function resolveUsageSource(input) {
  if (input.hasCache) return input.readSucceeded ? "incremental" : "cache";
  if (input.readSucceeded && input.recordCount > 0) return "full";
  return "daily";
}
function mergeAggregatedHistory(cached, fresh, cutoffDate) {
  const merged = [];
  for (const row of cached) {
    if (row.date < cutoffDate) merged.push(row);
  }
  for (const row of fresh) {
    if (row.date >= cutoffDate) merged.push(row);
  }
  return merged.sort(compareAggregated);
}
function normalizeRankUser(value) {
  if (!isRecord(value)) return null;
  const displayName = typeof value.displayName === "string" ? value.displayName : "";
  const tokens = toInt(value.tokens);
  const user = { displayName, tokens };
  if (value.gapTokens !== void 0) user.gapTokens = toInt(value.gapTokens);
  if (value.leadTokens !== void 0) user.leadTokens = toInt(value.leadTokens);
  return user;
}
function normalizeRank(value) {
  const source = isRecord(value) ? value : {};
  return {
    rank: toInt(source.rank),
    totalUsers: toInt(source.totalUsers),
    myTokens: toInt(source.myTokens),
    range: isRangeValue(source.range) ? source.range : DEFAULT_RANGE,
    prevUser: normalizeRankUser(source.prevUser),
    nextUser: normalizeRankUser(source.nextUser),
    leaderboardUrl: typeof source.leaderboardUrl === "string" ? source.leaderboardUrl : "",
    updatedAt: typeof source.updatedAt === "string" ? source.updatedAt : "",
    lastError: typeof source.lastError === "string" ? source.lastError : ""
  };
}
function emptyRank(range = DEFAULT_RANGE, lastError = "") {
  return {
    rank: 0,
    totalUsers: 0,
    myTokens: 0,
    range,
    prevUser: null,
    nextUser: null,
    leaderboardUrl: "",
    updatedAt: "",
    lastError
  };
}
function loadRank() {
  const raw = readStorage(STORAGE_KEYS.rank);
  if (raw === null || raw === "") return null;
  const parsed = safeJsonParse(raw, null);
  if (!isRecord(parsed)) return null;
  return normalizeRank(parsed);
}
function saveRank(rank) {
  const normalized = normalizeRank({ ...emptyRank(), ...rank });
  writeStorage(STORAGE_KEYS.rank, JSON.stringify(normalized));
  return normalized;
}
function clearRank() {
  removeStorage(STORAGE_KEYS.rank);
}
function getCrypto() {
  try {
    const scope = globalThis;
    const candidate = scope.crypto;
    if (candidate && typeof candidate === "object") return candidate;
  } catch {
    return void 0;
  }
  return void 0;
}
function randomBytes(length) {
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
function bytesToHex(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}
function createClientId() {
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
function formatUuid(bytes) {
  const copy = new Uint8Array(bytes);
  copy[6] = copy[6] & 15 | 64;
  copy[8] = copy[8] & 63 | 128;
  const hex = bytesToHex(copy);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32)
  ].join("-");
}
function generateIdentity() {
  return {
    clientId: createClientId(),
    clientSecret: bytesToHex(randomBytes(32))
  };
}
var ACCOUNT_KEY_PREFIX = "snow-lb:v1:";
var ACCOUNT_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
function encodeAccountKey(clientId, clientSecret) {
  const raw = clientId + ":" + clientSecret;
  const bytes = new TextEncoder().encode(raw);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return ACCOUNT_KEY_PREFIX + btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function decodeAccountKey(value) {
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
function withIdentity(config) {
  const next = { ...config };
  if (!next.clientId) next.clientId = createClientId();
  if (!next.clientSecret) next.clientSecret = bytesToHex(randomBytes(32));
  if (!next.deviceId) next.deviceId = createClientId();
  next.accountBound = next.accountBound || Boolean(next.clientId && next.clientSecret);
  return next;
}
function aggregateRecords(records) {
  if (!Array.isArray(records)) return [];
  const map = /* @__PURE__ */ new Map();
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
    const cacheRead = isFiniteNumber(record.effectiveCacheReadTokens) ? toInt(record.effectiveCacheReadTokens) : Math.min(cacheReadRaw, hostInput);
    const uncachedInput = isFiniteNumber(record.nonCachedInputTokens) ? toInt(record.nonCachedInputTokens) : Math.max(0, hostInput - cacheRead);
    const cacheWrite = toInt(record.cacheCreationInputTokens);
    const total = isFiniteNumber(record.totalTokens) ? toInt(record.totalTokens) : hostInput + output;
    const key = date + "\0" + modelName;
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
        errors: 0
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
function compareAggregated(a, b) {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  if (a.modelName !== b.modelName) return a.modelName < b.modelName ? -1 : 1;
  return 0;
}
function buildRecordsFromBreakdown(daily, models) {
  const modelTotals = /* @__PURE__ */ new Map();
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
  const rows = [];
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
      errors: toInt(raw.errorRequests)
    });
  }
  return rows.sort(compareAggregated);
}
function buildBatchPayload(records, range, identity) {
  const source = identity ?? {};
  const payloadRecords = [];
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
      errors: toInt(record.errors)
    });
  }
  return {
    clientId: typeof source.clientId === "string" ? source.clientId : "",
    clientSecret: typeof source.clientSecret === "string" ? source.clientSecret : "",
    deviceId: typeof source.deviceId === "string" ? source.deviceId : "legacy",
    displayName: typeof source.displayName === "string" ? source.displayName.trim() : "",
    range: isRangeValue(range) ? range : DEFAULT_RANGE,
    records: payloadRecords
  };
}
function buildReportPayload(records, range, identity) {
  return buildBatchPayload(aggregateRecords(records), range, identity);
}
function defaultSleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
async function readAllUsageRecords(getPage, options = {}) {
  const pageSize = Math.min(2e3, Math.max(1, Math.trunc(options.pageSize ?? 500)));
  const max = Math.max(1, Math.trunc(options.max ?? 2e5));
  const sleep = options.sleep ?? defaultSleep;
  const retryDelay = options.retryDelay ?? defaultSleep;
  const collected = [];
  let offset = 0;
  let total = Number.POSITIVE_INFINITY;
  let lastProgress = -1;
  const report = () => {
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
    let page = null;
    let lastError = null;
    for (let attempt = 0; attempt <= 2; attempt += 1) {
      try {
        page = await getPage(offset, limit);
        lastError = null;
        break;
      } catch (error) {
        lastError = error;
        if (attempt < 2) {
          await retryDelay(attempt === 0 ? 1e3 : 3e3);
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

// test/core.test.ts
var AGGREGATED_KEYS = [
  "cacheReadTokens",
  "cacheWriteTokens",
  "date",
  "errors",
  "inputTokens",
  "modelName",
  "outputTokens",
  "requests",
  "totalTokens"
];
test("aggregateRecords \u6309\u65E5\u671F\u4E0E\u6A21\u578B\u5408\u5E76\u5E76\u7D2F\u8BA1\u56DB\u7C7B token", () => {
  const records = [
    {
      createdAt: "2026-12-09T10:00:00+08:00",
      model: "deepseek-v4.1-flash",
      status: "ok",
      inputTokens: 1e3,
      outputTokens: 200,
      totalTokens: 1200,
      cacheReadInputTokens: 600,
      effectiveCacheReadTokens: 600,
      nonCachedInputTokens: 400,
      cacheCreationInputTokens: 50
    },
    {
      createdAt: "2026-12-09T11:00:00+08:00",
      model: "deepseek-v4.1-flash",
      status: "error",
      inputTokens: 500,
      outputTokens: 100,
      totalTokens: 600,
      cacheReadInputTokens: 500,
      effectiveCacheReadTokens: 500,
      nonCachedInputTokens: 0,
      cacheCreationInputTokens: 0
    }
  ];
  const rows = aggregateRecords(records);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], {
    date: "2026-12-09",
    modelName: "deepseek-v4.1-flash",
    totalTokens: 1800,
    inputTokens: 400,
    outputTokens: 300,
    cacheReadTokens: 1100,
    cacheWriteTokens: 50,
    requests: 2,
    errors: 1
  });
});
test("aggregateRecords \u7A7A model \u5F52 unknown\uFF0C\u7F3A\u5C11 createdAt \u7684\u8BB0\u5F55\u88AB\u4E22\u5F03", () => {
  const rows = aggregateRecords([
    {
      createdAt: "2026-12-08T00:00:00Z",
      model: "",
      inputTokens: 10,
      outputTokens: 5
    },
    { model: "ghost", inputTokens: 1, outputTokens: 1 },
    {
      createdAt: "2026-12-08T01:00:00Z",
      model: "   ",
      inputTokens: 1,
      outputTokens: 1
    }
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].modelName, "unknown");
  assert.equal(rows[0].requests, 2);
  assert.equal(rows[0].totalTokens, 17);
});
test("aggregateRecords \u56DE\u9000\u53E3\u5F84\uFF1Atotal=input+output\uFF0C\u672A\u7F13\u5B58\u4E0E\u7F13\u5B58\u8BFB\u6309\u5BBF\u4E3B\u5B57\u6BB5\u63A8\u5BFC", () => {
  const rows = aggregateRecords([
    {
      createdAt: "2026-12-07T09:30:00+08:00",
      model: "m1",
      inputTokens: 300,
      outputTokens: 100,
      cacheReadInputTokens: 100,
      cacheCreationInputTokens: 20
    }
  ]);
  assert.equal(rows[0].totalTokens, 400);
  assert.equal(rows[0].inputTokens, 200);
  assert.equal(rows[0].cacheReadTokens, 100);
  assert.equal(rows[0].cacheWriteTokens, 20);
  assert.equal(rows[0].outputTokens, 100);
});
test("aggregateRecords \u5E42\u7B49\u4E14\u7ED3\u679C\u6392\u5E8F\u7A33\u5B9A", () => {
  const records = [
    { createdAt: "2026-12-09T00:00:00Z", model: "b", inputTokens: 1, outputTokens: 1 },
    { createdAt: "2026-12-08T00:00:00Z", model: "a", inputTokens: 2, outputTokens: 2 },
    { createdAt: "2026-12-09T00:00:00Z", model: "a", inputTokens: 3, outputTokens: 3 }
  ];
  const first = aggregateRecords(records);
  const second = aggregateRecords(records);
  assert.deepEqual(first, second);
  assert.deepEqual(
    first.map((row) => row.date + " " + row.modelName),
    ["2026-12-08 a", "2026-12-09 a", "2026-12-09 b"]
  );
});
test("formatTokens \u8986\u76D6 999/1k/1e6/1e9 \u4E0E\u53BB\u5C3E\u96F6", () => {
  assert.equal(formatTokens(0), "0");
  assert.equal(formatTokens(42), "42");
  assert.equal(formatTokens(999), "999");
  assert.equal(formatTokens(1e3), "1k");
  assert.equal(formatTokens(789e3), "789k");
  assert.equal(formatTokens(124e4), "1.2M");
  assert.equal(formatTokens(12e6), "12M");
  assert.equal(formatTokens(1e6), "1M");
  assert.equal(formatTokens(12e8), "1.2B");
  assert.equal(formatTokens(124e7), "1.24B");
  assert.equal(formatTokens(1e9), "1B");
  assert.equal(formatTokens(2e9), "2B");
  assert.equal(formatTokens(Number.NaN), "0");
});
test("formatExact \u4F7F\u7528 zh-CN \u5343\u5206\u4F4D\uFF0CformatGap \u53D6\u7EDD\u5BF9\u503C", () => {
  assert.equal(formatExact(1234567), "1,234,567");
  assert.equal(formatExact(0), "0");
  assert.equal(formatGap(-124e5), "12.4M");
  assert.equal(formatGap(82e5), "8.2M");
});
test("pillText \u8986\u76D6\u672A\u914D\u7F6E\u3001\u65E0\u7F13\u5B58\u3001\u7B2C\u4E00\u540D\u591A\u4EBA\u3001\u7B2C\u4E00\u540D\u5355\u4EBA\u3001\u591A\u4EBA\u4E0E\u95F4\u8DDD", () => {
  assert.equal(pillText(null, false), "\u6392\u884C\u699C\u672A\u914D\u7F6E");
  assert.equal(pillText(null, true), "\u540C\u6B65\u5931\u8D25");
  const first = normalizeRank({
    rank: 1,
    totalUsers: 5,
    myTokens: 3e6,
    range: "7d",
    nextUser: { displayName: "\u7528\u6237B", tokens: 1e6, leadTokens: 82e5 },
    updatedAt: "2026-12-09T18:30:00+08:00"
  });
  assert.equal(pillText(first, true), "\u7B2C 1 \u540D \xB7 \u9886\u5148 8.2M");
  const solo = normalizeRank({ rank: 1, totalUsers: 1, myTokens: 100, range: "today" });
  assert.equal(pillText(solo, true), "\u7B2C 1 \u540D");
  const fifth = normalizeRank({
    rank: 5,
    totalUsers: 42,
    myTokens: 246e7,
    range: "7d",
    prevUser: { displayName: "\u5927\u4F6CA", tokens: 24724e5, gapTokens: 124e5 }
  });
  assert.equal(pillText(fifth, true), "\u7B2C 5 \u540D \xB7 \u8DDD\u4E0A\u540D 12.4M");
});
test("resolveRangeDays \u6309\u8303\u56F4\u7A97\u53E3\u8BA1\u7B97\u81EA\u7136\u65E5\u6570", () => {
  assert.equal(resolveRangeDays("today"), 1);
  assert.equal(resolveRangeDays("7d"), 7);
  assert.equal(resolveRangeDays("30d"), 30);
  assert.equal(resolveRangeDays("all", "2026-12-03", "2026-12-09"), 7);
  assert.equal(resolveRangeDays("all", "2026-12-09", "2026-12-09"), 1);
  assert.equal(resolveRangeDays("all", null, "2026-12-09"), 1);
  assert.equal(resolveRangeDays("all", "2026-12-20", "2026-12-09"), 1);
  assert.equal(resolveRangeDays("all", "2026-01-01", "2026-12-09"), 343);
});
test("todayString \u8F93\u51FA\u672C\u5730 YYYY-MM-DD", () => {
  assert.match(todayString(new Date(2026, 11, 9)), /^2026-12-09$/);
});
test("normalizeServerUrl \u53BB\u7A7A\u767D\u4E0E\u5C3E\u659C\u6760\uFF0CparseHttpUrl \u53EA\u63A5\u53D7 http/https", () => {
  assert.equal(normalizeServerUrl("  https://rank.example.com///  "), "https://rank.example.com");
  assert.equal(normalizeServerUrl("http://localhost:8080/"), "http://localhost:8080");
  assert.equal(normalizeServerUrl(null), "");
  assert.equal(parseHttpUrl("http://localhost:8080")?.hostname, "localhost");
  assert.equal(parseHttpUrl("ftp://example.com"), null);
  assert.equal(parseHttpUrl("localhost:8080"), null);
  assert.equal(parseHttpUrl(""), null);
});
test("clampInterval \u5939\u53D6 5-60\uFF0C\u975E\u6CD5\u503C\u56DE\u9000 10", () => {
  assert.equal(clampInterval(1), 5);
  assert.equal(clampInterval(5), 5);
  assert.equal(clampInterval(60), 60);
  assert.equal(clampInterval(99), 60);
  assert.equal(clampInterval("7.6"), 8);
  assert.equal(clampInterval("abc"), 10);
  assert.equal(clampInterval(null), 10);
});
test("validateConfig \u6821\u9A8C\u6635\u79F0\u3001\u5F3A\u5236\u5185\u7F6E\u57DF\u540D\u4E0E\u533A\u95F4\u5939\u53D6", () => {
  const empty = validateConfig({});
  assert.equal(empty.ok, false);
  assert.ok(empty.errors.displayName);
  assert.equal(empty.errors.serverUrl, void 0);
  const short = validateConfig({ displayName: "  " });
  assert.equal(short.ok, false);
  const maxName = "\u6D4B".repeat(32);
  const ok = validateConfig({
    displayName: maxName,
    serverUrl: "https://rank.example.com",
    range: "30d",
    intervalMinutes: 1,
    autoSync: false
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.config.displayName, maxName);
  assert.equal(ok.config.serverUrl, DEFAULT_SERVER_URL);
  assert.equal(ok.config.range, "30d");
  assert.equal(ok.config.intervalMinutes, 5);
  assert.equal(ok.config.autoSync, false);
  assert.equal(validateConfig({ displayName: "a".repeat(33) }).ok, false);
  const fallback = validateConfig({
    displayName: "ok",
    serverUrl: "http://localhost:8080",
    range: "bad",
    intervalMinutes: 999
  });
  assert.equal(fallback.ok, true);
  assert.equal(fallback.config.range, "7d");
  assert.equal(fallback.config.intervalMinutes, 60);
  assert.equal(fallback.config.serverUrl, DEFAULT_SERVER_URL);
});
test("buildReportPayload \u53EA\u542B\u5951\u7EA6\u5B57\u6BB5\uFF0C\u4E0D\u542B\u654F\u611F\u4FE1\u606F", () => {
  const records = [
    {
      createdAt: "2026-12-09T18:00:00+08:00",
      model: "deepseek-v4.1-flash",
      status: "ok",
      inputTokens: 1e3,
      outputTokens: 200,
      totalTokens: 1200,
      cacheReadInputTokens: 600,
      effectiveCacheReadTokens: 600,
      nonCachedInputTokens: 400,
      cacheCreationInputTokens: 50,
      apiProfileName: "\u6211\u7684\u79C1\u6709\u6863\u6848",
      conversationId: "conv-secret",
      directoryId: "dir-secret",
      isSubAgent: true,
      requestMethod: "chat"
    }
  ];
  const payload = buildReportPayload(records, "7d", {
    clientId: "client-1",
    clientSecret: "secret-1",
    displayName: "  \u6635\u79F0  "
  });
  const json = JSON.stringify(payload);
  for (const forbidden of [
    "apiProfileName",
    "apiKey",
    "conversationId",
    "directoryId",
    "baseUrl",
    "\u6211\u7684\u79C1\u6709\u6863\u6848",
    "conv-secret",
    "dir-secret",
    "isSubAgent",
    "requestMethod"
  ]) {
    assert.ok(!json.includes(forbidden), "\u4E0A\u62A5\u4F53\u4E0D\u5E94\u5305\u542B " + forbidden);
  }
  assert.equal(payload.clientId, "client-1");
  assert.equal(payload.clientSecret, "secret-1");
  assert.equal(payload.displayName, "\u6635\u79F0");
  assert.equal(payload.range, "7d");
  assert.equal(payload.records.length, 1);
  assert.deepEqual(Object.keys(payload.records[0]).sort(), AGGREGATED_KEYS);
  assert.equal(payload.records[0].inputTokens, 400);
  assert.equal(payload.records[0].requests, 1);
  assert.equal(payload.records[0].errors, 0);
});
test("buildReportPayload \u7A7A\u6570\u7EC4\u5408\u6CD5\u4E14\u533A\u95F4\u56DE\u9000", () => {
  const payload = buildReportPayload([], "bad", {
    clientId: "c",
    clientSecret: "s",
    displayName: "n"
  });
  assert.deepEqual(payload.records, []);
  assert.equal(payload.range, "7d");
});
test("generateIdentity \u751F\u6210 UUID v4 \u4E0E 64 \u4F4D hex secret", () => {
  const identity = generateIdentity();
  assert.match(
    identity.clientId,
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
  );
  assert.match(identity.clientSecret, /^[0-9a-f]{64}$/);
  const second = generateIdentity();
  assert.notEqual(identity.clientId, second.clientId);
  assert.notEqual(identity.clientSecret, second.clientSecret);
});
test("safeJsonParse \u5BB9\u9519\u5E76\u8FD4\u56DE\u56DE\u9000\u503C", () => {
  assert.equal(safeJsonParse("not-json", 42), 42);
  assert.equal(safeJsonParse(null, "fallback"), "fallback");
  assert.deepEqual(safeJsonParse('{"a":1}', {}), { a: 1 });
});
test("\u914D\u7F6E\u8BFB\u5199\u5F80\u8FD4\uFF1A\u5F52\u4E00\u5316 URL\u3001\u5939\u53D6\u95F4\u9694\u5E76\u843D\u76D8", () => {
  assert.equal(readStoredConfig(), null);
  const saved = saveConfig({
    ...DEFAULT_CONFIG,
    displayName: "\u6D4B\u8BD5\u7528\u6237",
    serverUrl: "https://rank.example.com/",
    intervalMinutes: 200,
    range: "30d"
  });
  assert.equal(saved.serverUrl, DEFAULT_SERVER_URL);
  assert.equal(saved.intervalMinutes, 60);
  const stored = readStoredConfig();
  assert.ok(stored);
  assert.equal(stored?.displayName, "\u6D4B\u8BD5\u7528\u6237");
  assert.equal(stored?.range, "30d");
  const loaded = loadConfig();
  assert.equal(loaded.serverUrl, saved.serverUrl);
  assert.equal(RANGES.length, 4);
});
test("\u6392\u540D\u7F13\u5B58\u8BFB\u5199\u4E0E\u5B57\u6BB5\u5F52\u4E00\u5316", () => {
  clearRank();
  assert.equal(loadRank(), null);
  saveRank(
    normalizeRank({
      rank: 3,
      totalUsers: 10,
      myTokens: 123456,
      range: "30d",
      prevUser: { displayName: "A", tokens: 456789, gapTokens: 333333 },
      nextUser: { displayName: "B", tokens: 100, leadTokens: 123356 },
      leaderboardUrl: "https://rank.example.com/?me=x",
      updatedAt: "2026-12-09T18:30:00+08:00",
      lastError: ""
    })
  );
  const loaded = loadRank();
  assert.ok(loaded);
  assert.equal(loaded?.rank, 3);
  assert.equal(loaded?.myTokens, 123456);
  assert.equal(loaded?.prevUser?.gapTokens, 333333);
  assert.equal(loaded?.nextUser?.leadTokens, 123356);
  assert.equal(loaded?.lastError, "");
  assert.equal(loadRank()?.range, "30d");
});
test("formatDateTime \u5904\u7406\u7A7A\u503C\u3001\u975E\u6CD5\u503C\u4E0E ISO \u65F6\u95F4", () => {
  assert.equal(formatDateTime(""), "");
  assert.equal(formatDateTime("bad"), "bad");
  assert.ok(formatDateTime("2026-12-09T18:30:00+08:00").length > 0);
});
test("readAllUsageRecords \u5206\u9875\u3001\u9875\u95F4\u7B49\u5F85\u3001\u5931\u8D25\u91CD\u8BD5", async () => {
  const make = (model) => ({
    model,
    createdAt: "2026-12-09T00:00:00Z",
    inputTokens: 1,
    outputTokens: 1
  });
  const pages = [
    { items: [make("a"), make("b")], total: 4 },
    { items: [make("c"), make("d")], total: 4 }
  ];
  let calls = 0;
  let failures = 1;
  let sleeps = 0;
  const getPage = async (offset, limit) => {
    calls += 1;
    assert.equal(limit, 2);
    if (failures > 0) {
      failures -= 1;
      throw new Error("temporary");
    }
    const index = calls - 2;
    assert.equal(offset, index * 2);
    return pages[index];
  };
  const records = await readAllUsageRecords(getPage, {
    pageSize: 2,
    sleep: async () => {
      sleeps += 1;
    },
    retryDelay: async () => void 0
  });
  assert.equal(calls, 3);
  assert.equal(sleeps, 1);
  assert.deepEqual(
    records.map((record) => record.model),
    ["a", "b", "c", "d"]
  );
});
test("readAllUsageRecords \u786C\u4E0A\u9650\u4E0E\u91CD\u8BD5\u8017\u5C3D\u629B\u9519", async () => {
  const make = (model) => ({
    model,
    createdAt: "2026-12-09T00:00:00Z",
    inputTokens: 1,
    outputTokens: 1
  });
  const all = [make("a"), make("b"), make("c"), make("d"), make("e"), make("f")];
  const capped = await readAllUsageRecords(
    async (offset, limit) => ({ items: all.slice(offset, offset + limit) }),
    { pageSize: 4, max: 6, sleep: async () => void 0, retryDelay: async () => void 0 }
  );
  assert.equal(capped.length, 6);
  let attempts = 0;
  const alwaysFail = async () => {
    attempts += 1;
    throw new Error("dead");
  };
  await assert.rejects(
    () => readAllUsageRecords(alwaysFail, {
      retryDelay: async () => void 0,
      sleep: async () => void 0
    }),
    /dead/
  );
  assert.equal(attempts, 3);
});
test("readAllUsageRecords \u56DE\u8C03\u8FDB\u5EA6\u4E0D\u629B\u5230\u8C03\u7528\u65B9", async () => {
  const records = await readAllUsageRecords(
    async () => ({
      items: [{ model: "a", createdAt: "2026-12-09T00:00:00Z" }],
      total: 1
    }),
    {
      pageSize: 500,
      sleep: async () => void 0,
      onProgress: () => {
        throw new Error("callback boom");
      }
    }
  );
  assert.equal(records.length, 1);
});
test("withIdentity \u5728\u7F3A\u5C11\u8EAB\u4EFD\u65F6\u751F\u6210\u5E76\u4FDD\u7559\u5176\u4ED6\u914D\u7F6E", () => {
  const source = {
    ...DEFAULT_CONFIG,
    displayName: "\u6D4B\u8BD5\u7528\u6237",
    serverUrl: "http://127.0.0.1:8080",
    range: "30d"
  };
  const result = withIdentity(source);
  assert.equal(result.displayName, "\u6D4B\u8BD5\u7528\u6237");
  assert.equal(result.serverUrl, "http://127.0.0.1:8080");
  assert.equal(result.range, "30d");
  assert.match(result.clientId, /^[A-Za-z0-9_-]{8,64}$/);
  assert.match(result.clientSecret, /^[0-9a-f]{64}$/);
  assert.match(result.deviceId, /^[A-Za-z0-9_-]{8,64}$/);
  assert.equal(result.accountBound, true);
});
test("withIdentity \u4FDD\u7559\u5DF2\u6709\u8EAB\u4EFD", () => {
  const identity = generateIdentity();
  const result = withIdentity({ ...DEFAULT_CONFIG, ...identity });
  assert.equal(result.clientId, identity.clientId);
  assert.equal(result.clientSecret, identity.clientSecret);
  assert.equal(result.accountBound, true);
});
test("\u8D26\u53F7\u5BC6\u94A5\u53EF\u5F80\u8FD4\u7F16\u89E3\u7801\uFF0C\u62D2\u7EDD\u65E0\u6548\u8F93\u5165", () => {
  const identity = generateIdentity();
  const key = encodeAccountKey(identity.clientId, identity.clientSecret);
  assert.ok(key.startsWith("snow-lb:v1:"));
  const decoded = decodeAccountKey(key);
  assert.ok(decoded);
  assert.equal(decoded?.clientId, identity.clientId);
  assert.equal(decoded?.clientSecret, identity.clientSecret);
  assert.equal(decodeAccountKey(""), null);
  assert.equal(decodeAccountKey("snow-lb:v1:not-base64!"), null);
  assert.equal(decodeAccountKey("snow-lb:v1:" + btoa("short:secret")), null);
});
test("buildRecordsFromBreakdown \u7528\u5BBF\u4E3B\u65E5/\u6A21\u578B\u6C47\u603B\u751F\u6210\u8BB0\u5F55", () => {
  const rows = buildRecordsFromBreakdown(
    [
      {
        date: "2026-12-08",
        totalRequests: 10,
        errorRequests: 1,
        totalInputTokens: 1e3,
        totalOutputTokens: 200,
        totalCacheCreationInputTokens: 50,
        totalCacheReadInputTokens: 600,
        totalTokens: 1200
      },
      {
        date: "2026-12-09",
        totalRequests: 5,
        errorRequests: 0,
        totalInputTokens: 500,
        totalOutputTokens: 100,
        totalCacheCreationInputTokens: 0,
        totalCacheReadInputTokens: 500,
        totalTokens: 600
      }
    ],
    [
      { model: "glm-5.3", totalTokens: 600 },
      { model: "glm-5.3", totalTokens: 200 },
      { model: "gpt-6", totalTokens: 300 }
    ]
  );
  assert.equal(rows.length, 2);
  assert.equal(rows[0].modelName, "glm-5.3");
  assert.equal(rows[0].totalTokens, 1200);
  assert.equal(rows[0].inputTokens, 400);
  assert.equal(rows[0].cacheReadTokens, 600);
  assert.equal(rows[0].cacheWriteTokens, 50);
  assert.equal(rows[0].outputTokens, 200);
  assert.equal(rows[0].requests, 10);
  assert.equal(rows[0].errors, 1);
  assert.equal(rows[1].inputTokens, 0);
  assert.equal(rows[1].cacheReadTokens, 500);
});
test("buildRecordsFromBreakdown \u7A7A\u8F93\u5165\u4E0E\u65E0\u6A21\u578B\u56DE\u9000", () => {
  assert.deepEqual(buildRecordsFromBreakdown([], []), []);
  const rows = buildRecordsFromBreakdown(
    [{ date: "2026-12-09", totalInputTokens: 10, totalOutputTokens: 5 }],
    []
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].modelName, "unknown");
  assert.equal(rows[0].totalTokens, 15);
});
test("clampPosition \u4E0E\u4F4D\u7F6E\u5B58\u50A8\u6301\u4E45\u5316\u53CA\u6E05\u7406", () => {
  clearPosition();
  assert.equal(loadPosition(), null);
  const clamped = clampPosition(-20, 900, 180, 26, 800, 600);
  assert.deepEqual(clamped, { x: 6, y: 568 });
  savePosition({ x: 120.4, y: 42.6 });
  assert.deepEqual(loadPosition(), { x: 120, y: 43 });
  clearPosition();
  assert.equal(loadPosition(), null);
  const saved = saveConfig({
    ...DEFAULT_CONFIG,
    displayName: "\u6D4B\u8BD5\u7528\u6237",
    lockPosition: true,
    enableEffects: false
  });
  assert.equal(saved.lockPosition, true);
  assert.equal(saved.enableEffects, false);
  assert.equal(loadConfig().lockPosition, true);
  assert.equal(loadConfig().enableEffects, false);
});
test("mergeAggregatedHistory \u4E0E\u589E\u91CF\u5386\u53F2\u7F13\u5B58\u8BFB\u5199", () => {
  clearHistoryCache();
  assert.equal(loadHistoryCache({ clientId: "client-a", deviceId: "device-a" }), null);
  const cached = [
    {
      date: "2026-12-09",
      modelName: "deepseek-v4",
      totalTokens: 1e3,
      inputTokens: 400,
      outputTokens: 100,
      cacheReadTokens: 450,
      cacheWriteTokens: 50,
      requests: 4,
      errors: 0
    },
    {
      date: "2026-12-10",
      modelName: "claude-sonnet",
      totalTokens: 500,
      inputTokens: 200,
      outputTokens: 50,
      cacheReadTokens: 250,
      cacheWriteTokens: 0,
      requests: 2,
      errors: 0
    }
  ];
  saveHistoryCache({
    clientId: "client-a",
    deviceId: "device-a",
    latestDate: "2026-12-10",
    totalCount: 6,
    records: cached
  });
  const loaded = loadHistoryCache({ clientId: "client-a", deviceId: "device-a" });
  assert.ok(loaded);
  assert.equal(loaded.clientId, "client-a");
  assert.equal(loaded.deviceId, "device-a");
  assert.equal(loaded.latestDate, "2026-12-10");
  assert.equal(loaded.records.length, 2);
  const fresh = [
    {
      date: "2026-12-10",
      modelName: "claude-sonnet",
      totalTokens: 900,
      inputTokens: 350,
      outputTokens: 100,
      cacheReadTokens: 450,
      cacheWriteTokens: 0,
      requests: 5,
      errors: 0
    },
    {
      date: "2026-12-11",
      modelName: "gpt-5",
      totalTokens: 300,
      inputTokens: 150,
      outputTokens: 50,
      cacheReadTokens: 100,
      cacheWriteTokens: 0,
      requests: 1,
      errors: 0
    }
  ];
  const merged = mergeAggregatedHistory(loaded.records, fresh, "2026-12-10");
  assert.equal(merged.length, 3);
  assert.equal(merged[0].date, "2026-12-09");
  assert.equal(merged[1].totalTokens, 900);
  assert.equal(merged[2].date, "2026-12-11");
  clearHistoryCache();
  assert.equal(loadHistoryCache({ clientId: "client-a", deviceId: "device-a" }), null);
});
test("loadHistoryCache \u4E22\u5F03\u8D26\u53F7\u6216\u8BBE\u5907\u4E0D\u4E00\u81F4\u7684\u7F13\u5B58", () => {
  clearHistoryCache();
  const rows = [
    {
      date: "2026-12-10",
      modelName: "deepseek-v4",
      totalTokens: 900,
      inputTokens: 350,
      outputTokens: 100,
      cacheReadTokens: 450,
      cacheWriteTokens: 0,
      requests: 5,
      errors: 0
    }
  ];
  saveHistoryCache({
    clientId: "client-a",
    deviceId: "device-a",
    latestDate: "2026-12-10",
    totalCount: 1,
    records: rows
  });
  assert.equal(loadHistoryCache({ clientId: "client-b", deviceId: "device-a" }), null);
  assert.equal(loadHistoryCache({ clientId: "client-a", deviceId: "device-a" }), null);
  saveHistoryCache({
    clientId: "client-a",
    deviceId: "device-a",
    latestDate: "2026-12-10",
    totalCount: 1,
    records: rows
  });
  assert.equal(loadHistoryCache({ clientId: "client-a", deviceId: "device-b" }), null);
  assert.equal(loadHistoryCache({ clientId: "client-a", deviceId: "device-a" }), null);
  saveHistoryCache({
    clientId: "client-a",
    deviceId: "device-a",
    latestDate: "2026-12-10",
    totalCount: 1,
    records: rows
  });
  assert.equal(loadHistoryCache(null), null);
  assert.equal(loadHistoryCache({ clientId: "client-a", deviceId: "device-a" }), null);
  saveHistoryCache({
    clientId: "client-a",
    deviceId: "device-a",
    latestDate: "2026-12-10",
    totalCount: 1,
    records: rows
  });
  const kept = loadHistoryCache({ clientId: "client-a", deviceId: "device-a" });
  assert.ok(kept);
  assert.equal(kept.records.length, 1);
  clearHistoryCache();
});
test("resolveUsageSource \u51B3\u5B9A\u589E\u91CF\u3001\u7F13\u5B58\u3001\u5168\u91CF\u4E0E daily \u56DE\u9000", () => {
  assert.equal(
    resolveUsageSource({ hasCache: true, readSucceeded: true, recordCount: 0 }),
    "incremental"
  );
  assert.equal(
    resolveUsageSource({ hasCache: true, readSucceeded: true, recordCount: 12 }),
    "incremental"
  );
  assert.equal(
    resolveUsageSource({ hasCache: true, readSucceeded: false, recordCount: 0 }),
    "cache"
  );
  assert.equal(
    resolveUsageSource({ hasCache: false, readSucceeded: true, recordCount: 8 }),
    "full"
  );
  assert.equal(
    resolveUsageSource({ hasCache: false, readSucceeded: true, recordCount: 0 }),
    "daily"
  );
  assert.equal(
    resolveUsageSource({ hasCache: false, readSucceeded: false, recordCount: 0 }),
    "daily"
  );
});
