import type { DropEdge } from '../../../../shared/workspace-order';

export type { DropEdge } from '../../../../shared/workspace-order';

/** Layout axis of a list: the TabBar is horizontal, the sidebar tree is vertical. */
export type Axis = 'horizontal' | 'vertical';

export interface Point {
  x: number;
  y: number;
}

export interface Bounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/**
 * Returns whether a pointer at `point` is closer to the leading (`'before'`) or trailing (`'after'`)
 * side of `bounds` along `axis`. Kept pure (numbers in, edge out) so the midpoint logic is unit
 * tested without a DOM; callers pass `event.clientX/Y` and `getBoundingClientRect()`. Shared by the
 * tab and workspace drag-and-drop handlers.
 */
export function resolveDropEdge(axis: Axis, point: Point, bounds: Bounds): DropEdge {
  if (axis === 'horizontal') {
    const midpoint = (bounds.left + bounds.right) / 2;
    return point.x < midpoint ? 'before' : 'after';
  }

  const midpoint = (bounds.top + bounds.bottom) / 2;
  return point.y < midpoint ? 'before' : 'after';
}
