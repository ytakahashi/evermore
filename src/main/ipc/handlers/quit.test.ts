import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { IPC } from '../../../shared/ipc-channels';
import { ipcMainMock, requireHandler, resetIpcMainMock } from './test-utils/ipc-main-mock';
import { registerQuitHandlers } from './quit';

describe('registerQuitHandlers', () => {
  beforeEach(() => {
    resetIpcMainMock();
  });

  it('forwards a validated acknowledgement to the requester', () => {
    // Given: registered quit handlers with an injected requester.
    const complete = vi.fn<(requestId: string) => void>();
    const dispose = registerQuitHandlers({ quitPrepareRequester: { complete } });

    // When: the renderer acknowledges a prepare request.
    requireHandler(IPC.QUIT_PREPARE_COMPLETED)({}, { requestId: 'request-1', extra: true });
    dispose();

    // Then: only the request id reaches the requester and cleanup removes the handler.
    expect(complete).toHaveBeenCalledWith('request-1');
    expect(ipcMainMock.removeHandler).toHaveBeenCalledWith(IPC.QUIT_PREPARE_COMPLETED);
  });

  it('rejects a malformed acknowledgement', () => {
    // Given: registered quit handlers.
    const complete = vi.fn<(requestId: string) => void>();
    registerQuitHandlers({ quitPrepareRequester: { complete } });

    // When/Then: a payload without a string id is rejected before reaching the requester.
    expect(() => requireHandler(IPC.QUIT_PREPARE_COMPLETED)({}, { requestId: 1 })).toThrow();
    expect(complete).not.toHaveBeenCalled();
  });
});
