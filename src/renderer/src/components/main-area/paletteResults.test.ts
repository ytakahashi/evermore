import { describe, expect, it } from 'vite-plus/test';
import {
  createPaletteResults,
  searchPaletteScrollback,
  type PaneSearchSnapshot,
} from './paletteResults';
import type { TabSearchEntry } from './tabSearch';

describe('palette results', () => {
  it('limits sections independently and orders commands across panes by recency', () => {
    // Given: more matches than the palette can show in every section, all with identical commands.
    const tabs: TabSearchEntry[] = Array.from({ length: 13 }, (_, index) => ({
      workspaceId: 'workspace',
      workspaceName: 'Workspace',
      tabId: `tab-${index}`,
      tabName: `Search ${index}`,
      paneTitles: [],
      isActive: false,
    }));
    const snapshots: PaneSearchSnapshot[] = tabs.map((tab, index) => ({
      workspaceId: tab.workspaceId,
      workspaceName: tab.workspaceName,
      tabId: tab.tabId,
      paneId: `pane-${index}`,
      paneTitle: 'Shell',
      lines: [{ startLine: 1, text: 'Search result' }],
      commands: [
        {
          id: `command-${index}`,
          command: 'echo search',
          completedAt: index,
          exitCode: 0,
          promptRange: { startLine: 0, endLine: 1 },
        },
      ],
    }));
    const scrollback = searchPaletteScrollback(snapshots, 'search', 'pane-12');

    // When: the results are assembled for a full query and one-character queries.
    const matches = createPaletteResults(tabs, 'search', scrollback);
    const shortMatches = createPaletteResults(tabs, 's', scrollback);
    const initialMatches = createPaletteResults(tabs, '', []);
    const singleEmojiMatches = createPaletteResults(tabs, '💡', scrollback);

    // Then: each group has its own limit and short queries only include tab matches.
    expect(matches.map((result) => result.kind)).toEqual([
      ...Array.from({ length: 6 }, () => 'tab'),
      ...Array.from({ length: 5 }, () => 'command'),
      ...Array.from({ length: 5 }, () => 'output'),
    ]);
    expect(matches.slice(6, 11).map((result) => result.tabId)).toEqual([
      'tab-12',
      'tab-11',
      'tab-10',
      'tab-9',
      'tab-8',
    ]);
    expect(matches.slice(11).map((result) => result.tabId)).toEqual([
      'tab-12',
      'tab-0',
      'tab-1',
      'tab-2',
      'tab-3',
    ]);
    expect(initialMatches).toHaveLength(12);
    expect(shortMatches).toHaveLength(12);
    expect(shortMatches.every((result) => result.kind === 'tab')).toBe(true);
    expect(singleEmojiMatches).toEqual([]);
  });
});
