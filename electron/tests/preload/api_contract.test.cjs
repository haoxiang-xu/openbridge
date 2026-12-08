const path = require("path");
const { CHANNELS } = require("../../shared/channels");

describe("preload API contract", () => {
  let exposed;
  let ipcRenderer;

  beforeEach(() => {
    jest.resetModules();
    exposed = {};

    ipcRenderer = {
      invoke: jest.fn(),
      send: jest.fn(),
      sendSync: jest.fn(),
      on: jest.fn(),
      removeListener: jest.fn(),
    };

    jest.doMock("electron", () => ({
      contextBridge: {
        exposeInMainWorld: (name, value) => {
          exposed[name] = value;
        },
      },
      ipcRenderer,
    }));

    require(path.resolve(__dirname, "../../preload/index.js"));
  });

  test("exposes expected window APIs", () => {
    expect(Object.keys(exposed).sort()).toEqual(
      [
        "appInfoAPI",
        "appUpdateAPI",
        "osInfo",
        "roomAPI",
        "runtime",
        "settingsStorageAPI",
        "themeAPI",
        "windowStateAPI",
      ].sort(),
    );

    expect(exposed.runtime).toEqual({
      isElectron: true,
      platform: process.platform,
    });
    expect(exposed.osInfo).toEqual({
      platform: process.platform,
    });
  });

  test("room API exposes owner operations and no credential surface (#556)", () => {
    expect(Object.keys(exposed.roomAPI).sort()).toEqual(
      [
        "addAgentToRoom",
        "addMember",
        "createRoom",
        "listAgents",
        "mergeAgents",
        "revokeAgent",
        "updateAgent",
        "deleteRoom",
        "getBridgeStatus",
        "issueInvite",
        "listInvites",
        "listMembers",
        "listRooms",
        "listTyping",
        "postMessage",
        "react",
        "readEvents",
        "removeMember",
        "renameRoom",
        "revokeInvite",
        "revokeMemberAccess",
        "setBridgeEnabled",
        "updateMember",
      ].sort(),
    );
  });

  test("settings storage API keeps required method surface", () => {
    expect(Object.keys(exposed.settingsStorageAPI).sort()).toEqual(
      [
        "bootstrap",
        "deleteNamespace",
        "getDbStats",
        "migrateLegacy",
        "onQuitDrainAbort",
        "onQuitDrainRequest",
        "resetSettings",
        "sendQuitDrainResult",
        "setNamespace",
      ].sort(),
    );

    ipcRenderer.sendSync.mockReturnValueOnce({
      available: true,
      namespaces: {},
    });
    const snapshot = exposed.settingsStorageAPI.bootstrap();
    expect(ipcRenderer.sendSync).toHaveBeenLastCalledWith(
      CHANNELS.SETTINGS_STORAGE.BOOTSTRAP_READ,
    );
    expect(snapshot).toEqual({ available: true, namespaces: {} });

    exposed.settingsStorageAPI.setNamespace(
      "appearance",
      { theme_mode: "dark_mode" },
      { expectedRevision: 2 },
    );
    expect(ipcRenderer.invoke).toHaveBeenLastCalledWith(
      CHANNELS.SETTINGS_STORAGE.SET_NAMESPACE,
      {
        namespace: "appearance",
        value: { theme_mode: "dark_mode" },
        options: { expectedRevision: 2 },
      },
    );

    exposed.settingsStorageAPI.deleteNamespace("ui");
    expect(ipcRenderer.invoke).toHaveBeenLastCalledWith(
      CHANNELS.SETTINGS_STORAGE.DELETE_NAMESPACE,
      { namespace: "ui" },
    );

    const migrationPayload = {
      migrationVersion: 1,
      settingsRoot: { app: { setup_completed: true } },
    };
    exposed.settingsStorageAPI.migrateLegacy(migrationPayload);
    expect(ipcRenderer.invoke).toHaveBeenLastCalledWith(
      CHANNELS.SETTINGS_STORAGE.MIGRATE_LEGACY,
      migrationPayload,
    );

    exposed.settingsStorageAPI.resetSettings();
    expect(ipcRenderer.invoke).toHaveBeenLastCalledWith(
      CHANNELS.SETTINGS_STORAGE.RESET_SETTINGS,
    );

    exposed.settingsStorageAPI.getDbStats();
    expect(ipcRenderer.invoke).toHaveBeenLastCalledWith(
      CHANNELS.SETTINGS_STORAGE.DB_STATS,
    );
  });

  test("bridges call expected channels", () => {
    exposed.appInfoAPI.getVersion();
    expect(ipcRenderer.invoke).toHaveBeenLastCalledWith(CHANNELS.APP.GET_VERSION);

    exposed.appUpdateAPI.getState();
    expect(ipcRenderer.invoke).toHaveBeenLastCalledWith(CHANNELS.UPDATE.GET_STATE);

    exposed.themeAPI.setThemeMode("dark_mode");
    expect(ipcRenderer.send).toHaveBeenLastCalledWith(
      CHANNELS.THEME.SET_MODE,
      "dark_mode",
    );

    exposed.windowStateAPI.windowStateEventHandler("maximize");
    expect(ipcRenderer.send).toHaveBeenLastCalledWith(
      CHANNELS.WINDOW_STATE.HANDLE_ACTION,
      "maximize",
    );
  });

  test("event listener bridges return unsubscribe", () => {
    const unsubUpdate = exposed.appUpdateAPI.onStateChange(() => {});
    expect(ipcRenderer.on).toHaveBeenCalledWith(
      CHANNELS.UPDATE.STATE_CHANGED,
      expect.any(Function),
    );
    expect(typeof unsubUpdate).toBe("function");
    unsubUpdate();
    expect(ipcRenderer.removeListener).toHaveBeenCalledWith(
      CHANNELS.UPDATE.STATE_CHANGED,
      expect.any(Function),
    );

    const unsubWindow = exposed.windowStateAPI.windowStateEventListener(() => {});
    expect(ipcRenderer.on).toHaveBeenCalledWith(
      CHANNELS.WINDOW_STATE.LISTENER_EVENT,
      expect.any(Function),
    );
    expect(typeof unsubWindow).toBe("function");
    unsubWindow();
    expect(ipcRenderer.removeListener).toHaveBeenCalledWith(
      CHANNELS.WINDOW_STATE.LISTENER_EVENT,
      expect.any(Function),
    );
  });
});
