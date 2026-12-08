import { resetSettings } from "../../../SERVICEs/settings_repository";

let resetInFlight = null;

/* One settings reset at a time: a second click while one runs gets the
   same promise back. */
export const resetAllSettingsSafely = () => {
  if (resetInFlight) return resetInFlight;
  const tracked = resetSettings().finally(() => {
    if (resetInFlight === tracked) {
      resetInFlight = null;
    }
  });
  resetInFlight = tracked;
  return tracked;
};
