/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { defineComponent, nextTick } from "vue";
import { mount } from "@vue/test-utils";
import ComposerMoreOptions from "../../../../src/modules/composer/components/ComposerMoreOptions.vue";
import {
  clearExtensionRegistry,
  contributeExtension,
} from "../../../../src/extensions/extension-registry.js";
import { EXTENSION_POINTS } from "@noobot/plugin-protocol/frontend";
import { createComposerMountOptions } from "./composerElementPlusStubs.js";

vi.mock("../../../../src/shared/composables/useMobileViewport.js", () => ({
  useMobileViewport: () => ({ drawerSize: "72%" }),
}));

const ModelExtension = defineComponent({
  props: ["pluginContext"],
  template:
    '<button class="test-plugin-model" @click="pluginContext.config.patch({ model: \'test-model\' })">Plugin model</button>',
});
const wrappers = [];
afterEach(() => {
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount());
  clearExtensionRegistry();
});

describe("composer plugin model registration", () => {
  it("refreshes an already selected plugin after async registration and registry replacement", async () => {
    const wrapper = mount(ComposerMoreOptions, {
      props: {
        streamOutput: true,
        selectedPluginKeySet: new Set(["harness"]),
        pluginModelConfig: { workflow: { model: "keep" } },
        resolveScenarioLabel: (item) => item.key,
      },
      global: createComposerMountOptions(),
    });
    wrappers.push(wrapper);
    const register = () =>
      contributeExtension(EXTENSION_POINTS.COMPOSER_OPTIONS_MODEL, {
        id: "test-harness-model",
        pluginId: "harness",
        component: ModelExtension,
        when: (context) => context.selectedPluginKeySet.has("harness"),
        resolveProps: (context) => ({ pluginContext: context.pluginContext("harness") }),
      });
    expect(wrapper.find(".test-plugin-model").exists()).toBe(false);
    register();
    await nextTick();
    expect(wrapper.find(".test-plugin-model").exists()).toBe(true);
    await wrapper.find(".test-plugin-model").trigger("click");
    expect(wrapper.emitted("update:pluginModelConfig").at(-1)).toEqual([
      { workflow: { model: "keep" }, harness: { model: "test-model" } },
    ]);
    await wrapper.setProps({ selectedPluginKeySet: new Set() });
    expect(wrapper.find(".test-plugin-model").exists()).toBe(false);
    await wrapper.setProps({ selectedPluginKeySet: new Set(["harness"]) });
    expect(wrapper.find(".test-plugin-model").exists()).toBe(true);
    clearExtensionRegistry();
    await nextTick();
    expect(wrapper.find(".test-plugin-model").exists()).toBe(false);
    register();
    await nextTick();
    expect(wrapper.find(".test-plugin-model").exists()).toBe(true);
  });
});
