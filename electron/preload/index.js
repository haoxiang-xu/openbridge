const { contextBridge, ipcRenderer } = require("electron");
const { createAppInfoBridge } = require("./bridges/app_info_bridge");
const { createAppUpdateBridge } = require("./bridges/app_update_bridge");
const { createThemeBridge } = require("./bridges/theme_bridge");
const { createWindowStateBridge } = require("./bridges/window_state_bridge");
const {
  createSettingsStorageBridge,
} = require("./bridges/settings_storage_bridge");
const { createRoomBridge } = require("./bridges/room_bridge");

const runtimeInfo = {
  isElectron: true,
  platform: process.platform,
};

contextBridge.exposeInMainWorld("runtime", runtimeInfo);
contextBridge.exposeInMainWorld("osInfo", {
  platform: process.platform,
});
contextBridge.exposeInMainWorld("appInfoAPI", createAppInfoBridge(ipcRenderer));
contextBridge.exposeInMainWorld("appUpdateAPI", createAppUpdateBridge(ipcRenderer));
contextBridge.exposeInMainWorld("themeAPI", createThemeBridge(ipcRenderer));
contextBridge.exposeInMainWorld(
  "windowStateAPI",
  createWindowStateBridge(ipcRenderer),
);
contextBridge.exposeInMainWorld(
  "settingsStorageAPI",
  createSettingsStorageBridge(ipcRenderer),
);
contextBridge.exposeInMainWorld("roomAPI", createRoomBridge(ipcRenderer));
