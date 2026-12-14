import anthropicSvg from '@lobehub/icons-static-svg/icons/anthropic.svg';
import baichuanColorSvg from '@lobehub/icons-static-svg/icons/baichuan-color.svg';
import claudeColorSvg from '@lobehub/icons-static-svg/icons/claude-color.svg';
import cohereColorSvg from '@lobehub/icons-static-svg/icons/cohere-color.svg';
import deepseekColorSvg from '@lobehub/icons-static-svg/icons/deepseek-color.svg';
import doubaoColorSvg from '@lobehub/icons-static-svg/icons/doubao-color.svg';
import geminiColorSvg from '@lobehub/icons-static-svg/icons/gemini-color.svg';
import gemmaColorSvg from '@lobehub/icons-static-svg/icons/gemma-color.svg';
import grokSvg from '@lobehub/icons-static-svg/icons/grok.svg';
import hunyuanColorSvg from '@lobehub/icons-static-svg/icons/hunyuan-color.svg';
import kimiColorSvg from '@lobehub/icons-static-svg/icons/kimi-color.svg';
import metaColorSvg from '@lobehub/icons-static-svg/icons/meta-color.svg';
import minimaxColorSvg from '@lobehub/icons-static-svg/icons/minimax-color.svg';
import mistralColorSvg from '@lobehub/icons-static-svg/icons/mistral-color.svg';
import nvidiaColorSvg from '@lobehub/icons-static-svg/icons/nvidia-color.svg';
import openaiSvg from '@lobehub/icons-static-svg/icons/openai.svg';
import perplexityColorSvg from '@lobehub/icons-static-svg/icons/perplexity-color.svg';
import qwenColorSvg from '@lobehub/icons-static-svg/icons/qwen-color.svg';
import sparkColorSvg from '@lobehub/icons-static-svg/icons/spark-color.svg';
import stepfunColorSvg from '@lobehub/icons-static-svg/icons/stepfun-color.svg';
import wenxinColorSvg from '@lobehub/icons-static-svg/icons/wenxin-color.svg';
import yiColorSvg from '@lobehub/icons-static-svg/icons/yi-color.svg';
import zhipuColorSvg from '@lobehub/icons-static-svg/icons/zhipu-color.svg';
import type { ModelStatItem } from '../types';
import { toNumber } from './format';

export interface ModelMeta {
  id: string;
  vendor: string;
  iconSrc: string | null;
  /** True for pure currentColor SVGs (inverted via dark:invert). */
  mono: boolean;
  /** True for SVGs mixing brand color + currentColor (e.g. kimi-color.svg). */
  mixedCurrentColor?: boolean;
  accentColor: string;
}

interface MatcherRule {
  meta: ModelMeta;
  /** Matched against the normalized leaf segment first (after stripping provider/ and :tag/@rev). */
  matchLeaf: (leaf: string) => boolean;
  /** Matched against full lowercased string only if no leaf matcher hit. */
  matchFull?: (full: string) => boolean;
}

const OTHER_META: ModelMeta = {
  id: 'other',
  vendor: 'Other',
  iconSrc: null,
  mono: false,
  accentColor: '#64748b'
};

const CLAUDE_META: ModelMeta = {
  id: 'claude',
  vendor: 'Anthropic',
  iconSrc: claudeColorSvg,
  mono: false,
  accentColor: '#d97706'
};

const OPENAI_META: ModelMeta = {
  id: 'openai',
  vendor: 'OpenAI',
  iconSrc: openaiSvg,
  mono: true,
  accentColor: '#10b981'
};

const RULES: MatcherRule[] = [
  {
    meta: {
      id: 'deepseek',
      vendor: 'DeepSeek',
      iconSrc: deepseekColorSvg,
      mono: false,
      accentColor: '#4d6bfe'
    },
    matchLeaf: (s) => s.includes('deepseek')
  },
  {
    meta: CLAUDE_META,
    matchLeaf: (s) => s.includes('claude')
  },
  {
    meta: OPENAI_META,
    matchLeaf: (s) =>
      s.includes('gpt') ||
      s.includes('chatgpt') ||
      s.includes('codex') ||
      s.includes('davinci') ||
      /(^|[^a-z0-9])(o1|o3|o4)([^a-z0-9]|$)/.test(s),
    matchFull: (full) => full.includes('openai')
  },
  {
    meta: {
      id: 'gemini',
      vendor: 'Google',
      iconSrc: geminiColorSvg,
      mono: false,
      accentColor: '#3b82f6'
    },
    matchLeaf: (s) => s.includes('gemini')
  },
  {
    meta: {
      id: 'gemma',
      vendor: 'Google',
      iconSrc: gemmaColorSvg,
      mono: false,
      accentColor: '#2563eb'
    },
    matchLeaf: (s) => s.includes('gemma')
  },
  {
    meta: {
      id: 'qwen',
      vendor: 'Qwen',
      iconSrc: qwenColorSvg,
      mono: false,
      accentColor: '#6366f1'
    },
    matchLeaf: (s) => s.includes('qwen') || s.includes('qwq') || s.includes('qvq')
  },
  {
    meta: {
      id: 'kimi',
      vendor: 'Moonshot',
      iconSrc: kimiColorSvg,
      mono: false,
      mixedCurrentColor: true,
      accentColor: '#1783ff'
    },
    matchLeaf: (s) => s.includes('kimi') || s.includes('moonshot')
  },
  {
    meta: {
      id: 'glm',
      vendor: 'Zhipu',
      iconSrc: zhipuColorSvg,
      mono: false,
      accentColor: '#3859ff'
    },
    matchLeaf: (s) => s.includes('glm') || s.includes('chatglm') || s.includes('zhipu'),
    matchFull: (full) => /(^|[/:_-])z-ai([/:_-]|$)/.test(full)
  },
  {
    meta: {
      id: 'grok',
      vendor: 'xAI',
      iconSrc: grokSvg,
      mono: true,
      accentColor: '#f43f5e'
    },
    matchLeaf: (s) => s.includes('grok'),
    matchFull: (full) => /(^|[/:_-])x-?ai([/:_-]|$)/.test(full)
  },
  {
    meta: {
      id: 'llama',
      vendor: 'Meta',
      iconSrc: metaColorSvg,
      mono: false,
      accentColor: '#0284c7'
    },
    matchLeaf: (s) => s.includes('llama') || s.includes('meta-llama')
  },
  {
    meta: {
      id: 'mistral',
      vendor: 'Mistral',
      iconSrc: mistralColorSvg,
      mono: false,
      accentColor: '#f97316'
    },
    matchLeaf: (s) =>
      s.includes('mistral') ||
      s.includes('mixtral') ||
      s.includes('codestral') ||
      s.includes('pixtral') ||
      s.includes('ministral')
  },
  {
    meta: {
      id: 'minimax',
      vendor: 'MiniMax',
      iconSrc: minimaxColorSvg,
      mono: false,
      accentColor: '#ec4899'
    },
    matchLeaf: (s) => s.includes('minimax') || s.includes('abab')
  },
  {
    meta: {
      id: 'doubao',
      vendor: 'ByteDance',
      iconSrc: doubaoColorSvg,
      mono: false,
      accentColor: '#06b6d4'
    },
    matchLeaf: (s) => s.includes('doubao') || s.startsWith('seed-'),
    matchFull: (full) => full.includes('bytedance')
  },
  {
    meta: {
      id: 'stepfun',
      vendor: 'StepFun',
      iconSrc: stepfunColorSvg,
      mono: false,
      accentColor: '#0ea5e9'
    },
    matchLeaf: (s) => s.includes('stepfun') || s.startsWith('step-')
  },
  {
    meta: {
      id: 'hunyuan',
      vendor: 'Tencent',
      iconSrc: hunyuanColorSvg,
      mono: false,
      accentColor: '#2563eb'
    },
    matchLeaf: (s) => s.includes('hunyuan')
  },
  {
    meta: {
      id: 'wenxin',
      vendor: 'Baidu',
      iconSrc: wenxinColorSvg,
      mono: false,
      accentColor: '#3b82f6'
    },
    matchLeaf: (s) => s.includes('ernie') || s.includes('wenxin')
  },
  {
    meta: {
      id: 'spark',
      vendor: 'iFLYTEK',
      iconSrc: sparkColorSvg,
      mono: false,
      accentColor: '#0ea5e9'
    },
    matchLeaf: (s) => s.includes('spark')
  },
  {
    meta: {
      id: 'yi',
      vendor: '01.AI',
      iconSrc: yiColorSvg,
      mono: false,
      accentColor: '#14b8a6'
    },
    matchLeaf: (s) => /(^|[^a-z0-9])yi([^a-z0-9]|$)/.test(s)
  },
  {
    meta: {
      id: 'baichuan',
      vendor: 'Baichuan',
      iconSrc: baichuanColorSvg,
      mono: false,
      accentColor: '#f59e0b'
    },
    matchLeaf: (s) => s.includes('baichuan')
  },
  {
    meta: {
      id: 'cohere',
      vendor: 'Cohere',
      iconSrc: cohereColorSvg,
      mono: false,
      accentColor: '#10b981'
    },
    matchLeaf: (s) => s.includes('cohere') || s.startsWith('command-')
  },
  {
    meta: {
      id: 'perplexity',
      vendor: 'Perplexity',
      iconSrc: perplexityColorSvg,
      mono: false,
      accentColor: '#06b6d4'
    },
    matchLeaf: (s) => s.includes('perplexity') || s.includes('sonar')
  },
  {
    meta: {
      id: 'nvidia',
      vendor: 'NVIDIA',
      iconSrc: nvidiaColorSvg,
      mono: false,
      accentColor: '#84cc16'
    },
    matchLeaf: (s) => s.includes('nvidia') || s.includes('nemotron')
  },
  {
    meta: {
      id: 'anthropic',
      vendor: 'Anthropic',
      iconSrc: anthropicSvg,
      mono: true,
      accentColor: '#d97706'
    },
    matchLeaf: (s) => s.includes('anthropic')
  }
];

function extractLeaf(lowerModel: string): string {
  const segments = lowerModel.split('/').filter((seg) => seg.length > 0);
  const last = segments.length > 0 ? segments[segments.length - 1] : lowerModel;
  return last.replace(/[:@][^/:@]+$/, '');
}

/**
 * Resolves a model identifier (with arbitrary provider prefixes or :tag/@version suffixes,
 * e.g. `xxx/deepseek`, `openai-proxy/deepseek-v3`, `openrouter/deepseek/deepseek-r1:free`)
 * to its authentic vendor brand metadata and SVG icon.
 */
export function resolveModelMeta(rawName: string | null | undefined): ModelMeta {
  const raw = typeof rawName === 'string' ? rawName.trim() : '';
  if (raw.length === 0) return OTHER_META;

  const lower = raw.toLowerCase();
  const leaf = extractLeaf(lower);

  for (const rule of RULES) {
    if (rule.matchLeaf(leaf)) return rule.meta;
  }

  for (const rule of RULES) {
    if (rule.matchLeaf(lower) || rule.matchFull?.(lower)) return rule.meta;
  }

  return OTHER_META;
}

export function modelKey(rawName: string): string {
  const raw = typeof rawName === "string" ? rawName.trim() : "";
  if (raw.length === 0) return "";
  return extractLeaf(raw.toLowerCase())
    .replace(/[._]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

export function modelDisplay(rawName: string): string {
  const raw = typeof rawName === "string" ? rawName.trim() : "";
  if (raw.length === 0) return rawName;
  const segments = raw.split("/").filter((seg) => seg.length > 0);
  const last = segments.length > 0 ? segments[segments.length - 1] : raw;
  return last.replace(/[:@][^/:@]+$/, "").trim() || raw;
}

export function mergeModelStats(items: readonly ModelStatItem[]): ModelStatItem[] {
  const groups = new Map<string, { item: ModelStatItem; names: Map<string, number> }>();
  for (const source of items) {
    const key = modelKey(source.modelName) || source.modelName.toLowerCase();
    const display = modelDisplay(source.modelName);
    const group = groups.get(key);
    if (!group) {
      groups.set(key, {
        item: { ...source, modelName: display },
        names: new Map([[display, toNumber(source.totalTokens)]])
      });
      continue;
    }
    const target = group.item;
    target.totalTokens += toNumber(source.totalTokens);
    target.inputTokens += toNumber(source.inputTokens);
    target.cacheReadTokens += toNumber(source.cacheReadTokens);
    target.cacheWriteTokens += toNumber(source.cacheWriteTokens);
    target.outputTokens += toNumber(source.outputTokens);
    target.requests += toNumber(source.requests);
    target.errors += toNumber(source.errors);
    target.users = Math.max(target.users, toNumber(source.users));
    target.activeDays = Math.max(target.activeDays, toNumber(source.activeDays));
    target.share += toNumber(source.share);
    if (source.firstDate && (!target.firstDate || source.firstDate < target.firstDate)) {
      target.firstDate = source.firstDate;
    }
    if (source.lastDate && (!target.lastDate || source.lastDate > target.lastDate)) {
      target.lastDate = source.lastDate;
    }
    group.names.set(display, (group.names.get(display) ?? 0) + toNumber(source.totalTokens));
  }
  return Array.from(groups.values())
    .map(({ item, names }) => {
      let bestName = item.modelName;
      let bestTokens = -1;
      for (const [name, tokens] of names) {
        if (tokens > bestTokens || (tokens === bestTokens && name < bestName)) {
          bestTokens = tokens;
          bestName = name;
        }
      }
      item.modelName = bestName;
      const denom = item.inputTokens + item.cacheReadTokens + item.cacheWriteTokens;
      item.cacheHitRate = denom > 0 ? item.cacheReadTokens / denom : 0;
      item.avgTokensPerRequest = item.requests > 0 ? item.totalTokens / item.requests : 0;
      return item;
    })
    .sort((a, b) => b.totalTokens - a.totalTokens || a.modelName.localeCompare(b.modelName));
}
