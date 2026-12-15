import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { QuitPrepareRequester } from './quit-prepare-requester';

describe('QuitPrepareRequester', () => {
  let send: ReturnType<typeof vi.fn<(payload: { requestId: string }) => boolean>>;
  let settled: boolean;

  beforeEach(() => {
    vi.useFakeTimers();
    send = vi.fn(() => true);
    settled = false;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function createRequester(): QuitPrepareRequester {
    return new QuitPrepareRequester({ send, timeoutMs: 500, createId: () => 'request-1' });
  }

  function track(promise: Promise<void>): void {
    void promise.then(() => {
      settled = true;
    });
  }

  it('resolves when the renderer acknowledges the request', async () => {
    // Given: a request delivered to the renderer.
    const requester = createRequester();
    track(requester.request());
    expect(send).toHaveBeenCalledWith({ requestId: 'request-1' });
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);

    // When: the renderer acknowledges it.
    requester.complete('request-1');
    await vi.advanceTimersByTimeAsync(0);

    // Then: the request resolves before the timeout.
    expect(settled).toBe(true);
  });

  it('resolves after the timeout when the renderer never acknowledges', async () => {
    // Given: a request the renderer does not answer.
    const requester = createRequester();
    track(requester.request());

    // When: the timeout passes.
    await vi.advanceTimersByTimeAsync(499);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    // Then: quit confirmation is not blocked, and a late acknowledgement is ignored.
    expect(settled).toBe(true);
    expect(() => {
      requester.complete('request-1');
    }).not.toThrow();
  });

  it.each([
    { name: 'no renderer is available', sendImpl: (): boolean => false },
    {
      name: 'sending throws',
      sendImpl: (): boolean => {
        throw new Error('window destroyed');
      },
    },
  ])('resolves immediately when $name', async ({ sendImpl }) => {
    // Given: the request cannot reach a renderer.
    send = vi.fn(sendImpl);
    const requester = createRequester();

    // When: a request is made.
    track(requester.request());
    await vi.advanceTimersByTimeAsync(0);

    // Then: it resolves without waiting for the timeout.
    expect(settled).toBe(true);
  });

  it('ignores acknowledgements for unknown ids', async () => {
    // Given: a pending request.
    const requester = createRequester();
    track(requester.request());

    // When: an unrelated id is acknowledged.
    requester.complete('other');
    await vi.advanceTimersByTimeAsync(0);

    // Then: the pending request stays open.
    expect(settled).toBe(false);
  });
});
