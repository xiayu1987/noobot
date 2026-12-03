/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { reactive } from "vue";
import { mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ElementPlus from "element-plus";
import { CONFIG_DOCUMENT_SCOPE, CONTEXT_SECTION } from "@noobot/agent-config-protocol";
import ConfigDocumentForm from "../../../../src/modules/settings/components/ConfigDocumentForm.vue";
import ConfigFieldControl from "../../../../src/modules/settings/components/ConfigFieldControl.vue";
import { buildConfigDocumentForSave } from "../../../../src/modules/settings/state/configDocumentState.js";

const declarations = {
  toolBindings: { toolIds: ["read_file", "write_file"], bindings: {} },
  services: { weather: { endpoints: { current: {} } } },
  mcpServers: { docs: {} },
  scenarios: { definitions: { inherited: {} } },
};
beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});
afterEach(() => vi.unstubAllGlobals());
function scenario() {
  return {
    localizations: {
      "zh-CN": { name: "审阅", description: "审阅代码" },
      "en-US": { name: "Review", description: "Review code" },
    },
    tools: ["read_file"],
    context: ["scenario"],
    services: ["weather"],
    mcpServers: ["docs"],
  };
}
function render(scope, document, activePath = "scenarios/definitions/review") {
  return mount(ConfigDocumentForm, {
    props: { document, scope, declarations, activePath },
    global: { plugins: [ElementPlus] },
  });
}
it("selects, saves and redisplays an inherited system scenario alongside builtins and local scenarios", async () => {
  const document = reactive({
    scenarios: { default: "inherited", definitions: { review: scenario() } },
  });
  let wrapper = render(CONFIG_DOCUMENT_SCOPE.USER, document, "scenarios");
  const select = () =>
    wrapper
      .findAllComponents(ConfigFieldControl)
      .find((field) => field.props("node").key === "default")
      .findComponent({ name: "ElSelect" });
  expect(select().props("modelValue")).toBe("inherited");
  const options = select()
    .findAllComponents({ name: "ElOption" })
    .map((option) => option.props("value"));
  expect(options).toHaveLength(5);
  expect(new Set(options)).toEqual(new Set(["full", "programming", "text", "inherited", "review"]));
  select().vm.$emit("update:modelValue", "review");
  await wrapper.vm.$nextTick();
  expect(document.scenarios.default).toBe("review");
  select().vm.$emit("update:modelValue", "inherited");
  const saved = buildConfigDocumentForSave(document, {}, declarations, CONFIG_DOCUMENT_SCOPE.USER);
  expect(saved.scenarios.default).toBe("inherited");
  wrapper.unmount();
  wrapper = render(CONFIG_DOCUMENT_SCOPE.USER, reactive(saved), "scenarios");
  expect(select().props("modelValue")).toBe("inherited");
  wrapper.unmount();
});

for (const scope of Object.values(CONFIG_DOCUMENT_SCOPE)) {
  describe(`${scope} scenario selections`, () => {
    it("renders protocol options, selected values and wildcard then round-trips explicit empty lists", async () => {
      const document = reactive({ scenarios: { definitions: { review: scenario() } } });
      if (scope === CONFIG_DOCUMENT_SCOPE.GLOBAL) {
        document.services = {
          weather: { handler: "http", endpoints: { current: { url: "https://example.test" } } },
        };
        document.mcp_servers = { docs: { type: "sse", baseUrl: "https://example.test" } };
      }
      let wrapper = render(scope, document);
      const fields = () => wrapper.findAllComponents(ConfigFieldControl);
      for (const [key, expected] of Object.entries({
        tools: ["*", "read_file", "write_file"],
        context: ["*", ...Object.values(CONTEXT_SECTION)],
        services: ["*", "weather", "weather.*", "weather.current"],
        mcpServers: ["*", "docs"],
      })) {
        const field = fields().find((item) => item.props("node").key === key);
        const select = field.findComponent({ name: "ElSelect" });
        expect(select.props("multiple")).toBe(true);
        expect(select.props("allowCreate")).toBe(false);
        expect(select.props("modelValue")).toEqual(document.scenarios.definitions.review[key]);
        expect(
          field.findAllComponents({ name: "ElOption" }).map((item) => item.props("value")),
        ).toEqual(expected);
        if (key === "services") {
          select.vm.$emit("update:modelValue", ["weather.current"]);
          await wrapper.vm.$nextTick();
          expect(
            buildConfigDocumentForSave(document, {}, declarations, scope).scenarios.definitions
              .review.services,
          ).toEqual(["weather.current"]);
        }
        select.vm.$emit("update:modelValue", ["*"]);
        await wrapper.vm.$nextTick();
        expect(select.props("modelValue")).toEqual(["*"]);
        select.vm.$emit("update:modelValue", []);
      }
      const saved = buildConfigDocumentForSave(document, {}, declarations, scope);
      const review = saved.scenarios.definitions.review;
      for (const key of ["tools", "context", "services", "mcpServers"])
        expect(review[key]).toEqual([]);
      wrapper.unmount();
      wrapper = render(scope, reactive(JSON.parse(JSON.stringify(saved))));
      for (const field of fields().filter((item) => item.props("node").kind === "enum_list")) {
        expect(field.findComponent({ name: "ElSelect" }).props("modelValue")).toEqual([]);
      }
      wrapper.unmount();
    });
    it("reports missing resource references without silently deleting them and blocks save", () => {
      const document = reactive({
        scenarios: { definitions: { review: { ...scenario(), services: ["missing"] } } },
      });
      const wrapper = render(scope, document);
      expect(wrapper.text()).toContain("missing");
      expect(document.scenarios.definitions.review.services).toEqual(["missing"]);
      expect(() => buildConfigDocumentForSave(document, {}, declarations, scope)).toThrow(
        /selection/,
      );
      wrapper.unmount();
    });
  });
}
