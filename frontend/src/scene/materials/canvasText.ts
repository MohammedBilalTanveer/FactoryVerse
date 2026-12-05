/**
 * Canvas-generated textures (signage, rack labels, HMI screens). Browser only; in non-canvas
 * environments (jsdom tests) a 1×1 placeholder DataTexture is returned so model builders still run.
 */
import * as THREE from 'three';

const cache = new Map<string, THREE.Texture>();

function canvasAvailable(): boolean {
  if (typeof document === 'undefined') return false;
  if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) return false;
  return true;
}

function placeholder(color = 0x808080): THREE.Texture {
  const c = new THREE.Color(color);
  const data = new Uint8Array([c.r * 255, c.g * 255, c.b * 255, 255]);
  const t = new THREE.DataTexture(data, 1, 1);
  t.needsUpdate = true;
  return t;
}

function make(key: string, w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void, fallback = 0x808080): THREE.Texture {
  const hit = cache.get(key);
  if (hit) return hit;
  let tex: THREE.Texture;
  if (!canvasAvailable()) {
    tex = placeholder(fallback);
  } else {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      tex = placeholder(fallback);
    } else {
      draw(ctx);
      tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
      tex.generateMipmaps = true;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
    }
  }
  cache.set(key, tex);
  return tex;
}

const FONT = '"Segoe UI", "Helvetica Neue", Arial, sans-serif';

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Hanging zone sign: dark navy board, white zone name, small zone code. Aspect 4:1. */
export function zoneSignTexture(name: string, code: string): THREE.Texture {
  return make(`zone:${name}:${code}`, 1024, 256, (ctx) => {
    ctx.fillStyle = '#1d2a3a';
    ctx.fillRect(0, 0, 1024, 256);
    ctx.fillStyle = '#e8b923';
    ctx.fillRect(0, 0, 24, 256);
    ctx.fillStyle = '#f4f6f8';
    ctx.font = `600 104px ${FONT}`;
    ctx.textBaseline = 'middle';
    let size = 104;
    while (ctx.measureText(name).width > 900 && size > 50) {
      size -= 4;
      ctx.font = `600 ${size}px ${FONT}`;
    }
    ctx.fillText(name, 64, 112);
    ctx.fillStyle = '#9fb3c8';
    ctx.font = `500 40px ${FONT}`;
    ctx.fillText(code, 66, 204);
  }, 0x1d2a3a);
}

/** Rack end label (WH-A …): yellow board with large black code. Aspect 2:1. */
export function rackLabelTexture(code: string, sub: string): THREE.Texture {
  return make(`rack:${code}:${sub}`, 512, 256, (ctx) => {
    ctx.fillStyle = '#f2c230';
    ctx.fillRect(0, 0, 512, 256);
    ctx.strokeStyle = '#111';
    ctx.lineWidth = 10;
    ctx.strokeRect(8, 8, 496, 240);
    ctx.fillStyle = '#111';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 130px ${FONT}`;
    ctx.fillText(code, 256, 112);
    ctx.font = `500 34px ${FONT}`;
    ctx.fillText(sub, 256, 212);
  }, 0xf2c230);
}

/** Small plate text (nameplates, door labels). Aspect 4:1, light grey plate. */
export function plateTexture(text: string, bg = '#d9dde2', fg = '#1a1f26'): THREE.Texture {
  return make(`plate:${text}:${bg}:${fg}`, 512, 128, (ctx) => {
    ctx.fillStyle = bg;
    roundRect(ctx, 0, 0, 512, 128, 14);
    ctx.fill();
    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    let size = 72;
    ctx.font = `700 ${size}px ${FONT}`;
    while (ctx.measureText(text).width > 470 && size > 20) {
      size -= 4;
      ctx.font = `700 ${size}px ${FONT}`;
    }
    ctx.fillText(text, 256, 68);
  }, 0xd9dde2);
}

/** Green emergency exit sign (running man + arrow). Aspect 2:1. */
export function exitSignTexture(): THREE.Texture {
  return make('exit', 256, 128, (ctx) => {
    ctx.fillStyle = '#0b8a3e';
    ctx.fillRect(0, 0, 256, 128);
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 54px ${FONT}`;
    ctx.textBaseline = 'middle';
    ctx.fillText('EXIT', 92, 66);
    // running figure (simplified)
    ctx.lineWidth = 9;
    ctx.strokeStyle = '#ffffff';
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(50, 30, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.moveTo(46, 44);
    ctx.lineTo(40, 76);
    ctx.lineTo(56, 96);
    ctx.moveTo(40, 76);
    ctx.lineTo(24, 104);
    ctx.moveTo(44, 54);
    ctx.lineTo(64, 64);
    ctx.moveTo(44, 54);
    ctx.lineTo(28, 62);
    ctx.stroke();
  }, 0x0b8a3e);
}

/** Pedestrian walkway floor stencil (walking figure), white on transparent. Square. */
export function walkwayStencilTexture(): THREE.Texture {
  return make('walk', 256, 256, (ctx) => {
    ctx.clearRect(0, 0, 256, 256);
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#ffffff';
    ctx.lineCap = 'round';
    ctx.lineWidth = 22;
    ctx.beginPath();
    ctx.arc(128, 46, 24, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(124, 86);
    ctx.lineTo(116, 160);
    ctx.lineTo(150, 230);
    ctx.moveTo(116, 160);
    ctx.lineTo(80, 226);
    ctx.moveTo(122, 104);
    ctx.lineTo(168, 140);
    ctx.moveTo(122, 104);
    ctx.lineTo(84, 140);
    ctx.stroke();
  }, 0xffffff);
}

/** CNC / HMI screen: dark UI with axis readouts, load bars and a status strip. Aspect 4:3. */
export function hmiScreenTexture(title: string, variant = 0): THREE.Texture {
  return make(`hmi:${title}:${variant}`, 512, 384, (ctx) => {
    const g = ctx.createLinearGradient(0, 0, 0, 384);
    g.addColorStop(0, '#0d1b2a');
    g.addColorStop(1, '#081018');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 384);
    ctx.fillStyle = '#1f3b57';
    ctx.fillRect(0, 0, 512, 40);
    ctx.fillStyle = '#d6e6f5';
    ctx.font = `600 24px ${FONT}`;
    ctx.textBaseline = 'middle';
    ctx.fillText(title, 14, 21);
    ctx.fillStyle = '#5fd38d';
    ctx.fillText('AUTO', 430, 21);
    const axes = variant === 1 ? ['X', 'Z', 'C'] : ['X', 'Y', 'Z'];
    ctx.font = `500 30px Consolas, monospace`;
    axes.forEach((a, i) => {
      const y = 80 + i * 48;
      ctx.fillStyle = '#8fb3d9';
      ctx.fillText(a, 20, y);
      ctx.fillStyle = '#eaf4ff';
      ctx.fillText((((i + 1) * 123.456 * (variant + 1)) % 600 - 200).toFixed(3), 60, y);
    });
    ['SPINDLE', 'FEED', 'LOAD'].forEach((l, i) => {
      const y = 230 + i * 40;
      ctx.fillStyle = '#8fb3d9';
      ctx.font = `500 18px ${FONT}`;
      ctx.fillText(l, 20, y);
      ctx.fillStyle = '#1c2f44';
      ctx.fillRect(110, y - 10, 250, 18);
      ctx.fillStyle = i === 2 ? '#e3b341' : '#3fb6d0';
      ctx.fillRect(110, y - 10, 250 * (0.45 + 0.17 * i), 18);
    });
    ctx.strokeStyle = '#2f4d6b';
    ctx.lineWidth = 2;
    ctx.strokeRect(380, 60, 116, 150);
    ctx.beginPath();
    for (let i = 0; i <= 20; i++) {
      const x = 384 + i * 5.4;
      const y = 140 + Math.sin(i * 0.7 + variant) * 30 + Math.cos(i * 1.3) * 10;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = '#5fd3c4';
    ctx.stroke();
    ctx.fillStyle = '#132235';
    ctx.fillRect(0, 344, 512, 40);
    ['PROG', 'OFFS', 'DIAG', 'ALRM'].forEach((b, i) => {
      ctx.fillStyle = '#21405f';
      ctx.fillRect(10 + i * 124, 350, 112, 28);
      ctx.fillStyle = '#cfe3f7';
      ctx.font = `600 16px ${FONT}`;
      ctx.fillText(b, 44 + i * 124, 365);
    });
  }, 0x0d1b2a);
}

/** CMM metrology software screen (CAD view + table). */
export function cmmScreenTexture(): THREE.Texture {
  return make('cmm-screen', 512, 320, (ctx) => {
    ctx.fillStyle = '#e9edf2';
    ctx.fillRect(0, 0, 512, 320);
    ctx.fillStyle = '#2b4a6f';
    ctx.fillRect(0, 0, 512, 26);
    ctx.fillStyle = '#fff';
    ctx.font = `600 15px ${FONT}`;
    ctx.fillText('Metrology — Part 4471-B   Measuring', 10, 18);
    ctx.fillStyle = '#c9d3de';
    ctx.fillRect(10, 36, 300, 274);
    ctx.strokeStyle = '#3c6da8';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(60, 240);
    ctx.lineTo(160, 280);
    ctx.lineTo(280, 220);
    ctx.lineTo(280, 120);
    ctx.lineTo(180, 80);
    ctx.lineTo(60, 140);
    ctx.closePath();
    ctx.moveTo(60, 140);
    ctx.lineTo(160, 180);
    ctx.lineTo(280, 120);
    ctx.moveTo(160, 180);
    ctx.lineTo(160, 280);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(170, 150, 24, 0, Math.PI * 2);
    ctx.stroke();
    ctx.font = `500 13px Consolas, monospace`;
    const rows = ['Ø24.000  +0.004  OK', 'POS  0.012  OK', 'FLAT 0.006  OK', 'Ø12.010  +0.010  OK', 'DIST 84.95 -0.05 !'];
    rows.forEach((r, i) => {
      ctx.fillStyle = i === 4 ? '#b7791f' : '#1f6f3f';
      ctx.fillText(r, 322, 56 + i * 26);
    });
  }, 0xe9edf2);
}

export type StickerKind = 'DANGER' | 'CAUTION' | 'LOTO' | 'CE';

/** Square safety sticker / compliance plate (ISO 7010-style warning triangle + caption). */
export function stickerTexture(kind: StickerKind): THREE.Texture {
  return make(`sticker:${kind}`, 256, 256, (ctx) => {
    const S = 256;
    if (kind === 'CE') {
      ctx.fillStyle = '#c9ced3';
      roundRect(ctx, 4, 4, S - 8, S - 8, 14);
      ctx.fill();
      ctx.fillStyle = '#20262d';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = `800 70px ${FONT}`;
      ctx.fillText('CE', 22, 62);
      ctx.font = `600 22px ${FONT}`;
      const lines = ['MFG  VOXELNEX', 'S/N  2024-0187', '400 V  3~  50 Hz', '32 A   IP54', 'MADE IN INDIA'];
      lines.forEach((t, i) => ctx.fillText(t, 22, 118 + i * 30));
      return;
    }
    const bg = kind === 'LOTO' ? '#d9d9d6' : '#f2c313';
    ctx.fillStyle = bg;
    roundRect(ctx, 4, 4, S - 8, S - 8, 14);
    ctx.fill();
    ctx.strokeStyle = '#111';
    ctx.lineWidth = 6;
    roundRect(ctx, 10, 10, S - 20, S - 20, 10);
    ctx.stroke();
    ctx.fillStyle = '#111';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (kind === 'LOTO') {
      ctx.fillStyle = '#b3161b';
      ctx.fillRect(10, 10, S - 20, 62);
      ctx.fillStyle = '#fff';
      ctx.font = `800 44px ${FONT}`;
      ctx.fillText('LOCK OUT', S / 2, 42);
      ctx.fillStyle = '#111';
      ctx.font = `700 30px ${FONT}`;
      ctx.fillText('ISOLATE', S / 2, 120);
      ctx.fillText('BEFORE', S / 2, 158);
      ctx.fillText('SERVICE', S / 2, 196);
      return;
    }
    ctx.beginPath();
    ctx.moveTo(S / 2, 28);
    ctx.lineTo(S - 34, 156);
    ctx.lineTo(34, 156);
    ctx.closePath();
    ctx.lineWidth = 12;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.font = `900 96px ${FONT}`;
    ctx.fillText(kind === 'DANGER' ? '!' : '~', S / 2, 112);
    ctx.font = `800 30px ${FONT}`;
    ctx.fillText(kind === 'DANGER' ? 'MOVING PARTS' : 'HOT SURFACE', S / 2, 194);
    ctx.font = `700 22px ${FONT}`;
    ctx.fillText(kind === 'DANGER' ? 'KEEP CLEAR' : 'DO NOT TOUCH', S / 2, 226);
  }, 0xf2c313);
}
