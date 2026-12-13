# Architecture

## Project Overview

Evermore is an Electron + React desktop app that provides a workspace-aware terminal UI. The
application is composed of three execution contexts that share a strict process boundary:

- **Main process** owns all native, OS-facing capabilities: PTY processes (`node-pty`), child
  processes for SSH tunnels, filesystem reads of `~/.ssh/config`, and persisted workspace state
  (`electron-store`).
- **Preload script** runs in an isolated context and exposes a typed `window.api` to the renderer
  through Electron's `contextBridge`. It is the only module that may use `ipcRenderer` directly.
- **Renderer process** is a React 19 app rendered by Vite. It keeps no native dependencies and
  reaches main-process services exclusively through `window.api`.

A `shared/` directory holds types and constants that need to be referenced from more than one
process boundary (IPC channel names, serializable models, the typed `Api` contract).

## Platform Assumptions

Evermore currently targets macOS as its primary supported platform. Platform-specific behavior may
use macOS conventions directly when doing so keeps the implementation simpler and the user
experience clearer.

Current macOS assumptions include:

- Keyboard shortcuts use macOS modifier names (`Command`, `Option`, `Control`, `Shift`) instead of
  cross-platform aliases such as `CommandOrControl`.
- The settings shortcut follows the macOS convention of `Cmd+,`.
- File-manager affordances may use Finder-oriented wording in the renderer UI.
- Main-process integrations may rely on Electron/macOS behavior where documented by the relevant
  feature.

If Evermore later adds first-class Windows or Linux support, these assumptions should be revisited
behind explicit platform adapters rather than scattered conditionals.

## Repository Layout

```text
src/
├── main/         # Electron main process: app lifecycle + native services
├── preload/      # Context bridge that exposes `window.api`
├── renderer/src/ # React renderer
└── shared/       # Cross-process types, constants, and pure helpers
```

Each layer's responsibilities and invariants are described in the Main / Preload / Renderer / Shared
sections below. Sub-directory and file naming inside each layer is conventional (one sub-directory
per feature under `main/`, one section per UI area under `renderer/src/components/`, etc.) but is
not part of the architectural contract — `ls src/<layer>` is the source of truth.

## Dependency Overview

```mermaid
graph TD
    shared
    main
    preload
    renderer

    main --> shared
    preload --> shared
    renderer --> shared

    renderer -->|window.api at runtime| preload
    preload -->|ipcRenderer.invoke / on| main
```

These arrows are the whole contract: the three process-side layers may depend on `shared/`,
`shared/` depends on nothing, and the two hops between processes happen at runtime rather than
through imports.

The `lint` block in `vite.config.ts` is the executable form of this graph and the source of truth
for its details — which external packages and runtime globals each layer may use. Oxlint runs
`eslint-plugin-boundaries` as a JS plugin for the import graph. `pnpm run lint` rejects a violation,
and `tests/integration/architecture-rules.test.ts` guards the rules themselves.

The renderer never has a static `import` from `preload/` — the only renderer-side reference is the
ambient `Window['api']` declaration in `src/preload/index.d.ts`, which is included only by the
renderer-only `tsconfig.web.json`. This is the one edge in the graph that lint cannot see.

## TypeScript Project Boundaries

The codebase has two `tsc` projects to keep the renderer/main runtime separation visible to the type
checker:

- `tsconfig.node.json` includes `src/main/**`, `src/preload/**`, `src/shared/**` and uses
  `@electron-toolkit/tsconfig/tsconfig.node.json`.
- `tsconfig.web.json` includes `src/renderer/src/**`, `src/shared/**`, and `src/preload/*.d.ts`. It
  uses `@electron-toolkit/tsconfig/tsconfig.web.json` and defines the `@renderer/*` path alias.

Both projects must pass under `pnpm run typecheck`.

The split makes the boundary visible to the type checker but does not enforce it: TypeScript follows
an import into a file outside the project's `include` list rather than rejecting it. A renderer-side
import from `main/` fails typecheck only when the imported module transitively touches Node or
Electron types that `tsconfig.web.json` does not load. A main module made of pure logic slips
through. The lint rules referenced under Dependency Overview are what actually close the boundary.

## Shared Layer

`shared/` is the contract between processes. Its responsibility is:

### Responsibilities

- Define the IPC channel name constants used by both `preload/` and `main/ipc/handlers/*`.
- Declare the `Api` interface that the preload exposes and the renderer consumes.
- Define cross-process serializable models (workspace tree, SSH hosts, tunnels, persisted settings,
  etc.) that round-trip through `structuredClone` / JSON without loss.
- Hold pure helpers that are safe in any runtime.

### Invariants

- Every type in `shared/types.ts` is **JSON-serializable**. Anything that crosses the IPC boundary
  must round-trip through `structuredClone`/JSON without loss. Runtime-only fields like `ptyId` and
  `initialCommand` on `Pane` are explicitly stripped before persistence by `sanitizePane()` in
  `WorkspaceStore`.
- Constants exported here (e.g. `TUNNEL_LOG_BUFFER_SIZE`) are the single source of truth used by
  both main and renderer to keep their ring buffer sizes aligned.

## Main Layer

The main process is split by feature, with one runtime adapter class per feature plus a thin IPC
handler that bridges it to the renderer.

### Responsibilities

- The composition root creates the `BrowserWindow`, registers IPC handlers, wires the `before-quit`
  lifecycle, and disposes runtime resources at shutdown. Long-lived runtime state lives below it.
- A small per-window helper intercepts Cmd-modified renderer shortcuts (reload / zoom / production
  DevTools) without swallowing Ctrl-modified keys, which xterm needs intact for shell
  reverse-i-search.
- The IPC composition root instantiates each runtime manager once and threads it into the IPC
  handlers that depend on it, so handlers that need the same cached state share one instance. It
  returns a single runtime handle with a `dispose()` method so the app can dispose every handler and
  runtime resource on app quit.
- Per-feature IPC handlers are bridges that translate `ipcMain.handle` payloads into method calls on
  the corresponding manager and forward manager-emitted events back to the renderer via
  `webContents.send`. They are deliberately thin and contain no business logic.
- Per-feature manager classes own one runtime concern each (PTY processes, SSH tunnels, SSH config
  parsing, workspace persistence, settings persistence, pane activity polling, global hotkey, quit
  confirmation, etc.). Each manager exposes a serializable, dependency-injected API so unit tests
  can inject fakes (`spawn`, `now`, `getHomeDirectory`, storage adapter, etc.) without requiring a
  real Electron window, real PTY, or real filesystem. Layer-wide invariants the managers must uphold
  are listed below.

### Invariants

- **PTYs and tunnel child processes are owned by the main process and never serialized to disk.**
  The renderer references them only by string id (`ptyId`, alias). Dispose paths are wired into IPC
  teardown so app quit kills every spawned process.
- **PTY callbacks can outlive a `BrowserWindow`.** Every IPC handler that forwards an event to the
  renderer first checks `!window.isDestroyed()` and silently drops late events. Crashing the app on
  a stale callback is unacceptable.
- **On macOS, closing the main window hides it instead of destroying it.** The renderer owns the
  pane ↔ PTY mapping, so destroying it without a React unmount would orphan every PTY in main, and a
  window recreated on reopen would spawn a second set. Only a quit that `QuitConfirmationController`
  has let through (`isQuitting()`) closes the window; Dock reopen reveals the hidden window instead
  of recreating it.
- **Manager constructors take callbacks and a clock/spawn factory** so unit tests can inject fakes
  (`spawn`, `now`, `getHomeDirectory`, storage adapter, etc.) and must not require a real Electron
  window, real PTY, or real filesystem.
- **`SshConfigManager` is shared across SSH and tunnel handlers.** A second instance would mean two
  separate parses and a stale cache; `register.ts` is the only place that should construct it for
  production.
- **`SshHostResolver` is constructed once in `register.ts` and DI'd into the SSH handler.** A second
  instance would defeat the in-memory cache and force redundant `ssh -G` subprocess spawns on every
  renderer call.
- **Per-feature managers and handlers accept an optional `logger: Logger` constructor option.** The
  composition root in `src/main/index.ts` builds a `ConsoleTransport`-backed root logger and threads
  scoped children (`logger.child('pty')`, `logger.child('notifications')`, etc.) through
  `registerIpcHandlers`. Tests omit the option and inherit a silent no-op logger via
  `createSilentLogger()`, so they do not need to spy on `console`. The effective level resolves from
  `LOG_LEVEL`, falling back to `debug` in dev and `info` in prod.

## Preload Layer

`preload/index.ts` is the only place where `ipcRenderer` is imported. It defines `window.api` and
uses `contextBridge.exposeInMainWorld` so the renderer can call main-process services through a
typed surface.

### Responsibilities

- Translate the renderer's namespaced API calls into `ipcRenderer.invoke` calls keyed by the
  constants in `shared/ipc-channels.ts`.
- For main-emitted events that fan out to many subscribers, register exactly one `ipcRenderer.on`
  listener per channel and dispatch to a subscriber map, rather than adding one `ipcRenderer.on` per
  subscriber (see the design note at the top of `preload/index.ts` for why). Subscribers are keyed
  by a per-subscription `symbol` rather than the callback itself, so two subscriptions stay
  independent even if they pass a referentially identical callback.
- Declare the global `Window['api']` ambient type so the renderer TypeScript project can consume it.

### Invariants

- The preload script is the **only** module that imports `electron` in the renderer process. The
  renderer must access main-process capabilities through `window.api` exclusively.
- `window.api` is `satisfies Api`, so any drift between the preload implementation and the `Api`
  interface in `shared/api-types.ts` fails typecheck.

## Renderer Layer

The renderer is a single React 19 app rendered into `#root` by `main.tsx` with `StrictMode` enabled.

### Responsibilities

- `App.tsx` mounts the layout and wires global event bridges that subscribe to main-process
  notifications and write them into the renderer stores. It is intentionally tiny: routing, business
  logic, and data fetching live elsewhere.
- `components/<area>/` directories own one top-level UI area each (layout shell, main terminal area,
  sidebar, settings panel, terminal pairing, etc.). Components inside an area may read from any
  zustand store but must not reach into another area's internal components or own feature-specific
  business logic that belongs in a store or hook.
- `hooks/` contains cross-feature hooks reusable across UI areas (event bridges from main →
  renderer, resize observation, etc.).
- `stores/` is the renderer's source of truth for UI and runtime mirrors of main-process state. Each
  store is built with a `createXxxStore()` factory that accepts options (API client, debounce
  intervals, clock) so tests can inject doubles. The exported `useXxxStore` singleton is the
  production wiring; tests must call the factory directly to obtain an isolated store. Persisted
  state (workspaces, app settings, etc.) lives behind a main-process IPC and is mirrored into a
  store, while purely transient renderer state (sidebar open/close, active main-area view, etc.)
  lives in a store only and resets on every launch.
- `workspace/` owns pure tab and pane transitions: closing, reordering, detaching panes into tabs,
  moving tabs between workspaces, and the automatic tab naming those transitions apply. These
  functions receive workspace snapshots and explicit ids, return updated snapshots or `null`, and
  never allocate ids, read a clock, or call IPC; a supplied id that already exists is refused rather
  than replaced. The store calls the matching `prepare*` function before allocating ids, applies
  cross-workspace results in one state update, and owns global workspace focus and debounced
  persistence.

### Invariants

- **A `<TerminalView>` instance owns a 1:1 mapping with one PTY.** The xterm instance and the PTY id
  live in `useTerminal`'s refs. The hook intentionally does **not** restart a PTY when `cwd` props
  change after creation; `cwd` is a process-creation input only. Restarting a running shell on prop
  drift would destroy the user's session.
- **Borrowing a terminal changes its display host, never its owner.** The renderer's
  `terminal-host/terminalHostRegistry.ts` moves only the xterm root, never the React-managed
  container. The original `TerminalView` / `useTerminal` still owns its PTY, subscriptions, and
  disposal. At most one terminal is borrowed at a time. Agents returns it in layout cleanup before a
  view transition paints; late owner cleanup cannot resurrect a disposed terminal.
- **Scrollback text stays in the renderer.** Find reads each pane's xterm buffer through
  `terminal-search/paneSearchRegistry.ts`; that text is never sent over IPC, logged, or persisted,
  because panes routinely display tokens and passwords. Only the surface currently showing a pane's
  xterm renders its Find bar, so a borrowed pane's bar lives in Agents and not in `PaneCell`.
- **`PaneLayout` flattens the pane tree.** Every pane leaf is rendered as a sibling absolute element
  so React identity stays stable across splits and closes; if the renderer used a recursive tree,
  splits would unmount + remount the xterm + PTY pair. See the comment in
  `components/main-area/PaneLayout.tsx`.
- **`MainTerminalArea` mounts every pane in one flat list keyed by `pane.id`.** Because a pane keeps
  a stable position in the React tree regardless of its owning tab or workspace, moving or
  reordering it preserves its live PTY/terminal instead of unmounting and recreating it. Do not
  introduce per-tab wrappers that change pane identity.
- **Pane and tab ids are globally unique across workspaces.** The main-process `WorkspaceStore`
  enforces this on every read/write and self-heals inconsistent persisted data (see
  `workspace/workspace-store.ts`). The renderer keys live terminals by `pane.id` and the tab list by
  `tab.id` across all workspaces, so a duplicate id would bind one pane/tab to another workspace's
  terminal or collide as a React key.
- **Exactly one `home` workspace exists, and it is always open.** Every other workspace is a
  `project`. The main-process `WorkspaceStore` enforces this on every read/write the same way it
  enforces id uniqueness, which is also how data persisted before `kind` existed migrates (see
  `workspace/home-workspace.ts`). `kind` is owned by main: a renderer update cannot change it, and
  home cannot be deleted, which replaces the older "keep at least one workspace" rule. The delete
  rule and the fallback used when the active workspace goes away (home first) live in
  `shared/workspace-kind.ts` so main and renderer apply the same policy. Home is identified by
  `kind`, never by `rootPath === homedir`, so `~` opened as a project stays distinct.
- **All open workspaces stay mounted; non-active ones use `display:none`.** This keeps each
  workspace's PTYs alive across workspace switches (the active workspace's inactive tabs use
  `opacity-0` so a tab switch reveals an already-sized terminal). The cost is eager PTY creation for
  every open workspace, and `display:none` can let a hidden xterm drift to the fallback PTY size;
  both are accepted because keeping PTYs alive is the higher priority. Closed workspaces retain
  their layout and cwd in state but mount terminals only when reopened.
- **Open Project and Launch Agent reopen closed workspaces.** Navigation surfaces (sidebar, tab
  search, tab move destinations) list open workspaces only, and `workspaceStore` refuses to
  activate, select into, or move tabs into a closed one. Activating it would show an empty terminal
  area, and moving a tab into it would unmount the tab's terminals and dispose their live PTYs.
- **Open Project and Launch Agent list home last.** Both build their destinations with
  `projects/workspaceCandidates.ts`, which keeps home distinct from a project rooted at `~` and
  searchable as "home" after a rename. Choosing home in Open Project only activates it, after the
  selection is persisted, so a failure keeps the picker open for a retry.
- **Workspace close preserves durable structure and retires runtime state.** User requests go
  through `workspace-close/workspaceClose.ts`, which shares `terminal-close/closePolicy.ts` and the
  existing `app.tabCloseConfirm` setting with tab close. A workspace gets one native confirmation
  for all of its panes. The store atomically marks it closed, strips `ptyId` and `initialCommand`,
  and selects home if needed. Terminal unmount cleanup owns PTY disposal; persistence never disposes
  PTYs. Reopening restores layout/cwd as fresh shells without replaying one-shot commands. Late PTY
  exits must not alter closed layouts, and pending Open Project activation or agent tab creation
  must not reactivate a closed one.
- **Home is pinned first only in the sidebar.** `getSidebarWorkspaces()` preserves relative project
  order without mutating persisted order. Other navigation and terminal mounting retain storage
  order through `getOpenWorkspaces()`. Closed workspaces are also excluded from agent sessions
  before runtime cleanup finishes. The sidebar close button retains records; explicit deletion is a
  separate context-menu action and remains unavailable for home.
- **Project order is persisted as the workspace array order.** `shared/workspace-order.ts` applies
  relative moves while refusing home as either source or anchor and preserving the relative order of
  every other record. Sidebar context-menu moves target the adjacent open project, skipping closed
  records. Home remains pinned only for display; its stored index can shift when a project crosses
  it. A move changes neither workspace contents/timestamps nor active selection. The renderer
  updates order optimistically and invokes `workspace:move` immediately, independently of pending
  debounced content updates. Main `update()` replaces a record in place, so a late content save
  cannot undo ordering. Failed moves set the renderer's `error` without rollback; this state does
  not imply a visible error notification in the normal workspace view.
- **Sidebar drag reordering issues a move only when the visible project order changes.**
  `resolveWorkspaceDropAnchor()` maps every visible gap to one anchor (the project below it with
  `before` for upward moves, the project above it with `after` for downward moves), so both edges of
  a gap and the matching context-menu move persist the same order, and drops that keep the visible
  order, even across closed records, issue nothing. Drops go through the same store `moveWorkspace`
  action as the context menu. Workspace and tab drags are recognized separately by their own marker
  MIME and drag source, so neither drag's handlers react to the other.
- **The renderer must not block on IPC errors.** Connection / tunnel stores preserve the last
  successful snapshot on failure so the sidebar keeps showing usable controls.
- **Workspace persistence is debounced** in the renderer (`workspaceStore`) and flushed via
  `getWorkspaceApi().update(workspace)`. Layout / cwd updates set the workspace dirty and share one
  timer; any structural mutation is a flush point.
- **User-initiated tab closes go through `tab-close/tabClose.ts`.** The requester combines the
  latest workspace layout, pane-runtime mirror, and confirmation setting before it calls the
  workspace store's close primitive. Automatic closes caused by PTY exit deliberately bypass the
  requester because the process has already stopped and there is nothing left to confirm.

## IPC Boundary Contract

The IPC surface is the most important boundary in the app and follows a strict shape:

- All channel names live in `shared/ipc-channels.ts`. Both ends import from this module — string
  literals must not be duplicated.
- Renderer → main calls always go through `ipcRenderer.invoke` and return a `Promise`. They map to
  `ipcMain.handle` registrations in `src/main/ipc/handlers/*`.
- Main → renderer events go through `webContents.send` from a handler, after a guard against
  `window.isDestroyed()`. The renderer subscribes through one of the `on*` methods on `window.api`,
  which always return an unsubscribe function.
- Payloads are objects, not positional arguments, so handlers can accept additions without breaking
  older callers (e.g. `{ id, data }` instead of `(id, data)`).
- `workspace:move` takes `{ workspaceId, targetWorkspaceId, edge }`, with bounded nonempty ids and
  an edge of `before` or `after`. Malformed payloads are rejected at the handler; missing records,
  home moves, and unchanged storage order are safe no-ops in the shared move policy.
- Native confirmation dialogs use purpose-built IPC methods whose payloads contain only validated
  state needed to select main-owned copy. Renderer-provided strings must not flow into native dialog
  titles, messages, or details.
- The `Api` type in `shared/api-types.ts` and the `satisfies Api` annotation in
  `src/preload/index.ts` keep the renderer-visible surface in sync with the preload implementation.
  Adding a new IPC method requires touching all three layers (channel name → handler → preload → Api
  type) so omissions surface in typecheck.
- Renderer-facing `PTY_CREATE` requests contain only `cwd` and optional `paneId`. The main-process
  handler explicitly constructs internal `PtyCreateOptions` from those fields and must not forward
  the renderer payload directly, so internal-only `shell`, `env`, `cols`, and `rows` options remain
  unreachable across the public IPC boundary.
- **Payload Validation**: All renderer-to-main payloads are accepted as `unknown` and structurally
  validated in the handlers before accessing runtime services or persistence layers.
- **Unknown Keys**: Unknown keys in incoming payloads are ignored and never forwarded. Handlers and
  schema readers reconstruct objects from validated known fields instead of casting and forwarding
  the raw input object.
- **Malformed Rejection vs. Allowlisting**: Malformed payloads (e.g. invalid types or lengths
  exceeding limits) throw an error containing only the channel name to avoid echoing arbitrary
  strings. Allowlisting check failures (e.g. requesting unauthorized SSH or tunnel aliases) throw a
  fixed authorization error.

## Testing

Tests are organized in three tiers by subject scope. The runner is Vitest through Vite+ (`vp test`,
configured by the `test` block in `vite.config.ts`). The default environment is `jsdom` for
`src/main/**`, `src/renderer/src/**`, `src/shared/**`, and `tests/**` tests; individual test files
can opt into the Node environment when they need real Node-only APIs (for example the e2e suite that
drives `node-pty`). Shared setup that registers DOM matchers and React Testing Library cleanup lives
in `tests/setup.ts`.

### Tier policy

- **Unit tests** verify a single module (class / function / hook / component) in isolation. The
  surrounding dependencies are replaced by mocks, fakes, or pure data inputs. Unit tests are
  colocated with the code they cover (`src/**/*.test.{ts,tsx}`). The vast majority of tests fall
  here.
- **Integration tests** combine multiple real modules — typically across feature directories —
  without mocking the seams between them. They must remain deterministic and host-independent (no
  external process, no network, no host-dependent filesystem reads beyond temp dirs or checked-in
  fixtures). They live in `tests/integration/` so cross-module wiring is visible and is not mistaken
  for a unit test of either side. Tests that assert on the repository's own configuration — for
  example running the real lint config over fixtures to prove the architecture rules still reject
  what they claim to — belong in this tier too: they combine real, checked-in inputs and depend on
  no module in isolation. Renderer integration tests live in `tests/integration/renderer/` and
  belong to `tsconfig.web.json`; `tsconfig.node.json` excludes that directory to preserve the
  TypeScript process boundary.
- **End-to-end tests** depend on a runtime external dependency (real subprocess such as zsh / ssh,
  real network socket, etc.). They live in `tests/e2e/` and use `describe.skipIf(...)` to skip when
  that dependency is unavailable on the current host (for example, `existsSync('/bin/zsh')` is
  false). Probe results go through `resolveHostDependency` (`tests/e2e/host-dependency.ts`), which
  throws instead of skipping when `EVERMORE_REQUIRE_E2E=1`. CI sets it on the macOS runner, which
  ships every current dependency, so the e2e tier cannot silently become a no-op there; other
  runners may still skip suites.

### Invariants

- Main-process tests follow Node-oriented constraints despite running in `jsdom`: they exercise pure
  managers and injected adapters, not browser APIs.
- Main-process unit tests inject fakes through manager constructor options (`spawn`, `now`,
  `storage`, `getHomeDirectory`, `parse`, `readFile`, `readDirectory`). They must not require a real
  Electron window, real PTY, real ssh process, or real filesystem.
- Renderer store tests use the `create<Store>()` factory with injected options instead of the global
  singleton, so test cases stay isolated.
