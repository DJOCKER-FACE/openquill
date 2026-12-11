import { describe, expect, it } from 'bun:test';
import { hitRect, intersect } from '../../src/fields/rects';

describe('overlay rectangles', () => {
  const rect = { left: 10, top: 14, right: 30, bottom: 24 };

  it('clips on both axes and drops rectangles touching only at an edge', () => {
    expect(
      intersect(rect, { left: 12, top: 10, right: 29, bottom: 20 }),
    ).toEqual({ left: 12, top: 14, right: 29, bottom: 20 });
    expect(
      intersect(rect, { left: 30, top: 14, right: 33, bottom: 24 }),
    ).toBeUndefined();
  });

  it('uses clipped half-open bounds and picks the most specific hit', () => {
    const wide = { rect, id: 'wide' };
    const small = { rect: { ...rect, right: 14 }, id: 'small' };
    expect(hitRect([wide, small], 10, 14)).toBe(small);
    expect(hitRect([wide, small], 14, 14)).toBe(wide);
    expect(hitRect([wide, small], 30, 14)).toBeUndefined();
    expect(hitRect([wide, small], 10, 24)).toBeUndefined();
  });
});
