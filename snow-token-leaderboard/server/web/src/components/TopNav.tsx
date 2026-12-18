import { Monitor, Moon, RefreshCw, Sun } from 'lucide-react';
import { SnowLogo } from './SnowLogo';
import type { Range } from '../types';
import type { ResolvedTheme, ThemeMode } from '../hooks/useTheme';
import { THEME_LABELS } from '../hooks/useTheme';
import type { ChartMetric, ChartType, MotionLevel, StylePreset, TableDensity } from '../hooks/useUiPreferences';
import { StyleSwitcher } from './StyleSwitcher';

export type ActiveTab = 'leaderboard' | 'models';

const RANGE_OPTIONS: Array<{ value: Range; label: string; keyHint: string }> = [
  { value: 'today', label: '今日', keyHint: '1' },
  { value: 'yesterday', label: '昨天', keyHint: '2' },
  { value: '7d', label: '近 7 天', keyHint: '3' },
  { value: '30d', label: '近 30 天', keyHint: '4' },
  { value: 'all', label: '全部时间', keyHint: '5' }
];

interface TopNavProps {
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  modelCount: number;
  range: Range;
  onRangeChange: (range: Range) => void;
  onRefresh: () => void;
  refreshing: boolean;
  themeMode: ThemeMode;
  resolvedTheme: ResolvedTheme;
  onCycleTheme: () => void;
  onThemeChange: (mode: ThemeMode) => void;
  preset: StylePreset;
  onPresetChange: (preset: StylePreset) => void;
  density: TableDensity;
  onDensityChange: (density: TableDensity) => void;
  motionLevel: MotionLevel;
  onMotionLevelChange: (level: MotionLevel) => void;
  chartType: ChartType;
  onChartTypeChange: (type: ChartType) => void;
  chartMetric: ChartMetric;
  onChartMetricChange: (metric: ChartMetric) => void;
  onResetPreferences: () => void;
}

export function TopNav({
  activeTab,
  onTabChange,
  modelCount,
  range,
  onRangeChange,
  onRefresh,
  refreshing,
  themeMode,
  resolvedTheme,
  onCycleTheme,
  onThemeChange,
  preset,
  onPresetChange,
  density,
  onDensityChange,
  motionLevel,
  onMotionLevelChange,
  chartType,
  onChartTypeChange,
  chartMetric,
  onChartMetricChange,
  onResetPreferences
}: TopNavProps) {
  const ThemeIcon = themeMode === 'light' ? Sun : themeMode === 'dark' ? Moon : Monitor;
  const themeLabel = `主题：${THEME_LABELS[themeMode]}，点击切换`;

  return (
    <header className="sticky top-0 z-30 border-b border-line bg-page/82 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1240px] flex-wrap items-center gap-3 px-4 py-3 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <SnowLogo size={36} className="shrink-0 rounded-[var(--radius-control)] shadow-sm" />
          <div className="min-w-0">
            <h1 className="truncate font-display text-base font-semibold tracking-tight text-ink">
              {preset === 'terminal' ? 'SNOW://TOKEN_LEADERBOARD' : 'Snow Token 排行榜'}
            </h1>
            <p className="hidden items-center gap-1.5 truncate text-xs text-muted sm:flex">
              <span
                className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-accent ${
                  motionLevel !== 'off' ? 'live-dot' : ''
                }`}
                aria-hidden="true"
              />
              <span className="truncate">全站 Token 用量与模型历史数据</span>
            </p>
          </div>
        </div>

        <div className="order-3 flex w-full flex-wrap items-center gap-2 sm:order-2 sm:ml-3 sm:w-auto">
          <div role="tablist" aria-label="视图切换" className="seg-group">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'leaderboard'}
              onClick={() => onTabChange('leaderboard')}
              className={`seg-item whitespace-nowrap ${activeTab === 'leaderboard' ? 'seg-item-active' : ''}`}
            >
              排行榜
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'models'}
              onClick={() => onTabChange('models')}
              className={`seg-item inline-flex items-center gap-1.5 whitespace-nowrap ${
                activeTab === 'models' ? 'seg-item-active' : ''
              }`}
            >
              <span>模型历史</span>
              {modelCount > 0 ? (
                <span className="rounded-full bg-panel px-1.5 py-0.2 font-mono text-[10px] text-muted tabular-nums">
                  {modelCount}
                </span>
              ) : null}
            </button>
          </div>

          <div role="group" aria-label="统计区间" className="seg-group flex-1 sm:flex-none">
            {RANGE_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => onRangeChange(option.value)}
                aria-pressed={range === option.value}
                title={`切换到${option.label}（快捷键 ${option.keyHint}）`}
                className={`seg-item flex-1 whitespace-nowrap sm:flex-none ${
                  range === option.value ? 'seg-item-active' : ''
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        <div className="order-2 ml-auto flex items-center gap-2 sm:order-3">
          <StyleSwitcher
            preset={preset}
            onPresetChange={onPresetChange}
            themeMode={themeMode}
            onThemeChange={onThemeChange}
            density={density}
            onDensityChange={onDensityChange}
            motionLevel={motionLevel}
            onMotionLevelChange={onMotionLevelChange}
            chartType={chartType}
            onChartTypeChange={onChartTypeChange}
            chartMetric={chartMetric}
            onChartMetricChange={onChartMetricChange}
            onReset={onResetPreferences}
          />
          <button
            type="button"
            onClick={onCycleTheme}
            aria-label={themeLabel}
            title={themeLabel}
            className="icon-btn"
          >
            <ThemeIcon size={17} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            aria-label={refreshing ? '正在刷新数据' : '刷新数据'}
            title={refreshing ? '正在刷新数据' : '刷新数据（快捷键 R）'}
            className="icon-btn"
          >
            <RefreshCw size={17} className={refreshing ? 'animate-spin' : ''} aria-hidden="true" />
          </button>
        </div>
      </div>

      {preset === 'terminal' ? (
        <div className="hidden border-t border-line/70 bg-panel/60 lg:block">
          <div className="mx-auto flex max-w-[1240px] items-center justify-between px-6 py-1.5 font-mono text-[11px] text-muted">
            <div className="flex items-center gap-4">
              <span>
                <kbd className="rounded border border-line bg-card px-1 text-[10px] text-ink">/</kbd> 搜索
              </span>
              <span>
                <kbd className="rounded border border-line bg-card px-1 text-[10px] text-ink">1-4</kbd> 区间
              </span>
              <span>
                <kbd className="rounded border border-line bg-card px-1 text-[10px] text-ink">T</kbd> 主题
              </span>
              <span>
                <kbd className="rounded border border-line bg-card px-1 text-[10px] text-ink">R</kbd> 刷新
              </span>
            </div>
            <span>点击任意用户行查看全量模型历史明细</span>
          </div>
        </div>
      ) : null}

      <div className="sr-only" aria-live="polite">
        {resolvedTheme === 'dark' ? '当前为深色主题' : '当前为浅色主题'}
      </div>
    </header>
  );
}
