import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import type { KeyboardShortcutActionId } from '../../../shared/keyboard-shortcuts';
import type { Workspace } from '../../../shared/types';
import { useUiStore } from '../stores/uiStore';
import { useWorkspaceStore } from '../stores/workspaceStore';
import type { TerminalFindController } from '../components/terminal/terminal-find';
import { terminalHostRegistry } from '../terminal-host/terminalHostRegistry';
import { paneSearchRegistry } from '../terminal-search/paneSearchRegistry';
import { createFindOnlyPaneSearchSource } from '../terminal-search/__test-utils__/paneSearchSource';
import { useShortcutBridge } from './useShortcutBridge';

function TestBridge(): React.JSX.Element {
  useShortcutBridge();
  return <div>bridge</div>;
}

describe('useShortcutBridge', () => {
  let onInvokeListeners: Array<(actionId: KeyboardShortcutActionId) => void>;
  let unsubscribe: ReturnType<typeof vi.fn>;

  function emit(actionId: KeyboardShortcutActionId): void {
    for (const listener of onInvokeListeners) {
      listener(actionId);
    }
  }

  beforeEach(() => {
    onInvokeListeners = [];
    unsubscribe = vi.fn();
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        shortcuts: {
          onInvoke: vi.fn((cb: (actionId: KeyboardShortcutActionId) => void) => {
            onInvokeListeners.push(cb);
            return unsubscribe;
          }),
        },
      } as unknown as Window['api'],
    });
    // Reset transient ui state that other tests may have left behind.
    useUiStore.setState({
      activeView: 'workspace',
      fullscreenPaneId: null,
      sidebarOpen: true,
      tabSearchOpen: false,
      projectPaletteOpen: false,
      launchPaletteOpen: false,
    });
  });

  afterEach(() => {
    Reflect.deleteProperty(window, 'api');
  });

  it('opens Launch Agent from Settings and suppresses workspace commands behind it', () => {
    // Given: Settings and a dispatch bridge.
    useUiStore.setState({ activeView: 'settings', projectPaletteOpen: true });
    render(<TestBridge />);
    // When: the menu invokes Launch Agent.
    emit('ui.launchAgent');
    // Then: its modal opens exclusively without changing the entry view.
    expect(useUiStore.getState()).toMatchObject({
      activeView: 'settings',
      launchPaletteOpen: true,
      projectPaletteOpen: false,
      tabSearchOpen: false,
    });
    useUiStore.getState().closeLaunchPalette();
  });

  it('opens the project picker from Settings through the menu action', () => {
    // Given: Settings is visible and tab search is open.
    useUiStore.setState({ activeView: 'settings', tabSearchOpen: true, projectPaletteOpen: false });
    render(<TestBridge />);
    // When: the main menu invokes Open Project.
    emit('ui.openProject');
    // Then: the picker opens without changing the backing view.
    expect(useUiStore.getState()).toMatchObject({
      activeView: 'settings',
      projectPaletteOpen: true,
      tabSearchOpen: false,
    });
    useUiStore.setState({ projectPaletteOpen: false });
  });

  it('does not mutate the workspace behind an open picker', () => {
    // Given: a picker overlays the workspace and tab creation is observable.
    const previous = useWorkspaceStore.getState().addTab;
    const addTab = vi.fn();
    useWorkspaceStore.setState({ addTab });
    useUiStore.getState().openProjectPalette();
    render(<TestBridge />);

    // When: the application menu invokes a workspace command.
    emit('workspace.newTab');

    // Then: modal input owns the interaction until dismissal.
    expect(addTab).not.toHaveBeenCalled();
    useWorkspaceStore.setState({ addTab: previous });
  });

  it('dispatches workspace.newTab to the workspace store addTab action', () => {
    // Given: the workspace store action is replaced with a spy so we do not depend on store
    // internals having an active workspace loaded.
    const addTab = vi.fn();
    const previousAddTab = useWorkspaceStore.getState().addTab;
    useWorkspaceStore.setState({ addTab });
    render(<TestBridge />);

    // When: the main process invokes the new-tab action.
    emit('workspace.newTab');

    // Then: the bridge forwards the call to the store.
    expect(addTab).toHaveBeenCalledOnce();
    useWorkspaceStore.setState({ addTab: previousAddTab });
  });

  it('routes workspace.closeTab through the active workspace tab requester', () => {
    // Given: an active workspace with two idle tabs and an observable close primitive.
    const closeWorkspaceTab = vi.fn();
    const previousState = useWorkspaceStore.getState();
    const workspace: Workspace = {
      id: 'workspace-close',
      name: 'Close',
      kind: 'project',
      isOpen: true,
      rootPath: '/tmp',
      tabs: [
        {
          id: 'tab-active',
          name: 'active',
          isCustomName: false,
          layout: { type: 'leaf', paneId: 'pane-active' },
          activePaneId: 'pane-active',
        },
        {
          id: 'tab-other',
          name: 'other',
          isCustomName: false,
          layout: { type: 'leaf', paneId: 'pane-other' },
          activePaneId: 'pane-other',
        },
      ],
      panes: [
        { id: 'pane-active', cwd: '/tmp' },
        { id: 'pane-other', cwd: '/tmp' },
      ],
      activeTabId: 'tab-active',
      createdAt: 1,
      updatedAt: 1,
    };
    useWorkspaceStore.setState({
      workspaces: [workspace],
      activeWorkspaceId: workspace.id,
      closeWorkspaceTab,
    });
    render(<TestBridge />);

    // When: the menu dispatches Cmd+W's action.
    emit('workspace.closeTab');

    // Then: the requester resolves and closes the active tab through the primitive.
    expect(closeWorkspaceTab).toHaveBeenCalledWith('workspace-close', 'tab-active');
    useWorkspaceStore.setState({
      workspaces: previousState.workspaces,
      activeWorkspaceId: previousState.activeWorkspaceId,
      closeWorkspaceTab: previousState.closeWorkspaceTab,
    });
  });

  it('toggles the sidebar even while the Settings view is active', () => {
    // Given: the Settings view is open and the sidebar is currently open.
    useUiStore.setState({ activeView: 'settings', sidebarOpen: true });
    render(<TestBridge />);

    // When: the toggle-sidebar action fires.
    emit('ui.toggleSidebar');

    // Then: the chrome action still flips the sidebar state.
    expect(useUiStore.getState().sidebarOpen).toBe(false);
  });

  it('skips workspace.newTab while the Settings view is active', () => {
    // Given: a spy addTab and the Settings view active.
    const addTab = vi.fn();
    const previousAddTab = useWorkspaceStore.getState().addTab;
    useWorkspaceStore.setState({ addTab });
    useUiStore.setState({ activeView: 'settings' });
    render(<TestBridge />);

    // When: the new-tab action fires while settings is up.
    emit('workspace.newTab');

    // Then: the bridge swallows it so stray Cmd+T does not create tabs the user cannot see.
    expect(addTab).not.toHaveBeenCalled();
    useWorkspaceStore.setState({ addTab: previousAddTab });
  });

  it('splits the active pane only when no pane is in fullscreen', () => {
    // Given: a spy splitActivePane that we can observe.
    const splitActivePane = vi.fn();
    const previous = useWorkspaceStore.getState().splitActivePane;
    useWorkspaceStore.setState({ splitActivePane });
    render(<TestBridge />);

    // When: the split fires while fullscreen is engaged.
    useUiStore.setState({ fullscreenPaneId: 'pane-x' });
    emit('pane.splitVertical');
    expect(splitActivePane).not.toHaveBeenCalled();

    // Then: clearing fullscreen lets the next invocation through.
    useUiStore.setState({ fullscreenPaneId: null });
    emit('pane.splitVertical');
    expect(splitActivePane).toHaveBeenCalledWith('vertical');
    useWorkspaceStore.setState({ splitActivePane: previous });
  });

  it('opens settings via ui.openSettings regardless of current view', () => {
    // Given: the workspace view is active.
    useUiStore.setState({ activeView: 'workspace' });
    render(<TestBridge />);

    // When: the open-settings action fires.
    emit('ui.openSettings');

    // Then: the Settings view comes up.
    expect(useUiStore.getState().activeView).toBe('settings');
  });

  it('opens agents via ui.openAgents regardless of current view', () => {
    // Given: the Settings view is active, so the workspace-gated actions would be skipped.
    useUiStore.setState({ activeView: 'settings' });
    render(<TestBridge />);

    // When: the open-agents action fires.
    emit('ui.openAgents');

    // Then: the Agents view comes up — like the other chrome actions it is not view-gated, since a
    // mode switch is exactly what the user is asking for.
    expect(useUiStore.getState().activeView).toBe('agents');

    // When: the same action fires again from the Agents view.
    emit('ui.openAgents');

    // Then: it toggles back to the workspace, so one chord both enters and leaves the view.
    expect(useUiStore.getState().activeView).toBe('workspace');
  });

  it('opens tab search via ui.openTabSearch regardless of current view', () => {
    // Given: the Settings view is active and the tab search palette is closed.
    useUiStore.setState({ activeView: 'settings', tabSearchOpen: false });
    render(<TestBridge />);

    // When: the open-tab-search action fires.
    emit('ui.openTabSearch');

    // Then: the palette opens without requiring the workspace view to be active first.
    expect(useUiStore.getState().tabSearchOpen).toBe(true);
  });

  it('toggles pane fullscreen for the active pane and clears it on a second invocation', () => {
    // Given: an active workspace with two panes, pane-2 currently active in the tab.
    const workspace: Workspace = {
      id: 'workspace-1',
      name: 'Default',
      kind: 'home',
      isOpen: true,
      rootPath: '/tmp',
      tabs: [
        {
          id: 'tab-1',
          name: 'zsh',
          isCustomName: false,
          layout: { type: 'leaf', paneId: 'pane-2' },
          activePaneId: 'pane-2',
        },
      ],
      panes: [
        { id: 'pane-1', cwd: '/tmp' },
        { id: 'pane-2', cwd: '/tmp' },
      ],
      activeTabId: 'tab-1',
      createdAt: 1,
      updatedAt: 1,
    };
    useWorkspaceStore.setState({
      workspaces: [workspace],
      activeWorkspaceId: workspace.id,
    });
    render(<TestBridge />);

    // When: the toggle fires while no pane is fullscreen.
    emit('pane.toggleFullscreen');

    // Then: the active pane enters fullscreen.
    expect(useUiStore.getState().fullscreenPaneId).toBe('pane-2');

    // When: the toggle fires again while a pane is fullscreen.
    emit('pane.toggleFullscreen');

    // Then: fullscreen is cleared so the chord is a true toggle.
    expect(useUiStore.getState().fullscreenPaneId).toBeNull();
  });

  it('skips pane.toggleFullscreen while the Settings view is active', () => {
    // Given: the Settings view is active and no pane is in fullscreen.
    useUiStore.setState({ activeView: 'settings', fullscreenPaneId: null });
    render(<TestBridge />);

    // When: the toggle fires from the menu.
    emit('pane.toggleFullscreen');

    // Then: nothing changes because the workspace is not visible.
    expect(useUiStore.getState().fullscreenPaneId).toBeNull();
  });

  describe('terminal find actions', () => {
    const cleanups: Array<() => void> = [];

    interface FindSpy {
      open: ReturnType<typeof vi.fn>;
      next: ReturnType<typeof vi.fn>;
      previous: ReturnType<typeof vi.fn>;
    }

    function registerFind(paneId: string): FindSpy {
      const find: FindSpy = { open: vi.fn(), next: vi.fn(), previous: vi.fn() };
      cleanups.push(
        paneSearchRegistry.register(
          paneId,
          createFindOnlyPaneSearchSource(find as unknown as TerminalFindController),
        ),
      );
      return find;
    }

    function setActivePane(paneId: string): void {
      const workspace: Workspace = {
        id: 'workspace-1',
        name: 'Default',
        kind: 'home',
        isOpen: true,
        rootPath: '/tmp',
        tabs: [
          {
            id: 'tab-1',
            name: 'zsh',
            isCustomName: false,
            layout: { type: 'leaf', paneId },
            activePaneId: paneId,
          },
        ],
        panes: [{ id: paneId, cwd: '/tmp' }],
        activeTabId: 'tab-1',
        createdAt: 1,
        updatedAt: 1,
      };
      useWorkspaceStore.setState({ workspaces: [workspace], activeWorkspaceId: workspace.id });
    }

    function borrowPane(paneId: string): void {
      const home = document.createElement('div');
      const element = document.createElement('div');
      home.appendChild(element);
      document.body.appendChild(home);
      const unregister = terminalHostRegistry.register(paneId, {
        element,
        home,
        fit: vi.fn(),
        focus: vi.fn(),
      });
      const release = terminalHostRegistry.borrow(paneId, document.createElement('div'));
      cleanups.push(() => {
        release?.();
        unregister();
        home.remove();
      });
    }

    afterEach(() => {
      for (const cleanup of cleanups.splice(0)) cleanup();
    });

    it('routes find actions to the active pane in the workspace view', () => {
      // Given: the workspace view with an active pane and another mounted pane.
      setActivePane('pane-active');
      const active = registerFind('pane-active');
      const other = registerFind('pane-other');
      render(<TestBridge />);

      // When: each find action fires.
      emit('terminal.find');
      emit('terminal.findNext');
      emit('terminal.findPrevious');

      // Then: only the active pane's controller receives them.
      expect(active.open).toHaveBeenCalledOnce();
      expect(active.next).toHaveBeenCalledOnce();
      expect(active.previous).toHaveBeenCalledOnce();
      expect(other.open).not.toHaveBeenCalled();
    });

    it('routes find actions to the pane borrowed by the Agents view', () => {
      // Given: the Agents view shows a borrowed pane that is not the workspace's active pane.
      setActivePane('pane-active');
      const active = registerFind('pane-active');
      const borrowed = registerFind('pane-agent');
      borrowPane('pane-agent');
      useUiStore.setState({ activeView: 'agents' });
      render(<TestBridge />);

      // When: find fires.
      emit('terminal.find');

      // Then: the borrowed pane is searched.
      expect(borrowed.open).toHaveBeenCalledOnce();
      expect(active.open).not.toHaveBeenCalled();
    });

    it('does nothing in the Agents view when no terminal is borrowed', () => {
      // Given: the Agents view without a borrowed terminal.
      setActivePane('pane-active');
      const active = registerFind('pane-active');
      useUiStore.setState({ activeView: 'agents' });
      render(<TestBridge />);

      // When: find fires.
      emit('terminal.find');

      // Then: no pane is searched.
      expect(active.open).not.toHaveBeenCalled();
    });

    it.each<[string, Partial<ReturnType<typeof useUiStore.getState>>]>([
      ['the Settings view is active', { activeView: 'settings' }],
      ['a picker is open', { tabSearchOpen: true }],
    ])('does nothing while %s', (_name, uiState) => {
      // Given: an active pane behind the Settings view or a picker.
      setActivePane('pane-active');
      const active = registerFind('pane-active');
      useUiStore.setState(uiState);
      render(<TestBridge />);

      // When: each find action fires.
      emit('terminal.find');
      emit('terminal.findNext');
      emit('terminal.findPrevious');

      // Then: the pane is not searched.
      expect(active.open).not.toHaveBeenCalled();
      expect(active.next).not.toHaveBeenCalled();
      expect(active.previous).not.toHaveBeenCalled();
    });
  });

  it('unsubscribes from window.api.shortcuts.onInvoke on unmount', () => {
    // Given: the bridge has been mounted.
    const view = render(<TestBridge />);

    // When: the host component unmounts.
    view.unmount();

    // Then: the cleanup returned by onInvoke runs.
    expect(unsubscribe).toHaveBeenCalledOnce();
  });
});
