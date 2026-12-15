import { describe, expect, it, vi } from 'vite-plus/test';
import type { PaneRuntimeInfo, Tab, Workspace } from '../shared/types';
import { listRunningProcesses, resolvePaneLocation } from './quit-running-processes';

function createTab(overrides: Partial<Tab> & Pick<Tab, 'id' | 'layout'>): Tab {
  return {
    name: overrides.id,
    isCustomName: false,
    activePaneId: null,
    ...overrides,
  };
}

function createWorkspace(
  overrides: Partial<Workspace> & Pick<Workspace, 'id' | 'tabs'>,
): Workspace {
  return {
    name: overrides.id,
    kind: 'project',
    isOpen: true,
    rootPath: '/Users/tester/project',
    panes: [],
    activeTabId: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function createPaneInfo(
  overrides: Partial<PaneRuntimeInfo> & Pick<PaneRuntimeInfo, 'ptyId'>,
): PaneRuntimeInfo {
  return {
    processActivity: 'running',
    foregroundSession: { kind: 'other' },
    integration: { shell: false, protocols: [], lastSequenceAt: 0, stale: false },
    observedAt: 1,
    ...overrides,
  };
}

const workspaces: Workspace[] = [
  createWorkspace({
    id: 'home',
    name: 'home',
    kind: 'home',
    tabs: [createTab({ id: 'tab-home', name: 'zsh', layout: { type: 'leaf', paneId: 'pane-a' } })],
  }),
  createWorkspace({
    id: 'evermore',
    name: 'evermore',
    tabs: [
      createTab({
        id: 'tab-split',
        name: 'server',
        layout: {
          type: 'split',
          direction: 'horizontal',
          ratio: 0.5,
          children: [
            { type: 'leaf', paneId: 'pane-b' },
            {
              type: 'split',
              direction: 'vertical',
              ratio: 0.5,
              children: [
                { type: 'leaf', paneId: 'pane-c' },
                { type: 'leaf', paneId: 'pane-d' },
              ],
            },
          ],
        },
      }),
    ],
  }),
];

describe('resolvePaneLocation', () => {
  it('omits the pane number when the tab holds a single pane', () => {
    // Given/When: a pane that is the only leaf of its tab.
    const location = resolvePaneLocation(workspaces, 'pane-a');

    // Then: workspace and tab names are enough to identify it.
    expect(location).toEqual({ workspaceName: 'home', tabName: 'zsh' });
  });

  it('numbers panes of a split tab in layout order', () => {
    // Given/When: panes nested at different depths of a split tab.
    const first = resolvePaneLocation(workspaces, 'pane-b');
    const third = resolvePaneLocation(workspaces, 'pane-d');

    // Then: numbering follows the depth-first leaf order.
    expect(first).toEqual({ workspaceName: 'evermore', tabName: 'server', paneNumber: 1 });
    expect(third).toEqual({ workspaceName: 'evermore', tabName: 'server', paneNumber: 3 });
  });

  it('adds the tab bar position when another tab has the same name', () => {
    // Given: a workspace with two tabs that share the default name.
    const duplicated = [
      createWorkspace({
        id: 'evermore',
        tabs: [
          createTab({ id: 'tab-1', name: 'evermore', layout: { type: 'leaf', paneId: 'pane-1' } }),
          createTab({ id: 'tab-2', name: 'evermore', layout: { type: 'leaf', paneId: 'pane-2' } }),
          createTab({ id: 'tab-3', name: 'logs', layout: { type: 'leaf', paneId: 'pane-3' } }),
        ],
      }),
    ];

    // When: panes in a duplicated and a unique tab are located.
    const duplicate = resolvePaneLocation(duplicated, 'pane-2');
    const unique = resolvePaneLocation(duplicated, 'pane-3');

    // Then: only the duplicated tab name carries its position.
    expect(duplicate).toEqual({ workspaceName: 'evermore', tabName: 'evermore', tabNumber: 2 });
    expect(unique).toEqual({ workspaceName: 'evermore', tabName: 'logs' });
  });

  it('returns null for a pane that is not in any layout', () => {
    // Given/When/Then: an unknown pane id has no location.
    expect(resolvePaneLocation(workspaces, 'pane-missing')).toBeNull();
  });
});

describe('listRunningProcesses', () => {
  it('lists only running panes with their command and location', () => {
    // Given: one running pane, one idle pane, and a PTY-to-pane mapping.
    const paneIds = new Map([
      ['pty-1', 'pane-c'],
      ['pty-2', 'pane-a'],
    ]);
    const paneInfo = [
      createPaneInfo({ ptyId: 'pty-1', foregroundCommand: 'pnpm run dev' }),
      createPaneInfo({
        ptyId: 'pty-2',
        processActivity: 'idle',
        foregroundSession: { kind: 'none' },
      }),
    ];

    // When: the quit confirmation snapshot is built.
    const entries = listRunningProcesses({
      paneInfo,
      getPaneId: (ptyId) => paneIds.get(ptyId),
      loadWorkspaces: () => workspaces,
    });

    // Then: only the running pane is listed, located by its current tab.
    expect(entries).toEqual([
      {
        command: 'pnpm run dev',
        location: { workspaceName: 'evermore', tabName: 'server', paneNumber: 2 },
      },
    ]);
  });

  it('keeps a running pane whose location cannot be resolved', () => {
    // Given: a PTY without a pane id and a PTY whose pane is missing from saved layouts.
    const paneIds = new Map([['pty-2', 'pane-missing']]);
    const paneInfo = [
      createPaneInfo({ ptyId: 'pty-1', foregroundCommand: 'vim' }),
      createPaneInfo({ ptyId: 'pty-2', foregroundCommand: 'top' }),
    ];

    // When: the quit confirmation snapshot is built.
    const entries = listRunningProcesses({
      paneInfo,
      getPaneId: (ptyId) => paneIds.get(ptyId),
      loadWorkspaces: () => workspaces,
    });

    // Then: both are still listed so the dialog count stays accurate.
    expect(entries).toEqual([
      { command: 'vim', location: null },
      { command: 'top', location: null },
    ]);
  });

  it('does not load workspaces when no running pane has a pane id', () => {
    // Given: running PTYs created without pane ids.
    const loadWorkspaces = vi.fn(() => workspaces);
    const paneInfo = [createPaneInfo({ ptyId: 'pty-1', foregroundCommand: 'vim' })];

    // When: the quit confirmation snapshot is built.
    listRunningProcesses({ paneInfo, getPaneId: () => undefined, loadWorkspaces });

    // Then: the workspace file is never read.
    expect(loadWorkspaces).not.toHaveBeenCalled();
  });

  it('lists processes with unknown locations when workspaces fail to load', () => {
    // Given: a running pane and a workspace store that throws.
    const error = new Error('invalid JSON');
    const onWorkspaceLoadError = vi.fn<(error: unknown) => void>();
    const paneInfo = [createPaneInfo({ ptyId: 'pty-1', foregroundCommand: 'vim' })];

    // When: the quit confirmation snapshot is built.
    const entries = listRunningProcesses({
      paneInfo,
      getPaneId: () => 'pane-a',
      loadWorkspaces: () => {
        throw error;
      },
      onWorkspaceLoadError,
    });

    // Then: the error is reported and the process is still listed.
    expect(entries).toEqual([{ command: 'vim', location: null }]);
    expect(onWorkspaceLoadError).toHaveBeenCalledWith(error);
  });

  it.each([
    {
      name: 'an in-flight shell-integration command',
      overrides: { command: { line: 'make build', source: 'shell-integration' as const } },
      expected: 'make build',
    },
    {
      name: 'a finished command',
      overrides: {
        command: { line: 'make build', finishedAt: 2, source: 'shell-integration' as const },
      },
      expected: 'Unknown process',
    },
    { name: 'no command information', overrides: {}, expected: 'Unknown process' },
  ])('falls back without a foreground command when there is $name', ({ overrides, expected }) => {
    // Given: a running pane whose foreground command is not known.
    const paneInfo = [createPaneInfo({ ptyId: 'pty-1', ...overrides })];

    // When: the quit confirmation snapshot is built.
    const entries = listRunningProcesses({
      paneInfo,
      getPaneId: () => undefined,
      loadWorkspaces: () => workspaces,
    });

    // Then: only an in-flight command stands in for the foreground command.
    expect(entries[0]?.command).toBe(expected);
  });
});
