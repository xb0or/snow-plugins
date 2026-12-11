import type { ResolvedTheme } from '../hooks/useTheme';
import type { StylePreset } from '../hooks/useUiPreferences';

export interface ChartPalette {
  axisText: string;
  axisLine: string;
  splitLine: string;
  tooltipBg: string;
  tooltipBorder: string;
  tooltipText: string;
  cardBg: string;
  series: [string, string, string];
  requestsLine: string;
  pie: string[];
  markLine: string;
}

const PRESET_LIGHT: Record<StylePreset, ChartPalette> = {
  linear: {
    axisText: '#64748b',
    axisLine: '#e4e4e7',
    splitLine: '#f1f5f9',
    tooltipBg: '#ffffff',
    tooltipBorder: '#e4e4e7',
    tooltipText: '#18181b',
    cardBg: '#ffffff',
    series: ['#10b981', '#3b82f6', '#f59e0b'],
    requestsLine: '#10b981',
    pie: ['#10b981', '#3b82f6', '#f59e0b', '#6366f1', '#ec4899', '#06b6d4', '#94a3b8'],
    markLine: '#64748b'
  },
  cyber: {
    axisText: '#475569',
    axisLine: '#cbd5e1',
    splitLine: '#e2e8f0',
    tooltipBg: '#ffffff',
    tooltipBorder: '#cbd5e1',
    tooltipText: '#0f172a',
    cardBg: '#ffffff',
    series: ['#10b981', '#06b6d4', '#f59e0b'],
    requestsLine: '#06b6d4',
    pie: ['#10b981', '#06b6d4', '#3b82f6', '#8b5cf6', '#f59e0b', '#f43f5e', '#94a3b8'],
    markLine: '#06b6d4'
  },
  snow: {
    axisText: '#566b82',
    axisLine: '#d6e3ef',
    splitLine: '#e8f1f9',
    tooltipBg: '#ffffff',
    tooltipBorder: '#d6e3ef',
    tooltipText: '#0f1c2e',
    cardBg: '#ffffff',
    series: ['#0ea5e9', '#10b981', '#f59e0b'],
    requestsLine: '#0ea5e9',
    pie: ['#0ea5e9', '#10b981', '#6366f1', '#f59e0b', '#ec4899', '#14b8a6', '#94a3b8'],
    markLine: '#0ea5e9'
  },
  terminal: {
    axisText: '#5c6066',
    axisLine: '#cecec6',
    splitLine: '#e2e2da',
    tooltipBg: '#fdfdfb',
    tooltipBorder: '#cecec6',
    tooltipText: '#121416',
    cardBg: '#fdfdfb',
    series: ['#059669', '#2563eb', '#d97706'],
    requestsLine: '#059669',
    pie: ['#059669', '#2563eb', '#d97706', '#7c3aed', '#dc2626', '#0891b2', '#71717a'],
    markLine: '#d97706'
  }
};

const PRESET_DARK: Record<StylePreset, ChartPalette> = {
  linear: {
    axisText: '#94a3b8',
    axisLine: '#2b303c',
    splitLine: '#1e222b',
    tooltipBg: '#13161d',
    tooltipBorder: '#2b303c',
    tooltipText: '#f1f5f9',
    cardBg: '#13161d',
    series: ['#34d399', '#60a5fa', '#fbbf24'],
    requestsLine: '#34d399',
    pie: ['#34d399', '#60a5fa', '#fbbf24', '#818cf8', '#f472b6', '#22d3ee', '#94a3b8'],
    markLine: '#94a3b8'
  },
  cyber: {
    axisText: '#94a3b8',
    axisLine: '#2d3a54',
    splitLine: '#1c2538',
    tooltipBg: '#101726',
    tooltipBorder: '#2d3a54',
    tooltipText: '#f8fafc',
    cardBg: '#101726',
    series: ['#22c55e', '#22d3ee', '#fbbf24'],
    requestsLine: '#22d3ee',
    pie: ['#22c55e', '#22d3ee', '#60a5fa', '#a78bfa', '#fbbf24', '#fb7185', '#94a3b8'],
    markLine: '#22d3ee'
  },
  snow: {
    axisText: '#93abc4',
    axisLine: '#263c56',
    splitLine: '#1b2d43',
    tooltipBg: '#111d2c',
    tooltipBorder: '#263c56',
    tooltipText: '#ecf4fc',
    cardBg: '#111d2c',
    series: ['#38bdf8', '#34d399', '#fbbf24'],
    requestsLine: '#38bdf8',
    pie: ['#38bdf8', '#34d399', '#818cf8', '#fbbf24', '#f472b6', '#2dd4bf', '#94a3b8'],
    markLine: '#38bdf8'
  },
  terminal: {
    axisText: '#8e96a0',
    axisLine: '#2e343c',
    splitLine: '#1d2127',
    tooltipBg: '#0e1012',
    tooltipBorder: '#2e343c',
    tooltipText: '#ecf0f2',
    cardBg: '#0e1012',
    series: ['#10b981', '#3b82f6', '#f59e0b'],
    requestsLine: '#10b981',
    pie: ['#10b981', '#3b82f6', '#f59e0b', '#a78bfa', '#f87171', '#22d3ee', '#9ca3af'],
    markLine: '#f59e0b'
  }
};

export function getChartPalette(theme: ResolvedTheme, preset: StylePreset = 'linear'): ChartPalette {
  return theme === 'dark' ? PRESET_DARK[preset] : PRESET_LIGHT[preset];
}
