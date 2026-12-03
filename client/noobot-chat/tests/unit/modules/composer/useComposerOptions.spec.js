/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { reactive } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useComposerOptions } from "../../../../src/modules/composer/composables/useComposerOptions.js";
import { useLocale } from "../../../../src/shared/i18n/useLocale.js";
import { normalizeAvailableBotScenarios } from "../../../../src/app/storage/uiPreferencesStorage.js";
import { resolveLocalizedBuiltinScenarios } from "noobot-agent/config";

const { locale, setLocale } = useLocale();
const initialLocale = locale.value;
afterEach(() => setLocale(initialLocale));

function createOptions(scenarioOptions, botScenario = "programming") {
  const props = reactive({ scenarioOptions, botScenario });
  return { props, options: useComposerOptions(props, vi.fn()) };
}

describe("composer scenario localization", () => {
  it("updates built-in labels, descriptions and tooltip data in both directions without reloading config", () => {
    setLocale("zh-CN");
    const config = resolveLocalizedBuiltinScenarios(
      {
        definitions: { programming: { model: "model-a" } },
      },
      {},
      { locale: "zh-CN" },
    );
    const { options } = createOptions(normalizeAvailableBotScenarios(config.definitions));
    const labels = () => options.normalizedScenarioOptions.value.map(options.resolveScenarioLabel);
    const descriptions = () =>
      options.normalizedScenarioOptions.value.map((item) => item.description);
    const chineseDescriptions = descriptions();
    expect(labels()).toEqual(["全能", "编程", "文本"]);
    expect(options.selectedScenarioLabel.value).toBe("编程");
    expect(options.selectedScenarioDescription.value).toBe(
      config.definitions.programming.localizations["zh-CN"].description,
    );

    setLocale("en-US");
    expect(labels()).toEqual(["All-around", "Programming", "Text"]);
    expect(options.selectedScenarioLabel.value).toBe("Programming");
    expect(options.selectedScenarioDescription.value).toBe(
      config.definitions.programming.localizations["en-US"].description,
    );
    expect(
      descriptions().every((description, index) => description !== chineseDescriptions[index]),
    ).toBe(true);
    expect(options.normalizedScenarioOptions.value[1].model).toBe("model-a");

    setLocale("zh-CN");
    expect(labels()).toEqual(["全能", "编程", "文本"]);
    expect(descriptions()).toEqual(chineseDescriptions);
    expect(options.selectedScenarioLabel.value).toBe("编程");
  });

  it("switches custom metadata from the server and uses keys for unnamed scenarios", () => {
    const { options } = createOptions(
      [
        {
          key: "custom",
          localizations: {
            "en-US": { name: "Server name", description: "Server description" },
            "zh-CN": { name: "服务端名称", description: "服务端描述" },
          },
        },
        { key: "unnamed" },
      ],
      "custom",
    );
    for (const nextLocale of ["en-US", "zh-CN"]) {
      setLocale(nextLocale);
      expect(options.selectedScenarioLabel.value).toBe(
        nextLocale === "en-US" ? "Server name" : "服务端名称",
      );
      expect(options.selectedScenarioDescription.value).toBe(
        nextLocale === "en-US" ? "Server description" : "服务端描述",
      );
      expect(options.resolveScenarioLabel(options.normalizedScenarioOptions.value[1])).toBe(
        "unnamed",
      );
    }
  });

  it("does not invent built-in translations before server metadata arrives", () => {
    const { props, options } = createOptions([], "full");
    setLocale("zh-CN");
    expect(options.selectedScenarioLabel.value).toBe("full");
    setLocale("en-US");
    expect(options.selectedScenarioLabel.value).toBe("full");
    props.botScenario = "unknown";
    expect(options.selectedScenarioLabel.value).toBe("unknown");
    props.botScenario = "";
    expect(options.selectedScenarioLabel.value).toBe("");
    expect(options.selectedScenarioDescription.value).toBe("");
  });
});
