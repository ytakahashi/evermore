import { flattenLayout } from '../../../../shared/pane-layout';
import { getPaneDisplayLabel } from '../../../../shared/pane-label';
import type { PaneRuntimeInfo, Workspace } from '../../../../shared/types';
import type {
  LogicalLine,
  PaneCommandRecord,
  PaneSearchRegistry,
} from '../../terminal-search/paneSearchRegistry';
import {
  searchPaneCommands,
  searchPaneOutput,
  type PaneCommandMatch,
  type PaneOutputMatch,
} from '../../terminal-search/scrollbackSearch';
import { getOpenWorkspaces } from '../../workspace/open-workspaces';
import { formatWorkspaceLabels } from '../../workspace/workspace-labels';
import { filterTabSearchEntries, type TabSearchEntry } from './tabSearch';

interface PaneLocation {
  workspaceId: string;
  workspaceName: string;
  tabId: string;
  paneTitle: string;
}

export interface PaneSearchSnapshot extends PaneLocation {
  paneId: string;
  lines: readonly LogicalLine[];
  commands: readonly PaneCommandRecord[];
}

export type ScrollbackPaletteResult =
  | ({ kind: 'command' } & PaneLocation & PaneCommandMatch)
  | ({ kind: 'output'; query: string } & PaneLocation & PaneOutputMatch);

export type PaletteResult = ({ kind: 'tab' } & TabSearchEntry) | ScrollbackPaletteResult;

const TABS_ONLY_LIMIT = 12;
const MIXED_TAB_LIMIT = 6;
const COMMAND_LIMIT = 5;
const OUTPUT_LIMIT = 5;

/** Returns the literal Find query once it contains at least two characters. */
export function getScrollbackQuery(query: string): string | null {
  const trimmed = query.trim();
  const [firstCharacter] = trimmed;
  return firstCharacter && trimmed.length > firstCharacter.length ? trimmed : null;
}

/** Reads one renderer-only snapshot of every mounted pane in an open workspace. */
export function capturePaneSearchSnapshot(
  workspaces: Workspace[],
  paneInfosByPtyId: Record<string, PaneRuntimeInfo>,
  registry: PaneSearchRegistry,
): PaneSearchSnapshot[] {
  const workspaceLabels = formatWorkspaceLabels(workspaces);
  const snapshots: PaneSearchSnapshot[] = [];
  for (const workspace of getOpenWorkspaces(workspaces)) {
    const panes = new Map(workspace.panes.map((pane) => [pane.id, pane]));
    for (const tab of workspace.tabs) {
      for (const { paneId } of flattenLayout(tab.layout).panes) {
        const pane = panes.get(paneId);
        const source = registry.getSource(paneId);
        if (!pane || !source?.isNormalBufferActive()) continue;

        snapshots.push({
          workspaceId: workspace.id,
          workspaceName: workspaceLabels.get(workspace.id) ?? workspace.name,
          tabId: tab.id,
          paneId,
          paneTitle: getPaneDisplayLabel(
            pane.ptyId ? paneInfosByPtyId[pane.ptyId] : undefined,
            pane.cwd,
          ),
          lines: source.readLogicalLines(),
          commands: source.getCommands(),
        });
      }
    }
  }
  return snapshots;
}

/** Runs the debounced part of palette search over the current session's snapshots. */
export function searchPaletteScrollback(
  snapshots: readonly PaneSearchSnapshot[],
  query: string,
  activePaneId?: string,
): ScrollbackPaletteResult[] {
  const commands: Extract<ScrollbackPaletteResult, { kind: 'command' }>[] = [];
  const output: Extract<ScrollbackPaletteResult, { kind: 'output' }>[] = [];
  const ordered = snapshots.toSorted(
    (a, b) => Number(b.paneId === activePaneId) - Number(a.paneId === activePaneId),
  );
  for (const { paneId, commands: records, lines, ...location } of ordered) {
    for (const match of searchPaneCommands(paneId, records, query)) {
      commands.push({ kind: 'command', ...location, ...match });
    }
    // The active pane gets an output row before applying the cap to the remaining panes.
    if (output.length < OUTPUT_LIMIT) {
      const match = searchPaneOutput(paneId, lines, records, query);
      if (match) output.push({ kind: 'output', query, ...location, ...match });
    }
  }
  commands.sort((a, b) => b.latestCompletedAt - a.latestCompletedAt);
  return [...commands.slice(0, COMMAND_LIMIT), ...output];
}

/** Combines immediate tab matches with the scrollback matches for this query in keyboard order. */
export function createPaletteResults(
  tabs: TabSearchEntry[],
  query: string,
  scrollback: readonly ScrollbackPaletteResult[],
): PaletteResult[] {
  const includesScrollback = getScrollbackQuery(query) !== null;
  const tabResults = filterTabSearchEntries(tabs, query)
    .slice(0, includesScrollback ? MIXED_TAB_LIMIT : TABS_ONLY_LIMIT)
    .map((entry) => ({ kind: 'tab' as const, ...entry }));
  return includesScrollback ? [...tabResults, ...scrollback] : tabResults;
}
