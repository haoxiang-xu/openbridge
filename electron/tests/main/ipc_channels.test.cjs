const {
  IPC_HANDLE_CHANNELS,
  IPC_ON_CHANNELS,
  IPC_ON_SYNC_CHANNELS,
  MAIN_EVENT_CHANNELS,
  registerIpcHandlers,
} = require("../../main/ipc/register_handlers");
const {
  PRELOAD_INVOKE_CHANNELS,
  PRELOAD_SEND_CHANNELS,
  PRELOAD_SEND_SYNC_CHANNELS,
  PRELOAD_EVENT_CHANNELS,
} = require("../../preload/channels");
const { CHANNELS } = require("../../shared/channels");

const fakeIpcMain = () => {
  const handled = new Set();
  const listened = new Set();
  return {
    handled,
    listened,
    handle: (channel) => handled.add(channel),
    on: (channel) => listened.add(channel),
  };
};

describe("ipc channel parity", () => {
  test("every preload invoke/send channel has a main handler", () => {
    const main = new Set([...IPC_HANDLE_CHANNELS, ...IPC_ON_CHANNELS]);
    [...PRELOAD_INVOKE_CHANNELS, ...PRELOAD_SEND_CHANNELS].forEach((channel) => {
      expect(main.has(channel)).toBe(true);
    });
  });

  test("every preload event channel is emitted by main", () => {
    const events = new Set(MAIN_EVENT_CHANNELS);
    PRELOAD_EVENT_CHANNELS.forEach((channel) => {
      expect(events.has(channel)).toBe(true);
    });
  });

  test("every preload sendSync channel has a sync handler", () => {
    const sync = new Set(IPC_ON_SYNC_CHANNELS);
    PRELOAD_SEND_SYNC_CHANNELS.forEach((channel) => {
      expect(sync.has(channel)).toBe(true);
    });
  });

  test("registerIpcHandlers registers exactly the declared channels", () => {
    const ipcMain = fakeIpcMain();
    registerIpcHandlers({
      ipcMain,
      app: { getVersion: () => "0.0.0" },
      services: { windowService: {}, updateService: {}, settingsStorageService: {} },
    });
    expect([...ipcMain.handled].sort()).toEqual([...IPC_HANDLE_CHANNELS].sort());
    // The quit-drain result is listened for by the settings quit
    // coordinator, which owns that handshake.
    expect([...ipcMain.listened].sort()).toEqual(
      [...IPC_ON_CHANNELS, ...IPC_ON_SYNC_CHANNELS]
        .filter((channel) => channel !== CHANNELS.SETTINGS_STORAGE.QUIT_DRAIN_RESULT)
        .sort(),
    );
  });
});
