import { useLayoutEffect, useRef } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import {
  formatTerminalFindResult,
  type TerminalFindController,
  type TerminalFindOptions,
  type TerminalFindState,
} from './terminal-find';
import { useTerminalFindController, useTerminalFindState } from './useTerminalFind';

interface TerminalFindBarProps {
  paneId: string;
}

const TOGGLES: ReadonlyArray<{
  key: keyof TerminalFindOptions;
  label: string;
  text: string;
}> = [
  { key: 'caseSensitive', label: 'Match case', text: 'Aa' },
  { key: 'wholeWord', label: 'Match whole word', text: 'ab' },
  { key: 'regex', label: 'Use regular expression', text: '.*' },
];

/**
 * Overlay that searches one pane's scrollback, rendered by whichever surface currently shows that
 * pane's xterm. Renders nothing while the pane's find state is closed.
 *
 * The bar does not position itself: each surface places it (top-right) and bounds its width, and
 * the bar wraps its controls below the input when that width is narrow.
 */
export function TerminalFindBar({ paneId }: TerminalFindBarProps): React.JSX.Element | null {
  const controller = useTerminalFindController(paneId);
  const state = useTerminalFindState(controller);
  if (!controller || !state?.isOpen) return null;
  return <OpenTerminalFindBar controller={controller} state={state} />;
}

function OpenTerminalFindBar({
  controller,
  state,
}: {
  controller: TerminalFindController;
  state: TerminalFindState;
}): React.JSX.Element {
  const inputRef = useRef<HTMLInputElement | null>(null);

  useLayoutEffect(() => {
    if (!state.isInputFocusRequested) return;
    inputRef.current?.focus();
    inputRef.current?.select();
    controller.acknowledgeInputFocus();
  }, [controller, state.isInputFocusRequested]);

  return (
    <div
      role="search"
      aria-label="Find in terminal"
      className="flex max-w-full flex-wrap items-center justify-end gap-1 rounded bg-panel/95 p-1 shadow-sm"
      onKeyDown={(event) => {
        // Handled on the bar so Esc also closes it from the toggle and navigation buttons.
        if (event.key !== 'Escape') return;
        // Esc cancels an IME composition; leave it to the input method.
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        event.preventDefault();
        // AppShell dismisses the Agents view on Esc; closing the bar must not do that too.
        event.stopPropagation();
        controller.close();
      }}
    >
      <input
        ref={inputRef}
        aria-label="Find"
        className="h-6 w-44 min-w-0 flex-auto rounded border border-border bg-raised px-2 text-sm text-foreground focus:border-brand focus:outline-none"
        onChange={(event) => {
          controller.setQuery(event.currentTarget.value);
        }}
        onKeyDown={(event) => {
          // Enter confirms an IME composition; leave it to the input method.
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          // Enter stays on the input so the buttons keep their native Enter activation.
          if (event.key === 'Enter') {
            event.preventDefault();
            if (event.shiftKey) controller.previous();
            else controller.next();
          }
        }}
        placeholder="Find"
        spellCheck={false}
        type="text"
        value={state.query}
      />
      {/* Wraps as one row below the input when the surface is narrower than the whole bar. */}
      <div className="flex flex-wrap items-center justify-end gap-1">
        {TOGGLES.map((toggle) => {
          const pressed = state.options[toggle.key];
          return (
            <button
              key={toggle.key}
              type="button"
              aria-label={toggle.label}
              aria-pressed={pressed}
              title={toggle.label}
              className={`flex h-6 min-w-6 items-center justify-center rounded px-1 font-mono text-xs ${
                pressed
                  ? 'bg-raised text-foreground ring-1 ring-brand'
                  : 'text-subtle hover:bg-raised hover:text-foreground'
              }`}
              onClick={() => {
                controller.setOptions({ [toggle.key]: !pressed });
              }}
            >
              {toggle.text}
            </button>
          );
        })}
        <span
          aria-live="polite"
          className={`min-w-16 px-1 text-right text-xs tabular-nums ${
            state.error ? 'text-red-400' : 'text-muted'
          }`}
        >
          {formatTerminalFindResult(state)}
        </span>
        <button
          type="button"
          aria-label="Previous match"
          title="Previous match (Shift+Enter)"
          className="flex size-6 items-center justify-center rounded text-subtle hover:bg-raised hover:text-foreground"
          onClick={() => {
            controller.previous();
          }}
        >
          <ChevronUp size={14} />
        </button>
        <button
          type="button"
          aria-label="Next match"
          title="Next match (Enter)"
          className="flex size-6 items-center justify-center rounded text-subtle hover:bg-raised hover:text-foreground"
          onClick={() => {
            controller.next();
          }}
        >
          <ChevronDown size={14} />
        </button>
        <button
          type="button"
          aria-label="Close find"
          title="Close (Escape)"
          className="flex size-6 items-center justify-center rounded text-subtle hover:bg-raised hover:text-foreground"
          onClick={() => {
            controller.close();
          }}
        >
          <X size={14} />
        </button>
      </div>
    </div>
  );
}
