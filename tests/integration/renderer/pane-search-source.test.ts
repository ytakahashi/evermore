import { Terminal } from '@xterm/xterm';
import { describe, expect, it } from 'vite-plus/test';
import { attachCommandBlocks } from '../../../src/renderer/src/components/terminal/command-blocks';
import { createPaneSearchSource } from '../../../src/renderer/src/components/terminal/pane-search-source';
import type { TerminalFindController } from '../../../src/renderer/src/components/terminal/terminal-find';

const ESC = String.fromCharCode(27);
const BEL = String.fromCharCode(7);
const CRLF = String.fromCharCode(13, 10);

function osc(data: string): string {
  return `${ESC}]${data}${BEL}`;
}

function write(terminal: Terminal, data: string): Promise<void> {
  return new Promise((resolve) => {
    terminal.write(data, resolve);
  });
}

/** One shell cycle in the order zsh emits it: A in precmd, B in zle-line-init, then E and C. */
function cycle(command: string, output: string, exitCode = 0): string {
  return (
    `${osc('133;A')}${osc('133;B')}> ${command}${CRLF}` +
    `${osc(`633;E;${command}`)}${osc('133;C')}${output}${osc(`133;D;${exitCode}`)}`
  );
}

describe('pane search source with a real xterm', () => {
  it('keeps output that shares a row with the next prompt outside its prompt range', async () => {
    // Given: output without a trailing newline, followed by a prompt on the same row, as zsh
    // prints it with PROMPT_SP and PROMPT_CR disabled.
    const terminal = new Terminal({ cols: 40, rows: 10, allowProposedApi: true });
    const blocks = attachCommandBlocks(terminal);
    const source = createPaneSearchSource({
      terminal,
      commandBlocks: blocks,
      find: {} as TerminalFindController,
    });
    try {
      await write(terminal, cycle('printf needle', 'needle'));
      await write(terminal, cycle('true', ''));

      // When: search reads the commands and lines.
      const commands = source.getCommands();
      const lines = source.readLogicalLines();

      // Then: the shared row holds the output, and only the second command's later rows are
      // treated as its prompt.
      expect(lines.slice(0, 3)).toEqual([
        { startLine: 0, text: '> printf needle' },
        { startLine: 1, text: 'needle> true' },
        { startLine: 2, text: '' },
      ]);
      expect(commands.map((command) => [command.command, command.promptRange])).toEqual([
        ['printf needle', { startLine: 0, endLine: 1 }],
        ['true', { startLine: 2, endLine: 2 }],
      ]);
    } finally {
      blocks.dispose();
      terminal.dispose();
    }
  });

  it('excludes a prompt that starts on a fresh row', async () => {
    // Given: newline-terminated output, so the next prompt starts at column zero.
    const terminal = new Terminal({ cols: 40, rows: 10, allowProposedApi: true });
    const blocks = attachCommandBlocks(terminal);
    const source = createPaneSearchSource({
      terminal,
      commandBlocks: blocks,
      find: {} as TerminalFindController,
    });
    try {
      await write(terminal, cycle('echo one', `one${CRLF}`));
      await write(terminal, cycle('echo two', `two${CRLF}`));

      // When: search reads the commands.
      const commands = source.getCommands();

      // Then: each prompt range covers exactly its prompt row.
      expect(commands.map((command) => command.promptRange)).toEqual([
        { startLine: 0, endLine: 1 },
        { startLine: 2, endLine: 3 },
      ]);
    } finally {
      blocks.dispose();
      terminal.dispose();
    }
  });
});
