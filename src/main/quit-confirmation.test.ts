import type { BrowserWindow, MessageBoxOptions } from 'electron';
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { DEFAULT_APP_SETTINGS } from '../shared/settings-defaults';
import type { AppSettings } from '../shared/types';
import {
  createQuitDialogOptions,
  isRunningOnlyConditionMet,
  QuitConfirmationController,
} from './quit-confirmation';
import type { RunningProcessEntry } from './quit-running-processes';

type ShowMessageBox = (
  window: BrowserWindow | null,
  options: MessageBoxOptions,
) => Promise<{ response: number }>;

const runningProcess: RunningProcessEntry = {
  command: 'pnpm test',
  location: { workspaceName: 'evermore', tabName: 'zsh' },
};

describe('isRunningOnlyConditionMet', () => {
  it('matches pane and tunnel activity for running-only mode', () => {
    // Given/When/Then: running-only mode prompts when either runtime source is active.
    expect(isRunningOnlyConditionMet(false, [])).toBe(false);
    expect(isRunningOnlyConditionMet(false, ['dev'])).toBe(true);
    expect(isRunningOnlyConditionMet(true, [])).toBe(true);
    expect(isRunningOnlyConditionMet(true, ['dev'])).toBe(true);
  });
});

describe('createQuitDialogOptions', () => {
  it('uses generic copy when nothing is active', () => {
    // Given/When: no running process and no tunnel.
    const options = createQuitDialogOptions([], []);

    // Then: the generic confirmation is shown.
    expect(options.message).toBe('Quit Evermore?');
    expect(options.detail).toBe('Evermore will close.');
  });

  it('adds tab and pane positions after the tab name', () => {
    // Given: a process in a split tab whose name another tab shares.
    const processes: RunningProcessEntry[] = [
      {
        command: 'vim',
        location: { workspaceName: 'evermore', tabName: 'evermore', tabNumber: 2, paneNumber: 1 },
      },
    ];

    // When: the dialog options are built.
    const options = createQuitDialogOptions(processes, []);

    // Then: both positions are listed together.
    expect(options.detail?.split('\n')[0]).toBe('• vim — evermore › evermore (tab 2, pane 1)');
  });

  it('lists each process with its location and each tunnel alias', () => {
    // Given: processes in a single-pane tab, a split tab, an unknown pane, and one tunnel.
    const processes: RunningProcessEntry[] = [
      { command: 'pnpm run dev', location: { workspaceName: 'evermore', tabName: 'server' } },
      { command: 'claude', location: { workspaceName: 'home', tabName: 'zsh', paneNumber: 2 } },
      { command: 'vim', location: null },
    ];

    // When: the dialog options are built.
    const options = createQuitDialogOptions(processes, ['bastion']);

    // Then: the detail lists every item before the consequence sentence.
    expect(options.message).toBe('Terminal processes and SSH tunnels are still active.');
    expect(options.detail).toBe(
      [
        '• pnpm run dev — evermore › server',
        '• claude — home › zsh (pane 2)',
        '• vim — unknown location',
        '• SSH tunnel: bastion',
        '',
        'Quitting will close Evermore, stop running terminal sessions, and close active SSH tunnels.',
      ].join('\n'),
    );
  });

  it('caps the list and reports how many items were left out', () => {
    // Given: more running processes than the dialog lists.
    const processes = Array.from({ length: 7 }, (_, index) => ({
      command: `job-${index + 1}`,
      location: null,
    }));

    // When: the dialog options are built.
    const options = createQuitDialogOptions(processes, []);

    // Then: four items are shown and the overflow line counts the remaining three.
    expect(options.message).toBe('7 terminal processes are still running.');
    expect(options.detail?.split('\n').slice(0, 5)).toEqual([
      '• job-1 — unknown location',
      '• job-2 — unknown location',
      '• job-3 — unknown location',
      '• job-4 — unknown location',
      '…and 3 more',
    ]);
  });

  it('shortens long labels and keeps each item on one line', () => {
    // Given: a long multi-line command and a long workspace name.
    const command = `node ${'x'.repeat(80)}\n--flag`;
    const processes: RunningProcessEntry[] = [
      { command, location: { workspaceName: 'w'.repeat(40), tabName: 'zsh' } },
    ];

    // When: the dialog options are built.
    const options = createQuitDialogOptions(processes, []);

    // Then: the command and workspace name are truncated with an ellipsis.
    const firstLine = options.detail?.split('\n')[0];
    expect(firstLine).toBe(`• node ${'x'.repeat(54)}… — ${'w'.repeat(29)}… › zsh`);
  });

  it('counts multiple tunnels when only tunnels are active', () => {
    // Given/When: two active tunnels and no running process.
    const options = createQuitDialogOptions([], ['a', 'b']);

    // Then: the message counts the tunnels.
    expect(options.message).toBe('2 SSH tunnels are still active.');
  });
});

// The prompt chains several promises (listing, then the dialog); a macrotask drains all of them.
function flushPromises(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

describe('QuitConfirmationController', () => {
  let settings: AppSettings;
  let processes: RunningProcessEntry[];
  let cleanup: ReturnType<typeof vi.fn<() => void>>;
  let hasRunningProcess: ReturnType<typeof vi.fn<() => boolean>>;
  let listActiveTunnelAliases: ReturnType<typeof vi.fn<() => string[]>>;
  let listRunningProcesses: ReturnType<typeof vi.fn<() => Promise<RunningProcessEntry[]>>>;
  let requestQuit: ReturnType<typeof vi.fn<() => void>>;
  let showMessageBox: ReturnType<typeof vi.fn<ShowMessageBox>>;
  let preventDefault: ReturnType<typeof vi.fn<() => void>>;

  beforeEach(() => {
    settings = {
      ...DEFAULT_APP_SETTINGS,
      app: { ...DEFAULT_APP_SETTINGS.app, quitConfirm: 'running-only' },
    };
    processes = [runningProcess];
    cleanup = vi.fn();
    hasRunningProcess = vi.fn(() => processes.length > 0);
    listActiveTunnelAliases = vi.fn(() => []);
    listRunningProcesses = vi.fn(() => Promise.resolve(processes));
    requestQuit = vi.fn();
    showMessageBox = vi.fn(() => Promise.resolve({ response: 1 }));
    preventDefault = vi.fn();
  });

  function createController(): QuitConfirmationController {
    return new QuitConfirmationController({
      cleanup,
      getSettings: () => settings,
      getWindow: () => null,
      hasRunningProcess,
      listActiveTunnelAliases,
      listRunningProcesses,
      requestQuit,
      showMessageBox,
    });
  }

  it('allows quit immediately when no confirmation is needed', () => {
    // Given: quit confirmation is disabled.
    settings = { ...settings, app: { ...settings.app, quitConfirm: 'never' } };
    const controller = createController();

    // When: Electron emits before-quit.
    controller.handleBeforeQuit({ preventDefault });

    // Then: shutdown cleanup runs and no prompt is shown.
    expect(preventDefault).not.toHaveBeenCalled();
    expect(cleanup).toHaveBeenCalledOnce();
    expect(showMessageBox).not.toHaveBeenCalled();
  });

  it('cancels quit when the user dismisses the prompt', async () => {
    // Given: confirmation is required and the user chooses Cancel.
    const controller = createController();

    // When: Electron emits before-quit.
    controller.handleBeforeQuit({ preventDefault });
    await flushPromises();

    // Then: the quit is prevented and cleanup does not run.
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(cleanup).not.toHaveBeenCalled();
    expect(requestQuit).not.toHaveBeenCalled();
  });

  it('cleans up and re-requests quit when the user confirms', async () => {
    // Given: confirmation is required and the user chooses Quit.
    showMessageBox = vi.fn(() => Promise.resolve({ response: 0 }));
    const controller = createController();

    // When: Electron emits before-quit.
    controller.handleBeforeQuit({ preventDefault });
    await flushPromises();

    // Then: runtime cleanup runs before app.quit is requested again.
    expect(cleanup).toHaveBeenCalledOnce();
    expect(requestQuit).toHaveBeenCalledOnce();
  });

  it.each([
    {
      expectedDetail:
        '• pnpm test — evermore › zsh\n\nQuitting will close Evermore and stop any running terminal sessions.',
      expectedMessage: 'A terminal process is still running.',
      name: 'pane only',
      runningProcesses: [runningProcess],
      tunnelAliases: [],
    },
    {
      expectedDetail:
        '• SSH tunnel: dev\n\nQuitting will close Evermore and stop any active SSH tunnels.',
      expectedMessage: 'An SSH tunnel is still active.',
      name: 'tunnel only',
      runningProcesses: [],
      tunnelAliases: ['dev'],
    },
    {
      expectedDetail:
        '• pnpm test — evermore › zsh\n• SSH tunnel: dev\n\nQuitting will close Evermore, stop running terminal sessions, and close active SSH tunnels.',
      expectedMessage: 'Terminal processes and SSH tunnels are still active.',
      name: 'pane and tunnel',
      runningProcesses: [runningProcess],
      tunnelAliases: ['dev'],
    },
  ])('uses running-only dialog copy for $name', async (scenario) => {
    // Given: the current runtime snapshot requires a running-only prompt.
    processes = scenario.runningProcesses;
    listActiveTunnelAliases = vi.fn(() => scenario.tunnelAliases);
    const controller = createController();

    // When: Electron emits before-quit.
    controller.handleBeforeQuit({ preventDefault });
    await flushPromises();

    // Then: the dialog copy lists the active runtime sources.
    expect(showMessageBox).toHaveBeenCalledWith(
      null,
      expect.objectContaining({
        detail: scenario.expectedDetail,
        message: scenario.expectedMessage,
      }),
    );
  });

  it('uses generic dialog copy in always mode when nothing is active', async () => {
    // Given: always mode prompts even when no pane or tunnel is active.
    settings = { ...settings, app: { ...settings.app, quitConfirm: 'always' } };
    processes = [];
    const controller = createController();

    // When: Electron emits before-quit.
    controller.handleBeforeQuit({ preventDefault });
    await flushPromises();

    // Then: the prompt avoids runtime-specific copy.
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(showMessageBox).toHaveBeenCalledWith(
      null,
      expect.objectContaining({ detail: 'Evermore will close.', message: 'Quit Evermore?' }),
    );
  });

  it('lists active processes and tunnels in always mode', async () => {
    // Given: always mode while a process and a tunnel are active.
    settings = { ...settings, app: { ...settings.app, quitConfirm: 'always' } };
    listActiveTunnelAliases = vi.fn(() => ['dev']);
    const controller = createController();

    // When: Electron emits before-quit.
    controller.handleBeforeQuit({ preventDefault });
    await flushPromises();

    // Then: the prompt shows the same list as running-only mode.
    expect(showMessageBox).toHaveBeenCalledWith(
      null,
      expect.objectContaining({
        message: 'Terminal processes and SSH tunnels are still active.',
        detail: expect.stringContaining('• pnpm test — evermore › zsh\n• SSH tunnel: dev'),
      }),
    );
  });

  it('skips listing in running-only mode when nothing is active', () => {
    // Given: running-only mode with no running process and no tunnel.
    processes = [];
    const controller = createController();

    // When: Electron emits before-quit.
    controller.handleBeforeQuit({ preventDefault });

    // Then: quit continues synchronously without asking the renderer for locations.
    expect(preventDefault).not.toHaveBeenCalled();
    expect(cleanup).toHaveBeenCalledOnce();
    expect(listRunningProcesses).not.toHaveBeenCalled();
  });

  it('still prompts when listing running processes fails', async () => {
    // Given: a running process whose details cannot be listed.
    listRunningProcesses = vi.fn(() => Promise.reject(new Error('lookup failed')));
    const controller = createController();

    // When: Electron emits before-quit.
    controller.handleBeforeQuit({ preventDefault });
    await flushPromises();

    // Then: the quit stays on hold behind a generic confirmation.
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(showMessageBox).toHaveBeenCalledWith(
      null,
      expect.objectContaining({ message: 'Quit Evermore?' }),
    );
  });

  it('does not re-evaluate runtime state while a prompt is open', async () => {
    // Given: a quit prompt is already being shown.
    showMessageBox = vi.fn(() => new Promise(() => undefined));
    const controller = createController();

    // When: Electron emits before-quit twice before the dialog resolves.
    controller.handleBeforeQuit({ preventDefault });
    controller.handleBeforeQuit({ preventDefault });
    await flushPromises();

    // Then: the second event is still cancelled, but the original snapshot is reused.
    expect(preventDefault).toHaveBeenCalledTimes(2);
    expect(listRunningProcesses).toHaveBeenCalledOnce();
    expect(listActiveTunnelAliases).toHaveBeenCalledOnce();
    expect(showMessageBox).toHaveBeenCalledOnce();
  });

  it('skips runtime evaluation after the user has confirmed quit', async () => {
    // Given: the user has already accepted the confirmation prompt.
    showMessageBox = vi.fn(() => Promise.resolve({ response: 0 }));
    const controller = createController();
    controller.handleBeforeQuit({ preventDefault });
    await flushPromises();
    cleanup.mockClear();
    listRunningProcesses.mockClear();
    listActiveTunnelAliases.mockClear();

    // When: Electron emits the second before-quit produced by app.quit().
    controller.handleBeforeQuit({ preventDefault });

    // Then: cleanup runs without rebuilding the runtime snapshot.
    expect(cleanup).toHaveBeenCalledOnce();
    expect(listRunningProcesses).not.toHaveBeenCalled();
    expect(listActiveTunnelAliases).not.toHaveBeenCalled();
  });

  it('cancels quit and resets prompt state when the dialog fails', async () => {
    // Given: Electron fails to show the confirmation dialog.
    showMessageBox = vi.fn(() => Promise.reject(new Error('dialog unavailable')));
    const controller = createController();

    // When: Electron emits before-quit.
    controller.handleBeforeQuit({ preventDefault });
    await flushPromises();

    // Then: quit remains cancelled and a later quit attempt can show the prompt again.
    expect(cleanup).not.toHaveBeenCalled();
    expect(requestQuit).not.toHaveBeenCalled();
    controller.handleBeforeQuit({ preventDefault });
    await flushPromises();
    expect(showMessageBox).toHaveBeenCalledTimes(2);
  });

  describe('isQuitting', () => {
    it('is false before any quit attempt', () => {
      // Given/When: a freshly created controller.
      const controller = createController();

      // Then: window closes are not treated as part of a quit.
      expect(controller.isQuitting()).toBe(false);
    });

    it('becomes true when before-quit is allowed without a prompt', () => {
      // Given: no confirmation is required.
      settings = { ...settings, app: { ...settings.app, quitConfirm: 'never' } };
      const controller = createController();

      // When: Electron emits before-quit.
      controller.handleBeforeQuit({ preventDefault });

      // Then: the quit is committed before Electron starts closing windows.
      expect(controller.isQuitting()).toBe(true);
    });

    it('stays false while the prompt is open and after it is cancelled', async () => {
      // Given: confirmation is required and the user will choose Cancel.
      const controller = createController();

      // When: Electron emits before-quit and the prompt resolves.
      controller.handleBeforeQuit({ preventDefault });
      expect(controller.isQuitting()).toBe(false);
      await flushPromises();

      // Then: a cancelled quit keeps intercepting window closes.
      expect(controller.isQuitting()).toBe(false);
    });

    it('becomes true on the before-quit re-emitted after confirmation', async () => {
      // Given: the user accepts the confirmation prompt.
      showMessageBox = vi.fn(() => Promise.resolve({ response: 0 }));
      const controller = createController();
      controller.handleBeforeQuit({ preventDefault });
      await flushPromises();

      // When: Electron emits the second before-quit produced by app.quit().
      controller.handleBeforeQuit({ preventDefault });

      // Then: the quit is committed.
      expect(controller.isQuitting()).toBe(true);
    });
  });
});
