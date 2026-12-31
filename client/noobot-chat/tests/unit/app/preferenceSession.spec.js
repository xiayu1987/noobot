/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { it, expect, vi, beforeEach } from "vitest";
import { ref, nextTick } from "vue";
import { useAppShellPreferences } from "../../../src/app/composables/useAppShellPreferences.js";
import { mergePreferences } from "@noobot/shared/chat-preferences";
import { persistPluginQuickSettings } from "../../../src/app/storage/uiPreferencesStorage.js";

const snapshot = (revision = 0, values = {}) => ({ version: 1, revision, values });
const reply = (preferences, status = 200) => ({
  ok: status === 200,
  status,
  json: async () => ({ ok: status === 200, preferences }),
});
beforeEach(() => {
  const storage = new Map([["noobot_user_id", "a"]]);
  vi.stubGlobal("localStorage", {
    getItem: (k) => storage.get(k) ?? null,
    setItem: (k, v) => storage.set(k, v),
    removeItem: (k) => storage.delete(k),
  });
});
function setup() {
  const error = vi.fn();
  const state = useAppShellPreferences(error);
  state.bindScenarioConfig(
    ref({
      default: "programming",
      definitions: { programming: { model: "original" }, text: {} },
      plugins: { workflow: { enabled: true, mode: "on" } },
    }),
  );
  return { ...state, error };
}
it("hydrates, saves only user actions, restores across an empty origin and isolates users", async () => {
  let record = snapshot();
  const send = vi.fn(async (url, options, user) => {
    expect(user).toBe("a");
    expect(url).toBe("/api/internal/preferences/chat");
    const { revision, changes } = JSON.parse(options.body);
    expect(revision).toBe(record.revision);
    record = snapshot(revision + 1, mergePreferences(record.values, changes));
    return reply(record);
  });
  const s = setup();
  await nextTick();
  s.preferences.connect("a", record, send);
  expect(send).not.toHaveBeenCalled();
  expect(s.selectedPlugins.value).toEqual(["workflow"]);
  s.onStreamOutputUpdate(false);
  s.onSelectedPluginsUpdate([]);
  s.onSelectedModelUpdate("one");
  s.onMemoryModelUpdate("memory");
  persistPluginQuickSettings("programming", { "plugin:harness:analysisTurns": 8 });
  s.onBotScenarioUpdate("text");
  s.onSelectedModelUpdate("");
  s.onSafeConfirmLevelUpdate("medium");
  await s.preferences.settled();
  expect(s.error).not.toHaveBeenCalled();
  expect(record.revision).toBe(8);
  expect(localStorage.getItem("noobot_stream_output")).toBeNull();
  const fresh = setup();
  fresh.preferences.connect("a", record, send);
  await nextTick();
  expect(fresh.streamOutput.value).toBe(false);
  expect(fresh.selectedPlugins.value).toEqual([]);
  expect(fresh.botScenario.value).toBe("text");
  expect(fresh.selectedModel.value).toBe("");
  expect(fresh.savedQuickSettings.value.programming["plugin:harness:analysisTurns"]).toBe(8);
  fresh.onBotScenarioUpdate("programming");
  await fresh.preferences.settled();
  expect(fresh.selectedModel.value).toBe("one");
  expect(fresh.memoryModel.value).toBe("memory");
  fresh.preferences.clear();
  fresh.onUserIdUpdate("b");
  fresh.preferences.connect("b", snapshot(), send);
  expect(fresh.streamOutput.value).toBe(true);
  expect(fresh.savedQuickSettings.value).toEqual({});
  expect(fresh.selectedPlugins.value).toEqual(["workflow"]);
});
it("leaves legacy data intact on failure and deletes it only after a confirmed import", async () => {
  localStorage.setItem("noobot_stream_output", "false");
  localStorage.setItem("noobot_safe_confirm", "false");
  localStorage.setItem("noobot_selected_plugins:a", "[]");
  localStorage.setItem(
    "noobot_plugin_preferences",
    JSON.stringify({
      version: 1,
      scenarios: { programming: { harness: { guidance: { analysis: { turnsThreshold: 8 } } } } },
    }),
  );
  const s = setup();
  s.preferences.connect("a", snapshot(), async () => reply(null, 500));
  await s.preferences.settled();
  expect(s.error).toHaveBeenCalledOnce();
  expect(localStorage.getItem("noobot_stream_output")).toBe("false");
  expect(s.streamOutput.value).toBe(true);
  s.preferences.clear();
  s.preferences.connect("a", snapshot(), async (_, options) =>
    reply(snapshot(1, JSON.parse(options.body).changes)),
  );
  await s.preferences.settled();
  expect(s.safeConfirm.value).toBe(true);
  expect(s.streamOutput.value).toBe(false);
  expect(s.selectedPlugins.value).toEqual([]);
  expect(localStorage.getItem("noobot_stream_output")).toBeNull();
  expect(s.savedQuickSettings.value.programming["plugin:harness:analysisTurns"]).toBe(8);
});
it("never cleans up migration data on an unrelated successful response", async () => {
  localStorage.setItem("noobot_stream_output", "false");
  const s = setup();
  s.preferences.connect("a", snapshot(), async () => reply(snapshot(1, { sanitizeOutput: false })));
  await s.preferences.settled();
  expect(localStorage.getItem("noobot_stream_output")).toBe("false");
  expect(s.error).toHaveBeenCalledWith({
    error: new Error("invalid_preferences_acknowledgement"),
    phase: "migration",
  });
  expect(s.streamOutput.value).toBe(true);
});
it("keeps the chosen model and its scenario together across a concurrent scenario switch", async () => {
  const s = setup();
  const initial = {
    botScenario: "programming",
    models: { text: { value: "other", source: "user" } },
  };
  let record = snapshot(2, { ...initial, botScenario: "text", streamOutput: false });
  const send = vi.fn(async (_, options) => {
    const { revision, changes } = JSON.parse(options.body);
    if (revision !== record.revision) return reply(record, 409);
    record = snapshot(revision + 1, mergePreferences(record.values, changes));
    return reply(record);
  });
  s.preferences.connect("a", snapshot(1, initial), send);
  s.onSelectedModelUpdate("chosen");
  expect(s.selectedModel.value).toBe("chosen");
  await s.preferences.settled();
  expect(s.selectedModel.value).toBe("chosen");
  expect(s.botScenario.value).toBe("programming");
  expect(record.values.botScenario).toBe("programming");
  expect(record.values.models.text.value).toBe("other");
  expect(s.streamOutput.value).toBe(false);
  expect(s.error).not.toHaveBeenCalled();
});
it("keeps the last rapid selection across config refresh, queued writes and reload", async () => {
  const s = setup();
  const pending = Promise.withResolvers();
  let record = snapshot();
  const send = vi.fn(async (_, options) => {
    const { changes, revision } = JSON.parse(options.body);
    if (!revision) await pending.promise;
    record = snapshot(revision + 1, mergePreferences(record.values, changes));
    return reply(record);
  });
  s.preferences.connect("a", record, send);
  s.onSelectedModelUpdate("first");
  s.onSelectedModelUpdate("last");
  s.onMemoryModelUpdate("memory");
  s.bindScenarioConfig(
    ref({ default: "text", definitions: { programming: { model: "updated" }, text: {} } }),
  );
  await nextTick();
  expect(s.selectedModel.value).toBe("last");
  pending.resolve();
  await s.preferences.settled();
  expect(s.error).not.toHaveBeenCalled();
  expect(s.selectedModel.value).toBe("last");
  const fresh = setup();
  fresh.preferences.connect("a", record, send);
  expect(fresh.selectedModel.value).toBe("last");
  expect(fresh.memoryModel.value).toBe("memory");
});
it("uses the newest reconnect snapshot even when an older write returns later", async () => {
  const s = setup();
  const pending = Promise.withResolvers();
  const send = vi.fn().mockReturnValue(pending.promise);
  s.preferences.connect("a", snapshot(), send);
  s.onStreamOutputUpdate(false);
  s.preferences.connect("a", snapshot(2, { streamOutput: true, sanitizeOutput: false }), send);
  pending.resolve(reply(snapshot(1, { streamOutput: false })));
  await s.preferences.settled();
  expect(s.streamOutput.value).toBe(true);
  expect(s.sanitizeOutput.value).toBe(false);
  expect(s.error).not.toHaveBeenCalled();
});
it("rejects an empty committed snapshot even on reconnect", () => {
  const s = setup();
  const send = vi.fn();
  s.preferences.connect("a", snapshot(1, { streamOutput: false }), send);
  expect(() => s.preferences.connect("a", snapshot(1), send)).toThrow(
    "invalid_preferences_response",
  );
  expect(s.streamOutput.value).toBe(false);
  expect(send).not.toHaveBeenCalled();
});
it("keeps local data and accepts the server snapshot on migration conflict", async () => {
  localStorage.setItem("noobot_stream_output", "true");
  const s = setup();
  const send = vi.fn().mockResolvedValue(reply(snapshot(1, { streamOutput: false }), 409));
  s.preferences.connect("a", snapshot(), send);
  await s.preferences.settled();
  expect(send).toHaveBeenCalledOnce();
  expect(s.error).toHaveBeenCalledWith({
    error: new Error("preferences_conflict"),
    phase: "migration",
  });
  expect(s.streamOutput.value).toBe(false);
  expect(localStorage.getItem("noobot_stream_output")).toBe("true");
});
it("recovers without origin storage and replays only changed slider values", async () => {
  vi.stubGlobal("localStorage", {
    getItem() {
      throw new Error("blocked");
    },
  });
  const s = setup();
  s.onUserIdUpdate("a");
  const key = "plugin:harness:analysisTurns",
    other = "plugin:harness:other";
  const saved = snapshot(2, {
    streamOutput: false,
    quickSettings: { programming: { [key]: 4, [other]: 9 } },
  });
  const send = vi
    .fn()
    .mockResolvedValueOnce(reply(saved, 409))
    .mockImplementationOnce(async (_, options) =>
      reply(snapshot(3, mergePreferences(saved.values, JSON.parse(options.body).changes))),
    );
  s.preferences.connect(
    "a",
    snapshot(1, { streamOutput: false, quickSettings: { programming: { [key]: 4, [other]: 5 } } }),
    send,
  );
  expect(s.streamOutput.value).toBe(false);
  expect(s.error).toHaveBeenCalledOnce();
  expect(s.error).toHaveBeenCalledWith({ error: new Error("blocked"), phase: "migration" });
  persistPluginQuickSettings("programming", { [key]: 8, [other]: 5 });
  await s.preferences.settled();
  expect(JSON.parse(send.mock.calls[1][1].body).changes.quickSettings.programming).toEqual({
    [key]: 8,
    [other]: 9,
  });
});
it("rebases independent changes and rolls back rejected updates", async () => {
  const s = setup();
  const send = vi
    .fn()
    .mockResolvedValueOnce(reply(snapshot(2, { sanitizeOutput: false }), 409))
    .mockResolvedValueOnce(reply(snapshot(3, { sanitizeOutput: false, streamOutput: false })))
    .mockRejectedValueOnce(new Error("offline"));
  s.preferences.connect("a", snapshot(1, { sanitizeOutput: true }), send);
  s.onStreamOutputUpdate(false);
  await s.preferences.settled();
  expect(JSON.parse(send.mock.calls[1][1].body)).toEqual({
    version: 1,
    revision: 2,
    changes: { streamOutput: false },
  });
  expect(s.sanitizeOutput.value).toBe(false);
  s.onStreamOutputUpdate(true);
  await s.preferences.settled();
  expect(s.streamOutput.value).toBe(false);
  expect(s.error).toHaveBeenCalledOnce();
});
