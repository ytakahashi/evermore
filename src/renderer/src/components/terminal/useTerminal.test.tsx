import { act, render, waitFor } from '@testing-library/react';
import type { Mock } from 'vite-plus/test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import type { PtyCreateRequest, PtyExitEvent } from '../../../../shared/api-types';
import { DEFAULT_APP_SETTINGS } from '../../../../shared/settings-defaults';
import type { AppSettings } from '../../../../shared/types';
import { useUiStore } from '../../stores/uiStore';
import { useSettingsStore } from '../../stores/settingsStore';
import { terminalHostRegistry } from '../../terminal-host/terminalHostRegistry';
import { paneSearchRegistry } from '../../terminal-search/paneSearchRegistry';
import { useTerminal, type PtyLifecycleEvent } from './useTerminal';

const commandIntegrationMock = vi.hoisted(() => ({
  attach: vi.fn(),
  dispose: vi.fn(),
  getCompletedCommands: vi.fn(() => []),
  selectCommand: vi.fn((_id: string) => false),
}));

const xtermMock = vi.hoisted(() => {
  const terminalInstances: MockTerminal[] = [];
  const fitAddonInstances: MockFitAddon[] = [];
  const searchAddonInstances: MockSearchAddon[] = [];

  class MockTerminal {
    public readonly cols = 132;
    public readonly rows = 43;
    public readonly loadAddon = vi.fn();
    public element: HTMLElement | undefined;
    public readonly open = vi.fn((home: HTMLElement) => {
      this.element = document.createElement('div');
      this.element.className = 'xterm';
      home.appendChild(this.element);
    });
    public readonly write = vi.fn();
    public readonly writeln = vi.fn();
    public readonly dispose = vi.fn(() => {
      this.element?.remove();
    });
    public readonly focus = vi.fn();
    public readonly clearSelection = vi.fn();
    public readonly buffer = { onBufferChange: vi.fn(() => ({ dispose: vi.fn() })) };
    public readonly inputDisposable = { dispose: vi.fn() };
    public readonly selectionChangeDisposable = {
      dispose: vi.fn(() => {
        this.selectionChangeListener = null;
      }),
    };
    public options: Record<string, unknown>;
    public readonly unicode = { activeVersion: '6' };
    private inputListener: ((data: string) => void) | null = null;
    private selection = '';
    private selectionChangeListener: (() => void) | null = null;

    public constructor(options: Record<string, unknown>) {
      this.options = { ...options };
      terminalInstances.push(this);
    }

    public onData(listener: (data: string) => void): { dispose: () => void } {
      this.inputListener = listener;
      return this.inputDisposable;
    }

    public emitInput(data: string): void {
      this.inputListener?.(data);
    }

    public onSelectionChange(listener: () => void): { dispose: () => void } {
      this.selectionChangeListener = listener;
      return this.selectionChangeDisposable;
    }

    public getSelection(): string {
      return this.selection;
    }

    public getSelectionPosition(): undefined {
      return undefined;
    }

    public emitSelectionChange(selection: string): void {
      this.selection = selection;
      this.selectionChangeListener?.();
    }
  }

  class MockFitAddon {
    public readonly fit = vi.fn();
    public readonly proposeDimensions = vi.fn(() => ({ cols: 132, rows: 43 }));

    public constructor() {
      fitAddonInstances.push(this);
    }
  }

  class MockSearchAddon {
    public readonly findNext = vi.fn(() => true);
    public readonly findPrevious = vi.fn(() => true);
    public readonly clearDecorations = vi.fn();
    public readonly dispose = vi.fn();
    public readonly onDidChangeResults = vi.fn(() => ({ dispose: vi.fn() }));

    public constructor(public readonly options: unknown) {
      searchAddonInstances.push(this);
    }
  }

  return {
    terminalInstances,
    fitAddonInstances,
    searchAddonInstances,
    MockTerminal,
    MockFitAddon,
    MockSearchAddon,
    MockWebLinksAddon: class MockWebLinksAddon {},
  };
});

vi.mock('@xterm/xterm', () => ({
  Terminal: xtermMock.MockTerminal,
}));

vi.mock('@xterm/addon-fit', () => ({
  FitAddon: xtermMock.MockFitAddon,
}));

vi.mock('@xterm/addon-search', () => ({
  SearchAddon: xtermMock.MockSearchAddon,
}));

vi.mock('@xterm/addon-web-links', () => ({
  WebLinksAddon: xtermMock.MockWebLinksAddon,
}));

vi.mock('@xterm/addon-unicode11', () => ({
  Unicode11Addon: class MockUnicode11Addon {},
}));

vi.mock('./command-blocks', () => ({
  attachCommandBlocks: commandIntegrationMock.attach,
}));

interface PtyApiMock {
  create: ReturnType<typeof vi.fn<(options: PtyCreateRequest) => Promise<string>>>;
  write: ReturnType<typeof vi.fn<(id: string, data: string) => Promise<void>>>;
  resize: ReturnType<typeof vi.fn<(id: string, cols: number, rows: number) => Promise<void>>>;
  dispose: ReturnType<typeof vi.fn<(id: string) => Promise<void>>>;
  onData: ReturnType<typeof vi.fn<(cb: (id: string, data: string) => void) => () => void>>;
  onExit: ReturnType<typeof vi.fn<(cb: (event: PtyExitEvent) => void) => () => void>>;
}

interface TestTerminalProps {
  cwd?: string;
  initialCommand?: string;
  isActive?: boolean;
  onPtyLifecycle?: (event: PtyLifecycleEvent) => void;
  paneId?: string;
}

function TestTerminal({
  cwd = '/Users/tester/project',
  initialCommand,
  isActive = true,
  onPtyLifecycle,
  paneId = 'pane-1',
}: TestTerminalProps): React.JSX.Element {
  const { containerRef } = useTerminal({
    cwd,
    initialCommand,
    isActive,
    onPtyLifecycle,
    paneId,
  });

  return <div ref={containerRef} />;
}

const initialUi = useUiStore.getState();

describe('useTerminal', () => {
  let ptyApi: PtyApiMock;
  let dataCleanup: Mock<() => void>;
  let exitCleanup: Mock<() => void>;
  let exitListener: ((event: PtyExitEvent) => void) | null;
  let dataListener: ((id: string, data: string) => void) | null;
  let resizeObserverCallback: (() => void) | null;
  let clipboardWriteText: Mock<(text: string) => Promise<void>>;

  function setTerminalSettings(terminal: Partial<AppSettings['terminal']>): void {
    useSettingsStore.setState({
      settings: {
        ...DEFAULT_APP_SETTINGS,
        terminal: {
          ...DEFAULT_APP_SETTINGS.terminal,
          ...terminal,
        },
      },
    });
  }

  beforeEach(() => {
    dataCleanup = vi.fn<() => void>();
    exitCleanup = vi.fn<() => void>();
    dataListener = null;
    exitListener = null;
    resizeObserverCallback = null;
    xtermMock.terminalInstances.length = 0;
    xtermMock.fitAddonInstances.length = 0;
    xtermMock.searchAddonInstances.length = 0;
    commandIntegrationMock.dispose.mockReset();
    commandIntegrationMock.attach.mockReset();
    commandIntegrationMock.selectCommand.mockReset();
    commandIntegrationMock.attach.mockReturnValue({
      dispose: commandIntegrationMock.dispose,
      getCompletedCommands: commandIntegrationMock.getCompletedCommands,
      selectCommand: commandIntegrationMock.selectCommand,
    });
    useSettingsStore.setState({
      settings: structuredClone(DEFAULT_APP_SETTINGS),
      isLoading: false,
      error: null,
    });
    clipboardWriteText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: clipboardWriteText,
      },
    });

    ptyApi = {
      create: vi.fn(() => Promise.resolve('pty-1')),
      write: vi.fn(() => Promise.resolve()),
      resize: vi.fn(() => Promise.resolve()),
      dispose: vi.fn(() => Promise.resolve()),
      onData: vi.fn((cb) => {
        dataListener = cb;
        return dataCleanup;
      }),
      onExit: vi.fn((cb) => {
        exitListener = cb;
        return exitCleanup;
      }),
    };
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: { pty: ptyApi },
    });

    class MockResizeObserver implements ResizeObserver {
      public readonly observe = vi.fn();
      public readonly unobserve = vi.fn();
      public readonly disconnect = vi.fn();

      public constructor(callback: ResizeObserverCallback) {
        resizeObserverCallback = () => {
          callback([], this);
        };
      }
    }

    globalThis.ResizeObserver = MockResizeObserver;

    // Mock document.fonts
    if (typeof document !== 'undefined') {
      let resolveFontsReady: () => void;
      const fontsReady = new Promise<void>((resolve) => {
        resolveFontsReady = resolve;
      });
      Object.defineProperty(document, 'fonts', {
        configurable: true,
        value: {
          ready: fontsReady,
          _resolve: () => resolveFontsReady(),
        },
      });
    }
  });

  afterEach(() => {
    useUiStore.setState(initialUi, true);
    Reflect.deleteProperty(window, 'api');
    Reflect.deleteProperty(navigator, 'clipboard');
    Reflect.deleteProperty(globalThis, 'ResizeObserver');
    if (typeof document !== 'undefined') {
      Reflect.deleteProperty(document, 'fonts');
    }
  });

  it('creates a PTY when the terminal mounts and resizes it after creation', async () => {
    // Given: xterm.js and the preload PTY API are mocked.

    // When: a terminal pane mounts.
    render(<TestTerminal />);

    // Then: the hook creates a PTY for the pane and syncs xterm dimensions to main.
    // 132 cols and 43 rows match MockTerminal.cols/rows — the PTY receives the xterm size as-is.
    await waitFor(() => {
      expect(ptyApi.create).toHaveBeenCalledWith({
        cwd: '/Users/tester/project',
        paneId: 'pane-1',
      });
      expect(ptyApi.resize).toHaveBeenCalledWith('pty-1', 132, 43);
    });
    expect(xtermMock.terminalInstances[0]?.focus).toHaveBeenCalled();
  });

  it('creates xterm with the currently loaded terminal settings', async () => {
    // Given: settings were loaded before the terminal pane mounts.
    setTerminalSettings({
      cursorBlink: false,
      cursorStyle: 'underline',
      macOptionIsMeta: false,
      scrollback: 20_000,
    });

    // When: the terminal pane mounts.
    render(<TestTerminal />);
    await waitFor(() => {
      expect(ptyApi.create).toHaveBeenCalled();
    });

    // Then: the xterm constructor receives the persisted settings.
    expect(xtermMock.terminalInstances[0]?.options).toMatchObject({
      cursorBlink: false,
      cursorStyle: 'underline',
      macOptionIsMeta: false,
      scrollback: 20_000,
    });
  });

  it('activates Unicode 11 width rules for xterm', async () => {
    // Given: xterm.js and the Unicode addon are mocked.

    // When: a terminal pane mounts.
    render(<TestTerminal />);
    await waitFor(() => {
      expect(ptyApi.create).toHaveBeenCalled();
    });

    // Then: xterm uses Unicode 11 cell-width rules for CJK and other wide characters.
    expect(xtermMock.terminalInstances[0]?.unicode.activeVersion).toBe('11');
  });

  it('applies terminal setting changes to the existing xterm instance without recreating the PTY', async () => {
    // Given: a terminal pane has already created its PTY.
    render(<TestTerminal />);
    await waitFor(() => {
      expect(ptyApi.create).toHaveBeenCalled();
    });

    // When: settings change while the pane is mounted.
    setTerminalSettings({
      cursorBlink: false,
      cursorStyle: 'underline',
      macOptionIsMeta: false,
    });

    // Then: live xterm options update and the running PTY is kept.
    await waitFor(() => {
      expect(xtermMock.terminalInstances[0]?.options).toMatchObject({
        cursorBlink: false,
        cursorStyle: 'underline',
        macOptionIsMeta: false,
      });
    });
    expect(ptyApi.create).toHaveBeenCalledOnce();
    expect(ptyApi.dispose).not.toHaveBeenCalled();
  });

  it('applies font setting changes and re-fits the terminal', async () => {
    // Given: a terminal pane is mounted.
    render(<TestTerminal />);
    await waitFor(() => {
      expect(ptyApi.create).toHaveBeenCalled();
    });
    const initialFitCount = xtermMock.fitAddonInstances[0]?.fit.mock.calls.length ?? 0;

    // When: font settings change.
    setTerminalSettings({
      fontSize: 16,
      fontFamily: 'Fira Code',
      fontWeight: '300',
      fontWeightBold: '600',
    });

    // Then: xterm options are updated and fit is called to handle new cell dimensions.
    await waitFor(() => {
      expect(xtermMock.terminalInstances[0]?.options).toMatchObject({
        fontSize: 16,
        fontFamily: 'Fira Code',
        fontWeight: '300',
        fontWeightBold: '600',
      });
      expect(xtermMock.fitAddonInstances[0]?.fit.mock.calls.length).toBeGreaterThan(
        initialFitCount,
      );
    });
  });

  it('keeps the creation-time scrollback on an existing xterm instance', async () => {
    // Given: a terminal pane was created with the default scrollback.
    render(<TestTerminal />);
    await waitFor(() => {
      expect(ptyApi.create).toHaveBeenCalled();
    });
    const terminal = xtermMock.terminalInstances[0];
    expect(terminal?.options.scrollback).toBe(5000);

    // When: the scrollback setting changes while the pane is mounted.
    setTerminalSettings({ scrollback: 1_000 });
    // A later live setting change forces a re-render that would apply a scrollback update too.
    setTerminalSettings({ cursorBlink: false });
    await waitFor(() => {
      expect(terminal?.options.cursorBlink).toBe(false);
    });

    // Then: the live xterm keeps its original scrollback, so running apps keep their scroll
    // regions.
    expect(terminal?.options.scrollback).toBe(5000);
  });

  it('copies terminal selection to the clipboard only while copy-on-select is enabled', async () => {
    // Given: copy-on-select starts enabled.
    setTerminalSettings({ copyOnSelect: true });
    render(<TestTerminal />);
    await waitFor(() => {
      expect(ptyApi.create).toHaveBeenCalled();
    });

    // When: the terminal selection changes.
    xtermMock.terminalInstances[0]?.emitSelectionChange('selected text');

    // Then: the selected text is copied to the clipboard.
    await waitFor(() => {
      expect(clipboardWriteText).toHaveBeenCalledWith('selected text');
    });

    // When: copy-on-select is disabled and selection changes again.
    setTerminalSettings({ copyOnSelect: false });
    await waitFor(() => {
      expect(
        xtermMock.terminalInstances[0]?.selectionChangeDisposable.dispose,
      ).toHaveBeenCalledOnce();
    });
    xtermMock.terminalInstances[0]?.emitSelectionChange('ignored text');

    // Then: the disabled setting stops further clipboard writes.
    expect(clipboardWriteText).toHaveBeenCalledOnce();
  });

  it('does not copy find match selections to the clipboard while the find bar is open', async () => {
    // Given: copy-on-select is enabled and the pane's find bar is open.
    setTerminalSettings({ copyOnSelect: true });
    render(<TestTerminal />);
    await waitFor(() => {
      expect(ptyApi.create).toHaveBeenCalled();
    });
    const find = paneSearchRegistry.getSource('pane-1')?.find;
    act(() => {
      find?.open({ query: 'error' });
    });

    // When: find moves xterm's selection onto a match.
    xtermMock.terminalInstances[0]?.emitSelectionChange('error');

    // Then: the clipboard is left untouched.
    expect(clipboardWriteText).not.toHaveBeenCalled();

    // When: the find bar closes and the user selects text.
    act(() => {
      find?.close();
    });
    xtermMock.terminalInstances[0]?.emitSelectionChange('selected text');

    // Then: copy-on-select resumes.
    await waitFor(() => {
      expect(clipboardWriteText).toHaveBeenCalledWith('selected text');
    });
  });

  it('attaches command blocks before forwarding PTY output to xterm', async () => {
    // Given: a terminal pane is mounting with the PTY data bridge available.
    render(<TestTerminal />);
    await waitFor(() => {
      expect(dataListener).not.toBeNull();
    });

    // When: main forwards the first PTY output chunk.
    dataListener?.('pty-1', 'first output');

    // Then: the attachment owns the same terminal before the PTY data subscription begins.
    expect(commandIntegrationMock.attach).toHaveBeenCalledExactlyOnceWith(
      xtermMock.terminalInstances[0],
    );
    expect(commandIntegrationMock.attach.mock.invocationCallOrder[0]).toBeLessThan(
      ptyApi.onData.mock.invocationCallOrder[0] ?? 0,
    );
    // The gutter must participate in the initial fit, before the first PTY size is chosen.
    expect(commandIntegrationMock.attach.mock.invocationCallOrder[0]).toBeLessThan(
      xtermMock.fitAddonInstances[0]?.fit.mock.invocationCallOrder[0] ?? 0,
    );
    expect(xtermMock.terminalInstances[0]?.write).toHaveBeenCalledWith('first output');
  });

  it('keeps command blocks attached after PTY exit', async () => {
    // Given: a mounted terminal owns a command-block attachment.
    render(<TestTerminal />);
    await waitFor(() => {
      expect(commandIntegrationMock.attach).toHaveBeenCalledOnce();
      expect(exitListener).not.toBeNull();
    });

    // When: the backing PTY exits but the pane remains mounted.
    exitListener?.({ id: 'pty-1', code: 0, signal: null });

    // Then: the attachment remains available until the pane itself is closed.
    expect(commandIntegrationMock.dispose).not.toHaveBeenCalled();
  });

  it('reports PTY id lifecycle changes', async () => {
    // Given: a terminal pane receives a PTY id callback.
    const onPtyLifecycle = vi.fn<(event: PtyLifecycleEvent) => void>();
    const { unmount } = render(<TestTerminal onPtyLifecycle={onPtyLifecycle} />);

    // When: the PTY is created and then the pane unmounts.
    await waitFor(() => {
      expect(onPtyLifecycle).toHaveBeenCalledWith({ type: 'created', id: 'pty-1' });
    });
    unmount();

    // Then: the owning pane can clear its runtime id without treating unmount as process exit.
    expect(onPtyLifecycle).toHaveBeenCalledWith({ type: 'unmount', id: 'pty-1' });
  });

  it('writes the initial command once after PTY creation', async () => {
    // Given: a terminal pane was created for an SSH host tab.
    const { rerender } = render(<TestTerminal initialCommand="ssh 'dev'" />);

    // When: the PTY is created and the component rerenders with the same command.
    await waitFor(() => {
      expect(ptyApi.write).toHaveBeenCalledWith('pty-1', "ssh 'dev'\r");
    });
    rerender(<TestTerminal initialCommand="ssh 'dev'" />);

    // Then: the command is injected once for that PTY.
    expect(ptyApi.write).toHaveBeenCalledTimes(1);
  });

  it('forwards terminal input to the PTY only', async () => {
    // Given: a terminal pane has an active PTY.
    render(<TestTerminal />);
    await waitFor(() => {
      expect(ptyApi.create).toHaveBeenCalled();
    });

    // When: the user types into the terminal and presses Enter.
    xtermMock.terminalInstances[0]?.emitInput('pnpm run dev');
    xtermMock.terminalInstances[0]?.emitInput('\r');

    // Then: the input reaches the PTY unchanged and nothing else consumes it. A no-echo prompt is
    // indistinguishable from a command line here, so keystrokes must not be interpreted or
    // reported anywhere the UI could display them.
    expect(ptyApi.write).toHaveBeenCalledTimes(2);
    expect(ptyApi.write).toHaveBeenNthCalledWith(1, 'pty-1', 'pnpm run dev');
    expect(ptyApi.write).toHaveBeenNthCalledWith(2, 'pty-1', '\r');
  });

  it('does not write the initial command if PTY creation resolves after unmount', async () => {
    // Given: PTY creation is still pending when the pane is closed.
    let resolveCreate!: (id: string) => void;
    ptyApi.create = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveCreate = resolve;
        }),
    );

    // When: the terminal unmounts before IPC returns the PTY id.
    const { unmount } = render(<TestTerminal initialCommand="ssh 'dev'" />);
    unmount();
    resolveCreate?.('late-pty');
    await waitFor(() => {
      expect(ptyApi.dispose).toHaveBeenCalledWith('late-pty');
    });

    // Then: no command is sent to the disposed process.
    expect(ptyApi.write).not.toHaveBeenCalled();
  });

  it('does not focus an inactive terminal on mount or PTY creation', async () => {
    // Given: the pane belongs to an inactive tab or pane.

    // When: the terminal mounts and creates its PTY.
    render(<TestTerminal isActive={false} />);
    await waitFor(() => {
      expect(ptyApi.create).toHaveBeenCalled();
    });

    // Then: the inactive xterm instance is left mounted but unfocused.
    expect(xtermMock.terminalInstances[0]?.focus).not.toHaveBeenCalled();
  });

  it('exposes direct terminal focus for an inactive pane borrowed by Agents', async () => {
    // Given: an inactive workspace pane stays mounted while Agents owns the visible terminal.
    useUiStore.setState({ activeView: 'agents' });
    render(<TestTerminal isActive={false} />);
    await waitFor(() => expect(ptyApi.create).toHaveBeenCalled());
    const terminal = xtermMock.terminalInstances[0];
    expect(terminal?.focus).not.toHaveBeenCalled();

    // When: the display host requests focus through the registry.
    terminalHostRegistry.getHandle('pane-1')?.focus();

    // Then: xterm receives focus independently of workspace activation, without a new PTY.
    expect(terminal?.focus).toHaveBeenCalledOnce();
    expect(ptyApi.create).toHaveBeenCalledOnce();
  });

  it('focuses the terminal when it becomes active after mount', async () => {
    // Given: a terminal starts inactive but mounted.
    const { rerender } = render(<TestTerminal isActive={false} />);
    await waitFor(() => {
      expect(ptyApi.create).toHaveBeenCalled();
    });

    // When: the pane becomes active after a tab or pane selection change.
    rerender(<TestTerminal isActive />);

    // Then: the existing xterm instance receives focus without recreating the PTY.
    expect(xtermMock.terminalInstances[0]?.focus).toHaveBeenCalledOnce();
    expect(ptyApi.create).toHaveBeenCalledOnce();
  });

  it('does not steal picker focus when a delayed PTY starts, then handles an explicit focus request', async () => {
    // Given: an active pane creates its PTY while a picker is open.
    useUiStore.getState().openProjectPalette();
    render(<TestTerminal isActive />);
    await waitFor(() => expect(ptyApi.resize).toHaveBeenCalled());
    expect(xtermMock.terminalInstances[0]?.focus).not.toHaveBeenCalled();

    // When: selection completes without changing the active pane.
    act(() => {
      useUiStore.getState().closeProjectPalette();
      useUiStore.getState().focusWorkspace();
    });

    // Then: the existing terminal is explicitly focused without restarting its PTY.
    expect(xtermMock.terminalInstances[0]?.focus).toHaveBeenCalledOnce();
    expect(ptyApi.create).toHaveBeenCalledOnce();
  });

  it('cleans up the PTY and listeners when the terminal unmounts', async () => {
    // Given: a mounted terminal with an active PTY id.
    const { unmount } = render(<TestTerminal />);
    await waitFor(() => {
      expect(ptyApi.create).toHaveBeenCalled();
    });

    // When: React unmounts the terminal pane.
    unmount();

    // Then: the backing process, xterm input, and preload listeners are all disposed.
    expect(ptyApi.dispose).toHaveBeenCalledWith('pty-1');
    expect(xtermMock.terminalInstances[0]?.inputDisposable.dispose).toHaveBeenCalledOnce();
    expect(dataCleanup).toHaveBeenCalledOnce();
    expect(exitCleanup).toHaveBeenCalledOnce();
    expect(commandIntegrationMock.dispose).toHaveBeenCalledOnce();
    expect(xtermMock.terminalInstances[0]?.dispose).toHaveBeenCalledOnce();
  });

  it('disposes command blocks before terminal cleanup', async () => {
    // Given: the mounted terminal owns a command-block attachment.
    const { unmount } = render(<TestTerminal />);
    await waitFor(() => {
      expect(commandIntegrationMock.attach).toHaveBeenCalledOnce();
    });

    // When: the owning React terminal unmounts.
    unmount();

    // Then: the attachment is released once before its terminal is destroyed.
    expect(commandIntegrationMock.dispose).toHaveBeenCalledOnce();
    expect(commandIntegrationMock.dispose.mock.invocationCallOrder[0]).toBeLessThan(
      xtermMock.terminalInstances[0]?.dispose.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it.each([
    { code: 7, signal: null, message: '[process exited with code 7]' },
    { code: 0, signal: 15, message: '[process terminated by signal 15]' },
  ])('reports the PTY exit and prints $message', async ({ code, signal, message }) => {
    // Given: a mounted terminal with an active PTY id.
    const onPtyLifecycle = vi.fn<(event: PtyLifecycleEvent) => void>();
    render(<TestTerminal onPtyLifecycle={onPtyLifecycle} />);
    await waitFor(() => {
      expect(onPtyLifecycle).toHaveBeenCalledWith({ type: 'created', id: 'pty-1' });
    });

    // When: main reports process exit.
    const exit = { id: 'pty-1', code, signal };
    exitListener?.(exit);

    // Then: the pane runtime id is cleared.
    expect(onPtyLifecycle).toHaveBeenCalledWith({ type: 'exit', exit });
    expect(xtermMock.terminalInstances[0]?.writeln).toHaveBeenCalledWith(message);
  });

  it('writes PTY output to xterm only for the active PTY id', async () => {
    // Given: a mounted terminal with a registered PTY data listener.
    render(<TestTerminal />);
    await waitFor(() => {
      expect(dataListener).not.toBeNull();
    });

    // When: main emits data for another PTY and then for this pane.
    dataListener?.('other-pty', 'ignored');
    dataListener?.('pty-1', 'visible');

    // Then: only data matching the current runtime id is written to xterm.
    expect(xtermMock.terminalInstances[0]?.write).toHaveBeenCalledTimes(1);
    expect(xtermMock.terminalInstances[0]?.write).toHaveBeenCalledWith('visible');
  });

  it('resizes the PTY when the observed terminal container changes size', async () => {
    // Given: a mounted terminal with a current PTY id.
    // 132 cols and 43 rows match MockTerminal.cols/rows — the PTY receives the xterm size as-is.
    render(<TestTerminal />);
    await waitFor(() => {
      expect(ptyApi.resize).toHaveBeenCalledWith('pty-1', 132, 43);
    });
    ptyApi.resize.mockClear();

    // When: the terminal container resize observer fires.
    resizeObserverCallback?.();

    // Then: the latest xterm dimensions are sent to the main PTY.
    expect(ptyApi.resize).toHaveBeenCalledWith('pty-1', 132, 43);
  });

  it('does not recreate the PTY when cwd props change after mount', async () => {
    // Given: a mounted terminal whose process was created from the initial cwd.
    const { rerender } = render(<TestTerminal cwd="/Users/tester/project" />);
    await waitFor(() => {
      expect(ptyApi.create).toHaveBeenCalledWith({
        cwd: '/Users/tester/project',
        paneId: 'pane-1',
      });
    });

    // When: the pane cwd prop changes after a future OSC 7 update.
    rerender(<TestTerminal cwd="/Users/tester/other" />);

    // Then: the running shell is kept alive instead of being replaced by a new PTY.
    expect(ptyApi.create).toHaveBeenCalledOnce();
    expect(ptyApi.dispose).not.toHaveBeenCalled();
  });

  it('re-fits the terminal after fonts are ready', async () => {
    // Given: a terminal is mounting while fonts are loading.
    render(<TestTerminal />);

    // 1. Initial fit on mount.
    // 2. fitAndResize on PTY creation success.
    await waitFor(() => {
      expect(ptyApi.create).toHaveBeenCalled();
      expect(xtermMock.fitAddonInstances[0]?.fit).toHaveBeenCalledTimes(2);
    });

    // When: fonts become ready.
    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    (document.fonts as any)._resolve();

    // Then: fit is called a 3rd time.
    await waitFor(() => {
      expect(xtermMock.fitAddonInstances[0]?.fit).toHaveBeenCalledTimes(3);
    });
  });

  it('does not re-fit if the component unmounts before fonts are ready', async () => {
    // Given: a terminal mounts and then quickly unmounts.
    const { unmount } = render(<TestTerminal />);

    await waitFor(() => {
      expect(ptyApi.create).toHaveBeenCalled();
    });
    const fitSpy = xtermMock.fitAddonInstances[0]?.fit;
    expect(fitSpy).toHaveBeenCalledTimes(2);
    unmount();

    // When: fonts finally become ready.
    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    (document.fonts as any)._resolve();

    // Then: no further fit calls are made (stale closure guard).
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(fitSpy).toHaveBeenCalledTimes(2);
  });
  it('registers its existing terminal and removes it from a borrowed host on unmount', async () => {
    // Given: the terminal owner has created exactly one PTY.
    const { unmount } = render(<TestTerminal />);
    await waitFor(() => {
      expect(ptyApi.resize).toHaveBeenCalled();
    });
    const terminal = xtermMock.terminalInstances[0];
    const handle = terminalHostRegistry.getHandle('pane-1');
    const host = document.createElement('div');
    expect(handle?.element).toBe(terminal?.element);
    // When: an alternative surface borrows it and its owner unmounts.
    const release = terminalHostRegistry.borrow('pane-1', host);
    expect(handle?.element.parentElement).toBe(host);
    expect(ptyApi.create).toHaveBeenCalledOnce();
    unmount();
    release?.();
    // Then: disposal removes the borrowed DOM and stale release cannot restore it.
    expect(terminalHostRegistry.getHandle('pane-1')).toBeUndefined();
    expect(host.childElementCount).toBe(0);
    expect(ptyApi.dispose).toHaveBeenCalledOnce();
  });

  it('registers a find source that loads a search addon only while find is open', async () => {
    // Given: a terminal pane mounts.
    const { unmount } = render(<TestTerminal />);
    await waitFor(() => {
      expect(ptyApi.create).toHaveBeenCalled();
    });
    const terminal = xtermMock.terminalInstances[0];
    const find = paneSearchRegistry.getSource('pane-1')?.find;

    // Then: the find source is registered, no addon is loaded yet, and the overview ruler keeps
    // FitAddon's reserved scrollbar width.
    expect(find).toBeDefined();
    expect(xtermMock.searchAddonInstances).toHaveLength(0);
    expect(terminal?.options.overviewRuler).toEqual({ width: 14 });

    // When: find opens and closes.
    act(() => {
      find?.open({ query: 'error' });
    });
    const searchAddon = xtermMock.searchAddonInstances[0];

    // Then: an addon with the shared result limit is loaded for the search and disposed on close.
    expect(searchAddon?.options).toEqual({ highlightLimit: 1000 });
    expect(terminal?.loadAddon).toHaveBeenCalledWith(searchAddon);
    expect(searchAddon?.findNext).toHaveBeenCalledWith('error', expect.anything());
    act(() => {
      find?.close();
    });
    expect(searchAddon?.dispose).toHaveBeenCalledOnce();

    // When: the pane unmounts.
    unmount();

    // Then: the source is removed and the disposed controller ignores later requests.
    expect(paneSearchRegistry.getSource('pane-1')).toBeUndefined();
    find?.open({ query: 'late' });
    expect(xtermMock.searchAddonInstances).toHaveLength(1);
  });

  it('registers a search source backed by its own command blocks', async () => {
    // Given: a terminal pane mounts with command blocks that accept one id.
    commandIntegrationMock.selectCommand.mockImplementation((id: string) => id === 'command-1');
    const { unmount } = render(<TestTerminal />);
    await waitFor(() => {
      expect(ptyApi.create).toHaveBeenCalled();
    });
    const source = paneSearchRegistry.getSource('pane-1');

    // When: search selects a command and reads the command list.
    const selected = source?.selectCommand('command-1');
    const commands = source?.getCommands();

    // Then: both requests reach the attachment created for this terminal.
    expect(selected).toBe(true);
    expect(commandIntegrationMock.selectCommand).toHaveBeenCalledWith('command-1');
    expect(commands).toEqual([]);
    expect(commandIntegrationMock.getCompletedCommands).toHaveBeenCalled();
    unmount();
  });

  it('unregisters the terminal even when preload is unavailable', () => {
    // Given: xterm can open but the preload PTY API is absent.
    Reflect.deleteProperty(window, 'api');
    const { unmount } = render(<TestTerminal />);
    expect(terminalHostRegistry.getHandle('pane-1')).toBeDefined();
    // When: the smoke-test terminal unmounts.
    unmount();
    // Then: its fallback cleanup leaves no registered host.
    expect(terminalHostRegistry.getHandle('pane-1')).toBeUndefined();
  });
});
