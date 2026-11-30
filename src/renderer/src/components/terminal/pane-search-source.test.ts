import type { IBuffer, IBufferCell, IBufferLine, IMarker, Terminal } from '@xterm/xterm';
import { describe, expect, it, vi } from 'vite-plus/test';
import type { TerminalCommandHistoryEntry } from './command-history';
import { createPaneSearchSource, readLogicalLines } from './pane-search-source';
import type { TerminalFindController } from './terminal-find';

interface RowSpec {
  /** One entry per cell: '' is an empty cell, null is the trailing half of a wide character. */
  cells: (string | null)[];
  isWrapped?: boolean;
}

const WIDE_TAIL = null;

function cell(chars: string, width: number): IBufferCell {
  return {
    getChars: () => chars,
    getCode: () => chars.codePointAt(0) ?? 0,
    getWidth: () => width,
  } as IBufferCell;
}

function row(spec: RowSpec): IBufferLine {
  const cells = spec.cells.map((chars, index) => {
    if (chars === WIDE_TAIL) return cell('', 0);
    return cell(chars, spec.cells[index + 1] === WIDE_TAIL ? 2 : 1);
  });
  return {
    isWrapped: spec.isWrapped ?? false,
    length: cells.length,
    getCell: (x: number) => cells[x],
    translateToString: (trimRight?: boolean) => {
      // Like xterm: an empty cell renders as a space and a wide character's tail renders nothing.
      const value = cells
        .map((current) => (current.getWidth() === 0 ? '' : current.getChars() || ' '))
        .join('');
      return trimRight ? value.trimEnd() : value;
    },
  } as IBufferLine;
}

function text(value: string, cols: number, isWrapped = false): RowSpec {
  const cells: (string | null)[] = value.split('');
  while (cells.length < cols) cells.push('');
  return { cells, isWrapped };
}

function buffer(rows: RowSpec[]): Pick<IBuffer, 'getLine' | 'length'> {
  const lines = rows.map(row);
  return { length: lines.length, getLine: (index: number) => lines[index] };
}

function marker(line: number): IMarker {
  return { line } as IMarker;
}

function entry(
  overrides: Partial<TerminalCommandHistoryEntry> & { promptLine: number; outputLine: number },
): TerminalCommandHistoryEntry {
  const { promptLine, outputLine, ...rest } = overrides;
  return {
    id: 'command',
    command: 'echo hi',
    exitCode: 0,
    completedAt: 0,
    blockStartMarker: marker(promptLine),
    blockStartColumn: 0,
    promptMarker: marker(promptLine),
    outputStart: { marker: marker(outputLine), column: 0 },
    outputEnd: { marker: marker(outputLine + 1), column: 0 },
    outputFingerprint: { length: 0, hash: '00000000' },
    completionCols: 80,
    endsAtLineStart: true,
    ...rest,
  };
}

describe('readLogicalLines', () => {
  it('joins soft-wrapped rows and trims only the end of each logical line', () => {
    // Given: a line that wraps exactly at a space, followed by an unwrapped line.
    const lines = readLogicalLines(
      buffer([text('npm ', 4), text('run ', 4, true), text('lint', 4, true), text('ok', 4)]),
    );

    // Then: the space at the wrap point survives and each logical line keeps its first row index.
    expect(lines).toEqual([
      { startLine: 0, text: 'npm run lint' },
      { startLine: 3, text: 'ok' },
    ]);
  });

  it('drops the padding cell left when a wide character wraps to the next row', () => {
    // Given: a row whose last cell is empty because the next wide character did not fit.
    const lines = readLogicalLines(
      buffer([{ cells: ['a', 'b', ''] }, { cells: ['日', WIDE_TAIL, 'c'], isWrapped: true }]),
    );

    // Then: the padding is not inserted between the two halves of the text.
    expect(lines).toEqual([{ startLine: 0, text: 'ab日c' }]);
  });

  it('keeps a trailing blank cell when the next row does not start with a wide character', () => {
    // Given: a row ending in a real space that wraps onto a narrow character.
    const lines = readLogicalLines(buffer([text('ab', 3), text('c', 3, true)]));

    // Then: the space is content, not wide-character padding.
    expect(lines).toEqual([{ startLine: 0, text: 'ab c' }]);
  });

  it('skips wrapped rows whose first row was trimmed from scrollback', () => {
    // Given: the oldest rows in the buffer continue a line whose head is already gone.
    const lines = readLogicalLines(
      buffer([text('mid ', 4, true), text('tail', 4, true), text('next', 4)]),
    );

    // Then: only complete logical lines are returned.
    expect(lines).toEqual([{ startLine: 2, text: 'next' }]);
  });

  it('does not read past the last row when the buffer wraps around', () => {
    // Given: a full circular buffer whose row lookup past the end returns the wrapped head row.
    const rows = [text('head', 4), text('ab', 4)].map(row);
    const wrappedHead = row(text('xx', 4, true));
    const lines = readLogicalLines({
      length: rows.length,
      getLine: (index: number) => (index === rows.length ? wrappedHead : rows[index]),
    });

    // Then: the last line is trimmed as a line end instead of being treated as wrapping.
    expect(lines).toEqual([
      { startLine: 0, text: 'head' },
      { startLine: 1, text: 'ab' },
    ]);
  });

  it('returns no lines for an empty buffer', () => {
    // Given / When: an empty buffer is read.
    const lines = readLogicalLines(buffer([]));

    // Then: there is nothing to search.
    expect(lines).toEqual([]);
  });
});

describe('createPaneSearchSource', () => {
  const find = {} as TerminalFindController;

  it('reads the normal buffer even while the alternate screen is active', () => {
    // Given: a terminal showing an alternate screen over a normal buffer with output.
    const normal = buffer([text('build ok', 8)]);
    const alternate = buffer([text('vim', 8)]);
    const terminal = {
      buffer: { active: alternate, normal, alternate },
    } as unknown as Pick<Terminal, 'buffer'>;
    const source = createPaneSearchSource({
      terminal,
      commandBlocks: { getCompletedCommands: () => [], selectCommand: () => false },
      find,
    });

    // When: search reads the pane's lines.
    const lines = source.readLogicalLines();

    // Then: only the normal buffer's text is returned.
    expect(lines).toEqual([{ startLine: 0, text: 'build ok' }]);
  });

  it('maps completed commands to records with the prompt range ending before output', () => {
    // Given: a command whose prompt spans lines 4-5 and whose output starts at line 6.
    const terminal = { buffer: { normal: buffer([]) } } as unknown as Pick<Terminal, 'buffer'>;
    const source = createPaneSearchSource({
      terminal,
      commandBlocks: {
        getCompletedCommands: () => [
          entry({
            id: 'command-1',
            command: 'pnpm test',
            exitCode: 1,
            completedAt: 1_234,
            promptLine: 4,
            outputLine: 6,
          }),
        ],
        selectCommand: () => false,
      },
      find,
    });

    // When: search reads the pane's commands.
    const commands = source.getCommands();

    // Then: the record carries display fields and an end-exclusive prompt range.
    expect(commands).toEqual([
      {
        id: 'command-1',
        command: 'pnpm test',
        exitCode: 1,
        completedAt: 1_234,
        promptRange: { startLine: 4, endLine: 6 },
      },
    ]);
  });

  it.each([
    { name: 'a fresh row', blockStartColumn: 0, startLine: 4 },
    { name: 'an unknown column without OSC 133;A', blockStartColumn: null, startLine: 4 },
    { name: 'a row shared with earlier output', blockStartColumn: 6, startLine: 5 },
  ])('starts the prompt range for a prompt on $name', ({ blockStartColumn, startLine }) => {
    // Given: a command whose block starts at line 4 with the case's column.
    const terminal = { buffer: { normal: buffer([]) } } as unknown as Pick<Terminal, 'buffer'>;
    const source = createPaneSearchSource({
      terminal,
      commandBlocks: {
        getCompletedCommands: () => [entry({ blockStartColumn, promptLine: 4, outputLine: 6 })],
        selectCommand: () => false,
      },
      find,
    });

    // When: search reads the pane's commands.
    const [command] = source.getCommands();

    // Then: a row that also holds earlier output is left out of the prompt range.
    expect(command?.promptRange).toEqual({ startLine, endLine: 6 });
  });

  it('delegates command selection and exposes the find controller', () => {
    // Given: command blocks that accept one id.
    const selectCommand = vi.fn((id: string) => id === 'command-1');
    const terminal = { buffer: { normal: buffer([]) } } as unknown as Pick<Terminal, 'buffer'>;
    const source = createPaneSearchSource({
      terminal,
      commandBlocks: { getCompletedCommands: () => [], selectCommand },
      find,
    });

    // When / Then: selection results come from the command blocks.
    expect(source.selectCommand('command-1')).toBe(true);
    expect(source.selectCommand('missing')).toBe(false);
    expect(selectCommand).toHaveBeenCalledWith('command-1');
    expect(source.find).toBe(find);
  });
});
