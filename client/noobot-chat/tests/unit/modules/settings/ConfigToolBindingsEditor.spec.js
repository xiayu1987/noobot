/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { defineComponent, nextTick, reactive } from "vue";
import { mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import ConfigToolBindingsEditor from "../../../../src/modules/settings/components/ConfigToolBindingsEditor.vue";
import { buildConfigDocumentForSave } from "../../../../src/modules/settings/state/configDocumentState.js";
import { useLocale } from "../../../../src/shared/i18n/useLocale.js";
import { resolveToolEventVisual } from "../../../../src/shared/utils/toolEventIcon.js";
import { BUILTIN_TOOL_IDS } from "noobot-agent/tools";

const { locale, setLocale, translate } = useLocale();
let originalLocale;
beforeEach(() => {
  originalLocale = locale.value;
  setLocale("zh-CN");
});
afterEach(() => setLocale(originalLocale));

const settings = {
  toolIds: ["read_file", "search"],
  bindings: { read_file: { bindingName: "read_document" } },
};
const SelectStub = defineComponent({
  name: "ElSelect",
  props: ["modelValue"],
  emits: ["update:modelValue"],
  template: "<div><slot /></div>",
});
const InputStub = defineComponent({
  name: "ElInput",
  props: ["modelValue"],
  emits: ["update:modelValue"],
  template: '<input :value="modelValue" />',
});
function editor(bindings, toolSettings = settings) {
  return mount(ConfigToolBindingsEditor, {
    props: { bindings, settings: toolSettings },
    global: {
      renderStubDefaultSlot: true,
      stubs: { ElSelect: SelectStub, ElOption: true, ElInput: InputStub, ElButton: true },
    },
  });
}

describe("tool binding selection", () => {
  it("distinguishes image and video in settings and tool events in both locales", () => {
    const ids = ["multimodal_gen_img", "multimodal_gen_vid"];
    expect([...BUILTIN_TOOL_IDS]).toEqual(expect.arrayContaining(ids));
    const icons = ids.map(
      (toolName) => resolveToolEventVisual({ event: "tool_call", toolName }).icon,
    );
    expect(icons[0]).not.toBe(icons[1]);
    for (const language of ["zh-CN", "en-US"]) {
      setLocale(language);
      for (const group of ["configFields", "toolNames"]) {
        expect(translate(`${group}.${ids[0]}`)).toMatch(/图片|image/i);
        expect(translate(`${group}.${ids[1]}`)).toMatch(/视频|video/i);
      }
    }
  });
  it("localizes tool options and configured entries when the language changes", async () => {
    const bindings = reactive({ read_file: { bindingName: "custom_read" } });
    const toolIds = [...BUILTIN_TOOL_IDS];
    const wrapper = editor(bindings, { ...settings, toolIds });
    const cases = [
      {
        locale: "zh-CN",
        configuredLabel: "读取文件 (read_file)",
      },
      {
        locale: "en-US",
        configuredLabel: "Read file (read_file)",
      },
    ];
    for (const testCase of cases) {
      setLocale(testCase.locale);
      await nextTick();
      const options = wrapper.findAll("el-option-stub");
      const availableIds = toolIds.filter((id) => id !== "read_file");
      const expectedLabels = availableIds.map((id) => {
        const translated = translate(`toolNames.${id}`);
        expect(translated).not.toBe(`toolNames.${id}`);
        return `${translated} (${id})`;
      });
      expect(options.map((option) => option.attributes("label"))).toEqual(expectedLabels);
      expect(options.map((option) => option.attributes("value"))).toEqual(availableIds);
      expect(wrapper.get(".binding-label").text()).toBe(testCase.configuredLabel);
      expect(wrapper.findComponent({ name: "ElInput" }).attributes("aria-label")).toBe(
        testCase.configuredLabel,
      );
      expect(bindings.read_file.bindingName).toBe("custom_read");
    }
  });

  it("selects a tool, edits its inherited name, saves and restores inheritance", async () => {
    const bindings = reactive({});
    const wrapper = editor(bindings);
    const select = wrapper.findComponent({ name: "ElSelect" });
    await select.vm.$emit("update:modelValue", "read_file");
    await wrapper.findComponent({ name: "ElButton" }).trigger("click");
    expect(bindings.read_file.bindingName).toBe("read_document");
    expect(wrapper.findAll("el-option-stub")).toHaveLength(1);
    await wrapper.findComponent({ name: "ElInput" }).vm.$emit("update:modelValue", "read_text");
    const saved = buildConfigDocumentForSave(
      { tools: { bindings } },
      {},
      { toolBindings: settings },
    );
    expect(saved.tools.bindings.read_file.bindingName).toBe("read_text");
    await wrapper.findAllComponents({ name: "ElButton" })[1].trigger("click");
    expect(bindings).toEqual({});
    expect(wrapper.findAll("el-option-stub")).toHaveLength(2);
  });

  it("shows inherited collisions and blocks saving without deleting the invalid entry", () => {
    const bindings = reactive({ search: { bindingName: "read_document" } });
    const wrapper = editor(bindings);
    expect(wrapper.find('[role="alert"]').text()).toContain("duplicate");
    expect(() =>
      buildConfigDocumentForSave({ tools: { bindings } }, {}, { toolBindings: settings }),
    ).toThrow(/duplicate/);
    expect(bindings.search.bindingName).toBe("read_document");
  });

  it("preserves existing extension entries and reports a missing catalog", async () => {
    const bindings = reactive({ extension_tool: { bindingName: "extension_call" } });
    const wrapper = editor(bindings);
    expect(wrapper.findComponent({ name: "ElInput" }).props("modelValue")).toBe("extension_call");
    expect(wrapper.get(".binding-label").text()).toBe("extension_tool");
    await wrapper.setProps({ settings: null });
    expect(wrapper.find('[role="alert"]').text()).toBe(
      translate("settings.toolBindingsUnavailable"),
    );
    expect(bindings.extension_tool.bindingName).toBe("extension_call");
  });
});
