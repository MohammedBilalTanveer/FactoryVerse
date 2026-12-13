import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/** WCAG 2.x contrast ratios computed from the real theme tokens in index.css. */
const css = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8');
const token = (name: string): string => {
  const m = css.match(new RegExp(`--color-${name}:\\s*(#[0-9a-fA-F]{6})`));
  if (!m) throw new Error(`missing token ${name}`);
  return m[1];
};
const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

describe('theme contrast (WCAG 1.4.3, 4.5:1 for text)', () => {
  const surfaces = ['graphite-950', 'graphite-900', 'graphite-850', 'graphite-800'];
  it.each(['graphite-500', 'graphite-400', 'graphite-300', 'graphite-100', 'status-ok', 'status-warn', 'status-crit', 'status-info', 'status-muted', 'accent-400', 'accent-500'])('%s text on every panel surface', (fg) => {
    for (const bg of surfaces) expect(ratio(token(fg), token(bg)), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
  });
  it('primary button label (graphite-950) on accent-400 and its hover accent-500', () => {
    expect(ratio(token('graphite-950'), token('accent-400'))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(token('graphite-950'), token('accent-500'))).toBeGreaterThanOrEqual(4.5);
  });
  it('step-done badge text (graphite-950) on accent-600; white would fail', () => {
    expect(ratio(token('graphite-950'), token('accent-600'))).toBeGreaterThanOrEqual(4.5);
    expect(ratio('#ffffff', token('accent-600'))).toBeLessThan(4.5);
  });
});
