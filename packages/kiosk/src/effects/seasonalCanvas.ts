import type { TvSeasonalTheme } from '../config';

interface Particle {
  x: number;
  y: number;
  r: number;
  vy: number;
  vx: number;
  phase: number;
  alpha: number;
  kind: 'flake' | 'ember' | 'bat';
}

export interface SeasonalEffectController {
  setTheme(theme: TvSeasonalTheme): void;
  destroy(): void;
}

const MAX_PARTICLES = 54;
const FPS_THRESHOLD = 30;
const WARMUP_MS = 1500;
const LOW_FPS_WINDOWS_TO_STOP = 2;

/**
 * Lightweight `<canvas>` seasonal overlay (`snow` / `halloween`).
 * Automatically disables when `prefers-reduced-motion: reduce` is active or rolling FPS drops below 30.
 */
export function createSeasonalEffect(canvas: HTMLCanvasElement | null): SeasonalEffectController {
  let theme: TvSeasonalTheme = 'none';
  let rafId: number | null = null;
  let running = false;
  let disabledByFps = false;
  let width = 0;
  let height = 0;
  let startMs = 0;
  let lastFrameMs = 0;
  let fpsWindowStart = 0;
  let fpsFrames = 0;
  let lowFpsWindows = 0;
  let particles: Particle[] = [];

  const ctx =
    canvas && typeof canvas.getContext === 'function'
      ? (() => {
          try {
            return canvas.getContext('2d');
          } catch {
            return null;
          }
        })()
      : null;

  const mq =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;

  const isReducedMotion = (): boolean => Boolean(mq?.matches);

  const clearCanvas = () => {
    if (canvas) canvas.hidden = true;
    if (ctx && width > 0 && height > 0) {
      ctx.clearRect(0, 0, width, height);
    }
  };

  const syncSize = () => {
    if (!canvas || typeof window === 'undefined') return;
    const w = Math.max(1, Number(window.innerWidth) || 1920);
    const h = Math.max(1, Number(window.innerHeight) || 1080);
    if (w !== width || h !== height) {
      width = w;
      height = h;
      canvas.width = w;
      canvas.height = h;
    }
  };

  const seedParticles = (nextTheme: TvSeasonalTheme) => {
    particles = [];
    if (nextTheme === 'none') return;
    syncSize();
    const count = Math.min(MAX_PARTICLES, Math.max(24, Math.round((width * height) / 48_000)));
    for (let i = 0; i < count; i++) {
      if (nextTheme === 'snow') {
        particles.push({
          x: Math.random() * width,
          y: Math.random() * height,
          r: 1.8 + Math.random() * 3.4,
          vy: 28 + Math.random() * 44,
          vx: -10 + Math.random() * 20,
          phase: Math.random() * Math.PI * 2,
          alpha: 0.35 + Math.random() * 0.5,
          kind: 'flake',
        });
      } else {
        const isBat = i % 5 === 0;
        particles.push({
          x: Math.random() * width,
          y: Math.random() * height,
          r: isBat ? 7 + Math.random() * 5 : 2 + Math.random() * 3,
          vy: isBat ? -(14 + Math.random() * 18) : -(24 + Math.random() * 36),
          vx: isBat ? (i % 2 === 0 ? 28 : -28) : -8 + Math.random() * 16,
          phase: Math.random() * Math.PI * 2,
          alpha: isBat ? 0.45 : 0.4 + Math.random() * 0.45,
          kind: isBat ? 'bat' : 'ember',
        });
      }
    }
  };

  const drawBat = (c: CanvasRenderingContext2D, p: Particle) => {
    const flap = Math.sin(p.phase * 4) * 0.35;
    c.save();
    c.translate(p.x, p.y);
    c.fillStyle = `rgba(18, 12, 28, ${p.alpha})`;
    c.strokeStyle = `rgba(255, 138, 43, ${p.alpha * 0.7})`;
    c.lineWidth = 1.2;
    c.beginPath();
    c.moveTo(0, 0);
    c.quadraticCurveTo(-p.r, -p.r * (0.7 + flap), -p.r * 1.9, p.r * 0.15);
    c.quadraticCurveTo(-p.r * 0.8, p.r * 0.5, 0, p.r * 0.35);
    c.quadraticCurveTo(p.r * 0.8, p.r * 0.5, p.r * 1.9, p.r * 0.15);
    c.quadraticCurveTo(p.r, -p.r * (0.7 + flap), 0, 0);
    c.closePath();
    c.fill();
    c.stroke();
    c.restore();
  };

  const stopLoop = () => {
    running = false;
    if (rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    clearCanvas();
  };

  const tick = (now: number) => {
    if (!running || !ctx || !canvas) return;
    if (typeof document !== 'undefined' && document.hidden) {
      lastFrameMs = now;
      fpsWindowStart = now;
      fpsFrames = 0;
      rafId = requestAnimationFrame(tick);
      return;
    }

    const dt = Math.min(0.1, Math.max(0.001, (now - lastFrameMs) / 1000));
    lastFrameMs = now;

    if (now - startMs > WARMUP_MS) {
      fpsFrames++;
      const elapsed = now - fpsWindowStart;
      if (elapsed >= 1000) {
        const fps = (fpsFrames * 1000) / elapsed;
        fpsWindowStart = now;
        fpsFrames = 0;
        if (fps < FPS_THRESHOLD) {
          lowFpsWindows++;
          if (lowFpsWindows >= LOW_FPS_WINDOWS_TO_STOP) {
            disabledByFps = true;
            stopLoop();
            return;
          }
        } else {
          lowFpsWindows = 0;
        }
      }
    } else {
      fpsWindowStart = now;
      fpsFrames = 0;
    }

    ctx.clearRect(0, 0, width, height);
    for (const p of particles) {
      p.phase += dt * 1.8;
      p.x += (p.vx + Math.sin(p.phase) * 14) * dt;
      p.y += p.vy * dt;

      if (p.vy > 0 && p.y > height + 16) {
        p.y = -12;
        p.x = Math.random() * width;
      } else if (p.vy < 0 && p.y < -20) {
        p.y = height + 14;
        p.x = Math.random() * width;
      }
      if (p.x < -24) p.x = width + 20;
      if (p.x > width + 24) p.x = -20;

      if (p.kind === 'flake') {
        ctx.fillStyle = `rgba(235, 245, 255, ${p.alpha})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === 'ember') {
        ctx.fillStyle = `rgba(255, 136, 44, ${p.alpha})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      } else {
        drawBat(ctx, p);
      }
    }

    rafId = requestAnimationFrame(tick);
  };

  const evaluateState = () => {
    if (theme === 'none' || isReducedMotion() || disabledByFps || !canvas || !ctx || typeof requestAnimationFrame !== 'function') {
      stopLoop();
      return;
    }
    if (!running) {
      canvas.hidden = false;
      seedParticles(theme);
      running = true;
      const perfNow = typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
      startMs = perfNow;
      lastFrameMs = perfNow;
      fpsWindowStart = perfNow;
      fpsFrames = 0;
      lowFpsWindows = 0;
      rafId = requestAnimationFrame(tick);
    }
  };

  const onMotionChange = () => evaluateState();
  const onResize = () => syncSize();
  if (mq && typeof mq.addEventListener === 'function') mq.addEventListener('change', onMotionChange);
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') window.addEventListener('resize', onResize);

  return {
    setTheme(nextTheme: TvSeasonalTheme) {
      const normalized: TvSeasonalTheme = nextTheme === 'snow' || nextTheme === 'halloween' ? nextTheme : 'none';
      if (normalized === theme && (running || normalized === 'none' || isReducedMotion() || disabledByFps)) {
        return;
      }
      theme = normalized;
      disabledByFps = false;
      stopLoop();
      evaluateState();
    },

    destroy() {
      stopLoop();
      if (mq && typeof mq.removeEventListener === 'function') mq.removeEventListener('change', onMotionChange);
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') window.removeEventListener('resize', onResize);
    },
  };
}
