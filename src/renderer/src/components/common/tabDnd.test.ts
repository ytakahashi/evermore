import { describe, expect, it } from 'vite-plus/test';
import { toInsertIndex, toReorderIndex } from './tabDnd';

describe('toReorderIndex', () => {
  it('keeps the index when inserting before a later tab (gap closes)', () => {
    // Given: tab at index 0 dropped before the tab displayed at index 2.
    // When / Then: removing index 0 shifts the target left by one.
    expect(toReorderIndex(0, 2, 'before')).toBe(1);
  });

  it('accounts for the closed gap when inserting after a later tab', () => {
    // Given: tab at index 0 dropped after the tab displayed at index 2.
    expect(toReorderIndex(0, 2, 'after')).toBe(2);
  });

  it('does not shift when inserting before an earlier tab', () => {
    // Given: tab at index 3 dropped before the tab displayed at index 1.
    expect(toReorderIndex(3, 1, 'before')).toBe(1);
  });

  it('resolves a self-drop back to the current index (a no-op for reorder)', () => {
    // Given: a tab dropped onto either edge of its own slot.
    expect(toReorderIndex(2, 2, 'before')).toBe(2);
    expect(toReorderIndex(2, 2, 'after')).toBe(2);
  });
});

describe('toInsertIndex', () => {
  it('inserts at the hovered index when dropping before it', () => {
    // Given: a cross-workspace tab dropped on the leading edge of the tab at index 2.
    // When / Then: no shift compensation applies, so it lands at index 2.
    expect(toInsertIndex(2, 'before')).toBe(2);
  });

  it('inserts after the hovered index when dropping after it', () => {
    // Given: a cross-workspace tab dropped on the trailing edge of the tab at index 2.
    // When / Then: it lands one slot later, at index 3.
    expect(toInsertIndex(2, 'after')).toBe(3);
  });

  it('maps a drop after the first tab to index one (head insert otherwise)', () => {
    // Given: drops on either edge of the first tab.
    expect(toInsertIndex(0, 'before')).toBe(0);
    expect(toInsertIndex(0, 'after')).toBe(1);
  });
});
