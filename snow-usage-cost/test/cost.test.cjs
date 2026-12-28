const assert = require("assert");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
let src = fs.readFileSync(path.join(ROOT, "index.js"), "utf8");
src = src.replace("export default function UsageCostPanel", "function UsageCostPanel");
src +=
  "\nreturn { CATS, BUILTIN_DEFAULT_PRICE, DEEPSEEK_FLASH_PEAK, DEEPSEEK_FLASH_OFFPEAK, clamp0, splitTokens, costOf, costOfTokens, builtinPriceFor, builtinTierFor, isOfficialModel, priceFor, normalizePrices, isPeakTime, beijingDate, aggregateUsageRecords, aggregateRecordsForParams, invalidateRecordsAgg, buildConversationTree, trimDailyRecent, fmtCost, fmtCostExact, fmtTokens, fmtInt, fmtPct, fmtPrice, niceScale, fmtAxisTick };";
const mod = new Function("window", "document", "navigator", src)({}, {}, {});

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log("PASS " + name);
}

test("Nice Scale 刻度：1/2/2.5/5 × 10^n，3–4 档整值", () => {
  assert.deepStrictEqual(mod.niceScale(83.1).ticks, [0, 25, 50, 75, 100]);
  assert.deepStrictEqual(mod.niceScale(117.6).ticks, [0, 50, 100, 150]);
  assert.deepStrictEqual(mod.niceScale(235).ticks, [0, 100, 200, 300]);
  assert.deepStrictEqual(mod.niceScale(10).ticks, [0, 2.5, 5, 7.5, 10]);
  assert.strictEqual(mod.fmtAxisTick("¥", 25), "¥25");
  assert.strictEqual(mod.fmtAxisTick("¥", 0), "¥0");
  assert.strictEqual(mod.fmtAxisTick("¥", 2500), "¥2.5k");
  for (const v of [83.1, 117.6, 235, 10, 0.5, 1]) {
    const s = mod.niceScale(v);
    assert.ok(s.ticks.length >= 4 && s.ticks.length <= 5, "刻度数量 4–5: " + v);
    assert.strictEqual(s.ticks[0], 0);
    assert.strictEqual(s.ticks[s.ticks.length - 1], s.max);
    assert.ok(s.max >= v);
  }
});

function rec(model, createdAt, tokens, extra) {
  const nonCached = tokens.nonCached || 0;
  const cacheRead = tokens.cacheRead || 0;
  const cacheWrite = tokens.cacheWrite || 0;
  const output = tokens.output || 0;
  return {
    model,
    conversationId: (extra && extra.conversationId) || "",
    createdAt,
    inputTokens: nonCached + cacheRead,
    cacheReadInputTokens: cacheRead,
    cacheCreationInputTokens: cacheWrite,
    outputTokens: output,
    status: (extra && extra.status) || "ok",
    id: (extra && extra.id) || createdAt,
  };
}

test("DeepSeek flash / pro 系列统一映射官方峰谷单价", () => {
  const models = [
    "deepseek-flash",
    "deepseek-v4.1-flash",
    "deepseek-v4.1-flash-20261201",
    "deepseek-v4.1-flash-2026-12-28",
    "deepseek-flash-0911",
    "deepseek/deepseek-v4.1-flash",
    "deepseek-v4.1-flash-fast",
    "DeepSeek-V4.1-Flash",
    "umans-deepseek-v4.1-flash-1214-lab",
    "deepseek-v4.1-flash:dev",
  ];
  for (const m of models) {
    const tier = mod.builtinTierFor(m);
    assert.ok(tier, m + " 应命中内置规则");
    assert.strictEqual(tier.official, true, m + " 应标记 official");
    assert.deepStrictEqual(tier.price, { input: 2, cacheRead: 0.04, cacheWrite: 0, output: 8 }, m + " 高峰价");
    assert.deepStrictEqual(tier.offPeakPrice, { input: 1, cacheRead: 0.02, cacheWrite: 0, output: 4 }, m + " 空闲价");
  }
  const pro = mod.builtinTierFor("deepseek-v4-pro");
  assert.ok(pro && pro.official);
  assert.deepStrictEqual(pro.price, { input: 9, cacheRead: 0.3, cacheWrite: 0, output: 27 });
  assert.deepStrictEqual(pro.offPeakPrice, { input: 4.5, cacheRead: 0.15, cacheWrite: 0, output: 13.5 });
});

test("最新常用模型官方价与模糊匹配（前缀/大小写/分隔符/日期后缀）", () => {
  const cases = [
    ["glm-5.4", { input: 8, cacheRead: 2, cacheWrite: 0, output: 28 }],
    ["glm-5.3", { input: 8, cacheRead: 2, cacheWrite: 0, output: 28 }],
    ["glm-5.3-uncensored", { input: 8, cacheRead: 2, cacheWrite: 0, output: 28 }],
    ["glm-5.3-flash", { input: 0.8, cacheRead: 0.23, cacheWrite: 0, output: 2.8 }],
    ["zai-org/GLM-5.3-Flash", { input: 0.8, cacheRead: 0.23, cacheWrite: 0, output: 2.8 }],
    ["glm-5.3-flashx", { input: 2, cacheRead: 0.57, cacheWrite: 0, output: 7 }],
    ["gpt-6.1-sol", { input: 13.3806, cacheRead: 0.669, cacheWrite: 16.7257, output: 66.903 }],
    ["gpt-6-1-sol", { input: 13.3806, cacheRead: 0.669, cacheWrite: 16.7257, output: 66.903 }],
    ["gpt-6.2-astra", { input: 53.5224, cacheRead: 2.6761, cacheWrite: 66.903, output: 267.612 }],
    ["gpt-6.3-astra", { input: 53.5224, cacheRead: 2.6761, cacheWrite: 66.903, output: 267.612 }],
    ["gpt-6-astra", { input: 66.903, cacheRead: 6.6903, cacheWrite: 83.6288, output: 334.515 }],
    ["gpt-6-luna", { input: 0.669, cacheRead: 0.0669, cacheWrite: 0.8363, output: 3.3452 }],
    ["gpt-5.6-sol", { input: 33.4515, cacheRead: 3.3452, cacheWrite: 41.8144, output: 200.709 }],
    ["gpt-5.6-luna", { input: 1.3381, cacheRead: 0.1338, cacheWrite: 1.6726, output: 8.0284 }],
    ["claude-opus-5-5", { input: 26.7612, cacheRead: 1.3381, cacheWrite: 33.4515, output: 133.806 }],
    ["claude-opus-5.5", { input: 26.7612, cacheRead: 1.3381, cacheWrite: 33.4515, output: 133.806 }],
    ["claude-fable-5.2", { input: 53.5224, cacheRead: 1.3381, cacheWrite: 66.903, output: 267.612 }],
    ["claude-fable-5-2", { input: 53.5224, cacheRead: 1.3381, cacheWrite: 66.903, output: 267.612 }],
    ["claude-haiku-5-5", { input: 0.669, cacheRead: 0.0669, cacheWrite: 0.8363, output: 3.3452 }],
    ["claude-sonnet-4.5", { input: 20.0709, cacheRead: 2.0071, cacheWrite: 25.0886, output: 100.3545 }],
    ["grok-4.7", { input: 13.3806, cacheRead: 3.3452, cacheWrite: 0, output: 40.1418 }],
    ["kimi-k3.1-pro", { input: 13, cacheRead: 1.3, cacheWrite: 13, output: 68 }],
    ["umans-kimi-k3.1-pro-lab", { input: 13, cacheRead: 1.3, cacheWrite: 13, output: 68 }],
    ["kimi-k3.2-flash", { input: 2, cacheRead: 0.04, cacheWrite: 2, output: 8 }],
    ["minimax-m4", { input: 5, cacheRead: 0.3, cacheWrite: 0, output: 20 }],
    ["Ling-3.3-flash", { input: 2.2, cacheRead: 0.22, cacheWrite: 0, output: 8.8 }],
    ["qwen3.8-flash", { input: 0.8, cacheRead: 0.1, cacheWrite: 1, output: 2.7 }],
    ["qwen-3.8-max", { input: 12, cacheRead: 1.5, cacheWrite: 15, output: 36 }],
    ["Qwen3.8", { input: 12, cacheRead: 1.5, cacheWrite: 15, output: 36 }],
    ["gemini-4-argon", { input: 26.7612, cacheRead: 1.3381, cacheWrite: 0, output: 133.806 }],
    ["gemini-4-carbon", { input: 26.7612, cacheRead: 1.3381, cacheWrite: 0, output: 133.806 }],
    ["gemini-3.7-flash", { input: 5.0177, cacheRead: 0.5018, cacheWrite: 0, output: 25.0886 }],
  ];
  for (const [model, expected] of cases) {
    const tier = mod.builtinTierFor(model);
    assert.ok(tier, model + " 应命中内置规则");
    assert.strictEqual(tier.official, true, model + " 应为官方价");
    assert.deepStrictEqual(tier.price, expected, model + " 单价");
  }
});

test("历史 OpenRouter 同步写入的自定义单价不再覆盖官方价", () => {
  const stale = {
    currency: "¥",
    defaultPrice: { input: 2, cacheRead: 0.2, cacheWrite: 4, output: 6 },
    models: {
      "deepseek-v4.1-flash": { input: 0.3408, cacheRead: 0.1203, cacheWrite: 0, output: 3.789 },
      "glm-5.3-flash": { input: 1.0024, cacheRead: 0.2005, cacheWrite: 0, output: 3.3413 },
    },
  };
  const prices = mod.normalizePrices(stale, "zh-CN");
  const pf = mod.priceFor(prices, "deepseek-v4.1-flash");
  assert.strictEqual(pf.official, true);
  assert.strictEqual(pf.source, "builtin");
  assert.deepStrictEqual(pf.price, mod.DEEPSEEK_FLASH_PEAK);
  assert.deepStrictEqual(pf.offPeakPrice, mod.DEEPSEEK_FLASH_OFFPEAK);
  const glm = mod.priceFor(prices, "glm-5.3-flash");
  assert.strictEqual(glm.official, true);
  assert.deepStrictEqual(glm.price, { input: 0.8, cacheRead: 0.23, cacheWrite: 0, output: 2.8 });
  const custom = mod.priceFor(prices, "some-other-model");
  assert.strictEqual(custom.source, "default");
  const customPrices = mod.normalizePrices(
    { currency: "¥", defaultPrice: { input: 2, cacheRead: 0.2, cacheWrite: 4, output: 6 }, models: { "my-model-1": { input: 1, cacheRead: 0.1, cacheWrite: 2, output: 3 } } },
    "zh-CN"
  );
  const m1 = mod.priceFor(customPrices, "my-model-1");
  assert.strictEqual(m1.source, "custom");
  assert.strictEqual(m1.price.input, 1);
  const m1Variant = mod.priceFor(customPrices, "My_Model_1");
  assert.strictEqual(m1Variant.source, "custom");
  assert.strictEqual(m1Variant.price.input, 1);
});

test("北京时间峰谷时段判定（工作日/周末/边界/法定节假日/UTC 换算）", () => {
  const offPeak = [
    "2026-12-26 10:00:00",
    "2026-12-27 15:00:00",
    "2026-12-28 00:56:00",
    "2026-12-28 08:59:59",
    "2026-12-28 12:00:00",
    "2026-12-28 13:59:59",
    "2026-12-28 18:00:00",
    "2026-10-01 10:00:00",
    "2026-02-16 10:00:00",
    "2026-01-01 10:00:00",
    "2026-05-01 10:00:00",
    "2026-12-26T02:00:00Z",
    "2026-12-27T16:30:00Z",
  ];
  for (const ts of offPeak) assert.strictEqual(mod.isPeakTime(ts), false, ts + " 应为空闲");
  const peak = [
    "2026-12-28 09:00:00",
    "2026-12-28 10:00:00",
    "2026-12-28 11:59:59",
    "2026-12-28 14:00:00",
    "2026-12-28 17:59:59",
    "2026-12-31 10:00:00",
    "2026-12-28T02:00:00Z",
  ];
  for (const ts of peak) assert.strictEqual(mod.isPeakTime(ts), true, ts + " 应为高峰");
  assert.strictEqual(mod.beijingDate("2026-12-27T16:30:00Z"), "2026-12-28");
});

function costFromRecords(records) {
  const prices = mod.normalizePrices(null, "zh-CN");
  const agg = mod.aggregateUsageRecords(records);
  const pf = mod.priceFor(prices, "deepseek-v4.1-flash");
  let total = 0;
  let dailyTotal = 0;
  for (const m of agg.models) {
    total += mod.costOfTokens(m.peak.tokens, pf.price) + mod.costOfTokens(m.offPeak.tokens, pf.offPeakPrice);
  }
  for (const d of agg.daily) {
    for (const model of Object.keys(d.byModel)) {
      const dm = d.byModel[model];
      const mpf = mod.priceFor(prices, model);
      dailyTotal += mod.costOfTokens(dm.peak.tokens, mpf.price) + mod.costOfTokens(dm.offPeak.tokens, mpf.offPeakPrice || mpf.price);
    }
  }
  return { agg, total, dailyTotal };
}

test("验收 1：全空闲时段（2026-12-26 周六至 12-28 00:56）成本约 ¥117.50", () => {
  const N = { nonCached: 68500000, cacheRead: 1370000000, output: 5400000 };
  const records = [
    rec("deepseek-v4.1-flash", "2026-12-26 10:00:00", { nonCached: N.nonCached * 0.4, cacheRead: N.cacheRead * 0.4, output: N.output * 0.4 }),
    rec("deepseek-v4.1-flash", "2026-12-27 15:00:00", { nonCached: N.nonCached * 0.4, cacheRead: N.cacheRead * 0.4, output: N.output * 0.4 }),
    rec("deepseek-v4.1-flash", "2026-12-28 00:56:00", { nonCached: N.nonCached * 0.2, cacheRead: N.cacheRead * 0.2, output: N.output * 0.2 }),
  ];
  const { agg, total, dailyTotal } = costFromRecords(records);
  assert.strictEqual(agg.models.length, 1);
  assert.strictEqual(agg.models[0].peak.requests, 0);
  assert.strictEqual(agg.models[0].offPeak.requests, 3);
  assert.ok(Math.abs(total - 117.5) < 0.01, "模型合计 = " + total);
  assert.ok(Math.abs(dailyTotal - 117.5) < 0.01, "每日合计 = " + dailyTotal);
  assert.strictEqual(agg.daily.length, 3);
  assert.deepStrictEqual(agg.daily.map((d) => d.date), ["2026-12-26", "2026-12-27", "2026-12-28"]);
});

test("验收 2：全高峰时段（工作日 10:00）成本约 ¥235.00", () => {
  const N = { nonCached: 68500000, cacheRead: 1370000000, output: 5400000 };
  const records = [
    rec("deepseek-v4.1-flash", "2026-12-28 10:00:00", { nonCached: N.nonCached * 0.5, cacheRead: N.cacheRead * 0.5, output: N.output * 0.5 }),
    rec("deepseek-v4.1-flash", "2026-12-28 10:30:00", { nonCached: N.nonCached * 0.5, cacheRead: N.cacheRead * 0.5, output: N.output * 0.5 }),
  ];
  const { agg, total, dailyTotal } = costFromRecords(records);
  assert.strictEqual(agg.models[0].peak.requests, 2);
  assert.strictEqual(agg.models[0].offPeak.requests, 0);
  assert.ok(Math.abs(total - 235.0) < 0.01, "模型合计 = " + total);
  assert.ok(Math.abs(dailyTotal - 235.0) < 0.01, "每日合计 = " + dailyTotal);
});

test("验收 3：Frostpunk 真实数据（68.531233M / 1366.90429M / 5.433333M）空闲与高峰精确值", () => {
  const N = { nonCached: 68531233, cacheRead: 1366904290, output: 5433333 };
  const off = costFromRecords([rec("deepseek-v4.1-flash", "2026-12-26 10:00:00", N)]);
  const peak = costFromRecords([rec("deepseek-v4.1-flash", "2026-12-28 10:00:00", N)]);
  assert.ok(Math.abs(off.total - 117.6026508) < 0.001, "空闲 = " + off.total);
  assert.ok(Math.abs(peak.total - 235.2053016) < 0.001, "高峰 = " + peak.total);
});

test("峰谷混合：一半空闲一半高峰成本 = (117.5 + 235) / 2", () => {
  const half = { nonCached: 34250000, cacheRead: 685000000, output: 2700000 };
  const records = [
    rec("deepseek-v4.1-flash", "2026-12-26 10:00:00", half),
    rec("deepseek-v4.1-flash", "2026-12-28 10:00:00", half),
  ];
  const { agg, total } = costFromRecords(records);
  assert.strictEqual(agg.models[0].peak.requests, 1);
  assert.strictEqual(agg.models[0].offPeak.requests, 1);
  assert.ok(Math.abs(total - 176.25) < 0.01, "混合合计 = " + total);
});

test("每日明细截断方向：未指定范围超过 90 天取最近 90 天（倒序截取后正序展示）", () => {
  const days = [];
  for (let i = 0; i < 120; i++) {
    const d = new Date(Date.UTC(2026, 0, 1 + i));
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, "0");
    const dd = String(d.getUTCDate()).padStart(2, "0");
    days.push({ date: y + "-" + m + "-" + dd, totalRequests: 1 });
  }
  const trimmed = mod.trimDailyRecent(days, 90, true);
  assert.strictEqual(trimmed.length, 90);
  assert.strictEqual(trimmed[0].date, days[30].date);
  assert.strictEqual(trimmed[89].date, days[119].date);
  assert.ok(trimmed[0].date < trimmed[89].date);
  const explicit = mod.trimDailyRecent(days, 90, false);
  assert.strictEqual(explicit.length, 120);
});

test("金额/百分比/Token 格式化与精确 Tooltip 数值", () => {
  assert.strictEqual(mod.fmtCost("¥", 117.5), "¥117.50");
  assert.strictEqual(mod.fmtCost("¥", 0), "¥0.00");
  assert.strictEqual(mod.fmtCost("¥", 235.2053), "¥235.21");
  assert.strictEqual(mod.fmtCostExact("¥", 1234.5), "¥1,234.50");
  assert.strictEqual(mod.fmtCostExact("¥", 117.6026508), "¥117.602651");
  assert.strictEqual(mod.fmtPct(1366904290, 1435435523), "95.23%");
  assert.strictEqual(mod.fmtPrice(2), "2.00");
  assert.strictEqual(mod.fmtPrice(0.04), "0.04");
  assert.strictEqual(mod.fmtTokens(1370000000), "1.37B");
});

test("会话树：顶层会话与子代理/蜂群/工作流节点后代递归收集", () => {
  const items = [
    { conversationId: "main-1", title: "主会话", conversationType: "main" },
    { conversationId: "sub-1", parentConversationId: "main-1", conversationType: "sub_agent", subAgentName: "Worker A" },
    { conversationId: "sub-1a", parentConversationId: "sub-1", conversationType: "sub_agent" },
    { conversationId: "wf-1", parentConversationId: "main-1", conversationType: "workflow_node" },
    { conversationId: "swarm-1", title: "蜂群", conversationType: "main" },
    { conversationId: "sub-s1", parentConversationId: "swarm-1", conversationType: "sub_agent" },
    { conversationId: "sub-s2", parentConversationId: "swarm-1", conversationType: "sub_agent" },
  ];
  const tree = mod.buildConversationTree(items);
  assert.deepStrictEqual(tree.roots.map((r) => r.conversationId), ["main-1", "swarm-1"]);
  assert.strictEqual(tree.roots[0].descendantCount, 3);
  assert.strictEqual(tree.roots[1].descendantCount, 2);
  assert.deepStrictEqual(Array.from(tree.collect("main-1")).sort(), ["main-1", "sub-1", "sub-1a", "wf-1"]);
  assert.deepStrictEqual(Array.from(tree.collect("swarm-1")).sort(), ["sub-s1", "sub-s2", "swarm-1"]);
  const fallback = mod.buildConversationTree([
    { conversationId: "a", parentConversationId: "missing", conversationType: "sub_agent" },
  ]);
  assert.deepStrictEqual(fallback.roots.map((r) => r.conversationId), ["a"]);
});

(async () => {
  const all = [
    rec("deepseek-v4.1-flash", "2026-12-26 10:00:00", { nonCached: 1000000, cacheRead: 0, output: 100000 }, { id: "r1", conversationId: "main-1" }),
    rec("deepseek-v4.1-flash", "2026-12-26 11:00:00", { nonCached: 2000000, cacheRead: 0, output: 200000 }, { id: "r2", conversationId: "sub-1" }),
    rec("deepseek-v4.1-flash", "2026-12-26 12:00:00", { nonCached: 4000000, cacheRead: 0, output: 400000 }, { id: "r3", conversationId: "sub-1a" }),
    rec("deepseek-v4.1-flash", "2026-12-26 13:00:00", { nonCached: 8000000, cacheRead: 0, output: 800000 }, { id: "r4", conversationId: "other-1" }),
  ];
  const mockApi = {
    metadata: {
      get: async (_domains, opts) => {
        const p = (opts && opts.params) || {};
        const offset = typeof p.offset === "number" ? p.offset : 0;
        const limit = typeof p.limit === "number" ? p.limit : 100;
        return { domains: { usage: { records: { items: all.slice(offset, offset + limit), total: all.length } } } };
      },
    },
  };
  mod.invalidateRecordsAgg();
  const selected = mod.buildConversationTree([
    { conversationId: "main-1", conversationType: "main" },
    { conversationId: "sub-1", parentConversationId: "main-1", conversationType: "sub_agent" },
    { conversationId: "sub-1a", parentConversationId: "sub-1", conversationType: "sub_agent" },
    { conversationId: "other-1", conversationType: "main" },
  ]).collect("main-1");
  const { agg } = await mod.aggregateRecordsForParams(mockApi, { directoryId: "local:test" }, "", "", null, selected);
  assert.strictEqual(agg.summary.totalRequests, 3);
  assert.strictEqual(agg.summary.totalInputTokens, 7000000);
  assert.strictEqual(agg.summary.totalOutputTokens, 700000);
  assert.strictEqual(agg.models.length, 1);
  assert.strictEqual(agg.models[0].totalRequests, 3);
  mod.invalidateRecordsAgg();
  passed += 1;
  console.log("PASS 会话筛选：聚合仅包含选中会话及其子代理后代记录");
  console.log("成本核算看板单元测试 PASS：" + passed + " 项");
})().catch((e) => { console.error(e); process.exit(1); });
