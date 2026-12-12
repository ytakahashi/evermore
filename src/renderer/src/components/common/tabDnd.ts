import type { DropEdge } from './dropEdge';

export { resolveDropEdge, type Axis, type Bounds, type DropEdge, type Point } from './dropEdge';

/**
 * Shared helpers for the native HTML5 drag-and-drop used to reorder workspace tabs (horizontally in
 * the TabBar) and to reorder / move them (vertically in the sidebar tree).
 *
 * Native DnD does not expose `dataTransfer.getData()` during `dragover` — only the list of `types`
 * is readable until `drop` — so the drag source's ids cannot travel through `dataTransfer` for the
 * hover / index math. They are kept in `useTabDragStore` instead; `dataTransfer` carries only the
 * marker MIME below so `dragover` / `drop` handlers can recognise one of our tab drags (via
 * `dataTransfer.types`) without reading its payload.
 */
export const TAB_DND_MIME = 'application/x-evermore-tab';

/**
 * Translates a hovered tab's display index and drop edge into the `toIndex` argument of
 * `reorderWorkspaceTab`. That action removes the dragged tab before re-inserting it, so any target
 * slot that sits after the dragged tab shifts left by one once the gap closes. Dropping a tab onto
 * its own slot resolves back to its current index, which `reorderWorkspaceTab` treats as a no-op.
 */
export function toReorderIndex(fromIndex: number, displayIndex: number, edge: DropEdge): number {
  const insertBefore = edge === 'after' ? displayIndex + 1 : displayIndex;
  return insertBefore > fromIndex ? insertBefore - 1 : insertBefore;
}

/**
 * Translates a hovered tab's display index and drop edge into the `toIndex` argument of
 * `moveTabToWorkspace` for a cross-workspace move. Unlike {@link toReorderIndex} this applies no
 * shift compensation: the dragged tab lives in a different workspace, so it does not occupy a slot
 * in the destination list and dropping after the last tab maps to that list's length (append).
 */
export function toInsertIndex(displayIndex: number, edge: DropEdge): number {
  return edge === 'after' ? displayIndex + 1 : displayIndex;
}
