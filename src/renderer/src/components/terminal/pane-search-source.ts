import type { IBuffer, Terminal } from '@xterm/xterm';
import type {
  LogicalLine,
  PaneCommandRecord,
  PaneSearchSource,
} from '../../terminal-search/paneSearchRegistry';
import type { TerminalCommandBlocks } from './command-blocks';
import type { TerminalCommandHistoryEntry } from './command-history';
import type { TerminalFindController } from './terminal-find';

export interface PaneSearchSourceOptions {
  terminal: Pick<Terminal, 'buffer'>;
  commandBlocks: Pick<TerminalCommandBlocks, 'getCompletedCommands' | 'selectCommand'>;
  find: TerminalFindController;
}

/**
 * Builds the search source one terminal registers in `paneSearchRegistry`.
 *
 * Every read is taken on demand from the live xterm and command history, so the source itself
 * holds no scrollback text.
 */
export function createPaneSearchSource(options: PaneSearchSourceOptions): PaneSearchSource {
  const { terminal, commandBlocks, find } = options;
  return {
    isNormalBufferActive: () => terminal.buffer.active.type === 'normal',
    // Command markers only live in the normal buffer, so the alternate screen is never read here.
    readLogicalLines: () => readLogicalLines(terminal.buffer.normal),
    getCommands: () => commandBlocks.getCompletedCommands().map(toPaneCommandRecord),
    selectCommand: (id) => commandBlocks.selectCommand(id),
    find,
  };
}

/**
 * Joins soft-wrapped rows into logical lines the same way `@xterm/addon-search` does, so a
 * substring count over these lines matches the Find bar's count for the same buffer.
 *
 * Wrapped rows at the head of the buffer are skipped: their first row was trimmed from
 * scrollback, and the addon cannot select matches in them when searching backwards, which is how
 * a search result opens the Find bar.
 */
export function readLogicalLines(buffer: Pick<IBuffer, 'getLine' | 'length'>): LogicalLine[] {
  const lines: LogicalLine[] = [];
  let current: { startLine: number; parts: string[] } | null = null;
  for (let index = 0; index < buffer.length; index += 1) {
    const line = buffer.getLine(index);
    if (!line) {
      continue;
    }
    if (line.isWrapped && current === null) {
      continue;
    }
    if (!line.isWrapped || current === null) {
      if (current !== null) {
        lines.push({ startLine: current.startLine, text: current.parts.join('') });
      }
      current = { startLine: index, parts: [] };
    }
    // xterm's buffer is a circular list: once full, `getLine(length)` wraps around to row 0.
    const nextLine = index + 1 < buffer.length ? buffer.getLine(index + 1) : undefined;
    const wrapsToNext = nextLine?.isWrapped ?? false;
    // Trailing blanks of a row that wraps are real content; only the logical line's end is trimmed.
    let text = line.translateToString(!wrapsToNext);
    if (wrapsToNext) {
      const lastCell = line.getCell(line.length - 1);
      // A wide character that did not fit leaves one empty cell before wrapping to the next row.
      if (
        lastCell?.getCode() === 0 &&
        lastCell.getWidth() === 1 &&
        nextLine?.getCell(0)?.getWidth() === 2
      ) {
        text = text.slice(0, -1);
      }
    }
    current.parts.push(text);
  }
  if (current !== null) {
    lines.push({ startLine: current.startLine, text: current.parts.join('') });
  }
  return lines;
}

function toPaneCommandRecord(entry: TerminalCommandHistoryEntry): PaneCommandRecord {
  return {
    id: entry.id,
    command: entry.command,
    exitCode: entry.exitCode,
    completedAt: entry.completedAt,
    promptRange: {
      // A row shared with earlier text is left out of the range so output without a trailing
      // newline stays searchable. The prompt text on that row is then also counted as output,
      // which is the lesser error than hiding the output.
      startLine:
        entry.blockStartMarker.line +
        (entry.blockStartColumn !== null && entry.blockStartColumn > 0 ? 1 : 0),
      // OSC 133;C is emitted after the command line's newline, so the output starts on a later
      // row than the prompt and excluding that row keeps output text out of the prompt range.
      endLine: entry.outputStart.marker.line,
    },
  };
}
