import { TERMINAL_FIND_RESULT_LIMIT } from '../../../shared/terminal-constants';
import type { LogicalLine, PaneCommandRecord } from './paneSearchRegistry';

export interface PaneOutputMatch {
  paneId: string;
  matchCount: number;
  isMatchCountCapped: boolean;
  latestLineText: string;
}

export interface PaneCommandMatch {
  paneId: string;
  command: string;
  latestCommandId: string;
  latestExitCode: number | null;
  latestCompletedAt: number;
  runCount: number;
}

const EXCERPT_CONTEXT = 48;

/** Searches logical lines in buffer order, excluding the prompts of recorded commands. */
export function searchPaneOutput(
  paneId: string,
  lines: readonly LogicalLine[],
  commands: readonly PaneCommandRecord[],
  query: string,
): PaneOutputMatch | null {
  if (query === '') return null;

  const needle = query.toLowerCase();
  const promptRanges = commands.map(({ promptRange }) => promptRange);
  promptRanges.sort((a, b) => a.endLine - b.endLine);
  let earliestPromptStart = Infinity;
  let latestLineText = '';
  let matchCount = 0;

  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index];
    if (!line) continue;

    // Only ranges ending after this row can cover it. Track their earliest start so overlapping
    // prompts still exclude the row without checking every command for every line.
    let range = promptRanges.at(-1);
    while (range && range.endLine > line.startLine) {
      earliestPromptStart = Math.min(earliestPromptStart, range.startLine);
      promptRanges.pop();
      range = promptRanges.at(-1);
    }
    if (line.startLine >= earliestPromptStart) continue;

    const haystack = line.text.toLowerCase();
    let matchIndex = haystack.lastIndexOf(needle);
    if (matchIndex === -1) continue;
    if (matchCount === 0) {
      latestLineText = excerpt(line.text, haystack, matchIndex, needle.length);
    }

    while (matchIndex >= 0) {
      matchCount += 1;
      if (matchCount === TERMINAL_FIND_RESULT_LIMIT) {
        return { paneId, matchCount, isMatchCountCapped: true, latestLineText };
      }
      if (matchIndex === 0) break;
      // SearchAddon counts overlapping occurrences by advancing by one position.
      matchIndex = haystack.lastIndexOf(needle, matchIndex - 1);
    }
  }

  return matchCount > 0 ? { paneId, matchCount, isMatchCountCapped: false, latestLineText } : null;
}

/** Groups matching command strings within a pane and orders them by their latest completion. */
export function searchPaneCommands(
  paneId: string,
  commands: readonly PaneCommandRecord[],
  query: string,
): PaneCommandMatch[] {
  if (query === '') return [];

  const needle = query.toLowerCase();
  const matches = new Map<string, PaneCommandMatch>();
  for (const command of commands) {
    if (!command.command.toLowerCase().includes(needle)) continue;

    const match = matches.get(command.command);
    if (match && match.latestCompletedAt > command.completedAt) {
      match.runCount += 1;
      continue;
    }

    // History is in execution order, so the later record wins when timestamps are equal.
    matches.set(command.command, {
      paneId,
      command: command.command,
      latestCommandId: command.id,
      latestExitCode: command.exitCode,
      latestCompletedAt: command.completedAt,
      runCount: (match?.runCount ?? 0) + 1,
    });
  }

  return [...matches.values()].sort((a, b) => b.latestCompletedAt - a.latestCompletedAt);
}

function excerpt(text: string, folded: string, matchIndex: number, matchLength: number): string {
  let matchStart = matchIndex;
  let matchEnd = matchIndex + matchLength;
  if (text.length !== folded.length) {
    // Lowercasing can expand a character, so folded offsets may not index the original text.
    let originalOffset = 0;
    let foldedOffset = 0;
    for (const character of text) {
      foldedOffset += character.toLowerCase().length;
      if (foldedOffset <= matchIndex) matchStart = originalOffset + character.length;
      originalOffset += character.length;
      if (foldedOffset >= matchEnd) {
        matchEnd = originalOffset;
        break;
      }
    }
  }
  const before = Array.from(text.slice(0, matchStart)).slice(-EXCERPT_CONTEXT);
  const after = Array.from(text.slice(matchEnd)).slice(0, EXCERPT_CONTEXT);
  const prefix = before.join('');
  const suffix = after.join('');
  return (
    (prefix.length < matchStart ? '…' : '') +
    prefix +
    text.slice(matchStart, matchEnd) +
    suffix +
    (matchEnd + suffix.length < text.length ? '…' : '')
  );
}
