import { useCallback, useSyncExternalStore } from 'react';
import { paneSearchRegistry } from '../../terminal-search/paneSearchRegistry';
import type { TerminalFindController, TerminalFindState } from './terminal-find';

/** Returns the find controller of a mounted pane, following registration changes. */
export function useTerminalFindController(paneId: string): TerminalFindController | undefined {
  return useSyncExternalStore(
    paneSearchRegistry.subscribe,
    () => paneSearchRegistry.getSource(paneId)?.find,
  );
}

/** Subscribes to a find controller's state; `undefined` while the pane has no controller. */
export function useTerminalFindState(
  controller: TerminalFindController | undefined,
): TerminalFindState | undefined {
  const subscribe = useCallback(
    (listener: () => void) => controller?.subscribe(listener) ?? (() => undefined),
    [controller],
  );
  return useSyncExternalStore(subscribe, () => controller?.getSnapshot());
}
