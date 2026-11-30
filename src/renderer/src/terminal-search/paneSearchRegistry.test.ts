import { describe, expect, it, vi } from 'vite-plus/test';
import type { TerminalFindController } from '../components/terminal/terminal-find';
import { createPaneSearchRegistry, type PaneSearchSource } from './paneSearchRegistry';
import { createFindOnlyPaneSearchSource } from './__test-utils__/paneSearchSource';

function source(): PaneSearchSource {
  return createFindOnlyPaneSearchSource({} as TerminalFindController);
}

describe('pane search registry', () => {
  it('returns a registered source until its cleanup runs', () => {
    // Given: an empty registry.
    const registry = createPaneSearchRegistry();
    const paneSource = source();

    // When: a pane registers.
    const unregister = registry.register('pane', paneSource);

    // Then: the source is reachable by pane id.
    expect(registry.getSource('pane')).toBe(paneSource);

    // When: the pane unregisters.
    unregister();

    // Then: the source is gone.
    expect(registry.getSource('pane')).toBeUndefined();
  });

  it('keeps a replacement source when the replaced registration cleans up late', () => {
    // Given: a pane re-registered with a new source.
    const registry = createPaneSearchRegistry();
    const unregisterOld = registry.register('pane', source());
    const replacement = source();
    const unregisterNew = registry.register('pane', replacement);

    // When: the old registration's cleanup runs after the replacement.
    unregisterOld();

    // Then: the replacement stays registered until its own cleanup.
    expect(registry.getSource('pane')).toBe(replacement);
    unregisterNew();
    expect(registry.getSource('pane')).toBeUndefined();
  });

  it('keeps cleanup identity per registration even when a source object is reused', () => {
    // Given: the same source registered twice.
    const registry = createPaneSearchRegistry();
    const shared = source();
    const unregisterFirst = registry.register('pane', shared);
    registry.register('pane', shared);

    // When: the first registration cleans up.
    unregisterFirst();

    // Then: the second registration is untouched.
    expect(registry.getSource('pane')).toBe(shared);
  });

  it('notifies subscribers on register and effective unregister only', () => {
    // Given: a subscriber.
    const registry = createPaneSearchRegistry();
    const listener = vi.fn();
    const unsubscribe = registry.subscribe(listener);

    // When: a pane registers, is replaced, and the stale cleanup runs.
    const unregisterOld = registry.register('pane', source());
    const unregisterNew = registry.register('pane', source());
    unregisterOld();

    // Then: only the two registrations notified.
    expect(listener).toHaveBeenCalledTimes(2);

    // When: the current registration cleans up and the subscriber leaves.
    unregisterNew();
    unsubscribe();
    registry.register('pane', source());

    // Then: removal notified once and the unsubscribed listener hears nothing more.
    expect(listener).toHaveBeenCalledTimes(3);
  });
});
