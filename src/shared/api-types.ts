import type { KeyboardShortcutActionId } from './keyboard-shortcuts';
import type { DropEdge } from './workspace-order';
import type {
  Workspace,
  AppSettings,
  PaneRuntimeInfo,
  SSHHost,
  Tunnel,
  TunnelStatus,
} from './types';

/**
 * Renderer-facing minimal request for creating a PTY.
 *
 * Internal-only options such as `shell`, `env`, and initial dimensions remain exclusively on the
 * main-process `PtyCreateOptions` contract.
 */
export interface PtyCreateRequest {
  cwd: string;
  paneId?: string;
}

export interface PtyExitStatus {
  code: number;
  /** Null when the process did not terminate due to a signal. */
  signal: number | null;
}

export interface PtyExitEvent extends PtyExitStatus {
  id: string;
}

export interface Api {
  pty: {
    create: (opts: PtyCreateRequest) => Promise<string>;
    write: (id: string, data: string) => Promise<void>;
    resize: (id: string, cols: number, rows: number) => Promise<void>;
    dispose: (id: string) => Promise<void>;
    onData: (cb: (id: string, data: string) => void) => () => void;
    onExit: (cb: (event: PtyExitEvent) => void) => () => void;
  };
  paneInfo: {
    list: () => Promise<PaneRuntimeInfo[]>;
    onChanged: (cb: (info: PaneRuntimeInfo) => void) => () => void;
  };
  workspace: {
    list: () => Promise<{ workspaces: Workspace[]; activeWorkspaceId: string | null }>;
    get: (id: string) => Promise<Workspace | null>;
    create: (name: string, rootPath: string) => Promise<Workspace>;
    update: (workspace: Workspace) => Promise<void>;
    /** Persists a relative project move without changing workspace contents or active selection. */
    move: (payload: {
      workspaceId: string;
      targetWorkspaceId: string;
      edge: DropEdge;
    }) => Promise<void>;
    delete: (id: string) => Promise<void>;
    setActiveWorkspaceId: (id: string | null) => Promise<void>;
  };
  ssh: {
    listHosts: () => Promise<SSHHost[]>;
    reloadHosts: () => Promise<SSHHost[]>;
    resolve: (alias: string) => Promise<Record<string, string[]>>;
  };
  tunnel: {
    list: () => Promise<Tunnel[]>;
    start: (alias: string) => Promise<void>;
    stop: (alias: string) => Promise<void>;
    logs: (alias: string) => Promise<string[]>;
    clearDiagnostics: (alias: string) => Promise<void>;
    onStatusChanged: (
      cb: (alias: string, status: TunnelStatus, error?: string) => void,
    ) => () => void;
    onLog: (cb: (alias: string, data: string) => void) => () => void;
  };
  settings: {
    get: () => Promise<AppSettings>;
    /**
     * Persists a partial settings update and returns the resulting full settings object.
     *
     * Returning the post-write state lets the main process clamp / fall back values it could not
     * accept (for example, hotkey accelerators that fail to register globally), and lets the
     * renderer detect those differences without a separate round-trip.
     */
    update: (settings: SettingsUpdate) => Promise<AppSettings>;
    reset: () => Promise<AppSettings>;
    /** Re-reads the settings file from disk and returns the normalized settings object. */
    reload: () => Promise<AppSettings>;
    /** Opens the settings file in the OS default file manager (Finder on macOS). */
    openFile: () => Promise<void>;
    /** Returns the absolute path to the persisted settings file. */
    getFilePath: () => Promise<string>;
  };
  window: {
    isFullScreen: () => Promise<boolean>;
    /** Shows the main-owned workspace-close sheet for all terminal sessions in a project. */
    confirmCloseWorkspace: (payload: { runningProcesses: boolean }) => Promise<boolean>;
    /** Shows the native tab-close sheet and resolves to whether the user confirmed the close. */
    confirmCloseTab: (payload: { runningProcesses: boolean }) => Promise<boolean>;
    /**
     * Shows the native directory picker and resolves to the selected absolute path, or `null` when
     * the user cancels or another picker is already open.
     */
    pickDirectory: () => Promise<string | null>;
    onFullScreenChanged: (cb: (isFullScreen: boolean) => void) => () => void;
  };
  quit: {
    /**
     * Subscribes to main's request to persist debounced renderer state before it builds the quit
     * confirmation. The subscriber must call `completePrepare` with the same `requestId` once done;
     * main stops waiting after a short timeout either way.
     */
    onPrepareRequested: (cb: (payload: { requestId: string }) => void) => () => void;
    completePrepare: (payload: { requestId: string }) => Promise<void>;
  };
  shortcuts: {
    /**
     * Subscribes to keyboard shortcut invocations dispatched from the main-process application
     * menu. The renderer maps each `actionId` to a store action; the application menu owns the
     * accelerator → action resolution so the renderer does not install its own keydown hook.
     */
    onInvoke: (cb: (actionId: KeyboardShortcutActionId) => void) => () => void;
  };
}

/**
 * Partial settings patch accepted by `Api.settings.update`. Each section is independently
 * optional, but a section, when present, must supply the partial subset of its fields.
 */
export type SettingsUpdate = {
  [Section in keyof AppSettings]?: Partial<AppSettings[Section]>;
};
