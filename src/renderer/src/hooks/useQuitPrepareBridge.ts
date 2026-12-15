import { useEffect } from 'react';
import { useWorkspaceStore } from '../stores/workspaceStore';

/**
 * Answers main's pre-quit request by persisting debounced workspace changes, so the quit
 * confirmation names the tab and workspace a running process is in now rather than where it was
 * before the last move or rename.
 */
export function useQuitPrepareBridge(): void {
  const flushPendingPersistence = useWorkspaceStore((state) => state.flushPendingPersistence);

  useEffect(() => {
    return window.api.quit.onPrepareRequested(({ requestId }) => {
      // `flushPendingPersistence` never rejects, and main stops waiting after a timeout, so the
      // acknowledgement's own failure (e.g. the window closing) is safe to ignore.
      void flushPendingPersistence()
        .then(() => window.api.quit.completePrepare({ requestId }))
        .catch(() => undefined);
    });
  }, [flushPendingPersistence]);
}
