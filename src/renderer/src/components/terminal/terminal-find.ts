import type { ISearchDecorationOptions, ISearchOptions } from '@xterm/addon-search';
import type { IBufferRange, IDisposable, IEvent } from '@xterm/xterm';

/** Match toggles shown in the Find bar. All off means case-insensitive substring matching. */
export interface TerminalFindOptions {
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
}

/** Immutable snapshot of one pane's find state, suitable for `useSyncExternalStore`. */
export interface TerminalFindState {
  isOpen: boolean;
  query: string;
  options: TerminalFindOptions;
  /** -1 when there is no current match, including when it lies past the result limit. */
  resultIndex: number;
  resultCount: number;
  /** True when the search stopped counting at the result limit, so more matches may exist. */
  isResultCountCapped: boolean;
  /** Set when the query is not a valid regular expression while the regex toggle is on. */
  error: 'invalid-regex' | null;
  /**
   * True from an `open()` call until the Find bar focuses its input and calls
   * {@link TerminalFindController.acknowledgeInputFocus}. A flag rather than a counter, so a bar
   * that mounts later on another surface does not take focus for a request already handled.
   */
  isInputFocusRequested: boolean;
}

/** Request accepted by {@link TerminalFindController.open}. */
export interface TerminalFindOpenRequest {
  /** Replaces the query. When omitted, a single-line terminal selection seeds a closed bar. */
  query?: string;
  /** Selects the match closest to the end of the buffer instead of the next one. */
  fromEnd?: boolean;
  /** Turns every match toggle off before searching. */
  resetOptions?: boolean;
}

/** The subset of `SearchAddon` the controller drives; tests substitute a fake. */
export interface TerminalFindSearchAddon extends IDisposable {
  findNext(term: string, searchOptions?: ISearchOptions): boolean;
  findPrevious(term: string, searchOptions?: ISearchOptions): boolean;
  clearDecorations(): void;
  readonly onDidChangeResults: IEvent<{ resultIndex: number; resultCount: number }>;
}

/** The subset of xterm's `Terminal` the controller needs. */
export interface TerminalFindTerminal {
  getSelection(): string;
  getSelectionPosition(): IBufferRange | undefined;
  clearSelection(): void;
  focus(): void;
  /** Fires when xterm switches between the normal and alternate buffers. */
  onBufferChange(listener: () => void): IDisposable;
}

export interface TerminalFindControllerOptions {
  terminal: TerminalFindTerminal;
  /**
   * Creates a `SearchAddon` already loaded into the terminal. The controller disposes it on close
   * and on buffer switches, and creates a fresh one for the next search.
   */
  createAddon: () => TerminalFindSearchAddon;
  /** Must equal the `highlightLimit` each addon is created with; counts stop there. */
  resultLimit: number;
  /** Delay between typing and searching. The addon rescans the whole buffer per search. */
  queryDebounceMs?: number;
}

/** Default `highlightLimit` for the panes' `SearchAddon`, matching the addon's own default. */
export const TERMINAL_FIND_RESULT_LIMIT = 1000;

const DEFAULT_QUERY_DEBOUNCE_MS = 150;

const DEFAULT_FIND_OPTIONS: TerminalFindOptions = {
  caseSensitive: false,
  wholeWord: false,
  regex: false,
};

// The addon reports result changes only when decorations are passed, so every search sends them.
// Backgrounds must be #RRGGBB; colors follow the terminal theme's yellow and brand magenta.
const FIND_DECORATIONS: ISearchDecorationOptions = {
  matchBackground: '#4A3B12',
  matchBorder: '#FBBF24',
  matchOverviewRuler: '#FBBF24',
  activeMatchBackground: '#7A2E4A',
  activeMatchBorder: '#FF6EA0',
  activeMatchColorOverviewRuler: '#FF6EA0',
};

/** Formats the result counter, e.g. `3/12`, `1000+ matches`, or `No results`. */
export function formatTerminalFindResult(state: TerminalFindState): string {
  if (state.error === 'invalid-regex') return 'Invalid regex';
  if (state.query === '') return '';
  if (state.resultCount === 0) return 'No results';
  const count = state.isResultCountCapped ? `${state.resultCount}+` : String(state.resultCount);
  return state.resultIndex >= 0 ? `${state.resultIndex + 1}/${count}` : `${count} matches`;
}

type SearchDirection = 'next' | 'previous';

interface AddonSession {
  addon: TerminalFindSearchAddon;
  results: IDisposable;
}

/**
 * Owns one pane's find state on top of xterm's `SearchAddon`.
 *
 * The controller never registers a key handler: `attachCommandBlocks` is the sole owner of xterm's
 * custom key handler, so Find bar keys are handled by the Find bar and global shortcuts arrive
 * through the application menu.
 *
 * An addon exists only while the bar is open. addon-search 0.16 keeps state that outlives
 * `clearDecorations()`: a line cache that a buffer switch does not invalidate, and a rescan timer
 * scheduled on new output that later clears the terminal selection. Disposing the addon is the
 * only public way to drop both.
 */
export class TerminalFindController implements IDisposable {
  private readonly terminal: TerminalFindTerminal;
  private readonly createAddon: () => TerminalFindSearchAddon;
  private readonly resultLimit: number;
  private readonly queryDebounceMs: number;
  private readonly listeners = new Set<() => void>();
  private readonly bufferSubscription: IDisposable;
  private session: AddonSession | null = null;
  /** Selection range the addon last set for a match; close clears only that selection. */
  private matchSelection: IBufferRange | undefined;
  private state: TerminalFindState = {
    isOpen: false,
    query: '',
    options: DEFAULT_FIND_OPTIONS,
    resultIndex: -1,
    resultCount: 0,
    isResultCountCapped: false,
    error: null,
    isInputFocusRequested: false,
  };
  private pendingSearch: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  public constructor(options: TerminalFindControllerOptions) {
    this.terminal = options.terminal;
    this.createAddon = options.createAddon;
    this.resultLimit = options.resultLimit;
    this.queryDebounceMs = options.queryDebounceMs ?? DEFAULT_QUERY_DEBOUNCE_MS;
    this.bufferSubscription = this.terminal.onBufferChange(() => {
      if (!this.state.isOpen) return;
      // The old addon would keep matching the previous buffer's cached lines.
      this.releaseAddon();
      this.cancelPendingSearch();
      this.search('next', true);
    });
  }

  /**
   * Opens the bar and searches, or only asks the open bar's input to take focus when called
   * without a request.
   */
  public open(request: TerminalFindOpenRequest = {}): void {
    if (this.disposed) return;
    const wasOpen = this.state.isOpen;
    const hasRequest =
      request.query !== undefined || request.fromEnd === true || request.resetOptions === true;
    if (wasOpen && !hasRequest) {
      this.update({ isInputFocusRequested: true });
      return;
    }

    let query = request.query ?? this.state.query;
    if (request.query === undefined && !wasOpen) {
      const selection = this.terminal.getSelection();
      if (selection.length > 0 && !/[\r\n]/.test(selection)) query = selection;
    }
    this.cancelPendingSearch();
    const options = request.resetOptions ? DEFAULT_FIND_OPTIONS : this.state.options;
    // Same addon workaround as `setOptions`: a reset on an open bar may change only the options.
    if (options !== this.state.options) this.session?.addon.clearDecorations();
    this.update({ isOpen: true, query, options, isInputFocusRequested: true });
    if (request.fromEnd) {
      // findPrevious starts from the current selection; without one it starts from the end.
      this.terminal.clearSelection();
      this.search('previous', false);
    } else {
      this.search('next', true);
    }
  }

  /** Updates the query immediately and searches after the debounce delay. */
  public setQuery(query: string): void {
    if (this.disposed || query === this.state.query) return;
    this.update({ query });
    this.cancelPendingSearch();
    if (!this.state.isOpen) return;
    this.pendingSearch = setTimeout(() => {
      this.pendingSearch = null;
      this.search('next', true);
    }, this.queryDebounceMs);
  }

  /** Changes match toggles and searches again from the current match. */
  public setOptions(options: Partial<TerminalFindOptions>): void {
    if (this.disposed) return;
    const next = { ...this.state.options, ...options };
    const current = this.state.options;
    if (
      next.caseSensitive === current.caseSensitive &&
      next.wholeWord === current.wholeWord &&
      next.regex === current.regex
    ) {
      return;
    }
    this.update({ options: next });
    if (!this.state.isOpen) return;
    this.cancelPendingSearch();
    // addon-search 0.16 stores the new options before comparing them with the last ones, so an
    // option-only change never recomputes highlights or counts. Clearing drops its cached term,
    // which forces the next search to rescan.
    this.session?.addon.clearDecorations();
    this.search('next', true);
  }

  /** Moves to the next match, reopening a closed bar when a previous query exists. */
  public next(): void {
    this.move('next');
  }

  /** Moves to the previous match, reopening a closed bar when a previous query exists. */
  public previous(): void {
    this.move('previous');
  }

  /** Marks the pending input focus request as handled by the Find bar. */
  public acknowledgeInputFocus(): void {
    if (this.disposed) return;
    this.update({ isInputFocusRequested: false });
  }

  /**
   * Clears match highlights and the match selection, and returns focus to the terminal. The query
   * is kept for reuse.
   */
  public close(): void {
    if (this.disposed || !this.state.isOpen) return;
    this.cancelPendingSearch();
    // A selection still on the last match would look like a user selection and be copied by the
    // next explicit copy. A range the user selected after the search is kept.
    const selection = this.terminal.getSelectionPosition();
    if (
      this.matchSelection !== undefined &&
      selection !== undefined &&
      isSameRange(selection, this.matchSelection)
    ) {
      this.terminal.clearSelection();
    }
    this.matchSelection = undefined;
    this.releaseAddon();
    this.update({
      isOpen: false,
      resultIndex: -1,
      resultCount: 0,
      isResultCountCapped: false,
      error: null,
      isInputFocusRequested: false,
    });
    this.terminal.focus();
  }

  /** Subscribes to snapshot changes. */
  public subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Returns the same object until the state changes. */
  public getSnapshot = (): TerminalFindState => this.state;

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cancelPendingSearch();
    this.releaseAddon();
    this.bufferSubscription.dispose();
    this.listeners.clear();
  }

  private move(direction: SearchDirection): void {
    if (this.disposed) return;
    if (!this.state.isOpen) {
      // Reopening keeps focus in the terminal; only `open()` moves focus to the input.
      if (this.state.query === '') return;
      this.update({ isOpen: true });
      this.search(direction, false);
      return;
    }
    if (this.pendingSearch !== null) {
      // The typed query has not been searched yet; that first search is the move.
      this.cancelPendingSearch();
      this.search(direction, true);
      return;
    }
    this.search(direction, false);
  }

  private search(direction: SearchDirection, incremental: boolean): void {
    const { query, options } = this.state;
    if (query === '') {
      this.session?.addon.clearDecorations();
      this.update({ resultIndex: -1, resultCount: 0, isResultCountCapped: false, error: null });
      return;
    }
    const searchOptions: ISearchOptions = {
      ...options,
      incremental,
      decorations: FIND_DECORATIONS,
    };
    const { addon } = this.ensureAddon();
    try {
      if (direction === 'next') {
        addon.findNext(query, searchOptions);
      } else {
        addon.findPrevious(query, searchOptions);
      }
      this.matchSelection = this.terminal.getSelectionPosition();
      if (this.state.error !== null) this.update({ error: null });
    } catch (error: unknown) {
      // The addon compiles the query with `new RegExp` and lets the SyntaxError escape.
      if (!(error instanceof SyntaxError) || !options.regex) throw error;
      // Dropping the stale highlights also clears the addon's cached term, so its rescan on new
      // output does not resurrect the previous query's matches.
      addon.clearDecorations();
      this.update({
        resultIndex: -1,
        resultCount: 0,
        isResultCountCapped: false,
        error: 'invalid-regex',
      });
    }
  }

  private ensureAddon(): AddonSession {
    if (this.session) return this.session;
    const addon = this.createAddon();
    // The addon also fires this after its own delayed rescan on new output or resize.
    const results = addon.onDidChangeResults(({ resultIndex, resultCount }) => {
      if (!this.state.isOpen || this.session?.addon !== addon) return;
      // The addon fires this right after selecting a match, including in its own rescans.
      this.matchSelection = this.terminal.getSelectionPosition();
      this.update({
        resultIndex,
        resultCount,
        isResultCountCapped: resultCount >= this.resultLimit,
      });
    });
    this.session = { addon, results };
    return this.session;
  }

  /** Disposing also clears the addon's decorations and cancels its scheduled rescan. */
  private releaseAddon(): void {
    const session = this.session;
    if (!session) return;
    this.session = null;
    session.results.dispose();
    session.addon.dispose();
  }

  private cancelPendingSearch(): void {
    if (this.pendingSearch === null) return;
    clearTimeout(this.pendingSearch);
    this.pendingSearch = null;
  }

  private update(patch: Partial<TerminalFindState>): void {
    const current = this.state;
    const changed = (Object.keys(patch) as (keyof TerminalFindState)[]).some(
      (key) => patch[key] !== current[key],
    );
    if (!changed) return;
    this.state = { ...current, ...patch };
    for (const listener of this.listeners) listener();
  }
}

function isSameRange(a: IBufferRange, b: IBufferRange): boolean {
  return (
    a.start.x === b.start.x && a.start.y === b.start.y && a.end.x === b.end.x && a.end.y === b.end.y
  );
}
