import { Cpu } from 'lucide-react';
import { resolveModelMeta } from '../lib/models';

interface ModelBadgeProps {
  model: string | null | undefined;
  size?: 'sm' | 'md';
  variant?: 'pill' | 'plain';
  className?: string;
}

export function ModelBadge({ model, size = 'sm', variant = 'pill', className = '' }: ModelBadgeProps) {
  const raw = typeof model === 'string' ? model.trim() : '';
  const display = raw.length > 0 ? raw : '暂无模型';
  const meta = resolveModelMeta(raw);

  const iconSize = size === 'md' ? 16 : 14;
  const filterClass = meta.mono
    ? 'dark:invert'
    : meta.mixedCurrentColor
      ? 'dark:[filter:invert(1)_hue-rotate(180deg)]'
      : '';

  const iconNode = meta.iconSrc ? (
    <img
      src={meta.iconSrc}
      alt=""
      aria-hidden="true"
      width={iconSize}
      height={iconSize}
      className={`shrink-0 object-contain ${size === 'md' ? 'h-4 w-4' : 'h-3.5 w-3.5'} ${filterClass}`}
      loading="lazy"
    />
  ) : (
    <Cpu size={iconSize} className="shrink-0 text-muted" aria-hidden="true" />
  );

  if (variant === 'plain') {
    return (
      <span className={`inline-flex min-w-0 items-center gap-1.5 ${className}`} title={display}>
        {iconNode}
        <span className={`truncate font-mono ${size === 'md' ? 'text-xs' : 'text-[11px]'} text-ink`}>
          {display}
        </span>
      </span>
    );
  }

  return (
    <span
      className={`inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-md border border-line/80 bg-panel/75 px-2 py-0.5 ${className}`}
      title={`${display}（${meta.vendor}）`}
    >
      {iconNode}
      <span className={`truncate font-mono ${size === 'md' ? 'text-xs' : 'text-[11px]'} text-ink`}>
        {display}
      </span>
    </span>
  );
}
