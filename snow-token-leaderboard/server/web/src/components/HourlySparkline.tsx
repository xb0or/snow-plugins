import { formatTokens } from '../lib/format';

interface HourlySparklineProps {
  values?: number[];
  className?: string;
}

export function HourlySparkline({ values, className = '' }: HourlySparklineProps) {
  if (!values || values.length === 0) return null;
  if (!values.some((value) => value > 0)) return null;
  const max = Math.max(...values, 1);
  const total = values.reduce((sum, value) => sum + value, 0);
  const width = 72;
  const height = 18;
  const gap = 1;
  const barWidth = (width - gap * (values.length - 1)) / values.length;
  return (
    <span
      className={`inline-flex items-center text-accent ${className}`}
      title={`近 24 小时共 ${formatTokens(total)} Tokens`}
    >
      <svg
        viewBox={`0 0 ${width} ${height}`}
        width={width}
        height={height}
        role="img"
        aria-label={`近 24 小时每小时 Tokens 趋势，共 ${formatTokens(total)} Tokens`}
        className="overflow-visible"
      >
        {values.map((value, index) => {
          const barHeight = value > 0 ? Math.max(1.5, (value / max) * height) : 1;
          const hoursAgo = values.length - 1 - index;
          const label = hoursAgo === 0 ? '当前小时' : `${hoursAgo} 小时前`;
          return (
            <rect
              key={index}
              x={index * (barWidth + gap)}
              y={height - barHeight}
              width={barWidth}
              height={barHeight}
              rx={0.6}
              fill="currentColor"
              opacity={value > 0 ? 0.85 : 0.18}
            >
              <title>{`${label}：${formatTokens(value)} Tokens`}</title>
            </rect>
          );
        })}
      </svg>
    </span>
  );
}
