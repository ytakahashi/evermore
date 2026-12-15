import type { BrowserWindow, MessageBoxOptions } from 'electron';
import type { AppSettings } from '../shared/types';
import type { PaneLocation, RunningProcessEntry } from './quit-running-processes';

interface BeforeQuitEvent {
  preventDefault: () => void;
}

interface QuitConfirmationControllerOptions {
  cleanup: () => void;
  getSettings: () => AppSettings;
  getWindow: () => BrowserWindow | null;
  /** Cheap synchronous check used to decide whether `running-only` needs a prompt at all. */
  hasRunningProcess: () => boolean;
  /** Aliases of SSH tunnels that are starting or running. */
  listActiveTunnelAliases: () => string[];
  /**
   * Lists running processes with their locations. Asynchronous because it may first wait for the
   * renderer to persist pending layout changes; it must settle even when the renderer does not.
   */
  listRunningProcesses: () => Promise<RunningProcessEntry[]>;
  requestQuit: () => void;
  showMessageBox: (
    window: BrowserWindow | null,
    options: MessageBoxOptions,
  ) => Promise<{ response: number }>;
}

// The native dialog grows with its text, so cap both the number of lines and each label's length
// to keep the buttons on screen when many panes are busy or a command line is long.
const MAX_LISTED_ITEMS = 5;
const MAX_COMMAND_LENGTH = 60;
const MAX_NAME_LENGTH = 30;

/**
 * Returns whether `running-only` mode has runtime activity that needs confirmation.
 */
export function isRunningOnlyConditionMet(
  hasRunningProcess: boolean,
  activeTunnelAliases: readonly string[],
): boolean {
  return hasRunningProcess || activeTunnelAliases.length > 0;
}

function truncate(text: string, maxLength: number): string {
  // Collapse whitespace first so a stray newline or tab cannot break the one-line-per-item layout.
  const singleLine = text.replace(/\s+/g, ' ').trim();
  return singleLine.length > maxLength ? `${singleLine.slice(0, maxLength - 1)}…` : singleLine;
}

function formatLocation(location: PaneLocation | null): string {
  if (!location) {
    return 'unknown location';
  }

  const base = `${truncate(location.workspaceName, MAX_NAME_LENGTH)} › ${truncate(location.tabName, MAX_NAME_LENGTH)}`;
  const positions = [
    ...(location.tabNumber === undefined ? [] : [`tab ${location.tabNumber}`]),
    ...(location.paneNumber === undefined ? [] : [`pane ${location.paneNumber}`]),
  ];
  return positions.length === 0 ? base : `${base} (${positions.join(', ')})`;
}

function formatItemList(
  runningProcesses: readonly RunningProcessEntry[],
  activeTunnelAliases: readonly string[],
): string {
  const lines = [
    ...runningProcesses.map(
      (entry) =>
        `• ${truncate(entry.command, MAX_COMMAND_LENGTH)} — ${formatLocation(entry.location)}`,
    ),
    ...activeTunnelAliases.map((alias) => `• SSH tunnel: ${truncate(alias, MAX_NAME_LENGTH)}`),
  ];

  if (lines.length <= MAX_LISTED_ITEMS) {
    return lines.join('\n');
  }

  // Reserve one line for the overflow note so the dialog never exceeds MAX_LISTED_ITEMS lines.
  const shown = lines.slice(0, MAX_LISTED_ITEMS - 1);
  return [...shown, `…and ${lines.length - shown.length} more`].join('\n');
}

function createGenericDialogOptions(): MessageBoxOptions {
  return {
    type: 'warning',
    buttons: ['Quit Evermore', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    title: 'Quit Evermore?',
    message: 'Quit Evermore?',
    detail: 'Evermore will close.',
    noLink: true,
  };
}

function createRunningOnlyMessage(processCount: number, tunnelCount: number): string {
  if (processCount > 0 && tunnelCount > 0) {
    return 'Terminal processes and SSH tunnels are still active.';
  }

  if (tunnelCount > 0) {
    return tunnelCount === 1
      ? 'An SSH tunnel is still active.'
      : `${tunnelCount} SSH tunnels are still active.`;
  }

  return processCount === 1
    ? 'A terminal process is still running.'
    : `${processCount} terminal processes are still running.`;
}

function createRunningOnlyConsequence(processCount: number, tunnelCount: number): string {
  if (processCount > 0 && tunnelCount > 0) {
    return 'Quitting will close Evermore, stop running terminal sessions, and close active SSH tunnels.';
  }

  if (tunnelCount > 0) {
    return 'Quitting will close Evermore and stop any active SSH tunnels.';
  }

  return 'Quitting will close Evermore and stop any running terminal sessions.';
}

/**
 * Builds the quit dialog. When anything is still active it is listed, so the user can decide
 * whether to cancel and go back to it; otherwise the generic copy is used.
 */
export function createQuitDialogOptions(
  runningProcesses: readonly RunningProcessEntry[],
  activeTunnelAliases: readonly string[],
): MessageBoxOptions {
  const processCount = runningProcesses.length;
  const tunnelCount = activeTunnelAliases.length;
  if (processCount === 0 && tunnelCount === 0) {
    return createGenericDialogOptions();
  }

  return {
    ...createGenericDialogOptions(),
    message: createRunningOnlyMessage(processCount, tunnelCount),
    detail: `${formatItemList(runningProcesses, activeTunnelAliases)}\n\n${createRunningOnlyConsequence(processCount, tunnelCount)}`,
  };
}

/**
 * Coordinates the Cmd+Q confirmation dialog and shutdown cleanup.
 */
export class QuitConfirmationController {
  private readonly cleanup: () => void;
  private readonly getSettings: () => AppSettings;
  private readonly getWindow: () => BrowserWindow | null;
  private readonly hasRunningProcess: () => boolean;
  private readonly listActiveTunnelAliases: () => string[];
  private readonly listRunningProcesses: () => Promise<RunningProcessEntry[]>;
  private readonly requestQuit: () => void;
  private readonly showMessageBox: (
    window: BrowserWindow | null,
    options: MessageBoxOptions,
  ) => Promise<{ response: number }>;
  private confirmedQuit = false;
  private promptOpen = false;
  private quitting = false;

  public constructor(options: QuitConfirmationControllerOptions) {
    this.cleanup = options.cleanup;
    this.getSettings = options.getSettings;
    this.getWindow = options.getWindow;
    this.hasRunningProcess = options.hasRunningProcess;
    this.listActiveTunnelAliases = options.listActiveTunnelAliases;
    this.listRunningProcesses = options.listRunningProcesses;
    this.requestQuit = options.requestQuit;
    this.showMessageBox = options.showMessageBox;
  }

  /**
   * Returns whether a `before-quit` has been allowed to continue.
   *
   * Electron emits `before-quit` before it starts closing windows, so window `close` handlers can
   * consult this to let a committed quit through instead of intercepting it.
   */
  public isQuitting(): boolean {
    return this.quitting;
  }

  /**
   * Handles Electron's `before-quit` event. Cleanup runs only once the quit is allowed to continue.
   */
  public handleBeforeQuit(event: BeforeQuitEvent): void {
    if (this.confirmedQuit) {
      this.allowQuit();
      return;
    }

    if (this.promptOpen) {
      event.preventDefault();
      return;
    }

    const mode = this.getSettings().app.quitConfirm;
    if (mode === 'never') {
      this.allowQuit();
      return;
    }

    const activeTunnelAliases = this.listActiveTunnelAliases();
    if (
      mode === 'running-only' &&
      !isRunningOnlyConditionMet(this.hasRunningProcess(), activeTunnelAliases)
    ) {
      this.allowQuit();
      return;
    }

    // `before-quit` must be cancelled synchronously, so the decision above uses only synchronous
    // checks; the detailed list is gathered while the quit is already on hold.
    event.preventDefault();
    this.promptOpen = true;
    void this.listRunningProcesses()
      .catch((_error: unknown): RunningProcessEntry[] => {
        // Listing is informational; failing to build it must still show a confirmation.
        return [];
      })
      .then((runningProcesses) =>
        this.showMessageBox(
          this.getWindow(),
          createQuitDialogOptions(runningProcesses, activeTunnelAliases),
        ),
      )
      .then((result) => {
        this.promptOpen = false;
        if (result.response !== 0) {
          return;
        }

        this.confirmedQuit = true;
        this.cleanup();
        this.requestQuit();
      })
      .catch((_error: unknown) => {
        // Treat dialog failures as a cancelled quit so the next before-quit can retry the prompt.
        this.promptOpen = false;
      });
  }

  private allowQuit(): void {
    this.quitting = true;
    this.cleanup();
  }
}
