import { describe, expect, it } from 'vite-plus/test';
import type { Workspace } from '../../../shared/types';
import {
  findOpenWorkspace,
  resolveWorkspaceDropAnchor,
  resolveWorkspaceMoveAnchor,
  getAgentsViewWorkspaces,
  getOpenWorkspaces,
  getSidebarWorkspaces,
} from './open-workspaces';

function workspace(id: string, isOpen: boolean): Workspace {
  return {
    id,
    name: id,
    kind: 'project',
    isOpen,
    rootPath: `/${id}`,
    tabs: [],
    panes: [],
    activeTabId: null,
    createdAt: 0,
    updatedAt: 0,
  };
}

describe('open workspaces', () => {
  it('lists open workspaces in storage order', () => {
    // Given: open and closed workspaces interleaved.
    const workspaces = [workspace('a', true), workspace('b', false), workspace('c', true)];

    // When: navigation candidates are collected.
    const open = getOpenWorkspaces(workspaces);

    // Then: closed workspaces are omitted and order is preserved.
    expect(open.map((entry) => entry.id)).toEqual(['a', 'c']);
  });

  it('finds only open workspaces by id', () => {
    // Given: one open and one closed workspace.
    const workspaces = [workspace('open', true), workspace('closed', false)];

    // When / Then: the closed id is treated like a missing one.
    expect(findOpenWorkspace(workspaces, 'open')?.id).toBe('open');
    expect(findOpenWorkspace(workspaces, 'closed')).toBeUndefined();
    expect(findOpenWorkspace(workspaces, null)).toBeUndefined();
  });
});

it('pins home only in sidebar order without mutating storage order', () => {
  // Given: home follows a project and a closed entry.
  const home = { ...workspace('home', true), kind: 'home' as const };
  const entries = [workspace('a', true), workspace('closed', false), home, workspace('b', true)];
  // When: sidebar and structural navigation collect their entries.
  const sidebar = getSidebarWorkspaces(entries);
  // Then: only sidebar pins home; project and persisted order remain stable.
  expect(sidebar.map((entry) => entry.id)).toEqual(['home', 'a', 'b']);
  expect(getOpenWorkspaces(entries).map((entry) => entry.id)).toEqual(['a', 'home', 'b']);
  expect(entries.map((entry) => entry.id)).toEqual(['a', 'closed', 'home', 'b']);
});

it('places home last in Agents view order while keeping project order', () => {
  // Given: home stored first, between projects, and a closed entry.
  const home = { ...workspace('home', true), kind: 'home' as const };
  const entries = [home, workspace('a', true), workspace('closed', false), workspace('b', true)];
  // When: the Agents view collects its entries.
  const agentsView = getAgentsViewWorkspaces(entries);
  // Then: projects keep storage order, home follows them, and closed entries are omitted.
  expect(agentsView.map((entry) => entry.id)).toEqual(['a', 'b', 'home']);
  expect(
    getAgentsViewWorkspaces([workspace('a', true), home, workspace('b', true)]).map(
      (entry) => entry.id,
    ),
  ).toEqual(['a', 'b', 'home']);
  expect(entries.map((entry) => entry.id)).toEqual(['home', 'a', 'closed', 'b']);
});

describe('workspace move anchors', () => {
  it('resolves menu neighbors in visible project order, skipping home and closed projects', () => {
    // Given: home is stored between projects, alongside a closed project.
    const home = { ...workspace('home', true), kind: 'home' as const };
    const entries = [workspace('a', true), home, workspace('closed', false), workspace('b', true)];
    const sidebar = getSidebarWorkspaces(entries);
    // When / Then: each direction targets only the neighboring visible project.
    expect(resolveWorkspaceMoveAnchor(sidebar, 'a', 'down')).toEqual({
      targetWorkspaceId: 'b',
      edge: 'after',
    });
    expect(resolveWorkspaceMoveAnchor(sidebar, 'b', 'up')).toEqual({
      targetWorkspaceId: 'a',
      edge: 'before',
    });
    expect(resolveWorkspaceMoveAnchor(sidebar, 'a', 'up')).toBeNull();
    expect(resolveWorkspaceMoveAnchor(sidebar, 'b', 'down')).toBeNull();
    for (const id of ['home', 'closed', 'missing'])
      expect(resolveWorkspaceMoveAnchor(sidebar, id, 'up')).toBeNull();
    expect(resolveWorkspaceMoveAnchor([home, workspace('a', true)], 'a', 'up')).toBeNull();
    expect(resolveWorkspaceMoveAnchor([home, workspace('a', true)], 'a', 'down')).toBeNull();
  });

  it('resolves upward and downward drops to the project adjacent to the visible gap', () => {
    // Given: three visible projects below home.
    const home = { ...workspace('home', true), kind: 'home' as const };
    const sidebar = getSidebarWorkspaces([
      home,
      workspace('a', true),
      workspace('b', true),
      workspace('c', true),
    ]);
    // When / Then: moving down anchors after the project above the gap.
    expect(resolveWorkspaceDropAnchor(sidebar, 'a', 'c', 'after')).toEqual({
      targetWorkspaceId: 'c',
      edge: 'after',
    });
    // When / Then: moving up anchors before the project below the gap.
    expect(resolveWorkspaceDropAnchor(sidebar, 'c', 'a', 'before')).toEqual({
      targetWorkspaceId: 'a',
      edge: 'before',
    });
  });

  it('resolves both edges of the same visible gap to one anchor that matches the menu move', () => {
    // Given: a closed project sits between b and c in storage.
    const entries = [
      workspace('a', true),
      workspace('b', true),
      workspace('x', false),
      workspace('c', true),
    ];
    const sidebar = getSidebarWorkspaces(entries);
    // When: a is dropped below b or above c, which is the same visible gap.
    const belowB = resolveWorkspaceDropAnchor(sidebar, 'a', 'b', 'after');
    const aboveC = resolveWorkspaceDropAnchor(sidebar, 'a', 'c', 'before');
    // Then: both resolve to the same anchor, which is also the Move down anchor.
    expect(belowB).toEqual({ targetWorkspaceId: 'b', edge: 'after' });
    expect(aboveC).toEqual(belowB);
    expect(resolveWorkspaceMoveAnchor(sidebar, 'a', 'down')).toEqual(belowB);
    // When / Then: moving c up one gap matches Move up from either edge.
    expect(resolveWorkspaceDropAnchor(sidebar, 'c', 'a', 'after')).toEqual(
      resolveWorkspaceMoveAnchor(sidebar, 'c', 'up'),
    );
    expect(resolveWorkspaceDropAnchor(sidebar, 'c', 'b', 'before')).toEqual(
      resolveWorkspaceMoveAnchor(sidebar, 'c', 'up'),
    );
  });

  it('resolves home drops to the first visible project regardless of storage position', () => {
    // Given: home is stored between projects.
    const home = { ...workspace('home', true), kind: 'home' as const };
    const sidebar = getSidebarWorkspaces([workspace('a', true), home, workspace('b', true)]);
    // When / Then: either edge of home inserts before the first project.
    for (const edge of ['before', 'after'] as const) {
      expect(resolveWorkspaceDropAnchor(sidebar, 'b', 'home', edge)).toEqual({
        targetWorkspaceId: 'a',
        edge: 'before',
      });
      // The first project is already directly below home, so nothing changes.
      expect(resolveWorkspaceDropAnchor(sidebar, 'a', 'home', edge)).toBeNull();
    }
  });

  it('refuses drops that keep the visible order or involve invalid entries', () => {
    // Given: a single open project, a closed one, and home.
    const home = { ...workspace('home', true), kind: 'home' as const };
    const lone = getSidebarWorkspaces([home, workspace('a', true), workspace('x', false)]);
    // When / Then: a lone project has no destination that changes the order.
    for (const edge of ['before', 'after'] as const) {
      expect(resolveWorkspaceDropAnchor(lone, 'a', 'a', edge)).toBeNull();
      expect(resolveWorkspaceDropAnchor(lone, 'a', 'home', edge)).toBeNull();
    }
    // When / Then: home, closed, and missing ids are refused as source or target.
    expect(resolveWorkspaceDropAnchor(lone, 'home', 'a', 'after')).toBeNull();
    expect(resolveWorkspaceDropAnchor(lone, 'x', 'a', 'after')).toBeNull();
    expect(resolveWorkspaceDropAnchor(lone, 'missing', 'a', 'after')).toBeNull();
    expect(resolveWorkspaceDropAnchor(lone, 'a', 'x', 'after')).toBeNull();
    expect(resolveWorkspaceDropAnchor(lone, 'a', 'missing', 'after')).toBeNull();
  });

  it('refuses drops whose visible order stays the same across a closed project', () => {
    // Given: a closed project is stored between a and b.
    const sidebar = getSidebarWorkspaces([
      workspace('a', true),
      workspace('x', false),
      workspace('b', true),
    ]);
    // When / Then: a dropped above b, or b dropped below a, keeps the visible order.
    expect(resolveWorkspaceDropAnchor(sidebar, 'a', 'b', 'before')).toBeNull();
    expect(resolveWorkspaceDropAnchor(sidebar, 'b', 'a', 'after')).toBeNull();
    // When / Then: the adjacent own edges are no-ops too.
    expect(resolveWorkspaceDropAnchor(sidebar, 'a', 'a', 'after')).toBeNull();
  });
});
