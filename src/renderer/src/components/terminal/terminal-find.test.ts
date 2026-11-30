import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  formatTerminalFindResult,
  TerminalFindController,
  type TerminalFindState,
} from './terminal-find';
import {
  createFakeFindTerminal,
  createFakeSearchAddon,
  type FakeFindTerminal,
  type FakeSearchAddon,
} from './__test-utils__/terminal-find';

describe('TerminalFindController', () => {
  let addon: FakeSearchAddon;
  let terminal: FakeFindTerminal;
  let controller: TerminalFindController;

  function createController(selection = ''): TerminalFindController {
    terminal = createFakeFindTerminal(selection);
    controller = new TerminalFindController({
      terminal,
      createAddon: () => addon,
      resultLimit: 1000,
      queryDebounceMs: 100,
    });
    return controller;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    addon = createFakeSearchAddon();
  });

  afterEach(() => {
    controller.dispose();
    vi.useRealTimers();
  });

  it('opens with an explicit query and searches forward incrementally with decorations', () => {
    // Given: a closed controller.
    createController();

    // When: find opens with a query.
    controller.open({ query: 'error' });

    // Then: the bar is open, asks for input focus, and highlights matches from the current point.
    expect(controller.getSnapshot()).toMatchObject({
      isOpen: true,
      query: 'error',
      isInputFocusRequested: true,
    });
    expect(addon.findNext).toHaveBeenCalledOnce();
    const [term, options] = addon.findNext.mock.calls[0] ?? [];
    expect(term).toBe('error');
    expect(options).toMatchObject({
      caseSensitive: false,
      wholeWord: false,
      regex: false,
      incremental: true,
    });
    expect(options?.decorations).toBeDefined();
  });

  it('seeds the query from a single-line terminal selection when opening a closed bar', () => {
    // Given: the terminal has a single-line selection.
    createController('npm run build');

    // When: find opens without a query.
    controller.open();

    // Then: the selection becomes the query.
    expect(controller.getSnapshot().query).toBe('npm run build');
    expect(addon.findNext).toHaveBeenCalledWith('npm run build', expect.anything());
  });

  it('ignores a multi-line selection and keeps the previous query', () => {
    // Given: a previous search, then a multi-line selection.
    createController(`first${String.fromCharCode(10)}second`);
    controller.open({ query: 'previous' });
    controller.close();

    // When: find opens without a query.
    controller.open();

    // Then: the previous query is reused.
    expect(controller.getSnapshot().query).toBe('previous');
  });

  it('only requests input focus when opened again without a request', () => {
    // Given: an open bar whose focus request was handled.
    createController('ignored selection');
    controller.open({ query: 'error' });
    controller.acknowledgeInputFocus();
    addon.findNext.mockClear();

    // When: find is invoked again.
    controller.open();

    // Then: focus is requested without searching or replacing the query.
    expect(controller.getSnapshot()).toMatchObject({
      query: 'error',
      isInputFocusRequested: true,
    });
    expect(addon.findNext).not.toHaveBeenCalled();
  });

  it('selects the match closest to the buffer end with fromEnd', () => {
    // Given: a closed controller.
    createController();

    // When: find opens from the end.
    controller.open({ query: 'error', fromEnd: true });

    // Then: the selection is cleared so the backward search starts from the end.
    expect(terminal.clearSelection).toHaveBeenCalledOnce();
    expect(addon.findPrevious).toHaveBeenCalledWith(
      'error',
      expect.objectContaining({ incremental: false }),
    );
    expect(addon.findNext).not.toHaveBeenCalled();
  });

  it('turns every toggle off with resetOptions', () => {
    // Given: toggles were turned on in a previous search.
    createController();
    controller.open({ query: 'Error' });
    controller.setOptions({ caseSensitive: true, regex: true });
    controller.close();

    // When: find opens with resetOptions.
    controller.open({ query: 'error', resetOptions: true });

    // Then: every toggle is off for the new search.
    expect(controller.getSnapshot().options).toEqual({
      caseSensitive: false,
      wholeWord: false,
      regex: false,
    });
    expect(addon.findNext).toHaveBeenLastCalledWith(
      'error',
      expect.objectContaining({ caseSensitive: false, regex: false }),
    );
  });

  it('clears highlights when resetOptions changes the toggles of an open search', () => {
    // Given: an open search with a toggle on.
    createController();
    controller.open({ query: 'error' });
    controller.setOptions({ caseSensitive: true });
    addon.clearDecorations.mockClear();

    // When: find opens again with the same query and resetOptions.
    controller.open({ query: 'error', resetOptions: true });

    // Then: the addon recounts with the toggles off.
    expect(addon.clearDecorations).toHaveBeenCalledOnce();
    expect(addon.findNext).toHaveBeenLastCalledWith(
      'error',
      expect.objectContaining({ caseSensitive: false }),
    );
  });

  it('debounces searches while typing and updates the query immediately', () => {
    // Given: an open bar.
    createController();
    controller.open({ query: '' });

    // When: the user types two characters quickly.
    controller.setQuery('e');
    controller.setQuery('er');

    // Then: the query is shown at once, but nothing is searched until the delay passes.
    expect(controller.getSnapshot().query).toBe('er');
    expect(addon.findNext).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(addon.findNext).toHaveBeenCalledOnce();
    expect(addon.findNext).toHaveBeenCalledWith(
      'er',
      expect.objectContaining({ incremental: true }),
    );
  });

  it('runs a pending typed search as the move instead of skipping past the first match', () => {
    // Given: a query was typed but its debounced search has not run.
    createController();
    controller.open({ query: '' });
    controller.setQuery('error');

    // When: the user presses Enter right away.
    controller.next();

    // Then: exactly one incremental search runs, and the timer does not search again.
    expect(addon.findNext).toHaveBeenCalledOnce();
    expect(addon.findNext).toHaveBeenCalledWith(
      'error',
      expect.objectContaining({ incremental: true }),
    );
    vi.advanceTimersByTime(100);
    expect(addon.findNext).toHaveBeenCalledOnce();
  });

  it('moves between matches without incremental selection', () => {
    // Given: an open search.
    createController();
    controller.open({ query: 'error' });
    addon.findNext.mockClear();

    // When: the user moves forward and backward.
    controller.next();
    controller.previous();

    // Then: each move leaves the current match.
    expect(addon.findNext).toHaveBeenCalledWith(
      'error',
      expect.objectContaining({ incremental: false }),
    );
    expect(addon.findPrevious).toHaveBeenCalledWith(
      'error',
      expect.objectContaining({ incremental: false }),
    );
  });

  it('reopens a closed bar with the previous query on next, keeping terminal focus', () => {
    // Given: a closed bar that remembers its query.
    createController();
    controller.open({ query: 'error' });
    controller.acknowledgeInputFocus();
    controller.close();
    addon.findNext.mockClear();

    // When: find next is invoked.
    controller.next();

    // Then: the bar reopens and moves without asking for input focus.
    expect(controller.getSnapshot()).toMatchObject({ isOpen: true, isInputFocusRequested: false });
    expect(addon.findNext).toHaveBeenCalledOnce();
  });

  it('does nothing on next or previous when closed without a query', () => {
    // Given: a controller that never searched.
    createController();

    // When: find next and previous are invoked.
    controller.next();
    controller.previous();

    // Then: the bar stays closed.
    expect(controller.getSnapshot().isOpen).toBe(false);
    expect(addon.findNext).not.toHaveBeenCalled();
    expect(addon.findPrevious).not.toHaveBeenCalled();
  });

  it('clears the match selection, disposes the addon, and returns focus to the terminal on close', () => {
    // Given: an open search whose addon selected a match.
    createController();
    const match = { start: { x: 4, y: 10 }, end: { x: 9, y: 10 } };
    terminal.getSelectionPosition.mockReturnValue(match);
    controller.open({ query: 'error' });
    addon.emitResults(2, 12);

    // When: the bar closes.
    controller.close();

    // Then: the selected match and the addon (with its highlights and scheduled rescan) are gone,
    // the terminal is focused, and the query is kept.
    expect(terminal.clearSelection).toHaveBeenCalledOnce();
    expect(addon.dispose).toHaveBeenCalledOnce();
    expect(addon.listenerCount).toBe(0);
    expect(terminal.focus).toHaveBeenCalledOnce();
    expect(controller.getSnapshot()).toMatchObject({
      isOpen: false,
      query: 'error',
      resultIndex: -1,
      resultCount: 0,
    });
  });

  it('keeps a selection the user made after the last match was selected', () => {
    // Given: a search selected a match, then the user selected another range.
    createController();
    terminal.getSelectionPosition.mockReturnValue({ start: { x: 4, y: 10 }, end: { x: 9, y: 10 } });
    controller.open({ query: 'error' });
    terminal.getSelectionPosition.mockReturnValue({ start: { x: 0, y: 3 }, end: { x: 12, y: 3 } });

    // When: the bar closes.
    controller.close();

    // Then: the user's selection survives so it can still be copied.
    expect(terminal.clearSelection).not.toHaveBeenCalled();
    expect(addon.dispose).toHaveBeenCalledOnce();
  });

  it('keeps a user selection when the bar closes without ever searching', () => {
    // Given: the bar opened with an empty query and the user selected text.
    createController();
    controller.open({ query: '' });
    terminal.getSelectionPosition.mockReturnValue({ start: { x: 0, y: 3 }, end: { x: 12, y: 3 } });

    // When: the bar closes.
    controller.close();

    // Then: the selection is not cleared.
    expect(terminal.clearSelection).not.toHaveBeenCalled();
  });

  it('tracks the match the addon reselects in its own rescans', () => {
    // Given: an open search, then the addon's rescan selects a different match.
    createController();
    terminal.getSelectionPosition.mockReturnValue({ start: { x: 4, y: 10 }, end: { x: 9, y: 10 } });
    controller.open({ query: 'error' });
    terminal.getSelectionPosition.mockReturnValue({ start: { x: 0, y: 20 }, end: { x: 5, y: 20 } });
    addon.emitResults(3, 4);

    // When: the bar closes.
    controller.close();

    // Then: the rescanned match selection is cleared.
    expect(terminal.clearSelection).toHaveBeenCalledOnce();
  });

  it('creates the addon lazily and again for a search after close', () => {
    // Given: a controller that counts addon creations.
    terminal = createFakeFindTerminal();
    const createAddon = vi.fn(() => addon);
    controller = new TerminalFindController({ terminal, createAddon, resultLimit: 1000 });

    // When: nothing is searched yet.
    // Then: no addon is loaded.
    expect(createAddon).not.toHaveBeenCalled();

    // When: find opens, closes, and searches again.
    controller.open({ query: 'error' });
    controller.close();
    controller.next();

    // Then: each search session has its own addon.
    expect(createAddon).toHaveBeenCalledTimes(2);
  });

  it('replaces the addon and searches the new buffer after a buffer switch', () => {
    // Given: an open search on the normal buffer.
    createController();
    controller.open({ query: 'error' });
    addon.findNext.mockClear();

    // When: xterm switches to the alternate buffer.
    terminal.emitBufferChange();

    // Then: the old addon and its cached lines are dropped and the query is searched again.
    expect(addon.dispose).toHaveBeenCalledOnce();
    expect(addon.findNext).toHaveBeenCalledOnce();
    expect(addon.findNext).toHaveBeenCalledWith('error', expect.anything());
  });

  it('ignores buffer switches while closed', () => {
    // Given: a closed controller that searched before.
    createController();
    controller.open({ query: 'error' });
    controller.close();
    addon.findNext.mockClear();

    // When: xterm switches buffers.
    terminal.emitBufferChange();

    // Then: nothing is searched.
    expect(addon.findNext).not.toHaveBeenCalled();
  });

  it('tracks result changes and flags counts that reach the result limit', () => {
    // Given: an open search.
    createController();
    controller.open({ query: 'e' });

    // When: the addon reports results below and at the limit.
    addon.emitResults(2, 12);
    const belowLimit = controller.getSnapshot();
    addon.emitResults(-1, 1000);
    const atLimit = controller.getSnapshot();

    // Then: the counts are reflected and the capped flag is set only at the limit.
    expect(belowLimit).toMatchObject({
      resultIndex: 2,
      resultCount: 12,
      isResultCountCapped: false,
    });
    expect(atLimit).toMatchObject({
      resultIndex: -1,
      resultCount: 1000,
      isResultCountCapped: true,
    });
  });

  it('ignores result events while closed', () => {
    // Given: a closed controller.
    createController();

    // When: the addon reports results.
    addon.emitResults(0, 3);

    // Then: the closed state shows no results.
    expect(controller.getSnapshot().resultCount).toBe(0);
  });

  it('reports an invalid regular expression and clears stale highlights', () => {
    // Given: an open regex search with a valid pattern.
    createController();
    controller.open({ query: 'err' });
    controller.setOptions({ regex: true });
    addon.clearDecorations.mockClear();
    addon.findNext.mockImplementation(() => {
      throw new SyntaxError('Invalid regular expression');
    });

    // When: the user types a pattern the addon cannot compile.
    controller.setQuery('err(');
    vi.advanceTimersByTime(100);

    // Then: the error is shown instead of a count and the previous highlights are cleared.
    expect(controller.getSnapshot()).toMatchObject({ error: 'invalid-regex', resultCount: 0 });
    expect(addon.clearDecorations).toHaveBeenCalledOnce();

    // When: the pattern becomes valid again.
    addon.findNext.mockImplementation(() => true);
    controller.setQuery('err\\(');
    vi.advanceTimersByTime(100);

    // Then: the error clears.
    expect(controller.getSnapshot().error).toBeNull();
  });

  it('clears highlights before searching again when only the options change', () => {
    // Given: an open search.
    createController();
    controller.open({ query: 'error' });
    addon.clearDecorations.mockClear();
    addon.findNext.mockClear();

    // When: a toggle changes while the query stays the same.
    controller.setOptions({ caseSensitive: true });

    // Then: the addon's cached term is dropped first, so the search recounts with the new option.
    expect(addon.clearDecorations).toHaveBeenCalledOnce();
    expect(addon.clearDecorations.mock.invocationCallOrder[0]).toBeLessThan(
      addon.findNext.mock.invocationCallOrder[0] ?? 0,
    );
    expect(addon.findNext).toHaveBeenCalledWith(
      'error',
      expect.objectContaining({ caseSensitive: true }),
    );
  });

  it('rethrows errors that are not invalid regular expressions', () => {
    // Given: the addon fails for another reason.
    createController();
    addon.findNext.mockImplementation(() => {
      throw new Error('addon not loaded');
    });

    // When / Then: opening surfaces the error.
    expect(() => {
      controller.open({ query: 'error' });
    }).toThrow('addon not loaded');
  });

  it('clears results without calling the addon search for an empty query', () => {
    // Given: an open search with results.
    createController();
    controller.open({ query: 'error' });
    addon.emitResults(0, 3);
    addon.findNext.mockClear();

    // When: the query is erased.
    controller.setQuery('');
    vi.advanceTimersByTime(100);

    // Then: highlights are cleared and no search runs.
    expect(addon.findNext).not.toHaveBeenCalled();
    expect(addon.clearDecorations).toHaveBeenCalledOnce();
    expect(controller.getSnapshot().resultCount).toBe(0);
  });

  it('keeps the snapshot reference until the state changes and notifies subscribers', () => {
    // Given: a subscriber.
    createController();
    const listener = vi.fn();
    controller.subscribe(listener);
    const initial = controller.getSnapshot();

    // When: a no-op update and then a real change happen.
    controller.setOptions({ regex: false });
    const afterNoop = controller.getSnapshot();
    controller.open({ query: 'error' });

    // Then: only the real change produces a new snapshot and a notification.
    expect(afterNoop).toBe(initial);
    expect(controller.getSnapshot()).not.toBe(initial);
    expect(listener).toHaveBeenCalled();
  });

  it('stops listening and ignores calls after dispose', () => {
    // Given: a controller with a pending typed search.
    createController();
    controller.open({ query: '' });
    controller.setQuery('error');

    // When: it is disposed.
    controller.dispose();
    vi.advanceTimersByTime(100);
    controller.open({ query: 'late' });

    // Then: no search runs, the addon is released, and buffer switches are ignored.
    expect(addon.findNext).not.toHaveBeenCalled();
    expect(addon.listenerCount).toBe(0);
    terminal.emitBufferChange();
    expect(addon.findNext).not.toHaveBeenCalled();
  });
});

describe('formatTerminalFindResult', () => {
  const base: TerminalFindState = {
    isOpen: true,
    query: 'error',
    options: { caseSensitive: false, wholeWord: false, regex: false },
    resultIndex: 2,
    resultCount: 12,
    isResultCountCapped: false,
    error: null,
    isInputFocusRequested: false,
  };

  it.each<[string, Partial<TerminalFindState>, string]>([
    ['the current position', {}, '3/12'],
    ['a capped count', { resultIndex: 0, resultCount: 1000, isResultCountCapped: true }, '1/1000+'],
    [
      'a match past the limit',
      { resultIndex: -1, resultCount: 1000, isResultCountCapped: true },
      '1000+ matches',
    ],
    ['no results', { resultIndex: -1, resultCount: 0 }, 'No results'],
    ['an empty query', { query: '', resultIndex: -1, resultCount: 0 }, ''],
    ['an invalid regex', { error: 'invalid-regex' }, 'Invalid regex'],
  ])('formats %s', (_name, patch, expected) => {
    // Given / When: a state is formatted.
    const label = formatTerminalFindResult({ ...base, ...patch });

    // Then: the counter text matches.
    expect(label).toBe(expected);
  });
});
