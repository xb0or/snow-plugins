import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_CONFIG,
  DEFAULT_SERVER_URL,
  RANGES,
  aggregateHourlyRecords,
  aggregateRecords,
  buildBatchPayload,
  buildRecordsFromBreakdown,
  buildReportPayload,
  clampInterval,
  clampPosition,
  clearHistoryCache,
  clearPosition,
  clearRank,
  decodeAccountKey,
  encodeAccountKey,
  formatDateTime,
  formatExact,
  formatGap,
  formatTokens,
  generateIdentity,
  loadConfig,
  loadHistoryCache,
  loadPosition,
  loadRank,
  mergeAggregatedHistory,
  normalizeRank,
  normalizeServerUrl,
  parseHttpUrl,
  pillText,
  readAllUsageRecords,
  readStoredConfig,
  resolveRangeDays,
  resolveUsageSource,
  safeJsonParse,
  saveConfig,
  saveHistoryCache,
  savePosition,
  saveRank,
  todayString,
  validateConfig,
  withIdentity,
} from "../src/core";
import type { RankCache, UsagePage, UsageRecord } from "../src/types";

const AGGREGATED_KEYS = [
  "cacheReadTokens",
  "cacheWriteTokens",
  "date",
  "errors",
  "inputTokens",
  "modelName",
  "outputTokens",
  "requests",
  "totalTokens",
];

test("aggregateRecords 按日期与模型合并并累计四类 token", () => {
  const records: UsageRecord[] = [
    {
      createdAt: "2026-12-09T10:00:00+08:00",
      model: "deepseek-v4.1-flash",
      status: "ok",
      inputTokens: 1000,
      outputTokens: 200,
      totalTokens: 1200,
      cacheReadInputTokens: 600,
      effectiveCacheReadTokens: 600,
      nonCachedInputTokens: 400,
      cacheCreationInputTokens: 50,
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
      cacheCreationInputTokens: 0,
    },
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
    errors: 1,
  });
});

test("aggregateRecords 空 model 归 unknown，缺少 createdAt 的记录被丢弃", () => {
  const rows = aggregateRecords([
    {
      createdAt: "2026-12-08T00:00:00Z",
      model: "",
      inputTokens: 10,
      outputTokens: 5,
    },
    { model: "ghost", inputTokens: 1, outputTokens: 1 },
    {
      createdAt: "2026-12-08T01:00:00Z",
      model: "   ",
      inputTokens: 1,
      outputTokens: 1,
    },
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].modelName, "unknown");
  assert.equal(rows[0].requests, 2);
  assert.equal(rows[0].totalTokens, 17);
});

test("aggregateRecords 回退口径：total=input+output，未缓存与缓存读按宿主字段推导", () => {
  const rows = aggregateRecords([
    {
      createdAt: "2026-12-07T09:30:00+08:00",
      model: "m1",
      inputTokens: 300,
      outputTokens: 100,
      cacheReadInputTokens: 100,
      cacheCreationInputTokens: 20,
    },
  ]);
  assert.equal(rows[0].totalTokens, 400);
  assert.equal(rows[0].inputTokens, 200);
  assert.equal(rows[0].cacheReadTokens, 100);
  assert.equal(rows[0].cacheWriteTokens, 20);
  assert.equal(rows[0].outputTokens, 100);
});

test("aggregateRecords 幂等且结果排序稳定", () => {
  const records: UsageRecord[] = [
    { createdAt: "2026-12-09T00:00:00Z", model: "b", inputTokens: 1, outputTokens: 1 },
    { createdAt: "2026-12-08T00:00:00Z", model: "a", inputTokens: 2, outputTokens: 2 },
    { createdAt: "2026-12-09T00:00:00Z", model: "a", inputTokens: 3, outputTokens: 3 },
  ];
  const first = aggregateRecords(records);
  const second = aggregateRecords(records);
  assert.deepEqual(first, second);
  assert.deepEqual(
    first.map((row) => row.date + " " + row.modelName),
    ["2026-12-08 a", "2026-12-09 a", "2026-12-09 b"],
  );
});

test("formatTokens 覆盖 999/1k/1e6/1e9 与去尾零", () => {
  assert.equal(formatTokens(0), "0");
  assert.equal(formatTokens(42), "42");
  assert.equal(formatTokens(999), "999");
  assert.equal(formatTokens(1000), "1k");
  assert.equal(formatTokens(789000), "789k");
  assert.equal(formatTokens(1240000), "1.2M");
  assert.equal(formatTokens(12000000), "12M");
  assert.equal(formatTokens(1000000), "1M");
  assert.equal(formatTokens(1200000000), "1.2B");
  assert.equal(formatTokens(1240000000), "1.24B");
  assert.equal(formatTokens(1000000000), "1B");
  assert.equal(formatTokens(2000000000), "2B");
  assert.equal(formatTokens(Number.NaN), "0");
});

test("formatExact 使用 zh-CN 千分位，formatGap 取绝对值", () => {
  assert.equal(formatExact(1234567), "1,234,567");
  assert.equal(formatExact(0), "0");
  assert.equal(formatGap(-12400000), "12.4M");
  assert.equal(formatGap(8200000), "8.2M");
});

test("pillText 覆盖未配置、无缓存、第一名多人、第一名单人、多人与间距", () => {
  assert.equal(pillText(null, false), "排行榜未配置");
  assert.equal(pillText(null, true), "同步失败");
  const first: RankCache = normalizeRank({
    rank: 1,
    totalUsers: 5,
    myTokens: 3000000,
    range: "7d",
    nextUser: { displayName: "用户B", tokens: 1000000, leadTokens: 8200000 },
    updatedAt: "2026-12-09T18:30:00+08:00",
  });
  assert.equal(pillText(first, true), "第 1 名 · 领先 8.2M");
  const solo = normalizeRank({ rank: 1, totalUsers: 1, myTokens: 100, range: "today" });
  assert.equal(pillText(solo, true), "第 1 名");
  const fifth = normalizeRank({
    rank: 5,
    totalUsers: 42,
    myTokens: 2460000000,
    range: "7d",
    prevUser: { displayName: "大佬A", tokens: 2472400000, gapTokens: 12400000 },
  });
  assert.equal(pillText(fifth, true), "第 5 名 · 距上名 12.4M");
});

test("resolveRangeDays 按范围窗口计算自然日数", () => {
  assert.equal(resolveRangeDays("today"), 1);
  assert.equal(resolveRangeDays("7d"), 7);
  assert.equal(resolveRangeDays("30d"), 30);
  assert.equal(resolveRangeDays("all", "2026-12-03", "2026-12-09"), 7);
  assert.equal(resolveRangeDays("all", "2026-12-09", "2026-12-09"), 1);
  assert.equal(resolveRangeDays("all", null, "2026-12-09"), 1);
  assert.equal(resolveRangeDays("all", "2026-12-20", "2026-12-09"), 1);
  assert.equal(resolveRangeDays("all", "2026-01-01", "2026-12-09"), 343);
});

test("todayString 输出本地 YYYY-MM-DD", () => {
  assert.match(todayString(new Date(2026, 11, 9)), /^2026-12-09$/);
});

test("normalizeServerUrl 去空白与尾斜杠，parseHttpUrl 只接受 http/https", () => {
  assert.equal(normalizeServerUrl("  https://rank.example.com///  "), "https://rank.example.com");
  assert.equal(normalizeServerUrl("http://localhost:8080/"), "http://localhost:8080");
  assert.equal(normalizeServerUrl(null), "");
  assert.equal(parseHttpUrl("http://localhost:8080")?.hostname, "localhost");
  assert.equal(parseHttpUrl("ftp://example.com"), null);
  assert.equal(parseHttpUrl("localhost:8080"), null);
  assert.equal(parseHttpUrl(""), null);
});

test("clampInterval 夹取 5-60，非法值回退 10", () => {
  assert.equal(clampInterval(1), 5);
  assert.equal(clampInterval(5), 5);
  assert.equal(clampInterval(60), 60);
  assert.equal(clampInterval(99), 60);
  assert.equal(clampInterval("7.6"), 8);
  assert.equal(clampInterval("abc"), 10);
  assert.equal(clampInterval(null), 10);
});

test("validateConfig 校验昵称、强制内置域名与区间夹取", () => {
  const empty = validateConfig({});
  assert.equal(empty.ok, false);
  assert.ok(empty.errors.displayName);
  assert.equal(empty.errors.serverUrl, undefined);

  const short = validateConfig({ displayName: "  " });
  assert.equal(short.ok, false);

  const maxName = "测".repeat(32);
  const ok = validateConfig({
    displayName: maxName,
    serverUrl: "https://rank.example.com",
    range: "30d",
    intervalMinutes: 1,
    autoSync: false,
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
    intervalMinutes: 999,
  });
  assert.equal(fallback.ok, true);
  assert.equal(fallback.config.range, "7d");
  assert.equal(fallback.config.intervalMinutes, 60);
  assert.equal(fallback.config.serverUrl, DEFAULT_SERVER_URL);
});

test("buildReportPayload 只含契约字段，不含敏感信息", () => {
  const records: UsageRecord[] = [
    {
      createdAt: "2026-12-09T18:00:00+08:00",
      model: "deepseek-v4.1-flash",
      status: "ok",
      inputTokens: 1000,
      outputTokens: 200,
      totalTokens: 1200,
      cacheReadInputTokens: 600,
      effectiveCacheReadTokens: 600,
      nonCachedInputTokens: 400,
      cacheCreationInputTokens: 50,
      apiProfileName: "我的私有档案",
      conversationId: "conv-secret",
      directoryId: "dir-secret",
      isSubAgent: true,
      requestMethod: "chat",
    },
  ];
  const payload = buildReportPayload(records, "7d", {
    clientId: "client-1",
    clientSecret: "secret-1",
    displayName: "  昵称  ",
  });
  const json = JSON.stringify(payload);
  for (const forbidden of [
    "apiProfileName",
    "apiKey",
    "conversationId",
    "directoryId",
    "baseUrl",
    "我的私有档案",
    "conv-secret",
    "dir-secret",
    "isSubAgent",
    "requestMethod",
  ]) {
    assert.ok(!json.includes(forbidden), "上报体不应包含 " + forbidden);
  }
  assert.equal(payload.clientId, "client-1");
  assert.equal(payload.clientSecret, "secret-1");
  assert.equal(payload.displayName, "昵称");
  assert.equal(payload.range, "7d");
  assert.equal(payload.records.length, 1);
  assert.deepEqual(Object.keys(payload.records[0]).sort(), AGGREGATED_KEYS);
  assert.equal(payload.records[0].inputTokens, 400);
  assert.equal(payload.records[0].requests, 1);
  assert.equal(payload.records[0].errors, 0);
});

test("buildReportPayload 空数组合法且区间回退", () => {
  const payload = buildReportPayload([], "bad" as never, {
    clientId: "c",
    clientSecret: "s",
    displayName: "n",
  });
  assert.deepEqual(payload.records, []);
  assert.equal(payload.range, "7d");
});

test("generateIdentity 生成 UUID v4 与 64 位 hex secret", () => {
  const identity = generateIdentity();
  assert.match(
    identity.clientId,
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
  );
  assert.match(identity.clientSecret, /^[0-9a-f]{64}$/);
  const second = generateIdentity();
  assert.notEqual(identity.clientId, second.clientId);
  assert.notEqual(identity.clientSecret, second.clientSecret);
});

test("safeJsonParse 容错并返回回退值", () => {
  assert.equal(safeJsonParse("not-json", 42), 42);
  assert.equal(safeJsonParse(null, "fallback"), "fallback");
  assert.deepEqual(safeJsonParse('{"a":1}', {}), { a: 1 });
});

test("配置读写往返：归一化 URL、夹取间隔并落盘", () => {
  assert.equal(readStoredConfig(), null);
  const saved = saveConfig({
    ...DEFAULT_CONFIG,
    displayName: "测试用户",
    serverUrl: "https://rank.example.com/",
    intervalMinutes: 200,
    range: "30d",
  });
  assert.equal(saved.serverUrl, DEFAULT_SERVER_URL);
  assert.equal(saved.intervalMinutes, 60);
  const stored = readStoredConfig();
  assert.ok(stored);
  assert.equal(stored?.displayName, "测试用户");
  assert.equal(stored?.range, "30d");
  const loaded = loadConfig();
  assert.equal(loaded.serverUrl, saved.serverUrl);
  assert.equal(RANGES.length, 4);
});

test("排名缓存读写与字段归一化", () => {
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
      lastError: "",
    }),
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

test("formatDateTime 处理空值、非法值与 ISO 时间", () => {
  assert.equal(formatDateTime(""), "");
  assert.equal(formatDateTime("bad"), "bad");
  assert.ok(formatDateTime("2026-12-09T18:30:00+08:00").length > 0);
});

test("readAllUsageRecords 分页、页间等待、失败重试", async () => {
  const make = (model: string): UsageRecord => ({
    model,
    createdAt: "2026-12-09T00:00:00Z",
    inputTokens: 1,
    outputTokens: 1,
  });
  const pages: UsagePage[] = [
    { items: [make("a"), make("b")], total: 4 },
    { items: [make("c"), make("d")], total: 4 },
  ];
  let calls = 0;
  let failures = 1;
  let sleeps = 0;
  const getPage = async (offset: number, limit: number): Promise<UsagePage> => {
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
    retryDelay: async () => undefined,
  });
  assert.equal(calls, 3);
  assert.equal(sleeps, 1);
  assert.deepEqual(
    records.map((record) => record.model),
    ["a", "b", "c", "d"],
  );
});

test("readAllUsageRecords 硬上限与重试耗尽抛错", async () => {
  const make = (model: string): UsageRecord => ({
    model,
    createdAt: "2026-12-09T00:00:00Z",
    inputTokens: 1,
    outputTokens: 1,
  });
  const all = [make("a"), make("b"), make("c"), make("d"), make("e"), make("f")];
  const capped = await readAllUsageRecords(
    async (offset, limit) => ({ items: all.slice(offset, offset + limit) }),
    { pageSize: 4, max: 6, sleep: async () => undefined, retryDelay: async () => undefined },
  );
  assert.equal(capped.length, 6);

  let attempts = 0;
  const alwaysFail = async (): Promise<UsagePage> => {
    attempts += 1;
    throw new Error("dead");
  };
  await assert.rejects(
    () =>
      readAllUsageRecords(alwaysFail, {
        retryDelay: async () => undefined,
        sleep: async () => undefined,
      }),
    /dead/,
  );
  assert.equal(attempts, 3);
});

test("readAllUsageRecords 回调进度不抛到调用方", async () => {
  const records = await readAllUsageRecords(
    async () => ({
      items: [{ model: "a", createdAt: "2026-12-09T00:00:00Z" }],
      total: 1,
    }),
    {
      pageSize: 500,
      sleep: async () => undefined,
      onProgress: () => {
        throw new Error("callback boom");
      },
    },
  );
  assert.equal(records.length, 1);
});

test("withIdentity 在缺少身份时生成并保留其他配置", () => {
  const source = {
    ...DEFAULT_CONFIG,
    displayName: "测试用户",
    serverUrl: "http://127.0.0.1:8080",
    range: "30d" as const,
  };
  const result = withIdentity(source);
  assert.equal(result.displayName, "测试用户");
  assert.equal(result.serverUrl, "http://127.0.0.1:8080");
  assert.equal(result.range, "30d");
  assert.match(result.clientId, /^[A-Za-z0-9_-]{8,64}$/);
  assert.match(result.clientSecret, /^[0-9a-f]{64}$/);
  assert.match(result.deviceId, /^[A-Za-z0-9_-]{8,64}$/);
  assert.equal(result.accountBound, true);
});

test("withIdentity 保留已有身份", () => {
  const identity = generateIdentity();
  const result = withIdentity({ ...DEFAULT_CONFIG, ...identity });
  assert.equal(result.clientId, identity.clientId);
  assert.equal(result.clientSecret, identity.clientSecret);
  assert.equal(result.accountBound, true);
});

test("账号密钥可往返编解码，拒绝无效输入", () => {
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

test("buildRecordsFromBreakdown 用宿主日/模型汇总生成记录", () => {
  const rows = buildRecordsFromBreakdown(
    [
      {
        date: "2026-12-08",
        totalRequests: 10,
        errorRequests: 1,
        totalInputTokens: 1000,
        totalOutputTokens: 200,
        totalCacheCreationInputTokens: 50,
        totalCacheReadInputTokens: 600,
        totalTokens: 1200,
      },
      {
        date: "2026-12-09",
        totalRequests: 5,
        errorRequests: 0,
        totalInputTokens: 500,
        totalOutputTokens: 100,
        totalCacheCreationInputTokens: 0,
        totalCacheReadInputTokens: 500,
        totalTokens: 600,
      },
    ],
    [
      { model: "glm-5.3", totalTokens: 600 },
      { model: "glm-5.3", totalTokens: 200 },
      { model: "gpt-6", totalTokens: 300 },
    ],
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

test("buildRecordsFromBreakdown 空输入与无模型回退", () => {
  assert.deepEqual(buildRecordsFromBreakdown([], []), []);
  const rows = buildRecordsFromBreakdown(
    [{ date: "2026-12-09", totalInputTokens: 10, totalOutputTokens: 5 }],
    [],
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].modelName, "unknown");
  assert.equal(rows[0].totalTokens, 15);
});

test("clampPosition 与位置存储持久化及清理", () => {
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
    displayName: "测试用户",
    lockPosition: true,
    enableEffects: false,
  });
  assert.equal(saved.lockPosition, true);
  assert.equal(saved.enableEffects, false);
  assert.equal(loadConfig().lockPosition, true);
  assert.equal(loadConfig().enableEffects, false);
});

test("mergeAggregatedHistory 与增量历史缓存读写", () => {
  clearHistoryCache();
  assert.equal(loadHistoryCache({ clientId: "client-a", deviceId: "device-a" }), null);

  const cached = [
    {
      date: "2026-12-09",
      modelName: "deepseek-v4",
      totalTokens: 1000,
      inputTokens: 400,
      outputTokens: 100,
      cacheReadTokens: 450,
      cacheWriteTokens: 50,
      requests: 4,
      errors: 0,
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
      errors: 0,
    },
  ];
  saveHistoryCache({
    clientId: "client-a",
    deviceId: "device-a",
    latestDate: "2026-12-10",
    totalCount: 6,
    records: cached,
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
      errors: 0,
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
      errors: 0,
    },
  ];
  const merged = mergeAggregatedHistory(loaded.records, fresh, "2026-12-10");
  assert.equal(merged.length, 3);
  assert.equal(merged[0].date, "2026-12-09");
  assert.equal(merged[1].totalTokens, 900);
  assert.equal(merged[2].date, "2026-12-11");

  clearHistoryCache();
  assert.equal(loadHistoryCache({ clientId: "client-a", deviceId: "device-a" }), null);
});

test("loadHistoryCache 丢弃账号或设备不一致的缓存", () => {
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
      errors: 0,
    },
  ];
  saveHistoryCache({
    clientId: "client-a",
    deviceId: "device-a",
    latestDate: "2026-12-10",
    totalCount: 1,
    records: rows,
  });
  assert.equal(loadHistoryCache({ clientId: "client-b", deviceId: "device-a" }), null);
  assert.equal(loadHistoryCache({ clientId: "client-a", deviceId: "device-a" }), null);

  saveHistoryCache({
    clientId: "client-a",
    deviceId: "device-a",
    latestDate: "2026-12-10",
    totalCount: 1,
    records: rows,
  });
  assert.equal(loadHistoryCache({ clientId: "client-a", deviceId: "device-b" }), null);
  assert.equal(loadHistoryCache({ clientId: "client-a", deviceId: "device-a" }), null);

  saveHistoryCache({
    clientId: "client-a",
    deviceId: "device-a",
    latestDate: "2026-12-10",
    totalCount: 1,
    records: rows,
  });
  assert.equal(loadHistoryCache(null), null);
  assert.equal(loadHistoryCache({ clientId: "client-a", deviceId: "device-a" }), null);

  saveHistoryCache({
    clientId: "client-a",
    deviceId: "device-a",
    latestDate: "2026-12-10",
    totalCount: 1,
    records: rows,
  });
  const kept = loadHistoryCache({ clientId: "client-a", deviceId: "device-a" });
  assert.ok(kept);
  assert.equal(kept.records.length, 1);
  clearHistoryCache();
});

test("resolveUsageSource 决定增量、缓存、全量与 daily 回退", () => {
  assert.equal(
    resolveUsageSource({ hasCache: true, readSucceeded: true, recordCount: 0 }),
    "incremental",
  );
  assert.equal(
    resolveUsageSource({ hasCache: true, readSucceeded: true, recordCount: 12 }),
    "incremental",
  );
  assert.equal(
    resolveUsageSource({ hasCache: true, readSucceeded: false, recordCount: 0 }),
    "cache",
  );
  assert.equal(
    resolveUsageSource({ hasCache: false, readSucceeded: true, recordCount: 8 }),
    "full",
  );
  assert.equal(
    resolveUsageSource({ hasCache: false, readSucceeded: true, recordCount: 0 }),
    "daily",
  );
  assert.equal(
    resolveUsageSource({ hasCache: false, readSucceeded: false, recordCount: 0 }),
    "daily",
  );
});

test("mergeAggregatedHistory 保留缓存当天并覆盖同键", () => {
  const row = (date: string, modelName: string, total: number) => ({
    date,
    modelName,
    totalTokens: total,
    inputTokens: total,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    requests: 1,
    errors: 0,
  });
  const cached = [row("2026-12-13", "a", 50), row("2026-12-14", "a", 100)];
  const fresh = [row("2026-12-14", "a", 150), row("2026-12-14", "b", 20)];
  const merged = mergeAggregatedHistory(cached, fresh, "2026-12-14");
  assert.equal(merged.length, 3);
  assert.equal(merged.find((item) => item.date === "2026-12-14" && item.modelName === "a")?.totalTokens, 150);
  assert.equal(mergeAggregatedHistory(cached, [], "2026-12-14").length, 2);
});

test("aggregateHourlyRecords 按本地小时聚合且缺 totalTokens 用 input+output", () => {
  const buckets = aggregateHourlyRecords([
    { createdAt: "2026-12-27 23:05:00", inputTokens: 100, outputTokens: 20 },
    { createdAt: "2026-12-27T23:30:00", inputTokens: 50, outputTokens: 0, totalTokens: 70 },
    { createdAt: "2026-12-28 00:10:00", inputTokens: 10, outputTokens: 5 },
    { createdAt: "bad" },
  ]);
  assert.deepEqual(buckets, [
    { hour: "2026-12-27 23", totalTokens: 190, requests: 2 },
    { hour: "2026-12-28 00", totalTokens: 15, requests: 1 },
  ]);
});

test("buildBatchPayload 携带合法 hourly 并过滤非法", () => {
  const payload = buildBatchPayload([], "7d", {
    clientId: "client-12345678",
    clientSecret: "secret-1234567890",
    hourly: [
      { hour: "2026-12-28 04", totalTokens: 123, requests: 2 },
      { hour: "2026-12-28 25", totalTokens: 1, requests: 1 },
    ],
  });
  assert.equal(payload.hourly?.length, 1);
  assert.equal(payload.hourly?.[0].totalTokens, 123);
});
