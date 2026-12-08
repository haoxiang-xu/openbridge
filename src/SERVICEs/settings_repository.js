/* global globalThis */
// Renderer settings repository — the single mode switch between SQLite-backed
// settings (Electron, Phase 1B+) and the legacy localStorage["settings"] root
// (browser dev / Jest / degraded Electron).
//
// Plan: docs/architecture/settings-sqlite-migration-plan.md (§2 authority
// model, §4.4 repository contract, §5 legacy migration state machine,
// §7 write queue + error policy, §11 frozen Phase 1A contracts).
//
// Contract (consumed by every converted store, T2-T5):
//   readSettingsRoot()                    sync, memory snapshot — do not mutate
//   readNamespace(namespace, fallback)    sync
//   replaceNamespace(namespace, value[, options])    Promise
//   updateNamespace(namespace, updater[, options])   Promise (local
//                                                    read-modify-write)
//     options.throwSyncWriteErrors — fallback mode only: a synchronous
//     localStorage write failure is rethrown synchronously instead of
//     rejecting. Opt-in for stores whose legacy writers called setItem bare
//     (runtime.js, appearance/storage.js) so quota errors keep propagating to
//     callers exactly as before the conversion. SQL mode ignores the option
//     (mutations there are asynchronous by design).
//   deleteNamespace(namespace)            Promise
//   subscribeSettings(listener)           returns unsubscribe
//   flushSettingsWrites()                 Promise, resolves when queue drains
//   getSettingsPersistenceStatus()        { mode, degraded, pendingWrites,
//                                           lastErrorCode, warnings }
//
// Core semantics:
// - Getters are ALWAYS synchronous. SQL mode reads the in-memory snapshot;
//   fallback mode reads localStorage directly on every call (identical to the
//   pre-repository behavior, so existing store tests keep passing unchanged).
// - Mutations in SQL mode are optimistic: snapshot updates + subscriber
//   notification happen immediately, persistence goes through a single global
//   FIFO queue (same-namespace serialization for free), and a persistence
//   failure rolls the namespace back and notifies again. Failures are never
//   faked as success (§7.1).
// - The legacy migration is always the FIRST queued operation.
// - SQL mode never writes to localStorage["settings"] (§5.5 — no dual
//   writes).
// - Logs contain namespace names and error codes only — never values (§4.4).

import {
  settingsStorageBridge,
  parseSettingsStorageErrorCode,
} from "./bridges/settings_storage_bridge";

const SETTINGS_STORAGE_KEY = "settings";
export const SETTINGS_MIGRATION_MARKER_KEY = "openbridge.settings_sql_migration.v1";

const SETTINGS_MIGRATION_VERSION = 1;

// Mirrors SETTINGS_STORAGE_LIMITS in
// electron/main/services/settings_storage/service.js (§7.2). Used only for
// the boot-time pre-clean: a single illegal legacy key must be quarantined on
// this side, because the main-process import is all-or-nothing (§11.2-1).
const NAMESPACE_PATTERN = /^[a-z0-9_.-]{1,100}$/;
const NAMESPACE_VALUE_MAX_BYTES = 1024 * 1024;

// ---------------------------------------------------------------------------
// small helpers
// ---------------------------------------------------------------------------

const isPlainObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const hasOwn = (object, key) =>
  Object.prototype.hasOwnProperty.call(object, key);

const errorWithCode = (message, code) => {
  const error = new Error(`[${code}] ${message}`);
  error.code = code;
  return error;
};

const jsonClone = (value) => {
  const json = JSON.stringify(value);
  if (typeof json !== "string") {
    throw errorWithCode("value is not JSON-serializable", "invalid_value");
  }
  return JSON.parse(json);
};

const toNullProtoMap = (source) => {
  const map = Object.create(null);
  if (isPlainObject(source) || (source && typeof source === "object")) {
    for (const key of Object.keys(source)) {
      map[key] = source[key];
    }
  }
  return map;
};

const hasLocalStorage = () =>
  typeof window !== "undefined" && !!window.localStorage;

const readLocalRoot = () => {
  if (!hasLocalStorage()) return {};
  try {
    const parsed = JSON.parse(
      window.localStorage.getItem(SETTINGS_STORAGE_KEY) || "{}",
    );
    return isPlainObject(parsed) ? parsed : {};
  } catch (_error) {
    return {};
  }
};

// ---------------------------------------------------------------------------
// canonical serialization + digest
// ---------------------------------------------------------------------------
// canonicalize() is a line-for-line mirror of the main-process implementation
// in electron/main/services/settings_storage/service.js — both sides MUST
// produce identical bytes for identical payloads (cross-implementation test
// in settings_repository.test.js keeps them locked together).

const canonicalize = (value) => {
  if (Array.isArray(value)) {
    return `[${value
      .map((item) => canonicalize(item === undefined ? null : item))
      .join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    const keys = Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort();
    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${canonicalize(value[key])}`)
      .join(",")}}`;
  }
  const json = JSON.stringify(value);
  return json === undefined ? "null" : json;
};

// Manual UTF-8 encoder: jest-environment-jsdom lacks TextEncoder, and the
// canonical string never contains lone surrogates (JSON.stringify escapes
// them since ES2019), so this matches Node's Buffer utf8 byte-for-byte.
const utf8Bytes = (str) => {
  const bytes = [];
  for (let i = 0; i < str.length; i += 1) {
    const code = str.codePointAt(i);
    if (code > 0xffff) i += 1;
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 63));
    } else if (code < 0x10000) {
      bytes.push(
        0xe0 | (code >> 12),
        0x80 | ((code >> 6) & 63),
        0x80 | (code & 63),
      );
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 63),
        0x80 | ((code >> 6) & 63),
        0x80 | (code & 63),
      );
    }
  }
  return new Uint8Array(bytes);
};

const utf8ByteLength = (str) => utf8Bytes(str).length;

const resolveSubtleCrypto = () => {
  if (
    typeof globalThis !== "undefined" &&
    globalThis.crypto &&
    globalThis.crypto.subtle
  ) {
    return globalThis.crypto.subtle;
  }
  if (typeof window !== "undefined" && window.crypto && window.crypto.subtle) {
    return window.crypto.subtle;
  }
  return null;
};

// sha256 hex over the canonical payload (minus any claimed digest field) —
// the renderer twin of computeLegacyMigrationDigest() in the main service.
// Returns null when WebCrypto is unavailable; the payload is then sent
// without a digest and the main process recomputes it (claimed digests are
// verified, never trusted, so omission is safe).
export const computeSettingsMigrationDigest = async (payload) => {
  const subtle = resolveSubtleCrypto();
  if (!subtle) return null;
  const { digest: _claimed, ...digestInput } = isPlainObject(payload)
    ? payload
    : {};
  // JSON round-trip first, mirroring the main process's migrateLegacy()
  // normalization (Dates → ISO strings etc.) before canonicalizing.
  const normalized = JSON.parse(JSON.stringify(digestInput));
  const canonical = canonicalize(normalized);
  const buffer = await subtle.digest("SHA-256", utf8Bytes(canonical));
  return Array.from(new Uint8Array(buffer))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
};

// ---------------------------------------------------------------------------
// repository state
// ---------------------------------------------------------------------------

const listeners = new Set();
let state = null;
let settingsQuitBarrierActive = false;

const createInitialState = () => ({
  mode: "localStorage", // "sql" | "localStorage"
  degraded: false,
  lastErrorCode: null,
  warnings: [], // { code, key?, errorCode? } — names/codes only, never values
  snapshot: null, // null-prototype namespace map (SQL mode only)
  // Last values acknowledged by SQL. Kept separate from the optimistic
  // snapshot so a failed mutation can be rolled back even when later
  // read-modify-write calls were composed on top of it.
  confirmedSnapshot: null,
  revisions: Object.create(null),
  latestMutationIds: Object.create(null),
  nextMutationId: 0,
  pendingWrites: 0,
  queueTail: Promise.resolve(),
});

const notify = (namespace) => {
  listeners.forEach((listener) => {
    try {
      listener({ namespace });
    } catch (_error) {
      // listeners must not block the repository
    }
  });
};

const notifyMany = (namespaces) => {
  const seen = new Set();
  namespaces.forEach((namespace) => {
    if (seen.has(namespace)) return;
    seen.add(namespace);
    notify(namespace);
  });
};

// Single global FIFO write queue (§7.1). The returned promise carries the
// operation's real outcome to the caller; an internal no-op catch keeps
// ignored fire-and-forget rejections from surfacing as unhandled.
const enqueue = (s, op) => {
  s.pendingWrites += 1;
  const opPromise = s.queueTail.then(() => op());
  s.queueTail = opPromise.then(
    () => {
      s.pendingWrites -= 1;
    },
    () => {
      s.pendingWrites -= 1;
    },
  );
  opPromise.catch(() => {});
  return opPromise;
};

const degradeToFallback = (s, errorCode) => {
  const oldKeys = s.snapshot ? Object.keys(s.snapshot) : [];
  s.mode = "localStorage";
  s.degraded = true;
  if (errorCode) s.lastErrorCode = errorCode;
  s.snapshot = null;
  s.confirmedSnapshot = null;
  s.revisions = Object.create(null);
  s.latestMutationIds = Object.create(null);
  notifyMany([...oldKeys, ...Object.keys(readLocalRoot())]);
};

// ---------------------------------------------------------------------------
// legacy pre-clean + migration (§5, §11.2-1, §11.5)
// ---------------------------------------------------------------------------

// The main-process import is all-or-nothing: one illegal top-level key (bad
// characters, "__proto__", oversize value) would permanently fail migration.
// Quarantine such keys on this side — they stay in localStorage, are recorded
// as warnings (key names only), and never enter the payload or the snapshot.
const readAndPrecleanLegacyRoot = (warnings) => {
  let raw = null;
  if (hasLocalStorage()) {
    try {
      raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    } catch (_error) {
      raw = null;
    }
  }
  let root = {};
  if (raw != null && raw !== "") {
    try {
      const parsed = JSON.parse(raw);
      if (isPlainObject(parsed)) {
        root = parsed;
      } else {
        warnings.push({ code: "legacy_root_invalid" });
      }
    } catch (_error) {
      warnings.push({ code: "legacy_root_corrupt" });
    }
  }
  const clean = Object.create(null);
  for (const key of Object.keys(root)) {
    if (key === "__proto__" || !NAMESPACE_PATTERN.test(key)) {
      warnings.push({ code: "legacy_key_quarantined", key });
      continue;
    }
    let value = root[key];
    let json;
    try {
      json = JSON.stringify(value);
    } catch (_error) {
      warnings.push({ code: "legacy_value_unserializable", key });
      continue;
    }
    if (typeof json !== "string") {
      warnings.push({ code: "legacy_value_unserializable", key });
      continue;
    }
    if (utf8ByteLength(json) > NAMESPACE_VALUE_MAX_BYTES) {
      warnings.push({ code: "legacy_value_too_large", key });
      continue;
    }
    clean[key] = value;
  }
  return clean;
};

const writeMigrationMarker = (digest, completedAt) => {
  if (!hasLocalStorage()) return;
  try {
    window.localStorage.setItem(
      SETTINGS_MIGRATION_MARKER_KEY,
      JSON.stringify({
        digest: digest || null,
        completedAt: completedAt || Date.now(),
      }),
    );
  } catch (_error) {
    // marker is best-effort; migration state in SQL meta stays authoritative
  }
};

const rebuildSnapshotFromBootstrap = (s) => {
  const snapshot = settingsStorageBridge.bootstrap();
  if (!snapshot || snapshot.available === false || snapshot.degraded === true) {
    degradeToFallback(s, "settings_storage_unavailable");
    return;
  }
  const oldKeys = s.snapshot ? Object.keys(s.snapshot) : [];
  s.snapshot = toNullProtoMap(snapshot.namespaces || {});
  s.confirmedSnapshot = toNullProtoMap(snapshot.namespaces || {});
  s.revisions = toNullProtoMap(snapshot.revisions || {});
  notifyMany([...oldKeys, ...Object.keys(s.snapshot)]);
};

const runLegacyMigration = async (s, capturedSettingsRoot) => {
  if (state !== s) return; // repository was reset (tests)
  // Captured during init, before same-turn optimistic mutations can touch the
  // snapshot. Those writes stay later FIFO operations and cannot hitchhike
  // into the all-or-nothing migration transaction.
  const settingsRoot = capturedSettingsRoot;
  // Phase 1B payload (§5.2): settingsRoot + reserved empty standalone region.
  const payloadBase = {
    migrationVersion: SETTINGS_MIGRATION_VERSION,
    settingsRoot,
    standalone: {},
  };
  let digest = null;
  try {
    digest = await computeSettingsMigrationDigest(payloadBase);
  } catch (_error) {
    digest = null;
  }
  const payload = digest ? { ...payloadBase, digest } : payloadBase;
  try {
    const result = await settingsStorageBridge.migrateLegacy(payload);
    if (state !== s) return;
    const status = result ? result.status : undefined;
    if (status === "complete" || status === "already-complete") {
      writeMigrationMarker(
        result.digest || digest,
        result.migratedAt || Date.now(),
      );
    } else if (status === "refused-stale-digest") {
      // SQL already holds newer authoritative data — do NOT write the marker;
      // rebuild the snapshot from SQL and notify subscribers (§11.5).
      s.warnings.push({ code: "migration_refused_stale_digest" });
      console.warn(
        "[settings-repository] legacy migration refused (stale digest); " +
          "rebuilding snapshot from SQL",
      );
      rebuildSnapshotFromBootstrap(s);
    } else {
      // An unrecognized resolution leaves the migration outcome unknown —
      // treat it exactly like a rejection: staying in SQL mode would let
      // later mutations persist rows while migration meta says not_started,
      // leaving an ambiguous mixture of partial SQL and legacy authority.
      s.warnings.push({ code: "migration_unknown_status" });
      console.warn(
        "[settings-repository] legacy migration returned an unknown status; " +
          "degrading to localStorage fallback",
      );
      degradeToFallback(s, "migration_unknown_status");
    }
  } catch (error) {
    if (state !== s) return;
    const code = parseSettingsStorageErrorCode(error) || "settings_storage_error";
    // Any migration failure leaves localStorage authoritative (retry next
    // boot). Persisting later mutations to SQL before a completed migration
    // would create mixed authority, so the whole session degrades to the
    // localStorage backend.
    s.warnings.push({ code: "migration_failed", errorCode: code });
    console.warn("[settings-repository] legacy migration failed:", code);
    degradeToFallback(s, code);
  }
};

// ---------------------------------------------------------------------------
// lazy init (no import side effects)
// ---------------------------------------------------------------------------

const ensureInit = () => {
  if (state) return state;
  const s = createInitialState();
  state = s;
  if (!settingsStorageBridge.isAvailable()) {
    // Browser dev / Jest: plain localStorage fallback, not degraded.
    return s;
  }
  const snapshot = settingsStorageBridge.bootstrap();
  if (!snapshot || snapshot.available === false || snapshot.degraded === true) {
    s.degraded = true;
    s.lastErrorCode = "settings_storage_unavailable";
    console.warn(
      "[settings-repository] settings storage unavailable at bootstrap; " +
        "using localStorage fallback",
    );
    return s;
  }
  s.mode = "sql";
  // isPlainObject accepts null-prototype maps (it only rejects null/arrays).
  const namespaces = isPlainObject(snapshot.namespaces)
    ? snapshot.namespaces
    : {};
  const migrationComplete =
    !!snapshot.migration && snapshot.migration.state === "complete";
  if (migrationComplete) {
    // SQL is authoritative — legacy localStorage values are ignored.
    s.snapshot = toNullProtoMap(namespaces);
    s.confirmedSnapshot = toNullProtoMap(namespaces);
    s.revisions = toNullProtoMap(snapshot.revisions || {});
    return s;
  }
  // An incomplete migration never makes SQL authoritative merely because one
  // or more partial/pilot rows exist. Preserve SQL-only rows, but let the
  // still-authoritative legacy root win overlaps and import the complete union
  // in one transaction. This prevents a lone partial row from silently hiding
  // every untouched legacy namespace.
  const merged = toNullProtoMap(namespaces);
  const legacy = readAndPrecleanLegacyRoot(s.warnings);
  for (const namespace of Object.keys(legacy)) {
    merged[namespace] = legacy[namespace];
  }
  s.snapshot = merged;
  s.confirmedSnapshot = toNullProtoMap(merged);
  s.revisions = toNullProtoMap(snapshot.revisions || {});
  const capturedSettingsRoot = {};
  for (const namespace of Object.keys(merged)) {
    capturedSettingsRoot[namespace] = jsonClone(merged[namespace]);
  }
  enqueue(s, () => runLegacyMigration(s, capturedSettingsRoot));
  return s;
};

// ---------------------------------------------------------------------------
// fallback (localStorage) write path — synchronous, legacy-identical
// ---------------------------------------------------------------------------

const writeLocalRoot = (root) => {
  window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(root));
};

const fallbackSetNamespace = (s, namespace, value) => {
  if (!hasLocalStorage()) {
    throw errorWithCode(
      `namespace "${namespace}": localStorage is unavailable`,
      "localstorage_unavailable",
    );
  }
  const root = readLocalRoot();
  root[namespace] = value;
  try {
    writeLocalRoot(root);
  } catch (_error) {
    s.lastErrorCode = "localstorage_write_failed";
    throw errorWithCode(
      `namespace "${namespace}": localStorage write failed`,
      "localstorage_write_failed",
    );
  }
  notify(namespace);
  return { ok: true, namespace };
};

const fallbackDeleteNamespace = (s, namespace) => {
  if (!hasLocalStorage()) {
    throw errorWithCode(
      `namespace "${namespace}": localStorage is unavailable`,
      "localstorage_unavailable",
    );
  }
  const root = readLocalRoot();
  const existed = hasOwn(root, namespace);
  delete root[namespace];
  try {
    writeLocalRoot(root);
  } catch (_error) {
    s.lastErrorCode = "localstorage_write_failed";
    throw errorWithCode(
      `namespace "${namespace}": localStorage write failed`,
      "localstorage_write_failed",
    );
  }
  notify(namespace);
  return { ok: true, namespace, deleted: existed };
};

// ---------------------------------------------------------------------------
// SQL optimistic mutation helpers
// ---------------------------------------------------------------------------

const prepareSqlNamespaceValue = (_namespace, value) => jsonClone(value);

const namespaceStatesEqual = (
  leftPresent,
  leftValue,
  rightPresent,
  rightValue,
) =>
  leftPresent === rightPresent &&
  (!leftPresent || canonicalize(leftValue) === canonicalize(rightValue));

const restoreConfirmedNamespace = (s, namespace) => {
  const confirmedPresent = hasOwn(s.confirmedSnapshot, namespace);
  const currentPresent = hasOwn(s.snapshot, namespace);
  const currentValue = s.snapshot[namespace];
  const confirmedValue = s.confirmedSnapshot[namespace];
  if (
    namespaceStatesEqual(
      currentPresent,
      currentValue,
      confirmedPresent,
      confirmedValue,
    )
  ) {
    return;
  }
  if (confirmedPresent) {
    s.snapshot[namespace] = confirmedValue;
  } else {
    delete s.snapshot[namespace];
  }
  notify(namespace);
};

const enqueueSqlNamespaceMutation = (
  s,
  namespace,
  optimisticWritten,
  resolvePersistedWritten,
) => {
  const mutationId = ++s.nextMutationId;
  s.latestMutationIds[namespace] = mutationId;
  s.snapshot[namespace] = optimisticWritten;
  notify(namespace);

  return enqueue(s, async () => {
    if (state !== s) return { ok: false, namespace };
    if (s.mode !== "sql") {
      // Degraded after this mutation was queued (failed migration):
      // honor the optimistic value against authoritative localStorage.
      return fallbackSetNamespace(s, namespace, optimisticWritten);
    }

    let persistedWritten = optimisticWritten;
    try {
      if (typeof resolvePersistedWritten === "function") {
        persistedWritten = resolvePersistedWritten();
      }
      const ack = await settingsStorageBridge.setNamespace(
        namespace,
        persistedWritten,
      );
      if (state === s) {
        s.confirmedSnapshot[namespace] = persistedWritten;
        if (ack && typeof ack.revision === "number") {
          s.revisions[namespace] = ack.revision;
        }
        // A migration re-read or a failed predecessor may have changed the
        // value underneath this operation. If this is still the latest local
        // intent, expose the exact rebased value that SQL acknowledged.
        if (s.latestMutationIds[namespace] === mutationId) {
          const currentPresent = hasOwn(s.snapshot, namespace);
          if (
            !namespaceStatesEqual(
              currentPresent,
              s.snapshot[namespace],
              true,
              persistedWritten,
            )
          ) {
            s.snapshot[namespace] = persistedWritten;
            notify(namespace);
          }
        }
      }
      return ack;
    } catch (error) {
      if (state === s) {
        const code =
          parseSettingsStorageErrorCode(error) || "settings_storage_error";
        s.lastErrorCode = code;
        console.warn(
          "[settings-repository] persist failed:",
          namespace,
          code,
        );
        // Only the latest mutation may change the visible snapshot. When this
        // operation was superseded, its successor will either establish a new
        // confirmed value or roll the whole optimistic chain back.
        if (s.latestMutationIds[namespace] === mutationId) {
          restoreConfirmedNamespace(s, namespace);
        }
      }
      throw error;
    }
  });
};

// ---------------------------------------------------------------------------
// public API
// ---------------------------------------------------------------------------

const createSettingsQuitBlockedPersistence = () => {
  const error = errorWithCode(
    "settings write blocked while quit is being prepared",
    "settings_quit_in_progress",
  );
  const persistence = Promise.reject(error);
  // Most legacy callers intentionally fire-and-forget repository writes.
  persistence.catch(() => {});
  return persistence;
};

export const readSettingsRoot = () => {
  const s = ensureInit();
  if (s.mode === "sql") {
    // Shallow copy so callers can't add/remove namespaces on the snapshot;
    // namespace values are shared references — do not mutate them.
    return { ...s.snapshot };
  }
  return readLocalRoot();
};

export const readNamespace = (namespace, fallback) => {
  const s = ensureInit();
  if (s.mode === "sql") {
    return hasOwn(s.snapshot, namespace) ? s.snapshot[namespace] : fallback;
  }
  const root = readLocalRoot();
  return hasOwn(root, namespace) ? root[namespace] : fallback;
};

export const replaceNamespace = (namespace, value, options) => {
  if (settingsQuitBarrierActive) {
    return createSettingsQuitBlockedPersistence();
  }
  const s = ensureInit();
  if (typeof namespace !== "string" || namespace.length === 0) {
    return Promise.reject(
      errorWithCode("namespace must be a non-empty string", "invalid_namespace"),
    );
  }
  if (namespace === "__proto__") {
    return Promise.reject(
      errorWithCode('"__proto__" is not a legal namespace', "invalid_namespace"),
    );
  }
  let cloned;
  try {
    cloned = jsonClone(value);
  } catch (error) {
    return Promise.reject(error);
  }
  if (s.mode === "localStorage") {
    try {
      return Promise.resolve(fallbackSetNamespace(s, namespace, cloned));
    } catch (error) {
      if (
        options &&
        options.throwSyncWriteErrors &&
        error &&
        error.code === "localstorage_write_failed"
      ) {
        // Legacy-parity opt-in: the pre-repository writers of these stores
        // called localStorage.setItem bare, so quota errors propagated
        // synchronously to the caller. lastErrorCode is already recorded.
        throw error;
      }
      return Promise.reject(error);
    }
  }

  return enqueueSqlNamespaceMutation(s, namespace, cloned);
};

export const updateNamespace = (namespace, updater, options) => {
  if (settingsQuitBarrierActive) {
    return createSettingsQuitBlockedPersistence();
  }
  const s = ensureInit();
  if (
    typeof namespace !== "string" ||
    namespace.length === 0 ||
    namespace === "__proto__"
  ) {
    return Promise.reject(
      errorWithCode(
        "namespace must be a legal non-empty string",
        "invalid_namespace",
      ),
    );
  }
  if (typeof updater !== "function") {
    return Promise.reject(
      errorWithCode("updater must be a function", "invalid_updater"),
    );
  }
  const basePresent =
    s.mode === "sql" && !!s.snapshot && hasOwn(s.snapshot, namespace);
  let baseAtCall;
  let next;
  try {
    const current = readNamespace(namespace, undefined);
    const base = current === undefined ? undefined : jsonClone(current);
    baseAtCall = base === undefined ? undefined : jsonClone(base);
    next = updater(base);
  } catch (error) {
    return Promise.reject(error);
  }
  if (s.mode !== "sql") {
    return replaceNamespace(namespace, next, options);
  }

  let optimisticWritten;
  try {
    optimisticWritten = prepareSqlNamespaceValue(namespace, next);
  } catch (error) {
    return Promise.reject(error);
  }

  // If a queued predecessor fails, the updater's original base included a
  // value SQL never accepted. Re-run the updater against the last confirmed
  // base just before its own IPC; pure read-modify-write updaters then cannot
  // accidentally carry rejected fields into a later successful write.
  const resolvePersistedWritten = () => {
    const confirmedPresent = hasOwn(s.confirmedSnapshot, namespace);
    const confirmedValue = s.confirmedSnapshot[namespace];
    if (
      namespaceStatesEqual(
        basePresent,
        baseAtCall,
        confirmedPresent,
        confirmedValue,
      )
    ) {
      return optimisticWritten;
    }
    const confirmedBase = confirmedPresent
      ? jsonClone(confirmedValue)
      : undefined;
    return prepareSqlNamespaceValue(namespace, updater(confirmedBase));
  };

  return enqueueSqlNamespaceMutation(
    s,
    namespace,
    optimisticWritten,
    resolvePersistedWritten,
  );
};

export const deleteNamespace = (namespace) => {
  if (settingsQuitBarrierActive) {
    return createSettingsQuitBlockedPersistence();
  }
  const s = ensureInit();
  if (typeof namespace !== "string" || namespace.length === 0) {
    return Promise.reject(
      errorWithCode("namespace must be a non-empty string", "invalid_namespace"),
    );
  }
  if (namespace === "__proto__") {
    return Promise.reject(
      errorWithCode('"__proto__" is not a legal namespace', "invalid_namespace"),
    );
  }

  if (s.mode === "localStorage") {
    try {
      return Promise.resolve(fallbackDeleteNamespace(s, namespace));
    } catch (error) {
      return Promise.reject(error);
    }
  }

  const mutationId = ++s.nextMutationId;
  s.latestMutationIds[namespace] = mutationId;
  const hadPrev = hasOwn(s.snapshot, namespace);
  if (hadPrev) {
    delete s.snapshot[namespace];
    notify(namespace);
  }

  return enqueue(s, async () => {
    if (state !== s) return { ok: false, namespace };
    if (s.mode !== "sql") {
      return fallbackDeleteNamespace(s, namespace);
    }
    try {
      const ack = await settingsStorageBridge.deleteNamespace(namespace);
      if (state === s) {
        delete s.confirmedSnapshot[namespace];
        delete s.revisions[namespace];
        if (
          s.latestMutationIds[namespace] === mutationId &&
          hasOwn(s.snapshot, namespace)
        ) {
          delete s.snapshot[namespace];
          notify(namespace);
        }
      }
      return ack;
    } catch (error) {
      if (state === s) {
        const code =
          parseSettingsStorageErrorCode(error) || "settings_storage_error";
        s.lastErrorCode = code;
        console.warn("[settings-repository] delete failed:", namespace, code);
        if (s.latestMutationIds[namespace] === mutationId) {
          restoreConfirmedNamespace(s, namespace);
        }
      }
      throw error;
    }
  });
};

const clearLegacySettingsRoot = () => {
  if (!hasLocalStorage()) return;
  try {
    window.localStorage.removeItem(SETTINGS_STORAGE_KEY);
  } catch (_error) {
    // best-effort: a failure here must not abort the reset (SQL is already
    // the authority in SQL mode; the fallback path degrades gracefully)
  }
};

// Reset every setting to its default. In SQL mode this runs the main-process
// reset transaction THROUGH the FIFO write queue, clears the legacy
// localStorage root, then empties the in-memory snapshot and notifies
// subscribers so every store reads back its defaults. In fallback mode
// (browser / Jest / degraded) it is the localStorage clear alone.
export const resetSettings = async ({ beforeReset } = {}) => {
  if (settingsQuitBarrierActive) {
    throw errorWithCode(
      "settings reset blocked while quit is being prepared",
      "settings_quit_in_progress",
    );
  }
  if (beforeReset !== undefined && typeof beforeReset !== "function") {
    throw errorWithCode(
      "beforeReset must be a function",
      "invalid_reset_preparation",
    );
  }
  const s = ensureInit();
  // Admit the complete reset into the repository FIFO before any asynchronous
  // sidecar-disable or structured-store drain work begins. A quit barrier that
  // arrives after resetSettings() returns therefore waits for the already
  // accepted reset instead of destroying the renderer halfway through it.
  return enqueue(s, async () => {
    if (beforeReset) {
      await beforeReset();
    }
    if (state !== s) return { ok: false };
    if (s.mode !== "sql") {
      // Fallback mode, or a queued SQL migration that degraded before this
      // reset reached the head of the FIFO: strip the authoritative legacy
      // settings only after the preparation step has completed.
      const oldKeys = Object.keys(readLocalRoot());
      clearLegacySettingsRoot();
      notifyMany(oldKeys);
      return { ok: true, mode: "localStorage" };
    }
    // If the SQL reset rejects, propagate and leave localStorage untouched so
    // the reset is all-or-nothing from the user's perspective.
    const result = await settingsStorageBridge.resetSettings();
    if (state !== s) return { ok: false };
    clearLegacySettingsRoot();
    const oldKeys = s.snapshot ? Object.keys(s.snapshot) : [];
    s.snapshot = Object.create(null);
    s.confirmedSnapshot = Object.create(null);
    s.revisions = Object.create(null);
    s.latestMutationIds = Object.create(null);
    notifyMany(oldKeys);
    return { ok: true, mode: "sql", result };
  });
};

export const subscribeSettings = (listener) => {
  if (typeof listener !== "function") {
    return () => {};
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const flushSettingsWrites = async () => {
  const s = ensureInit();
  let tail;
  do {
    tail = s.queueTail;
    await tail;
  } while (state === s && tail !== s.queueTail);
};

/**
 * Close admission synchronously, then wait for the repository FIFO as it
 * existed before the barrier. Never initializes an unused repository.
 */
export const beginSettingsQuitDrain = async () => {
  settingsQuitBarrierActive = true;
  const s = state;
  if (!s) return;
  let tail;
  do {
    tail = s.queueTail;
    await tail;
  } while (state === s && tail !== s.queueTail);
};

export const endSettingsQuitDrain = () => {
  settingsQuitBarrierActive = false;
};

export const getSettingsPersistenceStatus = () => {
  const s = ensureInit();
  return {
    mode: s.mode,
    degraded: s.degraded,
    pendingWrites: s.pendingWrites,
    lastErrorCode: s.lastErrorCode,
    warnings: s.warnings.map((warning) => ({ ...warning })),
  };
};

// Test-only: drop all repository state so the next call re-runs init.
export const resetSettingsRepositoryForTests = () => {
  state = null;
  settingsQuitBarrierActive = false;
  listeners.clear();
};

// —— Quit-time best-effort flush (plan §7.1: "App quit 前尽力
// flushSettingsWrites()") ——————————————————————————————————————————————
// In SQL mode every converted store commits fire-and-forget, so a mutation
// immediately followed by app quit could sit in the FIFO queue with its IPC
// invoke never dispatched. Mirrors the chat_storage_store.js beforeunload/
// pagehide wiring: kick the queue so any continuation whose predecessor has
// already settled gets its invoke onto the wire before the renderer dies.
// Known limit (recorded in the Phase 1B report): beforeunload cannot await —
// an op queued behind a still-in-flight async predecessor (e.g. the first-boot
// migration awaiting crypto.subtle/IPC) may still be lost; a hard guarantee
// needs a main-side drain, which would touch the frozen Phase 1A surface.
// Guards: never *initialize* the repository at teardown (that would run a
// sendSync bootstrap during quit), and no-op when the queue is empty.
const flushSettingsWritesOnUnload = () => {
  if (state === null || state.pendingWrites === 0) return;
  flushSettingsWrites().catch(() => {});
};

if (
  typeof window !== "undefined" &&
  typeof window.addEventListener === "function"
) {
  window.addEventListener("beforeunload", flushSettingsWritesOnUnload);
  window.addEventListener("pagehide", flushSettingsWritesOnUnload);
}
