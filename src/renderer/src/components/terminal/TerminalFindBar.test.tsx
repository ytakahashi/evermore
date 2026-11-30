import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { paneSearchRegistry } from '../../terminal-search/paneSearchRegistry';
import { createFindOnlyPaneSearchSource } from '../../terminal-search/__test-utils__/paneSearchSource';
import { TerminalFindController } from './terminal-find';
import { TerminalFindBar } from './TerminalFindBar';
import {
  createFakeFindTerminal,
  createFakeSearchAddon,
  type FakeFindTerminal,
  type FakeSearchAddon,
} from './__test-utils__/terminal-find';

describe('TerminalFindBar', () => {
  let addon: FakeSearchAddon;
  let terminal: FakeFindTerminal;
  let controller: TerminalFindController;
  let unregister: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    addon = createFakeSearchAddon();
    terminal = createFakeFindTerminal();
    controller = new TerminalFindController({
      terminal,
      createAddon: () => addon,
      resultLimit: 1000,
      queryDebounceMs: 100,
    });
    unregister = paneSearchRegistry.register('pane-1', createFindOnlyPaneSearchSource(controller));
  });

  afterEach(() => {
    unregister();
    controller.dispose();
    vi.useRealTimers();
  });

  function openFind(query: string): void {
    act(() => {
      controller.open({ query });
    });
  }

  it('renders nothing while the pane find state is closed', () => {
    // Given / When: the bar renders for a closed controller.
    render(<TerminalFindBar paneId="pane-1" />);

    // Then: no search UI is shown.
    expect(screen.queryByRole('search')).toBeNull();
  });

  it('focuses and selects the input when find opens, then acknowledges the request', () => {
    // Given: the bar is mounted for the pane.
    render(<TerminalFindBar paneId="pane-1" />);

    // When: find opens with a query.
    openFind('error');

    // Then: the input has focus with its text selected, and the request is consumed.
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Find' });
    expect(input).toHaveFocus();
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe('error'.length);
    expect(controller.getSnapshot().isInputFocusRequested).toBe(false);
  });

  it('does not take focus when mounting for a search whose focus request was handled', () => {
    // Given: an open search whose focus request was already handled elsewhere.
    openFind('error');
    act(() => {
      controller.acknowledgeInputFocus();
    });

    // When: the bar mounts on a new surface.
    render(<TerminalFindBar paneId="pane-1" />);

    // Then: the input is shown but focus stays where it was.
    expect(screen.getByRole('textbox', { name: 'Find' })).not.toHaveFocus();
  });

  it('shows the result counter from addon result changes', () => {
    // Given: an open bar.
    render(<TerminalFindBar paneId="pane-1" />);
    openFind('error');

    // When: the addon reports results.
    act(() => {
      addon.emitResults(2, 12);
    });

    // Then: the counter shows the current position.
    expect(screen.getByText('3/12')).toBeInTheDocument();
  });

  it('sends typed text to the controller query', () => {
    // Given: an open bar.
    render(<TerminalFindBar paneId="pane-1" />);
    openFind('');

    // When: the user types.
    fireEvent.change(screen.getByRole('textbox', { name: 'Find' }), {
      target: { value: 'warn' },
    });

    // Then: the input reflects the query and the search runs after the debounce.
    expect(screen.getByRole('textbox', { name: 'Find' })).toHaveValue('warn');
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(addon.findNext).toHaveBeenCalledWith('warn', expect.anything());
  });

  it('moves forward on Enter and backward on Shift+Enter', () => {
    // Given: an open search.
    render(<TerminalFindBar paneId="pane-1" />);
    openFind('error');
    addon.findNext.mockClear();
    const input = screen.getByRole('textbox', { name: 'Find' });

    // When: the user presses Enter and Shift+Enter.
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });

    // Then: the controller moves in each direction.
    expect(addon.findNext).toHaveBeenCalledOnce();
    expect(addon.findPrevious).toHaveBeenCalledOnce();
  });

  it('ignores Enter while an IME composition is active', () => {
    // Given: an open search.
    render(<TerminalFindBar paneId="pane-1" />);
    openFind('error');
    addon.findNext.mockClear();

    // When: Enter confirms an IME composition.
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Find' }), {
      key: 'Enter',
      keyCode: 229,
    });

    // Then: no search move happens.
    expect(addon.findNext).not.toHaveBeenCalled();
  });

  it('closes on Escape without letting Escape reach view-level handlers', () => {
    // Given: an open search and a window-level Esc handler such as AppShell's.
    render(<TerminalFindBar paneId="pane-1" />);
    openFind('error');
    const onWindowKeyDown = vi.fn();
    window.addEventListener('keydown', onWindowKeyDown);

    try {
      // When: the user presses Escape in the input.
      fireEvent.keyDown(screen.getByRole('textbox', { name: 'Find' }), { key: 'Escape' });

      // Then: the bar closes, focus returns to the terminal, and the event stops here.
      expect(screen.queryByRole('search')).toBeNull();
      expect(terminal.focus).toHaveBeenCalledOnce();
      expect(onWindowKeyDown).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', onWindowKeyDown);
    }
  });

  it('closes on Escape from a button without letting Escape reach view-level handlers', () => {
    // Given: an open search with focus moved to a toggle button.
    render(<TerminalFindBar paneId="pane-1" />);
    openFind('error');
    const matchCase = screen.getByRole('button', { name: 'Match case' });
    matchCase.focus();
    const onWindowKeyDown = vi.fn();
    window.addEventListener('keydown', onWindowKeyDown);

    try {
      // When: the user presses Escape on the button.
      fireEvent.keyDown(matchCase, { key: 'Escape' });

      // Then: the bar closes and the event stops at the bar.
      expect(screen.queryByRole('search')).toBeNull();
      expect(onWindowKeyDown).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', onWindowKeyDown);
    }
  });

  it('keeps the bar open when Escape cancels an IME composition', () => {
    // Given: an open search.
    render(<TerminalFindBar paneId="pane-1" />);
    openFind('error');

    // When: Escape cancels an IME composition in the input.
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Find' }), {
      key: 'Escape',
      keyCode: 229,
    });

    // Then: the bar stays open.
    expect(screen.getByRole('search')).toBeInTheDocument();
  });

  it('toggles match options and reflects them as pressed buttons', () => {
    // Given: an open search.
    render(<TerminalFindBar paneId="pane-1" />);
    openFind('error');
    const matchCase = screen.getByRole('button', { name: 'Match case' });
    expect(matchCase).toHaveAttribute('aria-pressed', 'false');

    // When: each toggle is clicked.
    fireEvent.click(matchCase);
    fireEvent.click(screen.getByRole('button', { name: 'Match whole word' }));
    fireEvent.click(screen.getByRole('button', { name: 'Use regular expression' }));

    // Then: the toggles are pressed and the last search used every option.
    expect(matchCase).toHaveAttribute('aria-pressed', 'true');
    expect(addon.findNext).toHaveBeenLastCalledWith(
      'error',
      expect.objectContaining({ caseSensitive: true, wholeWord: true, regex: true }),
    );
  });

  it('moves and closes through the buttons', () => {
    // Given: an open search.
    render(<TerminalFindBar paneId="pane-1" />);
    openFind('error');
    addon.findNext.mockClear();

    // When: the previous, next, and close buttons are clicked.
    fireEvent.click(screen.getByRole('button', { name: 'Previous match' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next match' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close find' }));

    // Then: each button drives the controller.
    expect(addon.findPrevious).toHaveBeenCalledOnce();
    expect(addon.findNext).toHaveBeenCalledOnce();
    expect(screen.queryByRole('search')).toBeNull();
  });

  it('follows the pane source when it registers after the bar mounts', () => {
    // Given: the bar renders before the pane registers.
    unregister();
    render(<TerminalFindBar paneId="pane-1" />);

    // When: the pane registers and opens find.
    act(() => {
      unregister = paneSearchRegistry.register(
        'pane-1',
        createFindOnlyPaneSearchSource(controller),
      );
    });
    openFind('error');

    // Then: the bar appears for the late registration.
    expect(screen.getByRole('search')).toBeInTheDocument();
  });
});
