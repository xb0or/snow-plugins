import { useEffect, useRef, useState } from 'react';
import { Check, Monitor, Moon, Palette, RotateCcw, Sparkles, Sun } from 'lucide-react';
import type { ThemeMode } from '../hooks/useTheme';
import {
  STYLE_PRESETS,
  type ChartMetric,
  type ChartType,
  type MotionLevel,
  type StylePreset,
  type TableDensity
} from '../hooks/useUiPreferences';

interface StyleSwitcherProps {
  preset: StylePreset;
  onPresetChange: (next: StylePreset) => void;
  themeMode: ThemeMode;
  onThemeChange: (next: ThemeMode) => void;
  density: TableDensity;
  onDensityChange: (next: TableDensity) => void;
  motionLevel: MotionLevel;
  onMotionLevelChange: (next: MotionLevel) => void;
  chartType: ChartType;
  onChartTypeChange: (next: ChartType) => void;
  chartMetric: ChartMetric;
  onChartMetricChange: (next: ChartMetric) => void;
  onReset: () => void;
}

const THEME_OPTIONS: Array<{ value: ThemeMode; label: string; icon: typeof Sun }> = [
  { value: 'light', label: '浅色', icon: Sun },
  { value: 'dark', label: '深色', icon: Moon },
  { value: 'system', label: '跟随系统', icon: Monitor }
];

function PresetWireframe({ id }: { id: StylePreset }) {
  if (id === 'cyber') {
    return (
      <div className="grid w-full grid-cols-3 gap-1 rounded bg-slate-950/80 p-1.5" aria-hidden="true">
        <div className="col-span-2 h-3 rounded-sm bg-emerald-500/45" />
        <div className="h-3 rounded-sm bg-cyan-400/50" />
        <div className="col-span-3 h-1.5 rounded-sm bg-slate-700/80" />
      </div>
    );
  }
  if (id === 'snow') {
    return (
      <div className="grid w-full grid-cols-3 gap-1 rounded-lg bg-sky-50 p-1.5 dark:bg-sky-950/60" aria-hidden="true">
        <div className="h-4.5 rounded-md bg-sky-400/40" />
        <div className="col-span-2 h-4.5 rounded-md bg-emerald-400/30" />
      </div>
    );
  }
  if (id === 'terminal') {
    return (
      <div className="grid w-full grid-cols-4 gap-0.5 border border-zinc-400/50 bg-zinc-900 p-1" aria-hidden="true">
        <div className="h-1.5 bg-emerald-500" />
        <div className="h-1.5 bg-amber-400" />
        <div className="h-1.5 bg-blue-400" />
        <div className="h-1.5 bg-zinc-600" />
        <div className="col-span-4 mt-0.5 h-2 border border-zinc-700 bg-zinc-950" />
      </div>
    );
  }
  return (
    <div className="grid w-full grid-cols-3 gap-1 rounded bg-zinc-100 p-1.5 dark:bg-zinc-800/80" aria-hidden="true">
      <div className="h-4.5 rounded-sm bg-emerald-500/35" />
      <div className="col-span-2 grid grid-cols-2 gap-1">
        <div className="h-2 rounded-sm bg-zinc-300 dark:bg-zinc-600" />
        <div className="h-2 rounded-sm bg-zinc-300 dark:bg-zinc-600" />
        <div className="h-2 rounded-sm bg-zinc-300 dark:bg-zinc-600" />
        <div className="h-2 rounded-sm bg-zinc-300 dark:bg-zinc-600" />
      </div>
    </div>
  );
}

export function StyleSwitcher({
  preset,
  onPresetChange,
  themeMode,
  onThemeChange,
  density,
  onDensityChange,
  motionLevel,
  onMotionLevelChange,
  chartType,
  onChartTypeChange,
  chartMetric,
  onChartMetricChange,
  onReset
}: StyleSwitcherProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const activeMeta = STYLE_PRESETS.find((item) => item.id === preset) ?? STYLE_PRESETS[0];

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={`工作台风格：${activeMeta.name}，点击配置`}
        title="工作台风格与显示偏好"
        className="inline-flex h-9 items-center gap-2 rounded-[var(--radius-control)] border border-line bg-card px-2.5 text-xs font-medium text-ink transition-colors hover:bg-panel"
      >
        <Palette size={15} className="shrink-0 text-accent" aria-hidden="true" />
        <span className="hidden whitespace-nowrap sm:inline">{activeMeta.shortName}</span>
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label="工作台风格与显示偏好"
          style={{ backgroundColor: 'rgb(var(--c-card))' }}
          className="card absolute right-0 top-11 z-40 w-[min(94vw,412px)] p-3.5 shadow-lift"
        >
          <div className="mb-2.5 flex items-center justify-between">
            <span className="text-xs font-semibold text-ink">工作台风格方案</span>
            <span className="text-[11px] text-muted">实时预览 · 自动保存</span>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {STYLE_PRESETS.map((item) => {
              const selected = item.id === preset;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onPresetChange(item.id)}
                  aria-pressed={selected}
                  className={`flex flex-col items-start gap-1.5 rounded-[var(--radius-control)] border p-2.5 text-left transition-colors ${
                    selected
                      ? 'border-accent bg-accent/[0.08]'
                      : 'border-line bg-page/60 hover:border-muted/50 hover:bg-panel/70'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1" aria-hidden="true">
                      {item.swatches.map((hex, index) => (
                        <span
                          key={index}
                          className="h-2.5 w-2.5 border border-black/15 dark:border-white/15"
                          style={{ backgroundColor: hex, borderRadius: item.previewRadius }}
                        />
                      ))}
                    </div>
                    {selected ? <Check size={13} className="shrink-0 text-accent" aria-hidden="true" /> : null}
                  </div>
                  <PresetWireframe id={item.id} />
                  <span className="text-xs font-semibold text-ink">{item.name}</span>
                  <span className="line-clamp-2 text-[11px] leading-4 text-muted">{item.tagline}</span>
                </button>
              );
            })}
          </div>

          <div className="mt-3 space-y-2.5 border-t border-line pt-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-muted">外观模式</span>
              <div className="seg-group" role="group" aria-label="外观模式">
                {THEME_OPTIONS.map((opt) => {
                  const Icon = opt.icon;
                  const active = themeMode === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => onThemeChange(opt.value)}
                      aria-pressed={active}
                      className={`seg-item inline-flex items-center gap-1 px-2 py-1 text-[11px] ${
                        active ? 'seg-item-active' : ''
                      }`}
                    >
                      <Icon size={11} aria-hidden="true" />
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted">
                <Sparkles size={11} className="text-accent" aria-hidden="true" />
                3D 背景与动效
              </span>
              <div className="seg-group" role="group" aria-label="3D 背景与动效">
                {(
                  [
                    { value: 'rich', label: '炫彩 3D' },
                    { value: 'subtle', label: '轻盈' },
                    { value: 'off', label: '关闭' }
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => onMotionLevelChange(opt.value)}
                    aria-pressed={motionLevel === opt.value}
                    className={`seg-item px-2 py-1 text-[11px] ${motionLevel === opt.value ? 'seg-item-active' : ''}`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-muted">表格密度</span>
              <div className="seg-group" role="group" aria-label="表格密度">
                <button
                  type="button"
                  onClick={() => onDensityChange('comfortable')}
                  aria-pressed={density === 'comfortable'}
                  className={`seg-item px-2.5 py-1 text-[11px] ${
                    density === 'comfortable' ? 'seg-item-active' : ''
                  }`}
                >
                  舒适
                </button>
                <button
                  type="button"
                  onClick={() => onDensityChange('compact')}
                  aria-pressed={density === 'compact'}
                  className={`seg-item px-2.5 py-1 text-[11px] ${density === 'compact' ? 'seg-item-active' : ''}`}
                >
                  紧凑
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-muted">趋势图默认</span>
              <div className="flex items-center gap-1.5">
                <div className="seg-group" role="group" aria-label="图表形态">
                  <button
                    type="button"
                    onClick={() => onChartTypeChange('bar')}
                    aria-pressed={chartType === 'bar'}
                    className={`seg-item px-2 py-1 text-[11px] ${chartType === 'bar' ? 'seg-item-active' : ''}`}
                  >
                    柱状
                  </button>
                  <button
                    type="button"
                    onClick={() => onChartTypeChange('area')}
                    aria-pressed={chartType === 'area'}
                    className={`seg-item px-2 py-1 text-[11px] ${chartType === 'area' ? 'seg-item-active' : ''}`}
                  >
                    面积
                  </button>
                </div>
                <div className="seg-group" role="group" aria-label="图表指标">
                  <button
                    type="button"
                    onClick={() => onChartMetricChange('tokens')}
                    aria-pressed={chartMetric === 'tokens'}
                    className={`seg-item px-2 py-1 text-[11px] ${chartMetric === 'tokens' ? 'seg-item-active' : ''}`}
                  >
                    Tokens
                  </button>
                  <button
                    type="button"
                    onClick={() => onChartMetricChange('requests')}
                    aria-pressed={chartMetric === 'requests'}
                    className={`seg-item px-2 py-1 text-[11px] ${chartMetric === 'requests' ? 'seg-item-active' : ''}`}
                  >
                    请求
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-3 flex items-center justify-between border-t border-line pt-2.5 text-[11px] text-muted">
            <span>偏好已保存在本地浏览器</span>
            <button
              type="button"
              onClick={onReset}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-muted transition-colors hover:bg-panel hover:text-ink"
            >
              <RotateCcw size={11} aria-hidden="true" />
              恢复默认
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
