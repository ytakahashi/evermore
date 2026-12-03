import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vite-plus/test';
import type { PaneRuntimeInfo, Workspace } from '../../../../shared/types';
import { useUiStore } from '../../stores/uiStore';
import { usePaneInfoStore } from '../../stores/paneInfoStore';
import { useWorkspaceStore, type WorkspaceStoreState } from '../../stores/workspaceStore';
import { terminalHostRegistry } from '../../terminal-host/terminalHostRegistry';
import { createTabSearchEntries, filterTabSearchEntries, type TabSearchEntry } from './tabSearch';
import {
  paneSearchRegistry,
  type PaneSearchSource,
} from '../../terminal-search/paneSearchRegistry';
import type { TerminalFindController, TerminalFindOpenRequest } from '../terminal/terminal-find';
import { TabSearchPalette } from './TabSearchPalette';

function createWorkspace(
  id: string,
  name: string,
  tabs: Array<{ id: string; name: string }>,
  activeTabId: string,
): Workspace {
  return {
    id,
    name,
    kind: 'project',
    isOpen: true,
    rootPath: `/tmp/${id}`,
    tabs: tabs.map((tab) => ({
      id: tab.id,
      name: tab.name,
      isCustomName: true,
      layout: { type: 'leaf', paneId: `pane-${tab.id}` },
      activePaneId: `pane-${tab.id}`,
    })),
    panes: tabs.map((tab) => ({ id: `pane-${tab.id}`, cwd: `/tmp/${id}` })),
    activeTabId,
    createdAt: 1,
    updatedAt: 1,
  };
}

function createRuntimeInfo(ptyId: string, foregroundCommand: string): PaneRuntimeInfo {
  return {
    ptyId,
    processActivity: 'running',
    foregroundCommand,
    foregroundSession: { kind: 'other' },
    integration: {
      shell: false,
      protocols: [],
      lastSequenceAt: 1,
      stale: false,
    },
    observedAt: 1,
  };
}

describe('TabSearchPalette search helpers', () => {
  it('disambiguates workspace labels before filtering by tab name', () => {
    // Given: two same-named workspaces whose tabs match different queries.
    const entries = [
      {
        ...createWorkspace('a', 'api', [{ id: 'ta', name: 'Server' }], 'ta'),
        rootPath: '/foo/api',
      },
      {
        ...createWorkspace('b', 'api', [{ id: 'tb', name: 'Client' }], 'tb'),
        rootPath: '/bar/api',
      },
    ];
    // When: tab entries are created and narrowed to a single result.
    const matches = filterTabSearchEntries(createTabSearchEntries(entries, 'a'), 'Server');
    // Then: the result retains the same label as the other navigation surfaces.
    expect(matches).toHaveLength(1);
    expect(matches[0].workspaceName).toBe('api — foo');
  });

  it('excludes closed workspace tabs until the project is reopened', () => {
    // Given: an open workspace and a closed project with a saved tab.
    const open = createWorkspace('open', 'Open', [{ id: 'open-tab', name: 'Shell' }], 'open-tab');
    const closed = {
      ...createWorkspace('closed', 'Closed', [{ id: 'closed-tab', name: 'Server' }], 'closed-tab'),
      isOpen: false,
    };

    // When: tabs are collected before and after reopening the project.
    const before = createTabSearchEntries([open, closed], open.id);
    const after = createTabSearchEntries([open, { ...closed, isOpen: true }], open.id);

    // Then: only tabs whose terminals can be displayed are selectable.
    expect(before.map((entry) => entry.tabId)).toEqual(['open-tab']);
    expect(after.map((entry) => entry.tabId)).toEqual(['open-tab', 'closed-tab']);
  });

  it('creates entries for every tab across all workspaces with pane titles', () => {
    // Given: two loaded workspaces with one active tab in the second workspace.
    const workspaces = [
      createWorkspace('workspace-1', 'Backend', [{ id: 'tab-1', name: 'API Server' }], 'tab-1'),
      createWorkspace('workspace-2', 'Frontend', [{ id: 'tab-2', name: 'Client' }], 'tab-2'),
    ];

    // When: the tab search entries are flattened.
    const entries = createTabSearchEntries(workspaces, 'workspace-2');

    // Then: every tab is represented with workspace metadata and active-tab state.
    expect(entries).toEqual([
      {
        workspaceId: 'workspace-1',
        workspaceName: 'Backend',
        tabId: 'tab-1',
        tabName: 'API Server',
        paneTitles: ['workspace-1'],
        isActive: false,
      },
      {
        workspaceId: 'workspace-2',
        workspaceName: 'Frontend',
        tabId: 'tab-2',
        tabName: 'Client',
        paneTitles: ['workspace-2'],
        isActive: true,
      },
    ]);
  });

  it('orders pane titles by tab layout and prefers foreground commands for running panes', () => {
    // Given: a split tab whose second pane has live runtime info.
    const workspaces: Workspace[] = [
      {
        id: 'workspace-1',
        name: 'Backend',
        kind: 'project',
        isOpen: true,
        rootPath: '/Users/tester/project',
        tabs: [
          {
            id: 'tab-1',
            name: 'API Server',
            isCustomName: true,
            layout: {
              type: 'split',
              direction: 'vertical',
              ratio: 0.5,
              children: [
                { type: 'leaf', paneId: 'pane-1' },
                { type: 'leaf', paneId: 'pane-2' },
              ],
            },
            activePaneId: 'pane-1',
          },
        ],
        panes: [
          { id: 'pane-1', cwd: '/Users/tester/project/server' },
          { id: 'pane-2', cwd: '/Users/tester/project/worker', ptyId: 'pty-2' },
        ],
        activeTabId: 'tab-1',
        createdAt: 1,
        updatedAt: 1,
      },
    ];

    // When: the tab search entries are flattened with runtime info.
    const entries = createTabSearchEntries(workspaces, 'workspace-1', {
      'pty-2': createRuntimeInfo('pty-2', 'pnpm dev'),
    });

    // Then: titles reflect the pane layout order and use the live command for the running pane.
    expect(entries[0]?.paneTitles).toEqual(['server', 'pnpm dev']);
  });

  it('filters by tab name only and ignores workspace names', () => {
    // Given: a workspace name that matches the query but a tab name that does not.
    const entries: TabSearchEntry[] = [
      {
        workspaceId: 'workspace-1',
        workspaceName: 'Backend API',
        tabId: 'tab-1',
        tabName: 'Shell',
        paneTitles: ['project'],
        isActive: false,
      },
    ];

    // When: entries are filtered by a string that appears only in the workspace name.
    const filtered = filterTabSearchEntries(entries, 'api');

    // Then: no result is returned because the first iteration searches tab names only.
    expect(filtered).toEqual([]);
  });

  it('ranks exact and prefix tab-name matches before later substring matches', () => {
    // Given: tabs that all contain the same query at different positions.
    const entries: TabSearchEntry[] = [
      {
        workspaceId: 'workspace-1',
        workspaceName: 'Backend',
        tabId: 'tab-1',
        tabName: 'Staging API',
        paneTitles: ['project'],
        isActive: false,
      },
      {
        workspaceId: 'workspace-1',
        workspaceName: 'Backend',
        tabId: 'tab-2',
        tabName: 'api',
        paneTitles: ['project'],
        isActive: false,
      },
      {
        workspaceId: 'workspace-1',
        workspaceName: 'Backend',
        tabId: 'tab-3',
        tabName: 'API Server',
        paneTitles: ['project'],
        isActive: false,
      },
    ];

    // When: entries are filtered by tab name.
    const filtered = filterTabSearchEntries(entries, 'api');

    // Then: exact match, prefix match, and substring match order is stable.
    expect(filtered.map((entry) => entry.tabId)).toEqual(['tab-2', 'tab-3', 'tab-1']);
  });
});

describe('TabSearchPalette', () => {
  let previousSelectWorkspaceTab: WorkspaceStoreState['selectWorkspaceTab'];
  let previousSetActivePane: WorkspaceStoreState['setActivePane'];
  let selectWorkspaceTab: ReturnType<typeof vi.fn<WorkspaceStoreState['selectWorkspaceTab']>>;

  const unregisterSources: Array<() => void> = [];

  beforeEach(() => {
    previousSelectWorkspaceTab = useWorkspaceStore.getState().selectWorkspaceTab;
    previousSetActivePane = useWorkspaceStore.getState().setActivePane;
    selectWorkspaceTab = vi.fn<WorkspaceStoreState['selectWorkspaceTab']>();
    useWorkspaceStore.setState({
      activeWorkspaceId: 'workspace-1',
      selectWorkspaceTab,
      workspaces: [
        createWorkspace(
          'workspace-1',
          'Backend',
          [
            { id: 'tab-1', name: 'API Server' },
            { id: 'tab-2', name: 'Worker Queue' },
          ],
          'tab-1',
        ),
        createWorkspace(
          'workspace-2',
          'Frontend API',
          [{ id: 'tab-3', name: 'Client Shell' }],
          'tab-3',
        ),
      ],
    });
    usePaneInfoStore.setState({ infosByPtyId: {} });
    useUiStore.setState({ activeView: 'settings', tabSearchOpen: true });
  });

  afterEach(() => {
    unregisterSources.splice(0).forEach((unregister) => unregister());
    vi.useRealTimers();
    vi.restoreAllMocks();
    useWorkspaceStore.setState({
      activeWorkspaceId: null,
      selectWorkspaceTab: previousSelectWorkspaceTab,
      setActivePane: previousSetActivePane,
      workspaces: [],
    });
    usePaneInfoStore.setState({ infosByPtyId: {} });
    useUiStore.setState({ activeView: 'workspace', tabSearchOpen: false, fullscreenPaneId: null });
  });

  it('renders all workspace tabs and filters by tab name', () => {
    // Given: the palette is open with tabs from multiple workspaces.
    render(<TabSearchPalette />);

    // When: the user searches for a tab-name fragment.
    fireEvent.change(screen.getByRole('combobox', { name: 'Search tabs, commands, and output' }), {
      target: { value: 'api' },
    });

    // Then: matching tab names stay visible, while workspace-name-only matches are excluded.
    expect(screen.getByText('API Server')).toBeInTheDocument();
    expect(screen.queryByText('Client Shell')).not.toBeInTheDocument();
    expect(screen.queryByText('Worker Queue')).not.toBeInTheDocument();
  });

  it('selects the highlighted tab with Enter and returns to the workspace view', () => {
    // Given: the palette is open and all tabs are listed in workspace order.
    render(<TabSearchPalette />);
    const input = screen.getByRole('combobox', { name: 'Search tabs, commands, and output' });

    // When: the user moves to the second result and confirms it.
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });

    // Then: the selected tab is requested, the palette closes, and the workspace view is visible.
    expect(selectWorkspaceTab).toHaveBeenCalledWith('workspace-1', 'tab-2');
    expect(useUiStore.getState().tabSearchOpen).toBe(false);
    expect(useUiStore.getState().activeView).toBe('workspace');
  });

  it('shows pane titles next to the workspace name', () => {
    // Given: the palette is open with one pane per tab.
    render(<TabSearchPalette />);

    // When / Then: each result includes the workspace name followed by the pane-title summary.
    expect(screen.getAllByText('(workspace-1)')).toHaveLength(2);
    expect(screen.getByText('(workspace-2)')).toBeInTheDocument();
  });

  it('selects a clicked tab from another workspace', () => {
    // Given: the palette shows tabs from every workspace.
    render(<TabSearchPalette />);

    // When: the user clicks a tab that belongs to another workspace.
    fireEvent.click(screen.getByRole('option', { name: /Client Shell/ }));

    // Then: the cross-workspace tab selection request carries both ids.
    expect(selectWorkspaceTab).toHaveBeenCalledWith('workspace-2', 'tab-3');
    expect(useUiStore.getState().tabSearchOpen).toBe(false);
  });

  it('closes without selecting when Escape is pressed', () => {
    // Given: the palette is open.
    render(<TabSearchPalette />);

    // When: the user cancels with Escape.
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Search tabs, commands, and output' }), {
      key: 'Escape',
    });

    // Then: no tab is selected and the palette closes.
    expect(selectWorkspaceTab).not.toHaveBeenCalled();
    expect(useUiStore.getState().tabSearchOpen).toBe(false);
  });
  it('takes one snapshot starting at two characters and debounces only scrollback', () => {
    // Given: a live pane and a registered source in a closed workspace.
    vi.useFakeTimers();
    const live = registerSearchSource('pane-tab-3');
    const closed = registerSearchSource('pane-closed-tab');
    useWorkspaceStore.setState((state) => ({
      workspaces: [
        ...state.workspaces,
        {
          ...createWorkspace('closed', 'Closed', [{ id: 'closed-tab', name: 'API' }], 'closed-tab'),
          isOpen: false,
        },
      ],
    }));
    render(<TabSearchPalette />);
    const input = screen.getByRole('combobox');

    // When: a short query is followed by a matching one and then replaced before the timer.
    fireEvent.change(input, { target: { value: 'a' } });
    expect(live.readLogicalLines).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'ap' } });
    expect(screen.getByRole('option', { name: /API Server/ })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Commands' })).not.toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(80);
    });
    fireEvent.change(input, { target: { value: 'api' } });
    act(() => {
      vi.advanceTimersByTime(20);
    });
    expect(screen.queryByRole('group', { name: 'Output' })).not.toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(80);
    });

    // Then: the pane is read once, the closed workspace is skipped, and the latest query wins.
    expect(live.readLogicalLines).toHaveBeenCalledTimes(1);
    expect(live.getCommands).toHaveBeenCalledTimes(1);
    expect(closed.readLogicalLines).not.toHaveBeenCalled();
    expect(screen.getAllByRole('group').map((group) => group.textContent)).toEqual([
      expect.stringMatching(/^Tabs/),
      expect.stringMatching(/^Commands/),
      expect.stringMatching(/^Output/),
    ]);
    expect(screen.getByText('2 matches')).toBeInTheDocument();

    // When: Enter is pressed while a different query is still debouncing.
    fireEvent.change(input, { target: { value: 'unmatched' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    // Then: the old scrollback results cannot be selected.
    expect(selectWorkspaceTab).not.toHaveBeenCalled();
    expect(useUiStore.getState().tabSearchOpen).toBe(true);

    // When: a new picker session starts.
    fireEvent.keyDown(input, { key: 'Escape' });
    act(() => useUiStore.getState().openTabSearch());
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'api' } });

    // Then: the new session takes a fresh snapshot.
    expect(live.readLogicalLines).toHaveBeenCalledTimes(2);
  });

  it.each(['command', 'output'] as const)(
    'navigates across sections and reveals the selected %s after switching panes',
    (kind) => {
      // Given: a tab match and both scrollback matches in an inactive workspace.
      vi.useFakeTimers();
      const source = registerSearchSource('pane-tab-3');
      const fit = registerTerminalHost('pane-tab-3');
      selectWorkspaceTab.mockImplementation((workspaceId) => {
        useWorkspaceStore.setState({ activeWorkspaceId: workspaceId });
      });
      const setActivePane = vi.fn(previousSetActivePane);
      useWorkspaceStore.setState({ setActivePane });
      const focusRequest = useUiStore.getState().terminalFocusRequest;
      render(<TabSearchPalette />);
      const input = screen.getByRole('combobox');
      fireEvent.change(input, { target: { value: ' API ' } });
      act(() => {
        vi.advanceTimersByTime(100);
      });

      // When: arrows move through the groups in one list and the selected row is confirmed.
      fireEvent.keyDown(input, { key: 'ArrowUp' });
      expect(screen.getByRole('option', { selected: true })).toHaveTextContent('2 matches');
      if (kind === 'command') {
        fireEvent.keyDown(input, { key: 'ArrowUp' });
        expect(screen.getByRole('option', { selected: true })).toHaveTextContent('echo API');
      }
      fireEvent.keyDown(input, { key: 'Enter' });

      // Then: navigation and palette dismissal are immediate.
      expect(selectWorkspaceTab).toHaveBeenCalledWith('workspace-2', 'tab-3');
      expect(setActivePane).toHaveBeenCalledWith('pane-tab-3');
      expect(useUiStore.getState()).toMatchObject({
        activeView: 'workspace',
        tabSearchOpen: false,
        terminalFocusRequest: focusRequest + 1,
      });
      expect(source.selectCommand).not.toHaveBeenCalled();
      expect(source.openFind).not.toHaveBeenCalled();
      expect(fit).not.toHaveBeenCalled();

      // When: the revealed pane gets its first frame.
      act(() => {
        vi.advanceTimersToNextFrame();
      });

      // Then: xterm has fitted, and the jump waits for the viewport bounds to update.
      expect(fit).toHaveBeenCalledOnce();
      expect(source.selectCommand).not.toHaveBeenCalled();
      expect(source.openFind).not.toHaveBeenCalled();
      act(() => {
        vi.advanceTimersToNextFrame();
      });
      if (kind === 'command') {
        expect(source.selectCommand).toHaveBeenCalledWith('command-api');
        expect(source.openFind).not.toHaveBeenCalled();
      } else {
        expect(source.openFind).toHaveBeenCalledWith({
          query: 'API',
          fromEnd: true,
          resetOptions: true,
        });
        expect(source.selectCommand).not.toHaveBeenCalled();
      }
    },
  );

  it('clears fullscreen before activating another pane in the same tab', () => {
    // Given: a split tab with its left pane fullscreen and a command in the right pane.
    const workspace = createWorkspace(
      'workspace-1',
      'Backend',
      [{ id: 'tab-1', name: 'Split' }],
      'tab-1',
    );
    workspace.tabs[0]!.layout = {
      type: 'split',
      direction: 'vertical',
      ratio: 0.5,
      children: [
        { type: 'leaf', paneId: 'pane-tab-1' },
        { type: 'leaf', paneId: 'pane-right' },
      ],
    };
    workspace.panes.push({ id: 'pane-right', cwd: '/tmp/right' });
    const setActivePane = vi.fn(() => {
      expect(useUiStore.getState().fullscreenPaneId).toBeNull();
    });
    useWorkspaceStore.setState({ workspaces: [workspace], setActivePane });
    useUiStore.setState({ activeView: 'workspace', fullscreenPaneId: 'pane-tab-1' });
    registerSearchSource('pane-right');
    vi.useFakeTimers();
    render(<TabSearchPalette />);

    // When: the right pane's command is selected.
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'api' } });
    act(() => {
      vi.advanceTimersByTime(100);
    });
    fireEvent.click(screen.getByRole('option', { name: /echo API/ }));

    // Then: the destination is visible before the active-pane update requests focus.
    expect(setActivePane).toHaveBeenCalledWith('pane-right');
    expect(useUiStore.getState().fullscreenPaneId).toBeNull();
  });

  function registerTerminalHost(paneId: string): Mock<() => void> {
    const fit = vi.fn<() => void>();
    unregisterSources.push(
      terminalHostRegistry.register(paneId, {
        element: document.createElement('div'),
        home: document.createElement('div'),
        fit,
        focus: vi.fn(),
      }),
    );
    return fit;
  }

  function registerSearchSource(paneId: string): {
    readLogicalLines: Mock<PaneSearchSource['readLogicalLines']>;
    getCommands: Mock<PaneSearchSource['getCommands']>;
    selectCommand: Mock<PaneSearchSource['selectCommand']>;
    openFind: Mock<(request?: TerminalFindOpenRequest) => void>;
  } {
    const openFind = vi.fn<(request?: TerminalFindOpenRequest) => void>();
    const source = {
      isNormalBufferActive: () => true,
      find: { open: openFind } as unknown as TerminalFindController,
      readLogicalLines: vi.fn<PaneSearchSource['readLogicalLines']>(() => [
        { startLine: 1, text: 'API result: api' },
      ]),
      getCommands: vi.fn<PaneSearchSource['getCommands']>(() => [
        {
          id: 'command-api',
          command: 'echo API',
          completedAt: Date.now(),
          exitCode: 0,
          promptRange: { startLine: 0, endLine: 1 },
        },
      ]),
      selectCommand: vi.fn<PaneSearchSource['selectCommand']>(() => false),
    };
    unregisterSources.push(paneSearchRegistry.register(paneId, source));
    return { ...source, openFind };
  }
});
