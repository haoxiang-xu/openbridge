// IPC channel names shared by main and preload. One frozen group per
// surface; preload/channels.js lists which ones each bridge uses.
const CHANNELS = Object.freeze({
  APP: Object.freeze({
    GET_VERSION: "app:get-version",
  }),
  SETTINGS_STORAGE: Object.freeze({
    BOOTSTRAP_READ: "settings-storage:bootstrap-read",
    MIGRATE_LEGACY: "settings-storage:migrate-legacy",
    SET_NAMESPACE: "settings-storage:set-namespace",
    DELETE_NAMESPACE: "settings-storage:delete-namespace",
    RESET_SETTINGS: "settings-storage:reset-settings",
    DB_STATS: "settings-storage:db-stats",
    QUIT_DRAIN_REQUEST: "settings-storage:quit-drain-request",
    QUIT_DRAIN_RESULT: "settings-storage:quit-drain-result",
    QUIT_DRAIN_ABORT: "settings-storage:quit-drain-abort",
  }),
  ROOM: Object.freeze({
    LIST_ROOMS: "room:list-rooms",
    CREATE_ROOM: "room:create-room",
    RENAME_ROOM: "room:rename-room",
    DELETE_ROOM: "room:delete-room",
    LIST_MEMBERS: "room:list-members",
    ADD_MEMBER: "room:add-member",
    UPDATE_MEMBER: "room:update-member",
    REMOVE_MEMBER: "room:remove-member",
    REVOKE_MEMBER_ACCESS: "room:revoke-member-access",
    ISSUE_INVITE: "room:issue-invite",
    LIST_INVITES: "room:list-invites",
    REVOKE_INVITE: "room:revoke-invite",
    POST_MESSAGE: "room:post-message",
    READ_EVENTS: "room:read-events",
    REACT: "room:react",
    LIST_TYPING: "room:list-typing",
    GET_BRIDGE_STATUS: "room:get-bridge-status",
    SET_BRIDGE_ENABLED: "room:set-bridge-enabled",
    LIST_AGENTS: "room:list-agents",
    ADD_AGENT_TO_ROOM: "room:add-agent-to-room",
    UPDATE_AGENT: "room:update-agent",
    REVOKE_AGENT: "room:revoke-agent",
    MERGE_AGENTS: "room:merge-agents",
  }),
  UPDATE: Object.freeze({
    GET_STATE: "update:get-state",
    CHECK_AND_DOWNLOAD: "update:check-and-download",
    INSTALL_NOW: "update:install-now",
    STATE_CHANGED: "update:state-changed",
    GET_AUTO_UPDATE: "update:get-auto-update",
    SET_AUTO_UPDATE: "update:set-auto-update",
  }),
  THEME: Object.freeze({
    SET_BACKGROUND_COLOR: "theme-set-background-color",
    SET_MODE: "theme-set-mode",
  }),
  WINDOW_STATE: Object.freeze({
    HANDLE_ACTION: "window-state-event-handler",
    LISTENER_EVENT: "window-state-event-listener",
    SET_PRESENTATION: "window-state-set-presentation",
  }),
});

module.exports = { CHANNELS };
