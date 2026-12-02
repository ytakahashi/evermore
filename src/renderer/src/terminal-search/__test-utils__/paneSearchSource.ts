import type { TerminalFindController } from '../../components/terminal/terminal-find';
import type { PaneSearchSource } from '../paneSearchRegistry';

/** Search source with an empty buffer and no commands, for tests that only exercise Find. */
export function createFindOnlyPaneSearchSource(find: TerminalFindController): PaneSearchSource {
  return {
    isNormalBufferActive: () => true,
    readLogicalLines: () => [],
    getCommands: () => [],
    selectCommand: () => false,
    find,
  };
}
