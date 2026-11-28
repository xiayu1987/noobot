/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { defineComponent, reactive } from "vue";
import { mount } from "@vue/test-utils";
import { describe, expect, it, vi } from "vitest";
import ConfigFieldControl from "../../../../src/modules/settings/components/ConfigFieldControl.vue";
import { CONFIG_FORM_NODE_KIND } from "../../../../src/modules/settings/state/configStructureContract.js";

vi.mock("../../../../src/shared/i18n/useLocale.js", () => ({
  useLocale: () => ({ translate: (key) => key }),
}));

const ElInputStub = defineComponent({
  name: "ElInput",
  inheritAttrs: false,
  props: { modelValue: { type: String, default: "" } },
  emits: ["update:modelValue"],
  template:
    '<input class="input-stub" :value="modelValue" v-bind="$attrs" @input="$emit(\'update:modelValue\', $event.target.value)" />',
});

const ElSelectStub = defineComponent({
  name: "ElSelect",
  inheritAttrs: false,
  props: {
    modelValue: { type: [String, Array], default: "" },
    allowCreate: { type: Boolean, default: false },
  },
  emits: ["update:modelValue"],
  template:
    '<select class="select-stub" :data-allow-create="String(allowCreate)" v-bind="$attrs"><slot /></select>',
});

const ElOptionStub = defineComponent({
  name: "ElOption",
  props: {
    label: { type: String, default: "" },
    value: { type: String, default: "" },
  },
  template: '<option :value="value">{{ label }}</option>',
});

const EmptyControlStub = defineComponent({
  name: "EmptyControl",
  template: '<span class="empty-control-stub" />',
});

const ElCheckboxStub = defineComponent({
  name: "ElCheckbox",
  inheritAttrs: false,
  props: { modelValue: { type: Boolean, default: false } },
  emits: ["update:modelValue"],
  template:
    '<input type="checkbox" class="checkbox-stub" :checked="modelValue" v-bind="$attrs" @change="$emit(\'update:modelValue\', $event.target.checked)" />',
});

const mountControl = ({ declarationContainer, container, node }) =>
  mount(ConfigFieldControl, {
    props: {
      node: node || {
        key: "reasoning_effort",
        kind: CONFIG_FORM_NODE_KIND.STRING,
        optionsField: "reasoning_effort_options",
      },
      container,
      declarationContainer,
    },
    global: {
      stubs: {
        ElInput: ElInputStub,
        "el-input": ElInputStub,
        ElSelect: ElSelectStub,
        "el-select": ElSelectStub,
        ElOption: ElOptionStub,
        "el-option": ElOptionStub,
        ElSwitch: EmptyControlStub,
        "el-switch": EmptyControlStub,
        ElInputNumber: EmptyControlStub,
        "el-input-number": EmptyControlStub,
        ElCheckbox: ElCheckboxStub,
        "el-checkbox": ElCheckboxStub,
      },
    },
  });

describe("ConfigFieldControl model references", () => {
  it("projects configured model capabilities into the picker and persists selection or default", async () => {
    const container = reactive({ model: "existing" });
    const wrapper = mount(ConfigFieldControl, {
      props: {
        node: { key: "model", kind: CONFIG_FORM_NODE_KIND.STRING, modelReference: "model" },
        container,
        document: {
          providers: {
            image: {
              model: "gpt-image-2",
              supplier: "OpenAI",
              api_key: "private",
              multimodal_generation: {
                support_generation: { enabled: true, support_scope: ["image"] },
              },
            },
          },
        },
      },
      global: {
        stubs: {
          BaseModelPicker: defineComponent({
            name: "BaseModelPicker",
            props: ["modelValue", "options", "allowDefault"],
            emits: ["update:modelValue"],
            template: "<div />",
          }),
          ElSwitch: true,
          ElCheckbox: true,
          ElInputNumber: true,
          ElOption: true,
          ElSelect: true,
          ElInput: true,
        },
      },
    });
    const picker = wrapper.findComponent({ name: "BaseModelPicker" });
    expect(wrapper.find("select").exists()).toBe(false);
    expect(picker.props("modelValue")).toBe("existing");
    expect(picker.props("options")).toEqual([
      {
        alias: "image",
        model: "gpt-image-2",
        description: "",
        supplier: "OpenAI",
        inputModalities: [],
        outputModalities: ["image"],
      },
    ]);
    picker.vm.$emit("update:modelValue", "image");
    await wrapper.vm.$nextTick();
    expect(container.model).toBe("image");
    picker.vm.$emit("update:modelValue", "");
    expect(container.model).toBeUndefined();
    await wrapper.setProps({
      node: {
        key: "model",
        kind: CONFIG_FORM_NODE_KIND.STRING,
        modelReference: "conversation",
        nonEmpty: true,
      },
    });
    expect(picker.props("allowDefault")).toBe(false);
    expect(picker.props("options")).toEqual([]);
    await wrapper.setProps({
      node: { key: "model", kind: CONFIG_FORM_NODE_KIND.STRING, modelReference: "generate:image" },
    });
    expect(picker.props("options").map(({ alias }) => alias)).toEqual(["image"]);
    expect(picker.props("allowDefault")).toBe(true);
    wrapper.unmount();
  });
});

describe("ConfigFieldControl reasoning effort options", () => {
  it("uses a free text input and persists the literal value when no options exist", async () => {
    const container = { reasoning_effort: "Custom-Level" };
    const wrapper = mountControl({
      container,
      declarationContainer: { reasoning_effort_options: [] },
    });

    expect(wrapper.find(".select-stub").exists()).toBe(false);
    const input = wrapper.find(".input-stub");
    expect(input.exists()).toBe(true);
    await input.setValue("Vendor-Level");
    expect(container.reasoning_effort).toBe("Vendor-Level");
  });

  it("uses a closed select when authoritative options exist", () => {
    const wrapper = mountControl({
      container: { reasoning_effort: "medium" },
      declarationContainer: { reasoning_effort_options: ["low", "medium", "high"] },
    });

    expect(wrapper.find(".input-stub").exists()).toBe(false);
    const select = wrapper.find(".select-stub");
    expect(select.exists()).toBe(true);
    expect(select.attributes("data-allow-create")).toBe("false");
    expect(wrapper.findAll("option").map((option) => option.attributes("value"))).toEqual([
      "low",
      "medium",
      "high",
    ]);
  });
});

describe("ConfigFieldControl cache field options", () => {
  it("preserves unsupported selections and reports them without mutating on model changes", async () => {
    const container = reactive({
      model: "gpt-5.6-sol",
      prompt_cache_fields: ["prompt_cache_key", "cache_control"],
    });
    const wrapper = mountControl({
      container,
      node: {
        key: "prompt_cache_fields",
        kind: CONFIG_FORM_NODE_KIND.ENUM_LIST,
        options: [
          "prompt_cache_key",
          "prompt_cache_options",
          "prompt_cache_retention",
          "cache_control",
        ],
      },
    });

    expect(container.prompt_cache_fields).toEqual(["prompt_cache_key", "cache_control"]);
    expect(wrapper.find('[role="alert"]').text()).toContain("settings.configInvalidSelection");
    expect(wrapper.findAll("option").map((option) => option.attributes("value"))).toEqual([
      "prompt_cache_key",
      "prompt_cache_options",
      "prompt_cache_retention",
    ]);
    expect(wrapper.find(".select-stub").attributes("collapse-tags")).toBeUndefined();
    expect(wrapper.find(".select-stub").attributes("collapse-tags-tooltip")).toBeUndefined();

    container.model = "claude-opus-5";
    await wrapper.vm.$nextTick();
    expect(container.prompt_cache_fields).toEqual(["prompt_cache_key", "cache_control"]);
    expect(wrapper.findAll("option").map((option) => option.attributes("value"))).toEqual([
      "cache_control",
    ]);
  });
});

describe("ConfigFieldControl cache lifetime options", () => {
  const ttlNode = {
    key: "prompt_cache_ttl",
    kind: CONFIG_FORM_NODE_KIND.ENUM,
    options: ["5m", "30m", "1h", "in_memory", "24h"],
  };

  it("preserves an unsupported lifetime until the user explicitly corrects or clears it", async () => {
    const container = reactive({
      model: "claude-opus-5",
      prompt_cache_fields: ["cache_control"],
      prompt_cache_ttl: "1h",
    });
    const wrapper = mountControl({ container, node: ttlNode });
    expect(container.prompt_cache_ttl).toBe("1h");
    expect(wrapper.findAll("option").map((option) => option.attributes("value"))).toEqual([
      "5m",
      "1h",
    ]);

    container.model = "qwen3.7-max";
    await wrapper.vm.$nextTick();
    expect(container.prompt_cache_ttl).toBe("1h");
    expect(wrapper.find('[role="alert"]').exists()).toBe(true);
    expect(wrapper.find(".select-stub").attributes("disabled")).toBeUndefined();

    container.prompt_cache_fields = ["prompt_cache_key"];
    await wrapper.vm.$nextTick();
    expect(wrapper.find(".select-stub").attributes("disabled")).toBeUndefined();
    wrapper.findComponent(ElSelectStub).vm.$emit("update:modelValue", "");
    await wrapper.vm.$nextTick();
    expect(container.prompt_cache_ttl).toBeUndefined();
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.find(".select-stub").attributes("disabled")).toBeDefined();
  });

  it("keeps a valid value of an ordinary enum field", () => {
    const container = reactive({ mode: "b" });
    mountControl({
      container,
      node: { key: "mode", kind: CONFIG_FORM_NODE_KIND.ENUM, options: ["a", "b"] },
    });
    expect(container.mode).toBe("b");
  });
});

describe("ConfigFieldControl sampling transmit toggle", () => {
  const numberNode = (key) => ({ key, kind: CONFIG_FORM_NODE_KIND.NUMBER });

  it("preserves fractional precision instead of imposing an undeclared two-decimal constraint", () => {
    const container = reactive({ temperature: 0.123456 });
    const wrapper = mountControl({ container, node: numberNode("temperature") });
    const control = wrapper.findComponent(EmptyControlStub);
    expect(control.attributes("precision")).toBeUndefined();
    control.vm.$emit("update:modelValue", 0.654321);
    expect(container.temperature).toBe(0.654321);
    wrapper.unmount();
  });

  it("writes checked fields into sampling_fields in contract order", async () => {
    const container = reactive({ sampling_fields: ["presence_penalty"] });
    const wrapper = mountControl({ container, node: numberNode("temperature") });

    const checkbox = wrapper.find(".checkbox-stub");
    expect(checkbox.exists()).toBe(true);
    expect(checkbox.attributes("aria-label")).toBe("settings.configSamplingTransmitLabel");
    expect(checkbox.element.checked).toBe(false);

    await checkbox.setValue(true);
    expect(container.sampling_fields).toEqual(["temperature", "presence_penalty"]);
    expect(container.temperature).toBeUndefined();
  });

  it("keeps an empty array when the last checked field is unchecked", async () => {
    const container = reactive({ sampling_fields: ["top_p"], top_p: 0.9 });
    const wrapper = mountControl({ container, node: numberNode("top_p") });

    const checkbox = wrapper.find(".checkbox-stub");
    expect(checkbox.element.checked).toBe(true);
    await checkbox.setValue(false);
    expect(container.sampling_fields).toEqual([]);
    expect(container.top_p).toBe(0.9);
  });

  it("does not render the toggle for non-sampling numeric fields", () => {
    const wrapper = mountControl({
      container: reactive({ max_tokens: 1024 }),
      node: { key: "max_tokens", kind: CONFIG_FORM_NODE_KIND.INTEGER },
    });
    expect(wrapper.find(".checkbox-stub").exists()).toBe(false);
    expect(wrapper.find(".empty-control-stub").exists()).toBe(true);
  });
});
