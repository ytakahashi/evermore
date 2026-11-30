import type { ISearchOptions } from '@xterm/addon-search';
import type { IBufferRange, IDisposable } from '@xterm/xterm';
import { vi, type Mock } from 'vite-plus/test';
import type { TerminalFindSearchAddon, TerminalFindTerminal } from '../terminal-find';

type ResultListener = (event: { resultIndex: number; resultCount: number }) => void;

export interface FakeSearchAddon extends TerminalFindSearchAddon {
  findNext: Mock<(term: string, options?: ISearchOptions) => boolean>;
  findPrevious: Mock<(term: string, options?: ISearchOptions) => boolean>;
  clearDecorations: Mock<() => void>;
  dispose: Mock<() => void>;
  emitResults: (resultIndex: number, resultCount: number) => void;
  readonly listenerCount: number;
}

export interface FakeFindTerminal extends TerminalFindTerminal {
  getSelection: Mock<() => string>;
  getSelectionPosition: Mock<() => IBufferRange | undefined>;
  clearSelection: Mock<() => void>;
  focus: Mock<() => void>;
  emitBufferChange: () => void;
}

/** Fake `SearchAddon` that records searches and lets tests emit result changes. */
export function createFakeSearchAddon(): FakeSearchAddon {
  const listeners = new Set<ResultListener>();
  return {
    findNext: vi.fn<(term: string, options?: ISearchOptions) => boolean>(() => true),
    findPrevious: vi.fn<(term: string, options?: ISearchOptions) => boolean>(() => true),
    clearDecorations: vi.fn<() => void>(),
    dispose: vi.fn<() => void>(),
    onDidChangeResults: (listener: ResultListener): IDisposable => {
      listeners.add(listener);
      return {
        dispose: () => {
          listeners.delete(listener);
        },
      };
    },
    emitResults(resultIndex: number, resultCount: number): void {
      for (const listener of listeners) listener({ resultIndex, resultCount });
    },
    get listenerCount(): number {
      return listeners.size;
    },
  };
}

/** Fake terminal surface for the find controller with a fixed selection. */
export function createFakeFindTerminal(selection = ''): FakeFindTerminal {
  const bufferListeners = new Set<() => void>();
  return {
    getSelection: vi.fn<() => string>(() => selection),
    getSelectionPosition: vi.fn<() => IBufferRange | undefined>(() => undefined),
    clearSelection: vi.fn<() => void>(),
    focus: vi.fn<() => void>(),
    onBufferChange: (listener: () => void): IDisposable => {
      bufferListeners.add(listener);
      return {
        dispose: () => {
          bufferListeners.delete(listener);
        },
      };
    },
    emitBufferChange(): void {
      for (const listener of bufferListeners) listener();
    },
  };
}
