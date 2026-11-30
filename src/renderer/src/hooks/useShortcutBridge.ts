import { useEffect } from 'react';
import type { KeyboardShortcutActionId } from '../../../shared/keyboard-shortcuts';
import type { TerminalFindController } from '../components/terminal/terminal-find';
import { selectIsPaletteOpen, selectIsWorkspaceInteractive, useUiStore } from '../stores/uiStore';
import { requestTabClose } from '../tab-close/tabClose';
import { terminalHostRegistry } from '../terminal-host/terminalHostRegistry';
import { paneSearchRegistry } from '../terminal-search/paneSearchRegistry';
import {
  selectActivePane,
  selectActiveWorkspace,
  useWorkspaceStore,
} from '../stores/workspaceStore';

/**
 * Subscribes to shortcut invocations dispatched from the main-process application menu and
 * forwards each `actionId` to the matching renderer store action.
 *
 * The application menu owns accelerator → action resolution; this hook is the only place that
 * turns those invocations into store mutations. The switch is `exhaustive`: adding a new
 * `KeyboardShortcutActionId` without handling it here is a TypeScript error via the
 * `never` assertion in the default branch.
 *
 * Context guards:
 *  - `workspace.*` and `pane.*` actions are no-ops while the Settings view is active so a stray
 *    `Cmd+T` does not silently create tabs the user cannot see. Open pickers also suspend these
 *    actions to keep workspace mutations from running behind modal input.
 *  - `pane.split*` and `pane.focus*` are no-ops while a pane is in fullscreen so the layout cannot
 *    mutate underneath the focused pane.
 *  - `terminal.find*` target the pane whose terminal is on screen: the active pane in the workspace
 *    view, or the pane borrowed by the Agents view. They are no-ops in the Settings view and while
 *    a picker is open, like `workspace.*`.
 *  - `pane.toggleFullscreen` runs in either fullscreen state (that is the toggle), but is still
 *    gated to the workspace view so it does not silently affect a hidden tab.
 *  - `ui.toggleSidebar`, `ui.openSettings` and `ui.openAgents` are always allowed — they only
 *    affect chrome. `ui.openAgents` toggles: it is the way back from the Agents view that still
 *    works while the borrowed agent terminal has focus, because menu accelerators resolve before
 *    xterm and Command chords never reach the PTY.
 */
export function useShortcutBridge(): void {
  useEffect(() => {
    const unsubscribe = window.api.shortcuts.onInvoke((actionId) => {
      handleShortcut(actionId);
    });
    return unsubscribe;
  }, []);
}

function handleShortcut(actionId: KeyboardShortcutActionId): void {
  const uiState = useUiStore.getState();
  const isWorkspaceView = selectIsWorkspaceInteractive(uiState);
  const isFullscreen = uiState.fullscreenPaneId !== null;
  const workspace = useWorkspaceStore.getState();

  switch (actionId) {
    case 'workspace.newTab':
      if (!isWorkspaceView) return;
      workspace.addTab();
      return;
    case 'workspace.closeTab': {
      if (!isWorkspaceView) return;
      const activeWorkspace = selectActiveWorkspace(workspace);
      if (!activeWorkspace?.activeTabId) return;
      void requestTabClose(activeWorkspace.id, activeWorkspace.activeTabId);
      return;
    }
    case 'workspace.nextTab':
      if (!isWorkspaceView) return;
      workspace.selectAdjacentTab('next');
      return;
    case 'workspace.previousTab':
      if (!isWorkspaceView) return;
      workspace.selectAdjacentTab('previous');
      return;
    case 'workspace.nextTabGlobal':
      if (!isWorkspaceView) return;
      workspace.selectAdjacentTabGlobal('next');
      return;
    case 'workspace.previousTabGlobal':
      if (!isWorkspaceView) return;
      workspace.selectAdjacentTabGlobal('previous');
      return;
    case 'pane.splitVertical':
      if (!isWorkspaceView || isFullscreen) return;
      workspace.splitActivePane('vertical');
      return;
    case 'pane.splitHorizontal':
      if (!isWorkspaceView || isFullscreen) return;
      workspace.splitActivePane('horizontal');
      return;
    case 'pane.focusLeft':
      if (!isWorkspaceView || isFullscreen) return;
      workspace.focusAdjacentPane('left');
      return;
    case 'pane.focusRight':
      if (!isWorkspaceView || isFullscreen) return;
      workspace.focusAdjacentPane('right');
      return;
    case 'pane.focusUp':
      if (!isWorkspaceView || isFullscreen) return;
      workspace.focusAdjacentPane('up');
      return;
    case 'pane.focusDown':
      if (!isWorkspaceView || isFullscreen) return;
      workspace.focusAdjacentPane('down');
      return;
    case 'pane.toggleFullscreen': {
      if (!isWorkspaceView) return;
      if (isFullscreen) {
        uiState.clearFullscreen();
        return;
      }
      const activePane = selectActivePane(workspace);
      if (!activePane) return;
      uiState.setFullscreenPaneId(activePane.id);
      return;
    }
    case 'terminal.find':
      resolveFindTarget(uiState, workspace)?.open();
      return;
    case 'terminal.findNext':
      resolveFindTarget(uiState, workspace)?.next();
      return;
    case 'terminal.findPrevious':
      resolveFindTarget(uiState, workspace)?.previous();
      return;
    case 'ui.launchAgent':
      uiState.openLaunchPalette();
      return;
    case 'ui.openProject':
      uiState.openProjectPalette();
      return;
    case 'ui.openTabSearch':
      uiState.openTabSearch();
      return;
    case 'ui.toggleSidebar':
      uiState.toggleSidebar();
      return;
    case 'ui.openSettings':
      uiState.openSettings();
      return;
    case 'ui.openAgents':
      uiState.toggleAgents();
      return;
    default: {
      const _exhaustive: never = actionId;
      return _exhaustive;
    }
  }
}

function resolveFindTarget(
  uiState: ReturnType<typeof useUiStore.getState>,
  workspace: ReturnType<typeof useWorkspaceStore.getState>,
): TerminalFindController | undefined {
  if (selectIsPaletteOpen(uiState)) return undefined;
  let paneId: string | undefined;
  if (uiState.activeView === 'workspace') {
    paneId = selectActivePane(workspace)?.id;
  } else if (uiState.activeView === 'agents') {
    // Agents shows at most one borrowed terminal; without one there is nothing on screen to search.
    paneId = terminalHostRegistry.getBorrowedPaneId();
  }
  return paneId === undefined ? undefined : paneSearchRegistry.getSource(paneId)?.find;
}
