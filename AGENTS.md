# AGENTS.md

## Project Overview

Evermore is a simple terminal workspace for developers, built with Electron and a React frontend.

The load-bearing constraints in this repository are the `main` / `preload` / `renderer` process
boundaries, the layer dependency rules, and the IPC contract. [ARCHITECTURE.md](./ARCHITECTURE.md)
describes the details — read it before changing anything that crosses those boundaries, affects how
terminals are mounted, or changes which workspace or tab owns a pane.

## Environment Notes

- Use pnpm. `postinstall` runs `electron-builder install-app-deps`. Installing with npm or yarn
  still typechecks, but PTY creation fails at runtime.
- `pnpm run dev` opens a GUI window and does not exit. Do not use it to verify a change.
- The e2e tier skips itself when the host lacks the real dependency it drives. A green
  `pnpm run test` therefore does not guarantee those suites ran.

## Conventions

Compiler and linter settings already enforce the mechanical rules. The conventions below are the
ones no tool checks.

### Code Comments

- Comment on what the code cannot show: intent, constraints, and the reason behind non-obvious
  lifecycle, IPC, async, platform, cleanup, or ignored-error behavior. Do not restate the code.
- Give exported functions, classes, and hooks a JSDoc comment, matching the density and style of the
  surrounding code.
- Document feature behavior and its rationale next to the code that enforces it. Update
  ARCHITECTURE.md when a process boundary, ownership rule, cross-layer convention, or documented
  testing convention changes.

### Testing

- Test tiers (unit / integration / e2e) and where each kind of test lives are documented in
  [ARCHITECTURE.md](./ARCHITECTURE.md#testing).
- Use **Given / When / Then** style with explicit comment blocks to structure test cases for better
  readability.

## Implementation Checklist

Code changes are complete when all of these pass. Run them once the work is finished;
documentation-only changes need only `format`.

```bash
pnpm run format # Oxfmt check passes
pnpm run lint   # Oxlint check passes
pnpm run test   # All test cases pass
pnpm run build  # Type checks pass and production build succeeds
```
