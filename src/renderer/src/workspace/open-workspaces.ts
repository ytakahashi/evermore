import type { Workspace } from '../../../shared/types';
import type { DropEdge } from '../../../shared/workspace-order';

interface WorkspaceMoveAnchor {
  targetWorkspaceId: string;
  edge: DropEdge;
}

/**
 * Resolves a sidebar drop of `sourceWorkspaceId` next to the hovered entry into a storage move.
 *
 * Returns null when the drop would not change the visible project order: the source is not an open
 * project, the target is missing or is the source itself, or the insertion slot equals the source's
 * current slot. Home cannot be an anchor, so dropping onto it means "before the first project".
 *
 * Every visible gap maps to exactly one anchor (the project after the gap with `before` for upward
 * moves, the project before it with `after` for downward moves). Hovering the bottom of one project
 * and the top of the next therefore yields the same storage result, and a one-step move matches the
 * context menu's Move up / Move down.
 */
export function resolveWorkspaceDropAnchor(
  sidebarWorkspaces: readonly Workspace[],
  sourceWorkspaceId: string,
  targetWorkspaceId: string,
  edge: DropEdge,
): WorkspaceMoveAnchor | null {
  const projects = sidebarWorkspaces.filter(
    (workspace) => workspace.isOpen && workspace.kind === 'project',
  );
  const sourceIndex = projects.findIndex((workspace) => workspace.id === sourceWorkspaceId);
  const target = findOpenWorkspace(sidebarWorkspaces, targetWorkspaceId);
  if (sourceIndex === -1 || !target || target.id === sourceWorkspaceId) return null;

  // Slot in the full visible project list, then shifted to the list without the source.
  const targetIndex = projects.indexOf(target);
  const slot = target.kind === 'home' ? 0 : targetIndex + (edge === 'after' ? 1 : 0);
  const insertIndex = slot > sourceIndex ? slot - 1 : slot;
  if (insertIndex === sourceIndex) return null;

  const remaining = projects.filter((workspace) => workspace.id !== sourceWorkspaceId);
  return insertIndex < sourceIndex
    ? { targetWorkspaceId: remaining[insertIndex].id, edge: 'before' }
    : { targetWorkspaceId: remaining[insertIndex - 1].id, edge: 'after' };
}

/** Resolves a menu move to the adjacent visible project, skipping home and closed entries. */
export function resolveWorkspaceMoveAnchor(
  sidebarWorkspaces: readonly Workspace[],
  workspaceId: string,
  direction: 'up' | 'down',
): WorkspaceMoveAnchor | null {
  const projects = sidebarWorkspaces.filter(
    (workspace) => workspace.isOpen && workspace.kind === 'project',
  );
  const index = projects.findIndex((workspace) => workspace.id === workspaceId);
  if (index === -1) return null;
  const target = projects[index + (direction === 'up' ? -1 : 1)];
  return target
    ? { targetWorkspaceId: target.id, edge: direction === 'up' ? 'before' : 'after' }
    : null;
}

/**
 * Returns the workspaces whose terminals are mounted, preserving storage order.
 *
 * Closed workspaces keep their layout and cwd but have no mounted panes, so every navigation surface
 * (sidebar, tab search, move destinations) lists only these. Reopening goes through Open Project or Launch Agent.
 */
export function getOpenWorkspaces(workspaces: readonly Workspace[]): Workspace[] {
  return workspaces.filter((workspace) => workspace.isOpen);
}

/**
 * Finds a workspace that may be activated or receive tabs.
 *
 * A closed workspace is rejected even when the id matches: activating it would show an empty
 * terminal area, and moving a tab into it would unmount the tab's terminals and dispose live PTYs.
 */
export function findOpenWorkspace(
  workspaces: readonly Workspace[],
  id: string | null,
): Workspace | undefined {
  return workspaces.find((workspace) => workspace.id === id && workspace.isOpen);
}

/** Returns open sidebar entries with home pinned first, without changing stored project order. */
export function getSidebarWorkspaces(workspaces: readonly Workspace[]): Workspace[] {
  const open = getOpenWorkspaces(workspaces);
  return [
    ...open.filter((workspace) => workspace.kind === 'home'),
    ...open.filter((workspace) => workspace.kind !== 'home'),
  ];
}

/**
 * Returns open Agents view entries with home last, sharing the sidebar's project order.
 *
 * Home is the place for work that belongs to no project, while agents mostly run in projects, so
 * the Agents view leads with projects. Both surfaces derive project order from storage order here;
 * only home's position differs. Project reordering changes storage order so both surfaces follow.
 */
export function getAgentsViewWorkspaces(workspaces: readonly Workspace[]): Workspace[] {
  const open = getOpenWorkspaces(workspaces);
  return [
    ...open.filter((workspace) => workspace.kind !== 'home'),
    ...open.filter((workspace) => workspace.kind === 'home'),
  ];
}
