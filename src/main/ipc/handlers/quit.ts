import { ipcMain } from 'electron';
import { IPC } from '../../../shared/ipc-channels';
import type { QuitPrepareRequester } from '../../quit-prepare-requester';
import { readStringIdPayload } from '../validation';

interface RegisterQuitHandlersOptions {
  quitPrepareRequester: Pick<QuitPrepareRequester, 'complete'>;
}

/**
 * Receives the renderer's acknowledgement that it has persisted state for quit confirmation.
 *
 * The request id needs no authorization check: an unknown id is ignored, and acknowledging a real
 * one early only makes quit confirmation read slightly older state.
 */
export function registerQuitHandlers(options: RegisterQuitHandlersOptions): () => void {
  ipcMain.handle(IPC.QUIT_PREPARE_COMPLETED, (_event, payload: unknown) => {
    options.quitPrepareRequester.complete(
      readStringIdPayload(payload, 'requestId', IPC.QUIT_PREPARE_COMPLETED),
    );
  });

  return () => {
    ipcMain.removeHandler(IPC.QUIT_PREPARE_COMPLETED);
  };
}
