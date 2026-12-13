import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import type { PaneRuntimeInfo, Workspace } from '../../../../shared/types';
import { MAX_WORKSPACE_TABS } from '../../../../shared/workspace-constants';
import { usePaneInfoStore } from '../../stores/paneInfoStore';
import { useTabDragStore } from '../../stores/tabDragStore';
import { useUiStore } from '../../stores/uiStore';
import { useWorkspaceStore } from '../../stores/workspaceStore';
import { WorkspacesView } from './WorkspacesView';

/**
 * Minimal DataTransfer stand-in. jsdom does not implement DataTransfer, so the tab drag handlers —
 * which only call setData and read `types` — are exercised against this shared instance passed
 * through dragstart and drop (mirroring how a real drag reuses one DataTransfer).
 */
function createDataTransfer(): DataTransfer {
  const data = new Map<string, string>();
  return {
    setData(type: string, value: string): void {
      data.set(type, value);
    },
    getData(type: string): string {
      return data.get(type) ?? '';
    },
    get types(): string[] {
      return Array.from(data.keys());
    },
    dropEffect: 'none',
    effectAllowed: 'all',
  } as unknown as DataTransfer;
}

/*
 * Drag coordinate limitation in these tests:
 * jsdom's synthetic DragEvent does not carry `clientX` / `clientY`, so the values passed to
 * `fireEvent.dragOver` / `fireEvent.drop` never reach `resolveDropEdge` — it reads `undefined`.
 * Combined with jsdom's zero-sized `getBoundingClientRect`, the midpoint comparison always resolves
 * to the `'after'` edge regardless of the coordinates supplied below. The DnD tests are therefore
 * written to assert `'after'`-edge outcomes only; the `'before'` edge cannot be exercised here and
 * is covered instead by the pure `resolveDropEdge` / `toInsertIndex` / `toReorderIndex` unit tests
 * in `common/dropEdge.test.ts` and `common/tabDnd.test.ts`. To distinguish a positional insert
 * from an append, drop onto a non-last tab so the resolved `'after'` index still lands mid-list. The
 * workspace drag tests dispatch their own events with `clientY` instead (see that describe block).
 */

const workspace1: Workspace = {
  id: 'workspace-1',
  name: 'Default',
  kind: 'home',
  isOpen: true,
  rootPath: '/Users/tester',
  tabs: [
    {
      id: 'workspace-1-tab-1',
      name: 'zsh',
      isCustomName: false,
      layout: {
        type: 'leaf',
        paneId: 'workspace-1-pane-1',
      },
      activePaneId: 'workspace-1-pane-1',
    },
  ],
  panes: [
    {
      id: 'workspace-1-pane-1',
      cwd: '/Users/tester',
    },
  ],
  activeTabId: 'workspace-1-tab-1',
  createdAt: 1,
  updatedAt: 1,
};

const workspace2: Workspace = {
  id: 'workspace-2',
  name: 'Project',
  kind: 'project',
  isOpen: true,
  rootPath: '/Users/tester/project',
  tabs: [
    {
      id: 'workspace-2-tab-1',
      name: 'server',
      isCustomName: false,
      layout: {
        type: 'split',
        direction: 'vertical',
        ratio: 0.5,
        children: [
          {
            type: 'leaf',
            paneId: 'workspace-2-pane-1',
          },
          {
            type: 'leaf',
            paneId: 'workspace-2-pane-2',
          },
        ],
      },
      activePaneId: 'workspace-2-pane-2',
    },
    {
      id: 'workspace-2-tab-2',
      name: 'logs',
      isCustomName: false,
      layout: {
        type: 'leaf',
        paneId: 'workspace-2-pane-3',
      },
      activePaneId: 'workspace-2-pane-3',
    },
  ],
  panes: [
    {
      id: 'workspace-2-pane-1',
      cwd: '/Users/tester/project',
      ptyId: 'pty-server',
    },
    {
      id: 'workspace-2-pane-2',
      cwd: '/Users/tester/project',
    },
    {
      id: 'workspace-2-pane-3',
      cwd: '/Users/tester/project/logs',
    },
  ],
  activeTabId: 'workspace-2-tab-1',
  createdAt: 1,
  updatedAt: 1,
};

const newWorkspace: Workspace = {
  id: 'workspace-new',
  name: 'New',
  kind: 'project',
  isOpen: true,
  rootPath: '/Users/tester/new',
  tabs: [
    {
      id: 'workspace-new-tab-1',
      name: 'zsh',
      isCustomName: false,
      layout: {
        type: 'leaf',
        paneId: 'workspace-new-pane-1',
      },
      activePaneId: 'workspace-new-pane-1',
    },
  ],
  panes: [
    {
      id: 'workspace-new-pane-1',
      cwd: '/Users/tester/new',
    },
  ],
  activeTabId: 'workspace-new-tab-1',
  createdAt: 2,
  updatedAt: 2,
};

describe('WorkspacesView', () => {
  let confirmCloseTab: ReturnType<typeof vi.fn<() => Promise<boolean>>>;
  let workspaceCreate: ReturnType<typeof vi.fn<() => Promise<Workspace>>>;
  let workspaceDelete: ReturnType<typeof vi.fn<() => Promise<void>>>;
  let workspaceUpdate: ReturnType<typeof vi.fn<() => Promise<void>>>;

  beforeEach(() => {
    vi.useFakeTimers();
    confirmCloseTab = vi.fn(() => Promise.resolve(false));
    workspaceCreate = vi.fn(() => Promise.resolve(newWorkspace));
    workspaceDelete = vi.fn(() => Promise.resolve());
    workspaceUpdate = vi.fn(() => Promise.resolve());
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        window: { confirmCloseTab },
        workspace: {
          create: workspaceCreate,
          delete: workspaceDelete,
          update: workspaceUpdate,
          move: vi.fn(() => Promise.resolve()),
          setActiveWorkspaceId: vi.fn(() => Promise.resolve()),
        },
      } as unknown as Window['api'],
    });
    useWorkspaceStore.setState({
      workspaces: [workspace1, workspace2],
      activeWorkspaceId: workspace1.id,
      isLoading: false,
      error: null,
    });
    usePaneInfoStore.setState({ infosByPtyId: {}, isLoading: false, error: null });
  });

  afterEach(() => {
    useWorkspaceStore.setState({
      workspaces: [],
      activeWorkspaceId: null,
      isLoading: false,
      error: null,
    });
    usePaneInfoStore.setState({ infosByPtyId: {}, isLoading: false, error: null });
    useTabDragStore.getState().end();
    Reflect.deleteProperty(window, 'api');
    vi.useRealTimers();
  });

  it('moves visible projects through the context menu, skipping closed records and preserving selection', () => {
    // Given: home stored between projects, plus a closed record before the next visible project.
    const closed = { ...newWorkspace, id: 'closed', name: 'Closed', isOpen: false };
    useWorkspaceStore.setState({
      workspaces: [workspace2, workspace1, closed, newWorkspace],
      activeWorkspaceId: workspace2.id,
    });
    render(<WorkspacesView />);
    // When: the first visible project moves down.
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Project' }));
    expect(screen.getByRole('menuitem', { name: 'Move up' })).toBeDisabled();
    expect(screen.getByRole('menuitem', { name: 'Move down' })).not.toBeDisabled();
    const menu = within(screen.getByRole('menu'));
    expect(Array.from(screen.getByRole('menu').children)).toEqual([
      menu.getByRole('menuitem', { name: 'Move up' }),
      menu.getByRole('menuitem', { name: 'Move down' }),
      menu.getByRole('separator'),
      menu.getByRole('menuitem', { name: 'Delete Workspace…' }),
    ]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move down' }));
    // Then: the next visible project is the anchor and selection stays unchanged.
    expect(useWorkspaceStore.getState().workspaces.map((entry) => entry.id)).toEqual([
      workspace1.id,
      'closed',
      newWorkspace.id,
      workspace2.id,
    ]);
    expect(window.api.workspace.move).toHaveBeenCalledExactlyOnceWith({
      workspaceId: workspace2.id,
      targetWorkspaceId: newWorkspace.id,
      edge: 'after',
    });
    expect(useWorkspaceStore.getState().activeWorkspaceId).toBe(workspace2.id);
    expect(screen.getByRole('button', { name: 'Project' })).toHaveAttribute('aria-current', 'page');
    // When: the same project moves back up from the last visible position.
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Project' }));
    expect(screen.getByRole('menuitem', { name: 'Move down' })).toBeDisabled();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move up' }));
    // Then: reverse movement uses the visible predecessor and preserves home pinning.
    expect(window.api.workspace.move).toHaveBeenLastCalledWith({
      workspaceId: workspace2.id,
      targetWorkspaceId: newWorkspace.id,
      edge: 'before',
    });
    expect(useWorkspaceStore.getState().workspaces.map((entry) => entry.id)).toEqual([
      workspace1.id,
      'closed',
      workspace2.id,
      newWorkspace.id,
    ]);
  });

  it('disables both move actions for a lone visible project and omits them for home', () => {
    // Given: only one project is visible.
    render(<WorkspacesView />);
    // When / Then: the project has no neighboring destination.
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Project' }));
    expect(screen.getByRole('menuitem', { name: 'Move up' })).toBeDisabled();
    expect(screen.getByRole('menuitem', { name: 'Move down' })).toBeDisabled();
    // When / Then: home retains only its disabled deletion action.
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Default' }));
    expect(screen.queryByRole('menuitem', { name: 'Move up' })).not.toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Move down' })).not.toBeInTheDocument();
    expect(within(screen.getByRole('menu')).queryByRole('separator')).not.toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Delete Workspace…' })).toBeDisabled();
  });

  it('refreshes movement availability and anchors when neighboring projects change while the menu is open', () => {
    // Given: a move-down menu with another open project.
    useWorkspaceStore.setState({ workspaces: [workspace1, workspace2, newWorkspace] });
    render(<WorkspacesView />);
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Project' }));
    expect(screen.getByRole('menuitem', { name: 'Move down' })).not.toBeDisabled();
    // When: the neighboring project closes before selection.
    act(() => {
      useWorkspaceStore.setState({
        workspaces: [workspace1, workspace2, { ...newWorkspace, isOpen: false }],
      });
    });
    // Then: the rendered menu disables movement relative to an invisible project.
    expect(screen.getByRole('menuitem', { name: 'Move down' })).toBeDisabled();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move down' }));
    expect(window.api.workspace.move).not.toHaveBeenCalled();

    // When: the neighbor reopens before this project while the same menu remains open.
    act(() => {
      useWorkspaceStore.setState({ workspaces: [workspace1, newWorkspace, workspace2] });
    });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move up' }));

    // Then: the refreshed menu action uses the current predecessor as its anchor.
    expect(window.api.workspace.move).toHaveBeenCalledExactlyOnceWith({
      workspaceId: workspace2.id,
      targetWorkspaceId: newWorkspace.id,
      edge: 'before',
    });
    expect(useWorkspaceStore.getState().workspaces.map((workspace) => workspace.id)).toEqual([
      workspace1.id,
      workspace2.id,
      newWorkspace.id,
    ]);
  });

  it('renders workspace tabs with pane counts, pane details, and active state', () => {
    // Given: multiple workspaces and tabs are loaded.

    // When: the workspace sidebar renders.
    render(<WorkspacesView />);

    // Then: each workspace tab is listed with a leaf-pane count and pane cwd details.
    expect(screen.getByRole('button', { name: 'Default' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: 'zsh (1 pane)' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('button', { name: 'server (2 panes)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'logs (1 pane)' })).toBeInTheDocument();
    expect(screen.getByText('/Users/tester')).toBeInTheDocument();
    expect(screen.getAllByText('.../tester/project')).toHaveLength(2);
    expect(screen.getByText('.../project/logs')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /tester \/Users\/tester/ })).toHaveAttribute(
      'aria-current',
      'true',
    );
    expect(screen.getByText('.../project/logs')).toHaveAttribute(
      'title',
      '/Users/tester/project/logs',
    );
  });

  it('hides closed projects and their tabs', () => {
    // Given: home is open and a project retains a closed layout.
    useWorkspaceStore.setState({ workspaces: [workspace1, { ...workspace2, isOpen: false }] });

    // When: the sidebar is rendered.
    render(<WorkspacesView />);

    // Then: only the open workspace and its tabs are navigable.
    expect(screen.getByRole('button', { name: 'Default' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Project' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'server (2 panes)' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'logs (1 pane)' })).not.toBeInTheDocument();
  });

  it('shows a project and its tabs again once it is reopened', () => {
    // Given: the sidebar is rendered while a project is closed.
    useWorkspaceStore.setState({ workspaces: [workspace1, { ...workspace2, isOpen: false }] });
    render(<WorkspacesView />);

    // When: Open Project restores the project's open state.
    act(() => useWorkspaceStore.setState({ workspaces: [workspace1, workspace2] }));

    // Then: its existing workspace and tab controls become available again.
    expect(screen.getByRole('button', { name: 'Project' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'server (2 panes)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'logs (1 pane)' })).toBeInTheDocument();
  });

  it('does not offer closed projects as tab move destinations', () => {
    // Given: two open workspaces and one closed project.
    useWorkspaceStore.setState({
      workspaces: [workspace1, workspace2, { ...newWorkspace, isOpen: false }],
    });
    render(<WorkspacesView />);

    // When: a tab's context menu offers workspace destinations.
    fireEvent.contextMenu(screen.getByRole('button', { name: 'server (2 panes)' }));

    // Then: moving a tab cannot activate a project whose terminals are unmounted.
    expect(screen.getByRole('menuitem', { name: 'Default' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'New' })).not.toBeInTheDocument();
  });

  it('shows running pane info when runtime state is available', () => {
    // Given: one pane has a PTY runtime info snapshot.
    usePaneInfoStore.setState({
      infosByPtyId: {
        'pty-server': {
          ptyId: 'pty-server',
          processActivity: 'running',
          foregroundCommand: 'pnpm run dev',
          foregroundSession: { kind: 'other' },
          integration: {
            shell: false,
            protocols: [],
            lastSequenceAt: 0,
            stale: false,
          },
          observedAt: 1000,
        },
      },
      isLoading: false,
      error: null,
    });

    // When: the workspace sidebar renders.
    render(<WorkspacesView />);

    // Then: the running command appears once as the summary label (cwd remains in the detail row).
    expect(screen.getByText('pnpm run dev')).toBeInTheDocument();
    expect(screen.getByLabelText('running')).toBeInTheDocument();
    expect(screen.queryByLabelText('ssh session')).not.toBeInTheDocument();
  });

  it('shows a zap leading icon and the unchanged running dot for active ssh panes', () => {
    // Given: the active pane has a PTY runtime info snapshot classified as an SSH session.
    useWorkspaceStore.setState({
      workspaces: [
        workspace1,
        {
          ...workspace2,
          tabs: workspace2.tabs.map((tab) =>
            tab.id === 'workspace-2-tab-1' ? { ...tab, activePaneId: 'workspace-2-pane-1' } : tab,
          ),
        },
      ],
      activeWorkspaceId: workspace2.id,
    });
    usePaneInfoStore.setState({
      infosByPtyId: {
        'pty-server': {
          ptyId: 'pty-server',
          processActivity: 'running',
          foregroundCommand: 'ssh dev',
          foregroundSession: { kind: 'ssh' },
          integration: {
            shell: false,
            protocols: [],
            lastSequenceAt: 0,
            stale: false,
          },
          observedAt: 1000,
        },
      },
      isLoading: false,
      error: null,
    });

    // When: the workspace sidebar renders.
    render(<WorkspacesView />);

    // Then: the SSH command appears, the leading icon reflects SSH, and the original running dot
    // remains visible for the same pane.
    expect(screen.getByText('ssh dev')).toBeInTheDocument();
    expect(screen.getByLabelText('ssh session')).toHaveClass('text-yellow-400');
    expect(screen.getByLabelText('ssh session')).toHaveAttribute('title', 'SSH session');
    expect(screen.getByLabelText('running')).toBeInTheDocument();
  });

  it('shows the agent leading icon when an AI agent is detected as the foreground process', () => {
    // Given: a pane has a runtime info snapshot reporting a `claude` agent.
    usePaneInfoStore.setState({
      infosByPtyId: {
        'pty-server': {
          ptyId: 'pty-server',
          processActivity: 'running',
          foregroundCommand: 'claude',
          foregroundSession: { kind: 'other' },
          integration: {
            shell: false,
            protocols: [],
            lastSequenceAt: 0,
            stale: false,
          },
          agent: {
            known: 'claude',
            kind: 'claude',
            status: 'ready',
            source: 'command-line',
            observedAt: 1000,
          },
          observedAt: 1000,
        },
      },
      isLoading: false,
      error: null,
    });

    // When: the workspace sidebar renders.
    render(<WorkspacesView />);

    // Then: the agent icon replaces the terminal / ssh icon, and the running dot is preserved.
    expect(screen.getByLabelText('claude agent')).toBeInTheDocument();
    expect(screen.queryByLabelText('ssh session')).not.toBeInTheDocument();
    expect(screen.getByLabelText('running')).toBeInTheDocument();
  });

  it('shows the agent-aware label with hook detail instead of the raw foreground command', () => {
    // Given: a pane running an agent whose hook reported an activity detail.
    usePaneInfoStore.setState({
      infosByPtyId: {
        'pty-server': {
          ptyId: 'pty-server',
          processActivity: 'running',
          foregroundCommand: 'claude --dangerously-skip-permissions',
          foregroundSession: { kind: 'other' },
          integration: {
            shell: false,
            protocols: [],
            lastSequenceAt: 0,
            stale: false,
          },
          agent: {
            known: 'claude',
            kind: 'claude',
            status: 'running',
            source: 'agent-protocol',
            observedAt: 1000,
            detail: { message: 'Edit: src/App.tsx' },
          },
          observedAt: 1000,
        },
      },
      isLoading: false,
      error: null,
    });

    // When: the workspace sidebar renders.
    render(<WorkspacesView />);

    // Then: the label combines the agent name with the hook detail, exposes it via `title`, and
    // the raw (potentially unstable) foreground command is not shown anywhere.
    const label = screen.getByText('Claude Code — Edit: src/App.tsx');
    expect(label).toBeInTheDocument();
    expect(label).toHaveAttribute('title', 'Claude Code — Edit: src/App.tsx');
    expect(screen.queryByText('claude --dangerously-skip-permissions')).not.toBeInTheDocument();
  });

  it('shows the agent display name only when the agent has no hook detail', () => {
    // Given: a pane detected as an agent via command-line matching only (no hook configured).
    usePaneInfoStore.setState({
      infosByPtyId: {
        'pty-server': {
          ptyId: 'pty-server',
          processActivity: 'running',
          foregroundCommand: 'claude',
          foregroundSession: { kind: 'other' },
          integration: {
            shell: false,
            protocols: [],
            lastSequenceAt: 0,
            stale: false,
          },
          agent: {
            known: 'claude',
            kind: 'claude',
            status: 'ready',
            source: 'command-line',
            observedAt: 1000,
          },
          observedAt: 1000,
        },
      },
      isLoading: false,
      error: null,
    });

    // When: the workspace sidebar renders.
    render(<WorkspacesView />);

    // Then: the label falls back to the agent display name alone.
    expect(screen.getByText('Claude Code')).toBeInTheDocument();
    expect(screen.queryByText('claude')).not.toBeInTheDocument();
  });

  it('shows the submitted prompt on its own row with the full text on hover', () => {
    // Given: a pane whose agent has a prompt recorded for the current session.
    const prompt = 'Reorganize the lint rules so the config stops fighting Prettier';
    usePaneInfoStore.setState({
      infosByPtyId: {
        'pty-server': {
          ptyId: 'pty-server',
          processActivity: 'running',
          foregroundCommand: 'claude',
          foregroundSession: { kind: 'other' },
          integration: {
            shell: false,
            protocols: [],
            lastSequenceAt: 0,
            stale: false,
          },
          agent: {
            known: 'claude',
            kind: 'claude',
            status: 'running',
            source: 'agent-protocol',
            observedAt: 1000,
            detail: { message: 'Edit: eslint.config.mjs' },
          },
          userPrompt: prompt,
          observedAt: 1000,
        },
      },
      isLoading: false,
      error: null,
    });

    // When: the workspace sidebar renders.
    render(<WorkspacesView />);

    // Then: the prompt sits alongside the activity summary rather than replacing it, and the full
    // text is reachable via `title` since the sidebar width truncates most prompts.
    expect(screen.getByText('Claude Code — Edit: eslint.config.mjs')).toBeInTheDocument();
    const promptRow = screen.getByTitle(prompt);
    expect(promptRow).toHaveTextContent(prompt);
  });

  it('keeps a multi-line prompt on a single row', () => {
    // Given: a pane whose prompt was written as a list, so the sanitizer preserved its breaks.
    const prompt = 'Fix three things:\n1. lint fights Prettier\n2. two tests fail';
    usePaneInfoStore.setState({
      infosByPtyId: {
        'pty-server': {
          ptyId: 'pty-server',
          processActivity: 'running',
          foregroundCommand: 'claude',
          foregroundSession: { kind: 'other' },
          integration: {
            shell: false,
            protocols: [],
            lastSequenceAt: 0,
            stale: false,
          },
          agent: {
            known: 'claude',
            kind: 'claude',
            status: 'running',
            source: 'agent-protocol',
            observedAt: 1000,
            detail: { message: 'Edit: eslint.config.mjs' },
          },
          userPrompt: prompt,
          observedAt: 1000,
        },
      },
      isLoading: false,
      error: null,
    });

    // When: the workspace sidebar renders.
    render(<WorkspacesView />);

    // Then: the row stays single-line. `truncate` carries `white-space: nowrap`, which renders the
    // breaks as spaces, so the sidebar keeps its three-row layout no matter how the prompt was
    // written. Only the Agents view opts into showing them, and this is the guard against that
    // opt-in leaking here. The default matcher normalizes whitespace, which would hide a break
    // that did render, so the query keeps the string as written.
    const promptRow = screen.getByTitle(prompt, { normalizer: (value) => value });
    expect(promptRow).toHaveClass('truncate');
    expect(promptRow).not.toHaveClass('whitespace-pre-line');
  });

  it('omits the prompt row when the pane has no recorded prompt', () => {
    // Given: a pane running an agent that has not been given a prompt through a hook.
    usePaneInfoStore.setState({
      infosByPtyId: {
        'pty-server': {
          ptyId: 'pty-server',
          processActivity: 'running',
          foregroundCommand: 'claude',
          foregroundSession: { kind: 'other' },
          integration: {
            shell: false,
            protocols: [],
            lastSequenceAt: 0,
            stale: false,
          },
          agent: {
            known: 'claude',
            kind: 'claude',
            status: 'ready',
            source: 'command-line',
            observedAt: 1000,
          },
          observedAt: 1000,
        },
      },
      isLoading: false,
      error: null,
    });

    // When: the workspace sidebar renders.
    render(<WorkspacesView />);

    // Then: no quote marker is rendered, so the row collapses instead of showing an empty quote.
    expect(screen.queryByText(/❝/)).not.toBeInTheDocument();
  });

  describe('session title', () => {
    function setClaudePaneInfo(overrides: Partial<PaneRuntimeInfo>): void {
      usePaneInfoStore.setState({
        infosByPtyId: {
          'pty-server': {
            ptyId: 'pty-server',
            processActivity: 'running',
            foregroundCommand: 'claude',
            foregroundSession: { kind: 'other' },
            integration: {
              shell: false,
              protocols: [],
              lastSequenceAt: 0,
              stale: false,
            },
            agent: {
              known: 'claude',
              kind: 'claude',
              status: 'ready',
              source: 'agent-protocol',
              observedAt: 1000,
            },
            observedAt: 1000,
            ...overrides,
          },
        },
        isLoading: false,
        error: null,
      });
    }

    it('shows the title between the label and the prompt', () => {
      // Given: a pane whose session has a stored title and a different latest prompt.
      setClaudePaneInfo({ sessionTitle: 'Reorganize lint rules', userPrompt: 'Now run the tests' });

      // When: the workspace sidebar renders.
      render(<WorkspacesView />);

      // Then: the title row is single-line with the full text on hover, and the prompt follows it.
      const label = screen.getByText('Claude Code');
      const titleRow = screen.getByTestId('pane-session-title');
      const promptRow = screen.getByTitle('Now run the tests');
      expect(titleRow).toHaveTextContent('Reorganize lint rules');
      expect(titleRow).toHaveAttribute('title', 'Reorganize lint rules');
      expect(titleRow).toHaveClass('truncate');
      expect(label.compareDocumentPosition(titleRow)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(titleRow.compareDocumentPosition(promptRow)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });

    it('renders no title row element when the pane has no title', () => {
      // Given: a pane with a prompt but no stored title.
      setClaudePaneInfo({ userPrompt: 'Fix the tests' });

      // When: the workspace sidebar renders.
      render(<WorkspacesView />);

      // Then: the row keeps its previous height because no title element is rendered.
      expect(screen.queryByTestId('pane-session-title')).not.toBeInTheDocument();
      expect(screen.getByTitle('Fix the tests')).toHaveTextContent('❝ Fix the tests');
    });

    it('shows only the title when the prompt repeats it', () => {
      // Given: a provisional title copied from the first message of the session.
      setClaudePaneInfo({ sessionTitle: 'Fix the tests', userPrompt: 'Fix the tests' });

      // When: the workspace sidebar renders.
      render(<WorkspacesView />);

      // Then: the text appears once, on the title row.
      expect(screen.getByTestId('pane-session-title')).toHaveTextContent('Fix the tests');
      expect(screen.queryByText(/❝/)).not.toBeInTheDocument();
    });
  });

  it('shows the working dot when the agent reports it is processing a turn', () => {
    // Given: a pane has a runtime info snapshot where the agent status is `running`.
    usePaneInfoStore.setState({
      infosByPtyId: {
        'pty-server': {
          ptyId: 'pty-server',
          processActivity: 'running',
          foregroundCommand: 'claude',
          foregroundSession: { kind: 'other' },
          integration: {
            shell: false,
            protocols: [],
            lastSequenceAt: 0,
            stale: false,
          },
          agent: {
            known: 'claude',
            kind: 'claude',
            status: 'running',
            source: 'agent-protocol',
            observedAt: 1000,
          },
          observedAt: 1000,
        },
      },
      isLoading: false,
      error: null,
    });

    // When: the workspace sidebar renders.
    render(<WorkspacesView />);

    // Then: the working dot replaces the running dot, and the agent icon pulses too.
    const indicator = screen.getByLabelText('working');
    expect(indicator).toHaveClass('bg-accent', 'animate-pulse');
    expect(screen.getByLabelText('claude agent')).toHaveClass('animate-pulse');
    expect(screen.queryByLabelText('running')).not.toBeInTheDocument();
  });

  it('shows the awaiting-input dot when the agent reports it is waiting on the user', () => {
    // Given: a pane has an agent status requesting user input.
    usePaneInfoStore.setState({
      infosByPtyId: {
        'pty-server': {
          ptyId: 'pty-server',
          processActivity: 'running',
          foregroundCommand: 'claude',
          foregroundSession: { kind: 'other' },
          integration: {
            shell: false,
            protocols: [],
            lastSequenceAt: 0,
            stale: false,
          },
          agent: {
            known: 'claude',
            kind: 'claude',
            status: 'awaiting-input',
            source: 'agent-protocol',
            observedAt: 1000,
          },
          observedAt: 1000,
        },
      },
      isLoading: false,
      error: null,
    });

    // When: the workspace sidebar renders.
    render(<WorkspacesView />);

    // Then: the awaiting-input dot and agent icon both ping.
    const indicator = screen.getByLabelText('awaiting input');
    expect(indicator).toHaveClass('bg-danger', 'animate-ping');
    expect(screen.getByLabelText('claude agent')).toHaveClass('animate-ping');
    expect(screen.queryByLabelText('running')).not.toBeInTheDocument();
  });

  it('keeps the ssh icon when an ssh session is the foreground process even if remote args mention an agent', () => {
    // Given: a pane is running ssh locally. The tracker would not set `agent` in this state, so the
    // store snapshot omits it; the test pins the renderer behaviour against that contract.
    usePaneInfoStore.setState({
      infosByPtyId: {
        'pty-server': {
          ptyId: 'pty-server',
          processActivity: 'running',
          foregroundCommand: 'ssh host claude',
          foregroundSession: { kind: 'ssh' },
          integration: {
            shell: false,
            protocols: [],
            lastSequenceAt: 0,
            stale: false,
          },
          observedAt: 1000,
        },
      },
      isLoading: false,
      error: null,
    });

    // When: the workspace sidebar renders.
    render(<WorkspacesView />);

    // Then: the SSH icon is shown and no agent icon leaks through.
    expect(screen.getByLabelText('ssh session')).toBeInTheDocument();
    expect(screen.queryByLabelText(/agent$/i)).not.toBeInTheDocument();
  });

  it('collapses and expands workspace contents without persisting sidebar state', () => {
    // Given: the sidebar is rendered with all workspaces expanded by default.
    render(<WorkspacesView />);
    expect(screen.getByRole('button', { name: 'Collapse Project' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(screen.getByRole('button', { name: 'server (2 panes)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'logs (1 pane)' })).toBeInTheDocument();

    // When: the user collapses the Project workspace from the chevron button.
    fireEvent.click(screen.getByRole('button', { name: 'Collapse Project' }));

    // Then: the workspace remains selectable, but its tabs and panes are hidden locally.
    expect(screen.getByRole('button', { name: 'Project' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Expand Project' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(screen.queryByRole('button', { name: 'server (2 panes)' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'logs (1 pane)' })).not.toBeInTheDocument();
    expect(screen.queryByText('.../project/logs')).not.toBeInTheDocument();
    expect(useWorkspaceStore.getState().activeWorkspaceId).toBe('workspace-1');
    expect(workspaceUpdate).not.toHaveBeenCalled();

    // When: the user expands the same workspace again.
    fireEvent.click(screen.getByRole('button', { name: 'Expand Project' }));

    // Then: the tab and pane rows become visible again.
    expect(screen.getByRole('button', { name: 'Collapse Project' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(screen.getByRole('button', { name: 'server (2 panes)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'logs (1 pane)' })).toBeInTheDocument();
  });

  it('keeps other workspaces expanded when one workspace is collapsed', () => {
    // Given: the sidebar shows multiple expanded workspaces.
    render(<WorkspacesView />);

    // When: the user collapses only the Project workspace.
    fireEvent.click(screen.getByRole('button', { name: 'Collapse Project' }));

    // Then: Project contents are hidden, while Default contents remain visible.
    expect(screen.getByRole('button', { name: 'zsh (1 pane)' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'server (2 panes)' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'logs (1 pane)' })).not.toBeInTheDocument();
  });

  it('preserves collapsed state when a workspace is renamed', async () => {
    // Given: the Project workspace is collapsed.
    render(<WorkspacesView />);
    fireEvent.click(screen.getByRole('button', { name: 'Collapse Project' }));

    // When: the collapsed workspace is renamed.
    fireEvent.doubleClick(screen.getByRole('button', { name: 'Project' }));
    const input = screen.getByRole('textbox', { name: 'Rename Project' });
    fireEvent.change(input, { target: { value: 'Renamed Project' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await vi.advanceTimersByTimeAsync(300);

    // Then: the same workspace remains collapsed under its new name.
    expect(screen.getByRole('button', { name: 'Expand Renamed Project' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(screen.queryByRole('button', { name: 'server (2 panes)' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'logs (1 pane)' })).not.toBeInTheDocument();
  });

  it('keeps the active workspace indicator when the active workspace is collapsed', () => {
    // Given: the active workspace is visible and expanded.
    render(<WorkspacesView />);
    expect(screen.getByRole('button', { name: 'Default' })).toHaveAttribute('aria-current', 'page');

    // When: the user collapses the active workspace.
    fireEvent.click(screen.getByRole('button', { name: 'Collapse Default' }));

    // Then: the workspace row remains active even though its contents are hidden.
    expect(screen.getByRole('button', { name: 'Default' })).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('button', { name: 'zsh (1 pane)' })).not.toBeInTheDocument();
  });

  it('creates a tab in a collapsed workspace and expands it', async () => {
    // Given: the target workspace is collapsed in the sidebar.
    render(<WorkspacesView />);
    fireEvent.click(screen.getByRole('button', { name: 'Collapse Project' }));
    expect(screen.getByRole('button', { name: 'Expand Project' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );

    // When: the user creates a tab from the collapsed workspace row.
    fireEvent.click(screen.getByRole('button', { name: 'New tab in Project' }));
    await vi.advanceTimersByTimeAsync(300);

    // Then: the workspace expands and the newly created tab becomes active.
    const activeWorkspace = useWorkspaceStore
      .getState()
      .workspaces.find((workspace) => workspace.id === 'workspace-2');
    expect(screen.getByRole('button', { name: 'Collapse Project' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(screen.getByRole('button', { name: 'project (1 pane)' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(useWorkspaceStore.getState().activeWorkspaceId).toBe('workspace-2');
    expect(activeWorkspace?.tabs).toHaveLength(3);
    expect(activeWorkspace?.activeTabId).toBe(activeWorkspace?.tabs[2]?.id);
  });

  it('forgets collapsed state when a workspace is deleted', async () => {
    // Given: a workspace was collapsed in the current sidebar session.
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<WorkspacesView />);
    fireEvent.click(screen.getByRole('button', { name: 'Collapse Project' }));
    expect(screen.getByRole('button', { name: 'Expand Project' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );

    // When: that workspace is deleted from the sidebar.
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Project' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete Workspace…' }));
    await vi.advanceTimersByTimeAsync(0);
    expect(screen.queryByRole('button', { name: 'Project' })).not.toBeInTheDocument();

    // Then: if the same id appears again later, it starts from the default expanded state.
    act(() => {
      useWorkspaceStore.setState({
        workspaces: [workspace1, workspace2],
        activeWorkspaceId: workspace1.id,
      });
    });
    expect(screen.getByRole('button', { name: 'Collapse Project' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(screen.getByRole('button', { name: 'server (2 panes)' })).toBeInTheDocument();
  });

  it('selects the corresponding workspace and tab from the sidebar', async () => {
    // Given: the sidebar is showing an inactive workspace with tabs.
    render(<WorkspacesView />);

    // When: the user selects a tab from the inactive workspace.
    fireEvent.click(screen.getByRole('button', { name: 'logs (1 pane)' }));
    await vi.advanceTimersByTimeAsync(300);

    // Then: the store activates that workspace and tab for the main terminal area.
    const activeWorkspace = useWorkspaceStore
      .getState()
      .workspaces.find((workspace) => workspace.id === 'workspace-2');
    expect(useWorkspaceStore.getState().activeWorkspaceId).toBe('workspace-2');
    expect(activeWorkspace?.activeTabId).toBe('workspace-2-tab-2');
    expect(screen.getByRole('button', { name: 'Project' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: 'logs (1 pane)' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(workspaceUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'workspace-2',
        activeTabId: 'workspace-2-tab-2',
      }),
    );
  });

  it('selects the corresponding workspace, tab, and pane from the sidebar', async () => {
    // Given: the sidebar is showing a pane in an inactive workspace and tab.
    render(<WorkspacesView />);

    // When: the user selects the pane row rather than the tab row.
    fireEvent.click(screen.getByRole('button', { name: /logs \.\.\.\/project\/logs/ }));
    await vi.advanceTimersByTimeAsync(300);

    // Then: the store activates that workspace, tab, and pane for the main terminal area.
    const activeWorkspace = useWorkspaceStore
      .getState()
      .workspaces.find((workspace) => workspace.id === 'workspace-2');
    expect(useWorkspaceStore.getState().activeWorkspaceId).toBe('workspace-2');
    expect(activeWorkspace?.activeTabId).toBe('workspace-2-tab-2');
    expect(activeWorkspace?.tabs.find((tab) => tab.id === 'workspace-2-tab-2')?.activePaneId).toBe(
      'workspace-2-pane-3',
    );
    expect(screen.getByRole('button', { name: /logs \.\.\.\/project\/logs/ })).toHaveAttribute(
      'aria-current',
      'true',
    );
    expect(workspaceUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'workspace-2',
        activeTabId: 'workspace-2-tab-2',
      }),
    );
  });

  it('closes a tab from the sidebar without switching inactive workspaces', async () => {
    // Given: the sidebar shows an inactive workspace with multiple tabs.
    render(<WorkspacesView />);

    // When: the user closes one of that workspace's tabs from the sidebar.
    fireEvent.click(screen.getByRole('button', { name: 'Close logs' }));
    await vi.advanceTimersByTimeAsync(300);

    // Then: the tab and its pane are removed while the active workspace stays unchanged.
    const projectWorkspace = useWorkspaceStore
      .getState()
      .workspaces.find((workspace) => workspace.id === 'workspace-2');
    expect(screen.queryByRole('button', { name: 'logs (1 pane)' })).not.toBeInTheDocument();
    expect(screen.queryByText('.../project/logs')).not.toBeInTheDocument();
    expect(useWorkspaceStore.getState().activeWorkspaceId).toBe('workspace-1');
    expect(projectWorkspace?.tabs.map((tab) => tab.id)).toEqual(['workspace-2-tab-1']);
    expect(projectWorkspace?.panes.map((pane) => pane.id)).toEqual([
      'workspace-2-pane-1',
      'workspace-2-pane-2',
    ]);
    expect(workspaceUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'workspace-2',
        tabs: [expect.objectContaining({ id: 'workspace-2-tab-1' })],
      }),
    );
  });

  it('requests native confirmation for a running tab closed from the sidebar', async () => {
    // Given: the server tab owns a PTY whose foreground process is running.
    usePaneInfoStore.setState({
      infosByPtyId: {
        'pty-server': {
          ptyId: 'pty-server',
          processActivity: 'running',
          foregroundSession: { kind: 'other' },
          integration: { shell: false, protocols: [], lastSequenceAt: 0, stale: false },
          observedAt: 1,
        },
      },
    });
    render(<WorkspacesView />);

    // When: the server tab's sidebar close action is cancelled in the native dialog.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Close server' }));
    });

    // Then: the requester receives running-process context and preserves the tab.
    expect(confirmCloseTab).toHaveBeenCalledWith({ runningProcesses: true });
    expect(
      useWorkspaceStore.getState().workspaces.find((workspace) => workspace.id === 'workspace-2')
        ?.tabs,
    ).toHaveLength(2);
  });

  it('opens the project picker without creating a workspace directly', () => {
    // Given: the sidebar is rendered with two workspaces.
    useUiStore.setState({ projectPaletteOpen: false });
    render(<WorkspacesView />);

    // When: the user opens a project from the sidebar header.
    fireEvent.click(screen.getByRole('button', { name: 'Open Project' }));

    // Then: project selection owns creation and no blank-root workspace is created.
    expect(useUiStore.getState().projectPaletteOpen).toBe(true);
    expect(workspaceCreate).not.toHaveBeenCalled();
    useUiStore.setState({ projectPaletteOpen: false });
  });

  it('uses disambiguated labels for navigation and moves while editing the saved name', async () => {
    // Given: home and project share a name but have different parent directories.
    useWorkspaceStore.setState({
      workspaces: [
        { ...workspace1, name: 'api', rootPath: '/foo/api' },
        { ...workspace2, name: 'api', rootPath: '/bar/api' },
      ],
    });
    render(<WorkspacesView />);
    expect(screen.getByRole('button', { name: 'api — foo' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close api — bar' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'New tab in api — bar' })).toBeInTheDocument();
    fireEvent.contextMenu(screen.getByRole('button', { name: 'logs (1 pane)' }));
    expect(screen.getByRole('menuitem', { name: 'api — foo' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });

    // When: the project is renamed using its unqualified saved name.
    fireEvent.doubleClick(screen.getByRole('button', { name: 'api — bar' }));
    const input = screen.getByRole('textbox', { name: 'Rename api' });
    expect(input).toHaveValue('api');
    fireEvent.change(input, { target: { value: 'Backend' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await vi.advanceTimersByTimeAsync(300);

    // Then: both labels update and persistence receives only the explicitly entered name.
    expect(screen.getByRole('button', { name: 'api' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Backend' })).toBeInTheDocument();
    expect(workspaceUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        id: workspace2.id,
        name: 'Backend',
      }),
    );
  });

  it('renames a workspace with Enter and persists the new name', async () => {
    // Given: the sidebar shows two workspaces.
    render(<WorkspacesView />);

    // When: the user double-clicks to rename and confirms with Enter.
    fireEvent.doubleClick(screen.getByRole('button', { name: 'Default' }));
    const input = screen.getByRole('textbox', { name: 'Rename Default' });
    fireEvent.change(input, { target: { value: '  Renamed  ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await vi.advanceTimersByTimeAsync(300);

    // Then: the trimmed name is shown and persisted.
    expect(screen.getByRole('button', { name: 'Renamed' })).toBeInTheDocument();
    expect(workspaceUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'workspace-1', name: 'Renamed' }),
    );
  });

  it('cancels workspace rename with Escape and does not persist', async () => {
    // Given: the rename input is open.
    render(<WorkspacesView />);
    fireEvent.doubleClick(screen.getByRole('button', { name: 'Default' }));
    const input = screen.getByRole('textbox', { name: 'Rename Default' });
    fireEvent.change(input, { target: { value: 'Changed' } });

    // When: Escape is pressed followed by the blur that browsers fire on DOM removal.
    fireEvent.keyDown(input, { key: 'Escape' });
    fireEvent.blur(input);
    await vi.advanceTimersByTimeAsync(300);

    // Then: the original name is preserved and no update is persisted.
    expect(screen.getByRole('button', { name: 'Default' })).toBeInTheDocument();
    expect(workspaceUpdate).not.toHaveBeenCalled();
  });

  it('renames a tab with Enter and persists the new name', async () => {
    // Given: the sidebar shows a tab on the active workspace.
    render(<WorkspacesView />);

    // When: the user double-clicks the tab row and confirms a new name with Enter.
    fireEvent.doubleClick(screen.getByRole('button', { name: 'zsh (1 pane)' }));
    const input = screen.getByRole('textbox', { name: 'Rename zsh' });
    fireEvent.change(input, { target: { value: '  build  ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await vi.advanceTimersByTimeAsync(300);

    // Then: the trimmed name replaces the tab label and the workspace update is persisted.
    expect(screen.getByRole('button', { name: 'build (1 pane)' })).toBeInTheDocument();
    expect(workspaceUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'workspace-1',
        tabs: [expect.objectContaining({ id: 'workspace-1-tab-1', name: 'build' })],
      }),
    );
  });

  it('commits a tab rename on blur', async () => {
    // Given: the tab name editor is open.
    render(<WorkspacesView />);
    fireEvent.doubleClick(screen.getByRole('button', { name: 'zsh (1 pane)' }));
    const input = screen.getByRole('textbox', { name: 'Rename zsh' });

    // When: the user changes the title and moves focus away.
    fireEvent.change(input, { target: { value: 'build' } });
    fireEvent.blur(input);
    await vi.advanceTimersByTimeAsync(300);

    // Then: blur finalizes the rename.
    expect(screen.getByRole('button', { name: 'build (1 pane)' })).toBeInTheDocument();
    expect(workspaceUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'workspace-1',
        tabs: [expect.objectContaining({ id: 'workspace-1-tab-1', name: 'build' })],
      }),
    );
  });

  it('cancels tab rename with Escape and does not persist when blur follows', async () => {
    // Given: the tab name editor is open with a modified draft.
    render(<WorkspacesView />);
    fireEvent.doubleClick(screen.getByRole('button', { name: 'zsh (1 pane)' }));
    const input = screen.getByRole('textbox', { name: 'Rename zsh' });
    fireEvent.change(input, { target: { value: 'build' } });

    // When: Escape is pressed followed by the blur that browsers fire on DOM removal.
    fireEvent.keyDown(input, { key: 'Escape' });
    fireEvent.blur(input);
    await vi.advanceTimersByTimeAsync(300);

    // Then: the original name is preserved and no update is persisted.
    expect(screen.getByRole('button', { name: 'zsh (1 pane)' })).toBeInTheDocument();
    expect(workspaceUpdate).not.toHaveBeenCalled();
  });

  it('disables the tab close button while a tab is being renamed', () => {
    // Given: a workspace with multiple tabs so close would normally be enabled.
    render(<WorkspacesView />);
    expect(screen.getByRole('button', { name: 'Close server' })).toBeEnabled();

    // When: the user enters rename mode on that tab.
    fireEvent.doubleClick(screen.getByRole('button', { name: 'server (2 panes)' }));

    // Then: the close button on the editing tab is disabled.
    expect(screen.getByRole('button', { name: 'Close server' })).toBeDisabled();
  });

  it('pins home first even when project storage order precedes it', () => {
    // Given: the home record is stored after a project.
    useWorkspaceStore.setState({ workspaces: [workspace2, workspace1] });
    // When: the sidebar renders the workspace headings.
    render(<WorkspacesView />);
    const headings = screen
      .getAllByRole('button')
      .filter((button) => ['Default', 'Project'].includes(button.textContent ?? ''));
    // Then: home is displayed first without mutating the store array.
    expect(headings.map((button) => button.textContent)).toEqual(['Default', 'Project']);
    expect(useWorkspaceStore.getState().workspaces.map((w) => w.id)).toEqual([
      workspace2.id,
      workspace1.id,
    ]);
  });

  it('protects home from explicit deletion in the workspace menu', () => {
    // Given: the home heading is present.
    render(<WorkspacesView />);
    // When: the user opens its context menu.
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Default' }));
    // Then: deletion remains unavailable and the menu explains why.
    const deleteItem = screen.getByRole('menuitem', { name: 'Delete Workspace…' });
    expect(deleteItem).toBeDisabled();
    expect(deleteItem).toHaveAttribute('title', 'The home workspace cannot be deleted');
  });

  it('suppresses context menus during workspace rename', () => {
    // Given: the project name is being edited inline.
    render(<WorkspacesView />);
    fireEvent.doubleClick(screen.getByRole('button', { name: 'Project' }));
    // When: the user right-clicks the rename input.
    const notPrevented = fireEvent.contextMenu(screen.getByLabelText('Rename Project'));
    // Then: the default menu is suppressed and no workspace menu opens.
    expect(notPrevented).toBe(false);
    expect(screen.queryByRole('menuitem', { name: 'Delete Workspace…' })).not.toBeInTheDocument();
  });

  it('disables workspace close during inline rename', () => {
    // Given: project close is initially available.
    render(<WorkspacesView />);
    expect(screen.getByRole('button', { name: 'Close Project' })).toBeEnabled();
    // When: the project name is edited.
    fireEvent.doubleClick(screen.getByRole('button', { name: 'Project' }));
    // Then: the close action cannot interrupt rename.
    expect(screen.getByRole('button', { name: 'Close Project' })).toBeDisabled();
  });

  it('deletes a project workspace when confirmed and switches active to home', async () => {
    // Given: the project workspace is active and the confirmation dialog accepts automatically.
    useWorkspaceStore.setState({ activeWorkspaceId: workspace2.id });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<WorkspacesView />);

    // When: explicit deletion is selected from the workspace context menu.
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Project' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete Workspace…' }));

    // workspaceDelete is invoked synchronously inside the async deleteWorkspace action.
    expect(workspaceDelete).toHaveBeenCalledWith('workspace-2');

    // Flush the resolved Promise so the store's setState completes.
    await vi.advanceTimersByTimeAsync(0);

    // Then: the project is removed and home becomes active.
    expect(useWorkspaceStore.getState().workspaces).toHaveLength(1);
    expect(useWorkspaceStore.getState().activeWorkspaceId).toBe('workspace-1');
  });

  it.each([
    { id: 'foo', label: 'api — foo' },
    { id: 'bar', label: 'api — bar' },
  ])('identifies $label in the irreversible deletion confirmation', async ({ id, label }) => {
    // Given: two deletable projects share their saved name.
    useWorkspaceStore.setState({
      workspaces: [
        workspace1,
        { ...workspace2, id: 'foo', name: 'api', rootPath: '/foo/api' },
        {
          ...workspace2,
          id: 'bar',
          name: 'api',
          rootPath: '/bar/api',
          tabs: [],
          panes: [],
          activeTabId: null,
        },
      ],
    });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<WorkspacesView />);

    // When: explicit deletion is requested for one of the projects.
    fireEvent.contextMenu(screen.getByRole('button', { name: label }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete Workspace…' }));
    await vi.advanceTimersByTimeAsync(0);

    // Then: confirmation uses the same distinguishing label as navigation and deletes that ID.
    expect(confirm).toHaveBeenCalledWith(`Delete workspace "${label}"? This cannot be undone.`);
    expect(workspaceDelete).toHaveBeenCalledWith(id);
    expect(useWorkspaceStore.getState().workspaces.some((workspace) => workspace.id === id)).toBe(
      false,
    );
    expect(
      useWorkspaceStore.getState().workspaces.find((workspace) => workspace.kind === 'project')
        ?.name,
    ).toBe('api');
  });

  it('does not delete when the confirmation dialog is dismissed', async () => {
    // Given: the confirmation dialog rejects.
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<WorkspacesView />);

    // When: explicit deletion is selected but the user cancels.
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Project' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete Workspace…' }));

    // Then: nothing is deleted.
    expect(workspaceDelete).not.toHaveBeenCalled();
    expect(useWorkspaceStore.getState().workspaces).toHaveLength(2);
  });

  it('disables the close button only for the home workspace', () => {
    // Given: home and a project workspace are loaded.
    render(<WorkspacesView />);

    // When: the sidebar renders.
    const homeCloseButton = screen.getByRole('button', { name: 'Close Default' });
    const projectCloseButton = screen.getByRole('button', { name: 'Close Project' });

    // Then: home cannot be closed while the project can.
    expect(homeCloseButton).toBeDisabled();
    expect(homeCloseButton).toHaveAttribute('title', 'The home workspace cannot be closed');
    expect(projectCloseButton).toBeEnabled();
  });

  it('does not open the right-click menu for a lone tab with no actionable command', () => {
    // Given: the sidebar lists a workspace ("Default") whose only tab is right-clicked, so move
    // up/down and move-to-workspace are all unavailable.
    render(<WorkspacesView />);

    // When: the lone tab is right-clicked.
    fireEvent.contextMenu(screen.getByRole('button', { name: 'zsh (1 pane)' }));

    // Then: no dead, all-disabled menu is shown.
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('reorders a tab down from its right-click menu', () => {
    // Given: the sidebar lists a workspace whose first tab is right-clicked.
    render(<WorkspacesView />);
    fireEvent.contextMenu(screen.getByRole('button', { name: 'server (2 panes)' }));

    // When: "Move down" is chosen.
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move down' }));

    // Then: the first tab moves after the second and the menu closes.
    expect(useWorkspaceStore.getState().workspaces[1]?.tabs.map((tab) => tab.id)).toEqual([
      'workspace-2-tab-2',
      'workspace-2-tab-1',
    ]);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('moves a tab to another workspace from its right-click menu', () => {
    // Given: a workspace with two tabs, right-clicking the second tab.
    render(<WorkspacesView />);
    fireEvent.contextMenu(screen.getByRole('button', { name: 'logs (1 pane)' }));

    // When: the destination workspace is chosen from the menu.
    fireEvent.click(screen.getByRole('menuitem', { name: 'Default' }));

    // Then: the tab and its pane move from workspace-2 to workspace-1.
    const [destination, source] = useWorkspaceStore.getState().workspaces;
    expect(source.tabs.map((tab) => tab.id)).toEqual(['workspace-2-tab-1']);
    expect(destination.tabs.map((tab) => tab.id)).toEqual([
      'workspace-1-tab-1',
      'workspace-2-tab-2',
    ]);
    expect(destination.panes.some((pane) => pane.id === 'workspace-2-pane-3')).toBe(true);
    expect(useWorkspaceStore.getState().activeWorkspaceId).toBe('workspace-1');
    expect(useTabDragStore.getState().dragging).toBeNull();
  });

  it('reorders a tab within its workspace by dragging it onto another tab', () => {
    // Given: workspace-2 has two tabs (server, logs) shown in the sidebar.
    render(<WorkspacesView />);
    const dataTransfer = createDataTransfer();

    // When: "server" is dragged onto "logs". The drop resolves to the "after" edge — see the drag
    // coordinate limitation note above; the coordinates here are illustrative only.
    fireEvent.dragStart(screen.getByRole('button', { name: 'server (2 panes)' }), { dataTransfer });
    expect(
      fireEvent.dragOver(screen.getByRole('button', { name: 'logs (1 pane)' }), {
        dataTransfer,
        clientX: 0,
        clientY: 10,
      }),
    ).toBe(false);
    fireEvent.drop(screen.getByRole('button', { name: 'logs (1 pane)' }), {
      dataTransfer,
      clientX: 0,
      clientY: 10,
    });

    // Then: the dragged tab is reordered after the drop target within the same workspace.
    expect(useWorkspaceStore.getState().workspaces[1]?.tabs.map((tab) => tab.id)).toEqual([
      'workspace-2-tab-2',
      'workspace-2-tab-1',
    ]);
  });

  it('reorders a tab when dropping over the target tab pane area', () => {
    // Given: the target tab is expanded and shows its pane row below the tab row.
    render(<WorkspacesView />);
    const dataTransfer = createDataTransfer();
    const logsPane = screen.getByRole('button', { name: /logs \.\.\.\/project\/logs/ });

    // When: "server" is dragged over the pane area belonging to "logs".
    fireEvent.dragStart(screen.getByRole('button', { name: 'server (2 panes)' }), { dataTransfer });
    expect(
      fireEvent.dragOver(logsPane, {
        dataTransfer,
        clientX: 0,
        clientY: 10,
      }),
    ).toBe(false);
    fireEvent.drop(logsPane, {
      dataTransfer,
      clientX: 0,
      clientY: 10,
    });

    // Then: the pane area is a dedicated "after this tab" drop zone, so "server" moves after "logs".
    expect(useWorkspaceStore.getState().workspaces[1]?.tabs.map((tab) => tab.id)).toEqual([
      'workspace-2-tab-2',
      'workspace-2-tab-1',
    ]);
  });

  it('reorders a tab to the workspace bottom drop zone', () => {
    // Given: workspace-2 has multiple tabs and exposes a bottom drop zone after the last tab group.
    const { container } = render(<WorkspacesView />);
    const dataTransfer = createDataTransfer();
    const bottomDropZone = container.querySelector(
      '[data-workspace-bottom-drop-zone="workspace-2"]',
    );
    expect(bottomDropZone).toBeInstanceOf(HTMLElement);

    // When: "server" is dragged to the workspace bottom.
    fireEvent.dragStart(screen.getByRole('button', { name: 'server (2 panes)' }), { dataTransfer });
    expect(
      fireEvent.dragOver(bottomDropZone as HTMLElement, {
        dataTransfer,
        clientX: 0,
        clientY: 10,
      }),
    ).toBe(false);
    fireEvent.drop(bottomDropZone as HTMLElement, {
      dataTransfer,
      clientX: 0,
      clientY: 10,
    });

    // Then: the tab is placed after the current last tab.
    expect(useWorkspaceStore.getState().workspaces[1]?.tabs.map((tab) => tab.id)).toEqual([
      'workspace-2-tab-2',
      'workspace-2-tab-1',
    ]);
  });

  it('moves a tab to another workspace by dropping it on one of that workspace tabs', () => {
    // Given: the sidebar shows workspace-1 (one tab) and workspace-2 (two tabs).
    render(<WorkspacesView />);
    const dataTransfer = createDataTransfer();

    // When: "logs" from workspace-2 is dragged onto a tab of workspace-1.
    fireEvent.dragStart(screen.getByRole('button', { name: 'logs (1 pane)' }), { dataTransfer });
    expect(
      fireEvent.dragOver(screen.getByRole('button', { name: 'zsh (1 pane)' }), {
        dataTransfer,
        clientX: 0,
        clientY: 0,
      }),
    ).toBe(false);
    fireEvent.drop(screen.getByRole('button', { name: 'zsh (1 pane)' }), {
      dataTransfer,
      clientX: 0,
      clientY: 0,
    });

    // Then: the tab and its pane move to workspace-1, which becomes active.
    const [destination, source] = useWorkspaceStore.getState().workspaces;
    expect(source.tabs.map((tab) => tab.id)).toEqual(['workspace-2-tab-1']);
    expect(destination.tabs.map((tab) => tab.id)).toEqual([
      'workspace-1-tab-1',
      'workspace-2-tab-2',
    ]);
    expect(destination.panes.some((pane) => pane.id === 'workspace-2-pane-3')).toBe(true);
    expect(useWorkspaceStore.getState().activeWorkspaceId).toBe('workspace-1');
  });

  it('moves a tab into the dropped position of another workspace', () => {
    // Given: a two-tab source workspace (so a tab may leave it) and the two-tab "Project"
    // destination, whose insert position is observable because it holds more than one tab.
    const twoTabSource: Workspace = {
      ...workspace1,
      tabs: [
        ...workspace1.tabs,
        {
          id: 'workspace-1-tab-2',
          name: 'extra',
          isCustomName: false,
          layout: { type: 'leaf', paneId: 'workspace-1-pane-2' },
          activePaneId: 'workspace-1-pane-2',
        },
      ],
      panes: [...workspace1.panes, { id: 'workspace-1-pane-2', cwd: '/Users/tester' }],
    };
    useWorkspaceStore.setState({
      workspaces: [twoTabSource, workspace2],
      activeWorkspaceId: 'workspace-1',
      isLoading: false,
      error: null,
    });
    render(<WorkspacesView />);
    const dataTransfer = createDataTransfer();

    // When: "extra" is dragged onto the first destination tab "server". The drop resolves to the
    // "after" edge (see the drag coordinate limitation note above), which inserts between the two
    // destination tabs rather than appending — proving the position is honored.
    fireEvent.dragStart(screen.getByRole('button', { name: 'extra (1 pane)' }), { dataTransfer });
    expect(
      fireEvent.dragOver(screen.getByRole('button', { name: 'server (2 panes)' }), {
        dataTransfer,
        clientX: 0,
        clientY: 10,
      }),
    ).toBe(false);
    fireEvent.drop(screen.getByRole('button', { name: 'server (2 panes)' }), {
      dataTransfer,
      clientX: 0,
      clientY: 10,
    });

    // Then: the tab is inserted at the dropped position rather than appended to the end.
    const [source, destination] = useWorkspaceStore.getState().workspaces;
    expect(source.tabs.map((tab) => tab.id)).toEqual(['workspace-1-tab-1']);
    expect(destination.tabs.map((tab) => tab.id)).toEqual([
      'workspace-2-tab-1',
      'workspace-1-tab-2',
      'workspace-2-tab-2',
    ]);
    expect(destination.activeTabId).toBe('workspace-1-tab-2');
  });

  it('moves a tab to another workspace by dropping it on the workspace header', () => {
    // Given: the sidebar shows both workspaces.
    render(<WorkspacesView />);
    const dataTransfer = createDataTransfer();

    // When: "logs" is dragged onto the "Default" workspace header row.
    fireEvent.dragStart(screen.getByRole('button', { name: 'logs (1 pane)' }), { dataTransfer });
    expect(
      fireEvent.dragOver(screen.getByRole('button', { name: 'Default' }), { dataTransfer }),
    ).toBe(false);
    fireEvent.drop(screen.getByRole('button', { name: 'Default' }), { dataTransfer });

    // Then: the tab is appended to the destination workspace.
    const [destination, source] = useWorkspaceStore.getState().workspaces;
    expect(source.tabs.map((tab) => tab.id)).toEqual(['workspace-2-tab-1']);
    expect(destination.tabs.map((tab) => tab.id)).toEqual([
      'workspace-1-tab-1',
      'workspace-2-tab-2',
    ]);
    expect(useTabDragStore.getState().dragging).toBeNull();
  });

  it('does not move the last remaining tab out of its workspace', () => {
    // Given: workspace-1 has a single tab, so moving it out would leave it empty.
    render(<WorkspacesView />);
    const dataTransfer = createDataTransfer();

    // When: that lone tab is dragged onto the "Project" workspace header.
    fireEvent.dragStart(screen.getByRole('button', { name: 'zsh (1 pane)' }), { dataTransfer });
    expect(
      fireEvent.dragOver(screen.getByRole('button', { name: 'Project' }), { dataTransfer }),
    ).toBe(true);
    fireEvent.drop(screen.getByRole('button', { name: 'Project' }), { dataTransfer });

    // Then: the move is refused and both workspaces keep their tabs.
    const [source, destination] = useWorkspaceStore.getState().workspaces;
    expect(source.tabs.map((tab) => tab.id)).toEqual(['workspace-1-tab-1']);
    expect(destination.tabs.map((tab) => tab.id)).toEqual([
      'workspace-2-tab-1',
      'workspace-2-tab-2',
    ]);
    expect(useTabDragStore.getState().dragging).toBeNull();
  });

  describe('Workspace drag reordering', () => {
    // jsdom does not forward coordinates from `fireEvent.dragOver` / `fireEvent.drop`, so these
    // tests dispatch bubbling, cancelable events with an explicit `clientY` and pin every rect to
    // one header-sized box: y=105 is the top half and y=115 the bottom half of any header.
    const HEADER_RECT = {
      top: 100,
      bottom: 120,
      left: 0,
      right: 200,
      x: 0,
      y: 100,
      width: 200,
      height: 20,
      toJSON: () => ({}),
    } as DOMRect;
    const TOP_HALF = 105;
    const BOTTOM_HALF = 115;

    const project = (id: string, name: string, isOpen = true): Workspace => ({
      id,
      name,
      kind: 'project',
      isOpen,
      rootPath: `/Users/tester/${id}`,
      tabs: [
        {
          id: `${id}-tab-1`,
          name: `${id}-tab`,
          isCustomName: false,
          layout: { type: 'leaf', paneId: `${id}-pane-1` },
          activePaneId: `${id}-pane-1`,
        },
      ],
      panes: [{ id: `${id}-pane-1`, cwd: `/Users/tester/${id}` }],
      activeTabId: `${id}-tab-1`,
      createdAt: 1,
      updatedAt: 1,
    });
    const alpha = project('alpha', 'Alpha');
    const beta = project('beta', 'Beta');
    const gamma = project('gamma', 'Gamma');

    const order = (): string[] =>
      useWorkspaceStore.getState().workspaces.map((workspace) => workspace.id);

    const startDrag = (name: string): DataTransfer => {
      const dataTransfer = createDataTransfer();
      fireEvent.dragStart(screen.getByRole('button', { name }), { dataTransfer });
      return dataTransfer;
    };

    /** Dispatches a drag event and returns false when a handler called preventDefault. */
    const dispatchDrag = (
      target: Element,
      type: 'dragover' | 'drop',
      dataTransfer: DataTransfer,
      clientY = BOTTOM_HALF,
    ): boolean => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientY });
      Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
      let notPrevented = true;
      act(() => {
        notPrevented = target.dispatchEvent(event);
      });
      return notPrevented;
    };

    const indicatorOf = (
      container: HTMLElement,
    ): { workspaceId: string | null; edge: string | null } | null => {
      const indicators = container.querySelectorAll('[data-workspace-drop-indicator]');
      expect(indicators.length).toBeLessThanOrEqual(1);
      const indicator = indicators[0];
      return indicator
        ? {
            workspaceId: indicator.parentElement?.getAttribute('data-workspace-drop-group') ?? null,
            edge: indicator.getAttribute('data-workspace-drop-indicator'),
          }
        : null;
    };

    const headerButton = (name: string): HTMLElement => screen.getByRole('button', { name });

    // `fireEvent.dragLeave` drops `relatedTarget` in jsdom, so build the event directly.
    const dispatchDragLeave = (target: Element, relatedTarget: Element): void => {
      act(() => {
        target.dispatchEvent(new MouseEvent('dragleave', { bubbles: true, relatedTarget }));
      });
    };

    beforeEach(() => {
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(HEADER_RECT);
      useWorkspaceStore.setState({
        workspaces: [workspace1, alpha, beta, gamma],
        activeWorkspaceId: beta.id,
      });
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('only lets projects start a drag', () => {
      // Given: home and projects are listed.
      render(<WorkspacesView />);
      // When / Then: project name buttons are draggable and home is not.
      expect(headerButton('Alpha')).toHaveAttribute('draggable', 'true');
      expect(headerButton('Default')).not.toHaveAttribute('draggable', 'true');
    });

    it('places a project before or after a header by pointer half and preserves selection and disclosure', () => {
      // Given: Beta is active and Alpha is collapsed.
      const { container } = render(<WorkspacesView />);
      fireEvent.click(screen.getByRole('button', { name: 'Collapse Alpha' }));

      // When: Gamma hovers the top half of Alpha's header.
      const dataTransfer = startDrag('Gamma');
      expect(dispatchDrag(headerButton('Alpha'), 'dragover', dataTransfer, TOP_HALF)).toBe(false);
      // Then: the line sits before Alpha.
      expect(indicatorOf(container)).toEqual({ workspaceId: alpha.id, edge: 'before' });

      // When: it moves to the bottom half of Alpha's header.
      expect(dispatchDrag(headerButton('Alpha'), 'dragover', dataTransfer, BOTTOM_HALF)).toBe(
        false,
      );
      // Then: the same gap is drawn from the project below it, the anchor an upward move uses.
      expect(indicatorOf(container)).toEqual({ workspaceId: beta.id, edge: 'before' });

      // When: Gamma is dropped on the top half of Alpha's header.
      dispatchDrag(headerButton('Alpha'), 'drop', dataTransfer, TOP_HALF);

      // Then: exactly one move is issued and the UI state stays the same.
      expect(window.api.workspace.move).toHaveBeenCalledExactlyOnceWith({
        workspaceId: gamma.id,
        targetWorkspaceId: alpha.id,
        edge: 'before',
      });
      expect(order()).toEqual([workspace1.id, gamma.id, alpha.id, beta.id]);
      expect(indicatorOf(container)).toBeNull();
      expect(useWorkspaceStore.getState().activeWorkspaceId).toBe(beta.id);
      expect(headerButton('Beta')).toHaveAttribute('aria-current', 'page');
      expect(screen.getByRole('button', { name: 'Expand Alpha' })).toHaveAttribute(
        'aria-expanded',
        'false',
      );
      expect(screen.getByRole('button', { name: 'Collapse Beta' })).toBeInTheDocument();
    });

    it('treats rows beneath an expanded header as after the whole group', () => {
      // Given: Beta is expanded with a tab row and a pane row.
      const { container } = render(<WorkspacesView />);
      const dataTransfer = startDrag('Alpha');

      // When: Alpha hovers Beta's tab row in its top half, then Beta's pane row.
      dispatchDrag(
        screen.getByRole('button', { name: 'beta-tab (1 pane)' }),
        'dragover',
        dataTransfer,
        TOP_HALF,
      );
      // Then: the line is after the whole Beta group either way.
      expect(indicatorOf(container)).toEqual({ workspaceId: beta.id, edge: 'after' });
      const paneRow = screen.getByRole('button', { name: /\.\.\.\/tester\/beta/ });
      dispatchDrag(paneRow, 'dragover', dataTransfer, TOP_HALF);
      expect(indicatorOf(container)).toEqual({ workspaceId: beta.id, edge: 'after' });

      // When: it is dropped on the bottom drop zone of Beta.
      const bottomZone = container.querySelector('[data-workspace-bottom-drop-zone="beta"]');
      expect(bottomZone).toBeInstanceOf(HTMLElement);
      dispatchDrag(bottomZone as HTMLElement, 'drop', dataTransfer, TOP_HALF);

      // Then: Alpha moves after Beta.
      expect(order()).toEqual([workspace1.id, beta.id, alpha.id, gamma.id]);
    });

    it('maps drops anywhere in the home group to just after home', () => {
      // Given: home is stored between projects, so the sidebar still pins it first.
      useWorkspaceStore.setState({ workspaces: [alpha, workspace1, beta, gamma] });
      const { container } = render(<WorkspacesView />);
      const dataTransfer = startDrag('Gamma');

      // When: Gamma hovers the top half of home and then home's tab row.
      dispatchDrag(headerButton('Default'), 'dragover', dataTransfer, TOP_HALF);
      // Then: the line is before the first project.
      expect(indicatorOf(container)).toEqual({ workspaceId: alpha.id, edge: 'before' });
      dispatchDrag(screen.getByRole('button', { name: 'zsh (1 pane)' }), 'dragover', dataTransfer);
      expect(indicatorOf(container)).toEqual({ workspaceId: alpha.id, edge: 'before' });

      // When: it is dropped there.
      dispatchDrag(screen.getByRole('button', { name: 'zsh (1 pane)' }), 'drop', dataTransfer);

      // Then: Gamma lands before the first project, regardless of home's stored index.
      expect(window.api.workspace.move).toHaveBeenCalledExactlyOnceWith({
        workspaceId: gamma.id,
        targetWorkspaceId: alpha.id,
        edge: 'before',
      });
      expect(order()).toEqual([gamma.id, alpha.id, workspace1.id, beta.id]);
    });

    it('shows no line and issues no move when the visible order would not change', () => {
      // Given: a closed project is stored between Alpha and Beta.
      const closed = project('closed', 'Closed', false);
      useWorkspaceStore.setState({ workspaces: [workspace1, alpha, closed, beta, gamma] });
      const { container } = render(<WorkspacesView />);
      const dataTransfer = startDrag('Alpha');
      const targets: Array<[HTMLElement, number]> = [
        [headerButton('Alpha'), TOP_HALF],
        [headerButton('Alpha'), BOTTOM_HALF],
        [screen.getByRole('button', { name: 'alpha-tab (1 pane)' }), TOP_HALF],
        [headerButton('Default'), BOTTOM_HALF],
        [headerButton('Beta'), TOP_HALF],
      ];

      for (const [target, clientY] of targets) {
        // When: Alpha hovers and drops on a position that keeps the visible order.
        expect(dispatchDrag(target, 'dragover', dataTransfer, clientY)).toBe(true);
        // Then: no line is drawn.
        expect(indicatorOf(container)).toBeNull();
        dispatchDrag(target, 'drop', dataTransfer, clientY);
      }

      // Then: nothing is moved, even across the closed project.
      expect(window.api.workspace.move).not.toHaveBeenCalled();
      expect(order()).toEqual([workspace1.id, alpha.id, closed.id, beta.id, gamma.id]);
    });

    it('resolves both sides of one visible gap to the same anchor', () => {
      // Given: a closed project is stored between Beta and Gamma.
      const closed = project('closed', 'Closed', false);
      useWorkspaceStore.setState({ workspaces: [workspace1, alpha, beta, closed, gamma] });
      const { container } = render(<WorkspacesView />);
      const dataTransfer = startDrag('Alpha');

      // When: Alpha hovers the bottom of Beta and then the top of Gamma.
      dispatchDrag(headerButton('Beta'), 'dragover', dataTransfer, BOTTOM_HALF);
      const belowBeta = indicatorOf(container);
      dispatchDrag(headerButton('Gamma'), 'dragover', dataTransfer, TOP_HALF);

      // Then: both draw the same line, and the drop uses the same anchor.
      expect(belowBeta).toEqual({ workspaceId: beta.id, edge: 'after' });
      expect(indicatorOf(container)).toEqual(belowBeta);
      dispatchDrag(headerButton('Gamma'), 'drop', dataTransfer, TOP_HALF);
      expect(window.api.workspace.move).toHaveBeenCalledExactlyOnceWith({
        workspaceId: alpha.id,
        targetWorkspaceId: beta.id,
        edge: 'after',
      });
      expect(order()).toEqual([workspace1.id, beta.id, alpha.id, closed.id, gamma.id]);
    });

    it('clears the drag on dragend and ignores later events without a new dragstart', () => {
      // Given: a hovered workspace drag.
      const { container } = render(<WorkspacesView />);
      const dataTransfer = startDrag('Alpha');
      dispatchDrag(headerButton('Gamma'), 'dragover', dataTransfer);
      expect(indicatorOf(container)).not.toBeNull();

      // When: the drag ends, e.g. by Escape or a drop outside the view.
      fireEvent.dragEnd(headerButton('Alpha'), { dataTransfer });

      // Then: the line is gone and stale events neither draw nor move.
      expect(indicatorOf(container)).toBeNull();
      expect(dispatchDrag(headerButton('Gamma'), 'dragover', dataTransfer)).toBe(true);
      dispatchDrag(headerButton('Gamma'), 'drop', dataTransfer);
      expect(indicatorOf(container)).toBeNull();
      expect(window.api.workspace.move).not.toHaveBeenCalled();
    });

    it('clears the line when leaving the view and restores it on re-entry', () => {
      // Given: a hovered workspace drag.
      const { container } = render(<WorkspacesView />);
      const dataTransfer = startDrag('Alpha');
      dispatchDrag(headerButton('Gamma'), 'dragover', dataTransfer);

      // When: the pointer moves between children of the view.
      dispatchDragLeave(headerButton('Gamma'), headerButton('Beta'));
      // Then: the line stays.
      expect(indicatorOf(container)).toEqual({ workspaceId: gamma.id, edge: 'after' });

      // When: the pointer leaves the view.
      dispatchDragLeave(headerButton('Gamma'), document.body);
      // Then: the line is gone.
      expect(indicatorOf(container)).toBeNull();

      // When: the pointer re-enters and drops.
      dispatchDrag(headerButton('Gamma'), 'dragover', dataTransfer);
      expect(indicatorOf(container)).toEqual({ workspaceId: gamma.id, edge: 'after' });
      dispatchDrag(headerButton('Gamma'), 'drop', dataTransfer);

      // Then: the move still happens once.
      expect(window.api.workspace.move).toHaveBeenCalledOnce();
      expect(order()).toEqual([workspace1.id, beta.id, gamma.id, alpha.id]);
    });

    it('cancels the drag when its source closes, even if the source reopens', () => {
      // Given: Alpha is dragged over Gamma.
      const { container } = render(<WorkspacesView />);
      const dataTransfer = startDrag('Alpha');
      dispatchDrag(headerButton('Gamma'), 'dragover', dataTransfer);

      // When: Alpha's last shell exits and the project closes.
      act(() => {
        useWorkspaceStore.setState({
          workspaces: [workspace1, { ...alpha, isOpen: false }, beta, gamma],
        });
      });

      // Then: the line disappears and the drop is refused.
      expect(indicatorOf(container)).toBeNull();
      expect(dispatchDrag(headerButton('Gamma'), 'dragover', dataTransfer)).toBe(true);

      // When: Alpha reopens while the same native drag continues.
      act(() => {
        useWorkspaceStore.setState({ workspaces: [workspace1, alpha, beta, gamma] });
      });
      dispatchDrag(headerButton('Gamma'), 'dragover', dataTransfer);
      dispatchDrag(headerButton('Gamma'), 'drop', dataTransfer);

      // Then: the invalidated drag stays inert.
      expect(indicatorOf(container)).toBeNull();
      expect(window.api.workspace.move).not.toHaveBeenCalled();
    });

    it('cancels the drag when its source closes and reopens with no drag event in between', () => {
      // Given: Alpha is dragged over Gamma.
      const { container } = render(<WorkspacesView />);
      const dataTransfer = startDrag('Alpha');
      dispatchDrag(headerButton('Gamma'), 'dragover', dataTransfer);

      // When: Alpha closes and reopens before the next dragover reaches the view.
      act(() => {
        useWorkspaceStore.setState({
          workspaces: [workspace1, { ...alpha, isOpen: false }, beta, gamma],
        });
      });
      act(() => {
        useWorkspaceStore.setState({ workspaces: [workspace1, alpha, beta, gamma] });
      });
      dispatchDrag(headerButton('Gamma'), 'dragover', dataTransfer);
      dispatchDrag(headerButton('Gamma'), 'drop', dataTransfer);

      // Then: the render that observed the close already ended the drag.
      expect(indicatorOf(container)).toBeNull();
      expect(window.api.workspace.move).not.toHaveBeenCalled();
    });

    it('cancels the drag when its source starts renaming', () => {
      // Given: Alpha is dragged over Gamma.
      const { container } = render(<WorkspacesView />);
      const dataTransfer = startDrag('Alpha');
      dispatchDrag(headerButton('Gamma'), 'dragover', dataTransfer);

      // When: Alpha enters inline rename.
      fireEvent.doubleClick(headerButton('Alpha'));

      // Then: the line disappears and drops are ignored.
      expect(screen.getByRole('textbox', { name: 'Rename Alpha' })).toBeInTheDocument();
      expect(indicatorOf(container)).toBeNull();
      dispatchDrag(headerButton('Gamma'), 'drop', dataTransfer);
      expect(window.api.workspace.move).not.toHaveBeenCalled();
    });

    it('clears the line when the hovered project closes and validates the actual drop point', () => {
      // Given: Alpha hovers Gamma.
      const { container } = render(<WorkspacesView />);
      const dataTransfer = startDrag('Alpha');
      dispatchDrag(headerButton('Gamma'), 'dragover', dataTransfer);

      // When: Gamma closes under the pointer.
      act(() => {
        useWorkspaceStore.setState({
          workspaces: [workspace1, alpha, beta, { ...gamma, isOpen: false }],
        });
      });

      // Then: the line disappears.
      expect(indicatorOf(container)).toBeNull();

      // When: the drop lands on Beta's bottom half instead.
      dispatchDrag(headerButton('Beta'), 'drop', dataTransfer, BOTTOM_HALF);

      // Then: the move uses the actual drop point.
      expect(window.api.workspace.move).toHaveBeenCalledExactlyOnceWith({
        workspaceId: alpha.id,
        targetWorkspaceId: beta.id,
        edge: 'after',
      });
    });

    it('uses the drop point when it differs from the last hover', () => {
      // Given: Gamma last hovered the bottom half of Alpha.
      render(<WorkspacesView />);
      const dataTransfer = startDrag('Gamma');
      dispatchDrag(headerButton('Alpha'), 'dragover', dataTransfer, BOTTOM_HALF);

      // When: the drop event reports the top half of Alpha.
      dispatchDrag(headerButton('Alpha'), 'drop', dataTransfer, TOP_HALF);

      // Then: the move follows the drop point.
      expect(window.api.workspace.move).toHaveBeenCalledExactlyOnceWith({
        workspaceId: gamma.id,
        targetWorkspaceId: alpha.id,
        edge: 'before',
      });
    });

    it('ignores portal events and drags that are not workspace drags', () => {
      // Given: a workspace drag is in flight and the workspace menu is open in a portal.
      const { container } = render(<WorkspacesView />);
      fireEvent.contextMenu(headerButton('Beta'));
      const menuItem = screen.getByRole('menuitem', { name: 'Delete Workspace…' });
      expect(container.contains(menuItem)).toBe(false);
      const dataTransfer = startDrag('Alpha');

      // When / Then: a dragover from the portal neither draws nor accepts a drop.
      expect(dispatchDrag(menuItem, 'dragover', dataTransfer)).toBe(true);
      expect(indicatorOf(container)).toBeNull();
      dispatchDrag(menuItem, 'drop', dataTransfer);

      // When / Then: an unrelated drag (e.g. text) over a header is ignored.
      const text = createDataTransfer();
      text.setData('text/plain', 'hello');
      expect(dispatchDrag(headerButton('Gamma'), 'dragover', text)).toBe(true);
      expect(indicatorOf(container)).toBeNull();
      dispatchDrag(headerButton('Gamma'), 'drop', text);
      expect(window.api.workspace.move).not.toHaveBeenCalled();
    });

    it('does not keep drag state across remounts', () => {
      // Given: a drag started in one mounted view, which then unmounts.
      const first = render(<WorkspacesView />);
      const dataTransfer = startDrag('Alpha');
      first.unmount();

      // When: the view mounts again and receives the continuing drag events.
      const { container } = render(<WorkspacesView />);
      expect(dispatchDrag(headerButton('Gamma'), 'dragover', dataTransfer)).toBe(true);
      dispatchDrag(headerButton('Gamma'), 'drop', dataTransfer);

      // Then: nothing is drawn or moved.
      expect(indicatorOf(container)).toBeNull();
      expect(window.api.workspace.move).not.toHaveBeenCalled();
    });

    it('keeps tab and workspace drag indicators separate', () => {
      // Given: the sidebar with projects.
      const { container } = render(<WorkspacesView />);
      const tabIndicators = (): number => container.querySelectorAll('.ring-1, .inset-x-6').length;

      // When: a workspace drag hovers a header, a tab row, and a bottom drop zone.
      const workspaceDrag = startDrag('Alpha');
      dispatchDrag(headerButton('Gamma'), 'dragover', workspaceDrag);
      dispatchDrag(
        screen.getByRole('button', { name: 'gamma-tab (1 pane)' }),
        'dragover',
        workspaceDrag,
      );
      const bottomZone = container.querySelector('[data-workspace-bottom-drop-zone="gamma"]');
      dispatchDrag(bottomZone as HTMLElement, 'dragover', workspaceDrag);
      // Then: only the workspace line is drawn.
      expect(tabIndicators()).toBe(0);
      expect(indicatorOf(container)).toEqual({ workspaceId: gamma.id, edge: 'after' });
      fireEvent.dragEnd(headerButton('Alpha'), { dataTransfer: workspaceDrag });

      // When: a tab drag hovers another project's header.
      const tabDrag = createDataTransfer();
      fireEvent.dragStart(screen.getByRole('button', { name: 'zsh (1 pane)' }), {
        dataTransfer: tabDrag,
      });
      dispatchDrag(headerButton('Gamma'), 'dragover', tabDrag, TOP_HALF);
      // Then: no workspace line is drawn.
      expect(indicatorOf(container)).toBeNull();
      fireEvent.dragEnd(screen.getByRole('button', { name: 'zsh (1 pane)' }), {
        dataTransfer: tabDrag,
      });
      expect(window.api.workspace.move).not.toHaveBeenCalled();
    });
  });

  describe('Pane context menu (Create Tab from Pane)', () => {
    // workspace-1's only tab is a two-pane split with distinct cwds (so pane rows have distinct
    // accessible names), replacing the single-pane workspace-1 fixture used by the outer suite.
    const splitWorkspace: Workspace = {
      id: 'workspace-1',
      name: 'Default',
      kind: 'home',
      isOpen: true,
      rootPath: '/Users/tester',
      tabs: [
        {
          id: 'workspace-1-tab-1',
          name: 'zsh',
          isCustomName: false,
          layout: {
            type: 'split',
            direction: 'vertical',
            ratio: 0.5,
            children: [
              { type: 'leaf', paneId: 'workspace-1-pane-1' },
              { type: 'leaf', paneId: 'workspace-1-pane-2' },
            ],
          },
          activePaneId: 'workspace-1-pane-1',
        },
      ],
      panes: [
        { id: 'workspace-1-pane-1', cwd: '/Users/tester/left' },
        { id: 'workspace-1-pane-2', cwd: '/Users/tester/right' },
      ],
      activeTabId: 'workspace-1-tab-1',
      createdAt: 1,
      updatedAt: 1,
    };

    beforeEach(() => {
      useWorkspaceStore.setState({
        workspaces: [splitWorkspace, workspace2],
        activeWorkspaceId: splitWorkspace.id,
        isLoading: false,
        error: null,
      });
    });

    it('shows an enabled action for a pane in a multi-pane tab', () => {
      // Given: the active workspace's tab has two panes.
      render(<WorkspacesView />);

      // When: the non-active pane row is right-clicked.
      fireEvent.contextMenu(screen.getByRole('button', { name: /right \.\.\.\/tester\/right/ }));

      // Then: the action is shown enabled.
      expect(screen.getByRole('menuitem', { name: 'Create Tab from Pane' })).not.toBeDisabled();
    });

    it('disables the action with a reason for a lone-pane tab', () => {
      // Given: workspace-2's "logs" tab has a single pane.
      render(<WorkspacesView />);

      // When: that lone pane row is right-clicked.
      fireEvent.contextMenu(screen.getByRole('button', { name: /logs \.\.\.\/project\/logs/ }));

      // Then: the action is shown disabled with an explanatory title.
      const item = screen.getByRole('menuitem', { name: 'Create Tab from Pane' });
      expect(item).toBeDisabled();
      expect(item).toHaveAttribute('title', 'At least two panes are required');
    });

    it('disables the action with a reason at the workspace tab limit', () => {
      // Given: the active workspace already has MAX_WORKSPACE_TABS tabs.
      const fillerTabs = Array.from({ length: MAX_WORKSPACE_TABS - 1 }, (_, index) => ({
        id: `filler-${index}`,
        name: `filler-${index}`,
        isCustomName: true,
        layout: { type: 'leaf' as const, paneId: `filler-pane-${index}` },
        activePaneId: `filler-pane-${index}`,
      }));
      const fillerPanes = fillerTabs.map((tab) => ({
        id: tab.activePaneId as string,
        cwd: '/Users/tester',
      }));
      const fullWorkspace: Workspace = {
        ...splitWorkspace,
        tabs: [...splitWorkspace.tabs, ...fillerTabs],
        panes: [...splitWorkspace.panes, ...fillerPanes],
      };
      useWorkspaceStore.setState({
        workspaces: [fullWorkspace, workspace2],
        activeWorkspaceId: fullWorkspace.id,
        isLoading: false,
        error: null,
      });
      render(<WorkspacesView />);

      // When: a pane row in the (still two-pane) original tab is right-clicked.
      fireEvent.contextMenu(screen.getByRole('button', { name: /right \.\.\.\/tester\/right/ }));

      // Then: the action is shown disabled with the tab-limit reason.
      const item = screen.getByRole('menuitem', { name: 'Create Tab from Pane' });
      expect(item).toBeDisabled();
      expect(item).toHaveAttribute('title', 'The workspace has reached the tab limit');
    });

    it('does not change active selection merely by opening the menu', () => {
      // Given: the sidebar shows a lone pane in an inactive workspace's inactive tab.
      render(<WorkspacesView />);

      // When: that pane row is right-clicked.
      fireEvent.contextMenu(screen.getByRole('button', { name: /logs \.\.\.\/project\/logs/ }));

      // Then: no active workspace / tab / pane changes.
      expect(useWorkspaceStore.getState().activeWorkspaceId).toBe('workspace-1');
      const projectWorkspace = useWorkspaceStore
        .getState()
        .workspaces.find((workspace) => workspace.id === 'workspace-2');
      expect(projectWorkspace?.activeTabId).toBe('workspace-2-tab-1');
    });

    it('creates a new tab from the targeted pane and closes the menu', () => {
      // Given: the sidebar shows the active workspace's two-pane tab.
      render(<WorkspacesView />);

      // When: the non-active pane's action is selected.
      fireEvent.contextMenu(screen.getByRole('button', { name: /right \.\.\.\/tester\/right/ }));
      fireEvent.click(screen.getByRole('menuitem', { name: 'Create Tab from Pane' }));

      // Then: a new tab referencing exactly that pane is appended and made active, and the menu
      // closes.
      const updatedWorkspace = useWorkspaceStore
        .getState()
        .workspaces.find((workspace) => workspace.id === 'workspace-1');
      const newTab = updatedWorkspace?.tabs.find((tab) => tab.id !== 'workspace-1-tab-1');
      expect(newTab?.layout).toEqual({ type: 'leaf', paneId: 'workspace-1-pane-2' });
      expect(newTab?.activePaneId).toBe('workspace-1-pane-2');
      expect(updatedWorkspace?.activeTabId).toBe(newTab?.id);
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });

    it('closes the Settings view after the action runs', () => {
      // Given: Settings is open and the sidebar is rendered.
      act(() => {
        useUiStore.getState().openSettings();
      });
      render(<WorkspacesView />);
      expect(useUiStore.getState().activeView).toBe('settings');

      // When: the pane action is selected.
      fireEvent.contextMenu(screen.getByRole('button', { name: /right \.\.\.\/tester\/right/ }));
      fireEvent.click(screen.getByRole('menuitem', { name: 'Create Tab from Pane' }));

      // Then: the main pane returns to the workspace view.
      expect(useUiStore.getState().activeView).toBe('workspace');
      useUiStore.getState().showWorkspaceView();
    });

    it('closes an open pane menu when the tab menu is opened', () => {
      // Given: a pane menu is open on a lone pane.
      render(<WorkspacesView />);
      fireEvent.contextMenu(screen.getByRole('button', { name: /logs \.\.\.\/project\/logs/ }));
      expect(screen.getByRole('menuitem', { name: 'Create Tab from Pane' })).toBeInTheDocument();

      // When: an actionable tab is right-clicked.
      fireEvent.contextMenu(screen.getByRole('button', { name: 'server (2 panes)' }));

      // Then: only the tab menu remains, not the pane menu.
      expect(
        screen.queryByRole('menuitem', { name: 'Create Tab from Pane' }),
      ).not.toBeInTheDocument();
      expect(screen.getByRole('menuitem', { name: 'Move down' })).toBeInTheDocument();
    });

    it('closes an open tab menu when a pane menu is opened', () => {
      // Given: an actionable tab menu is open.
      render(<WorkspacesView />);
      fireEvent.contextMenu(screen.getByRole('button', { name: 'server (2 panes)' }));
      expect(screen.getByRole('menuitem', { name: 'Move down' })).toBeInTheDocument();

      // When: a pane row is right-clicked.
      fireEvent.contextMenu(screen.getByRole('button', { name: /right \.\.\.\/tester\/right/ }));

      // Then: only the pane menu remains, not the tab menu.
      expect(screen.queryByRole('menuitem', { name: 'Move down' })).not.toBeInTheDocument();
      expect(screen.getByRole('menuitem', { name: 'Create Tab from Pane' })).toBeInTheDocument();
    });

    it('does not affect other workspaces', () => {
      // Given: the sidebar shows two workspaces.
      render(<WorkspacesView />);

      // When: a pane is split into a new tab on the active workspace.
      fireEvent.contextMenu(screen.getByRole('button', { name: /right \.\.\.\/tester\/right/ }));
      fireEvent.click(screen.getByRole('menuitem', { name: 'Create Tab from Pane' }));

      // Then: the other workspace's tabs and panes are untouched.
      const otherWorkspace = useWorkspaceStore
        .getState()
        .workspaces.find((workspace) => workspace.id === 'workspace-2');
      expect(otherWorkspace?.tabs.map((tab) => tab.id)).toEqual([
        'workspace-2-tab-1',
        'workspace-2-tab-2',
      ]);
      expect(otherWorkspace?.panes.map((pane) => pane.id)).toEqual([
        'workspace-2-pane-1',
        'workspace-2-pane-2',
        'workspace-2-pane-3',
      ]);
    });
  });
});
