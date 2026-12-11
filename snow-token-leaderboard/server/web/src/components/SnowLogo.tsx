import { useId } from 'react';

interface SnowLogoProps {
  size?: number;
  className?: string;
}

export function SnowLogo({ size = 36, className = '' }: SnowLogoProps) {
  const uid = useId().replace(/:/g, '');
  const bgId = `${uid}-bg`;
  const flakeId = `${uid}-flake`;
  const bubbleId = `${uid}-bubble`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      width={size}
      height={size}
      fill="none"
      className={className}
      aria-label="Snow App"
    >
      <defs>
        <linearGradient id={bgId} x1="6" y1="6" x2="58" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#0f172a" />
          <stop offset="55%" stopColor="#13233a" />
          <stop offset="100%" stopColor="#0d2b38" />
        </linearGradient>
        <linearGradient id={flakeId} x1="8" y1="8" x2="32" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#38bdf8" />
          <stop offset="55%" stopColor="#60a5fa" />
          <stop offset="100%" stopColor="#818cf8" />
        </linearGradient>
        <linearGradient id={bubbleId} x1="18" y1="16" x2="56" y2="56" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#22d3ee" />
          <stop offset="55%" stopColor="#10b981" />
          <stop offset="100%" stopColor="#34d399" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="14" fill={`url(#${bgId})`} />
      <rect
        x="2.75"
        y="2.75"
        width="58.5"
        height="58.5"
        rx="13.25"
        stroke={`url(#${flakeId})`}
        strokeOpacity="0.38"
        strokeWidth="1.5"
      />
      <path
        d="M32 18h14a8 8 0 0 1 8 8v16a8 8 0 0 1-8 8H31l-7.5 6.5V50H22a8 8 0 0 1-8-8V34"
        stroke={`url(#${bubbleId})`}
        strokeWidth="3.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M28 32l6 4.5-6 4.5"
        stroke={`url(#${bubbleId})`}
        strokeWidth="3.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M38.5 41.5h6.5" stroke="#38bdf8" strokeWidth="3.4" strokeLinecap="round" />
      <g stroke={`url(#${flakeId})`} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M19 9v18M11.2 13.5l15.6 9M26.8 13.5l-15.6 9" />
        <path d="M16.6 11.4l2.4 2.1 2.4-2.1" />
        <path d="M16.6 24.6l2.4-2.1 2.4 2.1" />
        <path d="M11.6 16.4l2.9-.7-.8-2.8" />
        <path d="M26.4 19.6l-2.9.7.8 2.8" />
      </g>
    </svg>
  );
}
