/*
 * 成本核算看板 (Usage Cost) — Snow App 面板插件
 *
 * 数据源：usage 元数据域（summary / daily / models / records）+ projects 域（项目下拉选项）。
 * 时间筛选对齐官方用量页口径：起始日 00:00:00 ~ 结束日 23:59:59，预设今天/昨天/近7天/近30天/本月/上月/全部/自定义。
 * 成本口径：
 *   非缓存输入 = totalInputTokens - totalCacheReadInputTokens（不足为 0）
 *   缓存读     = totalCacheReadInputTokens
 *   缓存写     = totalCacheCreationInputTokens
 *   输出       = totalOutputTokens
 *   单价单位：元 / 百万 token
 *   DeepSeek 官方 flash 系列按北京时间（Asia/Shanghai / UTC+8）峰谷计价：
 *     高峰：周一至周五（排除中国法定节假日）09:00–12:00、14:00–18:00
 *     空闲：其余所有时段（含周六、周日全天与法定节假日全天），单价为高峰 5 折
 *   其余模型按固定单价计费。
 *   有按记录聚合时，每日与模型成本按逐条记录的峰谷时段精确累计；否则按混合单价近似。
 * 价格持久化：api.storage 键 "prices"（JSON：currency / defaultPrice / models）。
 * 安全：全部内容经 React 文本节点渲染，不使用 innerHTML，无 XSS 注入面。
 */

const PRICES_KEY = "prices";
const FILTER_KEY = "filter";
/* 价格联动桥（单向发布，看板是唯一事实源）：
   客户端脚本 snow-session-stats-pills 需要按同一套单价算会话成本，但读不到插件私有 storage
   （app_plugin_values），故把归一化后的价格表同时发布到 DOM 与 localStorage：
   隔离世界的用户脚本共享 DOM、且能读到页面 origin 的 localStorage，两条通道任取其一。 */
const BRIDGE_KEY = "snow.usageCost.prices.v1";
const BRIDGE_ATTR = "data-snow-usage-cost-prices";
/* 「全部日期」预设的查询边界：显式给出极早/极晚时间戳，避免依赖宿主对缺失 since/until 的默认处理 */
const ALL_TIME_SINCE = "1970-01-01 00:00:00";
const ALL_TIME_UNTIL = "2099-12-31 23:59:59";
const POLL_MS = 5000;
const PROJECTS_POLL_MS = 60000;
/* 每日明细最多展示 90 天：未指定日期范围且超出时保留最近 90 天（倒序截取后正序展示） */
const DAILY_MAX_DAYS = 90;
/* token 类别 → 价格字段：token 维度叫 nonCachedInput，价格表里的字段叫 input（两者必须分开，
   否则「非缓存输入」这一类会取到 undefined 单价 → 输入价永远不参与计费） */
const CATS = [
  { key: "nonCachedInput", priceKey: "input", labelKey: "cat.nonCachedInput", label: "非缓存输入" },
  { key: "cacheRead", priceKey: "cacheRead", labelKey: "cat.cacheRead", label: "缓存读" },
  { key: "cacheWrite", priceKey: "cacheWrite", labelKey: "cat.cacheWrite", label: "缓存写" },
  { key: "output", priceKey: "output", labelKey: "cat.output", label: "输出" },
];
const ZERO_P = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };

/* 内置单价（每 100 万 token，元）：仅作兜底参考；规则对归一化模型名（小写并去掉非字母数字）做模糊匹配，
   使 deepseek/deepseek-v4.1-flash-fast、umans-deepseek-v4.1-flash-1214-lab、zai-org/GLM-5.3-Flash、
   claude-opus-5.5 / claude-opus-5-5 等前缀、大小写、分隔符与后缀变体都能识别。自上而下首个命中生效。 */
const BUILTIN_DEFAULT_PRICE = { input: 2, cacheRead: 0.2, cacheWrite: 4, output: 6 };
/* DeepSeek 官方价（2026-12 官网，元/1M tokens）：deepseek-flash（V4.1-Flash-1214）与 deepseek-v4-pro 均分峰谷，
   高峰 09:00–12:00、14:00–18:00（周一至周五，排除中国法定节假日），空闲 5 折；官方不单收缓存写费用。 */
const DEEPSEEK_FLASH_PEAK = { input: 2, cacheRead: 0.04, cacheWrite: 0, output: 8 };
const DEEPSEEK_FLASH_OFFPEAK = { input: 1, cacheRead: 0.02, cacheWrite: 0, output: 4 };
const DEEPSEEK_PRO_PEAK = { input: 9, cacheRead: 0.3, cacheWrite: 0, output: 27 };
const DEEPSEEK_PRO_OFFPEAK = { input: 4.5, cacheRead: 0.15, cacheWrite: 0, output: 13.5 };
/* 官方价核对：2026-12-28。国内厂商直接采用官方人民币刊例价；
   OpenAI / Anthropic / xAI / Google 官方美元价按 2026-12-27 汇率 USD→CNY 6.6903 折算，四舍五入到 4 位小数。 */
const BUILTIN_PRICE_RULES = [
  /* DeepSeek（官方峰谷价） */
  { re: /deepseek.*pro/, price: DEEPSEEK_PRO_PEAK, offPeakPrice: DEEPSEEK_PRO_OFFPEAK, official: true },
  { re: /deepseek.*flash/, price: DEEPSEEK_FLASH_PEAK, offPeakPrice: DEEPSEEK_FLASH_OFFPEAK, official: true },
  { re: /deepseek/, price: DEEPSEEK_FLASH_PEAK, offPeakPrice: DEEPSEEK_FLASH_OFFPEAK, official: true },

  /* 智谱 GLM（官方价，元/1M tokens） */
  { re: /glm54/, price: { input: 8, cacheRead: 2, cacheWrite: 0, output: 28 }, official: true },
  { re: /glm53flashx/, price: { input: 2, cacheRead: 0.57, cacheWrite: 0, output: 7 }, official: true },
  { re: /glm53flash|glm53air|glm5flash|glm5air/, price: { input: 0.8, cacheRead: 0.23, cacheWrite: 0, output: 2.8 }, official: true },
  { re: /glm53/, price: { input: 8, cacheRead: 2, cacheWrite: 0, output: 28 }, official: true },
  { re: /glm52/, price: { input: 8, cacheRead: 2, cacheWrite: 0, output: 28 }, official: true },
  { re: /glm51/, price: { input: 6, cacheRead: 1.3, cacheWrite: 0, output: 24 }, official: true },
  { re: /glm5turbo/, price: { input: 5, cacheRead: 1.2, cacheWrite: 0, output: 22 }, official: true },
  { re: /glm5/, price: { input: 4, cacheRead: 1, cacheWrite: 0, output: 18 }, official: true },
  { re: /glm47flashx/, price: { input: 0.5, cacheRead: 0.1, cacheWrite: 0, output: 3 }, official: true },
  { re: /glm47flash|glm4flash|glmz1flash/, price: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 }, official: true },
  { re: /glm47/, price: { input: 2, cacheRead: 0.4, cacheWrite: 0, output: 8 }, official: true },
  { re: /glm45air/, price: { input: 0.8, cacheRead: 0.16, cacheWrite: 0, output: 2 }, official: true },
  { re: /glm4plus/, price: { input: 5, cacheRead: 2.5, cacheWrite: 0, output: 5 }, official: true },
  { re: /glm4airx/, price: { input: 10, cacheRead: 0, cacheWrite: 0, output: 10 }, official: true },
  { re: /glm4air/, price: { input: 0.5, cacheRead: 0.25, cacheWrite: 0, output: 0.5 }, official: true },
  { re: /glm4long/, price: { input: 1, cacheRead: 0.5, cacheWrite: 0, output: 1 }, official: true },
  { re: /glmz1airx/, price: { input: 5, cacheRead: 0, cacheWrite: 0, output: 5 }, official: true },
  { re: /glmz1air/, price: { input: 0.5, cacheRead: 0, cacheWrite: 0, output: 0.5 }, official: true },
  { re: /glmz1flashx/, price: { input: 0.1, cacheRead: 0, cacheWrite: 0, output: 0.1 }, official: true },
  { re: /glm4flashx/, price: { input: 0.1, cacheRead: 0.05, cacheWrite: 0, output: 0.1 }, official: true },
  { re: /glm/, price: { input: 8, cacheRead: 2, cacheWrite: 0, output: 28 }, official: true },

  /* OpenAI GPT（官方美元价折算；短上下文 Standard 档） */
  { re: /gpt6[23]astra/, price: { input: 53.5224, cacheRead: 2.6761, cacheWrite: 66.903, output: 267.612 }, official: true },
  { re: /gpt6astra/, price: { input: 66.903, cacheRead: 6.6903, cacheWrite: 83.6288, output: 334.515 }, official: true },
  { re: /gpt6[12]sol/, price: { input: 13.3806, cacheRead: 0.669, cacheWrite: 16.7257, output: 66.903 }, official: true },
  { re: /gpt6sol/, price: { input: 13.3806, cacheRead: 1.3381, cacheWrite: 16.7257, output: 66.903 }, official: true },
  { re: /gpt61terra/, price: { input: 6.6903, cacheRead: 0.3345, cacheWrite: 8.3629, output: 33.4515 }, official: true },
  { re: /gpt56sol/, price: { input: 33.4515, cacheRead: 3.3452, cacheWrite: 41.8144, output: 200.709 }, official: true },
  { re: /gpt56terra/, price: { input: 13.3806, cacheRead: 1.3381, cacheWrite: 16.7257, output: 80.2836 }, official: true },
  { re: /gpt56luna/, price: { input: 1.3381, cacheRead: 0.1338, cacheWrite: 1.6726, output: 8.0284 }, official: true },
  { re: /gpt6luna/, price: { input: 0.669, cacheRead: 0.0669, cacheWrite: 0.8363, output: 3.3452 }, official: true },
  { re: /gpt/, price: { input: 13.3806, cacheRead: 0.669, cacheWrite: 16.7257, output: 66.903 }, official: true },

  /* Anthropic Claude（官方美元价折算） */
  { re: /claude.*fable.*52|claudefable52|claude.*mythos.*52|claudemythos52/, price: { input: 53.5224, cacheRead: 1.3381, cacheWrite: 66.903, output: 267.612 }, official: true },
  { re: /claude.*fable.*51|claudefable51/, price: { input: 66.903, cacheRead: 1.6726, cacheWrite: 83.6288, output: 334.515 }, official: true },
  { re: /claude.*fable|claudefable/, price: { input: 53.5224, cacheRead: 1.3381, cacheWrite: 66.903, output: 267.612 }, official: true },
  { re: /claude.*opus.*5[56]|claudeopus5[56]/, price: { input: 26.7612, cacheRead: 1.3381, cacheWrite: 33.4515, output: 133.806 }, official: true },
  { re: /claude.*opus.*5|claudeopus5/, price: { input: 33.4515, cacheRead: 3.3452, cacheWrite: 41.8144, output: 167.2575 }, official: true },
  { re: /claude.*opus.*4|claudeopus4/, price: { input: 33.4515, cacheRead: 3.3452, cacheWrite: 41.8144, output: 167.2575 }, official: true },
  { re: /claude.*opus|claudeopus/, price: { input: 26.7612, cacheRead: 1.3381, cacheWrite: 33.4515, output: 133.806 }, official: true },
  { re: /claude.*sonnet.*5[56]|claudesonnet5[56]/, price: { input: 13.3806, cacheRead: 0.669, cacheWrite: 16.7257, output: 66.903 }, official: true },
  { re: /claude.*sonnet.*4|claudesonnet4/, price: { input: 20.0709, cacheRead: 2.0071, cacheWrite: 25.0886, output: 100.3545 }, official: true },
  { re: /claude.*sonnet|claudesonnet/, price: { input: 13.3806, cacheRead: 0.669, cacheWrite: 16.7257, output: 66.903 }, official: true },
  { re: /claude.*haiku.*55|claudehaiku55/, price: { input: 0.669, cacheRead: 0.0669, cacheWrite: 0.8363, output: 3.3452 }, official: true },
  { re: /claude.*haiku.*45|claudehaiku45/, price: { input: 6.6903, cacheRead: 0.669, cacheWrite: 8.3629, output: 33.4515 }, official: true },
  { re: /claude.*haiku|claudehaiku/, price: { input: 0.669, cacheRead: 0.0669, cacheWrite: 0.8363, output: 3.3452 }, official: true },
  { re: /claude|opus|sonnet/, price: { input: 26.7612, cacheRead: 1.3381, cacheWrite: 33.4515, output: 133.806 }, official: true },

  /* xAI Grok（官方美元价折算） */
  { re: /grok4[67]/, price: { input: 13.3806, cacheRead: 3.3452, cacheWrite: 0, output: 40.1418 }, official: true },
  { re: /grok43/, price: { input: 8.3629, cacheRead: 2.0907, cacheWrite: 0, output: 16.7257 }, official: true },
  { re: /grok/, price: { input: 13.3806, cacheRead: 3.3452, cacheWrite: 0, output: 40.1418 }, official: true },

  /* Google Gemini（官方美元价折算；3.7/3.8 Flash 为 2026 年底前初次体验价） */
  { re: /gemini4.*carbon|gemini4.*argon|gemini4carbon|gemini4argon/, price: { input: 26.7612, cacheRead: 1.3381, cacheWrite: 0, output: 133.806 }, official: true },
  { re: /gemini4.*neon|gemini4neon/, price: { input: 20.0709, cacheRead: 2.0071, cacheWrite: 0, output: 100.3545 }, official: true },
  { re: /gemini4.*hydrogen|gemini4hydrogen/, price: { input: 10.0354, cacheRead: 1.0035, cacheWrite: 0, output: 50.1773 }, official: true },
  { re: /gemini3.*8flash|gemini38flash|gemini3.*7flash|gemini37flash/, price: { input: 5.0177, cacheRead: 0.5018, cacheWrite: 0, output: 25.0886 }, official: true },
  { re: /gemini/, price: { input: 26.7612, cacheRead: 1.3381, cacheWrite: 0, output: 133.806 }, official: true },

  /* 月之暗面 Kimi（官方人民币价） */
  { re: /kimi.*k32flash|kimik32flash/, price: { input: 2, cacheRead: 0.04, cacheWrite: 2, output: 8 }, official: true },
  { re: /kimi.*k31pro.*highspeed|kimik31prohighspeed/, price: { input: 26, cacheRead: 1.3, cacheWrite: 26, output: 136 }, official: true },
  { re: /kimi.*k31pro|kimik31pro/, price: { input: 13, cacheRead: 1.3, cacheWrite: 13, output: 68 }, official: true },
  { re: /kimi.*k3|kimik3/, price: { input: 20, cacheRead: 2, cacheWrite: 20, output: 100 }, official: true },
  { re: /kimi/, price: { input: 13, cacheRead: 1.3, cacheWrite: 13, output: 68 }, official: true },

  /* MiniMax（官方人民币价） */
  { re: /minimax.*m4.*highspeed|minimaxm4highspeed/, price: { input: 10, cacheRead: 0.6, cacheWrite: 0, output: 40 }, official: true },
  { re: /minimax.*m4|minimaxm4/, price: { input: 5, cacheRead: 0.3, cacheWrite: 0, output: 20 }, official: true },
  { re: /minimax/, price: { input: 5, cacheRead: 0.3, cacheWrite: 0, output: 20 }, official: true },

  /* 蚂蚁百灵 Ling（官方人民币价） */
  { re: /ling.*33flash|ling33flash/, price: { input: 2.2, cacheRead: 0.22, cacheWrite: 0, output: 8.8 }, official: true },
  { re: /ling.*32flash|ling32flash/, price: { input: 2, cacheRead: 0.4, cacheWrite: 0, output: 6 }, official: true },
  { re: /ling.*32air|ling32air/, price: { input: 0.5, cacheRead: 0.1, cacheWrite: 0, output: 1.5 }, official: true },
  { re: /ling.*31flash|ling31flash/, price: { input: 2, cacheRead: 0.4, cacheWrite: 0, output: 6 }, official: true },

  /* 阿里通义千问（官方人民币价） */
  { re: /qwen38max|qwen3.*8max/, price: { input: 12, cacheRead: 1.5, cacheWrite: 15, output: 36 }, official: true },
  { re: /qwen38flash|qwen3.*8flash/, price: { input: 0.8, cacheRead: 0.1, cacheWrite: 1, output: 2.7 }, official: true },
  { re: /qwen4max/, price: { input: 10, cacheRead: 1, cacheWrite: 12.5, output: 30 }, official: true },
  { re: /qwen37max|qwen3.*7max/, price: { input: 12, cacheRead: 1.5, cacheWrite: 15, output: 36 }, official: true },
  { re: /qwen37plus|qwen3.*7plus/, price: { input: 2, cacheRead: 0.2, cacheWrite: 2.5, output: 8 }, official: true },
  { re: /qwen35plus|qwen3.*5plus/, price: { input: 0.8, cacheRead: 0.08, cacheWrite: 1, output: 4.8 }, official: true },
  { re: /qwen38|qwen3.*8/, price: { input: 12, cacheRead: 1.5, cacheWrite: 15, output: 36 }, official: true },
  { re: /qwenplus/, price: { input: 0.8, cacheRead: 0.08, cacheWrite: 1, output: 2 }, official: true },
  { re: /qwenmax/, price: { input: 2.4, cacheRead: 0.24, cacheWrite: 3, output: 9.6 }, official: true },
  { re: /qwen/, price: { input: 0.8, cacheRead: 0.08, cacheWrite: 1, output: 2 }, official: true },

  /* 未命中上述规则时的估算兜底 */
  { re: /mini|lite|nano|haiku|flash/, price: { input: 0.5, cacheRead: 0.05, cacheWrite: 1, output: 2 } },
  { re: /spark/, price: { input: 1, cacheRead: 0.1, cacheWrite: 2, output: 4 } },
];
/* 价格来源 → i18n 键与中文兜底 */
const SOURCE_LABEL_KEY = { custom: "src.custom", builtin: "src.builtin", default: "src.default" };
const SOURCE_LABEL_DEF = { custom: "自定义", builtin: "内置估算", default: "默认价" };

/* ---------- 北京时间峰谷判定 ---------- */
/* 中国法定节假日放假日期（国务院办公厅 2024–2027 年部分节假日安排通知，含调休放假日期） */
const CN_HOLIDAY_RANGES = [
  ["2024-01-01", "2024-01-01"],
  ["2024-02-10", "2024-02-17"],
  ["2024-04-04", "2024-04-06"],
  ["2024-05-01", "2024-05-05"],
  ["2024-06-10", "2024-06-10"],
  ["2024-09-15", "2024-09-17"],
  ["2024-10-01", "2024-10-07"],
  ["2025-01-01", "2025-01-01"],
  ["2025-01-28", "2025-02-04"],
  ["2025-04-04", "2025-04-06"],
  ["2025-05-01", "2025-05-05"],
  ["2025-05-31", "2025-06-02"],
  ["2025-10-01", "2025-10-08"],
  ["2026-01-01", "2026-01-03"],
  ["2026-02-15", "2026-02-23"],
  ["2026-04-04", "2026-04-06"],
  ["2026-05-01", "2026-05-05"],
  ["2026-06-19", "2026-06-21"],
  ["2026-09-25", "2026-09-27"],
  ["2026-10-01", "2026-10-07"],
  ["2027-01-01", "2027-01-03"],
  ["2027-02-05", "2027-02-13"],
  ["2027-04-03", "2027-04-05"],
  ["2027-05-01", "2027-05-05"],
  ["2027-06-09", "2027-06-09"],
  ["2027-09-15", "2027-09-15"],
  ["2027-10-01", "2027-10-07"],
];
function pad2(n) {
  return n < 10 ? "0" + n : String(n);
}
const CN_HOLIDAY_SET = (() => {
  const set = new Set();
  for (const range of CN_HOLIDAY_RANGES) {
    const start = Date.UTC(+range[0].slice(0, 4), +range[0].slice(5, 7) - 1, +range[0].slice(8, 10));
    const end = Date.UTC(+range[1].slice(0, 4), +range[1].slice(5, 7) - 1, +range[1].slice(8, 10));
    for (let t = start; t <= end; t += 86400000) {
      const d = new Date(t);
      set.add(d.getUTCFullYear() + "-" + pad2(d.getUTCMonth() + 1) + "-" + pad2(d.getUTCDate()));
    }
  }
  return set;
})();
const BEIJING_OFFSET_MS = 8 * 3600 * 1000;

/* 解析时间戳为北京时间墙钟分量：无时区后缀的本地时间（宿主 SQLite localtime，国内即北京时间）按 UTC+8 处理；
   带 Z / ±HH:MM 的 ISO 字符串先按绝对时间解析再换算到 UTC+8。 */
function beijingParts(ts) {
  const s = String(ts || "").trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(s);
  if (!m) return null;
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
    const d = new Date(s);
    if (!isNaN(d.getTime())) {
      const b = new Date(d.getTime() + BEIJING_OFFSET_MS);
      return {
        date: b.getUTCFullYear() + "-" + pad2(b.getUTCMonth() + 1) + "-" + pad2(b.getUTCDate()),
        hour: b.getUTCHours(),
        minute: b.getUTCMinutes(),
        weekday: b.getUTCDay(),
      };
    }
  }
  const y = +m[1];
  const mo = +m[2];
  const da = +m[3];
  const weekday = new Date(Date.UTC(y, mo - 1, da)).getUTCDay();
  return { date: m[1] + "-" + m[2] + "-" + m[3], hour: +m[4], minute: +m[5], weekday };
}

/* 高峰：周一至周五（排除中国法定节假日）09:00–12:00、14:00–18:00；其余所有时段为空闲 */
function isPeakTime(ts) {
  const p = beijingParts(ts);
  if (!p) return false;
  if (p.weekday === 0 || p.weekday === 6) return false;
  if (CN_HOLIDAY_SET.has(p.date)) return false;
  const mins = p.hour * 60 + p.minute;
  return (mins >= 540 && mins < 720) || (mins >= 840 && mins < 1080);
}

function beijingDate(ts) {
  const p = beijingParts(ts);
  return p ? p.date : String(ts || "").slice(0, 10);
}

function weekdayOfIsoDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ""));
  if (!m) return -1;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay();
}

function builtinTierFor(model) {
  /* 模糊匹配：统一小写并去掉非字母数字，兼容前缀、大小写、点/横线/斜杠与日期后缀等命名变体 */
  const s = normModelName(model);
  for (const r of BUILTIN_PRICE_RULES) {
    if (r.re.test(s)) {
      return { price: r.price, offPeakPrice: r.offPeakPrice || null, official: !!r.official };
    }
  }
  return null;
}

function builtinPriceFor(model) {
  const tier = builtinTierFor(model);
  return tier ? tier.price : null;
}

function isOfficialModel(model) {
  const tier = builtinTierFor(model);
  return !!(tier && tier.official);
}

/* ---------- i18n 与界面语言 ---------- */
/* UI_LOCALE / T 在组件挂载时由 api 注入；模块级工具函数（fmtInt 等）依赖 UI_LOCALE。
   T(key, defaultValue, values) 经 api.t 取词，语言包缺失时回退 defaultValue（中文）。 */
let UI_LOCALE = "zh-CN";
let T = (key, def) => def;

/** 界面语言 → 默认货币符号（中文系 ¥，其余 $）；仅用于无用户配置时的默认值 */
function defaultCurrencyFor(locale) {
  return /^zh/i.test(String(locale || "")) ? "¥" : "$";
}

/* ---------- 纯工具函数 ---------- */

function h(tag, props) {
  const R = window.SnowAppPlugin.React;
  const children = Array.prototype.slice.call(arguments, 2).flat(Infinity).filter(
    (c) => c !== null && c !== undefined && c !== false
  );
  return R.createElement.apply(R, [tag, props || null].concat(children));
}

function icon(name, size, className) {
  const C = window.SnowAppPlugin.icons && window.SnowAppPlugin.icons[name];
  return C
    ? window.SnowAppPlugin.React.createElement(C, {
        size: size || 14,
        className: className || undefined,
        key: "ucx-icon-" + name + "-" + (size || 14),
      })
    : null;
}

/** 元素宽度（ResizeObserver 感知面板宽度变化；不可用时为 0，表示「未知」，由调用方按默认密度处理）
    使用回调 ref：图表在数据加载后才挂载，普通 ref + 空依赖 effect 会错过节点首次出现。 */
function useElementWidth() {
  const { useState, useRef, useCallback } = window.SnowAppPlugin.React;
  const roRef = useRef(null);
  const [width, setWidth] = useState(0);

  const ref = useCallback((node) => {
    if (roRef.current) {
      roRef.current.disconnect();
      roRef.current = null;
    }
    if (!node) return;
    const read = () => {
      const w = node.clientWidth || 0;
      setWidth((prev) => (prev === w ? prev : w));
    };
    read();
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(read);
      ro.observe(node);
      roRef.current = ro;
    }
  }, []);

  return [ref, width];
}

function clamp0(n) {
  return typeof n === "number" && isFinite(n) && n > 0 ? n : 0;
}

/** token 类别拆分（近似口径） */
function splitTokens(rec) {
  const ti = clamp0(rec.totalInputTokens);
  const cr = clamp0(rec.totalCacheReadInputTokens);
  const cw = clamp0(rec.totalCacheCreationInputTokens);
  const out = clamp0(rec.totalOutputTokens);
  return {
    nonCachedInput: Math.max(ti - cr, 0),
    cacheRead: cr,
    cacheWrite: cw,
    output: out,
  };
}

/** 按 token 桶与单价（元/百万 token）计算成本 */
function costOfTokens(tokens, price) {
  let c = 0;
  for (const cat of CATS) c += clamp0(tokens[cat.key]) * (clamp0(price && price[cat.priceKey]) || 0);
  return c / 1e6;
}

/** 按单价（元/百万 token）计算成本 */
function costOf(rec, price) {
  return costOfTokens(splitTokens(rec), price);
}

function emptyTokenBuckets() {
  return { nonCachedInput: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
}

function addTokenBuckets(target, src) {
  for (const cat of CATS) target[cat.key] += src[cat.key] || 0;
}

/** 人类可读 token：1.23B / 45.6M / 789k */
function fmtTokens(n) {
  if (typeof n !== "number" || !isFinite(n)) return "0";
  if (n >= 1e9) return (n / 1e9).toFixed(2) + "B";
  if (n >= 1e6) return (n / 1e6).toFixed(1) + "M";
  if (n >= 1e3) return Math.round(n / 1e3) + "k";
  return String(Math.round(n));
}

function fmtInt(n) {
  if (typeof n !== "number" || !isFinite(n)) return "0";
  return n.toLocaleString(UI_LOCALE);
}

/** 成本展示：统一两位小数（如 ¥117.50） */
function fmtCost(cur, c) {
  if (typeof c !== "number" || !isFinite(c) || c <= 0) return cur + "0.00";
  return cur + c.toFixed(2);
}

/** 成本精确值（千分位，最多 6 位小数，用于 Hover Tooltip） */
function fmtCostExact(cur, c) {
  if (typeof c !== "number" || !isFinite(c) || c <= 0) return cur + "0.00";
  const v = Math.round(c * 1e6) / 1e6;
  return cur + v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 6 });
}

/** 图表柱顶/坐标轴短金额 */
function fmtCostShort(cur, c) {
  if (typeof c !== "number" || !isFinite(c) || c <= 0) return cur + "0";
  if (c >= 10000) return cur + (c / 1000).toFixed(1) + "k";
  if (c >= 100) return cur + c.toFixed(0);
  if (c >= 10) return cur + c.toFixed(1);
  return cur + c.toFixed(2);
}

function fmtAxisAmount(v) {
  if (!(v > 0)) return "0";
  if (v >= 1000) return (v / 1000).toFixed(1) + "k";
  if (v >= 100) return v.toFixed(0);
  if (v >= 10) return v.toFixed(1);
  return v.toFixed(2);
}

function trimNum(n, maxDec) {
  if (typeof n !== "number" || !isFinite(n)) return "0";
  return String(Number(n.toFixed(maxDec)));
}

/** Y 轴刻度格式：Nice Scale 生成的整值，去掉无意义尾零 */
function fmtAxisTick(cur, v) {
  if (!(v > 0)) return cur + "0";
  if (v >= 1e6) return cur + trimNum(v / 1e6, 2) + "M";
  if (v >= 1e3) return cur + trimNum(v / 1e3, 2) + "k";
  if (v >= 100) return cur + trimNum(v, 0);
  if (v >= 1) return cur + trimNum(v, 2);
  if (v >= 0.01) return cur + trimNum(v, 4);
  return cur + trimNum(v, 6);
}

/** Nice Number 刻度：基于 1 / 2 / 2.5 / 5 × 10^n 步长，取 3–4 档（4–5 个刻度，含 0） */
function niceScale(maxValue) {
  if (!(maxValue > 0) || !isFinite(maxValue)) return { max: 0, step: 0, ticks: [0] };
  const rough = maxValue / 4;
  const exp = Math.floor(Math.log10(rough));
  const frac = rough / Math.pow(10, exp);
  const niceFrac = frac <= 1 ? 1 : frac <= 2 ? 2 : frac <= 2.5 ? 2.5 : frac <= 5 ? 5 : 10;
  const step = niceFrac * Math.pow(10, exp);
  const intervals = Math.max(1, Math.ceil(maxValue / step - 1e-9));
  const max = Number((step * intervals).toFixed(10));
  const ticks = [];
  for (let i = 0; i <= intervals; i++) ticks.push(Number((i * step).toFixed(10)));
  return { max, step, ticks };
}

/** 单价展示（每 100 万 token，2–4 位小数） */
function fmtPrice(n) {
  const v = Number(n);
  if (!isFinite(v) || v < 0) return "0.00";
  return v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
}

function fmtPct(num, den) {
  if (!den) return "0%";
  return ((num / den) * 100).toFixed(2) + "%";
}

/** 每日明细截断方向：未指定日期范围且超过 maxDays 天时，保留最近 maxDays 天（倒序截取后正序展示） */
function trimDailyRecent(days, maxDays, noExplicitRange) {
  const list = (Array.isArray(days) ? days : [])
    .slice()
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  if (!noExplicitRange || list.length <= maxDays) return list;
  const recent = list
    .slice()
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
    .slice(0, maxDays);
  return recent.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** Date → yyyy-MM-dd（本地时区） */
function isoDate(d) {
  const p = (x) => String(x).padStart(2, "0");
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
}

/* 时间预设（对齐官方用量页：今天 / 昨天 / 近 7 天 / 近 30 天 / 本月 / 上月 / 全部 / 自定义） */
const PRESETS = [
  { key: "today", labelKey: "preset.today", label: "今天" },
  { key: "yesterday", labelKey: "preset.yesterday", label: "昨天" },
  { key: "d7", labelKey: "preset.d7", label: "近 7 天" },
  { key: "d30", labelKey: "preset.d30", label: "近 30 天" },
  { key: "month", labelKey: "preset.month", label: "本月" },
  { key: "lastMonth", labelKey: "preset.lastMonth", label: "上月" },
  { key: "all", labelKey: "preset.all", label: "全部" },
  { key: "custom", labelKey: "preset.custom", label: "自定义" },
];

/** 预设 → 起止日期（yyyy-MM-dd，含端点；custom 用 fallback 当前输入；all 返回空串表示不限日期） */
function presetRange(p, fallbackFrom, fallbackTo) {
  const now = new Date();
  const today = isoDate(now);
  if (p === "all") return { from: "", to: "" };
  if (p === "today") return { from: today, to: today };
  if (p === "yesterday") {
    const d = new Date(now);
    d.setDate(d.getDate() - 1);
    const s = isoDate(d);
    return { from: s, to: s };
  }
  if (p === "d7" || p === "d30") {
    const n = p === "d7" ? 7 : 30;
    const d = new Date(now);
    d.setDate(d.getDate() - (n - 1));
    return { from: isoDate(d), to: today };
  }
  if (p === "month") return { from: isoDate(new Date(now.getFullYear(), now.getMonth(), 1)), to: today };
  if (p === "lastMonth") {
    return {
      from: isoDate(new Date(now.getFullYear(), now.getMonth() - 1, 1)),
      to: isoDate(new Date(now.getFullYear(), now.getMonth(), 0)),
    };
  }
  return { from: fallbackFrom || today, to: fallbackTo || today };
}

function normalizePrices(raw, locale) {
  const num = (v) => {
    const n = Number(v);
    return isFinite(n) && n >= 0 ? n : 0;
  };
  const mp = (o) => {
    const r = {};
    for (const k of ["input", "cacheRead", "cacheWrite", "output"]) r[k] = num(o && o[k]);
    return r;
  };
  const models = {};
  if (raw && raw.models && typeof raw.models === "object") {
    for (const m of Object.keys(raw.models)) models[m] = mp(raw.models[m]);
  }
  return {
    v: 1,
    currency: typeof (raw && raw.currency) === "string" && raw.currency ? raw.currency : defaultCurrencyFor(locale),
    defaultPrice: raw ? mp(raw.defaultPrice) : mp(BUILTIN_DEFAULT_PRICE),
    models,
  };
}

/** 自定义单价查找：先精确匹配，再按归一化模型名匹配（兼容 claude-opus-5.5 / claude-opus-5-5 等变体） */
function findCustomPrice(prices, model) {
  const models = prices && prices.models;
  if (!models) return null;
  if (models[model]) return models[model];
  const key = normModelName(model);
  if (!key) return null;
  for (const m of Object.keys(models)) {
    if (normModelName(m) === key) return models[m];
  }
  return null;
}

function priceFor(prices, model) {
  const tier = builtinTierFor(model);
  /* 官方价模型始终以官方价为准，避免历史 OpenRouter 同步写入的自定义单价覆盖官方价导致计费偏差 */
  if (tier && tier.official) {
    return { price: tier.price, offPeakPrice: tier.offPeakPrice, source: "builtin", official: true };
  }
  const custom = findCustomPrice(prices, model);
  if (custom) return { price: custom, offPeakPrice: null, source: "custom" };
  if (tier) return { price: tier.price, offPeakPrice: tier.offPeakPrice, source: "builtin" };
  const d = prices.defaultPrice || ZERO_P;
  const hasAny = d.input || d.cacheRead || d.cacheWrite || d.output;
  return { price: hasAny ? d : BUILTIN_DEFAULT_PRICE, offPeakPrice: null, source: "default" };
}

/* 发布价格快照给客户端脚本（读取方：snow-session-stats-pills）。
   幂等：节点按属性复用，内容没变不重写；localStorage 与 DOM 都失败时静默降级，
   不影响看板自身的成本计算。 */
function publishPriceBridge(prices) {
  let payload;
  try {
    payload = JSON.stringify(prices);
  } catch (e) {
    return;
  }
  try {
    window.localStorage.setItem(BRIDGE_KEY, payload);
  } catch (e) {
    /* 受限 origin / 隐私模式下 localStorage 不可用，属预期 */
  }
  try {
    let node = document.querySelector('script[type="application/json"][' + BRIDGE_ATTR + "]");
    if (!node) {
      node = document.createElement("script");
      node.type = "application/json";
      node.setAttribute(BRIDGE_ATTR, "");
      document.head.appendChild(node);
    }
    if (node.textContent !== payload) node.textContent = payload;
  } catch (e) {
    /* DOM 不可用时只保留 localStorage 通道 */
  }
}

/** CSV 字段转义：含逗号/引号/换行时加引号 */
function csvEsc(v) {
  const s = String(v === null || v === undefined ? "" : v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

/** 型号名归一化：小写并去掉全部非字母数字（"claude-fable-5-1" 与 "claude-fable-5.1" 归一后相同） */
function normModelName(s) {
  return String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

/* 项目筛选聚合（修复：宿主 usage 域的 directoryId 只作用于 records，summary/daily/models 均不接收，
   故按项目筛选时改由 records 聚合出 summary/daily/models，口径与宿主 SQL 对齐）；
   同时按北京时间峰谷分类累计每模型/每日的 peak / offPeak 桶，供峰谷计价与占比展示：
   - 错误口径：宿主为 status = 'error'（严格），records.status 同源，直接比对
   - 非缓存输入：宿主 summary 为 SUM(input_tokens) - SUM(cache_read_input_tokens)（下限 0），按记录逐条截断 */
const RECORD_STATUS_ERROR = "error";

function emptyPeriodBucket() {
  return { requests: 0, tokens: emptyTokenBuckets() };
}

/** 逐条记录聚合（records 已按 created_at DESC 返回，同一天记录相邻） */
function aggregateUsageRecords(records) {
  const empty = {
    totalRequests: 0, errorRequests: 0, totalInputTokens: 0, totalOutputTokens: 0,
    totalCacheCreationInputTokens: 0, totalCacheReadInputTokens: 0,
  };
  const summary = { ...empty };
  const byDate = new Map();
  const byModel = new Map();

  for (const r of records) {
    const rec = r || {};
    const input = clamp0(rec.inputTokens);
    const cacheRead = clamp0(rec.cacheReadInputTokens);
    const cacheWrite = clamp0(rec.cacheCreationInputTokens);
    const output = clamp0(rec.outputTokens);
    const isError = String(rec.status || "") === RECORD_STATUS_ERROR ? 1 : 0;
    const date = beijingDate(rec.createdAt) || "";
    const model = String(rec.model || "");
    const peak = isPeakTime(rec.createdAt);
    const tokens = splitTokens({
      totalInputTokens: input,
      totalOutputTokens: output,
      totalCacheReadInputTokens: cacheRead,
      totalCacheCreationInputTokens: cacheWrite,
    });

    summary.totalRequests += 1;
    summary.errorRequests += isError;
    summary.totalInputTokens += input;
    summary.totalOutputTokens += output;
    summary.totalCacheCreationInputTokens += cacheWrite;
    summary.totalCacheReadInputTokens += cacheRead;

    if (date) {
      let d = byDate.get(date);
      if (!d) {
        d = { ...empty, date, peak: emptyPeriodBucket(), offPeak: emptyPeriodBucket(), byModel: new Map() };
        byDate.set(date, d);
      }
      d.totalRequests += 1;
      d.errorRequests += isError;
      d.totalInputTokens += input;
      d.totalOutputTokens += output;
      d.totalCacheCreationInputTokens += cacheWrite;
      d.totalCacheReadInputTokens += cacheRead;
      const pb = peak ? d.peak : d.offPeak;
      pb.requests += 1;
      addTokenBuckets(pb.tokens, tokens);
      if (model) {
        let dm = d.byModel.get(model);
        if (!dm) {
          dm = { peak: emptyPeriodBucket(), offPeak: emptyPeriodBucket() };
          d.byModel.set(model, dm);
        }
        const mb = peak ? dm.peak : dm.offPeak;
        mb.requests += 1;
        addTokenBuckets(mb.tokens, tokens);
      }
    }
    if (model) {
      let m = byModel.get(model);
      if (!m) {
        m = { ...empty, model, peak: emptyPeriodBucket(), offPeak: emptyPeriodBucket() };
        byModel.set(model, m);
      }
      m.totalRequests += 1;
      m.errorRequests += isError;
      m.totalInputTokens += input;
      m.totalOutputTokens += output;
      m.totalCacheCreationInputTokens += cacheWrite;
      m.totalCacheReadInputTokens += cacheRead;
      const pb = peak ? m.peak : m.offPeak;
      pb.requests += 1;
      addTokenBuckets(pb.tokens, tokens);
    }
  }

  return {
    summary,
    daily: Array.from(byDate.values())
      .map((d) => ({ ...d, byModel: Object.fromEntries(d.byModel) }))
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)),
    models: Array.from(byModel.values()),
  };
}

/** 由 conversations 元数据域的项目会话列表构建父子关系：
    - roots 仅保留顶层会话（无 parentConversationId，且不是 sub_agent / workflow_node）
    - collect(rootId) 递归收集该会话及其全部后代（子代理、蜂群工作者、工作流节点会话）
    - 若宿主字段缺失导致 roots 为空，则逐级回退，保证仍有可选会话。 */
function buildConversationTree(items) {
  const list = Array.isArray(items)
    ? items.filter((c) => c && typeof c.conversationId === "string" && c.conversationId)
    : [];
  const byId = new Map();
  const childrenByParent = new Map();
  for (const c of list) {
    byId.set(c.conversationId, c);
    const pid = typeof c.parentConversationId === "string" ? c.parentConversationId : "";
    if (!pid) continue;
    if (!childrenByParent.has(pid)) childrenByParent.set(pid, []);
    childrenByParent.get(pid).push(c.conversationId);
  }
  const collect = (rootId) => {
    const out = new Set();
    if (!rootId) return out;
    const stack = [rootId];
    while (stack.length) {
      const cur = stack.pop();
      if (out.has(cur)) continue;
      out.add(cur);
      const kids = childrenByParent.get(cur) || [];
      for (const k of kids) if (!out.has(k)) stack.push(k);
    }
    return out;
  };
  let roots = list.filter((c) => !c.parentConversationId && c.conversationType !== "sub_agent" && c.conversationType !== "workflow_node");
  if (!roots.length) roots = list.filter((c) => !c.parentConversationId);
  if (!roots.length) roots = list.filter((c) => c.conversationType !== "sub_agent" && c.conversationType !== "workflow_node");
  if (!roots.length) roots = list;
  const rootRows = roots.map((c) => ({
    ...c,
    descendantCount: Math.max(0, collect(c.conversationId).size - 1),
  }));
  const rootIds = new Set(rootRows.map((c) => c.conversationId));
  return { list, byId, childrenByParent, collect, roots: rootRows, rootIds };
}

/* records 聚合结果缓存：每 5 秒轮询先用 limit=1 的轻量探测取「总数 + 最新记录 id」做签名，
   签名未变（无新增/删除记录）时直接复用上次全量聚合，避免重复翻页扫描。 */
const RECORDS_AGG_CACHE_MAX = 20;
const recordsAggCache = new Map();

function recordsCacheKey(parts, convKey) {
  return JSON.stringify([parts.since || "", parts.until || "", parts.profileName || "", parts.directoryId || "", convKey || ""]);
}

function recordsSignature(total, items) {
  const first = items && items[0] ? String(items[0].id || "") + "|" + String(items[0].createdAt || "") : "";
  return String(total) + ":" + first;
}

function getCachedRecordsAgg(key, sig) {
  const hit = recordsAggCache.get(key);
  if (!hit || hit.sig !== sig) return null;
  return hit;
}

function putCachedRecordsAgg(key, sig, agg, truncated) {
  recordsAggCache.set(key, { sig, agg, truncated });
  if (recordsAggCache.size > RECORDS_AGG_CACHE_MAX) {
    const oldest = recordsAggCache.keys().next();
    if (!oldest.done) recordsAggCache.delete(oldest.value);
  }
}

function invalidateRecordsAgg() {
  recordsAggCache.clear();
}

/** 按时间倒序分页拉取 records（records 无时间参数，但按 created_at DESC 排序）：
    早于 since 即停止翻页；晚于 until 的记录跳过（如「上月」等历史区间，更新的记录需剔除）。
    返回 { items, truncated }；usage 域被拒绝时抛出带 denied 标记的错误，交由调用方提示。 */
async function fetchRecordsInRange(api, params, since, until) {
  const PAGE = 500;
  const HARD_CAP = 40000; // 安全上限：40000 条约占 7MB 内存，避免异常数据拖垮面板
  const items = [];
  let offset = 0;
  let truncated = false;

  for (;;) {
    const res = await api.metadata.get(["usage"], { params: { ...params, limit: PAGE, offset } });
    if (res && res.denied && res.denied.usage) {
      const err = new Error("usage domain denied");
      err.deniedUsage = true;
      throw err;
    }
    const usage = res && res.domains && res.domains.usage;
    const page = usage && usage.records && Array.isArray(usage.records.items) ? usage.records.items : [];
    if (!page.length) break;

    let reachedBoundary = false;
    for (const r of page) {
      const createdAt = String((r && r.createdAt) || "");
      /* 晚于结束边界：跳过（排序为 DESC，这些记录出现在页面前部） */
      if (until && createdAt && createdAt > until) continue;
      /* 早于起始边界：后续记录更早，直接停止 */
      if (since && createdAt && createdAt < since) { reachedBoundary = true; break; }
      items.push(r);
    }
    if (reachedBoundary) break;
    if (page.length < PAGE) break; // 已到末尾

    offset += PAGE;
    if (items.length >= HARD_CAP) { truncated = true; break; }
  }

  return { items, truncated };
}

/** 按筛选参数取 records 聚合结果（带签名缓存）：先用 limit=1 探测总数与最新记录 id，
    签名未变直接复用缓存；否则分页拉取全量记录并按北京时间峰谷桶聚合。
    convIds 为会话筛选的会话 ID 集合（含子代理/蜂群后代）；传入时仅聚合这些会话的记录。 */
async function aggregateRecordsForParams(api, params, since, until, probeUsage, convIds) {
  let usage = probeUsage;
  if (!usage) {
    const res = await api.metadata.get(["usage"], { params: { ...params, limit: 1, offset: 0 } });
    if (res && res.denied && res.denied.usage) {
      const err = new Error("usage domain denied");
      err.deniedUsage = true;
      throw err;
    }
    usage = (res && res.domains && res.domains.usage) || null;
  }
  const rec = usage && usage.records ? usage.records : null;
  const total = rec && typeof rec.total === "number" ? rec.total : 0;
  const firstItems = rec && Array.isArray(rec.items) ? rec.items : [];
  const sig = recordsSignature(total, firstItems);
  const convKey = convIds ? Array.from(convIds).sort().join(",") : "";
  const key = recordsCacheKey(params, convKey);
  const hit = getCachedRecordsAgg(key, sig);
  if (hit) return { agg: hit.agg, truncated: hit.truncated };
  const { items, truncated } = await fetchRecordsInRange(api, params, since, until);
  const scoped = convIds
    ? items.filter((r) => convIds.has(String((r && r.conversationId) || "")))
    : items;
  const agg = { ...aggregateUsageRecords(scoped), hasPeriodSplit: true };
  putCachedRecordsAgg(key, sig, agg, truncated);
  return { agg, truncated };
}

/** 拉取某项目下出现过的档案名（用于按项目收窄档案下拉选项，使「选项 = 可用值」）：
    records 无 GROUP BY 能力，故分页扫描该项目记录并按出现次数汇总；受 HARD_CAP 限制，超限返回已收集部分。
    同时返回该项目记录总数（count），供缓存做「数据是否变化」的廉价校验。 */
async function fetchProjectProfileNames(api, directoryId) {
  const PAGE = 500;
  const HARD_CAP = 40000;
  const counts = new Map();
  let offset = 0;
  let scanned = 0;
  let truncated = false;
  let total = null;

  for (;;) {
    const res = await api.metadata.get(["usage"], { params: { directoryId, limit: PAGE, offset } });
    if (res && res.denied && res.denied.usage) {
      const err = new Error("usage domain denied");
      err.deniedUsage = true;
      throw err;
    }
    const usage = res && res.domains && res.domains.usage;
    const page = usage && usage.records && Array.isArray(usage.records.items) ? usage.records.items : [];
    if (total === null && usage && usage.records && typeof usage.records.total === "number") {
      total = usage.records.total;
    }
    if (!page.length) break;

    for (const r of page) {
      const name = String((r && r.apiProfileName) || "").trim();
      if (name) counts.set(name, (counts.get(name) || 0) + 1);
    }
    scanned += page.length;
    if (page.length < PAGE) break; // 已到末尾

    offset += PAGE;
    if (scanned >= HARD_CAP) { truncated = true; break; }
  }

  return {
    /* 按记录量降序，与宿主 listUsageProfileNames 的排序口径一致 */
    names: Array.from(counts.entries()).sort((a, b) => b[1] - a[1]).map(([n]) => n),
    truncated,
    count: total === null ? scanned : total,
  };
}

/* 项目档案名缓存：档案集合是「该项目历史用过的档案」，变化很慢，故按项目缓存并设 TTL。
   目的：项目筛选下 5s 轮询不再重复全量扫描该项目 records（原先每轮都扫，大项目达 7 页 IPC）。
   失效条件：TTL 到期、记录总数变化（新增/删除记录后档案名可能变化）、或显式 invalidate。
   模块级存储：面板重挂载（切标签/重开）后仍可复用，不因组件卸载而失效。 */
const DIR_PROFILES_TTL_MS = 10 * 60 * 1000; // 10 分钟
const DIR_PROFILES_CACHE_MAX = 50; // 项目数上限保护，超出时淘汰最旧条目
const dirProfilesCache = new Map(); // directoryId -> { names, truncated, at, count }
const dirProfilesInflight = new Map(); // directoryId -> Promise（并发去重）

function getCachedDirProfiles(dir) {
  const hit = dirProfilesCache.get(dir);
  if (!hit) return null;
  if (Date.now() - hit.at > DIR_PROFILES_TTL_MS) {
    dirProfilesCache.delete(dir);
    return null;
  }
  return hit;
}

/** 使某项目的档案名缓存失效（用户点「立即刷新」时调用，便于新档案名立刻出现） */
function invalidateDirProfiles(dir) {
  if (dir) dirProfilesCache.delete(dir);
}

function putDirProfilesCache(dir, value) {
  dirProfilesCache.set(dir, value);
  if (dirProfilesCache.size > DIR_PROFILES_CACHE_MAX) {
    /* Map 保持插入顺序，删除最早的条目 */
    const oldest = dirProfilesCache.keys().next();
    if (!oldest.done) dirProfilesCache.delete(oldest.value);
  }
}

/** 带缓存的档案名拉取。
    缓存有效期内先用 limit=1 取一次记录总数做廉价校验（1 次 IPC）：
    总数未变 → 直接复用缓存（不扫描）；总数变化 → 重新全量扫描并更新缓存。 */
async function fetchProjectProfileNamesCached(api, directoryId) {
  const hit = getCachedDirProfiles(directoryId);
  if (hit) {
    const probe = await api.metadata.get(["usage"], { params: { directoryId, limit: 1, offset: 0 } });
    const usage = probe && probe.domains && probe.domains.usage;
    const total = usage && usage.records && typeof usage.records.total === "number" ? usage.records.total : null;
    /* 校验请求失败或宿主未返回 total：保守复用缓存（避免每轮退化为全量扫描） */
    if (total === null || total === hit.count) {
      return { names: hit.names, truncated: hit.truncated };
    }
    dirProfilesCache.delete(directoryId); // 数据已变化，丢弃旧缓存
  }

  const pending = dirProfilesInflight.get(directoryId);
  if (pending) return pending;

  const p = fetchProjectProfileNames(api, directoryId).then(
    (res) => {
      dirProfilesInflight.delete(directoryId);
      putDirProfilesCache(directoryId, { names: res.names, truncated: res.truncated, at: Date.now(), count: res.count });
      return res;
    },
    (err) => {
      dirProfilesInflight.delete(directoryId);
      throw err;
    }
  );
  dirProfilesInflight.set(directoryId, p);
  return p;
}

/* ---------- 自绘 tooltip 浮层 ----------
   原生 title 的弹出框由系统渲染（深色主题下配色不可控），且约 1 秒后才出现；
   改为「事件委托 + 单例浮层」：元素只需声明 data-ucx-tip="提示文本"，浮层由面板根容器统一托管，
   即时显示、配色接入宿主主题变量（与下拉浮层同一套视觉语言）。
   浮层用 position: fixed，避免被 ucx-table-wrap 等 overflow 容器裁剪；pointer-events: none，不干扰点击。 */
function useUcxTooltip() {
  const R = window.SnowAppPlugin.React;
  const { useState, useRef, useEffect } = R;
  /* useLayoutEffect 缺失时退回 useEffect（只影响浮层首帧定位时机，不影响功能） */
  const useLayoutEffect = R.useLayoutEffect || R.useEffect;
  const [tip, setTip] = useState(null); // { text, rect, left, top, place, want, corrected }
  const layerRef = useRef(null);
  const hideTimerRef = useRef(null);
  const activeElRef = useRef(null); // 当前正在提示的元素，避免同一元素内部移动时重复触发

  const findTipEl = (target) => (target && target.closest ? target.closest("[data-ucx-tip]") : null);

  const showFrom = (el) => {
    const text = el.getAttribute("data-ucx-tip");
    if (!text) return;
    if (hideTimerRef.current) { clearTimeout(hideTimerRef.current); hideTimerRef.current = null; }
    if (activeElRef.current === el) return; // 同一元素（或其子节点间移动）不重算
    activeElRef.current = el;
    const rect = el.getBoundingClientRect();
    setTip({ text, rect, left: rect.left + rect.width / 2, top: rect.bottom + 8, place: "bottom", want: null, corrected: false });
  };

  /* 隐藏延到下一个任务：若紧接着进入另一个带提示的元素，showFrom 会取消本次隐藏，避免闪烁 */
  const scheduleHide = () => {
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    hideTimerRef.current = setTimeout(() => {
      hideTimerRef.current = null;
      activeElRef.current = null;
      setTip(null);
    }, 0);
  };

  const tooltipProps = {
    onMouseOver: (e) => { const el = findTipEl(e.target); if (el) showFrom(el); },
    onMouseOut: (e) => {
      const el = findTipEl(e.target);
      if (!el) return;
      const to = e.relatedTarget;
      if (to && el.contains(to)) return; // 仍在同一元素内部移动，不隐藏
      scheduleHide();
    },
    onFocus: (e) => { const el = findTipEl(e.target); if (el) showFrom(el); },
    onBlur: (e) => { if (findTipEl(e.target)) scheduleHide(); },
  };

  /* 定位分两阶段，避免与宿主祖先的 transform/filter 打架：
     阶段一：按浮层实测尺寸定目标位置（上下翻转 + 视口夹取），只在首次定位时算一次；
     阶段二：目标生效后实测真实落点，用「目标 - 实际」差值补偿。
     宿主祖先若带 transform/filter，fixed 的包含块会被换成该祖先，left/top 会整体偏移；无偏移时差值为 0，不产生额外渲染。 */
  useLayoutEffect(() => {
    if (!tip || !layerRef.current) return;
    const box = layerRef.current.getBoundingClientRect();
    const r = tip.rect;
    const margin = 8;

    if (!tip.want) {
      let place = "bottom";
      let top = r.bottom + margin;
      if (r.bottom + margin + box.height > window.innerHeight && r.top - margin - box.height >= margin) {
        place = "top";
        top = r.top - margin - box.height;
      }
      top = Math.max(margin, Math.min(top, window.innerHeight - margin - box.height));
      const half = box.width / 2;
      const left = Math.max(margin + half, Math.min(window.innerWidth - margin - half, r.left + r.width / 2));
      setTip({ ...tip, want: { left, top, place }, left, top, place });
      return;
    }

    if (!tip.corrected) {
      const dx = tip.want.left - (box.left + box.width / 2);
      const dy = tip.want.top - box.top;
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
        setTip({ ...tip, corrected: true, left: tip.want.left + dx, top: tip.want.top + dy });
      }
    }
  }, [tip]);

  /* 滚动 / 尺寸变化后原坐标失效，直接隐藏，避免浮层停在错误位置 */
  useEffect(() => {
    if (!tip) return undefined;
    const hide = () => { activeElRef.current = null; setTip(null); };
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, [tip]);

  useEffect(() => () => { if (hideTimerRef.current) clearTimeout(hideTimerRef.current); }, []);

  const tooltipNode = tip
    ? h("div", {
        ref: layerRef,
        className: "ucx-tooltip",
        style: { left: tip.left + "px", top: tip.top + "px" },
      }, tip.text)
    : null;

  return { tooltipProps, tooltipNode };
}

/* ---------- 自定义下拉（issue #4） ----------
   原生 select 的展开列表由系统渲染，深色主题下选项不可见；
   改为 button 触发器 + 绝对定位面板结构，配色接入宿主主题 CSS 变量（style.css 兜底回退值）。 */
function UcxSelect({ value, onChange, options, tip, disabled }) {
  const { useState, useRef, useEffect } = window.SnowAppPlugin.React;
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDocMouseDown = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    const onKeyDown = (e) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (disabled && open) setOpen(false);
  }, [disabled, open]);

  const current = options.find((o) => o.value === value);
  const isOpen = open && !disabled;
  return h("div", { className: "ucx-select", ref, "data-ucx-tip": tip },
    h("button", {
      type: "button",
      className: "ucx-select-trigger",
      disabled: !!disabled,
      onClick: () => { if (!disabled) setOpen((v) => !v); },
      "aria-haspopup": "listbox",
      "aria-expanded": isOpen,
    },
      h("span", { className: "ucx-select-trigger-label" }, current ? current.label : value),
      h("span", { className: "ucx-select-trigger-icon" + (isOpen ? " ucx-select-trigger-icon-open" : "") },
        icon("ChevronDown", 14))
    ),
    isOpen
      ? h("div", { className: "ucx-select-dropdown", role: "listbox" },
          options.map((o) =>
            h("div", {
              key: o.value,
              className: "ucx-select-item" + (o.value === value ? " ucx-select-item-active" : ""),
              role: "option",
              "aria-selected": o.value === value,
              onClick: () => {
                setOpen(false);
                if (o.value !== value) onChange(o.value);
              },
            }, o.label)
          )
        )
      : null
  );
}

/* ---------- 主组件 ---------- */

export default function UsageCostPanel({ api }) {
  const { useState, useEffect, useRef, useCallback } = window.SnowAppPlugin.React;

  /* 注入界面语言与取词函数（每次渲染刷新，供模块级工具函数使用） */
  UI_LOCALE = api.locale || "zh-CN";
  T = (key, def, values) => api.t(key, { defaultValue: def, values });

  const [preset, setPreset] = useState("d30");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [profileFilter, setProfileFilter] = useState("");
  const [dirFilter, setDirFilter] = useState("");
  const [convFilter, setConvFilter] = useState("");
  /* 项目会话列表：{ dir, items, loading, denied }；dir 与当前 dirFilter 不一致表示尚未加载 */
  const [convData, setConvData] = useState({ dir: "", items: [], loading: false, denied: false });
  const [projects, setProjects] = useState([]);
  const [profileNames, setProfileNames] = useState([]);
  /* 项目维度的档案名：{ dir, names }；dir 与当前 dirFilter 不一致表示该项目尚未扫描完成（names 为 null） */
  const [dirProfiles, setDirProfiles] = useState({ dir: "", names: null });
  const [filterMsg, setFilterMsg] = useState(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [usage, setUsage] = useState(null);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [errMsg, setErrMsg] = useState(null);
  const [lastUpdated, setLastUpdated] = useState(null);
  /* 筛选条件是否已从存储恢复：未恢复前禁止持久化，避免默认值覆盖已保存的筛选（修复 2） */
  const [hydrated, setHydrated] = useState(false);

  const [prices, setPrices] = useState(() => normalizePrices(null, UI_LOCALE));
  const [priceEdit, setPriceEdit] = useState(null); // 字符串态编辑缓冲
  const [saveMsg, setSaveMsg] = useState(null); // { text, ok }
  const [syncing, setSyncing] = useState(false);

  const [includeDaily, setIncludeDaily] = useState(false);
  const [actionMsg, setActionMsg] = useState(null); // 导出/复制反馈 { text, ok }
  const [exportOpen, setExportOpen] = useState(false);
  const [priceOpen, setPriceOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const exportRef = useRef(null);
  const convDeniedRef = useRef("");

  /* 自绘 tooltip 浮层：挂在根容器上做事件委托，替代全部原生 title */
  const { tooltipProps, tooltipNode } = useUcxTooltip();

  const aliveRef = useRef(true);
  useEffect(() => () => { aliveRef.current = false; }, []);

  /* 导出 Popover：点击外部或按 Esc 关闭 */
  useEffect(() => {
    if (!exportOpen) return undefined;
    const onDown = (e) => {
      if (exportRef.current && !exportRef.current.contains(e.target)) setExportOpen(false);
    };
    const onKey = (e) => {
      if (e.key === "Escape") setExportOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [exportOpen]);

  /* 图表容器宽度：用于按可用宽度自适应标签密度（修复 4） */
  const [chartRef, chartWidthPx] = useElementWidth();

  /* 价格加载（挂载一次） */
  useEffect(() => {
    let done = false;
    (async () => {
      let raw = null;
      try {
        raw = await api.storage.getJson(PRICES_KEY, null);
      } catch (e) {
        api.log(T("log.readPrices", "读取价格配置失败:"), e);
      }
      if (done || !aliveRef.current) return;
      const p = normalizePrices(raw, UI_LOCALE);
      setPrices(p);
      setPriceEdit(toEdit(p));
      publishPriceBridge(p);
    })();
    return () => { done = true; };
  }, [api]);

  /* 筛选条件恢复（挂载一次；相对预设按当天重算起止，custom 恢复保存的日期） */
  useEffect(() => {
    let done = false;
    (async () => {
      let saved = null;
      try {
        saved = await api.storage.getJson(FILTER_KEY, null);
      } catch (e) {
        api.log(T("log.readFilter", "读取筛选配置失败:"), e);
      }
      if (done || !aliveRef.current) return;
      if (saved) {
        const sp = typeof saved.preset === "string" && PRESETS.some((x) => x.key === saved.preset) ? saved.preset : null;
        const sf = typeof saved.dateFrom === "string" ? saved.dateFrom : "";
        const st = typeof saved.dateTo === "string" ? saved.dateTo : "";
        if (sp && sp !== "custom") {
          setPreset(sp);
          const r = presetRange(sp, sf, st);
          setDateFrom(r.from);
          setDateTo(r.to);
        } else if (sp === "custom") {
          setPreset("custom");
          setDateFrom(sf);
          setDateTo(st);
        }
        if (typeof saved.profileFilter === "string") setProfileFilter(saved.profileFilter);
        if (typeof saved.dirFilter === "string") setDirFilter(saved.dirFilter);
        if (typeof saved.convFilter === "string") setConvFilter(saved.convFilter);
      }
      /* 恢复完成（含无存档情形）后才允许持久化，确保首帧默认值不会覆盖已保存的筛选 */
      setHydrated(true);
    })();
    return () => { done = true; };
  }, [api]);

  /* 筛选条件持久化（hydrated 为 true 后才写入，避免与恢复 effect 竞态） */
  useEffect(() => {
    if (!hydrated) return;
    api.storage.setJson(FILTER_KEY, { preset, dateFrom, dateTo, profileFilter, dirFilter, convFilter }).catch(() => {});
  }, [api, hydrated, preset, dateFrom, dateTo, profileFilter, dirFilter, convFilter]);

  function toEdit(p) {
    const mp = (o) => {
      const r = {};
      for (const k of ["input", "cacheRead", "cacheWrite", "output"]) r[k] = String(o[k]);
      return r;
    };
    const models = {};
    for (const m of Object.keys(p.models)) {
      if (isOfficialModel(m)) continue;
      models[m] = mp(p.models[m]);
    }
    return { currency: p.currency, defaultPrice: mp(p.defaultPrice), models };
  }

  /* usage 拉取 + 5s 轮询（筛选条件 / refreshTick 变化即重拉） */
  useEffect(() => {
    let stopped = false;
    let timer = null;

    const pull = async () => {
      const r = presetRange(preset, dateFrom, dateTo);
      /* since/until 必须用空格分隔的完整时间戳：usage 域经 IPC 直接进入 SQL 字符串比较，
         DB 中 created_at 为 "YYYY-MM-DD HH:MM:SS"（空格分隔），T 分隔或纯日期都会导致边界丢数据（issue #5）。
         「全部日期」无起止输入（r.from/r.to 为空串），改用极早/极晚边界覆盖全量记录 */
      const since = r.from ? r.from + " 00:00:00" : ALL_TIME_SINCE;
      const until = r.to ? r.to + " 23:59:59" : ALL_TIME_UNTIL;
      const params = { since, until };
      if (profileFilter) params.profileName = profileFilter;
      /* 会话筛选依赖当前项目会话列表：列表尚未加载时短暂等待，避免先展示未过滤数据 */
      if (dirFilter && convFilter && convData.dir !== dirFilter) {
        if (!stopped) timer = setTimeout(pull, 150);
        return;
      }
      const convTree = dirFilter && convData.dir === dirFilter ? buildConversationTree(convData.items) : null;
      const selectedConvIds = convFilter && convTree && convTree.rootIds.has(convFilter)
        ? convTree.collect(convFilter)
        : null;
      try {
        let nextUsage;
        let nextTruncated = false;
        if (dirFilter) {
          /* 按项目/会话筛选：宿主 summary/daily/models 不接受 directoryId/conversationId，
             改由 records 聚合，使汇总卡、每日图表、模型成本表与筛选保持一致 */
          const aggParams = { ...params, directoryId: dirFilter };
          const { agg, truncated } = await aggregateRecordsForParams(api, aggParams, since, until, null, selectedConvIds);
          nextUsage = agg;
          nextTruncated = truncated;
        } else {
          const u = await api.metadata.get(["usage"], { params: { ...params, limit: 1, offset: 0 } });
          if (u && u.denied && u.denied.usage) {
            if (stopped) return;
            setErrMsg(T("state.denied", "usage 域读取被拒（缺少隐私声明授权），无法展示成本数据。"));
            setUsage(null);
            setLoading(false);
            timer = setTimeout(pull, POLL_MS);
            return;
          }
          const host = (u && u.domains && u.domains.usage) || null;
          const hostModels = host && Array.isArray(host.models) ? host.models : [];
          /* 含官方峰谷价模型（DeepSeek flash 系列）时必须按记录聚合，才能逐条按北京时间判定峰谷 */
          const needsRecords = hostModels.some((m) => {
            const tier = builtinTierFor(m && m.model);
            return !!(tier && tier.offPeakPrice);
          });
          if (needsRecords) {
            const { agg, truncated } = await aggregateRecordsForParams(api, params, since, until, host);
            nextUsage = agg;
            nextTruncated = truncated;
          } else {
            nextUsage = host;
          }
        }
        if (stopped) return;
        setUsage(nextUsage);
        setTruncated(nextTruncated);
        setErrMsg(null);
        setLastUpdated(new Date());
      } catch (e) {
        if (stopped) return;
        if (e && e.deniedUsage) {
          setErrMsg(T("state.denied", "usage 域读取被拒（缺少隐私声明授权），无法展示成本数据。"));
        } else {
          setErrMsg(T("state.loadError", "读取使用量数据失败：{{error}}", { error: e && e.message ? e.message : String(e) }));
        }
        setUsage(null);
      }
      if (stopped) return;
      setLoading(false);
      timer = setTimeout(pull, POLL_MS);
    };

    pull();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [api, preset, dateFrom, dateTo, profileFilter, dirFilter, convFilter, convData, refreshTick]);

  /* 项目下拉选项 + 档案下拉选项：挂载时拉一次，之后每 60s 刷新
     （档案名独立于当前筛选，避免按项目筛选时聚合结果把下拉选项收窄） */
  useEffect(() => {
    let stopped = false;
    let timer = null;

    const pullFilters = async () => {
      try {
        const [p, u] = await Promise.all([
          api.metadata.get(["projects"], {}),
          api.metadata.get(["usage"], {}),
        ]);
        if (stopped) return;
        const dirs = p && p.domains && p.domains.projects && Array.isArray(p.domains.projects.directories)
          ? p.domains.projects.directories
          : [];
        setProjects(dirs);
        const names = u && u.domains && u.domains.usage && Array.isArray(u.domains.usage.profileNames)
          ? u.domains.usage.profileNames
          : [];
        setProfileNames(names);
      } catch (e) {
        if (stopped) return;
        api.log(T("log.readFilters", "读取项目/档案列表失败:"), e);
      }
      if (stopped) return;
      timer = setTimeout(pullFilters, PROJECTS_POLL_MS);
    };

    pullFilters();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [api]);

  /* 按项目收窄档案下拉选项（使「选项 = 该项目下真实可用值」）：
     项目变化或点刷新时读取该项目档案名。缓存有效期内只做一次轻量总数校验（1 次 IPC），
     总数未变则复用缓存、不重复全量扫描；扫描完成前该项目的选项视为「未知」（names 为 null）。 */
  useEffect(() => {
    let stopped = false;
    if (!dirFilter) {
      setDirProfiles({ dir: "", names: null });
      return undefined;
    }
    (async () => {
      try {
        const { names, truncated } = await fetchProjectProfileNamesCached(api, dirFilter);
        if (stopped || !aliveRef.current) return;
        setDirProfiles({ dir: dirFilter, names, truncated });
      } catch (e) {
        if (stopped || !aliveRef.current) return;
        api.log(T("log.readDirProfiles", "读取项目档案列表失败:"), e);
        setDirProfiles({ dir: dirFilter, names: [] });
      }
    })();
    return () => { stopped = true; };
  }, [api, dirFilter, refreshTick]);

  /* 项目变化导致已选档案不在新项目可用集合内时，自动重置为「全部档案」并提示（避免误导性空结果） */
  useEffect(() => {
    if (!dirFilter || !profileFilter) return;
    if (dirProfiles.dir !== dirFilter || dirProfiles.names === null) return; // 仍在扫描，先不判定
    if (dirProfiles.names.indexOf(profileFilter) >= 0) return;
    setProfileFilter("");
    setFilterMsg(T("filter.profileReset", "该档案在当前项目下没有记录，已重置为「全部档案」。"));
  }, [dirFilter, profileFilter, dirProfiles]);

  /* 项目会话列表（用于按会话筛选，含子代理/蜂群后代）：
     仅在已选项目时读取 conversations 元数据域；项目变化或点刷新时重拉，每 60s 刷新一次。 */
  useEffect(() => {
    let stopped = false;
    let timer = null;
    if (!dirFilter) {
      setConvData({ dir: "", items: [], loading: false, denied: false });
      return undefined;
    }
    setConvData((prev) => (prev.dir === dirFilter
      ? { ...prev, loading: true }
      : { dir: dirFilter, items: [], loading: true, denied: false }));

    const loadConversations = async () => {
      try {
        const res = await api.metadata.get(["conversations"], { params: { directoryId: dirFilter } });
        if (stopped || !aliveRef.current) return;
        if (res && res.denied && res.denied.conversations) {
          setConvData({ dir: dirFilter, items: [], loading: false, denied: true });
          if (convDeniedRef.current !== dirFilter) {
            convDeniedRef.current = dirFilter;
            setFilterMsg(T("filter.convDenied", "会话列表读取被拒（缺少 conversations 隐私声明），已跳过会话筛选。"));
          }
          return;
        }
        const c = res && res.domains && res.domains.conversations;
        const items = c && Array.isArray(c.items) ? c.items : [];
        setConvData({ dir: dirFilter, items, loading: false, denied: false });
      } catch (e) {
        if (stopped || !aliveRef.current) return;
        api.log(T("log.readConversations", "读取项目会话列表失败:"), e);
        setConvData({ dir: dirFilter, items: [], loading: false, denied: false });
      }
    };

    loadConversations();
    timer = setInterval(loadConversations, PROJECTS_POLL_MS);
    return () => {
      stopped = true;
      if (timer) clearInterval(timer);
    };
  }, [api, dirFilter, refreshTick]);

  /* 已选会话不在当前项目会话列表内（或未选项目）时自动重置为「全部会话」 */
  useEffect(() => {
    if (!dirFilter) {
      if (convFilter) setConvFilter("");
      return;
    }
    if (!convFilter) return;
    if (convData.dir !== dirFilter || convData.loading) return;
    if (convData.denied) {
      setConvFilter("");
      return;
    }
    const tree = buildConversationTree(convData.items);
    if (tree.rootIds.has(convFilter)) return;
    setConvFilter("");
    setFilterMsg(T("filter.convReset", "该会话在当前项目下不存在，已重置为「全部会话」。"));
  }, [dirFilter, convFilter, convData]);

  /* 提示自动消失 */
  useEffect(() => {
    if (!filterMsg) return undefined;
    const t = setTimeout(() => { if (aliveRef.current) setFilterMsg(null); }, 4000);
    return () => clearTimeout(t);
  }, [filterMsg]);

  /* ---------- 派生数据 ---------- */

  /* 档案下拉选项：
     - 未选项目：全库档案名（profileNames）
     - 已选项目且扫描完成：该项目下出现过的档案名（dirProfiles.names）
     - 已选项目但扫描未完成：回退全库名，避免下拉短暂为空（此时若选中项不适用，由重置 effect 兜底） */
  const profileOptions = (() => {
    if (!dirFilter) return profileNames;
    if (dirProfiles.dir === dirFilter && Array.isArray(dirProfiles.names)) return dirProfiles.names;
    return profileNames;
  })();

  /* 会话下拉选项：仅列顶层会话，标签标明自动包含的子代理/蜂群/工作流节点子会话数量 */
  const convTree = buildConversationTree(convData.dir === dirFilter ? convData.items : []);
  const convOptions = (() => {
    const opts = [{ value: "", label: T("filter.allConversations", "全部会话") }];
    for (const c of convTree.roots) {
      const title = String(c.title || c.lastMessagePreview || c.conversationId || "").trim() || c.conversationId;
      const label = c.descendantCount > 0
        ? T("filter.convWithChildren", "{{title}} · 含 {{count}} 子会话", { title, count: c.descendantCount })
        : title;
      opts.push({ value: c.conversationId, label });
    }
    if (convFilter && !opts.some((o) => o.value === convFilter)) {
      opts.push({
        value: convFilter,
        label: convData.loading ? T("filter.convLoading", "加载会话…") : convFilter,
      });
    }
    return opts;
  })();

  const models = (usage && Array.isArray(usage.models) ? usage.models : []).slice();
  const hasPeriodSplit = !!(usage && usage.hasPeriodSplit);

  const modelRows = models
    .map((m) => {
      const pf = priceFor(prices, m.model);
      const peakPrice = pf.price;
      const offPeakPrice = pf.offPeakPrice || pf.price;
      const tokens = splitTokens(m);
      const split = hasPeriodSplit && m.peak && m.offPeak;
      const peakTokens = split ? m.peak.tokens : null;
      const offPeakTokens = split ? m.offPeak.tokens : null;
      const peakCost = split ? costOfTokens(peakTokens, peakPrice) : 0;
      const offPeakCost = split ? costOfTokens(offPeakTokens, offPeakPrice) : 0;
      const cost = split ? peakCost + offPeakCost : costOfTokens(tokens, peakPrice);
      const cacheSavings = split
        ? (peakTokens.cacheRead * Math.max(0, clamp0(peakPrice.input) - clamp0(peakPrice.cacheRead)) +
            offPeakTokens.cacheRead * Math.max(0, clamp0(offPeakPrice.input) - clamp0(offPeakPrice.cacheRead))) / 1e6
        : tokens.cacheRead * Math.max(0, clamp0(peakPrice.input) - clamp0(peakPrice.cacheRead)) / 1e6;
      const totalInput = clamp0(m.totalInputTokens);
      const totalOutput = clamp0(m.totalOutputTokens);
      const cacheRead = clamp0(m.totalCacheReadInputTokens);
      return {
        ...m,
        tokens,
        totalTokens: totalInput + totalOutput,
        cacheHitRate: totalInput > 0 ? cacheRead / totalInput : 0,
        price: peakPrice,
        offPeakPrice: pf.offPeakPrice,
        peakPrice,
        effectiveOffPeakPrice: offPeakPrice,
        priceSource: pf.source,
        official: !!pf.official,
        cost,
        peakCost: split ? peakCost : null,
        offPeakCost: split ? offPeakCost : null,
        cacheSavings,
        peakTokens,
        offPeakTokens,
        peakRequests: split ? m.peak.requests : null,
        offPeakRequests: split ? m.offPeak.requests : null,
      };
    })
    .sort((a, b) => b.cost - a.cost || b.totalRequests - a.totalRequests);

  const totalCost = modelRows.reduce((s, r) => s + r.cost, 0);
  const summary = usage && usage.summary ? usage.summary : null;

  /* 各类别混合单价（元/token）：该类别全期成本 ÷ 该类别全期 token（daily 无按模型拆分时的近似折算） */
  const blended = (() => {
    const acc = { nonCachedInput: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
    const cost = { nonCachedInput: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
    for (const r of modelRows) {
      for (const c of CATS) {
        acc[c.key] += r.tokens[c.key];
        if (r.peakTokens && r.offPeakTokens) {
          cost[c.key] +=
            r.peakTokens[c.key] * (clamp0(r.peakPrice[c.priceKey]) || 0) +
            r.offPeakTokens[c.key] * (clamp0(r.effectiveOffPeakPrice[c.priceKey]) || 0);
        } else {
          cost[c.key] += r.tokens[c.key] * (clamp0(r.price[c.priceKey]) || 0);
        }
      }
    }
    const b = {};
    for (const c of CATS) b[c.key] = acc[c.key] > 0 ? cost[c.key] / acc[c.key] / 1e6 : 0;
    return b;
  })();

  const dailyRows = (() => {
    const noExplicitRange = !dateFrom && !dateTo;
    const days = trimDailyRecent(usage && Array.isArray(usage.daily) ? usage.daily : [], DAILY_MAX_DAYS, noExplicitRange);
    return days.map((d) => {
      const t = splitTokens(d);
      const totalTokens = clamp0(d.totalInputTokens) + clamp0(d.totalOutputTokens);
      if (hasPeriodSplit && d.byModel) {
        let peakCost = 0;
        let offPeakCost = 0;
        for (const model of Object.keys(d.byModel)) {
          const dm = d.byModel[model];
          const pf = priceFor(prices, model);
          const pp = pf.price;
          const op = pf.offPeakPrice || pf.price;
          if (dm && dm.peak && dm.peak.tokens) peakCost += costOfTokens(dm.peak.tokens, pp);
          if (dm && dm.offPeak && dm.offPeak.tokens) offPeakCost += costOfTokens(dm.offPeak.tokens, op);
        }
        return {
          ...d,
          tokens: t,
          totalTokens,
          cost: peakCost + offPeakCost,
          peakCost,
          offPeakCost,
          hasSplit: true,
        };
      }
      let cost = 0;
      for (const c of CATS) cost += t[c.key] * (blended[c.key] || 0);
      return { ...d, tokens: t, totalTokens, cost, peakCost: null, offPeakCost: null, hasSplit: false };
    });
  })();

  const maxDailyCost = dailyRows.reduce((m, d) => Math.max(m, d.cost), 0);

  /* 编辑器要展示的模型集合 = usage 模型 ∪ 已配置覆盖的模型 */
  const editorModels = (() => {
    const set = [];
    const seen = new Set();
    for (const r of modelRows) {
      if (!seen.has(r.model)) { seen.add(r.model); set.push(r.model); }
    }
    const em = priceEdit ? Object.keys(priceEdit.models) : [];
    for (const m of em) if (!seen.has(m)) { seen.add(m); set.push(m); }
    return set;
  })();

  /* ---------- 交互 ---------- */

  const onPriceCell = useCallback((scope, model, key, value) => {
    setPriceEdit((prev) => {
      const next = {
        currency: prev.currency,
        defaultPrice: { ...prev.defaultPrice },
        models: {},
      };
      for (const m of Object.keys(prev.models)) next.models[m] = { ...prev.models[m] };
      if (scope === "default") next.defaultPrice[key] = value;
      else {
        if (!next.models[model]) next.models[model] = { ...(builtinPriceFor(model) || next.defaultPrice) };
        next.models[model][key] = value;
      }
      return next;
    });
  }, []);

  const clearModelPrice = useCallback((model) => {
    setPriceEdit((prev) => {
      const next = { currency: prev.currency, defaultPrice: { ...prev.defaultPrice }, models: {} };
      for (const m of Object.keys(prev.models)) if (m !== model) next.models[m] = { ...prev.models[m] };
      return next;
    });
  }, []);

  /** 把一份 priceEdit 状态写入插件存储并刷新视图；返回 { ok, error? } */
  const persistPrices = useCallback(
    async (pe) => {
      const parse = (o) => {
        const r = {};
        for (const k of ["input", "cacheRead", "cacheWrite", "output"]) {
          const n = Number(String(o[k]).trim());
          r[k] = isFinite(n) && n >= 0 ? n : 0;
        }
        return r;
      };
      const currency = (pe.currency || "").trim() || defaultCurrencyFor(UI_LOCALE);
      const out = {
        v: 1,
        currency,
        defaultPrice: parse(pe.defaultPrice),
        models: {},
      };
      for (const m of Object.keys(pe.models)) {
        if (isOfficialModel(m)) continue;
        out.models[m] = parse(pe.models[m]);
      }
      try {
        await api.storage.setJson(PRICES_KEY, out);
        if (!aliveRef.current) return { ok: false };
        const normalized = normalizePrices(out, UI_LOCALE);
        setPrices(normalized);
        setPriceEdit(toEdit(normalized));
        publishPriceBridge(normalized);
        return { ok: true };
      } catch (e) {
        return { ok: false, error: e && e.message ? e.message : String(e) };
      }
    },
    [api]
  );

  const savePrices = useCallback(async () => {
    const res = await persistPrices(priceEdit);
    if (!aliveRef.current) return;
    setSaveMsg(res.ok
      ? { text: T("msg.saved", "已保存"), ok: true }
      : { text: T("msg.saveFailed", "保存失败：{{error}}", { error: res.error || "" }), ok: false });
    setTimeout(() => { if (aliveRef.current) setSaveMsg(null); }, 2500);
  }, [persistPrices, priceEdit]);

  /** 从 OpenRouter 同步当前用量模型的价格：汇率 + 实时价换算为元/百万 token，仅填入未自定义的模型 */
  const syncFromOpenRouter = useCallback(async () => {
    if (syncing || !priceEdit) return;
    setSyncing(true);
    setSaveMsg(null);
    try {
      const rateRes = await api.net.fetch("https://open.er-api.com/v6/latest/USD", { timeoutMs: 20000 });
      if (!rateRes.ok || !rateRes.body) throw new Error(T("sync.rateFailed", "汇率获取失败（HTTP {{status}}）", { status: rateRes.status }));
      const rateData = JSON.parse(rateRes.body);
      const cny = Number(rateData.rates && rateData.rates.CNY);
      if (!(cny > 0)) throw new Error(T("sync.rateBad", "汇率数据异常"));

      const modelsRes = await api.net.fetch("https://openrouter.ai/api/v1/models", { timeoutMs: 60000 });
      if (!modelsRes.ok || !modelsRes.body) throw new Error(T("sync.modelsFailed", "OpenRouter 模型列表获取失败（HTTP {{status}}）", { status: modelsRes.status }));
      const list = JSON.parse(modelsRes.body).data || [];
      if (!list.length) throw new Error(T("sync.modelsEmpty", "OpenRouter 返回空模型列表"));

      /* 建两级归一化索引：厂商前缀剥离后的基础名（优先）与完整 id；:batch 变体不参与建表 */
      const byBase = new Map();
      const byFull = new Map();
      const toCnyPerM = (v) => (Number(v) || 0) * cny * 1e6;
      for (const it of list) {
        const id = String(it.id || "");
        if (!id || id.includes(":batch")) continue;
        const p = it.pricing || {};
        const rec = {
          input: toCnyPerM(p.prompt),
          output: toCnyPerM(p.completion),
          cacheRead: toCnyPerM(p.input_cache_read),
          cacheWrite: toCnyPerM(p.input_cache_write),
        };
        const base = id.includes("/") ? id.slice(id.lastIndexOf("/") + 1) : id;
        const bk = normModelName(base);
        if (bk && !byBase.has(bk)) byBase.set(bk, rec);
        const fk = normModelName(id);
        if (fk && !byFull.has(fk)) byFull.set(fk, rec);
      }

      const round4 = (n) => Math.round(n * 10000) / 10000;
      let filled = 0;
      let skippedCustom = 0;
      const misses = [];
      const next = { currency: priceEdit.currency, defaultPrice: { ...priceEdit.defaultPrice }, models: {} };
      for (const m of Object.keys(priceEdit.models)) {
        if (isOfficialModel(m)) continue;
        next.models[m] = { ...priceEdit.models[m] };
      }
      for (const r of modelRows) {
        const name = r.model;
        /* 官方峰谷价模型（DeepSeek flash 系列）始终走官方价，不写入 OpenRouter 同步价 */
        if (isOfficialModel(name)) continue;
        if (priceEdit.models[name]) { skippedCustom += 1; continue; } // 已自定义，不覆盖
        const bare = name.includes("/") ? name.slice(name.lastIndexOf("/") + 1) : name;
        const rec = byBase.get(normModelName(bare)) || byFull.get(normModelName(name));
        if (rec) {
          next.models[name] = {
            input: round4(rec.input),
            cacheRead: round4(rec.cacheRead),
            cacheWrite: round4(rec.cacheWrite),
            output: round4(rec.output),
          };
          filled += 1;
        } else {
          misses.push(name);
        }
      }

      if (filled === 0) {
        const detail = skippedCustom
          ? T("msg.syncNoneDetail", "（已有 {{count}} 个模型为自定义单价）", { count: skippedCustom })
          : "";
        const missText = misses.length
          ? T("msg.syncNoneMiss", "，未匹配：{{names}}", {
              names: misses.slice(0, 3).join("、") + (misses.length > 3 ? T("msg.etc", " 等") : ""),
            })
          : "";
        setSaveMsg({ text: T("msg.syncNone", "同步未填入任何模型{{detail}}{{miss}}", { detail, miss: missText }), ok: false });
        setTimeout(() => { if (aliveRef.current) setSaveMsg(null); }, 6000);
        return;
      }

      const res = await persistPrices(next);
      if (!aliveRef.current) return;
      if (!res.ok) {
        setSaveMsg({ text: T("msg.syncSaveFailed", "同步结果保存失败：{{error}}", { error: res.error || "" }), ok: false });
      } else {
        setSaveMsg({
          text: T("msg.synced", "已同步 {{count}} 个模型价格（汇率 {{rate}}）{{skip}}{{miss}}", {
              count: filled,
              rate: cny.toFixed(2),
              skip: skippedCustom ? T("msg.syncedSkip", "，跳过 {{count}} 个已自定义", { count: skippedCustom }) : "",
              miss: misses.length ? T("msg.syncedMiss", "，未匹配 {{count}} 个", { count: misses.length }) : "",
            }),
          ok: true,
        });
      }
      setTimeout(() => { if (aliveRef.current) setSaveMsg(null); }, 6000);
    } catch (e) {
      if (!aliveRef.current) return;
      setSaveMsg({ text: T("msg.syncFailed", "同步失败：{{error}}", { error: e && e.message ? e.message : String(e) }), ok: false });
      setTimeout(() => { if (aliveRef.current) setSaveMsg(null); }, 6000);
    } finally {
      if (aliveRef.current) setSyncing(false);
    }
  }, [api, priceEdit, modelRows, syncing, persistPrices]);

  const buildCsv = useCallback(() => {
    const cur = prices.currency;
    const lines = [];
    const head = [
      T("csv.model", "模型"), T("csv.requests", "请求数"), T("csv.errors", "错误数"),
      T("csv.nonCachedInput", "非缓存输入token"), T("csv.cacheRead", "缓存读token"), T("csv.cacheWrite", "缓存写token"), T("csv.output", "输出token"),
      T("csv.cost", "成本({{cur}})", { cur }),
    ];
    lines.push(head.map(csvEsc).join(","));
    for (const r of modelRows) {
      lines.push([
        r.model, r.totalRequests, r.errorRequests,
        r.tokens.nonCachedInput, r.tokens.cacheRead, r.tokens.cacheWrite, r.tokens.output,
        r.cost.toFixed(6),
      ].map(csvEsc).join(","));
    }
    lines.push([T("csv.total", "合计"), modelRows.reduce((s, r) => s + r.totalRequests, 0), modelRows.reduce((s, r) => s + r.errorRequests, 0),
      modelRows.reduce((s, r) => s + r.tokens.nonCachedInput, 0), modelRows.reduce((s, r) => s + r.tokens.cacheRead, 0),
      modelRows.reduce((s, r) => s + r.tokens.cacheWrite, 0), modelRows.reduce((s, r) => s + r.tokens.output, 0),
      totalCost.toFixed(6)].map(csvEsc).join(","));
    if (includeDaily) {
      lines.push("");
      lines.push([T("csv.date", "日期"), T("csv.requests", "请求数"), T("csv.errors", "错误数"), T("csv.nonCachedInput", "非缓存输入token"), T("csv.cacheRead", "缓存读token"), T("csv.cacheWrite", "缓存写token"), T("csv.output", "输出token"), T("csv.cost", "成本({{cur}})", { cur })].map(csvEsc).join(","));
      for (const d of dailyRows) {
        lines.push([
          d.date, d.totalRequests, d.errorRequests,
          d.tokens.nonCachedInput, d.tokens.cacheRead, d.tokens.cacheWrite, d.tokens.output,
          d.cost.toFixed(6),
        ].map(csvEsc).join(","));
      }
    }
    return lines.join("\r\n");
  }, [modelRows, dailyRows, includeDaily, prices.currency, totalCost]);

  const exportCsv = useCallback(() => {
    try {
      const blob = new Blob(["\ufeff" + buildCsv()], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const tagFrom = dateFrom || (preset === "all" ? "all" : isoDate(new Date()));
      const tagTo = dateTo || isoDate(new Date());
      a.download = "usage-cost-" + tagFrom + "-" + tagTo + ".csv";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setActionMsg({ text: T("msg.exported", "CSV 已导出"), ok: true });
    } catch (e) {
      setActionMsg({ text: T("msg.exportFailed", "导出失败：{{error}}", { error: e && e.message ? e.message : String(e) }), ok: false });
    }
    setTimeout(() => { if (aliveRef.current) setActionMsg(null); }, 2500);
  }, [buildCsv, dateFrom, dateTo, preset]);

  const copyCsv = useCallback(async () => {
    try {
      const res = await api.write.run("system.writeClipboardText", { text: buildCsv() });
      if (!aliveRef.current) return;
      setActionMsg(res && res.ok
        ? { text: T("msg.copied", "CSV 已复制到剪贴板"), ok: true }
        : { text: T("msg.copyFailed", "复制失败：{{error}}", { error: (res && res.error) || T("msg.unknownError", "未知错误") }), ok: false });
    } catch (e) {
      if (!aliveRef.current) return;
      setActionMsg({ text: T("msg.copyFailed", "复制失败：{{error}}", { error: e && e.message ? e.message : String(e) }), ok: false });
    }
    setTimeout(() => { if (aliveRef.current) setActionMsg(null); }, 2500);
  }, [buildCsv]);

  const buildBackup = useCallback(() => JSON.stringify({
    schema: "snow-usage-cost-backup-v1",
    exportedAt: new Date().toISOString(),
    pluginVersion: "1.7.0",
    prices,
    filter: { preset, dateFrom, dateTo, profileFilter, dirFilter, convFilter },
  }, null, 2), [prices, preset, dateFrom, dateTo, profileFilter, dirFilter, convFilter]);

  const exportBackup = useCallback(() => {
    try {
      const blob = new Blob([buildBackup()], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "usage-cost-backup-" + isoDate(new Date()) + ".json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setActionMsg({ text: T("msg.backupExported", "配置备份已导出"), ok: true });
    } catch (e) {
      setActionMsg({ text: T("msg.backupFailed", "备份失败：{{error}}", { error: e && e.message ? e.message : String(e) }), ok: false });
    }
    setTimeout(() => { if (aliveRef.current) setActionMsg(null); }, 2500);
  }, [buildBackup]);

  /* ---------- 渲染 ---------- */

  const cur = prices.currency;

  const applyPreset = (key) => {
    setPreset(key);
    if (key !== "custom") {
      const r = presetRange(key, dateFrom, dateTo);
      setDateFrom(r.from);
      setDateTo(r.to);
    }
  };

  const onDateChange = (which, v) => {
    setPreset("custom");
    if (which === "from") setDateFrom(v);
    else setDateTo(v);
  };

  const kpiCard = (key, label, value, opts) => {
    const o = opts || {};
    return h("div", { key, className: "ucx-card" + (o.cls ? " " + o.cls : "") },
      h("div", { className: "ucx-card-head" },
        h("span", { className: "ucx-card-label" }, label),
        o.badge ? h("span", { className: "ucx-badge ucx-badge-soft" }, o.badge) : null
      ),
      o.dot
        ? h("div", { className: "ucx-card-value-row" },
            h("span", { className: "ucx-dot " + (o.dotTone || "ucx-dot-ok"), "aria-hidden": "true" }),
            h("span", { className: "ucx-card-value", "data-ucx-tip": o.valueTip || undefined }, value)
          )
        : h("div", { className: "ucx-card-value", "data-ucx-tip": o.valueTip || undefined }, value),
      o.sub ? h("div", { className: "ucx-card-sub", "data-ucx-tip": o.subTip || undefined }, o.sub) : null
    );
  };

  const sourceLabel = (r) => {
    if (r.official) return r.offPeakPrice ? T("src.official", "官方峰谷价") : T("src.officialFlat", "官方价");
    return T(SOURCE_LABEL_KEY[r.priceSource] || r.priceSource, SOURCE_LABEL_DEF[r.priceSource] || r.priceSource);
  };

  const priceDetailTip = (r) => {
    const peak = r.peakPrice || r.price;
    const off = r.effectiveOffPeakPrice || r.price;
    const lines = [r.model, T("table.priceSourceLabel", "价格来源：{{src}}", { src: sourceLabel(r) })];
    if (r.offPeakPrice) {
      lines.push(T("table.peakPrice", "高峰单价（/1M）：输入 {{input}} · 缓存命中 {{cacheRead}} · 缓存写 {{cacheWrite}} · 输出 {{output}}", {
        input: fmtPrice(peak.input), cacheRead: fmtPrice(peak.cacheRead), cacheWrite: fmtPrice(peak.cacheWrite), output: fmtPrice(peak.output),
      }));
      lines.push(T("table.offPeakPrice", "空闲单价（/1M）：输入 {{input}} · 缓存命中 {{cacheRead}} · 缓存写 {{cacheWrite}} · 输出 {{output}}", {
        input: fmtPrice(off.input), cacheRead: fmtPrice(off.cacheRead), cacheWrite: fmtPrice(off.cacheWrite), output: fmtPrice(off.output),
      }));
    } else {
      lines.push(T("table.unitPrice", "单价（/1M）：输入 {{input}} · 缓存命中 {{cacheRead}} · 缓存写 {{cacheWrite}} · 输出 {{output}}", {
        input: fmtPrice(peak.input), cacheRead: fmtPrice(peak.cacheRead), cacheWrite: fmtPrice(peak.cacheWrite), output: fmtPrice(peak.output),
      }));
    }
    if (r.peakRequests !== null && r.peakRequests !== undefined) {
      const totalReq = r.totalRequests || 0;
      const peakReq = r.peakRequests;
      const offReq = Math.max(totalReq - peakReq, 0);
      lines.push(T("table.peakRatio", "高峰请求 {{peak}}（{{pp}}） · 空闲请求 {{off}}（{{oo}}）", {
        peak: fmtInt(peakReq), pp: fmtPct(peakReq, totalReq), off: fmtInt(offReq), oo: fmtPct(offReq, totalReq),
      }));
    } else {
      lines.push(T("table.peakRatioNA", "高峰/空闲请求占比：未按记录拆分"));
    }
    lines.push(T("table.cacheSaving", "缓存命中节省：{{cost}}", { cost: fmtCostExact(cur, r.cacheSavings) }));
    return lines.join("\n");
  };

  /* 每日成本柱状图：以「天」为列容器，柱顶数值 + 柱体轨道 + 日期标签同列垂直排列，天然居中对齐 */
  const chart = (() => {
    if (!dailyRows.length) return null;
    const n = dailyRows.length;
    const chartWidth = chartWidthPx > 0 ? chartWidthPx : 480;
    const maxLabels = Math.max(2, Math.floor(chartWidth / 48));
    const labelEvery = Math.max(1, Math.ceil(n / maxLabels));
    const showAllValues = n <= 14;
    const weekdayKeys = ["weekday.0", "weekday.1", "weekday.2", "weekday.3", "weekday.4", "weekday.5", "weekday.6"];
    const weekdayDefs = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
    const tipFor = (d) => {
      const wd = weekdayOfIsoDate(d.date);
      const lines = [d.date + (wd >= 0 ? " " + T(weekdayKeys[wd], weekdayDefs[wd]) : "")];
      lines.push(T("chart.tipTotal", "总成本：{{cost}}", { cost: fmtCostExact(cur, d.cost) }));
      if (d.hasSplit) {
        lines.push(T("chart.tipSplit", "高峰成本：{{peak}} · 空闲成本：{{off}}", {
          peak: fmtCost(cur, d.peakCost), off: fmtCost(cur, d.offPeakCost),
        }));
      } else {
        lines.push(T("chart.tipFlat", "峰谷拆分：固定单价（无峰谷差异）"));
      }
      lines.push(T("chart.tipRequests", "请求数：{{requests}}", { requests: fmtInt(d.totalRequests) }));
      lines.push(T("chart.tipTokens", "总 Token：{{tokens}}", { tokens: fmtInt(d.totalTokens) }));
      if (d.errorRequests > 0) lines.push(T("chart.tipErrors", "错误数：{{errors}}", { errors: fmtInt(d.errorRequests) }));
      return lines.join("\n");
    };

    const scale = niceScale(maxDailyCost);
    const yMax = scale.max > 0 ? scale.max : 1;
    const ticks = scale.ticks.length ? scale.ticks : [0];
    const showLabelIdx = new Set();
    for (let i = 0; i < n; i += labelEvery) showLabelIdx.add(i);
    if (n > 1) {
      let lastShown = 0;
      for (const idx of showLabelIdx) lastShown = Math.max(lastShown, idx);
      if (lastShown !== n - 1 && n - 1 - lastShown >= Math.max(1, Math.floor(labelEvery * 0.6))) {
        showLabelIdx.add(n - 1);
      }
    }

    return h("div", { className: "ucx-chart" },
      h("div", { className: "ucx-chart-body" },
        h("div", { className: "ucx-chart-yaxis", "aria-hidden": "true" },
          h("div", { className: "ucx-chart-yaxis-inner" },
            ticks.map((v, i) => {
              const pct = yMax > 0 ? (v / yMax) * 100 : 0;
              const isTop = i === ticks.length - 1;
              const isBottom = i === 0;
              return h("span", {
                key: "yt-" + i,
                className: "ucx-chart-ytick",
                style: {
                  top: (100 - pct) + "%",
                  transform: isTop ? "translateY(0)" : isBottom ? "translateY(-100%)" : "translateY(-50%)",
                },
              }, fmtAxisTick(cur, v));
            })
          )
        ),
        h("div", { className: "ucx-chart-cols", ref: chartRef },
          h("div", { className: "ucx-chart-grid", "aria-hidden": "true" },
            ticks.filter((v) => v > 0).map((v) => h("div", {
              key: "grid-" + v,
              className: "ucx-chart-gridline",
              style: { bottom: (yMax > 0 ? (v / yMax) * 100 : 0) + "%" },
            })),
            h("div", { className: "ucx-chart-baseline" })
          ),
          dailyRows.map((d, i) => {
            const hasBar = d.cost > 0;
            const pct = hasBar && yMax > 0 ? Math.min(100, (d.cost / yMax) * 100) : 0;
            const showVal = hasBar && showAllValues;
            return h("div", { key: d.date, className: "ucx-chart-col", "data-ucx-tip": tipFor(d) },
              h("div", { className: "ucx-chart-value-slot" }),
              h("div", { className: "ucx-chart-track" },
                showVal
                  ? h("span", {
                      className: "ucx-chart-bar-label",
                      style: { bottom: "calc(max(" + Math.max(pct, 0.6).toFixed(2) + "%, 3px) + 4px)" },
                    }, fmtCostShort(cur, d.cost))
                  : null,
                hasBar
                  ? h("div", { className: "ucx-chart-bar", style: { height: Math.max(pct, 0.6) + "%" } })
                  : h("div", { className: "ucx-chart-bar ucx-chart-bar-empty", style: { height: d.totalRequests > 0 ? "2px" : "0" } })
              ),
              h("div", { className: "ucx-chart-xlabel" }, showLabelIdx.has(i) ? d.date.slice(5) : "")
            );
          })
        )
      )
    );
  })();

  /* 单价设置：宽屏表格 + 窄屏单列字段列表（由容器查询切换） */
  const officialCellTip = (model, c) => {
    const tier = builtinTierFor(model);
    const off = tier.offPeakPrice;
    return off
      ? T("price.officialCellTip", "高峰 {{peak}} / 空闲 {{off}}（每 100 万 token）", {
          peak: fmtPrice(tier.price[c.priceKey]), off: fmtPrice(off[c.priceKey]),
        })
      : T("price.officialFlatCellTip", "官方单价 {{price}}（每 100 万 token）", {
          price: fmtPrice(tier.price[c.priceKey]),
        });
  };
  const officialCellValue = (model, c) => {
    const tier = builtinTierFor(model);
    const off = tier.offPeakPrice;
    return off
      ? fmtPrice(tier.price[c.priceKey]) + " / " + fmtPrice(off[c.priceKey])
      : fmtPrice(tier.price[c.priceKey]);
  };

  const priceInputs = (scope, model, p) => {
    if (model && isOfficialModel(model)) {
      return CATS.map((c) =>
        h("td", {
          key: scope + ":" + model + ":" + c.key,
          className: "ucx-price-cell ucx-official-price",
          "data-ucx-tip": officialCellTip(model, c),
        }, officialCellValue(model, c))
      );
    }
    return CATS.map((c) =>
      h("td", { key: scope + ":" + (model || "") + ":" + c.key, className: "ucx-price-cell" },
        h("input", {
          className: "ucx-price-input",
          type: "number",
          min: "0",
          step: "any",
          "data-ucx-tip": T(c.labelKey, c.label) + T("price.unitSuffix", "单价（每 100 万 token）"),
          value: p[c.priceKey],
          onChange: (e) => onPriceCell(scope, model, c.priceKey, e.target.value),
        })
      )
    );
  };

  const priceFields = (scope, model, p) => {
    const official = !!model && isOfficialModel(model);
    return CATS.map((c) =>
      h("div", { key: scope + ":" + (model || "") + ":" + c.key, className: "ucx-pfield" },
        h("span", { className: "ucx-pfield-label" }, T(c.labelKey, c.label)),
        official
          ? h("div", { className: "ucx-pvalue", "data-ucx-tip": officialCellTip(model, c) }, officialCellValue(model, c))
          : h("input", {
              className: "ucx-price-input",
              type: "number",
              min: "0",
              step: "any",
              "data-ucx-tip": T(c.labelKey, c.label) + T("price.unitSuffix", "单价（每 100 万 token）"),
              value: p[c.priceKey],
              onChange: (e) => onPriceCell(scope, model, c.priceKey, e.target.value),
            })
      )
    );
  };

  const priceRowMeta = (m) => {
    const official = isOfficialModel(m);
    const tier = official ? builtinTierFor(m) : null;
    const row = official ? tier.price : (priceEdit.models[m] || builtinPriceFor(m) || priceEdit.defaultPrice);
    const isOverride = !official && !!priceEdit.models[m];
    const srcLabel = official
      ? (tier && tier.offPeakPrice ? T("src.official", "官方峰谷价") : T("src.officialFlat", "官方价"))
      : isOverride
        ? T("src.custom", "自定义")
        : builtinPriceFor(m) ? T("src.builtin", "内置估算") : T("src.default", "默认价");
    return { official, tier, row, isOverride, srcLabel };
  };

  const priceList = priceEdit && h("div", { className: "ucx-price-list" },
    h("div", { className: "ucx-pitem ucx-pitem-default" },
      h("div", { className: "ucx-pitem-head" },
        h("span", { className: "ucx-pitem-name" }, T("price.defaultRow", "默认价")),
        h("span", { className: "ucx-badge ucx-badge-source" }, T("src.default", "默认价"))
      ),
      h("div", { className: "ucx-pitem-grid" }, priceFields("default", null, priceEdit.defaultPrice))
    ),
    editorModels.map((m) => {
      const meta = priceRowMeta(m);
      return h("div", { key: m, className: "ucx-pitem" },
        h("div", { className: "ucx-pitem-head" },
          h("span", { className: "ucx-pitem-name" }, m),
          h("span", { className: "ucx-badge ucx-badge-source" }, meta.srcLabel),
          meta.isOverride
            ? h("button", {
                className: "ucx-btn ucx-small ucx-pitem-reset",
                onClick: () => clearModelPrice(m),
                "data-ucx-tip": T("price.resetTitle", "清除该模型的自定义单价，回退内置估算或默认价"),
              }, T("price.reset", "回退默认"))
            : null
        ),
        h("div", { className: "ucx-pitem-grid" }, priceFields("model", m, meta.row))
      );
    })
  );

  const priceTable = priceEdit && h("div", { className: "ucx-price-wrap" },
    h("div", { className: "ucx-price-toolbar" },
      h("label", { className: "ucx-currency" },
        h("span", { className: "ucx-currency-label" }, T("price.currency", "货币符号: ")),
        h("input", {
          className: "ucx-currency-input",
          type: "text",
          maxLength: 4,
          value: priceEdit.currency,
          onChange: (e) => setPriceEdit((prev) => ({ ...prev, currency: e.target.value })),
        })
      ),
      h("button", { className: "ucx-btn ucx-primary", onClick: savePrices, "data-ucx-tip": T("price.saveTitle", "保存单价配置") }, T("price.save", "保存单价")),
      h(
        "button",
        {
          className: "ucx-btn",
          onClick: syncFromOpenRouter,
          disabled: syncing,
          "data-ucx-tip": T("price.syncTitle", "从 OpenRouter 拉取当前用量模型的实时价（美元按当日汇率折算人民币），仅填入未自定义单价且非官方价的模型"),
        },
        icon("CloudDownload", 13),
        syncing ? T("price.syncing", "同步中…") : T("price.sync", "同步 OpenRouter 价格")
      ),
      saveMsg ? h("span", { className: saveMsg.ok ? "ucx-ok" : "ucx-err" }, saveMsg.text) : null
    ),
    h("div", { className: "ucx-table-wrap ucx-price-table-wrap" },
      h("table", { className: "ucx-table ucx-price-table" },
        h("thead", null,
          h("tr", null,
            h("th", null, T("price.modelOrDefault", "模型 / 默认价")),
            CATS.map((c) => h("th", { key: c.key, className: "ucx-right", "data-ucx-tip": T("price.perM", "每 100 万 token") }, T(c.labelKey, c.label))),
            h("th", { className: "ucx-right" }, T("price.action", "操作"))
          )
        ),
        h("tbody", null,
          h("tr", { className: "ucx-price-default-row" },
            h("td", { "data-ucx-tip": T("price.defaultRowTitle", "未单独配置的模型使用此默认价") }, T("price.defaultRow", "默认价")),
            priceInputs("default", null, priceEdit.defaultPrice),
            h("td", { className: "ucx-muted ucx-right" }, "-")
          ),
          editorModels.map((m) => {
            const meta = priceRowMeta(m);
            return h("tr", { key: m },
              h("td", { className: "ucx-model-cell", "data-ucx-tip": m + T("price.currentEffect", " · 当前生效：") + meta.srcLabel }, m),
              priceInputs("model", m, meta.row),
              h("td", { className: "ucx-right" },
                meta.isOverride
                  ? h("button", { className: "ucx-btn ucx-small", onClick: () => clearModelPrice(m), "data-ucx-tip": T("price.resetTitle", "清除该模型的自定义单价，回退内置估算或默认价") }, T("price.reset", "回退默认"))
                  : h("span", { className: "ucx-muted" }, meta.srcLabel)
              )
            );
          })
        )
      )
    ),
    priceList
  );

  /* 模型成本表 */
  const totals = modelRows.reduce((acc, r) => {
    acc.requests += r.totalRequests || 0;
    acc.errors += r.errorRequests || 0;
    acc.nonCachedInput += r.tokens.nonCachedInput;
    acc.cacheRead += r.tokens.cacheRead;
    acc.cacheWrite += r.tokens.cacheWrite;
    acc.output += r.tokens.output;
    acc.totalInput += clamp0(r.totalInputTokens);
    acc.totalOutput += clamp0(r.totalOutputTokens);
    acc.totalTokens += r.totalTokens;
    return acc;
  }, { requests: 0, errors: 0, nonCachedInput: 0, cacheRead: 0, cacheWrite: 0, output: 0, totalInput: 0, totalOutput: 0, totalTokens: 0 });
  const showTotal = modelRows.length >= 2;

  const tokenTd = (n, key) => h("td", {
    key,
    className: "ucx-num",
    "data-ucx-tip": T("table.exactTokens", "{{n}} tokens", { n: fmtInt(Math.round(n)) }),
  }, fmtTokens(n));

  const costCell = (cost, share, key) => h("td", {
    key,
    className: "ucx-num ucx-cost",
    "data-ucx-tip": T("tip.costExact", "精确值：{{cost}}", { cost: fmtCostExact(cur, cost) }),
  },
    h("div", { className: "ucx-cost-amount" }, fmtCost(cur, cost)),
    h("div", { className: "ucx-cost-meter", "aria-hidden": "true" },
      h("span", { className: "ucx-cost-share" }, fmtPct(cost, totalCost)),
      h("div", { className: "ucx-cost-track" },
        h("div", { className: "ucx-cost-fill", style: { width: Math.max(0, Math.min(100, share * 100)).toFixed(1) + "%" } })
      )
    )
  );

  const costTable = h("table", { className: "ucx-table ucx-cost-table" },
    h("thead", null,
      h("tr", null,
        h("th", null, T("table.model", "模型")),
        h("th", { className: "ucx-right" }, T("table.requests", "请求")),
        h("th", { className: "ucx-right" }, T("table.errorRate", "错误率")),
        h("th", { className: "ucx-right" }, T("cat.nonCachedInput", "非缓存输入")),
        h("th", { className: "ucx-right" }, T("cat.cacheRead", "缓存读")),
        h("th", { className: "ucx-right" }, T("cat.cacheWrite", "缓存写")),
        h("th", { className: "ucx-right" }, T("cat.output", "输出")),
        h("th", { className: "ucx-right" }, T("table.totalTokens", "总 Token")),
        h("th", { className: "ucx-right" }, T("table.cacheHitRate", "缓存命中率")),
        h("th", { className: "ucx-right" }, T("table.cost", "成本({{cur}})", { cur }))
      )
    ),
    h("tbody", null,
      modelRows.map((r) =>
        h("tr", { key: r.model },
          h("td", {
            className: "ucx-model-cell",
            "data-ucx-tip": priceDetailTip(r),
          },
            h("span", { className: "ucx-model-name" }, r.model),
            h("span", { className: "ucx-badge ucx-badge-source" }, sourceLabel(r))),
          h("td", { className: "ucx-num", "data-ucx-tip": T("table.exactRequests", "精确值：{{n}}", { n: fmtInt(r.totalRequests) }) }, fmtInt(r.totalRequests)),
          h("td", { className: "ucx-num" + (r.errorRequests > 0 ? " ucx-err" : ""), "data-ucx-tip": T("table.errorCount", "错误数 {{n}}", { n: fmtInt(r.errorRequests) }) },
            fmtPct(r.errorRequests, r.totalRequests)),
          tokenTd(r.tokens.nonCachedInput, "nc"),
          tokenTd(r.tokens.cacheRead, "cr"),
          tokenTd(r.tokens.cacheWrite, "cw"),
          tokenTd(r.tokens.output, "out"),
          tokenTd(r.totalTokens, "total"),
          h("td", { className: "ucx-num", "data-ucx-tip": T("table.cacheHitTip", "缓存读 {{read}} / 总输入 {{input}}", { read: fmtInt(r.totalCacheReadInputTokens), input: fmtInt(r.totalInputTokens) }) },
            fmtPct(r.totalCacheReadInputTokens, r.totalInputTokens)),
          costCell(r.cost, totalCost > 0 ? r.cost / totalCost : 0, "cost")
        )
      ),
      showTotal
        ? h("tr", { className: "ucx-total-row" },
            h("td", null, T("table.total", "合计")),
            h("td", { className: "ucx-num", "data-ucx-tip": T("table.exactRequests", "精确值：{{n}}", { n: fmtInt(totals.requests) }) }, fmtInt(totals.requests)),
            h("td", { className: "ucx-num", "data-ucx-tip": T("table.errorCount", "错误数 {{n}}", { n: fmtInt(totals.errors) }) },
              fmtPct(totals.errors, totals.requests)),
            tokenTd(totals.nonCachedInput, "t-nc"),
            tokenTd(totals.cacheRead, "t-cr"),
            tokenTd(totals.cacheWrite, "t-cw"),
            tokenTd(totals.output, "t-out"),
            tokenTd(totals.totalTokens, "t-total"),
            h("td", { className: "ucx-num", "data-ucx-tip": T("table.cacheHitTip", "缓存读 {{read}} / 总输入 {{input}}", { read: fmtInt(totals.cacheRead), input: fmtInt(totals.totalInput) }) },
              fmtPct(totals.cacheRead, totals.totalInput)),
            h("td", { className: "ucx-num ucx-cost", "data-ucx-tip": T("tip.costExact", "精确值：{{cost}}", { cost: fmtCostExact(cur, totalCost) }) }, fmtCost(cur, totalCost))
          )
        : null
    )
  );

  /* 窄侧边栏模型明细：外层白卡内按分割线排列，无内层灰底圆角框；每项 = 顶行 + 占比条 + 指标网格 */
  const metricCell = (label, value, tip, key) => h("div", { key, className: "ucx-mlist-metric" },
    h("span", { className: "ucx-mlist-metric-label" }, label),
    h("span", { className: "ucx-mlist-metric-value", "data-ucx-tip": tip || undefined }, value)
  );

  const modelList = h("div", { className: "ucx-mlist" },
    modelRows.map((r) => {
      const share = totalCost > 0 ? r.cost / totalCost : 0;
      const cells = [
        metricCell(T("table.totalTokens", "总 Token"), fmtTokens(r.totalTokens), T("table.exactTokens", "{{n}} tokens", { n: fmtInt(r.totalTokens) }), "total"),
        metricCell(T("table.cacheHitRate", "缓存命中率"), fmtPct(r.totalCacheReadInputTokens, r.totalInputTokens), T("table.cacheHitTip", "缓存读 {{read}} / 总输入 {{input}}", { read: fmtInt(r.totalCacheReadInputTokens), input: fmtInt(r.totalInputTokens) }), "hit"),
        metricCell(T("table.requests", "请求"), fmtInt(r.totalRequests), T("table.exactRequests", "精确值：{{n}}", { n: fmtInt(r.totalRequests) }), "req"),
        metricCell(T("cat.nonCachedInput", "非缓存输入"), fmtTokens(r.tokens.nonCachedInput), T("table.exactTokens", "{{n}} tokens", { n: fmtInt(r.tokens.nonCachedInput) }), "nc"),
        metricCell(T("cat.cacheRead", "缓存读"), fmtTokens(r.tokens.cacheRead), T("table.exactTokens", "{{n}} tokens", { n: fmtInt(r.tokens.cacheRead) }), "cr"),
        metricCell(T("cat.output", "输出"), fmtTokens(r.tokens.output), T("table.exactTokens", "{{n}} tokens", { n: fmtInt(r.tokens.output) }), "out"),
      ];
      if (r.tokens.cacheWrite > 0) {
        cells.push(metricCell(T("cat.cacheWrite", "缓存写"), fmtTokens(r.tokens.cacheWrite), T("table.exactTokens", "{{n}} tokens", { n: fmtInt(r.tokens.cacheWrite) }), "cw"));
      }
      if (r.errorRequests > 0) {
        cells.push(metricCell(T("table.errorRate", "错误率"), fmtPct(r.errorRequests, r.totalRequests), T("table.errorCount", "错误数 {{n}}", { n: fmtInt(r.errorRequests) }), "err"));
      }
      return h("div", { key: r.model, className: "ucx-mlist-item", "data-ucx-tip": priceDetailTip(r) },
        h("div", { className: "ucx-mlist-top" },
          h("div", { className: "ucx-mlist-title" },
            h("div", { className: "ucx-mlist-name" }, r.model),
            h("span", { className: "ucx-badge ucx-badge-source" }, sourceLabel(r))
          ),
          h("div", { className: "ucx-mlist-cost" },
            h("div", { className: "ucx-mlist-amount", "data-ucx-tip": T("tip.costExact", "精确值：{{cost}}", { cost: fmtCostExact(cur, r.cost) }) }, fmtCost(cur, r.cost)),
            h("div", { className: "ucx-mlist-share", "data-ucx-tip": T("table.costShareTip", "占总成本 {{pct}}", { pct: fmtPct(r.cost, totalCost) }) }, fmtPct(r.cost, totalCost))
          )
        ),
        h("div", { className: "ucx-mlist-bar", "aria-hidden": "true" },
          h("div", { className: "ucx-mlist-bar-fill", style: { width: Math.max(0, Math.min(100, share * 100)).toFixed(1) + "%" } })
        ),
        h("div", { className: "ucx-mlist-grid" }, cells)
      );
    }),
    showTotal
      ? h("div", { className: "ucx-mlist-total" },
          h("div", { className: "ucx-mlist-top" },
            h("div", { className: "ucx-mlist-title" },
              h("div", { className: "ucx-mlist-name" }, T("table.total", "合计"))
            ),
            h("div", { className: "ucx-mlist-cost" },
              h("div", { className: "ucx-mlist-amount", "data-ucx-tip": T("tip.costExact", "精确值：{{cost}}", { cost: fmtCostExact(cur, totalCost) }) }, fmtCost(cur, totalCost))
            )
          ),
          h("div", { className: "ucx-mlist-grid" },
            metricCell(T("table.totalTokens", "总 Token"), fmtTokens(totals.totalTokens), T("table.exactTokens", "{{n}} tokens", { n: fmtInt(totals.totalTokens) }), "t-total"),
            metricCell(T("table.cacheHitRate", "缓存命中率"), fmtPct(totals.cacheRead, totals.totalInput), T("table.cacheHitTip", "缓存读 {{read}} / 总输入 {{input}}", { read: fmtInt(totals.cacheRead), input: fmtInt(totals.totalInput) }), "t-hit"),
            metricCell(T("table.requests", "请求"), fmtInt(totals.requests), T("table.exactRequests", "精确值：{{n}}", { n: fmtInt(totals.requests) }), "t-req"),
            metricCell(T("cat.nonCachedInput", "非缓存输入"), fmtTokens(totals.nonCachedInput), T("table.exactTokens", "{{n}} tokens", { n: fmtInt(totals.nonCachedInput) }), "t-nc"),
            metricCell(T("cat.cacheRead", "缓存读"), fmtTokens(totals.cacheRead), T("table.exactTokens", "{{n}} tokens", { n: fmtInt(totals.cacheRead) }), "t-cr"),
            metricCell(T("cat.output", "输出"), fmtTokens(totals.output), T("table.exactTokens", "{{n}} tokens", { n: fmtInt(totals.output) }), "t-out"),
            totals.cacheWrite > 0 ? metricCell(T("cat.cacheWrite", "缓存写"), fmtTokens(totals.cacheWrite), T("table.exactTokens", "{{n}} tokens", { n: fmtInt(totals.cacheWrite) }), "t-cw") : null,
            totals.errors > 0 ? metricCell(T("table.errorRate", "错误率"), fmtPct(totals.errors, totals.requests), T("table.errorCount", "错误数 {{n}}", { n: fmtInt(totals.errors) }), "t-err") : null
          )
        )
      : null
  );

  const summaryRequests = summary ? clamp0(summary.totalRequests) : 0;
  const summaryErrors = summary ? clamp0(summary.errorRequests) : 0;
  const summaryInput = summary ? clamp0(summary.totalInputTokens) : 0;
  const summaryOutput = summary ? clamp0(summary.totalOutputTokens) : 0;
  const summaryCacheRead = summary ? clamp0(summary.totalCacheReadInputTokens) : 0;
  const totalTokensAll = summaryInput + summaryOutput;
  const errRate = fmtPct(summaryErrors, summaryRequests);

  const emptyState = !loading && !errMsg && (!summary || !summary.totalRequests) && !modelRows.length;
  const hasData = !!usage && !errMsg;

  const summarySuccess = Math.max(0, summaryRequests - summaryErrors);
  const hitRate = summaryInput > 0 ? summaryCacheRead / summaryInput : 0;
  const hitTone = hitRate >= 0.5 ? "ucx-dot-ok" : "ucx-dot-muted";
  const timeStr = lastUpdated ? lastUpdated.toLocaleTimeString(UI_LOCALE, { hour12: false }) : "";
  const refreshTip = lastUpdated
    ? T("header.updatedAt", "更新于 {{time}}", { time: timeStr }) + " · " + T("header.refresh", "立即刷新")
    : T("header.refresh", "立即刷新");
  const currencyBadge = (cur === "¥" ? "CNY " : cur === "$" ? "USD " : "") + cur;

  return h("div", { className: "ucx-root", ...tooltipProps },
    /* 头部：标题 + 更新时间 + 刷新 + 导出 Popover */
    h("div", { className: "ucx-header" },
      h("div", { className: "ucx-title" },
        icon("CircleDollarSign", 16),
        h("span", { className: "ucx-title-text" }, T("header.title", "成本核算看板"))
      ),
      h("div", { className: "ucx-header-actions" },
        lastUpdated
          ? h("span", { className: "ucx-updated", "data-ucx-tip": T("header.updatedAt", "更新于 {{time}}", { time: timeStr }) }, timeStr)
          : null,
        h("button", {
          className: "ucx-icon-btn",
          onClick: () => {
            /* 手动刷新：失效当前项目的档案名缓存与 records 聚合缓存，使新数据立即可见 */
            invalidateDirProfiles(dirFilter);
            invalidateRecordsAgg();
            setRefreshTick((t) => t + 1);
          },
          "data-ucx-tip": refreshTip,
          "aria-label": T("header.refresh", "立即刷新"),
        }, icon("RefreshCw", 15)),
        h("div", { className: "ucx-export-wrap", ref: exportRef },
          h("button", {
            type: "button",
            className: "ucx-icon-btn ucx-export-btn",
            onClick: () => setExportOpen((v) => !v),
            disabled: !hasData,
            "data-ucx-tip": exportOpen ? undefined : T("export.buttonTip", "导出 CSV / 复制 CSV"),
            "aria-label": T("export.button", "导出"),
            "aria-expanded": exportOpen,
            "aria-haspopup": "dialog",
          },
            icon("Download", 15),
            h("span", { className: "ucx-export-text" }, T("export.button", "导出"))
          ),
          exportOpen && hasData
            ? h("div", { className: "ucx-popover", role: "dialog", "aria-label": T("export.button", "导出") },
                h("div", { className: "ucx-popover-title" }, T("export.title", "导出数据")),
                h("label", { className: "ucx-check" },
                  h("input", {
                    type: "checkbox",
                    checked: includeDaily,
                    onChange: (e) => setIncludeDaily(e.target.checked),
                  }),
                  h("span", null, T("export.includeDaily", "含每日明细"))
                ),
                h("div", { className: "ucx-popover-actions" },
                  h("button", {
                    className: "ucx-btn ucx-primary",
                    onClick: exportBackup,
                    "data-ucx-tip": T("export.backupTip", "导出单价与筛选条件备份（JSON）"),
                  }, icon("Save", 13), T("export.backup", "备份配置（JSON）")),
                  h("div", { className: "ucx-popover-row" },
                    h("button", { className: "ucx-btn", onClick: exportCsv }, icon("Download", 13), T("export.csv", "导出 CSV")),
                    h("button", { className: "ucx-btn", onClick: copyCsv }, icon("ClipboardCopy", 13), T("export.copy", "复制 CSV"))
                  )
                ),
                h("div", { className: "ucx-popover-note" }, T("export.uninstallNote", "卸载插件前请先导出备份：自定义单价与筛选条件会随插件卸载删除。")),
                actionMsg ? h("div", { className: actionMsg.ok ? "ucx-ok ucx-popover-msg" : "ucx-err ucx-popover-msg" }, actionMsg.text) : null
              )
            : null
        )
      )
    ),

    /* 筛选栏：直接浮在画布上；<680px 为两行网格，>=680px 单行左右分布 */
    h("div", { className: "ucx-filter-bar" },
      h("div", { className: "ucx-filter-left" },
        h("div", { className: "ucx-filter-preset" },
          h(UcxSelect, {
            value: preset,
            onChange: applyPreset,
            tip: T("filter.range", "时间范围"),
            options: PRESETS.map((p) => ({ value: p.key, label: T(p.labelKey, p.label) })),
          })
        ),
        h("div", { className: "ucx-date-range" },
          h("input", {
            className: "ucx-date-input ucx-date-from",
            type: "date",
            value: dateFrom,
            max: dateTo || undefined,
            disabled: preset === "all",
            onChange: (e) => onDateChange("from", e.target.value),
            "data-ucx-tip": T("filter.dateFrom", "起始日期（含，当日 00:00:00 起）"),
          }),
          h("span", { className: "ucx-filter-sep" }, "~"),
          h("input", {
            className: "ucx-date-input ucx-date-to",
            type: "date",
            value: dateTo,
            min: dateFrom || undefined,
            disabled: preset === "all",
            onChange: (e) => onDateChange("to", e.target.value),
            "data-ucx-tip": T("filter.dateTo", "结束日期（含，至当日 23:59:59）"),
          })
        )
      ),
      h("div", { className: "ucx-filter-right" },
        h("div", { className: "ucx-filter-profile" },
          h(UcxSelect, {
            value: profileFilter,
            onChange: setProfileFilter,
            tip: T("filter.byProfile", "按 API 档案筛选"),
            /* 选项来源：未选项目时为全库档案名；选了项目后收窄为该项目下出现过的档案名（使「选项 = 可用值」） */
            options: [
              { value: "", label: T("filter.allProfiles", "全部档案") },
              ...(profileFilter && profileOptions.indexOf(profileFilter) < 0
                ? [{ value: profileFilter, label: profileFilter }]
                : []),
              ...profileOptions.map((n) => ({ value: n, label: n })),
            ],
          })
        ),
        h("div", { className: "ucx-filter-project" },
          h(UcxSelect, {
            value: dirFilter,
            onChange: (v) => { setDirFilter(v); setConvFilter(""); },
            tip: T("filter.byProject", "按项目筛选"),
            options: [
              { value: "", label: T("filter.allProjects", "全部项目") },
              ...(dirFilter && !projects.some((d) => d.directoryId === dirFilter)
                ? [{ value: dirFilter, label: dirFilter }]
                : []),
              ...projects.map((d) => ({ value: d.directoryId, label: d.name || d.directoryId })),
            ],
          })
        ),
        h("div", { className: "ucx-filter-conversation" },
          h(UcxSelect, {
            value: convFilter,
            onChange: setConvFilter,
            disabled: !dirFilter || (convData.dir === dirFilter && convData.denied),
            tip: !dirFilter
              ? T("filter.conversationDisabledTip", "先选择项目，再按会话筛选")
              : convData.denied
                ? T("filter.convDenied", "会话列表读取被拒（缺少 conversations 隐私声明），已跳过会话筛选。")
                : T("filter.conversationTip", "按项目内会话筛选（自动包含该会话发出的子代理/蜂群/工作流节点会话）"),
            options: convOptions,
          })
        )
      ),
      filterMsg ? h("span", { className: "ucx-muted ucx-filter-msg" }, filterMsg) : null
    ),

    loading ? h("div", { className: "ucx-state" }, T("state.loading", "加载中，正在读取使用量数据...")) : null,
    errMsg ? h("div", { className: "ucx-state ucx-err" }, errMsg) : null,
    emptyState ? h("div", { className: "ucx-state" }, T("state.empty", "所选时间范围内暂无使用数据。")) : null,

    hasData ? h("div", { className: "ucx-cards" },
      kpiCard("cost", T("card.totalCost", "总成本（估算）"), fmtCost(cur, totalCost), {
        cls: "ucx-card-cost",
        badge: T("card.costBadge", "含峰谷折扣"),
        valueTip: T("tip.costExact", "精确值：{{cost}}", { cost: fmtCostExact(cur, totalCost) }),
        sub: T("card.costSubShort", "估算口径"),
      }),
      kpiCard("tokens", T("card.totalTokens", "总 Token"), fmtTokens(totalTokensAll), {
        valueTip: T("card.totalTokensTip", "总 Token：{{total}}\n输入：{{input}}\n输出：{{output}}", {
          total: fmtInt(totalTokensAll), input: fmtInt(summaryInput), output: fmtInt(summaryOutput),
        }),
        sub: T("card.inputOutputCompact", "入 {{input}} · 出 {{output}}", {
          input: fmtTokens(summaryInput), output: fmtTokens(summaryOutput),
        }),
        subTip: T("card.totalTokensTip", "总 Token：{{total}}\n输入：{{input}}\n输出：{{output}}", {
          total: fmtInt(totalTokensAll), input: fmtInt(summaryInput), output: fmtInt(summaryOutput),
        }),
      }),
      kpiCard("cache", T("card.cacheHitRate", "缓存命中率"), fmtPct(summaryCacheRead, summaryInput), {
        dot: true,
        dotTone: hitTone,
        valueTip: T("card.cacheHitTip", "缓存读 {{read}} / 总输入 {{input}}", {
          read: fmtInt(summaryCacheRead), input: fmtInt(summaryInput),
        }),
        sub: T("card.cacheSubShort", "命中 {{read}}", { read: fmtTokens(summaryCacheRead) }),
        subTip: T("card.cacheHitTip", "缓存读 {{read}} / 总输入 {{input}}", {
          read: fmtInt(summaryCacheRead), input: fmtInt(summaryInput),
        }),
      }),
      kpiCard("req", T("card.totalRequests", "总请求"), fmtInt(summaryRequests), {
        valueTip: T("table.exactRequests", "精确值：{{n}}", { n: fmtInt(summaryRequests) }),
        sub: T("card.successSub", "成功 {{n}}", { n: fmtInt(summarySuccess) }),
        subTip: T("card.successSubTip", "成功 {{ok}} · 错误 {{err}}", { ok: fmtInt(summarySuccess), err: fmtInt(summaryErrors) }),
      }),
      kpiCard("err", T("card.errorRate", "错误率"), errRate, {
        cls: summaryErrors > 0 ? "ucx-card-danger" : "",
        valueTip: T("card.errorTip", "错误 {{err}} / 总请求 {{req}}", {
          err: fmtInt(summaryErrors), req: fmtInt(summaryRequests),
        }),
        sub: T("card.errorSub", "错误 {{n}} 次", { n: fmtInt(summaryErrors) }),
      })
    ) : null,

    /* 每日成本柱状图 */
    hasData && dailyRows.length ? h("div", { className: "ucx-section ucx-chart-section" },
      h("div", { className: "ucx-section-title" },
        icon("BarChart3", 14),
        h("span", { className: "ucx-section-title-text" }, T("chart.dailyCost", "每日成本")),
        h("span", {
          className: "ucx-info",
          "data-ucx-tip": T("chart.infoTip", "未指定日期范围且数据超过 90 天时，最多展示最近 90 天（按日期倒序截取后正序展示）。每日成本按逐条记录的北京时间峰谷时段与各模型生效单价累计；未按记录聚合时按全期混合单价近似折算。项目筛选下按明细聚合，单次最多 40000 条。"),
          "aria-label": T("chart.infoTitle", "每日成本说明"),
          role: "img",
        }, icon("Info", 13))
      ),
      truncated
        ? h("div", { className: "ucx-hint" }, T("chart.truncatedHint", "按明细聚合已达单次上限（40000 条），汇总与图表可能未覆盖完整范围。"))
        : null,
      maxDailyCost === 0 ? h("div", { className: "ucx-hint" }, T("chart.zeroHint", "当前价格配置下每日成本均为 0，可先在下方设置单价。")) : null,
      chart
    ) : null,

    /* 模型成本表（宽屏表格 / 窄屏分割列表） */
    hasData && modelRows.length ? h("div", { className: "ucx-section ucx-models-section" },
      h("div", { className: "ucx-section-title" }, icon("Table2", 14), T("table.sectionTitle", "模型成本（按成本降序）")),
      h("div", { className: "ucx-table-wrap ucx-cost-table-wrap" }, costTable),
      modelList
    ) : null,

    /* 单价设置：默认折叠手风琴 */
    h("div", { className: "ucx-section ucx-price-section" },
      h("button", {
        type: "button",
        className: "ucx-accordion-head",
        onClick: () => setPriceOpen((v) => !v),
        "aria-expanded": priceOpen,
      },
        h("span", { className: "ucx-accordion-title" },
          icon("Sliders", 15),
          h("span", null, T("price.section", "单价设置")),
          h("span", { className: "ucx-badge ucx-badge-currency" }, currencyBadge)
        ),
        h("span", { className: "ucx-accordion-meta" },
          h("span", { className: "ucx-accordion-hint" }, priceOpen ? T("price.collapse", "收起配置") : T("price.expand", "展开配置")),
          icon("ChevronDown", 14, "ucx-chevron" + (priceOpen ? " ucx-chevron-open" : ""))
        )
      ),
      priceOpen
        ? h("div", { className: "ucx-price-body" },
            priceEdit ? priceTable : h("div", { className: "ucx-state" }, T("state.priceLoading", "价格配置加载中..."))
          )
        : null
    ),

    /* 计费口径与官方内置价格说明：默认折叠，展开为分点列表 */
    h("div", { className: "ucx-notes" },
      h("button", {
        type: "button",
        className: "ucx-notes-head",
        onClick: () => setNotesOpen((v) => !v),
        "aria-expanded": notesOpen,
      },
        icon("Info", 14),
        h("span", { className: "ucx-notes-title" }, T("notes.title", "计费口径与官方内置价格说明")),
        icon("ChevronDown", 14, "ucx-chevron" + (notesOpen ? " ucx-chevron-open" : ""))
      ),
      notesOpen
        ? h("div", { className: "ucx-notes-body" },
            h("ul", { className: "ucx-notes-list" },
              h("li", null, T("notes.formula", "成本 = 非缓存输入 × 输入单价 + 缓存读 × 缓存命中单价 + 缓存写 × 缓存写单价 + 输出 × 输出单价；单价单位为每 100 万 token，非缓存输入 = 总输入 − 缓存读（不足为 0）。")),
              h("li", null, T("notes.peak", "DeepSeek flash / v4-pro 按北京时间（UTC+8）峰谷计价：周一至周五（排除中国法定节假日）09:00–12:00、14:00–18:00 为高峰，其余时段（含周末与法定节假日全天）为空闲 5 折；逐条记录按 createdAt 判定峰谷。")),
              h("li", null, T("notes.models", "内置规则对模型名做模糊匹配（忽略大小写、点/横线/斜杠、前缀与日期/后缀变体）；GLM、Qwen、Kimi、MiniMax、Ling 等用官方人民币价，GPT、Claude、Gemini、Grok 等用官方美元价按 6.6903 折算人民币；官方价模型只读，未命中模型按默认价或自定义单价。")),
              h("li", null, T("notes.polling", "数据来自 usage 元数据域，每 5 秒轮询；时间筛选为起始日 00:00:00 至结束日 23:59:59；未指定日期范围且每日数据超过 90 天时最多展示最近 90 天（倒序截取后正序）；按明细聚合单次上限 40000 条。")),
              h("li", null, T("notes.session", "会话筛选仅在已选项目时可用：读取该项目的 conversations 会话列表（含会话标题与父子关系），选中顶层会话后自动合并其发出的子代理、蜂群与工作流节点会话；按项目或会话筛选时由 usage 明细记录聚合计算。")),
              h("li", null, T("notes.storage", "筛选条件与单价配置保存在插件本地存储，不上传。"))
            )
          )
        : null
    ),

    /* 自绘 tooltip 浮层（单例，挂在本容器内） */
    tooltipNode
  );
}
