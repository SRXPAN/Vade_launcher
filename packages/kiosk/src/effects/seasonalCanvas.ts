import type { TvSeasonalTheme } from '../config';

type Ctx = CanvasRenderingContext2D;

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Size in px */
  r: number;
  rot: number;
  /** Rotation speed, rad/s */
  vr: number;
  /** Sway / twinkle phase */
  phase: number;
  /** Horizontal sway amplitude, px/s */
  sway: number;
  alpha: number;
  /** "r, g, b" */
  color: string;
  color2: string;
  /** Variant inside a theme */
  kind: number;
  /** Seconds left for short-lived particles (fireworks sparks, shooting stars); Infinity for ambient ones */
  life: number;
  maxLife: number;
  gravity: number;
}

interface ThemeDef {
  /** Ambient particles on a 1920×1080 screen (scaled by the screen area) */
  count: number;
  /** (Re)starts an ambient particle: `initial` scatters it over the screen, otherwise it enters from its edge */
  spawn(p: Particle, w: number, h: number, initial: boolean): void;
  draw(c: Ctx, p: Particle): void;
  /** Drawn before the particles (Christmas garland) */
  background?(c: Ctx, w: number, h: number, t: number): void;
  /** Extra emitter for short-lived particles (fireworks, shooting stars) */
  emit?(e: Emitter, dt: number, w: number, h: number): void;
  /** Particles keep their place and only twinkle (stars) */
  still?: boolean;
  /** Glow by adding light ("lighter"): fireworks, lanterns, cyber rain */
  additive?: boolean;
}

interface Emitter {
  timer: number;
  push(p: Particle): void;
  count(): number;
}

export interface SeasonalEffectController {
  setTheme(theme: TvSeasonalTheme): void;
  destroy(): void;
}

/**
 * Many TV browsers draw at exactly 30 FPS (measured 29.x): that is fine. Below FPS_LIGHTEN the animation drops half
 * of its particles once; it stops only after LOW_FPS_WINDOWS_TO_STOP seconds in a row below FPS_STOP.
 */
const FPS_STOP = 20;
const FPS_LIGHTEN = 26;
const WARMUP_MS = 1500;
const LOW_FPS_WINDOWS_TO_STOP = 3;
const MAX_SHORT_LIVED = 160;
const TAU = Math.PI * 2;

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(Math.random() * xs.length)];
const rgba = (rgb: string, a: number) => `rgba(${rgb}, ${Math.max(0, Math.min(1, a)).toFixed(3)})`;

function blank(): Particle {
  return { x: 0, y: 0, vx: 0, vy: 0, r: 1, rot: 0, vr: 0, phase: 0, sway: 0, alpha: 1, color: '255, 255, 255', color2: '255, 255, 255', kind: 0, life: Infinity, maxLife: Infinity, gravity: 0 };
}

/** Falling from the top (initial: anywhere on screen). */
function fall(p: Particle, w: number, h: number, initial: boolean, vy: [number, number], size: [number, number]): void {
  p.r = rand(size[0], size[1]);
  p.x = rand(0, w);
  p.y = initial ? rand(0, h) : rand(-60, -p.r * 2);
  p.vy = rand(vy[0], vy[1]);
  p.vx = rand(-12, 12);
  p.phase = rand(0, TAU);
  p.rot = rand(0, TAU);
  p.life = Infinity;
}

/** Rising from the bottom (initial: anywhere on screen). */
function rise(p: Particle, w: number, h: number, initial: boolean, vy: [number, number], size: [number, number]): void {
  p.r = rand(size[0], size[1]);
  p.x = rand(0, w);
  p.y = initial ? rand(0, h) : h + rand(p.r * 2, 80);
  p.vy = -rand(vy[0], vy[1]);
  p.vx = rand(-8, 8);
  p.phase = rand(0, TAU);
  p.rot = 0;
  p.life = Infinity;
}

/* ---------- Shapes ---------- */

function circle(c: Ctx, x: number, y: number, r: number): void {
  c.beginPath();
  c.arc(x, y, r, 0, TAU);
  c.fill();
}

function star(c: Ctx, r: number, points = 5, inner = 0.45): void {
  c.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const rr = i % 2 === 0 ? r : r * inner;
    const a = (i * Math.PI) / points - Math.PI / 2;
    if (i === 0) c.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
    else c.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  c.closePath();
  c.fill();
}

function heart(c: Ctx, s: number): void {
  c.beginPath();
  c.moveTo(0, s * 0.7);
  c.bezierCurveTo(-s * 1.2, -s * 0.1, -s * 0.6, -s * 1.0, 0, -s * 0.35);
  c.bezierCurveTo(s * 0.6, -s * 1.0, s * 1.2, -s * 0.1, 0, s * 0.7);
  c.closePath();
  c.fill();
}

/** Teardrop: a petal or a leaf. */
function petal(c: Ctx, r: number, width = 0.9): void {
  c.beginPath();
  c.moveTo(0, -r);
  c.quadraticCurveTo(r * width, -r * 0.2, 0, r);
  c.quadraticCurveTo(-r * width, -r * 0.2, 0, -r);
  c.closePath();
  c.fill();
}

function snowflake(c: Ctx, r: number): void {
  c.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    c.moveTo(0, 0);
    c.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  c.stroke();
}

/* ---------- Themes ---------- */

const SNOW: ThemeDef = {
  count: 70,
  spawn(p, w, h, initial) {
    fall(p, w, h, initial, [26, 70], [1.6, 4.2]);
    p.sway = 14;
    p.alpha = rand(0.35, 0.85);
    p.color = '235, 245, 255';
  },
  draw(c, p) {
    c.fillStyle = rgba(p.color, p.alpha);
    circle(c, p.x, p.y, p.r);
  },
};

const GARLAND = ['255, 70, 70', '80, 220, 110', '255, 205, 60', '90, 160, 255', '255, 120, 220'];

const CHRISTMAS: ThemeDef = {
  count: 60,
  spawn(p, w, h, initial) {
    p.kind = Math.random() < 0.72 ? 0 : 1;
    if (p.kind === 0) {
      fall(p, w, h, initial, [24, 58], [5, 11]);
      p.color = '240, 248, 255';
      p.alpha = rand(0.45, 0.9);
      p.vr = rand(-0.6, 0.6);
    } else {
      fall(p, w, h, initial, [16, 34], [7, 14]);
      p.color = '255, 214, 92';
      p.alpha = rand(0.6, 0.95);
      p.vr = rand(-0.4, 0.4);
    }
    p.sway = 12;
  },
  draw(c, p) {
    c.save();
    c.translate(p.x, p.y);
    c.rotate(p.rot);
    if (p.kind === 0) {
      c.strokeStyle = rgba(p.color, p.alpha);
      c.lineWidth = Math.max(1, p.r / 4);
      snowflake(c, p.r);
    } else {
      c.fillStyle = rgba(p.color, p.alpha * (0.6 + 0.4 * Math.sin(p.phase * 2.5)));
      star(c, p.r);
    }
    c.restore();
  },
  background(c, w, _h, t) {
    // A garland of bulbs hanging across the top edge, each bulb twinkling on its own beat.
    const spans = Math.max(3, Math.round(w / 420));
    const spanW = w / spans;
    const sag = Math.min(46, spanW * 0.1);
    const top = 6;
    const yAt = (x: number) => {
      const u = (x % spanW) / spanW;
      return top + sag * 4 * u * (1 - u);
    };
    c.strokeStyle = 'rgba(40, 60, 40, 0.85)';
    c.lineWidth = 2;
    c.beginPath();
    for (let x = 0; x <= w; x += 12) {
      if (x === 0) c.moveTo(x, yAt(x));
      else c.lineTo(x, yAt(x));
    }
    c.stroke();
    const step = Math.max(48, spanW / 7);
    let i = 0;
    for (let x = step / 2; x < w; x += step, i++) {
      const y = yAt(x) + 9;
      const glow = 0.45 + 0.55 * Math.max(0, Math.sin(t * 2.6 + i * 1.7));
      const col = GARLAND[i % GARLAND.length];
      c.fillStyle = rgba(col, 0.18 * glow);
      circle(c, x, y, 16);
      c.fillStyle = rgba(col, 0.35 + 0.65 * glow);
      c.beginPath();
      c.ellipse(x, y, 5.5, 8, 0, 0, TAU);
      c.fill();
    }
  },
};

const FIREWORK_COLORS = ['255, 214, 92', '255, 90, 90', '90, 200, 255', '170, 120, 255', '120, 255, 160', '255, 150, 60', '255, 255, 255'];

const NEWYEAR: ThemeDef = {
  count: 34,
  additive: true,
  spawn(p, w, h, initial) {
    fall(p, w, h, initial, [40, 90], [5, 9]);
    p.color = pick(['255, 214, 92', '230, 230, 240', '255, 190, 80']);
    p.alpha = rand(0.4, 0.8);
    p.vr = rand(-4, 4);
    p.sway = 20;
  },
  draw(c, p) {
    if (p.life !== Infinity) {
      // spark with a short tail
      const a = Math.max(0, p.life / p.maxLife);
      c.strokeStyle = rgba(p.color, a * 0.8);
      c.lineWidth = 2.5;
      c.beginPath();
      c.moveTo(p.x - p.vx * 0.09, p.y - p.vy * 0.09);
      c.lineTo(p.x, p.y);
      c.stroke();
      c.fillStyle = rgba(p.color, a);
      circle(c, p.x, p.y, p.r);
      return;
    }
    c.save();
    c.translate(p.x, p.y);
    c.rotate(p.rot);
    c.scale(1, Math.cos(p.phase * 3));
    c.fillStyle = rgba(p.color, p.alpha);
    c.fillRect(-p.r, -p.r * 0.4, p.r * 2, p.r * 0.8);
    c.restore();
  },
  emit(e, dt, w, h) {
    e.timer -= dt;
    if (e.timer > 0 || e.count() > MAX_SHORT_LIVED - 48) return;
    e.timer = rand(0.6, 1.5);
    const cx = rand(w * 0.12, w * 0.88);
    const cy = rand(h * 0.1, h * 0.5);
    const color = pick(FIREWORK_COLORS);
    const n = 36 + Math.floor(Math.random() * 12);
    const speed = rand(150, 270);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + rand(-0.05, 0.05);
      const v = speed * rand(0.55, 1);
      const p = blank();
      p.x = cx;
      p.y = cy;
      p.vx = Math.cos(a) * v;
      p.vy = Math.sin(a) * v;
      p.r = rand(2, 3.4);
      p.color = Math.random() < 0.2 ? '255, 255, 255' : color;
      p.life = p.maxLife = rand(1.1, 1.8);
      p.gravity = 95;
      e.push(p);
    }
  },
};

const VALENTINE: ThemeDef = {
  count: 34,
  spawn(p, w, h, initial) {
    rise(p, w, h, initial, [28, 66], [12, 26]);
    p.color = pick(['255, 77, 109', '255, 133, 161', '255, 182, 193', '230, 57, 70']);
    p.alpha = rand(0.45, 0.85);
    p.sway = 22;
  },
  draw(c, p) {
    c.save();
    c.translate(p.x, p.y);
    c.rotate(Math.sin(p.phase) * 0.3);
    c.fillStyle = rgba(p.color, p.alpha);
    heart(c, p.r);
    c.restore();
  },
};

const WOMENSDAY: ThemeDef = {
  count: 42,
  spawn(p, w, h, initial) {
    fall(p, w, h, initial, [20, 46], [10, 20]);
    p.kind = Math.random() < 0.6 ? 0 : 1;
    p.color = p.kind === 0 ? pick(['255, 120, 170', '255, 160, 200', '235, 70, 120', '255, 200, 220']) : pick(['255, 220, 60', '250, 200, 40']);
    p.color2 = '255, 236, 140';
    p.alpha = rand(0.55, 0.9);
    p.vr = rand(-1, 1);
    p.sway = 18;
  },
  draw(c, p) {
    c.save();
    c.translate(p.x, p.y);
    c.rotate(p.rot);
    if (p.kind === 0) {
      c.fillStyle = rgba(p.color, p.alpha);
      for (let i = 0; i < 5; i++) {
        c.rotate(TAU / 5);
        c.beginPath();
        c.ellipse(0, -p.r * 0.55, p.r * 0.34, p.r * 0.55, 0, 0, TAU);
        c.fill();
      }
      c.fillStyle = rgba(p.color2, p.alpha);
      circle(c, 0, 0, p.r * 0.22);
    } else {
      // mimosa: a cluster of small yellow balls
      c.fillStyle = rgba(p.color, p.alpha);
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * TAU;
        circle(c, Math.cos(a) * p.r * 0.45, Math.sin(a) * p.r * 0.45, p.r * 0.3);
      }
      circle(c, 0, 0, p.r * 0.3);
    }
    c.restore();
  },
};

const EGG_COLORS = ['255, 182, 193', '173, 216, 230', '255, 239, 153', '186, 225, 160', '221, 190, 255', '255, 205, 160'];

const EASTER: ThemeDef = {
  count: 26,
  spawn(p, w, h, initial) {
    fall(p, w, h, initial, [22, 44], [16, 28]);
    p.color = pick(EGG_COLORS);
    p.color2 = pick(['255, 255, 255', '120, 90, 200', '230, 90, 120', '70, 150, 90']);
    p.alpha = rand(0.7, 0.95);
    p.kind = Math.floor(Math.random() * 2);
    p.sway = 16;
  },
  draw(c, p) {
    c.save();
    c.translate(p.x, p.y);
    c.rotate(Math.sin(p.phase) * 0.35);
    c.fillStyle = rgba(p.color, p.alpha);
    c.beginPath();
    c.ellipse(0, 0, p.r * 0.72, p.r, 0, 0, TAU);
    c.fill();
    c.strokeStyle = rgba(p.color2, p.alpha * 0.85);
    c.lineWidth = Math.max(1.5, p.r * 0.12);
    c.beginPath();
    if (p.kind === 0) {
      // zigzag band
      const n = 5;
      for (let i = 0; i <= n; i++) {
        const x = -p.r * 0.66 + (i / n) * p.r * 1.32;
        const y = i % 2 === 0 ? -p.r * 0.1 : p.r * 0.12;
        if (i === 0) c.moveTo(x, y);
        else c.lineTo(x, y);
      }
      c.stroke();
    } else {
      c.fillStyle = rgba(p.color2, p.alpha * 0.85);
      for (const [dx, dy] of [[-0.3, -0.35], [0.25, -0.1], [-0.15, 0.3], [0.3, 0.45], [-0.35, 0.05]]) {
        circle(c, dx * p.r, dy * p.r, p.r * 0.09);
      }
    }
    c.restore();
  },
};

const SPRING: ThemeDef = {
  count: 56,
  spawn(p, w, h, initial) {
    fall(p, w, h, initial, [24, 52], [8, 15]);
    p.color = pick(['255, 183, 197', '255, 205, 215', '250, 160, 185', '255, 228, 235']);
    p.alpha = rand(0.55, 0.9);
    p.vr = rand(-1.6, 1.6);
    p.vx = rand(8, 30);
    p.sway = 26;
  },
  draw(c, p) {
    c.save();
    c.translate(p.x, p.y);
    c.rotate(p.rot);
    c.scale(0.35 + 0.65 * Math.abs(Math.cos(p.phase * 1.4)), 1);
    c.fillStyle = rgba(p.color, p.alpha);
    petal(c, p.r, 0.95);
    c.restore();
  },
};

const SUMMER: ThemeDef = {
  count: 40,
  spawn(p, w, h, initial) {
    p.kind = Math.random() < 0.72 ? 0 : 1;
    if (p.kind === 0) {
      rise(p, w, h, initial, [20, 50], [10, 30]);
      p.color = pick(['180, 235, 255', '200, 245, 255', '170, 225, 250']);
      p.alpha = rand(0.35, 0.7);
      p.sway = 18;
    } else {
      rise(p, w, h, initial, [10, 24], [4, 8]);
      p.color = pick(['255, 214, 92', '255, 236, 150']);
      p.alpha = rand(0.5, 0.95);
      p.sway = 10;
    }
  },
  draw(c, p) {
    if (p.kind === 0) {
      c.strokeStyle = rgba(p.color, p.alpha);
      c.lineWidth = 1.5;
      c.fillStyle = rgba(p.color, p.alpha * 0.18);
      c.beginPath();
      c.arc(p.x, p.y, p.r, 0, TAU);
      c.fill();
      c.stroke();
      c.fillStyle = rgba('255, 255, 255', p.alpha * 0.8);
      circle(c, p.x - p.r * 0.35, p.y - p.r * 0.35, p.r * 0.18);
    } else {
      c.save();
      c.translate(p.x, p.y);
      c.fillStyle = rgba(p.color, p.alpha * (0.5 + 0.5 * Math.sin(p.phase * 3)));
      star(c, p.r * 1.6, 4, 0.3);
      c.restore();
    }
  },
};

const AUTUMN: ThemeDef = {
  count: 40,
  spawn(p, w, h, initial) {
    fall(p, w, h, initial, [30, 66], [12, 22]);
    p.color = pick(['216, 90, 32', '232, 140, 32', '196, 52, 36', '170, 110, 40', '240, 180, 40', '150, 70, 30']);
    p.alpha = rand(0.65, 0.95);
    p.vr = rand(-1.8, 1.8);
    p.vx = rand(-20, 30);
    p.sway = 34;
  },
  draw(c, p) {
    c.save();
    c.translate(p.x, p.y);
    c.rotate(p.rot);
    c.scale(0.45 + 0.55 * Math.abs(Math.cos(p.phase)), 1);
    c.fillStyle = rgba(p.color, p.alpha);
    petal(c, p.r, 0.8);
    c.strokeStyle = rgba('90, 40, 20', p.alpha * 0.6);
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(0, -p.r * 0.85);
    c.lineTo(0, p.r * 1.25);
    c.stroke();
    c.restore();
  },
};

const HALLOWEEN: ThemeDef = {
  count: 48,
  spawn(p, w, h, initial) {
    p.kind = Math.random() < 0.2 ? 1 : 0;
    if (p.kind === 1) {
      // bat flying across
      p.r = rand(12, 20);
      p.x = initial ? rand(0, w) : Math.random() < 0.5 ? -30 : w + 30;
      p.y = rand(h * 0.08, h * 0.75);
      p.vx = (p.x < w / 2 ? 1 : -1) * rand(40, 80);
      p.vy = -rand(6, 18);
      p.alpha = 0.5;
      p.sway = 0;
      p.phase = rand(0, TAU);
      p.life = Infinity;
    } else {
      rise(p, w, h, initial, [24, 60], [3, 6]);
      p.alpha = rand(0.4, 0.85);
      p.sway = 14;
    }
    p.color = p.kind === 1 ? '18, 12, 28' : '255, 136, 44';
  },
  draw(c, p) {
    if (p.kind === 0) {
      c.fillStyle = rgba(p.color, p.alpha);
      circle(c, p.x, p.y, p.r);
      return;
    }
    const flap = Math.sin(p.phase * 4) * 0.35;
    c.save();
    c.translate(p.x, p.y);
    c.fillStyle = rgba(p.color, p.alpha);
    c.strokeStyle = rgba('255, 138, 43', p.alpha * 0.7);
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
  },
};

function confettiTheme(colors: readonly string[], count = 64): ThemeDef {
  return {
    count,
    spawn(p, w, h, initial) {
      fall(p, w, h, initial, [50, 110], [7, 13]);
      p.color = pick(colors);
      p.alpha = rand(0.7, 1);
      p.kind = Math.random() < 0.8 ? 0 : 1;
      p.vr = rand(-5, 5);
      p.sway = 30;
    },
    draw(c, p) {
      c.save();
      c.translate(p.x, p.y);
      c.rotate(p.rot);
      c.scale(1, Math.cos(p.phase * 3.2));
      c.fillStyle = rgba(p.color, p.alpha);
      if (p.kind === 0) c.fillRect(-p.r, -p.r * 0.4, p.r * 2, p.r * 0.8);
      else circle(c, 0, 0, p.r * 0.6);
      c.restore();
    },
  };
}

const UKRAINE = confettiTheme(['0, 91, 187', '0, 91, 187', '255, 213, 0', '255, 213, 0', '255, 255, 255']);
const POLAND = confettiTheme(['255, 255, 255', '255, 255, 255', '220, 20, 60', '220, 20, 60']);
const CONFETTI = confettiTheme(['255, 90, 90', '255, 214, 92', '90, 200, 255', '170, 120, 255', '120, 255, 160', '255, 150, 60', '255, 120, 220'], 72);

const BALLOONS: ThemeDef = {
  count: 14,
  spawn(p, w, h, initial) {
    rise(p, w, h, initial, [30, 58], [22, 36]);
    p.color = pick(['255, 77, 109', '255, 214, 92', '90, 200, 255', '170, 120, 255', '120, 230, 150', '255, 150, 60']);
    p.alpha = rand(0.75, 0.95);
    p.sway = 16;
  },
  draw(c, p) {
    const tilt = Math.sin(p.phase) * 0.12;
    c.save();
    c.translate(p.x, p.y);
    c.rotate(tilt);
    c.strokeStyle = rgba('230, 230, 230', 0.55);
    c.lineWidth = 1.2;
    c.beginPath();
    c.moveTo(0, p.r);
    c.quadraticCurveTo(p.r * 0.35 * Math.sin(p.phase * 2), p.r * 2, 0, p.r * 3);
    c.stroke();
    c.fillStyle = rgba(p.color, p.alpha);
    c.beginPath();
    c.ellipse(0, 0, p.r * 0.8, p.r, 0, 0, TAU);
    c.fill();
    c.beginPath();
    c.moveTo(-p.r * 0.12, p.r * 1.12);
    c.lineTo(p.r * 0.12, p.r * 1.12);
    c.lineTo(0, p.r * 0.96);
    c.closePath();
    c.fill();
    c.fillStyle = rgba('255, 255, 255', 0.35);
    c.beginPath();
    c.ellipse(-p.r * 0.3, -p.r * 0.38, p.r * 0.16, p.r * 0.28, -0.5, 0, TAU);
    c.fill();
    c.restore();
  },
};

const LANTERNS: ThemeDef = {
  count: 18,
  additive: true,
  spawn(p, w, h, initial) {
    rise(p, w, h, initial, [16, 34], [14, 24]);
    p.color = pick(['255, 90, 40', '255, 140, 50', '255, 70, 70', '255, 180, 70']);
    p.alpha = rand(0.6, 0.9);
    p.sway = 10;
  },
  draw(c, p) {
    const flicker = 0.85 + 0.15 * Math.sin(p.phase * 5);
    c.fillStyle = rgba(p.color, 0.12 * flicker);
    circle(c, p.x, p.y, p.r * 2.2);
    c.fillStyle = rgba(p.color, p.alpha * flicker);
    c.beginPath();
    c.ellipse(p.x, p.y, p.r * 0.7, p.r, 0, 0, TAU);
    c.fill();
    c.fillStyle = rgba('255, 235, 170', 0.55 * flicker);
    c.beginPath();
    c.ellipse(p.x, p.y + p.r * 0.15, p.r * 0.3, p.r * 0.45, 0, 0, TAU);
    c.fill();
    c.fillStyle = rgba('60, 20, 10', 0.8);
    c.fillRect(p.x - p.r * 0.35, p.y - p.r * 1.08, p.r * 0.7, p.r * 0.16);
    c.fillRect(p.x - p.r * 0.35, p.y + p.r * 0.92, p.r * 0.7, p.r * 0.16);
  },
};

const STARS: ThemeDef = {
  count: 90,
  still: true,
  spawn(p, w, h) {
    p.x = rand(0, w);
    p.y = rand(0, h * 0.85);
    p.r = rand(1.2, 3.2);
    p.alpha = rand(0.4, 0.95);
    p.phase = rand(0, TAU);
    p.vr = rand(1.2, 3);
    p.color = pick(['255, 255, 255', '210, 225, 255', '255, 240, 200']);
    p.life = Infinity;
  },
  draw(c, p) {
    if (p.life !== Infinity) {
      // shooting star: bright head with a long fading tail
      const a = Math.max(0, p.life / p.maxLife);
      c.strokeStyle = rgba('255, 255, 255', a * 0.7);
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(p.x - p.vx * 0.22, p.y - p.vy * 0.22);
      c.lineTo(p.x, p.y);
      c.stroke();
      c.fillStyle = rgba('255, 255, 255', a);
      circle(c, p.x, p.y, 2.2);
      return;
    }
    const tw = 0.5 + 0.5 * Math.sin(p.phase * p.vr);
    c.fillStyle = rgba(p.color, p.alpha * (0.35 + 0.65 * tw));
    if (p.r > 2.5) {
      c.save();
      c.translate(p.x, p.y);
      star(c, p.r * 2, 4, 0.28);
      c.restore();
    } else {
      circle(c, p.x, p.y, p.r);
    }
  },
  emit(e, dt, w, h) {
    e.timer -= dt;
    if (e.timer > 0) return;
    e.timer = rand(2.5, 6);
    const p = blank();
    const fromLeft = Math.random() < 0.5;
    p.x = fromLeft ? rand(0, w * 0.4) : rand(w * 0.6, w);
    p.y = rand(0, h * 0.35);
    const v = rand(700, 1000);
    const a = rand(0.35, 0.6);
    p.vx = (fromLeft ? 1 : -1) * Math.cos(a) * v;
    p.vy = Math.sin(a) * v;
    p.life = p.maxLife = rand(0.7, 1.1);
    e.push(p);
  },
};

const CYBER: ThemeDef = {
  count: 46,
  additive: true,
  spawn(p, w, h, initial) {
    const col = 18;
    p.x = Math.floor(rand(0, w) / col) * col + col / 2;
    p.r = rand(30, 120);
    p.y = initial ? rand(0, h) : -p.r - rand(0, 200);
    p.vy = rand(220, 520);
    p.vx = 0;
    p.sway = 0;
    p.color = pick(['0, 255, 240', '0, 255, 240', '255, 0, 200', '120, 255, 120']);
    p.alpha = rand(0.35, 0.75);
    p.life = Infinity;
  },
  draw(c, p) {
    c.strokeStyle = rgba(p.color, p.alpha * 0.35);
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(p.x, p.y - p.r);
    c.lineTo(p.x, p.y);
    c.stroke();
    c.fillStyle = rgba(p.color, Math.min(1, p.alpha + 0.3));
    c.fillRect(p.x - 3, p.y - 3, 6, 6);
  },
};

const THEMES: Partial<Record<TvSeasonalTheme, ThemeDef>> = {
  snow: SNOW,
  christmas: CHRISTMAS,
  newyear: NEWYEAR,
  valentine: VALENTINE,
  womensday: WOMENSDAY,
  easter: EASTER,
  spring: SPRING,
  summer: SUMMER,
  autumn: AUTUMN,
  halloween: HALLOWEEN,
  ukraine: UKRAINE,
  poland: POLAND,
  confetti: CONFETTI,
  balloons: BALLOONS,
  lanterns: LANTERNS,
  stars: STARS,
  cyber: CYBER,
};

/** Themes this kiosk can draw (`auto` is resolved to one of them before it reaches the canvas). */
export const DRAWABLE_THEMES = Object.keys(THEMES) as TvSeasonalTheme[];

/**
 * Lightweight `<canvas>` animation over the TV (snow, Christmas, New Year fireworks, hearts, flowers, eggs, petals,
 * bubbles, leaves, Halloween, flag confetti, balloons, lanterns, stars, cyber rain).
 * The club chose it for a wall TV: `prefers-reduced-motion` (often just Windows "best performance" on a display PC)
 * makes it lighter (half the particles) instead of hiding it; a slow TV gets it lighter too and loses it only below
 * 20 FPS for 3 s in a row.
 */
export function createSeasonalEffect(canvas: HTMLCanvasElement | null): SeasonalEffectController {
  let theme: TvSeasonalTheme = 'none';
  let def: ThemeDef | null = null;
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
  let elapsed = 0;
  let lightened = false;
  let particles: Particle[] = [];
  let shortLived: Particle[] = [];
  const emitter: Emitter = {
    timer: 0.4,
    push: (p) => {
      if (shortLived.length < MAX_SHORT_LIVED) shortLived.push(p);
    },
    count: () => shortLived.length,
  };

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

  const seedParticles = () => {
    particles = [];
    shortLived = [];
    emitter.timer = 0.4;
    elapsed = 0;
    lightened = false;
    if (!def) return;
    syncSize();
    const scale = Math.min(1.4, Math.max(0.5, (width * height) / (1920 * 1080))) * (isReducedMotion() ? 0.5 : 1);
    const count = Math.max(8, Math.round(def.count * scale));
    for (let i = 0; i < count; i++) {
      const p = blank();
      def.spawn(p, width, height, true);
      particles.push(p);
    }
  };

  const stopLoop = () => {
    running = false;
    if (rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    clearCanvas();
  };

  const step = (dt: number) => {
    if (!def) return;
    elapsed += dt;
    for (const p of particles) {
      p.phase += dt * 1.6;
      if (def.still) continue;
      p.rot += p.vr * dt;
      p.x += (p.vx + Math.sin(p.phase) * p.sway) * dt;
      p.y += p.vy * dt;
      const margin = Math.max(40, p.r * 3.5);
      if ((p.vy >= 0 && p.y > height + margin) || (p.vy < 0 && p.y < -margin * 2)) {
        def.spawn(p, width, height, false);
      }
      if (p.x < -margin * 2) p.x = width + margin;
      else if (p.x > width + margin * 2) p.x = -margin;
    }
    def.emit?.(emitter, dt, width, height);
    if (shortLived.length) {
      for (const p of shortLived) {
        p.life -= dt;
        p.vy += p.gravity * dt;
        p.vx *= 1 - Math.min(0.9, dt * 0.6);
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      }
      shortLived = shortLived.filter((p) => p.life > 0);
    }
  };

  const draw = (c: Ctx) => {
    if (!def) return;
    c.clearRect(0, 0, width, height);
    def.background?.(c, width, height, elapsed);
    if (def.additive) c.globalCompositeOperation = 'lighter';
    for (const p of particles) def.draw(c, p);
    for (const p of shortLived) def.draw(c, p);
    if (def.additive) c.globalCompositeOperation = 'source-over';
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
      const sinceWindow = now - fpsWindowStart;
      if (sinceWindow >= 1000) {
        const fps = (fpsFrames * 1000) / sinceWindow;
        fpsWindowStart = now;
        fpsFrames = 0;
        if (fps < FPS_LIGHTEN && !lightened && particles.length > 8) {
          lightened = true;
          particles = particles.filter((_, i) => i % 2 === 0);
        }
        if (fps < FPS_STOP) {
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

    step(dt);
    draw(ctx);
    rafId = requestAnimationFrame(tick);
  };

  const evaluateState = () => {
    if (!def || disabledByFps || !canvas || !ctx || typeof requestAnimationFrame !== 'function') {
      stopLoop();
      return;
    }
    if (!running) {
      canvas.hidden = false;
      seedParticles();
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

  // The reduced-motion preference only changes the density: start again with the new particle count.
  const onMotionChange = () => {
    if (!running) return evaluateState();
    stopLoop();
    evaluateState();
  };
  const onResize = () => {
    const before = `${width}x${height}`;
    syncSize();
    // Still themes (stars) are placed for the screen size: place them again after a resize.
    if (running && def?.still && before !== `${width}x${height}`) seedParticles();
  };
  if (mq && typeof mq.addEventListener === 'function') mq.addEventListener('change', onMotionChange);
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') window.addEventListener('resize', onResize);

  return {
    setTheme(nextTheme: TvSeasonalTheme) {
      const nextDef = THEMES[nextTheme] ?? null;
      const normalized: TvSeasonalTheme = nextDef ? nextTheme : 'none';
      if (normalized === theme && (running || normalized === 'none' || disabledByFps)) {
        return;
      }
      theme = normalized;
      def = nextDef;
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
