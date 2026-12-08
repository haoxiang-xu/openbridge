const DEFAULT_TIMEOUT_MS = 5000;

const isObject = (value) =>
  value != null && typeof value === "object" && !Array.isArray(value);

class FrontendApiError extends Error {
  constructor(code, message, cause = null, details = null) {
    super(message || "Frontend API error");
    this.name = "FrontendApiError";
    this.code = typeof code === "string" && code.trim() ? code : "api_error";
    if (cause) {
      this.cause = cause;
    }
    if (details != null) {
      this.details = details;
    }
  }
}

const toFrontendApiError = (
  error,
  fallbackCode = "api_error",
  fallbackMessage = "Frontend API request failed",
  details = null,
) => {
  if (error instanceof FrontendApiError) {
    return error;
  }

  if (error?.name === "AbortError") {
    return new FrontendApiError(
      "request_timeout",
      "Request timed out",
      error,
      details,
    );
  }

  const message =
    (typeof error?.message === "string" && error.message.trim()) ||
    fallbackMessage;
  return new FrontendApiError(fallbackCode, message, error, details);
};

const withTimeout = async (
  task,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  timeoutCode = "request_timeout",
  timeoutMessage = `Request timed out after ${timeoutMs}ms`,
) => {
  let timeoutHandle = null;
  const timeoutPromise = new Promise((_, reject) => {
    timeoutHandle = setTimeout(() => {
      reject(new FrontendApiError(timeoutCode, timeoutMessage));
    }, timeoutMs);
  });

  try {
    return await Promise.race([Promise.resolve().then(task), timeoutPromise]);
  } finally {
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
    }
  }
};

const safeJson = async (response) => {
  try {
    return await response.json();
  } catch (error) {
    throw new FrontendApiError(
      "invalid_json",
      "Response body is not valid JSON",
      error,
      { status: response?.status },
    );
  }
};

const getWindowBridge = (bridgeName) => {
  if (typeof window === "undefined" || !bridgeName) {
    return null;
  }
  const bridge = window[bridgeName];
  return bridge && typeof bridge === "object" ? bridge : null;
};

const hasBridgeMethod = (bridgeName, methodName) => {
  const bridge = getWindowBridge(bridgeName);
  return Boolean(bridge && typeof bridge[methodName] === "function");
};

const assertBridgeMethod = (bridgeName, methodName) => {
  const bridge = getWindowBridge(bridgeName);
  if (!bridge || typeof bridge[methodName] !== "function") {
    throw new FrontendApiError(
      "bridge_unavailable",
      `${bridgeName}.${methodName} is unavailable`,
      null,
      { bridge: bridgeName, method: methodName },
    );
  }
  return bridge[methodName].bind(bridge);
};

const UPDATE_STAGES = new Set([
  "idle",
  "checking",
  "no_update",
  "downloading",
  "downloaded",
  "error",
]);

const normalizeUpdateState = (state) => {
  const stage = UPDATE_STAGES.has(state?.stage) ? state.stage : "idle";
  const currentVersion =
    typeof state?.currentVersion === "string" ? state.currentVersion : "";
  const latestVersion =
    typeof state?.latestVersion === "string" ? state.latestVersion : undefined;
  const progressNumber = Number(state?.progress);
  const progress = Number.isFinite(progressNumber)
    ? Math.max(0, Math.min(100, Math.round(progressNumber)))
    : undefined;
  const message = typeof state?.message === "string" ? state.message : undefined;

  return {
    stage,
    currentVersion,
    ...(latestVersion ? { latestVersion } : {}),
    ...(progress !== undefined ? { progress } : {}),
    ...(message ? { message } : {}),
  };
};

export {
  DEFAULT_TIMEOUT_MS,
  FrontendApiError,
  isObject,
  toFrontendApiError,
  withTimeout,
  safeJson,
  getWindowBridge,
  hasBridgeMethod,
  assertBridgeMethod,
  normalizeUpdateState,
};
