# Architecture

Read this before changing anything that crosses a process boundary, affects how terminals are
mounted, or changes which workspace or tab owns a pane. It covers only what is hard to see from a
single file. Feature behavior and its rationale live in comments next to the code that enforces
them, and this document points to those files.

## Processes

Evermore is an Electron + React desktop app that provides a terminal UI. macOS is the only supported
platform, so use its conventions directly instead of cross-platform aliases.

| Layer           | Owns                                                                                                   |
| --------------- | ------------------------------------------------------------------------------------------------------ |
| `src/main/`     | Everything native: PTYs, SSH tunnel processes, `~/.ssh/config`, persisted workspaces and settings      |
| `src/preload/`  | The typed `window.api` bridge, and the only use of `ipcRenderer`                                       |
| `src/renderer/` | The React UI and mirrors of main-process state, reaching main only through `window.api`                |
| `src/shared/`   | IPC channel names, the `Api` type, serializable models, and pure helpers used by more than one process |

```mermaid
graph TD
    main --> shared
    preload --> shared
    renderer --> shared
    renderer -.->|window.api at runtime| preload
    preload -.->|ipcRenderer.invoke / on| main
```

Solid arrows are the only allowed imports between layers. The `lint` block in `vite.config.ts` is
the source of truth for them, including the packages and globals each layer may use, and
`tests/integration/architecture-rules.test.ts` guards those rules. Typecheck alone does not catch
every violation, because TypeScript follows imports outside a project's `include`.

## Ownership

Most cross-file mistakes come from getting one of these wrong.

- **Main owns processes; the renderer owns the pane-to-PTY mapping.** The renderer refers to a PTY
  only by `ptyId`. Destroying the renderer without a React unmount orphans every PTY, which is why
  closing the window hides it (`src/main/window-close-behavior.ts`).
- **A mounted terminal is a live shell.** Unmounting a pane's `TerminalView` disposes its PTY. Panes
  of every open workspace therefore stay mounted in one flat list keyed by `pane.id`. Do not add
  wrappers or keys that change a pane's position in the React tree
  (`src/renderer/src/components/main-area/MainTerminalArea.tsx`).
- **Borrowing a terminal changes where it is displayed, not who owns it.** The Agents view moves
  only the xterm DOM root. The original `TerminalView` still owns the PTY and its disposal
  (`src/renderer/src/terminal-host/terminalHostRegistry.ts`).
- **Pane and tab ids are unique across all workspaces, and exactly one `home` workspace exists.**
  Main's `WorkspaceStore` repairs persisted data to guarantee both, so other code may rely on them
  (`src/main/workspace/workspace-store.ts`).
- **A closed workspace keeps its layout.** Its terminals unmount. Use the open-workspace helpers in
  `src/renderer/src/workspace/` when switching between open workspaces or listing tab move
  destinations. Open Project and Launch Agent include closed projects so users can reopen them.
- **Scrollback read from the renderer's terminal buffer stays in the renderer.** It can contain
  tokens and passwords, so never send that text over IPC, log it, or persist it
  (`src/renderer/src/terminal-search/paneSearchRegistry.ts`).

## IPC

Adding a method touches the channel name (`src/shared/ipc-channels.ts`), the `Api` type
(`src/shared/api-types.ts`), `src/preload/`, and a handler in `src/main/ipc/handlers/`.

- Payloads are single objects, not positional arguments.
- Handlers treat payloads as `unknown`, validate them before use (normally with the readers in
  `src/main/ipc/validation.ts`), and rebuild the object from known fields. Never forward the
  received object.
- Validation checks only the payload's shape. When a payload names a resource such as an SSH alias,
  also check it against main's own list with `assertIpcRequestAllowed`
  (`src/main/ipc/authorization.ts`).
- Events to the renderer must tolerate a destroyed window, because PTYs and tunnels can outlive it.
- When main needs the renderer to act before it continues, send a request id and wait for the
  renderer to invoke an acknowledgement with that id, with a timeout so a hung renderer cannot block
  main (`src/main/quit-prepare-requester.ts`).
- Never pass renderer strings to native dialogs; send validated state so main chooses the copy.

## Where logic goes

- **Main:** one manager class per feature, with dependencies (`spawn`, clock, storage) injected.
  `src/main/ipc/register.ts` constructs the shared instances; handlers stay thin.
- **Renderer:** shared state and the IPC that loads or saves it live in `src/renderer/src/stores/`.
  Stores that need an injected API or clock are built by `createXxxStore()` factories. Bridges in
  `src/renderer/src/hooks/` subscribe to main-process events, and `useTerminal` owns the PTY calls
  for its pane. Pure workspace and tab transitions live in `src/renderer/src/workspace/`. Components
  do not import another UI area's internals.

## Testing

| Tier        | Location                 | Scope                                                                  |
| ----------- | ------------------------ | ---------------------------------------------------------------------- |
| Unit        | `src/**/*.test.{ts,tsx}` | One module, with fakes injected through constructor or factory options |
| Integration | `tests/integration/`     | Several real modules or the repository's own configuration             |
| E2E         | `tests/e2e/`             | Real host dependencies such as zsh                                     |

- Integration tests must be deterministic and independent of host services and network access. They
  can run project tools such as `vp lint` against test fixtures.
- Renderer integration tests go in `tests/integration/renderer/`, which belongs to
  `tsconfig.web.json` instead of `tsconfig.node.json`.
- Tests of a store that has a `createXxxStore()` factory use the factory, not the exported
  singleton. `uiStore` and `tabDragStore` have no factory, so their tests reset the singleton
  between cases.
- E2E suites skip when their dependency is missing. `EVERMORE_REQUIRE_E2E=1` turns that into a
  failure (`tests/e2e/host-dependency.ts`).
