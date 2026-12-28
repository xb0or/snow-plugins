// ==UserScript==
// @name         排行榜徽标
// @name:en      Token Leaderboard Badge
// @namespace    kedou
// @version      1.6.0
// @description  在顶部状态栏居中显示 Snow App Token 用量排行与距上一名差值
// @author       kedou
// @license      CC-BY-NC-SA-4.0
// @icon         lucide:Trophy
// @snow-target  client
// @snow-scope   global
// @snow-privacy usage
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_addStyle
// ==/UserScript==


"use strict";
(() => {
  // src/core.ts
  var STORAGE_KEYS = {
    config: "snow.tokenLeaderboard.config.v1",
    rank: "snow.tokenLeaderboard.rank.v1",
    position: "snow.tokenLeaderboard.position.v1",
    historyCache: "snow.tokenLeaderboard.historyCache.v1"
  };
  var EVENTS = {
    configChanged: "snow-token-leaderboard:config-changed",
    syncNow: "snow-token-leaderboard:sync-now",
    rankChanged: "snow-token-leaderboard:rank-changed",
    openSettings: "snow-token-leaderboard:open-settings"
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
  var HOUR_PATTERN = /^\d{4}-\d{2}-\d{2} (?:[01]\d|2[0-3])$/;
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
  function isPlainObject(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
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
  function rangeLabel(range) {
    for (const option of RANGES) {
      if (option.value === range) return option.label;
    }
    return "";
  }
  function todayString(value) {
    const date = value === void 0 ? /* @__PURE__ */ new Date() : new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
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
  function mergeAggregatedHistory(cached, fresh, _cutoffDate) {
    const merged = /* @__PURE__ */ new Map();
    for (const row of cached) {
      merged.set(row.date + "\0" + row.modelName, row);
    }
    for (const row of fresh) {
      merged.set(row.date + "\0" + row.modelName, row);
    }
    return Array.from(merged.values()).sort(compareAggregated);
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
  function generateDeviceId() {
    return createClientId();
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
  function aggregateHourlyRecords(records) {
    if (!Array.isArray(records)) return [];
    const map = /* @__PURE__ */ new Map();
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
    return Array.from(map.values()).sort(
      (left, right) => left.hour < right.hour ? -1 : left.hour > right.hour ? 1 : 0
    );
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
    const payloadHourly = [];
    if (Array.isArray(source.hourly)) {
      for (const item of source.hourly) {
        if (!isRecord(item)) continue;
        const hour = typeof item.hour === "string" ? item.hour : "";
        if (!HOUR_PATTERN.test(hour)) continue;
        payloadHourly.push({
          hour,
          totalTokens: toInt(item.totalTokens),
          requests: toInt(item.requests)
        });
      }
    }
    return {
      clientId: typeof source.clientId === "string" ? source.clientId : "",
      clientSecret: typeof source.clientSecret === "string" ? source.clientSecret : "",
      deviceId: typeof source.deviceId === "string" ? source.deviceId : "legacy",
      replaceDevice: source.replaceDevice === true,
      fullSync: source.fullSync === true,
      displayName: typeof source.displayName === "string" ? source.displayName.trim() : "",
      range: isRangeValue(range) ? range : DEFAULT_RANGE,
      records: payloadRecords,
      hourly: payloadHourly.length > 0 ? payloadHourly : void 0
    };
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

  // src/userscript.ts
  var ROOT_ID = "snow-token-leaderboard-root";
  var TOOLTIP_ID = "snow-token-leaderboard-tooltip";
  var WORKSPACE_TABS_SELECTOR = ".top-bar-main-tabs";
  var BATCH_SIZE = 800;
  var SYNC_TIMEOUT_MS = 3e4;
  var TROPHY_PATHS = [
    "M6 9H4.5a2.5 2.5 0 0 1 0-5H6",
    "M18 9h1.5a2.5 2.5 0 0 0 0-5H18",
    "M4 22h16",
    "M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22",
    "M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22",
    "M18 2H6v7a6 6 0 0 0 12 0V2Z"
  ];
  var SCRIPT_CSS = `
#${ROOT_ID}{position:fixed;left:50%;transform:translateX(-50%);top:9px;z-index:2147482000;display:inline-flex;align-items:center;justify-content:center;min-width:0;max-width:calc(100vw - 32px);-webkit-app-region:no-drag}
#${ROOT_ID}[data-stl-inline="true"]{position:static;left:auto;top:auto;transform:none;z-index:auto;max-width:240px;flex:0 0 auto}
.top-bar-main-tabs[data-stl-host="true"]{display:flex;align-items:center;gap:8px;min-width:0;flex:1 1 auto}
.top-bar-main-tabs[data-stl-host="true"]>.project-tabs-bar{flex:1 1 auto;min-width:0}
.stl-pill{position:relative;display:inline-flex;align-items:center;gap:6px;height:26px;padding:0 10px;border:1px solid var(--border-color, GrayText);border-radius:999px;background:var(--bg-secondary, Canvas);color:var(--text-primary, CanvasText);font-size:12px;line-height:1;font-family:inherit;cursor:grab;user-select:none;touch-action:none;transition:opacity .15s ease,background .15s ease,border-color .2s ease,box-shadow .3s ease,transform .3s ease;max-width:240px}
.stl-pill:hover{background:var(--bg-primary, ButtonFace);border-color:var(--accent-color, Highlight)}
.stl-pill:focus-visible{outline:2px solid var(--accent-color, Highlight);outline-offset:2px}
.stl-pill.is-locked{cursor:pointer}
.stl-pill.is-dragging{cursor:grabbing;box-shadow:var(--shadow-md, 0 8px 22px rgba(15,23,42,.24));transition:none}
.stl-pill.is-first{border-color:var(--accent-green, Green);color:var(--accent-green, Green)}
.stl-pill.is-stale{opacity:.75}
.stl-pill.is-unconfigured{opacity:.85;border-style:dashed}
.stl-pill.is-syncing .stl-pill-icon{animation:stl-sync-pulse 1s ease-in-out infinite}
.stl-pill-beam{position:absolute;inset:-2px;border-radius:999px;overflow:hidden;pointer-events:none;opacity:0;transition:opacity .45s ease}
.stl-pill-rotor{position:absolute;left:50%;top:50%;width:320%;aspect-ratio:1/1;background:conic-gradient(from 0deg,rgba(255,255,255,0) 0deg,rgba(255,255,255,.9) 24deg,var(--accent-color, #10b981) 52deg,#22d3ee 78deg,rgba(255,255,255,0) 115deg,rgba(255,255,255,0) 360deg);transform:translate(-50%,-50%) rotate(0deg)}
.stl-pill-cover{position:absolute;inset:2px;border-radius:999px;background:var(--bg-secondary, Canvas)}
.stl-pill.is-tick .stl-pill-beam{opacity:1}
.stl-pill.is-tick .stl-pill-rotor{animation:stl-spin 2.2s linear infinite}
.stl-pill.is-tick{animation:stl-lift 1.4s cubic-bezier(.22,1,.36,1)}
.stl-pill.is-tick .stl-pill-text{background:linear-gradient(100deg,currentColor 0%,currentColor 32%,#ffffff 48%,currentColor 64%,currentColor 100%);background-size:250% 100%;background-position:0% 0;-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;animation:stl-shine 1.6s ease-in-out 2}
.stl-pill.is-first .stl-pill-beam{opacity:.65}
.stl-pill.is-first .stl-pill-rotor{background:conic-gradient(from 0deg,rgba(255,255,255,0) 0deg,#fbbf24 34deg,#10b981 68deg,rgba(255,255,255,0) 110deg,rgba(255,255,255,0) 360deg);animation:stl-spin 4.8s linear infinite}
.stl-pill.is-fx-off .stl-pill-beam{display:none}
.stl-pill.is-fx-off.is-tick,.stl-pill.is-fx-off .stl-pill-text,.stl-pill.is-fx-off .stl-pill-icon{animation:none!important;-webkit-text-fill-color:currentColor!important}
.stl-pill-face{position:relative;z-index:1;display:inline-flex;align-items:center;gap:6px;min-width:0}
.stl-pill-icon{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;flex:0 0 auto}
.stl-pill-text{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.stl-tooltip{position:fixed;z-index:2147483000;width:252px;max-width:calc(100vw - 16px);padding:8px 10px;border:1px solid var(--border-color, GrayText);border-radius:10px;background:var(--bg-secondary, Canvas);color:var(--text-primary, CanvasText);font-size:12px;line-height:1.5;box-shadow:var(--shadow-md, 0 8px 24px rgba(15,23,42,.14));pointer-events:none;box-sizing:border-box;animation:stl-fade-in .15s ease-out}
.stl-tooltip[hidden]{display:none}
.stl-tooltip-row{display:flex;gap:8px;justify-content:space-between;align-items:baseline;min-width:0}
.stl-tooltip-key{flex:0 0 auto;color:var(--text-secondary, GrayText)}
.stl-tooltip-val{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right}
.stl-popover{position:fixed;z-index:2147483001;width:348px;max-width:calc(100vw - 16px);max-height:78vh;overflow-y:auto;padding:12px;border:1px solid var(--border-color, GrayText);border-radius:12px;background:var(--bg-secondary, Canvas);color:var(--text-primary, CanvasText);font-size:12px;line-height:1.5;box-shadow:var(--shadow-md, 0 14px 36px rgba(15,23,42,.22));box-sizing:border-box}
.stl-popover:not([hidden]){animation:stl-pop-in .2s cubic-bezier(.16,1,.3,1)}
.stl-popover[hidden]{display:none}
.stl-pop-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding-bottom:8px;margin-bottom:8px;border-bottom:1px solid var(--border-color, rgba(127,127,127,.25))}
.stl-pop-title-group{display:flex;align-items:center;gap:7px;min-width:0}
.stl-pop-title-text{font-size:13px;font-weight:600;color:var(--text-primary, CanvasText);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.stl-ver-badge{font-size:10px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;padding:1px 6px;border-radius:999px;background:rgba(16,185,129,.14);color:var(--accent-green, #10b981);border:1px solid rgba(16,185,129,.28)}
.stl-head-actions{display:flex;align-items:center;gap:4px;flex:0 0 auto}
.stl-icon-btn{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;padding:0;border:1px solid transparent;border-radius:7px;background:transparent;color:var(--text-secondary, GrayText);cursor:pointer;transition:background .15s ease,color .15s ease}
.stl-icon-btn:hover{background:var(--bg-primary, rgba(127,127,127,.14));color:var(--text-primary, CanvasText)}
.stl-icon-btn:focus-visible{outline:2px solid var(--accent-color, Highlight);outline-offset:1px}
.stl-section{display:flex;flex-direction:column;gap:8px;padding:9px 10px;border:1px solid var(--border-color, rgba(127,127,127,.24));border-radius:9px;background:var(--bg-primary, Canvas)}
.stl-section-title{font-size:11px;font-weight:600;color:var(--text-secondary, GrayText);letter-spacing:.02em}
.stl-grid-2{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.stl-field-head{display:flex;align-items:center;justify-content:space-between;gap:6px}
.stl-switch{display:flex;align-items:center;justify-content:space-between;gap:8px;cursor:pointer;font-size:12px;padding:2px 0}
.stl-switch-input{position:absolute;opacity:0;width:1px;height:1px;pointer-events:none}
.stl-switch-track{position:relative;display:inline-flex;align-items:center;width:32px;height:18px;flex:0 0 auto;border-radius:999px;background:var(--border-color, rgba(127,127,127,.45));transition:background .18s ease}
.stl-switch-thumb{position:absolute;left:2px;width:14px;height:14px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.25);transition:transform .18s ease}
.stl-switch-input:checked + .stl-switch-track{background:var(--accent-color, #10b981)}
.stl-switch-input:checked + .stl-switch-track .stl-switch-thumb{transform:translateX(14px)}
.stl-switch-input:focus-visible + .stl-switch-track{outline:2px solid var(--accent-color, Highlight);outline-offset:2px}
.stl-actions-bar{display:flex;gap:6px;align-items:center}
.stl-actions-bar .stl-btn-primary{flex:1}
.stl-sync-box{display:flex;flex-direction:column;gap:4px;padding:7px 9px;border-radius:8px;background:var(--bg-primary, rgba(127,127,127,.08));border:1px solid var(--border-color, rgba(127,127,127,.22))}
.stl-sync-head{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11px;color:var(--text-secondary, GrayText)}
.stl-collapse{border:1px solid var(--border-color, rgba(127,127,127,.24));border-radius:9px;background:var(--bg-primary, Canvas);padding:7px 10px}
.stl-collapse summary{display:flex;align-items:center;justify-content:space-between;gap:8px;cursor:pointer;font-size:12px;font-weight:500;color:var(--text-primary, CanvasText);list-style:none}
.stl-collapse summary::-webkit-details-marker{display:none}
.stl-collapse-body{display:flex;flex-direction:column;gap:6px;margin-top:8px;padding-top:8px;border-top:1px solid var(--border-color, rgba(127,127,127,.2))}
.stl-progress{position:relative;height:5px;width:100%;border-radius:999px;background:var(--bg-secondary, rgba(127,127,127,.18));overflow:hidden}
.stl-progress-bar{position:relative;height:100%;border-radius:999px;background:linear-gradient(90deg,var(--accent-color, #10b981),#22d3ee);transition:width .35s ease}
.stl-progress-bar::after{content:"";position:absolute;inset:0;width:45%;background:linear-gradient(90deg,transparent,rgba(255,255,255,.55),transparent);animation:stl-bar-sweep 2.4s ease-in-out infinite}
@keyframes stl-spin{from{transform:translate(-50%,-50%) rotate(0deg)}to{transform:translate(-50%,-50%) rotate(360deg)}}
@keyframes stl-lift{0%{transform:translateY(0) scale(1)}25%{transform:translateY(-2px) scale(1.03)}100%{transform:translateY(0) scale(1)}}
@keyframes stl-shine{from{background-position:0% 0}to{background-position:100% 0}}
@keyframes stl-sync-pulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.45;transform:scale(.88)}}
@keyframes stl-pop-in{from{opacity:0;transform:translateY(6px) scale(.97)}to{opacity:1;transform:translateY(0) scale(1)}}
@keyframes stl-fade-in{from{opacity:0}to{opacity:1}}
@keyframes stl-bar-sweep{0%{transform:translateX(-100%)}65%,100%{transform:translateX(220%)}}
@media (prefers-reduced-motion:reduce){.stl-pill,.stl-pill-rotor,.stl-pill-text,.stl-pill-icon,.stl-popover,.stl-tooltip,.stl-progress-bar::after{animation:none!important;transition:none!important}}
.stl-popover-title{margin:0 0 8px;font-size:13px;font-weight:600;color:var(--text-primary, CanvasText);overflow-wrap:anywhere}
.stl-card{display:flex;flex-direction:column;gap:8px;min-width:0;padding:10px;border:1px solid var(--border-color, GrayText);border-radius:8px;background:var(--bg-primary, Canvas);box-sizing:border-box;margin-bottom:8px}
.stl-card-head{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0}
.stl-card-title{display:flex;align-items:center;gap:6px;min-width:0;font-size:12px;font-weight:600;overflow-wrap:anywhere}
.stl-card-title svg{flex:0 0 auto;color:var(--text-secondary, GrayText)}
.stl-badge{flex:0 0 auto;padding:1px 8px;border-radius:999px;border:1px solid var(--accent-color, Highlight);color:var(--accent-color, Highlight);font-size:11px;font-weight:600;font-variant-numeric:tabular-nums}
.stl-metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(96px,1fr));gap:6px;min-width:0}
.stl-metric{display:flex;flex-direction:column;gap:2px;min-width:0;padding:6px 8px;border-radius:6px;background:var(--bg-secondary, Canvas)}
.stl-metric-label{font-size:11px;color:var(--text-secondary, GrayText);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.stl-metric-value{font-size:14px;font-weight:600;font-variant-numeric:tabular-nums;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.stl-metric-sub{font-size:11px;color:var(--text-secondary, GrayText);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.stl-menu{display:flex;flex-direction:column;gap:2px;margin-bottom:6px}
.stl-menu-item{display:flex;align-items:center;width:100%;padding:8px 10px;border:0;border-radius:6px;background:transparent;color:inherit;font-size:12px;font-family:inherit;text-align:left;cursor:pointer}
.stl-menu-item:hover{background:var(--bg-primary, ButtonFace)}
.stl-menu-item:focus-visible{outline:2px solid var(--accent-color, Highlight);outline-offset:0;background:var(--bg-primary, ButtonFace)}
.stl-form{display:flex;flex-direction:column;gap:8px}
.stl-field{display:flex;flex-direction:column;gap:4px;min-width:0}
.stl-label{font-size:11px;color:var(--text-secondary, GrayText)}
.stl-input,.stl-select{width:100%;box-sizing:border-box;height:28px;padding:0 8px;border:1px solid var(--border-color, GrayText);border-radius:6px;background:var(--bg-primary, Canvas);color:var(--text-primary, CanvasText);font-size:12px;font-family:inherit}
.stl-input:focus-visible,.stl-select:focus-visible{outline:2px solid var(--accent-color, Highlight);outline-offset:1px}
.stl-input.is-invalid{border-color:var(--accent-red, #dc2626)}
.stl-input[readonly]{color:var(--text-secondary, GrayText)}
.stl-check{display:flex;align-items:center;gap:6px;font-size:12px;cursor:pointer;min-width:0}
.stl-check input{accent-color:var(--accent-color, Highlight);flex:0 0 auto}
.stl-actions{display:flex;flex-wrap:wrap;gap:6px;align-items:center;min-width:0}
.stl-inline-row{display:flex;align-items:center;gap:6px;min-width:0}
.stl-clientid{flex:1 1 auto;min-width:0;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;text-overflow:ellipsis}
.stl-btn{display:inline-flex;align-items:center;justify-content:center;gap:4px;height:28px;padding:0 10px;border:1px solid var(--border-color, GrayText);border-radius:6px;background:var(--bg-primary, ButtonFace);color:var(--text-primary, CanvasText);font-size:12px;font-family:inherit;cursor:pointer;box-sizing:border-box;white-space:nowrap}
.stl-btn:hover{background:var(--bg-secondary, ButtonFace)}
.stl-btn:focus-visible{outline:2px solid var(--accent-color, Highlight);outline-offset:1px}
.stl-btn-primary{border-color:var(--accent-color, Highlight);background:var(--accent-color, Highlight);color:var(--on-solid, #fff)}
.stl-btn-primary:hover{background:var(--accent-color, Highlight);opacity:.9}
.stl-btn:disabled{opacity:.5;cursor:default}
.stl-hint{font-size:11px;color:var(--text-secondary, GrayText);overflow-wrap:anywhere}
.stl-hint.is-error{color:var(--accent-red, #dc2626)}
.stl-hint.is-ok{color:var(--accent-green, Green)}
.stl-status{margin:0;font-size:11px;color:var(--text-secondary, GrayText);overflow-wrap:anywhere}
.stl-status.is-error,.stl-status.is-warn{color:var(--accent-red, #dc2626)}
.stl-status.is-ok{color:var(--accent-green, Green)}
.stl-meta{display:flex;flex-wrap:wrap;gap:4px 10px;min-width:0;font-size:11px;color:var(--text-secondary, GrayText)}
.stl-meta span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.stl-links{display:flex;flex-direction:column;gap:4px;min-width:0}
.stl-link{display:inline-flex;align-items:center;gap:4px;min-width:0;color:var(--accent-color, Highlight);text-decoration:none;font-size:11px;overflow-wrap:anywhere}
.stl-link:hover{text-decoration:underline}
.stl-link:focus-visible{outline:2px solid var(--accent-color, Highlight);outline-offset:2px}
.stl-privacy{margin:8px 0 0;font-size:11px;color:var(--text-secondary, GrayText);overflow-wrap:anywhere}
.stl-divider{height:1px;margin:8px 0;background:var(--border-color, GrayText);border:0}
`;
  var rootNode = null;
  var pillButton = null;
  var pillTextNode = null;
  var tooltipNode = null;
  var popoverNode = null;
  var observer = null;
  var attachQueued = false;
  var disposed = false;
  var syncing = false;
  var pillBusy = false;
  var popoverOpen = false;
  var view = "menu";
  var autoTimer = null;
  var tooltipTimer = null;
  var tickTimer = null;
  var statusLine = "";
  var syncProgressPct = 0;
  var syncProgressBox = null;
  var syncProgressBar = null;
  var syncProgressPctNode = null;
  var noticeNode = null;
  var snowIconCounter = 0;
  var dragActive = false;
  var dragMoved = false;
  var dragPointerId = -1;
  var dragStartX = 0;
  var dragStartY = 0;
  var dragOriginLeft = 0;
  var dragOriginTop = 0;
  var suppressNextClick = false;
  function applyPillPosition(pos) {
    if (!rootNode) return;
    if (!pos) {
      rootNode.style.left = "50%";
      rootNode.style.top = "9px";
      rootNode.style.transform = "translateX(-50%)";
      return;
    }
    const viewportW = window.innerWidth || document.documentElement.clientWidth || 1024;
    const viewportH = window.innerHeight || document.documentElement.clientHeight || 768;
    const width = rootNode.offsetWidth || 180;
    const height = rootNode.offsetHeight || 26;
    const clamped = clampPosition(pos.x, pos.y, width, height, viewportW, viewportH);
    rootNode.style.transform = "none";
    rootNode.style.left = clamped.x + "px";
    rootNode.style.top = clamped.y + "px";
  }
  function resetPillPosition() {
    clearPosition();
    applyPillPosition(null);
    setStatus("\u5DF2\u6062\u590D\u9876\u90E8\u5C45\u4E2D\u4F4D\u7F6E");
  }
  function triggerPillTick() {
    if (!pillButton || disposed) return;
    pillButton.classList.remove("is-tick");
    void pillButton.offsetWidth;
    pillButton.classList.add("is-tick");
    if (tickTimer !== null) window.clearTimeout(tickTimer);
    tickTimer = window.setTimeout(() => {
      tickTimer = null;
      if (pillButton) pillButton.classList.remove("is-tick");
    }, 3600);
  }
  function setText(node, text) {
    if (node.textContent !== text) node.textContent = text;
  }
  function setStatus(text, pct) {
    statusLine = text;
    if (typeof pct === "number" && Number.isFinite(pct)) {
      syncProgressPct = Math.max(0, Math.min(100, Math.round(pct)));
    }
    if (noticeNode) setText(noticeNode, text);
    if (syncProgressBox) {
      syncProgressBox.hidden = !syncing && !text;
    }
    if (syncProgressBar) {
      syncProgressBar.style.width = (syncing ? Math.max(6, syncProgressPct) : 100) + "%";
    }
    if (syncProgressPctNode) {
      setText(syncProgressPctNode, syncing ? syncProgressPct + "%" : "");
    }
  }
  function dispatchWindow(name, detail) {
    try {
      window.dispatchEvent(new CustomEvent(name, { detail }));
    } catch {
      try {
        const fallback = document.createEvent("CustomEvent");
        fallback.initCustomEvent(name, false, false, detail);
        window.dispatchEvent(fallback);
      } catch {
        return;
      }
    }
  }
  function createSnowIcon(size = 16) {
    const ns = "http://www.w3.org/2000/svg";
    snowIconCounter += 1;
    const uid = "stl-si-" + snowIconCounter;
    const bgId = uid + "-bg";
    const flakeId = uid + "-fl";
    const bubbleId = uid + "-bb";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("width", String(size));
    svg.setAttribute("height", String(size));
    svg.setAttribute("viewBox", "0 0 64 64");
    svg.setAttribute("fill", "none");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    const defs = document.createElementNS(ns, "defs");
    const makeGrad = (id, x1, y1, x2, y2, stops) => {
      const g = document.createElementNS(ns, "linearGradient");
      g.setAttribute("id", id);
      g.setAttribute("x1", x1);
      g.setAttribute("y1", y1);
      g.setAttribute("x2", x2);
      g.setAttribute("y2", y2);
      g.setAttribute("gradientUnits", "userSpaceOnUse");
      for (const [offset, color] of stops) {
        const stop = document.createElementNS(ns, "stop");
        stop.setAttribute("offset", offset);
        stop.setAttribute("stop-color", color);
        g.appendChild(stop);
      }
      return g;
    };
    defs.append(
      makeGrad(bgId, "6", "6", "58", "58", [["0%", "#0f172a"], ["60%", "#13233a"], ["100%", "#0d2b38"]]),
      makeGrad(flakeId, "8", "8", "32", "34", [["0%", "#38bdf8"], ["55%", "#60a5fa"], ["100%", "#818cf8"]]),
      makeGrad(bubbleId, "18", "16", "56", "56", [["0%", "#22d3ee"], ["55%", "#10b981"], ["100%", "#34d399"]])
    );
    svg.appendChild(defs);
    const bg = document.createElementNS(ns, "rect");
    bg.setAttribute("x", "2");
    bg.setAttribute("y", "2");
    bg.setAttribute("width", "60");
    bg.setAttribute("height", "60");
    bg.setAttribute("rx", "14");
    bg.setAttribute("fill", "url(#" + bgId + ")");
    svg.appendChild(bg);
    const makePath = (d, stroke, width) => {
      const p = document.createElementNS(ns, "path");
      p.setAttribute("d", d);
      p.setAttribute("stroke", stroke);
      p.setAttribute("stroke-width", width);
      p.setAttribute("stroke-linecap", "round");
      p.setAttribute("stroke-linejoin", "round");
      return p;
    };
    svg.appendChild(
      makePath("M32 18h14a8 8 0 0 1 8 8v16a8 8 0 0 1-8 8H31l-7.5 6.5V50H22a8 8 0 0 1-8-8V34", "url(#" + bubbleId + ")", "4")
    );
    svg.appendChild(makePath("M28 32l6 4.5-6 4.5", "url(#" + bubbleId + ")", "3.8"));
    svg.appendChild(makePath("M38.5 41.5h6.5", "#38bdf8", "3.8"));
    for (const d of [
      "M19 9v18M11.2 13.5l15.6 9M26.8 13.5l-15.6 9",
      "M16.6 11.4l2.4 2.1 2.4-2.1",
      "M16.6 24.6l2.4-2.1 2.4 2.1",
      "M11.6 16.4l2.9-.7-.8-2.8",
      "M26.4 19.6l-2.9.7.8 2.8"
    ]) {
      svg.appendChild(makePath(d, "url(#" + flakeId + ")", "3"));
    }
    return svg;
  }
  function createNavIcon(kind) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("width", "14");
    svg.setAttribute("height", "14");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    const d = kind === "back" ? "M19 12H5M12 19l-7-7 7-7" : "M18 6L6 18M6 6l12 12";
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", d);
    svg.appendChild(p);
    return svg;
  }
  function createTrophyIcon(size = 15) {
    const namespace = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(namespace, "svg");
    svg.setAttribute("width", String(size));
    svg.setAttribute("height", String(size));
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    for (const path of TROPHY_PATHS) {
      const element = document.createElementNS(namespace, "path");
      element.setAttribute("d", path);
      svg.appendChild(element);
    }
    return svg;
  }
  function positionFloating(node, anchor, width, height) {
    const margin = 8;
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth;
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
    const maxLeft = Math.max(margin, viewportWidth - width - margin);
    const wantedLeft = anchor.left + anchor.width / 2 - width / 2;
    const left = Math.min(Math.max(margin, wantedLeft), maxLeft);
    let top = anchor.top - height - margin;
    if (top < margin) top = anchor.bottom + margin;
    if (top + height > viewportHeight - margin) {
      top = Math.max(margin, viewportHeight - height - margin);
    }
    node.style.left = Math.round(left) + "px";
    node.style.top = Math.round(top) + "px";
  }
  function readValidConfig() {
    const stored = readStoredConfig();
    if (!stored) return null;
    const result = validateConfig(stored);
    if (!result.ok) return null;
    if (!result.config.clientId || !result.config.clientSecret) return null;
    return result.config;
  }
  function ensureTooltip() {
    if (tooltipNode || !document.body) return;
    const node = document.createElement("div");
    node.id = TOOLTIP_ID;
    node.className = "stl-tooltip";
    node.setAttribute("role", "tooltip");
    node.hidden = true;
    document.body.appendChild(node);
    tooltipNode = node;
  }
  function ensurePopover() {
    if (popoverNode || !document.body) return;
    const node = document.createElement("div");
    node.className = "stl-popover";
    node.setAttribute("role", "dialog");
    node.setAttribute("aria-label", "Token \u6392\u884C\u699C");
    node.hidden = true;
    document.body.appendChild(node);
    popoverNode = node;
  }
  function buildTooltipContent() {
    if (!tooltipNode) return;
    tooltipNode.replaceChildren();
    const stored = readStoredConfig();
    const config = stored ?? loadConfig();
    const rank = loadRank();
    const rows = [];
    rows.push(["\u6635\u79F0", config.displayName]);
    rows.push(["\u533A\u95F4", rangeLabel(config.range)]);
    if (rank) {
      rows.push(["\u6211\u7684 Tokens", formatExact(rank.myTokens)]);
      if (rank.prevUser) {
        rows.push(["\u4E0A\u4E00\u540D", rank.prevUser.displayName]);
        rows.push(["\u4E0A\u4E00\u540D Tokens", formatExact(rank.prevUser.tokens)]);
        rows.push(["\u5DEE\u503C", formatGap(rank.prevUser.gapTokens ?? 0)]);
      }
      if (rank.rank === 1 && rank.nextUser) {
        rows.push(["\u9886\u5148", formatGap(rank.nextUser.leadTokens ?? 0)]);
      }
      rows.push(["\u4E0A\u6B21\u540C\u6B65", formatDateTime(rank.updatedAt) || "\u4ECE\u672A\u540C\u6B65"]);
    } else {
      rows.push(["\u6211\u7684 Tokens", "\u5C1A\u672A\u540C\u6B65"]);
    }
    rows.push(["\u670D\u52A1\u7AEF", config.serverUrl]);
    const stateText = syncing ? "\u540C\u6B65\u4E2D" : rank && rank.lastError ? "\u540C\u6B65\u5931\u8D25\uFF1A" + rank.lastError : "\u6B63\u5E38";
    rows.push(["\u72B6\u6001", stateText]);
    rows.push(["\u4EA4\u4E92", config.lockPosition ? "\u4F4D\u7F6E\u5DF2\u9501\u5B9A" : "\u6309\u4F4F\u62D6\u52A8 \xB7 \u53CC\u51FB\u590D\u4F4D"]);
    for (const row of rows) {
      const line = document.createElement("div");
      line.className = "stl-tooltip-row";
      const key = document.createElement("span");
      key.className = "stl-tooltip-key";
      key.textContent = row[0];
      const value = document.createElement("span");
      value.className = "stl-tooltip-val";
      value.textContent = row[1];
      value.title = row[1];
      line.append(key, value);
      tooltipNode.appendChild(line);
    }
  }
  function showTooltip() {
    if (disposed || popoverOpen || !tooltipNode || !pillButton) return;
    if (tooltipTimer !== null) {
      window.clearTimeout(tooltipTimer);
      tooltipTimer = null;
    }
    if (tickTimer !== null) {
      window.clearTimeout(tickTimer);
      tickTimer = null;
    }
    buildTooltipContent();
    tooltipNode.hidden = false;
    tooltipNode.style.visibility = "hidden";
    positionFloating(
      tooltipNode,
      pillButton.getBoundingClientRect(),
      tooltipNode.offsetWidth,
      tooltipNode.offsetHeight
    );
    tooltipNode.style.visibility = "visible";
  }
  function hideTooltip() {
    if (!tooltipNode) return;
    tooltipNode.hidden = true;
  }
  function scheduleHideTooltip() {
    if (tooltipTimer !== null) window.clearTimeout(tooltipTimer);
    tooltipTimer = window.setTimeout(() => {
      tooltipTimer = null;
      hideTooltip();
    }, 120);
  }
  function buildAriaLabel(configured, rank, text) {
    if (!configured) return "Token \u7528\u91CF\u6392\u884C\u699C\u672A\u914D\u7F6E\uFF0C\u70B9\u51FB\u6253\u5F00\u83DC\u5355";
    const parts = ["Token \u7528\u91CF\u6392\u884C\u699C"];
    if (rank && rank.rank >= 1) {
      parts.push("\u5F53\u524D\u7B2C " + rank.rank + " \u540D");
      parts.push("\u6211\u7684 Tokens " + formatExact(rank.myTokens));
      if (rank.rank === 1 && rank.totalUsers > 1) {
        parts.push("\u9886\u5148 " + formatGap(rank.nextUser ? rank.nextUser.leadTokens ?? 0 : 0));
      }
      if (rank.rank > 1 && rank.prevUser) {
        parts.push("\u8DDD\u4E0A\u4E00\u540D " + formatGap(rank.prevUser.gapTokens ?? 0));
      }
      if (rank.lastError) parts.push("\u4E0A\u6B21\u540C\u6B65\u5931\u8D25");
    } else {
      parts.push(text);
    }
    parts.push("\u70B9\u51FB\u6253\u5F00\u83DC\u5355");
    return parts.join("\uFF0C");
  }
  function renderPill() {
    if (disposed || !pillButton || !pillTextNode) return;
    const stored = readStoredConfig();
    const validation = stored ? validateConfig(stored) : null;
    const configured = Boolean(
      stored && stored.clientId && stored.clientSecret && validation && validation.ok
    );
    const rank = loadRank();
    const compact = typeof window !== "undefined" && window.innerWidth < 720;
    const text = configured ? pillText(rank, true) : "\u6392\u884C\u699C\u672A\u914D\u7F6E";
    const displayText = compact ? configured ? rank && rank.rank >= 1 ? "\u7B2C " + rank.rank + " \u540D" : "\u672A\u540C\u6B65" : "\u672A\u914D\u7F6E" : text;
    setText(pillTextNode, displayText);
    pillButton.classList.toggle("is-unconfigured", !configured);
    pillButton.classList.toggle("is-first", configured && !!rank && rank.rank === 1);
    pillButton.classList.toggle(
      "is-stale",
      configured && !!rank && rank.rank >= 1 && !!rank.lastError
    );
    pillButton.classList.toggle("is-syncing", pillBusy);
    pillButton.classList.toggle("is-locked", Boolean(stored?.lockPosition));
    pillButton.classList.toggle("is-fx-off", stored?.enableEffects === false);
    pillButton.setAttribute("aria-label", buildAriaLabel(configured, rank, text));
  }
  function createRoot() {
    const node = document.createElement("div");
    node.id = ROOT_ID;
    node.className = "stl-root";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "stl-pill";
    button.setAttribute("aria-haspopup", "dialog");
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-describedby", TOOLTIP_ID);
    const beam = document.createElement("span");
    beam.className = "stl-pill-beam";
    beam.setAttribute("aria-hidden", "true");
    const rotor = document.createElement("span");
    rotor.className = "stl-pill-rotor";
    const cover = document.createElement("span");
    cover.className = "stl-pill-cover";
    beam.append(rotor, cover);
    const face = document.createElement("span");
    face.className = "stl-pill-face";
    const iconWrap = document.createElement("span");
    iconWrap.className = "stl-pill-icon";
    iconWrap.appendChild(createSnowIcon(16));
    const textNode = document.createElement("span");
    textNode.className = "stl-pill-text";
    textNode.textContent = "\u6392\u884C\u699C\u672A\u914D\u7F6E";
    face.append(iconWrap, textNode);
    button.append(beam, face);
    button.addEventListener("click", onPillClick);
    button.addEventListener("dblclick", onPillDoubleClick);
    button.addEventListener("pointerdown", onPillPointerDown);
    button.addEventListener("pointermove", onPillPointerMove);
    button.addEventListener("pointerup", onPillPointerUp);
    button.addEventListener("pointercancel", onPillPointerUp);
    button.addEventListener("pointerenter", showTooltip);
    button.addEventListener("pointerleave", scheduleHideTooltip);
    button.addEventListener("focus", showTooltip);
    button.addEventListener("blur", scheduleHideTooltip);
    node.appendChild(button);
    pillButton = button;
    pillTextNode = textNode;
    ensureTooltip();
    ensurePopover();
    return node;
  }
  function isInlineMounted() {
    return Boolean(rootNode && rootNode.dataset.stlInline === "true");
  }
  function onPillDoubleClick(event) {
    event.stopPropagation();
    if (isInlineMounted()) return;
    const stored = readStoredConfig();
    if (stored?.lockPosition) return;
    resetPillPosition();
  }
  function onPillPointerDown(event) {
    if (event.button !== 0 || !rootNode || !pillButton) return;
    if (isInlineMounted()) return;
    const stored = readStoredConfig();
    if (stored?.lockPosition) return;
    const rect = rootNode.getBoundingClientRect();
    dragActive = true;
    dragMoved = false;
    dragPointerId = event.pointerId;
    dragStartX = event.clientX;
    dragStartY = event.clientY;
    dragOriginLeft = rect.left;
    dragOriginTop = rect.top;
    try {
      pillButton.setPointerCapture(event.pointerId);
    } catch {
    }
  }
  function onPillPointerMove(event) {
    if (!dragActive || event.pointerId !== dragPointerId || !rootNode || !pillButton) return;
    const dx = event.clientX - dragStartX;
    const dy = event.clientY - dragStartY;
    if (!dragMoved && Math.hypot(dx, dy) < 5) return;
    if (!dragMoved) {
      dragMoved = true;
      pillButton.classList.add("is-dragging");
      hideTooltip();
      if (popoverOpen) closePopover(false);
    }
    applyPillPosition({
      x: dragOriginLeft + dx,
      y: dragOriginTop + dy
    });
  }
  function onPillPointerUp(event) {
    if (!dragActive || event.pointerId !== dragPointerId) return;
    dragActive = false;
    if (pillButton) {
      pillButton.classList.remove("is-dragging");
      try {
        if (pillButton.hasPointerCapture(event.pointerId)) {
          pillButton.releasePointerCapture(event.pointerId);
        }
      } catch {
      }
    }
    if (dragMoved && rootNode) {
      const rect = rootNode.getBoundingClientRect();
      savePosition({ x: rect.left, y: rect.top });
      suppressNextClick = true;
      window.setTimeout(() => {
        suppressNextClick = false;
      }, 0);
    }
    dragMoved = false;
  }
  function onPillClick(event) {
    event.stopPropagation();
    if (suppressNextClick) {
      suppressNextClick = false;
      return;
    }
    if (popoverOpen) closePopover();
    else openPopover();
  }
  function queueAttach() {
    if (attachQueued || disposed) return;
    attachQueued = true;
    window.setTimeout(() => {
      attachQueued = false;
      ensureMounted();
    }, 16);
  }
  function ensureMounted() {
    if (disposed) return;
    const bodyHost = document.body || document.documentElement;
    if (!bodyHost) return;
    const existing = document.querySelectorAll("#" + ROOT_ID);
    for (const node of Array.from(existing)) {
      if (rootNode && node === rootNode) continue;
      if (node.parentNode) node.parentNode.removeChild(node);
    }
    if (!rootNode) rootNode = createRoot();
    const tabsHost = document.querySelector(WORKSPACE_TABS_SELECTOR);
    const inlineHost = tabsHost && tabsHost.querySelector(".project-tabs-bar") ? tabsHost : null;
    const wasInline = rootNode.dataset.stlInline === "true";
    const inlineNow = Boolean(inlineHost);
    const expectedParent = inlineHost ?? bodyHost;
    if (rootNode.isConnected && wasInline === inlineNow && rootNode.parentElement === expectedParent) {
      return;
    }
    if (inlineHost) {
      rootNode.dataset.stlInline = "true";
      inlineHost.dataset.stlHost = "true";
      if (rootNode.parentElement !== inlineHost) inlineHost.appendChild(rootNode);
      rootNode.style.left = "";
      rootNode.style.top = "";
      rootNode.style.transform = "";
      renderPill();
      return;
    }
    if (wasInline) {
      delete rootNode.dataset.stlInline;
      rootNode.style.left = "";
      rootNode.style.top = "";
      rootNode.style.transform = "";
    }
    for (const host of Array.from(
      document.querySelectorAll(".top-bar-main-tabs[data-stl-host]")
    )) {
      delete host.dataset.stlHost;
    }
    if (rootNode.parentElement !== bodyHost) bodyHost.appendChild(rootNode);
    applyPillPosition(loadPosition());
    renderPill();
  }
  function repositionPopover() {
    if (!popoverNode || !pillButton || !popoverOpen) return;
    popoverNode.style.visibility = "hidden";
    positionFloating(
      popoverNode,
      pillButton.getBoundingClientRect(),
      popoverNode.offsetWidth,
      popoverNode.offsetHeight
    );
    popoverNode.style.visibility = "";
  }
  function focusFirst(container) {
    const target = container.querySelector("button, input, select, a[href]");
    if (!target) return;
    try {
      target.focus();
    } catch {
      return;
    }
  }
  function openPopover() {
    if (!popoverNode || !pillButton || disposed) return;
    view = "menu";
    popoverNode.hidden = false;
    popoverOpen = true;
    pillButton.setAttribute("aria-expanded", "true");
    hideTooltip();
    renderPopover();
    repositionPopover();
    focusFirst(popoverNode);
  }
  function closePopover(restoreFocus = true) {
    if (!popoverNode || !popoverOpen) return;
    popoverOpen = false;
    view = "menu";
    noticeNode = null;
    popoverNode.hidden = true;
    if (pillButton) {
      pillButton.setAttribute("aria-expanded", "false");
      if (restoreFocus) {
        try {
          pillButton.focus();
        } catch {
          return;
        }
      }
    }
  }
  function menuButton(label, handler) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "stl-menu-item";
    button.textContent = label;
    button.addEventListener("click", handler);
    return button;
  }
  function renderPopover() {
    if (!popoverNode) return;
    noticeNode = null;
    syncProgressBox = null;
    syncProgressBar = null;
    syncProgressPctNode = null;
    popoverNode.replaceChildren();
    if (view === "settings") renderSettings(popoverNode);
    else if (view === "bind") renderBind(popoverNode);
    else renderMenu(popoverNode);
  }
  function createMetric(label, value, sub, title) {
    const metric = document.createElement("div");
    metric.className = "stl-metric";
    const labelNode = document.createElement("span");
    labelNode.className = "stl-metric-label";
    labelNode.textContent = label;
    const valueNode = document.createElement("span");
    valueNode.className = "stl-metric-value";
    valueNode.textContent = value;
    if (title) valueNode.title = title;
    const subNode = document.createElement("span");
    subNode.className = "stl-metric-sub";
    subNode.textContent = sub;
    if (sub) subNode.title = sub;
    metric.append(labelNode, valueNode, subNode);
    return metric;
  }
  function renderStatusCard(container) {
    const config = readStoredConfig() ?? loadConfig();
    const rank = loadRank();
    const card = document.createElement("div");
    card.className = "stl-card";
    const head = document.createElement("div");
    head.className = "stl-card-head";
    const title = document.createElement("span");
    title.className = "stl-card-title";
    title.appendChild(createTrophyIcon(14));
    const titleText = document.createElement("span");
    titleText.textContent = "\u5F53\u524D\u6392\u540D";
    title.appendChild(titleText);
    head.appendChild(title);
    if (rank && rank.rank >= 1) {
      const badge = document.createElement("span");
      badge.className = "stl-badge";
      badge.textContent = "\u7B2C " + rank.rank + " \u540D";
      head.appendChild(badge);
    }
    card.appendChild(head);
    if (rank && rank.rank >= 1) {
      const metrics = document.createElement("div");
      metrics.className = "stl-metrics";
      metrics.appendChild(
        createMetric("\u6211\u7684 Tokens", formatTokens(rank.myTokens), formatExact(rank.myTokens))
      );
      const isFirst = rank.rank === 1;
      let gapValue = "\u2014";
      if (isFirst) {
        gapValue = rank.nextUser ? formatGap(rank.nextUser.leadTokens ?? 0) : "\u2014";
      } else {
        gapValue = rank.prevUser ? formatGap(rank.prevUser.gapTokens ?? 0) : "\u2014";
      }
      metrics.appendChild(createMetric(isFirst ? "\u9886\u5148" : "\u8DDD\u4E0A\u4E00\u540D", gapValue, rangeLabel(rank.range)));
      const prevName = isFirst ? "\u6682\u65E0\uFF08\u7B2C\u4E00\u540D\uFF09" : rank.prevUser ? rank.prevUser.displayName : "\u2014";
      const prevSub = !isFirst && rank.prevUser ? formatTokens(rank.prevUser.tokens) : "";
      metrics.appendChild(createMetric("\u4E0A\u4E00\u540D", prevName, prevSub, prevName));
      metrics.appendChild(
        createMetric(
          "\u4E0A\u6B21\u540C\u6B65",
          formatDateTime(rank.updatedAt) || "\u4ECE\u672A\u540C\u6B65",
          rank.totalUsers > 0 ? "\u5171 " + rank.totalUsers + " \u4EBA" : ""
        )
      );
      card.appendChild(metrics);
      if (rank.rank > 1 && rank.prevUser && rank.prevUser.tokens > 0) {
        const pct = Math.min(99, Math.max(4, Math.round(rank.myTokens / rank.prevUser.tokens * 100)));
        const progress = document.createElement("div");
        progress.className = "stl-progress";
        progress.title = "\u8FFD\u8D76\u8FDB\u5EA6 " + pct + "%";
        const bar = document.createElement("div");
        bar.className = "stl-progress-bar";
        bar.style.width = pct + "%";
        progress.appendChild(bar);
        card.appendChild(progress);
      }
      if (rank.lastError) {
        const error = document.createElement("p");
        error.className = "stl-status is-error";
        error.textContent = "\u540C\u6B65\u5931\u8D25\uFF1A" + rank.lastError;
        card.appendChild(error);
      }
    } else {
      const empty = document.createElement("p");
      empty.className = "stl-status";
      empty.textContent = "\u5C1A\u672A\u540C\u6B65\u3002\u586B\u5199\u6635\u79F0\u4E0E\u670D\u52A1\u7AEF\u5730\u5740\u540E\u4FDD\u5B58\uFF0C\u518D\u70B9\u300C\u7ACB\u5373\u540C\u6B65\u300D\u3002";
      card.appendChild(empty);
    }
    if (!config.clientId) {
      const hint = document.createElement("p");
      hint.className = "stl-status is-warn";
      hint.textContent = "\u5C1A\u672A\u914D\u7F6E\u6392\u884C\u699C\u670D\u52A1\uFF0C\u6253\u5F00\u8BBE\u7F6E\u586B\u5199\u6635\u79F0\u4E0E\u670D\u52A1\u7AEF\u5730\u5740\u3002";
      card.appendChild(hint);
    }
    const meta = document.createElement("div");
    meta.className = "stl-meta";
    const nick = document.createElement("span");
    nick.textContent = config.displayName;
    nick.title = config.displayName;
    const range = document.createElement("span");
    range.textContent = rangeLabel(config.range);
    const server = document.createElement("span");
    server.textContent = config.serverUrl;
    server.title = config.serverUrl;
    meta.append(nick, range, server);
    card.appendChild(meta);
    container.appendChild(card);
  }
  function renderOnboarding(container) {
    const title = document.createElement("div");
    title.className = "stl-popover-title";
    title.textContent = "\u5F00\u59CB\u4F7F\u7528 Token \u6392\u884C\u699C";
    container.appendChild(title);
    const hint = document.createElement("p");
    hint.className = "stl-hint";
    hint.textContent = "\u9996\u6B21\u4F7F\u7528\u8BF7\u9009\u62E9\uFF1A\u65B0\u5EFA\u4E00\u4E2A\u8D26\u53F7\uFF0C\u6216\u7C98\u8D34\u53E6\u4E00\u53F0\u7535\u8111\u7684\u8D26\u53F7\u5BC6\u94A5\u7ED1\u5B9A\u540C\u4E00\u8D26\u53F7\u3002\u591A\u53F0\u7535\u8111\u7ED1\u5B9A\u540C\u4E00\u8D26\u53F7\u540E\u7528\u91CF\u81EA\u52A8\u53E0\u52A0\u3002";
    container.appendChild(hint);
    const menu = document.createElement("div");
    menu.className = "stl-menu";
    menu.appendChild(menuButton("\u65B0\u5EFA\u8D26\u53F7", createAccount));
    menu.appendChild(
      menuButton("\u7ED1\u5B9A\u5DF2\u6709\u8D26\u53F7", () => {
        view = "bind";
        renderPopover();
        repositionPopover();
        if (popoverNode) focusFirst(popoverNode);
      })
    );
    container.appendChild(menu);
    const privacy = document.createElement("p");
    privacy.className = "stl-privacy";
    privacy.textContent = "\u9690\u79C1\uFF1A\u53EA\u4E0A\u62A5\u6309\u65E5\u671F\u4E0E\u6A21\u578B\u6C47\u603B\u7684 token \u6570\u503C\u3001\u8BF7\u6C42\u6570\u3001\u9519\u8BEF\u6570\u4E0E\u6635\u79F0\uFF1B\u4E0D\u4E0A\u4F20\u5BF9\u8BDD\u5185\u5BB9\u3001Prompt\u3001API Key\u3001Base URL \u6216\u9879\u76EE\u8DEF\u5F84\u3002";
    container.appendChild(privacy);
  }
  function renderBind(container) {
    const title = document.createElement("div");
    title.className = "stl-popover-title";
    title.textContent = "\u7ED1\u5B9A\u5DF2\u6709\u8D26\u53F7";
    container.appendChild(title);
    const hint = document.createElement("p");
    hint.className = "stl-hint";
    hint.textContent = "\u5728\u7B2C\u4E00\u53F0\u7535\u8111\u7684\u63D2\u4EF6\u8BBE\u7F6E\u91CC\u70B9\u300C\u590D\u5236\u8D26\u53F7\u5BC6\u94A5\u300D\uFF0C\u7C98\u8D34\u5230\u4E0B\u9762\u3002\u7ED1\u5B9A\u540E\u672C\u673A\u4F5C\u4E3A\u540C\u4E00\u8D26\u53F7\u7684\u65B0\u8BBE\u5907\uFF0C\u7528\u91CF\u81EA\u52A8\u53E0\u52A0\u3002";
    container.appendChild(hint);
    const input = document.createElement("input");
    input.className = "stl-input";
    input.type = "text";
    input.placeholder = "snow-lb:v1:...";
    input.autocomplete = "off";
    input.spellcheck = false;
    const error = document.createElement("p");
    error.className = "stl-status is-error";
    error.hidden = true;
    const submit = document.createElement("button");
    submit.type = "button";
    submit.className = "stl-btn stl-btn-primary";
    submit.textContent = "\u7ED1\u5B9A";
    submit.addEventListener("click", () => {
      const parsed = decodeAccountKey(input.value.trim());
      if (!parsed) {
        error.textContent = "\u8D26\u53F7\u5BC6\u94A5\u65E0\u6548\uFF0C\u8BF7\u68C0\u67E5\u662F\u5426\u5B8C\u6574\u590D\u5236";
        error.hidden = false;
        return;
      }
      bindAccount(parsed);
    });
    const back = document.createElement("button");
    back.type = "button";
    back.className = "stl-btn";
    back.textContent = "\u8FD4\u56DE";
    back.addEventListener("click", () => {
      view = "menu";
      renderPopover();
      repositionPopover();
      if (popoverNode) focusFirst(popoverNode);
    });
    const actions = document.createElement("div");
    actions.className = "stl-actions";
    actions.append(submit, back);
    const form = document.createElement("div");
    form.className = "stl-form";
    form.append(field("\u8D26\u53F7\u5BC6\u94A5", input), actions, error);
    container.appendChild(form);
  }
  function bindAccount(parsed) {
    const base = readStoredConfig() ?? loadConfig();
    const previous = base.clientId && base.clientSecret ? base : null;
    const nextConfig = {
      ...base,
      clientId: parsed.clientId,
      clientSecret: parsed.clientSecret,
      deviceId: base.deviceId || generateDeviceId(),
      accountBound: true
    };
    const finish = () => {
      saveConfig(nextConfig);
      clearRank();
      clearHistoryCache();
      dispatchWindow(EVENTS.configChanged);
      setStatus("\u5DF2\u7ED1\u5B9A\u8D26\u53F7\uFF0C\u6B63\u5728\u540C\u6B65\u2026");
      closePopover(false);
      void runSync({ silent: false });
    };
    if (!previous) {
      finish();
      return;
    }
    void retireDevice(previous).then(finish, (error) => {
      setStatus(
        "\u65E7\u8D26\u53F7\u6570\u636E\u6E05\u7406\u5931\u8D25\uFF1A" + (error instanceof Error ? error.message : String(error))
      );
      if (popoverOpen) {
        renderPopover();
        repositionPopover();
      }
    });
  }
  function createAccount() {
    const base = readStoredConfig() ?? loadConfig();
    const identity = generateIdentity();
    saveConfig({
      ...base,
      ...identity,
      deviceId: base.deviceId || generateDeviceId(),
      accountBound: true
    });
    clearRank();
    clearHistoryCache();
    dispatchWindow(EVENTS.configChanged);
    setStatus("\u8D26\u53F7\u5DF2\u521B\u5EFA\uFF0C\u6B63\u5728\u540C\u6B65\u2026");
    closePopover(false);
    void runSync({ silent: false });
  }
  function retireDevice(config) {
    const fetchImpl = pickFetch();
    let request;
    try {
      request = Promise.resolve(
        fetchImpl(config.serverUrl + "/api/v1/usage/retire", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            clientId: config.clientId,
            clientSecret: config.clientSecret,
            deviceId: config.deviceId || "legacy"
          })
        })
      );
    } catch (error) {
      return Promise.reject(error);
    }
    return request.then((response) => readResponse(response)).then(() => void 0);
  }
  function renderMenu(container) {
    const stored = readStoredConfig();
    const configured = Boolean(stored && stored.clientId && stored.clientSecret);
    if (!configured) {
      renderOnboarding(container);
      return;
    }
    renderStatusCard(container);
    const menu = document.createElement("div");
    menu.className = "stl-menu";
    menu.appendChild(menuButton("\u6253\u5F00\u7F51\u9875\u7248\u6392\u884C\u699C", openLeaderboard));
    menu.appendChild(
      menuButton("\u7ACB\u5373\u540C\u6B65\uFF08\u589E\u91CF\uFF09", () => {
        closePopover(false);
        void runSync({ silent: false });
      })
    );
    menu.appendChild(
      menuButton("\u5168\u91CF\u91CD\u540C\u6B65\uFF08\u6E05\u7F13\u5B58\uFF09", () => {
        clearHistoryCache();
        closePopover(false);
        void runSync({ silent: false, forceFull: true });
      })
    );
    menu.appendChild(
      menuButton("\u6253\u5F00\u63D2\u4EF6\u8BBE\u7F6E", () => {
        view = "settings";
        renderPopover();
        repositionPopover();
        if (popoverNode) focusFirst(popoverNode);
      })
    );
    container.appendChild(menu);
    const links = document.createElement("div");
    links.className = "stl-links";
    const config = readValidConfig() ?? loadConfig();
    if (parseHttpUrl(config.serverUrl)) {
      const health = document.createElement("a");
      health.className = "stl-link";
      health.href = config.serverUrl + "/api/v1/health";
      health.target = "_blank";
      health.rel = "noreferrer noopener";
      health.textContent = "\u670D\u52A1\u7AEF\u5065\u5EB7\u68C0\u67E5";
      links.appendChild(health);
    }
    if (links.childNodes.length > 0) container.appendChild(links);
    const status = document.createElement("p");
    status.className = "stl-status";
    if (statusLine) {
      status.textContent = statusLine;
    } else if (rankHasCache()) {
      status.textContent = "\u70B9\u51FB\u300C\u7ACB\u5373\u540C\u6B65\u300D\u5237\u65B0\u6392\u540D";
    } else {
      status.textContent = "\u4E0A\u62A5\u53EA\u5305\u542B\u6309\u65E5\u671F\u4E0E\u6A21\u578B\u6C47\u603B\u7684 Token \u6570\u503C\u4E0E\u6635\u79F0";
    }
    container.appendChild(status);
    const privacy = document.createElement("p");
    privacy.className = "stl-privacy";
    privacy.textContent = "\u9690\u79C1\uFF1A\u53EA\u4E0A\u62A5\u6309\u65E5\u671F\u4E0E\u6A21\u578B\u6C47\u603B\u7684 token \u6570\u503C\u3001\u8BF7\u6C42\u6570\u3001\u9519\u8BEF\u6570\u4E0E\u6635\u79F0\uFF1B\u4E0D\u4E0A\u4F20\u5BF9\u8BDD\u5185\u5BB9\u3001Prompt\u3001API Key\u3001Base URL \u6216\u9879\u76EE\u8DEF\u5F84\u3002";
    container.appendChild(privacy);
  }
  function rankHasCache() {
    const rank = loadRank();
    return Boolean(rank && rank.rank >= 1);
  }
  function resolveHostTheme() {
    try {
      const background = getComputedStyle(document.body).backgroundColor;
      const match = background.match(/\d+(?:\.\d+)?/g);
      if (match && match.length >= 3) {
        const r = Number(match[0]);
        const g = Number(match[1]);
        const b = Number(match[2]);
        const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
        return luminance < 0.5 ? "dark" : "light";
      }
    } catch {
    }
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  function openLeaderboard() {
    const rank = loadRank();
    if (!rank || !rank.leaderboardUrl) {
      setStatus("\u8BF7\u5148\u540C\u6B65\u4E00\u6B21\u4EE5\u83B7\u53D6\u6392\u884C\u699C\u94FE\u63A5");
      renderPopover();
      repositionPopover();
      return;
    }
    if (!parseHttpUrl(rank.leaderboardUrl)) {
      setStatus("\u6392\u884C\u699C\u94FE\u63A5\u65E0\u6548\uFF0C\u8BF7\u68C0\u67E5\u670D\u52A1\u7AEF\u5730\u5740");
      renderPopover();
      repositionPopover();
      return;
    }
    let target = rank.leaderboardUrl;
    try {
      const url = new URL(target);
      url.searchParams.set("theme", resolveHostTheme());
      target = url.toString();
    } catch {
    }
    try {
      window.open(target, "_blank", "noopener,noreferrer");
    } catch {
      window.open(target, "_blank");
    }
    closePopover(false);
  }
  function field(labelText, control) {
    const label = document.createElement("label");
    label.className = "stl-field";
    const span = document.createElement("span");
    span.className = "stl-label";
    span.textContent = labelText;
    label.append(span, control);
    return label;
  }
  function makeSwitchRow(labelText, checked) {
    const row = document.createElement("label");
    row.className = "stl-switch";
    const text = document.createElement("span");
    text.textContent = labelText;
    const input = document.createElement("input");
    input.type = "checkbox";
    input.className = "stl-switch-input";
    input.checked = checked;
    const track = document.createElement("span");
    track.className = "stl-switch-track";
    track.setAttribute("aria-hidden", "true");
    const thumb = document.createElement("span");
    thumb.className = "stl-switch-thumb";
    track.appendChild(thumb);
    row.append(text, input, track);
    return { row, input };
  }
  function renderSettings(container) {
    const config = readValidConfig() ?? loadConfig();
    const head = document.createElement("div");
    head.className = "stl-pop-head";
    const titleGroup = document.createElement("div");
    titleGroup.className = "stl-pop-title-group";
    titleGroup.appendChild(createSnowIcon(18));
    const titleText = document.createElement("span");
    titleText.className = "stl-pop-title-text";
    titleText.textContent = "\u6392\u884C\u699C\u8BBE\u7F6E";
    const verBadge = document.createElement("span");
    verBadge.className = "stl-ver-badge";
    verBadge.textContent = "v1.5.0";
    titleGroup.append(titleText, verBadge);
    const headActions = document.createElement("div");
    headActions.className = "stl-head-actions";
    const backIconBtn = document.createElement("button");
    backIconBtn.type = "button";
    backIconBtn.className = "stl-icon-btn";
    backIconBtn.title = "\u8FD4\u56DE";
    backIconBtn.setAttribute("aria-label", "\u8FD4\u56DE\u4E3B\u83DC\u5355");
    backIconBtn.appendChild(createNavIcon("back"));
    backIconBtn.addEventListener("click", () => {
      view = "menu";
      renderPopover();
      repositionPopover();
      if (popoverNode) focusFirst(popoverNode);
    });
    const closeIconBtn = document.createElement("button");
    closeIconBtn.type = "button";
    closeIconBtn.className = "stl-icon-btn";
    closeIconBtn.title = "\u5173\u95ED";
    closeIconBtn.setAttribute("aria-label", "\u5173\u95ED\u8BBE\u7F6E\u9762\u677F");
    closeIconBtn.appendChild(createNavIcon("close"));
    closeIconBtn.addEventListener("click", () => closePopover());
    headActions.append(backIconBtn, closeIconBtn);
    head.append(titleGroup, headActions);
    container.appendChild(head);
    const form = document.createElement("div");
    form.className = "stl-form";
    const baseSection = document.createElement("div");
    baseSection.className = "stl-section";
    const baseTitle = document.createElement("div");
    baseTitle.className = "stl-section-title";
    baseTitle.textContent = "\u57FA\u7840\u914D\u7F6E";
    const nickWrap = document.createElement("label");
    nickWrap.className = "stl-field";
    const nickHead = document.createElement("div");
    nickHead.className = "stl-field-head";
    const nickLabel = document.createElement("span");
    nickLabel.className = "stl-label";
    nickLabel.textContent = "\u6635\u79F0";
    const counter = document.createElement("span");
    counter.className = "stl-hint";
    const nickname = document.createElement("input");
    nickname.className = "stl-input";
    nickname.type = "text";
    nickname.maxLength = 32;
    nickname.value = config.displayName;
    const updateCounter = () => {
      counter.textContent = Array.from(nickname.value.trim()).length + "/32";
    };
    updateCounter();
    nickname.addEventListener("input", updateCounter);
    nickHead.append(nickLabel, counter);
    nickWrap.append(nickHead, nickname);
    const grid2 = document.createElement("div");
    grid2.className = "stl-grid-2";
    const rangeSelect = document.createElement("select");
    rangeSelect.className = "stl-select";
    for (const option of RANGES) {
      const element = document.createElement("option");
      element.value = option.value;
      element.textContent = option.label;
      if (option.value === config.range) element.selected = true;
      rangeSelect.appendChild(element);
    }
    const interval = document.createElement("input");
    interval.className = "stl-input";
    interval.type = "number";
    interval.min = "5";
    interval.max = "60";
    interval.step = "1";
    interval.value = String(config.intervalMinutes);
    grid2.append(field("\u5C55\u793A\u53E3\u5F84", rangeSelect), field("\u540C\u6B65\u95F4\u9694 (\u5206\u949F)", interval));
    const server = document.createElement("div");
    server.className = "stl-input stl-clientid";
    server.style.display = "flex";
    server.style.alignItems = "center";
    server.textContent = DEFAULT_SERVER_URL;
    server.title = DEFAULT_SERVER_URL;
    baseSection.append(baseTitle, nickWrap, grid2, field("\u670D\u52A1\u7AEF\uFF08\u56FA\u5B9A\u53EA\u8BFB\uFF09", server));
    const fxSection = document.createElement("div");
    fxSection.className = "stl-section";
    const fxTitle = document.createElement("div");
    fxTitle.className = "stl-section-title";
    fxTitle.textContent = "\u5916\u89C2\u4E0E\u4EA4\u4E92";
    const autoSwitch = makeSwitchRow("\u81EA\u52A8\u5B9A\u65F6\u540C\u6B65", config.autoSync);
    const lockSwitch = makeSwitchRow("\u9501\u5B9A\u5FBD\u6807\u4F4D\u7F6E\uFF08\u7981\u6B62\u62D6\u52A8\uFF09", Boolean(config.lockPosition));
    const fxSwitch = makeSwitchRow("\u80F6\u56CA\u6D41\u5149\u52A8\u6548", config.enableEffects !== false);
    const posRow = document.createElement("div");
    posRow.className = "stl-field-head";
    const posHint = document.createElement("span");
    posHint.className = "stl-hint";
    posHint.textContent = "\u6309\u4F4F\u80F6\u56CA\u62D6\u52A8 \xB7 \u53CC\u51FB\u590D\u4F4D";
    const resetPosButton = document.createElement("button");
    resetPosButton.type = "button";
    resetPosButton.className = "stl-btn";
    resetPosButton.style.height = "24px";
    resetPosButton.style.fontSize = "11px";
    resetPosButton.textContent = "\u91CD\u7F6E\u4F4D\u7F6E";
    resetPosButton.addEventListener("click", () => resetPillPosition());
    posRow.append(posHint, resetPosButton);
    fxSection.append(fxTitle, autoSwitch.row, lockSwitch.row, fxSwitch.row, posRow);
    const errorLine = document.createElement("p");
    errorLine.className = "stl-status is-error";
    errorLine.hidden = true;
    const syncBox = document.createElement("div");
    syncBox.className = "stl-sync-box";
    syncBox.hidden = !syncing && !statusLine;
    const syncHead = document.createElement("div");
    syncHead.className = "stl-sync-head";
    const noticeLine = document.createElement("span");
    noticeLine.textContent = statusLine;
    noticeNode = noticeLine;
    const pctNode = document.createElement("span");
    pctNode.textContent = syncing ? syncProgressPct + "%" : "";
    syncProgressPctNode = pctNode;
    syncHead.append(noticeLine, pctNode);
    const syncProg = document.createElement("div");
    syncProg.className = "stl-progress";
    const syncBar = document.createElement("div");
    syncBar.className = "stl-progress-bar";
    syncBar.style.width = (syncing ? Math.max(6, syncProgressPct) : 100) + "%";
    syncProg.appendChild(syncBar);
    syncBox.append(syncHead, syncProg);
    syncProgressBox = syncBox;
    syncProgressBar = syncBar;
    const saveButton = document.createElement("button");
    saveButton.type = "button";
    saveButton.className = "stl-btn stl-btn-primary";
    saveButton.textContent = "\u4FDD\u5B58\u914D\u7F6E";
    saveButton.addEventListener("click", () => {
      const parsedInterval = Number(interval.value);
      const identity = config.clientId && config.clientSecret ? { clientId: config.clientId, clientSecret: config.clientSecret } : generateIdentity();
      const candidate = {
        ...config,
        ...identity,
        displayName: nickname.value,
        range: rangeSelect.value,
        autoSync: autoSwitch.input.checked,
        lockPosition: lockSwitch.input.checked,
        enableEffects: fxSwitch.input.checked,
        intervalMinutes: interval.value.trim() !== "" && Number.isFinite(parsedInterval) ? clampInterval(parsedInterval) : config.intervalMinutes
      };
      const result = validateConfig(candidate);
      if (!result.ok) {
        errorLine.textContent = result.errors.displayName || result.errors.serverUrl || result.errors.intervalMinutes || "\u8BF7\u68C0\u67E5\u8F93\u5165";
        errorLine.hidden = false;
        return;
      }
      saveConfig(result.config);
      setStatus("\u914D\u7F6E\u5DF2\u4FDD\u5B58", 100);
      dispatchWindow(EVENTS.configChanged);
      renderPill();
      errorLine.hidden = true;
      renderPopover();
      repositionPopover();
    });
    const syncNowBtn = document.createElement("button");
    syncNowBtn.type = "button";
    syncNowBtn.className = "stl-btn";
    syncNowBtn.textContent = syncing ? "\u540C\u6B65\u4E2D\u2026" : "\u7ACB\u5373\u540C\u6B65";
    syncNowBtn.disabled = syncing;
    syncNowBtn.addEventListener("click", () => {
      void runSync({ silent: false });
    });
    const actionsBar = document.createElement("div");
    actionsBar.className = "stl-actions-bar";
    actionsBar.append(saveButton, syncNowBtn);
    const accountKey = config.clientId && config.clientSecret ? encodeAccountKey(config.clientId, config.clientSecret) : "";
    const details = document.createElement("details");
    details.className = "stl-collapse";
    const summary = document.createElement("summary");
    const summaryTitle = document.createElement("span");
    summaryTitle.textContent = "\u8D26\u53F7\u4E0E\u591A\u8BBE\u5907\u8EAB\u4EFD";
    const quickKeyBtn = document.createElement("button");
    quickKeyBtn.type = "button";
    quickKeyBtn.className = "stl-btn";
    quickKeyBtn.style.height = "22px";
    quickKeyBtn.style.fontSize = "11px";
    quickKeyBtn.textContent = "\u590D\u5236\u8D26\u53F7\u5BC6\u94A5";
    quickKeyBtn.disabled = !accountKey;
    quickKeyBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!accountKey) return;
      const done = () => {
        quickKeyBtn.textContent = "\u5DF2\u590D\u5236";
        setStatus("\u8D26\u53F7\u5BC6\u94A5\u5DF2\u590D\u5236\uFF0C\u53EF\u5728\u5176\u4ED6\u8BBE\u5907\u7ED1\u5B9A");
      };
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
          navigator.clipboard.writeText(accountKey).then(done, () => setStatus("\u590D\u5236\u5931\u8D25"));
        }
      } catch {
        setStatus("\u590D\u5236\u5931\u8D25");
      }
    });
    summary.append(summaryTitle, quickKeyBtn);
    const collapseBody = document.createElement("div");
    collapseBody.className = "stl-collapse-body";
    const clientIdInput = document.createElement("input");
    clientIdInput.className = "stl-input stl-clientid";
    clientIdInput.type = "text";
    clientIdInput.readOnly = true;
    clientIdInput.value = config.clientId || "\u5C1A\u672A\u751F\u6210";
    clientIdInput.addEventListener("focus", () => {
      if (config.clientId) clientIdInput.select();
    });
    const copyButton = document.createElement("button");
    copyButton.type = "button";
    copyButton.className = "stl-btn";
    copyButton.textContent = "\u590D\u5236";
    copyButton.disabled = !config.clientId;
    copyButton.addEventListener("click", () => {
      if (!config.clientId) return;
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
          navigator.clipboard.writeText(config.clientId).then(
            () => {
              copyButton.textContent = "\u5DF2\u590D\u5236";
              setStatus("\u5BA2\u6237\u7AEF ID \u5DF2\u590D\u5236");
            },
            () => setStatus("\u590D\u5236\u5931\u8D25")
          );
        }
      } catch {
        setStatus("\u590D\u5236\u5931\u8D25");
      }
    });
    const identityRow = document.createElement("div");
    identityRow.className = "stl-inline-row";
    identityRow.append(clientIdInput, copyButton);
    const deviceInput = document.createElement("input");
    deviceInput.className = "stl-input stl-clientid";
    deviceInput.type = "text";
    deviceInput.readOnly = true;
    deviceInput.value = config.deviceId || "\u5C1A\u672A\u751F\u6210";
    const identityHint = document.createElement("span");
    identityHint.className = "stl-hint";
    identityHint.textContent = "\u591A\u53F0\u7535\u8111\u7ED1\u5B9A\u540C\u4E00\u8D26\u53F7\u5BC6\u94A5\u540E\u7528\u91CF\u81EA\u52A8\u53E0\u52A0\u3002";
    collapseBody.append(field("\u5BA2\u6237\u7AEF ID", identityRow), field("\u8BBE\u5907 ID", deviceInput), identityHint);
    details.append(summary, collapseBody);
    form.append(baseSection, fxSection, actionsBar, errorLine, syncBox, details);
    container.appendChild(form);
  }
  function onDocumentPointerDown(event) {
    if (!popoverOpen || !popoverNode || !pillButton) return;
    const target = event.target;
    if (target && (popoverNode.contains(target) || pillButton.contains(target))) return;
    closePopover(false);
  }
  function onDocumentKeyDown(event) {
    if (event.key !== "Escape") return;
    if (popoverOpen) {
      event.stopPropagation();
      closePopover();
      return;
    }
    hideTooltip();
  }
  async function getAllUsageRecords(cutoffDate) {
    const metadata = snow.metadata;
    if (!metadata) throw new Error("usage \u5143\u6570\u636E\u4E0D\u53EF\u7528");
    let stoppedEarly = false;
    return readAllUsageRecords(
      async (offset, limit) => {
        if (stoppedEarly) return { items: [] };
        const result = await metadata.get(["usage"], {
          params: { limit, offset }
        });
        const payload = isPlainObject(result) ? result : {};
        const denied = payload.denied;
        if (Array.isArray(denied) && denied.indexOf("usage") >= 0) {
          throw new Error("usage \u6570\u636E\u57DF\u672A\u6388\u6743");
        }
        const domains = isPlainObject(payload.domains) ? payload.domains : {};
        const usage = isPlainObject(domains.usage) ? domains.usage : null;
        if (!usage) throw new Error("usage \u6570\u636E\u4E0D\u53EF\u7528");
        const recordsObj = isPlainObject(usage.records) ? usage.records : null;
        if (!recordsObj) throw new Error("usage.records \u4E0D\u53EF\u7528");
        const rawItems = recordsObj && Array.isArray(recordsObj.items) ? recordsObj.items : [];
        const total = recordsObj && typeof recordsObj.total === "number" ? recordsObj.total : void 0;
        if (!cutoffDate || rawItems.length === 0) {
          return { items: rawItems, total };
        }
        const filtered = [];
        for (const item of rawItems) {
          const createdAt = typeof item?.createdAt === "string" ? item.createdAt.slice(0, 10) : "";
          if (createdAt && createdAt < cutoffDate) {
            stoppedEarly = true;
            break;
          }
          filtered.push(item);
        }
        if (stoppedEarly) {
          return { items: filtered, total: offset + filtered.length };
        }
        return { items: filtered, total };
      },
      {
        pageSize: 2e3,
        max: 5e5,
        sleep: () => new Promise((r) => setTimeout(r, 5)),
        onProgress: (loaded, total) => {
          if (cutoffDate) {
            setStatus(`\u6B63\u5728\u589E\u91CF\u540C\u6B65\u6700\u65B0\u8BB0\u5F55 (${formatExact(loaded)} \u6761)\u2026`, 45);
          } else if (total > 0) {
            const pct = Math.min(95, Math.round(loaded / total * 100));
            setStatus(`\u6B63\u5728\u8BFB\u53D6\u6A21\u578B\u5386\u53F2 (${formatExact(loaded)} / ${formatExact(total)})`, pct);
          } else if (loaded > 0) {
            setStatus(`\u6B63\u5728\u8BFB\u53D6\u6A21\u578B\u5386\u53F2 (${formatExact(loaded)} \u6761)\u2026`, 35);
          }
        }
      }
    );
  }
  function getUsageBreakdown() {
    const metadata = snow.metadata;
    if (!metadata) return Promise.reject(new Error("usage \u5143\u6570\u636E\u4E0D\u53EF\u7528"));
    const until = todayString() + " 23:59:59";
    return metadata.get(["usage"], {
      params: {
        since: "1970-01-01 00:00:00",
        until,
        limit: 1,
        offset: 0
      }
    }).then((result) => {
      const payload = isPlainObject(result) ? result : {};
      const denied = payload.denied;
      if (Array.isArray(denied) && denied.indexOf("usage") >= 0) {
        throw new Error("usage \u6570\u636E\u57DF\u672A\u6388\u6743");
      }
      const domains = isPlainObject(payload.domains) ? payload.domains : {};
      const usage = isPlainObject(domains.usage) ? domains.usage : null;
      const daily = usage && Array.isArray(usage.daily) ? usage.daily : [];
      const models = usage && Array.isArray(usage.models) ? usage.models : [];
      return { daily, models };
    });
  }
  function hourKeyFromMs(ms) {
    const date = new Date(ms);
    const hh = String(date.getHours()).padStart(2, "0");
    return todayString(date) + " " + hh;
  }
  async function getRecentHourlyBuckets() {
    const metadata = snow.metadata;
    if (!metadata) return [];
    const cutoffHour = hourKeyFromMs(Date.now() - 48 * 36e5);
    let stopped = false;
    const records = await readAllUsageRecords(
      async (offset, limit) => {
        if (stopped) return { items: [] };
        const result = await metadata.get(["usage"], {
          params: { limit, offset }
        });
        const payload = isPlainObject(result) ? result : {};
        const denied = payload.denied;
        if (Array.isArray(denied) && denied.indexOf("usage") >= 0) {
          throw new Error("usage \u6570\u636E\u57DF\u672A\u6388\u6743");
        }
        const domains = isPlainObject(payload.domains) ? payload.domains : {};
        const usage = isPlainObject(domains.usage) ? domains.usage : null;
        if (!usage) throw new Error("usage \u6570\u636E\u4E0D\u53EF\u7528");
        const recordsObj = isPlainObject(usage.records) ? usage.records : null;
        if (!recordsObj) throw new Error("usage.records \u4E0D\u53EF\u7528");
        const rawItems = Array.isArray(recordsObj.items) ? recordsObj.items : [];
        const total = typeof recordsObj.total === "number" ? recordsObj.total : void 0;
        const filtered = [];
        for (const item of rawItems) {
          const createdAt = typeof item?.createdAt === "string" ? item.createdAt.trim().replace("T", " ") : "";
          const hour = createdAt.slice(0, 13);
          if (/^\d{4}-\d{2}-\d{2} \d{2}$/.test(hour) && hour < cutoffHour) {
            stopped = true;
            break;
          }
          filtered.push(item);
        }
        if (stopped) {
          return { items: filtered, total: offset + filtered.length };
        }
        return { items: filtered, total };
      },
      {
        pageSize: 2e3,
        max: 12e3,
        sleep: () => new Promise((resolve) => setTimeout(resolve, 5))
      }
    );
    return aggregateHourlyRecords(records);
  }
  function pickFetch() {
    if (typeof fetch === "function") {
      return (url, init) => fetch(url, init);
    }
    const snowFetch = snow.fetch;
    if (typeof snowFetch === "function") {
      return (url, init) => snowFetch.call(snow, url, init);
    }
    throw new Error("\u5F53\u524D\u73AF\u5883\u4E0D\u652F\u6301\u7F51\u7EDC\u8BF7\u6C42");
  }
  async function performFetch(fetchImpl, url, init, controller) {
    try {
      return await fetchImpl(url, init);
    } catch (error) {
      const name = isPlainObject(error) ? String(error.name ?? "") : "";
      const message = error instanceof Error ? error.message : String(error);
      if (name === "AbortError") throw error;
      if (controller && init.signal && /signal|abortcontroller|unsupported/i.test(message)) {
        const retryInit = { ...init };
        delete retryInit.signal;
        return fetchImpl(url, retryInit);
      }
      throw error;
    }
  }
  async function readResponse(response) {
    if (!isPlainObject(response)) throw new Error("\u7F51\u7EDC\u8BF7\u6C42\u5931\u8D25");
    const status = typeof response.status === "number" ? response.status : 0;
    const ok = typeof response.ok === "boolean" ? response.ok : status >= 200 && status < 300;
    let text = "";
    if (typeof response.text === "function") {
      try {
        text = String(await response.text());
      } catch {
        text = "";
      }
    }
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }
    if (!ok) {
      const message = isPlainObject(data) && typeof data.message === "string" ? data.message : status ? "HTTP " + status : "\u7F51\u7EDC\u8BF7\u6C42\u5931\u8D25";
      throw new Error(message);
    }
    if (!isPlainObject(data)) throw new Error("\u670D\u52A1\u7AEF\u54CD\u5E94\u4E0D\u662F\u5408\u6CD5 JSON");
    return data;
  }
  async function postReport(config, batch, replaceDevice = false, fullSync = false, hourly) {
    const payload = buildBatchPayload(batch, config.range, {
      clientId: config.clientId,
      clientSecret: config.clientSecret,
      deviceId: config.deviceId,
      replaceDevice,
      fullSync,
      displayName: config.displayName,
      hourly
    });
    const url = config.serverUrl + "/api/v1/usage/report";
    const fetchImpl = pickFetch();
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const init = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    };
    if (controller) init.signal = controller.signal;
    const request = performFetch(fetchImpl, url, init, controller);
    request.catch(() => void 0);
    let timer = null;
    const timeout = new Promise((_, reject) => {
      timer = window.setTimeout(() => {
        try {
          if (controller) controller.abort();
        } catch {
          timer = null;
        }
        reject(new Error("\u8BF7\u6C42\u8D85\u65F6\uFF0830 \u79D2\uFF09"));
      }, SYNC_TIMEOUT_MS);
    });
    let response;
    try {
      response = await Promise.race([request, timeout]);
    } finally {
      if (timer !== null) window.clearTimeout(timer);
    }
    return readResponse(response);
  }
  async function postAllBatches(config, aggregated, replaceDevice = false, fullSync = false, hourly) {
    if (aggregated.length === 0) return postReport(config, [], replaceDevice, fullSync, hourly);
    let last = {};
    for (let index = 0; index < aggregated.length; index += BATCH_SIZE) {
      last = await postReport(
        config,
        aggregated.slice(index, index + BATCH_SIZE),
        replaceDevice && index === 0,
        fullSync,
        index === 0 ? hourly : void 0
      );
    }
    return last;
  }
  async function runSync(options = {}) {
    if (disposed || syncing) return;
    const config = readValidConfig();
    if (!config) {
      setStatus("\u6392\u884C\u699C\u672A\u914D\u7F6E\uFF1A\u8BF7\u5148\u586B\u5199\u6635\u79F0\u4E0E\u670D\u52A1\u7AEF\u5730\u5740");
      renderPill();
      if (popoverOpen && view === "menu") {
        renderPopover();
        repositionPopover();
      }
      return;
    }
    syncing = true;
    pillBusy = !options.silent;
    setStatus("\u6B63\u5728\u8BFB\u53D6\u7528\u91CF\u6C47\u603B\u2026", 10);
    renderPill();
    try {
      let aggregated = [];
      const cache = options.forceFull ? null : loadHistoryCache(config);
      const hasCache = Boolean(cache && cache.records.length > 0 && cache.latestDate);
      let readSucceeded = false;
      let recordCount = 0;
      try {
        if (hasCache && cache) {
          const freshRecords = await getAllUsageRecords(cache.latestDate);
          recordCount = freshRecords.length;
          const freshAgg = aggregateRecords(freshRecords);
          aggregated = mergeAggregatedHistory(cache.records, freshAgg, cache.latestDate);
        } else {
          const records = await getAllUsageRecords();
          recordCount = records.length;
          if (records.length > 0) {
            aggregated = aggregateRecords(records);
          }
        }
        readSucceeded = true;
        if (aggregated.length > 0) {
          const latestDate = aggregated[aggregated.length - 1].date;
          saveHistoryCache({
            clientId: config.clientId,
            deviceId: config.deviceId,
            latestDate,
            totalCount: aggregated.length,
            records: aggregated
          });
        }
      } catch (recordErr) {
        const message = recordErr instanceof Error ? recordErr.message : String(recordErr);
        if (/未授权/.test(message)) throw recordErr;
      }
      const source = resolveUsageSource({ hasCache, readSucceeded, recordCount });
      if (source === "cache" && cache) {
        aggregated = cache.records.slice();
      } else if (source === "daily") {
        const breakdown = await getUsageBreakdown();
        aggregated = buildRecordsFromBreakdown(breakdown.daily, breakdown.models);
        if (aggregated.length > 0) clearHistoryCache();
      }
      const cutoffDate = todayString(Date.now() - 28 * 864e5);
      const staleCache = Boolean(hasCache && cache && cache.latestDate && cache.latestDate < cutoffDate);
      const fullSync = options.forceFull === true || aggregated.length > 0 && (!hasCache || staleCache);
      const reportAggregated = fullSync ? aggregated : aggregated.filter((row) => row.date >= cutoffDate);
      setStatus("\u6B63\u5728\u4E0A\u62A5 " + reportAggregated.length + " \u6761\u6A21\u578B\u6C47\u603B\u8BB0\u5F55\u2026", 92);
      let hourly = [];
      try {
        hourly = await getRecentHourlyBuckets();
      } catch {
        hourly = [];
      }
      const response = await postAllBatches(config, reportAggregated, fullSync, fullSync, hourly);
      const range = isRangeValue(response.range) ? response.range : config.range;
      const rank = normalizeRank({ ...response, range, lastError: "" });
      saveRank(rank);
      setStatus("\u540C\u6B65\u5B8C\u6210", 100);
      triggerPillTick();
      dispatchWindow(EVENTS.rankChanged);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const previous = loadRank();
      saveRank({ ...previous ?? emptyRank(config.range), lastError: message });
      setStatus("\u540C\u6B65\u5931\u8D25\uFF1A" + message);
      dispatchWindow(EVENTS.rankChanged);
    } finally {
      syncing = false;
      pillBusy = false;
      renderPill();
      if (popoverOpen && view === "menu") {
        renderPopover();
        repositionPopover();
      }
    }
  }
  function scheduleAuto(delayMs) {
    if (autoTimer !== null) {
      window.clearTimeout(autoTimer);
      autoTimer = null;
    }
    if (disposed) return;
    const config = readValidConfig();
    if (!config || !config.autoSync) return;
    autoTimer = window.setTimeout(() => {
      void runAutoTick();
    }, delayMs);
  }
  async function runAutoTick() {
    autoTimer = null;
    if (disposed) return;
    const config = readValidConfig();
    if (!config || !config.autoSync) return;
    if (!document.hidden && !syncing) {
      await runSync({ silent: true });
    }
    const latest = readValidConfig();
    if (latest && latest.autoSync) {
      scheduleAuto(clampInterval(latest.intervalMinutes) * 6e4);
    }
  }
  function onConfigChanged() {
    renderPill();
    scheduleAuto(15e3);
  }
  function onRankChanged() {
    renderPill();
    if (popoverOpen && view === "menu") {
      renderPopover();
      repositionPopover();
    }
  }
  function onSyncNowEvent(event) {
    let silent = false;
    try {
      const detail = event.detail;
      if (isPlainObject(detail) && typeof detail.silent === "boolean") {
        silent = detail.silent;
      }
    } catch {
      silent = false;
    }
    void runSync({ silent });
  }
  function onOpenSettingsEvent() {
    if (disposed) return;
    if (!popoverOpen) openPopover();
    view = "settings";
    renderPopover();
    repositionPopover();
    if (popoverNode) focusFirst(popoverNode);
  }
  function registerMenuCommands() {
    if (typeof GM_registerMenuCommand !== "function") return;
    GM_registerMenuCommand("\u7ACB\u5373\u540C\u6B65\u6392\u884C\u699C", () => {
      void runSync({ silent: false });
    });
    GM_registerMenuCommand("\u6253\u5F00\u6392\u884C\u699C\u8BBE\u7F6E", () => {
      onOpenSettingsEvent();
    });
    GM_registerMenuCommand("\u91CD\u7F6E\u5FBD\u6807\u4F4D\u7F6E", () => {
      resetPillPosition();
    });
  }
  var resizeTimer = null;
  function onVisibilityChange() {
    if (document.hidden || disposed) return;
    scheduleAuto(2e3);
  }
  function onWindowResize() {
    if (resizeTimer !== null) window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      resizeTimer = null;
      if (disposed) return;
      ensureMounted();
      if (!isInlineMounted()) {
        const saved = loadPosition();
        if (saved) applyPillPosition(saved);
      }
      renderPill();
      repositionPopover();
    }, 150);
  }
  function cleanup() {
    disposed = true;
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    if (autoTimer !== null) {
      window.clearTimeout(autoTimer);
      autoTimer = null;
    }
    if (tooltipTimer !== null) {
      window.clearTimeout(tooltipTimer);
      tooltipTimer = null;
    }
    if (tickTimer !== null) {
      window.clearTimeout(tickTimer);
      tickTimer = null;
    }
    if (resizeTimer !== null) {
      window.clearTimeout(resizeTimer);
      resizeTimer = null;
    }
    window.removeEventListener("resize", onWindowResize);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    document.removeEventListener("pointerdown", onDocumentPointerDown, true);
    document.removeEventListener("keydown", onDocumentKeyDown, true);
    window.removeEventListener(EVENTS.syncNow, onSyncNowEvent);
    window.removeEventListener(EVENTS.configChanged, onConfigChanged);
    window.removeEventListener(EVENTS.rankChanged, onRankChanged);
    window.removeEventListener(EVENTS.openSettings, onOpenSettingsEvent);
    if (rootNode && rootNode.parentNode) rootNode.parentNode.removeChild(rootNode);
    if (tooltipNode && tooltipNode.parentNode) tooltipNode.parentNode.removeChild(tooltipNode);
    if (popoverNode && popoverNode.parentNode) popoverNode.parentNode.removeChild(popoverNode);
    rootNode = null;
    pillButton = null;
    pillTextNode = null;
    tooltipNode = null;
    popoverNode = null;
    popoverOpen = false;
    view = "menu";
  }
  function boot() {
    if (disposed) return;
    const stored = readStoredConfig();
    if (stored && stored.clientId && stored.clientSecret && (!stored.deviceId || !stored.accountBound)) {
      saveConfig(withIdentity(stored));
    }
    GM_addStyle(SCRIPT_CSS);
    document.addEventListener("pointerdown", onDocumentPointerDown, true);
    document.addEventListener("keydown", onDocumentKeyDown, true);
    window.addEventListener("resize", onWindowResize);
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener(EVENTS.syncNow, onSyncNowEvent);
    window.addEventListener(EVENTS.configChanged, onConfigChanged);
    window.addEventListener(EVENTS.rankChanged, onRankChanged);
    window.addEventListener(EVENTS.openSettings, onOpenSettingsEvent);
    const target = document.body || document.documentElement;
    if (target && typeof MutationObserver !== "undefined") {
      observer = new MutationObserver(queueAttach);
      observer.observe(target, { childList: true, subtree: true });
    }
    ensureMounted();
    registerMenuCommands();
    scheduleAuto(15e3);
    window.setTimeout(() => {
      if (!disposed) ensureMounted();
    }, 0);
  }
  (function main() {
    "use strict";
    if (typeof snow === "undefined" || !snow || !snow.metadata) return;
    if (typeof snow.onCleanup === "function") snow.onCleanup(cleanup);
    window.setTimeout(boot, 0);
  })();
})();
