import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { useWorkspaceStore } from '../stores/workspaceStore';
import { useQuitPrepareBridge } from './useQuitPrepareBridge';

function TestBridge(): React.JSX.Element {
  useQuitPrepareBridge();
  return <div>bridge</div>;
}

describe('useQuitPrepareBridge', () => {
  let prepareCallback: ((payload: { requestId: string }) => void) | null;
  let unsubscribe: ReturnType<typeof vi.fn<() => void>>;
  let completePrepare: ReturnType<typeof vi.fn<(payload: { requestId: string }) => Promise<void>>>;
  let originalFlush: () => Promise<void>;

  beforeEach(() => {
    prepareCallback = null;
    unsubscribe = vi.fn();
    completePrepare = vi.fn(() => Promise.resolve());
    originalFlush = useWorkspaceStore.getState().flushPendingPersistence;

    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        quit: {
          onPrepareRequested: vi.fn((cb: (payload: { requestId: string }) => void) => {
            prepareCallback = cb;
            return unsubscribe;
          }),
          completePrepare,
        },
      } as unknown as Window['api'],
    });
  });

  afterEach(() => {
    // Unmount before restoring the store: a store update would otherwise re-run the effect against
    // the deleted `window.api`.
    cleanup();
    useWorkspaceStore.setState({ flushPendingPersistence: originalFlush });
    Reflect.deleteProperty(window, 'api');
  });

  it('acknowledges a prepare request only after pending workspaces are persisted', async () => {
    // Given: a mounted bridge and a workspace flush that has not finished yet.
    let finishFlush: () => void = () => undefined;
    const flushPendingPersistence = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishFlush = resolve;
        }),
    );
    useWorkspaceStore.setState({ flushPendingPersistence });
    render(<TestBridge />);

    // When: main requests preparation.
    prepareCallback?.({ requestId: 'request-1' });

    // Then: the acknowledgement waits for the flush, then echoes the request id.
    expect(flushPendingPersistence).toHaveBeenCalledOnce();
    await Promise.resolve();
    expect(completePrepare).not.toHaveBeenCalled();
    finishFlush();
    await waitFor(() => {
      expect(completePrepare).toHaveBeenCalledWith({ requestId: 'request-1' });
    });
  });

  it('unsubscribes on unmount', () => {
    // Given: a mounted bridge.
    const { unmount } = render(<TestBridge />);

    // When: the bridge unmounts.
    unmount();

    // Then: the main-process subscription is released.
    expect(unsubscribe).toHaveBeenCalledOnce();
  });
});
