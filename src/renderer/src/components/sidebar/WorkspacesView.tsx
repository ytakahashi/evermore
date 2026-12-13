import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { ChevronRight, Folder, Hash, Plus, Terminal, X, Zap } from 'lucide-react';
import { countPaneLeaves, flattenLayout } from '../../../../shared/pane-layout';
import { getPaneDisplayLabel } from '../../../../shared/pane-label';
import { getTruncatedPathLabel } from '../../../../shared/path-label';
import type { Pane, PaneRuntimeInfo, Workspace } from '../../../../shared/types';
import { MAX_WORKSPACE_TABS } from '../../../../shared/workspace-constants';
import { canCloseWorkspace, canDeleteWorkspace } from '../../../../shared/workspace-kind';
import { usePaneInfoStore } from '../../stores/paneInfoStore';
import { useTabDragStore, type TabDragDescriptor } from '../../stores/tabDragStore';
import { useUiStore } from '../../stores/uiStore';
import { useWorkspaceStore } from '../../stores/workspaceStore';
import { requestTabClose } from '../../tab-close/tabClose';
import { requestWorkspaceClose } from '../../workspace-close/workspaceClose';
import { getSidebarWorkspaces, resolveWorkspaceMoveAnchor } from '../../workspace/open-workspaces';
import { formatWorkspaceLabels } from '../../workspace/workspace-labels';
import { ContextMenu } from '../common/ContextMenu';
import { hasActionableItem, type ContextMenuItem } from '../common/contextMenuItems';
import { getPaneRunningIndicator } from '../common/pane-running-indicator';
import { getPaneSessionTexts } from '../common/pane-session-texts';
import { SparklesIcon } from '../common/SparklesIcon';
import {
  resolveDropEdge,
  toInsertIndex,
  toReorderIndex,
  TAB_DND_MIME,
  type DropEdge,
} from '../common/tabDnd';
import {
  useWorkspaceReorderDnd,
  WORKSPACE_DROP_GROUP_ATTRIBUTE,
  WORKSPACE_DROP_HEADER_ATTRIBUTE,
} from './useWorkspaceReorderDnd';

function formatPaneCount(count: number): string {
  return `${count} ${count === 1 ? 'pane' : 'panes'}`;
}

interface PaneSummaryProps {
  info?: PaneRuntimeInfo;
  isActivePane: boolean;
  isActiveTab: boolean;
  onClick: () => void;
  onContextMenu: (event: MouseEvent<HTMLButtonElement>) => void;
  pane: Pane;
  paneIndex: number;
}

function PaneLeadingIcon({
  info,
  isActivePane,
  paneIndex,
}: {
  info?: PaneRuntimeInfo;
  isActivePane: boolean;
  paneIndex: number;
}): React.JSX.Element {
  // Agent takes precedence over SSH: while a known agent is in the foreground, the tracker
  // guarantees foregroundSession is not 'ssh' (the SSH guard suppresses agent detection), so the
  // two cases are mutually exclusive in practice. The order here just makes the precedence
  // explicit if a future change relaxes that invariant.
  if (info?.agent) {
    const animationClass = getAgentIconAnimationClass(info);
    return (
      <span
        aria-label={info.agent.known ? `${info.agent.known} agent` : 'ai agent'}
        className={`mt-0.5 shrink-0 ${animationClass}`}
        title={info.agent.known ?? info.agent.kind ?? 'AI agent'}
      >
        <SparklesIcon agent={info.agent.known} paneIndex={paneIndex} />
      </span>
    );
  }

  if (info?.processActivity === 'running') {
    switch (info.foregroundSession.kind) {
      case 'ssh':
        return (
          <span
            aria-label="ssh session"
            className={`mt-0.5 shrink-0 ${isActivePane ? 'text-yellow-400' : 'text-subtle/70'}`}
            title="SSH session"
          >
            <Zap aria-hidden="true" size={13} />
          </span>
        );

      case 'other':
      case 'none':
        // Defensive inclusion of `none`: running + none should not be emitted by PaneInfoTracker,
        // but falling back to the regular Terminal icon is safest for inconsistent snapshots.
        break;

      default: {
        // Compile-time exhaustiveness; runtime falls through to the default Terminal icon.
        const _exhaustive: never = info.foregroundSession.kind;
        void _exhaustive;
        break;
      }
    }
  }

  return (
    <Terminal
      size={13}
      className={`mt-0.5 shrink-0 ${isActivePane ? 'text-brand' : 'text-subtle/70'}`}
    />
  );
}

function getAgentIconAnimationClass(info: PaneRuntimeInfo): string {
  if (info.attention?.kind === 'awaiting-input' || info.agent?.status === 'awaiting-input') {
    return 'animate-ping';
  }

  if (info.agent?.status === 'running') {
    return 'animate-pulse';
  }

  return '';
}

function PaneSummary({
  info,
  isActivePane,
  isActiveTab,
  onClick,
  onContextMenu,
  pane,
  paneIndex,
}: PaneSummaryProps): React.JSX.Element {
  const indicator = getPaneRunningIndicator(info);
  const label = getPaneDisplayLabel(info, pane.cwd);
  const cwdLabel = getTruncatedPathLabel(pane.cwd);
  const { sessionTitle, userPrompt } = getPaneSessionTexts(info);

  return (
    <div className="pl-6">
      {/*
        A vertical line representing the pane group under a tab.
        The active tab is brighter than inactive tabs but the line for inactive panes
        is still visible to maintain tab structure visibility.
      */}
      <div className={`border-l ${isActiveTab ? 'border-border-strong' : 'border-border'}`}>
        <button
          aria-current={isActivePane ? 'true' : undefined}
          className={`flex w-full min-w-0 items-start gap-1.5 rounded-md pl-3 pr-2 py-1 text-left text-sm ${
            isActivePane ? 'bg-tab-active/90 text-foreground' : 'text-muted hover:bg-raised/40'
          }`}
          type="button"
          onClick={onClick}
          onContextMenu={onContextMenu}
        >
          <PaneLeadingIcon info={info} isActivePane={isActivePane} paneIndex={paneIndex} />
          {indicator && (
            <span
              aria-label={indicator.label}
              className={indicator.className}
              title={indicator.title}
            />
          )}
          <div className="min-w-0 flex-1">
            {/* Label is the runtime summary: agent-aware label when an agent is detected, else
                foregroundCommand when running, else cwd basename (see getPaneDisplayLabel). The
                detail row below keeps cwd context in a shortened form regardless of which summary
                is shown, since foregroundCommand would just duplicate the label. */}
            <div
              className={`truncate ${isActivePane ? 'text-foreground' : 'text-muted'}`}
              title={label}
            >
              {label}
            </div>
            {/* Title and prompt sit above cwd because they say more about what the pane is doing;
                cwd is the least informative row. Both are present only while an agent is detected,
                since the tracker only emits them for a matching agent, and their rows are not
                rendered otherwise so a pane without them keeps its height. The title names the
                whole session, so it comes before the prompt of the latest turn. The narrow sidebar
                truncates most of either, so the full text is available on hover. */}
            {sessionTitle && (
              <div
                className={`mt-1 truncate text-[11px] ${isActivePane ? 'text-foreground' : 'text-muted'}`}
                data-testid="pane-session-title"
                title={sessionTitle}
              >
                {sessionTitle}
              </div>
            )}
            {userPrompt && (
              <div
                className="mt-1 truncate text-[11px] text-muted italic"
                title={userPrompt}
              >{`❝ ${userPrompt}`}</div>
            )}
            {pane.cwd && (
              <div className="mt-1 truncate text-[11px] text-muted" title={pane.cwd}>
                {cwdLabel}
              </div>
            )}
          </div>
        </button>
      </div>
    </div>
  );
}

/** Renders open workspace navigation and explicit close/delete actions. */
export function WorkspacesView(): React.JSX.Element {
  const workspaces = useWorkspaceStore((state) => state.workspaces);
  const workspaceLabels = useMemo(() => formatWorkspaceLabels(workspaces), [workspaces]);
  // Closed projects must be reopened through Open Project before navigation or tab moves.
  const openWorkspaces = useMemo(() => getSidebarWorkspaces(workspaces), [workspaces]);
  const paneInfosByPtyId = usePaneInfoStore((state) => state.infosByPtyId);
  const activeWorkspaceId = useWorkspaceStore((state) => state.activeWorkspaceId);
  const addWorkspaceTab = useWorkspaceStore((state) => state.addWorkspaceTab);
  const openProjectPalette = useUiStore((state) => state.openProjectPalette);
  const deleteWorkspace = useWorkspaceStore((state) => state.deleteWorkspace);
  const moveWorkspace = useWorkspaceStore((state) => state.moveWorkspace);
  const renameWorkspace = useWorkspaceStore((state) => state.renameWorkspace);
  const renameWorkspaceTab = useWorkspaceStore((state) => state.renameWorkspaceTab);
  const selectWorkspacePane = useWorkspaceStore((state) => state.selectWorkspacePane);
  const selectWorkspaceTab = useWorkspaceStore((state) => state.selectWorkspaceTab);
  const setActiveWorkspace = useWorkspaceStore((state) => state.setActiveWorkspace);
  const reorderWorkspaceTab = useWorkspaceStore((state) => state.reorderWorkspaceTab);
  const moveTabToWorkspace = useWorkspaceStore((state) => state.moveTabToWorkspace);
  const createTabFromPane = useWorkspaceStore((state) => state.createTabFromPane);
  const beginTabDrag = useTabDragStore((state) => state.begin);
  const endTabDrag = useTabDragStore((state) => state.end);
  const showWorkspaceView = useUiStore((state) => state.showWorkspaceView);

  const [workspaceMenu, setWorkspaceMenu] = useState<{
    workspaceId: string;
    x: number;
    y: number;
  } | null>(null);

  // Holds the right-clicked tab (with its owning workspace) and the click point; null while closed.
  const [tabMenu, setTabMenu] = useState<{
    workspaceId: string;
    tabId: string;
    x: number;
    y: number;
  } | null>(null);

  // Holds the right-clicked pane row's workspace / owning tab / pane, plus the click point; null
  // while closed. `sourceTabId` is captured at open time so the action still targets the correct
  // tab even if the active tab/pane selection changes while the menu is open.
  const [paneMenu, setPaneMenu] = useState<{
    workspaceId: string;
    sourceTabId: string;
    paneId: string;
    x: number;
    y: number;
  } | null>(null);

  // Tracks where an in-flight tab drag would land, driving the drop indicators. Hovering a tab row
  // shows an insertion line on that tab (`kind: 'tab'`) whether the drag stays in its workspace
  // (reorder) or crosses into another (positional move). Dropping onto a collapsed workspace's
  // header has no visible tab rows to anchor a line, so it highlights the whole destination
  // (`kind: 'workspace'`) and appends.
  const [dropTarget, setDropTarget] = useState<
    | { kind: 'tab'; workspaceId: string; tabId: string; edge: DropEdge }
    | { kind: 'workspace'; workspaceId: string }
    | null
  >(null);

  // Workspace inline rename state (mirrors the TabBar rename pattern)
  const [editingWorkspaceId, setEditingWorkspaceId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const renameCancelledRef = useRef(false);

  // Tab inline rename state (kept separate from workspace rename so the two editors are independent).
  // The owning workspaceId is held alongside the tabId so the rename targets the correct workspace
  // even if the active workspace changes while the editor is open.
  const [editingTab, setEditingTab] = useState<{ workspaceId: string; tabId: string } | null>(null);
  const [tabRenameDraft, setTabRenameDraft] = useState('');
  const tabRenameInputRef = useRef<HTMLInputElement | null>(null);
  const tabRenameCancelledRef = useRef(false);

  // Project reordering by drag has its own source and indicator, separate from tab `dropTarget`.
  const rootRef = useRef<HTMLDivElement | null>(null);
  const workspaceReorder = useWorkspaceReorderDnd({
    rootRef,
    sidebarWorkspaces: openWorkspaces,
    editingWorkspaceId,
  });

  // Keep tree disclosure state local to the sidebar so it never becomes persisted workspace data.
  const [collapsedWorkspaceIds, setCollapsedWorkspaceIds] = useState<Set<string>>(() => new Set());

  // Drop disclosure entries for workspaces that are no longer open so stale ids cannot leak across
  // sessions or accidentally collapse a future workspace that happens to reuse the same id.
  // Adjusting state during render (rather than in an effect) is recommended for syncing derived
  // state with props/external state — see https://react.dev/learn/you-might-not-need-an-effect
  // — and avoids an extra render after every workspace list change.
  if (collapsedWorkspaceIds.size > 0) {
    const validIds = new Set(openWorkspaces.map((workspace) => workspace.id));
    let hasStaleId = false;
    for (const id of collapsedWorkspaceIds) {
      if (!validIds.has(id)) {
        hasStaleId = true;
        break;
      }
    }
    if (hasStaleId) {
      setCollapsedWorkspaceIds((current) => new Set([...current].filter((id) => validIds.has(id))));
    }
  }

  // A closed row retains its durable record, but must release transient sidebar interactions.
  const isOpenWorkspaceId = (id: string): boolean =>
    openWorkspaces.some((workspace) => workspace.id === id);
  if (workspaceMenu && !isOpenWorkspaceId(workspaceMenu.workspaceId)) setWorkspaceMenu(null);
  if (tabMenu && !isOpenWorkspaceId(tabMenu.workspaceId)) setTabMenu(null);
  if (paneMenu && !isOpenWorkspaceId(paneMenu.workspaceId)) setPaneMenu(null);
  if (dropTarget && !isOpenWorkspaceId(dropTarget.workspaceId)) setDropTarget(null);
  if (editingWorkspaceId && !isOpenWorkspaceId(editingWorkspaceId)) setEditingWorkspaceId(null);
  if (editingTab && !isOpenWorkspaceId(editingTab.workspaceId)) setEditingTab(null);
  const menuWorkspace = openWorkspaces.find(
    (workspace) => workspace.id === workspaceMenu?.workspaceId,
  );
  const canDeleteMenuWorkspace = menuWorkspace !== undefined && canDeleteWorkspace(menuWorkspace);

  useEffect(() => {
    if (!editingWorkspaceId) return;
    renameInputRef.current?.focus();
    renameInputRef.current?.select();
  }, [editingWorkspaceId]);

  useEffect(() => {
    if (!editingTab) return;
    tabRenameInputRef.current?.focus();
    tabRenameInputRef.current?.select();
  }, [editingTab]);

  // --- Rename handlers ---

  const startRenaming = (workspaceId: string, name: string): void => {
    setEditingWorkspaceId(workspaceId);
    setRenameDraft(name);
  };

  const cancelRenaming = (): void => {
    renameCancelledRef.current = false;
    setEditingWorkspaceId(null);
    setRenameDraft('');
  };

  const commitRenaming = (): void => {
    if (editingWorkspaceId && !renameCancelledRef.current) {
      renameWorkspace(editingWorkspaceId, renameDraft);
    }
    cancelRenaming();
  };

  const handleRenameKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter') {
      event.preventDefault();
      commitRenaming();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      // Set before cancelRenaming so the blur fired on DOM removal sees it.
      renameCancelledRef.current = true;
      cancelRenaming();
    }
  };

  // --- Tab rename handlers ---

  const startRenamingTab = (workspaceId: string, tabId: string, name: string): void => {
    setEditingTab({ workspaceId, tabId });
    setTabRenameDraft(name);
  };

  const cancelRenamingTab = (): void => {
    tabRenameCancelledRef.current = false;
    setEditingTab(null);
    setTabRenameDraft('');
  };

  const commitRenamingTab = (): void => {
    if (editingTab && !tabRenameCancelledRef.current) {
      renameWorkspaceTab(editingTab.workspaceId, editingTab.tabId, tabRenameDraft);
    }
    cancelRenamingTab();
  };

  const handleTabRenameKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter') {
      event.preventDefault();
      commitRenamingTab();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      // Set before cancelRenamingTab so the blur fired on DOM removal sees it.
      tabRenameCancelledRef.current = true;
      cancelRenamingTab();
    }
  };

  // --- Delete handler ---

  const handleDeleteWorkspace = (workspace: Workspace): void => {
    if (!canDeleteWorkspace(workspace)) return;
    const label = workspaceLabels.get(workspace.id) ?? workspace.name;
    if (!window.confirm(`Delete workspace "${label}"? This cannot be undone.`)) return;
    // Collapsed-state cleanup happens via the `workspaces`-sync effect above; no manual prune here.
    void deleteWorkspace(workspace.id);
  };

  const handleCreateWorkspaceTab = (workspaceId: string): void => {
    addWorkspaceTab(workspaceId);
    setCollapsedWorkspaceIds((current) => {
      const next = new Set(current);
      next.delete(workspaceId);
      return next;
    });
  };

  const toggleWorkspaceCollapsed = (workspaceId: string): void => {
    setCollapsedWorkspaceIds((current) => {
      const next = new Set(current);
      if (next.has(workspaceId)) {
        next.delete(workspaceId);
      } else {
        next.add(workspaceId);
      }
      return next;
    });
  };

  // --- Tab context-menu handlers ---

  // Built lazily on open from current store state so reorder/move stay in sync if tabs change while
  // the menu is open. The sidebar tree is vertical, so reordering reads as "up" / "down".
  const buildTabMenuItems = (workspaceId: string, tabId: string): ContextMenuItem[] => {
    const workspace = workspaces.find((currentWorkspace) => currentWorkspace.id === workspaceId);
    if (!workspace) {
      return [];
    }

    const index = workspace.tabs.findIndex((tab) => tab.id === tabId);
    if (index === -1) {
      return [];
    }

    const items: ContextMenuItem[] = [
      {
        type: 'action',
        id: 'move-up',
        label: 'Move up',
        disabled: index === 0,
        onSelect: () => {
          reorderWorkspaceTab(workspaceId, tabId, index - 1);
        },
      },
      {
        type: 'action',
        id: 'move-down',
        label: 'Move down',
        disabled: index === workspace.tabs.length - 1,
        onSelect: () => {
          reorderWorkspaceTab(workspaceId, tabId, index + 1);
        },
      },
    ];

    const otherWorkspaces = openWorkspaces.filter(
      (currentWorkspace) => currentWorkspace.id !== workspaceId,
    );
    // Moving out the last tab would leave the workspace empty, so the destinations are only offered
    // when another tab remains behind.
    if (otherWorkspaces.length > 0 && workspace.tabs.length > 1) {
      items.push({ type: 'separator' }, { type: 'label', label: 'Move to workspace' });
      for (const target of otherWorkspaces) {
        items.push({
          type: 'action',
          id: `move-to-${target.id}`,
          label: workspaceLabels.get(target.id) ?? target.name,
          onSelect: () => {
            moveTabToWorkspace(workspaceId, tabId, target.id);
          },
        });
      }
    }

    return items;
  };

  const openTabMenu = (event: MouseEvent, workspaceId: string, tabId: string): void => {
    event.preventDefault();
    // Suppress the menu when nothing is actionable (e.g. a lone tab whose move commands are all
    // disabled) so the user never sees a dead, all-disabled menu.
    if (!hasActionableItem(buildTabMenuItems(workspaceId, tabId))) {
      return;
    }
    setWorkspaceMenu(null);
    setPaneMenu(null);
    setTabMenu({ workspaceId, tabId, x: event.clientX, y: event.clientY });
  };

  // --- Pane context-menu handlers ---

  // Built lazily on open, like `buildTabMenuItems`, so disabled state reflects the latest layout.
  const buildPaneMenuItems = (
    workspaceId: string,
    sourceTabId: string,
    paneId: string,
  ): ContextMenuItem[] => {
    const workspace = workspaces.find((currentWorkspace) => currentWorkspace.id === workspaceId);
    const sourceTab = workspace?.tabs.find((tab) => tab.id === sourceTabId);
    if (!workspace || !sourceTab) {
      return [];
    }

    const tooFewPanes = countPaneLeaves(sourceTab.layout) <= 1;
    const atTabLimit = workspace.tabs.length >= MAX_WORKSPACE_TABS;

    return [
      {
        type: 'action',
        id: 'create-tab-from-pane',
        label: 'Create Tab from Pane',
        disabled: tooFewPanes || atTabLimit,
        title: tooFewPanes
          ? 'At least two panes are required'
          : atTabLimit
            ? 'The workspace has reached the tab limit'
            : undefined,
        onSelect: () => {
          createTabFromPane(workspaceId, sourceTabId, paneId);
          showWorkspaceView();
        },
      },
    ];
  };

  const openPaneMenu = (
    event: MouseEvent,
    workspaceId: string,
    sourceTabId: string,
    paneId: string,
  ): void => {
    event.preventDefault();
    // Unlike `openTabMenu`, this intentionally skips `hasActionableItem`: a lone-pane tab's only
    // action is disabled, but the menu still opens to surface *why* via the item's `title`.
    setWorkspaceMenu(null);
    setTabMenu(null);
    setPaneMenu({ workspaceId, sourceTabId, paneId, x: event.clientX, y: event.clientY });
  };

  // --- Tab drag-and-drop handlers ---
  // The vertical sidebar tree supports both reordering a tab within its workspace and moving it to a
  // different workspace. A drop onto a tab row reuses the hovered tab's index for both: same
  // workspace via `reorderWorkspaceTab`, cross workspace via `moveTabToWorkspace` with the resolved
  // insertion index. A drop onto a (collapsed) workspace header still appends.
  //
  // The tab row and the pane rows beneath it are separate hit zones (rather than one bounding rect
  // spanning both): the tab row does its own before/after midpoint split against its own rect, while
  // the pane rows below always resolve to "after this tab" without a midpoint check of their own.
  // Both cases render the same insertion indicator, anchored to the whole tab+panes group (see the
  // group wrapper below) rather than to whichever sub-element happened to be hovered.

  const expandWorkspace = (workspaceId: string): void => {
    setCollapsedWorkspaceIds((current) => {
      if (!current.has(workspaceId)) {
        return current;
      }
      const next = new Set(current);
      next.delete(workspaceId);
      return next;
    });
  };

  const isTabDrag = (event: DragEvent): boolean =>
    useTabDragStore.getState().dragging !== null && event.dataTransfer.types.includes(TAB_DND_MIME);

  const canMoveDraggedTabOut = (sourceWorkspaceId: string): boolean => {
    const sourceWorkspace = workspaces.find((workspace) => workspace.id === sourceWorkspaceId);
    return (sourceWorkspace?.tabs.length ?? 0) > 1;
  };

  const clearDropTarget = (): void => {
    setDropTarget(null);
  };

  const finishTabDrag = (): void => {
    // Cross-workspace drops move the source tab out from under the dragged button; clear here so
    // the transient drag source never depends on React observing a later dragend from that node.
    endTabDrag();
    clearDropTarget();
  };

  const clearDropTargetWhenLeaving = (event: DragEvent<HTMLElement>): void => {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) {
      return;
    }
    clearDropTarget();
  };

  const handleSidebarDragOver = (event: DragEvent<HTMLDivElement>): void => {
    if (!isTabDrag(event) || dropTarget === null) {
      return;
    }
    clearDropTarget();
  };

  const handleTabDragStart = (
    event: DragEvent<HTMLButtonElement>,
    workspaceId: string,
    tabId: string,
  ): void => {
    // The marker MIME identifies our tab drag during dragover (when payloads are unreadable); the
    // real source ids are held in the drag store.
    event.dataTransfer.setData(TAB_DND_MIME, tabId);
    event.dataTransfer.effectAllowed = 'move';
    beginTabDrag({ sourceWorkspaceId: workspaceId, tabId });
  };

  const handleTabDragEnd = (): void => {
    finishTabDrag();
  };

  // Shared dragover/drop guard for the tab-row and after-tab hit zones below: `not-dragging` means no
  // tab drag is in flight (leave any existing indicator alone), `rejected` means a drag is in flight
  // but can't land here (e.g. the only tab in its workspace), `ok` carries the drag descriptor.
  const evaluateTabDragTarget = (
    event: DragEvent,
    workspaceId: string,
  ):
    | { status: 'not-dragging' }
    | { status: 'rejected' }
    | { status: 'ok'; dragging: TabDragDescriptor } => {
    const dragging = useTabDragStore.getState().dragging;
    if (!dragging || !isTabDrag(event)) {
      return { status: 'not-dragging' };
    }
    if (
      dragging.sourceWorkspaceId !== workspaceId &&
      !canMoveDraggedTabOut(dragging.sourceWorkspaceId)
    ) {
      return { status: 'rejected' };
    }
    return { status: 'ok', dragging };
  };

  // Applies a resolved drop edge relative to `tabId`: same workspace reorders in place, cross
  // workspace inserts at the resolved position and expands the destination.
  const applyTabDrop = (
    workspaceId: string,
    tabId: string,
    edge: DropEdge,
    dragging: TabDragDescriptor,
  ): void => {
    const workspace = workspaces.find((current) => current.id === workspaceId);
    const displayIndex = workspace?.tabs.findIndex((tab) => tab.id === tabId) ?? -1;
    if (displayIndex === -1) {
      return;
    }
    if (dragging.sourceWorkspaceId === workspaceId) {
      const fromIndex = workspace?.tabs.findIndex((tab) => tab.id === dragging.tabId) ?? -1;
      if (fromIndex !== -1) {
        reorderWorkspaceTab(
          workspaceId,
          dragging.tabId,
          toReorderIndex(fromIndex, displayIndex, edge),
        );
      }
    } else {
      moveTabToWorkspace(
        dragging.sourceWorkspaceId,
        dragging.tabId,
        workspaceId,
        toInsertIndex(displayIndex, edge),
      );
      expandWorkspace(workspaceId);
    }
  };

  // Tab row hit zone: `event.currentTarget` is the row itself, so its own rect drives the
  // before/after midpoint split.
  const handleTabRowDragOver = (
    event: DragEvent<HTMLDivElement>,
    workspaceId: string,
    tabId: string,
  ): void => {
    const result = evaluateTabDragTarget(event, workspaceId);
    if (result.status === 'not-dragging') {
      return;
    }
    if (result.status === 'rejected') {
      clearDropTarget();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    const edge = resolveDropEdge(
      'vertical',
      { x: event.clientX, y: event.clientY },
      event.currentTarget.getBoundingClientRect(),
    );
    setDropTarget({ kind: 'tab', workspaceId, tabId, edge });
  };

  const handleTabRowDrop = (
    event: DragEvent<HTMLDivElement>,
    workspaceId: string,
    tabId: string,
  ): void => {
    const result = evaluateTabDragTarget(event, workspaceId);
    if (result.status === 'not-dragging') {
      return;
    }
    if (result.status === 'rejected') {
      finishTabDrag();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const edge = resolveDropEdge(
      'vertical',
      { x: event.clientX, y: event.clientY },
      event.currentTarget.getBoundingClientRect(),
    );
    applyTabDrop(workspaceId, tabId, edge, result.dragging);
    finishTabDrag();
  };

  // Pane-rows hit zone beneath a tab row: no midpoint split, always "after this tab". The insertion
  // indicator this sets is the same one the tab row's own after-half uses, anchored to the bottom of
  // the whole tab+panes group (see the group wrapper in the render below).
  const handleTabAfterDragOver = (
    event: DragEvent<HTMLDivElement>,
    workspaceId: string,
    tabId: string,
  ): void => {
    const result = evaluateTabDragTarget(event, workspaceId);
    if (result.status === 'not-dragging') {
      return;
    }
    if (result.status === 'rejected') {
      clearDropTarget();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    setDropTarget({ kind: 'tab', workspaceId, tabId, edge: 'after' });
  };

  const handleTabAfterDrop = (
    event: DragEvent<HTMLDivElement>,
    workspaceId: string,
    tabId: string,
  ): void => {
    const result = evaluateTabDragTarget(event, workspaceId);
    if (result.status === 'not-dragging') {
      return;
    }
    if (result.status === 'rejected') {
      finishTabDrag();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    applyTabDrop(workspaceId, tabId, 'after', result.dragging);
    finishTabDrag();
  };

  const handleWorkspaceBottomDragOver = (
    event: DragEvent<HTMLDivElement>,
    workspaceId: string,
  ): void => {
    const dragging = useTabDragStore.getState().dragging;
    if (!dragging || !isTabDrag(event)) {
      return;
    }

    const workspace = workspaces.find((current) => current.id === workspaceId);
    if (!workspace) {
      return;
    }

    if (
      dragging.sourceWorkspaceId !== workspaceId &&
      !canMoveDraggedTabOut(dragging.sourceWorkspaceId)
    ) {
      clearDropTarget();
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';

    // Dropping below the last tab lands at the end of the list for both reorder and cross-workspace
    // move, so anchor the insertion line after the last tab in either case.
    const lastTab = workspace.tabs.at(-1);
    if (lastTab) {
      setDropTarget({ kind: 'tab', workspaceId, tabId: lastTab.id, edge: 'after' });
    }
  };

  const handleWorkspaceBottomDrop = (
    event: DragEvent<HTMLDivElement>,
    workspaceId: string,
  ): void => {
    const dragging = useTabDragStore.getState().dragging;
    if (!dragging || !isTabDrag(event)) {
      return;
    }

    const workspace = workspaces.find((current) => current.id === workspaceId);
    if (!workspace) {
      return;
    }

    if (
      dragging.sourceWorkspaceId !== workspaceId &&
      !canMoveDraggedTabOut(dragging.sourceWorkspaceId)
    ) {
      finishTabDrag();
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    if (dragging.sourceWorkspaceId === workspaceId) {
      reorderWorkspaceTab(workspaceId, dragging.tabId, workspace.tabs.length - 1);
    } else {
      // Append: the target list does not contain the dragged tab, so its length is the tail index.
      moveTabToWorkspace(
        dragging.sourceWorkspaceId,
        dragging.tabId,
        workspaceId,
        workspace.tabs.length,
      );
      expandWorkspace(workspaceId);
    }
    finishTabDrag();
  };

  // Dropping onto a workspace header (its name row) moves a tab in from another workspace. Same as
  // dropping on one of that workspace's tabs, but reachable even when the workspace is collapsed.
  const handleWorkspaceDragOver = (event: DragEvent<HTMLDivElement>, workspaceId: string): void => {
    const dragging = useTabDragStore.getState().dragging;
    if (!dragging || !isTabDrag(event) || dragging.sourceWorkspaceId === workspaceId) {
      return;
    }
    if (!canMoveDraggedTabOut(dragging.sourceWorkspaceId)) {
      clearDropTarget();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    setDropTarget({ kind: 'workspace', workspaceId });
  };

  const handleWorkspaceDrop = (event: DragEvent<HTMLDivElement>, workspaceId: string): void => {
    const dragging = useTabDragStore.getState().dragging;
    if (!dragging || !isTabDrag(event) || dragging.sourceWorkspaceId === workspaceId) {
      return;
    }
    if (!canMoveDraggedTabOut(dragging.sourceWorkspaceId)) {
      finishTabDrag();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    moveTabToWorkspace(dragging.sourceWorkspaceId, dragging.tabId, workspaceId);
    expandWorkspace(workspaceId);
    finishTabDrag();
  };

  const workspaceMoveMenuItems: ContextMenuItem[] =
    menuWorkspace?.kind === 'project'
      ? [
          ...(['up', 'down'] as const).map((direction): ContextMenuItem => {
            const anchor = resolveWorkspaceMoveAnchor(openWorkspaces, menuWorkspace.id, direction);
            return {
              type: 'action',
              id: `move-workspace-${direction}`,
              label: direction === 'up' ? 'Move up' : 'Move down',
              disabled: anchor === null,
              onSelect: () => {
                if (anchor) moveWorkspace(menuWorkspace.id, anchor.targetWorkspaceId, anchor.edge);
              },
            };
          }),
          { type: 'separator' },
        ]
      : [];

  return (
    <div
      ref={rootRef}
      className="mb-4"
      onDragLeave={workspaceReorder.handleRootDragLeave}
      onDragOver={(event) => {
        handleSidebarDragOver(event);
        workspaceReorder.handleRootDragOver(event);
      }}
      onDrop={workspaceReorder.handleRootDrop}
    >
      <div className="mb-1 flex items-center justify-between px-2 text-[10px] font-bold uppercase tracking-wider text-subtle">
        <span>Workspaces</span>
        <button
          className="flex size-4 items-center justify-center rounded hover:bg-raised hover:text-foreground"
          aria-label="Open Project"
          title="Open Project"
          type="button"
          onClick={openProjectPalette}
        >
          <Plus size={12} />
        </button>
      </div>
      <div className="space-y-0.5">
        {openWorkspaces.map((workspace) => {
          const workspaceLabel = workspaceLabels.get(workspace.id) ?? workspace.name;
          const isActive = workspace.id === activeWorkspaceId;
          const isEditing = workspace.id === editingWorkspaceId;
          const isExpanded = !collapsedWorkspaceIds.has(workspace.id);
          const reorderIndicatorEdge =
            workspaceReorder.indicator?.workspaceId === workspace.id
              ? workspaceReorder.indicator.edge
              : null;

          return (
            <div
              key={workspace.id}
              className="relative"
              {...{ [WORKSPACE_DROP_GROUP_ATTRIBUTE]: workspace.id }}
            >
              {/*
                Spans the whole group (header plus expanded rows) and sits in the gap between groups,
                so the line marks where the project lands without shifting layout or hit areas. It
                stays outside the `space-y-0.5` wrapper below because that rule would also give this
                span a margin, which cancels its negative offset.
              */}
              {reorderIndicatorEdge && (
                <span
                  aria-hidden="true"
                  className={`pointer-events-none absolute inset-x-0 z-10 h-0.5 bg-brand ${
                    reorderIndicatorEdge === 'before' ? '-top-0.5' : '-bottom-0.5'
                  }`}
                  data-workspace-drop-indicator={reorderIndicatorEdge}
                />
              )}
              <div className="space-y-0.5">
                <div
                  {...{ [WORKSPACE_DROP_HEADER_ATTRIBUTE]: '' }}
                  className={`group flex w-full items-center gap-1 rounded-md ${
                    dropTarget?.kind === 'workspace' && dropTarget.workspaceId === workspace.id
                      ? 'ring-1 ring-brand'
                      : ''
                  }`}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    // Inline rename intentionally offers neither workspace actions nor an edit menu.
                    if (isEditing) {
                      return;
                    }
                    setTabMenu(null);
                    setPaneMenu(null);
                    setWorkspaceMenu({
                      workspaceId: workspace.id,
                      x: event.clientX,
                      y: event.clientY,
                    });
                  }}
                  onDragOver={(event) => {
                    handleWorkspaceDragOver(event, workspace.id);
                  }}
                  onDragLeave={clearDropTargetWhenLeaving}
                  onDrop={(event) => {
                    handleWorkspaceDrop(event, workspace.id);
                  }}
                >
                  {isEditing ? (
                    <input
                      ref={renameInputRef}
                      aria-label={`Rename ${workspace.name}`}
                      className="mx-2 min-w-0 flex-1 rounded border border-brand/60 bg-panel px-1.5 py-0.5 text-xs text-foreground outline-none"
                      value={renameDraft}
                      onBlur={commitRenaming}
                      onChange={(event) => {
                        setRenameDraft(event.target.value);
                      }}
                      onKeyDown={handleRenameKeyDown}
                    />
                  ) : (
                    <>
                      <button
                        aria-expanded={isExpanded}
                        aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${workspaceLabel}`}
                        className="flex size-5 shrink-0 items-center justify-center rounded text-subtle hover:bg-raised hover:text-foreground"
                        type="button"
                        onClick={() => {
                          toggleWorkspaceCollapsed(workspace.id);
                        }}
                      >
                        <ChevronRight
                          size={14}
                          className={`transition-transform ${isExpanded ? 'rotate-90' : ''}`}
                        />
                      </button>
                      <button
                        aria-current={isActive ? 'page' : undefined}
                        className={`flex min-w-0 flex-1 items-center gap-1 rounded-md py-1 pl-1 pr-2 text-left text-sm ${
                          isActive ? 'bg-raised text-foreground' : 'text-muted hover:bg-raised/50'
                        }`}
                        type="button"
                        // Home stays pinned first, so only projects can be dragged.
                        draggable={workspace.kind === 'project'}
                        onClick={() => {
                          setActiveWorkspace(workspace.id);
                          showWorkspaceView();
                        }}
                        onDragEnd={workspaceReorder.handleDragEnd}
                        onDragStart={(event) => {
                          if (workspace.kind === 'project') {
                            workspaceReorder.handleDragStart(event, workspace.id);
                          }
                        }}
                        onDoubleClick={() => {
                          startRenaming(workspace.id, workspace.name);
                        }}
                      >
                        <Folder size={14} className={isActive ? 'text-brand' : 'text-subtle'} />
                        <span className="truncate" title={workspaceLabel}>
                          {workspaceLabel}
                        </span>
                      </button>
                    </>
                  )}
                  <button
                    aria-label={`New tab in ${workspaceLabel}`}
                    className="invisible flex size-5 shrink-0 items-center justify-center rounded text-subtle hover:bg-raised hover:text-foreground disabled:cursor-default disabled:opacity-40 group-hover:visible"
                    disabled={isEditing}
                    title="New tab"
                    type="button"
                    onClick={() => {
                      handleCreateWorkspaceTab(workspace.id);
                    }}
                  >
                    <Plus size={12} />
                  </button>
                  <button
                    aria-label={`Close ${workspaceLabel}`}
                    className="invisible flex size-5 shrink-0 items-center justify-center rounded text-subtle hover:bg-raised hover:text-danger disabled:cursor-default disabled:opacity-40 group-hover:visible"
                    disabled={!canCloseWorkspace(workspace) || isEditing}
                    title={
                      canCloseWorkspace(workspace)
                        ? `Close ${workspaceLabel}`
                        : 'The home workspace cannot be closed'
                    }
                    type="button"
                    onClick={() => {
                      void requestWorkspaceClose(workspace.id);
                    }}
                  >
                    <X size={12} />
                  </button>
                </div>
                {isExpanded && (
                  <div className="space-y-0.5">
                    {workspace.tabs.map((tab) => {
                      const paneCount = countPaneLeaves(tab.layout);
                      const isActiveTab = isActive && tab.id === workspace.activeTabId;
                      const isEditingTab =
                        editingTab?.workspaceId === workspace.id && editingTab.tabId === tab.id;
                      const label = `${tab.name} (${formatPaneCount(paneCount)})`;
                      const paneOrder = flattenLayout(tab.layout).panes;

                      return (
                        <div key={tab.id} className="relative space-y-0.5">
                          {/*
                          Anchored to the whole tab+panes group (not just the tab row) so the
                          indicator always sits where the tab would actually land in the list:
                          above this group for 'before', below this group's panes for 'after'.
                          Both the tab row's own after-half and the pane area below resolve to
                          'after', so they intentionally share this same bottom position.
                        */}
                          {dropTarget?.kind === 'tab' &&
                            dropTarget.workspaceId === workspace.id &&
                            dropTarget.tabId === tab.id && (
                              <span
                                aria-hidden="true"
                                className={`pointer-events-none absolute inset-x-6 z-10 h-0.5 bg-brand ${
                                  dropTarget.edge === 'before' ? 'top-0' : 'bottom-0'
                                }`}
                              />
                            )}
                          <div
                            className="pl-6"
                            onDragOver={(event) => {
                              handleTabRowDragOver(event, workspace.id, tab.id);
                            }}
                            onDragLeave={clearDropTargetWhenLeaving}
                            onDrop={(event) => {
                              handleTabRowDrop(event, workspace.id, tab.id);
                            }}
                          >
                            <div className="group flex w-full items-center gap-1">
                              {isEditingTab ? (
                                <input
                                  ref={tabRenameInputRef}
                                  aria-label={`Rename ${tab.name}`}
                                  className="mx-2 min-w-0 flex-1 rounded border border-brand/60 bg-panel px-1.5 py-0.5 text-xs text-foreground outline-none"
                                  value={tabRenameDraft}
                                  onBlur={commitRenamingTab}
                                  onChange={(event) => {
                                    setTabRenameDraft(event.target.value);
                                  }}
                                  onKeyDown={handleTabRenameKeyDown}
                                />
                              ) : (
                                <button
                                  aria-current={isActiveTab ? 'page' : undefined}
                                  className={`flex min-w-0 flex-1 items-center gap-1 rounded-md py-1 pl-3 pr-2 text-left text-sm ${
                                    isActiveTab
                                      ? 'bg-tab-active text-foreground'
                                      : 'text-muted hover:bg-raised/50'
                                  }`}
                                  type="button"
                                  draggable
                                  onClick={() => {
                                    selectWorkspaceTab(workspace.id, tab.id);
                                    showWorkspaceView();
                                  }}
                                  onContextMenu={(event) => {
                                    openTabMenu(event, workspace.id, tab.id);
                                  }}
                                  onDoubleClick={() => {
                                    startRenamingTab(workspace.id, tab.id, tab.name);
                                  }}
                                  onDragStart={(event) => {
                                    handleTabDragStart(event, workspace.id, tab.id);
                                  }}
                                  onDragEnd={handleTabDragEnd}
                                >
                                  <Hash
                                    size={14}
                                    className={isActiveTab ? 'text-brand' : 'text-subtle'}
                                  />
                                  <span className="truncate">{label}</span>
                                </button>
                              )}
                              <button
                                aria-label={`Close ${tab.name}`}
                                className="invisible flex size-5 shrink-0 items-center justify-center rounded text-subtle hover:bg-raised hover:text-danger disabled:cursor-default disabled:opacity-40 group-hover:visible"
                                // The requester and store primitive both enforce the "at least one
                                // tab" invariant; this guard keeps the disabled state visible in UI.
                                disabled={workspace.tabs.length <= 1 || isEditingTab}
                                title={
                                  workspace.tabs.length > 1
                                    ? `Close ${tab.name}`
                                    : 'At least one tab is required'
                                }
                                type="button"
                                onClick={() => {
                                  void requestTabClose(workspace.id, tab.id);
                                }}
                              >
                                <X size={12} />
                              </button>
                            </div>
                          </div>
                          <div
                            className="space-y-0.5"
                            onDragOver={(event) => {
                              handleTabAfterDragOver(event, workspace.id, tab.id);
                            }}
                            onDragLeave={clearDropTargetWhenLeaving}
                            onDrop={(event) => {
                              handleTabAfterDrop(event, workspace.id, tab.id);
                            }}
                          >
                            {paneOrder.map(({ paneId }, paneIndex) => {
                              const pane = workspace.panes.find(
                                (currentPane) => currentPane.id === paneId,
                              );
                              if (!pane) {
                                return null;
                              }

                              const info = pane.ptyId ? paneInfosByPtyId[pane.ptyId] : undefined;
                              const isActivePane = isActiveTab && pane.id === tab.activePaneId;
                              return (
                                <PaneSummary
                                  key={pane.id}
                                  info={info}
                                  isActivePane={isActivePane}
                                  isActiveTab={isActiveTab}
                                  pane={pane}
                                  paneIndex={paneIndex}
                                  onClick={() => {
                                    selectWorkspacePane(workspace.id, tab.id, pane.id);
                                    showWorkspaceView();
                                  }}
                                  onContextMenu={(event) => {
                                    openPaneMenu(event, workspace.id, tab.id, pane.id);
                                  }}
                                />
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                    <div
                      aria-hidden="true"
                      className="h-2"
                      data-workspace-bottom-drop-zone={workspace.id}
                      onDragOver={(event) => {
                        handleWorkspaceBottomDragOver(event, workspace.id);
                      }}
                      onDragLeave={clearDropTargetWhenLeaving}
                      onDrop={(event) => {
                        handleWorkspaceBottomDrop(event, workspace.id);
                      }}
                    />
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {workspaceMenu && (
        // Like the pane menu, this opens even when its only action is disabled so the item's
        // `title` can explain why home cannot be deleted.
        <ContextMenu
          position={{ x: workspaceMenu.x, y: workspaceMenu.y }}
          items={[
            ...workspaceMoveMenuItems,
            {
              type: 'action',
              id: 'delete-workspace',
              label: 'Delete Workspace…',
              disabled: !canDeleteMenuWorkspace,
              title: canDeleteMenuWorkspace ? undefined : 'The home workspace cannot be deleted',
              onSelect: () => {
                const target = useWorkspaceStore
                  .getState()
                  .workspaces.find((workspace) => workspace.id === workspaceMenu.workspaceId);
                if (target) handleDeleteWorkspace(target);
              },
            },
          ]}
          onClose={() => {
            setWorkspaceMenu(null);
          }}
        />
      )}
      {tabMenu && (
        <ContextMenu
          position={{ x: tabMenu.x, y: tabMenu.y }}
          items={buildTabMenuItems(tabMenu.workspaceId, tabMenu.tabId)}
          onClose={() => {
            setTabMenu(null);
          }}
        />
      )}
      {paneMenu && (
        <ContextMenu
          position={{ x: paneMenu.x, y: paneMenu.y }}
          items={buildPaneMenuItems(paneMenu.workspaceId, paneMenu.sourceTabId, paneMenu.paneId)}
          onClose={() => {
            setPaneMenu(null);
          }}
        />
      )}
    </div>
  );
}
