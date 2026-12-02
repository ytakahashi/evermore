import type { TerminalFindController } from '../components/terminal/terminal-find';

/** One logical line of a terminal buffer, with soft-wrapped rows joined back together. */
export interface LogicalLine {
  /** Buffer line index of the first physical row. */
  startLine: number;
  /** Text with soft-wrapped rows joined without a newline. */
  text: string;
}

/** A completed shell command of one pane, positioned in that pane's normal buffer. */
export interface PaneCommandRecord {
  id: string;
  command: string;
  exitCode: number | null;
  /** Epoch milliseconds when the command finished. */
  completedAt: number;
  /** Buffer lines from the prompt start (inclusive) to the first output line (exclusive). */
  promptRange: { startLine: number; endLine: number };
}

/** Search entry points one mounted pane exposes to renderer-wide search UI. */
export interface PaneSearchSource {
  /** Whether the pane can currently reveal a result from the normal buffer. */
  isNormalBufferActive(): boolean;
  /** Reads the normal buffer, even while an alternate screen is shown; the result is a snapshot. */
  readLogicalLines(): readonly LogicalLine[];
  /** Completed commands still present in the normal buffer, oldest first. */
  getCommands(): readonly PaneCommandRecord[];
  /** Selects and reveals a command block; returns false when it is gone or cannot be shown. */
  selectCommand(id: string): boolean;
  find: TerminalFindController;
}

/**
 * Registry of the search sources of mounted panes, keyed by pane id.
 *
 * Constraint: scrollback text reached through these sources must stay in the renderer. Do not
 * send it over IPC, log it, or persist it; panes routinely display tokens and passwords.
 *
 * Kept separate from `terminalHostRegistry`, which moves xterm roots between display surfaces:
 * this registry only answers search requests and never changes where a terminal is shown.
 */
export interface PaneSearchRegistry {
  subscribe: (listener: () => void) => () => void;
  getSource: (paneId: string) => PaneSearchSource | undefined;
  register: (paneId: string, source: PaneSearchSource) => () => void;
}

/** Creates an isolated registry; production code uses {@link paneSearchRegistry}. */
export function createPaneSearchRegistry(): PaneSearchRegistry {
  // Wrapping each registration keeps cleanup identity unique even if a source object is reused.
  const registrations = new Map<string, { source: PaneSearchSource }>();
  const listeners = new Set<() => void>();

  const notify = (): void => {
    for (const listener of listeners) listener();
  };

  return {
    /** Subscribes to sources being registered, replaced, or removed. */
    subscribe(this: void, listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Returns a stable snapshot until this pane's source is registered or removed. */
    getSource(paneId: string): PaneSearchSource | undefined {
      return registrations.get(paneId)?.source;
    },
    /** Registers after xterm opens; stale cleanup cannot remove a replacement source. */
    register(paneId: string, source: PaneSearchSource): () => void {
      const registration = { source };
      registrations.set(paneId, registration);
      notify();
      return () => {
        if (registrations.get(paneId) !== registration) return;
        registrations.delete(paneId);
        notify();
      };
    },
  };
}

/** Production registry shared by terminal owners and search UI. */
export const paneSearchRegistry = createPaneSearchRegistry();
