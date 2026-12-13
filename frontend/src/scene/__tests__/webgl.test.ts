import { afterEach, describe, expect, it, vi } from 'vitest';
import { isWebGLAvailable, resetWebGLProbe } from '../utils/webgl';

describe('isWebGLAvailable', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    resetWebGLProbe();
  });

  it('is false when no WebGL context can be created (blocked GPU, headless)', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    expect(isWebGLAvailable()).toBe(false);
  });

  it('is true when a context exists, and releases the probe context', () => {
    const loseContext = vi.fn();
    const gl = { getExtension: vi.fn(() => ({ loseContext })) };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(gl as never);
    expect(isWebGLAvailable()).toBe(true);
    expect(loseContext).toHaveBeenCalled();
  });

  it('is false when context creation throws', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(isWebGLAvailable()).toBe(false);
  });
});
