/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { defineComponent, reactive } from "vue";
import { mount } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import ConfigFieldControl from "../../../../src/modules/settings/components/ConfigFieldControl.vue";
import ConfigValueEditor from "../../../../src/modules/settings/components/ConfigValueEditor.vue";
import { CONFIG_FORM_NODE_KIND } from "../../../../src/modules/settings/state/configStructureContract.js";
import { buildConfigDocumentForSave } from "../../../../src/modules/settings/state/configDocumentState.js";
import { CONFIG_DOCUMENT_SCOPE } from "@noobot/agent-config-protocol";
import { translateMessageKey } from "../../../../src/shared/i18n/messageCatalog.js";

vi.mock("../../../../src/shared/i18n/useLocale.js", () => ({
  useLocale: () => ({ translate: (key) => key }),
}));
const wrappers = [];
afterEach(() => wrappers.splice(0).forEach((wrapper) => wrapper.unmount()));
function editor(value) {
  const container = reactive({ context: value });
  const wrapper = mount(ConfigFieldControl, {
    props: {
      node: { key: "context", kind: CONFIG_FORM_NODE_KIND.RAW },
      container,
    },
    global: {
      stubs: Object.fromEntries(
        [
          "ElInput",
          "ElSelect",
          "ElOption",
          "ElButton",
          "ElSwitch",
          "ElInputNumber",
          "ElCheckbox",
        ].map((name) => [
          name,
          defineComponent({
            name,
            props: ["modelValue", "disabled"],
            emits: ["update:modelValue"],
            template: "<div><slot /></div>",
          }),
        ]),
      ),
    },
  });
  wrappers.push(wrapper);
  return { wrapper, container, root: wrapper.findComponent(ConfigValueEditor) };
}
const input = (wrapper, name) => wrapper.findComponent({ name });
const entry = (wrapper, key) => wrapper.get(`[data-entry-key="${key}"]`);
const toolbar = (wrapper) => wrapper.findAll(".value-entry-toolbar").at(-1);

describe("structured configuration values", () => {
  it("edits nested objects through the existing form and preserves other JSON facts on save", async () => {
    const original = {
      budget: { bytes: 4096 },
      enabled: false,
      empty: null,
      prompt: "${API_KEY}\n中文",
    };
    const { wrapper, container } = editor(original);
    await input(entry(wrapper, "bytes"), "ElInputNumber").vm.$emit("update:modelValue", 8192);
    await wrapper.vm.$nextTick();
    const saved = buildConfigDocumentForSave(
      container,
      { context: original },
      {},
      CONFIG_DOCUMENT_SCOPE.GLOBAL,
    );
    expect(saved.context).toEqual({ ...original, budget: { bytes: 8192 } });
    expect(Object.keys(saved.context)).toEqual(Object.keys(original));
    expect(original.budget.bytes).toBe(4096);
    expect(wrapper.find("textarea").exists()).toBe(false);
  });

  it("adds explicitly typed entries and refuses to overwrite an existing key", async () => {
    const { wrapper, container, root } = editor({ existing: false });
    const controls = toolbar(root);
    await input(controls, "ElInput").vm.$emit("update:modelValue", "existing");
    await wrapper.vm.$nextTick();
    expect(input(toolbar(root), "ElButton").props("disabled")).toBe(true);
    expect(root.find('[role="alert"]').exists()).toBe(true);
    await input(toolbar(root), "ElButton").trigger("click");
    expect(container.context).toEqual({ existing: false });
    await input(toolbar(root), "ElInput").vm.$emit("update:modelValue", "__proto__");
    await input(toolbar(root), "ElSelect").vm.$emit("update:modelValue", "object");
    await wrapper.vm.$nextTick();
    await input(toolbar(root), "ElButton").trigger("click");
    expect(Object.hasOwn(container.context, "__proto__")).toBe(true);
    expect(Object.getPrototypeOf(container.context)).toBe(Object.prototype);
    expect(container.context.existing).toBe(false);
  });

  it("edits, removes and appends mixed array values without coercing their types", async () => {
    const { wrapper, container, root } = editor([false, null, "文本", { target: "/a" }]);
    await input(entry(root, "0"), "ElSwitch").vm.$emit("update:modelValue", true);
    await wrapper.vm.$nextTick();
    await input(entry(root, "target"), "ElInput").vm.$emit("update:modelValue", "/b");
    await wrapper.vm.$nextTick();
    await input(entry(root, "1"), "ElButton").trigger("click");
    await input(toolbar(root), "ElSelect").vm.$emit("update:modelValue", "number");
    await wrapper.vm.$nextTick();
    await input(toolbar(root), "ElButton").trigger("click");
    expect(container.context).toEqual([true, "文本", { target: "/b" }, 0]);
  });

  it("does not create missing values until a type is selected and supports explicitly clearing them", async () => {
    const { wrapper, root, container } = editor(undefined);
    expect(container.context).toBeUndefined();
    await input(root, "ElSelect").vm.$emit("update:modelValue", "boolean");
    await wrapper.vm.$nextTick();
    expect(container.context).toBe(false);
    await input(root, "ElSelect").vm.$emit("update:modelValue", "");
    await wrapper.vm.$nextTick();
    expect(Object.hasOwn(container, "context")).toBe(false);
  });

  it("translates every JSON value type and duplicate-key feedback in both languages", () => {
    for (const locale of ["zh-CN", "en-US"]) {
      for (const key of [
        "settings.configValueType",
        "settings.configDuplicateKey",
        ...["array", "boolean", "null", "number", "object", "string"].map(
          (type) => `settings.configValueTypes.${type}`,
        ),
      ]) {
        const translated = translateMessageKey(locale, key);
        expect(translated).not.toBe(key);
        expect(translated.trim()).not.toBe("");
      }
    }
  });
});
