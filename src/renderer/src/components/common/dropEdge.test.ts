import { describe, expect, it } from 'vite-plus/test';
import { resolveDropEdge, type Bounds } from './dropEdge';

const horizontalBounds: Bounds = { left: 100, right: 200, top: 0, bottom: 30 };
const verticalBounds: Bounds = { left: 0, right: 200, top: 100, bottom: 140 };

describe('resolveDropEdge', () => {
  it('treats the leading half of a horizontal element as "before"', () => {
    // Given: a pointer left of the horizontal midpoint (150).
    // When / Then: the drop lands before the hovered tab.
    expect(resolveDropEdge('horizontal', { x: 120, y: 15 }, horizontalBounds)).toBe('before');
  });

  it('treats the trailing half of a horizontal element as "after"', () => {
    // Given: a pointer right of the horizontal midpoint (150).
    // When / Then: the drop lands after the hovered tab.
    expect(resolveDropEdge('horizontal', { x: 180, y: 15 }, horizontalBounds)).toBe('after');
  });

  it('uses the vertical axis when the list is vertical', () => {
    // Given: pointers above and below the vertical midpoint (120).
    // When / Then: only the y coordinate decides the edge.
    expect(resolveDropEdge('vertical', { x: 10, y: 110 }, verticalBounds)).toBe('before');
    expect(resolveDropEdge('vertical', { x: 10, y: 130 }, verticalBounds)).toBe('after');
  });
});
