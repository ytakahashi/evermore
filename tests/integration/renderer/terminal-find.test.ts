import { createElement } from 'react';
import { Terminal } from '@xterm/xterm';
import { act, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi, type MockInstance } from 'vite-plus/test';
import { DEFAULT_APP_SETTINGS } from '../../../src/shared/settings-defaults';
import type { Api } from '../../../src/shared/api-types';
import { useSettingsStore } from '../../../src/renderer/src/stores/settingsStore';
import { useTerminal } from '../../../src/renderer/src/components/terminal/useTerminal';
import { paneSearchRegistry } from '../../../src/renderer/src/terminal-search/paneSearchRegistry';
import type { TerminalFindController } from '../../../src/renderer/src/components/terminal/terminal-find';

vi.mock('@xterm/addon-fit', () => ({
  FitAddon: class {
    public readonly activate = vi.fn();
    public readonly dispose = vi.fn();
    public readonly fit = vi.fn();
    public proposeDimensions(): { cols: number; rows: number } {
      return { cols: 80, rows: 24 };
    }
  },
}));
vi.mock('@xterm/addon-web-links', () => ({
  WebLinksAddon: class {
    public readonly activate = vi.fn();
    public readonly dispose = vi.fn();
  },
}));

function Harness(): ReturnType<typeof createElement> {
  const { containerRef } = useTerminal({ cwd: '/tmp', paneId: 'find-pane' });
  return createElement('div', { ref: containerRef });
}

function write(terminal: Terminal, data: string): Promise<void> {
  return new Promise((resolve) => {
    terminal.write(data, resolve);
  });
}

interface MountedTerminal {
  terminal: Terminal;
  find: TerminalFindController;
  select: MockInstance<Terminal['select']>;
  clearSelection: MockInstance<Terminal['clearSelection']>;
  unmount: () => void;
}

async function mountTerminal(): Promise<MountedTerminal> {
  const originalApi = window.api;
  useSettingsStore.setState({ settings: structuredClone(DEFAULT_APP_SETTINGS) });
  window.api = {
    pty: {
      create: vi.fn(() => Promise.resolve('pty-find')),
      write: vi.fn(() => Promise.resolve()),
      resize: vi.fn(() => Promise.resolve()),
      dispose: vi.fn(() => Promise.resolve()),
      onData: vi.fn(() => () => undefined),
      onExit: vi.fn(() => () => undefined),
    },
  } as unknown as Api;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      public readonly observe = vi.fn();
      public readonly disconnect = vi.fn();
    },
  );
  const terminals: Terminal[] = [];
  // Display adapters are omitted in jsdom; parsing, buffers, and decorations stay real. The
  // selection service is created by `open()`, so selection changes are observed through spies.
  vi.spyOn(Terminal.prototype, 'open').mockImplementation(function (this: Terminal) {
    terminals.push(this);
  });
  const select = vi.spyOn(Terminal.prototype, 'select').mockImplementation(() => undefined);
  const clearSelection = vi
    .spyOn(Terminal.prototype, 'clearSelection')
    .mockImplementation(() => undefined);
  const rendered = render(createElement(Harness));
  const unmount = (): void => {
    rendered.unmount();
    window.api = originalApi;
  };
  try {
    await waitFor(() => expect(window.api.pty.create).toHaveBeenCalled());
  } catch (error: unknown) {
    unmount();
    throw error;
  }
  const terminal = terminals[0];
  const find = paneSearchRegistry.getSource('find-pane')?.find;
  if (!terminal || !find) {
    unmount();
    throw new Error('Expected the hook to own a terminal and register its find controller');
  }
  return { terminal, find, select, clearSelection, unmount };
}

const CRLF = String.fromCharCode(13, 10);
const ESC = String.fromCharCode(27);

describe('terminal find with the real search addon', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('counts and selects matches in a real buffer with the hook-owned controller', async () => {
    // Given: the hook owns a real xterm with buffered output.
    const { terminal, find, select, unmount } = await mountTerminal();
    try {
      await write(terminal, `Error: one${CRLF}ok${CRLF}error: two error${CRLF}`);

      // When: find opens from the end of the buffer.
      act(() => {
        find.open({ query: 'error', fromEnd: true });
      });

      // Then: every case-insensitive occurrence is counted and the last one is selected.
      expect(find.getSnapshot()).toMatchObject({ resultCount: 3, resultIndex: 2 });
      expect(select).toHaveBeenLastCalledWith(11, 2, 5);

      // When: the match-case toggle is turned on.
      act(() => {
        find.setOptions({ caseSensitive: true });
      });

      // Then: the capitalized occurrence no longer matches.
      expect(find.getSnapshot().resultCount).toBe(2);
    } finally {
      unmount();
    }
  });

  it('leaves matches the Find bar cannot select from the end out of the pane search source', async () => {
    // Given: a full buffer whose oldest rows continue a line trimmed from scrollback.
    const { terminal, find, unmount } = await mountTerminal();
    try {
      terminal.options.scrollback = 1;
      terminal.resize(8, 2);
      await write(terminal, `01234567abcdefghhit${CRLF}other`);
      const source = paneSearchRegistry.getSource('find-pane');

      // When: the pane is searched the way a search result opens the Find bar.
      const lines = source?.readLogicalLines();
      act(() => {
        find.open({ query: 'hit', fromEnd: true, resetOptions: true });
      });

      // Then: the addon cannot select the trimmed line's match, and the source omits that line.
      expect(find.getSnapshot().resultIndex).toBe(-1);
      expect(lines).toEqual([{ startLine: 2, text: 'other' }]);
    } finally {
      unmount();
    }
  });

  it('recounts against the alternate screen after a buffer switch without a cursor move', async () => {
    // Given: an open search that matches the normal buffer.
    const { terminal, find, unmount } = await mountTerminal();
    try {
      await write(terminal, `normal${CRLF}`);
      act(() => {
        find.open({ query: 'normal' });
      });
      expect(find.getSnapshot().resultCount).toBe(1);

      // When: the app switches to an empty alternate screen without moving the cursor.
      await act(async () => {
        await write(terminal, `${ESC}[?47h`);
      });

      // Then: the count reflects the buffer now on screen.
      expect(terminal.buffer.active.type).toBe('alternate');
      expect(find.getSnapshot().resultCount).toBe(0);
    } finally {
      unmount();
    }
  });

  it('does not let a rescan scheduled before close touch the selection afterwards', async () => {
    // Given: an open search, then new output that schedules the addon's delayed rescan.
    const { terminal, find, clearSelection, unmount } = await mountTerminal();
    try {
      // The selection service needs a rendered terminal, so the match range is reported by a stub.
      vi.spyOn(terminal, 'getSelectionPosition').mockReturnValue({
        start: { x: 0, y: 0 },
        end: { x: 5, y: 0 },
      });
      await write(terminal, `error${CRLF}`);
      act(() => {
        find.open({ query: 'error' });
      });
      await write(terminal, `more output${CRLF}`);

      // When: the bar closes right away and the rescan delay passes.
      const callsBeforeClose = clearSelection.mock.calls.length;
      act(() => {
        find.close();
      });
      const callsAfterClose = clearSelection.mock.calls.length;
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 300);
      });

      // Then: close cleared the match selection, and nothing cleared a later user selection.
      expect(callsAfterClose).toBeGreaterThan(callsBeforeClose);
      expect(clearSelection).toHaveBeenCalledTimes(callsAfterClose);
    } finally {
      unmount();
    }
  });
});
