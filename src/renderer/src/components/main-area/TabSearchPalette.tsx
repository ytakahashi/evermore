import { Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { usePaneInfoStore } from '../../stores/paneInfoStore';
import { selectIsWorkspaceInteractive, useUiStore } from '../../stores/uiStore';
import { selectActivePane, selectActiveTab, useWorkspaceStore } from '../../stores/workspaceStore';
import { terminalHostRegistry } from '../../terminal-host/terminalHostRegistry';
import { paneSearchRegistry } from '../../terminal-search/paneSearchRegistry';
import { usePickerSession } from '../common/usePickerSession';
import {
  capturePaneSearchSnapshot,
  createPaletteResults,
  getScrollbackQuery,
  searchPaletteScrollback,
  type PaletteResult,
  type PaneSearchSnapshot,
  type ScrollbackPaletteResult,
} from './paletteResults';
import { createTabSearchEntries } from './tabSearch';

const SCROLLBACK_DEBOUNCE_MS = 100;
const SECTIONS = [
  { kind: 'tab', title: 'Tabs' },
  { kind: 'command', title: 'Commands' },
  { kind: 'output', title: 'Output' },
] as const;
const relativeTime = new Intl.RelativeTimeFormat('en', { style: 'narrow', numeric: 'auto' });

/**
 * Renders the quick picker for tabs and terminal scrollback in open workspaces.
 * Mounting only while open gives each session a fresh query, selection, and scrollback snapshot.
 */
export function TabSearchPalette(): React.JSX.Element | null {
  const isOpen = useUiStore((state) => state.tabSearchOpen);
  return isOpen ? <TabPicker /> : null;
}

function TabPicker(): React.JSX.Element {
  const closePicker = useUiStore((state) => state.closeTabSearch);
  const workspaces = useWorkspaceStore((state) => state.workspaces);
  const activeWorkspaceId = useWorkspaceStore((state) => state.activeWorkspaceId);
  const activePaneId = useWorkspaceStore((state) => selectActivePane(state)?.id);
  const paneInfosByPtyId = usePaneInfoStore((state) => state.infosByPtyId);
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [scrollback, setScrollback] = useState<{
    query: string;
    matches: ScrollbackPaletteResult[];
  } | null>(null);
  const snapshots = useRef<PaneSearchSnapshot[] | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const { dialogRef, inputRef, close, onKeyDown } = usePickerSession({
    focusRequest: 0,
    selectIsOpen: (state) => state.tabSearchOpen,
    closePicker,
  });

  const entries = useMemo(
    () => createTabSearchEntries(workspaces, activeWorkspaceId, paneInfosByPtyId),
    [activeWorkspaceId, paneInfosByPtyId, workspaces],
  );
  const scrollbackQuery = getScrollbackQuery(query);
  // Keep results from a previous query out of the keyboard and pointer selection paths.
  const currentMatches =
    scrollback && scrollback.query === scrollbackQuery ? scrollback.matches : [];
  const results = createPaletteResults(entries, query, currentMatches);
  const clampedSelectedIndex = Math.min(selectedIndex, Math.max(0, results.length - 1));
  const selectedEntry = results[clampedSelectedIndex];
  const isScrollbackEnabled = scrollbackQuery !== null;
  const isSearching = isScrollbackEnabled && scrollback?.query !== scrollbackQuery;

  useEffect(() => {
    if (!isScrollbackEnabled) return;

    // Snapshot once per mounted picker so output written while it is open cannot shift results.
    snapshots.current ??= capturePaneSearchSnapshot(
      workspaces,
      paneInfosByPtyId,
      paneSearchRegistry,
    );
  }, [isScrollbackEnabled, workspaces, paneInfosByPtyId]);

  useEffect(() => {
    const panes = snapshots.current;
    if (scrollbackQuery === null || panes === null) return;

    const timer = setTimeout(() => {
      setScrollback({
        query: scrollbackQuery,
        matches: searchPaletteScrollback(panes, scrollbackQuery, activePaneId),
      });
    }, SCROLLBACK_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [scrollbackQuery, activePaneId]);

  const selectEntry = (entry: PaletteResult): void => {
    const workspace = useWorkspaceStore.getState();
    const ui = useUiStore.getState();
    if (entry.kind !== 'tab' && ui.fullscreenPaneId && ui.fullscreenPaneId !== entry.paneId) {
      // The terminal focus effect needs the destination to be visible on the first commit.
      ui.clearFullscreen();
    }
    workspace.selectWorkspaceTab(entry.workspaceId, entry.tabId);
    if (entry.kind !== 'tab') workspace.setActivePane(entry.paneId);
    close(false);
    ui.focusWorkspace();
    if (entry.kind !== 'tab') revealScrollbackResult(entry);
  };

  const handleBackdropMouseDown = (event: MouseEvent<HTMLDivElement>): void => {
    if (event.target === event.currentTarget) close();
  };

  const handleInputKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (results.length > 0) {
        const step = event.key === 'ArrowDown' ? 1 : -1;
        const nextIndex = (clampedSelectedIndex + step + results.length) % results.length;
        setSelectedIndex(nextIndex);
        listRef.current
          ?.querySelector(`#tab-search-option-${nextIndex}`)
          ?.scrollIntoView?.({ block: 'nearest' });
      }
    } else if (event.key === 'Enter' && selectedEntry) {
      event.preventDefault();
      selectEntry(selectedEntry);
    }
  };

  return (
    <div
      ref={dialogRef}
      aria-label="Search tabs and scrollback"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 px-4 pt-20"
      role="dialog"
      onKeyDown={onKeyDown}
      onMouseDown={handleBackdropMouseDown}
    >
      <div className="w-full max-w-2xl overflow-hidden rounded-lg border border-border bg-surface shadow-2xl">
        <div className="flex h-12 items-center border-b border-border px-3">
          <Search aria-hidden="true" className="mr-2 shrink-0 text-muted" size={18} />
          <input
            ref={inputRef}
            aria-activedescendant={
              selectedEntry ? `tab-search-option-${clampedSelectedIndex}` : undefined
            }
            aria-autocomplete="list"
            aria-controls="tab-search-results"
            aria-expanded="true"
            aria-label="Search tabs, commands, and output"
            className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-subtle"
            placeholder="Search tabs, commands, and output"
            role="combobox"
            spellCheck={false}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setSelectedIndex(0);
              if (listRef.current) listRef.current.scrollTop = 0;
            }}
            onKeyDown={handleInputKeyDown}
          />
        </div>
        <div
          ref={listRef}
          className="max-h-96 overflow-y-auto py-1"
          id="tab-search-results"
          aria-label="Search results"
          role="listbox"
        >
          {SECTIONS.map(({ kind, title }) => {
            const firstIndex = results.findIndex((entry) => entry.kind === kind);
            if (firstIndex === -1) return null;
            const headingId = `tab-search-group-${kind}`;
            return (
              <div key={kind} aria-labelledby={headingId} role="group">
                <div
                  id={headingId}
                  className="px-4 pb-1 pt-2 text-xs font-medium uppercase text-subtle"
                >
                  {title}
                </div>
                {results
                  .filter((entry) => entry.kind === kind)
                  .map((entry, sectionIndex) => {
                    const index = firstIndex + sectionIndex;
                    const isSelected = index === clampedSelectedIndex;
                    return (
                      <button
                        key={resultKey(entry)}
                        aria-selected={isSelected}
                        className={`grid h-12 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-4 text-left text-sm outline-none ${
                          isSelected ? 'bg-raised text-foreground' : 'text-muted hover:bg-raised/50'
                        }`}
                        id={`tab-search-option-${index}`}
                        role="option"
                        tabIndex={-1}
                        type="button"
                        onClick={() => selectEntry(entry)}
                        onMouseDown={(event) => event.preventDefault()}
                        onMouseEnter={() => setSelectedIndex(index)}
                      >
                        <ResultContent entry={entry} />
                      </button>
                    );
                  })}
              </div>
            );
          })}
        </div>
        {results.length === 0 && (
          <div role="status" className="px-4 py-6 text-center text-sm text-muted">
            {isSearching
              ? 'Searching scrollback…'
              : entries.length === 0
                ? 'No tabs available'
                : 'No results'}
          </div>
        )}
      </div>
    </div>
  );
}

function resultKey(entry: PaletteResult): string {
  switch (entry.kind) {
    case 'tab':
      return entry.tabId;
    case 'command':
      return entry.latestCommandId;
    case 'output':
      return entry.paneId;
  }
}

function ResultContent({ entry }: { entry: PaletteResult }): React.JSX.Element {
  if (entry.kind === 'tab') {
    return (
      <>
        <span className="min-w-0">
          <span className="block truncate font-medium text-foreground">{entry.tabName}</span>
          <span className="block truncate text-xs text-subtle">
            {entry.workspaceName}
            {entry.paneTitles.length > 0 && <span> ({entry.paneTitles.join(' / ')})</span>}
          </span>
        </span>
        {entry.isActive && (
          <span className="rounded border border-border px-1.5 py-0.5 text-[11px] text-muted">
            Active
          </span>
        )}
      </>
    );
  }

  const location = `${entry.workspaceName} / ${entry.paneTitle}`;
  if (entry.kind === 'command') {
    return (
      <>
        <span className="min-w-0">
          <span className="block truncate font-mono text-foreground">
            <span aria-hidden="true">$ </span>
            {entry.command}
          </span>
          <span className="block truncate text-xs text-subtle">{location}</span>
        </span>
        <span className="flex items-center gap-3 whitespace-nowrap text-xs tabular-nums">
          {entry.runCount > 1 && (
            <span aria-label={`${entry.runCount} runs`}>×{entry.runCount}</span>
          )}
          <span>
            {entry.latestExitCode === null ? 'Exit unknown' : `Exit ${entry.latestExitCode}`}
          </span>
          <span>{formatCompletedAt(entry.latestCompletedAt)}</span>
        </span>
      </>
    );
  }

  return (
    <>
      <span className="min-w-0">
        <span className="block truncate font-medium text-foreground">{location}</span>
        <span className="block truncate font-mono text-xs text-subtle">{entry.latestLineText}</span>
      </span>
      <span className="whitespace-nowrap text-xs tabular-nums">
        {entry.matchCount}
        {entry.isMatchCountCapped ? '+' : ''} {entry.matchCount === 1 ? 'match' : 'matches'}
      </span>
    </>
  );
}

function formatCompletedAt(completedAt: number): string {
  const seconds = Math.max(0, Math.floor((Date.now() - completedAt) / 1000));
  if (seconds < 60) return relativeTime.format(-seconds, 'second');
  if (seconds < 3600) return relativeTime.format(-Math.floor(seconds / 60), 'minute');
  if (seconds < 86400) return relativeTime.format(-Math.floor(seconds / 3600), 'hour');
  return relativeTime.format(-Math.floor(seconds / 86400), 'day');
}

function revealScrollbackResult(entry: ScrollbackPaletteResult): void {
  const source = paneSearchRegistry.getSource(entry.paneId);
  const host = terminalHostRegistry.getHandle(entry.paneId);
  if (!source || !host) return;
  const focusRequest = useUiStore.getState().terminalFocusRequest;

  const isCurrentDestination = (): boolean => {
    const ui = useUiStore.getState();
    const workspace = useWorkspaceStore.getState();
    const tab = selectActiveTab(workspace);
    return (
      selectIsWorkspaceInteractive(ui) &&
      ui.terminalFocusRequest === focusRequest &&
      workspace.activeWorkspaceId === entry.workspaceId &&
      tab?.id === entry.tabId &&
      tab.activePaneId === entry.paneId &&
      terminalHostRegistry.getHandle(entry.paneId) === host &&
      paneSearchRegistry.getSource(entry.paneId) === source &&
      source.isNormalBufferActive()
    );
  };

  // Let React reveal the destination and return any borrowed terminal before fitting it.
  requestAnimationFrame(() => {
    if (!isCurrentDestination()) return;
    host.fit();
    // xterm reflows synchronously but queues its viewport's scroll bounds in an animation frame
    // during resize. Register after fit so the jump uses the updated bounds.
    requestAnimationFrame(() => {
      if (!isCurrentDestination()) return;
      if (entry.kind === 'command') {
        source.selectCommand(entry.latestCommandId);
      } else {
        source.find.open({ query: entry.query, fromEnd: true, resetOptions: true });
      }
    });
  });
}
