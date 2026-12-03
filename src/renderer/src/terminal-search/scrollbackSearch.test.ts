import { describe, expect, it } from 'vite-plus/test';
import { TERMINAL_FIND_RESULT_LIMIT } from '../../../shared/terminal-constants';
import type { PaneCommandRecord } from './paneSearchRegistry';
import { searchPaneCommands, searchPaneOutput } from './scrollbackSearch';

describe('searchPaneOutput', () => {
  it('counts case-insensitive overlapping matches and excludes overlapping prompt ranges', () => {
    // Given: newer prompt matches, an overlapping pair in output, and a literal at the output boundary.
    const lines = [
      { startLine: 0, text: 'aBaBA' },
      { startLine: 1, text: 'aba prompt' },
      { startLine: 4, text: 'aba prompt' },
      { startLine: 6, text: 'ABA output' },
      { startLine: 7, text: 'aba prompt' },
    ];
    const commands = [
      record('first', 'aba', 1, 0, 1, 6),
      record('second', 'aba', 2, 0, 4, 5),
      record('third', 'aba', 3, 0, 7, 8),
    ];

    // When: the pane is searched with and without shell command records.
    const withCommands = searchPaneOutput('pane', lines, commands, 'AbA');
    const withoutCommands = searchPaneOutput('pane', lines, [], 'AbA');

    // Then: only non-prompt matches count when the command ranges are known.
    expect(withCommands).toEqual({
      paneId: 'pane',
      matchCount: 3,
      isMatchCountCapped: false,
      latestLineText: 'ABA output',
    });
    expect(withoutCommands).toMatchObject({ matchCount: 6, latestLineText: 'aba prompt' });
  });

  it('makes an excerpt around the newest match and caps large result counts', () => {
    // Given: at least the maximum number of hits, and a match far into the newest line.
    const lines = [
      { startLine: 0, text: 'match '.repeat(TERMINAL_FIND_RESULT_LIMIT) },
      { startLine: 1, text: `${'İ'.repeat(100)}MATCH${'💡'.repeat(100)}` },
    ];

    // When: output is searched.
    const result = searchPaneOutput('pane', lines, [], 'match');

    // Then: counting stops at the shared limit and the excerpt preserves the original text.
    expect(result).toEqual({
      paneId: 'pane',
      matchCount: TERMINAL_FIND_RESULT_LIMIT,
      isMatchCountCapped: true,
      latestLineText: `…${'İ'.repeat(48)}MATCH${'💡'.repeat(48)}…`,
    });
  });
});

describe('searchPaneCommands', () => {
  it('groups exact command strings and sorts by the latest execution across groups', () => {
    // Given: repeated, differently cased, and unrelated commands.
    const records = [
      record('a', 'echo Alpha', 1, 0),
      record('b', 'ECHO Alpha', 2, 0),
      record('c', 'echo Alpha', 3, 2),
      record('d', 'ls', 4, 0),
    ];

    // When: a case-insensitive command fragment is searched.
    const matches = searchPaneCommands('pane', records, 'EchO');

    // Then: display values come from the latest run and differently cased strings stay separate.
    expect(matches).toEqual([
      {
        paneId: 'pane',
        command: 'echo Alpha',
        latestCommandId: 'c',
        latestExitCode: 2,
        latestCompletedAt: 3,
        runCount: 2,
      },
      {
        paneId: 'pane',
        command: 'ECHO Alpha',
        latestCommandId: 'b',
        latestExitCode: 0,
        latestCompletedAt: 2,
        runCount: 1,
      },
    ]);
  });
});

function record(
  id: string,
  command: string,
  completedAt: number,
  exitCode: number,
  startLine = 0,
  endLine = 0,
): PaneCommandRecord {
  return { id, command, completedAt, exitCode, promptRange: { startLine, endLine } };
}
