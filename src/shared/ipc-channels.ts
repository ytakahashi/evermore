export const IPC = {
  // PTY (renderer -> main: invoke / main -> renderer: send)
  PTY_CREATE: 'pty:create',
  PTY_WRITE: 'pty:write',
  PTY_RESIZE: 'pty:resize',
  PTY_DISPOSE: 'pty:dispose',
  PTY_DATA: 'pty:data', // main -> renderer
  PTY_EXIT: 'pty:exit', // main -> renderer

  // Pane info
  PANE_INFO_LIST: 'pane-info:list',
  PANE_INFO_CHANGED: 'pane-info:changed', // main -> renderer

  // Workspace
  WS_LIST: 'workspace:list',
  WS_GET: 'workspace:get',
  WS_CREATE: 'workspace:create',
  WS_UPDATE: 'workspace:update',
  WS_MOVE: 'workspace:move',
  WS_DELETE: 'workspace:delete',
  WS_SET_ACTIVE_ID: 'workspace:set-active-id',

  // SSH
  SSH_LIST_HOSTS: 'ssh:list-hosts',
  SSH_RELOAD_HOSTS: 'ssh:reload-hosts',
  SSH_RESOLVE: 'ssh:resolve', // ssh -G wrapper

  // Tunnel
  TUNNEL_LIST: 'tunnel:list',
  TUNNEL_START: 'tunnel:start',
  TUNNEL_STOP: 'tunnel:stop',
  TUNNEL_LOGS: 'tunnel:logs',
  TUNNEL_CLEAR_DIAGNOSTICS: 'tunnel:clear-diagnostics',
  TUNNEL_STATUS_CHANGED: 'tunnel:status-changed', // main -> renderer
  TUNNEL_LOG: 'tunnel:log', // main -> renderer

  // Settings
  SETTINGS_GET: 'settings:get',
  SETTINGS_UPDATE: 'settings:update',
  SETTINGS_RESET: 'settings:reset',
  SETTINGS_RELOAD: 'settings:reload',
  SETTINGS_OPEN_FILE: 'settings:open-file',
  SETTINGS_GET_FILE_PATH: 'settings:get-file-path',

  // Window
  WINDOW_IS_FULLSCREEN: 'window:is-fullscreen',
  WINDOW_CONFIRM_CLOSE_WORKSPACE: 'window:confirm-close-workspace',
  WINDOW_CONFIRM_CLOSE_TAB: 'window:confirm-close-tab',
  WINDOW_PICK_DIRECTORY: 'window:pick-directory',
  WINDOW_FULLSCREEN_CHANGED: 'window:fullscreen-changed', // main -> renderer

  // Quit
  QUIT_PREPARE_REQUESTED: 'quit:prepare-requested', // main -> renderer
  QUIT_PREPARE_COMPLETED: 'quit:prepare-completed',

  // Shortcuts (main -> renderer: dispatched from the application menu)
  SHORTCUT_INVOKE: 'shortcut:invoke',
} as const;
