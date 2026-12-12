import { useState, type DragEvent, type RefObject } from 'react';
import type { Workspace } from '../../../../shared/types';
import { useWorkspaceStore } from '../../stores/workspaceStore';
import { getSidebarWorkspaces, resolveWorkspaceDropAnchor } from '../../workspace/open-workspaces';
import { resolveDropEdge, type DropEdge } from '../common/dropEdge';

/**
 * Marker MIME for a workspace drag. Like the tab drag, `dataTransfer` payloads are unreadable during
 * `dragover`, so the source id lives in the hook's ref and this type only tells our handlers apart
 * from tab drags, file drops, and text drags.
 */
export const WORKSPACE_DND_MIME = 'application/x-evermore-workspace';

/** Attribute on each sidebar workspace group (header plus expanded rows); its value is the id. */
export const WORKSPACE_DROP_GROUP_ATTRIBUTE = 'data-workspace-drop-group';
/** Attribute on a workspace header, whose own midpoint splits before / after. */
export const WORKSPACE_DROP_HEADER_ATTRIBUTE = 'data-workspace-drop-header';

interface PointerTarget {
  workspaceId: string;
  edge: DropEdge;
}

interface HoverState extends PointerTarget {
  sourceWorkspaceId: string;
}

/** Where the insertion line should be drawn: at `edge` of the group for `workspaceId`. */
export interface WorkspaceDropIndicator {
  workspaceId: string;
  edge: DropEdge;
}

interface UseWorkspaceReorderDndOptions {
  rootRef: RefObject<HTMLElement | null>;
  /** Sidebar order used to draw the indicator; drops re-read the store instead. */
  sidebarWorkspaces: readonly Workspace[];
  /** A workspace being renamed cannot stay a drag source. */
  editingWorkspaceId: string | null;
}

interface UseWorkspaceReorderDndResult {
  indicator: WorkspaceDropIndicator | null;
  handleDragStart: (event: DragEvent<HTMLElement>, workspaceId: string) => void;
  handleDragEnd: () => void;
  handleRootDragOver: (event: DragEvent<HTMLElement>) => void;
  handleRootDragLeave: (event: DragEvent<HTMLElement>) => void;
  handleRootDrop: (event: DragEvent<HTMLElement>) => void;
}

function isDraggableSource(
  sidebarWorkspaces: readonly Workspace[],
  workspaceId: string,
  editingWorkspaceId: string | null,
): boolean {
  return (
    workspaceId !== editingWorkspaceId &&
    sidebarWorkspaces.some(
      (workspace) =>
        workspace.id === workspaceId && workspace.isOpen && workspace.kind === 'project',
    )
  );
}

/**
 * Owns native drag-and-drop for reordering sidebar projects: drag events, DOM hit testing, and the
 * insertion line. Display-order math lives in `resolveWorkspaceDropAnchor` and persistence in the
 * store's `moveWorkspace`, the same action the context menu uses.
 *
 * `dragover` / `drop` are handled once at the view root through bubbling. The existing tab handlers
 * ignore workspace drags, so these events reach the root unchanged; conversely this hook ignores
 * anything without both a recorded source and the workspace MIME, so tab drags never draw this line.
 */
export function useWorkspaceReorderDnd({
  rootRef,
  sidebarWorkspaces,
  editingWorkspaceId,
}: UseWorkspaceReorderDndOptions): UseWorkspaceReorderDndResult {
  // The source is state rather than a ref so the render that observes the source closing, being
  // deleted, or starting rename also ends the drag. Waiting for the next dragover would let a project
  // that reopens under the same id in between resume the old drag and commit a move.
  const [sourceId, setSourceId] = useState<string | null>(null);
  // Holds the pointer target, not the resolved anchor: the line is re-resolved on every render, so
  // it disappears on its own when the hovered project closes or is deleted.
  const [hover, setHover] = useState<HoverState | null>(null);

  // Adjusting state during render keeps invalidation in the same pass as the list change; see
  // https://react.dev/learn/you-might-not-need-an-effect.
  if (sourceId !== null && !isDraggableSource(sidebarWorkspaces, sourceId, editingWorkspaceId)) {
    setSourceId(null);
    setHover(null);
  }

  const indicator = deriveIndicator(hover, sidebarWorkspaces, editingWorkspaceId);

  const cancelDrag = (): void => {
    setSourceId(null);
    setHover(null);
  };

  // Returns the source only for our own in-flight workspace drag. The store check covers a store
  // update that has not rendered yet.
  const readActiveSource = (event: DragEvent<HTMLElement>): string | null => {
    if (!sourceId || !event.dataTransfer.types.includes(WORKSPACE_DND_MIME)) return null;
    const currentSidebar = getSidebarWorkspaces(useWorkspaceStore.getState().workspaces);
    if (!isDraggableSource(currentSidebar, sourceId, editingWorkspaceId)) {
      cancelDrag();
      return null;
    }
    return sourceId;
  };

  const locatePointerTarget = (event: DragEvent<HTMLElement>): PointerTarget | null => {
    const root = rootRef.current;
    if (!root || !(event.target instanceof Element)) return null;
    // React bubbles portal events (e.g. the context menu) through this tree, but their DOM nodes
    // sit outside the root, so a containment check keeps them from resolving to a group.
    const group = event.target.closest<HTMLElement>(`[${WORKSPACE_DROP_GROUP_ATTRIBUTE}]`);
    const workspaceId = group?.getAttribute(WORKSPACE_DROP_GROUP_ATTRIBUTE);
    if (!group || !workspaceId || !root.contains(group)) return null;
    const header = event.target.closest<HTMLElement>(`[${WORKSPACE_DROP_HEADER_ATTRIBUTE}]`);
    // Rows beneath an expanded header always mean "after the whole group".
    const edge =
      header && group.contains(header)
        ? resolveDropEdge(
            'vertical',
            { x: event.clientX, y: event.clientY },
            header.getBoundingClientRect(),
          )
        : 'after';
    return { workspaceId, edge };
  };

  const resolveMove = (
    event: DragEvent<HTMLElement>,
    activeSourceId: string,
  ): { target: PointerTarget; anchor: WorkspaceDropIndicator } | null => {
    const target = locatePointerTarget(event);
    if (!target) return null;
    const currentSidebar = getSidebarWorkspaces(useWorkspaceStore.getState().workspaces);
    const anchor = resolveWorkspaceDropAnchor(
      currentSidebar,
      activeSourceId,
      target.workspaceId,
      target.edge,
    );
    return anchor
      ? { target, anchor: { workspaceId: anchor.targetWorkspaceId, edge: anchor.edge } }
      : null;
  };

  const handleDragStart = (event: DragEvent<HTMLElement>, workspaceId: string): void => {
    event.dataTransfer.setData(WORKSPACE_DND_MIME, workspaceId);
    event.dataTransfer.effectAllowed = 'move';
    setSourceId(workspaceId);
    setHover(null);
  };

  const handleRootDragOver = (event: DragEvent<HTMLElement>): void => {
    const activeSourceId = readActiveSource(event);
    if (!activeSourceId) return;
    const move = resolveMove(event, activeSourceId);
    if (!move) {
      // Not calling preventDefault leaves the native "no drop" cursor for unchanged positions.
      setHover(null);
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const { workspaceId, edge } = move.target;
    setHover((current) =>
      current?.sourceWorkspaceId === activeSourceId &&
      current.workspaceId === workspaceId &&
      current.edge === edge
        ? current
        : { sourceWorkspaceId: activeSourceId, workspaceId, edge },
    );
  };

  const handleRootDragLeave = (event: DragEvent<HTMLElement>): void => {
    // Moving between children fires dragleave on the root too; only leaving the view clears.
    const root = rootRef.current;
    if (root && event.relatedTarget instanceof Node && root.contains(event.relatedTarget)) return;
    setHover(null);
  };

  const handleRootDrop = (event: DragEvent<HTMLElement>): void => {
    const activeSourceId = readActiveSource(event);
    if (!activeSourceId) return;
    event.preventDefault();
    // Re-resolve from the actual drop point and the latest store order instead of trusting the
    // last hover, which may be stale if the list changed under the pointer.
    const move = resolveMove(event, activeSourceId);
    // Clear before the store call: a successful move re-renders rows, and the source button's
    // dragend may never reach React afterwards.
    cancelDrag();
    if (move) {
      useWorkspaceStore
        .getState()
        .moveWorkspace(activeSourceId, move.anchor.workspaceId, move.anchor.edge);
    }
  };

  return {
    indicator,
    handleDragStart,
    handleDragEnd: cancelDrag,
    handleRootDragOver,
    handleRootDragLeave,
    handleRootDrop,
  };
}

function deriveIndicator(
  hover: HoverState | null,
  sidebarWorkspaces: readonly Workspace[],
  editingWorkspaceId: string | null,
): WorkspaceDropIndicator | null {
  if (
    !hover ||
    !isDraggableSource(sidebarWorkspaces, hover.sourceWorkspaceId, editingWorkspaceId)
  ) {
    return null;
  }
  const anchor = resolveWorkspaceDropAnchor(
    sidebarWorkspaces,
    hover.sourceWorkspaceId,
    hover.workspaceId,
    hover.edge,
  );
  return anchor ? { workspaceId: anchor.targetWorkspaceId, edge: anchor.edge } : null;
}
