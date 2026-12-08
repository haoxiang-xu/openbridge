import {
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { ConfigContext } from "../../../CONTAINERs/config/context";
import Button from "../../../BUILTIN_COMPONENTs/input/button";
import { SettingsSection } from "../appearance";
import {
  formatBytes,
  readLocalStorageEntriesAsync,
  readSettingsDbStats,
  isSettingsDbStatsAvailable,
} from "./utils/storage_metrics";
import StorageKeyRow from "./components/storage_key_row";
import StorageBar from "./components/storage_bar";
import ConfirmClearAll from "./components/confirm_clear_all";
import { useTranslation } from "../../../BUILTIN_COMPONENTs/mini_react/use_translation";
import { resetAllSettingsSafely } from "./reset_settings_coordinator";

const SETTINGS_STORAGE_KEY = "settings";

// Plan §1.3 excluded keys that the raw dev-delete button must never remove:
// the boot palette, the durable outbox trio and the uiTesting prefs all live
// outside the settings migration and must survive a per-key delete.
const PROTECTED_RAW_DELETE_KEYS = new Set([
  "openbridge_boot_palette",
  "openbridge.execution_cancel_outbox.v1",
  "openbridge.turn_mutation_outbox.v1",
  "openbridge.queued_turn_outbox.v1",
  "openbridge.uiTesting.prefs",
]);


const SettingsDatabaseSection = ({ isDark }) => {
  const { theme } = useContext(ConfigContext);
  const { t } = useTranslation();
  // Metadata-only; the desktop bridge must be present. Hidden entirely in
  // browser dev / Jest / degraded so there is no loading flash.
  const hasBridge = isSettingsDbStatsAvailable();

  const [status, setStatus] = useState("loading");
  const [stats, setStats] = useState(null);

  const load = useCallback(async () => {
    setStatus("loading");
    const result = await readSettingsDbStats();
    if (!result) {
      setStats(null);
      setStatus("unavailable");
      return;
    }
    setStats(result);
    setStatus("ready");
  }, []);

  useEffect(() => {
    if (hasBridge) load();
  }, [hasBridge, load]);

  if (!hasBridge) return null;

  const totalRows = stats
    ? stats.tables.reduce((sum, entry) => sum + entry.rows, 0)
    : 0;
  const maxRows = stats
    ? stats.tables.reduce((max, entry) => Math.max(max, entry.rows), 0)
    : 0;

  const pill = (label) => (
    <span
      style={{
        fontSize: 11,
        fontFamily: theme?.font?.fontFamily || "Jost, sans-serif",
        fontWeight: 500,
        padding: "1px 8px",
        borderRadius: 999,
        border: `1px solid ${"var(--ob-border)"}`,
        backgroundColor: "var(--ob-overlay-hover)",
        color: "var(--ob-text-faint)",
        lineHeight: 1.5,
        fontVariantNumeric: "tabular-nums",
        whiteSpace: "nowrap",
      }}
    >
      {label}
    </span>
  );

  return (
    <SettingsSection title={t("local_storage.section_settings_db")}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "12px 0 6px",
          gap: 12,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            flexWrap: "wrap",
            minWidth: 0,
          }}
        >
          {status === "ready" && stats && (
            <>
              {pill(`${formatBytes(stats.sizeBytes)} on disk`)}
              {pill(
                `${totalRows} ${totalRows === 1 ? "row" : "rows"}`,
              )}
            </>
          )}
          {status === "loading" && pill(t("local_storage.loading"))}
          {status === "unavailable" && pill(t("local_storage.unavailable"))}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <Button
            label={t("local_storage.reload")}
            onClick={load}
            style={{
              fontSize: 12,
              paddingVertical: 5,
              paddingHorizontal: 10,
              borderRadius: 6,
              opacity: 0.45,
            }}
          />
        </div>
      </div>

      <div
        style={{
          paddingBottom: 10,
          fontSize: 12,
          color: "var(--ob-text-faint)",
          fontFamily: theme?.font?.fontFamily || "inherit",
        }}
      >
        {t("local_storage.settings_db_desc")}
      </div>

      {status === "ready" && stats && (
        <div>
          {stats.tables.map((entry) => (
            <div
              key={entry.name}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                padding: "9px 0",
                borderBottom: `1px solid ${
                  "var(--ob-overlay-ghost)"
                }`,
              }}
            >
              <span
                style={{
                  flex: 1,
                  minWidth: 0,
                  fontSize: 12,
                  fontFamily: "'SF Mono', 'Fira Code', monospace",
                  color: "var(--ob-text-secondary)",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
                title={entry.name}
              >
                {entry.name}
              </span>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  flexShrink: 0,
                }}
              >
                <StorageBar
                  ratio={maxRows > 0 ? entry.rows / maxRows : 0}
                  isDark={isDark}
                />
                <span
                  style={{
                    fontSize: 11,
                    width: 60,
                    textAlign: "right",
                    color: "var(--ob-text-faint)",
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  {entry.rows}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </SettingsSection>
  );
};


let _cachedLocalStorageEntries = null;

export const LocalStorageSettings = () => {
  const { theme, onThemeMode } = useContext(ConfigContext);
  const { t } = useTranslation();
  const isDark = onThemeMode === "dark_mode";

  const [entries, setEntries] = useState(() => _cachedLocalStorageEntries ?? []);
  const [isLoading, setIsLoading] = useState(
    () => _cachedLocalStorageEntries === null,
  );
  const [confirmClear, setConfirmClear] = useState(false);
  const mountedRef = useRef(true);
  const refreshIdRef = useRef(0);
  const refreshAbortRef = useRef(null);

  const refresh = useCallback(async () => {
    const refreshId = refreshIdRef.current + 1;
    refreshIdRef.current = refreshId;
    refreshAbortRef.current?.abort();
    const controller =
      typeof AbortController === "function" ? new AbortController() : null;
    refreshAbortRef.current = controller;
    setIsLoading(true);

    const entriesPromise = readLocalStorageEntriesAsync({
      signal: controller?.signal,
    });
    const nextEntries = await entriesPromise;

    if (
      !mountedRef.current ||
      refreshIdRef.current !== refreshId ||
      controller?.signal.aborted
    ) {
      return;
    }

    _cachedLocalStorageEntries = nextEntries;

    startTransition(() => {
      setEntries(nextEntries);
      setIsLoading(false);
    });
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    refresh();
    return () => {
      mountedRef.current = false;
      refreshIdRef.current += 1;
      refreshAbortRef.current?.abort();
    };
  }, [refresh]);

  const handleDelete = useCallback(
    async (key) => {
      // The `settings` row is the SQLite-backed settings root: its delete
      // button opens the reset-settings modal, so route it through the
      // repository reset (SQL transaction + strip-clear legacy) rather than a
      // raw removeItem that would leave the SQL authority untouched
      // (plan §6-Phase5).
      if (key === SETTINGS_STORAGE_KEY) {
        try {
          await resetAllSettingsSafely();
        } catch {}
        refresh();
        return;
      }
      // Never let this raw dev-delete remove the plan §1.3 excluded keys (boot
      // palette, the outbox trio, uiTesting prefs) — they are outside the
      // migration and must survive. Provider secrets live INSIDE the `settings`
      // root (handled by the reset path above), so no separate key guards them.
      if (PROTECTED_RAW_DELETE_KEYS.has(key)) {
        return;
      }
      try {
        localStorage.removeItem(key);
      } catch {}
      refresh();
    },
    [refresh],
  );

  const handleClearAll = useCallback(async () => {
    // Reset settings (plan §6-Phase5): a strip-clear of the non-sensitive
    // settings + preferences, NEVER localStorage.clear() (which would wipe the
    // boot palette, outbox, uiTesting and the legacy provider secrets).
    setConfirmClear(false);
    try {
      await resetAllSettingsSafely();
    } catch {}
    refresh();
  }, [refresh]);

  const totalSize = entries.reduce((s, e) => s + e.size, 0);
  const maxSize = entries.length > 0 ? entries[0].size : 1;

  return (
    <div>
      <SettingsSection title={t("local_storage.section_browser_cache")}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "12px 0 6px",
            gap: 12,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", minWidth: 0 }}>
            {(!isLoading || entries.length > 0) && (
              <>
                <span
                  style={{
                    fontSize: 11,
                    fontFamily: theme?.font?.fontFamily || "Jost, sans-serif",
                    fontWeight: 500,
                    padding: "1px 8px",
                    borderRadius: 999,
                    border: `1px solid ${"var(--ob-border)"}`,
                    backgroundColor: "var(--ob-overlay-hover)",
                    color: "var(--ob-text-faint)",
                    lineHeight: 1.5,
                    fontVariantNumeric: "tabular-nums",
                    whiteSpace: "nowrap",
                  }}
                >
                  {entries.length} {entries.length === 1 ? "key" : "keys"}
                </span>
                <span
                  style={{
                    fontSize: 11,
                    fontFamily: theme?.font?.fontFamily || "Jost, sans-serif",
                    fontWeight: 500,
                    padding: "1px 8px",
                    borderRadius: 999,
                    border: `1px solid ${"var(--ob-border)"}`,
                    backgroundColor: "var(--ob-overlay-hover)",
                    color: "var(--ob-text-faint)",
                    lineHeight: 1.5,
                    fontVariantNumeric: "tabular-nums",
                    whiteSpace: "nowrap",
                  }}
                >
                  {formatBytes(totalSize)} total
                </span>
              </>
            )}
            {isLoading && (
              <span
                style={{
                  fontSize: 11,
                  fontFamily: theme?.font?.fontFamily || "Jost, sans-serif",
                  fontWeight: 500,
                  padding: "1px 8px",
                  borderRadius: 999,
                  border: `1px solid ${"var(--ob-border)"}`,
                  backgroundColor: "var(--ob-overlay-hover)",
                  color: "var(--ob-text-faint)",
                  lineHeight: 1.5,
                  fontVariantNumeric: "tabular-nums",
                  whiteSpace: "nowrap",
                }}
              >
                {t("local_storage.loading")}
              </span>
            )}
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <Button
              label={t("local_storage.reload")}
              onClick={refresh}
              style={{
                fontSize: 12,
                paddingVertical: 5,
                paddingHorizontal: 10,
                borderRadius: 6,
                opacity: 0.45,
              }}
            />
            {entries.length > 0 && !confirmClear && (
              <Button
                label={t("local_storage.reset_settings_btn")}
                onClick={() => setConfirmClear(true)}
                style={{
                  fontSize: 12,
                  paddingVertical: 5,
                  paddingHorizontal: 10,
                  borderRadius: 6,
                  opacity: 0.55,
                  hoverBackgroundColor: isDark
                    ? "rgba(220,50,50,0.15)"
                    : "rgba(220,50,50,0.09)",
                }}
              />
            )}
          </div>
        </div>

        {confirmClear && (
          <div style={{ paddingBottom: 8 }}>
            <ConfirmClearAll
              isDark={isDark}
              label={t("local_storage.reset_settings_confirm")}
              onConfirm={handleClearAll}
              onCancel={() => setConfirmClear(false)}
            />
          </div>
        )}

        {isLoading && entries.length === 0 ? (
          <div
            style={{
              textAlign: "center",
              padding: "32px 0",
              fontSize: 13,
              color: "var(--ob-text-disabled)",
              fontFamily: theme?.font?.fontFamily || "inherit",
            }}
          >
            {t("local_storage.reading")}
          </div>
        ) : entries.length === 0 ? (
          <div
            style={{
              textAlign: "center",
              padding: "32px 0",
              fontSize: 13,
              color: "var(--ob-text-disabled)",
              fontFamily: theme?.font?.fontFamily || "inherit",
            }}
          >
            {t("local_storage.no_data")}
          </div>
        ) : (
          <div>
            {entries.map((entry) => (
              <StorageKeyRow
                key={entry.key}
                entry={entry}
                maxSize={maxSize}
                isDark={isDark}
                onDelete={handleDelete}
              />
            ))}
          </div>
        )}
      </SettingsSection>

      <SettingsDatabaseSection isDark={isDark} />
    </div>
  );
};

