import type { PaneLayout, PaneRuntimeInfo, Workspace } from '../shared/types';

/**
 * Where a pane currently lives, resolved from main's persisted workspace state.
 */
export interface PaneLocation {
  workspaceName: string;
  tabName: string;
  /**
   * 1-based position in the workspace's tab bar; present only when another tab in the workspace
   * has the same name, since new tabs share a default name derived from the root directory.
   */
  tabNumber?: number;
  /** 1-based position among the tab's panes; present only when the tab is split. */
  paneNumber?: number;
}

/**
 * One running terminal process listed in the quit confirmation dialog.
 */
export interface RunningProcessEntry {
  command: string;
  /** Null when the PTY was created without a pane id or the pane is not in the saved layout. */
  location: PaneLocation | null;
}

interface ListRunningProcessesOptions {
  paneInfo: readonly PaneRuntimeInfo[];
  getPaneId: (ptyId: string) => string | undefined;
  /**
   * Called at most once, and only when a running PTY has a pane id to locate. Throwing is
   * allowed: every location then resolves to null so the confirmation still lists the processes.
   */
  loadWorkspaces: () => readonly Workspace[];
  onWorkspaceLoadError?: (error: unknown) => void;
}

const UNKNOWN_COMMAND = 'Unknown process';

function collectLeafPaneIds(layout: PaneLayout): string[] {
  if (layout.type === 'leaf') {
    return [layout.paneId];
  }

  return [...collectLeafPaneIds(layout.children[0]), ...collectLeafPaneIds(layout.children[1])];
}

/**
 * Finds the workspace and tab whose layout contains `paneId`.
 *
 * Pane ids are unique across workspaces (guaranteed by `WorkspaceStore`), so the first match is the
 * only one. Leaves are numbered in layout order, which is left-to-right / top-to-bottom on screen.
 */
export function resolvePaneLocation(
  workspaces: readonly Workspace[],
  paneId: string,
): PaneLocation | null {
  for (const workspace of workspaces) {
    for (const [tabIndex, tab] of workspace.tabs.entries()) {
      const leafPaneIds = collectLeafPaneIds(tab.layout);
      const paneIndex = leafPaneIds.indexOf(paneId);
      if (paneIndex === -1) {
        continue;
      }

      const hasSameNamedTab = workspace.tabs.some(
        (other) => other.id !== tab.id && other.name === tab.name,
      );
      return {
        workspaceName: workspace.name,
        tabName: tab.name,
        ...(hasSameNamedTab ? { tabNumber: tabIndex + 1 } : {}),
        ...(leafPaneIds.length > 1 ? { paneNumber: paneIndex + 1 } : {}),
      };
    }
  }

  return null;
}

function resolveCommand(info: PaneRuntimeInfo): string {
  if (info.foregroundCommand) {
    return info.foregroundCommand;
  }

  // A finished command is history, not what is running now, so only an in-flight one may stand in.
  if (info.command && info.command.finishedAt === undefined) {
    return info.command.line;
  }

  return UNKNOWN_COMMAND;
}

/**
 * Lists running panes with their command and current workspace / tab location.
 *
 * The workspace snapshot comes from main's store, which the renderer saves on a short debounce, so
 * a pane created or moved just before quitting can resolve to a stale or null location.
 */
export function listRunningProcesses(options: ListRunningProcessesOptions): RunningProcessEntry[] {
  const running = options.paneInfo
    .filter((info) => info.processActivity === 'running')
    .map((info) => ({ info, paneId: options.getPaneId(info.ptyId) }));

  let workspaces: readonly Workspace[] = [];
  if (running.some((entry) => entry.paneId !== undefined)) {
    try {
      workspaces = options.loadWorkspaces();
    } catch (error: unknown) {
      // A corrupt or unreadable workspace file must not stop Cmd+Q from confirming; the processes
      // are still listed, each with an unknown location.
      options.onWorkspaceLoadError?.(error);
      workspaces = [];
    }
  }

  return running.map(({ info, paneId }) => ({
    command: resolveCommand(info),
    location: paneId ? resolvePaneLocation(workspaces, paneId) : null,
  }));
}
