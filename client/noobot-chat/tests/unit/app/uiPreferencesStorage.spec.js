/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  UI_PREFERENCE_STORAGE_KEYS,
  PLUGIN_PREFERENCES_VERSION,
  applyPluginPreferenceDefaults,
  loadPluginPreferences,
  readLegacyPluginPreferences,
  loadUiPreferences,
  persistBotScenarioPreference,
  persistPluginModelConfigPreferenceByScenario,
  persistSelectedModelPreference,
  persistMemoryModelPreference,
  normalizeAvailableBotScenarios,
  normalizePluginModelConfig,
  readPluginModelConfigPreference,
  readSelectedModelPreference,
  readStorageValue,
  resolveBotScenarioWithConfig,
  syncBotScenarioWithConfig,
  updateAllowUserInteractionPreference,
  updateBotScenarioPreference,
  updateSafeConfirmPreference,
  updateSanitizeOutputPreference,
  updatePluginModelConfigPreference,
  updateStreamOutputPreference,
  bindPreferenceStorage,
  writeStorageValue,
} from "../../../src/app/storage/uiPreferencesStorage.js";

describe("ui preferences storage", () => {
  const storage = new Map();

  beforeEach(() => {
    storage.clear();
    vi.stubGlobal("localStorage", {
      getItem: vi.fn((key) => (storage.has(key) ? storage.get(key) : null)),
      setItem: vi.fn((key, value) => storage.set(key, String(value))),
      removeItem: vi.fn((key) => storage.delete(key)),
    });
    bindPreferenceStorage(localStorage);
  });

  it("loads defaults and stored primitive preferences", () => {
    expect(loadUiPreferences()).toEqual({
      userId: "user-001",
      allowUserInteraction: true,
      safeConfirm: true,
      safeConfirmLevel: "low",
      sanitizeOutput: true,
      streamOutput: true,
      botScenario: "",
      selectedModel: "",
      selectedModelByScenario: {},
      memoryModel: "",
      pluginModelConfig: {},
    });

    storage.set(UI_PREFERENCE_STORAGE_KEYS.userId, "admin");
    storage.set(UI_PREFERENCE_STORAGE_KEYS.allowUserInteraction, "false");
    storage.set(UI_PREFERENCE_STORAGE_KEYS.safeConfirm, "false");
    storage.set(UI_PREFERENCE_STORAGE_KEYS.sanitizeOutput, "false");
    storage.set(UI_PREFERENCE_STORAGE_KEYS.streamOutput, "false");
    storage.set(UI_PREFERENCE_STORAGE_KEYS.botScenario, " workflow ");

    expect(loadUiPreferences()).toEqual({
      userId: "admin",
      allowUserInteraction: false,
      safeConfirm: false,
      safeConfirmLevel: "low",
      sanitizeOutput: false,
      streamOutput: false,
      botScenario: "workflow",
      selectedModel: "",
      selectedModelByScenario: {},
      memoryModel: "",
      pluginModelConfig: {},
    });
  });

  it("deep merges manifest preference defaults under stored values", () => {
    const defaults = {
      harness: {
        capabilityProfile: {
          planning: { enabled: false },
          acceptance: { enabled: false },
        },
      },
    };
    expect(applyPluginPreferenceDefaults({}, defaults)).toEqual(defaults);
    expect(
      applyPluginPreferenceDefaults(
        {
          harness: {
            stepModels: { planning: "plan-a" },
            capabilityProfile: { planning: { enabled: true } },
          },
          workflow: { semanticModel: "wf" },
        },
        defaults,
      ),
    ).toEqual({
      harness: {
        stepModels: { planning: "plan-a" },
        capabilityProfile: {
          planning: { enabled: true },
          acceptance: { enabled: false },
        },
      },
      workflow: { semanticModel: "wf" },
    });
    expect(applyPluginPreferenceDefaults({ workflow: { semanticModel: "wf" } }, {})).toEqual({
      workflow: { semanticModel: "wf" },
    });
  });

  it("preserves numeric plugin configuration values", () => {
    expect(
      normalizePluginModelConfig({
        harness: {
          guidance: { summary: { turnsThreshold: 1 } },
          thresholds: [1, 2],
        },
      }),
    ).toEqual({
      harness: {
        guidance: { summary: { turnsThreshold: 1 } },
        thresholds: [1, 2],
      },
    });
  });

  it("applies the same retention rules to nested array items and object fields", () => {
    expect(
      normalizePluginModelConfig({
        " config ": {
          dropped: [null, " ", Infinity, {}, []],
          items: [false, 0, " option ", { kept: false, dropped: " " }, [[], 0]],
          " key ": "first",
          key: "last",
        },
      }),
    ).toEqual({ config: { items: [false, 0, "option", { kept: false }, [0]], key: "last" } });
  });

  it("does not treat unreadable plugin preferences as missing", () => {
    vi.stubGlobal("localStorage", {
      getItem: vi.fn(() => {
        throw new Error("read failed");
      }),
      setItem: vi.fn(() => {
        throw new Error("write failed");
      }),
    });

    bindPreferenceStorage(localStorage);
    expect(() => readStorageValue("x", "fallback")).toThrow("read failed");
    expect(() => writeStorageValue("x", "value")).toThrow("write failed");
    expect(() => loadUiPreferences()).toThrow("read failed");
    expect(localStorage.setItem).toHaveBeenCalledTimes(1);
  });

  it("normalizes available bot scenarios from config definitions", () => {
    expect(
      normalizeAvailableBotScenarios({
        workflow: { name: " Workflow ", description: " Run workflow " },
        " ": { name: "ignored" },
      }),
    ).toEqual([
      {
        key: "workflow",
        label: "Workflow",
        description: "Run workflow",
        model: "",
      },
    ]);
    expect(normalizeAvailableBotScenarios(null)).toEqual([]);
  });

  it("resolves bot scenario with saved, current, default, and empty-config branches", () => {
    const availableBotScenarios = [{ key: "workflow" }, { key: "harness" }];

    expect(
      resolveBotScenarioWithConfig({
        configuredDefaultScenario: "workflow",
        currentScenario: "harness",
        savedScenario: " workflow ",
        availableBotScenarios,
      }),
    ).toEqual({ value: "workflow", persist: false });

    expect(
      resolveBotScenarioWithConfig({
        configuredDefaultScenario: "workflow",
        currentScenario: "harness",
        savedScenario: "missing",
        availableBotScenarios,
      }),
    ).toEqual({ value: "harness", persist: false });

    expect(
      resolveBotScenarioWithConfig({
        configuredDefaultScenario: "workflow",
        currentScenario: "missing",
        savedScenario: "",
        availableBotScenarios,
      }),
    ).toEqual({ value: "workflow", persist: true });

    expect(
      resolveBotScenarioWithConfig({
        configuredDefaultScenario: "default-only",
        currentScenario: "",
        savedScenario: "saved-only",
        availableBotScenarios: [],
      }),
    ).toEqual({ value: "saved-only", persist: false });
  });

  it("syncs bot scenario refs without persisting fallback selections", () => {
    const preferenceRef = { value: "missing" };

    syncBotScenarioWithConfig({
      configuredDefaultScenario: "workflow",
      availableBotScenarios: [{ key: "workflow" }],
      preferenceRef,
    });

    expect(preferenceRef.value).toBe("workflow");
    expect(localStorage.getItem(UI_PREFERENCE_STORAGE_KEYS.botScenario)).toBeNull();
  });

  it("does not publish a preference when storage rejects the write", () => {
    const preferenceRef = { value: true };
    localStorage.setItem.mockImplementationOnce(() => {
      throw new Error("storage blocked");
    });
    expect(() => updateSafeConfirmPreference({ preferenceRef, value: false })).toThrow(
      /storage blocked/,
    );
    expect(preferenceRef.value).toBe(true);
    expect(storage.has(UI_PREFERENCE_STORAGE_KEYS.safeConfirm)).toBe(false);
  });

  it("does not overwrite a corrupt selection record while updating another scenario", () => {
    const key = UI_PREFERENCE_STORAGE_KEYS.selectedModelSelectionByScenario;
    storage.set(key, "[]");
    expect(() => persistSelectedModelPreference("model", "workflow")).toThrow(
      /invalid preference record/,
    );
    expect(storage.get(key)).toBe("[]");
  });

  it("updates boolean preferences and persists string booleans", () => {
    const allowUserInteraction = { value: true };
    const safeConfirm = { value: true };
    const sanitizeOutput = { value: true };
    const streamOutput = { value: true };

    updateAllowUserInteractionPreference({ preferenceRef: allowUserInteraction, value: 0 });
    updateSafeConfirmPreference({ preferenceRef: safeConfirm, value: 0 });
    updateSanitizeOutputPreference({ preferenceRef: sanitizeOutput, value: false });
    updateStreamOutputPreference({ preferenceRef: streamOutput, value: false });

    expect(allowUserInteraction.value).toBe(false);
    expect(safeConfirm.value).toBe(false);
    expect(sanitizeOutput.value).toBe(false);
    expect(streamOutput.value).toBe(false);
    expect(localStorage.getItem(UI_PREFERENCE_STORAGE_KEYS.allowUserInteraction)).toBe("false");
    expect(localStorage.getItem(UI_PREFERENCE_STORAGE_KEYS.safeConfirm)).toBe("false");
    expect(localStorage.getItem(UI_PREFERENCE_STORAGE_KEYS.sanitizeOutput)).toBe("false");
    expect(localStorage.getItem(UI_PREFERENCE_STORAGE_KEYS.streamOutput)).toBe("false");
    expect(loadUiPreferences().streamOutput).toBe(false);
  });

  it("updates bot scenario preference only when the scenario is available", () => {
    const preferenceRef = { value: "" };

    expect(
      updateBotScenarioPreference({
        preferenceRef,
        value: " workflow ",
        availableBotScenarios: [{ key: "workflow" }],
      }),
    ).toBe("workflow");
    expect(preferenceRef.value).toBe("workflow");
    expect(localStorage.getItem(UI_PREFERENCE_STORAGE_KEYS.botScenario)).toBe("workflow");

    expect(
      updateBotScenarioPreference({
        preferenceRef,
        value: "missing",
        availableBotScenarios: [{ key: "workflow" }],
      }),
    ).toBe("");
    expect(preferenceRef.value).toBe("");
    expect(localStorage.getItem(UI_PREFERENCE_STORAGE_KEYS.botScenario)).toBe("");
  });

  it("stores selectedModel by scenario", () => {
    persistSelectedModelPreference("main-programming", "programming");
    persistSelectedModelPreference("main-writing", "writing");

    expect(readSelectedModelPreference("programming")).toBe("main-programming");
    expect(readSelectedModelPreference("writing")).toBe("main-writing");
  });

  it("stores harness and workflow plugin model config by scenario without cross-use", () => {
    persistPluginModelConfigPreferenceByScenario(
      {
        harness: { stepModels: { planning: "harness-plan-a", execution: "harness-exec-a" } },
        workflow: { semanticModel: "workflow-a" },
      },
      "programming",
    );
    persistPluginModelConfigPreferenceByScenario(
      {
        harness: { stepModels: { planning: "harness-plan-b" } },
        workflow: { semanticModel: "workflow-b" },
      },
      "writing",
    );

    expect(readPluginModelConfigPreference("programming")).toEqual({
      harness: { stepModels: { planning: "harness-plan-a", execution: "harness-exec-a" } },
      workflow: { semanticModel: "workflow-a" },
    });
    expect(readPluginModelConfigPreference("writing")).toEqual({
      harness: { stepModels: { planning: "harness-plan-b" } },
      workflow: { semanticModel: "workflow-b" },
    });
  });

  it("preserves harness capability enabled false through normalization and scenario storage", () => {
    persistPluginModelConfigPreferenceByScenario(
      {
        harness: {
          stepModels: { planning: "harness-plan-a" },
          capabilityProfile: {
            planning: { enabled: false },
            guidance: { enabled: false },
            acceptance: { enabled: false },
          },
        },
      },
      "programming",
    );

    expect(readPluginModelConfigPreference("programming")).toEqual({
      harness: {
        stepModels: { planning: "harness-plan-a" },
        capabilityProfile: {
          planning: { enabled: false },
          guidance: { enabled: false },
          acceptance: { enabled: false },
        },
      },
    });

    persistBotScenarioPreference("programming");
    expect(loadUiPreferences().pluginModelConfig.harness.capabilityProfile).toEqual({
      planning: { enabled: false },
      guidance: { enabled: false },
      acceptance: { enabled: false },
    });
  });

  it("decodes legacy plugin keys without changing storage before acknowledgement", () => {
    storage.set(
      "noobot_plugin_model_config_by_scenario_v2",
      JSON.stringify({ programming: { workflow: { semanticModel: "wf-programming" } } }),
    );
    storage.set(
      "noobot_plugin_model_config",
      JSON.stringify({ harness: { stepModels: { planning: "legacy-harness" } } }),
    );

    expect(readLegacyPluginPreferences(storage)).toEqual({
      version: PLUGIN_PREFERENCES_VERSION,
      scenarios: {
        programming: { workflow: { semanticModel: "wf-programming" } },
        __default__: { harness: { stepModels: { planning: "legacy-harness" } } },
      },
    });
    expect(storage.has("noobot_plugin_model_config_by_scenario_v2")).toBe(true);
    expect(storage.has("noobot_plugin_model_config")).toBe(true);
    expect(storage.has(UI_PREFERENCE_STORAGE_KEYS.pluginPreferences)).toBe(false);
  });

  it.each(["versioned", "legacy"])("moves %s analysis choices out of model options", (source) => {
    const scenario = {
      harness: {
        guidance: { analysis: { turnsThreshold: 8 } },
        stepModels: { planning: "plan-a" },
      },
    };
    const legacyKey = "noobot_plugin_model_config_by_scenario_v2";
    const key = source === "versioned" ? UI_PREFERENCE_STORAGE_KEYS.pluginPreferences : legacyKey;
    const scenarios = { programming: scenario };
    const original = JSON.stringify(source === "versioned" ? { version: 1, scenarios } : scenarios);
    storage.set(key, original);
    const migrated = readLegacyPluginPreferences(storage);
    expect(storage.get(key)).toBe(original);
    expect(localStorage.setItem).not.toHaveBeenCalled();
    expect(migrated.quickSettings).toEqual({ programming: { "plugin:harness:analysisTurns": 8 } });
    expect(migrated.scenarios.programming).toEqual({
      harness: { stepModels: { planning: "plan-a" } },
    });
    storage.set(UI_PREFERENCE_STORAGE_KEYS.pluginPreferences, JSON.stringify(migrated));
    expect(loadPluginPreferences()).toEqual(migrated);
  });

  it("does not fall back to the legacy global key for other scenarios", () => {
    storage.set(
      "noobot_plugin_model_config",
      JSON.stringify({ harness: { stepModels: { planning: "legacy-harness" } } }),
    );

    expect(readPluginModelConfigPreference("writing")).toEqual({});
    expect(readPluginModelConfigPreference("")).toEqual({});
    expect(readLegacyPluginPreferences(storage).scenarios.__default__).toEqual({
      harness: { stepModels: { planning: "legacy-harness" } },
    });
  });

  it.each([
    [JSON.stringify({ version: 99, scenarios: {} }), /unsupported plugin preferences version/],
    [JSON.stringify({ version: 1 }), /invalid plugin preference scenarios/],
    ["{incomplete", SyntaxError],
  ])("preserves invalid or unknown preference records: %s", (original, error) => {
    const key = UI_PREFERENCE_STORAGE_KEYS.pluginPreferences;
    const legacyKey = "noobot_plugin_model_config_by_scenario_v2";
    storage.set(key, original);
    storage.set(legacyKey, "{}");
    expect(() => readLegacyPluginPreferences(storage)).toThrow(error);
    expect(storage.get(key)).toBe(original);
    expect(storage.get(legacyKey)).toBe("{}");
    expect(localStorage.setItem).not.toHaveBeenCalled();
    expect(localStorage.removeItem).not.toHaveBeenCalled();
  });

  it.each([null, "8", 11])(
    "rejects invalid legacy quick setting %s before normalizing",
    (value) => {
      const key = UI_PREFERENCE_STORAGE_KEYS.pluginPreferences;
      const scenarios = {
        programming: { harness: { guidance: { analysis: { turnsThreshold: value } } } },
      };
      const original = JSON.stringify({ version: 1, scenarios });
      storage.set(key, original);
      expect(() => readLegacyPluginPreferences(storage)).toThrow(
        /invalid legacy plugin quick setting/,
      );
      expect(storage.get(key)).toBe(original);
      expect(localStorage.setItem).not.toHaveBeenCalled();
    },
  );

  it("reads only the canonical document once preferences are saved", () => {
    persistPluginModelConfigPreferenceByScenario({ harness: { a: "y" } }, "programming");
    storage.set(
      "noobot_plugin_model_config_by_scenario_v2",
      JSON.stringify({ programming: { harness: { a: "stale" } } }),
    );
    expect(readPluginModelConfigPreference("programming")).toEqual({ harness: { a: "y" } });
  });

  it("loadUiPreferences restores selectedModel and pluginModelConfig for current scenario", () => {
    persistBotScenarioPreference("programming");
    persistSelectedModelPreference("main-programming", "programming");
    persistSelectedModelPreference("main-writing", "writing");
    persistPluginModelConfigPreferenceByScenario(
      {
        harness: { stepModels: { planning: "harness-programming" } },
        workflow: { semanticModel: "workflow-programming" },
      },
      "programming",
    );
    persistPluginModelConfigPreferenceByScenario(
      {
        harness: { stepModels: { planning: "harness-writing" } },
        workflow: { semanticModel: "workflow-writing" },
      },
      "writing",
    );

    const preferences = loadUiPreferences();

    expect(preferences.selectedModel).toBe("main-programming");
    expect(preferences.pluginModelConfig).toEqual({
      harness: { stepModels: { planning: "harness-programming" } },
      workflow: { semanticModel: "workflow-programming" },
    });
  });

  it("updates plugin model config by current scenario", () => {
    const preferenceRef = { value: {} };

    updatePluginModelConfigPreference({
      preferenceRef,
      scenarioKey: "programming",
      value: {
        harness: { stepModels: { planning: "harness-programming" } },
        workflow: { semanticModel: "workflow-programming" },
      },
    });
    updatePluginModelConfigPreference({
      preferenceRef,
      scenarioKey: "writing",
      value: {
        harness: { stepModels: { planning: "harness-writing" } },
        workflow: { semanticModel: "workflow-writing" },
      },
    });

    expect(readPluginModelConfigPreference("programming")).toEqual({
      harness: { stepModels: { planning: "harness-programming" } },
      workflow: { semanticModel: "workflow-programming" },
    });
    expect(readPluginModelConfigPreference("writing")).toEqual({
      harness: { stepModels: { planning: "harness-writing" } },
      workflow: { semanticModel: "workflow-writing" },
    });
  });

  it("stores memoryModel by scenario", () => {
    persistMemoryModelPreference("memory-programming", "programming");
    localStorage.setItem("noobot_bot_scenario", "programming");
    expect(loadUiPreferences().memoryModel).toBe("memory-programming");
  });
});
