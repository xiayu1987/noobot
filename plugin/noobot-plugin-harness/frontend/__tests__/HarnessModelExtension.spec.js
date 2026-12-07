/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { mount } from "@vue/test-utils";
import { describe, expect, it, vi } from "vitest";
import { ComposerQuickSettingSlider } from "noobot-chat/plugin-api/ui";
import HarnessModelExtension from "../components/HarnessModelExtension.vue";
import { createElementPlusMountOptions } from "../../../../client/noobot-chat/tests/unit/fixtures/elementPlusStubs.js";

vi.mock("../../../../client/noobot-chat/src/shared/composables/useMobileViewport.js", () => ({
  useMobileViewport: () => ({ drawerSize: "72%" }),
}));

function mountHarnessModelExtension(props = {}) {
  const { pluginConfig = {}, patch = vi.fn(), ...componentProps } = props;
  return mount(HarnessModelExtension, {
    props: {
      modelOptions: [
        { alias: "main-model", model: "gpt-main" },
        { alias: "planning-model", model: "claude-planning" },
      ],
      hasModelOptions: true,
      pluginContext: {
        pluginId: "harness",
        config: {
          get: () => pluginConfig,
          patch,
        },
      },
      ...componentProps,
    },
    global: createElementPlusMountOptions({ ComposerQuickSettingSlider: true }),
  });
}

describe("HarnessModelExtension", () => {
  it("defaults planning and planning acceptance to disabled", () => {
    const wrapper = mountHarnessModelExtension();

    expect(wrapper.vm.isHarnessCapabilityEnabled("planning")).toBe(false);
    expect(wrapper.vm.isHarnessCapabilityEnabled("acceptance")).toBe(false);
  });

  it("persists an explicit true when planning is enabled", () => {
    const patch = vi.fn();
    const wrapper = mountHarnessModelExtension({ patch });

    wrapper.vm.onHarnessCapabilityEnabledChange("planning", true);

    expect(patch).toHaveBeenCalledWith({
      capabilityProfile: { planning: { enabled: true } },
    });
  });

  it("renders the shortcut only in Guidance and keeps thresholds out of model settings patches", () => {
    const patch = vi.fn();
    const wrapper = mountHarnessModelExtension({
      patch,
      pluginConfig: {
        stepModels: { default: "main-model" },
        guidance: { analysis: { turnsThreshold: 1 } },
        planning: { planUpdate: { triggerTurnsThreshold: 2 } },
        acceptance: { phase: { triggerTurnsThreshold: 3 } },
      },
    });

    expect(wrapper.findAllComponents(ComposerQuickSettingSlider)).toHaveLength(1);
    expect(
      wrapper
        .get('[data-harness-step="guidance"]')
        .getComponent(ComposerQuickSettingSlider)
        .props(),
    ).toMatchObject({ pluginId: "harness", settingId: "analysisTurns" });
    expect(wrapper.find("el-input-number, [data-threshold-key]").exists()).toBe(false);

    wrapper.vm.onHarnessStepModelChange("guidance", "planning-model");
    wrapper.vm.onHarnessCapabilityEnabledChange("planning", true);

    expect(patch.mock.calls).toEqual([
      [{ stepModels: { default: "main-model", guidance: "planning-model" } }],
      [{ capabilityProfile: { planning: { enabled: true } } }],
    ]);
  });
});
