/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it, vi } from "vitest";
import { reactive } from "vue";
import { shallowMount } from "@vue/test-utils";
import { CONFIG_DOCUMENT_SCOPE, requireConfigEditDocument } from "@noobot/agent-config-protocol";
import ConfigSectionEditor from "../../../../src/modules/settings/components/ConfigSectionEditor.vue";
import { getConfigSections } from "../../../../src/modules/settings/state/configStructureContract.js";

vi.mock("../../../../src/shared/i18n/useLocale.js", () => ({
  useLocale: () => ({ translate: (key) => key }),
}));

const global = {
  stubs: {
    ElInput: true,
    ElButton: { template: "<button @click=\"$emit('click')\"><slot /></button>" },
  },
};

describe("configuration field correction", () => {
  it("exposes unknown fields for explicit removal before saving", async () => {
    const document = reactive({ attachments: { max_file_count: 2, max_file_cout: 3 } });
    const scope = CONFIG_DOCUMENT_SCOPE.GLOBAL;
    const node = getConfigSections(scope).find((section) => section.key === "attachments");
    const wrapper = shallowMount(ConfigSectionEditor, {
      props: { node, container: document.attachments },
      global,
    });
    expect(() => requireConfigEditDocument(document, { scope })).toThrow(
      "attachments.max_file_cout",
    );
    expect(wrapper.find('[role="alert"]').text()).toContain("max_file_cout");
    await wrapper.find('[role="alert"] button').trigger("click");
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(document.attachments).toEqual({ max_file_count: 2 });
    expect(requireConfigEditDocument(document, { scope })).toBe(document);
    wrapper.unmount();
  });

  it("does not expose scoped-out declared fields as unknown fields", () => {
    const node = getConfigSections()
      .find((section) => section.key === "plugins")
      .children.find((child) => child.key === "workflow");
    const wrapper = shallowMount(ConfigSectionEditor, {
      props: { node, container: { enabled: true, timeoutMs: 1000 } },
      global,
    });
    expect(node.children.some((child) => child.key === "timeoutMs")).toBe(false);
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    wrapper.unmount();
  });
});
