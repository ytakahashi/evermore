import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import type { Pane, Tab } from '../../../../shared/types';
import { terminalHostRegistry } from '../../terminal-host/terminalHostRegistry';
import { paneSearchRegistry } from '../../terminal-search/paneSearchRegistry';
import { createFindOnlyPaneSearchSource } from '../../terminal-search/__test-utils__/paneSearchSource';
import { TerminalFindController } from '../terminal/terminal-find';
import {
  createFakeFindTerminal,
  createFakeSearchAddon,
} from '../terminal/__test-utils__/terminal-find';
import { PaneCell } from './PaneCell';

vi.mock('../terminal/TerminalView', () => ({
  TerminalView: () => <div data-testid="terminal-view" />,
}));

const pane: Pane = { id: 'pane-1', cwd: '/tmp' };
const tab: Tab = {
  id: 'tab-1',
  name: 'zsh',
  isCustomName: false,
  layout: { type: 'leaf', paneId: 'pane-1' },
  activePaneId: 'pane-1',
};

function renderPaneCell(): void {
  render(
    <PaneCell
      isActiveWorkspace
      isActiveTab
      isFullscreen={false}
      isFullscreenLayout={false}
      pane={pane}
      rect={{ paneId: 'pane-1', leftPct: 0, topPct: 0, widthPct: 100, heightPct: 100 }}
      tab={tab}
    />,
  );
}

describe('PaneCell find bar', () => {
  const cleanups: Array<() => void> = [];
  let controller: TerminalFindController;

  beforeEach(() => {
    controller = new TerminalFindController({
      terminal: createFakeFindTerminal(),
      createAddon: createFakeSearchAddon,
      resultLimit: 1000,
    });
    cleanups.push(paneSearchRegistry.register(pane.id, createFindOnlyPaneSearchSource(controller)));
  });

  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
    controller.dispose();
  });

  function toolbar(): HTMLElement {
    const button = screen.getByRole('button', { name: 'Maximize pane' });
    if (!button.parentElement) throw new Error('Expected the hover toolbar');
    return button.parentElement;
  }

  it('shows the find bar while open above the hover toolbar in the same corner column', () => {
    // Given: a pane cell whose find state is closed.
    renderPaneCell();
    expect(screen.queryByRole('search')).toBeNull();

    // When: find opens for the pane.
    act(() => {
      controller.open({ query: 'error' });
    });

    // Then: the find bar comes first in the toolbar's column, so the toolbar flows below it at
    // whatever height the bar wraps to.
    const bar = screen.getByRole('search', { name: 'Find in terminal' });
    expect(bar.parentElement).toBe(toolbar().parentElement);
    expect(bar.nextElementSibling).toBe(toolbar());
  });

  it('leaves the find bar to the Agents view while the pane is borrowed', () => {
    // Given: the pane's xterm is borrowed by another surface and find is open.
    const home = document.createElement('div');
    const element = document.createElement('div');
    home.appendChild(element);
    document.body.appendChild(home);
    const unregisterHost = terminalHostRegistry.register(pane.id, {
      element,
      home,
      fit: vi.fn(),
      focus: vi.fn(),
    });
    const release = terminalHostRegistry.borrow(pane.id, document.createElement('div'));
    cleanups.push(() => {
      release?.();
      unregisterHost();
      home.remove();
    });
    controller.open({ query: 'error' });

    // When: the pane cell renders.
    renderPaneCell();

    // Then: it renders no find bar.
    expect(screen.queryByRole('search')).toBeNull();

    // When: the borrower returns the terminal.
    act(() => {
      release?.();
    });

    // Then: the find bar appears in the workspace pane again.
    expect(screen.getByRole('search')).toBeInTheDocument();
  });
});
