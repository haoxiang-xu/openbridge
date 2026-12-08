const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;
const MONTH_MS = 30 * DAY_MS;
const YEAR_MS = 365 * DAY_MS;

/* "5m", "3h", "2d", "1w", "4mo", "1y": how long ago a millisecond timestamp
   was, in the side menu's short form. Empty for a missing or bad value. */
export const formatRelativeAgeShort = (value, referenceNow = Date.now()) => {
  const targetMs = Number(value);
  if (!Number.isFinite(targetMs) || targetMs <= 0) return "";
  const baseMs = Number.isFinite(Number(referenceNow)) ? Number(referenceNow) : Date.now();
  const elapsed = Math.max(0, baseMs - targetMs);
  if (elapsed < HOUR_MS) return `${Math.floor(elapsed / MINUTE_MS)}m`;
  if (elapsed < DAY_MS) return `${Math.floor(elapsed / HOUR_MS)}h`;
  if (elapsed < WEEK_MS) return `${Math.floor(elapsed / DAY_MS)}d`;
  if (elapsed < MONTH_MS) return `${Math.floor(elapsed / WEEK_MS)}w`;
  if (elapsed < YEAR_MS) return `${Math.floor(elapsed / MONTH_MS)}mo`;
  return `${Math.floor(elapsed / YEAR_MS)}y`;
};
