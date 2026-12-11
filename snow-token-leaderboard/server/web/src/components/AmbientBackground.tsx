import { Suspense, lazy, memo, useCallback, useEffect, useRef, useState } from 'react';
import type { ResolvedTheme } from '../hooks/useTheme';
import type { MotionLevel, StylePreset } from '../hooks/useUiPreferences';

const ThreeBackground = lazy(() => import('./ThreeBackground'));

interface AmbientBackgroundProps {
  preset: StylePreset;
  theme: ResolvedTheme;
  motionLevel: MotionLevel;
}

interface SubtleParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  alpha: number;
  phase: number;
  alt: boolean;
}

function SubtleCanvas({ preset, theme }: { preset: StylePreset; theme: ResolvedTheme }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const isDark = theme === 'dark';
    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 1.5);

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const count = preset === 'snow' ? 48 : preset === 'terminal' ? 44 : preset === 'cyber' ? 42 : 36;
    const particles: SubtleParticle[] = Array.from({ length: count }, (_, idx) => ({
      x: Math.random() * width,
      y: Math.random() * height,
      vx:
        preset === 'snow'
          ? 0.25 + Math.random() * 0.35
          : preset === 'linear'
            ? (Math.random() - 0.5) * 0.42
            : (Math.random() - 0.5) * 0.18,
      vy:
        preset === 'snow'
          ? 0.55 + Math.random() * 0.85
          : preset === 'linear'
            ? (Math.random() - 0.5) * 0.42
            : -(0.45 + Math.random() * 0.75),
      r: preset === 'snow' ? 1.8 + (idx % 4) * 0.9 : 1.6 + (idx % 3) * 0.8,
      alpha: isDark ? 0.42 + (idx % 4) * 0.12 : 0.32 + (idx % 4) * 0.1,
      phase: idx * 0.75,
      alt: idx % 3 === 0
    }));

    const primaryRgb =
      preset === 'snow'
        ? isDark
          ? '186, 230, 253'
          : '14, 165, 233'
        : preset === 'cyber'
          ? isDark
            ? '34, 197, 94'
            : '16, 185, 129'
          : isDark
            ? '52, 211, 153'
            : '16, 185, 129';

    const secondaryRgb =
      preset === 'cyber'
        ? isDark
          ? '34, 211, 238'
          : '6, 182, 212'
        : preset === 'terminal'
          ? isDark
            ? '245, 158, 11'
            : '217, 119, 6'
          : isDark
            ? '96, 165, 250'
            : '59, 130, 246';

    let tick = 0;

    const draw = () => {
      ctx.clearRect(0, 0, width, height);

      if (preset === 'linear') {
        const threshold = 135;
        ctx.lineWidth = 1;
        for (let i = 0; i < particles.length; i += 1) {
          const a = particles[i];
          for (let j = i + 1; j < particles.length; j += 1) {
            const b = particles[j];
            const dx = a.x - b.x;
            const dy = a.y - b.y;
            const dist = Math.hypot(dx, dy);
            if (dist < threshold) {
              const lineAlpha = (1 - dist / threshold) * (isDark ? 0.24 : 0.18);
              ctx.strokeStyle = `rgba(${secondaryRgb}, ${lineAlpha.toFixed(3)})`;
              ctx.beginPath();
              ctx.moveTo(a.x, a.y);
              ctx.lineTo(b.x, b.y);
              ctx.stroke();
            }
          }
        }
      }

      for (const p of particles) {
        if (!reduceMotion) {
          p.x += p.vx + (preset === 'snow' ? Math.sin(tick * 0.018 + p.phase) * 0.32 : 0);
          p.y += p.vy;
          if (p.y > height + 12) {
            p.y = -12;
            p.x = Math.random() * width;
          } else if (p.y < -12) {
            p.y = height + 12;
            p.x = Math.random() * width;
          }
          if (p.x > width + 12) p.x = -12;
          else if (p.x < -12) p.x = width + 12;
        }

        const rgb = p.alt ? secondaryRgb : primaryRgb;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${rgb}, ${p.alpha})`;
        ctx.fill();
      }
    };

    if (reduceMotion) {
      draw();
      window.addEventListener('resize', resize);
      return () => window.removeEventListener('resize', resize);
    }

    let rafId = 0;
    const loop = () => {
      if (!document.hidden) {
        tick += 1;
        draw();
      }
      rafId = window.requestAnimationFrame(loop);
    };
    rafId = window.requestAnimationFrame(loop);
    window.addEventListener('resize', resize);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, [preset, theme]);

  return (
    <canvas
      ref={canvasRef}
      data-subtle-canvas="true"
      className="absolute inset-0 h-full w-full"
      aria-hidden="true"
    />
  );
}

export const AmbientBackground = memo(function AmbientBackground({ preset, theme, motionLevel }: AmbientBackgroundProps) {
  const [webglFailed, setWebglFailed] = useState(false);
  const handleUnsupported = useCallback(() => setWebglFailed(true), []);

  if (motionLevel === 'off') {
    return null;
  }

  const showThree = motionLevel === 'rich' && !webglFailed;

  return (
    <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden" aria-hidden="true">
      {preset === 'cyber' ? (
        <>
          <div
            className="ambient-orb-a absolute -left-32 -top-28 h-[480px] w-[580px] rounded-full blur-3xl"
            style={{ background: 'radial-gradient(circle, rgb(var(--c-accent) / 0.28), transparent 68%)' }}
          />
          <div
            className="ambient-orb-b absolute -right-24 top-12 h-[420px] w-[520px] rounded-full blur-3xl"
            style={{ background: 'radial-gradient(circle, rgb(var(--c-accent2) / 0.24), transparent 68%)' }}
          />
          {!showThree ? (
            <>
              <div
                className="absolute inset-0 opacity-[0.3] dark:opacity-[0.24]"
                style={{
                  backgroundImage:
                    'linear-gradient(to right, rgb(var(--c-line) / 0.55) 1px, transparent 1px), linear-gradient(to bottom, rgb(var(--c-line) / 0.55) 1px, transparent 1px)',
                  backgroundSize: '44px 44px',
                  maskImage: 'radial-gradient(ellipse 85% 65% at 50% 15%, #000 35%, transparent 100%)'
                }}
              />
              <div
                className="ambient-scan-cyber absolute inset-x-0 h-28"
                style={{
                  background: 'linear-gradient(to bottom, transparent, rgb(var(--c-accent2) / 0.14), transparent)'
                }}
              />
            </>
          ) : null}
        </>
      ) : preset === 'snow' ? (
        <>
          <div
            className="ambient-orb-a absolute -top-36 left-1/4 h-[500px] w-[680px] rounded-full blur-3xl"
            style={{ background: 'radial-gradient(circle, rgb(var(--c-accent) / 0.25), transparent 70%)' }}
          />
          <div
            className="ambient-orb-b absolute right-1/5 top-20 h-[400px] w-[520px] rounded-full blur-3xl"
            style={{ background: 'radial-gradient(circle, rgb(var(--c-accent2) / 0.18), transparent 70%)' }}
          />
        </>
      ) : preset === 'terminal' ? (
        <>
          <div
            className="ambient-orb-a absolute -top-24 right-1/5 h-[360px] w-[460px] rounded-full blur-3xl"
            style={{ background: 'radial-gradient(circle, rgb(var(--c-accent) / 0.18), transparent 70%)' }}
          />
          <div
            className="absolute inset-0 opacity-[0.36] dark:opacity-[0.28]"
            style={{
              backgroundImage:
                'linear-gradient(to right, rgb(var(--c-line) / 0.55) 1px, transparent 1px), linear-gradient(to bottom, rgb(var(--c-line) / 0.55) 1px, transparent 1px)',
              backgroundSize: '28px 28px'
            }}
          />
          {!showThree ? (
            <div
              className="ambient-scan-terminal absolute inset-x-0 h-24"
              style={{
                background: 'linear-gradient(to bottom, transparent, rgb(var(--c-accent) / 0.13), transparent)'
              }}
            />
          ) : null}
        </>
      ) : (
        <>
          <div
            className="ambient-orb-a absolute -top-32 left-1/3 h-[460px] w-[620px] rounded-full blur-3xl"
            style={{ background: 'radial-gradient(circle, rgb(var(--c-accent) / 0.22), transparent 70%)' }}
          />
          <div
            className="ambient-orb-b absolute -right-20 top-24 h-[380px] w-[480px] rounded-full blur-3xl"
            style={{ background: 'radial-gradient(circle, rgb(var(--c-accent2) / 0.18), transparent 70%)' }}
          />
          {!showThree ? (
            <div
              className="absolute inset-0 opacity-[0.42] dark:opacity-[0.3]"
              style={{
                backgroundImage: 'radial-gradient(rgb(var(--c-muted) / 0.28) 1px, transparent 1px)',
                backgroundSize: '22px 22px',
                maskImage: 'radial-gradient(ellipse 80% 60% at 50% 10%, #000 35%, transparent 100%)'
              }}
            />
          ) : null}
        </>
      )}

      {showThree ? (
        <Suspense fallback={null}>
          <ThreeBackground
            preset={preset}
            theme={theme}
            onUnsupported={handleUnsupported}
          />
        </Suspense>
      ) : (
        <SubtleCanvas preset={preset} theme={theme} />
      )}
    </div>
  );
});
