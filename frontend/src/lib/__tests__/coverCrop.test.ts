import { describe, expect, it } from 'vitest';
import { coverCrop } from '../coverCrop';

describe('coverCrop', () => {
  it('crops the sides of a landscape frame shown in a tall box', () => {
    const r = coverCrop(1920, 1080, 390, 844);
    const sw = Math.round((1080 * 390) / 844);
    expect(sw).toBe(499);
    expect(r).toEqual({
      sx: Math.round((1920 - sw) / 2),
      sy: 0,
      sw,
      sh: 1080,
    });
  });

  it('crops top and bottom of a tall frame shown in a wide box', () => {
    expect(coverCrop(1080, 1920, 800, 600)).toEqual({
      sx: 0,
      sy: 555,
      sw: 1080,
      sh: 810,
    });
  });

  it('returns the whole frame when the aspect ratios match', () => {
    expect(coverCrop(1600, 1200, 400, 300)).toEqual({
      sx: 0,
      sy: 0,
      sw: 1600,
      sh: 1200,
    });
  });

  it('returns the whole frame when the box has no size', () => {
    expect(coverCrop(1920, 1080, 0, 0)).toEqual({
      sx: 0,
      sy: 0,
      sw: 1920,
      sh: 1080,
    });
  });

  it('stays inside the source for extreme boxes', () => {
    const r = coverCrop(100, 100, 1, 100000);
    expect(r.sw).toBeGreaterThanOrEqual(1);
    expect(r.sx + r.sw).toBeLessThanOrEqual(100);
    expect(r.sy + r.sh).toBeLessThanOrEqual(100);
  });
});
