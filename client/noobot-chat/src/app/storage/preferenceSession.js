/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { isObjectLike, isPlainObject } from "@noobot/shared/value";
import {
  CHAT_PREFERENCES_ROUTE,
  mergePreferences,
  preferenceFlags,
  validPreferenceSnapshot,
  validPreferences,
} from "@noobot/shared/chat-preferences";
import { SECURITY_RISK_LEVELS } from "@noobot/security-assessment-protocol";
import { isPluginQuickSettingsSelection } from "@noobot/plugin-protocol";
import { selectedPluginsStorageKey } from "../state/pluginSelectionState.js";
import {
  UI_PREFERENCE_STORAGE_KEYS as keys,
  DEFAULT_SCENARIO_PREFERENCE_KEY,
  LEGACY_PLUGIN_PREFERENCE_STORAGE_KEYS,
  bindPreferenceStorage,
  readLegacyPluginPreferences,
  PLUGIN_PREFERENCES_VERSION,
} from "./uiPreferencesStorage.js";

const simple = [...preferenceFlags, "botScenario", "safeConfirmLevel"];
const validators = { levels: SECURITY_RISK_LEVELS, quickSelection: isPluginQuickSettingsSelection };
function decode(snapshot) {
  if (!validPreferenceSnapshot(snapshot, validators))
    throw new Error("invalid_preferences_response");
  return snapshot;
}

const marker = "noobot_legacy_preferences_owner";
function captureOwners(onFailure) {
  try {
    const initialOwner = localStorage.getItem(keys.userId);
    return { initialOwner, legacyOwner: localStorage.getItem(marker) ?? initialOwner };
  } catch (error) {
    onFailure({ error, phase: "migration" });
    return null;
  }
}

function readLegacyFlags(read, changes) {
  for (const name of ["streamOutput", "allowUserInteraction", "sanitizeOutput", "botScenario"]) {
    const raw = read(keys[name]);
    if (raw !== null) changes[name] = name === "botScenario" ? raw : JSON.parse(raw);
  }
}

function legacy(owner, legacyOwner) {
  const entries = new Map();
  function read(key) {
    const raw = localStorage.getItem(key);
    if (raw !== null) entries.set(key, raw);
    return raw;
  }
  const changes = {};
  const plugins = read(selectedPluginsStorageKey(owner));
  if (plugins !== null) changes.selectedPlugins = JSON.parse(plugins);
  if (legacyOwner === owner) {
    readLegacyFlags(read, changes);
    const models = read(keys.selectedModelSelectionByScenario);
    const memory = read(keys.memoryModelByScenario);
    if (models !== null) changes.models = JSON.parse(models);
    if (memory !== null) changes.memoryModels = JSON.parse(memory);
    read(keys.pluginPreferences);
    for (const key of Object.values(LEGACY_PLUGIN_PREFERENCE_STORAGE_KEYS)) read(key);
    const settings = readLegacyPluginPreferences(entries);
    if (Object.keys(settings.scenarios).length) changes.pluginOptions = settings.scenarios;
    if (settings.quickSettings) changes.quickSettings = settings.quickSettings;
  }
  return {
    changes,
    cleanup() {
      for (const [key, value] of entries)
        if (localStorage.getItem(key) === value) localStorage.removeItem(key);
    },
  };
}

function equalValue(a, b) {
  if (a === b) return true;
  if (!isObjectLike(a) || !isObjectLike(b)) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && equalValue(a[key], b[key]))
  );
}

function changedScenarios(previous = {}, next = {}) {
  return Object.fromEntries(
    Object.entries(next).filter(([key, value]) => !equalValue(previous[key], value)),
  );
}

function replay(before, after, current) {
  if (equalValue(before, after)) return current;
  if (!isPlainObject(after)) return after;
  const result = { ...current };
  for (const key of new Set([...Object.keys(before ?? {}), ...Object.keys(after)])) {
    const value = replay(before?.[key], after[key], current?.[key]);
    if (value === undefined) delete result[key];
    else result[key] = value;
  }
  return result;
}
function rebase(item, current) {
  const changes = { ...item.changes };
  for (const field of ["pluginOptions", "quickSettings"])
    if (changes[field]) {
      changes[field] = Object.fromEntries(
        Object.entries(changes[field]).map(([key, value]) => [
          key,
          replay(item.before[field]?.[key], value, current[field]?.[key]) ?? {},
        ]),
      );
    }
  return changes;
}

function decodeAcknowledgement(result, snapshot, changes) {
  const saved = decode(result.preferences);
  if (
    saved.revision !== snapshot.revision + 1 ||
    !equalValue(saved.values, mergePreferences(snapshot.values, changes))
  )
    throw new Error("invalid_preferences_acknowledgement");
  return saved;
}

function requestUpdate(session, body) {
  return session.fetch(
    `/api${CHAT_PREFERENCES_ROUTE}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body,
      keepalive: new TextEncoder().encode(body).length <= 65536,
    },
    session.owner,
  );
}

export function createPreferenceSession(hydrate, onFailure) {
  let active;
  let values = {};
  const owners = captureOwners(onFailure);
  function publish(session) {
    values = session.pending.reduce(
      (state, item) => mergePreferences(state, rebase(item, state)),
      session.snapshot.values,
    );
    hydrate(values);
  }
  async function submit(session, item) {
    const snapshot = session.snapshot;
    const { version, revision } = snapshot;
    const changes = rebase(item, snapshot.values);
    const response = await requestUpdate(session, JSON.stringify({ version, revision, changes }));
    const result = await response.json();
    if (session !== active) return false;
    if (response.status === 409) {
      const current = decode(result.preferences);
      if (result.ok !== false || current.revision <= revision)
        throw new Error("invalid_preferences_conflict");
      if (current.revision > session.snapshot.revision) session.snapshot = current;
      if (item.cleanup || item.retries++ >= 2) throw new Error("preferences_conflict");
      return true;
    }
    if (!response.ok || result.ok !== true) throw new Error("preferences_not_saved");
    const saved = decodeAcknowledgement(result, snapshot, changes);
    if (saved.revision > session.snapshot.revision) session.snapshot = saved;
    item.cleanup?.();
    return false;
  }
  async function settleItem(session, item) {
    try {
      let retry = true;
      while (session === active && retry) retry = await submit(session, item);
    } catch (error) {
      if (session === active) onFailure({ error, phase: item.cleanup ? "migration" : "save" });
    }
  }
  async function drain(session) {
    while (session === active && session.pending.length) {
      await settleItem(session, session.pending[0]);
      if (session !== active) return;
      session.pending.shift();
      publish(session);
    }
  }
  function enqueue(changes, cleanup) {
    if (!active || !validPreferences(changes, validators)) throw new Error("preferences_not_ready");
    if (!Object.keys(changes).length) return;
    active.pending.push({ changes, cleanup, retries: 0, before: values });
    values = mergePreferences(values, changes);
    if (active.pending.length === 1) active.done = drain(active);
  }
  bindPreferenceStorage({
    getItem(key) {
      if (key === keys.userId) return active ? active.owner : owners?.initialOwner;
      const name = simple.find((field) => keys[field] === key);
      if (name) return values[name] === undefined ? null : String(values[name]);
      if (key === keys.selectedModelSelectionByScenario) return JSON.stringify(values.models ?? {});
      if (key === keys.memoryModelByScenario) return JSON.stringify(values.memoryModels ?? {});
      if (key === keys.pluginPreferences)
        return JSON.stringify({
          version: PLUGIN_PREFERENCES_VERSION,
          scenarios: values.pluginOptions ?? {},
          quickSettings: values.quickSettings ?? {},
        });
      if (active && key === selectedPluginsStorageKey(active.owner) && values.selectedPlugins)
        return JSON.stringify(values.selectedPlugins);
      return null;
    },
    setItem(key, raw) {
      const name = simple.find((field) => keys[field] === key);
      if (name) return enqueue({ [name]: preferenceFlags.includes(name) ? JSON.parse(raw) : raw });
      const parsed = JSON.parse(raw);
      if (active && key === selectedPluginsStorageKey(active.owner))
        return enqueue({ selectedPlugins: parsed });
      const changes = {};
      function add(field, next) {
        const delta = changedScenarios(values[field], next);
        if (Object.keys(delta).length) changes[field] = delta;
      }
      if (key === keys.selectedModelSelectionByScenario || key === keys.memoryModelByScenario) {
        const field = key === keys.selectedModelSelectionByScenario ? "models" : "memoryModels";
        add(field, parsed);
        const scenarios = Object.keys(changes[field] ?? {});
        if (scenarios.length === 1 && scenarios[0] !== DEFAULT_SCENARIO_PREFERENCE_KEY)
          changes.botScenario = scenarios[0];
      } else if (key === keys.pluginPreferences) {
        add("pluginOptions", parsed.scenarios);
        add("quickSettings", parsed.quickSettings);
      } else throw new Error("unknown_preference");
      enqueue(changes);
    },
  });
  return {
    connect(owner, record, fetch) {
      const snapshot = decode(record);
      if (active?.owner === owner) {
        active.fetch = fetch;
        if (active.snapshot.revision >= snapshot.revision) return;
        if (active.pending.length) {
          active.snapshot = snapshot;
          return;
        }
      }
      active = { owner, fetch, snapshot, pending: [] };
      values = snapshot.values;
      if (!owners) return publish(active);
      const { legacyOwner } = owners;
      try {
        if (
          localStorage.getItem(marker) === null &&
          [
            keys.botScenario,
            keys.pluginPreferences,
            keys.streamOutput,
            keys.selectedModelSelectionByScenario,
            keys.memoryModelByScenario,
            keys.sanitizeOutput,
            keys.allowUserInteraction,
            ...Object.values(LEGACY_PLUGIN_PREFERENCE_STORAGE_KEYS),
          ].some((key) => localStorage.getItem(key) !== null)
        )
          localStorage.setItem(marker, legacyOwner ?? "");
        if (snapshot.revision === 0) {
          const { changes, cleanup } = legacy(owner, legacyOwner);
          enqueue(changes, cleanup);
        }
      } catch (error) {
        onFailure({ error, phase: "migration" });
      }
      publish(active);
    },
    clear() {
      active = undefined;
      values = {};
      hydrate(values);
    },
    settled() {
      return active?.done;
    },
  };
}
