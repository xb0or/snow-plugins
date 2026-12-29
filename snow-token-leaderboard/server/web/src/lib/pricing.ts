export interface ModelPrice {
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
}

export interface ModelCostInput {
  modelName: string;
  totalTokens?: number;
  inputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  outputTokens?: number;
  requests?: number;
}

export interface ModelCostBreakdown {
  modelName: string;
  cost: number;
  tokens: number;
  price: ModelPrice;
  matched: boolean;
}

export interface UserCostEstimate {
  total: number;
  models: ModelCostBreakdown[];
  truncated: boolean;
}

export const PRICING_NOTE = '按模型刊例价估算（人民币，元/百万 tokens；DeepSeek 峰谷模型按高峰价）';

const BUILTIN_DEFAULT_PRICE: ModelPrice = { input: 2, cacheRead: 0.2, cacheWrite: 4, output: 6 };
const DEEPSEEK_FLASH_PEAK: ModelPrice = { input: 2, cacheRead: 0.04, cacheWrite: 0, output: 8 };
const DEEPSEEK_PRO_PEAK: ModelPrice = { input: 9, cacheRead: 0.3, cacheWrite: 0, output: 27 };

interface PriceRule {
  re: RegExp;
  price: ModelPrice;
}

const BUILTIN_PRICE_RULES: PriceRule[] = [
  { re: /deepseek.*pro/, price: DEEPSEEK_PRO_PEAK },
  { re: /deepseek.*flash/, price: DEEPSEEK_FLASH_PEAK },
  { re: /deepseek/, price: DEEPSEEK_FLASH_PEAK },

  { re: /glm54/, price: { input: 8, cacheRead: 2, cacheWrite: 0, output: 28 } },
  { re: /glm53flashx/, price: { input: 2, cacheRead: 0.57, cacheWrite: 0, output: 7 } },
  { re: /glm53flash|glm53air|glm5flash|glm5air/, price: { input: 0.8, cacheRead: 0.23, cacheWrite: 0, output: 2.8 } },
  { re: /glm53/, price: { input: 8, cacheRead: 2, cacheWrite: 0, output: 28 } },
  { re: /glm52/, price: { input: 8, cacheRead: 2, cacheWrite: 0, output: 28 } },
  { re: /glm51/, price: { input: 6, cacheRead: 1.3, cacheWrite: 0, output: 24 } },
  { re: /glm5turbo/, price: { input: 5, cacheRead: 1.2, cacheWrite: 0, output: 22 } },
  { re: /glm5/, price: { input: 4, cacheRead: 1, cacheWrite: 0, output: 18 } },
  { re: /glm47flashx/, price: { input: 0.5, cacheRead: 0.1, cacheWrite: 0, output: 3 } },
  { re: /glm47flash|glm4flash|glmz1flash/, price: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 } },
  { re: /glm47/, price: { input: 2, cacheRead: 0.4, cacheWrite: 0, output: 8 } },
  { re: /glm45air/, price: { input: 0.8, cacheRead: 0.16, cacheWrite: 0, output: 2 } },
  { re: /glm4plus/, price: { input: 5, cacheRead: 2.5, cacheWrite: 0, output: 5 } },
  { re: /glm4airx/, price: { input: 10, cacheRead: 0, cacheWrite: 0, output: 10 } },
  { re: /glm4air/, price: { input: 0.5, cacheRead: 0.25, cacheWrite: 0, output: 0.5 } },
  { re: /glm4long/, price: { input: 1, cacheRead: 0.5, cacheWrite: 0, output: 1 } },
  { re: /glmz1airx/, price: { input: 5, cacheRead: 0, cacheWrite: 0, output: 5 } },
  { re: /glmz1air/, price: { input: 0.5, cacheRead: 0, cacheWrite: 0, output: 0.5 } },
  { re: /glmz1flashx/, price: { input: 0.1, cacheRead: 0, cacheWrite: 0, output: 0.1 } },
  { re: /glm4flashx/, price: { input: 0.1, cacheRead: 0.05, cacheWrite: 0, output: 0.1 } },
  { re: /glm/, price: { input: 8, cacheRead: 2, cacheWrite: 0, output: 28 } },

  { re: /gpt6[23]astra/, price: { input: 53.5224, cacheRead: 2.6761, cacheWrite: 66.903, output: 267.612 } },
  { re: /gpt6astra/, price: { input: 66.903, cacheRead: 6.6903, cacheWrite: 83.6288, output: 334.515 } },
  { re: /gpt6[12]sol/, price: { input: 13.3806, cacheRead: 0.669, cacheWrite: 16.7257, output: 66.903 } },
  { re: /gpt6sol/, price: { input: 13.3806, cacheRead: 1.3381, cacheWrite: 16.7257, output: 66.903 } },
  { re: /gpt61terra/, price: { input: 6.6903, cacheRead: 0.3345, cacheWrite: 8.3629, output: 33.4515 } },
  { re: /gpt56sol/, price: { input: 33.4515, cacheRead: 3.3452, cacheWrite: 41.8144, output: 200.709 } },
  { re: /gpt56terra/, price: { input: 13.3806, cacheRead: 1.3381, cacheWrite: 16.7257, output: 80.2836 } },
  { re: /gpt56luna/, price: { input: 1.3381, cacheRead: 0.1338, cacheWrite: 1.6726, output: 8.0284 } },
  { re: /gpt6luna/, price: { input: 0.669, cacheRead: 0.0669, cacheWrite: 0.8363, output: 3.3452 } },
  { re: /gpt/, price: { input: 13.3806, cacheRead: 0.669, cacheWrite: 16.7257, output: 66.903 } },

  { re: /claude.*fable.*52|claudefable52|claude.*mythos.*52|claudemythos52/, price: { input: 53.5224, cacheRead: 1.3381, cacheWrite: 66.903, output: 267.612 } },
  { re: /claude.*fable.*51|claudefable51/, price: { input: 66.903, cacheRead: 1.6726, cacheWrite: 83.6288, output: 334.515 } },
  { re: /claude.*fable|claudefable/, price: { input: 53.5224, cacheRead: 1.3381, cacheWrite: 66.903, output: 267.612 } },
  { re: /claude.*opus.*5[56]|claudeopus5[56]/, price: { input: 26.7612, cacheRead: 1.3381, cacheWrite: 33.4515, output: 133.806 } },
  { re: /claude.*opus.*5|claudeopus5/, price: { input: 33.4515, cacheRead: 3.3452, cacheWrite: 41.8144, output: 167.2575 } },
  { re: /claude.*opus.*4|claudeopus4/, price: { input: 33.4515, cacheRead: 3.3452, cacheWrite: 41.8144, output: 167.2575 } },
  { re: /claude.*opus|claudeopus/, price: { input: 26.7612, cacheRead: 1.3381, cacheWrite: 33.4515, output: 133.806 } },
  { re: /claude.*sonnet.*5[56]|claudesonnet5[56]/, price: { input: 13.3806, cacheRead: 0.669, cacheWrite: 16.7257, output: 66.903 } },
  { re: /claude.*sonnet.*4|claudesonnet4/, price: { input: 20.0709, cacheRead: 2.0071, cacheWrite: 25.0886, output: 100.3545 } },
  { re: /claude.*sonnet|claudesonnet/, price: { input: 13.3806, cacheRead: 0.669, cacheWrite: 16.7257, output: 66.903 } },
  { re: /claude.*haiku.*55|claudehaiku55/, price: { input: 0.669, cacheRead: 0.0669, cacheWrite: 0.8363, output: 3.3452 } },
  { re: /claude.*haiku.*45|claudehaiku45/, price: { input: 6.6903, cacheRead: 0.669, cacheWrite: 8.3629, output: 33.4515 } },
  { re: /claude.*haiku|claudehaiku/, price: { input: 0.669, cacheRead: 0.0669, cacheWrite: 0.8363, output: 3.3452 } },
  { re: /claude|opus|sonnet/, price: { input: 26.7612, cacheRead: 1.3381, cacheWrite: 33.4515, output: 133.806 } },

  { re: /grok4[67]/, price: { input: 13.3806, cacheRead: 3.3452, cacheWrite: 0, output: 40.1418 } },
  { re: /grok43/, price: { input: 8.3629, cacheRead: 2.0907, cacheWrite: 0, output: 16.7257 } },
  { re: /grok/, price: { input: 13.3806, cacheRead: 3.3452, cacheWrite: 0, output: 40.1418 } },

  { re: /gemini4.*carbon|gemini4.*argon|gemini4carbon|gemini4argon/, price: { input: 26.7612, cacheRead: 1.3381, cacheWrite: 0, output: 133.806 } },
  { re: /gemini4.*neon|gemini4neon/, price: { input: 20.0709, cacheRead: 2.0071, cacheWrite: 0, output: 100.3545 } },
  { re: /gemini4.*hydrogen|gemini4hydrogen/, price: { input: 10.0354, cacheRead: 1.0035, cacheWrite: 0, output: 50.1773 } },
  { re: /gemini3.*8flash|gemini38flash|gemini3.*7flash|gemini37flash/, price: { input: 5.0177, cacheRead: 0.5018, cacheWrite: 0, output: 25.0886 } },
  { re: /gemini/, price: { input: 26.7612, cacheRead: 1.3381, cacheWrite: 0, output: 133.806 } },

  { re: /kimi.*k32flash|kimik32flash/, price: { input: 2, cacheRead: 0.04, cacheWrite: 2, output: 8 } },
  { re: /kimi.*k31pro.*highspeed|kimik31prohighspeed/, price: { input: 26, cacheRead: 1.3, cacheWrite: 26, output: 136 } },
  { re: /kimi.*k31pro|kimik31pro/, price: { input: 13, cacheRead: 1.3, cacheWrite: 13, output: 68 } },
  { re: /kimi.*k3|kimik3/, price: { input: 20, cacheRead: 2, cacheWrite: 20, output: 100 } },
  { re: /kimi/, price: { input: 13, cacheRead: 1.3, cacheWrite: 13, output: 68 } },

  { re: /minimax.*m4.*highspeed|minimaxm4highspeed/, price: { input: 10, cacheRead: 0.6, cacheWrite: 0, output: 40 } },
  { re: /minimax.*m4|minimaxm4/, price: { input: 5, cacheRead: 0.3, cacheWrite: 0, output: 20 } },
  { re: /minimax/, price: { input: 5, cacheRead: 0.3, cacheWrite: 0, output: 20 } },

  { re: /ling.*33flash|ling33flash/, price: { input: 2.2, cacheRead: 0.22, cacheWrite: 0, output: 8.8 } },
  { re: /ling.*32flash|ling32flash/, price: { input: 2, cacheRead: 0.4, cacheWrite: 0, output: 6 } },
  { re: /ling.*32air|ling32air/, price: { input: 0.5, cacheRead: 0.1, cacheWrite: 0, output: 1.5 } },
  { re: /ling.*31flash|ling31flash/, price: { input: 2, cacheRead: 0.4, cacheWrite: 0, output: 6 } },

  { re: /qwen38max|qwen3.*8max/, price: { input: 12, cacheRead: 1.5, cacheWrite: 15, output: 36 } },
  { re: /qwen38flash|qwen3.*8flash/, price: { input: 0.8, cacheRead: 0.1, cacheWrite: 1, output: 2.7 } },
  { re: /qwen4max/, price: { input: 10, cacheRead: 1, cacheWrite: 12.5, output: 30 } },
  { re: /qwen37max|qwen3.*7max/, price: { input: 12, cacheRead: 1.5, cacheWrite: 15, output: 36 } },
  { re: /qwen37plus|qwen3.*7plus/, price: { input: 2, cacheRead: 0.2, cacheWrite: 2.5, output: 8 } },
  { re: /qwen35plus|qwen3.*5plus/, price: { input: 0.8, cacheRead: 0.08, cacheWrite: 1, output: 4.8 } },
  { re: /qwen38|qwen3.*8/, price: { input: 12, cacheRead: 1.5, cacheWrite: 15, output: 36 } },
  { re: /qwenplus/, price: { input: 0.8, cacheRead: 0.08, cacheWrite: 1, output: 2 } },
  { re: /qwenmax/, price: { input: 2.4, cacheRead: 0.24, cacheWrite: 3, output: 9.6 } },
  { re: /qwen/, price: { input: 0.8, cacheRead: 0.08, cacheWrite: 1, output: 2 } },

  { re: /mini|lite|nano|haiku|flash/, price: { input: 0.5, cacheRead: 0.05, cacheWrite: 1, output: 2 } },
  { re: /spark/, price: { input: 1, cacheRead: 0.1, cacheWrite: 2, output: 4 } }
];

function clampNumber(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function normalizeModelName(model: string): string {
  return String(model || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export function priceForModel(model: string): { price: ModelPrice; matched: boolean } {
  const normalized = normalizeModelName(model);
  for (const rule of BUILTIN_PRICE_RULES) {
    if (rule.re.test(normalized)) return { price: rule.price, matched: true };
  }
  return { price: BUILTIN_DEFAULT_PRICE, matched: false };
}

export function estimateModelCost(item: ModelCostInput): ModelCostBreakdown {
  const { price, matched } = priceForModel(item.modelName);
  const nonCachedInput = clampNumber(item.inputTokens);
  const cacheRead = clampNumber(item.cacheReadTokens);
  const cacheWrite = clampNumber(item.cacheWriteTokens);
  const output = clampNumber(item.outputTokens);
  const cost =
    (nonCachedInput * price.input +
      cacheRead * price.cacheRead +
      cacheWrite * price.cacheWrite +
      output * price.output) /
    1e6;
  const tokens =
    clampNumber(item.totalTokens) > 0
      ? clampNumber(item.totalTokens)
      : nonCachedInput + cacheRead + output;
  return {
    modelName: item.modelName,
    cost,
    tokens,
    price,
    matched
  };
}

export function estimateUserCost(items: readonly ModelCostInput[], truncated = false): UserCostEstimate {
  const models = items
    .map((item) => estimateModelCost(item))
    .filter((model) => model.cost > 0 || model.tokens > 0)
    .sort((a, b) => b.cost - a.cost || b.tokens - a.tokens);
  const total = models.reduce((sum, model) => sum + model.cost, 0);
  return { total, models, truncated };
}

export function formatCost(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '¥0.00';
  if (value < 0.01) return `¥${value.toFixed(4)}`;
  return `¥${value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatCostExact(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '¥0.00';
  const rounded = Math.round(value * 1e6) / 1e6;
  return `¥${rounded.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 6 })}`;
}

export function costTooltip(estimate: UserCostEstimate | null | undefined): string {
  if (!estimate) return PRICING_NOTE;
  const lines = [PRICING_NOTE];
  const top = estimate.models.slice(0, 5);
  for (const model of top) {
    lines.push(`${model.modelName}：${formatCostExact(model.cost)}`);
  }
  if (estimate.models.length > top.length) {
    const restCost = estimate.models.slice(top.length).reduce((sum, model) => sum + model.cost, 0);
    lines.push(`其余 ${estimate.models.length - top.length} 个模型：${formatCostExact(restCost)}`);
  }
  if (estimate.truncated) lines.push('模型明细超过接口上限，估算为下限');
  return lines.join('\n');
}
