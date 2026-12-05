import { useCallback, useEffect, useRef } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Terminal } from '@xterm/xterm';
import { terminalHostRegistry } from '../../terminal-host/terminalHostRegistry';
import { paneSearchRegistry } from '../../terminal-search/paneSearchRegistry';
import { useResizeObserver } from '../../hooks/useResizeObserver';
import type { PtyExitEvent } from '../../../../shared/api-types';
import { DEFAULT_APP_SETTINGS } from '../../../../shared/settings-defaults';
import { TERMINAL_FIND_RESULT_LIMIT } from '../../../../shared/terminal-constants';
import { selectIsWorkspaceInteractive, useUiStore } from '../../stores/uiStore';
import { useSettingsStore } from '../../stores/settingsStore';
import { attachCommandBlocks } from './command-blocks';
import { createPaneSearchSource } from './pane-search-source';
import { TerminalFindController } from './terminal-find';
import { terminalTheme } from './theme';

export type PtyLifecycleEvent =
  | { type: 'created'; id: string }
  | { type: 'unmount'; id: string }
  | { type: 'exit'; exit: PtyExitEvent };

interface UseTerminalOptions {
  cwd: string;
  initialCommand?: string;
  isActive?: boolean;
  onPtyLifecycle?: (event: PtyLifecycleEvent) => void;
  paneId?: string;
}

interface UseTerminalResult {
  containerRef: React.RefObject<HTMLDivElement | null>;
}

/**
 * Connects an xterm.js instance to the main-process PTY API for one terminal pane.
 *
 * The hook owns the renderer-only terminal lifecycle: xterm/addon setup, fit/resize updates,
 * settings application, PTY creation/disposal, PTY data forwarding, focus handling, and optional
 * initial command injection. Pane runtime state itself is owned by the main process; the hook only
 * reports PTY lifecycle events to the caller and never interprets the terminal input stream.
 */
export function useTerminal(options: UseTerminalOptions): UseTerminalResult {
  // Subscribe to a boolean rather than `activeView` so unrelated view changes do not re-render
  // every mounted terminal.
  const isWorkspaceView = useUiStore((state) => state.activeView === 'workspace');
  const terminalFocusRequest = useUiStore((state) => state.terminalFocusRequest);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const findControllerRef = useRef<TerminalFindController | null>(null);
  const ptyIdRef = useRef<string | null>(null);
  const initialOptionsRef = useRef(options);
  const initialCommandWrittenPtyIdsRef = useRef(new Set<string>());
  const isActiveRef = useRef(options.isActive ?? false);
  const onPtyLifecycleRef = useRef(options.onPtyLifecycle);
  const cursorStyle = useSettingsStore(
    (state) => state.settings?.terminal.cursorStyle ?? DEFAULT_APP_SETTINGS.terminal.cursorStyle,
  );
  const cursorBlink = useSettingsStore(
    (state) => state.settings?.terminal.cursorBlink ?? DEFAULT_APP_SETTINGS.terminal.cursorBlink,
  );
  const macOptionIsMeta = useSettingsStore(
    (state) =>
      state.settings?.terminal.macOptionIsMeta ?? DEFAULT_APP_SETTINGS.terminal.macOptionIsMeta,
  );
  const copyOnSelect = useSettingsStore(
    (state) => state.settings?.terminal.copyOnSelect ?? DEFAULT_APP_SETTINGS.terminal.copyOnSelect,
  );
  const fontSize = useSettingsStore(
    (state) => state.settings?.terminal.fontSize ?? DEFAULT_APP_SETTINGS.terminal.fontSize,
  );
  const fontFamily = useSettingsStore(
    (state) => state.settings?.terminal.fontFamily ?? DEFAULT_APP_SETTINGS.terminal.fontFamily,
  );
  const fontWeight = useSettingsStore(
    (state) => state.settings?.terminal.fontWeight ?? DEFAULT_APP_SETTINGS.terminal.fontWeight,
  );
  const fontWeightBold = useSettingsStore(
    (state) =>
      state.settings?.terminal.fontWeightBold ?? DEFAULT_APP_SETTINGS.terminal.fontWeightBold,
  );
  const terminalSettingsRef = useRef({
    cursorStyle,
    cursorBlink,
    macOptionIsMeta,
    fontSize,
    fontFamily,
    fontWeight,
    fontWeightBold,
  });

  const focusIfActive = useCallback((): void => {
    // Delayed PTY creation and resize callbacks must not steal a palette or settings focus.
    if (isActiveRef.current && selectIsWorkspaceInteractive(useUiStore.getState())) {
      terminalRef.current?.focus();
    }
  }, []);

  const fitAndResize = useCallback((): void => {
    const terminal = terminalRef.current;
    const fitAddon = fitAddonRef.current;
    const ptyId = ptyIdRef.current;
    if (!terminal || !fitAddon) {
      return;
    }

    fitAddon.fit();

    if (ptyId) {
      // Use xterm's committed size after `fit()`. Calling `proposeDimensions()` again can observe
      // post-fit rounded cell metrics and produce a value that differs from the actual viewport.
      // CJK character width is handled by Unicode11Addon, so the PTY and xterm use the same column
      // count. Mismatching them would cause shell line-wrap and cursor position calculations to
      // diverge from xterm's display, breaking long commands and tab completion.
      void window.api.pty.resize(ptyId, terminal.cols, terminal.rows);
    }
  }, []);

  useEffect(() => {
    terminalSettingsRef.current = {
      cursorStyle,
      cursorBlink,
      macOptionIsMeta,
      fontSize,
      fontFamily,
      fontWeight,
      fontWeightBold,
    };

    const terminal = terminalRef.current;
    if (!terminal) {
      return;
    }

    terminal.options.cursorStyle = cursorStyle;
    terminal.options.cursorBlink = cursorBlink;
    terminal.options.macOptionIsMeta = macOptionIsMeta;
    terminal.options.fontSize = fontSize;
    terminal.options.fontFamily = fontFamily;
    terminal.options.fontWeight = fontWeight;
    terminal.options.fontWeightBold = fontWeightBold;

    // Font changes affect cell dimensions, so we must re-fit
    fitAndResize();
  }, [
    cursorStyle,
    cursorBlink,
    macOptionIsMeta,
    fontSize,
    fontFamily,
    fontWeight,
    fontWeightBold,
    fitAndResize,
  ]);

  useEffect(() => {
    isActiveRef.current = options.isActive ?? false;
  }, [options.isActive]);

  useEffect(() => {
    onPtyLifecycleRef.current = options.onPtyLifecycle;
  }, [options.onPtyLifecycle]);

  useResizeObserver(containerRef, fitAndResize);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    const initialTerminalSettings = terminalSettingsRef.current;
    const terminal = new Terminal({
      allowProposedApi: true,
      cursorBlink: initialTerminalSettings.cursorBlink,
      cursorStyle: initialTerminalSettings.cursorStyle,
      fontFamily: initialTerminalSettings.fontFamily,
      fontSize: initialTerminalSettings.fontSize,
      fontWeight: initialTerminalSettings.fontWeight,
      fontWeightBold: initialTerminalSettings.fontWeightBold,
      macOptionIsMeta: initialTerminalSettings.macOptionIsMeta,
      // Read once at creation and never updated on a live xterm: changing `scrollback` makes xterm
      // resize both buffers in place, which resets any DECSTBM scroll region the running app set
      // without a SIGWINCH to make the app restore it. New values apply to panes created later.
      scrollback:
        useSettingsStore.getState().settings?.terminal.scrollback ??
        DEFAULT_APP_SETTINGS.terminal.scrollback,
      // Find matches are marked on the scrollbar. FitAddon reserves `overviewRuler.width` (14px
      // when unset) for the scrollbar, so keeping 14 leaves the PTY column count unchanged.
      overviewRuler: { width: 14 },
      theme: terminalTheme,
    });
    const fitAddon = new FitAddon();
    const unicode11Addon = new Unicode11Addon();

    terminal.loadAddon(fitAddon);
    terminal.loadAddon(unicode11Addon);
    terminal.loadAddon(new WebLinksAddon());
    terminal.open(container);
    // The gutter must exist before the first fit so PTY columns account for its padding.
    const commandBlocks = attachCommandBlocks(terminal);
    // Activate Unicode 11 so CJK and other wide characters are measured as 2 columns. This must be
    // set after `open()` because the terminal's unicode service is initialised during that call.
    terminal.unicode.activeVersion = '11';
    // The controller lives exactly as long as this xterm. It loads a search addon only while the
    // Find bar is open; any addon still loaded is also disposed with the terminal.
    const findController = new TerminalFindController({
      terminal: {
        getSelection: () => terminal.getSelection(),
        getSelectionPosition: () => terminal.getSelectionPosition(),
        clearSelection: () => terminal.clearSelection(),
        focus: () => terminal.focus(),
        onBufferChange: (listener) => terminal.buffer.onBufferChange(listener),
      },
      createAddon: () => {
        const searchAddon = new SearchAddon({ highlightLimit: TERMINAL_FIND_RESULT_LIMIT });
        terminal.loadAddon(searchAddon);
        return searchAddon;
      },
      resultLimit: TERMINAL_FIND_RESULT_LIMIT,
    });
    terminalRef.current = terminal;
    fitAddonRef.current = fitAddon;
    findControllerRef.current = findController;
    const paneId = initialOptionsRef.current.paneId;
    // Only xterm's root may move. Its React container and PTY remain owned by this hook.
    const unregisterHost =
      paneId && terminal.element
        ? terminalHostRegistry.register(paneId, {
            element: terminal.element,
            home: container,
            fit: fitAndResize,
            focus: () => terminal.focus(),
          })
        : undefined;
    const unregisterSearch = paneId
      ? paneSearchRegistry.register(
          paneId,
          createPaneSearchSource({ terminal, commandBlocks, find: findController }),
        )
      : undefined;
    fitAndResize();

    // Re-fit once fonts are ready to ensure accurate cell width measurements
    if (typeof document !== 'undefined' && 'fonts' in document) {
      void document.fonts.ready.then(() => {
        if (terminalRef.current === terminal && fitAddonRef.current === fitAddon) {
          fitAndResize();
        }
      });
    }

    focusIfActive();
    const ptyApi = window.api?.pty;
    if (!ptyApi) {
      // Vitest/jsdom renders this component without Electron's preload. Showing a terminal-local
      // message keeps smoke tests simple while making a broken preload obvious in development.
      terminal.writeln('Terminal API is unavailable.');
      return () => {
        unregisterHost?.();
        unregisterSearch?.();
        findController.dispose();
        commandBlocks.dispose();
        terminal.dispose();
        terminalRef.current = null;
        fitAddonRef.current = null;
        findControllerRef.current = null;
      };
    }

    let disposed = false;
    const dataCleanup = ptyApi.onData((id, data) => {
      if (id === ptyIdRef.current) {
        terminal.write(data);
      }
    });
    const exitCleanup = ptyApi.onExit((exit) => {
      if (exit.id === ptyIdRef.current) {
        terminal.writeln('');
        terminal.writeln(
          exit.signal === null
            ? `[process exited with code ${exit.code}]`
            : `[process terminated by signal ${exit.signal}]`,
        );
        ptyIdRef.current = null;
        onPtyLifecycleRef.current?.({ type: 'exit', exit });
      }
    });
    // Keystrokes are forwarded to the PTY and nowhere else. Pane runtime state is derived in the
    // main process from shell integration sequences and the process table, so no interpretation of
    // the input stream happens here: a no-echo prompt (sudo, ssh passphrases) is indistinguishable
    // from a command line at this layer, and treating one as the other put secrets on screen.
    const inputDisposable = terminal.onData((data) => {
      const ptyId = ptyIdRef.current;
      if (ptyId) {
        void ptyApi.write(ptyId, data);
      }
    });

    // cwd is a process creation input, not live terminal state. Live cwd updates flow through the
    // main-process pane runtime feed and reach the workspace store via `usePaneInfoBridge`; this
    // hook intentionally never restarts the running shell because of prop drift.
    const initialOptions = initialOptionsRef.current;
    void ptyApi
      .create({
        cwd: initialOptions.cwd,
        paneId: initialOptions.paneId,
      })
      .then((id) => {
        if (disposed) {
          // PTY creation crosses the IPC boundary and can complete after React has unmounted this
          // pane. Disposing the late process prevents orphan shells when users close panes quickly.
          void ptyApi.dispose(id);
          return;
        }

        ptyIdRef.current = id;
        onPtyLifecycleRef.current?.({ type: 'created', id });
        fitAndResize();
        focusIfActive();

        const initialCommand = initialOptions.initialCommand;
        if (initialCommand && !initialCommandWrittenPtyIdsRef.current.has(id)) {
          initialCommandWrittenPtyIdsRef.current.add(id);
          // Fire-and-forget: IPC failures here surface through subsequent terminal silence;
          // retrying would risk replaying the command twice if the PTY is still alive.
          void ptyApi.write(id, `${initialCommand}\r`);
        }
      });

    return () => {
      disposed = true;
      unregisterHost?.();
      unregisterSearch?.();
      const ptyId = ptyIdRef.current;
      ptyIdRef.current = null;
      if (ptyId) {
        onPtyLifecycleRef.current?.({ type: 'unmount', id: ptyId });
        void ptyApi.dispose(ptyId);
      }
      inputDisposable.dispose();
      dataCleanup();
      exitCleanup();
      findController.dispose();
      commandBlocks.dispose();
      terminal.dispose();
      terminalRef.current = null;
      fitAddonRef.current = null;
      findControllerRef.current = null;
    };
  }, [fitAndResize, focusIfActive]);

  useEffect(() => {
    const terminal = terminalRef.current;
    if (!terminal || !copyOnSelect) {
      return;
    }

    const selectionDisposable = terminal.onSelectionChange(() => {
      // Find selects each match through xterm's selection, including the addon's rescans on new
      // output. Copying those would overwrite the clipboard on every step, so it pauses while open.
      if (findControllerRef.current?.getSnapshot().isOpen) {
        return;
      }
      const selection = terminal.getSelection();
      if (!selection || typeof navigator === 'undefined' || !navigator.clipboard) {
        return;
      }

      void navigator.clipboard.writeText(selection).catch((_error: unknown) => {
        // Clipboard writes can be rejected by browser permissions. Copy-on-select is best-effort,
        // and the normal explicit copy shortcuts still work, so there is nothing useful to recover.
      });
    });

    return () => {
      selectionDisposable.dispose();
    };
  }, [copyOnSelect]);

  // Closing a picker is deliberately not a trigger: a canceled picker restores the focus it found,
  // and only a completed selection asks for terminal focus via `terminalFocusRequest`.
  useEffect(() => {
    focusIfActive();
  }, [focusIfActive, options.isActive, isWorkspaceView, terminalFocusRequest]);

  return { containerRef };
}
