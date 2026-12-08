const { CHANNELS } = require("../../shared/channels");
const {
  registerSettingsStorageHandlers,
  SETTINGS_STORAGE_SYNC_CHANNELS,
  SETTINGS_STORAGE_INVOKE_CHANNELS,
} = require("../services/settings_storage/register_handlers");

// Room channels are registered by services/room/register_handlers.js and
// checked by its own tests; these lists cover the app shell.

const IPC_HANDLE_CHANNELS = Object.freeze([
  CHANNELS.APP.GET_VERSION,
  CHANNELS.UPDATE.GET_STATE,
  CHANNELS.UPDATE.CHECK_AND_DOWNLOAD,
  CHANNELS.UPDATE.INSTALL_NOW,
  CHANNELS.UPDATE.GET_AUTO_UPDATE,
  CHANNELS.UPDATE.SET_AUTO_UPDATE,
  ...SETTINGS_STORAGE_INVOKE_CHANNELS,
]);

const IPC_ON_CHANNELS = Object.freeze([
  CHANNELS.THEME.SET_BACKGROUND_COLOR,
  CHANNELS.THEME.SET_MODE,
  CHANNELS.WINDOW_STATE.HANDLE_ACTION,
  CHANNELS.WINDOW_STATE.SET_PRESENTATION,
  CHANNELS.SETTINGS_STORAGE.QUIT_DRAIN_RESULT,
]);

const IPC_ON_SYNC_CHANNELS = Object.freeze([...SETTINGS_STORAGE_SYNC_CHANNELS]);

const MAIN_EVENT_CHANNELS = Object.freeze([
  CHANNELS.UPDATE.STATE_CHANGED,
  CHANNELS.WINDOW_STATE.LISTENER_EVENT,
  CHANNELS.SETTINGS_STORAGE.QUIT_DRAIN_REQUEST,
  CHANNELS.SETTINGS_STORAGE.QUIT_DRAIN_ABORT,
]);

const registerIpcHandlers = ({ ipcMain, app, services }) => {
  const { windowService, updateService, settingsStorageService } = services;

  registerSettingsStorageHandlers({ ipcMain, settingsStorageService });

  ipcMain.on(CHANNELS.THEME.SET_BACKGROUND_COLOR, (_event, color) => {
    windowService.handleThemeSetBackgroundColor(color);
  });

  ipcMain.on(CHANNELS.THEME.SET_MODE, (_event, mode) => {
    windowService.handleThemeSetMode(mode);
  });

  ipcMain.on(CHANNELS.WINDOW_STATE.HANDLE_ACTION, (_event, action) => {
    windowService.handleWindowStateEvent(action);
  });
  ipcMain.on(CHANNELS.WINDOW_STATE.SET_PRESENTATION, (_event, platform) => {
    windowService.handlePlatformPresentation(platform);
  });

  ipcMain.handle(CHANNELS.APP.GET_VERSION, () => app.getVersion());

  ipcMain.handle(CHANNELS.UPDATE.GET_STATE, () =>
    updateService.getAppUpdateStatePayload(),
  );
  ipcMain.handle(CHANNELS.UPDATE.CHECK_AND_DOWNLOAD, async () =>
    updateService.checkAndDownloadAppUpdate(),
  );
  ipcMain.handle(CHANNELS.UPDATE.INSTALL_NOW, async () =>
    updateService.installDownloadedAppUpdate(),
  );
  ipcMain.handle(CHANNELS.UPDATE.GET_AUTO_UPDATE, () =>
    updateService.getAutoUpdateEnabled(),
  );
  ipcMain.handle(CHANNELS.UPDATE.SET_AUTO_UPDATE, (_event, payload = {}) =>
    updateService.setAutoUpdateEnabled(payload.enabled),
  );
};

module.exports = {
  registerIpcHandlers,
  IPC_HANDLE_CHANNELS,
  IPC_ON_CHANNELS,
  IPC_ON_SYNC_CHANNELS,
  MAIN_EVENT_CHANNELS,
};
