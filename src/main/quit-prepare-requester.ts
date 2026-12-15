import { randomUUID } from 'node:crypto';

interface QuitPrepareRequesterOptions {
  /** Delivers the request to the renderer; returns false when no renderer can receive it. */
  send: (payload: { requestId: string }) => boolean;
  timeoutMs: number;
  createId?: () => string;
  setTimeout?: (callback: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
}

/**
 * Asks the renderer to persist debounced state (such as workspace layouts) before quit
 * confirmation reads it, and waits for the renderer's acknowledgement.
 *
 * `request()` never rejects: it resolves on acknowledgement, on timeout, or immediately when no
 * renderer is available, because a hung or missing renderer must not block Cmd+Q. Callers then
 * read whatever main has stored, which may be slightly stale.
 */
export class QuitPrepareRequester {
  private readonly send: QuitPrepareRequesterOptions['send'];
  private readonly timeoutMs: number;
  private readonly createId: () => string;
  private readonly setTimeoutFn: (callback: () => void, ms: number) => unknown;
  private readonly clearTimeoutFn: (handle: unknown) => void;
  private readonly pending = new Map<string, () => void>();

  public constructor(options: QuitPrepareRequesterOptions) {
    this.send = options.send;
    this.timeoutMs = options.timeoutMs;
    this.createId = options.createId ?? randomUUID;
    this.setTimeoutFn =
      options.setTimeout ?? ((callback, ms) => globalThis.setTimeout(callback, ms));
    this.clearTimeoutFn =
      options.clearTimeout ??
      ((handle) => {
        globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>);
      });
  }

  /**
   * Sends a prepare request and resolves once the renderer acknowledges it or the timeout passes.
   */
  public request(): Promise<void> {
    const requestId = this.createId();

    return new Promise<void>((resolve) => {
      const timer = this.setTimeoutFn(() => {
        this.pending.delete(requestId);
        resolve();
      }, this.timeoutMs);
      this.pending.set(requestId, () => {
        this.clearTimeoutFn(timer);
        resolve();
      });

      let sent = false;
      try {
        sent = this.send({ requestId });
      } catch (_error: unknown) {
        // A window destroyed between the availability check and `send` throws; treat it the same
        // as having no renderer so quit confirmation continues.
        sent = false;
      }

      if (!sent) {
        this.complete(requestId);
      }
    });
  }

  /**
   * Resolves the request with this id. Unknown or already settled ids are ignored, since a late
   * acknowledgement after a timeout is expected and harmless.
   */
  public complete(requestId: string): void {
    const settle = this.pending.get(requestId);
    if (!settle) {
      return;
    }

    this.pending.delete(requestId);
    settle();
  }
}
