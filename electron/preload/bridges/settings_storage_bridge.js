const { CHANNELS } = require("../../shared/channels");

// window.settingsStorageAPI — namespaced app settings in settings.db, the
// one-time legacy import, reset, stats and the quit-drain handshake.
// bootstrap() is the single synchronous call (module-init snapshot); all
// mutations are invoke-based promises so callers see explicit acks/errors.
const createSettingsStorageBridge = (ipcRenderer) => {
  if (!ipcRenderer) {
    throw new Error("createSettingsStorageBridge: ipcRenderer is required");
  }

  const unavailable = (reason) => ({
    available: false,
    degraded: true,
    reason,
  });

  const bootstrap = () => {
    try {
      const value = ipcRenderer.sendSync(
        CHANNELS.SETTINGS_STORAGE.BOOTSTRAP_READ,
      );
      return value == null ? unavailable("bootstrap-empty") : value;
    } catch (error) {
      console.error("[settings-storage] bootstrap IPC failed:", error);
      return unavailable("bootstrap-ipc-failed");
    }
  };

  // Mutations intentionally do NOT swallow errors — persistence failures must
  // surface to the renderer repository (plan §7.1: no silent fake success).
  const migrateLegacy = (payload) =>
    ipcRenderer.invoke(CHANNELS.SETTINGS_STORAGE.MIGRATE_LEGACY, payload);

  const setNamespace = (namespace, value, options) =>
    ipcRenderer.invoke(CHANNELS.SETTINGS_STORAGE.SET_NAMESPACE, {
      namespace,
      value,
      options,
    });

  const deleteNamespace = (namespace) =>
    ipcRenderer.invoke(CHANNELS.SETTINGS_STORAGE.DELETE_NAMESPACE, {
      namespace,
    });

  // resetSettings clears the settings table in one SQL transaction; getDbStats
  // returns settings.db metadata only. Both resolve to plain status objects and
  // never carry a stored value or a secret.
  const resetSettings = () =>
    ipcRenderer.invoke(CHANNELS.SETTINGS_STORAGE.RESET_SETTINGS);

  const getDbStats = () =>
    ipcRenderer.invoke(CHANNELS.SETTINGS_STORAGE.DB_STATS);

  // ---- Quit durability control plane --------------------------------------
  // Lifecycle messages deliberately never carry a settings value. The preload
  // also rebuilds the renderer's acknowledgement from an allowlist so extra
  // fields (including an accidentally supplied secret/value) cannot cross the
  // renderer → main trust boundary.
  const subscribeToQuitEvent = (channel, listener) => {
    if (typeof listener !== "function") return () => {};
    const wrapped = (_event, payload) => listener(payload);
    ipcRenderer.on(channel, wrapped);
    return () => {
      ipcRenderer.removeListener(channel, wrapped);
    };
  };

  const onQuitDrainRequest = (listener) =>
    subscribeToQuitEvent(
      CHANNELS.SETTINGS_STORAGE.QUIT_DRAIN_REQUEST,
      listener,
    );

  const onQuitDrainAbort = (listener) =>
    subscribeToQuitEvent(CHANNELS.SETTINGS_STORAGE.QUIT_DRAIN_ABORT, listener);

  const sendQuitDrainResult = (result = {}) => {
    const requestId =
      typeof result.requestId === "string" ? result.requestId : "";
    const ok = result.ok === true;
    const payload = { requestId, ok };
    if (!ok) {
      payload.errorCode =
        typeof result.errorCode === "string" &&
        /^[a-z0-9_]{1,80}$/.test(result.errorCode)
          ? result.errorCode
          : "settings_quit_drain_failed";
    }
    ipcRenderer.send(CHANNELS.SETTINGS_STORAGE.QUIT_DRAIN_RESULT, payload);
  };

  return {
    bootstrap,
    migrateLegacy,
    setNamespace,
    deleteNamespace,
    resetSettings,
    getDbStats,
    onQuitDrainRequest,
    onQuitDrainAbort,
    sendQuitDrainResult,
  };
};

module.exports = { createSettingsStorageBridge };
