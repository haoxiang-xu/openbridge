// Renderer-side thin wrapper around window.settingsStorageAPI (the Phase 1A
// preload bridge for SQLite-backed app settings).
//
// Probe the window global at call time, never cache module-level state, so tests can
// install/remove mocks freely. All mode decisions (SQL vs localStorage) live
// in settings_repository.js — this file only answers "is the bridge here?"
// and forwards calls.
//
// Error-code transport contract (plan §11.1): main-process rejections carry
// their code as a stable "[<code>] " message prefix because Electron strips
// error.code across ipcMain.handle. parseSettingsStorageErrorCode() recovers
// it on this side.

const REQUIRED_METHODS = Object.freeze([
  "bootstrap",
  "migrateLegacy",
  "setNamespace",
  "deleteNamespace",
]);

// Reset + read-only db stats. Probed separately from REQUIRED_METHODS: without
// them the reset control falls back to the renderer's clear path and the
// settings database category in Local Storage renders as unavailable.
const RESET_AND_DB_STATS_METHODS = Object.freeze([
  "resetSettings",
  "getDbStats",
]);

// Renderer/main quit handshake. Optional for mixed-version sessions: an old
// preload simply leaves main's fail-closed coordinator to cancel the quit.
const QUIT_DRAIN_METHODS = Object.freeze([
  "onQuitDrainRequest",
  "onQuitDrainAbort",
  "sendQuitDrainResult",
]);

// Matches the FIRST "[<code>] " token ANYWHERE in the message — deliberately
// not anchored to the start: by the time an ipcRenderer.invoke rejection
// reaches the renderer, Electron has wrapped it as
//   "Error invoking remote method '<channel>': [<code>] <message>"
// so a ^-anchored pattern never matches in production. The capture charset is
// locked to the service code table's alphabet ([a-z0-9_]) so bracketed user
// content (spaces, uppercase, hyphens, …) cannot false-match, and the code
// always precedes any message content because the main process builds every
// error message as `[${code}] ${message}` (service.js errorWithCode).
const ERROR_CODE_TOKEN_PATTERN = /\[([a-z0-9_]+)\]\s/;

const resolveApi = () => {
  if (typeof window === "undefined") return null;
  const api = window.settingsStorageAPI;
  if (!api || typeof api !== "object") return null;
  for (const method of REQUIRED_METHODS) {
    if (typeof api[method] !== "function") return null;
  }
  return api;
};

const unavailableSnapshot = (reason) => ({
  available: false,
  degraded: true,
  reason,
});

const unavailableError = (operation) => {
  const error = new Error(
    `[settings_storage_unavailable] settings storage bridge is unavailable (${operation})`,
  );
  error.code = "settings_storage_unavailable";
  return error;
};

export const parseSettingsStorageErrorCode = (error) => {
  const message =
    error && typeof error.message === "string" ? error.message : "";
  const match = ERROR_CODE_TOKEN_PATTERN.exec(message);
  return match ? match[1] : null;
};

export const isSettingsStorageBridgeAvailable = () => resolveApi() !== null;

export const isResetAndDbStatsBridgeAvailable = () => {
  const api = resolveApi();
  if (!api) return false;
  for (const method of RESET_AND_DB_STATS_METHODS) {
    if (typeof api[method] !== "function") return false;
  }
  return true;
};

export const isSettingsQuitDrainBridgeAvailable = () => {
  const api = resolveApi();
  if (!api) return false;
  for (const method of QUIT_DRAIN_METHODS) {
    if (typeof api[method] !== "function") return false;
  }
  return true;
};

const invokeBridge = (operation, args) => {
  const api = resolveApi();
  if (!api) return Promise.reject(unavailableError(operation));
  try {
    return Promise.resolve(api[operation](...args));
  } catch (error) {
    return Promise.reject(error);
  }
};

const invokeOptionalBridge = (operation, args) => {
  const api = resolveApi();
  if (!api || typeof api[operation] !== "function") {
    return Promise.reject(unavailableError(operation));
  }
  try {
    return Promise.resolve(api[operation](...args));
  } catch (error) {
    return Promise.reject(error);
  }
};

export const settingsStorageBridge = {
  isAvailable: isSettingsStorageBridgeAvailable,

  // Synchronous bootstrap snapshot (sendSync under the hood). Never throws:
  // a missing bridge or a throwing preload both come back as an unavailable
  // snapshot so the repository can fall back to localStorage.
  bootstrap: () => {
    const api = resolveApi();
    if (!api) return unavailableSnapshot("bridge-missing");
    try {
      const snapshot = api.bootstrap();
      return snapshot == null
        ? unavailableSnapshot("bootstrap-empty")
        : snapshot;
    } catch (_error) {
      return unavailableSnapshot("bootstrap-failed");
    }
  },

  // Mutations are promises and intentionally do NOT swallow errors — the
  // repository needs real failures to roll back optimistic updates
  // (plan §7.1: persistence failures must never fake success).
  migrateLegacy: (payload) => invokeBridge("migrateLegacy", [payload]),
  setNamespace: (namespace, value, options) =>
    invokeBridge("setNamespace", [namespace, value, options]),
  deleteNamespace: (namespace) => invokeBridge("deleteNamespace", [namespace]),

  // Reset + read-only db stats. resetSettings clears the settings table in one
  // SQL transaction;
  // getDbStats returns settings.db metadata only. Same no-swallowing rule — the
  // repository orchestrates the reset and the metrics reader logs and hides the
  // "SQLite Settings database" category on failure.
  isResetAndDbStatsAvailable: isResetAndDbStatsBridgeAvailable,
  resetSettings: () => invokeOptionalBridge("resetSettings", []),
  getDbStats: () => invokeOptionalBridge("getDbStats", []),

  // Quit durability control plane. Payloads contain request identity/status
  // only; no settings value travels on these paths.
  isQuitDrainAvailable: isSettingsQuitDrainBridgeAvailable,
  onQuitDrainRequest: (listener) => {
    const api = resolveApi();
    if (!api || typeof api.onQuitDrainRequest !== "function") return () => {};
    return api.onQuitDrainRequest(listener);
  },
  onQuitDrainAbort: (listener) => {
    const api = resolveApi();
    if (!api || typeof api.onQuitDrainAbort !== "function") return () => {};
    return api.onQuitDrainAbort(listener);
  },
  sendQuitDrainResult: (result) => {
    const api = resolveApi();
    if (!api || typeof api.sendQuitDrainResult !== "function") return false;
    api.sendQuitDrainResult(result);
    return true;
  },
};

export default settingsStorageBridge;
