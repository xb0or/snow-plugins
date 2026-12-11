import { useCallback, useEffect, useState } from 'react';

export type StylePreset = 'linear' | 'cyber' | 'snow' | 'terminal';
export type TableDensity = 'comfortable' | 'compact';
export type ChartType = 'bar' | 'area';
export type ChartMetric = 'tokens' | 'requests';
export type MotionLevel = 'rich' | 'subtle' | 'off';

export interface StylePresetMeta {
  id: StylePreset;
  name: string;
  shortName: string;
  tagline: string;
  swatches: [string, string, string];
  previewRadius: string;
}

export const STYLE_PRESETS: StylePresetMeta[] = [
  {
    id: 'linear',
    name: '精致极简数据台',
    shortName: '极简数据台',
    tagline: 'Linear 风格 · 1+4 Bento 与追赶战报',
    swatches: ['#fafafa', '#10b981', '#18181b'],
    previewRadius: '8px'
  },
  {
    id: 'cyber',
    name: '暗夜竞技遥测舱',
    shortName: '暗夜遥测舱',
    tagline: '玻璃质感 · 遥测双栏与金属领奖台',
    swatches: ['#090d16', '#22c55e', '#22d3ee'],
    previewRadius: '10px'
  },
  {
    id: 'snow',
    name: '冰雪轻盈 Bento',
    shortName: '冰雪 Bento',
    tagline: 'Snow 冰川风 · 融合首屏与详情抽屉',
    swatches: ['#f2f7fb', '#0ea5e9', '#10b981'],
    previewRadius: '14px'
  },
  {
    id: 'terminal',
    name: '终端硬核仪表盘',
    shortName: '终端仪表盘',
    tagline: 'Swiss Mono · 快捷键与高密度网格',
    swatches: ['#090a0b', '#10b981', '#f59e0b'],
    previewRadius: '2px'
  }
];

const STYLE_KEY = 'snow.token-leaderboard.ui-style.v1';
const DENSITY_KEY = 'snow.token-leaderboard.density.v1';
const CHART_TYPE_KEY = 'snow.token-leaderboard.chart-type.v1';
const CHART_METRIC_KEY = 'snow.token-leaderboard.chart-metric.v1';
const MOTION_KEY = 'snow.token-leaderboard.motion-level.v1';
const LEGACY_ANIMATED_BG_KEY = 'snow.token-leaderboard.animated-bg.v1';

const VALID_STYLES = new Set<StylePreset>(['linear', 'cyber', 'snow', 'terminal']);

function isStylePreset(value: string | null): value is StylePreset {
  return value !== null && VALID_STYLES.has(value as StylePreset);
}

function readUrlStyle(): StylePreset | null {
  try {
    const value = new URLSearchParams(window.location.search).get('style');
    if (isStylePreset(value)) return value;
  } catch (error) {
    void error;
  }
  return null;
}

function readStored<T extends string>(key: string, valid: readonly T[], fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw !== null && (valid as readonly string[]).includes(raw)) {
      return raw as T;
    }
  } catch (error) {
    void error;
  }
  return fallback;
}

function writeStored(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch (error) {
    void error;
  }
}

function readInitialMotionLevel(): MotionLevel {
  try {
    const raw = window.localStorage.getItem(MOTION_KEY);
    if (raw === 'rich' || raw === 'subtle' || raw === 'off') return raw;
    const legacy = window.localStorage.getItem(LEGACY_ANIMATED_BG_KEY);
    if (legacy === 'false') return 'off';
  } catch (error) {
    void error;
  }
  return 'rich';
}

export function useUiPreferences() {
  const [preset, setPresetState] = useState<StylePreset>(
    () => readUrlStyle() ?? readStored<StylePreset>(STYLE_KEY, ['linear', 'cyber', 'snow', 'terminal'], 'linear')
  );
  const [density, setDensityState] = useState<TableDensity>(() =>
    readStored<TableDensity>(DENSITY_KEY, ['comfortable', 'compact'], 'comfortable')
  );
  const [chartType, setChartTypeState] = useState<ChartType>(() =>
    readStored<ChartType>(CHART_TYPE_KEY, ['bar', 'area'], 'bar')
  );
  const [chartMetric, setChartMetricState] = useState<ChartMetric>(() =>
    readStored<ChartMetric>(CHART_METRIC_KEY, ['tokens', 'requests'], 'tokens')
  );
  const [motionLevel, setMotionLevelState] = useState<MotionLevel>(() => readInitialMotionLevel());

  useEffect(() => {
    document.documentElement.dataset.style = preset;
  }, [preset]);

  useEffect(() => {
    document.documentElement.dataset.motion = motionLevel;
    document.documentElement.dataset.animatedBg = motionLevel === 'off' ? 'off' : 'on';
  }, [motionLevel]);

  const setPreset = useCallback((next: StylePreset) => {
    setPresetState(next);
    writeStored(STYLE_KEY, next);
  }, []);

  const setDensity = useCallback((next: TableDensity) => {
    setDensityState(next);
    writeStored(DENSITY_KEY, next);
  }, []);

  const setChartType = useCallback((next: ChartType) => {
    setChartTypeState(next);
    writeStored(CHART_TYPE_KEY, next);
  }, []);

  const setChartMetric = useCallback((next: ChartMetric) => {
    setChartMetricState(next);
    writeStored(CHART_METRIC_KEY, next);
  }, []);

  const setMotionLevel = useCallback((next: MotionLevel) => {
    setMotionLevelState(next);
    writeStored(MOTION_KEY, next);
  }, []);

  const resetPreferences = useCallback(() => {
    setPreset('linear');
    setDensity('comfortable');
    setChartType('bar');
    setChartMetric('tokens');
    setMotionLevel('rich');
  }, [setChartMetric, setChartType, setDensity, setMotionLevel, setPreset]);

  return {
    preset,
    setPreset,
    density,
    setDensity,
    chartType,
    setChartType,
    chartMetric,
    setChartMetric,
    motionLevel,
    setMotionLevel,
    resetPreferences
  };
}
