import { createSystemApi } from "./api.system";
import {
  FrontendApiError,
  assertBridgeMethod,
  safeJson,
  withTimeout,
} from "./api.shared";

const system = createSystemApi();

export const api = {
  appInfo: system.appInfo,
  appUpdate: system.appUpdate,
  system,
  theme: system.theme,
  windowState: system.windowState,
};

export { FrontendApiError, withTimeout, safeJson, assertBridgeMethod };

export default api;
